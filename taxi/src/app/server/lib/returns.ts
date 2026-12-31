import { isAdult, slipAmountSchema, unreadBoxes, type ConfirmSlips, type CreateSlip, type SaveAnswers, type SlipList, type TaxYear, type UpdateSlip } from "#shared";
import { Dec } from "../../shared/engine/decimal.ts";
import { dayOfYear } from "../../shared/engine/evaluate.ts";
import { RESIDENCE, documentName, neededBoxes, slipCode, type SlipType } from "../../shared/engine/rules.ts";
import { rulesFor } from "../../shared/rules/index.ts";
import { audit, bumpRevision, getYear, runGuarded, yearRow, type YearRef, type YearRow } from "./people.ts";
import { ApiError, notFound } from "./http.ts";
import type { Caller } from "./identity.ts";
import { loadWorkspace } from "./workspace.ts";

// Each adult's answers and slips for a year. Every change is one batch under the year's revision (the same guard as
// the family facts), with its audit event, and answers with the year: its new revision and steps.

type Db = D1Database;

export async function openYear(db: Db, owner: string, year: YearRef): Promise<{ row: YearRow; view: TaxYear }> {
  const row = await yearRow(db, owner, year);
  return { row, view: await getYear(db, owner, year) };
}

/** The adult must be one whose return is prepared this year. */
export function checkAdult(view: TaxYear, personId: string, path: string): void {
  if (!view.adults.some((adult) => adult.personId === personId)) {
    throw new ApiError("validation_failed", "Only the year's adults have returns here", [{ path, message: "Not an adult of this year" }]);
  }
}

export async function listSlips(db: Db, owner: string, year: YearRef): Promise<SlipList> {
  const { row } = await openYear(db, owner, year);
  return { revision: row.revision, slips: (await loadWorkspace(db, owner, row.id)).slips };
}

/** Saves answers to the year's questions, each checked against its question; null clears one. */
export async function saveAnswers(db: Db, caller: Caller, year: YearRef, input: SaveAnswers, now: number): Promise<TaxYear> {
  const { row, view } = await openYear(db, caller.owner, year);
  // An adult answers about themselves; a dependant in the year has answers too, to the questions asked about dependants.
  const dependant = view.members.includes(input.personId) && view.people.some((person) => person.id === input.personId && !isAdult(person.relationship));
  if (!dependant) checkAdult(view, input.personId, "personId");
  const rules = rulesFor(view.country, year.year)!;
  const issues: { path: string; message: string }[] = [];
  // A question another one rewords (Question.replaces) is cleared, never answered: its answer meant something else.
  const rewordedBy = new Map([...rules.questions.values()].flatMap((question) => (question.replaces ?? []).map((old): [string, string] => [old, question.id])));
  for (const [id, value] of Object.entries(input.answers)) {
    const question = rules.questions.get(id);
    const path = `answers.${id}`;
    if (!question) issues.push({ path, message: "Not a question of this year" });
    else if (rewordedBy.has(id) && value !== null) issues.push({ path, message: `Reworded: answer ${rewordedBy.get(id)} instead` });
    else if (Boolean(question.dependant) !== dependant) issues.push({ path, message: dependant ? "Not a question about a dependant" : "A question about a dependant" });
    else if (value === null) continue;
    else if (question.best) issues.push({ path, message: "The app makes this choice: it works out the year each way and keeps the better one" });
    else if (question.type === "money" && !(typeof value === "string" && (question.signed ? /^-?\d{1,9}(\.\d{1,2})?$/ : /^\d{1,9}(\.\d{1,2})?$/).test(value))) {
      // Only a signed question (Question.signed) takes a minus sign: every other amount stays 0 or more.
      issues.push({ path, message: question.signed ? "Enter an amount like 1234.56, or -1234.56 for a loss" : "Enter an amount like 1234.56" });
    } else if (question.type === "percent" && !(typeof value === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) <= 100)) {
      issues.push({ path, message: "Enter a percent from 0 to 100, like 12.5" });
    } else if (
      question.type === "count" &&
      !(typeof value === "string" && /^\d{1,3}$/.test(value) && Number(value) >= (question.min ?? 0) && Number(value) <= (question.max ?? 999))
    ) {
      issues.push({ path, message: `Enter a whole number from ${question.min ?? 0} to ${question.max ?? 999}` });
    } else if (question.type === "boolean" && typeof value !== "boolean") issues.push({ path, message: "Answer yes or no" });
    else if (question.type === "choice" && !(typeof value === "string" && question.options!.includes(value))) {
      issues.push({ path, message: `Choose one of ${question.options!.join(", ")}` });
    } else if (question.type === "date" && !(typeof value === "string" && dayOfYear(value, year.year) !== null)) {
      // A date is a day of the year, written as it is kept.
      issues.push({ path, message: `Enter a date of ${year.year}, like ${year.year}-06-15` });
    }
  }
  if (issues.length > 0) throw new ApiError("validation_failed", "Some answers don't fit their questions", issues);
  // An answer to a question this one rewords (Question.replaces) meant something else: it goes when this one is saved.
  const replaced = Object.entries(input.answers)
    .filter(([, value]) => value !== null)
    .flatMap(([id]) => rules.questions.get(id)!.replaces ?? [])
    .filter((old) => !(old in input.answers));
  // Where someone lived in the year (RESIDENCE) is kept only while they answer that they didn't live all of it in their
  // state on December 31: a Yes, or clearing that answer, removes it in the same batch, also when it is sent with them
  // (Personal info sends what it shows); sent without a No, given now or stored, it isn't kept. The stored answer is read
  // under the revision this batch checks, so a change to it meanwhile refuses the batch (409).
  const history = RESIDENCE.periods.flatMap((period): string[] => [period.state, ...("from" in period ? [period.from] : [])]).filter((id) => rules.questions.has(id));
  const allYear =
    RESIDENCE.allYear in input.answers
      ? input.answers[RESIDENCE.allYear]
      : history.some((id) => input.answers[id] != null)
        ? (await loadWorkspace(db, caller.owner, row.id)).answers[input.personId]?.[RESIDENCE.allYear]
        : false;
  const moved = allYear === false ? [] : history;
  const answers = Object.entries(input.answers).filter(([question]) => !moved.includes(question));
  // (One sent as null is cleared by its own statement.)
  await runGuarded(db, [
    bumpRevision(db, caller.owner, row.id, input.revision, now),
    ...answers.map(([question, value]) => answerStatement(db, caller.owner, row.id, input.personId, question, value, now, rules.questions.get(question)!.type)),
    ...replaced.map((old) => answerStatement(db, caller.owner, row.id, input.personId, old, null, now)),
    ...moved.map((old) => answerStatement(db, caller.owner, row.id, input.personId, old, null, now)),
    audit(db, caller, "answers.saved", row.id, now),
  ]);
  return getYear(db, caller.owner, year);
}

/** Saves one answer, or clears it (null). A choice is kept as chosen (its option may be a code such as Indiana's "06"), and a date as written. */
export function answerStatement(db: Db, owner: string, taxYearId: string, personId: string, question: string, value: string | boolean | null, now: number, type?: string): D1PreparedStatement {
  if (value === null) {
    return db.prepare("DELETE FROM answers WHERE org_id = ? AND tax_year_id = ? AND person_id = ? AND question = ?").bind(owner, taxYearId, personId, question);
  }
  return db
    .prepare(
      `INSERT INTO answers (id, org_id, tax_year_id, person_id, question, value, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tax_year_id, person_id, question) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(crypto.randomUUID(), owner, taxYearId, personId, question, JSON.stringify(type === "choice" || type === "date" ? value : canonical(value)), now, now);
}

/** Money as canonical decimal text ("1200.5" not "1200.50", "-5000" not "-5000.00"), so equal amounts are stored alike. */
function canonical(value: string | boolean): string | boolean {
  return typeof value === "string" && /^-?\d/.test(value) ? Dec.from(value).toString() : value;
}

/** The slip's type must be one of the year's, and every box one that type has. */
function checkSlip(view: TaxYear, year: YearRef, type: string, boxes: Record<string, string> | undefined): Record<string, string> | undefined {
  const slip = rulesFor(view.country, year.year)!.slips.get(type);
  if (!slip) throw new ApiError("validation_failed", "Not a slip type of this year", [{ path: "type", message: "Unknown slip type" }]);
  if (!boxes) return undefined;
  const unknown = Object.keys(boxes).filter((box) => !(box in slip.boxes));
  if (unknown.length > 0) {
    throw new ApiError(
      "validation_failed",
      `${type} has boxes ${Object.keys(slip.boxes).join(", ")}`,
      unknown.map((box) => ({ path: `boxes.${box}`, message: `${type} has no box ${box}` })),
    );
  }
  // A code box holds one of its codes, or in a box that holds other names too a name (slipCode); every other box an
  // amount (the schema lets any short text through: only here is it known which the box holds).
  const wrong = Object.entries(boxes).filter(([box, value]) => (box in slip.codes ? slipCode(slip, box, value) === null : !slipAmountSchema.safeParse(value).success));
  if (wrong.length > 0) {
    throw new ApiError(
      "validation_failed",
      "Some boxes don't hold what they can",
      wrong.map(([box]) => ({
        path: `boxes.${box}`,
        message: !(box in slip.codes)
          ? "Enter an amount like 1234.56"
          : slip.otherNames.includes(box)
            ? `One of ${slip.codes[box]!.join(", ")}, or another name of up to 40 letters, digits, spaces and . , ' & / ( ) # -`
            : `One of ${slip.codes[box]!.join(", ")}`,
      })),
    );
  }
  const checked = Object.fromEntries(Object.entries(boxes).map(([box, value]) => [box, box in slip.codes ? slipCode(slip, box, value)! : Dec.from(value).toString()]));
  checkAsked(slip, checked);
  return checked;
}

/**
 * A box the person enters that isn't on the slip (SlipType.asked: a W-2's box NQ) is never more than the box it is part
 * of, and is entered whenever its `neededWith` box has an amount: 0 is an answer, an empty box isn't.
 */
function checkAsked(slip: SlipType, boxes: Record<string, string>): void {
  const issues = Object.entries(slip.asked).flatMap(([box, asked]) => {
    const amount = boxes[box];
    if (amount !== undefined && asked.atMost !== undefined && Dec.from(amount).gt(Dec.from(boxes[asked.atMost] ?? "0"))) {
      return [{ path: `boxes.${box}`, message: `Can't be more than box ${asked.atMost} (${slip.boxes[asked.atMost]})` }];
    }
    if (neededBoxes(slip, boxes).includes(box)) {
      return [{ path: `boxes.${box}`, message: `Box ${asked.neededWith} has an amount, so enter this: 0 if none of it applies` }];
    }
    return [];
  });
  if (issues.length > 0) throw new ApiError("validation_failed", `Some of the ${documentName(slip, slip.id)}'s amounts don't fit together`, issues);
}

export async function addSlip(db: Db, caller: Caller, year: YearRef, input: CreateSlip, now: number): Promise<TaxYear> {
  const { row, view } = await openYear(db, caller.owner, year);
  checkAdult(view, input.personId, "personId");
  const boxes = checkSlip(view, year, input.type, input.boxes)!;
  const id = crypto.randomUUID();
  await runGuarded(db, [
    bumpRevision(db, caller.owner, row.id, input.revision, now),
    db
      .prepare(
        `INSERT INTO slips (id, org_id, tax_year_id, person_id, type, issuer, boxes, status, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'unconfirmed', 'manual', ?, ?)`,
      )
      .bind(id, caller.owner, row.id, input.personId, input.type, input.issuer, JSON.stringify(boxes), now, now),
    audit(db, caller, "slip.added", id, now),
  ]);
  return getYear(db, caller.owner, year);
}

async function slipRow(db: Db, owner: string, taxYearId: string, id: string): Promise<{ type: string; unsure: string[] }> {
  const slip = await db
    .prepare("SELECT type, unsure FROM slips WHERE id = ? AND org_id = ? AND tax_year_id = ?")
    .bind(id, owner, taxYearId)
    .first<{ type: string; unsure: string }>();
  if (!slip) throw notFound("No such slip in this year");
  return { type: slip.type, unsure: JSON.parse(slip.unsure) as string[] };
}

/**
 * Changes whose slip it is, its issuer or its boxes; it goes back to unconfirmed, since nobody checked the change yet.
 * New boxes clear the marks of the boxes AI was unsure of that they enter: the person just entered those. A box AI
 * couldn't read stays marked until it is entered (0 when it is blank on the slip), so saving the others never lets
 * the slip be confirmed without it.
 */
export async function updateSlip(db: Db, caller: Caller, year: YearRef, id: string, input: UpdateSlip, now: number): Promise<TaxYear> {
  const { row, view } = await openYear(db, caller.owner, year);
  if (input.personId !== undefined) checkAdult(view, input.personId, "personId");
  const current = await slipRow(db, caller.owner, row.id, id);
  const boxes = checkSlip(view, year, current.type, input.boxes);
  const unsure = boxes ? current.unsure.filter((box) => !(box in boxes)) : current.unsure;
  await runGuarded(db, [
    bumpRevision(db, caller.owner, row.id, input.revision, now),
    db
      .prepare(
        `UPDATE slips SET person_id = coalesce(?, person_id), issuer = coalesce(?, issuer), boxes = coalesce(?, boxes), unsure = ?,
           status = 'unconfirmed', confirmed_at = NULL, confirmed_by = NULL, updated_at = ?
         WHERE id = ? AND org_id = ? AND tax_year_id = ?`,
      )
      .bind(input.personId ?? null, input.issuer ?? null, boxes ? JSON.stringify(boxes) : null, JSON.stringify(unsure), now, id, caller.owner, row.id),
    audit(db, caller, "slip.changed", id, now),
  ]);
  return getYear(db, caller.owner, year);
}

export async function removeSlip(db: Db, caller: Caller, year: YearRef, id: string, revision: number, now: number): Promise<TaxYear> {
  const { row } = await openYear(db, caller.owner, year);
  await slipRow(db, caller.owner, row.id, id);
  await runGuarded(db, [
    bumpRevision(db, caller.owner, row.id, revision, now),
    db.prepare("DELETE FROM slips WHERE id = ? AND org_id = ? AND tax_year_id = ?").bind(id, caller.owner, row.id),
    audit(db, caller, "slip.removed", id, now),
  ]);
  return getYear(db, caller.owner, year);
}

/**
 * Confirms the unconfirmed slips of one adult (or, with no person, of every adult; with slip ids, only those of them),
 * recording who did and when. A box
 * AI couldn't read and has no amount is refused: confirmed, the slip would put nothing on that line.
 */
export async function confirmSlips(db: Db, caller: Caller, year: YearRef, input: ConfirmSlips, now: number): Promise<TaxYear> {
  const { row, view } = await openYear(db, caller.owner, year);
  if (input.personId !== undefined) checkAdult(view, input.personId, "personId");
  const rules = rulesFor(view.country, year.year)!;
  const slips = (await loadWorkspace(db, caller.owner, row.id)).slips;
  const chosen = input.slipIds === undefined ? null : new Set(input.slipIds);
  const strangers = (input.slipIds ?? []).filter((id) => !slips.some((slip) => slip.id === id && (input.personId === undefined || slip.personId === input.personId)));
  if (strangers.length > 0) {
    throw new ApiError(
      "validation_failed",
      input.personId === undefined ? `No such slip in ${year.year}` : "Each slip must be the adult's",
      strangers.map((id) => ({ path: "slipIds", message: `No slip ${id}${input.personId === undefined ? "" : " of this adult"}` })),
    );
  }
  const confirming = slips.filter(
    (slip) => slip.status === "unconfirmed" && (input.personId === undefined || slip.personId === input.personId) && (chosen === null || chosen.has(slip.id)),
  );
  // A box the person enters that isn't on the slip and that it needs (a W-2's box NQ when box 11 has an amount): the slip
  // is confirmed once it is entered.
  const needed = confirming.map((slip) => ({ slip, boxes: neededBoxes(rules.slips.get(slip.type), slip.boxes) })).filter((each) => each.boxes.length > 0);
  if (needed.length > 0) {
    const named = needed.map(({ slip, boxes }) => {
      const type = rules.slips.get(slip.type);
      return `${documentName(type, slip.type)} from ${slip.issuer}: ${boxes.map((box) => `${type?.boxes[box] ?? box} (box ${type?.asked[box]?.neededWith} has an amount)`).join(", ")}`;
    });
    throw new ApiError(
      "validation_failed",
      `${named.join("; ")}. Enter ${needed.flatMap((each) => each.boxes).length > 1 ? "each" : "it"} before confirming, 0 if none of it applies.`,
      needed.flatMap(({ slip, boxes }) => boxes.map((box) => ({ path: `slips.${slip.id}.boxes.${box}`, message: "Needed: enter it, 0 if none of it applies" }))),
    );
  }
  const unread = confirming.map((slip) => ({ slip, boxes: unreadBoxes(slip) })).filter((each) => each.boxes.length > 0);
  if (unread.length > 0) {
    const named = unread.map(({ slip, boxes }) => {
      const type = rules.slips.get(slip.type);
      const each = boxes.map((box) => (type?.boxes[box] ? `box ${box} (${type.boxes[box]})` : `box ${box}`));
      return `${documentName(type, slip.type)} from ${slip.issuer}: ${each.join(", ")}`;
    });
    const many = unread.flatMap((each) => each.boxes).length > 1;
    throw new ApiError(
      "validation_failed",
      `${named.join("; ")} couldn't be read. ${many ? "Enter each before confirming, or 0 for one that is blank on the slip." : "Enter it before confirming, or 0 if it is blank on the slip."}`,
      unread.flatMap(({ slip, boxes }) => boxes.map((box) => ({ path: `slips.${slip.id}.boxes.${box}`, message: "Couldn't be read: enter it, or 0 if it is blank on the slip" }))),
    );
  }
  await runGuarded(db, [
    bumpRevision(db, caller.owner, row.id, input.revision, now),
    db
      .prepare(
        `UPDATE slips SET status = 'confirmed', confirmed_at = ?, confirmed_by = ?, updated_at = ?
         WHERE org_id = ? AND tax_year_id = ? AND status = 'unconfirmed' AND (? IS NULL OR person_id = ?)
           AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))`,
      )
      .bind(now, caller.userId, now, caller.owner, row.id, input.personId ?? null, input.personId ?? null, chosen === null ? null : 1, chosen === null ? "[]" : JSON.stringify([...chosen])),
    audit(db, caller, "slips.confirmed", row.id, now),
  ]);
  return getYear(db, caller.owner, year);
}

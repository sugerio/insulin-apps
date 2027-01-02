import { filingDeadline, formatDate, formatMonthDay } from "./dates.ts";
import type { Dec } from "./engine/decimal.ts";
import { moneyText, type Evaluation, type PersonResult } from "./engine/evaluate.ts";
import type { Formula } from "./engine/formula.ts";
import { RESIDENCE, documentName, type RuleSet, type StateReturn } from "./engine/rules.ts";
import { OUTSIDE_US, US_STATE_NAMES, isIssueOf, type Country, type Issue, type UsState } from "./people.ts";
import { leftInModule } from "./progress.ts";
import type { Slip } from "./returns.ts";

/** The languages a return's forms print in (`?language=` on the forms' URL): Revenu Québec's forms have a French version. */
export { FORM_LANGUAGES, type FormLanguage } from "./engine/rules.ts";

// What stands between a return and its filled-in CRA forms. The forms are printed only from a finished return: no
// issue of the year left on it (a fact on Personal info not given, or one the app doesn't handle), every slip there and
// confirmed (a kind of income added without its slip is missing), every result line worked out from answers (no usual
// answer assumed), and nothing the app doesn't handle. A couple's returns read each other (the spouse amount reads the
// other's net income), so the spouse's issues, slips and unhandled items hold this one too, and their questions left do
// when a line of this return waits on them: those are listed under the spouse's name. The Finish step's state, its
// "Before you file" and the download all use this, so they agree.

export interface PrintBlocker {
  text: string;
  /** The question to answer, when it is one. */
  question?: string;
  /** Confirm the slips, on the Confirm step. */
  confirm?: true;
  /** An answer not given yet (the usual answer is assumed): Finish groups three or more of one step. */
  unanswered?: true;
  /** An issue of the year's facts, settled on Personal info. */
  issue?: Issue["code"];
  /** The return it is on, when it is the spouse's. */
  personId?: string;
}

/** What printBlockers reads of the year besides the engine's result: its rules and issues, each adult's answers, its slips. */
export interface PrintYear {
  rules: RuleSet;
  issues: Issue[];
  answers: Record<string, Record<string, string | boolean>>;
  slips: Slip[];
}

/** What the rules asked about a dependant and is still unanswered. */
export interface DependantAnswers {
  missing: { question: string; ask: string }[];
  estimates: { question: string; ask: string; assumed: string | boolean }[];
}

const SLIP_MODULES = ["income", "deductions", "credits"] as const;

/**
 * The full stop after words that end a sentence: none after their own ".", "?" or "!" (Form 1040's digital asset
 * question, whose words are the form's).
 */
export function fullStop(words: string): string {
  return /[.?!]$/.test(words) ? "" : ".";
}

const ended = (ask: string): string => `${ask}${fullStop(ask)}`;

/**
 * Where a missing item is given: a box a slip needs (`slips.<id>.boxes.<box>`, evaluate.ts: a W-2's box NQ when box 11
 * has an amount) on the slip, at Confirm; anything else is a question, answered on its step.
 */
const neededAt = (item: { question: string }): Pick<PrintBlocker, "question" | "confirm"> =>
  item.question.startsWith("slips.") ? { confirm: true } : { question: item.question };

export function printBlockers(
  year: PrintYear,
  person: PersonResult,
  spouse?: { name: string; result: PersonResult; joint?: boolean },
  dependants: { name: string; result: DependantAnswers }[] = [],
): PrintBlocker[] {
  const own = slipsLeft(year, person);
  const blockers: PrintBlocker[] = [
    ...year.issues.filter((issue) => isIssueOf(issue, person.personId)).map((issue) => ({ text: issue.message, issue: issue.code })),
    ...(own.toConfirm > 0 ? [{ text: toConfirmText(own.toConfirm), confirm: true as const }] : []),
    ...own.waiting.map((item) => ({ text: `Waiting for a slip: ${item.text}.`, question: item.question })),
    ...person.missing.map((item) => ({ text: `Needed: ${ended(item.ask)}`, ...neededAt(item) })),
    ...person.estimates.map((item) => ({ text: `Not answered yet: ${ended(item.ask)}`, question: item.question, unanswered: true as const })),
    ...person.unhandled.map((note) => ({ text: note })),
  ];
  const incomplete = person.lines.some((line) => line.status !== "complete");
  if (spouse) {
    const theirs = spouse.result.personId;
    // On a joint return the spouse's items are this return's: named by person, not by return.
    const on = spouse.joint ? `${spouse.name}:` : `${spouse.name}'s return:`;
    const other = slipsLeft(year, spouse.result);
    // Their facts, slips and what the app doesn't handle never show in a line's status, so they hold this return
    // whatever it reads. The issues the returns share are listed above already.
    blockers.push(
      ...year.issues
        .filter((issue) => !isIssueOf(issue, person.personId) && isIssueOf(issue, theirs))
        .map((issue) => ({ text: `${on} ${issue.message}`, issue: issue.code, personId: theirs })),
      ...(other.toConfirm > 0 ? [{ text: `${on} ${toConfirmText(other.toConfirm)}`, confirm: true as const, personId: theirs }] : []),
      ...other.waiting.map((item) => ({ text: `${on} waiting for a slip: ${item.text}.`, question: item.question, personId: theirs })),
      ...spouse.result.unhandled.map((note) => ({ text: `${on} ${note}`, personId: theirs })),
    );
    // On a joint return the spouse's questions left are this return's too, even when no line reads them: a form to add
    // or a note may (a spouse's Form W-7, and the address it is mailed to).
    if (incomplete || spouse.joint) {
      blockers.push(
        ...spouse.result.missing.map((item) => ({ text: `${on} needed: ${ended(item.ask)}`, ...neededAt(item), personId: theirs })),
        ...spouse.result.estimates.map((item) => ({ text: `${on} not answered yet: ${ended(item.ask)}`, question: item.question, unanswered: true as const, personId: theirs })),
      );
    }
  }
  // The questions about the dependants this return claims, by the dependant (asked on Personal info).
  for (const { name, result } of dependants) {
    blockers.push(
      ...result.missing.map((item) => ({ text: `${name}: needed: ${ended(item.ask)}`, question: item.question })),
      ...result.estimates.map((item) => ({ text: `${name}: not answered yet: ${ended(item.ask)}`, question: item.question, unanswered: true as const })),
    );
  }
  // A line can still be incomplete without a reason above (a value the rules can't work out): never print it.
  if (blockers.length === 0 && incomplete) blockers.push({ text: "Some lines of the return can't be worked out yet." });
  return blockers;
}

/** A return's slips not confirmed yet, and the slips it says it has that aren't there (shared/progress.ts). */
function slipsLeft(year: PrintYear, result: PersonResult): { toConfirm: number; waiting: { question: string; text: string }[] } {
  const slips = year.slips.filter((slip) => slip.personId === result.personId);
  const answers = year.answers[result.personId] ?? {};
  const waiting = SLIP_MODULES.flatMap((module) => leftInModule(year.rules, module, answers, slips, result.questions))
    .filter((item) => item.reason === "slip")
    .map((item) => ({ question: item.question, text: `the ${documentName(year.rules.slips.get(item.slip!), item.slip!)} (${item.ask})` }));
  return { toConfirm: slips.filter((slip) => slip.status === "unconfirmed").length, waiting };
}

const toConfirmText = (count: number) => `${count} ${count === 1 ? "slip is" : "slips are"} not confirmed yet.`;

/**
 * The forms a person's return needs that aren't printed (forms.yaml `formsToAdd`), each with what it is for and the
 * amounts it names (`{line.<id>}`, from the return's side), as a note's.
 */
export function formsToAdd(rules: RuleSet, evaluation: Evaluation, personId: string): { form: string; why: string }[] {
  return [...rulesFormsToAdd(rules, evaluation, personId), ...otherStateWages(rules, evaluation, personId).toAdd];
}

function rulesFormsToAdd(rules: RuleSet, evaluation: Evaluation, personId: string): { form: string; why: string }[] {
  return rules.formsToAdd.flatMap((each) =>
    whoFor(evaluation, personId, each).map((name) => {
      // Each sentence follows the one before it, as `why` is shown with its full stop after it. The name goes in last,
      // so braces typed in it stay as typed. One of a state's folder is worked out for that state's return, its amounts
      // too (FormToAdd.state).
      const more = each.more.filter((part) => evaluation.evaluate(personId, part.when, each.state).value === true).map((part) => `. ${part.text}`);
      return { form: named(each.form, name), why: named(noteWords(rules, evaluation, personId, `${each.why}${more.join("")}`, each.state), name) };
    }),
  );
}

/**
 * Whom a form to add or a note is for on a person's return: the return (`null`) when its `applies` is yes, or, for one
 * for each dependant, each dependant the return claims whose `applies`, from their side, is yes, by their name.
 */
function whoFor(evaluation: Evaluation, personId: string, each: { applies: Formula; each?: "dependant"; when?: Formula; state?: string }): (string | null)[] {
  if (each.each !== "dependant") return evaluation.evaluate(personId, each.applies, each.state).value === true ? [null] : [];
  if (each.when !== undefined && evaluation.evaluate(personId, each.when, each.state).value !== true) return [];
  return evaluation
    .dependantsOf(personId)
    .filter((dependant) => evaluation.evaluate(dependant.id, each.applies).value === true)
    .map((dependant) => dependant.name);
}

const named = (text: string, name: string | null) => (name === null ? text : text.replaceAll("{name}", name));

/**
 * What a person's return says about filing that names no form to add (forms.yaml `notes`), in the rules' order, each
 * with its sentences that apply (`more`), the amounts it names and the date the return is due: on Finish all of them,
 * on the worksheet only those that go with the return (`worksheet`). Then what another state's W-2 means, each state the
 * adults lived in for part of the year whose return Taxi didn't prepare, and what the return's state's filing requirement
 * says of it (`required`).
 */
export function notesOf(rules: RuleSet, evaluation: Evaluation, personId: string, where: "finish" | "worksheet"): string[] {
  return [
    ...rules.notes
      .filter((each) => !each.mail && (where === "finish" || each.worksheet))
      .flatMap((each) =>
        whoFor(evaluation, personId, each).map((name) => {
          const more = each.more.filter((part) => evaluation.evaluate(personId, part.when).value === true).map((part) => `. ${part.text}`);
          return noteWords(rules, evaluation, personId, named(`${each.text}${more.join("")}`, name));
        }),
      ),
    ...otherStateWages(rules, evaluation, personId).notes,
    ...livedInUnprepared(rules, evaluation, personId),
    ...notRequired(rules, evaluation, personId),
  ];
}

/**
 * A note's words with the amounts it names (`{line.<id>}`, from the return's side; a form to add's of a state's folder, for
 * that state's return) and the date the return is due (`{due}`).
 */
function noteWords(rules: RuleSet, evaluation: Evaluation, personId: string, text: string, state?: string): string {
  const amount = (id: string) =>
    state === undefined ? evaluation.line(personId, id).value : (evaluation.evaluate(personId, { kind: "ref", path: ["line", ...id.split(".")], column: 1 }, state).value as Dec | null);
  return text
    .replace(/\{line\.([^}]+)\}/g, (_, id: string) => moneyText(amount(id)))
    .replaceAll("{due}", formatDate(filingDeadline(rules.country as Country, rules.year)));
}

/**
 * The state returns a person's return shows (its balance is among the return's result lines, as its refund's
 * `resultWhen` says), in the order of their codes.
 */
export function statesOf(rules: RuleSet, evaluation: Evaluation, personId: string): StateReturn[] {
  const shown = new Set(evaluation.resultOf(personId));
  return rules.states.filter((state) => shown.has(state.balance.refund));
}

/**
 * The state returns of a person's return for a state none of its adults lived in on December 31 (a nonresident's,
 * statesOf): with them Taxi prepares more than the federal return and the person's own state's. On a joint return of
 * spouses who lived in two states, each one's own state's return is the return's, not another state's (and refused).
 */
export function elsewhereReturns(rules: RuleSet, evaluation: Evaluation, personId: string): StateReturn[] {
  const spouse = evaluation.spouse(personId);
  const joint = spouse !== undefined && evaluation.line(personId, "US.joint").value?.toString() === "1";
  const homes = evaluation.input.people.filter((each) => each.id === personId || (joint && each.id === spouse)).map((each) => each.province);
  return statesOf(rules, evaluation, personId).filter((state) => !homes.includes(state.code));
}

/**
 * A state return the return has that the state's filing requirement doesn't ask for (its `required` line is 0): it is
 * prepared and printed all the same, and filed to get back the tax withheld or a refundable credit. One that shows tax
 * due (its owing line is more than 0) is filed all the same, and the tax paid: the tax is owed whether or not the
 * filing requirement asks for the return (North Carolina: G.S. 105-153.7(a), tax check SUG-11041 point 3). One whose
 * balance isn't worked out (a return Taxi doesn't prepare, or one waiting on an answer) has no such note: it isn't prepared.
 */
function notRequired(rules: RuleSet, evaluation: Evaluation, personId: string): string[] {
  return statesOf(rules, evaluation, personId)
    .filter((state) => state.required !== undefined && evaluation.line(personId, state.required).value?.isZero() === true)
    .filter((state) => evaluation.line(personId, state.balance.owing).value !== null)
    .map((state) => {
      const owing = evaluation.line(personId, state.balance.owing).value;
      if (!owing?.isPositive()) {
        return `${state.name}'s filing requirement doesn't ask you to file ${state.form} for ${rules.year}: Taxi prepared it all the same. File it to get back ${state.name} tax withheld, or a refundable ${state.name} credit, on it`;
      }
      // The owing line's number on the form, when its id gives one (D400.27: line 27).
      const number = state.balance.owing.split(".")[1] ?? "";
      const line = /^\d/.test(number) ? ` (line ${number})` : "";
      return `${state.name}'s filing requirement doesn't ask you to file ${state.form} for ${rules.year}, but your return shows ${moneyText(owing)} of ${state.name} tax due${line}, which you owe all the same: file ${state.form} and pay it by its due date, as filing alone doesn't pay it`;
    });
}

/** Whether a state's return of this return is a joint one: its `joint` line, or as the federal return is filed. */
export function stateJoint(state: StateReturn, joint: boolean, line: (id: string) => Dec | null): boolean {
  return state.joint === undefined ? joint : line(state.joint)?.isZero() === false;
}

/** A US state's name as Finish and the worksheet say it, DC's as it is written. */
const stateName = (code: string) => (code === "DC" ? "DC" : (US_STATE_NAMES[code as UsState] ?? code));

/**
 * What a W-2 with wages reported to another state than the person's on December 31 means for the return (figures,
 * SUG-4226 §5.1), for each state once: nothing when that state doesn't tax wages; a note when it is DC, or has an
 * agreement with the person's state, naming the form that gets its tax withheld back when there is some; nothing when
 * the return has that state's nonresident return, which Taxi prepares (elsewhereReturns), and Finish and the worksheet list as a
 * return of its own; its part-year resident return when the person lived in that state for part of the year (RESIDENCE),
 * as they were its resident then; otherwise its nonresident return, named as a form the return may need, with what the
 * person's own state's return does about it.
 * On a joint return, the spouse's W-2s too, each with the spouse's own state. `replaced` are the people whose "no
 * state income tax return" or "federal return only" line that names its nonresident return takes the place of.
 */
export function otherStateWages(rules: RuleSet, evaluation: Evaluation, personId: string): { toAdd: { form: string; why: string }[]; notes: string[]; replaced: string[] } {
  const found = { toAdd: [] as { form: string; why: string }[], notes: [] as string[], replaced: [] as string[] };
  if (rules.otherStates.size === 0) return found;
  const spouse = evaluation.spouse(personId);
  const joint = spouse !== undefined && evaluation.line(personId, "US.joint").value?.toString() === "1";
  const a = (name: string) => (/^[AEIO]/.test(name) ? "an" : "a");
  for (const [who, own] of [[personId, true] as const, ...(joint ? [[spouse!, false] as const] : [])]) {
    const resident = evaluation.input.people.find((each) => each.id === who)?.province ?? null;
    if (resident === null || resident === OUTSIDE_US) continue;
    const home = rules.otherStates.get(resident);
    const R = stateName(resident);
    const words = own
      ? { w2: "a W-2", may: "you may need", file: "you file", that: "you", qualify: "you qualify", employer: "your employer", give: "you give it", your: "Your", on: "" }
      : { w2: "a W-2 of your spouse's", may: "your spouse may need", file: "your spouse files", that: "your spouse", qualify: "they qualify", employer: "their employer", give: "they give it", your: "Your spouse's", on: "Your spouse's W-2: " };
    // The other states the person lived in for part of the year, once they said they didn't live all of it in their state on
    // December 31: they were a resident of each for a time, which neither its nonresident return nor an agreement covers.
    const answers = evaluation.input.answers[who] ?? {};
    const livedIn = new Set<string>();
    if (answers[RESIDENCE.allYear] === false) {
      for (const period of RESIDENCE.periods) {
        const code = answers[period.state];
        // The periods end with the state on December 31 (ST.residence): a later one kept from an earlier answer isn't one.
        if (typeof code !== "string" || code === resident) break;
        livedIn.add(code);
      }
    }
    const w2s = evaluation.input.slips.filter((slip) => slip.person === who && slip.type === "W2" && slip.boxes["15"] !== undefined && slip.boxes["15"] !== resident);
    // A state whose return this return has for a state none of its adults lived in (a nonresident's, elsewhereReturns: on
    // a joint return, the spouse's too) is listed as one, with its own form, balance and mailing: nothing here says they
    // may need it.
    const elsewhere = new Set(elsewhereReturns(rules, evaluation, personId).map((each) => each.code));
    for (const code of [...new Set(w2s.map((slip) => slip.boxes["15"]!))]) {
      const state = rules.otherStates.get(code);
      if (!state || state.wages === "none" || elsewhere.has(code)) continue;
      const S = stateName(code);
      if (livedIn.has(code)) {
        // The return of the state on December 31 takes only what was received after the move, with its credit for the
        // other state's tax on wages of those months where it works one out (`credits: wages`, New Jersey's Schedule NJ-COJ).
        const crediting = rules.states.find((each) => each.code === resident && each.credits === "wages");
        found.toAdd.push({
          form: `${S}'s part-year resident return${own ? "" : ", for your spouse"}`,
          why: [
            `because ${words.that} lived in ${S} for part of ${rules.year}, and ${S} taxes what ${words.that} received while living there, and may tax wages earned there after the move. Taxi doesn't prepare it`,
            // A state with no income tax on December 31 has no return to say it of.
            ...(home !== undefined && home.wages !== "none"
              ? [`${words.your} ${R} return takes only what ${words.that} received while ${words.that === "you" ? "you" : "they"} lived in ${R}${crediting === undefined ? "" : `, with its credit for ${S} tax on wages of those months${crediting.credit === undefined ? "" : ` on ${crediting.credit}`} if one applies`}`]
              : []),
          ].join(". "),
        });
        if (!found.replaced.includes(who)) found.replaced.push(who);
        continue;
      }
      const withheld = w2s.filter((slip) => slip.boxes["15"] === code).some((slip) => Number(slip.boxes["17"] ?? "0") > 0);
      if (state.wages === "dc") {
        found.notes.push(
          `${words.on}DC doesn't tax the wages of someone who wasn't a DC resident in ${rules.year}: not domiciled in DC, and without a home there for 183 days or more` +
            (withheld ? `. If that was ${words.that}, to get back DC tax withheld on them (box 17 of the W-2), ${words.file} DC ${state.refund}, which Taxi doesn't prepare` : ""),
        );
      } else if (state.reciprocity.includes(resident)) {
        found.notes.push(
          [
            `${words.on}Under the agreement between ${R} and ${S}, ${S} generally doesn't tax ${a(R)} ${R} resident's wages; conditions apply`,
            ...(withheld
              ? [`To get back ${S} tax withheld on them (box 17), ${words.file} ${S}'s ${state.refund}, which Taxi doesn't prepare. If ${words.qualify}, ${words.employer} can stop the withholding when ${words.give} ${S}'s ${state.certificate}`]
              : []),
            ...(state.also ? [state.also] : []),
            ...(state.alsoFor[resident] ? [state.alsoFor[resident]] : []),
          ].join(". "),
        );
      } else {
        // A state Taxi prepares a return for (California's, New York's) takes these wages, and says where its credit is;
        // one whose own return works the credit out (`credits: wages`, New Jersey's Schedule NJ-COJ) says it does.
        const prepared = rules.states.some((each) => each.code === resident);
        const crediting = rules.states.find((each) => each.code === resident && each.credits === "wages");
        const credit =
          crediting !== undefined
            ? [`${words.your} ${R} return includes these wages, with its credit for tax paid to ${S}${crediting.credit === undefined ? "" : ` on ${crediting.credit}`} if one applies`]
            : prepared && home?.credit !== undefined
            ? withheld
              ? []
              : [
                  `${words.your} ${R} return includes these wages; ${home.creditOnTheirs.includes(code) ? `the credit is claimed on ${S}'s nonresident return, not on ${home.credit}` : `a credit for tax paid to ${S}, if one applies, is claimed on ${home.credit}`}`,
                ]
            : // A state with an income tax of its own, DC's too, though it taxes no nonresident's wages.
              home !== undefined && home.wages !== "none"
              ? [`${words.your} ${R} return may give a credit for tax paid to ${S}`]
              : [];
        found.toAdd.push({
          form: `${S}'s nonresident return${own ? "" : ", for your spouse"}`,
          why: [
            `because ${words.w2} shows wages reported to ${S}, which taxes wages a nonresident earned there: ${words.may} to file it, depending on ${S}'s rules, and it's where ${S} tax withheld (box 17) is settled. Taxi doesn't prepare it`,
            ...(state.alsoTaxed ? [state.alsoTaxed] : []),
            ...credit,
          ].join(". "),
        });
        if (!found.replaced.includes(who)) found.replaced.push(who);
      }
    }
  }
  return found;
}

/**
 * Each state an adult of the return lived in for part of the year, before the one they lived in on December 31, whose
 * return Taxi didn't prepare for them, with the days they lived there (SUG-14473): a mover out of New Jersey with no New
 * Jersey W-2 gets no NJ-1040, as New Jersey's lines look for one only by the December 31 state and the W-2s
 * (NJ.touches), though they may have to file it. From their residency history (RESIDENCE, SUG-12314) where a return of
 * theirs asks it and it holds (ST.residence), and on a joint return the spouse's too. Wording only: it reads what the
 * return worked out already, and asks nothing. Left out: a state without an income tax on wages (other-states.yaml,
 * `wages: none`), which has no such return; one whose return Taxi prepares for them (a `files` line of the state's is 1
 * on their side), or may once an answer it waits on is given; one a W-2 of theirs names, whose part-year resident return
 * otherStateWages names as a form to add; and the December 31 state, whose own return says what it prepares. Someone
 * no return asks where they lived (outside the United States on December 31, say) isn't told: Taxi doesn't know.
 */
function livedInUnprepared(rules: RuleSet, evaluation: Evaluation, personId: string): string[] {
  if (rules.otherStates.size === 0 || !rules.questions.has(RESIDENCE.allYear)) return [];
  const spouse = evaluation.spouse(personId);
  const joint = spouse !== undefined && evaluation.line(personId, "US.joint").value?.toString() === "1";
  const adults = [personId, ...(joint ? [spouse!] : [])].filter((who) => evaluation.input.answers[who]?.[RESIDENCE.allYear] === false);
  if (adults.length === 0) return [];
  // A history kept from an earlier answer that no return asks now names nothing: the person can't see it to change it.
  const asked = evaluation.result().people;
  return adults.flatMap((who) => {
    if (!asked.find((each) => each.personId === who)?.questions.includes(RESIDENCE.periods[0].state)) return [];
    const count = evaluation.line(who, RESIDENCE.line).value;
    if (count === null) return [];
    const answers = evaluation.input.answers[who]!;
    // Each period's state and its first day, the last the December 31 state's (ST.residence has checked them).
    const periods = RESIDENCE.periods
      .slice(0, Number(count.toString()))
      .map((period) => ({ code: String(answers[period.state]), first: "from" in period ? String(answers[period.from]) : `${evaluation.input.year}-01-01` }));
    // A history may name the December 31 state before a move back to it (Michigan, then New York, then Michigan again).
    const home = periods.at(-1)!.code;
    return periods.slice(0, -1).flatMap(({ code, first }, index) => {
      if (code === home || (rules.otherStates.get(code)?.wages ?? "none") === "none") return [];
      if (evaluation.input.slips.some((slip) => slip.person === who && slip.type === "W2" && slip.boxes["15"] === code)) return [];
      const files = rules.states.filter((state) => state.code === code).map((state) => evaluation.line(who, state.files).value);
      if (files.some((value) => value === null || value.isPositive())) return [];
      const days = `from ${formatMonthDay(first)} to ${formatMonthDay(periods[index + 1]!.first, -1)}`;
      return [
        who === personId
          ? `You lived in ${stateName(code)} ${days}: you may have to file its part-year resident return, which Taxi didn't prepare`
          : `Your spouse lived in ${stateName(code)} ${days}: they may have to file its part-year resident return, which Taxi didn't prepare`,
      ];
    });
  });
}

/** Where a person's return is mailed instead of the usual address (a note with `mail`), or null for the usual one. */
export function mailOf(rules: RuleSet, evaluation: Evaluation, personId: string): string | null {
  return rules.notes.find((each) => each.mail && evaluation.evaluate(personId, each.applies).value === true)?.text ?? null;
}

/** The spouse's result, for printBlockers: the other adult of the year, when both returns are prepared here. */
export function spouseOf<T extends { personId: string }>(people: T[], personId: string): T | undefined {
  return people.find((each) => each.personId !== personId);
}

/** Who publishes a form, by its site, as Finish and the worksheet name them: a state's agency where its entry names it. */
export function agencyOf(site: string, rules?: Pick<RuleSet, "states">): string {
  const state = rules?.states.find((each) => each.site !== undefined && (site === each.site || site.endsWith(`.${each.site}`)));
  if (state?.agency !== undefined) return state.agency;
  if (site.endsWith("irs.gov")) return "IRS";
  if (site.endsWith("ftb.ca.gov")) return "California's Franchise Tax Board (FTB)";
  if (site.endsWith("tax.ny.gov")) return "New York's Department of Taxation and Finance (DTF)";
  if (site.endsWith("revenuquebec.ca")) return "Revenu Québec";
  return "CRA";
}

/**
 * The forms a person's return needs that aren't out yet for its year (`formsNotOut`: a later year prints only its own
 * forms, never the year before's, and names a form new in it till it prints it, such as 2026's Schedule 3-A), by the
 * agency that publishes them, in the rules' order, each title once. A state's
 * return the return has whose form (`form`, Form IL-1040) the year neither prints nor names (a state new in its year)
 * names it by the state's `agency`: a state's rules can come before its forms do.
 */
export function formsNotOut(rules: RuleSet, evaluation: Evaluation, personId: string): { agency: string; forms: string[] }[] {
  const byAgency = new Map<string, Set<string>>();
  const add = (agency: string, title: string) => byAgency.set(agency, (byAgency.get(agency) ?? new Set()).add(title));
  for (const each of rules.formsNotOut) {
    if (evaluation.evaluate(personId, each.applies).value !== true) continue;
    add(agencyOf(each.site, rules), each.title);
  }
  // A form's title starts with its name: "Form 540, California Resident Income Tax Return".
  const isForm = (title: string, form: string) => title === form || title.startsWith(`${form},`);
  for (const state of statesOf(rules, evaluation, personId)) {
    if (state.agency === undefined) continue;
    const known = [...rules.forms.values(), ...rules.formsNotOut].some((form) => isForm(form.title, state.form));
    if (!known) add(state.agency, state.form);
  }
  return [...byAgency].map(([agency, forms]) => ({ agency, forms: [...forms] }));
}

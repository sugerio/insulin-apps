import { COUNTRY_ADJECTIVES, NO_INCOME_TAX_STATES, OUTSIDE_US, PROVINCE_NAMES, SUPPORTED_STATES, US_STATE_NAMES, abroadDeadline, filesJointly, filingDeadline, formatDate, formsNotOut, formsToAdd, isAdult, printBlockers, returnsOf, type Province, type Slip, type TaxYear, type UsState } from "#shared";
import { Dec } from "../../shared/engine/decimal.ts";
import { decide } from "../../shared/engine/decide.ts";
import type { Evaluation } from "../../shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../shared/engine/forms.ts";
import { documentName, type FormLanguage, type FormSpec, type PersonalFact, type Question, type RuleSet } from "../../shared/engine/rules.ts";
import { rulesFor } from "../../shared/rules/index.ts";
import { buildReturnPdf, type TooLong, type Worksheet, type WorksheetRow } from "./forms-pdf.ts";
import { hintsOf, stillApplied } from "./hints.ts";
import { ApiError, conflict, logError, notFound } from "./http.ts";
import type { YearRef } from "./people.ts";
import { openYear } from "./returns.ts";
import { engineInputOf, loadWorkspace, printYear, spouseResult } from "./workspace.ts";

// A return printed on the official forms (the CRA's, and for a resident of Quebec Revenu Québec's TP-1 and schedules
// after them; or the IRS's Form 1040 and its schedules), with a worksheet: built on request from what is stored, only
// once the return is finished (shared/print.ts). The PDFs are downloaded from canada.ca, revenuquebec.ca or irs.gov the
// first time anyone prints on them and kept in D1 (form_files) once for everyone, as they are the same public forms for
// all; a file whose SHA-256 isn't the one the layout was measured on is refused, so a form its publisher changed is
// never filled in the wrong places. A year prints only on its own forms (compile.ts): while some of a later year's
// forms aren't out, its return prints the forms that are, and a worksheet that names the others first.

type Db = D1Database;

/** Where the forms come from. `checkHash` is off only in tests, which print on blank stand-in pages. */
export interface FormSource {
  fetch: (url: string) => Promise<Uint8Array>;
  checkHash: boolean;
}

const MAX_FORM_BYTES = 4 * 1024 * 1024;

/**
 * Who publishes a form, for the messages: the CRA on canada.ca, Revenu Québec on revenuquebec.ca, the IRS on irs.gov,
 * California's Franchise Tax Board on ftb.ca.gov, New York's Department of Taxation and Finance on tax.ny.gov.
 */
function publisherOf(url: string): { name: string; site: string } {
  const host = new URL(url).hostname;
  if (host.endsWith("revenuquebec.ca")) return { name: "Revenu Québec", site: "revenuquebec.ca" };
  if (host.endsWith("irs.gov")) return { name: "the IRS", site: "irs.gov" };
  if (host.endsWith("ftb.ca.gov")) return { name: "the Franchise Tax Board", site: "ftb.ca.gov" };
  if (host.endsWith("tax.ny.gov")) return { name: "the New York State Department of Taxation and Finance", site: "tax.ny.gov" };
  return { name: "the CRA", site: "canada.ca" };
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// canada.ca never answers a request without a User-Agent and revenuquebec.ca refuses it (403); a Worker's fetch sends
// none of its own. canada.ca also drops a bot's User-Agent that has no contact URL (measured 2026-11-23: "Mozilla/5.0
// (compatible; Insulin Apps Taxi)" and "Taxi/1.0" are dropped, the same with "+https://…" added are answered), so keep
// the URL. ftb.ca.gov is the other way round: it refuses (403) a User-Agent with "https://" in it, and answers the same
// one naming the site without its scheme (measured 2026-11-24), so it gets that. tax.ny.gov answers the usual one
// (measured 2026-11-24).
const USER_AGENT = "Mozilla/5.0 (compatible; InsulinAppsTaxi/1.0; +https://taxi.insulinapps.com)";
const FTB_USER_AGENT = "Mozilla/5.0 (compatible; InsulinAppsTaxi/1.0; +taxi.insulinapps.com)";
/** The User-Agent a publisher's site answers. */
export const userAgentFor = (url: string) => (new URL(url).hostname.endsWith("ftb.ca.gov") ? FTB_USER_AGENT : USER_AGENT);
// One form's download, its body included. The sites answer in a second or two; a first print downloads its few forms
// one after another, and the whole print has to answer well within the 100 seconds Cloudflare waits for a response.
const DOWNLOAD_TIMEOUT_MS = 15_000;

/** The forms from their publishers' sites, through `send` (a test's stand-in for fetch), each within `timeoutMs`. */
export function officialForms(send: typeof fetch = fetch, timeoutMs = DOWNLOAD_TIMEOUT_MS): FormSource {
  return {
    checkHash: true,
    async fetch(url) {
      const { name, site } = publisherOf(url);
      const signal = AbortSignal.timeout(timeoutMs);
      const download = async () => {
        const response = await send(url, { headers: { Accept: "application/pdf", "User-Agent": userAgentFor(url) }, signal });
        const type = response.headers.get("Content-Type") ?? "";
        if (!response.ok || !type.startsWith("application/pdf")) {
          throw new ApiError("unavailable", `${capital(name)}'s form couldn't be downloaded from ${site} (HTTP ${response.status}). Try again later.`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > MAX_FORM_BYTES) throw new ApiError("unavailable", `${capital(name)}'s form from ${site} is larger than expected.`);
        return bytes;
      };
      try {
        // Settled by the timeout too, whether or not `send` and the body honour the signal.
        return await new Promise<Uint8Array>((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          download().then(resolve, reject);
        });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (signal.aborted) throw new ApiError("unavailable", `${capital(name)}'s form couldn't be downloaded: ${site} didn't answer in time. Try again later.`);
        logError("form_download_failed", error, { site });
        throw new ApiError("unavailable", `${capital(name)}'s form couldn't be downloaded: ${site} couldn't be reached. Try again later.`);
      }
    },
  };
}

export const craForms = officialForms();

/**
 * A person's return on the forms, with the worksheet. In French (`language` fr), Revenu Québec's forms are printed on
 * their French versions; the CRA's forms and the worksheet stay in English.
 */
export async function printReturn(
  db: Db,
  owner: string,
  year: YearRef,
  personId: string,
  source: FormSource,
  now: number,
  language: FormLanguage = "en",
): Promise<{ bytes: Uint8Array<ArrayBuffer>; name: string }> {
  const { row, view } = await openYear(db, owner, year);
  if (!view.adults.some((adult) => adult.personId === personId)) throw notFound("There is no such return in this year");
  // A joint return is the person preparing's: the spouse has none of their own to print.
  const members = returnsOf(view).find((each) => each.personId === personId)?.members;
  if (!members) throw notFound("This person is on a joint return: print it from the return of the person preparing");
  const rules = rulesFor(view.country, year.year);
  if (!rules) throw notFound(`No tax rules for ${year.year}`);
  if (rules.forms.size === 0 && rules.formsNotOut.length === 0) throw notFound("Printing this return on the official forms isn't available yet");
  const workspace = await loadWorkspace(db, owner, row.id);
  const evaluation = decide(rules, engineInputOf(view, workspace));
  const evaluated = evaluation.result();
  const people = evaluated.people;
  const result = people.find((person) => person.personId === personId)!;
  // The dependants this return claims, with what is still unanswered about each, as Finish shows them.
  const selfId = view.people.find((each) => each.relationship === "self")?.id;
  const dependants = evaluation.input.family.dependants
    .filter((dependant) => members.includes(dependant.claimedBy ?? selfId ?? ""))
    .flatMap((dependant) => {
      const asked = evaluated.dependants.find((each) => each.dependantId === dependant.id);
      return asked ? [{ name: dependant.name, result: asked }] : [];
    });
  const blockers = printBlockers(printYear(rules, view.issues, workspace), result, spouseResult(view, people, personId), dependants);
  if (blockers.length > 0) {
    throw conflict(`The return isn't finished, so its forms can't be printed yet: ${blockers.map((blocker) => blocker.text).join(" ")}`);
  }
  // Step 1 names the spouse even when their return isn't prepared here: the other adult in the profile.
  const partner = view.people.find((each) => each.id !== personId && isAdult(each.relationship));
  const facts = personalFacts(evaluation.input, personId, {
    spouseName: partner?.name,
    spouseBirthDate: partner?.birthDate,
    provinceName: (code) => PROVINCE_NAMES[code as Province] ?? code,
    joint: filesJointly(view),
  });
  const filled = fillForms(rules, evaluation, personId, facts, language);
  const forms = [];
  for (const each of filled) forms.push({ filled: each, template: await formTemplate(db, each.form, source, now) });
  const person = view.people.find((each) => each.id === personId)!;
  const accepted = await db
    .prepare("SELECT person_id, hint, decision, effect, previous FROM hint_decisions WHERE org_id = ? AND tax_year_id = ? AND person_id = ? AND decision = 'accepted' ORDER BY decided_at")
    .bind(owner, row.id, personId)
    .all<{ person_id: string; hint: string; decision: "accepted"; effect: string | null; previous: string }>();
  // Only the savings that still hold: one whose answers were changed since isn't applied any more.
  const applied = accepted.results.length > 0 ? stillApplied(accepted.results, hintsOf(view, workspace), workspace.answers) : [];
  const worksheet = (tooLong: TooLong[]) =>
    worksheetOf(rules, evaluation, view, {
      personId,
      name: person.name,
      slips: workspace.slips.filter((slip) => slip.personId === personId),
      answers: workspace.answers[personId] ?? {},
      hints: applied.map(({ hint, effect }) => ({ hint, effect })),
      forms: filled.map((each) => each.form),
      notOut: formsNotOut(rules, evaluation, personId),
      left: filled.flatMap((each) => (each.left.length > 0 ? [{ form: each.form, names: each.left }] : [])),
      slipsLeft: filled.flatMap((each) => (each.slipsLeft.length > 0 ? [{ form: each.form, names: each.slipsLeft }] : [])),
      tooLong,
      now,
    });
  return { bytes: new Uint8Array(await buildReturnPdf(forms, worksheet)), name: `Taxi ${year.year} ${COUNTRY_ADJECTIVES[view.country]} return - ${person.name}.pdf` };
}

/** Where the copies of the official forms are kept: not anyone's profile, as they are the same public forms for all. */
export const SHARED_FORMS = "*";

/** A form's PDF: the copy kept, or downloaded from its publisher's site and kept for everyone. */
async function formTemplate(db: Db, form: FormSpec, source: FormSource, now: number): Promise<Uint8Array> {
  const kept = await db.prepare("SELECT sha256, bytes FROM form_files WHERE org_id = ? AND url = ?").bind(SHARED_FORMS, form.url).first<{ sha256: string; bytes: ArrayBuffer | Uint8Array }>();
  if (kept && (!source.checkHash || kept.sha256 === form.sha256)) return kept.bytes instanceof Uint8Array ? kept.bytes : new Uint8Array(kept.bytes);
  const bytes = await source.fetch(form.url);
  const sha256 = await sha256Of(bytes);
  if (source.checkHash && sha256 !== form.sha256) {
    const { name, site } = publisherOf(form.url);
    throw new ApiError(
      "unavailable",
      `${capital(name)} has changed ${form.title} on ${site} since this app measured it, so it isn't filled in. The app needs an update for the new form.`,
    );
  }
  await db
    .prepare(
      `INSERT INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(org_id, url) DO UPDATE SET sha256 = excluded.sha256, bytes = excluded.bytes, fetched_at = excluded.fetched_at`,
    )
    .bind(SHARED_FORMS, form.url, sha256, bytes, now)
    .run();
  return bytes;
}

async function sha256Of(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface WorksheetInput {
  personId: string;
  name: string;
  slips: Slip[];
  answers: Record<string, string | boolean>;
  hints: { hint: string; effect: string | null }[];
  forms: FormSpec[];
  /** The forms the return needs that aren't out yet for its year, by agency: they aren't printed. */
  notOut: { agency: string; forms: string[] }[];
  /** The dependants a form's table had no room for, by form. */
  left: { form: FormSpec; names: string[] }[];
  /** A table of slips with no room for some (Form IT-2 has two W-2 records): they go on another copy of the form. */
  slipsLeft: { form: FormSpec; names: string[] }[];
  /** The texts too long for their boxes even at 8 points, left off the forms: to write in by hand. */
  tooLong: TooLong[];
  now: number;
}

/** An answer as the worksheet lists it: its question, and the answer in words (an option's label, an amount). */
export function answerRow(rules: RuleSet, question: Question, value: string | boolean): WorksheetRow {
  const shown =
    typeof value === "boolean"
      ? value
        ? "Yes"
        : "No"
      : question.type === "money"
        ? money(Dec.from(value))
        : question.type === "percent"
          ? `${value}%`
          : (question.optionLabels?.[value] ?? value);
  // A group's part is named with its group: "Self-employment or business income: Gross income".
  const parent = question.parent ? rules.questions.get(question.parent) : undefined;
  return { text: parent ? `${parent.ask}: ${question.ask}` : question.ask, amount: shown };
}

/** The worksheet: how to file, the result, what went in (slips, answers, applied hints), and every line worked out. */
function worksheetOf(rules: RuleSet, evaluation: Evaluation, view: TaxYear, input: WorksheetInput): Worksheet {
  const line = (id: string) => evaluation.line(input.personId, id).value;
  const prepared = new Date(input.now).toISOString().slice(0, 10);
  const formNames = input.forms.map((form) => form.title).join("; ");
  // A table of dependants with no room for some: the instructions ask for them on a statement attached to the form.
  const statements: WorksheetRow[] = input.left.map(({ form, names }) => ({
    text: `A statement with your other ${form.id === "F2441" ? "qualifying persons" : "dependents"}, attached to ${form.title.split(",")[0]}`,
    notes: [`${form.title.split(",")[0]} has room for ${form.dependants!.columns}: list ${names.join(", ")} with the same details, as its instructions say`],
  }));
  const copies: WorksheetRow[] = input.slipsLeft.map(({ form, names }) => ({
    text: `Another ${form.title.split(",")[0]} for your other forms`,
    notes: [`${form.title.split(",")[0]} has room for ${form.slips!.columns}: fill in another copy, the same way, for ${names.join(", ")}`],
  }));
  const toAdd: WorksheetRow[] = [...statements, ...copies, ...formsToAdd(rules, evaluation, input.personId).map(({ form, why }) => ({ text: form, notes: [why] }))];
  const otherForms = toAdd.length > 0 ? 'the forms under "Forms to fill in yourself", below, and any other form not listed above' : "any form not listed above";
  const byHand = byHandRows(input.tooLong);
  const tooLong = byHand.length > 0 ? 'each entry under "Still to do by hand", below, too long for its box on the form; ' : "";
  const { intro, result } =
    rules.country === "us"
      ? usWorksheet(rules, line, {
          prepared,
          formNames,
          otherForms,
          tooLong,
          joint: filesJointly(view),
          state: evaluation.input.people.find((each) => each.id === input.personId)?.province ?? null,
        })
      : canadaWorksheet(rules, evaluation, line, input.personId, { prepared, formNames, otherForms, tooLong });
  // Some forms not out yet: the worksheet says so first, instead of naming the forms before it as the whole return, and
  // keeps only its last paragraph (every line below): the others tell how to file, and name forms the PDF doesn't hold.
  if (input.notOut.length > 0) {
    intro.splice(0, intro.length - 1, [
      `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. Not ready to file yet: these ${view.year} forms aren't out yet, so Taxi doesn't print them: they are listed under "Forms not out yet", below.`,
      formNames ? `Before this worksheet are the forms that are out, filled in with what Taxi knows: ${formNames}.` : "None of this return's forms is out yet, so none comes before this worksheet.",
      `Don't file until every form is out: Taxi adds each one once its agency puts out its ${view.year} version, and this worksheet shows every amount until then.`,
    ].join(" "));
  }
  const notOut: WorksheetRow[] = input.notOut.flatMap(({ agency, forms }) => forms.map((form) => ({ text: `${agency}: ${form}` })));
  const slips: WorksheetRow[] = input.slips.map((slip) => {
    const type = rules.slips.get(slip.type);
    return {
      text: `${documentName(type, slip.type)} from ${slip.issuer}`,
      notes: Object.entries(slip.boxes).map(([box, amount]) => `${type?.receipt ? "" : `Box ${box} `}${type?.boxes[box] ?? ""}: ${type?.counts.includes(box) || type?.codes[box] ? amount : money(Dec.from(amount))}`),
    };
  });

  const answers: WorksheetRow[] = [...rules.questions.values()]
    .filter((question) => question.id in input.answers)
    .map((question) => answerRow(rules, question, input.answers[question.id]!));

  const hints: WorksheetRow[] = input.hints.flatMap(({ hint, effect }) => {
    const spec = rules.hints.get(hint);
    return spec ? [{ text: spec.title, ...(effect ? { amount: `saves ${money(Dec.from(effect))}` } : {}) }] : [];
  });

  // Every line the return reads that has an amount, in the rules' order: the forms', the schedules' and worksheets'.
  const lines: WorksheetRow[] = evaluation
    .linesOf(input.personId)
    .map((id) => rules.lines.get(id)!)
    .flatMap((each) => {
      const value = line(each.id);
      if (value === null || value.isZero()) return [];
      return [{ text: `${each.id}  ${each.label}`, amount: money(value), notes: [`= ${each.text}`, ...(each.source ? [each.source] : [])] }];
    });

  return {
    title: `${input.name}: ${view.year} ${COUNTRY_ADJECTIVES[view.country]} return worksheet`,
    intro,
    sections: [
      ...(notOut.length > 0 ? [{ heading: "Forms not out yet", rows: notOut }] : []),
      { heading: "Result", rows: result },
      ...(byHand.length > 0 ? [{ heading: "Still to do by hand", rows: byHand }] : []),
      ...(toAdd.length > 0 ? [{ heading: "Forms to fill in yourself", rows: toAdd }] : []),
      { heading: "Slips, receipts and notices", rows: slips.length > 0 ? slips : [{ text: "None." }] },
      { heading: "Answers", rows: answers },
      ...(hints.length > 0 ? [{ heading: "Hints applied", rows: hints }] : []),
      { heading: "How each line is worked out", rows: lines },
    ],
  };
}

interface WorksheetText {
  prepared: string;
  formNames: string;
  otherForms: string;
  /** The start of what is still to do by hand when some texts were too long for their boxes: they come first. */
  tooLong: string;
}

/** What a box with a personal fact holds, as the worksheet names it. */
const FACT_BOXES: Record<PersonalFact, string> = {
  firstName: "first name",
  lastName: "last name",
  birthDate: "date of birth",
  province: "province",
  spouseFirstName: "spouse's first name",
  spouseLastName: "spouse's last name",
  spouseBirthDate: "spouse's date of birth",
  spouseName: "spouse's name",
  returnNames: "names on the return",
  name: "name",
};

/**
 * The texts too long for their boxes, as the worksheet lists them: the form, its page and the box (what it holds, and
 * its column in a table: "employer 2"), then the whole text, to write in by hand. The same text in the same box on
 * several pages (Form 540's names on each page) is one row.
 */
function byHandRows(tooLong: TooLong[]): WorksheetRow[] {
  const rows = new Map<string, { form: string; box: string; text: string; pages: number[] }>();
  for (const { form, page, key, text } of tooLong) {
    const [name, column] = key.split("@");
    const field = form.fields.find((each) => each.key === key);
    const what = field?.kind === "text" ? FACT_BOXES[field.fact] : name!.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const box = column ? `${what} ${column}` : what;
    const title = form.title.split(",")[0]!;
    const row = rows.get(`${title}\n${box}\n${text}`) ?? { form: title, box, text, pages: [] };
    if (!row.pages.includes(page)) row.pages.push(page);
    rows.set(`${title}\n${box}\n${text}`, row);
  }
  return [...rows.values()].map(({ form, box, text, pages }) => ({
    text: `${form}, ${pages.length > 1 ? `pages ${pages.slice(0, -1).join(", ")} and ${pages.at(-1)}` : `page ${pages[0]}`}, ${box}`,
    notes: [text],
  }));
}

/** A Canadian return's worksheet text: how to file (a resident of Quebec files two returns), and the result. */
function canadaWorksheet(
  rules: RuleSet,
  evaluation: Evaluation,
  line: (id: string) => Dec | null,
  personId: string,
  { prepared, formNames, otherForms, tooLong }: WorksheetText,
): { intro: string[]; result: WorksheetRow[] } {
  const refund = line("T1.48400");
  const owing = line("T1.48500");
  // A resident of Quebec files two returns, the federal one and Revenu Québec's TP-1, each with its own result.
  const quebec = evaluation.input.people.find((each) => each.id === personId)?.province === "QC";
  const quebecOwing = line("TP1.479");

  const result: WorksheetRow[] = [
    owing && !owing.isZero() ? { text: "Balance owing (line 48500)", amount: money(owing) } : { text: "Refund (line 48400)", amount: money(refund ?? Dec.ZERO) },
    ...["T1.15000", "T1.23600", "T1.26000", "T1.42000", "T1.42800", "T1.43500", "T1.43700"].map((id) => ({
      text: `${rules.lines.get(id)!.label} (line ${id.split(".")[1]})`,
      amount: money(line(id) ?? Dec.ZERO),
    })),
    ...(quebec
      ? [
          quebecOwing && !quebecOwing.isZero()
            ? { text: "Quebec balance due (TP-1 line 479)", amount: money(quebecOwing) }
            : { text: "Quebec refund (TP-1 line 478)", amount: money(line("TP1.478") ?? Dec.ZERO) },
          ...["TP1.199", "TP1.275", "TP1.299", "TP1.432", "TP1.450"].map((id) => ({
            text: `${rules.lines.get(id)!.label} (TP-1 line ${id.split(".")[1]})`,
            amount: money(line(id) ?? Dec.ZERO),
          })),
        ]
      : []),
  ];

  return {
    intro: quebec
      ? [
          `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. As a resident of Quebec you file two returns, and both are here, filled in with what Taxi knows: first the federal return on the CRA's forms, then your Quebec return on Revenu Québec's TP-1 and its schedules: ${formNames}.`,
          "Filled in for you: in Step 1 of the T1, your name, date of birth, marital status and province, and your spouse's or partner's first name and net income; on pages 1 and 2 of the TP-1, your name and date of birth, whether you had a spouse, and your spouse's name, date of birth and net income; on both returns and on each schedule and form above, every row Taxi works out. A row left blank is one Taxi doesn't know or that doesn't apply to you.",
          `Still to do by hand before you file on paper: ${tooLong}on both returns, your social insurance number, mailing address and your spouse's or partner's social insurance number; on the T1, your email address, language and the other Step 1 questions; on the TP-1, your sex, language of communication and the other questions on page 1; any blank row of a schedule that applies to you (such as each child's details on Schedule C); and ${otherForms}. Keep your slips and receipts; the CRA and Revenu Québec may ask for them.`,
          "Mail the two returns in two parts, each signed: the federal return (the T1 for residents of Quebec, with its schedules and forms) to the CRA, at your tax centre; the TP-1, with its schedules, to Revenu Québec.",
          "To file online: copy the amounts into tax software certified for NETFILE and for Revenu Québec's NetFile Québec, and file both returns there.",
          "Every line Taxi works out is listed below with how it was worked out.",
        ]
      : [
          `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. Before this worksheet are the CRA's own forms, filled in with what Taxi knows: ${formNames}.`,
          "Filled in for you: in Step 1 of the T1, your name, date of birth, marital status and province of residence, and your spouse's or partner's first name and net income; on the T1 and on each schedule and form above, every row Taxi works out. A row left blank is one Taxi doesn't know or that doesn't apply to you.",
          `Still to do by hand before you file on paper: ${tooLong}in Step 1 of the T1, your social insurance number, mailing address, email address and language, your spouse's or partner's social insurance number, and the other questions (Elections Canada, income exempt under the Indian Act, the organ donor registry); any blank row of a schedule that applies to you (such as each dependant's details, or each property's address); and ${otherForms} (such as Schedule 7 for RRSP contributions, Form T1135, or a provincial form such as ON428-A). Then sign the T1 and mail it with the other forms to your tax centre. Keep your slips and receipts; the CRA may ask for them.`,
          "To file online: copy the amounts into NETFILE-certified tax software and file there.",
          "Every line Taxi works out is listed below with how it was worked out.",
        ],
    result,
  };
}

/**
 * A state return Taxi prepares with the federal one, as the worksheet sums it up: the rules' line that says the return
 * has it (`files`), its form, the lines of its result, what is left to fill in by hand (and what only some returns have
 * left, `more`, from their lines) and where to send it.
 */
interface StateWorksheet {
  name: string;
  files: string;
  form: string;
  refund: string;
  owing: string;
  lines: string[];
  todo: (joint: boolean) => string;
  more?: (joint: boolean, line: (id: string) => Dec | null) => string[];
  mail: string;
}

/**
 * FTB 3514's Part IX on a return with the Foster Youth Tax Credit (line 39), in the 3514 Booklet's words (Step 10, lines
 * 31 to 33): Taxi checked line 31's box for each person who claims it (a, the primary taxpayer, is the person preparing,
 * the first name on Form 540; b the spouse on a joint return). Line 32, a name in foster care different from the
 * return's, and line 33, each claimant's own consent, or else a letter or other proof attached, are left to them.
 */
function fosterYouthTodo(joint: boolean, line: (id: string) => Dec | null): string[] {
  if (!(line("F3514.39")?.gt(Dec.ZERO) ?? false)) return [];
  const own = line("CAL.ownFosterYouth") ?? Dec.ZERO;
  const you = own.eq(Dec.ONE);
  const spouse = joint && (line("CAL.fosterYouths")?.gt(own) ?? false);
  const consent = "the California Department of Social Services (CDSS) sharing limited information about";
  const proof = "a letter issued by a county or state agency confirming";
  const status = "status as a foster youth at or after age 13, or other proof of that status.";
  const [checked, name, box, otherwise] =
    you && spouse
      ? [
          "line 31a (Primary Taxpayer) for you and line 31b (Spouse/RDP) for your spouse",
          "in each of your columns, the first and last name each of you had",
          `on line 33, each of you checks your own box (33a for you, 33b for your spouse) if you consent to ${consent} you with the Franchise Tax Board to verify your eligibility for the credit (consent is optional, and each of you may only consent for yourself)`,
          `For each of you who doesn't check it, attach to this return ${proof} that person's ${status}`,
        ]
      : you
        ? [
            "line 31a (Primary Taxpayer) for you",
            "the first and last name you had",
            `check line 33a if you consent to ${consent} you with the Franchise Tax Board to verify your eligibility for the credit (consent is optional, and you may only consent for yourself)`,
            `If you don't check it, attach to this return ${proof} your ${status}`,
          ]
        : [
            "line 31b (Spouse/RDP) for your spouse",
            "in the Spouse/RDP column, the first and last name your spouse had",
            `your spouse checks line 33b if they consent to ${consent} them with the Franchise Tax Board to verify their eligibility for the credit (consent is optional, and only your spouse may give it)`,
            `If your spouse doesn't check it, attach to this return ${proof} their ${status}`,
          ];
  return [
    `California's Foster Youth Tax Credit (FTB 3514, Part IX): Taxi checked ${checked}. Still to do by hand: on line 32, ${name} while in foster care, only if it is different from the name on this return; and ${box}. ${otherwise}`,
  ];
}

const STATE_WORKSHEETS: StateWorksheet[] = [
  {
    name: "California",
    files: "CAL.files",
    form: "Form 540",
    refund: "F540.115",
    owing: "F540.111",
    lines: ["F540.17", "F540.19", "F540.31", "F540.64", "F540.78"],
    todo: (joint) =>
      `California: Form 540 and its schedules come after the federal forms, filled in the same way. Still to do by hand: the SSNs or ITINs (${joint ? "yours, your spouse's" : "yours"} and each dependent's), your address and county, ${joint ? "your dates of birth" : "your date of birth"}, any contributions, the care providers on FTB 3506 and each child's details on FTB 3514 if you have them; then sign Form 540${joint ? " (both of you)" : ""} and attach Copy B of each W-2 that shows California wages.`,
    more: fosterYouthTodo,
    mail: "Mail Form 540 to the Franchise Tax Board, separately from the federal return: with a payment, to PO Box 942867, Sacramento CA 94267-0001; otherwise to PO Box 942840, Sacramento CA 94240-0001. Or file it free online with CalFile or other e-file software (ftb.ca.gov/file).",
  },
  {
    name: "New York",
    files: "NYS.files",
    form: "Form IT-201",
    refund: "IT201.78",
    owing: "IT201.80",
    lines: ["IT201.33", "IT201.38", "IT201.46", "IT201.58", "IT201.62", "IT201.76"],
    todo: (joint) =>
      `New York: Form IT-201 and its forms come after the federal forms, filled in the same way, with Form IT-2 for your W-2s. Still to do by hand: the social security numbers (${joint ? "yours, your spouse's" : "yours"} and each dependent's), ${joint ? "your dates of birth" : "your date of birth"}, your mailing and home address, your county, school district name and code, the answers at items G and I, each dependent's details at item H, the care providers on Form IT-216, each child's details on Forms IT-213 and IT-215, each student's details and school on Form IT-272, the employers' and payers' addresses and identification numbers on Forms IT-2 and IT-1099-R, and any voluntary contributions (Form IT-227); then sign Form IT-201${joint ? " (both of you)" : ""}. Don't send Forms W-2.`,
    mail: "Mail Form IT-201 to the New York State Department of Taxation and Finance, separately from the federal return: with a payment (and Form IT-201-V), to State Processing Center, PO Box 15555, Albany NY 12212-5555; otherwise to State Processing Center, PO Box 61000, Albany NY 12261-0001. Or file it online with e-file software (tax.ny.gov, search: e-file).",
  },
];

/**
 * A US return's worksheet text: what Taxi filled in, what is left to fill in by hand, and how to file (by mail to the
 * IRS, at the address irs.gov gives for the state, or by e-file); for a state return Taxi prepares (STATE_WORKSHEETS),
 * the same for it, filed apart with the state; for another state, that its return is filed elsewhere; and the result,
 * from the rules' result lines.
 */
function usWorksheet(
  rules: RuleSet,
  line: (id: string) => Dec | null,
  { prepared, formNames, otherForms, tooLong, joint, state }: WorksheetText & { joint: boolean; state: string | null },
): { intro: string[]; result: WorksheetRow[] } {
  const named = (id: string) => `${rules.lines.get(id)!.label} (line ${id.split(".")[1]})`;
  const carLoan = line("S1A.30")?.gt(Dec.ZERO) ?? false;
  const business = line("S1.3")?.gt(Dec.ZERO) ?? false;
  const education = (line("F8863.7")?.gt(Dec.ZERO) ?? false) || (line("F8863.18")?.gt(Dec.ZERO) ?? false);
  const foreignCredit = line("US.form1116")?.eq(Dec.ONE) ?? false;
  const exclusion = line("US.feie")?.eq(Dec.ONE) ?? false;
  const owing = line("F1040.37");
  const result: WorksheetRow[] = [
    owing && !owing.isZero() ? { text: named("F1040.37"), amount: money(owing) } : { text: named("F1040.34"), amount: money(line("F1040.34") ?? Dec.ZERO) },
    ...["F1040.9", "F1040.11a", "F1040.12e", "F1040.15", "F1040.16", "F1040.24", "F1040.33"].map((id) => ({ text: named(id), amount: money(line(id) ?? Dec.ZERO) })),
  ];
  const states = STATE_WORKSHEETS.filter((each) => rules.lines.has(each.files) && (line(each.files)?.eq(Dec.ONE) ?? false));
  for (const each of states) {
    const stateNamed = (id: string) => `${each.name}: ${rules.lines.get(id)!.label} (${each.form}, line ${id.split(".")[1]})`;
    const stateOwing = line(each.owing);
    result.push(
      stateOwing && !stateOwing.isZero()
        ? { text: stateNamed(each.owing), amount: money(stateOwing) }
        : { text: stateNamed(each.refund), amount: money(line(each.refund) ?? Dec.ZERO) },
      ...each.lines.map((id) => ({ text: stateNamed(id), amount: money(line(id) ?? Dec.ZERO) })),
    );
  }
  const abroad = state === OUTSIDE_US;
  const due = formatDate(filingDeadline("us", rules.year));
  const otherState = abroad
    ? [
        `You lived outside the United States on December 31: there is no state return. Living outside the United States on ${due}, and your main place of work is outside the United States too, you have until ${formatDate(abroadDeadline(rules.year))} to file and pay (attach a statement saying so); interest on tax owed still runs from ${due}. Working in the United States, the return is due ${due}.`,
      ]
    : state === null || states.length > 0 || !(state in US_STATE_NAMES) || SUPPORTED_STATES.includes(state as UsState)
      ? []
      : [
          NO_INCOME_TAX_STATES.includes(state as UsState)
            ? `${US_STATE_NAMES[state as UsState]} has no state income tax return for wages and interest.`
            : `Taxi prepares your federal return only: file your ${US_STATE_NAMES[state as UsState]} return with other software.`,
        ];
  return {
    intro: [
      `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. Before this worksheet are the IRS's own forms, filled in with what Taxi knows: ${formNames}.`,
      `Filled in for you: on Form 1040, ${joint ? "your names" : "your name"}, your filing status, each dependent's name and relationship with the boxes that apply, and every line Taxi works out; on each schedule and form above, the names on the return and every row Taxi works out. A row left blank is one Taxi doesn't know or that doesn't apply to you.`,
      `Still to do by hand before you file on paper: ${tooLong}the social security numbers (${joint ? "yours, your spouse's" : "yours"} and each dependent's or child's) on Form 1040 and at the top of each schedule and form; your address; the questions Taxi doesn't ask (the presidential election campaign fund, digital assets, whether your main home was in the U.S., and "And in the U.S." for each dependent); your bank details if you want the refund deposited; on Form 2441, each care provider's name, address and identifying number (Part I);${carLoan ? " on Schedule 1-A, line 22, the vehicle identification number (VIN) of each car whose loan interest you deduct;" : ""}${business ? " on Schedule C, the business's description, code, name, address and accounting method, the questions at the top, Part IV about your vehicle if you deduct car expenses, and what your other expenses are in Part V; on Form 8995, each business's name;" : ""}${education ? " on page 2 of Form 8863, the student's social security number, each school's name, address and EIN with the Form 1098-T questions (line 22), and lines 23 to 26 for a student with the lifetime learning credit;" : ""}${foreignCredit ? " on each Form 1116, the Canadian tax in Canadian dollars (Part II, column p);" : ""}${exclusion ? " on Form 2555, Parts I to III: your foreign address and occupation, your employer, your tax home, and the dates of your bona fide residence in Canada (or of your days abroad);" : ""} and ${otherForms}. Then sign and date Form 1040${joint ? " (both of you)" : ""}, and attach Copy B of each Form W-2. Keep your forms and records; the IRS may ask for them.`,
      abroad
        ? "Mail the return to the IRS address for someone living in a foreign country on irs.gov/WhereToFile: it is different when you send a payment with it."
        : "Mail the return to the IRS address for your state on irs.gov/WhereToFile: it is different when you send a payment with it.",
      "To file online: copy the amounts into IRS e-file software (irs.gov/efile) and file there.",
      ...states.flatMap((each) => [each.todo(joint), ...(each.more?.(joint, line) ?? []), each.mail]),
      ...otherState,
      "Every line Taxi works out is listed below with how it was worked out.",
    ],
    result,
  };
}

function money(value: Dec): string {
  const rounded = value.roundTo(2, "HALF_UP");
  const [whole, fraction = ""] = rounded.abs().toString().split(".");
  return `${rounded.isNegative() ? "-" : ""}$${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction.padEnd(2, "0")}`;
}

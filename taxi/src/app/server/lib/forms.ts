import { PDFDocument } from "pdf-lib";
import { COUNTRY_ADJECTIVES, NO_INCOME_TAX_STATES, OUTSIDE_US, PROVINCE_NAMES, US_STATE_NAMES, abroadDeadline, filesJointly, filingDeadline, formatDate, formsNotOut, formsToAdd, isAdult, mailOf, notesOf, otherStateWages, printBlockers, returnsOf, stateJoint, statesOf, type Province, type Slip, type TaxYear, type UsState } from "#shared";
import { Dec } from "../../shared/engine/decimal.ts";
import { AUTHORIZED_SOFTWARE, byHandList, byHandSheets, listOf, listedBy } from "../../shared/engine/by-hand.ts";
import { decide } from "../../shared/engine/decide.ts";
import { EngineError } from "../../shared/engine/errors.ts";
import type { Evaluation } from "../../shared/engine/evaluate.ts";
import { fillForms, formAmount, formNumber, personalFacts, signedStyleOf, type FilledForm, type LeftOut, type PersonalFacts } from "../../shared/engine/forms.ts";
import { documentName, isRevenuQuebec, type FormLanguage, type FormSpec, type ListedAgency, type PersonalFact, type Question, type RuleSet, type StateReturn } from "../../shared/engine/rules.ts";
import { rulesFor } from "../../shared/rules/index.ts";
import { buildReturnPdf, type TooLong, type Worksheet, type WorksheetRow } from "./forms-pdf.ts";
import { hintsOf, stillApplied } from "./hints.ts";
import { ApiError, conflict, logError, notFound } from "./http.ts";
import type { YearRef } from "./people.ts";
import { openYear } from "./returns.ts";
import { engineInputOf, loadWorkspace, printYear, spouseResult } from "./workspace.ts";

// A return printed on the official forms (the CRA's; or the IRS's Form 1040 and its schedules, and a state's), with a
// worksheet: built on request from what is stored, only once the return is finished (shared/print.ts). The listed
// agencies' forms are never drawn on (engine/rules.ts LISTED_AGENCIES): Revenu Québec's TP-1 and schedules in any year,
// and until each answers, the North Carolina, Massachusetts and Minnesota Departments of Revenue's and the Connecticut
// Department of Revenue Services'. The PDF lists what goes on each of them after the forms Taxi draws (engine/by-hand.ts),
// for the person to copy by hand onto Revenu Québec's own form or Connecticut's, or to type into the state agency's own
// fill-in form, and none of them is downloaded. The PDFs are downloaded from canada.ca, irs.gov or a state's site the first time
// anyone prints on them and kept in D1 (form_files) once for everyone, as they are the same public forms for
// all; a file whose SHA-256 isn't the one the layout was measured on is refused, so a form its publisher changed is
// never filled in the wrong places. A PDF larger than a D1 row holds (Georgia's 2026 booklet, whose pages Taxi prints
// Form 500 and its schedules on, is 72 pages and over 7 MB) is kept with only the pages its forms may print, the others
// blank, so each page keeps its number (formToKeep). A form whose PDF can't be had stops the print, but for one marked
// `unavailable: listed` (those booklet pages: dor.georgia.gov refuses some downloads), which is left out and named on
// the worksheet, so the rest of the return still prints (returnPdf). A year prints only on its own forms (compile.ts):
// while some of a later year's forms aren't out, its return prints the forms that are, and a worksheet that names the
// others first.

type Db = D1Database;

/** Where the forms come from. `checkHash` is off only in tests, which print on blank stand-in pages. */
export interface FormSource {
  fetch: (url: string) => Promise<Uint8Array>;
  checkHash: boolean;
}

/** The largest PDF downloaded: Georgia's 2026 IT-511 booklet, the largest Taxi prints on, is listed at 7.36 MB. */
const MAX_FORM_BYTES = 10 * 1024 * 1024;
/**
 * The largest PDF kept as downloaded, under D1's 2,000,000 bytes a row (its other columns are small): a larger one is
 * kept with only the pages its forms may print (formToKeep).
 */
export const KEEP_LIMIT = 1_900_000;

/**
 * Who publishes a form, for the messages: the CRA on canada.ca, Revenu Québec on revenuquebec.ca, the IRS on irs.gov,
 * California's Franchise Tax Board on ftb.ca.gov, New York's Department of Taxation and Finance on tax.ny.gov, the
 * Virginia Department of Taxation on tax.virginia.gov, the New Jersey Division of Taxation on nj.gov, the Arizona
 * Department of Revenue on azdor.gov, the Kansas Department of Revenue on ksrevenue.gov, the Wisconsin Department of
 * Revenue on revenue.wi.gov, the Indiana Department of Revenue on forms.in.gov, the Iowa Department of Revenue on
 * revenue.iowa.gov, the Nebraska Department of Revenue on revenue.nebraska.gov, the Oklahoma Tax Commission on
 * oklahoma.gov, the Georgia Department of Revenue on dor.georgia.gov.
 */
function publisherOf(url: string): { name: string; site: string } {
  const host = new URL(url).hostname;
  if (host.endsWith("revenuquebec.ca")) return { name: "Revenu Québec", site: "revenuquebec.ca" };
  if (host.endsWith("irs.gov")) return { name: "the IRS", site: "irs.gov" };
  if (host.endsWith("ftb.ca.gov")) return { name: "the Franchise Tax Board", site: "ftb.ca.gov" };
  if (host.endsWith("tax.ny.gov")) return { name: "the New York State Department of Taxation and Finance", site: "tax.ny.gov" };
  if (host.endsWith("tax.virginia.gov")) return { name: "the Virginia Department of Taxation", site: "tax.virginia.gov" };
  if (host === "nj.gov" || host.endsWith(".nj.gov")) return { name: "the New Jersey Division of Taxation", site: "nj.gov" };
  if (host.endsWith("azdor.gov")) return { name: "the Arizona Department of Revenue", site: "azdor.gov" };
  if (host.endsWith("ksrevenue.gov")) return { name: "the Kansas Department of Revenue", site: "ksrevenue.gov" };
  if (host === "revenue.wi.gov" || host.endsWith(".revenue.wi.gov")) return { name: "the Wisconsin Department of Revenue", site: "revenue.wi.gov" };
  if (host === "forms.in.gov") return { name: "the Indiana Department of Revenue", site: "forms.in.gov" };
  if (host.endsWith("revenue.iowa.gov")) return { name: "the Iowa Department of Revenue", site: "revenue.iowa.gov" };
  if (host === "revenue.nebraska.gov" || host.endsWith(".revenue.nebraska.gov")) return { name: "the Nebraska Department of Revenue", site: "revenue.nebraska.gov" };
  if (host === "oklahoma.gov" || host.endsWith(".oklahoma.gov")) return { name: "the Oklahoma Tax Commission", site: "oklahoma.gov" };
  if (host === "dor.georgia.gov") return { name: "the Georgia Department of Revenue", site: "dor.georgia.gov" };
  return { name: "the CRA", site: "canada.ca" };
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A form's PDF that can't be had, answered 503: its download refused or failed (`download`), or its publisher changed it
 * since its layout was measured (`changed`). A form marked `unavailable: listed` is left out instead (returnPdf).
 */
export class FormUnavailable extends ApiError {
  constructor(
    readonly why: "download" | "changed",
    message: string,
  ) {
    super("unavailable", message);
  }
}

// canada.ca never answers a request without a User-Agent and revenuquebec.ca refuses it (403); a Worker's fetch sends
// none of its own. canada.ca also drops a bot's User-Agent that has no contact URL (measured 2026-11-23: "Mozilla/5.0
// (compatible; Insulin Apps Taxi)" and "Taxi/1.0" are dropped, the same with "+https://…" added are answered), so keep
// the URL. ftb.ca.gov is the other way round: it refuses (403) a User-Agent with "https://" in it, and answers the same
// one naming the site without its scheme (measured 2026-11-24), so it gets that. tax.ny.gov answers the usual one
// (measured 2026-11-24), and oklahoma.gov too (measured 2026-12-29).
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
          throw new FormUnavailable("download", `${capital(name)}'s form couldn't be downloaded from ${site} (HTTP ${response.status}). Try again later.`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > MAX_FORM_BYTES) throw new FormUnavailable("download", `${capital(name)}'s form from ${site} is larger than expected.`);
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
        if (signal.aborted) throw new FormUnavailable("download", `${capital(name)}'s form couldn't be downloaded: ${site} didn't answer in time. Try again later.`);
        logError("form_download_failed", error, { site });
        throw new FormUnavailable("download", `${capital(name)}'s form couldn't be downloaded: ${site} couldn't be reached. Try again later.`);
      }
    },
  };
}

export const craForms = officialForms();

/**
 * A person's return on the forms, then each listed agency's list of what goes on its forms (none of which is loaded,
 * from form_files or its site), then the worksheet (returnPdf). In French (`language` fr), Revenu Québec's list is in
 * French, for its French forms; the other forms, lists and the worksheet stay in English.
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
  const person = view.people.find((each) => each.id === personId)!;
  const accepted = await db
    .prepare("SELECT person_id, hint, decision, effect, previous FROM hint_decisions WHERE org_id = ? AND tax_year_id = ? AND person_id = ? AND decision = 'accepted' ORDER BY decided_at")
    .bind(owner, row.id, personId)
    .all<{ person_id: string; hint: string; decision: "accepted"; effect: string | null; previous: string }>();
  // Only the savings that still hold: one whose answers were changed since isn't applied any more.
  const applied = accepted.results.length > 0 ? stillApplied(accepted.results, hintsOf(view, workspace), workspace.answers) : [];
  const printed = printedReturn(rules, evaluation, {
    year: view,
    joint: filesJointly(view),
    personId,
    name: person.name,
    facts,
    language,
    slips: workspace.slips.filter((slip) => slip.personId === personId),
    people: members.map((id) => ({ personId: id, name: view.people.find((each) => each.id === id)!.name, answers: workspace.answers[id] ?? {} })),
    hints: applied.map(({ hint, effect }) => ({ hint, effect })),
    now,
  });
  const bytes = await returnPdf(printed, (form) => formTemplate(db, form, source, now, printablePages(rules, form.url)), { name: person.name, year: year.year, language });
  return { bytes: new Uint8Array(bytes), name: `Taxi ${year.year} ${COUNTRY_ADJECTIVES[view.country]} return - ${person.name}.pdf` };
}

/** A form left out of a printed return, as its PDF couldn't be had (FormUnavailable), and why. */
export interface Unavailable {
  form: FormSpec;
  why: FormUnavailable["why"];
}

/**
 * A printed return's PDF: the forms Taxi draws on, each loaded by `template`; then each listed agency's list of what goes
 * on its forms, which are set aside before any form is loaded, as they are listed, never drawn on; then the worksheet.
 * A form marked `unavailable: listed` whose PDF can't be had (Georgia's booklet pages) is left out, logged, and named on
 * the worksheet, and the rest of the return prints; any other form's stops the print (503).
 */
export async function returnPdf(
  printed: { filled: FilledForm[]; worksheet: (tooLong: TooLong[], unavailable: Unavailable[]) => Worksheet },
  template: (form: FormSpec) => Promise<Uint8Array>,
  about: { name: string; year: number; language: FormLanguage },
): Promise<Uint8Array> {
  const forms = [];
  const unavailable: Unavailable[] = [];
  // A PDF that couldn't be had for one form isn't asked for again for the next form printed on it (Georgia's four).
  const failed = new Map<string, FormUnavailable["why"]>();
  for (const each of printed.filled) {
    if (each.form.byHand || isRevenuQuebec(each.form)) continue;
    const listed = each.form.unavailable === "listed";
    const before = listed ? failed.get(each.form.url) : undefined;
    if (before) {
      unavailable.push({ form: each.form, why: before });
      continue;
    }
    try {
      forms.push({ filled: each, template: await template(each.form) });
    } catch (error) {
      if (!listed || !(error instanceof FormUnavailable)) throw error;
      logError("form_not_downloaded", error, { site: publisherOf(each.form.url).site, form: each.form.id, why: error.why });
      failed.set(each.form.url, error.why);
      unavailable.push({ form: each.form, why: error.why });
    }
  }
  return buildReturnPdf(forms, (tooLong) => printed.worksheet(tooLong, unavailable), byHandSheets(byHandList(printed.filled), about));
}

/** What a return prints besides the year's evaluation: whose it is, and what the worksheet lists of the year as stored. */
export interface PrintInput {
  year: Pick<TaxYear, "year" | "country">;
  /** A US married couple filing jointly: the return is the person preparing's, with the spouse on it. */
  joint: boolean;
  personId: string;
  name: string;
  facts: PersonalFacts;
  language: FormLanguage;
  /** The person's slips. */
  slips: Slip[];
  /** The people on the return (the person, and their spouse on a joint return), each with their answers as stored. */
  people: { personId: string; name: string; answers: Record<string, string | boolean> }[];
  /** The hints applied that still hold, with what each saves. */
  hints: { hint: string; effect: string | null }[];
  now: number;
}

/**
 * A finished return as it prints, from the year's evaluation: its forms filled in, and its worksheet once the texts too
 * long for their boxes are known. What its printing reads is noted (its result lines, its forms, and the worksheet's
 * forms to add, notes and lines), so the worksheet lists the answers this return reads and not those only the other
 * return of a couple reads. What a form can't take as its settings ask (fillForms: a negative amount on a line with no
 * box to mark it, an amount its comb has no room for) is refused with a conflict that says so.
 */
export function printedReturn(
  rules: RuleSet,
  evaluation: Evaluation,
  input: PrintInput,
): { filled: FilledForm[]; worksheet: (tooLong: TooLong[], unavailable?: Unavailable[]) => Worksheet } {
  const { personId } = input;
  const read = evaluation.reading();
  const filled = read.during(() => {
    for (const id of evaluation.resultOf(personId)) evaluation.line(personId, id);
    try {
      return fillForms(rules, evaluation, personId, input.facts, input.language);
    } catch (error) {
      if (error instanceof EngineError && error.code === "unprintable") throw conflict(error.message);
      throw error;
    }
  });
  const worksheet = (tooLong: TooLong[], unavailable: Unavailable[] = []) =>
    read.during(() =>
      worksheetOf(rules, evaluation, {
        year: input.year,
        joint: input.joint,
        personId,
        name: input.name,
        slips: input.slips,
        people: input.people,
        read,
        hints: input.hints,
        // A form left out, its PDF not had, isn't before the worksheet: it is named as not downloaded.
        forms: filled.flatMap((each) => (each.form.byHand || unavailable.some((left) => left.form.id === each.form.id) ? [] : [each.form])),
        unavailable,
        listed: filled.flatMap((each) => (each.form.byHand ? [each.form] : [])),
        notOut: formsNotOut(rules, evaluation, personId),
        left: filled.flatMap((each) => (each.left.length > 0 ? [{ form: each.form, people: each.left }] : [])),
        slipsLeft: filled.flatMap((each) => (each.slipsLeft.length > 0 ? [{ form: each.form, names: each.slipsLeft }] : [])),
        tooLong,
        now: input.now,
      }),
    );
  return { filled, worksheet };
}

/** Where the copies of the official forms are kept: not anyone's profile, as they are the same public forms for all. */
export const SHARED_FORMS = "*";

/**
 * The pages of the PDF published at `url` that a form of the rules printed on it may print: every page but those each
 * of them never prints (`printPages.never`), or null for all of them (a form that prints every page, or none there).
 */
export function printablePages(rules: RuleSet, url: string): Set<number> | null {
  const forms = [...rules.forms.values()].filter((form) => form.url === url);
  if (forms.length === 0 || forms.some((form) => !form.printPages)) return null;
  return new Set(forms.flatMap((form) => Array.from({ length: form.pages }, (_, index) => index + 1).filter((page) => !form.printPages!.never.includes(page))));
}

/**
 * What to keep of a form's PDF, downloaded and checked against its layout's SHA-256: the PDF itself within `limit`, or
 * else a copy with only the pages its forms may print, every other page blank at its own size so that each page keeps
 * its number, when that is within it; null when neither is (it is then printed on as downloaded, and not kept).
 */
export async function formToKeep(bytes: Uint8Array, printable: Set<number> | null, limit = KEEP_LIMIT): Promise<Uint8Array | null> {
  if (bytes.byteLength <= limit) return bytes;
  if (printable === null) return null;
  const source = await PDFDocument.load(bytes);
  const pages = source.getPages();
  if (pages.every((_, index) => printable.has(index + 1))) return null;
  const out = await PDFDocument.create();
  const kept = pages.flatMap((_, index) => (printable.has(index + 1) ? [index] : []));
  const copied = await out.copyPages(source, kept);
  pages.forEach((page, index) => {
    const at = kept.indexOf(index);
    if (at >= 0) out.addPage(copied[at]!);
    else out.addPage([page.getWidth(), page.getHeight()]);
  });
  const slim = await out.save();
  return slim.byteLength <= limit ? slim : null;
}

/** A form's PDF: the copy kept, or downloaded from its publisher's site and kept for everyone (formToKeep). */
async function formTemplate(db: Db, form: FormSpec, source: FormSource, now: number, printable: Set<number> | null = null): Promise<Uint8Array> {
  const kept = await db.prepare("SELECT sha256, bytes FROM form_files WHERE org_id = ? AND url = ?").bind(SHARED_FORMS, form.url).first<{ sha256: string; bytes: ArrayBuffer | Uint8Array }>();
  if (kept && (!source.checkHash || kept.sha256 === form.sha256)) return kept.bytes instanceof Uint8Array ? kept.bytes : new Uint8Array(kept.bytes);
  const bytes = await source.fetch(form.url);
  const sha256 = await sha256Of(bytes);
  if (source.checkHash && sha256 !== form.sha256) {
    const { name, site } = publisherOf(form.url);
    throw new FormUnavailable(
      "changed",
      `${capital(name)} has changed ${form.title} on ${site} since this app measured it, so it isn't filled in. The app needs an update for the new form.`,
    );
  }
  // A copy too large to keep even with only its printed pages is printed on as downloaded, and downloaded again next time.
  const keep = await formToKeep(bytes, printable);
  if (keep === null) {
    logError("form_not_kept", new Error(`${form.url}: ${bytes.byteLength} bytes`), { site: publisherOf(form.url).site });
    return bytes;
  }
  await db
    .prepare(
      `INSERT INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(org_id, url) DO UPDATE SET sha256 = excluded.sha256, bytes = excluded.bytes, fetched_at = excluded.fetched_at`,
    )
    .bind(SHARED_FORMS, form.url, sha256, keep, now)
    .run();
  return keep;
}

async function sha256Of(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface WorksheetInput {
  year: Pick<TaxYear, "year" | "country">;
  joint: boolean;
  personId: string;
  name: string;
  slips: Slip[];
  people: PrintInput["people"];
  /** What the return's printing reads (Evaluation.reading). */
  read: Pick<ReturnType<Evaluation["reading"]>, "answers">;
  hints: { hint: string; effect: string | null }[];
  /** The forms drawn on, before the worksheet. */
  forms: FormSpec[];
  /** The listed agencies' forms, listed before the worksheet for the person to copy by hand or type in (by-hand.ts). */
  listed: FormSpec[];
  /** The forms the return needs that aren't out yet for its year, by agency: they aren't printed. */
  notOut: { agency: string; forms: string[] }[];
  /** The forms left out as their PDF couldn't be had (returnPdf): they aren't printed either. */
  unavailable: Unavailable[];
  /** The dependants a form's table had no room for, by form, with what its statement gives for each. */
  left: { form: FormSpec; people: LeftOut[] }[];
  /** A table of slips with no room for some (Form IT-2 has two W-2 records): they go on another copy of the form. */
  slipsLeft: { form: FormSpec; names: string[] }[];
  /**
   * The texts left off the forms, too long for their boxes even at 8 points or with a character the PDF can't print: to
   * write in by hand.
   */
  tooLong: TooLong[];
  now: number;
}

/**
 * What a statement's column gives for a dependant, as the worksheet lists it: the text, an amount as the form writes it
 * (in whole dollars on a whole-dollar form, New York's: "0"; with its cents otherwise: "0.00"), X for a ticked box, and
 * what to do with a box left blank or one only the person can fill in.
 */
function detailText(form: FormSpec, detail: LeftOut["details"][number]): string {
  if (detail.tick !== undefined) return detail.tick ? "X" : "leave blank";
  if (detail.text !== undefined) return detail.text || "leave blank";
  if (detail.amount === undefined) return "fill in yourself";
  if (detail.amount === null) return "leave blank";
  // As the form writes its amounts, but signed: a statement has no box to mark a loss in.
  const style = signedStyleOf(form);
  if (form.wholeDollars && detail.amount.isInteger()) return formNumber(detail.amount, style);
  const { dollars, cents } = formAmount(detail.amount, style);
  return `${dollars}.${cents}`;
}

/** An answer as the worksheet lists it: its question, and the answer in words (an option's label, an amount, a date). */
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
          : question.type === "date"
            ? formatDate(value)
            : (question.optionLabels?.[value] ?? value);
  // A group's part is named with its group: "Self-employment or business income: Gross income".
  const parent = question.parent ? rules.questions.get(question.parent) : undefined;
  return { text: parent ? `${parent.ask}: ${question.ask}` : question.ask, amount: shown };
}

/** The worksheet: how to file, the result, what went in (slips, answers, applied hints), and every line worked out. */
function worksheetOf(rules: RuleSet, evaluation: Evaluation, input: WorksheetInput): Worksheet {
  const line = (id: string) => evaluation.line(input.personId, id).value;
  const prepared = new Date(input.now).toISOString().slice(0, 10);
  const formNames = input.forms.map((form) => form.title).join("; ");
  const listedNames = input.listed.map((form) => form.title).join("; ");
  // Each listed agency's list before the worksheet, with the forms it lists.
  const lists = [...new Set(input.listed.map(listedBy))].map((agency) => ({ agency, titles: input.listed.filter((form) => listedBy(form) === agency).map((form) => form.title).join("; ") }));
  // A table of dependants with no room for some: the instructions ask for them on a statement attached to the form, or on
  // a separate sheet. With the table's statement, what it says, and each one's details to copy, as the form writes them.
  const statements: WorksheetRow[] = input.left.map(({ form, people }) => {
    const statement = form.dependants!.statement;
    if (!statement) {
      return {
        text: `A statement with your other dependents, attached to ${form.title.split(",")[0]}`,
        notes: [`${form.title.split(",")[0]} has room for ${form.dependants!.columns}: list ${people.map(({ name }) => name).join(", ")} with the same details, as its instructions say`],
      };
    }
    return { text: statement.title, notes: [statement.note, ...people.map(({ name, details }) => `${name}: ${details.map((detail) => `${detail.heading}: ${detailText(form, detail)}`).join("; ")}`)] };
  });
  // On a whole-dollar form (New York's), the amounts written by hand are rounded as Taxi rounds those it prints.
  const copies: WorksheetRow[] = input.slipsLeft.map(({ form, names }) => ({
    text: `Another ${form.title.split(",")[0]} for your other forms`,
    notes: [
      `${form.title.split(",")[0]} has room for ${form.slips!.columns}: fill in another copy, the same way, for ${names.join(", ")}${
        form.wholeDollars ? ", in whole dollars (the form prints the cents): leave out cents under 50, and round 50 cents or more up to the next dollar" : ""
      }`,
    ],
  }));
  const toAdd: WorksheetRow[] = [...statements, ...copies, ...formsToAdd(rules, evaluation, input.personId).map(({ form, why }) => ({ text: form, notes: [why] }))];
  const notes: WorksheetRow[] = notesOf(rules, evaluation, input.personId, "worksheet").map((text) => ({ text }));
  const otherForms = toAdd.length > 0 ? 'the forms under "Forms to fill in yourself", below, and any other form not listed above' : "any form not listed above";
  const byHand = byHandRows(input.tooLong);
  // Why each was left off the form: too long for its box, or with a character the PDF can't print (forms-pdf.ts).
  const why = [
    ...(input.tooLong.some((each) => each.why === "long") ? ["too long for its box on the form"] : []),
    ...(input.tooLong.some((each) => each.why === "characters") ? ["with a character Taxi can't print"] : []),
  ].join(", or ");
  const tooLong = byHand.length > 0 ? `each entry under "Still to do by hand", below, ${why}; ` : "";
  const { intro, result, stateSections = [] }: { intro: string[]; result: WorksheetRow[]; stateSections?: Worksheet["sections"] } =
    rules.country === "us"
      ? usWorksheet(rules, line, {
          prepared,
          formNames,
          otherForms,
          tooLong,
          joint: input.joint,
          adults: evaluation.input.people
            .filter((each) => each.id === input.personId || input.joint)
            .sort((a, b) => Number(b.id === input.personId) - Number(a.id === input.personId))
            .map((each) => ({
              who: each.id === input.personId ? ("self" as const) : ("spouse" as const),
              province: each.province,
              returns: statesOf(rules, evaluation, input.personId).map((state) => state.code),
            })),
          replaced: otherStateWages(rules, evaluation, input.personId).replaced.map((id) => (id === input.personId ? "self" : "spouse")),
          mail: mailOf(rules, evaluation, input.personId),
          lists,
          stateForms: input.forms.some((form) => new URL(form.url).hostname !== "www.irs.gov"),
        })
      : canadaWorksheet(rules, evaluation, line, input.personId, { prepared, formNames, otherForms, tooLong }, listedNames);
  // Some forms not out yet: the worksheet says so first, instead of naming the forms before it as the whole return, and
  // keeps only its last paragraph (every line below): the others tell how to file, and name forms the PDF doesn't hold.
  // Each state's notes, said there after its filing steps, get a section of their own instead (stateSections): what Taxi
  // leaves out of a state's return, which can make its amounts too high, is no filing step (SUG-10200).
  if (input.notOut.length > 0) {
    intro.splice(0, intro.length - 1, [
      `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. Not ready to file yet: these ${input.year.year} forms aren't out yet, so Taxi doesn't print them: they are listed under "Forms not out yet", below.`,
      // A form Taxi lists that is out comes before the worksheet too, even when none of those it fills in is out.
      formNames
        ? `Before this worksheet are the forms that are out, filled in with what Taxi knows: ${formNames}.`
        : input.unavailable.length > 0
          ? "None of the forms Taxi fills in for this return comes before this worksheet."
          : lists.length > 0
            ? "None of the forms Taxi fills in for this return is out yet."
            : "None of this return's forms is out yet, so none comes before this worksheet.",
      ...lists.map(({ agency, titles }) =>
        `Before this worksheet${formNames ? " too" : ""} is ${listOf(agency)} that are out, which Taxi doesn't fill in: ${titles}.`,
      ),
      input.notOut.some(({ agency }) => agency === "Revenu Québec")
        ? `Don't file until every form is out: once its agency puts out its ${input.year.year} version, Taxi adds each of the CRA's forms, and for each of Revenu Québec's the list of what to copy onto it by hand (Taxi doesn't fill them in); this worksheet shows every amount until then.`
        : `Don't file until every form is out: Taxi adds each one once its agency puts out its ${input.year.year} version, and this worksheet shows every amount until then.`,
    ].join(" "));
  }
  // A form left out, its PDF not had (returnPdf): said after the paragraph naming the forms before the worksheet, and
  // named first, as a form not out yet is, with where to print it from and how to fill it in meanwhile.
  if (input.unavailable.length > 0) {
    const sites = [...new Set(input.unavailable.map(({ form }) => publisherOf(form.url).site))].join(" and ");
    const titles = input.unavailable.map(({ form }) => form.title).join("; ");
    const one = input.unavailable.length === 1;
    intro.splice(
      1,
      0,
      input.unavailable.every(({ why }) => why === "changed")
        ? `Not ready to file yet: ${titles} on ${sites} ${one ? "has" : "have"} changed since Taxi measured ${one ? "it" : "them"}, so ${one ? "it isn't" : "they aren't"} printed: ${one ? "it is" : "they are"} listed under "Forms not downloaded", below.`
        : `Not ready to file yet: Taxi couldn't download ${titles} from ${sites}, so ${one ? "it isn't" : "they aren't"} printed: ${one ? "it is" : "they are"} listed under "Forms not downloaded", below.`,
    );
  }
  const notDownloaded: WorksheetRow[] = input.unavailable.map(({ form, why }) => {
    const { name, site } = publisherOf(form.url);
    return {
      text: `${name.replace(/^the /, "")}: ${form.title}`,
      notes: [
        // A changed form's lines may have moved or changed meaning: the amounts below are for the version Taxi measured.
        why === "changed"
          ? `The form on ${site} has changed since Taxi measured it, so Taxi doesn't fill it in until it is updated for the new form. You can print the form from ${form.url}, but check each of its lines against its instructions before you copy an amount from "How each line is worked out", below: a line may have moved or changed.`
          : `Taxi couldn't download it from ${site} when it printed this return, so it isn't printed here. Print your return again later to get it, or print the form from ${form.url} and copy its lines from "How each line is worked out", below.`,
      ],
    };
  });
  const notOut: WorksheetRow[] = input.notOut.flatMap(({ agency, forms }) => forms.map((form) => ({ text: `${agency}: ${form}` })));
  const slips: WorksheetRow[] = input.slips.map((slip) => {
    const type = rules.slips.get(slip.type);
    return {
      text: `${documentName(type, slip.type)} from ${slip.issuer}`,
      notes: Object.entries(slip.boxes).map(([box, amount]) => `${type?.receipt ? "" : `Box ${box} `}${type?.boxes[box] ?? ""}: ${type?.counts.includes(box) || type?.codes[box] ? amount : money(Dec.from(amount))}`),
    };
  });

  const hints: WorksheetRow[] = input.hints.flatMap(({ hint, effect }) => {
    const spec = rules.hints.get(hint);
    return spec ? [{ text: spec.title, ...(effect ? { amount: `saves ${money(Dec.from(effect))}` } : {}) }] : [];
  });

  // Every line the return reads that has an amount, in the rules' order: the forms', the schedules' and worksheets'. A
  // shared state line is there once for each state's return it is read for, its label naming the state (`linesOf`).
  const lines: WorksheetRow[] = evaluation.linesOf(input.personId).flatMap((id) => {
    const value = line(id);
    if (value === null || value.isZero()) return [];
    const each = evaluation.describe(input.personId, id);
    return [{ text: `${id.split("@")[0]}  ${each.label}`, amount: money(value), notes: [`= ${each.formula}`, ...(each.source ? [each.source] : [])] }];
  });

  // The answers this return's printing read, and no other, once its lines, forms and notes are all worked out: one kept
  // on the year that nothing here read (another state's or province's, one behind a condition that is no, or one only
  // the other return of a couple reads) changes nothing printed. Those of each person on the return, by name on a joint
  // return: an answer read as `spouse.answer.X` is the spouse's. Never one about an identifying number
  // (Question.identifier): what it leads to is under "Forms to fill in yourself" and "Notes on filing". Nor a best
  // decision's, the app's choice: decide() sets a stored one aside.
  const answers = input.people.map(({ personId, name, answers: stored }) => ({
    heading: input.people.length > 1 ? `${name}'s answers this return uses` : "Answers this return uses",
    rows: input.read
      .answers(personId)
      .map((id) => rules.questions.get(id)!)
      .filter((question) => question.id in stored && !question.identifier && !question.best)
      .map((question) => answerRow(rules, question, stored[question.id]!)),
  }));

  return {
    title: `${input.name}: ${input.year.year} ${COUNTRY_ADJECTIVES[input.year.country]} return worksheet`,
    intro,
    sections: [
      ...(notDownloaded.length > 0 ? [{ heading: "Forms not downloaded", rows: notDownloaded }] : []),
      ...(notOut.length > 0 ? [{ heading: "Forms not out yet", rows: notOut }] : []),
      { heading: "Result", rows: result },
      ...(byHand.length > 0 ? [{ heading: "Still to do by hand", rows: byHand }] : []),
      ...(toAdd.length > 0 ? [{ heading: "Forms to fill in yourself", rows: toAdd }] : []),
      ...(notes.length > 0 ? [{ heading: "Notes on filing", rows: notes }] : []),
      ...(input.notOut.length > 0 ? stateSections : []),
      { heading: "Slips, receipts and notices", rows: slips.length > 0 ? slips : [{ text: "None." }] },
      ...answers,
      ...(hints.length > 0 ? [{ heading: "Hints applied", rows: hints }] : []),
      { heading: "How each line is worked out", rows: lines },
    ],
  };
}

interface WorksheetText {
  prepared: string;
  formNames: string;
  otherForms: string;
  /** The start of what is still to do by hand when some texts were left off their boxes: they come first. */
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
  lastNameLetters: "first four letters of last name",
  spouseLastNameLetters: "first four letters of spouse's last name",
  givenNames: "first name",
  surname: "last name",
  spouseGivenNames: "spouse's first name",
  spouseSurname: "spouse's last name",
};

/**
 * The texts left off their boxes (too long for them, or with a character the PDF can't print), as the worksheet lists
 * them: the form, its page and the box (what it holds, and its column in a table: "employer 2"), then the whole text, to
 * write in by hand. The same text in the same box on several pages (Form 540's names on each page) is one row.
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

/**
 * The person's number on a Canadian return, as the worksheet asks it to be written by hand: right whether they have a
 * SIN, another number from the CRA or neither, and never saying which (Question.identifier).
 */
const SIN_BY_HAND = "your social insurance number (or the tax number the CRA gave you instead, or nothing if you have neither)";
const SPOUSE_SIN_BY_HAND = "your spouse's or partner's social insurance number (or the tax number the CRA gave them instead, or nothing if they have neither)";
/** The same on the TP-1: no source says it takes the CRA's number, so only a SIN (Taxi Lead's decision, SUG-8020). */
const TP1_SIN_BY_HAND = "your social insurance number, if you have one, and your spouse's or partner's, if they have one";

/**
 * A Canadian return's worksheet text: how to file (a resident of Quebec files two returns, the TP-1 on Revenu Québec's
 * own forms, filled in by hand from the list, `listedNames`), and the result.
 */
function canadaWorksheet(
  rules: RuleSet,
  evaluation: Evaluation,
  line: (id: string) => Dec | null,
  personId: string,
  { prepared, formNames, otherForms, tooLong }: WorksheetText,
  listedNames: string,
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
          `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. As a resident of Quebec you file two returns. Your federal return is here on the CRA's own forms, filled in with what Taxi knows: ${formNames}. Your Quebec return goes on Revenu Québec's own TP-1 and schedules, which Taxi doesn't fill in: print them from revenuquebec.ca and copy onto them by hand what the list before this worksheet gives for each line and box${listedNames ? `: ${listedNames}` : ""}.`,
          "Filled in for you: in Step 1 of the T1, your name, date of birth, marital status and province, and your spouse's or partner's first name and net income; on the T1 and on each schedule and form of the CRA above, every row Taxi works out. In the list for the TP-1: your name and date of birth, whether you had a spouse, your spouse's name, date of birth and net income, and every row Taxi works out on the TP-1 and its schedules. A row left blank, or not in the list, is one Taxi doesn't know or that doesn't apply to you.",
          `Still to do by hand before you file on paper: ${tooLong}on the TP-1 and its schedules, every entry of the list; on both returns, your mailing address; on the T1, ${SIN_BY_HAND}, ${SPOUSE_SIN_BY_HAND}, your email address, language and the other Step 1 questions; on the TP-1, ${TP1_SIN_BY_HAND}, your sex, language of communication and the other questions on page 1; any blank row of a schedule that applies to you (such as each child's details on Schedule C); and ${otherForms}. Keep your slips and receipts; the CRA and Revenu Québec may ask for them.`,
          "Mail the two returns in two parts, each signed: the federal return (the T1 for residents of Quebec, with its schedules and forms) to the CRA, at your tax centre; the TP-1 you filled in, with its schedules, to Revenu Québec.",
          `To file online: copy the amounts into tax software certified for NETFILE for the federal return, and for the TP-1 into software Revenu Québec has authorized (its list for people filing their own return: ${AUTHORIZED_SOFTWARE}).`,
          "Every line Taxi works out is listed below with how it was worked out.",
        ]
      : [
          `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. Before this worksheet are the CRA's own forms, filled in with what Taxi knows: ${formNames}.`,
          "Filled in for you: in Step 1 of the T1, your name, date of birth, marital status and province of residence, and your spouse's or partner's first name and net income; on the T1 and on each schedule and form above, every row Taxi works out. A row left blank is one Taxi doesn't know or that doesn't apply to you.",
          `Still to do by hand before you file on paper: ${tooLong}in Step 1 of the T1, ${SIN_BY_HAND}, your mailing address, email address and language, ${SPOUSE_SIN_BY_HAND}, and the other questions (Elections Canada, income exempt under the Indian Act, the organ donor registry); any blank row of a schedule that applies to you (such as each dependant's details, or each property's address); and ${otherForms} (such as Schedule 7 for RRSP contributions, Form T1135, or a provincial form such as ON428-A). Then sign the T1 and mail it with the other forms to your tax centre. Keep your slips and receipts; the CRA may ask for them.`,
          "To file online: copy the amounts into NETFILE-certified tax software and file there.",
          "Every line Taxi works out is listed below with how it was worked out.",
        ],
    result,
  };
}

/**
 * The numbers a US return asks for, as the worksheet asks them to be written by hand: right whether a person has a social
 * security number, an ITIN or ATIN in its place, or none yet, and never saying which (Question.identifier).
 */
const NUMBERS_BY_HAND = "the social security numbers, or the ITIN or ATIN in their place, of those who have one";

/**
 * A state's notes on this return: each of its notes whose line is 1 (California's on FTB 3514's Part IX, with the Foster
 * Youth Tax Credit; Virginia's deductions Taxi doesn't claim).
 */
export function stateNotes(state: StateReturn, line: (id: string) => Dec | null): string[] {
  return state.notes.filter((note) => line(note.line)?.eq(Dec.ONE) ?? false).map((note) => note.text);
}

/**
 * What a state's return has left to do by hand, as the worksheet says it: the state's `toDo`, filing alone or jointly,
 * then its notes on this return (stateNotes).
 */
export function stateToDo(state: StateReturn, joint: boolean, line: (id: string) => Dec | null): string[] {
  return [joint ? state.toDo.joint : state.toDo.alone, ...stateNotes(state, line)];
}

/**
 * A US return's worksheet text: what Taxi filled in, what is left to fill in by hand, and how to file (by mail to the
 * IRS, at the address irs.gov gives for the state, or by e-file); for a state return Taxi prepares (the rules' `states`),
 * the same for it, filed apart with the state, and the list of what to type into its agency's fill-in forms (or to write
 * by hand on them, Connecticut's) for a state whose forms Taxi lists (`lists`); for another state, that its return is
 * filed elsewhere; and the result, from the rules' result lines. Each state return of the person's is said apart, a
 * nonresident's beside their own state's, and each of a state's returns when its filing holds more than one (rules.ts
 * StateReturn.title). `stateSections` are each state return's notes on this return under its name, which the worksheet
 * shows instead of the intro's filing steps while a form isn't out.
 */
function usWorksheet(
  rules: RuleSet,
  line: (id: string) => Dec | null,
  {
    prepared,
    formNames,
    otherForms,
    tooLong,
    joint,
    adults,
    replaced,
    mail,
    lists,
    stateForms,
  }: WorksheetText & {
    joint: boolean;
    /**
     * The person, and their spouse on a joint return: where each lived on December 31 (a state, ABROAD, or null when not
     * said), and the states whose return this return has for them (statesOf), their own state's or another's.
     */
    adults: { who: "self" | "spouse"; province: string | null; returns: string[] }[];
    replaced: ("self" | "spouse")[];
    mail: string | null;
    /** A state's own forms print after the IRS's (2026's Virginia, New Jersey, New York and Arizona forms; 2025's California and New York). */
    stateForms: boolean;
    /** A listed state's forms, which Taxi lists for the person to type into its agency's fill-in forms, or write by hand on them. */
    lists: { agency: ListedAgency; titles: string }[];
  },
): { intro: string[]; result: WorksheetRow[]; stateSections: Worksheet["sections"] } {
  const named = (id: string) => `${rules.lines.get(id)!.label} (line ${id.split(".")[1]})`;
  const business = line("S1.3")?.gt(Dec.ZERO) ?? false;
  const education = (line("F8863.7")?.gt(Dec.ZERO) ?? false) || (line("F8863.18")?.gt(Dec.ZERO) ?? false);
  const foreignCredit = line("US.form1116")?.eq(Dec.ONE) ?? false;
  const exclusion = line("US.feie")?.eq(Dec.ONE) ?? false;
  const owing = line("F1040.37");
  const result: WorksheetRow[] = [
    owing && !owing.isZero() ? { text: named("F1040.37"), amount: money(owing) } : { text: named("F1040.34"), amount: money(line("F1040.34") ?? Dec.ZERO) },
    ...["F1040.9", "F1040.11a", "F1040.12e", "F1040.15", "F1040.16", "F1040.24", "F1040.33"].map((id) => ({ text: named(id), amount: money(line(id) ?? Dec.ZERO) })),
  ];
  const states = rules.states.filter((each) => line(each.files)?.eq(Dec.ONE) ?? false);
  for (const each of states) {
    const stateNamed = (id: string) => `${each.name}: ${rules.lines.get(id)!.label} (${each.form}, line ${id.split(".")[1]})`;
    const stateOwing = line(each.balance.owing);
    result.push(
      stateOwing && !stateOwing.isZero()
        ? { text: stateNamed(each.balance.owing), amount: money(stateOwing) }
        : { text: stateNamed(each.balance.refund), amount: money(line(each.balance.refund) ?? Dec.ZERO) },
      ...each.worksheet.map((id) => ({ text: stateNamed(id), amount: money(line(id) ?? Dec.ZERO) })),
    );
  }
  const abroad = adults[0]!.province === OUTSIDE_US;
  const due = formatDate(filingDeadline("us", rules.year));
  const otherState = [
    ...(abroad
      ? [
          `You lived outside the United States on December 31: there is no state return. Living outside the United States on ${due}, and your main place of work is outside the United States too, you have until ${formatDate(abroadDeadline(rules.year))} to file and pay (attach a statement saying so); interest on tax owed still runs from ${due}. Working in the United States, the return is due ${due}.`,
        ]
      : []),
    // Each spouse's own state on a joint return, unless Taxi prepares its return for them, or the nonresident return of a
    // state a W-2 shows wages in takes its place (otherStateWages). Spouses in the same state have one. Someone Taxi
    // prepares another state's return for (a nonresident's) gets more than the federal return, so it says only that Taxi
    // doesn't prepare their own state's.
    ...adults
      .filter(({ who, province }) => who === "self" || (joint && province !== adults[0]!.province))
      .flatMap(({ who, province, returns }) =>
        province === null || !(province in US_STATE_NAMES) || returns.includes(province) || replaced.includes(who)
          ? []
          : [
              NO_INCOME_TAX_STATES.includes(province as UsState)
                ? `${US_STATE_NAMES[province as UsState]} has no state income tax return for wages and interest.`
                : who === "self"
                  ? returns.length > 0
                    ? `Taxi doesn't prepare your ${US_STATE_NAMES[province as UsState]} return: file it with other software.`
                    : `Taxi prepares your federal return only: file your ${US_STATE_NAMES[province as UsState]} return with other software.`
                  : `Taxi doesn't prepare your spouse's ${US_STATE_NAMES[province as UsState]} return: file it with other software.`,
            ],
      ),
  ];
  return {
    intro: [
      `Prepared with Taxi on ${prepared}. Taxi doesn't file returns. Before this worksheet are the IRS's${stateForms ? " and the state's" : ""} own forms, filled in with what Taxi knows: ${formNames}.${lists
        .map(({ agency, titles }) =>
          agency.entry === "typed"
            ? ` After them comes the list of what to type into the ${agency.name}'s own fill-in forms, which Taxi doesn't fill in: ${titles}.`
            : ` After them comes ${listOf(agency)}, printed from its site, which Taxi doesn't fill in: ${titles}.`,
        )
        .join("")}`,
      `Filled in for you: on Form 1040, ${joint ? "your names" : "your name"}, your filing status, each dependent's name, their relationship where one word says it (such as Child or Foster child), the boxes that apply, and every line Taxi works out; on each schedule and form above, the names on the return and every row Taxi works out. A row left blank is one Taxi doesn't know or that doesn't apply to you.`,
      `Still to do by hand before you file on paper: ${tooLong}${NUMBERS_BY_HAND} (${joint ? "yours, your spouse's" : "yours"} and each dependent's or child's) on Form 1040 and at the top of each schedule and form; your address; the questions Taxi doesn't ask (the presidential election campaign fund, whether your main home was in the U.S., and "And in the U.S." for each dependent); any other dependent's relationship (such as grandchild, niece, nephew or parent); your bank details if you want the refund deposited; on Form 2441, each care provider's name, address and identifying number (Part I);${business ? " on Schedule C, the business's description, code, name, address and accounting method, the questions at the top, Part IV about your vehicle if you deduct car expenses, and what your other expenses are in Part V; on Form 8995, each business's name;" : ""}${education ? " on page 2 of Form 8863, the student's social security number, each school's name, address and EIN with the Form 1098-T questions (line 22), and lines 23 to 26 for a student with the lifetime learning credit;" : ""}${foreignCredit ? " on each Form 1116, the Canadian tax in Canadian dollars (Part II, in foreign currency: column p on the 2025 form, q on the 2026 form);" : ""}${exclusion ? " on Form 2555, Parts I to III: your foreign address and occupation, your employer, your tax home, and the dates of your bona fide residence in Canada (or of your days abroad);" : ""} and ${otherForms}. Then sign and date Form 1040${joint ? " (both of you)" : ""}, and attach Copy B of each Form W-2. Keep your forms and records; the IRS may ask for them.`,
      // A return mailed with Form W-7 goes to the ITIN Operation, not to the usual address, and only on paper.
      ...(mail !== null
        ? [`${mail}.`]
        : [
            abroad
              ? "Mail the return to the IRS address for someone living in a foreign country on irs.gov/WhereToFile: it is different when you send a payment with it."
              : "Mail the return to the IRS address for your state on irs.gov/WhereToFile: it is different when you send a payment with it.",
            "To file online: copy the amounts into IRS e-file software (irs.gov/efile) and file there.",
          ]),
      ...states.flatMap((each) => [...stateToDo(each, stateJoint(each, joint, line), line), each.mail]),
      ...otherState,
      "Every line Taxi works out is listed below with how it was worked out.",
    ],
    result,
    stateSections: states.flatMap((each) => {
      const rows = stateNotes(each, line).map((text) => ({ text }));
      return rows.length > 0 ? [{ heading: `Notes on the ${each.title} return`, rows }] : [];
    }),
  };
}

function money(value: Dec): string {
  const rounded = value.roundTo(2, "HALF_UP");
  const [whole, fraction = ""] = rounded.abs().toString().split(".");
  return `${rounded.isNegative() ? "-" : ""}$${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction.padEnd(2, "0")}`;
}

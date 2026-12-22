import type { Evaluation, PersonResult } from "./engine/evaluate.ts";
import type { Formula } from "./engine/formula.ts";
import { documentName, type RuleSet } from "./engine/rules.ts";
import { isIssueOf, type Issue } from "./people.ts";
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
    ...person.missing.map((item) => ({ text: `Needed: ${item.ask}.`, question: item.question })),
    ...person.estimates.map((item) => ({ text: `Not answered yet: ${item.ask}.`, question: item.question, unanswered: true as const })),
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
    if (incomplete) {
      blockers.push(
        ...spouse.result.missing.map((item) => ({ text: `${on} needed: ${item.ask}.`, question: item.question, personId: theirs })),
        ...spouse.result.estimates.map((item) => ({ text: `${on} not answered yet: ${item.ask}.`, question: item.question, unanswered: true as const, personId: theirs })),
      );
    }
  }
  // The questions about the dependants this return claims, by the dependant (asked on Personal info).
  for (const { name, result } of dependants) {
    blockers.push(
      ...result.missing.map((item) => ({ text: `${name}: needed: ${item.ask}.`, question: item.question })),
      ...result.estimates.map((item) => ({ text: `${name}: not answered yet: ${item.ask}.`, question: item.question, unanswered: true as const })),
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

/** The forms a person's return needs that aren't printed (forms.yaml `formsToAdd`), each with what it is for. */
export function formsToAdd(rules: RuleSet, evaluation: Evaluation, personId: string): { form: string; why: string }[] {
  return rules.formsToAdd.flatMap((each) =>
    whoFor(evaluation, personId, each).map((name) => {
      // Each sentence follows the one before it, as `why` is shown with its full stop after it.
      const more = each.more.filter((part) => evaluation.evaluate(personId, part.when).value === true).map((part) => `. ${part.text}`);
      return { form: named(each.form, name), why: named(`${each.why}${more.join("")}`, name) };
    }),
  );
}

/**
 * Whom a form to add or a note is for on a person's return: the return (`null`) when its `applies` is yes, or, for one
 * for each dependant, each dependant the return claims whose `applies`, from their side, is yes, by their name.
 */
function whoFor(evaluation: Evaluation, personId: string, each: { applies: Formula; each?: "dependant" }): (string | null)[] {
  if (each.each !== "dependant") return evaluation.evaluate(personId, each.applies).value === true ? [null] : [];
  return evaluation
    .dependantsOf(personId)
    .filter((dependant) => evaluation.evaluate(dependant.id, each.applies).value === true)
    .map((dependant) => dependant.name);
}

const named = (text: string, name: string | null) => (name === null ? text : text.replaceAll("{name}", name));

/**
 * What a person's return says about filing that names no form to add (forms.yaml `notes`), in the rules' order: on
 * Finish all of them, on the worksheet only those that go with the return (`worksheet`).
 */
export function notesOf(rules: RuleSet, evaluation: Evaluation, personId: string, where: "finish" | "worksheet"): string[] {
  return rules.notes
    .filter((each) => !each.mail && (where === "finish" || each.worksheet))
    .flatMap((each) => whoFor(evaluation, personId, each).map((name) => named(each.text, name)));
}

/** Where a person's return is mailed instead of the usual address (a note with `mail`), or null for the usual one. */
export function mailOf(rules: RuleSet, evaluation: Evaluation, personId: string): string | null {
  return rules.notes.find((each) => each.mail && evaluation.evaluate(personId, each.applies).value === true)?.text ?? null;
}

/** The spouse's result, for printBlockers: the other adult of the year, when both returns are prepared here. */
export function spouseOf<T extends { personId: string }>(people: T[], personId: string): T | undefined {
  return people.find((each) => each.personId !== personId);
}

/** Who publishes a form, by its site, as Finish and the worksheet name them. */
export function agencyOf(site: string): string {
  if (site.endsWith("irs.gov")) return "IRS";
  if (site.endsWith("ftb.ca.gov")) return "California's Franchise Tax Board (FTB)";
  if (site.endsWith("tax.ny.gov")) return "New York's Department of Taxation and Finance (DTF)";
  if (site.endsWith("revenuquebec.ca")) return "Revenu Québec";
  return "CRA";
}

/**
 * The forms a person's return needs that aren't out yet for its year (`formsNotOut`: a later year prints only its own
 * forms, never the year before's), by the agency that publishes them, in the rules' order, each title once.
 */
export function formsNotOut(rules: RuleSet, evaluation: Evaluation, personId: string): { agency: string; forms: string[] }[] {
  const byAgency = new Map<string, Set<string>>();
  for (const each of rules.formsNotOut) {
    if (evaluation.evaluate(personId, each.applies).value !== true) continue;
    const agency = agencyOf(each.site);
    byAgency.set(agency, (byAgency.get(agency) ?? new Set()).add(each.title));
  }
  return [...byAgency].map(([agency, forms]) => ({ agency, forms: [...forms] }));
}

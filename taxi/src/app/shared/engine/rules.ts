import { z } from "zod";
import { Dec } from "./decimal.ts";
import { FormulaSyntaxError, RuleError } from "./errors.ts";
import { functionsCalled, parseFormula, references, type Formula } from "./formula.ts";

// A rule set: everything the engine knows about one country and year, compiled from the YAML rule files
// (rules/<country>/<year>/) into one JSON document that the browser and the Worker import. The engine itself knows
// nothing about any country or year.
//
// What a formula may read, by the first segment of its name:
//   param.<name>                  a number or a bracket table of the year
//   line.<form>.<line>            another line of the same person's return
//   answer.<question>             the person's answer; the question's default when there is none (an estimate)
//   <SLIP>.box<key>               that box of every one of the person's slips of that type (a list: sum, count,
//                                 countNonZero, countIssuers, max)
//   <SLIP>.slips                  how many slips of that type the person has, whatever boxes they show
//   person.age, person.province, person.role   the person's age and province (or state) on December 31, and "self"
//                                 for the person preparing or "spouse"; person.residentAllYear whether they were a
//                                 resident all year (the rule set's `residency` says of which country). person.age
//                                 is the year less the birth year: an age reached on the birthday
//   person.ageDayBefore           the age on December 31 when an age is reached on the day before the birthday, as
//                                 some tests count it (the US 65-or-older tests, for one): person.age plus 1 for
//                                 someone born on January 1, who reaches it on December 31 of the year before
//   person.birthMonth             the month the person was born, 1 to 12 (with person.age, the month they turned an
//                                 age this year, which prorates CPP in the year they turn 18 or 70)
//   family.filingStatus           a married couple's filing status where the country has one (US: joint or separate)
//   family.maritalStatus, family.partnerInYear, family.childrenUnder18, family.childrenUnder19
//                                 the year's marital status, whether the spouse's return is prepared too, and the
//                                 number of dependants under 18 (or 19) at the end of the year; also childrenUnder6,
//                                 childrenUnder7, childrenUnder15 and childrenUnder17, and family.dependants, the
//                                 dependants of any age
//   family.childMonthsUnder6      for each dependant under 18, the months on whose first day they were born and under 6
//                                 (a list: sum, min)
//   state.code, state.kind        in a line of a US state's folder (rules/us/<year>/states/<code>/) or a shared state
//                                 line (ST.*): the state of the return the line is worked out for, and the person's kind
//                                 of return there that Taxi prepares, "resident", "partYear", "nonresident" or "none"
//                                 (STATE_KINDS). A shared state line is worked out for the return of each state whose
//                                 line reads it, and read anywhere else, for the person's state on December 31
//   state.credits                 there too: "wages" when the state's own return works out the credit for tax another
//                                 state charged on wages (its entry's `credits`), "none" otherwise
//   spouse.<any of the above but param>   the same, for the spouse
//   dependants.<line>             a line with `each: dependant`, worked out for each dependant claimed on this return
//                                 (a list: sum, count, max, min)
// A line with `each: dependant` is worked out once for each dependant in the year and reads:
//   dependant.age                 the dependant's age on December 31
//   dependant.birthMonth          the month the dependant was born, 1 to 12
//   dependant.bornJanuary1        1 when the dependant was born on January 1, 0 otherwise: with dependant.age, an age
//                                 reached on the birthday was already reached on January 1 (the US care credit's
//                                 "under 13", Rev. Rul. 2003-72)
//   dependant.youngerThanYou      1 when the dependant was born on a later date than the person whose return claims them
//                                 (the person preparing's when no one is named), or, when the year's filing status is
//                                 joint, than either spouse; 0 otherwise, the same birth date included
//   dependant.monthsUnder6        the months of the year on whose first day they were born and not yet 6 (as one entry
//                                 of family.childMonthsUnder6)
//   dependant.relationship        their relationship in the Profile: "child" (the person preparing's child) or
//                                 "other_dependant"
//   dependant.answer.<question>   an answer about the dependant (a question with `dependant: true`)
//   line.<form>.<line>            another line worked out for the same dependant
//   param.<name>, family.<fact>   as above
//   return.line.<form>.<line>, return.dependants.<line>
//                                 a line of the return the dependant is on (the return that claims them, the person
//                                 preparing's when no one is named), and that return's list of a dependant line
//   sumBefore(return.dependants.<line>)
//                                 that line's total over the dependants before this one on the return, in the year's
//                                 order: a split of a return's amount that adds up to it to the cent
//   anyYounger(return.dependants.<line>)
//                                 1 when that line is 1 for a dependant younger than this one on the return (a later
//                                 birth date, or the same one and before it in the year's order, as a form's table lists
//                                 the youngest first), 0 otherwise: read youngest first, stopping at the first that is 1,
//                                 so an older one's questions are asked only once every younger one's line is 0

export const STATUSES = ["complete", "estimate", "missing"] as const;
/** How sure a value is: `estimate` when a question's default stood in for an answer, `missing` when nothing could. */
export type Status = (typeof STATUSES)[number];

export interface BracketRow {
  /** The top of the bracket; null for the last one. */
  upTo: Dec | null;
  rate: Dec;
  /**
   * The tax on the income below this bracket, as the CRA's form prints it (rounded to the cent). When every row has
   * one, the tax is the base of the amount's bracket plus its rate on the part above the bracket's floor, which is
   * exactly how the form computes it.
   */
  base?: Dec;
}
export type ParamValue = Dec | BracketRow[];

export interface Param {
  id: string;
  label: string;
  value: ParamValue;
  source: string;
}
/**
 * The parts of a return the screens group its questions into: `about` the person (Personal info), and the income,
 * deductions and credits on it.
 */
export const MODULES = ["about", "income", "deductions", "credits"] as const;
export type Module = (typeof MODULES)[number];

export interface Line {
  id: string;
  label: string;
  /** The formula as written in the rule file. */
  text: string;
  formula: Formula;
  source?: string;
  /** A line worked out from slips, shown in this module so people see what their slips already claim. */
  module?: Module;
  /** `dependant`: worked out once for each dependant in the year, reading dependant.<…> (rules.ts header). */
  each?: "dependant";
  /**
   * The code of the US state whose folder the line is in, when it reads a shared state line (ST.*) or the state of its
   * return (state.code, state.kind): it reads them for that state's return (the compiler sets it; evaluate.ts).
   */
  state?: string;
}

/**
 * Whether a line is one of the shared state lines (rules/us/2026/state-returns.yaml), `ST.*`: each is worked out for
 * the return of the state whose line reads it (Line.state), and read anywhere else, for the person's state on December
 * 31. They are the year's: a state's folder reads them, and defines none.
 */
export const isSharedStateLine = (id: string): boolean => id.startsWith("ST.");

/**
 * The shared state line of a person's wages reported to the state of the return (box 16 of the Forms W-2 whose box 15
 * names it). Where it is more than 0, a state that taxes the wages a nonresident earns there, with no agreement that
 * leaves them to the person's own state, is one they file a nonresident return in (evaluate.ts stateKind).
 */
export const STATE_WAGES_LINE = "ST.ownWages";

/**
 * The kinds of return a person files in a US state: a full-year resident's, a part-year resident's and a nonresident's.
 * A state's entry declares the kinds Taxi prepares of it (StateReturn.kinds: `resident` alone, unless it says more), and
 * a formula reads the person's as `state.kind`, which is "none" where they file no return of the state Taxi prepares.
 */
export const STATE_KINDS = ["resident", "partYear", "nonresident"] as const;
export type StateKind = (typeof STATE_KINDS)[number];

/**
 * Where a person lived in the year, as the residency history asks it (state-returns.yaml, SUG-12314): the yes/no of
 * living all year in the state they lived in on December 31, then each state in order with the day its period starts
 * (the first's is January 1), the last the December 31 state's; and the shared line that checks those answers and gives
 * the number of periods. The evaluation reads them, through that line, for the days and months a person lived in a
 * state (state.days, stateMonths) and for a part-year resident's return (stateKind).
 */
export const RESIDENCE = {
  line: "ST.residence",
  allYear: "livedInStateAllYear",
  periods: [{ state: "residence1State" }, { state: "residence2State", from: "residence2From" }, { state: "residence3State", from: "residence3From" }],
} as const;

/**
 * A question's kind of answer: an amount, a percent, a count, a yes/no, a choice, or a date (`YYYY-MM-DD`, a day of
 * the rule set's year, which a formula reads as its day of the year: January 1 is 1).
 */
export type QuestionType = "money" | "percent" | "count" | "boolean" | "choice" | "date";
/** What a formula reads a question's answer as: a number (an amount, a percent, a count, a date's day of the year), a yes/no or a text. */
const answerType = (type: QuestionType): "number" | "boolean" | "string" => (isNumberQuestion(type) || type === "date" ? "number" : type === "boolean" ? "boolean" : "string");
/** A question whose answer is a number: an amount, a percent or a count. */
export const isNumberQuestion = (type: QuestionType) => type === "money" || type === "percent" || type === "count";
export interface Question {
  id: string;
  type: QuestionType;
  ask: string;
  /** The part of the return that asks it; the screens build their forms from this. */
  module?: Module;
  /** A sentence under the question. */
  help?: string;
  /** For a question about a kind of income or expense: the slip type that shows it. Found slips answer it. */
  slip?: string;
  /** For an amount: the receipts (a slip type) that go with it, shown beside it (and, where its line adds them, added). */
  receipts?: string;
  /** For an amount: a line that works out a starting amount from documents (receipts, a notice of assessment). */
  suggest?: string;
  /** A part of a yes/no question (a group): asked in its card once it applies (self-employment's income and expenses). */
  parent?: string;
  /**
   * A part asked only when another part of its group, a choice, has one of these options: the years of a home that was
   * your residence only some of the years, the balances of a class of capital cost allowance. Or only when a line of
   * the rules, worked out with what the group's card holds, isn't zero: Form 8889's coverage once money went into the
   * HSA (by the person, or by an employer in box 12 of a W-2). It keeps a group's card to what applies; the rules read
   * such a part only in the same case.
   */
  askedWhen?: { question: string; options: string[] } | { line: string };
  /** For a yes/no question: shown when it is answered yes (what else to do, such as a form to file separately). */
  note?: string;
  /** For a choice: each option's words on screen. */
  optionLabels?: Record<string, string>;
  /**
   * For a choice: by option, a formula worked out from the person's side, the amount that option comes to, shown with
   * its words (the provincial tuition a student can transfer, the most or the federal amount). An option without one
   * shows none: one Taxi refuses, say.
   */
  optionAmounts?: Record<string, Formula>;
  /**
   * For an amount: one the return asks for as a figure, never left as none by not adding it. While the return asks it, it
   * is on its step like a choice: empty, it stays unanswered (the step and Finish wait for it); 0 is an answer. A question
   * with no default whose blank would be taken as 0 otherwise, such as the part of a Form 1099-R's code G that went to a
   * Roth IRA (Chengjun Yuan, 2026-12-25: a blank amount must not become 0).
   */
  required?: boolean;
  /**
   * For an amount: one that may be negative, as no other answer may (every other amount is refused below 0, by the server
   * and the engine's input). Only the federal AGI of a spouse whose return isn't prepared here, which New York's household
   * credits for married people filing separately add to the person's own, and which "could be 0 or a negative amount"
   * (IT-201-I, line 40, table 3, Note 2; Chengjun Yuan's condition on SUG-9138's Q4: for that answer only).
   */
  signed?: boolean;
  /**
   * The questions this one rewords: an answer to one of them meant something else, so the rules read none of them, the
   * server refuses to save one (it may only be cleared), and saving this one removes theirs in the same batch
   * (server/lib/returns.ts). New York's qualifying pension income after
   * 59½ (nyQualifyingAfter59) replaces the income after 59½ it asked before (nyPensionAfter59; Chengjun Yuan's condition
   * on SUG-9138's Q4). Each stays a question of the year, so an answer saved before isn't refused as unused.
   */
  replaces?: string[];
  /** Used, and the result marked an estimate, while the question has no answer. */
  default?: string | boolean;
  /** The default is the app's choice, not a guess: the result is complete without an answer (a hint may change it). */
  decision?: boolean;
  /**
   * For a decision: the app works the year out with each of its other options too, and keeps the one the year's returns
   * come out best with together (`decide`, in decide.ts). It is never answered: it is the app's choice. `each`: a
   * choice each person makes on their own return (Minnesota's 529 credit or subtraction), tried for each spouse filing
   * separately apart; otherwise a couple's, the same on both returns (both itemize or neither).
   */
  best?: boolean | "each";
  /** Asked about each dependant in the year (dependant.answer.<id>), not about an adult. */
  dependant?: boolean;
  /**
   * About a number that identifies the person (whether they have a SIN, or which number they have instead), never the
   * number itself, or about their immigration status (Schedule 3-A's line 8). The answer is never listed on the
   * worksheet, and neither it nor anything worked out from it goes in a log line, a usage count or AI reading: only what
   * it leads to shows (a form to add, a note).
   */
  identifier?: boolean;
  options?: string[];
  /** For a count: the least it can be, where 0 isn't an answer (Form T1032's months married, 1 to 12). */
  min?: number;
  /** For a count: the most it can be, where the year sets one (12 months, 365 days). */
  max?: number;
  /**
   * For a yes/no, a choice or a count with no default that a what-if may read before anyone was asked it (Schedule
   * 3-A's lines 7 and 8 on a return filed the other way; Form T1032's months married once a split is made). For a
   * yes/no or a choice: what a what-if counts it as while it has no answer (`counts`, the answer no outcome can be
   * better for), and the answer that can only do better (`atBest`). A hint's change and the app's best decisions are
   * worked out with `counts` (decide.ts), so no saving and no choice rests on an answer nobody gave; a hint that saves
   * only with `atBest` shows its `unanswered` words, with no amount. For a count, whose outcome needn't rise or fall
   * with it, the two are the ends of the answers it can be: a hint's what-if that reads it is worked out at each whole
   * number from one to the other, and keeps the least (hints.ts); the best decisions count `counts`. A dependant's yes/no
   * or choice (New York's nyCitizenOrNational and nyLateTin) is counted as `counts` in every what-if, never `atBest`
   * (whatIfInput). Neither is ever kept as an answer.
   */
  whatIf?: { counts: string | boolean; atBest: string | boolean };
}
export interface SlipType {
  id: string;
  title: string;
  about: string;
  boxes: Record<string, string>;
  /** Boxes that never change a return (the CRA's checks, next year's limits): not reported as unhandled. */
  informational: string[];
  /** Boxes that hold a count (months of study), not an amount of money. */
  counts: string[];
  /**
   * Boxes that hold a code from a list, not an amount: a 1099-R's distribution code (box 7), which part of Form 8949 a
   * 1099-B summary is for. A formula reads them only through sumWhere, sumRoundedWhere, sumMinWhere and countWhere.
   */
  codes: Record<string, string[]>;
  /**
   * Code boxes that also hold any other name, as printed (a W-2's box 20, the locality): the rules read their codes (NYC,
   * YONKERS), and any other place is kept as written, in capitals (`slipCode`), and matches no code.
   */
  otherNames: string[];
  /** By box of those, the names a code also goes by, as printed (a W-2's box 20: NY CITY and NEW YORK CITY are NYC). */
  aliases: Record<string, Record<string, string[]>>;
  /**
   * Amount boxes a question's help tells the person to lower from what is printed (a 1099-DIV's box 1b, the dividends not
   * qualified for them): a copy of the slip as printed is still the same slip, so `maybeSameSlip` leaves them out.
   */
  lowered: string[];
  /**
   * Boxes the person enters that aren't printed on the slip, so AI reading leaves them to the person: a W-2's box NQ, the
   * part of box 1 that is a pension from a nonqualified plan. Each has the help the slip's page shows; it is needed
   * (`neededBoxes`) on a slip whose box `neededWith` holds an amount other than 0, and can't be more than box `atMost`.
   * Left empty where it isn't needed, it is 0. Or a code box the person picks a code in, each with its words (`choices`):
   * a 1099-R's box CA5B, what it pays (uniformed services retired pay, a Survivor Benefit Plan annuity), never needed, and
   * left empty it matches no code.
   */
  asked: Record<string, AskedBox>;
  /** A receipt or notice rather than a numbered slip: its "boxes" are amounts with no number printed beside them. */
  receipt: boolean;
  /** The years it may carry, relative to the tax year (0 the year itself; -1 last year's notice of assessment). */
  printedYears: number[];
  /** How it is named on screen when its id can't be (T4A(OAS) for T4AOAS). */
  name?: string;
}

/** A box the person enters that isn't printed on the slip (SlipType.asked). */
export interface AskedBox {
  help: string;
  neededWith?: string;
  atMost?: string;
  /** For a code box: each of its codes' words on screen (a 1099-R's box CA5B: USRP is retired pay for my service in the uniformed services). */
  choices?: Record<string, string>;
  /**
   * Shown only on a slip whose box `shownWith` holds an amount other than 0 or that already holds a choice, and only where the
   * return reads it (`askedShown`): a 1099-R's box CA5B with an amount in box 2a, on a California return.
   */
  shownWith?: string;
}

/**
 * The asked boxes a slip needs and has no amount in: each whose `neededWith` box holds an amount other than 0 (a W-2's
 * box NQ when box 11 has one). Until it is entered the slip can't be confirmed and its return can't be worked out: 0 is
 * an answer, so an empty box isn't taken as one. The boxes can be as typed on a slip's form (`1,000`, `4000.`, or an
 * empty box): an amount other than 0 has a digit other than 0.
 */
export function neededBoxes(slipType: Pick<SlipType, "asked"> | undefined, boxes: Record<string, string>): string[] {
  return Object.entries(slipType?.asked ?? {})
    .filter(([box, asked]) => asked.neededWith !== undefined && (boxes[box] ?? "").trim() === "" && /[1-9]/.test(boxes[asked.neededWith] ?? ""))
    .map(([box]) => box);
}

/**
 * Whether a slip's page shows an asked box: always, but one with `shownWith` (a 1099-R's box CA5B), only on a slip whose
 * `shownWith` box holds an amount other than 0 (as typed: `9,000.`), and only where the return reads it: `read` is the
 * return's `askedBoxes` (PersonResult), `R.CA5B`. A return that doesn't read it isn't changed by it, so it isn't asked.
 * A choice already made stays shown, so it can be changed: it can refuse the return whatever the `shownWith` box holds
 * (railroad retirement, CALSCOPE.militaryPay).
 */
export function askedShown(slipType: Pick<SlipType, "id" | "asked">, box: string, boxes: Record<string, string>, read: readonly string[]): boolean {
  const asked = slipType.asked[box];
  if (asked?.shownWith === undefined) return true;
  return read.includes(`${slipType.id}.${box}`) && (/[1-9]/.test(boxes[asked.shownWith] ?? "") || (boxes[box] ?? "") !== "");
}

export const HINT_KINDS = ["saving", "info", "warning"] as const;
export type HintKind = (typeof HINT_KINDS)[number];

/** One answer a hint changes: the question, on this return or the spouse's, and its new value as a formula. */
export interface HintChange {
  spouse: boolean;
  question: string;
  text: string;
  formula: Formula;
}

/**
 * A hint: a check on a return that either proposes a change with the money it saves (`saving`) or tells the person
 * something (`info`, `warning`). `when` decides whether it shows, from this person's side. A change is a set of
 * answers; the engine works out the result of the year's returns with and without it, so a saving is never guessed.
 */
export interface Hint {
  id: string;
  kind: HintKind;
  title: string;
  text: string;
  when: Formula;
  whenText: string;
  change: HintChange[];
  /** An amount shown with the hint, and what it is. */
  amount?: { formula: Formula; text: string; label: string };
  /** For an info hint with a change: what the difference the change makes is called. */
  effectLabel?: string;
  /**
   * The what-if files the year this way instead (a married couple's US return). Only an info hint can: the person
   * changes the filing status on Personal info, as it changes who is on each return.
   */
  filingStatus?: "joint" | "separate";
  /** An info hint shown only when its what-if raises the year's outcome by $1 or more, as a saving is. */
  onlyIfSaving?: boolean;
  /**
   * For such a hint, with no `amount`: what it says instead, with no amount, when its what-if saves $1 or more only once
   * the questions with a `whatIf` it reads unanswered are answered at best (Filing jointly may raise your refund through
   * Schedule 3-A). With `questions`, only those are answered at best, the others counted as their `counts` answer, so
   * the words speak only of the questions they name: another rule set's question with a `whatIf` (New Jersey's
   * exemptions, which its NJ-1040NR's own hints speak of) can't make them show (SUG-14470).
   */
  unanswered?: { title: string; text: string; questions?: string[] };
}

/**
 * What a form's text box can hold: facts about the person that no tax line computes, kept out of the formulas. A name
 * is split at its last space (first name, last name). The TP-1 asks for the spouse's last name and date of birth too.
 * The IRS's forms ask for the spouse's whole name (filing separately), each schedule for the names on the return
 * (`returnNames`: both spouses' on a joint return), and a person's own schedule for their whole name (`name`).
 * Virginia's Form 760 asks for the first four letters of each last name, in capitals (`lastNameLetters`,
 * `spouseLastNameLetters`).
 */
export const PERSONAL_FACTS = [
  "firstName",
  "lastName",
  "birthDate",
  "province",
  "spouseFirstName",
  "spouseLastName",
  "spouseBirthDate",
  "spouseName",
  "returnNames",
  "name",
  "lastNameLetters",
  "spouseLastNameLetters",
] as const;
export type PersonalFact = (typeof PERSONAL_FACTS)[number];
/**
 * The facts never longer than a number of characters: each is written one per cell of a comb with at least as many
 * cells (Form 760's four boxes); any other text isn't written in a comb that has a number of cells.
 */
export const FACT_LENGTHS: Partial<Record<PersonalFact, number>> = { lastNameLetters: 4, spouseLastNameLetters: 4 };
/**
 * What a dependant's text box can hold: their name split at its last space, their whole name, and their year of birth.
 * A field can also write a dependant's answer to a choice question in the form's own words (`labels`).
 */
export const DEPENDANT_FACTS = ["firstName", "lastName", "name", "birthYear"] as const;
export type DependantFact = (typeof DEPENDANT_FACTS)[number];
export const FIELD_KINDS = ["amount", "count", "tick", "text", "write", "names", "date"] as const;
/**
 * How a form writes a date (a `date` field): its two-digit month (MM), day (DD) and year (YY), or its four-digit year
 * (YYYY), in the order the form asks for them, with the separator it asks for between two of them ("/", "-", "." or a
 * space), if any: MM in a comb of two cells, MMDDYYYY in a comb of eight, or MM/DD/YY in a box.
 */
export const DATE_FORMAT = /^(?:MM|DD|YYYY|YY)(?:[/\-. ]?(?:MM|DD|YYYY|YY))*$/;
/** A date as a form writes it (DATE_FORMAT), from its day of the year (January 1 is 1). */
export function formatDate(year: number, day: number, format: string): string {
  const date = new Date(Date.UTC(year, 0, day));
  const parts: Record<string, string> = {
    YYYY: String(date.getUTCFullYear()),
    YY: String(date.getUTCFullYear() % 100).padStart(2, "0"),
    MM: String(date.getUTCMonth() + 1).padStart(2, "0"),
    DD: String(date.getUTCDate()).padStart(2, "0"),
  };
  return format.replace(/YYYY|YY|MM|DD/g, (token) => parts[token]!);
}

/** Where a form's field is (form-layout.yaml): the page, and x and y in PDF points from the bottom left. */
interface FieldPlace {
  /** The form's row number, the line code of a box without one, or a named place (Step 1's `firstName`). */
  key: string;
  page: number;
  x: number;
  y: number;
  /** Written only when this is yes. */
  when?: { formula: Formula; text: string };
}
/**
 * What a form gets, by kind: an amount in dollars and cents (x is the line between them, or the right end of a `plain`
 * box with no such line; `zero` writes 0.00 where the CRA asks for an amount even when it is zero; a ratio in a plain box
 * is rounded to `decimals`, and written with all of them, zeros included, when `fixed`), a whole number (x is
 * where its box ends; with `digits`, written with that many digits, zeros included, even when it is zero; in a row of
 * one-character boxes of `cell` width, x is where they start, and a comb's `cells` are the most digits it holds), a tick
 * (x and y are the box's centre, and its `width` and `height` the oval filled on a form whose ticks are ovals) and a
 * personal fact as text (x is where it starts; a date's boxes have a cell width). An amount in a comb of `cells` of
 * `cell` width from x is written one digit per cell, the last digit in the last cell, and one in `digitCells` measured one
 * by one has its dollars' digits right-aligned to the last dollar cell and its cents in the cents cells; on a form that
 * writes its amounts unsigned, `negative` is the box or oval that marks it when it is negative.
 * `names` writes, as text, the names of the return's dependants for whom its formula, worked out from each one's side,
 * is yes (Form 1040's entry space for a head of household's qualifying child who isn't a dependent).
 * `date` writes, as text, the day of the year its formula gives (January 1 is 1) in the form's `format` (DATE_FORMAT),
 * in a box or a comb as a personal fact is; nothing when it is 0, or not worked out from what the person said: the
 * dates of a part-year resident's period in the state (state.from, state.to).
 */
export type FormField =
  | (FieldPlace & {
      kind: "amount";
      formula: Formula;
      text: string;
      zero: boolean;
      plain: boolean;
      decimals?: number;
      fixed?: true;
      cell?: number;
      cells?: number;
      digitCells?: DigitCells;
      negative?: NegativeMark;
    })
  | (FieldPlace & { kind: "count"; formula: Formula; text: string; digits?: number; cell?: number; cells?: number })
  | (FieldPlace & { kind: "tick"; formula: Formula; text: string; width?: number; height?: number })
  | (FieldPlace & { kind: "text"; fact: PersonalFact; width?: number; cell?: number })
  | (FieldPlace & { kind: "write"; text: string; width?: number })
  | (FieldPlace & { kind: "names"; formula: Formula; text: string; width?: number })
  | (FieldPlace & { kind: "date"; formula: Formula; text: string; format: string; width?: number; cell?: number });

/**
 * Where a form that writes its amounts unsigned marks a negative one beside its line: a box or oval filled to its
 * `width` and `height` (Virginia's LOSS box, Pennsylvania's LOSS oval), or a "-" written in a sign box (Ohio's),
 * centred at x and y; or, on a form Taxi lists and doesn't draw on (`byHand`), an X in a box (`cross`: Massachusetts's
 * "IF A LOSS, MARK AN X IN BOX"), which Taxi doesn't draw yet. On a listed form, `box` is the box's name, which its
 * `byHand` words name for the list.
 */
export type NegativeMark = ({ mark: "fill"; page: number; x: number; y: number; width: number; height: number } | { mark: "minus" | "cross"; page: number; x: number; y: number }) & {
  box?: string;
};

/**
 * An amount's cells measured one by one (New Jersey's, spaced unevenly around the commas and the decimal point its
 * form prints): each dollar cell's centre, left to right, and each cents cell's, which a comb of whole dollars hasn't.
 */
export interface DigitCells {
  dollars: number[];
  cents?: number[];
}

/**
 * A field of a form's table of dependants, in the column (or row) of the table it is in: worked out for the dependant
 * written there, from their side (`dependant.`), like a line with `each: dependant`, and written as 0 when `zero` says
 * so. Its `when` is about the return instead (the filer's social security number). Text is one of the
 * dependant's facts, or their answer to a choice question in the form's words (an answer with no words leaves the box
 * blank).
 */
export type DependantField =
  | (FieldPlace & { column: number; kind: "amount"; formula: Formula; text: string; zero: boolean; plain: boolean })
  | (FieldPlace & { column: number; kind: "count"; formula: Formula; text: string })
  | (FieldPlace & { column: number; kind: "tick"; formula: Formula; text: string; width?: number; height?: number })
  | (FieldPlace & { column: number; kind: "text"; fact: DependantFact; width?: number; cell?: number })
  | (FieldPlace & { column: number; kind: "choice"; question: string; labels: Record<string, string>; width?: number });

/**
 * A form's table of dependants (Form 1040's, Schedule EIC's): when `when` is yes for the return, the dependants of the
 * return for whom `which` is yes, in the year's order, one per column, as many as the form has columns. `order` puts
 * them in another: the youngest first, by the latest birth date (New York's IT-216), or, when they don't all fit, the
 * highest of an amount first (Form 2441's "three people with the highest qualifying expenses"); equal ones keep the
 * year's order. When there are more than fit and the form has a "more" box (Form 1040's "more than four dependents"),
 * it is ticked; the others are named on the worksheet, with what the table's `statement` gives for each when it has one
 * (a form with no box, such as IT-216, asks for a separate sheet). A form with neither (Schedule EIC, which counts three
 * at most) takes the first.
 */
export interface DependantTable {
  when?: Formula;
  which: Formula;
  whichText: string;
  order?: { kind: "youngest" } | { kind: "highest"; formula: Formula; text: string };
  /** The first column the dependants fill (compile.ts `start`), worked out for the return; 1 when it isn't given. */
  start?: Formula;
  columns: number;
  more?: { page: number; x: number; y: number; width?: number; height?: number };
  fields: DependantField[];
  statement?: DependantStatement;
}

/**
 * The statement or sheet a form's instructions ask for with the dependants its table has no room for: its title and
 * what it says, and its columns, each with its heading and the key of the table's field it gives, in the table's first
 * column (none: a column the person fills in, such as a social security number).
 */
export interface DependantStatement {
  title: string;
  note: string;
  columns: { heading: string; field?: string }[];
}
/**
 * A field of a form's table of slips, in the column of the table it is in: a box of the slip written there (its amount,
 * or its code as text) or the slip's issuer, when the slip's box `if.box` holds one of `if.is` (with `not`, none).
 */
export interface SlipTableField extends FieldPlace {
  column: number;
  kind: "amount" | "text";
  box?: string;
  issuer?: true;
  /** The form's own words, written when the slip's amount box `with` holds an amount (compile.ts sourceSlipField). */
  write?: string;
  with?: string;
  width?: number;
  plain: boolean;
  if?: { box: string; is: string[]; not: boolean };
}

/**
 * A form's table of slips (Form IT-2's W-2 records): the return's slips of `types` that meet one of the conditions of
 * `which`, a box `box` holding one of `is` (with `not`, none of them), the person's and, when `spouse` is yes for
 * the return, the spouse's after them, in the year's order, one per column, as many as the form has columns. The others
 * are named on the worksheet, for another copy of the form.
 */
export interface SlipTable {
  types: string[];
  which?: { box: string; is: string[]; not: boolean }[];
  spouse?: Formula;
  spouseText?: string;
  columns: number;
  fields: SlipTableField[];
}

/**
 * A bracket table printed on a form (one column per bracket, in one or more parts): the column of the bracket the amount
 * falls in gets the amount, the amount over the bracket's floor, that times the rate, and that plus the printed base.
 */
export interface FormTable {
  brackets: string;
  amount: Formula;
  amountText: string;
  /** Each printed table: its page, each column's cents line, and its rows' baselines, with the rows' numbers. */
  parts: { page: number; columns: number[]; amount: number; over: number; times: number; tax: number; rows: [string, string, string, string] }[];
}

/** A version of a print form: its file, and what goes where on it. */
export interface FormVersion {
  title: string;
  /** Where the CRA or Revenu Québec publishes it, and the SHA-256 of the file the layout was measured on. */
  url: string;
  sha256: string;
  pages: number;
  fields: FormField[];
  tables: FormTable[];
}

/** A CRA or Revenu Québec print form the app fills in (forms.yaml), measured in form-layout.yaml. */
export interface FormSpec extends FormVersion {
  id: string;
  /** Which returns get it. */
  applies: Formula;
  appliesText: string;
  /** The publisher's French version, with the same fields at that version's places. */
  french?: FormVersion;
  /** The form's table of dependants. */
  dependants?: DependantTable;
  /** The form's table of slips. */
  slips?: SlipTable;
  /**
   * Whose form it is on a joint return: the spouse's copy of a form each spouse files (Schedule C, Schedule SE) works
   * its rows out from the spouse's side, and writes the spouse's name where the form asks for the person's.
   */
  side?: "spouse";
  /** Whole dollars, with the cents printed on the form (California's): a whole amount is written without them. */
  wholeDollars?: true;
  /**
   * How the form asks to be written in, whatever its agency's host gives (compile.ts sourceForm): text in capitals, a
   * tick as a filled oval, and its amounts unsigned, a negative one marked in its line's own box or oval (`negative`
   * of each amount field) and refused on a line that has none.
   */
  capitals?: true;
  ticks?: "oval";
  negative?: "marked";
  /**
   * The form's own amount style, over its agency's host's (forms.ts styleOf): a negative amount in brackets or with a
   * minus sign (`sign`), and the thousands separated by commas or not (`separators`). A form with `negative: marked`
   * sets no sign.
   */
  sign?: "brackets" | "minus";
  separators?: boolean;
  /**
   * The pages of its PDF that don't always print, by the PDF's own numbers (compile.ts sourceForm): those it never
   * prints, and those it prints only when Taxi places something on one of a group's pages (forms.ts printedPages).
   */
  printPages?: { never: number[]; ifCompleted: number[][] };
  /**
   * The forms of an agency Taxi never draws on (LISTED_AGENCIES): the return lists what goes on each, for the person to
   * write onto the agency's own form (engine/by-hand.ts). What each box with a name instead of a line number asks for,
   * and each column's heading (`<row>@<n>`), as the form words them (in French too on a form with a French version,
   * Revenu Québec's), and what the list says of the form besides (`notes`, a US agency's).
   */
  byHand?: ByHandLabels;
}

/** A word of a listed form, in English, and in French on a form with a French version. */
export type ByHandWords = { en: string; fr?: string };

/** The words a listed form needs besides its line numbers, and its own notes for the list. */
export interface ByHandLabels {
  boxes: Record<string, ByHandWords>;
  columns: Record<string, ByHandWords>;
  notes?: string[];
}

/**
 * An agency whose forms Taxi never draws on: for each of its forms a return needs, Taxi lists what goes where
 * (engine/by-hand.ts), for the person to write onto the agency's own form. A US agency's forms are those of its state's
 * folder (rules/us/<year>/states/<code>/), with their host as a check: www.mass.gov publishes other agencies' forms
 * too. Revenu Québec's are known by their host alone.
 */
export interface ListedAgency {
  /** As the list's title names it: "your 2026 North Carolina Department of Revenue forms". */
  name: string;
  /** The domain its forms are published under, or on a subdomain of: revenuquebec.ca, ncdor.gov. */
  host: string;
  /** The US state whose folder holds its forms; none for Revenu Québec. */
  state?: string;
  /**
   * How the person writes the entries in: by hand, on its blank form printed (`hand`: Revenu Québec's), or typed into
   * its own fill-in form, which they then print (`typed`).
   */
  entry: "hand" | "typed";
}

/**
 * The agencies whose forms Taxi never draws on, each with its rule and the decision that it doesn't: the compiler
 * refuses a form of theirs without `byHand`, and `byHand` on any other form (compile.ts checkByHand). Adding one, such as
 * Colorado's Department of Revenue if its answer says its 2D-barcode rule reaches Taxi, takes one entry.
 */
export const LISTED_AGENCIES: readonly ListedAgency[] = [
  // Its guide (TP-1.G (2025-12), p. 8) asks a return filled in with software and mailed for authorized software, the
  // barcode page TPF-1.U, form TPF-1.W and an authorization number: Chengjun Yuan's decision of 2026-12-22 on SUG-4203,
  // in any year, until Revenu Québec says whether software may fill in a TP-1 that is mailed.
  { name: "Revenu Québec", host: "revenuquebec.ca", entry: "hand" },
  // The fourteen below, until each answers Taxi's letter (SUG-10856): Chengjun Yuan's decision of 2026-12-26 on SUG-10770,
  // "where the agency's rule reaches any software, or says it may reject a software-produced return, we don't draw on
  // its form until it answers". Their rules are in SUG-10763's figures, §1.1, §3.1 and §11.1, and Delaware's in
  // SUG-11026's, §9.1 (letter 12 of SUG-10856).
  // 17 NCAC 01C .0601 (c): "Any person who reproduces a form of the Department for use by a taxpayer shall submit a
  // draft of the substitute form to the Department each year for approval."
  { name: "North Carolina Department of Revenue", host: "ncdor.gov", state: "NC", entry: "typed" },
  // TIR 21-9, §IV: "All Massachusetts tax preparation software developed for commercial or individual use must be
  // approved by the Department", and "Returns submitted to the Department without the required 2D bar codes may be
  // rejected".
  { name: "Massachusetts Department of Revenue", host: "mass.gov", state: "MA", entry: "typed" },
  // "Software Providers": "The Minnesota Department of Revenue must certify all software used to prepare Minnesota tax
  // forms and schedules", and a provider of software for Individual Income Tax "must submit a Letter of Intent".
  { name: "Minnesota Department of Revenue", host: "revenue.state.mn.us", state: "MN", entry: "typed" },
  // 35 Miss. Admin. Code Pt. I, 03-102: "Any form, other than an official Department form, that is printed, or computer
  // produced/programmed is a substitute form ... Substitute forms must be approved annually"; 03-107: a $25 penalty for
  // each form not in compliance, "on the taxpayer, tax preparer, and/or provider" (SUG-11017 §9.1, SUG-12281; Chengjun
  // Yuan's rule of SUG-10770).
  { name: "Mississippi Department of Revenue", host: "dor.ms.gov", state: "MS", entry: "typed" },
  // Its instructions (2025 Form 740, p. 3) expect a return printed from software to come from "an approved software
  // package", and its Substitute Forms Design rules say any company that designs or markets substitute tax forms "must
  // receive prior approval from KDOR ... each year" (SUG-11012 §9.1, SUG-12265).
  { name: "Kentucky Department of Revenue", host: "revenue.ky.gov", state: "KY", entry: "typed" },
  // Form 5629, Guidelines for Substitute and Reproduced Tax Forms (Revised 12-2020): "Software developers intending to
  // reproduce Missouri forms must register with the Department by completing (Form 4349)", and "Developers using
  // reproduced forms that have been assigned a 1D barcode by the Department, must alter the barcode to include their NACTP
  // vendor code". Taxi Lead's answer Q1 on SUG-9745 (card 2c8a0188), under Chengjun Yuan's rule (SUG-10770, card c2f39cee).
  { name: "Missouri Department of Revenue", host: "dor.mo.gov", state: "MO", entry: "typed" },
  // "Software and Vendor Updates": "Vermont certifies vendors of both electronic software and paper tax forms", and its
  // Substitute Forms Specifications for Personal Income, 2026 Tax Year (p. 8): "All forms that do not meet the
  // Department's specifications will be rejected" (SUG-11029 §9.1, SUG-12284; Chengjun Yuan's rule on SUG-10770).
  { name: "Vermont Department of Taxes", host: "tax.vermont.gov", state: "VT", entry: "typed" },
  // Its 2026 Income Tax Letter of Intent, p. 5: "All companies that will reproduce State of Montana tax forms must
  // complete substitute form registration annually", one provider type being "Software provider using Montana's official
  // form in their software"; p. 2: it may "reject all electronic and/or paper returns submitted using your products".
  // Its rule is in SUG-11025's figures, §9.1 (Build SUG-12299).
  { name: "Montana Department of Revenue", host: "revenue.mt.gov", state: "MT", entry: "typed" },
  // Its Substitute Tax Form Requirements (Rev. 3/25/2024), p. 6: "All software developers must receive approval by the
  // Tax Division to develop substitute tax forms. The 2024 Letter of Intent must be submitted by every software
  // developer, for every year, that it intends to reproduce West Virginia Tax Forms" (SUG-11021 §9.1, SUG-12290; the
  // same decision on SUG-10770). Its forms have no fill-in fields ("there will not be a TY2025 fillable IT-140 pdf"), so
  // its entries are written by hand on them.
  { name: "West Virginia Tax Division", host: "tax.wv.gov", state: "WV", entry: "hand" },
  // [SPEC25] p. 4, the Division of Taxation's Form Specifications, Tax Year 2025: "Software developers must comply with
  // the required specifications within this document for each form to be considered approved for use. ... Failure to
  // follow the specifications may result in completed tax forms submitted by the public, being rejected by the Rhode
  // Island Division of Taxation. If a 2D layout is available for a form, software developers must support the 2D
  // barcode" (SUG-11024 §9.1, SUG-12291).
  { name: "Rhode Island Division of Taxation", host: "tax.ri.gov", state: "RI", entry: "typed" },
  // The Tax Commission's Substitute Tax Forms Guide: "You must have Tax Commission approval before you may release
  // substitute forms for commercial sale or distribution", and "If you use unapproved forms, we may notify the developer,
  // preparer and/or taxpayer, instructing them to re-file on official forms and/or approved substitutes. We may assess a
  // $50 penalty for each non-compliant or unapproved form filed" (SUG-11013 §9.1; Build SUG-12267). Its forms are on
  // files.tax.utah.gov, which onHost takes as a subdomain of tax.utah.gov.
  { name: "Utah State Tax Commission", host: "tax.utah.gov", state: "UT", entry: "typed" },
  // Its "Agreement to Comply with Reproduction Guidelines for Substitute and Computer Generated Forms" binds tax software
  // developers: "Submit all substitute CT forms to the Connecticut Department of Revenue Services for approval prior to
  // releasing them to clients of customers" (SUG-9749 §9.1, under Chengjun Yuan's decision on SUG-10770). Its 2026 forms
  // aren't fill-in forms, so the person writes each entry by hand on them, printed. Its forms are those of states/ct/ on
  // portal.ct.gov, which hosts every Connecticut agency's.
  { name: "Connecticut Department of Revenue Services", host: "portal.ct.gov", state: "CT", entry: "hand" },
  // "Software Developer Information": "All software providers who offer tax preparation software for electronic and
  // paper tax forms are required to register with the District of Columbia by completing an annual Letter of Intent",
  // and "Substitute Forms must be approved by the end of February"; the D-40 booklet (2025), p. 8: a computer-prepared
  // substitute form only if "approved in advance by the Office of Tax and Revenue (OTR)".
  { name: "Office of Tax and Revenue", host: "otr.cfo.dc.gov", state: "DC", entry: "typed" },
  // "Approval Process": "To include a Delaware tax return in your software package, each form must receive OCR Approval
  // by the Delaware Division of Revenue", and its 2026 Letter of Intent may "reject all electronic and/or paper returns
  // submitted using your products". Its forms are on revenuefiles.delaware.gov; `state` keeps other Delaware agencies'
  // forms out.
  { name: "Delaware Division of Revenue", host: "delaware.gov", state: "DE", entry: "typed" },
  // Regulation 1991-12, Guidelines for the Use of Substitute and Reproduced Tax Forms: substitute tax forms "commercially
  // printed, computer produced, computer programmed, or otherwise produced must be pre-approved by AIIT", which names
  // "Tax software developers who write computer programs, for their use or for sale to others, that produce
  // computer-prepared substitute tax forms", and such a form that doesn't conform "may be rejected by AIIT" (SUG-11016
  // §9.1; Build SUG-12605).
  { name: "Arkansas Department of Finance and Administration", host: "dfa.arkansas.gov", state: "AR", entry: "typed" },
];

/** Whether a URL is on a domain or on a subdomain of it: revenuquebec.ca, www.revenuquebec.ca. */
function onHost(url: string, domain: string): boolean {
  const host = new URL(url).hostname;
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * The listed agency whose site a form is on (in English or in French), whatever its folder: for a listed form
 * (`byHand`), its agency, as the compiler checked.
 */
export function agencyOnSite(form: { url: string; french?: { url: string } }): ListedAgency | undefined {
  return LISTED_AGENCIES.find((agency) => [form.url, ...(form.french ? [form.french.url] : [])].some((url) => onHost(url, agency.host)));
}

/**
 * The listed agency a form is of: Revenu Québec, by its site; a US agency, for a form of its state's folder (`state`,
 * the folder's code) on its site.
 */
export function listedAgencyOf(form: { url: string; french?: { url: string } }, state?: string): ListedAgency | undefined {
  const agency = agencyOnSite(form);
  return agency && (agency.state === undefined || agency.state === state) ? agency : undefined;
}

/** Whether a form is Revenu Québec's: published on revenuquebec.ca (or a subdomain of it), in English or in French. */
export function isRevenuQuebec(form: { url: string; french?: { url: string } }): boolean {
  return [form.url, ...(form.french ? [form.french.url] : [])].some((url) => onHost(url, "revenuquebec.ca"));
}

/**
 * A form a return needs that isn't printed (forms.yaml `toAdd`): the worksheet and Finish name it, with what it is for,
 * for the person to fill in and file with the printed forms.
 */
export interface FormToAdd {
  id: string;
  form: string;
  why: string;
  applies: Formula;
  /**
   * `dependant`: one for each dependant the return claims whose `applies`, from the dependant's side, is yes; `{name}`
   * in its words is the dependant's name.
   */
  each?: "dependant";
  /** With `each: dependant`: what must be yes first, from the return's side (that it claims dependants at all). */
  when?: Formula;
  /** Sentences added to `why`, each when its `when`, from the return's side, is yes. */
  more: { when: Formula; text: string }[];
  /**
   * The state of the folder it is in, when it reads the shared state lines or the state of its return: it is worked out
   * for that state's return, as a line of the folder is (Line.state), its words' amounts too.
   */
  state?: string;
}

/**
 * Something to know about filing a return that names no form to add (forms.yaml `notes`), shown on Finish and, unless
 * `worksheet` is false, on the worksheet: a note about what goes with the return prints, one for the person only doesn't.
 */
export interface Note {
  id: string;
  text: string;
  applies: Formula;
  worksheet: boolean;
  /** `dependant`: one for each dependant the return claims, as for a form to add, with its `when`. */
  each?: "dependant";
  when?: Formula;
  /** Sentences added to `text` where their `when`, from the return's side, is yes, as for a form to add. */
  more: { when: Formula; text: string }[];
  /** Where to mail the return, instead of the usual address: Finish and the worksheet say it in the mailing line's place. */
  mail: boolean;
}

/**
 * What a note's words can name that is written in when it is shown (print.ts notesOf): `{due}`, the date the return is
 * due; and `{line.<id>}`, a line's amount on the return, which needs no name here (its dots keep it apart from a name).
 */
export const NOTE_WORDS = ["due"] as const;

/**
 * A line's amount, as a form to add's or a note's words name it, `{line.<id>}`; and what an unsupported() reason names
 * when it is shown, also the spouse's: a line's amount, and a choice's answer in its option's words, `{answer.<id>}`
 * (evaluate.ts reasonWords).
 */
const LINE_AMOUNT = /^line\.[^}]+$/;
const REASON_NAMED = /^(?:spouse\.)?(?:line\.[^}]+|answer\.[A-Za-z][A-Za-z0-9_]*)$/;

/**
 * A US state as a W-2 from it shows it to a resident of another (compile.ts sourceOtherState): whether it taxes the wages
 * a nonresident earns there, the states whose residents it doesn't tax on wages, the form that gets its tax withheld
 * back and the certificate that stops it, what its agreement adds; and, as the resident's state, where its own return
 * claims a credit for tax paid to another state, and the states whose nonresident return takes that credit instead.
 */
export interface OtherState {
  code: string;
  wages: "none" | "taxed" | "dc";
  reciprocity: string[];
  refund?: string;
  certificate?: string;
  also?: string;
  alsoFor: Record<string, string>;
  /** A sentence its nonresident return adds where Finish names it (New York's resident without a home there). */
  alsoTaxed?: string;
  credit?: string;
  creditOnTheirs: string[];
  source: string;
}

/**
 * A form this year doesn't print yet (compile.ts `formsNotOut`): a form of the year it extends whose version for this
 * year isn't out, or isn't measured yet; or a form new in a year, which no year lists yet. A return it applies to names
 * it, by the agency that publishes it (`site`).
 */
export interface FormNotOut {
  id: string;
  title: string;
  /** The publisher's site, as the year before's form gave it or a form new in its year names it: www.irs.gov, www.canada.ca… */
  site: string;
  applies: Formula;
  appliesText: string;
}

/** The languages a return's forms print in: English, or French where the form has a French version. */
export const FORM_LANGUAGES = ["en", "fr"] as const;
export type FormLanguage = (typeof FORM_LANGUAGES)[number];

/** The version of a form to print in a language: its French version when asked for and it has one. */
export function formIn(form: FormSpec, language: FormLanguage): FormSpec {
  return language === "fr" && form.french ? { ...form, ...form.french } : form;
}

/** What to call a document of this type on screen: a slip by its type (T4), a receipt or notice by its title. */
export function documentName(slipType: SlipType | undefined, id: string): string {
  return slipType?.receipt ? slipType.title : (slipType?.name ?? id);
}

/**
 * What a slip's code box holds for a value as typed or read, or null when it can't hold it: one of its codes; or, in a box
 * that holds other names too (`otherNames`, a W-2's box 20), the value trimmed, in capitals with single spaces and its
 * curly apostrophes straight, so a code typed in lower case is the code ("yonkers" is YONKERS), a name the code also goes
 * by is the code ("New York City" is NYC: `aliases`), and any other name of up to 40 letters, digits, spaces and
 * . , ' & / ( ) # - is kept as written (PHILADELPHIA, LOWER MERION TWP, O'FALLON for " O’Fallon").
 */
export function slipCode(slipType: Pick<SlipType, "codes" | "otherNames" | "aliases">, box: string, value: string): string | null {
  const codes = slipType.codes[box];
  if (codes === undefined) return null;
  if (codes.includes(value)) return value;
  if (!slipType.otherNames.includes(box)) return null;
  const written = value.trim().replace(/\s+/g, " ").replace(/[‘’]/g, "'").toUpperCase();
  const alias = Object.entries(slipType.aliases[box] ?? {}).find(([, names]) => names.includes(written));
  if (alias !== undefined) return alias[0];
  return codes.includes(written) || /^[\p{L}\p{N}][\p{L}\p{N} .,'&/()#-]{0,39}$/u.test(written) ? written : null;
}

export interface RuleSet {
  country: string;
  year: number;
  /** Who a return belongs to. `person`: one return per adult, a couple's returns reading each other through `spouse.`. */
  filingUnit: "person";
  /** A hash of the compiled rules: a saved result names the rules it was computed with. */
  version: string;
  /** The lines a summary shows, in order. */
  result: string[];
  /** A result line shown only on the returns where its formula is yes. */
  resultWhen: Map<string, Formula>;
  params: Map<string, Param>;
  lines: Map<string, Line>;
  questions: Map<string, Question>;
  slips: Map<string, SlipType>;
  /** Per slip type, the boxes some formula reads, and the informational ones. Any other box with an amount is shown as not handled. */
  usedBoxes: Map<string, Set<string>>;
  hints: Map<string, Hint>;
  /** The official forms a return is printed on, in order. */
  forms: Map<string, FormSpec>;
  /** The forms a return can need that aren't printed, in the order they're attached. */
  formsToAdd: FormToAdd[];
  /** What Finish and the worksheet say about filing that names no form to add, in order. */
  notes: Note[];
  /** The forms of the year this one extends that it doesn't print yet, in their order, then the forms new in a year that no year prints yet. */
  formsNotOut: FormNotOut[];
  /** The line a hint's what-if compares, added up over the year's returns: the refund less the balance owing. */
  outcome?: string;
  /**
   * Each refund-or-balance a return shows, in order, as a pair of result lines: the federal one, then (for a resident
   * of Quebec) Revenu Québec's. A return shows the ones whose lines are in its result.
   */
  balances: Balance[];
  /**
   * The state returns this year prepares, by code: their result lines and balances are in `result`, `resultWhen` and
   * `balances`, after the year's own.
   */
  states: StateReturn[];
  /** How each US state treats the wages another state's resident earns there, by code (other-states.yaml). */
  otherStates: Map<string, OtherState>;
  /** What person.residentAllYear means, as an explanation names it. */
  residency: string;
  /**
   * What AI reading is told about this country's documents: what they are ("Canadian personal tax slips, receipts and
   * notices"), and notes on reading the ones that need it.
   */
  reading: { documents: string; notes: string[] };
}

/**
 * A rule text with `{year}`, `{nextYear}` and `{lastYear}` written as the years they name for a tax year: "March 2,
 * {nextYear}" is "March 2, 2027" in 2026. `{year-65}` is the year less 65, a birth year: "born in {year-65} or
 * earlier" is "born in 1961 or earlier" in 2026. The rule files write them in every text a person reads (a question's
 * ask, help, note and option labels, a hint, an unsupported() reason, a label, a line's or a param's source, which the
 * worksheet and the explanations show, a slip type, a form's words, AI reading's notes), so a year that extends
 * another, keeping its texts, says its own year. loadRuleSet writes them in, with the params (`withParams`).
 */
export function withYears(text: string, year: number): string {
  const years: Record<string, number> = { year, nextYear: year + 1, lastYear: year - 1 };
  return text.replace(/\{(year|nextYear|lastYear)\}|\{year-(\d{1,3})\}/g, (_, name: string | undefined, before: string | undefined) =>
    String(name === undefined ? year - Number(before) : years[name]),
  );
}

/**
 * A rule text with each `{param.<id>}` written as that param's value, as the forms print it: 95323 is "95,323" and
 * 442.9 is "442.90" (the text writes the dollar sign: "over ${param.oasRecoveryThreshold}"), and `{param.<id>%}` as a
 * percentage: 0.0163 is "1.63%". So a text that quotes a figure says the figure of its own year, as a year that extends
 * another keeps the text and changes the param. `values` are the params by id; `fail` says what is wrong with one.
 */
export function withParams(text: string, values: Record<string, string | unknown[]>, fail: (message: string) => never): string {
  return text.replace(/\{param\.([A-Za-z][A-Za-z0-9_]*)(%?)\}/g, (written, id: string, percent: string) => {
    const value = Object.hasOwn(values, id) ? values[id] : undefined;
    if (value === undefined) return fail(`${written} names no param`);
    if (typeof value !== "string") return fail(`${written} is a table of brackets: name a param with one value`);
    // The text writes the dollar sign before it, so a negative amount would read "$-1,234": none is quoted.
    if (value.startsWith("-")) return fail(`${written} is negative: write the figure out`);
    if (percent) return `${Dec.from(value).mul(100).toString()}%`;
    const [whole, fraction] = value.split(".");
    return `${whole!.replace(/\B(?=(\d{3})+$)/g, ",")}${fraction === undefined ? "" : `.${fraction.padEnd(2, "0")}`}`;
  });
}

/** A formula with each unsupported() reason passed through `write`; its other text values compare as written. */
function withReasons(formula: Formula, write: (reason: string) => string): Formula {
  switch (formula.kind) {
    case "call": {
      const args = formula.args.map((arg) => withReasons(arg, write));
      const reason = args[0];
      if (formula.name === "unsupported" && reason?.kind === "string") args[0] = { ...reason, value: write(reason.value) };
      return { ...formula, args };
    }
    case "unary":
      return { ...formula, operand: withReasons(formula.operand, write) };
    case "binary":
      return { ...formula, left: withReasons(formula.left, write), right: withReasons(formula.right, write) };
    default:
      return formula;
  }
}

export interface Balance {
  /** "Federal", "Quebec": the title when a return shows more than one. */
  name: string;
  refund: string;
  owing: string;
}

/**
 * A state return Taxi prepares with the federal one (`states` in the rule files, compile.ts): its state's code and name,
 * the line that says a return has it (`files`, 1 for yes), its form and the state's part-year and nonresident form, its
 * result lines and its balance (which the year's `result`, `resultWhen` and `balances` add after their own, named by
 * its `title`), the line hints add for it (`outcome`, when the year's outcome line doesn't count it, on each return that
 * shows its balance), the lines the worksheet sums it up with, and what Finish and the worksheet say about filing it,
 * with the worksheet's notes for some returns only. While a form of the return isn't out, they say only what Taxi leaves
 * out of it (`disclosures` on Finish, `notes` on the worksheet), never how to file it. A state's entry is its first
 * return; one that holds more (`returns`: New Jersey's NJ-1040NR beside its NJ-1040) gives each of the others a
 * StateReturn of its own, after it, with the state's code, name, forms, agency and kinds, and its own title.
 */
export interface StateReturn {
  /** The state's two-letter code: `CA`. */
  code: string;
  /** The state's name: "California". */
  name: string;
  /**
   * The return's name, which its balance has: the state's name for its first return, and the name the entry gives each
   * other return ("New Jersey nonresident"). No two returns have one, of one state or of two.
   */
  title: string;
  files: string;
  /** Its return's form: "Form 540". */
  form: string;
  /** The form of a part-year resident or nonresident, which Taxi doesn't prepare: "Form 540NR". */
  partYearForm: string;
  /** The form its return claims the credit for tax paid to another state on, which Taxi doesn't work out: "Schedule CR". */
  credit?: string;
  /** Who publishes its forms, as Finish and the worksheet name it: "Illinois Department of Revenue". */
  agency?: string;
  /** The website its forms are on (`tax.illinois.gov`): a form there is the state's (print.ts formsNotOut, agencyOf). */
  site?: string;
  /** The line that is 1 when its return of a married couple is a joint one: without it, as the federal return is filed (US.joint). */
  joint?: string;
  /** The line that is 1 when its filing requirement asks for this return: without it, always. */
  required?: string;
  /** The kinds of return Taxi prepares of the state (STATE_KINDS): its entry's, or `resident` alone. */
  kinds: StateKind[];
  /**
   * The credit for tax another state charged that its own return works out (`credits`, read as state.credits): `wages`,
   * on the wages another state taxed, which the shared refusals (state-returns.yaml ST.scopeOtherState) leave to it.
   */
  credits?: "wages";
  /**
   * The hook another state's credit for tax paid to this state reads (otherStateTax, otherStateIncome) on a person's
   * return of this state that Taxi prepares: `tax`, the line of the tax that counts (after the state's own credits and
   * before its payments: never a refund or a balance), and `income`, the line of the income that tax is on.
   */
  creditHook?: { tax: string; income: string };
  result: string[];
  balance: { refund: string; owing: string };
  outcome?: string;
  worksheet: string[];
  /** What Finish says of filing the state's forms after the federal ones, once every form of the return is out. */
  finish: string;
  /**
   * What Finish says of what Taxi leaves out of the state's return that can change its amounts: after `finish` once
   * every form is out, and alone while one isn't, when Finish says nothing of filing.
   */
  disclosures?: string;
  /** What is left to do by hand on the state's forms, filing alone and filing jointly. */
  toDo: { alone: string; joint: string };
  /** What only some returns have left to do: each note's text, said after `toDo` on a return where its line is 1. */
  notes: { line: string; text: string }[];
  /** Where and how to file it. */
  mail: string;
}

/**
 * What an unsupported() reason can name of the state of the return it is on (the state a shared state line is worked out
 * for; or the person's state, or their spouse's when Taxi prepares no return of theirs): its name, its form, its part-year and nonresident form, the credit for tax paid to
 * another state it gives, and, when it has reciprocity agreements, what they change. The evaluation writes them in
 * (`stateWords`), so one reason serves every state.
 */
export const STATE_WORDS = ["state", "stateForm", "partYearForm", "stateCredit", "stateAgreements"] as const;

/** A text with the state's words (STATE_WORDS) written in. */
export function stateWords(ruleSet: Pick<RuleSet, "otherStates">, state: StateReturn, text: string): string {
  const credit = state.credit ?? ruleSet.otherStates.get(state.code)?.credit;
  const agreements = [...ruleSet.otherStates.values()].some((each) => each.reciprocity.includes(state.code));
  const words: Record<(typeof STATE_WORDS)[number], string> = {
    state: state.name,
    stateForm: state.form,
    partYearForm: state.partYearForm,
    stateCredit: `the credit for tax paid to another state${credit === undefined ? "" : ` (${credit})`}`,
    stateAgreements: agreements ? `, or what ${state.name}'s reciprocity agreements with other states change` : "",
  };
  return text.replace(new RegExp(`\\{(${STATE_WORDS.join("|")})\\}`, "g"), (_, name: (typeof STATE_WORDS)[number]) => words[name]);
}

// ---------------------------------------------------------------------------
// The compiled form (JSON)

const decimalText = z.string().regex(/^-?\d+(\.\d+)?$/);
/** What one return of a state has of its own, as compiled (compile.ts sourceReturn). */
const compiledReturn = {
  files: z.string(),
  form: z.string(),
  joint: z.string().optional(),
  required: z.string().optional(),
  result: z.array(z.string()).min(1),
  resultWhen: z.record(z.string(), z.string()).optional(),
  balance: z.strictObject({ refund: z.string(), owing: z.string() }),
  outcome: z.string().optional(),
  worksheet: z.array(z.string()),
  finish: z.string(),
  disclosures: z.string().optional(),
  toDo: z.strictObject({ alone: z.string(), joint: z.string() }),
  notes: z.array(z.strictObject({ line: z.string(), text: z.string() })).optional(),
  mail: z.string(),
};
const bracketRowSchema = z.strictObject({ upTo: decimalText.nullable(), rate: decimalText, base: decimalText.optional() });
/** A printed bracket table's part: its page, each column's cents line, its rows' baselines and their numbers. */
const tablePartSchema = z.strictObject({
  page: z.number().int().min(1),
  columns: z.array(z.number()).min(1),
  amount: z.number(),
  over: z.number(),
  times: z.number(),
  tax: z.number(),
  rows: z.tuple([z.string(), z.string(), z.string(), z.string()]),
});

/** A form's field as compiled: its place, and a formula (for text, the fact; for a choice, the question). */
const compiledFieldSchema = z.strictObject({
  key: z.string(),
  kind: z.enum([...FIELD_KINDS, "choice"]),
  page: z.number().int().min(1),
  x: z.number(),
  y: z.number(),
  value: z.string(),
  when: z.string().optional(),
  zero: z.boolean().optional(),
  plain: z.boolean().optional(),
  width: z.number().optional(),
  /** A tick box's height, with its width, on a form whose ticks are filled ovals. */
  height: z.number().optional(),
  cell: z.number().optional(),
  /** A count written with this many digits, zeros included. */
  digits: z.number().int().min(1).optional(),
  /** How a date is written (DATE_FORMAT). */
  format: z.string().regex(DATE_FORMAT).optional(),
  /** A count or an amount in a comb: its number of cells (MaxLen). A value with more digits isn't written. */
  cells: z.number().int().min(1).optional(),
  /** An amount on a form that writes its amounts unsigned: the box or oval that marks it when it is negative. */
  negative: z
    .strictObject({
      mark: z.enum(["fill", "minus", "cross"]),
      page: z.number().int().min(1),
      x: z.number(),
      y: z.number(),
      width: z.number().optional(),
      height: z.number().optional(),
      box: z.string().optional(),
    })
    .optional(),
  /** An amount in cells measured one by one: each dollar cell's centre, and each cents cell's (none: whole dollars). */
  digitCells: z.strictObject({ dollars: z.array(z.number()).min(1), cents: z.array(z.number()).min(1).optional() }).optional(),
  /** An amount that is a ratio, written with this many decimals. */
  decimals: z.number().int().min(1).optional(),
  /** A ratio written with all its decimals, zeros included. */
  fixed: z.literal(true).optional(),
  /** In a table of dependants: the column. */
  column: z.number().int().min(1).optional(),
  /** A choice's answers in the form's words. */
  labels: z.record(z.string(), z.string()).optional(),
});

const compiledSlipConditionSchema = z.strictObject({ box: z.string(), is: z.array(z.string()).min(1), not: z.literal(true).optional() });
const compiledSlipFieldSchema = z.strictObject({
  key: z.string(),
  column: z.number().int().min(1),
  kind: z.enum(["amount", "text"]),
  page: z.number().int().min(1),
  x: z.number(),
  y: z.number(),
  width: z.number().optional(),
  plain: z.boolean().optional(),
  box: z.string().optional(),
  issuer: z.literal(true).optional(),
  write: z.string().optional(),
  with: z.string().optional(),
  if: compiledSlipConditionSchema.optional(),
});

export const compiledRulesSchema = z.strictObject({
  country: z.string().regex(/^[a-z]{2}$/),
  year: z.number().int(),
  filingUnit: z.literal("person"),
  version: z.string(),
  result: z.array(z.string()),
  resultWhen: z.record(z.string(), z.string()),
  params: z.record(z.string(), z.strictObject({ label: z.string(), value: z.union([decimalText, z.array(bracketRowSchema).min(1)]), source: z.string() })),
  lines: z.record(
    z.string(),
    z.strictObject({
      label: z.string(),
      formula: z.string(),
      source: z.string().optional(),
      module: z.enum(MODULES).optional(),
      each: z.literal("dependant").optional(),
      state: z.string().regex(/^[A-Z]{2}$/).optional(),
    }),
  ),
  questions: z.record(
    z.string(),
    z.strictObject({
      type: z.enum(["money", "percent", "count", "boolean", "choice", "date"]),
      ask: z.string(),
      module: z.enum(MODULES).optional(),
      help: z.string().optional(),
      slip: z.string().optional(),
      receipts: z.string().optional(),
      suggest: z.string().optional(),
      default: z.union([z.string(), z.boolean()]).optional(),
      decision: z.boolean().optional(),
      best: z.union([z.boolean(), z.literal("each")]).optional(),
      dependant: z.boolean().optional(),
      identifier: z.boolean().optional(),
      required: z.boolean().optional(),
      signed: z.boolean().optional(),
      replaces: z.array(z.string()).optional(),
      options: z.array(z.string()).optional(),
      parent: z.string().optional(),
      askedWhen: z.union([z.strictObject({ question: z.string(), options: z.array(z.string()) }), z.strictObject({ line: z.string() })]).optional(),
      note: z.string().optional(),
      optionLabels: z.record(z.string(), z.string()).optional(),
      optionAmounts: z.record(z.string(), z.string()).optional(),
      min: z.number().int().min(1).optional(),
      max: z.number().int().min(1).optional(),
      whatIf: z.strictObject({ counts: z.union([z.string(), z.boolean()]), atBest: z.union([z.string(), z.boolean()]) }).optional(),
    }),
  ),
  hints: z.record(
    z.string(),
    z.strictObject({
      kind: z.enum(HINT_KINDS),
      title: z.string(),
      text: z.string(),
      when: z.string(),
      change: z.record(z.string(), z.string()).optional(),
      amount: z.string().optional(),
      amountLabel: z.string().optional(),
      effectLabel: z.string().optional(),
      filingStatus: z.enum(["joint", "separate"]).optional(),
      onlyIfSaving: z.boolean().optional(),
      unanswered: z.strictObject({ title: z.string(), text: z.string(), questions: z.array(z.string()).optional() }).optional(),
    }),
  ),
  outcome: z.string().optional(),
  balances: z.array(z.strictObject({ name: z.string(), refund: z.string(), owing: z.string() })),
  residency: z.string().optional(),
  reading: z.strictObject({ documents: z.string(), notes: z.array(z.string()) }).optional(),
  /** How each US state treats wages another state's resident earns there (OtherState), by code. */
  otherStates: z
    .record(
      z.string().regex(/^[A-Z]{2}$/),
      z.strictObject({
        wages: z.enum(["none", "taxed", "dc"]),
        reciprocity: z.array(z.string()).optional(),
        refund: z.string().optional(),
        certificate: z.string().optional(),
        also: z.string().optional(),
        alsoFor: z.record(z.string(), z.string()).optional(),
        alsoTaxed: z.string().optional(),
        credit: z.string().optional(),
        creditOnTheirs: z.array(z.string()).optional(),
        source: z.string(),
      }),
    )
    .optional(),
  /** The state returns, by code (StateReturn): `result`, `resultWhen` and `balances` above are the year's own. */
  states: z
    .record(
      z.string().regex(/^[A-Z]{2}$/),
      z.strictObject({
        name: z.string(),
        partYearForm: z.string(),
        credit: z.string().optional(),
        agency: z.string().optional(),
        site: z.string().optional(),
        kinds: z.array(z.enum(STATE_KINDS)).min(1).optional(),
        credits: z.literal("wages").optional(),
        creditTax: z.string().optional(),
        creditIncome: z.string().optional(),
        ...compiledReturn,
        /** Its other returns (StateReturn.title): New Jersey's NJ-1040NR beside its NJ-1040. */
        returns: z.array(z.strictObject({ name: z.string(), ...compiledReturn })).min(1).optional(),
      }),
    )
    .optional(),
  forms: z.record(
    z.string(),
    z.strictObject({
      title: z.string(),
      url: z.url(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      pages: z.number().int().min(1),
      applies: z.string(),
      side: z.literal("spouse").optional(),
      wholeDollars: z.literal(true).optional(),
      capitals: z.literal(true).optional(),
      ticks: z.literal("oval").optional(),
      negative: z.literal("marked").optional(),
      sign: z.enum(["brackets", "minus"]).optional(),
      separators: z.boolean().optional(),
      /** The pages it never prints, and those it prints only when completed, in groups that print together. */
      printPages: z.strictObject({ never: z.array(z.number().int().min(1)), ifCompleted: z.array(z.array(z.number().int().min(1)).min(1)) }).optional(),
      byHand: z
        .strictObject({
          boxes: z.record(z.string(), z.strictObject({ en: z.string(), fr: z.string().optional() })),
          columns: z.record(z.string(), z.strictObject({ en: z.string(), fr: z.string().optional() })),
          notes: z.array(z.string()).optional(),
        })
        .optional(),
      fields: z.array(compiledFieldSchema),
      dependants: z
        .strictObject({
          when: z.string().optional(),
          which: z.string(),
          order: z.union([z.literal("youngest"), z.strictObject({ highest: z.string() })]).optional(),
          start: z.string().optional(),
          columns: z.number().int().min(1),
          more: z.union([z.tuple([z.number().int().min(1), z.number(), z.number()]), z.tuple([z.number().int().min(1), z.number(), z.number(), z.number(), z.number()])]).optional(),
          fields: z.array(compiledFieldSchema),
          statement: z
            .strictObject({
              title: z.string(),
              note: z.string(),
              columns: z.array(z.strictObject({ heading: z.string(), field: z.string().optional() })).min(1),
            })
            .optional(),
        })
        .optional(),
      slips: z
        .strictObject({
          types: z.array(z.string()).min(1),
          which: z.union([compiledSlipConditionSchema, z.array(compiledSlipConditionSchema).min(2)]).optional(),
          spouse: z.string().optional(),
          columns: z.number().int().min(1),
          fields: z.array(compiledSlipFieldSchema),
        })
        .optional(),
      /** The French version: its file, and each field's place on it (in the fields' order), and each table's parts. */
      french: z
        .strictObject({
          title: z.string(),
          url: z.url(),
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
          pages: z.number().int().min(1),
          places: z.array(
            z.strictObject({
              page: z.number().int().min(1),
              x: z.number(),
              y: z.number(),
              plain: z.boolean().optional(),
              width: z.number().optional(),
              cell: z.number().optional(),
              cells: z.number().int().min(1).optional(),
            }),
          ),
          tables: z.array(z.array(tablePartSchema)),
        })
        .optional(),
      tables: z.array(
        z.strictObject({
          brackets: z.string(),
          amount: z.string(),
          parts: z.array(tablePartSchema),
        }),
      ),
    }),
  ),
  formsToAdd: z.array(
    z.strictObject({
      id: z.string(),
      form: z.string(),
      why: z.string(),
      applies: z.string(),
      each: z.literal("dependant").optional(),
      when: z.string().optional(),
      more: z.array(z.strictObject({ when: z.string(), text: z.string() })).optional(),
      /** The state of the folder it is in, when it reads the state of its return (FormToAdd.state). */
      state: z.string().optional(),
    }),
  ),
  notes: z
    .array(
      z.strictObject({
        id: z.string(),
        text: z.string(),
        applies: z.string(),
        worksheet: z.boolean().optional(),
        each: z.literal("dependant").optional(),
        when: z.string().optional(),
        more: z.array(z.strictObject({ when: z.string(), text: z.string() })).optional(),
        mail: z.literal(true).optional(),
      }),
    )
    .optional(),
  formsNotOut: z.array(z.strictObject({ id: z.string(), title: z.string(), site: z.string(), applies: z.string() })).optional(),
  slips: z.record(
    z.string(),
    z.strictObject({
      title: z.string(),
      about: z.string(),
      boxes: z.record(z.string(), z.string()),
      informational: z.array(z.string()),
      counts: z.array(z.string()),
      codes: z.record(z.string(), z.array(z.string())).default({}),
      otherNames: z.array(z.string()).optional(),
      aliases: z.record(z.string(), z.record(z.string(), z.array(z.string()))).optional(),
      lowered: z.array(z.string()).optional(),
      asked: z
        .record(
          z.string(),
          z.strictObject({
            help: z.string(),
            neededWith: z.string().optional(),
            atMost: z.string().optional(),
            choices: z.record(z.string(), z.string()).optional(),
            shownWith: z.string().optional(),
          }),
        )
        .optional(),
      receipt: z.boolean(),
      printedYears: z.array(z.number().int()).min(1),
      name: z.string().optional(),
    }),
  ),
});
export type CompiledRules = z.infer<typeof compiledRulesSchema>;

/** Reads compiled rules. `where` names the source of each entry for error messages (the compiler passes the YAML file). */
export function loadRuleSet(json: unknown, where: (entry: string) => string = () => "compiled rules"): RuleSet {
  const compiled = compiledRulesSchema.parse(json);
  const fail = (entry: string, message: string, column?: number): never => {
    throw new RuleError({ file: where(entry), entry, column }, message);
  };
  const paramValues = Object.fromEntries(Object.entries(compiled.params).map(([id, param]) => [id, param.value]));
  /**
   * A text a person reads, with its years and params written in (`withYears`, `withParams`); any other name in braces
   * is a mistake, but for those written in when it is shown (`shownWith`): a form to add's or a note's for each
   * dependant, {name}; a note's, {due}; an unsupported() reason's, the words of the state of its return (STATE_WORDS,
   * evaluate.ts); and the amounts it may name (`amounts`): a form to add's and a note's, a line's, {line.<id>} (print.ts),
   * and an unsupported() reason's, also the spouse's, {spouse.line.<id>}, and a choice's answer, {answer.<id>} (evaluate.ts
   * reasonWords).
   */
  const text = (entry: string, value: string, named = false, shownWith: readonly string[] = [], amounts?: RegExp): string => {
    // A percentage is {param.<id>%}: {param.<id>}% would print the rate itself, 0.15%.
    const percent = /\{param\.\w+\}\s?%|\$\{param\.\w+%\}/.exec(value);
    if (percent) fail(entry, `${percent[0]}: write a rate as {param.<id>%} and an amount as \${param.<id>}`);
    const written = withParams(withYears(value, compiled.year), paramValues, (message) => fail(entry, message));
    const later = new Set([...(named ? ["name"] : []), ...shownWith]);
    const unknown = [...written.matchAll(/\{([A-Za-z_][^{}]*)\}/g)].find((match) => !later.has(match[1]!) && !amounts?.test(match[1]!));
    if (unknown) fail(entry, `${unknown[0]} isn't a year or a param: write {year}, {nextYear}, {lastYear}, {year-<n>}, {param.<id>} or {param.<id>%}`);
    return written;
  };
  const texts = (entry: string, values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, text(entry, value)]));
  /** A formula's source as an explanation shows it: its unsupported() reasons as evaluated (a text value holds no quote). */
  const shown = (entry: string, source: string) => source.replace(/(?<![\w.])(unsupported\(\s*")([^"]*)"/g, (_, call: string, reason: string) => `${call}${text(entry, reason, false, STATE_WORDS, REASON_NAMED)}"`);

  const params = new Map<string, Param>();
  for (const [id, param] of Object.entries(compiled.params)) {
    const value: ParamValue =
      typeof param.value === "string"
        ? Dec.from(param.value)
        : param.value.map((row) => ({
            upTo: row.upTo === null ? null : Dec.from(row.upTo),
            rate: Dec.from(row.rate),
            ...(row.base === undefined ? {} : { base: Dec.from(row.base) }),
          }));
    if (Array.isArray(value)) checkBrackets(value, (message) => fail(`params.${id}`, message));
    params.set(id, { id, label: text(`params.${id}`, param.label), value, source: text(`params.${id}`, param.source) });
  }
  /** A formula, its unsupported() reasons with their years written in (only text values can hold braces). */
  const parse = (entry: string, source: string): Formula => {
    let formula: Formula;
    try {
      formula = parseFormula(source);
    } catch (error) {
      if (error instanceof FormulaSyntaxError) fail(entry, error.message, error.column);
      throw error;
    }
    return source.includes("{") ? withReasons(formula, (reason) => text(entry, reason, false, STATE_WORDS, REASON_NAMED)) : formula;
  };
  /** A compiled field's place, and its condition. */
  const placeOf = (where: string, field: z.infer<typeof compiledFieldSchema>) => ({
    key: field.key,
    page: field.page,
    x: field.x,
    y: field.y,
    ...(field.when === undefined ? {} : { when: { formula: parse(where, field.when), text: field.when } }),
  });
  const sizeOf = (field: z.infer<typeof compiledFieldSchema>) => ({ ...(field.width === undefined ? {} : { width: field.width }), ...(field.cell === undefined ? {} : { cell: field.cell }) });
  /** A tick box's size, on a form whose ticks are filled ovals. */
  const tickSize = (field: z.infer<typeof compiledFieldSchema>) => (field.width === undefined || field.height === undefined ? {} : { width: field.width, height: field.height });
  const negativeMark = (where: string, mark: NonNullable<z.infer<typeof compiledFieldSchema>["negative"]>): NegativeMark => {
    const { page, x, y } = mark;
    const box = mark.box === undefined ? {} : { box: mark.box };
    if (mark.mark !== "fill") return { mark: mark.mark, page, x, y, ...box };
    if (mark.width === undefined || mark.height === undefined) fail(where, "A box filled for a negative amount has a size");
    return { mark: "fill", page, x, y, width: mark.width!, height: mark.height!, ...box };
  };
  const lines = new Map<string, Line>();
  for (const [id, line] of Object.entries(compiled.lines)) {
    const formula = parse(`lines.${id}`, line.formula);
    lines.set(id, {
      id,
      label: text(`lines.${id}`, line.label),
      text: shown(`lines.${id}`, line.formula),
      formula,
      ...(line.source === undefined ? {} : { source: text(`lines.${id}`, line.source) }),
      ...(line.module === undefined ? {} : { module: line.module }),
      ...(line.each === undefined ? {} : { each: line.each }),
      ...(line.state === undefined ? {} : { state: line.state }),
    });
  }
  const questions = new Map(
    Object.entries(compiled.questions).map(([id, question]) => {
      const entry = `questions.${id}`;
      // An option is the answer stored, not words: a year in what the person sees goes in its optionLabels.
      if (question.options?.some((option) => option.includes("{"))) fail(entry, "An option is a value: write {year} in its optionLabels");
      const words = {
        ask: text(entry, question.ask),
        ...(question.help === undefined ? {} : { help: text(entry, question.help) }),
        ...(question.note === undefined ? {} : { note: text(entry, question.note) }),
        ...(question.optionLabels === undefined ? {} : { optionLabels: texts(entry, question.optionLabels) }),
      };
      const { optionAmounts, ...rest } = question;
      const amounts = optionAmounts === undefined ? {} : { optionAmounts: Object.fromEntries(Object.entries(optionAmounts).map(([option, formula]) => [option, parse(entry, formula)])) };
      return [id, { id, ...rest, ...words, ...amounts } satisfies Question];
    }),
  );
  const slips = new Map(
    Object.entries(compiled.slips).map(([id, slip]) => {
      const entry = `slips.${id}`;
      const words = {
        title: text(entry, slip.title),
        about: text(entry, slip.about),
        boxes: texts(entry, slip.boxes),
        asked: Object.fromEntries(
          Object.entries(slip.asked ?? {}).map(([box, asked]) => [
            box,
            { ...asked, help: text(entry, asked.help), ...(asked.choices === undefined ? {} : { choices: texts(entry, asked.choices) }) },
          ]),
        ),
        ...(slip.name === undefined ? {} : { name: text(entry, slip.name) }),
      };
      return [id, { id, ...slip, otherNames: slip.otherNames ?? [], aliases: slip.aliases ?? {}, lowered: slip.lowered ?? [], ...words } satisfies SlipType];
    }),
  );
  const hints = new Map<string, Hint>();
  for (const [id, hint] of Object.entries(compiled.hints)) {
    const entry = `hints.${id}`;
    const change = Object.entries(hint.change ?? {}).map(([target, text]) => {
      const match = /^(spouse\.)?answer\.([A-Za-z][A-Za-z0-9]*)$/.exec(target);
      if (!match) return fail(entry, `change ${target}: write answer.<question> or spouse.answer.<question>`);
      return { spouse: match[1] !== undefined, question: match[2]!, text, formula: parse(entry, text) };
    });
    if ((hint.amount === undefined) !== (hint.amountLabel === undefined)) fail(entry, "Give amount and amountLabel together");
    hints.set(id, {
      id,
      kind: hint.kind,
      title: text(entry, hint.title),
      text: text(entry, hint.text),
      when: parse(entry, hint.when),
      whenText: hint.when,
      change,
      ...(hint.amount === undefined ? {} : { amount: { formula: parse(entry, hint.amount), text: hint.amount, label: text(entry, hint.amountLabel!) } }),
      ...(hint.effectLabel === undefined ? {} : { effectLabel: text(entry, hint.effectLabel) }),
      ...(hint.filingStatus === undefined ? {} : { filingStatus: hint.filingStatus }),
      ...(hint.onlyIfSaving === undefined ? {} : { onlyIfSaving: hint.onlyIfSaving }),
      ...(hint.unanswered === undefined
        ? {}
        : {
            unanswered: {
              title: text(entry, hint.unanswered.title),
              text: text(entry, hint.unanswered.text),
              ...(hint.unanswered.questions === undefined ? {} : { questions: hint.unanswered.questions }),
            },
          }),
    });
  }

  const usedBoxes = new Map<string, Set<string>>();
  for (const slip of slips.values()) {
    for (const box of slip.informational) if (!(box in slip.boxes)) fail(`slips.${slip.id}`, `informational box ${box} isn't one of its boxes`);
    for (const box of slip.counts) if (!(box in slip.boxes)) fail(`slips.${slip.id}`, `count box ${box} isn't one of its boxes`);
    for (const [box, codes] of Object.entries(slip.codes)) {
      if (!(box in slip.boxes)) fail(`slips.${slip.id}`, `code box ${box} isn't one of its boxes`);
      // A code is a distribution code or a state's (1A, CA) or a locality's name (YONKERS): capital letters or digits.
      if (codes.length === 0 || codes.some((code) => !/^[0-9A-Z]{1,12}$/.test(code))) fail(`slips.${slip.id}`, `code box ${box} needs codes of 1 to 12 capital letters or digits`);
      if (slip.counts.includes(box) || slip.informational.includes(box)) fail(`slips.${slip.id}`, `code box ${box} can't also be a count or informational`);
    }
    for (const [box, asked] of Object.entries(slip.asked)) {
      // An amount the person enters, compared with amounts: never a code, a count or a box that changes nothing.
      const amountBox = (each: string) => each in slip.boxes && !(each in slip.codes) && !slip.counts.includes(each);
      if (box in slip.codes) {
        // Or a code the person picks (a 1099-R's box CA5B), from its codes alone, each with its words; left empty it is
        // no code, so it is never needed, and has no amount to cap.
        const codes = slip.codes[box]!;
        const words = Object.keys(asked.choices ?? {});
        if (slip.otherNames.includes(box) || words.length !== codes.length || codes.some((code) => !words.includes(code))) {
          fail(`slips.${slip.id}`, `asked code box ${box} gives the words of each of its codes, and only those, in choices`);
        }
        if (asked.neededWith !== undefined || asked.atMost !== undefined) fail(`slips.${slip.id}`, `asked code box ${box} is never needed or capped: left empty, it matches no code`);
      } else {
        if (!amountBox(box) || slip.informational.includes(box)) fail(`slips.${slip.id}`, `asked box ${box} must be one of its amount boxes, not informational`);
        if (asked.choices !== undefined) fail(`slips.${slip.id}`, `asked box ${box} has choices, so it is a code box: give it its codes`);
        for (const other of [asked.neededWith, asked.atMost]) if (other !== undefined && (other === box || !amountBox(other))) fail(`slips.${slip.id}`, `asked box ${box}: ${other} isn't another of its amount boxes`);
      }
      if (asked.shownWith !== undefined && (asked.shownWith === box || !amountBox(asked.shownWith))) {
        fail(`slips.${slip.id}`, `asked box ${box}: shownWith ${asked.shownWith} isn't another of its amount boxes`);
      }
    }
    for (const box of slip.lowered) {
      if (!(box in slip.boxes) || box in slip.codes || slip.counts.includes(box) || slip.informational.includes(box)) fail(`slips.${slip.id}`, `lowered box ${box} must be one of its amount boxes, not informational`);
    }
    for (const box of slip.otherNames) if (!(box in slip.codes)) fail(`slips.${slip.id}`, `box ${box} holds other names too, so it is a code box: give it its codes`);
    for (const [box, byCode] of Object.entries(slip.aliases)) {
      if (!slip.otherNames.includes(box)) fail(`slips.${slip.id}`, `box ${box} has other names for its codes, so it holds other names too: list it in otherNames`);
      for (const [code, names] of Object.entries(byCode)) {
        if (!slip.codes[box]!.includes(code)) fail(`slips.${slip.id}`, `box ${box} has no code ${code}`);
        // Written as slipCode keeps a name (capitals, single spaces), and not a code itself.
        for (const name of names) if (slipCode({ ...slip, aliases: {} }, box, name) !== name || slip.codes[box]!.includes(name)) fail(`slips.${slip.id}`, `box ${box}: ${name} isn't a name in capitals with single spaces, or is a code`);
      }
    }
    usedBoxes.set(slip.id, new Set(slip.informational));
  }
  for (const line of lines.values()) {
    for (const ref of references(line.formula)) {
      const path = ref.path[0] === "spouse" ? ref.path.slice(1) : ref.path;
      const slip = slips.get(path[0] ?? "");
      const box = path[1]?.startsWith("box") ? path[1].slice(3) : undefined;
      if (slip && box !== undefined) usedBoxes.set(slip.id, (usedBoxes.get(slip.id) ?? new Set()).add(box));
    }
  }

  // The state returns, in the order of their codes whatever the order of the files that declare them: each state's own
  // return, then the others its entry holds (`returns`), each with the state's code, name, forms, agency and kinds.
  const byCode = Object.entries(compiled.states ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const states: StateReturn[] = byCode.flatMap(([code, state]) => {
    const entry = `states.${code}`;
    const { returns = [], name, partYearForm, credit, agency, site, kinds, credits, creditTax, creditIncome, ...own } = state;
    if ((creditTax === undefined) !== (creditIncome === undefined)) fail(entry, "Name its creditTax and its creditIncome together: the hook another state's credit reads");
    const shared = {
      code,
      name: text(entry, name),
      partYearForm: text(entry, partYearForm),
      ...(credit === undefined ? {} : { credit }),
      ...(agency === undefined ? {} : { agency }),
      ...(site === undefined ? {} : { site }),
      kinds: kinds ?? ["resident"],
      ...(credits === undefined ? {} : { credits }),
      ...(creditTax === undefined || creditIncome === undefined ? {} : { creditHook: { tax: creditTax, income: creditIncome } }),
    };
    const returnOf = (each: typeof own, title: string): StateReturn => {
      const { resultWhen: _resultWhen, outcome, disclosures, notes, ...rest } = each;
      return {
        ...rest,
        ...shared,
        title,
        form: text(entry, each.form),
        ...(outcome === undefined ? {} : { outcome }),
        finish: text(entry, each.finish),
        ...(disclosures === undefined ? {} : { disclosures: text(entry, disclosures) }),
        toDo: { alone: text(entry, each.toDo.alone), joint: text(entry, each.toDo.joint) },
        notes: (notes ?? []).map((note) => ({ line: note.line, text: text(entry, note.text) })),
        mail: text(entry, each.mail),
      };
    };
    return [returnOf(own, shared.name), ...returns.map(({ name: title, ...each }) => returnOf(each, text(entry, title)))];
  });

  const ruleSet: RuleSet = {
    country: compiled.country,
    year: compiled.year,
    filingUnit: compiled.filingUnit,
    version: compiled.version,
    // The year's own result lines and balances, then each state return's, by code.
    result: [...compiled.result, ...states.flatMap((state) => state.result)],
    resultWhen: new Map(
      [...Object.entries(compiled.resultWhen), ...byCode.flatMap(([, state]) => [state, ...(state.returns ?? [])].flatMap((each) => Object.entries(each.resultWhen ?? {})))].map(([id, text]) => [
        id,
        parse(`resultWhen.${id}`, text),
      ]),
    ),
    params,
    lines,
    questions,
    slips,
    usedBoxes,
    hints,
    formsToAdd: compiled.formsToAdd.map((each) => {
      const entry = `formsToAdd.${each.id}`;
      const named = each.each === "dependant";
      return {
        id: each.id,
        form: text(entry, each.form, named),
        why: text(entry, each.why, named, [], LINE_AMOUNT),
        applies: parse(entry, each.applies),
        ...(each.each === undefined ? {} : { each: each.each }),
        ...(each.when === undefined ? {} : { when: parse(entry, each.when) }),
        more: (each.more ?? []).map((part) => ({ when: parse(entry, part.when), text: text(entry, part.text, named, [], LINE_AMOUNT) })),
        ...(each.state === undefined ? {} : { state: each.state }),
      };
    }),
    notes: (compiled.notes ?? []).map((each) => {
      const entry = `notes.${each.id}`;
      return {
        id: each.id,
        text: text(entry, each.text, each.each === "dependant", NOTE_WORDS, LINE_AMOUNT),
        applies: parse(entry, each.applies),
        worksheet: each.worksheet ?? true,
        ...(each.each === undefined ? {} : { each: each.each }),
        ...(each.when === undefined ? {} : { when: parse(entry, each.when) }),
        more: (each.more ?? []).map((part) => ({ when: parse(entry, part.when), text: text(entry, part.text, each.each === "dependant", NOTE_WORDS, LINE_AMOUNT) })),
        mail: each.mail ?? false,
      };
    }),
    formsNotOut: (compiled.formsNotOut ?? []).map((each) => {
      const entry = `formsNotOut.${each.id}`;
      return { ...each, title: text(entry, each.title), applies: parse(entry, each.applies), appliesText: each.applies };
    }),
    forms: new Map(
      Object.entries(compiled.forms).map(([id, form]) => {
        const entry = `forms.${id}`;
        // Revenu Québec's forms are never drawn on: one without the words for its list is refused here too (compile.ts);
        // and a form listed is on a listed agency's site (which of a state's folders it is of, the compiler checked).
        if (!form.byHand && isRevenuQuebec(form)) fail(entry, "Revenu Québec's forms are never drawn on: this one has no byHand, the words for its list");
        if (form.byHand && !agencyOnSite(form)) fail(entry, "Only a listed agency's forms are listed (byHand): this one is on no listed agency's site");
        const words = ({ en, fr }: ByHandWords): ByHandWords => ({ en: text(`${entry}.byHand`, en), ...(fr === undefined ? {} : { fr: text(`${entry}.byHand`, fr) }) });
        const spec: FormSpec = {
          id,
          title: text(entry, form.title),
          url: form.url,
          sha256: form.sha256,
          pages: form.pages,
          applies: parse(entry, form.applies),
          appliesText: form.applies,
          ...(form.side === undefined ? {} : { side: form.side }),
          ...(form.wholeDollars ? { wholeDollars: true as const } : {}),
          ...(form.capitals ? { capitals: true as const } : {}),
          ...(form.ticks ? { ticks: form.ticks } : {}),
          ...(form.negative ? { negative: form.negative } : {}),
          ...(form.sign ? { sign: form.sign } : {}),
          ...(form.separators === undefined ? {} : { separators: form.separators }),
          ...(form.printPages ? { printPages: form.printPages } : {}),
          ...(form.byHand === undefined
            ? {}
            : {
                byHand: {
                  boxes: Object.fromEntries(Object.entries(form.byHand.boxes).map(([key, each]) => [key, words(each)])),
                  columns: Object.fromEntries(Object.entries(form.byHand.columns).map(([key, each]) => [key, words(each)])),
                  ...(form.byHand.notes === undefined ? {} : { notes: form.byHand.notes.map((note) => text(`${entry}.byHand`, note)) }),
                },
              }),
          fields: form.fields.map((field): FormField => {
            const where = `${entry}.fields.${field.key}`;
            const place = placeOf(where, field);
            if (field.kind === "choice") return fail(where, "A choice is written only in a table of dependants");
            if (field.kind === "text") {
              const fact = PERSONAL_FACTS.find((each) => each === field.value) ?? fail(where, `No personal fact ${field.value}`);
              return { ...place, kind: "text", fact, ...sizeOf(field) };
            }
            if (field.kind === "write") return { ...place, kind: "write", text: text(where, field.value), ...(field.width === undefined ? {} : { width: field.width }) };
            const formula = { formula: parse(where, field.value), text: field.value };
            if (field.kind === "names") return { ...place, kind: "names", ...formula, ...(field.width === undefined ? {} : { width: field.width }) };
            if (field.kind === "date") return { ...place, kind: "date", ...formula, format: field.format ?? fail(where, "A date has a format"), ...sizeOf(field) };
            if (field.kind === "amount") {
              return {
                ...place,
                kind: "amount",
                ...formula,
                zero: field.zero ?? false,
                plain: field.plain ?? false,
                ...(field.decimals === undefined ? {} : { decimals: field.decimals }),
                ...(field.fixed ? { fixed: true as const } : {}),
                ...(field.cell === undefined ? {} : { cell: field.cell }),
                ...(field.cells === undefined ? {} : { cells: field.cells }),
                ...(field.digitCells === undefined ? {} : { digitCells: field.digitCells }),
                ...(field.negative === undefined ? {} : { negative: negativeMark(where, field.negative) }),
              };
            }
            if (field.kind === "count") {
              return {
                ...place,
                kind: "count",
                ...formula,
                ...(field.digits === undefined ? {} : { digits: field.digits }),
                ...(field.cell === undefined ? {} : { cell: field.cell }),
                ...(field.cells === undefined ? {} : { cells: field.cells }),
              };
            }
            return { ...place, kind: field.kind, ...formula, ...tickSize(field) };
          }),
          ...(form.dependants === undefined
            ? {}
            : {
                dependants: {
                  ...(form.dependants.when === undefined ? {} : { when: parse(`${entry}.dependants`, form.dependants.when) }),
                  which: parse(`${entry}.dependants`, form.dependants.which),
                  whichText: form.dependants.which,
                  ...(form.dependants.start === undefined ? {} : { start: parse(`${entry}.dependants.start`, form.dependants.start) }),
                  ...(form.dependants.order === undefined
                    ? {}
                    : {
                        order:
                          form.dependants.order === "youngest"
                            ? { kind: "youngest" as const }
                            : { kind: "highest" as const, formula: parse(`${entry}.dependants.order`, form.dependants.order.highest), text: form.dependants.order.highest },
                      }),
                  ...(form.dependants.statement === undefined
                    ? {}
                    : {
                        statement: {
                          title: text(`${entry}.dependants.statement`, form.dependants.statement.title),
                          note: text(`${entry}.dependants.statement`, form.dependants.statement.note),
                          columns: form.dependants.statement.columns.map((column) => ({ ...column, heading: text(`${entry}.dependants.statement`, column.heading) })),
                        },
                      }),
                  columns: form.dependants.columns,
                  ...(form.dependants.more === undefined
                    ? {}
                    : {
                        more: {
                          page: form.dependants.more[0],
                          x: form.dependants.more[1],
                          y: form.dependants.more[2],
                          ...(form.dependants.more[3] === undefined ? {} : { width: form.dependants.more[3], height: form.dependants.more[4]! }),
                        },
                      }),
                  fields: form.dependants.fields.map((field): DependantField => {
                    const where = `${entry}.dependants.${field.key}`;
                    const column = field.column ?? fail(where, "A field of a table of dependants has a column");
                    const place = { ...placeOf(where, field), column };
                    if (field.kind === "text") {
                      const fact = DEPENDANT_FACTS.find((each) => each === field.value) ?? fail(where, `No dependant's fact ${field.value}`);
                      return { ...place, kind: "text", fact, ...sizeOf(field) };
                    }
                    if (field.kind === "choice") {
                      return { ...place, kind: "choice", question: field.value, labels: texts(where, field.labels ?? {}), ...(field.width === undefined ? {} : { width: field.width }) };
                    }
                    if (field.kind === "write") return fail(where, "A table of dependants writes their facts, not the form's words");
                    if (field.kind === "names") return fail(where, "A table of dependants writes each one's name in their column");
                    if (field.kind === "date") return fail(where, "A table of dependants writes their facts: a date goes in a field of the form");
                    const formula = { formula: parse(where, field.value), text: field.value };
                    if (field.kind === "amount") return { ...place, kind: "amount", ...formula, zero: field.zero ?? false, plain: field.plain ?? false };
                    return field.kind === "tick" ? { ...place, kind: "tick", ...formula, ...tickSize(field) } : { ...place, kind: field.kind, ...formula };
                  }),
                },
              }),
          ...(form.slips === undefined
            ? {}
            : {
                slips: {
                  types: form.slips.types,
                  ...(form.slips.which === undefined
                    ? {}
                    : { which: [form.slips.which].flat().map((condition) => ({ box: condition.box, is: condition.is, not: condition.not ?? false })) }),
                  ...(form.slips.spouse === undefined ? {} : { spouse: parse(`${entry}.slips`, form.slips.spouse), spouseText: form.slips.spouse }),
                  columns: form.slips.columns,
                  fields: form.slips.fields.map(
                    (field): SlipTableField => ({
                      key: field.key,
                      page: field.page,
                      x: field.x,
                      y: field.y,
                      column: field.column,
                      kind: field.kind,
                      plain: field.plain ?? false,
                      ...(field.width === undefined ? {} : { width: field.width }),
                      ...(field.box === undefined ? {} : { box: field.box }),
                      ...(field.issuer ? { issuer: true as const } : {}),
                      ...(field.write === undefined ? {} : { write: field.write, with: field.with! }),
                      ...(field.if === undefined ? {} : { if: { box: field.if.box, is: field.if.is, not: field.if.not ?? false } }),
                    }),
                  ),
                },
              }),
          tables: form.tables.map((table) => ({ brackets: table.brackets, amount: parse(entry, table.amount), amountText: table.amount, parts: table.parts })),
        };
        if (form.french) {
          const { french } = form;
          if (french.places.length !== spec.fields.length || french.tables.length !== spec.tables.length) fail(entry, "The French version places each field and table");
          spec.french = {
            title: text(entry, french.title),
            url: french.url,
            sha256: french.sha256,
            pages: french.pages,
            fields: spec.fields.map((field, index): FormField => {
              const { page, x, y, plain, width, cell, cells } = french.places[index]!;
              const placed = { ...field, page, x, y };
              if (placed.kind === "amount") return { ...placed, plain: plain ?? false };
              if (placed.kind === "count") {
                const { cell: _cell, cells: _cells, ...count } = placed;
                return { ...count, ...(cell === undefined ? {} : { cell }), ...(cells === undefined ? {} : { cells }) };
              }
              if (placed.kind !== "text" && placed.kind !== "date") return placed;
              const { width: _width, cell: _cell, ...text } = placed;
              return { ...text, ...(width === undefined ? {} : { width }), ...(cell === undefined ? {} : { cell }) };
            }),
            tables: spec.tables.map((table, index) => ({ ...table, parts: french.tables[index]! })),
          };
        }
        return [id, spec];
      }),
    ),
    ...(compiled.outcome === undefined ? {} : { outcome: compiled.outcome }),
    balances: [...compiled.balances, ...states.map((state) => ({ name: state.title, ...state.balance }))],
    states,
    otherStates: new Map(
      Object.entries(compiled.otherStates ?? {}).map(([code, each]) => {
        const entry = `otherStates.${code}`;
        const said = (value: string | undefined) => (value === undefined ? {} : { value: text(entry, value) });
        return [
          code,
          {
            code,
            wages: each.wages,
            reciprocity: each.reciprocity ?? [],
            ...(each.refund === undefined ? {} : { refund: said(each.refund).value }),
            ...(each.certificate === undefined ? {} : { certificate: said(each.certificate).value }),
            ...(each.also === undefined ? {} : { also: said(each.also).value }),
            alsoFor: Object.fromEntries(Object.entries(each.alsoFor ?? {}).map(([state, sentence]) => [state, text(entry, sentence)])),
            ...(each.alsoTaxed === undefined ? {} : { alsoTaxed: said(each.alsoTaxed).value }),
            ...(each.credit === undefined ? {} : { credit: said(each.credit).value }),
            creditOnTheirs: each.creditOnTheirs ?? [],
            source: each.source,
          },
        ];
      }),
    ),
    residency: text("residency", compiled.residency ?? "Lived in the country all year"),
    reading: compiled.reading
      ? { documents: text("reading", compiled.reading.documents), notes: compiled.reading.notes.map((note) => text("reading", note)) }
      : { documents: "personal tax documents", notes: [] },
  };
  checkRuleSet(ruleSet, fail);
  return ruleSet;
}

function checkBrackets(rows: BracketRow[], fail: (message: string) => never) {
  const withBase = rows.filter((row) => row.base !== undefined).length;
  if (withBase !== 0 && withBase !== rows.length) fail("Give a base for every bracket or for none");
  let exact = Dec.ZERO;
  rows.forEach((row, index) => {
    const last = index === rows.length - 1;
    if (last !== (row.upTo === null)) fail("Every bracket but the last needs upTo; the last has none");
    const previous = rows[index - 1]?.upTo ?? null;
    if (row.upTo && previous && !row.upTo.gt(previous)) fail("Brackets must go up");
    if (row.rate.isNegative()) fail("A rate can't be negative");
    // A printed base is the exact tax below the bracket, rounded to the cent or (as New York's 2025 schedules print it)
    // to the dollar, or the printed base below it plus that bracket's tax, rounded to the cent (as California's print
    // it) or to the dollar (as New York's 2026 schedules do, Tax Law 601 as amended by Ch. 59 of 2025): anything else
    // is a typo.
    const below = rows[index - 1];
    const chained =
      below?.base !== undefined && below.upTo !== null
        ? below.base.add(below.upTo.sub(rows[index - 2]?.upTo ?? Dec.ZERO).mul(below.rate))
        : null;
    if (
      row.base !== undefined &&
      !row.base.eq(exact.roundTo(2, "HALF_UP")) &&
      !row.base.eq(exact.roundTo(0, "HALF_UP")) &&
      !(chained !== null && (row.base.eq(chained.roundTo(2, "HALF_UP")) || row.base.eq(chained.roundTo(0, "HALF_UP"))))
    ) {
      fail(`The base of bracket ${index + 1} is ${row.base.toString()}; the brackets below it give ${exact.roundTo(2, "HALF_UP").toString()}`);
    }
    if (row.upTo) exact = exact.add(row.upTo.sub(previous ?? Dec.ZERO).mul(row.rate));
  });
}

// ---------------------------------------------------------------------------
// Checks: every name exists, types agree, and no line depends on itself

// "codes": a slip box holding a code, which only sumWhere, sumRoundedWhere, sumMinWhere and countWhere read.
type Type = "number" | "string" | "boolean" | "list" | "table" | "codes";

const FUNCTIONS: Record<string, { args: [number, number]; check: (types: Type[], args: Formula[]) => Type | string }> = {
  min: { args: [1, 20], check: (types) => (types.every((t) => t === "number" || t === "list") ? "number" : "takes numbers or slip boxes") },
  max: { args: [1, 20], check: (types) => (types.every((t) => t === "number" || t === "list") ? "number" : "takes numbers or slip boxes") },
  sum: { args: [1, 20], check: (types) => (types.every((t) => t === "number" || t === "list") ? "number" : "takes numbers or slip boxes") },
  count: { args: [1, 1], check: (types) => (types[0] === "list" ? "number" : "takes slip boxes") },
  // The slips whose box holds an amount other than 0: a box left blank on the paper slip is entered as 0, and count()
  // counts it.
  countNonZero: { args: [1, 1], check: (types) => (types[0] === "list" ? "number" : "takes slip boxes") },
  // The issuers of the slips whose box holds an amount other than 0, each counted once: an employer's two T4s are one
  // employer. Names are compared without case or surrounding spaces, as Confirm compares slips.
  countIssuers: {
    args: [1, 1],
    check: (types, args) => (types[0] === "list" && args[0]?.kind === "ref" && args[0].path[0] !== "family" ? "number" : "takes slip boxes"),
  },
  round: {
    args: [1, 2],
    check: (types, args) => {
      if (types[0] !== "number") return "rounds a number";
      const digits = args[1];
      if (digits && !(digits.kind === "number" && /^\d+$/.test(digits.value) && Number(digits.value) <= 12)) return "takes a whole number of digits from 0 to 12";
      return "number";
    },
  },
  clamp: { args: [3, 3], check: (types) => (types.every((t) => t === "number") ? "number" : "takes three numbers: value, low, high") },
  // The amount rounded down to a multiple of a positive number: the start of a printed tax table's row (the IRS Tax
  // Table's rows are $50 wide, so floor(line.F1040.15, 50)).
  floor: {
    args: [2, 2],
    check: (types, args) => {
      if (types[0] !== "number") return "rounds a number down";
      const unit = args[1];
      return unit?.kind === "number" && Number(unit.value) > 0 ? "number" : "takes a positive number to round down to a multiple of";
    },
  },
  if: {
    args: [3, 3],
    check: (types) => {
      if (types[0] !== "boolean") return "needs a yes/no condition first";
      return types[1] === types[2] ? types[1]! : "needs both outcomes of the same kind";
    },
  },
  bracket: { args: [2, 2], check: (types) => (types[0] === "table" && types[1] === "number" ? "number" : "takes a bracket table and an amount") },
  // A chart of rates by amount (a rate that steps down as income goes up), read as a bracket table: the rate of the
  // row the amount falls in, not a progressive tax.
  step: { args: [2, 2], check: (types) => (types[0] === "table" && types[1] === "number" ? "number" : "takes a bracket table and an amount") },
  // A printed tax table's tax, built on a rate schedule (the District of Columbia's Form D-40 table, SUG-12327):
  // tableTax(param.rates, amount, limit, width, below, from, above). The amount is whole dollars (cents are an error),
  // and under 0 it is taxed as 0. Under the limit, rows `width` wide, each taxed at its start plus `below` (rows from
  // `from`: plus `above`), the first row 0, and the limit a row of its own; over the limit, the schedule on the amount
  // itself; rounded to the dollar, half up.
  tableTax: {
    args: [7, 7],
    check: (types) => (types[0] === "table" && types.slice(1).every((t) => t === "number") ? "number" : "takes a bracket table, the amount, the table's limit, its rows' width, and the income past a row's start it is taxed at below and from an amount"),
  },
  // The share of a total the first of two columns takes for the lowest total tableTax of the two, exactly as if every
  // whole-dollar share were tried: lowestSplit(param.rates, total, first, second, limit, width, below, from, above). The
  // total is whole dollars, 0 or more, and each column's amount whole dollars (anything else is an error); the first
  // column takes 0 to the total, the second the rest, and each column's taxable income is its amount less its share,
  // floored at 0. Among equal totals the share whose taxable incomes are nearest equal, then the first column's smaller
  // share (the District of Columbia's Calculation J, line f: "You may allocate this amount as you wish"; Taxi Lead's
  // answers Q2 on SUG-11028 and on SUG-12327's card 8bf58be8).
  lowestSplit: {
    args: [9, 9],
    check: (types) => (types[0] === "table" && types.slice(1).every((t) => t === "number") ? "number" : "takes a bracket table, the amount to split, the two columns' amounts, and tableTax's limit, width, below, from and above"),
  },
  // sumWhere(B.box1D, B.boxCAT, "A", "D"): the amounts of the slips whose code box holds one of the codes;
  // countWhere(...) the number of those slips. The amount and the code are boxes of one slip type, on one side. A code
  // can be a text fact too: sumWhere(W2.box17, W2.box15, person.province) is the tax withheld for the person's own state.
  sumWhere: { args: [3, 40], check: whereCheck },
  countWhere: { args: [3, 40], check: whereCheck },
  // The same amounts, each rounded to the dollar (half up) before they are added: the total of the whole-dollar
  // entries of a summary form that takes one record a slip (New York's IT-2 and IT-1099-R), not the slips' total rounded.
  sumRoundedWhere: { args: [3, 40], check: whereCheck },
  // sumMinWhere(W2.boxNQ, W2.box16, W2.box15, "CA"): for each slip whose code box holds one of the codes, the smaller of
  // its two amount boxes, added up: an amount at most each slip's own other box, not at most the other box's total
  // (FTB 3514 line 15: each W-2's pension at most its own California wages). A slip without a box has 0 there.
  sumMinWhere: { args: [4, 40], check: (types, args) => whereCheck(types, args, 2) },
  // anyYounger(return.dependants.DEP.x), in a dependant's line: 1 when DEP.x is 1 for a dependant younger than this one
  // on its return, read youngest first and no further than the first that is 1 (the youngest who qualifies: FTB 3532,
  // SUG-9232); missing when one read before that is missing.
  anyYounger: {
    args: [1, 1],
    check: (types, args) =>
      types[0] === "list" && args[0]?.kind === "ref" && args[0].path[0] === "return" && args[0].path[1] === "dependants"
        ? "number"
        : "takes return.dependants.<line>, in a line for each dependant",
  },
  // sumBefore(return.dependants.DEP.x), in a dependant's line: DEP.x's total over the dependants before this one on its
  // return, in the year's order. A return's amount split in proportion to DEP.x as round(amount × (before + own) / total)
  // less round(amount × before / total) adds up to the amount to the cent, the last one taking the remainder.
  sumBefore: {
    args: [1, 1],
    check: (types, args) =>
      types[0] === "list" && args[0]?.kind === "ref" && args[0].path[0] === "return" && args[0].path[1] === "dependants"
        ? "number"
        : "takes return.dependants.<line>, in a line for each dependant",
  },
  // countFormsWithout(W2.box16, W2.box1, W2.box3, W2.box5, W2.box15, "NJ"): the forms whose amount for the codes may
  // not be known, each form once, where one form is a slip with a box numbered below the code box and the slips of the
  // same type and issuer that hold none (a W-2 with two state lines is two slips, the federal boxes on the first:
  // year.yaml's reading notes).
  // The slips' order doesn't say which form such a slip is of: it is of the issuer's one form, or of its one form whose
  // own line shows wages, and otherwise of any of them, so the answer is the same in every order; a slip of an issuer
  // with no form is a form of its own. A line shows wages when its amount box or one of the three wages boxes isn't 0:
  // a W-2's boxes 1, 3 and 5, as a W-2 whose pay all went to a 403(b) has box 1 0 and boxes 3 and 5 not, while the
  // extra W-2 for more than four box 12 codes has none of them (General Instructions for Forms W-2 and W-3, Multiple
  // forms). A form may not be known when a line it holds or may hold of one of the codes has no amount box, or when it
  // may hold none of the codes and shows wages (such as a W-2 with no state line, or only another state's, whose box 16
  // measures that state's wages). A code "" is a code box left blank.
  countFormsWithout: { args: [6, 40], check: (types, args) => whereCheck(types, args, 4) },
  // The hook through which a state's credit for tax paid to another state reads that state's tax (rules.ts
  // StateReturn.creditHook): otherStateTax(state.other, answer.njCojTax) is the line the other state's entry names as
  // its tax that counts (`creditTax`), worked out on the person's return of that state when Taxi prepares one
  // (state.kind there isn't "none"), and otherwise the entry, an answer the credit's form asks: never a 0 assumed for it.
  // otherStateIncome(code, entry) the same for the income that tax is on (`creditIncome`). In a state's own lines only.
  otherStateTax: { args: [2, 2], check: (types) => (types[0] === "string" && types[1] === "number" ? "number" : "takes the other state's code and the entry the credit's form asks for its tax") },
  otherStateIncome: { args: [2, 2], check: (types) => (types[0] === "string" && types[1] === "number" ? "number" : "takes the other state's code and the entry the credit's form asks for the income it taxed") },
  // creditState(W2.box16, W2.box17, W2.box15), in a state's own lines: the first state in code order, other than the
  // return's, whose code the slips' code box holds with an amount other than 0 in either amount box (its wages or its tax
  // withheld), of those that tax a resident of the return's state there (other-states.yaml: `wages: taxed`, and no
  // agreement leaving them to the return's state), or "" for none; creditStates(...) how many such states there are.
  // The states a resident's credit for tax paid to another state is for.
  creditState: { args: [3, 3], check: (types, args) => (codeOf(types, args) ? "string" : "takes two slip boxes of amounts and a code box of the same slip type and side") },
  creditStates: { args: [3, 3], check: (types, args) => (codeOf(types, args) ? "number" : "takes two slip boxes of amounts and a code box of the same slip type and side") },
  // given(answer.x): whether the question has an answer (a default isn't one). It reads the answer, so the question is
  // asked where it is read: a reason that names an answer ({answer.x}) is said once it is given, another one before.
  given: {
    args: [1, 1],
    check: (_types, args) => {
      const arg = args[0];
      const path = arg?.kind !== "ref" ? [] : arg.path[0] === "spouse" ? arg.path.slice(1) : arg.path;
      return path.length === 2 && path[0] === "answer" ? "boolean" : "takes an answer: answer.<id> or spouse.answer.<id>";
    },
  },
  // stateMonths(15): the months of the year in which the person lived in the state of the return on at least that many
  // days, or all of a month shorter than that (stateMonths(1): any day of the month; stateMonths(31): whole months), from
  // where they lived in the year (RESIDENCE, as state.days counts its days). Read where state.* is. A state counts by its
  // own rule: the number of days is its own, written out or as a param.
  stateMonths: { args: [1, 1], check: (types, args) => monthDaysCheck(types, args) },
  // stateMonthsAway(15): the same for the days the person didn't live in the state of the return, the months of their
  // nonresidence by its own rule (New Jersey's NJ-1040NR: 15 days or more), so a month can count on both sides of a move
  // (June 16: 15 days on each) or on neither (February 15: 14 on each).
  stateMonthsAway: { args: [1, 1], check: (types, args) => monthDaysCheck(types, args) },
  // A case the rules know about but the app can't compute yet: the value is missing, and the text says why.
  unsupported: {
    args: [1, 1],
    check: (_types, args) => (args[0]?.kind === "string" ? "number" : "takes the reason, as text in quotes"),
  },
};

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

/** The functions that count a year's months by the days lived in the state of the return, or away from it. */
export const MONTH_FUNCTIONS = ["stateMonths", "stateMonthsAway"];
/** The state facts read from where the person lived (RESIDENCE): the days they lived in the state, and its first and last. */
const WHERE_LIVED = ["state.days", "state.from", "state.to"];

/** stateMonths' and stateMonthsAway's number of days: a whole number from 1 to 31, or a param that holds one. */
function monthDaysCheck(types: Type[], args: Formula[]): Type | string {
  const arg = args[0];
  const literal = arg?.kind === "number" && /^\d+$/.test(arg.value) && Number(arg.value) >= 1 && Number(arg.value) <= 31;
  return types[0] === "number" && (literal || (arg?.kind === "ref" && arg.path[0] === "param")) ? "number" : "takes a whole number of days from 1 to 31, or a param that holds one";
}

/** The functions worked out for the state of a return, read only in a state's own lines (Line.state). */
export const STATE_FUNCTIONS = ["otherStateTax", "otherStateIncome", "creditState", "creditStates"];

/** The functions that read a code box, each with the place of its code box: amount boxes' slips, kept by the code their code box holds. */
const WHERE = new Map([
  ["sumWhere", 1],
  ["countFormsWithout", 4],
  ["countWhere", 1],
  ["sumRoundedWhere", 1],
  ["sumMinWhere", 2],
]);

/** Two slip boxes of amounts and a code box of the same slip type and side (creditState, creditStates). */
function codeOf(types: Type[], args: Formula[]): boolean {
  return whereCheck([...types, "string"], [...args, { kind: "string", value: "", column: 0 }], 2) === "number";
}

/** `amounts` slip boxes of amounts, then a code box of the same slip type and side, then the codes. */
function whereCheck(types: Type[], args: Formula[], amounts = 1): Type | string {
  const boxes = args.slice(0, amounts);
  const code = args[amounts];
  const usage = `takes ${["a slip box", "two slip boxes", "three slip boxes", "four slip boxes"][amounts - 1]} of amounts, a code box of the same slip type, then the codes in quotes or as texts (person.province, creditState(…))`;
  if (types.slice(0, amounts).some((type) => type !== "list") || types[amounts] !== "codes" || code?.kind !== "ref") return usage;
  if (boxes.some((box) => box.kind !== "ref")) return usage;
  if (args.slice(amounts + 1).some((arg, index) => !(arg.kind === "string" || types[index + amounts + 1] === "string"))) return usage;
  const slipOf = (path: string[]) => (path[0] === "spouse" ? path.slice(1, 2).concat("spouse") : path.slice(0, 1)).join(".");
  return boxes.every((box) => slipOf((box as Extract<Formula, { kind: "ref" }>).path) === slipOf(code.path)) ? "number" : usage;
}

function checkRuleSet(ruleSet: RuleSet, fail: (entry: string, message: string, column?: number) => never) {
  for (const [index, id] of ruleSet.result.entries()) {
    // A state's result line is the state's entry's, in its own file.
    const state = ruleSet.states.find((each) => each.result.includes(id));
    const entry = state ? `states.${state.code}` : "result";
    if (!ruleSet.lines.has(id)) fail(entry, `No line ${id}`);
    if (ruleSet.result.indexOf(id) !== index) fail(entry, `${id} is in the result twice`);
  }
  for (const [id, when] of ruleSet.resultWhen) {
    if (!ruleSet.result.includes(id)) fail(`resultWhen.${id}`, "Names a line of the result");
    if (formulaType(ruleSet, when, (message, column) => fail(`resultWhen.${id}`, message, column), new Set()) !== "boolean") {
      fail(`resultWhen.${id}`, "Must be a yes/no value");
    }
  }
  for (const [id, question] of ruleSet.questions) {
    const entry = `questions.${id}`;
    if (question.type === "choice" && !question.options?.length) fail(entry, "A choice needs options");
    // A date is an adult's, asked on Personal info, with no default: a day of the year, which only they can give.
    if (question.type === "date" && (question.module !== "about" || question.dependant || question.default !== undefined || question.parent !== undefined || question.askedWhen !== undefined || question.decision || question.whatIf !== undefined || question.min !== undefined || question.max !== undefined || question.note !== undefined)) {
      fail(entry, "A date is an adult's answer on Personal info (module about), with no default, parent, condition, decision, what-if, note or bounds");
    }
    if (question.type !== "choice" && question.options) fail(entry, "Only a choice has options");
    if (question.slip !== undefined && (question.type !== "boolean" || !ruleSet.slips.has(question.slip))) {
      fail(entry, "A question's slip must be a slip type, on a yes/no question");
    }
    if (question.receipts !== undefined && (question.type !== "money" || !ruleSet.slips.has(question.receipts))) {
      fail(entry, "A question's receipts must be a slip type, on an amount");
    }
    if (question.suggest !== undefined && (question.type !== "money" || !ruleSet.lines.has(question.suggest))) {
      fail(entry, "A question's suggest must be a line, on an amount");
    }
    // A question about each dependant starts from a line worked out for the dependant; an adult's, from one of theirs.
    if (question.suggest !== undefined && (ruleSet.lines.get(question.suggest)!.each === "dependant") !== (question.dependant === true)) {
      fail(entry, question.dependant ? "A question about each dependant suggests a line worked out for each dependant" : "An adult's question suggests a line of their return");
    }
    // The answer says whether there is a number, or which kind: the number itself is never asked or kept.
    if (question.identifier && question.type !== "boolean" && question.type !== "choice") fail(entry, "An identifier question is a yes/no or a choice, never the number");
    // A required amount is asked as a figure: it has no default, so an empty one stays unanswered.
    if (question.required && (question.type !== "money" || question.default !== undefined)) fail(entry, "Only an amount with no default is required");
    if (question.signed && question.type !== "money") fail(entry, "Only an amount may be signed");
    if (question.default !== undefined) {
      const ok =
        isNumberQuestion(question.type)
          ? typeof question.default === "string" && /^-?\d+(\.\d+)?$/.test(question.default)
          : question.type === "boolean"
            ? typeof question.default === "boolean"
            : typeof question.default === "string" && question.options!.includes(question.default);
      if (!ok) fail(entry, `The default doesn't fit a ${question.type} question`);
    }
    if (question.decision && question.default === undefined) fail(entry, "A decision needs a default");
    if (question.best && (!question.decision || question.module !== undefined || question.dependant || (question.type !== "boolean" && question.type !== "choice"))) {
      fail(entry, "A best decision is a yes/no or a choice the app makes: a decision, asked on no step and not about a dependant");
    }
    if (question.whatIf !== undefined) {
      if (question.type !== "boolean" && question.type !== "choice" && question.type !== "count") fail(entry, "whatIf is for a yes/no, a choice or a count");
      if (question.default !== undefined || question.decision) fail(entry, "A question with whatIf has no default: it is a person's own answer, not a decision");
      if (question.dependant && question.type === "count") fail(entry, "A dependant's question with whatIf is a yes/no or a choice, counted as its counts answer in every what-if");
      const { counts, atBest } = question.whatIf;
      if (question.type === "count") {
        // A count's answers aren't listed: each is a whole number from its min (0 without one) to its max, if it has one.
        const fits = (answer: string | boolean) =>
          typeof answer === "string" && /^(0|[1-9]\d*)$/.test(answer) && Number(answer) >= (question.min ?? 0) && (question.max === undefined || Number(answer) <= question.max);
        if (!fits(counts) || !fits(atBest) || counts === atBest) fail(entry, "A count's whatIf answers are two different whole numbers from its min to its max: what a what-if counts, and the better one");
      } else {
        const answers: (string | boolean)[] = question.type === "boolean" ? [true, false] : question.options!;
        if (!answers.includes(counts) || !answers.includes(atBest) || counts === atBest) fail(entry, "whatIf's answers are two of its answers: what a what-if counts, and the better one");
      }
    }
    if (question.max !== undefined) {
      if (question.type !== "count") fail(entry, "Only a count has a max");
      if (question.default !== undefined && Number(question.default) > question.max) fail(entry, `The default is more than the max, ${question.max}`);
    }
    if (question.min !== undefined) {
      if (question.type !== "count") fail(entry, "Only a count has a min");
      if (question.max !== undefined && question.min > question.max) fail(entry, `The min is more than the max, ${question.max}`);
      if (question.default !== undefined && Number(question.default) < question.min) fail(entry, `The default is less than the min, ${question.min}`);
    }
    if (question.parent !== undefined) {
      const parent = ruleSet.questions.get(question.parent);
      if (!parent || parent.type !== "boolean" || parent.slip || parent.parent) fail(entry, "A question's parent must be a yes/no question without a slip, not itself a part");
      if (parent!.module !== question.module) fail(entry, "A question and its parent are asked in the same module");
      if (question.type === "boolean") fail(entry, "A part of a group is an amount, a percent, a count or a choice");
    }
    if (question.askedWhen !== undefined && "line" in question.askedWhen) {
      if (question.parent === undefined || !ruleSet.lines.has(question.askedWhen.line)) fail(entry, "askedWhen names a line of the rules, on a part");
    } else if (question.askedWhen !== undefined) {
      const choice = ruleSet.questions.get(question.askedWhen.question);
      if (question.parent === undefined || !choice || choice.type !== "choice" || choice.parent !== question.parent) {
        fail(entry, "askedWhen names a choice of the same group, on a part");
      }
      const unknown = question.askedWhen.options.find((option) => !choice!.options!.includes(option));
      if (unknown !== undefined) fail(entry, `askedWhen: ${unknown} isn't an option of ${choice!.id}`);
    }
    if (question.type === "count" && question.parent === undefined && question.module !== "about") {
      fail(entry, "A count is asked as a part of a group, or about the person");
    }
    if (question.optionLabels && (question.type !== "choice" || Object.keys(question.optionLabels).some((option) => !question.options!.includes(option)))) {
      fail(entry, "optionLabels name the options of a choice");
    }
    if (question.optionAmounts) {
      if (question.type !== "choice" || question.dependant || Object.keys(question.optionAmounts).some((option) => !question.options!.includes(option))) {
        fail(entry, "optionAmounts name the options of a choice about an adult");
      }
      for (const formula of Object.values(question.optionAmounts)) {
        if (formulaType(ruleSet, formula, (message, column) => fail(entry, message, column), new Set()) !== "number") fail(entry, "An option's amount must be a number");
      }
    }
    if (question.note !== undefined && question.type !== "boolean") fail(entry, "Only a yes/no question has a note");
    for (const old of question.replaces ?? []) {
      const replaced = ruleSet.questions.get(old);
      if (!replaced || old === question.id || replaced.replaces !== undefined || Boolean(replaced.dependant) !== Boolean(question.dependant)) {
        fail(entry, `replaces names another question of the year, asked of the same people, that replaces none: ${old}`);
      }
    }
  }

  // Each line's type, and the lines it reads (in its own return or the spouse's: both count toward a cycle).
  const edges = new Map<string, Set<string>>();
  for (const line of ruleSet.lines.values()) {
    const entry = `lines.${line.id}`;
    const reads = new Set<string>();
    // A line of a state's folder reads the shared state lines for its state's return; they are the year's own.
    if (line.state !== undefined && !ruleSet.states.some((state) => state.code === line.state)) fail(entry, `Worked out for states.${line.state}, which the year doesn't have`);
    if (line.state !== undefined && isSharedStateLine(line.id)) fail(entry, "A shared state line (ST.*) is the year's, worked out for each state's return: a state's folder reads it");
    const forState = line.state !== undefined || isSharedStateLine(line.id);
    if (formulaType(ruleSet, line.formula, (message, column) => fail(entry, message, column), reads, line.each ?? "person", forState) !== "number") fail(entry, "A line must be a number");
    // An unsupported() reason's amounts ({line.<id>}, or the spouse's {spouse.line.<id>}: evaluate.ts) are lines it reads.
    withReasons(line.formula, (reason) => {
      for (const [, spouse, id] of reason.matchAll(/\{(spouse\.)?line\.([^}]+)\}/g)) {
        const named = ruleSet.lines.get(id!) ?? fail(entry, `{line.${id}}: no line ${id}`);
        if ((named.each === "dependant") !== (line.each === "dependant")) fail(entry, `{line.${id}}: a reason names a line of the same side as its own`);
        if (spouse && line.each === "dependant") fail(entry, `{spouse.line.${id}}: a line for each dependant has no spouse`);
        reads.add(id!);
      }
      // A choice's answer it names ({answer.<id>}) is said in its option's words: an adult's choice, read where it is.
      for (const [, spouse, id] of reason.matchAll(/\{(spouse\.)?answer\.([^}]+)\}/g)) {
        const question = ruleSet.questions.get(id!);
        if (question?.type !== "choice" || question.dependant) fail(entry, `{answer.${id}}: a reason names the answer of an adult's choice`);
        if (spouse && line.each === "dependant") fail(entry, `{spouse.answer.${id}}: a line for each dependant has no spouse`);
        if (line.each === "dependant") fail(entry, `{answer.${id}}: a line for each dependant names no adult's answer`);
      }
      return reason;
    });
    edges.set(line.id, reads);
  }

  /** A line and every line it reads, through the lines they read. */
  const linesReached = (id: string): Set<string> => {
    const reached = new Set<string>();
    const next = [id];
    while (next.length > 0) {
      const each = next.pop()!;
      if (reached.has(each)) continue;
      reached.add(each);
      next.push(...(edges.get(each) ?? []));
    }
    return reached;
  };

  // A hint's formulas: `when` a yes/no value, its amount a number, each change of its answer's type.
  if (ruleSet.outcome !== undefined && !ruleSet.lines.has(ruleSet.outcome)) fail("outcome", `No line ${ruleSet.outcome}`);
  for (const balance of ruleSet.balances) {
    for (const id of [balance.refund, balance.owing]) if (!ruleSet.result.includes(id)) fail(`balances.${balance.name}`, `${id} must be a line of the result`);
    if (ruleSet.balances.filter((each) => each.name === balance.name).length > 1) fail(`balances.${balance.name}`, "Two balances have this name");
  }
  // A line that finds a kind of return reads none: not directly, nor through a state's own lines or the spouse's shared
  // lines, whose instance the kinds of return choose, nor where a person lived, which gives a part-year one.
  const kindRead = (id: string) => {
    const formula = ruleSet.lines.get(id)!.formula;
    // A reason's amounts are read when it is said: a spouse's shared line there is chosen by a kind too.
    const named = (reason: string) => /\{spouse\.line\.ST\./.test(reason);
    let reasonRead = false;
    withReasons(formula, (reason) => ((reasonRead ||= named(reason)), reason));
    return (
      reasonRead ||
      ruleSet.lines.get(id)!.state !== undefined ||
      functionsCalled(formula).some((name) => MONTH_FUNCTIONS.includes(name)) ||
      references(formula).some(({ path }) => ["state.kind", ...WHERE_LIVED].includes((path[0] === "spouse" ? path.slice(1) : path).join(".")) || (path[0] === "spouse" && path[1] === "line" && isSharedStateLine(path.slice(2).join("."))))
    );
  };
  // Where a person lived in the year (RESIDENCE), for a state that prepares a part-year resident's return or a line that
  // counts the days or months someone lived in a state: its questions, and the line that checks them, which gives a
  // part-year return (evaluate.ts stateKind) and so reads no kind of return.
  const residenceNeeded = (entry: string) => {
    if (!ruleSet.lines.has(RESIDENCE.line)) fail(entry, `Where a person lived in the year needs the shared line ${RESIDENCE.line}`);
    const asked: [string, QuestionType][] = [[RESIDENCE.allYear, "boolean"], ...RESIDENCE.periods.flatMap((period): [string, QuestionType][] => [[period.state, "choice"], ...("from" in period ? [[period.from, "date"] as [string, QuestionType]] : [])])];
    for (const [id, type] of asked) if (ruleSet.questions.get(id)?.type !== type || ruleSet.questions.get(id)!.dependant) fail(entry, `Where a person lived in the year needs an adult's question ${id}, a ${type}`);
    const reader = [...linesReached(RESIDENCE.line)].find(kindRead);
    if (reader !== undefined) fail(entry, `${RESIDENCE.line} finds a part-year return, so it reads no kind of return, no state's days or months, no state's own line and no spouse's shared line: ${reader} does`);
  };
  // A formula that counts the days or months someone lived in the state of its return: a line's, or a form to add's.
  const countsWhereLived = (formula: Formula) =>
    functionsCalled(formula).some((name) => MONTH_FUNCTIONS.includes(name)) || references(formula).some(({ path }) => WHERE_LIVED.includes((path[0] === "spouse" ? path.slice(1) : path).join(".")));
  for (const line of ruleSet.lines.values()) if (countsWhereLived(line.formula)) residenceNeeded(`lines.${line.id}`);
  // Each state return: a state with more than one has its checks made for each, its own first.
  for (const state of ruleSet.states) {
    const entry = `states.${state.code}`;
    const hooks = [state.joint, state.required].filter((id) => id !== undefined);
    for (const id of [state.files, ...state.worksheet, ...(state.outcome === undefined ? [] : [state.outcome]), ...state.notes.map((note) => note.line), ...hooks]) {
      if (!ruleSet.lines.has(id)) fail(entry, `No line ${id}`);
    }
    // The kinds of return it prepares, each once; a nonresident's is found from the wages reported to the state.
    if (new Set(state.kinds).size !== state.kinds.length) fail(entry, `Its kinds name a kind twice: ${state.kinds.join(", ")}`);
    // The hook another state's credit reads (otherStateTax, otherStateIncome): lines of its own return, the tax that
    // counts never a refund or a balance, so neither line is one of the year's balances or outcome lines, nor reads one.
    if (state.creditHook !== undefined) {
      const ends = new Set([...ruleSet.balances.flatMap((each) => [each.refund, each.owing]), ...(ruleSet.outcome === undefined ? [] : [ruleSet.outcome]), ...ruleSet.states.flatMap((each) => (each.outcome === undefined ? [] : [each.outcome]))]);
      for (const id of [state.creditHook.tax, state.creditHook.income]) {
        const line = ruleSet.lines.get(id) ?? fail(entry, `No line ${id}: its creditTax and creditIncome name lines of its own return`);
        if (isSharedStateLine(id) || line.each === "dependant") fail(entry, `${id}: its creditTax and creditIncome name lines of its own return, not a shared state line or a dependant's`);
        const end = [...linesReached(id)].find((each) => ends.has(each));
        if (end !== undefined) fail(entry, `${id} is or reads ${end}, a refund, a balance or an outcome: the hook names the tax another state's credit counts, after the state's credits and before its payments`);
      }
      // A return Taxi refuses gives no tax another state's credit counts (evaluate.ts otherState): the line reads the
      // state's refusals, as every state's return reads the shared ones (ST.scope) through its scope line.
      if (ruleSet.lines.has("ST.scope") && !linesReached(state.creditHook.tax).has("ST.scope")) {
        fail(entry, `${state.creditHook.tax} doesn't read the state's refusals (ST.scope, through its scope line): a return Taxi refuses gives no tax for another state's credit`);
      }
    }
    // A nonresident's return is found only for someone who didn't live in the state for part of the year (evaluate.ts
    // stateKind), as a part-year resident's is.
    if (state.kinds.includes("partYear") || state.kinds.includes("nonresident")) residenceNeeded(entry);
    if (state.kinds.includes("nonresident")) {
      if (!ruleSet.lines.has(STATE_WAGES_LINE)) fail(entry, `A state that prepares a nonresident's return needs the shared line ${STATE_WAGES_LINE}, the wages reported to it`);
      // Those wages find a nonresident's return (evaluate.ts stateKind), so they read no kind of return (kindRead).
      const reader = [...linesReached(STATE_WAGES_LINE)].find(kindRead);
      if (reader !== undefined) fail(entry, `${STATE_WAGES_LINE} finds a nonresident's return, so it reads no state.kind, no state's own line and no spouse's shared line: ${reader} does`);
    }
    // Who publishes its forms goes with where they are: Finish names a form of it that isn't out by its agency.
    if ((state.agency === undefined) !== (state.site === undefined)) fail(entry, "Name its agency and its site together");
    if (state.site !== undefined && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(state.site)) fail(entry, `Its site is a host name, such as tax.illinois.gov, not ${state.site}`);
    // Hints and decisions count a state's refund and amount owed once: in the year's outcome line (2025's RESULT.net
    // counts California's and New York's), or in the state's own, which counts no other return's.
    if (ruleSet.outcome !== undefined) {
      const balance = [state.balance.refund, state.balance.owing];
      const year = linesReached(ruleSet.outcome);
      if (state.outcome === undefined) {
        if (!balance.every((id) => year.has(id))) fail(entry, `Give it an outcome line, its refund less the amount owed, for hints and decisions: ${ruleSet.outcome} doesn't count both`);
      } else {
        if (balance.some((id) => year.has(id))) fail(entry, `${ruleSet.outcome} counts its refund or amount owed already: give it no outcome line, or take them out of ${ruleSet.outcome}`);
        const own = linesReached(state.outcome);
        if (!balance.every((id) => own.has(id))) fail(entry, `Its outcome line, ${state.outcome}, counts its refund and amount owed`);
        const other = ruleSet.balances.find((each) => each.name !== state.title && (own.has(each.refund) || own.has(each.owing)));
        if (other) fail(entry, `Its outcome line, ${state.outcome}, counts the ${other.name} balance: only its own`);
      }
    }
  }
  for (const hint of ruleSet.hints.values()) {
    const entry = `hints.${hint.id}`;
    const at = (message: string, column?: number) => fail(entry, message, column);
    const reads = new Set<string>();
    if (formulaType(ruleSet, hint.when, at, reads) !== "boolean") fail(entry, "when must be a yes/no value");
    if (hint.amount && formulaType(ruleSet, hint.amount.formula, at, reads) !== "number") fail(entry, "amount must be a number");
    for (const change of hint.change) {
      const question = ruleSet.questions.get(change.question);
      if (!question) return fail(entry, `No question ${change.question}`);
      // A hint's decision keeps the answers it changed (hint_decisions): never one about an identifying number.
      if (question.identifier) fail(entry, `A hint never changes ${change.question}, an answer about an identifying number`);
      if (question.type === "date") fail(entry, `A hint never changes ${change.question}, a date`);
      const want = answerType(question.type);
      if (formulaType(ruleSet, change.formula, at, reads) !== want) fail(entry, `The change to ${change.question} must be a ${want === "boolean" ? "yes/no value" : want}`);
    }
    if (hint.kind === "saving" && hint.change.length === 0) fail(entry, "A saving hint changes at least one answer");
    if (hint.kind === "saving" && hint.effectLabel !== undefined) fail(entry, "A saving hint shows what it saves; effectLabel is for info hints");
    const whatIf = hint.change.length > 0 || hint.filingStatus !== undefined;
    if (hint.kind !== "saving" && whatIf !== (hint.effectLabel !== undefined)) {
      fail(entry, "An info hint with a change names its effect (effectLabel), and only then");
    }
    if (whatIf && ruleSet.outcome === undefined) fail(entry, "A hint with a change needs the year's outcome line (outcome in year.yaml)");
    if (hint.filingStatus !== undefined && hint.kind !== "info") fail(entry, "Only an info hint changes the filing status: the person changes it on Personal info");
    if (hint.onlyIfSaving && (hint.kind !== "info" || !whatIf)) fail(entry, "onlyIfSaving is for an info hint with a change");
    if (hint.unanswered && (!hint.onlyIfSaving || hint.amount)) fail(entry, "unanswered is for an info hint shown only when it saves (onlyIfSaving), with no amount");
    for (const id of hint.unanswered?.questions ?? []) {
      const question = ruleSet.questions.get(id);
      if (question === undefined) fail(entry, `unanswered.questions: no question ${id}`);
      else if (question.whatIf === undefined || question.dependant || question.type === "count") fail(entry, `unanswered.questions: ${id} is an adult's yes/no or choice with a whatIf`);
    }
  }

  // A form's formulas: which returns get it (yes/no), each amount and count a number, each tick and condition yes/no. A bracket table
  // names a bracket param with printed bases, and its parts have a column for each bracket.
  for (const form of ruleSet.forms.values()) {
    const entry = `forms.${form.id}`;
    const at = (where: string) => (message: string, column?: number) => fail(where, message, column);
    if (formulaType(ruleSet, form.applies, at(entry), new Set()) !== "boolean") fail(entry, "applies must be a yes/no value");
    for (const field of form.french?.fields ?? []) {
      if (field.page > form.french!.pages) fail(`${entry}.fields.${field.key}`, `The French version has ${form.french!.pages} pages`);
    }
    for (const field of form.fields) {
      const where = `${entry}.fields.${field.key}`;
      if (field.page > form.pages) fail(where, `The form has ${form.pages} pages`);
      if (field.kind === "amount" || field.kind === "count") {
        if (formulaType(ruleSet, field.formula, at(where), new Set()) !== "number") fail(where, `${field.kind === "amount" ? "An amount" : "A count"} on a form must be a number`);
      } else if (field.kind === "tick" && formulaType(ruleSet, field.formula, at(where), new Set()) !== "boolean") {
        fail(where, "A tick must be a yes/no value");
      } else if (field.kind === "names" && formulaType(ruleSet, field.formula, at(where), new Set(), "dependant") !== "boolean") {
        fail(where, "Whose names a form writes must be a yes/no value about a dependant");
      } else if (field.kind === "date" && formulaType(ruleSet, field.formula, at(where), new Set()) !== "number") {
        fail(where, "A date on a form must be a number: its day of the year (January 1 is 1), or 0 for none");
      }
      if (field.when && formulaType(ruleSet, field.when.formula, at(where), new Set()) !== "boolean") fail(where, "when must be a yes/no value");
    }
    if (form.dependants) {
      const table = form.dependants;
      const at2 = (where: string) => (message: string, column?: number) => fail(where, message, column);
      if (form.french) fail(entry, "A form with a table of dependants has no French version");
      if (formulaType(ruleSet, table.which, at2(`${entry}.dependants`), new Set(), "dependant") !== "boolean") fail(`${entry}.dependants`, "which must be a yes/no value");
      if (table.when && formulaType(ruleSet, table.when, at2(`${entry}.dependants`), new Set()) !== "boolean") fail(`${entry}.dependants`, "when must be a yes/no value");
      if (table.start && formulaType(ruleSet, table.start, at2(`${entry}.dependants.start`), new Set()) !== "number") fail(`${entry}.dependants.start`, "start must be a number");
      if (table.order?.kind === "highest" && formulaType(ruleSet, table.order.formula, at2(`${entry}.dependants.order`), new Set(), "dependant") !== "number") {
        fail(`${entry}.dependants.order`, "highest must be an amount");
      }
      for (const column of table.statement?.columns ?? []) {
        if (column.field !== undefined && !table.fields.some((field) => field.column === 1 && field.key === column.field)) {
          fail(`${entry}.dependants.statement`, `The statement's column ${column.heading} gives ${column.field}, which isn't a field of the table's first column`);
        }
      }
      for (const field of table.fields) {
        const where = `${entry}.dependants.${field.key}`;
        if (field.page > form.pages) fail(where, `The form has ${form.pages} pages`);
        if (field.column > table.columns) fail(where, `The table has ${table.columns} columns`);
        if (field.kind === "amount" || field.kind === "count") {
          if (formulaType(ruleSet, field.formula, at2(where), new Set(), "dependant") !== "number") fail(where, `${field.kind === "amount" ? "An amount" : "A count"} on a form must be a number`);
        } else if (field.kind === "tick") {
          if (formulaType(ruleSet, field.formula, at2(where), new Set(), "dependant") !== "boolean") fail(where, "A tick must be a yes/no value");
        } else if (field.kind === "choice") {
          const question = ruleSet.questions.get(field.question);
          if (!question || question.type !== "choice" || !question.dependant) fail(where, `${field.question} isn't a choice question about a dependant`);
          for (const option of Object.keys(field.labels)) if (!question!.options?.includes(option)) fail(where, `${field.question} has no answer ${option}`);
        }
        if (field.when && formulaType(ruleSet, field.when.formula, at2(where), new Set()) !== "boolean") fail(where, "when must be a yes/no value");
      }
    }
    if (form.slips) {
      const table = form.slips;
      const where = `${entry}.slips`;
      if (form.french) fail(entry, "A form with a table of slips has no French version");
      const types = table.types.map((type) => ruleSet.slips.get(type) ?? fail(where, `No slip type ${type}`));
      if (table.spouse && formulaType(ruleSet, table.spouse, (message, column) => fail(where, message, column), new Set()) !== "boolean") fail(where, "spouse must be a yes/no value");
      const checkCondition = (at: string, condition: { box: string; is: string[] }) => {
        for (const slip of types) {
          const codes = slip.codes[condition.box] ?? fail(at, `Box ${condition.box} of ${slip.id} doesn't hold a code`);
          for (const each of condition.is) if (!codes.includes(each)) fail(at, `Box ${condition.box} of ${slip.id} has no code ${each}`);
        }
      };
      for (const condition of table.which ?? []) checkCondition(where, condition);
      for (const field of table.fields) {
        const at3 = `${where}.${field.key}`;
        if (field.page > form.pages) fail(at3, `The form has ${form.pages} pages`);
        if (field.column > table.columns) fail(at3, `The table has ${table.columns} columns`);
        for (const slip of types) {
          if (field.box !== undefined) {
            if (!(field.box in slip.boxes)) fail(at3, `${slip.id} has no box ${field.box}`);
            const code = field.box in slip.codes;
            if (field.kind === "text" && !code) fail(at3, `Box ${field.box} holds an amount: write it in an amount row`);
            if (field.kind === "amount" && code) fail(at3, `Box ${field.box} holds a code: write it in a text box`);
          } else if (field.write !== undefined) {
            if (field.kind !== "text") fail(at3, `The words ${field.write} go in a text box`);
            if (!(field.with! in slip.boxes) || field.with! in slip.codes) fail(at3, `${slip.id} has no amount box ${field.with}`);
          } else if (field.kind !== "text") {
            fail(at3, "The issuer's name goes in a text box");
          }
        }
        if (field.if) checkCondition(at3, field.if);
      }
    }
    for (const table of form.tables) {
      const param = ruleSet.params.get(table.brackets);
      if (!param || !Array.isArray(param.value)) return fail(entry, `No bracket table param ${table.brackets}`);
      if (param.value.some((row) => row.base === undefined)) fail(entry, `${table.brackets} needs the base of each bracket, as printed on the form`);
      const columns = table.parts.reduce((sum, part) => sum + part.columns.length, 0);
      if (columns !== param.value.length) fail(entry, `The table has ${columns} columns; ${table.brackets} has ${param.value.length} brackets`);
      if (formulaType(ruleSet, table.amount, at(entry), new Set()) !== "number") fail(entry, "A table's amount must be a number");
    }
  }

  // A form to add or a note for each dependant is worked out from the dependant's side; its `when` and its added
  // sentences from the return's.
  const checkWhen = (each: { each?: "dependant"; when?: Formula }, at: (message: string) => never, forState = false) => {
    if (each.when === undefined) return;
    if (each.each !== "dependant") at("Only a form to add or a note for each dependant has a when: write it in applies");
    if (formulaType(ruleSet, each.when, at, new Set(), "person", forState) !== "boolean") at("when must be a yes/no value");
  };
  for (const each of ruleSet.formsToAdd) {
    const at = (message: string, column?: number) => fail(`formsToAdd.${each.id}`, message, column);
    // One of a state's folder that reads the state of its return is worked out for that state's (FormToAdd.state).
    if (each.state !== undefined && !ruleSet.states.some((state) => state.code === each.state)) at(`Worked out for states.${each.state}, which the year doesn't have`);
    // One for each dependant is worked out from the dependant's side, which has no state return: its `applies` reads none.
    const forState = each.state !== undefined;
    if (formulaType(ruleSet, each.applies, at, new Set(), each.each ?? "person", forState && each.each !== "dependant") !== "boolean") at("applies must be a yes/no value");
    // An amount it names is a line's, on the return: of an adult, not one for each dependant (print.ts formsToAdd).
    for (const words of [each.why, ...each.more.map((part) => part.text)]) {
      for (const [, id] of words.matchAll(/\{line\.([^}]+)\}/g)) {
        const line = ruleSet.lines.get(id!) ?? at(`{line.${id}}: no line ${id}`);
        if (line.each === "dependant") at(`{line.${id}}: a line for each dependant has no amount on the return`);
      }
    }
    checkWhen(each, at, forState);
    for (const part of each.more) if (formulaType(ruleSet, part.when, at, new Set(), "person", forState) !== "boolean") at("A sentence's when must be a yes/no value");
    if ([each.applies, ...(each.when === undefined ? [] : [each.when]), ...each.more.map((part) => part.when)].some(countsWhereLived)) residenceNeeded(`formsToAdd.${each.id}`);
  }
  for (const each of ruleSet.notes) {
    const at = (message: string, column?: number) => fail(`notes.${each.id}`, message, column);
    if (formulaType(ruleSet, each.applies, at, new Set(), each.each ?? "person") !== "boolean") at("applies must be a yes/no value");
    checkWhen(each, at);
    if (each.mail && (each.each !== undefined || !each.worksheet)) at("A note on where to mail the return is the return's, and goes on the worksheet");
    for (const part of each.more) if (formulaType(ruleSet, part.when, at, new Set()) !== "boolean") at("A sentence's when must be a yes/no value");
    // An amount it names is a line's, on the return: of an adult, not one for each dependant.
    for (const words of [each.text, ...each.more.map((part) => part.text)]) {
      for (const [, id] of words.matchAll(/\{line\.([^}]+)\}/g)) {
        const line = ruleSet.lines.get(id!) ?? at(`{line.${id}}: no line ${id}`);
        if (line.each === "dependant") at(`{line.${id}}: a line for each dependant has no amount on the return`);
      }
    }
  }
  // A form is named once: as not out, or printed.
  const namedNotOut = new Set<string>();
  for (const each of ruleSet.formsNotOut) {
    const at = (message: string, column?: number) => fail(`formsNotOut.${each.id}`, message, column);
    if (namedNotOut.has(each.id)) at("Named as not out twice");
    namedNotOut.add(each.id);
    if (ruleSet.forms.has(each.id)) at(`The year prints this form (forms.${each.id}): it is out`);
    if (formulaType(ruleSet, each.applies, at, new Set()) !== "boolean") at("applies must be a yes/no value");
  }

  // Another state's wages: every state named is one, an agreement says how to get the tax withheld back and stop it, and
  // DC says how to get it back.
  for (const each of ruleSet.otherStates.values()) {
    const entry = `otherStates.${each.code}`;
    for (const code of [...each.reciprocity, ...Object.keys(each.alsoFor), ...each.creditOnTheirs]) if (!ruleSet.otherStates.has(code)) fail(entry, `No otherStates.${code}`);
    if (each.reciprocity.length > 0 && (each.wages !== "taxed" || each.refund === undefined || each.certificate === undefined)) {
      fail(entry, "A state with an agreement taxes wages, and names the form that gets its tax withheld back and the certificate that stops it");
    }
    if (each.wages === "dc" && each.refund === undefined) fail(entry, "DC names the form that gets its tax withheld back");
    if (each.alsoTaxed !== undefined && each.wages !== "taxed") fail(entry, "Only a state that taxes wages names its nonresident return, which alsoTaxed adds to");
    if (each.wages === "none" && (each.refund !== undefined || each.reciprocity.length > 0)) fail(entry, "A state with no tax on wages has no agreement or refund");
  }

  // Depth-first search for a cycle; the message lists it.
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string, trail: string[]) => {
    if (state.get(id) === "done") return;
    if (state.get(id) === "visiting") fail(`lines.${id}`, `The line depends on itself: ${[...trail.slice(trail.indexOf(id)), id].join(" → ")}`);
    state.set(id, "visiting");
    for (const next of edges.get(id) ?? []) visit(next, [...trail, id]);
    state.set(id, "done");
  };
  for (const id of ruleSet.lines.keys()) visit(id, []);
}

/** The type of a formula, checking every name and function in it. Lines it reads are added to `reads`. */
/** Where a formula is worked out: for an adult's return, or for each dependant (a line with `each: dependant`). */
type Scope = "person" | "dependant";

/**
 * `forState`: the formula is worked out for a state's return (a line or a form to add of a state's folder, or a shared
 * state line), which may read the state of its return (state.code, state.kind).
 */
function formulaType(ruleSet: RuleSet, formula: Formula, fail: (message: string, column?: number) => never, reads: Set<string>, scope: Scope = "person", forState = false): Type {
  const typeOf = (inner: Formula) => formulaType(ruleSet, inner, fail, reads, scope, forState);
  switch (formula.kind) {
    case "number":
      return "number";
    case "string":
      return "string";
    case "boolean":
      return "boolean";
    case "ref":
      return refType(ruleSet, formula.path, (message) => fail(message, formula.column), reads, false, scope, forState);
    case "unary": {
      const operand = typeOf(formula.operand);
      const want = formula.op === "-" ? "number" : "boolean";
      if (operand !== want) fail(`"${formula.op}" needs a ${want === "number" ? "number" : "yes/no value"}`, formula.column);
      return want;
    }
    case "binary": {
      const at = (message: string) => fail(message, formula.column);
      if (formula.op === "==" || formula.op === "!=") {
        checkChoice(ruleSet, formula.left, formula.right, at);
        checkChoice(ruleSet, formula.right, formula.left, at);
      }
      return binaryType(formula, typeOf(formula.left), typeOf(formula.right), at);
    }
    case "call": {
      const fn = FUNCTIONS[formula.name];
      if (!fn) return fail(`No function ${formula.name}; the functions are ${FUNCTION_NAMES.join(", ")}`, formula.column);
      // Another state's tax, and the states a credit is for, are read for a state's return: by a line of a state's folder.
      if (STATE_FUNCTIONS.includes(formula.name) && !forState) fail(`${formula.name}: only a line of a state's folder reads it, for its own state's credit`, formula.column);
      const [low, high] = fn.args;
      if (formula.args.length < low || formula.args.length > high) {
        fail(`${formula.name} takes ${low === high ? low : `${low} to ${high}`} values`, formula.column);
      }
      const type = fn.check(formula.args.map(typeOf), formula.args);
      if (!["number", "string", "boolean", "list", "table"].includes(type)) fail(`${formula.name} ${type}`, formula.column);
      // The months of the state of the return: known where state.* is (a state's own lines and forms to add, the shared
      // state lines).
      if (MONTH_FUNCTIONS.includes(formula.name) && !forState) fail(`${formula.name}: only a line or a form to add of a state's folder, or a shared state line (ST.*), reads the state of its return`, formula.column);
      const at = WHERE.get(formula.name);
      if (at !== undefined) {
        // Each code in quotes must be one the code box can hold; a text fact holds whatever it holds.
        const path = (formula.args[at] as Extract<Formula, { kind: "ref" }>).path;
        const [slipId, boxRef] = path[0] === "spouse" ? path.slice(1) : path;
        const codes = ruleSet.slips.get(slipId!)!.codes[boxRef!.slice(3)]!;
        // "" is a code box left blank (a W-2 that names no state).
        for (const arg of formula.args.slice(at + 1).filter((each): each is Extract<Formula, { kind: "string" }> => each.kind === "string")) {
          if (arg.value !== "" && !codes.includes(arg.value)) fail(`${formula.name}: ${slipId} box ${boxRef!.slice(3)} holds ${codes.join(", ")}, not ${arg.value}`, formula.column);
        }
      }
      return type as Type;
    }
  }
}

function binaryType(formula: Extract<Formula, { kind: "binary" }>, left: Type, right: Type, fail: (message: string) => never): Type {
  switch (formula.op) {
    case "+":
    case "-":
    case "*":
    case "/":
      if (left !== "number" || right !== "number") fail(`"${formula.op}" works on numbers; use sum() for slip boxes`);
      return "number";
    case "<":
    case "<=":
    case ">":
    case ">=":
      if (left !== "number" || right !== "number") fail(`"${formula.op}" compares numbers`);
      return "boolean";
    case "==":
    case "!=":
      if (left !== right || left === "list" || left === "table") fail(`"${formula.op}" compares two numbers, texts or yes/no values`);
      return "boolean";
    case "and":
    case "or":
      if (left !== "boolean" || right !== "boolean") fail(`"${formula.op}" joins yes/no values`);
      return "boolean";
  }
}

/** The type of a name, checking that it exists. Lines it reads are added to `reads`. */
function refType(ruleSet: RuleSet, path: string[], fail: (message: string) => never, reads: Set<string>, spouse = false, scope: Scope = "person", forState = false): Type {
  const name = path.join(".");
  const [head, ...rest] = path;
  // A dependant's line reads the dependant, its other lines, the params and the family facts; nothing of an adult's.
  if (scope === "dependant" && !["dependant", "line", "param", "family", "return"].includes(head ?? "")) {
    return fail(`${name}: a line for each dependant reads dependant.<…>, its own lines, params, family facts and return.<…>`);
  }
  switch (head) {
    case "return": {
      // The return the dependant is on: its lines and its list of a dependant line, read as that return reads them.
      if (scope !== "dependant") return fail(`${name}: only a line with each: dependant reads return.<…>, the return the dependant is on`);
      if (rest[0] !== "line" && rest[0] !== "dependants") return fail(`${name}: a dependant reads return.line.<…> and return.dependants.<…>`);
      return refType(ruleSet, rest, fail, reads, false, "person");
    }
    case "dependant": {
      if (scope !== "dependant") return fail(`${name}: only a line with each: dependant reads dependant.<…>; a return reads dependants.<line>`);
      if (rest.length === 1 && (rest[0] === "age" || rest[0] === "birthMonth" || rest[0] === "bornJanuary1" || rest[0] === "monthsUnder6" || rest[0] === "youngerThanYou")) return "number";
      if (rest.length === 1 && rest[0] === "relationship") return "string";
      if (rest.length === 2 && rest[0] === "answer") {
        const question = ruleSet.questions.get(rest[1]!);
        if (!question) return fail(`No question ${rest[1]}`);
        if (!question.dependant) return fail(`${name}: ${question.id} is asked about an adult (add dependant: true to ask it about each dependant)`);
        return answerType(question.type);
      }
      return fail(`${name}: a dependant has age, birthMonth, bornJanuary1, monthsUnder6, youngerThanYou, relationship and answer.<question>`);
    }
    case "dependants": {
      // One value per dependant claimed on this return: a list, like a slip box.
      if (spouse) return fail(`${name}: a return reads its own dependants`);
      const id = rest.join(".");
      const line = ruleSet.lines.get(id);
      if (rest.length !== 2 || !line) return fail(`No line ${id}`);
      if (line.each !== "dependant") return fail(`${name}: ${id} isn't worked out for each dependant`);
      reads.add(id);
      return "list";
    }
    case "spouse":
      if (spouse) return fail(`${name}: spouse. can't be repeated`);
      if (rest[0] === "param") return fail(`${name}: params are the same for both spouses; write param.${rest.slice(1).join(".")}`);
      return refType(ruleSet, rest, fail, reads, true, "person", forState);
    case "param": {
      const param = rest.length === 1 ? ruleSet.params.get(rest[0]!) : undefined;
      if (!param) return fail(`No param ${name}`);
      return Array.isArray(param.value) ? "table" : "number";
    }
    case "line": {
      const id = rest.join(".");
      const line = ruleSet.lines.get(id);
      if (rest.length !== 2 || !line) return fail(`No line ${id}`);
      if ((line.each === "dependant") !== (scope === "dependant")) {
        return fail(scope === "dependant" ? `${name}: a dependant's line reads only lines worked out for each dependant` : `${name}: read a dependant's line through dependants.${id}`);
      }
      reads.add(id);
      return "number";
    }
    case "answer": {
      const question = rest.length === 1 ? ruleSet.questions.get(rest[0]!) : undefined;
      if (!question) return fail(`No question ${rest.join(".")}`);
      if (question.dependant) return fail(`${name}: ${question.id} is asked about each dependant; read it in a line with each: dependant`);
      return answerType(question.type);
    }
    case "family":
      if (spouse) return fail(`${name}: the family facts are the same for both spouses; write family.${rest.join(".")}`);
      if (rest.length === 1 && (rest[0] === "maritalStatus" || rest[0] === "filingStatus")) return "string";
      if (rest.length === 1 && rest[0] === "partnerInYear") return "boolean";
      if (rest.length === 1 && ["dependants", "childrenUnder6", "childrenUnder7", "childrenUnder15", "childrenUnder17", "childrenUnder18", "childrenUnder19"].includes(rest[0]!)) return "number";
      if (rest.length === 1 && rest[0] === "childMonthsUnder6") return "list";
      return fail(`${name}: family has maritalStatus, filingStatus, partnerInYear, dependants, childrenUnder6, childrenUnder7, childrenUnder15, childrenUnder17, childrenUnder18, childrenUnder19 and childMonthsUnder6`);
    case "person":
      if (rest.length === 1 && (rest[0] === "age" || rest[0] === "ageDayBefore" || rest[0] === "birthMonth")) return "number";
      if (rest.length === 1 && (rest[0] === "province" || rest[0] === "role")) return "string";
      if (rest.length === 1 && rest[0] === "residentAllYear") return "boolean";
      return fail(`${name}: a person has age, ageDayBefore, birthMonth, province, role and residentAllYear`);
    case "state":
      // The state of the return a line is worked out for: known in a state's own lines and forms to add, and the shared
      // state lines, only.
      if (!forState) return fail(`${name}: only a line or a form to add of a state's folder, or a shared state line (ST.*), reads the state of its return`);
      if (rest.length === 1 && (rest[0] === "code" || rest[0] === "kind" || rest[0] === "credits")) return "string";
      // The days of the year the person lived in it, from where they lived (RESIDENCE): stateMonths counts its months. The
      // first and last of them, as days of the year, when they lived there for one period (from, to: a form's dates).
      if (rest.length === 1 && (rest[0] === "days" || rest[0] === "from" || rest[0] === "to")) return "number";
      return fail(`${name}: the state of a return has code, kind, credits, days, from and to`);
    default: {
      const slip = ruleSet.slips.get(head ?? "");
      if (!slip) return fail(`Unknown name ${name}`);
      if (rest.length === 1 && rest[0] === "slips") return "number";
      const box = rest.length === 1 && rest[0]!.startsWith("box") ? rest[0]!.slice(3) : undefined;
      if (box === undefined || !(box in slip.boxes)) return fail(`${name}: ${slip.id} has boxes ${Object.keys(slip.boxes).join(", ")} (and ${slip.id}.slips counts them)`);
      return box in slip.codes ? "codes" : "list";
    }
  }
}

/** `answer.x == "text"`: the text must be one of the question's options. */
function checkChoice(ruleSet: RuleSet, ref: Formula, other: Formula, fail: (message: string) => never) {
  if (ref.kind !== "ref" || other.kind !== "string") return;
  const path = ref.path[0] === "spouse" || ref.path[0] === "dependant" ? ref.path.slice(1) : ref.path;
  // A kind of state return is one of STATE_KINDS, or none.
  const kinds: string[] = [...STATE_KINDS, "none"];
  if (path.join(".") === "state.kind" && !kinds.includes(other.value)) fail(`"${other.value}" isn't a kind of state return: ${kinds.join(", ")}`);
  if (path.join(".") === "state.credits" && !["wages", "none"].includes(other.value)) fail(`"${other.value}" isn't a credit a state's return works out: wages, none`);
  const question = path[0] === "answer" ? ruleSet.questions.get(path[1] ?? "") : undefined;
  if (question?.options && !question.options.includes(other.value)) {
    fail(`"${other.value}" isn't an option of ${question.id}: ${question.options.join(", ")}`);
  }
}

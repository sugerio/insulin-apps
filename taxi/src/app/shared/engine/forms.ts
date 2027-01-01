import { Dec } from "./decimal.ts";
import { EngineError } from "./errors.ts";
import type { EngineInput, Evaluation } from "./evaluate.ts";
import type { Formula } from "./formula.ts";
import {
  FACT_LENGTHS,
  formIn,
  type DependantFact,
  type DependantField,
  type DependantTable,
  type DigitCells,
  type FormLanguage,
  type FormSpec,
  type NegativeMark,
  type PersonalFact,
  type RuleSet,
  type SlipCondition,
  type SlipTable,
} from "./rules.ts";

// What a return puts on each official form (forms.yaml), and where: the amounts and counts worked out by the same engine
// as the return's lines, ticks from yes/no formulas, the name, birth date and province from the person's facts, and a
// form's table of dependants or of slips, placed by the measured layout. Zero and missing amounts are left out (the form's box
// stays blank), unless the form asks for the zero. A form's own settings say how it is written in: text in capitals,
// ticks as ovals, and amounts unsigned, a negative one marked beside its line. What such a form can't take is refused
// with an EngineError "unprintable" (the server answers 409), never written wrong: a negative amount on a line with no
// box or oval to mark it, and an amount its comb has too few cells for, or cents in a comb of whole dollars. A form may
// also leave out pages of its PDF: those it never prints, and those it prints only when completed (printedPages).

export interface PlacedAmount {
  /** The row or line code it fills, `<row>@<n>` for a row's n-th box, or `<row>@<column>` in a bracket table. */
  key: string;
  page: number;
  /** The line between dollars and cents, or a plain box's right end. */
  x: number;
  /** The baseline. */
  y: number;
  /** Rounded to the cent, or to `decimals`. */
  value: Dec;
  /** A box with no cents line: the amount is written with its decimal point, ending at x. */
  plain?: true;
  /** A ratio in a plain box (Form 1116's line 19): written with up to this many decimals, as worked out. */
  decimals?: number;
  /** A ratio written with all its `decimals`, zeros included (IT-270's line 5: 0.6700, 1.0000). */
  fixed?: true;
  /** In a comb of `cells` of `cell` points from x: whole dollars, one digit per cell, the last digit in the last cell. */
  cell?: number;
  cells?: number;
  /**
   * In cells measured one by one (x is the first dollar cell's centre): the dollars' digits, the last in the last dollar
   * cell, and the cents in the cents cells.
   */
  digitCells?: DigitCells;
  /** A negative amount on a form that writes its amounts unsigned: the box or oval beside its line that marks it. */
  negative?: NegativeMark;
}

/**
 * Something else written on a form: text starting at x (in a box `width` wide, or one character per date cell of
 * `cell` points, and in a comb for text no more than its `cells`: a longer text is left off), a whole number ending at
 * x (or one digit per cell of `cell` points from x), or a tick centred at x and y: an X, or an oval filled to its size
 * on a form whose ticks are ovals.
 */
export type PlacedMark =
  | { kind: "text"; key: string; page: number; x: number; y: number; text: string; width?: number; cell?: number; cells?: number }
  | { kind: "count"; key: string; page: number; x: number; y: number; text: string; cell?: number }
  | { kind: "tick"; key: string; page: number; x: number; y: number; oval?: { width: number; height: number } };

export interface FilledForm {
  /** The version of the form printed: in French when asked for and the form has a French version. */
  form: FormSpec;
  /** The language of that version: amounts on a French form are written the French way (1 234,56). */
  language: FormLanguage;
  amounts: PlacedAmount[];
  marks: PlacedMark[];
  /** The dependants its table of dependants has no room for: they are listed on the worksheet. */
  left: LeftOut[];
  /** The slips its table of slips has no room for, as "W-2 from <issuer>": they go on another copy of the form. */
  slipsLeft: string[];
}

/**
 * A dependant a form's table has no room for: their name, and, when the table has a statement, what it gives for them
 * in each of its columns, worked out as the table's fields are: text, an amount (null for a blank box), whether a box
 * is ticked, or nothing for a column the person fills in.
 */
export interface LeftOut {
  name: string;
  details: { heading: string; text?: string; amount?: Dec | null; tick?: boolean }[];
}

/** The facts a form's text boxes can hold; null when the app doesn't know one (the box stays blank). */
export type PersonalFacts = Record<PersonalFact, string | null>;

/**
 * A name as the T1 asks for it: the last word is the last name, the words before it the first name ("Mary Ann Lee" is
 * Mary Ann, Lee). A one-word name is a first name only. A last name of several words ("van der Berg") is split wrongly
 * and has to be corrected by hand.
 */
export function splitName(name: string): { first: string; last: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { first: words[0] ?? "", last: "" };
  return { first: words.slice(0, -1).join(" "), last: words.at(-1)! };
}

/**
 * A date written one digit to a box: year, month and day (the CRA's), or on a form whose dates are MM-DD-YYYY (Georgia's)
 * month, day and year, with a space for each of the two boxes of a comb of ten where the form prints its dashes.
 */
export function dateInBoxes(date: string, form: Pick<FormSpec, "dates">, cells?: number): string {
  const [year, month, day] = date.split("-") as [string, string, string];
  if (form.dates !== "MM-DD-YYYY") return `${year}${month}${day}`;
  return cells === 10 ? `${month} ${day} ${year}` : `${month}${day}${year}`;
}

/** A generational suffix written after a last name ("Jr.", "III"): not part of it. */
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;

/**
 * A name split as a form with a suffix box of its own asks it (Georgia's Form 500): the last name is the last word but a
 * generational suffix after it ("Sam Lee Jr." is Sam, Lee), without a comma after it, and the first name the words before
 * it. A name with no suffix is split as splitName splits it.
 */
export function splitNameBeforeSuffix(name: string): { first: string; last: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && SUFFIX.test(words.at(-1)!)) words.pop();
  const { first, last } = splitName(words.join(" "));
  return { first, last: last.replace(/,$/, "") };
}

/**
 * The first four letters of a name's last name, in capitals, as Virginia's Form 760 asks for them beside each Social
 * Security number: the last word but a suffix after it ("Sam Lee Jr." is LEE), its letters only, past a hyphen or an
 * apostrophe ("O'Neil" is ONEI), and fewer when it has fewer; null with no last name. A last name of several words is
 * taken by its last word, as splitName takes it.
 */
export function lastNameLetters(name: string): string | null {
  const words = name.trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && SUFFIX.test(words.at(-1)!)) words.pop();
  if (words.length <= 1) return null;
  const letters = [...words.at(-1)!.toLocaleUpperCase("en-US")].filter((char) => /\p{L}/u.test(char));
  return letters.slice(0, FACT_LENGTHS.lastNameLetters).join("") || null;
}

/**
 * The personal facts for a person's forms, from the engine's input. The spouse's name and birth date come from the
 * input when their return is prepared here too; otherwise the caller gives them (the spouse in the profile), or they stay
 * blank. The engine knows no country, so the caller names the province (a code otherwise).
 */
export function personalFacts(
  input: EngineInput,
  personId: string,
  options: { spouseName?: string | null; spouseBirthDate?: string | null; provinceName?: (code: string) => string; joint?: boolean } = {},
): PersonalFacts {
  const person = input.people.find((each) => each.id === personId)!;
  const other = input.people.find((each) => each.id !== personId);
  const spouse = options.spouseName ?? other?.name ?? null;
  const { first, last } = splitName(person.name);
  const spouseName = spouse === null ? null : splitName(spouse);
  const own = splitNameBeforeSuffix(person.name);
  const spouseOwn = spouse === null ? null : splitNameBeforeSuffix(spouse);
  return {
    firstName: first || null,
    lastName: last || null,
    birthDate: person.birthDate,
    province: person.province === null ? null : (options.provinceName?.(person.province) ?? person.province),
    spouseFirstName: spouseName?.first || null,
    spouseLastName: spouseName?.last || null,
    spouseBirthDate: options.spouseBirthDate ?? other?.birthDate ?? null,
    spouseName: spouse?.trim() || null,
    // A joint return is in both spouses' names, the person preparing's first.
    returnNames: options.joint && spouse ? `${person.name.trim()} and ${spouse.trim()}` : person.name.trim() || null,
    name: person.name.trim() || null,
    lastNameLetters: lastNameLetters(person.name),
    spouseLastNameLetters: spouse === null ? null : lastNameLetters(spouse),
    givenNames: own.first || null,
    surname: own.last || null,
    spouseGivenNames: spouseOwn?.first || null,
    spouseSurname: spouseOwn?.last || null,
  };
}

/**
 * The forms a person's return is printed on, in the rules' order, with what goes on each. In French, a form with a
 * French version (Revenu Québec's) is printed on it; the CRA's forms stay in English.
 */
export function fillForms(rules: RuleSet, evaluation: Evaluation, personId: string, facts: PersonalFacts, language: FormLanguage = "en"): FilledForm[] {
  const filled: FilledForm[] = [];
  const evaluate = (formula: Parameters<Evaluation["evaluate"]>[1]) => evaluation.evaluate(personId, formula).value;
  for (const spec of rules.forms.values()) {
    if (evaluate(spec.applies) !== true) continue;
    const form = formIn(spec, language);
    // The spouse's copy of a form works its rows out from the spouse's side, and names the spouse.
    const side = spec.side === "spouse" ? (evaluation.spouse(personId) ?? personId) : personId;
    const factOf = (fact: PersonalFact) => (spec.side === "spouse" ? facts[SPOUSE_FACT[fact] ?? fact] : facts[fact]);
    const amounts: PlacedAmount[] = [];
    const marks: PlacedMark[] = [];
    const refuse = (key: string, why: string): never => {
      throw new EngineError("unprintable", `Taxi can't print ${form.title}: its line ${key.split("@")[0]} ${why}.`);
    };
    const place = (
      key: string,
      page: number,
      x: number,
      y: number,
      value: Dec | null,
      zero = false,
      plain = false,
      decimals?: number,
      fixed?: true,
      placed: { cell?: number; cells?: number; digitCells?: DigitCells; negative?: NegativeMark } = {},
    ) => {
      if (value === null) return;
      const rounded = value.roundTo(decimals ?? 2, "HALF_UP");
      // Rounded first: one that rounds to nothing is left blank, like a zero, unless the form asks for the zero.
      if (rounded.isZero() && !zero) return;
      const { cell, cells, digitCells, negative } = placed;
      // A comb holds whole dollars, one digit per cell: an amount with cents or with more digits than it has cells is
      // refused, never rounded or cut to fit.
      if (cell !== undefined && cells !== undefined) {
        const digits = rounded.abs().toString();
        if (!rounded.isInteger()) refuse(key, `is ${rounded.toFixed(2)}, and the form has boxes for whole dollars only`);
        if (digits.length > cells) refuse(key, `is ${digits}, ${digits.length} digits, and the form has ${cells} boxes for it`);
      }
      // Cells measured one by one hold the dollars' digits and the cents' (a zero asked for is 0 and 00): an amount with
      // more digits of dollars than its cells, or with cents where it has no cells for them, is refused the same way.
      if (digitCells) {
        const dollars = rounded.abs().toFixed(0, "DOWN");
        if (!digitCells.cents && !rounded.isInteger()) refuse(key, `is ${rounded.toFixed(2)}, and the form has boxes for whole dollars only`);
        // On a form that writes a negative amount with a minus sign (the compiler checks its sign), the sign takes the
        // box before the first digit.
        const signed = rounded.isNegative() && form.negative !== "marked";
        if (dollars.length + (signed ? 1 : 0) > digitCells.dollars.length) {
          const places = digitCells.cents ? 2 : 0;
          refuse(
            key,
            signed
              ? `is ${rounded.toFixed(places)}, with ${dollars.length} digits of dollars and a minus sign, and the form has ${digitCells.dollars.length} boxes for them`
              : `is ${rounded.abs().toFixed(places)}, with ${dollars.length} digits of dollars, and the form has ${digitCells.dollars.length} boxes for them`,
          );
        }
      }
      amounts.push({
        key,
        page,
        x,
        y,
        value: rounded,
        ...(plain ? { plain } : {}),
        ...(decimals === undefined ? {} : { decimals }),
        ...(fixed ? { fixed } : {}),
        ...(cell !== undefined && cells !== undefined ? { cell, cells } : {}),
        ...(digitCells ? { digitCells } : {}),
        ...(negative && rounded.isNegative() ? { negative } : {}),
      });
    };
    // On a form that asks for capitals, every letter Taxi writes is one.
    const letters = (text: string) => (form.capitals ? text.toLocaleUpperCase("en-US") : text);
    const tick = (key: string, at: { page: number; x: number; y: number; width?: number; height?: number }): PlacedMark => {
      const { page, x, y, width, height } = at;
      return { kind: "tick", key, page, x, y, ...(form.ticks === "oval" && width !== undefined && height !== undefined ? { oval: { width, height } } : {}) };
    };
    for (const field of form.fields) {
      if (field.when && evaluation.evaluate(side, field.when.formula).value !== true) continue;
      const { key, page, x, y } = field;
      if (field.kind === "write") {
        marks.push({ kind: "text", key, page, x, y, text: letters(field.text), ...sizeOf(field) });
        continue;
      }
      if (field.kind === "names") {
        // The names of the return's dependants for whom the formula is yes, from their side, in the year's order.
        const names = evaluation
          .dependantsOf(side)
          .filter((dependant) => evaluation.evaluate(dependant.id, field.formula).value === true)
          .map((dependant) => dependant.name.trim())
          .filter(Boolean);
        if (names.length > 0) marks.push({ kind: "text", key, page, x, y, text: letters(names.join(", ")), ...(field.width === undefined ? {} : { width: field.width }) });
        continue;
      }
      if (field.kind === "text") {
        const fact = factOf(field.fact);
        if (!fact) continue;
        // A date in boxes is its digits, one per cell (dateInBoxes); elsewhere it is written as stored.
        const text = field.cell !== undefined && (field.fact === "birthDate" || field.fact === "spouseBirthDate") ? dateInBoxes(fact, form, field.cells) : fact;
        marks.push({ kind: "text", key, page, x, y, text: letters(text), ...sizeOf(field) });
        continue;
      }
      const { value, status } = evaluation.evaluate(side, field.formula);
      if (field.kind === "tick") {
        // A tick says something about the person, so it is written only from what they said, never from a question's
        // usual answer standing in for theirs.
        if (value === true && status === "complete") marks.push(tick(key, field));
      } else if (field.kind === "count") {
        // A decimal's digits (Form 8863's 0.429) keep their zeros: 1.000 is 1 and 000.
        const cell = field.cell === undefined ? {} : { cell: field.cell };
        const text =
          field.digits !== undefined && value instanceof Dec
            ? value.roundTo(0, "HALF_UP").toString().padStart(field.digits, "0")
            : value instanceof Dec && !value.isZero()
              ? value.roundTo(0, "HALF_UP").toString()
              : null;
        // A comb holds one digit per cell: a value with more digits than it has cells is refused, never cut to fit.
        if (text !== null && field.cells !== undefined && text.length > field.cells) {
          throw new Error(`${form.id}, ${key}: ${text} has ${text.length} digits, but the form's comb has ${field.cells} cells`);
        }
        if (text !== null) marks.push({ kind: "count", key, page, x, y, text, ...cell });
      } else if (field.kind === "amount") {
        place(key, page, x, y, value instanceof Dec ? value : null, field.zero, field.plain, field.decimals, field.fixed, field);
      }
    }
    for (const table of form.tables) {
      const amount = evaluate(table.amount);
      if (!(amount instanceof Dec) || !amount.gt(Dec.ZERO)) continue;
      const brackets = rules.params.get(table.brackets)!.value as { upTo: Dec | null; rate: Dec; base?: Dec }[];
      // "More than the floor, but not more than upTo": an amount on a bracket's top stays in that bracket.
      const index = brackets.findIndex((row) => row.upTo === null || amount.lte(row.upTo));
      const floor = index === 0 ? Dec.ZERO : brackets[index - 1]!.upTo!;
      const over = amount.sub(floor);
      const times = over.mul(brackets[index]!.rate).roundTo(2, "HALF_UP");
      let first = 0;
      for (const part of table.parts) {
        if (index < first + part.columns.length) {
          const x = part.columns[index - first]!;
          const [amountRow, overRow, timesRow, taxRow] = part.rows;
          place(`${amountRow}@${index}`, part.page, x, part.amount, amount);
          place(`${overRow}@${index}`, part.page, x, part.over, over);
          place(`${timesRow}@${index}`, part.page, x, part.times, times);
          place(`${taxRow}@${index}`, part.page, x, part.tax, times.add(brackets[index]!.base!));
          break;
        }
        first += part.columns.length;
      }
    }
    const left = form.dependants ? fillDependants(form.dependants, evaluation, personId, amounts, marks, { letters, tick, dates: form.dates }) : [];
    const slipsLeft = form.slips ? fillSlips(rules, form.slips, form.wholeDollars === true, evaluation, personId, amounts, marks, { letters, tick, refuse }) : [];
    // A form that writes its amounts unsigned marks a negative one beside its line: on a line with no box or oval for
    // it, the return isn't printed, rather than its loss written as a gain.
    if (form.negative === "marked") {
      const unmarked = amounts.find((amount) => amount.value.isNegative() && !amount.negative);
      if (unmarked) {
        refuse(unmarked.key, `is negative (${unmarked.value.toString()}), and the form writes its amounts without a sign and has no box or oval beside that line to mark a negative one`);
      }
    }
    filled.push({ form, language: form.french && language === "fr" ? "fr" : "en", amounts, marks, left, slipsLeft });
  }
  return filled;
}

/**
 * The pages of a filled form's PDF that print, by the PDF's own numbers and in its order, of the `count` it has: every
 * page but those its entry never prints (printPages), and of those it prints only when completed, each group of which
 * Taxi places something on one page: an amount (a zero the form asks for included) or the box marking a negative one,
 * a name, a count or a tick.
 */
export function printedPages(filled: FilledForm, count: number): number[] {
  const all = Array.from({ length: count }, (_, index) => index + 1);
  const pages = filled.form.printPages;
  if (!pages) return all;
  const completed = new Set([...filled.amounts.flatMap((amount) => [amount.page, ...(amount.negative ? [amount.negative.page] : [])]), ...filled.marks.map((mark) => mark.page)]);
  const left = new Set(pages.never);
  for (const group of pages.ifCompleted) if (!group.some((page) => completed.has(page))) for (const page of group) left.add(page);
  return all.filter((page) => !left.has(page));
}

/** Where a text field writes: in a box of a width, or one character to a cell (no more than `cells` of them). */
function sizeOf(field: { width?: number; cell?: number; cells?: number }): { width?: number; cell?: number; cells?: number } {
  if (field.cell !== undefined) return { cell: field.cell, ...(field.cells === undefined ? {} : { cells: field.cells }) };
  return field.width === undefined ? {} : { width: field.width };
}

/** On the spouse's copy of a form, the spouse's fact where the form asks for the person's. */
const SPOUSE_FACT: Partial<Record<PersonalFact, PersonalFact>> = {
  name: "spouseName",
  firstName: "spouseFirstName",
  lastName: "spouseLastName",
  birthDate: "spouseBirthDate",
  lastNameLetters: "spouseLastNameLetters",
  givenNames: "spouseGivenNames",
  surname: "spouseSurname",
};

/** What a field of a table of dependants writes for one of them: text, a tick, a count or an amount, or nothing. */
type Written = { kind: "text"; text: string } | { kind: "count"; text: string } | { kind: "tick" } | { kind: "amount"; value: Dec } | null;

/**
 * A form's table of dependants: each dependant of the return the table takes, in its order, one per column, each field
 * worked out from their side; the "more" box is ticked when they don't all fit. Returns those left out when the form
 * has a "more" box or a statement for them, with what the statement gives for each. Its text and ticks are written as
 * the form's are (`letters`, `tick`).
 */
function fillDependants(
  table: DependantTable,
  evaluation: Evaluation,
  personId: string,
  amounts: PlacedAmount[],
  marks: PlacedMark[],
  write: {
    letters: (text: string) => string;
    tick: (key: string, at: { page: number; x: number; y: number; width?: number; height?: number }) => PlacedMark;
    dates: FormSpec["dates"];
  },
): LeftOut[] {
  if (table.when && evaluation.evaluate(personId, table.when).value !== true) return [];
  const taken = evaluation.dependantsOf(personId).filter((dependant) => evaluation.evaluate(dependant.id, table.which).value === true);
  type Taken = (typeof taken)[number];
  // The columns before `start` hold the return's own people (the form's own fields): the dependants fill the others.
  const startAt = table.start ? evaluation.evaluate(personId, table.start).value : null;
  const first = startAt instanceof Dec ? Math.max(1, Number(startAt.roundTo(0, "HALF_UP").toString())) : 1;
  const room = Math.max(0, table.columns - first + 1);
  // Sorted in place of the year's order, equal ones keeping it (Array.prototype.sort is stable): the youngest first, by
  // the latest birth date; or, only when they don't all fit, the highest amount first (one not worked out as 0).
  const amountOf = (formula: Formula, dependant: Taken) => {
    const { value } = evaluation.evaluate(dependant.id, formula);
    return value instanceof Dec ? value : Dec.ZERO;
  };
  const order = table.order;
  const listed =
    order?.kind === "youngest"
      ? [...taken].sort((one, two) => (one.birthDate === two.birthDate ? 0 : one.birthDate < two.birthDate ? 1 : -1))
      : order?.kind === "highest" && taken.length > room
        ? taken
            .map((dependant) => ({ dependant, amount: amountOf(order.formula, dependant) }))
            .sort((one, two) => two.amount.cmp(one.amount))
            .map(({ dependant }) => dependant)
        : taken;
  const writtenBy = (field: DependantField, dependant: Taken, statement = false): Written => {
    // A field's condition is about the return, not the dependant.
    if (field.when && evaluation.evaluate(personId, field.when.formula).value !== true) return null;
    if (field.kind === "text" || field.kind === "choice") {
      const { first, last } = splitName(dependant.name);
      // A date of birth in boxes as a person's (dateInBoxes); on a statement, with the form's dashes, or as stored.
      const [year, month, day] = dependant.birthDate.split("-");
      const birthDate =
        field.kind === "text" && field.cell !== undefined && !statement
          ? dateInBoxes(dependant.birthDate, { dates: write.dates }, field.cells)
          : write.dates === "MM-DD-YYYY"
            ? `${month}-${day}-${year}`
            : dependant.birthDate;
      const own = splitNameBeforeSuffix(dependant.name);
      const facts: Record<DependantFact, string> = {
        firstName: first,
        lastName: last,
        name: dependant.name.trim(),
        birthYear: dependant.birthDate.slice(0, 4),
        birthDate,
        givenNames: own.first,
        surname: own.last,
      };
      const answer = field.kind === "choice" ? dependant.answers?.[field.question] : undefined;
      const text = field.kind === "text" ? facts[field.fact] : typeof answer === "string" ? field.labels[answer] : undefined;
      return text ? { kind: "text", text } : null;
    }
    const { value, status } = evaluation.evaluate(dependant.id, field.formula);
    if (field.kind === "tick") return value === true && status === "complete" ? { kind: "tick" } : null;
    if (field.kind === "count") return value instanceof Dec && !value.isZero() ? { kind: "count", text: value.roundTo(0, "HALF_UP").toString() } : null;
    if (field.kind !== "amount" || !(value instanceof Dec)) return null;
    // Rounded first: one that rounds to nothing is left blank, like a zero, unless the form asks for the zero.
    const rounded = value.roundTo(2, "HALF_UP");
    return field.zero || !rounded.isZero() ? { kind: "amount", value: rounded } : null;
  };
  listed.slice(0, room).forEach((dependant, index) => {
    for (const field of table.fields) {
      if (field.column !== first + index) continue;
      const written = writtenBy(field, dependant);
      if (written === null) continue;
      const { key, page, x, y } = field;
      if (written.kind === "text") {
        const size = field.kind === "text" || field.kind === "choice" ? sizeOf(field) : {};
        marks.push({ kind: "text", key, page, x, y, text: write.letters(written.text), ...size });
      } else if (written.kind === "tick") {
        marks.push(write.tick(key, field));
      } else if (written.kind === "count") {
        marks.push({ kind: "count", key, page, x, y, text: written.text });
      } else {
        amounts.push({ key, page, x, y, value: written.value, ...(field.kind === "amount" && field.plain ? { plain: true as const } : {}) });
      }
    }
  });
  if (listed.length <= room || (!table.more && !table.statement)) return [];
  if (table.more) marks.push(write.tick("more", table.more));
  // Each one left out, with each column of the statement worked out as the table's first column would write it.
  return listed.slice(room).map((dependant) => ({
    name: dependant.name,
    details: (table.statement?.columns ?? []).map(({ heading, field: key }) => {
      const field = key === undefined ? undefined : table.fields.find((each) => each.column === 1 && each.key === key);
      if (!field) return { heading };
      const written = writtenBy(field, dependant, true);
      if (field.kind === "tick") return { heading, tick: written !== null };
      if (field.kind === "amount") return { heading, amount: written?.kind === "amount" ? written.value : null };
      return { heading, text: written?.kind === "text" || written?.kind === "count" ? written.text : "" };
    }),
  }));
}

/**
 * A form's table of slips: the return's slips of the table's type (the spouse's after the person's when `spouse` is yes),
 * one per column, each field a box of the slip (the first of its boxes that holds something), its issuer, or a tick,
 * and a field for some types only for slips of those. On a whole-dollar form (New York's, Georgia's), a box's amount is
 * written in whole dollars, as the form asks: under 50 cents dropped, 50 to 99 cents up to the next dollar (a slip's
 * amounts are never negative); in boxes measured one by one, one with more digits than its boxes is refused. Returns
 * the slips left out, as "<slip> from <issuer>".
 */
function fillSlips(
  rules: RuleSet,
  table: SlipTable,
  wholeDollars: boolean,
  evaluation: Evaluation,
  personId: string,
  amounts: PlacedAmount[],
  marks: PlacedMark[],
  write: {
    letters: (text: string) => string;
    tick: (key: string, at: { page: number; x: number; y: number; width?: number; height?: number }) => PlacedMark;
    refuse: (key: string, why: string) => never;
  },
): string[] {
  const { letters } = write;
  const spouse = table.spouse && evaluation.evaluate(personId, table.spouse).value === true ? evaluation.spouse(personId) : undefined;
  const people = [personId, ...(spouse ? [spouse] : [])];
  const held = (slip: { type: string; boxes: Record<string, string> }, condition: SlipCondition) =>
    (!condition.types || condition.types.includes(slip.type)) && condition.is.includes(slip.boxes[condition.box] ?? "") !== condition.not;
  const listed = people.flatMap((person) =>
    evaluation.input.slips.filter((slip) => slip.person === person && table.types.includes(slip.type) && (!table.which || table.which.some((condition) => held(slip, condition)))),
  );
  listed.slice(0, table.columns).forEach((slip, index) => {
    for (const field of table.fields) {
      if (field.column !== index + 1) continue;
      if (field.types && !field.types.includes(slip.type)) continue;
      if (field.if && !held(slip, field.if)) continue;
      const { key, page, x, y } = field;
      if (field.kind === "tick") {
        marks.push(write.tick(key, field));
        continue;
      }
      const words = field.write !== undefined && Dec.from(slip.boxes[field.with!] || "0").isZero() ? undefined : field.write;
      // The first of the field's boxes that holds something: a code, or an amount that isn't zero.
      const boxed = [field.box!, ...(field.orElse ?? [])]
        .map((box) => slip.boxes[box])
        .find((value) => value !== undefined && value !== "" && (field.kind === "text" || !Dec.from(value).isZero()));
      const written = field.issuer ? slip.issuer : field.write !== undefined ? words : boxed;
      if (written === undefined || written === "") continue;
      if (field.kind === "text") {
        marks.push({ kind: "text", key, page, x, y, text: letters(written), ...(field.width === undefined ? {} : { width: field.width }) });
        continue;
      }
      // Rounded first: one that rounds to nothing is left blank, like a zero.
      const amount = Dec.from(written).roundTo(wholeDollars ? 0 : 2, "HALF_UP");
      if (amount.isZero()) continue;
      const { digitCells } = field;
      if (digitCells && amount.abs().toString().length > digitCells.dollars.length) {
        write.refuse(key, `is ${amount.toString()}, with ${amount.abs().toString().length} digits of dollars, and the form has ${digitCells.dollars.length} boxes for them`);
      }
      amounts.push({ key, page, x, y, value: amount, ...(field.plain ? { plain: true as const } : {}), ...(digitCells ? { digitCells } : {}) });
    }
  });
  return listed.slice(table.columns).map((slip) => `${rules.slips.get(slip.type)?.name ?? slip.type} from ${slip.issuer}`);
}

/**
 * How an agency asks for the amounts on its forms: a negative one in brackets (the CRA's "if negative, show in
 * brackets", the IRS's, California's) or with a minus sign (Revenu Québec's, New York's), or unsigned with the form's
 * own box or oval beside its line marked (`marked`, a form's own setting: styleOf), and the thousands separated or not
 * (New York's "Do not write in dollar signs or commas").
 */
export interface AmountStyle {
  negative: "brackets" | "minus" | "marked";
  separators: boolean;
}

const BRACKETS: AmountStyle = { negative: "brackets", separators: true };
/** Revenu Québec's: a negative amount with a minus sign. */
export const REVENU_QUEBEC_STYLE: AmountStyle = { negative: "minus", separators: true };

/**
 * How an agency asks for amounts, by the host its forms are published on: New York with a minus sign and no commas
 * (IT-201-I: "place a minus sign immediately to the left of the loss amount. Do not use brackets or parentheses", "Do
 * not write in dollar signs or commas"), Revenu Québec with a minus sign, and the CRA, the IRS and California in
 * brackets.
 */
export function amountStyleOf(url: string): AmountStyle {
  switch (new URL(url).hostname) {
    case "www.tax.ny.gov":
      return { negative: "minus", separators: false };
    case "www.revenuquebec.ca":
      return REVENU_QUEBEC_STYLE;
    default:
      return { negative: "brackets", separators: true };
  }
}

/**
 * How a form's amounts are written, drawn or listed: its agency's host's style (amountStyleOf), but with the sign and
 * the separators its own entry sets (`sign`, `separators`: Wisconsin's Form 1, North Carolina's and Minnesota's forms,
 * a minus sign and no commas), and unsigned on a form whose own entry says so (`negative: marked`: Virginia's, Ohio's
 * and Pennsylvania's), its LOSS box or oval or its sign box beside the line marked instead. A form that sets none of
 * them keeps its host's style.
 */
export function styleOf(form: Pick<FormSpec, "url" | "negative" | "sign" | "separators">): AmountStyle {
  const host = amountStyleOf(form.url);
  const style: AmountStyle = { negative: form.sign ?? host.negative, separators: form.separators ?? host.separators };
  return form.negative === "marked" ? { ...style, negative: "marked" } : style;
}

/**
 * How a form's amounts are written somewhere that marks no box for a loss (the worksheet's statement of the dependants a
 * form has no room for): its own style (styleOf), with a negative amount signed as its agency's host signs it on a form
 * that writes its amounts unsigned.
 */
export function signedStyleOf(form: Pick<FormSpec, "url" | "negative" | "sign" | "separators">): AmountStyle {
  const style = styleOf(form);
  return style.negative === "marked" ? { ...style, negative: amountStyleOf(form.url).negative } : style;
}

/** A whole number's digits, with thousands separators when the style has them: a space on a French form. */
function grouped(digits: string, style: AmountStyle, language: FormLanguage): string {
  return style.separators ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, language === "fr" ? " " : ",") : digits;
}

/**
 * An amount as written in a form's box with a line between dollars and cents: the dollars and the cents, rounded to
 * the cent. A negative one opens its brackets before the dollars and closes them after the cents, or has a minus sign,
 * or neither when its form marks it beside the line (`marked`); one that rounds to zero has neither.
 */
export function formAmount(value: Dec, style: AmountStyle = BRACKETS, language: FormLanguage = "en"): { dollars: string; cents: string } {
  const rounded = value.roundTo(2, "HALF_UP");
  const [whole, fraction = ""] = rounded.abs().toString().split(".");
  const dollars = grouped(whole!, style, language);
  const cents = fraction.padEnd(2, "0");
  if (!rounded.isNegative() || style.negative === "marked") return { dollars, cents };
  return style.negative === "minus" ? { dollars: `-${dollars}`, cents } : { dollars: `(${dollars}`, cents: `${cents})` };
}

/**
 * A number written as one piece, as worked out: a whole amount on a form that prints its own cents, or a ratio with its
 * decimals (a French form's after a comma), and with at least `places` of them, zeros included (IT-270's line 5 asks
 * for four: 1.0000). A negative one is in brackets, both of them, or has a minus sign, or neither when its form marks it
 * beside the line (`marked`).
 */
export function formNumber(value: Dec, style: AmountStyle = BRACKETS, language: FormLanguage = "en", places = 0): string {
  const [whole, worked = ""] = value.abs().toString().split(".");
  const fraction = worked.padEnd(places, "0");
  const text = `${grouped(whole!, style, language)}${fraction === "" ? "" : `${language === "fr" ? "," : "."}${fraction}`}`;
  if (!value.isNegative() || style.negative === "marked") return text;
  return style.negative === "minus" ? `-${text}` : `(${text})`;
}

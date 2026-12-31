import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { FormSpec, RuleSet } from "../../src/app/shared/engine/rules.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { nySlipsReturn, nySlipsReturn2026 } from "../support/ny-slips.ts";
import { goldenCase, goldenCases, goldenFolders } from "../support/golden.ts";

// Every amount Taxi places on a whole-dollar form (`wholeDollars` in forms.yaml: California's and New York's, which
// print their own cents) is whole, unless its field declares `decimals` (a ratio, which the rules accept only with 3 to
// 6 decimals and in a box with no cents line, so never a dollar amount's 2). Nothing where amounts are placed makes them
// whole: a line's formula, or a table's field, rounds as the form's instructions say (`round(…, 0)`), and only a slip's
// boxes, copied as typed, are rounded where they are placed (fillSlips). An amount with cents is drawn with a point of
// its own before the form's printed ".00" (forms-pdf.ts), and a whole number (`count`, Form IT-213's amounts) is rounded
// where it is placed, so a total with cents would be printed as a plausible whole one. This checks both, on every golden
// case as it is, on the same cases with cents in every money answer and slip amount box, and on returns that fill each
// table to its last record. It can't catch a whole but wrong total: a line that totals other entries has a test of its
// own (Form IT-216's line 3a in us-forms.test.ts, Form IT-201's lines 72 to 74 in slip-table.test.ts).

/**
 * Amounts found with cents on a whole-dollar form, by form and key, with why and the task that decides them: each is for
 * Taxi Lead to triage, not fixed where it was found. One whose field comes to declare `decimals` is no longer one.
 */
const KNOWN: Record<string, string> = {
  // Found by this test when it was added (SUG-6455), for Taxi Lead to triage.
  "IT216 10":
    "the decimal from IT-216-I's Table for line 10 (.35 to .20), in a box with no point printed: placed as an amount rounded to the cent, which it already is, and written with its point (0.31); its field doesn't declare decimals",
  // Missouri's Form 5695 (SUG-12187, SUG-9745 §3.4): percentages before the form's own %, which the form doesn't say to
  // round (only line 12 is "round to full percent"), kept exact and listed to two decimals (52.25); a field's `decimals`
  // is for a ratio of 3 to 6 decimals, not a percentage.
  "MO5695 3": "Form 5695, line 3: the taxable part of the benefits, a percentage to two decimals (52.25 for 52.25%), listed, never drawn",
  "MO5695 line9Y": "Form 5695, line 9Y: your part of the premiums, a percentage to two decimals, listed, never drawn",
  "MO5695 line9S": "Form 5695, line 9S: your spouse's part of the premiums, a percentage to two decimals, listed, never drawn",
};

interface Case {
  name: string;
  rules: RuleSet;
  input: EngineInput;
}

const goldens: Case[] = goldenFolders().flatMap((folder) => {
  const [country, year] = folder.split("-") as [Country, string];
  const rules = rulesFor(country, Number(year))!;
  return goldenCases(folder).map(({ name, golden }) => ({ name: `${folder}/${name}.json`, rules, input: golden.input }));
});
const ruleSets = [...new Set(goldens.map((each) => each.rules))];

/** 1 to 99 cents, the same each time for a seed and a place, and different from place to place. */
function centsFor(seed: string, place: string): Dec {
  let hash = 0;
  for (const char of `${seed}:${place}`) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return Dec.from(`0.${String((hash % 99) + 1).padStart(2, "0")}`);
}

const isAmount = (value: unknown): value is string => typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim());

/**
 * The case again with cents added to every money answer (each adult's and each dependant's) and every slip box that
 * holds an amount (not a code, a count or a text such as a state): each its own cents, so amounts with cents don't add
 * up to whole ones by chance.
 */
function withCents({ name, rules, input }: Case, seed: string): Case {
  const copy = structuredClone(input);
  const addCents = (answers: Record<string, unknown> | undefined, owner: string) => {
    for (const [id, value] of Object.entries(answers ?? {})) {
      if (rules.questions.get(id)?.type === "money" && isAmount(value)) answers![id] = Dec.from(value).add(centsFor(seed, `${owner}.${id}`)).toString();
    }
  };
  for (const [person, answers] of Object.entries(copy.answers ?? {})) addCents(answers as Record<string, unknown>, person);
  for (const dependant of copy.family?.dependants ?? []) addCents(dependant.answers as Record<string, unknown> | undefined, dependant.id);
  for (const slip of copy.slips ?? []) {
    const type = rules.slips.get(slip.type);
    for (const [box, value] of Object.entries(slip.boxes)) {
      if (type && !(box in type.codes) && !type.counts.includes(box) && isAmount(value)) slip.boxes[box] = Dec.from(value).add(centsFor(seed, `${slip.id}.${box}`)).toString();
    }
  }
  return { name: `${name}, with cents (${seed})`, rules, input: copy };
}

/** ny-nyc-hoh-care with four children under 4 whose care was paid with cents: Form IT-216's line 3 has three rows. */
function itemisedCare(): Case {
  const { input } = goldenCase("us-2025/ny-nyc-hoh-care");
  const ava = input.family.dependants[0]!;
  // Six: line 3's five rows, and one more for the separate sheet.
  input.family.dependants = ["1500.50", "1000.49", "499.99", "250.25", "125.50", "60.49"].map((paid, index) => ({
    ...ava,
    id: `d${index + 1}`,
    name: ["Ava Ruiz", "Ben Ruiz", "Cal Ruiz", "Dee Ruiz", "Eve Ruiz", "Fin Ruiz"][index]!,
    birthDate: `2022-0${index + 2}-02`,
    answers: { ...ava.answers, careExpenses: paid },
  }));
  return { name: "Form IT-216 with six children's care paid with cents", rules: rulesFor("us", 2025)!, input };
}

/** mn-joint-children-k12-529 with five Minnesota W-2s: Schedule M1W's line 1 has five rows. */
function minnesotaW2s(): Case {
  const { input } = goldenCase("us-2026/mn-joint-children-k12-529");
  const w2 = input.slips.find((slip) => slip.type === "W2" && slip.person === "p1")!;
  input.slips.push(
    ...["Fabrikam", "Litware", "Tailspin"].map((issuer, index) => ({ ...w2, id: `p1-w2-${index + 1}`, issuer, boxes: { ...w2.boxes, "16": "2000.50", "17": "100.25" } })),
  );
  return { name: "Minnesota's Schedule M1W with five W-2s", rules: rulesFor("us", 2026)!, input };
}

/** mi-joint-children-mesp with seven Michigan W-2s: Schedule W's Table 1, every one of its seven records (SUG-9750). */
function michiganW2s(): Case {
  const { input } = goldenCase("us-2026/mi-joint-children-mesp");
  const w2 = input.slips.find((slip) => slip.type === "W2" && slip.person === "p1")!;
  input.slips.push(
    ...["Fabrikam", "Litware", "Tailspin", "Northwind", "Proseware"].map((issuer, index) => ({ ...w2, id: `p1-mi-w2-${index + 1}`, issuer, boxes: { ...w2.boxes, "1": "2000.50", "16": "2000.50", "17": "100.25" } })),
  );
  return { name: "Michigan's Schedule W with seven W-2s", rules: rulesFor("us", 2026)!, input };
}

/** az-joint-children-529 with fourteen children: Form 140's three dependents on page 1 and eleven on page 4 (lines 10c to 10p). */
function arizonaDependants(): Case {
  const { input } = goldenCase("us-2026/az-joint-children-529");
  const asha = input.family.dependants[0]!;
  input.family.dependants = Array.from({ length: 14 }, (_, index) => ({
    ...asha,
    id: `d${index + 1}`,
    name: `Child${index + 1} Patel`,
    birthDate: `${2008 + index}-03-03`,
    answers: { ...asha.answers, monthsWithYou: String(12 - (index % 6)) },
  }));
  return { name: "Arizona's Form 140 with fourteen dependents, every record", rules: rulesFor("us", 2026)!, input };
}

/**
 * us-2026/ny-student-tuition with four students of Dana's own, the tuition paid with cents, and none of Dana's: Form
 * IT-272's three rows of Part 1 (2026), from the first, and one more on its statement.
 */
function tuitionStudents(): Case {
  const { input } = goldenCase("us-2026/ny-student-tuition");
  const sam = input.family.dependants[0]!;
  input.answers.p1!.nyTuition = "0";
  input.family.dependants = ["8000.50", "6000.49", "12000", "4000.75"].map((paid, index) => ({
    ...sam,
    id: `d${index + 1}`,
    name: ["Sam Rowe", "Tia Rowe", "Uma Rowe", "Val Rowe"][index]!,
    birthDate: `200${4 + index}-09-09`,
    answers: { ...sam.answers, nyStudentTuition: paid },
  }));
  return { name: "Form IT-272 with four students' tuition paid with cents", rules: rulesFor("us", 2026)!, input };
}

type Path = "lines" | "counts" | "dependants" | "brackets" | "slips";

/** How a form places a number at a key: an ordinary row, a whole number, a table of dependants, of brackets or of slips. */
function pathsOf(form: FormSpec): Map<string, Path> {
  const paths = new Map<string, Path>();
  for (const field of form.fields) if (field.kind === "amount" || field.kind === "count") paths.set(field.key, field.kind === "amount" ? "lines" : "counts");
  for (const field of form.dependants?.fields ?? []) if (field.kind === "amount" || field.kind === "count") paths.set(field.key, "dependants");
  for (const field of form.slips?.fields ?? []) if (field.kind === "amount") paths.set(field.key, "slips");
  // A bracket table's rows are keyed by the bracket, counted across its printed parts.
  for (const table of form.tables) {
    let bracket = 0;
    for (const part of table.parts) {
      for (const _ of part.columns) {
        for (const row of part.rows) paths.set(`${row}@${bracket}`, "brackets");
        bracket += 1;
      }
    }
  }
  return paths;
}

/** A table's record (its column) that a place is in, "IT2 record 2" for "IT2 16a@2", and its box, "IT2 16a". */
const recordOf = (place: string) => `${place.split(" ")[0]} record ${place.split("@").at(-1)}`;
const boxOf = (place: string) => place.replace(/@\d+$/, "");

describe("amounts on a whole-dollar form", () => {
  // New York's IT-2 and IT-1099-R with every record filled; and again with New Jersey tax withheld on Sam's W-2 (IT-2's
  // box 17b), which the New York return doesn't work out (Form IT-112-R) but whose box is placed like any other.
  const otherState = nySlipsReturn();
  otherState.slips.find((slip) => slip.id === "w-sam")!.boxes[17] = "250.40";
  const targeted: Case[] = [
    { name: "New York's IT-2 and IT-1099-R, every record", rules: rulesFor("us", 2025)!, input: nySlipsReturn() },
    { name: "New York's IT-2 with another state's tax withheld", rules: rulesFor("us", 2025)!, input: otherState },
    { name: "New York's 2026 IT-2 and IT-1099-R, every record", rules: rulesFor("us", 2026)!, input: nySlipsReturn2026() },
    itemisedCare(),
    minnesotaW2s(),
    michiganW2s(),
    arizonaDependants(),
    tuitionStudents(),
  ];
  const cases = [...goldens, ...targeted, ...[...goldens, ...targeted].flatMap((each) => ["a", "b"].map((seed) => withCents(each, seed)))];
  const found = new Map<string, string>();
  /** The rule sets each place with cents was found in: a known exception is settled only where it was found. */
  const foundIn = new Map<string, Set<RuleSet>>();
  const reached = new Map<Path, Set<string>>();
  let checked = 0;
  const check = (place: string, path: Path, value: Dec, where: string, rules: RuleSet) => {
    reached.set(path, (reached.get(path) ?? new Set()).add(place));
    checked += 1;
    if (value.isInteger()) return;
    if (!found.has(place)) found.set(place, `${value.toString()} (${where})`);
    foundIn.set(place, (foundIn.get(place) ?? new Set()).add(rules));
  };
  for (const each of cases) {
    const evaluation = new Evaluation(each.rules, each.input);
    const joint = each.input.family?.maritalStatus === "married" && each.input.family.filingStatus === "joint";
    for (const { id: person } of evaluation.input.people) {
      const where = `${each.name}, ${person}`;
      for (const { form, amounts } of fillForms(each.rules, evaluation, person, personalFacts(evaluation.input, person, { joint }))) {
        if (!form.wholeDollars) continue;
        const paths = pathsOf(form);
        for (const amount of amounts) if (amount.decimals === undefined) check(`${form.id} ${amount.key}`, paths.get(amount.key)!, amount.value, where, each.rules);
        // A whole number is rounded where it is placed, so its value must be whole before that: each row's, and each
        // dependant's in the form's table.
        const side = form.side === "spouse" ? (evaluation.spouse(person) ?? person) : person;
        for (const field of form.fields) {
          if (field.kind !== "count" || (field.when && evaluation.evaluate(side, field.when.formula).value !== true)) continue;
          const { value } = evaluation.evaluate(side, field.formula);
          if (value instanceof Dec && (!value.isZero() || field.digits !== undefined)) check(`${form.id} ${field.key}`, "counts", value, where, each.rules);
        }
        const table = form.dependants;
        if (!table || (table.when && evaluation.evaluate(person, table.when).value !== true)) continue;
        const listed = evaluation.dependantsOf(person).filter((dependant) => evaluation.evaluate(dependant.id, table.which).value === true);
        for (const [index, dependant] of listed.slice(0, table.columns).entries()) {
          for (const field of table.fields) {
            if (field.kind !== "count" || field.column !== index + 1) continue;
            if (field.when && evaluation.evaluate(person, field.when.formula).value !== true) continue;
            const { value } = evaluation.evaluate(dependant.id, field.formula);
            if (value instanceof Dec && !value.isZero()) check(`${form.id} ${field.key}`, "dependants", value, where, each.rules);
          }
        }
      }
    }
  }

  it("are whole, but for the ones a field declares decimals for and the known exceptions", () => {
    expect(checked).toBeGreaterThan(1000);
    // A known exception whose field now declares its decimals, in the years it was found in, is settled: it isn't
    // expected any more. (2026's Form IT-216 declares its line 10's; 2025's doesn't.)
    const declared = (place: string) => {
      const [id, key] = place.split(" ");
      return [...(foundIn.get(place) ?? ruleSets)].some((rules) => rules.forms.get(id!)?.fields.some((field) => field.key === key && field.kind === "amount" && field.decimals !== undefined));
    };
    expect([...found.entries()].filter(([place]) => !(place in KNOWN)).map(([place, example]) => `${place}: ${example}`)).toEqual([]);
    expect([...found.keys()].sort()).toEqual(Object.keys(KNOWN).filter((place) => !declared(place)).sort());
  });

  it("are checked on every way a form places one: its lines and whole numbers, and its tables of dependants and slips to the last record", () => {
    // The ways the whole-dollar forms place numbers today. A form that gets a bracket table (only the CRA's have one,
    // which aren't in whole dollars) needs a return here that fills it.
    const wholeDollarForms = ruleSets.flatMap((rules) => [...rules.forms.values()].filter((form) => form.wholeDollars));
    const exists = new Map<Path, Set<string>>();
    for (const form of wholeDollarForms) for (const [key, path] of pathsOf(form)) exists.set(path, (exists.get(path) ?? new Set()).add(`${form.id} ${key}`));
    expect([...exists.keys()].sort()).toEqual(["counts", "dependants", "lines", "slips"]);
    // Every whole-dollar form is printed with a number on it at least once.
    const printedForms = new Set([...reached.values()].flatMap((places) => [...places].map((place) => place.split(" ")[0])));
    expect(wholeDollarForms.map((form) => form.id).filter((id) => !printedForms.has(id))).toEqual([]);
    // In a table of dependants or of slips, every record (the first and the ones after it) has a number in it, and
    // every number box is filled in some record: each is filled the same way in every record.
    for (const path of ["dependants", "slips"] as const) {
      for (const of of [recordOf, boxOf]) {
        const filled = new Set([...(reached.get(path) ?? [])].map(of));
        expect([...new Set([...exists.get(path)!].map(of))].filter((each) => !filled.has(each)), path).toEqual([]);
      }
    }
  });
});

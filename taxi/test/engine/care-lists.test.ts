import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// New York's Form IT-216 line 3 and federal Form 2441 line 2 list every qualifying person their count counts, in the
// order and format the forms ask (incident SUG-6903, fix SUG-8395):
// - IT-216-I, page 3, "Line 3": "Complete columns A through F for each qualifying person. List the qualifying persons
//   in order from youngest to oldest. Enter the required information for up to five qualifying persons in the spaces
//   provided on the form. If you have more than five, list the required information for all additional qualifying
//   persons in the same format on a separate sheet of paper. Write your name and SSN on all additional sheets"; column
//   C: "enter 0 for qualifying persons with no expenses"; column D: "Mark an X ... if the qualifying person had a
//   disability and was incapable of caring for themself" (no age condition).
// - 2441 instructions (2025), page 3, "Line 2": "Complete columns (a) through (d) for each qualifying person. If you
//   have more than three qualifying persons, check the box on line 2 and attach a statement ... Be sure to put your name
//   and SSN on the statement ... the three people with the highest qualifying expenses"; "-0- for the 11-year-old child"
//   who had none; "Don't list a person on line 2 unless they are listed as an eligible person".
// The amounts don't change: only who is listed, in what order, and the sheet or statement for the others.

const rules = rulesFor("us", 2025)!;
const GOLDEN = resolve(import.meta.dirname, "../golden/us-2025");
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(GOLDEN, `${name}.json`), "utf8")) as { input: EngineInput }).input;

function print(input: EngineInput): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  const self = input.people.find((person) => person.role === "self")!.id;
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  return fillForms(rules, evaluation, self, personalFacts(evaluation.input, self, { joint }));
}
const formOf = (filled: FilledForm[], id: string) => filled.find((each) => each.form.id === id);
/** What a form has at a place: an amount as text, a count's or a name's text, or "X" for a tick; undefined for blank. */
function at(form: FilledForm, key: string): string | undefined {
  const amount = form.amounts.find((each) => each.key === key);
  if (amount) return amount.value.toString();
  const mark = form.marks.find((each) => each.key === key);
  return mark ? (mark.kind === "tick" ? "X" : mark.text) : undefined;
}
/** Each row of a form's table: first name, amount and the disability tick, for as many rows as the form has. */
const rows = (form: FilledForm) =>
  Array.from({ length: form.form.dependants!.columns }, (_, index) => [`firstName@${index + 1}`, `expenses@${index + 1}`, `disabled@${index + 1}`].map((key) => at(form, key)));
/** Those left off a form's table, each with what its statement gives, as "heading: value" (amounts as text). */
const leftOf = (form: FilledForm) =>
  form.left.map(({ name, details }) => [
    name,
    ...details.map((detail) => `${detail.heading}: ${detail.tick !== undefined ? (detail.tick ? "X" : "") : detail.text !== undefined ? detail.text : detail.amount === undefined ? "?" : (detail.amount?.toString() ?? "")}`),
  ]);

const CHILD = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, cantCareForSelf: false, releasedToOther: false };
/**
 * ny-nyc-hoh-care (Kim Ruiz, New York City, head of household) with these children in this order, and their care; with
 * $80,000 of wages, so that there is federal tax for the credit and Form 2441 is printed too.
 */
function withChildren(children: { name: string; birthDate: string; care: string; disabled?: boolean }[]): EngineInput {
  const input = golden("ny-nyc-hoh-care");
  const w2 = input.slips.find((slip) => slip.type === "W2")!;
  for (const box of ["1", "5", "16", "18"]) w2.boxes[box] = "80000";
  input.family.dependants = children.map(({ name, birthDate, care, disabled }, index) => ({
    id: `d${index + 1}`,
    name,
    birthDate,
    answers: { ...CHILD, careExpenses: care, ...(disabled ? { cantCareForSelf: true } : {}) },
  }));
  return input;
}
/** Six children with care, entered out of age order: Bo and Di born the same day; Ada, Bo and Di with equal care. */
const SIX = [
  { name: "Ada Ruiz", birthDate: "2016-01-10", care: "2500" },
  { name: "Bo Ruiz", birthDate: "2021-03-03", care: "2500" },
  { name: "Cy Ruiz", birthDate: "2014-07-07", care: "0" },
  { name: "Di Ruiz", birthDate: "2021-03-03", care: "2500" },
  { name: "Ed Ruiz", birthDate: "2023-09-09", care: "4000" },
  { name: "Fay Ruiz", birthDate: "2018-11-11", care: "0", disabled: true },
];

describe("who Form 2441 line 2 and IT-216 line 3 list, and how (SUG-8395)", () => {
  it("lists a qualifying person with no care paid, with IT-216's 0 and Form 2441's zero, and counts both", () => {
    // Ava, 2, with $3,000 of care; Ben, 1, with none. IT-216 youngest first; Form 2441 in the year's order.
    const filled = print(withChildren([{ name: "Ava Ruiz", birthDate: "2023-02-02", care: "3000" }, { name: "Ben Ruiz", birthDate: "2024-06-06", care: "0" }]));
    const it216 = formOf(filled, "IT216")!;
    const f2441 = formOf(filled, "F2441")!;
    expect(rows(it216)).toEqual([["Ben", "0", undefined], ["Ava", "3000", undefined], ...Array(3).fill([undefined, undefined, undefined])]);
    expect(rows(f2441)).toEqual([["Ava", "3000", undefined], ["Ben", "0", undefined], [undefined, undefined, undefined]]);
    expect([at(it216, "3"), at(it216, "3a")]).toEqual(["2", "3000"]);
    expect([it216.left, f2441.left, at(f2441, "more")]).toEqual([[], [], undefined]);
  });

  it("prints IT-216's column C as 0 where Form 2441's column (d) is above 0: care the account paid in full", () => {
    // SUG-6953's case 3: Ida's and Jon's care, $4,000 each, all paid by the account; $2,000 of each in column (d).
    const filled = print(golden("ny-joint-care-taxable-benefits"));
    expect(rows(formOf(filled, "IT216")!).slice(0, 3)).toEqual([["Ida", "0", undefined], ["Jon", "0", undefined], ["Kit", "2000", undefined]]);
    expect(rows(formOf(filled, "F2441")!)).toEqual([["Ida", "2000", undefined], ["Jon", "2000", undefined], ["Kit", "3000", undefined]]);
  });

  it("puts six persons in the forms' orders: IT-216's five youngest and a sheet, Form 2441's three highest and a statement", () => {
    const filled = print(withChildren(SIX));
    const it216 = formOf(filled, "IT216")!;
    // Youngest first, by the latest birth date; Bo and Di, born the same day, in the year's order. Fay can't care for
    // herself: column D. Cy, the oldest, is left for the sheet, with each column of line 3 (E and F for the person).
    expect(rows(it216)).toEqual([
      ["Ed", "4000", undefined],
      ["Bo", "2500", undefined],
      ["Di", "2500", undefined],
      ["Fay", "0", "X"],
      ["Ada", "2500", undefined],
    ]);
    expect(leftOf(it216)).toEqual([
      ["Cy Ruiz", "A, first name: Cy", "B, last name: Ruiz", "C, qualified expenses paid: 0", "D, person with disability: ", "E, social security number: ?", "F, date of birth: ?"],
    ]);
    // Line 3 counts all six and 3a totals them, the sheet's too.
    expect([at(it216, "3"), at(it216, "3a")]).toEqual(["6", "11500"]);
    expect(it216.form.dependants!.statement!.note).toMatch(/Write your name and social security number on the sheet and submit it with Form IT-216/);
    const f2441 = formOf(filled, "F2441")!;
    // The three highest of column (d): Ed, then Ada and Bo, the first two of the three equal amounts in the year's
    // order; the box ticked. The others on the statement with columns (a), (c) and (d), Di first and the zeros last.
    expect(rows(f2441)).toEqual([["Ed", "4000", undefined], ["Ada", "2500", undefined], ["Bo", "2500", undefined]]);
    expect(at(f2441, "more")).toBe("X");
    expect(leftOf(f2441)).toEqual([
      ["Di Ruiz", "(a) first name: Di", "(a) last name: Ruiz", "(b) social security number: ?", "(c) over age 12 and disabled: ", "(d) qualified expenses: 2500"],
      ["Cy Ruiz", "(a) first name: Cy", "(a) last name: Ruiz", "(b) social security number: ?", "(c) over age 12 and disabled: ", "(d) qualified expenses: 0"],
      ["Fay Ruiz", "(a) first name: Fay", "(a) last name: Ruiz", "(b) social security number: ?", "(c) over age 12 and disabled: ", "(d) qualified expenses: 0"],
    ]);
    expect(f2441.form.dependants!.statement!.note).toMatch(/put your name and social security number on it/);
  });

  it("ticks IT-216's column D for a person who can't care for themselves at any age, from complete answers only", () => {
    const filled = (birthDate: string, change: (input: EngineInput) => void = () => {}) => {
      // SUG-6953's case 6: Remy can't care for himself, $4,000 of care, his parent not claimable.
      const input = golden("ny-disabled-child-counted-once");
      input.family.dependants[0]!.birthDate = birthDate;
      change(input);
      const forms = print(input);
      return [rows(formOf(forms, "IT216")!)[0], rows(formOf(forms, "F2441")!)[0]];
    };
    // 10, 13 and 16 on December 31: column D every time; Form 2441's column (c) only at 14 or more.
    expect(filled("2015-05-05")).toEqual([["Remy", "4000", "X"], ["Remy", "4000", undefined]]);
    expect(filled("2012-05-05")).toEqual([["Remy", "4000", "X"], ["Remy", "4000", undefined]]);
    expect(filled("2009-05-05")).toEqual([["Remy", "4000", "X"], ["Remy", "4000", "X"]]);
    // Whether he can care for himself unanswered: a child of 10 is listed as a qualifying child, with no mark.
    const unanswered = (input: EngineInput) => delete input.family.dependants[0]!.answers!.cantCareForSelf;
    expect(filled("2015-05-05", unanswered)).toEqual([["Remy", "4000", undefined], ["Remy", "4000", undefined]]);
    // A usual answer standing in for one of his: listed, as the count counts him, but no mark.
    const estimated = (input: EngineInput) => delete input.family.dependants[0]!.answers!.paidOwnSupport;
    expect(filled("2009-05-05", estimated)).toEqual([["Remy", "4000", undefined], ["Remy", "4000", undefined]]);
  });

  it("lists no one when you paid for no care, even with care answers kept from before", () => {
    // SUG-6953's case 3 with box 10 benefits: Form 2441 still prints Part III, but line 2 has no rows.
    const input = golden("ny-joint-care-taxable-benefits");
    input.answers.p1!.paidForCare = false;
    const filled = print(input);
    const f2441 = formOf(filled, "F2441")!;
    expect(rows(f2441)).toEqual(Array(3).fill([undefined, undefined, undefined]));
    expect([f2441.left, at(f2441, "more")]).toEqual([[], undefined]);
    expect(formOf(filled, "IT216")).toBeUndefined();
  });

  it("doesn't list a claimable filer's child who can care for themselves, beside a disabled parent with care", () => {
    // A filer who can be claimed by someone else, with a parent who can't care for themselves and Lou, 6, who can, with
    // a care answer kept from before (#72's e2e E13): line 2 counts the parent alone, and both forms list only them. Her
    // social security number is asked too, as every qualifying person's (incident SUG-8918, C1).
    const input = golden("ny-claimable-disabled-child");
    input.family.dependants[0] = {
      id: "d1",
      name: "June Moreau",
      birthDate: "1950-08-08",
      answers: { relationship: "parent", monthsWithYou: "12", grossIncome: "3000", supportedByYou: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, cantCareForSelf: true, careExpenses: "4000", hasSSN: true },
    };
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "F2441.2").value?.toString()).toBe("1");
    const filled = print(input);
    expect(rows(formOf(filled, "F2441")!)).toEqual([["June", "4000", "X"], [undefined, undefined, undefined], [undefined, undefined, undefined]]);
    expect(rows(formOf(filled, "IT216")!)).toEqual([["June", "4000", "X"], ...Array(4).fill([undefined, undefined, undefined])]);
  });

  it("lists a claimable filer's disabled child (case 4), and a disabled child once (case 6)", () => {
    // Case 4: Remy, 10, can't care for himself; Lou, 6, can, and isn't counted.
    const claimable = print(golden("ny-claimable-disabled-child"));
    expect(rows(formOf(claimable, "IT216")!)).toEqual([["Remy", "4000", "X"], ...Array(4).fill([undefined, undefined, undefined])]);
    expect(rows(formOf(claimable, "F2441")!)).toEqual([["Remy", "4000", undefined], [undefined, undefined, undefined], [undefined, undefined, undefined]]);
    // Case 6: a filer who isn't claimable; Remy, 10, is listed once, and counted once.
    const once = print(golden("ny-disabled-child-counted-once"));
    expect(rows(formOf(once, "IT216")!)).toEqual([["Remy", "4000", "X"], ...Array(4).fill([undefined, undefined, undefined])]);
    expect(rows(formOf(once, "F2441")!)).toEqual([["Remy", "4000", undefined], [undefined, undefined, undefined], [undefined, undefined, undefined]]);
    expect(at(formOf(once, "IT216")!, "3")).toBe("1");
  });

  it("lists every qualifying person on a joint return, and still refuses care for a spouse", () => {
    // Case 3's couple with a fourth child, Lia, 1, with no care: four on IT-216, youngest first; three on Form 2441 by
    // column (d), Lia on the statement.
    const input = golden("ny-joint-care-taxable-benefits");
    input.family.dependants.push({ id: "d4", name: "Lia Brandt", birthDate: "2024-04-04", answers: { ...CHILD, careExpenses: "0" } });
    const filled = print(input);
    const it216 = formOf(filled, "IT216")!;
    expect(rows(it216).slice(0, 4)).toEqual([["Lia", "0", undefined], ["Ida", "0", undefined], ["Jon", "0", undefined], ["Kit", "2000", undefined]]);
    expect([at(it216, "3"), it216.left]).toEqual(["4", []]);
    const f2441 = formOf(filled, "F2441")!;
    expect(rows(f2441)).toEqual([["Kit", "3000", undefined], ["Ida", "2000", undefined], ["Jon", "2000", undefined]]);
    expect([at(f2441, "more"), f2441.left.map(({ name }) => name)]).toEqual(["X", ["Lia Brandt"]]);
    // Care for a spouse who couldn't care for themselves stays refused.
    input.answers.p1!.spouseNeedsCare = true;
    expect(new Evaluation(rules, input).result().people[0]!.unhandled).toEqual([expect.stringMatching(/^Care for your spouse, who couldn't care for themselves, isn't worked out/)]);
  });

  it("ticks column D and column (c) for a person on the sheet or statement as on the form, from complete answers only", () => {
    // A seventh child, Gus, 13, who can't care for himself, with $1,000.50 of care: the oldest, on IT-216's sheet beside
    // Cy, his amount in whole dollars and column D marked; on Form 2441's statement, column (c) unticked at 13.
    const gus = { name: "Gus Ruiz", birthDate: "2012-02-02", care: "1000.50", disabled: true };
    const filled = print(withChildren([...SIX, gus]));
    expect(leftOf(formOf(filled, "IT216")!).map((row) => row.slice(0, 5))).toEqual([
      ["Cy Ruiz", "A, first name: Cy", "B, last name: Ruiz", "C, qualified expenses paid: 0", "D, person with disability: "],
      ["Gus Ruiz", "A, first name: Gus", "B, last name: Ruiz", "C, qualified expenses paid: 1001", "D, person with disability: X"],
    ]);
    expect(leftOf(formOf(filled, "F2441")!).map((row) => [row[0], row[4], row[5]])).toEqual([
      ["Di Ruiz", "(c) over age 12 and disabled: ", "(d) qualified expenses: 2500"],
      ["Gus Ruiz", "(c) over age 12 and disabled: ", "(d) qualified expenses: 1000.5"],
      ["Cy Ruiz", "(c) over age 12 and disabled: ", "(d) qualified expenses: 0"],
      ["Fay Ruiz", "(c) over age 12 and disabled: ", "(d) qualified expenses: 0"],
    ]);
    // At 15, column (c) too; with a usual answer standing in for one of his (paidOwnSupport), neither box.
    const older = withChildren([...SIX, { ...gus, birthDate: "2010-02-02" }]);
    const mark = (input: EngineInput) => {
      const forms = print(input);
      return [leftOf(formOf(forms, "IT216")!)[1]![4], leftOf(formOf(forms, "F2441")!)[1]![4]];
    };
    expect(mark(older)).toEqual(["D, person with disability: X", "(c) over age 12 and disabled: X"]);
    delete older.family.dependants[6]!.answers!.paidOwnSupport;
    expect(mark(older)).toEqual(["D, person with disability: ", "(c) over age 12 and disabled: "]);
  });

  it("works out the same lines whatever order the persons are entered in: the lists' order changes no amount", () => {
    const lines = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return Object.fromEntries(evaluation.result().people[0]!.lines.map((line) => [line.id, line.value]));
    };
    expect(lines(withChildren([...SIX].reverse()))).toEqual(lines(withChildren(SIX)));
  });
});

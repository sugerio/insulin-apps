import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase, goldenNames } from "../support/golden.ts";

// The IRS forms a US return is printed on (rules/us/2025/forms.yaml): which forms each golden case's return gets, every
// row that holds one of the case's expected lines, the rows the forms work out themselves, the names and ticks, and the
// tables of dependants.

const rules = rulesFor("us", 2025)!;
/**
 * The note on every US return of the credits it doesn't take (forms.yaml notes.CREDITS, SUG-8975), and on every one with a
 * W-2 of educator expenses (notes.EDUCATOR, SUG-7739), left out where a test lists a return's own notes.
 */
const notOnEveryReturn = (note: string) =>
  !note.startsWith("This return doesn't claim these credits, which this app doesn't work out yet:") && !note.startsWith("Taxi doesn't take the deduction for educator expenses");

interface Golden {
  input: EngineInput & { people: { id: string; role: string }[] };
  expected: Record<string, Record<string, string>>;
}
const golden = (name: string): Golden => goldenCase(`us-2025/${name}`) as Golden;

/** The case's return (the person preparing's), printed. */
function print(input: Golden["input"]): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  const self = input.people.find((person) => person.role === "self")!.id;
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  return fillForms(rules, evaluation, self, personalFacts(evaluation.input, self, { joint }));
}
const formOf = (filled: FilledForm[], id: string) => filled.find((each) => each.form.id === id)!;
/** What a form has at a place: an amount as text, a count's or a name's text, or "X" for a tick; undefined for blank. */
function at(form: FilledForm, key: string): string | undefined {
  const amount = form.amounts.find((each) => each.key === key);
  if (amount) return amount.value.toString();
  const mark = form.marks.find((each) => each.key === key);
  return mark ? (mark.kind === "tick" ? "X" : mark.text) : undefined;
}

describe("2025 US forms", () => {
  // Each case's forms, in the order the IRS asks them attached. A schedule is printed only when it has something.
  for (const [name, forms] of [
    ["actc-part-ii-b", "F1040,S8812"],
    ["care-benefits-and-credit", "F1040,S3,F2441,S8812"],
    ["care-benefits-taxable", "F1040,F2441,SEIC,S8812"],
    ["care-joint-two-children", "F1040,S3,F2441,S8812"],
    ["care-one-child", "F1040,S3,F2441,SEIC,S8812"],
    ["care-parent-who-cant-care", "F1040,S3,F2441"],
    ["care-separate-living-apart", "F1040,S3,F2441,SEIC,S8812"],
    ["care-student-spouse", "F1040,S3,F2441,SEIC,S8812"],
    ["children-without-the-ctc", "F1040,S8812"],
    ["dependent-student", "F1040"],
    ["eic-joint-agi-above-earned", "F1040,SEIC,S8812"],
    ["eic-no-child-phase-out", "F1040"],
    ["eic-no-child", "F1040"],
    ["eic-one-child-phase-in", "F1040,SEIC,S8812"],
    ["eic-separate-living-apart", "F1040,SEIC,S8812"],
    ["eic-two-children-phase-out", "F1040,SEIC,S8812"],
    ["filer-without-ssn", "F1040,S8812"],
    ["hoh-two-children", "F1040,S8812"],
    ["joint-high-earners", "F1040,S2,S3,F8959,F8960"],
    ["joint-phase-out", "F1040,S2,S8812,F8959"],
    ["joint-same-couple", "F1040"],
    ["joint-seniors", "F1040,S1A"],
    ["joint-two-children-and-a-teen", "F1040,S8812"],
    ["married-filing-separately", "F1040,S2,F8959"],
    ["parent-as-dependent", "F1040,S8812"],
    ["hoh-parent-elsewhere", "F1040,S8812"],
    ["noncustodial-child-form-8332", "F1040,S8812"],
    ["custodial-parent-released", "F1040,SEIC"],
    ["qualifying-surviving-spouse", "F1040,S8812"],
    ["relative-over-the-income-limit", "F1040"],
    ["senior-blind", "F1040,S1A"],
    ["senior-phase-out", "F1040,S1A"],
    ["single-high-earner", "F1040,S2,S3,F8959,F8960"],
    ["single-wages-interest", "F1040"],
    ["tips-server", "F1040,S1A"],
    ["tips-without-ssn", "F1040"],
    ["tips-overtime-joint-phase-out", "F1040,S1A,S2,F8959"],
    ["overtime-and-car-loan-separate", "F1040,S1A"],
    ["car-loan-single", "F1040,S1A"],
    ["freelancer-single", "F1040,S1,S2,SC,SE,F8995"],
    ["side-business-ss-cap", "F1040,S1,S2,SC,SE,F8995,F8959"],
    ["self-employed-parent-eic", "F1040,S1,S2,SC,SE,SEIC,S8812"],
    ["joint-both-self-employed", "F1040,S1,S2,SC,SCS,SE,SES,F8995"],
    ["small-profit-no-se-tax", "F1040,S1,SC,F8995"],
    ["education-aotc-child", "F1040,S3,S8812,F8863"],
    ["education-joint-phase-out", "F1040,S1,S3,S8812,F8863"],
    ["education-llc-tax-limit", "F1040,S3,F2441,SEIC,S8812,F8863"],
    ["student-loan-phase-out", "F1040,S1"],
    ["education-young-no-refund", "F1040,S3,F8863"],
    // The education credits' numbers (SUG-8920): kept with an ITIN applied for, the lifetime learning credit kept without the filer's.
    ["education-aotc-filer-itin-applying", "F1040,S3,F8863"],
    ["education-aotc-student-itin-applying", "F1040,S3,S8812,F8863"],
    ["education-joint-aotc-spouse-itin-applying", "F1040,S3,S8812,F8863"],
    ["education-llc-filer-no-tin-dependant", "F1040,S3,F8863"],
    ["education-llc-dependant-itin-applying-hoh", "F1040,S3,F8863"],
    ["education-unclaimable-filer-child-aotc", "F1040,SEIC,S8812,F8863"],
    ["dividends-qualified-single", "F1040,S3,F8995"],
    ["capital-gains-broker-joint", "F1040,SD"],
    ["capital-loss-separate", "F1040,SD"],
    ["high-income-gains-niit", "F1040,S2,SD,F8959,F8960"],
    ["retirees-joint", "F1040,S1A"],
    ["early-distribution", "F1040,S2"],
    ["benefits-separate-together", "F1040"],
    ["ira-hsa-single", "F1040,S1,F8889"],
    ["ira-spouse-covered-joint", "F1040,S1,F8889"],
    // Form 8889 for an HSA with money only from payroll (box 12 of the W-2, code W) or only taken out: nothing on Schedule 1.
    ["hsa-payroll-only-single", "F1040,F8889"],
    ["hsa-distribution-only-single", "F1040,F8889"],
    ["hsa-single-catch-up-line-3", "F1040,S1,F8889"],
    ["itemized-joint", "F1040,SA"],
    ["itemized-separate-salt", "F1040,S2,SA,F8959"],
    ["itemized-1099r-state-tax", "F1040,SA"],
    ["amt-private-activity-bonds", "F1040,S2,S3,F6251,F8959,F8960"],
    ["eic-dividends-over-limit", "F1040,S8812"],
    ["dividends-mostly-single", "F1040,S1A"],
    // California: Form 540 after the federal forms, with Schedule CA when it adjusts or itemizes, Schedule P for the AMT,
    // and the credit forms.
    ["ca-amt-property-tax", "F1040,S2,SA,F8959,F540,SCA540,SP540"],
    ["ca-blind-senior", "F1040,S1A,F540"],
    ["ca-dependent-student", "F1040,F540"],
    ["ca-early-distribution-owes", "F1040,S2,F540"],
    ["ca-foster-youth", "F1040,F540,F3514"],
    ["ca-foster-youth-joint-both-27425", "F1040,F540,F3514"],
    ["ca-foster-youth-joint-both-27440", "F1040,F540,F3514"],
    ["ca-foster-youth-joint-both-30000", "F1040,F540,F3514"],
    ["ca-foster-youth-joint-both-31250", "F1040,F540,F3514"],
    ["ca-foster-youth-joint-both-32668", "F1040,F540,F3514"],
    ["ca-foster-youth-joint-both-32900", "F1040,F8959,F540,F3514"],
    ["ca-foster-youth-joint-one-27440", "F1040,F540,F3514"],
    ["ca-high-income-itemized", "F1040,S2,SA,F8959,F540,SCA540"],
    ["ca-hoh-care", "F1040,S3,F2441,S8812,F540,F3506"],
    ["ca-hsa-wages", "F1040,S1,F8889,F540,SCA540"],
    ["ca-hsa-payroll-only", "F1040,F8889,F540,SCA540"],
    ["ca-joint-young-children", "F1040,SEIC,S8812,F540,F3514"],
    ["ca-retirees-joint", "F1040,S1A,F540,SCA540"],
    ["ca-self-employed-parent", "F1040,S1,S2,SC,SE,SEIC,S8812,F540,F3514"],
    ["ca-single-renter", "F1040,F540,SCA540"],
    ["abroad-canada-hoh-nra-spouse", "F1040,S3,F1116P,F1116G,S8812"],
    ["abroad-ftc-wages-interest-single", "F1040,S1,S3,F1116P,F1116G"],
    ["abroad-commuter-new-york-w2", "F1040"],
    ["abroad-feie-hoh", "F1040,S1,S3,F1116P,F1116G,F2555,S8812"],
  ] as const) {
    it(`${name}: its forms hold the case's expected lines`, () => {
      const example = golden(name);
      const evaluation = new Evaluation(rules, example.input);
      const self = example.input.people.find((person) => person.role === "self")!.id;
      const expected = example.expected[self]!;
      const filled = print(example.input);
      expect(filled.map((each) => each.form.id).join(","), name).toBe(forms);
      let checked = 0;
      for (const { form, amounts, marks } of filled) {
        // The spouse's copy of a schedule holds the spouse's lines: checked on its own below.
        if (form.side === "spouse") continue;
        for (const field of form.fields) {
          // A row that holds a line as it is: blank when the line is zero (unless the form asks for 0.00) or the row's
          // condition is no, else that amount.
          if (field.kind !== "amount") continue;
          // A decimal written either side of the form's printed point (FTB 3514's line 38): the line's whole part in this
          // row, its two digits after the point in the row after it.
          const whole = /^floor\(line\.([A-Z0-9]+\.[A-Za-z0-9_]+), 1\)$/.exec(field.text)?.[1];
          const line = whole ?? /^line\.([A-Z0-9]+\.[A-Za-z0-9_]+)$/.exec(field.text)?.[1];
          if (!line || !(line in expected)) continue;
          const shown = !field.when || evaluation.evaluate(self, field.when.formula).value === true;
          const exact = Dec.from(expected[line]!);
          const value = whole ? exact.floorToUnit(1) : exact.roundTo(field.decimals ?? 2, "HALF_UP");
          const written = amounts.find((amount) => amount.key === field.key)?.value.toString();
          expect(written ?? "0", `${form.id} row ${field.key} (${line})`).toBe(shown && (!value.isZero() || field.zero) ? value.toString() : "0");
          if (!shown || (value.isZero() && !field.zero)) expect(written, `${form.id} row ${field.key} is blank`).toBeUndefined();
          if (whole) {
            const digits = marks.find((mark) => mark.key === `${field.key}digits`);
            const after = exact.sub(value).mul(100).roundTo(0, "HALF_UP").toString().padStart(2, "0");
            expect(digits?.kind === "tick" ? "X" : digits?.text, `${form.id} row ${field.key}digits (${line})`).toBe(shown ? after : undefined);
          }
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(15);
    });
  }

  it("fills Form 1116 for each category: the box, Canada, Part I's columns, the ratios to four places and Part IV on the general form", () => {
    const filled = print(golden("abroad-ftc-wages-interest-single").input);
    const passive = formOf(filled, "F1116P");
    const general = formOf(filled, "F1116G");
    expect(["passive", "general", "residentOf", "countryA", "countryB", "incomeKind", "accrued", "dateA"].map((key) => at(passive, key))).toEqual([
      "X", undefined, "Canada", "Canada", undefined, "Interest and dividends", "X", "12/31/2025",
    ]);
    expect(["1aA", "3aA", "3bA", "3cA", "3dA", "3eA", "3fA", "3gA", "6A", "6", "7", "otherTaxA", "8", "9", "14", "18", "19", "20", "21", "24"].map((key) => at(passive, key))).toEqual([
      "2000", "15750", "2000", "17750", "2000", "62000", "0.0323", "573.33", "573.33", "573.33", "1426.67", "300", "300", "300", "300", "44250", "0.0322", "5075", "163.42", "163.42",
    ]);
    // Part IV is on the general category's form.
    expect(["27", "32", "35"].map((key) => at(passive, key))).toEqual([undefined, undefined, undefined]);
    expect(["general", "countryA", "incomeKind", "1aA", "3fA", "7", "19", "21", "24", "27", "28", "32", "33", "35"].map((key) => at(general, key))).toEqual([
      "X", "Canada", "Wages", "60000", "0.9677", "42823.32", "0.9678", "4911.59", "4911.59", "163.42", "4911.59", "5075.01", "5075", "5075",
    ]);
  });

  it("fills Form 2555's exclusion for all of 2025, Schedule 1's line 8d in its brackets, and Form 1116's line 12", () => {
    const filled = print(golden("abroad-feie-hoh").input);
    const f2555 = formOf(filled, "F2555");
    expect(["names", "19", "24", "27", "housingNo", "37", "38", "39", "39d", "40", "42", "43", "45"].map((key) => at(f2555, key))).toEqual([
      "Morgan Hale", "150000", "150000", "150000", "X", "130000", "365", "1", "000", "130000", "130000", "130000", "130000",
    ]);
    expect(["8d", "9", "10"].map((key) => at(formOf(filled, "S1"), key))).toEqual(["130000", "-130000", "-130000"]);
    expect(["1aA", "12", "14", "7", "17"].map((key) => at(formOf(filled, "F1116G"), key))).toEqual(["20000", "34666.67", "5333.33", "-846.7", "-846.7"]);
    expect(["16", "17", "19"].map((key) => at(formOf(filled, "F1116P"), key))).toEqual(["-846.7", "16375", "1"]);
  });

  it("prints the spouse's own Form 2555 on a joint return, with their name", () => {
    const input = goldenCase("us-2025/abroad-feie-hoh").input as EngineInput;
    input.people = [
      { ...input.people[0]!, id: "p1", name: "Jordan Lee" },
      { id: "p2", name: "Sam Lee", role: "spouse", birthDate: "1987-07-07", province: "ABROAD", residentAllYear: true },
    ];
    input.family = { maritalStatus: "married", filingStatus: "joint", dependants: [] };
    input.answers = {
      p1: { ...input.answers.p1, claimForeignExclusion: false, canadianWages: "50000", canadianWagesTax: "10000", canadianInterest: "0", canadianInvestmentTax: "0" },
      p2: { ...input.answers.p1, paidHalfOfHome: false },
    };
    const filled = print(input);
    expect(filled.map((each) => each.form.id)).toContain("F2555S");
    expect(filled.map((each) => each.form.id)).not.toContain("F2555");
    const spouse = formOf(filled, "F2555S");
    expect(["names", "19", "42", "45"].map((key) => at(spouse, key))).toEqual(["Sam Lee", "150000", "130000", "130000"]);
  });

  it("puts high-taxed passive income in column B (HTKO) of both forms, and its tax on line 13", () => {
    const filled = print(golden("abroad-canada-hoh-nra-spouse").input);
    const passive = formOf(filled, "F1116P");
    const general = formOf(filled, "F1116G");
    expect(["countryB", "1aA", "1aB", "1a", "6A", "6B", "6", "7", "9", "13", "14"].map((key) => at(passive, key))).toEqual([
      "HTKO", "700", "-700", "0", "538.65", "-538.65", "0", "0", "100", "-100", "0",
    ]);
    expect(["countryB", "1aA", "1aB", "1a", "6", "7", "9", "13", "14", "24", "35"].map((key) => at(general, key))).toEqual([
      "HTKO", "30000", "700", "30700", "23625", "7075", "3500", "100", "3600", "668", "668",
    ]);
  });

  it("fills Form 540's names, filing status, exemption boxes, dependents and ticks, in whole dollars", () => {
    const f540 = formOf(print(golden("ca-joint-young-children").input), "F540");
    expect(f540.form.wholeDollars).toBe(true);
    expect(["firstName", "lastName", "spouseFirstName", "joint", "single", "7box", "10box", "names2"].map((key) => at(f540, key))).toEqual([
      "Ana", "Ruiz", "Ben", "X", undefined, "2", "2", "Ana Ruiz and Ben Ruiz",
    ]);
    expect(["firstName@1", "relationship@1", "firstName@2"].map((key) => at(f540, key))).toEqual(["Mia", "Child", "Leo"]);
    // No use tax: 0 is written, with its box; full-year coverage is ticked.
    expect(["91", "noUseTax", "coverage"].map((key) => at(f540, key))).toEqual(["0", "X", "X"]);
    const owes = formOf(print(golden("ca-early-distribution-owes").input), "F540");
    expect(["91", "noUseTax", "111", "115"].map((key) => at(owes, key))).toEqual(["75", undefined, golden("ca-early-distribution-owes").expected.p1!["F540.111"], undefined]);
    // Over $100,000 of taxable income, the Tax Rate Schedule's box.
    const high = formOf(print(golden("ca-high-income-itemized").input), "F540");
    expect(["taxTable", "rateSchedule"].map((key) => at(high, key))).toEqual([undefined, "X"]);
  });

  it("names the statement of Form 540's other dependents for each one counted on line 10 past its three rows", () => {
    // Four children (five with Zoe), in the year's order; the one named has no number, and line 10 doesn't count them.
    const family = (without: string | null, zoe = false) => {
      const input = structuredClone(golden("ca-joint-young-children").input);
      const leo = input.family.dependants[1]!;
      input.family.dependants.push({ ...structuredClone(leo), id: "d3", name: "Ava Ruiz" }, { ...structuredClone(leo), id: "d4", name: "Kai Ruiz" });
      if (zoe) input.family.dependants.push({ ...structuredClone(leo), id: "d5", name: "Zoe Ruiz" });
      for (const each of input.family.dependants) if (each.name === without) each.answers = { ...each.answers, hasSSN: false, dependantTin: "none" };
      return input;
    };
    const statement = (input: Golden["input"]) =>
      formsToAdd(rules, new Evaluation(rules, input), "p1").filter(({ form }) => form === "A statement of your other dependents, for Form 540, line 10").map(({ why }) => why);
    const listing = (name: string) => `because line 10 has room for three dependents: list ${name}'s name, SSN or ITIN and relationship to you on it, and attach it to Form 540`;
    // Mia has no number: line 10 counts three, but its rows still print Mia, Leo and Ava, so Kai goes on the statement.
    const f540 = formOf(print(family("Mia Ruiz")), "F540");
    expect(["10box", "firstName@1", "firstName@2", "firstName@3"].map((key) => at(f540, key))).toEqual(["3", "Mia", "Leo", "Ava"]);
    expect(statement(family("Mia Ruiz"))).toEqual([listing("Kai Ruiz")]);
    // Kai, past the rows, has no number: the three counted fit, and Kai isn't claimed on line 10.
    expect(statement(family("Kai Ruiz"))).toEqual([]);
    expect(statement(family(null))).toEqual([listing("Kai Ruiz")]);
    expect(statement(family("Mia Ruiz", true))).toEqual([listing("Kai Ruiz"), listing("Zoe Ruiz")]);
    expect(statement(golden("ca-joint-young-children").input)).toEqual([]);
  });

  it("fills Schedule CA's columns and Part II, and Schedule P's AMT", () => {
    const filled = print(golden("ca-amt-property-tax").input);
    const sca = formOf(filled, "SCA540");
    const expected = golden("ca-amt-property-tax").expected.p1!;
    // Part II: federal Schedule A less the state income tax plus the taxes over $40,000, then the limitation.
    expect(["5aB", "5eC", "18", "29", "30"].map((key) => at(sca, key))).toEqual(["25000", "105000", String(Number(at(sca, "p6:17A")) - 25000 + 105000), at(sca, "29"), expected["F540.18"]]);
    const sp = formOf(filled, "SP540");
    expect(["21", "24", "26"].map((key) => at(sp, key))).toEqual([expected["SP.21"], expected["SP.24"], expected["F540.61"]]);
    expect(Number(at(sp, "18"))).toBeLessThan(0);
  });

  it("fills Form 1040's names, filing status and table of dependants, ticking the child tax credit for each child", () => {
    const f1040 = formOf(print(golden("hoh-two-children").input), "F1040");
    expect(["firstName", "lastName", "hoh", "single", "spouseFirstName"].map((key) => at(f1040, key))).toEqual(["Morgan", "Diaz", "X", undefined, undefined]);
    expect(["firstName@1", "lastName@1", "relationship@1", "livedWithYou@1", "childTaxCredit@1", "otherDependents@1"].map((key) => at(f1040, key))).toEqual([
      "Ava",
      "Diaz",
      "Child",
      "X",
      "X",
      undefined,
    ]);
    expect(at(f1040, "firstName@2")).toBe("Ben");
    expect(at(f1040, "firstName@3")).toBeUndefined();
    expect(at(f1040, "more")).toBeUndefined();
    expect(f1040.left).toEqual([]);
  });

  it("ticks the credit for other dependents for a parent, and leaves a relationship the answer doesn't name blank", () => {
    const f1040 = formOf(print(golden("parent-as-dependent").input), "F1040");
    expect(["firstName@1", "relationship@1", "childTaxCredit@1", "otherDependents@1"].map((key) => at(f1040, key))).toEqual(["Hana", undefined, undefined, "X"]);
  });

  it("lists a child released to you, with (5)(a) blank and the child tax credit ticked, and names the release to attach", () => {
    const example = golden("noncustodial-child-form-8332");
    const f1040 = formOf(print(example.input), "F1040");
    expect(["single", "hoh", "qualifyingChildName"].map((key) => at(f1040, key))).toEqual(["X", undefined, undefined]);
    expect(["firstName@1", "lastName@1", "relationship@1", "livedWithYou@1", "childTaxCredit@1", "otherDependents@1"].map((key) => at(f1040, key))).toEqual([
      "Mia",
      "Ito",
      "Child",
      undefined,
      "X",
      undefined,
    ]);
    const toAdd = (releasedToYou: string) => {
      const input = structuredClone(example.input);
      input.family.dependants[0]!.answers!.releasedToYou = releasedToYou;
      const evaluation = new Evaluation(rules, input);
      return { forms: formsToAdd(rules, evaluation, "p1"), notes: notesOf(rules, evaluation, "p1", "finish").filter(notOnEveryReturn) };
    };
    expect(toAdd("form8332")).toEqual({
      forms: [
        {
          form: "Form 8332, Release/Revocation of Release of Claim to Exemption for Child by Custodial Parent",
          why: "because it releases Mia Ito to their parent on this return: attach a copy, signed by Mia Ito's other parent (or their substantially similar statement), to this return, every year you claim Mia Ito this way. Without it, Mia Ito can't be claimed on this return",
        },
      ],
      notes: [],
    });
    expect(toAdd("decree").forms.map(({ form }) => form)).toEqual(["Pages of your divorce decree or separation agreement"]);
    expect(toAdd("decree").forms[0]!.why).toContain("cover page, with Mia Ito's other parent's social security number written on it");
    // A decree made before 1985 attaches nothing: Finish says to keep it.
    expect(toAdd("pre1985")).toEqual({
      forms: [],
      notes: [
        "Mia Ito is claimed on this return under a decree or agreement made before 1985 that lets their parent on this return claim them: nothing is attached for it, but keep the decree and proof that you or your spouse paid at least $600 of Mia Ito's support in 2025",
      ],
    });
    // Without a release she isn't on the return, and nothing is attached.
    const without = golden("noncustodial-child");
    expect(at(formOf(print(without.input), "F1040"), "firstName@1")).toBeUndefined();
    expect(formsToAdd(rules, new Evaluation(rules, without.input), "p1")).toEqual([]);
  });

  it("names a child you released in the head of household entry space, and leaves them out of the dependents", () => {
    const example = golden("custodial-parent-released");
    const f1040 = formOf(print(example.input), "F1040");
    expect(["hoh", "qualifyingChildName", "firstName@1", "childTaxCredit@1"].map((key) => at(f1040, key))).toEqual(["X", "Ava Reyes", undefined, undefined]);
    expect(formsToAdd(rules, new Evaluation(rules, example.input), "p1")).toEqual([]);
    // With a dependent child who also lived with you, the entry space stays blank: the dependent qualifies you.
    const child = example.input.family.dependants[0]!;
    const both = { ...example.input, family: { ...example.input.family, dependants: [child, { ...child, id: "d2", name: "Ben Reyes", answers: { ...child.answers, releasedToOther: false } }] } };
    const f1040both = formOf(print(both), "F1040");
    expect(["hoh", "qualifyingChildName", "firstName@1", "firstName@2"].map((key) => at(f1040both, key))).toEqual(["X", undefined, "Ben", undefined]);
  });

  it("names in the entry space a qualifying surviving spouse's child who isn't their dependent, a child with no number, and a claimable filer's child (figures, SUG-8917 §5)", () => {
    const page1 = (input: EngineInput) => {
      const f1040 = formOf(print(input), "F1040");
      return ["single", "separate", "hoh", "qss", "qualifyingChildName", "firstName@1"].map((key) => at(f1040, key));
    };
    // The son of 22 with $8,000 of income isn't a dependent: named, not listed.
    expect(page1(golden("qss-child-gross-income").input)).toEqual([undefined, undefined, undefined, "X", "Rory Grant", undefined]);
    // A dependent child qualifies: listed, and the entry space stays blank.
    const listed = golden("qualifying-surviving-spouse").input;
    expect(page1(listed).slice(3, 5)).toEqual(["X", undefined]);
    expect(page1(listed)[5]).toBeDefined();
    // A stepchild resident in Canada, a dependent with no number: not listed, named.
    expect(page1(golden("hoh-canadian-stepchild").input)).toEqual([undefined, undefined, "X", undefined, "Riley Lee", undefined]);
    // Someone who can be claimed lists no dependents; their unmarried qualifying child makes them head of household.
    const claimable = golden("hoh-claimable-filer").input;
    expect(page1(claimable).slice(0, 4)).toEqual([undefined, undefined, "X", undefined]);
    expect(page1(claimable)[4]).toBe(claimable.family.dependants[0]!.name);
    expect(page1(claimable)[5]).toBeUndefined();
  });

  it("ticks the box below Dependents for a married person who lived apart, filing separately or as head of household, and lists no child with no number", () => {
    const page1 = (name: string) => {
      const f1040 = formOf(print(golden(name).input), "F1040");
      return ["separate", "hoh", "livedApart"].map((key) => at(f1040, key) === undefined ? "" : key).filter(Boolean);
    };
    expect(page1("hoh-married-lived-apart")).toEqual(["hoh", "livedApart"]);
    expect(page1("hoh-married-apart-not-half-home")).toEqual(["separate", "livedApart"]);
    expect(page1("hoh-married-not-apart")).toEqual(["separate"]);
    expect(page1("hoh-canadian-stepchild")).toEqual(["hoh"]);
    // The son with no number, none applied for: no Dependents row, and married filing separately.
    const noNumber = formOf(print(golden("hoh-married-lived-apart-no-number").input), "F1040");
    expect(["separate", "hoh", "qualifyingChildName", "firstName@1", "childTaxCredit@1", "otherDependents@1"].map((key) => at(noNumber, key))).toEqual([
      "X",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    // With an ITIN applied for on Form W-7, the same son is listed.
    const applying = golden("hoh-married-lived-apart-no-number").input;
    applying.family.dependants[0]!.answers!.dependantTin = "applying";
    applying.answers.p1 = { ...applying.answers.p1, w7Mailed: "onTime" };
    expect(at(formOf(print(applying), "F1040"), "firstName@1")).toBe(applying.family.dependants[0]!.name.split(" ")[0]);
  });

  it("lists a dependant resident in Canada with a number, ticks neither credit, and never asks a number for that credit: the return gives them none", () => {
    for (const number of [{ hasSSN: false, dependantTin: "itin" }, { hasSSN: true, dependantTin: "ssn" }]) {
      const input = golden("hoh-canadian-stepchild").input;
      Object.assign(input.family.dependants[0]!.answers!, number);
      const evaluation = new Evaluation(rules, input);
      expect(["S8812.4", "S8812.6", "F1040.19"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["0", "0", "0"]);
      const f1040 = formOf(print(input), "F1040");
      expect(["hoh", "qualifyingChildName", "firstName@1", "childTaxCredit@1", "otherDependents@1"].map((key) => at(f1040, key)), number.dependantTin).toEqual([
        "X",
        undefined,
        "Riley",
        undefined,
        undefined,
      ]);
    }
    // With no number she isn't listed, and Finish doesn't say a number would count her for the credit.
    const none = golden("hoh-canadian-stepchild").input;
    expect(notesOf(rules, new Evaluation(rules, none), "p1", "finish").filter((note) => note.includes("credit for other dependents"))).toEqual([]);
    none.family.dependants[0]!.answers!.citizenOrResident = true;
    expect(notesOf(rules, new Evaluation(rules, none), "p1", "finish").filter(notOnEveryReturn)).toEqual([expect.stringContaining("Riley Lee needs a social security number, an ITIN or an ATIN")]);
  });

  it("ticks the credit for other dependents for each child when the filer has no valid social security number", () => {
    const f1040 = formOf(print(golden("filer-without-ssn").input), "F1040");
    expect([at(f1040, "childTaxCredit@1"), at(f1040, "otherDependents@1")]).toEqual([undefined, "X"]);
  });

  it("lists four dependents on Form 1040, ticks its 'more than four' box and names the others", () => {
    const base = golden("hoh-two-children").input;
    const child = base.family.dependants[0]!;
    const more = ["Cal", "Dee", "Eve"].map((first, index) => ({ ...child, id: `extra${index}`, name: `${first} Diaz`, birthDate: `201${index}-05-05` }));
    const filled = print({ ...base, family: { ...base.family, dependants: [...base.family.dependants, ...more] } });
    const f1040 = formOf(filled, "F1040");
    expect(["firstName@1", "firstName@2", "firstName@3", "firstName@4"].map((key) => at(f1040, key))).toEqual(["Ava", "Ben", "Cal", "Dee"]);
    expect(at(f1040, "more")).toBe("X");
    // Form 1040's table has no statement of its own: the worksheet names them for the one the IRS asks for.
    expect(f1040.left).toEqual([{ name: "Eve Diaz", details: [] }]);
  });

  it("names both spouses on a joint return, and ticks each one's boxes for age", () => {
    const filled = print(golden("joint-seniors").input);
    const f1040 = formOf(filled, "F1040");
    // Lee answered that they are blind; Kim isn't.
    expect(["joint", "spouseFirstName", "spouseLastName", "youSenior", "spouseSenior", "youBlind", "spouseBlind"].map((key) => at(f1040, key))).toEqual([
      "X",
      "Kim",
      "Park",
      "X",
      "X",
      "X",
      undefined,
    ]);
    const s1a = formOf(filled, "S1A");
    expect(at(s1a, "names")).toBe("Lee Park and Kim Park");
    // Part V: both spouses 65 or older, with a modified AGI under $150,000.
    expect(["31", "32", "33", "34", "35", "36a", "36b", "37", "38"].map((key) => at(s1a, key))).toEqual([
      "45000",
      "150000",
      undefined,
      undefined,
      "6000",
      "6000",
      "6000",
      "12000",
      "12000",
    ]);
  });

  it("ticks 65 or older for someone born on January 1, 1961, and prints lines 36a and 36b only for a spouse with a valid SSN", () => {
    // The printed forms of the figures for the January 1 birthdays and the seniors' lines: Form 1040's two boxes for
    // age, then Schedule 1-A's lines 36a, 36b and 37 (or no Schedule 1-A).
    const printed = (name: string) => {
      const filled = print(golden(name).input);
      const s1a = filled.find((each) => each.form.id === "S1A");
      return [at(formOf(filled, "F1040"), "youSenior"), at(formOf(filled, "F1040"), "spouseSenior"), ...(s1a ? ["36a", "36b", "37"].map((key) => at(s1a, key)) : ["no S1A"])];
    };
    expect(printed("senior-born-january-1")).toEqual(["X", undefined, "6000", undefined, "6000"]);
    expect(printed("senior-born-january-2")).toEqual([undefined, undefined, "no S1A"]);
    expect(printed("joint-senior-born-january-1")).toEqual(["X", undefined, "6000", undefined, "6000"]);
    expect(printed("joint-both-born-january-1-eic")).toEqual(["X", "X", "6000", "6000", "12000"]);
    // Both 65 or older, only you with a valid SSN: your spouse's box for age, but nothing on 36b.
    expect(printed("joint-seniors-one-ssn")).toEqual(["X", "X", "6000", undefined, "6000"]);
    // Filing separately: 65 or older, and no deduction for seniors.
    expect(printed("separate-senior-born-january-1")).toEqual(["X", undefined, "no S1A"]);
  });

  /** A us-2026 case printed as 2025's: 2025's Form 1099-NEC has box 1 where 2026's has box 1a, and no tip boxes. */
  const as2025 = (input: Golden["input"]) =>
    ({ ...input, year: 2025, slips: input.slips.map((slip) => (slip.type === "NEC" ? { ...slip, boxes: { "1": slip.boxes["1A"]! } } : slip)) }) as Golden["input"];

  it("prints a business's tips on Schedule 1-A line 5, in line 6, and Part II's rows with them", () => {
    // SUG-8950's case A1 (its golden case is us-2026's), with its printed lines: business tips only, none as an employee.
    const input = goldenCase("us-2026/s1a-business-tips-over-profit").input as Golden["input"];
    const s1a = formOf(print(as2025(input)), "S1A");
    expect(["1", "3", "4", "4c", "5", "6", "7", "8", "9", "10", "11", "12", "13", "38"].map((key) => at(s1a, key))).toEqual([
      "41858.7",
      "41858.7",
      undefined,
      undefined,
      "1858.7",
      "1858.7",
      "1858.7",
      "41858.7",
      "150000",
      undefined,
      undefined,
      undefined,
      "1858.7",
      "1858.7",
    ]);
  });

  it("leaves each person's deducted business tips out of Form 8995 line 1(c), as line 2 does", () => {
    // SUG-8950's case A2: 12,000 of profit less 847.78 (half the SE tax) less the 2,500 of tips on Schedule 1-A line 5.
    const a2 = as2025(goldenCase("us-2026/s1a-w2-and-business-tips").input as Golden["input"]);
    const single = formOf(print(a2), "F8995");
    expect(["qbi1", "2", "4"].map((key) => at(single, key))).toEqual(["8652.22", "8652.22", "8652.22"]);
    // Filing jointly, each spouse's column (c) loses only their own tips: the spouse's business makes 2,000, less 141.30,
    // less 500 of tips (under its own limit of 1,858.70).
    const self = a2.answers.p1;
    const joint = {
      ...a2,
      year: 2025,
      people: [...a2.people, { id: "p2", name: "Wren Marsh", role: "spouse", birthDate: "1989-04-04", province: "FL", residentAllYear: true }],
      family: { maritalStatus: "married", filingStatus: "joint", dependants: [] },
      answers: {
        p1: { ...self, partnerNotMarried: false, earlierMarriageInCommunityState: false },
        p2: { ...self, hasWages: false, qualifiedTips: "0", businessIncome: "15000", businessCar: "13000", businessTips: "500" },
      },
    } as Golden["input"];
    const both = formOf(print(joint), "F8995");
    expect(["qbi1", "qbi2", "2"].map((key) => at(both, key))).toEqual(["8652.22", "1358.7", "10010.92"]);
    // Filing separately, line 5 is 0: a business tips answer saved earlier leaves column (c) and line 2 alone.
    const separate = {
      ...joint,
      family: { maritalStatus: "married", filingStatus: "separate", dependants: [] },
      answers: { p1: { ...self, spouseItemizes: false, partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false }, p2: { livedAbroadPartYear: false, hasForeignIncomeOrFunds: false } },
    } as Golden["input"];
    const alone = formOf(print(separate), "F8995");
    expect(["qbi1", "2"].map((key) => at(alone, key))).toEqual(["11152.22", "11152.22"]);
    // Head of household only through a nonresident-alien spouse (SUG-10060 A7, a year back): married, no joint return,
    // so no line 5, and the business's 5,000 of tips stay in column (c) as in line 2.
    const salon = goldenCase("us-2026/s1a-hoh-nra-spouse-business-tips").input as Golden["input"];
    const marriedHoh = formOf(print({ ...salon, year: 2025 }), "F8995");
    expect(["qbi1", "2"].map((key) => at(marriedHoh, key))).toEqual(["57619.84", "57619.84"]);
  });

  it("fills Schedule 1-A's tips, overtime and car loan parts, each only when it has something", () => {
    const s1a = formOf(print(golden("tips-overtime-joint-phase-out").input), "S1A");
    // $320,500 of modified AGI: $20,500 over $300,000, so 20 whole thousands and $2,000 off each deduction.
    expect(["4c", "7", "9", "10", "11", "12", "13", "14c", "15", "19", "20", "21"].map((key) => at(s1a, key))).toEqual([
      "28000",
      "25000",
      "300000",
      "20500",
      "20",
      "2000",
      "23000",
      "30000",
      "25000",
      "20",
      "2000",
      "23000",
    ]);
    // Lu's car doesn't qualify: Part IV is blank; so is Part V, with no one 65 or older.
    expect(["22b", "23", "25", "30", "31", "32", "38"].map((key) => at(s1a, key))).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, "46000"]);
    const car = formOf(print(golden("overtime-and-car-loan-separate").input), "S1A");
    // Filing separately: no overtime; the car loan interest cut by $200 for each $1,000 or part over $100,000.
    expect(["14c", "21", "22a", "24", "26", "27", "28", "29", "30", "38"].map((key) => at(car, key))).toEqual([
      undefined,
      undefined,
      "4000",
      "4000",
      "100000",
      "4500",
      "5",
      "1000",
      "3000",
      "3000",
    ]);
  });

  it("prints each spouse's own Schedule C and SE on a joint return, from their own side, with their name", () => {
    const filled = print(golden("joint-both-self-employed").input);
    const [mine, theirs] = [formOf(filled, "SC"), formOf(filled, "SCS")];
    expect([at(mine, "name"), at(mine, "31"), at(mine, "8"), at(theirs, "name"), at(theirs, "31"), at(theirs, "20b")]).toEqual(["Ana Cruz", "25000", "500", "Leo Cruz", "34000", "2000"]);
    expect([at(formOf(filled, "SE"), "name"), at(formOf(filled, "SES"), "name")]).toEqual(["Ana Cruz", "Leo Cruz"]);
    // Ana's wages leave $116,100 under the wage base; Leo has none.
    expect([at(formOf(filled, "SE"), "9"), at(formOf(filled, "SES"), "9")]).toEqual(["116100", "176100"]);
    const f8995 = formOf(filled, "F8995");
    expect([at(f8995, "qbi1"), at(f8995, "qbi2"), at(f8995, "names")]).toEqual(["23233.8", "31597.97", "Ana Cruz and Leo Cruz"]);
    // Schedule 1 adds both businesses; Form 1040 takes its totals.
    const s1 = formOf(filled, "S1");
    expect([at(s1, "3"), at(formOf(filled, "F1040"), "8"), at(s1, "15"), at(formOf(filled, "F1040"), "10")]).toEqual(["59000", "59000", at(s1, "26"), at(s1, "26")]);
  });

  it("fills Schedule C's other expenses, half of the meals, and Form 8959 Part II", () => {
    const freelancer = formOf(print(golden("freelancer-single").input), "SC");
    expect(["1", "24b", "28", "31", "otherAmount", "48"].map((key) => at(freelancer, key))).toEqual(["60000", "400", "7600", "52400", undefined, undefined]);
    const side = print(golden("side-business-ss-cap").input);
    expect(["otherAmount", "48", "27b"].map((key) => at(formOf(side, "SC"), key))).toEqual(["250", "250", "250"]);
    const f8959 = formOf(side, "F8959");
    // $200,000 less $140,000 of Medicare wages leaves $60,000; the net earnings over it are taxed at 0.9%.
    expect(["8", "11", "13", "18"].map((key) => at(f8959, key))).toEqual([at(formOf(side, "SE"), "6"), "60000", f8959.amounts.find((each) => each.key === "13")!.value.toString(), at(f8959, "18")]);
    expect(at(formOf(side, "S2"), "11")).toBe(at(f8959, "18"));
  });

  it("leaves Schedule SE out under $400, but keeps the profit on Schedules C and 1", () => {
    const small = print(golden("small-profit-no-se-tax").input);
    expect([at(formOf(small, "SC"), "31"), at(formOf(small, "S1"), "3"), at(formOf(small, "S1"), "15")]).toEqual(["300", "300", undefined]);
  });

  it("works out Schedule 1-A's reduction for a modified AGI over $75,000", () => {
    const example = golden("senior-phase-out");
    const s1a = formOf(print(example.input), "S1A");
    const magi = Dec.from(at(s1a, "31")!);
    const over = magi.sub(Dec.from("75000"));
    expect([at(s1a, "33"), at(s1a, "34")]).toEqual([over.toString(), over.mul(Dec.from("0.06")).roundTo(2, "HALF_UP").toString()]);
    expect(at(s1a, "35")).toBe(Dec.from("6000").sub(Dec.from(at(s1a, "34")!)).toString());
  });

  it("writes the spouse's whole name for married filing separately, and the zeros the form asks for", () => {
    const f1040 = formOf(print(golden("married-filing-separately").input), "F1040");
    expect(["separate", "separateSpouseName", "spouseFirstName"].map((key) => at(f1040, key))).toEqual(["X", "Ana Ortiz", undefined]);
    const zero = formOf(print(golden("eic-no-child").input), "F1040");
    // A low income: no tax, so lines 22 and 24 are 0.00 ("enter -0-"), and the amount owed is blank.
    expect([at(zero, "22"), at(zero, "24"), at(zero, "37")]).toEqual(["0", "0", undefined]);
  });

  it("fills Form 2441's qualifying persons, the rate's digits and the deemed income box", () => {
    const f2441 = formOf(print(golden("care-student-spouse").input), "F2441");
    expect(["firstName@1", "lastName@1", "expenses@1", "disabled@1", "firstName@2"].map((key) => at(f2441, key))).toEqual(["Kip", "Webb", "4000", undefined, undefined]);
    expect(["deemedIncome", "livedApart", "8", "names"].map((key) => at(f2441, key))).toEqual(["X", undefined, "20", "Dan Webb and Mae Webb"]);
    // A parent who can't care for themselves is a qualifying person, though not a dependent on Form 1040.
    const parent = print(golden("care-parent-who-cant-care").input);
    expect([at(formOf(parent, "F2441"), "firstName@1"), at(formOf(parent, "F2441"), "disabled@1")]).toEqual(["Grace", "X"]);
    expect(at(formOf(parent, "F1040"), "firstName@1")).toBeUndefined();
    // Filing separately while living apart: box A, with a niece in care (married persons who live apart need a child of
    // yours, so this return stays married filing separately). With the daughter, the return is head of household, and
    // box A is for married filing separately only (figures, SUG-8992 §3.3).
    const separate = golden("care-separate-living-apart").input;
    expect(at(formOf(print(separate), "F2441"), "livedApart")).toBeUndefined();
    separate.family.dependants[0]!.answers!.relationship = "descendant";
    expect(at(formOf(print(separate), "F1040"), "separate")).toBe("X");
    expect(at(formOf(print(separate), "F2441"), "livedApart")).toBe("X");
  });

  it("fills FTB 3506's decimals (lines 7 and 9) on Side 1, one digit per box after the printed point, and nothing on Side 2", () => {
    const f3506 = formOf(print(golden("ca-hoh-care").input), "F3506");
    const place = (key: string) => f3506.form.fields.find((field) => field.key === key)!;
    // $70,000 of federal and California AGI: .20 on line 7 (its zero kept) and .43 on line 9 (3506 instructions, lines 7 and 9).
    for (const [key, digits] of [["7", "20"], ["9", "43"]] as const) {
      expect(f3506.marks.find((mark) => mark.key === key)).toEqual({ kind: "count", key, page: 1, x: place(key).x, y: place(key).y, cell: expect.any(Number), text: digits });
      expect(f3506.amounts.find((amount) => amount.key === key)).toBeUndefined();
    }
    expect(["6", "8", "10", "12"].map((key) => at(f3506, key))).toEqual(["3000", "600", "258", "258"]);
    // Side 2's Part IV and its worksheet for 2024 expenses don't apply: nothing is written there.
    expect([...f3506.amounts, ...f3506.marks].filter((each) => each.page !== 1)).toEqual([]);
  });

  it("fills Form IT-270's line 5, the credit's share, to the fourth decimal place, 1.0000 too", () => {
    // ny-nyc-joint-children: married filing jointly in New York City with two children, so the threshold on line 2 is
    // $46,350 (IT-270-I, line 2). Sam's wages put the federal AGI $1,657 over it (a share of 3,343 / 5,000), $1,650 over
    // it (the case as it is), and at it (line 3 is 0, so line 5 is 1).
    const withSpouseWages = (wages: string): Golden["input"] => {
      const input = golden("ny-nyc-joint-children").input;
      const w2 = input.slips.find((slip) => slip.person === "p2" && slip.type === "W2")!;
      w2.boxes = { ...w2.boxes, 1: wages, 5: wages, 16: wages };
      return input;
    };
    for (const [wages, line3, line5] of [
      ["8007", "1657", "0.6686"],
      ["8000", "1650", "0.67"],
      ["6350", "0", "1"],
    ] as const) {
      const it270 = formOf(print(withSpouseWages(wages)), "IT270");
      const place = it270.form.fields.find((field) => field.key === "5")!;
      expect(at(it270, "3"), `$${wages}`).toBe(line3);
      // "Divide line 4 by 5,000 and enter the percentage (as a decimal rounded to the fourth decimal place)", in a box
      // with no printed point: written with all four decimals, zeros included.
      expect(it270.amounts.find((amount) => amount.key === "5"), `$${wages}`).toEqual({
        key: "5",
        page: 1,
        x: place.x,
        y: place.y,
        value: Dec.from(line5),
        plain: true,
        decimals: 4,
        fixed: true,
      });
      // Line 11 is still line 10 times the four-decimal share, in whole dollars.
      expect(at(it270, "11"), `$${wages}`).toBe(Dec.from(at(it270, "10")!).mul(line5).roundTo(0, "HALF_UP").toString());
    }
  });

  it("fills Form IT-216's line 13, New York's limitation decimal, to the three places of IT-216-I's table, 1.100 and 1.000 too", () => {
    // ny-nyc-hoh-care, a head of household in New York City with $3,000 of care for a child of 2, with the wages changed:
    // the New York AGI (Form IT-201, line 33) falls in the rows of IT-216-I's limitation table (page 7) up to $25,000
    // (110%), $25,200 (109.9%), $50,000 (100%) and $65,000 (47.6%). Line 13 reads "Use the New York State child and
    // dependent care credit limitation table in the instructions to determine the decimal to be entered on this line", in
    // a box with no printed point (13 first number, 5 characters). Line 14 is line 11 (line 8, $3,000, times line 10,
    // federal Form 2441's .30, .29, .22 and .20) times the three-place decimal, in whole dollars: $990, $956 (not 957 for
    // 1.10), $660 and $286 (not 288 for 0.48), as before line 13 was printed to three places.
    const withWages = (wages: string): Golden["input"] => {
      const input = golden("ny-nyc-hoh-care").input;
      const w2 = input.slips.find((slip) => slip.type === "W2")!;
      for (const box of ["1", "5", "16", "18"]) w2.boxes[box] = wages;
      return input;
    };
    for (const [wages, line10, line11, line13, line14] of [
      ["24900", "0.3", "900", "1.1", "990"],
      ["25100", "0.29", "870", "1.099", "956"],
      ["40100", "0.22", "660", "1", "660"],
      ["64900", "0.2", "600", "0.476", "286"],
    ] as const) {
      const input = withWages(wages);
      // The New York AGI the wages reach, worked out: it is what picks the table's row.
      expect(new Evaluation(rules, input).line("p1", "IT201.33").value?.toString(), `$${wages}`).toBe(wages);
      const it216 = formOf(print(input), "IT216");
      const place = it216.form.fields.find((field) => field.key === "13")!;
      expect(["13agi", "10", "11", "12"].map((key) => at(it216, key)), `$${wages}`).toEqual([wages, line10, line11, line11]);
      // Written with all three decimals, zeros included (forms-pdf.ts writes a `fixed` ratio with all its decimals).
      expect(it216.amounts.find((amount) => amount.key === "13"), `$${wages}`).toEqual({
        key: "13",
        page: 2,
        x: place.x,
        y: place.y,
        value: Dec.from(line13),
        plain: true,
        decimals: 3,
        fixed: true,
      });
      // Line 14 is still line 12 times the three-place decimal, in whole dollars.
      expect(at(it216, "14"), `$${wages}`).toBe(line14);
      expect(at(it216, "14"), `$${wages}`).toBe(Dec.from(line11).mul(line13).roundTo(0, "HALF_UP").toString());
    }
  });

  it("fills Form IT-216's line 3 in whole dollars, each qualifying person's own, and line 3a as their total", () => {
    // ny-nyc-hoh-care, a head of household in New York City with $22,000 of wages, with children under 4 whose care was
    // paid with cents. Line 3 column C takes each person's expenses and line 3a is "Total of line 3, column C amounts.
    // Include amounts from additional sheet(s)" (IT-216, page 1; IT-216-I, page 3), in whole dollars: under 50 cents
    // dropped, 50 cents or more up to the next dollar (IT-201-I, page 2, "Entering whole dollar amounts").
    const withChildren = (expenses: string[]): Golden["input"] => {
      const input = golden("ny-nyc-hoh-care").input;
      const ava = input.family.dependants![0]!;
      input.family.dependants = expenses.map((paid, index) => ({
        ...ava,
        id: `d${index + 1}`,
        name: ["Ava Ruiz", "Ben Ruiz", "Cal Ruiz", "Dee Ruiz", "Eve Ruiz", "Fin Ruiz"][index]!,
        birthDate: `2022-0${index + 2}-02`,
        answers: { ...ava.answers, careExpenses: paid },
      }));
      return input;
    };
    for (const [expenses, entries, total, line5] of [
      // One child: $3,000.50 is $3,001, as line 3a was; line 5 is the $3,000 limit for one qualifying person.
      [["3000.50"], ["3001"], "3001", "3000"],
      // Two children at $1,500.50 each: $1,501 and $1,501 make $3,002 on line 3a, not $3,001.00 rounded.
      [["1500.50", "1500.50"], ["1501", "1501"], "3002", "3002"],
      // At $1,500.49 each: $1,500 and $1,500 make $3,000, not $3,000.98 rounded up to $3,001.
      [["1500.49", "1500.49"], ["1500", "1500"], "3000", "3000"],
      // Four children: four of line 3's five rows.
      [["1000.50", "1000.50", "1000.50", "1000.50"], ["1001", "1001", "1001", "1001"], "4004", "4004"],
      // Six children: five rows, and line 3a still counts the sixth, on the separate sheet (under the $9,000 limit for
      // five or more, line 5 is line 3a).
      [["1000.50", "1000.50", "1000.50", "1000.50", "1000.50", "1000.50"], ["1001", "1001", "1001", "1001", "1001"], "6006", "6006"],
    ] as const) {
      const it216 = formOf(print(withChildren([...expenses])), "IT216");
      const column = it216.amounts.filter((amount) => amount.key.startsWith("expenses@"));
      expect(column.map((amount) => amount.value.toString()), expenses.join(", ")).toEqual(entries);
      expect(at(it216, "3a"), expenses.join(", ")).toBe(total);
      // The column, with the person not on it, adds up to line 3a, and line 5 starts from it.
      const leftOff = expenses.slice(5).map((paid) => Dec.from(paid).roundTo(0, "HALF_UP"));
      expect(Dec.sum([...column.map((amount) => amount.value), ...leftOff]).toString()).toBe(total);
      expect(at(it216, "5"), expenses.join(", ")).toBe(line5);
    }
  });

  it("works out Form IT-216's line 3b from the care expenses paid, not from line 3a's whole-dollar entries", () => {
    // IT-216-I, Worksheet 1: line 15 is "the qualified expenses you incurred and paid in 2025, less any amount in line
    // 13" (the excluded benefits, federal Form 2441 line 25), and line 16 goes to line 3b. So 3b starts from the
    // expenses rounded once, even though line 3 rounds each person's and 3a adds them.
    const withBenefits = (expenses: string[], benefits: string, accountPaid: string): Golden["input"] => {
      const input = golden("ny-nyc-hoh-care").input;
      const ava = input.family.dependants![0]!;
      input.family.dependants = expenses.map((paid, index) => ({
        ...ava,
        id: `d${index + 1}`,
        name: ["Ava Ruiz", "Ben Ruiz", "Cal Ruiz", "Dee Ruiz", "Eve Ruiz"][index]!,
        birthDate: `2022-0${index + 2}-02`,
        answers: { ...ava.answers, careExpenses: paid, careAccountPaid: accountPaid },
      }));
      input.slips.find((slip) => slip.type === "W2")!.boxes["10"] = benefits;
      input.answers.p1 = { ...input.answers.p1, careBenefitsOverPlanOrInWages: false };
      return input;
    };
    // Two children under 4 at $2,500.50, $1,000 of each paid by the account, $2,000 of benefits excluded: column C is
    // $1,501 + $1,501 = $3,002 on line 3a (IT-216-I leaves out what the account paid), and 3b is $5,001 less $2,000 =
    // $3,001, which sets line 5. Line 11 is $3,001 × .31 = $930 (federal AGI $22,000), line 14 $930 × 1.100 = $1,023,
    // line 24 $1,023 × .75 = $767 (every person under 4), and line 25 $1,790.
    const it216 = formOf(print(withBenefits(["2500.50", "2500.50"], "2000", "1000")), "IT216");
    expect(["3a", "3b", "5", "11", "14", "24", "25"].map((key) => at(it216, key))).toEqual(["3002", "3001", "3001", "930", "1023", "767", "1790"]);
    // Five at $800.50 with $5,000 of benefits: the benefits paid for all the care ($4,002.50, Form 2441 line 30 is 0),
    // so 3b is $4,003 less $4,003, nothing, and there is no credit and no Form IT-216 (3a is 0 too).
    const covered = print(withBenefits(["800.50", "800.50", "800.50", "800.50", "800.50"], "5000", "800.50"));
    expect(covered.map((each) => each.form.id)).not.toContain("IT216");
    expect(at(formOf(covered, "IT201"), "64")).toBeUndefined();
  });

  it("works out Form IT-216's line 23 as the total of line 3's whole-dollar entries for the qualifying persons under 4", () => {
    // IT-216-I, Line 23 (page 5): "the total qualified expenses paid for one or more qualifying persons who were under 4
    // years old on December 31 and listed on line 3". Line 3a adds every person's whole-dollar entry, and Worksheet 2's
    // share (line 23 / line 3a) needs line 23 to add the same entries.
    const withChildren = (births: string[], answers: Record<string, string | boolean> = {}): Golden["input"] => {
      const input = golden("ny-nyc-hoh-care").input;
      const ava = input.family.dependants![0]!;
      input.family.dependants = births.map((birthDate, index) => ({
        ...ava,
        id: `d${index + 1}`,
        name: ["Leo Ruiz", "Mia Ruiz", "Noa Ruiz", "Ivy Ruiz"][index]!,
        birthDate,
        answers: { ...ava.answers, careExpenses: "1000.50" },
      }));
      const w2 = input.slips.find((slip) => slip.type === "W2")!;
      for (const box of ["1", "5", "16", "18"]) w2.boxes[box] = "24000";
      Object.assign(input.answers.p1!, answers);
      return input;
    };
    const mixedAges = ["2024-03-03", "2022-06-06", "2020-06-15", "2018-06-15"];
    // Four children at $1,000.50 and $24,000 of wages, two of them under 4: line 3a is 4 × $1,001 = $4,004 and line 23 is
    // $1,001 + $1,001 = $2,002, a share of 0.5 (the $2,001 paid for the two, rounded once, gave 0.4998). Line 14 is $1,321,
    // Worksheet 2 takes $1,321 × 0.5 = $661 and $661 × .75 = $496 for line 24, and line 25 is $1,817, as on Form IT-201,
    // line 64. What was paid for the children under 4 isn't asked any more, and a return saved with an answer to it ($2,001)
    // comes out the same: the answer isn't read, and it isn't an answer the app doesn't handle, which would hold the return.
    for (const answers of [{}, { nyUnder4CareExpenses: "2001" }] as Record<string, string>[]) {
      const input = withChildren(mixedAges, answers);
      const mixed = print(input);
      expect(["3a", "14", "23", "24", "25"].map((key) => at(formOf(mixed, "IT216"), key)), JSON.stringify(answers)).toEqual(["4004", "1321", "2002", "496", "1817"]);
      expect(at(formOf(mixed, "IT201"), "64"), JSON.stringify(answers)).toBe("1817");
      const result = new Evaluation(rules, input).result().people[0]!;
      expect(result.questions, JSON.stringify(answers)).not.toContain("nyUnder4CareExpenses");
      expect(result.unhandled, JSON.stringify(answers)).toEqual([]);
    }
    // On no step, so no page shows it, even answered.
    expect(rules.questions.get("nyUnder4CareExpenses")!.module).toBeUndefined();
    // Every qualifying person under 4: line 23 is all of line 3a, as before.
    const young = formOf(print(withChildren(mixedAges.slice(0, 2))), "IT216");
    expect(["3a", "23", "24"].map((key) => at(young, key))).toEqual(["2002", "2002", "496"]);
    // Under line 3a's conditions, so never more than line 3a: nothing when no care was paid so the filer could work.
    const unpaid = new Evaluation(rules, withChildren(mixedAges.slice(0, 3), { paidForCare: false }));
    expect(["IT216.3a", "IT216.23"].map((id) => unpaid.line("p1", id).value?.toString())).toEqual(["0", "0"]);
    // A filer who can be claimed claims no child (Form 2441, line 2), but a parent who can't care for themselves still
    // counts: line 3a is the parent's $1,001, and line 23 has nothing for the child under 4.
    const claimable = withChildren(mixedAges.slice(0, 1), { canBeClaimed: true, claimerRefundOnly: false });
    // Not a child whose parents live apart, whose custodial parent counts them even if they can be claimed (IRC 21(e)(5)).
    claimable.family.dependants![0]!.answers = { ...claimable.family.dependants![0]!.answers, careSpecialRule: "no" };
    claimable.family.dependants!.push({
      id: "d2",
      name: "Rosa Ruiz",
      birthDate: "1950-05-05",
      answers: { relationship: "parent", monthsWithYou: "12", hasSSN: true, citizenOrResident: true, supportedByYou: true, grossIncome: "3000", cantCareForSelf: true, careExpenses: "1000.50" },
    });
    const parent = new Evaluation(rules, claimable);
    expect(["F2441.2", "IT216.3a", "IT216.23", "IT216.24"].map((id) => parent.line("p1", id).value?.toString())).toEqual(["1", "1001", "0", "0"]);
    // Only a New York City resident whose federal AGI is $30,000 or less completes line 23 (Form IT-216, page 2, above
    // line 23; IT-216-I, page 5), as for line 24: above that, or outside the city, it is blank, whatever the ages.
    for (const births of [mixedAges, mixedAges.slice(0, 2)]) {
      const over = withChildren(births);
      for (const box of ["1", "5", "16", "18"]) over.slips.find((slip) => slip.type === "W2")!.boxes[box] = "30001";
      const elsewhere = withChildren(births, { nyLocality: "elsewhere", nycLivingQuarters: false, yonkersLivingQuarters: false });
      const w2 = elsewhere.slips.find((slip) => slip.type === "W2")!;
      delete w2.boxes["19"];
      delete w2.boxes["20"];
      for (const [name, input] of [["over $30,000", over], ["outside New York City", elsewhere]] as const) {
        const it216 = formOf(print(input), "IT216");
        expect(["3a", "23", "24"].map((key) => at(it216, key)), `${name}, ${births.length} children`).toEqual([`${births.length * 1001}`, undefined, undefined]);
        expect(new Evaluation(rules, input).line("p1", "IT216.23").value?.toString(), name).toBe("0");
      }
    }
  });

  it("fills Part III of Form 2441 only with benefits, with lines 22 and 24 at zero", () => {
    const f2441 = formOf(print(golden("care-benefits-taxable").input), "F2441");
    expect(["line22No", "22", "24", "13", "14"].map((key) => at(f2441, key))).toEqual(["X", "0", "0", "200", "500"]);
    const credit = formOf(print(golden("care-one-child").input), "F2441");
    expect(["12", "18", "21", "22", "line22No"].map((key) => at(credit, key))).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("fills Schedule EIC for each qualifying child: the year of birth in its boxes, the relationship and the months", () => {
    const seic = formOf(print(golden("eic-two-children-phase-out").input), "SEIC");
    expect(["name@1", "birthYear@1", "relationship@1", "months@1", "name@2", "birthYear@2", "studentYes@1", "studentNo@1"].map((key) => at(seic, key))).toEqual([
      "Ray Shaw",
      "2014",
      "Child",
      "12",
      "Zoe Shaw",
      "2018",
      undefined,
      undefined,
    ]);
    expect(seic.marks.find((each) => each.key === "birthYear@1")).toMatchObject({ kind: "text", cell: expect.any(Number) });
  });

  it("answers Schedule EIC's lines 4a and 4b for a child of 19 or more: a student under 24, or else disabled", () => {
    const base = golden("eic-one-child-phase-in").input;
    const child = base.family.dependants[0]!;
    const aged = (birthDate: string, answers: Record<string, string | boolean>) =>
      formOf(print({ ...base, family: { ...base.family, dependants: [{ ...child, birthDate, answers: { ...child.answers, ...answers } }] } }), "SEIC");
    const keys = ["studentYes@1", "studentNo@1", "disabledYes@1"];
    // 20 and a full-time student: 4a Yes.
    expect(keys.map((key) => at(aged("2005-06-01", { fullTimeStudent: true }), key))).toEqual(["X", undefined, undefined]);
    // 30 and disabled: 4a No, 4b Yes.
    expect(keys.map((key) => at(aged("1995-06-01", { fullTimeStudent: false, disabled: true }), key))).toEqual([undefined, "X", "X"]);
    // Under 19: lines 4a and 4b are skipped.
    expect(keys.map((key) => at(aged(child.birthDate, {}), key))).toEqual([undefined, undefined, undefined]);
  });

  // The earned income credit's eligibility steps (incident SUG-8924, Fix A; figures, SUG-8925 §G.5): which forms print,
  // Form 1040's line 27c, row (5)(a) and the box for separated spouses, Schedule EIC's children, and decision O1's note.
  describe("the earned income credit's steps (SUG-8925 §G.5)", () => {
    const f1040 = (name: string) => formOf(print(golden(name).input), "F1040");
    for (const [name, forms] of [
      ["kids-self-only-eic", "F1040,SEIC,S8812"],
      ["eic-self-only-itin-child", "F1040,SEIC,S8812"],
      ["kids-mfs-self-only", "F1040,SEIC,S8812"],
      ["eic-separation-agreement", "F1040,SEIC,S8812"],
      ["eic-separate-shared-home", "F1040,S8812"],
      ["eic-separated-nra-spouse", "F1040,S8812"],
      ["kids-married-hoh-nra-child", "F1040,S8812"],
      ["kids-placed-august", "F1040,SEIC,S8812"],
      ["eic-foster-placed-september", "F1040,SEIC,S8812"],
      ["kids-placed-august-control", "F1040,SEIC,S8812"],
      ["filer-without-ssn", "F1040,S8812"],
    ] as const) {
      it(`${name}: prints ${forms}`, () => expect(print(golden(name).input).map((each) => each.form.id).join(",")).toBe(forms));
    }

    it("attaches Schedule EIC for the self-only credit with Child 1 alone, and leaves line 27c blank", () => {
      const seic = formOf(print(golden("kids-self-only-eic").input), "SEIC");
      expect(["name@1", "birthYear@1", "relationship@1", "months@1", "studentYes@1", "studentNo@1", "disabledYes@1", "name@2"].map((key) => at(seic, key))).toEqual([
        "Tito Moreno",
        "2019",
        "Child",
        "12",
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      expect(["hoh", "noEic"].map((key) => at(f1040("kids-self-only-eic"), key))).toEqual(["X", undefined]);
      expect(["name@1", "name@2"].map((key) => at(formOf(print(golden("eic-self-only-itin-child").input), "SEIC"), key))).toEqual(["Lia Ruiz", undefined]);
      expect(["separate", "livedApart", "noEic"].map((key) => at(f1040("kids-mfs-self-only"), key))).toEqual(["X", "X", undefined]);
      expect(at(formOf(print(golden("kids-mfs-self-only").input), "SEIC"), "name@1")).toBe("Kit Ford");
    });

    it("ticks the box for separated spouses for a written separation agreement too, and only with either answer", () => {
      expect(["separate", "livedApart", "noEic"].map((key) => at(f1040("eic-separation-agreement"), key))).toEqual(["X", "X", undefined]);
      expect(at(formOf(print(golden("eic-separation-agreement").input), "SEIC"), "name@1")).toBe("Kit Ford");
      expect(["separate", "livedApart", "noEic"].map((key) => at(f1040("eic-separate-shared-home"), key))).toEqual(["X", undefined, undefined]);
    });

    it("checks line 27c with a nonresident-alien spouse, and says on Finish and the worksheet that the law may allow the credit (decision O1)", () => {
      const note = expect.stringContaining("so the Form 1040 instructions for line 27a (Nonresident aliens) say you can't take the earned income credit");
      const notes = (name: string, where: "finish" | "worksheet") => notesOf(rules, new Evaluation(rules, golden(name).input), "p1", where);
      // Lived apart all of the last 6 months: the box states that fact, whatever the credit.
      expect(["separate", "livedApart", "noEic"].map((key) => at(f1040("eic-separated-nra-spouse"), key))).toEqual(["X", "X", "X"]);
      expect(notes("eic-separated-nra-spouse", "finish")).toContainEqual(note);
      expect(notes("eic-separated-nra-spouse", "worksheet")).toContainEqual(note);
      // A shared home and no agreement: every source denies it, so no note.
      expect(["hoh", "livedApart", "noEic"].map((key) => at(f1040("kids-married-hoh-nra-child"), key))).toEqual(["X", undefined, "X"]);
      for (const name of ["kids-married-hoh-nra-child", "kids-married-hoh-no-child", "eic-separation-agreement"]) {
        expect(notes(name, "finish"), name).not.toContainEqual(note);
      }
    });

    it("ticks row (5)(a) for a child placed in the year, and prints 7 on Schedule EIC line 6 when they lived with you under 7 months (decision O3)", () => {
      for (const [name, child, months] of [
        ["kids-placed-august", "Remy Cole", "7"],
        ["eic-foster-placed-september", "Jay Wells", "7"],
        ["kids-placed-august-control", "Remy Cole", "12"],
      ] as const) {
        const page1 = f1040(name);
        expect(["hoh", "livedWithYou@1"].map((key) => at(page1, key)), name).toEqual(["X", "X"]);
        const seic = formOf(print(golden(name).input), "SEIC");
        expect(["name@1", "months@1"].map((key) => at(seic, key)), name).toEqual([child, months]);
      }
    });

    it("prints on Schedule EIC line 6 the months a child lived with a filer abroad on December 31 in the United States", () => {
      // With them all year, 9 of the months in the United States: a qualifying child, and line 6 asks for the 9.
      const input = golden("eic-abroad-child-months-in-us").input;
      const child = input.family.dependants[0]!;
      const allYear = { ...input, family: { ...input.family, dependants: [{ ...child, answers: { ...child.answers, monthsWithYou: "12", monthsWithYouInUS: "9" } }] } };
      expect(["name@1", "months@1"].map((key) => at(formOf(print(allYear), "SEIC"), key))).toEqual(["Ben Rowe", "9"]);
    });

    it("checks line 27c where the line 27a instructions say to, after the AGI test, and never with a credit", () => {
      for (const name of [
        "eic-filer-without-ssn-under-limit",
        "kids-married-hoh-no-child",
        "eic-claimable-teen-parent",
        "kids-qc-of-parent",
        "kids-older-sibling",
        "eic-abroad-no-us-home",
        "eic-disabled-adult-qc-of-parent",
      ]) {
        expect(at(f1040(name), "noEic"), name).toBe("X");
      }
      for (const name of ["filer-without-ssn", "eic-foster-placed-half-or-less", "eic-claimable-no-child", "kids-qc-of-parent-refund-only", "eic-no-child"]) {
        expect(at(f1040(name), "noEic"), name).toBeUndefined();
      }
    });

    it("answers lines 4a and 4b for an older brother who is disabled: not younger, so 4a is No and 4b Yes", () => {
      const seic = formOf(print(golden("eic-older-sibling-disabled").input), "SEIC");
      expect(["name@1", "studentYes@1", "studentNo@1", "disabledYes@1"].map((key) => at(seic, key))).toEqual(["Sam Lane", undefined, "X", "X"]);
    });
  });

  it("works out Schedule 8812's rows: the threshold, the reduction and Part II-B", () => {
    const phaseOut = formOf(print(golden("joint-phase-out").input), "S8812");
    expect(["9", "line12Yes"].map((key) => at(phaseOut, key))).toEqual(["400000", "X"]);
    const example = golden("actc-part-ii-b").input;
    const partIIB = formOf(print(example), "S8812");
    const line = (id: string) => new Evaluation(rules, example).line("p1", id).value!.toString();
    expect(["4", "16bChildren", "line20Yes", "21", "23", "25", "26", "27"].map((key) => at(partIIB, key))).toEqual([
      "3",
      "3",
      "X",
      ...["S8812.21", "S8812.21", "S8812.25", "S8812.26", "S8812.27"].map(line),
    ]);
    expect(line("S8812.27")).toBe(Dec.from(golden("actc-part-ii-b").expected.p1!["F1040.28"]!).toString());
  });

  it("works out Forms 8959 and 8960 and Schedule 2", () => {
    const filled = print(golden("single-high-earner").input);
    const f8959 = formOf(filled, "F8959");
    const wages = Dec.from(at(f8959, "1")!);
    expect([at(f8959, "4"), at(f8959, "6"), at(f8959, "20")]).toEqual([wages.toString(), wages.sub(Dec.from("200000")).toString(), wages.toString()]);
    const f8960 = formOf(filled, "F8960");
    const over = Dec.from(at(f8960, "13")!).sub(Dec.from(at(f8960, "14")!));
    expect(at(f8960, "15")).toBe(over.toString());
    expect(at(f8960, "16")).toBe(Dec.min(over, Dec.from(at(f8960, "12")!)).toString());
    expect(at(formOf(filled, "S2"), "21")).toBe(Dec.from(at(f8959, "7")!).add(Dec.from(at(f8960, "17")!)).toString());
  });

  it("prints Form 8960's lines 9b, 9d and 11, the state and local income taxes allocated to investment income (SUG-8957)", () => {
    // SUG-8950's Fix D, its printed lines for D1 and D2: us-2026's f8960-9b-nyc.json and f8960-9b-salt-cap.json a year
    // back, with 2025's limit on state and local taxes ($40,000). The lines are 2026's too, whose golden cases they have
    // (SUG-9168): 2025 has only its printed rows. Rows 9a, 9c and 10 stay blank. Finish's note on line 9b is §D.2's word
    // for word with D1's amounts, and with D2's the words §D.2 gives for the limit.
    const yearBack = (name: string): Golden["input"] => ({ ...(goldenCase(`us-2026/${name}`) as Golden).input, year: 2025 });
    const rows = ["1", "8", "9a", "9b", "9c", "9d", "10", "11", "12", "13", "14", "15", "16", "17"];
    const method =
      'a method the Instructions for Form 8960 name as reasonable ("Reasonable method allocations"). Property taxes on your home aren\'t allocated. You may use another reasonable method';
    for (const [name, printed, note] of [
      [
        "f8960-9b-nyc",
        ["20000", "20000", undefined, "1500", undefined, "1500", undefined, "1500", "18500", "320000", "200000", "120000", "18500", "703"],
        `Form 8960, line 9b: $1,500.00 of the $24,000.00 of state and local income taxes you deducted on Schedule A is allocated to your net investment income, by the ratio of Form 8960 line 8 ($20,000.00) to your AGI ($320,000.00), ${method}`,
      ],
      [
        "f8960-9b-salt-cap",
        ["50000", "50000", undefined, "2962.96", undefined, "2962.96", undefined, "2962.96", "47037.04", "450000", "200000", "250000", "47037.04", "1787.41"],
        `Form 8960, line 9b: $2,962.96 of the $26,666.67 income-tax share of the $40,000.00 of state and local taxes you deducted on Schedule A (line 5e, after the limit) is allocated to your net investment income, by the ratio of Form 8960 line 8 ($50,000.00) to your AGI ($450,000.00), ${method}`,
      ],
    ] as const) {
      const filled = print(yearBack(name));
      const f8960 = formOf(filled, "F8960");
      expect(rows.map((key) => at(f8960, key)), name).toEqual(printed);
      expect(at(formOf(filled, "S2"), "12"), name).toBe(printed.at(-1));
      const notes = notesOf(rules, new Evaluation(rules, yearBack(name)), "p1", "finish");
      expect(notes.filter((each) => each.startsWith("Form 8960, line 9b:")), name).toEqual([note]);
    }
  });

  it("prints Schedule 1 line 8t, New York's line 16 and FTB 3514 lines 15, 16 and 18 for a W-2 pension from a nonqualified plan (SUG-8916 D4, SUG-9157 CA7)", () => {
    // us-2026's w2-box11-nqdc-eic.json and w2-box11-nqdc-new-york.json a year back: box 1's $9,000, all such a pension
    // (box NQ), is on Schedule 1 line 8t, not line 1a, and New York's line 16, not line 1. The lines are 2026's too, whose
    // golden cases they have: 2025 has only its printed rows (Chengjun Yuan's decision, SUG-9798).
    const yearBack = (name: string): Golden["input"] => ({ ...(goldenCase(`us-2026/${name}`) as Golden).input, year: 2025 });
    const federal = print(yearBack("w2-box11-nqdc-eic"));
    expect(["8d", "8t", "9", "10"].map((key) => at(formOf(federal, "S1"), key))).toEqual([undefined, "9000", "9000", "9000"]);
    expect(["1a", "1z", "8", "9", "11a"].map((key) => at(formOf(federal, "F1040"), key))).toEqual([undefined, undefined, "9000", "9000", "9000"]);
    const ny = formOf(print(yearBack("w2-box11-nqdc-new-york")), "IT201");
    expect(["1", "16", "17", "19"].map((key) => at(ny, key))).toEqual([undefined, "9000", "9000", "9000"]);

    // FTB 3514, for a self-employed parent with a California W-2 of $6,000, $4,000 of it such a pension: line 16 is line 13
    // less line 15 (no line 14), and line 18, the business's earned income, is line 19 less line 16.
    const input = structuredClone(golden("ca-self-employed-parent").input);
    input.answers.p1 = { ...input.answers.p1, hasWages: true };
    input.slips.push({ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Former Employer", boxes: { 1: "6000", 3: "2000", 5: "2000", 11: "4000", 15: "CA", 16: "6000", NQ: "4000" } });
    const f3514 = formOf(print(input), "F3514");
    expect(["13", "14", "15", "16", "17", "18", "19"].map((key) => at(f3514, key))).toEqual(["6000", undefined, "4000", "2000", undefined, "20446", "22446"]);
  });

  it("prints the saver's credit on Schedule 3 line 4, in line 8, and names Form 8880 to attach (SUG-8956)", () => {
    // us-2026's f8880-ira-single a year back (Taxi Lead on SUG-8956: 2025's printed row and form to add, no 2025 golden
    // case): $2,000 to a traditional IRA and $300 to an ABLE account, AGI $24,250, which 2025's table rates 20% (over
    // $23,750, not over $25,500): line 7's $2,000 gives $400, under the tax.
    const input = { ...(goldenCase("us-2026/f8880-ira-single") as Golden).input, year: 2025 };
    const s3 = formOf(print(input), "S3");
    expect(["1", "2", "3", "4", "8"].map((key) => at(s3, key))).toEqual([undefined, undefined, undefined, "400", "400"]);
    const toAdd = formsToAdd(rules, new Evaluation(rules, input), "p1").filter(({ form }) => form.startsWith("Form 8880"));
    expect(toAdd.map(({ form }) => form)).toEqual(["Form 8880, Credit for Qualified Retirement Savings Contributions"]);
    expect(toAdd[0]!.why).toContain("on Schedule 3, line 4");
    // Without the contributions there is no credit: the row is blank and no Form 8880 is named.
    const none = structuredClone(input);
    none.answers.p1 = { ...none.answers.p1, hasIraContribution: false, hasSaverContributions: false };
    expect(at(formOf(print(none), "F1040"), "20")).toBeUndefined();
    expect(formsToAdd(rules, new Evaluation(rules, none), "p1").filter(({ form }) => form.startsWith("Form 8880"))).toEqual([]);
  });

  it("prints Schedule CA (540) rows 8tA and 9aA for such a pension, so column A's line 10 adds up (SUG-9912 M3)", () => {
    // ca-hsa-wages, whose HSA prints Schedule CA, with a second California W-2 of $9,000, all such a pension. Line 10
    // adds Section A's lines 1z to 7a, Section B's lines 1 to 7 and line 9a, not line 8t: line 9a is Schedule 1 line 9.
    const input = structuredClone(golden("ca-hsa-wages").input);
    input.slips.push({ id: "p1-w2-1", person: "p1", type: "W2", issuer: "Former Employer", boxes: { 1: "9000", 3: "0", 5: "0", 11: "9000", 15: "CA", 16: "9000", NQ: "9000" } });
    const sca = formOf(print(input), "SCA540");
    expect(["1aA", "1zA", "8tA", "9aA", "10A"].map((key) => at(sca, key))).toEqual(["70000", "70000", "9000", "9000", "79000"]);
  });

  it("prints Schedule CA (540) line 4, column C, keeps line 7's column C for taxes, and adds federal Schedule A when only California itemizes (SUG-9149)", () => {
    // us-2026's ca-hsa-medical-with-schedule-a a year back: $900 of federal Schedule A line 4 in column A, the $6,000
    // more of HSA-paid medical expenses in column C (line 17's column C), and nothing over the SALT limit on lines 5e
    // and 7. The federal return takes the standard deduction, so Schedule A is there only for California, with the box
    // that says so ticked.
    const yearBack = (name: string): Golden["input"] => ({ ...(goldenCase(`us-2026/${name}`) as Golden).input, year: 2025 });
    const filled = print(yearBack("ca-hsa-medical-with-schedule-a"));
    expect(filled.map((each) => each.form.id)).toEqual(["F1040", "S1", "SA", "F8889", "F540", "SCA540"]);
    const sca = formOf(filled, "SCA540");
    expect(["notItemizedFederal", "1", "3", "p5:4A", "p5:4C", "5aB", "5eC", "7C", "p6:17A", "p6:17B", "17C", "18"].map((key) => at(sca, key))).toEqual([
      "X",
      "6000",
      "5100",
      "900",
      "6000",
      "2500",
      undefined,
      undefined,
      "3400",
      "2500",
      "6000",
      "6900",
    ]);
    expect(["1", "4", "5a", "17"].map((key) => at(formOf(filled, "SA"), key))).toEqual(["6000", "900", "2500", "3400"]);
    // Taking California's standard deduction too, neither Schedule A nor Part II of Schedule CA is printed.
    const standard = print(yearBack("ca-hsa-medical-still-standard"));
    expect(standard.map((each) => each.form.id)).not.toContain("SA");
    expect(at(formOf(standard, "SCA540"), "p5:4C")).toBeUndefined();
  });

  it("writes Form 8863's decimals as a digit and three more, and fills page 2 for a dependant when no adult is a student", () => {
    const f8863 = formOf(print(golden("education-aotc-child").input), "F8863");
    expect(["6", "6digits", "line7NoRefund", "17", "names2"].map((key) => at(f8863, key))).toEqual(["1", "000", undefined, undefined, "Dana Wells"]);
    expect(["student@1", "line23No@1", "line24Yes@1", "line25No@1", "line26No@1", "27@1", "28@1", "29@1", "30@1", "31@1"].map((key) => at(f8863, key))).toEqual([
      "Sam Wells",
      "X",
      "X",
      "X",
      "X",
      "4000",
      "2000",
      "500",
      "2500",
      undefined,
    ]);
    expect(at(f8863, "student")).toBeUndefined();
  });

  it("fills page 2 of Form 8863 for the spouse, leaves lines 23 to 26 for a lifetime learning credit, and asks a page 2 for each other student", () => {
    const example = golden("education-joint-phase-out");
    const f8863 = formOf(print(example.input), "F8863");
    expect(["6", "6digits", "17", "17digits", "11"].map((key) => at(f8863, key))).toEqual(["0", "429", "0", "429", "10000"]);
    expect(["student", "spouseStudent", "line23No", "27", "31", "student@1"].map((key) => at(f8863, key))).toEqual([undefined, "Mia Park", undefined, undefined, "8000", undefined]);
    expect(formsToAdd(rules, new Evaluation(rules, example.input), "p1").map(({ form }) => form)).toEqual(["Form 8863, page 2, for each other student"]);
    expect(formsToAdd(rules, new Evaluation(rules, golden("education-aotc-child").input), "p1")).toEqual([]);
  });

  it("ticks Form 8863's line 7 box for a young student with no refundable credit, and fills their own page 2", () => {
    const f8863 = formOf(print(golden("education-young-no-refund").input), "F8863");
    expect(["line7NoRefund", "7", "8", "9", "student", "27", "28", "29", "30"].map((key) => at(f8863, key))).toEqual([
      "X",
      "2250",
      undefined,
      "2250",
      "Kit Young",
      "3000",
      "1000",
      "250",
      "2250",
    ]);
  });

  it("prints no Form 8863 for a student whose credit doesn't count: no number for the student or the filers, or a claimable filer's child", () => {
    for (const name of [
      "education-aotc-student-no-tin",
      "education-aotc-filer-no-tin",
      "education-aotc-filer-no-tin-dependant",
      "education-joint-aotc-spouse-no-tin",
      "education-joint-llc-spouse-student-no-tin",
      "education-claimable-filer-child-aotc",
    ]) {
      const example = golden(name);
      expect(print(example.input).map((each) => each.form.id), name).not.toContain("F8863");
      expect(formsToAdd(rules, new Evaluation(rules, example.input), "p1").map(({ form }) => form), name).not.toContain("Form 8863, page 2, for each other student");
    }
  });

  it("fills page 2 of Form 8863 only for a student whose credit counts, and asks no copy for one whose credit doesn't", () => {
    const student = (name: string, birthDate: string) => ({
      id: "d1",
      name,
      birthDate,
      answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, fullTimeStudent: true, studentExpenses: "5000", studentCredit: "llc", releasedToOther: false },
    });
    // education-joint-llc-spouse-student-no-tin with a dependant at college with an SSN: the spouse's own courses count
    // for nothing (no number), so page 2 is the dependant's, and there is no other student.
    const joint = golden("education-joint-llc-spouse-student-no-tin").input;
    joint.family.dependants = [student("Ada Lindqvist", "2005-03-03")];
    const jointForm = formOf(print(joint), "F8863");
    expect(["10", "student", "spouseStudent", "student@1", "31@1"].map((key) => at(jointForm, key))).toEqual(["5000", undefined, undefined, "Ada Lindqvist", "5000"]);
    expect(formsToAdd(rules, new Evaluation(rules, joint), "p1").map(({ form }) => form)).not.toContain("Form 8863, page 2, for each other student");
    // education-llc-filer-no-tin-dependant with courses of your own, and no number: page 2 is still the dependant's alone.
    const own = golden("education-llc-filer-no-tin-dependant").input;
    Object.assign(own.answers.p1!, { educationExpenses: "2000", educationCredit: "llc" });
    const ownForm = formOf(print(own), "F8863");
    expect(["10", "student", "student@1", "31@1"].map((key) => at(ownForm, key))).toEqual(["5000", undefined, "Eli Pratt", "5000"]);
    expect(formsToAdd(rules, new Evaluation(rules, own), "p1").map(({ form }) => form)).not.toContain("Form 8863, page 2, for each other student");
  });

  /** A golden case with the wages of the W-2 of the person preparing (boxes 1, 5 and 16) changed. */
  function withWages(name: string, wages: string): Golden["input"] {
    const input = structuredClone(golden(name).input);
    Object.assign(input.slips.find((slip) => slip.person === "p1" && slip.type === "W2")!.boxes, { 1: wages, 5: wages, 16: wages });
    return input;
  }

  it("writes FTB 3514's decimals (lines 26, 27, 37 and 38) as the whole part before FTB's printed point and the two digits after it", () => {
    // 3514, lines 25 to 28: the earned income over $27,425, divided by 100 and times $21.71, each to two decimal places
    // without rounding; line 28 is $1,189 less line 27, to the dollar. Line 26's whole part is 0 when under 1, as the
    // form's other boxes before its printed point (lines 29 and 40) ask for one digit. The Foster Youth Tax Credit's
    // lines 36 to 39 are the same for one claimant.
    for (const [wages, reduced] of [
      ["29000", ["1575", "15", "75", "341", "93", "847"]],
      ["28995", ["1570", "15", "70", "340", "84", "848"]],
      ["28010", ["585", "5", "85", "127", "00", "1062"]],
      ["27468", ["43", "0", "43", "9", "33", "1180"]],
      ["27426", ["1", "0", "01", "0", "21", "1189"]],
    ] as const) {
      for (const [name, keys] of [
        ["ca-joint-young-children", ["25", "26", "26digits", "27", "27digits", "28"]],
        ["ca-foster-youth", ["36", "37", "37digits", "38", "38digits", "39"]],
      ] as const) {
        const f3514 = formOf(print(withWages(name, wages)), "F3514");
        expect(keys.map((key) => at(f3514, key)), `${name}, $${wages}`).toEqual(reduced);
        // Each decimal's whole part is an amount of the form, its digits after the point a count of two digits.
        for (const key of [keys[1], keys[3]]) expect(f3514.amounts.find((amount) => amount.key === key)?.value.isInteger(), key).toBe(true);
        for (const key of [keys[2], keys[4]]) expect(f3514.marks.find((mark) => mark.key === key)?.kind, key).toBe("count");
      }
    }
    // Only the credit claimed is written: a young child's return leaves Part IX (lines 34 to 39) blank, and a foster
    // youth's Part VII (lines 23 to 28), at the same earned income.
    const young = formOf(print(withWages("ca-joint-young-children", "29000")), "F3514");
    expect(["34", "35", "36", "37", "37digits", "38", "38digits", "39"].map((key) => at(young, key))).toEqual(Array(8).fill(undefined));
    const foster = formOf(print(withWages("ca-foster-youth", "29000")), "F3514");
    expect(["34", "35"].map((key) => at(foster, key))).toEqual(["29000", "1189"]);
    expect(["23", "25", "26", "26digits", "27", "27digits", "28"].map((key) => at(foster, key))).toEqual(Array(7).fill(undefined));
    // At $27,425 or less nothing is reduced: lines 25 to 27 and 36 to 38 stay blank.
    for (const [name, keys] of [
      ["ca-joint-young-children", ["25", "26", "26digits", "27", "27digits", "28"]],
      ["ca-foster-youth", ["36", "37", "37digits", "38", "38digits", "39"]],
    ] as const) {
      for (const input of [golden(name).input, withWages(name, "27425")]) {
        const f3514 = formOf(print(input), "F3514");
        expect(keys.map((key) => at(f3514, key)), name).toEqual([undefined, undefined, undefined, undefined, undefined, "1189"]);
      }
    }
  });

  it("writes a two-claimant Foster Youth reduction on FTB 3514's line 38 the same way: line 37 times $43.42, cut to the cent once", () => {
    // Both spouses claiming the Foster Youth Tax Credit: line 38 is line 37 times $43.42 to two decimals, not rounded, and
    // not twice one claimant's line 37 times $21.71, each cut. At $27,440 line 37 is 0.15: 6.513 is 6.51, where twice 3.25
    // (3.2565) would be 6.50. At $32,668 line 37 is 52.43: 2,276.5106 is 2,276.51, where twice 1,138.25 would be 2,276.50.
    for (const [name, written] of [
      ["ca-foster-youth-joint-both-27440", ["0", "15", "6", "51", "2371"]],
      ["ca-foster-youth-joint-both-32668", ["52", "43", "2276", "51", "101"]],
    ] as const) {
      const f3514 = formOf(print(golden(name).input), "F3514");
      expect(["37", "37digits", "38", "38digits", "39"].map((key) => at(f3514, key)), name).toEqual(written);
    }
    // At $29,000 line 37 is 15.75 and line 38 683.86 (683.865 cut), written as 683 before FTB's printed point and 86
    // after it.
    const couple = withWages("ca-foster-youth", "29000");
    couple.people.push({ id: "p2", name: "Kai Diaz", role: "spouse", birthDate: "2002-08-08", province: "CA", residentAllYear: true });
    couple.family = { maritalStatus: "married", dependants: [], filingStatus: "joint" };
    const { caFullYearCoverage: _coverage, caUseTax: _useTax, caPaidRent: _rent, ...theirs } = couple.answers.p1!;
    couple.answers.p2 = { ...theirs, hasWages: false };
    const f3514 = formOf(print(couple), "F3514");
    expect(["37", "37digits", "38", "38digits"].map((key) => at(f3514, key))).toEqual(["15", "75", "683", "86"]);
    expect(f3514.amounts.find((amount) => amount.key === "38")?.value.isInteger()).toBe(true);
    expect(f3514.marks.find((mark) => mark.key === "38digits")?.kind).toBe("count");
  });

  it("lists FTB 3514 Part III's qualifying children youngest first, and only those with a number FTB 3514 counts (SUG-9157 CA5)", () => {
    // ca-joint-young-children with $20,000 and four children, entered at 12, 10, 8 and 2: a child under 6 must be listed
    // under Child 1, 2 or 3 (3514 Booklet, Step 3 and Step 8 notes), so the youngest come first and the oldest, entered
    // first, is on no line. Three children give the most credit, and the Young Child Tax Credit is for Dee.
    const four = withWages("ca-joint-young-children", "20000");
    const child = four.family.dependants[0]!;
    four.family.dependants = [
      ["Ann", "2013-01-10"],
      ["Bo", "2015-02-11"],
      ["Cy", "2017-03-12"],
      ["Dee", "2023-04-13"],
    ].map(([first, birthDate], index) => ({ ...structuredClone(child), id: `d${index + 1}`, name: `${first} Ruiz`, birthDate: birthDate! }));
    const f3514 = formOf(print(four), "F3514");
    expect(["firstName@1", "firstName@2", "firstName@3", "lastName@1"].map((key) => at(f3514, key))).toEqual(["Dee", "Cy", "Bo", "Ruiz"]);
    expect(at(f3514, "28")).toBe("1189");

    // us-2026's cases a year back. Pip, with an ATIN, isn't a qualifying child (line 7): Part III is blank, and FTB 3514
    // still prints for the credit without one. Without an SSN or ITIN for you, or for your spouse filing jointly, there
    // is no credit and no FTB 3514 (Step 1 b).
    const yearBack = (name: string): Golden["input"] => ({ ...(goldenCase(`us-2026/${name}`) as Golden).input, year: 2025 });
    const atin = formOf(print(yearBack("ca-eitc-child-atin")), "F3514");
    expect(["20", "28", "firstName@1", "lastName@1"].map((key) => at(atin, key))).toEqual(["259", undefined, undefined, undefined]);
    for (const name of ["ca-eitc-filer-no-number", "ca-eitc-joint-spouse-no-number"]) {
      expect(print(yearBack(name)).map((each) => each.form.id), name).not.toContain("F3514");
    }
  });

  /**
   * ca-foster-youth as a joint return with Kai Diaz, 22, who has no W-2: Jay (the person preparing, the first name on
   * Form 540) and Kai each say whether they were in California foster care at 13 or older (`null`: not asked, as someone
   * over 25 isn't). Either can be born on another day.
   */
  function fosterCouple(you: boolean | null, spouse: boolean | null, born: { you?: string; spouse?: string } = {}): Golden["input"] {
    const couple = structuredClone(golden("ca-foster-youth").input);
    couple.people.push({ id: "p2", name: "Kai Diaz", role: "spouse", birthDate: born.spouse ?? "2003-08-08", province: "CA", residentAllYear: true });
    if (born.you) couple.people[0]!.birthDate = born.you;
    couple.family = { maritalStatus: "married", dependants: [], filingStatus: "joint" };
    const { caFullYearCoverage: _coverage, caUseTax: _useTax, caPaidRent: _rent, fosterYouth: _foster, ...theirs } = couple.answers.p1!;
    couple.answers.p1 = you === null ? { ...theirs, caFullYearCoverage: _coverage!, caUseTax: _useTax!, caPaidRent: _rent! } : { ...couple.answers.p1!, fosterYouth: you };
    couple.answers.p2 = spouse === null ? { ...theirs, hasWages: false } : { ...theirs, hasWages: false, fosterYouth: spouse };
    return couple;
  }

  /** Who claims the Foster Youth Tax Credit on the person preparing's return (california.yaml), each line's value and status. */
  const CLAIMS = ["CAL.fosterYouthSelf", "CAL.fosterYouthSpouse", "CAL.fosterYouthBoth"];
  function claims(input: Golden["input"]): string[] {
    const evaluation = new Evaluation(rules, input);
    return CLAIMS.map((id) => {
      const line = evaluation.line("p1", id);
      return `${line.value?.toString()} ${line.status}`;
    });
  }

  it("marks FTB 3514's line 31 for each person who claims the Foster Youth Tax Credit, and leaves lines 32 and 33 to them", () => {
    // 3514 Booklet, Step 10, line 31: "You must check the box that applies to you (either Primary Taxpayer or
    // Spouse/RDP) to claim the credit … If you and your spouse/RDP both qualify for the credit, you each must check the
    // box that applies to you." 31a is the primary taxpayer, "My name is the first name listed on this return": the
    // person preparing, whose name Form 540 lists first; 31b the spouse on a joint return.
    const PART_IX = ["31a", "31b", "34", "35", "39"];
    for (const [about, input, marked] of [
      ["one claimant", golden("ca-foster-youth").input, ["X", undefined, "14000", "1189", "1189"]],
      ["joint, the person preparing claims", fosterCouple(true, false), ["X", undefined, "14000", "1189", "1189"]],
      ["joint, the spouse claims", fosterCouple(false, true), [undefined, "X", "14000", "1189", "1189"]],
      ["joint, the spouse claims; the person preparing, 30, isn't asked", fosterCouple(null, true, { you: "1995-01-01" }), [undefined, "X", "14000", "1189", "1189"]],
      ["joint, both claim", fosterCouple(true, true), ["X", "X", "14000", "2378", "2378"]],
      ["joint, both say yes, but the spouse is 26", fosterCouple(true, true, { spouse: "1999-08-08" }), ["X", undefined, "14000", "1189", "1189"]],
      ["joint, the person preparing claims; the spouse, 30, isn't asked", fosterCouple(true, null, { spouse: "1995-08-08" }), ["X", undefined, "14000", "1189", "1189"]],
    ] as const) {
      const f3514 = formOf(print(input), "F3514");
      expect(PART_IX.map((key) => at(f3514, key)), about).toEqual(marked);
      // The boxes come from the one line of who claims it that is 1, worked out in full.
      const which = marked[0] && marked[1] ? 2 : marked[0] ? 0 : 1;
      expect(claims(input), about).toEqual(CLAIMS.map((_, index) => `${index === which ? 1 : 0} complete`));
      // Form 540 lists the person preparing first, and the spouse on the line below it.
      const f540 = formOf(print(input), "F540");
      expect(["firstName", "spouseFirstName"].map((key) => at(f540, key)), about).toEqual(input.people.length === 2 ? ["Jay", "Kai"] : ["Jay", undefined]);
    }
    // Without the credit (line 39 is 0), line 31 stays blank: no one claims it (a young child's return), or the person
    // who was in foster care is 26 (FTB 3514 still prints, for the California EITC).
    const aged = structuredClone(golden("ca-foster-youth").input);
    aged.people[0]!.birthDate = "1999-07-07";
    for (const [about, input] of [
      ["a young child's return", golden("ca-joint-young-children").input],
      ["a claimant of 26", aged],
      ["joint, neither claims", fosterCouple(false, false)],
    ] as const) {
      const f3514 = formOf(print(input), "F3514");
      expect(PART_IX.map((key) => at(f3514, key)), about).toEqual(Array(5).fill(undefined));
      expect(claims(input), about).toEqual(["0 complete", "0 complete", "0 complete"]);
    }
    // Filing separately, neither spouse gets the California EITC, so neither gets the Foster Youth Tax Credit: no FTB 3514
    // is printed on either return.
    const separate = fosterCouple(true, true);
    separate.family.filingStatus = "separate";
    separate.answers.p2 = { ...golden("ca-foster-youth").input.answers.p1!, fosterYouth: true };
    separate.slips.push({ ...structuredClone(separate.slips[0]!), id: "p2-w2-0", person: "p2" });
    const evaluation = new Evaluation(rules, separate);
    for (const id of ["p1", "p2"]) {
      expect(evaluation.line(id, "CAL.ownFosterYouth").value?.toString(), id).toBe("1");
      expect(fillForms(rules, evaluation, id, personalFacts(evaluation.input, id)).map((each) => each.form.id), id).not.toContain("F3514");
    }
  });

  it("never fills FTB 3514's line 32 or line 33: a name in foster care and the consent are each claimant's own", () => {
    // Line 32 (the name while in foster care, only when it differs from the return's) and line 33 (each claimant's
    // consent for the California Department of Social Services to confirm their eligibility, or else proof attached)
    // have no place on the form for Taxi to write in.
    const f3514 = rules.forms.get("F3514")!;
    expect(f3514.fields.map((field) => field.key).filter((key) => /^3[23]/.test(key))).toEqual([]);
    for (const input of [golden("ca-foster-youth").input, fosterCouple(true, true), fosterCouple(false, true)]) {
      const filled = formOf(print(input), "F3514");
      expect([...filled.amounts, ...filled.marks].map((each) => each.key).filter((key) => /^3[1-3]/.test(key))).toEqual(
        ["31a", "31b"].filter((key) => at(filled, key) === "X"),
      );
    }
  });

  it("marks line 31 in a golden case only where the return's own claimant gets the Foster Youth Tax Credit, and says the same on the worksheet", () => {
    // The worksheet's note on Part IX (states.yaml, California's notes) names the boxes Taxi checked: its line is the one
    // of who claims it that is 1, from which line 31's boxes are checked too.
    const california = rules.states.find((state) => state.code === "CA")!;
    const noteOf = (line: string) => california.notes.find((note) => note.line === line)!.text;
    const claimed = new Set<string>();
    for (const file of goldenNames("us-2025").map((name) => `${name}.json`)) {
      const example = golden(file.replace(/\.json$/, ""));
      const evaluation = new Evaluation(rules, example.input);
      const joint = example.input.family.maritalStatus === "married" && example.input.family.filingStatus === "joint";
      const own = (id: string | undefined) => (id ? (evaluation.line(id, "CAL.ownFosterYouth").value?.eq(Dec.ONE) ?? false) : false);
      // Each return printed: the person preparing's, and on separate returns the spouse's own, where they are the first
      // name on Form 540.
      for (const person of example.input.people.filter((each) => each.role === "self" || !joint)) {
        const other = example.input.people.find((each) => each.id !== person.id)?.id;
        const credit = evaluation.line(person.id, "F3514.39").value?.gt(Dec.ZERO) ?? false;
        const f3514 = fillForms(rules, evaluation, person.id, personalFacts(evaluation.input, person.id, { joint })).find((each) => each.form.id === "F3514");
        const marked = ["31a", "31b"].filter((key) => f3514 && at(f3514, key) === "X");
        expect(marked, `${file}, ${person.role}`).toEqual([...(credit && own(person.id) ? ["31a"] : []), ...(credit && joint && own(other) ? ["31b"] : [])]);
        const note = { "31a": "CAL.fosterYouthSelf", "31b": "CAL.fosterYouthSpouse", "31a 31b": "CAL.fosterYouthBoth" }[marked.join(" ")];
        if (note) claimed.add(note);
        // Less the note on the bonds California doesn't tax (CAL.territoryNote, test/engine/territory-bond-interest.test.ts).
        const notes = stateToDo(california, joint, (id) => evaluation.line(person.id, id).value).slice(1).filter((text) => text !== noteOf("CAL.territoryNote"));
        expect(notes, `${file}, ${person.role}`).toEqual(note ? [noteOf(note)] : []);
      }
    }
    // The golden cases have each: the person preparing only, the spouse only (ca-foster-youth-joint-spouse-27440) and both.
    expect([...claimed].sort()).toEqual(["CAL.fosterYouthBoth", "CAL.fosterYouthSelf", "CAL.fosterYouthSpouse"]);
  });

  it("names Schedule B to fill in yourself when the taxable interest is more than $1,500", () => {
    const example = golden("single-high-earner");
    const evaluation = new Evaluation(rules, example.input);
    const interest = evaluation.line("p1", "F1040.2b").value!;
    expect(formsToAdd(rules, evaluation, "p1").map(({ form }) => form)).toEqual(
      interest.gt(Dec.from("1500")) ? ["Schedule B (Form 1040), Interest and Ordinary Dividends"] : [],
    );
    const small = golden("single-wages-interest");
    expect(formsToAdd(rules, new Evaluation(rules, small.input), "p1")).toEqual([]);
  });

  it("fills Schedule D's line 1a and 8a cells and ticks, and Form 1040's line 7 when it has no Schedule D", () => {
    const sd = formOf(print(golden("capital-gains-broker-joint").input), "SD");
    expect(["1aD", "1aE", "1aH", "8aD", "8aE", "8aH", "13", "16", "qofNo", "line17Yes", "line20Yes", "line17No"].map((key) => at(sd, key))).toEqual([
      "20000", "15000", "5000", "50000", "30000", "20000", "1000", "26000", "X", "X", "X", undefined,
    ]);
    const loss = formOf(print(golden("capital-loss-separate").input), "SD");
    expect(["7", "14", "15", "16", "21", "line17No", "line22No"].map((key) => at(loss, key))).toEqual(["-6000", "2000", "-2000", "-8000", "1500", "X", "X"]);
    expect(at(formOf(print(golden("capital-loss-separate").input), "F1040"), "7a")).toBe("-1500");
    const noSchedule = formOf(print(golden("dividends-qualified-single").input), "F1040");
    expect(["3a", "3b", "7a", "noScheduleD", "2a"].map((key) => at(noSchedule, key))).toEqual(["3000", "4000", "500", "X", "200"]);
  });

  it("ticks the rollover boxes and leaves 4a and 5a out when the whole distribution is taxable", () => {
    const f1040 = formOf(print(golden("retirees-joint").input), "F1040");
    expect(["4a", "4b", "iraRollover", "5a", "5b", "pensionRollover", "6a"].map((key) => at(f1040, key))).toEqual([
      "70000", "20000", "X", "45000", "30000", "X", "36000",
    ]);
    const early = print(golden("early-distribution").input);
    expect(["4a", "4b"].map((key) => at(formOf(early, "F1040"), key))).toEqual([undefined, "10000"]);
    expect(["8", "line8NoForm"].map((key) => at(formOf(early, "S2"), key))).toEqual(["1000", "X"]);
  });

  it("fills Form 6251 with Part III, and Schedule 2's AMT lines", () => {
    const filled = print(golden("amt-private-activity-bonds").input);
    const f6251 = formOf(filled, "F6251");
    expect(["2g", "13", "20", "23", "30", "33"].map((key) => at(f6251, key))).toEqual([
      "400000", "30000", "519250", undefined, "14150", "15850",
    ]);
    expect(at(f6251, "11")).toBe(at(formOf(filled, "S2"), "2"));
    expect(at(formOf(filled, "F1040"), "17")).toBe(at(f6251, "11"));
  });

  it("fills Form 8889 for the person with the HSA, with its coverage box", () => {
    const filled = print(golden("ira-spouse-covered-joint").input);
    expect(filled.map((each) => each.form.id)).not.toContain("F8889S");
    const f8889 = formOf(filled, "F8889");
    expect(["family", "selfOnly", "2", "7", "8", "9", "12", "13"].map((key) => at(f8889, key))).toEqual([
      "X", undefined, "6000", "1000", "9550", "2000", "7550", "6000",
    ]);
  });

  it("fills both spouses' Forms 8889 with the family limit shared: Family ticked for both, half each on line 6 or the split agreed", () => {
    // Ari has family coverage and Bea self-only: both tick Family, the $8,550 is on lines 3 and 5 for each, line 6 is
    // each one's share, and line 7 only Ari's, at 57 (8889 instructions, lines 1, 3, 6 and 7).
    const rows = ["family", "selfOnly", "2", "3", "5", "6", "7", "8", "9", "11", "12", "13"];
    const equal = print(golden("hsa-joint-family-and-self-only").input);
    expect(rows.map((key) => at(formOf(equal, "F8889"), key))).toEqual(["X", undefined, "3500", "8550", "8550", "4275", "1000", "5275", "1500", "1500", "3775", "3500"]);
    expect(rows.map((key) => at(formOf(equal, "F8889S"), key))).toEqual(["X", undefined, "3000", "8550", "8550", "4275", undefined, "4275", "500", "500", "3775", "3000"]);
    const agreed = print(golden("hsa-joint-agreed-split").input);
    expect(rows.map((key) => at(formOf(agreed, "F8889"), key))).toEqual(["X", undefined, "5500", "8550", "8550", "6000", "1000", "7000", "1500", "1500", "5500", "5500"]);
    expect(rows.map((key) => at(formOf(agreed, "F8889S"), key))).toEqual(["X", undefined, "2000", "8550", "8550", "2550", undefined, "2550", "500", "500", "2050", "2000"]);
    // Filing separately, Ari's own Form 8889 is the same.
    expect(rows.map((key) => at(formOf(print(golden("hsa-separate-family-and-self-only").input), "F8889"), key))).toEqual(rows.map((key) => at(formOf(equal, "F8889"), key)));
  });

  it("fills Form 8889 for whoever must file one: payroll only, money only taken out, and the $1,000 at 55 on line 3 (SUG-7232)", () => {
    const partI = ["selfOnly", "family", "2", "3", "5", "6", "7", "8", "9", "11", "12", "13"];
    const partII = ["14a", "14b", "14c", "15", "16", "17b"];
    // Pat: only box 12, code W ($3,000), self-only all year. Nothing to deduct, so line 13 is blank.
    const pat = formOf(print(golden("hsa-payroll-only-single").input), "F8889");
    expect(partI.map((key) => at(pat, key))).toEqual(["X", undefined, undefined, "4300", "4300", "4300", undefined, "4300", "3000", "3000", "1300", undefined]);
    // Dana: nothing put in, $2,400 taken out for medical expenses. Part I blank, Part II with line 16 "-0-".
    const dana = formOf(print(golden("hsa-distribution-only-single").input), "F8889");
    expect(partI.map((key) => at(dana, key))).toEqual(partI.map(() => undefined));
    expect(partII.map((key) => at(dana, key))).toEqual(["2400", undefined, "2400", "2400", "0", undefined]);
    // Opal, 58 and single: $4,300 + $1,000 on line 3, line 7 blank.
    const opal = formOf(print(golden("hsa-single-catch-up-line-3").input), "F8889");
    expect(partI.map((key) => at(opal, key))).toEqual(["X", undefined, "4000", "5300", "5300", "5300", undefined, "5300", "1300", "1300", "4000", "4000"]);
    expect(partII.map((key) => at(opal, key))).toEqual(partII.map(() => undefined));
    // Married at 57 with self-only coverage, sharing nothing (the Figures' T12): the $1,000 on line 3, line 7 blank.
    const couple = golden("hsa-joint-family-and-self-only").input;
    couple.answers.p1!.hsaCoverage = "self";
    const ari = formOf(print(couple), "F8889");
    expect(["selfOnly", "family", "3", "5", "6", "7", "8"].map((key) => at(ari, key))).toEqual(["X", undefined, "5300", "5300", "5300", undefined, "5300"]);
  });

  it("fills Schedule A when the return itemizes, and ticks line 12b for a spouse filing separately who itemizes", () => {
    const sa = formOf(print(golden("itemized-joint").input), "SA");
    expect(["5a", "5b", "5c", "5e", "8a", "11", "12", "17", "1", "4"].map((key) => at(sa, key))).toEqual([
      "12000", "9000", "400", "21400", "19000", "5000", "400", "45800", "10000", undefined,
    ]);
    const kim = golden("itemized-separate-salt").input;
    const theirs = fillForms(rules, new Evaluation(rules, kim), "p2", personalFacts(kim, "p2"));
    expect(at(formOf(theirs, "F1040"), "spouseItemizes")).toBe("X");
    expect(at(formOf(theirs, "SA"), "17")).toBe("3250");
  });
});

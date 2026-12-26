import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Fix B's three care-credit cases (incident SUG-8918: C1, C4 and C6; SUG-8920's figures, items 6, 9 and 10a), refused
// for 2026 until #140 (SUG-8922) fixes them in the shared care rules (SCOPE.careFixB, rules/us/2026/care.yaml). Each is
// refused, named, and keeps the year from printing; the return next to it on the right side of the boundary is worked
// out. When #140 merges, this file and SCOPE.careFixB go, and #140's cases take their place.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput };

/** What stands between the person's return and its printing (Finish's "Before you file"), every slip confirmed. */
const blockersOf = (input: EngineInput, personId = "p1"): string[] => {
  const result = new Evaluation(rules, input).result();
  const person = result.people.find((each) => each.personId === personId)!;
  const other = result.people.find((each) => each.personId !== personId);
  const slips = input.slips.map((slip) => ({ id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1 }) as Slip);
  const spouse = other ? { name: "Spouse", result: other, joint: input.family.filingStatus === "joint" } : undefined;
  return printBlockers({ rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips }, person, spouse).map((each) => each.text);
};

/** The case with its first dependant's answers and birth date changed. */
const withChild = (name: string, answers: Record<string, string | boolean>, birthDate?: string): EngineInput => {
  const { input } = structuredClone(golden(name));
  const child = input.family.dependants[0]!;
  child.answers = { ...child.answers, ...answers };
  if (birthDate) child.birthDate = birthDate;
  return input;
};

/** The joint case with the spouse's months as a student or not able to care for themselves. */
const withMonths = (months: number): EngineInput => {
  const { input } = structuredClone(golden("care-student-spouse"));
  input.answers.p2 = { ...input.answers.p2, studentOrDisabledMonths: String(months) };
  return input;
};

const NUMBER = /has no social security number, ITIN or ATIN on this return/;
const MONTHS = /were a full-time student or not able to care for yourselves in 2026:/;
const JANUARY_1 = /was born on January 1, 2013/;

/** Refused once, on the estimate and among what keeps the year from printing, with the credit not worked out. */
const expectRefused = (input: EngineInput, words: RegExp) => {
  const evaluation = new Evaluation(rules, input);
  const reasons = evaluation.result().people[0]!.unhandled.filter((text) => words.test(text));
  expect(reasons).toHaveLength(1);
  expect(evaluation.line("p1", "F1040.24").value).toBeNull();
  expect(blockersOf(input).filter((text) => words.test(text))).toHaveLength(1);
};

/** Not refused for this, and the credit worked out: `id` is `value`. */
const expectWorkedOut = (input: EngineInput, id: string, value: string) => {
  const evaluation = new Evaluation(rules, input);
  expect(evaluation.result().people[0]!.unhandled.join("\n")).not.toMatch(new RegExp(`${NUMBER.source}|${MONTHS.source}|${JANUARY_1.source}`));
  expect(evaluation.line("p1", id).value?.toString()).toBe(value);
  expect(blockersOf(input)).toEqual([]);
};

describe("Fix B's care-credit cases, refused for 2026 until #140", () => {
  it("C1: refuses a qualifying person with no number that Form 2441 can count", () => {
    expectWorkedOut(golden("care-one-child").input, "S3.2", "1110");
    expectRefused(withChild("care-one-child", { hasSSN: false, dependantTin: "none" }), NUMBER);
    // An ITIN or an ATIN counts, and so does an ITIN applied for with this return for a dependent it lists.
    for (const dependantTin of ["itin", "atin", "applying", "renewing", "ssn"]) expectWorkedOut(withChild("care-one-child", { hasSSN: false, dependantTin }), "S3.2", "1110");
  });

  it("C1: refuses an ITIN applied for a qualifying person the return doesn't list as a dependent", () => {
    // Grace Park, a parent who can't care for themselves, isn't a dependent here (Form 2441's Qualifying Person 3a).
    const { input } = golden("care-parent-who-cant-care");
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "F2441.2").value?.toString()).toBe("1");
    expect(evaluation.result().people[0]!.unhandled.join("\n")).not.toMatch(NUMBER);
    const parent = (dependantTin: string): EngineInput => {
      const copy = structuredClone(input);
      copy.family.dependants[0]!.answers = { ...copy.family.dependants[0]!.answers, hasSSN: false, dependantTin };
      return copy;
    };
    expectRefused(parent("applying"), NUMBER);
    expectRefused(parent("none"), NUMBER);
    expect(new Evaluation(rules, parent("itin")).result().people[0]!.unhandled.join("\n")).not.toMatch(NUMBER);
  });

  it("C4: refuses a spouse's months as a student or not able to care for themselves, which 2026's one answer can't tell apart", () => {
    // 1 to 4 months as a student count for nothing (Fix B: from 5); a disabled month makes the spouse a qualifying person
    // (Fix B refuses it); and 4 months as a student with 2 disabled would be 6 (SUG-8920 item 9: line 5 is 2 × $500).
    for (const months of [1, 4, 5, 6, 12]) expectRefused(withMonths(months), MONTHS);
    expectWorkedOut(withMonths(0), "F2441.5", "0");
  });

  it("refuses none of them without care counted for the credit", () => {
    const refusals = new RegExp(`${NUMBER.source}|${MONTHS.source}|${JANUARY_1.source}`);
    const all = (input: EngineInput) => {
      const copy = structuredClone(input);
      for (const each of copy.family.dependants) each.answers = { ...each.answers, hasSSN: false, dependantTin: "none" };
      copy.family.dependants[0]!.birthDate = "2013-01-01";
      return copy;
    };
    const months = all(withMonths(4));
    const noCare = structuredClone(months);
    noCare.answers.p1 = { ...noCare.answers.p1, paidForCare: false };
    const nothingCounted = structuredClone(months);
    for (const each of nothingCounted.family.dependants) each.answers = { ...each.answers, careExpenses: "0" };
    for (const input of [noCare, nothingCounted]) expect(new Evaluation(rules, input).result().people[0]!.unhandled.join("\n")).not.toMatch(refusals);
    // With care, all three.
    const reasons = new Evaluation(rules, months).result().people[0]!.unhandled.join("\n");
    for (const words of [NUMBER, MONTHS, JANUARY_1]) expect(reasons).toMatch(words);
  });

  it("C6: refuses a child born on January 1, 13 years before the year's end, and works out January 2", () => {
    expectRefused(withChild("care-one-child", {}, "2013-01-01"), JANUARY_1);
    const january2 = new Evaluation(rules, withChild("care-one-child", {}, "2013-01-02"));
    expect(january2.line("p1", "F2441.2").value?.toString()).toBe("1");
    expect(january2.result().people[0]!.unhandled.join("\n")).not.toMatch(JANUARY_1);
    // 12 at the year's end, born on January 1: under 13 all year.
    expect(new Evaluation(rules, withChild("care-one-child", {}, "2014-01-01")).result().people[0]!.unhandled.join("\n")).not.toMatch(JANUARY_1);
  });

  it("is 2026's only: 2025's rules don't refuse them", () => {
    expect(rulesFor("us", 2025)!.lines.has("SCOPE.careFixB")).toBe(false);
    expect(rules.lines.has("SCOPE.careFixB")).toBe(true);
  });
});

// Fix B's California and New York parts (#140's FTB 3506 and IT-216 number rules, Chengjun Yuan's answers on SUG-9142
// and SUG-9064), refused for 2026 until #140 is carried into states/ca/ and states/ny/ (CALSCOPE.careFixB and
// NYSCOPE.careFixB; Taxi Lead's decision on SUG-10487, option a). Deliberate interim refusals, wider than #140: California
// refuses a household #140 works out for the other children, and a person with no care of their own; New York refuses
// where #140 gives its credit as 0 with a note (an ITIN applied for, or no number; an ATIN, #140 refuses too). When #140
// is carried, these cases become #140's.
const CA_APPLYING = /California's form FTB 3506 counts a qualifying person only with an ITIN already issued/;
const NY_NUMBER = /New York's credit for child and dependent care may need a social security number or an ITIN already issued/;
const STATE_REFUSALS = new RegExp(`${CA_APPLYING.source}|${NY_NUMBER.source}|${NUMBER.source}`);

/** The case with its first person's answers changed (`p2`, the spouse filing jointly, with `person`). */
const withPerson = (name: string, answers: Record<string, string | boolean>, person = "p1"): EngineInput => {
  const { input } = structuredClone(golden(name));
  input.answers[person] = { ...input.answers[person], ...answers };
  return input;
};

/** The case with a second child, `answers` theirs, who lived with them all year as the first did. */
const withSecondChild = (name: string, answers: Record<string, string | boolean>): EngineInput => {
  const { input } = structuredClone(golden(name));
  const first = input.family.dependants[0]!;
  input.family.dependants.push({ ...structuredClone(first), id: "d9", name: "Second Child", birthDate: "2020-06-06", answers: { ...first.answers, ...answers } });
  return input;
};

/** Refused once on the state return (its total tax, `id`, not worked out), named among what keeps the year from printing; the federal return is still worked out. */
const expectStateRefused = (input: EngineInput, words: RegExp, id: string) => {
  const evaluation = new Evaluation(rules, input);
  expect(evaluation.result().people[0]!.unhandled.filter((text) => words.test(text))).toHaveLength(1);
  expect(evaluation.line("p1", id).value).toBeNull();
  expect(evaluation.line("p1", "F1040.24").value).not.toBeNull();
  expect(blockersOf(input).filter((text) => words.test(text))).toHaveLength(1);
};

/** Not refused for a number, and the state credit worked out: `id` is `value`. */
const expectStateWorkedOut = (input: EngineInput, id: string, value: string) => {
  const evaluation = new Evaluation(rules, input);
  expect(evaluation.result().people[0]!.unhandled.join("\n")).not.toMatch(STATE_REFUSALS);
  expect(evaluation.line("p1", id).value?.toString()).toBe(value);
  expect(blockersOf(input)).toEqual([]);
};

describe("Fix B's California and New York number rules, refused for 2026 until #140 is carried", () => {
  it("California: refuses a qualifying person whose ITIN is applied for, and works out an ATIN", () => {
    expectStateWorkedOut(golden("ca-hoh-care").input, "F3506.12", "452");
    // A listed dependent applying for an ITIN counts for Form 2441 (federal credit 1,050), not for FTB 3506 (SUG-9142).
    const applying = withChild("ca-hoh-care", { hasSSN: false, dependantTin: "applying" });
    expectStateRefused(applying, CA_APPLYING, "F540.64");
    expect(new Evaluation(rules, applying).line("p1", "S3.2").value?.toString()).toBe("1050");
    for (const dependantTin of ["atin", "itin", "renewing", "ssn"]) expectStateWorkedOut(withChild("ca-hoh-care", { hasSSN: false, dependantTin }), "F3506.12", "452");
  });

  it("California: refuses a household with one child applying, the one with care or the one without, where #140 counts the other", () => {
    expectStateWorkedOut(golden("ca-hoh-care-one-of-two-children").input, "F3506.12", "903");
    expectStateRefused(withChild("ca-hoh-care-one-of-two-children", { hasSSN: false, dependantTin: "applying" }), CA_APPLYING, "F540.64");
    const second = structuredClone(golden("ca-hoh-care-one-of-two-children").input);
    second.family.dependants[1]!.answers = { ...second.family.dependants[1]!.answers, hasSSN: false, dependantTin: "applying" };
    expect(second.family.dependants[1]!.answers.careExpenses).toBe("0");
    expectStateRefused(second, CA_APPLYING, "F540.64");
  });

  it("California: refuses a child applying with dependent care benefits (Part III), as #140 does", () => {
    expectStateWorkedOut(golden("ca-care-benefits-over-5000").input, "F3506.12", "109");
    expectStateRefused(withChild("ca-care-benefits-over-5000", { hasSSN: false, dependantTin: "applying" }), CA_APPLYING, "F540.64");
  });

  it("New York: refuses a qualifying individual whose ITIN is applied for or who has an ATIN, and works out one being renewed", () => {
    expectStateWorkedOut(golden("ny-nyc-hoh-care").input, "IT216.14", "1598");
    for (const dependantTin of ["applying", "atin"]) expectStateRefused(withChild("ny-nyc-hoh-care", { hasSSN: false, dependantTin }), NY_NUMBER, "IT201.62");
    for (const dependantTin of ["renewing", "itin", "ssn"]) expectStateWorkedOut(withChild("ny-nyc-hoh-care", { hasSSN: false, dependantTin }), "IT216.14", "1598");
    // A second child with none of their own care still counts on IT-216, line 1.
    expect(new Evaluation(rules, withSecondChild("ny-nyc-hoh-care", { careExpenses: "0" })).result().people[0]!.unhandled.join("\n")).not.toMatch(STATE_REFUSALS);
    expectStateRefused(withSecondChild("ny-nyc-hoh-care", { careExpenses: "0", hasSSN: false, dependantTin: "applying" }), NY_NUMBER, "IT201.62");
  });

  it("California: refuses none over FTB 3506's federal AGI limit of $100,000, where the credit is 0 anyway", () => {
    const over = withChild("ca-hoh-care", { hasSSN: false, dependantTin: "applying" });
    for (const box of ["1", "5", "16"]) over.slips[0]!.boxes[box] = "120000";
    const evaluation = new Evaluation(rules, over);
    expect(evaluation.line("p1", "F540.13").value?.toString()).toBe("120000");
    expect(evaluation.result().people[0]!.unhandled.join("\n")).not.toMatch(STATE_REFUSALS);
    expect(evaluation.line("p1", "F3506.12").value?.toString()).toBe("0");
    expect(evaluation.line("p1", "F540.64").value).not.toBeNull();
  });

  it("California: refuses a second child applying with none of their own care", () => {
    expectStateRefused(withSecondChild("ca-hoh-care", { careExpenses: "0", hasSSN: false, dependantTin: "applying" }), CA_APPLYING, "F540.64");
  });

  it("New York: refuses you, or your spouse filing jointly, with an ITIN applied for or no number, as #140's 2025 rule reads them", () => {
    for (const tin of ["applying", "none"]) expectStateRefused(withPerson("ny-nyc-hoh-care", { hasValidSSN: false, tin }), NY_NUMBER, "IT201.62");
    for (const tin of ["renewing", "itin", "ssn"]) expectStateWorkedOut(withPerson("ny-nyc-hoh-care", { hasValidSSN: false, tin }), "IT216.14", "1598");
    // The joint case, with the spouse's answers to the care benefits carried from 2025 and forward to 2027, which only
    // Finish asks for (the golden case leaves them out).
    const spouse = (answers: Record<string, string | boolean>) =>
      withPerson("ny-care-credit-2026-joint", { careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", ...answers }, "p2");
    expectStateWorkedOut(spouse({}), "IT216.14", "1750");
    for (const tin of ["applying", "none"]) expectStateRefused(spouse({ hasValidSSN: false, tin }), NY_NUMBER, "IT201.62");
    expectStateWorkedOut(spouse({ hasValidSSN: false, tin: "renewing" }), "IT216.14", "1750");
  });

  it("refuses none of them without care paid", () => {
    const noCare = (input: EngineInput) => {
      input.answers.p1 = { ...input.answers.p1, paidForCare: false };
      return input;
    };
    for (const input of [
      noCare(withChild("ca-hoh-care", { hasSSN: false, dependantTin: "applying" })),
      noCare(withChild("ny-nyc-hoh-care", { hasSSN: false, dependantTin: "atin" })),
      noCare(withPerson("ny-nyc-hoh-care", { hasValidSSN: false, tin: "applying" })),
    ])
      expect(new Evaluation(rules, input).result().people[0]!.unhandled.join("\n")).not.toMatch(STATE_REFUSALS);
  });

  it("is 2026's only: 2025's rules don't refuse them", () => {
    for (const id of ["CALSCOPE.careFixB", "NYSCOPE.careFixB"]) {
      expect(rulesFor("us", 2025)!.lines.has(id)).toBe(false);
      expect(rules.lines.has(id)).toBe(true);
    }
  });
});

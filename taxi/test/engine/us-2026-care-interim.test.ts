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

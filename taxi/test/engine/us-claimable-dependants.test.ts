import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCases, goldenInput } from "../support/golden.ts";

// The Dependents exception for someone who can be claimed (incident SUG-9532; figures SUG-11293, revision 2, on
// SUG-9533's): they claim dependants when the person who can claim them needn't file and files nothing or only to get
// back tax withheld or estimated tax paid (draft Instructions for Form 1040 (2026), Dependents, Step 2, question 4 and
// Step 4, question 5; Pub. 501, Dependent Taxpayer Test, Exception). US.claimsDependants asks claimerRefundOnly only
// where it changes the return: of a claimable filer not filing jointly whose return has a dependant (Taxi Lead, SUG-9533
// Q1 (a) and Q2). The amounts are the golden cases'; this file checks who is asked.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => goldenInput(`us-2026/${name}`);
const evaluate = (input: EngineInput) => new Evaluation(rules, input);
const line = (input: EngineInput, id: string, personId = "p1") => evaluate(input).line(personId, id).value?.toString() ?? null;
const asked = (input: EngineInput, personId = "p1") => evaluate(input).result().people.find((each) => each.personId === personId)!.questions;
const missing = (input: EngineInput, personId = "p1") =>
  evaluate(input).result().people.find((each) => each.personId === personId)!.missing.map((item) => item.question);
const dependantAsked = (input: EngineInput) => evaluate(input).result().dependants[0]!.questions;
/** A golden case with the person's claimerRefundOnly answered as given, or not at all. */
const withClaimer = (name: string, claimerRefundOnly?: boolean, personId = "p1") => {
  const input = golden(name);
  delete input.answers[personId]!.claimerRefundOnly;
  if (claimerRefundOnly !== undefined) input.answers[personId]!.claimerRefundOnly = claimerRefundOnly;
  return input;
};

describe("a filer who can be claimed, and their dependants (incident SUG-9532)", () => {
  it("asks a claimable filer not filing jointly with a dependant about the person who can claim them, before a relative's own tests", () => {
    // hoh-claimable-filer-relative-refund-only (P3): single, claimable, with her brother of 20 as a qualifying relative.
    // Unanswered, it is asked first: none of the brother's own tests is asked until it is (Form W-7's mailing note reads
    // the gate before them, DEP.w7Sent).
    const unanswered = withClaimer("hoh-claimable-filer-relative-refund-only");
    expect(missing(unanswered)).toContain("claimerRefundOnly");
    expect(line(unanswered, "US.claimsDependants")).toBeNull();
    for (const id of ["grossIncome", "supportedByYou", "citizenOrResident", "filedJointReturn", "paidOwnSupport", "hasSSN"]) {
      expect(dependantAsked(unanswered), id).not.toContain(id);
    }
    // No: she claims no one, so the brother isn't asked his gross income or who supported him (N3), and she is Single.
    const no = withClaimer("hoh-claimable-filer-relative-refund-only", false);
    expect(dependantAsked(no)).not.toContain("grossIncome");
    expect(dependantAsked(no)).not.toContain("supportedByYou");
    expect(["US.claimsDependants", "US.hoh", "S8812.14"].map((id) => line(no, id))).toEqual(["0", "0", "0"]);
    // Yes: his tests are asked, and he makes her head of household with the credit for other dependents.
    const yes = withClaimer("hoh-claimable-filer-relative-refund-only", true);
    expect(dependantAsked(yes)).toEqual(expect.arrayContaining(["grossIncome", "supportedByYou"]));
    expect(["US.claimsDependants", "US.hoh", "S8812.14"].map((id) => line(yes, id))).toEqual(["1", "1", "500"]);
    // Line 12a stays checked either way.
    for (const input of [no, yes]) expect(line(input, "US.claimable")).toBe("1");
  });

  it("never asks it of a joint return with a dependant where a spouse can be claimed, which claims no one", () => {
    // kids-joint-claimable-spouse (J1): the wife can be claimed; the couple and their baby, with neither spouse answering.
    const joint = withClaimer("kids-joint-claimable-spouse", undefined, "p2");
    delete joint.answers.p1!.claimerRefundOnly;
    for (const personId of ["p1", "p2"]) {
      expect(asked(joint, personId)).not.toContain("claimerRefundOnly");
      expect(line(joint, "US.claimsDependants", personId)).toBe("0");
    }
    expect(line(joint, "F1040.28")).toBe("0");
  });

  it("doesn't ask it for the dependants of a return that has none", () => {
    // kids-claimable-parent-refund-only (P1) without her baby: at 20 she can't take the earned income credit without a
    // qualifying child either, so nothing asks it. (Fix A still asks it for that credit at 25 to 64:
    // us-2025.test.ts, "bars someone who can be claimed only without a qualifying child".)
    const alone = withClaimer("kids-claimable-parent-refund-only");
    alone.family.dependants = [];
    expect(asked(alone)).not.toContain("claimerRefundOnly");
    expect(line(alone, "US.claimsDependants")).toBe("0");
    // With the baby it is asked, and a Yes gives the additional child tax credit.
    expect(missing(withClaimer("kids-claimable-parent-refund-only"))).toContain("claimerRefundOnly");
    expect(line(withClaimer("kids-claimable-parent-refund-only", true), "F1040.28")).toBe("375");
    expect(line(withClaimer("kids-claimable-parent-refund-only", false), "F1040.28")).toBe("0");
  });

  it("doesn't ask it of someone who can't be claimed", () => {
    const unclaimable = withClaimer("kids-claimable-parent-refund-only");
    unclaimable.answers.p1!.canBeClaimed = false;
    expect(asked(unclaimable)).not.toContain("claimerRefundOnly");
    expect(line(unclaimable, "US.claimsDependants")).toBe("1");
  });

  it("asks none of a dependant's own questions while it is unanswered that a No wouldn't, on any golden return", () => {
    // A condition that tests the gate and then a dependant's line with `and` or `or` reads that line while the gate is
    // missing (engine/evaluate.ts), and so asks the dependant's own tests beside claimerRefundOnly: the care credit's
    // note on a missing number, the notes for a filer with no number, Utah's at-home parent credit, and lines such as
    // DEP.listed that the gate leaves missing. Each golden return with a dependant, not filed jointly, is made one whose
    // filer can be claimed: what it asks of a dependant before the answer, a No asks too.
    const early: string[] = [];
    for (const year of [2025, 2026]) {
      const yearRules = rulesFor("us", year)!;
      for (const { name, golden } of goldenCases(`us-${year}`)) {
        const { input } = golden;
        if (!input.family.dependants?.length || (input.family.maritalStatus === "married" && input.family.filingStatus === "joint")) continue;
        const dependants = (claimerRefundOnly?: boolean) => {
          const each = structuredClone(input);
          each.answers.p1 = { ...each.answers.p1, canBeClaimed: true };
          delete each.answers.p1.claimerRefundOnly;
          if (claimerRefundOnly !== undefined) each.answers.p1.claimerRefundOnly = claimerRefundOnly;
          return new Evaluation(yearRules, each).result().dependants;
        };
        const no = dependants(false);
        for (const dependant of dependants()) {
          const asked = no.find((each) => each.dependantId === dependant.dependantId)?.questions ?? [];
          const extra = dependant.questions.filter((id) => !asked.includes(id));
          if (extra.length > 0) early.push(`us-${year}/${name} ${dependant.dependantId}: ${extra.join(", ")}`);
        }
      }
    }
    expect(early).toEqual([]);
  }, 120_000);
});

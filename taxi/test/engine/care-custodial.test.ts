import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The custodial parent's rule for the care credit (IRC 21(e)(5); Reg. §1.21-1(b)(5); 2441 instructions, Special rule
// for children of divorced or separated parents or parents who live apart), in the shared rules 2026 has from 2025
// (rules/us/2025/care.yaml): a child under 13, or who can't care for themselves, whose parents live apart is the
// qualifying person of their custodial parent only. Fix 1 counts a child you released to their other parent
// (DEP.releasedAway), as the golden case az-care-custodial-under-half shows; fix 2 asks careSpecialRule. The amounts are
// SUG-9738 §3's worked expectations: a single filer with $45,000 of wages and $2,500 of care for a child of 6, a credit
// of $875 and Arizona's line X of $1,625. Taxi Lead added on SUG-6859 that a child released to you never counts.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const evaluate = (input: EngineInput) => new Evaluation(rules, input);
const lines = (input: EngineInput) => {
  const evaluation = evaluate(input);
  return Object.fromEntries(["F2441.2", "F2441.11", "AZOS.X"].map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
};
const asked = (input: EngineInput) => evaluate(input).result().dependants[0]!.questions;
const missing = (input: EngineInput) => evaluate(input).result().dependants[0]!.missing.map((item) => item.question);
/** What the filer's return refuses, and what stands between it and its printing (Finish's "Before you file"). */
const refused = (input: EngineInput) => {
  const filer = evaluate(input).result().people.find((each) => each.personId === "p1")!;
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const blockers = printBlockers({ rules: rules as RuleSet, issues: [], answers: input.answers, slips }, filer).map((blocker) => blocker.text);
  return { unhandled: filer.unhandled, blockers };
};
/** The filer's child of 6 (az-care-custodial-under-half), not released either way, with these answers. */
const child = (answers: Record<string, unknown>) => {
  const input = golden("az-care-custodial-under-half");
  const dependant = input.family.dependants[0]!;
  dependant.answers = { ...dependant.answers, releasedToOther: false, ...answers } as typeof dependant.answers;
  return input;
};
const COUNTED = { "F2441.2": "1", "F2441.11": "875", "AZOS.X": "1625" };
const NOT_COUNTED = { "F2441.2": "0", "F2441.11": "0", "AZOS.X": "0" };

describe("the custodial parent's rule for the care credit (IRC 21(e)(5))", () => {
  it("counts a child you released to their other parent, whatever the months they lived with you (fix 1)", () => {
    // The golden case: 5 months with you, a grandparent had custody 4, and you released the claim on Form 8332.
    const released = golden("az-care-custodial-under-half");
    expect(lines(released)).toEqual(COUNTED);
    // Fix 1 needs no answer: careSpecialRule isn't asked of them.
    expect(asked(released)).not.toContain("careSpecialRule");
    // At 14, able to care for themselves, they don't count.
    released.family.dependants[0]!.birthDate = "2012-06-06";
    expect(lines(released)["F2441.2"]).toBe("0");
  });

  it("asks a child with you less than all year whether the rule applies, and counts them only for their custodial parent (fix 2)", () => {
    // With you 5 months, not released: you, their custodial parent, count them.
    expect(asked(child({ monthsWithYou: "5", careSpecialRule: "you" }))).toContain("careSpecialRule");
    expect(lines(child({ monthsWithYou: "5", careSpecialRule: "you" }))).toEqual(COUNTED);
    // The rule doesn't apply: as before, 5 months aren't more than half the year.
    expect(lines(child({ monthsWithYou: "5", careSpecialRule: "no" }))).toEqual(NOT_COUNTED);
    // With you 8 months, their parents having separated in June, and their other parent had more nights after it: the
    // other parent is their custodial parent, so you don't count them, where the rules before gave $875 and $1,625. A
    // release of the claim to you changes nothing: Taxi doesn't ask it of a child who lived with you more than half the
    // year, and asks this instead.
    const noncustodial = child({ monthsWithYou: "8", careSpecialRule: "other" });
    expect(asked(noncustodial)).toContain("careSpecialRule");
    expect(asked(noncustodial)).not.toContain("releasedToYou");
    expect(lines(noncustodial)).toEqual(NOT_COUNTED);
    // Born in March, with you 7 months and then with their other parent after their parents divorced: more than half
    // their life with you counts as all year for the qualifying child's tests, but not here, as they weren't with you
    // every month since their birth (Codex's review).
    const newborn = child({ monthsWithYou: "7", careSpecialRule: "other" });
    newborn.family.dependants[0]!.birthDate = "2026-03-03";
    expect(asked(newborn)).toContain("careSpecialRule");
    expect(lines(newborn)).toEqual(NOT_COUNTED);
    // With you every month since their birth, they count, unasked.
    const withYouSinceBirth = child({ monthsWithYou: "10" });
    withYouSinceBirth.family.dependants[0]!.birthDate = "2026-03-03";
    expect(asked(withYouSinceBirth)).not.toContain("careSpecialRule");
    expect(lines(withYouSinceBirth)).toEqual(COUNTED);
    // Until it is answered, the return waits for it: no default.
    const unanswered = child({ monthsWithYou: "5" });
    expect(evaluate(unanswered).result().dependants[0]!.missing.map((item) => item.question)).toContain("careSpecialRule");
  });

  it("counts the child of a custodial parent who can be claimed as someone else's dependent (situation 2)", () => {
    // With you all year, and you can be claimed: the rules before dropped them, as you can't claim dependants.
    const claimable = child({ monthsWithYou: "12", careSpecialRule: "you" });
    claimable.answers.p1 = { ...claimable.answers.p1, canBeClaimed: true, claimedAsDependent: false };
    expect(asked(claimable)).toContain("careSpecialRule");
    expect(lines(claimable)).toEqual(COUNTED);
    // Not the custodial parent, or the rule doesn't apply: still not counted.
    claimable.family.dependants[0]!.answers = { ...claimable.family.dependants[0]!.answers, careSpecialRule: "no" };
    expect(lines(claimable)).toEqual(NOT_COUNTED);
  });

  it("asks it only of your child under 13, or who can't care for themselves, with care paid for them", () => {
    // With you all year, on a return that can claim dependants: they count as before, unasked.
    const allYear = child({ monthsWithYou: "12" });
    expect(asked(allYear)).not.toContain("careSpecialRule");
    expect(lines(allYear)).toEqual(COUNTED);
    // No care paid for.
    const noCare = child({ monthsWithYou: "5" });
    noCare.answers.p1 = { ...noCare.answers.p1, paidForCare: false };
    expect(asked(noCare)).not.toContain("careSpecialRule");
    // A grandchild: only a parent can be the custodial parent.
    expect(asked(child({ monthsWithYou: "5", relationship: "descendant" }))).not.toContain("careSpecialRule");
    // 14 and able to care for themselves.
    const older = child({ monthsWithYou: "5" });
    older.family.dependants[0]!.birthDate = "2012-06-06";
    expect(asked(older)).not.toContain("careSpecialRule");
    // 14 and unable to care for themselves: asked, and counted for their custodial parent.
    const disabled = child({ monthsWithYou: "5", cantCareForSelf: true, careSpecialRule: "you" });
    disabled.family.dependants[0]!.birthDate = "2012-06-06";
    expect(lines(disabled)).toEqual(COUNTED);
  });

  it("never counts a child their other parent released to you (Taxi Lead, SUG-6859)", () => {
    // Taxi asks about a release to you of a child who lived with you 6 months or less (DEP.othersChildTest): unable
    // to care for themselves, they are still the other parent's qualifying person only, and careSpecialRule isn't asked.
    const releasedToYou = child({
      monthsWithYou: "5",
      releasedToYou: "form8332",
      parentsApart: true,
      parentsCustody: true,
      supportedByYou: true,
      cantCareForSelf: true,
      placedInYear: "no",
    });
    const evaluation = evaluate(releasedToYou);
    expect(evaluation.line("d1", "DEP.releasedToYou").value?.toString()).toBe("1");
    expect(evaluation.line("d1", "DEP.careSpecialRule").value?.toString()).toBe("-1");
    expect(asked(releasedToYou)).not.toContain("careSpecialRule");
    expect(lines(releasedToYou)).toEqual(NOT_COUNTED);
  });
});

// The rule's "any other taxpayer" (IRC 21(e)(5): the custodial parent's qualifying individual, "and not ... of any other
// taxpayer"; Taxi Lead's answer on SUG-6859): a grandchild, niece or nephew, brother or sister, or foster child whose
// parents live apart counts only for their custodial parent. Taxi refuses it rather than leave them off line 2, whose
// amounts no figures work out yet (follow-up: exclusion).
const REFUSAL =
  "Someone you entered as your grandchild, niece or nephew, brother or sister, or foster child, or as your stepchild while you don't file jointly with their parent, whose parents live apart, counts for the credit for child care only for their custodial parent (the special rule for children of divorced or separated parents, Form 2441): Taxi doesn't work out the credit without them yet";

describe("a grandchild, brother or sister, or foster child the custodial parent's rule applies to", () => {
  /** The child of 6 with you all year, as this relationship, with these answers. */
  const relative = (relationship: string, answers: Record<string, unknown> = {}) => child({ relationship, monthsWithYou: "12", ...answers });

  it.each([["descendant"], ["sibling"], ["foster"]])("asks of a %s who counts for the credit, and refuses yes, stopping the printing", (relationship) => {
    const applies = relative(relationship, { careSpecialRuleApplies: true });
    expect(asked(applies)).toContain("careSpecialRuleApplies");
    expect(asked(applies)).not.toContain("careSpecialRule");
    expect(refused(applies).unhandled).toContain(REFUSAL);
    expect(refused(applies).blockers).toContain(REFUSAL);
    // No: they count as before.
    const doesnt = relative(relationship, { careSpecialRuleApplies: false });
    expect(refused(doesnt).unhandled).not.toContain(REFUSAL);
    expect(refused(doesnt).blockers).not.toContain(REFUSAL);
    expect(lines(doesnt)).toEqual(COUNTED);
    // Until it is answered, the return waits for it: no default.
    expect(missing(relative(relationship))).toContain("careSpecialRuleApplies");
  });

  it("refuses it in 2025 too, whose own scope line 2026 replaces", () => {
    const rules2025 = rulesFor("us", 2025)!;
    const input = structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025", "care-one-child.json"), "utf8")) as { input: EngineInput }).input);
    const dependant = input.family.dependants[0]!;
    dependant.answers = { ...dependant.answers, relationship: "descendant", careSpecialRuleApplies: true } as typeof dependant.answers;
    expect(new Evaluation(rules2025, input).result().people[0]!.unhandled).toContain(REFUSAL);
    dependant.answers = { ...dependant.answers, careSpecialRuleApplies: false } as typeof dependant.answers;
    const evaluation = new Evaluation(rules2025, input);
    expect(evaluation.result().people[0]!.unhandled).not.toContain(REFUSAL);
    expect(evaluation.line("p1", "F2441.2").value?.toString()).toBe("1");
  });

  it("asks it of one who can't care for themselves, at any age", () => {
    const disabled = relative("sibling", { cantCareForSelf: true, careSpecialRuleApplies: true });
    disabled.family.dependants[0]!.birthDate = "2012-06-06";
    expect(refused(disabled).unhandled).toContain(REFUSAL);
  });

  it("asks it only where they would count on Form 2441, line 2", () => {
    // Your child: the custodial parent's own question decides (DEP.careSpecialRule).
    expect(asked(child({ monthsWithYou: "12" }))).not.toContain("careSpecialRuleApplies");
    expect(asked(child({ monthsWithYou: "5", careSpecialRule: "you" }))).not.toContain("careSpecialRuleApplies");
    // With you 5 months, a grandchild isn't your qualifying child, so doesn't count anyway.
    const halfYear = relative("descendant", { monthsWithYou: "5" });
    expect(asked(halfYear)).not.toContain("careSpecialRuleApplies");
    expect(lines(halfYear)).toEqual(NOT_COUNTED);
    // With no number, they are off line 2 anyway (and Part III's own refusal reads them, DEP.careNoTin).
    const noNumber = relative("descendant", { hasSSN: false, dependantTin: "none" });
    expect(asked(noNumber)).not.toContain("careSpecialRuleApplies");
    expect(lines(noNumber)).toEqual(NOT_COUNTED);
    // No care paid for.
    const noCare = relative("descendant");
    noCare.answers.p1 = { ...noCare.answers.p1, paidForCare: false };
    expect(asked(noCare)).not.toContain("careSpecialRuleApplies");
    // 14 and able to care for themselves.
    const older = relative("descendant");
    older.family.dependants[0]!.birthDate = "2012-06-06";
    expect(asked(older)).not.toContain("careSpecialRuleApplies");
    // Another relative, a parent or someone unrelated can only be your qualifying relative, whose support you paid over
    // half of, so their parents didn't: counted, unasked.
    for (const relationship of ["relative", "parent", "none"]) {
      const other = relative(relationship, { cantCareForSelf: true });
      expect(asked(other)).not.toContain("careSpecialRuleApplies");
      expect(lines(other)).toEqual(COUNTED);
    }
  });
});

// A stepparent who doesn't file jointly with their stepchild's parent is "any other taxpayer" too (IRC 21(e)(5)): filing
// separately or as a married head of household, treated as unmarried for the care credit, they count a stepchild
// (relationship child) today whichever of no and you they answer. careSpecialRule's fourth answer refuses it (Taxi
// Lead, SUG-6859). A stepchild with them all year isn't asked, as for any child on a return that can claim dependants.
describe("a stepparent not filing jointly with their stepchild's parent", () => {
  /** Filing separately, apart from their spouse the last 6 months: their child of 6 (2026 care-separate-living-apart). */
  const separate = (answers: Record<string, unknown>) => {
    const input = golden("care-separate-living-apart");
    const dependant = input.family.dependants[0]!;
    dependant.answers = { ...dependant.answers, ...answers } as typeof dependant.answers;
    return input;
  };
  const line2 = (input: EngineInput) => evaluate(input).line("p1", "F2441.2").value?.toString();

  it("refuses a stepchild with them less than all year when the rule applies, stopping the printing", () => {
    const stepchild = separate({ monthsWithYou: "8", careSpecialRule: "stepparent" });
    expect(asked(stepchild)).toContain("careSpecialRule");
    expect(refused(stepchild).unhandled).toContain(REFUSAL);
    expect(refused(stepchild).blockers).toContain(REFUSAL);
    // Their parent, the custodial parent, counts them as before.
    const parent = separate({ monthsWithYou: "8", careSpecialRule: "you" });
    expect(refused(parent).unhandled).not.toContain(REFUSAL);
    expect(line2(parent)).toBe("1");
  });

  it("doesn't refuse a stepchild who wouldn't count anyway", () => {
    // With them 5 months, not their qualifying child.
    const stepchild = separate({ monthsWithYou: "5", careSpecialRule: "stepparent", releasedToYou: "no", livedWithOther: "no", placedInYear: "no" });
    expect(refused(stepchild).unhandled).not.toContain(REFUSAL);
    expect(line2(stepchild)).toBe("0");
  });
});


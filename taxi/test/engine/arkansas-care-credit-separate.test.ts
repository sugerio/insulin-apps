import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase } from "../support/golden.ts";

// Arkansas's 2026 child care credit (Form AR2441 lines 6 to 10, Form AR1000F line 35) on Filing Status 5 (SUG-14144, from
// SUG-14096's finding F1): AR2441 gives no credit to a filer on Filing Status 5 who isn't treated as unmarried, whose federal
// Form 2441 keeps line 6 and gives no credit only on line 11. A separate return treated as unmarried keeps it, filed as
// head of household (Filing Status 3) or, for a qualifying person who isn't their own child, separately (Filing Status 5);
// so do a married head of household through a nonresident-alien spouse (route (i), Filing Status 3) and a joint federal
// return. The golden case ar-care-credit-separate-living-together has the return's lines.

const rules = rulesFor("us", 2026)!;
type Answers = Record<string, string | boolean>;

/** The golden case of Filing Status 5 living with the spouse, with some of p1's answers changed. */
function separate(answers: Answers = {}): EngineInput {
  const { input } = goldenCase("us-2026/ar-care-credit-separate-living-together") as { input: EngineInput };
  return { ...input, answers: { ...input.answers, p1: { ...input.answers.p1, ...answers } } };
}

/** The input with p1's W-2 boxes and the child's answers changed. */
function withCare(input: EngineInput, boxes: Record<string, string>, child: Answers): EngineInput {
  return {
    ...input,
    slips: input.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip)),
    family: { ...input.family, dependants: input.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, ...child } })) },
  };
}

const lines = (input: EngineInput, ids: string[]) => {
  const evaluation = new Evaluation(rules, input);
  return Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
};
const person = (input: EngineInput) => new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!;

/** The federal public benefit's answers (Schedule 3-A), which a return with an earned income credit is asked. */
const publicBenefit = { wantsPublicBenefit: "yes", publicBenefitEligible: "yes" };
const credit = ["AR.careAllowed", "AR.careRegular", "AR.careLow", "AR2441.6", "AR2441.8", "AR2441.9", "AR2441.10", "AR1000F.35"];

describe("Arkansas's 2026 child care credit on Filing Status 5 (Form AR2441)", () => {
  it("gives none on Filing Status 5 not treated as unmarried, on either tax table, though the federal line 6 is kept", () => {
    const input = separate();
    expect(lines(input, ["US.separate", "US.careUnmarried", "AR.status", "F2441.6", "F2441.11"])).toEqual({
      "US.separate": "1",
      "US.careUnmarried": "0",
      "AR.status": "5",
      "F2441.6": "3000",
      "F2441.11": "0",
    });
    expect(lines(input, credit)).toEqual({
      "AR.careAllowed": "0",
      "AR.careRegular": "0",
      "AR.careLow": "0",
      "AR2441.6": "0",
      "AR2441.8": "0",
      "AR2441.9": "0",
      "AR2441.10": "0",
      "AR1000F.35": "0",
    });
    expect(lines(input, ["AR1000F.37", "AR1000F.38", "AR1000F.50"])).toEqual({ "AR1000F.37": "58", "AR1000F.38": "1134", "AR1000F.50": "266" });
    expect([person(input).unhandled, person(input).missing]).toEqual([[], []]);
  });

  it("gives none with $2,000 of dependent care benefits, whose exclusion and R-AR10 don't change", () => {
    const input = withCare(separate({ careBenefitsOverPlanOrInWages: false }), { "10": "2000" }, { careAccountPaid: "2000" });
    const result = person(input);
    expect([result.unhandled, result.missing]).toEqual([[], []]);
    expect(lines(input, ["F2441.25", "F2441.26", "AR1000F.8"])).toEqual({ "F2441.25": "2000", "F2441.26": "0", "AR1000F.8": "45000" });
    expect(lines(input, ["AR2441.6", "AR2441.10", "AR1000F.35", "AR1000F.38"])).toEqual({ "AR2441.6": "0", "AR2441.10": "0", "AR1000F.35": "0", "AR1000F.38": "1134" });
  });

  it("keeps it on a separate return treated as unmarried, which Taxi files as head of household (Filing Status 3)", () => {
    // Lived apart the last 6 months and paid more than half the cost of the home: the earned income credit it then opens
    // asks whether the child is another's qualifying child, of one disallowed before, and the federal public benefit
    // (Schedule 3-A).
    const input = separate({ livedApartLastSixMonths: true, qualifyingChildOfOther: "no", priorDisallowedEic: false, hasSaverContributions: false, ...publicBenefit });
    expect(person(input).missing).toEqual([]);
    expect(lines(input, ["US.hoh", "US.careUnmarried", "AR.status"])).toEqual({ "US.hoh": "1", "US.careUnmarried": "1", "AR.status": "3" });
    // $3,000 at .20 (federal AGI $45,000), 20% of it.
    expect(lines(input, ["AR.careAllowed", "AR2441.6", "AR2441.8", "AR2441.9", "AR2441.10", "AR1000F.35"])).toEqual({
      "AR.careAllowed": "1",
      "AR2441.6": "3000",
      "AR2441.8": "0.2",
      "AR2441.9": "600",
      "AR2441.10": "120",
      "AR1000F.35": "120",
    });
  });

  it("keeps it on Filing Status 5 treated as unmarried, living apart with a grandchild, who makes no head of household", () => {
    // Head of household needs the home of one's own child; the care credit's test, any qualifying person's (26 USC
    // §21(e)(4)). The earned income credit asks as above.
    const { input } = goldenCase("us-2026/ar-care-credit-separate-living-together") as { input: EngineInput };
    const dependants = input.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, relationship: "descendant" } }));
    const apart = { ...separate({ livedApartLastSixMonths: true, qualifyingChildOfOther: "no", priorDisallowedEic: false, ...publicBenefit }), family: { ...input.family, dependants } };
    expect(person(apart).missing).toEqual([]);
    expect(lines(apart, ["US.separate", "US.careUnmarried", "AR.status"])).toEqual({ "US.separate": "1", "US.careUnmarried": "1", "AR.status": "5" });
    // $3,000 at .20 (federal AGI $45,000), 20% of it.
    expect(lines(apart, ["AR.careAllowed", "AR2441.6", "AR2441.8", "AR2441.9", "AR2441.10", "AR1000F.35"])).toEqual({
      "AR.careAllowed": "1",
      "AR2441.6": "3000",
      "AR2441.8": "0.2",
      "AR2441.9": "600",
      "AR2441.10": "120",
      "AR1000F.35": "120",
    });
  });

  it("keeps it on a joint federal return (Filing Status 2 or 4)", () => {
    // The same couple filing jointly.
    const { input } = goldenCase("us-2026/ar-care-credit-separate-living-together") as { input: EngineInput };
    const together = { spouseNeedsCare: false, careDisabledMonths: "0", careStudentMonths: "0", earlierMarriageInCommunityState: false, hasSaverContributions: false };
    const answers = { p1: { ...input.answers.p1, ...together }, p2: { ...input.answers.p2, careDisabledMonths: "0", careStudentMonths: "0" } };
    const joint = { ...input, answers, family: { ...input.family, filingStatus: "joint" } } as EngineInput;
    expect(person(joint).missing).toEqual([]);
    // $3,000 at .20 (federal AGI $75,000), 20% of it.
    expect(lines(joint, ["US.joint", "F2441.6", "AR.careAllowed", "AR2441.6", "AR2441.8", "AR2441.9", "AR2441.10", "AR1000F.35"])).toEqual({
      "US.joint": "1",
      "F2441.6": "3000",
      "AR.careAllowed": "1",
      "AR2441.6": "3000",
      "AR2441.8": "0.2",
      "AR2441.9": "600",
      "AR2441.10": "120",
      "AR1000F.35": "120",
    });
  });

  it("keeps it for a married head of household through a nonresident-alien spouse (route (i), Filing Status 3)", () => {
    // Living with the spouse, who earned $20,000, and $4,000 of care for one child on $40,000 of wages.
    const { input } = goldenCase("us-2026/ar-hoh-married-lived-apart") as { input: EngineInput };
    const answers = { livedApartLastSixMonths: false, spouseNonresidentAlien: true, paidForCare: true, careBenefitsCarriedOver: "0", householdEmployer: false, priorYearCare: false, careSpouseEarned: "20000", careSpouseStudentOrDisabled: false, legalSeparationApart: false, ...publicBenefit };
    const routeI = withCare({ ...input, answers: { ...input.answers, p1: { ...input.answers.p1, ...answers } } }, { "1": "40000", "5": "40000", "16": "40000" }, { careExpenses: "4000", cantCareForSelf: false });
    expect(person(routeI).missing).toEqual([]);
    expect(lines(routeI, ["US.marriedHoh", "US.careUnmarried", "F2441.11", "AR.status"])).toEqual({ "US.marriedHoh": "1", "US.careUnmarried": "0", "F2441.11": "0", "AR.status": "3" });
    // $3,000 at .22 (federal AGI $40,000), 20% of it.
    expect(lines(routeI, ["AR.careAllowed", "AR2441.6", "AR2441.8", "AR2441.9", "AR2441.10", "AR1000F.35"])).toEqual({
      "AR.careAllowed": "1",
      "AR2441.6": "3000",
      "AR2441.8": "0.22",
      "AR2441.9": "660",
      "AR2441.10": "132",
      "AR1000F.35": "132",
    });
  });
});

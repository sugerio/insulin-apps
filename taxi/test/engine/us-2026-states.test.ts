import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// California's and New York's 2026 rules (rules/us/2026/states/ca/ and states/ny/) against the figures of SUG-4232
// (Figures: California and New York 2026): each figure that changes, the ones not published yet (2025's until they
// are), and what the 2026 returns refuse. The golden cases (test/golden/us-2026/ca-*.json, ny-*.json) check the lines.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const value = (id: string) => rules.params.get(id)!.value.toString();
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

/** Schedule CA's items the 2026 return asks as a yes/no (schedule-ca.yaml, SUG-9214), each answered No. */
const SCHEDULE_CA = { caOnlyItemized: false, caMovingOrAlimony: false, caUsObligations: false, caWageDifferences: false, caBasisDifferences: false };

/** A return of another state as a California resident's for the whole year, its W-2 wages California's. */
const inCalifornia = (input: EngineInput): EngineInput => ({
  ...input,
  people: input.people.map((person) => ({ ...person, province: "CA" })),
  answers: Object.fromEntries(Object.entries(input.answers).map(([id, answers]) => [id, { ...answers, livedInStateAllYear: true, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false, caEstimatedPayments: "0", ...SCHEDULE_CA }])),
  slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 15: "CA", 16: slip.boxes["1"]!, 17: "2000" } } : slip)),
});

describe("California's 2026 rules", () => {
  it("carry each 2026 figure of SUG-4232, §1", () => {
    const changed: Record<string, string> = {
      ...{ caPersonalCredit: "158", caBlindCredit: "158", caSeniorCredit: "158", caDependentCredit: "491", caStandardSingle: "5900", caStandardJoint: "11800" },
      ...{ caRenterLimitSingle: "55830", caRenterLimitJoint: "111660", calEitcLimit: "34051", calEitcInvestmentLimit: "4978" },
      ...{ calEitcPeakNoChild: "4819", calEitcPeakOneChild: "7236", calEitcPeakMoreChildren: "10157", calEitcTailEndNoChild: "34077" },
      ...{ calEitcTailEndOneChild: "34012.35", calEitcTailEndTwoChildren: "34012.23", calEitcTailEndThreeChildren: "34005.38" },
      ...{ calYoungChildCredit: "1229", calYoungChildThreshold: "28357", calYoungChildReduction: "21.58", calFosterYouthReductionBoth: "43.16" },
      // CA-3: California keeps the $5,000 dependent care exclusion.
      ...{ caCareBenefitsMax: "5000", caCareBenefitsMaxSeparate: "2500" },
    };
    expect(Object.fromEntries(Object.keys(changed).map((id) => [id, value(id)]))).toEqual(changed);
    // Each row's top, rate and base, as the 2026 Rate Schedules print them.
    const schedule = (id: string) =>
      (rules.params.get(id)!.value as { upTo: { toString(): string } | null; rate: { toString(): string }; base?: { toString(): string } }[]).map(
        (row) => `${row.upTo?.toString() ?? "over"} ${row.rate.toString()} ${row.base?.toString()}`,
      );
    expect(schedule("caRatesSingle")).toEqual([
      "11456 0.01 0", "27157 0.02 114.56", "42861 0.04 428.58", "59498 0.06 1056.74", "75197 0.08 2054.96",
      "384109 0.093 3310.88", "460927 0.103 32039.7", "768213 0.113 39951.95", "over 0.123 74675.27",
    ]);
    expect(schedule("caRatesJoint")).toEqual([
      "22912 0.01 0", "54314 0.02 229.12", "85722 0.04 857.16", "118996 0.06 2113.48", "150394 0.08 4109.92",
      "768218 0.093 6621.76", "921854 0.103 64079.39", "1536426 0.113 79903.9", "over 0.123 149350.54",
    ]);
    expect(schedule("caRatesHead")).toEqual([
      "22927 0.01 0", "54316 0.02 229.27", "70018 0.04 857.05", "86654 0.06 1485.13", "102356 0.08 2483.29",
      "522385 0.093 3739.45", "626864 0.103 42802.15", "1044771 0.113 53563.49", "over 0.123 100786.98",
    ]);
  });

  it("keep 2025's AGI limitation amounts until FTB publishes 2026's, each source saying so", () => {
    for (const id of ["caLimitSingle", "caLimitJoint", "caLimitHead"]) {
      expect(value(id), id).toBe(rules2025.params.get(id)!.value.toString());
      expect(rules.params.get(id)!.source, id).toMatch(/^The 2026 amount isn't published yet/);
    }
  });

  it("refuses a return with a federal AGI over 2025's AGI limitation amount for its filing status while 2026's isn't published, and works out one at it (SUG-9483 §7)", () => {
    const REFUSED = /California's 2026 AGI limitation amounts aren't published yet \(FTB's 2026 Form 540 Booklet\), so Taxi doesn't prepare a California return with a federal AGI over/;
    /** The case with its one W-2's wages, the whole of its federal AGI, at `wages`. */
    const earning = (name: string, wages: number) => {
      const { input } = structuredClone(golden(name));
      if (name === "qualifying-surviving-spouse") Object.assign(input, inCalifornia(input));
      const w2 = input.slips.find((slip) => slip.type === "W2")!;
      w2.boxes = { ...w2.boxes, 1: String(wages), 16: String(wages) };
      // With California tax, its return is asked about Form 540 line 43's credits Taxi doesn't work out (SUG-9213): No.
      for (const person of input.people) input.answers[person.id] = { ...input.answers[person.id], caJointCustody: false, caSeniorHeadOfHousehold: false, caPriorYearAmt: false };
      return input;
    };
    const cases = [
      ["ca-eitc-last-row", 252203, "over $252,203 filing single or separately"],
      ["ca-joint-young-children", 504411, "over $504,411 filing jointly or as a qualifying surviving spouse"],
      ["qualifying-surviving-spouse", 504411, "over $504,411 filing jointly or as a qualifying surviving spouse"],
      ["ca-hoh-care", 378310, "over $378,310 as head of household"],
    ] as const;
    for (const [name, limit, words] of cases) {
      const at = new Evaluation(rules, earning(name, limit));
      expect(at.line("p1", "F540.13").value?.toString(), name).toBe(String(limit));
      expect(at.result().people[0]!.unhandled.join(" "), name).not.toMatch(REFUSED);
      expect(at.line("p1", "F540.64").status, name).toBe("complete");
      expect(blockersOf(earning(name, limit)).filter((text) => REFUSED.test(text)), name).toEqual([]);
      const over = new Evaluation(rules, earning(name, limit + 1));
      expect(over.line("p1", "F540.13").value?.toString(), name).toBe(String(limit + 1));
      expect(over.result().people[0]!.unhandled.join(" "), name).toMatch(REFUSED);
      expect(over.result().people[0]!.unhandled.join(" "), name).toContain(words);
      expect(over.result().people[0]!.unhandled.filter((text) => REFUSED.test(text)), name).toHaveLength(1);
      expect(over.line("p1", "F540.64").value, name).toBeNull();
      // Refused, so the year doesn't print (Finish's "Before you file"; any reason blocks the PDF).
      expect(blockersOf(earning(name, limit + 1)).filter((text) => REFUSED.test(text)), name).toHaveLength(1);
    }
  });

  it("take Schedule P's 2026 AMT amounts from the 2026 Schedule P instructions, $10,000 for certain children (SUG-9483 §3)", () => {
    const amounts = ["caAmtExemptionSingle", "caAmtExemptionJoint", "caAmtExemptionSeparate", "caAmtPhaseOutSingle", "caAmtPhaseOutJoint", "caAmtPhaseOutSeparate", "caAmtChildAmount"];
    expect(amounts.map(value)).toEqual(["95902", "127872", "63932", "359633", "479512", "239752", "10000"]);
    for (const id of amounts) {
      expect(rules.params.get(id)!.source, id).toMatch(/^Schedule P instructions \(2026\)/);
      expect(rules.params.get(id)!.source, id).not.toMatch(/published yet/);
    }
  });

  it("asks the shared question whether they lived in the state all year, in place of California's own", () => {
    expect(rules.questions.has("livedInCaliforniaAllYear")).toBe(false);
    expect(rules.questions.has("livedInStateAllYear")).toBe(true);
    expect(rules.lines.has("CALSCOPE.residency")).toBe(false);
    expect(rules.lines.has("CALSCOPE.withholding")).toBe(false);
    expect(rules2025.questions.has("livedInCaliforniaAllYear")).toBe(true);
  });

  it("subtracts mortgage insurance premiums in Schedule CA's column B, as California doesn't allow them (FTB's Summary, sec. 70108)", () => {
    const { input } = golden("ca-mortgage-insurance-column-b");
    const without: EngineInput = { ...input, slips: input.slips.map((slip) => (slip.type === "F1098" ? { ...slip, boxes: { ...slip.boxes, 5: "0" } } : slip)) };
    const premiums = new Evaluation(rules, input);
    const none = new Evaluation(rules, without);
    expect([premiums.line("p1", "SA.8d").value?.toString(), none.line("p1", "SA.8d").value?.toString()]).toEqual(["900", "0"]);
    // Federal itemized deductions $900 more, California's the same: the premiums are in column A and column B.
    expect(Number(premiums.line("p1", "SA.17").value!.toString()) - Number(none.line("p1", "SA.17").value!.toString())).toBe(900);
    for (const id of ["SCA.29", "F540.19", "F540.35", "F540.64", "F540.115"]) expect(premiums.line("p1", id).value?.toString(), id).toBe(none.line("p1", id).value?.toString());
    expect(blockersOf(input)).toEqual([]);
  });
});

// New York's 2026 care credit refusals, as Taxi Lead decided (figures SUG-9483 §8 items 5 and 7): where the statute
// and the instructions, or Form 2441 and New York's qualifying individuals, can give different credits, the return is
// refused, and only there. 2025's test of the married head of household (new-york.test.ts), ported to 2026's narrower
// gate: with only benefits (line 12) or a carryover (line 13), 2026's credit is 0 under both readings.
describe("New York's 2026 care credit refusals", () => {
  const input = (name: string) => structuredClone(golden(name).input);
  const unhandled = (each: EngineInput) => new Evaluation(rules, each).result().people[0]!.unhandled.join(" ");

  it("refuses a married head of household not treated as unmarried only with care New York counts", () => {
    const REFUSED = /Which rule New York applies to you isn't settled, so Taxi doesn't prepare this New York return/;
    const vary = (change: (each: EngineInput) => void) => {
      const each = input("ny-care-married-hoh-spouse-at-home-refused");
      change(each);
      return each;
    };
    // Care expenses: refused.
    expect(unhandled(input("ny-care-married-hoh-spouse-at-home-refused"))).toMatch(REFUSED);
    // Benefits only (line 12, box 10) and a carryover only (line 13), with no care expenses of 2026: not refused in 2026.
    const benefitsOnly = vary((each) => {
      each.answers.p1!.paidForCare = false;
      each.slips[0]!.boxes["10"] = "3000";
    });
    expect(unhandled(benefitsOnly)).not.toMatch(REFUSED);
    expect(new Evaluation(rules, benefitsOnly).line("p1", "IT216.14").value?.toString()).toBe("0");
    const carryover = vary((each) => {
      each.answers.p1!.careBenefitsCarriedOver = "1000";
      each.family!.dependants![0]!.answers!.careExpenses = "0";
    });
    expect(unhandled(carryover)).not.toMatch(REFUSED);
    // No care: not refused, and whether they lived apart isn't asked (over the earned income credit's limit).
    const noCare = vary((each) => {
      each.answers.p1!.paidForCare = false;
      delete each.answers.p1!.livedApartLastSixMonths;
      each.slips[0]!.boxes["1"] = each.slips[0]!.boxes["5"] = each.slips[0]!.boxes["16"] = "70000";
    });
    const notAsked = new Evaluation(rules, noCare);
    // The return asks it for the standard deduction alone, which a spouse who itemizes takes away unless they lived apart
    // (US.noStandard, SUG-10891): the care credit doesn't read it.
    expect(notAsked.answersRead("p1", "IT216.14").map((read) => read.question)).not.toContain("livedApartLastSixMonths");
    expect(notAsked.line("p1", "IT201.61").status).not.toBe("missing");
    expect(unhandled(noCare)).not.toMatch(REFUSED);
    // Lived apart: the credit is worked out.
    expect(new Evaluation(rules, input("ny-care-married-hoh-spouse-abroad")).line("p1", "IT216.14").value?.toString()).toBe("1463");
  });

  it("refuses a return whose New York qualifying individuals may differ from Form 2441's only with care, and only where IT-216 could give a credit", () => {
    const RELATIVE = /is your dependent as a qualifying relative, not your qualifying child, counts for New York's credit/;
    const NOT_DEPENDENT = /Whether they count for New York's credit isn't settled/;
    const relative = () => input("ny-care-qualifying-relative-under-13-refused");
    const parent = () => input("ny-care-disabled-parent-not-dependent-refused");
    expect(unhandled(relative())).toMatch(RELATIVE);
    expect(unhandled(parent())).toMatch(NOT_DEPENDENT);
    // No care paid: nothing to refuse.
    const relativeNoCare = relative();
    relativeNoCare.answers.p1!.paidForCare = false;
    expect(unhandled(relativeNoCare)).not.toMatch(RELATIVE);
    const parentNoCare = parent();
    parentNoCare.family!.dependants![0]!.answers!.careExpenses = "0";
    expect(unhandled(parentNoCare)).not.toMatch(NOT_DEPENDENT);
    // Someone can claim the filer: Tax Law 606(c-2)(2)(A)(i) gives no credit under either reading.
    const claimable = parent();
    claimable.answers.p1!.canBeClaimed = true;
    expect(unhandled(claimable)).not.toMatch(NOT_DEPENDENT);
    // The qualifying relative is 13 at the close of 2026: not a New York qualifying individual either.
    const thirteen = relative();
    thirteen.family!.dependants![0]!.birthDate = "2013-06-06";
    expect(unhandled(thirteen)).not.toMatch(RELATIVE);
    // The parent became a dependent (gross income under $5,300): counted by both, worked out.
    const dependent = parent();
    dependent.family!.dependants![0]!.answers!.grossIncome = "5000";
    expect(unhandled(dependent)).not.toMatch(NOT_DEPENDENT);
    expect(new Evaluation(rules, dependent).line("p1", "IT216.14").value?.toString()).toBe("1425");
  });
});

describe("New York's 2026 Finish", () => {
  it("names IT-216's line 1 for the qualifying individuals' numbers and dates of birth, as 2025's names line 3", () => {
    // IT-216 (2026), line 1, columns E (SSN or ITIN) and F (date of birth); 2025's form had them on line 3.
    const toDo = (ruleSet: typeof rules) => ruleSet.states.find((state) => state.code === "NY")!.toDo;
    for (const text of [toDo(rules).alone, toDo(rules).joint]) {
      expect(text.replace(/\s+/g, " ")).toContain("the care providers on Form IT-216 and, on its line 1, each qualifying person's social security number and date of birth (columns E and F, on the form and on any separate sheet)");
      expect(text).not.toMatch(/on its line 3/);
    }
    for (const text of [toDo(rules2025).alone, toDo(rules2025).joint]) expect(text.replace(/\s+/g, " ")).toContain("on its line 3, each qualifying person's");
  });
});

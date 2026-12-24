import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// California's and New York's 2026 rules (rules/us/2026/states/ca/ and states/ny/) against the figures of SUG-4232
// (Figures: California and New York 2026): each figure that changes, the ones not published yet (2025's until they
// are), and what the 2026 returns refuse. The golden cases (test/golden/us-2026/ca-*.json, ny-*.json) check the lines.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const value = (id: string) => rules.params.get(id)!.value.toString();
const golden = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput };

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

  it("keep 2025's AGI limitation and Schedule P amounts until FTB publishes 2026's, each source saying so", () => {
    for (const id of ["caLimitSingle", "caLimitJoint", "caLimitHead", "caAmtExemptionSingle", "caAmtExemptionJoint", "caAmtExemptionSeparate", "caAmtPhaseOutSingle", "caAmtPhaseOutJoint", "caAmtPhaseOutSeparate"]) {
      expect(value(id), id).toBe(rules2025.params.get(id)!.value.toString());
      expect(rules.params.get(id)!.source, id).toMatch(/^The 2026 amount isn't published yet/);
    }
  });

  it("asks the shared question whether they lived in the state all year, in place of California's own", () => {
    expect(rules.questions.has("livedInCaliforniaAllYear")).toBe(false);
    expect(rules.questions.has("livedInStateAllYear")).toBe(true);
    expect(rules.lines.has("CALSCOPE.residency")).toBe(false);
    expect(rules.lines.has("CALSCOPE.withholding")).toBe(false);
    expect(rules2025.questions.has("livedInCaliforniaAllYear")).toBe(true);
  });

  it("refuses mortgage insurance premiums on an itemized California return, which SUG-4232's figures don't settle", () => {
    const { input } = golden("ca-itemized-gifts-no-floor");
    const premiums: EngineInput = {
      ...input,
      answers: { ...input.answers, p1: { ...input.answers.p1, mortgageQualifies: "yes", mortgageInsurancePrepaid: "no" } },
      // $90,000 of wages, under the $100,000 where the premiums start to phase out (SA.8d).
      slips: input.slips.map((slip) =>
        slip.type === "F1098" ? { ...slip, boxes: { ...slip.boxes, 5: "900" } } : { ...slip, boxes: { ...slip.boxes, 1: "90000", 2: "9000", 4: "5580", 5: "90000", 6: "1305", 16: "90000", 17: "3500" } },
      ),
    };
    const evaluation = new Evaluation(rules, premiums);
    expect(evaluation.line("p1", "SA.8d").value?.toString()).toBe("900");
    expect(evaluation.line("p1", "CAL.itemizes").value?.toString()).toBe("1");
    expect(evaluation.result().people[0]!.unhandled.join("\n")).toContain("the mortgage insurance premiums on your Forms 1098 (box 5, federal Schedule A, line 8d) aren't worked out on your California return yet");
    // Without them, the case is worked out (test/golden/us-2026/ca-itemized-gifts-no-floor.json).
    expect(new Evaluation(rules, input).result().people[0]!.unhandled).toEqual([]);
  });
});

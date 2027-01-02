import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import type { Formula } from "../../src/app/shared/engine/formula.ts";
import { formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import { partApplies } from "../../src/app/shared/progress.ts";
import { compiledRulesFor, isOpen, openYears, rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";
import { readYear, RULES_ROOT } from "../../scripts/rules-source.ts";
import { STATES } from "../support/state-fixtures.ts";
import { goldenCase, goldenNames } from "../support/golden.ts";

// The 2026 US federal rules (rules/us/2026/, extending 2025) against the figures of SUG-4230 (Figures: US federal
// 2026): each figure that changes, every row of the IRS's draft 2026 Tax Table and EIC Table, what the return says it
// doesn't handle, 2025's community property screen a year on, and the law's changes for 2026 (SUG-4237). The year is
// open, with California's and New York's 2026 rules (SUG-4238, test/engine/us-2026-states.test.ts).

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (folder: string, name: string) => goldenCase(`${folder}/${name}`);

/** The unsupported() reasons of a formula. */
function reasons(formula: Formula): string[] {
  switch (formula.kind) {
    case "call": {
      const reason = formula.args[0];
      return [...(formula.name === "unsupported" && reason?.kind === "string" ? [reason.value] : []), ...formula.args.flatMap(reasons)];
    }
    case "unary":
      return reasons(formula.operand);
    case "binary":
      return [...reasons(formula.left), ...reasons(formula.right)];
    default:
      return [];
  }
}

/** Schedule CA's items the 2026 California return asks as a yes/no (rules/us/2026/states/ca/schedule-ca.yaml, SUG-9214). */
const SCHEDULE_CA = { caOnlyItemized: false, caMovingOrAlimony: false, caUsObligations: false, caWageDifferences: false, caBasisDifferences: false };

const NO = { hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, qualifiedOpportunityFund: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, priorDisallowedEic: false, priorDisallowedCtc: false, priorDisallowedAotc: false };

/** One adult with one W-2 in 2026; `taxable` is reached through wages less the 2026 standard deduction. */
function oneW2(options: { taxable?: string; wages?: string; joint?: boolean; separate?: boolean; hoh?: boolean; dependants?: number; box4?: string; box10?: string }): EngineInput {
  const married = options.joint || options.separate;
  const wages = options.wages ?? (Number(options.taxable ?? "0") + (options.joint ? 32200 : options.hoh ? 24150 : 16100)).toFixed(2);
  return {
    country: "us",
    year: 2026,
    people: [
      { id: "p1", name: "Alex", role: "self", birthDate: "1991-05-05", province: "FL", residentAllYear: true },
      ...(options.joint ? [{ id: "p2", name: "Sam", role: "spouse" as const, birthDate: "1992-06-06", province: "FL", residentAllYear: true }] : []),
    ],
    family: {
      maritalStatus: married ? "married" : "single",
      ...(married ? { filingStatus: options.joint ? "joint" : "separate" } : {}),
      // Children of 11 who lived with you all year, each with a social security number.
      dependants: Array.from({ length: options.dependants ?? (options.hoh ? 1 : 0) }, (_, index) => ({
        id: `d${index}`,
        name: `Kid ${index + 1}`,
        birthDate: "2015-01-01",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
      })),
    },
    answers: {
      p1: { ...NO, spouseItemizes: false, paidHalfOfHome: true, paidForCare: false, priorYearCare: false, qualifyingChildOfOther: "no" },
      ...(options.joint ? { p2: { ...NO } } : {}),
    },
    slips: [
      {
        id: "w",
        person: "p1",
        type: "W2",
        issuer: "Acme",
        boxes: { 1: wages, 2: "0", ...(options.box4 ? { 4: options.box4 } : {}), 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), ...(options.box10 ? { 10: options.box10 } : {}) },
      },
    ],
  };
}

describe("the 2026 US rules", () => {
  it("are compiled from 2025's, with California's and New York's folders, and offered: the United States' 2026 is open", () => {
    expect(rules.year).toBe(2026);
    expect(storedRuleFiles()).toEqual(expect.arrayContaining(["us-2026", "us-2026-ca", "us-2026-ny"]));
    expect(isOpen("us", 2026)).toBe(true);
    expect(openYears("us")).toEqual([2025, 2026]);
    // Canada's 2026 is open; the United States' 2025 too.
    expect(isOpen("ca", 2026)).toBe(true);
    expect(isOpen("us", 2025)).toBe(true);
  });

  it("count someone who died in 2026 over the part of the year they were alive, and word the release for a joint return, as 2025 does", () => {
    expect(rules.questions.get("monthsWithYou")!.help).toContain("For someone who died in 2026 (a child born in 2026 too), only the part of 2026 they were alive counts");
    // 2026 writes its own question about a spouse who died, with the same rule for a child born or who died.
    expect(rules.questions.get("spouseDiedIn2023Or2024")!.ask).toBe("Your spouse died in 2024 or 2025");
    expect(rules.questions.get("spouseDiedIn2023Or2024")!.help).toContain("A child born or who died in 2026 lived with you all year if your home was theirs all of the time they were alive.");
    expect(rules.questions.get("releasedToOther")!.ask).toBe("You, or your spouse filing jointly, released the claim to them to their other parent for 2026");
    expect(rules.questions.get("releasedToOther")!.help).toContain("in 2025 or earlier, answer no");
  });

  it("carry each 2026 figure of the Figures task (SUG-4230, §1 and the law's changes of §2), and 2025's where it doesn't change", () => {
    const changed: Record<string, string> = {
      ...{ standardSingle: "16100", standardSeparate: "16100", standardJoint: "32200", standardHead: "24150", additionalUnmarried: "2050", additionalMarried: "1650", socialSecurityMax: "11439" },
      ...{ hsaSelfOnly: "4400", hsaFamily: "8750", iraLimit: "7500", iraLimitOlder: "8600", iraPhaseOutSingle: "81000", iraPhaseOutJoint: "129000", iraPhaseOutSpouseCovered: "242000" },
      // The Roth IRA phase-out's starts (Notice 2025-67, p. 5; SUG-8919 D2): from $153,000, $242,000 jointly ($0 separately, as in 2025).
      ...{ rothPhaseOutSingle: "153000", rothPhaseOutJoint: "242000" },
      ...{ amtExemptionSingle: "90100", amtExemptionJoint: "140200", amtExemptionSeparate: "70100", amtPhaseOutSingle: "500000", amtPhaseOutJoint: "1000000", amtPhaseOutRate: "0.5" },
      ...{ amtBracket: "244500", amtBracketSeparate: "122250", amtBracketAdjust: "4890", amtBracketAdjustSeparate: "2445", careBenefitsMax: "7500", careBenefitsMaxSeparate: "3750" },
      ...{ relativeIncomeLimit: "5300", studentLoanStartJoint: "175000", feieMax: "132900", ftcExceptionLimit: "201775", ftcExceptionLimitHead: "201750", ftcExceptionLimitJoint: "403550" },
      ...{ zeroRateTopSingle: "49450", zeroRateTopJoint: "98900", zeroRateTopHead: "66200", fifteenRateTopSingle: "545500", fifteenRateTopSeparate: "306850" },
      ...{ fifteenRateTopJoint: "613700", fifteenRateTopHead: "579600", saltCap: "40400", saltPhaseOutStart: "505000", saltPhaseOutStartSeparate: "252500" },
      ...{ socialSecurityWageBase: "184500", qbiThreshold: "201750", qbiThresholdSeparate: "201775", qbiThresholdJoint: "403500", eicInvestmentLimit: "12200" },
      ...{ eicMaxNoChild: "664", eicEarnedAmountNoChild: "8680", eicStartNoChild: "10860", eicStartNoChildJoint: "18140", eicLimitNoChild: "19540", eicLimitNoChildJoint: "26820" },
      ...{ eicMaxOneChild: "4427", eicEarnedAmountOneChild: "13020", eicStartOneChild: "23890", eicStartOneChildJoint: "31160", eicLimitOneChild: "51593", eicLimitOneChildJoint: "58863" },
      ...{ eicMaxTwoChildren: "7316", eicEarnedAmountTwoChildren: "18290", eicStartTwoChildren: "23890", eicStartTwoChildrenJoint: "31160", eicLimitTwoChildren: "58629" },
      ...{ eicLimitTwoChildrenJoint: "65899", eicMaxThreeChildren: "8231", eicEarnedAmountThreeChildren: "18290", eicStartThreeChildren: "23890" },
      ...{ eicStartThreeChildrenJoint: "31160", eicLimitThreeChildren: "62974", eicLimitThreeChildrenJoint: "70244", amtSeparateAddBack: "640200" },
      // The law's changes (§2): the care credit's rate, mortgage insurance, the gifts, the limit in the 37% bracket and
      // the minimum QBI deduction; and the 30% limit on gifts the guard checks (SUG-8677, §8.3).
      ...{ careRateMax: "0.5", careRateFloor: "0.35", careRateSecondStart: "75000", careRateSecondStartJoint: "150000" },
      ...{ mortgageInsuranceStart: "100000", mortgageInsuranceStartSeparate: "50000", mortgageInsuranceStepRate: "0.1", giftFloor: "0.005" },
      ...{ nonItemizerGifts: "1000", nonItemizerGiftsJoint: "2000", itemizedLimitRate: "0.054", itemizedLimitStart: "640600" },
      ...{ itemizedLimitStartJoint: "768700", itemizedLimitStartSeparate: "384350", qbiMinimum: "400", qbiMinimumIncome: "1000" },
      ...{ secondCategoryGiftLimit: "0.3", secondCategoryGiftBase: "0.5", secondCategoryCashReduction: "0.1" },
      // The 50% limit on noncash gifts, less the cash gifts (Pub. 526, Worksheet 2; SUG-8950 §B.7)
      noncashGiftBase: "0.5",
      // The lowest elective deferral limit (SIMPLE plans) and the exclusion of an employer's Trump account contributions
      // (SUG-8970 §7)
      ...{ deferralFloor: "17000", trumpEmployerLimit: "2500" },
    };
    const value = (id: string) => rules.params.get(id)!.value.toString();
    expect(Object.fromEntries(Object.keys(changed).map((id) => [id, value(id)]))).toEqual(changed);
    const brackets = (id: string) => (rules.params.get(id)!.value as { upTo: { toString(): string } | null }[]).map((row) => row.upTo?.toString() ?? null);
    expect(brackets("bracketsSingle")).toEqual(["12400", "50400", "105700", "201775", "256225", "640600", null]);
    expect(brackets("bracketsSeparate")).toEqual(["12400", "50400", "105700", "201775", "256225", "384350", null]);
    expect(brackets("bracketsJoint")).toEqual(["24800", "100800", "211400", "403550", "512450", "768700", null]);
    expect(brackets("bracketsHead")).toEqual(["17700", "67450", "105700", "201750", "256200", "640600", null]);
    // Every other figure is 2025's, and 2025's own figures don't move. The 2026 exchange rate isn't out (crossBorder-2026.test.ts).
    // A figure new in 2026 (Washington's deduction, washington.yaml) has no 2025 one to keep. California's and New York's
    // own figures are in their folders, checked against SUG-4232's by test/engine/us-2026-states.test.ts.
    const states = new Set(
      readYear(resolve(RULES_ROOT, "us", "2026"))
        .files.filter((file) => file.path.includes("/states/"))
        .flatMap((file) => Object.keys((file.data as { params?: Record<string, unknown> }).params ?? {})),
    );
    const others = [...rules.params.keys()].filter((id) => !(id in changed) && !states.has(id) && !id.startsWith("brackets") && rules2025.params.has(id));
    expect(others.length).toBeGreaterThan(100);
    for (const id of others) expect(value(id), id).toBe(rules2025.params.get(id)!.value.toString());
    // A state's folder may also remove a 2025 figure it no longer reads (New York's care credit table, NY-5).
    expect([...rules2025.params.keys()].filter((id) => !rules.params.has(id) && !states.has(id))).toEqual(["irsCadPerUsd"]);
    expect(["qbiThresholdSeparate", "ftcExceptionLimitHead"].map((id) => rules2025.params.get(id)!.value.toString())).toEqual(["197300", "197300"]);
  });

  it("ask with 2026's figures where 2025's questions quote 2025's, each question otherwise 2025's", () => {
    // Inherited word for word, these would name 2025's family HSA limit, which F8889.6 then refuses as a split that
    // doesn't add up to 2026's, and 2025's most excluded foreign earned income. The HSA's quote the year's own
    // (${param.hsaFamily}), so 2026 inherits them.
    const quoted = [
      ["hsaAgreedSplit", "share one limit of $8,550: half each", "share one limit of $8,750: half each"],
      ["hsaFamilyShare", "Your share of the $8,550 family limit", "Your share of the $8,750 family limit"],
      ["claimForeignExclusion", "leaves up to $130,000 of wages", "leaves up to $132,900 of wages"],
    ] as const;
    const words = (ruleSet: typeof rules, id: string) => `${ruleSet.questions.get(id)!.ask} | ${ruleSet.questions.get(id)!.help}`;
    const rest = (year: number, id: string) => ({ ...compiledRulesFor("us", year)!.questions[id]!, ask: "", help: "" });
    for (const [id, before, after] of quoted) {
      expect(words(rules2025, id), id).toContain(before);
      expect(words(rules, id), id).toBe(words(rules2025, id).replace(before, after));
      expect(rest(2026, id), id).toEqual(rest(2025, id));
    }
  });

  it("give the draft 2026 Tax Table's tax for every row, at both ends, single, jointly, separately and head of household", () => {
    const table = JSON.parse(readFileSync(resolve(import.meta.dirname, "us-2026-tax-table.json"), "utf8")) as { rows: number[][] };
    const wrong: string[] = [];
    for (const [from, to, single, joint, separate, head] of table.rows as [number, number, number, number, number, number][]) {
      for (const taxable of [String(from), (to - 0.01).toFixed(2)]) {
        const statuses = [
          ["single", {}, single],
          ["jointly", { joint: true }, joint],
          ["separately", { separate: true }, separate],
          ["head of household", { hoh: true }, head],
        ] as const;
        for (const [name, status, expected] of statuses) {
          const evaluation = new Evaluation(rules, oneW2({ taxable, ...status }));
          expect(evaluation.line("p1", "F1040.15").value?.toString()).toBe(String(Number(taxable)));
          const tax = evaluation.line("p1", "F1040.16").value?.toString();
          if (tax !== String(expected)) wrong.push(`${taxable} ${name}: ${tax}, the table says ${expected}`);
        }
      }
    }
    expect(table.rows).toHaveLength(2062);
    expect(wrong).toEqual([]);
    // 16,496 returns worked out: longer than a test usually takes.
  }, 120_000);

  it("give the draft 2026 EIC Table's credit for every row, at both ends, with 0 to 3 children, single and jointly", () => {
    const eic = JSON.parse(readFileSync(resolve(import.meta.dirname, "us-2026-eic-table.json"), "utf8")) as { rows: number[][]; footnotes: [number, number, boolean, number][] };
    const credit = (amount: string, children: number, joint: boolean) => new Evaluation(rules, oneW2({ wages: amount, joint, dependants: children })).line("p1", "F1040.27a").value?.toString();
    const wrong: string[] = [];
    for (const [from, to, ...credits] of eic.rows as number[][]) {
      for (const amount of [String(from), (to! - 0.01).toFixed(2)]) {
        for (let column = 0; column < 8; column += 1) {
          // -1: the narrower last row of the column, in the footnotes.
          if (credits[column] === -1) continue;
          const children = column % 4;
          const joint = column >= 4;
          const got = credit(amount, children, joint);
          if (got !== String(credits[column])) wrong.push(`${amount} with ${children} ${joint ? "jointly" : "single"}: ${got}, the table says ${credits[column]}`);
        }
      }
    }
    expect(eic.rows).toHaveLength(1405);
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(eic.footnotes).toHaveLength(8);
    for (const [amount, children, joint, expected] of eic.footnotes) expect(credit(String(amount), children, joint), `${amount} ${children} ${joint}`).toBe(String(expected));
  }, 120_000);
});

describe("what the 2026 US return says it doesn't handle", () => {
  it("quotes 2026's own figure where 2025's quoted 2025's", () => {
    const only = (id: string, rules: typeof rules2025) => reasons(rules.lines.get(id)!.formula);
    expect(only("US.ownExcessSocialSecurity", rules2025)).toEqual(["An employer withheld more social security tax than the 2025 maximum of $10,918.20; ask it to refund the excess"]);
    expect(only("US.ownExcessSocialSecurity", rules)).toEqual(["An employer withheld more social security tax than the 2026 maximum of $11,439.00; ask it to refund the excess"]);
    expect(only("US.ownCareBenefits", rules2025)[0]).toContain("over $5,000 in box 10");
    expect(only("US.ownCareBenefits", rules)[0]).toContain("over $7,500 in box 10");
    expect(only("F8995.15", rules2025)[0]).toContain("Taxable income over $197,300 ($394,600 jointly)");
    expect(only("F8995.15", rules)[0]).toContain("Taxable income over $201,750 ($201,775 married filing separately, $403,500 jointly)");
    // Each refuses just over its own year's figure, and not at it.
    const unhandled = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.unhandled;
    expect(unhandled(oneW2({ wages: "190000", box4: "11439" }))).toEqual([]);
    expect(unhandled(oneW2({ wages: "190000", box4: "11439.01" }))).toEqual(["An employer withheld more social security tax than the 2026 maximum of $11,439.00; ask it to refund the excess"]);
    expect(unhandled(oneW2({ wages: "70000", hoh: true, box10: "7500" }))).toEqual([]);
    expect(unhandled(oneW2({ wages: "70000", hoh: true, box10: "7500.01" }))[0]).toContain("over $7,500 in box 10");
  });

  it("uses Form 8995 to $201,775 filing separately, but to $201,750 single, the new separate threshold", () => {
    // REIT dividends of $300 make a qualified business income deduction; wages bring line 11 to $201,760.
    const input = golden("us-2026", "dividends-qualified-single").input;
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 1: "213360", 4: "11439", 5: "184500", 6: "3093.72" } } : slip));
    const single = new Evaluation(rules, input);
    expect(single.line("p1", "F8995.11").value?.toString()).toBe("201760");
    expect(single.result().people[0]!.unhandled).toEqual([
      "Taxable income over $201,750 ($201,775 married filing separately, $403,500 jointly) with business income or REIT dividends: the deduction is figured on Form 8995-A, which this app doesn't prepare yet",
    ]);
    input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
    input.answers.p1 = { ...input.answers.p1, partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, spouseItemizes: false, separateSpouseBoxes: false };
    const separate = new Evaluation(rules, input);
    expect(separate.result().people[0]!.missing).toEqual([]);
    expect(separate.result().people[0]!.unhandled).toEqual([]);
    expect(separate.line("p1", "F8995.11").value?.toString()).toBe("201760");
    expect(separate.line("p1", "F8995.15").value?.toString()).toBe("60");
  });

  it("refuses a separate return with alternative minimum taxable income over $640,200, where Form 6251 adds back part of the exemption", () => {
    const amti = (wages: string) => {
      const evaluation = new Evaluation(rules, oneW2({ wages, separate: true, box4: "11439" }));
      return { line4: evaluation.line("p1", "F6251.4"), unhandled: evaluation.result().people[0]!.unhandled };
    };
    // Wages less the standard deduction plus line 2a (the standard deduction again): line 4 is the wages.
    expect(amti("640200").line4.value?.toString()).toBe("640200");
    expect(amti("640200").unhandled).toEqual([]);
    expect(amti("640200.01").line4.status).not.toBe("complete");
    expect(amti("640200.01").unhandled).toEqual([
      "Married filing separately with alternative minimum taxable income over $640,200: Form 6251 adds part of the exemption back on line 4, which this app doesn't work out",
    ]);
    // Single, the same income is worked out.
    const single = new Evaluation(rules, oneW2({ wages: "700000", box4: "11439" }));
    expect(single.result().people[0]!.unhandled).toEqual([]);
    expect(single.line("p1", "F6251.4").value?.toString()).toBe("700000");
  });

  it("refuses care a dependent care account paid over the person's care, as 2025 does: 2026 writes SCOPE.care again", () => {
    // $8,000 of care for one child and $7,500 of box 10 benefits; the account's part is asked for the child (SUG-8394).
    const paid = (careAccountPaid: string) => {
      const input = golden("us-2026", "care-benefits-7500").input;
      input.family.dependants[0]!.answers!.careAccountPaid = careAccountPaid;
      return new Evaluation(rules, input).result().people[0]!;
    };
    expect(paid("8000").unhandled).toEqual([]);
    expect(paid("8000.01").unhandled).toEqual([
      "The care a dependent care account paid for someone can't be more than their care: check it on their card on Personal info",
    ]);
    expect(paid("8000.01").lines.find((line) => line.id === "F1040.24")!.value).toBeNull();
  });

  it("limits a married head of household's excluded benefits to the spouse's earned income and $3,750 (Form 2441 lines 19 and 21)", () => {
    // Figures, SUG-8992 §3.3 and §3.5: married to a nonresident alien who lives with them (not treated as unmarried under
    // 21(e)(4)), head of household through their child of 11, $5,000 of care paid with $5,000 of box 10 benefits.
    const marriedHoh = (careSpouseEarned: string) => {
      const input = oneW2({ wages: "40000", separate: true, hoh: true, box10: "5000" });
      input.answers.p1 = {
        ...input.answers.p1,
        spouseNonresidentAlien: true,
        livedApartLastSixMonths: false,
        paidForCare: true,
        householdEmployer: false,
        priorYearCare: false,
        careBenefitsCarriedOver: "0",
        careBenefitsForfeited: "0",
        careSpouseEarned,
        careBenefitsOverPlanOrInWages: false,
      };
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, releasedToOther: false, careExpenses: "5000", careAccountPaid: "5000", cantCareForSelf: false };
      const evaluation = new Evaluation(rules, input);
      return Object.fromEntries(["US.marriedHoh", "US.careUnmarried", "F2441.19", "F2441.21", "F2441.25", "F2441.26"].map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
    };
    expect(marriedHoh("0")).toMatchObject({ "US.marriedHoh": "1", "US.careUnmarried": "0", "F2441.19": "0", "F2441.25": "0", "F2441.26": "5000" });
    expect(marriedHoh("20000")).toMatchObject({ "F2441.19": "20000", "F2441.21": "3750", "F2441.25": "3750", "F2441.26": "1250" });
  });
});

describe("Form 8960 line 9b in 2026, from 2025's lines (SUG-8957)", () => {
  // The golden cases f8960-*.json give the amounts (SUG-8950's Fix D, for 2026); these check the note and the guards.
  const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id);
  // §D.2's note with D1's and D2's amounts; D2's income taxes are their share of what 2026's $40,400 limit leaves.
  const method =
    'a method the Instructions for Form 8960 name as reasonable ("Reasonable method allocations"). Property taxes on your home aren\'t allocated. You may use another reasonable method';
  const said: Record<string, string> = {
    "f8960-9b-nyc": `Form 8960, line 9b: $1,500.00 of the $24,000.00 of state and local income taxes you deducted on Schedule A is allocated to your net investment income, by the ratio of Form 8960 line 8 ($20,000.00) to your AGI ($320,000.00), ${method}`,
    "f8960-9b-salt-cap": `Form 8960, line 9b: $2,992.59 of the $26,933.33 income-tax share of the $40,400.00 of state and local taxes you deducted on Schedule A (line 5e, after the limit) is allocated to your net investment income, by the ratio of Form 8960 line 8 ($50,000.00) to your AGI ($450,000.00), ${method}`,
  };
  const allocations = (evaluation: Evaluation, where: "finish" | "worksheet") => notesOf(rules, evaluation, "p1", where).filter((note) => note.startsWith("Form 8960, line 9b:"));

  it("says how line 9b was worked out, with its amounts, on Finish and the worksheet, only when it is more than 0 and the return has the tax", () => {
    // D1 with $150,000 of wages: MAGI $170,000, under the $200,000 threshold, so no tax and no Form 8960, though line 9b
    // is still worked out (24,000 × 20,000 / 170,000 = 2,823.53).
    const under = golden("us-2026", "f8960-9b-nyc").input;
    const w2 = under.slips.find((slip) => slip.type === "W2")!;
    for (const box of ["1", "5", "16", "18"]) w2.boxes[box] = "150000";
    expect(line(under, "F8960.9b").value?.toString()).toBe("2823.53");
    expect(line(under, "F8960.17").value?.toString()).toBe("0");
    for (const [name, input, says] of [
      ["f8960-9b-nyc", golden("us-2026", "f8960-9b-nyc").input, [said["f8960-9b-nyc"]]],
      ["f8960-9b-salt-cap", golden("us-2026", "f8960-9b-salt-cap").input, [said["f8960-9b-salt-cap"]]],
      ["f8960-9b-non-itemizer", golden("us-2026", "f8960-9b-non-itemizer").input, []],
      ["f8960-magi-over-no-nii", golden("us-2026", "f8960-magi-over-no-nii").input, []],
      ["under the threshold", under, []],
    ] as const) {
      const evaluation = new Evaluation(rules, input);
      for (const where of ["finish", "worksheet"] as const) expect(allocations(evaluation, where), `${name} ${where}`).toEqual(says);
    }
  });

  it("lists on the worksheet the amounts the note's method uses, as the note says them: line 8, AGI, the income taxes deducted and line 9b", () => {
    // D2's income taxes are their share of what the limit leaves: 40,400 × 30,000 / 45,000 = 26,933.33.
    for (const [name, amounts] of [
      ["f8960-9b-nyc", { "F8960.8": "$20,000.00", "F1040.11a": "$320,000.00", "F8960.incomeTax": "$24,000.00", "F8960.9b": "$1,500.00" }],
      ["f8960-9b-salt-cap", { "F8960.8": "$50,000.00", "F1040.11a": "$450,000.00", "F8960.incomeTax": "$26,933.33", "F8960.9b": "$2,992.59" }],
    ] as const) {
      const input = golden("us-2026", name).input;
      const evaluation = new Evaluation(rules, input);
      const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
      const worksheet = printedReturn(rules, evaluation, {
        year: { year: 2026, country: "us" },
        joint: false,
        personId: "p1",
        name: input.people[0]!.name,
        facts: personalFacts(evaluation.input, "p1", { joint: false }),
        language: "en",
        slips,
        people: [{ personId: "p1", name: input.people[0]!.name, answers: input.answers.p1 ?? {} }],
        hints: [],
        now: 1_798_761_600_000,
      }).worksheet([]);
      const rows = (heading: string) => worksheet.sections.find((section) => section.heading === heading)?.rows ?? [];
      for (const [id, amount] of Object.entries(amounts)) expect(rows("How each line is worked out").find((row) => row.text.startsWith(`${id}  `))?.amount, `${name} ${id}`).toBe(amount);
      expect(rows("Notes on filing").map((row) => row.text), name).toContain(said[name]);
    }
  });

  it("allocates nothing for an itemizer without state and local taxes, and divides by none of them", () => {
    const input = golden("us-2026", "f8960-9b-nyc").input;
    const w2 = input.slips.find((slip) => slip.type === "W2")!;
    for (const box of ["15", "16", "17", "18", "19", "20"]) delete w2.boxes[box];
    input.people[0]!.province = "FL";
    expect(line(input, "US.itemizes").value?.toString()).toBe("1");
    expect(line(input, "SA.5d").value?.toString()).toBe("0");
    for (const id of ["F8960.incomeTax", "F8960.9b", "F8960.11"]) expect(line(input, id).value?.toString(), id).toBe("0");
    expect(line(input, "F8960.12").status).toBe("complete");
    expect(line(input, "F8960.12").value?.toString()).toBe("20000");
  });

  it("allocates nothing when line 8 is a loss: no negative line 9b", () => {
    // The interest replaced by a $6,000 capital loss, of which $3,000 is on Form 1040 line 7a and Form 8960 line 8.
    const input = golden("us-2026", "f8960-9b-nyc").input;
    input.answers.p1 = { ...input.answers.p1, hasInterest: false, hasBrokerSales: true };
    input.slips = [...input.slips.filter((slip) => slip.type !== "INT"), { id: "p1-b-0", person: "p1", type: "B", issuer: "Big Broker", boxes: { CAT: "A", "1D": "10000", "1E": "16000" } }];
    expect(line(input, "F8960.8").value?.toString()).toBe("-3000");
    for (const id of ["F8960.ratio", "F8960.9b", "F8960.12", "F8960.17"]) expect(line(input, id).value?.toString(), id).toBe("0");
  });

  it("allocates at most all of the income taxes, when line 8 is more than AGI", () => {
    // $20,000 of interest and no wages, less a $4,400 HSA deduction: AGI $15,600. Itemized: $20,000 of mortgage interest
    // and $300 of state income tax, all of it on line 9b (not 300 × 20,000 / 15,600 = 384.62).
    const input = golden("us-2026", "f8960-9b-nyc").input;
    input.people[0]!.province = "FL";
    input.answers.p1 = { ...input.answers.p1, hasWages: false, itemStateTax: "300", hasHsa: true, hsaContributions: "4400", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" };
    input.slips = input.slips.filter((slip) => slip.type !== "W2");
    expect(line(input, "F1040.11a").value?.toString()).toBe("15600");
    expect(line(input, "US.itemizes").value?.toString()).toBe("1");
    expect(line(input, "F8960.ratio").value?.toString()).toBe("1");
    expect(line(input, "F8960.9b").value?.toString()).toBe("300");
    expect(line(input, "F8960.12").value?.toString()).toBe("19700");
  });

  it("asks a joint return's spouse nothing for the note: their income is on the return of the person preparing", () => {
    // itemized-joint with $20,000 of interest on Ada's Form 1099-INT: MAGI $270,000, over the $250,000 threshold; line 9b
    // is the $12,000 of state income tax both withheld, × 20,000 / 270,000 = 888.89, and line 17 3.8% of 19,111.11 =
    // 726.22. Ben has no return of his own, so the note isn't worked out from his side, which would ask him whether the
    // mortgages qualify (Schedule A line 8a), a question Ada answers for the return. The same in 2025, whose note this is.
    const input = golden("us-2026", "itemized-joint").input;
    input.answers.p1 = { ...input.answers.p1, hasInterest: true };
    input.slips.push({ id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Savings", boxes: { 1: "20000" } });
    for (const [year, yearRules] of [[2026, rules], [2025, rules2025]] as const) {
      const evaluation = new Evaluation(yearRules, { ...input, year });
      expect(["F8960.9b", "F8960.17"].map((id) => evaluation.line("p1", id).value?.toString()), `${year}`).toEqual(["888.89", "726.22"]);
      expect(evaluation.result().people.map((each) => [each.personId, each.missing.map((missing) => missing.question)]), `${year}`).toEqual([["p1", []], ["p2", []]]);
      expect(notesOf(yearRules, evaluation, "p1", "finish").filter((note) => note.startsWith("Form 8960, line 9b: $888.89 of the $12,000.00")), `${year}`).toHaveLength(1);
    }
  });

  // §D.3: from 2026, line 9b's income taxes may be limited above IRC 68's threshold (the draft i8960's Lines 9 and 10
  // Section 68 Limitation Worksheet), which Taxi doesn't work out yet. The worksheet leaves line 9b whole when it is no
  // more than the itemized deductions after the limit (SA.17; Regulations 1.1411-4(f)(7)(ii)), so only a line 9b over
  // SA.17 is refused (tax check SUG-9590, R1).
  const SECTION_68 =
    "Above $640,600 of taxable income with the itemized deductions added back ($768,700 married filing jointly or as a qualifying surviving spouse, $384,350 married filing separately), state and local income taxes on Form 8960 line 9b that are more than your itemized deductions after the limit in the 37% bracket may be limited by the Lines 9 and 10 Section 68 Limitation Worksheet of the Instructions for Form 8960, which this app doesn't work out yet";
  /** D1 (f8960-9b-nyc) with other wages, its state and city tax withheld unchanged. */
  const withWages = (name: string, wages: string) => {
    const input = golden("us-2026", name).input;
    const w2 = input.slips.find((slip) => slip.type === "W2")!;
    for (const box of ["1", "5", "16", "18"]) if (w2.boxes[box] !== undefined) w2.boxes[box] = wages;
    return input;
  };
  const unhandled = (input: EngineInput, yearRules = rules) => new Evaluation(yearRules, input).result().people.find((each) => each.personId === "p1")!.unhandled;

  it("refuses a line 9b over the itemized deductions after the limit, above the section 68 threshold, until it works out the Lines 9 and 10 Section 68 Limitation Worksheet (§D.3, SUG-9590 R1)", () => {
    // D1 with $700,000 of wages: AGI $720,000, with no QBI or Schedule 1-A deduction, is $79,400 over $640,600. The
    // limit on state and local taxes is down to $10,000 there, all of it income tax, so line 9b is
    // 10,000 × 20,000 / 720,000 = 277.78, no more than SA.17 (35,000 less 5.4% of it, 33,110): the worksheet leaves it whole.
    const over = withWages("f8960-9b-nyc", "700000");
    expect(["ITEMW.6", "F8960.incomeTax", "SA.17", "F8960.9b", "F8960.17"].map((id) => line(over, id).value?.toString())).toEqual(["79400", "10000", "33110", "277.78", "749.44"]);
    expect(unhandled(over)).not.toContain(SECTION_68);
    // The boundary: separate, the spouse itemizes, $6,000 of state income tax limited to $5,000, SA.17 4,730 (115,650
    // over $384,350). At it (f8960-9b-section68-separate-at-limit), line 9b 5,000 × 473,000 / 500,000 = 4,730 = SA.17
    // is worked out; a dollar of wages less and a dollar of interest more, 5,000 × 0.946002 = 4,730.01 > 4,730, refused.
    const atLimit = golden("us-2026", "f8960-9b-section68-separate-at-limit").input;
    expect(["SA.17", "F8960.9b"].map((id) => line(atLimit, id).value?.toString())).toEqual(["4730", "4730"]);
    expect(unhandled(atLimit)).not.toContain(SECTION_68);
    const centOver = golden("us-2026", "f8960-9b-section68-separate-at-limit").input;
    for (const box of ["1", "5", "16"]) centOver.slips.find((slip) => slip.type === "W2")!.boxes[box] = "26999";
    centOver.slips.find((slip) => slip.type === "INT")!.boxes["1"] = "473001";
    expect(line(centOver, "SA.17").value?.toString()).toBe("4730");
    expect([line(centOver, "F8960.9b").value, line(centOver, "F1040.23").value]).toEqual([null, null]);
    expect(unhandled(centOver)).toContain(SECTION_68);
    // Above it with line 9b at 0, nothing to limit: no investment income, or the standard deduction (D3 at $700,000).
    const noInterest = withWages("f8960-9b-nyc", "700000");
    noInterest.answers.p1 = { ...noInterest.answers.p1, hasInterest: false };
    noInterest.slips = noInterest.slips.filter((slip) => slip.type !== "INT");
    const standard = withWages("f8960-9b-non-itemizer", "700000");
    for (const [name, input] of [["no interest", noInterest], ["standard deduction", standard]] as const) {
      expect(line(input, "F8960.9b").value?.toString(), name).toBe("0");
      expect(line(input, "F1040.23").status, name).toBe("complete");
      expect(unhandled(input), name).not.toContain(SECTION_68);
    }
    // 2025 has no such limit: D1 a year back at $700,000 of wages works line 9b out (2025's SALT limit is $10,000 there too).
    const yearBack = { ...over, year: 2025 };
    expect(new Evaluation(rules2025, yearBack).line("p1", "F8960.9b").value?.toString()).toBe("277.78");
    expect(unhandled(yearBack, rules2025)).not.toContain(SECTION_68);
  });
});

describe("a qualifying surviving spouse in 2026", () => {
  it("asks whether they could have filed jointly for the year of death only of a widow or widower with a child who could make them one", () => {
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.questions;
    const input = golden("us-2026", "qualifying-surviving-spouse").input;
    delete input.answers.p1!.couldFileJointlyYearOfDeath;
    expect(asked(input)).toContain("couldFileJointlyYearOfDeath");
    input.family.dependants = [];
    expect(asked(input)).not.toContain("couldFileJointlyYearOfDeath");
    expect(new Evaluation(rules, input).line("p1", "US.qss").value?.toString()).toBe("0");
  });

  it("asks the child's number last, once the other conditions hold", () => {
    // The son of 22 isn't a dependent (his income), so only qualifying surviving spouse reads his number.
    const input = golden("us-2026", "qss-child-gross-income").input;
    input.answers.p1!.couldFileJointlyYearOfDeath = false;
    for (const dependant of input.family.dependants) delete dependant.answers!.hasSSN;
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.result().dependants.flatMap((dependant) => dependant.questions)).not.toContain("hasSSN");
    expect(evaluation.line("p1", "US.qss").value?.toString()).toBe("0");
  });
});

describe("Form 8960 line 14 for a married head of household in 2026 (F7, SUG-9718)", () => {
  // The golden cases niit-hoh-married-lived-apart and niit-hoh-nra-spouse-in-us give the amounts; these check each way to
  // be considered unmarried, and that the threshold asks nothing new.
  const line = (evaluation: Evaluation, id: string, personId = "p1") => evaluation.line(personId, id).value?.toString() ?? null;

  it("gives a married person who lived apart head of household's $200,000, whether or not their spouse's return is prepared here", () => {
    expect(line(new Evaluation(rules, golden("us-2026", "niit-hoh-married-lived-apart").input), "F8960.14")).toBe("200000");
    // Both spouses' returns prepared here: the spouse's status isn't asked, and the one who lived apart with the child is
    // head of household.
    const both = new Evaluation(rules, golden("us-2026", "care-separate-living-apart").input);
    expect([line(both, "US.considerUnmarried"), line(both, "US.hoh"), line(both, "F8960.14")]).toEqual(["1", "1", "200000"]);
    expect(both.result().people.flatMap((person) => person.questions)).not.toContain("spouseNonresidentAlien");
  });

  it("keeps married filing separately's $125,000 for a head of household whose spouse was a nonresident alien, in the United States or abroad", () => {
    for (const name of ["niit-hoh-nra-spouse-in-us", "abroad-niit-hoh-nra-spouse-125000", "niit-hoh-lived-apart-spouse-not-resident"]) {
      const evaluation = new Evaluation(rules, golden("us-2026", name).input);
      expect([line(evaluation, "US.hoh"), line(evaluation, "F8960.14")], name).toEqual(["1", "125000"]);
    }
    // Both spouses' returns prepared here, the spouse not a resident all year (tax check D1, SUG-9990): still
    // $125,000, as when the filer answers spouseNonresidentAlien; the spouse's own return is refused.
    const input = golden("us-2026", "care-separate-living-apart").input;
    input.people.find((person) => person.id === "p2")!.residentAllYear = false;
    const both = new Evaluation(rules, input);
    expect([line(both, "US.considerUnmarried"), line(both, "US.hoh"), line(both, "F8960.14")]).toEqual(["1", "1", "125000"]);
  });

  it("asks the spouse's status only where being considered unmarried asks it: not of someone with no one who could make them head of household", () => {
    const input = golden("us-2026", "niit-hoh-married-lived-apart").input;
    delete input.answers.p1!.spouseNonresidentAlien;
    input.family.dependants = [];
    const alone = new Evaluation(rules, input);
    expect(alone.result().people[0]!.questions).not.toContain("spouseNonresidentAlien");
    expect([line(alone, "US.separate"), line(alone, "F8960.14")]).toEqual(["1", "125000"]);
  });
});

describe("community property in 2026", () => {
  // 2026 inherits 2025's screen (SUG-4241, with SUG-7313's figures, which find no change for 2026). Each of the us-2025
  // cp-*.json cases a year on (the year, and each date in it) is refused, or not, as in 2025, saying so with the year
  // moved on: a move earlier in the year, a spouse's state among the nine (California, in Taxi, and Texas, not),
  // divorced in the year, legally separated, and a registered domestic partner, single or entered as a spouse.
  const yearOn = (text: string) => text.replace(/\b20(2[0-9])\b/g, (year) => String(Number(year) + 1));
  const cases = goldenNames("us-2025").filter((name) => name.startsWith("cp-")).map((name) => `${name}.json`);

  it("has every branch's case", () => {
    expect(cases.length).toBeGreaterThanOrEqual(18);
    for (const branch of ["move-texas-to-florida", "spouse-california-oregon", "texas-joint", "divorced-2025", "legally-separated", "registered-partner-california", "registered-partners-as-spouses"]) {
      expect(cases.some((file) => file.includes(branch)), branch).toBe(true);
    }
  });

  for (const file of cases) {
    it(`${file.replace(".json", "")}: the same answer a year on`, () => {
      const { input, refused } = golden("us-2025", file.replace(".json", ""));
      // From 2026, California's return asks the shared machinery's livedInStateAllYear (state-returns.yaml).
      const later = JSON.parse(
        JSON.stringify(input)
          .replace(/"(20\d\d)-(\d\d-\d\d)"/g, (_, year: string, day: string) => `"${Number(year) + 1}-${day}"`)
          .replaceAll('"livedInCaliforniaAllYear"', '"livedInStateAllYear"'),
      ) as EngineInput;
      later.year = 2026;
      // A California return asks Schedule CA's items too from 2026 (schedule-ca.yaml, SUG-9214): each answered No.
      for (const answers of Object.values(later.answers)) Object.assign(answers, SCHEDULE_CA);
      // A resident of a state whose return 2026 prepares gets it, and its questions: each answered as the state's fixture
      // says (`rerun`; Colorado's for cp-divorced-2025-account-from-arizona).
      const rerunOf = (personId: string) => STATES.find((state) => state.code === later.people.find((each) => each.id === personId)?.province)?.rerun;
      for (const person of later.people) {
        const answers = rerunOf(person.id)?.answers;
        if (answers) Object.assign((later.answers[person.id] ??= {}), answers);
      }
      const before = new Evaluation(rules2025, input).result();
      const after = new Evaluation(rules, later).result();
      for (const person of after.people) {
        expect(person.missing, person.personId).toEqual([]);
        expect(person.unhandled, person.personId).toEqual((refused?.[person.personId] ?? []).map(yearOn));
        // The same questions, in the order the formulas read them: from 2026 the limit on itemized deductions in the 37%
        // bracket reads Schedule 1-A and the QBI deduction before the standard deduction, so the order moves. A separate
        // return is also asked about tips, as tips over code TP are refused on every return (Taxi Lead on SUG-4237). A
        // California return with tax is also asked about Form 540 line 43's credits Taxi doesn't work out (SUG-9213).
        const asked = before.people.find((each) => each.personId === person.personId)!.questions;
        expect(asked.length, person.personId).toBeGreaterThan(0);
        const asked2026 = asked.map((id) => (id === "livedInCaliforniaAllYear" ? "livedInStateAllYear" : id));
        const rerun = rerunOf(person.personId);
        const own2026 = person.questions.filter((id) => !(id in SCHEDULE_CA) && !(rerun && (id in rerun.answers || rerun.questions.test(id))));
        const credits = own2026.filter((id) => ["caJointCustody", "caSeniorHeadOfHousehold", "caPriorYearAmt"].includes(id));
        expect(own2026.sort(), person.personId).toEqual([...new Set([...asked2026, "hasTipsOrOvertime", ...credits])].sort());
      }
    });
  }

  it("keeps the partnership answers off the worksheet in 2026, as in 2025: they are about a person's identity", () => {
    // forms.ts lists no answer to an identifier question (test/server/us-2026.test.ts prints one).
    for (const id of ["registeredPartnerInCommunityState", "partnerNotMarried", "earlierMarriageInCommunityState"]) {
      expect(rules.questions.get(id)!.identifier, id).toBe(true);
      expect(rules2025.questions.get(id)!.identifier, id).toBe(true);
    }
    for (const id of ["livedInCommunityState", "spouseLivedInCommunityState", "heldCommunityProperty"]) expect(rules.questions.get(id)!.identifier, id).toBeFalsy();
  });
});

// A business's tips (Schedule 1-A line 5), a rule 2026 shares with 2025 (SUG-8954, incident SUG-8947 F1; the figures of
// SUG-8950 Fix A). The amounts are the golden cases'; these are the questions and the checks around them.
describe("Schedule 1-A: tips received in your own business, in 2026", () => {
  /** SUG-8950's case A1: a W-2 without tips, and a rideshare business with $3,000 of tips; `answers` changes p1's. */
  const a1 = (answers: Record<string, string | boolean> = {}, change: (input: EngineInput) => void = () => {}) => {
    const input = golden("us-2026", "s1a-business-tips-over-profit").input;
    input.answers.p1 = { ...input.answers.p1, ...answers };
    change(input);
    return new Evaluation(rules, input);
  };
  const value = (evaluation: Evaluation, id: string) => evaluation.line("p1", id).value?.toString() ?? null;
  // From 2026 only tips a payer's statement reports count (IRC 224(a); 26 CFR 1.224-1(d)(1)), and Taxi reads only the
  // 1099-NEC's box 1b: an answer over it is refused, the person's own or, on a joint return, the spouse's (SUG-9801 §2).
  const BUSINESS_TIPS =
    "Your business's qualified tips are more than the cash tips in box 1b of your Forms 1099-NEC (not counting a form whose box 1c shows only the code 000), and this app can't take the part over it: from 2026, only tips a payer's statement reports count. This app reads only the 1099-NEC, so tips on a Form 1099-MISC (box 13a) or a Form 1099-K (box 1c) aren't taken, and tips no statement reports aren't deducted";
  const BUSINESS_TIPS_SPOUSE =
    "Your spouse's business's qualified tips are more than the cash tips in box 1b of their Forms 1099-NEC (not counting a form whose box 1c shows only the code 000), and this app can't take the part over it: from 2026, only tips a payer's statement reports count. This app reads only the 1099-NEC, so tips on a Form 1099-MISC (box 13a) or a Form 1099-K (box 1c) aren't taken, and tips no statement reports aren't deducted";
  const necOf = (input: EngineInput, person = "p1") => input.slips.find((slip) => slip.type === "NEC" && slip.person === person)!;

  it("asks a business's tips only of someone with a business, and relabels the employee's", () => {
    const questions = (answers: Record<string, string | boolean>) => a1(answers).result().people[0]!.questions;
    expect(questions({})).toEqual(expect.arrayContaining(["qualifiedTips", "businessTips"]));
    expect(questions({ hasSelfEmployment: false })).toContain("qualifiedTips");
    expect(questions({ hasSelfEmployment: false })).not.toContain("businessTips");
    expect(rules.questions.get("businessTips")).toMatchObject({ module: "income", parent: "hasTipsOrOvertime", askedWhen: { line: "US.ownBusiness" } });
    expect(rules.questions.get("businessTips")!.default).toBeUndefined();
    expect(rules.questions.get("qualifiedTips")!.ask).toBe("Qualified tips as an employee");
    // 2026's starts from box 1b of the person's Forms 1099-NEC and says only tips a statement reports count (SUG-9801 §7);
    // it asks for the tips a 1099-MISC or 1099-K reports too, which S1A.5 refuses (SUG-10341). 2025's keeps Notice
    // 2025-69's rule that the tips be part of a 1099's amount.
    expect(rules.questions.get("businessTips")).toMatchObject({
      ask: "Qualified tips a Form 1099 reports for your business (1099-NEC box 1b, 1099-MISC box 13a, 1099-K box 1c)",
      suggest: "US.boxBusinessTips",
    });
    const help = rules.questions.get("businessTips")!.help!;
    expect(help).toContain("From 2026, only tips a payer's statement reports count. Taxi starts from box 1b of the Forms 1099-NEC you added, and takes no more than that.");
    expect(help).toContain("Leave out a form whose box 1c shows only 000, and, when box 1c shows 000 with another code, the part of box 1b from the occupation not on the list.");
    expect(help).toContain("If box 1c is blank, count only tips from an occupation on the list, and ask the payer for a corrected form.");
    expect(help).toContain(
      "Add the tips a Form 1099-MISC (box 13a) or a Form 1099-K (box 1c) reports too, by the same rules for its occupation code (box 13b or box 1d): they count, but Taxi doesn't read those forms yet, so the return then says it can't take them. Cash tips no statement reports don't count.",
    );
    // Each form's tips are inside its total, which business income already holds (SUG-9801 §3): never entered twice.
    expect(help).toContain("The tips are already in your business income, as each form's total includes them (box 1a of a 1099-NEC or 1099-K, box 3 of a 1099-MISC): don't add them again.");
    expect(help).toContain("unless the customer could leave it off or change it without consequence");
    expect(help).not.toContain("part of the amounts");
    expect(rules2025.questions.get("businessTips")!.help).toContain("part of the amounts on a Form 1099-NEC, 1099-MISC or 1099-K");
    expect(rules.questions.get("businessIncome")!.help).toContain(
      "Cash tips go here too, but not again when a form's total already includes them (a 1099-K's box 1c is in its box 1a, a 1099-MISC's box 13a in its box 3, a 1099-NEC's box 1b in its box 1a). Taxi deducts only tips a Form 1099-NEC reports in box 1b: tips a Form 1099-K (box 1c) or 1099-MISC (box 13a) reports are deductible too, but Taxi doesn't take them yet (enter them in your business tips as well, and the return says so).",
    );
    expect(rules2025.questions.get("businessIncome")!.help).not.toContain("box 1b");
    expect([value(a1(), "US.ownBusiness"), value(a1({ hasSelfEmployment: false }), "US.ownBusiness")]).toEqual(["1", "0"]);
  });

  it("asks for the tips a Form 1099-K reports too, and refuses them rather than leaving them out (SUG-10341)", () => {
    // A1's rideshare business paid through a platform instead: its $15,000 on a 1099-K (business income) with $3,000 of
    // tips in the 1099-K's box 1c, and no 1099-NEC. Schedule 1-A line 6 takes them, but Taxi doesn't read a 1099-K: the
    // question asks for them, and the answer it asks for is refused with the message that says why, never a 0 taken.
    const platform = (businessTips: string) =>
      a1({ businessIncome: "15000", businessTips }, (input) => {
        input.slips = input.slips.filter((slip) => slip.type !== "NEC");
      });
    expect(platform("0").result().people[0]!.questions).toContain("businessTips");
    expect([value(platform("3000"), "SC.1"), value(platform("3000"), "US.boxBusinessTips")]).toEqual(["15000", "0"]);
    expect(platform("3000").result().people[0]!.unhandled).toEqual([BUSINESS_TIPS]);
    expect(value(platform("3000"), "S1A.5")).toBeNull();
  });

  it("asks about tips not reported to an employer as an employee's, and tells someone with only business tips to answer No", () => {
    // A business's tips are part of its income, never tips kept from an employer: a Yes is refused (Form 4137).
    const unreported = rules.questions.get("unreportedTips")!;
    expect(unreported.ask).toBe("Some of your tips as an employee weren't reported to your employer");
    expect(unreported.help).toContain("Answer No if you only had overtime, or only tips in your own business");
  });

  it("keeps the Figures' cases finished returns, with every question they ask answered", () => {
    for (const name of ["s1a-business-tips-over-profit", "s1a-w2-and-business-tips", "s1a-joint-spouse-business-tips", "s1a-business-tips-no-se-tax", "s1a-business-tips-zero-profit", "s1a-business-tips-magi-150999"]) {
      const people = new Evaluation(rules, golden("us-2026", name).input).result().people;
      expect(people.flatMap((person) => person.missing.map((item) => item.question)), name).toEqual([]);
    }
  });

  it("leaves a return saved before the question unfinished until it is answered, so no tips count twice", () => {
    const { businessTips: _, ...saved } = golden("us-2026", "s1a-business-tips-over-profit").input.answers.p1!;
    const evaluation = a1({}, (input) => {
      input.answers.p1 = { ...saved, qualifiedTips: "3000" };
    });
    expect(evaluation.line("p1", "S1A.5").status).toBe("missing");
    expect(evaluation.line("p1", "S1A.13").status).toBe("missing");
    expect(evaluation.result().people[0]!.missing.map((item) => item.question)).toContain("businessTips");
  });

  it("reads a business's tips saved earlier no more once the tips or the business is taken off", () => {
    // Taking the tips card or the business off saves only its yes or no (ModuleStep), so the amount stays stored: no line
    // may read it then, nor ask for it.
    for (const off of [{ hasTipsOrOvertime: false }, { hasSelfEmployment: false }] as Record<string, boolean>[]) {
      const name = Object.keys(off)[0]!;
      const saved = a1(off);
      const never = a1(off, (input) => {
        delete input.answers.p1!.businessTips;
      });
      // What the return reads, as its printing notes it (forms.ts): its result lines, and through them every line.
      const read = saved.reading();
      read.during(() => {
        for (const id of saved.resultOf("p1")) saved.line("p1", id);
      });
      expect(read.answers("p1"), name).not.toContain("businessTips");
      expect(value(saved, "S1A.5"), name).toBe("0");
      for (const id of ["US.ownBusinessTips", "US.ownLine5", "S1A.5", "S1A.6", "S1A.13", "F8995.2", "F1040.15"]) {
        expect([saved.line("p1", id).status, value(saved, id)], `${name}: ${id}`).toEqual([never.line("p1", id).status, value(never, id)]);
      }
      const [person] = saved.result().people;
      expect(person!.unhandled, name).toEqual(never.result().people[0]!.unhandled);
      expect(person!.questions, name).not.toContain("businessTips");
      // Nor is a return without it waiting for it.
      expect(never.result().people[0]!.missing.map((item) => item.question), name).not.toContain("businessTips");
    }
  });

  it("gives no line 5 filing separately or without a valid social security number", () => {
    expect([value(a1({ hasValidSSN: false }), "US.ownLine5"), value(a1({ hasValidSSN: false }), "S1A.5")]).toEqual(["0", "0"]);
    const separate = a1({ partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, spouseItemizes: false }, (input) => {
      input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
    });
    expect([value(separate, "US.ownLine5"), value(separate, "S1A.5"), value(separate, "S1A.13")]).toEqual(["1858.7", "0", "0"]);
    // Without the deduction, the business's tips stay in qualified business income.
    expect(value(separate, "F8995.2")).toBe("1858.7");
    // So they aren't asked there, though 2026 shows the tips card on every return (its code TP cap reads it).
    expect(separate.result().people[0]!.questions).toContain("hasTipsOrOvertime");
    const asked = (evaluation: Evaluation) => partApplies(rules, rules.questions.get("businessTips")!, () => "", (line) => value(evaluation, line) !== "0");
    expect([asked(separate), asked(a1())]).toEqual([false, true]);
    // While the marital or filing status isn't chosen yet, someone with a business is asked them (a line that can't be
    // worked out yet shows its part), but never someone without one.
    for (const family of [{ maritalStatus: "married", filingStatus: null }, { maritalStatus: null }]) {
      const unset = (answers: Record<string, string | boolean>) =>
        a1(answers, (input) => {
          input.family = { ...input.family, ...family };
        });
      expect([asked(unset({})), asked(unset({ hasSelfEmployment: false }))], JSON.stringify(family)).toEqual([true, false]);
    }
  });

  it("limits each spouse's business tips by their own business, and refuses only past $25,000 of tips", () => {
    // Case A3 with case A1's business for the employee spouse too (its limit 1,858.70) and $500 of tips there: that
    // business's unused room never goes to the other spouse's tips (1,394.03 of their $3,000 count).
    const joint = golden("us-2026", "s1a-joint-spouse-business-tips").input;
    joint.answers.p1 = { ...joint.answers.p1, hasSelfEmployment: true, businessIncome: "0", businessTips: "500", notaryFees: false };
    joint.slips.push({ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Lumen Rides Inc.", boxes: { "1A": "15000", "1B": "500", "1C": "802" } });
    const both = new Evaluation(rules, joint);
    expect([...["p1", "p2"].map((id) => both.line(id, "US.ownLine5").value?.toString()), value(both, "S1A.5")]).toEqual(["500", "1394.03", "1894.03"]);
    // Case A6 at exactly $25,000 of tips (20,000 as an employee, 5,000 of the business's): line 13 is all of line 6, so
    // the deduction isn't limited; a cent more, and it is.
    const a6 = golden("us-2026", "s1a-business-tips-over-25000-refused");
    const at = (businessTips: string) => new Evaluation(rules, { ...a6.input, answers: { p1: { ...a6.input.answers.p1, businessTips } } });
    expect(["S1A.6", "S1A.13", "F8995.2"].map((id) => value(at("5000"), id))).toEqual(["25000", "25000", "22880.56"]);
    expect(at("5000").result().people[0]!.unhandled).toEqual([]);
    expect(at("5000.01").result().people[0]!.unhandled).toEqual(a6.refused!.p1);
  });

  it("refuses an employee's tips without a W-2, and a business's tips over box 1b of its Forms 1099-NEC or over its income", () => {
    const noW2 = a1({ qualifiedTips: "500" }, (input) => {
      input.slips = input.slips.filter((slip) => slip.type !== "W2");
    });
    // 2026's code TP cap (PR #92) refuses them first: without a W-2 there is no code TP.
    expect(noW2.result().people[0]!.unhandled).toEqual([expect.stringMatching(/^Your qualified tips are more than box 12, code TP, of your Forms W-2/)]);
    // Up to box 1b (3,000) the answer is taken; a cent more is refused, never capped: the part over it may be tips a
    // 1099-MISC or 1099-K reports, which Taxi doesn't read, or tips no statement reports (SUG-9801 §2).
    expect([value(a1({ businessTips: "3000" }), "S1A.5"), a1({ businessTips: "3000" }).result().people[0]!.unhandled]).toEqual(["1858.7", []]);
    const over = a1({ businessTips: "3000.01" });
    expect([over.result().people[0]!.unhandled, value(over, "S1A.5"), value(over, "F8995.2"), value(over, "F1040.15")]).toEqual([[BUSINESS_TIPS], null, null, null]);
    // #103's check against Schedule C line 1 stays behind it, for a slip whose box 1b is more than its box 1a, which
    // includes it.
    const odd = a1({ businessTips: "15000.01" }, (input) => {
      Object.assign(necOf(input).boxes, { "1B": "16000" });
    });
    expect(odd.result().people[0]!.unhandled).toEqual(["Your business's tips can't be more than its income (Schedule C, line 1): check both amounts"]);
  });

  it("reads box 1b of the person's own Forms 1099-NEC, leaving out a form whose box 1c is only 000", () => {
    const boxes = (code: string | null, answers: Record<string, string | boolean> = {}) =>
      a1(answers, (input) => {
        const nec = necOf(input);
        if (code === null) delete nec.boxes["1C"];
        else nec.boxes["1C"] = code;
      });
    // Box 1c only 000: the form's tips aren't qualified tips (Form 1099-NEC, box 1c). 000 with another code, in either
    // order, or a blank box 1c leave the form counted (SUG-9801 §4; Taxi Lead's answer to its Q1).
    expect(["802", "000", "802, 000", "000, 802", null].map((code) => value(boxes(code), "US.boxBusinessTips"))).toEqual(["3000", "0", "3000", "3000", "3000"]);
    expect(boxes("000").result().people[0]!.unhandled).toEqual([BUSINESS_TIPS]);
    expect(boxes("000", { businessTips: "0" }).result().people[0]!.unhandled).toEqual([]);
    // The box is inside box 1a: Schedule C line 1 doesn't add it, and no box 1B "isn't handled" any more.
    expect(value(a1(), "SC.1")).toBe("15000");
    // The answer starts from the box (the question's suggestion).
    expect(rules.questions.get("businessTips")!.suggest).toBe("US.boxBusinessTips");
  });

  it("checks each spouse's business tips against their own forms on a joint return, and names the spouse's", () => {
    // SUG-9801's N9 with the answers the other way round: Lee's 2,600 is over Lee's own box 1b (2,500), though under the
    // two spouses' 3,700; the joint return (the first spouse's) says it is the spouse's.
    const input = golden("us-2026", "s1a-nec-tips-joint-spouse-form-refused").input;
    input.answers.p1 = { ...input.answers.p1, businessTips: "1200" };
    input.answers.p2 = { ...input.answers.p2, businessTips: "2600" };
    const evaluation = new Evaluation(rules, input);
    expect([evaluation.line("p1", "US.boxBusinessTips").value?.toString(), evaluation.line("p2", "US.boxBusinessTips").value?.toString()]).toEqual(["1200", "2500"]);
    expect([evaluation.result().people[0]!.unhandled, value(evaluation, "S1A.5"), value(evaluation, "F1040.15")]).toEqual([[BUSINESS_TIPS_SPOUSE], null, null]);
    // Each at their own box: taken, each limited by their own business (N8's lines).
    input.answers.p2 = { ...input.answers.p2, businessTips: "2500" };
    const both = new Evaluation(rules, input);
    expect([both.result().people[0]!.unhandled, value(both, "S1A.5")]).toEqual([[], "3700"]);
  });

  it("refuses business tips over the boxes without a valid social security number too, and neither asks nor reads them filing separately", () => {
    // Without a valid SSN the question is asked (line 5 then takes 0), so its answer is checked.
    expect(a1({ hasValidSSN: false, businessTips: "3000.01" }).result().people[0]!.unhandled).toEqual([BUSINESS_TIPS]);
    expect(value(a1({ hasValidSSN: false }), "S1A.5")).toBe("0");
    // Filing separately it isn't asked (US.ownBusiness is 0) and line 5 takes nothing: an answer saved earlier isn't
    // read, whatever it is, and a return that never answered it isn't left waiting for it.
    const separate = (change: (input: EngineInput) => void) =>
      a1({ partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, spouseItemizes: false, separateSpouseBoxes: false }, (input) => {
        input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
        change(input);
      });
    const saved = separate((input) => {
      input.answers.p1!.businessTips = "9000";
    });
    const never = separate((input) => {
      delete input.answers.p1!.businessTips;
    });
    for (const evaluation of [saved, never]) {
      const [person] = evaluation.result().people;
      expect([value(evaluation, "S1A.5"), value(evaluation, "F8995.2"), person!.unhandled, person!.missing, person!.questions.includes("businessTips")]).toEqual(["0", "1858.7", [], [], false]);
    }
  });

  it("deducts no business tips from box 1b without the tips card, and doesn't say box 1B isn't handled", () => {
    const off = a1({ hasTipsOrOvertime: false });
    expect([value(off, "US.boxBusinessTips"), value(off, "S1A.5"), value(off, "S1A.13"), value(off, "F8995.2")]).toEqual(["3000", "0", "0", "1858.7"]);
    expect(off.result().people[0]!.unhandled).toEqual([]);
  });
});

describe("Form 2441, lines 12 and 21: dependent care benefits over the plan's exclusion, or in box 1 (incident SUG-13333, SUG-13371; tax check SUG-13826 F1, SUG-14027)", () => {
  const OVER =
    "Some or all of your dependent care benefits in box 10 are over your plan's exclusion or already in your wages in box 1: Form 2441 then leaves them out of line 12, or enters no more than your plan's maximum on line 21, which this app doesn't work out yet";
  const SPOUSE_OVER =
    "Some or all of your spouse's dependent care benefits in box 10 are over their plan's exclusion or already in their wages in box 1: Form 2441 then leaves them out of line 12, or enters no more than their plan's maximum on line 21, which this app doesn't work out yet";
  const ASK =
    "Some or all of the dependent care benefits in box 10 of your 2026 W-2s are over what your employer's plan lets you exclude, or your employer included some or all of them in your wages in box 1";

  /**
   * The tax check's probe (SUG-13226): head of household, one child, box 1 $5,500, which holds $1,000 of care an employer
   * provided over its plan's $5,000, box 10 $6,000 and care of $6,000, all paid by the account.
   */
  function probe(answers: Record<string, string | boolean>): EngineInput {
    const input = golden("us-2026", "care-benefits-taxable").input;
    input.slips = [{ id: "w", person: "p1", type: "W2", issuer: "Globex", boxes: { 1: "5500", 2: "0", 3: "5500", 4: "341", 5: "5500", 6: "79.75", 10: "6000" } }];
    input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, careExpenses: "6000", careAccountPaid: "6000" };
    // The case answers No; the tests give their own answer, or none.
    const { careBenefitsOverPlanOrInWages: _, ...given } = input.answers.p1!;
    input.answers.p1 = { ...given, careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", wantsPublicBenefit: "no", ...answers };
    return input;
  }
  const lines = (input: EngineInput, ...ids: string[]) => {
    const evaluation = new Evaluation(rules, input);
    return ids.map((id) => evaluation.line("p1", id).value?.toString() ?? null);
  };

  it("asks the person with box 10, with no usual answer, so the return waits for it", () => {
    const result = new Evaluation(rules, probe({})).result().people[0]!;
    expect(result.questions).toContain("careBenefitsOverPlanOrInWages");
    expect(result.missing.map((item) => item.question)).toEqual(["careBenefitsOverPlanOrInWages"]);
    expect(result.lines.find((line) => line.id === "F1040.24")?.status).toBe("missing");
    const question = rules.questions.get("careBenefitsOverPlanOrInWages")!;
    expect(question.module).toBe("credits");
    expect(question.default).toBeUndefined();
    expect(question.ask).toBe(ASK);
    // The help quotes each year's limits: 2026's, and 2025's from the same question.
    expect(question.help).toContain("lower than the law's limit of $7,500 ($3,750 if married filing separately, unless you're treated as unmarried for it).");
    expect(rules2025.questions.get("careBenefitsOverPlanOrInWages")!.help).toContain("lower than the law's limit of $5,000 ($2,500 if married filing separately, unless you're treated as unmarried for it).");
    for (const point of [
      "on-site day care, can be worth more than the plan's maximum, and all of a highly paid employee's benefits can become taxable when the plan fails the tests for highly paid employees.",
      "the plan's documents",
      "that employer's own plan",
      "Form 2441, line 12 leaves out what is already in box 1, and line 21 takes no more than the plan's maximum.",
    ]) {
      expect(question.help).toContain(point);
    }
  });

  it("refuses a Yes, naming line 12 and box 1, instead of taking box 10 whole", () => {
    const evaluation = new Evaluation(rules, probe({ careBenefitsOverPlanOrInWages: true }));
    const result = evaluation.result().people[0]!;
    expect(result.unhandled).toEqual([OVER]);
    expect(result.missing).toEqual([]);
    expect(evaluation.line("p1", "F2441.12").value).toBeNull();
    expect(result.lines.find((line) => line.id === "F1040.24")?.value).toBeNull();
    // Today's amounts would tax $500 of box 1 again on line 1e and raise the EIC and the ACTC (SUG-13226): none is given.
    expect(lines(probe({ careBenefitsOverPlanOrInWages: true }), "F1040.1e", "F1040.27a", "F1040.28")).toEqual([null, null, null]);
  });

  it("keeps line 12 at box 10 on a No: box 10 is within the plan", () => {
    const input = probe({ careBenefitsOverPlanOrInWages: false });
    const result = new Evaluation(rules, input).result().people[0]!;
    expect(result.missing).toEqual([]);
    expect(result.unhandled).toEqual([]);
    expect(lines(input, "F2441.12", "F2441.25", "F2441.26", "F1040.1e", "F1040.27a", "F1040.28")).toEqual(["6000", "5500", "500", "500", "2049", "525"]);
  });

  it("asks each spouse filing jointly only for their own W-2s, and refuses the spouse's Yes in words about the spouse", () => {
    const joint = (answers: Record<string, string | boolean>) => {
      const input = golden("us-2026", "care-benefits-and-credit").input;
      // Box 10 is on the spouse's W-2 only, and the person preparing has no answer.
      input.slips = input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: slip.person === "p2" ? "5000" : "0" } }));
      const { careBenefitsOverPlanOrInWages: _, ...own } = input.answers.p1!;
      input.answers.p1 = own;
      input.answers.p2 = { ...input.answers.p2, ...answers };
      return input;
    };
    const asked = new Evaluation(rules, joint({})).result();
    expect(asked.people[0]!.questions).not.toContain("careBenefitsOverPlanOrInWages");
    expect(asked.people[1]!.questions).toContain("careBenefitsOverPlanOrInWages");
    expect(asked.people[1]!.missing.map((item) => item.question)).toEqual(["careBenefitsOverPlanOrInWages"]);
    // A Yes: the joint return, the person preparing's, says why it is refused, about the spouse.
    const refused = new Evaluation(rules, joint({ careBenefitsOverPlanOrInWages: true })).result();
    expect(refused.people[0]!.unhandled).toEqual([SPOUSE_OVER]);
    expect(refused.people[1]!.unhandled).toEqual([]);
    expect(refused.people[0]!.lines.find((line) => line.id === "F1040.24")?.value).toBeNull();
    // A No: line 12 is the spouse's box 10, as before.
    const no = new Evaluation(rules, joint({ careBenefitsOverPlanOrInWages: false }));
    expect(no.result().people.flatMap((person) => [...person.missing, ...person.unhandled])).toEqual([]);
    expect(no.line("p1", "F2441.12").value?.toString()).toBe("5000");
    // Their own Yes too, when the person preparing has box 10 as well, each in their own words.
    const both = joint({ careBenefitsOverPlanOrInWages: true });
    both.slips = both.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: "2500" } }));
    both.answers.p1 = { ...both.answers.p1, careBenefitsOverPlanOrInWages: true };
    expect(new Evaluation(rules, both).result().people[0]!.unhandled).toEqual([OVER, SPOUSE_OVER]);
  });

  it("takes both spouses' box 10 together on a joint return where each has it and each answers No (PR #281's review, F4)", () => {
    const input = golden("us-2026", "care-benefits-and-credit").input;
    input.slips = input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: slip.person === "p2" ? "3000" : "2000" } }));
    input.answers.p1 = { ...input.answers.p1, careBenefitsOverPlanOrInWages: false };
    input.answers.p2 = { ...input.answers.p2, careBenefitsOverPlanOrInWages: false };
    const evaluation = new Evaluation(rules, input);
    const result = evaluation.result();
    expect(result.people.map((person) => person.questions.includes("careBenefitsOverPlanOrInWages"))).toEqual([true, true]);
    expect(result.people.flatMap((person) => [...person.missing, ...person.unhandled])).toEqual([]);
    expect([evaluation.line("p1", "US.careBox10").value?.toString(), evaluation.line("p1", "F2441.12").value?.toString()]).toEqual(["5000", "5000"]);
    // Each spouse's own part is theirs.
    expect([evaluation.line("p1", "US.ownCareBenefits").value?.toString(), evaluation.line("p2", "US.ownCareBenefits").value?.toString()]).toEqual(["2000", "3000"]);
  });

  it("asks Part III's questions, on Personal info too, before the answer: they read box 10, which is line 12 on every return that isn't refused", () => {
    const result = new Evaluation(rules, probe({})).result();
    expect(result.people[0]!.questions).toEqual(expect.arrayContaining(["paidForCare", "careBenefitsCarriedOver", "careBenefitsOverPlanOrInWages"]));
    expect(result.dependants[0]!.questions).toContain("careAccountPaid");
    // And Personal info offers its starting amount, the smaller of the care and the benefits, as with a No.
    const offered = (answers: Record<string, string | boolean>) => {
      const input = probe(answers);
      return new Evaluation(rules, input).line(input.family.dependants[0]!.id, "DEP.careAccountSuggest").value?.toString() ?? null;
    };
    expect([offered({}), offered({ careBenefitsOverPlanOrInWages: false })]).toEqual(["6000", "6000"]);
    // No dependant: whether you paid for care is still asked with box 10, as before.
    const alone = new Evaluation(rules, oneW2({ wages: "40000", box10: "3000" })).result().people[0]!;
    expect(alone.questions).toEqual(expect.arrayContaining(["paidForCare", "careBenefitsOverPlanOrInWages"]));
  });

  it("asks each spouse filing separately about their own W-2s, and refuses only the return whose answer is Yes", () => {
    const separate = (p1: boolean, p2: boolean) => {
      const input = oneW2({ wages: "40000", separate: true, box10: "2000" });
      input.people.push({ id: "p2", name: "Sam", role: "spouse", birthDate: "1992-06-06", province: "FL", residentAllYear: true });
      input.answers.p1 = { ...input.answers.p1, careBenefitsOverPlanOrInWages: p1, careBenefitsCarriedOver: "0", careBenefitsForfeited: "0" };
      input.answers.p2 = { ...NO, spouseItemizes: false, paidForCare: false, qualifyingChildOfOther: "no", careBenefitsOverPlanOrInWages: p2, careBenefitsCarriedOver: "0", careBenefitsForfeited: "0" };
      input.slips.push({ id: "s", person: "p2", type: "W2", issuer: "Initech", boxes: { 1: "30000", 2: "0", 5: "30000", 6: "435", 10: "1500" } });
      return new Evaluation(rules, input);
    };
    const asked = separate(false, false).result();
    expect(asked.people.map((person) => person.questions.includes("careBenefitsOverPlanOrInWages"))).toEqual([true, true]);
    expect([separate(false, false).line("p1", "F2441.12").value?.toString(), separate(false, false).line("p2", "F2441.12").value?.toString()]).toEqual(["2000", "1500"]);
    const theirs = separate(false, true);
    expect(theirs.result().people.map((person) => person.unhandled)).toEqual([[], [OVER]]);
    expect(theirs.line("p1", "F2441.12").value?.toString()).toBe("2000");
    expect(theirs.line("p2", "F2441.12").value).toBeNull();
  });

  it("doesn't ask a spouse filing jointly whose box 10 is over the law's limit, which stays refused on their side, nor anyone before the filing status is known", () => {
    const joint = golden("us-2026", "care-benefits-and-credit").input;
    joint.slips = joint.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: slip.person === "p2" ? "7500.01" : "1000" } }));
    const over = new Evaluation(rules, joint).result();
    expect(over.people[1]!.questions).not.toContain("careBenefitsOverPlanOrInWages");
    expect(over.people[0]!.unhandled).toEqual([]);
    expect(over.people[1]!.unhandled).toEqual(["Dependent care benefits over $7,500 in box 10 of a W-2: the part over the plan's limit is already in box 1, which this app doesn't separate"]);
    // The person preparing, within the limit, is still asked.
    expect(over.people[0]!.questions).toContain("careBenefitsOverPlanOrInWages");
    // Married with no filing status yet: no one is asked until it is chosen.
    const unknown = golden("us-2026", "care-benefits-and-credit").input;
    unknown.slips = unknown.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: "1000" } }));
    const { filingStatus: _, ...family } = unknown.family;
    unknown.family = family;
    for (const person of ["p1", "p2"] as const) delete unknown.answers[person]!.careBenefitsOverPlanOrInWages;
    expect(new Evaluation(rules, unknown).result().people.map((person) => person.questions.includes("careBenefitsOverPlanOrInWages"))).toEqual([false, false]);
  });

  it("lists a spouse's unanswered question under their name on the joint return's Finish, and their refusal once", () => {
    const joint = (answer?: boolean) => {
      const input = golden("us-2026", "care-benefits-and-credit").input;
      input.slips = input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: slip.person === "p2" ? "5000" : "0" } }));
      const { careBenefitsOverPlanOrInWages: _, ...own } = input.answers.p1!;
      const { careBenefitsOverPlanOrInWages: __, ...theirs } = input.answers.p2!;
      input.answers.p1 = own;
      input.answers.p2 = answer === undefined ? theirs : { ...theirs, careBenefitsOverPlanOrInWages: answer };
      const [alex, sam] = new Evaluation(rules, input).result().people;
      const year = { rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] };
      return printBlockers(year, alex!, { name: "Eli", result: sam!, joint: true })
        .map((blocker) => blocker.text)
        .filter((text) => text.includes("box 10"));
    };
    expect(joint()).toEqual([`Eli: needed: ${ASK}.`]);
    expect(joint(true)).toEqual([SPOUSE_OVER]);
  });

  /**
   * The tax check's probe (a) (SUG-13826, F1): head of household, one child, box 1 $50,000, box 10 $6,000 from a plan
   * whose maximum is $5,000, and $6,000 of care, all paid by the account. The employer left the $1,000 over the plan out
   * of box 1, against the W-2 instructions, so none of box 10 is in box 1 and line 12 keeps it all, while line 21 is the
   * plan's $5,000, not the law's $7,500. The honest answer is Yes, and it is refused.
   */
  function probeA(answers: Record<string, string | boolean>): EngineInput {
    const input = probe(answers);
    input.slips = [{ id: "w", person: "p1", type: "W2", issuer: "Globex", boxes: { 1: "50000", 2: "4000", 3: "50000", 4: "3100", 5: "50000", 6: "725", 10: "6000" } }];
    return input;
  }

  it("refuses a Yes for box 10 over the plan's maximum that the employer left out of box 1 (probe (a): tax too low on a No)", () => {
    const evaluation = new Evaluation(rules, probeA({ careBenefitsOverPlanOrInWages: true }));
    const result = evaluation.result().people[0]!;
    expect(result.unhandled).toEqual([OVER]);
    expect(result.missing).toEqual([]);
    expect(evaluation.line("p1", "F2441.12").value).toBeNull();
    // A No stays as on main: line 12 is box 10 and line 21 the law's limit, so none of the $6,000 is taxed. Right would be
    // lines 21 and 25 at $5,000 and $1,000 taxed on line 26 (i2441 (2026), line 21; Pub. 503 (2026)), which the Yes refuses.
    const no = probeA({ careBenefitsOverPlanOrInWages: false });
    expect(new Evaluation(rules, no).result().people[0]!.unhandled).toEqual([]);
    expect(lines(no, "F2441.12", "F2441.21", "F2441.25", "F2441.26", "F1040.1e")).toEqual(["6000", "7500", "6000", "0", "0"]);
    // Line 25 isn't more than line 12, so carePlanLimitLower isn't reached: only this question asks it.
    expect(new Evaluation(rules, no).result().people[0]!.questions).not.toContain("carePlanLimitLower");
  });

  it("refuses a Yes for box 10 the employer put in box 1 for another reason, within the plan (probe (b): tax too high on a No)", () => {
    // $2,500 of the $5,000 in box 10 is in box 1 too: an employer that believes the employee can exclude only the
    // separate-return half (Pub. 15-B (2026), p. 10). Line 12 leaves it out; on a No, line 26 taxes it again.
    const input = probe({ careBenefitsOverPlanOrInWages: true });
    input.slips = [{ id: "w", person: "p1", type: "W2", issuer: "Globex", boxes: { 1: "42500", 2: "3500", 3: "42500", 4: "2635", 5: "42500", 6: "616.25", 10: "5000" } }];
    input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, careExpenses: "5000", careAccountPaid: "5000" };
    expect(new Evaluation(rules, input).result().people[0]!.unhandled).toEqual([OVER]);
  });

  it("asks the reworded question of a year saved with the old answer, whatever it was, and reads the old one nowhere (SUG-14027, decision 2)", () => {
    expect(rules.questions.get("careBenefitsOverPlanOrInWages")!.replaces).toEqual(["careBenefitsOverPlan"]);
    expect(rules2025.questions.get("careBenefitsOverPlanOrInWages")!.replaces).toEqual(["careBenefitsOverPlan"]);
    for (const old of [false, true]) {
      const result = new Evaluation(rules, probeA({ careBenefitsOverPlan: old })).result().people[0]!;
      expect(result.missing.map((item) => item.question)).toEqual(["careBenefitsOverPlanOrInWages"]);
      expect(result.questions).not.toContain("careBenefitsOverPlan");
      // Not refused as an answer the year doesn't use: it stays a question of the year, read by nothing.
      expect(result.unhandled).toEqual([]);
      expect(result.lines.find((line) => line.id === "F1040.24")?.status).toBe("missing");
    }
    // The spouse's too, on a joint return.
    const joint = golden("us-2026", "care-benefits-and-credit").input;
    joint.slips = joint.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: "2000" } }));
    for (const person of ["p1", "p2"] as const) {
      const { careBenefitsOverPlanOrInWages: _, ...rest } = joint.answers[person]!;
      joint.answers[person] = { ...rest, careBenefitsOverPlan: false };
    }
    const both = new Evaluation(rules, joint).result();
    expect(both.people.map((person) => person.missing.map((item) => item.question))).toEqual([["careBenefitsOverPlanOrInWages"], ["careBenefitsOverPlanOrInWages"]]);
  });

  it("asks no one without box 10, as with a grace-period carryover only, or with box 10 over the law's limit, which stays refused", () => {
    const carryover = new Evaluation(rules, golden("us-2026", "ny-hoh-carryover-no-box10").input).result().people[0]!;
    expect(carryover.questions).toContain("careBenefitsCarriedOver");
    expect(carryover.questions).not.toContain("careBenefitsOverPlanOrInWages");
    const over = new Evaluation(rules, probe({})).result().people[0]!;
    expect(over.questions).toContain("careBenefitsOverPlanOrInWages");
    const law = probe({});
    law.slips = law.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 10: "7500.01" } }));
    const refused = new Evaluation(rules, law).result().people[0]!;
    expect(refused.questions).not.toContain("careBenefitsOverPlanOrInWages");
    expect(refused.unhandled).toEqual(["Dependent care benefits over $7,500 in box 10 of a W-2: the part over the plan's limit is already in box 1, which this app doesn't separate"]);
  });
});

// 2026 extends rules/us/2025/ (care.yaml, education.yaml, adjustments.yaml), so these questions are 2025's with the
// years a year on: each help says what the care credit, the education credits and the HSA deduction leave out or count,
// so that an amount entered as the help says is one the law allows (incident SUG-8967, Fix B: 2026 Instructions for Form
// 2441 p. 2 and Pub. 503 (2025) pp. 6 and 7; draft 2026 Instructions for Form 8863 pp. 1, 4 and 6; 2026 Instructions for Form
// 8889, line 2).
describe("the 2026 care, education and HSA questions", () => {
  const help = (ruleSet: typeof rules, id: string) => ruleSet.questions.get(id)!.help ?? "";
  const yearOn = (text: string) => text.replace(/\b20\d\d\b/g, (year) => String(Number(year) + 1));
  const QUESTIONS = ["paidForCare", "careExpenses", "educationExpenses", "studentExpenses", "hasHsa", "hsaContributions"];

  it("leave out of care what Form 2441 says isn't care, and count the employment taxes on a care provider's wages", () => {
    expect(help(rules, "paidForCare")).toContain("Not overnight camp, summer school or tutoring, school from kindergarten up,");
    const care = help(rules, "careExpenses");
    expect(care).toContain("including what dependent care benefits from your employer paid, and your share of the employment taxes on a care provider's wages");
    expect(care).toContain("Care outside your home counts for someone 13 or older only if they regularly spend at least 8 hours a day in your home");
    expect(care).toContain(
      "Not food or clothing, unless it is a small part of the care and its cost can't be separated from it; school from kindergarten up, summer school, tutoring or overnight camp; transportation, unless the care provider takes them to or from the care; child support; care paid back to you by a state social service agency; or an expense you also deduct as a medical expense",
    );
    expect(care).toContain("For a child who turned 13 in 2026 and can care for themselves, only care before their birthday");
  });

  it("ask for education expenses with each credit's rule for books, less refunds, and name the Form 1098-T either credit needs", () => {
    const own = help(rules, "educationExpenses");
    expect(own).toContain("Tuition and the fees you had to pay the school to enroll or attend, that you paid in 2026 for your own courses");
    expect(own).toContain("and less refunds of these expenses received in 2026, or after it but before you file");
    expect(own).toContain(
      "Books, supplies and equipment your courses need count for the American opportunity credit wherever you bought them, but for the lifetime learning credit only if you had to pay them to the school to enroll or attend",
    );
    expect(own).toContain(
      "Either credit needs a Form 1098-T from the school for 2026, unless the school doesn't have to send one, or didn't send it though you asked for it after its deadline and before you file, and helped it get what it needed: then keep proof of your enrollment and of what you paid",
    );
    // Box 1 of Form 1098-T is already less the school's refunds in the year of that year's payments, box 5 is the
    // scholarships the school handled, and box 10 is an insurer's refunds, on the insurer's own Form 1098-T: the amount
    // offered from the 1098-T (US.tuitionStatements) takes them off, so taking them off again would count them twice.
    expect(own).toContain(
      "Start from box 1 of your Forms 1098-T, less boxes 5 and 10 (an insurer that refunded tuition sends its own Form 1098-T, with box 10): box 1 is already less what the school refunded in 2026 of what it was paid in 2026, box 5 is the scholarships and grants the school handled, and box 10 is what an insurer refunded, so don't take those off again",
    );
    expect(own).not.toContain("course materials the school requires");
    const theirs = help(rules, "studentExpenses");
    expect(theirs).toContain("Tuition and the fees they had to pay the school to enroll or attend, paid in 2026 by you or by them");
    expect(theirs).toContain("and less refunds of these expenses received in 2026, or after it but before you file");
    expect(theirs).toContain(
      "Books, supplies and equipment their courses need count for the American opportunity credit wherever they were bought, but for the lifetime learning credit only if they had to be paid to the school to enroll or attend",
    );
    expect(theirs).toContain(
      "Either credit needs a Form 1098-T from the school for 2026, unless the school doesn't have to send one, or didn't send it though you or they asked for it after its deadline and before you file, and helped it get what it needed: then keep proof of their enrollment and of what was paid",
    );
    expect(theirs).toContain(
      "Start from box 1 of their Forms 1098-T, less boxes 5 and 10 (an insurer that refunded tuition sends its own Form 1098-T, with box 10): box 1 is already less what the school refunded in 2026 of what it was paid in 2026, box 5 is the scholarships and grants the school handled, and box 10 is what an insurer refunded, so don't take those off again",
    );
    expect(theirs).not.toContain("course materials the school requires");
    // The expenses are asked before the credit is chosen, so both rules are said there, and the choice comes after.
    const about = [...rules.questions.values()].filter((question) => question.module === "about").map((question) => question.id);
    expect(about).toEqual(expect.arrayContaining(["educationExpenses", "educationCredit", "studentExpenses", "studentCredit"]));
    expect(about.indexOf("educationExpenses")).toBeLessThan(about.indexOf("educationCredit"));
    expect(about.indexOf("studentExpenses")).toBeLessThan(about.indexOf("studentCredit"));
  });

  it("ask for HSA contributions made by you, or by someone else for you, but not by your employer", () => {
    expect(rules.questions.get("hsaContributions")!.ask).toBe("HSA contributions for 2026 made by you, or by someone else for you, but not by your employer");
    expect(help(rules, "hsaContributions")).toContain("Such as money a parent or a relative put in your HSA for you.");
    expect(help(rules, "hsaContributions")).toContain(
      "Not your employer's, or your pre-tax contributions through your employer's payroll (a cafeteria plan): those are in box 12 of your W-2, code W",
    );
    // Form 5498-SA's box 2 holds every contribution made in the year, the employer's included, and box 3 the next
    // year's for this one: neither is line 2's amount by itself.
    expect(help(rules, "hsaContributions")).toContain(
      "Your HSA's Form 5498-SA isn't this amount by itself: its box 2 also holds your employer's contributions, money moved from an IRA and what was put in during 2026 for 2025, and box 3 what was put in during 2027 for 2026",
    );
    expect(help(rules, "hsaContributions")).not.toContain("Form 5498-SA shows them");
    expect(help(rules, "hasHsa")).toContain("even if only your employer, your payroll or someone else put money in");
    expect(rules.lines.get("F8889.2")!.label).toBe("HSA contributions you made, or others made for you");
  });

  it("are 2025's, a year on", () => {
    for (const id of QUESTIONS) {
      expect(help(rules, id), id).toBe(yearOn(help(rules2025, id)));
      expect(rules.questions.get(id)!.ask, id).toBe(yearOn(rules2025.questions.get(id)!.ask));
    }
  });
});

describe("the law's changes for 2026", () => {
  // The golden cases (test/golden/us-2026/, SUG-4230 §4) match each change to the cent; these check what a case can't:
  // which questions are asked, and what each refusal says.
  const evaluate = (input: EngineInput) => new Evaluation(rules, input);
  const person = (input: EngineInput, personId = "p1") => evaluate(input).result().people.find((each) => each.personId === personId)!;
  const value = (input: EngineInput, id: string, personId = "p1") => evaluate(input).line(personId, id).value?.toString() ?? null;
  const without = (input: EngineInput, personId: string, ...ids: string[]) => {
    const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
    for (const id of ids) delete copy.answers[personId]![id];
    return copy;
  };
  const answering = (input: EngineInput, personId: string, answers: Record<string, unknown>) => {
    const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
    copy.answers[personId] = { ...copy.answers[personId], ...answers } as EngineInput["answers"][string];
    return copy;
  };
  // How 2026 orders the 60% limit on cash gifts and the 50% limit is open until the 2026 Pub. 526 (tax check SUG-9231,
  // T1): Taxi Lead decided on card e7e43204 to refuse where the two readings can differ, taking no side.
  const LIMITS_OPEN = "Noncash gifts, when they and your cash gifts come to more than 50% of AGI: how the 60% limit on cash gifts and the 50% limit apply together in 2026 is open until the IRS publishes its 2026 Pub. 526, so this app doesn't work them out yet";
  const LINE_7 = "Do you want to receive your federal public benefit?";
  const LINE_8 = "Are you a U.S. citizen, U.S. national, or qualified alien?";
  const LINE_8_JOINT = "Are you or your spouse a U.S. citizen, U.S. national, or qualified alien?";

  it("asks Schedule 3-A's line 7 when line 6 is over 0, line 8 only after a Yes, and finishes the return only with them", () => {
    const eligible = golden("us-2026", "public-benefit-eligible").input;
    const unanswered = without(eligible, "p1", "wantsPublicBenefit", "publicBenefitEligible");
    expect(person(unanswered).missing.map((each) => each.ask)).toEqual([LINE_7]);
    expect(person(unanswered).questions).not.toContain("publicBenefitEligible");
    // No answer, no benefit: the refund isn't worked out until line 7 is answered.
    expect(value(unanswered, "F1040.34")).toBeNull();
    const yesOnly = without(eligible, "p1", "publicBenefitEligible");
    expect(person(yesOnly).missing.map((each) => each.ask)).toEqual([LINE_8]);
    expect(value(yesOnly, "F1040.32b")).toBeNull();
    expect(value(yesOnly, "F1040.34")).toBeNull();
    // A No on line 7 asks nothing more, and takes line 6 back on line 32b.
    const declined = answering(without(eligible, "p1", "publicBenefitEligible"), "p1", { wantsPublicBenefit: "no" });
    expect(person(declined).missing).toEqual([]);
    expect(person(declined).questions).not.toContain("publicBenefitEligible");
    expect([value(declined, "S3A.6"), value(declined, "S3A.8"), value(declined, "F1040.32b")]).toEqual(["10452", "0", "10452"]);
    // None has a default: each is a choice, which the Credits page never saves as none (a yes/no not added is saved as
    // a No). Line 8 isn't the social security number's question, and its answer, a status, is kept off the worksheet.
    for (const id of ["wantsPublicBenefit", "publicBenefitEligible", "publicBenefitEligibleJoint"]) {
      const question = rules.questions.get(id)!;
      expect([question.type, question.options, question.default, question.module], id).toEqual(["choice", ["yes", "no"], undefined, "credits"]);
    }
    expect(rules.questions.get("publicBenefitEligible")!.ask).toBe(LINE_8);
    expect(rules.questions.get("publicBenefitEligibleJoint")!.ask).toBe(LINE_8_JOINT);
    expect([rules.questions.get("publicBenefitEligible")!.identifier, rules.questions.get("publicBenefitEligibleJoint")!.identifier]).toEqual([true, true]);
  });

  it("asks neither when line 6 is 0", () => {
    // An EIC of $2 against $343 of tax (eic-no-child-last-row), and a return with no refundable credit.
    for (const name of ["eic-no-child-last-row", "charity-non-itemizer-single"]) {
      const input = golden("us-2026", name).input;
      expect(value(input, "S3A.6"), name).toBe("0");
      expect(person(input).questions, name).not.toContain("wantsPublicBenefit");
      expect(person(input).questions, name).not.toContain("publicBenefitEligible");
      expect(person(input).questions, name).not.toContain("publicBenefitEligibleJoint");
    }
  });

  it("keeps line 8 apart from a social security number: a valid SSN with a No still takes the benefit back", () => {
    const input = golden("us-2026", "public-benefit-not-eligible").input;
    expect([input.answers.p1!.hasValidSSN, input.answers.p1!.publicBenefitEligible]).toEqual([true, "no"]);
    expect([value(input, "S3A.8"), value(input, "F1040.32b"), value(input, "F1040.34")]).toEqual(["10452", "10452", "500"]);
  });

  it("asks a joint return once, on the person preparing's, whatever number the other spouse has", () => {
    // Married filing jointly with line 6 over 0 (ca-joint-young-children), the spouse with an ITIN: one spouse being a
    // citizen, national or qualified alien keeps the benefit for the whole return.
    const joint = answering(golden("us-2026", "ca-joint-young-children").input, "p2", { hasValidSSN: false, tin: "itin" });
    const line6 = value(joint, "S3A.6");
    expect(Number(line6)).toBeGreaterThan(0);
    expect(person(joint, "p2").questions).not.toContain("wantsPublicBenefit");
    expect(person(joint, "p2").questions).not.toContain("publicBenefitEligibleJoint");
    expect(person(joint, "p1").questions).not.toContain("publicBenefitEligible");
    expect([value(joint, "S3A.8"), value(joint, "F1040.32b")]).toEqual(["0", "0"]);
    expect(person(joint, "p2").missing).toEqual([]);
    expect(person(without(joint, "p1", "publicBenefitEligibleJoint")).missing.map((each) => each.ask)).toEqual([LINE_8_JOINT]);
    const no = answering(joint, "p1", { publicBenefitEligibleJoint: "no" });
    expect([value(no, "S3A.8"), value(no, "F1040.32b")]).toEqual([line6, line6]);
  });

  it("asks each separate return its own: only the filer's status counts", () => {
    // Married filing separately, living apart, with line 6 over 0 on p1's return (eic-separate-living-apart).
    const separate = golden("us-2026", "eic-separate-living-apart").input;
    expect(separate.family.filingStatus).toBe("separate");
    expect(value(separate, "S3A.6")).toBe("6127");
    const no = answering(separate, "p1", { publicBenefitEligible: "no" });
    expect([value(no, "S3A.8"), value(no, "F1040.32b")]).toEqual(["6127", "6127"]);
    // The other spouse's answers don't reach p1's return.
    const otherSays = answering(answering(separate, "p2", { wantsPublicBenefit: "yes", publicBenefitEligible: "yes" }), "p1", { publicBenefitEligible: "no" });
    expect(value(otherSays, "F1040.32b")).toBe("6127");
    expect(rules.questions.get("publicBenefitEligible")!.help).toContain("only your own status counts");
  });

  it("asks line 8 again when the filing status changes: a joint return's answer is about either spouse, any other return's about the filer", () => {
    // Alex, with $20,000 of wages and two children: the EIC and ACTC are more than the tax, filed jointly or separately
    // (living apart, with a spouse who isn't a nonresident alien, and not paying over half the cost of the home, so not
    // head of household). The answers stay stored when the filing status changes; line 8's don't carry over.
    const LINES_7_8 = ["wantsPublicBenefit", "publicBenefitEligible", "publicBenefitEligibleJoint"];
    const joint = answering(oneW2({ wages: "20000", joint: true, dependants: 2 }), "p1", { wantsPublicBenefit: "yes", publicBenefitEligibleJoint: "yes" });
    const separate = answering(oneW2({ wages: "20000", separate: true, dependants: 2 }), "p1", { livedApartLastSixMonths: true, spouseNonresidentAlien: false, paidHalfOfHome: false, wantsPublicBenefit: "yes", publicBenefitEligible: "yes", separateSpouseBoxes: false });
    for (const [input, asked] of [[joint, "publicBenefitEligibleJoint"], [separate, "publicBenefitEligible"]] as const) {
      expect(Number(value(input, "S3A.6")), asked).toBeGreaterThan(0);
      expect(person(input).missing, asked).toEqual([]);
      expect(person(input).questions.filter((id) => LINES_7_8.includes(id)), asked).toEqual(["wantsPublicBenefit", asked]);
      expect(value(input, "F1040.32b"), asked).toBe("0");
    }
    // Filed separately, the joint return's Yes about either spouse isn't read: line 8 asks about the filer alone.
    const nowSeparate = answering(separate, "p1", { publicBenefitEligibleJoint: "yes" });
    delete nowSeparate.answers.p1!.publicBenefitEligible;
    expect(person(nowSeparate).missing.map((each) => each.ask)).toEqual([LINE_8]);
    expect(value(nowSeparate, "F1040.32b")).toBeNull();
    // Filed jointly, the separate return's Yes about the filer alone isn't read: line 8 asks about either spouse.
    const nowJoint = answering(joint, "p1", { publicBenefitEligible: "yes" });
    delete nowJoint.answers.p1!.publicBenefitEligibleJoint;
    expect(person(nowJoint).missing.map((each) => each.ask)).toEqual([LINE_8_JOINT]);
    expect(value(nowJoint, "F1040.32b")).toBeNull();
  });

  it("takes mortgage insurance premiums down by 10% for each $1,000 ($500 separately), or part, of AGI over $100,000 ($50,000)", () => {
    const premiums = (agi: string, separate = false) => {
      const input = golden("us-2026", "mortgage-insurance-premiums").input;
      input.slips.find((slip) => slip.type === "W2")!.boxes["1"] = agi;
      if (separate) Object.assign(input.family, { maritalStatus: "married", filingStatus: "separate" });
      return value(separate ? answering(input, "p1", { partnerNotMarried: false, livedApartAllYear: true, spouseItemizes: true, spouseNonresidentAlien: false }) : input, "SA.8d");
    };
    // Nothing is left over $109,000 ($54,500): at $109,000 the $9,000 over takes 90% off.
    expect([premiums("100000"), premiums("100000.01"), premiums("104500"), premiums("109000"), premiums("109000.01")]).toEqual(["1200", "1080", "600", "120", "0"]);
    expect([premiums("50000", true), premiums("50000.01", true), premiums("54000", true), premiums("54500", true), premiums("54500.01", true)]).toEqual(["1200", "1080", "240", "120", "0"]);
  });

  it("refuses mortgage insurance premiums on a loan that doesn't qualify, even with no interest on the Form 1098", () => {
    const input = golden("us-2026", "mortgage-insurance-premiums").input;
    const lender = input.slips.find((slip) => slip.type === "F1098")!;
    delete lender.boxes["1"];
    expect(value(input, "SA.8d")).toBe("600");
    lender.boxes["2"] = "760000";
    expect(person(input).unhandled).toContain(
      "Mortgage insurance premiums on a loan of more than $750,000 ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, aren't worked out by this app",
    );
    // A loan not used to buy, build or improve the home, of any size, is refused too (PR #92's review, F16).
    lender.boxes["2"] = "200000";
    expect(person(input).unhandled).not.toContain("Mortgage insurance premiums on a loan of more than $750,000 ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, aren't worked out by this app");
    expect(person(answering(input, "p1", { mortgageQualifies: "no" })).unhandled).toContain("Mortgage insurance premiums on a loan of more than $750,000 ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, aren't worked out by this app");
    // On a joint return the two spouses' loans count together: $600,000 and $200,000 are over $750,000.
    const joint = golden("us-2026", "itemized-joint").input;
    joint.slips.push({ id: "p2-m1098", person: "p2", type: "F1098", issuer: "Other Lender", boxes: { 1: "6000", 2: "200000", 5: "900" } });
    expect(person(joint).unhandled).toContain("Mortgage insurance premiums on a loan of more than $750,000 ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, aren't worked out by this app");
    joint.slips.at(-1)!.boxes["2"] = "100000";
    expect(person(joint).unhandled).not.toContain("Mortgage insurance premiums on a loan of more than $750,000 ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, aren't worked out by this app");
  });

  it("asks whether the mortgages qualify only with mortgage interest or insurance on the return", () => {
    // From 2026 a donor adds Itemized deductions for line 12f's gifts: without a Form 1098 (charity-non-itemizer-single)
    // line 10 is 0, so the gifts' card doesn't ask about mortgages (PR #92's review, F8). With one, it does.
    const question = rules.questions.get("mortgageQualifies")!;
    expect(question.askedWhen).toEqual({ line: "SA.10" });
    const donor = golden("us-2026", "charity-non-itemizer-single").input;
    const owner = golden("us-2026", "mortgage-insurance-premiums").input;
    for (const [input, asked] of [[donor, false], [owner, true]] as const) {
      expect(partApplies(rules, question, () => "", (line) => value(input, line) !== "0"), String(asked)).toBe(asked);
      expect(person(input).questions.includes("mortgageQualifies"), String(asked)).toBe(asked);
    }
  });

  it("needs one spouse's social security number for the education credits on a joint return, even for the other spouse's own expenses", () => {
    // A joint return (itemized-joint's couple) where the spouse with no SSN valid for employment paid their own tuition:
    // the return can take the credits, for that spouse's expenses too (IRC 25A(g)(1)(A)(ii) asks the student's number
    // only for someone other than the taxpayer or the spouse). With neither spouse's number, it can't.
    const base = golden("us-2026", "itemized-joint").input;
    const studying = (hasValidSSN: boolean) =>
      answering(answering(base, "p1", { paidForEducation: true, educationExpenses: "0" }), "p2", {
        paidForEducation: true, educationExpenses: "4000", educationCredit: "llc", fullTimeStudent: false, hasValidSSN, ...(hasValidSSN ? {} : { tin: "itin" }),
      });
    expect(value(studying(true), "US.ownStudentExpenses", "p2")).toBe("4000");
    expect(value(studying(false), "US.ownStudentExpenses", "p2")).toBe("4000");
    expect(value(studying(false), "US.educationAllowed")).toBe("1");
    expect(value(answering(studying(false), "p1", { hasValidSSN: false, tin: "itin" }), "US.educationAllowed")).toBe("0");
  });

  it("counts gifts only over 0.5% of AGI, and the floor is 0 at an AGI of zero or less", () => {
    const input = golden("us-2026", "charity-floor-itemized").input;
    expect([value(input, "SA.14"), value(input, "SA.giftFloor"), value(input, "SA.15")]).toEqual(["2000", "750", "1250"]);
    // At an AGI below 0 (negative-agi-hoh-care-mortgage-insurance, -$1,000) the floor is 0, not -$5: it never adds to the gifts.
    const negative = golden("us-2026", "negative-agi-hoh-care-mortgage-insurance").input;
    expect([value(negative, "F1040.11a"), value(negative, "SA.giftFloor")]).toEqual(["-1000", "0"]);
  });

  it("asks which cash gifts line 12f doesn't take, with no default, and their amount only after a Yes", () => {
    // charity-non-itemizer-single: $1,500 of cash gifts, none to a donor-advised fund or a supporting organization.
    const input = golden("us-2026", "charity-non-itemizer-single").input;
    expect(value(input, "F1040.12f")).toBe("1000");
    const unanswered = without(input, "p1", "cashGiftsNot12f");
    expect(person(unanswered).questions).toContain("cashGiftsNot12f");
    expect(person(unanswered).questions).not.toContain("itemCashGiftsNot12f");
    expect(value(unanswered, "F1040.12f")).toBeNull();
    expect(rules.questions.get("cashGiftsNot12f")!.default).toBeUndefined();
    // A Yes asks the amount; line 12f takes the rest, and the part it doesn't take is at most the gifts.
    const yes = answering(input, "p1", { cashGiftsNot12f: "yes" });
    expect(person(yes).questions).toContain("itemCashGiftsNot12f");
    expect(value(answering(yes, "p1", { itemCashGiftsNot12f: "900" }), "F1040.12f")).toBe("600");
    expect(value(answering(yes, "p1", { itemCashGiftsNot12f: "5000" }), "F1040.12f")).toBe("0");
    // Schedule A still takes them all.
    expect(value(answering(yes, "p1", { itemCashGiftsNot12f: "900" }), "SA.11")).toBe("1500");
    // Without cash gifts, nothing is asked.
    expect(person(answering(unanswered, "p1", { itemCashGifts: "0" })).questions).not.toContain("cashGiftsNot12f");
  });

  it("works out Schedule 3-A's line 2 as Form 1040 line 32a less line 31, and line 6 as 0 without those credits, a refused return too", () => {
    // $961 of social security tax withheld over the limit (Schedule 3 line 11) is on lines 31 and 32a, and isn't a benefit.
    const excess = golden("us-2026", "excess-social-security-2026").input;
    expect([value(excess, "S3A.1a"), value(excess, "S3A.1b"), value(excess, "S3A.2"), value(excess, "S3A.6")]).toEqual(["961", "961", "0", "0"]);
    // A refused return leaves line 24a unworked, but with nothing on lines 27a to 30 line 33 still is.
    const refused = golden("us-2026", "marketplace-advance").input;
    expect([value(refused, "F1040.24"), value(refused, "S3A.6"), value(refused, "F1040.32b"), value(refused, "F1040.33")]).toEqual([null, "0", "0", "2000"]);
  });

  it("names a Trump account's distribution, and a second code in box 7a, on the 2026 Form 1099-R", () => {
    const base = golden("us-2026", "early-distribution").input;
    const slip = base.slips.find((each) => each.type === "R" || each.type === "RIRA")!;
    expect(Object.keys(slip.boxes)).toContain("7A");
    const withBoxes = (boxes: Record<string, string>) => {
      const input = JSON.parse(JSON.stringify(base)) as EngineInput;
      Object.assign(input.slips.find((each) => each.id === slip.id)!.boxes, boxes);
      return person(input).unhandled;
    };
    expect(withBoxes({ "7C": "X" })).toContain("A Form 1099-R is a distribution from a Trump account (box 7c checked), which this app doesn't work out");
    expect(withBoxes({ "7A2": "D" })).toContain("A Form 1099-R has two codes in box 7a, which this app doesn't work out yet");
    // The same on a Form 1099-R without the IRA/SEP/SIMPLE box (type R), as on this one (RIRA) (PR #92's review, F16).
    expect(slip.type).toBe("RIRA");
    slip.type = "R";
    expect(withBoxes({ "7C": "X" })).toContain("A Form 1099-R is a distribution from a Trump account (box 7c checked), which this app doesn't work out");
    expect(withBoxes({ "7A2": "D" })).toContain("A Form 1099-R has two codes in box 7a, which this app doesn't work out yet");
    expect(reasons(rules.lines.get("US.ownRetirementScope")!.formula)).toContain(
      "A Form 1099-R is a distribution from a Trump account (box 7c checked), which this app doesn't work out",
    );
    expect(rules.slips.get("R")!.boxes).not.toHaveProperty("7B");
  });

  it("keeps a spouse's refused QBI deduction off the other separate return, below the 37% bracket", () => {
    // Married filing separately with both returns here: p2's Section 199A dividends with taxable income over Form
    // 8995's limit are refused. p1's choice to itemize reads p2's Schedule A, whose limit in the 37% bracket reads the
    // QBI deduction, but p2's AGI is far below where that limit starts ($384,350), so p1's return is still worked out.
    const input = answering(answering(golden("us-2026", "married-filing-separately").input, "p1", { earlierMarriageInCommunityState: false }), "p2", {
      hasInterest: false, hasDividends: true,
    });
    input.slips = [
      { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Globex", boxes: { "1": "60000", "2": "6000", "5": "60000", "6": "870" } },
      { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Initech", boxes: { "1": "250000", "2": "50000", "5": "250000" } },
      { id: "p2-div-0", person: "p2", type: "DIV", issuer: "Broker", boxes: { "1A": "500", "5": "100" } },
    ] as EngineInput["slips"];
    expect(person(input, "p2").unhandled.some((reason) => reason.includes("Form 8995-A")), "p2 refused on Form 8995").toBe(true);
    expect([person(input).missing, person(input).unhandled]).toEqual([[], []]);
    expect(value(input, "F1040.34")).not.toBeNull();
    expect(value(input, "ITEMW.6", "p2")).toBe("0");
  });

  it("reads a 2026 Form 1099-NEC's box 1a, keeps box 1c's code, reads box 1b into the business's tips, and refuses overtime in box 1d", () => {
    const input = golden("us-2026", "freelancer-single").input;
    const nec = input.slips.find((each) => each.type === "NEC")!;
    expect(nec.boxes).toHaveProperty("1A");
    const before = value(input, "SC.1");
    // Box 1c, a code of three digits, is kept as printed (000 too), as the W-2's box 14b, and only shown.
    Object.assign(nec.boxes, { "1C": "101" });
    expect([value(input, "SC.1"), person(input).unhandled]).toEqual([before, []]);
    // Box 1b is read into US.boxBusinessTips, the most of the business's tips taken (Schedule 1-A line 6), and box 1d,
    // overtime on line 18, is refused, on every return (SUG-9801 §2 and §6). Both are inside box 1a: Schedule C line 1
    // doesn't change. A blank box (0) needs nothing.
    Object.assign(nec.boxes, { "1B": "300" });
    expect([value(input, "SC.1"), value(input, "US.boxBusinessTips"), person(input).unhandled]).toEqual([before, "300", []]);
    const BOX_1D = "Overtime compensation in box 1d of a Form 1099-NEC: its deduction (Schedule 1-A, line 18) isn't worked out by this app yet";
    Object.assign(nec.boxes, { "1D": "200" });
    expect([value(input, "SC.1"), person(input).unhandled, value(input, "S1A.14c"), value(input, "F1040.15")]).toEqual([before, [BOX_1D], null, null]);
    // Without a valid social security number too, though no overtime is deducted then.
    expect(person({ ...input, answers: { ...input.answers, p1: { ...input.answers.p1, hasValidSSN: false } } }).unhandled).toEqual([BOX_1D]);
    Object.assign(nec.boxes, { "1B": "0", "1D": "0" });
    expect(person(input).unhandled).toEqual([]);
    // A spouse's box 1d on a joint return, and box 1d on a separate return, are refused too.
    const joint = golden("us-2026", "s1a-nec-tips-joint-two-businesses").input;
    expect(person(joint).unhandled).toEqual([]);
    Object.assign(joint.slips.find((slip) => slip.type === "NEC" && slip.person === "p2")!.boxes, { "1D": "500" });
    expect([person(joint).unhandled, value(joint, "S1A.14c")]).toEqual([[BOX_1D], null]);
    const separate = golden("us-2026", "overtime-and-car-loan-separate").input;
    separate.answers.p1 = { ...separate.answers.p1, hasSelfEmployment: true, businessIncome: "0", businessExtras: "none", notaryFees: false };
    separate.slips.push({ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Metro Staffing Partners", boxes: { "1A": "5000", "1D": "400" } });
    expect(person(separate).unhandled).toContain(BOX_1D);
    const necType = rules.slips.get("NEC")!;
    expect([necType.codes["1C"], necType.otherNames, necType.informational]).toEqual([["000"], ["1C"], ["7"]]);
  });

  it("has 2025's W-2 boxes with box 12's codes TP, TT and TA and boxes 14a and 14b, and box 20 still takes any locality", () => {
    // The 2026 W-2 (General Instructions for Forms W-2 and W-3 (2026), What's New; SUG-4230 §1, Slips), added to #93's
    // 2026 entry (SUG-7132), whose box 20 holds any locality as printed.
    const w2 = rules.slips.get("W2")!;
    const w2025 = rules2025.slips.get("W2")!;
    expect(Object.keys(w2.boxes).filter((box) => !(box in w2025.boxes))).toEqual(["12TA", "12TP", "12TT", "14A", "14B"]);
    expect(Object.keys(w2025.boxes).filter((box) => !(box in w2.boxes))).toEqual([]);
    expect([w2.codes["20"], w2.aliases]).toEqual([["NYC", "YONKERS"], { 20: { NYC: ["NY CITY", "NEW YORK CITY"] } }]);
    // 14a (Other) changes nothing; code TA (a Trump account, out of box 1 up to $2,500 a person) is read, refused over it
    // (screening.yaml, SUG-9845). 14b's tipped occupation codes are kept as printed (101, 000), like box 20's localities,
    // and read by no line.
    expect(w2.informational).toEqual(["3", "11", "18", "14A"]);
    expect([w2.codes["14B"], w2.otherNames, w2.counts]).toEqual([["000"], ["20", "14B"], []]);
    expect([...rules.usedBoxes.get("W2")!].filter((box) => box.startsWith("12"))).toEqual(expect.arrayContaining(["12W", "12TA", "12TP", "12TT"]));
    // 2025's W-2 has none of them.
    expect(["12TA", "12TP", "12TT", "14A", "14B"].filter((box) => box in w2025.boxes)).toEqual([]);
  });

  it("starts the qualified tips from box 12, code TP, and the qualified overtime from code TT, both still asked", () => {
    // Draft 2026 Schedule 1-A, line 4 column (iii) (qualified tips included in Form W-2, box 12, code TP) and line 16
    // column (iii) (qualified overtime compensation included in box 12, code TT). Box 7 is social security tips.
    const input = answering(oneW2({ wages: "48000" }), "p1", { hasTipsOrOvertime: true, qualifiedTips: "8000", qualifiedOvertime: "1000" });
    Object.assign(input.slips[0]!.boxes, { 7: "9000", "12TP": "8500", "12TT": "1200", "12TA": "500", "14A": "350", "14B": "101" });
    expect([value(input, "US.boxTips"), value(input, "US.boxOvertime")]).toEqual(["8500", "1200"]);
    expect([rules.questions.get("qualifiedTips")!.suggest, rules.questions.get("qualifiedOvertime")!.suggest]).toEqual(["US.boxTips", "US.boxOvertime"]);
    expect(rules.questions.get("qualifiedTips")!.help).toContain("box 12 of your W-2s, code TP");
    expect(rules.questions.get("qualifiedOvertime")!.help).toContain("box 12 of your W-2s with code TT");
    // The deductions take the amounts asked, up to the boxes; TA, 14a and 14b are nothing more.
    expect([value(input, "S1A.4c"), value(input, "S1A.14c")]).toEqual(["8000", "1000"]);
    expect(person(input).unhandled).toEqual([]);
    const plain = answering(oneW2({ wages: "48000" }), "p1", { hasTipsOrOvertime: true, qualifiedTips: "8000", qualifiedOvertime: "1000" });
    Object.assign(plain.slips[0]!.boxes, { 7: "9000", "12TP": "8500", "12TT": "1200" });
    expect(value(input, "F1040.34")).toBe(value(plain, "F1040.34"));
    // 2025 starts the tips from box 7 and suggests no overtime.
    expect(rules2025.lines.get("US.boxTips")!.source).toContain("box 7");
    expect(rules2025.questions.get("qualifiedOvertime")!.suggest).toBeUndefined();
  });
  // From 2026 the deductions take only overtime and tips included on a W-2 or a Form 1099, or tips reported on Form 4137
  // (IRC 225(a), 224(a)), and Taxi takes only the W-2's: qualified overtime in box 12 with code TT (the draft 2026
  // Instructions, Schedule 1-A line 16) and qualified tips with code TP, as it doesn't prepare Form 4137 (tax check
  // SUG-9418, F24). Taxi Lead decided on card e7e43204 (tax check SUG-9231, T2 and T4): overtime over code TT is capped,
  // with a note; tips over code TP are refused, on every return.
  const OVERTIME = "Schedule 1-A, line 16: the qualified overtime pay you entered is more than box 12, code TT, of your Forms W-2, so line 16 has $1,500.00 for you, the amount there: from 2026, overtime on a W-2 is deducted only up to the amount the W-2 shows with code TT. If your W-2 is wrong, ask your employer for a corrected one";
  const TIPS = "Your qualified tips are more than box 12, code TP, of your Forms W-2, and this app can't take the part over it: tips you didn't report to your employer are income on Form 1040, line 1c, and may need Form 4137, which this app doesn't prepare, and a W-2 that is wrong needs a corrected one from your employer";
  const TIPS_SPOUSE = "Your spouse's qualified tips are more than box 12, code TP, of their Forms W-2, and this app can't take the part over it: tips they didn't report to their employer are income on Form 1040, line 1c, and may need Form 4137, which this app doesn't prepare, and a W-2 that is wrong needs a corrected one from their employer";
  const finishNotes = (input: EngineInput, where: "finish" | "worksheet" = "finish") => notesOf(rules, new Evaluation(rules, input), "p1", where);

  it("takes no more qualified overtime than box 12, code TT, of the person's W-2s, and says on Finish and the worksheet what it took", () => {
    // overtime-answer-over-tt (SUG-9231): $2,500 answered, $1,500 with code TT, so $1,500 is deducted (the golden case
    // has the lines); the note names the amount taken.
    const over = golden("us-2026", "overtime-answer-over-tt").input;
    expect([value(over, "US.ownOvertime"), value(over, "S1A.14c"), person(over).unhandled]).toEqual(["1500", "1500", []]);
    expect(finishNotes(over)).toContain(OVERTIME);
    expect(finishNotes(over, "worksheet")).toContain(OVERTIME);
    // Less than code TT is taken as answered (part of it may not qualify), and code TT exactly is no cap: no note.
    for (const answer of ["1000", "1500"]) {
      const input = answering(over, "p1", { qualifiedOvertime: answer });
      expect([value(input, "S1A.14c"), finishNotes(input).some((note) => note.startsWith("Schedule 1-A, line 16"))], answer).toEqual([answer, false]);
    }
    // A W-2 without code TT gives no overtime deduction at all, and the note says $0.00 was taken.
    const noCode = JSON.parse(JSON.stringify(over)) as EngineInput;
    delete noCode.slips[0]!.boxes["12TT"];
    expect([value(noCode, "S1A.14c"), finishNotes(noCode)]).toEqual(["0", expect.arrayContaining([OVERTIME.replace("$1,500.00", "$0.00")])]);
    // Where no overtime is deducted anyway (no valid social security number, or filing separately), nothing is said.
    expect(finishNotes(answering(over, "p1", { hasValidSSN: false })).some((note) => note.startsWith("Schedule 1-A, line 16"))).toBe(false);
    const separate = golden("us-2026", "overtime-and-car-loan-separate").input;
    const separateOver = answering(separate, "p1", { qualifiedOvertime: "7000" });
    expect([value(separateOver, "S1A.14c"), finishNotes(separateOver).some((note) => note.startsWith("Schedule 1-A, line 16"))]).toEqual(["0", false]);
    // On a joint return each spouse's answer is capped by their own W-2s, and the note names the spouse's.
    const joint = golden("us-2026", "tips-overtime-joint-phase-out").input;
    const jointOver = answering(joint, "p2", { qualifiedOvertime: "31000" });
    expect([value(jointOver, "US.ownOvertime", "p2"), value(jointOver, "S1A.14c")]).toEqual(["30000", "30000"]);
    expect(finishNotes(jointOver)).toContain(
      "Schedule 1-A, line 16: the qualified overtime pay entered for your spouse is more than box 12, code TT, of their Forms W-2, so line 16 has $30,000.00 for them, the amount there: from 2026, overtime on a W-2 is deducted only up to the amount the W-2 shows with code TT. If their W-2 is wrong, they can ask their employer for a corrected one",
    );
    expect(finishNotes(joint).some((note) => note.startsWith("Schedule 1-A, line 16"))).toBe(false);
    // Both spouses over their own code TT: line 16 holds a row for each, so each note names that spouse's amount (tax
    // check SUG-9418, L2 and F26).
    const bothOver = answering(jointOver, "p1", { qualifiedOvertime: "2500" });
    Object.assign(bothOver.slips.find((slip) => slip.person === "p1")!.boxes, { "12TT": "1500" });
    expect([value(bothOver, "US.ownOvertime"), value(bothOver, "US.ownOvertime", "p2"), value(bothOver, "S1A.14c")]).toEqual(["1500", "30000", "31500"]);
    for (const where of ["finish", "worksheet"] as const) {
      expect(finishNotes(bothOver, where).filter((note) => note.startsWith("Schedule 1-A, line 16")), where).toEqual([
        OVERTIME,
        "Schedule 1-A, line 16: the qualified overtime pay entered for your spouse is more than box 12, code TT, of their Forms W-2, so line 16 has $30,000.00 for them, the amount there: from 2026, overtime on a W-2 is deducted only up to the amount the W-2 shows with code TT. If their W-2 is wrong, they can ask their employer for a corrected one",
      ]);
    }
    // The line's source says what IRC 225(a) takes, and that Taxi takes only the W-2's part of it (tax check SUG-9418, F24).
    const ownOvertime = rules.lines.get("US.ownOvertime")!.source;
    expect(ownOvertime).toContain("statements of 6041(d)(4) or 6051(a)(19), of which this app takes only the W-2's");
    expect(ownOvertime).not.toContain("included on the W-2 (6051(a)(19))");
    // The help says so, and no longer divides time-and-a-half by 3; 2025's is unchanged.
    const help = rules.questions.get("qualifiedOvertime")!.help!;
    expect(help).not.toContain("divide it by 3");
    expect(help).toContain("Taxi takes no more than the amount in box 12 of your W-2s with code TT");
    expect(help).toContain("Overtime on a Form 1099 isn't taken");
    expect(rules2025.questions.get("qualifiedOvertime")!.help).toContain("divide it by 3");
  });

  it("refuses qualified tips over box 12, code TP, of the person's W-2s on every return, whatever their number or filing status", () => {
    // tips-server: $9,000 answered and $9,000 with code TP, the limit exactly: deducted, not refused.
    const server = golden("us-2026", "tips-server").input;
    expect([value(server, "S1A.4c"), person(server).unhandled]).toEqual(["9000", []]);
    // A cent more is refused, single, without a valid social security number, and filing separately, where no tips are
    // deducted at all: the part over code TP may be income Taxi doesn't take.
    const over = answering(server, "p1", { qualifiedTips: "9000.01" });
    expect([person(over).unhandled, value(over, "S1A.4c"), value(over, "F1040.34")]).toEqual([[TIPS], null, null]);
    const noSsn = golden("us-2026", "tips-without-ssn").input;
    expect([person(noSsn).unhandled, value(noSsn, "S1A.4c")]).toEqual([[], "0"]);
    expect(person(answering(noSsn, "p1", { qualifiedTips: "9000.01" })).unhandled).toEqual([TIPS]);
    const separate = answering(golden("us-2026", "overtime-and-car-loan-separate").input, "p1", { qualifiedTips: "100" });
    expect([separate.family.filingStatus, person(separate).unhandled, value(separate, "S1A.4c")]).toEqual(["separate", [TIPS], null]);
    expect(person(answering(separate, "p1", { qualifiedTips: "0" })).unhandled).toEqual([]);
    // On a joint return, each spouse's against their own W-2s: Sam's tips over Sam's code TP are named on Alex's return.
    const joint = golden("us-2026", "tips-overtime-joint-phase-out").input;
    expect(person(joint).unhandled).toEqual([]);
    expect(person(answering(joint, "p2", { qualifiedTips: "1" })).unhandled).toEqual([TIPS_SPOUSE]);
    expect(person(answering(joint, "p1", { qualifiedTips: "28000.01" })).unhandled).toEqual([TIPS]);
    // The help says code TP is as much as Taxi takes; 2025's starts from box 7.
    expect(rules.questions.get("qualifiedTips")!.help).toContain("Taxi takes no more than that");
    expect(rules2025.questions.get("qualifiedTips")!.help).toContain("box 7 of your W-2s");
  });

  it("says filing separately gives up the earned income credit and the care credit only where their own rules take them away", () => {
    // IRC 32(d)(2) keeps the EIC for a spouse filing separately with a qualifying child who lived with them more than half
    // the year, apart from the spouse for the last 6 months or separated by an agreement or decree and apart at the
    // year's end; IRC 21(e)(4) keeps the care credit with a home kept up for the person cared for, apart from the spouse
    // for the last 6 months (tax check SUG-9231; Taxi Lead on card e7e43204: 2026's words, in this PR).
    const text = rules.hints.get("fileJointly")!.text;
    expect(text).toContain("the earned income credit, unless a qualifying child lived with you for more than half the year and either your spouse didn't live in your home for the last 6 months of the year or you have a written separation agreement or a decree of separate maintenance and didn't live together at the end of the year");
    expect(text).toContain("most of the child care credit, unless the person you paid care for lived in your home for more than half the year, you paid more than half the cost of keeping it up, and your spouse didn't live there for the last 6 months of the year");
    // Schedule 1-A, Part V: the enhanced deduction for seniors needs a joint return too (tax check SUG-9345, L3).
    expect(text).toContain("the education credits, the student loan interest deduction, the tips and overtime deductions and the enhanced deduction for seniors.");
    // 2025's words are a 2025-only bug, reported on PR #92 and not fixed (taxi-routine, Scope).
    expect(rules2025.hints.get("fileJointly")!.text).toContain("but it gives up the earned income credit");
    expect(rules2025.hints.get("fileJointly")!.text).not.toContain("enhanced deduction for seniors");
  });

  it("counts Schedule 3-A's unanswered lines as No in a what-if, and says filing jointly may raise the refund, with no amount", () => {
    // Alex, with $9,000 of wages, and Sam, with none, live together and file separately: neither gets the EIC. Filed
    // jointly the EIC is $664 (the draft 2026 EIC Table, $9,000 to $9,050, married filing jointly, no children) and the
    // tax 0, so all of it is Schedule 3-A's line 6. Lines 7 and 8 were never asked: counted as No, the $664 is taken
    // back and filing jointly saves nothing; with a Yes on both it saves $664. The hint says so without an amount.
    const base = oneW2({ wages: "9000", joint: true });
    const separate: EngineInput = { ...base, family: { ...base.family, filingStatus: "separate" } };
    expect([value(separate, "F1040.27a"), value(separate, "RESULT.net"), value(separate, "RESULT.net", "p2")]).toEqual(["0", "0", "0"]);
    expect(value(base, "S3A.6")).toBe("664");
    const fileJointly = (input: EngineInput) => findHints(rules, input).filter((hint) => hint.id === "fileJointly");
    expect(fileJointly(separate)).toEqual([
      // It changes none of Schedule 3-A's answers: only the extension payment, carried to the joint return (none here).
      expect.objectContaining({ personId: "p1", title: "Filing jointly may raise your refund", effect: null, effectLabel: "Filing jointly saves", change: [{ personId: "p1", question: "extensionPayment", value: "0" }] }),
    ]);
    expect(fileJointly(separate)[0]!.text).toContain("Taxi asks about it if you switch");
    // No answer is kept: the separate returns still ask nothing about Schedule 3-A.
    expect([person(separate).missing, person(separate, "p2").missing]).toEqual([[], []]);
    expect(separate.answers.p1).not.toHaveProperty("wantsPublicBenefit");
    // Answers stored for a joint return are used: a Yes on both saves the $664, shown with the hint's own words.
    const yes = answering(separate, "p1", { wantsPublicBenefit: "yes", publicBenefitEligibleJoint: "yes" });
    expect(fileJointly(yes)).toEqual([expect.objectContaining({ title: "Filing jointly would cost you less", effect: "664" })]);
    // A No stored on line 8 for a joint return is used too: filing jointly saves nothing, and no hint shows.
    expect(fileJointly(answering(yes, "p1", { publicBenefitEligibleJoint: "no" }))).toEqual([]);
    // The two lines are counted as No only in a what-if; each separate return's own line 8 is asked for itself.
    for (const id of ["wantsPublicBenefit", "publicBenefitEligible", "publicBenefitEligibleJoint"]) expect(rules.questions.get(id)!.whatIf, id).toEqual({ counts: "no", atBest: "yes" });
  });

  const PREPAID = "Mortgage insurance premiums in box 5 of a Form 1098 for periods after 2026 are spread over the shorter of the loan's term and 84 months, which this app doesn't work out";
  const missingOf = (input: EngineInput, personId: string) => person(input, personId).missing.map((each) => each.question);
  const filed = (input: EngineInput, filingStatus: "joint" | "separate"): EngineInput => ({ ...input, family: { ...input.family, filingStatus } });
  /** Whether a person's card shows mortgageInsurancePrepaid, by its line worked out for that person (ModuleStep's shownPartsOf). */
  const prepaidShownTo = (input: EngineInput, personId: string) =>
    partApplies(rules, rules.questions.get("mortgageInsurancePrepaid")!, () => "", (line) => value(input, line, personId) !== "0");

  it("asks whether box 5 holds premiums for after 2026 only with premiums in it, and refuses a Yes: Schedule A spreads them over the loan", () => {
    const question = rules.questions.get("mortgageInsurancePrepaid")!;
    expect([question.type, question.options, question.default, question.parent, question.askedWhen]).toEqual(["choice", ["yes", "no"], undefined, "hasItemized", { line: "US.ownMortgageInsurance" }]);
    expect(question.ask).toBe("Does box 5 of your Form 1098 include premiums for periods after 2026?");
    expect(question.help).toContain("Department of Veterans Affairs or the Rural Housing Service");
    expect(question.help).not.toContain("spouse");
    // mortgage-insurance-premiums: $1,200 in box 5, none for after 2026; $600 is deducted at its AGI of $104,500.
    const owner = golden("us-2026", "mortgage-insurance-premiums").input;
    expect([owner.answers.p1!.mortgageInsurancePrepaid, value(owner, "SA.8d")]).toEqual(["no", "600"]);
    // It has no default: the return isn't finished until it is answered.
    const unanswered = without(owner, "p1", "mortgageInsurancePrepaid");
    expect(person(unanswered).missing.map((each) => each.question)).toEqual(["mortgageInsurancePrepaid"]);
    expect(value(unanswered, "SA.8d")).toBeNull();
    const prepaid = answering(owner, "p1", { mortgageInsurancePrepaid: "yes" });
    expect(person(prepaid).unhandled).toContain(PREPAID);
    expect(value(prepaid, "SA.8d")).toBeNull();
    // Without premiums in box 5 it isn't asked: itemized-joint's Form 1098 has interest only.
    const interestOnly = golden("us-2026", "itemized-joint").input;
    expect(partApplies(rules, question, () => "", (line) => value(interestOnly, line) !== "0")).toBe(false);
    expect(person(interestOnly).questions).not.toContain("mortgageInsurancePrepaid");
  });

  it("asks each spouse about box 5 of their own Forms 1098, on a joint return too, and refuses a Yes of either", () => {
    // itemized-joint: Ada's Form 1098 has interest only, and Ben, who itemizes nothing (hasItemized No), adds one with
    // $300 in box 5. Only Ben is asked, by his own box 5: his Deductions page lists it, and his card shows it once his
    // itemized deductions are on it, whatever he first said of itemizing (test/web/us-2026-deductions.test.tsx).
    const joint = golden("us-2026", "itemized-joint").input;
    joint.slips.push({ id: "p2-m1098", person: "p2", type: "F1098", issuer: "Other Lender", boxes: { 1: "1000", 2: "50000", 5: "300" } });
    expect(joint.answers.p2!.hasItemized).toBe(false);
    expect([missingOf(joint, "p1"), missingOf(joint, "p2")]).toEqual([[], ["mortgageInsurancePrepaid"]]);
    expect([prepaidShownTo(joint, "p1"), prepaidShownTo(joint, "p2")]).toEqual([false, true]);
    expect(value(joint, "SA.8d")).toBeNull();
    // His No settles it (at an AGI of $250,000 none of the premiums is deducted), and an answer of Ada's isn't read while
    // her own box 5 is empty. His Yes refuses the return.
    const benNo = answering(answering(joint, "p1", { mortgageInsurancePrepaid: "yes" }), "p2", { mortgageInsurancePrepaid: "no" });
    expect([missingOf(benNo, "p1"), missingOf(benNo, "p2"), value(benNo, "SA.8d"), person(benNo).unhandled]).toEqual([[], [], "0", []]);
    expect(person(answering(joint, "p2", { mortgageInsurancePrepaid: "yes" })).unhandled).toContain(PREPAID);
    // With premiums in Ada's box 5 only, only she is asked, and her No settles it.
    const adaOnly = golden("us-2026", "itemized-joint").input;
    adaOnly.slips.find((slip) => slip.id === "p1-m1098-0")!.boxes[5] = "500";
    expect([missingOf(adaOnly, "p1"), missingOf(adaOnly, "p2"), prepaidShownTo(adaOnly, "p1"), prepaidShownTo(adaOnly, "p2")]).toEqual([["mortgageInsurancePrepaid"], [], true, false]);
    const adaNo = answering(adaOnly, "p1", { mortgageInsurancePrepaid: "no" });
    expect([missingOf(adaNo, "p1"), missingOf(adaNo, "p2"), value(adaNo, "SA.8d")]).toEqual([[], [], "0"]);
    // With premiums in both their boxes 5, each is asked about their own, and both answers are read whatever the other
    // said: Ada's Yes leaves Ben's question asked, and a Yes of either refuses the return.
    const both = JSON.parse(JSON.stringify(joint)) as EngineInput;
    both.slips.find((slip) => slip.id === "p1-m1098-0")!.boxes[5] = "500";
    expect([missingOf(both, "p1"), missingOf(both, "p2")]).toEqual([["mortgageInsurancePrepaid"], ["mortgageInsurancePrepaid"]]);
    expect([prepaidShownTo(both, "p1"), prepaidShownTo(both, "p2")]).toEqual([true, true]);
    expect([missingOf(answering(both, "p1", { mortgageInsurancePrepaid: "yes" }), "p1"), missingOf(answering(both, "p1", { mortgageInsurancePrepaid: "yes" }), "p2")]).toEqual([[], ["mortgageInsurancePrepaid"]]);
    const answered = (ada: string, ben: string) => answering(answering(both, "p1", { mortgageInsurancePrepaid: ada }), "p2", { mortgageInsurancePrepaid: ben });
    for (const [ada, ben] of [["yes", "no"], ["no", "yes"], ["yes", "yes"]]) expect(person(answered(ada!, ben!)).unhandled, `${ada}, ${ben}`).toContain(PREPAID);
    expect([value(answered("no", "no"), "SA.8d"), person(answered("no", "no")).unhandled]).toEqual(["0", []]);
  });

  it("keeps each spouse's answer about their own Forms 1098 when the couple switches between filing jointly and separately", () => {
    // Alex, with $60,000 of wages, has $400 in box 5 and answers No; Sam, with no income, has $300 and answers Yes.
    // Each answers whether their mortgages qualify, as a separate return asks it.
    const base = oneW2({ wages: "60000", joint: true });
    base.slips.push(
      { id: "m1", person: "p1", type: "F1098", issuer: "Home Lender", boxes: { 1: "8000", 2: "200000", 5: "400" } },
      { id: "m2", person: "p2", type: "F1098", issuer: "Other Lender", boxes: { 1: "2000", 2: "50000", 5: "300" } },
    );
    const yes = answering(answering(base, "p1", { mortgageQualifies: "yes", mortgageInsurancePrepaid: "no" }), "p2", { mortgageQualifies: "yes", mortgageInsurancePrepaid: "yes" });
    // Filed separately, each return reads its own answer: Alex's deducts nothing at an AGI of $60,000 (over $54,500), and Sam's is refused.
    const separate = filed(yes, "separate");
    expect([missingOf(separate, "p1"), missingOf(separate, "p2")]).toEqual([[], []]);
    expect([value(separate, "SA.8d"), person(separate).unhandled.includes(PREPAID), person(separate, "p2").unhandled.includes(PREPAID)]).toEqual(["0", false, true]);
    // Filed jointly, the same answers are read, each about its own Forms 1098: nothing is asked again, and Sam's Yes refuses the return.
    expect([missingOf(yes, "p1"), missingOf(yes, "p2"), person(yes).unhandled.includes(PREPAID)]).toEqual([[], [], true]);
    // Once Sam says No, the joint return deducts all $700 (AGI under $100,000), and back to separate returns Sam's deducts $300.
    const no = answering(yes, "p2", { mortgageInsurancePrepaid: "no" });
    expect([missingOf(no, "p1"), missingOf(no, "p2"), value(no, "SA.8d")]).toEqual([[], [], "700"]);
    expect([missingOf(filed(no, "separate"), "p1"), missingOf(filed(no, "separate"), "p2"), value(filed(no, "separate"), "SA.8d"), value(filed(no, "separate"), "SA.8d", "p2")]).toEqual([[], [], "0", "300"]);
  });

  it("works out the other filing status's what-if with each spouse's own answer, with box 5 on one spouse's Form 1098 only", () => {
    // The couple of the Schedule 3-A test above, filing separately, with Yes on both of its questions: filed jointly the
    // EIC saves $664. Sam has a Form 1098 with $300 in box 5, answered No on his own return; Alex, who has none, isn't
    // asked, and whether the mortgages qualify is the person preparing's on a joint return (mortgageQualifies).
    const base = oneW2({ wages: "9000", joint: true });
    base.slips.push({ id: "m2", person: "p2", type: "F1098", issuer: "Other Lender", boxes: { 1: "1000", 2: "50000", 5: "300" } });
    const separate = answering(answering(filed(base, "separate"), "p1", { wantsPublicBenefit: "yes", publicBenefitEligibleJoint: "yes", mortgageQualifies: "yes" }), "p2", { mortgageQualifies: "yes", mortgageInsurancePrepaid: "no" });
    expect([missingOf(separate, "p1"), missingOf(separate, "p2"), value(separate, "SA.8d", "p2")]).toEqual([[], [], "300"]);
    expect(findHints(rules, separate).filter((hint) => hint.id === "fileJointly")).toEqual([expect.objectContaining({ title: "Filing jointly would cost you less", effect: "664" })]);
    // Filed jointly, the what-if of filing separately reads Sam's own answer on his own return.
    const joint = filed(separate, "joint");
    const refiled: EngineInput[] = [];
    findHints(rules, joint, (given, filingStatus) => {
      const other = filed(given, filingStatus);
      refiled.push(other);
      return other;
    });
    expect(refiled.map((each) => each.family.filingStatus)).toEqual(["separate"]);
    expect([missingOf(refiled[0]!, "p1"), missingOf(refiled[0]!, "p2"), value(refiled[0]!, "SA.8d", "p2")]).toEqual([[], [], "300"]);
    expect(missingOf(without(refiled[0]!, "p2", "mortgageInsurancePrepaid"), "p2")).toEqual(["mortgageInsurancePrepaid"]);
  });

  it("says a gift over 60% of AGI carries over to later years, refused whether or not the return itemizes", () => {
    // $1,500 of wages and $1,000 of cash gifts: the return takes the standard deduction, and the gift is still over its limit.
    const input = answering(oneW2({ wages: "1500" }), "p1", { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "1000", itemNoncashGifts: "0", cashGiftsNot12f: "no" });
    expect(person(input).unhandled).toContain("Cash gifts over 60% of AGI are limited, and what is over carries over to later years even if you don't itemize, which this app doesn't work out");
    expect(value(input, "F1040.34")).toBeNull();
  });

  it("refuses gifts line 12f doesn't take, with noncash gifts, over 30% of AGI, or over 60% of AGI with the other cash gifts (IRC 170(b)(1)(B))", () => {
    // $50,000 of wages: AGI $50,000, so 30% is $15,000, 50% is $25,000 and 10% is $5,000 (SUG-8677's figures, §8.3).
    const LIMIT_30 = "Gifts line 12f doesn't take and gifts other than by cash, together over 30% of AGI (or over 60% of AGI with your other cash gifts), may be limited to 30% of AGI and carried over to later years, which this app doesn't work out";
    const gifts = (cash: string, not12f: string, noncash: string) =>
      answering(oneW2({ wages: "50000" }), "p1", { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: cash, itemNoncashGifts: noncash, ...(Number(not12f) > 0 ? { cashGiftsNot12f: "yes", itemCashGiftsNot12f: not12f } : { cashGiftsNot12f: "no" }) });
    const refused = (input: EngineInput) => person(input).unhandled.includes(LIMIT_30);
    // The 30% side: $15,000 of gifts line 12f doesn't take is at the limit, a cent more is over it. Schedule A takes
    // all the gifts at the limit, $15,000 over the floor of $250.
    expect([refused(gifts("15000", "15000", "0")), value(gifts("15000", "15000", "0"), "SA.14")]).toEqual([false, "15000"]);
    expect(refused(gifts("15000.01", "15000.01", "0"))).toBe(true);
    // The 50% side: $29,600 of cash gifts, $4,000 of them not on line 12f, and $400 of noncash: $25,000 less ($25,600
    // less $5,000) leaves $4,400, which $4,000 and $400 reach exactly. A cent more of noncash is over it. The $400 of
    // noncash and the cash gifts are also over 50% of AGI together, so line 12 refuses it (the next test), not this guard.
    expect([refused(gifts("29600", "4000", "400")), person(gifts("29600", "4000", "400")).unhandled.includes(LIMITS_OPEN)]).toEqual([false, true]);
    expect(refused(gifts("29600", "4000", "400.01"))).toBe(true);
    // Cash gifts that line 12f takes are held to 60% alone: $30,000 isn't refused.
    expect(refused(gifts("30000", "0", "0"))).toBe(false);
    expect(person(gifts("30000", "0", "0")).unhandled).toEqual([]);
  });

  it("refuses noncash gifts where they and the cash gifts come to more than 50% of AGI, both spouses' on a joint return, after the $500, 20% and 60% refusals", () => {
    // The two readings of 2026's IRC 170(b)(1)(G)(i) and (G)(iii)(II) can differ only when the noncash gifts N are
    // more than 0 and the cash gifts C and N together more than 50% of AGI (SUG-9231, T1; SUG-9345, L4): the golden
    // cases have the lines (sa-noncash-50pct-*.json, sa-cash-over-50pct-noncash-0.json); here, each edge of the band.
    const notes = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish");
    const over = golden("us-2026", "sa-noncash-50pct-after-cash").input;
    expect([person(over).unhandled, value(over, "SA.11"), value(over, "SA.12"), value(over, "F1040.34")]).toEqual([[LIMITS_OPEN], "19800", null, null]);
    expect(rules.lines.get("SA.12")!.source).toContain("as amended can give different deductions");
    // No carryover is worked out or said: 2026's carryover line and its note are gone.
    expect([rules.lines.has("SA.noncashCarryover"), notes(golden("us-2026", "sa-noncash-50pct-boundary").input).some((note) => note.includes("carryover"))]).toEqual([false, false]);
    // AGI $40,000, so 50% is $20,000: $19,500 and $500 reach it exactly, and a cent more of cash is over it.
    const gifts = (cash: string, noncash: string, answers: Record<string, unknown> = {}) => answering(over, "p1", { itemCashGifts: cash, itemNoncashGifts: noncash, ...answers });
    expect([person(gifts("19500", "500")).unhandled, value(gifts("19500", "500"), "SA.12")]).toEqual([[], "500"]);
    expect([person(gifts("19500.01", "500")).unhandled, value(gifts("19500.01", "500"), "SA.12")]).toEqual([[LIMITS_OPEN], null]);
    // Without noncash gifts both readings agree, whatever the cash: $22,000 is under 60% and line 12 is 0.
    expect([person(gifts("22000", "0")).unhandled, value(gifts("22000", "0"), "SA.12")]).toEqual([[], "0"]);
    // Gifts line 12f doesn't take among the cash gifts change nothing: the band is refused either way.
    const not12f = { cashGiftsNot12f: "yes", itemCashGiftsNot12f: "1000" };
    expect(person(gifts("19800", "500", not12f)).unhandled).toEqual([LIMITS_OPEN]);
    expect([person(gifts("19500", "500", not12f)).unhandled, value(gifts("19500", "500", not12f), "SA.12")]).toEqual([[], "500"]);
    // The refusals before it still come first: Form 8283 over $500, and noncash gifts over 20% of AGI.
    expect(person(gifts("19800", "600")).unhandled).toEqual(["Noncash gifts over $500 need Form 8283, which this app doesn't prepare"]);
    const small = answering(oneW2({ wages: "2000" }), "p1", { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "700", itemNoncashGifts: "450", cashGiftsNot12f: "no" });
    expect(person(small).unhandled).toEqual(["Noncash gifts over 20% of AGI may be limited, which this app doesn't work out"]);
    // Cash gifts over 60% of AGI are SA.11's refusal; line 12 then isn't worked out, and says nothing of its own.
    expect([person(gifts("24000.01", "100")).unhandled, value(gifts("24000.01", "100"), "SA.12")]).toEqual([
      ["Cash gifts over 60% of AGI are limited, and what is over carries over to later years even if you don't itemize, which this app doesn't work out"],
      null,
    ]);
    // A joint return with $40,000 of wages: $19,800 of cash gifts and $250 of clothing from one spouse, $250 of clothing
    // from the other. Their $500 and the $19,800 are over $20,000 together: both spouses' line 12 is refused, whether or
    // not the return would itemize.
    const item = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0" };
    const joint = answering(
      answering(oneW2({ wages: "40000", joint: true }), "p1", { ...item, itemCashGifts: "19800", cashGiftsNot12f: "no", itemNoncashGifts: "250" }),
      "p2",
      { ...item, itemCashGifts: "0", itemNoncashGifts: "250" },
    );
    for (const personId of ["p1", "p2"]) expect([value(joint, "SA.11", personId), value(joint, "SA.12", personId)], personId).toEqual(["19800", null]);
    expect(person(joint).unhandled).toEqual([LIMITS_OPEN]);
    // $150 and $50 of clothing with the $19,800 reach the $20,000 exactly: all $200 is on line 12.
    expect(value(answering(answering(joint, "p1", { itemNoncashGifts: "150" }), "p2", { itemNoncashGifts: "50" }), "SA.12")).toBe("200");
  });

  it("says on Finish that Taxi assumed Yes on Schedule C line G, material participation, on each Schedule C", () => {
    const LINE_G = "On Schedule C, line G, tick Yes only if you materially participated in the business: Taxi assumed you did. If you didn't, Taxi can't prepare that business correctly, as the $400 minimum qualified business income deduction, Form 8960 and the passive activity loss rules all assume you did";
    const LINE_G_SPOUSE = "On your spouse's Schedule C, line G, tick Yes only if your spouse materially participated in the business: Taxi assumed they did. If they didn't, Taxi can't prepare that business correctly, as the $400 minimum qualified business income deduction, Form 8960 and the passive activity loss rules all assume they did";
    const finish = (input: EngineInput, personId = "p1") => notesOf(rules, new Evaluation(rules, input), personId, "finish");
    expect(finish(golden("us-2026", "qbi-minimum-deduction").input)).toContain(LINE_G);
    expect(finish(golden("us-2026", "charity-non-itemizer-single").input)).not.toContain(LINE_G);
    const both = golden("us-2026", "joint-both-self-employed").input;
    expect(finish(both)).toEqual(expect.arrayContaining([LINE_G, LINE_G_SPOUSE]));
  });
});

describe("IRA contributions and student loan interest (incident SUG-8916 D1, D2 and D5)", () => {
  // The golden cases (us-2026/ira-*, student-loan-*.json, SUG-8919 D1, D2 and D5) match the lines to the
  // cent; these check what a case can't: who is asked what, each refusal's words, and the form named on Finish.
  const evaluate = (input: EngineInput) => new Evaluation(rules, input);
  const person = (input: EngineInput, personId = "p1") => evaluate(input).result().people.find((each) => each.personId === personId)!;
  const value = (input: EngineInput, id: string, personId = "p1") => evaluate(input).line(personId, id).value?.toString() ?? null;
  const answering = (input: EngineInput, personId: string, answers: Record<string, unknown>) => {
    const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
    copy.answers[personId] = { ...copy.answers[personId], ...answers } as EngineInput["answers"][string];
    for (const [id, answer] of Object.entries(answers)) if (answer === undefined) delete copy.answers[personId]![id];
    return copy;
  };
  const roth = (input: EngineInput, personId: string, amount: string) => answering(input, personId, { hasRothContribution: true, rothContribution: amount });
  /** The Roth phase-out refusal, with what its modified AGI left out of Worksheet 2-1, line 2, or still holds (`line2`). */
  const PHASE_OUT = (whose: string, magi: string, start: string, form = "", line2 = "") =>
    `Your modified AGI for Roth IRA contributions, ${magi}${line2 ? ` ${line2}` : ""}, is over ${start}, where the Roth IRA limit for 2026 starts to be reduced (Pub. 590-A, Worksheet 2-2), which this app doesn't work out: part of ${whose} Roth IRA contributions may still be allowed, and what is over the reduced limit is an excess contribution, taxed 6% a year on ${form}Form 5329 unless it is taken out with its earnings by the due date of your return (with extensions); ${whose === "your" ? "the earnings you take out are income for the year you made" : "the earnings your spouse takes out are income for the year they made"} the contribution in (2026 for one made in 2026: Form 1040, line 4b), which this app doesn't add${whose === "your" ? UNDER_59_YOU : UNDER_59_SPOUSE}. If ${whose} Roth IRA contributions include a qualified rollover from a 529 plan to a Roth IRA (box 10 of the Roth IRA's Form 5498), this income limit doesn't reduce that part, but this app doesn't take it apart from them`;
  // Pub. 590-A Worksheet 2-1, line 2 (tax checks SUG-9911, T2 and item 5, and SUG-9941 §2): the modified AGI the refusal
  // quotes leaves out the code G rollover to a Roth IRA the answers give, and still holds an IRA's conversion.
  const CONVERSION =
    "(before leaving out any income from converting an IRA to a Roth IRA, which Pub. 590-A, Worksheet 2-1, line 2, subtracts; a conversion is reported on Form 8606, Part II, which this app doesn't prepare)";
  const ROLLOVER = (amount: string) =>
    `(after leaving out the ${amount} of Form 1099-R box 2a with code G that your answers say went into a Roth IRA, which Pub. 590-A, Worksheet 2-1, line 2, subtracts)`;
  const ROLLOVER_AND_CONVERSION = (amount: string) =>
    `(after leaving out the ${amount} of Form 1099-R box 2a with code G that your answers say went into a Roth IRA, which Pub. 590-A, Worksheet 2-1, line 2, subtracts, but before leaving out any income from converting an IRA to a Roth IRA, which that line subtracts too; a conversion is reported on Form 8606, Part II, which this app doesn't prepare)`;
  // Under 59½, the earnings taken out also go on Form 5329, lines 1 and 2, with exception 21 (i5329 (2026), lines 15 and
  // 23; tax check SUG-9941, N1).
  const UNDER_59_YOU = "; if you were under 59½ when you took them out, they also go on Form 5329, lines 1 and 2, with exception 21 (no additional tax), which this app doesn't prepare";
  const UNDER_59_SPOUSE = "; if your spouse was under 59½ when they took them out, they also go on your spouse's Form 5329, lines 1 and 2, with exception 21 (no additional tax), which this app doesn't prepare";

  it("asks the Roth IRA question beside the traditional one, of everyone, with no default, and its amount only after a Yes", () => {
    const question = rules.questions.get("hasRothContribution")!;
    expect([question.type, question.default, question.module]).toEqual(["boolean", undefined, "deductions"]);
    expect(rules.questions.get("rothContribution")!.parent).toBe("hasRothContribution");
    const order = [...rules.questions.keys()];
    expect(order.slice(order.indexOf("hasIraContribution"), order.indexOf("hasIraContribution") + 4)).toEqual(["hasIraContribution", "iraContribution", "hasRothContribution", "rothContribution"]);
    // A No saved to the traditional question before the Roth one was asked doesn't answer it: the return is still to
    // finish, and nothing takes it as no Roth contributions.
    const saved = answering(oneW2({ wages: "50000" }), "p1", { hasRothContribution: undefined });
    expect(person(saved).missing.map((each) => each.question)).toEqual(["hasRothContribution"]);
    expect([value(saved, "F1040.24"), value(saved, "F1040.34")]).toEqual([null, null]);
    const answered = answering(saved, "p1", { hasRothContribution: false, hasSaverContributions: false });
    expect(person(answered).missing).toEqual([]);
    expect(person(answered).questions).toContain("hasRothContribution");
    expect(person(answered).questions).not.toContain("rothContribution");
    expect(value(answered, "F1040.34")).not.toBeNull();
    // A Yes asks the amount; each spouse of a joint return answers for themselves.
    expect(person(answering(saved, "p1", { hasRothContribution: true })).missing.map((each) => each.question)).toEqual(["rothContribution"]);
    const joint = answering(oneW2({ wages: "50000", joint: true }), "p2", { hasRothContribution: undefined });
    expect(person(joint, "p2").missing.map((each) => each.question)).toEqual(["hasRothContribution"]);
    expect(value(joint, "F1040.34")).toBeNull();
  });

  it("refuses Roth contributions with a modified AGI over the start of the Roth phase-out, as a limit it doesn't work out", () => {
    // $153,000 single (Notice 2025-67): at the start the contribution stands; a dollar over, it is refused, with no amount.
    const at = roth(oneW2({ wages: "153000" }), "p1", "7500");
    expect([value(at, "US.rothMagi"), person(at).unhandled]).toEqual(["153000", []]);
    const over = roth(oneW2({ wages: "153001" }), "p1", "1000");
    expect(person(over).unhandled).toEqual([PHASE_OUT("your", "$153,001.00", "$153,000.00")]);
    expect(value(over, "F1040.24")).toBeNull();
    // Its modified AGI adds the traditional IRA deduction back (Worksheet 2-1): $150,000 of wages and $7,500 deducted.
    const deducted = answering(roth(oneW2({ wages: "150000" }), "p1", "100"), "p1", { hasIraContribution: true, iraContribution: "4000", coveredByPlan: false });
    expect([value(deducted, "S1.20"), value(deducted, "F1040.11a"), value(deducted, "US.rothMagi")]).toEqual(["4000", "146000", "150000"]);
    expect(person(answering(deducted, "p1", { iraContribution: "7400" })).unhandled).toEqual([]);
    // Jointly from $242,000, from $0 filing separately having lived together, as single having lived apart all year.
    expect(person(roth(oneW2({ wages: "242001", joint: true }), "p2", "1000")).unhandled).toEqual([
      PHASE_OUT("your spouse's", "$242,001.00", "$242,000.00", "your spouse's "),
    ]);
    const separate = roth(answering(oneW2({ wages: "20000", separate: true }), "p1", { livedApartAllYear: false }), "p1", "1000");
    expect(person(separate).unhandled).toEqual([PHASE_OUT("your", "$20,000.00", "$0.00")]);
    expect(person(answering(separate, "p1", { livedApartAllYear: true })).unhandled).toEqual([]);
    // No Roth contribution, nothing refused, whatever the income.
    expect(person(answering(oneW2({ wages: "400000" }), "p1", { hasRothContribution: false, hasSaverContributions: false })).unhandled).toEqual([]);
  });

  it("says what the modified AGI it quotes left out of Worksheet 2-1, line 2, and that it still holds an IRA conversion", () => {
    // $150,000 of wages and a $5,000 traditional IRA distribution (code 7, line 4b): $155,000 is over $153,000. The
    // phase-out doesn't use the conversion answer (rothConversion, which only names Form 8606, Part II), so the refusal
    // says the figure is before Worksheet 2-1, line 2, takes a conversion, and that a conversion is Form 8606's, Part II.
    const ira = { id: "r", person: "p1", type: "RIRA", issuer: "Brokerage", boxes: { 1: "5000", "2A": "5000", "7A": "7" } };
    const wages = oneW2({ wages: "150000" });
    const distribution = roth(answering({ ...wages, slips: [...wages.slips, ira] }, "p1", { hasIraDistribution: true }), "p1", "1000");
    expect([value(distribution, "F1040.4b"), value(distribution, "US.rothMagi")]).toEqual(["5000", "155000"]);
    expect(person(distribution).unhandled).toEqual([PHASE_OUT("your", "$155,000.00", "$153,000.00", "", CONVERSION)]);
    // A pension (line 5b, code 7) on the spouse's side of a joint return, with the spouse's Roth contribution: no words
    // about line 2. A plan's rollover to a Roth IRA has code G, asked on its own, and one made within 60 days is refused.
    const pension = { id: "q", person: "p2", type: "R", issuer: "Plan", boxes: { 1: "5000", "2A": "5000", "7A": "7" } };
    const joint = oneW2({ wages: "240000", joint: true });
    const spouse = roth(answering({ ...joint, slips: [...joint.slips, pension] }, "p2", { hasPension: true }), "p2", "1000");
    expect([value(spouse, "F1040.5b"), value(spouse, "US.rothMagi")]).toEqual(["5000", "245000"]);
    expect(person(spouse).unhandled).toEqual([PHASE_OUT("your spouse's", "$245,000.00", "$242,000.00", "your spouse's ")]);
    // Without either, the figure is the worksheet's: no words about conversions.
    expect(person(roth(oneW2({ wages: "155000" }), "p1", "1000")).unhandled).toEqual([PHASE_OUT("your", "$155,000.00", "$153,000.00")]);
    // Code G on the return: the refusal says how much of it the answers left out, even 0, and the rest isn't called a
    // rollover to a Roth IRA. $150,000 of wages and a $10,000 in-plan Roth rollover (code G), answered 0: $160,000.
    const codeG = { id: "g", person: "p1", type: "R", issuer: "Plan", boxes: { 1: "10000", "2A": "10000", "7A": "G" } };
    const inPlan = roth(answering({ ...wages, slips: [...wages.slips, codeG] }, "p1", { hasPension: true, rothIraRollover: "0" }), "p1", "1000");
    expect(person(inPlan).unhandled).toEqual([PHASE_OUT("your", "$160,000.00", "$153,000.00", "", ROLLOVER("$0.00"))]);
    // $4,000 of it to a Roth IRA, beside the IRA's $5,000 on line 4b: $160,000 less $4,000, still with any conversion.
    const both = answering({ ...inPlan, slips: [...inPlan.slips, ira] }, "p1", { hasIraDistribution: true, rothIraRollover: "4000" });
    expect([value(both, "US.rothMagiBefore"), value(both, "US.rothMagi")]).toEqual(["165000", "161000"]);
    expect(person(both).unhandled).toEqual([PHASE_OUT("your", "$161,000.00", "$153,000.00", "", ROLLOVER_AND_CONVERSION("$4,000.00"))]);
    // On a joint return, in the spouse's words for the spouse's Roth contribution, with both spouses' answers left out:
    // Alex's $10,000 code G answered $6,000, the joint modified AGI $255,000 less $6,000.
    const jointG = roth(answering({ ...joint, slips: [...joint.slips, { ...codeG, boxes: { ...codeG.boxes, 1: "15000", "2A": "15000" } }] }, "p1", { hasPension: true, rothIraRollover: "6000" }), "p2", "1000");
    expect(person(jointG).unhandled).toEqual([PHASE_OUT("your spouse's", "$249,000.00", "$242,000.00", "your spouse's ", ROLLOVER("$6,000.00"))]);
  });

  it("refuses a spouse's Roth excess on the joint return, in the spouse's words", () => {
    // Alex earns $60,000 and puts $7,500 into a traditional IRA; Sam earns nothing: Sam's spousal limit is $7,500
    // ($60,000 less Alex's $7,500, up to the dollar limit), so $8,000 of Roth is $500 over.
    const joint = answering(oneW2({ wages: "60000", joint: true }), "p1", { hasIraContribution: true, iraContribution: "7500", coveredByPlan: false });
    const input = roth(answering(joint, "p2", { coveredByPlan: false, hasSaverContributions: false }), "p2", "8000");
    expect([value(input, "US.ownIraLimit", "p2"), value(input, "US.ownRothExcess", "p2"), value(input, "S1.20")]).toEqual(["7500", "500", "7500"]);
    expect(person(input).unhandled).toEqual([
      "$500.00 of your spouse's Roth IRA contributions for 2026 is over their limit, which their traditional IRA contributions share: an excess contribution. Take it out with its earnings by the due date of your return (with extensions) and change your spouse's contributions on Deductions; the earnings your spouse takes out are income for the year they made the contribution in (2026 for one made in 2026: Form 1040, line 4b), which this app doesn't add; if your spouse was under 59½ when they took them out, they also go on your spouse's Form 5329, lines 1 and 2, with exception 21 (no additional tax), which this app doesn't prepare. An excess left in is taxed 6% a year on your spouse's Form 5329, Part IV, which this app doesn't prepare",
    ]);
    expect(person(input, "p2").unhandled).toEqual([]);
    // Alex's Roth contributions lower Sam's limit too (IRC 219(c)(1)(B)(ii)(III)): with $12,000 of wages, Sam's limit is
    // $12,000 less Alex's $7,500, $4,500, and $1,500 once Alex also puts $3,000 into a Roth IRA (all of it over Alex's own).
    const lower = { ...input, slips: input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 1: "12000" } })) };
    expect(value(lower, "US.ownIraLimit", "p2")).toBe("4500");
    const both = roth(lower, "p1", "3000");
    expect(["p2", "p2", "p1"].map((id, index) => value(both, index === 0 ? "US.ownIraLimit" : "US.ownRothExcess", id))).toEqual(["1500", "6500", "3000"]);
  });

  it("says having lived apart all year decides the Roth IRA limit too, filing separately", () => {
    for (const year of [rules, rules2025]) {
      expect(year.questions.get("livedApartAllYear")!.help).toContain("the IRA deduction and the Roth IRA contribution limit can both be smaller");
    }
  });

  it("says the earnings taken out under 59½ also go on Form 5329 with exception 21, in 2025 and 2026, in every text that has them taken out", () => {
    // The 4 excess refusals and the Roth phase-out refusal (in its 4 forms: what Worksheet 2-1, line 2, left out and still
    // holds, or neither), each in the person's and the spouse's words, and both Form 8606 notes: rules 2026 shares with 2025.
    const count = (text: string, words: string) => text.split(words).length - 1;
    for (const year of [rules, rules2025]) {
      const own = year.lines.get("US.ownIraScope")!.text;
      const spouse = year.lines.get("US.spouseIraScope")!.text;
      expect([count(own, UNDER_59_YOU), count(own, UNDER_59_SPOUSE)], `${year.year} US.ownIraScope`).toEqual([6, 0]);
      expect([count(spouse, UNDER_59_SPOUSE), count(spouse, UNDER_59_YOU)], `${year.year} US.spouseIraScope`).toEqual([6, 0]);
      expect(count(own, "which this app doesn't add" + UNDER_59_YOU)).toBe(count(own, "which this app doesn't add"));
      expect(count(spouse, "which this app doesn't add" + UNDER_59_SPOUSE)).toBe(count(spouse, "which this app doesn't add"));
      const why = (id: string) => year.formsToAdd.find((each) => each.id === id)!.why;
      expect(why("F8606"), `${year.year} F8606`).toContain("which this app doesn't add" + UNDER_59_YOU);
      expect(why("F8606SPOUSE"), `${year.year} F8606SPOUSE`).toContain("which this app doesn't add" + UNDER_59_SPOUSE);
    }
  });

  it("names Form 8606 on Finish for each spouse's nondeductible contributions within the limit, and not for an excess", () => {
    const both = golden("us-2026", "ira-benefits-joint-both-covered").input;
    expect(formsToAdd(rules, evaluate(both), "p1")).toEqual([
      {
        form: "Form 8606, Nondeductible IRAs",
        why: "because $3,440.00 of your traditional IRA contributions for 2026 aren't deductible: report them on Form 8606, line 1, and attach it (this app doesn't prepare it), or withdraw them with their earnings by the due date of your return (with extensions); the earnings you take out are income for the year you made the contribution in (2026 for one made in 2026: Form 1040, line 4b), which this app doesn't add; if you were under 59½ when you took them out, they also go on Form 5329, lines 1 and 2, with exception 21 (no additional tax), which this app doesn't prepare",
      },
      {
        form: "Form 8606, Nondeductible IRAs, for your spouse",
        why: "because $3,440.00 of your spouse's traditional IRA contributions for 2026 aren't deductible: report them on your spouse's own Form 8606, line 1, and attach it (this app doesn't prepare it), or your spouse withdraws them with their earnings by the due date of your return (with extensions); the earnings your spouse takes out are income for the year they made the contribution in (2026 for one made in 2026: Form 1040, line 4b), which this app doesn't add; if your spouse was under 59½ when they took them out, they also go on your spouse's Form 5329, lines 1 and 2, with exception 21 (no additional tax), which this app doesn't prepare",
      },
    ]);
    expect(formsToAdd(rules, evaluate(golden("us-2026", "ira-benefits-just-over-start").input), "p1").map((each) => each.why)).toEqual([
      expect.stringContaining("because $80.00 of your traditional IRA contributions for 2026 aren't deductible"),
    ]);
    for (const name of ["ira-benefits-at-start", "ira-single-over-limit", "ira-spousal-higher-earner"]) {
      expect(formsToAdd(rules, evaluate(golden("us-2026", name).input), "p1"), name).toEqual([]);
    }
  });

  it("writes a dependant's name into a form to add as it is typed, after the amounts its words name", () => {
    // A name is the person's text: braces in it are neither an amount nor the due date.
    const input = golden("us-2026", "noncustodial-child-form-8332").input;
    input.family.dependants[0]!.name = "Mia {line.F1040.11a} {line.nope} {due}";
    const why = formsToAdd(rules, evaluate(input), "p1").find((each) => each.form.startsWith("Form 8332"))?.why;
    expect(why).toContain("Mia {line.F1040.11a} {line.nope} {due}");
  });

  it("refuses a traditional IRA distribution in a year with nondeductible contributions, as Form 8606 makes part of it tax free", () => {
    // ira-benefits-partial, with a code 7 distribution of $5,000 from a traditional IRA: the distribution adds to the
    // modified AGI, so none of the $8,600 is deductible, and its taxable part is Form 8606's (Part I), whatever the
    // iraBasis answer. Not covered by a plan, every dollar is deducted, and it isn't refused.
    const RIRA = { id: "r", person: "p1", type: "RIRA", issuer: "Brokerage", boxes: { 1: "5000", "2A": "5000", "7A": "7" } };
    const partial = golden("us-2026", "ira-benefits-partial").input;
    const withDistribution = answering({ ...partial, slips: [...partial.slips, RIRA] }, "p1", { hasIraDistribution: true });
    expect(value(withDistribution, "US.ownIraNondeductible")).toBe("8600");
    expect(person(withDistribution).unhandled).toContain("Nondeductible contributions make part of an IRA distribution tax free, figured on Form 8606, which this app doesn't prepare");
    const deducted = answering(withDistribution, "p1", { coveredByPlan: false });
    expect([value(deducted, "US.ownIraNondeductible"), person(deducted).unhandled]).toEqual(["0", []]);
  });

  it("asks whether someone claims you, when you can be claimed, once you have student loan interest", () => {
    const loan = answering(oneW2({ wages: "30000" }), "p1", { canBeClaimed: true, hasStudentLoan: true, studentLoanInterest: "1000" });
    expect(person(loan).missing.map((each) => each.question)).toEqual(["claimedAsDependent"]);
    expect(value(loan, "S1.21")).toBeNull();
    expect(value(answering(loan, "p1", { claimedAsDependent: false }), "S1.21")).toBe("1000");
    expect(value(answering(loan, "p1", { claimedAsDependent: true }), "S1.21")).toBe("0");
    // Without interest, or someone who can't be claimed, it isn't asked.
    expect(person(answering(loan, "p1", { hasStudentLoan: false })).questions).not.toContain("claimedAsDependent");
    expect(person(answering(loan, "p1", { canBeClaimed: false })).questions).not.toContain("claimedAsDependent");
    // Whether someone can claim you still decides the standard deduction: the dependant's, $16,100 at most.
    expect(value(answering(loan, "p1", { claimedAsDependent: false, studentLoanInterest: "0", hasStudentLoan: false }), "US.claimable")).toBe("1");
  });
});

describe("a W-2 pension from a nonqualified plan beyond line 1a (incident SUG-8916 D4)", () => {
  // Off line 1z, the pension stays in the income Form 1116 apportions by (line 3e, all income before deductions) and in
  // the unearned income of the kiddie tax's test (Form 8615 counts pensions): both read Schedule 1 line 8t.
  const eic = golden("us-2026", "w2-box11-nqdc-eic").input;
  const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();

  it("counts it as unearned income for the kiddie tax's test", () => {
    expect([line(eic, "US.unearnedIncome"), line(eic, "F1040.1z")]).toEqual(["9000", "0"]);
  });

  it("counts it in Form 1116 line 3e, gross income from all sources", () => {
    const abroad = golden("us-2026", "abroad-ftc-wages-interest-single").input;
    const before = line(abroad, "F1116.3e");
    const withPension = structuredClone(abroad);
    withPension.slips.push({ id: "p1-w2-nq", person: "p1", type: "W2", issuer: "Former Employer", boxes: { 1: "9000", 11: "9000", NQ: "9000" } });
    expect(line(withPension, "S1.8t")).toBe("9000");
    expect(Number(line(withPension, "F1116.3e")) - Number(before)).toBe(9000);
  });

  it("leaves FTB 3514 line 15 missing, W-2 by W-2, while a California W-2's box NQ is still needed (SUG-9912 M2)", () => {
    // w2-nqdc-california-two-w2s with the pension W-2 saved before box NQ was asked: box 11 has an amount, box NQ none.
    const input = structuredClone(golden("us-2026", "w2-nqdc-california-two-w2s").input);
    delete input.slips[0]!.boxes.NQ;
    const evaluation = new Evaluation(rules, input);
    expect(["CAL.ownNqdcPension", "F3514.15", "F3514.19"].map((id) => evaluation.line("p1", id))).toEqual([
      { value: null, status: "missing" },
      { value: null, status: "missing" },
      { value: null, status: "missing" },
    ]);
    const result = evaluation.result().people.find((each) => each.personId === "p1")!;
    expect(result.missing.map((each) => each.question)).toContain("slips.p1-w2-0.boxes.NQ");
  });
});

describe("Schedule 1-A for a married head of household without a joint return (incident SUG-10080)", () => {
  // Tax check SUG-10060, Part A (handed over in SUG-10073): the enhanced deduction for seniors, the qualified tips
  // deduction and the qualified overtime deduction need a joint return of someone married within 7703 (IRC
  // 151(d)(5)(C)(v), 224(f), 225(e)). Head of household only through a nonresident-alien spouse (2(b)(2)(B)) leaves them
  // married; living apart (7703(b)) doesn't, nonresident-alien spouse or not (US.marriedNotJoint).
  const evaluate = (input: EngineInput, yearRules = rules) => new Evaluation(yearRules, input);
  const lines = (evaluation: Evaluation, ids: string[]) => Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
  const answering = (input: EngineInput, answers: Record<string, unknown>) => {
    const changed = structuredClone(input);
    changed.answers.p1 = { ...changed.answers.p1, ...answers } as EngineInput["answers"][string];
    return changed;
  };
  const DEDUCTIONS = ["US.livingApart", "US.marriedNotJoint", "S1A.13", "S1A.21", "S1A.37", "F1040.13b"];

  it("asks a head of household through a nonresident-alien spouse with a child at home whether they lived apart, and a No takes all three away", () => {
    // Route (iii), s1a-hoh-nra-spouse-apart-senior-tips-overtime (SUG-10060 A5): 67, tips 8,000 and overtime 2,400,
    // her child at home all year, over half the cost of the home; the spouse a nonresident alien.
    const apart = golden("us-2026", "s1a-hoh-nra-spouse-apart-senior-tips-overtime").input;
    const unanswered = structuredClone(apart);
    delete unanswered.answers.p1!.livedApartLastSixMonths;
    const person = evaluate(unanswered).result().people[0]!;
    expect(person.questions).toContain("livedApartLastSixMonths");
    expect(person.missing.map((item) => item.question)).toContain("livedApartLastSixMonths");
    expect(["S1A.13", "S1A.21", "S1A.37"].map((id) => evaluate(unanswered).line("p1", id).status)).toEqual(["missing", "missing", "missing"]);
    // Yes: not married under 7703(b), so all three. No: still head of household (2(b)(2)(B)), but married, so none.
    expect(lines(evaluate(apart), ["US.hoh", ...DEDUCTIONS])).toEqual({
      "US.hoh": "1",
      "US.livingApart": "1",
      "US.marriedNotJoint": "0",
      "S1A.13": "8000",
      "S1A.21": "2400",
      "S1A.37": "6000",
      "F1040.13b": "16400",
    });
    const together = answering(apart, { livedApartLastSixMonths: false });
    expect(lines(evaluate(together), ["US.considerUnmarried", "US.hoh", ...DEDUCTIONS])).toEqual({
      "US.considerUnmarried": "1",
      "US.hoh": "1",
      "US.livingApart": "0",
      "US.marriedNotJoint": "1",
      "S1A.13": "0",
      "S1A.21": "0",
      "S1A.37": "0",
      "F1040.13b": "0",
    });
    // The car loan interest deduction needs no joint return (Schedule 1-A, Part IV): still taken.
    const carLoan = answering(together, { hasCarLoan: true, carLoanInterest: "3000", carLoanQualifies: "yes" });
    expect(lines(evaluate(carLoan), ["S1A.30", "F1040.13b"])).toEqual({ "S1A.30": "3000", "F1040.13b": "3000" });
  });

  it("asks a business's tips only where line 5 can take them, and leaves the business's income alone", () => {
    // Route (i), s1a-hoh-nra-spouse-business-tips (SUG-10060 A7): no line 5, so no question; Schedule C and the
    // self-employment tax unchanged. Living apart with a child at home (route iii), the question is asked again, and
    // from 2026 the tips are taken only as box 1b of a Form 1099-NEC reports them (SUG-9799), so the salon's receipts
    // are on one here.
    const salon = golden("us-2026", "s1a-hoh-nra-spouse-business-tips").input;
    const asked = (input: EngineInput) => evaluate(input).result().people[0]!.questions;
    expect(asked(salon)).not.toContain("businessTips");
    expect(lines(evaluate(salon), ["US.ownBusiness", "SC.31", "SE.12", "S1A.5", "F8995.2"])).toEqual({
      "US.ownBusiness": "0",
      "SC.31": "62000",
      "SE.12": "8760.32",
      "S1A.5": "0",
      "F8995.2": "57619.84",
    });
    const apart = answering(salon, { livedApartLastSixMonths: true, businessIncome: "0" });
    apart.slips = [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Seaside Salon Suites", boxes: { "1A": "70000", "1B": "5000", "1C": "603" } }];
    apart.family.dependants = [{ id: "d1", name: "Ivy Arden", birthDate: "2014-03-03", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } }];
    expect(asked(apart)).toContain("businessTips");
    expect(lines(evaluate(apart), ["US.livingApart", "US.ownBusiness", "SC.31", "S1A.5"])).toEqual({ "US.livingApart": "1", "US.ownBusiness": "1", "SC.31": "62000", "S1A.5": "5000" });
    // A cent less in box 1b than the answer is refused there, as on any return whose line 5 takes the business's tips.
    const over = structuredClone(apart);
    over.slips[0]!.boxes["1B"] = "4999.99";
    expect(evaluate(over).result().people[0]!.unhandled).toEqual([expect.stringContaining("more than the cash tips in box 1b of your Forms 1099-NEC")]);
  });

  it("names overtime over code TT on Finish only where the overtime is deducted", () => {
    // s1a-hoh-nra-spouse-tips-overtime (route i, A6) with 3,000 answered over code TT's 2,400: no deduction, no note;
    // living apart with a child at home (route iii, A5) the same answer is capped and named.
    const overtimeNote = (input: EngineInput) => notesOf(rules, evaluate(input), "p1", "finish").some((note) => note.startsWith("Schedule 1-A, line 16"));
    const together = answering(golden("us-2026", "s1a-hoh-nra-spouse-tips-overtime").input, { qualifiedOvertime: "3000" });
    expect([lines(evaluate(together), ["S1A.14c"]), overtimeNote(together)]).toEqual([{ "S1A.14c": "0" }, false]);
    const apart = answering(golden("us-2026", "s1a-hoh-nra-spouse-apart-senior-tips-overtime").input, { qualifiedOvertime: "3000" });
    expect([lines(evaluate(apart), ["S1A.14c"]), overtimeNote(apart)]).toEqual([{ "S1A.14c": "2400" }, true]);
    // With no code TT there is no overtime to take, whatever the answer: the note alone doesn't ask about living apart
    // (here with no tips either, and under 65), and it says line 16 has $0.00, as on any route.
    const noCode = answering(together, { qualifiedTips: "0" });
    delete noCode.answers.p1!.livedApartLastSixMonths;
    noCode.family.dependants = apart.family.dependants;
    delete noCode.slips[0]!.boxes["12TT"];
    // (The return asks it for the standard deduction alone, which a spouse who itemizes takes away unless they lived
    // apart: US.noStandard, SUG-10891.)
    expect(evaluate(noCode).answersRead("p1", "S1A.14c").map((read) => read.question)).not.toContain("livedApartLastSixMonths");
    expect([lines(evaluate(noCode), ["S1A.14c"]), overtimeNote(noCode)]).toEqual([{ "S1A.14c": "0" }, true]);
    // A married head of household who lived apart (7703(b), route ii: s1a-hoh-apart-senior) with overtime answered and
    // no code TT keeps the note an unmarried filer gets: line 16 has $0.00, the amount there.
    const routeTwo = answering(golden("us-2026", "s1a-hoh-apart-senior").input, { hasTipsOrOvertime: true, qualifiedTips: "0", qualifiedOvertime: "2400", unreportedTips: "no" });
    expect([lines(evaluate(routeTwo), ["US.livingApart", "S1A.14c"]), overtimeNote(routeTwo)]).toEqual([{ "US.livingApart": "1", "S1A.14c": "0" }, true]);
  });

  it("keeps the refusal of tips over code TP on such a return, which deducts none", () => {
    const over = answering(golden("us-2026", "s1a-hoh-nra-spouse-tips-overtime").input, { qualifiedTips: "9000" });
    expect(evaluate(over).result().people[0]!.unhandled).toEqual([
      "Your qualified tips are more than box 12, code TP, of your Forms W-2, and this app can't take the part over it: tips you didn't report to your employer are income on Form 1040, line 1c, and may need Form 4137, which this app doesn't prepare, and a W-2 that is wrong needs a corrected one from your employer",
    ]);
  });

  it("fixes 2025 through the rules it shares: the same people's 2025 returns have the hand-over's lines", () => {
    // SUG-10060 A.3, 2025 rows (13b, 15, 16, 24); the inputs are the 2026 cases a year back, with 2025's tips in box 7
    // (no box 12 codes TP and TT).
    const RIGHT: Record<string, [string, string, string, string]> = {
      "s1a-hoh-nra-spouse-senior": ["0", "34375", "3785", "3285"],
      "s1a-hoh-nra-spouse-senior-blind": ["0", "32375", "3545", "3045"],
      "s1a-hoh-apart-senior": ["6000", "28375", "3065", "865"],
      "s1a-hoh-apart-senior-blind": ["6000", "26375", "2825", "625"],
      "s1a-hoh-nra-spouse-apart-senior-tips-overtime": ["16400", "19975", "2057", "0"],
      "s1a-hoh-nra-spouse-tips-overtime": ["0", "28375", "3065", "2565"],
      "s1a-hoh-nra-spouse-business-tips": ["0", "27195.87", "2921", "11181.32"],
      "s1a-abroad-hoh-nra-spouse-senior": ["0", "64375", "7385", "6885"],
    };
    for (const [name, right] of Object.entries(RIGHT)) {
      const input = structuredClone(golden("us-2026", name).input);
      input.year = 2025;
      for (const slip of input.slips) {
        delete slip.boxes["12TP"];
        delete slip.boxes["12TT"];
      }
      const evaluation = evaluate(input, rules2025);
      expect(["F1040.13b", "F1040.15", "F1040.16", "F1040.24"].map((id) => evaluation.line("p1", id).value?.toString() ?? null), name).toEqual(right);
    }
  });
});

describe("The education credits for a married head of household without a joint return (incident SUG-10080, SUG-10079 B1)", () => {
  // IRC 25A(g)(6): a married individual (within 7703) takes the American opportunity and lifetime learning credits only
  // on a joint return, the same test as Schedule 1-A's (US.marriedNotJoint); and the 8863 instructions' item 3 takes
  // them from anyone whose spouse was a nonresident alien, living apart or not (Chengjun Yuan's answer to Q2 of
  // SUG-10060 §B.3; SUG-10256). education-hoh-nra-spouse-aotc: head of household through a son of 19 at home all year,
  // the spouse a nonresident alien who lived there the last 6 months (route i). Student loan interest stays allowed
  // (Q1: Pub. 970).
  const evaluate = (input: EngineInput, yearRules = rules) => new Evaluation(yearRules, input);
  const lines = (evaluation: Evaluation, ids: string[]) => Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
  const b1 = () => structuredClone(golden("us-2026", "education-hoh-nra-spouse-aotc").input);
  const credit = (input: EngineInput, studentCredit: string) => {
    input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, studentCredit };
    return input;
  };
  const CREDITS = ["US.marriedNotJoint", "US.educationAllowed", "F8863.1", "F8863.10", "S3.3", "F1040.29"];

  it("takes the lifetime learning credit away too on route (i)", () => {
    expect(lines(evaluate(credit(b1(), "llc")), CREDITS)).toEqual({
      "US.marriedNotJoint": "1",
      "US.educationAllowed": "0",
      "F8863.1": "0",
      "F8863.10": "0",
      "S3.3": "0",
      "F1040.29": "0",
    });
  });

  it("takes the credits from someone unmarried under 7703(b) whose spouse was a nonresident alien (route iii), and keeps them on route (ii)", () => {
    // Item 3 of the 8863 instructions, which Chengjun Yuan's answer to Q2 follows over IRC 25A(g)(6) with 7703(b).
    const apart = b1();
    apart.answers.p1 = { ...apart.answers.p1, livedApartLastSixMonths: true } as EngineInput["answers"][string];
    const none = { "F8863.1": "0", "F8863.10": "0", "S3.3": "0", "F1040.29": "0" };
    expect(lines(evaluate(apart), ["US.livingApart", "US.hohNraSpouse", ...CREDITS])).toEqual({
      "US.livingApart": "1",
      "US.hohNraSpouse": "1",
      "US.marriedNotJoint": "0",
      "US.educationAllowed": "0",
      ...none,
    });
    expect(lines(evaluate(credit(structuredClone(apart), "llc")), ["F8863.10", "S3.3", "F1040.29"])).toEqual({ "F8863.10": "0", "S3.3": "0", "F1040.29": "0" });
    // A spouse who isn't a nonresident alien (route ii), whom neither change reaches: AOTC on 6,000 is 2,000 + 25% of
    // 2,000 = 2,500, 40% of it refundable; the lifetime learning credit 20% of 6,000.
    const resident = structuredClone(apart);
    resident.answers.p1 = { ...resident.answers.p1, spouseNonresidentAlien: false } as EngineInput["answers"][string];
    expect(lines(evaluate(resident), ["US.hoh", "US.livingApart", "US.hohNraSpouse", ...CREDITS])).toEqual({
      "US.hoh": "1",
      "US.livingApart": "1",
      "US.hohNraSpouse": "0",
      "US.marriedNotJoint": "0",
      "US.educationAllowed": "1",
      "F8863.1": "2500",
      "F8863.10": "0",
      "S3.3": "1500",
      "F1040.29": "1000",
    });
    expect(lines(evaluate(credit(resident, "llc")), ["F8863.10", "S3.3", "F1040.29"])).toEqual({ "F8863.10": "6000", "S3.3": "1200", "F1040.29": "0" });
  });

  it("keeps route (iii)'s Schedule 1-A deductions while it takes the credit away (education-hoh-nra-spouse-apart-aotc)", () => {
    const apart = golden("us-2026", "education-hoh-nra-spouse-apart-aotc").input;
    expect(lines(evaluate(apart), ["US.marriedNotJoint", "US.educationAllowed", "S1A.21", "F1040.13b", "S3.3", "F1040.29"])).toEqual({
      "US.marriedNotJoint": "0",
      "US.educationAllowed": "0",
      "S1A.21": "3000",
      "F1040.13b": "3000",
      "S3.3": "0",
      "F1040.29": "0",
    });
  });

  it("takes the credits from a head of household whose spouse, prepared here, wasn't a resident all year", () => {
    // The spouse's own return in the year says it (person.residentAllYear, as F8960.14 reads it): living apart with the
    // son (7703(b)), head of household, no credit; a spouse who was a resident all year leaves the credit.
    const withSpouse = (residentAllYear: boolean) => {
      const input = b1();
      input.answers.p1 = { ...input.answers.p1, livedApartLastSixMonths: true } as EngineInput["answers"][string];
      delete input.answers.p1!.spouseNonresidentAlien;
      input.people.push({ id: "p2", role: "spouse", province: "FL", residentAllYear, name: "Kai Wells", birthDate: "1978-08-08" } as EngineInput["people"][number]);
      input.answers.p2 = { ...NO, hasWages: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true } as EngineInput["answers"][string];
      return evaluate(input);
    };
    expect(lines(withSpouse(false), ["US.hoh", "US.livingApart", "US.hohNraSpouse", "US.educationAllowed", "S3.3", "F1040.29"])).toEqual({
      "US.hoh": "1",
      "US.livingApart": "1",
      "US.hohNraSpouse": "1",
      "US.educationAllowed": "0",
      "S3.3": "0",
      "F1040.29": "0",
    });
    expect(lines(withSpouse(true), ["US.hohNraSpouse", "US.educationAllowed", "S3.3", "F1040.29"])).toEqual({ "US.hohNraSpouse": "0", "US.educationAllowed": "1", "S3.3": "1500", "F1040.29": "1000" });
  });

  it("never asks whether they lived apart for the credits, nor the expenses on either route through a nonresident-alien spouse", () => {
    const unanswered = b1();
    delete unanswered.answers.p1!.livedApartLastSixMonths;
    const person = (input: EngineInput) => evaluate(input).result().people[0]!;
    // Asked for the standard deduction alone, which a spouse who itemizes takes away unless they lived apart
    // (US.noStandard, SUG-10891): not for whether the credits are allowed.
    for (const id of ["US.educationAllowed"]) expect(evaluate(unanswered).answersRead("p1", id).map((read) => read.question)).not.toContain("livedApartLastSixMonths");
    expect(person(unanswered).missing.map((each) => each.question)).toEqual(["livedApartLastSixMonths"]);
    expect(lines(evaluate(unanswered), ["US.educationAllowed"])).toEqual({ "US.educationAllowed": "0" });
    // No (route i) or Yes (route iii): the expenses and the credit aren't asked; with a spouse who isn't a nonresident
    // alien, living apart (route ii), they are.
    const asked = (livedApart: boolean, nonresidentAlien = true) => {
      const input = b1();
      input.answers.p1 = { ...input.answers.p1, livedApartLastSixMonths: livedApart, spouseNonresidentAlien: nonresidentAlien } as EngineInput["answers"][string];
      const result = evaluate(input).result();
      return [...result.people[0]!.questions, ...result.dependants[0]!.questions].filter((each) => ["educationExpenses", "studentExpenses", "studentCredit"].includes(each));
    };
    expect([asked(false), asked(true), asked(true, false)]).toEqual([[], [], ["educationExpenses", "studentExpenses", "studentCredit"]]);
  });

  it("fixes 2025 through the rule it shares, and leaves the student loan interest deduction as it was", () => {
    // SUG-10079 B1, 2025: the same people a year back (the son born in 2006).
    const input = b1();
    input.year = 2025;
    input.family.dependants[0]!.birthDate = "2006-09-09";
    expect(lines(evaluate(input, rules2025), ["US.educationAllowed", "S3.3", "F1040.24", "F1040.29", "F1040.34"])).toEqual({
      "US.educationAllowed": "0",
      "S3.3": "0",
      "F1040.24": "4725",
      "F1040.29": "0",
      "F1040.34": "1775",
    });
    // Student loan interest of 1,000, under the $85,000 at which the deduction starts to shrink: deducted in both
    // years, as before this change.
    for (const [yearRules, year] of [[rules2025, input], [rules, b1()]] as const) {
      year.answers.p1 = { ...year.answers.p1, hasStudentLoan: true, studentLoanInterest: "1000" } as EngineInput["answers"][string];
      expect(lines(evaluate(year, yearRules), ["US.marriedNotJoint", "US.studentLoanAllowed", "S1.21"])).toEqual({ "US.marriedNotJoint": "1", "US.studentLoanAllowed": "1", "S1.21": "1000" });
    }
  });

  it("prints Form 8863 and says what its credit needs only where the credit is taken (2025, whose forms are out)", () => {
    // The son applying for an ITIN with Form W-7: routes (i) and (iii) print no Form 8863 or Schedule 3 and say nothing
    // of the education credit's ITIN (forms.yaml W7DEPEDU); route (ii), a spouse who isn't a nonresident alien, does
    // both. Form W-7 is still to add on each.
    const printed = (livedApart: boolean, nonresidentAlien = true) => {
      const input = b1();
      input.year = 2025;
      input.family.dependants[0]!.birthDate = "2006-09-09";
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: false, dependantTin: "applying" };
      input.answers.p1 = { ...input.answers.p1, livedApartLastSixMonths: livedApart, spouseNonresidentAlien: nonresidentAlien, w7Mailed: "onTime" } as EngineInput["answers"][string];
      const evaluation = evaluate(input, rules2025);
      return {
        forms: fillForms(rules2025, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: false })).map((each) => each.form.id),
        toAdd: formsToAdd(rules2025, evaluation, "p1").map((each) => each.form.split(",")[0]),
        notes: notesOf(rules2025, evaluation, "p1", "finish").filter((note) => note.startsWith("The education credit")),
      };
    };
    const itin = "The education credit for Sam Wells's courses needs Sam Wells's ITIN. It counts as issued in time if this application is made by the return's due date (with extensions) and the IRS issues the ITIN from it";
    expect(printed(false)).toEqual({ forms: ["F1040", "S8812"], toAdd: ["Form W-7"], notes: [] });
    expect(printed(true)).toEqual({ forms: ["F1040", "S8812"], toAdd: ["Form W-7"], notes: [] });
    expect(printed(true, false)).toEqual({ forms: ["F1040", "S3", "S8812", "F8863"], toAdd: ["Form W-7"], notes: [itin] });
  });
});

describe("The Code's married amounts for a married head of household through a nonresident-alien spouse (incident SUG-10080, SUG-10256)", () => {
  // Chengjun Yuan's answer to Q1 of SUG-10060 §B.3: a married head of household who isn't unmarried under 7703(b)
  // (routes i and iv, US.marriedNotJoint) takes the Code's amounts for "a married individual filing a separate return":
  // the state and local tax limit, the mortgage debt limit and 2026's mortgage insurance phase-out, the capital loss limit
  // and the AMT's 26% band. Routes (ii) and (iii), unmarried under 7703(b), keep head of household's, and so do the AMT
  // exemption and student loan interest. The cases are SUG-10254's (C1 to C9), each worked by hand there.
  const evaluate = (input: EngineInput, yearRules = rules) => new Evaluation(yearRules, input);
  const lines = (input: EngineInput, ids: string[], yearRules = rules) => {
    const evaluation = evaluate(input, yearRules);
    return Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
  };
  const answering = (input: EngineInput, answers: Record<string, unknown>) => {
    const changed = structuredClone(input);
    changed.answers.p1 = { ...changed.answers.p1, ...answers } as EngineInput["answers"][string];
    return changed;
  };
  const CHILD = {
    id: "d1",
    name: "Noa Example",
    birthDate: "2014-01-20",
    answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
  };
  /** A case of SUG-10254 with a child at home all year instead, the spouse a nonresident alien (i, iii) or not (ii), living apart (ii, iii) or not (i). */
  const route = (input: EngineInput, which: "i" | "ii" | "iii") => {
    const changed = answering(input, { livedApartLastSixMonths: which !== "i", spouseNonresidentAlien: which !== "ii" });
    changed.family.dependants = [structuredClone(CHILD)] as EngineInput["family"]["dependants"];
    return changed;
  };
  const C = (name: string) => structuredClone(golden("us-2026", name).input);
  // Route (iv): C6, a U.S. citizen in Canada with no exclusion, living with the nonresident-alien spouse.
  const abroad = () => C("capital-loss-abroad-hoh-nra-spouse");
  const ITEMIZED = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };

  it("takes married filing separately's state and local tax limit on routes (i) and (iv), and head of household's on (ii) and (iii)", () => {
    const salt = C("salt-hoh-nra-spouse");
    const ids = ["US.marriedNotJoint", "US.saltSeparate", "SA.saltLimit", "SA.5e"];
    expect(lines(salt, ids)).toEqual({ "US.marriedNotJoint": "1", "US.saltSeparate": "1", "SA.saltLimit": "20200", "SA.5e": "20200" });
    expect(lines(route(salt, "i"), ids)).toEqual({ "US.marriedNotJoint": "1", "US.saltSeparate": "1", "SA.saltLimit": "20200", "SA.5e": "20200" });
    for (const which of ["ii", "iii"] as const) {
      expect(lines(route(salt, which), ids), which).toEqual({ "US.marriedNotJoint": "0", "US.saltSeparate": "0", "SA.saltLimit": "40400", "SA.5e": "26000" });
    }
    // Abroad, real estate taxes of 26,000 on modified AGI 78,500: half the 40,400 on route (iv), all of it on route (iii).
    const taxes = answering(abroad(), { ...ITEMIZED, itemRealEstateTax: "26000" });
    expect(lines(taxes, ["US.abroad", ...ids])).toEqual({ "US.abroad": "1", "US.marriedNotJoint": "1", "US.saltSeparate": "1", "SA.saltLimit": "20200", "SA.5e": "20200" });
    expect(lines(route(taxes, "iii"), ids)).toEqual({ "US.marriedNotJoint": "0", "US.saltSeparate": "0", "SA.saltLimit": "40400", "SA.5e": "26000" });
  });

  it("takes the separate return's threshold and halves the $10,000 floor too", () => {
    // Wages of 600,000: head of household's limit is 40,400 less 30% of the 95,000 over 505,000, 11,900; the separate
    // return's is 40,400 less 30% of the 347,500 over 252,500, below the floor, so 10,000, halved to 5,000 (IRC
    // 164(b)(7)(B)(iii) with (b)(6); the worksheet's lines 9 and 10).
    const high = C("salt-hoh-nra-spouse");
    for (const box of ["1", "5"]) high.slips[0]!.boxes[box] = "600000";
    expect(lines(high, ["F1040.11a", "SA.saltLimit", "SA.5e"])).toEqual({ "F1040.11a": "600000", "SA.saltLimit": "5000", "SA.5e": "5000" });
    expect(lines(route(high, "iii"), ["SA.saltLimit", "SA.5e"])).toEqual({ "SA.saltLimit": "11900", "SA.5e": "11900" });
  });

  it("limits a capital loss to $1,500 on routes (i) and (iv), and to $3,000 on (ii) and (iii)", () => {
    const loss = C("capital-loss-hoh-nra-spouse");
    expect(lines(loss, ["SD.16", "SD.21", "F1040.7a"])).toEqual({ "SD.16": "-5000", "SD.21": "-1500", "F1040.7a": "-1500" });
    expect(lines(route(loss, "i"), ["SD.21"])).toEqual({ "SD.21": "-1500" });
    for (const which of ["ii", "iii"] as const) expect(lines(route(loss, which), ["SD.21", "F1040.7a"]), which).toEqual({ "SD.21": "-3000", "F1040.7a": "-3000" });
    expect(lines(abroad(), ["US.marriedNotJoint", "SD.16", "SD.21"])).toEqual({ "US.marriedNotJoint": "1", "SD.16": "-4000", "SD.21": "-1500" });
    expect(lines(route(abroad(), "iii"), ["US.marriedNotJoint", "SD.21"])).toEqual({ "US.marriedNotJoint": "0", "SD.21": "-3000" });
  });

  it("refuses mortgage interest on more than $375,000 of debt on route (i), and not on (ii) or (iii)", () => {
    const debt = C("mortgage-debt-hoh-nra-spouse");
    const refusal =
      "Mortgage interest on more than $750,000 of debt ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, is limited with Pub. 936, which this app doesn't work out";
    expect(evaluate(debt).result().people[0]!.unhandled).toContain(refusal);
    expect(lines(debt, ["US.mortgageDebtSeparate", "SA.8a"])).toEqual({ "US.mortgageDebtSeparate": "1", "SA.8a": null });
    for (const which of ["ii", "iii"] as const) {
      expect(evaluate(route(debt, which)).result().people[0]!.unhandled, which).not.toContain(refusal);
      expect(lines(route(debt, which), ["US.mortgageDebtSeparate", "SA.8a"]), which).toEqual({ "US.mortgageDebtSeparate": "0", "SA.8a": "24000" });
    }
  });

  it("phases out mortgage insurance premiums from $50,000 of AGI in $500 steps on route (i), and refuses them over $375,000 of debt", () => {
    // AGI 52,250: 2,250 over, five $500 steps (the last a fraction), 50% off (C3); exactly 50,000, nothing off (C9).
    const premiums = C("mortgage-insurance-hoh-nra-spouse");
    expect(lines(premiums, ["F1040.11a", "SA.8d"])).toEqual({ "F1040.11a": "52250", "SA.8d": "600" });
    for (const which of ["ii", "iii"] as const) expect(lines(route(premiums, which), ["SA.8d"]), which).toEqual({ "SA.8d": "1200" });
    expect(lines(C("mortgage-insurance-hoh-nra-spouse-50000"), ["F1040.11a", "SA.8d"])).toEqual({ "F1040.11a": "50000", "SA.8d": "1200" });
    const refusal =
      "Mortgage insurance premiums on a loan of more than $750,000 ($375,000 married filing separately, or as head of household only through a nonresident-alien spouse), or on a loan not used to buy, build or improve the home, aren't worked out by this app";
    const bigLoan = structuredClone(premiums);
    bigLoan.slips.find((slip) => slip.type === "F1098")!.boxes["2"] = "400000";
    expect(evaluate(bigLoan).result().people[0]!.unhandled).toContain(refusal);
    expect(evaluate(route(bigLoan, "iii")).result().people[0]!.unhandled).not.toContain(refusal);
  });

  it("taxes AMT income over $122,250 at 28% on routes (i) and (iv), and keeps head of household's exemption", () => {
    const amt = C("amt-hoh-nra-spouse");
    const ids = ["F6251.5", "F6251.6", "US.amtBandSeparate", "F6251.18", "F6251.39", "F6251.11"];
    expect(lines(amt, ids)).toEqual({ "F6251.5": "90100", "F6251.6": "139900", "US.amtBandSeparate": "1", "F6251.18": "33927", "F6251.39": "36727", "F6251.11": "15336" });
    expect(lines(route(amt, "i"), ["F6251.18", "F6251.39"])).toEqual({ "F6251.18": "33927", "F6251.39": "36727" });
    expect(lines(route(amt, "iii"), ids)).toEqual({ "F6251.5": "90100", "F6251.6": "139900", "US.amtBandSeparate": "0", "F6251.18": "33774", "F6251.39": "36374", "F6251.11": "15183" });
    // Abroad, 150,000 of private activity bond interest: line 4 54,350 + 24,150 + 150,000 = 228,500, line 6 138,400,
    // 28% less 2,445 = 36,307 on route (iv); on route (iii) the loss of 3,000 leaves line 6 136,900, at 26% 35,594.
    const bonds = answering(abroad(), { hasInterest: true, foreignIncomeBeyond1099: false });
    bonds.slips.push({ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Municipal Fund", boxes: { 8: "150000", 9: "150000" } });
    expect(lines(bonds, ["F6251.4", "F6251.6", "F6251.39"])).toEqual({ "F6251.4": "228500", "F6251.6": "138400", "F6251.39": "36307" });
    expect(lines(route(bonds, "iii"), ["F6251.6", "F6251.39"])).toEqual({ "F6251.6": "136900", "F6251.39": "35594" });
  });

  // Route (iv) with Form 2555: abroad-feie-amt-worksheet's income (130,000 excluded), married to a nonresident alien and
  // head of household through a parent, as C6.
  const abroadExcluding = () => {
    const feie = C("abroad-feie-amt-worksheet");
    const married = abroad();
    feie.family = married.family;
    feie.answers.p1 = { ...married.answers.p1, ...feie.answers.p1 } as EngineInput["answers"][string];
    return feie;
  };

  it("takes the separate return's 26% band on Form 6251 line 7's worksheet with Form 2555 on route (iv), and head of household's on (iii)", () => {
    // The 6251 instructions' Foreign Earned Income Tax Worksheet—Line 7 taxes line 6 plus the excluded income, less the
    // excluded income, at the AMT rates (line 4 and line 5 each "$122,250 or less if married filing separately"). Line 6
    // 237,100: line 3 367,100 x 28% - 2,445 = 100,343, line 5 130,000 x 28% - 2,445 = 33,955, line 6 66,388; head of
    // household's band, 367,100 x 28% - 4,890 = 97,898 less 130,000 x 26% = 33,800, gives 64,098.
    const feie = abroadExcluding();
    const ids = ["US.marriedNotJoint", "F6251.6", "AMTFEIW.3", "US.amtBandSeparate", "AMTFEIW.4", "AMTFEIW.5", "AMTFEIW.6", "F6251.7"];
    expect(lines(feie, ids)).toEqual({ "US.marriedNotJoint": "1", "F6251.6": "237100", "AMTFEIW.3": "367100", "US.amtBandSeparate": "1", "AMTFEIW.4": "100343", "AMTFEIW.5": "33955", "AMTFEIW.6": "66388", "F6251.7": "66388" });
    expect(lines(route(feie, "iii"), ids)).toEqual({ "US.marriedNotJoint": "0", "F6251.6": "237100", "AMTFEIW.3": "367100", "US.amtBandSeparate": "0", "AMTFEIW.4": "97898", "AMTFEIW.5": "33800", "AMTFEIW.6": "64098", "F6251.7": "64098" });
    // Line 6 of 1,000 (interest of 50,000 and private activity bond interest of 41,100, less the 90,100 exemption) is
    // under the band, but line 3, 131,000, is over it: 131,000 x 28% - 2,445 = 34,235 less 33,955 is 280, where head of
    // household's band gives 34,060 - 33,800 = 260.
    feie.slips[0]!.boxes = { 1: "50000", 8: "41100", 9: "41100" };
    expect(lines(feie, ["F6251.6", "AMTFEIW.3", "US.amtBandSeparate", "AMTFEIW.6"])).toEqual({ "F6251.6": "1000", "AMTFEIW.3": "131000", "US.amtBandSeparate": "1", "AMTFEIW.6": "280" });
    expect(lines(route(feie, "iii"), ["US.amtBandSeparate", "AMTFEIW.6"])).toEqual({ "US.amtBandSeparate": "0", "AMTFEIW.6": "260" });
  });

  it("asks whether they lived apart only where an amount can differ", () => {
    // Route (i) with a child at home: real estate taxes of 26,000 make the SALT limit depend on it, 20,200 (the separate
    // return's limit up to 252,500 of modified AGI) and 5,000 don't; at wages of 600,000, where that limit is 5,000, 6,000
    // do. A net capital loss of 5,000 does, one of 1,500 doesn't.
    // The return asks it anyway, for the standard deduction, which a spouse who itemizes on a U.S. return takes away
    // unless they lived apart (US.noStandard, SUG-10891): so each check is of the amount's own line.
    const asked = (input: EngineInput, line: string) => evaluate(input).answersRead("p1", line).some((read) => read.question === "livedApartLastSixMonths");
    const unanswered = (input: EngineInput) => {
      const changed = route(input, "i");
      delete changed.answers.p1!.livedApartLastSixMonths;
      return changed;
    };
    const salt = unanswered(C("salt-hoh-nra-spouse"));
    expect([asked(salt, "SA.5e"), evaluate(salt).line("p1", "SA.saltLimit").status]).toEqual([true, "missing"]);
    const small = answering(salt, { itemRealEstateTax: "5000" });
    expect([asked(small, "SA.5e"), lines(small, ["SA.5e"])]).toEqual([false, { "SA.5e": "5000" }]);
    const atLimit = answering(salt, { itemRealEstateTax: "20200" });
    expect([asked(atLimit, "SA.5e"), lines(atLimit, ["US.saltLimitSeparate", "SA.5e"])]).toEqual([false, { "US.saltLimitSeparate": "20200", "SA.5e": "20200" }]);
    const overLimit = answering(salt, { itemRealEstateTax: "20200.01" });
    expect([asked(overLimit, "SA.5e"), evaluate(overLimit).line("p1", "SA.5e").status]).toEqual([true, "missing"]);
    const highIncome = answering(salt, { itemRealEstateTax: "6000" });
    expect(asked(highIncome, "SA.5e")).toBe(false);
    for (const box of ["1", "5"]) highIncome.slips[0]!.boxes[box] = "600000";
    expect([asked(highIncome, "SA.5e"), lines(highIncome, ["US.saltLimitSeparate"])]).toEqual([true, { "US.saltLimitSeparate": "5000" }]);
    expect(evaluate(highIncome).line("p1", "SA.5e").status).toBe("missing");
    const loss = unanswered(C("capital-loss-hoh-nra-spouse"));
    expect(asked(loss, "SD.21")).toBe(true);
    loss.slips.find((slip) => slip.boxes.CAT === "A")!.boxes["1D"] = "9000";
    loss.slips.find((slip) => slip.boxes.CAT === "D")!.boxes["1D"] = "14500";
    expect([asked(loss, "SD.21"), lines(loss, ["SD.16", "SD.21"])]).toEqual([false, { "SD.16": "-1500", "SD.21": "-1500" }]);
  });

  it("asks it at mortgage debt, mortgage insurance and AMT income just over the separate return's amounts, not at them", () => {
    // Each on route (i) with a child at home and the question unanswered, real estate taxes at 5,000 so the SALT limit
    // can't bind. Tax-exempt interest of 13,000 (Form 1099-INT box 8, not in AGI) is over the earned income credit's
    // investment income limit, so the credit, which asks it of a married head of household with a child, doesn't.
    // The return asks it anyway, for the standard deduction, which a spouse who itemizes on a U.S. return takes away
    // unless they lived apart (US.noStandard, SUG-10891): so each check is of the amount's own line.
    const asked = (input: EngineInput, line: string) => evaluate(input).answersRead("p1", line).some((read) => read.question === "livedApartLastSixMonths");
    const unanswered = (name: string, answers: Record<string, unknown> = {}) => {
      const changed = answering(route(C(name), "i"), answers);
      delete changed.answers.p1!.livedApartLastSixMonths;
      return changed;
    };
    // Mortgage debt of exactly 375,000: the interest is deducted on either route; 375,001 asks, as the interest is refused on route (i).
    const debt = unanswered("mortgage-debt-hoh-nra-spouse", { itemRealEstateTax: "5000" });
    debt.slips.find((slip) => slip.type === "F1098")!.boxes["2"] = "375000";
    expect([asked(debt, "SA.8a"), lines(debt, ["SA.8a"])]).toEqual([false, { "SA.8a": "24000" }]);
    debt.slips.find((slip) => slip.type === "F1098")!.boxes["2"] = "375001";
    expect([asked(debt, "SA.8a"), evaluate(debt).line("p1", "SA.8a").status]).toEqual([true, "missing"]);
    // Mortgage insurance at an AGI of exactly 50,000: all of it on either route; at 50,000.01 it asks.
    const premiums = unanswered("mortgage-insurance-hoh-nra-spouse-50000", { itemRealEstateTax: "5000", hasInterest: true, foreignIncomeBeyond1099: false });
    premiums.slips.push({ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Municipal Fund", boxes: { 8: "13000" } });
    expect([asked(premiums, "SA.8d"), lines(premiums, ["US.eicEligible", "F1040.11a", "SA.8d"])]).toEqual([false, { "US.eicEligible": "0", "F1040.11a": "50000", "SA.8d": "1200" }]);
    premiums.slips[0]!.boxes["1"] = "50000.01";
    expect([asked(premiums, "SA.8d"), evaluate(premiums).line("p1", "SA.8d").status]).toEqual([true, "missing"]);
    // At an AGI of 109,000 head of household's nine $1,000 steps leave 10% of the premiums, the separate return nothing,
    // so it asks; over 109,000 nothing is left either way, so it doesn't.
    premiums.slips[0]!.boxes["1"] = "109000";
    expect([asked(premiums, "SA.8d"), evaluate(premiums).line("p1", "SA.8d").status]).toEqual([true, "missing"]);
    premiums.slips[0]!.boxes["1"] = "109000.01";
    expect([asked(premiums, "SA.8d"), lines(premiums, ["SA.8d"])]).toEqual([false, { "SA.8d": "0" }]);
    // Form 6251 line 6 of exactly 122,250 (C5 with 62,350 of private activity bond interest): 26% on either route,
    // 31,785; a dollar more asks.
    const amt = unanswered("amt-hoh-nra-spouse");
    amt.slips.find((slip) => slip.type === "INT")!.boxes = { 8: "62350", 9: "62350" };
    // Form 6251 starts from taxable income, which reads the question anyway for the standard deduction (US.noStandard,
    // SUG-10891): so at exactly 122,250 each route gives the same, with the spouse not itemizing, and a dollar more doesn't.
    const either = (which: "i" | "iii") => lines(answering(route(amt, which), { spouseItemizes: false }), ["F6251.6", "F6251.39"]);
    expect([either("i"), either("iii")]).toEqual([{ "F6251.6": "122250", "F6251.39": "31785" }, { "F6251.6": "122250", "F6251.39": "31785" }]);
    amt.slips.find((slip) => slip.type === "INT")!.boxes = { 8: "62351", 9: "62351" };
    expect([asked(amt, "F6251.39"), evaluate(amt).line("p1", "F6251.39").status]).toEqual([true, "missing"]);
    expect(either("i")["F6251.39"]).not.toBe(either("iii")["F6251.39"]);
  });

  it("fixes 2025 through the rules it shares: SUG-10254 E1 and E2 a year back", () => {
    // E1: C1 in 2025 (W-2 box 3 at 2025's wage base): limit 20,000 of 40,000; tax 172,000 x 24% - 8,892 = 32,388.
    const e1 = C("salt-hoh-nra-spouse");
    e1.year = 2025;
    Object.assign(e1.slips[0]!.boxes, { 3: "176100", 4: "10918.20" });
    expect(lines(e1, ["SA.saltLimit", "SA.5e", "SA.17", "F1040.12e", "F1040.15", "F1040.16", "F1040.17", "F1040.24", "F1040.34"], rules2025)).toEqual({
      "SA.saltLimit": "20000",
      "SA.5e": "20000",
      "SA.17": "28000",
      "F1040.12e": "28000",
      "F1040.15": "172000",
      "F1040.16": "32388",
      "F1040.17": "0",
      "F1040.24": "31888",
      "F1040.34": "3112",
    });
    // E2: Q2-A in 2025 (the son born in 2006, overtime without code TT): no credit, the overtime kept.
    const e2 = C("education-hoh-nra-spouse-apart-aotc");
    e2.year = 2025;
    e2.family.dependants[0]!.birthDate = "2006-09-09";
    delete e2.slips[0]!.boxes["12TT"];
    expect(lines(e2, ["US.educationAllowed", "F1040.12e", "F1040.13b", "F1040.15", "F1040.16", "S3.3", "F1040.29", "F1040.24", "F1040.34"], rules2025)).toEqual({
      "US.educationAllowed": "0",
      "F1040.12e": "23625",
      "F1040.13b": "3000",
      "F1040.15": "43375",
      "F1040.16": "4865",
      "S3.3": "0",
      "F1040.29": "0",
      "F1040.24": "4365",
      "F1040.34": "635",
    });
  });

  it("says in the living-apart question's help what its answer decides now: no education credit, and the separate return's limits (SUG-10472)", () => {
    // Since #135, a married head of household's education credits test the spouse's residency (US.hohNraSpouse), not
    // living apart, and US.marriedNotJoint, which living apart decides (US.livingApart), gives them the separate
    // return's limits. The help is 2025's, which 2026 keeps. Each rule that reads US.marriedNotJoint, in either year, is
    // one the help names, so a rule that starts reading it changes the help too.
    const named: Record<string, string> = {
      "lines S1A.36a": "seniors",
      "lines S1A.4c": "tips",
      "lines US.ownBusiness": "tips",
      "lines S1A.14c": "overtime",
      "notes OVERTIMECAP": "overtime",
      "lines US.saltSeparate": "state and local taxes",
      "lines SD.21": "capital losses",
      "lines US.noStandard": "standard deduction",
      "lines US.mortgageDebtSeparate": "mortgage debt",
      "lines US.mortgageInsuranceLeft": "from 2026, mortgage insurance",
      "lines US.amtBandSeparate": "the AMT's 26% band",
      // 2026 only (rules/us/2026/amt.yaml): the same band, on Form 6251 line 6 without lines 2c through 3, for Who Must File
      // item 4 (tax check SUG-13847, F1).
      "lines US.amtBandSeparateX": "the AMT's 26% band",
      "lines MN.k12Credit": "Minnesota Form M1",
      "lines MNSCOPE.marriedHoh": "Minnesota Form M1",
      // 2026 only (rules/us/2026/states/ks/): the spouse K.S.A. 79-32,265 reads for Kansas's credits (SUG-12278).
      // 2026 only (rules/us/2026/states/ks/): K.S.A. 79-32,115(g)'s one method for separate returns, which a head of household
      // considered unmarried under IRC 7703(b) isn't bound by (SUG-12482), in KSR.unbound since SUG-12598.
      "lines KSR.unbound": "and whether you may itemize without your spouse.",
      // And whether Kansas's filing requirement could change line 8, either method's tax counting where that one method binds
      // (KSR.stake, SUG-12743).
      "lines KSR.stake": "and whether you may itemize without your spouse.",
      "lines KSR.spouseSsn": "in Kansas, whether your spouse's social security number counts for its credits",
      // 2026 only (rules/us/2026/states/al/): Alabama's property tax cap, §164's for the person (tax check SUG-12663, C).
      "lines AL.saltCap": "state and local taxes",
      // 2026 only (rules/us/2026/states/mt/ and co/): the state income tax addback's line 7, the standard deduction allowable
      // under IRC 63(c), which is 0 for a married individual who itemizes (63(c)(6)(A), SUG-13567).
      "lines MTWB.8": "can also lower how much of the state income tax you itemize is added back on a Montana or Colorado return",
      "lines COSIT.8": "can also lower how much of the state income tax you itemize is added back on a Montana or Colorado return",
      // 2026 only (rules/us/2026/states/mo/): Missouri's line 14 takes Form MO-A, Part 2 when the federal return had to
      // itemize (MO.mustItemize, incident SUG-13587). Living apart reaches it through the filing status and, as head of
      // household, the federal standard deduction (US.noStandard), with nothing of its own through the spouse branch: with
      // the spouse's return here, a head of household lived apart (US.considerUnmarried), so US.marriedNotJoint is US.separate.
      "lines MO.mustItemize": "whether you get a standard deduction when your spouse itemizes on their own return",
    };
    /** Each entry of a rule set, as `<section> <id>`, with a formula that reads US.marriedNotJoint. */
    const readers = (ruleSet: typeof rules) => {
      const found = new Set<string>();
      const walk = (value: unknown, where: string): void => {
        if (value === null || typeof value !== "object") return;
        const ref = value as { kind?: unknown; path?: unknown };
        if (ref.kind === "ref" && Array.isArray(ref.path) && ref.path.slice(-3).join(".") === "line.US.marriedNotJoint") found.add(where);
        for (const [key, each] of value instanceof Map ? [...value.entries()] : Object.entries(value)) {
          const id = (each as { id?: unknown } | null)?.id;
          walk(each, where === "" ? String(key) : where.includes(" ") ? where : `${where} ${typeof id === "string" ? id : String(key)}`);
        }
      };
      walk(ruleSet, "");
      return [...found].sort();
    };
    const only2026 = ["lines US.mortgageInsuranceLeft", "lines US.amtBandSeparateX", "notes OVERTIMECAP", "lines MN.k12Credit", "lines MNSCOPE.marriedHoh", "lines KSR.unbound", "lines KSR.stake", "lines KSR.spouseSsn", "lines AL.saltCap", "lines MTWB.8", "lines COSIT.8", "lines MO.mustItemize"];
    expect(readers(rules2025)).toEqual(Object.keys(named).filter((key) => !only2026.includes(key)).sort());
    expect(readers(rules)).toEqual(Object.keys(named).sort());
    for (const ruleSet of [rules2025, rules]) {
      const help = ruleSet.questions.get("livedApartLastSixMonths")!.help ?? "";
      expect(help).not.toMatch(/education/);
      expect(help).toContain(
        "Filing separately, it can make you considered unmarried, so head of household with a child of yours who lived with you; it also decides the earned income credit and the credit for child care. As head of household, it decides the deductions for seniors, tips and overtime, which a married person takes only on a joint return, whether you get a standard deduction when your spouse itemizes on their own return, and whether married filing separately's limits apply to you: on state and local taxes, capital losses, mortgage debt and, from 2026, mortgage insurance, and on the AMT's 26% band; in New York, whether you may itemize without your spouse; and from 2026, whether Taxi prepares your Minnesota Form M1 and, in Kansas, whether your spouse's social security number counts for its credits and whether you may itemize without your spouse.",
      );
      for (const [reader, words] of Object.entries(named)) expect(help, reader).toContain(words);
    }
  });
});

// PR #58's review, F4 and F5 (SUG-5187), a year on: the ages of SUG-4225's ruling (F4) are reached on the day before
// the birthday, for 65, the EIC's 25 and Form 8863 line 7's 18 and 24, and the expected values follow from it, not from a
// 2026 rule's own source note: someone born on January 1, 1962 is 65 at the end of 2026, on January 1, 2002 25, and on
// January 1, 2008 19 (the draft 2026 Instructions for Form 8615, "Certain January 1 birthdays": "January 1, 2008: 19").
// The deduction for seniors is SUG-4230's $6,000 (seniorAmount, not indexed for 2025 to 2028), reduced only over $75,000
// of modified AGI (seniorPhaseOutStart), and the senior deduction and the EIC rules are unchanged for 2026: each case
// here has less income than that. Each has a January 2 control.
describe("ages reached on the day before the birthday in 2026 (PR #58's review, F4 and F5)", () => {
  const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
  const born = (input: EngineInput, personId: string, birthDate: string): EngineInput => ({
    ...input,
    people: input.people.map((person) => (person.id === personId ? { ...person, birthDate } : person)),
  });
  const answering = (input: EngineInput, personId: string, answers: Record<string, unknown>): EngineInput => ({
    ...input,
    answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } as EngineInput["answers"][string] },
  });

  it("refunds part of the American opportunity credit at 19, born on January 1, 2008, and none of it at 18, born a day later (Form 8863 line 7)", () => {
    // Not a full-time student, earned income under half of their support, a parent alive, not filing jointly: at 18 none
    // of the credit is refundable; at 19, only a full-time student's would not be.
    const student = answering(oneW2({ wages: "25000" }), "p1", {
      paidForEducation: true,
      educationExpenses: "3000",
      educationCredit: "aotc",
      parentAlive: true,
      fullTimeStudentSelf: false,
      earnedUnderHalfSupport: true,
    });
    expect(line(born(student, "p1", "2008-01-01"), "US.aotcNoRefund")).toBe("0");
    expect(line(born(student, "p1", "2008-01-02"), "US.aotcNoRefund")).toBe("1");
  });

  it("gives the deduction for seniors to a head of household, a married one too, and a qualifying surviving spouse born on January 1, 1962, with a valid SSN", () => {
    const cases = [
      ["hoh-two-children", "US.hoh"],
      // Married, considered unmarried as a married person who lived apart (#99): not married filing separately.
      ["hoh-married-lived-apart", "US.marriedHoh"],
      ["qualifying-surviving-spouse", "US.qss"],
    ] as const;
    for (const [name, status] of cases) {
      const input = born(golden("us-2026", name).input, "p1", "1962-01-01");
      expect([line(input, status), line(input, "US.separate")], name).toEqual(["1", "0"]);
      expect([line(input, "S1A.36a"), line(input, "S1A.37")], name).toEqual(["6000", "6000"]);
      // Born on January 2, 1962, 64 at the end of 2026; or without a valid social security number: none.
      const control = born(input, "p1", "1962-01-02");
      expect([line(control, "S1A.36a"), line(control, "S1A.37")], name).toEqual(["0", "0"]);
      const noSSN = answering(input, "p1", { hasValidSSN: false });
      expect([line(noSSN, "S1A.36a"), line(noSSN, "S1A.37")], name).toEqual(["0", "0"]);
    }
  });

  it("counts a spouse filing jointly among the people 25 to 64 for the earned income credit when born on January 1, 2002, and not a day later", () => {
    // Alex is 21, under 25: only Sam's age counts. Born on January 1, 2002, Sam is 25 at the end of 2026.
    const joint = born(oneW2({ wages: "20000", joint: true }), "p1", "2005-05-05");
    expect(line(born(joint, "p2", "2002-01-01"), "US.eicAge")).toBe("1");
    expect(line(born(joint, "p2", "2002-01-02"), "US.eicAge")).toBe("0");
  });
});

// PR #65's review, F15 and F19 (SUG-5187): the hint that the tax withheld on 1099s is counted for you (hints.yaml,
// stateTaxWithheldOn1099, 2025's), shown to the return whose own 1099s and own itemStateTax answer could count it twice.
describe("the warning that the tax withheld on 1099s is counted, in 2026 (PR #65's review, F15 and F19)", () => {
  const ITEMS = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
  const warned = (input: EngineInput) => findHints(rules, input).filter((hint) => hint.id === "stateTaxWithheldOn1099").map((hint) => hint.personId);
  /** Alex and Sam, each with $90,000 of wages, both returns here; `own` gives each a 1099-INT withholding $250 and their answers. */
  const couple = (filingStatus: "joint" | "separate", own: Record<"p1" | "p2", Record<string, string | boolean> | null>): EngineInput => {
    const input = oneW2({ wages: "90000", joint: true });
    input.family = { ...input.family, filingStatus };
    input.slips.push({ id: "w2", person: "p2", type: "W2", issuer: "Bolt", boxes: { 1: "90000", 2: "0", 5: "90000", 6: "1305" } });
    for (const id of ["p1", "p2"] as const) {
      input.answers[id] = { ...input.answers[id], ...ITEMS, ...(own[id] ? { hasInterest: true, ...own[id] } : {}) };
      if (own[id]) input.slips.push({ id: `i-${id}`, person: id, type: "INT", issuer: "Bank", boxes: { 1: "4000", 17: "250" } });
    }
    return input;
  };

  it("on separate returns, both prepared here, warns each spouse from their own 1099s and their own answer", () => {
    // Sam's 1099 and Sam's answer: Sam's return, not Alex's, the person preparing's.
    expect(warned(couple("separate", { p1: null, p2: { itemStateTax: "250" } }))).toEqual(["p2"]);
    // Alex's 1099 with Sam's answer, or Sam's 1099 with Alex's answer: nothing counts twice on either return.
    const crossed = (slip: "p1" | "p2", answer: "p1" | "p2") => {
      const input = couple("separate", { p1: slip === "p1" ? {} : null, p2: slip === "p2" ? {} : null });
      input.answers[answer] = { ...input.answers[answer], itemStateTax: "250" };
      return input;
    };
    expect(warned(crossed("p1", "p2"))).toEqual([]);
    expect(warned(crossed("p2", "p1"))).toEqual([]);
    // Each with both: each return its own warning.
    expect(warned(couple("separate", { p1: { itemStateTax: "250" }, p2: { itemStateTax: "250" } }))).toEqual(["p1", "p2"]);
    // Filed jointly, the same answers give one warning, on the person preparing's return.
    expect(warned(couple("joint", { p1: null, p2: { itemStateTax: "250" } }))).toEqual(["p1"]);
  });

  it("doesn't warn about a state tax answer saved while not itemizing: it isn't counted", () => {
    // Alex answered $1,200 and then stopped itemizing: the answer is kept, but line 5a doesn't count it.
    const single = oneW2({ wages: "120000" });
    single.answers.p1 = { ...single.answers.p1, ...ITEMS, hasInterest: true, itemStateTax: "1200" };
    single.slips.push({ id: "i", person: "p1", type: "INT", issuer: "Bank", boxes: { 1: "4000", 17: "300" } });
    expect(warned(single)).toEqual(["p1"]);
    single.answers.p1 = { ...single.answers.p1, hasItemized: false };
    expect(warned(single)).toEqual([]);
    // On a joint return, the spouse's answer the same way.
    const joint = couple("joint", { p1: null, p2: { itemStateTax: "250" } });
    joint.answers.p2 = { ...joint.answers.p2, hasItemized: false };
    expect(warned(joint)).toEqual([]);
  });
});

// PR #58's review, F2, and PR #65's, F10 and F17 (SUG-5187): words 2026 shares with 2025. F3, the deduction for seniors
// among what filing separately gives up, is 2026's own hint already (the test of fileJointly's words above).
describe("the notes and help the reviews of PRs #58 and #65 asked for, in 2026", () => {
  it("says the under-14 test of a dependant's education expenses is Taxi's shortcut, not a source's (F2)", () => {
    // SUG-4225's figures, §7: dependant.age < 14 is "the app's shortcut, not a source's test".
    for (const year of [rules, rules2025]) expect(year.lines.get("DEP.studentExpenses")!.source).toContain("Taxi's own shortcut, not a test of the credits");
  });

  it("asks for a 1099-B's state tax withheld even when the 1099-B is entered: Taxi doesn't read its box 16 (F10)", () => {
    for (const year of [rules, rules2025]) {
      const help = year.questions.get("itemStateTax")!.help!;
      expect(help).toContain("and on a 1099-B (box 16) even if you entered it: Taxi doesn't read that box");
      expect(help).not.toContain("1099-B (box 16), 1099-OID");
      expect(year.slips.get("B")!.boxes).not.toHaveProperty("16");
    }
  });

  it("gives the tax withheld on a person's 1099s the source of Schedule A line 5a for the boxes it adds up (F17)", () => {
    for (const year of [rules, rules2025]) {
      expect(year.lines.get("US.own1099IncomeTax")!.source).toBe(
        `Schedule A instructions, line 5a: state and local income taxes withheld in ${year.year}. On the 1099s this app reads: Form 1099-INT, box 17; Form 1099-DIV, box 16; Form 1099-NEC, box 5; Form 1099-R, boxes 14 and 17`,
      );
    }
  });
});

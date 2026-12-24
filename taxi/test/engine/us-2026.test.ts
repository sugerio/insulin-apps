import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { Formula } from "../../src/app/shared/engine/formula.ts";
import { compiledRulesFor, isOpen, openYears, rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";
import { notesOf } from "../../src/app/shared/print.ts";

// The 2026 US federal rules (rules/us/2026/, extending 2025) against the figures of SUG-4230 (Figures: US federal
// 2026): each figure that changes, every row of the IRS's draft 2026 Tax Table and EIC Table, what the return says it
// doesn't handle, and 2025's community property screen a year on. The year is compiled, not open: the law's changes
// for 2026 (SUG-4237) and California's and New York's 2026 rules (SUG-4238) come first.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (folder: string, name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden", folder, `${name}.json`), "utf8")) as { input: EngineInput; refused?: Record<string, string[]> };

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

const NO = { hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasItemized: false, hasValidSSN: true };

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
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true },
      })),
    },
    answers: {
      p1: { ...NO, spouseItemizes: false, paidHalfOfHome: true, paidForCare: false },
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
  it("are compiled from 2025's, and not offered: the United States' 2026 isn't open", () => {
    expect(rules.year).toBe(2026);
    expect(storedRuleFiles()).toContain("us-2026");
    expect(isOpen("us", 2026)).toBe(false);
    expect(openYears("us")).toEqual([2025]);
    // Canada's 2026 is open; the United States' 2025 too.
    expect(isOpen("ca", 2026)).toBe(true);
    expect(isOpen("us", 2025)).toBe(true);
  });

  it("carry each 2026 figure of the Figures task (SUG-4230, §1), and 2025's where it doesn't change", () => {
    const changed: Record<string, string> = {
      ...{ standardSingle: "16100", standardSeparate: "16100", standardJoint: "32200", standardHead: "24150", additionalUnmarried: "2050", additionalMarried: "1650", socialSecurityMax: "11439" },
      ...{ hsaSelfOnly: "4400", hsaFamily: "8750", iraLimit: "7500", iraLimitOlder: "8600", iraPhaseOutSingle: "81000", iraPhaseOutJoint: "129000", iraPhaseOutSpouseCovered: "242000" },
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
    };
    const value = (id: string) => rules.params.get(id)!.value.toString();
    expect(Object.fromEntries(Object.keys(changed).map((id) => [id, value(id)]))).toEqual(changed);
    const brackets = (id: string) => (rules.params.get(id)!.value as { upTo: { toString(): string } | null }[]).map((row) => row.upTo?.toString() ?? null);
    expect(brackets("bracketsSingle")).toEqual(["12400", "50400", "105700", "201775", "256225", "640600", null]);
    expect(brackets("bracketsSeparate")).toEqual(["12400", "50400", "105700", "201775", "256225", "384350", null]);
    expect(brackets("bracketsJoint")).toEqual(["24800", "100800", "211400", "403550", "512450", "768700", null]);
    expect(brackets("bracketsHead")).toEqual(["17700", "67450", "105700", "201750", "256200", "640600", null]);
    // Every other figure is 2025's, and 2025's own figures don't move. The 2026 exchange rate isn't out (crossBorder-2026.test.ts).
    // A figure new in 2026 (Washington's deduction, washington.yaml) has no 2025 one to keep.
    const others = [...rules.params.keys()].filter((id) => !(id in changed) && !id.startsWith("brackets") && rules2025.params.has(id));
    expect(others.length).toBeGreaterThan(100);
    for (const id of others) expect(value(id), id).toBe(rules2025.params.get(id)!.value.toString());
    expect([...rules2025.params.keys()].filter((id) => !rules.params.has(id))).toEqual(["irsCadPerUsd"]);
    expect(["qbiThresholdSeparate", "ftcExceptionLimitHead"].map((id) => rules2025.params.get(id)!.value.toString())).toEqual(["197300", "197300"]);
  });

  it("ask with 2026's figures where 2025's questions quote 2025's, each question otherwise 2025's", () => {
    // Inherited word for word, these would name 2025's family HSA limit, which F8889.6 then refuses as a split that
    // doesn't add up to 2026's, and 2025's most excluded foreign earned income.
    const quoted = [
      ["hsaAgreedSplit", "share one limit of $8,550: half each ($4,275)", "share one limit of $8,750: half each ($4,375)"],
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
    input.answers.p1 = { ...input.answers.p1, partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, spouseItemizes: false };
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
    input.answers.p1 = { ...input.answers.p1, hasWages: false, itemStateTax: "300", hasHsa: true, hsaContributions: "4400", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaDistributed: "no", hsaOtherCases: "no" };
    input.slips = input.slips.filter((slip) => slip.type !== "W2");
    expect(line(input, "F1040.11a").value?.toString()).toBe("15600");
    expect(line(input, "US.itemizes").value?.toString()).toBe("1");
    expect(line(input, "F8960.ratio").value?.toString()).toBe("1");
    expect(line(input, "F8960.9b").value?.toString()).toBe("300");
    expect(line(input, "F8960.12").value?.toString()).toBe("19700");
  });
});

describe("community property in 2026", () => {
  // 2026 inherits 2025's screen (SUG-4241, with SUG-7313's figures, which find no change for 2026). Each of the us-2025
  // cp-*.json cases a year on (the year, and each date in it) is refused, or not, as in 2025, saying so with the year
  // moved on: a move earlier in the year, a spouse's state among the nine (California, in Taxi, and Texas, not),
  // divorced in the year, legally separated, and a registered domestic partner, single or entered as a spouse.
  const yearOn = (text: string) => text.replace(/\b20(2[0-9])\b/g, (year) => String(Number(year) + 1));
  const cases = readdirSync(resolve(import.meta.dirname, "../golden/us-2025")).filter((file) => file.startsWith("cp-"));

  it("has every branch's case", () => {
    expect(cases.length).toBeGreaterThanOrEqual(18);
    for (const branch of ["move-texas-to-florida", "spouse-california-oregon", "texas-joint", "divorced-2025", "legally-separated", "registered-partner-california", "registered-partners-as-spouses"]) {
      expect(cases.some((file) => file.includes(branch)), branch).toBe(true);
    }
  });

  for (const file of cases) {
    it(`${file.replace(".json", "")}: the same answer a year on`, () => {
      const { input, refused } = golden("us-2025", file.replace(".json", ""));
      const later = JSON.parse(JSON.stringify(input).replace(/"(20\d\d)-(\d\d-\d\d)"/g, (_, year: string, day: string) => `"${Number(year) + 1}-${day}"`)) as EngineInput;
      later.year = 2026;
      const before = new Evaluation(rules2025, input).result();
      const after = new Evaluation(rules, later).result();
      for (const person of after.people) {
        expect(person.missing, person.personId).toEqual([]);
        expect(person.unhandled, person.personId).toEqual((refused?.[person.personId] ?? []).map(yearOn));
        const asked = before.people.find((each) => each.personId === person.personId)!.questions;
        expect(asked.length, person.personId).toBeGreaterThan(0);
        expect(person.questions, person.personId).toEqual(asked);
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

import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { Formula } from "../../src/app/shared/engine/formula.ts";
import { compiledRulesFor, isOpen, openYears, rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";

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

// 2026 extends rules/us/2025/ (care.yaml, education.yaml, adjustments.yaml), so these questions are 2025's with the
// years a year on: each help says what the care credit, the education credits, the student loan interest deduction and
// the HSA deduction leave out or count, so that an amount entered as the help says is one the law allows (incident
// SUG-8967, Fix B: 2026 Instructions for Form 2441 p. 2 and Pub. 503 (2025) p. 5; draft 2026 Instructions for Form 8863
// pp. 1, 4 and 6; IRC 221(e)(1), Pub. 970 (2025) p. 33 and the draft 2026 Instructions for Form 1040, line 21; 2026
// Instructions for Form 8889, line 2).
describe("the 2026 care, education, student loan interest and HSA questions", () => {
  const help = (ruleSet: typeof rules, id: string) => ruleSet.questions.get(id)!.help ?? "";
  const yearOn = (text: string) => text.replace(/\b20\d\d\b/g, (year) => String(Number(year) + 1));
  const QUESTIONS = ["paidForCare", "careExpenses", "educationExpenses", "studentExpenses", "hasStudentLoan", "studentLoanInterest", "hasHsa", "hsaContributions"];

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
    expect(own).toContain("and less refunds of these expenses you got in 2026, or after it but before you file");
    expect(own).toContain(
      "Books, supplies and equipment your courses need count for the American opportunity credit wherever you bought them, but for the lifetime learning credit only if you had to pay them to the school to enroll or attend",
    );
    expect(own).toContain(
      "Either credit needs a Form 1098-T from the school for 2026, unless the school doesn't have to send one, or didn't send it though you asked for it after its deadline and before you file, and helped it get what it needed: then keep proof of your enrollment and of what you paid",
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
    expect(theirs).not.toContain("course materials the school requires");
    // The expenses are asked before the credit is chosen, so both rules are said there, and the choice comes after.
    const about = [...rules.questions.values()].filter((question) => question.module === "about").map((question) => question.id);
    expect(about).toEqual(expect.arrayContaining(["educationExpenses", "educationCredit", "studentExpenses", "studentCredit"]));
    expect(about.indexOf("educationExpenses")).toBeLessThan(about.indexOf("educationCredit"));
    expect(about.indexOf("studentExpenses")).toBeLessThan(about.indexOf("studentCredit"));
  });

  it("leave out student loan interest an employer paid through an educational assistance program, or paid with a 529 plan's tax-free earnings", () => {
    expect(help(rules, "hasStudentLoan")).toContain(
      "Not interest your employer paid through an educational assistance program, or interest paid with tax-free earnings of a qualified tuition program (a 529 plan): neither is deducted",
    );
  });

  it("ask for HSA contributions made by you, or by someone else for you, but not by your employer", () => {
    expect(rules.questions.get("hsaContributions")!.ask).toBe("HSA contributions for 2026 made by you, or by someone else for you, but not by your employer");
    expect(help(rules, "hsaContributions")).toContain("Such as money a parent or a relative put in your HSA for you.");
    expect(help(rules, "hsaContributions")).toContain(
      "Not your employer's, or your pre-tax contributions through your employer's payroll (a cafeteria plan): those are in box 12 of your W-2, code W",
    );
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

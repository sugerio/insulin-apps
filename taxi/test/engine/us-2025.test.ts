import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { combinedOutcome, decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput as readGolden } from "../support/golden.ts";

// The 2025 US federal rules against the IRS's own numbers: every row of the 2025 Tax Table, and what the return says
// it doesn't handle instead of giving a wrong amount.

const rules = rulesFor("us", 2025)!;
const table = JSON.parse(readFileSync(resolve(import.meta.dirname, "us-2025-tax-table.json"), "utf8")) as { rows: number[][] };
/** A golden case's input (test/golden/us-2025/), to change one fact of it. */
const goldenInput = (name: string) => readGolden(`us-2025/${name}`);

/** One adult with one W-2; `taxable` is reached through wages less the $15,750 standard deduction. */
function oneW2(options: {
  taxable?: string;
  wages?: string;
  married?: boolean;
  joint?: boolean;
  /** Head of household: one child of 10 lives with you. */
  hoh?: boolean;
  birthDate?: string;
  answers?: Record<string, string | boolean>;
  spouseAnswers?: Record<string, string | boolean>;
  interest?: string;
  dependants?: number;
  resident?: boolean;
  spouseResident?: boolean;
  maritalStatus?: string;
  /** Dependent care benefits in box 10 of the W-2. */
  box10?: string;
  /** Social security tips in box 7 of the W-2. */
  box7?: string;
}): EngineInput {
  const married = options.married || options.joint;
  const wages = options.wages ?? (Number(options.taxable ?? "0") + (options.joint ? 31500 : options.hoh ? 23625 : 15750)).toFixed(2);
  return {
    country: "us",
    year: 2025,
    people: [
      { id: "p1", name: "Alex", role: "self", birthDate: options.birthDate ?? "1990-05-05", province: "FL", residentAllYear: options.resident ?? true },
      // Filing jointly, the spouse is on the return too, here with no income of their own.
      ...(options.joint ? [{ id: "p2", name: "Sam", role: "spouse" as const, birthDate: "1991-06-06", province: "FL", residentAllYear: options.spouseResident ?? true }] : []),
    ],
    family: {
      maritalStatus: options.maritalStatus === undefined ? (married ? "married" : "single") : options.maritalStatus,
      ...(married ? { filingStatus: options.joint ? "joint" : "separate" } : {}),
      // Children of 10 who lived with you all year, each with a social security number.
      dependants: Array.from({ length: options.dependants ?? (options.hoh ? 1 : 0) }, (_, index) => ({
        id: `d${index}`,
        name: `Kid ${index + 1}`,
        birthDate: "2015-01-01",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
      })),
    },
    answers: {
      p1: { hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, qualifiedOpportunityFund: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, spouseItemizes: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, paidHalfOfHome: true, paidForCare: false, qualifyingChildOfOther: "no", priorYearCare: false, priorDisallowedEic: false, priorDisallowedCtc: false, ...options.answers },
      ...(options.joint ? { p2: { hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, qualifiedOpportunityFund: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, priorDisallowedEic: false, priorDisallowedCtc: false, ...options.spouseAnswers } } : {}),
    },
    slips: [
      {
        id: "w",
        person: "p1",
        type: "W2",
        issuer: "Acme",
        boxes: { 1: wages, 2: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), ...(options.box10 ? { 10: options.box10 } : {}), ...(options.box7 ? { 7: options.box7 } : {}) },
      },
      ...(options.interest ? [{ id: "i", person: "p1", type: "INT", issuer: "Bank", boxes: { 1: options.interest } }] : []),
    ],
  };
}

describe("the 2025 US rules", () => {
  it("give the Tax Table's tax for every row, at both ends, single, jointly, separately and head of household", () => {
    const wrong: string[] = [];
    for (const [from, to, single, joint, separate, head] of table.rows as [number, number, number, number, number, number][]) {
      for (const taxable of [String(from), (to - 0.01).toFixed(2)]) {
        const statuses = [
          ["single", {}, single],
          ["jointly", { joint: true }, joint],
          ["separately", { married: true }, separate],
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

  it("use the Tax Computation Worksheet from $100,000, to the cent", () => {
    const tax = (taxable: string, married = false) => new Evaluation(rules, oneW2({ taxable, married })).line("p1", "F1040.16").value?.toString();
    // Section A: 22% less $5,086.00 at $100,000; 35% less $30,452.75 over $250,525; 37% less $42,979.75 over $626,350.
    expect(tax("100000")).toBe("16914");
    expect(tax("300000.55")).toBe("74547.44");
    expect(tax("700000")).toBe("216020.25");
    // Section C: married filing separately reaches 37% (less $37,968.75) over $375,800.
    expect(tax("400000", true)).toBe("110031.25");
    // Section B: married filing jointly, 22% less $10,172.00 at $100,000 and 37% less $75,937.50 over $751,600.
    const joint = (taxable: string) => new Evaluation(rules, oneW2({ taxable, joint: true })).line("p1", "F1040.16").value?.toString();
    expect(joint("100000")).toBe("11828");
    expect(joint("800000")).toBe("220062.5");
    // Section D: head of household, 22% less $6,825.00 at $100,000 and 37% less $44,718.00 over $626,350.
    const head = (taxable: string) => new Evaluation(rules, oneW2({ taxable, hoh: true })).line("p1", "F1040.16").value?.toString();
    expect(head("100000")).toBe("15175");
    expect(head("700000")).toBe("214282");
  });

  it("refuse to evaluate a US input with Canada's rules", () => {
    expect(() => new Evaluation(rulesFor("ca", 2025)!, oneW2({ taxable: "1000" }))).toThrow(/the rules are for ca/);
  });

  it("say what they don't handle instead of giving a total tax", () => {
    const notHandled = (input: EngineInput) => {
      const result = new Evaluation(rules, input).result().people[0]!;
      return { total: result.lines.find((line) => line.id === "F1040.24")?.value ?? null, unhandled: result.unhandled };
    };
    const cases: [string, EngineInput, RegExp][] = [
      ["a dual-status alien", oneW2({ taxable: "30000", resident: false }), /Form 1040-NR/],
      ["a spouse who died in 2025", oneW2({ taxable: "30000", maritalStatus: "widowed", answers: { spouseDiedIn2025: true } }), /file jointly for 2025/],
      ["a child's interest over $2,700", oneW2({ wages: "1000", birthDate: "2010-01-01", interest: "3000", answers: { canBeClaimed: true } }), /Form 8615/],
      ["other income", oneW2({ taxable: "30000", answers: { hasOtherIncome: true } }), /Other income .* isn't worked out by this app yet, so this return can't be printed until it is/],
    ];
    for (const [what, input, message] of cases) {
      const { total, unhandled } = notHandled(input);
      expect(total, what).toBeNull();
      expect(unhandled.join(" "), what).toMatch(message);
    }
    // Widowed before 2025, the earned income credit's age and income limits, and a claimed dependent's small interest: handled.
    expect(notHandled(oneW2({ taxable: "30000", maritalStatus: "widowed", answers: { spouseDiedIn2025: false, spouseDiedIn2023Or2024: false } })).total).not.toBeNull();
    expect(notHandled(oneW2({ wages: "15000", birthDate: "2002-01-01" })).total).not.toBeNull();
    // The earned income credit and Part II-B of Schedule 8812 are worked out.
    expect(notHandled(oneW2({ wages: "15000" })).total).not.toBeNull();
    expect(notHandled(oneW2({ wages: "30000", dependants: 3 })).total).not.toBeNull();
    expect(notHandled(oneW2({ wages: "25000" })).total).not.toBeNull();
    expect(notHandled(oneW2({ wages: "1000", birthDate: "2010-01-01", interest: "2700", answers: { canBeClaimed: true } })).total).not.toBeNull();
  });

  describe("Form 2441, child and dependent care", () => {
    const care = { paidForCare: true, householdEmployer: false, priorYearCare: false };
    /** A head of household with children of 10 (each with `expenses` of care), or a couple filing jointly. */
    const withCare = (options: Parameters<typeof oneW2>[0] & { expenses?: string }) => {
      const input = oneW2({ hoh: !options.joint, ...options, answers: { ...care, ...(options.joint ? { spouseNeedsCare: false, careStudentMonths: "0", careDisabledMonths: "0" } : {}), ...options.answers } });
      for (const dependant of input.family.dependants) dependant.answers = { ...dependant.answers, careExpenses: options.expenses ?? "3000" };
      if (options.joint) input.answers.p2 = { ...input.answers.p2, careStudentMonths: "0", careDisabledMonths: "0" };
      return input;
    };
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null;

    it("take the rate of line 8 for AGI at both ends of every band", () => {
      // Form 2441, line 8: AGI "over" the first amount "but not over" the second.
      const bands: [number, number, string][] = [[0, 15000, "0.35"]];
      for (let from = 15000, rate = 34; from < 43000; from += 2000, rate -= 1) bands.push([from, from + 2000, `0.${rate}`]);
      const wrong: string[] = [];
      for (const [over, notOver, rate] of bands) {
        for (const agi of [over === 0 ? "1" : (over + 0.01).toFixed(2), String(notOver)]) {
          const got = line(withCare({ wages: agi }), "F2441.8");
          if (Number(got) !== Number(rate)) wrong.push(`${agi}: ${got}, the form says ${rate}`);
        }
      }
      for (const agi of ["43000.01", "250000"]) if (Number(line(withCare({ wages: agi }), "F2441.8")) !== 0.2) wrong.push(`${agi}: not .20`);
      expect(bands).toHaveLength(15);
      expect(wrong).toEqual([]);
    });

    it("take the credit before the child tax credit, so the rest of that can be refunded", () => {
      const without = withCare({ wages: "40000", answers: { paidForCare: false } });
      const withIt = withCare({ wages: "40000", expenses: "4000" });
      expect(line(withIt, "S3.2")).toBe("660");
      expect(Number(line(withIt, "F1040.19"))).toBe(Number(line(without, "F1040.19")) - 660);
      expect(Number(line(withIt, "F1040.28"))).toBe(Number(line(without, "F1040.28")) + 660);
    });

    it("tax the dependent care benefits that care expenses don't use, as wages on line 1e", () => {
      const input = withCare({ wages: "40000", box10: "5000", expenses: "3000", answers: { careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", careBenefitsOverPlanOrInWages: false } });
      expect(line(input, "F1040.1e")).toBe("2000");
      expect(line(input, "F1040.1z")).toBe("42000");
      expect(line(input, "S3.2")).toBe("0");
    });

    it("ask the person with box 10 whether some or all of it is over the plan's exclusion or in box 1, refuse a Yes, and ask again after an old answer (2025's own line 12; SUG-13371, SUG-14027)", () => {
      const benefits = (answer?: boolean) =>
        withCare({ wages: "40000", box10: "5000", expenses: "3000", answers: { careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", ...(answer === undefined ? {} : { careBenefitsOverPlanOrInWages: answer }) } });
      const unanswered = new Evaluation(rules, benefits()).result().people[0]!;
      expect(unanswered.missing.map((item) => item.question)).toEqual(["careBenefitsOverPlanOrInWages"]);
      const refused = new Evaluation(rules, benefits(true));
      expect(refused.result().people[0]!.unhandled).toEqual([
        "Some or all of your dependent care benefits in box 10 are over your plan's exclusion or already in your wages in box 1: Form 2441 then leaves them out of line 12, or enters no more than your plan's maximum on line 21, which this app doesn't work out yet",
      ]);
      expect(refused.line("p1", "F2441.12").value).toBeNull();
      expect(line(benefits(false), "F2441.12")).toBe("5000");
      // The ask and help, 2025's figures.
      const question = rules.questions.get("careBenefitsOverPlanOrInWages")!;
      expect(question.ask).toBe(
        "Some or all of the dependent care benefits in box 10 of your 2025 W-2s are over what your employer's plan lets you exclude, or your employer included some or all of them in your wages in box 1",
      );
      expect(question.help).toContain("lower than the law's limit of $5,000 ($2,500 if married filing separately, unless you're treated as unmarried for it).");
      // An answer saved to the question before it was reworded (careBenefitsOverPlan) is read by nothing: it is asked again.
      const old = withCare({ wages: "40000", box10: "5000", expenses: "3000", answers: { careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", careBenefitsOverPlan: false } });
      const again = new Evaluation(rules, old).result().people[0]!;
      expect([again.missing.map((item) => item.question), again.unhandled]).toEqual([["careBenefitsOverPlanOrInWages"], []]);
      // Without box 10 it isn't asked.
      expect(new Evaluation(rules, withCare({ wages: "40000" })).result().people[0]!.questions).not.toContain("careBenefitsOverPlanOrInWages");
      // Filing jointly with box 10 on the spouse's W-2 only: the spouse is asked, and their Yes is refused on the joint
      // return in words about them.
      const joint = withCare({ wages: "50000", joint: true, dependants: 1, answers: { careBenefitsCarriedOver: "0", careBenefitsForfeited: "0" } });
      joint.slips.push({ id: "s", person: "p2", type: "W2", issuer: "Initech", boxes: { 1: "20000", 2: "0", 5: "20000", 6: "290", 10: "3000" } });
      joint.answers.p2 = { ...joint.answers.p2, careBenefitsOverPlanOrInWages: true };
      const spouse = new Evaluation(rules, joint).result();
      expect(spouse.people[0]!.questions).not.toContain("careBenefitsOverPlanOrInWages");
      expect(spouse.people[1]!.questions).toContain("careBenefitsOverPlanOrInWages");
      expect(spouse.people[0]!.unhandled).toEqual([
        "Some or all of your spouse's dependent care benefits in box 10 are over their plan's exclusion or already in their wages in box 1: Form 2441 then leaves them out of line 12, or enters no more than their plan's maximum on line 21, which this app doesn't work out yet",
      ]);
    });

    it("give the credit filing separately only to someone treated as unmarried, and exclude $2,500 of benefits", () => {
      const separate = (livedApart: boolean) => {
        const input = withCare({ wages: "30000", married: true, box10: "5000", expenses: "4000", answers: { livedApartLastSixMonths: livedApart, careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", careBenefitsOverPlanOrInWages: false } });
        input.people.push({ id: "p2", name: "Sam", role: "spouse", birthDate: "1991-06-06", province: "FL", residentAllYear: true });
        input.answers.p2 = { hasTipsOrOvertime: false, spouseItemizes: false, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false };
        input.slips.push({ id: "s", person: "p2", type: "W2", issuer: "Initech", boxes: { 1: "20000", 2: "0", 5: "20000", 6: "290" } });
        return input;
      };
      expect(line(separate(true), "F2441.21")).toBe("5000");
      expect(line(separate(true), "F2441.19")).toBe("30000");
      // Living together: the spouse's earned income on line 19, $2,500 excluded, $2,500 taxed, no credit.
      expect(line(separate(false), "F2441.19")).toBe("20000");
      expect(line(separate(false), "F2441.25")).toBe("2500");
      expect(line(separate(false), "F1040.1e")).toBe("2500");
      expect(line(separate(false), "S3.2")).toBe("0");
    });

    it("ask for the spouse's earned income filing separately when the spouse's return isn't prepared here", () => {
      // Line 19 is the spouse's earned income: without their return in the year, it is asked.
      const input = withCare({ wages: "30000", married: true, box10: "5000", expenses: "4000", answers: { spouseNonresidentAlien: false, livedApartLastSixMonths: false, careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", careSpouseEarned: "1500", careBenefitsOverPlanOrInWages: false } });
      expect([line(input, "F2441.19"), line(input, "F2441.25"), line(input, "F1040.1e")]).toEqual(["1500", "1500", "3500"]);
    });

    it("count a spouse with no wages who was a student as earning $250 a month, or $500 with two people in care", () => {
      const student = (children: number) => {
        const input = withCare({ wages: "60000", joint: true, dependants: children });
        input.answers.p2 = { ...input.answers.p2, careStudentMonths: "9" };
        return line(input, "F2441.5");
      };
      expect(student(1)).toBe("2250");
      expect(student(2)).toBe("4500");
    });

    it("ask about care only when someone lived with you, and about each person only what decides", () => {
      const asked = (input: EngineInput) => new Evaluation(rules, input).result();
      expect(asked(oneW2({ taxable: "30000" })).people[0]!.questions).not.toContain("paidForCare");
      expect(asked(oneW2({ taxable: "30000", box10: "1000" })).people[0]!.questions).toContain("paidForCare");
      expect(asked(oneW2({ taxable: "30000", hoh: true })).people[0]!.questions).toContain("paidForCare");
      // Not paid for care: nothing more is asked.
      const none = asked(oneW2({ taxable: "30000", hoh: true }));
      expect(none.people[0]!.questions).not.toContain("householdEmployer");
      expect(none.dependants[0]!.questions).not.toContain("careExpenses");
      // Paid: the care for a child of 10, and whether a 30-year-old who lives with you can care for themselves.
      const input = withCare({ wages: "50000" });
      expect(asked(input).people[0]!.questions).toEqual(expect.arrayContaining(["householdEmployer", "priorYearCare"]));
      input.family.dependants.push({
        id: "d9",
        name: "Ana",
        birthDate: "1995-01-01",
        answers: { relationship: "sibling", monthsWithYou: "12", paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, grossIncome: "9000", supportedByYou: true, disabled: false },
      });
      const paid = asked(input);
      // The 2024 benefits used in 2025's grace period are asked once you paid for care, with or without box 10 (Form
      // 2441, line 13), and whether a child of 10 can care for themselves too (a child who can't qualifies at any age):
      // both have the usual answer, none and no.
      expect(paid.people[0]!.questions).toContain("careBenefitsCarriedOver");
      expect(paid.people[0]!.estimates.map((item) => item.question)).toContain("careBenefitsCarriedOver");
      expect(paid.dependants[0]!.questions).toEqual(expect.arrayContaining(["careExpenses", "cantCareForSelf"]));
      expect(paid.dependants[0]!.estimates.map((item) => item.question)).toEqual(["cantCareForSelf"]);
      expect(paid.dependants[1]!.estimates.map((item) => item.question)).toEqual(["cantCareForSelf"]);
      // With no benefits, what an account paid isn't asked.
      expect(paid.dependants[0]!.questions).not.toContain("careAccountPaid");
      // Filing jointly, each spouse's months as a student and unable to care for themselves; never the question the two
      // replace (incident SUG-8918, C4), whose answer from before is left unread.
      const joint = asked(withCare({ wages: "50000", joint: true, dependants: 1 }));
      expect(joint.people[1]!.questions).toEqual(expect.arrayContaining(["careStudentMonths", "careDisabledMonths"]));
      expect(joint.people[1]!.questions).not.toContain("studentOrDisabledMonths");
    });

    it("say what they don't handle instead of giving a total tax", () => {
      const total = (input: EngineInput) => {
        const result = new Evaluation(rules, input).result().people[0]!;
        return { total: result.lines.find((each) => each.id === "F1040.24")?.value ?? null, unhandled: result.unhandled.join(" ") };
      };
      const studentWithWages = withCare({ wages: "60000", joint: true, dependants: 1 });
      studentWithWages.answers.p1 = { ...studentWithWages.answers.p1, careStudentMonths: "6" };
      const bothStudents = withCare({ wages: "0", joint: true, dependants: 1 });
      bothStudents.answers.p1 = { ...bothStudents.answers.p1, careStudentMonths: "6" };
      bothStudents.answers.p2 = { ...bothStudents.answers.p2, careStudentMonths: "6" };
      bothStudents.slips = [];
      const cases: [string, EngineInput, RegExp][] = [
        ["a household employee", withCare({ wages: "50000", answers: { householdEmployer: true } }), /Schedule H/],
        ["2024 care paid in 2025", withCare({ wages: "50000", answers: { priorYearCare: true } }), /line 9b/],
        ["benefits over $5,000", oneW2({ taxable: "30000", box10: "6000" }), /over \$5,000 in box 10/],
        ["care for a spouse", withCare({ wages: "50000", joint: true, dependants: 1, answers: { spouseNeedsCare: true } }), /Care for your spouse/],
        ["a student with wages", studentWithWages, /month by month/],
        ["both spouses students", bothStudents, /only one of you/],
      ];
      for (const [what, input, message] of cases) {
        const { total: value, unhandled } = total(input);
        expect(value, what).toBeNull();
        expect(unhandled, what).toMatch(message);
      }
    });
  });

  it("ask nothing about a spouse before the marital status is known", () => {
    const questions = new Evaluation(rules, oneW2({ taxable: "30000", maritalStatus: null as unknown as string })).result().people[0]!.questions;
    expect(questions).not.toContain("spouseItemizes");
    expect(questions).not.toContain("spouseDiedIn2025");
    // Known, a separate return asks whether the spouse itemizes, and a widow whether the spouse died in 2025.
    expect(new Evaluation(rules, oneW2({ taxable: "30000", married: true })).result().people[0]!.questions).toContain("spouseItemizes");
    expect(new Evaluation(rules, oneW2({ taxable: "30000", maritalStatus: "widowed" })).result().people[0]!.questions).toContain("spouseDiedIn2025");
  });

  it("put a joint return on the person preparing's: the spouse has no result of their own, and their questions are asked", () => {
    const result = new Evaluation(rules, oneW2({ taxable: "30000", joint: true })).result();
    const [alex, sam] = result.people;
    expect(alex!.lines.map((line) => line.id)).toContain("F1040.24");
    expect(sam!.lines).toEqual([]);
    expect(sam!.questions).toEqual(expect.arrayContaining(["isBlind", "canBeClaimed", "hasTipsOrOvertime"]));
    // Separately, each spouse has a return of their own.
    const separate = new Evaluation(rules, { ...oneW2({ taxable: "30000", joint: true }), family: { maritalStatus: "married", filingStatus: "separate", dependants: [] } }).result();
    expect(separate.people[1]!.lines.map((line) => line.id)).toContain("F1040.24");
  });

  it("say a spouse who wasn't a resident all year can't be on a joint return here", () => {
    const result = new Evaluation(rules, oneW2({ taxable: "30000", joint: true, spouseResident: false })).result().people[0]!;
    expect(result.lines.find((line) => line.id === "F1040.24")?.value).toBeNull();
    expect(result.unhandled.join(" ")).toMatch(/Your spouse wasn't a U.S. citizen or resident alien all year/);
  });

  it("wait for a married couple's filing status before working out the return", () => {
    const input = oneW2({ taxable: "30000", joint: true });
    const undecided = new Evaluation(rules, { ...input, family: { maritalStatus: "married", dependants: [] } }).result().people[0]!;
    expect(undecided.lines.find((line) => line.id === "F1040.15")?.value).toBeNull();
    expect(undecided.questions).not.toContain("spouseItemizes");
  });

  it("ask about each dependant only what decides whether they qualify", () => {
    const withChild = (birthDate: string, answers: Record<string, string | boolean>) => {
      const input = oneW2({ taxable: "40000", hoh: true });
      input.family.dependants[0] = { ...input.family.dependants[0]!, birthDate, answers };
      return new Evaluation(rules, input).result().dependants[0]!;
    };
    const base = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
    // A child of 10: no question about school or disability.
    const young = withChild("2015-01-01", base);
    expect(young.questions).toEqual(expect.arrayContaining(["relationship", "monthsWithYou", "hasSSN"]));
    expect(young.questions).not.toContain("fullTimeStudent");
    expect(young.questions).not.toContain("disabled");
    expect(young.missing).toEqual([]);
    // At 20, being a full-time student decides; until it is answered, it is missing.
    const student = withChild("2005-01-01", base);
    expect(student.missing.map((item) => item.question)).toEqual(["fullTimeStudent"]);
    // A parent: their income and who supported them decide.
    const parent = withChild("1950-01-01", { relationship: "parent", monthsWithYou: "0", paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true });
    // Not related as a child can be, so the age test (and disability) is never asked.
    expect(parent.missing.map((item) => item.question).sort()).toEqual(["grossIncome", "supportedByYou"]);
  });

  it("name each dependant in the explanation of a credit", () => {
    const evaluation = new Evaluation(rules, oneW2({ taxable: "40000", dependants: 2, answers: { paidHalfOfHome: true } }));
    expect(evaluation.line("p1", "S8812.4").value?.toString()).toBe("2");
    const why = evaluation.explain("p1", "line.S8812.4");
    const names = JSON.stringify(why);
    expect(names).toContain("Kid 1: A qualifying child for the child tax credit");
    expect(names).toContain("Kid 2: A qualifying child for the child tax credit");
  });

  it("tell you to count a child born in 2025 from their birth, and someone who died in 2025 over the part of the year they were alive", () => {
    const help = rules.questions.get("monthsWithYou")!.help!;
    expect(help).toMatch(/born in 2025, count the months since their birth/);
    // Someone who died, a grandparent too: 12 only when your home was theirs all of that time (a qualifying surviving
    // spouse's child, someone not related to you need it all), 7 when more than half of it (a qualifying child, head of
    // household), which DEP.withYouAllYear doesn't read as all year.
    expect(help).toContain(
      "For someone who died in 2025 (a child born in 2025 too), only the part of 2025 they were alive counts: enter 12 if your home was theirs all of that time, 7 if it was theirs more than half of that time but not all of it, and otherwise the months they lived with you, or 0 for a child born in 2025.",
    );
    expect(help).not.toMatch(/enter 12 if your home was theirs for more than half/);
    // Every other help that states how long someone lived with you applies the same rule.
    for (const [id, words] of [
      ["parentKind", "For someone who died in 2025, these halves are of the part of 2025 they were alive"],
      ["livedWithOther", "someone born or who died in 2025 did if that person's home was theirs more than half of the time they were alive"],
      ["paidHalfOfHome", "through someone who lived with you more than half the year, or more than half of the part of it they were alive"],
      ["spouseDiedIn2023Or2024", "A child born or who died in 2025 lived with you all year if your home was theirs all of the time they were alive."],
    ] as const) {
      expect(rules.questions.get(id)!.help, id).toContain(words);
    }
  });

  describe("a child born in 2025", () => {
    /** Head of household with one child born on `birthDate`, who lived with you `months` months of 2025. */
    const newborn = (birthDate: string, months: string) => {
      const input = oneW2({ wages: "40000", hoh: true });
      // Not adopted or placed with you: the exception for a placement (SUG-8925 §B6.2) is asked of a child with you 6
      // months or less, a newborn too.
      input.family.dependants[0] = { ...input.family.dependants[0]!, birthDate, answers: { ...input.family.dependants[0]!.answers, monthsWithYou: months, placedInYear: "no" } };
      return new Evaluation(rules, input);
    };

    it("lived with you all year when your home was theirs for more than half of the months since their birth", () => {
      // Born on November 1: November and December, both with you.
      const november = newborn("2025-11-01", "2");
      expect(november.line("p1", "US.hoh").value?.toString()).toBe("1");
      expect(november.line("p1", "F1040.12e").value?.toString()).toBe("23625");
      expect(Number(november.line("p1", "F1040.19").value) + Number(november.line("p1", "F1040.28").value)).toBeGreaterThan(0);
      expect(Number(november.line("p1", "F1040.27a").value)).toBeGreaterThan(649);
      // Born on December 31, home from the hospital that month: the birth month counts.
      expect(newborn("2025-12-31", "1").line("p1", "US.hoh").value?.toString()).toBe("1");
      // The answer the help used to ask for still counts.
      expect(newborn("2025-11-01", "12").line("p1", "US.hoh").value?.toString()).toBe("1");
    });

    it("didn't when your home was theirs for half of that time or less, and an older child still needs 7 months", () => {
      // Born on September 1, four months alive, two with you: not more than half.
      expect(newborn("2025-09-01", "2").line("d0", "DEP.qualifyingChild").value?.toString()).toBe("0");
      expect(newborn("2025-12-01", "0").line("d0", "DEP.qualifyingChild").value?.toString()).toBe("0");
      expect(newborn("2024-11-01", "2").line("d0", "DEP.qualifyingChild").value?.toString()).toBe("0");
      expect(newborn("2025-09-01", "3").line("d0", "DEP.qualifyingChild").value?.toString()).toBe("1");
    });

    it("lets a widow or widower file as a qualifying surviving spouse only when the child lived with them every month since birth", () => {
      const qss = (birthDate: string, months: string) => {
        const input = oneW2({ wages: "40000", hoh: true, maritalStatus: "widowed", answers: { spouseDiedIn2025: false, spouseDiedIn2023Or2024: true } });
        // Not adopted or placed with you in 2025, which would count all of the time since (SUG-8925 §B6.2, O9).
        input.family.dependants[0] = { ...input.family.dependants[0]!, birthDate, answers: { ...input.family.dependants[0]!.answers, monthsWithYou: months, placedInYear: "no" } };
        return new Evaluation(rules, input).line("p1", "US.qss").value?.toString();
      };
      // Born June 1: seven months alive, counting June.
      expect(qss("2025-06-01", "7")).toBe("1");
      expect(qss("2025-06-01", "6")).toBe("0");
      expect(qss("2025-11-01", "2")).toBe("1");
    });

    it("prints as 12 months on Schedule EIC, as its line 6 asks", () => {
      expect(newborn("2025-11-01", "2").line("d0", "DEP.monthsWithYou").value?.toString()).toBe("12");
      expect(newborn("2025-09-01", "2").line("d0", "DEP.monthsWithYou").value?.toString()).toBe("2");
    });
  });

  it("give the earned income credit without a qualifying child to a head of household too", () => {
    // Head of household for a mother they support, in a home of hers whose cost they paid over half of (Test 1), who
    // isn't a qualifying child for the EIC.
    const input = oneW2({ wages: "10000", hoh: true });
    input.family.dependants[0] = {
      id: "d0",
      name: "Pat",
      birthDate: "1950-05-05",
      answers: { relationship: "parent", monthsWithYou: "0", paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, grossIncome: "0", supportedByYou: true, parentKind: "fatherMother", paidHalfOfParentHome: true, hasSSN: true },
    };
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "US.hoh").value?.toString()).toBe("1");
    const single = new Evaluation(rules, oneW2({ wages: "10000" })).line("p1", "F1040.27a").value?.toString();
    expect(single).toBe("649");
    expect(evaluation.line("p1", "F1040.27a").value?.toString()).toBe(single);
  });

  it("give the EIC Table's credit for every row, at both ends, with 0 to 3 children, single and jointly", () => {
    const eic = JSON.parse(readFileSync(resolve(import.meta.dirname, "us-2025-eic-table.json"), "utf8")) as { rows: number[][]; footnotes: [number, number, boolean, number][] };
    /** Earned income (and AGI) of `amount`, with `children` qualifying children, filing single (or head of household) or jointly. */
    const credit = (amount: string, children: number, joint: boolean) => {
      const input = oneW2({ wages: amount, joint, dependants: children, birthDate: "1990-05-05" });
      return new Evaluation(rules, input).line("p1", "F1040.27a").value?.toString();
    };
    const wrong: string[] = [];
    for (const [from, to, ...credits] of eic.rows as number[][]) {
      for (const amount of [String(from), (to! - 0.01).toFixed(2)]) {
        for (let column = 0; column < 8; column += 1) {
          const children = column % 4;
          const joint = column >= 4;
          const got = credit(amount, children, joint);
          if (got !== String(credits[column])) wrong.push(`${amount} with ${children} ${joint ? "jointly" : "single"}: ${got}, the table says ${credits[column]}`);
        }
      }
    }
    expect(eic.rows).toHaveLength(1366);
    expect(wrong.slice(0, 10)).toEqual([]);
    // The last row of a column, narrower than $50, from the table's footnotes.
    for (const [amount, children, joint, expected] of eic.footnotes) expect(credit(String(amount), children, joint), `${amount} ${children} ${joint}`).toBe(String(expected));
    // The table's own example: single, one child, $2,455: $842.
    expect(credit("2455", 1, false)).toBe("842");
  }, 120_000);

  it("show the federal refund or amount owed and each state's, and print on the IRS's, FTB's and New York's forms in their attachment order", () => {
    expect(rules.balances).toEqual([
      { name: "Federal", refund: "F1040.34", owing: "F1040.37" },
      { name: "California", refund: "F540.115", owing: "F540.111" },
      { name: "New York", refund: "IT201.78", owing: "IT201.80" },
    ]);
    expect([...rules.forms.keys()]).toEqual([
      ...["F1040", "S1", "S1A", "S2", "S3", "SA", "SC", "SCS", "SD", "SE", "SES", "F1116P", "F1116G", "F2441", "F6251", "F2555", "F2555S", "SEIC", "S8812", "F8863", "F8889", "F8889S", "F8995", "F8959", "F8960"],
      ...["F540", "SCA540", "SP540", "F3506", "F3514"],
      ...["IT201", "IT196", "IT213", "IT215", "IT216", "IT270", "IT272", "IT2", "IT1099R"],
    ]);
  });
});

describe("the deduction for seniors (Schedule 1-A, lines 36 to 38)", () => {
  it("is taken at 65 or older only with a valid social security number", () => {
    const senior = (hasValidSSN: boolean) => new Evaluation(rules, oneW2({ wages: "30000", birthDate: "1955-05-05", answers: { hasValidSSN } })).line("p1", "S1A.37").value?.toString();
    expect([senior(true), senior(false)]).toEqual(["6000", "0"]);
  });

  it("asks a senior filing separately about their social security number, so the joint return can be worked out too", () => {
    // Case 9 of the figures without the answer: no deduction filing separately, but the question is asked, not assumed.
    const input = goldenInput("separate-senior-born-january-1");
    delete input.answers.p1!.hasValidSSN;
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "S1A.37").status).toBe("missing");
    expect(evaluation.result().people[0]!.missing.map((item) => item.question)).toContain("hasValidSSN");
    expect(["US.boxes", "F1040.12e"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["1", "17350"]);
    // Both spouses' returns here, filing separately: each one 65 or older is asked.
    const couple = goldenInput("joint-seniors-one-ssn");
    couple.family.filingStatus = "separate";
    for (const each of ["p1", "p2"]) delete couple.answers[each]!.hasValidSSN;
    const result = new Evaluation(rules, couple).result();
    expect(result.people.map((person) => person.missing.map((item) => item.question).includes("hasValidSSN"))).toEqual([true, true]);
  });
});

describe("ages reached on the day before the birthday", () => {
  const born = (input: EngineInput, birthDate: string): EngineInput => ({ ...input, people: input.people.map((person) => (person.role === "self" ? { ...person, birthDate } : person)) });

  it("still refuses the kiddie tax for someone born on January 2, 2002: they are 23 (Form 8615's chart)", () => {
    const evaluation = new Evaluation(rules, born(goldenInput("kiddie-born-january-1"), "2002-01-02"));
    expect(evaluation.line("p1", "SCOPE.kiddie").status).toBe("missing");
    expect(evaluation.line("p1", "F1040.24").status).not.toBe("complete");
    expect(evaluation.result().people[0]!.unhandled.join(" ")).toMatch(/under 24 may be taxed on Form 8615/);
  });

  it("limits a claimable student's California AMT exemption at 23, with both returns refused, for Form 8615 and form FTB 3800", () => {
    // Case 6d of the figures, born a day later: Schedule P line 22 is limited to earned income plus $9,750, for a
    // full-time student with a parent alive whose earned income was not more than half of their support (SUG-9229).
    // $25,000 of interest: Form 8615 refuses the federal return, and FTB 3800 the California one by its own conditions, so
    // its tax isn't shown without FTB 3800's (figures SUG-9175 §8; Taxi Lead, card 0efc434a).
    const student = born(goldenInput("ca-claimable-interest-born-january-1-2002"), "2002-01-02");
    student.answers.p1 = { ...student.answers.p1, parentAlive: true, fullTimeStudentSelf: true, caEarnedNotOverHalfSupport: true };
    const evaluation = new Evaluation(rules, student);
    expect(evaluation.line("p1", "F1040.24").status).not.toBe("complete");
    const california = { "SP.21": "30000", "SP.22": "14750", "SP.23": "15250", "SP.24": "1068", "SP.26": "689", "F540.61": "689" };
    expect(Object.fromEntries(Object.keys(california).map((id) => [id, evaluation.line("p1", id).value?.toString()]))).toEqual(california);
    for (const id of Object.keys(california)) expect(evaluation.line("p1", id).status, id).toBe("complete");
    expect(["F540.64", "F540.111"].map((id) => evaluation.line("p1", id).value?.toString() ?? null)).toEqual([null, null]);
    const unhandled = evaluation.result().people[0]!.unhandled;
    expect(unhandled).toHaveLength(2);
    expect(unhandled.join(" ")).toMatch(/under 24 may be taxed on Form 8615/);
    expect(unhandled.join(" ")).toMatch(/over \$2,700 for someone under 18, or 18, or a full-time student under 24, with a parent alive at the end of 2025, may be taxed at a parent's rate on form FTB 3800/);
  });
});

describe("Schedule 1-A: tips, overtime and car loan interest", () => {
  const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null;
  const tips = (amount: string, extra: Record<string, string | boolean> = {}) => ({ hasTipsOrOvertime: true, qualifiedTips: amount, qualifiedOvertime: "0", ...extra });
  const car = (interest: string, qualifies = "yes") => ({ hasCarLoan: true, carLoanInterest: interest, carLoanQualifies: qualifies });

  it("deducts qualified tips up to $25,000, after the AGI, starting from box 7 of the W-2", () => {
    const server = oneW2({ wages: "38000", box7: "9000", answers: tips("9000") });
    expect([line(server, "US.boxTips"), line(server, "S1A.13"), line(server, "F1040.13b"), line(server, "F1040.15")]).toEqual(["9000", "9000", "9000", "13250"]);
    // Deducted after AGI: the earned income credit's income isn't changed.
    expect(line(server, "F1040.11a")).toBe("38000");
    expect(line(oneW2({ wages: "60000", answers: tips("30000") }), "S1A.13")).toBe("25000");
    // Without a social security number valid for employment, none.
    expect(line(oneW2({ wages: "38000", answers: tips("9000", { hasValidSSN: false }) }), "S1A.13")).toBe("0");
  });

  it("deducts the overtime premium up to $12,500, or $25,000 for a couple filing jointly together", () => {
    const overtime = (amount: string) => ({ hasTipsOrOvertime: true, qualifiedTips: "0", qualifiedOvertime: amount });
    expect(line(oneW2({ wages: "90000", answers: overtime("15000") }), "S1A.21")).toBe("12500");
    // Jointly the limit is for the couple: $15,000 and $15,000 make $25,000.
    const couple = oneW2({ wages: "120000", joint: true, answers: overtime("15000"), spouseAnswers: overtime("15000") });
    expect([line(couple, "S1A.14c"), line(couple, "S1A.21")]).toEqual(["30000", "25000"]);
  });

  it("cuts tips and overtime by $100 for each whole $1,000 of modified AGI over $150,000", () => {
    const cut = (wages: string) => line(oneW2({ wages, answers: tips("10000") }), "S1A.13");
    expect([cut("150000"), cut("150999.99"), cut("151000"), cut("249000"), cut("260000")]).toEqual(["10000", "10000", "9900", "100", "0"]);
  });

  it("cuts car loan interest by $200 for each $1,000 or part over $100,000, and takes it at most $10,000", () => {
    const deduction = (wages: string, interest = "4000") => line(oneW2({ wages, answers: car(interest) }), "S1A.30");
    expect([deduction("100000"), deduction("100000.01"), deduction("101000"), deduction("101000.01"), deduction("120000")]).toEqual(["4000", "3800", "3800", "3600", "0"]);
    expect(deduction("60000", "12000")).toBe("10000");
    // A car that doesn't qualify: none.
    expect(line(oneW2({ wages: "60000", answers: car("4000", "no") }), "S1A.30")).toBe("0");
  });

  it("gives no tips or overtime deduction to a married person filing separately, but the car loan interest one", () => {
    const separate = oneW2({ wages: "60000", married: true, answers: { ...tips("5000"), ...car("3000") } });
    expect([line(separate, "S1A.13"), line(separate, "S1A.30"), line(separate, "S1A.38")]).toEqual(["0", "3000", "3000"]);
  });

  it("asks the amounts only after the yes, and the car's questions on Deductions", () => {
    const questions = (answers: Record<string, string | boolean>) => new Evaluation(rules, oneW2({ wages: "40000", answers })).result().people[0]!.questions;
    expect(questions({})).toEqual(expect.arrayContaining(["hasTipsOrOvertime", "hasCarLoan"]));
    expect(questions({})).not.toContain("qualifiedTips");
    expect(questions({ hasTipsOrOvertime: true })).toEqual(expect.arrayContaining(["qualifiedTips", "qualifiedOvertime"]));
    // The interest first; whether the car qualifies once there is some.
    expect(questions({ hasCarLoan: true })).toContain("carLoanInterest");
    expect(questions({ hasCarLoan: true })).not.toContain("carLoanQualifies");
    expect(questions({ hasCarLoan: true, carLoanInterest: "900" })).toContain("carLoanQualifies");
    expect(rules.questions.get("hasCarLoan")!.module).toBe("deductions");
  });
});

describe("self-employment: Schedules C, SE and 1, and Form 8995", () => {
  const evaluation = (input: EngineInput) => new Evaluation(rules, input);
  const line = (input: EngineInput, id: string) => evaluation(input).line("p1", id).value?.toString() ?? null;
  /** A business with this income (beside a $1 W-2) and expenses; `extra` adds answers. */
  const business = (income: string, extra: Record<string, string | boolean> = {}, wages = "1") => {
    const expenses = ["Advertising", "Car", "ContractLabor", "Insurance", "Professional", "Office", "Rent", "Supplies", "Travel", "Meals", "Utilities", "OtherExpenses"];
    return oneW2({
      wages,
      answers: {
        hasSelfEmployment: true,
        businessIncome: income,
        businessExtras: "none",
        ...Object.fromEntries(expenses.map((name) => [`business${name}`, "0"])),
        // No notary public fees, and no loss carried forward to Form 8995 (SUG-9845).
        notaryFees: false,
        qbiLossCarryforward: false,
        ...extra,
      },
    });
  };

  it("works out the profit with half of the meals, and self-employment tax on 92.35% of it", () => {
    const input = business("10000", { businessSupplies: "1000", businessMeals: "500" });
    // $10,000 less $1,000 and half of $500: $8,750; 92.35% is $8,080.63; 15.3% of it, $1,236.34; half deducted.
    expect(["SC.24b", "SC.31", "SE.4a", "SE.10", "SE.11", "SE.12", "SE.13", "S1.15"].map((id) => line(input, id))).toEqual([
      "250",
      "8750",
      "8080.63",
      "1002",
      "234.34",
      "1236.34",
      "618.17",
      "618.17",
    ]);
    // Adjusted gross income: $1 of wages and the profit, less half the tax; the profit is earned income too.
    expect([line(input, "F1040.9"), line(input, "F1040.11a"), line(input, "US.earnedIncome")]).toEqual(["8751", "8132.83", "8132.83"]);
  });

  it("owes no self-employment tax under $400 of net earnings", () => {
    // $433 is $399.88 of net earnings; $434, $400.80.
    expect([line(business("433"), "SE.12"), line(business("434"), "SE.6")]).toEqual(["0", "400.8"]);
  });

  it("takes social security tax only on the room left under $176,100 by the W-2's boxes 3 and 7", () => {
    const capped = business("50000", {}, "170000");
    capped.slips[0]!.boxes = { ...capped.slips[0]!.boxes, 3: "170000" };
    expect([line(capped, "SE.9"), line(capped, "SE.10")]).toEqual(["6100", "756.4"]);
    const over = business("50000", {}, "180000");
    over.slips[0]!.boxes = { ...over.slips[0]!.boxes, 3: "180000" };
    expect([line(over, "SE.9"), line(over, "SE.10")]).toEqual(["0", "0"]);
  });

  it("adds the 1099-NEC amounts to the other income, and their withholding to line 25b", () => {
    const input = business("5000");
    input.slips.push({ id: "n", person: "p1", type: "NEC", issuer: "Acme", boxes: { 1: "12000", 4: "300" } });
    expect([line(input, "SC.1"), line(input, "F1040.25b")]).toEqual(["17000", "300"]);
  });

  it("limits the QBI deduction to 20% of the taxable income before it", () => {
    const input = business("40000");
    const qbi = Dec.from(line(input, "F8995.2")!);
    const before = Dec.from(line(input, "F8995.11")!);
    expect(line(input, "F8995.15")).toBe(Dec.min(qbi.mul(Dec.from("0.2")).roundTo(2, "HALF_UP"), before.mul(Dec.from("0.2")).roundTo(2, "HALF_UP")).toString());
    expect(line(input, "F1040.13a")).toBe(line(input, "F8995.15"));
  });

  it("says what it doesn't handle: a loss, more than one business, depreciation, a home office, inventory, Form 8995-A, a 1099-NEC without a business", () => {
    const unhandled = (input: EngineInput) => evaluation(input).result().people[0]!.unhandled.join(" ");
    expect(unhandled(business("1000", { businessSupplies: "2000" }))).toMatch(/business loss/);
    expect(unhandled(business("1000", { businessExtras: "several" }))).toMatch(/one Schedule C/);
    expect(unhandled(business("1000", { businessExtras: "assets" }))).toMatch(/Form 4562/);
    expect(unhandled(business("1000", { businessExtras: "home" }))).toMatch(/Form 8829/);
    expect(unhandled(business("1000", { businessExtras: "inventory" }))).toMatch(/Part III/);
    expect(unhandled(business("260000"))).toMatch(/Form 8995-A/);
    const stray = oneW2({ wages: "30000" });
    stray.slips.push({ id: "n", person: "p1", type: "NEC", issuer: "Acme", boxes: { 1: "500" } });
    expect(unhandled(stray)).toMatch(/1099-NEC is added/);
  });

  it("asks the expenses only once there is a business", () => {
    const questions = (answers: Record<string, string | boolean>) => evaluation(oneW2({ wages: "40000", answers })).result().people[0]!.questions;
    expect(questions({})).toContain("hasSelfEmployment");
    expect(questions({})).not.toContain("businessIncome");
    expect(questions({ hasSelfEmployment: true })).toEqual(expect.arrayContaining(["businessIncome", "businessSupplies", "businessMeals", "businessExtras"]));
  });
});

describe("education: Form 8863 and the student loan interest deduction", () => {
  const evaluation = (input: EngineInput) => new Evaluation(rules, input);
  const line = (input: EngineInput, id: string) => evaluation(input).line("p1", id).value?.toString() ?? null;
  const lines = (input: EngineInput, ids: string[]) => ids.map((id) => line(input, id));
  const course = (expenses: string, credit: "aotc" | "llc", extra: Record<string, string | boolean> = {}) => ({
    paidForEducation: true,
    educationExpenses: expenses,
    educationCredit: credit,
    ...extra,
  });
  const loan = (interest: string) => ({ hasStudentLoan: true, studentLoanInterest: interest });

  it("takes the American opportunity credit on all of the first $2,000 and 25% of the next $2,000, 40% of it refundable", () => {
    expect(lines(oneW2({ wages: "50000", answers: course("3000", "aotc") }), ["F8863.1", "F8863.7", "F8863.8", "F8863.9", "S3.3", "F1040.29"])).toEqual([
      "2250",
      "2250",
      "900",
      "1350",
      "1350",
      "900",
    ]);
    expect(line(oneW2({ wages: "50000", answers: course("9000", "aotc") }), "F8863.1")).toBe("2500");
  });

  it("takes the lifetime learning credit on 20% of up to $10,000 for the return", () => {
    expect(lines(oneW2({ wages: "50000", answers: course("12000", "llc") }), ["F8863.10", "F8863.11", "F8863.18", "F8863.19", "F8863.8"])).toEqual(["12000", "10000", "2000", "2000", "0"]);
  });

  it("cuts both credits from $80,000 of modified AGI ($160,000 jointly) to $90,000, by a decimal rounded to three places", () => {
    const share = (wages: string, joint = false) => line(oneW2({ wages, joint, answers: course("4000", "aotc") }), "F8863.6");
    expect([share("80000"), share("81234"), share("85000"), share("89999.99"), share("90000"), share("170000", true)]).toEqual(["1", "0.877", "0.5", "0", "0", "0.5"]);
    expect(line(oneW2({ wages: "85000", answers: course("10000", "llc") }), "F8863.18")).toBe("1000");
  });

  it("gives no credit and no student loan deduction filing separately, or to someone another person claims as a dependent", () => {
    const answers = { ...course("4000", "aotc"), ...loan("1000") };
    const separate = oneW2({ wages: "50000", married: true, answers });
    const claimed = oneW2({ wages: "50000", answers: { ...answers, canBeClaimed: true, claimedAsDependent: true } });
    for (const input of [separate, claimed]) expect(lines(input, ["F8863.1", "F8863.19", "F1040.29", "S1.21"])).toEqual(["0", "0", "0", "0"]);
    // Nothing about education is asked filing separately, and someone who can be claimed is asked whether they are only
    // once they paid for education.
    expect(evaluation(oneW2({ wages: "50000", married: true })).result().people[0]!.questions).not.toContain("paidForEducation");
    expect(evaluation(oneW2({ wages: "50000", answers: { canBeClaimed: true } })).result().people[0]!.questions).not.toContain("claimedAsDependent");
  });

  // Schedule 1, line 21: "aren't claimed as a dependent", not "can't be claimed" (incident SUG-8916 D5); until then the
  // deduction was 0 here.
  it("gives the credits and the student loan deduction to someone who could be claimed and isn't", () => {
    const answers = { ...course("4000", "aotc"), ...loan("1000"), canBeClaimed: true, claimedAsDependent: false };
    const [credit, deduction] = lines(oneW2({ wages: "50000", answers }), ["F8863.1", "S1.21"]);
    expect([Number(credit) > 0, deduction]).toEqual([true, "1000"]);
  });

  it("makes none of the credit refundable for someone under 24, not filing jointly, with a parent alive, as Form 8863 line 7 says", () => {
    const young = (birthDate: string, extra: Record<string, boolean>) => oneW2({ wages: "25000", birthDate, answers: course("3000", "aotc", extra) });
    expect(line(young("2005-01-01", { parentAlive: true, fullTimeStudentSelf: true, earnedUnderHalfSupport: true }), "F8863.8")).toBe("0");
    // Earning half of their support or more, not a full-time student, or no parent alive: 40% is refundable.
    expect(line(young("2005-01-01", { parentAlive: true, fullTimeStudentSelf: true, earnedUnderHalfSupport: false }), "F8863.8")).toBe("900");
    expect(line(young("2005-01-01", { parentAlive: true, fullTimeStudentSelf: false }), "F8863.8")).toBe("900");
    expect(line(young("2005-01-01", { parentAlive: false }), "F8863.8")).toBe("900");
    // Under 18, a parent alive is enough; at 18, the support test too; from 24, none of it is asked. Born on January 2:
    // these ages are reached on the day before the birthday (the golden cases aotc-born-january-1-*.json).
    expect(line(young("2008-01-02", { parentAlive: true }), "F8863.8")).toBe("0");
    expect(line(young("2007-01-02", { parentAlive: true, earnedUnderHalfSupport: true }), "F8863.8")).toBe("0");
    const questions = (birthDate: string, extra: Record<string, boolean> = {}) => evaluation(young(birthDate, extra)).result().people[0]!.questions;
    expect(questions("2005-01-01")).toContain("parentAlive");
    expect(questions("2005-01-01", { parentAlive: true })).toContain("fullTimeStudentSelf");
    expect(questions("2001-01-01")).not.toContain("parentAlive");
  });

  it("takes the education credits after the care credit and before the child tax credit", () => {
    // Head of household with a child of 10 and $25,000 of taxable income: more tax than the credit.
    const input = oneW2({ taxable: "25000", hoh: true, answers: course("4000", "aotc") });
    const [tax, education, limit] = lines(input, ["F1040.18", "S3.3", "S8812.13"]);
    expect(education).toBe("1500");
    expect(limit).toBe(Dec.from(tax!).sub(Dec.from("1500")).toString());
  });

  it("deducts up to $2,500 of student loan interest, cut from $85,000 of modified AGI ($170,000 jointly) to $100,000", () => {
    const deduction = (wages: string, interest = "3000") => line(oneW2({ wages, answers: loan(interest) }), "S1.21");
    expect([deduction("50000", "1200"), deduction("50000"), deduction("85000"), deduction("92000"), deduction("100000")]).toEqual(["1200", "2500", "2500", "1332.5", "0"]);
    // An adjustment: it lowers the AGI.
    expect(lines(oneW2({ wages: "50000", answers: loan("1200") }), ["F1040.10", "S1.26", "F1040.11a"])).toEqual(["1200", "1200", "48800"]);
    // Jointly, $2,500 for the couple, cut by $10,000 over $170,000 in $30,000: 0.333.
    const couple = oneW2({ wages: "180000", joint: true, answers: loan("1500"), spouseAnswers: loan("1500") });
    expect(lines(couple, ["SLW.1", "SLW.7", "S1.21"])).toEqual(["2500", "0.333", "1667.5"]);
  });

  it("asks the expenses only after the yes, the credit once there are some, and a dependant's from 14 on their card", () => {
    const questions = (answers: Record<string, string | boolean>) => evaluation(oneW2({ wages: "40000", answers })).result().people[0]!.questions;
    expect(questions({})).toEqual(expect.arrayContaining(["paidForEducation", "hasStudentLoan"]));
    expect(questions({})).not.toContain("educationExpenses");
    expect(questions({ paidForEducation: true })).toContain("educationExpenses");
    expect(questions({ paidForEducation: true })).not.toContain("educationCredit");
    expect(questions({ paidForEducation: true, educationExpenses: "500" })).toContain("educationCredit");
    expect(questions({ hasStudentLoan: true })).toContain("studentLoanInterest");
    expect([rules.questions.get("paidForEducation")!.module, rules.questions.get("hasStudentLoan")!.module]).toEqual(["about", "deductions"]);
    // A child of 10 isn't asked; a child of 19 is.
    const family = oneW2({ wages: "40000", hoh: true, answers: { paidForEducation: true, educationExpenses: "0" } });
    const dependantQuestions = (input: EngineInput) => evaluation(input).result().dependants[0]!.questions;
    expect(dependantQuestions(family)).not.toContain("studentExpenses");
    family.family.dependants[0]!.birthDate = "2006-01-01";
    family.family.dependants[0]!.answers = { ...family.family.dependants[0]!.answers, fullTimeStudent: true };
    expect(dependantQuestions(family)).toContain("studentExpenses");
  });
  it("adds each Form 1098-E to the student loan interest, and says so when one is added without the interest", () => {
    const withForm = (answers: Record<string, string | boolean>, boxes: Record<string, string>) => {
      const input = oneW2({ wages: "50000", answers });
      return { ...input, slips: [...input.slips, { id: "e", person: "p1", type: "F1098E", issuer: "Great Lakes", boxes }] };
    };
    expect(lines(withForm(loan("300"), { 1: "1200" }), ["US.ownStudentLoan", "SLW.1", "S1.21"])).toEqual(["1500", "1500", "1500"]);
    const result = evaluation(withForm({ hasStudentLoan: false }, { 1: "1200" })).result().people[0]!;
    expect(result.unhandled.join(" ")).toMatch(/A Form 1098-E is added, but no student loan interest/);
  });

  it("starts a student's expenses from their Forms 1098-T: box 1 less boxes 5 and 10, never below 0", () => {
    const withForms = (...forms: Record<string, string>[]) => {
      const input = oneW2({ wages: "50000" });
      return { ...input, slips: [...input.slips, ...forms.map((boxes, index) => ({ id: `t${index}`, person: "p1", type: "F1098T", issuer: "Valley College", boxes }))] };
    };
    expect(line(withForms({ 1: "6000", 5: "1500" }, { 1: "800", 10: "300" }), "US.tuitionStatements")).toBe("5000");
    expect(line(withForms({ 1: "2000", 5: "2500" }), "US.tuitionStatements")).toBe("0");
    // Only a start: the credit counts the expenses entered, not the 1098-T.
    expect(line(withForms({ 1: "6000" }), "F8863.1")).toBe("0");
    // A prior year's adjustments change an earlier credit, which isn't worked out: the return says so.
    expect(evaluation(withForms({ 1: "6000", 4: "500" })).result().people[0]!.unhandled.join(" ")).toMatch(/1098-T/);
  });
});

describe("part 6: investments, retirement income, adjustments, itemized deductions and the AMT", () => {
  const evaluation = (input: EngineInput) => new Evaluation(rules, input);
  const line = (input: EngineInput, id: string) => evaluation(input).line("p1", id).value?.toString() ?? null;
  const notes = (input: EngineInput) => evaluation(input).result().people[0]!.unhandled.join(" ");
  type Slip = EngineInput["slips"][number];
  const withSlips = (input: EngineInput, ...slips: Omit<Slip, "id" | "person">[]): EngineInput => ({
    ...input,
    slips: [...input.slips, ...slips.map((slip, index) => ({ id: `s${index}`, person: "p1", ...slip }))],
  });
  const broker = (CAT: string, proceeds: string, cost: string, extra: Record<string, string> = {}) => ({ type: "B", issuer: "Broker", boxes: { CAT, "1D": proceeds, "1E": cost, ...extra } });
  const r = (type: "R" | "RIRA", code: string, gross: string, taxable?: string) => ({ type, issuer: "Plan", boxes: { 1: gross, 7: code, ...(taxable === undefined ? {} : { "2A": taxable }) } });

  it("sums a code box's slips with sumWhere and countWhere: a 1099-B summary goes to its part of Schedule D", () => {
    const input = withSlips(oneW2({ wages: "50000", answers: { hasBrokerSales: true } }), broker("A", "10000", "8000"), broker("D", "30000", "20000"), broker("D", "5000", "6000"));
    expect([line(input, "SD.1ad"), line(input, "SD.1ah"), line(input, "SD.8ad"), line(input, "SD.8ah"), line(input, "F1040.7a")]).toEqual(["10000", "2000", "35000", "9000", "11000"]);
  });

  it("says a 1099-B needs Form 8949 when its basis wasn't reported, it has no part, or it has a wash sale", () => {
    const base = oneW2({ wages: "50000", answers: { hasBrokerSales: true } });
    expect(notes(withSlips(base, broker("E", "1000", "500")))).toMatch(/Form 8949 box B or E/);
    expect(notes(withSlips(base, { type: "B", issuer: "Broker", boxes: { "1D": "1000", "1E": "500" } }))).toMatch(/doesn't say which part of Form 8949/);
    expect(notes(withSlips(base, broker("A", "1000", "1500", { "1G": "300" })))).toMatch(/1099-B from Broker: box 1G isn't handled/);
  });

  it("takes capital gain distributions without Schedule D, and limits a capital loss to $3,000 ($1,500 separately)", () => {
    const div = (answers = {}) => withSlips(oneW2({ wages: "50000", answers: { hasDividends: true, ...answers } }), { type: "DIV", issuer: "Fund", boxes: { "1A": "100", "2A": "700" } });
    expect([line(div(), "US.scheduleD"), line(div(), "F1040.7a")]).toEqual(["0", "700"]);
    const loss = (married: boolean) => withSlips(oneW2({ wages: "50000", married, answers: { hasBrokerSales: true } }), broker("A", "1000", "9000"));
    expect([line(loss(false), "SD.16"), line(loss(false), "F1040.7a"), line(loss(true), "F1040.7a")]).toEqual(["-8000", "-3000", "-1500"]);
  });

  it("takes foreign tax as a credit up to $300 without Form 1116, and says so above", () => {
    const foreign = (tax: string) => withSlips(oneW2({ wages: "50000", answers: { hasDividends: true, foreignIncomeBeyond1099: false } }), { type: "DIV", issuer: "Fund", boxes: { "1A": "1000", "7": tax } });
    expect(line(foreign("300"), "S3.1")).toBe("300");
    expect(notes(foreign("301"))).toMatch(/Form 1116/);
  });

  it("works out 1099-R codes 1 to 7 and direct rollovers, and says what it doesn't", () => {
    const base = oneW2({ wages: "50000", answers: { hasIraDistribution: true, hasPension: true, indirectRollover: false, iraBasis: false, earlyException: false } });
    const input = withSlips(base, r("RIRA", "7", "5000", "5000"), r("RIRA", "G", "20000", "0"), r("R", "1", "4000", "4000"));
    expect([line(input, "F1040.4a"), line(input, "F1040.4b"), line(input, "F1040.5b"), line(input, "US.iraRollover"), line(input, "US.pensionRollover"), line(input, "S2.8")]).toEqual(["25000", "5000", "4000", "1", "0", "400"]);
    expect(notes(withSlips(base, r("RIRA", "Q", "1000", "0")))).toMatch(/distribution code in box 7 this app doesn't work out/);
    expect(notes(withSlips(base, { type: "R", issuer: "Plan", boxes: { 1: "1000", "2A": "1000", 7: "7", "7B": "D" } }))).toMatch(/two codes in box 7/);
    expect(notes(withSlips(base, r("R", "7", "1000")))).toMatch(/no taxable amount in box 2a/);
    expect(notes(withSlips({ ...base, answers: { ...base.answers, p1: { ...base.answers.p1!, iraBasis: true } } }, r("RIRA", "7", "1000", "1000")))).toMatch(/Form 8606/);
    expect(notes(withSlips({ ...base, answers: { ...base.answers, p1: { ...base.answers.p1!, earlyException: true } } }, r("R", "1", "1000", "1000")))).toMatch(/Form 5329/);
  });

  it("taxes box 2a of a direct rollover with code G (to a Roth IRA, or in-plan Roth), and refuses one without box 2a (incident SUG-8916 D3)", () => {
    // The incident's 2025 case: single, born 1985, $70,000 of wages with $7,500 withheld, and a 401(k) rolled directly into
    // a Roth IRA, box 1 and box 2a $20,000, code G. Taxable income $74,250: the Tax Table's row $74,250-$74,300 gives
    // $11,255, so $3,755 owed (Taxi gave line 5b 0 and a $645 refund).
    const base = oneW2({ wages: "70000", birthDate: "1985-08-08", answers: { hasPension: true, indirectRollover: false, iraBasis: false, earlyException: false } });
    base.slips[0]!.boxes = { ...base.slips[0]!.boxes, 2: "7500" };
    const roth = withSlips(base, r("R", "G", "20000", "20000"));
    const ids = ["F1040.5a", "F1040.5b", "F1040.9", "F1040.15", "F1040.16", "S2.8", "US.pensionRollover", "F1040.34", "F1040.37"];
    expect(ids.map((id) => line(roth, id))).toEqual(["20000", "20000", "90000", "74250", "11255", "0", "1", "0", "3755"]);
    // A tax-free direct rollover (box 2a 0), from a plan or an IRA, stays off lines 4b and 5b; code H's box 2a is 0 too.
    const free = withSlips(base, r("R", "G", "20000", "0"), r("RIRA", "G", "5000", "0"), r("R", "H", "3000", "0"));
    expect(["F1040.4a", "F1040.4b", "F1040.5a", "F1040.5b", "US.iraRollover", "US.pensionRollover"].map((id) => line(free, id))).toEqual(["5000", "0", "23000", "0", "1", "1"]);
    // Box 2a left blank on a code G slip: refused until it is entered.
    expect(notes(withSlips(base, r("R", "G", "20000")))).toMatch(/no taxable amount in box 2a: .*for code G in box 7, 0 unless the money went to a Roth IRA/);
    expect(notes(withSlips(base, r("R", "H", "20000")))).not.toMatch(/no taxable amount in box 2a/);
    // Filing jointly, the spouse's code G is on the joint line 5b. A taxable IRA code G with nondeductible contributions
    // needs Form 8606, like any other taxable IRA distribution.
    const rollover = { hasPension: true, hasIraDistribution: true, indirectRollover: false, iraBasis: false, earlyException: false };
    const joint = oneW2({ wages: "70000", joint: true, answers: rollover, spouseAnswers: rollover });
    joint.slips.push({ id: "g", person: "p2", type: "R", issuer: "Plan", boxes: { 1: "20000", "2A": "20000", 7: "G" } });
    expect(["F1040.5b", "F1040.9", "US.pensionRollover"].map((id) => line(joint, id))).toEqual(["20000", "90000", "1"]);
    expect(notes(withSlips(oneW2({ wages: "70000", answers: { ...rollover, iraBasis: true } }), r("RIRA", "G", "5000", "5000")))).toMatch(/Form 8606/);
  });

  it("asks for a Form 1099-R that reports a rollover or Roth employer contributions too, in 2025 and 2026 (tax check SUG-9910, L2)", () => {
    // Someone whose only Form 1099-R is a direct rollover, an in-plan Roth rollover or employer contributions made Roth
    // (all code G) answers Yes to the pension question, and the slip says it takes them.
    const rules2026 = rulesFor("us", 2026)!;
    for (const year of [rules, rules2026]) {
      expect(year.questions.get("hasPension")!.help, `${year.year}`).toBe(
        "A Form 1099-R from each pension, annuity, 401(k), 403(b) or other plan, with the IRA/SEP/SIMPLE box not checked: one that paid you, rolled money over for you (to a Roth IRA or a Roth account in the plan too), or reports employer contributions you chose to make Roth. A Form RRB-1099-R from the Railroad Retirement Board (tier 2 benefits, vested dual benefits or a supplemental annuity) isn't one: it shows no distribution code, and its taxable part is figured with the Simplified Method or the General Rule (IRS Publication 575). This app doesn't take it yet, so answer Yes to Other income instead.",
      );
    }
    const about = (box: string) =>
      `A pension, an annuity, or a distribution from a 401(k), 403(b) or other retirement plan, money the plan rolled over for you (to a Roth IRA or a Roth account in the plan too), or employer contributions you chose to make Roth, with the IRA/SEP/SIMPLE box${box} not checked. Not a Form RRB-1099-R from the Railroad Retirement Board, which this app doesn't take yet: answer Yes to Other income for it`;
    expect(rules.slips.get("R")!.about).toBe(about(""));
    expect(rules2026.slips.get("R")!.about).toBe(about(" (7b)"));
  });

  it("taxes social security benefits by the worksheet: none under the base amount, up to 85%", () => {
    const benefits = (wages: string, amount: string) =>
      withSlips(oneW2({ wages, answers: { hasSocialSecurity: true } }), { type: "SSA", issuer: "Social Security Administration", boxes: { 5: amount } });
    expect(line(benefits("10000", "20000"), "F1040.6b")).toBe("0");
    // $40,000 + $10,000 = $50,000: $25,000 over the base; $4,500 (half of $9,000) + 85% of $16,000 = $18,100, capped at 85% of $20,000.
    expect(line(benefits("40000", "20000"), "F1040.6b")).toBe("17000");
  });

  it("deducts an HSA up to the limit less the employer's part, and says what it doesn't work out", () => {
    const hsa = (answers: Record<string, string | boolean>) =>
      oneW2({ wages: "50000", answers: { hasHsa: true, hsaContributions: "3000", hsaCoverage: "self", hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no", ...answers } });
    expect(line(hsa({}), "S1.13")).toBe("3000");
    expect(notes(hsa({ hsaContributions: "5000" }))).toMatch(/excess contribution/);
    expect(notes(hsa({ hsaAllYear: "no" }))).toMatch(/last-month rule/);
    // The Figures' T3: contributions, and money taken out not for medical expenses.
    expect(notes(hsa({ hsaDistributed: "yes", hsaDistributions: "500", hsaNonMedical: "yes" }))).toMatch(/not spent on qualified medical expenses is taxed on Form 8889, Part II/);
  });

  it("phases the IRA deduction out for someone covered by a plan, and leaves it whole for someone who isn't", () => {
    const ira = (wages: string, covered: boolean, married = false, answers: Record<string, string | boolean> = {}) =>
      oneW2({ wages, married, answers: { hasIraContribution: true, iraContribution: "7000", coveredByPlan: covered, ...answers } });
    expect(line(ira("100000", false), "S1.20")).toBe("7000");
    expect(line(ira("84321", true), "S1.20")).toBe("3280"); // $7,000 x $4,679 / $10,000 = $3,275.30, rounded up to $3,280
    expect(line(ira("88900", true), "S1.20")).toBe("200"); // $70, raised to the $200 minimum
    expect(line(ira("89000", true), "S1.20")).toBe("0");
    expect(line(ira("5000", true, true, { livedApartAllYear: false }), "S1.20")).toBe("3500"); // filing separately and covered: phased out from $0
    // With social security benefits, Pub. 590-A, Appendix B (incident SUG-8916 D1; until then refused): Worksheet 1 puts
    // the benefits' taxable part worked out without the IRA deduction, $850 (85% of $1,000), in the modified AGI,
    // $85,171: $7,000 x $3,829 / $10,000 = $2,680.30, rounded up to $2,690; line 6b, worked out with it, is still $850.
    const withBenefits = withSlips(ira("84321", true), { type: "SSA", issuer: "Social Security Administration", boxes: { 5: "1000" } });
    const benefits = { ...withBenefits, answers: { ...withBenefits.answers, p1: { ...withBenefits.answers.p1!, hasSocialSecurity: true } } };
    expect(["US.iraBenefits", "US.iraMagi", "S1.20", "F1040.6b"].map((id) => line(benefits, id))).toEqual(["850", "85171", "2690", "850"]);
    expect(notes(benefits)).toBe("");
  });

  it("phases the IRA deduction out filing separately only with a plan, as single after living apart all year, and jointly for a surviving spouse", () => {
    const ira = (wages: string, answers: Record<string, string | boolean>, options: Parameters<typeof oneW2>[0] = {}) =>
      oneW2({ wages, ...options, answers: { hasIraContribution: true, iraContribution: "7000", ...answers } });
    const separate = { married: true };
    // Filing separately, neither spouse covered (the spouse's return isn't prepared here): the whole deduction.
    expect(line(ira("50000", { coveredByPlan: false, spouseCoveredByPlan: false, livedApartAllYear: false }, separate), "S1.20")).toBe("7000");
    // Not covered, the spouse is, having lived together: phased out from $0 to $10,000.
    expect(line(ira("5000", { coveredByPlan: false, spouseCoveredByPlan: true, livedApartAllYear: false }, separate), "S1.20")).toBe("3500");
    expect(line(ira("50000", { coveredByPlan: false, spouseCoveredByPlan: true, livedApartAllYear: false }, separate), "S1.20")).toBe("0");
    // Covered, having lived apart all year: the single range, $79,000 to $89,000.
    expect(line(ira("84321", { coveredByPlan: true, livedApartAllYear: true }, separate), "S1.20")).toBe("3280");
    // A qualifying surviving spouse covered by a plan: the joint range, $126,000 to $146,000 ($7,000 x $16,000 / $20,000).
    const qss = ira("130000", { coveredByPlan: true, spouseDiedIn2025: false, spouseDiedIn2023Or2024: true }, { maritalStatus: "widowed", hoh: true });
    expect([line(qss, "US.qss"), line(qss, "S1.20")]).toEqual(["1", "5600"]);
  });

  it("puts local income tax withheld (W-2 box 19) on Schedule A with the state's", () => {
    const input = oneW2({ wages: "120000", answers: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "9000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" } });
    input.slips[0]!.boxes = { ...input.slips[0]!.boxes, 15: "NY", 16: "120000", 17: "6000", 18: "120000", 19: "4000", 20: "NYC" };
    expect(line(input, "SA.5a")).toBe("10000");
  });

  it("warns that the tax withheld on 1099s is counted, so a state tax answer that holds it too isn't counted twice", () => {
    // The 1099-R's $900 of state tax is on Schedule A line 5a with the $300 paid. The question once asked for the tax
    // "not on a W-2": an answer of $1,200 saved then would count the $900 twice.
    const warned = (input: EngineInput) => findHints(rules, input).filter((hint) => hint.id === "stateTaxWithheldOn1099").map((hint) => hint.personId);
    const input = goldenInput("itemized-1099r-state-tax");
    input.answers.p1!.itemStateTax = "1200";
    expect(line(input, "SA.5a")).toBe("5750");
    expect(warned(input)).toEqual(["p1"]);
    // Nothing to check: no tax paid entered, or no tax withheld on a 1099.
    input.answers.p1!.itemStateTax = "0";
    expect(warned(input)).toEqual([]);
    const w2Only = goldenInput("itemized-1099r-state-tax");
    w2Only.slips = w2Only.slips.filter((slip) => slip.type === "W2");
    expect(warned(w2Only)).toEqual([]);
    // On a joint return the hints are the person preparing's, and they check the spouse's 1099s and answer too.
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    const joint = oneW2({ wages: "90000", joint: true, answers: items, spouseAnswers: { ...items, hasInterest: true, itemStateTax: "250" } });
    joint.slips.push({ id: "i2", person: "p2", type: "INT", issuer: "Bank", boxes: { 1: "4000", 17: "250" } });
    expect(warned(joint)).toEqual(["p1"]);
  });

  it("puts the state and local tax withheld on each 1099 the app reads on Schedule A", () => {
    // The W-2 withholds none, and no tax paid is entered: line 5a is the one 1099 box.
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "9000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    const withheld = (type: string, has: string, boxes: Record<string, string>) =>
      line(withSlips(oneW2({ wages: "120000", answers: { ...items, [has]: true } }), { type, issuer: "Payer", boxes }), "SA.5a");
    const distribution = { 1: "4000", "2A": "4000", 7: "7", 15: "OH" };
    expect(withheld("INT", "hasInterest", { 1: "4000", 17: "110" })).toBe("110");
    expect(withheld("DIV", "hasDividends", { "1A": "4000", 14: "OH", 16: "120" })).toBe("120");
    expect(withheld("NEC", "hasSelfEmployment", { 1: "4000", 5: "130", 6: "OH" })).toBe("130");
    expect(withheld("R", "hasPension", { ...distribution, 14: "140" })).toBe("140");
    expect(withheld("R", "hasPension", { ...distribution, 17: "150" })).toBe("150");
    expect(withheld("RIRA", "hasIraDistribution", { ...distribution, 14: "160" })).toBe("160");
    expect(withheld("RIRA", "hasIraDistribution", { ...distribution, 17: "170" })).toBe("170");
  });

  it("itemizes when it is more than the standard deduction, or when a spouse filing separately itemizes", () => {
    const itemized = (married: boolean, answers: Record<string, string | boolean>) =>
      oneW2({
        wages: "80000",
        married,
        answers: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0", ...answers },
      });
    expect(line(itemized(false, { itemRealEstateTax: "3000" }), "F1040.12e")).toBe("15750");
    expect(line(itemized(true, { itemRealEstateTax: "3000", spouseItemizes: true }), "F1040.12e")).toBe("3000");
    expect(line(itemized(false, { itemRealEstateTax: "30000", itemCashGifts: "2000" }), "F1040.12e")).toBe("32000");
    expect(notes(itemized(false, { itemNoncashGifts: "600" }))).toMatch(/Form 8283/);
    expect(notes(itemized(false, { itemCashGifts: "50000" }))).toMatch(/60% of AGI/);
    const mortgage = withSlips(itemized(false, { mortgageQualifies: "yes" }), { type: "F1098", issuer: "Lender", boxes: { 1: "40000", 2: "900000" } });
    expect(notes(mortgage)).toMatch(/Pub. 936/);
  });

  describe("a couple filing separately with both returns here", () => {
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    /** Alex's $100,000 of wages and Sam's $60,000, with Sam's medical expenses. */
    const couple = (samMedical: string): EngineInput => {
      const input = oneW2({ wages: "100000", joint: true, answers: { ...items, spouseItemizes: false }, spouseAnswers: { ...items, itemMedical: samMedical, spouseItemizes: false } });
      return {
        ...input,
        family: { ...input.family, filingStatus: "separate" },
        slips: [...input.slips, { id: "s", person: "p2", type: "W2", issuer: "Shop", boxes: { 1: "60000", 2: "0", 5: "60000", 6: "870" } }],
      };
    };
    const deductions = (evaluation: Evaluation) => ["p1", "p2"].map((person) => evaluation.line(person, "F1040.12e").value?.toString());

    it("both itemize or neither, whichever deducts more together, until the app works it out both ways", () => {
      // Sam's $40,000 of medical expenses over 7.5% of $60,000 is $35,500, more than the two standard deductions
      // ($31,500): both itemize, Alex with nothing to itemize.
      expect(deductions(new Evaluation(rules, couple("40000")))).toEqual(["0", "35500"]);
      // $25,000 of them is $20,500: more than Sam's standard deduction, but less than both: neither itemizes.
      expect(deductions(new Evaluation(rules, couple("25000")))).toEqual(["15750", "15750"]);
      // Whether the spouse itemizes isn't asked: it is worked out.
      expect(new Evaluation(rules, couple("40000")).result().people[0]!.questions).not.toContain("spouseItemizes");
    });

    it("keep whichever costs the two of them less: both itemizing or both taking the standard deduction", () => {
      // Both itemizing deducts more, but then all of Alex's $100,000 is taxed, at Alex's higher rate: both taking the
      // standard deduction costs the two of them $1,089 less.
      const decided = decide(rules, couple("40000"));
      expect(deductions(decided)).toEqual(["15750", "15750"]);
      expect(combinedOutcome(rules, decided)!.sub(combinedOutcome(rules, new Evaluation(rules, couple("40000")))!).toString()).toBe("1089");
      expect(decided.input.answers.p1!.itemizeTogether).toBe("standard");
      // With $80,000 of them, Sam's deduction is worth more than what Alex gives up: both itemize.
      expect(deductions(decide(rules, couple("80000")))).toEqual(["0", "75500"]);
      // The choice is the app's: the result is complete without an answer, and an answer given to it is set aside.
      const result = decided.result();
      expect(result.people.flatMap((person) => [...person.missing, ...person.estimates].map((each) => each.question))).not.toContain("itemizeTogether");
      const answered = couple("40000");
      for (const person of ["p1", "p2"]) answered.answers[person]!.itemizeTogether = "itemize";
      expect(deductions(decide(rules, answered))).toEqual(["15750", "15750"]);
      // A joint return has nothing to decide.
      const joint = oneW2({ wages: "100000", joint: true, answers: { ...items, itemMedical: "40000" }, spouseAnswers: items });
      expect(decide(rules, joint).input.answers.p1!.itemizeTogether).toBeUndefined();
    });
  });

  it("asks about a child's dividends for the kiddie tax, not only interest", () => {
    const child = withSlips(oneW2({ wages: "1000", birthDate: "2010-01-01", answers: { canBeClaimed: true, hasDividends: true } }), { type: "DIV", issuer: "Fund", boxes: { "1A": "3000" } });
    expect(notes(child)).toMatch(/Form 8615/);
  });

  it("refuses a separate return with alternative minimum taxable income over $900,350, where Form 6251 adds back part of the exemption", () => {
    const refusal = "Married filing separately with alternative minimum taxable income over $900,350: Form 6251 adds part of the exemption back on line 4, which this app doesn't work out";
    const amti = (wages: string, filing: { married?: boolean; joint?: boolean }) => {
      const result = evaluation(oneW2({ wages, ...filing }));
      return { line4: result.line("p1", "F6251.4"), unhandled: result.result().people[0]!.unhandled };
    };
    // Wages less the standard deduction plus line 2a (the standard deduction again): line 4 is the wages.
    const separate = (wages: string) => amti(wages, { married: true });
    expect(separate("900350").line4.value?.toString()).toBe("900350");
    expect(separate("900350").unhandled).toEqual([]);
    // The AMT lines carry cents: a cent over is refused, as is a dollar over, and line 4 has no amount.
    for (const over of ["900350.01", "900351"]) {
      expect(separate(over).line4, over).toEqual({ value: null, status: "missing" });
      expect(separate(over).unhandled, over).toEqual([refusal]);
    }
    // Single or jointly, the same income is worked out.
    for (const filing of [{}, { joint: true }]) {
      expect(amti("900351", filing).line4.value?.toString()).toBe("900351");
      expect(amti("900351", filing).unhandled).toEqual([]);
    }
  });
});

describe("spouses' HSAs: the family limit shared (Form 8889, lines 1 to 8)", () => {
  /** The couple of the golden cases: Ari (57) with family coverage, Bea (53) self-only, each with an employer's part. */
  const couple = (filingStatus: "joint" | "separate", p1: Record<string, string | boolean> = {}, p2: Record<string, string | boolean> = {}) => {
    const input = goldenInput("hsa-joint-family-and-self-only");
    input.family.filingStatus = filingStatus;
    Object.assign(input.answers.p1!, p1);
    Object.assign(input.answers.p2!, p2);
    return input;
  };
  const lines = (input: EngineInput, ids: string[]) => {
    const evaluation = new Evaluation(rules, input);
    return ["p1", "p2"].map((person) => ids.map((id) => evaluation.line(person, id).value?.toString() ?? null));
  };
  const notes = (input: EngineInput, person = 0) => new Evaluation(rules, input).result().people[person]!.unhandled.join(" ");

  it("shares the family limit on a joint return or separate ones, each with their own catch-up", () => {
    for (const status of ["joint", "separate"] as const) {
      expect(lines(couple(status), ["US.hsaShared", "F8889.3", "F8889.6", "F8889.7", "F8889.8"])).toEqual([
        ["1", "8550", "4275", "1000", "5275"],
        ["1", "8550", "4275", "0", "4275"],
      ]);
    }
    // Both with family coverage share it too (refused before as "not split yet").
    expect(lines(couple("joint", {}, { hsaCoverage: "family" }), ["F8889.6", "F8889.13"])).toEqual([["4275", "3500"], ["4275", "3000"]]);
  });

  it("refuses a contribution over the spouse's share as an excess contribution", () => {
    // $4,000 + $1,500 from the employer is more than Ari's $5,275: deducted in full before, with a limit of $9,550.
    const input = couple("joint", { hsaContributions: "4000" });
    expect(new Evaluation(rules, input).line("p1", "F8889.13").status).toBe("missing");
    expect(notes(input)).toMatch(/excess contribution \(Form 5329\)/);
  });

  it("takes an agreed split, the other spouse having the rest, and refuses shares that don't add up", () => {
    expect(lines(couple("joint", { hsaAgreedSplit: true, hsaFamilyShare: "8550" }), ["F8889.6"])).toEqual([["8550"], ["0"]]);
    expect(lines(couple("separate", { hsaAgreedSplit: true, hsaFamilyShare: "6000" }), ["F8889.6"])).toEqual([["6000"], ["2550"]]);
    const over = couple("joint", { hsaAgreedSplit: true, hsaFamilyShare: "6000" }, { hsaAgreedSplit: true, hsaFamilyShare: "3000" });
    expect(new Evaluation(rules, over).line("p1", "F8889.8").status).toBe("missing");
    expect(notes(over)).toMatch(/must add up to the whole limit/);
    expect(notes(couple("joint", { hsaAgreedSplit: true, hsaFamilyShare: "9000" }))).toMatch(/can't be more than the whole limit/);
  });

  it("shares nothing when only one spouse is eligible, or both have self-only coverage", () => {
    // Bea has no HSA (and nothing in box 12 of her W-2, code W, which would be one): Ari keeps the whole family limit.
    const noHsa = couple("joint", {}, { hasHsa: false });
    noHsa.slips = noHsa.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "12W")) } : slip));
    expect(lines(noHsa, ["US.hsaShared", "F8889.8"])).toEqual([["0", "9550"], ["0", "0"]]);
    expect(lines(couple("joint", { hsaCoverage: "self" }), ["US.hsaShared", "F8889.8"])).toEqual([["0", "5300"], ["0", "4300"]]);
    // A spouse who can be claimed as a dependent isn't eligible: the other keeps their own limit.
    expect(lines(couple("separate", {}, { canBeClaimed: true }), ["US.hsaShared", "F8889.8"])).toEqual([["0", "9550"], ["0", "0"]]);
    // Not asked of anyone single.
    const single = oneW2({ wages: "50000", answers: { hasHsa: true, hsaContributions: "3000", hsaCoverage: "family", hsaAllYear: "yes", hsaNonMedical: "no" } });
    expect(new Evaluation(rules, single).result().people[0]!.questions).not.toContain("spouseHsaFamily");
    expect(new Evaluation(rules, single).line("p1", "F8889.8").value?.toString()).toBe("8550");
  });

  it("refuses sharing with a spouse covered for only part of 2025", () => {
    const input = couple("joint", {}, { hsaAllYear: "no" });
    expect(new Evaluation(rules, input).line("p1", "F8889.8").status).toBe("missing");
    expect(notes(input)).toMatch(/covered for only part of 2025/);
    // Sharing doesn't skip a spouse's own refusals: eligible for part of 2025, or coverage that changed (line 3).
    expect(new Evaluation(rules, input).line("p2", "F8889.13").status).toBe("missing");
    expect(notes(input, 1)).toMatch(/eligibility for only part of 2025 is figured/);
    const changed = couple("joint", { hsaCoverage: "changed" }, { hsaCoverage: "changed" });
    for (const person of ["p1", "p2"]) expect(new Evaluation(rules, changed).line(person, "F8889.13").status, person).toBe("missing");
    expect(notes(changed)).toMatch(/changed between self-only and family/);
  });

  it("shares nothing with a spouse eligible in no month of 2025, and a saved \"no\" is still part of the year (F2)", () => {
    // Bea was never eligible, with only her payroll's $500 in box 12 of her W-2, code W. Filing separately with both returns
    // here, Ari keeps the whole family limit: $8,550 on line 3 and his $1,000 at 55 on line 7 (SUG-7232, Q4 and Q6).
    // Bea's limit is 0, so her $500 is an excess contribution.
    const never = couple("separate", {}, { hasHsa: false, hsaContributions: "0", hsaAllYear: "none" });
    expect(lines(never, ["US.hsaShared", "F8889.3", "F8889.6", "F8889.7", "F8889.8", "F8889.13"])).toEqual([
      ["0", "8550", "8550", "1000", "9550", "3500"],
      ["0", "0", "0", "0", "0", null],
    ]);
    expect(new Evaluation(rules, never).line("p2", "F8889.13").status).toBe("missing");
    expect(notes(never, 1)).toMatch(/your employer's and your payroll's \(W-2 box 12, code W\) included, are an excess contribution \(Form 5329\)/);
    expect(notes(never, 1)).not.toMatch(/claimed as a dependent/);
    expect(notes(never)).not.toMatch(/HSA/);
    expect(lines(couple("joint", {}, { hsaAllYear: "none" }), ["US.hsaShared", "F8889.8"])).toEqual([["0", "9550"], ["0", "0"]]);
    // "no" is what was asked before "not in any month" was added, "only part of the year": sharing is refused as before.
    expect(rules.questions.get("hsaAllYear")!.options).toEqual(["yes", "no", "none"]);
    expect(rules.questions.get("hsaAllYear")!.optionLabels!.no).toBe("No, only part of the year");
    const part = couple("separate", {}, { hasHsa: false, hsaContributions: "0", hsaAllYear: "no" });
    expect(new Evaluation(rules, part).line("p1", "F8889.8").status).toBe("missing");
    expect(notes(part)).toMatch(/covered for only part of 2025/);
  });

  it("gives someone eligible in no month of 2025 no limit and no $1,000 at 55, and refuses what went in as an excess contribution", () => {
    // Ari (57, family coverage) was never eligible: lines 3 and 7 are 0, and his $3,500 with his employer's $1,500 is an
    // excess, not a dependent's contribution. Bea, eligible, shares nothing with him and keeps her self-only $4,300.
    const input = couple("joint", { hsaAllYear: "none" });
    expect(lines(input, ["US.hsaShared", "F8889.3", "F8889.7", "F8889.8", "F8889.13"])).toEqual([
      ["0", "0", "0", "0", null],
      ["0", "4300", "0", "4300", "3000"],
    ]);
    expect(new Evaluation(rules, input).line("p1", "F8889.13").status).toBe("missing");
    expect(notes(input)).toMatch(/are an excess contribution \(Form 5329\)/);
    expect(notes(input)).not.toMatch(/claimed as a dependent/);
    // Coverage that changed during the year doesn't matter when there was no month of eligibility.
    expect(lines(couple("joint", { hsaAllYear: "none", hsaCoverage: "changed" }), ["F8889.3", "F8889.7"])[0]).toEqual(["0", "0"]);
  });

  it("filing separately with only one return here, asks whether the spouse was eligible too", () => {
    const separate = (answers: Record<string, string | boolean>) =>
      oneW2({ wages: "50000", married: true, answers: { hasHsa: true, hsaContributions: "3000", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaArcherMsa: "no", ...answers } });
    const missing = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.missing.map((each) => each.question);
    expect(missing(separate({}))).toContain("spouseHsaEligible");
    // The spouse's coverage is asked once their eligibility is answered, and their HSA once either has family coverage.
    expect(missing(separate({}))).not.toContain("spouseHsaCoverage");
    expect(missing(separate({ spouseHsaEligible: "yes" }))).toContain("spouseHsaCoverage");
    expect(missing(separate({ spouseHsaEligible: "yes" }))).not.toContain("spouseHasHsa");
    expect(missing(separate({ spouseHsaEligible: "yes", spouseHsaCoverage: "family" }))).toContain("spouseHasHsa");
    expect(new Evaluation(rules, separate({ spouseHsaEligible: "no" })).line("p1", "F8889.8").value?.toString()).toBe("4300");
    expect(new Evaluation(rules, separate({ spouseHsaEligible: "yes", spouseHsaCoverage: "self" })).line("p1", "F8889.8").value?.toString()).toBe("4300");
    // Eligible in no month of 2025, there is no limit to share: the spouse's HSA isn't asked about.
    const never = separate({ hsaAllYear: "none" });
    expect([...new Evaluation(rules, never).result().people[0]!.questions, ...missing(never)]).not.toContain("spouseHsaEligible");
    expect(new Evaluation(rules, never).line("p1", "F8889.8").value?.toString()).toBe("0");
    expect(new Evaluation(rules, never).result().people[0]!.unhandled.join(" ")).toMatch(/are an excess contribution \(Form 5329\)/);
    // Self-only coverage, the spouse's family coverage and an HSA: half the family limit, $4,275, or the share agreed.
    const shared = { spouseHsaEligible: "yes", spouseHsaCoverage: "family", spouseHasHsa: true };
    expect(new Evaluation(rules, separate({ ...shared, hsaAgreedSplit: false })).line("p1", "F8889.8").value?.toString()).toBe("4275");
    expect(new Evaluation(rules, separate({ ...shared, hsaAgreedSplit: true, hsaFamilyShare: "1000" })).line("p1", "F8889.8").value?.toString()).toBe("1000");
    // Sharing, your own eligibility for only part of 2025 is refused all the same.
    const ownPartYear = separate({ ...shared, hsaCoverage: "family", hsaAllYear: "no", hsaAgreedSplit: false });
    expect(new Evaluation(rules, ownPartYear).line("p1", "F8889.13").status).toBe("missing");
    // A spouse who could contribute for only part of 2025: refused, not the whole family limit.
    const partYear = separate({ hsaCoverage: "family", spouseHsaEligible: "part", spouseHasHsa: true, hsaAgreedSplit: false });
    expect(new Evaluation(rules, partYear).line("p1", "F8889.8").status).toBe("missing");
    expect(new Evaluation(rules, partYear).result().people[0]!.unhandled.join(" ")).toMatch(/covered for only part of 2025/);
  });

  it("gives someone who can be claimed as a dependent no deduction", () => {
    // The Figures' scope test: single, 20, claimable, $1,000 into an HSA with self-only coverage.
    const dependent = oneW2({ wages: "15000", birthDate: "2005-02-02", answers: { canBeClaimed: true, hasHsa: true, hsaContributions: "1000", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaArcherMsa: "no" } });
    const evaluation = new Evaluation(rules, dependent);
    expect(evaluation.line("p1", "F8889.8").value?.toString()).toBe("0");
    expect(evaluation.line("p1", "F8889.13").status).toBe("missing");
    expect(evaluation.result().people[0]!.unhandled.join(" ")).toMatch(/can be claimed as a dependent can't deduct HSA contributions/);
    // Covered for only part of the year, the limit is 0 all the same.
    const partYear = oneW2({ wages: "15000", birthDate: "2005-02-02", answers: { canBeClaimed: true, hasHsa: true, hsaContributions: "1000", hsaCoverage: "self", hsaAllYear: "no", hsaNonMedical: "no" } });
    expect(new Evaluation(rules, partYear).line("p1", "F8889.8").value?.toString()).toBe("0");
    // On a joint return, a spouse who can be claimed gets no deduction and shares nothing: the other keeps their own limit.
    const joint = couple("joint", {}, { canBeClaimed: true });
    expect(lines(joint, ["US.hsaShared", "F8889.8"])).toEqual([["0", "9550"], ["0", "0"]]);
    expect(new Evaluation(rules, joint).line("p2", "F8889.13").status).toBe("missing");
    expect(new Evaluation(rules, joint).line("p1", "F8889.13").value?.toString()).toBe("3500");
  });
});

describe("one person's HSA: who has one, money taken out and the $1,000 at 55 (Form 8889, SUG-7232)", () => {
  /** A golden case's input with some of its first person's answers changed, or taken away (undefined). */
  const changed = (name: string, answers: Record<string, string | boolean | undefined>, birthDate?: string) => {
    const input = goldenInput(name);
    const own = input.answers.p1!;
    for (const [id, value] of Object.entries(answers)) {
      if (value === undefined) delete own[id];
      else own[id] = value;
    }
    if (birthDate) input.people[0]!.birthDate = birthDate;
    return input;
  };
  const withBox12W = (input: EngineInput, amount: string) => ({
    ...input,
    slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "12W": amount } } : slip)),
  });
  const lines = (input: EngineInput, ids: string[]) => {
    const evaluation = new Evaluation(rules, input);
    return ids.map((id) => evaluation.line("p1", id).value?.toString() ?? null);
  };
  const status = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).status;
  const person = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!;
  const missing = (input: EngineInput) => person(input).missing.map((each) => each.question);
  const estimates = (input: EngineInput) => person(input).estimates.map((each) => each.question);
  const notes = (input: EngineInput) => person(input).unhandled.join(" ");

  it("asks about the coverage of someone whose only HSA money is in box 12 of a W-2, code W, whatever they said about an HSA (T4)", () => {
    for (const hasHsa of [false, true, undefined]) {
      const input = changed("hsa-payroll-only-single", { hasHsa, hsaCoverage: undefined, hsaAllYear: undefined });
      expect(missing(input)).toEqual(expect.arrayContaining(["hsaCoverage", "hsaAllYear"]));
      // Box 12, code W says there is an HSA: whether there is one isn't asked.
      if (hasHsa === undefined) expect(person(input).questions).not.toContain("hasHsa");
    }
    // Without box 12, code W, "no" is no HSA: nothing else is asked.
    const none = withBox12W(changed("hsa-payroll-only-single", { hasHsa: false, hsaCoverage: undefined, hsaAllYear: undefined }), "0");
    expect(person(none).questions.filter((id) => id.startsWith("hsa"))).toEqual([]);
    expect(lines(none, ["F8889.3", "F8889.8", "F8889.13"])).toEqual(["0", "0", "0"]);
  });

  it("gives someone eligible in no month of 2025 a limit of 0, and refuses their payroll's money as an excess contribution", () => {
    const never = changed("hsa-payroll-only-single", { hsaAllYear: "none" });
    expect(lines(never, ["F8889.3", "F8889.8"])).toEqual(["0", "0"]);
    expect(status(never, "F8889.13")).toBe("missing");
    expect(status(never, "F1040.11a")).toBe("missing");
    expect(notes(never)).toMatch(/your employer's and your payroll's \(W-2 box 12, code W\) included, are an excess contribution \(Form 5329\)/);
    // Part of the year keeps its own refusal.
    expect(notes(changed("hsa-payroll-only-single", { hsaAllYear: "no" }))).toMatch(/HSA eligibility for only part of 2025 is figured with the Line 3 Limitation Chart/);
  });

  it("refuses employer contributions over the limit as an excess contribution, saying so (T1)", () => {
    const over = withBox12W(goldenInput("hsa-payroll-only-single"), "5000");
    expect(lines(over, ["F8889.8", "F8889.9"])).toEqual(["4300", "5000"]);
    expect(status(over, "F8889.13")).toBe("missing");
    expect(status(over, "F1040.11a")).toBe("missing");
    expect(notes(over)).toMatch(/your employer's and your payroll's \(W-2 box 12, code W\) included, are an excess contribution \(Form 5329\)/);
  });

  it("asks everyone with an HSA whether they took money out, and only those who did how much (T5)", () => {
    const dana = changed("hsa-distribution-only-single", { hsaDistributed: undefined, hsaDistributions: undefined, hsaNonMedical: undefined });
    expect(person(dana).questions).toContain("hsaDistributed");
    expect(estimates(dana)).toContain("hsaDistributed");
    expect(person(dana).questions).not.toContain("hsaDistributions");
    // Box 12, code W is an HSA too.
    expect(person(changed("hsa-payroll-only-single", { hsaDistributed: undefined })).questions).toContain("hsaDistributed");
    expect(missing(changed("hsa-distribution-only-single", { hsaDistributions: undefined, hsaNonMedical: undefined }))).toEqual(
      expect.arrayContaining(["hsaDistributions", "hsaNonMedical"]),
    );
  });

  it("doesn't ask about coverage when nothing was put in for 2025, only taken out (T6)", () => {
    const dana = goldenInput("hsa-distribution-only-single");
    const asked = [...missing(dana), ...estimates(dana), ...person(dana).questions];
    expect(asked).not.toContain("hsaCoverage");
    expect(asked).not.toContain("hsaAllYear");
  });

  it("refuses money taken out not for qualified medical expenses, with nothing put in, and the return isn't complete (T2)", () => {
    const dana = changed("hsa-distribution-only-single", { hsaNonMedical: "yes" });
    expect(status(dana, "F8889.13")).toBe("missing");
    expect(status(dana, "F8889.15")).toBe("missing");
    expect(status(dana, "F1040.11a")).toBe("missing");
    expect(notes(dana)).toMatch(
      /HSA money not spent on qualified medical expenses is taxed on Form 8889, Part II, with 20% more unless an exception applies, which this app doesn't work out yet/,
    );
  });

  it("puts the $1,000 at 55 or older on line 3 when unmarried, at 55 and not at 54 (T7, T8, PR #65's F14)", () => {
    // 55 at the end of 2025.
    expect(lines(changed("hsa-single-catch-up-line-3", {}, "1970-06-15"), ["F8889.3", "F8889.7", "F8889.8"])).toEqual(["5300", "0", "5300"]);
    // 54 at the end of 2025, $3,000 put in.
    expect(lines(changed("hsa-single-catch-up-line-3", { hsaContributions: "3000" }, "1971-06-15"), ["F8889.3", "F8889.7", "F8889.8", "F8889.13"])).toEqual([
      "4300",
      "0",
      "4300",
      "3000",
    ]);
  });

  it("puts a married person's $1,000 on line 3 with self-only coverage, and on line 7 with family coverage (T12)", () => {
    const couple = (p1: Record<string, string | boolean>) => {
      const input = goldenInput("hsa-joint-family-and-self-only");
      Object.assign(input.answers.p1!, p1);
      return input;
    };
    // Ari, 57, self-only, and Bea self-only: nothing shared, the $1,000 on line 3.
    expect(lines(couple({ hsaCoverage: "self" }), ["F8889.3", "F8889.7", "F8889.8"])).toEqual(["5300", "0", "5300"]);
    // Ari with family coverage: line 7, as before.
    expect(lines(couple({}), ["F8889.3", "F8889.7", "F8889.8"])).toEqual(["8550", "1000", "5275"]);
  });

  it("refuses coverage that changed between self-only and family during 2025 (T14)", () => {
    const changedCoverage = changed("hsa-single-catch-up-line-3", { hsaCoverage: "changed" });
    expect(status(changedCoverage, "F8889.13")).toBe("missing");
    expect(notes(changedCoverage)).toMatch(/changed between self-only and family during 2025/);
  });

  it("refuses the HSA cases this app doesn't work out when asked about them, even with nothing put in (T14)", () => {
    for (const name of ["hsa-payroll-only-single", "hsa-distribution-only-single", "hsa-single-catch-up-line-3"]) {
      const other = changed(name, { hsaOtherCases: "yes" });
      expect(status(other, "F8889.13"), name).toBe("missing");
      expect(notes(other), name).toMatch(/Employer Contribution Worksheet.*IRA.*earlier years.*last-month rule/);
    }
    expect(person(goldenInput("hsa-payroll-only-single")).questions).toContain("hsaOtherCases");
  });
});

describe("head of household through a parent elsewhere, and a child of parents who live apart (SUG-8914 A4 and A5)", () => {
  const evaluate = (input: EngineInput) => new Evaluation(rules, input);
  const line = (input: EngineInput, id: string, who = "p1") => evaluate(input).line(who, id).value?.toString();

  it("gives no dependent when the parents together paid half of their child's support or less (figures, SUG-8915: not a golden case)", () => {
    const input = goldenInput("noncustodial-child-form-8332");
    Object.assign(input.family.dependants[0]!.answers!, { supportedByYou: false, parentsSupport: false, multipleSupport: false });
    expect([line(input, "DEP.releasedToYou", "d1"), line(input, "DEP.dependent", "d1")]).toEqual(["0", "0"]);
    expect([line(input, "F1040.19"), line(input, "F1040.34")]).toEqual(["0", "1165"]);
    // With the parents' support over half, the release holds again, without you paying over half yourself.
    Object.assign(input.family.dependants[0]!.answers!, { parentsSupport: true });
    expect([line(input, "DEP.releasedToYou", "d1"), line(input, "F1040.19"), line(input, "F1040.34")]).toEqual(["1", "2200", "3365"]);
  });

  it("asks about a parent elsewhere whether they are your father or mother, then about the cost of their home, never your own home's", () => {
    const parent = (answers: Record<string, string | boolean>, birthDate = "1950-05-05") => {
      // Whether you paid over half the cost of your own home isn't answered: it is asked only when it decides.
      const input = oneW2({ taxable: "40000", hoh: true });
      delete input.answers.p1!.paidHalfOfHome;
      input.family.dependants[0] = {
        id: "d0",
        name: "Pat",
        birthDate,
        answers: { relationship: "parent", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, grossIncome: "0", supportedByYou: true, ...answers },
      };
      const evaluation = evaluate(input);
      return { result: evaluation.result(), hoh: evaluation.line("p1", "US.hoh").value?.toString() };
    };
    const missingOf = ({ result }: ReturnType<typeof parent>) => [...result.people[0]!.missing, ...result.dependants[0]!.missing].map((item) => item.question);
    expect(missingOf(parent({ monthsWithYou: "0" }))).toEqual(["parentKind"]);
    expect(missingOf(parent({ monthsWithYou: "0", parentKind: "fatherMother" }))).toEqual(["paidHalfOfParentHome"]);
    expect(parent({ monthsWithYou: "0", parentKind: "fatherMother", paidHalfOfParentHome: true }).hoh).toBe("1");
    expect(parent({ monthsWithYou: "0", parentKind: "fatherMother", paidHalfOfParentHome: false }).hoh).toBe("0");
    // A grandparent or stepparent elsewhere: the cost of their home isn't asked, and they don't make you head of household.
    for (const parentKind of ["ancestor", "stepparent"]) {
      const grandparent = parent({ monthsWithYou: "0", parentKind });
      expect([missingOf(grandparent), grandparent.hoh], parentKind).toEqual([[], "0"]);
    }
    // A parent with you more than half the year goes through your own home (Test 2): the cost of theirs isn't asked.
    expect(missingOf(parent({ monthsWithYou: "8" }))).toEqual(["parentKind"]);
    expect(missingOf(parent({ monthsWithYou: "8", parentKind: "fatherMother" }))).toEqual(["paidHalfOfHome"]);
    // Until they are known to be your qualifying relative, neither your home nor theirs is asked about.
    const noIncome = oneW2({ taxable: "40000", hoh: true });
    delete noIncome.answers.p1!.paidHalfOfHome;
    noIncome.family.dependants[0] = {
      id: "d0",
      name: "Pat",
      birthDate: "1950-05-05",
      answers: { relationship: "parent", monthsWithYou: "0", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, supportedByYou: true },
    };
    const income = evaluate(noIncome).result();
    expect([...income.people[0]!.missing, ...income.dependants[0]!.missing].map((item) => item.question)).toEqual(["grossIncome"]);
    // A parent is never asked about disability or someone else's qualifying child.
    const questions = parent({ monthsWithYou: "0", parentKind: "fatherMother", paidHalfOfParentHome: false }).result.dependants[0]!.questions;
    expect(questions).not.toContain("disabled");
    expect(questions).not.toContain("livedWithOther");
  });

  it("asks your child who lived with you half the year or less about a release to you, and only then about its conditions", () => {
    const child = (answers: Record<string, string | boolean>) => {
      const input = oneW2({ taxable: "40000", hoh: true });
      input.family.dependants[0] = {
        id: "d0",
        name: "Mia",
        birthDate: "2017-04-04",
        answers: { relationship: "child", monthsWithYou: "3", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, grossIncome: "0", placedInYear: "no", ...answers },
      };
      return evaluate(input).result().dependants[0]!;
    };
    const missingOf = (answers: Record<string, string | boolean>) => child(answers).missing.map((item) => item.question);
    // First whether they were adopted or placed with you in 2025, which can make them your qualifying child (SUG-8925
    // §B6.2): then no release is asked about.
    const unasked = oneW2({ taxable: "40000", hoh: true });
    unasked.family.dependants[0] = { id: "d0", name: "Mia", birthDate: "2017-04-04", answers: { relationship: "child", monthsWithYou: "3", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, grossIncome: "0", supportedByYou: true } };
    expect(evaluate(unasked).result().dependants[0]!.missing.map((item) => item.question)).toEqual(["placedInYear"]);
    expect(missingOf({ supportedByYou: true, placedInYear: "moreThanHalf", releasedToOther: false })).toEqual([]);
    expect(missingOf({ supportedByYou: true })).toEqual(["releasedToYou"]);
    expect(missingOf({ supportedByYou: true, releasedToYou: "form8332" })).toEqual(["parentsApart", "parentsCustody"]);
    // The parents' support is asked only when you didn't pay over half yourself.
    expect(missingOf({ supportedByYou: false, releasedToYou: "form8332", parentsApart: true, parentsCustody: true })).toEqual(["parentsSupport"]);
    expect(missingOf({ supportedByYou: true, releasedToYou: "form8332", parentsApart: true, parentsCustody: true })).toEqual([]);
    expect(missingOf({ releasedToYou: "form8332", parentsApart: true, parentsCustody: true })).toEqual(["supportedByYou"]);
    // No release: whether they are someone else's qualifying child, then (they aren't) whether you released them.
    expect(missingOf({ supportedByYou: true, releasedToYou: "no" })).toEqual(["livedWithOther"]);
    expect(missingOf({ supportedByYou: true, releasedToYou: "no", livedWithOther: "no" })).toEqual(["releasedToOther"]);
    expect(missingOf({ supportedByYou: true, releasedToYou: "no", livedWithOther: "taxpayer" })).toEqual([]);
    // A foster child is never asked about a release.
    const foster = child({ relationship: "foster", supportedByYou: true, livedWithOther: "no" });
    expect(foster.questions).not.toContain("releasedToYou");
    expect(foster.questions).not.toContain("releasedToOther");
  });

  it("makes you head of household through a grandparent who lived with you until they died, entered as the months' help says", () => {
    // Pub. 501, Death or birth: more than half of the part of the year they were alive. Entered as their 3 actual
    // months, Test 2 fails (and a grandparent can't take Test 1); entered as 7, it holds.
    const input = goldenInput("hoh-grandparent-with-you");
    const grandparent = input.family.dependants[0]!.answers!;
    expect(grandparent.relationship).toBe("parent");
    grandparent.monthsWithYou = "7";
    expect([line(input, "US.hoh"), line(input, "DEP.withYouAllYear", "d1")]).toEqual(["1", "0"]);
    grandparent.monthsWithYou = "3";
    expect(line(input, "US.hoh")).toBe("0");
  });

  it("words the release questions for a joint return, where the child's parent may be your spouse, with the custodial parent's nights", () => {
    const question = (id: string) => rules.questions.get(id)!;
    const released = question("releasedToYou");
    expect(released.help).toMatch(/^You must be their parent by birth or adoption, or, filing jointly, your spouse must be: a stepparent or foster parent can't be released to\./);
    expect(released.help).toContain("The release must be signed by their other parent, name their parent on your return, cover 2025");
    expect(released.help).toContain("filing separately, only the return of the parent the release names");
    expect(released.optionLabels!.pre1985).toBe("Yes, in a decree or agreement before 1985, and you or your spouse paid $600 or more for them");
    const away = question("releasedToOther");
    expect(away.ask).toBe("You, or your spouse filing jointly, released the claim to them to their other parent for 2025");
    expect(away.help).toContain("You, or your spouse filing jointly, are their parent by birth or adoption and their custodial parent");
    expect(away.help).toContain("a stepparent's signature releases nothing");
    expect(away.help).toContain("unless you file jointly, make you head of household");
    // Both sides define the custodial parent by the same nights: the parent who works at night, the year of separation,
    // a night in a parent's company only away from both homes, and none after emancipation.
    for (const help of [released.help!, away.help!]) {
      expect(help).toContain("A parent who works at night is the custodial parent if, because of that work, the child lives more days, but not nights, with them");
      expect(help).toContain("if their parents divorced or separated during 2025 and they had lived with both of them before, count only the nights after it");
      expect(help).toContain("or in that parent's company when the child sleeps at neither parent's home");
      expect(help).toContain("nights after the child is emancipated under state law count for neither");
    }
    expect(question("parentsApart").ask).toBe(
      "Their parents were divorced or legally separated, separated under a written agreement, or lived apart all of the last 6 months of 2025",
    );
    expect(question("parentsCustody").ask).toBe("In the custody of one or both of their parents for more than half of 2025");
    expect(question("parentsSupport").ask).toBe("Their parents together paid over half of their support in 2025");
    expect(question("parentsSupport").help).toContain("what you and your spouse paid counts for their parent on your return");
    for (const id of ["releasedToYou", "parentsApart", "parentsCustody", "parentsSupport", "releasedToOther"]) {
      expect(`${question(id).ask} ${question(id).help}`, id).not.toMatch(/\bYou and their other parent\b|\bthe two of you\b|\byour release\b/);
    }
  });

  it("asks about your release only of your own qualifying child, and keeps head of household and the EIC when you released them", () => {
    const input = goldenInput("custodial-parent-released");
    expect([line(input, "US.hoh"), line(input, "DEP.dependent", "d1"), line(input, "S8812.4"), line(input, "F1040.27a")]).toEqual(["1", "0", "0", "3261"]);
    delete input.family.dependants[0]!.answers!.releasedToOther;
    expect(evaluate(input).result().dependants[0]!.missing.map((item) => item.question)).toEqual(["releasedToOther"]);
    // A foster child who lived with you all year is your qualifying child, but not one you could release.
    input.family.dependants[0]!.answers!.relationship = "foster";
    expect(evaluate(input).result().dependants[0]!.questions).not.toContain("releasedToOther");
  });
});

describe("filing status where the person qualifies (SUG-8914 A1, A2, A3 and A6)", () => {
  const evaluate = (input: EngineInput) => new Evaluation(rules, input);
  const lines = (input: EngineInput, ids: string[], who = "p1") => {
    const evaluation = evaluate(input);
    return Object.fromEntries(ids.map((id) => [id, evaluation.line(who, id).value?.toString() ?? null]));
  };
  const questions = (input: EngineInput) => {
    const result = evaluate(input).result();
    return { you: result.people[0]!.questions, dependant: result.dependants[0]?.questions ?? [] };
  };

  it("keeps married filing separately for someone who can be claimed, who lived apart and released their child (figures, SUG-8917 §2.8)", () => {
    // Someone who can be claimed is entitled to no deduction under section 151 (152(b)(1)), which a release to the other
    // parent ("but for section 152(e)") doesn't change: no married persons who live apart, so no head of household.
    const input = goldenInput("hoh-married-lived-apart-released");
    expect(lines(input, ["US.livingApart", "US.hoh", "US.separate"])).toEqual({ "US.livingApart": "1", "US.hoh": "1", "US.separate": "0" });
    input.answers.p1!.canBeClaimed = true; input.answers.p1!.claimerRefundOnly = false;
    expect(lines(input, ["US.livingApart", "US.considerUnmarried", "US.hoh", "US.separate"])).toEqual({
      "US.livingApart": "0",
      "US.considerUnmarried": "0",
      "US.hoh": "0",
      "US.separate": "1",
    });
    expect(lines(input, ["DEP.apartChild"], "d1")).toEqual({ "DEP.apartChild": "0" });
  });

  it("asks a married person filing separately in the United States about a nonresident-alien spouse, then living apart, only with someone who could qualify them", () => {
    const base = goldenInput("hoh-married-lived-apart");
    const without = (keys: string[]) => {
      const input = structuredClone(base);
      for (const key of keys) delete input.answers.p1![key];
      return input;
    };
    // The spouse's status first: a nonresident alien at any time makes you considered unmarried, wherever you live.
    expect(evaluate(without(["spouseNonresidentAlien", "livedApartLastSixMonths"])).result().people[0]!.missing.map((item) => item.question)).toEqual(["spouseNonresidentAlien"]);
    expect(evaluate(without(["livedApartLastSixMonths"])).result().people[0]!.missing.map((item) => item.question)).toEqual(["livedApartLastSixMonths"]);
    const nra = without(["livedApartLastSixMonths"]);
    nra.answers.p1!.spouseNonresidentAlien = true;
    expect(lines(nra, ["US.considerUnmarried", "US.hoh"])).toEqual({ "US.considerUnmarried": "1", "US.hoh": "1" });
    // With no one who could make them head of household, neither is asked.
    const alone = without(["spouseNonresidentAlien", "livedApartLastSixMonths"]);
    alone.family.dependants = [];
    expect(questions(alone).you).not.toContain("spouseNonresidentAlien");
    expect(questions(alone).you).not.toContain("livedApartLastSixMonths");
    expect(lines(alone, ["US.separate"])).toEqual({ "US.separate": "1" });
  });

  it("asks whether a dependant lives in Canada or Mexico only when they aren't a U.S. citizen, national or resident alien, and whether a child is married only when it decides", () => {
    const stepchild = goldenInput("hoh-canadian-stepchild");
    expect(questions(stepchild).dependant).toEqual(expect.arrayContaining(["residentCanadaMexico", "childMarried"]));
    // A U.S. citizen with a social security number: neither.
    const citizen = goldenInput("hoh-married-lived-apart");
    expect(questions(citizen).dependant).not.toContain("residentCanadaMexico");
    expect(questions(citizen).dependant).not.toContain("childMarried");
    // A married child who fails the citizen test doesn't qualify (26 USC §2(b)(1)(A)(i)); unmarried, they do.
    const married = goldenInput("hoh-married-child-fails-citizen-test");
    expect(lines(married, ["US.hoh"])).toEqual({ "US.hoh": "0" });
    married.family.dependants[0]!.answers!.childMarried = false;
    expect(lines(married, ["US.hoh"])).toEqual({ "US.hoh": "1" });
    // A resident of Canada is a dependent for head of household, but not for the credit for other dependents.
    expect(lines(stepchild, ["DEP.dependent", "DEP.odcDependent", "DEP.listed", "DEP.hohNotDependent"], "d1")).toEqual({
      "DEP.dependent": "1",
      "DEP.odcDependent": "0",
      "DEP.listed": "0",
      "DEP.hohNotDependent": "1",
    });
  });

  it("asks a qualifying surviving spouse whether they could have filed jointly for the year of death, once the spouse died in 2023 or 2024", () => {
    const input = goldenInput("qss-child-gross-income");
    delete input.answers.p1!.couldFileJointlyYearOfDeath;
    expect(evaluate(input).result().people[0]!.estimates.map((item) => item.question)).toEqual(["couldFileJointlyYearOfDeath"]);
    input.answers.p1!.spouseDiedIn2023Or2024 = false;
    expect(questions(input).you).not.toContain("couldFileJointlyYearOfDeath");
    // With no child or stepchild who could make them a qualifying surviving spouse, it can't decide anything.
    const alone = goldenInput("qss-child-gross-income");
    delete alone.answers.p1!.couldFileJointlyYearOfDeath;
    alone.family.dependants = [];
    expect(questions(alone).you).not.toContain("couldFileJointlyYearOfDeath");
    expect(lines(alone, ["US.qss"])).toEqual({ "US.qss": "0" });
  });

  it("asks a qualifying surviving spouse's child's number last, once the other conditions hold", () => {
    // The son of 22 isn't a dependent (his income), so only qualifying surviving spouse reads his number: not asked when
    // the widower couldn't have filed jointly, or didn't pay over half the cost of the home.
    for (const answers of [{ couldFileJointlyYearOfDeath: false }, { paidHalfOfHome: false }]) {
      const input = goldenInput("qss-child-gross-income");
      Object.assign(input.answers.p1!, answers);
      delete input.family.dependants[0]!.answers!.hasSSN;
      expect(questions(input).dependant, JSON.stringify(answers)).not.toContain("hasSSN");
      expect(lines(input, ["US.qss", "US.single"]), JSON.stringify(answers)).toEqual({ "US.qss": "0", "US.single": "1" });
    }
    const asked = goldenInput("qss-child-gross-income");
    delete asked.family.dependants[0]!.answers!.hasSSN;
    expect(questions(asked).dependant).toContain("hasSSN");
  });

  it("takes an ITIN applied for with Form W-7 for a qualifying surviving spouse's child only when the child is listed as a dependent", () => {
    // An ITIN isn't assigned for a qualifying surviving spouse's child who isn't claimed as a dependent on the return
    // (Instructions for Form W-7, Allowable tax benefit): the son of 22 with $8,000 of income isn't one.
    // Only a number already issued counts for them, each answer named as DEP.hasTin names its own.
    const adult = goldenInput("qss-child-gross-income");
    Object.assign(adult.family.dependants[0]!.answers!, { hasSSN: false });
    const qss = (dependantTin: string) => {
      adult.family.dependants[0]!.answers!.dependantTin = dependantTin;
      return lines(adult, ["US.qss"])["US.qss"];
    };
    expect(["ssn", "itin", "renewing", "applying", "atin", "none"].map(qss)).toEqual(["1", "1", "0", "0", "1", "0"]);
    // A son of 10, a dependent listed on the return with Form W-7 attached: qualifying surviving spouse, and the W-7.
    const young = goldenInput("qualifying-surviving-spouse");
    Object.assign(young.family.dependants[0]!.answers!, { hasSSN: false, dependantTin: "applying" });
    expect(lines(young, ["US.qss"])).toEqual({ "US.qss": "1" });
    expect(lines(young, ["DEP.w7"], young.family.dependants[0]!.id)).toEqual({ "DEP.w7": "1" });
  });

  it("doesn't ask for the number of a child you released to their other parent to make you head of household", () => {
    const input = goldenInput("custodial-parent-released");
    const child = input.family.dependants[0]!;
    delete child.answers!.hasSSN;
    const evaluation = evaluate(input);
    expect(evaluation.line("p1", "US.hoh").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "US.hoh").status).toBe("complete");
  });

  it("asks for the earned income of a spouse prepared here who wasn't a resident all year, rather than counting their pay abroad (Form 2441, line 19)", () => {
    // Married filing separately, living together, both returns here: the spouse, a nonresident alien living in Canada
    // (whose own return this app refuses), had $30,000 of Canadian wages, which aren't part of their U.S. gross income.
    const input = goldenInput("care-married-hoh-benefits");
    input.people[0]!.province = "FL";
    input.answers.p1!.livedAbroadPartYear = false;
    input.people.push({ id: "p2", name: "Robin", role: "spouse", birthDate: "1990-04-04", province: "ABROAD", residentAllYear: false });
    input.answers.p2 = { ...input.answers.p1, hasWages: false, hasCanadianIncome: true, canadianWages: "30000" };
    input.answers.p1!.careSpouseEarned = "0";
    expect(lines(input, ["US.separate", "US.careUnmarried", "F2441.19", "F2441.25", "F1040.1e"])).toEqual({
      "US.separate": "1",
      "US.careUnmarried": "0",
      "F2441.19": "0",
      "F2441.25": "0",
      "F1040.1e": "3000",
    });
    expect(lines(input, ["US.ownEarned"], "p2")).toEqual({ "US.ownEarned": "30000" });
    // A spouse who was a resident all year: their own earned income, as before.
    input.people[1]!.residentAllYear = true;
    input.people[1]!.province = "FL";
    input.slips.push({ id: "s", person: "p2", type: "W2", issuer: "Initech", boxes: { 1: "20000", 2: "0", 5: "20000", 6: "290" } });
    input.answers.p2!.hasWages = true;
    expect(lines(input, ["F2441.19"])).toEqual({ "F2441.19": "20000" });
  });
});

// Incident SUG-8924, Fix A (figures, SUG-8925): the qualifying child's age test, younger than you, and the questions the
// earned income credit's steps add, each asked only where it decides. The golden cases kids-*.json and eic-*.json hold
// the amounts; these hold the edges.
describe("the earned income credit's steps and the qualifying child (SUG-8924, Fix A)", () => {
  const evaluate = (input: EngineInput) => new Evaluation(rules, input);
  const line = (input: EngineInput, id: string, who = "d0") => evaluate(input).line(who, id).value?.toString();
  /** A brother or sister born on `birthDate` who lived with you all year, with no income, and the answers given. */
  const sibling = (birthDate: string, answers: Record<string, string | boolean>, options: Parameters<typeof oneW2>[0] = {}) => {
    const input = oneW2({ wages: "15000", birthDate: "2005-06-01", hoh: true, ...options });
    input.family.dependants[0] = {
      id: "d0",
      name: "Sam",
      birthDate,
      answers: { relationship: "sibling", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, grossIncome: "0", supportedByYou: true, livedWithOther: "no", ...answers },
    };
    return input;
  };

  it("counts a qualifying child only when born after you, or after either spouse filing jointly, unless disabled", () => {
    // You were born on June 1, 2005; a student brother of 20 born the same day isn't younger, one born a day later is.
    expect(line(sibling("2005-06-01", { fullTimeStudent: true, disabled: false }), "DEP.ageTest")).toBe("0");
    expect(line(sibling("2005-06-02", { fullTimeStudent: true }), "DEP.ageTest")).toBe("1");
    expect(line(sibling("2005-05-31", { fullTimeStudent: true, disabled: false }), "DEP.ageTest")).toBe("0");
    // Filing jointly, younger than your spouse (born 1991) is enough; filing separately, it isn't.
    const older = { fullTimeStudent: true, disabled: false };
    expect(line(sibling("2003-03-03", older, { joint: true }), "DEP.ageTest")).toBe("1");
    expect(line(sibling("2003-03-03", older, { married: true }), "DEP.ageTest")).toBe("0");
    // Permanently and totally disabled: no younger test, at any age.
    expect(line(sibling("2003-03-03", { disabled: true }), "DEP.ageTest")).toBe("1");
    expect(line(sibling("1980-03-03", { disabled: true }), "DEP.ageTest")).toBe("1");
    // Under 19 and not younger: only disability counts, and whether they are a student isn't asked.
    const teen = sibling("2007-06-06", { disabled: false }, { birthDate: "2008-01-01" });
    expect(line(teen, "DEP.ageTest")).toBe("0");
    expect(evaluate(teen).result().dependants[0]!.questions).not.toContain("fullTimeStudent");
    // The age band without the younger test is still met, for whether they could be someone else's qualifying child.
    expect(line(sibling("2005-06-01", older), "DEP.ageBand")).toBe("1");
  });

  it("changes the readers of the age test only for someone not younger than you: a qualifying relative instead", () => {
    const younger = sibling("2007-02-02", { fullTimeStudent: true });
    const notYounger = sibling("2004-03-03", { fullTimeStudent: true, disabled: false });
    const ids = ["DEP.qualifyingChild", "DEP.qualifyingRelative", "DEP.dependent", "DEP.ctcChild", "DEP.odcDependent", "DEP.hohQualifying", "DEP.careDependant", "DEP.esccChild", "DEP.calEitcChild", "DEP.eicQualifyingChild"];
    expect(ids.map((id) => line(younger, id))).toEqual(["1", "0", "1", "0", "1", "1", "1", "0", "1", "1"]);
    // Still a dependent for the care credit's qualifying person (DEP.careDependant), as a qualifying relative.
    expect(ids.map((id) => line(notYounger, id))).toEqual(["0", "1", "1", "0", "1", "1", "1", "0", "0", "0"]);
    // Head of household through the brother as a qualifying relative, and no earned income credit at 20 (Step 4,
    // question 2), with line 27c checked (decision O5).
    expect(["US.hoh", "F1040.27a", "US.eic27c"].map((id) => line(notYounger, id, "p1"))).toEqual(["1", "0", "1"]);
  });

  it("asks whether you could be someone else's qualifying child last, never filing jointly, and only where it decides", () => {
    const without = (input: EngineInput) => {
      delete input.answers.p1!.qualifyingChildOfOther;
      return input;
    };
    // With a qualifying child, single: asked once the other conditions are met.
    const child = without(oneW2({ wages: "20000", hoh: true }));
    expect(evaluate(child).result().people[0]!.missing.map((item) => item.question)).toEqual(["qualifyingChildOfOther"]);
    // Over the credit's income limit, or filing jointly: never asked.
    expect(evaluate(without(oneW2({ wages: "60000", hoh: true }))).result().people[0]!.questions).not.toContain("qualifyingChildOfOther");
    const joint = oneW2({ wages: "20000", joint: true, dependants: 1 });
    expect(evaluate(joint).result().people.flatMap((person) => person.questions)).not.toContain("qualifyingChildOfOther");
    expect(line(joint, "F1040.27a", "p1")).toBe("4328");
    // Without a qualifying child, under 25: the age test stops it first.
    expect(evaluate(without(oneW2({ wages: "9000", birthDate: "2002-01-02" }))).result().people[0]!.questions).not.toContain("qualifyingChildOfOther");
    // The answers: someone else's qualifying child gets no credit, unless that person files only to get tax back.
    expect(line(oneW2({ wages: "20000", hoh: true, answers: { qualifyingChildOfOther: "taxpayer" } }), "F1040.27a", "p1")).toBe("0");
    expect(line(oneW2({ wages: "20000", hoh: true, answers: { qualifyingChildOfOther: "refundOnly" } }), "F1040.27a", "p1")).toBe("4328");
  });

  it("bars someone who can be claimed only without a qualifying child, unless the person who can claim them files only for a refund", () => {
    // A claimable filer with a qualifying child is asked about the person who can claim them for the dependants only
    // (incident SUG-9532): the credit is the same either way.
    const parent = (claimerRefundOnly?: boolean) =>
      oneW2({ wages: "5000", hoh: true, answers: { canBeClaimed: true, ...(claimerRefundOnly === undefined ? {} : { claimerRefundOnly }) } });
    expect(evaluate(parent()).result().people[0]!.missing.map((item) => item.question)).toContain("claimerRefundOnly");
    expect([line(parent(false), "F1040.27a", "p1"), line(parent(true), "F1040.27a", "p1")]).toEqual(["1709", "1709"]);
    // Without one, at 30: asked, and it decides.
    const alone = oneW2({ wages: "4000", answers: { canBeClaimed: true } });
    expect(evaluate(alone).result().people[0]!.missing.map((item) => item.question)).toEqual(["claimerRefundOnly"]);
    expect(line(oneW2({ wages: "4000", answers: { canBeClaimed: true, claimerRefundOnly: true } }), "F1040.27a", "p1")).toBe("308");
    expect(line(oneW2({ wages: "4000", answers: { canBeClaimed: true, claimerRefundOnly: false } }), "F1040.27a", "p1")).toBe("0");
    // Filing jointly, a couple someone can claim gets no credit, and isn't asked (decision O2).
    const joint = oneW2({ wages: "4000", joint: true, answers: { canBeClaimed: true } });
    expect(evaluate(joint).result().people.flatMap((person) => person.questions)).not.toContain("claimerRefundOnly");
    expect(line(joint, "F1040.27a", "p1")).toBe("0");
  });

  it("asks a married person filing separately about a written separation agreement only with a qualifying child, after living apart", () => {
    const separate = (answers: Record<string, string | boolean>, dependants = 1) =>
      oneW2({ wages: "20000", married: true, dependants, answers: { spouseNonresidentAlien: false, paidHalfOfHome: false, livedApartAllYear: false, separateSpouseBoxes: false, ...answers } });
    expect(evaluate(separate({ livedApartLastSixMonths: false })).result().people[0]!.missing.map((item) => item.question)).toEqual(["legalSeparationApart"]);
    expect(evaluate(separate({ livedApartLastSixMonths: true })).result().people[0]!.questions).not.toContain("legalSeparationApart");
    expect(evaluate(separate({ livedApartLastSixMonths: false }, 0)).result().people[0]!.questions).not.toContain("legalSeparationApart");
    expect(line(separate({ livedApartLastSixMonths: false, legalSeparationApart: true }), "F1040.27a", "p1")).toBe("4328");
    expect(line(separate({ livedApartLastSixMonths: false, legalSeparationApart: false }), "F1040.27a", "p1")).toBe("0");
  });

  it("asks about an adoption or a placement only of someone related as a qualifying child can be, with 6 months or less", () => {
    const placed = (relationship: string, months: string) => {
      const input = oneW2({ wages: "30000", hoh: true });
      input.family.dependants[0] = { ...input.family.dependants[0]!, answers: { ...input.family.dependants[0]!.answers, relationship, monthsWithYou: months, supportedByYou: true, grossIncome: "0" } };
      return evaluate(input).result().dependants[0]!.questions;
    };
    expect(placed("child", "5")).toContain("placedInYear");
    expect(placed("foster", "4")).toContain("placedInYear");
    expect(placed("child", "7")).not.toContain("placedInYear");
    expect(placed("parent", "5")).not.toContain("placedInYear");
    // More than half the time since makes them a qualifying child, and all of it as having lived with you all year (O9).
    const months = (answer: string) => {
      const input = oneW2({ wages: "30000", hoh: true });
      input.family.dependants[0] = { ...input.family.dependants[0]!, answers: { ...input.family.dependants[0]!.answers, monthsWithYou: "5", placedInYear: answer } };
      return ["DEP.livedHalfYear", "DEP.qualifyingChild", "DEP.withYouAllYear"].map((id) => line(input, id));
    };
    expect(months("entireTime")).toEqual(["1", "1", "1"]);
    expect(months("moreThanHalf")).toEqual(["1", "1", "0"]);
    expect(months("halfOrLess")).toEqual(["0", "0", "0"]);
    // A baby born in January and adopted in September, in your home the entire time since: all of the year too, which
    // the birth's own rule (every month since the birth) doesn't give.
    const baby = oneW2({ wages: "40000", hoh: true, maritalStatus: "widowed", answers: { spouseDiedIn2025: false, spouseDiedIn2023Or2024: true, couldFileJointlyYearOfDeath: true } });
    baby.family.dependants[0] = { ...baby.family.dependants[0]!, birthDate: "2025-01-10", answers: { ...baby.family.dependants[0]!.answers, monthsWithYou: "4", placedInYear: "entireTime" } };
    expect(["DEP.livedHalfYear", "DEP.withYouAllYear"].map((id) => line(baby, id))).toEqual(["1", "1"]);
    expect(line(baby, "US.qss", "p1")).toBe("1");
  });

  it("compares a dependant claimed on the spouse's separate return with the spouse's birth date", () => {
    // Married filing separately, both returns here: you were born in 2004 and your spouse in 2006; a student brother of
    // 20 born in 2005 is younger than you, not than your spouse.
    const couple = goldenInput("kids-mfs-self-only");
    couple.people[0]!.birthDate = "2004-01-01";
    couple.people[1]!.birthDate = "2006-01-01";
    const brother = (claimedBy: string) => {
      const input = structuredClone(couple);
      input.family.dependants[0] = {
        id: "d1",
        name: "Sam",
        birthDate: "2005-01-01",
        claimedBy,
        answers: { relationship: "sibling", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, fullTimeStudent: true, disabled: false },
      };
      return input;
    };
    expect(line(brother("p1"), "DEP.ageTest", "d1")).toBe("1");
    expect(line(brother("p2"), "DEP.ageTest", "d1")).toBe("0");
  });
});

describe("line 27c left blank where the line 27a instructions stop the credit without checking it, in 2025 and 2026 (PR #127's F12, SUG-11341)", () => {
  // US.eic27c (eic.yaml), which 2026 inherits. Each case meets every test the instructions take before the one it is
  // about, so that test alone stops the credit; its control differs only in that fact, and a later step then checks the
  // box. A case fails if its test checks the box, or if the test is left out.
  const rules2026 = rulesFor("us", 2026)!;
  /** Lines of the person preparing, with 2025's rules and with 2026's. */
  const inBothYears = (input: EngineInput, ids: string[]) =>
    [rules, rules2026].map((set) => {
      const evaluation = new Evaluation(set, { ...input, year: set.year });
      return ids.map((id) => evaluation.line("p1", id).value?.toString());
    });
  const lines27 = (input: EngineInput) => inBothYears(input, ["F1040.27a", "US.eic27c"]);
  const BLANK = [["0", "0"], ["0", "0"]];
  const CHECKED = [["0", "1"], ["0", "1"]];

  it("leaves it blank filing Form 2555: \"Are you filing Form 2555 (relating to foreign earned income)? Yes. You can't take the credit.\" (Step 1, question 3)", () => {
    // A U.S. citizen of 46 (47 in 2026), single, a bona fide resident of Canada all year, whose only income is $12,000
    // of Canadian wages: AGI is under the limit, with a valid SSN, and all of the wages are excluded on Form 2555.
    const abroad = (exclude: boolean) => {
      const input = goldenInput("abroad-feie-hoh");
      input.family.dependants = [];
      input.answers.p1 = { ...input.answers.p1, canadianWages: "12000", canadianWagesTax: "0", canadianInterest: "0", canadianInvestmentTax: "0", claimForeignExclusion: exclude };
      return input;
    };
    expect(lines27(abroad(true))).toEqual(BLANK);
    // Not excluded, the credit stops at Step 4, question 3, which checks the box: their main home wasn't in the United
    // States for more than half of the year.
    expect(lines27(abroad(false))).toEqual(CHECKED);
  });

  it("leaves it blank with investment income over the limit: \"Is your investment income more than $11,950? Yes.\" and \"Are you filing Form 4797 (relating to sales of business property)? No. You can't take the credit.\" (Step 2, questions 2 and 3)", () => {
    // Someone of 67 (68 in 2026) with $4,000 of wages and $12,500 of interest: AGI of $16,500 is under the limit
    // without a child ($19,104; $19,540 in 2026), with a valid SSN and no Form 2555, and the interest is over the limit
    // ($11,950; $12,200 in 2026). Taxi files no Form 4797.
    const retired = (interest: string) => oneW2({ wages: "4000", interest, birthDate: "1958-03-03" });
    expect(lines27(retired("12500"))).toEqual(BLANK);
    // With $11,000 of interest, the credit stops at the age test (Step 4, question 2), which checks the box (Pub. 596,
    // Rule 11; decision O5).
    expect(lines27(retired("11000"))).toEqual(CHECKED);
  });

  it("leaves it blank married, not filing jointly, without a qualifying child: \"Are you a married taxpayer whose filing status is married filing separately or head of household? Yes. You can't take the credit.\" (Step 4, question 1)", () => {
    // Alex, 23 (24 in 2026), with $8,000 of wages, and Sam, 34 (35), with none, file separately, both returns here,
    // both U.S. residents all year: AGI is under the limit, with a valid SSN, no Form 2555, no nonresident alien spouse
    // and no investment income. (With the spouse's return not prepared here, whether they were a nonresident alien is
    // asked only of someone abroad or someone who could be head of household: unasked, the box stays blank before this
    // question.)
    const couple = oneW2({ wages: "8000", joint: true, birthDate: "2002-06-06" });
    couple.family.filingStatus = "separate";
    expect(lines27(couple)).toEqual(BLANK);
    // Alex single: the credit stops at the age test, which checks the box.
    expect(lines27(oneW2({ wages: "8000", birthDate: "2002-06-06" }))).toEqual(CHECKED);
    // A married head of household, 67 (68 in 2026), apart from their spouse (a U.S. resident) for the last 6 months,
    // keeping up the home of their son of 22 (23 in 2026), who isn't a student: a qualifying relative, so not a
    // qualifying child for the credit, who makes them considered unmarried for head of household, not for the credit.
    const parent = (maritalStatus: string, answers: Record<string, string | boolean>) => {
      const input = oneW2({ wages: "9000", married: maritalStatus === "married", maritalStatus, hoh: true, birthDate: "1958-03-03", answers: { paidHalfOfHome: true, ...answers } });
      input.family.dependants[0] = {
        id: "d0",
        name: "Kai",
        birthDate: "2003-04-04",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, fullTimeStudent: false, disabled: false, grossIncome: "0", supportedByYou: true, livedWithOther: "no", releasedToOther: false },
      };
      return input;
    };
    const married = parent("married", { spouseNonresidentAlien: false, livedApartLastSixMonths: true, separateSpouseBoxes: false });
    expect(inBothYears(married, ["US.hoh"])).toEqual([["1"], ["1"]]);
    expect(lines27(married)).toEqual(BLANK);
    // Divorced, the credit stops at the age test, which checks the box.
    expect(lines27(parent("divorced", {}))).toEqual(CHECKED);
  });
});

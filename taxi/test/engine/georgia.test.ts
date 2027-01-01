import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Georgia's 2026 Form 500 (rules/us/2026/states/ga/, SUG-7137; figures SUG-7129): what it refuses, each refusal stopping
// the printing; Form 500 named by its agency while Taxi lists no Georgia form; and which questions it asks of whom. The
// amounts are the golden cases' (us-2026/ga-*); these start from them.

const rules = rulesFor("us", 2026)!;
const georgia = rules.states.find((state) => state.code === "GA")!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const georgiaQuestions = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => /^ga[A-Z]/.test(id));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((each) => {
      const other = result.people.find((them) => them.personId !== each.personId);
      return [each.personId, printBlockers(year, each, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

describe("Georgia's 2026 Form 500", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names Form 500 by its agency until it is listed", () => {
    const evaluation = new Evaluation(rules, golden("ga-single-wages-interest"));
    const self = evaluation.result().people[0]!;
    expect(balancesOf(rules, self.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Georgia", "0", "53"],
    ]);
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Georgia Department of Revenue", forms: ["Form 500"] });
    expect(blockers(golden("ga-single-wages-interest")).p1).toEqual([]);
    // A Florida resident with the same slips gets no Form 500, and isn't asked Georgia's questions.
    const florida = golden("ga-single-wages-interest");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^ga[A-Z]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^ga[A-Z]/.test(id))).toEqual([]);
  });

  it("shows the joint Form 500 on the person preparing's return, with both spouses' amounts", () => {
    const [self, spouse] = new Evaluation(rules, golden("ga-joint-children-unborn")).result().people;
    expect(self!.lines.filter((line) => line.id.startsWith("GA")).map((line) => line.id)).toEqual([
      "GA500.8", "GA500.10", "GA500.15c", "GA500.16", "GA500.22", "GA500.23", "GA500.28", "GA500.46", "GA500.45",
    ]);
    expect(spouse!.lines.filter((line) => line.id.startsWith("GA"))).toEqual([]);
    // Each spouse is asked about their own payments and contributions; the unborn dependents once, of the person preparing.
    expect(georgiaQuestions(golden("ga-joint-children-unborn"), "p1")).toContain("gaUnbornDependents");
    expect(georgiaQuestions(golden("ga-joint-children-unborn"), "p2")).toEqual(expect.arrayContaining(["gaPath2College", "gaEstimatedPayments"]));
    expect(georgiaQuestions(golden("ga-joint-children-unborn"), "p2")).not.toContain("gaUnbornDependents");
  });

  it("asks the retirement, military, low income and joint property questions only when they can matter", () => {
    // Under 62: the disability question, wages only too (the exclusion takes up to $5,000 of earned income); no military
    // question without a pension. At 62 or older, no disability question.
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).toContain("gaPermanentlyDisabled");
    expect(georgiaQuestions(golden("ga-tips-server"))).toContain("gaPermanentlyDisabled");
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).not.toContain("gaMilitaryRetirement");
    expect(georgiaQuestions(golden("ga-retiree-65-cap"))).not.toContain("gaPermanentlyDisabled");
    expect(georgiaQuestions(golden("ga-age-63-ira"))).not.toContain("gaPermanentlyDisabled");
    // Under 62 with a pension: the military question.
    expect(georgiaQuestions(golden("ga-military-retirees-joint"))).toContain("gaMilitaryRetirement");
    // The low income credit's questions only under $20,000 of federal AGI, the stepchild one of a child.
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).not.toContain("gaLowIncomeBarred");
    expect(georgiaQuestions(golden("ga-low-income-single"))).toContain("gaLowIncomeBarred");
    expect(person(golden("ga-low-income-family")).questions).toContain("gaLowIncomeBarred");
    // Itemizing: the other states' income tax; the standard deduction: not.
    expect(georgiaQuestions(golden("ga-itemized-joint"))).toContain("gaOtherStateIncomeTax");
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).not.toContain("gaOtherStateIncomeTax");
    // Itemizing with no state income tax on Schedule A (line 5a): not either.
    const noIncomeTax = changed("ga-itemized-joint", { answers: { p1: { itemCashGifts: "20000" } }, slips: golden("ga-itemized-joint").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "17": "0" } } : slip)) });
    expect(new Evaluation(rules, noIncomeTax).line("p1", "US.itemizes").value?.toString()).toBe("1");
    expect(georgiaQuestions(noIncomeTax)).not.toContain("gaOtherStateIncomeTax");
    // Joint property only when moving income between the spouses could change their exclusions: not when each spouse's
    // own exclusion takes all of their retirement income.
    expect(georgiaQuestions(golden("ga-retirees-joint"))).not.toContain("gaJointlyOwned");
  });

  it("gives a disabled person under 62 the retirement income exclusion on wages alone, up to $5,000", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    const disabled = changed("ga-tips-server", { answers: { p1: { gaPermanentlyDisabled: true } } });
    expect(line(disabled, "GARIE.17")).toBe("5000");
    expect(line(disabled, "GA.retDisabled")).toBe("1");
    expect(line(golden("ga-tips-server"), "GARIE.17")).toBe("0");
  });

  it("counts a nonqualified plan's pension on a W-2 as retirement income, not as wages", () => {
    // At 65, $40,000 from a former employer's nonqualified deferred compensation plan, all of W-2 box 1 (code NQ), which
    // the federal return reports on Schedule 1, line 8t: all of it excluded, as a pension (line 12), not $5,000 of wages.
    const input = changed("ga-retiree-65-cap", {
      answers: { p1: { hasDividends: false, hasWages: true } },
      slips: [{ id: "p1-w2", person: "p1", type: "W2", issuer: "Former Employer", boxes: { "1": "40000", "2": "0", "11": "40000", "15": "GA", "16": "40000", "17": "0", NQ: "40000" } }],
    });
    const evaluation = new Evaluation(rules, input);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("GARIE.1"), line("GARIE.12"), line("GARIE.17"), line("GA500.10"), line("GA500.16")]).toEqual(["0", "40000", "40000", "0", "0"]);
    // At 41, with $24,000 of military retirement pay and his only W-2 a $20,000 nonqualified plan's pension: no Georgia
    // earned income, so his military exclusion is $17,500, not all $24,000.
    const military = changed("ga-military-retirees-joint", {
      slips: golden("ga-military-retirees-joint").slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": "20000", "5": "20000", "11": "20000", "16": "20000", NQ: "20000" } } : slip)),
    });
    const officer = new Evaluation(rules, military);
    expect([officer.line("p1", "GAMIL.6").value?.toString(), officer.line("p1", "GAMIL.8").value?.toString()]).toEqual(["0", "17500"]);
  });

  it("leaves the overtime and tips Georgia subtracts out of the exclusions' earned income", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    // At 63, $6,000 of wages with $1,750 of qualified tips: $4,250 of earned income on the worksheet (the golden case).
    expect(line(golden("ga-joint-63-tips-ira"), "GARIE.1")).toBe("4250");
    // At 41, with $24,000 of military retirement pay and $19,000 of wages, $1,750 of them tips: $17,250 of Georgia earned
    // income, under $17,501, so his military exclusion is $17,500, not all $24,000.
    const military = changed("ga-military-retirees-joint", {
      answers: { p1: { hasTipsOrOvertime: true, qualifiedTips: "1750", qualifiedOvertime: "0", unreportedTips: "no", gaOvertimeFullTimeHourly: false, gaRailwayOvertime: "0", gaRailwayTips: false } },
      slips: golden("ga-military-retirees-joint").slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": "19000", "5": "19000", "7": "1750", "12TP": "1750", "16": "19000" } } : slip)),
    });
    expect([line(military, "GAS1.8"), line(military, "GAMIL.6"), line(military, "GAMIL.8")]).toEqual(["1750", "17250", "17500"]);
  });

  it("counts taxable dependent care benefits as earned income of the employee whose plan paid them", () => {
    // He is 63, with $3,000 of wages and $2,000 of dependent care benefits in his W-2's box 10, all taxable (Form 1040,
    // line 1e), and a $20,000 IRA distribution; she is 50 with $60,000 of wages.
    const input = changed("ga-retirees-joint", {
      answers: {
        p1: { hasWages: true, hasPension: false, hasSocialSecurity: false, careBenefitsCarriedOver: "0", careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false },
        p2: { hasWages: true, hasIraDistribution: false, hasSocialSecurity: false, careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false },
      },
      slips: [
        { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Employer", boxes: { "1": "3000", "2": "0", "10": "2000", "15": "GA", "16": "3000", "17": "0" } },
        { id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Example IRA", boxes: { "1": "20000", "2A": "20000", "7A": "7" } },
        { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Example Agency", boxes: { "1": "60000", "2": "0", "15": "GA", "16": "60000", "17": "0" } },
      ],
    });
    input.people[0]!.birthDate = "1963-02-02";
    input.people[1]!.birthDate = "1976-03-03";
    const evaluation = new Evaluation(rules, input);
    const line = (id: string, personId = "p1") => evaluation.line(personId, id).value?.toString();
    expect([line("F1040.1e"), line("GA.ownCareBenefits"), line("GA.ownCareBenefits", "p2"), line("GARIE.1"), line("GARIE.17")]).toEqual(["2000", "2000", "0", "5000", "25000"]);
    expect([line("GA500.10"), line("GA500.15c"), line("GA500.16")]).toEqual(["60000", "30000", "1497"]);
    // Hers instead (her box 10): his earned income is his $3,000 of wages.
    const hers = changed("ga-retirees-joint", { answers: input.answers, slips: input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, "10": slip.id === "p2-w2-0" ? "2000" : "0" } })) });
    hers.people = input.people;
    const herEvaluation = new Evaluation(rules, hers);
    expect([herEvaluation.line("p2", "GA.ownCareBenefits").value?.toString(), herEvaluation.line("p1", "GARIE.1").value?.toString()]).toEqual(["2000", "3000"]);
  });

  it("gives the qualifying child credit to the custodial parent after a Form 8332 release, unless they assigned it in writing", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    // The golden case: her 4-year-old released to his other parent on Form 8332, and no Georgia assignment.
    expect(line(golden("ga-hoh-child-released"), "GACR.215")).toBe("250");
    const assigned = golden("ga-hoh-child-released");
    assigned.family.dependants![1]!.answers!.gaChildCreditAssignedAway = true;
    expect([line(assigned, "GACR.215"), line(assigned, "GA500.23")]).toEqual(["0", "1946"]);
  });

  it("gives the qualifying child credit to the other parent only with the custodial parent's written assignment or a court order", () => {
    // A 4-year-old who lived with them 3 months, released to them on Form 8332: their dependent, but the credit is the
    // custodial parent's unless assigned to them.
    const input = golden("ga-single-wages-interest");
    input.family.dependants = [{
      id: "d1", name: "Ava Lee", birthDate: "2022-02-02",
      answers: { relationship: "child", monthsWithYou: "3", grossIncome: "0", supportedByYou: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, hasSSN: true, fullTimeStudent: false, disabled: false, releasedToYou: "form8332", parentsApart: true, parentsCustody: true, livedWithOther: "taxpayer", placedInYear: "no", gaChildCreditAssignedToYou: false },
    }];
    const lines = (each: EngineInput) => {
      const evaluation = new Evaluation(rules, each);
      return [...["GA500.7a", "GACR.215", "GA.childCreditAssigned"].map((id) => evaluation.line("p1", id).value?.toString()), stateNotes(georgia, (id) => evaluation.line("p1", id).value)];
    };
    expect(lines(input)).toEqual(["1", "0", "0", []]);
    input.family.dependants[0]!.answers!.gaChildCreditAssignedToYou = true;
    expect(lines(input)).toEqual([
      "1", "250", "1",
      ["A child's other parent assigned you Georgia's qualifying child credit: attach their signed declaration, or the court order, to Form IND-CR 215, and mark the child as non-custodial there."],
    ]);
  });

  it("counts either spouse's own child for the low income credit on a joint return, and asks it of the couple", () => {
    const evaluate = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return [evaluation.line("p1", "GA500.17a").value?.toString(), evaluation.result().dependants.map((each) => each.questions.filter((id) => /^ga[A-Z]/.test(id)))];
    };
    // Her daughter of 10, his stepchild (the golden case): 3 exemptions, and the joint return's question, not the stepchild one.
    expect(evaluate(golden("ga-low-income-joint-stepchild"))).toEqual(["3", [["gaNotEitherParent"]]]);
    // A child neither of them had or adopted: 2.
    const neither = golden("ga-low-income-joint-stepchild");
    neither.family.dependants![0]!.answers!.gaNotEitherParent = true;
    expect(evaluate(neither)[0]).toBe("2");
  });

  it("takes other states' income taxes out of the itemized deductions by the Department's printed formula", () => {
    // His Schedule A line 5d is $20,000, deducted as $13,075 after the federal phase-down (the golden case), with $2,000 of
    // another state's income tax: $2,000 x the lesser of $20,000 and $20,200 / $20,000, not its share of line 5e ($1,307.50).
    // The return itself is refused, as the two adjustments of line 12b then overlap.
    const input = changed("ga-itemized-separate-other-state", { answers: { p1: { gaOtherStateIncomeTax: "2000" } } });
    expect(new Evaluation(rules, input).line("p1", "GA.otherStateIncomeTaxOff").value?.toString()).toBe("2000");
    expect(unhandled(input)).toContain(
      "Georgia takes other states' income taxes out of your itemized deductions, as well as state and local taxes over its limit ($10,000, or $5,000 married filing separately), and doesn't say how they combine with each other or with the federal limit on state and local taxes (Form 500, Line 12b), which Taxi doesn't work out",
    );
  });

  it("itemizes a separate return whose spouse itemizes from Schedule A, even when the federal return takes line 12f", () => {
    // IT-511 (2026), p. 17: "if you are married filing separately and your spouse itemizes deductions, you must itemize
    // deductions on your Georgia return". Cash gifts of $800 are $550 on Schedule A after the 0.5% floor, less than line
    // 12f's $800, so the federal return doesn't itemize (SUG-10891), but Georgia's line 12a is Schedule A's $550.
    const input = changed("ga-itemize-spouse-separate-us-spouse-zero", { answers: { p1: { hasItemized: true, itemCashGifts: "800" } } });
    const evaluation = new Evaluation(rules, input);
    const ids = ["US.itemizes", "F1040.12f", "SA.17", "GA.itemizes", "GA500.11", "GA500.12a", "GA500.12c"];
    expect(Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString()]))).toEqual({
      "US.itemizes": "0", "F1040.12f": "800", "SA.17": "550", "GA.itemizes": "1", "GA500.11": "0", "GA500.12a": "550", "GA500.12c": "550",
    });
  });

  it("gives no unborn dependent's exemption to someone another taxpayer can claim, unless the person who can claim them files only for a refund", () => {
    // Line 7b takes the federal exception itself (incident SUG-9532, SUG-11293 §1.1): it lists no dependant, so it asks
    // gaUnbornDependents first and claimerRefundOnly only when that is above 0.
    const input = (claimerRefundOnly?: boolean) =>
      changed("ga-dependent-claimable", { answers: { p1: { gaUnbornDependents: "1", ...(claimerRefundOnly === undefined ? {} : { claimerRefundOnly }) } } });
    const lines = (each: EngineInput) => ["GA500.7b", "GA500.14"].map((id) => new Evaluation(rules, each).line("p1", id).value?.toString());
    expect(georgiaQuestions(input())).toContain("gaUnbornDependents");
    expect(new Evaluation(rules, input()).result().people[0]!.missing.map((item) => item.question)).toContain("claimerRefundOnly");
    expect(lines(input(false))).toEqual(["0", "0"]);
    expect(lines(input(true))).toEqual(["1", "5000"]);
    expect(unhandled(input(false))).toEqual([]);
    // With no unborn child, the person who can claim them isn't asked about.
    const none = changed("ga-dependent-claimable", { answers: { p1: { gaUnbornDependents: "0" } } });
    expect(new Evaluation(rules, none).result().people[0]!.questions).not.toContain("claimerRefundOnly");
  });

  it("tells the person preparing a joint return where to write each spouse's disability", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return stateNotes(georgia, (id) => evaluation.line("p1", id).value);
    };
    const own = "You take Georgia's retirement income exclusion as permanently and totally disabled: write the date and type of the disability on Schedule 1, line 6c.";
    const spouse = "Your spouse takes Georgia's retirement income exclusion as permanently and totally disabled: write the date and type of their disability on Schedule 1, line 6f.";
    // They are 40 and 38, with wages: the exclusion takes up to $5,000 of the disabled spouse's.
    expect(notes(changed("ga-joint-children-unborn", { answers: { p1: { gaPermanentlyDisabled: true } } }))).toEqual([own]);
    expect(notes(changed("ga-joint-children-unborn", { answers: { p2: { gaPermanentlyDisabled: true } } }))).toEqual([spouse]);
    expect(notes(changed("ga-joint-children-unborn", { answers: { p1: { gaPermanentlyDisabled: true }, p2: { gaPermanentlyDisabled: true } } }))).toEqual([own, spouse]);
    expect(notes(golden("ga-joint-children-unborn"))).toEqual([]);
  });

  it("gives the qualifying child credit for a child under 6 on December 31, one born on January 1 included", () => {
    const credit = (birthDate: string) => {
      const input = golden("ga-joint-children-unborn");
      input.family.dependants![0]!.birthDate = birthDate;
      return new Evaluation(rules, input).line("p1", "GACR.215").value?.toString();
    };
    // Born on January 1, 2021, she turns 6 on January 1, 2027 (IRC 24(c), as the federal child tax credit counts it).
    expect(credit("2021-01-01")).toBe("250");
    expect(credit("2020-12-31")).toBe("0");
  });

  it("subtracts each spouse's overtime up to $1,750 only for a full-time hourly employee", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    expect(line(golden("ga-airline-overtime-joint"), "GAS1.7")).toBe("2950");
    const salaried = changed("ga-airline-overtime-joint", { answers: { p1: { gaOvertimeFullTimeHourly: false } } });
    expect(line(salaried, "GAS1.7")).toBe("1200");
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const single = "ga-single-wages-interest";
    const cases: [string, EngineInput, string][] = [
      [
        "other Georgia additions",
        changed(single, { answers: { p1: { gaOtherAdditions: true } } }),
        "Other Georgia additions (Form 500 Schedule 1, lines 2 to 4), such as a Path2College withdrawal not used for education, a lump-sum distribution taxed on Form 4972 or a net operating loss carryover, aren't worked out by Taxi",
      ],
      [
        "other Georgia subtractions",
        changed(single, { answers: { p1: { gaOtherSubtractions: true } } }),
        "Other Georgia subtractions (Form 500 Schedule 1, line 12), such as contributions to another state's 529 plan or a catastrophe savings account, farmer relief payments, railroad retirement benefits, high-deductible health plan premiums, combat zone pay, mutual fund dividends from U.S. government obligations or a surviving family member's veterans benefits, aren't worked out by Taxi",
      ],
      [
        "Schedule 2 credits",
        changed(single, { answers: { p1: { gaSchedule2Credits: true } } }),
        "Georgia credits claimed on Form 500 Schedule 2, such as the qualified education expense (GOAL scholarship), rural hospital, education donation or foster child donation credits, can only be claimed on a return filed electronically, which Taxi doesn't do",
      ],
      [
        "other IND-CR credits",
        changed(single, { answers: { p1: { gaOtherCredits: true } } }),
        "Other Georgia credits claimed on Forms IND-CR, such as the qualified caregiving expense, disaster assistance, National Guard or disabled person home credits, aren't worked out by Taxi",
      ],
      [
        "a disabled person's retirement exclusion with a military one",
        // His only unearned income is the military pension.
        changed("ga-military-retirees-joint", { answers: { p1: { gaPermanentlyDisabled: true } } }),
        "Georgia's retirement income exclusion for a disabled person together with its military retirement exclusion (Schedule 1, pages 2 and 3) isn't worked out by Taxi",
      ],
      [
        "cash tips from a job under the Railway Labor Act",
        changed("ga-tips-server", { answers: { p1: { gaRailwayTips: true } } }),
        "Georgia's subtraction of cash tips from a job under the Railway Labor Act (Schedule 1, line 8), which its law allows and its Department of Revenue says doesn't apply, isn't worked out by Taxi",
      ],
      [
        "other states' income taxes with state and local taxes over Georgia's limit",
        // Schedule A line 5d is $21,400, with $3,000 of another state's income tax among it.
        changed("ga-itemized-joint", { answers: { p1: { gaOtherStateIncomeTax: "3000" } } }),
        "Georgia takes other states' income taxes out of your itemized deductions, as well as state and local taxes over its limit ($10,000, or $5,000 married filing separately), and doesn't say how they combine with each other or with the federal limit on state and local taxes (Form 500, Line 12b), which Taxi doesn't work out",
      ],
      [
        "a qualifying surviving spouse's state and local taxes over $10,000",
        (() => {
          // The golden case's itemizer, widowed in 2024 with a child of 10: Schedule A line 5e is $17,900.
          const input = golden("ga-itemized-joint");
          input.people = [input.people[0]!];
          delete input.answers.p2;
          input.slips = input.slips.filter((slip) => slip.person === "p1");
          input.family = {
            maritalStatus: "widowed",
            dependants: [{ id: "d1", name: "Noa Wynn", birthDate: "2016-03-03", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } }],
          };
          input.answers.p1 = { ...input.answers.p1, spouseDiedIn2025: false, spouseDiedIn2023Or2024: true, couldFileJointlyYearOfDeath: true, paidHalfOfHome: true };
          return input;
        })(),
        "Georgia's limit on the state and local taxes you deduct (Form 500, Line 12b) names no amount for a qualifying surviving spouse, which Taxi doesn't work out",
      ],
      [
        "a joint return's taxable dependent care benefits from both spouses' W-2s, with a retirement exclusion",
        (() => {
          // He is 63 with an IRA distribution and $2,000 in his W-2's box 10, she is 50 with $1,000 in hers: $3,000 taxable.
          const input = changed("ga-retirees-joint", {
            answers: {
              p1: { hasWages: true, hasPension: false, hasSocialSecurity: false, careBenefitsCarriedOver: "0", careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false },
              p2: { hasWages: true, hasIraDistribution: false, hasSocialSecurity: false, careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false },
            },
            slips: [
              { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Employer", boxes: { "1": "3000", "2": "0", "10": "2000", "15": "GA", "16": "3000", "17": "0" } },
              { id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Example IRA", boxes: { "1": "20000", "2A": "20000", "7A": "7" } },
              { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Example Agency", boxes: { "1": "60000", "2": "0", "10": "1000", "15": "GA", "16": "60000", "17": "0" } },
            ],
          });
          input.people[0]!.birthDate = "1963-02-02";
          input.people[1]!.birthDate = "1976-03-03";
          return input;
        })(),
        "Georgia's retirement exclusions count taxable dependent care benefits (Form 1040, line 1e) as earned income of the spouse whose employer provided them (Schedule 1, pages 2 and 3), and Taxi can't tell whose they are when both of you have them on a W-2 (box 10) or some were carried over from last year",
      ],
      [
        "a part-year resident (the shared machinery, in Georgia's words)",
        changed(single, { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Georgia all of 2026: you file Form 500 with Schedule 3, which Taxi doesn't prepare",
      ],
      [
        "wages for another state (the shared machinery, in Georgia's words)",
        changed(single, { slips: golden(single).slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "AL" } } : slip)) }),
        "A form shows wages, or state tax withheld, for a state other than Georgia, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form 500, line 18) on your Georgia return",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
      });
    }

    it("the spouse's own items on a joint return, said on the spouse's return, and the joint Form 500 isn't printed", () => {
      const input = changed("ga-joint-children-unborn", { answers: { p2: { gaOtherCredits: true } } });
      const message = "Other Georgia credits claimed on Forms IND-CR, such as the qualified caregiving expense, disaster assistance, National Guard or disabled person home credits, aren't worked out by Taxi";
      expect(unhandled(input, "p2")).toContain(message);
      expect(new Evaluation(rules, input).line("p1", "GA500.16").value).toBeNull();
      expect(blockers(input).p2).toContain(message);
      expect(blockers(input).p1).not.toEqual([]);
    });

    it("other states' income taxes in state and local taxes the federal limit cut, under Georgia's limit", () => {
      // A married head of household whose spouse is a nonresident alien, in Georgia: at $400,000 of AGI her federal limit
      // is $5,000 while Georgia's is $10,000, and Schedule A line 5d is $8,000, $6,000 of it another state's income tax.
      // The Department's formula would take out all $6,000, more than the $5,000 deducted.
      const input = golden("amt-hoh-nra-spouse");
      input.people[0]!.province = "GA";
      const gaAnswers = Object.fromEntries(Object.entries(golden("ga-itemized-separate-other-state").answers.p1!).filter(([key]) => key.startsWith("ga") || key === "livedInStateAllYear"));
      Object.assign(input.answers.p1!, gaAnswers, {
        hasItemized: true, hasDividends: false, hasInterest: false, itemMedical: "0", itemStateTax: "6000", itemRealEstateTax: "0", itemPersonalPropertyTax: "0",
        itemMortgageOther: "0", itemCashGifts: "40000", itemNoncashGifts: "0", cashGiftsNot12f: "no", gaOtherStateIncomeTax: "6000", spouseItemizes: false,
      });
      input.slips = [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Corp", boxes: { "1": "400000", "2": "90000", "4": "10918.20", "5": "400000", "6": "5800", "15": "GA", "16": "400000", "17": "2000" } }];
      const evaluation = new Evaluation(rules, input);
      expect(["US.marriedHoh", "US.separate", "US.saltSeparate", "SA.5d", "SA.5e"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["1", "0", "1", "8000", "5000"]);
      const message = "Georgia takes other states' income taxes out of your itemized deductions, as well as state and local taxes over its limit ($10,000, or $5,000 married filing separately), and doesn't say how they combine with each other or with the federal limit on state and local taxes (Form 500, Line 12b), which Taxi doesn't work out";
      expect(unhandled(input)).toContain(message);
      expect(blockers(input).p1).toContain(message);
    });

    it("income from property spouses own together, asked only when splitting it could change their exclusions", () => {
      // She is 46 now: her IRA distribution has no exclusion of its own, while his pension has room under $65,000. An IRA
      // and a pension are each one person's, so no split moves them: not asked.
      const input = golden("ga-retirees-joint");
      input.people[1]!.birthDate = "1980-03-03";
      expect(georgiaQuestions(input)).not.toContain("gaJointlyOwned");
      // With $10,000 of interest on her forms, half of it could move to his room: asked.
      input.answers.p2 = { ...input.answers.p2, hasInterest: true };
      input.slips.push({ id: "p2-int-0", person: "p2", type: "INT", issuer: "Example Bank", boxes: { "1": "10000" } });
      expect(georgiaQuestions(input)).toContain("gaJointlyOwned");
      expect(unhandled(input)).toEqual([]);
      input.answers.p2 = { ...input.answers.p2, gaJointlyOwned: true };
      const message = "Georgia splits income from property you and your spouse own together equally between you for the retirement income exclusion (Schedule 1, page 2), which Taxi doesn't do";
      expect(unhandled(input)).toContain(message);
      expect(blockers(input).p1).toContain(message);
    });

    it("income from property spouses own together, also where splitting it would lower an exclusion", () => {
      const message = "Georgia splits income from property you and your spouse own together equally between you for the retirement income exclusion (Schedule 1, page 2), which Taxi doesn't do";
      const base = golden("ga-retirees-joint");
      const dividends: InputSlip = { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Brokerage", boxes: { "1A": "80000" } };
      const wages: InputSlip = { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Example Employer", boxes: { "1": "60000", "2": "0", "15": "GA", "16": "60000", "17": "0" } };
      const working = { hasIraDistribution: false, hasSocialSecurity: false, hasWages: true };
      // He is 70 with $80,000 of dividends and no pension, she is 56 and works: split, his exclusion would be $40,000, not
      // $65,000, and she has none to take the other half.
      const younger = changed("ga-retirees-joint", {
        answers: { p1: { hasDividends: true }, p2: working },
        slips: base.slips.filter((slip) => slip.person === "p1" && slip.id !== "p1-r-0").concat(dividends, wages),
      });
      younger.people[1]!.birthDate = "1970-03-03";
      expect(georgiaQuestions(younger)).toContain("gaJointlyOwned");
      expect(unhandled(younger)).toEqual([]);
      younger.answers.p1 = { ...younger.answers.p1, gaJointlyOwned: true };
      expect(unhandled(younger)).toContain(message);
      expect(blockers(younger).p1).toContain(message);
      // Both over their limits (his $80,000 of dividends, her $70,000 IRA distribution): split, his would be $40,000.
      const bothOver = changed("ga-retirees-joint", {
        answers: { p1: { hasDividends: true, gaJointlyOwned: true } },
        slips: base.slips
          .filter((slip) => slip.id !== "p1-r-0")
          .map((slip) => (slip.id === "p2-r-0" ? { ...slip, boxes: { "1": "70000", "7A": "7", "2A": "70000" } } : slip))
          .concat(dividends),
      });
      expect(unhandled(bothOver)).toContain(message);
      // She is 56 with a $2,000 capital loss and wages, he is 70 with his $30,000 pension: half of her loss on his line 9
      // would lower his exclusion.
      const loss = changed("ga-retirees-joint", {
        answers: { p2: { ...working, hasBrokerSales: true, gaJointlyOwned: true } },
        slips: base.slips.filter((slip) => slip.person === "p1").concat(wages, { id: "p2-b-loss", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "5000", "1E": "7000" } }),
      });
      loss.people[1]!.birthDate = "1970-03-03";
      expect(unhandled(loss)).toContain(message);
      // His joint account's 1099-B shows a $100,000 gain and his own account's a $100,000 loss: his line 9 is 0, but split,
      // it would be a $50,000 loss.
      const netted = changed("ga-retirees-joint", {
        answers: { p1: { hasBrokerSales: true, gaJointlyOwned: true }, p2: working },
        slips: base.slips.filter((slip) => slip.person === "p1").concat(
          wages,
          { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Joint Brokerage", boxes: { CAT: "A", "1D": "200000", "1E": "100000" } },
          { id: "p1-b-1", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "50000", "1E": "150000" } },
        ),
      });
      netted.people[1]!.birthDate = "1970-03-03";
      expect(unhandled(netted)).toContain(message);
      // Both under their limits, with room for what a split could move (his $30,000 pension and $10,000 of interest, her
      // $20,000 IRA distribution; or a $1,000 loss on his 1099-B instead): what one loses, the other gains, so it isn't asked.
      const interest = changed("ga-retirees-joint", {
        answers: { p1: { hasInterest: true, gaJointlyOwned: true } },
        add: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "10000" } }],
      });
      expect(georgiaQuestions(interest)).not.toContain("gaJointlyOwned");
      expect(unhandled(interest)).not.toContain(message);
      const smallLoss = changed("ga-retirees-joint", {
        answers: { p1: { hasBrokerSales: true, gaJointlyOwned: true } },
        add: [{ id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "5000", "1E": "6000" } }],
      });
      expect(unhandled(smallLoss)).not.toContain(message);
      // Both far over their limits, with no sales ($100,000 pensions, and his $1,000 of dividends): nor here.
      const pensions = changed("ga-retirees-joint", {
        answers: { p1: { hasDividends: true, gaJointlyOwned: true } },
        slips: base.slips
          .map((slip) => (slip.id === "p1-r-0" ? { ...slip, boxes: { ...slip.boxes, "1": "100000", "2A": "100000" } } : slip))
          .map((slip) => (slip.id === "p2-r-0" ? { ...slip, boxes: { "1": "100000", "7A": "7", "2A": "100000" } } : slip))
          .concat({ ...dividends, boxes: { "1A": "1000" } }),
      });
      expect(georgiaQuestions(pensions)).not.toContain("gaJointlyOwned");
      expect(unhandled(pensions)).not.toContain(message);
      // One account's 1099-B with gains, his: half of them moved to her (wages only) fits her room exactly as it leaves his
      // (the golden case), so it isn't asked.
      expect(georgiaQuestions(golden("ga-capital-gains-joint-62-64"))).not.toContain("gaJointlyOwned");
    });

    it("income from property spouses own together, also a joint account's loss under the federal limit or carried over", () => {
      const message = "Georgia splits income from property you and your spouse own together equally between you for the retirement income exclusion (Schedule 1, page 2), which Taxi doesn't do";
      // He is 66 with $2,000 of interest and a $20,000 loss on one 1099-B, she is 50 with $80,000 of wages: the return
      // deducts $3,000 of it, and his line 9 is a loss however that counts, but if the account is joint, half the loss is
      // hers and his exclusion could be up to $2,000.
      const input = changed("ga-retirees-joint", {
        answers: {
          p1: { hasInterest: true, hasBrokerSales: true, hasPension: false, hasIraDistribution: false, hasSocialSecurity: false },
          p2: { hasWages: true, hasIraDistribution: false, hasSocialSecurity: false },
        },
        slips: [
          { id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "2000" } },
          { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "10000", "1E": "30000" } },
          { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Example Employer", boxes: { "1": "80000", "2": "0", "15": "GA", "16": "80000", "17": "0" } },
        ],
      });
      input.people[0]!.birthDate = "1960-02-02";
      input.people[1]!.birthDate = "1976-03-03";
      const evaluation = new Evaluation(rules, input);
      expect(["F1040.7a", "GA.splitChanges", "GA.ownCapitalOpen", "GA.capitalShared"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["-3000", "0", "0", "1"]);
      expect(georgiaQuestions(input)).toContain("gaJointlyOwned");
      expect(unhandled(input)).toEqual([]);
      input.answers.p1 = { ...input.answers.p1, gaJointlyOwned: true };
      expect(unhandled(input)).toContain(message);
      expect(blockers(input).p1).toContain(message);
    });

    it("the low income credit filing separately, under $20,000 together, where it could lower the tax, and none at $20,000 or more", () => {
      const w2 = (id: string, personId: string, wages: string): InputSlip => ({
        id, person: personId, type: "W2", issuer: "Example Shop", boxes: { "1": wages, "2": "0", "15": "GA", "16": wages, "17": "50" },
      });
      const message = "Filing separately, the Georgia low income credit is limited to what a joint return would get (O.C.G.A. 48-7A-3), which Taxi doesn't work out: file jointly, or work out Form 500 Line 17 yourself";
      const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString();
      // $17,000 and $2,000: his $100 of tax could take a credit, hers is 0, so only his return is refused, and hers claims none.
      const low = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "17000"), w2("b", "p2", "2000")] });
      expect(unhandled(low, "p1")).toContain(message);
      expect(blockers(low).p1).toContain(message);
      expect(unhandled(low, "p2")).not.toContain(message);
      expect(line(low, "GA500.17c", "p2")).toBe("0");
      // $9,000 and $6,000: neither has tax for the credit to take, so nothing is refused and neither claims it.
      const untaxed = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "9000"), w2("b", "p2", "6000")] });
      expect(unhandled(untaxed, "p1")).not.toContain(message);
      expect(blockers(untaxed).p1).not.toContain(message);
      expect([line(untaxed, "GA500.17c"), line(untaxed, "GA500.16")]).toEqual(["0", "0"]);
      // Together $20,000: no credit on either return, and nothing refused.
      const enough = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "17000"), w2("b", "p2", "3000")] });
      expect(unhandled(enough, "p1")).not.toContain(message);
      expect(line(enough, "GA500.17c")).toBe("0");
      // A spouse someone can claim on their separate return may not be claimable on a joint one: the share is open too.
      const claimable = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "19000"), w2("b", "p2", "500")], answers: { p2: { canBeClaimed: true } } });
      expect(line(claimable, "GA.taxBeforeCredits")).toBe("200");
      expect(unhandled(claimable, "p1")).toContain(message);
      // A spouse who received food stamps bars a joint return's credit: none on the other's separate return, nothing refused.
      const barred = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "17000"), w2("b", "p2", "2000")], answers: { p2: { gaLowIncomeBarred: true } } });
      expect(unhandled(barred, "p1")).not.toContain(message);
      expect(line(barred, "GA500.17c")).toBe("0");
      // A spouse whose return Taxi doesn't read (not in this year): their income can't be added, so the same.
      const alone = (wages: string) => {
        const input = changed("ga-married-filing-separately", { slips: [w2("a", "p1", wages)] });
        input.people = input.people.filter((each) => each.id !== "p2");
        delete input.answers.p2;
        return input;
      };
      expect(unhandled(alone("17000"))).toContain(message);
      expect(blockers(alone("17000")).p1).toContain(message);
      expect(unhandled(alone("9000"))).not.toContain(message);
      expect(line(alone("9000"), "GA500.17c")).toBe("0");
    });

    it("the low income credit of a married head of household, where it could lower the tax", () => {
      const message = "Married, the Georgia low income credit may be limited to what a joint return would get even filing as head of household (O.C.G.A. 48-7A-3), which Taxi doesn't work out: work out Form 500 Line 17 yourself";
      const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
      // The golden case's head of household, married and living apart from her spouse: Georgia limits "a husband and wife
      // filing separate returns" to a joint return's credit, and the figures don't say whether that reaches her return.
      const married = (birthDate = "2021-03-03", add: InputSlip[] = []) => {
        const input = changed("ga-low-income-family", {
          answers: { p1: { livedApartLastSixMonths: true, spouseItemizes: false, spouseNonresidentAlien: false, partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false, hasDividends: add.length > 0, nomineeAmounts: false } },
          add,
        });
        input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
        input.family.dependants[0]!.birthDate = birthDate;
        return input;
      };
      // $10,000 of other states' bond dividends: $100 of Georgia tax, and her 8-year-old gets no qualifying child credit.
      const muni: InputSlip = { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "12": "10000" } };
      const taxed = married("2018-03-03", [muni]);
      expect([line(taxed, "US.marriedHoh"), line(taxed, "GA.taxBeforeCredits")]).toEqual(["1", "100"]);
      expect(unhandled(taxed)).toContain(message);
      expect(blockers(taxed).p1).toContain(message);
      // Unmarried, the same return takes the credit: $8 for each of 2 exemptions.
      const single = changed("ga-low-income-family", { answers: { p1: { hasDividends: true, nomineeAmounts: false } }, add: [muni] });
      single.family.dependants[0]!.birthDate = "2018-03-03";
      expect(unhandled(single)).toEqual([]);
      expect(line(single, "GA500.17c")).toBe("16");
      // Her 5-year-old's $250 credit takes the whole $100: the low income credit can't change the tax, so she claims none.
      const covered = married("2021-03-03", [muni]);
      expect(unhandled(covered)).not.toContain(message);
      expect([line(covered, "GA500.17c"), line(covered, "GA500.22"), line(covered, "GA500.23")]).toEqual(["0", "100", "0"]);
      // No Georgia tax at all (the golden case, married): nothing refused, no credit.
      expect(unhandled(married())).not.toContain(message);
      expect(line(married(), "GA500.17c")).toBe("0");
      expect(line(golden("ga-low-income-family"), "GA500.17c")).toBe("16");
    });

    it("a capital loss limited on the federal return, only where it could change someone's retirement income exclusion", () => {
      const message = "How a capital loss limited or carried over on your federal return (Form 1040, line 7a) counts for Georgia's retirement income exclusion (Schedule 1, page 2, line 9), or is shared between you and your spouse, isn't worked out by Taxi";
      const loss = (personId: string): InputSlip => ({ id: `${personId}-b-loss`, person: personId, type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "5000", "1E": "15000" } });
      // He is 70 with a $30,000 pension: a $10,000 loss limited to $3,000 makes his exclusion $27,000 or $20,000.
      const joint = changed("ga-retirees-joint", { answers: { p1: { hasBrokerSales: true } }, add: [loss("p1")] });
      expect(unhandled(joint)).toContain(message);
      expect(blockers(joint).p1).toContain(message);
      expect(unhandled(golden("ga-retirees-joint"))).not.toContain(message);
      expect(unhandled(golden("ga-capital-gains-joint-62-64"))).not.toContain(message);
      // He is 64 with $2,000 of dividends and a $9,000 net loss: his line 14 is 0 however the loss counts, so nothing is refused.
      const deep = changed("ga-capital-gains-joint-62-64", { slips: golden("ga-capital-gains-joint-62-64").slips.filter((slip) => slip.type !== "B").concat(loss("p1")) });
      expect(unhandled(deep)).not.toContain(message);
      // Single at 63 with a $15,000 IRA distribution and a $10,000 loss limited to $3,000: the exclusion is $17,000 or $10,000.
      const single = changed("ga-age-63-ira", { answers: { p1: { hasBrokerSales: true } }, add: [loss("p1")] });
      expect(unhandled(single)).toContain(message);
      // A carryover with no sales this year: his line 9 is 0 or the $10,000 carried over, less what the limit gives back.
      const carried = changed("ga-age-63-ira", { answers: { p1: { hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "10000" } } });
      expect(unhandled(carried)).toContain(message);
      // His own gain and carryover offset each other while his spouse's loss is limited: at $60,000 of pension, his
      // exclusion is $65,000 or $60,000, though the return's line 7a differs from their own nets by the $3,000 limit alone.
      const offset = golden("ga-retirees-joint");
      offset.people[1]!.birthDate = "1980-03-03";
      offset.answers.p1 = { ...offset.answers.p1, hasBrokerSales: true, hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "10000" };
      offset.answers.p2 = { ...offset.answers.p2, hasBrokerSales: true };
      offset.slips = offset.slips.map((slip) => (slip.id === "p1-r-0" ? { ...slip, boxes: { ...slip.boxes, "1": "60000", "2A": "60000" } } : slip)).concat(
        { id: "p1-b-gain", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "20000", "1E": "10000" } },
        loss("p2"),
      );
      expect(unhandled(offset)).toContain(message);
      // At the $65,000 limit either way ($100,000 of dividends), nothing is refused.
      const capped = changed("ga-retiree-65-cap", { answers: { p1: { hasBrokerSales: true } }, add: [loss("p1")] });
      expect(unhandled(capped)).not.toContain(message);
      // Both 65 with wages only, one with the loss: line 14 is 0 however the loss is counted, so nothing is refused.
      const wagesOnly = changed("ga-capital-gains-joint-62-64", {
        answers: { p1: { hasDividends: false } },
        slips: golden("ga-capital-gains-joint-62-64").slips.filter((slip) => slip.type === "W2").concat(loss("p1")),
      });
      wagesOnly.people[0]!.birthDate = "1960-03-03";
      wagesOnly.people[1]!.birthDate = "1960-04-04";
      expect(unhandled(wagesOnly)).not.toContain(message);
    });

    it("an unborn dependent on both separate returns", () => {
      const input = changed("ga-married-filing-separately", { answers: { p1: { gaUnbornDependents: "1" }, p2: { gaUnbornDependents: "1" } } });
      const message = "Filing separately, only one of you claims an unborn dependent (Form 500, Line 7b): enter it on one return";
      expect(unhandled(input, "p1")).toContain(message);
      expect(blockers(input).p1).toContain(message);
      const once = changed("ga-married-filing-separately", { answers: { p1: { gaUnbornDependents: "1" } } });
      expect(unhandled(once, "p1")).not.toContain(message);
      // A spouse who lives in Florida files no Form 500: they aren't asked, and nothing is refused.
      const florida = changed("ga-married-filing-separately", { answers: { p1: { gaUnbornDependents: "1" }, p2: { gaUnbornDependents: "1" } } });
      florida.people[1]!.province = "FL";
      expect(unhandled(florida, "p1")).not.toContain(message);
      expect(georgiaQuestions(florida, "p2")).not.toContain("gaUnbornDependents");
      // A spouse someone can claim (whose claimer files for more than a refund) has no dependents, so their line 7b is 0
      // whatever they entered: claimed once.
      const claimable = changed("ga-married-filing-separately", { answers: { p1: { gaUnbornDependents: "1" }, p2: { gaUnbornDependents: "1", canBeClaimed: true, claimerRefundOnly: false } } });
      const evaluation = new Evaluation(rules, claimable);
      expect([evaluation.line("p1", "GA500.7b").value?.toString(), evaluation.line("p2", "GA500.7b").value?.toString()]).toEqual(["1", "0"]);
      expect(unhandled(claimable, "p1")).not.toContain(message);
    });

    it("an unborn dependent on both returns of a married head of household and their spouse filing separately", () => {
      const message = "Filing separately, only one of you claims an unborn dependent (Form 500, Line 7b): enter it on one return";
      // care-separate-living-apart in Georgia: Tom files as head of household (married, living apart, with Ann), Liz
      // separately; each enters the same unborn child.
      const input = golden("care-separate-living-apart");
      for (const each of input.people) each.province = "GA";
      for (const slip of input.slips) Object.assign(slip.boxes, { "15": "GA", "16": slip.boxes["1"], "17": "100" });
      for (const personId of ["p1", "p2"]) Object.assign(input.answers[personId]!, { livedInStateAllYear: true, gaUnbornDependents: "1" });
      const line = (id: string, personId: string) => new Evaluation(rules, input).line(personId, id).value?.toString();
      expect([line("US.marriedHoh", "p1"), line("US.separate", "p2")]).toEqual(["1", "1"]);
      expect(unhandled(input, "p1")).toContain(message);
      expect(unhandled(input, "p2")).toContain(message);
      expect(blockers(input).p1).toContain(message);
      // Entered on one return only: nothing refused.
      input.answers.p2!.gaUnbornDependents = "0";
      expect(unhandled(input, "p1")).not.toContain(message);
    });
  });

  it("says when Georgia doesn't require the return", () => {
    const required = (input: EngineInput) => new Evaluation(rules, input).line("p1", "GA.required").value?.toString();
    expect(required(golden("ga-single-wages-interest"))).toBe("1");
    expect(required(golden("ga-dependent-claimable"))).toBe("0");
    // Someone who can be claimed with $3,000 of interest must file federally (unearned income over $1,350): so Georgia too.
    const interest = changed("ga-dependent-claimable", {
      answers: { p1: { hasWages: false, hasInterest: true } },
      slips: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "3000" } }],
    });
    expect(required(interest)).toBe("1");
    // At 63 with an IRA distribution of exactly the federal standard deduction ($16,100): a federal return is required
    // ("at least"), though the retirement income exclusion leaves no Georgia AGI.
    const atThreshold = changed("ga-age-63-ira", {
      answers: { p1: { hasWages: false } },
      slips: [{ id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Fund IRA", boxes: { "1": "16100", "2A": "16100", "7A": "7" } }],
    });
    expect(new Evaluation(rules, atThreshold).line("p1", "GA500.10").value?.toString()).toBe("0");
    expect(required(atThreshold)).toBe("1");
  });
});

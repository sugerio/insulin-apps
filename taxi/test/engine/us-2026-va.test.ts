import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsNotOut, printBlockers, stateJoint, statesOf } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Virginia's 2026 resident return (rules/us/2026/states/va/, SUG-7134): what it refuses, each in its own words, and
// that a refusal stops the printing. The amounts are in its golden cases (us-2026/va-*, from SUG-7126);
// these cases are those, or SUG-4230's federal cases moved to Virginia, changed only as each test says (Figures §8).

const rules = rulesFor("us", 2026)!;
// The saver's credit's question (SUG-8956) is answered No for every adult unless a test says otherwise: these tests
// change a case's wages or people, which can bring the credit's limits within reach.
const caseInput = (file: string): EngineInput => {
  const input = goldenInput(`us-2026/${file.replace(/\.json$/, "")}`);
  for (const person of input.people) input.answers[person.id] = { hasSaverContributions: false, ...input.answers[person.id] };
  return input;
};

/** A federal case moved to Virginia, with the Virginia answers every return there carries. */
function movedToVirginia(file: string, answers: Record<string, string | boolean> = {}): EngineInput {
  const input = caseInput(file);
  for (const person of input.people) {
    person.province = "VA";
    Object.assign(input.answers[person.id]!, { livedInStateAllYear: true, vaSubtractions: false, ...(person.role === "self" ? { vaCredits: false } : {}), ...answers });
  }
  return input;
}

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;

/** What stands between each adult's return and its printing (Finish's "Before you file"). */
function blockers(input: EngineInput, personId = "p1"): string[] {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, createdAt: 1, updatedAt: 1,
  })) as Slip[];
  const year = { rules, issues: [], answers: input.answers, slips };
  const person = result.people.find((each) => each.personId === personId)!;
  const other = result.people.find((each) => each.personId !== personId);
  const spouse = other ? { name: "Spouse", result: other, joint: input.family.filingStatus === "joint" } : undefined;
  return printBlockers(year, person, spouse).map((blocker) => blocker.text);
}

const CREDITS = "You claim a Virginia tax credit on Schedule CR (such as the firearm safety device, Livable Home, Neighborhood Assistance, Land Preservation or foreign source retirement income credit): Taxi doesn't prepare Schedule CR";
const SUBTRACTIONS = "Virginia subtracts some of your income on Schedule ADJ (military pay or retirement, National Guard pay, disability income, a small federal or state salary and the like), which Taxi doesn't work out yet";
const SENIOR = "You (or your spouse) are 65 or older or blind and could instead claim Virginia's credit for low-income individuals or its earned income credit; Virginia lets you take whichever is better, and Taxi doesn't compare the two yet";
const SEPARATE = "Filing separately, only one of you may claim Virginia's credit for low-income individuals, and Taxi doesn't choose which yet";
const SPOUSE_AWAY = "Filing separately, Virginia's age deduction and its credit for low-income individuals count your spouse's income too, and your spouse isn't in this year in Taxi";
const MARRIED_HOH = "Married, Virginia's age deduction and its credit for low-income individuals count your spouse's income too, whatever your filing status, and Taxi doesn't add your spouse's income to a head of household return yet";
const SPOUSE_SUBTRACTIONS = "Filing separately, Virginia's credit for low-income individuals counts your spouse's income as Virginia would tax it, after the income Virginia subtracts (military pay or retirement, disability income and the like), which Taxi doesn't work out yet for a spouse who doesn't file a Virginia return";
const PUBLIC_BENEFIT = "Your federal return gives back refundable credits on Schedule 3-A (Form 1040 line 32b), and Virginia hasn't said which earned income credit its 20% credit starts from in that case: Taxi doesn't prepare this Virginia return yet";
const SPOUSE_FAMILY = "Virginia's credit for low-income individuals counts your spouse's income, which can be a loss, and the dependants your spouse claims, whatever your filing status, and Taxi doesn't add them to your return yet";
const SPOUSE_CREDIT = "Your spouse claims Virginia's credit for low-income individuals or its earned income credit, which your family can't claim with your age deduction or your exemption for 65 or older or blind; Virginia lets your family take whichever is better, and Taxi doesn't compare the two yet";

/** Which of the questions about a spouse whose Virginia return Taxi doesn't read (SUG-10581) a return asks. */
const SPOUSE_QUESTIONS = ["vaSpouseClaims", "vaSpouseFamily", "vaSpouseCredit"];
const spouseAsked = (input: EngineInput, personId = "p1") =>
  new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.filter((id) => SPOUSE_QUESTIONS.includes(id));

/** A person's only W-2 with these wages, Virginia's, the social security and Medicare taxes on them. */
function setWages(input: EngineInput, amount: number, personId = "p1"): void {
  Object.assign(input.slips.find((slip) => slip.person === personId && slip.type === "W2")!.boxes, {
    "1": String(amount), "4": (amount * 0.062).toFixed(2), "5": String(amount), "6": (amount * 0.0145).toFixed(2), "16": String(amount),
  });
}

/** Every line of each adult's return and what each return refuses: what a stale answer must leave as it is. */
function everything(input: EngineInput) {
  const evaluation = new Evaluation(rules, input);
  return evaluation.result().people.map((person) => ({
    person: person.personId,
    unhandled: person.unhandled,
    lines: [...rules.lines].filter(([, line]) => line.each !== "dependant").map(([id]) => `${id}=${evaluation.line(person.personId, id).value?.toString() ?? null}`),
  }));
}

describe("Virginia's 2026 return", () => {
  it("is prepared beside the federal one for a full-year resident, refusing nothing, and prints", () => {
    const input = caseInput("va-joint-children.json");
    expect(statesOf(rules, new Evaluation(rules, input), "p1").map((state) => state.code)).toEqual(["VA"]);
    expect(unhandled(input)).toEqual([]);
    expect(blockers(input)).toEqual([]);
  });

  it("prints on Virginia's 2026 forms, which Finish no longer names as not out (test/engine/us-2026-va-forms.test.ts)", () => {
    // Taxi Lead, 2026-12-25: the 2026 Form 760, Schedule ADJ and Schedule A are out; SUG-10759 placed them.
    for (const file of ["va-joint-children.json", "va-single.json"]) {
      expect(formsNotOut(rules, new Evaluation(rules, caseInput(file)), "p1").map((each) => each.agency), file).not.toContain("Virginia Department of Taxation");
    }
  });

  it("gives each spouse their own income on the spouse tax adjustment's worksheet, a capital gain distribution too", () => {
    // va-joint-children, the spouse also with $5,000 of capital gain distributions (Form 1099-DIV, box 2a).
    const input = caseInput("va-joint-children.json");
    input.answers.p2!.hasDividends = true;
    input.slips.push({ id: "p2-div-0", person: "p2", type: "DIV", issuer: "Example Fund", boxes: { "1A": "0", "2A": "5000" } });
    const evaluation = new Evaluation(rules, input);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("F760.9"), line("VASTA.1you"), line("VASTA.1spouse"), line("F760.17spouseVagi")]).toEqual(["125000", "90000", "35000", "35000"]);
    // The spouse's context holds no second joint return.
    expect(["F760.1", "F760.9", "F760.36", "VASTA.1you"].map((id) => evaluation.line("p2", id).value?.toString())).toEqual(["0", "0", "0", "0"]);
  });

  it("gives a W-2 pension from a nonqualified plan (Schedule 1 line 8t) to the spouse who received it, on the spouse tax adjustment's worksheet", () => {
    // va-joint-children, the spouse also with a $5,000 pension from a former employer's nonqualified deferred compensation
    // plan, on a W-2 (box 11; the part of box 1 the person enters, box NQ). Instructions, p.13, the Worksheet for
    // Determining Separate Virginia Adjusted Gross Income, line 6: each spouse's own pensions and annuities.
    const input = caseInput("va-joint-children.json");
    input.slips.push({ id: "p2-w2-1", person: "p2", type: "W2", issuer: "Example Pension Plan", boxes: { "1": "5000", "2": "0", "11": "5000", NQ: "5000", "15": "VA", "16": "5000", "17": "0" } });
    const evaluation = new Evaluation(rules, input);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("S1.8t"), line("F760.9"), line("VASTA.1you"), line("VASTA.1spouse"), line("F760.17spouseVagi")]).toEqual(["5000", "125000", "90000", "35000", "35000"]);
  });

  it("rounds the spouse tax adjustment's line 7, half of line 4, to the dollar", () => {
    // va-retirees-joint with $9 more of pension: line 4 is $5,049, so line 7 is $2,525 (50 cents up, Instructions p.10),
    // and lines 8 and 9 are $51 each on the rate schedule: the adjustment is $122 less $102.
    const input = caseInput("va-retirees-joint.json");
    const pension = input.slips.find((slip) => slip.type === "R")!;
    for (const box of ["1", "2A"]) pension.boxes[box] = String(Number(pension.boxes[box]) + 9);
    const evaluation = new Evaluation(rules, input);
    expect(["VASTA.4", "VASTA.7", "VASTA.8", "VASTA.9", "VASTA.12"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["5049", "2525", "51", "51", "20"]);
  });

  it("counts on the age deduction worksheet's line 1 only a spouse who files a Virginia return", () => {
    // va-separate-seniors with Karl in North Carolina, with $45,000 of wages there, and Rosa's pension $40,000: their
    // combined adjusted federal AGI, $85,000, is $10,000 over the married limit. Karl files no Form 760, so Rosa's
    // worksheet has 1 on line 1 (Figures, revision 3: "if Rosa chose not to file …, Karl's worksheet would have 1 on
    // line 1"): $12,000 less $10,000, all hers.
    const input = caseInput("va-separate-seniors.json");
    input.people.find((person) => person.id === "p2")!.province = "NC";
    Object.assign(input.slips.find((slip) => slip.person === "p1" && slip.type === "R")!.boxes, { "1": "40000", "2A": "40000" });
    Object.assign(input.slips.find((slip) => slip.person === "p2" && slip.type === "W2")!.boxes, {
      "1": "45000", "4": "2790", "5": "45000", "6": "652.5", "15": "NC", "16": "45000", "17": "2500",
    });
    const evaluation = new Evaluation(rules, input);
    expect(["VAAGE.1", "VAAGE.8", "VAAGE.14", "F760.4"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["1", "85000", "2000", "2000"]);
    expect(unhandled(input)).toEqual([]);
  });

  it("counts a dependant's W-2 pension from a nonqualified plan (Schedule 1 line 8t) as earned income for the standard deduction", () => {
    // va-dependent-student, the student also with a $2,000 pension from a nonqualified deferred compensation plan on a
    // W-2 (box 11; box NQ). Line 11 is the smaller of the standard deduction and the earned income (Instructions, p.12),
    // which 23VAC10-110-143(C) defines as compensation for services rendered, with no exclusion for pensions, like the
    // federal Standard Deduction Worksheet for Dependents (Taxi Lead's answer on SUG-7134): min($8,750, $3,000 + $2,000).
    const input = caseInput("va-dependent-student.json");
    input.slips.push({ id: "p1-w2-1", person: "p1", type: "W2", issuer: "Example Pension Plan", boxes: { "1": "2000", "2": "0", "11": "2000", NQ: "2000", "15": "VA", "16": "2000", "17": "0" } });
    const evaluation = new Evaluation(rules, input);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("S1.8t"), line("F760.1"), line("F760.11")]).toEqual(["2000", "5000", "5000"]);
  });

  it("says on the worksheet what it doesn't claim, separate returns on a joint one, and where an ITIN goes", () => {
    const virginia = rules.states.find((state) => state.code === "VA")!;
    const toDo = (file: string) => {
      const evaluation = new Evaluation(rules, caseInput(file));
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(virginia, stateJoint(virginia, true, line), line);
    };
    const joint = toDo("va-joint-children.json");
    expect(joint[0]).toBe(virginia.toDo.joint);
    expect(joint.slice(1).map((text) => text.slice(0, 40))).toEqual([
      "Taxi doesn't claim these Virginia deduct",
      "Virginia subtracts income from many U.S.",
      "A couple who file a joint federal return",
    ]);
    const itin = toDo("va-itin-low-income.json");
    expect(itin[0]).toBe(virginia.toDo.alone);
    expect(itin.slice(1).map((text) => text.slice(0, 40))).toEqual([
      "Taxi doesn't claim these Virginia deduct",
      "Virginia subtracts income from many U.S.",
      "If you have an ITIN instead of a Social ",
    ]);
    // Finish says the notes in short, apart from how to file: alone while a form isn't out (SUG-10200).
    expect(virginia.disclosures).toMatch(/^Taxi doesn't claim some of Virginia's deductions .* though Taxi prepares a joint one/);
    expect(virginia.finish).not.toMatch(/doesn't claim|joint/);
  });

  it("refuses a Schedule CR credit (R1), and stops the printing", () => {
    const input = caseInput("va-single.json");
    input.answers.p1!.vaCredits = true;
    expect(unhandled(input)).toEqual([CREDITS]);
    expect(blockers(input).join(" ")).toContain(CREDITS);
  });

  it("refuses income Virginia subtracts that Taxi doesn't work out (R2), the person's and, filing jointly, the spouse's", () => {
    const input = caseInput("va-joint-children.json");
    input.answers.p2!.vaSubtractions = true;
    expect(unhandled(input)).toEqual([SUBTRACTIONS]);
    expect(blockers(input).join(" ")).toContain(SUBTRACTIONS);
    input.answers.p2!.vaSubtractions = false;
    input.answers.p1!.vaSubtractions = true;
    expect(unhandled(input)).toEqual([SUBTRACTIONS]);
  });

  it("refuses a senior or blind filer who could take a low-income credit instead (R3a), and not one who couldn't", () => {
    // va-hoh-care's head of household, born in 1960: 66, with a federal earned income credit.
    const input = caseInput("va-hoh-care.json");
    input.people[0]!.birthDate = "1960-05-05";
    expect(unhandled(input)).toEqual([SENIOR]);
    expect(blockers(input).join(" ")).toContain(SENIOR);
    // Seniors over the guideline, or under it with no tax left: nothing to choose.
    expect(unhandled(caseInput("va-senior-blind.json"))).toEqual([]);
    expect(unhandled(caseInput("va-separate-seniors.json"))).toEqual([]);
    expect(unhandled(caseInput("va-separate-seniors.json"), "p2")).toEqual([]);
  });

  it("works out a separate spouse with no Virginia return as if they filed one: their Treasury interest off, their other subtractions refused (F10)", () => {
    // va-separate with Ana in North Carolina: Sam $13,000 of wages, Ana $4,000 of wages and $6,000 of Treasury interest.
    // As a Virginia return would, Ana's VAGI is $4,000 (Instructions, p.26, line 10), so the family's $17,000 is under the
    // $21,640 guideline for 2: R3(b), where federal AGI less benefits ($10,000, $23,000 for the family) refused nothing.
    const input = caseInput("va-separate.json");
    input.people.find((person) => person.id === "p2")!.province = "NC";
    const wages = (person: string, amount: string, state: string) => Object.assign(input.slips.find((slip) => slip.person === person && slip.type === "W2")!.boxes, {
      "1": amount, "2": "0", "4": String(Number(amount) * 0.062), "5": amount, "6": String(Number(amount) * 0.0145), "15": state, "16": amount, "17": "100",
    });
    wages("p1", "13000", "VA");
    wages("p2", "4000", "NC");
    input.slips.find((slip) => slip.person === "p2" && slip.type === "INT")!.boxes = { "3": "6000" };
    Object.assign(input.answers.p1!, { vaEstimatedPayments: "0", vaOverpaymentApplied: "0" });
    const evaluation = new Evaluation(rules, input);
    expect(["VA.spouseVagi", "VAADJ.10", "VA.guideline"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["4000", "17000", "21640"]);
    expect(unhandled(input)).toEqual([SEPARATE]);
    // No Treasury interest, $10,000 of wages: the family's $23,000 is over the guideline, unless the income Virginia would
    // subtract for Ana (asked of her) brings it under, which Taxi doesn't work out.
    input.slips.find((slip) => slip.person === "p2" && slip.type === "INT")!.boxes = { "3": "0" };
    wages("p2", "10000", "NC");
    expect(unhandled(input)).toEqual([]);
    input.answers.p2!.vaSubtractions = true;
    expect(unhandled(input)).toEqual([SPOUSE_SUBTRACTIONS]);
    expect(unhandled(input, "p2")).toEqual([]);
  });

  it("refuses the same for a family 65 or older or blind, where R3(a) tests the same family VAGI (F22)", () => {
    // The case above with Ana 68 (Taxi Lead, SUG-10039): Sam $13,000 of wages in Virginia, Ana $10,000 in North Carolina.
    // Her age bars the credit unless the family could take it instead (R3a), which compares the same line 10 ($23,000)
    // with the $21,640 guideline: the income Virginia would subtract for her can bring it under, so her yes is refused.
    const input = caseInput("va-separate.json");
    Object.assign(input.people.find((person) => person.id === "p2")!, { province: "NC", birthDate: "1958-05-05" });
    const wages = (person: string, amount: string, state: string) => Object.assign(input.slips.find((slip) => slip.person === person && slip.type === "W2")!.boxes, {
      "1": amount, "2": "0", "4": String(Number(amount) * 0.062), "5": amount, "6": String(Number(amount) * 0.0145), "15": state, "16": amount, "17": "100",
    });
    wages("p1", "13000", "VA");
    wages("p2", "10000", "NC");
    input.slips = input.slips.filter((slip) => slip.type !== "INT");
    input.answers.p2!.hasInterest = false;
    Object.assign(input.answers.p1!, { vaEstimatedPayments: "0", vaOverpaymentApplied: "0" });
    input.answers.p2!.vaSubtractions = true;
    const lines = (ids: string[], person = "p1") => {
      const evaluation = new Evaluation(rules, input);
      return ids.map((id) => evaluation.line(person, id).value?.toString());
    };
    expect(lines(["F1040.27a", "VA.familyAgeOrBlind", "VAADJ.10", "VA.guideline", "VA.barred", "VA.tax"])).toEqual(["0", "1", "23000", "21640", "1", "70"]);
    expect(lines(["F760.4"], "p2")).toEqual(["0"]);
    expect(unhandled(input)).toEqual([SPOUSE_SUBTRACTIONS]);
    expect(unhandled(input, "p2")).toEqual([]);
    expect(blockers(input).join(" ")).toContain(SPOUSE_SUBTRACTIONS);
    // Nothing for Virginia to subtract: line 10 stands over the guideline, so nothing is refused and the credit stays barred.
    input.answers.p2!.vaSubtractions = false;
    expect(unhandled(input)).toEqual([]);
    expect(lines(["VA.barred", "VAADJ.13", "F760.23"])).toEqual(["1", "0", "0"]);
    // No tax for the credit to take (Sam's $11,000 is under the filing threshold, Ana has $12,000): nothing is refused.
    input.answers.p2!.vaSubtractions = true;
    wages("p1", "11000", "VA");
    wages("p2", "12000", "NC");
    expect(lines(["VAADJ.10", "VA.tax", "F760.17"])).toEqual(["23000", "0", "0"]);
    expect(unhandled(input)).toEqual([]);
    // Nor is Ana asked, since her answer can't change anything here.
    delete input.answers.p2!.vaSubtractions;
    expect(new Evaluation(rules, input).result().people.find((each) => each.personId === "p2")!.questions).not.toContain("vaSubtractions");
    input.answers.p2!.vaSubtractions = true;
    // A federal earned income credit (Sam claims a child, and lived apart from Ana for the last 6 months; $20,000 against
    // $27,320 for three): R3(a) refuses on its own.
    input.family.dependants = [structuredClone(caseInput("va-joint-children.json").family.dependants[1]!)];
    Object.assign(input.answers.p1!, { livedApartLastSixMonths: true, paidHalfOfHome: false, wantsPublicBenefit: "yes", publicBenefitEligible: "yes", qualifyingChildOfOther: "no", priorYearCare: false, priorDisallowedEic: false, priorDisallowedCtc: false });
    wages("p1", "20000", "VA");
    wages("p2", "10000", "NC");
    const eic = lines(["F1040.27a", "F1040.32b", "VAADJ.10", "VA.guideline"]);
    expect(Number(eic[0])).toBeGreaterThan(0);
    expect(eic.slice(1)).toEqual(["0", "30000", "27320"]);
    expect(unhandled(input)).toEqual([SENIOR]);
  });

  it("refuses separate returns whose family is at or under the poverty guideline (R3b) where either has Virginia tax, on both returns (F13)", () => {
    // va-separate-under-guideline-tax: Sam's $13,000 has $70 of tax for the credit for low-income individuals to take,
    // and only one of the two returns may claim it, so both are refused.
    const input = caseInput("va-separate-under-guideline-tax.json");
    expect(unhandled(input, "p1")).toEqual([SEPARATE]);
    expect(unhandled(input, "p2")).toEqual([SEPARATE]);
    expect(blockers(input).join(" ")).toContain(SEPARATE);
    // Sam at $11,000, under the filing threshold: no tax on either return, so the credit is worth $0 on both and nothing
    // is refused (SUG-10103, F13; va-separate-under-guideline-no-tax at $9,000 and $8,000).
    setWages(input, 11000);
    const lines = (ids: string[], person = "p1") => ids.map((id) => new Evaluation(rules, input).line(person, id).value?.toString());
    expect(lines(["VAADJ.10", "VA.guideline", "VA.tax"])).toEqual(["19000", "21640", "0"]);
    expect(lines(["VA.tax"], "p2")).toEqual(["0"]);
    expect(unhandled(input, "p1")).toEqual([]);
    expect(unhandled(input, "p2")).toEqual([]);
    // Over it: va-separate itself.
    expect(unhandled(caseInput("va-separate.json"))).toEqual([]);
    // Sam at $8,000, with no tax, and Ana at $13,000 with income Virginia subtracts, which Taxi doesn't work out (her
    // return is refused): her tax without it, $70, is the most it can be, so Sam's return is refused too, erring only
    // towards refusing.
    const upper = caseInput("va-separate-under-guideline-tax.json");
    setWages(upper, 8000);
    setWages(upper, 13000, "p2");
    upper.slips = upper.slips.filter((slip) => slip.type !== "INT");
    upper.answers.p2!.hasInterest = false;
    upper.answers.p2!.vaSubtractions = true;
    expect(["VA.tax", "VAADJ.10", "VA.guideline"].map((id) => new Evaluation(rules, upper).line("p1", id).value?.toString())).toEqual(["0", "21000", "21640"]);
    expect(new Evaluation(rules, upper).line("p2", "VA.tax").value?.toString()).toBe("70");
    expect(unhandled(upper, "p2")).toEqual([SUBTRACTIONS, SEPARATE]);
    expect(unhandled(upper)).toEqual([SEPARATE]);
    // A spouse with no Virginia return (Ana in North Carolina) may still claim the credit on Form 763, and the household
    // rule binds both returns (Va. Code 58.1-339.8(B)(3)(c)), so this return's own tax is enough: Sam's $70 is refused,
    // and under the threshold, with no earned income credit, nothing is.
    input.people.find((person) => person.id === "p2")!.province = "NC";
    input.slips.find((slip) => slip.person === "p2" && slip.type === "W2")!.boxes["15"] = "NC";
    expect(unhandled(input)).toEqual([]);
    setWages(input, 13000);
    expect(lines(["VA.spouseVagi", "VAADJ.10", "VA.tax"])).toEqual(["8000", "21000", "70"]);
    expect(unhandled(input)).toEqual([SEPARATE]);
    // ... and so is this return's federal earned income credit, whose Virginia credit would rule out the spouse's
    // low-income credit there (va-separate-under-guideline-eic-dependant-claims with Rae in North Carolina: no tax).
    const eic = caseInput("va-separate-under-guideline-eic-dependant-claims.json");
    eic.people.find((person) => person.id === "p2")!.province = "NC";
    eic.slips.find((slip) => slip.person === "p2" && slip.type === "W2")!.boxes["15"] = "NC";
    expect(["F1040.27a", "VA.tax"].map((id) => new Evaluation(rules, eic).line("p1", id).value?.toString())).toEqual(["4410", "0"]);
    expect(unhandled(eic)).toEqual([SEPARATE]);
    // The same for a spouse who moved into or out of Virginia during the year (Rae files Form 760PY, which prorates the
    // deductions and exemptions, so her Form 760 tax of $0 isn't her tax there): this return's federal credit is enough.
    const moved = caseInput("va-separate-under-guideline-eic-dependant-claims.json");
    Object.assign(moved.answers.p1!, { vaDependantClaims: false });
    Object.assign(moved.answers.p2!, { livedInStateAllYear: false });
    expect(new Evaluation(rules, moved).line("p2", "VA.tax").value?.toString()).toBe("0");
    expect(unhandled(moved)).toEqual([SEPARATE]);
  });

  it("asks a separate return's dependants' income when the spouse's loss brings the family under the guideline", () => {
    // va-separate, with a child the filer claims: the filer's VAGI ($27,500) is over the guideline for three ($27,320),
    // but the spouse's capital loss ($1,500, the limit filing separately) brings the two under it, so the child's $3,000
    // counts on line 10: $29,000, over the guideline, and no separate return is refused (R3b).
    const input = caseInput("va-separate.json");
    const child = structuredClone(caseInput("va-joint-children.json").family.dependants[1]!);
    input.family.dependants = [child];
    Object.assign(input.slips.find((slip) => slip.person === "p1" && slip.type === "W2")!.boxes, {
      "1": "27500", "2": "0", "4": "1705", "5": "27500", "6": "398.75", "16": "27500", "17": "100",
    });
    input.slips = input.slips.filter((slip) => slip.person === "p1");
    input.slips.push({ id: "p2-b-0", person: "p2", type: "B", issuer: "Example Broker", boxes: { CAT: "A", "1D": "1000", "1E": "3000" } });
    Object.assign(input.answers.p2!, { hasWages: false, hasInterest: false, hasBrokerSales: true, brokerBasisCorrection: false });
    Object.assign(input.answers.p1!, { livedApartLastSixMonths: false, vaDependantIncome: "3000" });
    const evaluation = new Evaluation(rules, input);
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect([line("F760.9"), line("F1040.11a", "p2"), line("VAADJ.10"), line("VAADJ.11"), line("VA.guideline")]).toEqual(["27500", "-1500", "29000", "3", "27320"]);
    expect(unhandled(input, "p1")).toEqual([]);
    expect(unhandled(input, "p2")).toEqual([]);
    // A dependant's loss isn't counted: line 10 is then at least the family's VAGI, so the gate above still holds.
    input.answers.p1!.vaDependantIncome = "-2000";
    expect(new Evaluation(rules, input).line("p1", "VAADJ.10").value?.toString()).toBe("26000");
  });

  it("bars the credit for low-income individuals on a separate return when the spouse is 65 or older", () => {
    // va-separate at a low income, the spouse 71: the family is over the guideline for two before the age deduction.
    const input = caseInput("va-separate.json");
    input.people.find((person) => person.id === "p2")!.birthDate = "1955-05-05";
    for (const slip of input.slips.filter((each) => each.type === "W2")) {
      const wages = slip.person === "p1" ? "14000" : "8000";
      Object.assign(slip.boxes, { "1": wages, "2": "0", "4": String(Number(wages) * 0.062), "5": wages, "6": String(Number(wages) * 0.0145), "16": wages, "17": "100" });
    }
    const evaluation = new Evaluation(rules, input);
    expect(unhandled(input, "p1")).toEqual([]);
    expect(unhandled(input, "p2")).toEqual([]);
    expect(evaluation.line("p1", "F760.18").value!.isZero()).toBe(false);
    expect(evaluation.line("p1", "VA.barred").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "VAADJ.13").value?.toString()).toBe("0");
  });

  it("refuses a separate return whose spouse isn't in the year when the age deduction or the credit needs their income (R3c)", () => {
    const input = caseInput("va-separate.json");
    input.people = input.people.filter((person) => person.id === "p1");
    delete input.answers.p2;
    input.slips = input.slips.filter((slip) => slip.person === "p1");
    input.people[0]!.birthDate = "1960-05-05";
    expect(unhandled(input)).toContain(SPOUSE_AWAY);
    input.people[0]!.birthDate = "1980-05-05";
    expect(unhandled(input)).not.toContain(SPOUSE_AWAY);
    // Figures revision 3 (SUG-10006): line 11 lists the spouse on every separate return, so the filer's VAGI is compared
    // with the guideline for two. Born 1990, VAGI $17,000, no dependants: over $15,960 for one, under $21,640 for two.
    input.people[0]!.birthDate = "1990-05-05";
    const wages = (amount: string) => Object.assign(input.slips.find((slip) => slip.type === "W2")!.boxes, {
      "1": amount, "2": "0", "4": String(Number(amount) * 0.062), "5": amount, "6": String(Number(amount) * 0.0145), "16": amount, "17": "100",
    });
    wages("17000");
    const evaluation = new Evaluation(rules, input);
    expect(["F760.9", "VAADJ.10", "VAADJ.11"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["17000", "17000", "2"]);
    expect(unhandled(input)).toEqual([SPOUSE_AWAY]);
    wages("22000");
    expect(unhandled(input)).toEqual([]);
  });

  it("refuses a married head of household when the age deduction or the credit needs the spouse's income, in this year or not (V2, V3)", () => {
    // SUG-10560 §2.3: married, Filing Status 1 still counts both spouses' income for the age deduction, on the married
    // limit, and lists the spouse on Schedule ADJ line 11. Route (ii), the spouse not in the year, 66: refused.
    const input = caseInput("va-married-hoh-age-deduction.json");
    const lines = (each: EngineInput, ids: string[]) => ids.map((id) => new Evaluation(rules, each).line("p1", id).value?.toString());
    const wages = (each: EngineInput, amount: string) => Object.assign(each.slips.find((slip) => slip.person === "p1" && slip.type === "W2")!.boxes, {
      "1": amount, "2": "0", "4": (Number(amount) * 0.062).toFixed(2), "5": amount, "6": (Number(amount) * 0.0145).toFixed(2), "15": "VA", "16": amount, "17": "100",
    });
    expect(unhandled(input)).toEqual([MARRIED_HOH]);
    expect(lines(input, ["VA.married", "VAAGE.9", "VAADJ.11", "VA.guideline"])).toEqual(["1", "75000", "3", "27320"]);
    // Under 65, VAGI $70,000 is over the guideline for three: nothing needs the spouse's income.
    input.people[0]!.birthDate = "1980-03-03";
    expect(unhandled(input)).toEqual([]);
    // At $20,000 the credit for low-income individuals could need it, and at the guideline itself, $27,320, too; a dollar
    // over it, it can't.
    wages(input, "20000");
    expect(unhandled(input)).toEqual([MARRIED_HOH]);
    wages(input, "27320");
    expect(unhandled(input)).toEqual([MARRIED_HOH]);
    wages(input, "27321");
    expect(unhandled(input)).toEqual([]);
    // With the spouse's return in this year too (care-separate-living-apart in Virginia): the same, and the separate
    // return's refusal, which says the spouse isn't in this year, doesn't apply.
    const couple = movedToVirginia("care-separate-living-apart.json");
    expect(lines(couple, ["US.marriedHoh", "US.separate", "VAADJ.11", "VA.guideline"])).toEqual(["1", "0", "3", "27320"]);
    expect(unhandled(couple)).toEqual([]);
    wages(couple, "20000");
    expect(unhandled(couple)).toEqual([MARRIED_HOH]);
    expect(unhandled(couple)).not.toContain(SPOUSE_AWAY);
    // 66 with $70,000, VAGI over the guideline: the income-based age deduction alone needs the spouse's income.
    couple.people.find((person) => person.id === "p1")!.birthDate = "1960-03-03";
    wages(couple, "70000");
    expect(lines(couple, ["VA.ownAgeIncome", "F760.9", "VA.guideline"])).toEqual(["1", "58000", "27320"]);
    expect(unhandled(couple)).toEqual([MARRIED_HOH]);
  });

  it("asks whether a spouse whose return it doesn't read claims what bars the earned income credit, only where Virginia's credit is $1 or more (SUG-10581, P1)", () => {
    // va-eic-hoh-spouse-claims-nothing: a married head of household with a federal earned income credit of $3,447.
    const hoh = caseInput("va-eic-hoh-spouse-claims-nothing.json");
    delete hoh.answers.p1!.vaSpouseClaims;
    expect(spouseAsked(hoh)).toEqual(["vaSpouseClaims"]);
    // At or under the guideline for the family of three ($27,320) the return is already refused: nothing to ask.
    setWages(hoh, 27320);
    expect(unhandled(hoh)).toEqual([MARRIED_HOH]);
    expect(spouseAsked(hoh)).toEqual([]);
    // Three children and $62,950 of wages: a federal credit of $2 (the EIC Table's footnoted cell), whose 20% is $0, so
    // the spouse's claims change nothing; $10 a row before, 20% is $2.
    const three = caseInput("va-low-income-hoh-spouse-family-none.json");
    delete three.answers.p1!.vaSpouseClaims;
    three.family.dependants.push({ ...structuredClone(three.family.dependants[0]!), id: "d3", name: "Tess Moreno", birthDate: "2020-06-06" });
    setWages(three, 62950);
    const credit = (input: EngineInput) => ["F1040.27a", "VAADJ.16b"].map((id) => new Evaluation(rules, input).line("p1", id).value?.toString());
    expect(credit(three)).toEqual(["2", "0"]);
    expect(spouseAsked(three)).not.toContain("vaSpouseClaims");
    setWages(three, 62900);
    expect(credit(three)).toEqual(["10", "2"]);
    expect(spouseAsked(three)).toContain("vaSpouseClaims");
    // A joint return reads both spouses' claims.
    expect(spouseAsked(caseInput("va-joint-eic-one-earner.json"))).toEqual([]);
    // Filing separately with the spouse's Virginia return in this year: asked only when their subtractions aren't worked
    // out (va-eic-separate-couple-spouse-subtractions), as their age and blindness are read.
    const couple = caseInput("va-eic-separate-couple-spouse-subtractions.json");
    delete couple.answers.p1!.vaSpouseClaims;
    expect(spouseAsked(couple)).toEqual(["vaSpouseClaims"]);
    couple.answers.p2!.vaSubtractions = false;
    expect(spouseAsked(couple)).toEqual([]);
    expect(unhandled(couple, "p2")).toEqual([]);
    // A spouse in this year who isn't a Virginia resident (North Carolina, working there) may still file a Virginia
    // part-year or nonresident return, which Taxi doesn't prepare: asked.
    couple.people.find((person) => person.id === "p2")!.province = "NC";
    Object.assign(couple.slips.find((slip) => slip.person === "p2" && slip.type === "W2")!.boxes, { "15": "NC" });
    expect(new Evaluation(rules, couple).line("p2", "VA.files").value?.toString()).toBe("0");
    expect(spouseAsked(couple)).toEqual(["vaSpouseClaims"]);
    couple.answers.p1!.vaSpouseClaims = true;
    expect(["VA.barred", "VAADJ.16b"].map((id) => new Evaluation(rules, couple).line("p1", id).value?.toString())).toEqual(["1", "0"]);
    expect(unhandled(couple)).toEqual([]);
  });

  it("names, of a spouse's subtractions, only those that bar the earned income credit, and counts each dependant on the spouse's return, a child of both too (SUG-10729)", () => {
    // Only Schedule ADJ codes 28, 38 and 39 bar the credits (Va. Code 58.1-339.8(D)); combat zone pay and military
    // retirement don't. Line 10 of a separate return counts every dependant the spouse claims (58.1-339.8(A)).
    const claims = rules.questions.get("vaSpouseClaims")!;
    expect(claims.ask).toContain("the subtraction for Virginia National Guard pay, military basic pay or a federal or state employee's salary (Schedule ADJ code 28, 38 or 39)");
    expect(claims.help).toContain("or for the salary of a federal or state employee whose total salary from all employment is $15,000 or less (Schedule ADJ codes 28, 38 and 39)");
    // "Any of them" means the list, so the subtractions that don't count come after the sentence that bars the credit.
    expect(claims.help).toContain("or the credit for low-income individuals. If your spouse claims any of them, you can't claim Virginia's earned income credit. Other subtractions, such as for combat zone pay or military retirement, don't count.");
    const family = rules.questions.get("vaSpouseFamily")!;
    expect(family.ask).toBe("Your spouse had a loss for 2026 as Virginia counts income, or claims any dependants on their own return");
    expect(family.help).toContain("the dependants your spouse claims on their own return, a child of you both included, with their income");
  });

  it("asks about a spouse's loss or dependants of their own only where the low-income credit could beat the earned income credit (SUG-10581, P23)", () => {
    // va-eic-hoh-spouse-claims-nothing at $32,800: the Virginia earned income credit is $600 (20% of $2,999), the credit
    // for low-income individuals at most min(2 x $300, $1,018 of tax), the same: line 17 takes $600 whatever the
    // family's VAGI. At $32,850 it is $598, and the low-income credit could beat it.
    const input = caseInput("va-eic-hoh-spouse-claims-nothing.json");
    setWages(input, 32800);
    const lines = (ids: string[]) => ids.map((id) => new Evaluation(rules, input).line("p1", id).value?.toString());
    expect(lines(["VA.exemptionCount", "VA.tax", "VAADJ.16b"])).toEqual(["2", "1018", "600"]);
    expect(spouseAsked(input)).toEqual(["vaSpouseClaims"]);
    setWages(input, 32850);
    expect(lines(["VAADJ.16b"])).toEqual(["598"]);
    expect(spouseAsked(input)).toEqual(["vaSpouseClaims", "vaSpouseFamily"]);
    // When the spouse's claims bar the credits, nothing about the family can change them.
    input.answers.p1!.vaSpouseClaims = true;
    expect(spouseAsked(input)).toEqual(["vaSpouseClaims"]);
    // Filing separately without the spouse, with no earned income credit and tax (va-low-income-separate-spouse-family).
    const separate = caseInput("va-low-income-separate-spouse-family.json");
    expect(spouseAsked(separate)).toEqual(["vaSpouseFamily"]);
    expect(unhandled(separate)).toEqual([SPOUSE_FAMILY]);
    separate.answers.p1!.vaSpouseFamily = false;
    expect(unhandled(separate)).toEqual([]);
  });

  it("asks whether the spouse claims a credit where a full age deduction or an exemption for 65 or older or blind changes the tax (SUG-10581, P1r)", () => {
    // va-age-full-separate-spouse-credit (89, VAGI $28,000), itemizing a $39,046 mortgage's interest: taxable income
    // without the $12,000 age deduction and the $800 exemption is $24, whose 2% rounds to $0, so neither benefit
    // changes the tax. With $39,045 it is $25, whose tax is $1.
    const input = caseInput("va-age-full-separate-spouse-credit.json");
    delete input.answers.p1!.vaSpouseCredit;
    Object.assign(input.answers.p1!, {
      hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0",
      mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0",
    });
    input.slips.push({ id: "p1-1098-0", person: "p1", type: "F1098", issuer: "Valley Mortgage", boxes: { "1": "39046", "2": "300000" } });
    const lines = (ids: string[]) => ids.map((id) => new Evaluation(rules, input).line("p1", id).value?.toString());
    expect(lines(["F760.9", "F760.4", "VA.exemptionsB", "F760.10", "F760.15"])).toEqual(["28000", "12000", "800", "39046", "-12776"]);
    expect(spouseAsked(input)).toEqual([]);
    input.slips.find((slip) => slip.type === "F1098")!.boxes["1"] = "39045";
    expect(lines(["F760.15"])).toEqual(["-12775"]);
    expect(spouseAsked(input)).toEqual(["vaSpouseCredit"]);
    // A blind filer under 65, over the guideline for two ($21,640), with tax: the $800 exemption alone. It saves $46
    // ($1,486 less $1,440), less than the $300 credit a spouse's loss could bring, so the family is asked about too.
    const blind = caseInput("va-age-full-separate-spouse-credit.json");
    blind.people[0]!.birthDate = "1980-06-15";
    blind.answers.p1!.isBlind = true;
    expect(spouseAsked(blind)).toEqual(["vaSpouseFamily", "vaSpouseCredit"]);
    expect(unhandled(blind)).toEqual([SPOUSE_CREDIT]);
    blind.answers.p1!.vaSpouseCredit = false;
    expect(unhandled(blind)).toEqual([]);
    // With a federal earned income credit, R3(a) already refuses a blind filer: nothing more to ask.
    const hoh = caseInput("va-eic-hoh-spouse-claims-nothing.json");
    delete hoh.answers.p1!.vaSpouseClaims;
    hoh.answers.p1!.isBlind = true;
    expect(unhandled(hoh)).toEqual([SENIOR]);
    expect(spouseAsked(hoh)).toEqual([]);
    // An income-based age deduction (66) needs the spouse's income: already refused, nothing asked.
    const senior = caseInput("va-age-full-separate-spouse-credit.json");
    delete senior.answers.p1!.vaSpouseCredit;
    senior.people[0]!.birthDate = "1960-06-15";
    expect(unhandled(senior)).toEqual([SPOUSE_AWAY]);
    expect(spouseAsked(senior)).toEqual([]);
  });

  it("asks a filer with the full age deduction and no tax whether a spouse in this year who isn't a Virginia resident claims a credit, where income Virginia subtracts could bring the family under the guideline (SUG-10699, F2)", () => {
    // va-age-full-separate-nonresident-spouse-low-income without the children, and Max at $25,000: the family's VAGI of
    // $33,000 is over the guideline for two ($21,640) and Ada's tax is $0. Taxi doesn't take income Virginia subtracts
    // out of Max's VAGI, so only with such income could his Form 763 claim the credit for low-income individuals.
    const input = caseInput("va-age-full-separate-nonresident-spouse-low-income.json");
    delete input.answers.p1!.vaSpouseCredit;
    input.family.dependants = [];
    setWages(input, 25000, "p2");
    const lines = (ids: string[]) => ids.map((id) => new Evaluation(rules, input).line("p1", id).value?.toString());
    expect(lines(["VA.familyVagi", "VA.guideline", "VA.tax"])).toEqual(["33000", "21640", "0"]);
    input.answers.p2!.vaSubtractions = true;
    expect(spouseAsked(input)).toEqual(["vaSpouseCredit"]);
    input.answers.p2!.vaSubtractions = false;
    expect(spouseAsked(input)).toEqual([]);
  });

  it("changes nothing on a stale yes, once its question isn't asked (SUG-10581)", () => {
    /** The input with the answers, and without them: neither asks them, and every line and refusal is the same. */
    const stale = (input: EngineInput, answers: Record<string, boolean>, why: string) => {
      const without = structuredClone(input);
      for (const id of Object.keys(answers)) delete without.answers.p1![id];
      Object.assign(input.answers.p1!, answers);
      for (const id of Object.keys(answers)) expect(spouseAsked(input), why).not.toContain(id);
      expect(everything(input), why).toEqual(everything(without));
    };
    // vaSpouseClaims: no federal earned income credit (living with the spouse), VAGI at or under the guideline, a joint return.
    const together = caseInput("va-eic-separate-spouse-claims-age.json");
    together.answers.p1!.livedApartLastSixMonths = false;
    together.answers.p1!.vaSpouseFamily = false;
    stale(together, { vaSpouseClaims: true }, "no earned income credit");
    const under = caseInput("va-eic-hoh-spouse-claims-age.json");
    setWages(under, 27000);
    stale(under, { vaSpouseClaims: true }, "at or under the guideline");
    stale(caseInput("va-joint-eic-one-earner.json"), { vaSpouseClaims: true }, "a joint return");
    // vaSpouseFamily: the earned income credit beats the low-income credit, at or under the guideline, a joint return.
    stale(caseInput("va-eic-hoh-spouse-claims-nothing.json"), { vaSpouseFamily: true }, "the earned income credit is larger");
    const family = caseInput("va-low-income-hoh-spouse-family.json");
    setWages(family, 32000);
    stale(family, { vaSpouseFamily: true }, "at or under the guideline");
    stale(caseInput("va-joint-children.json"), { vaSpouseFamily: true }, "a joint return");
    // vaSpouseCredit: no age deduction or exemption for 65 or older or blind, at or under the guideline, a joint return.
    const young = caseInput("va-age-full-separate-spouse-credit.json");
    delete young.answers.p1!.vaSpouseCredit;
    young.people[0]!.birthDate = "1980-06-15";
    young.answers.p1!.vaSpouseFamily = false;
    stale(young, { vaSpouseCredit: true }, "no age benefits");
    const low = caseInput("va-age-full-separate-spouse-credit.json");
    delete low.answers.p1!.vaSpouseCredit;
    setWages(low, 33000);
    stale(low, { vaSpouseCredit: true }, "at or under the guideline");
    stale(caseInput("va-retirees-joint.json"), { vaSpouseCredit: true }, "a joint return");
    // ... and where the benefits don't change the tax ($24 of taxable income without them), or R3(a) already refuses.
    const itemizing = caseInput("va-age-full-separate-spouse-credit.json");
    delete itemizing.answers.p1!.vaSpouseCredit;
    Object.assign(itemizing.answers.p1!, {
      hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0",
      mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0",
    });
    itemizing.slips.push({ id: "p1-1098-0", person: "p1", type: "F1098", issuer: "Valley Mortgage", boxes: { "1": "39046", "2": "300000" } });
    stale(itemizing, { vaSpouseCredit: true }, "no change in the tax");
    const blindHoh = caseInput("va-eic-hoh-spouse-claims-nothing.json");
    delete blindHoh.answers.p1!.vaSpouseClaims;
    blindHoh.answers.p1!.isBlind = true;
    stale(blindHoh, { vaSpouseCredit: true }, "R3(a) refuses");
  });

  it("asks whether a dependant's own Virginia return claims what bars both credits, only where a credit is at stake and the return isn't refused anyway (SUG-10596, F7)", () => {
    const asked = (input: EngineInput, personId = "p1") =>
      new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.includes("vaDependantClaims");
    const lines = (input: EngineInput, ids: string[], personId = "p1") => ids.map((id) => new Evaluation(rules, input).line(personId, id).value?.toString());
    /** Not asked, a stale yes changes no line and no refusal of either return. */
    const stale = (input: EngineInput, why: string) => {
      const without = structuredClone(input);
      delete without.answers.p1!.vaDependantClaims;
      const yes = structuredClone(without);
      yes.answers.p1!.vaDependantClaims = true;
      expect(asked(yes), why).toBe(false);
      expect(everything(yes), why).toEqual(everything(without));
    };
    // The question names the items and the returns a dependant claims them on (Instructions p.26; Va. Code 58.1-339.8(D)).
    const question = rules.questions.get("vaDependantClaims")!;
    expect(question.ask).toBe(
      "Someone claimed as a dependant on your 2026 return, or on your spouse's, claims Virginia's age deduction, an exemption for 65 or older or blind, or the subtraction for Virginia National Guard pay, military basic pay or a federal or state employee's salary (subtraction code 28, 38 or 39) on their own return",
    );
    expect(question.help).toContain("On their own Virginia return (Form 760, 760PY or 763)");
    expect(question.help).toContain("Answer for the returns as they are filed, and No if none of these dependants files a Virginia return.");
    // Filing separately, a yes on either return bars both (the household's bar), and the help says so.
    expect(question.help).toContain("Filing separately, this counts for both of your returns: a yes on either one means neither credit on both.");
    // Code 39 is any federal or state employee's salary, not only Virginia's (p.21; Va. Code 58.1-322.02(16); SUG-10792).
    expect(question.help).toContain("or the salary of a federal or state employee whose total salary from all employment is $15,000 or less");
    expect(question.help).not.toContain("Virginia state salary");
    // Asked of va-dependant-claims-joint-none, and not while its federal earned income credit is missing: the answer is
    // read behind an if, which reads neither branch of a missing condition (`and` reads its right side then).
    const joint = caseInput("va-dependant-claims-joint-none.json");
    expect(asked(joint)).toBe(true);
    delete joint.answers.p1!.hasValidSSN;
    expect(new Evaluation(rules, joint).line("p1", "F1040.27a").status).toBe("missing");
    expect(asked(joint)).toBe(false);
    expect(spouseAsked(joint)).toEqual([]);
    // No credit at stake: a joint return over the guideline with no federal earned income credit, a single filer with the
    // low-income credit but no dependant, a federal credit of $2 (whose 20% is $0) over the guideline, and a dependant at
    // or under it with no tax (the filer is 22: no earned income credit without a child).
    stale(caseInput("va-joint-children.json"), "no credit at stake on a joint return");
    stale(caseInput("va-low-income-credit.json"), "no dependant");
    const three = caseInput("va-low-income-hoh-spouse-family-none.json");
    three.family.dependants.push({ ...structuredClone(three.family.dependants[0]!), id: "d3", name: "Tess Moreno", birthDate: "2020-06-06" });
    setWages(three, 62950);
    expect(lines(three, ["F1040.27a", "VAADJ.16b"])).toEqual(["2", "0"]);
    stale(three, "a federal credit of $2");
    setWages(three, 62900);
    expect(lines(three, ["F1040.27a", "VAADJ.16b"])).toEqual(["10", "2"]);
    expect(asked(three)).toBe(true);
    const noTax = caseInput("va-dependant-claims-parent-65.json");
    noTax.people[0]!.birthDate = "2004-07-07";
    setWages(noTax, 11000);
    expect(lines(noTax, ["F1040.27a", "VAADJ.10", "VA.guideline", "VA.tax"])).toEqual(["0", "12200", "21640", "0"]);
    stale(noTax, "no tax for the low-income credit, no earned income credit");
    // Refused anyway: a married head of household at or under the guideline (SUG-10580), and a separate couple over it
    // whose spouse files no Virginia return and has income Virginia subtracts (R3's fifth).
    const hoh = caseInput("va-eic-hoh-spouse-claims-nothing.json");
    setWages(hoh, 27320);
    expect(unhandled(hoh)).toEqual([MARRIED_HOH]);
    stale(hoh, "a married head of household at or under the guideline");
    const couple = caseInput("va-eic-separate-couple-spouse-subtractions.json");
    couple.answers.p1!.vaSpouseClaims = false;
    couple.people.find((person) => person.id === "p2")!.province = "NC";
    couple.slips.find((slip) => slip.person === "p2" && slip.type === "W2")!.boxes["15"] = "NC";
    expect(unhandled(couple)).toEqual([SPOUSE_SUBTRACTIONS]);
    stale(couple, "a spouse with no Virginia return and income Virginia subtracts");
    // Already barred: the spouse claims one of the items (vaSpouseClaims yes).
    stale(caseInput("va-eic-hoh-spouse-claims-age.json"), "the spouse's own claims bar the credits first");
    // Asked: filing separately without the spouse in Taxi (va-eic-hoh-spouse-claims-nothing without the home's cost, so
    // not a head of household), the spouse claiming nothing; and a separate couple whose only child the filer released
    // to the other parent, who may be the spouse, with no dependant on either return.
    const away = caseInput("va-eic-hoh-spouse-claims-nothing.json");
    away.answers.p1!.paidHalfOfHome = false;
    expect(lines(away, ["US.separate", "VA.spouseAway", "VAADJ.16b"])).toEqual(["1", "1", "689"]);
    expect(asked(away)).toBe(true);
    const released = caseInput("va-dependant-claims-separate-spouse-dependant.json");
    released.family.dependants = [released.family.dependants[0]!];
    released.family.dependants[0]!.answers!.releasedToOther = true;
    delete released.answers.p1!.vaDependantClaims;
    expect(lines(released, ["VA.ownDependants", "VAADJ.16b"])).toEqual(["0", "753"]);
    expect(lines(released, ["VA.ownDependants"], "p2")).toEqual(["0"]);
    expect(asked(released)).toBe(true);
    // A yes bars both credits, so the spouse's loss or dependants can't change them: vaSpouseFamily isn't asked, and the
    // return isn't refused (va-dependant-claims-hoh-spouse-family); on no, it is asked.
    const family = caseInput("va-dependant-claims-hoh-spouse-family.json");
    expect(spouseAsked(family)).toEqual(["vaSpouseClaims"]);
    expect(unhandled(family)).toEqual([]);
    family.answers.p1!.vaDependantClaims = false;
    expect(spouseAsked(family)).toEqual(["vaSpouseClaims", "vaSpouseFamily"]);
  });

  it("asks about the spouse's and the dependants' own claims on a separate return R3(b) no longer refuses, with no tax on either return (F13 with SUG-10581, F7)", () => {
    // va-separate-under-guideline-eic-dependant-claims: both returns under the filing threshold, so not refused, and
    // Gus's Virginia earned income credit of $882 is at stake: his daughter's code 39 bars it, and on No he gets it.
    const input = caseInput("va-separate-under-guideline-eic-dependant-claims.json");
    const lines = (ids: string[]) => ids.map((id) => new Evaluation(rules, input).line("p1", id).value?.toString());
    expect(lines(["VA.separateChoice", "VA.dependantClaimsAsked", "VA.barred", "VAADJ.16b", "F760.36"])).toEqual(["0", "1", "1", "0", "200"]);
    input.answers.p1!.vaDependantClaims = false;
    expect(lines(["VA.barred", "VAADJ.16b", "F760.36"])).toEqual(["0", "882", "1082"]);
    // Rae's subtractions aren't worked out (her return is refused), so Gus is asked about her claims too, under the
    // guideline now that it isn't refused.
    input.answers.p2!.vaSubtractions = true;
    expect(unhandled(input, "p2")).toEqual([SUBTRACTIONS]);
    expect(unhandled(input)).toEqual([]);
    expect(spouseAsked(input)).toEqual(["vaSpouseClaims"]);
    input.answers.p1!.vaSpouseClaims = true;
    expect(lines(["VA.barred", "VAADJ.16b"])).toEqual(["1", "0"]);
    // Neither is asked while Gus's federal earned income credit is missing.
    const missing = caseInput("va-separate-under-guideline-eic-dependant-claims.json");
    delete missing.answers.p1!.vaDependantClaims;
    delete missing.answers.p1!.hasValidSSN;
    missing.answers.p2!.vaSubtractions = true;
    expect(new Evaluation(rules, missing).line("p1", "F1040.27a").status).toBe("missing");
    expect(spouseAsked(missing)).toEqual([]);
    expect(new Evaluation(rules, missing).result().people.find((each) => each.personId === "p1")!.questions).not.toContain("vaDependantClaims");
  });

  it("bars the credits on both separate returns when either spouse says a dependant's own return claims what bars them (F7)", () => {
    // va-separate-under-guideline-eic-dependant-claims with Max claimed by Rae, who then has a federal earned income
    // credit of her own: both returns are asked, and p.26's bar is the household's ("any dependents claimed on your return
    // or on your spouse's return"), so a yes on either return bars both.
    const input = caseInput("va-separate-under-guideline-eic-dependant-claims.json");
    input.family.dependants[1]!.claimedBy = "p2";
    Object.assign(input.answers.p2!, { paidHalfOfHome: false, wantsPublicBenefit: "yes", publicBenefitEligible: "yes", qualifyingChildOfOther: "no", partnerNotMarried: false, vaDependantIncome: "0", priorYearCare: false, priorDisallowedEic: false, priorDisallowedCtc: false });
    const lines = (personId: string) => ["VA.dependantClaimsAsked", "VA.barred", "VAADJ.17"].map((id) => new Evaluation(rules, input).line(personId, id).value?.toString());
    Object.assign(input.answers.p1!, { vaDependantClaims: false });
    Object.assign(input.answers.p2!, { vaDependantClaims: false });
    expect([lines("p1"), lines("p2")]).toEqual([["1", "0", "750"], ["1", "0", "614"]]);
    for (const [gus, rae] of [[true, false], [false, true], [true, true]] as const) {
      input.answers.p1!.vaDependantClaims = gus;
      input.answers.p2!.vaDependantClaims = rae;
      expect([lines("p1"), lines("p2")], `Gus ${gus}, Rae ${rae}`).toEqual([["1", "1", "0"], ["1", "1", "0"]]);
    }
    // The same where Gus is also asked about Rae's own claims (her subtractions aren't worked out, so her return is
    // refused): on No to that, her yes still bars his credit.
    Object.assign(input.answers.p1!, { vaDependantClaims: false, vaSpouseClaims: false });
    Object.assign(input.answers.p2!, { vaDependantClaims: false, vaSubtractions: true });
    expect(spouseAsked(input)).toEqual(["vaSpouseClaims"]);
    expect(lines("p1")).toEqual(["1", "0", "750"]);
    input.answers.p2!.vaDependantClaims = true;
    expect(lines("p1")).toEqual(["1", "1", "0"]);
    expect(unhandled(input)).toEqual([]);
    expect(unhandled(input, "p2")).toEqual([SUBTRACTIONS]);
    // On Yes to that, his chain stops before his own vaDependantClaims: it isn't read, so it isn't asked, and her
    // return reads his bar, not his answer.
    Object.assign(input.answers.p1!, { vaSpouseClaims: true });
    Object.assign(input.answers.p2!, { vaDependantClaims: false });
    expect(new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!.questions).not.toContain("vaDependantClaims");
    expect(lines("p2").slice(0, 2)).toEqual(["1", "1"]);
    // The same for a married head of household (Gus pays over half the cost of the home) whose spouse files separately:
    // her yes bars his credits too, and his hers.
    const hoh = structuredClone(input);
    Object.assign(hoh.answers.p1!, { vaSpouseClaims: false, vaDependantClaims: false, paidHalfOfHome: true });
    Object.assign(hoh.answers.p2!, { vaSubtractions: false, vaDependantClaims: false });
    setWages(hoh, 28000);
    const hohLines = (personId: string) => ["VA.spouseAway", "VA.dependantClaimsAsked", "VA.barred", "VAADJ.16b"].map((id) => new Evaluation(rules, hoh).line(personId, id).value?.toString());
    expect([hohLines("p1"), hohLines("p2")]).toEqual([["1", "1", "0", "753"], ["0", "1", "0", "614"]]);
    for (const [gus, rae] of [[true, false], [false, true]] as const) {
      hoh.answers.p1!.vaDependantClaims = gus;
      hoh.answers.p2!.vaDependantClaims = rae;
      expect([hohLines("p1"), hohLines("p2")], `Gus ${gus}, Rae ${rae}`).toEqual([["1", "1", "1", "0"], ["0", "1", "1", "0"]]);
    }
    expect([unhandled(hoh), unhandled(hoh, "p2")]).toEqual([[], []]);
    // A spouse 65 or older doesn't bar him by her age alone: the family may take her exemption or his credit (p.10), and
    // he is asked which (vaSpouseClaims).
    Object.assign(hoh.answers.p1!, { vaDependantClaims: false, vaSpouseClaims: false });
    Object.assign(hoh.answers.p2!, { vaDependantClaims: false });
    hoh.people.find((person) => person.id === "p2")!.birthDate = "1958-05-05";
    expect(spouseAsked(hoh)).toEqual(["vaSpouseClaims"]);
    expect(hohLines("p1")).toEqual(["1", "1", "0", "753"]);
    hoh.answers.p1!.vaSpouseClaims = true;
    expect(hohLines("p1")).toEqual(["1", "1", "1", "0"]);
    expect(unhandled(hoh)).toEqual([]);
    // A yes on a return that isn't asked (Rae with no credit at stake, in the case as it is) changes nothing on the other.
    const one = caseInput("va-separate-under-guideline-eic-dependant-claims.json");
    Object.assign(one.answers.p1!, { vaDependantClaims: false });
    Object.assign(one.answers.p2!, { vaDependantClaims: true });
    expect(["VA.dependantClaimsAsked", "VA.barred", "VAADJ.17"].map((id) => new Evaluation(rules, one).line("p2", id).value?.toString())).toEqual(["0", "0", "0"]);
    expect(["VA.barred", "VAADJ.17"].map((id) => new Evaluation(rules, one).line("p1", id).value?.toString())).toEqual(["0", "882"]);
    expect(new Evaluation(rules, one).result().people.find((each) => each.personId === "p2")!.questions).not.toContain("vaDependantClaims");
    // The other way round, the case as it is: Gus's yes bars Rae's family too, though she isn't asked, so her line 12 is 0
    // ("If you qualify", p.26), not 1 (SUG-10792). Being claimed is the filer's own: a Rae someone can claim leaves Gus's.
    Object.assign(one.answers.p1!, { vaDependantClaims: true });
    Object.assign(one.answers.p2!, { vaDependantClaims: false });
    expect(["VA.dependantClaimsAsked", "VA.barred", "VAADJ.12", "VAADJ.13"].map((id) => new Evaluation(rules, one).line("p2", id).value?.toString())).toEqual(["0", "1", "0", "0"]);
    Object.assign(one.answers.p1!, { vaDependantClaims: false });
    one.answers.p2!.canBeClaimed = true;
    expect(["VA.barred", "VAADJ.17"].map((id) => new Evaluation(rules, one).line("p2", id).value?.toString())).toEqual(["1", "0"]);
    expect(["VA.barred", "VAADJ.17"].map((id) => new Evaluation(rules, one).line("p1", id).value?.toString())).toEqual(["0", "882"]);
  });

  it("asks someone who can be claimed whether they are, only where it could change a credit or decide a separate couple's refusal (SUG-10619)", () => {
    const asked = (input: EngineInput, personId = "p1") =>
      new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.includes("claimedAsDependent");
    const lines = (input: EngineInput, ids: string[], personId = "p1") => ids.map((id) => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null);
    /** Without the answer: not asked, and nothing waits for it. */
    const notAsked = (input: EngineInput, why: string, personId = "p1") => {
      delete input.answers[personId]!.claimedAsDependent;
      expect(asked(input, personId), why).toBe(false);
      expect(new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.missing, why).toEqual([]);
    };
    // The help says what Virginia's credits need: being claimed, not only someone who could claim you.
    const question = rules.questions.get("claimedAsDependent")!;
    expect(question.ask).toBe("Someone claims you as a dependent on their 2026 return");
    expect(question.help).toContain("They list you as a dependent on their return; that they could isn't enough.");
    expect(question.help).toContain(
      "On a Virginia return, you can't claim the credit for low-income individuals or the earned income credit either (Schedule ADJ, lines 13 and 16b). If no one claims you, being someone who could be claimed doesn't stop any of these by itself: their other rules still apply.",
    );
    // No Virginia return: kids-claimable-parent, in Florida, has a federal earned income credit of $1,709 and isn't asked.
    const florida = caseInput("kids-claimable-parent.json");
    expect(lines(florida, ["F1040.27a"])).toEqual(["1709"]);
    notAsked(florida, "no Virginia return");
    // va-claimable-not-claimed's Rowan, unanswered: asked, and Virginia's lines from VA.barred on wait for the answer.
    const rowan = caseInput("va-claimable-not-claimed.json");
    delete rowan.answers.p1!.claimedAsDependent;
    expect(asked(rowan)).toBe(true);
    expect(new Evaluation(rules, rowan).result().people[0]!.missing.map((each) => each.question)).toEqual(["claimedAsDependent"]);
    expect(["VA.claimedAsked", "VA.barred", "VAADJ.17", "F760.36"].map((id) => new Evaluation(rules, rowan).line("p1", id).status)).toEqual(["complete", "missing", "missing", "missing"]);
    // So is va-claimable-parent-eitc's Tess, whose Virginia earned income credit is at stake.
    const tess = caseInput("va-claimable-parent-eitc.json");
    delete tess.answers.p1!.claimedAsDependent;
    expect(asked(tess)).toBe(true);
    expect(new Evaluation(rules, tess).line("p1", "VAADJ.17").status).toBe("missing");
    // Another bar first: Rowan blind, whose 65 or blind exemption bars both credits, and R3(a) refuses, as before.
    const blind = caseInput("va-claimable-not-claimed.json");
    blind.answers.p1!.isBlind = true;
    notAsked(blind, "blind");
    expect(lines(blind, ["VA.barred"])).toEqual(["1"]);
    expect(unhandled(blind)).toEqual([SENIOR]);
    // Nothing at stake: no tax ($11,000 of wages), and over the guideline with no earned income credit ($17,000). Someone
    // who can be claimed is counted as barred there, which changes no credit.
    const noTax = caseInput("va-claimable-not-claimed.json");
    setWages(noTax, 11000);
    notAsked(noTax, "no tax");
    expect(lines(noTax, ["VA.tax", "VA.claimedAsked", "VA.barred", "VAADJ.12", "VAADJ.13", "VAADJ.17", "F760.36"])).toEqual(["0", "0", "1", "0", "0", "0", "400"]);
    const over = caseInput("va-claimable-not-claimed.json");
    setWages(over, 17000);
    notAsked(over, "over the guideline");
    expect(lines(over, ["VAADJ.10", "VA.guideline", "VA.claimedAsked", "F760.36"])).toEqual(["17000", "15960", "0", "164"]);
    // The earned income credit without a child, the person who can claim Rowan filing only for a refund: at 30, $40 of
    // wages give a federal credit of $2, whose 20% rounds to $0, so not asked; $130 give $10, a Virginia credit of $2.
    const refundOnly = caseInput("va-claimable-not-claimed.json");
    refundOnly.people[0]!.birthDate = "1996-05-05";
    Object.assign(refundOnly.answers.p1!, { claimerRefundOnly: true, qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes", priorDisallowedEic: false });
    setWages(refundOnly, 40);
    notAsked(refundOnly, "a federal credit of $2");
    expect(lines(refundOnly, ["F1040.27a"])).toEqual(["2"]);
    setWages(refundOnly, 130);
    expect(asked(refundOnly)).toBe(true);
    refundOnly.answers.p1!.claimedAsDependent = false;
    expect(lines(refundOnly, ["F1040.27a", "VA.barred", "VAADJ.16b"])).toEqual(["10", "0", "2"]);
    // A separate couple (va-claimable-separate-couple-refused): Ines has no tax and no earned income credit, so
    // VA.claimedAsked is 0, yet R3(b) refuses her return on her answer, as Theo has tax: asked. Theo, whom no one can claim,
    // isn't. With Theo at $11,000, neither has tax, so R3(b) refuses neither and asks nothing.
    const couple = caseInput("va-claimable-separate-couple-refused.json");
    delete couple.answers.p1!.claimedAsDependent;
    expect(lines(couple, ["VA.claimedAsked"])).toEqual(["0"]);
    expect(asked(couple)).toBe(true);
    expect(asked(couple, "p2")).toBe(false);
    const noTaxCouple = caseInput("va-claimable-separate-couple-refused.json");
    setWages(noTaxCouple, 11000, "p2");
    notAsked(noTaxCouple, "neither spouse has tax");
    expect([unhandled(noTaxCouple), unhandled(noTaxCouple, "p2")]).toEqual([[], []]);
  });

  it("asks whether someone who can be claimed is claimed before the spouse's and the dependants' own claims, and before the spouse's loss or dependants (SUG-10619, SUG-10620)", () => {
    const questions = (input: EngineInput) => new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!.questions;
    const lines = (input: EngineInput, ids: string[]) => ids.map((id) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null);
    /** The input as someone who can be claimed, with the answers given and those after them unanswered. */
    const claimable = (file: string, answers: Record<string, boolean>, setUp?: (input: EngineInput) => void) => {
      const input = caseInput(file);
      for (const id of ["claimedAsDependent", "vaSpouseClaims", "vaSpouseFamily", "vaSpouseCredit", "vaDependantClaims"]) delete input.answers.p1![id];
      setUp?.(input);
      Object.assign(input.answers.p1!, { canBeClaimed: true, claimerRefundOnly: false, ...answers });
      return input;
    };
    // Filing separately, the spouse not in this year (va-eic-separate-spouse-claims-age, a federal earned income credit
    // of $3,766): asked first; a yes bars both credits, so the spouse's claims aren't asked; on no they are.
    const separate = "va-eic-separate-spouse-claims-age.json";
    expect(questions(claimable(separate, {}))).toContain("claimedAsDependent");
    expect(spouseAsked(claimable(separate, {}))).toEqual([]);
    expect(spouseAsked(claimable(separate, { claimedAsDependent: true }))).toEqual([]);
    expect(lines(claimable(separate, { claimedAsDependent: true }), ["VA.barred", "VAADJ.16b"])).toEqual(["1", "0"]);
    expect(spouseAsked(claimable(separate, { claimedAsDependent: false }))).toEqual(["vaSpouseClaims"]);
    // A married head of household (va-low-income-hoh-spouse-family-none, $3,918): on yes nothing else is asked; on no the
    // spouse's and the dependants' own claims are, and with neither the Virginia earned income credit is $784.
    const hoh = "va-low-income-hoh-spouse-family-none.json";
    const yes = claimable(hoh, { claimedAsDependent: true });
    expect(spouseAsked(yes)).toEqual([]);
    expect(questions(yes)).not.toContain("vaDependantClaims");
    const no = claimable(hoh, { claimedAsDependent: false });
    expect(spouseAsked(no)).toEqual(["vaSpouseClaims"]);
    expect(questions(no)).toContain("vaDependantClaims");
    Object.assign(no.answers.p1!, { vaSpouseClaims: false, vaDependantClaims: false });
    expect(lines(no, ["F1040.27a", "VA.barred", "VAADJ.16b"])).toEqual(["3918", "0", "784"]);
    // At or under the guideline with the spouse away ($15,000, a federal credit of $4,427), the return is refused
    // whatever the answer: not asked.
    const under = claimable(separate, {}, (input) => setWages(input, 15000));
    expect(lines(under, ["F1040.27a"])).toEqual(["4427"]);
    expect(questions(under)).not.toContain("claimedAsDependent");
    expect(unhandled(under)).toEqual([SPOUSE_AWAY]);
    // With no child and $25,000, over the guideline with tax and no earned income credit: the spouse's loss or
    // dependants could bring the low-income credit in (vaSpouseFamily), so asked; on yes vaSpouseFamily isn't asked.
    const childless = (input: EngineInput) => {
      input.family.dependants = [];
      setWages(input, 25000);
    };
    expect(questions(claimable(separate, {}, childless))).toContain("claimedAsDependent");
    expect(lines(claimable(separate, { claimedAsDependent: false }, childless), ["F1040.27a", "VA.tax"])).toEqual(["0", "636"]);
    expect(spouseAsked(claimable(separate, { claimedAsDependent: true }, childless))).toEqual([]);
    expect(spouseAsked(claimable(separate, { claimedAsDependent: false }, childless))).toContain("vaSpouseFamily");
    // The same filer blind, a married full-time student of 22 whose parents could claim them: their exemption bars both
    // credits before VA.barred asks, so only vaSpouseFamily's term asks it, where R3(a)'s choice is at stake: on yes
    // there is no choice to make and vaSpouseFamily isn't asked; on no it is.
    const student = (input: EngineInput) => {
      childless(input);
      input.people[0]!.birthDate = "2004-02-02";
      input.answers.p1!.isBlind = true;
    };
    expect(lines(claimable(separate, {}, student), ["VA.ownBarred"])).toEqual(["1"]);
    expect(questions(claimable(separate, {}, student))).toContain("claimedAsDependent");
    expect(spouseAsked(claimable(separate, { claimedAsDependent: true }, student))).not.toContain("vaSpouseFamily");
    expect(spouseAsked(claimable(separate, { claimedAsDependent: false }, student))).toContain("vaSpouseFamily");
    // Neither: itemizing a $30,000 mortgage's interest leaves no Virginia tax, so neither credit nor R3(a)'s choice is at
    // stake, and neither question is asked.
    const itemizing = (input: EngineInput) => {
      childless(input);
      Object.assign(input.answers.p1!, {
        hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0",
        mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0",
      });
      input.slips.push({ id: "p1-1098-0", person: "p1", type: "F1098", issuer: "Valley Mortgage", boxes: { "1": "30000", "2": "300000" } });
    };
    expect(lines(claimable(separate, {}, itemizing), ["VA.tax", "VA.claimedAsked"])).toEqual(["0", "0"]);
    expect(questions(claimable(separate, {}, itemizing))).not.toContain("claimedAsDependent");
    expect(spouseAsked(claimable(separate, {}, itemizing))).not.toContain("vaSpouseFamily");
  });

  it("bars a separate couple's credits on a yes to a dependant's own claims from a spouse who can be claimed but isn't, but not for that spouse being claimed", () => {
    // va-claimable-separate-couple-refused's couple, living apart, each with a child: Ines (whom her parents can claim)
    // $5,000 and her daughter, a federal earned income credit of $1,709; Theo $25,000 and his son, $4,246. Their $30,000
    // is over the guideline, so R3(b) refuses neither. Ines isn't claimed, so she is asked about the dependants' own
    // Virginia claims, and her yes bars Theo's Virginia earned income credit too, as a spouse's yes always does.
    const couple = (ines: Record<string, boolean>) => {
      const input = caseInput("va-claimable-separate-couple-refused.json");
      const child = (id: string, name: string, birthDate: string, claimedBy: string) => ({
        id, name, birthDate, claimedBy,
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, childMarried: false, releasedToOther: false },
      });
      input.family.dependants = [child("d1", "Nell Okoro", "2025-02-02", "p1"), child("d2", "Kai Okoro", "2015-02-02", "p2")];
      for (const person of ["p1", "p2"]) {
        Object.assign(input.answers[person]!, {
          livedApartLastSixMonths: true, paidHalfOfHome: false, qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes",
          paidForCare: false, paidForEducation: false, vaDependantIncome: "0", priorYearCare: false, priorDisallowedEic: false, priorDisallowedCtc: false,
        });
      }
      Object.assign(input.answers.p2!, { spouseItemizes: false, legalSeparationApart: false, vaDependantClaims: false });
      Object.assign(input.answers.p1!, { claimerRefundOnly: false }, ines);
      setWages(input, 5000);
      setWages(input, 25000, "p2");
      return input;
    };
    const lines = (input: EngineInput, ids: string[], personId: string) => ids.map((id) => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null);
    const questions = (input: EngineInput) => new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!.questions;
    const no = couple({ claimedAsDependent: false, vaDependantClaims: false });
    expect(lines(no, ["F1040.27a", "VA.claimedAsked", "VA.barred", "VAADJ.17"], "p1")).toEqual(["1709", "1", "0", "342"]);
    expect(lines(no, ["F1040.27a", "VAADJ.10", "VA.guideline", "VA.barred", "VAADJ.16b"], "p2")).toEqual(["4246", "30000", "27320", "0", "849"]);
    expect([unhandled(no), unhandled(no, "p2")]).toEqual([[], []]);
    const yes = couple({ claimedAsDependent: false, vaDependantClaims: true });
    expect(lines(yes, ["VA.barred", "VAADJ.17"], "p1")).toEqual(["1", "0"]);
    expect(lines(yes, ["VA.barred", "VAADJ.16b", "VAADJ.17"], "p2")).toEqual(["1", "0", "0"]);
    // Claimed, Ines has neither credit and isn't asked about the dependants' claims; being claimed is hers alone.
    const claimed = couple({ claimedAsDependent: true });
    expect(questions(claimed)).not.toContain("vaDependantClaims");
    expect(lines(claimed, ["VA.barred", "VAADJ.17"], "p1")).toEqual(["1", "0"]);
    expect(lines(claimed, ["VA.barred", "VAADJ.16b"], "p2")).toEqual(["0", "849"]);
    // A married head of household (care-separate-living-apart in Virginia, Tom $30,000 with Ann): his spouse Liz, blind,
    // whom her parents can claim, $5,000 with Bo. Her blindness's bar doesn't reach a head of household's return, so
    // Tom's credit doesn't wait for whether she is claimed, and she isn't asked.
    const hoh = movedToVirginia("care-separate-living-apart.json", { va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0" });
    for (const slip of hoh.slips) Object.assign(slip.boxes, { "15": "VA", "16": slip.boxes["1"], "17": "100" });
    hoh.family.dependants.push({
      id: "d2", name: "Bo Byrd", birthDate: "2021-04-04", claimedBy: "p2",
      answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, childMarried: false, releasedToOther: false },
    });
    Object.assign(hoh.answers.p2!, {
      canBeClaimed: true, claimerRefundOnly: false, isBlind: true, livedApartLastSixMonths: true, paidHalfOfHome: false, qualifyingChildOfOther: "no", wantsPublicBenefit: "yes",
      publicBenefitEligible: "yes", paidForCare: false,
    });
    Object.assign(hoh.answers.p1!, { vaSpouseClaims: false, vaDependantClaims: false });
    setWages(hoh, 30000);
    setWages(hoh, 5000, "p2");
    expect(lines(hoh, ["US.marriedHoh", "VA.barred", "VAADJ.16b"], "p1")).toEqual(["1", "0", "689"]);
    expect(lines(hoh, ["VA.familyAgeOrBlind", "VA.claimedAsked"], "p2")).toEqual(["1", "1"]);
    expect(new Evaluation(rules, hoh).result().people.find((each) => each.personId === "p2")!.questions).not.toContain("claimedAsDependent");
  });

  it("refuses the return of someone who can be claimed for the spouse's subtractions only where it has tax or a federal earned income credit", () => {
    // va-claimable-separate-couple-refused with Theo in Maryland, $30,000 of wages and income Virginia would subtract:
    // over the guideline, the subtractions could bring the family under it, where the credit for low-income individuals
    // needs tax to take and the Virginia earned income credit a federal one (R3(b), VA.separateChoice). Ines, whom her
    // parents can claim, has neither at $4,000 of wages: her return is prepared and she isn't asked whether she is
    // claimed, as before the bar followed being claimed. At $13,000 her Virginia tax is $70: asked, and refused unless claimed.
    const couple = (wages: number, ines: Record<string, boolean>) => {
      const input = caseInput("va-claimable-separate-couple-refused.json");
      input.people.find((person) => person.id === "p2")!.province = "MD";
      Object.assign(input.slips.find((slip) => slip.person === "p2")!.boxes, { "15": "MD" });
      setWages(input, 30000, "p2");
      setWages(input, wages);
      input.answers.p2!.vaSubtractions = true;
      delete input.answers.p1!.claimedAsDependent;
      Object.assign(input.answers.p1!, ines);
      return input;
    };
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!.questions.includes("claimedAsDependent");
    const lines = (input: EngineInput, ids: string[]) => ids.map((id) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null);
    const nothing = couple(4000, {});
    expect(lines(nothing, ["VA.tax", "F1040.27a", "VAADJ.10", "VA.guideline", "VA.barred", "F760.36"])).toEqual(["0", "0", "34000", "21640", "1", "40"]);
    expect(asked(nothing)).toBe(false);
    expect(unhandled(nothing)).toEqual([]);
    const tax = couple(13000, {});
    expect(lines(tax, ["VA.tax"])).toEqual(["70"]);
    expect(asked(tax)).toBe(true);
    expect(unhandled(couple(13000, { claimedAsDependent: false }))).toEqual([SPOUSE_SUBTRACTIONS]);
    expect(unhandled(couple(13000, { claimedAsDependent: true }))).toEqual([]);
    // At $5,000 with her daughter, living apart from Theo, she has no Virginia tax but a federal earned income credit of
    // $1,709, whose Virginia credit would rule out Theo's low-income credit: refused the same, unless claimed.
    const withChild = (ines: Record<string, boolean>) => {
      const input = couple(5000, ines);
      input.family.dependants = [{
        id: "d1", name: "Nell Okoro", birthDate: "2025-02-02", claimedBy: "p1",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, childMarried: false, releasedToOther: false },
      }];
      Object.assign(input.answers.p1!, {
        livedApartLastSixMonths: true, paidHalfOfHome: false, qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes",
        paidForCare: false, paidForEducation: false, vaDependantClaims: false, claimerRefundOnly: false,
      });
      return input;
    };
    expect(lines(withChild({ claimedAsDependent: false }), ["VA.tax", "F1040.27a"])).toEqual(["0", "1709"]);
    expect(asked(withChild({}))).toBe(true);
    expect(unhandled(withChild({ claimedAsDependent: false }))).toEqual([SPOUSE_SUBTRACTIONS]);
    expect(unhandled(withChild({ claimedAsDependent: true }))).toEqual([]);
  });

  it("refuses a federal earned income credit with Schedule 3-A's benefit taken back (R4), and nothing when either is 0", () => {
    for (const file of ["public-benefit-declined.json", "public-benefit-not-eligible.json"]) {
      const input = movedToVirginia(file);
      expect(unhandled(input), file).toContain(PUBLIC_BENEFIT);
      expect(blockers(input).join(" "), file).toContain(PUBLIC_BENEFIT);
    }
    // Line 32b at 0, and line 27a at 0 with line 32b over it ($306): the Virginia credit is 20% of 0.
    expect(unhandled(movedToVirginia("public-benefit-eligible.json"))).not.toContain(PUBLIC_BENEFIT);
    const declined = movedToVirginia("actc-part-ii-b.json", { wantsPublicBenefit: "no" });
    const evaluation = new Evaluation(rules, declined);
    expect([evaluation.line("p1", "F1040.27a").value?.toString(), evaluation.line("p1", "F1040.32b").value?.toString()]).toEqual(["0", "306"]);
    expect(unhandled(declined)).not.toContain(PUBLIC_BENEFIT);
    expect(evaluation.line("p1", "VAADJ.16b").value?.toString()).toBe("0");
  });

  it("refuses a part-year resident, in Virginia's words (ST.scope)", () => {
    const input = caseInput("va-single.json");
    input.answers.p1!.livedInStateAllYear = false;
    expect(unhandled(input)).toEqual(["You didn't live in Virginia all of 2026: you file Form 760PY, which Taxi doesn't prepare"]);
  });

  it("deducts the mortgage insurance premiums of federal Schedule A line 8d on Virginia Schedule A line 8e", () => {
    const input = movedToVirginia("mortgage-insurance-premiums.json");
    const evaluation = new Evaluation(rules, input);
    const premiums = evaluation.line("p1", "SA.8d").value!;
    expect(premiums.isZero()).toBe(false);
    expect(evaluation.line("p1", "VASA.8e").value!.sub(evaluation.line("p1", "VASA.8a").value!).toString()).toBe(premiums.roundTo(0, "HALF_UP").toString());
  });
});

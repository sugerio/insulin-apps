import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsNotOut, printBlockers, stateJoint, statesOf } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";

// Virginia's 2026 resident return (rules/us/2026/states/va/, SUG-7134): what it refuses, each in its own words, and
// that a refusal stops the printing. The amounts are in its golden cases (test/golden/us-2026/va-*.json, from SUG-7126);
// these cases are those, or SUG-4230's federal cases moved to Virginia, changed only as each test says (Figures §8).

const rules = rulesFor("us", 2026)!;
const GOLDEN = resolve(import.meta.dirname, "../golden/us-2026");
const caseInput = (file: string): EngineInput => structuredClone(JSON.parse(readFileSync(resolve(GOLDEN, file), "utf8")).input);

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

describe("Virginia's 2026 return", () => {
  it("is prepared beside the federal one for a full-year resident, refusing nothing, and prints", () => {
    const input = caseInput("va-joint-children.json");
    expect(statesOf(rules, new Evaluation(rules, input), "p1").map((state) => state.code)).toEqual(["VA"]);
    expect(unhandled(input)).toEqual([]);
    expect(blockers(input)).toEqual([]);
  });

  it("names Form 760 on Finish as not out yet, by Virginia Tax, until a layout build places its 2026 PDF", () => {
    // Taxi Lead, 2026-12-25: the 2026 Form 760, Schedule ADJ and Schedule A are out, and placing them is a follow-up build.
    for (const file of ["va-joint-children.json", "va-single.json"]) {
      expect(formsNotOut(rules, new Evaluation(rules, caseInput(file)), "p1"), file).toContainEqual({ agency: "Virginia Department of Taxation", forms: ["Form 760"] });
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
    Object.assign(input.answers.p1!, { livedApartLastSixMonths: true, paidHalfOfHome: false, wantsPublicBenefit: "yes", publicBenefitEligible: "yes", qualifyingChildOfOther: "no" });
    wages("p1", "20000", "VA");
    wages("p2", "10000", "NC");
    const eic = lines(["F1040.27a", "F1040.32b", "VAADJ.10", "VA.guideline"]);
    expect(Number(eic[0])).toBeGreaterThan(0);
    expect(eic.slice(1)).toEqual(["0", "30000", "27320"]);
    expect(unhandled(input)).toEqual([SENIOR]);
  });

  it("refuses separate returns whose family is at or under the poverty guideline (R3b), on both returns", () => {
    const input = caseInput("va-separate.json");
    for (const slip of input.slips.filter((each) => each.type === "W2")) {
      const wages = slip.person === "p1" ? "9000" : "8000";
      Object.assign(slip.boxes, { "1": wages, "2": "0", "4": String(Number(wages) * 0.062), "5": wages, "6": String(Number(wages) * 0.0145), "16": wages, "17": "100" });
    }
    expect(unhandled(input, "p1")).toEqual([SEPARATE]);
    expect(unhandled(input, "p2")).toEqual([SEPARATE]);
    expect(blockers(input).join(" ")).toContain(SEPARATE);
    // Over it: va-separate itself.
    expect(unhandled(caseInput("va-separate.json"))).toEqual([]);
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

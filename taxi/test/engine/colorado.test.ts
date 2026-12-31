import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";

// Colorado's 2026 resident return (rules/us/2026/states/co/, SUG-6862, from SUG-9739's figures): what its golden cases
// don't show. Each of Colorado's own refusals stops the printing, the person's and, on a joint return, the spouse's; its
// questions are asked only where they change the return; the cities' occupational privilege taxes are named on a return
// with a business; the DR 0104 is named by the Colorado Department of Revenue while it isn't out; and a return Colorado
// doesn't require says so.

const rules = rulesFor("us", 2026)!;
const colorado = rules.states.find((state) => state.code === "CO")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** Each slip of the input as a year holds it, confirmed: printBlockers reads them. */
const confirmed = (input: EngineInput): Slip[] =>
  input.slips.map((slip) => ({
    id: slip.id,
    personId: slip.person,
    type: slip.type,
    issuer: slip.issuer,
    boxes: slip.boxes,
    status: "confirmed",
    source: "manual",
    documentId: null,
    unsure: [],
    confirmedAt: 1,
    updatedAt: 1,
  }));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const year = { rules, issues: [], answers: input.answers, slips: confirmed(input) };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      const spouse = other ? { name: "Spouse", result: other, joint: couple } : undefined;
      return [person.personId, printBlockers(year, person, spouse).map((blocker) => blocker.text)];
    }),
  );
}

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;

describe("Colorado's 2026 return (Form DR 0104)", () => {
  it("is prepared beside the federal return for a Colorado resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("co-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Colorado", "592", "0"],
    ]);
    expect(evaluation.line("p1", "CO.net").value?.toString()).toBe("592");
    // Living in Florida: no Colorado return, and no Colorado question asked.
    const florida = golden("co-single-wages-interest");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("co"))).toEqual([]);
  });

  it("puts a joint DR 0104 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("co-retirees-joint"));
    expect(evaluation.line("p1", "CO104.24").value?.toString()).toBe("1500");
    expect(evaluation.line("p2", "CO.return").value?.toString()).toBe("0");
    for (const id of ["CO104.1", "CO104.24", "COAD.22", "CO104.42"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Colorado");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and bank interest: no tax-exempt interest, no 1099-R or SSA-1099, no CollegeInvest contribution, over 24.
    const single = asked(golden("co-single-wages-interest"));
    expect(single).toEqual(expect.arrayContaining(["coCollegeInvest", "coOtherAdditions", "coOtherSubtractions", "coOtherCredits", "coEstimatedPayments", "coOverpaymentApplied"]));
    for (const id of ["coBondInterest", "coRetirementOther", "coCollegeInvestMore", "coYoungWorker"]) expect(single, id).not.toContain(id);
    // Tax-exempt interest asks which part is Colorado's; retirement income asks R-CO1's question.
    expect(asked(golden("co-senior-bond-interest"))).toContain("coBondInterest");
    expect(asked(golden("co-retirees-joint"))).toContain("coRetirementOther");
    expect(asked(golden("co-retirees-joint"), "p2")).toContain("coRetirementOther");
    // A contribution asks whether it was for more than one beneficiary.
    expect(asked(golden("co-joint-children"))).toContain("coCollegeInvestMore");
    // A worker of 22 without a child is asked Section D's question; one of 30 isn't.
    expect(asked(golden("co-eitc-young-worker"))).toContain("coYoungWorker");
    expect(asked(golden("co-eitc-care-child"))).not.toContain("coYoungWorker");
    // Section D lets a former foster youth or homeless youth qualify from 18, student or not.
    expect(rules.questions.get("coYoungWorker")!.help).toContain("If you were a student and also a former foster youth or a homeless youth, choose former foster youth or homeless youth");
  });

  // Figures §8, R-CO1 to R-CO5: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, string, Answers, string][] = [
    ["R-CO1", "co-retirees-joint", { coRetirementOther: true }, "is worked out on form DR 0104AD lines 3 to 8, 14 and 15, which Taxi doesn't do"],
    ["R-CO2", "co-joint-children", { coOtherAdditions: true }, "Other Colorado additions (form DR 0104 lines 6, 7 and 9)"],
    ["R-CO3", "co-joint-children", { coOtherSubtractions: true }, "Other Colorado subtractions (form DR 0104AD)"],
    ["R-CO5", "co-joint-children", { coOtherCredits: true }, "Other Colorado credits (form DR 0104CR)"],
  ];
  for (const [id, name, answers, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const input = golden(name, { [who]: answers });
        const reasons = unhandled(input);
        expect(reasons).toHaveLength(1);
        expect(reasons[0]).toContain(words);
        expect(blockers(input).p1).toContain(reasons[0]);
        expect(new Evaluation(rules, input).line("p1", "CO104.13").value).toBeNull();
      });
    }
  }

  it("refuses CollegeInvest contributions for more than one beneficiary (R-CO4), the joint return's together", () => {
    const words = "Contributions to CollegeInvest accounts for more than one beneficiary";
    // The person preparing answers for the joint return, once either spouse contributed: here only the spouse.
    const spouseOnly = golden("co-joint-children", { p1: { coCollegeInvest: "0", coCollegeInvestMore: true }, p2: { coCollegeInvest: "1000" } });
    expect(asked(spouseOnly)).toContain("coCollegeInvestMore");
    expect(unhandled(spouseOnly)).toEqual([expect.stringContaining(words)]);
    expect(blockers(spouseOnly).p1).toContain(unhandled(spouseOnly)[0]);
    expect(new Evaluation(rules, spouseOnly).line("p1", "CO104.13").value).toBeNull();
    // No contribution: not asked.
    expect(asked(golden("co-single-wages-interest"))).not.toContain("coCollegeInvestMore");
  });

  it("refuses Colorado alternative minimum tax (R-CO6) when DR 0104AMT's tentative tax is over the DR 0104's", () => {
    // $400,000 of private activity bond interest (1099-INT boxes 8 and 9) from Colorado's own bonds: in federal AMTI, and
    // not in Colorado taxable income (line 9 adds only other states'), so Colorado AMTI is far over its taxable income.
    const input = golden("co-single-wages-interest", { p1: { coBondInterest: "400000" } });
    input.slips = [...input.slips, { id: "pab", person: "p1", type: "INT", issuer: "Muni Fund", boxes: { "8": "400000", "9": "400000" } }];
    const evaluation = new Evaluation(rules, input);
    expect(Number(evaluation.line("p1", "COAMT.6").value)).toBeGreaterThan(Number(evaluation.line("p1", "CO.tax").value));
    expect(unhandled(input)).toContain("Your return may owe Colorado alternative minimum tax (form DR 0104AMT), which Taxi doesn't prepare");
    expect(blockers(input).p1).toContain("Your return may owe Colorado alternative minimum tax (form DR 0104AMT), which Taxi doesn't prepare");
  });

  it("refuses a return with more than five dependants (R-CO7), which Colorado requires to be filed electronically", () => {
    const children = (count: number) => {
      const input = golden("co-hoh-two-children");
      const child = input.family.dependants[0]!;
      input.family = { ...input.family, dependants: Array.from({ length: count }, (_, i) => ({ ...child, id: `d${i + 1}`, name: `Child ${i + 1}` })) };
      return input;
    };
    const reason = "Colorado requires a return with more than five dependents to be filed electronically, which Taxi doesn't do";
    expect(unhandled(children(5))).not.toContain(reason);
    expect(unhandled(children(6))).toContain(reason);
    expect(blockers(children(6)).p1).toContain(reason);
  });

  it("refuses what every state's return refuses, in Colorado's words", () => {
    const partYear = golden("co-single-wages-interest", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Colorado all of 2026: you file Form DR 0104 with Schedule DR 0104PN, which Taxi doesn't prepare"]);
    const otherState = golden("co-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "KS" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (form DR 0104CR, Part II) on your Colorado return");
  });

  it("names the cities' occupational privilege taxes on a Colorado return with a business, not an employee's", () => {
    const opt = "A city's occupational privilege tax return, if you work for yourself in Denver, Glendale, Greenwood Village or Sheridan";
    const named = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).filter((each) => each.form === opt);
    const freelancer = named(golden("co-freelancer-single"));
    expect(freelancer).toHaveLength(1);
    expect(freelancer[0]!.why).toContain("Denver: $4 a month for each owner or partner of a business");
    expect(freelancer[0]!.why).toContain("Taxi doesn't prepare it");
    expect(`${freelancer[0]!.form}: ${freelancer[0]!.why}`).not.toMatch(/[{}]/);
    expect(freelancer[0]!.why).not.toMatch(/\.$/);
    expect(named(golden("co-single-wages-interest"))).toEqual([]);
    // Aurora repealed its tax from January 1, 2025 (SUG-9739 §7).
    expect(freelancer[0]!.why).not.toContain("Aurora");
  });

  it("says on the worksheet what is left to do by hand, alone and joint", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(colorado, stateJoint(colorado, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("co-single-wages-interest"))[0]).toBe(colorado.toDo.alone);
    expect(toDo(golden("co-joint-children"))[0]).toBe(colorado.toDo.joint);
    for (const text of [colorado.toDo.alone, colorado.toDo.joint, colorado.mail, colorado.finish]) expect(text).not.toMatch(/[{}]/);
    expect(colorado.mail).toContain("April 15, 2027");
    expect(colorado.mail).toContain("Denver, CO 80261-0006");
    expect(colorado.mail).toContain("Denver, CO 80261-0005");
  });

  it("says when Colorado doesn't require the return, and files it all the same", () => {
    // $9,000 of wages at 22: under the federal filing requirement, no Colorado tax, a refundable credit.
    const young = new Evaluation(rules, golden("co-eitc-young-worker"));
    expect(young.line("p1", "CO.required").value?.toString()).toBe("0");
    expect(notesOf(rules, young, "p1", "finish")).toContain(
      "Colorado's filing requirement doesn't ask you to file Form DR 0104 for 2026: Taxi prepared it all the same. File it to get back Colorado tax withheld, or a refundable Colorado credit, on it",
    );
    // Colorado tax, or the federal filing requirement, asks for it.
    for (const name of ["co-single-wages-interest", "co-retirees-joint", "co-married-filing-separately", "co-freelancer-single"]) {
      expect(new Evaluation(rules, golden(name)).line("p1", "CO.required").value?.toString(), name).toBe("1");
    }
  });

  it("asks a joint return's estimated payments and prior-year overpayment once, of the person preparing, for both", () => {
    // A couple's one line 41 of their joint 2025 DR 0104, entered by each of them, would count twice.
    const joint = golden("co-joint-children", { p1: { coEstimatedPayments: "600", coOverpaymentApplied: "500" }, p2: { coEstimatedPayments: "600", coOverpaymentApplied: "500" } });
    for (const id of ["coEstimatedPayments", "coOverpaymentApplied"]) {
      expect(asked(joint), id).toContain(id);
      expect(asked(joint, "p2"), id).not.toContain(id);
      expect(rules.questions.get(id)!.help).toContain("On a joint return, both of yours");
    }
    const evaluation = new Evaluation(rules, joint);
    expect(evaluation.line("p1", "CO104.25").value?.toString()).toBe("500");
    expect(evaluation.line("p1", "CO104.26").value?.toString()).toBe("600");
  });

  it("follows the federal filing requirement's tests: an HSA distribution, a tax on Schedule 2, a gain a loss nets, taxable social security only", () => {
    // Under Chart A's gross income, with no Colorado tax, but the federal return is required (Chart C).
    const hsa = golden("co-eitc-young-worker", {
      p1: { hasHsa: true, hsaContributions: "0", hsaCoverage: "self", hsaAllYear: "yes", hsaDistributed: "yes", hsaDistributions: "1500", hsaNonMedical: "no", hsaOtherCases: "no", hsaArcherMsa: "no" },
    });
    expect(new Evaluation(rules, hsa).line("p1", "F8889.14a").value?.toString()).toBe("1500");
    expect(new Evaluation(rules, hsa).line("p1", "CO.required").value?.toString()).toBe("1");
    // A $1,000 early IRA distribution alone: $16,100 of gross income isn't reached, but its 10% tax is owed.
    const early = golden("co-single-wages-interest", { p1: { hasWages: false, hasInterest: false, hasIraDistribution: true, indirectRollover: false, iraBasis: false, earlyException: false } });
    early.slips = [{ id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Big IRA", boxes: { "1": "1000", "7A": "1", "2A": "1000" } }];
    const evaluation = new Evaluation(rules, early);
    expect(evaluation.line("p1", "F1040.23").value?.toString()).toBe("100");
    expect(evaluation.line("p1", "CO104.23").value?.toString()).toBe("0");
    expect(evaluation.line("p1", "CO.required").value?.toString()).toBe("1");
    expect(notesOf(rules, evaluation, "p1", "finish").join("\n")).not.toContain("Colorado's filing requirement doesn't ask you to file");
    // A $10,000 gain netted by an $8,000 loss: line 9 is $12,000, but Chart A's gross income counts the gain, $20,000.
    const netted = golden("co-single-wages-interest", { p1: { hasInterest: false, hasBrokerSales: true, brokerBasisCorrection: false, qualifyingChildOfOther: "no" } });
    netted.slips = [
      { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Co", boxes: { "1": "10000", "2": "500", "3": "10000", "4": "620", "5": "10000", "6": "145", "15": "CO", "16": "10000", "17": "300" } },
      { id: "p1-b-0", person: "p1", type: "B", issuer: "Broker One", boxes: { CAT: "D", "1D": "30000", "1E": "20000" } },
      { id: "p1-b-1", person: "p1", type: "B", issuer: "Broker Two", boxes: { CAT: "D", "1D": "2000", "1E": "10000" } },
    ];
    const sales = new Evaluation(rules, netted);
    expect(sales.line("p1", "F1040.9").value?.toString()).toBe("12000");
    expect(sales.line("p1", "CO.grossIncome").value?.toString()).toBe("12000");
    expect(sales.line("p1", "CO.required").value?.toString()).toBe("1");
    // Chart A's gross income holds only the taxable part of social security: at 70, $30,000 of benefits and a $12,000
    // pension tax $1,000 of the benefits, so line 9 is $13,000, under $18,150, and Colorado tax is 0.
    const retiree = golden("co-social-security-63-under-75000");
    retiree.people = retiree.people.map((each) => ({ ...each, birthDate: "1956-08-08" }));
    retiree.slips = [
      { id: "p1-ssa-0", person: "p1", type: "SSA", issuer: "Social Security Administration", boxes: { "5": "30000" } },
      { id: "p1-r-0", person: "p1", type: "R", issuer: "Mesa Utilities Pension Plan", boxes: { "1": "12000", "2A": "12000", "7A": "7" } },
    ];
    const older = new Evaluation(rules, retiree);
    expect(older.line("p1", "F1040.6b").value?.toString()).toBe("1000");
    expect(older.line("p1", "CO.grossIncome").value?.toString()).toBe("13000");
    expect(older.line("p1", "CO104.23").value?.toString()).toBe("0");
    expect(older.line("p1", "CO.required").value?.toString()).toBe("0");
  });

  it("counts a child released to the noncustodial parent (Form 8332) for the child tax credit, as the federal credit does", () => {
    // A parent the daughter lived with for 3 months, who has her Form 8332, in Colorado, with the daughter 4.
    const released = golden("noncustodial-child-form-8332-low-income", {
      p1: { livedInStateAllYear: true, coCollegeInvest: "0", coOtherAdditions: false, coOtherSubtractions: false, coOtherCredits: false, coEstimatedPayments: "0", coOverpaymentApplied: "0" },
    });
    released.people = released.people.map((each) => ({ ...each, province: "CO" }));
    released.family = { ...released.family, dependants: released.family.dependants.map((each) => ({ ...each, birthDate: "2022-08-08" })) };
    const evaluation = new Evaluation(rules, released);
    expect(evaluation.line("d1", "DEP.ctcChild").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "COCN.2").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "COCN.11").value?.toString()).toBe("1200");
    // The parent who released a child doesn't count them.
    const custodial = golden("custodial-parent-released", { p1: { livedInStateAllYear: true, coCollegeInvest: "0", coOtherAdditions: false, coOtherSubtractions: false, coOtherCredits: false, coEstimatedPayments: "0", coOverpaymentApplied: "0" } });
    custodial.people = custodial.people.map((each) => ({ ...each, province: "CO" }));
    custodial.family = { ...custodial.family, dependants: custodial.family.dependants.map((each) => ({ ...each, birthDate: "2022-08-08" })) };
    const theirs = new Evaluation(rules, custodial);
    expect(custodial.family.dependants.map((each) => theirs.line(each.id, "DEP.releasedAway").value?.toString())).toContain("1");
    expect(custodial.family.dependants.map((each) => theirs.line(each.id, "DEP.releasedAway").value?.toString() === "1" ? theirs.line(each.id, "DEP.coCtcChild").value?.toString() : "0")).not.toContain("1");
  });

  it("tests the social security subtraction's AGI as DR 0104 line 34 enters it, in whole dollars, for each spouse", () => {
    // 63, $40,000 of social security and a $44,540.70 pension: AGI $75,000.30, which line 34 enters as $75,000, so all
    // $30,460 of the taxable benefits is subtracted, not $20,000 ([B104] pp. 18-19; SUG-11252 N1).
    const retiree = golden("co-social-security-63-under-75000");
    retiree.slips = retiree.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "1": "44540.70", "2A": "44540.70", "16": "44540.70" } } : slip));
    const older = new Evaluation(rules, retiree);
    expect(older.line("p1", "F1040.11a").value?.toString()).toBe("75000.3");
    expect(older.line("p1", "COAD.3").value?.toString()).toBe("30460");
    expect(older.line("p1", "CO104.13").value?.toString()).toBe("1252");
    // Filing jointly, a spouse of 63 with $30,000 of the couple's $54,000 of benefits: at AGI $95,000.30 all of their
    // $21,712 share of the taxable benefits is subtracted; at $95,000.61, which line 34 enters as $95,001, $20,000.
    const couple = (pension: string) => {
      const input = golden("co-retirees-joint");
      input.people = input.people.map((each) => (each.id === "p2" ? { ...each, birthDate: "1963-06-01" } : each));
      input.slips = input.slips.map((slip) =>
        slip.id === "p2-ssa-0" ? { ...slip, boxes: { ...slip.boxes, "5": "30000" } } : slip.id === "p1-r-0" ? { ...slip, boxes: { ...slip.boxes, "1": pension, "2A": pension, "16": pension } } : slip,
      );
      return new Evaluation(rules, input);
    };
    const under = couple("35919.08");
    expect(under.line("p1", "F1040.11a").value?.toString()).toBe("95000.3");
    expect(under.line("p1", "COAD.5").value?.toString()).toBe("21712");
    const over = couple("35919.25");
    expect(over.line("p1", "F1040.11a").value?.toString()).toBe("95000.61");
    expect(over.line("p1", "COAD.5").value?.toString()).toBe("20000");
  });

  it("asks for American Samoa's bonds issued after October 16, 2004, and its industrial development bonds, among those Colorado doesn't tax", () => {
    // 48 USC 1670(b), as Pub. L. 108-326 rewrote it, bars any state from taxing them (SUG-10842, SUG-10843 sec. 5).
    expect(rules.questions.get("coBondInterest")!.help).toContain(
      "or of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds). Colorado taxes the rest",
    );
    expect(rules.lines.get("CO104.9")!.source).toContain("48 USC 1670(b)");
  });

  it("gives a head of household only through a nonresident-alien spouse who itemizes no standard deduction on the addback worksheet, and one unmarried under IRC 7703(b) the head of household's", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null;
    // co-married-hoh-nra-itemizes-spouse-standard (route (i), SUG-13567): married under 7703, so a married individual
    // filing a separate return (IRC 63(c)(6)(A), CQ1) whose return itemizes: line 7 is 0 ([SIT] p. 1), and all $5,700 is
    // added back.
    const nra = golden("co-married-hoh-nra-itemizes-spouse-standard");
    expect(["US.livingApart", "US.marriedNotJoint", "US.standard", "COSIT.8", "CO104.2"].map((id) => line(nra, id))).toEqual(["0", "1", "26200", "30250", "5700"]);
    // The control (route (ii)): the same return with a child who lived with them all year in the home they kept up, apart
    // from the spouse the last six months: unmarried under 7703(b), the spouse a nonresident alien or not, so line 7 is the
    // head of household's $26,200 ($24,150 and $2,050 at 65), line 8 $30,250 less it, $4,050, and only that is added back.
    for (const spouseNonresidentAlien of [false, true]) {
      const apart = golden("co-married-hoh-nra-itemizes-spouse-standard", { p1: { spouseNonresidentAlien } });
      apart.family = {
        ...apart.family,
        dependants: [{
          id: "d1", name: "Ada Vance", birthDate: "2014-05-01",
          answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
        }],
      };
      expect(["US.livingApart", "US.marriedNotJoint", "US.hoh", "US.standard", "F1040.12e", "COSIT.8", "CO104.2"].map((id) => line(apart, id)), `spouseNonresidentAlien ${spouseNonresidentAlien}`).toEqual(["1", "0", "1", "26200", "30250", "4050", "4050"]);
    }
  });

  it("names Form DR 0104 by the Colorado Department of Revenue while it isn't out", () => {
    const evaluation = new Evaluation(rules, golden("co-single-wages-interest"));
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Colorado Department of Revenue", forms: ["Form DR 0104"] });
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Ohio's 2026 resident return (rules/us/2026/states/oh/, SUG-9751, from SUG-9735's figures): what its golden cases
// don't show. Each of Ohio's own refusals stops the printing, the person's and, on a joint return, the spouse's; the
// joint filing credit's $650 cap; the worksheet's notes; the school district and city income tax returns named as forms
// to fill in yourself; the form named by the department while it isn't out; and no Ohio question for someone who
// doesn't live there.

const rules = rulesFor("us", 2026)!;
const ohio = rules.states.find((state) => state.code === "OH")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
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

describe("Ohio's 2026 return (Form IT 1040)", () => {
  it("is prepared beside the federal return for an Ohio resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("oh-single-wages"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Ohio", "328", "0"],
    ]);
    expect(evaluation.line("p1", "OH.net").value?.toString()).toBe("328");
    // Moved to Florida: no Ohio return, and no Ohio question asked.
    const florida = golden("oh-single-wages");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("oh"))).toEqual([]);
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and interest, nothing tax-exempt, no 1099-R: no Ohio bond interest, military retirement or retirement income.
    const asked = new Evaluation(rules, golden("oh-single-wages")).result().people[0]!.questions;
    expect(asked).toEqual(expect.arrayContaining(["ohMilitaryPay", "oh529", "ohHealthPremiums", "ohMedicalCare", "ohEstimatedPayments", "ohUseTax"]));
    for (const id of ["ohExemptInterestOhio", "ohMilitaryRetirement", "ohRetirementIncome"]) expect(asked, id).not.toContain(id);
    // An earlier lump sum credit is asked of everyone: its carryforward can outlive the retirement income.
    expect(asked).toContain("ohLumpSumBefore");
    // A pension at 70: its military part and the part received on retiring are asked.
    const retired = new Evaluation(rules, golden("oh-retirees-joint")).result().people[0]!.questions;
    for (const id of ["ohMilitaryRetirement", "ohRetirementIncome"]) expect(retired, id).toContain(id);
  });

  // Figures §8, R-OH1 to R-OH6: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, Answers, string][] = [
    ["R-OH1", { ohOtherAdditions: true }, "Other Ohio additions (Schedule of Adjustments lines 2 to 12)"],
    ["R-OH2", { ohOtherDeductions: true }, "Other Ohio deductions (Schedule of Adjustments)"],
    ["R-OH3", { ohOtherCredits: true }, "Other Ohio credits (Schedule of Credits)"],
    ["R-OH6", { ohOtherBusinessIncome: true }, "Pay from a business you own 20% or more of"],
  ];
  for (const [id, answers, words] of refusals) {
    it(`refuses ${id} and stops the printing`, () => {
      const input = golden("oh-single-wages", { p1: answers });
      const [reason] = unhandled(input);
      expect(reason).toContain(words);
      expect(reason).toContain("Taxi");
      expect(blockers(input).p1).toContain(reason);
      expect(new Evaluation(rules, input).line("p1", "IT1040.26").value).toBeNull();
    });
  }

  it("refuses an earlier lump sum credit (R-OH4), and a disability or death 1099-R (R-OH5)", () => {
    const lumpSum = golden("oh-early-retiree-pension", { p1: { ohLumpSumBefore: true } });
    expect(unhandled(lumpSum)).toEqual([
      "You took Ohio's lump sum retirement credit or lump sum distribution credit on an earlier return: it rules out this year's retirement income or senior citizen credit, and may carry a credit forward, which Taxi doesn't work out",
    ]);
    expect(blockers(lumpSum).p1).toContain(unhandled(lumpSum)[0]);
    const disability = golden("oh-early-retiree-pension");
    disability.slips = disability.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "7A": "3" } } : slip));
    const reasons = unhandled(disability);
    expect(reasons).toContain(
      "A Form 1099-R for a disability (code 3) or paid after someone's death (code 4): Ohio may let you deduct it as disability or survivor benefits (Schedule of Adjustments lines 45 and 46), which Taxi doesn't work out",
    );
    expect(blockers(disability).p1).toEqual(expect.arrayContaining(reasons));
  });

  it("refuses the spouse's Ohio situations on a joint return, in words that say whose they are, on both returns", () => {
    const cases: [Answers, string][] = [
      [{ ohOtherAdditions: true }, "Your spouse has other Ohio additions"],
      [{ ohOtherDeductions: true }, "Your spouse has other Ohio deductions"],
      [{ ohOtherCredits: true }, "Your spouse has other Ohio credits"],
      [{ ohOtherBusinessIncome: true }, "Your spouse has pay from a business they own 20% or more of"],
    ];
    for (const [answers, words] of cases) {
      const input = golden("oh-joint-children", { p2: answers });
      const [reason] = unhandled(input);
      expect(reason, words).toContain(words);
      const stopped = blockers(input);
      expect(stopped.p1, words).toContain(reason);
      expect(stopped.p2, words).toContain(`Spouse: ${reason}`);
    }
    // A spouse's lump sum credit and disability 1099-R.
    const retirees = golden("oh-retirees-joint", { p2: { ohLumpSumBefore: true } });
    expect(unhandled(retirees)[0]).toMatch(/^Your spouse took Ohio's lump sum retirement credit/);
    const disability = golden("oh-retirees-joint");
    disability.slips = disability.slips.map((slip) => (slip.id === "p2-r-0" ? { ...slip, boxes: { ...slip.boxes, "7A": "4" } } : slip));
    expect(unhandled(disability)).toContain(
      "A Form 1099-R of your spouse's for a disability (code 3) or paid after someone's death (code 4): Ohio may let you deduct it as disability or survivor benefits (Schedule of Adjustments lines 45 and 46), which Taxi doesn't work out",
    );
    // Nothing refused, nothing stops the printing.
    expect(blockers(golden("oh-joint-children"))).toEqual({ p1: [], p2: [] });
  });

  it("refuses a W-2 pension from a nonqualified plan when it could change the retirement income credit, the person's and the spouse's", () => {
    const own = golden("oh-nqdc-pension-refused");
    const [reason] = unhandled(own);
    expect(reason).toMatch(/^You received a pension or annuity from a nonqualified deferred compensation plan or a nongovernmental 457 plan on a Form W-2/);
    expect(blockers(own).p1).toContain(reason);
    const couple = golden("oh-joint-nqdc-spouse-refused");
    const [spouseReason] = unhandled(couple);
    expect(spouseReason).toMatch(/^Your spouse received a pension or annuity from a nonqualified deferred compensation plan/);
    const stopped = blockers(couple);
    expect(stopped.p1).toContain(spouseReason);
    expect(stopped.p2).toContain(`Spouse: ${spouseReason}`);
    // Not when it can't change line 2: the other retirement income already gives $200, or MAGI less exemptions is over
    // the $100,000 limit.
    expect(unhandled(golden("oh-nqdc-pension-credit-at-max"))).toEqual([]);
    expect(unhandled(golden("oh-nqdc-pension-over-credit-limit"))).toEqual([]);
  });

  it("refuses a part-year resident in Ohio's words, as every state's return does (ST.scope)", () => {
    const input = golden("oh-single-wages", { p1: { livedInStateAllYear: false } });
    expect(unhandled(input)).toEqual([
      "You didn't live in Ohio all of 2026: you file Form IT 1040 as a part-year resident or nonresident, with the nonresident credit (Form IT NRC), which Taxi doesn't prepare",
    ]);
    expect(blockers(input).p1).toContain(unhandled(input)[0]);
  });

  it("rounds the return's retirement income to the dollar before the retirement income credit's table", () => {
    // A $36,000 pension, $1,500.40 of it received because of retiring: $1,500 in whole dollars, the $501 to $1,500 row
    // ($25), not the next ($50). The same at $500.40 ($0, not $25) and $8,000.40 ($130, not $200).
    const credit = (retirementIncome: string) =>
      new Evaluation(rules, golden("oh-early-retiree-pension", { p1: { ohRetirementIncome: retirementIncome } })).line("p1", "OHCR.2").value?.toString();
    expect([credit("1500.40"), credit("500.40"), credit("8000.40")]).toEqual(["25", "0", "130"]);
    expect([credit("1500.50"), credit("500.50"), credit("8000.50")]).toEqual(["50", "25", "200"]);
  });

  it("caps the joint filing credit at $650 (R.C. 5747.05(E))", () => {
    // $495,000 of wages filing jointly: MAGI less two $1,900 exemptions is $491,200; the tax is $332 plus 2.75% of
    // $465,150, $13,124, and its 5% is $656.20: the credit is $650. MAGI under $500,000 still allows it.
    const input = golden("oh-joint-children");
    input.family = { ...input.family, dependants: [] };
    input.slips = [
      { id: "w1", person: "p1", type: "W2", issuer: "Northwind", boxes: { "1": "395000", "2": "90000", "4": "11439", "5": "395000", "6": "5727.50", "15": "OH", "16": "395000", "17": "13000" } },
      { id: "w2", person: "p2", type: "W2", issuer: "Contoso", boxes: { "1": "100000", "2": "15000", "4": "6200", "5": "100000", "6": "1450", "15": "OH", "16": "100000", "17": "500" } },
    ];
    for (const id of ["p1", "p2"]) input.answers[id] = { ...input.answers[id], oh529: "0", ohHealthPremiums: "0", ohMedicalCare: "0" };
    const evaluation = new Evaluation(rules, input);
    const value = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([value("OH.magi"), value("OH.magiLessExemptions"), value("OHCR.10")]).toEqual(["495000", "491200", "13124"]);
    expect(value("OHCR.11")).toBe("650");
    expect(evaluation.line("p1", "OH.jointStatement").value?.toString()).toBe("1");
  });

  it("counts a taxable code G rollover as the joint filing credit's qualifying income, as Ohio AGI holds it", () => {
    // $60,000 of wages, and a spouse whose only income is an in-plan Roth rollover: box 2a's $10,000 is in federal and
    // Ohio AGI, and isn't interest, dividends, capital gains, rents or royalties. MAGI less two $2,150 exemptions is
    // $65,700, the tax $332 plus 2.75% of $39,650, $1,422, and its 10% is $142. A rollover to a traditional IRA (box 2a
    // 0) is in neither, and leaves the spouse under $500.
    const couple = (taxable: string) => {
      const input = golden("oh-joint-children");
      input.family = { ...input.family, dependants: [] };
      input.slips = [
        { id: "w1", person: "p1", type: "W2", issuer: "Northwind", boxes: { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "OH", "16": "60000", "17": "1500" } },
        { id: "r1", person: "p2", type: "R", issuer: "Old 401k", boxes: { "1": "10000", "7A": "G", "2A": taxable } },
      ];
      for (const id of ["p1", "p2"]) input.answers[id] = { ...input.answers[id], oh529: "0", ohHealthPremiums: "0", ohMedicalCare: "0", ohMilitaryRetirement: "0" };
      input.answers.p2 = { ...input.answers.p2, hasWages: false, hasPension: true, rothIraRollover: "0" };
      const evaluation = new Evaluation(rules, input);
      return ["OH.qualifyingSelf", "OH.qualifyingSpouse", "OHCR.11"].map((id) => evaluation.line("p1", id).value?.toString());
    };
    expect(couple("10000")).toEqual(["60000", "10000", "142"]);
    expect(couple("0")).toEqual(["60000", "0", "0"]);
  });

  it("asks for military retirement pay only of a pension that can hold it, not of a code G form", () => {
    // A code G form is only a rollover, an in-plan Roth rollover or employer contributions made Roth, never retired pay
    // (R.C. 5747.01(A)(23)): its $10,000 in box 2a asks the part received on retiring, not military retirement, and an
    // answer left from before deducts nothing on line 37. A code 7 pension still caps line 37 at its box 2a, without the
    // code G form's beside it.
    const withForms = (...forms: [code: string, taxable: string][]) => {
      const input = golden("oh-single-wages", { p1: { hasPension: true, rothIraRollover: "0", ohRetirementIncome: "0", ohMilitaryRetirement: "12000" } });
      input.slips = [...input.slips, ...forms.map(([code, taxable], i) => ({ id: `r${i}`, person: "p1", type: "R", issuer: "Old plan", boxes: { "1": taxable, "7A": code, "2A": taxable } }))];
      const evaluation = new Evaluation(rules, input);
      const asked = evaluation.result().people[0]!.questions;
      return [asked.includes("ohMilitaryRetirement"), asked.includes("ohRetirementIncome"), evaluation.line("p1", "OHADJ.37").value?.toString()];
    };
    expect(withForms(["G", "10000"])).toEqual([false, true, "0"]);
    expect(withForms(["7", "10000"])).toEqual([true, true, "10000"]);
    expect(withForms(["7", "2400"], ["G", "6000"])).toEqual([true, true, "2400"]);
  });

  it("says on the worksheet what Taxi doesn't prepare, and what goes with the return", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(ohio, stateJoint(ohio, input.family.filingStatus === "joint", line), line);
    };
    const single = toDo(golden("oh-single-wages"));
    expect(single[0]).toBe(ohio.toDo.alone);
    expect(single.join("\n")).toContain("Ohio's interest penalty");
    expect(single.join("\n")).not.toContain("{");
    // The school district and city income tax returns are forms to fill in yourself, not notes (below).
    expect(single.join("\n")).not.toContain("School District Income Tax Return");
    expect(single.join("\n")).not.toContain("Regional Income Tax Agency");
    // Joint, with the medical worksheet and the joint filing credit's statement.
    const couple = toDo(golden("oh-joint-children"));
    expect(couple[0]).toBe(ohio.toDo.joint);
    expect(couple.join("\n")).toContain("Unreimbursed Medical and Health Care Expense Worksheet");
    expect(couple.join("\n")).toContain("separate statement listing the qualifying income of each of you");
    // A federal AGI below zero, and a return Ohio doesn't require.
    const negative = toDo(golden("oh-negative-agi-care"));
    expect(negative.join("\n")).toContain("include page 1 of your federal Form 1040");
    expect(negative.join("\n")).toContain("You may not have to file an Ohio return");
    const freelancer = new Evaluation(rules, golden("oh-freelancer-single"));
    expect(notesOf(rules, freelancer, "p1", "finish")).toContain(
      "Ohio's filing requirement doesn't ask you to file Form IT 1040 for 2026: Taxi prepared it all the same. File it to get back Ohio tax withheld, or a refundable Ohio credit, on it",
    );
  });

  it("names the school district and city income tax returns as forms to fill in yourself, on the Ohio return's worksheet and Finish", () => {
    // Finish and the worksheet keep the forms to add while a form isn't out (every 2026 return today), where they leave
    // out the state's to-do and notes (forms.ts worksheetOf): each return Taxi doesn't prepare is named there.
    const schoolDistrict = "Ohio's school district income tax return for 2026 (Form SD 100), if your school district taxes income";
    const city = "A municipal income tax return for 2026, with your Ohio city or village, if it taxes income";
    // Ohio's, among the federal return's (Schedule B, say).
    const named = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).filter((each) => [schoolDistrict, city].includes(each.form));
    const single = named(golden("oh-single-wages"));
    expect(single.map((each) => each.form)).toEqual([schoolDistrict, city]);
    expect(single[0]!.why).toContain("you also file Form SD 100, School District Income Tax Return, with the Ohio Department of Taxation by April 15, 2027");
    expect(single[1]!.why).toContain("Regional Income Tax Agency (RITA) or the Central Collection Agency (CCA)");
    for (const { form, why } of single) {
      expect(`${form}: ${why}`).not.toMatch(/[{}]/);
      // Finish adds the full stop after each.
      expect(why).not.toMatch(/\.$/);
    }
    // A joint IT 1040 is the person preparing's: named on theirs, not on the spouse's. Spouses filing separately each
    // file their own IT 1040, and each gets both.
    const couple = golden("oh-joint-children");
    expect(named(couple).map((each) => each.form)).toEqual([schoolDistrict, city]);
    expect(named(couple, "p2")).toEqual([]);
    const separate = golden("oh-married-filing-separately");
    for (const id of ["p1", "p2"]) expect(named(separate, id).map((each) => each.form), id).toEqual([schoolDistrict, city]);
    // Living in Florida: no Ohio return, and neither is named.
    const florida = golden("oh-single-wages");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    expect(named(florida)).toEqual([]);
  });

  it("names Form IT 1040 by the Ohio Department of Taxation while it isn't out", () => {
    const evaluation = new Evaluation(rules, golden("oh-single-wages"));
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Ohio Department of Taxation", forms: ["Form IT 1040"] });
  });
});


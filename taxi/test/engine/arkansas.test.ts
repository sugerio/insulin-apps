import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";

// Arkansas's 2026 resident return (rules/us/2026/states/ar/, SUG-12605, from SUG-11016's figures): what its golden cases
// don't show. Each of Arkansas's refusals (R-AR1 to R-AR9) and the three every state's return makes stop the printing,
// once per return; a joint federal return gets Filing Status 2 or 4, whichever has the smaller line 38 (on a tie, 2, and
// always 2 when a column's total income is below zero); its questions are asked only where they change the return; its
// forms are named by the Arkansas Department of Finance and Administration while they aren't out, and none is drawn.

const rules = rulesFor("us", 2026)!;
const arkansas = rules.states.find((state) => state.code === "AR")!;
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
const lineOf = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
/** The worksheet's Arkansas notes of the person preparing: what is left to do, then the notes of the lines that are 1. */
const worksheetNotes = (input: EngineInput) => {
  const evaluation = new Evaluation(rules, input);
  const line = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(arkansas, stateJoint(arkansas, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
};
/** The input with a slip's boxes changed (the first of its person and type). */
function withBoxes(input: EngineInput, person: string, type: string, boxes: Record<string, string>): EngineInput {
  let done = false;
  return {
    ...input,
    slips: input.slips.map((slip) => {
      if (done || slip.person !== person || slip.type !== type) return slip;
      done = true;
      return { ...slip, boxes: { ...slip.boxes, ...boxes } };
    }),
  };
}

describe("Arkansas's 2026 return (Form AR1000F)", () => {
  it("is prepared beside the federal return for an Arkansas resident, with its balance, and none for another state's", () => {
    const { expected } = goldenCase("us-2026/ar-single-wages") as { expected: Record<string, Record<string, string>> };
    const evaluation = new Evaluation(rules, golden("ar-single-wages"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Arkansas", expected.p1!["AR1000F.50"], expected.p1!["AR1000F.51"]],
    ]);
    expect(evaluation.line("p1", "AR.net").value?.toString()).toBe(String(Number(expected.p1!["AR1000F.50"]) - Number(expected.p1!["AR1000F.51"])));
    // Living in Tennessee: no Arkansas return, and no Arkansas question asked.
    const tennessee = golden("ar-single-wages");
    tennessee.people = tennessee.people.map((each) => ({ ...each, province: "TN" }));
    tennessee.slips = tennessee.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => !["15", "16", "17"].includes(box))) }));
    const elsewhere = new Evaluation(rules, tennessee).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("ar"))).toEqual([]);
  });

  it("puts a Form AR1000F filed separately on the same return on the person preparing's return, with column B on the spouse's (Filing Status 4)", () => {
    const { expected } = goldenCase("us-2026/ar-joint-separately-same-return") as { expected: Record<string, Record<string, string>> };
    const evaluation = new Evaluation(rules, golden("ar-joint-separately-same-return"));
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect(line("AR.status")).toBe("4");
    expect([line("AR1000F.8"), line("AR1000F.8", "p2")]).toEqual(["90000", "30000"]);
    expect([line("AR1000F.29"), line("AR1000F.29", "p2")]).toEqual([expected.p1!["AR1000F.29"], expected.p2!["AR1000F.29"]]);
    expect(line("AR1000F.30")).toBe(String(Number(expected.p1!["AR1000F.29"]) + Number(expected.p2!["AR1000F.29"])));
    // The whole return's lines are the person preparing's alone.
    for (const id of ["AR1000F.7A", "AR1000F.30", "AR1000F.38", "AR1000F.50", "AR1000F.26"]) expect(line(id, "p2"), id).toBe("0");
    expect(Number(line("AR.fs4Line38"))).toBeLessThan(Number(line("AR.fs2Line38")));
    expect(worksheetNotes(golden("ar-joint-separately-same-return"))).toContain("and prepared Filing Status 4, which owes less");
  });

  it("prepares a joint Form AR1000F (Filing Status 2) when a column's total income is below zero, the spouse's lines then 0", () => {
    // The spouse's only income is a capital loss: column B's line 23 would be below zero.
    const input = golden("ar-capital-gains-joint");
    input.slips = input.slips
      .filter((slip) => !(slip.person === "p2" && slip.type === "W2") && slip.type !== "B")
      .concat([{ id: "p2-b-loss", person: "p2", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "A", "1D": "5000", "1E": "9000" } }]);
    const evaluation = new Evaluation(rules, input);
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect(line("AR.c23", "p2")).toBe("-1500");
    expect([line("AR.fs4Possible"), line("AR.status")]).toEqual(["0", "2"]);
    expect(line("AR1000F.14")).toBe("-3000");
    for (const id of ["AR1000F.8", "AR1000F.14", "AR1000F.25", "AR1000F.29"]) expect(line(id, "p2"), id).toBe("0");
    expect(worksheetNotes(input)).toContain("One of you has a loss for the year, so Arkansas has you file jointly (Filing Status 2).");
  });

  it("prepares the joint Form AR1000F (Filing Status 2) when Filing Status 4 doesn't owe less, and says so", () => {
    // One earner: the joint return's $5,080 standard deduction owes less than a column with $2,540.
    const input = golden("ar-joint-separately-same-return", { p2: { hasWages: false } });
    input.slips = input.slips.filter((slip) => slip.person !== "p2");
    const line = (id: string, person = "p1") => lineOf(input, id, person);
    expect([line("AR.fs4Possible"), line("AR.status")]).toEqual(["1", "2"]);
    expect(Number(line("AR.fs2Line38"))).toBeLessThan(Number(line("AR.fs4Line38")));
    expect(line("AR1000F.27")).toBe("5080");
    expect(line("AR1000F.8", "p2")).toBe("0");
    expect(worksheetNotes(input)).toContain("and prepared Filing Status 2, as Filing Status 4 doesn't owe less");
  });

  it("says a joint Low Income Tax Table was prepared without saying Filing Status 4 owes no less on the Regular Tax Table", () => {
    // Two earners of $15,000: Filing Status 4 owes less than 2 on the Regular Tax Table, and the joint Low Income Tax
    // Table less than either, so the note compares that table with the better of the two.
    const input = golden("ar-low-income-joint", { p1: { hasWages: true } });
    const w2 = input.slips.find((slip) => slip.type === "W2")!;
    const half = { ...w2.boxes, "1": "15000", "5": "15000", "16": "15000", "17": "150" };
    input.slips = input.slips.filter((slip) => slip !== w2).concat([{ ...w2, boxes: half }, { ...w2, id: "p1-w2", person: "p1", boxes: half }]);
    const line = (id: string) => lineOf(input, id);
    expect([line("AR.status"), line("AR.table"), line("AR.fs4Possible")]).toEqual(["2", "1", "1"]);
    expect(Number(line("AR.fs4Line38"))).toBeLessThan(Number(line("AR.fs2Line38")));
    expect(worksheetNotes(input)).toContain("Taxi used Arkansas's Low Income Tax Table (line 26)");
    expect(worksheetNotes(input)).not.toContain("as Filing Status 4 doesn't owe less");
  });

  it("moves to the other spouse's column the part of a person's investment income that is theirs (arSpouseShareIncome)", () => {
    const base = golden("ar-capital-gains-joint");
    expect(asked(base)).toContain("arSpouseShareIncome");
    // The spouse has no interest, dividends or gains of their own: they aren't asked.
    expect(asked(base, "p2")).not.toContain("arSpouseShareIncome");
    const moved = golden("ar-capital-gains-joint", { p1: { arSpouseShareIncome: "3000" } });
    const line = (input: EngineInput, id: string, person = "p1") => Number(lineOf(input, id, person));
    // Dividends first ($2,000 of them), then $1,000 of the long-term gain, which Arkansas taxes at half.
    expect([line(moved, "AR.c11"), line(moved, "AR.c11", "p2")]).toEqual([0, 2000]);
    expect(line(moved, "AR.c14") + line(moved, "AR.c14", "p2")).toBe(line(base, "AR.c14") + line(base, "AR.c14", "p2"));
    expect(line(moved, "AR.c23", "p2") - line(base, "AR.c23", "p2")).toBe(2500);
    // The joint return's lines don't change.
    expect(line(moved, "AR.w23")).toBe(line(base, "AR.w23"));
    // Interest moves before dividends: $1,000 of interest, then $500 of the dividends.
    const interest = golden("ar-capital-gains-joint", { p1: { hasInterest: true, arSpouseShareIncome: "1500" } });
    interest.slips = [...interest.slips, { id: "p1-int", person: "p1", type: "INT", issuer: "Woodgrove Bank", boxes: { "1": "1000" } }];
    expect([line(interest, "AR.c10"), line(interest, "AR.c10", "p2")]).toEqual([0, 1000]);
    expect([line(interest, "AR.c11"), line(interest, "AR.c11", "p2")]).toEqual([1500, 500]);
  });

  it("leaves out the interest of Arkansas's and U.S. possessions' bonds and mutual funds' U.S. government interest, asked only where they are", () => {
    const base = golden("ar-senior-blind");
    expect(asked(base)).toContain("arExemptInterest");
    expect(asked(golden("ar-single-wages"))).not.toContain("arExemptInterest");
    expect(lineOf(golden("ar-senior-blind", { p1: { arExemptInterest: "200" } }), "AR1000F.10")).toBe(String(Number(lineOf(base, "AR1000F.10")) - 200));
    // At most the tax-exempt interest on the forms.
    expect(lineOf(golden("ar-senior-blind", { p1: { arExemptInterest: "900" } }), "AR1000F.10")).toBe("0");
    const funds = golden("ar-capital-gains-joint", { p1: { arFundUsInterest: "500" } });
    expect(asked(golden("ar-capital-gains-joint"))).toContain("arFundUsInterest");
    expect(asked(golden("ar-single-wages"))).not.toContain("arFundUsInterest");
    expect(Number(lineOf(funds, "AR.c11"))).toBe(Number(lineOf(golden("ar-capital-gains-joint"), "AR.c11")) - 500);
    // Exempt-interest dividends of other states' bonds are taxed, less the Arkansas part.
    const dividends = withBoxes(golden("ar-capital-gains-joint"), "p1", "DIV", { "12": "800" });
    expect(Number(lineOf(dividends, "AR.c11"))).toBe(Number(lineOf(golden("ar-capital-gains-joint"), "AR.c11")) + 800);
    const arkansasBonds = withBoxes(golden("ar-capital-gains-joint", { p1: { arExemptInterest: "300" } }), "p1", "DIV", { "12": "800" });
    expect(Number(lineOf(arkansasBonds, "AR.c11"))).toBe(Number(lineOf(golden("ar-capital-gains-joint"), "AR.c11")) + 500);
  });

  it("divides a student loan interest deduction between the columns of Filing Status 4 by the interest each spouse paid", () => {
    const input = golden("ar-joint-separately-same-return", { p1: { hasStudentLoan: true, studentLoanInterest: "900" }, p2: { hasStudentLoan: true, studentLoanInterest: "300" } });
    const line = (id: string, person = "p1") => lineOf(input, id, person);
    expect(line("AR.status")).toBe("4");
    expect(line("AR.fs4Loan")).toBe("1200");
    expect([line("AR.cLoan"), line("AR.cLoan", "p2")]).toEqual(["900", "300"]);
    expect([line("AR1000F.24"), line("AR1000F.24", "p2")]).toEqual(["900", "300"]);
  });

  it("taxes net taxable income as DFA's 2026 Regular Tax Table's rows do, the rows a dollar later from $75,001, and from $100,501 the last row's tax plus 3.7%", () => {
    // ar-single-wages has $120 of interest besides the wages, and the $2,540 standard deduction.
    const line29 = (taxable: number) => {
      const wages = String(taxable - 120 + 2540);
      const input = withBoxes(golden("ar-single-wages"), "p1", "W2", { "1": wages, "3": wages, "5": wages, "16": wages });
      // The Regular Tax Table's own lines: at a low income, the return itself may use a Low Income Tax Table.
      expect(lineOf(input, "AR.w28std")).toBe(String(taxable));
      return lineOf(input, "AR.w29std");
    };
    // [I], 2026 Regular Income Tax Table (rows "as much as ... but less than"), and its rule from $100,501.
    const rows: [number, string][] = [
      [5899, "1"], [5900, "3"], [9000, "65"], [17999, "313"], [74800, "2391"], [74999, "2395"], [75000, "2395"], [75001, "2398"],
      [97500, "3227"], [97501, "3238"], [100400, "3621"], [100401, "3635"], [100500, "3635"], [100501, "3635"], [110000, "3987"],
    ];
    for (const [taxable, tax] of rows) expect(line29(taxable), String(taxable)).toBe(tax);
  });

  it("uses a Low Income Tax Table where its line 38 is at most the Regular Tax Table's, giving up the $6,000 for it, and says so", () => {
    const low = withBoxes(golden("ar-single-wages"), "p1", "W2", { "1": "16000", "3": "16000", "5": "16000", "16": "16000" });
    expect(lineOf(low, "AR.totalIncomeAllSources")).toBe("16120");
    expect([lineOf(low, "AR.lowQualifies"), lineOf(low, "AR.table"), lineOf(low, "AR1000F.26")]).toEqual(["1", "1", "1"]);
    // Line 25's row, $16,101 to $16,200, on the single table: $106, less the $29 credit and the full $60 additional credit.
    expect([lineOf(low, "AR1000F.27"), lineOf(low, "AR1000F.28"), lineOf(low, "AR1000F.29"), lineOf(low, "AR1000F.38")]).toEqual(["0", "16120", "106", "17"]);
    expect(Number(lineOf(low, "AR.regularLine38"))).toBeGreaterThan(17);
    expect(worksheetNotes(low)).toContain("Taxi used Arkansas's Low Income Tax Table (line 26)");
    // Over the single table's $18,000 limit: the Regular Tax Table, and the note says why.
    const over = withBoxes(golden("ar-single-wages"), "p1", "W2", { "1": "17900", "3": "17900", "5": "17900", "16": "17900" });
    expect([lineOf(over, "AR.lowQualifies"), lineOf(over, "AR.table")]).toEqual(["0", "2"]);
    expect(worksheetNotes(over)).toContain("your total income from all sources is over the Low Income Tax Table's limit");
    // A retiree at 70 with a $12,000 pension and $5,000 of social security: both tables owe nothing, so the low-income one,
    // without the $6,000 exemption and with 65 Special.
    const retiree = golden("ar-senior-blind");
    retiree.slips = [
      { id: "p1-r", person: "p1", type: "R", issuer: "Fabrikam Pension Plan", boxes: { "1": "12000", "2A": "12000", "7A": "7", "15": "AR", "14": "0" } },
      { id: "p1-ssa", person: "p1", type: "SSA", issuer: "Social Security Administration", boxes: { "5": "5000" } },
    ];
    retiree.answers = { ...retiree.answers, p1: { ...retiree.answers.p1, hasWages: false, hasInterest: false, hasPension: true, hasSocialSecurity: true, arMilitaryRetirement: false } };
    expect(lineOf(retiree, "AR.totalIncomeAllSources")).toBe("17000");
    expect([lineOf(retiree, "AR.table"), lineOf(retiree, "AR1000F.18A"), lineOf(retiree, "AR.lowIncomeLine38"), lineOf(retiree, "AR.regularLine38")]).toEqual(["1", "12000", "0", "0"]);
    // 65, 65 Special and blind, besides the taxpayer's own box.
    expect(lineOf(retiree, "AR1000F.7A")).toBe("116");
    expect(worksheetNotes(retiree)).toContain("Taxi didn't take your retirement exemption (up to $6,000 each, lines 18A and 18B)");
    expect(worksheetNotes(retiree)).not.toContain("active-duty");
  });

  it("keeps the Regular Tax Table and the $6,000 where they owe less than a Low Income Tax Table, and says so", () => {
    // A $17,000 pension and $120 of interest: within the single table's limit, but the $6,000 exemption owes less.
    const pension = golden("ar-single-wages", { p1: { hasWages: false, hasPension: true, arMilitaryRetirement: false } });
    pension.slips = pension.slips
      .filter((slip) => slip.type !== "W2")
      .concat([{ id: "p1-r", person: "p1", type: "R", issuer: "Fabrikam Pension Plan", boxes: { "1": "17000", "2A": "17000", "7A": "7", "14": "0", "15": "AR" } }]);
    expect([lineOf(pension, "AR.lowQualifies"), lineOf(pension, "AR.table"), lineOf(pension, "AR1000F.18A")]).toEqual(["1", "2", "11000"]);
    expect(Number(lineOf(pension, "AR.regularLine38"))).toBeLessThan(Number(lineOf(pension, "AR.lowIncomeLine38")));
    expect(worksheetNotes(pension)).toContain("Taxi used Arkansas's Regular Tax Table (line 26), as your net tax on it is less than on the Low Income Tax Table");
  });

  it("counts active-duty pay as earned income for the child care credit on a Low Income Tax Table, which keeps it in line 8", () => {
    // A head of household whose $15,000 of wages are all active-duty pay, with $3,000 of care for one child.
    const input = withBoxes(golden("ar-care-credit", { p1: { arActiveDutyPay: "15000" } }), "p1", "W2", { "1": "15000", "3": "15000", "5": "15000", "16": "15000" });
    expect([lineOf(input, "AR1000F.9"), lineOf(input, "F2441.6"), lineOf(input, "AR.careRate")]).toEqual(["0", "3000", "0.35"]);
    // The Regular Tax Table leaves the pay out of line 8, and with it the earned income AR2441 starts from.
    expect(lineOf(input, "AR.careRegular")).toBe("0");
    // The Low Income Tax Table keeps it: $3,000 x .35 x .20.
    expect(lineOf(input, "AR.careLow")).toBe("210");
    expect([lineOf(input, "AR.table"), lineOf(input, "AR1000F.8"), lineOf(input, "AR2441.6"), lineOf(input, "AR1000F.35")]).toEqual(["1", "15000", "3000", "210"]);
    expect(worksheetNotes(input)).toContain("Taxi kept your active-duty military pay in line 8 instead of leaving it out on line 9");
    expect(worksheetNotes(input)).not.toContain("retirement exemption");
    // Each table's line 38 takes its own credit: $24,000 of active-duty pay and $1,000 of other wages. The Regular Tax
    // Table's earned income is $1,000 ($60 of credit), the low-income one's $25,000 ($180): its line 38 is $398 of tax less
    // $58 of boxes, $29 for the child, $180 and the $60 additional credit, $71 (with the Regular Tax Table's credit, $191).
    const mixed = withBoxes(golden("ar-care-credit", { p1: { arActiveDutyPay: "24000" } }), "p1", "W2", { "1": "25000", "3": "25000", "5": "25000", "16": "25000" });
    expect([lineOf(mixed, "AR.careRegular"), lineOf(mixed, "AR.careLow"), lineOf(mixed, "AR.lowTax")]).toEqual(["60", "180", "398"]);
    expect([lineOf(mixed, "AR.lowIncomeLine38"), lineOf(mixed, "AR.regularLine38"), lineOf(mixed, "AR.table"), lineOf(mixed, "AR1000F.35")]).toEqual(["71", "0", "2", "60"]);
  });

  it("takes an Arkansas extension payment on line 41", () => {
    const base = golden("ar-single-wages");
    const paid = golden("ar-single-wages", { p1: { arExtensionPayment: "250" } });
    expect(lineOf(paid, "AR1000F.41")).toBe("250");
    expect(Number(lineOf(paid, "AR1000F.44"))).toBe(Number(lineOf(base, "AR1000F.44")) + 250);
  });

  // SUG-11016 §8: each stops the printing, the person's own and, on a joint return, the spouse's, said once.
  const refusals: [string, () => EngineInput, string, Answers, string][] = [
    ["R-AR1", () => golden("ar-joint-separately-same-return"), "arOtherIncome", { arOtherIncome: true }, "You have Arkansas other income or a depreciation difference Taxi doesn't work out"],
    ["R-AR2", () => golden("ar-joint-separately-same-return"), "arOtherAdjustments", { arOtherAdjustments: true }, "You claim an Arkansas adjustment Taxi doesn't work out"],
    ["R-AR3", () => golden("ar-joint-separately-same-return"), "arOtherCredits", { arOtherCredits: true }, "You claim an Arkansas credit Taxi doesn't prepare"],
    ["R-AR5", () => golden("ar-retirees-joint"), "arMilitaryRetirement", { arMilitaryRetirement: true }, "You received military retirement pay"],
  ];
  for (const [id, base, question, yes, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const before = base();
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], ...yes } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        for (const line of ["AR1000F.30", "AR1000F.38", "AR1000F.50", "AR1000F.51"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("says each refusal once, though both spouses answer Yes", () => {
    const both = golden("ar-retirees-joint", { p1: { arOtherIncome: true, arMilitaryRetirement: true }, p2: { arOtherIncome: true, arMilitaryRetirement: true } });
    expect(unhandled(both).filter((reason) => reason.includes("Arkansas other income"))).toHaveLength(1);
    expect(unhandled(both).filter((reason) => reason.includes("military retirement pay"))).toHaveLength(1);
  });

  it("asks about military retirement only with pension income (R-AR5)", () => {
    expect(asked(golden("ar-retirees-joint"))).toContain("arMilitaryRetirement");
    expect(asked(golden("ar-single-wages"))).not.toContain("arMilitaryRetirement");
  });

  it("takes a traditional IRA deduction by Arkansas's IRA Phase-Out Chart, refusing it within the chart's range (R-AR4)", () => {
    const words = "Your traditional IRA deduction is reduced on Arkansas's IRA Phase-Out Chart";
    expect(asked(golden("ar-single-wages"))).not.toContain("coveredByPlan");
    const ira = { hasIraContribution: true, iraContribution: "3000", hasRothContribution: false, hasSaverContributions: false };
    const atWages = (wages: string, covered: boolean) =>
      withBoxes(golden("ar-single-wages", { p1: { ...ira, coveredByPlan: covered } }), "p1", "W2", { "1": wages, "3": wages, "5": wages, "16": wages });
    // Not covered: the federal deduction, whatever the income.
    expect(lineOf(atWages("40000", false), "AR1000F.24")).toBe("3000");
    // Covered, the Arkansas AGI before it ($40,120 and $80,880) at most the chart's $81,000: the whole contribution.
    expect(lineOf(atWages("40000", true), "AR1000F.24")).toBe("3000");
    expect(lineOf(atWages("80880", true), "AR.ownIraIncome")).toBe("81000");
    expect(lineOf(atWages("80880", true), "AR1000F.24")).toBe("3000");
    // Over $81,000 and under $100,000: Publication 590's worksheet, refused.
    const within = atWages("80881", true);
    expect(unhandled(within).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(lineOf(within, "AR1000F.38")).toBeNull();
    // From $100,000: none, and nothing refused.
    const over = atWages("99880", true);
    expect(unhandled(over).filter((reason) => reason.includes(words))).toEqual([]);
    expect([lineOf(over, "AR.ownIraEnd"), lineOf(over, "AR1000F.24")]).toEqual(["100000", "0"]);
  });

  it("refuses separate returns where a spouse itemizes (R-AR6), asking about a spouse elsewhere only where it changes the return", () => {
    const words = "You file separately from your spouse and one of you itemizes";
    const separate = golden("ar-married-filing-separately");
    expect(unhandled(separate).filter((reason) => reason.includes(words))).toEqual([]);
    // Both returns here: the person preparing's Form AR3 is over the standard deduction.
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    const itemizing = golden("ar-married-filing-separately", { p1: { ...items, itemRealEstateTax: "9000" } });
    expect(Number(lineOf(itemizing, "AR.wItem"))).toBeGreaterThan(2540);
    expect(unhandled(itemizing).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(unhandled(itemizing, "p2").filter((reason) => reason.includes(words))).toHaveLength(1);
    // The spouse's return elsewhere: asked, and Yes refuses.
    const alone = golden("ar-married-filing-separately");
    alone.people = alone.people.map((person) => (person.id === "p2" ? { ...person, province: "TX" } : person));
    alone.slips = alone.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "TX", "17": "0" } } : slip));
    expect(asked(alone)).toContain("arSpouseItemizes");
    expect(asked(separate)).not.toContain("arSpouseItemizes");
    const spouseItemizes = { ...alone, answers: { ...alone.answers, p1: { ...alone.answers.p1, arSpouseItemizes: true } } };
    expect(unhandled(spouseItemizes).filter((reason) => reason.includes(words))).toHaveLength(1);
  });

  it("refuses gifts over 60% of Arkansas AGI on Form AR3, whose carryover it doesn't keep (R-AR7)", () => {
    const words = "Your gifts are more than 60% of your Arkansas adjusted gross income";
    // Arkansas AGI $40,120: 60% of it is $24,072.
    const gifts = (cash: string) => golden("ar-itemized-medical", { p1: { itemCashGifts: cash } });
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0", cashGiftsNot12f: "no", itemizedNotTaken: "no" };
    expect(lineOf(gifts("24072"), "AR1000F.25")).toBe("40120");
    expect(lineOf(gifts("24072"), "AR1000F.26")).toBe("3");
    expect(unhandled(gifts("24072")).filter((reason) => reason.includes(words))).toEqual([]);
    const over = gifts("24073");
    expect(unhandled(over).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(blockers(over).p1!.join("\n")).toContain(words);
    expect(lineOf(over, "AR1000F.38")).toBeNull();
    // Not itemizing on Arkansas's return: no limit to apply. $1,000 of wages and a $6,000 long-term gain, half of it taxed:
    // $2,500 of gifts are over 60% of the $4,120 of Arkansas AGI ($2,472), within the federal limit, and less than the
    // standard deduction, so Form AR3 isn't taken.
    const small = withBoxes(golden("ar-single-wages", { p1: { hasBrokerSales: true, ...items, itemCashGifts: "2500" } }), "p1", "W2", { "1": "1000", "3": "1000", "5": "1000", "16": "1000", "17": "20" });
    small.slips = [...small.slips, { id: "p1-b", person: "p1", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "D", "1D": "16000", "1E": "10000" } }];
    expect([lineOf(small, "AR1000F.25"), lineOf(small, "AR3.17"), lineOf(small, "AR.itemizes")]).toEqual(["4120", "2500", "0"]);
    expect(unhandled(small).filter((reason) => reason.includes(words))).toEqual([]);
  });

  it("refuses income from Canada, which it takes from no form (R-AR8)", () => {
    const canada = golden("ar-single-wages", { p1: { hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianInterest: "400", canadianDividends: "0", canadianQualifiedDividends: "0", canadianWages: "0", canadianInvestmentTax: "0" } });
    expect(unhandled(canada).join("\n")).toContain("Your interest or dividends paid in Canada, entered under Income from Canada, aren't on a Form 1099");
    expect(lineOf(canada, "AR1000F.38")).toBeNull();
  });

  it("refuses a taxable rollover or conversion to a Roth account (R-AR9)", () => {
    const rollover = withBoxes(golden("ar-retirees-joint"), "p1", "RIRA", { "2A": "5000" });
    expect(unhandled(rollover).join("\n")).toContain("You rolled over or converted retirement money to a Roth account");
    expect(lineOf(rollover, "AR1000F.38")).toBeNull();
  });

  it("refuses dependent care benefits Arkansas's Form AR2441 can tax in part (R-AR10): over its $5,000, with active-duty pay, or taxable on the federal return", () => {
    // A head of household with one child in care, $8,000 of it, paid in part from a dependent care account (W-2 box 10).
    const benefits = (box10: string, answers: Answers = {}) => {
      const input = withBoxes(golden("ar-care-credit", { p1: { careBenefitsForfeited: "0", careBenefitsOverPlanOrInWages: false, ...answers } }), "p1", "W2", { "10": box10 });
      const dependants = input.family.dependants.map((child) => ({ ...child, answers: { ...child.answers, careExpenses: "8000", careAccountPaid: box10 } }));
      return { ...input, family: { ...input.family, dependants } };
    };
    const refusal = "Arkansas excludes at most $5,000";
    expect(unhandled(benefits("6000")).join("\n")).toContain(refusal);
    expect(blockers(benefits("6000")).p1!.join("\n")).toContain(refusal);
    // At $5,000 Arkansas excludes what the federal Form 2441 does.
    expect(unhandled(benefits("5000"))).toEqual([]);
    expect(lineOf(benefits("5000"), "AR1000F.38")).not.toBeNull();
    // Under it, with active-duty pay, which the Regular Tax Table leaves out of line 8 and so of Part III's earned income.
    expect(unhandled(benefits("1000", { arActiveDutyPay: "10000" })).join("\n")).toContain(refusal);
    expect(unhandled(benefits("1000"))).toEqual([]);
    // Filing separately and living with the spouse, whose earned income goes on line 18: $2,500.
    const separate = (box10: string) => {
      const input = withBoxes(golden("ar-married-filing-separately", { p1: { paidForCare: true, careBenefitsForfeited: "0", careBenefitsCarriedOver: "0", householdEmployer: false, priorYearCare: false, livedApartLastSixMonths: false, careBenefitsOverPlanOrInWages: false } }), "p1", "W2", { "10": box10 });
      const child = { id: "d1", name: "Leo Vega", birthDate: "2021-02-02", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, careExpenses: "4000", careAccountPaid: box10, cantCareForSelf: false, releasedToOther: false } };
      return { ...input, family: { ...input.family, dependants: [...input.family.dependants, child] } };
    };
    expect(lineOf(separate("3000"), "US.careUnmarried")).toBe("0");
    expect(unhandled(separate("3000")).join("\n")).toContain(refusal);
    expect(unhandled(separate("2500")).join("\n")).not.toContain(refusal);
    // Benefits the federal return taxes (Form 2441, line 26, over the care expenses or the earned income), which AR2441
    // line 25 then adds to line 8 and box 16 doesn't hold (tax check SUG-13588, H2): earned income under the benefits, or a
    // spouse with none.
    const lowWages = withBoxes(benefits("4000"), "p1", "W2", { "1": "3000", "5": "3000", "16": "3000" });
    expect(lineOf(lowWages, "F2441.26")).toBe("1000");
    expect(unhandled(lowWages).join("\n")).toContain(refusal);
    const couple = (box10: string) => {
      const care = { paidForCare: true, careBenefitsForfeited: "0", careBenefitsCarriedOver: "0", householdEmployer: false, priorYearCare: false, spouseNeedsCare: false };
      const input = withBoxes(golden("ar-low-income-joint", { p1: { ...care, careDisabledMonths: "0", careStudentMonths: "0" }, p2: { careDisabledMonths: "0", careStudentMonths: "0", careBenefitsOverPlanOrInWages: false } }), "p2", "W2", { "1": "90000", "5": "90000", "16": "90000", "17": "3100", "10": box10 });
      const dependants = input.family.dependants.map((child, n) => ({ ...child, answers: { ...child.answers, careExpenses: n === 0 ? "6000" : "0", careAccountPaid: n === 0 ? box10 : "0", cantCareForSelf: false } }));
      return { ...input, family: { ...input.family, dependants } };
    };
    expect([lineOf(couple("4000"), "F2441.20"), lineOf(couple("4000"), "F2441.26")]).toEqual(["0", "4000"]);
    expect(unhandled(couple("4000")).join("\n")).toContain(refusal);
    expect(blockers(couple("4000")).p1!.join("\n")).toContain(refusal);
    expect(unhandled(couple("0"))).toEqual([]);
    // A married head of household not treated as unmarried (route (i), a nonresident alien spouse at home): Arkansas's
    // $2,500 or "All others" reading of AR2441 lines 18 and 20 is open, so over $2,500 is refused under both (SUG-13588, L1).
    const marriedHoh = (box10: string, spouseEarned: string) => {
      const answers = { livedApartLastSixMonths: false, spouseNonresidentAlien: true, paidForCare: true, careBenefitsForfeited: "0", careBenefitsCarriedOver: "0", householdEmployer: false, priorYearCare: false, careSpouseEarned: spouseEarned, careSpouseStudentOrDisabled: false, careBenefitsOverPlanOrInWages: false };
      const input = withBoxes(golden("ar-hoh-married-lived-apart", { p1: answers }), "p1", "W2", { "1": "40000", "5": "40000", "16": "40000", "10": box10 });
      const dependants = input.family.dependants.map((child) => ({ ...child, answers: { ...child.answers, careExpenses: "4000", careAccountPaid: box10, cantCareForSelf: false } }));
      return { ...input, family: { ...input.family, dependants } };
    };
    expect([lineOf(marriedHoh("3000", "20000"), "US.marriedHoh"), lineOf(marriedHoh("3000", "20000"), "US.careUnmarried"), lineOf(marriedHoh("3000", "20000"), "F2441.26")]).toEqual(["1", "0", "0"]);
    expect(unhandled(marriedHoh("3000", "20000")).join("\n")).toContain(refusal);
    expect(unhandled(marriedHoh("2500", "20000"))).toEqual([]);
    // With a spouse who earned nothing, the federal return taxes them all (line 26).
    expect(unhandled(marriedHoh("2500", "0")).join("\n")).toContain(refusal);
    // The refusal says Arkansas adds what it doesn't exclude to line 8.
    expect(unhandled(couple("4000")).join("\n")).toContain("adds what it doesn't exclude to line 8 (Form AR2441, Part III)");
  });

  it("refuses dependent care benefits on separate returns (Filing Status 5) not treated as unmarried when the spouse had active-duty pay (R-AR10), asking about a spouse whose Arkansas return isn't here", () => {
    // AR2441 line 18 takes the spouse's earned income from their own Form AR1000F line 8, which on Filing Status 5 leaves
    // active-duty pay out: with $2,000 of benefits, a spouse whose pay is all active-duty pay makes AR2441 line 25 more than
    // 0, while federal Form 2441 line 26 is 0 (tax check SUG-13588, L2).
    const refusal = "Arkansas excludes at most $5,000";
    const care = { paidForCare: true, careBenefitsForfeited: "0", careBenefitsCarriedOver: "0", careBenefitsOverPlanOrInWages: false, householdEmployer: false, priorYearCare: false, priorDisallowedCtc: false, livedApartLastSixMonths: false };
    const child = { id: "d1", name: "Leo Vega", birthDate: "2021-02-02", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, careExpenses: "4000", careAccountPaid: "2000", cantCareForSelf: false, releasedToOther: false } };
    /** The input with a child in care on `person`'s return, `amount` of it paid from their dependent care account (W-2 box 10). */
    const withBenefits = (input: EngineInput, amount: string, person = "p1") => {
      const changed = withBoxes(input, person, "W2", { "10": amount });
      const claimed = { ...child, ...(person === "p1" ? {} : { claimedBy: person }), answers: { ...child.answers, careAccountPaid: amount } };
      return { ...changed, family: { ...changed.family, dependants: [claimed] } };
    };
    /** ar-married-filing-separately's returns, living together, with $2,000 of benefits on the person preparing's. */
    const separate = (p1: Answers = {}, p2: Answers = {}) => withBenefits(golden("ar-married-filing-separately", { p1: { ...care, ...p1 }, p2 }), "2000");
    // Both returns here: the spouse's own active-duty pay, $30,000 of their $50,000 of wages.
    const dutySpouse = separate({}, { arActiveDutyPay: "30000" });
    expect([lineOf(dutySpouse, "AR.baseStatus"), lineOf(dutySpouse, "US.careUnmarried"), lineOf(dutySpouse, "F2441.15"), lineOf(dutySpouse, "F2441.26")]).toEqual(["5", "0", "2000", "0"]);
    expect(lineOf(dutySpouse, "AR.ownActiveDuty", "p2")).toBe("30000");
    expect(unhandled(dutySpouse).join("\n")).toContain(refusal);
    expect(blockers(dutySpouse).p1!.join("\n")).toContain(refusal);
    expect(lineOf(dutySpouse, "AR1000F.38")).toBeNull();
    // The spouse's own return has no benefits, so it isn't refused; neither return asks about the spouse.
    expect(unhandled(dutySpouse, "p2").join("\n")).not.toContain(refusal);
    expect(asked(dutySpouse)).not.toContain("arSpouseActiveDuty");
    expect(asked(dutySpouse, "p2")).not.toContain("arSpouseActiveDuty");
    // Without it, as before.
    expect(unhandled(separate())).toEqual([]);
    expect(lineOf(separate(), "AR1000F.38")).toBe("4945");
    // The other way round: the benefits on the spouse's return, the active-duty pay the person preparing's.
    const reversed = withBenefits(golden("ar-married-filing-separately", { p1: { arActiveDutyPay: "30000" }, p2: care }), "2000", "p2");
    expect([lineOf(reversed, "F2441.15", "p2"), lineOf(reversed, "F2441.26", "p2"), lineOf(reversed, "AR.ownActiveDuty")]).toEqual(["2000", "0", "30000"]);
    expect(unhandled(reversed, "p2").join("\n")).toContain(refusal);
    expect(unhandled(reversed).join("\n")).not.toContain(refusal);
    expect(asked(reversed, "p2")).not.toContain("arSpouseActiveDuty");
    // The spouse's Arkansas return not here, their return not in the year or none filed in Arkansas: whether they had
    // active-duty pay is asked. Yes refuses; No works the return out as before.
    const elsewhere = { spouseNonresidentAlien: false, qualifiedOvertime: "0", careSpouseEarned: "30000", separateSpouseBoxes: false, arSpouseItemizes: false };
    const alone = (answers: Answers = {}) => {
      const input = separate({ ...elsewhere, ...answers });
      return { ...input, people: input.people.filter((person) => person.id === "p1"), answers: { p1: input.answers.p1! }, slips: input.slips.filter((slip) => slip.person === "p1") };
    };
    const inFlorida = (answers: Answers = {}) => {
      const input = separate({ arSpouseItemizes: false, ...answers });
      input.people = input.people.map((person) => (person.id === "p2" ? { ...person, province: "FL" } : person));
      input.slips = input.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "FL", "16": "0", "17": "0" } } : slip));
      return input;
    };
    for (const spouseElsewhere of [alone, inFlorida]) {
      expect(asked(spouseElsewhere())).toContain("arSpouseActiveDuty");
      expect(lineOf(spouseElsewhere(), "AR1000F.38")).toBeNull();
      expect(unhandled(spouseElsewhere({ arSpouseActiveDuty: true })).join("\n")).toContain(refusal);
      expect(blockers(spouseElsewhere({ arSpouseActiveDuty: true })).p1!.join("\n")).toContain(refusal);
      expect(lineOf(spouseElsewhere({ arSpouseActiveDuty: true }), "AR1000F.38")).toBeNull();
      expect(unhandled(spouseElsewhere({ arSpouseActiveDuty: false }))).toEqual([]);
      expect(lineOf(spouseElsewhere({ arSpouseActiveDuty: false }), "AR1000F.38")).toBe("4945");
    }
    expect(lineOf(inFlorida(), "AR.return", "p2")).toBe("0");
    // Up to $2,500 it is asked; over it, or where R-AR10 refuses already (the person's own active-duty pay, or benefits
    // the federal return taxes), it isn't.
    expect(asked(withBenefits(alone(), "2500"))).toContain("arSpouseActiveDuty");
    const over = withBenefits(alone(), "2501");
    expect(unhandled(over).join("\n")).toContain(refusal);
    expect(asked(over)).not.toContain("arSpouseActiveDuty");
    const ownDuty = alone({ arActiveDutyPay: "10000" });
    expect(unhandled(ownDuty).join("\n")).toContain(refusal);
    expect(asked(ownDuty)).not.toContain("arSpouseActiveDuty");
    const taxed = alone();
    taxed.family = { ...taxed.family, dependants: taxed.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, careExpenses: "1500" } })) };
    expect(lineOf(taxed, "F2441.26")).toBe("500");
    expect(unhandled(taxed).join("\n")).toContain(refusal);
    expect(asked(taxed)).not.toContain("arSpouseActiveDuty");
    // Nor while those conditions can't be worked out: the spouse's earned income not given yet, or Form 2441 line 19
    // refused for a spouse who was a full-time student, where no answer to it could change the return.
    const earnedNotGiven = alone();
    earnedNotGiven.answers = { p1: Object.fromEntries(Object.entries(earnedNotGiven.answers.p1!).filter(([id]) => id !== "careSpouseEarned")) };
    expect(asked(earnedNotGiven)).toContain("careSpouseEarned");
    expect(asked(earnedNotGiven)).not.toContain("arSpouseActiveDuty");
    const student = alone({ careSpouseEarned: "500", careSpouseStudentOrDisabled: true });
    expect(unhandled(student).join("\n")).toContain("your spouse was a full-time student");
    expect(asked(student)).not.toContain("arSpouseActiveDuty");
    // Living apart and treated as unmarried (line 18 is then the person's own earned income), no benefits, or a joint
    // return: not asked, and as before.
    const apart = alone({ livedApartLastSixMonths: true, paidHalfOfHome: true });
    expect(lineOf(apart, "US.careUnmarried")).toBe("1");
    expect(asked(apart)).not.toContain("arSpouseActiveDuty");
    expect(unhandled(apart).join("\n")).not.toContain(refusal);
    expect(asked(withBenefits(alone(), "0"))).not.toContain("arSpouseActiveDuty");
    const joint = withBenefits(golden("ar-joint-separately-same-return", { p1: { ...care, spouseNeedsCare: false, careDisabledMonths: "0", careStudentMonths: "0" }, p2: { careDisabledMonths: "0", careStudentMonths: "0" } }), "2000");
    expect(lineOf(joint, "F2441.15")).toBe("2000");
    expect(asked(joint)).not.toContain("arSpouseActiveDuty");
    expect(asked(joint, "p2")).not.toContain("arSpouseActiveDuty");
    expect(unhandled(joint)).toEqual([]);
  });

  it("refuses what every state's return refuses, in Arkansas's words", () => {
    const partYear = golden("ar-single-wages", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Arkansas all of 2026: you file Form AR1000NR, which Taxi doesn't prepare"]);
    expect(lineOf(partYear, "AR1000F.30")).toBeNull();
    const otherState = golden("ar-single-wages");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "MO" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Form AR1000TC, line 2) on your Arkansas return");
    const twoStates = golden("ar-joint-separately-same-return");
    twoStates.people = twoStates.people.map((person) => (person.id === "p2" ? { ...person, province: "MO" } : person));
    expect(unhandled(twoStates).join("\n")).toContain("One of you lived in another state on December 31: with a joint federal return, your Arkansas return is then Form AR1000NR");
  });

  it("asks a question of its own only where it changes the return", () => {
    expect(asked(golden("ar-active-duty-pay"))).toContain("arActiveDutyPay");
    expect(asked(golden("ar-retirees-joint"))).not.toContain("arActiveDutyPay");
    // The deaf box, of each taxpayer on the return.
    expect(asked(golden("ar-joint-separately-same-return"))).toContain("arDeaf");
    expect(asked(golden("ar-joint-separately-same-return"), "p2")).toContain("arDeaf");
    expect(asked(golden("ar-joint-separately-same-return"), "p2")).toContain("arEstimatedPayments");
    expect(Number(lineOf(golden("ar-single-wages", { p1: { arDeaf: true } }), "AR1000F.7A"))).toBe(Number(lineOf(golden("ar-single-wages"), "AR1000F.7A")) + 29);
    // Whether someone claims the person only changes the student loan interest deduction, so it is asked only with one.
    expect(asked(golden("ar-single-wages", { p1: { canBeClaimed: true } }))).not.toContain("claimedAsDependent");
    expect(asked(golden("ar-student-loan-claimable"))).toContain("claimedAsDependent");
  });

  it("leaves a 1099-INT's early withdrawal penalty (box 2) not handled, as on every 2026 return: the federal return doesn't deduct it", () => {
    const penalty = withBoxes(golden("ar-single-wages"), "p1", "INT", { "2": "150" });
    const elsewhere = { ...penalty, people: penalty.people.map((person) => ({ ...person, province: "TX" })) };
    for (const input of [penalty, elsewhere]) expect(unhandled(input).join("\n")).toContain("box 2 isn't handled by this app");
  });

  it("says a U.S. possession's bonds aren't taxed", () => {
    const question = rules.questions.get("arExemptInterest")!;
    for (const place of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) {
      expect(question.ask, place).toContain(place);
      expect(question.help, place).toContain(place);
    }
  });

  it("names its forms by the Arkansas Department of Finance and Administration while they aren't out, and draws none", () => {
    const agency = (input: EngineInput, person = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), person).find((each) => each.agency === "Arkansas Department of Finance and Administration");
    expect(agency(golden("ar-single-wages"))!.forms).toEqual(["Form AR1000F, Arkansas Individual Income Tax Return, Full Year Resident"]);
    expect(agency(golden("ar-hsa-deduction"))!.forms).toContain("Form AR1000ADJ, Schedule of Adjustments");
    expect(agency(golden("ar-capital-gains-joint"))!.forms).toContain("Form AR1000D, Capital Gains and Losses");
    expect(agency(golden("ar-itemized-medical"))!.forms).toContain("Form AR3, Itemized Deduction Schedule");
    expect(agency(golden("ar-care-credit"))!.forms).toContain("Form AR2441, Child and Dependent Care Expenses");
    expect(agency(golden("ar-retirees-joint"))!.forms).toContain("Form AR1000TC, Schedule of Tax Credits and Business Incentive Credits");
    // Form AR4 at $1,500 of interest, not at $1,499.
    const interest = (amount: string) => withBoxes(golden("ar-married-filing-separately"), "p2", "INT", { "1": amount });
    expect(lineOf(interest("1500"), "AR1000F.10", "p2")).toBe("1500");
    expect(agency(interest("1500"), "p2")!.forms).toContain("Form AR4, Interest and Dividend Income Schedule");
    expect(agency(interest("1499"), "p2")!.forms).not.toContain("Form AR4, Interest and Dividend Income Schedule");
    // The spouse's column B has none of their own; no Arkansas form is drawn.
    expect(agency(golden("ar-joint-separately-same-return"), "p2")).toBeUndefined();
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("dfa.arkansas.gov")).map((form) => form.id)).toEqual([]);
  });

  it("says its notes where they apply: the debt set-off and the penalty", () => {
    expect(worksheetNotes(golden("ar-joint-separately-same-return"))).toContain("the other's part of a joint refund can be kept from it only if you both file Filing Status 5");
    expect(worksheetNotes(golden("ar-single-wages"))).not.toContain("Filing Status 5");
    // Net tax of $1,000 or more, with withholding under 90% of it: the penalty.
    const owing = withBoxes(golden("ar-over-100000"), "p1", "W2", { "17": "100" });
    expect(Number(lineOf(owing, "AR1000F.38"))).toBeGreaterThanOrEqual(1000);
    expect(worksheetNotes(owing)).toContain("may charge a penalty for underestimating your tax (Form AR2210)");
    expect(worksheetNotes(golden("ar-over-100000"))).not.toContain("Form AR2210");
  });

  it("says on separate returns (Filing Status 5) that a joint return, or one filed separately on the same return, can owe less", () => {
    const sentence = "Arkansas lets a married couple who file separate federal returns file jointly (Filing Status 2)";
    expect(lineOf(golden("ar-married-filing-separately"), "AR.status")).toBe("5");
    expect(worksheetNotes(golden("ar-married-filing-separately"))).toContain(sentence);
    expect(worksheetNotes(golden("ar-joint-separately-same-return"))).not.toContain(sentence);
    expect(worksheetNotes(golden("ar-single-wages"))).not.toContain(sentence);
  });

  // The filing requirement (SUG-11016 §1) is the `required` hook, not a gate: under it, Finish and the worksheet say so with
  // the shared sentences (print.ts notRequired), and the return is prepared all the same (Taxi Lead, card 346b9790).
  describe("says when Arkansas doesn't require the return, and prepares it all the same", () => {
    const required = (input: EngineInput) => lineOf(input, "AR.required");
    const notes = (input: EngineInput, where: "finish" | "worksheet" = "finish") => notesOf(rules, new Evaluation(rules, input), "p1", where);
    const wages = (input: EngineInput, amount: string, withheld = "0") =>
      withBoxes(input, "p1", "W2", { "1": amount, "3": amount, "5": amount, "16": amount, "17": withheld, "2": "0", "4": "0", "6": "0" });
    const refund =
      "Arkansas's filing requirement doesn't ask you to file Form AR1000F for 2026: Taxi prepared it all the same. File it to get back Arkansas tax withheld, or a refundable Arkansas credit, on it";

    it("under $15,083 of gross income for a single filer, and requires it at $15,083", () => {
      // $120 of interest besides the wages.
      expect(required(wages(golden("ar-single-wages"), "14962"))).toBe("0");
      expect(required(wages(golden("ar-single-wages"), "14963"))).toBe("1");
      expect(required(golden("ar-single-wages"))).toBe("1");
      // A head of household with two dependants: under $25,563.
      expect(required(wages(golden("ar-hoh-two-children"), "25562"))).toBe("0");
      expect(required(wages(golden("ar-hoh-two-children"), "25563"))).toBe("1");
    });

    it("counts a gain in full in gross income, and neither a loss, a loss carried over nor business expenses", () => {
      // $10,000 of wages, $120 of interest and a $6,000 long-term gain, which line 14 halves: $16,120 of gross income.
      const gain = wages(golden("ar-single-wages", { p1: { hasBrokerSales: true } }), "10000", "200");
      gain.slips = [...gain.slips, { id: "p1-b", person: "p1", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "D", "1D": "16000", "1E": "10000" } }];
      expect(lineOf(gain, "AR1000F.14")).toBe("3000");
      expect([lineOf(gain, "AR.grossIncome"), required(gain)]).toEqual(["16120", "1"]);
      // A capital loss lowers line 14, not gross income.
      const loss = wages(golden("ar-single-wages", { p1: { hasBrokerSales: true } }), "16000");
      loss.slips = [...loss.slips, { id: "p1-b", person: "p1", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "D", "1D": "7000", "1E": "10000" } }];
      expect(lineOf(loss, "AR1000F.14")).toBe("-3000");
      expect([lineOf(loss, "AR.grossIncome"), required(loss)]).toEqual(["16120", "1"]);
      // A loss carried over from an earlier year isn't this year's income: the gain counts before it (tax check SUG-13588, L3).
      const carryover = wages(golden("ar-single-wages", { p1: { hasBrokerSales: true, hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "6000" } }), "10000", "200");
      carryover.slips = [...carryover.slips, { id: "p1-b", person: "p1", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "D", "1D": "16000", "1E": "10000" } }];
      expect(lineOf(carryover, "AR1000F.14")).toBe("0");
      expect([lineOf(carryover, "AR.grossIncome"), required(carryover)]).toEqual(["16120", "1"]);
      // On a joint return, one spouse's loss doesn't hide the other's gain.
      const couple = golden("ar-capital-gains-joint", { p2: { hasBrokerSales: true } });
      const spouseLoss = { ...couple, slips: [...couple.slips, { id: "p2-b", person: "p2", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "D", "1D": "10000", "1E": "40000" } }] };
      expect([lineOf(couple, "AR.grossIncome"), lineOf(spouseLoss, "AR.grossIncome")]).toEqual(["208000", "208000"]);
      // Schedule C's gross income (line 7), before its expenses.
      const freelancer = golden("ar-freelancer-single");
      expect(Number(lineOf(freelancer, "AR.grossIncome"))).toBe(Number(lineOf(freelancer, "AR.l23")) - Number(lineOf(freelancer, "AR1000F.13")) + Number(lineOf(freelancer, "SC.7")));
    });

    it("with a refund: file it to get the withholding back, on Finish and the worksheet", () => {
      const low = wages(golden("ar-single-wages"), "9000", "200");
      expect(lineOf(low, "AR1000F.50")).toBe("200");
      expect(notes(low)).toContain(refund);
      expect(notes(low, "worksheet")).toContain(refund);
      // Said once, by the shared sentence alone.
      expect(worksheetNotes(low)).not.toContain("You may not have to file");
      expect(notes(golden("ar-single-wages")).join("\n")).not.toContain("filing requirement");
    });

    it("with tax due (10% of the federal tax on an early distribution): file it and pay", () => {
      // $3,000 of wages with nothing withheld and a $12,000 early IRA distribution: $15,000 of gross income, under $15,083,
      // and line 32 is more than the credits.
      const early = withBoxes(wages(golden("ar-early-distribution"), "3000"), "p1", "RIRA", { "1": "12000", "2A": "12000", "4": "0", "14": "0" });
      expect(required(early)).toBe("0");
      expect(lineOf(early, "AR1000F.32")).toBe("120");
      const owing = lineOf(early, "AR1000F.51")!;
      expect(Number(owing)).toBeGreaterThan(0);
      const due = notes(early).find((note) => note.startsWith("Arkansas's filing requirement"));
      expect(due).toContain("but your return shows");
      expect(due).toContain("of Arkansas tax due (line 51), which you owe all the same: file Form AR1000F and pay it by its due date");
      expect(notes(early)).not.toContain(refund);
    });
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(arkansas, stateJoint(arkansas, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("ar-single-wages"))[0]).toBe(arkansas.toDo.alone);
    expect(toDo(golden("ar-joint-separately-same-return"))[0]).toBe(arkansas.toDo.joint);
    for (const text of [arkansas.toDo.alone, arkansas.toDo.joint, arkansas.mail, arkansas.finish, arkansas.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(arkansas.toDo.alone).toContain("your dependants' Social Security numbers on line 7B");
    expect(arkansas.mail).toContain("April 15, 2027");
    expect(arkansas.mail).toContain("P.O. Box 1000, Little Rock, AR 72203-1000");
    expect(arkansas.mail).toContain("P.O. Box 2144, Little Rock, AR 72203-2144");
    expect(arkansas.mail).toContain('payable to "Department of Finance and Administration"');
    expect(arkansas.mail).toContain("until November 15 to file, but not to pay");
    expect(arkansas.disclosures).toContain("Individual Consumer Use Tax Report (Form CU-1)");
  });
});

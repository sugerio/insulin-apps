import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";

// The 2026 state returns of someone in a state all year with income from Canada (SUG-11455; figures SUG-11454 §4): each
// state's own lines for the income no 1099 or W-2 shows (Georgia's retirement income exclusion, Massachusetts's line 3,
// New Jersey's line 15 and Pennsylvania's line 1a, with what Pennsylvania asks for compensation without a W-2), and a
// refusal where the state may credit Canada's or a province's tax (Massachusetts, North Carolina, New York, and Arizona and
// South Carolina, from the tax check SUG-12164). The other lines are in the golden cases
// (ny-commuter-canadian-wages-province-tax-refused.json, pa-canadian-wages-work-in-canada.json, ca-canadian-interest.json,
// az-commuter-canadian-wages-canada-tax-refused.json, sc-commuter-canadian-wages-province-tax-refused.json). People and amounts
// are fictional.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input;
/** The gate's Yes and the card, with nothing in it but `amounts`. */
const card = (amounts: Record<string, string>) => ({
  hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
  canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
  canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
});
const withCard = (input: EngineInput, amounts: Record<string, string>, person = "p1"): EngineInput => ({ ...input, answers: { ...input.answers, [person]: { ...input.answers[person], ...card(amounts) } } });
const value = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null;
/** New York's notes on this return, as the worksheet says them after its toDo. */
const newYorkNotes = (input: EngineInput) => {
  const evaluation = new Evaluation(rules, input);
  return stateNotes(rules.states.find((state) => state.code === "NY")!, (id) => evaluation.line("p1", id).value);
};
const unhandled = (input: EngineInput) => new Evaluation(rules, input).result().people.find((person) => person.personId === "p1")!.unhandled;

const MA = "Canada's tax on income from Canada isn't all used by the federal foreign tax credit: Massachusetts may credit the rest (Form 1, line 30, with Schedule OJC and the code FC), which Taxi doesn't work out";
const NC = "Canada's tax on income from Canada may be credited on your North Carolina return (Form D-400TC, Part 1, income tax paid to another country), which Taxi doesn't work out";
const NY = "Canada taxed wages for work done in Canada, and the federal foreign tax credit doesn't use all of that tax: New York may allow a credit for the Canadian province's tax left over (Form IT-112-C), which Taxi doesn't work out";
const AZ = "Canada's tax on income from Canada may be credited on your Arizona return (Form 309, Credit for Taxes Paid to Another State or Country, with Form 301), which Taxi doesn't work out";
const SC = "Canada taxed wages for work done in Canada: South Carolina may credit the Canadian province's tax on them (Form SC1040TC, credit code 100), which Taxi doesn't work out";

describe("income from Canada on the 2026 state returns", () => {
  it("adds a Canadian employer's wages to Massachusetts's line 3, and refuses Canada's tax the federal credit leaves unused", () => {
    const single = golden("ma-single");
    const untaxed = withCard(single, { canadianWages: "6000" });
    expect([value(single, "MA1.3"), value(untaxed, "MA1.3")]).toEqual(["40000", "46000"]);
    expect(unhandled(untaxed)).toEqual([]);
    // Canada taxed them and the federal credit uses only part of it: Form 1, line 30 may credit the rest.
    const taxed = withCard(single, { canadianWages: "50000", canadianWagesTax: "6500" });
    expect(Number(value(taxed, "F1116.35"))).toBeLessThan(6500);
    expect(unhandled(taxed)).toEqual([MA]);
    // All of it used: nothing left to credit.
    const used = withCard(single, { canadianWages: "50000", canadianWagesTax: "100" });
    expect([value(used, "F1116.35"), unhandled(used)]).toEqual(["100", []]);
  });

  it("refuses any Canadian tax on a North Carolina return, which the federal credit doesn't reduce", () => {
    const single = golden("nc-single-wages-interest");
    expect(unhandled(withCard(single, { canadianInterest: "1000" }))).toEqual([]);
    expect(unhandled(withCard(single, { canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" }))).toEqual([NC]);
  });

  it("refuses any Canadian tax on an Arizona return, which the federal credit doesn't reduce, a joint spouse's too", () => {
    const single = golden("az-single-wages-interest");
    expect(unhandled(withCard(single, { canadianInterest: "1000" }))).toEqual([]);
    expect(unhandled(withCard(single, { canadianWages: "6000" }))).toEqual([]);
    // Canada's 15% on dividends is withheld at source: Arizona counts a withheld tax that qualifies under IRC 901 and 903.
    expect(unhandled(withCard(single, { canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" }))).toEqual([AZ]);
    expect(unhandled(withCard(single, { canadianWages: "50000", canadianWagesTax: "6500" }))).toEqual([AZ]);
    // On a joint return the filer's Form 140 reads the household's Canadian tax.
    const joint = golden("az-capital-gains-joint");
    expect(unhandled(joint)).toEqual([]);
    expect(unhandled(withCard(joint, { canadianWages: "50000", canadianWagesTax: "6500" }, "p2"))).toEqual([AZ]);
  });

  it("refuses Canada's tax on wages on a South Carolina return, whose provincial part it may credit, but not Canada's tax on dividends", () => {
    const single = golden("sc-single");
    expect(unhandled(withCard(single, { canadianWages: "6000" }))).toEqual([]);
    // Canada's 15% on dividends is Canada's federal tax, which South Carolina doesn't credit.
    expect(unhandled(withCard(single, { canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" }))).toEqual([]);
    expect(unhandled(withCard(single, { canadianWages: "50000", canadianWagesTax: "6500" }))).toEqual([SC]);
    const joint = golden("sc-joint-children");
    expect(unhandled(joint)).toEqual([]);
    expect(unhandled(withCard(joint, { canadianWages: "50000", canadianWagesTax: "6500" }, "p2"))).toEqual([SC]);
    // The other credits' help says so, as it says the state on each form is checked for the credit for taxes paid to another state.
    expect(rules.questions.get("scOtherCredits")!.help).toContain("If you enter Canada's tax on wages under Income from Canada, Taxi tells you South Carolina may credit the province's part, which it doesn't work out.");
  });

  it("refuses a New York commuter's provincial tax the federal credit leaves unused, and says Form IT-2 takes the wages without a W-2", () => {
    const commuter = golden("ny-commuter-canadian-wages-province-tax-refused");
    const IT2 = /Form IT-2 when you received foreign income without a federal Form W-2/;
    expect(unhandled(commuter)).toEqual([NY]);
    expect(newYorkNotes(commuter).some((note) => IT2.test(note))).toBe(true);
    // Untaxed by Canada (treaty Article XV(2)(a)): no credit to claim, and the note stays.
    const untaxed = withCard(commuter, { canadianWages: "6000" });
    expect(unhandled(untaxed)).toEqual([]);
    expect(newYorkNotes(untaxed).some((note) => IT2.test(note))).toBe(true);
    // No wages from Canada: no note.
    const interest = withCard(commuter, { canadianWages: "0", canadianInterest: "500" });
    expect(newYorkNotes(interest).some((note) => IT2.test(note))).toBe(false);
  });

  it("counts interest and dividends paid in Canada in Georgia's retirement income exclusion (lines 6 and 7)", () => {
    const retiree = golden("ga-age-63-side-business");
    const canadian = withCard(retiree, { canadianInterest: "1000", canadianDividends: "500", canadianQualifiedDividends: "0" });
    const lines = ["GARIE.6", "GARIE.7"];
    const before = lines.map((id) => Number(value(retiree, id)));
    expect(lines.map((id) => Number(value(canadian, id)))).toEqual([before[0]! + 1000, before[1]! + 500]);
  });

  it("asks a Pennsylvania resident for evidence of a Canadian employer's wages without a W-2", () => {
    const resident = golden("pa-canadian-wages-work-in-canada");
    const evidence = (input: EngineInput) => formsToAdd(rules, new Evaluation(rules, input), "p1").filter((each) => each.form.startsWith("Evidence of your wages from a Canadian employer"));
    expect(evidence(resident)).toHaveLength(1);
    // PA-40 Instructions (2025), p. 10, ask for "pay stubs and a statement": the T4 slips go with the pay stubs, never instead of them.
    expect(evidence(resident)[0]!.why).toContain("your pay stubs (your T4 slips may go with them), and a statement identifying the employer");
    expect(evidence(resident)[0]!.why).not.toMatch(/pay stubs or T4 slips/);
    expect(evidence(withCard(resident, { canadianWages: "0", canadianWagesTax: "0", canadianInterest: "800" }))).toEqual([]);
  });
});

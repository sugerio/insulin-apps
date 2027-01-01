import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { LISTED_AGENCIES } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { LISTED } from "../support/state-list.ts";
import { goldenCase } from "../support/golden.ts";

// West Virginia's 2026 resident return (rules/us/2026/states/wv/, SUG-12290, from SUG-11021's figures): what its golden
// cases don't show. The Tax Table holds by its rule at its rows and at $100,000; the filing requirement at its edges; a
// joint IT-140's columns add up to federal AGI; each of West Virginia's refusals (R-WV1 to R-WV4) stops the printing,
// once per return, the person's and on a joint return the spouse's; its questions are asked only where they change the
// return, the status answers that replaced R-WV5 and R-WV6 (SUG-12601) too; its forms are named by the West Virginia Tax
// Division while they aren't out, and never drawn on; and Finish and the worksheet end with the sentence that says Taxi
// lists its entries, to write on the Division's own forms.

const rules = rulesFor("us", 2026)!;
const westVirginia = rules.states.find((state) => state.code === "WV")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** wv-single-wages-interest with its wages set so that West Virginia taxable income (line 7) is `taxable`. */
function taxableOf(taxable: number): EngineInput {
  const input = golden("wv-single-wages-interest");
  // Federal AGI is the wages and $120 of interest; line 7 is it less the $2,000 exemption.
  // Under $8,000, $10,000 of Treasury interest more (subtracted on Schedule M line 29) keeps federal AGI over the low-income
  // exclusion's $10,000.
  const wages = String(taxable + 2000 - 120);
  input.slips = input.slips.map((slip) =>
    slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": wages, "3": wages, "5": wages, "16": wages } } : taxable < 8000 ? { ...slip, boxes: { ...slip.boxes, "3": "10000" } } : slip,
  );
  return input;
}

/** The input with the person's Forms 1099-INT replaced by a Form 1099-NEC, their business's only income, with no expenses. */
function selfEmployed(input: EngineInput, personId: string, amount: string): EngineInput {
  const none = Object.fromEntries(
    ["Car", "Office", "Supplies", "Meals", "Utilities", "Advertising", "ContractLabor", "Insurance", "Professional", "Rent", "Travel", "OtherExpenses"].map((each) => [`business${each}`, "0"]),
  );
  const answers = { ...input.answers[personId], hasSelfEmployment: true, businessIncome: "0", businessExtras: "none", notaryFees: false, ...none };
  return {
    ...input,
    answers: { ...input.answers, [personId]: answers },
    slips: [...input.slips.filter((slip) => !(slip.person === personId && slip.type === "INT")), { id: `${personId}-nec-0`, person: personId, type: "NEC", issuer: "Acme Studio", boxes: { "1A": amount } }],
  };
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

describe("West Virginia's 2026 return (Form IT-140)", () => {
  it("is prepared beside the federal return for a West Virginia resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("wv-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["West Virginia", "153", "0"],
    ]);
    expect(evaluation.line("p1", "WV.net").value?.toString()).toBe("153");
    // Living in Florida: no West Virginia return, and no West Virginia question asked.
    const florida = golden("wv-single-wages-interest");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    florida.slips = florida.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "FL", "17": "0" } } : slip));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("wv"))).toEqual([]);
  });

  it("puts a joint IT-140 on the return of the person preparing, the spouse's amounts in column B", () => {
    const evaluation = new Evaluation(rules, golden("wv-spouse-military-and-teacher-pensions"));
    expect(evaluation.line("p1", "WVM.32B").value?.toString()).toBe("12000");
    expect(evaluation.line("p1", "WVM.33B").value?.toString()).toBe("2000");
    expect(evaluation.line("p2", "WV.return").value?.toString()).toBe("0");
    for (const id of ["WV140.1", "WV140.8", "WVM.50", "WV140.28", "WV140.status"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("West Virginia");
  });

  // Figures §5.2: rows of $25 to $100, $100 to $25,000, $60 to $40,000 and $50 to $100,000, each taxed at its middle on
  // Rate Schedule I and rounded; $100,000 itself is on Rate Schedule I.
  it("takes the tax from the Tax Table's rows by its rule under $100,000, and from Rate Schedule I from $100,000", () => {
    const rows: [number, string, string][] = [
      [38120, "38110", "1047"], // $38,080 to $38,140: $632.50 + 3.16% of $13,110 = $1,046.78
      [46000, "46025", "1361"], // $46,000 to $46,050: $1,106.50 + 4.22% of $6,025 = $1,360.76
      [24000, "24050", "606"], // $24,000 to $24,100: $211 + 2.81% of $14,050 = $605.81
      [14260, "14250", "330"], // $14,200 to $14,300: $211 + 2.81% of $4,250 = $330.43
      [99999, "99975", "3781"], // $99,950 to $100,000, the last row: $1,950.50 + 4.58% of $39,975 = $3,781.36
      [25000, "25030", "633"], // $25,000 to $25,060, the first $60 row: $632.50 + 3.16% of $30 = $633.45
      [40000, "40025", "1108"], // $40,000 to $40,050, the first $50 row: $1,106.50 + 4.22% of $25 = $1,107.56
      [99, "87.5", "2"], // $75 to $100, a $25 row: 2.11% of $87.50 = $1.85
      [100, "150", "3"], // $100 to $200, the first $100 row: 2.11% of $150 = $3.17
    ];
    for (const [taxable, middle, tax] of rows) {
      const input = taxableOf(taxable);
      expect(lineOf(input, "WV140.7"), String(taxable)).toBe(String(taxable));
      expect(lineOf(input, "WV.tableRow"), String(taxable)).toBe(middle);
      expect(lineOf(input, "WV140.8"), String(taxable)).toBe(tax);
      expect(lineOf(input, "WV.taxMethod"), String(taxable)).toBe("1");
    }
    // Under $25 the table shows no tax.
    expect(lineOf(taxableOf(24), "WV140.8")).toBe("0");
    expect(lineOf(taxableOf(25), "WV140.8")).toBe("1");
    // $100,000: $1,950.50 + 4.58% of $40,000 = $3,782.50, so $3,783 on Rate Schedule I.
    expect(lineOf(taxableOf(100000), "WV140.8")).toBe("3783");
    expect(lineOf(taxableOf(100000), "WV.taxMethod")).toBe("2");
    // Married filing separately, always Rate Schedule II, half the brackets: $975.25 + 4.58% of $108,000 = $5,921.65.
    expect(lineOf(golden("wv-married-filing-separately"), "WV140.8")).toBe("5922");
    expect(lineOf(golden("wv-ftc-separate"), "WV.taxMethod", "p2")).toBe("2");
  });

  // Figures §1: the federal return required, or West Virginia AGI (line 4) more than the exemptions (line 6).
  it("requires the return when line 4 is more than line 6, or when the federal return is required", () => {
    const wagesOnly = (wages: string) => {
      const input = golden("wv-single-wages-interest", { p1: { hasInterest: false } });
      input.slips = input.slips
        .filter((slip) => slip.type === "W2")
        .map((slip) => ({ ...slip, boxes: { ...slip.boxes, "1": wages, "3": wages, "5": wages, "16": wages, "17": "10" } }));
      return input;
    };
    // $2,000 of wages: line 4 at line 6, and far under the federal $16,100: not required. A dollar more: required.
    expect(lineOf(wagesOnly("2000"), "WV140.4")).toBe("2000");
    expect(lineOf(wagesOnly("2000"), "WV140.6")).toBe("2000");
    expect(lineOf(wagesOnly("2000"), "WV.required")).toBe("0");
    expect(lineOf(wagesOnly("2001"), "WV.required")).toBe("1");
    // Treasury interest that West Virginia subtracts (line 29) leaves line 4 at 0: required only by the federal test,
    // at the single standard deduction ($16,100) and not a dollar under it.
    const treasury = (interest: string) => {
      const input = golden("wv-single-wages-interest", { p1: { hasWages: false } });
      input.slips = [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "3": interest } }];
      return input;
    };
    expect(lineOf(treasury("16100"), "WV140.4")).toBe("0");
    expect(lineOf(treasury("16100"), "WV.federalThreshold")).toBe("16100");
    expect(lineOf(treasury("16100"), "WV.required")).toBe("1");
    expect(lineOf(treasury("16099"), "WV.required")).toBe("0");
    // A senior whose income is under the exemptions and the federal threshold: Finish says the filing requirement
    // doesn't ask for it, and that it is prepared all the same.
    const senior = new Evaluation(rules, golden("wv-senior-low-income"));
    expect(senior.line("p1", "WV.required").value?.toString()).toBe("0");
    expect(notesOf(rules, senior, "p1", "finish")).toContain(
      "West Virginia's filing requirement doesn't ask you to file Form IT-140 for 2026: Taxi prepared it all the same. File it to get back West Virginia tax withheld, or a refundable West Virginia credit, on it",
    );
  });

  // Figures §3.2: each spouse's share of federal AGI for line 47 is their own income and the rest in proportion, column
  // A's rounded and column B's the rest of line 1; social security splits by each spouse's net benefits.
  it("splits a joint return's federal AGI and social security between the columns, adding up to line 1", () => {
    for (const name of ["wv-retirees-joint", "wv-senior-modification-joint", "wv-joint-seniors", "wv-spouse-military-and-teacher-pensions", "wv-joint-children"]) {
      const evaluation = new Evaluation(rules, golden(name));
      const value = (id: string) => Number(evaluation.line("p1", id).value!.toString());
      expect(value("WV.shareA") + value("WV.shareB"), name).toBe(value("WV140.1"));
      expect(value("WVM.34A") + value("WVM.34B"), name).toBe(Math.round(Number(evaluation.line("p1", "F1040.6b").value!.toString())));
    }
    // $24,000 and $12,000 of net benefits: two thirds and one third of line 6b's $26,400.
    expect(lineOf(golden("wv-retirees-joint"), "WVM.34A")).toBe("17600");
    expect(lineOf(golden("wv-retirees-joint"), "WVM.34B")).toBe("8800");
    // Both 65 or older, no social security: each column takes $8,000 of their own income, none of it on lines 29 to 34.
    const both = new Evaluation(rules, golden("wv-senior-modification-joint"));
    expect(both.line("p1", "WVM.47A").value?.toString()).toBe("8000");
    expect(both.line("p1", "WVM.47B").value?.toString()).toBe("8000");
    // A spouse under 65 has no line 47: born January 2, 1962 is 64 at the end of 2026, January 1, 1962 is 65.
    const younger = golden("wv-senior-modification-joint");
    younger.people = younger.people.map((person) => (person.role === "spouse" ? { ...person, birthDate: "1962-01-02" } : person));
    expect(lineOf(younger, "WVM.47cB")).toBe("0");
    expect(lineOf(younger, "WVM.47B")).toBe("0");
    younger.people = younger.people.map((person) => (person.role === "spouse" ? { ...person, birthDate: "1962-01-01" } : person));
    expect(lineOf(younger, "WVM.47B")).toBe("8000");
    // Joint income is divided by ownership ([BK] p. 27; SUG-11021 §3.2 step 1, revision 2). A capital loss on p1's own
    // Form 1099-B is p1's: p2's share stays their $3,000, and line 47B is $3,000 less line 29's $1,000.
    const broker = (person: string, gain: number) => ({ id: `${person}-b-0`, person, type: "B", issuer: "Big Broker", boxes: { CAT: "A", "1D": String(10000 + gain), "1E": "10000" } });
    const shares = (input: EngineInput) => ["WV140.1", "WV.shareA", "WV.shareB", "WVM.47A", "WVM.47B"].map((id) => lineOf(input, id));
    const loss = golden("wv-joint-seniors", { p1: { hasBrokerSales: true } });
    loss.slips = [...loss.slips, broker("p1", -3000)];
    expect(shares(loss)).toEqual(["42000", "39000", "3000", "8000", "2000"]);
    // p1's $10,000 gain is p1's alone, though p2 has no income of their own: line 47A takes $8,000 of it, 47B nothing.
    const gain = golden("wv-joint-seniors", { p1: { hasWages: false, hasBrokerSales: true }, p2: { hasInterest: false } });
    gain.slips = [broker("p1", 10000)];
    expect(shares(gain)).toEqual(["10000", "10000", "0", "8000", "0"]);
    // When the $3,000 limit cuts a net loss, the loss not allowed comes off the spouse whose own is a loss: p1's $2,000 gain
    // and p2's $10,000 loss, line 7a -$3,000, are +$2,000 and -$5,000, so p2's share is $3,000 less $5,000.
    const limited = golden("wv-joint-seniors", { p1: { hasBrokerSales: true }, p2: { hasBrokerSales: true } });
    limited.slips = [...limited.slips, broker("p1", 2000), broker("p2", -10000)];
    expect(["F1040.7a", "WV.capitalA", "WV.capitalB"].map((id) => lineOf(limited, id))).toEqual(["-3000", "2000", "-5000"]);
    expect(shares(limited)).toEqual(["42000", "44000", "-2000", "8000", "0"]);
    // Both with losses, $6,000 and $2,000: the $5,000 not allowed comes off them three to one.
    const losses = golden("wv-joint-seniors", { p1: { hasBrokerSales: true }, p2: { hasBrokerSales: true } });
    losses.slips = [...losses.slips, broker("p1", -6000), broker("p2", -2000)];
    expect(["F1040.7a", "WV.capitalA", "WV.capitalB"].map((id) => lineOf(losses, id))).toEqual(["-3000", "-2250", "-750"]);
    // p1's student loan interest comes off p1's share alone; p2's nonqualified-plan pension (Schedule 1 line 8t, from their
    // own W-2) is p2's; and taxable dependent care benefits (line 1e) follow each one's W-2 box 10, here p1's.
    const loan = golden("wv-joint-seniors", { p1: { hasStudentLoan: true, studentLoanInterest: "1000" } });
    expect([lineOf(loan, "S1.21"), ...shares(loan)]).toEqual(["1000", "44000", "41000", "3000", "8000", "2000"]);
    const plan = golden("wv-joint-seniors", { p2: { hasWages: true } });
    plan.slips = [...plan.slips, { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Old Co", boxes: { "1": "4000", "11": "4000", NQ: "4000", "15": "WV", "16": "4000" } }];
    expect([lineOf(plan, "S1.8t"), ...shares(plan)]).toEqual(["4000", "49000", "42000", "7000", "8000", "6000"]);
    const months = { careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false };
    const care = golden("wv-joint-seniors", { p1: months, p2: months });
    care.slips = care.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "2000" } } : slip));
    expect([lineOf(care, "F1040.1e"), ...shares(care)]).toEqual(["2000", "47000", "44000", "3000", "8000", "2000"]);
    // A spouse's own income counts their Schedule C less half their self-employment tax (step 1): $5,000 less $353.24, so
    // nothing is left over and p2's share is federal AGI's $46,647 less p1's $42,000.
    const business = selfEmployed(golden("wv-joint-seniors", { p2: { hasInterest: false } }), "p2", "5000");
    expect(["WV140.1", "WV.shareA", "WV.shareB", "WVM.47B"].map((id) => lineOf(business, id))).toEqual(["46647", "42000", "4647", "4647"]);
  });

  it("takes the spouse's own amounts on a joint return: the MV-1 credit, other states' bond interest, self-employment", () => {
    // p2's $450 of tax-exempt interest, $150 of it West Virginia's: line 52 adds the other $300; p2's MV-1 letter's $200
    // is line 21A's.
    const spouse = golden("wv-joint-seniors", { p2: { wvExemptStateInterest: "150", wvMotorVehicleCredit: "200" } });
    expect(asked(spouse, "p2")).toEqual(expect.arrayContaining(["wvExemptStateInterest", "wvMotorVehicleCredit"]));
    expect([lineOf(spouse, "WVM.52"), lineOf(spouse, "WV140.21A")]).toEqual(["300", "200"]);
    // Both under 65, p2's $6,000 of self-employment the only income: the low-income exclusion's earned income is p2's
    // Schedule C less half the self-employment tax, $5,576.11, so line 5 is $5,576 (§11-21-10).
    const young = selfEmployed(golden("wv-joint-seniors", { p1: { hasWages: false }, p2: { hasInterest: false } }), "p2", "6000");
    young.people = young.people.map((person) => ({ ...person, birthDate: person.role === "self" ? "1980-04-04" : "1982-09-09" }));
    young.slips = young.slips.filter((slip) => slip.type === "NEC");
    expect([lineOf(young, "WV140.1"), lineOf(young, "WV140.4"), lineOf(young, "WV140.5")]).toEqual(["5576", "5576", "5576"]);
  });

  it("takes a public pension's subtraction up to $2,000 a person, and never more than the person's taxable pensions", () => {
    const pensions = golden("wv-public-pension-senior");
    expect(lineOf(pensions, "WVM.33A")).toBe("2000");
    // Military retirement entered over the pensions on Forms 1099-R is cut to them; a public pension then has no room.
    const over = golden("wv-spouse-military-and-teacher-pensions", { p2: { wvMilitaryRetirement: "25000" } });
    expect(lineOf(over, "WVM.32B")).toBe("20000");
    expect(lineOf(over, "WVM.33B")).toBe("0");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and interest only: no tax-exempt interest and no Form 1099-R.
    const single = asked(golden("wv-single-wages-interest"));
    expect(single).toEqual(
      expect.arrayContaining(["wvUsObligationIncome", "wvEstimatedPayments", "wvUseTax", "wvMotorVehicleCredit", "wvOtherSubtractions", "wvOtherAdditions", "wvOtherCredits", "wvPropertyTaxCredits"]),
    );
    for (const id of ["wvExemptStateInterest", "wvMilitaryRetirement", "wvPublicRetirement"]) expect(single, id).not.toContain(id);
    // Tax-exempt interest asks which part is West Virginia's or a territory's; a taxable pension asks the retirement pay.
    expect(asked(golden("wv-senior-blind"))).toContain("wvExemptStateInterest");
    expect(asked(golden("wv-retirees-joint"))).toEqual(expect.arrayContaining(["wvMilitaryRetirement", "wvPublicRetirement"]));
    // Military retirement pay that is all of the taxable pensions leaves no pension for line 33: the public pension isn't
    // asked, until the military pay entered is less.
    expect(asked(golden("wv-military-retirement"))).toContain("wvMilitaryRetirement");
    expect(asked(golden("wv-military-retirement"))).not.toContain("wvPublicRetirement");
    expect(asked(golden("wv-military-retirement", { p1: { wvMilitaryRetirement: "29999" } }))).toContain("wvPublicRetirement");
    // The spouse's Form 1099-R is an IRA's: no retirement pay question; the use tax is asked of the person preparing only.
    expect(asked(golden("wv-retirees-joint"), "p2")).not.toContain("wvMilitaryRetirement");
    expect(asked(golden("wv-retirees-joint"), "p2")).not.toContain("wvUseTax");
    expect(asked(golden("wv-retirees-joint"), "p2")).toContain("wvEstimatedPayments");
    // The status answers (below): someone under 65 with income is asked whether they are disabled, a couple of 65 or
    // older isn't, and no one but a surviving spouse is asked the year of a death.
    expect(single).toContain("wvDisabled");
    for (const who of ["p1", "p2"]) expect(asked(golden("wv-retirees-joint"), who), who).not.toContain("wvDisabled");
    for (const id of ["wvSurvivingSpouse", "wvSpouseWasSenior"]) expect(single, id).not.toContain(id);
  });

  it("says U.S. territory bonds aren't added, as the territory-bond ruling has every state's help say (SUG-10842)", () => {
    const help = rules.questions.get("wvExemptStateInterest")!.help!;
    expect(help).toContain("of U.S. territories (Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa, the Northern Mariana Islands)");
    expect(help).toContain("U.S. territory bonds aren't added");
    // $300 of tax-exempt interest, $100 of it West Virginia's: $200 added on line 52.
    expect(lineOf(golden("wv-senior-blind"), "WVM.52")).toBe("200");
  });

  // Figures §8, R-WV1 to R-WV4: each stops the printing, once, the person's own Yes and, filing jointly, the spouse's.
  const refusals: [string, string, string][] = [
    ["R-WV1", "wvOtherSubtractions", "West Virginia subtractions Taxi doesn't work out (Schedule M)"],
    ["R-WV2", "wvOtherAdditions", "West Virginia additions Taxi doesn't work out (Schedule M)"],
    ["R-WV3", "wvOtherCredits", "West Virginia's other credits (the Tax Credit Recap Schedule's lines 3 to 17 and 19 to 26"],
    ["R-WV4", "wvPropertyTaxCredits", "West Virginia's credits for property tax (the Senior Citizen Tax Credit, Schedule SCTC-A"],
  ];
  for (const [id, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const before = golden("wv-joint-children");
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const yes = (people: string[]) => ({ ...before, answers: Object.fromEntries(Object.entries(before.answers).map(([person, given]) => [person, people.includes(person) ? { ...given, [question]: true } : given])) });
        const input = yes([who]);
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        // Both spouses' Yes: still said once.
        expect(unhandled(yes(["p1", "p2"])).filter((reason) => reason.includes(words))).toHaveLength(1);
        // The return isn't worked out from its tax on (line 8), nor its balance.
        for (const line of ["WV140.8", "WV140.10", "WV140.24", "WV140.28"]) expect(lineOf(input, line), line).toBeNull();
        // Federal AGI is still there (the golden refusals list WV140.1 alone).
        expect(lineOf(input, "WV140.1")).toBe("120000");
      });
    }
  }

  // Schedule M line 47 under 65 (SUG-12601; Chengjun Yuan's card 89fa6a0a on SUG-12240), in place of R-WV5: wvDisabled,
  // asked of someone under 65 at the end of 2026 only where line 47 would be over 0 for them, their income (at most
  // $8,000) over their lines 29 to 34.
  it("asks whether someone under 65 was certified permanently and totally disabled only where line 47 would be over 0", () => {
    const born = (input: EngineInput, birthDate: string) => ({ ...input, people: input.people.map((person) => ({ ...person, birthDate })) });
    // Born January 2, 1962: 64 at the end of 2026, asked. Born January 1, 1962: 65, line 47 by age, not asked.
    expect(asked(born(golden("wv-single-wages-interest"), "1962-01-02"))).toContain("wvDisabled");
    expect(asked(born(golden("wv-single-wages-interest"), "1962-01-01"))).not.toContain("wvDisabled");
    expect(lineOf(born(golden("wv-single-wages-interest"), "1962-01-01"), "WVM.47cA")).toBe("8000");
    // Income that lines 29 to 34 take all of ($5,000 of U.S. savings bond interest, line 29): line 47 can't be over 0,
    // so it isn't asked; a dollar of other interest more, and it is.
    const bonds = (taxable: string) => {
      const input = golden("wv-single-wages-interest", { p1: { hasWages: false } });
      input.slips = [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "First Bank", boxes: { "1": taxable, "3": "5000" } }];
      return input;
    };
    expect(lineOf(bonds("0"), "WVM.29A")).toBe("5000");
    expect(asked(bonds("0"))).not.toContain("wvDisabled");
    expect(asked(bonds("1"))).toContain("wvDisabled");
    expect(lineOf(golden("wv-single-wages-interest", { p1: { wvDisabled: true } }), "WVM.47A")).toBe("8000");
    expect(lineOf(golden("wv-single-wages-interest"), "WVM.47A")).toBe("0");
    // On a joint return each spouse is asked for their own column: the spouse's Yes is column B's line 47.
    const joint = golden("wv-joint-children");
    expect(asked(joint, "p2")).toContain("wvDisabled");
    const spouse = golden("wv-joint-children", { p2: { wvDisabled: true } });
    expect(Number(lineOf(spouse, "WV.shareB"))).toBeGreaterThan(8000);
    expect([lineOf(spouse, "WV.disabledB"), lineOf(spouse, "WVM.47cB"), lineOf(spouse, "WVM.47B"), lineOf(spouse, "WVM.47A")]).toEqual(["1", "8000", "8000", "0"]);
    expect(Number(lineOf(spouse, "WV140.3"))).toBe(Number(lineOf(joint, "WV140.3")) + 8000);
  });

  it("prepares, without refusing it, a return where someone under 65 has social security benefits or a disability pension", () => {
    const withBenefits = (answers: Answers = {}) => {
      const input = golden("wv-single-wages-interest", { p1: { hasSocialSecurity: true, ...answers } });
      input.people = input.people.map((person) => ({ ...person, birthDate: "1962-01-02" }));
      input.slips = [...input.slips, { id: "p1-ssa-0", person: "p1", type: "SSA", issuer: "SSA", boxes: { "5": "9000" } }];
      return input;
    };
    // R-WV5 refused it: now it is worked out, with line 47 at 0 on a No and the person's income less line 34 on a Yes.
    expect(unhandled(withBenefits())).toEqual([]);
    expect(blockers(withBenefits()).p1).toEqual([]);
    expect(lineOf(withBenefits(), "WV140.8")).not.toBeNull();
    expect(lineOf(withBenefits(), "WVM.47A")).toBe("0");
    const yes = withBenefits({ wvDisabled: true });
    expect(Number(lineOf(yes, "WVM.47A"))).toBe(8000 - Number(lineOf(yes, "WVM.34A")));
    // A disability pension (code 3) under 65, on Form 1099-R.
    const disability = golden("wv-single-wages-interest", { p1: { hasPension: true, pensionBeforeMinimumAge: false } });
    disability.slips = [...disability.slips, { id: "p1-r-0", person: "p1", type: "R", issuer: "Plan", boxes: { "1": "6000", "2A": "6000", "7A": "3" } }];
    expect(unhandled(disability)).toEqual([]);
    expect(asked(disability)).toContain("wvDisabled");
    // On a joint return, a spouse under 65 with benefits.
    const joint = golden("wv-retirees-joint");
    joint.people = joint.people.map((person) => (person.role === "spouse" ? { ...person, birthDate: "1970-05-05" } : person));
    expect(unhandled(joint)).toEqual([]);
    // Finish no longer says Taxi doesn't take the subtraction.
    expect(westVirginia.disclosures).not.toContain("permanently and totally disabled");
    expect(rules.lines.has("WVSCOPE.disabled")).toBe(false);
  });

  // Schedule M line 48 (SUG-12601; Chengjun Yuan's card 89fa6a0a on SUG-12240), in place of R-WV6: for an unmarried filer
  // whom the federal answers show widowed in 2024 or 2025, the year of the death (wvSurvivingSpouse), only where line 48
  // would be over 0, and for a death last year whether the spouse was 65 or older or disabled (wvSpouseWasSenior).
  it("asks a surviving spouse the year of the death only where line 48 would be over 0, and the spouse's age only for last year", () => {
    const survivor = (answers: Answers = {}) => golden("wv-surviving-spouse-deduction", { p1: answers });
    expect(asked(survivor())).toEqual(expect.arrayContaining(["wvSurvivingSpouse", "wvSpouseWasSenior"]));
    expect([lineOf(survivor(), "WVM.48A"), lineOf(survivor(), "WV140.exD")]).toEqual(["8000", "1"]);
    expect(rules.questions.get("wvSurvivingSpouse")!.optionLabels).toEqual({ lastYear: "2025", yearBefore: "2024" });
    // 2024: box (d)'s exemption, no line 48, and the spouse's age isn't asked.
    const earlier = survivor({ wvSurvivingSpouse: "yearBefore" });
    expect(asked(earlier)).toContain("wvSurvivingSpouse");
    expect(asked(earlier)).not.toContain("wvSpouseWasSenior");
    expect([lineOf(earlier, "WVM.48A"), lineOf(earlier, "WV140.exD"), lineOf(earlier, "WV140.4")]).toEqual(["0", "1", "40120"]);
    // 2025, a spouse under 65 and not disabled: no line 48 (and wv-qss).
    expect(lineOf(survivor({ wvSpouseWasSenior: false }), "WVM.48A")).toBe("0");
    // Unanswered, the year is missing, never taken as either: line 48 and the return from it aren't worked out.
    const input = survivor();
    const { wvSurvivingSpouse: _year, wvSpouseWasSenior: _senior, ...rest } = input.answers.p1!;
    input.answers = { p1: rest };
    const unanswered = new Evaluation(rules, input);
    expect(unanswered.result().people[0]!.missing.map((each) => each.question)).toContain("wvSurvivingSpouse");
    expect(unanswered.line("p1", "WVM.48A").status).toBe("missing");
    expect(unanswered.result().people[0]!.questions).not.toContain("wvSpouseWasSenior");
    // Married again and filing jointly: no box (d) or line 48, and neither is asked of either spouse.
    for (const who of ["p1", "p2"]) expect(asked(golden("wv-joint-children"), who), who).not.toContain("wvSurvivingSpouse");
    // A spouse who died earlier (the federal answer No): no box (d), and neither is asked.
    const longAgo = survivor({ spouseDiedIn2023Or2024: false });
    expect(asked(longAgo)).not.toContain("wvSurvivingSpouse");
    expect([lineOf(longAgo, "WVM.48A"), lineOf(longAgo, "WV140.exD")]).toEqual(["0", "0"]);
    // A survivor of 65 or older: line 47 takes the $8,000 first (lines 47 and 48 together at most $8,000), so line 48
    // can't be over 0 and the year isn't asked; box (d) still.
    const senior = { ...survivor(), people: survivor().people.map((person) => ({ ...person, birthDate: "1956-04-04" })) };
    expect([lineOf(senior, "WVM.47A"), lineOf(senior, "WV.survivorCould"), lineOf(senior, "WV140.exD")]).toEqual(["8000", "0", "1"]);
    expect(asked(senior)).not.toContain("wvSurvivingSpouse");
    // A widow under 65 whose taxable social security covers the $8,000: line 48 at 0 whatever the year, not asked.
    const covered = survivor({ hasSocialSecurity: true, hasWages: false });
    covered.slips = [
      { id: "p1-ssa-0", person: "p1", type: "SSA", issuer: "SSA", boxes: { "5": "40000" } },
      { id: "p1-int-0", person: "p1", type: "INT", issuer: "First Bank", boxes: { "1": "30000" } },
    ];
    expect(Number(lineOf(covered, "WVM.34A"))).toBeGreaterThanOrEqual(8000);
    expect(lineOf(covered, "WV.survivorCould")).toBe("0");
    expect(asked(covered)).not.toContain("wvSurvivingSpouse");
    // R-WV6 refused these: now nothing is refused (and the golden cases wv-qss and wv-surviving-spouse-deduction).
    expect(unhandled(survivor())).toEqual([]);
    expect(blockers(golden("wv-qss")).p1).toEqual([]);
    expect(rules.lines.has("WVSCOPE.survivor")).toBe(false);
  });

  it("refuses what every state's return refuses, in West Virginia's words, with its reciprocity agreements", () => {
    const partYear = golden("wv-single-wages-interest", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual([
      "You didn't live in West Virginia all of 2026: you file Form IT-140 with Schedule A, the nonresident and part-year resident schedule, which Taxi doesn't prepare",
    ]);
    const otherState = golden("wv-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "OH" } } : slip));
    const words = unhandled(otherState).join("\n");
    expect(words).toContain("Taxi doesn't work out the credit for tax paid to another state (Schedule E) on your West Virginia return");
    expect(words).toContain("or what West Virginia's reciprocity agreements with other states change");
  });

  it("takes income from Canada through federal AGI, in the column of the spouse it is theirs, and refuses none of Canada's tax", () => {
    // The gate's Yes and the card under Income from Canada (SUG-11455), with nothing in it but the amounts given.
    const card = (input: EngineInput, amounts: Answers, personId = "p1"): EngineInput => ({
      ...input,
      answers: {
        ...input.answers,
        [personId]: {
          ...input.answers[personId],
          hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
          canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
          canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
        },
      },
    });
    const single = golden("wv-single-wages-interest");
    const interest = card(single, { canadianInterest: "1000" });
    expect(Number(lineOf(interest, "WV140.1"))).toBe(Number(lineOf(single, "WV140.1")) + 1000);
    expect(unhandled(interest)).toEqual([]);
    // Canada's 15% on $2,000 of dividends: West Virginia credits only tax paid to another state or the District of Columbia
    // (§11-21-20), so the return is prepared, with the dividends in line 1.
    const taxed = card(single, { canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" });
    expect(Number(lineOf(taxed, "WV140.1"))).toBe(Number(lineOf(single, "WV140.1")) + 2000);
    expect(unhandled(taxed)).toEqual([]);
    // On a joint return, the spouse's Canadian interest is in their share of federal AGI (column B), so in their line 47.
    const seniors = golden("wv-joint-seniors");
    const spouse = card(seniors, { canadianInterest: "4000" }, "p2");
    expect(Number(lineOf(spouse, "WV.shareB"))).toBe(Number(lineOf(seniors, "WV.shareB")) + 4000);
    expect(Number(lineOf(spouse, "WV.shareA"))).toBe(Number(lineOf(seniors, "WV.shareA")));
    expect([lineOf(seniors, "WVM.47B"), lineOf(spouse, "WVM.47B")]).toEqual(["2000", "6000"]);
    expect(unhandled(spouse)).toEqual([]);
  });

  it("names its forms by the West Virginia Tax Division while they aren't out, and never draws on them", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "West Virginia Tax Division");
    expect(agency(golden("wv-single-wages-interest"))).toEqual({ agency: "West Virginia Tax Division", forms: ["Form IT-140, West Virginia Personal Income Tax Return"] });
    expect(agency(golden("wv-motor-vehicle-credit"))!.forms).toEqual(["Form IT-140, West Virginia Personal Income Tax Return", "Schedule UT, Purchaser's Use Tax Schedule"]);
    expect(agency(golden("wv-eic-two-children"))!.forms).toEqual([
      "Form IT-140, West Virginia Personal Income Tax Return",
      "Tax Credit Recap Schedule",
      "Schedule FTC-1, Family Tax Credit",
    ]);
    expect(agency(golden("wv-retirees-joint"))!.forms).toContain("Schedule M, Modifications to Adjusted Gross Income");
    // The spouse of a joint return has none of their own; no West Virginia form is drawn, and the Division is listed.
    expect(agency(golden("wv-retirees-joint"), "p2")).toBeUndefined();
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("tax.wv.gov")).map((form) => form.id)).toEqual([]);
    expect(LISTED_AGENCIES.find((each) => each.state === "WV")).toEqual({ name: "West Virginia Tax Division", host: "tax.wv.gov", state: "WV", entry: "hand" });
  });

  it("ends Finish and the worksheet's mailing with the sentence that lists the entries, to write on the Division's own forms", () => {
    const sentence =
      "Until the West Virginia Tax Division says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: write them on the Tax Division's own forms from tax.wv.gov, in black ink and capital letters, then sign and mail those forms, not Taxi's list.";
    expect(LISTED.WV).toBe(sentence);
    expect(westVirginia.finish.endsWith(sentence)).toBe(true);
    expect(westVirginia.mail.endsWith(sentence)).toBe(true);
    expect(westVirginia.mail.split(sentence)).toHaveLength(2);
  });

  it("says its notes where they apply: box (d), line 47's birth year and disability, a separate return's spouse, Form 2441, the MV-1 letter", () => {
    const notes = (input: EngineInput, personId = "p1") => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line(personId, id).value;
      return stateToDo(westVirginia, stateJoint(westVirginia, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    expect(notes(golden("wv-single-wages-interest"))).toBe("");
    expect(notes(golden("wv-retirees-joint"))).toContain("On Schedule M, line 47(a), write the year of birth");
    expect(notes(golden("wv-retirees-joint"))).not.toContain("line 47(b)");
    // A disability under 65 (SUG-12601): the year it began on line 47(b), and Schedule H the first year; not line 47(a).
    expect(notes(golden("wv-disabled-under-65"))).toContain(
      "On Schedule M, line 47(b), write the year the disability began of each person under 65 whose income Taxi entered there. Send Schedule H, signed by the physician, or a copy of federal Schedule R, Part II, with the West Virginia return the first year, or when the disability status changed; otherwise keep a copy of the one sent before.",
    );
    expect(notes(golden("wv-disabled-under-65"))).not.toContain("line 47(a)");
    // A joint return of a spouse of 65 or older and a spouse under 65 who is disabled says both.
    const both = golden("wv-joint-children", { p2: { wvDisabled: true } });
    both.people = both.people.map((person) => (person.role === "self" ? { ...person, birthDate: "1956-04-04" } : person));
    expect([lineOf(both, "WVM.47cA"), lineOf(both, "WVM.47cB")]).toEqual(["8000", "8000"]);
    expect(notes(both)).toContain("line 47(a), write the year of birth");
    expect(notes(both)).toContain("line 47(b), write the year the disability began");
    expect(notes(golden("wv-surviving-spouse-deduction"))).toContain("beside box (d), also write your late spouse's Social Security number and the year they died");
    expect(notes(golden("wv-married-filing-separately"))).toContain("write your spouse's name and Social Security number");
    expect(notes(golden("wv-married-hoh"))).not.toContain("write your spouse's name");
    expect(notes(golden("wv-care-one-child"))).toContain("federal Form 2441");
    expect(notes(golden("wv-motor-vehicle-credit"))).toContain("MV-1 letter");
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(westVirginia, stateJoint(westVirginia, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("wv-single-wages-interest"))[0]).toBe(westVirginia.toDo.alone);
    expect(toDo(golden("wv-joint-children"))[0]).toBe(westVirginia.toDo.joint);
    for (const text of [westVirginia.toDo.alone, westVirginia.toDo.joint, westVirginia.mail, westVirginia.finish, westVirginia.disclosures]) {
      expect(text).not.toMatch(/[{}]/);
    }
    expect(westVirginia.toDo.joint).toContain("Then sign Form IT-140 (both of you)");
    expect(westVirginia.mail).toContain("April 15, 2027");
    expect(westVirginia.mail).toContain("PO BOX 1071, CHARLESTON WV 25324-1071");
    expect(westVirginia.mail).toContain("PO BOX 3694, CHARLESTON WV 25336-3694, with Form IT-140V");
    expect(westVirginia.mail).toContain("but not to pay");
    expect(westVirginia.mail).toContain("without staples");
  });
});

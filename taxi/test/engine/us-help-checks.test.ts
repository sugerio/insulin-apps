import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The US question help and checks that led to wrong amounts (incident SUG-8967, Fix A, SUG-8968; the items of
// SUG-8913's audit): foreign property taxes, pre-tax and long-term care premiums, tips not reported to an employer,
// the capital loss carryover's worksheet, qualified dividends over the ordinary ones, social security repaid over the
// benefits, who can be claimed, and joint estimated payments. They are 2025's rules, which 2026 extends: the tests are
// on 2026, and the help's words on both years. Each new question is asked only where its answer changes the return,
// and an answer to a question the return no longer asks changes nothing.

const YEAR = 2026;
const rules = rulesFor("us", YEAR)!;
const golden = (name: string) =>
  goldenInput(`us-${YEAR}/${name}`);
const withAnswers = (input: EngineInput, personId: string, answers: Record<string, string | boolean>): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
/** The input with one person's slip boxes of a type replaced. */
const withBoxes = (input: EngineInput, slipId: string, boxes: Record<string, string>): EngineInput => ({
  ...input,
  slips: input.slips.map((slip) => (slip.id === slipId ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip)),
});
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
/** Each of the rules' lines for one person (not those for each dependant), worked out or null. */
const lines = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  const own = [...rules.lines.values()].filter((line) => (line.each ?? "person") === "person").map((line) => line.id);
  return Object.fromEntries(own.map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null]));
};
const total = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).line(personId, "F1040.24").value?.toString() ?? null;
const refused = (input: EngineInput, personId = "p1") => person(input, personId).unhandled.join(" ");
const asked = (input: EngineInput, personId = "p1") => person(input, personId).questions;
const help = (id: string, year = YEAR) => rulesFor("us", year)!.questions.get(id)!.help ?? "";

describe("the US help that led to wrong amounts, for 2026 (and 2025)", () => {
  it("says property taxes are a U.S. state's, territory's or local government's, and foreign ones aren't deductible", () => {
    // IRC 164(b)(2): a state or local tax is one of a state, a possession of the United States or a political
    // subdivision of either, or the District of Columbia (SUG-9732, 3).
    const where = "a U.S. state, the District of Columbia, a U.S. territory such as Puerto Rico or Guam, or a local government in one of them";
    for (const year of [2025, YEAR]) {
      expect(rulesFor("us", year)!.questions.get("itemRealEstateTax")!.ask).toBe("Real estate taxes paid to a U.S. state, territory or local government");
      expect(rulesFor("us", year)!.questions.get("itemPersonalPropertyTax")!.ask).toBe("Personal property taxes paid to a U.S. state, territory or local government");
      expect(help("itemRealEstateTax", year)).toContain(`Property tax you paid in ${year} on your home or land, yourself or through your lender (box 10 of a Form 1098 often shows it), to ${where}. Not property tax`);
      expect(help("itemPersonalPropertyTax", year)).toContain(`charged by ${where}. Foreign personal property taxes aren't deductible (Schedule A, line 5c).`);
    }
    expect(help("itemRealEstateTax")).toMatch(/Not property tax paid to another country: foreign real estate taxes aren't deductible \(Schedule A, line 5b\)/);
    // California (Schedule CA (540), line 6, column C) and New York (IT-196, line 8) deduct foreign real estate taxes,
    // which their returns take from foreignRealEstateTax (SUG-9144): the help no longer says Taxi doesn't, and tells a New
    // Yorker not to take a STAR credit off here, as IT-196 line 6 takes it off (nyPropertyTaxCredits). The personal
    // property help says nothing of them.
    for (const year of [2025, YEAR]) {
      expect(help("itemRealEstateTax", year)).toMatch(/\(Schedule A, line 5b\)\. Enter the full tax you paid: in New York, don't subtract a STAR credit here\.$/);
      expect(help("itemRealEstateTax", year)).not.toMatch(/doesn't take them there yet/);
      expect(help("foreignRealEstateTax", year)).toMatch(/The federal return doesn't deduct it \(Schedule A, line 5b\), but New York does \(Form IT-196, line 8\) and so does California \(Schedule CA \(540\), Part II, line 6, column C\)\. Enter 0 if none\.$/);
      expect(help("itemPersonalPropertyTax", year)).not.toMatch(/California|New York/);
    }
  });

  it("leaves pre-tax premiums out of medical expenses, and limits long-term care premiums by age at the year's end", () => {
    expect(help("itemMedical")).toMatch(/Leave out premiums taken from your pay before tax \(through your employer's plan, a cafeteria plan\)/);
    expect(help("itemMedical")).toMatch(/long-term care insurance count only up to a limit set by the age, at the end of 2026, of the person they cover/);
    expect(help("itemMedical", 2025)).toMatch(/at the end of 2025/);
  });

  it("counts only tips in income, and asks whether some weren't reported", () => {
    // 2026 has its own help for qualifiedTips (from code TP, which is as much as it takes), which says it in its words.
    expect(help("qualifiedTips", 2025)).toMatch(/Only tips in your income count: those in box 7 of your W-2s.*and those you report on Form 4137/);
    expect(help("qualifiedTips")).toMatch(/box 12 of your W-2s, code TP: Taxi takes no more than that, so tips you\s+didn't report to your employer.*aren't taken here/);
    expect(help("unreportedTips")).toMatch(/income on Form 1040, line 1c, and if your cash and charge tips were \$20 or more in a month.*Form 4137/);
  });

  it("points the capital loss carryover to the year's worksheet, from last year's return, with both of its conditions", () => {
    expect(help("hasLossCarryover")).toMatch(/Work it out with the Capital Loss Carryover Worksheet in the 2026 Instructions for Schedule D, from your 2025 return/);
    expect(help("hasLossCarryover")).toMatch(/your 2025 Schedule D's lines 6 and 14 show the carryover into 2025, not out of it/);
    expect(help("hasLossCarryover")).toMatch(/your 2025 Form 1040, line 15, would be less than zero if it could be/);
    expect(help("hasLossCarryover")).toMatch(/deducted only on the return of the spouse who had the loss/);
    expect(help("hasLossCarryover", 2025)).toMatch(/2025 Instructions for Schedule D, from your 2024 return/);
    expect(help("shortLossCarryover")).toBe("Line 8 of the Capital Loss Carryover Worksheet, which goes on Schedule D, line 6. Enter it as a positive amount.");
    expect(help("longLossCarryover")).toBe("Line 13 of the Capital Loss Carryover Worksheet, which goes on Schedule D, line 14. Enter it as a positive amount.");
  });

  it("names the dividends in box 1b that aren't qualified", () => {
    expect(help("hasDividends")).toMatch(/Box 1b, qualified dividends, is part of box 1a/);
    expect(help("hasDividends")).toMatch(/less than 61 days of the 121 days that began 60 days before the ex-dividend date/);
    expect(help("hasDividends")).toMatch(/less than 91 of the 181 days that began 90 days\s+before\), not counting days your risk of loss was reduced\. Leave them out of box 1b/);
    // Nominee dividends come out of every box, not box 1b alone: the help doesn't say to leave them out of box 1b, and
    // SUG-8980 refuses them (investments.yaml nomineeAmounts; SUG-9732, 2).
    expect(help("hasDividends")).not.toMatch(/nominee[^.]*box 1b|box 1b[^.]*nominee/);
    expect(help("hasDividends")).toMatch(/Dividends you received as a nominee \(in your name, but someone else's\) and nondividend distributions \(box 3\) are asked about on their own/);
    expect(help("hasDividends")).toMatch(/The Instructions for Form 1040, line 3a, list the other exceptions/);
  });

  it("says the standard deduction may be smaller for someone who can be claimed, and how joint estimated payments go", () => {
    // The "not required to file" exception doesn't reach line 12a (SUG-9533's figures, 3 and 4.2; Chengjun Yuan,
    // 2026-12-25): the help gives no reason to answer No. It reaches the dependants, and Taxi asks (incident SUG-9532,
    // SUG-11293 §6.2).
    // Filing jointly, a couple can be claimed only while they file just to get tax back (SUG-8925's decision O2).
    expect(help("canBeClaimed")).toBe(
      "A parent or other person can claim you as a dependent on their 2026 return, even if they don't. Your standard deduction may then be smaller (Form 1040, line 12a), and you can't claim dependents of your own unless the person who can claim you needn't file and files no return, or one only to get back tax withheld or estimated tax paid: Taxi asks when it matters. Filing jointly, someone can claim you only if the two of you file only to get back tax withheld or estimated tax paid, claiming no credit such as the earned income credit or the child tax credit.",
    );
    expect(help("canBeClaimed", 2025)).toMatch(/on their 2025 return/);
    expect(help("estimatedPayments")).toMatch(/now file separately, divide it as the two of you agree; if you can't agree, in proportion to each one's tax/);
    expect(help("estimatedPayments")).toMatch(/If you divorced in 2026 and paid joint estimated tax with your former spouse, write your former spouse's social security number on line 26 yourself/);
    expect(help("estimatedPayments", 2025)).toMatch(/If you divorced in 2025/);
  });

  it("works out the foreign property tax case and the carryover from the worksheet to the cent (golden cases)", () => {
    expect(lines(golden("abroad-property-tax-left-out"))).toMatchObject({ "F1040.12e": "16100", "F1040.15": "13900", "F1040.16": "3336" });
    expect(lines(golden("loss-carryover-worksheet"))).toMatchObject({ "SD.6": "4000", "F1040.7a": "-3000", "F1040.16": "3463" });
  });
});

describe("tips not reported to an employer (unreportedTips)", () => {
  const server = () => golden("tips-server");

  it("is asked only of someone with tips or overtime", () => {
    expect(asked(server())).toContain("unreportedTips");
    expect(asked(withAnswers(server(), "p1", { hasTipsOrOvertime: false }))).not.toContain("unreportedTips");
    const unanswered = server();
    delete unanswered.answers.p1!.unreportedTips;
    expect(person(unanswered).missing.map((each) => each.question)).toContain("unreportedTips");
  });

  it("refuses a Yes, naming Form 4137 and line 1c, and changes nothing with No or once tips aren't asked", () => {
    expect(total(server())).toBe("1303");
    expect(refused(server())).toBe("");
    const yes = withAnswers(server(), "p1", { unreportedTips: "yes" });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toBe(
      "Tips you didn't report to your employer are income on Form 1040, line 1c, and cash and charge tips of $20 or more in a month not all reported owe social security and Medicare tax on Form 4137, which this app doesn't prepare yet",
    );
    const notAsked = withAnswers(server(), "p1", { hasTipsOrOvertime: false, unreportedTips: "yes" });
    expect(refused(notAsked)).toBe("");
    expect(lines(notAsked)).toEqual(lines(withAnswers(server(), "p1", { hasTipsOrOvertime: false })));
    // No leaves every line as it was before the question (tips-server.json's figures).
    expect(lines(server())).toMatchObject({ "S1A.13": "9000", "F1040.13b": "9000", "F1040.15": "12900", "F1040.16": "1303" });
  });

  it("names the spouse whose tips weren't reported, on a joint return", () => {
    const joint = golden("tips-overtime-joint-phase-out");
    expect(refused(joint)).toBe("");
    expect(refused(withAnswers(joint, "p2", { unreportedTips: "yes" }))).toMatch(/^Your spouse's tips not reported to their employer are income on Form 1040, line 1c/);
    expect(refused(withAnswers(joint, "p1", { unreportedTips: "yes" }))).toMatch(/^Tips you didn't report to your employer/);
  });
});

describe("qualified dividends more than the ordinary dividends (1099-DIV box 1b over 1a)", () => {
  const single = () => golden("dividends-qualified-single");

  it("refuses box 1b more than box 1a, and works out box 1b equal to it", () => {
    expect(refused(single())).toBe("");
    const over = withBoxes(single(), "p1-div-0", { "1B": "4000.01" });
    expect(total(over)).toBeNull();
    expect(refused(over)).toBe(
      "The qualified dividends on your Forms 1099-DIV (box 1b) are more than their ordinary dividends (box 1a), which include them: check them on Income",
    );
    expect(refused(withBoxes(single(), "p1-div-0", { "1A": "0" }))).toMatch(/^The qualified dividends on your Forms 1099-DIV/);
    const equal = withBoxes(single(), "p1-div-0", { "1B": "4000" });
    expect(refused(equal)).toBe("");
    expect(lines(equal)["F1040.3a"]).toBe("4000");
  });

  it("names the spouse whose 1099-DIV it is, on a joint return", () => {
    const joint = golden("capital-gains-broker-joint");
    expect(refused(joint)).toBe("");
    const spouseDiv = { ...joint, slips: [...joint.slips, { id: "p2-div-0", person: "p2", type: "DIV", issuer: "Index Fund", boxes: { "1A": "100", "1B": "200" } }] };
    expect(refused(withAnswers(spouseDiv, "p2", { hasDividends: true }))).toMatch(/^The qualified dividends on your spouse's Forms 1099-DIV \(box 1b\)/);
  });
});

describe("social security repaid, more than the benefits (SSA-1099 box 4 over box 3)", () => {
  const repaid = () => golden("ss-repaid-more-than-benefits");

  it("refuses box 4 more than box 3, and works out box 4 equal to it", () => {
    expect(total(repaid())).toBeNull();
    expect(refused(repaid())).toMatch(/^The benefits you repaid in 2026 \(box 4 of your Forms SSA-1099\) are more than the benefits paid to you \(box 3\), so your net benefits are less than zero: none of your benefits are taxable \(filing jointly, they lower your spouse's\)/);
    const equal = withBoxes(repaid(), "p1-ssa-0", { 3: "3000", 4: "3000", 5: "0" });
    expect(refused(equal)).toBe("");
    expect(lines(equal)).toMatchObject({ "F1040.6a": "0", "F1040.6b": "0" });
  });

  it("names the spouse who repaid more, on a joint return, and leaves a joint return without it unchanged", () => {
    const joint = golden("retirees-joint");
    expect(refused(joint)).toBe("");
    const spouseSlip = joint.slips.find((slip) => slip.person === "p2" && slip.type === "SSA")!;
    // Boxes 3 and 4 entered as a slip shows them, box 4 less than box 3, change nothing from box 5 alone.
    const consistent = withBoxes(joint, spouseSlip.id, { 3: "12500", 4: "500" });
    expect(refused(consistent)).toBe("");
    expect(lines(consistent)).toEqual(lines(joint));
    // The golden case enters box 5 alone, as most people do: boxes 3 and 4 left blank check nothing.
    const over = withBoxes(joint, spouseSlip.id, { 3: "12000", 4: "12000.01" });
    expect(refused(over)).toMatch(/^The benefits your spouse repaid in 2026 \(box 4 of their Forms SSA-1099\) are more than the benefits paid to them/);
  });

  it("refuses box 4 with box 3 left blank, as the repayments are then more than the benefits entered", () => {
    expect(refused(withBoxes(golden("retirees-joint"), "p1-ssa-0", { 4: "100" }))).toMatch(/^The benefits you repaid in 2026/);
  });
});

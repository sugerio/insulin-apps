import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What the US return of someone living abroad can't do, named (SUG-8971, from the audit's gaps, SUG-8913): Form 1116's
// loss accounts from earlier years and a net loss from U.S. sources (foreign-G7), refused; Form 1116's statements
// (foreign-G4) and the statement revoking the foreign earned income exclusion (foreign-G12), named on Finish; and the
// help on Canada's tax on U.S. income, a foreign corporation's dividends on a 1099-DIV (foreign-G8, foreign-G6) and Form
// 2555's tests (foreign-G11). The golden cases (us-2026: abroad-ftc-loss-account-refused.json,
// joint-spouse-ftc-loss-account-refused.json, abroad-ftc-us-loss-refused.json, abroad-ftc-gifts-12f-*.json) give each
// refusal's words and the lines.
// This checks the owner's conditions on each new question (SUG-4212): it is asked only where its answer changes the
// return, and an answer to it where it isn't asked changes no line, message, form to add or note. They are 2025's rules,
// which 2026 extends: the tests are on 2026, with 2025 sharing them.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const person = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).questions;
const unhandled = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).unhandled;
const value = (input: EngineInput, line: string, personId = "p1") => new Evaluation(rules2026, input).line(personId, line).value?.toString() ?? null;
const named = (input: EngineInput, personId = "p1", rules = rules2026) => formsToAdd(rules, new Evaluation(rules, input), personId);
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput) => {
  const evaluation = new Evaluation(rules2026, input);
  return evaluation.result().people.map(({ personId, lines, missing, estimates, unhandled }) => ({
    personId,
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules2026, evaluation, personId),
    finish: notesOf(rules2026, evaluation, personId, "finish"),
    worksheet: notesOf(rules2026, evaluation, personId, "worksheet"),
    mail: mailOf(rules2026, evaluation, personId),
  }));
};

const ACCOUNT = /^You have an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year: part of this year's income is treated as from the other source on Form 1116, line 16/;
const ACCOUNT_SPOUSE = /^Your spouse has an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year: /;
const US_LOSS = /^This return has a net loss from U.S. sources: Form 1116, line 16, allocates it among the categories of foreign income/;
const EXPENSES = "A statement of the deductions on Form 1116, lines 3a and 3b";
const CURRENCY = "A statement of how the Canadian amounts on Form 1116 were converted into US dollars";
const REVOKE = "A statement revoking your choice of the foreign earned income exclusion";
const REVOKE_SPOUSE = "A statement revoking your spouse's choice of the foreign earned income exclusion";
const forms = (input: EngineInput, personId = "p1", rules = rules2026) => named(input, personId, rules).map((each) => each.form);

// abroad-ftc-wages-interest-single.json: living in Canada, Canadian wages and interest credited on Form 1116, the
// exclusion not claimed. abroad-joint-credited-line7-under-line10.json: a couple filing jointly, the same for each.
// abroad-feie-hoh.json: the exclusion claimed, Form 1116 for the passive category. abroad-election-canadian-interest.json:
// Canadian interest without Canadian tax, so no Form 1116 and no wages.
const single = () => golden("abroad-ftc-wages-interest-single");
const joint = () => golden("abroad-joint-credited-line7-under-line10");
const noForm1116 = () => withAnswers(single(), { canadianWagesTax: "0", canadianInvestmentTax: "0" });

describe("Form 1116's loss accounts from an earlier year (foreign-G7, items 4 to 6)", () => {
  it("asks each adult of a return with Form 1116 on Credits, and no one else", () => {
    const question = rules2026.questions.get("foreignLossAccount")!;
    expect([question.module, question.parent, question.default, question.type]).toEqual(["credits", undefined, false, "boolean"]);
    expect(asked(single())).toContain("foreignLossAccount");
    expect(asked(golden("abroad-feie-hoh"))).toContain("foreignLossAccount");
    expect([asked(joint(), "p1"), asked(joint(), "p2")].map((questions) => questions.includes("foreignLossAccount"))).toEqual([true, true]);
    // No Form 1116: Canadian income without Canadian tax, or living in the United States.
    expect(value(noForm1116(), "US.form1116")).toBe("0");
    expect(asked(noForm1116())).not.toContain("foreignLossAccount");
    expect(asked(golden("abroad-election-canadian-interest"))).not.toContain("foreignLossAccount");
    const home = golden("capital-gains-broker-joint");
    expect([asked(home, "p1"), asked(home, "p2")].flat()).not.toContain("foreignLossAccount");
    // 2025 shares the question and its refusal.
    expect(asked({ ...single(), year: 2025 }, "p1", rules2025)).toContain("foreignLossAccount");
    expect(unhandled(withAnswers({ ...single(), year: 2025 }, { foreignLossAccount: true }), "p1", rules2025)).toEqual([expect.stringMatching(ACCOUNT)]);
  });

  it("refuses a Yes in the person's own words or the spouse's, and a No leaves the lines as they were", () => {
    expect(unhandled(golden("abroad-ftc-loss-account-refused"))).toEqual([expect.stringMatching(ACCOUNT)]);
    expect(unhandled(golden("joint-spouse-ftc-loss-account-refused"))).toEqual([expect.stringMatching(ACCOUNT_SPOUSE)]);
    // abroad-ftc-wages-interest-single.json answers No and still matches its lines (golden.test.ts).
    expect([unhandled(single()), value(single(), "F1116.35"), value(single(), "F1040.24")]).toEqual([[], "5023", "0"]);
  });

  it("changes nothing with a Yes where the return has no Form 1116", () => {
    for (const [what, input] of [["no Canadian tax", noForm1116()], ["the election without Form 1116", golden("abroad-election-canadian-interest")]] as const) {
      const without = withAnswers(input, { foreignLossAccount: false });
      expect(shown(withAnswers(without, { foreignLossAccount: true })), what).toEqual(shown(without));
    }
  });
});

describe("a net loss from U.S. sources on Form 1116 (foreign-G7, item 3)", () => {
  it("refuses a return whose U.S. income after its deductions is a loss", () => {
    const loss = golden("abroad-ftc-us-loss-refused");
    expect([value(loss, "F1116G.7"), value(loss, "F1116.18"), value(loss, "F1116.usLoss"), unhandled(loss)]).toEqual(["3900", "900", "3000", [expect.stringMatching(US_LOSS)]]);
  });

  it("keeps a U.S. loss the U.S. income takes, and every return whose income is all foreign", () => {
    // The same carryover beside $10,000 of U.S. interest: line 3f 0.6667, the general category 20,000 less 10,733.87,
    // 9,266.13; taxable income 27,000 less 16,100, 10,900; the U.S. income after its deductions 1,633.87.
    const loss = golden("abroad-ftc-us-loss-refused");
    const absorbed = withAnswers({ ...loss, slips: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { 1: "10000" } }] }, {
      hasInterest: true,
      nomineeAmounts: false,
      hasOtherInterest: false,
    });
    expect([value(absorbed, "F1116G.7"), value(absorbed, "F1116.18"), value(absorbed, "F1116.usLoss"), unhandled(absorbed)]).toEqual(["9266.13", "10900", "0", []]);
    // All income foreign, without a loss: line 18 is the categories' income (abroad-ftc-wages-interest-single.json), or
    // more where Form 2555 excludes wages whose share of the deductions stays (abroad-feie-hoh.json, the general loss).
    expect([value(single(), "F1116P.7"), value(single(), "F1116G.7"), value(single(), "F1116.18"), value(single(), "F1116.usLoss")]).toEqual(["1415.37", "42484.63", "43900", "0"]);
    expect(value(golden("abroad-feie-hoh"), "F1116.usLoss")).toBe("0");
    // Without Form 1116 there is no line 16.
    expect(value(withAnswers(loss, { canadianWagesTax: "0" }), "F1116.usLoss")).toBe("0");
  });

  // Cash gifts deducted without itemizing (Form 1040 line 12f, from 2026), and U.S. interest on a 1099-INT.
  const gifts = (input: EngineInput, amount: string, personId = "p1") =>
    withAnswers(input, {
      hasItemized: true,
      itemMedical: "0",
      itemStateTax: "0",
      itemRealEstateTax: "0",
      itemPersonalPropertyTax: "0",
      itemMortgageOther: "0",
      itemCashGifts: amount,
      itemNoncashGifts: "0",
      cashGiftsNot12f: "no",
    }, personId);
  const usInterest = (input: EngineInput, amount: string): EngineInput =>
    withAnswers({ ...input, slips: [...input.slips, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { 1: amount } }] }, {
      hasInterest: true,
      nomineeAmounts: false,
    });

  it("counts 2026's cash gifts on line 12f, a deduction from U.S. income only, in a loss from U.S. sources", () => {
    // Line 12f is a charitable deduction, apportioned by U.S.-source gross income alone (26 CFR 1.861-8(e)(12)(i)): lines
    // 3a and 3b don't take it and line 18 subtracts it, so gifts beyond what is left of the U.S. income are a loss (tax
    // check SUG-11558, F1). All the income foreign: the whole $500 (abroad-ftc-gifts-12f-all-foreign-refused.json).
    const single500 = gifts(single(), "500");
    expect([value(single500, "F1040.12f"), value(single500, "F1116.18"), value(single500, "F1116.usLoss"), unhandled(single500)]).toEqual(["500", "43400", "500", [expect.stringMatching(US_LOSS)]]);
    // $1,000 of U.S. interest takes them: 1,000 less 18,100 × 1,000 / 63,000 is more than $500.
    const absorbed = gifts(usInterest(single(), "1000"), "500");
    expect([value(absorbed, "F1116.usLoss"), unhandled(absorbed)]).toEqual(["0", []]);
    // A joint return's U.S. income, 30,000, takes the $2,000 cap.
    const joint3000 = gifts(joint(), "3000");
    expect([value(joint3000, "F1040.12f"), value(joint3000, "F1116.usLoss"), unhandled(joint3000, "p1"), unhandled(joint3000, "p2")]).toEqual(["2000", "0", [], []]);
    // $1,000 of U.S. interest beside $60,000 of Canadian wages, and $1,000 of gifts: the interest less its share of the
    // standard deduction, 16,100 × 1,000 / 61,000, is less than the gifts by that share.
    const mixed = gifts(usInterest(withAnswers(single(), { hasIraContribution: false, canadianInterest: "0", canadianInvestmentTax: "0" }), "1000"), "1000");
    expect([value(mixed, "F1116.usLoss"), unhandled(mixed)]).toEqual(["263.93", [expect.stringMatching(US_LOSS)]]);
    // The same where Form 2555 excludes wages (abroad-feie-hoh.json), and where the interest is high-taxed and moves to
    // the general category: all the income foreign, the whole of the gifts.
    const excluded = gifts(golden("abroad-feie-hoh"), "1000");
    expect([value(excluded, "F2555.45"), value(excluded, "F1116.usLoss"), unhandled(excluded)]).toEqual(["132900", "1000", [expect.stringMatching(US_LOSS)]]);
    const highTaxed = gifts(withAnswers(single(), { canadianInvestmentTax: "900" }), "1000");
    expect([value(highTaxed, "F1116P.htko"), value(highTaxed, "F1116.usLoss"), unhandled(highTaxed)]).toEqual(["1", "1000", [expect.stringMatching(US_LOSS)]]);
    // Beside the $3,000 carryover, both.
    const loss = gifts(golden("abroad-ftc-us-loss-refused"), "500");
    expect([value(loss, "F1116.18"), value(loss, "F1116.usLoss"), unhandled(loss)]).toEqual(["400", "3500", [expect.stringMatching(US_LOSS)]]);
  });

  it("tests the loss with the deductions' unrounded share, so that rounding line 3f makes up none and hides none", () => {
    // $18,500 of Canadian wages and $1.50 of U.S. interest: the wages' share, 0.99991892, rounds to 0.9999, so line 15's
    // total, 2,401.61, comes out over line 18, 2,401.50, though the U.S. income after its exact share of the deductions is
    // 0.19 (tax check SUG-11558, F2).
    const tiny = usInterest(withAnswers(single(), { hasIraContribution: false, canadianWages: "18500", canadianWagesTax: "1000", canadianInterest: "0", canadianInvestmentTax: "0" }), "1.50");
    expect([value(tiny, "F1116G.3f"), value(tiny, "F1116G.7"), value(tiny, "F1116.18"), value(tiny, "F1116.usLoss"), unhandled(tiny)]).toEqual(["0.9999", "2401.61", "2401.5", "0", []]);
    expect(unhandled({ ...tiny, year: 2025 }, "p1", rules2025)).toEqual([]);
    // $16,170 of wages and $30 of U.S. interest: 30 less 16,100 × 30 / 16,200, 0.19.
    const small = usInterest(withAnswers(single(), { hasIraContribution: false, canadianWages: "16170", canadianWagesTax: "500", canadianInterest: "0", canadianInvestmentTax: "0" }), "30");
    expect([value(small, "F1116.usLoss"), unhandled(small)]).toEqual(["0", []]);
    // A real loss of a dollar is one: the instructions give no minimum.
    for (const carryover of ["5", "1"]) {
      const real = withAnswers(golden("abroad-ftc-us-loss-refused"), { shortLossCarryover: carryover });
      expect([value(real, "F1116.usLoss"), unhandled(real)], carryover).toEqual([carryover, [expect.stringMatching(US_LOSS)]]);
      expect(unhandled({ ...real, year: 2025 }, "p1", rules2025), carryover).toEqual([expect.stringMatching(US_LOSS)]);
    }
    // Rounding line 3f can hide part of a loss too: line 15's total less line 18 is 286.88, the loss 287.16
    // (abroad-ftc-gifts-12f-us-loss-refused.json).
    const hidden = gifts(usInterest(single(), "300"), "500");
    expect([value(hidden, "F1116P.7"), value(hidden, "F1116G.7"), value(hidden, "F1116.18"), value(hidden, "F1116.usLoss")]).toEqual(["1418.99", "42567.89", "43700", "287.16"]);
  });
});

describe("Form 1116's statements (foreign-G4)", () => {
  it("names the statements of lines 3a and 3b and of the currency conversion with Form 1116, single and joint, from each side", () => {
    expect(forms(single())).toEqual(expect.arrayContaining([EXPENSES, CURRENCY]));
    expect(named(single()).find((each) => each.form === CURRENCY)!.why).toContain("attach a detailed explanation of how you figured the conversion rate");
    expect(named(single()).find((each) => each.form === EXPENSES)!.why).toContain("attach a statement listing each deduction included on lines 3a and 3b");
    for (const side of ["p1", "p2"]) expect(forms(joint(), side).filter((form) => form === EXPENSES || form === CURRENCY), side).toEqual([EXPENSES, CURRENCY]);
    expect(forms({ ...single(), year: 2025 }, "p1", rules2025)).toEqual(expect.arrayContaining([EXPENSES, CURRENCY]));
  });

  it("names neither without Form 1116", () => {
    for (const input of [noForm1116(), golden("abroad-election-canadian-interest"), golden("capital-gains-broker-joint")]) {
      expect(forms(input)).not.toContain(EXPENSES);
      expect(forms(input)).not.toContain(CURRENCY);
    }
  });
});

describe("the statement revoking the foreign earned income exclusion (foreign-G12)", () => {
  it("asks someone with wages from work abroad who doesn't claim the exclusion, and no one else", () => {
    const question = rules2026.questions.get("exclusionEarlierYear")!;
    expect([question.module, question.parent, question.default]).toEqual(["income", undefined, false]);
    expect(asked(single())).toContain("exclusionEarlierYear");
    expect([asked(joint(), "p1"), asked(joint(), "p2")].map((questions) => questions.includes("exclusionEarlierYear"))).toEqual([true, true]);
    // Claiming it, or without foreign earned income (the choice needn't be revoked for such a year: i2555, Note).
    expect(asked(golden("abroad-feie-hoh"))).not.toContain("exclusionEarlierYear");
    expect(asked(withAnswers(single(), { canadianWages: "0", canadianWagesTax: "0" }))).not.toContain("exclusionEarlierYear");
    expect(asked(golden("abroad-election-canadian-interest"))).not.toContain("exclusionEarlierYear");
    expect(asked({ ...single(), year: 2025 }, "p1", rules2025)).toContain("exclusionEarlierYear");
  });

  it("names the statement for a Yes, the person's own or the spouse's on a joint return, and none for a No", () => {
    expect(forms(single())).not.toContain(REVOKE);
    const yes = withAnswers(single(), { exclusionEarlierYear: true });
    const revoke = named(yes).find((each) => each.form === REVOKE)!;
    expect(revoke.why).toBe(
      "because you claimed the foreign earned income exclusion for an earlier year and don't claim it for 2026: the choice stays in effect until you revoke it, so attach a statement to this return saying that you revoke it. You then can't claim the exclusion for your next 5 tax years without the IRS's approval",
    );
    expect(unhandled(yes)).toEqual([]);
    // The spouse's choice, named from either side of the joint return.
    const spouse = withAnswers(joint(), { exclusionEarlierYear: true }, "p2");
    expect([forms(spouse, "p1").filter((form) => form.startsWith("A statement revoking")), forms(spouse, "p2").filter((form) => form.startsWith("A statement revoking"))]).toEqual([[REVOKE_SPOUSE], [REVOKE]]);
    expect(forms({ ...yes, year: 2025 }, "p1", rules2025)).toContain(REVOKE);
    // Without Form 1116 too: the wages on line 1a, their Canadian tax not credited (the second opinion's finding).
    const lineOneA = withAnswers(noForm1116(), { exclusionEarlierYear: true });
    expect([value(lineOneA, "US.form1116"), forms(lineOneA).filter((form) => form.startsWith("A statement"))]).toEqual(["0", [REVOKE]]);
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const stale: [string, EngineInput][] = [
      ["the exclusion claimed", golden("abroad-feie-hoh")],
      ["no foreign earned income", withAnswers(single(), { canadianWages: "0", canadianWagesTax: "0" })],
    ];
    for (const [what, input] of stale) {
      const without = withAnswers(input, { exclusionEarlierYear: false });
      expect(shown(withAnswers(without, { exclusionEarlierYear: true })), what).toEqual(shown(without));
    }
  });
});

describe("the help on Canada's tax on U.S. income and on Form 2555's tests (foreign-G8, foreign-G6, foreign-G11)", () => {
  const help = (id: string, rules = rules2026) => rules.questions.get(id)!.help ?? "";

  it("says Canada's tax on U.S. interest and dividends isn't credited, names the treaty's credit, and the 1099-DIV's foreign dividends", () => {
    for (const rules of [rules2025, rules2026]) {
      const text = help("canadianInvestmentTax", rules);
      expect(text).toContain("Canada's tax on interest and dividends from the United States (your Forms 1099) isn't credited here");
      expect(text).toContain("additional foreign tax credit for it under the tax treaty (with the worksheet near the end of Pub. 514), which this app doesn't work out");
      expect(text).toContain("Dividends on a Form 1099-DIV from a corporation organized outside the United States are generally foreign income on Form 1116, even without foreign tax in its box 7");
    }
    // Each year's own rate.
    expect([help("canadianInvestmentTax", rules2025), help("canadianInvestmentTax")].map((text) => text.includes("1.398"))).toEqual([true, false]);
  });

  it("says U.S. Government pay needs no revocation, and that a loss account can come from a year without Form 1116", () => {
    // Tax check SUG-11558: F5 (i2555, "You do not need to revoke a prior choice just because you have no foreign earned
    // income") and point 4 (Pub. 514, "regardless of whether you chose to claim the foreign tax credit for the loss year").
    for (const [year, rules] of [[2025, rules2025], [2026, rules2026]] as const) {
      const revoke = help("exclusionEarlierYear", rules);
      expect(revoke).toContain("Pay you received as an employee of the U.S. Government, the armed forces included, isn't foreign earned income, and the choice needn't be revoked for a year without any: if all your wages from work in Canada were such pay, answer No.");
      expect(revoke).toContain(`To stop claiming it for ${year}, you revoke it with a statement attached to this return`);
      expect(revoke).not.toContain("not claiming the exclusion");
      const account = help("foreignLossAccount", rules);
      expect(account).toContain("a foreign loss that reduced your U.S. income, even in a year you didn't claim the foreign tax credit (an overall foreign loss)");
      expect(account).toContain("Answer No if none of your earlier returns had such a loss, or its account is used up.");
      expect(account).not.toContain("earlier Form 1116");
    }
  });

  it("says who can use the bona fide residence test, and that both tests need a tax home abroad", () => {
    for (const rules of [rules2025, rules2026]) {
      expect(help("foreignBonaFide", rules)).toContain("Only a U.S. citizen, or a resident alien who is a citizen or national of a country with an income tax treaty with the United States, such as Canada, can use this test");
      expect(help("foreignBonaFide", rules)).toContain("Either test also needs your tax home in a foreign country: you have none for any time your abode");
      expect(help("foreignPresence330", rules)).toContain("U.S. citizens and all resident aliens can use it. It also needs your tax home in a foreign country throughout");
    }
  });
});

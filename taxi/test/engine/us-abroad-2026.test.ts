import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The 2026 US return of SUG-8929 (incident SUG-8926, E3 to E5; figures SUG-8927), whose rules 2026 shares with 2025:
// when the credit without Form 1116 is refused and who is asked about other foreign income, who is asked about U.S.
// Government pay, and the NIIT threshold of a head of household married to a nonresident alien. And SUG-8928's (E1,
// E2; figures SUG-9491): crediting instead of excluding where Form 6251 line 7 is at most line 10, so no AMT Form 1116
// is needed. The amounts are in the golden cases of test/golden/us-2026/ this file starts from.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => goldenInput(`us-2026/${name}`);
const result = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((person) => person.personId === personId)!;
const value = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const answered = (input: EngineInput, personId: string, answers: Record<string, string | boolean>) => {
  input.answers[personId] = { ...input.answers[personId], ...answers };
  return input;
};

const ELECTION = "Foreign tax on Forms 1099 can be taken without Form 1116 only when all your income from outside the United States is interest and dividends reported on Forms 1099; otherwise it is figured on Form 1116, which this app prepares only for Canadian tax";
const GOVERNMENT = "Pay you received as an employee of the U.S. Government, the armed forces included, isn't foreign earned income and can't be excluded on Form 2555 (Form 2555 instructions, Who Qualifies). This app doesn't separate it from other wages: if all your wages from work in Canada are such pay, answer No to excluding them";

describe("the 2026 credit without Form 1116 (E3)", () => {
  // Someone living in the United States says whether they had income from outside it with the gate every adult in a
  // state is asked (hasForeignIncomeOrFunds, SUG-11455), which S3.1 reads in place of foreignIncomeBeyond1099 (SUG-11454 §1).
  const NO_CARD = { hasCanadianIncome: false, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false };

  it("refuses the election of someone living in the United States on the gate's Yes, only when the return has 1099 foreign tax it could take", () => {
    const resident = () => golden("election-us-resident-1099-only");
    expect(result(resident()).questions).toContain("hasForeignIncomeOrFunds");
    expect(result(resident()).questions).not.toContain("foreignIncomeBeyond1099");
    expect([value(resident(), "S3.1"), result(resident()).unhandled]).toEqual(["120", []]);
    // A Yes refuses it, even with nothing on the card: a W-2's pay for days worked in another country is on none.
    const yes = () => answered(resident(), "p1", { hasForeignIncomeOrFunds: true, ...NO_CARD });
    expect(result(yes()).unhandled).toEqual([ELECTION]);
    // No foreign tax: a Yes changes nothing.
    const noTax = yes();
    noTax.slips = noTax.slips.map((slip) => (slip.type === "DIV" ? { ...slip, boxes: { "1A": "4000" } } : slip));
    expect([value(noTax, "S3.1"), result(noTax).unhandled]).toEqual(["0", []]);
    // Over $300: refused as before, whatever the gate says.
    const over = resident();
    over.slips = over.slips.map((slip) => (slip.type === "DIV" ? { ...slip, boxes: { ...slip.boxes, 7: "301" } } : slip));
    expect(result(over).unhandled).toEqual(["Foreign tax on Forms 1099 over $300 ($600 jointly) is figured on Form 1116, which this app prepares only for Canadian tax"]);
    // An answer to foreignIncomeBeyond1099 saved before is kept, not read, and isn't one the app doesn't handle.
    const stale = answered(resident(), "p1", { foreignIncomeBeyond1099: true });
    expect([value(stale, "S3.1"), result(stale).unhandled]).toEqual(["120", []]);
  });

  it("asks someone living abroad nothing new: their Canadian income decides, and a Yes left from before changes nothing", () => {
    const abroad = answered(golden("abroad-election-w2-work-in-canada"), "p1", { foreignIncomeBeyond1099: false });
    expect(result(abroad).questions).not.toContain("foreignIncomeBeyond1099");
    expect(result(abroad).questions).not.toContain("hasForeignIncomeOrFunds");
    expect(result(abroad).unhandled).toEqual([ELECTION]);
    // With no Canadian income at all, the election is taken.
    const none = answered(golden("abroad-election-w2-work-in-canada"), "p1", { w2WagesWorkInCanada: "0", foreignIncomeBeyond1099: true, hasForeignIncomeOrFunds: true });
    expect([value(none, "S3.1"), result(none).unhandled]).toEqual(["100", []]);
  });

  it("asks both spouses of a joint return living in the United States, and either one's Yes refuses it", () => {
    const couple = () => {
      const input = golden("abroad-election-spouse-canadian-wages");
      input.people = input.people.map((person) => ({ ...person, province: "TX" }));
      return answered(answered(input, "p1", { livedAbroadPartYear: false, hasForeignIncomeOrFunds: false }), "p2", { livedAbroadPartYear: false, hasForeignIncomeOrFunds: false });
    };
    expect(["p1", "p2"].map((id) => result(couple(), id).questions.includes("hasForeignIncomeOrFunds"))).toEqual([true, true]);
    // The $12,000 of Canadian wages aren't read with the gate's No: the election is taken.
    expect([value(couple(), "US.generalForeign"), value(couple(), "S3.1"), result(couple()).unhandled]).toEqual(["0", "450", []]);
    expect(result(answered(couple(), "p2", { hasForeignIncomeOrFunds: true, ...NO_CARD })).unhandled).toEqual([ELECTION]);
    expect(result(answered(couple(), "p1", { hasForeignIncomeOrFunds: true, ...NO_CARD })).unhandled).toEqual([ELECTION]);
    // With the gate's Yes, the card is read: the spouse's wages from Canada are on the return, and refuse it too.
    const wages = answered(couple(), "p2", { hasForeignIncomeOrFunds: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false });
    expect([value(wages, "US.generalForeign"), result(wages).unhandled]).toEqual(["12000", [ELECTION]]);
  });
});

describe("a joint return of a spouse in a state and a spouse abroad on December 31 (SUG-11455)", () => {
  // Each spouse's income from Canada and its refusals follow their own state on December 31: the spouse abroad is asked
  // the card without the gate, in the words for someone abroad; the spouse in a state after the gate's Yes, in a U.S.
  // resident's, with the treaty's rate checked. The joint return takes both, and each spouse's return says their own refusal.
  const PENSION_ABROAD = "Payments from a Canadian pension, RRSP, RRIF, CPP or OAS aren't worked out by this app";
  const TREATY =
    "For ordinary portfolio dividends and interest paid to a U.S. resident, Canada's tax is at most 15% of the dividends and nothing on the interest (Canada–US tax treaty, Articles X and XI): what Canada withheld above that isn't credited on Form 1116, and can be claimed back from the CRA. Enter only the tax the treaty allows. This app doesn't work out Canada's tax on other income";
  const CARD = { hasCanadianIncome: true, canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0", canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", hasCanadianFunds: false, hasOtherForeignIncome: false };

  it("reads each spouse's income from Canada and refusals by their own residence, either way round", () => {
    for (const abroadId of ["p1", "p2"] as const) {
      const inStateId = abroadId === "p1" ? "p2" : "p1";
      const input = golden("us-resident-joint-spouse-canadian-dividends");
      input.people = input.people.map((person) => (person.id === abroadId ? { ...person, province: "ABROAD" } : person));
      answered(input, abroadId, { ...CARD, hasForeignIncomeOrFunds: false, canadianInterest: "1000", hasCanadianPension: true });
      answered(input, inStateId, { ...CARD, hasForeignIncomeOrFunds: true, canadianDividends: "2000", canadianInvestmentTax: "500", hasCanadianPension: false });
      expect([value(input, "US.passiveForeign"), value(input, "US.passiveTax")], abroadId).toEqual(["3000", "500"]);
      expect(result(input, abroadId).unhandled, `${abroadId} abroad`).toContain(PENSION_ABROAD);
      expect(result(input, inStateId).unhandled, `${abroadId} abroad`).toContain(TREATY);
      // The gate is asked of the spouse in a state only.
      expect([result(input, abroadId).questions.includes("hasForeignIncomeOrFunds"), result(input, inStateId).questions.includes("hasForeignIncomeOrFunds")]).toEqual([false, true]);
      // With the gate's No, the spouse in a state's card isn't read; the spouse abroad's still is.
      answered(input, inStateId, { hasForeignIncomeOrFunds: false });
      expect(value(input, "US.passiveForeign"), abroadId).toBe("1000");
      expect(result(input, inStateId).unhandled).not.toContain(TREATY);
      expect(result(input, abroadId).unhandled).toContain(PENSION_ABROAD);
    }
  });
});

describe("U.S. Government pay and the 2026 exclusion (E4)", () => {
  it("asks only the person who claims the exclusion, and a stale answer changes nothing", () => {
    // The couple: Jamie excludes Canadian wages; Kendall, a State Department employee, doesn't claim the exclusion.
    const couple = golden("abroad-feie-spouse-us-government-pay");
    expect([result(couple, "p1").questions.includes("usGovernmentPay"), result(couple, "p2").questions.includes("usGovernmentPay")]).toEqual([true, false]);
    // Kendall's Yes, left from before, changes nothing on the joint return.
    const stale = answered(golden("abroad-feie-spouse-us-government-pay"), "p2", { usGovernmentPay: true });
    expect([value(stale, "F1040.34"), result(stale, "p1").unhandled, result(stale, "p2").unhandled]).toEqual(["1664", [], []]);
    // Morgan, not claiming it, isn't asked, and a Yes left from claiming it before changes nothing.
    const notClaimed = answered(golden("abroad-us-government-employee-no-exclusion"), "p1", { usGovernmentPay: true });
    expect(result(notClaimed).questions).not.toContain("usGovernmentPay");
    expect([value(notClaimed, "F1040.34"), result(notClaimed).unhandled]).toEqual(["3649", []]);
  });

  it("refuses the exclusion of pay as a U.S. Government employee, on the return of whoever claims it", () => {
    expect(result(golden("abroad-feie-us-government-employee")).unhandled).toEqual([GOVERNMENT]);
    // No: the exclusion is worked out.
    const private_ = answered(golden("abroad-feie-us-government-employee"), "p1", { usGovernmentPay: false });
    expect([value(private_, "F2555.45"), result(private_).unhandled]).toEqual(["90000", []]);
    // The spouse claims it too, for their State Department pay: they are asked, and their Yes refuses it.
    const both = answered(golden("abroad-feie-spouse-us-government-pay"), "p2", { claimForeignExclusion: true, foreignBonaFide: true });
    expect(result(both, "p2").questions).toContain("usGovernmentPay");
    expect(result(answered(both, "p2", { usGovernmentPay: true }), "p2").unhandled).toEqual([GOVERNMENT]);
  });
});

describe("the 2026 NIIT threshold with a nonresident alien spouse (E5)", () => {
  it("is married filing separately's $125,000 for a head of household considered unmarried, and $200,000 for one who isn't married", () => {
    const married = golden("abroad-niit-hoh-nra-spouse");
    expect(["US.considerUnmarried", "US.hoh", "F8960.14", "F8960.17"].map((id) => value(married, id))).toEqual(["1", "1", "125000", "1140"]);
    const unmarried = golden("abroad-niit-hoh-nra-spouse");
    unmarried.family = { ...unmarried.family, maritalStatus: "single" };
    delete unmarried.family.filingStatus;
    expect(["US.considerUnmarried", "US.hoh", "F8960.14", "F8960.17"].map((id) => value(unmarried, id))).toEqual(["0", "1", "200000", "0"]);
  });
});

describe("crediting instead of excluding in 2026, with Form 6251 line 7 at most line 10 (E1)", () => {
  it("keeps the additional child tax credit when crediting, which Form 2555 gives up", () => {
    expect(value(golden("abroad-feie-hoh-crediting-saves"), "F1040.28")).toBe("0");
    const credited = golden("abroad-hoh-credited-ctc");
    expect([value(credited, "F6251.7"), value(credited, "F6251.10"), value(credited, "F1040.28")]).toEqual(["234", "336.76", "1700"]);
    expect(result(credited).unhandled).toEqual([]);
  });

  it("shows what crediting saves, when Schedule 3-A's answers keep the additional child tax credit", () => {
    expect(findHints(rules, golden("abroad-feie-hoh-crediting-saves")).filter((hint) => hint.id === "foreignCredit")).toEqual([
      expect.objectContaining({ kind: "info", effect: "1700", effectLabel: "Crediting saves" }),
    ]);
    // Without them, the what-if counts Schedule 3-A lines 7 and 8 as No: line 32b takes the 1,700 back, and nothing is saved.
    const unanswered = golden("abroad-feie-hoh-crediting-saves");
    const { wantsPublicBenefit: _wants, publicBenefitEligible: _eligible, ...answers } = unanswered.answers.p1!;
    unanswered.answers.p1 = answers;
    expect(findHints(rules, unanswered).some((hint) => hint.id === "foreignCredit")).toBe(false);
    // Credited, the return claims the additional child tax credit, so it asks whether the IRS disallowed it before
    // (SUG-8979): without that answer the what-if isn't worked out, and nothing is said, as with Schedule 3-A's.
    const noHistory = golden("abroad-feie-hoh-crediting-saves");
    delete noHistory.answers.p1!.priorDisallowedCtc;
    expect(findHints(rules, noHistory).some((hint) => hint.id === "foreignCredit")).toBe(false);
  });

  it("shows on the joint return what crediting the spouse's tax instead saves", () => {
    expect(findHints(rules, golden("abroad-feie-joint-crediting-saves")).filter((hint) => hint.id === "foreignCreditSpouse")).toEqual([
      expect.objectContaining({
        personId: "p1",
        kind: "info",
        effect: "817.03",
        effectLabel: "Crediting saves",
        change: [expect.objectContaining({ personId: "p2", question: "claimForeignExclusion", value: false })],
      }),
    ]);
    const credited = golden("abroad-joint-credited-line7-under-line10");
    expect([value(credited, "F6251.7"), value(credited, "F6251.10"), value(credited, "F1040.37")]).toEqual(["2548", "3068", "3068"]);
    expect([result(credited, "p1").unhandled, result(credited, "p2").unhandled]).toEqual([[], []]);
  });
});

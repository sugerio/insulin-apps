import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The 2026 US return of SUG-8929 (incident SUG-8926, E3 to E5; figures SUG-8927), whose rules 2026 shares with 2025:
// when the credit without Form 1116 is refused and who is asked about other foreign income, who is asked about U.S.
// Government pay, and the NIIT threshold of a head of household married to a nonresident alien. And SUG-8928's (E1,
// E2; figures SUG-9491): crediting instead of excluding where Form 6251 line 7 is at most line 10, so no AMT Form 1116
// is needed. The amounts are in the golden cases of test/golden/us-2026/ this file starts from.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input;
const result = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((person) => person.personId === personId)!;
const value = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const answered = (input: EngineInput, personId: string, answers: Record<string, string | boolean>) => {
  input.answers[personId] = { ...input.answers[personId], ...answers };
  return input;
};

const ELECTION = "Foreign tax on Forms 1099 can be taken without Form 1116 only when all your income from outside the United States is interest and dividends reported on Forms 1099; otherwise it is figured on Form 1116, which this app prepares only for Canadian tax";
const GOVERNMENT = "Pay you received as an employee of the U.S. Government, the armed forces included, isn't foreign earned income and can't be excluded on Form 2555 (Form 2555 instructions, Who Qualifies). This app doesn't separate it from other wages: if all your wages from work in Canada are such pay, answer No to excluding them";

describe("the 2026 credit without Form 1116 (E3)", () => {
  it("asks someone living in the United States about other income from abroad only when the return has 1099 foreign tax it could take", () => {
    const resident = () => golden("election-us-resident-1099-only");
    expect(result(resident()).questions).toContain("foreignIncomeBeyond1099");
    // No foreign tax: not asked, and a Yes left from before changes nothing.
    const noTax = answered(resident(), "p1", { foreignIncomeBeyond1099: true });
    noTax.slips = noTax.slips.map((slip) => (slip.type === "DIV" ? { ...slip, boxes: { "1A": "4000" } } : slip));
    expect(result(noTax).questions).not.toContain("foreignIncomeBeyond1099");
    expect([value(noTax, "S3.1"), result(noTax).unhandled]).toEqual(["0", []]);
    // Over $300: refused as before, without asking.
    const over = resident();
    over.slips = over.slips.map((slip) => (slip.type === "DIV" ? { ...slip, boxes: { ...slip.boxes, 7: "301" } } : slip));
    expect(result(over).questions).not.toContain("foreignIncomeBeyond1099");
    expect(result(over).unhandled).toEqual(["Foreign tax on Forms 1099 over $300 ($600 jointly) is figured on Form 1116, which this app prepares only for Canadian tax"]);
  });

  it("asks someone living abroad nothing new: their Canadian income decides, and a Yes left from before changes nothing", () => {
    const abroad = answered(golden("abroad-election-w2-work-in-canada"), "p1", { foreignIncomeBeyond1099: false });
    expect(result(abroad).questions).not.toContain("foreignIncomeBeyond1099");
    expect(result(abroad).unhandled).toEqual([ELECTION]);
    // With no Canadian income at all, the election is taken.
    const none = answered(golden("abroad-election-w2-work-in-canada"), "p1", { w2WagesWorkInCanada: "0", foreignIncomeBeyond1099: true });
    expect([value(none, "S3.1"), result(none).unhandled]).toEqual(["100", []]);
  });

  it("asks both spouses of a joint return living in the United States, and either one's Yes refuses it", () => {
    const couple = () => {
      const input = golden("abroad-election-spouse-canadian-wages");
      input.people = input.people.map((person) => ({ ...person, province: "TX" }));
      return answered(answered(input, "p1", { foreignIncomeBeyond1099: false, livedAbroadPartYear: false }), "p2", { foreignIncomeBeyond1099: false, livedAbroadPartYear: false });
    };
    expect(["p1", "p2"].map((id) => result(couple(), id).questions.includes("foreignIncomeBeyond1099"))).toEqual([true, true]);
    // The $12,000 of Canadian wages aren't read for someone living in the United States all year: the election is taken.
    expect([value(couple(), "US.generalForeign"), value(couple(), "S3.1"), result(couple()).unhandled]).toEqual(["0", "450", []]);
    expect(result(answered(couple(), "p2", { foreignIncomeBeyond1099: true })).unhandled).toEqual([ELECTION]);
    expect(result(answered(couple(), "p1", { foreignIncomeBeyond1099: true })).unhandled).toEqual([ELECTION]);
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

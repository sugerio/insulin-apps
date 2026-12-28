import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { partApplies } from "../../src/app/shared/progress.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The deduction, credit and abroad facts the US return never asked that change a total (SUG-9846, from the audit's gaps,
// SUG-8913): a qualified charitable distribution (sch1-G10), a mortgage's other borrower and loans over the home's value
// (sa6251-G8), a student or disabled spouse on a separate return's Form 2441 line 19 (cared-G11), a Canadian employer's
// wages for days worked in the United States (foreign-G5), and the 1099-B sales of someone living abroad (foreign-G6).
// The golden cases (us-2026: ira-qcd-*.json, joint-spouse-qcd-refused.json, mortgage-*-refused.json,
// care-separate-student-spouse-*.json, abroad-canadian-wages-us-workdays-refused.json,
// joint-spouse-canadian-wages-us-workdays-refused.json, abroad-1099b-gain-refused.json) give each refusal's words and
// the lines. This checks the owner's conditions on each new question (SUG-4212): it is asked only where its answer changes
// the return, and an answer to it where it isn't asked changes no line, message, form to add or note.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withBoxes = (input: EngineInput, boxes: Record<string, string>, slip = 0): EngineInput => {
  const changed = structuredClone(input);
  changed.slips[slip]!.boxes = { ...changed.slips[slip]!.boxes, ...boxes };
  return changed;
};
const bornOn = (input: EngineInput, birthDate: string, personId = "p1"): EngineInput => ({
  ...input,
  people: input.people.map((person) => (person.id === personId ? { ...person, birthDate } : person)),
});
/** The separate return's spouse, with a W-2 of these wages. */
const earning = (input: EngineInput, wages: string): EngineInput => {
  const changed = withAnswers(input, { hasWages: true }, "p2");
  changed.slips = [...changed.slips, { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Example Shop", boxes: { 1: wages, 3: wages, 5: wages } }];
  return changed;
};
const person = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).questions;
const unhandled = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).unhandled;
const value = (input: EngineInput, line: string, personId = "p1") => new Evaluation(rules2026, input).line(personId, line).value?.toString() ?? null;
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

const QCD = /^A qualified charitable distribution, paid from your IRA directly to a charity, isn't taxable: /;
const QCD_SPOUSE = /^Your spouse's qualified charitable distribution, paid from their IRA directly to a charity, isn't taxable: /;
const SHARED = /^Mortgage interest on a loan someone else was also liable for and paid /;
const OVER = /^Mortgage interest on loans that add up to more than the home's fair market value /;
const CARE = /^Filing separately or as a married head of household, your spouse was a full-time student or wasn't able to care for themselves in 2026: /;
const WAGES = /^Part of your wages from a Canadian employer was for work done in the United States: /;
const WAGES_SPOUSE = /^Part of your spouse's wages from a Canadian employer was for work done in the United States: /;
const SALES = /^Living outside the United States, the sales on your 1099-B can be foreign income on Form 1116: /;
const SALES_SPOUSE = /^Living outside the United States, the sales on your spouse's 1099-B can be foreign income on Form 1116: /;

describe("a qualified charitable distribution (sch1-G10)", () => {
  it("asks someone 70½ or older by December 31 whose IRA distribution is taxed, and no one else", () => {
    const qcd = golden("ira-qcd-no");
    expect(asked(qcd)).toContain("qualifiedCharitableDistribution");
    // 70½ is six calendar months after the 70th birthday (Treas. Reg. §1.401(a)(9)-6(g)(1)(iv)): born on June 30, 1956,
    // Ruth reaches it on December 30, 2026; born on July 1, on January 1, 2027.
    expect(asked(bornOn(qcd, "1956-06-30"))).toContain("qualifiedCharitableDistribution");
    expect(asked(bornOn(qcd, "1956-07-01"))).not.toContain("qualifiedCharitableDistribution");
    // 71 on December 31, whatever the month: born on December 31, 1955, 70½ on June 30, 2026.
    expect(asked(bornOn(qcd, "1955-12-31"))).toContain("qualifiedCharitableDistribution");
    expect(asked(bornOn(qcd, "1957-01-15"))).not.toContain("qualifiedCharitableDistribution");
    // Nothing taxed on line 4b: a direct rollover (code G, box 2a 0), or a plan's Form 1099-R, which isn't an IRA.
    expect(asked(withBoxes(qcd, { "7A": "G", "2A": "0" }))).not.toContain("qualifiedCharitableDistribution");
    const plan = structuredClone(qcd);
    plan.slips[0]!.type = "R";
    expect(asked(withAnswers(plan, { hasIraDistribution: false, hasPension: true }))).not.toContain("qualifiedCharitableDistribution");
    // On a joint return each spouse answers for their own IRA: the spouse of 72 with a taxed distribution is asked, and
    // the one of 70½ whose IRA was rolled over isn't.
    const joint = golden("joint-spouse-qcd-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("qualifiedCharitableDistribution"))).toEqual([false, true]);
    // 2025 shares the question and its refusal (box 7 for 2026's 7a).
    const year2025 = { ...withBoxes(qcd, { 7: "7" }), year: 2025 };
    delete year2025.slips[0]!.boxes["7A"];
    expect(asked(year2025, "p1", rules2025)).toContain("qualifiedCharitableDistribution");
    expect(unhandled(withAnswers(year2025, { qualifiedCharitableDistribution: true }), "p1", rules2025)).toEqual([expect.stringMatching(QCD)]);
  });

  it("refuses a Yes in the person's own words or the spouse's, and a No leaves the lines as they were", () => {
    expect(unhandled(golden("ira-qcd-refused"))).toEqual([expect.stringMatching(QCD)]);
    expect(unhandled(golden("joint-spouse-qcd-refused"))).toEqual([expect.stringMatching(QCD_SPOUSE)]);
    // The joint return reads the spouse's age the same way: 71 on December 31, or 70 and born by June 30.
    for (const [birthDate, refused] of [["1955-12-31", true], ["1956-06-30", true], ["1956-07-01", false]] as const) {
      expect(unhandled(bornOn(golden("joint-spouse-qcd-refused"), birthDate, "p2")), birthDate).toEqual(refused ? [expect.stringMatching(QCD_SPOUSE)] : []);
    }
    expect(unhandled(golden("ira-qcd-no"))).toEqual([]);
    expect(value(golden("ira-qcd-no"), "F1040.4b")).toBe("10000");
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const stale: [string, EngineInput][] = [
      ["70 and born in July", bornOn(golden("ira-qcd-no"), "1956-07-01")],
      ["an IRA rolled over", withBoxes(golden("ira-qcd-no"), { "7A": "G", "2A": "0" })],
      ["the spouse whose IRA was rolled over", golden("joint-spouse-qcd-refused")],
    ];
    for (const [what, input] of stale) {
      const without = withAnswers(input, { qualifiedCharitableDistribution: false }, "p1");
      expect(shown(withAnswers(without, { qualifiedCharitableDistribution: true })), what).toEqual(shown(without));
    }
  });
});

describe("a mortgage's other borrower, and loans over the home's value (sa6251-G8)", () => {
  it("asks both with mortgage interest on the return, in the card that asks whether the mortgages qualify", () => {
    for (const id of ["mortgageSharedBorrower", "mortgageOverValue"]) {
      const question = rules2026.questions.get(id)!;
      expect([question.parent, question.askedWhen, question.default], id).toEqual(["hasItemized", { line: "SA.10" }, "no"]);
      // A donor without a Form 1098 (charity-non-itemizer-single) isn't asked; an owner with one is.
      const donor = golden("charity-non-itemizer-single");
      const owner = golden("mortgage-shared-borrower-refused");
      for (const [input, applies] of [[donor, false], [owner, true]] as const) {
        expect(partApplies(rules2026, question, () => "", (line) => value(input, line) !== "0"), `${id} ${applies}`).toBe(applies);
        expect(asked(input).includes(id), `${id} ${applies}`).toBe(applies);
      }
    }
  });

  it("refuses each Yes with its own words, and a No leaves the deduction as it was", () => {
    expect(unhandled(golden("mortgage-shared-borrower-refused"))).toEqual([expect.stringMatching(SHARED)]);
    expect(unhandled(golden("mortgage-over-value-refused"))).toEqual([expect.stringMatching(OVER)]);
    const both = withAnswers(golden("mortgage-shared-borrower-refused"), { mortgageOverValue: "yes" });
    expect(unhandled(both)).toEqual([expect.stringMatching(SHARED), expect.stringMatching(OVER)]);
    const no = withAnswers(golden("mortgage-shared-borrower-refused"), { mortgageSharedBorrower: "no" });
    expect([unhandled(no), value(no, "SA.8a")]).toEqual([[], "20000"]);
    // With premiums in box 5 (2026's line 8d) that the phase-out leaves some of (AGI $104,500: half), the premiums are
    // refused too, in their own words. At the case's $150,000 none is left, so only the interest is refused.
    const premiums = withAnswers(withBoxes(golden("mortgage-shared-borrower-refused"), { 5: "900" }, 1), { mortgageInsurancePrepaid: "no" });
    expect(unhandled(withBoxes(premiums, { 1: "104500", 5: "104500" }))).toEqual([
      expect.stringMatching(SHARED),
      "Mortgage insurance premiums on a loan someone else was also liable for and paid (not a spouse you file jointly with) are deducted only for your share, on Schedule A, line 8d, which this app doesn't work out yet",
    ]);
    expect(unhandled(premiums)).toEqual([expect.stringMatching(SHARED)]);
    // Premiums with no interest on the Form 1098 (mortgage-insurance-premiums.json, box 1 left 0): line 8a is 0, so
    // line 8d alone refuses each Yes.
    const premiumsOnly = withBoxes(golden("mortgage-insurance-premiums"), { 1: "0" }, 1);
    expect([unhandled(premiumsOnly), value(premiumsOnly, "SA.8a"), value(premiumsOnly, "SA.8d")]).toEqual([[], "0", "600"]);
    expect(unhandled(withAnswers(premiumsOnly, { mortgageSharedBorrower: "yes" }))).toEqual([
      "Mortgage insurance premiums on a loan someone else was also liable for and paid (not a spouse you file jointly with) are deducted only for your share, on Schedule A, line 8d, which this app doesn't work out yet",
    ]);
    expect(unhandled(withAnswers(premiumsOnly, { mortgageOverValue: "yes" }))).toEqual([
      "Mortgage insurance premiums on loans that add up to more than the home's fair market value are figured with Pub. 936 for Schedule A, line 8d, which this app doesn't work out yet",
    ]);
  });

  it("doesn't ask either with only mortgage insurance premiums that phase out to nothing", () => {
    // Premiums with no interest (box 1 left 0) at an AGI over $109,000: line 8d is 0 whatever the answers, so line 10 is 0
    // and the card doesn't show the parts. Line 8d mustn't read them then, or Finish waits on parts no screen shows (PR
    // #159's e2e, T07). Short of the phase-out's end some premiums are left, and both are asked.
    const premiumsOnly = withBoxes(golden("mortgage-insurance-premiums"), { 1: "0" }, 1);
    for (const id of ["mortgageSharedBorrower", "mortgageOverValue"]) delete premiumsOnly.answers.p1![id];
    for (const [wages, applies] of [["120000", false], ["108000", true]] as const) {
      const input = withBoxes(premiumsOnly, { 1: wages, 5: wages });
      for (const id of ["mortgageSharedBorrower", "mortgageOverValue"]) {
        const question = rules2026.questions.get(id)!;
        expect(partApplies(rules2026, question, () => "", (line) => value(input, line) !== "0"), `${id} ${wages}`).toBe(applies);
        expect(asked(input).includes(id), `${id} ${wages}`).toBe(applies);
      }
    }
    const phasedOut = withBoxes(premiumsOnly, { 1: "120000", 5: "120000" });
    expect([value(phasedOut, "SA.8d"), value(phasedOut, "SA.10"), unhandled(phasedOut)]).toEqual(["0", "0", []]);
    expect(shown(withAnswers(phasedOut, { mortgageSharedBorrower: "yes", mortgageOverValue: "yes" }))).toEqual(shown(phasedOut));
  });

  it("reads the person preparing's answers on a joint return, as for whether the mortgages qualify", () => {
    const joint = golden("itemized-joint");
    expect(unhandled(withAnswers(joint, { mortgageSharedBorrower: "yes" }))).toEqual([expect.stringMatching(SHARED)]);
    expect(asked(joint, "p2")).not.toContain("mortgageSharedBorrower");
    expect(shown(withAnswers(joint, { mortgageSharedBorrower: "yes", mortgageOverValue: "yes" }, "p2"))).toEqual(shown(joint));
  });

  it("changes nothing with a Yes where there is no mortgage interest", () => {
    const donor = withAnswers(golden("charity-non-itemizer-single"), { mortgageSharedBorrower: "no", mortgageOverValue: "no" });
    expect(shown(withAnswers(donor, { mortgageSharedBorrower: "yes", mortgageOverValue: "yes" }))).toEqual(shown(donor));
  });
});

describe("a student or disabled spouse on a separate return's Form 2441, line 19 (cared-G11)", () => {
  it("asks someone filing separately, not treated as unmarried, with dependent care benefits, and no one else", () => {
    const separate = golden("care-separate-student-spouse-no");
    expect(asked(separate)).toContain("careSpouseStudentOrDisabled");
    // The spouse, with no benefits, isn't asked; nor is anyone without box 10, or treated as unmarried (lived apart the
    // last 6 months and paid more than half the home's cost), or filing jointly, where the spouse's months are asked.
    expect(asked(separate, "p2")).not.toContain("careSpouseStudentOrDisabled");
    expect(asked(withBoxes(separate, { 10: "0" }))).not.toContain("careSpouseStudentOrDisabled");
    // A spouse whose own earned income already reaches the other limits of line 25 (the $2,000 of benefits on line 17):
    // counting at least $250 a month can't raise what is excluded (the second opinion's finding).
    expect(asked(earning(separate, "1999.99"))).toContain("careSpouseStudentOrDisabled");
    expect(asked(earning(separate, "2000"))).not.toContain("careSpouseStudentOrDisabled");
    expect(asked(withAnswers(separate, { livedApartLastSixMonths: true, paidHalfOfHome: true }))).not.toContain("careSpouseStudentOrDisabled");
    const joint = { ...structuredClone(separate), family: { ...separate.family, filingStatus: "joint" as const } };
    expect(asked(joint)).not.toContain("careSpouseStudentOrDisabled");
    expect(asked(joint)).toContain("careStudentMonths");
    // 2025 shares it.
    expect(asked({ ...separate, year: 2025 }, "p1", rules2025)).toContain("careSpouseStudentOrDisabled");
  });

  it("refuses a Yes, and a No keeps line 19 at the spouse's earned income", () => {
    expect(unhandled(golden("care-separate-student-spouse-refused"))).toEqual([expect.stringMatching(CARE)]);
    expect([unhandled(golden("care-separate-student-spouse-no")), value(golden("care-separate-student-spouse-no"), "F2441.19")]).toEqual([[], "0"]);
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const stale: [string, EngineInput][] = [
      ["no dependent care benefits", withBoxes(golden("care-separate-student-spouse-no"), { 10: "0" })],
      ["treated as unmarried", withAnswers(golden("care-separate-student-spouse-no"), { livedApartLastSixMonths: true, paidHalfOfHome: true })],
      ["a spouse earning the benefits", earning(golden("care-separate-student-spouse-no"), "2000")],
    ];
    for (const [what, input] of stale) {
      const without = withAnswers(input, { careSpouseStudentOrDisabled: false });
      expect(shown(withAnswers(without, { careSpouseStudentOrDisabled: true })), what).toEqual(shown(without));
    }
  });
});

describe("a Canadian employer's wages for days worked in the United States (foreign-G5)", () => {
  it("asks each person living abroad with Canadian wages, in the card, and no one else", () => {
    const question = rules2026.questions.get("canadianWagesWorkInUs")!;
    expect([question.parent, question.askedWhen, question.default]).toEqual(["hasCanadianIncome", { line: "US.ownCanadianWagesSourced" }, "no"]);
    // Excluded on Form 2555 (the golden case), or credited on Form 1116: asked.
    const abroad = withAnswers(golden("abroad-canadian-wages-us-workdays-refused"), { canadianWagesWorkInUs: "no" });
    expect(asked(abroad)).toContain("canadianWagesWorkInUs");
    expect(asked(withAnswers(golden("abroad-ftc-wages-interest-single"), { canadianWagesWorkInUs: "no" }))).toContain("canadianWagesWorkInUs");
    // No Canadian wages, or wages neither excluded nor with Canadian tax credited, all on line 1a whatever their source: not asked.
    expect(asked(withAnswers(abroad, { canadianWages: "0" }))).not.toContain("canadianWagesWorkInUs");
    const lineOneA = withAnswers(abroad, { claimForeignExclusion: false, canadianWagesTax: "0", canadianInvestmentTax: "0" });
    expect(value(lineOneA, "US.form1116")).toBe("0");
    expect(asked(lineOneA)).not.toContain("canadianWagesWorkInUs");
    const joint = golden("joint-spouse-canadian-wages-us-workdays-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("canadianWagesWorkInUs"))).toEqual([true, true]);
    expect(asked({ ...abroad, year: 2025 }, "p1", rules2025)).toContain("canadianWagesWorkInUs");
  });

  it("refuses a Yes in the person's own words or the spouse's, and a No leaves the lines as they were", () => {
    expect(unhandled(golden("abroad-canadian-wages-us-workdays-refused"))).toEqual([expect.stringMatching(WAGES)]);
    expect(unhandled(golden("joint-spouse-canadian-wages-us-workdays-refused"))).toEqual([expect.stringMatching(WAGES_SPOUSE)]);
    const own = withAnswers(withAnswers(golden("joint-spouse-canadian-wages-us-workdays-refused"), { canadianWagesWorkInUs: "no" }, "p2"), { canadianWagesWorkInUs: "yes" });
    expect(unhandled(own)).toEqual([expect.stringMatching(WAGES)]);
    // abroad-feie-joint-crediting-saves.json answers No for both, and still matches its lines (golden.test.ts).
    expect(unhandled(golden("abroad-feie-joint-crediting-saves"))).toEqual([]);
  });

  it("changes nothing with a Yes where there are no Canadian wages", () => {
    const none = withAnswers(golden("abroad-canadian-wages-us-workdays-refused"), { canadianWages: "0", canadianWagesWorkInUs: "no" });
    expect(shown(withAnswers(none, { canadianWagesWorkInUs: "yes" }))).toEqual(shown(none));
    const lineOneA = withAnswers(golden("abroad-canadian-wages-us-workdays-refused"), { claimForeignExclusion: false, canadianWagesTax: "0", canadianInvestmentTax: "0", canadianWagesWorkInUs: "no" });
    expect(shown(withAnswers(lineOneA, { canadianWagesWorkInUs: "yes" }))).toEqual(shown(lineOneA));
  });
});

describe("the 1099-B sales of someone living abroad (foreign-G6)", () => {
  it("refuses every 1099-B sale of someone living abroad, a gain or a loss, in their own words or the spouse's", () => {
    expect(unhandled(golden("abroad-1099b-gain-refused"))).toEqual([expect.stringMatching(SALES)]);
    // A loss with Form 1116: it can be foreign too.
    const loss = withBoxes(golden("abroad-1099b-gain-refused"), { "1D": "8000" });
    // As Form 1116 here counts a capital loss as U.S. income's, it is also a net loss from U.S. sources to allocate
    // (SUG-8971, foreign-G7 item 3), refused too.
    expect([value(loss, "SD.15"), unhandled(loss)]).toEqual(["-2000", [expect.stringMatching(SALES), expect.stringMatching(/^This return has a net loss from U\.S\. sources: /)]]);
    // Without Form 1116 (capital-loss-abroad-hoh-nra-spouse.json, no Canadian tax entered): a loss, whose source a sale
    // with a gain beside it could still change (the second opinion's finding), and a gain, Canada's tax on which can't be entered.
    const loss1116 = golden("capital-loss-abroad-hoh-nra-spouse");
    expect([value(loss1116, "US.form1116"), value(loss1116, "SD.16"), unhandled(loss1116)]).toEqual(["0", "-4000", [expect.stringMatching(SALES)]]);
    const gain = withBoxes(golden("capital-loss-abroad-hoh-nra-spouse"), { "1D": "12000" }, 1);
    expect(unhandled(gain)).toEqual([expect.stringMatching(SALES)]);
    // The spouse's sales on a joint return of a couple living abroad.
    const joint = structuredClone(golden("abroad-feie-joint-crediting-saves"));
    joint.answers.p2 = { ...joint.answers.p2, hasBrokerSales: true, brokerBasisCorrection: false };
    joint.slips.push({ id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "3000", "1E": "2000" } });
    expect(unhandled(joint)).toEqual([expect.stringMatching(SALES_SPOUSE)]);
  });

  it("keeps the sales of someone living in the United States, and someone abroad without a 1099-B", () => {
    // abroad-ftc-wages-interest-single.json: living in Canada, with no 1099-B.
    expect([value(golden("abroad-ftc-wages-interest-single"), "US.ownAbroadSales"), unhandled(golden("abroad-ftc-wages-interest-single"))]).toEqual(["0", []]);
    // A couple living in the United States with sales on a 1099-B.
    const home = golden("capital-gains-broker-joint");
    expect([value(home, "US.ownAbroadSales"), unhandled(home)]).toEqual(["0", []]);
  });
});

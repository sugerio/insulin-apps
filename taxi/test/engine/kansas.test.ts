import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Kansas's 2026 Form K-40 (rules/us/2026/states/ks/, SUG-12278; figures SUG-11014): who must file, and no Kansas tax where
// Kansas doesn't require the return (K.S.A. 79-3220(a)(1); SUG-12743, figures SUG-12740), the tax table and the worksheet,
// separate returns choosing one method, the exemptions for a disabled veteran and a stillbirth and the social security
// numbers Kansas's credits need (SUG-12598), what it refuses (each refusal stopping the printing, once per return), and
// which questions it asks of whom. The amounts are the golden cases' (us-2026/ks-*); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const kansasQuestions = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => /^ks[A-Z0-9]/.test(id));
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line(personId, id).value?.toString() ?? null);
};

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((each) => {
      const other = result.people.find((them) => them.personId !== each.personId);
      return [each.personId, printBlockers(year, each, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

/** ks-low-income's single filer with other wages (and their federal withholding, none for Kansas). */
function wages(amount: number): EngineInput {
  return changed("ks-low-income", {
    slips: [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Cafe", boxes: { "1": String(amount), "2": "0", "4": "0", "5": String(amount), "6": "0", "15": "KS", "16": String(amount), "17": "0" } }],
  });
}

/** The beginning of the refusal (interim R-KS5, SUG-12278) that asking ksSsnIssuedInYear replaced (SUG-12598). */
const R_KS5 = "Kansas allows its credits only to someone whose social security number wasn't issued during 2026";
/** The 11 cases R-KS5 refused, back on the figures' lines (SUG-11014). */
const R_KS5_CASES = [
  "ks-hoh-care", "ks-eic-family", "ks-low-income", "ks-ssn-issued-in-year", "ks-joint-ssn-one-spouse-all-year", "ks-filing-threshold-at",
  "ks-filing-threshold-over", "ks-care-credit-limited", "ks-newborn-hoh", "ks-married-hoh", "ks-eic-separate-separated",
];
const NOT_ALL_YEAR =
  "Kansas allows no credit on this return: your social security number was issued during or after 2026 (filing jointly, both of yours were), and Kansas allows its credits only to someone who had theirs all year, or whose spouse filing jointly did (K.S.A. 79-32,265(b)). So Form K-40 claims neither the credit for child and dependent care expenses nor the earned income tax credit. Your federal credits aren't changed.";
/** What the worksheet says under Kansas's name of this return (its notes whose line is 1), as one text. */
function worksheet(input: EngineInput, personId = "p1"): string {
  const evaluation = new Evaluation(rules, input);
  const kansas = rules.states.find((state) => state.code === "KS")!;
  return stateNotes(kansas, (id) => evaluation.line(personId, id).value).join("\n").replace(/\s+/g, " ");
}
/** R-KS7 (KSSCOPE.requirement): what Taxi can't tell about whether Kansas requires the return, in place of R-KS6. */
const R_KS7 = {
  joint:
    "Filing jointly with someone who can be claimed as a dependent, whether a federal return is required, and with it whether Kansas requires your Form K-40 and whether you owe Kansas tax (K.S.A. 79-3220(a)(1)), isn't worked out by Taxi: Taxi doesn't prepare this Kansas return yet",
  sales:
    "Whether Kansas requires your Form K-40, and with it whether you owe Kansas tax (K.S.A. 79-3220(a)(1)), counts the gain of each sale on your 1099-Bs, not reduced by the losses their summaries net, so Taxi can't tell: Taxi doesn't prepare this Kansas return yet",
  home: "Whether a federal return is required, and with it whether Kansas requires your Form K-40 and whether you owe Kansas tax (K.S.A. 79-3220(a)(1)), counts the gain on the sale of your main home even when you exclude it, so Taxi can't tell: Taxi doesn't prepare this Kansas return yet",
};
/** The questions the federal requirement asks, in their order (KSR.federalRequired, KSSCOPE.requirement). */
const REQUIREMENT_QUESTIONS = ["ksJointApartAtYearEnd", "ksFederalOtherTest", "ksExcludedHomeSale"];
const requirementQuestions = (input: EngineInput, personId = "p1") => kansasQuestions(input, personId).filter((id) => REQUIREMENT_QUESTIONS.includes(id));
const NOT_LIABLE =
  "Kansas doesn't require your Form K-40 for 2026: your gross income isn't over your Kansas standard deduction and exemption allowance, and no federal return is required. Kansas law says someone it doesn't require to file isn't liable for any Kansas tax (K.S.A. 79-3220(a)(1)), so line 8 is $0 although line 7 shows taxable income, and what was withheld or paid is refunded. Form K-40 has no line for this rule, so the Kansas Department of Revenue may ask you about it.";
const THRESHOLD_READING =
  "Kansas's booklet sets the income from which Kansas requires Form K-40 at your standard deduction and exemption allowance, counting head of household's $2,320 and no dependant's (Kansas instructions, Who Must File), and Taxi uses it. Read by its own words, the law counts each dependant's $2,320 and not head of household's (K.S.A. 79-3220(a)(1) and 79-32,121): for you, that reading would change whether Kansas requires your return, and with it whether line 8's tax is due.";
const FOREIGN_TAX =
  "Your federal foreign tax credit doesn't use all the foreign tax on your Forms 1099-DIV and 1099-INT (Schedule 3, line 1). Kansas may credit tax paid to a foreign country on income it taxes, less the federal credit (K.S.A. 79-32,111(a); Form K-40, line 13, the credit for taxes paid to other states), which Taxi doesn't work out: your Kansas return may overstate your Kansas tax or reduce your refund.";
/** ks-joint-apart-no's couple, the spouses' answers to the federal requirement's questions removed. */
function apartUnanswered(changes: Record<string, string | boolean> = {}): EngineInput {
  const input = changed("ks-joint-apart-no", { answers: { p1: changes } });
  for (const id of REQUIREMENT_QUESTIONS) delete input.answers.p1![id];
  return input;
}

/** ks-married-hoh's head of household, filing with Kansas Schedule A's $9,000 of real estate tax. */
const HOH_ITEMS = { hasItemized: true, itemRealEstateTax: "9000", itemizedNotTaken: "no", itemMedical: "0", itemStateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
/** The same, a head of household only because the spouse was a nonresident alien (IRC 2(b)(2)(B)): still married (IRC 7703). */
const hohNraSpouse = (answers: Record<string, string | boolean> = {}) =>
  changed("ks-married-hoh", { answers: { p1: { livedApartLastSixMonths: false, spouseNonresidentAlien: true, legalSeparationApart: false, ...HOH_ITEMS, ...answers } } });

describe("Kansas's 2026 Form K-40", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance", () => {
    const self = new Evaluation(rules, golden("ks-single")).result().people[0]!;
    expect(balancesOf(rules, self.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Kansas", "371", "0"],
    ]);
    expect(blockers(golden("ks-single")).p1).toEqual([]);
    // A Nebraska resident with the same slips gets no Form K-40 (Nebraska's Form 1040N beside the federal return
    // instead), and isn't asked Kansas's questions.
    const nebraska = golden("ks-single");
    nebraska.people[0]!.province = "NE";
    nebraska.slips = nebraska.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => !["15", "16", "17"].includes(box))) }));
    for (const id of Object.keys(nebraska.answers.p1!)) if (/^ks[A-Z0-9]/.test(id)) delete nebraska.answers.p1![id];
    const elsewhere = new Evaluation(rules, nebraska).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).not.toContain("Kansas");
    expect(elsewhere.questions.filter((id) => /^ks[A-Z0-9]/.test(id))).toEqual([]);
  });

  it("shows the joint Form K-40 on the person preparing's return, with both spouses' amounts", () => {
    const [self, spouse] = new Evaluation(rules, golden("ks-joint-children")).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("K40")).map((each) => each.id)).toEqual(["K40.3", "K40.7", "K40.8", "K40.18", "K40.27", "K40.43", "K40.32"]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("K40"))).toEqual([]);
    // Each spouse is asked about their own forms and payments; the 529 contributions and the extension payment once, of the
    // person preparing.
    expect(kansasQuestions(golden("ks-joint-children"), "p1")).toEqual(expect.arrayContaining(["ksKpersContributions", "ksEstimatedPayments", "ks529", "ksExtensionPayment", "ksOtherAdditions"]));
    expect(kansasQuestions(golden("ks-joint-children"), "p2")).toEqual(expect.arrayContaining(["ksKpersContributions", "ksEstimatedPayments", "ksOtherAdditions"]));
    expect(kansasQuestions(golden("ks-joint-children"), "p2")).not.toContain("ks529");
    expect(kansasQuestions(golden("ks-joint-children"), "p2")).not.toContain("ksExtensionPayment");
  });

  it("adds the spouse's own Schedule S amounts and estimated payments to the joint Form K-40", () => {
    // The spouse's other states' bond interest (A1), KPERS contributions (A2), Treasury interest and a fund's U.S.
    // obligation dividends (A12), exempt retirement pay (A14) and estimated payments (line 20): each added once to the
    // person preparing's, which has $1,000 of estimated payments of its own.
    const spouse = changed("ks-joint-children", {
      answers: {
        p2: {
          ...{ hasInterest: true, hasDividends: true, hasPension: true, ksOtherStateInterest: "200", ksKpersContributions: "300" },
          ...{ ksUsObligationDividends: "100", ksExemptRetirement: "1000", ksEstimatedPayments: "400" },
        },
      },
      add: [
        { id: "p2-int-0", person: "p2", type: "INT", issuer: "Treasury Direct", boxes: { "1": "0", "3": "500", "8": "250" } },
        { id: "p2-div-0", person: "p2", type: "DIV", issuer: "Bond Fund", boxes: { "1A": "150" } },
        { id: "p2-r-0", person: "p2", type: "R", issuer: "Federal Annuity", boxes: { "1": "2000", "2A": "2000", "7A": "7" } },
      ],
    });
    expect(lines(spouse, ["KSS.A1", "KSS.A2", "KSS.A12", "KSS.A14", "K40.20"])).toEqual(["200", "300", "600", "1000", "1400"]);
    expect(lines(spouse, ["KSS.A1", "KSS.A2", "KSS.A12", "KSS.A14", "K40.20"], "p2")).toEqual(["0", "0", "0", "0", "0"]);
  });

  it("asks about bond interest, fund dividends, retirement pay and a separate spouse only when they can matter", () => {
    const asked = kansasQuestions(golden("ks-single"));
    for (const id of ["ksOtherStateInterest", "ksUsObligationDividends", "ksExemptRetirement", "ksSpouseItemizes", "ksSpouseSsn"]) expect(asked, id).not.toContain(id);
    expect(kansasQuestions(golden("ks-senior-blind"))).toContain("ksOtherStateInterest");
    expect(kansasQuestions(golden("ks-military-retiree"))).toContain("ksExemptRetirement");
    expect(kansasQuestions(golden("ks-separate-spouse-not-in-taxi"))).toContain("ksSpouseItemizes");
    // Both separate returns in Taxi choose together: neither is asked how the other files.
    expect(kansasQuestions(golden("ks-separate-itemize-together"), "p1")).not.toContain("ksSpouseItemizes");
    // Asked with the spouse's return in Taxi in another state (it may still be required: Kansas-source income), and of a
    // head of household only through a nonresident-alien spouse; not of one considered unmarried under IRC 7703(b).
    expect(kansasQuestions(golden("ks-separate-spouse-in-missouri"))).toContain("ksSpouseItemizes");
    expect(kansasQuestions(hohNraSpouse())).toContain("ksSpouseItemizes");
    expect(kansasQuestions(changed("ks-married-hoh", { answers: { p1: HOH_ITEMS } }))).not.toContain("ksSpouseItemizes");
    // The spouse's social security number, only where a Kansas credit would be more than 0.
    expect(kansasQuestions(golden("ks-separate-spouse-not-in-taxi"))).not.toContain("ksSpouseSsn");
    expect(kansasQuestions(golden("ks-separate-spouse-no-ssn"))).toContain("ksSpouseSsn");
  });

  it("subtracts a fund's dividends from U.S. government obligations with the Treasury interest, at most the ordinary dividends", () => {
    const fund = changed("ks-single", {
      answers: { p1: { hasDividends: true, ksUsObligationDividends: "900" } },
      add: [{ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Treasury Fund", boxes: { "1A": "600" } }],
    });
    expect(kansasQuestions(fund)).toContain("ksUsObligationDividends");
    // ks-single has no Treasury interest: the fund's $600 (its $900 is more than its ordinary dividends).
    expect(lines(fund, ["KSR.ownUsDividends", "KSS.A12"])).toEqual(["600", "600"]);
  });

  describe("asks for the return as K.S.A. 79-3220(a)(1) does", () => {
    it("when gross income exceeds the standard deduction and the exemptions, not when it equals them (head of household, $17,660)", () => {
      expect(lines(golden("ks-filing-threshold-at"), ["KSR.grossIncome", "KSR.threshold", "KSR.kansasRequired", "KSR.federalRequired", "KSR.required"])).toEqual(["17660", "17660", "0", "0", "0"]);
      expect(lines(golden("ks-filing-threshold-over"), ["KSR.grossIncome", "KSR.kansasRequired", "KSR.required"])).toEqual(["17661", "1", "1"]);
    });

    it("when a federal return is required: married filing separately from $5 of gross income (Chart A)", () => {
      expect(lines(golden("ks-separate-low-income"), ["KSR.kansasRequired", "KSR.federalRequired", "KSR.required"])).toEqual(["0", "1", "1"]);
      expect(lines(golden("ks-separate-low-income"), ["KSR.kansasRequired", "KSR.federalRequired", "KSR.required"], "p2")).toEqual(["0", "1", "1"]);
      const tiny = (amount: string) => {
        const input = golden("ks-separate-low-income");
        input.slips = input.slips.map((slip) => (slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "1": amount, "5": amount, "16": amount, "2": "0", "4": "0", "6": "0", "17": "0" } } : slip));
        return input;
      };
      expect(line(tiny("4"), "KSR.federalRequired")).toBe("0");
      expect(line(tiny("5"), "KSR.federalRequired")).toBe("1");
    });

    it("for someone who can be claimed, by Chart B: gross income over the larger of $1,350 and earned income plus $450", () => {
      expect(lines(golden("ks-dependent-student"), ["KSR.kansasRequired", "KSR.federalRequired", "KSR.required"])).toEqual(["0", "0", "0"]);
      // $3,000 of wages: gross income over $3,450 asks for the return, though it is far under Kansas's $12,765.
      const interest = (amount: string) =>
        changed("ks-dependent-student", { answers: { p1: { hasInterest: true } }, add: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Bank", boxes: { "1": amount } }] });
      expect(lines(interest("450"), ["KSR.grossIncome", "KSR.federalRequired", "KSR.required"])).toEqual(["3450", "0", "0"]);
      expect(lines(interest("451"), ["KSR.grossIncome", "KSR.kansasRequired", "KSR.federalRequired", "KSR.required"])).toEqual(["3451", "0", "1", "1"]);
      // Not claimable, the same income is under Chart A's $16,100.
      const notClaimable = interest("451");
      notClaimable.answers.p1 = { ...notClaimable.answers.p1, canBeClaimed: false, claimedAsDependent: false };
      expect(line(notClaimable, "KSR.federalRequired")).toBe("0");
    });

    it("counting a W-2 pension from a nonqualified plan (Schedule 1, line 8t) in gross income", () => {
      // A single 60-year-old whose $15,000 W-2 is all a nonqualified plan's pension (box 11): gross income $15,000, over
      // Kansas's $12,765, though no federal return is required.
      const pension = changed("ks-low-income", {
        slips: [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Mill", boxes: { "1": "15000", "2": "0", "11": "15000", NQ: "15000", "15": "KS", "16": "15000", "17": "600" } }],
      });
      pension.people[0]!.birthDate = "1966-05-05";
      expect(lines(pension, ["S1.8t", "KSR.grossIncome", "KSR.kansasRequired", "KSR.federalRequired", "KSR.required", "K40.8", "K40.43"])).toEqual(["15000", "15000", "1", "0", "1", "116", "484"]);
    });

    it("for someone who can be claimed filing jointly, by no Chart B row: not required where no Kansas tax could be due, refused (R-KS7) where it could", () => {
      // $16,000 of wages and $300 of interest: gross income $16,300, under Kansas's joint $26,560 and Chart A's $32,200,
      // which Chart B, a row for one person, doesn't replace (26 U.S.C. 6012(a)(1)(A)): no tax either way, so not
      // required and nothing refused (SUG-12740 §2.3).
      const claimable = changed("ks-bracket-joint-46000", {
        answers: { p1: { canBeClaimed: true, claimedAsDependent: false, hasInterest: true } },
        slips: [
          { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Cafe", boxes: { "1": "16000", "2": "0", "4": "0", "5": "16000", "6": "0", "15": "KS", "16": "16000", "17": "0" } },
          { id: "p1-int-0", person: "p1", type: "INT", issuer: "Bank", boxes: { "1": "300" } },
        ],
      });
      claimable.answers.p2 = { ...claimable.answers.p2, hasWages: false };
      expect(lines(claimable, ["US.claimable", "KSR.grossIncome", "KSR.kansasRequired", "KSR.stake", "KSR.federalRequired", "KSR.required", "K40.8"])).toEqual(["1", "16300", "0", "0", "0", "0", "0"]);
      expect(unhandled(claimable)).toEqual([]);
      expect(requirementQuestions(claimable)).toEqual([]);
      // With $12,000 of KPERS contributions Kansas AGI is $28,300 and the form would show tax: whether a federal return is
      // required can't be told, so the return is refused, as in ks-joint-claimable-refused.
      const taxed = changed("ks-bracket-joint-46000", { answers: { p1: { ...claimable.answers.p1, ksKpersContributions: "12000", ksFederalOtherTest: false } }, slips: claimable.slips });
      taxed.answers.p2 = claimable.answers.p2;
      expect(lines(taxed, ["KSR.stake", "KSR.required", "K40.8"])).toEqual(["1", "0", null]);
      expect(unhandled(taxed)).toEqual([R_KS7.joint]);
    });

    it("by Chart B's married rows: $1,650 a box, and gross income of $5 or more when the spouse files separately and itemizes (SUG-12461 F27)", () => {
      expect(lines(golden("ks-married-dependant-spouse-itemizes"), ["KSR.spouseItemizesFederal", "KSR.requiredByFacts", "KSR.required", "K40.8"])).toEqual(["1", "1", "1", "12"]);
      expect(lines(golden("ks-married-dependant-spouse-standard"), ["KSR.spouseItemizesFederal", "KSR.requiredByFacts", "KSR.required", "K40.8"])).toEqual(["0", "0", "0", "0"]);
      // $3,200 of pension at 65: over the married row's $3,000 ($1,350 and $1,650), under the single row's $3,400.
      expect(lines(golden("ks-married-dependant-65-pension"), ["KSR.unearned", "US.ownBoxes", "KSR.requiredByFacts"])).toEqual(["3200", "1", "1"]);
      // The single rows count each box at $2,050: $3,400 of unearned income with one box isn't over it.
      expect(lines(golden("ks-dependent-blind-unearned"), ["KSR.unearned", "US.ownBoxes", "KSR.requiredByFacts", "K40.8"])).toEqual(["3400", "1", "0", "0"]);
      // Both separate returns in Taxi: the dependant spouse is required, so bound to the other's itemizing.
      expect(lines(golden("ks-separate-both-married-dependant-bound"), ["KSR.required", "KSR.together", "KSR.itemizes", "K40.8"])).toEqual(["1", "1", "1", "225"]);
    });

    it("with $400 or more of net earnings from self-employment (Chart C)", () => {
      const business = (amount: string) =>
        changed("ks-dependent-student", {
          answers: {
            p1: {
              ...{ hasSelfEmployment: true, businessIncome: "0", businessExtras: "none", businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0" },
              ...{ businessAdvertising: "0", businessContractLabor: "0", businessInsurance: "0", businessProfessional: "0", businessRent: "0", businessTravel: "0", businessOtherExpenses: "0", notaryFees: false },
            },
          },
          add: [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Tutoring", boxes: { "1A": amount } }],
        });
      // $430 of profit is $397.11 of net earnings (92.35%), under $400; $440 is $406.34.
      expect(lines(business("430"), ["SE.4a", "KSR.federalRequired"])).toEqual(["397.11", "0"]);
      expect(lines(business("440"), ["SE.4a", "KSR.federalRequired", "KSR.required"])).toEqual(["406.34", "1", "1"]);
    });
  });

  describe("works out the tax", () => {
    it("by the statute's 5.2% under the tax table's first row, and from the table's row's middle from $26", () => {
      // ks-low-income's single filer: $12,765 of standard deduction and exemption, so taxable income is wages less that.
      expect(lines(wages(12774), ["K40.7", "KSR.tax"])).toEqual(["9", "0"]);
      expect(lines(wages(12775), ["K40.7", "KSR.tax"])).toEqual(["10", "1"]);
      expect(lines(wages(12790), ["K40.7", "KSR.tax"])).toEqual(["25", "1"]);
      // $26 is the table's first row, $26 to $50: 5.2% of its middle, $38, is $1.98, so $2 (the statute's 5.2% of $26 is $1).
      expect(lines(wages(12791), ["K40.7", "KSR.tax"])).toEqual(["26", "2"]);
      expect(lines(wages(12815), ["K40.7", "KSR.tax"])).toEqual(["50", "2"]);
      // $51 to $100: 5.2% of $75.50 is $3.93, so $4.
      expect(lines(wages(12816), ["K40.7", "KSR.tax"])).toEqual(["51", "4"]);
    });

    it("from the table at $100,000 and the worksheet above it", () => {
      // $100,000: the row $99,951 to $100,000, middle $99,975.50: $1,196 + 5.58% of $76,975.50 = $5,491.23.
      expect(lines(golden("ks-tax-table-100000"), ["K40.7", "K40.8"])).toEqual(["100000", "5491"]);
      // $100,010: 5.58% less $87 = $5,493.56, so $5,494 (the worksheet's $87, not the statute's $87.40).
      expect(lines(golden("ks-tax-worksheet-single"), ["K40.7", "K40.8"])).toEqual(["100010", "5494"]);
      // Joint, $100,007: 5.58% less $175 = $5,405.39.
      expect(lines(golden("ks-tax-worksheet-joint"), ["K40.7", "K40.8"])).toEqual(["100007", "5405"]);
    });
  });

  describe("files separate returns with one method for both spouses", () => {
    it("with both returns in Taxi, the method that leaves less Kansas tax on the two together", () => {
      const input = golden("ks-separate-itemize-together");
      // Itemizing saves the first spouse $551 and costs the second, who has nothing to itemize, $229: both itemize.
      expect(lines(input, ["KSR.costStandard", "KSR.costItemized", "KSR.itemizes", "K40.4"])).toEqual(["6984", "6433", "1", "14000"]);
      expect(lines(input, ["KSR.costStandard", "KSR.costItemized", "KSR.itemizes", "K40.4"], "p2")).toEqual(["2073", "2302", "1", "0"]);
    });

    it("the standard deduction on a tie", () => {
      // ks-separate-low-income's spouses owe no Kansas tax either way: the first's $6,000 of Kansas itemized deductions,
      // more than the $4,120 standard deduction, change nothing, so both take the standard deduction.
      const input = changed("ks-separate-low-income", {
        answers: { p1: { hasItemized: true, itemRealEstateTax: "6000", itemizedNotTaken: "no", ...{ itemMedical: "0", itemStateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" } } },
      });
      expect(lines(input, ["KSA.14", "KSR.standard", "KSR.costStandard", "KSR.costItemized", "KSR.itemizes"])).toEqual(["6000", "4120", "0", "0", "0"]);
      expect(line(input, "KSR.itemizes", "p2")).toBe("0");
    });

    it("with the spouse's return elsewhere and required, the spouse's method", () => {
      expect(lines(golden("ks-separate-spouse-not-in-taxi"), ["KSR.spouseInTaxi", "KSR.itemizes", "K40.4"])).toEqual(["0", "0", "4820"]);
      expect(lines(golden("ks-separate-spouse-itemizes"), ["KSR.spouseInTaxi", "KSR.itemizes", "K40.4"])).toEqual(["0", "1", "1500"]);
      // The same return with the spouse taking the standard deduction: the standard deduction ($4,120 and $700 for one box,
      // as in ks-separate-spouse-not-in-taxi), though it itemizes federally.
      expect(lines(changed("ks-separate-spouse-itemizes", { answers: { p1: { ksSpouseItemizes: "standard" } } }), ["KSR.itemizes", "K40.4"])).toEqual(["0", "4820"]);
    });

    it("with the spouse not required to file a Kansas return, whichever deducts more (K.S.A. 79-32,115(g): \"if both are required\")", () => {
      // The spouse lives in Missouri, and isn't required to file a Kansas return: the $14,000 of Kansas itemized deductions.
      expect(lines(golden("ks-separate-spouse-in-missouri"), ["KSR.spouseInTaxi", "KSR.itemizes", "K40.4", "K40.8"])).toEqual(["0", "1", "14000", "6433"]);
      // Required, and taking the standard deduction: $4,120, and $551 more tax.
      const standard = changed("ks-separate-spouse-in-missouri", { answers: { p1: { ksSpouseItemizes: "standard" } } });
      expect(lines(standard, ["KSR.itemizes", "K40.4", "K40.8"])).toEqual(["0", "4120", "6984"]);
      // Not required, where the standard deduction is more: the standard deduction, not the spouse's method.
      expect(lines(changed("ks-separate-spouse-itemizes", { answers: { p1: { ksSpouseItemizes: "no" } } }), ["KSR.itemizes", "K40.4"])).toEqual(["0", "4820"]);
      // Unanswered, the lines it decides wait for it.
      const unanswered = golden("ks-separate-spouse-in-missouri");
      delete unanswered.answers.p1!.ksSpouseItemizes;
      expect(person(unanswered).missing.map((each) => each.question)).toContain("ksSpouseItemizes");
      expect(line(unanswered, "K40.4")).toBeNull();
    });

    it("binds a head of household only through a nonresident-alien spouse, who is still married, as a separate filer", () => {
      expect(lines(hohNraSpouse(), ["US.hoh", "US.livingApart", "US.marriedNotJoint", "KSA.14", "KSR.standard"])).toEqual(["1", "0", "1", "9000", "6180"]);
      expect(lines(hohNraSpouse({ ksSpouseItemizes: "no" }), ["KSR.itemizes", "K40.4"])).toEqual(["1", "9000"]);
      expect(lines(hohNraSpouse({ ksSpouseItemizes: "itemizes" }), ["KSR.itemizes", "K40.4"])).toEqual(["1", "9000"]);
      expect(lines(hohNraSpouse({ ksSpouseItemizes: "standard" }), ["KSR.itemizes", "K40.4"])).toEqual(["0", "6180"]);
      // "No" takes the larger, which is the standard deduction with $500 of real estate tax; "itemizes" doesn't.
      const small = { itemRealEstateTax: "500" };
      expect(lines(hohNraSpouse({ ...small, ksSpouseItemizes: "no" }), ["KSA.14", "KSR.itemizes", "K40.4"])).toEqual(["500", "0", "6180"]);
      expect(lines(hohNraSpouse({ ...small, ksSpouseItemizes: "itemizes" }), ["KSR.itemizes", "K40.4"])).toEqual(["1", "500"]);
      // One Kansas doesn't require ($17,000 of wages, under head of household's $17,660 and Chart A's $24,150) isn't bound
      // ("if both are required"): the larger, unasked, and nothing refused.
      // Itemizing would leave tax, so Kansas's requirement could change line 8, and the federal requirement's questions are
      // asked first.
      const notRequired = changed("ks-married-hoh", {
        answers: { p1: { livedApartLastSixMonths: false, spouseNonresidentAlien: true, legalSeparationApart: false, ...HOH_ITEMS, ...small, ksSpouseItemizes: "itemizes", ksFederalOtherTest: false, ksExcludedHomeSale: false } },
        slips: golden("ks-married-hoh").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "17000", "5": "17000", "16": "17000" } } : slip)),
      });
      expect(lines(notRequired, ["US.marriedNotJoint", "KSR.stake", "KSR.required", "KSR.itemizes", "K40.4", "K40.7", "KSSCOPE.requirement"])).toEqual(["1", "1", "0", "0", "6180", "0", "0"]);
      expect(kansasQuestions(notRequired)).not.toContain("ksSpouseItemizes");
      expect(requirementQuestions(notRequired)).toEqual(["ksFederalOtherTest", "ksExcludedHomeSale"]);
      expect(unhandled(notRequired)).toEqual([]);
      // Considered unmarried under IRC 7703(b) (ks-married-hoh lived apart from the spouse): the larger, unasked.
      expect(lines(changed("ks-married-hoh", { answers: { p1: { ...HOH_ITEMS, ksSpouseItemizes: "standard" } } }), ["US.livingApart", "KSR.itemizes", "K40.4"])).toEqual(["1", "1", "9000"]);
    });

    it("asks and refuses nothing where Kansas's requirement can't change line 8 on a separate return: the spouse a 7703(b) head of household in this year, or the spouse's Kansas tax $0 either way", () => {
      // Cal of ks-separate-spouse-hoh-apart-standard, claimable, with $12,000 of wages: $0 with the standard deduction, more
      // itemizing $0. Tess, a head of household under IRC 7703(b), unbinds Cal's method (KSR.unbound), so line 8 can only
      // be the larger deduction's: $0, whether Kansas requires Cal's return or not.
      const cal = golden("ks-separate-spouse-hoh-apart-standard");
      cal.answers.p2 = { ...cal.answers.p2, canBeClaimed: true, hasItemized: false };
      cal.slips = cal.slips.map((slip) =>
        slip.person === "p2" ? { ...slip, boxes: { "1": "12000", "2": "0", "4": "744", "5": "12000", "6": "174", "15": "KS", "16": "12000", "17": "360" } } : slip,
      );
      expect(lines(cal, ["KSR.taxStandard", "KSR.stake", "KSR.required", "K40.8", "K40.43"], "p2")).toEqual(["0", "0", "0", "0", "360"]);
      expect(Number(line(cal, "KSR.taxItemized", "p2"))).toBeGreaterThan(0);
      expect(requirementQuestions(cal, "p2")).toEqual([]);
      // Sam of ks-separate-both-married-dependant-bound without the KPERS contributions ($0 with the standard deduction,
      // more itemizing $0), and Ana with $8,000 of wages and nothing to itemize, whose Kansas tax is $0 either way: choosing
      // together comes down to Sam's own lower cost, so Sam's line 8 is $0 whether Kansas requires the return or not.
      const sam = changed("ks-separate-both-married-dependant-bound", {
        answers: { p1: { ksKpersContributions: "0" }, p2: { hasItemized: false } },
        slips: golden("ks-separate-both-married-dependant-bound").slips.flatMap((slip) =>
          slip.person !== "p2" ? [slip] : slip.type === "W2" ? [{ ...slip, boxes: { "1": "8000", "2": "0", "4": "496", "5": "8000", "6": "116", "15": "KS", "16": "8000", "17": "200" } }] : [],
        ),
      });
      expect(lines(sam, ["KSR.taxStandard", "KSR.stake", "KSR.required", "K40.8", "K40.43"])).toEqual(["0", "0", "0", "0", "360"]);
      expect(Number(line(sam, "KSR.taxItemized"))).toBeGreaterThan(0);
      expect(lines(sam, ["KSR.taxStandard", "KSR.taxItemized"], "p2")).toEqual(["0", "0"]);
      expect(requirementQuestions(sam)).toEqual([]);
    });

    it("takes the larger where the spouse, whose return isn't here, files as a head of household considered unmarried (IRC 7703(b); SUG-12482 F3)", () => {
      // ks-separate-spouse-in-missouri's filer, the spouse's return not in Taxi: "No" and the fourth answer take the $14,000
      // Kansas Schedule A gives, "standard" the $4,120.
      const elsewhere = (answer: string) => {
        const input = golden("ks-separate-spouse-in-missouri");
        input.people = input.people.filter((each) => each.id === "p1");
        input.slips = input.slips.filter((slip) => slip.person === "p1");
        delete input.answers.p2;
        input.answers.p1 = { ...input.answers.p1, spouseNonresidentAlien: false, separateSpouseBoxes: false, ksSpouseItemizes: answer };
        return input;
      };
      expect(kansasQuestions(elsewhere("headOfHousehold"))).toContain("ksSpouseItemizes");
      expect(lines(elsewhere("headOfHousehold"), ["KSR.spouseInTaxi", "KSR.required", "KSR.itemizes", "K40.4", "K40.8"])).toEqual(["0", "1", "1", "14000", "6433"]);
      expect(lines(elsewhere("no"), ["KSR.itemizes", "K40.4", "K40.8"])).toEqual(["1", "14000", "6433"]);
      expect(lines(elsewhere("standard"), ["KSR.itemizes", "K40.4", "K40.8"])).toEqual(["0", "4120", "6984"]);
      expect(unhandled(elsewhere("headOfHousehold"))).toEqual([]);
      // Refused where the answers show the spouse can't be one: their return is in this year (married filing separately).
      const inTaxi = changed("ks-separate-spouse-in-missouri", { answers: { p1: { ksSpouseItemizes: "headOfHousehold" } } });
      expect(unhandled(inTaxi)).toEqual([
        "Your spouse's return in this year is married filing separately, so they aren't a head of household considered unmarried under IRC 7703(b): choose another answer to whether your spouse is required to file a Kansas return, on Deductions",
      ]);
      expect(line(inTaxi, "K40.8")).toBeNull();
      // Or they were a nonresident alien (IRC 2(b)(3)(A)), as a head of household only through them answered.
      const nra = hohNraSpouse({ ksSpouseItemizes: "headOfHousehold" });
      expect(unhandled(nra)).toEqual([
        "Your spouse was a nonresident alien, who can't file as head of household (IRC 2(b)(3)(A)), so they aren't one considered unmarried under IRC 7703(b): choose another answer to whether your spouse is required to file a Kansas return, on Deductions",
      ]);
      expect(blockers(nra).p1).toHaveLength(1);
      // Kansas only: the federal lines are the same whichever answer.
      const federal = lines(elsewhere("headOfHousehold"), ["F1040.12e", "F1040.24"]);
      expect(federal).not.toContain(null);
      expect(federal).toEqual(lines(elsewhere("standard"), ["F1040.12e", "F1040.24"]));
      // The answer's words, and the help's: a head of household only through a nonresident-alien spouse doesn't count.
      const question = rules.questions.get("ksSpouseItemizes")!;
      expect(question.options).toEqual(["no", "itemizes", "standard", "headOfHousehold"]);
      expect(question.optionLabels?.headOfHousehold).toBe("My spouse files as head of household, considered unmarried under IRC 7703(b) (we lived apart for the last 6 months of 2026)");
      expect((question.help ?? "").replace(/\s+/g, " ")).toContain("A head of household only because their spouse was a nonresident alien doesn't count.");
    });
  });

  describe("owes no Kansas tax where Kansas doesn't require the return (K.S.A. 79-3220(a)(1); SUG-12482 Q1)", () => {
    it("prints line 8 as $0, refunds what was withheld, and says why on the worksheet", () => {
      // SUG-12466's case: $12,000 of wages and $1,500 of KPERS contributions, the form's arithmetic $38 of tax.
      const input = golden("ks-not-required-no-tax");
      expect(lines(input, ["KSR.required", "K40.7", "KSR.tax", "K40.8", "K40.12", "K40.18", "K40.19", "K40.43", "KSR.notLiable"])).toEqual(["0", "735", "38", "0", "0", "0", "360", "360", "1"]);
      expect(unhandled(input)).toEqual([]);
      expect(blockers(input).p1).toEqual([]);
      expect(worksheet(input)).toContain(NOT_LIABLE);
      // print.ts's shared note: prepared all the same, to get the withholding back.
      expect(notesOf(rules, new Evaluation(rules, input), "p1", "finish").join("\n")).toContain("Kansas's filing requirement doesn't ask you to file Form K-40 for 2026: Taxi prepared it all the same");
      // Without the KPERS addition there's no tax to drop: no note.
      const noTax = changed("ks-not-required-no-tax", { answers: { p1: { ksKpersContributions: "0" } } });
      expect(lines(noTax, ["KSR.tax", "K40.8", "KSR.notLiable"])).toEqual(["0", "0", "0"]);
      expect(worksheet(noTax)).not.toContain(NOT_LIABLE);
      // Required: the tax stands, and no note.
      const over = golden("ks-kansas-test-over");
      expect(lines(over, ["KSR.required", "KSR.tax", "K40.8", "KSR.notLiable"])).toEqual(["1", "53", "53", "0"]);
      expect(worksheet(over)).not.toContain(NOT_LIABLE);
    });

    it("refunds all of the Kansas earned income tax credit, the excess over a liability of $0 (K.S.A. 79-32,205(b))", () => {
      // 17% of the federal $560: $95, all on line 22; the form's arithmetic would have spent $22 of it on line 17.
      expect(lines(golden("ks-eitc-not-required"), ["KSR.required", "KSR.tax", "KSEITC.2", "K40.16", "K40.17", "K40.22", "K40.43"])).toEqual(["0", "22", "95", "0", "0", "95", "461"]);
      expect(unhandled(golden("ks-eitc-not-required"))).toEqual([]);
    });

    it("by each test's edge, both ways", () => {
      const required = (name: string) => lines(golden(name), ["KSR.kansasRequired", "KSR.federalRequired", "KSR.required", "K40.8"]);
      // Kansas's own test is strict: at $12,765, not required.
      expect(required("ks-kansas-test-at")).toEqual(["0", "0", "0", "0"]);
      expect(required("ks-kansas-test-over")).toEqual(["1", "0", "1", "53"]);
      // Chart A, married filing separately: from $5.
      expect(required("ks-separate-chart-a-under")).toEqual(["0", "0", "0", "0"]);
      expect(required("ks-separate-chart-a-at")).toEqual(["0", "1", "1", "350"]);
      // Chart B, single: unearned income over $1,350.
      expect(required("ks-dependent-unearned-at")).toEqual(["0", "0", "0", "0"]);
      expect(required("ks-dependent-unearned-over")).toEqual(["0", "1", "1", "56"]);
      // Chart A's note ***: spouses apart at the end of the year, from $5.
      expect(required("ks-joint-apart-no")).toEqual(["0", "0", "0", "0"]);
      expect(required("ks-joint-apart-yes")).toEqual(["0", "1", "1", "22"]);
      // Chart C's other tests.
      expect(required("ks-federal-other-test-yes")).toEqual(["0", "1", "1", "38"]);
    });

    it("keeps IP26's threshold, and names the statute's own reading on the worksheet where it would change line 8", () => {
      const input = golden("ks-threshold-dependants-reading");
      expect(lines(input, ["KSR.grossIncome", "KSR.threshold", "KSR.thresholdStatute", "KSR.required", "K40.8", "KSR.thresholdReading"])).toEqual(["28000", "26560", "33520", "1", "129", "1"]);
      expect(worksheet(input)).toContain(THRESHOLD_READING);
      // A head of household with one dependant: the two readings are the same threshold, so no note.
      expect(lines(golden("ks-filing-threshold-at"), ["KSR.threshold", "KSR.thresholdStatute", "KSR.thresholdReading"])).toEqual(["17660", "17660", "0"]);
      expect(worksheet(golden("ks-not-required-no-tax"))).not.toContain(THRESHOLD_READING);
      // The same family without the other states' bond interest: the standard deduction leaves no tax, so line 8 is $0
      // by either reading, and the note doesn't say it would change.
      const noAdditions = changed("ks-threshold-dependants-reading", { answers: { p1: { ksOtherStateInterest: "0" } } });
      expect(lines(noAdditions, ["KSR.grossIncome", "KSR.threshold", "KSR.thresholdStatute", "KSR.required", "K40.8", "KSR.thresholdReading"])).toEqual(["28000", "26560", "33520", "1", "0", "0"]);
      expect(worksheet(noAdditions)).not.toContain(THRESHOLD_READING);
      // A married head of household through a nonresident-alien spouse, two children, $18,000, nothing to itemize: the
      // table requires the return and the statute's reading wouldn't, but "No" takes the larger deduction, which leaves
      // no tax, so line 8 is $0 by either reading and the note doesn't say it would change.
      const hohNoTax = changed("ks-married-hoh", {
        answers: { p1: { livedApartLastSixMonths: false, spouseNonresidentAlien: true, legalSeparationApart: false, ksSpouseItemizes: "no" } },
        slips: [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Cafe", boxes: { "1": "18000", "2": "0", "4": "1116", "5": "18000", "6": "261", "15": "KS", "16": "18000", "17": "400" } }],
      });
      expect(lines(hohNoTax, ["KSR.threshold", "KSR.thresholdStatute", "KSR.federalRequired", "KSR.required", "KSR.stake", "K40.8", "KSR.thresholdReading"])).toEqual(["17660", "19980", "0", "1", "1", "0", "0"]);
      expect(worksheet(hohNoTax)).not.toContain(THRESHOLD_READING);
    });
  });

  describe("asks what Taxi doesn't know of the federal requirement only where it can change line 8, in order", () => {
    it("whether the spouses lived apart at the end of the year: filing jointly, nobody claimable, gross income of $5 or more, not otherwise required, Kansas tax at stake", () => {
      expect(requirementQuestions(golden("ks-joint-apart-no"))).toEqual(["ksJointApartAtYearEnd", "ksFederalOtherTest", "ksExcludedHomeSale"]);
      expect(requirementQuestions(golden("ks-joint-apart-no"), "p2")).toEqual([]);
      // Unanswered, line 8 waits for it (no default), and nothing after it is asked yet.
      const unanswered = apartUnanswered();
      expect(person(unanswered).missing.map((each) => each.question)).toContain("ksJointApartAtYearEnd");
      expect(requirementQuestions(unanswered)).toEqual(["ksJointApartAtYearEnd"]);
      expect(line(unanswered, "K40.8")).toBeNull();
      // Not filing jointly.
      expect(requirementQuestions(golden("ks-not-required-no-tax"))).not.toContain("ksJointApartAtYearEnd");
      // Someone claimable (refused instead, R-KS7).
      expect(requirementQuestions(golden("ks-joint-claimable-refused"))).not.toContain("ksJointApartAtYearEnd");
      // Gross income under $5: only interest on other states' bonds, which Kansas adds.
      const noGross = changed("ks-joint-apart-no", {
        answers: { p1: { hasWages: false, hasInterest: true, ksKpersContributions: "0", ksOtherStateInterest: "30000" } },
        slips: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bond Fund", boxes: { "1": "0", "8": "30000" } }],
      });
      for (const id of REQUIREMENT_QUESTIONS) delete noGross.answers.p1![id];
      expect(lines(noGross, ["KSR.grossMost", "KSR.stake"])).toEqual(["0", "1"]);
      expect(requirementQuestions(noGross)).not.toContain("ksJointApartAtYearEnd");
      // Required by the facts: $1,000 of self-employment income ($400 or more of net earnings, Chart C).
      const business = apartUnanswered({
        ...{ hasSelfEmployment: true, businessIncome: "0", businessExtras: "none", businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0" },
        ...{ businessAdvertising: "0", businessContractLabor: "0", businessInsurance: "0", businessProfessional: "0", businessRent: "0", businessTravel: "0", businessOtherExpenses: "0", notaryFees: false },
      });
      business.slips.push({ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Example Tutoring", boxes: { "1A": "1000" } });
      expect(lines(business, ["KSR.requiredByFacts", "KSR.required"])).toEqual(["1", "1"]);
      expect(requirementQuestions(business)).toEqual([]);
      // Required by Kansas's own test: gross income over $26,560.
      expect(requirementQuestions(golden("ks-threshold-dependants-reading"))).toEqual([]);
      // No Kansas tax at stake: without the KPERS addition, Kansas AGI is under the threshold.
      const noStake = apartUnanswered({ ksKpersContributions: "0" });
      expect(lines(noStake, ["KSR.stake", "KSR.required", "K40.8"])).toEqual(["0", "0", "0"]);
      expect(requirementQuestions(noStake)).toEqual([]);
      // Gross income under $5 but for the sales, which could make it $5: asked, and a Yes can't tell, so R-KS7 refuses; a
      // No leaves Chart C's other tests to ask.
      const sales = changed("ks-joint-apart-no", {
        answers: { p1: { hasWages: false, hasInterest: true, hasBrokerSales: true, brokerBasisCorrection: false, ksKpersContributions: "0", ksOtherStateInterest: "30000" } },
        slips: [
          { id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bond Fund", boxes: { "1": "0", "8": "30000" } },
          { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { "1D": "500", "1E": "500", CAT: "A" } },
        ],
      });
      for (const id of REQUIREMENT_QUESTIONS) delete sales.answers.p1![id];
      expect(lines(sales, ["KSR.grossIncome", "KSR.grossMost", "KSR.stake"])).toEqual(["0", "500", "1"]);
      expect(requirementQuestions(sales)).toEqual(["ksJointApartAtYearEnd"]);
      const salesApart = changed("ks-joint-apart-no", { answers: { p1: { ...sales.answers.p1, ksJointApartAtYearEnd: true } }, slips: sales.slips });
      for (const id of ["ksFederalOtherTest", "ksExcludedHomeSale"]) delete salesApart.answers.p1![id];
      expect(requirementQuestions(salesApart)).toEqual(["ksJointApartAtYearEnd", "ksFederalOtherTest"]);
      salesApart.answers.p1!.ksFederalOtherTest = false;
      expect(lines(salesApart, ["KSR.federalRequired", "KSR.required", "K40.8"])).toEqual(["0", "0", null]);
      expect(unhandled(salesApart)).toEqual([R_KS7.sales]);
      expect(requirementQuestions(salesApart)).not.toContain("ksExcludedHomeSale");
      // Someone claimable: not asked, but Chart C's other tests are, which can require the return before it is refused.
      const claimable = golden("ks-joint-claimable-refused");
      delete claimable.answers.p1!.ksFederalOtherTest;
      expect(requirementQuestions(claimable)).toEqual(["ksFederalOtherTest"]);
      expect(line(claimable, "K40.8")).toBeNull();
      expect(unhandled(claimable)).toEqual([]);
      // Asked once, of the person preparing, for both, in the form of a yes/no about the couple.
      const question = rules.questions.get("ksJointApartAtYearEnd")!;
      expect([question.type, question.module, question.default, question.ask]).toEqual(["boolean", "about", undefined, "You and your spouse didn't live together at the end of 2026"]);
    });

    it("Chart C's other tests only while the return is still not required, and a Yes requires it", () => {
      // After a No to living apart; not after a Yes, which requires the return.
      expect(requirementQuestions(golden("ks-joint-apart-yes"))).toEqual(["ksJointApartAtYearEnd"]);
      expect(requirementQuestions(golden("ks-not-required-no-tax"))).toEqual(["ksFederalOtherTest", "ksExcludedHomeSale"]);
      expect(lines(golden("ks-federal-other-test-yes"), ["KSR.federalRequired", "KSR.required", "K40.8"])).toEqual(["1", "1", "38"]);
      // Not where the facts require a federal return, Kansas's test requires the return, or no Kansas tax is at stake.
      expect(requirementQuestions(golden("ks-separate-chart-a-at"))).toEqual([]);
      expect(requirementQuestions(golden("ks-kansas-test-over"))).toEqual([]);
      expect(requirementQuestions(golden("ks-single"))).toEqual([]);
      expect(requirementQuestions(changed("ks-not-required-no-tax", { answers: { p1: { ksKpersContributions: "0" } } }))).toEqual([]);
      const question = rules.questions.get("ksFederalOtherTest")!;
      expect([question.type, question.module, question.default]).toEqual(["boolean", "income", undefined]);
    });

    it("the excluded gain on a main home last, only where nothing else requires or refuses the return, and a Yes refuses", () => {
      expect(requirementQuestions(golden("ks-federal-other-test-yes"))).not.toContain("ksExcludedHomeSale");
      expect(requirementQuestions(golden("ks-joint-claimable-refused"))).not.toContain("ksExcludedHomeSale");
      expect(requirementQuestions(golden("ks-broker-sales-cant-tell-refused"))).not.toContain("ksExcludedHomeSale");
      expect(requirementQuestions(golden("ks-broker-sales-told"))).toContain("ksExcludedHomeSale");
      expect(unhandled(golden("ks-home-sale-refused"))).toEqual([R_KS7.home]);
      const question = rules.questions.get("ksExcludedHomeSale")!;
      expect([question.type, question.module, question.default]).toEqual(["boolean", "income", undefined]);
    });
  });

  describe("adds $2,320 for each disabled veteran and each certificate of stillbirth (Form K-40, page 1)", () => {
    it("on a joint return, for each spouse who is a disabled veteran and each certificate the couple had in the year", () => {
      const input = golden("ks-disabled-veteran-stillbirth");
      expect(lines(input, ["K40.veterans", "K40.veteransAmount", "K40.stillborn", "K40.stillbornAmount", "K40.exemptionsCount", "K40.5"])).toEqual([
        "1", "2320", "1", "2320", "4", "22960",
      ]);
      // Without them, the joint $18,320 alone.
      const neither = changed("ks-disabled-veteran-stillbirth", { answers: { p1: { ksStillbirths: "0" }, p2: { ksDisabledVeteran: false } } });
      expect(lines(neither, ["K40.veterans", "K40.stillborn", "K40.exemptionsCount", "K40.5"])).toEqual(["0", "0", "2", "18320"]);
      // Both spouses disabled veterans, and two certificates.
      const more = changed("ks-disabled-veteran-stillbirth", { answers: { p1: { ksDisabledVeteran: true, ksStillbirths: "2" } } });
      expect(lines(more, ["K40.veterans", "K40.veteransAmount", "K40.stillborn", "K40.stillbornAmount", "K40.exemptionsCount", "K40.5"])).toEqual([
        "2", "4640", "2", "4640", "6", "27600",
      ]);
    });

    it("asks each Kansas filer whether they are a disabled veteran, and the return's filer about certificates of stillbirth", () => {
      const input = golden("ks-disabled-veteran-stillbirth");
      expect(kansasQuestions(input, "p1")).toEqual(expect.arrayContaining(["ksDisabledVeteran", "ksStillbirths"]));
      expect(kansasQuestions(input, "p2")).toContain("ksDisabledVeteran");
      expect(kansasQuestions(input, "p2")).not.toContain("ksStillbirths");
      // Separate returns: each spouse about their own return, which alone counts their answers.
      const separate = changed("ks-separate", { answers: { p2: { ksDisabledVeteran: true, ksStillbirths: "1" } } });
      for (const personId of ["p1", "p2"]) expect(kansasQuestions(separate, personId), personId).toEqual(expect.arrayContaining(["ksDisabledVeteran", "ksStillbirths"]));
      expect(lines(separate, ["K40.veterans", "K40.stillborn", "K40.5"], "p1")).toEqual(["0", "0", "9160"]);
      expect(lines(separate, ["K40.veterans", "K40.stillborn", "K40.5"], "p2")).toEqual(["1", "1", "13800"]);
      // Not of someone with no Kansas return.
      expect(kansasQuestions(golden("va-single"))).toEqual([]);
      // In the form's own words, storing a Yes or No and a number of certificates, nothing else.
      const veteran = rules.questions.get("ksDisabledVeteran")!;
      const stillbirths = rules.questions.get("ksStillbirths")!;
      expect([veteran.type, veteran.module, veteran.default]).toEqual(["boolean", "about", false]);
      expect([stillbirths.type, stillbirths.module, stillbirths.default]).toEqual(["count", "about", "0"]);
      // The statute's test: honorably discharged (the VA also pays a discharge "other than dishonorable"), and the rate the VA
      // pays, which it pays below a 100% rating too (individual unemployability).
      expect(veteran.ask).toBe("You are an honorably discharged veteran receiving VA disability compensation at the 100% rate for a permanent service-connected disability");
      expect(stillbirths.ask).toMatch(/stillb/);
    });
  });

  describe("allows its credits only with the social security numbers K.S.A. 79-32,265 asks for", () => {
    it("none for an ITIN filer, a dependant with an ITIN, or a separate spouse without a number, and the worksheet says why", () => {
      for (const name of ["ks-itin-care-no-credit", "ks-eitc-child-itin", "ks-separate-spouse-no-ssn"]) {
        expect(lines(golden(name), ["KSR.credits", "K40.14", "K40.17", "K40.22", "KSR.noCredits"]), name).toEqual(["0", "0", "0", "0", "1"]);
        expect(kansasQuestions(golden(name)), name).not.toContain("ksSsnIssuedInYear");
      }
      expect(lines(golden("ks-single"), ["KSR.credits", "KSR.noCredits"])).toEqual(["1", "0"]);
    });

    it("asks whether a social security number was issued during the year only where a Kansas credit would be over 0, of a filer who has one", () => {
      // The care credit (line 14) and the earned income tax credit (lines 17 and 22).
      for (const name of ["ks-hoh-care", "ks-eic-family", "ks-low-income", "ks-married-hoh", "ks-eic-separate-separated"]) expect(kansasQuestions(golden(name)), name).toContain("ksSsnIssuedInYear");
      // No credit to allow: neither a care credit nor an earned income credit.
      for (const name of ["ks-single", "ks-joint-children", "ks-separate-spouse-not-in-taxi"]) expect(kansasQuestions(golden(name)), name).not.toContain("ksSsnIssuedInYear");
      // A care credit, but no Kansas tax for it to take on the method taken: ks-hoh-care with $150,000 of wages (no earned
      // income credit) and $137,000 of real estate tax, which Kansas takes in full, so Kansas Schedule A leaves no taxable
      // income though the standard deduction would.
      const itemizedAway = changed("ks-hoh-care", {
        answers: { p1: { ...HOH_ITEMS, itemRealEstateTax: "137000" } },
        slips: golden("ks-hoh-care").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "150000", "5": "150000", "16": "150000" } } : slip)),
      });
      expect(lines(itemizedAway, ["KSR.itemizes", "KSR.taxItemized", "F1040.27a", "K40.14"])).toEqual(["1", "0", "0", "0"]);
      expect(Number(line(itemizedAway, "KSR.careFull"))).toBeGreaterThan(0);
      expect(Number(line(itemizedAway, "KSR.taxStandard"))).toBeGreaterThan(0);
      expect(kansasQuestions(itemizedAway)).not.toContain("ksSsnIssuedInYear");
      // A separate return whose spouse isn't in Taxi, with a dependant who has an ITIN: no credit whatever the spouse's number,
      // so neither the spouse's number nor the year the filer's was issued is asked (ks-eic-separate-separated's daughter, and
      // a son with an ITIN).
      const itinChild = changed("ks-eic-separate-separated");
      itinChild.family.dependants = [
        ...itinChild.family.dependants!,
        { id: "d2", name: "Leo Lind", birthDate: "2019-05-02", answers: { relationship: "child", monthsWithYou: "12", hasSSN: false, dependantTin: "itin", paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } },
      ];
      expect(lines(itinChild, ["KSR.wouldCredit", "KSR.numbers", "KSR.credits"])).toEqual(["1", "0", "0"]);
      expect(kansasQuestions(itinChild)).not.toContain("ksSpouseSsn");
      expect(kansasQuestions(itinChild)).not.toContain("ksSsnIssuedInYear");
      // The same with $5,000 of real estate tax: the standard deduction, tax for the credit, and the question.
      const standard = changed("ks-hoh-care", {
        answers: { p1: { ...HOH_ITEMS, itemRealEstateTax: "5000" } },
        slips: golden("ks-hoh-care").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "150000", "5": "150000", "16": "150000" } } : slip)),
      });
      expect(line(standard, "KSR.itemizes")).toBe("0");
      expect(Number(line(standard, "K40.14"))).toBeGreaterThan(0);
      expect(kansasQuestions(standard)).toContain("ksSsnIssuedInYear");
      // An ITIN filer, or a return another number already bars (a dependant's ITIN, a separate spouse's none): not asked.
      for (const name of ["ks-itin", "ks-itin-care-no-credit", "ks-eitc-child-itin", "ks-separate-spouse-no-ssn"]) expect(kansasQuestions(golden(name)), name).not.toContain("ksSsnIssuedInYear");
      // Filing jointly, the spouse only when the person preparing's number was issued during the year: one of them is enough.
      const joint = golden("ks-joint-ssn-one-spouse-all-year");
      expect(kansasQuestions(joint, "p1")).toContain("ksSsnIssuedInYear");
      expect(kansasQuestions(joint, "p2")).not.toContain("ksSsnIssuedInYear");
      const swapped = changed("ks-joint-ssn-one-spouse-all-year", { answers: { p1: { ksSsnIssuedInYear: true }, p2: { ksSsnIssuedInYear: false } } });
      expect(kansasQuestions(swapped, "p2")).toContain("ksSsnIssuedInYear");
      // Its words are the statute's test, of a number the person has; it stores the Yes or No, never the number or a date.
      // A number issued after the year, by the due date of the return, counts for hasValidSSN, so the question covers it too.
      const question = rules.questions.get("ksSsnIssuedInYear")!;
      expect([question.type, question.identifier, question.default, question.ask]).toEqual(["boolean", true, false, "Your social security number was issued during or after 2026"]);
      expect(question.help).toContain("A number issued after 2026, before you file, wasn't had all year either: answer Yes.");
    });

    it("allows the credits to someone who had their number all year, or filing jointly to a couple one of whom had it, and says why when it doesn't", () => {
      // ks-ssn-issued-in-year's number was issued in June 2026: no credit, and the worksheet says why.
      expect(lines(golden("ks-ssn-issued-in-year"), ["KSR.credits", "KSEITC.2", "K40.17", "K40.22", "K40.43", "KSR.notAllYear", "KSR.noCredits"])).toEqual(["0", "0", "0", "0", "34", "1", "0"]);
      expect(worksheet(golden("ks-ssn-issued-in-year"))).toContain(NOT_ALL_YEAR);
      // The same person with it all year (ks-low-income's lines): $59 against the tax.
      const allYear = changed("ks-ssn-issued-in-year", { answers: { p1: { ksSsnIssuedInYear: false } } });
      expect(lines(allYear, ["KSR.credits", "K40.17", "K40.43", "KSR.notAllYear"])).toEqual(["1", "59", "93", "0"]);
      expect(worksheet(allYear)).not.toContain("your social security number was issued during or after 2026");
      // Filing jointly, the spouse's number issued in 2026 and the person preparing's had all year: allowed.
      expect(lines(golden("ks-joint-ssn-one-spouse-all-year"), ["KSR.credits", "K40.17", "K40.22", "K40.43"])).toEqual(["1", "241", "447", "1147"]);
      // Both issued in 2026: none.
      const both = changed("ks-joint-ssn-one-spouse-all-year", { answers: { p1: { ksSsnIssuedInYear: true } } });
      expect(lines(both, ["KSR.credits", "K40.17", "K40.22", "KSR.notAllYear"])).toEqual(["0", "0", "0", "1"]);
      expect(worksheet(both)).toContain(NOT_ALL_YEAR);
      // Married filing separately, the separate spouse's number doesn't save the filer's (the exception is a joint return's).
      expect(lines(changed("ks-eic-separate-separated", { answers: { p1: { ksSsnIssuedInYear: true } } }), ["KSR.credits", "K40.17"])).toEqual(["0", "0"]);
    });

    it("no longer refuses a credit for want of that answer (interim R-KS5): its 11 cases are worked out and print", () => {
      expect(rules.lines.has("KSSCOPE.ssnYear")).toBe(false);
      for (const name of R_KS5_CASES) {
        expect(unhandled(golden(name)), name).toEqual([]);
        expect(line(golden(name), "K40.8"), name).not.toBeNull();
        for (const each of Object.values(blockers(golden(name)))) expect(each, name).toEqual([]);
      }
      expect(lines(golden("ks-hoh-care"), ["K40.14", "K40.17", "K40.43"])).toEqual(["555", "314", "1078"]);
    });

    it("counts a married head of household's spouse only when they lived together (IRC 7703)", () => {
      // ks-married-hoh lived apart from the spouse: no spouse is asked about.
      expect(kansasQuestions(golden("ks-married-hoh"))).not.toContain("ksSpouseSsn");
      expect(line(golden("ks-married-hoh"), "KSR.spouseSsn")).toBe("1");
    });
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const single = "ks-single";
    const cases: [string, EngineInput, string][] = [
      [
        "other Kansas additions (R-KS1)",
        changed(single, { answers: { p1: { ksOtherAdditions: true } } }),
        "Kansas adds some amounts to your income on Schedule S that Taxi doesn't work out: a Kansas expensing recapture, gifts behind the low income student scholarship credit (Schedule K-70) or the community service contribution credit (Schedule K-60), business interest expense carried forward, withdrawals not used for their purpose from a first-time home buyer or adoption savings account or a 529 plan, a federal income tax refund, or a partnership's, S corporation's or trust's additions (Schedule S, lines A3 to A8)",
      ],
      [
        "other Kansas subtractions (R-KS2)",
        changed(single, { answers: { p1: { ksOtherSubtractions: true } } }),
        "Kansas subtracts some amounts from your income on Schedule S that Taxi doesn't work out: KPERS lump-sum distributions, an armed forces recruitment, sign-up or retention bonus, income under section 951A, disallowed business interest or meal expenses, contributions to an ABLE account or a first-time home buyer or adoption savings account, the Kansas expensing deduction, or the other subtractions of line A25, such as income earned on a reservation, organ donor expenses or a partnership's, S corporation's or trust's subtractions (Schedule S, lines A11 and A17 to A25)",
      ],
      [
        "other Kansas credits (R-KS3)",
        changed(single, { answers: { p1: { ksOtherCredits: true } } }),
        "Taxi works out Kansas's credit for child and dependent care expenses and its earned income tax credit only: the other credits of Form K-40 line 15 and their refundable parts on line 23 (such as the adoption credit, Schedule K-47, or the lockable gun and ammunition storage credit, Schedule K-102) aren't worked out",
      ],
      [
        "an earned income tax credit with Schedule 3-A's benefit taken back (R-KS4)",
        golden("ks-public-benefit-refused"),
        "Your federal return gives back refundable credits on Schedule 3-A (Form 1040 line 32b), and Kansas hasn't said whether its earned income tax credit (17% of the federal credit) starts from the credit before or after that: Taxi doesn't prepare this Kansas return yet",
      ],
      ["a joint return with someone who can be claimed, where Kansas tax could be due (R-KS7)", golden("ks-joint-claimable-refused"), R_KS7.joint],
      ["sales whose gains could require the return (R-KS7)", golden("ks-broker-sales-cant-tell-refused"), R_KS7.sales],
      ["a main home sold at an excluded gain (R-KS7)", golden("ks-home-sale-refused"), R_KS7.home],
      [
        "a part-year resident (the shared machinery, in Kansas's words)",
        changed(single, { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Kansas all of 2026: you file Form K-40 with Schedule S, Part B, which Taxi doesn't prepare",
      ],
      [
        "wages for another state (the shared machinery, in Kansas's words)",
        changed(single, { slips: golden(single).slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "MO" } } : slip)) }),
        "A form shows wages, or state tax withheld, for a state other than Kansas, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form K-40, line 13) on your Kansas return",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(line(input, "K40.8")).toBeNull();
        expect(blockers(input).p1).toContain(message);
      });
    }

    it("R-KS7 only where Kansas's requirement could change line 8, and the sales only where their gains could meet a test", () => {
      // Not prepared, so neither Finish nor the worksheet says Taxi prepared it all the same.
      for (const name of ["ks-joint-claimable-refused", "ks-broker-sales-cant-tell-refused", "ks-home-sale-refused"]) {
        const refused = golden(name);
        expect(lines(refused, ["KSR.required", "KSR.stake"]), name).toEqual(["0", "1"]);
        for (const where of ["finish", "worksheet"] as const) {
          expect(notesOf(rules, new Evaluation(rules, refused), "p1", where).join("\n"), `${name} ${where}`).not.toContain("Kansas's filing requirement doesn't ask you to file");
        }
      }
      // $700 of proceeds can't lift $12,000 of gross income past $12,765, or past Chart A's $16,100: worked out, line 8 $0.
      expect(lines(golden("ks-broker-sales-told"), ["KSR.saleGainMore", "KSR.grossMost", "KSR.required", "KSSCOPE.requirement", "K40.8"])).toEqual(["700", "12700", "0", "0", "0"]);
      expect(unhandled(golden("ks-broker-sales-told"))).toEqual([]);
      // The same $2,000 of proceeds with no Kansas tax at stake (no KPERS addition): nothing refused, nothing asked.
      const noStake = changed("ks-broker-sales-cant-tell-refused", { answers: { p1: { ksKpersContributions: "0" } } });
      expect(lines(noStake, ["KSR.stake", "KSR.required", "KSSCOPE.requirement", "K40.8"])).toEqual(["0", "0", "0", "0"]);
      expect(requirementQuestions(noStake)).toEqual([]);
      // Required (a Yes to Chart C's other tests): the tax stands, whatever the sales.
      const required = changed("ks-broker-sales-cant-tell-refused", { answers: { p1: { ksFederalOtherTest: true } } });
      expect(lines(required, ["KSR.required", "KSSCOPE.requirement", "K40.8"])).toEqual(["1", "0", "38"]);
      expect(unhandled(required)).toEqual([]);
    });

    it("R-KS4 only where Kansas allows its credits: not when the filer's number was issued during the year", () => {
      const refused = golden("ks-public-benefit-refused");
      expect(kansasQuestions(refused)).toContain("ksSsnIssuedInYear");
      const issued = changed("ks-public-benefit-refused", { answers: { p1: { ksSsnIssuedInYear: true } } });
      expect(lines(issued, ["KSR.credits", "KSSCOPE.publicBenefit", "K40.17", "K40.22"])).toEqual(["0", "0", "0", "0"]);
      expect(unhandled(issued)).toEqual([]);
    });

    it("a joint return with a spouse who lived in another state on December 31 (the shared machinery, in Kansas's words)", () => {
      const input = golden("ks-joint-children");
      input.people[1]!.province = "MO";
      expect(unhandled(input)).toContain(
        "One of you lived in another state on December 31: with a joint federal return, your Kansas return is then Form K-40 with Schedule S, Part B, or a return apart from your spouse's, which Taxi doesn't prepare",
      );
    });

    it("once per return: the spouse's Yes on a joint return, or both spouses', says it once, and the joint K-40 isn't printed", () => {
      const message = "Taxi works out Kansas's credit for child and dependent care expenses and its earned income tax credit only";
      const spouse = changed("ks-joint-children", { answers: { p2: { ksOtherCredits: true } } });
      expect(unhandled(spouse).filter((text) => text.startsWith(message))).toHaveLength(1);
      expect(line(spouse, "K40.8")).toBeNull();
      expect(blockers(spouse).p1!.filter((text) => text.startsWith(message))).toHaveLength(1);
      const both = changed("ks-joint-children", { answers: { p1: { ksOtherCredits: true }, p2: { ksOtherCredits: true } } });
      expect(unhandled(both).filter((text) => text.startsWith(message))).toHaveLength(1);
    });
  });

  it("asks each spouse their own estimated payments on a joint return, and says to enter a payment made together once", () => {
    // Line 20 adds the two answers (K40.20), so a payment entered by both would count twice.
    expect(rules.questions.get("ksEstimatedPayments")!.help).toMatch(/On a joint return, each of you enters your own; a payment you made together, only one of you\./);
  });

  it("takes a resident's income from Canada from federal AGI, and refuses Canada's tax the federal credit leaves unused", () => {
    // The gate's Yes and the Canadian income card (SUG-11455), with nothing in it but the amounts given.
    const card = (amounts: Record<string, string>) =>
      changed("ks-single", {
        answers: {
          p1: {
            ...{ hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false },
            ...{ canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0" },
            ...{ canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts },
          },
        },
      });
    const message = "Canada's tax on income from Canada isn't all used by the federal foreign tax credit: Kansas may credit the rest (Form K-40, line 13, the credit for taxes paid to other states, which counts a foreign country's), which Taxi doesn't work out";
    // Untaxed Canadian wages reach line 1 through federal AGI.
    const untaxed = card({ canadianWages: "6000" });
    expect(Number(line(untaxed, "K40.1")) - Number(line(golden("ks-single"), "K40.1"))).toBe(6000);
    expect(unhandled(untaxed)).toEqual([]);
    // Canada taxed them and the federal credit uses only part of it: Kansas may credit the rest (K.S.A. 79-32,111(a)).
    const taxed = card({ canadianWages: "50000", canadianWagesTax: "6500" });
    expect(Number(line(taxed, "F1116.35"))).toBeLessThan(6500);
    expect(unhandled(taxed)).toEqual([message]);
    expect(line(taxed, "K40.8")).toBeNull();
    expect(blockers(taxed).p1).toContain(message);
    // All of it used: nothing left to credit.
    const used = card({ canadianWages: "50000", canadianWagesTax: "100" });
    expect([line(used, "F1116.35"), unhandled(used)]).toEqual(["100", []]);
  });

  it("says on the worksheet where foreign tax on Forms 1099 the federal credit doesn't use could lower Kansas's tax (SUG-12511 L1)", () => {
    // ks-nqdc-pension-required's filer, owing no federal tax, with a fund's $400 of dividends and $40 of foreign tax: the
    // federal credit takes none of it, and Kansas has tax.
    const fund = (tax: string, input = golden("ks-nqdc-pension-required")) => {
      input.answers.p1 = { ...input.answers.p1, hasDividends: true, ksUsObligationDividends: "0" };
      input.slips = [...input.slips, { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example World Fund", boxes: { "1A": "400", "7": tax } }];
      return input;
    };
    expect(lines(fund("40"), ["US.foreignTax", "S3.1", "K40.8", "KSR.foreignTaxLeft"])).toEqual(["40", "0", "137", "1"]);
    expect(worksheet(fund("40"))).toContain(FOREIGN_TAX);
    expect(unhandled(fund("40"))).toEqual([]);
    // All of it used by the federal credit: ks-single owes federal tax.
    const used = fund("10", golden("ks-single"));
    expect(lines(used, ["US.foreignTax", "S3.1", "KSR.foreignTaxLeft"])).toEqual(["10", "10", "0"]);
    expect(worksheet(used)).not.toContain(FOREIGN_TAX);
    // Kansas doesn't require the return, so it has no tax a credit could lower.
    const notRequired = fund("40", golden("ks-not-required-no-tax"));
    expect(lines(notRequired, ["S3.1", "KSR.required", "K40.8", "KSR.foreignTaxLeft"])).toEqual(["0", "0", "0", "0"]);
    expect(worksheet(notRequired)).not.toContain(FOREIGN_TAX);
    // Without foreign tax, no note.
    expect(line(golden("ks-nqdc-pension-required"), "KSR.foreignTaxLeft")).toBe("0");
  });

  it("says a balance due or a refund under $5 needn't be paid or isn't sent", () => {
    // ks-single's $371 refund: $366 more of Kansas withholding is a $5 balance due... and $367, $4.
    const owing = (withheld: string) => changed("ks-single", { slips: golden("ks-single").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "17": withheld } } : slip)) });
    expect(lines(owing("1325"), ["K40.32", "KSR.small"])).toEqual(["4", "1"]);
    expect(lines(owing("1324"), ["K40.32", "KSR.small"])).toEqual(["5", "0"]);
    expect(lines(golden("ks-single"), ["K40.43", "KSR.small"])).toEqual(["371", "0"]);
  });

  it("leaves the first four letters of each last name, the SSNs and the dependants' dates of birth for the person", () => {
    const kansas = rules.states.find((state) => state.code === "KS")!;
    const [alone, joint] = [kansas.toDo.alone, kansas.toDo.joint].map((each) => each.replace(/\s+/g, " "));
    expect(alone).toContain("the first four letters of your last name in capitals, your social security number (or ITIN)");
    expect(alone).toContain("each dependant's date of birth and social security number (past the sixth, their names and relationships too, on a sheet you enclose)");
    expect(alone).toContain("the box authorizing KDOR to discuss your return with your preparer, if you want it");
    expect(joint).toContain("Then sign it (both of you, even if only one had income).");
    // The exemptions for a disabled veteran and a stillbirth are claimed (SUG-12598): nothing says Taxi leaves them out.
    expect(kansas.disclosures).not.toMatch(/veteran|stillb/i);
    expect(kansas.disclosures?.replace(/\s+/g, " ")).toContain("Your Kansas return leaves out points not reported on a Form 1098");
  });
});

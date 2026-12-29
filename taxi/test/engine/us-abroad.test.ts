import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// A U.S. citizen living in Canada (rules/us/2025/foreign.yaml): their Canadian income on the federal return in US
// dollars, no state return, the earned income credit only with a main home in the United States, and a spouse who
// isn't American making them "considered unmarried" for head of household.

const rules = rulesFor("us", 2025)!;

const NO = {
  hasWages: false,
  hasInterest: false,
  hasTipsOrOvertime: false,
  hasCarLoan: false,
  hasSelfEmployment: false,
  hasStudentLoan: false,
  paidForEducation: false,
  hasDividends: false,
  hasBrokerSales: false,
  hasLossCarryover: false,
  hasIraDistribution: false,
  hasPension: false,
  hasSocialSecurity: false,
  hasOtherIncome: false,
  medicaidWaiverPayments: false,
  otherSchedule2Tax: false,
  inmateWages: false,
  qualifiedOpportunityFund: false,
  hasOtherSales: false,
  hasOtherInterest: false,
  foreignTrust: false,
  nomineeAmounts: false,
  died: "no",
  digitalAssets: false,
  hasMarketplace: false,
  livedInCommunityState: false,
  spouseLivedInCommunityState: false,
  heldCommunityProperty: false,
  registeredPartnerInCommunityState: false,
  partnerNotMarried: false,
  earlierMarriageInCommunityState: false,
  hasHsa: false,
  hasIraContribution: false, hasRothContribution: false,
  hasItemized: false,
  canBeClaimed: false,
  isBlind: false,
  hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false,
  estimatedPayments: "0", extensionPayment: "0",
  qualifyingChildOfOther: "no",
  hasOtherForeignIncome: false,
  hasCanadianFunds: false,
  hasCanadianPension: false,
  hasForeignAccounts: false,
  hasForeignAssets8938: false,
  claimForeignExclusion: false,
};

/** Jordan, a U.S. citizen who lives in Canada, with Canadian wages and the answers given. */
function abroad(options: {
  answers?: Record<string, string | boolean>;
  married?: boolean;
  child?: boolean;
  state?: string;
  slips?: EngineInput["slips"];
}): EngineInput {
  return {
    country: "us",
    year: 2025,
    people: [{ id: "p1", name: "Jordan", role: "self", birthDate: "1988-02-02", province: options.state ?? "ABROAD", residentAllYear: true }],
    family: {
      maritalStatus: options.married ? "married" : "single",
      ...(options.married ? { filingStatus: "separate" } : {}),
      dependants: options.child
        ? [{ id: "d0", name: "Riley", birthDate: "2019-06-06", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } }]
        : [],
    },
    answers: {
      p1: {
        ...NO,
        hasCanadianIncome: true,
        canadianWages: "30000",
        canadianInterest: "200",
        canadianDividends: "500",
        canadianQualifiedDividends: "400",
        usHomeHalfYear: false,
        paidHalfOfHome: true,
        paidForCare: false,
        spouseItemizes: false,
        ...options.answers,
      },
    },
    slips: options.slips ?? [],
  };
}

const value = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString() ?? null;
const unhandled = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.unhandled.join(" ");
/** The refusal of a return with Form 1116 whose Form 6251 line 7 is more than line 10 (amt.yaml, F6251.8). */
const AMT_FORM_1116 =
  "With Form 1116, the alternative minimum tax foreign tax credit (Form 6251, line 8) is figured on a separate AMT Form 1116, which this app doesn't prepare: here Form 6251 line 7 is more than line 10";

describe("a U.S. citizen living in Canada", () => {
  it("puts Canadian wages on line 1a, and Canadian interest and dividends on lines 2b, 3a and 3b", () => {
    const input = abroad({});
    expect(["F1040.1a", "F1040.2b", "F1040.3a", "F1040.3b", "F1040.9"].map((id) => value(input, id))).toEqual(["30000", "200", "400", "500", "30700"]);
    // They are wages for an IRA and for the earned income tests too.
    expect(value(input, "US.ownCompensation")).toBe("30000");
    expect(value(input, "US.earnedIncome")).toBe("30000");
  });

  it("files no state return, and asks the income from Canada only of someone living outside the United States", () => {
    expect(value(abroad({}), "CAL.files")).toBe("0");
    expect(value(abroad({}), "NYS.files")).toBe("0");
    const inFlorida = new Evaluation(rules, abroad({ state: "FL" })).result().people[0]!;
    expect(inFlorida.questions).not.toContain("hasCanadianIncome");
    expect(new Evaluation(rules, abroad({ state: "FL" })).line("p1", "F1040.1a").value?.toString()).toBe("0");
    const living = new Evaluation(rules, abroad({})).result().people[0]!;
    expect(living.questions).toEqual(expect.arrayContaining(["hasCanadianIncome", "canadianWages", "hasCanadianFunds", "hasForeignAccounts", "hasForeignAssets8938"]));
  });

  it("gives the earned income credit only with a main home in the United States for more than half of 2025", () => {
    const low = { canadianWages: "12000", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0" };
    // A child counts for the credit only with more than half of 2025 with you in the United States (SUG-8925 §B7): asked
    // of someone living abroad at some time in the year, whatever their main home, as a child born, who died, or adopted
    // or placed in the year counts by the time they were alive, or since (SUG-11452).
    const noHome = abroad({ child: true, answers: low });
    expect(new Evaluation(rules, noHome).result().dependants[0]!.missing.map((item) => item.question)).toEqual(["monthsWithYouInUS"]);
    noHome.family.dependants[0]!.answers!.monthsWithYouInUS = "0";
    expect(value(noHome, "F1040.27a")).toBe("0");
    const inUS = (months: string) => {
      const input = abroad({ child: true, answers: { ...low, usHomeHalfYear: true } });
      input.family.dependants[0]!.answers!.monthsWithYouInUS = months;
      return input;
    };
    expect(new Evaluation(rules, abroad({ child: true, answers: { ...low, usHomeHalfYear: true } })).result().dependants[0]!.missing.map((item) => item.question)).toEqual(["monthsWithYouInUS"]);
    expect(value(inUS("7"), "F1040.27a")).toBe("4089");
    // Six months in the United States: the credit without a qualifying child (the EIC Table, $12,000-$12,050).
    expect(value(inUS("6"), "US.eicQualifyingChildren")).toBe("0");
    expect(value(inUS("6"), "F1040.27a")).toBe("542");
    expect(new Evaluation(rules, abroad({ child: true, state: "FL", answers: low })).result().dependants[0]!.questions).not.toContain("monthsWithYouInUS");
    // Asked only when the rest of the credit's tests are met.
    const high = abroad({ answers: { canadianWages: "90000" } });
    delete high.answers.p1!.usHomeHalfYear;
    expect(new Evaluation(rules, high).result().people[0]!.questions).not.toContain("usHomeHalfYear");
    // Income at or over the limit even with the child counted: the months in the United States can't decide.
    const rich = abroad({ child: true, answers: { canadianWages: "150000", usHomeHalfYear: true } });
    expect(new Evaluation(rules, rich).result().dependants[0]!.questions).not.toContain("monthsWithYouInUS");
    expect(value(rich, "F1040.27a")).toBe("0");
    // Nor without a valid SSN, which stops the credit whatever the child's months.
    const noSSN = abroad({ child: true, answers: { ...low, usHomeHalfYear: true, hasValidSSN: false } });
    expect(new Evaluation(rules, noSSN).result().dependants[0]!.questions).not.toContain("monthsWithYouInUS");
    expect(value(noSSN, "F1040.27a")).toBe("0");
    // Under every limit, so line 27c is checked at Step 1, question 2 without the months.
    expect(value(noSSN, "US.eic27c")).toBe("1");
  });

  it("asks a child's months in the United States as Schedule EIC line 6 counts them: full months, at least 7 for more than half the year", () => {
    // The credit needs 7 (DEP.eicInUS), so a child who came on July 1 (184 days) counted as 6 whole months would lose it,
    // and a partial month counted could give it to one in the United States half the year or less (tax check SUG-11663).
    for (const year of [2025, 2026]) {
      const help = rulesFor("us", year)!.questions.get("monthsWithYouInUS")!.help!;
      expect(help, `${year}`).toContain(`Count full months only, and if they lived with you in the United States for more than half of ${year} (183 days or more), enter at least 7.`);
      expect(help, `${year}`).toContain(`A child born or who died in ${year} also counts when they lived with you in the United States for more than half of the time they were alive in ${year}: enter 12.`);
      // A child adopted or placed in the year keeps the months they already count, as a stepchild with you all year does.
      expect(help, `${year}`).toContain(`A child you adopted, or who was placed with you for adoption or as a foster child, in ${year} also counts when they lived with you in the United States for more than half of the time since: enter at least 7.`);
    }
  });

  it("works out the earned income credit of a joint return with a spouse abroad the same whichever spouse prepares it", () => {
    // Jordan lives in Canada all year (no main home in the United States); Casey, in Florida with a $15,000 W-2, and
    // their child lived with them all year: where the child lived decides, so it is asked either way.
    const joint = (preparer: "abroad" | "florida", monthsWithYouInUS?: string): EngineInput => {
      const input = abroad({ married: true, child: true, answers: { canadianWages: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0" } });
      const jordan = { ...input.people[0]!, role: preparer === "abroad" ? ("self" as const) : ("spouse" as const) };
      const casey = { id: "p2", name: "Casey", role: preparer === "abroad" ? ("spouse" as const) : ("self" as const), birthDate: "1990-04-04", province: "FL", residentAllYear: true };
      const child = input.family.dependants[0]!;
      return {
        ...input,
        people: preparer === "abroad" ? [jordan, casey] : [casey, jordan],
        family: { ...input.family, filingStatus: "joint", dependants: [{ ...child, answers: { ...child.answers, ...(monthsWithYouInUS ? { monthsWithYouInUS } : {}) } }] },
        answers: { ...input.answers, p2: { ...NO, hasWages: true } },
        slips: [{ id: "w2", person: "p2", type: "W2", issuer: "Diner", boxes: { "1": "15000", "2": "0", "4": "930", "5": "15000", "6": "217.50" } }],
      };
    };
    for (const preparer of ["abroad", "florida"] as const) {
      const self = preparer === "abroad" ? "p1" : "p2";
      const credit = (input: EngineInput) => new Evaluation(rules, input).line(self, "F1040.27a").value?.toString() ?? null;
      expect(new Evaluation(rules, joint(preparer)).result().dependants[0]!.missing.map((item) => item.question), preparer).toEqual(["monthsWithYouInUS"]);
      expect(credit(joint(preparer, "12")), preparer).toBe("4328");
      // With the spouse abroad, not in the United States with either of them: no qualifying child, and no credit without
      // one, as the couple's main home wasn't in the United States for more than half of 2025.
      expect(credit(joint(preparer, "0")), preparer).toBe("0");
    }
  });

  it("files as head of household with a qualifying child when the spouse was a nonresident alien, and separately without", () => {
    // A spouse who wasn't a nonresident alien: married persons who live apart is the other way, not met here.
    const married = (spouseNonresidentAlien: boolean, child: boolean) => abroad({ married: true, child, answers: { spouseNonresidentAlien, livedApartLastSixMonths: false } });
    expect(["US.hoh", "US.separate", "F1040.12e"].map((id) => value(married(true, true), id))).toEqual(["1", "0", "23625"]);
    expect(["US.hoh", "US.separate", "F1040.12e"].map((id) => value(married(false, true), id))).toEqual(["0", "1", "15750"]);
    // Without a qualifying person, married filing separately either way.
    expect(["US.hoh", "US.separate"].map((id) => value(married(true, false), id))).toEqual(["0", "1"]);
    // Asked only of a married person filing separately.
    expect(new Evaluation(rules, abroad({ child: true })).result().people[0]!.questions).not.toContain("spouseNonresidentAlien");
    // Whether the spouse itemizes on their own U.S. return is asked either way: a nonresident-alien spouse may file Form
    // 1040-NR and itemize on it, which leaves no standard deduction, as head of household or filing separately (IRC
    // 63(c)(6)(A); SUG-10891).
    const questions = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.questions;
    expect(questions(married(true, false))).toContain("spouseItemizes");
    expect(questions(married(true, true))).toContain("spouseItemizes");
    expect(questions(married(false, false))).toContain("spouseItemizes");
  });

  it("says what it doesn't work out: another country's income, Canadian funds, Canadian pensions, self-employment", () => {
    expect(unhandled(abroad({ answers: { hasOtherForeignIncome: true } }))).toContain("a country other than Canada");
    expect(unhandled(abroad({ answers: { hasCanadianFunds: true } }))).toContain("Form 8621");
    expect(unhandled(abroad({ answers: { hasCanadianPension: true } }))).toContain("RRSP, RRIF, CPP or OAS");
    expect(unhandled(abroad({ answers: { canadianQualifiedDividends: "600" } }))).toContain("can't be more than the dividends");
    expect(unhandled(abroad({}))).toBe("");
    expect(new Evaluation(rules, abroad({ answers: { hasCanadianFunds: true } })).line("p1", "F1040.24").status).toBe("missing");
  });

  it("lists the FBAR, Schedule B, Form 8938 and a state's nonresident return as forms to file, without blocking the return", () => {
    const toAdd = (input: EngineInput) => formsToAdd(rules, new Evaluation(rules, input), "p1").map((each) => each.form.split(",")[0]);
    expect(toAdd(abroad({}))).toEqual([]);
    expect(toAdd(abroad({ answers: { hasForeignAccounts: true, hasForeignAssets8938: true } }))).toEqual([
      "Schedule B (Form 1040)",
      "FinCEN Form 114",
      "Form 8938",
    ]);
    // Working in New York while living in Canada: the federal return is complete; New York's nonresident return isn't prepared.
    const w2 = { id: "w", person: "p1", type: "W2", issuer: "Example Tools Inc.", boxes: { 1: "50000", 2: "5000", 15: "NY", 16: "50000", 17: "2000" } };
    const commuter = abroad({ answers: { hasWages: true, hasCanadianIncome: false }, slips: [w2] });
    expect(toAdd(commuter)).toEqual(["A state's nonresident or part-year resident return"]);
    expect(new Evaluation(rules, commuter).line("p1", "F1040.24").status).toBe("complete");
  });
});

describe("Form 1116 for Canadian tax", () => {
  /** Jordan, single, with $60,000 of Canadian wages and the Canadian tax given on them. */
  const taxed = (answers: Record<string, string | boolean> = {}, slips: EngineInput["slips"] = []) =>
    abroad({ answers: { canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0", canadianWages: "60000", canadianWagesTax: "9000", canadianInvestmentTax: "0", ...answers }, slips });

  it("credits the Canadian tax on wages up to the US tax on them, and carries the rest", () => {
    const input = taxed();
    expect(["F1040.16", "F1116G.19", "F1116G.24", "S3.1", "F1040.22", "F1116.unused"].map((id) => value(input, id))).toEqual(["5075", "1", "5075", "5075", "0", "3925"]);
    // Less Canadian tax than the US tax on the income: all of it is credited.
    expect(value(taxed({ canadianWagesTax: "2000" }), "S3.1")).toBe("2000");
    // No Canadian tax: no Form 1116, and no credit.
    expect(["US.form1116", "S3.1"].map((id) => value(taxed({ canadianWagesTax: "0" }), id))).toEqual(["0", "0"]);
  });

  it("takes the income from Canada of someone in a state after the gate's Yes, whether or not they lived abroad for part of the year, and none after its No", () => {
    // Someone in Florida on December 31 (SUG-11452, SUG-11455): the year's Canadian wages, interest and dividends, Canada's
    // tax on each, and the part of a W-2's wages for work done in Canada, read once they say they had income from outside
    // the United States (hasForeignIncomeOrFunds). A mover's Yes to livedAbroadPartYear doesn't open the card alone, and
    // someone who answered No to it, such as a member of the military stationed abroad, is asked all the same.
    const w2 = { id: "w", person: "p1", type: "W2", issuer: "Example Tools Inc.", boxes: { 1: "40000", 2: "4000", 15: "FL", 16: "40000" } };
    const moved = (livedAbroadPartYear: boolean, hasForeignIncomeOrFunds: boolean) =>
      abroad({
        state: "FL",
        slips: [w2],
        answers: {
          livedAbroadPartYear, hasForeignIncomeOrFunds, hasWages: true, usHomeHalfYear: true, canadianWages: "30000", canadianWagesTax: "3000",
          canadianInterest: "2000", canadianDividends: "500", canadianQualifiedDividends: "400", canadianInvestmentTax: "300",
          w2WagesWorkInCanada: "10000", canadianWagesWorkInUs: "no",
        },
      });
    const lines = ["F1040.1a", "F1040.2b", "F1040.3a", "F1040.3b", "US.generalForeign", "US.generalTax", "US.passiveForeign", "US.passiveTax"];
    const taken = ["70000", "2000", "400", "500", "40000", "3000", "2500", "300"];
    const none = ["40000", "0", "0", "0", "0", "0", "0", "0"];
    expect(lines.map((id) => value(moved(true, true), id))).toEqual(taken);
    expect(lines.map((id) => value(moved(false, true), id))).toEqual(taken);
    expect(lines.map((id) => value(moved(true, false), id))).toEqual(none);
    expect(lines.map((id) => value(moved(false, false), id))).toEqual(none);
    // The gate is asked of each, the card's questions only after its Yes.
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.questions;
    for (const lived of [true, false]) {
      expect(asked(moved(lived, false)), String(lived)).toContain("hasForeignIncomeOrFunds");
      expect(asked(moved(lived, false)).filter((id) => ["hasCanadianIncome", "hasCanadianPension", "hasCanadianFunds", "hasOtherForeignIncome"].includes(id))).toEqual([]);
      expect(asked(moved(lived, true))).toEqual(expect.arrayContaining(["hasCanadianIncome", "hasCanadianPension", "hasCanadianFunds", "hasOtherForeignIncome"]));
    }
  });

  it("takes the Canadian bank interest of someone in a state all year who answered No to living abroad, on lines 2b and 11a and Form 1116", () => {
    // A member of the U.S. military stationed in Canada for part of the year answers No to livedAbroadPartYear (its help
    // gives the earned income credit's rule), and Yes to the gate (the reviewers' point on PR #191, SUG-11661).
    const w2 = { id: "w", person: "p1", type: "W2", issuer: "Example Tools Inc.", boxes: { 1: "40000", 2: "4000", 15: "FL", 16: "40000" } };
    const input = abroad({
      state: "FL",
      slips: [w2],
      answers: {
        livedAbroadPartYear: false, hasForeignIncomeOrFunds: true, hasWages: true, canadianWages: "0", canadianWagesTax: "0",
        canadianInterest: "2000", canadianDividends: "1000", canadianQualifiedDividends: "0", canadianInvestmentTax: "150",
        w2WagesWorkInCanada: "0", foreignLossAccount: false,
      },
    });
    expect(["F1040.2b", "F1040.3b", "F1040.11a", "US.form1116", "F1116P.3d", "F1116P.9"].map((id) => value(input, id))).toEqual(["2000", "1000", "43000", "1", "3000", "150"]);
    expect(["F1116P.24", "S3.1"].map((id) => value(input, id))).toEqual(["150", "150"]);
    // Canada's 15% of the dividends is the treaty's rate: nothing refused.
    expect(unhandled(input)).toBe("");
  });

  it("keeps passive income in its category when it isn't high-taxed, and moves it to general when it is", () => {
    const passive = (tax: string) => taxed({ canadianWages: "30000", canadianWagesTax: "3000", canadianInterest: "2000", canadianInvestmentTax: tax });
    expect(["F1116P.htko", "F1116P.1a", "F1116G.1a"].map((id) => value(passive("300"), id))).toEqual(["0", "2000", "30000"]);
    expect(["F1116P.htko", "F1116P.1a", "F1116P.13", "F1116G.1a", "F1116G.13"].map((id) => value(passive("900"), id))).toEqual(["1", "0", "-900", "32000", "900"]);
  });

  it("counts a W-2's wages for work done in Canada as Canadian income", () => {
    const w2 = { id: "w", person: "p1", type: "W2", issuer: "Example Tools Inc.", boxes: { 1: "50000", 2: "4000" } };
    const input = taxed({ hasWages: true, canadianWages: "0", w2WagesWorkInCanada: "20000", canadianWagesTax: "4000" }, [w2]);
    expect(["F1040.1a", "F1116G.3d"].map((id) => value(input, id))).toEqual(["50000", "20000"]);
    // Asked only with a W-2.
    expect(new Evaluation(rules, taxed()).result().people[0]!.questions).not.toContain("w2WagesWorkInCanada");
  });

  it("says line 18 needs its worksheet when qualified dividends from any source are outside the adjustment exception", () => {
    // US qualified dividends with taxable income other than them over $197,300: the Worksheet for Line 18 adjusts line 18.
    const fund = { id: "d", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "1A": "10000", "1B": "10000" } };
    expect(unhandled(taxed({ hasDividends: true, canadianWages: "260000", canadianWagesTax: "95000" }, [fund]))).toContain("Worksheet for Line 18");
    // Under the exception's limit, nothing to adjust.
    expect(unhandled(taxed({ hasDividends: true }, [fund]))).toBe("");
  });

  it("apportions the deductions by gross income from all sources: a spouse's business, and capital gains before losses", () => {
    // A US broker's long-term gain of $10,000 and short-term loss of $4,000: line 3e counts the $10,000.
    const sales = [
      { id: "b1", person: "p1", type: "B", issuer: "Example Broker", boxes: { CAT: "D", "1D": "30000", "1E": "20000" } },
      { id: "b2", person: "p1", type: "B", issuer: "Example Broker", boxes: { CAT: "A", "1D": "6000", "1E": "10000" } },
    ];
    const withSales = taxed({ hasBrokerSales: true, hasLossCarryover: false }, sales);
    expect(value(withSales, "F1040.7a")).toBe("6000");
    expect(value(withSales, "F1116.3e")).toBe("70000");
    // A business's gross income counts too (here self-employment abroad, which the return says it doesn't work out).
    expect(value(taxed({ hasSelfEmployment: true, businessIncome: "5000" }), "F1116.3e")).toBe("65000");
  });

  it("says what it doesn't work out with Form 1116 instead of a wrong credit", () => {
    const fund = { id: "d", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "1A": "1000", "7": "50" } };
    expect(unhandled(taxed({ hasDividends: true }, [fund]))).toContain("Foreign tax on Forms 1099 together with Canadian tax");
    expect(unhandled(taxed({ canadianDividends: "25000", canadianQualifiedDividends: "21000", canadianInvestmentTax: "3750" }))).toContain("adjustment exception");
    expect(unhandled(taxed({ canadianDividends: "1000", canadianQualifiedDividends: "1000", canadianInvestmentTax: "150" }))).toBe("");
    expect(unhandled(taxed())).toBe("");
    // Without Form 1116, foreign tax on Forms 1099 over $300 still says so.
    expect(unhandled(abroad({ state: "FL", answers: { hasDividends: true }, slips: [{ ...fund, boxes: { "1A": "10000", "7": "400" } }] }))).toContain("Form 1116, which this app prepares only for Canadian tax");
  });
});

describe("Form 2555, the foreign earned income exclusion", () => {
  const feie = () => (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025/abroad-feie-hoh.json"), "utf8")) as { input: EngineInput }).input;
  const changed = (answers: Record<string, string | boolean>) => {
    const input = feie();
    input.answers.p1 = { ...input.answers.p1, ...answers };
    return input;
  };

  it("excludes up to $130,000 of Canadian wages on Schedule 1 line 8d, and taxes the rest at the rates of the whole income", () => {
    expect(["F2555.42", "S1.8d", "F1040.11a", "F1040.15", "FEIW.4", "FEIW.5", "F1040.16"].map((id) => value(feie(), id))).toEqual([
      "130000", "-130000", "40000", "16375", "26238", "22308", "3930",
    ]);
    // Wages under the maximum are all excluded.
    expect(value(changed({ canadianWages: "100000" }), "F2555.42")).toBe("100000");
    // Not claimed: nothing excluded, and the tax from the Tax Computation Worksheet.
    expect(["S1.8d", "F1040.16"].map((id) => value(changed({ claimForeignExclusion: false }), id))).toEqual(["0", "26238"]);
  });

  it("gives no additional child tax credit or earned income credit, and adds the exclusion back to the modified AGIs", () => {
    const input = feie();
    expect(["S8812.16a", "F1040.28", "F1040.27a"].map((id) => value(input, id))).toEqual(["0", "0", "0"]);
    expect(["S8812.3", "S1A.3", "F8863.3", "F8960.13", "US.iraMagi"].map((id) => value(input, id))).toEqual(["170000", "170000", "170000", "170000", "170000"]);
    // Crediting the tax instead, Form 6251 line 7 is more than line 10: the return needs an AMT Form 1116, so it is
    // refused and its child tax credit isn't worked out.
    const credited = changed({ claimForeignExclusion: false });
    expect(unhandled(credited)).toContain(AMT_FORM_1116);
    expect(value(credited, "F1040.28")).toBeNull();
  });

  it("leaves the excluded wages out of the earned income that limits the child care credit (Form 2441)", () => {
    // All $120,000 of Canadian wages excluded: no earned income for Form 2441, so no credit for $3,000 of care.
    const input = changed({ canadianWages: "120000", canadianWagesTax: "30000", paidForCare: true, householdEmployer: false, priorYearCare: false });
    input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, careExpenses: "3000" };
    expect(["US.ownEarned", "F2441.4", "F2441.11"].map((id) => value(input, id))).toEqual(["0", "0", "0"]);
    // Not excluded, the wages are earned income.
    const credited = changed({ canadianWages: "120000", canadianWagesTax: "30000", claimForeignExclusion: false, paidForCare: true, householdEmployer: false, priorYearCare: false });
    credited.family.dependants[0]!.answers = { ...credited.family.dependants[0]!.answers, careExpenses: "3000" };
    expect(value(credited, "F2441.4")).toBe("120000");
  });

  it("credits none of the Canadian tax on the excluded wages on Form 1116 (line 12)", () => {
    expect(["F1116G.gross1a", "F1116G.12", "F1116G.14"].map((id) => value(feie(), id))).toEqual(["20000", "-34666.67", "5333.33"]);
  });

  it("asks how the person qualifies, and says when it isn't all of 2025", () => {
    expect(new Evaluation(rules, feie()).result().people[0]!.questions).toEqual(expect.arrayContaining(["claimForeignExclusion", "foreignBonaFide"]));
    expect(unhandled(changed({ foreignBonaFide: false, foreignPresence330: true }))).toBe("");
    expect(unhandled(changed({ foreignBonaFide: false, foreignPresence330: false }))).toContain("part of 2025");
    expect(unhandled(changed({ canadianDividends: "1000", canadianQualifiedDividends: "1000" }))).toContain("second Qualified Dividends and Capital Gain Tax Worksheet");
  });

  it("shows what excluding would save this year, as something to know, and offers no crediting that would be refused", () => {
    // Little Canadian tax on the wages: excluding them saves the US tax the credit doesn't cover.
    const lowTax = abroad({ answers: { canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0", canadianWages: "60000", canadianWagesTax: "1000", canadianInvestmentTax: "0" } });
    expect(findHints(rules, lowTax).filter((hint) => hint.id === "foreignExclusion")).toEqual([
      expect.objectContaining({ kind: "info", effect: "4075", effectLabel: "Excluding saves" }),
    ]);
    // Crediting the tax instead would need an AMT Form 1116 (Form 6251 line 7 more than line 10), which this app
    // doesn't prepare: that return is refused, so crediting isn't offered.
    expect(unhandled(changed({ claimForeignExclusion: false }))).toContain(AMT_FORM_1116);
    expect(findHints(rules, feie()).some((hint) => hint.id === "foreignCredit")).toBe(false);
    expect(findHints(rules, feie()).some((hint) => hint.id === "foreignExclusion")).toBe(false);
  });
});

describe("a joint return of a couple living in Canada", () => {
  /** Jordan and Sam, both U.S. citizens in Canada, filing jointly; Sam excludes their wages on Form 2555, Jordan doesn't. */
  const joint = (): EngineInput => {
    const canadian = (wages: string, tax: string, exclude: boolean) => ({
      ...NO,
      hasCanadianIncome: true,
      canadianWages: wages,
      canadianWagesTax: tax,
      canadianInterest: "0",
      canadianDividends: "0",
      canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0",
      usHomeHalfYear: false,
      claimForeignExclusion: exclude,
      ...(exclude ? { foreignBonaFide: true, usGovernmentPay: false } : {}),
    });
    return {
      country: "us",
      year: 2025,
      people: [
        { id: "p1", name: "Jordan Lee", role: "self", birthDate: "1988-02-02", province: "ABROAD", residentAllYear: true },
        { id: "p2", name: "Sam Lee", role: "spouse", birthDate: "1987-07-07", province: "ABROAD", residentAllYear: true },
      ],
      family: { maritalStatus: "married", filingStatus: "joint", dependants: [] },
      answers: { p1: { ...canadian("50000", "10000", false), paidHalfOfHome: false }, p2: canadian("150000", "40000", true) },
      slips: [],
    };
  };

  it("excludes the spouse's wages on their own Form 2555, and adds both spouses' amounts on the joint return", () => {
    const input = joint();
    expect(["F2555.45", "US.excludedForeign", "S1.8d", "F1040.1a", "F1040.11a"].map((id) => value(input, id))).toEqual(["0", "130000", "-130000", "200000", "70000"]);
    expect(new Evaluation(rules, input).line("p2", "F2555.45").value?.toString()).toBe("130000");
  });

  it("shows on the joint return what excluding the spouse's wages would save, and offers no crediting that would be refused", () => {
    // With $40,000 of US interest, crediting the tax on Sam's wages instead would need an AMT Form 1116 (Form 6251
    // line 7 more than line 10), which this app doesn't prepare: that joint return is refused, on the person
    // preparing's return, so crediting isn't offered.
    const withInterest = () => {
      const input = joint();
      input.answers.p1 = { ...input.answers.p1, hasInterest: true };
      input.slips = [{ id: "i", person: "p1", type: "INT", issuer: "Example Bank", boxes: { 1: "40000" } }];
      return input;
    };
    const credited = withInterest();
    credited.answers.p2 = { ...credited.answers.p2, claimForeignExclusion: false };
    expect(unhandled(credited)).toContain(AMT_FORM_1116);
    expect(findHints(rules, withInterest()).some((hint) => hint.id === "foreignCreditSpouse")).toBe(false);
    // Sam's wages taxed little by Canada and not excluded: excluding them would save.
    const low = withInterest();
    low.answers.p1 = { ...low.answers.p1, canadianWagesTax: "1000" };
    low.answers.p2 = { ...low.answers.p2, claimForeignExclusion: false, canadianWages: "100000", canadianWagesTax: "1000" };
    expect(findHints(rules, low).filter((hint) => hint.id === "foreignExclusionSpouse")).toEqual([
      expect.objectContaining({ personId: "p1", effect: "10828", effectLabel: "Excluding saves", change: expect.arrayContaining([expect.objectContaining({ personId: "p2", question: "claimForeignExclusion", value: true })]) }),
    ]);
  });

  it("removes from Form 1116 only the tax on each spouse's own excluded wages (line 12)", () => {
    // Sam's $40,000 of Canadian tax is on $150,000 of wages, $130,000 of them excluded: $34,666.67 isn't credited.
    // Jordan's tax on their wages, none of them excluded, is all available.
    expect(["F1116G.9", "F1116G.12", "F1116G.14"].map((id) => value(joint(), id))).toEqual(["50000", "-34666.67", "15333.33"]);
  });
});

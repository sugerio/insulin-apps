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
  hasHsa: false,
  hasIraContribution: false,
  hasItemized: false,
  canBeClaimed: false,
  isBlind: false,
  hasValidSSN: true,
  estimatedPayments: "0",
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
        ? [{ id: "d0", name: "Riley", birthDate: "2019-06-06", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true } }]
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
    expect(value(abroad({ child: true, answers: low }), "F1040.27a")).toBe("0");
    expect(Number(value(abroad({ child: true, answers: { ...low, usHomeHalfYear: true } }), "F1040.27a"))).toBeGreaterThan(0);
    // Asked only when the rest of the credit's tests are met.
    const high = abroad({ answers: { canadianWages: "90000" } });
    delete high.answers.p1!.usHomeHalfYear;
    expect(new Evaluation(rules, high).result().people[0]!.questions).not.toContain("usHomeHalfYear");
  });

  it("files as head of household with a qualifying child when the spouse was a nonresident alien, and separately without", () => {
    const married = (spouseNonresidentAlien: boolean, child: boolean) => abroad({ married: true, child, answers: { spouseNonresidentAlien } });
    expect(["US.hoh", "US.separate", "F1040.12e"].map((id) => value(married(true, true), id))).toEqual(["1", "0", "23625"]);
    expect(["US.hoh", "US.separate", "F1040.12e"].map((id) => value(married(false, true), id))).toEqual(["0", "1", "15750"]);
    // Without a qualifying person, married filing separately either way.
    expect(["US.hoh", "US.separate"].map((id) => value(married(true, false), id))).toEqual(["0", "1"]);
    // Asked only of a married person filing separately.
    expect(new Evaluation(rules, abroad({ child: true })).result().people[0]!.questions).not.toContain("spouseNonresidentAlien");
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
    expect(value(changed({ claimForeignExclusion: false }), "F1040.28")).toBe("1700");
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

  it("shows what excluding, or crediting instead, would save this year, as something to know", () => {
    // Little Canadian tax on the wages: excluding them saves the US tax the credit doesn't cover.
    const lowTax = abroad({ answers: { canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0", canadianWages: "60000", canadianWagesTax: "1000", canadianInvestmentTax: "0" } });
    expect(findHints(rules, lowTax).filter((hint) => hint.id === "foreignExclusion")).toEqual([
      expect.objectContaining({ kind: "info", effect: "4075", effectLabel: "Excluding saves" }),
    ]);
    // Excluding gives up the additional child tax credit, which crediting the tax keeps.
    expect(findHints(rules, feie()).filter((hint) => hint.id === "foreignCredit")).toEqual([
      expect.objectContaining({ kind: "info", effect: "1700", effectLabel: "Crediting saves" }),
    ]);
    expect(findHints(rules, feie()).some((hint) => hint.id === "foreignExclusion")).toBe(false);
  });
});

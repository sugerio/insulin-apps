import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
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

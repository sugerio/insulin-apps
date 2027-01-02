import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase, goldenInput } from "../support/golden.ts";

// The 2025 California return (rules/us/2025/california.yaml) against FTB's own numbers: every row of the 2025
// California Tax Table and of the 2025 California EITC Table, and what the California return says it doesn't handle
// instead of giving a wrong amount.

const rules = rulesFor("us", 2025)!;
const read = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, name), "utf8")) as { rows: number[][] };

const NO = {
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
  qualifiedOpportunityFund: false,
  hasOtherSales: false,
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
  hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false,
  hasItemized: false,
  hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false,
  estimatedPayments: "0", extensionPayment: "0",
};
/**
 * What a California resident answers that the federal return doesn't ask, or asks less often: FTB 3514 asks whether you
 * could be someone else's qualifying child (Step 3 f, Step 4 e) from 18 without a child, where the federal credit asks it
 * only from 25.
 */
const CALIFORNIAN = { livedInCaliforniaAllYear: true, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false, caEstimatedPayments: "0", qualifyingChildOfOther: "no" };

/** A California resident with one W-2 from a California employer (box 15 CA, box 16 the wages). */
function californian(options: {
  wages: string;
  joint?: boolean;
  married?: boolean;
  /** Head of household with this many children of 10 (or, with `childBirthDate`, of that age). */
  children?: number;
  childBirthDate?: string;
  hoh?: boolean;
  birthDate?: string;
  spouseBirthDate?: string;
  state?: string;
  spouseState?: string;
  answers?: Record<string, string | boolean>;
  spouseAnswers?: Record<string, string | boolean>;
  box15?: string;
  box17?: string;
  slips?: EngineInput["slips"];
}): EngineInput {
  const married = options.married || options.joint;
  const children = options.children ?? (options.hoh ? 1 : 0);
  return {
    country: "us",
    year: 2025,
    people: [
      { id: "p1", name: "Alex", role: "self", birthDate: options.birthDate ?? "1990-05-05", province: options.state ?? "CA", residentAllYear: true },
      ...(options.joint ? [{ id: "p2", name: "Sam", role: "spouse" as const, birthDate: options.spouseBirthDate ?? "1991-06-06", province: options.spouseState ?? options.state ?? "CA", residentAllYear: true }] : []),
    ],
    family: {
      maritalStatus: married ? "married" : "single",
      ...(married ? { filingStatus: options.joint ? "joint" : "separate" } : {}),
      dependants: Array.from({ length: children }, (_, index) => ({
        id: `d${index}`,
        name: `Kid ${index + 1}`,
        birthDate: options.childBirthDate ?? "2015-01-01",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
      })),
    },
    answers: {
      p1: { ...NO, ...CALIFORNIAN, spouseItemizes: false, separateSpouseBoxes: false, paidHalfOfHome: true, paidForCare: false, ...options.answers },
      ...(options.joint ? { p2: { ...NO, livedInCaliforniaAllYear: true, ...options.spouseAnswers } } : {}),
    },
    slips: [
      {
        id: "w",
        person: "p1",
        type: "W2",
        issuer: "Acme",
        boxes: {
          1: options.wages,
          2: "0",
          5: options.wages,
          6: (Number(options.wages) * 0.0145).toFixed(2),
          15: options.box15 ?? "CA",
          16: options.wages,
          17: options.box17 ?? "0",
        },
      },
      ...(options.slips ?? []),
    ],
  };
}

const lines = (input: EngineInput, ids: string[]) => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line("p1", id).value?.toString() ?? null);
};

/** A us-2026 case a year back: 2025 asks whether they lived in California all year as livedInCaliforniaAllYear, 2026 once
 * for every state as livedInStateAllYear (ST.scope). */
const backTo2025 = (name: string) =>
  ({ ...(JSON.parse(JSON.stringify(goldenCase(`us-2026/${name}`)).replaceAll('"livedInStateAllYear"', '"livedInCaliforniaAllYear"')) as { input: EngineInput }).input, year: 2025 }) as EngineInput;

describe("the 2025 California return", () => {
  it("gives the California Tax Table's tax for every row, at both ends, for each filing status column", () => {
    const table = read("us-2025-ca-tax-table.json");
    const wrong: string[] = [];
    for (const [from, to, single, joint, head] of table.rows as [number, number, number, number, number][]) {
      for (const taxable of [from, to]) {
        const statuses = [
          ["single", {}, 5706, single],
          ["jointly", { joint: true }, 11412, joint],
          ["head of household", { hoh: true }, 11412, head],
        ] as const;
        for (const [name, status, standard, expected] of statuses) {
          const evaluation = new Evaluation(rules, californian({ wages: String(taxable + standard), ...status }));
          if (evaluation.line("p1", "F540.19").value?.toString() !== String(taxable)) wrong.push(`${taxable} ${name}: taxable income ${evaluation.line("p1", "F540.19").value?.toString()}`);
          const tax = evaluation.line("p1", "F540.31").value?.toString();
          if (tax !== String(expected)) wrong.push(`${taxable} ${name}: ${tax}, the table says ${expected}`);
        }
      }
    }
    expect(table.rows).toHaveLength(1001);
    expect(wrong.slice(0, 10)).toEqual([]);
  }, 120_000);

  it("uses the Tax Rate Schedules over $100,000, with FTB's printed bases", () => {
    const tax = (taxable: number, status: { joint?: boolean; hoh?: boolean } = {}) =>
      lines(californian({ wages: String(taxable + (status.joint || status.hoh ? 11412 : 5706)), ...status }), ["F540.31"])[0];
    // Schedule X: $3,201.97 + 9.3% over $72,724; $38,638.27 + 11.3% over $445,771 (FTB's base, a cent over the exact sum).
    expect(tax(100001)).toBe(String(Math.round(3201.97 + 0.093 * (100001 - 72724))));
    expect(tax(500000)).toBe(String(Math.round(38638.27 + 0.113 * (500000 - 445771))));
    // Schedule Y and Z.
    expect(tax(200000, { joint: true })).toBe(String(Math.round(6403.94 + 0.093 * (200000 - 145448))));
    expect(tax(150000, { hoh: true })).toBe(String(Math.round(3616.45 + 0.093 * (150000 - 98990))));
  });

  it("gives the California EITC Table's credit for every row, at both ends, for 0 to 3 qualifying children", () => {
    const table = read("us-2025-ca-eitc-table.json");
    const wrong: string[] = [];
    for (const [from, to, ...credits] of table.rows) {
      for (const earned of [from!, to!]) {
        for (let children = 0; children < 4; children += 1) {
          const [credit] = lines(californian({ wages: String(earned), children, hoh: children > 0 }), ["F3514.20"]);
          if (credit !== String(credits[children])) wrong.push(`${earned} with ${children}: ${credit}, the table says ${credits[children]}`);
        }
      }
    }
    expect(table.rows).toHaveLength(658);
    expect(wrong.slice(0, 10)).toEqual([]);
    // $32,901 of earned income or federal AGI gives none.
    expect(lines(californian({ wages: "32901" }), ["F3514.20"])).toEqual(["0"]);
  }, 120_000);

  it("works out a single renter's return from the W-2, with the exemption, renter's credit and withholding", () => {
    // $60,000: taxable $54,294; the table's row $54,251 to $54,350 is priced at $54,300.
    const input = californian({ wages: "60000", box17: "2500", answers: { caPaidRent: true, caHomeownerExemption: false } });
    expect(lines(input, ["F540.13", "F540.17", "F540.18", "F540.19", "F540.31", "F540.32", "F540.46", "F540.48", "F540.71", "F540.115", "F540.111"])).toEqual([
      "60000", "60000", "5706", "54294", String(Math.round(1022.01 + 0.06 * (54300 - 41452))), "153",
      // California AGI $60,000 is over the renter's credit limit of $53,994.
      "0", String(Math.round(1022.01 + 0.06 * (54300 - 41452)) - 153), "2500",
      String(2500 - (Math.round(1022.01 + 0.06 * (54300 - 41452)) - 153)), "0",
    ]);
    const renter = californian({ wages: "40000", answers: { caPaidRent: true, caHomeownerExemption: false } });
    expect(lines(renter, ["F540.46"])).toEqual(["60"]);
    const couple = { joint: true, answers: { caPaidRent: true, caHomeownerExemption: false }, spouseAnswers: { caHomeownerExemption: false } };
    expect(lines(californian({ wages: "90000", ...couple }), ["F540.46"])).toEqual(["120"]);
    // It can't be more than the tax: jointly on $40,000 the tax after exemption credits is $44.
    expect(lines(californian({ wages: "40000", ...couple }), ["F540.35", "F540.46"])).toEqual(["44", "44"]);
  });

  it("starts from federal AGI and changes it on Schedule CA: Treasury interest, other states' bonds, social security and the HSA", () => {
    const slips: EngineInput["slips"] = [
      { id: "i", person: "p1", type: "INT", issuer: "Treasury", boxes: { 1: "100", 3: "900", 8: "1000" } },
      { id: "s", person: "p1", type: "SSA", issuer: "Social Security Administration", boxes: { 5: "30000" } },
    ];
    const input = californian({
      wages: "50000",
      birthDate: "1958-02-02",
      slips,
      answers: { hasInterest: true, hasSocialSecurity: true, caBondInterest: "400", hasHsa: true, hsaContributions: "2000", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaArcherMsa: "no", hsaEarnings: "150" },
    });
    const [agi, sixB, b2, c2, b13, b27, c27, l14, l16, l17] = lines(input, ["F540.13", "SCA.6B", "SCA.2B", "SCA.2C", "SCA.13B", "SCA.27B", "SCA.27C", "F540.14", "F540.16", "F540.17"]);
    expect([b2, c2, b13]).toEqual(["900", "750", "2000"]);
    expect(b27).toBe(String(900 + Number(sixB) - 2000));
    expect(c27).toBe("750");
    expect(l14).toBe(b27);
    expect(l16).toBe("750");
    expect(l17).toBe(String(Number(agi) - Number(b27) + 750));
    // Only tax-exempt interest asks how much is from California bonds.
    const questions = new Evaluation(rules, californian({ wages: "50000" })).result().people[0]!.questions;
    expect(questions).not.toContain("caBondInterest");
    expect(new Evaluation(rules, input).result().people[0]!.questions).toContain("caBondInterest");
  });

  it("limits the exemption credits by $6 for each $2,500 of federal AGI over $252,203, and itemized deductions by 6%", () => {
    // Single, $300,000 and no dependents: 20 steps of $2,500 ($47,797 over), $120 off the $153: 33.
    expect(lines(californian({ wages: "300000" }), ["CAL.creditSteps", "F540.32"])).toEqual(["20", "33"]);
    // Itemizing $20,000 of property tax and $10,000 of gifts: the smaller of 80% of $30,000 and 6% of $47,797.
    const itemizer = californian({ wages: "300000", answers: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "20000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", mortgageQualifies: "yes", itemCashGifts: "10000", itemNoncashGifts: "0" } });
    expect(lines(itemizer, ["SCA.28", "SCA.limitation", "SCA.29", "F540.18"])).toEqual(["30000", String(Math.round(0.06 * 47797)), String(30000 - Math.round(0.06 * 47797)), String(30000 - Math.round(0.06 * 47797))]);
  });

  it("drops the state income tax from Schedule A and has no $40,000 limit", () => {
    const input = californian({ wages: "900000", box17: "80000", answers: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "45000", itemPersonalPropertyTax: "500", itemMortgageOther: "0", mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0" } });
    expect(lines(input, ["SA.7", "SCA.5"])).toEqual(["10000", "45500"]);
  });

  it("adds the Behavioral Health Services Tax of 1% over $1,000,000 of taxable income", () => {
    expect(lines(californian({ wages: String(1_200_000 + 5706) }), ["F540.19", "F540.62"])).toEqual(["1200000", "2000"]);
  });

  it("gives the Young Child Tax Credit for a child under 6, reduced by $21.71 for each $100 over $27,425", () => {
    // $30,000: (30,000 - 27,425) / 100 = 25.75; 25.75 x 21.71 = 559.03; 1,189 - 559.03 = 629.97, so $630.
    const young = californian({ wages: "30000", children: 1, hoh: true, childBirthDate: "2021-03-03" });
    expect(lines(young, ["F3514.28", "F540.76"])).toEqual(["630", "630"]);
    expect(lines(californian({ wages: "20000", children: 1, hoh: true, childBirthDate: "2021-03-03" }), ["F3514.28"])).toEqual(["1189"]);
    // A child of 6 or older doesn't count.
    expect(lines(californian({ wages: "20000", children: 1, hoh: true, childBirthDate: "2019-01-01" }), ["F3514.28"])).toEqual(["0"]);
  });

  it("gives the Foster Youth Tax Credit from 18 to 25 with the California EITC", () => {
    const youth = californian({ wages: "15000", birthDate: "2003-04-04", answers: { fosterYouth: true } });
    expect(lines(youth, ["F3514.39", "F540.77"])).toEqual(["1189", "1189"]);
    expect(lines(californian({ wages: "15000", birthDate: "1995-04-04", answers: { fosterYouth: true } }), ["F3514.39"])).toEqual(["0"]);
  });

  // Incident SUG-9157's CA9 on 2025's figures (figures, SUG-9158 §4.5): a single filer of 30 whom someone can claim, with
  // a baby of 1 and $5,000 of California wages, gets the EITC Table's row 4,951-5,000 for one child and the Young Child
  // Tax Credit, $1,438 + $1,189 = $2,627, where Taxi gave none. 2026's golden cases hold the rest.
  it("gives a parent whom someone can claim the California EITC and the Young Child Tax Credit", () => {
    const parent = californian({ wages: "5000", children: 1, childBirthDate: "2024-06-06", answers: { canBeClaimed: true, claimerRefundOnly: false } });
    expect(lines(parent, ["US.claimable", "F3514.20", "F3514.28", "F540.115"])).toEqual(["1", "1438", "1189", "2627"]);
  });

  it("asks about foster care only once the California EITC is worked out", () => {
    // Line 39 is 0 without the California EITC, so the question waits for it: before the marital status is given, the
    // EITC isn't worked out yet and the question isn't asked.
    const youth = californian({ wages: "15000", birthDate: "2003-04-04" });
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.questions.includes("fosterYouth");
    expect(asked(youth)).toBe(true);
    expect(asked({ ...youth, family: { ...youth.family, maritalStatus: null } })).toBe(false);
  });

  it("reduces the Foster Youth Tax Credit by line 37 x $43.42 when both spouses claim it, at every earned income from $27,426 to $32,900", () => {
    // FTB 3514, Part IX, in whole cents: line 36 is the earned income over $27,425, so line 37 (line 36 / 100) holds line 36
    // cents exactly. Line 38 is line 37 x $21.71, or x $43.42 when both spouses claim the credit: one product, to the cent,
    // not rounded. Line 39 is line 35 ($1,189 a claimant) less line 38: $1 between $0 and $1, otherwise to the dollar.
    const form = (earned: number, claimants: number) => {
      const reduction = Math.floor(((earned - 27425) * 2171 * claimants) / 100);
      const left = claimants * 118900 - reduction;
      return { reduction, credit: left <= 0 ? 0 : left < 100 ? 1 : Math.floor((left + 50) / 100) };
    };
    const couple = (earned: number, both: boolean) =>
      californian({
        wages: String(earned),
        joint: true,
        birthDate: "2002-03-14",
        spouseBirthDate: both ? "2003-09-21" : "1994-11-02",
        answers: { fosterYouth: true },
        spouseAnswers: { fosterYouth: both },
      });
    const wrong: string[] = [];
    let changed = 0;
    for (let earned = 27426; earned <= 32900; earned += 1) {
      for (const claimants of [2, 1]) {
        const expected = form(earned, claimants);
        const [reduction, credit, line77] = lines(couple(earned, claimants === 2), ["F3514.38", "F3514.39", "F540.77"]);
        if (Math.round(Number(reduction) * 100) !== expected.reduction) wrong.push(`${earned} with ${claimants}: line 38 ${reduction}, the form ${expected.reduction / 100}`);
        if (credit !== String(expected.credit) || line77 !== credit) wrong.push(`${earned} with ${claimants}: line 39 ${credit} (540 line 77 ${line77}), the form ${expected.credit}`);
        // Twice one claimant's truncated reduction: what Taxi did before, a cent low at half of these incomes.
        if (claimants === 2 && 2 * form(earned, 1).reduction !== expected.reduction) changed += 1;
      }
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(changed).toBe(2738);
  }, 120_000);

  it("works out the child care credit from Form 2441, at California's rate, for care in California", () => {
    const parent = (agi: string, inCalifornia = true) =>
      californian({
        wages: agi,
        children: 1,
        hoh: true,
        answers: { paidForCare: true, householdEmployer: false, priorYearCare: false, caCareInCalifornia: inCalifornia },
      });
    const withCare = (input: EngineInput) => {
      const child = input.family.dependants[0]!;
      child.answers = { ...child.answers, careExpenses: "3000" };
      return input;
    };
    // $35,000: federal decimal .25 (Form 2441, line 8), $750; California .50: $375.
    expect(lines(withCare(parent("35000")), ["F3506.8", "F3506.9", "F3506.12"])).toEqual(["750", "0.5", "375"]);
    // Over $100,000 of federal AGI, none.
    expect(lines(withCare(parent("100001")), ["F3506.12"])).toEqual(["0"]);
    expect(new Evaluation(rules, withCare(parent("35000", false))).line("p1", "F540.64").status).toBe("missing");
  });

  it("works out Schedule P's tentative minimum tax, and the AMT when it is larger than the regular tax", () => {
    // Standard deduction added back: AMTI $5,706 more than taxable income.
    const [taxable, amti, exemption, tmt, amt] = lines(californian({ wages: "200000" }), ["F540.19", "SP.21", "SP.22", "SP.24", "F540.61"]);
    expect(amti).toBe(String(Number(taxable) + 5706));
    expect(exemption).toBe("92749");
    expect(tmt).toBe(String(Math.round((Number(amti) - 92749) * 0.07)));
    expect(amt).toBe("0");
    // Large property taxes, which the AMT adds back, make the AMT larger than the regular tax.
    const property = californian({ wages: "400000", answers: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "150000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0" } });
    const [regular, tentative, minimum] = lines(property, ["F540.31", "SP.24", "F540.61"]);
    expect(Number(tentative)).toBeGreaterThan(Number(regular));
    expect(minimum).toBe(String(Number(tentative) - Number(regular)));
  });

  it("adds 2.5% of an early distribution", () => {
    const input = californian({
      wages: "50000",
      answers: { hasIraDistribution: true, iraBasis: false, indirectRollover: false, earlyException: false },
      slips: [{ id: "r", person: "p1", type: "RIRA", issuer: "Broker", boxes: { 1: "10000", "2A": "10000", 4: "0", 7: "1", 14: "0", 15: "CA" } }],
    });
    expect(lines(input, ["S2.8", "F540.63"])).toEqual(["1000", "250"]);
  });

  it("is filed only by a California resident, the person preparing's on a joint return", () => {
    const texan = new Evaluation(rules, californian({ wages: "60000", state: "TX" })).result();
    expect(texan.people[0]!.lines.map((line) => line.id).filter((id) => id.startsWith("F540"))).toEqual([]);
    const couple = new Evaluation(rules, californian({ wages: "60000", joint: true })).result();
    expect(couple.people[0]!.lines.map((line) => line.id)).toContain("F540.115");
    expect(couple.people[1]!.lines.map((line) => line.id)).not.toContain("F540.115");
  });

  it("says what it doesn't handle on the California return, and leaves the federal return complete", () => {
    const status = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return [evaluation.line("p1", "F1040.24").status, evaluation.line("p1", "F540.64").status, evaluation.result().people[0]!.unhandled.join(" ")];
    };
    const partYear = status(californian({ wages: "60000", answers: { livedInCaliforniaAllYear: false } }));
    // The federal return is worked out (an estimate here, as the fixture leaves some defaults); California's isn't.
    expect(partYear[0]).not.toBe("missing");
    expect(partYear[1]).toBe("missing");
    expect(partYear[2]).toContain("Form 540NR");
    expect(status(californian({ wages: "60000", joint: true, spouseState: "NV" }))[2]).toContain("540NR");
    expect(status(californian({ wages: "60000", box15: "OR", box17: "900" }))[2]).toContain("another state");
    expect(status(californian({ wages: "60000", answers: { caFullYearCoverage: false } }))[2]).toContain("FTB 3853");
    // Money taken out of an HSA for medical expenses, itemizing in California: Schedule CA, Part II, line 4, column C
    // (SUG-9149, incident SUG-9142 CA2). Where it makes the return itemize, some of it not counting under IRC 213
    // isn't worked out; all of it counting, it is.
    const hsa = { hasHsa: true, hsaContributions: "0", hsaDistributed: "yes", hsaDistributions: "12000", hsaNonMedical: "no", hsaOtherCases: "no", hsaArcherMsa: "no", hsaEarnings: "0" };
    const itemize = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "20000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0" };
    const notAll = status(californian({ wages: "60000", answers: { ...hsa, ...itemize, caHsaMedicalCounts: false } }));
    expect(notAll[0]).not.toBe("missing");
    expect(notAll[1]).toBe("missing");
    expect(notAll[2]).toContain("Schedule CA (540), line 4");
    const counted = status(californian({ wages: "60000", answers: { ...hsa, ...itemize, caHsaMedicalCounts: true } }));
    expect(counted[1]).not.toBe("missing");
    expect(counted[2]).not.toContain("Schedule CA (540), line 4");
    // $3,500 over 7.5% of $60,000 leaves the standard deduction larger: nothing more is asked.
    const standard = status(californian({ wages: "60000", answers: { ...hsa, hsaDistributions: "8000" } }));
    expect(standard[1]).not.toBe("missing");
    expect(standard[2]).not.toContain("Schedule CA (540), line 4");
    // Filing jointly, each spouse who paid with HSA money is asked, and a spouse's No is refused too (us-2026's
    // ca-hsa-medical-joint a year back: $11,000 together, $3,500 in column C).
    const couple = backTo2025("ca-hsa-medical-joint");
    expect(new Evaluation(rules, couple).result().people.map((person) => person.questions.includes("caHsaMedicalCounts"))).toEqual([true, true]);
    couple.answers = { ...couple.answers, p2: { ...couple.answers.p2, caHsaMedicalCounts: false } };
    const spouseNo = status(couple);
    expect(spouseNo[1]).toBe("missing");
    expect(spouseNo[2]).toContain("medical expenses your spouse paid with HSA money");
    // Over the AGI limit, the itemized deductions limitation's two readings agree when 6% of the AGI over it is the
    // smaller in both (us-2026's ca-hsa-medical-limitation-refused a year back, with $262,000 of wages: 6% of $7,797 is
    // $468, less than 80% of the $1,000 of real estate tax): nothing is refused, and whether all of it counts is asked.
    const limited = backTo2025("ca-hsa-medical-limitation-refused");
    limited.slips = [{ ...limited.slips[0]!, boxes: { ...limited.slips[0]!.boxes, 1: "262000", 5: "262000", 6: "4141.00", 16: "262000" } }];
    const agree = new Evaluation(rules, limited);
    expect(["F540.13", "SCA.4C", "SCA.limitation"].map((id) => agree.line("p1", id).value?.toString())).toEqual(["260000", "20500", "468"]);
    expect(agree.result().people[0]!.questions).toContain("caHsaMedicalCounts");
    limited.answers = { ...limited.answers, p1: { ...limited.answers.p1, caHsaMedicalCounts: true } };
    expect(status(limited)[2]).not.toContain("Schedule CA (540)");
    // The two readings differ but California's standard deduction is larger by either (an HSA of $24,000: $1,650 in
    // column C, so line 29 is $530 by the worksheet's $2,120 limitation and $1,850 by IRC 68(c)'s $800, both under
    // $5,706): the limitation changes nothing, and the return is worked out, as it was before column C.
    const eitherWay = backTo2025("ca-hsa-medical-limitation-refused");
    eitherWay.answers = { ...eitherWay.answers, p1: { ...eitherWay.answers.p1, hsaDistributions: "24000" } };
    const standardBoth = new Evaluation(rules, eitherWay);
    expect(["SCA.4C", "SCA.limitation", "SCA.29", "CAL.itemizes", "F540.18"].map((id) => standardBoth.line("p1", id).value?.toString())).toEqual(["1650", "2120", "530", "0", "5706"]);
    expect(status(eitherWay)[1]).not.toBe("missing");
    expect(status(eitherWay)[2]).not.toContain("Schedule CA (540)");
    // Where only IRC 68(c)'s reading would itemize (an HSA of $29,350: line 29 is $5,252 by the worksheet, $7,200 by IRC
    // 68(c)), it is refused still.
    eitherWay.answers = { ...eitherWay.answers, p1: { ...eitherWay.answers.p1, hsaDistributions: "29350" } };
    expect(new Evaluation(rules, eitherWay).line("p1", "CAL.itemizes").value?.toString()).toBe("0");
    expect(status(eitherWay)[2]).toContain("FTB's Itemized Deductions Worksheet and the law it follows");
  });

  it("tells a return that itemizes only in California to attach federal Schedule A to Form 540", () => {
    const golden = (name: string) => goldenInput(`us-2026/${name}`);
    const attach = (input: EngineInput, where: "finish" | "worksheet") => {
      const year = rulesFor("us", input.year)!;
      return notesOf(year, new Evaluation(year, input), "p1", where).filter((note) => note.includes("federal Schedule A"));
    };
    for (const input of [golden("ca-hsa-medical-joint"), backTo2025("ca-hsa-medical-itemizes")]) {
      for (const where of ["finish", "worksheet"] as const) {
        expect(attach(input, where)).toEqual([
          "California itemizes deductions while your federal return takes the standard deduction: attach a copy of federal Schedule A (Form 1040) to Form 540, as the Schedule CA (540) instructions ask. The federal return doesn't need it",
        ]);
      }
    }
    // Not when California takes the standard deduction too, nor when the federal return itemizes as well.
    expect(attach(golden("ca-hsa-medical-still-standard"), "finish")).toEqual([]);
    const itemizer = californian({ wages: "60000", answers: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "20000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", mortgageQualifies: "yes", itemCashGifts: "0", itemNoncashGifts: "0" } });
    expect(["US.itemizes", "CAL.itemizes"].map((id) => new Evaluation(rules, itemizer).line("p1", id).value?.toString())).toEqual(["1", "1"]);
    expect(attach(itemizer, "finish")).toEqual([]);
  });

  it("points a young child's credit at the W-2's state boxes when wages have no California wages, and not otherwise", () => {
    const young = (boxes: Record<string, string> | null) => {
      const input = californian({ wages: "40000", children: 1, hoh: true, childBirthDate: "2025-11-01" });
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, monthsWithYou: "2" };
      if (boxes) input.slips[0]!.boxes = boxes;
      return new Evaluation(rules, input).result().people[0]!.unhandled.join(" ");
    };
    // A W-2 entered without its state boxes (15, 16 and 17).
    const withoutState = young({ 1: "40000", 2: "3500", 5: "40000", 6: "580" });
    expect(withoutState).toContain("no California wages (box 15 CA and box 16)");
    expect(withoutState).not.toContain("no earned income");
    // No wages at all: the credit with no earned income isn't worked out.
    expect(young({ 1: "0", 2: "0", 15: "CA", 16: "0" })).toContain("With a child under 6 and no earned income");
    // California wages: the credit is worked out.
    expect(young(null)).not.toContain("Young Child Tax Credit");
  });

  it("says a separate return in a community property state isn't handled, on the federal return too", () => {
    const separate = new Evaluation(rules, californian({ wages: "60000", married: true, answers: { livedApartLastSixMonths: false } }));
    expect(separate.line("p1", "F1040.24").status).toBe("missing");
    expect(separate.result().people[0]!.unhandled.join(" ")).toContain("Form 8958");
    // In a state without community property, filing separately is worked out as before.
    expect(new Evaluation(rules, californian({ wages: "60000", married: true, state: "NY" })).line("p1", "F1040.24").status).not.toBe("missing");
  });
});

describe("California separate returns: both itemize or both take the standard deduction (Form 540, line 18)", () => {
  /** A golden case's input (test/golden/us-2025/), to change one fact of it. */
  const separateInput = (name: string) => goldenInput(`us-2025/${name}`);
  const itemizes = (evaluation: Evaluation) => evaluation.input.people.map((person) => evaluation.line(person.id, "CAL.itemizes").value?.toString());

  it("keeps whichever deducts more together while the federal returns can't be worked out, and never asks", () => {
    // Ari and Bea (case 10): both itemizing costs them $198 less, but their federal returns are refused (community
    // property, Form 8958), so the year's outcome can't be compared and the app keeps its default.
    const input = separateInput("ca-separate-itemize-default");
    const decided = decide(rules, input);
    expect(itemizes(decided)).toEqual(["0", "0"]);
    expect(decided.input.answers.p1!.caItemizeTogether).toBeUndefined();
    const result = decided.result();
    expect(result.people.flatMap((person) => [...person.missing, ...person.estimates].map((each) => each.question))).not.toContain("caItemizeTogether");
    expect(result.people.flatMap((person) => person.questions)).not.toContain("caSpouseItemizes");
  });

  it("applies the couple's choice to both returns, apart from the federal one", () => {
    const input = separateInput("ca-separate-itemize-default");
    for (const choice of ["itemize", "standard"]) {
      for (const person of ["p1", "p2"]) input.answers[person]!.caItemizeTogether = choice;
      const evaluation = new Evaluation(rules, input);
      expect(itemizes(evaluation)).toEqual(choice === "itemize" ? ["1", "1"] : ["0", "0"]);
      // The federal returns take the standard deduction either way.
      expect(["p1", "p2"].map((person) => evaluation.line(person, "US.itemizes").value?.toString())).toEqual(["0", "0"]);
    }
  });

  it("doesn't bind a spouse who files no California return", () => {
    const input = separateInput("ca-separate-itemize-default");
    input.people[1]!.province = "OR";
    const evaluation = new Evaluation(rules, input);
    // Ari's $9,000 is more than the $5,706 standard deduction: Ari itemizes alone.
    expect(evaluation.line("p1", "CAL.itemizes").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "F540.18").value?.toString()).toBe("9000");
  });

  it("with only one return here, asks whether the spouse itemizes on their California return, and says when they must", () => {
    const input = separateInput("ca-separate-spouse-standard");
    delete input.answers.p1!.caSpouseItemizes;
    const unanswered = new Evaluation(rules, input);
    expect(unanswered.result().people[0]!.missing.map((each) => each.question)).toContain("caSpouseItemizes");
    // Bea's return takes the larger when her spouse doesn't itemize; with more to itemize than $5,706, she itemizes,
    // and a warning says her spouse must itemize on their California return too.
    input.answers.p1!.caSpouseItemizes = false;
    expect(findHints(rules, input).map((hint) => hint.id)).not.toContain("caSpouseMustItemize");
    input.answers.p1!.itemCashGifts = "6000";
    expect(new Evaluation(rules, input).line("p1", "CAL.itemizes").value?.toString()).toBe("1");
    expect(findHints(rules, input).find((hint) => hint.id === "caSpouseMustItemize")).toMatchObject({ kind: "warning" });
    input.answers.p1!.caSpouseItemizes = true;
    expect(findHints(rules, input).map((hint) => hint.id)).not.toContain("caSpouseMustItemize");
    // Nothing to do for a spouse whose return is here and files no California return: it isn't bound either way.
    const away = separateInput("ca-separate-itemize-default");
    away.people[1]!.province = "OR";
    expect(findHints(rules, away).map((hint) => hint.id)).not.toContain("caSpouseMustItemize");
    // Single, or filing jointly, the question isn't asked.
    expect(new Evaluation(rules, californian({ wages: "60000" })).result().people[0]!.questions).not.toContain("caSpouseItemizes");
    expect(new Evaluation(rules, californian({ wages: "60000", joint: true })).result().people[0]!.questions).not.toContain("caSpouseItemizes");
  });
});

// The rules 2026 shares with 2025 (rules/us/2026 extends 2025 and has no California folder yet), fixed for incident
// SUG-9142 (CA1, CA3, CA4): line 10 counts a dependant only with a number on the return, Schedule CA line 2 column C
// asks for all the tax-exempt interest California doesn't tax, and the renter's credit asks who had the homeowner's
// exemption. The amounts are the golden cases' (us-2026/ca-dependant-*, ca-*-bond-interest, ca-renter-*).
describe("the 2026 California return, in the rules it shares with 2025", () => {
  const rules2026 = rulesFor("us", 2026)!;
  /** The input as 2026's, which asks whether they lived in California all year once, as livedInStateAllYear (ST.scope). */
  const in2026 = (input: EngineInput): EngineInput =>
    ({ ...JSON.parse(JSON.stringify(input).replaceAll('"livedInCaliforniaAllYear"', '"livedInStateAllYear"')), year: 2026 }) as EngineInput;
  const evaluate = (input: EngineInput) => new Evaluation(rules2026, in2026(input));
  const asked = (input: EngineInput, person = 0) => evaluate(input).result().people[person]!.questions;
  const renter = (options: Parameters<typeof californian>[0]) => evaluate(californian(options)).line("p1", "CAL.renterCredit").value?.toString() ?? null;
  const finish = (input: EngineInput) => notesOf(rules2026, evaluate(input), "p1", "finish");
  const worksheet = (input: EngineInput) => notesOf(rules2026, evaluate(input), "p1", "worksheet");

  it("asks for all the tax-exempt interest California doesn't tax: its own bonds, the five territories' and a qualifying fund's part", () => {
    // American Samoa's since SUG-11275 (incident SUG-10842 CA-AS; figures SUG-10843 §5): 48 USC 1670(b) bars any State
    // from taxing its bonds issued after October 16, 2004, and its industrial development bonds were exempt before.
    for (const year of [rules, rules2026]) {
      const question = year.questions.get("caBondInterest")!;
      expect(question.ask).toBe("Tax-exempt interest California doesn't tax");
      expect(question.help).toContain(
        "bonds of California or its cities, counties and districts, or of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds)",
      );
      expect(question.help).toContain("only if at least half of its assets were in such bonds or U.S. obligations at the end of each quarter");
      expect(question.help).toContain("otherwise none of the fund's");
      expect(question.help).toContain(
        "including interest from other states' bonds and from an American Samoa bond issued before October 17, 2004 that isn't an industrial development bond (Schedule CA, line 2, column C)",
      );
      expect(question.help).not.toContain("American Samoa's (Schedule CA");
      const line = year.lines.get("CAL.ownOtherStateBondInterest")!;
      expect(line.label).toBe("This person's tax-exempt interest California taxes");
      expect(line.source).toContain("1670(b)");
    }
  });

  it("refuses an answer over the tax-exempt interest, on the California return only", () => {
    const slips: EngineInput["slips"] = [{ id: "i", person: "p1", type: "INT", issuer: "Island Muni Fund", boxes: { 8: "1000" } }];
    const over = evaluate(californian({ wages: "60000", slips, answers: { hasInterest: true, caBondInterest: "1500" } }));
    expect(over.result().people[0]!.unhandled).toContain(
      "The tax-exempt interest California doesn't tax can't be more than your tax-exempt interest (box 8 of your 1099-INT and box 12 of your 1099-DIV): check it on Income",
    );
    expect(over.line("p1", "F540.17").status).toBe("missing");
    expect(over.line("p1", "F1040.24").status).not.toBe("missing");
    // All of it is fine: nothing added.
    expect(evaluate(californian({ wages: "60000", slips, answers: { hasInterest: true, caBondInterest: "1000" } })).line("p1", "SCA.2C").value?.toString()).toBe("0");
  });

  it("asks about the homeowner's property tax exemption apart from the rent, with the mobile home and possessory interest cases", () => {
    for (const year of [rules, rules2026]) {
      const rent = year.questions.get("caPaidRent")!.help!;
      expect(rent).toContain("or on the land under a mobile home you owned there");
      expect(rent).toContain("unless you or your landlord paid possessory interest taxes on it");
      expect(rent).not.toContain("homeowner's property tax exemption");
      expect(year.questions.get("caHomeownerExemption")).toMatchObject({ type: "boolean", module: "credits" });
      expect(year.questions.get("caSpouseHomeownerExemption")).toMatchObject({ type: "boolean", module: "credits" });
      expect(year.questions.get("livedApartAllYear")!.help).toContain("the California renter's credit, when one of you had the homeowner's property tax exemption on a home of your own");
    }
    expect(rules2026.questions.get("caHomeownerExemption")!.ask).toBe("You got California's homeowner's property tax exemption at any time in 2026");
  });

  it("gives the renter's credit by who rented and who had the homeowner's exemption (Qualification Record, questions 7 to 11)", () => {
    const yes = { caPaidRent: true, caHomeownerExemption: false };
    expect(renter({ wages: "40000", answers: yes })).toBe("60");
    expect(renter({ wages: "40000", answers: { caPaidRent: true, caHomeownerExemption: true } })).toBe("0");
    expect(renter({ wages: "40000", hoh: true, answers: yes })).toBe("120");
    // Joint: neither had it, $120; one, and apart all year, $60, whichever of you it was; one, not apart, or both, $0.
    expect(renter({ wages: "40000", joint: true, answers: yes, spouseAnswers: { caHomeownerExemption: false } })).toBe("120");
    expect(renter({ wages: "40000", joint: true, answers: { ...yes, livedApartAllYear: true }, spouseAnswers: { caHomeownerExemption: true } })).toBe("60");
    expect(renter({ wages: "40000", joint: true, answers: { caPaidRent: false, caHomeownerExemption: true, livedApartAllYear: true }, spouseAnswers: { caPaidRent: true, caHomeownerExemption: false } })).toBe("60");
    expect(renter({ wages: "40000", joint: true, answers: { ...yes, livedApartAllYear: false }, spouseAnswers: { caHomeownerExemption: true } })).toBe("0");
    expect(renter({ wages: "40000", joint: true, answers: { caPaidRent: true, caHomeownerExemption: true }, spouseAnswers: { caHomeownerExemption: true } })).toBe("0");
    // The spouse who had it is the only one who rented: $0, apart or not.
    expect(renter({ wages: "40000", joint: true, answers: { caPaidRent: false, caHomeownerExemption: false, livedApartAllYear: true }, spouseAnswers: { caPaidRent: true, caHomeownerExemption: true } })).toBe("0");
    // Neither rented: $0, and the exemption isn't asked.
    const owners = californian({ wages: "40000", joint: true, spouseAnswers: { caPaidRent: false } });
    expect(evaluate(owners).line("p1", "CAL.renterCredit").value?.toString()).toBe("0");
    expect([...asked(owners), ...asked(owners, 1)]).not.toContain("caHomeownerExemption");
    // Separate, only your return here: your spouse's exemption is asked of you, and living apart only then.
    const separate = { wages: "40000", married: true } as const;
    expect(renter({ ...separate, answers: { ...yes, caSpouseHomeownerExemption: false } })).toBe("60");
    expect(renter({ ...separate, answers: { ...yes, caSpouseHomeownerExemption: true, livedApartAllYear: true } })).toBe("60");
    expect(renter({ ...separate, answers: { ...yes, caSpouseHomeownerExemption: true, livedApartAllYear: false } })).toBe("0");
    expect(renter({ ...separate, answers: { caPaidRent: true, caHomeownerExemption: true } })).toBe("0");
  });

  it("asks the homeowner's exemption of each spouse once either rented, and living apart only when one of them had it", () => {
    const rent = californian({ wages: "40000", joint: true, answers: { caPaidRent: true, caHomeownerExemption: false }, spouseAnswers: { caHomeownerExemption: false } });
    expect(asked(rent)).toContain("caHomeownerExemption");
    expect(asked(rent, 1)).toContain("caHomeownerExemption");
    expect(asked(rent)).not.toContain("livedApartAllYear");
    expect(asked(rent, 1)).not.toContain("caPaidRent");
    const apart = californian({ wages: "40000", joint: true, answers: { caPaidRent: true, caHomeownerExemption: false, livedApartAllYear: true }, spouseAnswers: { caHomeownerExemption: true } });
    expect(asked(apart)).toContain("livedApartAllYear");
    expect(asked(apart)).not.toContain("caSpouseHomeownerExemption");
    // Single, the spouse's exemption and living apart aren't asked.
    const single = californian({ wages: "40000", answers: { caPaidRent: true, caHomeownerExemption: false } });
    expect(asked(single)).not.toContain("caSpouseHomeownerExemption");
    expect(asked(single)).not.toContain("livedApartAllYear");
  });

  it("reads the spouse's own answer filing separately with both returns here, and asks nothing over the income limit", () => {
    // ca-separate-both-standard's couple (separate property only), a year on: Bea ($20,000) rents, Ari ($120,000, over the
    // limit) had the exemption on a home of his own.
    const both = (apart: boolean) => {
      const { input } = goldenCase("us-2025/ca-separate-both-standard") as { input: EngineInput };
      input.answers.p1 = { ...input.answers.p1!, caHomeownerExemption: true };
      input.answers.p2 = { ...input.answers.p2!, caPaidRent: true, caHomeownerExemption: false, livedApartAllYear: apart };
      return input;
    };
    for (const [apart, credit] of [[true, "60"], [false, "0"]] as const) {
      const line = evaluate(both(apart)).line("p2", "CAL.renterCredit");
      expect([line.value?.toString(), line.status]).toEqual([credit, "complete"]);
    }
    expect(asked(both(true), 1)).not.toContain("caSpouseHomeownerExemption");
    // Ari's own credit stops at the limit, but his answer is Bea's question 9.
    expect(evaluate(both(true)).line("p1", "CAL.renterCredit").value?.toString()).toBe("0");
    expect(asked(both(true))).toContain("caHomeownerExemption");
    const unanswered = both(true);
    delete unanswered.answers.p1!.caHomeownerExemption;
    expect(evaluate(unanswered).result().people[0]!.missing.map((each) => each.question)).toContain("caHomeownerExemption");
    // Over the limit alone, nothing about renting is asked.
    const over = californian({ wages: "60000" });
    delete over.answers.p1!.caPaidRent;
    expect(asked(over).filter((id) => /caPaidRent|HomeownerExemption|livedApartAllYear/.test(id))).toEqual([]);
    // Both spouses had it: no credit, and living apart isn't asked.
    const owners = californian({ wages: "40000", joint: true, answers: { caPaidRent: true, caHomeownerExemption: true }, spouseAnswers: { caHomeownerExemption: true } });
    expect(asked(owners)).not.toContain("livedApartAllYear");
    // A qualifying surviving spouse who rents: $120, or nothing with the exemption.
    const widowed = (exemption: boolean) => {
      const { input } = goldenCase("us-2026/qualifying-surviving-spouse") as { input: EngineInput };
      input.people[0]!.province = "CA";
      input.answers.p1 = { ...input.answers.p1!, ...CALIFORNIAN, caPaidRent: true, caHomeownerExemption: exemption };
      return input;
    };
    expect(evaluate(widowed(false)).line("p1", "US.qss").value?.toString()).toBe("1");
    expect(evaluate(widowed(false)).line("p1", "CAL.renterCredit").value?.toString()).toBe("120");
    expect(evaluate(widowed(true)).line("p1", "CAL.renterCredit").value?.toString()).toBe("0");
  });

  it("counts on line 10 only a dependant whose number is on the return, and says on Finish how to claim one without", () => {
    const withTin = (dependantTin: string | null) => {
      const input = californian({ wages: "90000", children: 1, hoh: true });
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: dependantTin === null, ...(dependantTin === null ? {} : { dependantTin }) };
      return input;
    };
    const box = (input: EngineInput) => evaluate(input).line("p1", "F540.10box").value?.toString();
    expect([null, "ssn", "itin", "renewing", "atin", "applying", "none"].map((tin) => box(withTin(tin)))).toEqual(["1", "1", "1", "1", "1", "0", "0"]);
    // Kid 1's notes, on Finish only.
    const california = (notes: string[]) => notes.filter((note) => note.includes("California dependent exemption credit"));
    expect(california(finish(withTin("applying")))).toEqual([
      "No California dependent exemption credit for Kid 1 on this return: Form 540, line 10, counts a dependent only with their SSN, ITIN or ATIN on the return (R&TC 17054(d)). Once the IRS issues the ITIN, you can claim it with an amended Form 540 (check AMENDED at the top) and Schedule X, writing the ITIN on line 10. Or wait to file your California return until the ITIN arrives: filing by October 15, 2027 avoids the late-filing penalty, but any tax you owe is due April 15, 2027",
    ]);
    expect(california(finish(withTin("none")))).toEqual([
      "No California dependent exemption credit for Kid 1: Form 540, line 10, counts a dependent only with their SSN, ITIN or ATIN on the return (R&TC 17054(d)). Someone living in the United States can get an ITIN whatever their immigration status, so form FTB 3568 isn't for them (FTB 3568 instructions). Once Kid 1 has a number (a social security number if they can get one, otherwise an ITIN applied for with Form W-7 with a federal return that claims a tax benefit for them), you can claim it with an amended Form 540 (check AMENDED at the top) and Schedule X",
    ]);
    // A dependant living in Canada or Mexico may get no ITIN (only for a benefit such as head of household status, never
    // the credit for other dependents), so form FTB 3568 is for them (tax check N4, SUG-9990).
    const neighbour = withTin("none");
    neighbour.family.dependants[0]!.answers = { ...neighbour.family.dependants[0]!.answers, citizenOrResident: false, residentCanadaMexico: true, childMarried: false };
    expect(evaluate(neighbour).line("d0", "DEP.dependent").value?.toString()).toBe("1");
    expect(california(finish(neighbour))).toEqual([
      "No California dependent exemption credit for Kid 1 on this return: Form 540, line 10, counts a dependent only with their SSN or ITIN on the return (R&TC 17054(d)), or, for a dependent who lived in Canada or Mexico and can't get either number, with form FTB 3568 and documents of their identity and residence there, which Taxi doesn't prepare. The IRS issues Kid 1 an ITIN only with a federal return that claims head of household or qualifying surviving spouse status, the credit for child and dependent care, the American opportunity credit or the premium tax credit for them (not the credit for other dependents, which a resident of Canada or Mexico can't get), or for a return of their own (Instructions for Form W-7). If Kid 1 can get neither number, you can claim the credit with an amended Form 540 (check AMENDED at the top), Schedule X and form FTB 3568 (FTB 3568 instructions)",
    ]);
    expect(california(worksheet(neighbour))).toEqual([]);
    for (const tin of [null, "ssn", "itin", "renewing", "atin"]) expect(california(finish(withTin(tin)))).toEqual([]);
    expect(california(worksheet(withTin("applying")))).toEqual([]);
    expect(california(worksheet(withTin("none")))).toEqual([]);
    // Someone the return can't count as a dependent (they paid over half their own support) needs no number.
    const supported = withTin(null);
    supported.family.dependants[0]!.answers = { ...supported.family.dependants[0]!.answers, paidOwnSupport: true, supportedByYou: false, grossIncome: "0" };
    delete supported.family.dependants[0]!.answers.hasSSN;
    // (An estimate here, as the fixture leaves canBeClaimed to its default, never missing.)
    const line = evaluate(supported).line("p1", "F540.10box");
    expect([line.value?.toString(), line.status]).toEqual(["0", "estimate"]);
    // Not a California resident: no California note.
    expect(california(finish({ ...withTin("none"), people: [{ ...withTin("none").people[0]!, province: "TX" }] }))).toEqual([]);
  });

  // Incident SUG-9157 (CA5, CA6): FTB 3514 counts a qualifying child, and takes the credits for you and your spouse
  // filing jointly, only with a valid SSN (any, valid for employment or not) or an ITIN that hasn't expired, never an
  // ATIN or one applied for (3514 Booklet, Step 1 b and line 7; figures, SUG-9158 §1). The amounts are the golden
  // cases' (us-2026/ca-eitc-*, ca-fytc-*).
  describe("FTB 3514's numbers", () => {
    /** A California head of household with $4,000 of wages and a child of 4, whose number is `dependantTin` (null: an SSN valid for employment). */
    const parent = (dependantTin: string | null, answers: Record<string, string | boolean> = {}, wages = "4000") => {
      const input = californian({ wages, children: 1, hoh: true, childBirthDate: "2022-03-03", answers });
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: dependantTin === null, ...(dependantTin === null ? {} : { dependantTin }) };
      return input;
    };
    /** A Californian filing alone, or jointly with a spouse who has no wages, by the number each has (null: an SSN valid for employment). */
    const filer = (tin: string | null, spouseTin?: string | null, wages = "4000") =>
      californian({
        wages,
        ...(spouseTin === undefined ? {} : { joint: true }),
        answers: tin === null ? {} : { hasValidSSN: false, tin },
        spouseAnswers: { hasWages: false, ...(spouseTin === undefined || spouseTin === null ? {} : { hasValidSSN: false, tin: spouseTin }) },
      });
    const line = (input: EngineInput, id: string, who = "p1") => evaluate(input).line(who, id).value?.toString() ?? null;
    const fromFtb3514 = (notes: string[]) => notes.filter((note) => note.includes("FTB 3514"));

    it("counts a child with an SSN, valid for employment or not, or an ITIN, renewed included; never an ATIN, one applied for or none", () => {
      const tins = [null, "ssn", "itin", "renewing", "atin", "applying", "none"];
      expect(tins.map((tin) => line(parent(tin), "DEP.calEitcChild", "d0"))).toEqual(["1", "1", "1", "1", "0", "0", "0"]);
      // The no-child credit in their place ($259), and no Young Child Tax Credit. 2026's Young Child Tax Credit is $1,229
      // (3514 Booklet (2026), General Information; calYoungChildCredit in rules/us/2026/states/ca/).
      expect(tins.map((tin) => [line(parent(tin), "F3514.20"), line(parent(tin), "F3514.28")])).toEqual([
        ...Array(4).fill(["1149", "1229"]),
        ...Array(3).fill(["259", "0"]),
      ]);
    });

    it("takes the credits only with a number for you, and for your spouse filing jointly", () => {
      const tins = [null, "ssn", "itin", "renewing", "applying", "none"];
      expect(tins.map((tin) => line(filer(tin), "CAL.eitcNumbers"))).toEqual(["1", "1", "1", "1", "0", "0"]);
      expect(tins.map((tin) => line(filer(tin), "F3514.20"))).toEqual(["259", "259", "259", "259", "0", "0"]);
      expect(tins.map((tin) => line(filer(null, tin), "CAL.eitcNumbers"))).toEqual(["1", "1", "1", "1", "0", "0"]);
      expect(tins.map((tin) => line(filer(tin, null), "CAL.eitcNumbers"))).toEqual(["1", "1", "1", "1", "0", "0"]);
    });

    it("doesn't refuse the Young Child Tax Credit with no earned income when the numbers stop it, and none is applied for", () => {
      const noWages = (spouseTin: string) => {
        const input = californian({ wages: "0", joint: true, children: 1, childBirthDate: "2023-02-02", spouseAnswers: { hasWages: false, hasValidSSN: false, tin: spouseTin } });
        input.slips[0]!.boxes = { 1: "0", 2: "0", 15: "CA", 16: "0" };
        return evaluate(input).result().people[0]!.unhandled.join(" ");
      };
      expect(noWages("itin")).toContain("With a child under 6 and no earned income");
      // An ITIN applied for may still give it on an amended return, which this app doesn't work out either.
      expect(noWages("applying")).toContain("With a child under 6 and no earned income");
      expect(noWages("none")).not.toContain("Young Child Tax Credit");
    });

    // Taxi Lead's interim (SUG-10056), where figures SUG-9158 §3.4 would refuse only with the numbers held: the notes
    // on a number to come need earned income, so without the refusal the return would show no Young Child Tax Credit
    // and not say it may be claimed once the number comes. Refused, as with a counted child, until a note for this case
    // exists.
    it("refuses the Young Child Tax Credit with no earned income while a number is to come, the child's too", () => {
      const unhandled = (input: EngineInput) => evaluate(input).result().people[0]!.unhandled.join(" ");
      const refusal = "With a child under 6 and no earned income, you may still get the Young Child Tax Credit (FTB 3514, line 23)";
      // Your ITIN applied for (your spouse's: the test above), the child's, or an ATIN.
      expect(unhandled(parent(null, { hasValidSSN: false, tin: "applying" }, "0"))).toContain(refusal);
      expect(unhandled(parent("applying", {}, "0"))).toContain(refusal);
      expect(unhandled(parent("atin", {}, "0"))).toContain(refusal);
      expect(unhandled(parent("atin", { hasValidSSN: false, tin: "applying" }, "0"))).toContain(refusal);
      // The child would count, which lifts Step 4's age test: a parent of 17 too.
      const teen = parent("atin", {}, "0");
      teen.people[0]!.birthDate = "2009-05-05";
      expect(unhandled(teen)).toContain(refusal);
      // No number and none to come, a child of 6 or older, or earned income: nothing to refuse.
      expect(unhandled(parent("none", {}, "0"))).not.toContain("Young Child Tax Credit");
      expect(unhandled(parent("atin", { hasValidSSN: false, tin: "none" }, "0"))).not.toContain("Young Child Tax Credit");
      const older = parent("atin", {}, "0");
      older.family.dependants[0]!.birthDate = "2019-03-03";
      expect(unhandled(older)).not.toContain("Young Child Tax Credit");
      expect(unhandled(parent("atin"))).not.toContain("Young Child Tax Credit");
      // Being claimable doesn't stop a parent (Step 3 has no such test; incident SUG-9157, CA9). Nor where the child
      // wouldn't make the credits yours: you could be someone else's qualifying child (Step 3 f), or you file separately.
      expect(unhandled(parent("atin", { canBeClaimed: true }, "0"))).toContain(refusal);
      expect(unhandled(parent("atin", { qualifyingChildOfOther: "taxpayer" }, "0"))).not.toContain("Young Child Tax Credit");
      expect(unhandled(parent("atin", { qualifyingChildOfOther: "refundOnly" }, "0"))).toContain(refusal);
      const separate = californian({ wages: "0", married: true, children: 1, childBirthDate: "2022-03-03", answers: { livedApartLastSixMonths: false, spouseNonresidentAlien: false, qualifiedOvertime: "0" } });
      separate.slips[0]!.boxes = { 1: "0", 2: "0", 15: "CA", 16: "0" };
      separate.family.dependants[0]!.answers = { ...separate.family.dependants[0]!.answers, hasSSN: false, dependantTin: "atin" };
      expect(evaluate(separate).line("p1", "US.separate").value?.toString()).toBe("1");
      expect(unhandled(separate)).not.toContain("Young Child Tax Credit");
    });

    // Incident SUG-9157 (CA9, CA10; figures, SUG-9158 §2.2, §2.3 and §3.4): being claimable stops only a filer without a
    // qualifying child (Step 4 f), with no refund-only exception, and never a couple filing jointly (Step 4 d); someone
    // else's qualifying child gets none (Step 3 f, Step 4 e), unless that person files only for a refund. The amounts
    // are the golden cases' (us-2026/ca-eitc-claimable-*, ca-eitc-qc-of-parent-*, ca-eitc-joint-*).
    it("gives a claimable parent the credits, and stops a claimable filer only without a qualifying child, refund only or not", () => {
      expect(["F3514.20", "F3514.28"].map((id) => line(parent(null, { canBeClaimed: true }), id))).toEqual(["1149", "1229"]);
      // A parent of 17 whom someone can claim is asked about a baby's number too: the child can give the credits.
      const teen = parent(null, { canBeClaimed: true }, "6000");
      teen.people[0]!.birthDate = "2009-05-05";
      teen.family.dependants[0]!.birthDate = "2025-03-03";
      expect(line(teen, "CAL.eitcKids")).toBe("1");
      delete teen.family.dependants[0]!.answers!.hasSSN;
      expect(evaluate(teen).result().dependants.flatMap((dependant) => dependant.questions)).toContain("hasSSN");
      // Without a child: none, even when the person who can claim you files only to get back tax withheld.
      const alone = (answers: Record<string, string | boolean>) => californian({ wages: "4000", answers });
      expect(line(alone({ canBeClaimed: false }), "F3514.20")).toBe("259");
      expect(line(alone({ canBeClaimed: true }), "F3514.20")).toBe("0");
      expect(line(alone({ canBeClaimed: true, claimerRefundOnly: true }), "F3514.20")).toBe("0");
      const read = (input: EngineInput) => evaluate(input).answersRead("p1", "CAL.eitcEligible").map((answer) => answer.question);
      expect(read(alone({ canBeClaimed: true, claimerRefundOnly: true }))).not.toContain("claimerRefundOnly");
      // Being claimable is tested first without a child, so it isn't asked whether you are someone else's qualifying child.
      expect(read(alone({ canBeClaimed: true }))).not.toContain("qualifyingChildOfOther");
    });

    it("gives someone else's qualifying child none of the credits, with a child or without, and asks it from 18, never filing jointly", () => {
      expect(["F3514.20", "F3514.28"].map((id) => line(parent(null, { qualifyingChildOfOther: "taxpayer" }), id))).toEqual(["0", "0"]);
      expect(["F3514.20", "F3514.28"].map((id) => line(parent(null, { qualifyingChildOfOther: "refundOnly" }), id))).toEqual(["1149", "1229"]);
      // At 19 without a child, where the federal credit (from 25) doesn't ask it.
      const young = (answer: string) => californian({ wages: "4000", birthDate: "2007-05-05", answers: { qualifyingChildOfOther: answer } });
      expect(["taxpayer", "refundOnly", "no"].map((answer) => line(young(answer), "F3514.20"))).toEqual(["0", "259", "259"]);
      expect(evaluate(young("no")).answersRead("p1", "US.eicEligible").map((answer) => answer.question)).not.toContain("qualifyingChildOfOther");
      expect(evaluate(young("no")).answersRead("p1", "CAL.eitcEligible").map((answer) => answer.question)).toContain("qualifyingChildOfOther");
      // Filing jointly, neither spouse is asked, and a couple someone can claim isn't stopped (Taxi Lead's decision, SUG-9158 Q4).
      const couple = (answers: Record<string, string | boolean>) =>
        californian({ wages: "4000", joint: true, birthDate: "2007-05-05", spouseBirthDate: "2007-06-06", answers, spouseAnswers: { hasWages: false } });
      expect(evaluate(couple({})).answersRead("p1", "CAL.eitcEligible").map((answer) => answer.question)).not.toContain("qualifyingChildOfOther");
      expect(line(couple({ canBeClaimed: true }), "F3514.20")).toBe("259");
    });

    it("says on Finish, not on the worksheet, how to claim the credits once a number applied for is issued, where it would give them", () => {
      const w7 = (whose: string) =>
        `No California earned income tax credit (or Young Child or Foster Youth Tax Credit) on this return: FTB 3514 needs ${whose} ITIN on it (3514 Booklet, Step 1 b and line 7). If the IRS issues it by October 15, 2027, you can claim them on an amended Form 540 (check AMENDED at the top, with Schedule X), or wait to file your California return until it arrives: filing by October 15, 2027 avoids the late-filing penalty, but any tax you owe is due April 15, 2027`;
      expect(fromFtb3514(finish(filer("applying")))).toEqual([w7("your")]);
      expect(fromFtb3514(finish(filer(null, "applying")))).toEqual([w7("your spouse's")]);
      expect(fromFtb3514(finish(filer("applying", "applying")))).toEqual([w7("your"), w7("your spouse's")]);
      // Where the credit isn't for them anyway: over the income limit, or the other spouse has no number to come.
      expect(fromFtb3514(finish(filer("applying", undefined, "40000")))).toEqual([]);
      expect(fromFtb3514(finish(filer("none", "applying")))).toEqual([]);
      expect(fromFtb3514(finish(filer("applying", "none")))).toEqual([]);
      expect(fromFtb3514(worksheet(filer("applying")))).toEqual([]);

      const child = "Kid 1 isn't counted for California's earned income tax credit or Young Child Tax Credit on this return: FTB 3514 needs their SSN or ITIN on it (3514 Booklet, line 7; an ATIN can't be used). If they get one by October 15, 2027, you can claim them on an amended Form 540 with Schedule X";
      expect(fromFtb3514(finish(parent("applying")))).toEqual([child]);
      expect(fromFtb3514(finish(parent("atin")))).toEqual([child]);
      expect(fromFtb3514(worksheet(parent("atin")))).toEqual([]);
      // No number to come (line 10's note says how to get one), a parent with no number, or a child who isn't a
      // qualifying child for other reasons (with them under 7 months).
      expect(fromFtb3514(finish(parent("none")))).toEqual([]);
      expect(fromFtb3514(finish(parent("atin", { hasValidSSN: false, tin: "none" })))).toEqual([]);
      const away = parent("atin");
      away.family.dependants[0]!.answers = { ...away.family.dependants[0]!.answers, monthsWithYou: "5" };
      expect(fromFtb3514(finish(away))).toEqual([]);

      // A parent and child both applying: each note, as both numbers are needed. At 17, the parent gets the credit
      // only with the child (no age test with a qualifying child), so only with a child to come.
      expect(fromFtb3514(finish(parent("applying", { hasValidSSN: false, tin: "applying" })))).toEqual([w7("your"), child]);
      const teen = { hasValidSSN: false, tin: "applying" };
      const teenParent = (dependantTin: string | null) => ({ ...parent(dependantTin, teen), people: [{ ...parent(dependantTin, teen).people[0]!, birthDate: "2009-05-05" }] });
      expect(fromFtb3514(finish(teenParent("applying")))).toEqual([w7("your"), child]);
      expect(fromFtb3514(finish(teenParent("none")))).toEqual([]);

      // Only where the child would change a credit: with three children counted, a fourth changes the EITC no more,
      // and the Young Child Tax Credit only when none of the three is under 6.
      const fourth = (birthDates: string[], tin: string) => {
        const input = parent(tin);
        const kid = input.family.dependants[0]!;
        input.family.dependants = [...birthDates.map((birthDate, index) => ({ ...structuredClone(kid), id: `d${index + 1}`, name: `Kid ${index + 2}`, birthDate, answers: { ...kid.answers, hasSSN: true } })), kid];
        return input;
      };
      expect(fromFtb3514(finish(fourth(["2014-01-01", "2016-01-01", "2018-01-01"], "atin")))).toEqual([child]);
      expect(fromFtb3514(finish(fourth(["2014-01-01", "2016-01-01", "2023-01-01"], "atin")))).toEqual([]);
      expect(fromFtb3514(finish(fourth(["2014-01-01", "2016-01-01"], "applying")))).toEqual([child]);
    });

    it("says on Finish that a renewed ITIN counts as Taxi's reading, with the Booklet's deadline, where it counts for a credit", () => {
      const renewed = (whose: string) =>
        `${whose} ITIN is being renewed with the Form W-7 you send the IRS with your federal return, and Taxi counts it for California's earned income tax credit and its Young Child and Foster Youth Tax Credits. FTB 3514 needs a valid ITIN, one "that is not expired or revoked", and the 3514 Booklet (line 7) says: "If you did not have an SSN or federal ITIN by the due date of your 2026 return (including extensions), you cannot claim the EITC, YCTC, or FYTC on either your original or an amended 2026 return, even if you later get an SSN or federal ITIN." That date is October 15, 2027`;
      expect(fromFtb3514(finish(filer("renewing")))).toEqual([renewed("Your")]);
      expect(fromFtb3514(finish(filer(null, "renewing")))).toEqual([renewed("Your spouse's")]);
      expect(fromFtb3514(finish(parent("renewing")))).toEqual([
        `Kid 1's ITIN is being renewed with the Form W-7 you send the IRS with your federal return, and Taxi counts Kid 1 for California's earned income tax credit and Young Child Tax Credit. FTB 3514 needs a valid ITIN, one "that is not expired or revoked", and the 3514 Booklet (line 7) says: "Also, if a child did not have an SSN or federal ITIN by the due date of your return (including extensions), you cannot count that child as a qualifying child in figuring the EITC or YCTC on either your original or an amended 2026 return, even if that child later gets an SSN or federal ITIN." That date is October 15, 2027`,
      ]);
      // With three other children counted and one of them under 6, Kid 1's number changes no credit.
      const fourth = parent("renewing");
      const kid = fourth.family.dependants[0]!;
      fourth.family.dependants.push(...["2014-01-01", "2016-01-01", "2023-01-01"].map((birthDate, index) => ({ ...structuredClone(kid), id: `d${index + 1}`, name: `Kid ${index + 2}`, birthDate, answers: { ...kid.answers, hasSSN: true } })));
      expect(fromFtb3514(finish(fourth))).toEqual([]);
      fourth.family.dependants[3]!.birthDate = "2018-01-01";
      expect(fromFtb3514(finish(fourth))).toHaveLength(1);
      // No credit for it to count for, and never on the worksheet.
      expect(fromFtb3514(finish(filer("renewing", undefined, "40000")))).toEqual([]);
      expect(fromFtb3514(finish(parent("renewing", {}, "40000")))).toEqual([]);
      expect(fromFtb3514(worksheet(filer("renewing")))).toEqual([]);
      expect(fromFtb3514(worksheet(parent("renewing")))).toEqual([]);
      // Not a California resident: no California note.
      expect(fromFtb3514(finish({ ...filer("applying"), people: [{ ...filer("applying").people[0]!, province: "TX" }] }))).toEqual([]);
    });
  });
});

// PR #58's review, F5, and PR #65's, F18 (SUG-5187), on 2026, which runs 2025's California rules until its own folder:
// CalEITC's age of 18 (calEitcAge, SUG-4232's figures: 18 for 2026 too), reached on the day before the birthday as
// SUG-4225's ruling (F4) reads the 3514 Booklet's "born on or before January 1", a year on; and each condition of the
// warning that a spouse filing a separate California return must itemize too (hints.yaml, caSpouseMustItemize).
describe("the 2026 California return: CalEITC's age, and when a spouse must itemize too", () => {
  const rules2026 = rulesFor("us", 2026)!;
  /** The input as 2026's, which asks whether they lived in California all year once, as livedInStateAllYear (ST.scope). */
  const in2026 = (input: EngineInput): EngineInput =>
    ({ ...JSON.parse(JSON.stringify(input).replaceAll('"livedInCaliforniaAllYear"', '"livedInStateAllYear"')), year: 2026 }) as EngineInput;
  const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules2026, in2026(input)).line(personId, id).value?.toString() ?? null;
  const ITEMS = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "9000", itemNoncashGifts: "0", cashGiftsNot12f: "no" };
  const warned = (input: EngineInput) => findHints(rules2026, in2026(input)).filter((hint) => hint.id === "caSpouseMustItemize").map((hint) => hint.personId);

  it("counts a spouse filing jointly 18 for the CalEITC when born on January 1, 2009, and not a day later", () => {
    // Alex is 16: only Sam's age counts.
    const joint = (spouseBirthDate: string) => californian({ wages: "20000", joint: true, birthDate: "2010-03-03", spouseBirthDate });
    expect(line(joint("2009-01-01"), "CAL.eitcAge")).toBe("1");
    expect(line(joint("2009-01-02"), "CAL.eitcAge")).toBe("0");
  });

  it("warns that a spouse must itemize on their separate California return only when each condition holds", () => {
    // Filing separately, only Alex's return here, $9,000 of gifts, more than the California standard deduction, and the
    // spouse doesn't itemize: Alex itemizes, and the spouse must too.
    const separate = californian({ wages: "60000", married: true, answers: { ...ITEMS, caSpouseItemizes: false } });
    expect(line(separate, "CAL.itemizes")).toBe("1");
    expect(warned(separate)).toEqual(["p1"]);
    // The spouse itemizes already.
    expect(warned(californian({ wages: "60000", married: true, answers: { ...ITEMS, caSpouseItemizes: true } }))).toEqual([]);
    // Not itemizing: $300 of gifts.
    const standard = californian({ wages: "60000", married: true, answers: { ...ITEMS, itemCashGifts: "300", caSpouseItemizes: false } });
    expect(line(standard, "CAL.itemizes")).toBe("0");
    expect(warned(standard)).toEqual([]);
    // Not filing separately: single, with an answer saved while married.
    const single = californian({ wages: "60000", answers: { ...ITEMS, caSpouseItemizes: false } });
    expect(line(single, "CAL.itemizes")).toBe("1");
    expect(warned(single)).toEqual([]);
    // Not a California return: an Oregon resident.
    expect(warned(californian({ wages: "60000", married: true, state: "OR", answers: { ...ITEMS, caSpouseItemizes: false } }))).toEqual([]);
    // Both returns here, Sam with $60,000 of wages and $9,000 of gifts too: the app has both itemize or neither (here
    // both), so no warning, even with the answer saved while only Alex's return was here.
    const both = californian({
      wages: "60000",
      joint: true,
      answers: { ...ITEMS, caSpouseItemizes: false },
      spouseAnswers: { ...CALIFORNIAN, ...ITEMS, spouseItemizes: false, paidHalfOfHome: true, paidForCare: false },
      slips: [{ id: "w2", person: "p2", type: "W2", issuer: "Bolt", boxes: { 1: "60000", 2: "0", 5: "60000", 6: "870", 15: "CA", 16: "60000", 17: "0" } }],
    });
    both.family = { ...both.family, filingStatus: "separate" };
    expect([line(both, "CAL.itemizes"), line(both, "CAL.itemizes", "p2")]).toEqual(["1", "1"]);
    expect(warned(both)).toEqual([]);
  });
});

// Incident SUG-9223, Fix A (SUG-9228) and Build C (SUG-9232): FTB denies head of household to a California return
// without form FTB 3532 (2025 Form 540 Booklet, Head of Household). One entry shared by 2025 and 2026 (forms.yaml
// formsToAdd.F3532) names it on Finish and the worksheet for the person who qualifies you, the youngest who passes
// California's test, with its year's form and what goes on each line from the F3532 lines (figures, SUG-9177 §1, §3 and
// §4); 2026 is tested as compiled, whether or not it is open.
describe("form FTB 3532 on a California head of household return, in 2025 and 2026", () => {
  const rules2026 = rulesFor("us", 2026)!;
  const YEARS = [
    [2025, rules],
    [2026, rules2026],
  ] as const;
  const FTB3532 = "Form FTB 3532, Head of Household Filing Status Schedule";
  const forYear = (text: string, year: number) => text.replaceAll("{year}", String(year));
  const WHY =
    "because you file your California return as head of household, and FTB denies that status without it: get the {year} form at " +
    "https://www.ftb.ca.gov/forms/{year}/{year}-3532.pdf, fill it in with Kid 1 as the person who qualifies you, and attach it right " +
    "after Form 540. At the top, write your name as on the return and your SSN or ITIN";
  const LINE_1: Record<string, string> = {
    a: "Line 1: check a (not legally married or an RDP during {year})",
    b: "Line 1: check b (your spouse died before {year})",
    c: "Line 1: check c (your marriage was annulled)",
    divorce: "Line 1: check d (a final decree of divorce in {year})",
    separation: "Line 1: check d (a final decree of legal separation by December 31, {year})",
    married: "Line 1: check e if you didn't live with your spouse at any time in {year}, or f if you did, with the dates of each time you lived together",
  };
  // Kid 1, a son of 10 (11 in 2026) who lived with you all year, with no income.
  const CHILD = [
    "Line 2: check a (son, daughter, stepson or stepdaughter)",
    "Line 3: Kid 1's first and last name, their SSN (or their ITIN, if they can't get an SSN) and their date of birth (mm/dd/yyyy); for " +
      "someone born and died in {year} with neither number, write \"Died\" and attach copies of their birth and death certificates",
    "Skip lines 3a and 3b: Kid 1 was under 19 in {year}",
    "Line 4: $0.00, Kid 1's gross income in {year} (the income taxable on a federal return; for someone married or an RDP, with their " +
      "community interest in their spouse's or partner's income)",
    "Line 5: 365 days",
  ];
  const MARRIED_DAYS =
    "As you were married on December 31, line 5 counts half of the days you, your spouse and that person lived together in your home, " +
    "and all of the days you and that person lived there without your spouse. If your spouse lived in your home at any time in the last " +
    "six months of {year}, California doesn't allow head of household";
  const why = (year: number, ...sentences: string[]) => forYear([WHY, ...sentences].join(". "), year);

  /** The forms to add a return names, worked out with a year's rules. */
  const toAdd = (yearRules: RuleSet, input: EngineInput, personId = "p1") =>
    formsToAdd(yearRules, new Evaluation(yearRules, { ...input, year: yearRules.year }), personId);
  const named = (yearRules: RuleSet, input: EngineInput, personId = "p1") => toAdd(yearRules, input, personId).filter((each) => each.form === FTB3532);
  const line = (yearRules: RuleSet, input: EngineInput, id: string) => new Evaluation(yearRules, { ...input, year: yearRules.year }).line("p1", id).value?.toString() ?? null;
  /** A Californian head of household with a son of 10, with no income, by their marital status. */
  const parent = (maritalStatus: string, answers: Record<string, string | boolean> = {}, child: Record<string, string | boolean> = {}) => {
    const input = californian({ wages: "60000", hoh: true, answers });
    input.family = { ...input.family, maritalStatus };
    const kid = input.family.dependants[0]!;
    kid.answers = { ...kid.answers, grossIncome: "0", ...child };
    return input;
  };

  it("names it for the person who qualifies you, with the year's form and line 1's box by your marital status, then lines 2 to 5", () => {
    for (const [year, yearRules] of YEARS) {
      for (const [what, status, answers, child, box] of [
        ["single", "single", {}, {}, "a"],
        ["widowed before the year", "widowed", { spouseDiedIn2025: false, spouseDiedIn2023Or2024: false }, {}, "b"],
        ["divorced before the year", "divorced", { marriageEnded: "before" }, {}, "a"],
        ["divorced in the year", "divorced", { marriageEnded: "decree" }, { spouseInHome: false }, "divorce"],
        ["annulled", "divorced", { marriageEnded: "annulled" }, {}, "c"],
        ["legally separated", "separated", {}, { spouseInHome: false }, "separation"],
      ] as const) {
        const input = parent(status, answers, child);
        expect([line(yearRules, input, "US.hoh"), line(yearRules, input, "CAL.files")], `${year} ${what}`).toEqual(["1", "1"]);
        expect(named(yearRules, input), `${year} ${what}`).toEqual([{ form: FTB3532, why: why(year, LINE_1[box]!, ...CHILD) }]);
      }
    }
    // 2026's words are 2025's a year on: 2026's form, never 2025's address.
    const in2026 = named(rules2026, parent("single"))[0]!.why;
    expect(in2026).toContain("get the 2026 form at https://www.ftb.ca.gov/forms/2026/2026-3532.pdf");
    expect(in2026).not.toMatch(/2025/);
    expect(in2026).toBe(named(rules, parent("single"))[0]!.why.replaceAll("2025", "2026"));
  });

  // Line 1 is asked only of a divorced filer (Q6), and line 5's half days (Q7) only where line 1 is d.
  it("asks how a marriage ended only of a divorced filer, and whether a spouse lived in the home only where line 1 is d", () => {
    for (const [year, yearRules] of YEARS) {
      const asked = (input: EngineInput) => {
        const result = new Evaluation(yearRules, { ...input, year }).result();
        return { you: result.people[0]!.questions.filter((id) => id === "marriageEnded"), kid: result.dependants[0]!.questions.filter((id) => id === "spouseInHome") };
      };
      expect(asked(parent("single")), `${year} single`).toEqual({ you: [], kid: [] });
      expect(asked(parent("divorced", { marriageEnded: "before" })), `${year} divorced before`).toEqual({ you: ["marriageEnded"], kid: [] });
      expect(asked(parent("divorced", { marriageEnded: "decree" }, { spouseInHome: false })), `${year} divorced in the year`).toEqual({ you: ["marriageEnded"], kid: ["spouseInHome"] });
      expect(asked(parent("separated", {}, { spouseInHome: false })), `${year} separated`).toEqual({ you: [], kid: ["spouseInHome"] });
      expect(asked(californian({ wages: "60000", state: "TX", box15: "TX", hoh: true })), `${year} Texas`).toEqual({ you: [], kid: [] });
    }
  });

  // Line 5's half days halve days in your home: a father or mother who lived in their own home all year has none, so
  // isn't asked. Nor are anyone's days asked for it alone: a father with you part of the year who died has line 5 365
  // and no days test (Parent/Stepparent), so his months decide.
  it("asks whether a spouse lived in the home only of someone who lived in it, and never asks days for that alone", () => {
    for (const [year, yearRules] of YEARS) {
      const father = goldenInput("us-2026/ca-hoh-parent-elsewhere-divorced");
      const asked = (answers: Record<string, string | boolean>) => {
        const input = structuredClone(father);
        input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, ...answers };
        return new Evaluation(yearRules, { ...input, year }).result().dependants[0]!.questions.filter((id) => id === "spouseInHome" || id === "daysWithYou");
      };
      expect(asked({}), `${year} a father in his own home`).toEqual([]);
      expect(asked({ diedInYear: true }), `${year} a father in his own home who died`).toEqual([]);
      expect(asked({ monthsWithYou: "4", diedInYear: true, spouseInHome: false }), `${year} a father with you 4 months who died`).toEqual(["spouseInHome"]);
      expect(asked({ monthsWithYou: "4", daysWithYou: "120", spouseInHome: false }), `${year} a father with you 4 months`).toEqual(expect.arrayContaining(["spouseInHome", "daysWithYou"]));
    }
  });

  // An older one's questions wait until every younger one fails (anyYounger), the half days' too: while the younger
  // child's days are pending, whether the older one is named is unknown, and the older one's days aren't asked.
  it("asks an older child's days for the half days only once the younger one fails", () => {
    for (const [year, yearRules] of YEARS) {
      const input = parent("divorced", { marriageEnded: "decree" }, { monthsWithYou: "8" });
      const younger = input.family.dependants[0]!;
      input.family.dependants.push({ ...younger, id: "d1", name: "Kid 2", birthDate: "2012-03-03", answers: { ...younger.answers } });
      const questions = (id: string) => new Evaluation(yearRules, { ...input, year }).result().dependants.find((each) => each.dependantId === id)!.questions;
      expect(questions("d0"), `${year} the younger`).toContain("daysWithYou");
      expect(questions("d1"), `${year} the older`).not.toContain("daysWithYou");
      younger.answers = { ...younger.answers, daysWithYou: "150" };
      expect(questions("d1"), `${year} the older, once the younger fails`).toContain("daysWithYou");
    }
  });

  it("refuses line 5's half days when a spouse or former spouse lived in the home, without denying head of household", () => {
    for (const [year, yearRules] of YEARS) {
      const result = new Evaluation(yearRules, { ...parent("separated", {}, { spouseInHome: true }), year }).result();
      expect(result.people[0]!.unhandled.filter((note) => note.includes("FTB 3532")), String(year)).toEqual([
        `Your spouse or former spouse lived in your home in ${year} at the same time as the person who qualifies you for head of household, and California's FTB 3532 may then count only half of those days on line 5. This app doesn't work out that count yet, which doesn't mean you don't qualify as head of household`,
      ]);
    }
  });

  it("gives a married head of household who lived apart boxes e and f and the half days, on a return refused for community property", () => {
    for (const [year, yearRules] of YEARS) {
      const input = parent("married", { spouseNonresidentAlien: false, livedApartLastSixMonths: true });
      const married = californian({ wages: "60000", married: true, hoh: true, answers: { spouseNonresidentAlien: false, livedApartLastSixMonths: true } });
      input.family = { ...married.family, dependants: input.family.dependants };
      const evaluation = new Evaluation(yearRules, { ...input, year });
      expect([line(yearRules, input, "US.livingApart"), line(yearRules, input, "US.hoh"), line(yearRules, input, "CAL.files")], String(year)).toEqual(["1", "1", "1"]);
      expect(evaluation.result().people[0]!.unhandled.join(" "), String(year)).toMatch(/Filing separately while you live in a community property state/);
      expect(named(yearRules, input), String(year)).toEqual([{ form: FTB3532, why: why(year, LINE_1.married!, ...CHILD, MARRIED_DAYS) }]);
    }
  });

  it("gives the married rules for line 5 to a married head of household who lived apart, with both returns prepared here", () => {
    for (const [year, yearRules] of YEARS) {
      const input = californian({ wages: "60000", joint: true, hoh: true, answers: { livedApartLastSixMonths: true }, spouseAnswers: { ...CALIFORNIAN, hasWages: false } });
      input.family = { ...input.family, filingStatus: "separate" };
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, grossIncome: "0" };
      expect([line(yearRules, input, "US.livingApart"), line(yearRules, input, "US.hoh"), line(yearRules, input, "CAL.files")], String(year)).toEqual(["1", "1", "1"]);
      expect(named(yearRules, input), String(year)).toEqual([{ form: FTB3532, why: why(year, LINE_1.married!, ...CHILD, MARRIED_DAYS) }]);
      // Both returns are prepared here, so the spouse isn't a nonresident alien, and isn't asked about.
      expect(new Evaluation(yearRules, { ...input, year }).result().people[0]!.questions, String(year)).not.toContain("spouseNonresidentAlien");
    }
  });

  // Pub. 1540, Nonresident Alien Spouse/RDP: "you are unmarried or not a registered domestic partner for head of
  // household purposes", so line 5's half days and the last six months don't apply to them.
  it("gives a married head of household with a nonresident-alien spouse boxes e and f, without the married rules for line 5", () => {
    for (const [year, yearRules] of YEARS) {
      const input = californian({ wages: "60000", married: true, hoh: true, answers: { spouseNonresidentAlien: true } });
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, grossIncome: "0" };
      expect([line(yearRules, input, "US.considerUnmarried"), line(yearRules, input, "US.hoh"), line(yearRules, input, "CAL.files")], String(year)).toEqual(["1", "1", "1"]);
      expect(named(yearRules, input), String(year)).toEqual([{ form: FTB3532, why: why(year, LINE_1.married!, ...CHILD) }]);
    }
  });

  // Pub. 1540, Widow or Widower: "If your spouse died during the year, then you were married at the end of the year",
  // so line 1's box b (a spouse who died before the year) isn't theirs. Taxi refuses that return (SCOPE.widowed).
  it("gives no box b to someone whose spouse died in the year", () => {
    for (const [year, yearRules] of YEARS) {
      const input = parent("widowed", { spouseDiedIn2025: true });
      const evaluation = new Evaluation(yearRules, { ...input, year });
      expect([line(yearRules, input, "US.hoh"), line(yearRules, input, "CAL.files"), line(yearRules, input, "F3532.1")], String(year)).toEqual(["1", "1", "0"]);
      expect(evaluation.result().people[0]!.unhandled.join(" "), String(year)).toMatch(/Your spouse died in/);
      expect(named(yearRules, input), String(year)).toEqual([{ form: FTB3532, why: why(year, ...CHILD) }]);
    }
  });

  it("names it on no other return: single, filing jointly, or head of household outside California", () => {
    for (const [year, yearRules] of YEARS) {
      const single = californian({ wages: "60000" });
      const joint = californian({ wages: "60000", joint: true, children: 1, spouseAnswers: { ...CALIFORNIAN, hasWages: false } });
      const texan = californian({ wages: "60000", hoh: true, state: "TX", box15: "TX" });
      const floridian = californian({ wages: "60000", hoh: true, state: "FL", box15: "FL" });
      expect([single, joint, texan, floridian].map((input) => line(yearRules, input, "US.hoh")), String(year)).toEqual(["0", "0", "1", "1"]);
      for (const [what, input, personId] of [
        ["single", single, "p1"],
        ["joint", joint, "p1"],
        ["joint, the spouse's return", joint, "p2"],
        ["Texas", texan, "p1"],
        ["Florida", floridian, "p1"],
      ] as const) {
        expect(toAdd(yearRules, input, personId).map((each) => each.form), `${year} ${what}`).not.toContain(FTB3532);
        expect(new Evaluation(yearRules, { ...input, year }).line(personId, "F3532.2").value?.toString(), `${year} ${what}`).toBe("0");
      }
    }
  });

  // 2025's ca-hoh-care keeps its inputs (no new 2025 golden work), so Leo's gross income is asked there and line 4 waits
  // for it; 2026's answers it (SUG-9177 §6).
  const LEO = (year: number) => [
    "Line 1: check a (not legally married or an RDP during {year})",
    "Line 2: check a (son, daughter, stepson or stepdaughter)",
    "Line 3: Leo Vale's first and last name, their SSN (or their ITIN, if they can't get an SSN) and their date of birth (mm/dd/yyyy); " +
      "for someone born and died in {year} with neither number, write \"Died\" and attach copies of their birth and death certificates",
    "Skip lines 3a and 3b: Leo Vale was under 19 in {year}",
    ...(year === 2026 ? ["Line 4: $0.00, Leo Vale's gross income in {year} (the income taxable on a federal return; for someone married or an RDP, with their community interest in their spouse's or partner's income)"] : []),
    "Line 5: 365 days",
  ];
  const leoWhy = (year: number) => why(year, ...LEO(year)).replace("with Kid 1 as", "with Leo Vale as");

  it("has one entry, shared by both years, and names it once on each year's golden case ca-hoh-care", () => {
    expect(rules.formsToAdd.filter((each) => each.form === FTB3532).map((each) => each.id)).toEqual(["F3532"]);
    expect(rules2026.formsToAdd.filter((each) => each.form === FTB3532).map((each) => each.id)).toEqual(["F3532"]);
    for (const [year, yearRules] of YEARS) {
      const input = goldenCase(`us-${year}/ca-hoh-care`).input as EngineInput;
      expect(named(yearRules, input), String(year)).toEqual([{ form: FTB3532, why: leoWhy(year) }]);
    }
  });

  // Decision 3: the youngest who passes California's test. Lucia, born July 20 and with Teo from September 1, passes the
  // federal test but not California's for a baby born in the second half of the year, so Rafael is named.
  it("names the youngest who passes California's test, not the youngest dependant", () => {
    const input = goldenCase("us-2026/ca-hoh-youngest-fails-ftb3532").input as EngineInput;
    const evaluation = new Evaluation(rules2026, input);
    expect(input.family.dependants.map((each) => [each.name, evaluation.line(each.id, "DEP.hohQualifying").value?.toString(), evaluation.line(each.id, "DEP.f3532Printed").value?.toString()])).toEqual([
      ["Rafael Navarro", "1", "1"],
      ["Lucia Navarro", "1", "0"],
    ]);
    expect(named(rules2026, input).map((each) => each.why.slice(each.why.indexOf("fill it in with"), each.why.indexOf(" as the person")))).toEqual(["fill it in with Rafael Navarro"]);
  });

  it("lists it under the worksheet's forms to fill in yourself, with what to write on each line, in both years", () => {
    for (const [year, yearRules] of YEARS) {
      const input = goldenCase(`us-${year}/ca-hoh-care`).input as EngineInput;
      const evaluation = new Evaluation(yearRules, input);
      const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
      const worksheet = printedReturn(yearRules, evaluation, {
        year: { year, country: "us" },
        joint: false,
        personId: "p1",
        name: input.people[0]!.name,
        facts: personalFacts(evaluation.input, "p1", { joint: false }),
        language: "en",
        slips,
        people: [{ personId: "p1", name: input.people[0]!.name, answers: input.answers.p1 ?? {} }],
        hints: [],
        now: Date.UTC(year + 1, 1, 1),
      }).worksheet([]);
      const rows = worksheet.sections.find((section) => section.heading === "Forms to fill in yourself")?.rows ?? [];
      expect(rows.filter((row) => row.text === FTB3532), String(year)).toEqual([{ text: FTB3532, notes: [leoWhy(year)] }]);
    }
  });
});

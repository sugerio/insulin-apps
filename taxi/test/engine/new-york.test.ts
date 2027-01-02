import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { combinedOutcome, decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The 2025 New York return (rules/us/2025/new-york.yaml) against the Department of Taxation and Finance's own numbers:
// every row of the 2025 New York State and New York City Tax Tables, every cell of the household credit tables and of
// the child and dependent care credit limitation tables, the tax computation worksheets, the credits, and what the New
// York return says it doesn't handle instead of giving a wrong amount.

const rules = rulesFor("us", 2025)!;
const read = <T>(name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, name), "utf8")) as T;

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
  canBeClaimed: false,
  isBlind: false,
  estimatedPayments: "0", extensionPayment: "0",
  qualifyingChildOfOther: "no",
  priorDisallowedEic: false, priorDisallowedCtc: false, priorDisallowedAotc: false,
};
/** What an itemizer answers for Form IT-196's lines 6, 8 and 41 (SUG-9144): no credits, foreign tax or premiums. */
const IT196_ANSWERS = { nyPropertyTaxCredits: "0", foreignRealEstateTax: "0", itemLongTermCare: "0" };
/** What a New York resident answers that the federal return doesn't ask. */
const NEW_YORKER = {
  livedInNewYorkAllYear: true,
  nySalesTax: "0",
  nyEstimatedPayments: "0",
  nyPublicRetirement: "0",
  nyOtherAdditions: false,
  nyOtherSubtractions: false,
  nyGovernmentPension: "0",
  ny529: "0",
  // No living quarters in New York City or Yonkers for someone whose home is elsewhere (SUG-9143).
  nycLivingQuarters: false,
  yonkersLivingQuarters: false,
  // No tuition for their own courses at a school New York counts, asked when their federal education amount is 0 (SUG-12031).
  nyTuitionPaid: false,
};

type Kid = { birthDate: string; answers?: Record<string, string | boolean> };

/** A New York resident with one W-2 from a New York employer (box 15 NY). */
function newYorker(options: {
  wages: string;
  locality?: "elsewhere" | "nyc" | "yonkers" | "partYear";
  joint?: boolean;
  married?: boolean;
  hoh?: boolean;
  kids?: Kid[];
  /** Filing separately: the spouse's dependants are on their own return (their wages are 0). */
  spouseKids?: Kid[];
  spouseWages?: string;
  birthDate?: string;
  state?: string;
  spouseState?: string;
  answers?: Record<string, string | boolean>;
  spouseAnswers?: Record<string, string | boolean>;
  box15?: string;
  box17?: string;
  box19?: string;
  box20?: string;
  slips?: EngineInput["slips"];
}): EngineInput {
  const married = options.married || options.joint;
  const kids = options.kids ?? (options.hoh ? [{ birthDate: "2015-01-01" }] : []);
  const kid = (each: Kid, index: number, claimedBy?: string) => ({
    id: `${claimedBy ?? "d"}${index}`,
    name: `Kid ${index + 1}`,
    birthDate: each.birthDate,
    ...(claimedBy ? { claimedBy } : {}),
    answers: {
      relationship: "child",
      monthsWithYou: "12",
      hasSSN: true,
      paidOwnSupport: false,
      filedJointReturn: false,
      citizenOrResident: true,
      fullTimeStudent: false,
      disabled: false,
      releasedToOther: false,
      // No New York tuition for them, asked when their federal education amount is 0 (SUG-12031).
      nyStudentTuitionPaid: false,
      // A U.S. citizen, for the Empire State child credit (Form IT-213), which asks it of a child with an SSN (SUG-9189).
      nyCitizenOrNational: true,
      ...each.answers,
    },
  });
  return {
    country: "us",
    year: 2025,
    people: [
      { id: "p1", name: "Alex", role: "self", birthDate: options.birthDate ?? "1990-05-05", province: options.state ?? "NY", residentAllYear: true },
      ...(married ? [{ id: "p2", name: "Sam", role: "spouse" as const, birthDate: "1991-06-06", province: options.spouseState ?? options.state ?? "NY", residentAllYear: true }] : []),
    ],
    family: {
      maritalStatus: married ? "married" : "single",
      ...(married ? { filingStatus: options.joint ? "joint" : "separate" } : {}),
      dependants: [...kids.map((each, index) => kid(each, index)), ...(options.spouseKids ?? []).map((each, index) => kid(each, index, "p2"))],
    },
    answers: {
      p1: {
        ...NO,
        ...NEW_YORKER,
        nyLocality: options.locality ?? "elsewhere",
        spouseItemizes: false,
        paidHalfOfHome: true,
        paidForCare: false,
        livedApartLastSixMonths: false,
        ...options.answers,
      },
      ...(married
        ? {
            p2: {
              ...NO,
              ...NEW_YORKER,
              nyLocality: options.locality ?? "elsewhere",
              hasWages: options.spouseWages !== undefined,
              hasInterest: false,
              spouseItemizes: false,
              paidHalfOfHome: true,
              paidForCare: false,
              livedApartLastSixMonths: false,
              ...options.spouseAnswers,
            },
          }
        : {}),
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
          15: options.box15 ?? "NY",
          16: options.wages,
          17: options.box17 ?? "0",
          ...(options.box19 ? { 19: options.box19 } : {}),
          ...(options.box20 ? { 20: options.box20 } : {}),
        },
      },
      ...(options.spouseWages !== undefined
        ? [{ id: "w2", person: "p2", type: "W2", issuer: "Beta", boxes: { 1: options.spouseWages, 2: "0", 5: options.spouseWages, 6: "0", 15: "NY", 16: options.spouseWages, 17: "0" } }]
        : []),
      ...(options.slips ?? []),
    ],
  };
}

const value = (input: EngineInput, id: string, person = "p1") => new Evaluation(rules, input).line(person, id).value?.toString() ?? null;
const values = (input: EngineInput, ids: string[]) => {
  const evaluation = new Evaluation(rules, input);
  return Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]));
};

// The tax rate schedules and worksheets as the Instructions print them (pages 33 to 40), to check the rules against.
type Schedule = [over: number, base: number, rate: number][];
const NYS_SCHEDULES: Record<"single" | "joint" | "head", Schedule> = {
  joint: [[0, 0, 0.04], [17150, 686, 0.045], [23600, 976, 0.0525], [27900, 1202, 0.055], [161550, 8553, 0.06], [323200, 18252, 0.0685], [2155350, 143754, 0.0965], [5000000, 418263, 0.103], [25000000, 2478263, 0.109]],
  single: [[0, 0, 0.04], [8500, 340, 0.045], [11700, 484, 0.0525], [13900, 600, 0.055], [80650, 4271, 0.06], [215400, 12356, 0.0685], [1077550, 71413, 0.0965], [5000000, 449929, 0.103], [25000000, 2509929, 0.109]],
  head: [[0, 0, 0.04], [12800, 512, 0.045], [17650, 730, 0.0525], [20900, 901, 0.055], [107650, 5672, 0.06], [269300, 15371, 0.0685], [1616450, 107651, 0.0965], [5000000, 434163, 0.103], [25000000, 2494163, 0.109]],
};
const scheduled = (schedule: Schedule, amount: number) => {
  const [over, base, rate] = [...schedule].reverse().find(([from]) => amount > from) ?? schedule[0]!;
  return base + rate * (amount - over);
};
// Each worksheet: [the most taxable income it is for, the excess is over, recapture base, incremental benefit]; the
// first is the flat-rate worksheet.
const WORKSHEETS: Record<"single" | "joint" | "head", { flat: number; rows: [number, number, number, number][] }> = {
  joint: { flat: 0.055, rows: [[161550, 107650, 0, 0], [323200, 161550, 333, 807], [2155350, 323200, 1140, 2747], [5000000, 2155350, 3887, 60350], [Infinity, 5000000, 64237, 32500]] },
  single: { flat: 0.06, rows: [[215400, 107650, 0, 0], [1077550, 215400, 568, 1831], [5000000, 1077550, 2399, 30172], [Infinity, 5000000, 32571, 32500]] },
  head: { flat: 0.06, rows: [[269300, 107650, 0, 0], [1616450, 269300, 787, 2289], [5000000, 1616450, 3076, 45261], [Infinity, 5000000, 48337, 32500]] },
};
const round4 = (amount: number) => Math.round(amount * 10000) / 10000;
const worksheetTax = (status: "single" | "joint" | "head", agi: number, taxable: number) => {
  if (agi > 25_000_000) return Math.round(taxable * 0.109);
  const tax = scheduled(NYS_SCHEDULES[status], taxable);
  const { flat, rows } = WORKSHEETS[status];
  const [, over, base, benefit] = rows.find(([upTo]) => taxable <= upTo)!;
  const share = round4(Math.min(agi - over, 50000) / 50000);
  return Math.round(over === 107650 ? tax + (taxable * flat - tax) * share : tax + base + benefit * share);
};

const STANDARD = { single: 8000, joint: 16050, head: 11200 } as const;
const status = (name: "single" | "joint" | "head") => (name === "joint" ? { joint: true } : name === "head" ? { hoh: true } : {});
/** Wages that give this taxable income: the standard deduction, and the head of household's dependent exemption. */
const wagesFor = (name: "single" | "joint" | "head", taxable: number) => String(taxable + STANDARD[name] + (name === "head" ? 1000 : 0));

describe("the 2025 New York return", () => {
  it("gives the New York State Tax Table's tax for every row, at both ends, for each filing status column", () => {
    const table = read<{ nys: number[][] }>("us-2025-ny-tax-table.json");
    const wrong: string[] = [];
    for (const [from, to, single, joint, head] of table.nys as [number, number, number, number, number][]) {
      for (const taxable of [from, to - 1]) {
        for (const [name, expected] of [["single", single], ["joint", joint], ["head", head]] as const) {
          const evaluation = new Evaluation(rules, newYorker({ wages: wagesFor(name, taxable), ...status(name) }));
          const got = evaluation.line("p1", "IT201.38").value?.toString();
          if (got !== String(taxable)) wrong.push(`${taxable} ${name}: taxable income ${got}`);
          const tax = evaluation.line("p1", "IT201.39").value?.toString();
          if (tax !== String(expected)) wrong.push(`${taxable} ${name}: ${tax}, the table says ${expected}`);
        }
      }
    }
    expect(table.nys).toHaveLength(1302);
    expect(wrong.slice(0, 10)).toEqual([]);
  }, 300_000);

  it("gives the New York City Tax Table's tax for every row, at both ends, for each filing status column", () => {
    const table = read<{ nyc: number[][] }>("us-2025-ny-tax-table.json");
    const wrong: string[] = [];
    for (const [from, to, single, joint, head] of table.nyc as [number, number, number, number, number][]) {
      for (const taxable of [from, to - 1]) {
        for (const [name, expected] of [["single", single], ["joint", joint], ["head", head]] as const) {
          const tax = value(newYorker({ wages: wagesFor(name, taxable), locality: "nyc", ...status(name) }), "IT201.47a");
          if (tax !== String(expected)) wrong.push(`${taxable} ${name}: ${tax}, the table says ${expected}`);
        }
      }
    }
    expect(table.nyc).toHaveLength(1302);
    expect(wrong.slice(0, 10)).toEqual([]);
  }, 300_000);

  it("uses the tax rate schedules from $65,000 of taxable income, and the tax computation worksheets over $107,650 of New York AGI", () => {
    const tax = (name: "single" | "joint" | "head", taxable: number) => value(newYorker({ wages: wagesFor(name, taxable), ...status(name) }), "IT201.39");
    // New York AGI of $107,650 or less: the schedule, with its printed bases.
    expect(tax("single", 70000)).toBe(String(Math.round(scheduled(NYS_SCHEDULES.single, 70000))));
    expect(tax("joint", 80000)).toBe(String(Math.round(scheduled(NYS_SCHEDULES.joint, 80000))));
    // Over $107,650: each worksheet, from the flat rate phasing in to the recapture of the higher brackets.
    for (const [name, taxable] of [
      ["single", 110000],
      ["single", 160000],
      ["single", 250000],
      ["single", 1200000],
      ["joint", 100000],
      ["joint", 150000],
      ["joint", 200000],
      ["joint", 350000],
      ["joint", 2300000],
      ["head", 120000],
      ["head", 300000],
      ["head", 6000000],
    ] as const) {
      const agi = taxable + STANDARD[name] + (name === "head" ? 1000 : 0);
      expect(`${name} ${taxable}: ${tax(name, taxable)}`).toBe(`${name} ${taxable}: ${worksheetTax(name, agi, taxable)}`);
    }
    // Over $25,000,000 of New York AGI: 10.9% of all of it.
    expect(tax("single", 26000000)).toBe(String(Math.round(26000000 * 0.109)));
  });

  it("gives the New York City tax rate schedule from $65,000 of New York City taxable income", () => {
    const tax = (name: "single" | "joint" | "head", taxable: number) =>
      value(newYorker({ wages: wagesFor(name, taxable), locality: "nyc", ...status(name) }), "IT201.47a");
    expect(tax("single", 65000)).toBe(String(Math.round(1813 + 0.03876 * (65000 - 50000))));
    expect(tax("joint", 150000)).toBe(String(Math.round(3264 + 0.03876 * (150000 - 90000))));
    expect(tax("head", 70000)).toBe(String(Math.round(2176 + 0.03876 * (70000 - 60000))));
  });

  it("gives every cell of the household credit tables (1 to 6)", () => {
    // The tables as printed: rows by federal AGI, columns by people (1 to 7, then the "over 7" amount for each more).
    const nysTable2: [number, number[]][] = [
      [5000, [90, 105, 120, 135, 150, 165, 180, 15]],
      [6000, [75, 90, 105, 120, 135, 150, 165, 15]],
      [7000, [65, 80, 95, 110, 125, 140, 155, 15]],
      [20000, [60, 75, 90, 105, 120, 135, 150, 15]],
      [22000, [60, 70, 80, 90, 100, 110, 120, 10]],
      [25000, [50, 60, 70, 80, 90, 100, 110, 10]],
      [28000, [40, 45, 50, 55, 60, 65, 70, 5]],
      [32000, [20, 25, 30, 35, 40, 45, 50, 5]],
    ];
    const nysTable3: [number, number[]][] = [
      [5000, [45, 53, 60, 68, 75, 83, 90, 8]],
      [6000, [38, 45, 53, 60, 68, 75, 83, 8]],
      [7000, [33, 40, 48, 55, 63, 70, 78, 8]],
      [20000, [30, 38, 45, 53, 60, 68, 75, 8]],
      [22000, [30, 35, 40, 45, 50, 55, 60, 5]],
      [25000, [25, 30, 35, 40, 45, 50, 55, 5]],
      [28000, [20, 23, 25, 28, 30, 33, 35, 3]],
      [32000, [10, 13, 15, 18, 20, 23, 25, 3]],
    ];
    const nycTable5: [number, number[]][] = [
      [15000, [30, 60, 90, 120, 150, 180, 210, 30]],
      [17500, [25, 50, 75, 100, 125, 150, 175, 25]],
      [20000, [15, 30, 45, 60, 75, 90, 105, 15]],
      [22500, [10, 20, 30, 40, 50, 60, 70, 10]],
    ];
    const nycTable6: [number, number[]][] = [
      [15000, [15, 30, 45, 60, 75, 90, 105, 15]],
      [17500, [13, 25, 38, 50, 63, 75, 88, 13]],
      [20000, [8, 15, 23, 30, 38, 45, 53, 8]],
      [22500, [5, 10, 15, 20, 25, 30, 35, 5]],
    ];
    const cell = (columns: number[], people: number) => (people <= 7 ? columns[people - 1]! : columns[6]! + columns[7]! * (people - 7));
    const kids = (count: number) => Array.from({ length: count }, () => ({ birthDate: "2015-01-01" }));
    const wrong: string[] = [];
    // Table 2 and 5, filing jointly: 2 to 9 people.
    for (const [agi, columns] of nysTable2) {
      for (let people = 2; people <= 9; people++) {
        const got = value(newYorker({ wages: String(agi), joint: true, kids: kids(people - 2) }), "IT201.40");
        if (got !== String(cell(columns, people))) wrong.push(`table 2, ${agi}, ${people}: ${got}`);
      }
    }
    for (const [agi, columns] of nycTable5) {
      for (let people = 2; people <= 9; people++) {
        const got = value(newYorker({ wages: String(agi), joint: true, locality: "nyc", kids: kids(people - 2) }), "IT201.48");
        if (got !== String(cell(columns, people))) wrong.push(`table 5, ${agi}, ${people}: ${got}`);
      }
    }
    // Table 3 and 6, filing separately: both spouses' federal AGI (the spouse's is 0) and both returns' dependents.
    for (const [agi, columns] of nysTable3) {
      for (let people = 2; people <= 9; people++) {
        const got = value(newYorker({ wages: String(agi), married: true, kids: kids(people - 2) }), "IT201.40");
        if (got !== String(cell(columns, people))) wrong.push(`table 3, ${agi}, ${people}: ${got}`);
      }
    }
    for (const [agi, columns] of nycTable6) {
      for (let people = 2; people <= 9; people++) {
        const got = value(newYorker({ wages: String(agi), married: true, locality: "nyc", kids: kids(people - 2) }), "IT201.48");
        if (got !== String(cell(columns, people))) wrong.push(`table 6, ${agi}, ${people}: ${got}`);
      }
    }
    // Tables 1 and 4, Single.
    for (const [agi, credit] of [[5000, 75], [6000, 60], [7000, 50], [20000, 45], [25000, 40], [28000, 20], [28001, 0]]) {
      const got = value(newYorker({ wages: String(agi) }), "IT201.40");
      if (got !== String(credit)) wrong.push(`table 1, ${agi}: ${got}`);
    }
    for (const [agi, credit] of [[10000, 15], [12500, 10], [12501, 0]]) {
      const got = value(newYorker({ wages: String(agi), locality: "nyc" }), "IT201.48");
      if (got !== String(credit)) wrong.push(`table 4, ${agi}: ${got}`);
    }
    expect(wrong).toEqual([]);
    // No household credit for someone another taxpayer can claim.
    expect(value(newYorker({ wages: "6000", answers: { canBeClaimed: true } }), "IT201.40")).toBe("0");
  }, 120_000);

  it("asks for the spouse's federal AGI and dependents filing separately when the spouse's return isn't prepared here", () => {
    /** Married filing separately with only you in the year. */
    const alone = (wages: string, answers: Record<string, string | boolean> = {}) => {
      const input = newYorker({ wages, married: true, answers });
      return { ...input, people: input.people.filter((person) => person.id === "p1"), answers: { p1: input.answers.p1! } };
    };
    // Both spouses' AGI total and people decide, as when the spouse is in the year: $20,000 + $5,000 is $25,000.
    const together = value(newYorker({ wages: "25000", married: true }), "IT201.40");
    expect(together).not.toBe("0");
    expect(value(alone("20000", { spouseNyFederalAgi: "5000", spouseNyDependents: "0" }), "IT201.40")).toBe(together);
    expect(value(alone("20000", { spouseNyFederalAgi: "5000", spouseNyDependents: "0", nyLocality: "nyc" }), "IT201.48")).toBe(
      value(newYorker({ wages: "25000", married: true, locality: "nyc" }), "IT201.48"),
    );
    // Over the tables' last row on your own AGI, the spouse's is asked all the same: a loss on their return can bring the
    // total into a table, which "could be 0 or a negative amount" (Instructions, line 40, Note 2; SUG-9143, figures
    // SUG-9138 §C5). A spouse with an AGI of 0 or more leaves no credit.
    const high = new Evaluation(rules, alone("60000"));
    expect(high.result().people[0]!.questions).toContain("spouseNyFederalAgi");
    expect(value(alone("60000", { spouseNyFederalAgi: "0", spouseNyDependents: "0" }), "IT201.40")).toBe("0");
    expect(value(alone("60000", { spouseNyFederalAgi: "-35000", spouseNyDependents: "0" }), "IT201.40")).toBe(together);
  });

  it("gives every row of the child and dependent care credit limitation tables", () => {
    const table = read<{ nys: [number, number | null, string][]; nyc: [number, number | null, string][] }>("us-2025-ny-care-table.json");
    const wrong: string[] = [];
    for (const [, to, decimal] of table.nys) {
      const agi = to ?? 200000;
      const got = value(newYorker({ wages: String(agi) }), "IT216.13");
      if (Number(got) !== Number(decimal)) wrong.push(`New York State, ${agi}: ${got}, the table says ${decimal}`);
    }
    for (const [, to, decimal] of table.nyc) {
      const agi = to ?? 40000;
      const got = value(newYorker({ wages: String(agi), locality: "nyc" }), "NYS.nycCareDecimal");
      if (Number(got) !== Number(decimal)) wrong.push(`New York City, ${agi}: ${got}, the table says ${decimal}`);
    }
    expect([table.nys.length, table.nyc.length]).toEqual([154, 27]);
    expect(wrong).toEqual([]);
  }, 60_000);

  it("works out the Empire State child credit, the earned income credits and the New York City credits", () => {
    // Married filing jointly, children of 2 and 10, federal AGI $120,000: $1,000 + $330, less 1.65% of $10,000.
    expect(value(newYorker({ wages: "120000", joint: true, kids: [{ birthDate: "2023-03-03" }, { birthDate: "2015-01-01" }] }), "IT201.63")).toBe("1165");
    // Head of household in New York City with a child of 3 and $15,000 of wages.
    const low = values(newYorker({ wages: "15000", hoh: true, locality: "nyc", kids: [{ birthDate: "2022-03-03" }] }), [
      "F1040.27a",
      "IT201.33",
      "IT201.39",
      "IT201.40",
      "IT215.12",
      "IT201.65",
      "IT201.70",
      "IT201.63",
      "IT201.54",
      "IT201.70a",
    ]);
    const federalEic = Number(low["F1040.27a"]);
    expect(federalEic).toBeGreaterThan(0);
    expect(low["IT215.12"]).toBe(String(Math.round(federalEic * 0.3)));
    expect(low["IT201.65"]).toBe(String(Number(low["IT215.12"]) - Math.min(Number(low["IT201.39"]), Number(low["IT201.40"]))));
    // New York AGI of $15,000: the New York City rate is .25 less .00002 for each dollar over $14,999.
    expect(low["IT201.70"]).toBe(String(Math.round(federalEic * (0.25 - round4((15000 - 14999) * 0.00002)))));
    expect(low["IT201.63"]).toBe("1000");
    // Federal AGI under the IT-270 threshold for one dependent ($31,503): the New York City tax left after the
    // refundable care credit and the New York City EIC, all of it.
    expect(low["IT201.70a"]).toBe(String(Math.max(0, Number(low["IT201.54"]) - Number(low["IT201.70"]))));
  });

  it("works out the Yonkers surcharge, the MCTMT and the New York City school tax credits", () => {
    const yonkers = values(newYorker({ wages: "80000", locality: "yonkers" }), ["IT201.46", "IT201.55"]);
    expect(yonkers["IT201.55"]).toBe(String(Math.round(Number(yonkers["IT201.46"]) * 0.1675)));
    const expenses = ["Advertising", "Car", "ContractLabor", "Insurance", "Professional", "Office", "Rent", "Supplies", "Travel", "Meals", "Utilities", "OtherExpenses"];
    const selfEmployed = (zone: string) =>
      newYorker({
        wages: "1",
        locality: "nyc",
        answers: {
          hasSelfEmployment: true,
          businessIncome: "120000",
          businessExtras: "none",
          ...Object.fromEntries(expenses.map((name) => [`business${name}`, "0"])),
          nyBusinessZone: zone,
        },
      });
    const zone1 = values(selfEmployed("zone1"), ["SE.6", "IT201.54a", "IT201.54c", "IT201.54e"]);
    expect(zone1["IT201.54a"]).toBe(String(Math.round(Number(zone1["SE.6"]))));
    expect(zone1["IT201.54c"]).toBe(String(Math.round(Number(zone1["IT201.54a"]) * 0.006)));
    const zone2 = values(selfEmployed("zone2"), ["IT201.54b", "IT201.54d"]);
    expect(zone2["IT201.54d"]).toBe(String(Math.round(Number(zone2["IT201.54b"]) * 0.0034)));
    expect(values(selfEmployed("outside"), ["IT201.54e"])["IT201.54e"]).toBe("0");
    // School tax credits: $125 filing jointly, and 0.171% then 0.228% of New York City taxable income.
    const school = values(newYorker({ wages: "60000", joint: true, locality: "nyc" }), ["IT201.47", "IT201.69", "IT201.69a"]);
    expect(school["IT201.69"]).toBe("125");
    expect(school["IT201.69a"]).toBe(String(Math.round(37 + 0.00228 * (Number(school["IT201.47"]) - 21600))));
  });

  it("adds and subtracts New York's modifications", () => {
    // A retiree over 59½ with $30,000 of IRA distributions, $5,000 of it a federal pension: line 26, and $20,000 more
    // excluded on line 29; social security subtracted (line 27).
    const retiree = values(
      newYorker({
        wages: "10000",
        birthDate: "1955-02-02",
        answers: { hasIraDistribution: true, hasSocialSecurity: true, nyGovernmentPension: "5000", nyPensionQualifying: "25000", iraBasis: false, indirectRollover: false },
        slips: [
          { id: "r", person: "p1", type: "RIRA", issuer: "IRA Co", boxes: { 1: "30000", "2A": "30000", 4: "0", 7: "7" } },
          { id: "s", person: "p1", type: "SSA", issuer: "Social Security Administration", boxes: { 3: "24000", 5: "24000" } },
        ],
      }),
      ["IT201.9", "IT201.15", "IT201.26", "IT201.27", "IT201.29", "IT201.32", "IT201.33", "IT201.19"],
    );
    expect(retiree["IT201.26"]).toBe("5000");
    expect(retiree["IT201.29"]).toBe("20000");
    expect(retiree["IT201.27"]).toBe(retiree["IT201.15"]);
    expect(retiree["IT201.33"]).toBe(String(Number(retiree["IT201.19"]) - Number(retiree["IT201.32"])));
    // A direct rollover with code G to a Roth IRA (box 2a $20,000) is on line 10 but not line 29: only the $8,000 pension
    // and the $4,000 IRA distribution are excluded (incident SUG-8916 D3; Taxi Lead's decision, SUG-8919). It is from a
    // private 401(k), so none of it is a government plan's for line 26 (nyGovernmentRothRollover 0; code-g-answers.test.ts).
    const rollover = (pension: string, nyGovernmentPension = "0") =>
      values(
        newYorker({
          wages: "70000",
          birthDate: "1962-03-03",
          answers: {
            ...{ hasPension: true, hasIraDistribution: true, iraBasis: false, indirectRollover: false, earlyException: false, nyGovernmentPension, nyGovernmentRothRollover: "0" },
            // All of the pension and the IRA distribution qualifies (SUG-9141).
            nyPensionQualifying: String(Number(pension) + 4000 - Number(nyGovernmentPension)),
          },
          slips: [
            { id: "r", person: "p1", type: "R", issuer: "Old Employer 401k", boxes: { 1: "20000", "2A": "20000", 7: "G" } },
            { id: "p", person: "p1", type: "R", issuer: "Pension Co", boxes: { 1: pension, "2A": pension, 7: "7" } },
            { id: "i", person: "p1", type: "RIRA", issuer: "IRA Co", boxes: { 1: "4000", "2A": "4000", 7: "7" } },
          ],
        }),
        ["IT201.9", "IT201.10", "IT201.26", "IT201.29"],
      );
    expect(rollover("8000")).toEqual({ "IT201.9": "4000", "IT201.10": "28000", "IT201.26": "0", "IT201.29": "12000" });
    // With a $22,000 pension, the other $26,000 reaches the $20,000 limit by itself.
    expect(rollover("22000")).toEqual({ "IT201.9": "4000", "IT201.10": "42000", "IT201.26": "0", "IT201.29": "20000" });
    // The $8,000 pension from a New York government on line 26 leaves the IRA's $4,000 for line 29.
    expect(rollover("8000", "8000")).toEqual({ "IT201.9": "4000", "IT201.10": "28000", "IT201.26": "8000", "IT201.29": "4000" });
    // Interest on U.S. obligations subtracted; tax-exempt interest from other states' bonds added.
    const interest = values(
      newYorker({
        wages: "50000",
        answers: { hasInterest: true, nyBondInterest: "300" },
        slips: [{ id: "i", person: "p1", type: "INT", issuer: "Bank", boxes: { 1: "1000", 3: "400", 8: "500" } }],
      }),
      ["IT201.20", "IT201.28"],
    );
    expect(interest).toEqual({ "IT201.20": "200", "IT201.28": "400" });
  });

  it("works out Form IT-196 and takes the larger of it and the standard deduction", () => {
    const itemizer = values(
      newYorker({
        wages: "150000",
        answers: {
          hasItemized: true,
          itemMedical: "20000",
          itemStateTax: "9000",
          itemRealEstateTax: "45000",
          itemPersonalPropertyTax: "0",
          itemMortgageOther: "0",
          itemCashGifts: "2000",
          itemNoncashGifts: "0",
          ...IT196_ANSWERS,
        },
      }),
      ["IT196.4", "IT196.9", "IT196.41", "IT196.45", "IT196.46", "IT196.49", "IT201.34", "NYS.itemizes", "IT201.33"],
    );
    // Medical over 10% of federal AGI; no $40,000 limit on taxes; the income taxes taken back out.
    expect(itemizer["IT196.4"]).toBe("5000");
    expect(itemizer["IT196.9"]).toBe("54000");
    expect(itemizer["IT196.41"]).toBe("9000");
    expect(itemizer["IT196.45"]).toBe(String(5000 + 54000 - 9000 + 2000));
    // New York AGI of $150,000, single: 25% of line 45 phased in over $50,000 above $100,000.
    expect(itemizer["IT196.46"]).toBe(String(Math.round(round4(50000 / 50000) * Math.round(52000 * 0.25))));
    expect(itemizer["NYS.itemizes"]).toBe("1");
  });

  it("has a couple filing separately both itemize on IT-196 or neither, whichever deducts more together, whatever the federal returns do", () => {
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0", ...IT196_ANSWERS };
    const deductions = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return ["p1", "p2"].map((person) => [evaluation.line(person, "F1040.12e").value?.toString(), evaluation.line(person, "IT201.34").value?.toString()]);
    };
    // Federally $5,000 and $30,000 of itemized deductions beat two $15,750 standard deductions; on IT-196 the income
    // taxes come out, leaving $0 and $10,000, less than two $8,000 ones: both take New York's.
    const incomeTaxes = newYorker({ wages: "100000", box17: "5000", married: true, spouseWages: "60000", answers: items, spouseAnswers: { ...items, itemStateTax: "20000", itemCashGifts: "10000" } });
    expect(deductions(incomeTaxes)).toEqual([["5000", "8000"], ["30000", "8000"]]);
    // $25,000 of property tax is $20,000 under the federal limit, less than two standard deductions, but all of it on
    // IT-196: both itemize in New York.
    const propertyTax = newYorker({ wages: "100000", married: true, spouseWages: "60000", answers: { ...items, itemRealEstateTax: "25000" }, spouseAnswers: items });
    expect(deductions(propertyTax)).toEqual([["15750", "25000"], ["15750", "0"]]);
    // A spouse living in New Jersey: Taxi prepares no New York return for them, so it asks whether they are required to
    // file one (Form IT-203, Tax Law 651(a)(3); SUG-11053). Not required: the larger of your own.
    const apart = newYorker({ wages: "100000", married: true, spouseWages: "60000", spouseState: "NJ", answers: { ...items, itemRealEstateTax: "25000", nySpouseNyReturn: "no" }, spouseAnswers: items });
    const evaluation = new Evaluation(rules, apart);
    expect(evaluation.line("p1", "IT201.34").value?.toString()).toBe("25000");
    expect(evaluation.result().people[0]!.questions).toContain("nySpouseNyReturn");
    expect(evaluation.result().people[1]!.questions).not.toContain("nyLocality");
  });

  it("has the app keep whichever New York deduction costs a couple filing separately less", () => {
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0", ...IT196_ANSWERS };
    const couple = (wages: string, spouseWages: string, propertyTax: string) =>
      newYorker({ wages, married: true, spouseWages, answers: items, spouseAnswers: { ...items, itemRealEstateTax: propertyTax } });
    const nyDeductions = (evaluation: Evaluation) => ["p1", "p2"].map((person) => evaluation.line(person, "IT201.34").value?.toString());
    // Sam's $16,500 of property tax is more than two $8,000 New York standard deductions with Alex's $0, but $8,500 off
    // Sam's income saves less than $8,000 more of Alex's costs, taxed at a higher rate: both take the standard
    // deduction, $12 less in all.
    const input = couple("100000", "60000", "16500");
    expect(nyDeductions(new Evaluation(rules, input))).toEqual(["0", "16500"]);
    const decided = decide(rules, input);
    expect(nyDeductions(decided)).toEqual(["8000", "8000"]);
    expect(combinedOutcome(rules, decided)!.sub(combinedOutcome(rules, new Evaluation(rules, input))!).toString()).toBe("12");
    // With Alex's $150,000 and Sam's $40,000, Sam's $17,000 is worth more: both itemize.
    expect(nyDeductions(decide(rules, couple("150000", "40000", "17000")))).toEqual(["0", "17000"]);
  });

  it("takes back only part of the income taxes on IT-196 when the line 40 limitation applies (Worksheet 2)", () => {
    const limited = values(
      newYorker({
        wages: "400000",
        box17: "24000",
        answers: {
          hasItemized: true,
          itemMedical: "0",
          itemStateTax: "0",
          itemRealEstateTax: "30000",
          itemPersonalPropertyTax: "0",
          itemMortgageOther: "0",
          itemCashGifts: "16000",
          itemNoncashGifts: "0",
          ...IT196_ANSWERS,
        },
      }),
      ["IT196.5", "NYS.peaseReduction", "IT196.40", "IT196.41", "IT196.42"],
    );
    // Line 40 worksheet: lines 9, 15 and 19 come to $70,000 (line 3, with no medical); 3% of $400,000 less $340,700 is
    // $1,779 (line 9). Worksheet 2: 1,779 / 70,000 rounded to four places is .0254, so $610 of the $24,000 stays.
    expect(limited).toEqual({ "IT196.5": "24000", "NYS.peaseReduction": "1779", "IT196.40": "68221", "IT196.41": "23390", "IT196.42": "44831" });
  });

  it("gives the college tuition credit", () => {
    const student = (tuition: string) =>
      newYorker({
        wages: "70000",
        hoh: true,
        kids: [{ birthDate: "2006-01-01", answers: { fullTimeStudent: true, studentExpenses: "12000", studentCredit: "aotc", nyStudentTuition: tuition } }],
        answers: { paidForEducation: true, educationExpenses: "0" },
      });
    expect(value(student("8000"), "IT201.68")).toBe("320");
    expect(value(student("3000"), "IT201.68")).toBe("200");
    expect(value(student("150"), "IT201.68")).toBe("150");
    expect(value(student("14000"), "IT201.68")).toBe("400");
  });

  it("says what it doesn't handle on the New York return, and leaves the federal return complete", () => {
    const check = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return [evaluation.line("p1", "F1040.24").status, evaluation.line("p1", "IT201.62").status, evaluation.result().people[0]!.unhandled.join(" ")];
    };
    const partYear = check(newYorker({ wages: "60000", answers: { livedInNewYorkAllYear: false } }));
    expect(partYear[0]).not.toBe("missing");
    expect(partYear[1]).toBe("missing");
    expect(partYear[2]).toContain("Form IT-203");
    expect(check(newYorker({ wages: "60000", joint: true, spouseState: "NJ" }))[2]).toContain("IT-203");
    expect(check(newYorker({ wages: "60000", locality: "partYear" }))[2]).toContain("IT-360.1");
    expect(check(newYorker({ wages: "60000", joint: true, locality: "nyc", spouseAnswers: { nyLocality: "elsewhere" } }))[2]).toContain("different places");
    expect(check(newYorker({ wages: "60000", box15: "NJ", box17: "900" }))[2]).toContain("IT-112-R");
    expect(check(newYorker({ wages: "60000", box19: "300" }))[2]).toContain("box 20");
    expect(check(newYorker({ wages: "60000", box19: "300", box20: "YONKERS" }))[2]).toContain("Y-203");
    expect(check(newYorker({ wages: "60000", answers: { nyOtherAdditions: true } }))[2]).toContain("IT-225");
    expect(check(newYorker({ wages: "12000", answers: { nyRealPropertyCredit: true } }))[2]).toContain("IT-214");
    // New York City and Yonkers withholding count when the locality is named.
    expect(value(newYorker({ wages: "60000", locality: "nyc", box19: "1200", box20: "NYC" }), "IT201.73")).toBe("1200");
  });

  it("refuses the return of a married head of household not treated as unmarried for the care credit, which New York's rule isn't settled for", () => {
    // Figures, SUG-8992 §3.4 and O9: married to a nonresident alien who lives with them, head of household through their
    // child of 5, with care expenses, box 10 benefits or a carryover. Living apart (21(e)(4)) keeps the New York credit.
    const REFUSED = /Which rule New York applies to you isn't settled, so Taxi doesn't prepare this New York return/;
    const CARE = { householdEmployer: false, priorYearCare: false, careBenefitsCarriedOver: "0", careBenefitsForfeited: "0", careSpouseEarned: "0", legalSeparationApart: false, careBenefitsOverPlanOrInWages: false };
    const marriedHoh = (options: { answers?: Record<string, string | boolean>; expenses?: string; box10?: string; apart?: boolean; wages?: string }) => {
      const input = newYorker({
        wages: options.wages ?? "40000",
        kids: [{ birthDate: "2020-03-03", answers: { careExpenses: options.expenses ?? "0", careAccountPaid: "0" } }],
        answers: { spouseNonresidentAlien: true, livedApartLastSixMonths: options.apart ?? false, ...CARE, ...options.answers },
      });
      if (options.box10) input.slips[0]!.boxes["10"] = options.box10;
      return { ...input, family: { ...input.family, maritalStatus: "married", filingStatus: "separate" } } as EngineInput;
    };
    const check = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return {
        hoh: evaluation.line("p1", "US.marriedHoh").value?.toString(),
        careUnmarried: evaluation.line("p1", "US.careUnmarried").value?.toString(),
        federal: evaluation.line("p1", "F1040.24").status,
        unhandled: evaluation.result().people[0]!.unhandled.join(" "),
        credit: evaluation.line("p1", "IT216.14").value?.toString() ?? null,
      };
    };
    const expenses = check(marriedHoh({ answers: { paidForCare: true }, expenses: "3000" }));
    expect(expenses).toMatchObject({ hoh: "1", careUnmarried: "0" });
    expect(expenses.federal).not.toBe("missing");
    expect(expenses.unhandled).toMatch(REFUSED);
    // Benefits only (line 12), and a carryover only (line 13), with no care expenses of {year}.
    expect(check(marriedHoh({ answers: { paidForCare: false }, box10: "3000" })).unhandled).toMatch(REFUSED);
    expect(check(marriedHoh({ answers: { paidForCare: true, careBenefitsCarriedOver: "1000" } })).unhandled).toMatch(REFUSED);
    // No care: nothing to refuse, and whether they lived apart, which only the care credit would read, isn't asked.
    expect(check(marriedHoh({ answers: { paidForCare: false } })).unhandled).not.toMatch(REFUSED);
    // (Over the earned income credit's limit, whose own test of living apart would ask it.)
    const noCare = marriedHoh({ answers: { paidForCare: false }, wages: "70000" });
    delete noCare.answers.p1!.livedApartLastSixMonths;
    const notAsked = new Evaluation(rules, noCare);
    // The return asks it for the standard deduction alone, which a spouse who itemizes takes away unless they lived apart
    // (US.noStandard, SUG-10891): the care credit doesn't read it.
    expect(notAsked.answersRead("p1", "IT216.14").map((read) => read.question)).not.toContain("livedApartLastSixMonths");
    expect(notAsked.line("p1", "IT201.61").status).not.toBe("missing");
    // Lived apart all of the last 6 months: treated as unmarried (21(e)(4)), so the New York credit is worked out as before.
    const apart = check(marriedHoh({ answers: { paidForCare: true }, expenses: "3000", apart: true }));
    expect(apart).toMatchObject({ hoh: "1", careUnmarried: "1" });
    expect(apart.unhandled).not.toMatch(REFUSED);
    expect(Number(apart.credit)).toBeGreaterThan(0);
  });

  it("refuses New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC, which no New York form takes to line 72, for either spouse", () => {
    const REFUSED = /A Form 1099-INT, 1099-DIV or 1099-NEC shows New York tax withheld on interest, dividends or nonemployee compensation, which this app can't claim on the New York return: check with the payer whether it was paid to New York/;
    const ANOTHER_STATE = /state tax withheld for another state, or doesn't say for which state/;
    const BUSINESS = {
      hasSelfEmployment: true,
      businessIncome: "0",
      businessExtras: "none",
      ...Object.fromEntries(["Advertising", "Car", "ContractLabor", "Insurance", "Professional", "Office", "Rent", "Supplies", "Travel", "Meals", "Utilities", "OtherExpenses"].map((name) => [`business${name}`, "0"])),
    };
    const interest = (person: string, boxes: Record<string, string>) => ({ id: `i-${person}`, person, type: "INT", issuer: "Hudson Savings", boxes: { 1: "800", ...boxes } });
    const check = (input: EngineInput, person = "p1") => {
      const evaluation = new Evaluation(rules, input);
      const index = input.people.findIndex((each) => each.id === person);
      return {
        unhandled: evaluation.result().people[index]!.unhandled.join(" "),
        lines: ["IT201.72", "IT201.73", "IT201.74"].map((id) => evaluation.line(person, id).value?.toString() ?? null),
      };
    };
    // Each form, on its own: the amount is checked with its cents, so 49 cents is refused too. Line 72 takes the W-2 alone.
    for (const [slip, answers] of [
      [interest("p1", { 15: "NY", 17: "40" }), { hasInterest: true }],
      [{ id: "d", person: "p1", type: "DIV", issuer: "Catskill Fund", boxes: { "1A": "900", 14: "NY", 16: "45" } }, { hasDividends: true }],
      [{ id: "n", person: "p1", type: "NEC", issuer: "Mohawk Design", boxes: { 1: "2000", 5: "0.49", 6: "NY" } }, BUSINESS],
    ] as const) {
      const { unhandled, lines } = check(newYorker({ wages: "60000", box17: "2000.50", answers, slips: [slip] }));
      expect(unhandled, slip.type).toMatch(REFUSED);
      expect(unhandled, slip.type).not.toMatch(ANOTHER_STATE);
      expect(lines, slip.type).toEqual(["2001", "0", "0"]);
    }
    // The spouse's alone, filing jointly.
    const spouses = check(newYorker({ wages: "60000", joint: true, spouseAnswers: { hasInterest: true }, slips: [interest("p2", { 15: "NY", 17: "12.50" })] }));
    expect(spouses.unhandled).toMatch(REFUSED);
    expect(spouses.unhandled).not.toMatch(ANOTHER_STATE);
    // With a New Jersey W-2, that one still says so; tax withheld for no state named still does, and isn't this refusal.
    const jersey = check(newYorker({ wages: "60000", box15: "NJ", box17: "900", answers: { hasInterest: true }, slips: [interest("p1", { 15: "NY", 17: "40" })] }));
    expect(jersey.unhandled).toMatch(REFUSED);
    expect(jersey.unhandled).toMatch(ANOTHER_STATE);
    const nowhere = check(newYorker({ wages: "60000", answers: { hasInterest: true }, slips: [interest("p1", { 17: "40" })] }));
    expect(nowhere.unhandled).toMatch(ANOTHER_STATE);
    expect(nowhere.unhandled).not.toMatch(REFUSED);
    // Filing separately: each return's lines 72 to 74 take that person's records only, and only the spouse's is refused.
    const separate = newYorker({
      wages: "60000",
      married: true,
      locality: "nyc",
      box17: "2000.50",
      box19: "700.50",
      box20: "NYC",
      spouseAnswers: { hasWages: true, hasInterest: true },
      slips: [
        { id: "w-p2", person: "p2", type: "W2", issuer: "Beta", boxes: { 1: "30000", 2: "0", 5: "30000", 6: "435", 15: "NY", 16: "30000", 17: "1000.50", 18: "30000", 19: "300.50", 20: "NYC" } },
        interest("p2", { 15: "NY", 17: "20" }),
      ],
    });
    expect(check(separate).lines).toEqual(["2001", "701", "0"]);
    expect(check(separate).unhandled).not.toMatch(REFUSED);
    expect(check(separate, "p2").lines).toEqual(["1001", "301", "0"]);
    expect(check(separate, "p2").unhandled).toMatch(REFUSED);
  });
});

// 2026 extends rules/us/2025/new-york.yaml, so its New York questions are 2025's with the years a year on: each help
// below says what New York's instructions say a line takes and leaves out (incident SUG-9192, Fix A; IT-201-I (2025)
// pp. 8, 9 and 22, IT-225-I p. 7, IT-272-I pp. 1 and 2).
describe("the 2026 New York questions", () => {
  const rules2026 = rulesFor("us", 2026)!;
  const help = (ruleSet: typeof rules, id: string) => ruleSet.questions.get(id)!.help ?? "";
  const yearOn = (text: string) => text.replace(/\b20\d\d\b/g, (year) => String(Number(year) + 1));
  const HELPS = [
    ...["nyPublicRetirement", "nyOtherAdditions", "nyGovernmentPension", "nyPensionQualifying", "nyQualifyingAfter59", "nyInherited", "nyDecedent59"],
    ...["nyInheritedQualifying", "nyDecedentAfter59", "nyBeneficiaryShare", "nyDecedentExclusion", "nyTuition", "nyStudentTuition", "nyEstimatedPayments"],
    ...["nyTuitionPaid", "nyStudentTuitionPaid", "nySpouseTuition"],
  ];

  it("say what a New York government pension leaves out, and that periodic 457 and salary-reduction annuity payments can count on line 29", () => {
    const pension = help(rules2026, "nyGovernmentPension");
    expect(pension).toContain("to you as one of their officers or employees, or as the beneficiary of one: a pension, or a return of your contributions in a year before you retired");
    expect(pension).toContain("as a nonemployee spouse under a qualified domestic relations order (QDRO) or a New York court's domestic relations order");
    // Line 26 also takes a pension of a U.S. territory or possession (or one of its local governments) or of the District of
    // Columbia, which "an employer that isn't one of these" would otherwise leave out (IT-201-I (2025) p. 9).
    expect(pension).toContain(
      "the U.S. government (including the military), a U.S. territory or possession or one of its local governments, or the District of Columbia, to you as one of their officers or employees",
    );
    expect(pension).toContain("In the Optional Retirement Program, only the part from working for the State or City University of New York or the State Education Department");
    // A lump sum from a 457 plan is neither line 26 nor line 29: line 26 leaves out every 457 distribution, and only the
    // periodic ones go to line 29.
    expect(pension).toContain(
      "Leave out the part from working for an employer that isn't one of these (such as a private university), the part from your own contributions to a supplemental annuity plan funded through salary reduction, and distributions from a government deferred compensation plan (IRC 457)",
    );
    expect(pension).toContain("The first two, and periodic 457 distributions, may count toward the pension and annuity income exclusion instead (line 29)");
    // The Tax Department lists the New York City Teachers' Retirement System's 403(b) plan, a salary-reduction plan, among
    // the local government plans of line 26, subtracted at any age and in any form (tax.ny.gov, "Information for retired
    // persons", updated 2026-12-01; the 2026 IT-201-I's line 26 points to it): the leave-out above doesn't reach it.
    expect(pension).toContain(
      "A plan the Tax Department lists as a New York local government plan counts here in full, though, such as the New York City Teachers' Retirement System's IRC 403(b) plan, a New York City variable supplemental fund or a listed union annuity fund (tax.ny.gov, search: seniors)",
    );
    // The qualifying part, as IT-201-I (2026) lists it for line 29, word for word as 2025's (SUG-9141, Figures SUG-9138 §B2).
    for (const id of ["nyPensionQualifying", "nyQualifyingAfter59"]) {
      const qualifying = help(rules2026, id);
      expect(qualifying, id).toContain("periodic payments from a 401(k), a 403(b) your employer bought, a government 457 plan or a cafeteria plan");
      expect(qualifying, id).toContain("a lump sum or other payment that isn't periodic from a 401(k), 403(b), 457 or cafeteria plan");
      expect(qualifying, id).toContain("an annuity you bought with your own money from an insurance company or other financial institution");
      expect(qualifying, id).toContain("employer contributions you designated to a Roth account under the SECURE 2.0 Act");
      expect(qualifying, id).toContain("Leave out the government pension you entered for line 26");
      // Line 29 leaves code G out, and a code 4 1099-R is asked apart (incident SUG-8916 D3; SUG-9141).
      expect(qualifying, id).toContain("a Form 1099-R with code G (a direct rollover to a Roth IRA or a Roth account, or employer contributions made Roth)");
      expect(qualifying, id).toContain("a Form 1099-R with code 4, which you received as a beneficiary: it is asked apart");
      expect(qualifying, id).toContain("up to $20,000");
    }
    expect(help(rules2026, "nyQualifyingAfter59")).toContain("You turned 59½ during 2026");
  });

  it("send New York City's flexible benefits program (IRC 125) to another New York addition, which the return refuses", () => {
    expect(help(rules2026, "nyPublicRetirement")).toContain(
      `An amount in box 14 for the flexible benefits program (IRC 125) of New York City or another New York City public employer isn't one: it is an addition of Form IT-225 (A-101), so leave it out here and answer Yes to "${rules2026.questions.get("nyOtherAdditions")!.ask}"`,
    );
    expect(help(rules2026, "nyOtherAdditions")).toContain("a New York City public employer's flexible benefits program (IRC 125) in box 14 of your W-2");
    // A New York City employee with 414(h) contributions of $3,000 and $1,200 for the flexible benefits program.
    const input = { ...newYorker({ wages: "60000", locality: "nyc", answers: { nyPublicRetirement: "3000", nyOtherAdditions: true } }), year: 2026 };
    const evaluation = new Evaluation(rules2026, input);
    expect(evaluation.line("p1", "IT201.21").value?.toString()).toBe("3000");
    expect(evaluation.line("p1", "IT201.62").status).toBe("missing");
    expect(evaluation.line("p1", "F1040.24").status).not.toBe("missing");
    expect(evaluation.result().people[0]!.unhandled.join(" ")).toContain("Other New York additions (Form IT-225) aren't worked out by this app");
  });

  // IT-272-I (2026): the school (Eligibility; Tax Law 606(t)(3)), the itemized bills (General information), what to
  // subtract and what counts as paid (Line H). Figures SUG-12029 §1.2 and §3 (L4 to L6).
  it("ask for the college tuition credit's tuition less financial aid, an employer's reimbursement and refunds, at any approved school, from the school's bills", () => {
    for (const id of ["nyTuition", "nyStudentTuition", "nySpouseTuition"]) {
      const tuition = help(rules2026, id);
      expect(tuition, id).toContain(
        "at a college or university, or a business, trade, technical or other occupational school, in or outside New York, that New York's Board of Regents approves or a nationally recognized accrediting agency or association the Regents accept accredits, and that offers a course of study leading to a post-secondary degree, certificate or diploma, whether or not it takes part in federal student aid",
      );
      expect(tuition, id).toContain("Count tuition paid in 2026, by cash, check, card or with a loan, even for a term that starts in a later year");
      expect(tuition, id).toContain("Take the amounts from the school's itemized tuition bills, not Form 1098-T");
      expect(tuition, id).toContain(
        "Subtract scholarships, grants and other financial aid, what an employer reimbursed, and refunds of tuition, with any of these you'll get after you file whose amount you know",
      );
      expect(tuition, id).toContain("Student and other loans, and grants that must be repaid, aren't financial aid: tuition paid with them counts");
      expect(tuition, id).toContain("or for a school that doesn't meet this test");
    }
  });

  // Who counts as having paid (incident SUG-12028 F2): a relative's payment is treated as paid by the student, and by
  // whoever claims the student instead; a 529 account's the same; a dependant's own by whoever claims them (IT-272-I
  // (2026), Line H; Tax Law 606(t)(2)(D)). Filing separately, only what you paid (Spouses filing separately).
  it("count the tuition someone else paid for the student, a 529 account's included, on the return that New York treats it as paid by", () => {
    expect(rules2026.questions.get("nyTuition")!.ask).toBe(
      "Undergraduate tuition paid in 2026 for your own courses, by you, by your spouse on a joint return, by someone else for you (such as a relative), or from a 529 account",
    );
    expect(help(rules2026, "nyTuition")).toContain(
      "Count what you paid; on a joint return, what either of you paid; and what someone else paid for your courses, such as a parent or grandparent, or a 529 account. New York treats it as paid by you, unless someone claims you as a dependent on their New York return, who takes it instead. Filing separately, leave out what your spouse paid for your courses: it goes on their return.",
    );
    expect(rules2026.questions.get("nyStudentTuition")!.ask).toBe("Undergraduate tuition paid in 2026 for their courses, by you, by them, by anyone else for them, or from a 529 account");
    expect(help(rules2026, "nyStudentTuition")).toContain(
      "You claim them, so New York treats all of it as paid by you: what you paid, what they paid (even from their own earnings, gifts, inheritances or savings), what anyone else paid for them, such as a grandparent or their other parent, and payments from a 529 account.",
    );
    expect(help(rules2026, "nySpouseTuition")).toContain(
      "Count only what you paid. Filing separate New York returns, what your spouse paid, and what anyone else paid for their courses (such as a relative, or a 529 account), go on your spouse's return as tuition for their own courses. Each return counts at most $10,000 for each student (Form IT-272, line I).",
    );
    // The yes/no says the same of who paid, and of a spouse filing separately.
    expect(help(rules2026, "nyTuitionPaid")).toContain(
      "Count tuition paid by you, by your spouse on a joint return, by someone else for you (such as a relative) or from a 529 account. Filing separately, leave out what your spouse paid for your courses: it goes on their return.",
    );
    expect(help(rules2026, "nyStudentTuitionPaid")).toContain(
      "It counts whatever their age, even if the school doesn't take part in federal student aid or sent no Form 1098-T, and even if they weren't in a degree program or full time. Count tuition paid by you, by them, by anyone else for them (such as a grandparent) or from a 529 account: you claim them, so New York treats it as paid by you.",
    );
  });

  it("count MCTMT estimated tax and the last installment, paid the next year, on line 75", () => {
    expect(help(rules2026, "nyEstimatedPayments")).toContain(
      "New York State, New York City, Yonkers and MCTMT estimated tax you paid for 2026 (Form IT-2105), including the last installment even if you paid it in 2027",
    );
  });

  it("are 2025's, a year on", () => {
    const rules2025 = rulesFor("us", 2025)!;
    for (const id of HELPS) expect(help(rules2026, id), id).toBe(yearOn(help(rules2025, id)));
  });
});

describe("New York's itemizing of a married filer not filing jointly whose spouse's New York return isn't prepared here", () => {
  const rules2026 = rulesFor("us", 2026)!;
  const golden = (name: string) => goldenInput(`us-2026/${name}`);
  const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>): EngineInput => ({ ...input, answers: { ...input.answers, p1: { ...input.answers.p1, ...answers } } });
  /** Married filing separately, the spouse's return not here and the spouse a nonresident alien, with a child at home but not over half its cost: not a head of household. */
  const separateNraSpouse = (answers: Record<string, string | boolean>) => {
    const input = golden("ny-itemize-separate-spouse-not-required");
    const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
    return withAnswers({ ...input, family: { ...input.family, dependants: [{ id: "d1", name: "Ivo", birthDate: "2016-07-07", answers: child }] } }, { spouseNonresidentAlien: true, paidHalfOfHome: false, paidForCare: false, ...answers });
  };

  it("doesn't wait on whether a separate filer lived apart from the spouse, which can't make them considered unmarried", () => {
    // Considered unmarried under IRC 7703(b), a separate filer would be a head of household (US.hoh): on a separate
    // return the lived-apart question can't change New York's deduction, so New York doesn't read it (unanswered here).
    const evaluation = new Evaluation(rules2026, separateNraSpouse({}));
    expect(evaluation.answersRead("p1", "NYS.itemizes").map((each) => each.question)).not.toContain("livedApartLastSixMonths");
    expect(evaluation.line("p1", "IT201.34").status).toBe("complete");
    expect(evaluation.line("p1", "IT201.34").value?.toString()).toBe("9000");
  });

  it("refuses the spouse's head of household answer where the spouse can't be one", () => {
    const refusals = (input: EngineInput) => {
      const evaluation = new Evaluation(rules2026, input);
      expect(evaluation.line("p1", "IT201.34").status).toBe("missing");
      return evaluation.result().people[0]!.unhandled.join(" ");
    };
    // Row 1: the spouse's own return here is married filing separately (not considered unmarried under IRC 7703(b)).
    expect(refusals(withAnswers(golden("ny-itemize-separate-spouse-nj-not-required"), { nySpouseNyReturn: "headOfHousehold" }))).toContain(
      "Your spouse's return in this year is married filing separately, so they aren't a head of household considered unmarried under IRC 7703(b)",
    );
    // A spouse who was a nonresident alien can't be a head of household (IRC 2(b)(3)(A)): a married head of household
    // through such a spouse, and a separate filer whose spouse was one.
    for (const input of [withAnswers(golden("ny-itemize-hoh-spouse-not-required"), { nySpouseNyReturn: "headOfHousehold" }), separateNraSpouse({ nySpouseNyReturn: "headOfHousehold" })]) {
      expect(refusals(input)).toContain("Your spouse was a nonresident alien, who can't file as head of household (IRC 2(b)(3)(A))");
    }
    // Where it can hold (married filing separately, the spouse's return not here and not a nonresident alien): the larger.
    const evaluation = new Evaluation(rules2026, golden("ny-itemize-separate-spouse-not-here-hoh-apart"));
    expect(evaluation.line("p1", "IT201.34").value?.toString()).toBe("9000");
    expect(evaluation.result().people[0]!.unhandled).toEqual([]);
  });
});

// Line 29 for a beneficiary (Form 1099-R code 4), by the decedent's entitlement, and for what qualifies (SUG-9141, Fix B
// of incident SUG-9136; Figures SUG-9138 §B1, §B2 and §Q4): each new answer is asked only where it changes the return,
// none is more than the amount it is part of, and an answer to the old question for someone who turned 59½ in the year
// isn't read as the new one. The golden cases are us-2026's ny-beneficiary-*.json and the other ny-*.json of Fix B.
describe("New York's pension exclusion for a beneficiary, and for what qualifies", () => {
  const rules2026 = rulesFor("us", 2026)!;
  const golden = (name: string) => goldenInput(`us-2026/${name}`);
  const answered = (input: EngineInput, person: string, answers: Record<string, string | boolean | undefined>): EngineInput => {
    const theirs = { ...input.answers[person], ...answers };
    for (const [id, given] of Object.entries(answers)) if (given === undefined) delete theirs[id];
    return { ...input, answers: { ...input.answers, [person]: theirs as Record<string, string | boolean> } };
  };
  const NEW = ["nyPensionQualifying", "nyQualifyingAfter59", "nyDecedent59", "nyInheritedQualifying", "nyDecedentAfter59", "nyBeneficiaryShare", "nyDecedentExclusion"];
  const askedOf = (input: EngineInput, person = "p1", ruleSet = rules2026) =>
    new Evaluation(ruleSet, input).result().people.find((each) => each.personId === person)!.questions.filter((id) => NEW.includes(id)).sort();
  const refusedOf = (input: EngineInput, person = "p1") => new Evaluation(rules2026, input).result().people.find((each) => each.personId === person)!.unhandled;
  // IT-201-I's example: her own $14,000 pension, and $6,000 from an IRA as one of four equal beneficiaries.
  const shareOfFour = golden("ny-beneficiary-share-of-four");

  it("asks each new answer only where it changes line 29", () => {
    // Her own pension at 62 and a code 4 IRA from a decedent 59½ before the year: all but nyQualifyingAfter59 and
    // nyDecedentAfter59, which are for someone who turned 59½ during it.
    expect(askedOf(shareOfFour)).toEqual(["nyBeneficiaryShare", "nyDecedent59", "nyDecedentExclusion", "nyInheritedQualifying", "nyPensionQualifying"]);
    // The decedent would have turned 59½ after the year: nothing more about what she inherited.
    expect(askedOf(answered(shareOfFour, "p1", { nyDecedent59: "after" }))).toEqual(["nyDecedent59", "nyPensionQualifying"]);
    // During the year: the part paid after that day, and the share.
    expect(askedOf(answered(shareOfFour, "p1", { nyDecedent59: "during", nyDecedentAfter59: "3000" }))).toEqual([
      "nyBeneficiaryShare",
      "nyDecedent59",
      "nyDecedentAfter59",
      "nyDecedentExclusion",
      "nyPensionQualifying",
    ]);
    // None of what she inherited qualifies: the share can't change line 29.
    expect(askedOf(answered(shareOfFour, "p1", { nyInheritedQualifying: "0" }))).toEqual(["nyDecedent59", "nyInheritedQualifying", "nyPensionQualifying"]);
    // Her own qualifying pension reaches $20,000 by itself: neither can the share, nor the decedent's own exclusion.
    const pension22000 = shareOfFour.slips.map((slip) => (slip.boxes["7A"] === "7" ? { ...slip, boxes: { ...slip.boxes, 1: "22000", "2A": "22000" } } : slip));
    const ownAtLimit = answered({ ...shareOfFour, slips: pension22000 }, "p1", { nyPensionQualifying: "22000", nyBeneficiaryShare: undefined, nyDecedentExclusion: undefined });
    expect(askedOf(ownAtLimit)).toEqual(["nyDecedent59", "nyInheritedQualifying", "nyPensionQualifying"]);
    expect(new Evaluation(rules2026, ownAtLimit).line("p1", "IT201.29").value?.toString()).toBe("20000");
    expect(new Evaluation(rules2026, ownAtLimit).line("p1", "IT201.29").status).toBe("complete");
    // Under 59½ before the year and not turning it: nothing about her own pension.
    const young = { ...shareOfFour, people: [{ ...shareOfFour.people[0]!, birthDate: "1980-01-10" }] };
    expect(askedOf(young)).toEqual(["nyBeneficiaryShare", "nyDecedent59", "nyDecedentExclusion", "nyInheritedQualifying"]);
    // Turning 59½ during the year (born July 1967 for 2026's January 1, 2027 cutoff: 59 on December 31, 2026, born in
    // the first half): the reworded question, not nyPensionQualifying.
    const turning = { ...shareOfFour, people: [{ ...shareOfFour.people[0]!, birthDate: "1967-03-10" }] };
    expect(askedOf(answered(turning, "p1", { nyPensionQualifying: undefined, nyQualifyingAfter59: "5000" }))).toEqual([
      "nyBeneficiaryShare",
      "nyDecedent59",
      "nyDecedentExclusion",
      "nyInheritedQualifying",
      "nyQualifyingAfter59",
    ]);
    // Her whole pension is a government pension on line 26. The one answer doesn't say whose pension it is, so her own
    // qualifying part is still asked (0: it leaves line 26 out), and what she inherited keeps its questions.
    expect(askedOf(answered(shareOfFour, "p1", { nyGovernmentPension: "14000", nyPensionQualifying: "0" }))).toEqual([
      "nyBeneficiaryShare",
      "nyDecedent59",
      "nyDecedentExclusion",
      "nyInheritedQualifying",
      "nyPensionQualifying",
    ]);
    // All her pension and IRA income is on line 26: nothing is left for line 29 to take, so nothing is asked.
    expect(askedOf(answered(shareOfFour, "p1", { nyGovernmentPension: "20000" }))).toEqual([]);
    // No Form 1099-R with code 4: nothing about a decedent.
    const own = { ...shareOfFour, slips: shareOfFour.slips.filter((slip) => slip.boxes["7A"] !== "4") };
    expect(askedOf(own)).toEqual(["nyPensionQualifying"]);
    // A return outside New York asks none of them: a Texan without New York wages. With the New York W-2, a Texan files
    // New York's nonresident Form IT-203, whose Federal amount column is line 29's too (SUG-12313).
    const texan = { ...shareOfFour, people: [{ ...shareOfFour.people[0]!, province: "TX" }] };
    expect(askedOf({ ...texan, slips: texan.slips.filter((slip) => !(slip.type === "W2" && slip.boxes["15"] === "NY")) })).toEqual([]);
    expect(askedOf(texan)).toEqual(askedOf(shareOfFour));
  });

  it("takes a code 4 1099-R by the decedent's entitlement, whatever the beneficiary's age, and the share less the decedent's own use", () => {
    const line29 = (input: EngineInput) => new Evaluation(rules2026, input).line("p1", "IT201.29").value?.toString();
    expect(line29(shareOfFour)).toBe("19000");
    // A share of $5,000, less $2,000 the decedent took on their own return.
    expect(line29(answered(shareOfFour, "p1", { nyDecedentExclusion: "2000" }))).toBe("17000");
    // The decedent's whole share used: only her own pension.
    expect(line29(answered(shareOfFour, "p1", { nyDecedentExclusion: "6000" }))).toBe("14000");
    // At 40, under 59½ herself, the decedent's entitlement still counts.
    const young = { ...shareOfFour, people: [{ ...shareOfFour.people[0]!, birthDate: "1986-01-10" }] };
    expect(line29(answered(young, "p1", { nyPensionQualifying: undefined }))).toBe("5000");
  });

  it("puts a spouse's code 4 1099-R on the spouse's side of a joint return", () => {
    const joint = golden("ny-pension-joint-both-spouses");
    const inherited = {
      ...joint,
      slips: [...joint.slips, { id: "p2-r-9", person: "p2", type: "RIRA", issuer: "Inherited IRA", boxes: { 1: "6000", "2A": "6000", 4: "0", "7A": "4" } }],
    };
    const both = answered(inherited, "p2", { nyDecedent59: "before", nyInheritedQualifying: "6000", nyBeneficiaryShare: "100", nyDecedentExclusion: "0" });
    expect(askedOf(both, "p1")).toEqual(["nyPensionQualifying"]);
    expect(askedOf(both, "p2")).toEqual(["nyBeneficiaryShare", "nyDecedent59", "nyDecedentExclusion", "nyInheritedQualifying", "nyPensionQualifying"]);
    const evaluation = new Evaluation(rules2026, both);
    // He keeps his $20,000; she adds the $6,000 she inherited to her own $8,000.
    expect(evaluation.line("p2", "NYS.ownPensionExclusion").value?.toString()).toBe("14000");
    expect(evaluation.line("p1", "IT201.29").value?.toString()).toBe("34000");
  });

  it("refuses a beneficiary of more than one person, and an amount more than what it is part of, for each spouse", () => {
    expect(refusedOf(answered(shareOfFour, "p1", { nyDecedent59: "several" }))).toEqual([
      "You received pension or IRA income as the beneficiary of more than one person: New York's pension exclusion is then worked out for each of them (Form IT-201, line 29), which this app doesn't do",
    ]);
    // Her own qualifying part over her $14,000 pension.
    expect(refusedOf(answered(shareOfFour, "p1", { nyPensionQualifying: "14000.01" }))).toEqual([
      "Your qualifying pension, annuity and IRA income for New York's pension exclusion is more than your own taxable pensions, annuities and IRA distributions: it is a part of them. Check the amount on Income",
    ]);
    // Her own and what she inherited together over what line 26 leaves: her $14,000 pension on line 26 leaves $6,000.
    expect(refusedOf(answered(shareOfFour, "p1", { nyGovernmentPension: "14000", nyPensionQualifying: "14000" }))).toEqual([
      "Your qualifying pension, annuity and IRA income for New York's pension exclusion, your own and what you received as a beneficiary, comes to more than your taxable pensions, annuities and IRA distributions less your government pension on line 26: it is a part of them. Check the amounts on Income",
    ]);
    expect(refusedOf(answered(shareOfFour, "p1", { nyGovernmentPension: "14000", nyPensionQualifying: "0" }))).toEqual([]);
    // What she inherited over the $6,000 code 4 IRA, before and during.
    expect(refusedOf(answered(shareOfFour, "p1", { nyInheritedQualifying: "7000" }))).toEqual([
      "The qualifying part of what you received as a beneficiary is more than the taxable amount of your Forms 1099-R with code 4: it is a part of it. Check the amount on Income",
    ]);
    expect(refusedOf(answered(shareOfFour, "p1", { nyDecedent59: "during", nyDecedentAfter59: "6500" }))).toEqual([
      "The qualifying part of what you received as a beneficiary after the day the person who died would have turned 59½ is more than the taxable amount of your Forms 1099-R with code 4: it is a part of it. Check the amount on Income",
    ]);
    // The decedent's own exclusion over line 29's limit.
    expect(refusedOf(answered(shareOfFour, "p1", { nyDecedentExclusion: "20001" }))).toEqual([
      "The pension exclusion the person you received pension or IRA income from as a beneficiary took on their own New York return is more than $20,000, line 29's limit: check the amount on Income",
    ]);
    // Turning 59½ during the year, the part after that day over her own pension.
    const turning = { ...shareOfFour, people: [{ ...shareOfFour.people[0]!, birthDate: "1967-03-10" }] };
    expect(refusedOf(answered(turning, "p1", { nyPensionQualifying: undefined, nyQualifyingAfter59: "15000" }))).toEqual([
      "Your qualifying pension, annuity and IRA income received after you turned 59½ is more than your own taxable pensions, annuities and IRA distributions: it is a part of them. Check the amount on Income",
    ]);
    // A joint return says it of the spouse, in the spouse's words, on the return the two of them file.
    const joint = golden("ny-pension-joint-both-spouses");
    expect(refusedOf(answered(joint, "p2", { nyPensionQualifying: "18000.50" }))).toEqual([
      "Your spouse's qualifying pension, annuity and IRA income for New York's pension exclusion is more than your spouse's own taxable pensions, annuities and IRA distributions: it is a part of them. Check the amount on Income",
    ]);
    // Her $8,000 qualifying IRA over the $6,000 her $12,000 government pension on line 26 leaves of her $18,000.
    expect(refusedOf(answered(joint, "p2", { nyGovernmentPension: "12000" }))).toEqual([
      "Your spouse's qualifying pension, annuity and IRA income for New York's pension exclusion, their own and what they received as a beneficiary, comes to more than your spouse's taxable pensions, annuities and IRA distributions less your spouse's government pension on line 26: it is a part of them. Check the amounts on Income",
    ]);
    const inherited = {
      ...joint,
      slips: [...joint.slips, { id: "p2-r-9", person: "p2", type: "RIRA", issuer: "Inherited IRA", boxes: { 1: "6000", "2A": "6000", 4: "0", "7A": "4" } }],
    };
    expect(refusedOf(answered(inherited, "p2", { nyDecedent59: "several" }))).toEqual([
      "Your spouse received pension or IRA income as the beneficiary of more than one person: New York's pension exclusion is then worked out for each of them (Form IT-201, line 29), which this app doesn't do",
    ]);
    // An amount equal to its whole is fine.
    expect(refusedOf(answered(shareOfFour, "p1", { nyPensionQualifying: "14000", nyInheritedQualifying: "6000", nyDecedentExclusion: "20000" }))).toEqual([]);
  });

  it("asks the reworded question again of a return with an answer to the old one, and doesn't print it until answered", () => {
    const turned = golden("ny-turned-59-in-2026");
    const old = answered(turned, "p1", { nyQualifyingAfter59: undefined, nyPensionAfter59: "6000" });
    const evaluation = new Evaluation(rules2026, old);
    const result = evaluation.result().people[0]!;
    // The old answer is read by nothing, and isn't refused as unused: the new question is what the return waits for.
    expect(result.questions).not.toContain("nyPensionAfter59");
    expect(result.missing.map((each) => each.question)).toContain("nyQualifyingAfter59");
    expect(result.unhandled).toEqual([]);
    expect(evaluation.line("p1", "IT201.29").status).toBe("missing");
    expect(rules2026.questions.get("nyQualifyingAfter59")!.replaces).toEqual(["nyPensionAfter59"]);
    // No rule of either year reads an answer another question replaces.
    const replaced = [...rules2026.questions.values()].flatMap((question) => question.replaces ?? []);
    const folder = resolve(import.meta.dirname, "../../rules/us");
    const texts = readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".yaml"))
      .map((name) => readFileSync(resolve(folder, name), "utf8"))
      .join("\n");
    for (const old of replaced) expect(texts, old).not.toMatch(new RegExp(`answer\\.${old}\\b`));
  });

  it("reads code 4 in 2025's box 7, as 2026 reads it in box 7a", () => {
    // 2025's copy of the line (rules/us/2025/retirement.yaml), with the same facts a year earlier.
    const input2025 = JSON.parse(JSON.stringify(shareOfFour).replaceAll('"7A"', '"7"').replaceAll('"livedInStateAllYear"', '"livedInNewYorkAllYear"')) as EngineInput;
    const evaluation = new Evaluation(rules, { ...input2025, year: 2025, people: [{ ...input2025.people[0]!, birthDate: "1963-01-10" }] });
    expect(evaluation.line("p1", "US.ownInheritedTaxable").value?.toString()).toBe("6000");
    expect(evaluation.line("p1", "NYS.inheritedPensionBase").value?.toString()).toBe("6000");
    expect(evaluation.line("p1", "NYS.inheritedShareAsked").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "NYS.inheritedCap").value?.toString()).toBe("5000");
    expect(evaluation.line("p1", "NYS.inheritedQualifying").value?.toString()).toBe("6000");
    expect(evaluation.line("p1", "IT201.29").value?.toString()).toBe("19000");
  });
});

describe("New York's tax-exempt interest from U.S. territory bonds (IT-201 line 20)", () => {
  // Incident SUG-10842 NY1 (SUG-11275; figures SUG-10843 §1). Line 20 adds other states' and the District of Columbia's
  // bonds only: no State may tax the territories' (48 USC 745, 1423a, 1403, 1670(b); the Covenant, 607(a)), so the
  // question asks for them with New York's. American Samoa's older bonds stay taxed but its industrial development bonds
  // (Chengjun Yuan, 2026-12-27, on SUG-10842). The amounts are the golden cases' (us-2026/ny-*-bond*).
  const rules2026 = rulesFor("us", 2026)!;
  const over = "The tax-exempt interest New York doesn't tax can't be more than your tax-exempt interest (box 8 of your 1099-INT and box 12 of your 1099-DIV): check it on Income";
  const exempt = (person: string, amount: string): EngineInput["slips"][number] => ({ id: `${person}-x`, person, type: "INT", issuer: "Island Muni Fund", boxes: { 8: amount } });

  it("asks for all the tax-exempt interest New York doesn't tax, the territories' bonds and a fund's share of them included", () => {
    for (const year of [rules, rules2026]) {
      const question = year.questions.get("nyBondInterest")!;
      expect(question.ask).toBe("Tax-exempt interest New York doesn't tax");
      expect(question.help).toContain(
        "the part from bonds of New York State or its local governments, or of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds), including a fund's share from such bonds",
      );
      expect(question.help).toContain("New York taxes the rest, including interest from other states' bonds and the District of Columbia's (Form IT-201, line 20)");
      expect(question.help).not.toContain("New York taxes the rest (Form IT-201, line 20)");
      const line = year.lines.get("NYS.ownOtherStateBondInterest")!;
      expect(line.label).toBe("This person's tax-exempt interest New York taxes");
      expect(line.source).toContain("48 USC 745, 1423a, 1403, 1670(b)");
    }
  });

  it("refuses an answer over the person's own tax-exempt interest, each spouse's on their side of a joint return", () => {
    const single = new Evaluation(rules, newYorker({ wages: "50000", answers: { hasInterest: true, nyBondInterest: "1500" }, slips: [exempt("p1", "1000")] }));
    expect(single.result().people[0]!.unhandled).toContain(over);
    expect(single.line("p1", "IT201.33").status).toBe("missing");
    // The whole of it is fine: line 20 adds nothing.
    expect(value(newYorker({ wages: "50000", answers: { hasInterest: true, nyBondInterest: "1000" }, slips: [exempt("p1", "1000")] }), "IT201.20")).toBe("0");
    const joint = newYorker({
      wages: "50000",
      joint: true,
      spouseWages: "20000",
      answers: { hasInterest: true, nyBondInterest: "400" },
      spouseAnswers: { hasInterest: true, nyBondInterest: "900" },
      slips: [exempt("p1", "1000"), exempt("p2", "600")],
    });
    const evaluation = new Evaluation(rules, joint);
    expect(evaluation.result().people.find((each) => each.personId === "p2")!.unhandled).toContain(over);
    expect(evaluation.result().people.find((each) => each.personId === "p1")!.unhandled).not.toContain(over);
    // Within each spouse's own: line 20 adds each one's rest, 600 + 100.
    const within = JSON.parse(JSON.stringify(joint).replace('"nyBondInterest":"900"', '"nyBondInterest":"500"')) as EngineInput;
    expect(value(within, "IT201.20")).toBe("700");
  });

  it("neither asks nor refuses without tax-exempt interest, an answer given before included", () => {
    // An answer kept from a year with tax-exempt interest, now without any: the question isn't asked, and line 20 adds
    // nothing (the formula's zero branch).
    const stale = new Evaluation(rules, newYorker({ wages: "50000", answers: { hasInterest: true, nyBondInterest: "500" }, slips: [{ id: "i", person: "p1", type: "INT", issuer: "Bank", boxes: { 1: "100" } }] }));
    const result = stale.result().people[0]!;
    expect(result.questions).not.toContain("nyBondInterest");
    expect(result.unhandled).not.toContain(over);
    expect(stale.line("p1", "IT201.20").value?.toString()).toBe("0");
    expect(stale.line("p1", "NYS.territoryNote").value?.toString()).toBe("0");
  });
});

// The college tuition credit on New York's own test (SUG-12031, incident SUG-12028 F10; Figures SUG-12029 §2): IT-272 has
// no federal student aid test and no age (Tax Law 606(t)(2)(B), (3)), so a student whose federal education amount is 0 is
// asked New York's own yes/no, and the amount only on Yes; with a federal amount above 0 the amount is asked as before.
// The golden cases are us-2026's ny-tuition-*.json.
describe("New York's college tuition credit on its own test", () => {
  const rules2026 = rulesFor("us", 2026)!;
  const golden = (name: string) => goldenInput(`us-2026/${name}`);
  const TUITION = ["nyTuitionPaid", "nyTuition", "nyStudentTuitionPaid", "nyStudentTuition", "nyClaimedAsDependent"];
  /** What each adult and each dependant is asked of IT-272, by id, sorted. */
  const askedOf = (input: EngineInput) => {
    const result = new Evaluation(rules2026, input).result();
    return Object.fromEntries([
      ...result.people.map((person) => [person.personId, person.questions.filter((id) => TUITION.includes(id)).sort()] as const),
      ...result.dependants.map((dependant) => [dependant.dependantId, dependant.questions.filter((id) => TUITION.includes(id)).sort()] as const),
    ]);
  };
  const answered = (input: EngineInput, who: string, answers: Record<string, string | boolean | undefined>): EngineInput => {
    const copy = structuredClone(input);
    const dependant = copy.family.dependants.find((each) => each.id === who);
    const theirs = dependant ? (dependant.answers ??= {}) : copy.answers[who]!;
    for (const [id, given] of Object.entries(answers)) {
      if (given === undefined) delete theirs[id];
      else theirs[id] = given;
    }
    return copy;
  };

  it("asks two yes/no questions, each storing only the answer, with no default, a dependant's on Personal info", () => {
    const own = rules2026.questions.get("nyTuitionPaid")!;
    const student = rules2026.questions.get("nyStudentTuitionPaid")!;
    expect([own.type, own.module, own.dependant ?? false, own.default]).toEqual(["boolean", "credits", false, undefined]);
    expect([student.type, student.module, student.dependant, student.default]).toEqual(["boolean", "about", true, undefined]);
    // A dependant's question is shown only on Personal info (SUG-10176), so the amount is there too.
    expect(rules2026.questions.get("nyStudentTuition")!.module).toBe("about");
  });

  it("doesn't ask New York's yes/no when the federal education amount is above 0", () => {
    // Her own $3,000 and Mia's $9,000 on Form 8863 (ny-student-tuition.json): the amounts, as before, and nothing new.
    expect(askedOf(golden("ny-student-tuition"))).toEqual({ p1: ["nyTuition"], d1: ["nyStudentTuition"] });
    // Lifetime learning on her own $6,000, which her parents paid.
    expect(askedOf(golden("ny-tuition-unclaimed-student-parents-paid"))).toEqual({ p1: ["nyTuition"] });
    // Theo's $6,000 on the federal route; her own yes/no, as she has no federal amount.
    expect(askedOf(golden("ny-tuition-grandparent-paid"))).toEqual({ p1: ["nyTuitionPaid"], d1: ["nyStudentTuition"] });
  });

  it("asks it when paidForEducation is No or the federal amount is 0, and the amount only on Yes", () => {
    // paidForEducation No, at a school outside federal aid: Yes, so the amount.
    const school = golden("ny-tuition-occupational-school");
    expect(askedOf(school)).toEqual({ p1: ["nyTuition", "nyTuitionPaid"] });
    expect(askedOf(answered(school, "p1", { nyTuitionPaid: false }))).toEqual({ p1: ["nyTuitionPaid"] });
    // No tuition at all: the amount is never asked.
    expect(askedOf(golden("ny-tuition-question-no"))).toEqual({ p1: ["nyTuitionPaid"] });
    // paidForEducation Yes with her own federal amount 0: her yes/no, then the amount on Yes.
    const zero = golden("ny-tuition-own-federal-zero");
    expect(askedOf(zero)).toEqual({ p1: ["nyTuition", "nyTuitionPaid"], d1: ["nyStudentTuition"] });
    expect(askedOf(answered(zero, "p1", { nyTuitionPaid: false }))).toEqual({ p1: ["nyTuitionPaid"], d1: ["nyStudentTuition"] });
    // Each spouse on a joint return, from their own answers.
    expect(askedOf(golden("ny-tuition-dependant-paid-part"))).toEqual({ p1: ["nyTuitionPaid"], p2: ["nyTuitionPaid"], d1: ["nyStudentTuition"] });
    // A dependant with no federal amount (13, where it isn't asked): theirs, then the amount on Yes.
    const young = golden("ny-tuition-dependant-under-14");
    expect(askedOf(young)).toEqual({ p1: ["nyTuitionPaid"], d1: ["nyStudentTuition", "nyStudentTuitionPaid"] });
    expect(askedOf(answered(young, "d1", { nyStudentTuitionPaid: false }))).toEqual({ p1: ["nyTuitionPaid"], d1: ["nyStudentTuitionPaid"] });
    // A dependant of 14 or more whose federal amount is 0 (Theo, 19, at a school outside federal aid): the same.
    const noFederal = answered(golden("ny-tuition-grandparent-paid"), "d1", { studentExpenses: "0", nyStudentTuition: undefined });
    expect(askedOf(noFederal)).toEqual({ p1: ["nyTuitionPaid"], d1: ["nyStudentTuitionPaid"] });
    expect(askedOf(answered(noFederal, "d1", { nyStudentTuitionPaid: true }))).toEqual({ p1: ["nyTuitionPaid"], d1: ["nyStudentTuition", "nyStudentTuitionPaid"] });
    // Someone another taxpayer can claim is asked the same, then, with tuition, whether that taxpayer lists them on a New
    // York return (question 1, SUG-9190).
    const claimable = answered(golden("ny-tuition-occupational-school"), "p1", { canBeClaimed: true });
    expect(askedOf(claimable)).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition", "nyTuitionPaid"] });
    expect(askedOf(answered(claimable, "p1", { nyTuitionPaid: false }))).toEqual({ p1: ["nyTuitionPaid"] });
  });

  it("asks someone who can be claimed whether another taxpayer lists them on a New York return, only with tuition on IT-272 line 3 (SUG-9190)", () => {
    const question = rules2026.questions.get("nyClaimedAsDependent")!;
    expect([question.type, question.module, question.dependant ?? false, question.default]).toEqual(["boolean", "credits", false, undefined]);
    // The help sends her to the claimer's list of dependents: item H of Form IT-201, but item I of Form IT-203, whose item
    // H is living quarters (IT-203-I, items H and I).
    expect(question.help).toContain("lists you as a dependent on their New York return (item H of Form IT-201, or item I of Form IT-203)");
    // Being claimed on a federal return isn't being listed: the help says so, and that the credit is barred only if they list her.
    expect(question.help).toContain("a federal claim alone isn't it: someone who files no New York return lists no one");
    expect(question.help).toContain("If they list you, only they can take the New York college tuition credit");
    // Lea, whom a parent can claim, with $6,000 of her own tuition: asked, and her No gives the credit (the golden case).
    const lea = golden("ny-tuition-claimable-not-claimed");
    expect(askedOf(lea)).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition"] });
    // Unanswered, as on a return saved before it was asked: missing, and line 68 waits for it; her federal return doesn't.
    const unanswered = new Evaluation(rules2026, answered(lea, "p1", { nyClaimedAsDependent: undefined }));
    expect(unanswered.result().people[0]!.missing.map((each) => each.question)).toEqual(["nyClaimedAsDependent"]);
    expect([unanswered.line("p1", "IT201.68").status, unanswered.line("p1", "F1040.24").status]).toEqual(["missing", "complete"]);
    // Theo can be claimed but has graduate tuition only, so line 3 is 0: not asked, and line 68 is 0.
    expect(askedOf(golden("ny-claimable-graduate-tuition-only"))).toEqual({ p1: ["nyTuition"] });
    // No one can claim Dana: not asked, whatever her tuition.
    expect(askedOf(golden("ny-student-tuition"))).toEqual({ p1: ["nyTuition"], d1: ["nyStudentTuition"] });
    // A joint return: each spouse who can be claimed, from their own answer; either one listed bars the credit.
    const joint = golden("ny-tuition-joint-spouse-listed-on-parents-ny-return");
    expect(askedOf(joint)).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition"], p2: ["nyClaimedAsDependent", "nyTuition"] });
    const evaluation = new Evaluation(rules2026, answered(joint, "p2", { nyClaimedAsDependent: false }));
    expect(["IT272.3", "IT272.credit", "IT201.68"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["7000", "280", "280"]);
    // Listed herself: the spouse's answer isn't needed.
    expect(askedOf(answered(joint, "p1", { nyClaimedAsDependent: true }))).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition"], p2: ["nyTuition"] });
  });

  it("counts it as Yes in a what-if filed the other way, so the filing-status hint still shows (SUG-9190)", () => {
    // Mia ($90,000) and Noah, whom their parents can claim, file separately: her $4,000 of tuition asks her, and she
    // answered No; Noah has no tuition of his own, so his return never asks him. Jointly, line 3 is hers too, so the
    // joint what-if reads his answer: counted as Yes while unanswered (whatIf), the hint keeps its amount, as with his
    // Yes given, instead of vanishing. Nothing is kept as his answer.
    const separate = golden("ny-tuition-joint-spouse-listed-on-parents-ny-return");
    separate.family.filingStatus = "separate";
    const community = { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, earlierMarriageInCommunityState: false, registeredPartnerInCommunityState: false };
    Object.assign(separate.answers.p1!, community, { livedApartLastSixMonths: false, qualifiedOvertime: "0", nyClaimedAsDependent: false, nySpouseTuition: "0" });
    Object.assign(separate.answers.p2!, community, { nyTuition: "0", nySpouseTuition: "0" });
    delete separate.answers.p2!.nyClaimedAsDependent;
    for (const slip of separate.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": "90000", "5": "90000", "16": "90000" };
    expect(askedOf(separate)).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition"], p2: ["nyTuition"] });
    expect(new Evaluation(rules2026, separate).result().people.flatMap((each) => each.missing)).toEqual([]);
    const fileJointly = (input: EngineInput) => findHints(rules2026, input).filter((hint) => hint.id === "fileJointly").map((hint) => [hint.title, hint.effect]);
    const yes = answered(separate, "p2", { nyClaimedAsDependent: true });
    expect(fileJointly(yes)).toEqual([["Filing jointly would cost you less", "4412"]]);
    expect(fileJointly(separate)).toEqual(fileJointly(yes));
    expect(separate.answers.p2).not.toHaveProperty("nyClaimedAsDependent");
  });

  it("reads no one else's answer to it, and asks it only on a New York return (SUG-9190)", () => {
    const credit = (input: EngineInput) => ["IT272.3", "IT272.credit"].map((id) => new Evaluation(rules2026, input).line("p1", id).value?.toString());
    const joint = golden("ny-tuition-joint-spouse-listed-on-parents-ny-return");
    // A spouse no one can claim isn't asked, and a Yes kept from before isn't read: 4% of the couple's $7,000.
    const unclaimable = answered(joint, "p2", { canBeClaimed: false });
    expect(askedOf(unclaimable)).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition"], p2: ["nyTuition"] });
    expect(credit(unclaimable)).toEqual(["7000", "280"]);
    // Line 3 from the spouse's tuition alone still asks her, as the joint return's credit is hers too.
    const spouseOnly = answered(joint, "p1", { nyTuition: "0" });
    expect(askedOf(spouseOnly)).toEqual({ p1: ["nyClaimedAsDependent", "nyTuition"], p2: ["nyClaimedAsDependent", "nyTuition"] });
    expect(credit(answered(spouseOnly, "p2", { nyClaimedAsDependent: false }))).toEqual(["3000", "200"]);
    // Filing separately, each return reads its own answer only: her $4,000 gets its $200 whatever her husband answered.
    const separate = structuredClone(joint);
    separate.family.filingStatus = "separate";
    expect(credit(answered(separate, "p1", { nySpouseTuition: "0" }))).toEqual(["4000", "200"]);
    // Outside New York the credit isn't worked out, so the question is never asked.
    const florida = golden("ny-tuition-claimable-not-claimed");
    florida.people[0]!.province = "FL";
    expect(askedOf(answered(florida, "p1", { nyClaimedAsDependent: undefined }))).toEqual({ p1: [] });
  });

  it("counts a dependant's New York tuition whatever their age", () => {
    const young = golden("ny-tuition-dependant-under-14");
    for (const birthDate of ["2013-06-30", "2020-01-15", "2026-03-01"]) {
      const input = structuredClone(young);
      input.family.dependants[0]!.birthDate = birthDate;
      const evaluation = new Evaluation(rules2026, input);
      expect([birthDate, evaluation.line("d1", "DEP.studentExpenses").value?.toString(), evaluation.line("d1", "DEP.nyTuition").value?.toString()]).toEqual([birthDate, "0", "1500"]);
      expect([evaluation.line("p1", "IT272.3").value?.toString(), evaluation.line("p1", "IT201.68").value?.toString()]).toEqual(["1500", "200"]);
    }
  });

  it("lists a new yes/no a saved return reaches without its answer as missing, for the person or dependant it is about", () => {
    // Her own yes/no, saved before it was asked: missing on her return, and line 68 waits for it.
    const school = new Evaluation(rules2026, answered(golden("ny-tuition-occupational-school"), "p1", { nyTuitionPaid: undefined, nyTuition: undefined }));
    expect(school.result().people[0]!.missing.map((each) => each.question)).toEqual(["nyTuitionPaid"]);
    expect([school.line("p1", "IT201.68").status, school.line("p1", "F1040.24").status]).toEqual(["missing", "complete"]);
    // The spouse's on a joint return: missing on the spouse's side only.
    const joint = new Evaluation(rules2026, answered(golden("ny-tuition-dependant-paid-part"), "p2", { nyTuitionPaid: undefined }));
    const people = joint.result().people;
    expect(people.map((person) => [person.personId, person.missing.map((each) => each.question)])).toEqual([["p1", []], ["p2", ["nyTuitionPaid"]]]);
    expect(joint.line("p1", "IT272.3").status).toBe("missing");
    // A dependant's: missing on the dependant, not on the adult who claims them.
    const young = new Evaluation(rules2026, answered(golden("ny-tuition-dependant-under-14"), "d1", { nyStudentTuitionPaid: undefined, nyStudentTuition: undefined }));
    const result = young.result();
    expect(result.people[0]!.missing).toEqual([]);
    expect(result.dependants.map((each) => [each.dependantId, each.missing.map((one) => one.question)])).toEqual([["d1", ["nyStudentTuitionPaid"]]]);
    expect(young.line("p1", "IT201.68").status).toBe("missing");
    // Yes reaches the amount, which is then missing until it is entered.
    const yes = new Evaluation(rules2026, answered(golden("ny-tuition-dependant-under-14"), "d1", { nyStudentTuition: undefined }));
    expect(yes.result().dependants[0]!.missing.map((each) => each.question)).toEqual(["nyStudentTuition"]);
  });
});

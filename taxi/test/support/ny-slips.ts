import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";

// A joint 2025 New York return whose W-2s and 1099-Rs have cents, for Forms IT-2 and IT-1099-R: Alex's slips, then
// Sam's. New York asks for whole dollars on both forms (zeros preprinted): under 50 cents dropped, 50 to 99 cents up to
// the next dollar (IT-2 and IT-1099-R instructions, page 2). Synthetic people, payers and amounts.

const ANSWERS = {
  hasWages: true,
  hasInterest: false,
  hasTipsOrOvertime: false,
  hasCarLoan: false,
  hasSelfEmployment: false,
  hasStudentLoan: false,
  paidForEducation: false,
  hasDividends: false,
  hasBrokerSales: false,
  hasLossCarryover: false,
  hasIraDistribution: true,
  hasPension: true,
  hasSocialSecurity: false,
  hasOtherIncome: false,
  qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false,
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
  livedInNewYorkAllYear: true,
  nyLocality: "nyc",
  nySalesTax: "0",
  nyEstimatedPayments: "0",
  nyPublicRetirement: "0",
  nyOtherAdditions: false,
  nyOtherSubtractions: false,
  nyGovernmentPension: "0",
  ny529: "0",
  spouseItemizes: false,
  paidForCare: false,
};

/** The slips, as typed: each has a person, a type, an issuer and its boxes. */
export const NY_SLIPS: EngineInput["slips"] = [
  {
    id: "w-alex",
    person: "p1",
    type: "W2",
    issuer: "Acme Tools",
    boxes: { 1: "60000.67", 2: "6000", 5: "60000.67", 6: "870.01", 8: "0.40", 10: "1000.50", 11: "2500.49", 15: "NY", 16: "60000.67", 17: "2400.50", 18: "60000.99", 19: "600.49", 20: "NYC" },
  },
  // Sam worked in New Jersey, with no New Jersey tax withheld: the state goes in 15b, the wages in 16b.
  { id: "w-sam", person: "p2", type: "W2", issuer: "Initech", boxes: { 1: "30000", 2: "3000", 5: "30000", 6: "435", 15: "NJ", 16: "30000.50" } },
  {
    id: "r-alex",
    person: "p1",
    type: "R",
    issuer: "Harbor Pension Plan",
    boxes: { 1: "30000.67", "2A": "30000.50", 7: "7", 14: "1200.67", 15: "NY", 16: "30000.49", 17: "300.40", 18: "NYC", 19: "0.40" },
  },
  { id: "ira-alex", person: "p1", type: "RIRA", issuer: "Example Brokerage", boxes: { 1: "12000", "2A": "12000", 7: "7", 14: "480", 15: "NY", 16: "12000" } },
  { id: "r-sam", person: "p2", type: "R", issuer: "Example Annuity Co", boxes: { 1: "8000.99", "2A": "8000.99", 7: "7", 14: "320.50", 15: "NY", 16: "8000.99" } },
];

/** Alex and Sam, filing jointly, both in New York City all year. */
export function nySlipsReturn(): EngineInput {
  return {
    country: "us",
    year: 2025,
    people: [
      { id: "p1", name: "Alex Rivera", role: "self", birthDate: "1958-05-05", province: "NY", residentAllYear: true },
      { id: "p2", name: "Sam Rivera", role: "spouse", birthDate: "1959-06-06", province: "NY", residentAllYear: true },
    ],
    family: { maritalStatus: "married", filingStatus: "joint", dependants: [] },
    answers: { p1: { ...ANSWERS }, p2: { ...ANSWERS } },
    slips: NY_SLIPS.map((slip) => ({ ...slip, boxes: { ...slip.boxes } })),
  };
}

/**
 * What each record of Form IT-2 and IT-1099-R holds, by its key in form-layout.yaml: amounts in whole dollars, texts as
 * typed. A box left blank isn't listed.
 */
export const NY_RECORDS = {
  IT2: {
    amounts: {
      // Alex's W-2: 60000.67 up, 0.40 blank (box 8), 1000.50 up, 2500.49 down, New York's state and local boxes.
      "1@1": "60001",
      "10@1": "1001",
      "11@1": "2500",
      "16a@1": "60001",
      "17a@1": "2401",
      "18a@1": "60001",
      "19a@1": "600",
      // Sam's W-2, after Alex's: whole wages as they are, New Jersey's 30000.50 up.
      "1@2": "30000",
      "16b@2": "30001",
    },
    texts: { "employer@1": "Acme Tools", "20a@1": "NYC", "employer@2": "Initech", "15b@2": "NJ" },
  },
  IT1099R: {
    amounts: {
      // Alex's 1099-R: 30000.67 and 30000.50 up, box 14's 1200.67 up, 30000.49 and 300.40 down, box 19's 0.40 blank.
      "1@1": "30001",
      "2a@1": "30001",
      "12a@1": "1201",
      "14@1": "30000",
      "15a@1": "300",
      // Alex's IRA, whole dollars as they are.
      "1@2": "12000",
      "2a@2": "12000",
      "12a@2": "480",
      "14@2": "12000",
      // Sam's 1099-R, the third record, on page 2.
      "1@3": "8001",
      "2a@3": "8001",
      "12a@3": "321",
      "14@3": "8001",
    },
    texts: {
      "payer@1": "Harbor Pension Plan",
      "code@1": "7",
      "locality@1": "NYC",
      "payer@2": "Example Brokerage",
      "code@2": "7",
      "payer@3": "Example Annuity Co",
      "code@3": "7",
      names: "Alex Rivera and Sam Rivera",
    },
  },
} as const;

/** What a 2026 New York return asks beyond what the slips above need answered (2026's questions; no New York City school credit change). */
const ANSWERS_2026 = {
  ...Object.fromEntries(Object.entries(ANSWERS).filter(([id]) => id !== "livedInNewYorkAllYear")),
  livedInStateAllYear: true,
  nyRealPropertyCredit: false,
  nyBondInterest: "0",
  hasOtherInterest: false,
  nomineeAmounts: false,
  otherSchedule2Tax: false,
  qualifiedCharitableDistribution: false,
  indirectRollover: false,
  iraBasis: false,
};

/**
 * The same couple's 2026 return, for New York's 2026 Forms IT-2 and IT-1099-R (SUG-9200): Alex's W-2 with allocated tips
 * (box 8, box 8a on the 2026 IT-2) and an employer's HSA contribution (box 12, code W: IT-2's box 12a), and each 1099-R's
 * distribution code in box 7a, as the 2026 1099-R has it. Sam's 1099-R has New York City tax withheld and no state (N5
 * of SUG-9139): it takes a record of its own, with its local boxes only.
 */
export function nySlipsReturn2026(): EngineInput {
  const slips = NY_SLIPS.map((slip) => ({ ...slip, boxes: { ...slip.boxes } }));
  for (const slip of slips) {
    if (slip.type !== "W2" && "7" in slip.boxes) {
      slip.boxes["7A"] = slip.boxes[7]!;
      delete slip.boxes[7];
    }
  }
  Object.assign(slips.find((slip) => slip.id === "w-alex")!.boxes, { 8: "250.60", "12W": "1500.40" });
  slips.find((slip) => slip.id === "r-sam")!.boxes = { 1: "8000.99", "2A": "8000.99", "7A": "7", 17: "160.50", 18: "NYC", 19: "8000.99" };
  return { ...nySlipsReturn(), year: 2026, answers: { p1: { ...ANSWERS_2026 }, p2: { ...ANSWERS_2026 } }, slips };
}

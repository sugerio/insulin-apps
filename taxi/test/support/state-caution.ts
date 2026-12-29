// The caution on a state's return, as each state's entry says it (Chengjun Yuan's decision on SUG-4203, 2026-12-22):
// each agency approves the forms software prints, and hasn't said whether its own form filled in by Taxi needs that
// approval. California and New York (SUG-8457): FTB Pub 1345, New York's Pub 75. Virginia, Ohio and Pennsylvania
// (SUG-10745's verdicts): Virginia's 2026 Tax Software Provider Letter of Intent, Ohio's Approved Software Products and
// Pennsylvania's Approved Forms Software Vendors. Georgia (SUG-8434, SUG-7137): its 2026 Print and Electronic Returns
// Letter of Intent. New Jersey (SUG-10763 §2.1; Chengjun Yuan's card c2f39cee on SUG-10770): the Division of Taxation
// approves software "to produce the paper 2025 Income Tax Forms, NJ-1040" after testing it. Arizona (SUG-10770,
// SUG-6859): GTP 96-2 §2, its advance approval of computer-generated forms. Colorado (SUG-10763 §5, Chengjun Yuan's
// decision on SUG-10770): DOR's substitute form approval (DR 4694) and its TY2026 2D barcode handbook, while DOR answers
// SUG-10856. Wisconsin (SUG-10763 §10.1, Taxi Lead): DOR accepts reproductions of its official forms with prior
// approval (its Approval Requirements for Substitute Tax Forms), printed on DOR's own 2026 forms (SUG-6889). South
// Carolina (SUG-9744 §9.1): SCDOR's 2026 Software Developer Letter of Intent, "Not allow forms to be printed from
// software until fully approved by the SCDOR" (p. 14), which counts "PDFs produced by the SCDOR" among the ways software
// provides substitute forms (p. 3). Oklahoma (SUG-11010 §9.1): the OTC's 2026 Software Developer Guidelines and
// Specifications, "All reproduced forms intended for client use must be submitted for review and receive formal approval
// from the OTC. Forms that have not been approved by the OTC may not be used" (p. 3), with no exception published for its
// own fill-in form. Illinois gets none: its substitute forms rule exempts a copy of its public form (SUG-7133).
export const CAUTIONS = {
  CA: "The Franchise Tax Board hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  NY: "The New York State Department of Taxation and Finance hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  VA: "The Virginia Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  OH: "The Ohio Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  OK: "The Oklahoma Tax Commission hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  PA: "The Pennsylvania Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  GA: "The Georgia Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  NJ: "The New Jersey Division of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  AZ: "The Arizona Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  CO: "The Colorado Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  WI: "The Wisconsin Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  SC: "The South Carolina Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
} as const;

/**
 * The years whose rules have each state's entry: California's and New York's in 2025 (rules/us/2025/states.yaml) and
 * 2026 (their own folders), Virginia's, Ohio's, Oklahoma's, Pennsylvania's, Georgia's, New Jersey's, Arizona's,
 * Colorado's, Wisconsin's and South Carolina's in 2026 only (rules/us/2026/states/va/, oh/, ok/, pa/, ga/, nj/, az/, co/,
 * wi/, sc/).
 */
export const CAUTION_YEARS: Record<keyof typeof CAUTIONS, readonly number[]> = {
  CA: [2025, 2026],
  NY: [2025, 2026],
  VA: [2026],
  OH: [2026],
  OK: [2026],
  PA: [2026],
  GA: [2026],
  NJ: [2026],
  AZ: [2026],
  CO: [2026],
  WI: [2026],
  SC: [2026],
};

/** What every caution says, whichever the agency. */
export const ANY_CAUTION = "hasn't confirmed whether a return printed this way";

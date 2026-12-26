// The caution on California's and New York's returns, as each state's entry says it (Chengjun Yuan's decision on
// SUG-4203, 2026-12-22; SUG-8457): each agency approves the substitute forms software vendors print (FTB Pub 1345, New
// York's Pub 75), and hasn't said whether its own form filled in by Taxi needs that approval.
export const CAUTIONS = {
  CA: "The Franchise Tax Board hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  NY: "The New York State Department of Taxation and Finance hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
} as const;

/** What every caution says, whichever the agency. */
export const ANY_CAUTION = "hasn't confirmed whether a return printed this way";

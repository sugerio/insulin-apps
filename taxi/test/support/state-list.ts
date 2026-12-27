// The sentence on a state's return whose forms Taxi lists instead of filling in, as each state's entry says it (Chengjun
// Yuan's decision on SUG-10770, card c2f39cee): until the agency answers Taxi's letter (SUG-10856), Taxi lists each
// entry for the person to type into the agency's own fill-in forms, as for Revenu Québec. North Carolina (SUG-7136):
// 17 NCAC 01C .0601 binds "Any person who reproduces a form of the Department for use by a taxpayer" (SUG-10763 §1.1).
// The list's machinery (SUG-10860) builds on this file; Massachusetts and Minnesota join it with their builds.
export const LISTED = {
  NC: "Until the North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ncdor.gov, then print, sign and mail those forms, not Taxi's list.",
} as const;

/** The years whose rules have each listed state's entry: North Carolina's in 2026 only (rules/us/2026/states/nc/). */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {
  NC: [2026],
};

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

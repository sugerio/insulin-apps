// The sentence on a state's return whose forms Taxi lists instead of filling in, as each state's entry says it (Chengjun
// Yuan's decision on SUG-10770, card c2f39cee): until the agency answers Taxi's letter (SUG-10856), Taxi lists each
// entry for the person to type into the agency's own fill-in forms, as for Revenu Québec. North Carolina (SUG-7136):
// 17 NCAC 01C .0601 binds "Any person who reproduces a form of the Department for use by a taxpayer" (SUG-10763 §1.1).
// Massachusetts (SUG-9753; SUG-10763 §3.1): TIR 21-9 and the Handbook for Reproduction of DOR Forms, §3, reach any
// software, and say the Department may reject a return produced by software.
// The list's machinery (SUG-10860) builds on this file; Minnesota joins it with its build.
export const LISTED = {
  NC: "Until the North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ncdor.gov, then print, sign and mail those forms, not Taxi's list.",
  MA: "Until the Massachusetts Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from mass.gov, then print, sign and mail those forms, not Taxi's list.",
} as const;

/** The years whose rules have each listed state's entry: North Carolina's and Massachusetts's in 2026 only (rules/us/2026/states/nc/, ma/). */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {
  NC: [2026],
  MA: [2026],
};

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

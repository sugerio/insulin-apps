// The sentence on a state's return whose forms Taxi lists instead of filling in (Chengjun Yuan's decision on SUG-10770,
// 2026-12-26, card c2f39cee): where an agency's rule reaches any software, or says it may reject a return produced by
// software, Taxi doesn't draw on its form until the agency answers Taxi's letter (SUG-10856), and lists each entry for
// the person to type into the agency's own fill-in forms, as for Revenu Québec. Massachusetts (SUG-10763 §3.1): TIR 21-9
// and the Handbook for Reproduction of DOR Forms, §3. Built as state-caution.ts is; SUG-10860, the list's machinery,
// adds the states it lists for, and each state's build its own.
export const LISTED = {
  MA: "Until the Massachusetts Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from mass.gov, then print, sign and mail those forms, not Taxi's list.",
} as const;

/** The years whose rules have each state's entry: Massachusetts's in 2026 only (rules/us/2026/states/ma/). */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {
  MA: [2026],
};

/** What every state's list sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

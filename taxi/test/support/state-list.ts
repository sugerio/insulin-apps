// The sentence on the return of a state whose forms Taxi lists for the person to type into the agency's own fill-in
// forms, and never draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770; engine/rules.ts LISTED_AGENCIES): the
// last sentence of the state's `finish`, and once in its `mail`, in each year that prepares it, built as
// state-caution.ts is. North Carolina's, Massachusetts's and Minnesota's builds each add their state here, with the
// sentence `listed` gives: none prepares its 2026 return yet.

/** The sentence for an agency, by its name and its site: "the North Carolina Department of Revenue", "ncdor.gov". */
export const listed = (agency: string, site: string) =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ${site}, then print, sign and mail those forms, not Taxi's list.`;

/** Each listed state's sentence, by its code. */
export const LISTED: Record<string, string> = {};

/** The years whose rules prepare each listed state's return. */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {};

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "Taxi lists each entry instead";

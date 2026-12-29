// The sentence on the return of a state whose forms Taxi lists for the person to type into the agency's own fill-in
// forms, and never draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770, card c2f39cee; engine/rules.ts
// LISTED_AGENCIES): the last sentence of the state's `finish`, and of its `mail`, in each year that prepares it, built as
// state-caution.ts is. Until the agency answers Taxi's letter (SUG-10856), Taxi lists each entry for the person to type
// into the agency's own fill-in forms, as for Revenu Québec. North Carolina (SUG-7136): 17 NCAC 01C .0601 binds "Any
// person who reproduces a form of the Department for use by a taxpayer" (SUG-10763 §1.1). Massachusetts (SUG-9753;
// SUG-10763 §3.1): TIR 21-9 and the Handbook for Reproduction of DOR Forms, §3, reach any software, and say the
// Department may reject a return produced by software. Minnesota (SUG-6875; SUG-10763 §11.1): DOR's Software Providers page
// asks a provider of tax preparation software for Individual Income Tax to submit a Letter of Intent to register it.
// West Virginia (SUG-12290; SUG-11021 §9.1): the Tax Division's Substitute Tax Form Requirements say "All software
// developers must receive approval by the Tax Division", and its forms have no fill-in fields, so its entries are written
// by hand on them (`listedByHand`), and the sentence names the agency by its own noun (Taxi Lead's change of 2026-12-29:
// "Department" by default, so North Carolina's and Massachusetts's words don't change).

/**
 * The sentence for an agency, by its name and its site: "the North Carolina Department of Revenue", "ncdor.gov"; and the
 * noun its forms are named by, the Department's unless said.
 */
export const listed = (agency: string, site: string, noun = "Department") =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the ${noun}'s own fill-in forms from ${site}, then print, sign and mail those forms, not Taxi's list.`;

/**
 * The sentence for an agency whose forms the person writes the entries on by hand (`entry: "hand"`, its forms having no
 * fill-in fields), with how its forms ask them written: "the West Virginia Tax Division", "tax.wv.gov", "Tax Division",
 * "in black ink and capital letters".
 */
export const listedByHand = (agency: string, site: string, noun: string, how: string) =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: write them on the ${noun}'s own forms from ${site}, ${how}, then sign and mail those forms, not Taxi's list.`;

/** Each listed state's sentence, by its code. */
export const LISTED = {
  NC: listed("the North Carolina Department of Revenue", "ncdor.gov"),
  MA: listed("the Massachusetts Department of Revenue", "mass.gov"),
  MN: listed("the Minnesota Department of Revenue", "revenue.state.mn.us"),
  WV: listedByHand("the West Virginia Tax Division", "tax.wv.gov", "Tax Division", "in black ink and capital letters"),
} as const;

/** The years whose rules have each listed state's entry: North Carolina's, Massachusetts's, Minnesota's and West Virginia's in 2026 only (rules/us/2026/states/nc/, ma/, mn/, wv/). */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {
  NC: [2026],
  MA: [2026],
  MN: [2026],
  WV: [2026],
};

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

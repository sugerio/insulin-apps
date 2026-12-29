// The sentence on the return of a state whose forms Taxi lists for the person to type into the agency's own fill-in
// forms, and never draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770, card c2f39cee; engine/rules.ts
// LISTED_AGENCIES): the last sentence of the state's `finish`, and of its `mail`, in each year that prepares it, built as
// state-caution.ts is. Until the agency answers Taxi's letter (SUG-10856), Taxi lists each entry for the person to type
// into the agency's own fill-in forms, as for Revenu Québec. North Carolina (SUG-7136): 17 NCAC 01C .0601 binds "Any
// person who reproduces a form of the Department for use by a taxpayer" (SUG-10763 §1.1). Massachusetts (SUG-9753;
// SUG-10763 §3.1): TIR 21-9 and the Handbook for Reproduction of DOR Forms, §3, reach any software, and say the
// Department may reject a return produced by software. Minnesota (SUG-6875; SUG-10763 §11.1): DOR's Software Providers page
// asks a provider of tax preparation software for Individual Income Tax to submit a Letter of Intent to register it.
// Missouri (SUG-12187; SUG-9745 §9.1): Form 5629 makes every developer that reproduces its forms register (Form 4349)
// and put its own NACTP vendor code in the barcode.

/** The sentence for an agency, by its name and its site: "the North Carolina Department of Revenue", "ncdor.gov". */
export const listed = (agency: string, site: string) =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ${site}, then print, sign and mail those forms, not Taxi's list.`;

/** Each listed state's sentence, by its code. */
export const LISTED = {
  NC: listed("the North Carolina Department of Revenue", "ncdor.gov"),
  MA: listed("the Massachusetts Department of Revenue", "mass.gov"),
  MN: listed("the Minnesota Department of Revenue", "revenue.state.mn.us"),
  MO: listed("the Missouri Department of Revenue", "dor.mo.gov"),
} as const;

/** The years whose rules have each listed state's entry: North Carolina's, Massachusetts's, Minnesota's and Missouri's in 2026 only (rules/us/2026/states/nc/, ma/, mn/, mo/). */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {
  NC: [2026],
  MA: [2026],
  MN: [2026],
  MO: [2026],
};

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

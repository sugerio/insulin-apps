// The sentence on the return of a state whose forms Taxi lists for the person to type into the agency's own fill-in
// forms, and never draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770, card c2f39cee; engine/rules.ts
// LISTED_AGENCIES): the last sentence of the state's `finish`, and of its `mail`, in each year that prepares it, built as
// state-caution.ts is. Until the agency answers Taxi's letter (SUG-10856), Taxi lists each entry for the person to type
// into the agency's own fill-in forms, as for Revenu Québec. North Carolina (SUG-7136): 17 NCAC 01C .0601 binds "Any
// person who reproduces a form of the Department for use by a taxpayer" (SUG-10763 §1.1). Massachusetts (SUG-9753;
// SUG-10763 §3.1): TIR 21-9 and the Handbook for Reproduction of DOR Forms, §3, reach any software, and say the
// Department may reject a return produced by software. Minnesota (SUG-6875; SUG-10763 §11.1): DOR's Software Providers page
// asks a provider of tax preparation software for Individual Income Tax to submit a Letter of Intent to register it.
// Rhode Island (SUG-12291; SUG-11024 §9.1): the Division of Taxation's Form Specifications bind software developers, and
// say forms that don't follow them "may" be "rejected by the Rhode Island Division of Taxation"; its sentence names the
// Division's fill-in forms, not the Department's.

/**
 * The sentence for an agency, by its name and its site: "the North Carolina Department of Revenue", "ncdor.gov"; and the
 * word its forms are named by, "Department" unless the agency is another ("Division": the Rhode Island Division of Taxation).
 */
export const listed = (agency: string, site: string, word = "Department") =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the ${word}'s own fill-in forms from ${site}, then print, sign and mail those forms, not Taxi's list.`;

/** Each listed state's sentence, by its code. */
export const LISTED = {
  NC: listed("the North Carolina Department of Revenue", "ncdor.gov"),
  MA: listed("the Massachusetts Department of Revenue", "mass.gov"),
  MN: listed("the Minnesota Department of Revenue", "revenue.state.mn.us"),
  RI: listed("the Rhode Island Division of Taxation", "tax.ri.gov", "Division"),
} as const;

/**
 * The years whose rules have each listed state's entry: North Carolina's, Massachusetts's, Minnesota's and Rhode Island's in
 * 2026 only (rules/us/2026/states/nc/, ma/, mn/, ri/).
 */
export const LISTED_YEARS: Record<keyof typeof LISTED, readonly number[]> = {
  NC: [2026],
  MA: [2026],
  MN: [2026],
  RI: [2026],
};

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

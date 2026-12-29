import { STATES } from "./state-fixtures.ts";

// The sentence on the return of a state whose forms Taxi lists for the person to type into the agency's own fill-in
// forms, and never draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770, card c2f39cee; engine/rules.ts
// LISTED_AGENCIES): the last sentence of the state's `finish`, and of its `mail`, in each year that prepares it, built as
// state-caution.ts is. Until the agency answers Taxi's letter (SUG-10856), Taxi lists each entry for the person to type
// into the agency's own fill-in forms, as for Revenu Québec. Each listed state's agency and site, and why, are in its
// fixture (test/support/states/<code>.ts), as `listed`. Connecticut (SUG-12276; SUG-9749 §9.1): its forms aren't fill-in
// forms, so its entries are written by hand (`entry: "hand"` in its fixture, `listedByHand`).

/** The sentence for an agency, by its name and its site: "the North Carolina Department of Revenue", "ncdor.gov". */
export const listed = (agency: string, site: string) =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ${site}, then print, sign and mail those forms, not Taxi's list.`;

/** The sentence for an agency whose forms are written by hand, printed (Connecticut's, which aren't fill-in forms). */
export const listedByHand = (agency: string, site: string) =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: write them in blue or black ink on the Department's own forms, printed from ${site}, then sign and mail those forms, not Taxi's list.`;

/** Each listed state's sentence, by its code. */
export const LISTED: Readonly<Record<string, string>> = Object.fromEntries(
  STATES.flatMap((state) => (state.listed ? [[state.code, (state.listed.entry === "hand" ? listedByHand : listed)(state.listed.agency, state.listed.site)]] : [])),
);

/** The years whose rules have each listed state's entry, by its code. */
export const LISTED_YEARS: Readonly<Record<string, readonly number[]>> = Object.fromEntries(STATES.flatMap((state) => (state.listed ? [[state.code, state.years]] : [])));

/** A listed state's sentence, by its code: a state Taxi doesn't list fails here. */
export function listedOf(code: string): string {
  const sentence = LISTED[code];
  if (sentence === undefined) throw new Error(`No listed agency for ${code}: its fixture (test/support/states/${code.toLowerCase()}.ts) gives none, or there is none`);
  return sentence;
}

/** What every listed state's sentence says, whichever the agency. */
export const ANY_LISTED = "says whether its rules for tax software let Taxi fill in its forms";

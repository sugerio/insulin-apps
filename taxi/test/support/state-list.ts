import { STATES, type StateFixture } from "./state-fixtures.ts";

// The sentence on the return of a state whose forms Taxi lists for the person to type into the agency's own fill-in
// forms, and never draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770, card c2f39cee; engine/rules.ts
// LISTED_AGENCIES): the last sentence of the state's `finish`, and of its `mail`, in each year that prepares it, built as
// state-caution.ts is. Until the agency answers Taxi's letter (SUG-10856), Taxi lists each entry for the person to type
// into the agency's own fill-in forms, as for Revenu Québec, or to write on its forms by hand where they have no fill-in
// fields (West Virginia's, and Connecticut's: SUG-12276, SUG-9749 §9.1). Each listed state's agency and site, and why,
// are in its fixture (test/support/states/<code>.ts), as `listed`.

/**
 * The sentence for an agency, by its name and its site: "the North Carolina Department of Revenue", "ncdor.gov"; and the
 * noun its forms are named by, the Department's unless said (Taxi Lead's change of 2026-12-29 on SUG-12290, so North
 * Carolina's and Massachusetts's words don't change; "Commission": the Utah State Tax Commission's).
 */
export const listed = (agency: string, site: string, noun = "Department") =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the ${noun}'s own fill-in forms from ${site}, then print, sign and mail those forms, not Taxi's list.`;

/**
 * The sentence for an agency whose forms the person writes the entries on by hand (`entry: "hand"`, its forms having no
 * fill-in fields), with how its forms ask them written: "the West Virginia Tax Division", "tax.wv.gov", "Tax Division",
 * "in black ink and capital letters" (SUG-11021 §9.1.4, SUG-12290). Where its sentence says its forms are printed from
 * its site (`printed`, Connecticut's: SUG-9749 §9.1.4), how comes first: "write them in blue or black ink on the
 * Department's own forms, printed from portal.ct.gov". One helper for both, each state's sentence as it was (Taxi Lead
 * on SUG-12290).
 */
export const listedByHand = (agency: string, site: string, noun: string, how: string, printed = false) =>
  `Until ${agency} says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: ${printed ? `write them ${how} on the ${noun}'s own forms, printed from ${site}` : `write them on the ${noun}'s own forms from ${site}, ${how}`}, then sign and mail those forms, not Taxi's list.`;

/** A listed state's sentence, from its fixture's `listed`: to type into the agency's fill-in forms, or to write by hand. */
const sentenceOf = ({ agency, site, noun, hand, printed }: NonNullable<StateFixture["listed"]>) =>
  hand === undefined ? listed(agency, site, noun) : listedByHand(agency, site, noun ?? "Department", hand, printed);

/** Each listed state's sentence, by its code. */
export const LISTED: Readonly<Record<string, string>> = Object.fromEntries(STATES.flatMap((state) => (state.listed ? [[state.code, sentenceOf(state.listed)]] : [])));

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

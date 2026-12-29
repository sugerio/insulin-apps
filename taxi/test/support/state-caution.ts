import { STATES } from "./state-fixtures.ts";

// The caution on a state's return, as each state's entry says it (Chengjun Yuan's decision on SUG-4203, 2026-12-22):
// each agency approves the forms software prints, and hasn't said whether its own form filled in by Taxi needs that
// approval. Each state's caution, and why, is in its fixture (test/support/states/<code>.ts); a state whose rules exempt
// a copy of its public form, or whose forms Taxi lists (test/support/state-list.ts), has none.

/** Each state's caution, by its code. */
export const CAUTIONS: Readonly<Record<string, string>> = Object.fromEntries(STATES.flatMap((state) => (state.caution ? [[state.code, state.caution]] : [])));

/** The years whose rules have each state's entry, by its code, for the states with a caution. */
export const CAUTION_YEARS: Readonly<Record<string, readonly number[]>> = Object.fromEntries(STATES.flatMap((state) => (state.caution ? [[state.code, state.years]] : [])));

/** A state's caution, by its code: a state without one fails here. */
export function cautionOf(code: string): string {
  const caution = CAUTIONS[code];
  if (caution === undefined) throw new Error(`No caution for ${code}: its fixture (test/support/states/${code.toLowerCase()}.ts) gives none, or there is none`);
  return caution;
}

/** What every caution says, whichever the agency. */
export const ANY_CAUTION = "hasn't confirmed whether a return printed this way";

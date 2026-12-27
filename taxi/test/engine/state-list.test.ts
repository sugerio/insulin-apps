import { describe, expect, it } from "vitest";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION } from "../support/state-caution.ts";
import { ANY_LISTED, LISTED, LISTED_YEARS } from "../support/state-list.ts";

// The sentence on a state's return whose forms Taxi lists instead of filling in (test/support/state-list.ts):
// Massachusetts's (SUG-9753; Chengjun Yuan's decision on SUG-10770). Each such state's entry says it once in Finish's
// text (`finish`, its last sentence) and once on the worksheet (`mail`, said once for a return alone or joint), in every
// year that prepares it, and doesn't say the caution of a state whose forms Taxi fills in (state-caution.ts). No other
// state's text, and no other text of these states, says it.

const count = (text: string | undefined, part: string) => (text ?? "").split(part).length - 1;

describe("the list's sentence on a state's return", () => {
  for (const year of [2025, 2026]) {
    const rules = rulesFor("us", year)!;
    for (const [code, sentence] of Object.entries(LISTED)) {
      if (!LISTED_YEARS[code as keyof typeof LISTED].includes(year)) continue;
      it(`is in ${code}'s ${year} entry once on Finish and once on the worksheet, and the caution isn't`, () => {
        // A year that should have the state's entry and doesn't fails here, rather than being left out.
        const state = rules.states.find((each) => each.code === code);
        expect(state, `${code} ${year}`).toBeDefined();
        expect(count(state!.finish, sentence)).toBe(1);
        expect(count(state!.mail, sentence)).toBe(1);
        expect(state!.finish.trimEnd().endsWith(sentence), `${code} finish`).toBe(true);
        for (const text of [state!.finish, state!.mail]) expect(count(text, ANY_CAUTION), code).toBe(0);
        // Nowhere else the worksheet or Finish says of it, so it shows once per agency.
        for (const text of [state!.toDo.alone, state!.toDo.joint, state!.disclosures, ...state!.notes.map((note) => note.text)]) {
          expect(count(text, ANY_LISTED)).toBe(0);
          expect(count(text, ANY_CAUTION)).toBe(0);
        }
      });
    }

    it(`is in no other state's ${year} entry, and in nothing else of the year`, () => {
      const others = rules.states.filter((each) => !LISTED_YEARS[each.code as keyof typeof LISTED]?.includes(year));
      for (const state of others) {
        for (const text of [state.finish, state.mail, state.toDo.alone, state.toDo.joint, state.disclosures, ...state.notes.map((note) => note.text)]) {
          expect(count(text, ANY_LISTED), state.code).toBe(0);
        }
      }
      for (const note of rules.notes) expect(count(note.text, ANY_LISTED), note.id).toBe(0);
      for (const form of rules.forms.values()) expect(count(form.title, ANY_LISTED), form.id).toBe(0);
    });
  }
});

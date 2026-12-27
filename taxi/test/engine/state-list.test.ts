import { describe, expect, it } from "vitest";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION } from "../support/state-caution.ts";
import { ANY_LISTED, LISTED, LISTED_YEARS } from "../support/state-list.ts";

// The sentence on a state's return whose forms Taxi lists instead of filling in (test/support/state-list.ts): North
// Carolina's (SUG-7136) and Massachusetts's (SUG-9753), Chengjun Yuan's decision on SUG-10770. Each listed state's entry
// says it once in Finish's text (`finish`) and once on the worksheet (`mail`, said once for a return alone or joint), as
// its last sentence, in every year that prepares it: each in its 2026 folder (rules/us/2026/states/nc/, ma/). No other state's text, and no
// other text of these states, says it, and a listed state's entry has no caution (test/support/state-caution.ts): its
// forms aren't filled in.

const count = (text: string | undefined, part: string) => (text ?? "").split(part).length - 1;

describe("the sentence on a listed state's return", () => {
  for (const year of [2025, 2026]) {
    const rules = rulesFor("us", year)!;
    for (const [code, sentence] of Object.entries(LISTED)) {
      if (!LISTED_YEARS[code as keyof typeof LISTED].includes(year)) continue;
      it(`is in ${code}'s ${year} entry once on Finish and once on the worksheet, as their last sentence`, () => {
        const state = rules.states.find((each) => each.code === code);
        expect(state, `${code} ${year}`).toBeDefined();
        expect(count(state!.finish, sentence)).toBe(1);
        expect(count(state!.mail, sentence)).toBe(1);
        expect(state!.finish.trimEnd().endsWith(sentence), `${code} finish`).toBe(true);
        expect(state!.mail.trimEnd().endsWith(sentence), `${code} mail`).toBe(true);
        for (const text of [state!.toDo.alone, state!.toDo.joint, state!.disclosures, ...state!.notes.map((note) => note.text)]) {
          expect(count(text, ANY_LISTED)).toBe(0);
          expect(count(text, ANY_CAUTION)).toBe(0);
        }
        // Not the caution of a state whose forms Taxi fills in.
        for (const text of [state!.finish, state!.mail]) expect(count(text, ANY_CAUTION)).toBe(0);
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

  it("is on no form a listed state's year prints: its forms aren't out, and Taxi won't fill them in", () => {
    const rules = rulesFor("us", 2026)!;
    for (const code of Object.keys(LISTED)) {
      const state = rules.states.find((each) => each.code === code)!;
      const host = (url: string) => new URL(url).hostname;
      expect([...rules.forms.values()].filter((form) => host(form.url) === state.site || host(form.url).endsWith(`.${state.site}`)).map((form) => form.id)).toEqual([]);
    }
  });
});

import { describe, expect, it } from "vitest";
import { LISTED_AGENCIES } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION } from "../support/state-caution.ts";
import { ANY_LISTED, LISTED, LISTED_YEARS, listed, listedByHand } from "../support/state-list.ts";

// The sentence on the return of a state whose forms Taxi lists (test/support/state-list.ts): North Carolina's (SUG-7136)
// and Massachusetts's (SUG-9753), Chengjun Yuan's decision on SUG-10770. Each listed state's entry says it once in
// Finish's text (`finish`) and once on the worksheet (`mail`, said once for a return alone or joint), as its last
// sentence, in every year that prepares it: each in its 2026 folder (rules/us/2026/states/nc/, ma/). No other state's
// text, and no other text of these states, says it, and a listed state's entry has no caution
// (test/support/state-caution.ts): its forms aren't filled in. Connecticut's (SUG-12276) is in its 2026 folder too
// (rules/us/2026/states/ct/), its entries written by hand. Minnesota's build adds its state.

const count = (text: string | undefined, part: string) => (text ?? "").split(part).length - 1;

describe("the sentence on a listed state's return", () => {
  it("is the same for each agency but for its name and site", () => {
    expect(listed("the North Carolina Department of Revenue", "ncdor.gov")).toBe(
      "Until the North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ncdor.gov, then print, sign and mail those forms, not Taxi's list.",
    );
    expect(listed("the Minnesota Department of Revenue", "revenue.state.mn.us")).toContain(ANY_LISTED);
  });

  it("is written by hand for an agency whose forms aren't fill-in forms (Connecticut's, SUG-9749 §9.1.4)", () => {
    expect(listedByHand("the Connecticut Department of Revenue Services", "portal.ct.gov")).toBe(
      "Until the Connecticut Department of Revenue Services says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: write them in blue or black ink on the Department's own forms, printed from portal.ct.gov, then sign and mail those forms, not Taxi's list.",
    );
    expect(LISTED.CT).toContain(ANY_LISTED);
    expect(LISTED_AGENCIES.find((agency) => agency.state === "CT")?.entry).toBe("hand");
  });

  it("is said only of a state whose agency's forms Taxi lists (engine/rules.ts LISTED_AGENCIES)", () => {
    const states = LISTED_AGENCIES.flatMap((agency) => (agency.state ? [agency.state] : []));
    for (const code of Object.keys(LISTED)) {
      expect(states, code).toContain(code);
      expect(LISTED_YEARS[code as keyof typeof LISTED].length, code).toBeGreaterThan(0);
    }
  });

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

  // Connecticut's 2026 forms are out (SUG-12276): a listed state's form in its year's rules is listed (byHand), never
  // drawn on; North Carolina's and Massachusetts's aren't out.
  it("is said of every form a listed state's year has: each is listed (byHand), never drawn on", () => {
    const rules = rulesFor("us", 2026)!;
    const host = (url: string) => new URL(url).hostname;
    const formsOf = (code: string) => {
      const state = rules.states.find((each) => each.code === code)!;
      return [...rules.forms.values()].filter((form) => host(form.url) === state.site || host(form.url).endsWith(`.${state.site}`));
    };
    for (const code of Object.keys(LISTED)) for (const form of formsOf(code)) expect(form.byHand, `${code} ${form.id}`).toBeDefined();
    expect(formsOf("CT").map((form) => form.id)).toEqual(["CT1040", "CTEITC", "CTDEP"]);
    expect(formsOf("NC")).toEqual([]);
    expect(formsOf("MA")).toEqual([]);
  });
});

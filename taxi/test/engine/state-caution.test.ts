import { describe, expect, it } from "vitest";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION, CAUTIONS } from "../support/state-caution.ts";

// The caution on California's and New York's returns (test/support/state-caution.ts, SUG-8457). Each state's entry says
// it once in Finish's text (`finish`) and once on the worksheet (`mail`, said once for a return alone or joint), in every
// year that prepares it: 2025's entries (rules/us/2025/states.yaml), and 2026's own folders (rules/us/2026/states/ca/,
// states/ny/), which replace them. No other state's text, and no other text of these states, says it.

const count = (text: string | undefined, part: string) => (text ?? "").split(part).length - 1;

describe("the caution on California's and New York's returns", () => {
  for (const year of [2025, 2026]) {
    const rules = rulesFor("us", year)!;
    for (const [code, caution] of Object.entries(CAUTIONS)) {
      it(`is in ${code}'s ${year} entry once on Finish and once on the worksheet`, () => {
        const state = rules.states.find((each) => each.code === code)!;
        expect(state, `${code} ${year}`).toBeDefined();
        expect(count(state.finish, caution)).toBe(1);
        expect(count(state.mail, caution)).toBe(1);
        // Nowhere else the worksheet or Finish says of it, so it shows once per agency.
        for (const text of [state.toDo.alone, state.toDo.joint, state.disclosures, ...state.notes.map((note) => note.text)]) {
          expect(count(text, ANY_CAUTION)).toBe(0);
        }
      });
    }

    it(`is in no other state's ${year} entry, and in nothing else of the year`, () => {
      const others = rules.states.filter((each) => !(each.code in CAUTIONS));
      // 2026 has states of its own (Ohio, Pennsylvania, Virginia, and each one added later) to check against.
      if (year === 2026) expect(others.length).toBeGreaterThan(0);
      for (const state of others) {
        for (const text of [state.finish, state.mail, state.toDo.alone, state.toDo.joint, state.disclosures, ...state.notes.map((note) => note.text)]) {
          expect(count(text, "hasn't confirmed whether"), state.code).toBe(0);
        }
      }
      // Not the federal return's notes, nor the year's forms.
      for (const note of rules.notes) expect(count(note.text, "hasn't confirmed whether"), note.id).toBe(0);
      for (const form of rules.forms.values()) expect(count(form.title, "hasn't confirmed whether"), form.id).toBe(0);
    });
  }

  it("is in no Canadian year's rules, which prepare no state's return", () => {
    for (const year of [2025, 2026]) expect(rulesFor("ca", year)!.states).toEqual([]);
  });
});

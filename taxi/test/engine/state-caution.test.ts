import { describe, expect, it } from "vitest";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION, CAUTION_YEARS, CAUTIONS } from "../support/state-caution.ts";

// The caution on a state's return (test/support/state-caution.ts): California's and New York's (SUG-8457), and
// Virginia's, Ohio's and Pennsylvania's (SUG-10757), Georgia's (SUG-7137), New Jersey's (SUG-9752), Arizona's
// (SUG-6859), Colorado's (SUG-10770) and Wisconsin's (SUG-10763 §10.1). Each state's entry says it once in Finish's text
// (`finish`) and once on the worksheet (`mail`, said once for a return alone or joint), in every year that prepares it:
// California's and New York's in 2025's entries (rules/us/2025/states.yaml) and in 2026's own folders
// (rules/us/2026/states/ca/, states/ny/), which replace them; Virginia's, Ohio's, Pennsylvania's, Georgia's, New
// Jersey's, Arizona's, Colorado's and Wisconsin's in their 2026 folders (states/va/, oh/, pa/, ga/, nj/, az/, co/, wi/).
// No other state's text, and no other text of these states, says it.

const count = (text: string | undefined, part: string) => (text ?? "").split(part).length - 1;

describe("the caution on a state's return", () => {
  for (const year of [2025, 2026]) {
    const rules = rulesFor("us", year)!;
    for (const [code, caution] of Object.entries(CAUTIONS)) {
      if (!CAUTION_YEARS[code as keyof typeof CAUTIONS].includes(year)) continue;
      it(`is in ${code}'s ${year} entry once on Finish and once on the worksheet`, () => {
        // A year that should have the state's entry and doesn't fails here, rather than being left out.
        const state = rules.states.find((each) => each.code === code);
        expect(state, `${code} ${year}`).toBeDefined();
        expect(count(state!.finish, caution)).toBe(1);
        expect(count(state!.mail, caution)).toBe(1);
        // Its last sentence, in both.
        expect(state!.finish.trimEnd().endsWith(caution), `${code} finish`).toBe(true);
        expect(state!.mail.trimEnd().endsWith(caution), `${code} mail`).toBe(true);
        // Nowhere else the worksheet or Finish says of it, so it shows once per agency.
        for (const text of [state!.toDo.alone, state!.toDo.joint, state!.disclosures, ...state!.notes.map((note) => note.text)]) {
          expect(count(text, ANY_CAUTION)).toBe(0);
        }
      });
    }

    it(`is in no other state's ${year} entry, and in nothing else of the year`, () => {
      // Every state of the year without a caution (none in 2026 until Illinois's folder, which gets none, SUG-7133; nor
      // does Iowa's, SUG-11015).
      const others = rules.states.filter((each) => !CAUTION_YEARS[each.code as keyof typeof CAUTIONS]?.includes(year));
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

  // Iowa's return prints on the Department's own IA 1040, which Iowa Administrative Code 701—8.3(2)(a) lets be used
  // without its approval (SUG-11015 §9.1): its entry is there, and says no caution.
  it("is in neither Finish's text nor the worksheet's of Iowa's 2026 entry", () => {
    const iowa = rulesFor("us", 2026)!.states.find((each) => each.code === "IA");
    expect(iowa).toBeDefined();
    expect(Object.keys(CAUTIONS)).not.toContain("IA");
    for (const text of [iowa!.finish, iowa!.mail, iowa!.toDo.alone, iowa!.toDo.joint, iowa!.disclosures]) expect(count(text, ANY_CAUTION)).toBe(0);
  });

  it("is in no Canadian year's rules, which prepare no state's return", () => {
    for (const year of [2025, 2026]) expect(rulesFor("ca", year)!.states).toEqual([]);
  });
});

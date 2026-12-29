import { describe, expect, it } from "vitest";
import { LISTED_AGENCIES } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION } from "../support/state-caution.ts";
import { ANY_LISTED, LISTED, LISTED_YEARS, listed } from "../support/state-list.ts";

// The sentence on the return of a state whose forms Taxi lists (test/support/state-list.ts): North Carolina's (SUG-7136),
// Massachusetts's (SUG-9753), Minnesota's (SUG-6875) and Delaware's (SUG-12300; SUG-11026 §9.1), Chengjun Yuan's decision
// on SUG-10770. Each listed state's entry says it once in Finish's text (`finish`) and once on the worksheet (`mail`, said
// once for a return alone or joint), as its last sentence, in every year that prepares it: each in its 2026 folder
// (rules/us/2026/states/nc/, ma/, mn/, de/). No other state's text, and no other text of these states, says it, and a
// listed state's entry has no caution (test/support/state-caution.ts): its forms aren't filled in.

const count = (text: string | undefined, part: string) => (text ?? "").split(part).length - 1;

describe("the sentence on a listed state's return", () => {
  it("is the same for each agency but for its name, its site and its own noun (the Department's, or Delaware's Division's)", () => {
    expect(listed("the North Carolina Department of Revenue", "ncdor.gov")).toBe(
      "Until the North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ncdor.gov, then print, sign and mail those forms, not Taxi's list.",
    );
    expect(listed("the Minnesota Department of Revenue", "revenue.state.mn.us")).toContain(ANY_LISTED);
    // Delaware's agency is a Division (SUG-11026 §9.1.2): its sentence names the Division's own fill-in forms.
    expect(LISTED.DE).toBe(
      "Until the Delaware Division of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Division's own fill-in forms from revenue.delaware.gov, then print, sign and mail those forms, not Taxi's list.",
    );
    expect(LISTED.DE).toContain(ANY_LISTED);
    expect(LISTED.DE).not.toContain("Department");
    // The Departments' keep theirs.
    for (const code of ["NC", "MA", "MN"] as const) {
      expect(LISTED[code], code).toContain("type them into the Department's own fill-in forms from ");
      expect(LISTED[code], code).not.toContain("Division");
    }
  });

  it("is said only of a state whose agency's forms Taxi lists (engine/rules.ts LISTED_AGENCIES), and of each such state", () => {
    const states = LISTED_AGENCIES.flatMap((agency) => (agency.state ? [agency.state] : []));
    for (const code of Object.keys(LISTED)) {
      expect(states, code).toContain(code);
      expect(LISTED_YEARS[code as keyof typeof LISTED].length, code).toBeGreaterThan(0);
    }
    expect(Object.keys(LISTED).sort()).toEqual([...states].sort());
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

  // Minnesota's 2026 forms are out (SUG-6875): a listed state's form in its year's rules is listed, never printed (F10 on
  // SUG-10860's #166). A form is its agency's by the agency's host (LISTED_AGENCIES), which the site its entry names is on:
  // Delaware's site is revenue.delaware.gov, its forms are on revenuefiles.delaware.gov (SUG-11026 §9).
  it("is said of every form a listed state's year has: each is listed (byHand), never drawn on", () => {
    const rules = rulesFor("us", 2026)!;
    const onHost = (url: string, host: string) => new URL(url).hostname === host || new URL(url).hostname.endsWith(`.${host}`);
    for (const code of Object.keys(LISTED)) {
      const { host } = LISTED_AGENCIES.find((agency) => agency.state === code)!;
      const state = rules.states.find((each) => each.code === code);
      expect(state, code).toBeDefined();
      expect(onHost(`https://${state!.site}/`, host), `${code} ${state!.site}`).toBe(true);
      for (const form of [...rules.forms.values()].filter((each) => onHost(each.url, host))) {
        expect(form.byHand, `${code} ${form.id}`).toBeDefined();
      }
    }
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("revenue.state.mn.us")).length).toBe(19);
  });
});

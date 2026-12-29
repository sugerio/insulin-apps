import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { RULES_ROOT } from "../../scripts/rules-source.ts";
import { DOCS_SLOTS, docsOrder, docsPlaced, FIXTURE_FILES, STATES, stateAlwaysZero, stateFolders } from "../support/state-fixtures.ts";

// Each US state whose return Taxi prepares has a fixture of its own (test/support/states/<code>.ts), from which the
// shared tests build their lists of the states (test/support/state-fixtures.ts), and no other state has one: a state's
// build adds its fixture with its rules folder, and edits no shared test but, for a state printed on its own forms,
// docs.test.tsx's test of the forms route (SUG-11885, taxi/AGENTS.md).

/** The US years whose rules are compiled, each a folder of rules/us/. */
const YEARS = readdirSync(join(RULES_ROOT, "us"))
  .filter((name) => /^\d{4}$/.test(name))
  .map(Number)
  .sort((a, b) => a - b);

/** The codes of the states with an entry in a year's rules. */
const entries = (year: number) => rulesFor("us", year)!.states.map((state) => state.code);

const sorted = (codes: Iterable<string>) => [...codes].sort();

/** The lines a state's rules files define (each a key of their YAML, `  SC1040.7:`): its folders', and its fixture's `files`. */
function ownLines(code: string): Set<string> {
  const files = [
    ...YEARS.flatMap((year) => {
      const folder = join(RULES_ROOT, "us", String(year), "states", code.toLowerCase());
      return stateFolders(year).includes(code) ? readdirSync(folder).filter((name) => name.endsWith(".yaml")).map((name) => join(folder, name)) : [];
    }),
    ...(STATES.find((state) => state.code === code)?.files ?? []).map((file) => join(RULES_ROOT, file)),
  ];
  const lines = new Set<string>();
  for (const file of files) for (const [, id] of readFileSync(file, "utf8").matchAll(/^ {2}["']?([A-Za-z][A-Za-z0-9]*\.[A-Za-z0-9.]+)["']?:/gm)) lines.add(id!);
  return lines;
}

describe("the states' fixtures", () => {
  it("are one file a state, named for its code", () => {
    expect(FIXTURE_FILES.size).toBeGreaterThan(0);
    for (const [file, fixture] of FIXTURE_FILES) expect(file, fixture.code).toBe(fixture.code.toLowerCase());
    expect(new Set(STATES.map((state) => state.code)).size).toBe(STATES.length);
  });

  it("are there for every state with a folder in a year's rules, or an entry, and for no other state", () => {
    expect(YEARS).toEqual(expect.arrayContaining([2025, 2026]));
    const prepared = new Set(YEARS.flatMap((year) => [...stateFolders(year), ...entries(year)]));
    expect(sorted(STATES.map((state) => state.code))).toEqual(sorted(prepared));
  });

  it("name every year whose rules have the state's entry, and no other", () => {
    for (const state of STATES) expect([...state.years].sort((a, b) => a - b), state.code).toEqual(YEARS.filter((year) => entries(year).includes(state.code)));
  });

  it("give a state the caution on its return or the agency whose forms Taxi lists, never both", () => {
    for (const state of STATES) expect(Boolean(state.caution) && Boolean(state.listed), state.code).toBe(false);
  });

  // The tests read the order the states' docs files ask by themselves (docsPlaced), not with the app's parser, whose lists
  // they check: it is the order the app's Docs place the states in.
  it.each([...DOCS_SLOTS, "approvalAgencies"])("read the states of the Docs' list %s in the order the app's Docs place them", (slot) => {
    expect(docsPlaced(slot)).toEqual(docsOrder(slot));
  });

  // A slot of the Docs whose list test/web/docs.test.tsx checks has a state's item in its fixture exactly when the state's
  // docs file fills it.
  it.each(DOCS_SLOTS)("give a state's item in the Docs' list %s where its docs file has one, and nowhere else", (slot) => {
    expect(sorted(STATES.filter((state) => state.docs[slot] !== undefined).map((state) => state.code))).toEqual(sorted(docsPlaced(slot)));
  });

  it("give as always zero only lines of the state's own rules, each in one fixture", () => {
    expect(Object.keys(stateAlwaysZero()).length).toBeGreaterThan(0);
    for (const state of STATES) {
      const own = ownLines(state.code);
      for (const id of Object.keys(state.alwaysZero ?? {})) {
        expect(state.years.some((year) => rulesFor("us", year)!.lines.has(id)), `${state.code} ${id}`).toBe(true);
        expect(own.has(id), `${state.code} ${id}: a line of its own rules files`).toBe(true);
      }
    }
  });
});

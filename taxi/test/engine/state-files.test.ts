import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { combinedOutcome } from "../../src/app/shared/engine/decide.ts";
import { RuleError } from "../../src/app/shared/engine/errors.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFromFiles, storedContent } from "../../src/app/shared/engine/stored.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { US_STATE_NAMES, preparedStates, type UsState } from "../../src/app/shared/people.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { APP_ROOT, compileNamed, formLayoutTarget, readYear, ruleSetNames, storedTexts } from "../../scripts/rules-source.ts";
import { textsOf } from "../support/pdf.ts";

// Each US state's rules for a year are in a folder of their own (rules/us/<year>/states/<code>/), so a state's change
// touches its own files only. The fixtures (test/fixtures/state-files/) are a synthetic year, xx 2030, with two
// fictional states, Aster (AA) and Birch (BB), each in its folder, and the year after, 2031, where Birch has a folder
// of its own again and Aster's rules carry on.

const FIXTURES = join(APP_ROOT, "test/fixtures/state-files");
const scratch = mkdtempSync(join(tmpdir(), "taxi-state-files-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A copy of the fixtures, changed by `change` (given the copy's 2030 folder), as a rules root. */
let copies = 0;
function fixtures(change: (year: string) => void = () => {}): string {
  const root = join(scratch, String((copies += 1)));
  cpSync(FIXTURES, root, { recursive: true });
  change(join(root, "xx", "2030"));
  return root;
}
const removeState = (code: string) => (year: string) => rmSync(join(year, "states", code), { recursive: true });
const write = (path: string, data: unknown) => writeFileSync(path, stringify(data));
const read = (path: string) => parse(readFileSync(path, "utf8")) as Record<string, Record<string, unknown>>;
/** Changes a file of the copy's 2030 folder as text. */
const edit = (path: string, from: string, to: string) => writeFileSync(path, readFileSync(path, "utf8").replace(from, to));

function compileError(root: string, name = "xx-2030"): string {
  try {
    compileNamed(name, root);
  } catch (error) {
    if (error instanceof RuleError) return error.message;
    throw error;
  }
  throw new Error("compiled");
}

/** One person living in `state` on December 31, with wages and tax withheld. */
function input(state: string, year = 2030): EngineInput {
  return {
    country: "xx",
    year,
    people: [{ id: "p1", name: "Sam Example", role: "self", birthDate: "1980-04-05", province: state, residentAllYear: true }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { p1: { wages: "50000", withheld: "5200", asterWithheld: "2600" } },
    slips: [],
  };
}

describe("a state's rules in a folder of their own", () => {
  const rules = loadRuleSet(compileNamed("xx-2030", FIXTURES));

  it("adds each state's result lines and balance after the year's own, in the order of their codes", () => {
    expect(rules.states.map((state) => [state.code, state.name, state.form, state.partYearForm])).toEqual([
      ["AA", "Aster", "Form AA-1", "Form AA-1NR"],
      ["BB", "Birch", "Form BB-40", "Form BB-40PY"],
    ]);
    expect(rules.result).toEqual(["F.1", "F.tax", "F.refund", "F.owing", "AA.tax", "AA.refund", "AA.owing", "BB.tax", "BB.refund", "BB.owing"]);
    expect(rules.balances).toEqual([
      { name: "Federal", refund: "F.refund", owing: "F.owing" },
      { name: "Aster", refund: "AA.refund", owing: "AA.owing" },
      { name: "Birch", refund: "BB.refund", owing: "BB.owing" },
    ]);
    // Its texts have their years written in.
    expect(rules.states[0]!.finish).toBe("After them comes Aster's Form AA-1 for 2030; sign it and mail it to the Aster Department of Revenue.");
  });

  it("shows a resident of a state that state's result lines and balance, and no other state's", () => {
    const aster = new Evaluation(rules, input("AA")).result().people[0]!;
    expect(aster.lines.map((line) => [line.id, line.value])).toEqual([
      ["F.1", "50000"],
      ["F.tax", "5000"],
      ["F.refund", "200"],
      ["F.owing", "0"],
      ["AA.tax", "2500"],
      ["AA.refund", "100"],
      ["AA.owing", "0"],
    ]);
    expect(balancesOf(rules, aster.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", "200", "0"],
      ["Aster", "100", "0"],
    ]);
    const birch = new Evaluation(rules, input("BB")).result().people[0]!;
    expect(balancesOf(rules, birch.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", "200", "0"],
      ["Birch", "0", "1960"],
    ]);
    // Neither state: the federal return only.
    const elsewhere = new Evaluation(rules, input("CC")).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
  });

  it("counts each state's own outcome line in hints and decisions, beside the year's", () => {
    expect(combinedOutcome(rules, new Evaluation(rules, input("AA")))?.toString()).toBe("300");
    expect(combinedOutcome(rules, new Evaluation(rules, input("BB")))?.toString()).toBe("-1760");
    expect(combinedOutcome(rules, new Evaluation(rules, input("CC")))?.toString()).toBe("200");
  });

  it("counts a state's own outcome line on the returns that show its balance: once on a joint return, none outside the state", () => {
    // 2025's New York given an outcome line of its own, as a later year's state has, and RESULT.net no longer counting
    // it: hints and decisions must come out as they do with RESULT.net counting it on the returns that show its balance.
    const compiled = structuredClone(compiledRulesFor("us", 2025)!);
    compiled.lines["NYS.net"] = { label: "New York refund less the amount owed", formula: "line.IT201.78 - line.IT201.80" };
    compiled.states!.NY!.outcome = "NYS.net";
    const newYork = " + if(line.NYS.files == 1, line.IT201.78 - line.IT201.80, 0)";
    expect(compiled.lines["RESULT.net"]!.formula).toContain(newYork);
    compiled.lines["RESULT.net"]!.formula = compiled.lines["RESULT.net"]!.formula.replace(newYork, "");
    const own = loadRuleSet(compiled);
    const us2025 = rulesFor("us", 2025)!;
    for (const name of ["ny-529-joint-both-owners", "ny-nyc-joint-children", "ca-dependent-student", "ca-hoh-care"]) {
      const { input: year } = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2025", `${name}.json`), "utf8")) as { input: EngineInput };
      const expected = combinedOutcome(us2025, new Evaluation(us2025, year));
      expect(expected, name).not.toBeNull();
      expect(combinedOutcome(own, new Evaluation(own, year))?.toString(), name).toBe(expected!.toString());
    }
  });

  it("prints a state's form after the federal one", async () => {
    for (const [state, forms, amounts] of [
      ["AA", ["F1", "AA1"], ["50000", "2500", "100"]],
      ["BB", ["F1", "BB40"], ["49000", "1960"]],
    ] as const) {
      const evaluation = new Evaluation(rules, input(state));
      const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1"));
      expect(filled.map((each) => each.form.id), state).toEqual(forms);
      expect(filled[1]!.amounts.map((amount) => amount.value.toString()), state).toEqual(amounts);
      // On blank stand-in pages: the federal form's page, the state's, then the worksheet.
      const blank = await PDFDocument.create();
      blank.addPage([612, 792]);
      const template = await blank.save();
      const pdf = await buildReturnPdf(
        filled.map((each) => ({ filled: each, template })),
        () => ({ title: "Worksheet", intro: [rules.states.find((each) => each.code === state)!.mail], sections: [] }),
      );
      const pages = await textsOf(pdf);
      expect(pages, state).toHaveLength(3);
      expect(pages[1]!.map((text) => text.text), state).toEqual(expect.arrayContaining(["Sam Example", ...amounts.map((amount) => Number(amount).toLocaleString("en-US"))]));
    }
  });

  it("tells npm run form-layout to write a state's layout in that state's folder", () => {
    const target = formLayoutTarget(join(FIXTURES, "xx/2030"));
    expect(target("AA1")).toEqual({ file: join(FIXTURES, "xx/2030/states/aa/form-layout.yaml"), url: "https://revenue.aster.example.test/2030/aa-1.pdf" });
    expect(target("BB40").file).toBe(join(FIXTURES, "xx/2030/states/bb/form-layout.yaml"));
    expect(target("F1").file).toBe(join(FIXTURES, "xx/2030/form-layout.yaml"));
  });

  it("tells npm run form-layout how a form's entry asks for it to be written in, so it measures what that needs", () => {
    const root = fixtures((year) => edit(join(year, "states/aa/forms.yaml"), "    applies: \"line.AA.files == 1\"", "    applies: \"line.AA.files == 1\"\n    ticks: oval\n    negative: marked"));
    expect(formLayoutTarget(join(root, "xx/2030"))("AA1")).toEqual({
      file: join(root, "xx/2030/states/aa/form-layout.yaml"),
      url: "https://revenue.aster.example.test/2030/aa-1.pdf",
      ticks: "oval",
      negative: "marked",
    });
    expect(formLayoutTarget(join(FIXTURES, "xx/2030"))("AA1")).not.toHaveProperty("ticks");
  });
});

describe("storing a year with state folders (node_modules/.taxi-rules/<country>-<year>-<state>.json)", () => {
  /** The stored files of xx-2030 and xx-2031 from a rules root, by name. */
  const stored = (root: string, name = "xx-2030") => storedTexts(name, root);

  it("stores each state's folder in a file of its own, so adding a state changes no other file", () => {
    const none = stored(fixtures((year) => rmSync(join(year, "states"), { recursive: true })));
    const birch = stored(fixtures(removeState("aa")));
    const aster = stored(fixtures(removeState("bb")));
    const both = stored(FIXTURES);
    expect([...none.keys()]).toEqual(["xx-2030"]);
    expect([...both.keys()]).toEqual(["xx-2030", "xx-2030-aa", "xx-2030-bb"]);
    // The year's own file is the same with no state, either or both; each state's the same with or without the other.
    for (const each of [birch, aster, both]) expect(each.get("xx-2030")).toBe(none.get("xx-2030"));
    expect(both.get("xx-2030-aa")).toBe(aster.get("xx-2030-aa"));
    expect(both.get("xx-2030-bb")).toBe(birch.get("xx-2030-bb"));
    // A state's file holds what its folder adds: its entries, its state and its form.
    const part = storedContent(JSON.parse(both.get("xx-2030-aa")!));
    expect(Object.keys(part.lines as object)).toEqual(["AA.files", "AA.tax", "AA.refund", "AA.owing", "AA.net", "AA.owes"]);
    expect(Object.keys(part.states as object)).toEqual(["AA"]);
    expect(Object.keys(part.forms as object)).toEqual(["AA1"]);
  });

  it("reads the files back as the compile, and the year after on the year with its states", () => {
    const files = Object.fromEntries(
      [...stored(FIXTURES), ...stored(FIXTURES, "xx-2031")].map(([name, text]) => [name, JSON.parse(text) as unknown]),
    );
    expect(Object.keys(files)).toEqual(["xx-2030", "xx-2030-aa", "xx-2030-bb", "xx-2031", "xx-2031-bb"]);
    for (const year of [2030, 2031]) {
      expect(JSON.stringify(rulesFromFiles(files, "xx", year)), String(year)).toBe(JSON.stringify(compileNamed(`xx-${year}`, FIXTURES)));
    }
    // 2031: Birch's folder replaces its entry and prints its 2031 form; Aster's rules carry on, its form not out yet.
    const later = loadRuleSet(rulesFromFiles(files, "xx", 2031)!);
    expect(later.result.slice(4)).toEqual(["AA.tax", "AA.refund", "AA.owing", "BB.taxable", "BB.tax", "BB.refund", "BB.owing"]);
    expect([...later.forms.keys()]).toEqual(["F1", "BB40"]);
    expect(later.formsNotOut.map((form) => form.id)).toEqual(["AA1"]);
    expect(later.params.get("birchExemption")!.value.toString()).toBe("1200");
    const birch = new Evaluation(later, input("BB", 2031)).result().people[0]!;
    expect(balancesOf(later, birch.lines).map((balance) => [balance.name, balance.owing.value])).toEqual([
      ["Federal", "300"],
      ["Birch", "1952"],
    ]);
  });
});

describe("a state's notes on the worksheet (`notes`)", () => {
  const rules = loadRuleSet(compileNamed("xx-2030", FIXTURES));
  const owing = "Aster: with an amount owed for 2030, send Form AA-1V (an invented form) with your payment.";
  /** What the worksheet says is left to do on a state's return, for p1's return of `year`. */
  const toDo = (code: string, year: EngineInput, joint = false, ruleSet = rules) => {
    const evaluation = new Evaluation(ruleSet, year);
    return stateToDo(ruleSet.states.find((state) => state.code === code)!, joint, (id) => evaluation.line("p1", id).value);
  };

  it("says a note after the state's toDo on a return where its line is 1, and not on one where it is 0", () => {
    const aster = rules.states[0]!;
    // Its text has its year written in, as toDo's.
    expect(aster.notes).toEqual([{ line: "AA.owes", text: owing }]);
    const owes = input("AA");
    owes.answers.p1!.asterWithheld = "0";
    expect(new Evaluation(rules, owes).line("p1", "AA.owes").value?.toString()).toBe("1");
    expect(toDo("AA", owes)).toEqual([aster.toDo.alone, owing]);
    expect(toDo("AA", owes, true)).toEqual([aster.toDo.joint, owing]);
    // A refund: AA.owes is 0, so the note isn't said.
    expect(new Evaluation(rules, input("AA")).line("p1", "AA.owes").value?.toString()).toBe("0");
    expect(toDo("AA", input("AA"))).toEqual([aster.toDo.alone]);
  });

  it("says only toDo for a state without notes", () => {
    const birch = rules.states[1]!;
    expect(birch.notes).toEqual([]);
    expect(compileNamed("xx-2030", FIXTURES).states!.BB).not.toHaveProperty("notes");
    expect(toDo("BB", input("BB"))).toEqual([birch.toDo.alone]);
  });

  it("keeps the notes in the stored files, and takes a later year's from that year's folder", () => {
    const files = Object.fromEntries(
      [...storedTexts("xx-2030", FIXTURES), ...storedTexts("xx-2031", FIXTURES)].map(([name, text]) => [name, JSON.parse(text) as unknown]),
    );
    // Each read back as compiled: Aster's note in its 2030 file, Birch's 2031 note in its 2031 file.
    expect((storedContent(files["xx-2030-aa"]).states as Record<string, { notes?: unknown }>).AA!.notes).toEqual([
      { line: "AA.owes", text: "Aster: with an amount owed for {year}, send Form AA-1V (an invented form) with your payment." },
    ]);
    for (const year of [2030, 2031]) {
      expect(JSON.stringify(rulesFromFiles(files, "xx", year)), String(year)).toBe(JSON.stringify(compileNamed(`xx-${year}`, FIXTURES)));
    }
    const later = loadRuleSet(rulesFromFiles(files, "xx", 2031)!);
    // Aster has no 2031 folder: its 2030 note carries on, with 2031 written in. Birch's 2031 folder replaces its entry,
    // which now has a note.
    expect(later.states.map((state) => [state.code, state.notes])).toEqual([
      ["AA", [{ line: "AA.owes", text: owing.replace("2030", "2031") }]],
      ["BB", [{ line: "BB.files", text: "Birch: from 2031, write your county code beside your county on Form BB-40 (an invented rule)." }]],
    ]);
    expect(toDo("BB", input("BB", 2031), false, later)).toEqual([later.states[1]!.toDo.alone, later.states[1]!.notes[0]!.text]);
    // And a later year's folder for Aster, without notes, takes its note away.
    const removed = fixtures((year) => {
      const aster = read(join(year, "states", "aa", "state.yaml")).states!.AA as Record<string, unknown>;
      delete aster.notes;
      mkdirSync(join(year, "..", "2031", "states", "aa"));
      write(join(year, "..", "2031", "states", "aa", "state.yaml"), { states: { AA: aster } });
    });
    const removedFiles = Object.fromEntries(
      [...storedTexts("xx-2030", removed), ...storedTexts("xx-2031", removed)].map(([name, text]) => [name, JSON.parse(text) as unknown]),
    );
    expect(Object.keys(removedFiles)).toEqual(["xx-2030", "xx-2030-aa", "xx-2030-bb", "xx-2031", "xx-2031-aa", "xx-2031-bb"]);
    const compiled = compileNamed("xx-2031", removed);
    expect(JSON.stringify(rulesFromFiles(removedFiles, "xx", 2031))).toBe(JSON.stringify(compiled));
    expect(loadRuleSet(compiled).states.map((state) => [state.code, state.notes.length])).toEqual([
      ["AA", 0],
      ["BB", 1],
    ]);
  });

  it("refuses a note whose line isn't a line of the rules, or with no text", () => {
    const typo = fixtures((year) => edit(join(year, "states", "aa", "state.yaml"), "      - line: AA.owes", "      - line: AA.typo"));
    expect(compileError(typo)).toMatch(/xx\/2030\/states\/aa\/state\.yaml, states\.AA: No line AA\.typo$/);
    const empty = fixtures((year) => edit(join(year, "states", "aa", "state.yaml"), '        text: "Aster: with an amount owed for {year}, send Form AA-1V (an invented form) with your payment."', '        text: ""'));
    expect(() => compileNamed("xx-2030", empty)).toThrow(/states\/aa\/state\.yaml/);
  });
});

describe("a year after with no state folders", () => {
  it("carries each state's rules on from the year with its folder, its forms not out yet", () => {
    const root = fixtures((year) => {
      const after = join(year, "..", "2032");
      cpSync(join(year, "..", "2031"), after, { recursive: true });
      rmSync(join(after, "states"), { recursive: true });
      edit(join(after, "year.yaml"), "year: 2031\nfilingUnit: person\nextends: 2030", "year: 2032\nfilingUnit: person\nextends: 2031");
      write(join(after, "federal.yaml"), { params: { federalRate: { label: "Federal rate", value: "12%", source: "Synthetic: a test fixture" } } });
    });
    const files = Object.fromEntries(
      ["xx-2030", "xx-2031", "xx-2032"].flatMap((name) => [...storedTexts(name, root)].map(([file, text]) => [file, JSON.parse(text) as unknown])),
    );
    expect(Object.keys(files)).toEqual(["xx-2030", "xx-2030-aa", "xx-2030-bb", "xx-2031", "xx-2031-bb", "xx-2032"]);
    const compiled = compileNamed("xx-2032", root);
    expect(JSON.stringify(rulesFromFiles(files, "xx", 2032))).toBe(JSON.stringify(compiled));
    const rules = loadRuleSet(compiled);
    expect(rules.states.map((state) => state.code)).toEqual(["AA", "BB"]);
    expect(rules.params.get("birchExemption")!.value.toString()).toBe("1200");
    expect([...rules.forms.keys()]).toEqual([]);
    expect(rules.formsNotOut.map((form) => form.id)).toEqual(["F1", "AA1", "BB40"]);
  });
});

describe("refusing a state declared twice or out of its folder", () => {
  it("refuses an entry in two states' folders, and a state also declared outside its folder", () => {
    const twice = fixtures((year) => write(join(year, "states", "bb", "more.yaml"), { lines: { "AA.tax": { label: "Again", formula: "0" } } }));
    expect(compileError(twice)).toMatch(/states\/bb\/more\.yaml, lines\.AA\.tax: Also in .*states\/aa\/state\.yaml; a year defines each entry once$/);
    const outside = fixtures((year) => write(join(year, "states.yaml"), { states: { AA: read(join(year, "states", "aa", "state.yaml")).states!.AA } }));
    expect(compileError(outside)).toMatch(/states\/aa\/state\.yaml, states\.AA: Also in .*xx\/2030\/states\.yaml; a year defines each entry once$/);
  });

  it("refuses a state's folder that declares another state, or none", () => {
    const other = fixtures((year) => write(join(year, "states", "bb", "more.yaml"), { states: { CC: null } }));
    expect(compileError(other)).toMatch(/states\/bb\/more\.yaml, states\.CC: A file in states\/bb\/ declares that state only \(states\.BB\)$/);
    const none = fixtures((year) => {
      const { states: _states, ...rest } = read(join(year, "states", "bb", "state.yaml"));
      write(join(year, "states", "bb", "state.yaml"), rest);
    });
    expect(compileError(none)).toMatch(/xx\/2030\/states\/bb: A state's folder declares its state: states\.BB/);
  });

  it("refuses a result line two states claim, and two states with one name", () => {
    const line = fixtures((year) => edit(join(year, "states", "bb", "state.yaml"), "result: [BB.tax, BB.refund, BB.owing]", "result: [BB.tax, BB.refund, BB.owing, AA.tax]"));
    expect(compileError(line)).toMatch(/states\.BB: AA\.tax is in the result of states\.AA too: a result line is one state's$/);
    const name = fixtures((year) => edit(join(year, "states", "bb", "state.yaml"), "name: Birch", "name: Aster"));
    expect(compileError(name)).toMatch(/states\.BB: states\.AA is Aster too$/);
  });

  it("counts a state's refund and amount owed in hints once: in its own outcome line, or in the year's", () => {
    const none = fixtures((year) => edit(join(year, "states", "aa", "state.yaml"), "    outcome: AA.net\n", ""));
    expect(compileError(none)).toMatch(/states\.AA: Give it an outcome line, its refund less the amount owed, for hints and decisions: F\.net doesn't count both$/);
    // The year's line counting only its refund, not what it owes.
    const half = fixtures((year) => {
      edit(join(year, "states", "aa", "state.yaml"), "    outcome: AA.net\n", "");
      edit(join(year, "federal.yaml"), 'formula: "line.F.refund - line.F.owing"', 'formula: "line.F.refund - line.F.owing + line.AA.refund"');
    });
    expect(compileError(half)).toMatch(/states\.AA: Give it an outcome line, its refund less the amount owed, for hints and decisions: F\.net doesn't count both$/);
    // Counted twice, through a line the year's reads.
    const twice = fixtures((year) => {
      edit(join(year, "federal.yaml"), 'formula: "line.F.refund - line.F.owing"', 'formula: "line.F.refund - line.F.owing + line.F.states"');
      write(join(year, "more.yaml"), { lines: { "F.states": { label: "States", formula: "line.AA.refund - line.AA.owing" } } });
    });
    expect(compileError(twice)).toMatch(/states\.AA: F\.net counts its refund or amount owed already: give it no outcome line, or take them out of F\.net$/);
    // A state's own outcome line counts its balance, and no other return's.
    const federal = fixtures((year) => edit(join(year, "states", "aa", "state.yaml"), "    outcome: AA.net", "    outcome: F.net"));
    expect(compileError(federal)).toMatch(/states\.AA: Its outcome line, F\.net, counts its refund and amount owed$/);
    const both = fixtures((year) => edit(join(year, "states", "aa", "state.yaml"), 'formula: "line.AA.refund - line.AA.owing"', 'formula: "line.AA.refund - line.AA.owing + line.F.refund"'));
    expect(compileError(both)).toMatch(/states\.AA: Its outcome line, AA\.net, counts the Federal balance: only its own$/);
  });

  it("names the state's file for a result line it doesn't have", () => {
    const root = fixtures((year) => edit(join(year, "states", "aa", "state.yaml"), "result: [AA.tax, AA.refund, AA.owing]", "result: [AA.tax, AA.refund, AA.owing, AA.typo]"));
    expect(compileError(root)).toMatch(/xx\/2030\/states\/aa\/state\.yaml, states\.AA: No line AA\.typo$/);
  });

  it("refuses a layout in a state's folder for a form that isn't the state's", () => {
    const root = fixtures((year) => write(join(year, "states", "bb", "form-layout.yaml"), { formLayout: { F1x: { sha256: "d".repeat(64), pages: 1, rows: {} } } }));
    expect(compileError(root)).toMatch(/formLayout\.F1x: A state's folder measures its own forms only: no form of states\.BB is F1x$/);
  });

  it("takes a state's lines and balance that year.yaml lists too only as the state declares them (2025's California and New York)", () => {
    const same = fixtures((year) =>
      write(join(year, "year.yaml"), {
        country: "xx",
        year: 2030,
        filingUnit: "person",
        extends: null,
        result: ["F.1", "F.tax", "F.refund", "F.owing", "AA.tax", "AA.refund", "AA.owing"],
        resultWhen: { "AA.tax": "line.AA.files == 1", "AA.refund": "line.AA.files == 1", "AA.owing": "line.AA.files == 1" },
        outcome: "F.net",
        balances: [
          { name: "Federal", refund: "F.refund", owing: "F.owing" },
          { name: "Aster", refund: "AA.refund", owing: "AA.owing" },
        ],
      }),
    );
    expect(JSON.stringify(loadRuleSet(compileNamed("xx-2030", same)).result)).toBe(JSON.stringify(loadRuleSet(compileNamed("xx-2030", FIXTURES)).result));
    const different = fixtures((year) =>
      write(join(year, "year.yaml"), { country: "xx", year: 2030, filingUnit: "person", extends: null, result: ["F.1", "AA.tax"], outcome: "F.net" }),
    );
    expect(compileError(different)).toMatch(/year\.yaml, resultWhen\.AA\.tax: AA\.tax is a result line of states\.AA, shown when its resultWhen says: say the same here, or leave it to the state$/);
    const balance = fixtures((year) =>
      write(join(year, "year.yaml"), {
        country: "xx",
        year: 2030,
        filingUnit: "person",
        extends: null,
        result: ["F.1"],
        balances: [{ name: "Aster", refund: "F.refund", owing: "AA.owing" }],
      }),
    );
    expect(compileError(balance)).toMatch(/year\.yaml, balances\.Aster: Aster is the balance of states\.AA: say the same here, or leave it to the state$/);
  });

  it("reads only a year's YAML files and its states' folders", () => {
    const stray = fixtures((year) => cpSync(join(year, "states", "aa"), join(year, "old"), { recursive: true }));
    expect(() => readYear(join(stray, "xx", "2030"))).toThrow(/xx\/2030\/old: A year's folder holds its YAML files and a states\/ folder, nothing else/);
    const named = fixtures((year) => cpSync(join(year, "states", "aa"), join(year, "states", "Aster"), { recursive: true }));
    expect(() => readYear(join(named, "xx", "2030"))).toThrow(/states\/Aster: states\/ holds a folder for each state, named by its code in lower case/);
    // Nothing in a state's folder goes unread: no folder in it, and no state's folder without its files.
    const nested = fixtures((year) => cpSync(join(year, "states", "bb"), join(year, "states", "aa", "more"), { recursive: true }));
    expect(() => readYear(join(nested, "xx", "2030"))).toThrow(/states\/aa\/more: A state's folder holds its YAML files, no other folder$/);
    const empty = fixtures((year) => rmSync(join(year, "states", "bb", "state.yaml")));
    expect(() => readYear(join(empty, "xx", "2030"))).toThrow(/states\/bb: A state's folder declares its state: states\.BB, with its name, result and balance$/);
  });
});

describe("the US years' states", () => {
  it("are the states 2025 declares in rules/us/2025/states.yaml, California and New York, with the result lines and balances year.yaml had", () => {
    const rules = rulesFor("us", 2025)!;
    expect(preparedStates(rules)).toEqual(["CA", "NY"]);
    expect(rules.states.map((state) => [state.code, state.name, state.form, state.files])).toEqual([
      ["CA", "California", "Form 540", "CAL.files"],
      ["NY", "New York", "Form IT-201", "NYS.files"],
    ]);
    expect(rules.balances.map((balance) => balance.name)).toEqual(["Federal", "California", "New York"]);
    expect(rules.result.slice(-16)).toEqual([...rules.states[0]!.result, ...rules.states[1]!.result]);
    // year.yaml lists them too, the same way: they are the states', so the compiled year keeps its federal ones only.
    const compiled = compiledRulesFor("us", 2025)!;
    expect(compiled.result.some((id) => id.startsWith("F540.") || id.startsWith("IT201."))).toBe(false);
    expect(compiled.balances.map((balance) => balance.name)).toEqual(["Federal"]);
  });

  it("give California's worksheet a note on FTB 3514's Part IX for each way the Foster Youth Tax Credit is claimed, and New York one on IT-216's plan limit", () => {
    const [california, newYork] = rulesFor("us", 2025)!.states;
    // Each also asks to check an answer on the bonds it doesn't tax given before Taxi named the territories' (SUG-11275,
    // test/engine/territory-bond-interest.test.ts).
    expect(california!.notes.map((note) => note.line)).toEqual(["CAL.fosterYouthSelf", "CAL.fosterYouthSpouse", "CAL.fosterYouthBoth", "CAL.territoryNote"]);
    for (const note of california!.notes.slice(0, 3)) expect(note.text).toMatch(/^California's Foster Youth Tax Credit \(FTB 3514, Part IX\): Taxi checked line 31[ab] /);
    // Worksheet 1, line 11 takes the plan's maximum as $5,000 when 2024 benefits were carried over (SUG-8394).
    expect(newYork!.notes.map((note) => note.line)).toEqual(["NYS.carePlanLimit", "NYS.territoryNote"]);
    expect(newYork!.notes[0]!.text).toMatch(/^New York's child and dependent care credit \(Form IT-216, Worksheet 1, line 11\): Taxi took your employer's/);
  });

  it("name each state by its postal code and name, in every US year", () => {
    for (const name of ruleSetNames().filter((each) => each.startsWith("us-"))) {
      const rules = rulesFor("us", Number(name.slice(3)))!;
      for (const state of rules.states) expect([state.code, state.name], name).toEqual([state.code, US_STATE_NAMES[state.code as UsState]]);
    }
  });
});

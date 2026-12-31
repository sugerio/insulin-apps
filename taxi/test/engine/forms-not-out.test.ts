import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { compileRules, type SourceYear } from "../../src/app/shared/engine/compile.ts";
import { RuleError } from "../../src/app/shared/engine/errors.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet, type CompiledRules, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { readStoredRules, rulesFromFiles, storeRules, storedContent } from "../../src/app/shared/engine/stored.ts";
import { formsNotOut } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT, compileNamed, readChain, storedTexts } from "../../scripts/rules-source.ts";
import { goldenInput } from "../support/golden.ts";

// A form new in a year (`formsNotOut`, SUG-10546): a year's rules, or a state's folder, can name a form that is new in
// that year and that Taxi doesn't print yet, with its title, its publisher's site and the returns it applies to. It has
// no layout and prints nothing: Finish and the worksheet name it among the forms not out yet, by its agency, after the
// forms of the year before that the year doesn't print, until a year lists it in `forms`. 2026 named two: Schedule 3-A
// (Form 1040) for a return that claims a refundable credit (an amount on Form 1040 line 27a, 28, 29 or 30: its line 2
// over 0), which it still names, and New York's Form IT-225 for one with the tips subtraction (Form IT-201, line 31),
// which 2026's New York folder prints from SUG-9200 and names no more. People and amounts are fictional.

const hash = (text: string) => `h${text.length}`;

/** A year folder in memory: its year.yaml, then the other files by name (as test/engine/compile.test.ts writes them). */
function year(value: number, extendsYear: number | null, files: Record<string, unknown>): SourceYear {
  const dir = `rules/xx/${value}`;
  return {
    dir,
    files: [
      { path: `${dir}/year.yaml`, data: { country: "xx", year: value, filingUnit: "person", extends: extendsYear } },
      ...Object.entries(files).map(([name, data]) => ({ path: `${dir}/${name}`, data })),
    ],
  };
}

function compileError(chain: SourceYear[]): string {
  try {
    compileRules(chain, hash);
  } catch (error) {
    if (error instanceof RuleError) return error.message;
    throw error;
  }
  throw new Error("compiled");
}

/** Stores the last year of a chain on the compile of the year before it, checks it reads back as compiled, and returns what the file holds. */
function stored(chain: SourceYear[]): Record<string, unknown> {
  const compiled = compileRules(chain, hash);
  const before: CompiledRules = compileRules(chain.slice(0, -1), hash);
  const file = JSON.parse(JSON.stringify(storeRules(compiled, before))) as unknown;
  expect(JSON.stringify(readStoredRules(file, () => before))).toBe(JSON.stringify(compiled));
  return storedContent(file);
}

const entries = {
  params: { rate: { label: "Rate", value: "10%", source: "s" } },
  lines: {
    "A.1": { label: "Income", formula: "sum(S.box1)" },
    "A.2": { label: "Tax", formula: "round(line.A.1 * param.rate, 2)" },
  },
  slips: { S: { title: "Slip", about: "A slip", boxes: { 1: "Income" } } },
};
/** A one-page form with box 1 at its year's address, and its layout measured on a PDF with that SHA-256. */
const form = (title: string, url: string, applies: string) => ({ title, url, applies, fields: { 1: "line.A.1" } });
const layout = (sha: string) => ({ sha256: sha.repeat(64), pages: 1, rows: { 1: [1, 500, 700] } });
/** 2025 prints Form F (the IRS's) and Form G (California's FTB's). */
const first = year(2025, null, {
  "a.yaml": entries,
  "forms.yaml": {
    forms: { F: form("Form F, Income", "https://www.irs.gov/pub/irs-prior/f--2025.pdf", "true"), G: form("Form G, Tax", "https://www.ftb.ca.gov/forms/2025/g.pdf", "line.A.2 > 0") },
    formLayout: { F: layout("a"), G: layout("b") },
  },
});
/** Schedule N, new in 2026: the IRS's, on a return with tax. */
const N = { title: "Schedule N (Form F), New for {year}", site: "www.irs.gov", applies: "line.A.2 > 0" };
const named = year(2026, 2025, { "n.yaml": { formsNotOut: { N } } });
/** 2026 printing Schedule N, on its own 2026 PDF. */
const printsN = { forms: { N: form("Schedule N (Form F), New", "https://www.irs.gov/pub/irs-pdf/fn.pdf", "line.A.2 > 0") }, formLayout: { N: layout("c") } };

/** One person with a slip of `income` (none for 0), in a year of the xx rules. */
function input(value: number, income: number): EngineInput {
  return {
    country: "xx",
    year: value,
    people: [{ id: "p1", name: "Sam Example", role: "self", birthDate: "1980-04-05", province: "ZZ", residentAllYear: true }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { p1: {} },
    slips: income === 0 ? [] : [{ id: "s1", person: "p1", type: "S", issuer: "Example Co", boxes: { 1: String(income) } }],
  };
}

describe("a form new in a year (formsNotOut)", () => {
  it("is named as not out, after the forms of the year before it doesn't print, with no layout and nothing printed", () => {
    const compiled = compileRules([first, named], hash);
    expect(compiled.forms).toEqual({});
    expect(compiled.formsNotOut).toEqual([
      { id: "F", title: "Form F, Income", site: "www.irs.gov", applies: "true" },
      { id: "G", title: "Form G, Tax", site: "www.ftb.ca.gov", applies: "line.A.2 > 0" },
      { id: "N", title: "Schedule N (Form F), New for {year}", site: "www.irs.gov", applies: "line.A.2 > 0" },
    ]);
    // Its words name its own year, as the forms of the year before do.
    expect(loadRuleSet(compiled).formsNotOut.map((each) => each.title)).toEqual(["Form F, Income", "Form G, Tax", "Schedule N (Form F), New for 2026"]);
  });

  it("is named by its agency on a return it applies to, and not on another", () => {
    const rules = loadRuleSet(compileRules([first, named], hash));
    expect(formsNotOut(rules, new Evaluation(rules, input(2026, 1000)), "p1")).toEqual([
      { agency: "IRS", forms: ["Form F, Income", "Schedule N (Form F), New for 2026"] },
      { agency: "California's Franchise Tax Board (FTB)", forms: ["Form G, Tax"] },
    ]);
    expect(formsNotOut(rules, new Evaluation(rules, input(2026, 0)), "p1")).toEqual([{ agency: "IRS", forms: ["Form F, Income"] }]);
  });

  it("stops being named once a year prints it, the year that names it or a later one, and is named once till then", () => {
    const ids = (chain: SourceYear[]) => (compileRules(chain, hash).formsNotOut ?? []).map((each) => each.id);
    // The year that names it lists it in forms, with its layout: it prints, and is no longer named.
    const both = compileRules([first, year(2026, 2025, { "n.yaml": { formsNotOut: { N } }, "forms.yaml": printsN })], hash);
    expect(Object.keys(both.forms)).toEqual(["N"]);
    expect(both.formsNotOut!.map((each) => each.id)).toEqual(["F", "G"]);
    // A year after it keeps naming it till it prints it.
    expect(ids([first, named, year(2027, 2026, {})])).toEqual(["F", "G", "N"]);
    expect(ids([first, named, year(2027, 2026, { "forms.yaml": printsN })])).toEqual(["F", "G"]);
    // Printed in 2026, it is named once in 2027 until 2027 prints it: as the form 2026 printed, on 2026's site.
    const after = compileRules([first, year(2026, 2025, { "n.yaml": { formsNotOut: { N } }, "forms.yaml": printsN }), year(2027, 2026, {})], hash);
    expect(after.formsNotOut!.filter((each) => each.id === "N")).toEqual([{ id: "N", title: "Schedule N (Form F), New", site: "www.irs.gov", applies: "line.A.2 > 0" }]);
    // A year after can drop it, as its publisher no longer has it.
    expect(ids([first, named, year(2027, 2026, { "n.yaml": { formsNotOut: { N: null } } })])).toEqual(["F", "G"]);
    // Once a year prints it, the form is that year's: a year after that drops the form (null) doesn't name it again.
    expect(ids([first, named, year(2027, 2026, { "forms.yaml": printsN }), year(2028, 2027, {})])).toEqual(["F", "G", "N"]);
    expect(ids([first, named, year(2027, 2026, { "forms.yaml": printsN }), year(2028, 2027, { "forms.yaml": { forms: { N: null } } })])).toEqual(["F", "G"]);
  });

  it("refuses a form an earlier year lists, already named as not out until this year prints it", () => {
    expect(compileError([first, year(2026, 2025, { "n.yaml": { formsNotOut: { G: N } } })])).toBe(
      "rules/xx/2026/n.yaml, formsNotOut.G: forms.G is a form of an earlier year, named as not out until this year lists it: formsNotOut names a form new in this year",
    );
    // Nor a form a year printed and the year after names again.
    expect(compileError([first, year(2026, 2025, { "forms.yaml": printsN }), year(2027, 2026, { "n.yaml": { formsNotOut: { N } } })])).toContain("formsNotOut.N: forms.N is a form of an earlier year");
  });

  it("refuses a site that isn't a host name, an applies that isn't yes or no, and a rule set that names a form twice or prints one it names", () => {
    expect(compileError([first, year(2026, 2025, { "n.yaml": { formsNotOut: { N: { ...N, site: "https://www.irs.gov/" } } } })])).toContain(
      "formsNotOut.N.site: A form's site is its publisher's host name, such as www.irs.gov",
    );
    expect(compileError([first, year(2026, 2025, { "n.yaml": { formsNotOut: { N: { ...N, applies: "line.A.2" } } } })])).toBe("rules/xx/2026/n.yaml, formsNotOut.N: applies must be a yes/no value");
    const compiled = compileRules([first, named], hash);
    expect(() => loadRuleSet({ ...compiled, formsNotOut: [...compiled.formsNotOut!, compiled.formsNotOut![2]!] })).toThrow("formsNotOut.N: Named as not out twice");
    const printing = compileRules([first, year(2026, 2025, { "forms.yaml": printsN })], hash);
    expect(() => loadRuleSet({ ...printing, formsNotOut: [...printing.formsNotOut!, compiled.formsNotOut![2]!] })).toThrow("formsNotOut.N: The year prints this form (forms.N): it is out");
  });

  it("is stored whole in the year that names it, and by its id in a year after, each read back as compiled", () => {
    expect(stored([first, named]).formsNotOut).toEqual(["F", "G", { id: "N", title: "Schedule N (Form F), New for {year}", site: "www.irs.gov", applies: "line.A.2 > 0" }]);
    expect(stored([first, named, year(2027, 2026, {})]).formsNotOut).toEqual(["F", "G", "N"]);
  });
});

describe("a state's form new in a year", () => {
  // The synthetic years of test/fixtures/state-files/ (xx 2030 and 2031, test/engine/state-files.test.ts), with Aster's
  // agency and site, and Form AA-2, new in 2030, named in Aster's folder.
  const FIXTURES = join(APP_ROOT, "test/fixtures/state-files");
  const scratch = mkdtempSync(join(tmpdir(), "taxi-forms-not-out-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  const AA2 = { title: "Form AA-2, Aster Credits", site: "revenue.aster.example.test", applies: "line.AA.files == 1 and line.AA.tax > 0" };
  let copies = 0;
  /** A copy of the fixtures with Aster's agency and site, and `extra` in a state's folder (Aster's 2030 one), as a rules root. */
  function fixtures(extra: Record<string, unknown>, folder = "2030/states/aa"): string {
    const root = join(scratch, String((copies += 1)));
    cpSync(FIXTURES, root, { recursive: true });
    const state = join(root, "xx", "2030", "states", "aa", "state.yaml");
    const data = parse(readFileSync(state, "utf8")) as { states: { AA: Record<string, unknown> } };
    data.states.AA = { ...data.states.AA, agency: "Aster Department of Revenue", site: "revenue.aster.example.test" };
    writeFileSync(state, stringify(data));
    writeFileSync(join(root, "xx", folder, "new.yaml"), stringify(extra));
    return root;
  }
  const resident = (state: string, year: number): EngineInput => ({
    country: "xx",
    year,
    people: [{ id: "p1", name: "Sam Example", role: "self", birthDate: "1980-04-05", province: state, residentAllYear: true }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { p1: { wages: "50000", withheld: "5200", asterWithheld: "2600" } },
    slips: [],
  });
  const notOut = (rules: RuleSet, state: string) => formsNotOut(rules, new Evaluation(rules, resident(state, rules.year)), "p1");

  it("is named by the state's agency for a resident of the state, after the year's forms not out, and not for another", () => {
    const root = fixtures({ formsNotOut: { AA2 } });
    const rules = loadRuleSet(compileNamed("xx-2030", root));
    expect([...rules.forms.keys()]).toEqual(["F1", "AA1", "BB40"]);
    expect(rules.formsNotOut.map((each) => each.id)).toEqual(["AA2"]);
    expect(notOut(rules, "AA")).toEqual([{ agency: "Aster Department of Revenue", forms: ["Form AA-2, Aster Credits"] }]);
    expect(notOut(rules, "BB")).toEqual([]);
    // The year after carries Aster's rules on, Form AA-2 still not out, after Form AA-1, which 2031 doesn't print.
    const later = loadRuleSet(compileNamed("xx-2031", root));
    expect(later.formsNotOut.map((each) => each.id)).toEqual(["AA1", "AA2"]);
    expect(notOut(later, "AA")).toEqual([{ agency: "Aster Department of Revenue", forms: ["Form AA-1, Aster resident return", "Form AA-2, Aster Credits"] }]);
  });

  it("is stored in the state's own file, the year's unchanged, and read back as compiled, in the year and the year after", () => {
    const root = fixtures({ formsNotOut: { AA2 } });
    const without = fixtures({});
    const texts = storedTexts("xx-2030", root);
    expect(texts.get("xx-2030")).toBe(storedTexts("xx-2030", without).get("xx-2030"));
    expect(storedContent(JSON.parse(texts.get("xx-2030-aa")!)).formsNotOut).toEqual([{ id: "AA2", ...AA2 }]);
    expect(storedContent(JSON.parse(storedTexts("xx-2030", without).get("xx-2030-aa")!))).not.toHaveProperty("formsNotOut");
    const files = Object.fromEntries([...texts, ...storedTexts("xx-2031", root)].map(([name, text]) => [name, JSON.parse(text) as unknown]));
    for (const value of [2030, 2031]) expect(JSON.stringify(rulesFromFiles(files, "xx", value)), String(value)).toBe(JSON.stringify(compileNamed(`xx-${value}`, root)));
  });

  it("stops being named once the state's folder prints it", () => {
    const root = fixtures({
      formsNotOut: { AA2 },
      forms: { AA2: { title: "Form AA-2, Aster Credits", url: "https://revenue.aster.example.test/2030/aa-2.pdf", applies: AA2.applies, fields: { "1": "line.AA.tax" } } },
      formLayout: { AA2: { sha256: "2".repeat(64), pages: 1, rows: { "1": [1, 500, 700] } } },
    });
    const rules = loadRuleSet(compileNamed("xx-2030", root));
    expect([...rules.forms.keys()]).toEqual(["F1", "AA1", "AA2", "BB40"]);
    expect(rules.formsNotOut).toEqual([]);
    expect(notOut(rules, "AA")).toEqual([]);
  });

  it("is named again, dropped or printed by the state's folder of a later year, and named once till it prints", () => {
    // Birch's 2030 folder names Form BB-2; in 2031 that folder is part of the year, and Birch's 2031 folder is its part.
    const BB2 = { title: "Form BB-2, Birch Credits", site: "tax.birch.example.test", applies: "line.BB.files == 1" };
    /** The fixtures with Form BB-2 named in Birch's 2030 folder, and `later` in its 2031 folder. */
    const birch = (later?: Record<string, unknown>) => {
      const root = fixtures({ formsNotOut: { BB2 } }, "2030/states/bb");
      if (later) writeFileSync(join(root, "xx", "2031", "states", "bb", "new.yaml"), stringify(later));
      // Each reads back as compiled (storedTexts checks it).
      storedTexts("xx-2031", root);
      return loadRuleSet(compileNamed("xx-2031", root));
    };
    const named = (rules: RuleSet) => rules.formsNotOut.filter((each) => each.id === "BB2").map((each) => each.title);
    expect(named(birch())).toEqual(["Form BB-2, Birch Credits"]);
    expect(named(birch({ formsNotOut: { BB2: { ...BB2, title: "Form BB-2, Birch Credits for {year}" } } }))).toEqual(["Form BB-2, Birch Credits for 2031"]);
    expect(named(birch({ formsNotOut: { BB2: null } }))).toEqual([]);
    const printed = birch({
      forms: { BB2: { title: BB2.title, url: "https://tax.birch.example.test/2031/bb-2.pdf", applies: BB2.applies, fields: { "1": "line.BB.tax" } } },
      formLayout: { BB2: { sha256: "4".repeat(64), pages: 1, rows: { "1": [1, 500, 700] } } },
    });
    expect([...printed.forms.keys()]).toContain("BB2");
    expect(named(printed)).toEqual([]);
  });

  it("refuses a form an earlier year lists, and doesn't name one the year prints, whichever year is compiled", () => {
    const error = (root: string, name: string) => {
      try {
        compileNamed(name, root);
      } catch (caught) {
        if (caught instanceof RuleError) return caught.message;
        throw caught;
      }
      throw new Error("compiled");
    };
    // Birch's 2031 folder names Form AA-1, which 2030 prints.
    expect(error(fixtures({ formsNotOut: { AA1: AA2 } }, "2031/states/bb"), "xx-2031")).toMatch(
      /2031\/states\/bb\/new\.yaml, formsNotOut\.AA1: forms\.AA1 is a form of an earlier year, named as not out until this year lists it/,
    );
    // Aster's 2030 folder names Form F-1, which 2030 prints: it is out, in 2030 and as 2030's form in 2031.
    const root = fixtures({ formsNotOut: { F1: AA2 } });
    expect(loadRuleSet(compileNamed("xx-2030", root)).formsNotOut).toEqual([]);
    expect(loadRuleSet(compileNamed("xx-2031", root)).formsNotOut.map((each) => each.id)).toEqual(["AA1"]);
  });
});

describe("2026's forms new in the year", () => {
  const rules = rulesFor("us", 2026)!;
  const golden = (name: string) => goldenInput(`us-2026/${name}`);
  const SCHEDULE_3A = "Schedule 3-A (Form 1040), Federal Public Benefit";
  const IT225 = "Form IT-225, New York State Modifications";
  const NEW_YORK = "New York State Department of Taxation and Finance";
  /** The forms not out yet a return names, by agency (none for an agency whose forms it needs are all out). */
  const named = (on: RuleSet, input: EngineInput): Record<string, string[]> =>
    new Proxy(Object.fromEntries(formsNotOut(on, new Evaluation(on, input), "p1").map(({ agency, forms }) => [agency, forms])), { get: (target, key: string) => target[key] ?? [] });
  /** The forms the person's PDF prints. */
  const printedForms = (input: EngineInput) => {
    const evaluation = new Evaluation(rules, input);
    return fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).map((each) => each.form.id);
  };
  /** The worksheet's "Forms not out yet" rows of the person's return. */
  function worksheetNotOut(input: EngineInput): string[] {
    const evaluation = new Evaluation(rules, input);
    const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
    const worksheet = printedReturn(rules, evaluation, {
      year: { year: 2026, country: "us" },
      joint: false,
      personId: "p1",
      name: input.people[0]!.name,
      facts: personalFacts(evaluation.input, "p1", { joint: false }),
      language: "en",
      slips,
      people: [{ personId: "p1", name: input.people[0]!.name, answers: input.answers.p1 ?? {} }],
      hints: [],
      now: 1_798_761_600_000,
    }).worksheet([]);
    return (worksheet.sections.find((section) => section.heading === "Forms not out yet")?.rows ?? []).map((row) => row.text);
  }

  it("name Schedule 3-A among the IRS's forms not out yet on a return that claims a refundable credit (line 2 over 0), on Finish's list and the worksheet", () => {
    const input = golden("eic-one-child-phase-in");
    expect(new Evaluation(rules, input).line("p1", "S3A.6").value?.toString()).toBe("5514");
    expect(named(rules, input).IRS).toContain(SCHEDULE_3A);
    expect(worksheetNotOut(input)).toContain(`IRS: ${SCHEDULE_3A}`);
    // Declining the benefit (line 7) still files the schedule.
    const declined = { ...input, answers: { p1: { ...input.answers.p1, wantsPublicBenefit: "no" } } };
    expect(named(rules, declined).IRS).toContain(SCHEDULE_3A);
    // Also when the credits are no more than the tax (line 6 is 0): Form 1040 asks it attached whenever line 27a, 28, 29
    // or 30 has an amount, and the schedule stops at line 6. Here the refundable American opportunity credit, line 29.
    const aotc = golden("education-aotc-child");
    expect(new Evaluation(rules, aotc).line("p1", "S3A.2").value?.toString()).toBe("1000");
    expect(new Evaluation(rules, aotc).line("p1", "S3A.6").value?.toString()).toBe("0");
    expect(named(rules, aotc).IRS).toContain(SCHEDULE_3A);
    expect(worksheetNotOut(aotc)).toContain(`IRS: ${SCHEDULE_3A}`);
    // Not on a return that claims none of them: New York's server with tips.
    const server = golden("ny-tips-server");
    expect(new Evaluation(rules, server).line("p1", "S3A.2").value?.toString()).toBe("0");
    expect(named(rules, server).IRS).not.toContain(SCHEDULE_3A);
    expect(worksheetNotOut(server)).not.toContain(`IRS: ${SCHEDULE_3A}`);
  });

  it("print Form IT-225 on a New York return with the tips subtraction (line 31), and name it no more, with Form IT-201 named once", () => {
    const input = golden("ny-tips-server");
    expect(new Evaluation(rules, input).line("p1", "IT201.31").value?.toString()).toBe("9000");
    expect(printedForms(input)).toContain("IT225");
    // Form IT-201 isn't out for 2026 (SUG-9200, part B): named once, and IT-225 not at all.
    expect(named(rules, input)[NEW_YORK]).toEqual(["Form IT-201, Resident Income Tax Return (New York State)"]);
    expect(worksheetNotOut(input).filter((row) => row.startsWith(NEW_YORK))).toEqual([`${NEW_YORK}: Form IT-201, Resident Income Tax Return (New York State)`]);
    // Without tips, line 31 is 0 and IT-225 isn't printed.
    const noTips: EngineInput = {
      ...input,
      answers: { p1: { ...input.answers.p1, hasTipsOrOvertime: false, qualifiedTips: "0" } },
      slips: input.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "12TP" && box !== "7")) })),
    };
    expect(new Evaluation(rules, noTips).line("p1", "IT201.31").value?.toString()).toBe("0");
    expect(printedForms(noTips)).not.toContain("IT225");
    // Nor on a return with no New York return: the same server in Florida.
    const florida = { ...input, people: input.people.map((person) => ({ ...person, province: "FL" })) };
    expect(printedForms(florida)).not.toContain("IT225");
    expect(Object.values(named(rules, florida)).flat()).not.toContain(IT225);
  });

  it("name Schedule 3-A, and print Form IT-225, on a joint return, the person preparing's, for the couple's credits or either spouse's tips", () => {
    // A joint return in Florida with the earned income credit: Schedule 3-A's line 6 is the joint return's.
    const joint = golden("eic-joint-agi-above-earned");
    expect(new Evaluation(rules, joint).line("p1", "S3A.6").value?.toString()).toBe("5749");
    expect(named(rules, joint).IRS).toContain(SCHEDULE_3A);
    // A joint New York return where only the spouse has tips: line 31 subtracts them on the joint return.
    const newYork = golden("ny-nyc-joint-children");
    expect(printedForms(newYork)).not.toContain("IT225");
    const spouseTips: EngineInput = {
      ...newYork,
      answers: {
        p1: { ...newYork.answers.p1, hasTipsOrOvertime: true, qualifiedTips: "0", qualifiedOvertime: "0" },
        p2: { ...newYork.answers.p2, hasTipsOrOvertime: true, qualifiedTips: "3000", qualifiedOvertime: "0" },
      },
      slips: newYork.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 7: "3000", "12TP": "3000" } } : slip)),
    };
    expect(new Evaluation(rules, spouseTips).line("p1", "IT201.31").value?.toString()).toBe("3000");
    expect(printedForms(spouseTips)).toContain("IT225");
    expect(named(rules, spouseTips)[NEW_YORK]).not.toContain(IT225);
  });

  it("stop being named once 2026 lists them in its forms, each with its layout: Schedule 3-A, as Form IT-225 already is", () => {
    const chain = readChain("us-2026");
    const dir = chain.at(-1)!.dir;
    /** Form `id` printed by 2026 on a stand-in 2026 PDF of one page, in the file at `path` of its folder. */
    const printing = (path: string, id: string, title: string, url: string, applies: string, row: string): SourceYear["files"][number] => ({
      path: `${dir}/${path}`,
      data: { forms: { [id]: { title, url, applies, fields: { [row]: `line.${row === "6" ? "S3A.6" : "IT201.31"}` } } }, formLayout: { [id]: { sha256: createHash("sha256").update(id).digest("hex"), pages: 1, rows: { [row]: [1, 500, 700] } } } },
    });
    const printed = loadRuleSet(
      compileRules(
        [
          ...chain.slice(0, -1),
          {
            ...chain.at(-1)!,
            files: [
              ...chain.at(-1)!.files,
              printing("forms-test.yaml", "S3A", SCHEDULE_3A, "https://www.irs.gov/pub/irs-pdf/f1040s3a.pdf", "line.S3A.2 > 0", "6"),
            ],
          },
        ],
        hash,
      ),
    );
    // Beside the forms 2026 already prints (its states' own, rules/us/2026/states/<code>/forms.yaml), the one it lists here.
    expect([...printed.forms.keys()].filter((id) => !rules.forms.has(id))).toEqual(["S3A"]);
    expect(printed.formsNotOut.map((each) => each.id)).not.toContain("S3A");
    expect(named(printed, golden("eic-one-child-phase-in")).IRS).not.toContain(SCHEDULE_3A);
    // Before, it is named once; Form IT-225 is printed by New York's folder, with its layout, and named no more.
    expect(rules.formsNotOut.filter((each) => each.id === "S3A" || each.id === "IT225").map((each) => each.title)).toEqual([SCHEDULE_3A]);
    expect(rules.forms.get("IT225")?.url).toBe("https://www.tax.ny.gov/pdf/2026/inc/it225_2026_fill_in.pdf");
    // It compiles the year's whole chain, the IRS's 2026 forms and layout included: it can take more than the 5 s default.
  }, 30_000);
});

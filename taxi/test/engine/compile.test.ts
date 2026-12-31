import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileRules, type SourceYear } from "../../src/app/shared/engine/compile.ts";
import { RuleError } from "../../src/app/shared/engine/errors.ts";
import { loadRuleSet, type CompiledRules } from "../../src/app/shared/engine/rules.ts";
import { readStoredRules, storeRules, storedContent } from "../../src/app/shared/engine/stored.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { compiledRulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";
import { COMPILED_ROOT, RULES_ROOT, compileNamed, readYear, ruleSetNames, storedTexts } from "../../scripts/rules-source.ts";

const hash = (text: string) => `h${text.length}`;

/** A year folder in memory: its year.yaml (with `manifest`'s fields), then the other files by name. */
function year(value: number, extendsYear: number | null, files: Record<string, unknown>, manifest: Record<string, unknown> = {}): SourceYear {
  const dir = `rules/xx/${value}`;
  return {
    dir,
    files: [
      { path: `${dir}/year.yaml`, data: { country: "xx", year: value, filingUnit: "person", extends: extendsYear, ...manifest } },
      ...Object.entries(files).map(([name, data]) => ({ path: `${dir}/${name}`, data })),
    ],
  };
}

const base = {
  params: { rate: { label: "Rate", value: "10%", source: "s" } },
  lines: {
    "A.1": { label: "Income", formula: "sum(S.box1)" },
    "A.2": { label: "Tax", formula: "round(line.A.1 * param.rate, 2)" },
  },
  questions: { status: { type: "choice", ask: "Status", options: ["single", "married"] } },
  slips: { S: { title: "Slip", about: "A slip", boxes: { 1: "Income", 2: "Other" } } },
};

function compileError(chain: SourceYear[]): string {
  try {
    compileRules(chain, hash);
  } catch (error) {
    if (error instanceof RuleError) return error.message;
    throw error;
  }
  throw new Error("compiled");
}

/**
 * Stores the last year of a chain as node_modules/.taxi-rules/ stores it, on the compile of the year before it; checks that
 * it reads back as its own compile, and returns what the file holds.
 */
function stored(chain: SourceYear[]): Record<string, unknown> {
  const compiled = compileRules(chain, hash);
  const before: CompiledRules | undefined = chain.length > 1 ? compileRules(chain.slice(0, -1), hash) : undefined;
  const file = JSON.parse(JSON.stringify(storeRules(compiled, before))) as unknown;
  const read = readStoredRules(file, (value) => {
    expect(value).toBe(before?.year);
    return before!;
  });
  expect(JSON.stringify(read)).toBe(JSON.stringify(compiled));
  return storedContent(file);
}

describe("compiling rule files", () => {
  it("compiles every rule folder without error, and the app bundles what it compiles: a file for each year and each of its state folders", () => {
    // npm test runs npm run rules first (package.json's pretest), which writes the files: they aren't in git. A file
    // that differs here was written before a change to rules/: run npm run rules.
    const expected: string[] = [];
    for (const name of ruleSetNames()) {
      for (const [file, text] of storedTexts(name)) {
        expected.push(`${file}.json`);
        expect(text, file).toBe(readFileSync(join(COMPILED_ROOT, `${file}.json`), "utf8"));
      }
    }
    // No file of a state or year whose folder is gone; and the app bundles every file there is.
    expect(readdirSync(COMPILED_ROOT).filter((name) => name.endsWith(".json")).sort()).toEqual(expected.sort());
    // Sorted as file names: us-2026-ca.json comes before us-2026.json, though us-2026 comes before us-2026-ca.
    expect(storedRuleFiles().map((name) => `${name}.json`).sort()).toEqual(expected.sort());
  }, 60_000);

  it("keeps every compiled file under the platform's limit of 1 MiB a file", () => {
    const files = readdirSync(COMPILED_ROOT).filter((name) => name.endsWith(".json"));
    expect(files.length).toBeGreaterThanOrEqual(ruleSetNames().length);
    for (const name of files) expect(statSync(join(COMPILED_ROOT, name)).size, name).toBeLessThan(1024 * 1024);
  });

  it("merges a year onto the one it extends: replaced, removed and new entries", () => {
    const compiled = compileRules(
      [
        year(2025, null, { "a.yaml": base }, { result: ["A.2"] }),
        year(2026, 2025, {
          "a.yaml": {
            params: { rate: { label: "Rate", value: 12, source: "2026" } },
            lines: { "A.3": { label: "Other", formula: "sum(S.box2)" } },
          },
          "b.yaml": { questions: { status: null } },
        }),
      ],
      hash,
    );
    expect(compiled.year).toBe(2026);
    expect(compiled.result).toEqual(["A.2"]);
    expect(compiled.params.rate).toEqual({ label: "Rate", value: "12", source: "2026" });
    expect(Object.keys(compiled.lines)).toEqual(["A.1", "A.2", "A.3"]);
    expect(compiled.questions).toEqual({});
    expect(loadRuleSet(compiled).lines.get("A.2")!.text).toBe("round(line.A.1 * param.rate, 2)");
  });

  it("names the file, the entry and the column of an unknown name", () => {
    const lines = { ...base.lines, "A.2": { label: "Tax", formula: "line.A.1 * param.nope" } };
    expect(compileError([year(2025, null, { "a.yaml": { ...base, lines } })])).toBe("rules/xx/2025/a.yaml, lines.A.2, column 12: No param param.nope");
  });

  it("refuses a line that depends on itself, and says through what", () => {
    const lines = { "A.1": { label: "One", formula: "line.A.2" }, "A.2": { label: "Two", formula: "line.A.1 + 1" } };
    expect(compileError([year(2025, null, { "a.yaml": { ...base, lines } })])).toMatch(/lines\.A\.1: The line depends on itself: A\.1 → A\.2 → A\.1$/);
  });

  it("keeps a line for each dependant and an adult's return apart", () => {
    const withLines = (lines: Record<string, unknown>, questions: Record<string, unknown> = {}) => [
      year(2025, null, {
        "a.yaml": {
          ...base,
          lines: { ...base.lines, ...lines },
          questions: { ...base.questions, kidAge: { type: "count", ask: "Age", module: "about", dependant: true }, ...questions },
        },
      }),
    ];
    const each = (formula: string) => ({ label: "Each", formula, each: "dependant" });
    // A dependant's line reads the dependant; a return reads the dependants' line as a list.
    expect(() => compileRules(withLines({ "D.kid": each("if(dependant.age < 17, 1, 0)"), "A.3": { label: "Kids", formula: "sum(dependants.D.kid)" } }), hash)).not.toThrow();
    expect(compileError(withLines({ "A.3": { label: "X", formula: "dependant.age" } }))).toContain("only a line with each: dependant reads dependant.<…>");
    expect(compileError(withLines({ "D.kid": each("answer.status") }))).toContain("a line for each dependant reads dependant.<…>");
    expect(compileError(withLines({ "D.kid": each("1"), "A.3": { label: "X", formula: "line.D.kid" } }))).toContain("read a dependant's line through dependants.D.kid");
    expect(compileError(withLines({ "D.kid": each("line.A.1") }))).toContain("a dependant's line reads only lines worked out for each dependant");
    expect(compileError(withLines({ "A.3": { label: "X", formula: "sum(dependants.A.1)" } }))).toContain("A.1 isn't worked out for each dependant");
    expect(compileError(withLines({ "A.3": { label: "X", formula: "answer.kidAge" } }))).toContain("kidAge is asked about each dependant");
    expect(compileError(withLines({ "D.kid": each('if(dependant.answer.status == "single", 1, 0)') }))).toContain("status is asked about an adult");
    // A dependant's reason names the dependant's own lines: not an adult's, and no spouse's.
    expect(() => compileRules(withLines({ "D.kid": each('if(line.D.age > 9, unsupported("{line.D.age} is over 9"), 0)'), "D.age": each("dependant.age") }), hash)).not.toThrow();
    expect(compileError(withLines({ "D.kid": each('unsupported("{line.A.1} is over 9")') }))).toContain("{line.A.1}: a reason names a line of the same side as its own");
    expect(compileError(withLines({ "D.kid": each('unsupported("{spouse.line.D.age} is over 9")'), "D.age": each("dependant.age") }))).toContain("{spouse.line.D.age}: a line for each dependant has no spouse");
  });

  it("refuses values of the wrong kind", () => {
    const withLine = (formula: string) => [year(2025, null, { "a.yaml": { ...base, lines: { ...base.lines, "A.3": { label: "X", formula } } } })];
    expect(compileError(withLine("S.box1 + 1"))).toContain('"+" works on numbers; use sum() for slip boxes');
    expect(compileError(withLine('if(answer.status == "widowed", 1, 0)'))).toContain('"widowed" isn\'t an option of status: single, married');
    expect(compileError(withLine("answer.status"))).toContain("A line must be a number");
    expect(compileError(withLine("bracket(param.rate, 1)"))).toContain("bracket takes a bracket table and an amount");
    expect(compileError(withLine("S.box9"))).toContain("S.box9: S has boxes 1, 2");
    expect(compileError(withLine("median(1)"))).toContain("No function median");
    expect(compileError(withLine("countNonZero(1)"))).toContain("countNonZero takes slip boxes");
    expect(compileError(withLine("countNonZero(S.box1, S.box2)"))).toContain("countNonZero takes 1 values");
    expect(compileError(withLine("countNonZero(S.slips)"))).toContain("countNonZero takes slip boxes");
    expect(compileError(withLine("countIssuers(S.slips)"))).toContain("countIssuers takes slip boxes");
    expect(compileError(withLine("countIssuers(family.childMonthsUnder6)"))).toContain("countIssuers takes slip boxes");
    expect(compileError(withLine("S.slip"))).toContain("S.slip: S has boxes 1, 2 (and S.slips counts them)");
    expect(compileError(withLine("spouse.param.rate"))).toContain("params are the same for both spouses");
    expect(compileError(withLine("unsupported(1)"))).toContain("unsupported takes the reason, as text in quotes");
    // A reason's amount is a line of the rules, of the same side as the line, and counts as one it reads.
    expect(() => compileRules(withLine('if(line.A.1 > 9, unsupported("{line.A.1} is over 9, and {spouse.line.A.2} too"), 0)'), hash)).not.toThrow();
    expect(compileError(withLine('unsupported("{line.A.9} is over")'))).toContain("{line.A.9}: no line A.9");
    expect(compileError(withLine('unsupported("{spouse.line.A.9} is over")'))).toContain("{line.A.9}: no line A.9");
    expect(compileError([year(2025, null, { "a.yaml": { ...base, lines: { ...base.lines, "A.1": { label: "Income", formula: 'if(sum(S.box1) > 9, unsupported("{line.A.2} is too much"), sum(S.box1))' } } } })])).toContain("depends on itself");
  });

  it("checks a group's parts: a yes/no parent without a slip, in the same module, and labels for its options", () => {
    const withQuestions = (questions: object) => [year(2025, null, { "a.yaml": { ...base, questions: { ...base.questions, ...questions } } })];
    const group = { hasBusiness: { type: "boolean", module: "income", ask: "Business", default: false } };
    expect(() => compileRules(withQuestions({ ...group, share: { type: "percent", module: "income", parent: "hasBusiness", ask: "Share" } }), hash)).not.toThrow();
    expect(compileError(withQuestions({ ...group, share: { type: "percent", module: "deductions", parent: "hasBusiness", ask: "Share" } }))).toContain("in the same module");
    expect(compileError(withQuestions({ ...group, flag: { type: "boolean", module: "income", parent: "hasBusiness", ask: "Flag" } }))).toContain("an amount, a percent, a count or a choice");
    expect(compileError(withQuestions({ share: { type: "money", module: "income", parent: "status", ask: "Share" } }))).toContain("parent must be a yes/no question");
    expect(compileError(withQuestions({ kind: { type: "choice", ask: "Kind", options: ["a"], optionLabels: { b: "B" } } }))).toContain("optionLabels name the options");
    expect(compileError(withQuestions({ amount: { type: "money", ask: "Amount", note: "File a form" } }))).toContain("Only a yes/no question has a note");
    // What an option of a choice comes to, shown with its words (the provincial tuition a student can transfer): a number,
    // for options of the choice, about an adult.
    const shown = loadRuleSet(compileRules(withQuestions({ kind: { type: "choice", ask: "Kind", options: ["a", "b"], optionAmounts: { a: "line.A.1", b: "0" } } }), hash));
    expect(Object.keys(shown.questions.get("kind")!.optionAmounts!)).toEqual(["a", "b"]);
    expect(compileError(withQuestions({ kind: { type: "choice", ask: "Kind", options: ["a"], optionAmounts: { b: "1" } } }))).toContain("optionAmounts name the options of a choice about an adult");
    expect(compileError(withQuestions({ amount: { type: "money", ask: "Amount", optionAmounts: { a: "1" } } }))).toContain("optionAmounts name the options of a choice about an adult");
    expect(compileError(withQuestions({ kind: { type: "choice", ask: "Kind", options: ["a"], dependant: true, optionAmounts: { a: "1" } } }))).toContain("optionAmounts name the options of a choice about an adult");
    expect(compileError(withQuestions({ kind: { type: "choice", ask: "Kind", options: ["a"], optionAmounts: { a: "line.A.1 > 0" } } }))).toContain("An option's amount must be a number");
    // A part asked only for some options of a choice: the choice is a part of the same group, and the options its own.
    const kind = { type: "choice", module: "income", parent: "hasBusiness", ask: "Kind", options: ["shop", "farm"] };
    const acres = (askedWhen: object) => ({ ...group, kind, acres: { type: "count", module: "income", parent: "hasBusiness", ask: "Acres", askedWhen } });
    expect(() => compileRules(withQuestions(acres({ question: "kind", options: ["farm"] })), hash)).not.toThrow();
    expect(compileError(withQuestions(acres({ question: "kind", options: ["ranch"] })))).toContain("ranch isn't an option of kind");
    expect(compileError(withQuestions(acres({ question: "hasBusiness", options: ["farm"] })))).toContain("askedWhen names a choice of the same group");
    // Or only when a line of the rules isn't zero (Form 8889's coverage once money went into the HSA): a line of the
    // rules, on a part.
    expect(loadRuleSet(compileRules(withQuestions(acres({ line: "A.1" })), hash)).questions.get("acres")!.askedWhen).toEqual({ line: "A.1" });
    expect(compileError(withQuestions(acres({ line: "A.9" })))).toContain("askedWhen names a line of the rules, on a part");
    expect(compileError(withQuestions({ ...group, acres: { type: "count", module: "income", ask: "Acres", askedWhen: { line: "A.1" } } }))).toContain(
      "askedWhen names a line of the rules, on a part",
    );
  });

  it("keeps a count's max, only on a count and not below its default", () => {
    const withQuestions = (questions: object) => [year(2025, null, { "a.yaml": { ...base, questions: { ...base.questions, ...questions } } })];
    const group = { rented: { type: "boolean", module: "credits", ask: "Rented", default: false } };
    const months = (fields: object) => ({ ...group, months: { type: "count", module: "credits", parent: "rented", ask: "Months", ...fields } });
    expect(loadRuleSet(compileRules(withQuestions(months({ max: 12, default: "12" })), hash)).questions.get("months")!.max).toBe(12);
    expect(compileError(withQuestions(months({ max: 12, default: "13" })))).toContain("The default is more than the max, 12");
    expect(compileError(withQuestions(months({ max: 0 })))).toContain("max");
    expect(compileError(withQuestions({ amount: { type: "money", ask: "Amount", max: 12 } }))).toContain("Only a count has a max");
  });

  it("keeps a count's min, only on a count, not above its max and not above its default", () => {
    const withQuestions = (questions: object) => [year(2025, null, { "a.yaml": { ...base, questions: { ...base.questions, ...questions } } })];
    const group = { married: { type: "boolean", module: "about", ask: "Married in the year", default: false } };
    const months = (fields: object) => ({ ...group, months: { type: "count", module: "about", parent: "married", ask: "Months", ...fields } });
    const question = loadRuleSet(compileRules(withQuestions(months({ min: 1, max: 12 })), hash)).questions.get("months")!;
    expect([question.min, question.max]).toEqual([1, 12]);
    expect(compileError(withQuestions(months({ min: 1, max: 12, default: "0" })))).toContain("The default is less than the min, 1");
    expect(compileError(withQuestions(months({ min: 13, max: 12 })))).toContain("The min is more than the max, 12");
    expect(compileError(withQuestions(months({ min: 0 })))).toContain("min");
    expect(compileError(withQuestions({ amount: { type: "money", ask: "Amount", min: 1 } }))).toContain("Only a count has a min");
  });

  it("keeps a count's whatIf: two different whole numbers from its min to its max (Form T1032's months married)", () => {
    const withQuestions = (questions: object) => [year(2025, null, { "a.yaml": { ...base, questions: { ...base.questions, ...questions } } })];
    const group = { married: { type: "boolean", module: "about", ask: "Married in the year", default: false } };
    const months = (fields: object) => ({ ...group, months: { type: "count", module: "about", parent: "married", ask: "Months", min: 1, max: 12, ...fields } });
    const whatIfOf = (fields: object) => loadRuleSet(compileRules(withQuestions(months(fields)), hash)).questions.get("months")!.whatIf;
    expect(whatIfOf({ whatIf: { counts: "1", atBest: "12" } })).toEqual({ counts: "1", atBest: "12" });
    // Without a min, a count's least is 0.
    expect(whatIfOf({ min: undefined, whatIf: { counts: "0", atBest: "12" } })).toEqual({ counts: "0", atBest: "12" });
    for (const whatIf of [{ counts: "0", atBest: "12" }, { counts: "1", atBest: "13" }, { counts: "1.5", atBest: "12" }, { counts: "6", atBest: "6" }, { counts: true, atBest: "12" }]) {
      expect(compileError(withQuestions(months({ whatIf }))), JSON.stringify(whatIf)).toContain("A count's whatIf answers are two different whole numbers from its min to its max");
    }
    expect(compileError(withQuestions({ amount: { type: "money", ask: "Amount", whatIf: { counts: "0", atBest: "1" } } }))).toContain("whatIf is for a yes/no, a choice or a count");
    // About a dependant, a yes/no or a choice (New York's nyCitizenOrNational and nyLateTin, SUG-9189): every what-if
    // counts it as `counts`. Never a count, whose what-ifs are worked out at each of its answers (hints.ts).
    const ofDependant = (fields: object) => withQuestions({ citizen: { type: "boolean", module: "about", dependant: true, ask: "A citizen", whatIf: { counts: false, atBest: true }, ...fields } });
    expect(loadRuleSet(compileRules(ofDependant({}), hash)).questions.get("citizen")!.whatIf).toEqual({ counts: false, atBest: true });
    const choice = ofDependant({ type: "choice", options: ["ssn", "itin", "atin"], whatIf: { counts: "atin", atBest: "itin" } });
    expect(loadRuleSet(compileRules(choice, hash)).questions.get("citizen")!.whatIf).toEqual({ counts: "atin", atBest: "itin" });
    expect(compileError(ofDependant({ type: "count", whatIf: { counts: "0", atBest: "1" } }))).toContain("A dependant's question with whatIf is a yes/no or a choice");
    expect(compileError(ofDependant({ default: false }))).toContain("A question with whatIf has no default");
  });

  it("checks a bracket base printed on a form against the brackets below it", () => {
    const brackets = (base2: number) => ({
      label: "Brackets",
      source: "s",
      value: [{ upTo: 100, rate: "10%", base: 0 }, { upTo: 200, rate: "20%", base: base2 }, { rate: "30%", base: 30 }],
    });
    const withBrackets = (base2: number) => [year(2025, null, { "a.yaml": { ...base, params: { ...base.params, brackets: brackets(base2) } } })];
    expect(compileRules(withBrackets(10), hash).params.brackets!.value).toHaveLength(3);
    expect(compileError(withBrackets(11))).toBe("rules/xx/2025/a.yaml, params.brackets: The base of bracket 2 is 11; the brackets below it give 10");
  });

  it("takes a base printed as the printed base below it plus that bracket's tax, to the cent or to the dollar", () => {
    // As New York's 2026 schedules print their bases: 17,928 is 8,391 + 161,650 × 5.9% = 17,928.35, to the dollar.
    const brackets = (base3: number) => ({
      label: "Brackets",
      source: "s",
      value: [{ upTo: 100, rate: "10.5%", base: 0 }, { upTo: 200, rate: "20.5%", base: 11 }, { rate: "30%", base: base3 }],
    });
    const withBrackets = (base3: number) => [year(2025, null, { "a.yaml": { ...base, params: { ...base.params, brackets: brackets(base3) } } })];
    // The exact tax below (31), and the printed base below plus the bracket's tax (11 + 20.50) to the cent and to the dollar.
    for (const base3 of [31, 31.5, 32]) expect(compileRules(withBrackets(base3), hash).params.brackets!.value, String(base3)).toHaveLength(3);
    expect(compileError(withBrackets(33))).toBe("rules/xx/2025/a.yaml, params.brackets: The base of bracket 3 is 33; the brackets below it give 31");
  });

  it("writes a ratio with its decimals only in a box with no cents line, and with all of them only when it has decimals", () => {
    const withField = (field: object, plain = ["1"]) => [
      year(2025, null, {
        "a.yaml": base,
        "forms.yaml": {
          forms: { F: { title: "Form F, Income", url: "https://www.irs.gov/pub/irs-prior/f--2025.pdf", applies: "true", fields: { 1: field } } },
          formLayout: { F: { sha256: "a".repeat(64), pages: 1, rows: { 1: [1, 500, 700] }, plain } },
        },
      }),
    ];
    const fieldOf = (field: object) => loadRuleSet(compileRules(withField(field), hash)).forms.get("F")!.fields[0];
    expect(fieldOf({ value: "line.A.2", decimals: 4, fixed: true })).toMatchObject({ kind: "amount", plain: true, decimals: 4, fixed: true });
    expect(fieldOf({ value: "line.A.2", decimals: 4 })).not.toHaveProperty("fixed");
    expect(compileError(withField({ value: "line.A.2", fixed: true }))).toContain("Row 1 is written with all its decimals (fixed), but has no decimals");
    expect(compileError(withField({ value: "line.A.2", decimals: 4, fixed: true }, []))).toContain("Row 1 has a cents line: a ratio with 4 decimals goes in a plain box");
  });

  it("refuses an entry defined twice in a year, a removal of nothing, and a param without its source", () => {
    expect(compileError([year(2025, null, { "a.yaml": base, "b.yaml": { params: { rate: { label: "Rate", value: 1, source: "s" } } } })])).toBe(
      "rules/xx/2025/b.yaml, params.rate: Also in rules/xx/2025/a.yaml; a year defines each entry once",
    );
    expect(compileError([year(2025, null, { "a.yaml": { ...base, lines: { ...base.lines, "A.9": null } } })])).toContain("Removes an entry that no earlier year has");
    expect(compileError([year(2025, null, { "a.yaml": { params: { rate: { label: "Rate", value: 1 } } } })])).toContain("params.rate.source");
  });

  it("checks the year chain", () => {
    expect(compileError([year(2025, 2024, { "a.yaml": base })])).toContain("The first year extends nothing (extends: null)");
    expect(compileError([year(2025, null, { "a.yaml": base }), year(2026, 2024, {})])).toContain("extends must be 2025");
  });

  it("fails on a year that extends one with no folder, or years that extend each other in a circle", () => {
    const root = mkdtempSync(join(tmpdir(), "taxi-rules-"));
    const folder = (value: number, extendsYear: number | null) => {
      mkdirSync(join(root, "xx", String(value)), { recursive: true });
      writeFileSync(join(root, "xx", String(value), "year.yaml"), `country: xx\nyear: ${value}\nfilingUnit: person\nextends: ${extendsYear}\n`);
    };
    const failure = (name: string) => {
      try {
        compileNamed(name, root);
      } catch (error) {
        if (error instanceof RuleError) return error.message;
        throw error;
      }
      throw new Error("compiled");
    };
    try {
      folder(2026, 2025);
      expect(failure("xx-2026")).toMatch(/xx\/2026\/year\.yaml: extends 2025, which has no folder \S*xx\/2025$/);
      folder(2025, 2026);
      expect(failure("xx-2026")).toMatch(/xx\/2025\/year\.yaml: extends 2026 in a circle \(2026 → 2025 → 2026\)$/);
      folder(2025, 2025);
      expect(failure("xx-2025")).toMatch(/xx\/2025\/year\.yaml: extends 2025 in a circle \(2025 → 2025\)$/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  describe("a later year's forms", () => {
    /** A one-page form with box 1, at its year's address, and its layout measured on a PDF with that SHA-256. */
    const form = (title: string, url: string, applies: string, line: string) => ({ title, url, applies, fields: { 1: line } });
    const layout = (sha: string) => ({ sha256: sha.repeat(64), pages: 1, rows: { 1: [1, 500, 700] } });
    const F = (url = "https://www.irs.gov/pub/irs-prior/f--2025.pdf") => form("Form F, Income", url, "true", "line.A.1");
    const G = form("Form G, Tax", "https://www.ftb.ca.gov/forms/2025/g.pdf", "line.A.2 > 0", "line.A.2");
    const first = year(2025, null, { "a.yaml": base, "forms.yaml": { forms: { F: F(), G }, formLayout: { F: layout("a"), G: layout("b") } } });
    const F2026 = { forms: { F: F("https://www.irs.gov/pub/irs-prior/f--2026.pdf") }, formLayout: { F: layout("c") } };

    it("inherits no form and no layout: it prints the forms it lists, and names the others as not out", () => {
      expect("formsNotOut" in compileRules([first], hash)).toBe(false);
      const later = compileRules([first, year(2026, 2025, { "forms.yaml": F2026 })], hash);
      expect(Object.keys(later.forms)).toEqual(["F"]);
      expect([later.forms.F!.url, later.forms.F!.sha256]).toEqual(["https://www.irs.gov/pub/irs-prior/f--2026.pdf", "c".repeat(64)]);
      expect(later.formsNotOut).toEqual([{ id: "G", title: "Form G, Tax", site: "www.ftb.ca.gov", applies: "line.A.2 > 0" }]);
      expect(loadRuleSet(later).formsNotOut.map((each) => [each.id, each.appliesText])).toEqual([["G", "line.A.2 > 0"]]);
      // A later year that lists no form prints none.
      const none = compileRules([first, year(2026, 2025, {})], hash);
      expect(none.forms).toEqual({});
      expect(none.formsNotOut!.map((each) => each.id)).toEqual(["F", "G"]);
      // Two years on, a form the year between lists is still expected, on that year's own PDF: not out till listed.
      const twoOn = compileRules([first, year(2026, 2025, { "forms.yaml": F2026 }), year(2027, 2026, {})], hash);
      expect(twoOn.forms).toEqual({});
      expect(twoOn.formsNotOut!.map((each) => each.id)).toEqual(["F", "G"]);
    });

    it("refuses a form on an earlier year's PDF: its address, or a layout measured on it", () => {
      expect(compileError([first, year(2026, 2025, { "forms.yaml": { ...F2026, forms: { F: F() } } })])).toBe(
        "rules/xx/2026/forms.yaml, forms.F: https://www.irs.gov/pub/irs-prior/f--2025.pdf is the 2025 form's address: a year prints only on its own year's PDF",
      );
      expect(compileError([first, year(2026, 2025, { "forms.yaml": { ...F2026, formLayout: { F: layout("a") } } })])).toBe(
        "rules/xx/2026/forms.yaml, formLayout.F: Measured on the 2025 PDF (the same SHA-256): measure this year's form with npm run form-layout",
      );
      expect(compileError([first, year(2026, 2025, { "forms.yaml": { forms: F2026.forms } })])).toBe(
        "rules/xx/2026/forms.yaml, forms.F: form-layout.yaml has no layout for this form: run npm run form-layout on its PDF",
      );
      expect(compileError([first, year(2026, 2025, { "forms.yaml": F2026 }), year(2027, 2026, { "forms.yaml": { forms: { F: F("https://www.irs.gov/pub/irs-prior/f--2026.pdf") }, formLayout: { F: layout("d") } } })])).toContain(
        "is the 2026 form's address",
      );
    });

    it("drops a form its publisher no longer has with null, and has no layout to remove", () => {
      expect(compileRules([first, year(2026, 2025, { "forms.yaml": { ...F2026, forms: { ...F2026.forms, G: null } } })], hash).formsNotOut).toBeUndefined();
      expect(compileError([first, year(2026, 2025, { "forms.yaml": { forms: { H: null } } })])).toBe("rules/xx/2026/forms.yaml, forms.H: Removes an entry that no earlier year has");
      expect(compileError([first, year(2026, 2025, { "forms.yaml": { formLayout: { G: null } } })])).toBe(
        "rules/xx/2026/forms.yaml, formLayout.G: A year inherits no form layout, so it has none to remove",
      );
    });

    it("stores the forms a year prints, and its forms not out by id, each read back as compiled", () => {
      expect(stored([first]).forms).toEqual(JSON.parse(JSON.stringify(compileRules([first], hash).forms)));
      expect(stored([first, year(2026, 2025, { "forms.yaml": F2026 })])).toMatchObject({ forms: { F: { sha256: "c".repeat(64) } }, formsNotOut: ["G"] });
      expect(stored([first, year(2026, 2025, {})])).toMatchObject({ forms: {}, formsNotOut: ["F", "G"] });
      // Two years on: F as the year between printed it, G as 2025 did.
      expect(stored([first, year(2026, 2025, { "forms.yaml": F2026 }), year(2027, 2026, {})])).toMatchObject({ forms: {}, formsNotOut: ["F", "G"] });
      expect(stored([first, year(2026, 2025, { "forms.yaml": { ...F2026, forms: { ...F2026.forms, G: null } } })])).not.toHaveProperty("formsNotOut");
    });
  });
});

describe("storing a rule set (node_modules/.taxi-rules/<country>-<year>.json)", () => {
  const first = year(2025, null, { "a.yaml": base }, {
    result: ["A.1", "A.2"],
    resultWhen: { "A.2": "line.A.1 > 0" },
    outcome: "A.2",
    balances: [{ name: "Tax", refund: "A.1", owing: "A.2" }],
    residency: "Lived here all year",
    reading: { documents: "Slips", notes: ["Box 1 is income"] },
  });
  const changes = {
    "a.yaml": {
      params: { rate: { label: "Rate", value: 12, source: "2026" } },
      lines: { "A.3": { label: "Other", formula: "sum(S.box2)" } },
    },
    "b.yaml": { questions: { status: null } },
  };

  it("stores a year that extends nothing whole", () => {
    expect(stored([first])).toEqual(JSON.parse(JSON.stringify(compileRules([first], hash))));
  });

  it("stores a year that extends another as what it changes: replaced and new entries, and null for each it removes", () => {
    const later = stored([first, year(2026, 2025, changes)]);
    expect(later).toMatchObject({ extends: 2025, country: "xx", year: 2026, filingUnit: "person" });
    expect(later.params).toEqual({ rate: { label: "Rate", value: "12", source: "2026" } });
    expect(later.lines).toEqual({ "A.3": { label: "Other", formula: "sum(S.box2)" } });
    expect(later.questions).toEqual({ status: null });
    expect([later.slips, later.hints]).toEqual([{}, {}]);
  });

  it("inherits the manifest of the year it extends, and stores what the year sets itself", () => {
    const later = stored([first, year(2026, 2025, changes)]);
    for (const field of ["result", "resultWhen", "outcome", "balances", "residency", "reading", "formsToAdd"]) expect(later, field).not.toHaveProperty(field);
    const own = stored([first, year(2026, 2025, changes, { result: ["A.2", "A.1"], residency: "Lived here all 2026" })]);
    expect([own.result, own.residency]).toEqual([["A.2", "A.1"], "Lived here all 2026"]);
    expect(own).not.toHaveProperty("outcome");
  });

  it("keeps the version of the whole compile", () => {
    const chain = [first, year(2026, 2025, changes)];
    expect(stored(chain).version).toBe(compileRules(chain, hash).version);
  });

  it("reads every rule set the app ships back as its compile, a year that extends another from its own entries", () => {
    for (const name of ruleSetNames()) {
      const [country, value] = name.split("-") as [Country, string];
      const compiled = JSON.stringify(compileNamed(name));
      expect(JSON.stringify(compiledRulesFor(country, Number(value))), name).toBe(compiled);
      expect(statSync(join(COMPILED_ROOT, `${name}.json`)).size, name).toBeLessThan(compiled.length);
    }
    const ca2026 = storedContent(JSON.parse(readFileSync(join(COMPILED_ROOT, "ca-2026.json"), "utf8")));
    expect(ca2026.extends).toBe(2025);
    const folder = readYear(join(RULES_ROOT, "ca", "2026")).files.map((file) => file.data as Record<string, object | undefined>);
    for (const section of ["params", "lines", "questions", "slips", "hints"]) {
      const own = new Set(folder.flatMap((data) => Object.keys(data[section] ?? {})));
      expect(Object.keys(ca2026[section] as object).filter((id) => !own.has(id)), section).toEqual([]);
    }
  }, 60_000);
});

describe("notes and identifier answers", () => {
  const withNote = {
    ...base,
    questions: { ...base.questions, idStatus: { type: "choice", ask: "Your number", identifier: true, options: ["have", "none"], default: "have" } },
    notes: {
      N: { text: "Write it in by {nextYear}", applies: 'answer.idStatus == "none"' },
      F: { text: "For you only", applies: 'answer.idStatus == "have"', worksheet: false },
    },
  };

  it("checks that a form to add names amounts of lines of the return", () => {
    const toAdd = (why: string) => [year(2025, null, { "rules.yaml": { ...base, formsToAdd: { F: { form: "Form F", why, applies: "line.A.2 > 0" } } } })];
    expect(() => compileRules(toAdd("because {line.A.2} is due"), hash)).not.toThrow();
    expect(compileError(toAdd("because {line.A.9} is due"))).toContain("{line.A.9}: no line A.9");
  });

  it("compiles a note with its years written in, on the worksheet unless it says not, and keeps it in a later year", () => {
    const compiled = compileRules([year(2025, null, { "rules.yaml": withNote })], hash);
    expect(compiled.notes).toEqual([
      { id: "N", text: "Write it in by {nextYear}", applies: 'answer.idStatus == "none"' },
      { id: "F", text: "For you only", applies: 'answer.idStatus == "have"', worksheet: false },
    ]);
    const rules = loadRuleSet(compiled);
    expect(rules.notes.map(({ id, text, worksheet }) => [id, text, worksheet])).toEqual([["N", "Write it in by 2026", true], ["F", "For you only", false]]);
    expect(rules.questions.get("idStatus")!.identifier).toBe(true);
    // A later year inherits the notes, storing nothing of them.
    expect(stored([year(2025, null, { "rules.yaml": withNote }), year(2026, 2025, {})])).not.toHaveProperty("notes");
    // A year without notes has none in its compiled rules.
    expect(compileRules([year(2025, null, { "rules.yaml": base })], hash)).not.toHaveProperty("notes");
  });

  it("keeps an amount required, and refuses required on anything but an amount with no default", () => {
    // An amount asked as a figure, never left as none by not adding it (Question.required; card 7351a7ae).
    const asked = (question: Record<string, unknown>) => [year(2025, null, { "rules.yaml": { ...base, questions: { q: { ask: "Asked", ...question } } } })];
    expect(loadRuleSet(compileRules(asked({ type: "money", required: true }), hash)).questions.get("q")!.required).toBe(true);
    expect(loadRuleSet(compileRules(asked({ type: "money" }), hash)).questions.get("q")!.required).toBeUndefined();
    for (const question of [{ type: "boolean", required: true }, { type: "count", required: true }, { type: "percent", required: true }, { type: "money", required: true, default: 0 }]) {
      expect(compileError(asked(question)), JSON.stringify(question)).toMatch(/Only an amount with no default is required/);
    }
  });

  it("refuses a note that isn't yes/no, an identifier answer that is a number, and a hint that changes one", () => {
    expect(compileError([year(2025, null, { "rules.yaml": { ...withNote, notes: { N: { text: "t", applies: "line.A.1" } } } })])).toMatch(/applies must be a yes\/no value/);
    expect(compileError([year(2025, null, { "rules.yaml": { ...base, questions: { n: { type: "money", ask: "Number", identifier: true } } } })])).toMatch(/never the number/);
    // A note's `when` is the return's condition before each dependant's `applies`: yes/no, and only for each dependant.
    const note = (fields: Record<string, unknown>) => [year(2025, null, { "rules.yaml": { ...base, notes: { N: { text: "t", applies: "true", ...fields } } } })];
    expect(() => compileRules(note({ each: "dependant", when: "line.A.1 > 0" }), hash)).not.toThrow();
    expect(compileError(note({ when: "line.A.1 > 0" }))).toMatch(/Only a form to add or a note for each dependant has a when/);
    expect(compileError(note({ each: "dependant", when: "line.A.1" }))).toMatch(/when must be a yes\/no value/);
    const hint = { kind: "saving", title: "T", text: "t", when: "true", change: { "answer.idStatus": '"none"' } };
    expect(compileError([year(2025, null, { "rules.yaml": { ...withNote, hints: { H: hint } } }, { outcome: "A.2" })])).toMatch(/A hint never changes idStatus/);
    // A state's folder has none, in the year compiled or in a year it extends.
    const stateFolder = (dir: string) => ({ path: `${dir}/states/zz/rules.yaml`, data: { notes: { N: { text: "t", applies: "true" } } } });
    const first = year(2025, null, { "rules.yaml": base });
    first.files.push(stateFolder(first.dir));
    expect(compileError([first])).toMatch(/A state's folder has no notes/);
    expect(compileError([first, year(2026, 2025, {})])).toMatch(/A state's folder has no notes/);
  });
});

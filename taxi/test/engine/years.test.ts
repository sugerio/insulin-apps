import { describe, expect, it } from "vitest";
import { compileRules, type SourceYear } from "../../src/app/shared/engine/compile.ts";
import { RuleError } from "../../src/app/shared/engine/errors.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { loadRuleSet, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { openYears, rulesFor } from "../../src/app/shared/rules/index.ts";

// `{year}`, `{nextYear}` and `{lastYear}` in a rule text a person reads are the years of the rule set they're read in,
// as in year.yaml's reading notes: a year that extends another, and keeps its texts, says its own year.

const manifest = (value: number, extendsYear: number | null) => ({
  country: "xx",
  year: value,
  filingUnit: "person",
  extends: extendsYear,
  result: ["A.2"],
  outcome: "A.2",
  residency: "Lived in the country all of {year}",
  reading: { documents: "tax slips for {year}", notes: ["An RRSP receipt from January 1 to March 2, {nextYear} goes in box 2.", "A notice of assessment for {lastYear} is last year's."] },
});

const texts = {
  params: { rate: { label: "Rate for {year}", value: "10%", source: "s" } },
  lines: {
    "A.1": { label: "Income in {year}", formula: "sum(S.box1)" },
    "A.2": { label: "Tax", formula: "round(line.A.1 * param.rate, 2) + line.A.3" },
    "A.3": { label: "Loss carried from {lastYear}", formula: 'if(answer.status == "married", unsupported("A loss from before {lastYear} isn\'t handled for {year} yet"), 0)' },
  },
  questions: {
    status: {
      type: "choice",
      ask: "Status on December 31, {year}",
      help: "As on your {lastYear} return",
      options: ["single", "married"],
      optionLabels: { single: "Single all of {year}", married: "Married by {nextYear}" },
      default: "single",
    },
    paid: { type: "boolean", ask: "Paid in {year}?", note: "Keep the receipts until {nextYear}.", default: false },
    deduction: { type: "money", ask: "Deduction", default: 0 },
  },
  slips: { S: { title: "Slip for {year}", about: "Income paid in {year}", boxes: { 1: "Income", 2: "From January 1 to March 2, {nextYear}" }, name: "S-{year}" } },
  hints: {
    claim: {
      kind: "saving",
      title: "Claim it for {year}",
      text: "Claimed on the {year} return, not the {nextYear} one.",
      when: "answer.deduction == 0",
      change: { "answer.deduction": 100 },
      amount: "line.A.1",
      amountLabel: "Income in {year}",
    },
    other: { kind: "info", title: "Filed apart", text: "Since {lastYear}.", when: "true", change: { "answer.deduction": 50 }, effectLabel: "Change for {year}" },
  },
  forms: { F: { title: "Form F ({year})", url: "https://example.com/f.pdf", applies: "true", fields: { taxYear: { write: "{year}" } } } },
  formLayout: { F: { sha256: "0".repeat(64), pages: 1, rows: {}, text: { taxYear: [1, 10, 10, 40] } } },
  formsToAdd: { G: { form: "Form G ({year})", why: "It carries the {nextYear} amount.", applies: "line.A.1 > 0" } },
};

const folder = (value: number, extendsYear: number | null, files: Record<string, unknown>): SourceYear => ({
  dir: `rules/xx/${value}`,
  files: [
    { path: `rules/xx/${value}/year.yaml`, data: manifest(value, extendsYear) },
    ...Object.entries(files).map(([name, data]) => ({ path: `rules/xx/${value}/${name}`, data })),
  ],
});

const compile = (chain: SourceYear[]) => loadRuleSet(compileRules(chain, () => "test"));
const rules2025 = compile([folder(2025, null, { "a.yaml": texts })]);
// A year prints only the forms it lists itself, on its own year's PDF (compile.ts): 2026 lists Form F again.
const forms2026 = {
  forms: { F: { ...texts.forms.F, url: "https://example.com/f-2026.pdf" } },
  formLayout: { F: { ...texts.formLayout.F, sha256: "1".repeat(64) } },
};
const rules2026 = compile([folder(2025, null, { "a.yaml": texts }), folder(2026, 2025, { "forms.yaml": forms2026 })]);

/** Every text a person reads in the fixture, as the loaded rule set gives it. */
function read(rules: RuleSet) {
  const status = rules.questions.get("status")!;
  const paid = rules.questions.get("paid")!;
  const slip = rules.slips.get("S")!;
  const claim = rules.hints.get("claim")!;
  const form = rules.forms.get("F")!;
  const write = form.fields.find((field) => field.kind === "write");
  const evaluation = new Evaluation(rules, {
    year: rules.year,
    people: [{ id: "p", name: "Alex", role: "self", birthDate: "1980-04-02", province: "ON" }],
    family: { maritalStatus: "married", dependants: [] },
    answers: { p: { status: "married" } },
    slips: [],
  });
  return {
    ask: status.ask,
    help: status.help,
    optionLabels: status.optionLabels,
    note: paid.note,
    hint: [claim.title, claim.text, claim.amount!.label, rules.hints.get("other")!.effectLabel],
    unsupported: evaluation.explain("p", "line.A.3").notes,
    labels: [rules.params.get("rate")!.label, rules.lines.get("A.1")!.label, rules.lines.get("A.3")!.label],
    slip: [slip.title, slip.about, slip.boxes["2"], slip.name],
    forms: [form.title, write?.kind === "write" ? write.text : null, rules.formsToAdd[0]!.form, rules.formsToAdd[0]!.why],
    year: [rules.residency, rules.reading.documents, ...rules.reading.notes],
  };
}

describe("the year in rule texts", () => {
  it("fills in {year}, {nextYear} and {lastYear} in each kind of text a person reads, for the rule set's year", () => {
    expect(read(rules2026)).toEqual({
      ask: "Status on December 31, 2026",
      help: "As on your 2025 return",
      optionLabels: { single: "Single all of 2026", married: "Married by 2027" },
      note: "Keep the receipts until 2027.",
      hint: ["Claim it for 2026", "Claimed on the 2026 return, not the 2027 one.", "Income in 2026", "Change for 2026"],
      unsupported: ["A loss from before 2025 isn't handled for 2026 yet"],
      labels: ["Rate for 2026", "Income in 2026", "Loss carried from 2025"],
      slip: ["Slip for 2026", "Income paid in 2026", "From January 1 to March 2, 2027", "S-2026"],
      forms: ["Form F (2026)", "2026", "Form G (2026)", "It carries the 2027 amount."],
      year: [
        "Lived in the country all of 2026",
        "tax slips for 2026",
        "An RRSP receipt from January 1 to March 2, 2027 goes in box 2.",
        "A notice of assessment for 2025 is last year's.",
      ],
    });
  });

  it("reads the same texts as the year they are written in, in the year that writes them", () => {
    const texts2025 = read(rules2025);
    expect(texts2025.ask).toBe("Status on December 31, 2025");
    expect(texts2025.unsupported).toEqual(["A loss from before 2024 isn't handled for 2025 yet"]);
    expect(texts2025.slip[2]).toBe("From January 1 to March 2, 2026");
    // The formula's text, as an explanation shows it, says the year too; its parts compare as written.
    expect(rules2026.lines.get("A.3")!.text).toBe('if(answer.status == "married", unsupported("A loss from before 2025 isn\'t handled for 2026 yet"), 0)');
  });

  it("names a form not out yet as the year it isn't out for", () => {
    const notOut = compile([folder(2025, null, { "a.yaml": texts }), folder(2026, 2025, {})]);
    expect(notOut.forms.size).toBe(0);
    expect(notOut.formsNotOut.map((form) => form.title)).toEqual(["Form F (2026)"]);
  });

  it("refuses a name in braces that isn't one of the three, and a year in an option, which is the answer stored", () => {
    const error = (questions: object) => {
      try {
        compileRules([folder(2025, null, { "a.yaml": { ...texts, questions: { ...texts.questions, ...questions } } })], () => "test");
      } catch (caught) {
        if (caught instanceof RuleError) return caught.message;
        throw caught;
      }
      throw new Error("compiled");
    };
    expect(error({ paid: { ...texts.questions.paid, ask: "Paid in {Year}?" } })).toBe("rules/xx/2025/a.yaml, questions.paid: {Year} isn't a year: write {year}, {nextYear} or {lastYear}");
    expect(error({ status: { ...texts.questions.status, options: ["single", "married", "{year}"] } })).toBe("rules/xx/2025/a.yaml, questions.status: An option is a value: write {year} in its optionLabels");
  });

  it("leaves no name in braces in the texts of the rules of every year the app offers", () => {
    for (const country of ["ca", "us"] as const) {
      for (const year of openYears(country)) {
        const rules = rulesFor(country, year)!;
        const shown = [
          ...[...rules.questions.values()].flatMap((question) => [question.ask, question.help, question.note, ...Object.values(question.optionLabels ?? {})]),
          ...[...rules.hints.values()].flatMap((hint) => [hint.title, hint.text, hint.amount?.label, hint.effectLabel]),
          ...[...rules.slips.values()].flatMap((slip) => [slip.title, slip.about, ...Object.values(slip.boxes)]),
          ...rules.reading.notes,
        ];
        expect(shown.filter((text) => text?.includes("{")), `${country}-${year}`).toEqual([]);
      }
    }
    // Canada's 2026 and the United States' 2026 are among them, and each says its own year.
    expect(openYears("ca")).toContain(2026);
    expect(rulesFor("ca", 2026)!.questions.get("died")!.optionLabels!.inYear).toBe("Yes, in 2026");
    expect(openYears("us")).toContain(2026);
    expect(rulesFor("us", 2026)!.questions.get("died")!.optionLabels!.afterYear).toBe("Yes, in 2027, before this 2026 return was filed");
  });
});

import { describe, expect, it } from "vitest";
import type { Formula } from "../../src/app/shared/engine/formula.ts";
import { loadRuleSet, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";

// The years in Canada's rule texts. rules/ca/2026/ extends 2025 and keeps most of its texts, so a text a person reads
// writes the rule set's years as {year}, {nextYear} and {lastYear} (withYears, engine/rules.ts): 2026 then says 2026
// where 2025 says 2025. A birth year is {year-<n>} and a figure names its param, {param.<id>} (inherited-texts.test.ts),
// so a birth-year cohort or a limit quoted in an unsupported() reason moves with the year too.

const rules2025 = rulesFor("ca", 2025)!;
const rules2026 = rulesFor("ca", 2026)!;

/** The unsupported() reasons of a formula. */
function reasons(formula: Formula): string[] {
  switch (formula.kind) {
    case "call": {
      const reason = formula.args[0];
      return [...(formula.name === "unsupported" && reason?.kind === "string" ? [reason.value] : []), ...formula.args.flatMap(reasons)];
    }
    case "unary":
      return reasons(formula.operand);
    case "binary":
      return [...reasons(formula.left), ...reasons(formula.right)];
    default:
      return [];
  }
}

/**
 * Dates in law that a text writes out on purpose, by where it is: each is the same whatever the return's year, so it
 * isn't a year of the return to write as {year} or {lastYear}. Each must still be in its text.
 */
const DATES_IN_LAW: Record<string, string[]> = {
  // An eligible manufacturing building is acquired after November 3, 2025 (Income Tax Regulations 1104(2)), and one
  // being built on November 4, 2025 counts its earlier cost (1102(25.1)): Bill C-31, S.C. 2026, c. 33, ss. 116 and 117.
  "questions.businessBuildingSeparateClass": ["November 3, 2025"],
  "questions.rentalBuildingSeparateClass": ["November 3, 2025"],
  "questions.businessManufacturingBuilding": ["November 3, 2025", "November 4, 2025"],
  "questions.rentalManufacturingBuilding": ["November 3, 2025", "November 4, 2025"],
  // A new purpose-built residential rental's construction began after April 15, 2024 (1104(2)): Bill C-15, S.C. 2026,
  // c. 3, s. 106(1).
  "questions.rentalPurposeBuilt": ["April 15, 2024"],
};
/** A text without the dates in law it writes out on purpose. */
const withoutDates = ([where, text]: [string, string]) => (DATES_IN_LAW[where] ?? []).reduce((rest, date) => rest.replaceAll(date, ""), text);

/** Every text a person reads in a loaded rule set, by where it is, with its years written in. */
function personTexts(rules: RuleSet): [string, string][] {
  const each = (where: string, values: (string | undefined)[]) =>
    values.filter((text): text is string => text !== undefined).map((text): [string, string] => [where, text]);
  return [
    ...[...rules.params.values()].flatMap((param) => each(`params.${param.id}`, [param.label])),
    ...[...rules.lines.values()].flatMap((line) => each(`lines.${line.id}`, [line.label, ...reasons(line.formula)])),
    ...[...rules.questions.values()].flatMap((question) =>
      each(`questions.${question.id}`, [question.ask, question.help, question.note, ...Object.values(question.optionLabels ?? {})]),
    ),
    ...[...rules.hints.values()].flatMap((hint) => each(`hints.${hint.id}`, [hint.title, hint.text, hint.amount?.label, hint.effectLabel])),
    ...[...rules.slips.values()].flatMap((slip) => each(`slips.${slip.id}`, [slip.title, slip.about, slip.name, ...Object.values(slip.boxes)])),
    ...rules.formsToAdd.flatMap((form) => each(`formsToAdd.${form.id}`, [form.form, form.why])),
    ...rules.notes.flatMap((note) => each(`notes.${note.id}`, [note.text])),
    ...rules.formsNotOut.flatMap((form) => each(`formsNotOut.${form.id}`, [form.title])),
    ...each("residency", [rules.residency]),
    ...each("reading", [rules.reading.documents, ...rules.reading.notes]),
  ];
}

/** The text of a rule set at `where` (`questions.hasEmploymentIncome`), each kind of text joined in order. */
const at = (rules: RuleSet, where: string) =>
  personTexts(rules)
    .filter(([place]) => place === where)
    .map(([, text]) => text)
    .join(" | ");

/** Each year in a text a year on: 2025 is 2026, and a birth year of 2009 is 2010. */
const yearOn = (text: string) => text.replace(/\b(19|20)\d\d\b/g, (year) => String(Number(year) + 1));

describe("the year in the Canadian rule texts", () => {
  it("reads 2026 in the 2026 rules where the 2025 rules read 2025, and 2025 for last year where they read 2024", () => {
    const picks = [
      "questions.hasEmploymentIncome", // A T4 from each employer you worked for in {year}.
      "questions.trainingCreditLimit", // … from your {lastYear} notice of assessment; half your {year} tuition …
      "questions.publicTransitPaid", // … 65 or older on December 31, {lastYear}.
      "questions.spouseNetIncome",
      "hints.rrspNowOrLater",
      "slips.NOA", // Notice of assessment for {lastYear}
      "params.daysInYear",
      "lines.S11.9", // Unused federal tuition from your {lastYear} notice of assessment
      "lines.HH.spouseWorldIncome",
      "lines.AB428.71", // a province's: Alberta political contributions made in {year}
      "lines.NSS11.1",
      "lines.QCD.12", // Quebec's: Lived alone in a dwelling throughout {year}
    ];
    for (const where of picks) {
      const before = at(rules2025, where);
      expect(before, where).toMatch(/\b202[45]\b/);
      expect(at(rules2026, where), where).toBe(yearOn(before));
    }
    expect(rules2025.questions.get("hasEmploymentIncome")!.help).toBe("A T4 from each employer you worked for in 2025.");
    expect(rules2026.questions.get("hasEmploymentIncome")!.help).toBe("A T4 from each employer you worked for in 2026.");
    expect(rules2026.slips.get("NOA")!.title).toBe("Notice of assessment for 2025");
  });

  it("leaves no 2025 or 2024 written in a text of the 2026 rules: 2025 there is last year, {lastYear}", () => {
    // Read a century on, every year a text writes as {year}, {nextYear} or {lastYear} moves with it: a text that still
    // names 2025 or 2024 has it written in. None is left on purpose but a date in law, the same in every year
    // (DATES_IN_LAW).
    const later = loadRuleSet({ ...compiledRulesFor("ca", 2026)!, year: 2126 });
    expect(personTexts(later).filter((each) => /\b202[45]\b/.test(withoutDates(each)))).toEqual([]);
    for (const [where, dates] of Object.entries(DATES_IN_LAW)) for (const date of dates) expect(at(later, where), where).toContain(date);
    // In 2026 itself, 2024 is never right, and a text that reads 2025 says last year.
    expect(personTexts(rules2026).filter((each) => /\b2024\b/.test(withoutDates(each)))).toEqual([]);
    expect(personTexts(rules2026).some(([, text]) => /\b2025\b/.test(text))).toBe(true);
  });

  it("names 2026's birth years where the formulas go by age: each cohort a year on", () => {
    const cohorts = [
      "params.childCareUnder7", // born in 2019 or later (2025): under 7 at the end of the year
      "params.childCare7to16",
      "lines.T778.1",
      "lines.T778.3",
      "lines.MB428A.8", // born in 2007 or earlier: 18 or older at the end of the year
      "lines.MB479.15",
      "lines.SK428.18", // born in 2007 or later: under 18 at some time in the year
      "params.skChildAmount",
      "questions.childActivityFees", // Quebec's children's activities, born from 2009 to 2019 (2025)
    ];
    for (const where of cohorts) {
      const before = at(rules2025, where);
      expect(before, where).toMatch(/\b20[01]\d\b/);
      expect(at(rules2026, where), where).toBe(yearOn(before));
    }
    expect(rules2025.questions.get("childActivityFees")!.help).toContain("for a child born from 2009 to 2019");
    expect(rules2026.questions.get("childActivityFees")!.help).toContain("for a child born from 2010 to 2020");
  });

  it("writes the years in the source notes 2026 keeps from 2025, which the worksheet and the explanations show", () => {
    // A line's or a param's source is printed beside its amount on the worksheet and under it in how it was worked
    // out. A note that states a year of the return writes it as {year}, {nextYear} or {lastYear}; one that cites a
    // document by its year (RC4018, "for 2024 and later years") keeps it.
    const citations = ["lines.RES.full", "params.ccaRiipFactor", "params.peWellnessMaxPerChild"];
    const compiled2025 = compiledRulesFor("ca", 2025)!;
    const compiled2026 = compiledRulesFor("ca", 2026)!;
    const later = loadRuleSet({ ...compiled2026, year: 2126 });
    const kept = [
      ...[...later.params.values()].filter((param) => compiled2026.params[param.id]!.source === compiled2025.params[param.id]?.source).map((param): [string, string] => [`params.${param.id}`, param.source]),
      ...[...later.lines.values()].filter((line) => compiled2026.lines[line.id]!.source === compiled2025.lines[line.id]?.source).map((line): [string, string] => [`lines.${line.id}`, line.source ?? ""]),
    ];
    expect(kept.length).toBeGreaterThan(1000);
    expect(kept.filter(([where, source]) => /\b202[45]\b/.test(source) && !citations.includes(where))).toEqual([]);
    expect(rules2025.lines.get("ON479.14")!.source).toContain("65 or older on December 31, 2024 (66 or older at the end of 2025)");
    expect(rules2026.lines.get("ON479.14")!.source).toContain("65 or older on December 31, 2025 (66 or older at the end of 2026)");
    expect(rules2026.lines.get("SUGGEST.unusedTuition")!.source).toBe("Your 2025 notice of assessment");
    expect(rules2026.params.get("mbChildAgeLimit")!.source).toContain("children born in 2008 or later (18 or younger at the end of 2026)");
  });

  it("quotes each year's own limit when it refuses adoption expenses or net federal supplements", () => {
    const limits = { "T1.25000": "oasRecoveryThreshold", "T1.31300": "adoptionMax", "AB428.31": "abAdoptionMax", "ON428.23": "onAdoptionMax", "NL428.34": "nlAdoptionMax" };
    for (const rules of [rules2025, rules2026]) {
      for (const [line, param] of Object.entries(limits)) {
        const limit = `$${Number(rules.params.get(param)!.value.toString()).toLocaleString("en-US")}`;
        const [reason, ...more] = reasons(rules.lines.get(line)!.formula);
        expect(more, `${rules.year} ${line}`).toEqual([]);
        expect(reason, `${rules.year} ${line}`).toContain(` over ${limit} `);
      }
    }
    expect(reasons(rules2025.lines.get("T1.31300")!.formula)).toEqual(["Adoption expenses over $19,580 for more than one child are claimed child by child, which this app doesn't handle yet"]);
    expect(reasons(rules2026.lines.get("T1.31300")!.formula)).toEqual(["Adoption expenses over $19,972 for more than one child are claimed child by child, which this app doesn't handle yet"]);
  });
});

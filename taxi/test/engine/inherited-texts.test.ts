import { describe, expect, it } from "vitest";
import { compileRules, type SourceYear } from "../../src/app/shared/engine/compile.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import type { CompiledRules } from "../../src/app/shared/engine/rules.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { compiledRulesFor, rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";
import { compiledTexts, loadedTexts, reasons } from "../support/rule-texts.ts";
import written2025 from "../fixtures/ca-2025-written-texts.json" with { type: "json" };

// The texts a year keeps from the year it extends. A later year's folder holds only what changes, so a line's source,
// a param's, an unsupported() reason, a question or a filing note it doesn't override is the earlier year's text, and
// a return of the later year shows it: on the worksheet, in the explanations, on Finish. Such a text quotes a figure
// as ${param.<id>} (or {param.<id>%}) and a birth year as {year-<n>} (withParams, withYears in engine/rules.ts), so
// each year shows its own: none quotes, as written, the value of a param that changes between the two years, or a
// birth year. Every year that extends another is checked: ca-2026 and us-2026 today, and each later year when its
// rules are compiled.

/** Each year the app ships that extends the year before it. */
const pairs = storedRuleFiles()
  .map((name) => /^([a-z]{2})-(\d{4})$/.exec(name))
  .filter((match) => match !== null)
  .map((match) => ({ country: match[1] as Country, year: Number(match[2]) }))
  .filter(({ country, year }) => compiledRulesFor(country, year - 1) !== undefined);

/**
 * What a text a year keeps writes out on purpose, by the year and `<where>: <figure>` (or `<where>: born <year>`), with
 * why. The check counts a figure that is the number of a changed param its entry reads, even through other lines, or
 * that no param has in both years; a figure listed here is neither of the year's params, or waits on a change of its
 * own.
 */
const EXCEPTIONS: Record<string, Record<string, string>> = {
  "ca-2026": {
    "questions.hasInvestmentIncome.help: $50": "a T5 is issued for $50 or more of interest, which no param holds (Quebec's qcPoliticalFirst was $50 in 2025)",
    "hints.interestWithoutSlip.text: $50": "the same $50 for a T5",
    "questions.qcForestProducer.help: 85%": "the property tax refund for forest producers is 85% of the eligible expenses, which no param holds (Quebec's qcPoliticalFirstRate was 85% in 2025)",
  },
  "us-2026": {
    "lines.CAL.creditSteps.label: $2,500": "California's AGI limitation goes in steps of $2,500 ($1,250), not the dependent care benefits limit its federal AGI reads",
    "lines.CAL.creditSteps.source: $2,500": "the same steps",
    "lines.S8812.20.label: $2,500": "Schedule 8812's earned income floor, actcEarnedFloor, which doesn't change; line 19 reads it",
    "lines.NYS.nycEicRate.source: $5,000": "a band of New York City's EIC rate table, not the dependent care benefits limit",
    // California's and New York's 2025 rules, which us-2026 keeps until their own 2026 folders replace them: that build,
    // SUG-4238, writes these texts for 2026 and takes them from this list (the US rules area is held by other pull
    // requests until then).
    "lines.SCA.17C.source: $40,000": "the federal SALT limit (saltCap) in California's 2025 rules: SUG-4238",
    "lines.SP.22.source: born 2002": "the Certain January 1 Birthdays example of California's 2025 Schedule P: SUG-4238",
    "lines.CAL.eitcAge.source: born 2008": "California's 2025 EITC age, born on or before January 1, 2008: SUG-4238",
    "lines.CAL.ownSenior.source: born 2026": "the Form 540 Booklet's 2025 sentence on a 65th birthday on January 1, 2026: SUG-4238",
    "lines.NYS.carePlanLimit.label: $5,000": "the dependent care benefits limit (careBenefitsMax) in New York's 2025 rules: SUG-4238",
    "lines.NYS.carePlanLimit.source: $5,000": "the same limit: SUG-4238",
    // A qualifying surviving spouse's child (main's #99), whose source quotes the qualifying relative's gross income limit:
    // it waits on a change of its own, which writes ${param.relativeIncomeLimit} ($5,300 in 2026), as
    // rules/us/2025/dependants.yaml is held by other pull requests (#125, #127).
    "lines.DEP.qssChild.source: $5,200": "the qualifying relative's gross income limit (relativeIncomeLimit) in the 2025 QSS condition 2: a change of its own",
  },
};

/** A param's numbers, by where they are in it: `value`, or a bracket's `0.upTo`, `0.rate`, `0.base`. */
function numbersOf(value: CompiledRules["params"][string]["value"]): Map<string, string> {
  if (typeof value === "string") return new Map([["value", value]]);
  return new Map(
    value.flatMap((row, n) =>
      (["upTo", "rate", "base"] as const).flatMap((field) => (row[field] === undefined || row[field] === null ? [] : [[`${n}.${field}`, row[field]] as [string, string]])),
    ),
  );
}

/**
 * The params' numbers in the earlier year, by number, with the params they are in: those that are different in the
 * later year (or gone from it), and those that are the same.
 */
function changes(earlier: CompiledRules, later: CompiledRules) {
  const changed = new Map<string, Set<string>>();
  const unchanged = new Map<string, Set<string>>();
  for (const [id, param] of Object.entries(earlier.params)) {
    const after = later.params[id] === undefined ? new Map<string, string>() : numbersOf(later.params[id]!.value);
    for (const [where, number] of numbersOf(param.value)) {
      const into = after.get(where) === number ? unchanged : changed;
      const value = Dec.from(number).toString();
      into.set(value, (into.get(value) ?? new Set()).add(id));
    }
  }
  return { changed, unchanged };
}

/**
 * The figures a text writes out, each with the number it is: "$93,454" is 93454, "1.64%" is 0.0164 and "× 15.625"
 * 15.625. A whole number with no dollar sign, comma or percent sign (`bare`) is mostly a line number, an age or a
 * count: it counts only as a figure of a param its entry works with.
 */
function figuresIn(text: string): { written: string; value: string; bare: boolean }[] {
  return [...text.matchAll(/(\$\s?)?(\d[\d,]*\d|\d)(\.\d+)?(\s?%)?/g)].map((match) => {
    const [written, dollar, digits, fraction, percent] = match;
    const number = Dec.from(`${digits!.replaceAll(",", "")}${fraction ?? ""}`);
    const bare = !dollar && !percent && !fraction && !digits!.includes(",");
    return { written: written.trim(), value: (percent ? number.divideTo(100, 12, "HALF_EVEN") : number).toString(), bare };
  });
}

/**
 * A birth year written as a number: "born in 1960 or earlier", "Born from 2009 to 2019", "born on or before January 1,
 * 2008", "date of birth before 1961", "a 65th birthday on January 1, 2026".
 */
const birthYears = (text: string) =>
  [...text.matchAll(/\b(?:born|birth|birthday)\b.{0,32}?\b((?:18|19|20)\d\d)\b(?:\s+(?:to|and)\s+((?:18|19|20)\d\d)\b)?/gi)].flatMap((match) =>
    match.slice(1).filter((year) => year !== undefined),
  );

/**
 * What each text a later year keeps from the earlier year it extends writes out that it shouldn't, as
 * `<where>: <figure>` with the changed params that have that figure, or `<where>: born <year>`. A figure is the param
 * its entry reads itself, when one has it in both years and no param it reads that changes has it too (a text may
 * write out a param that doesn't change); otherwise it counts when it is a number of a changed param the entry works
 * with, through the lines it reads, or, written as an amount or a rate, when no param has it in both years.
 */
function writtenOut(earlier: CompiledRules, later: CompiledRules): Map<string, string> {
  const { changed, unchanged } = changes(earlier, later);
  const before = new Map(compiledTexts(earlier).map((text) => [text.where, text.text]));
  const found = new Map<string, string>();
  for (const { where, text, params, own } of compiledTexts(later)) {
    if (before.get(where) !== text) continue;
    for (const { written, value, bare } of figuresIn(text)) {
      const of = [...(changed.get(value) ?? [])];
      if (of.length === 0) continue;
      // A figure a param it reads has in both years is that param, unless a param it reads that changes has it too.
      if (!of.some((param) => own.has(param)) && [...(unchanged.get(value) ?? [])].some((param) => own.has(param))) continue;
      if (of.some((param) => params.has(param)) || (!bare && !unchanged.has(value))) found.set(`${where}: ${written}`, of.sort().join(", "));
    }
    for (const born of birthYears(text)) found.set(`${where}: born ${born}`, "a birth year");
  }
  return found;
}

const rules2025 = rulesFor("ca", 2025)!;
const rules2026 = rulesFor("ca", 2026)!;

describe("the texts a year keeps from the year it extends", () => {
  it("checks every year that extends another: ca-2026 and us-2026 are among them", () => {
    expect(pairs).toEqual(expect.arrayContaining([{ country: "ca", year: 2026 }, { country: "us", year: 2026 }]));
  });

  it.each(pairs)("$country-$year writes no figure of a param that changes, and no birth year, as a number", ({ country, year }) => {
    const exceptions = EXCEPTIONS[`${country}-${year}`] ?? {};
    const found = writtenOut(compiledRulesFor(country, year - 1)!, compiledRulesFor(country, year)!);
    expect([...found].filter(([text]) => !(text in exceptions)).map(([text, params]) => `${text} (${params})`)).toEqual([]);
    // An exception the check no longer finds has been fixed: it goes from the list.
    expect(Object.keys(exceptions).filter((text) => !found.has(text))).toEqual([]);
  });

  it("gives 2026's OAS recovery threshold, $95,323, where 2025's gives $93,454", () => {
    expect(rules2025.lines.get("T1.23500")!.source).toContain(" over $93,454, up to the OAS");
    expect(rules2026.lines.get("T1.23500")!.source).toContain(" over $95,323, up to the OAS");
    expect(reasons(rules2025.lines.get("T1.25000")!.formula)).toEqual(["Net federal supplements with net income over $93,454 (line 25000) aren't handled by this app yet"]);
    expect(reasons(rules2026.lines.get("T1.25000")!.formula)).toEqual(["Net federal supplements with net income over $95,323 (line 25000) aren't handled by this app yet"]);
    // The explanation shows the formula with its reason, as the year writes it.
    expect(rules2026.lines.get("T1.25000")!.text).toContain('unsupported("Net federal supplements with net income over $95,323 (line 25000)');
  });

  it("names 2026's age amount cohort, born in 1961 or earlier, federally and in each province and territory", () => {
    const ageAmounts = ["T1.30100", "AB428.17", "BC428.17", "MB428.10", "NB428.10", "NL428.17", "NS428.10", "NT428.10", "NU428.10", "ON428.10", "PE428.10", "SK428.10"];
    for (const line of ageAmounts) {
      expect(rules2025.lines.get(line)!.source, line).toContain("for people born in 1960 or earlier, $");
      expect(rules2026.lines.get(line)!.source, line).toContain("for people born in 1961 or earlier, $");
    }
    expect(rules2026.lines.get("T1.30100")!.source).toBe(
      "Federal Worksheet, line 30100: for people born in 1961 or earlier, $9,208 less 15% of net income over $46,432 (both amounts prorated for a part-year resident: canada.ca, Completing your return for newcomers, Example 2)",
    );
    expect(rules2026.lines.get("SK428.19")!.source).toBe("SK428 line 19 (58220): for people born in 1961 or earlier, whatever their income");
  });

  it("reads every 2025 text that names a param or a birth year as the 2025 rules read it before they named them", () => {
    // ca-2025-written-texts.json holds each such text as a 2025 return showed it before (the rule files then wrote the
    // figure and the year out), so naming them changed nothing a 2025 return shows. A 2025 text that names a param or
    // a birth year is listed there with its 2025 reading.
    const loaded = loadedTexts(rules2025);
    const naming = compiledTexts(compiledRulesFor("ca", 2025)!).filter(({ text }) => /\{param\.|\{year-\d/.test(text));
    expect(naming.length).toBeGreaterThan(150);
    expect(Object.fromEntries(naming.map(({ where }) => [where, loaded.get(where)]))).toEqual(written2025);
  });
});

describe("the check of the texts a year keeps", () => {
  // A year and the year after it that changes two of its params: `high` (5,000 to 5,100, as `low` stays 5,000) and
  // `limit` (93,454 to 95,323). Each text the check must find writes out one of them, or a birth year.
  const manifest = (value: number, extendsYear: number | null) => ({ country: "xx", year: value, filingUnit: "person", extends: extendsYear, result: ["A.2"], outcome: "A.2" });
  const folder = (value: number, extendsYear: number | null, data: unknown): SourceYear => ({
    dir: `rules/xx/${value}`,
    files: [
      { path: `rules/xx/${value}/year.yaml`, data: manifest(value, extendsYear) },
      { path: `rules/xx/${value}/a.yaml`, data },
    ],
  });
  const params = {
    low: { label: "Low", value: 5000, source: "s" },
    high: { label: "High", value: 5000, source: "s" },
    limit: { label: "Limit", value: 93454, source: "s" },
  };
  const rules = {
    params,
    lines: {
      "A.1": { label: "Income", formula: "sum(S.box1)" },
      "A.2": { label: "Both amounts", formula: "min(line.A.1, param.low) + min(line.A.1, param.high)", source: "Each up to $5,000" },
      "A.3": { label: "Over the limit", formula: "max(0, line.A.1 - param.limit)", source: "Line 3: income over 93454 dollars" },
      "A.4": { label: "Born in 1960 or earlier", formula: "line.A.1", source: "If your 65th birthday is on January 1, 2026" },
      "A.5": { label: "Low amount", formula: "min(line.A.1, param.low)", source: "Line 5: up to $5,000" },
      "A.6": { label: "Over the limit, named", formula: "line.A.3", source: "Over ${param.limit}, for people born in {year-65} or earlier" },
    },
    questions: { paid: { type: "boolean", ask: "Paid over $93,454?", help: "Line 12, as 2 slips show", default: false } },
    slips: { S: { title: "Slip", about: "Income", boxes: { 1: "Income" } } },
  };
  const changed = { params: { high: { ...params.high, value: 5100 }, limit: { ...params.limit, value: 95323 } } };
  const earlier = compileRules([folder(2025, null, rules)], () => "test");
  const later = compileRules([folder(2025, null, rules), folder(2026, 2025, changed)], () => "test");

  it("finds a figure of a param that changes, written as an amount, a bare number or in a question, and a birth year", () => {
    expect(Object.fromEntries(writtenOut(earlier, later))).toEqual({
      // A.2 reads low, which stays 5,000, and high, which doesn't: either may be meant.
      "lines.A.2.source: $5,000": "high",
      "lines.A.3.source: 93454": "limit",
      "lines.A.4.label: born 1960": "a birth year",
      "lines.A.4.source: born 2026": "a birth year",
      "questions.paid.ask: $93,454": "limit",
    });
  });
});

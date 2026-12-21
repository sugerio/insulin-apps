import { loadRuleSet, type CompiledRules, type RuleSet } from "../engine/rules.ts";
import { readStoredRules } from "../engine/stored.ts";
import ca2025 from "./ca-2025.json" with { type: "json" };
import ca2026 from "./ca-2026.json" with { type: "json" };
import us2025 from "./us-2025.json" with { type: "json" };
import type { Country } from "../people.ts";

// The compiled rule sets the app ships, by country and year, in their stored form (engine/stored.ts: a year that
// extends another holds what it changes). They are generated from rules/<country>/<year>/ by `npm run rules`; never
// edit the JSON by hand.

const COMPILED: Record<Country, Record<number, unknown>> = { ca: { 2025: ca2025, 2026: ca2026 }, us: { 2025: us2025 } };

// The years open for each country: offered on Returns (`GET /api/years`), started and reached by the year routes. A
// year's rules land over several builds, and each merge is a release, so compiling a year doesn't open it: it opens
// for a country once all its rules there are in (federal, and each state, province and territory Taxi prepares).
// Until then only the tests, `npm run rules:try` and the golden cases compute it. Every open year is compiled.
const OPEN: Record<Country, readonly number[]> = { ca: [2025], us: [2025] };
const loaded = new Map<string, RuleSet>();

/** The years open for a country, oldest first. */
export function openYears(country: Country): number[] {
  return [...OPEN[country]].sort((a, b) => a - b);
}

/** Whether a year is open for a country. */
export function isOpen(country: Country, year: number): boolean {
  return OPEN[country].includes(year);
}

/** The rules for a country's year, open or not, or undefined when the app has none. */
export function rulesFor(country: Country, year: number): RuleSet | undefined {
  const key = `${country}-${year}`;
  const known = loaded.get(key);
  if (known) return known;
  const compiled = compiledRulesFor(country, year);
  if (compiled === undefined) return undefined;
  const ruleSet = loadRuleSet(compiled);
  loaded.set(key, ruleSet);
  return ruleSet;
}

/** A country's year as `npm run rules` compiled it, read from its file and the years it extends, or undefined. */
export function compiledRulesFor(country: Country, year: number): CompiledRules | undefined {
  const stored = COMPILED[country]?.[year];
  if (stored === undefined) return undefined;
  return readStoredRules(stored, (base) => {
    const compiled = compiledRulesFor(country, base);
    if (!compiled) throw new Error(`${country}-${year} extends ${base}, which the app has no rules for`);
    return compiled;
  });
}

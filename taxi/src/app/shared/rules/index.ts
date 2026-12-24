import { loadRuleSet, type CompiledRules, type RuleSet } from "../engine/rules.ts";
import { rulesFromFiles } from "../engine/stored.ts";
import type { Country } from "../people.ts";

// The compiled rule sets the app ships, by country and year, in their stored form (engine/stored.ts: a year that
// extends another holds what it changes, and each state with a folder of its own, such as rules/us/2026/states/il/,
// is a file of its own, us-2026-il.json, added to its year's). They are generated from rules/<country>/<year>/ by
// `npm run rules` and aren't kept in git: npm run dev, typecheck, test and build run it first (package.json), so every
// checkout writes its own. Never edit the JSON by hand. Every file here is bundled, found by its name, so a new year's
// or a new state's file needs no line here: Vite (the build, the dev server and Vitest) reads them with
// import.meta.glob; a script run by Node reads them from disk instead (scripts/rules-source.ts). They are read on first
// use, not when this module loads: drizzle-kit loads db/schema.ts, and through shared/people.ts this module, without Vite.
let files: Readonly<Record<string, unknown>> | undefined;
const storedFiles = (): Readonly<Record<string, unknown>> =>
  (files ??= storedFilesByName(import.meta.glob<unknown>("./*.json", { eager: true, import: "default" })));

/**
 * The files import.meta.glob found (`./us-2026-il.json`), by name (`us-2026-il`). None at all means `npm run rules`
 * never ran here (a vite started without npm run): that fails at once, rather than every year going missing.
 */
export function storedFilesByName(globbed: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const named = Object.fromEntries(Object.entries(globbed).map(([path, stored]) => [path.slice(2, -".json".length), stored]));
  if (Object.keys(named).length === 0) throw new Error("src/app/shared/rules/ holds no compiled rule set: run npm run rules (npm run dev, typecheck, test and build run it first)");
  return named;
}

// The years open for each country: offered on Returns (`GET /api/years`), started and reached by the year routes. A
// year's rules land over several builds, and each merge is a release, so compiling a year doesn't open it: it opens
// for a country once all its rules there are in (federal, and each state, province and territory Taxi prepares).
// Until then only the tests, `npm run rules:try` and the golden cases compute it. Every open year is compiled. An open
// year can still lack its forms: until an agency puts out a year's forms, the year lists none of its own, and the year
// before's are its `formsNotOut` (Finish and the worksheet name them, and the PDF holds the forms that are out and the
// worksheet). Canada's 2026 is open with its federal, provincial and territorial rules and Quebec's (rules/ca/2026/,
// with what it doesn't change from 2025), before its T1, TP-1 and provincial forms are out. The United States' 2026
// is compiled with its 2026 figures (rules/us/2026/) but isn't open: the law's changes for 2026 and California's and
// New York's 2026 rules come first.
const OPEN: Record<Country, readonly number[]> = { ca: [2025, 2026], us: [2025] };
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

/** A country's year as `npm run rules` compiled it, read from its files and the years it extends, or undefined. */
export function compiledRulesFor(country: Country, year: number): CompiledRules | undefined {
  return rulesFromFiles(storedFiles(), country, year);
}

/** The names of the files the app ships (`us-2025`, `us-2026-il`): the tests check each is a year's or its state's. */
export const storedRuleFiles = (): string[] => Object.keys(storedFiles()).sort();

import { loadRuleSet, type CompiledRules, type RuleSet } from "../engine/rules.ts";
import { rulesFromFiles, storedFilesByName } from "../engine/stored.ts";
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

// The years open for each country: offered on Returns (`GET /api/years`), started and reached by the year routes. A
// year's rules land over several builds, and each merge is a release, so compiling a year doesn't open it: it opens
// for a country once all its rules there are in (federal, and each state, province and territory Taxi prepares).
// Until then only the tests, `npm run rules:try`, the golden cases and a test stack (below) compute it. Every open year is compiled. An open
// year can still lack its forms: until an agency puts out a year's forms, the year lists none of its own, and the year
// before's are its `formsNotOut` (Finish and the worksheet name them, and the PDF holds the forms that are out and the
// worksheet). Canada's 2026 is open with its federal, provincial and territorial rules and Quebec's (rules/ca/2026/,
// with what it doesn't change from 2025), before its T1, TP-1 and provincial forms are out. The United States' 2026 is
// open with its federal rules and California's and New York's (rules/us/2026/, with their folders states/ca/ and
// states/ny/, and what they don't change from 2025), before the IRS's and the states' 2026 forms are out.
const OPEN: Record<Country, readonly number[]> = { ca: [2025, 2026], us: [2025, 2026] };
const loaded = new Map<string, RuleSet>();

// A local or test stack can open compiled years OPEN doesn't, so that a year's builds are tested end to end before it
// opens for people: the server from its switch, TAXI_TEST_OPEN_YEARS, which only a local stack heeds
// (server/lib/test-years.ts), and the browser from /api/me, which names the years the server opened. Production opens
// none: OPEN is what people get.
let opened: readonly YearOf[] = [];
type YearOf = { country: Country; year: number };

/** The years open for a country: OPEN's, then those a test stack opened. */
const openFor = (country: Country): readonly number[] => {
  const more = opened.filter((each) => each.country === country);
  return more.length === 0 ? OPEN[country] : [...OPEN[country], ...more.map((each) => each.year)];
};

/**
 * Opens these years besides OPEN's, in place of those opened before (none: OPEN's only). Only a local or test stack
 * opens any. A year OPEN has, or that isn't compiled, is left out, so every open year is still compiled.
 */
export function openForTests(years: readonly YearOf[]): void {
  const keys = new Set<string>();
  opened = years.filter(({ country, year }) => {
    const key = `${country}-${year}`;
    if (keys.has(key) || OPEN[country].includes(year) || storedFiles()[key] === undefined) return false;
    keys.add(key);
    return true;
  });
}

/** The years a test stack opened besides OPEN's (openForTests); none in production. */
export function openedForTests(): YearOf[] {
  return opened.map((each) => ({ ...each }));
}

/** The years open for a country, oldest first. */
export function openYears(country: Country): number[] {
  return [...openFor(country)].sort((a, b) => a - b);
}

/** Whether a year is open for a country. */
export function isOpen(country: Country, year: number): boolean {
  return openFor(country).includes(year);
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

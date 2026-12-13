import { createHash } from "node:crypto";
import { join } from "node:path";
import { compileRules, type SourceYear } from "../../src/app/shared/engine/compile.ts";
import { loadRuleSet, type CompiledRules, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { RULES_ROOT, readYear } from "../../scripts/rules-source.ts";

// A test-only rule set for a later year, 2030, for each country: it extends 2025 and changes no figure, so it is no real
// year's rules. The US one lists one form of its own, Form 1040, pinned to a 2030 PDF (a made-up address and SHA-256);
// the Canadian one lists none. With `withLaterYear`, a test file mocks shared/rules/index.ts so that 2030 is compiled
// for both countries and open for one, the way a year opens one country at a time.

export const LATER = 2030;
/** The later year's Form 1040: an address and a PDF of its own, never the 2025 form's. */
export const LATER_F1040 = { url: "https://www.irs.gov/pub/irs-prior/f1040--2030.pdf", sha256: "2030".repeat(16) };

/** The 2025 folder's entry `id` of a section (forms, formLayout), as written in its YAML. */
function entry2025(country: Country, section: "forms" | "formLayout", id: string): Record<string, unknown> {
  const year = readYear(join(RULES_ROOT, country, "2025"));
  for (const file of year.files) {
    const found = (file.data as Record<string, Record<string, Record<string, unknown>> | undefined>)[section]?.[id];
    if (found) return found;
  }
  throw new Error(`No ${section}.${id} in rules/${country}/2025`);
}

/** The later year's folder: its year.yaml, and for the US its own Form 1040 with its layout. */
export function laterYearFolder(country: Country): SourceYear {
  const dir = `test/support/later-year/${country}`;
  const forms =
    country === "us"
      ? [
          {
            path: `${dir}/forms.yaml`,
            data: {
              forms: { F1040: { ...entry2025("us", "forms", "F1040"), url: LATER_F1040.url } },
              formLayout: { F1040: { ...entry2025("us", "formLayout", "F1040"), sha256: LATER_F1040.sha256 } },
            },
          },
        ]
      : [];
  return { dir, files: [{ path: `${dir}/year.yaml`, data: { country, year: LATER, filingUnit: "person", extends: 2025 } }, ...forms] };
}

/** The later year compiled onto the 2025 rules. */
export function compileLaterYear(country: Country): CompiledRules {
  return compileRules([readYear(join(RULES_ROOT, country, "2025")), laterYearFolder(country)], (text) => createHash("sha256").update(text).digest("hex").slice(0, 16));
}

type RulesModule = typeof import("../../src/app/shared/rules/index.ts");

/**
 * shared/rules/index.ts with the later year compiled for both countries and open for `open` only, for `vi.mock`:
 *
 *     vi.mock("../../src/app/shared/rules/index.ts", async (actual) => (await import("../support/later-year.ts")).withLaterYear(await actual(), "us"));
 */
export function withLaterYear(actual: RulesModule, open: Country): RulesModule {
  const later: Record<Country, RuleSet> = { ca: loadRuleSet(compileLaterYear("ca")), us: loadRuleSet(compileLaterYear("us")) };
  const openYears = (country: Country) => [...actual.openYears(country), ...(country === open ? [LATER] : [])];
  return {
    ...actual,
    rulesFor: (country, year) => (year === LATER ? later[country] : actual.rulesFor(country, year)),
    openYears,
    isOpen: (country, year) => openYears(country).includes(year),
  };
}

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { COMPILED_ROOT, OLD_COMPILED_ROOT } from "../../scripts/rules-source.ts";
import { SKIPPED_DIRS, SKIPPED_PATHS, storedFiles } from "../support/stored-files.ts";

// The Insulin AppBuilder stores at most 10 MiB and 2,000 files of an app, 1 MiB each. Taxi's package.json allows it
// more, `insulin.storage`: 40 MiB and 3,000 files, the platform's ceiling, Chengjun Yuan's decision of 2026-12-30
// (SUG-12823; it was 25 MiB), so every US state and DC fits, with room left for Canada's 2026 forms and the 2027 tax
// year. The pull request checks and the release check that allowance with .github/scripts/check-insulin-app.mjs. Taxi
// keeps to a budget below it, 38 MiB and 2,900 files, so the pull request that nears the allowance fails here first,
// while there is still room to make the files smaller (taxi/AGENTS.md, "Where things live": the golden cases packed one
// file per group, each person's answers stored against the pack's base) or to bring a new measured forecast.
//
// The compiled rule sets are build output, generated from rules/ into node_modules (scripts/rules-source.ts,
// COMPILED_ROOT), so they are neither stored nor counted (SUG-12838): on main at 27651a0b that took 3.10 MiB in 26 files
// off the count, 23.93 MiB in 2,793 files before and 20.83 MiB in 2,767 after, the files git tracks, and each state now
// adds about 70 KiB less. The measured forecast (SUG-12949, main at fb0a385e, 2026-12-30), with the golden cases packed
// as well (SUG-12837): 23.18 MiB in 1,168 files now. The 12 state builds merged since b4f32802 added 0.20 to 0.45 MiB
// each, 0.31 MiB on average, and the open Taxi pull requests add 0.72 MiB (Nebraska's 0.29 MiB of it), so about
// 25.4 MiB in about 1,260 files once the five states still to open (AR, ID, ME, MD, MI) are in, or about 26.2 MiB if
// each adds as much as the largest so far (Oklahoma's). That leaves about 12.6 MiB of the budget for Canada's 2026
// forms and the 2027 tax year. Chengjun Yuan decides the allowance past it.

const APP_ROOT = resolve(import.meta.dirname, "../..");
const BUDGET_MIB = 38;
const BUDGET_FILES = 2900;

/** The bytes and files the platform would store of Taxi's folder. */
function storedSize(): { bytes: number; files: number } {
  const files = storedFiles(APP_ROOT);
  return { bytes: [...files.values()].reduce((sum, size) => sum + size, 0), files: files.size };
}

/** Taxi's allowance, `insulin.storage` in its package.json. */
function allowance(): { maxFiles: number; maxMiB: number } {
  const manifest = JSON.parse(readFileSync(join(APP_ROOT, "package.json"), "utf8"));
  return manifest.insulin.storage;
}

describe("the files Taxi stores", () => {
  it(`stay within Taxi's budget of ${BUDGET_MIB} MiB and ${BUDGET_FILES} files, under its allowance`, () => {
    const { bytes, files } = storedSize();
    const { maxFiles, maxMiB } = allowance();
    const mib = (bytes / 1024 / 1024).toFixed(2);
    expect(
      bytes,
      `Taxi stores ${mib} MiB in ${files} files, over its budget of ${BUDGET_MIB} MiB (its allowance is ${maxMiB} MiB): make the stored files smaller before adding more`,
    ).toBeLessThanOrEqual(BUDGET_MIB * 1024 * 1024);
    expect(
      files,
      `Taxi stores ${files} files, over its budget of ${BUDGET_FILES} (its allowance is ${maxFiles}): store fewer files before adding more`,
    ).toBeLessThanOrEqual(BUDGET_FILES);
  });

  it("keep the budget under the allowance Taxi declares, 40 MiB and 3,000 files", () => {
    expect(allowance()).toEqual({ maxFiles: 3000, maxMiB: 40 });
    expect(BUDGET_MIB).toBeLessThan(allowance().maxMiB);
    expect(BUDGET_FILES).toBeLessThan(allowance().maxFiles);
  });

  it("hold no compiled rule set: npm run rules writes them in node_modules, which the platform never stores", () => {
    // npm test runs npm run rules first (package.json's pretest), so they are there now, and not counted above.
    const compiled = readdirSync(COMPILED_ROOT).filter((name) => name.endsWith(".json"));
    expect(compiled).toContain("us-2026.json");
    expect(SKIPPED_DIRS).toContain(relative(APP_ROOT, COMPILED_ROOT).split(sep)[0]);
    const stored = [...storedFiles(APP_ROOT).keys()];
    expect(stored.filter((path) => compiled.includes(path.slice(path.lastIndexOf("/") + 1)))).toEqual([]);
    // Nor what an older checkout wrote where they were stored before: npm run rules removes it.
    const old = relative(APP_ROOT, OLD_COMPILED_ROOT).split(sep).join("/");
    expect(stored.filter((path) => path.startsWith(`${old}/`) && /\.(?:json|tmp)$/.test(path))).toEqual([]);
  });

  it("are counted as check-insulin-app.mjs counts them", () => {
    // The Insulin console copies only this folder into a new app; in the repository, the script is two levels up.
    const script = resolve(APP_ROOT, "../.github/scripts/check-insulin-app.mjs");
    if (!existsSync(script)) return;
    const text = readFileSync(script, "utf8");
    const listed = (name: string) => [...(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`).exec(text)?.[1] ?? "").matchAll(/'([^']*)'/g)].map((match) => match[1]);
    expect(listed("SKIPPED_DIRS")).toEqual(SKIPPED_DIRS);
    expect(listed("SKIPPED_PATHS")).toEqual(SKIPPED_PATHS);
  });
});

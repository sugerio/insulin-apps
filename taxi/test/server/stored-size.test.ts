import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

// The Insulin AppBuilder stores at most 10 MiB and 2,000 files of an app, 1 MiB each. Taxi's package.json allows it
// more, `insulin.storage`: 25 MiB and 3,000 files, the owner's decision of 2026-12-21, so every US state and Canadian
// jurisdiction fits. The pull request checks and the release check that allowance with
// .github/scripts/check-insulin-app.mjs. Taxi keeps to a budget below it, so the pull request that nears the allowance
// fails here first, while there is still room to make the files smaller (taxi/AGENTS.md, "Where things live": the
// stored forms of the rule sets, and the golden cases packed one file per group, each person's answers stored against
// the pack's base) or to bring a new measured forecast.

const APP_ROOT = resolve(import.meta.dirname, "../..");
// Raised to the allowance on 2026-12-30 (Chengjun Yuan) until the golden packs (#237, SUG-12837) merge; then restore
// 24 MiB and 2,900.
const BUDGET_MIB = 25;
const BUDGET_FILES = 3000;
// What the platform never stores, so never counts, as check-insulin-app.mjs skips it.
const SKIPPED_DIRS = ["node_modules", ".output", ".nitro", ".wrangler", "dist", ".tanstack", ".git"];
const SKIPPED_PATHS = [".suger/data", ".suger/runtime"];

/** The bytes and files the platform would store of Taxi's folder. */
function storedSize(): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(APP_ROOT, full).split(sep).join("/");
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.includes(entry.name) && !SKIPPED_PATHS.includes(rel)) walk(full);
        continue;
      }
      files += 1;
      bytes += lstatSync(full).size;
    }
  };
  walk(APP_ROOT);
  return { bytes, files };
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

  it("keep the budget within the allowance Taxi declares, 25 MiB and 3,000 files", () => {
    expect(allowance()).toEqual({ maxFiles: 3000, maxMiB: 25 });
    // Equal while the budget is raised to the allowance (above); restore `toBeLessThan` with 24 MiB and 2,900.
    expect(BUDGET_MIB).toBeLessThanOrEqual(allowance().maxMiB);
    expect(BUDGET_FILES).toBeLessThanOrEqual(allowance().maxFiles);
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

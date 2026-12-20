import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

// The platform stores at most 10 MiB of an app's files (and 2,000 files of 1 MiB each), as the pull request checks and
// the release check with .github/scripts/check-insulin-app.mjs. Taxi keeps to a budget below it, so the pull request
// that nears the limit fails here first, while there is still room to make the files smaller (taxi/AGENTS.md, "Where
// things live": the stored forms of the rule sets and of the golden cases).

const APP_ROOT = resolve(import.meta.dirname, "../..");
const BUDGET_MIB = 9.5;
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

describe("the files Taxi stores", () => {
  it(`stay within Taxi's budget of ${BUDGET_MIB} MiB, under the platform's limit of 10 MiB`, () => {
    const { bytes, files } = storedSize();
    const mib = (bytes / 1024 / 1024).toFixed(2);
    expect(
      bytes,
      `Taxi stores ${mib} MiB in ${files} files, over its budget of ${BUDGET_MIB} MiB (the platform stores at most 10 MiB of an app): make the stored files smaller before adding more`,
    ).toBeLessThanOrEqual(BUDGET_MIB * 1024 * 1024);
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

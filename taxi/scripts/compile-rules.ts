import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuleError } from "../src/app/shared/engine/errors.ts";
import { COMPILED_ROOT, ruleSetNames, storedTexts } from "./rules-source.ts";

// npm run rules: checks the YAML rule files and writes src/app/shared/rules/<country>-<year>.json, the form the app
// imports (stored as src/app/shared/engine/stored.ts says: a year that extends another holds what it changes), with a
// file for each of the year's state folders, <country>-<year>-<state>.json; it removes the file of a state whose folder
// is gone. With --check, writes nothing and fails when a JSON file is out of date (CI runs this through the tests).

const check = process.argv.includes("--check");
let stale = 0;
const expected = new Set<string>();
for (const name of ruleSetNames()) {
  let texts: Map<string, string>;
  try {
    texts = storedTexts(name);
  } catch (error) {
    if (error instanceof RuleError) {
      console.error(`rules: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
  for (const [file, text] of texts) {
    expected.add(`${file}.json`);
    const target = join(COMPILED_ROOT, `${file}.json`);
    const current = existsSync(target) ? readFileSync(target, "utf8") : null;
    if (current === text) continue;
    if (check) {
      console.error(`rules: ${file}.json is out of date; run npm run rules`);
      stale += 1;
    } else {
      writeFileSync(target, text);
      console.log(`rules: wrote ${file}.json`);
    }
  }
}
for (const file of readdirSync(COMPILED_ROOT).filter((each) => each.endsWith(".json") && !expected.has(each))) {
  if (check) {
    console.error(`rules: ${file} has no rule folder; run npm run rules`);
    stale += 1;
  } else {
    rmSync(join(COMPILED_ROOT, file));
    console.log(`rules: removed ${file}`);
  }
}
if (stale > 0) process.exit(1);

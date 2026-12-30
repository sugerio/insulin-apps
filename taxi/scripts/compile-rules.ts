import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { RuleError } from "../src/app/shared/engine/errors.ts";
import { APP_ROOT, COMPILED_ROOT, OLD_COMPILED_ROOT, ruleSetNames, storedTexts } from "./rules-source.ts";

// npm run rules: checks the YAML rule files and writes node_modules/.taxi-rules/<country>-<year>.json, the form the app
// imports (stored as src/app/shared/engine/stored.ts says: a year that extends another holds what it changes), with a
// file for each of the year's state folders, <country>-<year>-<state>.json; it removes the file of a state whose folder
// is gone. They are build output, so they are written in node_modules, which the platform never stores and git
// ignores: npm run dev, typecheck, test and build run this first, so every install writes its own from rules/, and a
// file already up to date is left as it is. A file is written beside its place and renamed into it, so a reader running
// meanwhile never reads half of one. What an older checkout wrote in src/app/shared/rules/ is removed, so it is neither
// stored nor counted. With --check, it only compiles: it writes nothing and fails when a rule folder doesn't compile.

const check = process.argv.includes("--check");
const expected = new Set<string>();
if (!check) mkdirSync(COMPILED_ROOT, { recursive: true });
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
  if (check) continue;
  for (const [file, text] of texts) {
    expected.add(`${file}.json`);
    const target = join(COMPILED_ROOT, `${file}.json`);
    const current = existsSync(target) ? readFileSync(target, "utf8") : null;
    if (current === text) continue;
    const temporary = `${target}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, text);
      renameSync(temporary, target);
    } finally {
      rmSync(temporary, { force: true });
    }
    console.log(`rules: wrote ${file}.json`);
  }
}
if (!check) {
  for (const file of readdirSync(COMPILED_ROOT).filter((each) => each.endsWith(".json") && !expected.has(each))) {
    rmSync(join(COMPILED_ROOT, file), { force: true });
    console.log(`rules: removed ${file}`);
  }
  for (const file of readdirSync(OLD_COMPILED_ROOT).filter((each) => /\.(?:json|tmp)$/.test(each))) {
    rmSync(join(OLD_COMPILED_ROOT, file), { force: true });
    console.log(`rules: removed ${relative(APP_ROOT, join(OLD_COMPILED_ROOT, file))}, written there before the compiled rule sets moved to node_modules/.taxi-rules/`);
  }
}

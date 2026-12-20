import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GOLDEN_ROOT, goldenFiles, goldenText } from "./rules-source.ts";

// npm run golden: writes every golden case (test/golden/<country>-<year>/*.json) in the golden form (goldenText,
// scripts/rules-source.ts), its content unchanged. Write a new case in any JSON layout, then run this; a test fails on a
// case not in that form.

let written = 0;
for (const file of goldenFiles()) {
  const path = join(GOLDEN_ROOT, file);
  const current = readFileSync(path, "utf8");
  const text = goldenText(JSON.parse(current));
  if (text === current) continue;
  writeFileSync(path, text);
  written += 1;
}
console.log(`golden: wrote ${written} of ${goldenFiles().length} cases`);

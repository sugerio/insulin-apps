import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Evaluation, type Explanation } from "../src/app/shared/engine/evaluate.ts";
import { GOLDEN_ROOT, goldenFolders, readGoldenFolder, storedRulesFor } from "./rules-source.ts";

// npm run rules:try -- <folder>/<name> | <file.json>: evaluates a year's returns and prints each return's result lines, why
// each one is what it is, and what is estimated, missing or not handled. A golden case is named by its folder and name
// (its `input` is used); a file is an engine input, or a golden case. Example: npm run rules:try -- ca-2025/single-employee-on

const arg = process.argv[2];
if (!arg) {
  console.error("usage: npm run rules:try -- <folder>/<name> | <case.json>");
  process.exit(1);
}
/** A golden case by its folder and name (ca-2025/single-employee-on), packed or loose. */
function golden(path: string): unknown {
  const [folder, name] = path.replace(/^test\/golden\//, "").replace(/\.json$/, "").split("/");
  const found = folder && name && goldenFolders().includes(folder) ? readGoldenFolder(join(GOLDEN_ROOT, folder)) : undefined;
  const golden = found?.packed.get(name!)?.golden ?? found?.loose.get(name!)?.golden;
  if (!golden) {
    console.error(`No file or golden case ${path} (a golden case is named by its folder and name: ca-2025/single-employee-on)`);
    process.exit(1);
  }
  return golden;
}
const json = (existsSync(arg) ? JSON.parse(readFileSync(arg, "utf8")) : golden(arg)) as { input?: unknown; year?: number };
const input = (json.input ?? json) as { year: number; people: { id: string; name: string }[] };
const rules = storedRulesFor((input as { country?: "ca" | "us" }).country ?? "ca", input.year);
if (!rules) {
  console.error(`No rules for ${input.year}`);
  process.exit(1);
}
const evaluation = new Evaluation(rules, input);
const result = evaluation.result();

const mark = { complete: "", estimate: " (estimate)", missing: " (missing)" } as const;
function print(explanation: Explanation, depth: number) {
  const pad = "  ".repeat(depth);
  const formula = explanation.formula ? `  = ${explanation.formula.replace(/\s+/g, " ")}` : "";
  console.log(`${pad}${explanation.ref}  ${explanation.label}: ${explanation.value ?? "?"}${mark[explanation.status]}${formula}`);
  if (explanation.source) console.log(`${pad}  source: ${explanation.source}`);
  for (const child of explanation.inputs) print(child, depth + 1);
}

console.log(`Rules ${rules.country}-${rules.year}, version ${result.rulesVersion}\n`);
for (const person of result.people) {
  const name = input.people.find((each) => each.id === person.personId)?.name ?? person.personId;
  console.log(`== ${name}`);
  for (const line of person.lines) console.log(`  ${line.id.padEnd(10)} ${line.label.padEnd(45)} ${(line.value ?? "?").padStart(12)}${mark[line.status]}`);
  for (const estimate of person.estimates) console.log(`  estimate: "${estimate.ask}" is unanswered; assumed ${String(estimate.assumed)}`);
  for (const missing of person.missing) console.log(`  missing: ${missing.ask}`);
  for (const note of person.unhandled) console.log(`  not handled: ${note}`);
  console.log("\nWhy:");
  for (const line of person.lines) print(evaluation.explain(person.personId, `line.${line.id}`), 1);
  console.log("");
}

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { compileRules, compileStored, type SourceYear } from "../src/app/shared/engine/compile.ts";
import { RuleError } from "../src/app/shared/engine/errors.ts";
import { loadRuleSet, type CompiledRules, type RuleSet } from "../src/app/shared/engine/rules.ts";
import { rulesFromFiles, storeRules, storeStatePart, storedFilesByName } from "../src/app/shared/engine/stored.ts";

// Reads rule folders from disk for the compiler: rules/<country>/<year>/*.yaml, following `extends` back to the first
// year, and writes the stored forms: of the compiled rule sets, which the app reads, and of the golden cases. Used by
// scripts/compile-rules.ts, scripts/format-golden.ts and by the tests.

export const APP_ROOT = resolve(import.meta.dirname, "..");
export const RULES_ROOT = join(APP_ROOT, "rules");
/**
 * Where `npm run rules` writes the compiled rule sets: a cache in node_modules, as Vite keeps its own in
 * node_modules/.vite. They are build output, generated from rules/, so they stay out of the files the platform stores
 * (check-insulin-app.mjs and test/server/stored-size.test.ts skip node_modules), and an install starts without them. The
 * app reads them from here (src/app/shared/rules/index.ts), and so do the scripts and the tests.
 */
export const COMPILED_ROOT = join(APP_ROOT, "node_modules/.taxi-rules");
/** Where `npm run rules` wrote them before SUG-12838, in the stored files: it removes what an older checkout left there. */
export const OLD_COMPILED_ROOT = join(APP_ROOT, "src/app/shared/rules");
export const GOLDEN_ROOT = join(APP_ROOT, "test/golden");

/** Every compiled rule set, as `ca-2025`. */
export function ruleSetNames(): string[] {
  return readdirSync(RULES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((country) =>
      readdirSync(join(RULES_ROOT, country.name), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^\d{4}$/.test(entry.name))
        .map((year) => `${country.name}-${year.name}`),
    )
    .sort();
}

/**
 * A year's folder: its own YAML files, then each state's folder under `states/` (rules/us/2026/states/il/), by its
 * code, with that state's files (compile.ts says what a state's folder holds). Any other folder is refused, so no rule
 * file goes unread.
 */
export function readYear(dir: string): SourceYear {
  const at = relative(APP_ROOT, dir);
  const yamlIn = (folder: string) =>
    readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
      .map((entry) => entry.name)
      .sort()
      .map((name) => {
        const path = join(folder, name);
        return { path: relative(APP_ROOT, path), data: parse(readFileSync(path, "utf8")) as unknown };
      });
  const folders = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const folder of folders) {
    if (folder.name !== "states") throw new RuleError({ file: `${at}/${folder.name}` }, "A year's folder holds its YAML files and a states/ folder, nothing else");
  }
  const states = folders.length === 0 ? [] : readdirSync(join(dir, "states"), { withFileTypes: true });
  for (const state of states) {
    if (!state.isDirectory() || !/^[a-z]{2}$/.test(state.name)) {
      throw new RuleError({ file: `${at}/states/${state.name}` }, "states/ holds a folder for each state, named by its code in lower case (states/il/)");
    }
  }
  const stateFiles = states
    .map((state) => state.name)
    .sort()
    .flatMap((code) => {
      const folder = join(dir, "states", code);
      const inside = readdirSync(folder, { withFileTypes: true }).find((entry) => entry.isDirectory());
      if (inside) throw new RuleError({ file: `${at}/states/${code}/${inside.name}` }, "A state's folder holds its YAML files, no other folder");
      const files = yamlIn(folder);
      if (files.length === 0) throw new RuleError({ file: `${at}/states/${code}` }, `A state's folder declares its state: states.${code.toUpperCase()}, with its name, result and balance`);
      return files;
    });
  return { dir: at, files: [...yamlIn(dir), ...stateFiles] };
}

/**
 * `ca-2025`'s folder and every year it extends, oldest first. A year that extends one with no folder, or years that
 * extend each other in a circle, fail.
 */
export function readChain(name: string, root = RULES_ROOT): SourceYear[] {
  const [country, year] = name.split("-");
  const chain: SourceYear[] = [];
  let next: number | null = Number(year);
  while (next !== null) {
    const dir = join(root, country!, String(next));
    const from = chain[0]?.files.find((file) => file.path === `${chain[0]!.dir}/year.yaml`)?.path ?? relative(APP_ROOT, dir);
    if (!existsSync(dir)) throw new RuleError({ file: from }, chain.length > 0 ? `extends ${next}, which has no folder ${relative(APP_ROOT, dir)}` : "No such rule folder");
    if (chain.some((each) => each.dir === relative(APP_ROOT, dir))) {
      throw new RuleError({ file: from }, `extends ${next} in a circle (${[...chain.map((each) => each.dir.split("/").at(-1)).reverse(), next].join(" → ")})`);
    }
    const source = readYear(dir);
    chain.unshift(source);
    const manifest = source.files.find((file) => file.path === `${source.dir}/year.yaml`)?.data as { extends?: number | null } | undefined;
    next = manifest?.extends ?? null;
  }
  return chain;
}

const version = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Compiles `ca-2025`: that year's folder and every year it extends. */
export function compileNamed(name: string, root = RULES_ROOT): CompiledRules {
  return compileRules(readChain(name, root), version);
}

/**
 * The files of `us-2026` as the app stores them (src/app/shared/engine/stored.ts), each as compact JSON, by name: the
 * year's own, `us-2026`, then a file for each of its state folders, `us-2026-il`. They are checked to read back as the
 * year's compile. Each file stays under the platform's limit of 1 MiB a file.
 */
export function storedTexts(name: string, root = RULES_ROOT): Map<string, string> {
  const chain = readChain(name, root);
  const { compiled, base, parts } = compileStored(chain, version);
  const before = chain.length > 1 ? compileRules(chain.slice(0, -1), version) : undefined;
  const texts = new Map([[name, `${JSON.stringify(storeRules(base, before))}\n`]]);
  for (const part of parts) texts.set(`${name}-${part.state.toLowerCase()}`, `${JSON.stringify(storeStatePart(part))}\n`);
  const files = Object.fromEntries([...texts].map(([file, text]) => [file, JSON.parse(text) as unknown]));
  const [country, year] = name.split("-") as [string, string];
  const read = rulesFromFiles({ ...files, ...(before ? { [`${country}-${before.year}`]: storeRules(before) } : {}) }, country, Number(year));
  if (JSON.stringify(read) !== JSON.stringify(compiled)) {
    throw new Error(`${name}: the stored rule set doesn't read back as compiled (src/app/shared/engine/stored.ts)`);
  }
  return texts;
}

/**
 * The rules for a country's year from the files in node_modules/.taxi-rules/ (COMPILED_ROOT), for the scripts Node
 * runs: the app reads the same files through Vite's import.meta.glob (src/app/shared/rules/index.ts), which Node
 * doesn't have. The npm scripts that read them run `npm run rules` first (`prerules:try`, `presample-slips`), and none
 * at all fails as it does in the app.
 */
export function storedRulesFor(country: string, year: number): RuleSet | undefined {
  const files = storedFilesByName(
    Object.fromEntries(
      (existsSync(COMPILED_ROOT) ? readdirSync(COMPILED_ROOT) : [])
        .filter((file) => file.endsWith(".json"))
        .map((file) => [file, JSON.parse(readFileSync(join(COMPILED_ROOT, file), "utf8")) as unknown]),
    ),
  );
  const compiled = rulesFromFiles(files, country, year);
  return compiled && loadRuleSet(compiled);
}

/** Every golden case, as its path under test/golden/: `ca-2025/ab-couple.json`. */
export function goldenFiles(): string[] {
  return readdirSync(GOLDEN_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((folder) => readdirSync(join(GOLDEN_ROOT, folder.name)).filter((name) => name.endsWith(".json")).map((name) => `${folder.name}/${name}`))
    .sort();
}

/**
 * A golden case as test/golden/ stores it: JSON with each member of an object or array that doesn't fit on a line of
 * 120 characters on a line of its own, without indentation or spaces. A changed figure is a changed line, and the
 * cases take a third less of the platform's 10 MiB than indented JSON.
 */
export function goldenText(value: unknown): string {
  return `${lines(value, "")}\n`;
}

function lines(value: unknown, prefix: string): string {
  const flat = JSON.stringify(value);
  if (typeof value !== "object" || value === null || prefix.length + flat.length <= 120) return flat;
  const members = Array.isArray(value)
    ? value.map((item) => lines(item ?? null, ""))
    : Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => `${JSON.stringify(key)}:${lines(item, `${JSON.stringify(key)}:`)}`);
  return Array.isArray(value) ? `[\n${members.join(",\n")}\n]` : `{\n${members.join(",\n")}\n}`;
}

/**
 * Where npm run form-layout writes the layout of a year's form, by the form's id (`IL1040`, or `TP1-fr` for a French
 * version): beside the form's entry, so a state's form is measured into its own folder
 * (rules/us/2026/states/il/form-layout.yaml) and any other form into the year's form-layout.yaml; with the form's address,
 * which says who publishes it, and how its entry asks for it to be written in (`ticks`, `negative`), which says what
 * more to measure.
 */
export function formLayoutTarget(yearDir: string): (form: string) => { file: string; url: string | undefined; ticks?: "oval"; negative?: "marked" } {
  type Entry = { url?: string; ticks?: "oval"; negative?: "marked" };
  const at = new Map<string, { folder: string; url: string | undefined; ticks?: "oval"; negative?: "marked" }>();
  for (const file of readYear(yearDir).files) {
    const forms = (file.data as { forms?: Record<string, Entry | null> } | null)?.forms ?? {};
    for (const [id, form] of Object.entries(forms)) {
      if (form) at.set(id, { folder: dirname(join(APP_ROOT, file.path)), url: form.url, ...(form.ticks ? { ticks: form.ticks } : {}), ...(form.negative ? { negative: form.negative } : {}) });
    }
  }
  return (form) => {
    const found = at.get(form.replace(/-fr$/, ""));
    return { file: join(found?.folder ?? yearDir, "form-layout.yaml"), url: found?.url, ...(found?.ticks ? { ticks: found.ticks } : {}), ...(found?.negative ? { negative: found.negative } : {}) };
  };
}

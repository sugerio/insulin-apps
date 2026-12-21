import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { compileRules, type SourceYear } from "../src/app/shared/engine/compile.ts";
import { RuleError } from "../src/app/shared/engine/errors.ts";
import type { CompiledRules } from "../src/app/shared/engine/rules.ts";
import { readStoredRules, storeRules } from "../src/app/shared/engine/stored.ts";

// Reads rule folders from disk for the compiler: rules/<country>/<year>/*.yaml, following `extends` back to the first
// year, and writes what the app stores: the compiled rule sets and the golden cases. Used by scripts/compile-rules.ts,
// scripts/format-golden.ts and by the tests.

export const APP_ROOT = resolve(import.meta.dirname, "..");
export const RULES_ROOT = join(APP_ROOT, "rules");
export const COMPILED_ROOT = join(APP_ROOT, "src/app/shared/rules");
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

export function readYear(dir: string): SourceYear {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => {
      const path = join(dir, name);
      return { path: relative(APP_ROOT, path), data: parse(readFileSync(path, "utf8")) as unknown };
    });
  return { dir: relative(APP_ROOT, dir), files };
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
    const from = chain[0]?.files.find((file) => file.path.endsWith("/year.yaml"))?.path ?? relative(APP_ROOT, dir);
    if (!existsSync(dir)) throw new RuleError({ file: from }, chain.length > 0 ? `extends ${next}, which has no folder ${relative(APP_ROOT, dir)}` : "No such rule folder");
    if (chain.some((each) => each.dir === relative(APP_ROOT, dir))) {
      throw new RuleError({ file: from }, `extends ${next} in a circle (${[...chain.map((each) => each.dir.split("/").at(-1)).reverse(), next].join(" → ")})`);
    }
    const source = readYear(dir);
    chain.unshift(source);
    const manifest = source.files.find((file) => file.path.endsWith("/year.yaml"))?.data as { extends?: number | null } | undefined;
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
 * The text of `ca-2026.json`: the rule set in the form the app stores it (src/app/shared/engine/stored.ts), as compact
 * JSON, checked to read back as its compile. Each file stays under the platform's limit of 1 MiB a file.
 */
export function storedText(name: string, root = RULES_ROOT): string {
  const chain = readChain(name, root);
  const compiled = compileRules(chain, version);
  const base = chain.length > 1 ? compileRules(chain.slice(0, -1), version) : undefined;
  const stored = storeRules(compiled, base);
  if (JSON.stringify(readStoredRules(stored, () => base!)) !== JSON.stringify(compiled)) {
    throw new Error(`${name}: the stored rule set doesn't read back as compiled (src/app/shared/engine/stored.ts)`);
  }
  return `${JSON.stringify(stored)}\n`;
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

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { compileRules, compileStored, type SourceYear } from "../src/app/shared/engine/compile.ts";
import { RuleError } from "../src/app/shared/engine/errors.ts";
import { loadRuleSet, type CompiledRules, type RuleSet } from "../src/app/shared/engine/rules.ts";
import { rulesFromFiles, storeRules, storeStatePart, storedFilesByName } from "../src/app/shared/engine/stored.ts";

// Reads rule folders from disk for the compiler: rules/<country>/<year>/*.yaml, following `extends` back to the first
// year, and writes the stored forms: of the compiled rule sets, which the app reads, and of the golden cases, packed
// (test/golden/<folder>/<group>.json). Used by scripts/compile-rules.ts, scripts/format-golden.ts and by the tests
// (test/support/golden.ts).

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

/**
 * A golden case (test/engine/golden.test.ts): what it is about, an engine input, the lines expected of each return
 * and, for something the app doesn't prepare, what each return refuses. Its other members are kept as they are.
 */
export interface GoldenCase {
  about: string;
  input: { answers?: Record<string, Record<string, unknown>> } & Record<string, unknown>;
  expected: Record<string, Record<string, string | null>>;
  refused?: Record<string, string[]>;
}

/**
 * A person's answers in a pack: the values that differ from the pack's base, and the base's keys they don't have. The
 * answers read back as the base, less `absent`, with `differ` over it.
 */
export interface PackedAnswers {
  differ?: Record<string, unknown>;
  absent?: string[];
}

/** A pack, test/golden/<folder>/<group>.json: its base answers, and its cases by name, each person's answers packed. */
export interface GoldenPack {
  base: Record<string, unknown>;
  cases: Record<string, unknown>;
}

/** A pack holds at most this many bytes; a group whose cases take more is split (`packFiles`). */
export const GOLDEN_PACK_BYTES = 512 * 1024;

/** A case's name, its file's name in the one-case-per-file layout: `ms-single-wages`. */
const CASE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A pack's file: its group, then `.2`, `.3`… for the packs after the first of a group that is split. */
const PACK_FILE = /^([a-z0-9]+)(?:\.([2-9]|[1-9]\d+))?\.json$/;

/** The group a case is packed in: the first segment of its name, a state's code (`ms`) or a topic (`abroad`). */
export const goldenGroup = (name: string): string => name.split("-")[0]!;

/** The file of a group's `n`th pack: `ny.json`, then `ny.2.json`. */
const packFile = (group: string, n: number) => (n === 1 ? `${group}.json` : `${group}.${n}.json`);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The first member named twice in one object of a JSON text, which JSON.parse reads as the last of the two: a merge that
 * kept both sides of one case leaves its name twice in a pack's `cases`. The text is JSON already.
 */
function namedTwice(text: string): string | undefined {
  // Each open object's names (arrays hold none), and whether the next string is a name.
  const open: (Set<string> | undefined)[] = [];
  let name = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      const names = open.at(-1);
      if (name && names) {
        const each = JSON.parse(text.slice(i, end + 1)) as string;
        if (names.has(each)) return each;
        names.add(each);
      }
      name = false;
      i = end;
    } else if (char === "{" || char === "[") {
      open.push(char === "{" ? new Set() : undefined);
      name = char === "{";
    } else if (char === "}" || char === "]") open.pop();
    else if (char === ",") name = open.at(-1) !== undefined;
  }
  return undefined;
}

/** A case with each person's answers in key order, to compare two cases whatever order their answers were written in. */
export function goldenKey(golden: GoldenCase): string {
  const answers = golden.input.answers;
  if (!answers) return JSON.stringify(golden);
  const sorted = Object.fromEntries(Object.entries(answers).map(([person, each]) => [person, Object.fromEntries(Object.entries(each).sort(([a], [b]) => (a < b ? -1 : 1)))]));
  return JSON.stringify({ ...golden, input: { ...golden.input, answers: sorted } });
}

/**
 * The base of a new pack, or of one rebased (`npm run golden -- --rebase`): for each answer key, in the order the cases
 * first give it, the value most of its people give, when more people give it than leave the key out. A tie goes to
 * the value given first. Its cases are in name order.
 */
export function goldenBase(cases: GoldenCase[]): Record<string, unknown> {
  const people = cases.flatMap((golden) => Object.values(golden.input.answers ?? {}));
  const counts = new Map<string, Map<string, number>>();
  for (const answers of people) {
    for (const [key, value] of Object.entries(answers)) {
      const values = counts.get(key) ?? new Map<string, number>();
      counts.set(key, values);
      const text = JSON.stringify(value);
      values.set(text, (values.get(text) ?? 0) + 1);
    }
  }
  const base: [string, unknown][] = [];
  for (const [key, values] of counts) {
    let best: [string, number] = ["", 0];
    let given = 0;
    for (const [text, count] of values) {
      given += count;
      if (count > best[1]) best = [text, count];
    }
    if (best[1] > people.length - given) base.push([key, JSON.parse(best[0]) as unknown]);
  }
  return Object.fromEntries(base);
}

/**
 * A case as a pack stores it: each person's answers as what differs from the base, the base's keys first, in its order,
 * then the others in the case's. So a case packed, read back and packed again is stored the same.
 */
export function packCase(golden: GoldenCase, base: Record<string, unknown>): unknown {
  const answers = golden.input.answers;
  if (!answers) return golden;
  const packed = Object.entries(answers).map(([person, each]): [string, PackedAnswers] => {
    const differ = [
      ...Object.keys(base).filter((key) => Object.hasOwn(each, key) && !same(base[key], each[key])).map((key): [string, unknown] => [key, each[key]]),
      ...Object.entries(each).filter(([key]) => !Object.hasOwn(base, key)),
    ];
    const absent = Object.keys(base).filter((key) => !Object.hasOwn(each, key));
    return [person, { ...(differ.length > 0 ? { differ: Object.fromEntries(differ) } : {}), ...(absent.length > 0 ? { absent } : {}) }];
  });
  return { ...golden, input: { ...golden.input, answers: Object.fromEntries(packed) } };
}

/** A case as a pack stores it, read back in full; `where` names it in an error. */
export function unpackCase(stored: unknown, base: Record<string, unknown>, where: string): GoldenCase {
  if (!isObject(stored) || !isObject(stored.input)) throw new Error(`${where}: a case is an object with an input`);
  const golden = stored as unknown as GoldenCase;
  const answers = stored.input.answers;
  if (answers === undefined) return golden;
  if (!isObject(answers)) throw new Error(`${where}: input.answers holds each person's packed answers`);
  const unpacked = Object.entries(answers).map(([person, packed]): [string, Record<string, unknown>] => {
    const at = `${where}, ${person}'s answers`;
    if (!isObject(packed) || Object.keys(packed).some((key) => key !== "differ" && key !== "absent")) {
      throw new Error(`${at}: a pack stores them as { "differ": {…}, "absent": […] }`);
    }
    const differ = packed.differ ?? {};
    const absent = packed.absent ?? [];
    if (!isObject(differ)) throw new Error(`${at}: "differ" is an object of answers`);
    if (!Array.isArray(absent) || absent.some((key) => typeof key !== "string")) {
      throw new Error(`${at}: "absent" lists keys of the base`);
    }
    const left = new Set(absent as string[]);
    for (const key of left) {
      if (!Object.hasOwn(base, key)) throw new Error(`${at}: "absent" names ${key}, which isn't in the base`);
      if (Object.hasOwn(differ, key)) throw new Error(`${at}: ${key} is both in "differ" and in "absent"`);
    }
    // A value from the base is each person's own copy, as it would be read from a file of its own.
    const entries: [string, unknown][] = Object.entries(base)
      .filter(([key]) => !left.has(key))
      .map(([key, value]) => [key, Object.hasOwn(differ, key) ? differ[key] : typeof value === "object" && value !== null ? structuredClone(value) : value]);
    for (const [key, value] of Object.entries(differ)) if (!Object.hasOwn(base, key)) entries.push([key, value]);
    return [person, Object.fromEntries(entries)];
  });
  return { ...golden, input: { ...golden.input, answers: Object.fromEntries(unpacked) } };
}

/**
 * A group's packs, by file: its cases in name order, each with the group's base, filling `<group>.json` and then, past
 * GOLDEN_PACK_BYTES, `<group>.2.json`, `<group>.3.json`… A case that would take its pack past the limit starts the next.
 */
export function packFiles(group: string, base: Record<string, unknown>, cases: [string, GoldenCase][]): Map<string, string> {
  const sorted = [...cases].sort(([a], [b]) => (a < b ? -1 : 1));
  const files = new Map<string, string>();
  const text = (entries: [string, unknown][]) => goldenText({ base, cases: Object.fromEntries(entries) } satisfies GoldenPack);
  const bytes = (entries: [string, unknown][]) => Buffer.byteLength(text(entries));
  const close = (entries: [string, unknown][]) => {
    const written = text(entries);
    if (Buffer.byteLength(written) > GOLDEN_PACK_BYTES) throw new Error(`${entries[0]![0]}: a case of more than ${GOLDEN_PACK_BYTES / 1024} KiB`);
    files.set(packFile(group, files.size + 1), written);
  };
  let current: [string, unknown][] = [];
  let size = Buffer.byteLength(text([]));
  for (const [name, golden] of sorted) {
    const entry: [string, unknown] = [name, packCase(golden, base)];
    // A member's own lines, as goldenText writes them inside the pack, and the comma and line break between members: the
    // pack's size but for a few line breaks, so the pack is measured whole once it nears the limit.
    const member = Buffer.byteLength(`${JSON.stringify(name)}:${lines(entry[1], `${JSON.stringify(name)}:`)}`) + 2;
    if (current.length > 0 && size + member + 64 > GOLDEN_PACK_BYTES && bytes([...current, entry]) > GOLDEN_PACK_BYTES) {
      close(current);
      current = [];
      size = Buffer.byteLength(text([]));
    }
    current.push(entry);
    size += member;
  }
  if (current.length > 0) close(current);
  return files;
}

/** What a folder of test/golden/ holds: its packs' cases, its loose cases (a file each, in any JSON layout), and what is wrong. */
export interface GoldenFolder {
  /** Each packed case, by name, read back in full, with the pack it is in. */
  packed: Map<string, { golden: GoldenCase; file: string }>;
  /** Each group's base, from its packs. */
  bases: Map<string, Record<string, unknown>>;
  /** The files that are packs. */
  packs: Map<string, string>;
  /** Each loose case, by name: the file it is in. */
  loose: Map<string, { golden: GoldenCase; file: string }>;
  problems: string[];
}

/** Reads a folder of test/golden/, `us-2026`: each file is a loose case (it has an `input`) or a pack (`base` and `cases`). */
export function readGoldenFolder(dir: string): GoldenFolder {
  const at = (file: string) => `${relative(APP_ROOT, dir)}/${file}`;
  const folder: GoldenFolder = { packed: new Map(), bases: new Map(), packs: new Map(), loose: new Map(), problems: [] };
  // A group's packs in their order (ny.json, ny.2.json, … ny.10.json), each file by its name otherwise.
  const order = (file: string) => file.replace(/\.json$/, "").replace(/\.(\d+)$/, (_, n: string) => `.${n.padStart(6, "0")}`);
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort((a, b) => (order(a) < order(b) ? -1 : 1));
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      folder.problems.push(`${at(file)} isn't JSON (${(error as Error).message}): a merge conflict left in it?`);
      continue;
    }
    if (isObject(data) && !Object.hasOwn(data, "input") && Object.hasOwn(data, "cases")) {
      const group = PACK_FILE.exec(file)?.[1];
      if (!group || !isObject(data.base) || !isObject(data.cases) || Object.keys(data).length !== 2) {
        folder.problems.push(`${at(file)}: a pack is { "base": {…}, "cases": {…} }, in a file named by its group (ny.json, ny.2.json)`);
        continue;
      }
      const twice = namedTwice(text);
      if (twice !== undefined) {
        folder.problems.push(`${at(file)}: "${twice}" is named twice in one of its objects, and JSON reads only the last: keep one (a merge that kept both sides of one case?)`);
        continue;
      }
      folder.packs.set(file, text);
      const base = folder.bases.get(group);
      if (base && !same(base, data.base)) folder.problems.push(`${at(file)}: its base isn't the one of the group's other packs`);
      if (!base) folder.bases.set(group, data.base);
      for (const [name, stored] of Object.entries(data.cases)) {
        if (!CASE_NAME.test(name) || goldenGroup(name) !== group) {
          folder.problems.push(`${at(file)}: ${name} isn't a case of the group ${group} (a name of lower-case words joined by "-", the first its group)`);
          continue;
        }
        const other = folder.packed.get(name);
        if (other) {
          folder.problems.push(`${at(file)}: ${name} is in ${other.file} too: a name is one case`);
          continue;
        }
        try {
          folder.packed.set(name, { golden: unpackCase(stored, data.base, `${at(file)}: ${name}`), file });
        } catch (error) {
          folder.problems.push((error as Error).message);
        }
      }
    } else if (isObject(data) && isObject(data.input)) {
      const name = file.slice(0, -".json".length);
      if (!CASE_NAME.test(name)) {
        folder.problems.push(`${at(file)}: a case's name is lower-case words joined by "-", the first its group (ms-single-wages)`);
        continue;
      }
      const answers = data.input.answers;
      if (answers !== undefined && (!isObject(answers) || !Object.values(answers).every(isObject))) {
        folder.problems.push(`${at(file)}: input.answers holds an object of answers for each person`);
        continue;
      }
      folder.loose.set(name, { golden: data as unknown as GoldenCase, file });
    } else {
      folder.problems.push(`${at(file)} is neither a pack ({ "base", "cases" }) nor a golden case ({ "about", "input", "expected" })`);
    }
  }
  return folder;
}

/** The folders of test/golden/, `us-2026`. */
export function goldenFolders(root = GOLDEN_ROOT): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** What `npm run golden` would do to a folder: its cases, the packs it writes, and the files it removes. */
export interface GoldenPlan {
  cases: Map<string, GoldenCase>;
  /** Every pack the folder holds afterwards, by file, as text. */
  files: Map<string, string>;
  /** The packs that change or are new. */
  write: string[];
  /** The packs no longer needed and the loose cases packed, by file. */
  remove: string[];
  /** The loose cases that replaced a packed one (`--replace`). */
  replaced: string[];
  problems: string[];
}

/**
 * Plans `npm run golden` for a folder: its loose cases go into their groups' packs, each group keeps its base (a new
 * group's is worked out from its cases; `rebase` names groups to work out again), and every pack is written in the
 * golden form. A loose case whose name is packed already is refused, unless `replace`: then it replaces that case.
 * `rebase` is the groups to work out again, or "all" of the folder's.
 */
export function planGoldenFolder(dir: string, options: { rebase?: Set<string> | "all"; replace?: boolean } = {}): GoldenPlan {
  const folder = readGoldenFolder(dir);
  const where = relative(APP_ROOT, dir);
  const plan: GoldenPlan = { cases: new Map(), files: new Map(), write: [], remove: [], replaced: [], problems: [...folder.problems] };
  for (const [name, { golden }] of folder.packed) plan.cases.set(name, golden);
  for (const [name, { golden, file }] of folder.loose) {
    const packed = folder.packed.get(name);
    if (packed && !options.replace) {
      plan.problems.push(
        goldenKey(packed.golden) === goldenKey(golden)
          ? `${where}/${file}: ${name} is already in ${packed.file}, the same: a name is one case, so delete the loose file`
          : `${where}/${file}: ${name} is already in ${packed.file}, and they differ. Keep the changes of both (npm run golden -- --show ${basename(dir)}/${name} prints the packed one), then npm run golden -- --replace`,
      );
      continue;
    }
    if (packed) plan.replaced.push(name);
    plan.cases.set(name, golden);
  }
  for (const group of options.rebase === "all" ? [] : (options.rebase ?? [])) {
    if (![...plan.cases.keys()].some((name) => goldenGroup(name) === group)) plan.problems.push(`${where}: no group ${group} to rebase`);
  }
  if (plan.problems.length > 0) return plan;
  const groups = new Map<string, [string, GoldenCase][]>();
  for (const name of [...plan.cases.keys()].sort()) {
    const group = goldenGroup(name);
    groups.set(group, [...(groups.get(group) ?? []), [name, plan.cases.get(name)!]]);
  }
  for (const [group, cases] of groups) {
    const kept = folder.bases.get(group);
    const rebased = options.rebase === "all" || options.rebase?.has(group);
    const base = kept && !rebased ? kept : goldenBase(cases.map(([, golden]) => golden));
    try {
      for (const [file, text] of packFiles(group, base, cases)) plan.files.set(file, text);
    } catch (error) {
      plan.problems.push(`${where}: ${(error as Error).message}`);
    }
  }
  for (const [file, text] of plan.files) if (folder.packs.get(file) !== text) plan.write.push(file);
  for (const file of folder.packs.keys()) if (!plan.files.has(file)) plan.remove.push(file);
  for (const { file } of folder.loose.values()) if (!plan.files.has(file)) plan.remove.push(file);
  return plan;
}

/**
 * Every case of a folder, by name, read back in full, from its packs and its loose files alike (a test reads a case
 * before `npm run golden` packs it; test/engine/golden.test.ts refuses a loose one). A name in two places fails.
 */
export function goldenCasesIn(dir: string): Map<string, GoldenCase> {
  const folder = readGoldenFolder(dir);
  const problems = [...folder.problems];
  for (const [name, { file }] of folder.loose) {
    const packed = folder.packed.get(name);
    if (packed) problems.push(`${relative(APP_ROOT, dir)}/${file}: ${name} is already in ${packed.file}`);
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const cases = new Map<string, GoldenCase>();
  for (const name of [...folder.packed.keys(), ...folder.loose.keys()].sort()) cases.set(name, (folder.packed.get(name) ?? folder.loose.get(name))!.golden);
  return cases;
}

/**
 * Golden cases are stored in this form: JSON with each member of an object or array that doesn't fit on a line of
 * 120 characters on a line of its own, without indentation or spaces. A changed figure is a changed line.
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

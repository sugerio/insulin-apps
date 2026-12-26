import type { CompiledRules } from "./rules.ts";

// How src/app/shared/rules/<country>-<year>.json stores a compiled rule set, and how the app reads it back. The
// platform stores at most 10 MiB of an app and 1 MiB a file, so a rule set is stored smaller than its compiled JSON and
// reads back to exactly that JSON (scripts/rules-source.ts checks it for each file it writes, and the tests for each
// file there is):
//
// - A year that extends another (`extends`) keeps only what differs from that year's compiled rules, read first: the
//   entries it replaces or adds, `null` for each it removes, and its manifest's fields and forms to add where they
//   differ. Its forms are its own, as forms don't extend; its forms not out are their ids, each a form of the year it
//   extends, printed there or not out there either, but for a form new in it (compile.ts formsNotOut), which the year
//   before doesn't name: that one is written whole.
// - Objects that have the same keys as another (the fields of a form, the lines, the params) are each written as an
//   array, `[n, ...values]`, their keys once, in `keys[n]`; every other array is written `[-1, ...items]`.
// - A year's state folders (rules/us/2026/states/il/) are each stored in a file of their own beside the year's,
//   us-2026-il.json (StatePart): the year's file holds the year without them, and each state's file what its folder
//   adds to it. The app reads the year's file and then its states' files, by code (assembleRules), and the compiler
//   builds such a year the same way, so a state's change touches its own file only, and what is stored reads back as
//   compiled.

/** A rule set as its file stores it. */
export interface StoredRules {
  keys: string[][];
  rules: unknown;
}

/** A form of the year before that a year doesn't print, as it names it (compile.ts `formsNotOut`). */
type FormNotOut = NonNullable<CompiledRules["formsNotOut"]>[number];

/** A form the year before printed, as a year that doesn't print it names it. */
export function formNotOut(id: string, form: { title: string; url: string; applies: string }): FormNotOut {
  return { id, title: form.title, site: new URL(form.url).hostname, applies: form.applies };
}

/**
 * How a year that extends another stores each field of its compiled rules, in the compiled order: as it is (`own`), its
 * entries that differ (`entries`; `someEntries` when a rule set may have none, such as Canada's states), its forms not
 * out by id (`notOut`), or only when it differs (`changed`).
 */
const FIELDS: { [Field in keyof CompiledRules]-?: "own" | "entries" | "someEntries" | "notOut" | "changed" } = {
  country: "own",
  year: "own",
  filingUnit: "own",
  result: "changed",
  resultWhen: "changed",
  params: "entries",
  lines: "entries",
  questions: "entries",
  slips: "entries",
  hints: "entries",
  forms: "own",
  formsToAdd: "changed",
  notes: "changed",
  formsNotOut: "notOut",
  outcome: "changed",
  balances: "changed",
  residency: "changed",
  reading: "changed",
  states: "someEntries",
  otherStates: "someEntries",
  version: "own",
};

type Entries = Record<string, unknown>;

/** A compiled rule set as its file stores it; `base` is the compiled rules of the year it extends, if it extends one. */
export function storeRules(compiled: CompiledRules, base?: CompiledRules): StoredRules {
  const plain = JSON.parse(JSON.stringify(compiled)) as Record<string, unknown>;
  if (!base) return pack(plain);
  const before = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  const stored: Record<string, unknown> = { extends: base.year };
  for (const [field, how] of Object.entries(FIELDS)) {
    const value = plain[field];
    const was = before[field];
    if (how === "own") stored[field] = value;
    else if (how === "entries") stored[field] = changedEntries(value as Entries, was as Entries);
    else if (how === "someEntries") {
      const changed = changedEntries((value ?? {}) as Entries, (was ?? {}) as Entries);
      if (Object.keys(changed).length > 0) stored[field] = changed;
    }    else if (how === "notOut") {
      if (value !== undefined) stored[field] = (value as FormNotOut[]).map((form) => (JSON.stringify(namedIn(base, form.id)) === JSON.stringify(form) ? form.id : form));
    } else if (JSON.stringify(value) !== JSON.stringify(was)) stored[field] = value ?? null;
  }
  return pack(stored);
}

/** What a rule set's file holds, unpacked: its compiled rules, or, for a year that extends another, what it changes. */
export function storedContent(stored: unknown): Record<string, unknown> {
  const { keys, rules } = stored as StoredRules;
  const read = (value: unknown): unknown => {
    if (!Array.isArray(value)) {
      if (value === null || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, read(each)]));
    }
    const [shape, ...values] = value as [number, ...unknown[]];
    if (shape === -1) return values.map(read);
    return Object.fromEntries(keys[shape]!.map((key, index) => [key, read(values[index])]));
  };
  return read(rules) as Record<string, unknown>;
}

/** Reads a rule set's file back as its compiled rules; `base` gives the compiled rules of the year it extends. */
export function readStoredRules(stored: unknown, base: (year: number) => CompiledRules): CompiledRules {
  const content = storedContent(stored);
  if (content.extends === undefined) return content as CompiledRules;
  const before = base(content.extends as number) as unknown as Record<string, unknown>;
  const compiled: Record<string, unknown> = {};
  for (const [field, how] of Object.entries(FIELDS)) {
    let value: unknown;
    if (how === "own") value = content[field];
    else if (how === "entries") value = withEntries(before[field] as Entries, content[field] as Entries);
    else if (how === "someEntries") value = someEntries(withEntries((before[field] ?? {}) as Entries, (content[field] ?? {}) as Entries));
    else if (how === "notOut") value = (content[field] as (string | FormNotOut)[] | undefined)?.map((each) => (typeof each === "string" ? notOutIn(before as unknown as CompiledRules, each) : each));
    else value = field in content ? (content[field] ?? undefined) : before[field];
    if (value !== undefined) compiled[field] = value;
  }
  return compiled as CompiledRules;
}

/**
 * What a state's folder adds to its year (us-2026-il.json): its entries, compiled (`null` removes one the year inherits),
 * the forms it prints, the forms not out of the year without it that it prints again, names again or removes (`notOut`,
 * by id), and the forms new in the year that it names as not out (`formsNotOut`, after the year's; none when it names
 * none). `version` is its content's hash.
 */
export interface StatePart {
  state: string;
  version: string;
  params: Entries;
  lines: Entries;
  questions: Entries;
  slips: Entries;
  hints: Entries;
  states: Entries;
  formsToAdd: Entries;
  forms: CompiledRules["forms"];
  notOut: string[];
  formsNotOut?: FormNotOut[];
}

/** The kinds of entries a state's folder can add, replace or remove, as its file holds them. */
export const PART_ENTRIES = ["params", "lines", "questions", "slips", "hints", "states", "formsToAdd"] as const;

/** A state's part as its file stores it, and read back. */
export const storeStatePart = (part: StatePart): StoredRules => pack(part);
export const readStatePart = (stored: unknown): StatePart => storedContent(stored) as unknown as StatePart;

/**
 * A year with its states' parts, in the order of their codes: each part's entries over the year's (new ones last), its
 * forms after the year's, the forms it prints again, names again or removes no longer the year's not out, and the forms
 * new in the year it names after the year's. Its version names the year's and each part's: `<year's>+il.<part's>`.
 * Without parts, the year as it is.
 */
export function assembleRules(base: CompiledRules, parts: StatePart[]): CompiledRules {
  if (parts.length === 0) return base;
  const sorted = [...parts].sort((a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : 0));
  const entries: Record<(typeof PART_ENTRIES)[number], Entries> = {
    params: base.params,
    lines: base.lines,
    questions: base.questions,
    slips: base.slips,
    hints: base.hints,
    states: base.states ?? {},
    formsToAdd: Object.fromEntries(base.formsToAdd.map(({ id, ...each }) => [id, each])),
  };
  let forms = base.forms;
  const dropped = new Set<string>();
  for (const part of sorted) {
    for (const section of PART_ENTRIES) entries[section] = withEntries(entries[section], part[section]);
    forms = { ...forms, ...part.forms };
    for (const id of part.notOut) dropped.add(id);
  }
  const notOut = [...(base.formsNotOut ?? []).filter((form) => !dropped.has(form.id)), ...sorted.flatMap((part) => part.formsNotOut ?? [])];
  const assembled: Record<string, unknown> = {
    ...base,
    ...entries,
    states: someEntries(entries.states),
    forms,
    formsToAdd: Object.entries(entries.formsToAdd).map(([id, each]) => ({ id, ...(each as object) })),
    formsNotOut: notOut.length > 0 ? notOut : undefined,
    version: [base.version, ...sorted.map((part) => `${part.state.toLowerCase()}.${part.version}`)].join("+"),
  };
  // In the compiled order, as the compiler writes it and readStoredRules reads it back.
  return Object.fromEntries(Object.keys(FIELDS).flatMap((field) => (assembled[field] === undefined ? [] : [[field, assembled[field]]]))) as CompiledRules;
}

/** A record of entries, or undefined when it has none. */
function someEntries(entries: Entries): Entries | undefined {
  return Object.keys(entries).length > 0 ? entries : undefined;
}

/** The entries that differ from the year before's: replaced and new ones, and `null` for each removed. */
function changedEntries(entries: Entries, was: Entries): Entries {
  const changed: Entries = {};
  for (const [id, entry] of Object.entries(entries)) if (JSON.stringify(entry) !== JSON.stringify(was[id])) changed[id] = entry;
  for (const id of Object.keys(was)) if (!(id in entries)) changed[id] = null;
  return changed;
}

/** The year before's entries with a year's changes, in the order the compiler merges them: new ones last. */
function withEntries(was: Entries, changes: Entries): Entries {
  const entries = { ...was };
  for (const [id, entry] of Object.entries(changes)) {
    if (entry === null) delete entries[id];
    else entries[id] = entry;
  }
  return entries;
}

/** A form not out, as the year before printed it or named it not out. */
function notOutIn(before: CompiledRules, id: string): FormNotOut {
  const named = namedIn(before, id);
  if (!named) throw new Error(`${before.country}-${before.year} has no form ${id} for the year after it to name as not out`);
  return named;
}

/** A form as the year before printed it or named it not out, or undefined when it has no form of that id. */
function namedIn(before: CompiledRules, id: string): FormNotOut | undefined {
  const form = before.forms[id];
  return form ? formNotOut(id, form) : before.formsNotOut?.find((each) => each.id === id);
}

/**
 * The files src/app/shared/rules/ holds, by name (`us-2026-il`), from their paths (`./us-2026-il.json`). They aren't
 * in git, so none at all means `npm run rules` never ran there (a vite or a script started without npm run): the
 * first rule set asked for fails, saying so, rather than every year going missing.
 */
export function storedFilesByName(files: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const named = Object.fromEntries(Object.entries(files).map(([path, stored]) => [path.slice(path.lastIndexOf("/") + 1, -".json".length), stored]));
  if (Object.keys(named).length === 0) throw new Error("src/app/shared/rules/ holds no compiled rule set: run npm run rules (npm run dev, typecheck, test and build run it first)");
  return named;
}

/**
 * A country's year as `npm run rules` compiled it, from the files src/app/shared/rules/ holds, by name: the year's
 * (`us-2026`), read on the year it extends, and its states' (`us-2026-il`), by code. Undefined when there is no file for
 * the year. The app gives it the files it bundles (rules/index.ts), the scripts those on disk (scripts/rules-source.ts).
 */
export function rulesFromFiles(files: Readonly<Record<string, unknown>>, country: string, year: number): CompiledRules | undefined {
  const stored = files[`${country}-${year}`];
  if (stored === undefined) return undefined;
  const base = readStoredRules(stored, (before) => {
    const compiled = rulesFromFiles(files, country, before);
    if (!compiled) throw new Error(`${country}-${year} extends ${before}, which the app has no rules for`);
    return compiled;
  });
  const parts = Object.keys(files)
    .filter((name) => statePartOf(name)?.year === `${country}-${year}`)
    .sort()
    .map((name) => readStatePart(files[name]));
  return assembleRules(base, parts);
}

/** The year and state a stored file's name gives for a state's part (`us-2026-il`), or undefined for a year's own. */
export function statePartOf(name: string): { year: string; state: string } | undefined {
  const match = /^([a-z]{2}-\d{4})-([a-z]{2})$/.exec(name);
  return match ? { year: match[1]!, state: match[2]!.toUpperCase() } : undefined;
}

/** Writes the objects that share their keys as arrays, their keys once (above). */
function pack(value: unknown): StoredRules {
  const uses = new Map<string, number>();
  const count = (each: unknown): void => {
    if (Array.isArray(each)) return each.forEach(count);
    if (each === null || typeof each !== "object") return;
    const shape = JSON.stringify(Object.keys(each));
    uses.set(shape, (uses.get(shape) ?? 0) + 1);
    Object.values(each).forEach(count);
  };
  count(value);
  const keys: string[][] = [];
  const shapes = new Map<string, number>();
  const write = (each: unknown): unknown => {
    if (Array.isArray(each)) return [-1, ...each.map(write)];
    if (each === null || typeof each !== "object") return each;
    const names = Object.keys(each);
    const values = Object.values(each).map(write);
    const shape = JSON.stringify(names);
    if (uses.get(shape)! < 2) return Object.fromEntries(names.map((name, index) => [name, values[index]]));
    let index = shapes.get(shape);
    if (index === undefined) {
      index = keys.push(names) - 1;
      shapes.set(shape, index);
    }
    return [index, ...values];
  };
  return { keys, rules: write(value) };
}

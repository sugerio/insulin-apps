import type { CompiledRules } from "./rules.ts";

// How src/app/shared/rules/<country>-<year>.json stores a compiled rule set, and how the app reads it back. The
// platform stores at most 10 MiB of an app and 1 MiB a file, so a rule set is stored smaller than its compiled JSON and
// reads back to exactly that JSON (scripts/rules-source.ts checks it for each file it writes, and the tests for each
// file there is):
//
// - A year that extends another (`extends`) keeps only what differs from that year's compiled rules, read first: the
//   entries it replaces or adds, `null` for each it removes, and its manifest's fields and forms to add where they
//   differ. Its forms are its own, as forms don't extend; its forms not out are their ids, each a form of the year it
//   extends, printed there or not out there either.
// - Objects that have the same keys as another (the fields of a form, the lines, the params) are each written as an
//   array, `[n, ...values]`, their keys once, in `keys[n]`; every other array is written `[-1, ...items]`.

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
 * entries that differ (`entries`), its forms not out by id (`notOut`), or only when it differs (`changed`).
 */
const FIELDS: { [Field in keyof CompiledRules]-?: "own" | "entries" | "notOut" | "changed" } = {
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
  formsNotOut: "notOut",
  outcome: "changed",
  balances: "changed",
  residency: "changed",
  reading: "changed",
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
    else if (how === "notOut") {
      if (value !== undefined) stored[field] = (value as FormNotOut[]).map((form) => form.id);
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
    else if (how === "notOut") value = (content[field] as string[] | undefined)?.map((id) => notOutIn(before as unknown as CompiledRules, id));
    else value = field in content ? (content[field] ?? undefined) : before[field];
    if (value !== undefined) compiled[field] = value;
  }
  return compiled as CompiledRules;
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
  const form = before.forms[id];
  if (form) return formNotOut(id, form);
  const named = before.formsNotOut?.find((each) => each.id === id);
  if (!named) throw new Error(`${before.country}-${before.year} has no form ${id} for the year after it to name as not out`);
  return named;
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

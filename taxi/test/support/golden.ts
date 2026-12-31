import { join } from "node:path";
import { GOLDEN_ROOT, goldenCasesIn, goldenFolders as folders } from "../../scripts/rules-source.ts";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";

// The golden cases (test/golden/<country>-<year>/), packed one file per group (taxi/AGENTS.md, "Golden cases"), read
// back in full: every test that starts from a case reads it here, by its folder and name, never by its file.
// `npm run golden -- --show us-2026/ny-single-albany` prints one.

/** A golden case: an engine input, the lines expected of each return and, for what the app refuses, what each return says. */
export interface Golden {
  about: string;
  input: EngineInput;
  expected: Record<string, Record<string, string | null>>;
  /** What each return says this app doesn't prepare (unsupported() reasons): it isn't printed. */
  refused?: Record<string, string[]>;
}

const read = new Map<string, Map<string, Golden>>();

function folder(name: string): Map<string, Golden> {
  let cases = read.get(name);
  if (!cases) {
    if (!folders().includes(name)) throw new Error(`No folder test/golden/${name}`);
    cases = goldenCasesIn(join(GOLDEN_ROOT, name)) as unknown as Map<string, Golden>;
    read.set(name, cases);
  }
  return cases;
}

/**
 * A case by its folder and name, `us-2026/ny-single-albany`: a copy of its own, for a test to change. A test that reads
 * only part of it may name the shape it reads: `goldenCase<{ input: { answers: … } }>(…)`.
 */
export function goldenCase<T = Golden>(path: string): T {
  const [name, ...rest] = path.split("/").reverse();
  const golden = folder(rest.reverse().join("/")).get(name!);
  if (!golden) throw new Error(`No golden case ${path} (test/golden/${path.split("/")[0]}/, npm run golden -- --show <folder>/<name>)`);
  return structuredClone(golden) as unknown as T;
}

/** A case's engine input, `us-2026/ny-single-albany`: a copy of its own. */
export function goldenInput(path: string): EngineInput {
  return goldenCase(path).input;
}

/** A folder's cases, `us-2026`, in name order, each a copy of its own. */
export function goldenCases(name: string): { name: string; golden: Golden }[] {
  return [...folder(name)].map(([each, golden]) => ({ name: each, golden: structuredClone(golden) }));
}

/** The folders of test/golden/, `us-2026`. */
export function goldenFolders(): string[] {
  return folders();
}

/** A folder's case names, `us-2026`, in order. */
export function goldenNames(name: string): string[] {
  return [...folder(name).keys()];
}

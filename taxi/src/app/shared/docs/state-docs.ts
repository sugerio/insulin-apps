// Each US state's text in Taxi's Docs lives in its own rules folder, rules/us/<year>/states/<code>/docs.md, so a state's
// pull request changes its own folder and no shared page (Chengjun Yuan's decision of 2026-12-28, SUG-11535). The pages
// that speak of the states place the states' fragments: the public pages through their templates (docs/templates/,
// written into docs/public/ by `npm run docs`) and the in-app pages through src/app/pages/docs/states.tsx. A place
// without a rules folder of its own, such as Washington, keeps its fragments in docs/fragments.md.
//
// A docs file is front matter, then fragments:
//
//   ---
//   state: CO
//   order: 110
//   ---
//
//   @@ returnForm
//   Colorado's Form DR 0104
//
//   @@ overview.approvalBullets
//   - the Colorado Department of Revenue hasn't confirmed ...
//
// A state's docs file is read from the latest year that has a folder for it (latestDocsFiles): a later year's folder
// with a docs.md replaces the earlier year's.
//
// Each fragment starts at a line `@@ <slot>`, with `order=<n>` after it where this slot places the state elsewhere than
// its `order`, and runs to the next such line. A page places a slot's fragments in order (then by state), joined as the
// place asks: "A, B and C", one after another, or each its own paragraph.

/** One state's text for one place of the Docs. */
export interface StateFragment {
  /** The state's code in capitals, `CO`, or a place's (`WA`). */
  state: string;
  slot: string;
  order: number;
  /** The fragment, as written, without the blank lines around it. */
  text: string;
  file: string;
}

export class StateDocsError extends Error {
  constructor(file: string, message: string) {
    super(`${file}: ${message}`);
    this.name = "StateDocsError";
  }
}

const SLOT = /^[a-z][a-zA-Z0-9-]*(?:\.[a-z][a-zA-Z0-9-]*)*$/;

/** The fragments of one docs file. */
export function parseStateDocs(source: string, file: string): StateFragment[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") throw new StateDocsError(file, "starts with front matter: ---, state: <code>, order: <n>, ---");
  const end = lines.indexOf("---", 1);
  if (end < 0) throw new StateDocsError(file, "its front matter has no closing ---");
  const meta = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const match = /^([a-z]+):\s*(.+?)\s*$/.exec(line);
    if (!match) throw new StateDocsError(file, `front matter line "${line}": key: value`);
    meta.set(match[1]!, match[2]!);
  }
  const state = meta.get("state") ?? "";
  if (!/^[A-Z]{2}$/.test(state)) throw new StateDocsError(file, "front matter names its state's code in capitals (state: CO)");
  const order = Number(meta.get("order"));
  if (!Number.isInteger(order)) throw new StateDocsError(file, "front matter gives the state's place among the states (order: 110)");
  for (const key of meta.keys()) if (key !== "state" && key !== "order") throw new StateDocsError(file, `front matter has state and order only, not ${key}`);

  const fragments: StateFragment[] = [];
  let current: { slot: string; order: number; lines: string[] } | undefined;
  const close = () => {
    if (!current) return;
    const body = current.lines.join("\n").replace(/^\s*\n/, "").replace(/\s+$/, "");
    if (body.trim() === "") throw new StateDocsError(file, `the fragment ${current.slot} is empty`);
    if (fragments.some((each) => each.slot === current!.slot)) throw new StateDocsError(file, `the fragment ${current.slot} is given twice`);
    fragments.push({ state, slot: current.slot, order: current.order, text: body, file });
  };
  for (const line of lines.slice(end + 1)) {
    if (line.startsWith("@@")) {
      close();
      const [, slot = "", ...options] = line.trim().split(/\s+/);
      if (!SLOT.test(slot)) throw new StateDocsError(file, `"${line}": a fragment starts with @@ and its slot (@@ overview.approvalBullets)`);
      let at = order;
      for (const option of options) {
        const match = /^order=(-?\d+)$/.exec(option);
        if (!match) throw new StateDocsError(file, `"${line}": the only option is order=<n>`);
        at = Number(match[1]);
      }
      current = { slot, order: at, lines: [] };
    } else if (current) current.lines.push(line);
    else if (line.trim() !== "") throw new StateDocsError(file, `text before the first fragment: "${line}"`);
  }
  close();
  return fragments;
}

/**
 * Of the states' docs files, each state's from the latest year that has one (rules/us/2027/states/co/docs.md over
 * rules/us/2026/states/co/docs.md); any other file (docs/fragments.md) as it is.
 */
export function latestDocsFiles<T extends { file: string }>(files: readonly T[]): T[] {
  const latest = new Map<string, { year: number; at: number }>();
  files.forEach((each, at) => {
    const match = /(?:^|\/)rules\/us\/(\d{4})\/states\/([a-z]{2})\/docs\.md$/.exec(each.file);
    if (!match) return;
    const year = Number(match[1]);
    const before = latest.get(match[2]!);
    if (!before || year > before.year) latest.set(match[2]!, { year, at });
  });
  const kept = new Set([...latest.values()].map((each) => each.at));
  return files.filter((each, at) => kept.has(at) || !/(?:^|\/)rules\/us\/\d{4}\/states\/[a-z]{2}\/docs\.md$/.test(each.file));
}

/** The fragments of every docs file, by slot, each slot in its order (then by state). */
export function collectStateDocs(files: readonly { file: string; source: string }[]): Map<string, StateFragment[]> {
  const bySlot = new Map<string, StateFragment[]>();
  const states = new Map<string, string>();
  for (const { file, source } of files) {
    const fragments = parseStateDocs(source, file);
    const state = fragments[0]?.state;
    if (state === undefined) continue;
    const other = states.get(state);
    if (other !== undefined) throw new StateDocsError(file, `${state}'s Docs text is in ${other} already: a state has one docs file`);
    states.set(state, file);
    for (const fragment of fragments) bySlot.set(fragment.slot, [...(bySlot.get(fragment.slot) ?? []), fragment]);
  }
  for (const fragments of bySlot.values()) fragments.sort((a, b) => a.order - b.order || a.state.localeCompare(b.state));
  return bySlot;
}

/** Items joined as a sentence joins them: "A", "A and B", "A, B and C" (or "A, B or C"). */
export function joinList(items: readonly string[], conjunction: "and" | "or" = "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** A count as a sentence writes it: "eight", or 13 and more in figures. */
export function countWord(count: number): string {
  return NUMBERS[count] ?? String(count);
}

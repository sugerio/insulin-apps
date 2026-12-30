import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { collectStateDocs } from "../../src/app/shared/docs/state-docs.ts";
import { stateDocsFiles } from "../../scripts/docs-source.ts";
import { RULES_ROOT } from "../../scripts/rules-source.ts";

// What the shared tests expect of each US state whose return Taxi prepares, one fixture a state, in
// test/support/states/<code>.ts (SUG-11885): its name, the task that built it, the years whose rules have its entry, the
// caution on its return or the agency whose forms Taxi lists, its item in each list of the states the Docs give, its
// lines no golden case makes non-zero, and the few answers and texts of its rules other shared tests need. Each is
// written by hand, never read from the rules or the Docs it checks. The shared tests find every fixture here and build
// their lists of the states from them: test/support/state-caution.ts and state-list.ts, test/engine/golden.test.ts,
// us-2026.test.ts and us-years.test.ts, test/web/docs.test.tsx, state-machinery.test.tsx and us-2026.test.tsx. So a
// state's build adds its rules folder (rules/us/<year>/states/<code>/), its fixture, its golden cases and its own tests,
// and edits no shared test but, for a state printed on its own forms, docs.test.tsx's test of the forms route
// (taxi/AGENTS.md); test/engine/state-fixtures.test.ts checks every state Taxi prepares has a fixture, and only those.

/** The lists of the states the Docs give that test/web/docs.test.tsx checks, by the slot the states' docs files fill. */
export const DOCS_SLOTS = [
  // "California's Form 540, …": every state's return, on Getting started and US tax basics.
  "returnForm",
  // "the Pennsylvania, …, Colorado and South Carolina Departments of Revenue": the agencies Finish names forms that aren't
  // out by.
  "notOutDepartmentOfRevenue",
  // "California's Franchise Tax Board, …": the other agencies of that list, each with its comma.
  "app.us-tax-basics.notOutAgencies",
  // "Virginia's, …": the states whose 2026 forms Taxi prints, on US tax basics.
  "printed",
  // "Virginia's, …": the states whose 2026 forms Taxi prints, on Getting started.
  "app.getting-started.printedForms",
  // "Virginia's forms for a Virginia return, …": what a 2026 download holds besides the worksheet.
  "printedDownload",
  // "North Carolina's and Massachusetts's": the states whose entries Taxi lists for the agency's own fill-in forms.
  "listedPossessive",
  // "Connecticut's": the states whose entries Taxi lists to write by hand on the agency's own forms, which aren't fill-in
  // forms.
  "listedByHandPossessive",
  // "North Carolina's and Massachusetts's": of those, the states whose 2026 forms aren't out, in how it works.
  "how-it-works.listedNotOut",
  // "Virginia's return (Form 760, …), Ohio's (Form IT 1040), …": the public overview's list.
  "overview.alsoPrepares",
  // "Arizona, California, …": the states whose returns take a resident's income from Canada from the federal return, on
  // US tax basics (Living in the United States with income from Canada).
  "canadaFromFederal",
  // "Georgia counts … in its retirement income exclusion;": the states that count that income their own way, a run.
  "canadaOwnRule",
  // "Massachusetts (line 3), …": the states that add a Canadian employer's wages to a line of their own.
  "canadaWages",
  // "Massachusetts": the states whose credit for the Canadian tax the federal credit doesn't use Taxi refuses.
  "canadaCreditUnused",
  // "Minnesota, New York and South Carolina": the same for a credit for a province's tax.
  "canadaCreditProvince",
  // "Arizona and North Carolina": the same for a credit for any Canadian tax.
  "canadaCreditAny",
] as const;

export type DocsSlot = (typeof DOCS_SLOTS)[number];

export interface StateFixture {
  /** The state's code, its folder's in capitals: rules/us/2026/states/sc/ is SC, in test/support/states/sc.ts. */
  code: string;
  /** Its name, as Personal info's state picker and its notes say it. */
  name: string;
  /** The task that built its return (its latest year's), and the figures it came from. */
  task: string;
  /** The years whose rules have its entry, each preparing its return. */
  years: readonly number[];
  /**
   * Its rules files outside a folder of its own, from rules/: California's and New York's 2025 files
   * (`us/2025/california.yaml`), which rules/us/2025/states.yaml declares. A state with only folders has none.
   */
  files?: readonly string[];
  /**
   * The caution on its return, the last sentence of its entry's `finish` and `mail` in each of its years: its agency
   * approves the forms software prints, and hasn't said whether its own form filled in by Taxi needs that approval
   * (Chengjun Yuan's decision on SUG-4203). None for a state whose rules exempt a copy of its public form.
   */
  caution?: string;
  /**
   * Its agency, whose forms Taxi lists for the person to type into the agency's own fill-in forms and never draws on
   * (engine/rules.ts LISTED_AGENCIES; Chengjun Yuan's decision of 2026-12-26 on SUG-10770), by name and site; and the
   * ids of its forms in the latest year's rules, none while they aren't out. The sentence names the agency's forms by its
   * own noun, the Department's unless `noun` gives another ("Tax Division": the West Virginia Tax Division's; "Commission":
   * the Utah State Tax Commission's). An agency
   * whose forms have no fill-in fields (LISTED_AGENCIES `entry: "hand"`) gives `hand`, how its forms ask the entries
   * written ("in black ink and capital letters"), which the person writes on them by hand (test/support/state-list.ts);
   * and `printed` when its sentence says its forms are printed from its site (Connecticut's).
   */
  listed?: { agency: string; site: string; forms: readonly string[]; noun?: string; hand?: string; printed?: true };
  /** Its item in each list of the states that test/web/docs.test.tsx checks, as the Docs say it. */
  docs: { returnForm: string } & Partial<Record<DocsSlot, string>>;
  /** Its lines no golden case makes non-zero, and why that is fine (test/engine/golden.test.ts ALWAYS_ZERO). */
  alwaysZero?: Readonly<Record<string, string>>;
  /**
   * For a resident of the state in the 2025 cases test/engine/us-2026.test.ts works out a year on (community property):
   * the answers its 2026 return asks that have no default, and the ids of its own questions, which 2025 didn't ask.
   */
  rerun?: { answers: Readonly<Record<string, boolean | string>>; questions: RegExp };
  /**
   * The texts of its 2026 rules that write out a year the law fixes, which test/engine/us-years.test.ts allows, by where
   * they are (`lines.MASCOPE.gifts`), and why.
   */
  writtenYears?: Readonly<Record<string, string>>;
}

const FILES = import.meta.glob<StateFixture>("./states/*.ts", { import: "default", eager: true });

/** Every state's fixture, by its file: `sc` for test/support/states/sc.ts. */
export const FIXTURE_FILES: ReadonlyMap<string, StateFixture> = new Map(
  Object.entries(FILES).map(([path, fixture]) => [/^\.\/states\/([^/]+)\.ts$/.exec(path)![1]!, fixture]),
);

/** Every state's fixture, in the order of their codes. */
export const STATES: readonly StateFixture[] = [...FIXTURE_FILES.values()].sort((a, b) => a.code.localeCompare(b.code));

/** The codes of the states with a folder in a year's US rules (rules/us/2026/states/sc/ is SC), each preparing its return. */
export function stateFolders(year: number): string[] {
  const states = join(RULES_ROOT, "us", String(year), "states");
  if (!existsSync(states)) return [];
  return readdirSync(states, { withFileTypes: true }).filter((each) => each.isDirectory()).map((each) => each.name.toUpperCase());
}

/** A state's fixture, by its code. */
export function stateFixture(code: string): StateFixture {
  const found = STATES.find((each) => each.code === code);
  if (!found) throw new Error(`No fixture for the state ${code}: add test/support/states/${code.toLowerCase()}.ts`);
  return found;
}

let slots: ReturnType<typeof collectStateDocs> | undefined;

/** The codes of the states whose docs files fill a slot, in the order the app's Docs place them (shared/docs/state-docs.ts). */
export function docsOrder(slot: string): string[] {
  slots ??= collectStateDocs(stateDocsFiles());
  return (slots.get(slot) ?? []).map((fragment) => fragment.state);
}

/** A state's docs file: its folder's docs.md in the latest year that has one. */
function docsFileOf(code: string): string | undefined {
  const us = join(RULES_ROOT, "us");
  const years = readdirSync(us).filter((name) => /^\d{4}$/.test(name)).sort().reverse();
  return years.map((year) => join(us, year, "states", code.toLowerCase(), "docs.md")).find((file) => existsSync(file));
}

/**
 * The codes of the states with a fixture whose docs files fill a slot, in the order their docs files ask: the slot's
 * `order=`, or else the file's `order`, then by code. Read here, not with the app's parser, whose lists the tests check.
 */
export function docsPlaced(slot: string): string[] {
  const slotLine = new RegExp(`^@@[ \\t]+${slot.replaceAll(".", "\\.")}(?:[ \\t]+order=(-?\\d+))*[ \\t]*$`, "m");
  const placed = STATES.flatMap((state) => {
    const file = docsFileOf(state.code);
    const text = file === undefined ? "" : readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const fragment = slotLine.exec(text);
    if (!fragment) return [];
    return [{ code: state.code, at: Number(fragment[1] ?? /^order:[ \t]*(-?\d+)[ \t]*$/m.exec(text)?.[1]) }];
  });
  return placed.sort((a, b) => a.at - b.at || (a.code < b.code ? -1 : 1)).map((each) => each.code);
}

/**
 * A list of the states as the Docs give it, from each state's item in its fixture, in the order their docs files ask:
 * "A, B and C" (or "A, B or C"), or "A B C" for the items of a run (each a sentence's part, with its own comma).
 */
export function docsList(slot: DocsSlot, join: "and" | "or" | "run" = "and"): string {
  const items = docsPlaced(slot).map((code) => {
    const item = stateFixture(code).docs[slot];
    if (item === undefined) throw new Error(`${code}'s docs file fills ${slot}, and its fixture (test/support/states/${code.toLowerCase()}.ts) doesn't say it`);
    return item;
  });
  return join === "run" ? items.join(" ") : joined(items, join);
}

/** Items as a sentence joins them, "A, B and C" (or "A, B or C"): the tests' own, not the app's joinList. */
export function joined(items: readonly string[], conjunction: "and" | "or" = "and"): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${conjunction} ${items.at(-1)}`;
}

/** Every state's lines no golden case makes non-zero, by line id; a line two fixtures give is refused. */
export function stateAlwaysZero(): Record<string, string> {
  const lines: Record<string, string> = {};
  for (const state of STATES) {
    for (const [id, why] of Object.entries(state.alwaysZero ?? {})) {
      if (id in lines) throw new Error(`${id} is in two states' fixtures' alwaysZero`);
      lines[id] = why;
    }
  }
  return lines;
}

import "./setup.ts";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, onTestFinished } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// A line's explanation opened many levels down stays readable in a narrow place: the 18rem estimate column beside a
// step, and the Details sheet on a phone. In a 2026 Ontario return with adoption expenses, "Ontario adoption expenses"
// is 15 levels under Total payable. Indented 19 px a level, it had a 0 px wide row in the column, which couldn't be
// opened, and the sheet scrolled sideways (PR #101's e2e, E03 and E08; SUG-10101). jsdom has no layout, so the test
// works out each box's width from its classes, as the browser does: the margins, borders and paddings, and the
// container queries that apply, with a text's width from its characters. That model gives the widths Chromium measured
// at 1440 and 375 px, but it isn't the browser: a page test in a browser shows the sheet doesn't scroll sideways.
// Mathis is fictional.

/** Total payable, opened down to Ontario adoption expenses. */
const CHAIN = [
  "Provincial tax",
  "Ontario tax",
  "Ontario tax after the LIFT credit",
  "Ontario tax after the foreign tax credit",
  "Ontario tax after the reduction",
  "Ontario tax after surtax and the dividend credit",
  "Ontario tax after credits",
  "Ontario non-refundable tax credits",
  "Ontario credit amounts at the credit rate",
  "Ontario credit amounts",
  "Ontario amounts before medical expenses",
  "Ontario amounts with disability amounts",
  "Ontario amounts before disability amounts",
  "CPP, EI and adoption amounts",
  "Ontario adoption expenses",
];

/** Mathis, single in Ontario for 2026, with a T4 and the expenses of one child's adoption: the path to his Credits. */
async function seed(server: TestServer): Promise<string> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const mathis = await call<Person>("POST", "/api/people", { name: "Mathis Lavoie", relationship: "self", birthDate: "1987-09-14" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [mathis.id] });
  year = await call<TaxYear>("PUT", `/api/years/${year.key}/personal-info`, {
    revision: year.revision,
    maritalStatus: "single",
    adults: [{ personId: mathis.id, province: "ON", residentAllYear: true }],
  });
  const boxes = { 14: "64000", 16: "3599.75", 18: "1043.20", 22: "9200", 24: "64000", 26: "64000" };
  year = await call<TaxYear>("POST", `/api/years/${year.key}/slips`, { revision: year.revision, personId: mathis.id, type: "T4", issuer: "Bouleau Conseil inc.", boxes });
  const answers = { hasAdoption: true, adoptionExpenses: "12000", adoptedChildren: "1" };
  await call("PUT", `/api/years/${year.key}/answers`, { revision: year.revision, personId: mathis.id, answers });
  return `/returns/${year.key}/${mathis.id}/credits`;
}

/** The app at Mathis's return, at `step`. */
async function openReturn(step: "credits" | "finish") {
  let path = "";
  const { router } = await renderApp("/returns", { seed: async (server) => void (path = await seed(server)) });
  await act(() => router.navigate(path.replace(/credits$/, step)));
}

/** A screen as wide as the query asks: every media query matches, so the estimate is the column beside the step. */
function wideScreen() {
  const narrow = window.matchMedia;
  window.matchMedia = (query: string) => ({ ...narrow(query), matches: true });
  onTestFinished(() => {
    window.matchMedia = narrow;
  });
}

const REM = 16;
type Side = "marginLeft" | "marginRight" | "borderLeft" | "borderRight" | "paddingLeft" | "paddingRight";
const SPACING: Record<string, Side[]> = {
  m: ["marginLeft", "marginRight"],
  mx: ["marginLeft", "marginRight"],
  ml: ["marginLeft"],
  mr: ["marginRight"],
  p: ["paddingLeft", "paddingRight"],
  px: ["paddingLeft", "paddingRight"],
  pl: ["paddingLeft"],
  pr: ["paddingRight"],
};
const BORDER: Record<string, Side[]> = { "": ["borderLeft", "borderRight"], x: ["borderLeft", "borderRight"], l: ["borderLeft"], r: ["borderRight"] };

/**
 * The widths of `element`'s box, and of the boxes it holds down to `target`, each stretched to its parent's content box
 * (every box on the way is a block or a column), from the classes on them: Tailwind's spacing scale (`pl-3` is 0.75rem)
 * and borders of 1 px. A class behind `@max-[<n>rem]:` or `@min-[<n>rem]:` counts when the content box of the nearest
 * `@container` above it is narrower than that, or at least as wide; one behind any other variant doesn't count here.
 */
function widths(element: HTMLElement, width: number, target: HTMLElement): Map<HTMLElement, { border: number; content: number }> {
  const path: HTMLElement[] = [];
  for (let at: HTMLElement | null = target; at && at !== element; at = at.parentElement) path.unshift(at);
  const boxes = new Map<HTMLElement, { border: number; content: number }>();
  let outer = width;
  for (const [index, box] of [element, ...path].entries()) {
    const container = [element, ...path].slice(0, index).reverse().find((each) => each.classList.contains("@container"));
    const queryWidth = container ? boxes.get(container)!.content : Infinity;
    const sides: Record<Side, number> = { marginLeft: 0, marginRight: 0, borderLeft: 0, borderRight: 0, paddingLeft: 0, paddingRight: 0 };
    // Tailwind writes the classes for both sides before those for one, and those behind a variant after them all.
    const classes = [...box.classList].map((each) => {
      const query = /^@(max|min)-\[(\d+(?:\.\d+)?)rem\]:(.+)$/.exec(each);
      if (query) return { utility: query[3]!, applies: query[1] === "max" ? queryWidth < Number(query[2]) * REM : queryWidth >= Number(query[2]) * REM, order: 2 };
      return { utility: each, applies: !each.includes(":"), order: 0 };
    });
    for (const { utility } of classes.filter((each) => each.applies).sort((a, b) => a.order - b.order || sidesOf(b.utility) - sidesOf(a.utility))) {
      const spacing = /^(m|mx|ml|mr|p|px|pl|pr)-(\d+(?:\.\d+)?|px)$/.exec(utility);
      if (spacing) for (const side of SPACING[spacing[1]!]!) sides[side] = spacing[2] === "px" ? 1 : Number(spacing[2]) * 0.25 * REM;
      const border = /^border(?:-([xlr]))?(?:-(\d+))?$/.exec(utility);
      if (border) for (const side of BORDER[border[1] ?? ""]!) sides[side] = border[2] === undefined ? 1 : Number(border[2]);
    }
    const borderBox = index === 0 ? outer : outer - sides.marginLeft - sides.marginRight;
    const content = borderBox - sides.borderLeft - sides.borderRight - sides.paddingLeft - sides.paddingRight;
    boxes.set(box, { border: borderBox, content });
    outer = content;
  }
  return boxes;
}

/** How many sides a spacing or border class sets: one setting one side is written after one setting both (`px-4 pl-3`). */
function sidesOf(utility: string): number {
  return /^(?:ml|mr|pl|pr)-|^border-[lr]\b/.test(utility) ? 1 : 2;
}

/** A row of the explanation: the chevron (0.75rem), its value's text (0.6em a character in 0.75rem type) and the gaps. */
const CHEVRON = 0.75 * REM;
const GAP = 0.375 * REM;
const CHARACTER = 0.6 * 0.75 * REM;

/** Opens `labels` one under the other from the row `first`, and gives each row's button, the first one's included. */
function open(first: HTMLElement, labels: string[]): HTMLElement[] {
  const rows = [first];
  fireEvent.click(first);
  for (const label of labels) {
    const parent = rows.at(-1)!;
    const row = within(parent.parentElement!)
      .getAllByText(label, { selector: "button > span" })
      .map((span) => span.closest("button")!)
      .find((button) => button !== parent);
    expect(row, `${label}, under ${parent.textContent}`).toBeTruthy();
    fireEvent.click(row!);
    expect(row!.getAttribute("aria-expanded"), label).toBe("true");
    rows.push(row!);
  }
  return rows;
}

/** What a row needs beside its label: its chevron, its value and the gaps between them. */
function besideLabel(row: HTMLElement): number {
  const value = row.lastElementChild!.textContent!;
  return CHEVRON + 2 * GAP + value.length * CHARACTER;
}

/** The words of an opened row's source and notes that are wider than the box they are in, `width` its outer box's. */
function wordsTooWide(outer: HTMLElement, width: number, row: HTMLElement): string[] {
  const body = row.nextElementSibling!.firstElementChild as HTMLElement;
  const room = widths(outer, width, body).get(body)!.content;
  return [...body.querySelectorAll(":scope > p")].flatMap((paragraph) => paragraph.textContent!.split(/\s+/)).filter((word) => word.length * CHARACTER > room);
}

describe("a line's explanation opened many levels down", () => {
  it("fits the estimate column beside a step, where its deepest value can still be opened", async () => {
    wideScreen();
    await openReturn("credits");
    const column = await screen.findByRole("complementary", { name: "Return and estimate" });
    const total = await within(column).findByRole("button", { name: /^Total payable\s*\$/ });
    const rows = open(total, CHAIN);
    // The column is 18rem wide, its border and padding inside (StepLayout).
    const width = (row: HTMLElement) => widths(column, 18 * REM, row).get(row)!.border;
    // Where there is room, each level is indented under the one it went into, as before: 19 px a level.
    expect(rows.slice(0, 5).map(width)).toEqual([254, 234, 215, 196, 177]);
    // Every row keeps 4rem for its label beside its value, 15 levels down too.
    for (const [depth, row] of rows.entries()) {
      expect(width(row) - besideLabel(row), `${CHAIN[depth - 1] ?? "Total payable"}, ${depth} levels down`).toBeGreaterThanOrEqual(4 * REM);
    }
    expect(width(rows.at(-1)!)).toBeGreaterThanOrEqual(10 * REM);
    // Opened, the deepest value says how it is worked out.
    const deepest = rows.at(-1)!.parentElement!;
    expect(within(deepest).getByText(/^ON428 line 23 \(58330\)/)).toBeTruthy();
    expect(within(deepest).getByText(/^= if\(answer\.hasAdoption/)).toBeTruthy();
  });

  it("fits the Details sheet on a phone: no row of the chain, or word under it, is wider than its room", async () => {
    await openReturn("credits");
    const summary = await screen.findByRole("group", { name: "Estimate" });
    await within(summary).findByText(/^(Refund|Balance owing) \$/);
    fireEvent.click(within(summary).getByRole("button", { name: "Estimate details" }));
    const sheet = await screen.findByRole("dialog");
    const total = await within(sheet).findByRole("button", { name: /^Total payable\s*\$/ });
    const rows = open(total, CHAIN);
    // On a 375 px phone the sheet is three quarters of the screen: 280 px inside its border (shadcn/ui's Sheet).
    const width = (row: HTMLElement) => widths(sheet, 280, row).get(row)!.border;
    expect(rows.slice(0, 4).map(width)).toEqual([248, 228, 209, 190]);
    // Nothing in a row or under it is wider than the row: its chevron, value and gaps, with 4rem for its label, and each
    // word of its source and notes.
    for (const [depth, row] of rows.entries()) {
      const label = CHAIN[depth - 1] ?? "Total payable";
      expect(width(row) - besideLabel(row), `${label}, ${depth} levels down`).toBeGreaterThanOrEqual(4 * REM);
      expect(wordsTooWide(sheet, 280, row), label).toEqual([]);
    }
    // A label wraps anywhere: a dependant's long name is in it.
    for (const row of rows.slice(1)) expect(row.children[1]!.className, row.children[1]!.textContent!).toMatch(/(^|\s)wrap-anywhere(\s|$)/);
    expect(within(rows.at(-1)!.parentElement!).getByText(/^ON428 line 23 \(58330\)/)).toBeTruthy();
  });

  it("keeps indenting every level where there is room, as on Finish's lines", async () => {
    wideScreen();
    await openReturn("finish");
    const lines = await screen.findByRole("list", { name: "Key lines" });
    const total = await within(lines).findByRole("button", { name: /^Total payable\s*\$/ });
    const rows = open(total, CHAIN);
    // At 48rem, 15 levels at 19 px each still leave every row over 26rem: none stops indenting.
    const width = (row: HTMLElement) => widths(lines, 48 * REM, row).get(row)!.border;
    const steps = rows.slice(1).map((row, index) => width(rows[index]!) - width(row));
    expect(steps).toEqual([20, ...Array<number>(CHAIN.length - 1).fill(19)]);
  });
});

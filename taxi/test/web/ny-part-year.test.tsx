import "./setup.ts";
import { screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// New York's 2026 part-year resident return, Form IT-203 (SUG-12315), in the Docs: US tax basics and the public overview
// describe the move into or out of New York, what Taxi asks and what it refuses.

describe("the part-year Form IT-203 in the Docs", () => {
  it("is described on US tax basics", async () => {
    await renderApp("/docs/us-tax-basics");
    expect(await screen.findByText(/Moving into or out of New York \(Form IT-203\)\./, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText(/pay earned or awarded before moving out of New York is\s+New York's even when paid after the move \(Tax Law 639\)/)).toBeTruthy();
    expect(screen.getByText(/A\s+part-year resident outside New York City and Yonkers gets Form IT-203 too, when they lived in New York on December 31, or elsewhere\s+in the United States with a W-2 that shows New York \(someone who moved out with no such W-2, or abroad, gets none from Taxi\)/)).toBeTruthy();
  });

  it("is described on the public overview, with what Taxi refuses", () => {
    const overview = readFileSync(join(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain("**Moving into or out of New York (Form IT-203).** For someone who moved into or out of New York State during the year, outside New York City and Yonkers, Taxi prepares the same Form IT-203, as a part-year resident's return, when you lived in New York on December 31, or elsewhere in the United States with a W-2 of yours that shows New York: someone who moved out of New York with no such W-2 (only interest from the months there, say), or who moved abroad, gets no New York return from Taxi, though New York may still require one.");
    expect(overview).toContain("a New York City or Yonkers resident for part of the year (Form IT-360.1)");
    // Tax Law 639: a move out's accruals are of pay received later in the year; a move in's, only of pay for work outside New York.
    expect(overview).toContain("even if it was paid after the move, later in the year (Taxi's Form IT-203 doesn't include such pay or interest received only the next year, which New York's takes in both columns, and Finish says so); if you moved in, pay for work outside New York fixed before the move doesn't, while pay for work in New York counts when you received it.");
    expect(overview).not.toContain("Taxi doesn't yet prepare Form IT-203 for someone who lived in New York for part of the year");
  });
});

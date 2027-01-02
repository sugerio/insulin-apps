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
    expect(screen.getByText(/pay earned or awarded before moving out of New York is\s+New York's even when paid after the move, and what accrued at a move but is received only the next year still goes on the\s+year's return, in its Federal amount column, and for a move out in its New York State amount column too \(Tax Law 639\)/)).toBeTruthy();
    // A nonresident all year is asked for the STAR credit and the premiums too (the tax check SUG-14888's N2).
    expect(screen.getByText(/It asks them on Form IT-203 as on Form IT-201: Taxi used to ask neither of a nonresident all year,\s+which made the New York tax too low/)).toBeTruthy();
    expect(screen.getByText(/A\s+part-year resident outside New York City and Yonkers gets Form IT-203 too, when they lived in New York on December 31, or elsewhere\s+in the United States with a W-2 that shows New York \(someone who moved out with no such W-2, or abroad, gets none from Taxi\)/)).toBeTruthy();
  });

  it("is described on the public overview, with what Taxi refuses", () => {
    const overview = readFileSync(join(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain("**Moving into or out of New York (Form IT-203).** For someone who moved into or out of New York State during the year, outside New York City and Yonkers, Taxi prepares the same Form IT-203, as a part-year resident's return, when you lived in New York on December 31, or elsewhere in the United States with a W-2 of yours that shows New York: someone who moved out of New York with no such W-2 (only interest from the months there, say), or who moved abroad, gets no New York return from Taxi, though New York may still require one.");
    expect(overview).toContain("a New York City or Yonkers resident for part of the year (Form IT-360.1)");
    // Tax Law 639: a move out's accruals are of pay received later in the year; a move in's, only of pay for work outside New York.
    expect(overview).toContain("even if it was paid after the move, later in the year; if you moved in, pay for work outside New York fixed before the move doesn't, while pay for work in New York (normal workdays at home for a job based at a New York office included) counts when you received it.");
    // What accrued at the move but is received only after the year stops the return, a move in and a move out alike (the
    // tax checks SUG-14865 M2 and SUG-14888 N3), as does income New York allocates otherwise after a move out (N4).
    expect(overview).toContain("Income asks whether you have pay or interest that accrued at the move but that you receive only after the year (if you moved out, pay or interest earned or awarded before the move; if you moved in, pay for work outside New York, or interest, fixed before the move), which New York's Form IT-203 counts in its Federal amount column, and for a move out in its New York State amount column too (Tax Law 639): Taxi stops the return for it, and Finish says so.");
    expect(overview).toContain("It asks whether your New York wages include income New York allocates otherwise (Form IT-203-F, such as stock options, as for a nonresident) when you moved out of New York or your New York job paid you for the time you lived elsewhere.");
    // A nonresident who itemizes is asked for the STAR credit and the premiums (N2), and Form IT-249 is named (N5).
    expect(overview).toContain("Itemizing on Form IT-196, a nonresident is asked, as a resident is, for the STAR credit and other New York property tax credits and for the long-term care insurance premiums where they can change the return (lines 6 and 41), and Finish names Form IT-249 with Form IT-203-ATT for the premiums. Taxi used to ask neither of a nonresident, which made the New York tax too low");
    expect(overview).not.toContain("Taxi doesn't yet prepare Form IT-203 for someone who lived in New York for part of the year");
    // Nothing on Finish or the worksheet says to write them: the to-do lists them among what is still to do by hand.
    expect(overview).toContain("Taxi doesn't fill in the dates of your move at item G: write them in yourself.");
    expect(overview).not.toContain("Finish says to write the dates of your move at item G");
  });
});

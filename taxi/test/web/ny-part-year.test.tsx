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
    expect(screen.getByText(/A\s+part-year resident outside New York City and Yonkers gets Form IT-203 too/)).toBeTruthy();
  });

  it("is described on the public overview, with what Taxi refuses", () => {
    const overview = readFileSync(join(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain("**Moving into or out of New York (Form IT-203).** For someone who moved into or out of New York State during the year, outside New York City and Yonkers, Taxi prepares the same Form IT-203, as a part-year resident's return.");
    expect(overview).toContain("a New York City or Yonkers resident for part of the year (Form IT-360.1)");
    expect(overview).not.toContain("Taxi doesn't yet prepare Form IT-203 for someone who lived in New York for part of the year");
  });
});

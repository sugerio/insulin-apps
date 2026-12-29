import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Colorado's Docs (SUG-6862): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics, as its docs file (rules/us/2026/states/co/docs.md) says. A state's own Docs test is in its own
// file, so its build edits no shared test (SUG-11885).

describe("Colorado's Docs", () => {
  it("say what Colorado's 2026 return doesn't prepare, each refusal named, in the app and in the public docs", async () => {
    const said =
      /It doesn't prepare a part-year or nonresident return \(DR 0104PN\), the credit for tax paid to another state, retirement income Colorado subtracts on its own terms \(military retirement pay before 55, railroad retirement, a PERA or DPS pension from 1984 to 1986 contributions, disability pay, or a pension or social security received as a survivor before 55\), other Colorado additions, subtractions or credits, Colorado's alternative minimum tax, or a return Colorado requires to be filed electronically \(more than five dependants, or CollegeInvest contributions for more than one beneficiary\), and says so/;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Colorado's Form DR 0104 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(said);
    expect(section).toMatch(/Until the Department publishes the 2026 DR 0104 \(from January 2027\), Finish names it as not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Colorado's Form DR 0104 (2026).**");
    expect(start).toBeGreaterThan(0);
    expect(markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ")).toMatch(said);
  });
});

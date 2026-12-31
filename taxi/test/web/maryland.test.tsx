import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Maryland's Docs (SUG-12604): what its 2026 return covers and doesn't prepare, with the county and Baltimore City tax and
// the forms named as not out yet, in the app's US tax basics and in the public tax basics, as its docs file
// (rules/us/2026/states/md/docs.md) says. A state's own Docs test is in its own file, so its build edits no shared test
// (SUG-11885).

describe("Maryland's Docs", () => {
  it("say what Maryland's 2026 return covers and doesn't prepare, with the local tax, in the app and in the public docs (SUG-12604)", async () => {
    const said = [
      /Taxi prepares Form 502 with its schedules \(502B, 502SU, 502CR, 502CG, 502R\) and the county or Baltimore City tax at the rate of where you lived on December 31/,
      /It works out the Maryland earned income, poverty level, senior, child and dependent care, and child tax credits/,
      /It doesn't prepare part-year or nonresident returns \(Form 505\), a joint return of spouses who lived in different Maryland counties, business credits, a return with another place's local tax withheld \(box 19 of a W-2\), a pension exclusion when only some of the pensions are, or may be, from an employer's retirement plan, or the additions, subtractions and credits it asks you about and doesn't handle/,
      /It also adds nothing on the voluntary contribution lines/,
      /Until Taxi lays out the Comptroller's 2026 Form 502 and its forms, Finish names them as not out yet, and the worksheet holds their lines/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Maryland's Form 502 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/it asks for your county, never your address, and you write the 4-digit political subdivision code on Form 502 yourself/);
    const article = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Maryland's Form 502 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    // Its income from Canada: among the states that take it from the federal return and give no credit for Canada's tax.
    const canada = /On the 2026 state returns, [^;]*\bMaryland\b[^;]* take the income from the federal return;/;
    expect(article).toMatch(canada);
    expect(markdown.replace(/\s+/g, " ")).toMatch(canada);
  });

  it("name what Taxi stores for Maryland's local tax in the public docs", () => {
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    for (const page of [overview, howItWorks]) expect(page).toContain("Maryland's county or Baltimore City on December 31, for its local tax");
  });
});

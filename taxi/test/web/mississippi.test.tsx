import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";
import { listedOf } from "../support/state-list.ts";

// Mississippi's Docs (SUG-12281): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics and overview, as its docs file (rules/us/2026/states/ms/docs.md) says. A state's own Docs test is in
// its own file, so its build edits no shared test (SUG-11885).

describe("Mississippi's Docs", () => {
  it("say what Mississippi's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs (SUG-12281)", async () => {
    const said = [
      /when their income is more than their exemptions and standard deduction \(\$8,300 single, \$16,600 for a married couple, plus \$1,500 for each dependant, for 2026\), or to get back Mississippi tax withheld/,
      /Wages are those in box 16 of the W-2, plus any dependent care benefits your federal return taxes \(Form 1040, line 1e\)/,
      /social security, retirement income from pensions and IRAs \(not early distributions; a deferred compensation pension on a W-2 once you met the plan's retirement age, years of service or other requirements\), and interest on U\.S\. government, U\.S\. territory and Mississippi bonds aren't taxed, and interest on other states' bonds is/,
      /the federal deductions for tips, overtime, car loan interest, seniors and student loan interest don't lower its tax/,
      /Each spouse's taxable income is taxed at 0% on its first \$10,000 and 4% on the rest, for 2026/,
      /the dependent care credit, 25% of the federal one with federal AGI of \$50,000 or less/,
      /Filing separately with your spouse's return not in Taxi, it asks whether your spouse lived in Mississippi all year and whether you lived apart all year, then whether your spouse is 65 or older or blind, how many dependants they claim and whether they itemize on their Mississippi return/,
      /It doesn't prepare a part-year or nonresident return \(Form 80-205\), the credit for tax paid to another state \(Form 80-160\), Mississippi's other credits, a combined Mississippi return for a couple who files separately federally, or a separate return beside a spouse who didn't live in Mississippi all year or files as head of family, or, with your spouse's return not in Taxi, one where you lived apart all of 2026/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Mississippi's Form 80-105 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toContain(listedOf("MS"));
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Mississippi's Form 80-105.**");
    expect(start).toBeGreaterThan(0);
    const entry = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(entry).toMatch(each);
    expect(entry).toContain(listedOf("MS"));
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/taxes each spouse's income at 0% on the first \$10,000 and 4% above, with the dependent care credit/);
  });
});

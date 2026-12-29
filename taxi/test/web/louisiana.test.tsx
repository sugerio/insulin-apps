import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Louisiana's Docs (SUG-11857): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics and overview, as its docs file (rules/us/2026/states/la/docs.md) says. A state's own Docs test is in
// its own file, so its build edits no shared test (SUG-11885).

describe("Louisiana's Docs", () => {
  it("say what Louisiana's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs (SUG-11857)", async () => {
    const said = [
      /Louisiana starts from federal adjusted gross income, adds interest from other states' bonds, exempts interest on U.S. obligations, social security, federal and Louisiana public pensions and, from 65, up to \$12,324 of other retirement income for each of you \(Schedule E\), takes off its standard deduction \(\$12,838, or \$25,676 for a couple, a head of household or a qualifying surviving spouse\)/,
      /Someone who doesn't have to file a federal return owes no Louisiana income tax, and files to get back the tax withheld and the refundable credits, or to pay consumer use tax \(line 23A\), which is owed all the same/,
      /above that, the child care credit \(30% of the federal credit at federal AGI up to \$35,000, then 10% up to \$60,000, and above that 10% but no more than \$25\) comes off the tax only \(Schedule J\)/,
      /It doesn't prepare a part-year or nonresident return \(IT-540B\), the credit for taxes paid to another state, Louisiana's other additions, exemptions and credits \(START and ABLE accounts, school expenses, the school readiness credit and the like\), the road usage fee of an electric or hybrid vehicle, a separate return of a married couple, which Louisiana's community property rules divide, a return whose federal earned income credit comes with refundable credits given back on Schedule 3-A, or a return whose federal filing requirement Taxi can't tell \(sales on 1099-B summaries whose gains could reach it, a main home sold at a gain you exclude, or a joint return with someone who can be claimed, under the federal threshold\), and says so/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Louisiana's Form IT-540 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Until the Department publishes the 2026 IT-540 \(from January 2027\), Finish names it and its schedules and worksheets as not out yet/);
    // Whether a couple lived apart at the end of the year is asked on Personal info (jointApartAtYearEnd, module about).
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your Louisiana return needs/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Louisiana's Form IT-540 (2026).**");
    expect(start).toBeGreaterThan(0);
    const entry = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(entry).toMatch(each);
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/you owe no Louisiana income tax if you don't have to file a federal return/);
  });
});

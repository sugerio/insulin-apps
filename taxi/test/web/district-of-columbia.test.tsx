import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";
import { listedOf } from "../support/state-list.ts";

// The District of Columbia's Docs (SUG-12327): what its 2026 return covers and doesn't prepare, in the app's US tax basics
// and in the public tax basics, as its docs file (rules/us/2026/states/dc/docs.md) says, with the sentence that its
// entries are listed for the Office's own fill-in forms. A state's own Docs test is in its own file, so its build edits no
// shared test (SUG-11885).

describe("the District of Columbia's Docs", () => {
  it("say what the District of Columbia's 2026 return covers and doesn't prepare, in the app and in the public docs", async () => {
    const said = [
      /For a couple filing jointly federally, Taxi compares the joint D-40 with married filing separately on the same return \(Calculation J\), dividing the deduction so your total tax is the lowest, and files whichever costs less \(the joint return on a tie\)/,
      /a return claiming that credit with income between \$22,021 and \$39,999 isn't worked out until the amount is published/,
      /It doesn't prepare a part-year or nonresident return, DC Schedule U's credits \(including the credit for tax paid to another state\), the homeowner and renter property tax credit \(Schedule H\), the Keep Child Care Affordable Tax Credit \(Schedule ELC\), the health care shared responsibility payment \(Schedule HSR\), other Schedule I additions or subtractions, or the unincorporated business franchise tax return \(Form D-30\)/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "The District of Columbia's Form D-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toContain(listedOf("DC"));
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **The District of Columbia's Form D-40.**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    expect(bullet).toContain(listedOf("DC"));
    // The listed forms' paragraph names the Office's forms beside the Departments of Revenue's, with any other agency
    // named by its own noun (West Virginia's Tax Division).
    expect(markdown.replace(/\s+/g, " ")).toMatch(
      /Departments of Revenue's forms or (?:the [^.(),]+'s(?:, | and ))*the District of Columbia's Office of Tax and Revenue's(?:(?:, | and )the [^.(),]+'s)* \(/,
    );
  });
});

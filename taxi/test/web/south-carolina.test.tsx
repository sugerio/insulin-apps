import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// South Carolina's Docs (SUG-11852): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics, as its docs file (rules/us/2026/states/sc/docs.md) says. A state's own Docs test is in its own
// file, so its build edits no shared test (SUG-11885).

describe("South Carolina's Docs", () => {
  it("say what South Carolina's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs (SUG-11852)", async () => {
    const said = [
      /Taxi prepares Form SC1040 with Schedule ADJ, and Form SC1040TC for the earned income tax credit\. From 2026 South Carolina starts from your federal adjusted gross income and taxes it at 1\.99% up to \$30,000 and 5\.21% \(less \$966\) from there, after its own deduction \(the SCIAD, which shrinks as income rises\) and \$5,040 for each dependant/,
      /It doesn't prepare a part-year or nonresident return \(Schedule NR\), the credit for taxes paid to another state, the tuition tax credit or other South Carolina credits, other South Carolina additions or subtractions, retirement income South Carolina treats apart \(an annuity bought from an insurer, a non-qualified deferred compensation plan, a surviving spouse's, or total and permanent disability retirement\), the care credit of a spouse filing separately while living apart, an HSA that qualifies only under the federal rules of 2026, or a return that owes \$15,000 or more, which South Carolina says to file and pay electronically, and says so; and it doesn't make the 3% election for business income \(Form I-335\)/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "South Carolina's Form SC1040 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Until the Department publishes the 2026 SC1040 and its schedules \(from January 2027\), Finish names them as not out yet/);
    // The subsistence allowance's workdays are asked on Personal info (module about), as Illinois's question is.
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your South Carolina return needs/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **South Carolina's Form SC1040 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
  });
});

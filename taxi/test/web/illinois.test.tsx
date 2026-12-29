import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Illinois's Docs (SUG-7133): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics, as its docs file (rules/us/2026/states/il/docs.md) says. A state's own Docs test is in its own
// file, so its build edits no shared test (SUG-11885).

describe("Illinois's Docs", () => {
  it("say what Illinois's 2026 return covers and what it refuses, with no word of approval, in the app and in the public docs (SUG-7133)", async () => {
    const said = [
      /Taxi prepares Form IL-1040 with Schedules M, IL-E\/EITC, ICR and IL-WIT/,
      /the Illinois earned income credit and child tax credit \(with an ITIN too\), and the property tax, K-12 education expense and volunteer emergency worker credits/,
      /credits claimed with a certificate \(Schedule 1299-C\), use tax over \$600 \(\$1,200 filing jointly\), which is paid on Form ST-44, or K-12 expenses on both spouses' separate returns: the return says so, and isn't printed/,
      /The same goes for K-12 expenses another parent or legal guardian of the same pupils also claims on their own return, for a filer someone can claim as a dependent but doesn't, whose exemption Form IL-1040 and Illinois law treat differently, and for a spouse with no gross income who isn't anyone's dependent, whose exemptions Illinois law may give to a return that isn't joint/,
      /It asks, on Personal info, Income, Deductions and Credits, what your Illinois return needs and what it can't handle/,
      /the separate returns an injured spouse may choose aren't offered/,
      /Finish names Form IL-1040 as not out yet, by the Illinois Department of Revenue, and the worksheet holds its lines/,
      // The exemption a filer someone else can claim gets (the line 10a chart), and who the credit without a child skips.
      /a filer someone else can claim as a dependent gets theirs only with a base income of \$2,925 or less, or \$5,850 for a couple who both can be claimed/,
      /from age 18 without a qualifying child, unless married and filing separately or as head of household\)/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Illinois's Form IL-1040" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Illinois's Department of Revenue lets software print its own public forms unaltered without review (SUG-10745): no caution.
    expect(section).not.toMatch(/approval/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Illinois's Form IL-1040 (2026)");
    expect(start).toBeGreaterThan(0);
    const illinois = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(illinois).toMatch(each);
    expect(illinois).not.toMatch(/approval/);
  });
});

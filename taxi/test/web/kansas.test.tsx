import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Kansas's Docs (SUG-12598): the pages on which Taxi asks what Kansas's 2026 return needs, in the app's US tax basics and
// in the public tax basics, as its docs file (rules/us/2026/states/ks/docs.md) says; and no Kansas tax where Kansas
// doesn't require the return, with what Taxi asks and refuses to tell (SUG-12743). A state's own Docs test is in its own
// file, so its build edits no shared test (SUG-11885).

describe("Kansas's Docs", () => {
  it("say Taxi asks on Personal info too, where the disabled veteran and stillbirth questions are, in the app and in the public docs (SUG-12598)", async () => {
    // ksDisabledVeteran and ksStillbirths are asked on Personal info (module about).
    const asked = /each of you whether you are a disabled veteran, and, once for the return, how many certificates of stillbirth were issued in the year for a child of yours/;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Kansas's Form K-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your Kansas return needs/);
    expect(section).toMatch(asked);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Kansas's Form K-40 (2026)");
    expect(start).toBeGreaterThan(0);
    const part = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    expect(part).toMatch(/Taxi asks, on Personal info, Income, Deductions and Credits, what your Kansas return needs/);
    expect(part).toMatch(asked);
  });

  it("say someone Kansas doesn't require owes no Kansas tax, what Taxi asks to tell, and what it refuses, in the app and in the public docs (SUG-12743)", async () => {
    const said = [
      /Someone Kansas doesn't require to file owes no Kansas tax \(K\.S\.A\. 79-3220\(a\)\(1\)\)/,
      /the law would count each dependant's \$2,320 instead/,
      /Where Kansas doesn't require your return, Taxi prints line 8 as \$0, refunds what was withheld or paid and the earned income tax credit, and says so on the worksheet/,
      /whether you and your spouse lived apart at the end of the year \(filing jointly\)/,
      /if they aren't required, or file as head of household considered unmarried under IRC 7703\(b\), yours takes whichever deducts more/,
      /a return where Taxi can't tell whether Kansas requires it and Kansas tax could be due/,
      /the credit for foreign tax on your Forms 1099 that the federal credit doesn't use/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Kansas's Form K-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Kansas's Form K-40 (2026)");
    const part = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    for (const text of [section, part]) {
      for (const sentence of said) expect(text).toMatch(sentence);
      // Interim R-KS6 is gone.
      expect(text).not.toMatch(/whose own arithmetic shows tax/);
    }
  });
});

import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Alabama's Docs (SUG-12288): what its 2026 return covers and doesn't prepare, that its forms aren't out, its caution and
// the refund by check, in the app's US tax basics and in the public tax basics, overview and how it works, as its docs
// file (rules/us/2026/states/al/docs.md) says. A state's own Docs test is in its own file, so its build edits no shared
// test (SUG-11885).

describe("Alabama's Docs", () => {
  it("say what Alabama's 2026 return covers and doesn't prepare, that its forms aren't out, its caution and the refund by check, in the app and in the public docs (SUG-12288)", async () => {
    const said = [
      /Taxi prepares Form 40 with Schedules W-2, A, B, D, RS and DS\. It works out Alabama's own income, the larger of Alabama's itemized deductions and its standard deduction \(both spouses alike on separate returns, the way the two of you pay less, unless you lived apart all year\), the deduction for your federal income tax, the personal and dependent exemptions and the \$6,000 retirement exclusion at 65, and the tax/,
      /It doesn't prepare a part-year or nonresident return, the credit for tax paid to another state or country, or any Schedule OC credit\. It doesn't prepare a joint return where you or your spouse has no social security number \(Alabama's instructions ask for one\), nor, until the Alabama Department of Revenue publishes its 2026 Form 40, a return with qualified overtime pay \(Alabama's new overtime deduction\), nor a return Alabama files as single but may treat as head of family through an unmarried child or grandchild who lived with you but isn't your dependent, and says so/,
      // The premiums above the federal limit (tax check SUG-12402, M1).
      /It deducts long-term care insurance premiums in full \(Schedule A, line 26\), not with your other medical expenses, those above the federal limit for your age too, and asks for them on Deductions when you itemize medical expenses/,
      /Your city or county occupational tax, withheld from your pay, isn't part of Form 40, but Taxi deducts it on Schedule A when you itemize/,
      /Donations \(Schedule DC\), Alabama Election Campaign Fund contributions and an amount applied to 2027 can be added by hand/,
      /Alabama lets you itemize even if you take the standard deduction on your federal return/,
      /Married and filing separately, you and your spouse must both itemize or both take the standard deduction, unless you lived apart all year; a married person who files as head of household federally files as married filing separately in Alabama/,
      /Until the Department publishes the 2026 Form 40 and its schedules \(expected in January 2027\), (\*\*)?Finish(\*\*)? names them as not out yet/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Alabama's Form 40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Alabama's Form 40 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    // The public overview: what it prepares, and the caution with the refund by check, in the Alabama Department of
    // Revenue's name (SUG-11009 §9.1).
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For 2026, Taxi also prepares Alabama's return \(Form 40, with Schedules W-2, A, B, D, RS and DS where they apply\) for a full-year Alabama resident/);
    for (const page of ["overview", "how-it-works"]) {
      const text = readFileSync(resolve(import.meta.dirname, `../../docs/public/${page}.md`), "utf8").replace(/\s+/g, " ");
      expect(text, page).toMatch(/the Alabama Department of Revenue hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval: it requires its approval of privately designed and printed substitute tax forms/);
      expect(text, page).toMatch(/Taxi's printed Form 40 has no direct deposit details either, so expect any refund as a paper check, if the Department accepts and processes the return/);
    }
  });
});

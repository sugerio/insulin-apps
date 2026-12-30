import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Nebraska's Docs (SUG-12282): what its 2026 return prepares and doesn't, that Taxi prints the Department of Revenue's own
// forms, and its caution, in the app's US tax basics and in the public docs, as its docs file
// (rules/us/2026/states/ne/docs.md) says. A state's own Docs test is in its own file, so its build edits no shared test
// for it (SUG-11885); a state printed on its own forms still edits docs.test.tsx's test of the forms route (taxi/AGENTS.md).

describe("Nebraska's Docs", () => {
  it("say what Nebraska's 2026 return prepares and doesn't, that Taxi prints the Department of Revenue's own forms, and its caution, in the app and in the public docs (SUG-12282)", async () => {
    const said = [
      /Nebraska starts from federal AGI, so the federal deductions for tips, overtime, car loan interest and seniors \(Schedule 1-A\) don't lower its tax/,
      /It takes its own standard deduction \(\$8,850, \$17,700 filing jointly or as a qualifying surviving spouse, \$12,950 as head of household, and \$2,050 or \$1,700 more for each box for 65 or older or blind; for someone who can be claimed as a dependent, the smaller of that and the federal one\)/,
      /Schedule I adds interest from other states' bonds and subtracts interest on U\.S\. bonds, social security, military retirement pay, Civil Service Retirement System annuities and up to \$10,000 of NEST contributions \(\$5,000 filing separately\)/,
      /For 2026 the tax is 2\.46% to 4\.55%, with 29\.6% of the federal tax on early distributions, less a \$176 personal exemption credit for each person and dependent/,
      /when Nebraska's adjustments are under \$5,000, the tax after these credits is no more than the federal tax before credits/,
      /the parts of your tax-exempt interest from bonds of Nebraska and of a U\.S\. territory/,
      /the Child Care Tax Credit reserved for you \(only with a dependent five or under and a federal AGI of \$150,000 or less\)/,
      /It doesn't prepare a part-year or nonresident return \(Schedule III\), the credit for tax paid to another state \(Schedule II\), Nebraska's other additions and subtractions \(such as the special capital gains deduction, Form 4797N\), or its other credits \(such as Form 3800N's, the School Readiness and Family Caregiver credits, or the stillborn child credit\), and says so/,
      /It leaves out use tax \(Form 3\), the underpayment penalty \(Form 2210N\), which the Department bills/,
      /You write in your Social Security number, address, the 7-digit high school district code, line 48's Form 7203 certificate number and Form PTC's parcels/,
      /(printed|prints them) on the Nebraska Department of Revenue's own forms/,
      /The Nebraska Department of Revenue hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Nebraska's Form 1040N (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Its forms are out: nothing says they aren't.
    expect(section).not.toMatch(/not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Nebraska's Form 1040N (2026)");
    expect(start).toBeGreaterThan(0);
    const nebraska = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(nebraska).toMatch(each);
    expect(nebraska).not.toMatch(/not out yet/);
    // The public overview says what it prepares and doesn't, and its caution.
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For a full-year Nebraska resident, Taxi prepares Form 1040N, with Schedule I, Form 2441N and Form PTC when you need them, and prints them on the Nebraska Department of Revenue's own 2026 forms/);
    expect(overview).toMatch(/It doesn't prepare a part-year or nonresident return \(Schedule III\), the credit for tax paid to another state \(Schedule II\), the special capital gains deduction \(Form 4797N\), or the other credits that need a certificate from the Department of Revenue, such as Form 3800N's/);
    // The territories' bond interest, left off Schedule I with a statement (Taxi Lead's option A, tax check SUG-12818).
    expect(overview).toMatch(/Nebraska adds interest from other states' bonds, not from bonds of Puerto Rico, Guam, the U\.S\. Virgin Islands, the Northern Mariana Islands or American Samoa, which federal law also exempts from state tax: Taxi leaves it off Schedule I and gives the statement that says why/);
    expect(overview).not.toMatch(/isn't taxed by Nebraska, as federal law bars any state from taxing it/);
    expect(overview).toMatch(/the Nebraska Department of Revenue hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval: its Guidelines for Substitute Nebraska Tax Forms \(7-203\)/);
    // How it works says how Nebraska's forms print.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/A 2026 Nebraska return prints on the Nebraska Department of Revenue's own 2026 forms: all three pages of Form 1040N, and Schedule I, Form 2441N, Form PTC and the Form 1040N-V payment voucher when the return has them, in whole dollars beside the "00" the forms print, a negative amount with a minus sign, line 5 and line 59 written even when they are 0, and both questions at the top of page 1 answered/);
  });
});

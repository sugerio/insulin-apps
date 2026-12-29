import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Wisconsin's Docs (SUG-6889): what its 2026 return prepares and doesn't, that Taxi prints the Department of Revenue's own
// forms, and its caution, in the app's US tax basics and in the public docs, as its docs file
// (rules/us/2026/states/wi/docs.md) says. A state's own Docs test is in its own file, so its build edits no shared test
// for it (SUG-11885); a state printed on its own forms still edits docs.test.tsx's test of the forms route (taxi/AGENTS.md).

describe("Wisconsin's Docs", () => {
  it("say what Wisconsin's 2026 return prepares and doesn't, that Taxi prints the Department of Revenue's own forms, and its caution, in the app and in the public docs (SUG-6889)", async () => {
    const said = [
      /Form 1 with Schedules I, AD, SB, WD and WI-2441 where they apply\. It works out the standard deduction, exemptions and tax from the Department of Revenue's tables/,
      /the age-67 retirement income subtraction \(only when it beats the credits it gives up: the app works the return both ways\), and the school property tax, itemized deduction, married couple, child and dependent care, earned income, stillborn child, blind worker transportation services and veterans and surviving spouses property tax credits/,
      /It doesn't prepare Form 1NPR \(part-year residents and nonresidents\), the credit for tax paid to another state, Schedule CR's business credits, farmland preservation or the repayment credit, other Wisconsin additions or subtractions, medical care or long-term care insurance subtracted on Schedule SB with medical expenses on federal Schedule A, gifts to charity over half your income, or a Wisconsin earned income credit that needs the federal credit worked out again with Wisconsin's adjustments \(Schedule I, Part III\), and says so/,
      /Nor does it prepare the homestead credit, which you work out on your own Schedule H or H-EZ and enter\. It can't be claimed with the retirement income subtraction, so the app compares the two/,
      /Schedule H's line 19 says to carry the credit to Form 1 line 33, but on the 2026 Form 1 it is line 34/,
      /A homestead credit claim you \(or your spouse\) filed, or will file, by itself \(WisTax files Schedule H apart from Form 1\) has its own question: the return then claims neither the retirement income subtraction nor the credit again/,
      /Your Schedule PS \(private school tuition\) and Schedule CS \(Edvest and Tomorrow's Scholar\) are yours to fill in and attach too/,
      /Donations \(Schedule 3\) and an amount applied to 2027 aren't asked: add them on paper/,
      /The standard deduction shrinks as income rises \(from \$13,960 single, \$18,030 head of household and \$25,840 filing jointly, to none from \$136,500, or \$159,690 filing jointly\)/,
      /Married couples who file separately aren't prepared, because Wisconsin's marital property law may divide their income between them/,
      /Taxi prints the Wisconsin Department of Revenue's own 2026 forms: all five pages of Form 1, and each schedule your return has, in whole dollars/,
      /the Wisconsin Department of Revenue hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval/,
      // What Wisconsin doesn't tax or credit.
      /but not from bonds of Puerto Rico, Guam, the U\.S\. Virgin Islands, the Northern Mariana Islands or American Samoa, which federal law bars any state from taxing/,
      /it gives none for tax paid to Canada/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Wisconsin's Form 1 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Its forms are out: nothing says they aren't.
    expect(section).not.toMatch(/not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Wisconsin's Form 1 (2026).**");
    expect(start).toBeGreaterThan(0);
    const wisconsin = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(wisconsin).toMatch(each);
    expect(wisconsin).not.toMatch(/not out yet/);
    // The public overview says what it prepares and doesn't, in the same words.
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For 2026, Taxi prepares Wisconsin's return \(Form 1, with Schedules I, AD, SB, WD and WI-2441 where they apply\) for a full-year Wisconsin resident, with the federal return, and prints it on the Wisconsin Department of Revenue's own 2026 forms/);
    expect(overview).toMatch(/or the homestead credit, which you work out on your own Schedule H and enter \(it can't be claimed with the retirement income subtraction, so the app compares the two\)\. Your Schedule PS and Schedule CS are yours to fill in and attach too\. Married couples who file separately aren't prepared, because Wisconsin's marital property law may divide their income between them/);
    // How it works says how Wisconsin's forms print.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/A 2026 Wisconsin return prints on the Wisconsin Department of Revenue's own 2026 forms: all five pages of Form 1, as Wisconsin asks, and Schedules I, AD, SB, WD and WI-2441 when the return has them, each amount in whole dollars/);
  });
});

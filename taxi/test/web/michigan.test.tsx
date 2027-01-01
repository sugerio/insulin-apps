import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Michigan's Docs (SUG-9750): what its 2026 return prepares and doesn't, each refusal named, that Taxi prints the
// Michigan Department of Treasury's own forms, and its caution, in the app's US tax basics and in the public docs, as its
// docs file (rules/us/2026/states/mi/docs.md) says. A state's own Docs test is in its own file (SUG-11885); a state
// printed on its own forms still edits docs.test.tsx's test of the forms route (taxi/AGENTS.md).

describe("Michigan's Docs", () => {
  it("say what Michigan's 2026 return prepares and doesn't, that Taxi prints Treasury's own forms, and its caution, in the app and in the public docs (SUG-9750)", async () => {
    const said = [
      /Michigan starts from federal AGI and taxes it at a flat 4\.25% after its additions \(other states' bond interest, and the deductible part of self-employment tax\)/,
      /less an exemption allowance of \$5,900 for you, your spouse filing jointly and each dependent/,
      /\(\$1,500 instead for someone another taxpayer can claim\)/,
      /everyone may subtract qualifying retirement benefits up to \$67,610 \(\$135,220 filing jointly\), and someone born before 1946 subtracts public benefits in full/,
      /Someone born from 1946 who reached 67 may take the Michigan standard deduction \(Tier 2 or Tier 3\) instead when it's more/,
      /Michigan gives 30% of the federal earned income credit, refundable/,
      /A joint federal return gets a joint MI-1040; separate federal returns get separate MI-1040s/,
      /the part of a taxable code G Form 1099-R that Michigan counts/,
      /the property tax credit from your own claim, and the cities you lived or worked in/,
      /It doesn't prepare a part-year or nonresident return \(Schedule NR\), the credit for tax paid to another state or a Canadian province, Michigan's other additions, subtractions and credits \(such as a gain or loss on U\.S\. government obligations that Form MI-1040D adjusts, and the historic preservation and organ donation credits\), retirement benefits Michigan treats apart from its general limit \(such as a police or fire retirement\), retirement benefits from a spouse who died before 2026 \(Form 4884, Part 2\), the homestead property tax and home heating credit claims \(Forms MI-1040CR, MI-1040CR-2 and MI-1040CR-7, which you can file on their own\), or a city income tax return \(Detroit's, Flint's or another Michigan city's\), and says so/,
      /You write in your Social Security number, address and school district code, your years of birth and ages on Schedule 1 and Form 4884, Schedule W's employer identification numbers, tips and overtime column and rows for Forms 1099, and Form 4884's line 8 rows/,
      /(printed|prints them) on the Michigan Department of Treasury's own forms/,
      /The Michigan Department of Treasury hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Michigan's Form MI-1040 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Its forms are out: nothing says they aren't.
    expect(section).not.toMatch(/not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Michigan's Form MI-1040 (2026)");
    expect(start).toBeGreaterThan(0);
    const end = markdown.indexOf("\n## ", start + 1);
    const michigan = markdown.slice(start, end < 0 ? undefined : end).replace(/\s+/g, " ");
    for (const each of said) expect(michigan).toMatch(each);
    expect(michigan).not.toMatch(/not out yet/);
    // The public overview says what it prepares and doesn't, and its caution.
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For a full-year Michigan resident, Taxi prepares Form MI-1040, with Schedule 1, Schedule W and Form 4884 when you need them, and prints them on the Michigan Department of Treasury's own 2026 forms/);
    expect(overview).toMatch(/Michigan adds interest on other states' bonds \(not on Michigan's or the U\.S\. territories'\)/);
    expect(overview).toMatch(/If you mail your own property tax credit claim with the MI-1040, enter its credit and Taxi puts it on line 26/);
    expect(overview).toMatch(/the Michigan Department of Treasury hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval: Treasury reviews and approves substitute and computer-prepared forms \(RAB 1994-2\)/);
    // How it works says how Michigan's forms print.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/A 2026 Michigan return prints on the Michigan Department of Treasury's own 2026 forms: all three pages of Form MI-1040, and Schedule 1, Schedule W \(both pages\) and Form 4884 when the return has them, in whole dollars beside the "00" the forms print, with no commas, a negative amount with a minus sign, and names in capital letters/);
    // Living in the United States with income from Canada: Michigan refuses only the provincial tax the federal credit
    // leaves unused (R-MI5).
    const basics = markdown.replace(/\s+/g, " ");
    expect(basics).toMatch(/a province's tax on wages \(Michigan, Minnesota and New York only what the federal credit doesn't use\)/);
  });
});

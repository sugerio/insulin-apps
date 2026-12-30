import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Iowa's Docs (SUG-12280, figures SUG-11015): what its 2026 return covers and doesn't prepare, printed on the
// Department's own IA 1040 with no caution, and what Taxi stores of where a person lived, in the app and in the public
// docs, as its docs file (rules/us/2026/states/ia/docs.md) says. A state's own Docs test is in its own file, so its build
// edits no shared test for it (SUG-11885); a state printed on its own forms still edits docs.test.tsx's test of the
// forms route (taxi/AGENTS.md).

describe("Iowa's Docs", () => {
  // Iowa's return prints on the Department's own fill-in IA 1040, which Iowa lets be used without its approval (Iowa
  // Administrative Code 701—8.3(2)(a), SUG-11015 §9.1): its Docs give no caution, and say what the return covers, what
  // it doesn't prepare, and that Personal info asks the county and school district (SUG-11015 §11).
  it("say what Iowa's 2026 return covers and doesn't prepare, printed on the Department's own IA 1040 with no caution, in the app and in the public docs (SUG-11015)", async () => {
    const said = [
      /on the Iowa Department of Revenue's own 2026 fill-in IA 1040: Iowa lets an exact copy of a Department form be used without its approval \(Iowa Administrative Code 701—8\.3\(2\)\(a\)\)/,
      /starts from your federal taxable income, adds and subtracts what Iowa treats differently \(it doesn't tax social security, or retirement income once you're 55, and it subtracts College Savings Iowa contributions and, at 65, health insurance premiums\), works out the 3\.8% tax or Iowa's low-income exemption, alternate tax or tax reduction, the exemption and K-12 tuition credits, your school district's surtax and your county's EMS surtax, and Iowa's refundable earned income and child care credits/,
      /asks the Iowa county and school district you lived in on December 31 \(not where your children go to school\): it sets the school district surtax and the EMS surtax, and Taxi prints the county and school district numbers on the IA 1040/,
      /doesn't prepare a part-year or nonresident return \(IA 126\), the out-of-state tax credit \(IA 130\), the capital gain deduction \(IA 100\), or the credits on the IA 148 schedule/,
      /the retirement income Iowa excludes on other grounds \(a disabled person's or a survivor's before 55, military retirement pay or railroad retirement\), health insurance premiums partly in your federal medical deduction, a separate return or a married head of household's whose low-income exemption or alternate tax needs a spouse's income or age that Taxi doesn't have, a separate return whose tax a spouse's net income below zero could lower when Taxi doesn't have the spouse's return, the alternate tax of spouses filing separately when one has a net income below zero and theirs together is over \$13,500 \(\$32,000 at 65\), a separate return's alternate tax when the spouse files as head of household, or spouses filing jointly with tax left after credits who lived in different Iowa counties or school districts on December 31: the return says so, and isn't printed/,
      // A fund's exempt-interest dividends from other states' and cities' bonds, Schedule 1 line 2 (SUG-11015 revision 3).
      /It adds tax-exempt interest from other states' and most Iowa cities' bonds \(a fund's exempt-interest dividends from them too\), and subtracts interest on U\.S\. obligations/,
      /in Appanoose, Cass, Pocahontas, Sac, Shelby and Winnebago counties a 1% emergency medical services \(EMS\) surtax/,
      /Iowa's 2026 return is due April 30, 2027\. There is no extension to ask for: with 90% of the tax paid by April 30, the return is on time until November 1, 2027/,
      /mail it to Iowa Income Tax Document Processing, PO Box 9187, Des Moines IA 50306-9187, with the IA 1040V and a check payable to "Iowa Department of Revenue" for what you owe/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Iowa's Form IA 1040 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).not.toContain("hasn't confirmed whether a return printed this way");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Iowa's Form IA 1040 (2026)");
    expect(start).toBeGreaterThan(0);
    const iowa = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(iowa).toMatch(each);
    expect(iowa).not.toContain("hasn't confirmed whether a return printed this way");

    // Getting started says how the return prints, and names no Iowa agency among those that haven't confirmed.
    cleanup();
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("and Iowa's on the Iowa Department of Revenue's own 2026 forms (with the numbers of your county and school district)");
    expect(text).not.toMatch(/Iowa Department of Revenue[^.]* haven't confirmed/);

    // The public overview and how it works describe the return and how it prints, with no caution for it.
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(page("overview")).toContain("For a full-year Iowa resident, Taxi prepares Form IA 1040 with its Schedule 1, and prints it on the Iowa Department of Revenue's own 2026 fill-in IA 1040.");
    expect(page("overview")).toContain("It doesn't prepare a part-year or nonresident return (IA 126), the out-of-state tax credit (IA 130), the capital gain deduction (IA 100), or the credits on the IA 148 schedule. See [Tax basics](/docs/taxi/tax-basics#iowas-form-ia-1040-2026).");
    expect(page("how-it-works")).toContain("A 2026 Iowa return prints on the Iowa Department of Revenue's own 2026 fill-in Form IA 1040, all six pages (its Schedule 1 on page 5)");
    expect(page("how-it-works")).toContain("so Finish and the worksheet say nothing of approval for an Iowa return.");
    for (const name of ["overview", "how-it-works", "tax-basics"]) expect(page(name), name).not.toMatch(/Iowa Department of Revenue[^.]* (hasn't|haven't) confirmed/);
  });

  // Iowa's school district (iaSchoolDistrict) is a code of the place a person lived (Chengjun Yuan's condition on
  // SUG-12019): what Taxi stores says so beside "never a home address", in the app and in the public docs.
  it("say, where they list what Taxi stores, that it asks a state's code of the place you lived, never an address: Iowa's county and school district (SUG-12019)", async () => {
    const said = /Where a state's tax depends on the place you lived, Taxi asks only for that place's code as the state's form asks it, never an address: [^.]*Iowa's county and school district on December 31, for its school district and EMS surtaxes\./;
    await renderApp("/docs/getting-started");
    const section = ((await screen.findByRole("heading", { level: 2, name: "What the app stores" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(new RegExp(`a social insurance number \\(SIN\\), a home address or bank details\\. You write those on the paper return when you sign it\\. ${said.source}`));
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(page("how-it-works")).toMatch(new RegExp(`Taxi never asks for a SIN, a home address or bank details, and none of its fields holds them\\. ${said.source}`));
    expect(page("overview")).toMatch(new RegExp(`You write those on the paper return when you sign it\\. ${said.source}`));
  });
});

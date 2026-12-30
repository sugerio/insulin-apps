import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { listedOf } from "../support/state-list.ts";
import { renderApp } from "./support.tsx";

// West Virginia's Docs (SUG-12290): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics, as its docs file (rules/us/2026/states/wv/docs.md) says. The lists of the states it is in, and the
// listed sentence once on each page, are test/web/docs.test.tsx's, from its fixture (test/support/states/wv.ts). A
// state's own Docs test is in its own file, so its build edits no shared test (SUG-11885).

const count = (text: string, part: string) => text.split(part).length - 1;

describe("West Virginia's Docs", () => {
  it("say what West Virginia's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs", async () => {
    const said = [
      /West Virginia starts from federal adjusted gross income, so the federal deductions for tips, overtime, car loan interest and seniors \(Schedule 1-A\) don't lower its tax, and it has no standard deduction and no itemized deductions/,
      /Schedule M subtracts social security benefits \(all of them, for 2026\), interest on U\.S\. bonds, military retirement, up to \$2,000 a person of a West Virginia teachers' or public employees' or federal pension, and up to \$8,000 of the income of each person 65 or older \(less those subtractions\), and adds other states' bond interest \(not West Virginia's or U\.S\. territories'\)/,
      /The tax is 2\.11% to 4\.58% for 2026 \(cut 5% by SB 392\), from the Tax Table under \$100,000 and Rate Schedule I from \$100,000; a married person filing separately always uses Rate Schedule II/,
      /a married person who files as head of household federally files as head of household; a couple filing jointly federally may also file separate West Virginia returns/,
      /It doesn't prepare a part-year or nonresident return \(Schedule A\), the credit for tax paid to another state \(Schedule E\), the property tax credits \(the Senior Citizen Tax Credit, the Homestead Excess Property Tax Credit and the others\), West Virginia's other credits, subtractions and additions, or the penalty for underpaid estimated tax \(Form IT-210\), and says so/,
      // R-WV5 and R-WV6, until Taxi asks the status answers (SUG-12240).
      /Until Taxi asks whether someone under 65 was certified permanently and totally disabled, it doesn't prepare a return where someone under 65 has social security benefits or a disability pension; and until it asks the year a spouse died, it doesn't prepare the return of a surviving spouse whose deduction for the year after the death could be more than \$0/,
      /the tax under \$100,000 is the 2025 table's rule at 2026's rates until the Division publishes its table/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "West Virginia's Form IT-140 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(count(section, listedOf("WV"))).toBe(1);
    expect(section).not.toMatch(/West Virginia Tax Division hasn't confirmed/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **West Virginia's Form IT-140.**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
  });

  // The Division isn't a Department of Revenue: tax basics names its forms by its own noun, after the Departments' whose
  // forms Taxi lists (Taxi Lead, SUG-12290; docs/templates/tax-basics.md, tax-basics.listedAgency), and its return among
  // the listed ones (tax-basics.listedForm). Which Departments those are, and which other agencies its noun is listed with
  // (the District of Columbia's Office of Tax and Revenue, SUG-12327), is each listed state's to say, not this test's.
  it("name the Tax Division's forms by its own noun among the forms Taxi doesn't fill in, in the public tax basics", () => {
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(markdown).toMatch(
      /2026 Taxi prepares [^.()]*West Virginia's Form IT-140 too, without filling in the [^.()]+ Departments of Revenue's forms or (?:the [^.(),]+'s(?:, | and ))*the West Virginia Tax Division's(?:(?:, | and )the [^.(),]+'s)* \([^)]*West Virginia's Form IT-140, below\)/,
    );
  });
});

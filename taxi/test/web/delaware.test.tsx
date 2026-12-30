import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { listedOf } from "../support/state-list.ts";
import { renderApp } from "./support.tsx";

// Delaware's Docs (SUG-12300): what its 2026 return covers, what Taxi's own rules divide between spouses and what it
// doesn't prepare, in the app's US tax basics and in the public docs, as its docs file (rules/us/2026/states/de/docs.md)
// says; and the Division's own noun where tax basics names the agencies whose forms Taxi lists (tax-basics.listedAgency).
// The lists of the states it is in, and the listed sentence once on each page, are test/web/docs.test.tsx's, from its
// fixture (test/support/states/de.ts).

const count = (text: string, part: string) => text.split(part).length - 1;
const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");

describe("Delaware's Docs", () => {
  it("say what Delaware's 2026 return covers, what Taxi's own rules divide between spouses and what it doesn't prepare, in the app and in the public docs", async () => {
    const said = [
      /A full-year Delaware resident files Form PIT-RES with the Delaware Division of Revenue by April 30 of the next year \(Form PIT-EXT gives until October 15 to file, but not to pay\)/,
      /more than \$9,378 for a single person \(the Division's instructions give a table by age and blindness instead, from \$9,400 under 60\) or, for a married couple, more than \$15,449 together/,
      /a pension exclusion \(under 60, up to \$2,000 of pensions, or up to \$12,500 of a U\.S\. military pension; from 60, up to \$12,500 of pensions and other retirement income: interest, dividends, capital gains and IRA distributions\), all of your taxable social security/,
      /DE529 education savings plan \(up to \$1,000, \$2,000 filing jointly, when federal AGI is under \$100,000, \$200,000 jointly\) and to a Delaware ABLE account \(up to \$5,000, \$10,000 jointly\)/,
      /its standard deduction, \$3,250 \(\$6,500 filing jointly\) with \$2,500 more for each box checked for 65 or older or blind, or its own itemized deductions \(Schedule PIT-RSA: federal Schedule A's, without Delaware income tax\), which you may take whatever your federal return does/,
      /The tax is nothing on the first \$2,000 of taxable income, then rises from 2\.2% to 6\.6% on the amount over \$60,000; under \$60,000 it comes from the Division's 2026 tax table/,
      /\$110 for each personal exemption \(you, your spouse and each dependent\) and \$110 more for each of you 60 or older; the child care credit, half the federal one; \$1,000 for an active volunteer firefighter/,
      /the earned income tax credit, 4\.5% of the federal one and refundable, or 20% of it and not refundable, whichever leaves you better off/,
      /The City of Wilmington taxes the wages and earnings of people who live or work there \(its earned income tax, the City Wage Tax\)/,
      // What Taxi works out, Chengjun Yuan's status answers among it (card 89fa6a0a).
      /the \$2,000 exclusion at 60 or older or totally and permanently disabled\), the larger of the standard deduction and Delaware itemized deductions, the tax, the \$110 personal credits, the child care credit, the volunteer firefighter credit and the earned income tax credit/,
      // The better of the two returns of a joint federal couple, and Taxi's own rules where Delaware's leave a split to them.
      /A couple filing a joint federal return gets whichever of a joint Delaware return and a combined separate one, both columns on the standard deduction, leaves them better off, and the joint return when the two are the same/,
      /Taxi divides it by its own rules, not Delaware's, and says so/,
      // R-DE5, and what it never does.
      /A 2026 law asks 3 years of Delaware domicile for the pension exclusion at 60 or older: Taxi asks it of someone 60 or older with a pension or other income the exclusion counts at that age \(interest, dividends, capital gains or IRA distributions\), and doesn't prepare the Delaware return yet when they haven't lived in Delaware that long, until the Division says how it counts the 3 years on 2026 returns/,
      /It doesn't prepare a part-year or nonresident return \(Form PIT-NON\), the credit for tax paid to another state, the credits of Form PIT-CRS/,
      /Nor does it prepare the City of Wilmington's earned income tax, a separate return to the City/,
      /type them into the Division's own fill-in forms from revenue\.delaware\.gov/,
      /Its 2026 forms aren't out yet: (\*\*)?Finish(\*\*)? names Form PIT-RES and Schedules PIT-RSA and PIT-RSS, the fill-in versions you type into, as not out yet, by the Delaware Division of Revenue/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Delaware's Form PIT-RES (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(count(section, listedOf("DE"))).toBe(1);
    // Nothing says Taxi refuses what it now works out (SUG-12300's interims, gone with Chengjun Yuan's answers).
    const refusedBefore = /doesn't ask (it|about it|about disability) yet|with the volunteer firefighter credit, which it refuses|Delaware Department of Revenue/;
    expect(section).not.toMatch(refusedBefore);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Delaware's Form PIT-RES (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    expect(bullet).not.toMatch(refusedBefore);
    // The public overview and how it works say the same of it.
    const overview = page("overview");
    expect(overview).toMatch(/For 2026, Taxi prepares Delaware's return \(Form PIT-RES, with Schedule PIT-RSA when you itemize and Schedule PIT-RSS\) for a full-year Delaware resident/);
    expect(overview).toMatch(/Taxi works out the \$110 personal credits, the child care credit \(half the federal one\), the volunteer firefighter credit and the earned income tax credit \(4\.5% refundable or 20%\), but not a part-year or nonresident return, the credit for tax paid to another state, the credits of Form PIT-CRS, or the City of Wilmington's earned income tax/);
    expect(overview).toMatch(/A 2026 law asks 3 years of Delaware domicile for the pension exclusion at 60 or older: Taxi asks it/);
    expect(overview).not.toMatch(refusedBefore);
    expect(page("how-it-works")).toMatch(/A 2026 Delaware return is never printed on the Delaware Division of Revenue's forms/);
  });

  it("name the Division's forms by its own noun among the forms Taxi doesn't fill in, in the public tax basics", () => {
    expect(page("tax-basics")).toMatch(
      /2026 Taxi prepares [^.()]*Delaware's Form PIT-RES[^.()]* too, without filling in the [^.()]+ Departments of Revenue's forms or [^.()]*the Delaware Division of Revenue's[^.()]* \([^)]*Delaware's Form PIT-RES[^)]*, below\)/,
    );
    expect(page("tax-basics")).not.toMatch(/Delaware Department of Revenue/);
  });
});

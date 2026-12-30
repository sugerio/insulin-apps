import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// New Mexico's Docs (SUG-12328): what its 2026 return covers and doesn't prepare, who the rebate leaves out and the tax an
// estimate, in the app's US tax basics and in the public tax basics, as its docs file (rules/us/2026/states/nm/docs.md)
// says. A state's own Docs test is in its own file, so its build edits no shared test (SUG-11885).

describe("New Mexico's Docs", () => {
  it("say what New Mexico's 2026 return covers and doesn't prepare, who the rebate leaves out and the tax an estimate, in the app and in the public docs (SUG-12328)", async () => {
    const said = [
      /Taxi prepares Form PIT-1 with Schedules PIT-ADJ and PIT-RC\. New Mexico starts from your federal adjusted gross income and your federal standard or itemized deduction\. It then subtracts \$4,000 for each dependant after the first \(heads of household and couples\), its low- and middle-income exemption, and the exemptions for being 65 or older or blind \(subject to income limits\), your taxable social security \(if your AGI is at most \$100,000, or \$150,000 for a couple, a head of household or a surviving spouse\), up to \$30,000 of military retirement pay and up to \$2,500 of capital gains, and taxes the rest at 1\.5% to 5\.9%/,
      /Taxi works out the working families tax credit \(25% of your federal earned income credit, even if your ITIN, or an age of 18 to 24, kept you from the federal credit\), the child income tax credit, the low income comprehensive tax rebate \(leaving out a spouse who was away from New Mexico or an inmate of a public institution for more than six months, and dependants who weren't residents\) and the medical care credit for persons 65 or older/,
      // R-NM6 and R-NM7 (card 8d9a6676), R-NM8: a Canadian province's tax on wages for work done in Canada, and R-NM9:
      // a rebate the losses netted in a Form 1099-B summary could change (tax check SUG-12973).
      /doesn't prepare a part-year or nonresident return, a separate return or a married head of household's \(New Mexico is a community property state\), the property tax rebates, the child day care credit, the business-related credits or the credit for tax paid to another state or a Canadian province, or a joint return where only the spouse preparing it was away or an inmate for that long and the other spouse may still qualify for the rebate, or where only the spouse preparing it can be claimed as a dependant and the other spouse may still qualify for the rebate, a credit or the teachers' deduction, or a rebate the losing sales in a Form 1099-B's summary could change, and says so/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "New Mexico's Form PIT-1 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Until the Department publishes the 2026 PIT-1, its schedules and its tax rate table \(expected from January 2027\), Finish names them as not out yet/);
    expect(section).toMatch(/the tax is Taxi's estimate from the published rates/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **New Mexico's Form PIT-1 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    expect(bullet).toMatch(/Until the Department publishes the 2026 PIT-1, its schedules and its tax rate table, Finish names them as not out yet, and the tax is Taxi's estimate from the published rates/);
  });
});

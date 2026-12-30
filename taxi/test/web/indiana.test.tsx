import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cautionOf } from "../support/state-caution.ts";
import { renderApp } from "./support.tsx";

// Indiana's Docs (SUG-11856, figures SUG-9746): what its 2026 return covers and doesn't prepare, how it prints and where
// it is mailed, with the Department's caution, and that Taxi stores its county's code, never an address, in the app and in
// the public docs, as its docs file (rules/us/2026/states/in/docs.md) says. A state's own Docs test is in its own file,
// so its build edits no shared test (SUG-11885).

const count = (text: string, part: string) => text.split(part).length - 1;

describe("Indiana's Docs", () => {
  // Indiana's 2026 return (rules/us/2026/states/in/, SUG-9746 §11): what Taxi prepares and doesn't, how it prints on the
  // Indiana Department of Revenue's own forms and where it is mailed, with the Department's caution (its fixture,
  // test/support/states/in.ts), in the app and in the public docs.
  it("say what Indiana's 2026 return covers and doesn't, how it prints and where it is mailed, and the Indiana Department of Revenue's caution, in the app and in the public docs (SUG-9746)", async () => {
    const said = [
      /Form IT-40 with the federal return, with Schedules 1 to 7, Schedule CT-40 and the other schedules that apply/,
      /a county tax is added at the rate of the county you lived in on January 1, even if you moved later in the year/,
      /It has no standard deduction and no itemized deductions: whether you itemize on your federal return doesn't change your Indiana return/,
      /the 2\.95% state tax and the county tax at the rate of the county you lived in on January 1, the exemptions, the renter's and property tax deductions, the 2026 tips, overtime and car loan interest deductions, the military and civil service annuity deductions, Indiana's earned income credit, the unified tax credit for the elderly, the Lake County residential income tax credit, and the 529, ABLE, college and educator credits/,
      /works out the Lake County credit and the property tax deduction both ways and claims whichever leaves you better off \(a tie keeps the deduction\)/,
      /It claims the credit for the elderly on the IT-40: claim it there or on Form SC-40, not both, so don't also file Form SC-40 for it/,
      /It doesn't prepare Form IT-40PNR \(part-year residents and nonresidents\), the credit for tax paid to another state or country, a joint return of spouses who lived in two Indiana counties on January 1, or a return that isn't joint when your spouse had no income \(Indiana's \$1,000 exemption for that spouse has no line on Form IT-40\), and says so/,
      // R-IN1 to R-IN5 (rules/us/2026/states/in/scope.yaml), each named.
      /Nor does it prepare a return with Indiana's other add-backs, deductions or credits \(on Schedules 1, 2, 5 and 6, or Schedule IN-OCC\), a 529 or ABLE credit taken back \(Schedule IN-CR\), or a city or county income tax paid outside Indiana, whose credit it doesn't work out: the return says so, and isn't printed/,
      /Donations \(Schedule IN-DONATE\) and an amount applied to 2027's estimated tax can be added on paper, and the Department works out and bills any underpayment penalty \(Schedule IT-2210\)/,
      /Taxi prints the Department's own 2026 forms as it asks: in whole dollars, with a minus sign for a negative amount and no commas/,
      /Mail the return by April 15, 2027 to the Indiana Department of Revenue: with a payment, to P\.O\. Box 7224, Indianapolis, IN 46207-7224; otherwise to P\.O\. Box 40, Indianapolis, IN 46206-0040/,
    ];
    // The caution, as Finish and the worksheet say it, within a sentence of the Docs.
    const caution = cautionOf("IN").slice("The ".length, -".".length);
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Indiana's Form IT-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(count(section, caution)).toBe(1);
    // The local taxes Taxi works out, as the public overview says them: Indiana's county tax beside New York City's and Yonkers's.
    expect((screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ")).toContain(
      "Taxi works out only New York City's and Yonkers's taxes and Indiana's county tax (Schedule CT-40), at the rate of the county you lived in on January 1, not box 20's.",
    );
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Indiana's Form IT-40 (2026).**");
    expect(start).toBeGreaterThan(0);
    const indiana = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(indiana).toMatch(each);
    expect(count(indiana, caution)).toBe(1);
    cleanup();

    // Getting started says how Indiana's forms print; docs.test.tsx checks it names the Department among the agencies of
    // the caution.
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1, name: "Getting started" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("Indiana's on the Indiana Department of Revenue's own 2026 forms (in whole dollars, with a minus sign for a negative amount and no commas, as Indiana asks)");

    // The public overview and how it works describe the return and how it prints, and say the caution once, in their lists.
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(page("overview")).toMatch(/For 2026, Taxi prepares Indiana's return \(Form IT-40, with Schedules 1 to 7, Schedule CT-40 and the other schedules that apply\) for a full-year Indiana resident, with the federal return, and prints it on the Indiana Department of Revenue's own 2026 forms/);
    expect(page("overview")).toMatch(/It doesn't prepare Form IT-40PNR \(part-year residents and nonresidents\), the credit for tax paid to another state or country, a joint return of spouses who lived in two Indiana counties on January 1, or a return that isn't joint when your spouse had no income/);
    expect(page("how-it-works")).toContain("A 2026 Indiana return prints on the Indiana Department of Revenue's own 2026 forms, Form IT-40 (both pages), Schedules 3 and 7 and Schedule CT-40 always, and the other schedules when they have a line, in the Department's sequence order: in whole dollars, a negative amount with a minus sign, no commas, and CT-40's county rate as the digits after the \"0.\" the form prints.");
    expect(page("how-it-works")).toContain("Indiana's are whole dollars, with a minus sign for a negative amount and no commas, as its instructions ask.");
    // Taxi works out Indiana's county tax, from the county lived in on January 1 (inCounty), the only local tax beside New
    // York City's and Yonkers's.
    expect(page("overview")).toContain("Taxi works out only New York City's and Yonkers's taxes and Indiana's county tax (Schedule CT-40), at the rate of the county you lived in on January 1, not box 20's.");
    // The item ends with a semicolon when another state's follows it in the list.
    for (const name of ["overview", "how-it-works"]) {
      expect(page(name), name).toContain(`the ${caution}: it certifies software vendors' substitute forms, the IT-40's included (its Certified Software Developers page), and has vendors submit their substitute forms' PDFs for review (its Portal Guide for Software Vendors)`);
    }
  });

  // Indiana's inCounty is a code of the place a person lived, the first answer of its kind (Chengjun Yuan's answer on
  // SUG-12019): what Taxi stores says so beside "never a home address", in the app and in the public docs.
  it("say, where they list what Taxi stores, that it asks a state's code of the place you lived, never an address: Indiana's county (SUG-12019)", async () => {
    // Other states' codes may follow Indiana's in the list (Iowa's school district, test/web/iowa.test.tsx).
    const said = "Where a state's tax depends on the place you lived, Taxi asks only for that place's code as the state's form asks it, never an address: Indiana's county on January 1, for its county tax";
    await renderApp("/docs/getting-started");
    const section = ((await screen.findByRole("heading", { level: 2, name: "What the app stores" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toContain(`a social insurance number (SIN), a home address or bank details. You write those on the paper return when you sign it. ${said}`);
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(page("how-it-works")).toContain(`Taxi never asks for a SIN, a home address or bank details, and none of its fields holds them. ${said}`);
    expect(page("overview")).toContain(`You write those on the paper return when you sign it. ${said}`);
  });
});

import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Oregon's Docs (SUG-12285): what its 2026 return covers and doesn't prepare, and the local taxes it names, in the app's
// US tax basics and in the public tax basics, as its docs file (rules/us/2026/states/or/docs.md) says. A state's own Docs
// test is in its own file, so its build edits no shared test (SUG-11885).

describe("Oregon's Docs", () => {
  it("say what Oregon's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs (SUG-12285)", async () => {
    const said = [
      /Taxi prepares Form OR-40, with Schedule OR-ASC and Schedule OR-A when they apply, starting from your federal return\. It takes the federal tax subtraction and the social security subtraction, the special Oregon medical subtraction for people 66 or older, the federal tips and overtime deductions/,
      /and the exemption credit \(with the severe disability and disabled-child exemptions\), the earned income credit and the Oregon Kids Credit/,
      /It doesn't prepare a part-year or nonresident return \(Form OR-40-P or OR-40-N\), the credit for taxes paid to another state, the subtraction of foreign income tax, Canada's or a fund's \(code 311\), the working family household and dependent care credit, the retirement income credit, Oregon's earned income credit for ITIN filers, the Kids Credit of a parent who released a child's exemption, Schedule OR-A when the federal limit on itemized deductions in the 37% bracket applies, or Oregon's other Schedule OR-ASC additions, subtractions and credits, and says so/,
      /If you have an ITIN instead of a Social Security number, write it wherever Form OR-40 asks for your Social Security number/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Oregon's Form OR-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // The local taxes are named, not prepared, and the political contribution credit isn't claimed.
    for (const tax of ["Metro Supportive Housing Services tax", "Multnomah County Preschool for All tax", "Portland residents may owe the Arts Tax", "Form OR-TM or OR-LTD", "Form OR-STI"]) {
      expect(section, tax).toContain(tax);
    }
    expect(section).toMatch(/the political contribution credit \(up to \$50, or \$100 on a joint return/);
    expect(section).toMatch(/keep the letter from a licensed physician that describes the disability/);
    // The records to keep are notes on the worksheet: a state's notes aren't on Finish.
    expect(section).toMatch(/Taxi asks only yes or no, and the worksheet reminds you\./);
    expect(section).toMatch(/Until the Department publishes the public 2026 Form OR-40 and its schedules \(expected in January 2027\), Finish names them as not out yet/);
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your Oregon return needs/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Oregon's Form OR-40 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    expect(bullet).toContain("Metro Supportive Housing Services tax");
  });

  it("give each figure to the filing statuses its rule gives it to, in the app and in the public docs", async () => {
    // params.yaml: orFederalTaxLimitSeparate ($4,375), orFederalTaxLimitJoint (a qualifying surviving spouse too),
    // orStandardJoint (a qualifying surviving spouse too) and orKidsMax (five children).
    const said = [
      /subtracts your federal income tax \(up to \$8,750, or \$4,375 filing separately, less from \$125,000 of federal AGI, or \$250,000 filing jointly, as head of household or as a surviving spouse\)/,
      /its standard deduction \(\$2,910, \$5,820 filing jointly or as a surviving spouse, \$4,685 for a head of household,/,
      /the Oregon Kids Credit \(\$1,050 for each child five or younger, up to five children, less as income rises past \$27,250/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Oregon's Form OR-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Oregon's Form OR-40 (2026).**");
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
  });
});

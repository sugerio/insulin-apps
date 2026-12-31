import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Hawaii's Docs (SUG-12286): what its 2026 return covers and doesn't prepare, its forms not out yet and its caution, in
// the app's US tax basics and in the public docs, as its docs file (rules/us/2026/states/hi/docs.md) says. A state's own
// Docs test is in its own file, so its build edits no shared test (SUG-11885).

describe("Hawaii's Docs", () => {
  it("say what Hawaii's 2026 return covers and doesn't prepare, each refusal named, its forms not out yet and its caution, in the app and in the public docs (SUG-12286)", async () => {
    const said = [
      /Taxi prepares Form N-11, with Schedule X, Form N-311, Form N-356 and Schedule CR when you need them\. It starts from your federal AGI, takes out your social security, the pensions Hawaii doesn't tax and U\.S\. bond interest, takes Hawaii's standard deduction or your own Hawaii itemized deductions, its \$1,144 exemptions and its tips deduction, and works out the tax at Hawaii's 2026 rates \(1\.4% to 11%, with 7\.25% on long-term capital gains\) and the refundable food\/excise tax, renters', child care, car seat and earned income tax credits/,
      /It doesn't prepare a part-year or nonresident return \(Form N-15\), the credit for tax paid to another state \(Schedule CR\), a pension Hawaii taxes in part \(Schedule J\), the renewable energy and other Schedule CR credits, other Hawaii additions or subtractions, the \$7,000 exemption for someone certified blind, deaf or totally disabled \(Form N-172\), the food\/excise tax and renters' credits of a household with someone in Hawaii nine months or less, or the General Excise Tax returns a business files, and says so/,
      /Until the Department of Taxation says whether the tips deduction is allowed with itemized deductions, it doesn't prepare a return that would take the tips deduction and whose Hawaii itemized deductions are more than its standard deduction/,
      // SUG-11023 §8's two disclosures.
      /Hawaii treats partners in a civil union as married, with federal amounts worked out as if married, which Taxi doesn't prepare; and a couple filing jointly on the federal return may file separately in Hawaii, but Taxi prepares the Hawaii return with your federal filing status/,
      /by April 20, 2027, not April 15, with an automatic extension to October 20 to file but not to pay/,
      /adds other states' bond interest \(not Hawaii's or the U\.S\. territories'\)/,
      /Until the Department lists its 2026 Form N-11 and schedules on its forms page \(from January 2027\) and Taxi prints them, Finish names them as not out yet/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Hawaii's Form N-11 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your Hawaii return needs/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Hawaii's Form N-11 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    // SUG-4203's caution (SUG-11023 §9.1), with the rule it rests on, in the public overview and how it works.
    for (const name of ["overview", "how-it-works"]) {
      const page = readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
      expect(page, name).toMatch(/the Hawaii Department of Taxation hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval: it accepts only reproduced forms approved through its Forms Reproduction Program, every year \(its Publication EF-4\), and publishes no exception for its own writeable Form N-11 filled in by software/);
    }
  });
});

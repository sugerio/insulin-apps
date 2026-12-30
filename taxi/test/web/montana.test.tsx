import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Montana's Docs (SUG-12299): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the
// public tax basics, as its docs file (rules/us/2026/states/mt/docs.md) says. The lists of the states it is in, and the
// listed states' sentence for the Montana Department of Revenue, are test/web/docs.test.tsx's, from its fixture
// (test/support/states/mt.ts).

describe("Montana's Docs", () => {
  it("say what Montana's 2026 return works out and doesn't prepare, and that its forms aren't out, in the app and in the public docs", async () => {
    // Who must file: the federal test, Montana taxable income, and any Schedule I addition or subtraction (MT.required).
    const files =
      /files Form 2 with the Montana Department of Revenue by April 15 when they must file a federal return, when they have Montana taxable income after Montana's additions and subtractions, or when they have any Montana addition or subtraction \(Schedule I\), even without either;/;
    const works = /Then \$5,810 is subtracted for each of you 65 or older\. For 2026, net long-term capital gains are taxed at 3% and 4\.1% and the rest at 4\.7% and 5\.65%, split at \$47,500 \(single or married filing separately\), \$71,250 \(head of household\) or \$95,000 \(married filing jointly or qualifying surviving spouse\)\./;
    const refused =
      /It doesn't prepare a part-year, nonresident or mixed-residency return \(Schedule II\), the credit for tax paid to another state and Montana's other credits \(Schedule III\), the Elderly Homeowner\/Renter Credit \(Schedule 2EC\), Schedule I's other additions and subtractions \([^)]*\), gains Montana taxes at 0% under the Entrepreneur Magnet Act, or a return whose federal return gives back refundable credits on Schedule 3-A while claiming the earned income credit, as Montana's instructions don't say whether the credits given back change its credit/;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Montana's Form 2 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const said of [files, works, refused]) expect(section).toMatch(said);
    expect(section).toContain("Its 2026 forms aren't out yet, only their instructions: Finish names Form 2 and Schedule I by the Montana Department of Revenue");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Montana's Form 2.**");
    expect(start).toBeGreaterThan(0);
    const item = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const said of [files, works, refused]) expect(item).toMatch(said);
  });

  it("name Montana among the listed states in the public how it works, heading and all", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    // The heading and the sentence take every listed state from the states' Docs text, so another listed state joins them.
    expect(page.match(/## ([^#]*?) forms: a list to type in/)?.[1]).toMatch(/\bMontana's\b/);
    expect(page.match(/The ([^.]*?) Departments of Revenue(?: and the [^.]*?)? each have rules for tax software/)?.[1]).toMatch(/\bMontana\b/);
  });
});

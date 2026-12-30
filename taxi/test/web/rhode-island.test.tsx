import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Rhode Island's Docs (SUG-12291; SUG-11024 §9.1, §11): what they say of Rhode Island's return alone, as its docs file
// (rules/us/2026/states/ri/docs.md) says. The lists of the states it is in, and the listed states' sentence for the Rhode
// Island Division of Taxation, are test/web/docs.test.tsx's, from its fixture (test/support/states/ri.ts).

const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");

describe("Rhode Island's Docs", () => {
  it("name the listed agencies by their own nouns in the public tax basics: a Division isn't a Department of Revenue", () => {
    // Which other agencies are named before it (Delaware's Division of Revenue, say) is each listed state's to say.
    expect(page("tax-basics")).toMatch(
      /without filling in the North Carolina, Massachusetts, Minnesota, Kentucky and Missouri Departments of Revenue's forms or [^.()]*the Rhode Island Division of Taxation's/,
    );
    expect(page("tax-basics")).not.toMatch(/Rhode Island Departments? of Revenue/);
    // The listed sentence names the Division's fill-in forms, not the Department's.
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(page(name), name).toContain("type them into the Division's own fill-in forms from tax.ri.gov");
      expect(page(name), name).not.toContain("type them into the Department's own fill-in forms from tax.ri.gov");
    }
  });

  it("say what Rhode Island's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs", async () => {
    const said = [
      /RI Schedule M adds other states' bond interest \(not Rhode Island's or U\.S\. territories'\) and subtracts interest on U\.S\. bonds, CollegeBound Saver contributions \(up to \$500, or \$1,000 filing jointly\), a military service pension, and, for someone at full retirement age \(born on or before January 1, 1960, for 2026\), taxable social security when federal AGI is under \$110,500 \(\$138,100 filing jointly or as a qualifying widow\(er\)\) and up to \$50,000 of their pensions and annuities \(not IRAs\) when it is \$110,500 \(\$138,100\) or less\./,
      /both 20% less for each \$7,450 \(or part of it\) of income over \$261,000 and gone over \$290,800\. The tax is 3\.75% up to \$82,050, 4\.75% to \$186,450 and 5\.99% above/,
      /A dependant whose ITIN you apply for with Form W-7 isn't counted until it is issued/,
      /It doesn't prepare a part-year or nonresident return \(Form RI-1040NR\), the credit for tax paid to another state, the property tax relief credit \(Form RI-1040H\), the individual mandate penalty \(Form IND-HEALTH\), RI Schedule CR's credits, the lead paint credit, or Rhode Island's other modifications, and says so/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Rhode Island's Form RI-1040 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Finish names Form RI-1040 and its schedules by the Rhode Island Division of Taxation/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Rhode Island's Form RI-1040.**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
  });
});

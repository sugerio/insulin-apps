import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// North Dakota's Docs (SUG-12326): what its 2026 return covers and doesn't prepare, each refusal and the provisional Tax
// Table, in the app's US tax basics and in the public tax basics, as its docs file (rules/us/2026/states/nd/docs.md)
// says. A state's own Docs test is in its own file, so its build edits no shared test (SUG-11885).

describe("North Dakota's Docs", () => {
  it("say what North Dakota's 2026 return covers and doesn't prepare, each refusal and the provisional Tax Table named, in the app and in the public docs (SUG-12326)", async () => {
    const said = [
      /starts from your federal taxable income, subtracts U\.S\. bond interest, 40% of your long-term capital gains and qualified dividends, your taxable social security, military pay and retirement, a retired peace officer's pension and College SAVE contributions, and works out the tax and the marriage penalty credit for a joint return/,
      /It doesn't prepare a part-year or nonresident return \(Schedule ND-1NR\), the credit for tax paid to another state \(Schedule ND-1CR\), North Dakota's other adjustments \(Schedule ND-1SA\) or other credits \(Schedule ND-1TC\), and until North Dakota publishes its 2026 instructions it doesn't prepare a joint return whose marriage penalty credit would be over \$312, or that has the credit and subtracts military pay or military or peace officer retirement or excludes wages on Form 2555: the return says so, and isn't printed/,
      /North Dakota's 2026 Tax Table isn't published yet: Taxi works out the tax below \$100,000 from the published 2026 rates as the 2025 table did, and says the figure may change by a few dollars/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "North Dakota's Form ND-1 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Until the Office publishes the 2026 Form ND-1, Finish names it as not out yet/);
    const article = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **North Dakota's Form ND-1 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    // Its income from Canada: among the states that take it from the federal return (wages, interest and dividends) and give
    // no credit for Canada's tax, in the app and in the public tax basics.
    const canada = /On the 2026 state returns, [^;]*\bNorth Dakota\b[^;]* take the income from the federal return;/;
    expect(article).toMatch(canada);
    expect(markdown.replace(/\s+/g, " ")).toMatch(canada);
  });
});

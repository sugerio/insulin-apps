import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Quebec's tax credit for children's activities (TP-1 line 462, point 25) has one limit of $500 a child for a couple
// (Taxation Act 1029.8.66.9 (a), 1029.8.66.10; SUG-14665): the Docs say so beside Nova Scotia's and Prince Edward
// Island's, with the limit each return's answer counts, in the app and in the public docs.

const said = [
  /In Quebec, Nova Scotia and Prince Edward Island, as in Yukon, a children's activity credit has one limit for each child for the two of you \(\$500 in Quebec, for the credit for children's activities on line 462 of the TP-1, point 25, and in Nova Scotia; \$1,000 in Prince Edward Island\)/,
  /When both your returns are prepared here and your fees together are more than the limits of all your children, Taxi gives each return a share of them in proportion to its fees/,
  /For each child, count at most the limit for the two of you, and enter on each return only the part it claims: Taxi checks only the total for all of them/,
  /If your spouse's return isn't prepared here, what they claim counts in the same limit, and Taxi can't see it/,
];

describe("the couple's limit for children's activity credits in the Docs", () => {
  it("names Quebec's line 462 beside Nova Scotia and Prince Edward Island, in the app and in the public docs (SUG-14665)", async () => {
    await renderApp("/docs/tax-basics");
    await screen.findByRole("heading", { level: 1 });
    const article = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(article).toMatch(each);
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const each of said) expect(page).toMatch(each);
    expect(page).not.toContain("Count at most the limit for each child");
  });
});

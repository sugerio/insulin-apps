import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { listedOf } from "../support/state-list.ts";
import { renderApp } from "./support.tsx";

// Missouri's Docs (SUG-12187): what they say of Missouri's return alone, as its docs file
// (rules/us/2026/states/mo/docs.md) says. The lists of the states it is in are test/web/docs.test.tsx's, from its fixture
// (test/support/states/mo.ts). Its forms are listed, not filled in (Chengjun Yuan's rule on SUG-10770), and its 2026
// forms are out, so the Docs say the download lists their entries.

const count = (text: string, part: string) => text.split(part).length - 1;
const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");

describe("Missouri's Docs", () => {
  it.each(["getting-started", "us-tax-basics"])("say on %s that Taxi lists Missouri's entries until its Department of Revenue says whether Taxi may fill in its forms", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, listedOf("MO"))).toBe(1);
    expect(text).not.toMatch(/Missouri Department of Revenue hasn't confirmed/);
    expect(text).toContain("On a married couple's combined return it divides your income between you and taxes each share on its own, as Missouri does.");
    expect(text).not.toContain("Nor does it yet prepare the Missouri return");
  });

  it("say in the public docs that Taxi lists Missouri's entries, what its return covers, and who its property tax credit is for", () => {
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(count(page(name), listedOf("MO")), name).toBe(1);
      expect(page(name), name).not.toMatch(/Missouri Department of Revenue hasn't confirmed/);
    }
    expect(page("tax-basics")).toContain("Missouri doesn't tax capital gains, and doesn't credit tax paid to Canada.");
    expect(page("tax-basics")).toContain("Kansas City Form RD-109, St. Louis Form E-1");
    // The disability exemption at any age, and the property tax credit's qualifications, the spouse's too (SUG-12186).
    expect(page("tax-basics")).toContain("social security disability benefits received all year at any age");
    expect(page("tax-basics")).toContain("who is, or whose spouse is, 65 or older, 100% disabled or a 100% disabled veteran, or who is 60 or older with surviving spouse benefits");
    expect(page("overview")).not.toContain("Nor does it yet prepare the Missouri return");
  });

  it("say Missouri's 2026 forms are out, so the download lists their entries, in the app and in the public docs", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("once those forms are out (Minnesota's and Missouri's are)");
    expect(page("overview")).toContain("once the agency's forms are out (Minnesota's and Missouri's are)");
    expect(page("how-it-works")).toContain("Missouri's are out: its list writes each amount in whole dollars, with a minus sign and no commas, and 0 where the form asks for it.");
    for (const words of [text, page("overview"), page("how-it-works")]) expect(words).not.toMatch(/will for Missouri's|when it prepares (it|them)/);
  });
});

import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { docsList } from "../support/state-fixtures.ts";
import { renderApp } from "./support.tsx";

// Minnesota's Docs (SUG-6875): what they say of Minnesota's return alone. The lists of the states it is in, and the
// listed states' sentence for the Minnesota Department of Revenue, are test/web/docs.test.tsx's, from its fixture
// (test/support/states/mn.ts). Its 2026 forms are out, so the Docs say the download lists their entries, and never that
// Taxi will list them when it prepares its return (SUG-10860).

describe("Minnesota's Docs", () => {
  it("say Minnesota's 2026 forms are out, and never that Taxi will list its entries when it prepares its return, in the app and in the public docs", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(page("how-it-works")).toContain(
      `${docsList("how-it-works.listedNotOut")} 2026 forms aren't out yet: until they are, Finish and the worksheet name them as not out, and the download has no list for them. Minnesota's are out`,
    );
    for (const words of [text, page("overview"), page("how-it-works")]) expect(words).not.toMatch(/will for Minnesota's|when it prepares (it|them)/);
  });

  it("say in the public overview that homeowners claim their property tax refund on Form M1PR, which Taxi doesn't prepare", () => {
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain("homeowners claim their property tax refund on Form M1PR, which Taxi doesn't prepare");
  });
});

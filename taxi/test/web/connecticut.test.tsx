import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fileRoutes } from "../../src/app/shared/routes.ts";
import { renderApp } from "./support.tsx";

// Connecticut's Docs (SUG-12276; SUG-9749 §9.1): what they say of Connecticut's return alone. The lists of the states it is
// in, and the listed states' sentence for the Connecticut Department of Revenue Services (written by hand: `hand` and
// `printed` in its fixture), are test/web/docs.test.tsx's, from its fixture (test/support/states/ct.ts). Its forms aren't fill-in
// forms, so the Docs never say its entries are typed in.

describe("Connecticut's Docs", () => {
  it.each(["getting-started", "us-tax-basics"])("never say on %s that Connecticut's entries are typed in", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).not.toMatch(/type (them )?into the Connecticut/);
  });

  it("say in the public docs that Connecticut's list is written by hand, never typed in", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) expect(page(name), name).not.toMatch(/type (them )?into the Connecticut/);
    expect(page("how-it-works")).toContain("Its 2026 forms aren't fill-in forms, so the list is written by hand, not typed in.");
  });

  // Connecticut's 2026 forms are out, so a Connecticut return's download holds their list: the Docs never say it is the
  // worksheet alone.
  const LIST = "the list of Connecticut's entries for a Connecticut return";
  it.each(["getting-started", "us-tax-basics"])("say on %s that the 2026 download holds the list of Connecticut's entries", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    expect((screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ")).toContain(LIST);
  });

  it("say in the public docs that the 2026 download holds the list of Connecticut's entries", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) expect(page(name), name).toContain(LIST);
  });

  // The API's docs and catalog (GET /api/catalog) say what a Connecticut return's PDF holds, as they say Minnesota's.
  it("say in the API's docs and catalog that a Connecticut return's PDF lists its entries to write by hand", () => {
    const api = readFileSync(resolve(import.meta.dirname, "../../docs/public/api.md"), "utf8").replace(/\s+/g, " ");
    expect(api).toContain("For a Connecticut resident, from 2026, the PDF holds the list of each entry to write by hand on the Connecticut Department of Revenue Services' own forms, printed, before the worksheet: Taxi draws on none of them.");
    expect(fileRoutes.returnForms.summary).toContain("and for a resident of Connecticut (from 2026) the list of each entry to write by hand on the Connecticut Department of Revenue Services' own forms, drawn on none of them;");
  });
});

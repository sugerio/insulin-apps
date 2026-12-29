import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Connecticut's Docs (SUG-12276; SUG-9749 §9.1): what they say of Connecticut's return alone. The lists of the states it is
// in, and the listed states' sentence for the Connecticut Department of Revenue Services (written by hand: `entry: "hand"`
// in its fixture), are test/web/docs.test.tsx's, from its fixture (test/support/states/ct.ts). Its forms aren't fill-in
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
});

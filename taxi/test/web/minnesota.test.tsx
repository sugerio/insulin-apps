import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { docsList } from "../support/state-fixtures.ts";
import { renderApp } from "./support.tsx";

// Minnesota's Docs, before Taxi prepares its return (SUG-10860): the Docs say Taxi will list its entries when it prepares
// it, as it lists the other listed states' (test/web/docs.test.tsx), and never that it will prepare a return it already
// prepares. Minnesota's build changes this file, its own, with the words the Docs say of it (SUG-11885).

describe("Minnesota's Docs, before its return", () => {
  it("say Taxi will list Minnesota's 2026 entries when it prepares that return, in the app and in the public docs", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain(`For ${docsList("listedPossessive")} 2026 returns, Taxi does what it does for the TP-1, and will for Minnesota's when it prepares it`);
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["overview", "how-it-works"]) expect(page(name), name).toContain(`Taxi does the same for ${docsList("listedPossessive")} 2026 returns, and will for Minnesota's when it prepares it`);
    for (const words of [text, page("overview"), page("how-it-works")]) expect(words).not.toMatch(/Minnesota's 2026 returns,? when it prepares them/);
  });
});

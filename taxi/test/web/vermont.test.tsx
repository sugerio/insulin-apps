import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Vermont's Docs (SUG-12284; SUG-11029 §9.1, §11): what they say of Vermont's return alone. The lists of the states it is
// in, and the listed states' sentence for the Vermont Department of Taxes, are test/web/docs.test.tsx's, from its fixture
// (test/support/states/vt.ts). Until the veteran credit's question is approved (SUG-12240), they say a return under
// $30,000 of federal AGI isn't prepared, and that a civil union's return isn't either.

const VETERAN = "Taxi doesn't ask about it yet, so it doesn't prepare a Vermont return with federal adjusted gross income under $30,000, where the credit can apply.";

describe("Vermont's Docs", () => {
  it("say in the public tax basics that Finish names Form IN-111 by the Vermont Department of Taxes, and which Vermont returns Taxi doesn't prepare", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("Finish names Form IN-111 and its schedules by the Vermont Department of Taxes.");
    expect(page).toContain(VETERAN);
  });

  it("say on US tax basics which Vermont returns Taxi doesn't prepare: under $30,000 of federal AGI, and a civil union's", async () => {
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Vermont's Form IN-111 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toContain(VETERAN);
    expect(section).toContain("a civil union's return");
  });
});

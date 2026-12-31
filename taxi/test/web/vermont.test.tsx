import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Vermont's Docs (SUG-12284; SUG-11029 §9.1, §11): what they say of Vermont's return alone. The lists of the states it is
// in, and the listed states' sentence for the Vermont Department of Taxes, are test/web/docs.test.tsx's, from its fixture
// (test/support/states/vt.ts). Since Chengjun Yuan approved the two status answers (SUG-12600, SUG-12240), they say the
// veteran tax credit is worked out, asked only under $30,000 of federal AGI, and that a civil union is asked about, its
// return still not prepared.

const ASKED =
  "Taxi asks about a discharge record only on a return with federal adjusted gross income under $30,000, where the veteran tax credit can apply, and asks someone who isn't married on their federal return whether they're in a civil union.";
const INTERIM = "Taxi doesn't ask about it yet";
const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");

describe("Vermont's Docs", () => {
  it("say in the public tax basics that Finish names Form IN-111 by the Vermont Department of Taxes, and what Taxi asks of a Vermont return", () => {
    const basics = page("tax-basics");
    expect(basics).toContain("Finish names Form IN-111 and its schedules by the Vermont Department of Taxes.");
    expect(basics).toContain(ASKED);
    expect(basics).not.toContain(INTERIM);
    expect(page("overview")).toContain("the refundable child and dependent care, child tax, earned income and veteran credits");
  });

  it("say on US tax basics what Taxi asks of a Vermont return, and that it doesn't prepare a civil union's", async () => {
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Vermont's Form IN-111 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toContain(ASKED);
    expect(section).not.toContain(INTERIM);
    expect(section).toContain("a civil union's return");
  });
});

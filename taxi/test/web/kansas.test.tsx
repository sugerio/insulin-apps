import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Kansas's Docs (SUG-12598): the pages on which Taxi asks what Kansas's 2026 return needs, in the app's US tax basics and
// in the public tax basics, as its docs file (rules/us/2026/states/ks/docs.md) says. A state's own Docs test is in its own
// file, so its build edits no shared test (SUG-11885).

describe("Kansas's Docs", () => {
  it("say Taxi asks on Personal info too, where the disabled veteran and stillbirth questions are, in the app and in the public docs (SUG-12598)", async () => {
    // ksDisabledVeteran and ksStillbirths are asked on Personal info (module about).
    const asked = /each of you whether you are a disabled veteran, and, once for the return, how many certificates of stillbirth were issued in the year for a child of yours/;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Kansas's Form K-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your Kansas return needs/);
    expect(section).toMatch(asked);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Kansas's Form K-40 (2026)");
    expect(start).toBeGreaterThan(0);
    const part = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    expect(part).toMatch(/Taxi asks, on Personal info, Income, Deductions and Credits, what your Kansas return needs/);
    expect(part).toMatch(asked);
  });
});

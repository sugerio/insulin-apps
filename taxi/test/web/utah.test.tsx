import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Utah's Docs (SUG-12267): what its 2026 return covers and doesn't prepare, in the app's US tax basics and in the public
// tax basics, as its docs file (rules/us/2026/states/ut/docs.md) says, and the Utah State Tax Commission named by its own
// name where the Docs name the Departments of Revenue whose forms Taxi lists. That Taxi lists Utah's entries for the
// Commission's own fill-in forms, once on each page, is docs.test.tsx's, from Utah's fixture (test/support/states/ut.ts).
// A state's own Docs test is in its own file, so its build edits no shared test (SUG-11885).

const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");

describe("Utah's Docs", () => {
  it("name the Utah State Tax Commission's forms beside the Departments of Revenue's in the public tax basics, and Finish naming Form TC-40 by it", () => {
    const sentence = /without filling in the [^(]* Departments of Revenue's forms or [^(]*the Utah State Tax Commission's \(([^)]*), below\)/.exec(page("tax-basics"));
    expect(sentence).not.toBeNull();
    expect(sentence![1]).toContain("Utah's Form TC-40");
    expect(page("tax-basics")).toContain("Finish names Form TC-40 and its schedules by the Utah State Tax Commission.");
  });

  it("say what Utah's 2026 return covers and doesn't prepare, in the app and in the public docs (SUG-12267)", async () => {
    const said = [
      /Utah has no standard deduction or personal exemption of its own: its taxpayer tax credit, 6% of your federal standard or itemized deduction \(less the state income tax in it\) and of \$2,167 for each dependant/,
      /The federal deductions for tips, overtime and car loan interest don't lower Utah's tax, and the senior deduction counts only in that test/,
      /It doesn't prepare a part-year or nonresident return \(Schedule TC-40_B\), the credit for income tax paid to another state \(Form TC-40_S\)/,
      /Don't send your W-2s, 1099s or federal return with the TC-40: Utah asks you to keep them/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Utah's Form TC-40 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/the injured spouse allocation \(federal Form 8379\) isn't offered/);
    // Where its questions are: utOtherSubtractions is asked on Deductions (questions.yaml, module: deductions), and
    // utGuardianOrFoster about a dependant on Personal info (module: about).
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your Utah return needs and what it can't work out/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Utah's Form TC-40.**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
    expect(bullet).toMatch(/It asks on Personal info, Income and Credits for what they need: .*, and whether you're the legal guardian or foster parent of a grandchild or other child born in the year/);
  });
});

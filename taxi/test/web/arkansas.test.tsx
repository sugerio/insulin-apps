import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Arkansas's Docs (SUG-12605): what they say of Arkansas's return alone. The lists of the states it is in, and the listed
// states' sentence for the Arkansas Department of Finance and Administration, are test/web/docs.test.tsx's, from its
// fixture (test/support/states/ar.ts).

describe("Arkansas's Docs", () => {
  it("say in the public tax basics that Finish names Form AR1000F and its schedules by the Arkansas Department of Finance and Administration", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("Finish names Form AR1000F and its schedules by the Arkansas Department of Finance and Administration.");
    expect(page).toContain("Arkansas has no earned income credit or child tax credit.");
  });

  it("say in the public tax basics which table and filing status Taxi prepares", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("the tax table that owes the least, giving up the retirement and active-duty pay exclusions for a Low Income Tax Table where that owes no more");
    expect(page).toContain("Taxi works out both Filing Status 2 and Filing Status 4 and prepares the one that owes less");
  });
});

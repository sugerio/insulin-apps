import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Kentucky's Docs (SUG-12265): what they say of Kentucky's return alone. The lists of the states it is in, and the listed
// states' sentence for the Kentucky Department of Revenue, are test/web/docs.test.tsx's, from its fixture
// (test/support/states/ky.ts).

describe("Kentucky's Docs", () => {
  it("say in the public tax basics that Finish names Form 740 and its schedules by the Kentucky Department of Revenue", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("Finish names Form 740 and its schedules by the Kentucky Department of Revenue.");
  });
});

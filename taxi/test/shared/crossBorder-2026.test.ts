import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fromUsReturn } from "../../src/app/shared/crossBorder.ts";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";

// The Canadian return's foreign income for 2026, from a US return of 2026: Canada's 2026 rules don't hold the Bank of
// Canada's 2026 average rate until it is published, so nothing is brought, and the card says why. A test-only US 2026
// rule set (2025's, unchanged) stands in for the US return.

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const { join } = await import("node:path");
  const { compileRules } = await import("../../src/app/shared/engine/compile.ts");
  const { loadRuleSet } = await import("../../src/app/shared/engine/rules.ts");
  const { RULES_ROOT, readYear } = await import("../../scripts/rules-source.ts");
  const dir = "test/shared/us-2026";
  const us2026 = loadRuleSet(
    compileRules([readYear(join(RULES_ROOT, "us", "2025")), { dir, files: [{ path: `${dir}/year.yaml`, data: { country: "us", year: 2026, filingUnit: "person", extends: 2025 } }] }], () => "test"),
  );
  return { ...actual, rulesFor: (country: "ca" | "us", year: number) => (country === "us" && year === 2026 ? us2026 : actual.rulesFor(country, year)) };
});

const golden = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/${name}.json`), "utf8")) as { input: EngineInput };

describe("the Canadian return's 2026 income from the United States", () => {
  it("brings nothing until the Bank of Canada's 2026 average rate is out, and says so", () => {
    const input = golden("us-2025/dividends-qualified-single").input;
    // The 2025 case is converted at 2025's rate (crossBorder.test.ts); the same return a year later has none yet.
    expect(fromUsReturn(input, "p1")!.rate?.value).toBe("1.3978");
    const filled = fromUsReturn({ ...input, year: 2026 }, "p1")!;
    expect(filled.rate).toBeNull();
    expect(filled.answers).toEqual({});
    expect(filled.amounts).toEqual([]);
    expect(filled.unsupported).toBe(
      "The Bank of Canada's 2026 average exchange rate isn't out yet (it is published on the last business day of the year), so your US return's amounts can't be brought here in Canadian dollars until it is.",
    );
  });
});

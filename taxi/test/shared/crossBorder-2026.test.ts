import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { fromCanadianReturn, fromUsReturn } from "../../src/app/shared/crossBorder.ts";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Each return's 2026 income from the other country's 2026 return. Neither rate a year's rules convert at is out before
// the year ends: Canada's 2026 rules don't hold the Bank of Canada's 2026 average, nor the United States' the IRS's
// 2026 yearly average. Until each is published nothing is brought, and the card says why.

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

describe("the US return's 2026 income from Canada", () => {
  it("brings nothing until the IRS's 2026 yearly average rate is out, and says so", () => {
    // The US 2026 rules don't inherit 2025's rate (rules/us/2026/foreign.yaml).
    expect(rulesFor("us", 2025)!.params.get("irsCadPerUsd")!.value.toString()).toBe("1.398");
    expect(rulesFor("us", 2026)!.params.has("irsCadPerUsd")).toBe(false);
    const input = golden("ca-2026/capital-gains-on").input;
    const filled = fromCanadianReturn(input, "p1")!;
    expect(filled.rate).toBeNull();
    expect(filled.answers).toEqual({});
    expect(filled.amounts).toEqual([]);
    expect(filled.unsupported).toBe(
      "The IRS's 2026 yearly average exchange rate for Canada isn't out yet (the IRS posts a year's average after the year ends), so your Canadian return's amounts can't be brought here in US dollars until it is.",
    );
  });
});

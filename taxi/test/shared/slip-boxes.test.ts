import { describe, expect, it } from "vitest";
import { slipBoxesSchema } from "../../src/app/shared/returns.ts";
import { rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";

// Every box of every rule set's slip types is a box the API takes (slipBoxesSchema), so a slip with it can be typed in
// or read and saved: a W-2's box 12 code TP (12TP, 2026) as much as a T4's box 14.

describe("the boxes of every rule set's slips", () => {
  const years = storedRuleFiles()
    .map((file) => /^(ca|us)-(\d{4})$/.exec(file))
    .filter((match) => match !== null)
    .map((match) => [match[1] as "ca" | "us", Number(match[2])] as const);

  it("are found for each country's years", () => {
    expect(years).toEqual(expect.arrayContaining([["ca", 2025], ["us", 2025], ["us", 2026]]));
  });

  it("are each a box the API takes", () => {
    const refused = years.flatMap(([country, year]) =>
      [...rulesFor(country, year)!.slips.values()].flatMap((slip) =>
        Object.keys(slip.boxes)
          .filter((box) => !slipBoxesSchema.safeParse({ [box]: "1" }).success)
          .map((box) => `${country}-${year} ${slip.id}.${box}`),
      ),
    );
    expect(refused).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { decisionCombinations } from "../../src/app/shared/engine/decide.ts";
import type { Question } from "../../src/app/shared/engine/rules.ts";

// The app's best decisions (engine/decide.ts) are tried in every combination of their options but the one that keeps
// every default, which is the year as it is (SUG-9741 §12.1 Q1.2): with two decisions, one may do best at its default
// while the other changes, as Minnesota's 529 credit beside the federal itemizeTogether on a separate return.

const choice = { id: "itemizeTogether", type: "choice", options: ["deductsMore", "itemize", "standard"], default: "deductsMore" } as unknown as Question;
const yesNo = { id: "mn529Credit", type: "boolean", default: false } as unknown as Question;

describe("the best decisions' combinations", () => {
  it("are one decision's options other than its default", () => {
    expect(decisionCombinations([choice])).toEqual([[{ id: "itemizeTogether", value: "itemize" }], [{ id: "itemizeTogether", value: "standard" }]]);
    expect(decisionCombinations([yesNo])).toEqual([[{ id: "mn529Credit", value: true }]]);
  });

  it("with two, keep one at its default while the other changes, and leave out only both at their defaults", () => {
    const tried = decisionCombinations([choice, yesNo]).map((combination) => combination.map(({ value }) => String(value)).join(" "));
    expect(tried).toEqual(["deductsMore true", "itemize true", "itemize false", "standard true", "standard false"]);
  });
});

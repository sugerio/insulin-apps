import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { parseFormula } from "../../src/app/shared/engine/formula.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// An AGI of zero or less (SUG-4943, the figures of SUG-4944): a floor or a limit that is a share of it is 0, never
// negative. 2026 takes these lines from 2025 (rules/us/2025/itemized.yaml, california.yaml and new-york.yaml), so the
// fix is there and both years have it. Schedule A's lines 3 and 4, Schedule CA line 4 and IT-196 lines 3 and 4 are in
// the us-2026 golden cases (*negative-agi*.json, zero-agi-medical.json), with each whole return. Schedule A's lines 11
// and 12 are 2026's own, of max(0, AGI) (SUG-4237). The limits on gifts are tested here.
// California's and New York's gift limits are compared with the federal gifts (Schedule A, line 14), and a gift at an
// AGI below 0 is over the federal limits too. So the tests of a gift set the federal gift lines to the gifts entered,
// and the state's own limit is what decides. From 2026 New York has no limit of its own: IT-196 line 19 is the gifts
// IRC 170 allows (NY-6, rules/us/2026/states/ny/), so its 50% limit is tested on 2025's rules, where it still is.

const rules = rulesFor("us", 2026)!;

/** The rules with Schedule A's lines 11 and 12 as the gifts entered, whatever their own limits say. */
function federalGiftsAsEntered(ruleSet: RuleSet): RuleSet {
  const lines = new Map(ruleSet.lines);
  for (const [id, gifts] of [
    ["SA.11", "US.ownCashGifts"],
    ["SA.12", "US.ownNoncashGifts"],
  ] as const) {
    const text = `line.${gifts} + if(line.US.joint == 1, spouse.line.${gifts}, 0)`;
    lines.set(id, { ...lines.get(id)!, text, formula: parseFormula(text) });
  }
  return { ...ruleSet, lines };
}
const giftsAsEntered = federalGiftsAsEntered(rules);

const golden = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput };

/**
 * A golden case's input with p1's answers changed. Cash gifts also answer that none went where Form 1040 line 12f
 * doesn't take them, where the rules ask it (2026's, from SUG-4237).
 */
function changed(name: string, answers: Record<string, string | boolean>): EngineInput {
  const { input } = golden(name);
  const not12f: Record<string, string> = answers.itemCashGifts !== undefined && rules.questions.has("cashGiftsNot12f") ? { cashGiftsNot12f: "no" } : {};
  return { ...input, answers: { ...input.answers, p1: { ...input.answers.p1!, ...answers, ...not12f } } };
}

/** The same person with $30,000 of wages and no loss: a federal AGI of $30,000, with `gifts` of cash gifts. */
function wagesAndGifts(name: string, state: string, gifts: string): EngineInput {
  const input = changed(name, { hasWages: true, hasLossCarryover: false, itemMedical: "0", itemCashGifts: gifts });
  const boxes = { "1": "30000", "2": "2000", "4": "1860", "5": "30000", "6": "435", "15": state, "16": "30000", "17": "900" };
  return { ...input, slips: [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Harbor Co", boxes }] };
}

const value = (evaluation: Evaluation, id: string) => evaluation.line("p1", id).value?.toString() ?? null;
const unhandled = (evaluation: Evaluation) => evaluation.result().people.find((person) => person.personId === "p1")!.unhandled;

const CALIFORNIA = "Gifts to charity over 50% of federal AGI are limited and carried over in California, which this app doesn't work out";
const NEW_YORK = "Gifts to charity over 50% of federal AGI are limited and carried over in New York, which this app doesn't work out";

describe("A 2026 return at an AGI of zero or less", () => {
  // The return SUG-4943 saw refused (a loss carried over and nothing else, in Florida), with its medical, joint,
  // California and New York versions: each finishes with a taxable income of 0 and nothing it doesn't handle.
  for (const name of ["negative-agi-loss-only", "negative-agi-medical", "zero-agi-medical", "joint-negative-agi-medical", "ca-negative-agi-medical", "ny-negative-agi-medical"]) {
    it(`finishes, with nothing not handled: ${name}`, () => {
      const evaluation = new Evaluation(rules, golden(name).input);
      expect(evaluation.line("p1", "F1040.15").status).toBe("complete");
      expect(value(evaluation, "F1040.15")).toBe("0");
      for (const person of evaluation.result().people) expect(person.unhandled, person.personId).toEqual([]);
    });
  }
});

describe("California at a federal AGI below 0 in 2026", () => {
  it("has a limit of 0 on Schedule CA line 18, so with no gifts nothing is over it, and Schedule P line 2 is 0", () => {
    const evaluation = new Evaluation(rules, golden("ca-negative-agi-medical").input);
    const lines = ["SCA.4", "SCA.18", "SCA.29", "CAL.itemizes", "F540.18", "F540.19", "SP.1", "SP.2", "SP.14", "SP.15", "SP.21", "SP.26", "F540.61"];
    expect(Object.fromEntries(lines.map((id) => [id, value(evaluation, id)]))).toEqual({
      "SCA.4": "8000",
      "SCA.18": "8000",
      "SCA.29": "8000",
      "CAL.itemizes": "1",
      "F540.18": "8000",
      "F540.19": "0",
      "SP.1": "0",
      // the smaller of Schedule A line 4 or 2.5% of the federal AGI, a floor of 0 here
      "SP.2": "0",
      "SP.14": "0",
      // Form 540 line 19 is 0, so line 17 less line 18 as a negative amount (Schedule P instructions, line 15)
      "SP.15": "-11000",
      "SP.21": "-11000",
      "SP.26": "0",
      "F540.61": "0",
    });
    for (const id of lines) expect(evaluation.line("p1", id).status, id).toBe("complete");
    expect(unhandled(evaluation)).toEqual([]);
  });

  it("refuses any gift there: each dollar is over the limit and carries over", () => {
    const evaluation = new Evaluation(giftsAsEntered, changed("ca-negative-agi-medical", { itemCashGifts: "1" }));
    expect(evaluation.line("p1", "SCA.18").status).toBe("missing");
    expect(unhandled(evaluation)).toEqual([CALIFORNIA]);
  });

  it("keeps the limit where it was at a positive AGI: $15,000 of gifts is 50% of $30,000, and $15,001 is over it", () => {
    const at = new Evaluation(giftsAsEntered, wagesAndGifts("ca-negative-agi-medical", "CA", "15000"));
    expect(at.line("p1", "SCA.18").status).toBe("complete");
    expect(unhandled(at)).toEqual([]);
    const over = new Evaluation(giftsAsEntered, wagesAndGifts("ca-negative-agi-medical", "CA", "15001"));
    expect(over.line("p1", "SCA.18").status).toBe("missing");
    expect(unhandled(over)).toEqual([CALIFORNIA]);
  });
});

describe("New York at a federal AGI below 0 in 2026", () => {
  it("takes no gifts on IT-196 line 19 with none", () => {
    const evaluation = new Evaluation(rules, golden("ny-negative-agi-medical").input);
    const lines = ["IT196.4", "IT196.19", "IT196.40", "IT196.45", "IT196.49", "NYS.itemizes", "IT201.34", "IT201.38"];
    expect(Object.fromEntries(lines.map((id) => [id, value(evaluation, id)]))).toEqual({
      "IT196.4": "1000",
      "IT196.19": "0",
      "IT196.40": "1000",
      "IT196.45": "1000",
      "IT196.49": "1000",
      // under the $8,000 standard deduction
      "NYS.itemizes": "0",
      "IT201.34": "8000",
      "IT201.38": "0",
    });
    for (const id of lines) expect(evaluation.line("p1", id).status, id).toBe("complete");
    expect(unhandled(evaluation)).toEqual([]);
  });

  it("has no limit of its own: line 19 is the gifts over 0.5% of federal AGI, as Schedule A line 15 (NY-6)", () => {
    // $1 at an AGI below 0, where the 0.5% floor is 0; $15,001 of $30,000, over 2025's 50% limit, less the $150 floor.
    for (const [input, gifts] of [
      [changed("ny-negative-agi-medical", { itemCashGifts: "1" }), "1"],
      [wagesAndGifts("ny-negative-agi-medical", "NY", "15001"), "14851"],
    ] as const) {
      const evaluation = new Evaluation(giftsAsEntered, input);
      expect(value(evaluation, "SA.15")).toBe(gifts);
      expect(value(evaluation, "IT196.19")).toBe(gifts);
      expect(evaluation.line("p1", "IT196.19").status).toBe("complete");
      expect(unhandled(evaluation)).toEqual([]);
    }
  });
});

describe("New York's own 50% limit at a federal AGI below 0, in 2025 (rules/us/2025/new-york.yaml)", () => {
  const giftsAsEntered2025 = federalGiftsAsEntered(rulesFor("us", 2025)!);
  /** A 2026 case's input as a 2025 return: New York's own residency question, and none of 2026's questions. */
  const in2025 = (input: EngineInput): EngineInput => {
    const { cashGiftsNot12f: _, ...answers } = input.answers.p1!;
    const p1 = JSON.parse(JSON.stringify(answers).replaceAll('"livedInStateAllYear"', '"livedInNewYorkAllYear"')) as typeof answers;
    return { ...input, year: 2025, answers: { ...input.answers, p1 } };
  };

  it("has a limit of 0 on IT-196 line 19, so with no gifts nothing is over it", () => {
    const evaluation = new Evaluation(giftsAsEntered2025, in2025(golden("ny-negative-agi-medical").input));
    expect(value(evaluation, "IT196.19")).toBe("0");
    expect(evaluation.line("p1", "IT196.19").status).toBe("complete");
    expect(unhandled(evaluation)).toEqual([]);
  });

  it("refuses any gift there: each dollar is over the limit and carries over", () => {
    const evaluation = new Evaluation(giftsAsEntered2025, in2025(changed("ny-negative-agi-medical", { itemCashGifts: "1" })));
    expect(evaluation.line("p1", "IT196.19").status).toBe("missing");
    expect(unhandled(evaluation)).toEqual([NEW_YORK]);
  });

  it("keeps the limit where it was at a positive AGI: $15,000 of gifts is 50% of $30,000, and $15,001 is over it", () => {
    const at = new Evaluation(giftsAsEntered2025, in2025(wagesAndGifts("ny-negative-agi-medical", "NY", "15000")));
    expect(at.line("p1", "IT196.19").status).toBe("complete");
    expect(unhandled(at)).toEqual([]);
    const over = new Evaluation(giftsAsEntered2025, in2025(wagesAndGifts("ny-negative-agi-medical", "NY", "15001")));
    expect(over.line("p1", "IT196.19").status).toBe("missing");
    expect(unhandled(over)).toEqual([NEW_YORK]);
  });
});

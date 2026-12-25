import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { loadRuleSet, neededBoxes } from "../../src/app/shared/engine/rules.ts";

// Asked boxes (SlipType.asked): a box the person enters that isn't printed on the slip, such as a W-2's box NQ (the part of
// box 1 that is a pension from a nonqualified plan). Needed on a slip whose `neededWith` box holds an amount other than
// 0: until it is entered, what reads it isn't worked out (0 is an answer, an empty box isn't); on any other slip, empty
// is 0.

const SLIP = {
  title: "R slip",
  about: "A test slip",
  boxes: { 1: "Gross", 11: "Plans", 15: "State", NQ: "Of box 1, a pension" },
  informational: [11],
  codes: { 15: ["CA", "NY"] },
  asked: { NQ: { help: "Box 11 usually shows it, in {year}", neededWith: 11, atMost: 1 } },
};

const year = (slip: Record<string, unknown>) => [
  {
    dir: "rules/xx/2025",
    files: [
      { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["X.wages"] } },
      {
        path: "rules/xx/2025/rules.yaml",
        data: {
          slips: { R: slip },
          lines: {
            "X.wages": { label: "Wages", formula: "sum(R.box1) - sum(R.boxNQ)" },
            "X.where": { label: "Of it, California's", formula: 'sumWhere(R.boxNQ, R.box15, "CA")' },
            "X.rounded": { label: "Of it, California's, rounded", formula: 'sumRoundedWhere(R.boxNQ, R.box15, "CA")' },
            "X.count": { label: "California's slips with it", formula: 'countWhere(R.boxNQ, R.box15, "CA")' },
            "X.min": { label: "Of it, at most each slip's box 1, California's", formula: 'sumMinWhere(R.boxNQ, R.box1, R.box15, "CA")' },
            "X.payers": { label: "Payers of it", formula: "countIssuers(R.boxNQ)" },
          },
        },
      },
    ],
  },
];
const compile = (slip: Record<string, unknown>) => loadRuleSet(compileRules(year(slip), () => "test"));

function input(boxes: Record<string, string>[]): EngineInput {
  return {
    year: 2025,
    people: [{ id: "a", name: "Alex", role: "self", birthDate: "1980-01-01", province: null }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { a: {} },
    slips: boxes.map((each, index) => ({ id: `r${index}`, person: "a", type: "R", issuer: `Payer ${index}`, boxes: each })),
  };
}

describe("asked boxes", () => {
  const rules = compile(SLIP);
  const type = rules.slips.get("R")!;

  it("keeps each with its help, with the year written in, and the boxes it is needed with and is at most", () => {
    expect(type.asked).toEqual({ NQ: { help: "Box 11 usually shows it, in 2025", neededWith: "11", atMost: "1" } });
    expect(neededBoxes(type, { 1: "9000", 11: "9000" })).toEqual(["NQ"]);
    expect(neededBoxes(type, { 1: "9000", 11: "9000", NQ: "0" })).toEqual([]);
    expect(neededBoxes(type, { 1: "9000", 11: "0" })).toEqual([]);
    expect(neededBoxes(type, { 1: "9000" })).toEqual([]);
    expect(neededBoxes(undefined, { 1: "9000", 11: "9000" })).toEqual([]);
    // As typed on a slip's form, before it is saved: separators, a point at the end, a box emptied again.
    expect(neededBoxes(type, { 1: "9,000", 11: "1,000" })).toEqual(["NQ"]);
    expect(neededBoxes(type, { 1: "9000", 11: "4000.", NQ: " " })).toEqual(["NQ"]);
    expect(neededBoxes(type, { 1: "9000", 11: "0.00", NQ: "" })).toEqual([]);
  });

  it("leaves what reads it missing while a slip needs it, and names it as the slip's box; empty on any other slip is 0", () => {
    const needed = new Evaluation(rules, input([{ 1: "9000", 11: "9000" }, { 1: "500" }]));
    expect(needed.line("a", "X.wages")).toEqual({ value: null, status: "missing" });
    expect(needed.result().people[0]!.missing).toEqual([{ question: "slips.r0.boxes.NQ", ask: "R from Payer 0: Of box 1, a pension" }]);

    const entered = new Evaluation(rules, input([{ 1: "9000", 11: "9000", NQ: "9000" }, { 1: "500" }]));
    expect(entered.line("a", "X.wages").value?.toString()).toBe("500");
    expect(entered.result().people[0]!.missing).toEqual([]);
    expect(new Evaluation(rules, input([{ 1: "9000", 11: "15000", NQ: "0" }])).line("a", "X.wages").value?.toString()).toBe("9000");
    expect(new Evaluation(rules, input([{ 1: "9000" }])).line("a", "X.wages")).toEqual({ value: expect.anything(), status: "complete" });
  });

  it("leaves what reads it by slip missing too, not added up from the slips that have it, while a slip needs it", () => {
    // The first slip still needs box NQ; the second has it: no reader may give the second's amount (or 0) as the total.
    const needed = new Evaluation(rules, input([{ 1: "9000", 11: "9000", 15: "CA" }, { 1: "1000", NQ: "1000", 15: "CA" }]));
    for (const id of ["X.where", "X.rounded", "X.count", "X.min", "X.payers"]) expect([id, needed.line("a", id)]).toEqual([id, { value: null, status: "missing" }]);

    const entered = new Evaluation(rules, input([{ 1: "9000", 11: "9000", NQ: "9000", 15: "CA" }, { 1: "1000", NQ: "1000", 15: "CA" }]));
    expect(["X.where", "X.rounded", "X.count", "X.min", "X.payers"].map((id) => entered.line("a", id).value?.toString())).toEqual(["10000", "10000", "2", "10000", "2"]);
  });

  it("checks each is an amount box, not informational, and is needed with and at most other amount boxes", () => {
    const bad = (asked: Record<string, unknown>, more: Record<string, unknown> = {}) => () => compile({ ...SLIP, ...more, asked });
    expect(bad({ NX: { help: "?" } })).toThrow("asked box NX must be one of its amount boxes, not informational");
    expect(bad({ 11: { help: "?" } })).toThrow("asked box 11 must be one of its amount boxes, not informational");
    expect(bad({ NQ: { help: "?", neededWith: 15 } })).toThrow("asked box NQ: 15 isn't another of its amount boxes");
    expect(bad({ NQ: { help: "?", atMost: "NQ" } })).toThrow("asked box NQ: NQ isn't another of its amount boxes");
    expect(bad({ NQ: { help: "?", atMost: 2 } })).toThrow("asked box NQ: 2 isn't another of its amount boxes");
  });
});

import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { askedShown, loadRuleSet, neededBoxes } from "../../src/app/shared/engine/rules.ts";

// Asked boxes (SlipType.asked): a box the person enters that isn't printed on the slip, such as a W-2's box NQ (the part of
// box 1 that is a pension from a nonqualified plan). Needed on a slip whose `neededWith` box holds an amount other than
// 0: until it is entered, what reads it isn't worked out (0 is an answer, an empty box isn't); on any other slip, empty
// is 0. An asked code box (a 1099-R's box CA5B, what it pays) is a choice of its codes, each with its words (`choices`):
// never needed, and left empty it matches no code. A slip's page shows one with `shownWith` only on a slip whose
// `shownWith` box holds an amount other than 0, and only where the return reads it: each return's result names the asked
// boxes it reads (`askedBoxes`).

const SLIP = {
  title: "R slip",
  about: "A test slip",
  boxes: { 1: "Gross", 11: "Plans", 15: "State", NQ: "Of box 1, a pension" },
  informational: [11],
  codes: { 15: ["CA", "NY"] },
  asked: { NQ: { help: "Box 11 usually shows it, in {year}", neededWith: 11, atMost: 1 } },
};

const year = (slip: Record<string, unknown>, more: Record<string, unknown> = {}, result = ["X.wages"]) => [
  {
    dir: "rules/xx/2025",
    files: [
      { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result } },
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
            ...more,
          },
        },
      },
    ],
  },
];
const compile = (slip: Record<string, unknown>, more?: Record<string, unknown>, result?: string[]) =>
  loadRuleSet(compileRules(year(slip, more, result), () => "test"));

function input(boxes: Record<string, string>[], province: string | null = null): EngineInput {
  return {
    year: 2025,
    people: [{ id: "a", name: "Alex", role: "self", birthDate: "1980-01-01", province }],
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

/** A slip with a box the person picks: what it pays, read only on a return in California (X.pension, X.none). */
const CHOICE_SLIP = {
  ...SLIP,
  boxes: { ...SLIP.boxes, PAY: "What it pays" },
  codes: { 15: ["CA", "NY"], PAY: ["PENSION", "NONE"] },
  asked: { ...SLIP.asked, PAY: { help: "The payer shows which", shownWith: 1, choices: { PENSION: "A pension for {year}", NONE: "None of these" } } },
};
const CHOICE_LINES = {
  "X.pension": { label: "Pensions, in California", formula: 'if(person.province == "CA", sumWhere(R.box1, R.boxPAY, "PENSION"), 0)' },
  "X.none": { label: "Slips that pay none of these, in California", formula: 'if(person.province == "CA", countWhere(R.box1, R.boxPAY, "NONE"), 0)' },
};

describe("asked code boxes", () => {
  const rules = compile(CHOICE_SLIP, CHOICE_LINES, ["X.wages", "X.pension", "X.none"]);
  const type = rules.slips.get("R")!;

  it("keeps each code's words, with the year written in, and the box it is shown with; never needed", () => {
    expect(type.asked.PAY).toEqual({ help: "The payer shows which", shownWith: "1", choices: { PENSION: "A pension for 2025", NONE: "None of these" } });
    expect(type.codes.PAY).toEqual(["PENSION", "NONE"]);
    expect(neededBoxes(type, { 1: "9000" })).toEqual([]);
  });

  it("is read only through its codes: left empty, a slip's box matches none of them", () => {
    const evaluation = new Evaluation(rules, input([{ 1: "9000", PAY: "PENSION" }, { 1: "500" }, { 1: "300", PAY: "NONE" }], "CA"));
    expect(evaluation.line("a", "X.pension")).toEqual({ value: expect.anything(), status: "complete" });
    expect(["X.wages", "X.pension", "X.none"].map((id) => evaluation.line("a", id).value?.toString())).toEqual(["9800", "9000", "1"]);
    // Why a line is what it is names the box, with the code in it on each slip that has one.
    const pay = evaluation.explain("a", "line.X.pension").inputs.find((each) => each.ref === "R.boxPAY");
    expect(pay).toMatchObject({ label: "R box PAY: What it pays", value: "PENSION, NONE", status: "complete" });
  });

  it("is named among the boxes a return reads only where a line read it, with no slip yet too", () => {
    const read = (boxes: Record<string, string>[], province: string) => new Evaluation(rules, input(boxes, province)).result().people[0]!.askedBoxes;
    expect(read([{ 1: "9000" }], "CA")).toEqual(["R.NQ", "R.PAY"]);
    expect(read([], "CA")).toEqual(["R.NQ", "R.PAY"]);
    expect(read([{ 1: "9000" }], "NY")).toEqual(["R.NQ"]);
  });

  it("is shown on a slip whose shownWith box has an amount other than 0, or that holds a choice, where the return reads it; another asked box always", () => {
    const read = ["R.NQ", "R.PAY"];
    expect(askedShown(type, "PAY", { 1: "9000" }, read)).toBe(true);
    // As typed on a slip's form: separators, a point at the end.
    expect(askedShown(type, "PAY", { 1: "9,000." }, read)).toBe(true);
    expect(askedShown(type, "PAY", { 1: "0.00" }, read)).toBe(false);
    expect(askedShown(type, "PAY", {}, read)).toBe(false);
    expect(askedShown(type, "PAY", { 1: "9000" }, ["R.NQ"])).toBe(false);
    // A choice already made stays shown, so it can be changed: it may still refuse the return with nothing in box 1.
    expect(askedShown(type, "PAY", { 1: "0.00", PAY: "PENSION" }, read)).toBe(true);
    expect(askedShown(type, "PAY", { PAY: "NONE" }, read)).toBe(true);
    expect(askedShown(type, "PAY", { PAY: "PENSION" }, ["R.NQ"])).toBe(false);
    expect(askedShown(type, "NQ", {}, [])).toBe(true);
  });

  it("checks a code box gives the words of each of its codes, and only those, and is never needed or capped", () => {
    const bad = (asked: Record<string, unknown>) => () => compile({ ...CHOICE_SLIP, asked });
    const words = { PENSION: "A pension", NONE: "None of these" };
    const each = "asked code box PAY gives the words of each of its codes, and only those, in choices";
    expect(bad({ PAY: { help: "?" } })).toThrow(each);
    expect(bad({ PAY: { help: "?", choices: { PENSION: "A pension" } } })).toThrow(each);
    expect(bad({ PAY: { help: "?", choices: { ...words, OTHER: "Another" } } })).toThrow(each);
    expect(bad({ PAY: { help: "?", choices: words, neededWith: 1 } })).toThrow("asked code box PAY is never needed or capped: left empty, it matches no code");
    expect(bad({ NQ: { help: "?", choices: words } })).toThrow("asked box NQ has choices, so it is a code box: give it its codes");
    expect(bad({ PAY: { help: "?", choices: words, shownWith: 15 } })).toThrow("asked box PAY: shownWith 15 isn't another of its amount boxes");
    expect(bad({ PAY: { help: "?", choices: words, shownWith: "PAY" } })).toThrow("asked box PAY: shownWith PAY isn't another of its amount boxes");
  });
});

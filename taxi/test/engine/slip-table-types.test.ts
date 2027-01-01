import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { EngineError } from "../../src/app/shared/engine/errors.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";

// A table of slips of several types, each with its own boxes (Georgia's Form 500 income statements A to F, SUG-12347
// §3 and O1): a W-2 or a 1099 with Georgia tax withheld, each in a column, its WITHHOLDING TYPE ticked, its Georgia
// income and tax in the column's boxes one digit to a box, in whole dollars. A W-2 names the state in box 15, a 1099-DIV
// in box 14; a 1099-R's Georgia income is its box 16, or its box 1 when that is blank. Fictional slip types stand in.

const CENTRES = (x: number) => [x, x + 14.5, x + 37.5, x + 52, x + 66.5, x + 89.5, x + 104, x + 118.5];
const LAYOUT = {
  sha256: "a".repeat(64),
  pages: 1,
  rows: {},
  ticks: Object.fromEntries([1, 2].flatMap((column) => [[`w2@${column}`, [1, 100, 700 - 100 * column]], [`f1099@${column}`, [1, 140, 700 - 100 * column]]])),
  digitCells: Object.fromEntries(
    [1, 2].flatMap((column) => [
      [`income@${column}`, [1, 680 - 100 * column, CENTRES(300)]],
      [`tax@${column}`, [1, 660 - 100 * column, CENTRES(300)]],
    ]),
  ),
};

const year = (slips: object) => [
  {
    dir: "rules/xx/2025",
    files: [
      { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["X.joint"] } },
      {
        path: "rules/xx/2025/rules.yaml",
        data: {
          slips: {
            W: { title: "W slip", about: "A test wage slip", boxes: { 15: "State", 16: "State wages", 17: "State tax" }, codes: { 15: ["GA", "NY"] } },
            R: { title: "R slip", about: "A test pension slip", boxes: { 1: "Gross", 14: "State tax", 15: "State", 16: "State distribution" }, codes: { 15: ["GA", "NY"] } },
            D: { title: "D slip", about: "A test dividend slip", boxes: { "1A": "Dividends", 14: "State", 16: "State tax" }, codes: { 14: ["GA", "NY"] } },
          },
          lines: { "X.joint": { label: "Joint", formula: 'if(family.filingStatus == "joint", 1, 0)' } },
          forms: { F1: { title: "F", url: "https://example.com/f.pdf", applies: "true", wholeDollars: true, sign: "minus", fields: {}, slips } },
          formLayout: { F1: LAYOUT },
        },
      },
    ],
  },
];
const compile = (slips: object) => loadRuleSet(compileRules(year(slips), () => "test"));

function input(joint: boolean, slips: { person: string; type: string; issuer: string; boxes: Record<string, string> }[]): EngineInput {
  return {
    year: 2025,
    people: [
      { id: "a", name: "Alex Ray", role: "self", birthDate: "1980-01-01", province: null },
      ...(joint ? [{ id: "b", name: "Sam Ray", role: "spouse" as const, birthDate: "1981-01-01", province: null }] : []),
    ],
    family: { maritalStatus: joint ? "married" : "single", ...(joint ? { filingStatus: "joint" as const } : {}), dependants: [] },
    answers: { a: {}, ...(joint ? { b: {} } : {}) },
    slips: slips.map((slip, index) => ({ id: `s${index}`, ...slip })),
  };
}

const TABLE = {
  type: ["W", "R", "D"],
  which: [
    { box: "15", is: ["GA"], types: ["W", "R"] },
    { box: "14", is: ["GA"], types: ["D"] },
  ],
  spouse: "line.X.joint == 1",
  columns: 2,
  fields: {
    w2: { tick: true, types: ["W"] },
    f1099: { tick: true, types: ["R", "D"] },
    income: { box: "16", types: ["W"] },
    incomeR: { box: ["16", "1"], types: ["R"], place: "income" },
    incomeD: { box: "1A", types: ["D"], place: "income" },
    tax: { box: "17", types: ["W"] },
    taxR: { box: "14", types: ["R"], place: "tax" },
    taxD: { box: "16", types: ["D"], place: "tax" },
  },
};

/** Form 1 filled in for the return with these slips. */
function filled(slips: Parameters<typeof input>[1], joint = true, table: object = TABLE) {
  const rules = compile(table);
  const evaluation = new Evaluation(rules, input(joint, slips));
  return fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"))[0]!;
}

describe("a table of slips of several types, each with its own boxes", () => {
  it("compiles each field for its types at its place, a list of boxes, a tick, and amounts in boxes one digit to a box", () => {
    const table = compile(TABLE).forms.get("F1")!.slips!;
    expect(table.which).toEqual([
      { box: "15", is: ["GA"], not: false, types: ["W", "R"] },
      { box: "14", is: ["GA"], not: false, types: ["D"] },
    ]);
    expect(table.fields.filter((field) => field.column === 2).map(({ key, kind, types }) => [key, kind, types])).toEqual([
      ["w2@2", "tick", ["W"]],
      ["f1099@2", "tick", ["R", "D"]],
      ["income@2", "amount", ["W"]],
      ["income@2", "amount", ["R"]],
      ["income@2", "amount", ["D"]],
      ["tax@2", "amount", ["W"]],
      ["tax@2", "amount", ["R"]],
      ["tax@2", "amount", ["D"]],
    ]);
    expect(table.fields.find((field) => field.key === "income@1" && field.types?.includes("R"))).toMatchObject({ box: "16", orElse: ["1"], digitCells: { dollars: CENTRES(300) } });
  });

  it("fills a column for each slip with Georgia tax withheld, its type ticked and its amounts in whole dollars, the spouse's after", () => {
    const form = filled([
      { person: "b", type: "W", issuer: "City", boxes: { 15: "GA", 16: "60000", 17: "2400" } },
      { person: "a", type: "D", issuer: "New York Fund", boxes: { "1A": "900", 14: "NY", 16: "40" } },
      { person: "a", type: "R", issuer: "State Pension", boxes: { 1: "30000", 14: "900.49", 15: "GA" } },
    ]);
    expect(form.marks.map(({ kind, key }) => [kind, key])).toEqual([
      ["tick", "f1099@1"],
      ["tick", "w2@2"],
    ]);
    const at = (key: string) => form.amounts.filter((amount) => amount.key === key).map((amount) => [amount.value.toString(), amount.digitCells?.dollars.length]);
    // The pension's box 16 is blank: its box 1. Its tax is rounded to the dollar.
    expect([at("income@1"), at("tax@1")]).toEqual([[["30000", 8]], [["900", 8]]]);
    expect([at("income@2"), at("tax@2")]).toEqual([[["60000", 8]], [["2400", 8]]]);
    // The New York dividends aren't Georgia's.
    expect(form.slipsLeft).toEqual([]);
  });

  it("takes a dividend slip by its own box, and names the slips it has no room for", () => {
    const form = filled([
      { person: "a", type: "D", issuer: "Peach Fund", boxes: { "1A": "2000.50", 14: "GA", 16: "100" } },
      { person: "a", type: "W", issuer: "Acme", boxes: { 15: "GA", 16: "40000", 17: "1200" } },
      { person: "b", type: "W", issuer: "City", boxes: { 15: "GA", 16: "60000", 17: "2400" } },
    ]);
    expect(form.amounts.filter((amount) => amount.key === "income@1").map((amount) => amount.value)).toEqual([Dec.from("2001")]);
    expect(form.slipsLeft).toEqual(["W from City"]);
  });

  it("refuses a slip's amount with more digits than its boxes", () => {
    let refused: EngineError | undefined;
    try {
      filled([{ person: "a", type: "W", issuer: "Acme", boxes: { 15: "GA", 16: "123456789", 17: "1200" } }]);
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      refused = error;
    }
    expect([refused?.code, refused?.message]).toEqual(["unprintable", "Taxi can't print F: its line income is 123456789, with 9 digits of dollars, and the form has 8 boxes for them."]);
  });

  it("refuses a field or a condition for a type the table doesn't take, and a box one of its types hasn't", () => {
    expect(() => compile({ ...TABLE, fields: { ...TABLE.fields, taxX: { box: "16", types: ["X"], place: "tax" } } })).toThrow(/The table takes no slips of type X/);
    expect(() => compile({ ...TABLE, which: [{ box: "15", is: ["GA"], types: ["W", "X"] }, TABLE.which[1]] })).toThrow(/The table takes no slips of type X/);
    expect(() => compile({ ...TABLE, fields: { ...TABLE.fields, incomeD: { box: ["1A", "2"], types: ["D"], place: "income" } } })).toThrow(/D has no box 2/);
    // Boxes measured one by one are listed left to right, and hold whole dollars.
    const reversed = { ...LAYOUT, digitCells: { ...LAYOUT.digitCells, "income@1": [1, 580, [400, 380, 360]] } };
    const yearWith = (layout: object) => {
      const files = year(TABLE);
      (files[0]!.files[1]!.data as { formLayout: object }).formLayout = { F1: layout };
      return files;
    };
    expect(() => compileRules(yearWith(reversed), () => "test")).toThrow("Row income@1's cells aren't listed from left to right (form-layout.yaml)");
    const cents = { ...LAYOUT, digitCells: { ...LAYOUT.digitCells, "income@1": [1, 580, [300, 314.5], [330, 344.5]] } };
    expect(() => compileRules(yearWith(cents), () => "test")).toThrow(/income@1 has boxes measured one by one: a slip's amount goes in them in whole dollars/);
    // A condition without its types is checked against every type, as before: box 14 of W holds no code.
    expect(() => compile({ ...TABLE, which: [{ box: "15", is: ["GA"], types: ["W", "R"] }, { box: "14", is: ["GA"] }] })).toThrow(/Box 14 of W doesn't hold a code/);
  });
});

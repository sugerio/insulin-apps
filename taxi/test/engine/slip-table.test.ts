import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { NY_RECORDS, nySlipsReturn } from "../support/ny-slips.ts";

// A form's table of slips (New York's Form IT-2 and IT-1099-R): each of the return's slips of a type in a column of the
// form, the spouse's after the person's on a joint return, with the boxes the form asks for.

const LAYOUT = {
  sha256: "a".repeat(64),
  pages: 1,
  rows: { "gross@1": [1, 300, 700], "gross@2": [1, 300, 600], "ours@1": [1, 400, 700], "ours@2": [1, 400, 600] },
  plain: [],
  text: { "payer@1": [1, 40, 700, 100], "payer@2": [1, 40, 600, 100], "state@1": [1, 200, 700, 30], "state@2": [1, 200, 600, 30] },
};

const year = (slips: object, form: object = {}) => [
  {
    dir: "rules/xx/2025",
    files: [
      { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["X.joint"] } },
      {
        path: "rules/xx/2025/rules.yaml",
        data: {
          slips: {
            R: { title: "R slip", about: "A test slip", boxes: { 1: "Gross", 2: "State tax", 7: "Code", 15: "State" }, codes: { 7: [1, 7, "G"], 15: ["NY", "NJ"] } },
            S: { title: "S slip", about: "Another test slip", boxes: { 1: "Gross", 2: "State tax", 15: "State" }, codes: { 15: ["NY", "NJ"] } },
          },
          lines: { "X.joint": { label: "Joint", formula: 'if(family.filingStatus == "joint", 1, 0)' } },
          forms: { F1: { title: "F", url: "https://example.com/f.pdf", applies: "true", fields: {}, slips, ...form } },
          formLayout: { F1: LAYOUT },
        },
      },
    ],
  },
];
const compile = (slips: object, form: object = {}) => loadRuleSet(compileRules(year(slips, form), () => "test"));

function input(joint: boolean, slips: { person: string; type?: string; issuer: string; boxes: Record<string, string> }[]): EngineInput {
  return {
    year: 2025,
    people: [
      { id: "a", name: "Alex Ray", role: "self", birthDate: "1980-01-01", province: null },
      ...(joint ? [{ id: "b", name: "Sam Ray", role: "spouse" as const, birthDate: "1981-01-01", province: null }] : []),
    ],
    family: { maritalStatus: joint ? "married" : "single", ...(joint ? { filingStatus: "joint" as const } : {}), dependants: [] },
    answers: { a: {}, ...(joint ? { b: {} } : {}) },
    slips: slips.map((slip, index) => ({ id: `s${index}`, type: "R", ...slip })),
  };
}

const TABLE = {
  type: ["R", "S"],
  which: { box: "15", is: ["NY"] },
  spouse: "line.X.joint == 1",
  columns: 2,
  fields: {
    payer: { issuer: true },
    gross: { box: "1" },
    state: { box: "15" },
    ours: { box: "2", if: { box: "15", is: ["NY"] } },
  },
};

describe("a table of slips", () => {
  it("places each field once per column, an amount on a row and a code or the issuer in a text box", () => {
    const table = compile(TABLE).forms.get("F1")!.slips!;
    expect([table.types, table.which, table.columns, table.spouseText]).toEqual([["R", "S"], [{ box: "15", is: ["NY"], not: false }], 2, "line.X.joint == 1"]);
    expect(table.fields.filter((field) => field.column === 2).map(({ key, kind }) => [key, kind])).toEqual([
      ["payer@2", "text"],
      ["gross@2", "amount"],
      ["state@2", "text"],
      ["ours@2", "amount"],
    ]);
  });

  it("fills a column for each of the return's slips the table takes, the spouse's after the person's, and names the others", () => {
    const rules = compile(TABLE);
    const evaluation = new Evaluation(
      rules,
      input(true, [
        { person: "b", issuer: "Spouse Payer", boxes: { 1: "300", 2: "30", 15: "NY" } },
        { person: "a", issuer: "Jersey Payer", boxes: { 1: "900", 2: "90", 15: "NJ" } },
        { person: "a", type: "S", issuer: "First Payer", boxes: { 1: "100", 15: "NY" } },
        { person: "a", issuer: "Second Payer", boxes: { 1: "200", 2: "20", 15: "NY" } },
      ]),
    );
    const [form] = fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"));
    const text = (key: string) => form!.marks.flatMap((mark) => (mark.key === key && mark.kind === "text" ? [mark.text] : []))[0];
    const amount = (key: string) => form!.amounts.find((each) => each.key === key)?.value.toString();
    // The New Jersey slip isn't one the table takes; the person's two come first, so the spouse's has no room.
    expect([text("payer@1"), amount("gross@1"), amount("ours@1")]).toEqual(["First Payer", "100", undefined]);
    expect([text("payer@2"), amount("gross@2"), amount("ours@2")]).toEqual(["Second Payer", "200", "20"]);
    expect(text("state@2")).toBe("NY");
    expect(form!.slipsLeft).toEqual(["R from Spouse Payer"]);
    // Filing separately, the spouse's slips aren't on the person's form.
    const single = new Evaluation(rules, input(false, [{ person: "a", issuer: "Only Payer", boxes: { 1: "100", 2: "10", 15: "NY" } }]));
    expect(fillForms(rules, single, "a", personalFacts(single.input, "a"))[0]!.slipsLeft).toEqual([]);
  });

  it("takes the slips that meet any of its conditions, when it has a list of them (Form IT-1099-R's New York State or local tax)", () => {
    // R's box 7 holds 1, 7 or G (S has no box 7): a list takes a New York slip, and one with code G whatever its state.
    const rules = compile({ ...TABLE, type: "R", which: [{ box: "15", is: ["NY"] }, { box: "7", is: ["G"] }] });
    expect(rules.forms.get("F1")!.slips!.which).toEqual([
      { box: "15", is: ["NY"], not: false },
      { box: "7", is: ["G"], not: false },
    ]);
    const evaluation = new Evaluation(
      rules,
      input(false, [
        { person: "a", issuer: "Jersey Payer", boxes: { 1: "900", 7: "7", 15: "NJ" } },
        { person: "a", issuer: "Rollover Payer", boxes: { 1: "400", 7: "G", 15: "NJ" } },
        { person: "a", issuer: "Empire Payer", boxes: { 1: "100", 2: "10", 7: "7", 15: "NY" } },
      ]),
    );
    const [form] = fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"));
    const texts = form!.marks.flatMap((mark) => (mark.kind === "text" && mark.key.startsWith("payer@") ? [mark.text] : []));
    expect(texts).toEqual(["Rollover Payer", "Empire Payer"]);
    expect(form!.slipsLeft).toEqual([]);
    // A list holds two conditions or more; each code is checked as a single condition's is.
    expect(() => compile({ ...TABLE, which: [{ box: "15", is: ["NY"] }] })).toThrow(/slips\.which/);
    expect(() => compile({ ...TABLE, type: "R", which: [{ box: "15", is: ["NY"] }, { box: "7", is: ["X"] }] })).toThrow(/Box 7 of R has no code X/);
  });

  it("writes the form's own words in a text box beside a slip that has an amount in the box they go with (Form IT-2's code W)", () => {
    const rules = compile({ ...TABLE, fields: { ...TABLE.fields, state: { write: "W", with: "2" } } });
    const evaluation = new Evaluation(
      rules,
      input(false, [
        { person: "a", issuer: "First Payer", boxes: { 1: "100", 2: "0", 15: "NY" } },
        { person: "a", issuer: "Second Payer", boxes: { 1: "200", 2: "20", 15: "NY" } },
      ]),
    );
    const [form] = fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"));
    expect(form!.marks.flatMap((mark) => (mark.kind === "text" && mark.key.startsWith("state@") ? [[mark.key, mark.text]] : []))).toEqual([["state@2", "W"]]);
    // Only in a text box, and only beside an amount box of every slip type the table takes.
    expect(() => compile({ ...TABLE, fields: { gross: { write: "W", with: "2" } } })).toThrow(/The words W go in a text box/);
    expect(() => compile({ ...TABLE, fields: { state: { write: "W", with: "15" } } })).toThrow(/R has no amount box 15/);
  });

  it("writes a slip's amounts to the cent, or in whole dollars on a whole-dollar form: under 50 cents dropped, 50 to 99 cents up", () => {
    const slips = [
      { person: "a", issuer: "First Payer", boxes: { 1: "100.49", 2: "0.40", 15: "NY" } },
      { person: "a", issuer: "Second Payer", boxes: { 1: "200.50", 2: "20.99", 15: "NY" } },
    ];
    const written = (form: object) => {
      const rules = compile(TABLE, form);
      const evaluation = new Evaluation(rules, input(false, slips));
      const [filled] = fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"));
      const amounts = ["gross@1", "ours@1", "gross@2", "ours@2"].map((key) => filled!.amounts.find((each) => each.key === key)?.value.toString());
      const texts = filled!.marks.flatMap((mark) => (mark.kind === "text" ? [[mark.key, mark.text]] : []));
      return { amounts, texts };
    };
    expect(written({}).amounts).toEqual(["100.49", "0.4", "200.5", "20.99"]);
    // An amount that rounds to nothing is left blank, as a zero is; the texts are written as typed.
    const whole = written({ wholeDollars: true });
    expect(whole.amounts).toEqual(["100", undefined, "201", "21"]);
    expect(whole.texts).toEqual(written({}).texts);
    expect(whole.texts).toEqual([
      ["payer@1", "First Payer"],
      ["state@1", "NY"],
      ["payer@2", "Second Payer"],
      ["state@2", "NY"],
    ]);
  });

  it("refuses a box the slip hasn't, an amount in a text box, a code on an amount row, the issuer as an amount and a code the box can't hold", () => {
    const withField = (field: object, extra: object = {}) => compile({ ...TABLE, ...extra, fields: { gross: field } });
    expect(() => withField({ box: "9" })).toThrow(/R has no box 9/);
    expect(() => compile({ ...TABLE, fields: { payer: { box: "1" } } })).toThrow(/holds an amount: write it in an amount row/);
    expect(() => withField({ box: "15" })).toThrow(/holds a code: write it in a text box/);
    expect(() => withField({ issuer: true })).toThrow(/The issuer's name goes in a text box/);
    expect(() => withField({ box: "1", if: { box: "15", is: ["CA"] } })).toThrow(/Box 15 of R has no code CA/);
    expect(() => withField({ box: "1" }, { which: { box: "1", is: ["NY"] } })).toThrow(/Box 1 of R doesn't hold a code/);
    expect(() => withField({ box: "1" }, { type: "T" })).toThrow(/No slip type T/);
  });
});

describe("New York's 2025 Forms IT-2 and IT-1099-R", () => {
  const rules = rulesFor("us", 2025)!;
  const evaluation = new Evaluation(rules, nySlipsReturn());
  const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: true }));
  const form = (id: string) => filled.find((each) => each.form.id === id)!;

  for (const [id, records] of [
    ["IT2", "Form IT-2's two W-2 records"],
    ["IT1099R", "Form IT-1099-R's three records"],
  ] as const) {
    it(`fills ${records} in whole dollars, as New York asks, the spouse's after the person's, with the texts as typed`, () => {
      const printed = form(id);
      expect(printed.form.wholeDollars).toBe(true);
      expect(Object.fromEntries(printed.amounts.map((each) => [each.key, each.value.toString()]))).toEqual(NY_RECORDS[id].amounts);
      expect(Object.fromEntries(printed.marks.flatMap((mark) => (mark.kind === "text" ? [[mark.key, mark.text]] : [])))).toEqual(NY_RECORDS[id].texts);
      expect(printed.slipsLeft).toEqual([]);
    });
  }

  it("puts each amount at its row of the layout, Form IT-1099-R's third record on page 2", () => {
    expect(form("IT1099R").amounts.filter((each) => each.key.endsWith("@3")).map((each) => each.page)).toEqual([2, 2, 2, 2]);
    for (const id of ["IT2", "IT1099R"]) {
      for (const amount of form(id).amounts) {
        const place = form(id).form.slips!.fields.find((field) => field.key === amount.key)!;
        expect([amount.page, amount.x, amount.y, amount.plain]).toEqual([place.page, place.x, place.y, true]);
      }
    }
  });

  it("totals those whole-dollar entries on Form IT-201, lines 72 and 73, not the slips' amounts with their cents", () => {
    const at = (key: string) => form("IT201").amounts.find((each) => each.key === key)?.value.toString();
    // 2401 + 1201 + 480 + 321, where the slips' 4401.67 would round to 4402; New York City's 600 + 300, not 900.89's 901.
    expect([at("72"), at("73")]).toEqual(["4403", "900"]);
  });
});

describe("New York's IT-201, lines 72 to 74, and the IT-2 and IT-1099-R records sent with it", () => {
  const rules = rulesFor("us", 2025)!;
  const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2025/${name}.json`), "utf8")) as { input: EngineInput }).input;
  // Each form's boxes for the state's tax, and the local tax with the box naming its place.
  const BOXES = { IT2: { state: "17a", local: "19a", place: "20a" }, IT1099R: { state: "12a", local: "15a", place: "locality" } } as const;

  /**
   * Lines 72 to 74 on the IT-201 printed, and the entries each takes from every record of IT-2 and IT-1099-R: on the
   * forms printed, and on each other copy the worksheet asks for, filled in the same way with the slips left.
   */
  function records(input: EngineInput) {
    const fill = (each: EngineInput) => {
      const evaluation = new Evaluation(rules, each);
      return fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: each.family.filingStatus === "joint" }));
    };
    const filled = fill(input);
    const at = (key: string) => filled.find((each) => each.form.id === "IT201")!.amounts.find((each) => each.key === key)?.value.toString() ?? "0";
    const entries: Record<"72" | "73" | "74", string[]> = { 72: [], 73: [], 74: [] };
    for (const id of ["IT2", "IT1099R"] as const) {
      let copy = filled.find((each) => each.form.id === id);
      for (let copies = 0; copy && copies < 5; copies++) {
        const printed = copy;
        const text = (key: string) => printed.marks.flatMap((mark) => (mark.kind === "text" && mark.key === key ? [mark.text] : []))[0];
        for (const amount of printed.amounts) {
          const [box, column] = amount.key.split("@") as [string, string];
          const place = text(`${BOXES[id].place}@${column}`);
          if (box === BOXES[id].state) entries[72].push(amount.value.toString());
          if (box === BOXES[id].local && place === "NYC") entries[73].push(amount.value.toString());
          if (box === BOXES[id].local && place === "YONKERS") entries[74].push(amount.value.toString());
        }
        const left = input.slips.filter((slip) => printed.slipsLeft.includes(`${rules.slips.get(slip.type)!.name} from ${slip.issuer}`));
        copy = left.length === 0 ? undefined : fill({ ...input, slips: left }).find((each) => each.form.id === id);
      }
    }
    const total = (amounts: string[]) => String(amounts.reduce((sum, amount) => sum + Number(amount), 0));
    return { lines: [at("72"), at("73"), at("74")], entries, totals: [total(entries[72]), total(entries[73]), total(entries[74])] };
  }

  it("adds up, on a joint New York City return: the third W-2's record on another copy of IT-2, the spouse's 1099-R on IT-1099-R", () => {
    const joint = records(golden("ny-withholding-joint-nyc-records"));
    expect(joint.entries).toEqual({ 72: ["2401", "301", "1201", "401"], 73: ["1501", "201", "801", "251"], 74: [] });
    expect(joint.lines).toEqual(["4304", "2754", "0"]);
    expect(joint.totals).toEqual(joint.lines);
  });

  it("adds up on a Yonkers return, with a W-2 and an IRA's 1099-R", () => {
    const yonkers = records(golden("ny-withholding-yonkers-retiree"));
    expect(yonkers.entries).toEqual({ 72: ["2200", "1500"], 73: [], 74: ["361", "241"] });
    expect(yonkers.lines).toEqual(["3700", "0", "602"]);
    expect(yonkers.totals).toEqual(yonkers.lines);
  });

  it("adds up on the joint return whose slips have cents in every place", () => {
    const rivera = records(nySlipsReturn());
    expect(rivera.totals).toEqual(rivera.lines);
    expect(rivera.lines).toEqual(["4403", "900", "0"]);
  });
});

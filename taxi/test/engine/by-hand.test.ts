import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { byHandKey, byHandList, byHandSheet, byHandWhere, byHandWrite } from "../../src/app/shared/engine/by-hand.ts";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { RuleError } from "../../src/app/shared/engine/errors.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { agencyOnSite, isRevenuQuebec, loadRuleSet, type FormSpec } from "../../src/app/shared/engine/rules.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";

// The list of what to copy by hand onto Revenu Québec's forms (engine/by-hand.ts), on a synthetic Revenu Québec form:
// every kind of entry fillForms places (an amount, a negative one, a zero line, a count, a date, a tick, a long text, a
// column, a line printed twice on its page, a table's entries), what a condition and a default answer leave out, and
// the guard that no Revenu Québec form is ever drawn on, in any year.

const hash = (text: string) => `h${text.length}`;
const RQ = "https://www.revenuquebec.ca/documents/en/formulaires/tp/2025-12/Q-V.pdf";
const RQ_FR = "https://www.revenuquebec.ca/documents/fr/formulaires/tp/2025-12/Q.pdf";

const FIELDS = {
  "10": "answer.amount",
  "11": { value: "answer.amount", when: "answer.moved" },
  "12": { value: "0", zero: true },
  "13": { count: "3" },
  "20@1": "answer.amount",
  "20@2": "answer.amount * 2",
  "30": "1",
  "30#2": "2",
  birth: { text: "birthDate" },
  alone: { tick: "answer.alone" },
  note: { write: "A text much too long for its narrow box on the form, listed whole" },
};
const BY_HAND = {
  boxes: {
    birth: { en: "line 4, date of birth (year, month, day)", fr: "ligne 4, date de naissance (année, mois, jour)" },
    alone: { en: "line 5, you lived alone", fr: "ligne 5, vous viviez seul(e)" },
    note: { en: "line 6, a note", fr: "ligne 6, une note" },
  },
  columns: { "1": { en: "You", fr: "Vous" }, "2": { en: "Your spouse", fr: "Votre conjoint(e)" } },
};
const LAYOUT = (sha: string, page2 = 2) => ({
  sha256: sha.repeat(64),
  pages: 2,
  rows: { "10": [1, 552, 700], "11": [1, 552, 680], "12": [1, 552, 660], "13": [1, 552, 640], "20": [page2, 552, 700], "30": [2, 552, 600], "30#2": [2, 552, 400] },
  columns: { "20": [300, 552] },
  combs: { birth: [1, 100, 750, 12] },
  ticks: { alone: [1, 500, 720] },
  text: { note: [1, 32, 591, 40] },
});

/** A year with one form, Q, published at `url` (and in French), placed by its layouts. */
function compile(form: Record<string, unknown> = {}, url = RQ) {
  return compileRules(
    [
      {
        dir: "rules/xx/2025",
        files: [
          { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"] } },
          {
            path: "rules/xx/2025/rules.yaml",
            data: {
              lines: { "R.net": { label: "Net", formula: "answer.amount" } },
              questions: {
                amount: { type: "money", ask: "Amount", default: 0 },
                moved: { type: "boolean", ask: "Moved", default: false },
                alone: { type: "boolean", ask: "Alone", default: true },
              },
              forms: {
                Q: { title: "Schedule Q, Test (Revenu Québec)", url, french: { title: "Annexe Q, Essai (Revenu Québec)", url: url === RQ ? RQ_FR : `${url}?fr` }, applies: "true", byHand: BY_HAND, fields: FIELDS, ...form },
              },
              formLayout: { Q: LAYOUT("a"), "Q-fr": LAYOUT("b", 1) },
            },
          },
        ],
      },
    ],
    hash,
  );
}

function listOf(answers: Record<string, string | boolean>, language: "en" | "fr" = "en") {
  const rules = loadRuleSet(compile());
  const input: EngineInput = {
    year: 2025,
    people: [{ id: "a", name: "Alex Ray", role: "self", birthDate: "1980-01-31", province: null }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { a: answers },
    slips: [],
  };
  const evaluation = new Evaluation(rules, input);
  return byHandList(fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"), language));
}

describe("the list of a form copied by hand", () => {
  it("names a key's line, its column or its box", () => {
    expect(byHandKey("199")).toEqual({ line: "199" });
    expect(byHandKey("377.1")).toEqual({ line: "377.1" });
    expect(byHandKey("p3:199")).toEqual({ line: "199" });
    expect(byHandKey("p2:64#2")).toEqual({ line: "64" });
    expect(byHandKey("p2:64@1")).toEqual({ line: "64", column: "1" });
    expect(byHandKey("1@2")).toEqual({ line: "1", column: "2" });
    expect(byHandKey("spouseYes")).toEqual({ box: "spouseYes" });
    expect(byHandKey("firstName@3")).toEqual({ box: "firstName", column: "3" });
    expect(byHandKey("a b")).toBeNull();
  });

  it("lists every entry, in the form's order, with where it goes and what to write", () => {
    const [form] = listOf({ amount: "-1234.5", alone: false });
    expect(form!.form.id).toBe("Q");
    expect(form!.rows.map((row) => [byHandWhere(row, "en"), byHandWrite(row, "en")])).toEqual([
      ["Page 1, line 4, date of birth (year, month, day)", "1980 01 31"],
      ["Page 1, line 10", "-1,234.50"],
      // Line 11 is behind a condition that is no; the zero line is listed at 0.00, as the form asks for it.
      ["Page 1, line 12", "0.00"],
      ["Page 1, line 13", "3"],
      ["Page 1, line 6, a note", "A text much too long for its narrow box on the form, listed whole"],
      ['Page 2, line 20, column "You"', "-1,234.50"],
      ['Page 2, line 20, column "Your spouse"', "-2,469.00"],
      ["Page 2, line 30 (the first on the page)", "1.00"],
      ["Page 2, line 30 (the second on the page)", "2.00"],
    ]);
  });

  it("lists a line behind a condition once it is yes, and a tick only from the person's own answer", () => {
    // `alone` is yes by default: a usual answer standing in for the person's writes no tick.
    expect(listOf({ amount: "10" })[0]!.rows.map((row) => row.key)).not.toContain("alone");
    const rows = listOf({ amount: "10", moved: true, alone: true })[0]!.rows;
    expect(rows.find((row) => row.key === "11")).toMatchObject({ line: "11", write: "10.00" });
    const alone = rows.find((row) => row.key === "alone")!;
    expect([byHandWhere(alone, "en"), byHandWrite(alone, "en")]).toEqual(["Page 1, line 5, you lived alone", "Tick the box"]);
  });

  it("lists the French version in French: its title, its pages, its words and amounts written the French way", () => {
    const [form] = listOf({ amount: "-1234.5", alone: true }, "fr");
    expect(form!.form.title).toBe("Annexe Q, Essai (Revenu Québec)");
    const rows = form!.rows.map((row) => [byHandWhere(row, "fr"), byHandWrite(row, "fr")]);
    expect(rows).toContainEqual(["Page 1, ligne 10", "-1 234,50"]);
    // On the French version, line 20 is on page 1.
    expect(rows).toContainEqual(["Page 1, ligne 20, colonne « Votre conjoint(e) »", "-2 469,00"]);
    expect(rows).toContainEqual(["Page 1, ligne 5, vous viviez seul(e)", "Cochez la case"]);
    expect(rows).toContainEqual(["Page 2, ligne 30 (la 2e sur la page)", "2,00"]);
    const sheet = byHandSheet([form!], { name: "Alex Ray", year: 2025, language: "fr" });
    expect(sheet.title).toBe("Alex Ray : vos formulaires 2025 de Revenu Québec, à remplir à la main");
    expect(sheet.sections[0]!.heading).toBe("Annexe Q, Essai (Revenu Québec)");
    expect(sheet.sections[0]!.rows[0]!.text).toBe(`Formulaire vierge à imprimer : ${RQ_FR}`);
    expect(sheet.intro.join(" ")).toMatch(/logiciel autorisé par Revenu Québec/);
  });

  it("writes a plain box's amount, a ratio, a ratio with all its places and a whole-dollar amount as the form drew them", () => {
    const spec = loadRuleSet(compile()).forms.get("Q")!;
    const entry = (key: string, value: string, more: object = {}) => ({ key, page: 1, x: 552, y: 700 - Number(key), value: Dec.from(value), ...more });
    const amounts = [entry("10", "-1234.5", { plain: true }), entry("11", "0.4286", { plain: true, decimals: 4 }), entry("12", "1", { plain: true, decimals: 4, fixed: true }), entry("13", "-0.5", { plain: true, decimals: 2 })];
    const written = (language: "en" | "fr", form = spec) =>
      byHandList([{ form, language, amounts, marks: [], left: [], slipsLeft: [] }])[0]!.rows.map((row) => row.write);
    expect(written("en")).toEqual(["-1,234.50", "0.4286", "1.0000", "-0.5"]);
    expect(written("fr")).toEqual(["-1 234,50", "0,4286", "1,0000", "-0,5"]);
    // On a form that prints its own cents, a whole amount is written in dollars only.
    expect(byHandList([{ form: { ...spec, wholeDollars: true }, language: "en", amounts: [entry("10", "-1234")], marks: [], left: [], slipsLeft: [] }])[0]!.rows[0]!.write).toBe("-1,234");
  });

  it("lists a table's entries with their columns, and leaves out a form that isn't copied by hand", () => {
    const spec = loadRuleSet(compile()).forms.get("Q")!;
    const table: FormSpec = {
      ...spec,
      byHand: { boxes: { ...spec.byHand!.boxes, childName: { en: "line 40, child's name", fr: "ligne 40, nom de l’enfant" } }, columns: spec.byHand!.columns },
    };
    const filled: FilledForm[] = [
      { form: { ...spec, id: "OTHER", byHand: undefined }, language: "en", amounts: [{ key: "10", page: 1, x: 552, y: 700, value: Dec.from("5") }], marks: [], left: [], slipsLeft: [] },
      {
        form: table,
        language: "en",
        amounts: [{ key: "41@2", page: 1, x: 552, y: 300, value: Dec.from("12.5") }],
        marks: [{ kind: "text", key: "childName@1", page: 1, x: 100, y: 320, text: "Robin Ray" }],
        left: [],
        slipsLeft: [],
      },
    ];
    const [form, ...others] = byHandList(filled);
    expect(others).toEqual([]);
    expect(form!.rows.map((row) => [byHandWhere(row, "en"), byHandWrite(row, "en")])).toEqual([
      ['Page 1, line 40, child\'s name, column "You"', "Robin Ray"],
      ['Page 1, line 41, column "Your spouse"', "12.50"],
    ]);
  });
});

describe("no Revenu Québec form is ever drawn on, in any year", () => {
  const error = (run: () => unknown) => {
    try {
      run();
    } catch (caught) {
      if (caught instanceof RuleError) return caught.message;
      throw caught;
    }
    throw new Error("compiled");
  };

  it("refuses a Revenu Québec form without byHand, which would be drawn on", () => {
    expect(error(() => compile({ byHand: undefined }))).toMatch(/forms\.Q: Revenu Québec's forms are never drawn on: Taxi lists what goes on them, to copy by hand/);
    // In French only, too.
    expect(error(() => compile({ byHand: undefined, url: "https://example.com/q.pdf", french: { title: "Annexe Q", url: RQ_FR } }, "https://example.com/q.pdf"))).toMatch(
      /Revenu Québec's forms are never drawn on/,
    );
  });

  it("knows Revenu Québec's forms by their host, revenuquebec.ca or a subdomain of it", () => {
    expect(isRevenuQuebec({ url: RQ })).toBe(true);
    expect(isRevenuQuebec({ url: "https://revenuquebec.ca/q.pdf" })).toBe(true);
    expect(isRevenuQuebec({ url: "https://example.com/q.pdf", french: { url: RQ_FR } })).toBe(true);
    expect(isRevenuQuebec({ url: "https://www.notrevenuquebec.ca/q.pdf" })).toBe(false);
    expect(isRevenuQuebec({ url: "https://example.com/www.revenuquebec.ca/q.pdf" })).toBe(false);
  });

  it("refuses to load a compiled Revenu Québec form without byHand", () => {
    const compiled = compile();
    const { byHand: _byHand, ...drawn } = compiled.forms.Q!;
    expect(error(() => loadRuleSet({ ...compiled, forms: { Q: drawn } }))).toMatch(/forms\.Q: Revenu Québec's forms are never drawn on: this one has no byHand/);
  });

  it("refuses byHand on another agency's form, a missing word and one no field uses", () => {
    expect(error(() => compile({}, "https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/q.pdf"))).toMatch(/Only Revenu Québec's forms are copied by hand/);
    expect(error(() => compile({ byHand: { ...BY_HAND, boxes: { birth: BY_HAND.boxes.birth, alone: BY_HAND.boxes.alone } } }))).toMatch(/byHand\.boxes has no words for note/);
    expect(error(() => compile({ byHand: { ...BY_HAND, columns: { "1": BY_HAND.columns["1"] } } }))).toMatch(/byHand\.columns has no words for 2/);
    expect(error(() => compile({ byHand: { ...BY_HAND, columns: { ...BY_HAND.columns, "3": BY_HAND.columns["1"] } } }))).toMatch(/byHand\.columns\.3 is in no field/);
  });

  it("every compiled rule set's forms of a listed agency are listed, with words for each box and column: Revenu Québec's, copied by hand, Minnesota's and Missouri's, typed in, and Connecticut's, written by hand", () => {
    const sets = [...new Set(storedRuleFiles().map((file) => /(?:^|\/)(ca|us)-(\d{4})/.exec(file)!.slice(1, 3).join("-")))];
    expect(sets).toEqual(expect.arrayContaining(["ca-2025", "ca-2026", "us-2025", "us-2026"]));
    let quebec = 0;
    let typed = 0;
    let hand = 0;
    for (const set of sets) {
      const [country, year] = set.split("-") as [Country, string];
      for (const form of rulesFor(country, Number(year))!.forms.values()) {
        // A US agency's forms are its state's folder's (the compiler checks it): Minnesota's, Missouri's and Connecticut's 2026 forms, out, are listed.
        expect(Boolean(form.byHand), `${set} ${form.id}`).toBe(agencyOnSite(form) !== undefined);
        if (!form.byHand) continue;
        if (isRevenuQuebec(form)) quebec += 1;
        else if (agencyOnSite(form)!.entry === "hand") hand += 1;
        else typed += 1;
        for (const field of form.fields) {
          const parts = byHandKey(field.key)!;
          if (parts.box) expect(form.byHand.boxes[parts.box], `${set} ${form.id} ${field.key}`).toBeDefined();
          if (parts.column) expect(form.byHand.columns[parts.column], `${set} ${form.id} ${field.key}`).toBeDefined();
        }
      }
    }
    // 2025's TP-1 and its twelve schedules; Minnesota's 2026 Form M1 and its eighteen schedules (SUG-6875); Missouri's 2026
    // Form MO-1040 and its five forms (SUG-12187); Connecticut's 2026 Form CT-1040, Schedule CT-EITC and Schedule
    // CT-Dependent.
    expect(quebec).toBeGreaterThanOrEqual(13);
    expect(typed).toBeGreaterThanOrEqual(25);
    expect(hand).toBeGreaterThanOrEqual(3);
  });
});

// Connecticut's forms (SUG-12276; SUG-9749 §9.1), the first US agency's listed by hand: the list names the Connecticut
// Department of Revenue Services and its own forms, says to write in blue or black ink on them printed, carries each
// form's notes, and says nothing of Revenu Québec's.
describe("a US agency's list by hand", () => {
  const golden = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/ct-eitc-two-children.json"), "utf8")) as { input: EngineInput };
  const rules = rulesFor("us", 2026)!;
  const evaluation = new Evaluation(rules, golden.input);
  const listed = byHandList(fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")));

  it("lists Connecticut's forms the return needs, in the rules' order", () => {
    expect(listed.map(({ form }) => form.id)).toEqual(["CT1040", "CTEITC", "CTDEP"]);
  });

  it("names its agency and forms, to write by hand on them printed, with each form's notes, and no Revenu Québec words", () => {
    const sheet = byHandSheet(listed, { name: "Riley Shaw", year: 2026, language: "en" });
    expect(sheet.title).toBe("Riley Shaw: your 2026 Connecticut Department of Revenue Services forms, to fill in by hand");
    expect(sheet.intro[0]).toBe(
      "Taxi doesn't fill in the Connecticut Department of Revenue Services' forms until it says whether its rules for tax software let Taxi do so. This list gives, form by form, what to write on each line and in each box of its own forms: print each blank form from the address under its title, and write each entry listed on it by hand, in blue or black ink.",
    );
    expect(sheet.intro.at(-1)).toBe("Then sign the forms and mail them as the worksheet says. Don't mail this list.");
    const text = JSON.stringify(sheet);
    for (const word of ["Revenu Québec", "TP-1", "fill-in form", "type into", "authorized"]) expect(text, word).not.toContain(word);
    expect(sheet.sections.map((section) => section.heading)).toEqual([
      "Form CT-1040, Connecticut Resident Income Tax Return",
      "Schedule CT-EITC, Connecticut Earned Income Tax Credit",
      "Schedule CT-Dependent, Connecticut Resident Dependent Information",
    ]);
    const [address] = sheet.sections[0]!.rows;
    expect(address).toEqual({
      text: "Blank form to print: https://portal.ct.gov/-/media/drs/forms/2026/income/ct-1040_1226.pdf",
      notes: rules.forms.get("CT1040")!.byHand!.notes,
    });
    expect(address!.notes![0]).toBe("Write in blue or black ink only, and don't staple. Send all four pages, even those left blank.");
    expect(sheet.sections[1]!.rows[0]!.notes![0]).toBe("Attach to the back of Form CT-1040. Write in blue or black ink only.");
  });

  it("writes each entry as the form asks: whole dollars with commas, its zeros, its ticks and its dependants", () => {
    const rows = (id: string) => listed.find(({ form }) => form.id === id)!.rows.map((row) => [byHandWhere(row, "en"), byHandWrite(row, "en")]);
    expect(rows("CT1040")).toEqual(
      expect.arrayContaining([
        ["Page 1, Filing status: Head of household", "Tick the box"],
        ["Page 1, Attaching: Schedule CT-Dependent", "Tick the box"],
        ["Page 1, line 1", "30,000"],
        ["Page 1, line 6", "143"],
        ["Page 1, line 15", "0"],
        ["Page 2, line 20a", "2,660"],
        ["Page 2, line 25", "2,917"],
        ["Page 4, line 69", "0"],
      ]),
    );
    // Line 64's $300 and the lines left at 0 the form doesn't ask a zero for aren't listed.
    expect(rows("CT1040").map(([where]) => where)).not.toContain("Page 4, line 64");
    expect(rows("CT1040").map(([where]) => where)).not.toContain("Page 1, line 2");
    expect(rows("CTEITC")).toEqual([
      ["Page 1, Line 1, you claimed the federal earned income credit: Yes", "Tick the box"],
      ["Page 1, Line 2, investment income greater than $12,200: No", "Tick the box"],
      ["Page 1, Line 3, you already filed a Form CT-1040: No", "Tick the box"],
      ["Page 1, Line 4, qualifying children on federal Schedule EIC: Yes", "Tick the box"],
      ["Page 2, line 8", "6,024"],
      ["Page 2, line 10", "2,410"],
      ["Page 2, Line 11, federal joint return but Connecticut separate: No", "Tick the box"],
      ["Page 2, line 15a", "250"],
      ["Page 2, Line 15a, a qualifying child listed on line 5: Yes", "Tick the box"],
      ["Page 2, line 16", "2,660"],
    ]);
    expect(rows("CTDEP")).toEqual([
      ["Page 1, Line 1, you claimed at least one dependent: Yes", "Tick the box"],
      ['Page 1, Column A, dependent\'s first name, column "dependent 1"', "Ray"],
      ['Page 1, Column A, dependent\'s last name, column "dependent 1"', "Shaw"],
      ['Page 1, Column D, relationship code, column "dependent 1"', "1"],
      ['Page 1, Column A, dependent\'s first name, column "dependent 2"', "Zoe"],
      ['Page 1, Column A, dependent\'s last name, column "dependent 2"', "Shaw"],
      ['Page 1, Column D, relationship code, column "dependent 2"', "1"],
      ["Page 1, line 3", "2"],
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { EngineError } from "../../src/app/shared/engine/errors.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { GEORGIA, LETTERS, compileForm as compile, fillForm as fill } from "../support/print-settings.ts";

// Georgia's booklet pages (SUG-12347 §2.2 and §3): every entry is written one character to a box drawn on the page.
// An amount's digits go in its boxes, spaced around the commas the page prints, with a minus sign in the box before
// the first digit when it is negative (G1); names in capitals, a letter to a box (G4), one longer than its boxes left
// for the person to write by hand; dates month, day and year in ten boxes whose third and sixth hold the dashes the
// page prints (G5). A fictional form stands in for Form 500 (test/support/print-settings.ts).

/** What fillForms throws, or undefined. */
function refusal(run: () => unknown): EngineError | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof EngineError) return error;
    throw error;
  }
  return undefined;
}

const EIGHT = LETTERS.digitCells["8"][2];

describe("a negative amount in boxes measured one by one, with a minus sign", () => {
  const georgia = (fields: Record<string, unknown>, settings: Record<string, unknown> = GEORGIA) => compile({ ...settings, fields }, LETTERS);

  it("compiles the boxes on a form that writes a negative amount with a minus sign, and on one that marks it, as before", () => {
    expect(georgia({ "8": "answer.amount" }).forms.F1!.fields).toEqual([{ key: "8", kind: "amount", page: 1, x: EIGHT[0], y: 450, value: "answer.amount", digitCells: { dollars: EIGHT } }]);
    expect(() => georgia({ "8": "answer.amount" }, { wholeDollars: true, negative: "marked" })).not.toThrow();
    // A form that writes its negative amounts in brackets has no box for either bracket.
    expect(() => georgia({ "8": "answer.amount" }, { wholeDollars: true })).toThrow(
      "Row 8's cells hold digits only, so its amount is written unsigned or with a minus sign in the box before it: give the form negative: marked, or sign: minus",
    );
    expect(() => georgia({ "8": "answer.amount" }, { wholeDollars: true, sign: "brackets" })).toThrow(/give the form negative: marked, or sign: minus/);
  });

  it("places a negative amount signed, and a positive one as before", () => {
    expect(fill(georgia({ "8": "answer.amount" }), { amount: "-76400" }).amounts).toEqual([{ key: "8", page: 1, x: EIGHT[0], y: 450, value: Dec.from("-76400"), digitCells: { dollars: EIGHT } }]);
    expect(fill(georgia({ "8": "answer.amount" }), { amount: "40120" }).amounts[0]!.value).toEqual(Dec.from("40120"));
    // The most each holds: eight digits, or seven and the minus sign.
    expect(fill(georgia({ "8": "answer.amount" }), { amount: "99999999" }).amounts[0]!.value).toEqual(Dec.from("99999999"));
    expect(fill(georgia({ "8": "answer.amount" }), { amount: "-9999999" }).amounts[0]!.value).toEqual(Dec.from("-9999999"));
  });

  it("refuses a negative amount whose digits and minus sign need more boxes than the line has, never dropping the sign", () => {
    const refused = refusal(() => fill(georgia({ "8": "answer.amount" }), { amount: "-12345678" }));
    expect([refused?.code, refused?.message]).toEqual([
      "unprintable",
      "Taxi can't print Form 1: its line 8 is -12345678, with 8 digits of dollars and a minus sign, and the form has 8 boxes for them.",
    ]);
    expect(refusal(() => fill(georgia({ "8": "answer.amount" }), { amount: "123456789" }))?.message).toBe(
      "Taxi can't print Form 1: its line 8 is 123456789, with 9 digits of dollars, and the form has 8 boxes for them.",
    );
  });
});

describe("text one character to a box", () => {
  const fields = { firstName: { text: "firstName" }, lastName: { text: "lastName" }, dob: { text: "birthDate" }, residency: { write: "1" } };

  it("compiles a text's boxes with their number, and fixed words in a box", () => {
    expect(compile({ ...GEORGIA, fields }, LETTERS).forms.F1!.fields).toEqual([
      { key: "firstName", kind: "text", page: 1, x: 60, y: 700, value: "firstName", cell: 14.5, cells: 15 },
      { key: "lastName", kind: "text", page: 1, x: 300, y: 700, value: "lastName", cell: 14.5, cells: 20 },
      { key: "dob", kind: "text", page: 1, x: 60, y: 670, value: "birthDate", cell: 14.5, cells: 10 },
      { key: "residency", kind: "write", page: 1, x: 250, y: 640, value: "1", cell: 14.6, cells: 1 },
    ]);
  });

  it("writes names in capitals, a date month, day and year with the printed dashes' boxes left, and the fixed words", () => {
    expect(fill(compile({ ...GEORGIA, fields }, LETTERS), {}).marks).toEqual([
      { kind: "text", key: "firstName", page: 1, x: 60, y: 700, text: "AVERY", cell: 14.5, cells: 15 },
      { kind: "text", key: "lastName", page: 1, x: 300, y: 700, text: "RAY", cell: 14.5, cells: 20 },
      { kind: "text", key: "dob", page: 1, x: 60, y: 670, text: "01 01 1980", cell: 14.5, cells: 10 },
      { kind: "text", key: "residency", page: 1, x: 250, y: 640, text: "1", cell: 14.6, cells: 1 },
    ]);
    // Eight boxes with no dashes printed take the eight digits; a form without the setting writes a date as before
    // (the CRA's year, month and day).
    const eight = compile({ ...GEORGIA, fields: { dob: { text: "birthDate" } } }, { letters: { dob: [1, 60, 670, 14.5, 8] } });
    expect(fill(eight, {}).marks[0]).toMatchObject({ text: "01011980" });
    expect(fill(compile({ fields: { dob: { text: "birthDate" } } }, LETTERS), {}).marks[0]).toMatchObject({ text: "19800101", cells: 10 });
  });

  it("refuses a comb for text where an amount or a count goes, a fact longer than its boxes, and the date setting where it can't apply", () => {
    expect(() => compile({ ...GEORGIA, fields: { firstName: "answer.amount" } }, LETTERS)).toThrow(/no row firstName/);
    expect(() => compile({ ...GEORGIA, fields: { firstName: { count: "answer.amount" } } }, LETTERS)).toThrow(/no row firstName/);
    expect(() => compile({ ...GEORGIA, fields: { residency: { text: "lastNameLetters" } } }, LETTERS)).toThrow(
      "residency is a comb of 1 cells, and lastNameLetters has up to 4 characters: it needs a comb of 4 cells or more",
    );
    expect(() => compile({ ...GEORGIA, fields: { firstName: { text: "firstName" } } }, { ...LETTERS, text: { firstName: [1, 60, 700, 200] } })).toThrow(
      "firstName is a text box and a comb for text too (form-layout.yaml)",
    );
    const french = { french: { title: "Formulaire 1", url: "https://example.com/f1-fr.pdf" } };
    expect(() => compile({ dates: "MM-DD-YYYY", ...french, fields: {} }, {})).toThrow(/A form with a French version has no print settings/);
  });
});

describe("a dependant's date of birth", () => {
  // IND-CR 215 asks each child's date of birth, MM-DD-YYYY: "The date of birth is required to validate age for each
  // qualifying child" (SUG-12347 §6). Taxi keeps every person's birth date; a form had only the year before.
  const compileTable = (settings: Record<string, unknown>) =>
    compileRules(
      [
        {
          dir: "rules/xx/2025",
          files: [
            { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"] } },
            {
              path: "rules/xx/2025/rules.yaml",
              data: {
                lines: { "R.net": { label: "Net", formula: "0" } },
                forms: {
                  F1: {
                    title: "F",
                    url: "https://example.com/f.pdf",
                    applies: "true",
                    ...settings,
                    fields: {},
                    dependants: { which: "true", columns: 2, fields: { first: { text: "givenNames" }, last: { text: "surname" }, born: { text: "birthDate" }, year: { text: "birthYear" } } },
                  },
                },
                formLayout: {
                  F1: {
                    sha256: "a".repeat(64),
                    pages: 1,
                    rows: {},
                    text: { "year@1": [1, 400, 700, 40], "year@2": [1, 400, 680, 40] },
                    letters: {
                      "first@1": [1, 40, 700, 14.5, 15],
                      "first@2": [1, 40, 680, 14.5, 15],
                      "last@1": [1, 100, 700, 14.5, 17],
                      "last@2": [1, 100, 680, 14.5, 17],
                      "born@1": [1, 260, 700, 14.5, 10],
                      "born@2": [1, 260, 680, 14.5, 10],
                    },
                  },
                },
              },
            },
          ],
        },
      ],
      () => "test",
    );
  const family: EngineInput = {
    year: 2025,
    people: [{ id: "a", name: "Ben Ross", role: "self", birthDate: "1987-03-03", province: null }],
    family: {
      maritalStatus: "single",
      dependants: [
        { id: "d1", name: "Mo Ross", birthDate: "2023-01-01" },
        { id: "d2", name: "Al Ross Jr.", birthDate: "2018-06-06" },
      ],
    },
    answers: { a: {} },
    slips: [],
  };
  const marksOf = (settings: Record<string, unknown>) => {
    const rules = loadRuleSet(compileTable(settings));
    const evaluation = new Evaluation(rules, family);
    return fillForms(rules, evaluation, "a", personalFacts(family, "a"))[0]!.marks;
  };

  it("is written month, day and year in its boxes, the dashes' boxes left, with the name a letter to a box, its suffix left out", () => {
    expect(marksOf({ capitals: true, dates: "MM-DD-YYYY" })).toEqual([
      { kind: "text", key: "first@1", page: 1, x: 40, y: 700, text: "MO", cell: 14.5, cells: 15 },
      { kind: "text", key: "last@1", page: 1, x: 100, y: 700, text: "ROSS", cell: 14.5, cells: 17 },
      { kind: "text", key: "born@1", page: 1, x: 260, y: 700, text: "01 01 2023", cell: 14.5, cells: 10 },
      { kind: "text", key: "year@1", page: 1, x: 400, y: 700, text: "2023", width: 40 },
      { kind: "text", key: "first@2", page: 1, x: 40, y: 680, text: "AL", cell: 14.5, cells: 15 },
      { kind: "text", key: "last@2", page: 1, x: 100, y: 680, text: "ROSS", cell: 14.5, cells: 17 },
      { kind: "text", key: "born@2", page: 1, x: 260, y: 680, text: "06 06 2018", cell: 14.5, cells: 10 },
      { kind: "text", key: "year@2", page: 1, x: 400, y: 680, text: "2018", width: 40 },
    ]);
    // Without the setting, as a person's date is written: year, month and day.
    expect(marksOf({}).find((mark) => mark.key === "born@1")).toMatchObject({ text: "20230101" });
  });
});

describe("a name without its suffix", () => {
  // Form 500 has a SUFFIX box of its own after LAST NAME (SUG-12347 §2.2, §8.2): the last name is the last word but a
  // generational suffix after it, and the first name the words before that. The suffix box stays for the person (§6).
  const person = (name: string, spouse?: string): EngineInput => ({
    year: 2025,
    people: [
      { id: "a", name, role: "self", birthDate: "1980-01-01", province: null },
      ...(spouse ? [{ id: "b", name: spouse, role: "spouse" as const, birthDate: "1981-01-01", province: null }] : []),
    ],
    family: { maritalStatus: spouse ? "married" : "single", dependants: [{ id: "d", name: "Tom Lee III", birthDate: "2020-05-05" }] },
    answers: {},
    slips: [],
  });
  const names = (name: string, spouse?: string) => {
    const facts = personalFacts(person(name, spouse), "a");
    return [facts.givenNames, facts.surname, facts.spouseGivenNames, facts.spouseSurname];
  };

  it("is the last word but a suffix after it, and the first name the words before", () => {
    expect(names("Sam Lee Jr.", "Ada Lee")).toEqual(["Sam", "Lee", "Ada", "Lee"]);
    expect(names("Mary Ann Smith III")).toEqual(["Mary Ann", "Smith", null, null]);
    expect(names("John Smith, Sr")).toEqual(["John", "Smith", null, null]);
    // A name with no suffix is split as splitName splits it; a one-word name is a first name only.
    expect(names("Alex Rivera")).toEqual(["Alex", "Rivera", null, null]);
    expect(names("Cher")).toEqual(["Cher", null, null, null]);
  });

  it("is written on a form, a capital letter to a box", () => {
    const compiled = compile({ ...GEORGIA, fields: { firstName: { text: "givenNames" }, lastName: { text: "surname" } } }, LETTERS);
    const rules = loadRuleSet(compiled);
    const input = person("Sam Lee Jr.");
    const evaluation = new Evaluation(rules, input);
    expect(fillForms(rules, evaluation, "a", personalFacts(input, "a"))[0]!.marks.map((mark) => (mark.kind === "text" ? mark.text : ""))).toEqual(["SAM", "LEE"]);
  });
});

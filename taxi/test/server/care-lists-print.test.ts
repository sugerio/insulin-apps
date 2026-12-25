import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { textsOf, type PageText } from "../support/pdf.ts";

// Form IT-216's line 3 and Form 2441's line 2 as printed (incident SUG-6903, fix SUG-8395), at the places measured on
// the agencies' own PDFs (form-layout.yaml's SHA-256s). On tax.ny.gov's it216_2025_fill_in.pdf, line 3's rows 4 and 5
// are its fill-in fields "3 first name 416" (x 36 to 129, y 360 to 372) and "516" (x 37 to 130, y 336 to 348), "3 last
// name 416" and "516" (x 147 to 321 and 148 to 322), "3 qualified expenses 416" and "516" (x 345 to 393 and 346 to 394,
// 10 points high from y 360 and 336; New York prints its ".00" from x 391.32) and the "disability 416" and "516" boxes
// (x 411 to 426, y 360 to 375; x 412 to 427, y 336 to 351). On irs.gov's f2441--2025.pdf, line 2's second row has
// column (d) "f1_22" from x 482.4 to 576 and y 330 to 342.

const rules = rulesFor("us", 2025)!;
const IT216_ROWS = {
  4: { first: [36, 129, 360, 372], last: [147, 321, 360, 372], expenses: [345, 391.32, 360, 370], disabled: [411, 426, 360, 375] },
  5: { first: [37, 130, 336, 348], last: [148, 322, 336, 348], expenses: [346, 392.32, 336, 346], disabled: [412, 427, 336, 351] },
} as const;
const F2441_ROW_2 = { first: [36, 172.1, 330, 342], expenses: [482.4, 576, 330, 342] } as const;

/** Blank pages in the form's place: what Taxi draws is all there is to read. */
async function blank(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

const CHILD = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, cantCareForSelf: false, releasedToOther: false };
/** ny-nyc-hoh-care with $80,000 of wages (Form 2441 prints) and these children, in this order. */
function withChildren(children: { name: string; birthDate: string; care: string; disabled?: boolean }[]): EngineInput {
  const { input } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025/ny-nyc-hoh-care.json"), "utf8")) as { input: EngineInput };
  const w2 = input.slips.find((slip) => slip.type === "W2")!;
  for (const box of ["1", "5", "16", "18"]) w2.boxes[box] = "80000";
  input.family.dependants = children.map(({ name, birthDate, care, disabled }, index) => ({
    id: `d${index + 1}`,
    name,
    birthDate,
    answers: { ...CHILD, careExpenses: care, ...(disabled ? { cantCareForSelf: true } : {}) },
  }));
  return input;
}
const SIX = [
  { name: "Ada Ruiz", birthDate: "2016-01-10", care: "2500" },
  { name: "Bo Ruiz", birthDate: "2021-03-03", care: "2500" },
  { name: "Cy Ruiz", birthDate: "2014-07-07", care: "0" },
  { name: "Di Ruiz", birthDate: "2021-03-03", care: "2500" },
  { name: "Ed Ruiz", birthDate: "2023-09-09", care: "4000" },
  { name: "Fay Ruiz", birthDate: "2018-11-11", care: "0", disabled: true },
];

/** The form printed alone on blank pages: its pages' texts. */
async function printed(filled: FilledForm): Promise<PageText[][]> {
  return textsOf(await buildReturnPdf([{ filled, template: await blank(filled.form.pages) }], () => ({ title: "Test", intro: [], sections: [] })));
}
/** The texts drawn wholly inside a box (left, right, bottom, top), its letters' height taken as 0.718 of their size. */
const inside = (page: PageText[], [left, right, bottom, top]: readonly [number, number, number, number]) =>
  page.filter((item) => item.x >= left && item.x + item.width <= right && item.y >= bottom && item.y + 0.718 * item.size <= top).map((item) => item.text);

describe("printing who Form IT-216 line 3 and Form 2441 line 2 list (SUG-8395)", () => {
  it("draws IT-216's rows 4 and 5 inside their boxes, with a 0 in column C and an X in column D", async () => {
    const evaluation = new Evaluation(rules, withChildren(SIX));
    const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "IT216")!;
    const [page] = await printed(filled);
    // Row 4: Fay, who can't care for herself, with no care paid; row 5: Ada, the oldest but one, with $2,500.
    expect(Object.values(IT216_ROWS[4]).map((box) => inside(page!, box))).toEqual([["Fay"], ["Ruiz"], ["0"], ["X"]]);
    expect(Object.values(IT216_ROWS[5]).map((box) => inside(page!, box))).toEqual([["Ada"], ["Ruiz"], ["2500"], []]);
    // The five rows, youngest first, each amount before New York's point: line 3a totals all six, Cy's too.
    const columnC = filled.form.dependants!.fields.filter((field) => field.kind === "amount");
    expect(columnC.map((field) => page!.find((item) => Math.abs(item.y - field.y) < 0.5 && item.x > 340 && item.x < 395)?.text)).toEqual(["4000", "2500", "2500", "0", "2500"]);
    expect(page!.filter((item) => item.text === "Cy")).toEqual([]);
  });

  it("draws Form 2441's row for a person with no care paid, its zero inside column (d)", async () => {
    const evaluation = new Evaluation(rules, withChildren([{ name: "Ava Ruiz", birthDate: "2023-02-02", care: "3000" }, { name: "Ben Ruiz", birthDate: "2024-06-06", care: "0" }]));
    const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "F2441")!;
    const [page] = await printed(filled);
    expect([inside(page!, F2441_ROW_2.first), inside(page!, F2441_ROW_2.expenses)]).toEqual([["Ben"], ["0.00"]]);
  });

  it("gives the sheet's and the statement's people on the worksheet, each with the form's columns, and says what to write on them", async () => {
    const input = withChildren(SIX);
    const evaluation = new Evaluation(rules, input);
    const { filled, worksheet } = printedReturn(rules, evaluation, {
      year: { year: 2025, country: "us" },
      joint: false,
      personId: "p1",
      name: "Kim Ruiz",
      facts: personalFacts(evaluation.input, "p1"),
      language: "en",
      slips: [],
      people: [{ personId: "p1", name: "Kim Ruiz", answers: input.answers.p1! }],
      hints: [],
      now: Date.UTC(2026, 1, 1),
    });
    const sheet = worksheet([]);
    const toAdd = sheet.sections.find((section) => section.heading === "Forms to fill in yourself")!.rows;
    expect(toAdd.find((row) => row.text === "A separate sheet with your other qualifying persons, submitted with Form IT-216")!.notes).toEqual([
      expect.stringMatching(/^Form IT-216's line 3 has room for five qualifying persons, youngest first: .* Write your name and social security number on the sheet and submit it with Form IT-216\. Line 3's count and line 3a already include them\.$/),
      "Cy Ruiz: A, first name: Cy; B, last name: Ruiz; C, qualified expenses paid: 0; D, person with disability: leave blank; E, social security number: fill in yourself; F, date of birth: fill in yourself",
    ]);
    expect(toAdd.find((row) => row.text === "A statement with your other qualifying persons, attached to Form 2441")!.notes).toEqual([
      expect.stringMatching(/^Form 2441's line 2 has room for three qualifying persons: Taxi listed the three with the highest qualifying expenses and checked the box on line 2\. .*put your name and social security number on it\./),
      "Di Ruiz: (a) first name: Di; (a) last name: Ruiz; (b) social security number: fill in yourself; (c) over age 12 and disabled: leave blank; (d) qualified expenses: 2,500.00",
      "Cy Ruiz: (a) first name: Cy; (a) last name: Ruiz; (b) social security number: fill in yourself; (c) over age 12 and disabled: leave blank; (d) qualified expenses: 0.00",
      "Fay Ruiz: (a) first name: Fay; (a) last name: Ruiz; (b) social security number: fill in yourself; (c) over age 12 and disabled: leave blank; (d) qualified expenses: 0.00",
    ]);
    // New York's still to do by hand names line 3's columns E and F, on the form and on the sheet.
    expect(sheet.intro.join(" ")).toContain(
      "the care providers on Form IT-216 and, on its line 3, each qualifying person's social security number and date of birth (columns E and F, on the form and on any separate sheet)",
    );
    // And the whole PDF has them: the forms, then the worksheet with both rows.
    const pages = await textsOf(await buildReturnPdf(await Promise.all(filled.map(async (each) => ({ filled: each, template: await blank(each.form.pages) }))), worksheet));
    const text = pages.flat().map((item) => item.text).join(" ").replace(/\s+/g, " ");
    expect(text).toContain("Cy Ruiz: A, first name: Cy; B, last name: Ruiz; C, qualified expenses paid: 0; D, person with disability: leave blank;");
    expect(text).toContain("Fay Ruiz: (a) first name: Fay; (a) last name: Ruiz; (b) social security number: fill in yourself;");
  });

  it("writes a sheet's amount in whole dollars, as IT-216 prints it, and a statement's with its cents, as Form 2441 does", () => {
    // A seventh child, Gus, 13 and unable to care for himself, with $1,000.50 of care: on the sheet as 1001 with column D
    // marked; on the statement as 1,000.50, column (c) unticked at 13.
    const input = withChildren([...SIX, { name: "Gus Ruiz", birthDate: "2012-02-02", care: "1000.50", disabled: true }]);
    const evaluation = new Evaluation(rules, input);
    const { worksheet } = printedReturn(rules, evaluation, {
      year: { year: 2025, country: "us" },
      joint: false,
      personId: "p1",
      name: "Kim Ruiz",
      facts: personalFacts(evaluation.input, "p1"),
      language: "en",
      slips: [],
      people: [{ personId: "p1", name: "Kim Ruiz", answers: input.answers.p1! }],
      hints: [],
      now: Date.UTC(2026, 1, 1),
    });
    const notes = worksheet([]).sections.find((section) => section.heading === "Forms to fill in yourself")!.rows.flatMap((row) => row.notes ?? []);
    expect(notes).toContain("Gus Ruiz: A, first name: Gus; B, last name: Ruiz; C, qualified expenses paid: 1001; D, person with disability: X; E, social security number: fill in yourself; F, date of birth: fill in yourself");
    expect(notes).toContain("Gus Ruiz: (a) first name: Gus; (a) last name: Ruiz; (b) social security number: fill in yourself; (c) over age 12 and disabled: leave blank; (d) qualified expenses: 1,000.50");
  });
});

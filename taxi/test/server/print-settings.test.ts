import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { ApiError } from "../../src/app/server/lib/http.ts";
import { personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { fillsOf, textsOf, type PageText } from "../support/pdf.ts";
import { OHIO, PENNSYLVANIA, VIRGINIA, averyRay, compileForm, fillForm } from "../support/print-settings.ts";

// How a form prints by its own settings (SUG-10745 §5, F1 to F4), drawn on a blank page in its place: an amount one
// digit per cell of its comb, right-aligned to the printed ".00" with no comma; a negative one unsigned, with its LOSS
// box or oval filled or a "-" in its sign box; a tick as a filled oval; text in capitals. A form without settings
// draws as before: an X, and a negative amount in brackets.

/** The page Taxi drew Form 1 on, read back: its texts and its filled shapes. */
async function drawn(filled: FilledForm): Promise<{ texts: PageText[]; fills: { x0: number; y0: number; x1: number; y1: number }[] }> {
  const blank = await PDFDocument.create();
  blank.addPage([612, 792]);
  const bytes = await buildReturnPdf([{ filled, template: await blank.save() }], () => ({ title: "Test", intro: [], sections: [] }));
  return { texts: (await textsOf(bytes))[0]!, fills: (await fillsOf(bytes))[0]! };
}

/** The texts drawn on a baseline, left to right, each with the middle of its width. */
const onLine = (texts: PageText[], y: number) =>
  texts
    .filter((text) => Math.abs(text.y - y) < 0.5)
    .sort((a, b) => a.x - b.x)
    .map((text) => ({ text: text.text, middle: Math.round((text.x + text.width / 2) * 10) / 10, end: Math.round((text.x + text.width) * 10) / 10, start: Math.round(text.x * 10) / 10 }));

/** A filled shape's box, rounded to a tenth of a point. */
const box = (shape: { x0: number; y0: number; x1: number; y1: number }) => [shape.x0, shape.y0, shape.x1, shape.y1].map((each) => Math.round(each * 10) / 10);

/** The middle of each of a comb's cells, from the last back: 423 + 14.5 × (n + ½). */
const cells = (count: number) => Array.from({ length: count }, (_, index) => Math.round((423 + 14.5 * (8 - index + 0.5)) * 10) / 10).reverse();

describe("drawing a form by its print settings", () => {
  const virginia = compileForm({ ...VIRGINIA, fields: { "1": { value: "line.R.net", negative: { fill: "loss1" } }, single: { tick: "answer.single" } } });

  it("writes an amount one digit per cell, right-aligned to the comb's end, with no comma", async () => {
    const { texts, fills } = await drawn(fillForm(virginia, { amount: "41250", single: false }));
    expect(onLine(texts, 403).map(({ text, middle }) => [text, middle])).toEqual(["4", "1", "2", "5", "0"].map((digit, index) => [digit, cells(5)[index]]));
    expect(fills).toEqual([]);
  });

  it("writes a negative amount's digits unsigned and fills the LOSS box beside its line", async () => {
    const { texts, fills } = await drawn(fillForm(virginia, { amount: "-3750", single: false }));
    expect(onLine(texts, 403).map(({ text, middle }) => [text, middle])).toEqual(["3", "7", "5", "0"].map((digit, index) => [digit, cells(4)[index]]));
    expect(texts.some((text) => /[-()]/.test(text.text))).toBe(false);
    // The box at 414, 408, 12 points wide and 6 high, filled.
    expect(fills.map(box)).toEqual([[408, 405, 420, 411]]);
  });

  it("writes Ohio's \"-\" in the line's own sign box, the digits unsigned", async () => {
    const ohio = compileForm({ ...OHIO, fields: { "3": { value: "line.R.net", negative: { minus: "sign3" } } } });
    const { texts, fills } = await drawn(fillForm(ohio, { amount: "-3750" }));
    const sign = texts.find((text) => text.text === "-")!;
    expect(Math.abs(sign.x + sign.width / 2 - 410)).toBeLessThan(0.3);
    expect(onLine(texts, 355).map(({ text }) => text)).toEqual(["3", "7", "5", "0"]);
    expect(fills).toEqual([]);
    // A positive amount has no sign.
    expect((await drawn(fillForm(ohio, { amount: "3750" }))).texts.some((text) => text.text === "-")).toBe(false);
  });

  it("writes dollars and cents with commas, unsigned, and fills the LOSS oval beside the line of a loss", async () => {
    const pennsylvania = compileForm({ ...PENNSYLVANIA, fields: { "4": { value: "line.R.net", negative: { fill: "loss4" } } } });
    const loss = await drawn(fillForm(pennsylvania, { amount: "-1234.5" }));
    // The dollars end 2.5 points left of the line between dollars and cents, the cents start 2.5 points right of it.
    expect(onLine(loss.texts, 700).map(({ text, start, end }) => [text, text === "50" ? start : end])).toEqual([
      ["1,234", 549.5],
      ["50", 554.5],
    ]);
    expect(loss.fills.map(box)).toEqual([[375.5, 700, 392.5, 710]]);
    const gain = await drawn(fillForm(pennsylvania, { amount: "1234.5" }));
    expect(onLine(gain.texts, 700).map(({ text }) => text)).toEqual(["1,234", "50"]);
    expect(gain.fills).toEqual([]);
  });

  it("fills a tick's oval to its box's size, with no X, and writes text in capitals", async () => {
    const form = compileForm({ ...PENNSYLVANIA, fields: { single: { tick: "answer.single" }, first: { text: "firstName" }, last: { text: "lastName" } } });
    const { texts, fills } = await drawn(fillForm(form, { single: true }));
    expect(fills.map(box)).toEqual([[427.5, 582.5, 442.5, 591.5]]);
    expect(texts.map((text) => text.text).sort()).toEqual(["AVERY", "RAY"]);
  });

  it("draws a form without settings as before: an X in a tick box, a negative amount in brackets, and text as entered", async () => {
    const form = compileForm({ fields: { "4": "line.R.net", single: { tick: "answer.single" }, first: { text: "firstName" } } });
    const { texts, fills } = await drawn(fillForm(form, { amount: "-12", single: true }));
    expect(fills).toEqual([]);
    expect(texts.map((text) => text.text).sort()).toEqual(["(12", "00)", "Avery", "X"]);
  });
});

describe("printing a return whose form has no box for one of its negative amounts", () => {
  it("is refused with a conflict that says why, rather than printed as a gain", () => {
    const compiled = compileForm({ ...VIRGINIA, fields: { "1": { value: "line.R.net", negative: { fill: "loss1" } }, "9": "line.R.other" } });
    const { rules, evaluation } = averyRay(compiled, { other: "-12" });
    const print = () =>
      printedReturn(rules, evaluation, {
        year: { year: 2025, country: "us" },
        joint: false,
        personId: "a",
        name: "Avery Ray",
        facts: personalFacts(evaluation.input, "a"),
        language: "en",
        slips: [],
        people: [{ personId: "a", name: "Avery Ray", answers: { other: "-12" } }],
        hints: [],
        now: 0,
      });
    expect(print).toThrow(ApiError);
    try {
      print();
    } catch (error) {
      expect([(error as ApiError).status, (error as ApiError).message]).toEqual([
        409,
        "Taxi can't print Form 1: its line 9 is negative (-12), and the form writes its amounts without a sign and has no box or oval beside that line to mark a negative one.",
      ]);
    }
  });
});

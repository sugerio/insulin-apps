import { PDFDocument, PrintScaling, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import type { FilledForm } from "../../src/app/shared/engine/forms.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { ARIZONA, CELLS, NEW_JERSEY, PAGES, VIRGINIA, compileForm, fillForm } from "../support/print-settings.ts";

// What the PDF of a return holds when a form prints only some pages of its PDF, and an amount one digit per box
// measured one by one (SUG-10763 §6, AZ-2 and NJ-1), and that every return's PDF asks to be printed at actual size
// (G-1: "Your software must set the PDF Viewer Preference PrintScaling to None"). Synthetic forms on blank pages.

const NO_WORKSHEET = () => ({ title: "Test", intro: [], sections: [] });

/** A blank PDF of `count` pages, each saying which it is ("Source page 3") at its top. */
async function numbered(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= count; page += 1) doc.addPage([612, 792]).drawText(`Source page ${page}`, { x: 36, y: 760, size: 9, font });
  return doc.save();
}

/** The PDF Taxi builds for one filled form on a template of `count` pages, read back page by page. */
async function built(filled: FilledForm, count: number): Promise<{ bytes: Uint8Array; pages: PageText[][] }> {
  const bytes = await buildReturnPdf([{ filled, template: await numbered(count) }], NO_WORKSHEET);
  return { bytes, pages: await textsOf(bytes) };
}

/** The source page each page of a PDF was copied from, or "worksheet" for one of Taxi's own. */
const sources = (pages: PageText[][]) => pages.map((texts) => texts.find((text) => text.text.startsWith("Source page"))?.text.replace("Source page ", "") ?? "worksheet");

/** The texts drawn on a baseline, left to right, with the middle of each. */
const onLine = (texts: PageText[], y: number) =>
  texts
    .filter((text) => Math.abs(text.y - y) < 0.5)
    .sort((a, b) => a.x - b.x)
    .map((text) => [text.text, Math.round((text.x + text.width / 2) * 10) / 10]);

describe("printing only the pages a form needs", () => {
  const arizona = compileForm(
    { ...ARIZONA, fields: { "1": "answer.amount", "4": "answer.other", t5: { tick: "answer.single" }, "6": { value: "answer.other", zero: true } } },
    PAGES,
  );

  it("copies the pages that print, in the PDF's order, and draws each entry on its own page", async () => {
    const { pages } = await built(fillForm(arizona, { amount: "100", other: "25", single: false }), 7);
    // Pages 3 and 4 print together (line 4 is on page 4), page 5 has nothing, page 6 has line 6, page 7 never prints.
    expect(sources(pages)).toEqual(["1", "2", "3", "4", "6", "worksheet"]);
    expect(onLine(pages[0]!, 700).map(([text]) => text)).toEqual(["100", "00"]);
    expect(pages[2]!.filter((text) => !text.text.startsWith("Source"))).toEqual([]);
    expect(onLine(pages[3]!, 700).map(([text]) => text)).toEqual(["25", "00"]);
    expect(onLine(pages[4]!, 700).map(([text]) => text)).toEqual(["25", "00"]);
  });

  it("keeps a page whose only entry is a zero the form asks for, and leaves out the pages not completed", async () => {
    const { pages } = await built(fillForm(arizona, { amount: "100", other: "0", single: false }), 7);
    expect(sources(pages)).toEqual(["1", "2", "6", "worksheet"]);
    expect(onLine(pages[2]!, 700).map(([text]) => text)).toEqual(["0", "00"]);
  });

  it("prints every page of a form without the setting, as before", async () => {
    const every = compileForm({ fields: { "1": "answer.amount", "6": "answer.other" } }, PAGES);
    const { pages } = await built(fillForm(every, { amount: "100", other: "0" }), 7);
    expect(sources(pages)).toEqual(["1", "2", "3", "4", "5", "6", "7", "worksheet"]);
  });
});

describe("drawing an amount one digit per box measured one by one", () => {
  const newJersey = compileForm({ ...NEW_JERSEY, fields: { "15": "answer.amount", "51": { value: "answer.other", zero: true } } }, CELLS);
  const DOLLARS = [380.5, 398.5, 418.6, 436.5, 453.8, 474, 491.7, 509.2];

  it("writes each digit centred in its box, the dollars right-aligned to the last dollar box and the cents in the cents boxes", async () => {
    const { pages } = await built(fillForm(newJersey, { amount: "41250.4", other: "12" }), 1);
    expect(onLine(pages[0]!, 682.5)).toEqual([...["4", "1", "2", "5", "0"].map((digit, index) => [digit, DOLLARS[3 + index]]), ["4", 529.8], ["0", 547.1]]);
    // Nothing the form prints is written: no comma, no point, no sign.
    expect(pages[0]!.some((text) => /[,.()-]/.test(text.text))).toBe(false);
  });

  it("writes a zero the form asks for as 0 in the last dollar box and 00 in the cents (\"Enter '0.00'\")", async () => {
    const { pages } = await built(fillForm(newJersey, { amount: "41250", other: "0" }), 1);
    expect(onLine(pages[0]!, 494.5)).toEqual([
      ["0", 512.5],
      ["0", 532.1],
      ["0", 550.2],
    ]);
    // A whole amount has 00 for its cents.
    expect(onLine(pages[0]!, 682.5).slice(-2)).toEqual([
      ["0", 529.8],
      ["0", 547.1],
    ]);
  });

  it("writes whole dollars in boxes measured one by one, the last digit in the last box", async () => {
    const whole = compileForm({ ...VIRGINIA, fields: { "20": "answer.amount" } }, CELLS);
    const { pages } = await built(fillForm(whole, { amount: "3750" }), 1);
    expect(onLine(pages[0]!, 640.5)).toEqual([
      ["3", 438],
      ["7", 462],
      ["5", 480.5],
      ["0", 499],
    ]);
  });
});

describe("printing at actual size", () => {
  it("sets every return PDF's viewer preference PrintScaling to None, and changes no page", async () => {
    const form = compileForm({ fields: { "4": "answer.amount" } });
    const { bytes, pages } = await built(fillForm(form, { amount: "12" }), 1);
    expect((await PDFDocument.load(bytes)).catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None);
    expect(onLine(pages[0]!, 700).map(([text]) => text)).toEqual(["12", "00"]);
    // A PDF of the worksheet alone (a year whose forms aren't out) too.
    const worksheet = await buildReturnPdf([], NO_WORKSHEET);
    expect((await PDFDocument.load(worksheet)).catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None);
  });
});

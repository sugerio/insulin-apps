import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { NY_RECORDS, nySlipsReturn } from "../support/ny-slips.ts";
import { textsOf } from "../support/pdf.ts";

// New York's Forms IT-2 and IT-1099-R as printed: each W-2 and 1099-R amount in whole dollars, ending just left of the
// point New York prints before its ".00" in every money box (IT-2 and IT-1099-R instructions, page 2: "enter whole
// dollar amounts only (zeros have been preprinted)").

const rules = rulesFor("us", 2025)!;

/** Blank pages in a form's place: what Taxi draws is all there is to read. */
async function blank(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

describe("printing New York's Forms IT-2 and IT-1099-R", () => {
  it("writes each amount of a W-2 or 1099-R record in whole dollars, ending 2.5 points left of its place, with no point of Taxi's own", async () => {
    const evaluation = new Evaluation(rules, nySlipsReturn());
    const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: true })).filter((each) => each.form.id === "IT2" || each.form.id === "IT1099R");
    expect(filled.map((each) => each.form.id)).toEqual(["IT2", "IT1099R"]);
    const forms = await Promise.all(filled.map(async (each) => ({ filled: each, template: await blank(each.form.pages) })));
    const pages = await textsOf(await buildReturnPdf(forms, () => ({ title: "Test", intro: [], sections: [] })));
    let start = 0;
    for (const { filled: form } of forms) {
      const id = form.form.id as keyof typeof NY_RECORDS;
      const expected: Record<string, string> = NY_RECORDS[id].amounts;
      const drawn = pages.slice(start, start + form.form.pages);
      const boxes = form.form.slips!.fields.filter((field) => field.kind === "amount");
      // Every record's money box, filled or blank: what is drawn on its baseline, ending within it.
      expect(boxes.length).toBe(id === "IT2" ? 20 : 18);
      for (const box of boxes) {
        const inBox = drawn[box.page - 1]!.filter((item) => Math.abs(item.y - box.y) < 0.5 && item.x + item.width > box.x - 110 && item.x + item.width < box.x + 10);
        expect([box.key, ...inBox.map((item) => item.text)]).toEqual([box.key, ...(expected[box.key] === undefined ? [] : [expected[box.key]])]);
        for (const item of inBox) expect(item.x + item.width).toBeCloseTo(box.x - 2.5, 1);
      }
      // No point anywhere on the form's pages: New York prints the ".00" after each box.
      expect(drawn.flat().filter((item) => item.text.includes("."))).toEqual([]);
      start += form.form.pages;
    }
  });
});

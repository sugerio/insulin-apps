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

  it("places each money box where New York's reissued 2025 IT-2 and IT-1099-R print its point, and only on those PDFs (SUG-13427)", () => {
    // New York replaced both PDFs in 2026 (incident SUG-13400): the files with these SHA-256s, fetched on 2026-12-31.
    // Their boxes end 1 to 6 points before the ".00" printed in each, so each amount goes where that point starts, as
    // the PDFs print it (pdfjs's text, measured by hand): by box, its page and x, then each record's baseline.
    const points: Record<"IT2" | "IT1099R", { sha256: string; boxes: Record<string, [x: number, ...rows: [page: number, y: number][]]> }> = {
      IT2: {
        sha256: "059903927b829790fbe609c78b5fefc29b1912f11fcaaffd667fc94a6a581594",
        boxes: {
          "1": [142.6, [1, 602], [1, 290]],
          "8": [142.6, [1, 578], [1, 266]],
          "10": [142.6, [1, 554], [1, 242]],
          "11": [142.6, [1, 530], [1, 218]],
          "16a": [316.6, [1, 482], [1, 170]],
          "17a": [448.6, [1, 482], [1, 170]],
          "16b": [316.6, [1, 458], [1, 146]],
          "17b": [448.3, [1, 458], [1, 146]],
          "18a": [262.9, [1, 422], [1, 110]],
          "19a": [424.9, [1, 422], [1, 110]],
        },
      },
      // Form IT-1099-R prints the 1099-R's own box numbers; the keys are what each box is: 12a is box 14, the state tax
      // withheld; 14 is box 16, the state distribution; 15a box 17, the local tax; 17a box 19, the local distribution.
      IT1099R: {
        sha256: "9bf05685938061421df06f718943c044350372f11bfe39f63e70890a57bc8640",
        boxes: {
          "1": [142.3, [1, 506], [1, 242], [2, 602]],
          "2a": [142.3, [1, 482], [1, 218], [2, 578]],
          "12a": [541.3, [1, 566], [1, 302], [2, 662]],
          "14": [541.3, [1, 542], [1, 278], [2, 638]],
          "15a": [541.3, [1, 518], [1, 254], [2, 614]],
          "17a": [541.3, [1, 446], [1, 182], [2, 542]],
        },
      },
    };
    for (const [id, { sha256, boxes }] of Object.entries(points)) {
      const form = rules.forms.get(id)!;
      expect([id, form.sha256, form.pages]).toEqual([id, sha256, 2]);
      const placed = Object.fromEntries(form.slips!.fields.filter((field) => field.kind === "amount").map((field) => [field.key, [field.page, field.x, field.y]]));
      const expected = Object.fromEntries(Object.entries(boxes).flatMap(([box, [x, ...rows]]) => rows.map(([page, y], index) => [`${box}@${index + 1}`, [page, x, y]])));
      expect(placed).toEqual(expected);
    }
  });
});

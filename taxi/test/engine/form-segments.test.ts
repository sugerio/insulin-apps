import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { findCombs } from "../../scripts/form-measure.ts";
import { segmentsOf } from "../../scripts/form-segments.ts";

// The straight segments a page strokes, each on its own, read with pdf.js as npm run form-layout reads a form: a comb of
// boxes drawn as one path (its edges one after another) or box by box, so the boxes of Georgia's booklet pages
// (SUG-12347 §2.2) are found whichever way the page draws them.

/** A page's stroked segments, as the layout script reads them. */
async function segmentsOfPdf(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  return segmentsOf(1, await (await pdf.getPage(1)).getOperatorList());
}

describe("the segments a page strokes", () => {
  it("are each segment of a path that draws a whole comb, in page coordinates", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    // Three boxes 14.5 points wide from x 60, 18 high with their bottom at y 700 (SVG's y runs down from the page's top).
    const top = 792 - 718;
    const bottom = 792 - 700;
    const xs = [60, 74.5, 89, 103.5];
    page.drawSvgPath([`M 60 ${top} L 103.5 ${top}`, `M 60 ${bottom} L 103.5 ${bottom}`, ...xs.map((x) => `M ${x} ${top} L ${x} ${bottom}`)].join(" "), {
      x: 0,
      y: 792,
      borderWidth: 0.5,
    });
    const segments = await segmentsOfPdf(await doc.save());
    expect(segments).toHaveLength(6);
    expect(findCombs(segments)).toEqual([{ page: 1, edges: xs, y0: 700, y1: 718 }]);
  });

  it("are each edge of a box drawn as a rectangle, its closing edge included", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    for (const x of [300, 314.5]) page.drawRectangle({ x, y: 500, width: 14.5, height: 17.5, borderWidth: 0.5 });
    const segments = await segmentsOfPdf(await doc.save());
    expect(segments).toHaveLength(8);
    expect(findCombs(segments)).toEqual([{ page: 1, edges: [300, 314.5, 329], y0: 500, y1: 517.5 }]);
  });

  it("leaves out a filled path, which draws no box edge", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]).drawRectangle({ x: 300, y: 500, width: 14.5, height: 17.5, color: undefined, borderWidth: 0 });
    expect(await segmentsOfPdf(await doc.save())).toEqual([]);
  });
});

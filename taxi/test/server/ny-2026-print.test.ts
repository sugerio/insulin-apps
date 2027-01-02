import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { nySlipsReturn2026 } from "../support/ny-slips.ts";
import { overlapsOf, textsOf } from "../support/pdf.ts";
import { goldenInput } from "../support/golden.ts";

// New York's 2026 forms as printed (SUG-9200): the decimals of Form IT-216 and the codes of Forms IT-225 and IT-2, each
// inside its own fill-in field on tax.ny.gov's 2026 PDF (form-layout.yaml's SHA-256). The fields, in PDF points from the
// bottom left, as the PDFs give them: IT-216 (2026), page 2, lines 9 and 10 from x 450, 125 wide, and lines 18 and 20
// from x 450, 126 wide, each 10 high from y 664, 652, 375 and 351; IT-225 (2026), page 2, line 10a's code "10a_num", a
// comb of 3 cells from x 78, 36 wide, from y 647; IT-2 (2026), page 1, box 12a's code "12a_code", a comb from x 311,
// 23 wide, from y 600. Blank pages stand in for the forms, so what Taxi draws is all there is to read.

const rules = rulesFor("us", 2026)!;
const golden = (file: string): EngineInput => goldenInput(`us-2026/${file}`);

/** Blank pages in the form's place. */
async function blank(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

/** One form of the person's return, drawn on blank pages: each page's texts. */
async function printed(input: EngineInput, id: string) {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint })).find((each) => each.form.id === id)!;
  return textsOf(await buildReturnPdf([{ filled, template: await blank(filled.form.pages) }], () => ({ title: "Test", intro: [], sections: [] })));
}

/** The texts drawn inside a field's box: from x to x + width, their baseline from y to y + height. */
const inside = (page: { text: string; x: number; y: number; width: number }[], box: { x: number; y: number; width: number; height: number }) =>
  page.filter((item) => item.x >= box.x && item.x + item.width <= box.x + box.width && item.y >= box.y && item.y <= box.y + box.height).map((item) => item.text);

describe("printing New York's 2026 forms", () => {
  it("writes Form IT-216's lines 9 and 18 to the fourth decimal place, zeros included, and lines 10 and 20 as worked out, inside their boxes", async () => {
    // ny-nyc-hoh-care: New York AGI $22,000, so line 9 is 0.0175 and line 10 0.5325; all the care is for a child under
    // 4, so line 18 is 1.0000; and line 20 is the decimal of the Table for line 20 for a federal AGI of $22,000, 0.75.
    const pages = await printed(golden("ny-nyc-hoh-care"), "IT216");
    const page2 = pages[1]!;
    expect(inside(page2, { x: 450, y: 664, width: 125, height: 10 })).toEqual(["0.0175"]);
    expect(inside(page2, { x: 450, y: 652, width: 125, height: 10 })).toEqual(["0.5325"]);
    expect(inside(page2, { x: 450, y: 375, width: 126, height: 10 })).toEqual(["1.0000"]);
    expect(inside(page2, { x: 450, y: 351, width: 126, height: 10 })).toEqual(["0.75"]);
    expect(overlapsOf(page2)).toEqual([]);
  });

  it("marks Form IT-196's answer to \"over $209,850?\" in its own box: the 2026 form has No first, then Yes", async () => {
    // IT-196 (2026), page 3: the box beside "If No" from y 416 to 426, beside "If Yes" from y 392 to 402, both from x 57,
    // 10 wide. ny-nyc-high-income-itemized's line 19 is over $209,850, ny-itemized-gifts-floor's isn't.
    const yes = { x: 55, y: 390, width: 14, height: 14 };
    const no = { x: 55, y: 414, width: 14, height: 14 };
    const high = (await printed(golden("ny-nyc-high-income-itemized"), "IT196"))[2]!;
    expect([inside(high, yes), inside(high, no)]).toEqual([["X"], []]);
    const under = (await printed(golden("ny-itemized-gifts-floor"), "IT196"))[2]!;
    expect([inside(under, yes), inside(under, no)]).toEqual([[], ["X"]]);
  });

  it("writes Form IT-225's code 145 in line 10a's comb, beside the S printed before it, and Form IT-2's code W in box 12a's", async () => {
    const it225 = await printed(golden("ny-tips-server"), "IT225");
    expect(inside(it225[1]!, { x: 78, y: 645, width: 36, height: 12 }).join("")).toBe("145");
    const it2 = await printed(nySlipsReturn2026(), "IT2");
    expect(inside(it2[0]!, { x: 311, y: 598, width: 23, height: 12 }).join("")).toBe("W");
  });

  it("writes Form IT-112-R's columns, line 26 to the fourth decimal place and the credit on line 34, inside their boxes (SUG-12317)", async () => {
    // IT-112-R (2026): page 1, line 1's column A "1a dollarsR" from x 300.5, 113 wide, and column B "1b dollarsR" from x
    // 450.5, 113.5 wide, from y 576; page 2, line 26's "26R left" from x 450.5, 125 wide, from y 474, and line 34's from x
    // 450.5, 113.5 wide, from y 318; each 10 high. Whole dollars: the form prints ".00".
    const free = await printed(golden("ny-it112r-nj-limit-not-binding"), "IT112R");
    expect(inside(free[0]!, { x: 300.5, y: 576, width: 113, height: 10 })).toEqual(["80000"]);
    expect(inside(free[0]!, { x: 450.5, y: 576, width: 113.5, height: 10 })).toEqual(["80000"]);
    expect(inside(free[1]!, { x: 450.5, y: 474, width: 125, height: 10 })).toEqual(["0.9816"]);
    expect(inside(free[1]!, { x: 450.5, y: 318, width: 113.5, height: 10 })).toEqual(["2948"]);
    expect([overlapsOf(free[0]!), overlapsOf(free[1]!)]).toEqual([[], []]);
    const binds = await printed(golden("ny-it112r-nj-limit-binds"), "IT112R");
    expect(inside(binds[1]!, { x: 450.5, y: 474, width: 125, height: 10 })).toEqual(["1.0000"]);
    expect(inside(binds[1]!, { x: 450.5, y: 318, width: 113.5, height: 10 })).toEqual(["67952"]);
  });
});

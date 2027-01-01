import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildReturnPdf, type TooLong } from "../../src/app/server/lib/forms-pdf.ts";
import type { FilledForm } from "../../src/app/shared/engine/forms.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { GEORGIA, LETTERS, averyRay, compileForm } from "../support/print-settings.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";

// How Georgia's booklet pages are written in (SUG-12347 §2.2 and §3), drawn on a blank page: each character centred
// in its own box, a negative amount's minus sign in the box before its first digit (G1), names in capitals a letter to
// a box (G4), a name longer than its boxes left off for the worksheet, and a date's digits in the boxes either side of
// the two where the page prints its dashes (G5). A fictional form stands in for Form 500.

/** The page Taxi drew Form 1 on, read back, and the texts it left off for the worksheet. */
async function drawn(filled: FilledForm): Promise<{ texts: PageText[]; left: TooLong[] }> {
  const blank = await PDFDocument.create();
  blank.addPage([612, 792]);
  let left: TooLong[] = [];
  const bytes = await buildReturnPdf([{ filled, template: await blank.save() }], (tooLong) => {
    left = tooLong;
    return { title: "Test", intro: [], sections: [] };
  });
  return { texts: (await textsOf(bytes))[0]!, left };
}

/** The texts drawn on a baseline, left to right, with the middle of each. */
const onLine = (texts: PageText[], y: number) =>
  texts
    .filter((text) => Math.abs(text.y - y) < 0.5)
    .sort((a, b) => a.x - b.x)
    .map((text) => [text.text, Math.round((text.x + text.width / 2) * 100) / 100]);

/** The middle of each box of a comb for text from its first box's left edge. */
const middles = (x: number, cell: number, count: number) => Array.from({ length: count }, (_, index) => Math.round((x + cell * (index + 0.5)) * 100) / 100);

/** Form 1 filled in for Avery Ray (born 1980-01-01), under another name when given. */
function filled(fields: Record<string, unknown>, answers: Record<string, string | boolean>, name?: string): FilledForm {
  const { rules, evaluation } = averyRay(compileForm({ ...GEORGIA, fields }, LETTERS), answers);
  const facts = personalFacts(name ? { ...evaluation.input, people: [{ ...evaluation.input.people[0]!, name }] } : evaluation.input, "a");
  return fillForms(rules, evaluation, "a", facts)[0]!;
}

const EIGHT = LETTERS.digitCells["8"][2];

describe("drawing Georgia's boxes", () => {
  it("writes a negative amount's minus sign in the box before its first digit, each centred in its box", async () => {
    const { texts } = await drawn(filled({ "8": "answer.amount" }, { amount: "-76400" }));
    // ··,-76,400: the third box takes the sign.
    expect(onLine(texts, 450)).toEqual([["-", EIGHT[2]], ...["7", "6", "4", "0", "0"].map((digit, index) => [digit, EIGHT[3 + index]])]);
  });

  it("writes a positive amount's digits from the last box, with no sign, comma or point", async () => {
    const { texts } = await drawn(filled({ "8": "answer.amount" }, { amount: "40120" }));
    expect(onLine(texts, 450)).toEqual(["4", "0", "1", "2", "0"].map((digit, index) => [digit, EIGHT[3 + index]]));
    const most = await drawn(filled({ "8": "answer.amount" }, { amount: "-9999999" }));
    expect(onLine(most.texts, 450).map(([text]) => text)).toEqual(["-", "9", "9", "9", "9", "9", "9", "9"]);
  });

  it("writes a name a capital letter to a box from the first, and the date's digits around the printed dashes", async () => {
    const { texts, left } = await drawn(filled({ firstName: { text: "firstName" }, lastName: { text: "lastName" }, dob: { text: "birthDate" }, residency: { write: "1" } }, {}));
    expect(onLine(texts, 700)).toEqual([
      ...["A", "V", "E", "R", "Y"].map((letter, index) => [letter, middles(60, 14.5, 15)[index]]),
      ...["R", "A", "Y"].map((letter, index) => [letter, middles(300, 14.5, 20)[index]]),
    ]);
    const date = middles(60, 14.5, 10);
    expect(onLine(texts, 670)).toEqual([
      ["0", date[0]],
      ["1", date[1]],
      ["0", date[3]],
      ["1", date[4]],
      ["1", date[6]],
      ["9", date[7]],
      ["8", date[8]],
      ["0", date[9]],
    ]);
    expect(onLine(texts, 640)).toEqual([["1", 257.3]]);
    expect(left).toEqual([]);
  });

  it("writes a name that fills its boxes, and leaves one longer than them off for the worksheet, never cut", async () => {
    const fields = { firstName: { text: "firstName" }, lastName: { text: "lastName" } };
    // Fifteen letters, and twenty.
    const longest = await drawn(filled(fields, {}, "Maximilianaaaaa Abcdefghijklmnopqrst"));
    expect(onLine(longest.texts, 700)).toHaveLength(35);
    expect(longest.left).toEqual([]);
    const longer = await drawn(filled(fields, {}, "Maximilianaaaaab Abcdefghijklmnopqrstu"));
    expect(onLine(longer.texts, 700)).toEqual([]);
    expect(longer.left.map(({ key, text, why }) => [key, text, why])).toEqual([
      ["firstName", "MAXIMILIANAAAAAB", "long"],
      ["lastName", "ABCDEFGHIJKLMNOPQRSTU", "long"],
    ]);
  });
});

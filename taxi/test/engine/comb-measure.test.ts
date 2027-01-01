import { describe, expect, it } from "vitest";
import { amountCells, findCombs, letterComb, measureGaForm, type Comb, type Shape } from "../../scripts/form-measure.ts";

// Finding the boxes a page draws for one character each (Georgia's 2026 booklet pages, which have no fill-in fields:
// SUG-12347 §2.2), from its stroked line segments, on small made-up pages: combs of boxes about 14.5 points wide and 17
// to 18 high, the commas printed between an amount's groups of boxes, and two combs a box apart told apart by their top
// and bottom edges, which stop at each comb's ends.

const stroke = (x0: number, y0: number, x1: number, y1: number, page = 1): Shape => ({ page, paint: "stroke", x0, y0, x1, y1 });
/** A comb as one frame: its top and bottom edges whole, and each box's vertical edge. */
const framed = (x: number, y: number, cells: number, cell = 14.5, height = 18, page = 1): Shape[] => [
  stroke(x, y, x + cell * cells, y, page),
  stroke(x, y + height, x + cell * cells, y + height, page),
  ...Array.from({ length: cells + 1 }, (_, index) => stroke(x + cell * index, y, x + cell * index, y + height, page)),
];
/** A comb drawn box by box: each box's four edges. */
const boxByBox = (x: number, y: number, cells: number, cell = 14.5, height = 18): Shape[] =>
  Array.from({ length: cells }, (_, index) => {
    const left = x + cell * index;
    return [stroke(left, y, left + cell, y), stroke(left, y + height, left + cell, y + height), stroke(left, y, left, y + height), stroke(left + cell, y, left + cell, y + height)];
  }).flat();
const edges = (x: number, cells: number, cell = 14.5) => Array.from({ length: cells + 1 }, (_, index) => Math.round((x + cell * index) * 10) / 10);

describe("finding the combs a page draws", () => {
  it("finds a comb's box edges between its top and bottom edges", () => {
    expect(findCombs(framed(60, 700, 15))).toEqual([{ page: 1, edges: edges(60, 15), y0: 700, y1: 718 }]);
  });

  it("finds a comb drawn box by box as one comb", () => {
    expect(findCombs(boxByBox(300, 700, 20))).toEqual([{ page: 1, edges: edges(300, 20), y0: 700, y1: 718 }]);
  });

  it("tells apart two combs a box apart by their top and bottom edges (a first name's 15 boxes, then the middle initial's)", () => {
    expect(findCombs([...framed(60, 700, 15), ...framed(60 + 14.5 * 16, 700, 1)])).toEqual([
      { page: 1, edges: edges(60, 15), y0: 700, y1: 718 },
      { page: 1, edges: edges(60 + 14.5 * 16, 1), y0: 700, y1: 718 },
    ]);
  });

  it("leaves out a lone box edge, a table's rule and a box too tall or too short for a character", () => {
    const shapes = [stroke(40, 600, 580, 600), stroke(300, 560, 300, 580), ...framed(60, 500, 3, 14.5, 40), ...framed(60, 400, 3, 14.5, 6)];
    expect(findCombs(shapes)).toEqual([]);
  });

  it("orders the combs by page, from the top of the page, left to right", () => {
    const combs = findCombs([...framed(300, 650, 2, 14.5, 18, 2), ...framed(60, 650, 2), ...framed(300, 700, 2), ...framed(60, 700, 2)]);
    expect(combs.map(({ page, edges: [x], y0 }) => [page, x, y0])).toEqual([
      [1, 60, 700],
      [1, 300, 700],
      [1, 60, 650],
      [2, 300, 650],
    ]);
  });
});

describe("an amount's boxes and a comb for text", () => {
  // Form 500's line 8: eight boxes, two, three and three, from x 420.5 to 553.5, with 8.5 points for each printed comma.
  const line8 = [...framed(420.5, 450, 2), ...framed(458, 450, 3), ...framed(510, 450, 3)];

  it("takes an amount's groups on one row, a comma apart, as its boxes, each by its centre", () => {
    const combs = findCombs(line8);
    expect(combs).toHaveLength(3);
    expect(amountCells(combs, combs[2]!)).toEqual({ page: 1, y: 455.8, centres: [427.8, 442.3, 465.3, 479.8, 494.3, 517.3, 531.8, 546.3] });
    // A comb further than a comma from the next one isn't the same amount's.
    const apart = findCombs([...framed(300, 450, 3), ...framed(420.5, 450, 2), ...framed(458, 450, 3)]);
    expect(amountCells(apart, apart[2]!)!.centres).toHaveLength(5);
  });

  it("writes a comb for text as its first box's left edge, a baseline that centres a capital, its box width and its number", () => {
    const [comb] = findCombs(framed(60, 700, 15)) as [Comb];
    expect(letterComb(comb)).toEqual([1, 60, 705.8, 14.5, 15]);
    // Unevenly drawn boxes are refused: each character would be off its box.
    expect(() => letterComb({ page: 1, edges: [60, 74.5, 92, 106.5], y0: 700, y1: 718 })).toThrow(/boxes aren't the same width/);
  });
});

describe("placing Georgia's entries by their labels", () => {
  const text = (x: number, y: number, value: string, page = 1) => ({ page, x, y, width: 5 * value.length, text: value });
  // Form 500's first lines, as the booklet prints them: each label over its comb, and line 8's number left of its boxes.
  const items = [
    text(62, 722, "YOUR FIRST NAME"),
    text(302, 722, "LAST NAME"),
    text(62, 692, "YOUR DATE OF BIRTH"),
    text(180, 455, "8."),
    text(200, 455, "Federal adjusted gross income"),
    text(405, 455, "8."),
    text(555, 455, ".00"),
    text(62, 420, "W-2"),
  ];
  const shapes = [
    ...framed(60, 700, 15),
    ...framed(300, 700, 20),
    ...framed(60, 670, 10),
    ...framed(420.5, 450, 2),
    ...framed(458, 450, 3),
    ...framed(510, 450, 3),
    // A tick box just left of its label.
    ...framed(44, 417, 1, 14, 14),
  ];

  it("takes the comb under a label for text, the boxes right of a line's number for an amount, and a box by its label for a tick", () => {
    const measured = measureGaForm(items, shapes, {
      firstName: { kind: "letters", page: 1, label: "YOUR FIRST NAME" },
      lastName: { kind: "letters", page: 1, label: "LAST NAME" },
      birthDate: { kind: "letters", page: 1, label: "YOUR DATE OF BIRTH" },
      "8": { kind: "amount", page: 1, label: "8." },
      w2: { kind: "tick", page: 1, label: "W-2" },
    });
    expect(measured.letters).toEqual({ firstName: [1, 60, 705.8, 14.5, 15], lastName: [1, 300, 705.8, 14.5, 20], birthDate: [1, 60, 675.8, 14.5, 10] });
    expect(measured.digitCells).toEqual({ "8": [1, 455.8, [427.8, 442.3, 465.3, 479.8, 494.3, 517.3, 531.8, 546.3]] });
    expect(measured.ticks).toEqual({ w2: [1, 51, 424] });
    expect(measured.rows).toEqual({});
  });

  it("refuses a label the page doesn't print, and one with no comb where it should be", () => {
    expect(() => measureGaForm(items, shapes, { x: { kind: "letters", page: 1, label: "SUFFIX" } })).toThrow('x: no "SUFFIX" on page 1');
    expect(() => measureGaForm(items, shapes, { x: { kind: "letters", page: 1, label: "W-2" } })).toThrow("x: no comb under \"W-2\" on page 1");
    expect(() => measureGaForm(items, shapes, { x: { kind: "amount", page: 1, label: "YOUR DATE OF BIRTH" } })).toThrow("x: no boxes right of \"YOUR DATE OF BIRTH\" on page 1");
  });
});

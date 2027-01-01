// Measures where things go on a CRA print form, from what the PDF draws: its text (row numbers, line codes, labels) and
// its lines and white boxes. scripts/form-layout.ts reads the PDF and writes the result to form-layout.yaml; this module
// only measures, so the tests can give it pages of their own.
//
// An amount box of a CRA form is a white box with a short vertical line in it: the line between dollars and cents.
// A row's number is printed just right of its box, and a box with only a line code (no row number) has the code just
// left of it. So a row's place is the page, the x of that line, and the row number's (or code's) baseline. Taking the
// line from the drawing, not from a fixed distance to the number, works whether the numbers are set at x 576, 573 or
// 570, left-aligned or centred, and for the forms whose boxes are only an underline with a tick (T2125).
//
// A box with no cents line is listed in `plain`, and its x is the box's right end: a narrow box after a code holds a
// whole number (a count of months), and a plain underline (T776) holds an amount written with its decimal point. A row
// with more boxes on its line (a "you / your spouse" table, an amount carried in from another line, the columns of an
// expense table) lists every box's x, left to right, in `columns`; a bracket table's row lists its preprinted columns.
// Rows whose box already holds a printed amount are listed in `printed`, so nothing is written over them.
//
// Places that aren't amount rows (Step 1 of the T1) are found by the label printed at them: a text box is the white
// box under its label, a date's boxes are the white box under its label cut into cells by its ticks, and a tick box is
// the small square on its label's line.
//
// Revenu Québec draws its forms (the TP-1 and its schedules) another way, so they have their own measuring,
// measureRqForm, below.

export interface TextItem {
  page: number;
  x: number;
  /** The baseline. */
  y: number;
  width: number;
  text: string;
  /** The font's height; Revenu Québec's line numbers are told from other numbers by it. */
  height?: number;
}

/** A path the page draws, by its bounding box: a stroked line or a filled box. */
export interface Shape {
  page: number;
  paint: "stroke" | "fill";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type PlaceKind = "text" | "comb" | "tick" | "amount";
/** A place found by its label: the first item on the page that starts with `label` (below the item starting with `below`). */
export interface LabelPlace {
  kind: PlaceKind;
  page: number;
  label: string;
  below?: string;
}
/** On a Revenu Québec form, a place found by the line number printed in the frame at its left. */
export interface LinePlace {
  kind: "text" | "comb" | "tick";
  page: number;
  line: string;
}
export type PlaceSpec = LabelPlace | LinePlace;

export type Point = [page: number, x: number, y: number];
export interface Measured {
  rows: Record<string, Point>;
  columns?: Record<string, number[]>;
  printed?: string[];
  plain?: string[];
  /** Text: page, where the text starts, its baseline, and the room it has. */
  text?: Record<string, [page: number, x: number, y: number, width: number]>;
  /**
   * One character per box (a date, or a decimal's digits after FTB 3506's printed point): page, the first cell's left
   * edge, the baseline, and the cell width; a fill-in form's comb also has its number of cells (its MaxLen).
   */
  combs?: Record<string, [page: number, x: number, y: number, cell: number, cells?: number]>;
  /** An amount one digit per box, each box measured: page, the baseline, each dollar box's centre and each cents box's (none in whole dollars: Georgia's). */
  digitCells?: Record<string, [page: number, y: number, dollars: number[], cents?: number[]]>;
  /** A comb for text (Georgia's): page, its first box's left edge, the baseline, the box width and the number of boxes. */
  letters?: Record<string, [page: number, x: number, y: number, cell: number, cells: number]>;
  /** The centre of a tick box, and its width and height when the form's entry asks for them (an oval filled to it). */
  ticks?: Record<string, Point | [page: number, x: number, y: number, width: number, height: number]>;
}

/** Helvetica widths, per 1000 em, of what a preprinted amount holds. */
const WIDTH: Record<string, number> = { ",": 278, ".": 278 };
const widthOf = (char: string) => WIDTH[char] ?? 556;
/**
 * How far left of a row number its cents line can be: 24 points on most forms, 13 on the T2125. Nearer than 10 is the
 * box's own right edge (a total's box is outlined).
 */
const ROW_REACH = [10, 40];
/**
 * How far right of the end of a line code the cents line of its box can be: 65 points for a standard box. Nearer than
 * 20 is the edge of the code's own black box.
 */
const CODE_REACH = [20, 100];
/** A label's baseline may sit this far outside the box's height (an underlined box's number is set above the line). */
const BAND = 2.5;

interface CentsLine {
  page: number;
  x: number;
  y0: number;
  y1: number;
}

export function measureForm(items: TextItem[], shapes: Shape[], places: Record<string, PlaceSpec> = {}): Measured {
  const ticks: CentsLine[] = shapes
    .filter((shape) => shape.paint === "stroke" && shape.x1 - shape.x0 < 0.5 && shape.y1 - shape.y0 >= 4 && shape.y1 - shape.y0 <= 120)
    .map((shape) => ({ page: shape.page, x: round((shape.x0 + shape.x1) / 2), y0: shape.y0, y1: shape.y1 }));
  // A box for digits (a SIN, a date) has a tick between every two cells: a run of three or more ticks less than 20
  // points apart. A cents line has at most the box's right edge that near.
  const sameRun = (a: CentsLine, b: CentsLine) => a !== b && a.page === b.page && Math.abs(a.x - b.x) < 20 && Math.abs(a.y0 - b.y0) < 1;
  // A cents line is inside its box: the box (filled white, or outlined), or the underline at its foot, goes on past it on
  // both sides. A box's own edges, and the edges of a line code's black box, aren't. (A box is at most 120 points high
  // and 200 wide; a part's frame and the page's grey background aren't boxes.)
  const inBox = (line: CentsLine) =>
    shapes.some(
      (shape) =>
        shape.page === line.page &&
        shape.x0 < line.x - 5 &&
        shape.x1 > line.x + 5 &&
        (shape.y1 - shape.y0 < 0.5
          ? shape.paint === "stroke" && Math.abs(shape.y0 - line.y0) < 1
          : shape.y1 - shape.y0 <= 120 && shape.x1 - shape.x0 <= 200 && shape.y0 <= line.y0 + 1 && shape.y1 >= line.y1 - 1),
    );
  const lines = ticks.filter((line) => {
    if (!inBox(line)) return false;
    const near = ticks.filter((other) => sameRun(line, other));
    return near.length === 0 || (near.length === 1 && !ticks.some((other) => other !== line && sameRun(near[0]!, other)));
  });
  const fills = shapes.filter((shape) => shape.paint === "fill");
  // A plain underline to write on, with no cents line: an amount sits just above it.
  const underlines = shapes.filter(
    (shape) =>
      shape.paint === "stroke" &&
      shape.y1 - shape.y0 < 0.5 &&
      shape.x1 - shape.x0 >= 30 &&
      shape.x1 - shape.x0 <= 200 &&
      !ticks.some((tick) => tick.page === shape.page && tick.x > shape.x0 && tick.x < shape.x1 && Math.abs(tick.y0 - shape.y0) < 1),
  );
  const onUnderline = (line: Shape): number => round(line.y0 + 2.3);
  /** How far a baseline is from a line's height: 0 when within it. */
  const off = (line: CentsLine, y: number) => Math.max(0, line.y0 - y, y - line.y1);
  /** The cents line on this baseline whose x is in the range, the one nearest the label. */
  const lineAt = (page: number, y: number, from: number, to: number, prefer: "left" | "right") =>
    lines
      .filter((line) => line.page === page && line.x >= from && line.x <= to && off(line, y) <= BAND)
      .sort((a, b) => off(a, y) - off(b, y) || (prefer === "right" ? b.x - a.x : a.x - b.x))[0];

  const rows: Record<string, Point> = {};
  const plain: string[] = [];
  /** A code's underlines, left to right: the first is its box, the others the table's other columns. */
  const codeColumns: Record<string, number[]> = {};
  const rowLines = new Map<string, CentsLine>();
  const seen = new Set<string>();
  for (const item of [...items].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)) {
    // Row numbers ("1", "125", the T2125's "3A", a lettered amount "A") are right of their box; a number nearby with no
    // box is something else (a question's number in Step 1, a tick box's option).
    if (!/^(\d{1,3}[A-Z]?|[A-Z])$/.test(item.text) || item.x < 300) continue;
    const line = lineAt(item.page, item.y, item.x - ROW_REACH[1]!, item.x - ROW_REACH[0]!, "right");
    // Or an underline ending just left of the number, which is set a little above it.
    const under = line ? undefined : underlines.find((each) => each.page === item.page && each.x1 >= item.x - 12 && each.x1 <= item.x && each.y0 <= item.y + 1 && each.y0 >= item.y - 6);
    if (!line && !under) continue;
    // A number printed again (a chart below the form's lines, a second part restarting at 1) is keyed by its page, and
    // by its order on that page when the page has it twice: p7:10, then p7:10.2.
    let key = seen.has(item.text) ? `p${item.page}:${item.text}` : item.text;
    for (let count = 2; key in rows; count += 1) key = `p${item.page}:${item.text}.${count}`;
    seen.add(item.text);
    if (line) {
      // The amount sits on the row number's baseline; a few numbers are set on or below their box's foot, and then the
      // amount sits just above it instead, as in every other box.
      rows[key] = [item.page, line.x, round(item.y < line.y0 + 0.5 ? line.y0 + 2.3 : item.y)];
      rowLines.set(key, line);
    } else {
      rows[key] = [item.page, round(under!.x1), onUnderline(under!)];
      plain.push(key);
    }
  }

  // A box with a line code at its left and no row number of its own (inner columns, the gross amount left of a net
  // one, the refund and balance owing): keyed by the code. A numbered row's own code is left of that row's box.
  const numbered = [...rowLines.values()];
  for (const item of items) {
    if (!/^\d{4,5}$/.test(item.text) || (item.text.length === 5 && Math.abs(item.width - 22.8) > 0.6) || item.text in rows) continue;
    const end = item.x + item.width;
    const line = lineAt(item.page, item.y, end + CODE_REACH[0]!, end + CODE_REACH[1]!, "left");
    if (line) {
      if (!numbered.includes(line)) rows[item.text] = [item.page, line.x, round(item.y)];
      continue;
    }
    // No cents line: a narrow box for a whole number, right after the code's own black box.
    const box = fills.find((fill) => fill.page === item.page && fill.x0 >= end - 1 && fill.x0 <= end + 8 && fill.x1 - fill.x0 >= 10 && item.y >= fill.y0 - BAND && item.y <= fill.y1);
    if (box) {
      rows[item.text] = [item.page, round(box.x1), round(item.y)];
      plain.push(item.text);
      continue;
    }
    // Or an underline starting just right of the code, and the underlines right of it on the same line.
    const under = underlines.find((each) => each.page === item.page && each.x0 >= end && each.x0 <= end + 15 && Math.abs(each.y0 - (item.y - 2.5)) <= 4);
    if (under) {
      rows[item.text] = [item.page, round(under.x1), onUnderline(under)];
      plain.push(item.text);
      const beside = underlines.filter((each) => each.page === item.page && each.x0 > under.x1 && Math.abs(each.y0 - under.y0) < 0.5).map((each) => round(each.x1));
      if (beside.length > 0) codeColumns[item.text] = [round(under.x1), ...beside.sort((a, b) => a - b)];
    }
  }

  const columns: Record<string, number[]> = { ...codeColumns };
  for (const [key, [page, x, y]] of Object.entries(rows)) {
    if (key in columns) continue;
    // A bracket table: a row with preprinted amounts ("57,375.00") in two or more columns; the columns are where the
    // printed amounts' decimal points are.
    const amounts = items.filter((item) => item.page === page && Math.abs(item.y - y) < 3 && /^[\d,]+\.\d\d$/.test(item.text)).sort((a, b) => a.x - b.x);
    if (amounts.length >= 2) {
      columns[key] = amounts.map((item) => {
        const chars = [...item.text];
        const total = chars.reduce((sum, char) => sum + widthOf(char), 0);
        const dot = chars.indexOf(".");
        const before = chars.slice(0, dot).reduce((sum, char) => sum + widthOf(char), 0) + widthOf(".") / 2;
        return round(item.x + (item.width * before) / total);
      });
      continue;
    }
    // Other boxes left of the row's box, standing on the same line: a second column, an amount carried in ("amount from
    // line 76 [ ] ÷ 14.5%"), or a plain box for a count ("[ ] × $8,000"): a white box or a short underline with no
    // cents line and nothing printed in it.
    const own = rowLines.get(key);
    if (!own) continue;
    const empty = (x0: number, x1: number) =>
      !lines.some((line) => line.page === page && line.x > x0 && line.x < x1 && off(line, y) <= BAND) &&
      !items.some((item) => item.page === page && Math.abs(item.y - y) < 4 && item.x + item.width > x0 + 1 && item.x < x1 - 1);
    const besideCents = lines.filter((line) => line.page === page && line.x < x - 30 && Math.abs(line.y0 - own.y0) < 3).map((line) => line.x);
    const besidePlain = [
      ...fills.filter((fill) => fill.page === page && fill.y1 - fill.y0 <= 30 && fill.x1 - fill.x0 >= 15 && fill.x1 - fill.x0 <= 140 && Math.abs(fill.y0 - own.y0) < 3),
      ...underlines.filter((line) => line.page === page && Math.abs(line.y0 - own.y0) < 3),
    ]
      .filter((box) => box.x1 < x - 30 && empty(box.x0, box.x1))
      // A box touching one with a cents line is that box's sign area.
      .filter((box) => !fills.some((other) => other.page === page && (Math.abs(other.x0 - box.x1) < 1 || Math.abs(other.x1 - box.x0) < 1) && Math.abs(other.y0 - box.y0) < 1 && !empty(other.x0, other.x1)))
      .map((box) => round(box.x1))
      // A white box drawn with its own underline is one box.
      .filter((each, index, all) => !all.some((other, at) => at < index && Math.abs(other - each) < 3));
    if (besideCents.length + besidePlain.length === 0) continue;
    const all = [...new Set([...besideCents, ...besidePlain, x])].sort((a, b) => a - b);
    columns[key] = all;
    all.forEach((each, index) => {
      if (besidePlain.includes(each) && !besideCents.includes(each)) plain.push(`${key}@${index + 1}`);
    });
  }

  // A box that already holds a printed amount (a base amount, "294.00"): nothing is written there.
  // A plain box ends at its x; a box with a cents line goes on 18 points past it.
  const printed = Object.entries(rows)
    .filter(([key, [page, x, y]]) => {
      const end = plain.includes(key) ? x : x + 18;
      return items.some((item) => item.page === page && Math.abs(item.y - y) < 4 && item.x + item.width > end - 86 && item.x < end && /^\$?[\d,]*\d(\.\d+)?%?$/.test(item.text) && !/^\d{4,5}$/.test(item.text));
    })
    .map(([key]) => key);

  const text: NonNullable<Measured["text"]> = {};
  const combs: NonNullable<Measured["combs"]> = {};
  const tickBoxes: NonNullable<Measured["ticks"]> = {};
  for (const [key, spec] of Object.entries(places)) {
    if (!("label" in spec)) throw new Error(`${key}: a CRA form's places are found by their labels`);
    const label = labelOf(items, spec, key);
    const fail = (what: string): never => {
      throw new Error(`${key}: no ${what} near "${spec.label}" on page ${spec.page}`);
    };
    if (spec.kind === "text" || spec.kind === "comb") {
      // The white box under the label, overlapping it.
      const reach = spec.kind === "text" ? 25 : 30;
      const box = fills
        .filter((fill) => {
          const height = fill.y1 - fill.y0;
          return fill.page === spec.page && height >= 8 && height <= 16 && fill.x1 - fill.x0 >= 30 && fill.y1 <= label.y + 1 && fill.y1 >= label.y - reach;
        })
        .filter((fill) => (spec.kind === "text" ? fill.x0 <= label.x + 3 && fill.x1 >= label.x + 10 : fill.x0 <= label.x + label.width / 2 && fill.x1 >= label.x + label.width / 2))
        .sort((a, b) => b.y1 - a.y1)[0];
      if (!box) fail("box");
      if (spec.kind === "text") {
        text[key] = [spec.page, round(box!.x0 + 2), round(box!.y0 + 2.5), round(box!.x1 - box!.x0 - 4)];
      } else {
        // The cells' dividers are ticks inside the box; the first cell starts one cell left of the first tick.
        const ticksIn = shapes
          .filter((shape) => shape.page === spec.page && shape.paint === "stroke" && shape.x1 - shape.x0 < 0.5 && shape.x0 > box!.x0 + 1 && shape.x0 < box!.x1 - 1 && shape.y0 < box!.y1 && shape.y1 > box!.y0 - 1)
          .map((shape) => shape.x0)
          .sort((a, b) => a - b);
        if (ticksIn.length < 2) fail("date cells");
        const cell = Math.min(...ticksIn.slice(1).map((x, index) => x - ticksIn[index]!));
        combs[key] = [spec.page, round(ticksIn[0]! - cell), round(box!.y0 + 2.3), round(cell)];
      }
    } else if (spec.kind === "tick") {
      tickBoxes[key] = tickBy(fills, spec, label) ?? fail("tick box");
    } else {
      // An amount box right of a label with no row number: its cents line, the baseline at the box's foot.
      const line = lines.filter((each) => each.page === spec.page && each.x > label.x + label.width && off(each, label.y) <= 3).sort((a, b) => b.x - a.x)[0];
      if (!line) fail("amount box");
      rows[key] = [spec.page, line!.x, round(line!.y0 + 2.3)];
    }
  }

  return {
    rows,
    ...(Object.keys(columns).length > 0 ? { columns } : {}),
    ...(printed.length > 0 ? { printed } : {}),
    ...(plain.length > 0 ? { plain } : {}),
    ...(Object.keys(text).length > 0 ? { text } : {}),
    ...(Object.keys(combs).length > 0 ? { combs } : {}),
    ...(Object.keys(tickBoxes).length > 0 ? { ticks: tickBoxes } : {}),
  };
}

// Revenu Québec draws its forms (the TP-1 and its schedules, on pages of 603 by 774 points) differently: each line's
// number is printed in a small frame just left of its box, in columns that differ from form to form, and several boxes
// can share a line (the TP-1's lines 96 to 98.2, a work chart's "you" and "your spouse" columns). A box's dollars and
// cents are split by a vertical line, often a dotted one drawn over a solid one, 18 points before the box's right end.
// So a row is found from its number: its cents line is a vertical line right of the number's frame, through the
// number's baseline, with the box's bottom line (3 points below the baseline) running on 16.5 to 20.5 points past it.
// Nothing is assumed about how far the box is from the number, so every column of every schedule is found the same
// way; and a long line down a column of boxes isn't taken for another row's, as the bottom line has to be on this
// row. A decimal line is printed as its number and a smaller digit ("377" "1": line 377.1), or as one item ("40.6").
//
// Other boxes on a row's line, before the next number, are its columns (a work chart's spouse column, Schedule F's
// "more than $63,060"); a number printed again on its own line is the same line in another column. A number printed
// again elsewhere is keyed by its page (p3:199), then by its order on that page (p2:64#2): "." already marks a decimal
// line. A numbered box with no cents line (a code, a count of months) is plain, its x the box's right end; a frame with
// a check box or a box of digit cells beside it is no row. Step 1's boxes are found by their line numbers too.

/** Revenu Québec's line numbers are 7 to 7.5 points high; the text around them is 8.5 or more, a date's printed digits 9. */
const RQ_NUMBER_HEIGHT = [6.5, 8];
/**
 * How far right of its cents line a box ends: 18 points, give or take the drawing's rounding. A number's frame is 14.5
 * to 15.5 points wide, so its left edge isn't taken for a cents line.
 */
const RQ_CENTS = [16.5, 20.5];
/** A code's box (box 449 of the TP-1) has a cell for each digit: at most 40 points wide, where a SIN's or a date's is wider. */
const RQ_CODE_WIDTH = 40;

interface RqNumber {
  page: number;
  x: number;
  /** Where the number (and a decimal line's digit) ends. */
  end: number;
  y: number;
  line: string;
  items: TextItem[];
}

export function measureRqForm(items: TextItem[], shapes: Shape[], places: Record<string, PlaceSpec> = {}): Measured {
  const numbers = rqNumbers(items);
  const numberItems = new Set(numbers.flatMap((number) => number.items));
  const verticals = shapes.filter((shape) => shape.paint === "stroke" && shape.x1 - shape.x0 < 0.5 && shape.y1 - shape.y0 >= 2.5);
  const fills = shapes.filter((shape) => shape.paint === "fill");
  /**
   * A vertical line through a box on this baseline (a box runs from about 3 points below it to 9 above), at least 8
   * points of it: the strokes of the small letters printed under a date's boxes are shorter.
   */
  const crosses = (line: Shape, y: number) => line.y0 <= y + 1 && line.y1 >= y + 4 && line.y1 - line.y0 >= 8;
  /** A line the box's full height: its edge, not one of the short ticks between a date's digits. */
  const spans = (line: Shape, y: number) => line.y0 <= y + 0.5 && line.y1 >= y + 7;
  /** A tick between digit cells: rising from the box's foot, short of its top. */
  const tick = (line: Shape, y: number) => line.y0 <= y + 1 && line.y1 >= y && !spans(line, y);
  /** The bottom line of a box on this baseline, from the cents line (or before it) to the box's right end. */
  const centsPartAt = (page: number, x: number, y: number) =>
    shapes.some(
      (shape) =>
        shape.page === page &&
        shape.paint === "stroke" &&
        shape.y1 - shape.y0 < 0.5 &&
        shape.y0 >= y - 4.5 &&
        shape.y0 <= y - 1 &&
        shape.x0 <= x + 1 &&
        shape.x1 >= x + RQ_CENTS[0]! &&
        shape.x1 <= x + RQ_CENTS[1]!,
    );
  /** The right edge of the frame around a number: a vertical line, or a framed box, just past it. */
  const frameOf = (number: RqNumber): number | undefined => {
    const edges = shapes
      .filter((shape) => shape.page === number.page && shape.x1 >= number.end - 0.5 && shape.x1 <= number.end + 8 && shape.y0 <= number.y + 1 && shape.y1 >= number.y + 4)
      .filter((shape) => (shape.x1 - shape.x0 < 0.5 ? shape.paint === "stroke" : shape.x0 <= number.x + 1 && shape.x1 - shape.x0 <= 25))
      .map((shape) => shape.x1);
    return edges.length > 0 ? Math.min(...edges) : undefined;
  };
  /** The next number on the line: a box ends before its frame, which starts up to 6 points left of the number. */
  const limitOf = (number: RqNumber) =>
    Math.min(...numbers.filter((other) => other.page === number.page && other.x > number.x && Math.abs(other.y - number.y) < 4).map((other) => other.x - 8), Infinity);
  /** A check box: a small square just right of the frame. */
  const checkBoxBeside = (number: RqNumber, frame: number) =>
    fills.find((fill) => {
      const size = fill.x1 - fill.x0;
      return fill.page === number.page && size >= 7 && size <= 13 && Math.abs(fill.y1 - fill.y0 - size) < 1 && fill.x0 >= frame - 1 && fill.x0 <= frame + 12 && Math.abs((fill.y0 + fill.y1) / 2 - (number.y + 3)) <= 6;
    });

  const rows: Record<string, Point> = {};
  const lineOf = new Map<string, string>();
  const columns: Record<string, number[]> = {};
  const plain: string[] = [];
  const widths = new Map<string, number>();
  const seen = new Set<string>();
  for (const number of numbers) {
    const framed = frameOf(number);
    const frame = framed ?? number.end;
    // A numbered check box ("check box 403") holds no amount.
    if (checkBoxBeside(number, frame)) continue;
    const limit = limitOf(number);
    const cents = [
      ...new Set(
        verticals
          .filter((line) => line.page === number.page && line.x0 > frame + 6 && line.x0 < limit && crosses(line, number.y) && centsPartAt(number.page, line.x0, number.y))
          .map((line) => round(line.x0)),
      ),
    ]
      .sort((a, b) => a - b)
      .filter((x, index, all) => index === 0 || x - all[index - 1]! > 1);
    let boxes = cents;
    let isPlain = false;
    if (cents.length === 0) {
      // No cents line: a plain box from the frame to its right end, if it is one (a framed number, and digit cells only
      // in a code's narrow box). It ends at its right edge, or where its white fill or its bottom line ends; a rate's
      // box ends at its printed "%".
      if (framed === undefined) continue;
      const edge = Math.min(...verticals.filter((line) => line.page === number.page && line.x0 > frame + 6 && line.x0 < limit && spans(line, number.y)).map((line) => line.x0));
      let right = Math.min(
        edge,
        ...fills.filter((fill) => fill.page === number.page && fill.x0 >= frame - 0.5 && fill.x0 <= frame + 6 && fill.x1 < limit && fill.y0 <= number.y + 1 && fill.y1 >= number.y + 4 && fill.x1 - fill.x0 <= 200).map((fill) => fill.x1),
        ...shapes
          .filter((line) => line.page === number.page && line.paint === "stroke" && line.y1 - line.y0 < 0.5 && line.y0 >= number.y - 4.5 && line.y0 <= number.y - 1 && line.x0 >= frame - 0.5 && line.x0 <= frame + 6 && line.x1 < limit)
          .map((line) => line.x1),
      );
      const end = Number.isFinite(edge) ? edge : right;
      const cells = verticals.filter((line) => line.page === number.page && line.x0 > frame + 6 && line.x0 < end - 1 && tick(line, number.y));
      if (cells.length > 0 && end - frame > RQ_CODE_WIDTH) continue;
      const percent = items.find((item) => item.page === number.page && item.text === "%" && Math.abs(item.y - number.y) < 3 && item.x > frame + 6 && item.x < right);
      if (percent) right = percent.x;
      if (!Number.isFinite(right) || right - frame < 14 || right - frame > 200) continue;
      boxes = [round(right)];
      isPlain = true;
    }
    // The same number again on its line: another column of that line.
    const same = Object.keys(rows).find((key) => lineOf.get(key) === number.line && rows[key]![0] === number.page && Math.abs(rows[key]![2] - number.y) < 1);
    if (same) {
      const all = [...(columns[same] ?? [rows[same]![1]]), ...boxes];
      columns[same] = all;
      if (isPlain) plain.push(`${same}@${all.length}`);
      continue;
    }
    let key = seen.has(number.line) ? `p${number.page}:${number.line}` : number.line;
    for (let count = 2; key in rows; count += 1) key = `p${number.page}:${number.line}#${count}`;
    seen.add(number.line);
    lineOf.set(key, number.line);
    rows[key] = [number.page, boxes[0]!, round(number.y)];
    widths.set(key, boxes[0]! - frame);
    if (boxes.length > 1) columns[key] = boxes;
    if (isPlain) plain.push(key);
  }

  // A box that already holds a printed amount ("42,090 00"): nothing is written there.
  const printed = Object.entries(rows)
    .filter(([key, [page, x, y]]) => {
      const [from, to] = plain.includes(key) ? [x - widths.get(key)!, x] : [x - 60, x + 18];
      return items.some((item) => !numberItems.has(item) && item.page === page && Math.abs(item.y - y) < 4 && item.x + item.width > from + 1 && item.x < to - 1 && /^\$?[\d,]*\d(\.\d+)?%?$/.test(item.text));
    })
    .map(([key]) => key);

  const text: NonNullable<Measured["text"]> = {};
  const combs: NonNullable<Measured["combs"]> = {};
  const tickBoxes: NonNullable<Measured["ticks"]> = {};
  for (const [key, spec] of Object.entries(places)) {
    if ("label" in spec) {
      // An answer's tick box ("Yes", "No"), by the option's label.
      if (spec.kind !== "tick") throw new Error(`${key}: a Revenu Québec form's boxes are found by their line numbers`);
      // Revenu Québec prints a tick box before its label ("1 [ ] Yes"): the nearest box after it is the next option's. The
      // box can be drawn as an outline only.
      tickBoxes[key] = tickBy(shapes, spec, labelOf(items, spec, key), "before") ?? fail(key, `no tick box before "${spec.label}" on page ${spec.page}`);
      continue;
    }
    const number = numbers.find((each) => each.page === spec.page && each.line === spec.line) ?? fail(key, `no line ${spec.line} on page ${spec.page}`);
    const frame = frameOf(number) ?? fail(key, `line ${spec.line} has no frame`);
    if (spec.kind === "tick") {
      const square = checkBoxBeside(number, frame) ?? fail(key, `no check box beside line ${spec.line}`);
      tickBoxes[key] = [spec.page, round((square.x0 + square.x1) / 2), round((square.y0 + square.y1) / 2)];
      continue;
    }
    // A box starts 3 points right of its number's frame and ends at the next line its full height.
    const left = frame + 3;
    const right = Math.min(...verticals.filter((line) => line.page === spec.page && line.x0 > frame + 6 && spans(line, number.y)).map((line) => line.x0));
    if (!Number.isFinite(right)) fail(key, `no box beside line ${spec.line}`);
    if (spec.kind === "text") {
      text[key] = [spec.page, round(left + 2), round(number.y), round(right - left - 4)];
    } else {
      // Each tick is drawn twice (solid, then dotted over it).
      const cells = [
        ...new Set(
          verticals.filter((line) => line.page === spec.page && line.x0 > left + 1 && line.x0 < right - 1 && tick(line, number.y)).map((line) => round(line.x0)),
        ),
      ].sort((a, b) => a - b);
      if (cells.length < 2) fail(key, `no date cells beside line ${spec.line}`);
      const cell = Math.min(...cells.slice(1).map((x, index) => x - cells[index]!));
      combs[key] = [spec.page, round(cells[0]! - cell), round(number.y), round(cell)];
    }
  }

  return {
    rows,
    ...(Object.keys(columns).length > 0 ? { columns } : {}),
    ...(printed.length > 0 ? { printed } : {}),
    ...(plain.length > 0 ? { plain } : {}),
    ...(Object.keys(text).length > 0 ? { text } : {}),
    ...(Object.keys(combs).length > 0 ? { combs } : {}),
    ...(Object.keys(tickBoxes).length > 0 ? { ticks: tickBoxes } : {}),
  };
}

/**
 * A place on a Wisconsin form that has no fields, found by what it prints: a text box under its label, from the
 * label's left to the next text on the label's line (`text`), or the digits of a decimal just after the point the form
 * prints on a line (`after`: Schedule WI-2441's line 11, "X.", where the decimal's digits are written).
 */
export type WiPlace = { kind: "text"; page: number; label: string } | { kind: "after"; page: number; line: string; printed: string };

/** How far below its label a Wisconsin form's name is written: the label sits at the top of its box. */
const WI_TEXT_BELOW = 14;

/**
 * A Wisconsin form the Department of Revenue publishes without fields (Schedule WI-2441, "fillable" though it has
 * none). It is in whole dollars, each amount's cents printed at the right end of the line to write on, ".00", on the
 * baseline of the line number printed left of it ("3" to "14"): that is the row, at the x where ".00" starts, so the
 * dollars end just before it (as on the Department's fill-in forms, whose boxes end there). A ".00" with no line number
 * on its baseline (a table's column) isn't a row. The other places are named (WiPlace).
 */
export function measureWiForm(items: TextItem[], places: Record<string, WiPlace> = {}): Measured {
  const sameLine = (a: TextItem, b: TextItem) => a.page === b.page && Math.abs(a.y - b.y) <= 2;
  const isNumber = (item: TextItem) => /^\d{1,2}[a-z]?$/.test(item.text);
  const rows: Record<string, Point> = {};
  const counts = new Set<string>();
  const text: NonNullable<Measured["text"]> = {};
  for (const cents of items.filter((item) => item.text === ".00")) {
    const number = items.filter((item) => sameLine(item, cents) && item.x < cents.x && isNumber(item)).sort((a, b) => b.x - a.x)[0];
    if (!number) continue;
    if (number.text in rows) fail(number.text, `the form prints line ${number.text} with ".00" twice`);
    rows[number.text] = [cents.page, round(cents.x), round(cents.y)];
  }
  for (const [key, place] of Object.entries(places)) {
    if (place.kind === "text") {
      const labels = items.filter((item) => item.page === place.page && item.text.startsWith(place.label));
      if (labels.length !== 1) fail(key, `"${place.label}" is on page ${place.page} ${labels.length} times`);
      const label = labels[0]!;
      const next = items.filter((item) => sameLine(item, label) && item.x > label.x + label.width).sort((a, b) => a.x - b.x)[0];
      if (!next) fail(key, `nothing is printed after "${place.label}" on its line, to end its box`);
      text[key] = [place.page, round(label.x + 2), round(label.y - WI_TEXT_BELOW), round(next.x - label.x - 8)];
      continue;
    }
    // The line's number printed at the right, beside its box (not the one at the left of the page), and the mark
    // printed on its line: a count of two digits ends 2 digits' width after it (forms-pdf.ts ends a count 2.5 left of x).
    const number = items.filter((item) => item.page === place.page && item.text === place.line).sort((a, b) => b.x - a.x)[0];
    if (!number) fail(key, `page ${place.page} prints no line ${place.line}`);
    const marks = items.filter((item) => sameLine(item, number) && item.x > number.x && item.text === place.printed);
    if (marks.length !== 1) fail(key, `line ${place.line} prints "${place.printed}" ${marks.length} times`);
    const mark = marks[0]!;
    rows[key] = [place.page, round(mark.x + mark.width + 2 * 0.556 * 9 + 3), round(mark.y)];
    counts.add(key);
  }
  const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })));
  return {
    rows: sorted(rows),
    plain: Object.keys(sorted(rows)).filter((key) => !counts.has(key)),
    ...(Object.keys(text).length > 0 ? { text: sorted(text) } : {}),
  };
}

/** Revenu Québec's line numbers, top to bottom: a number with its decimal digit is one line ("377" "1" is 377.1). */
function rqNumbers(items: TextItem[]): RqNumber[] {
  const candidates = items.filter(
    (item) => item.height !== undefined && item.height >= RQ_NUMBER_HEIGHT[0]! && item.height <= RQ_NUMBER_HEIGHT[1]! && /^\d{1,3}(\.\d)?$/.test(item.text),
  );
  const digitOf = (item: TextItem) =>
    /^\d{1,3}$/.test(item.text)
      ? candidates.find(
          (other) =>
            other !== item &&
            other.page === item.page &&
            /^\d$/.test(other.text) &&
            Math.abs(other.y - item.y) < 0.6 &&
            other.x >= item.x + item.width - 0.5 &&
            other.x <= item.x + item.width + 3,
        )
      : undefined;
  const digits = new Map(candidates.flatMap((item) => (digitOf(item) ? [[item, digitOf(item)!] as const] : [])));
  const taken = new Set(digits.values());
  return candidates
    .filter((item) => !taken.has(item))
    .map((item) => {
      const digit = digits.get(item);
      return {
        page: item.page,
        x: item.x,
        end: digit ? digit.x + digit.width : item.x + item.width,
        y: item.y,
        line: digit ? `${item.text}.${digit.text}` : item.text,
        items: digit ? [item, digit] : [item],
      };
    })
    .sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
}

function fail(key: string, message: string): never {
  throw new Error(`${key}: ${message}`);
}

/** The small square on a label's line, the nearest one to it (or the nearest one before it): its centre. */
function tickBy(fills: Shape[], spec: LabelPlace, label: TextItem, side: "either" | "before" = "either"): Point | undefined {
  const square = fills
    .filter((fill) => {
      const size = fill.x1 - fill.x0;
      if (side === "before" && fill.x1 > label.x + 1) return false;
      return fill.page === spec.page && size >= 7 && size <= 13 && Math.abs(fill.y1 - fill.y0 - size) < 1 && Math.abs((fill.y0 + fill.y1) / 2 - (label.y + 3)) <= 6;
    })
    .sort((a, b) => gap(a, label) - gap(b, label))[0];
  return square && [spec.page, round((square.x0 + square.x1) / 2), round((square.y0 + square.y1) / 2)];
}

function labelOf(items: TextItem[], spec: LabelPlace, key: string): TextItem {
  const onPage = items.filter((item) => item.page === spec.page).sort((a, b) => b.y - a.y || a.x - b.x);
  const top = spec.below === undefined ? Infinity : onPage.find((item) => item.text.startsWith(spec.below!))?.y;
  if (top === undefined) throw new Error(`${key}: no "${spec.below}" on page ${spec.page}`);
  const matches = onPage.filter((item) => item.y < top && item.text.startsWith(spec.label));
  if (matches.length === 0) throw new Error(`${key}: no "${spec.label}" on page ${spec.page}`);
  if (spec.below === undefined && matches.length > 1) throw new Error(`${key}: "${spec.label}" is on page ${spec.page} ${matches.length} times; say below what`);
  return matches[0]!;
}

/** The horizontal distance between a box and a label. */
function gap(box: Shape, label: TextItem): number {
  return Math.max(0, box.x0 - (label.x + label.width), label.x - box.x1);
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

// The Connecticut Department of Revenue Services draws its forms (portal.ct.gov) without fill-in fields, and with no
// cents line: each line's number is printed twice, beside its label and again just left of its box, with ".00" (or "."
// and "00") printed where the box's cents are. So each line ("1.", "18a.") is placed at the ".00" on its number's baseline,
// right of the number (within a few points: a box's baseline may sit a little below its number's); a line printed with
// no cents after it (a decimal, Schedule 3's line 66) at its number's right, as a plain box. Where a number is printed
// more than once (beside its label, in another line's words), the rightmost is the box's. Its check boxes are drawn in one path with their
// row's, so a tick is placed by its label, just left of it; a name box (Schedule CT-Dependent's) under its label. These
// forms are never drawn on (rules.ts LISTED_AGENCIES): a place only orders the list of entries.

/** A place on a Connecticut form, by its printed label: its `nth` on the page from the top (1 when not given). */
export interface CtPlace {
  kind: "tick" | "text";
  page: number;
  label: string;
  nth?: number;
  /** A text written in the row's last box under the label (Schedule CT-Dependent's relationship code), not at the label. */
  lastBox?: true;
}

/** How far right of its number a plain box's place is: a box is about 90 points wide on DRS's forms. */
const CT_PLAIN = 90;
/** How far a box's baseline may be from its number's: 4 points on the CT-1040's Schedule 1. */
const CT_BAND = 6;
/** A box to write in (a check box, a name box), as DRS's forms print it: one glyph of a symbol font, in the private use area. */
const CT_BOX = /^[\uE000-\uF8FF]$/;

export function measureCtForm(items: TextItem[], places: Record<string, CtPlace> = {}): Measured {
  // The cents printed in a box: ".00", or "." with "00" just after it (Schedule CT-EITC). A "." alone is a decimal's point
  // (Schedule 3's line 66), in a plain box.
  const isCents = (item: TextItem) =>
    item.text === ".00" || (item.text === "." && items.some((next) => next.page === item.page && next.text === "00" && Math.abs(next.y - item.y) < 1 && next.x > item.x && next.x - item.x < 6));
  const rows: Measured["rows"] = {};
  const plain: string[] = [];
  const lines = [...new Set(items.flatMap((item) => /^(\d+[a-z]?)\.$/.exec(item.text)?.[1] ?? []))];
  for (const line of lines) {
    const placed = items
      .filter((item) => item.text === `${line}.`)
      .map((number) => ({
        number,
        cents: items
          .filter((item) => item.page === number.page && isCents(item) && item.x > number.x + number.width && Math.abs(item.y - number.y) <= CT_BAND)
          .sort((a, b) => Math.abs(a.y - number.y) - Math.abs(b.y - number.y))[0],
      }))
      .sort((a, b) => b.number.x - a.number.x || Number(Boolean(b.cents)) - Number(Boolean(a.cents)));
    const best = placed[0];
    if (!best) throw new Error(`Line ${line}: its number isn't printed on the form`);
    if (best.cents) {
      rows[line] = [best.number.page, round(best.cents.x), round(best.cents.y)];
    } else {
      rows[line] = [best.number.page, round(best.number.x + best.number.width + CT_PLAIN), round(best.number.y)];
      plain.push(line);
    }
  }
  const text: NonNullable<Measured["text"]> = {};
  const ticks: NonNullable<Measured["ticks"]> = {};
  for (const [key, spec] of Object.entries(places)) {
    const label = items
      .filter((item) => item.page === spec.page && (item.text === spec.label || item.text.startsWith(`${spec.label} `)))
      .sort((a, b) => b.y - a.y || a.x - b.x)[(spec.nth ?? 1) - 1];
    if (!label) throw new Error(`${key}: no "${spec.label}" (${spec.nth ?? 1}) on page ${spec.page}`);
    if (spec.kind === "tick") {
      ticks[key] = [spec.page, round(label.x - 7), round(label.y + 3)];
    } else if (spec.lastBox) {
      const box = items.filter((item) => item.page === spec.page && CT_BOX.test(item.text) && item.y < label.y - 5 && item.y > label.y - 20).sort((a, b) => b.x - a.x)[0];
      if (!box) throw new Error(`${key}: no box under "${spec.label}" on page ${spec.page}`);
      text[key] = [spec.page, round(box.x + 10), round(box.y), 40];
    } else {
      text[key] = [spec.page, round(label.x), round(label.y - 15), 140];
    }
  }
  return {
    rows,
    ...(plain.length > 0 ? { plain } : {}),
    ...(Object.keys(text).length > 0 ? { text } : {}),
    ...(Object.keys(ticks).length > 0 ? { ticks } : {}),
  };
}

// The Georgia Department of Revenue's booklet pages (dor.georgia.gov) have no fill-in fields: every entry goes one
// character to a box drawn with stroked line segments, in combs of boxes about 14.5 points wide and 17 to 18 high, an
// amount's groups of boxes a printed comma apart (SUG-12347 §2.2). A comb is a top and a bottom edge of the same length
// with the vertical edges of its boxes between them; its edges may be drawn box by box, and two combs a box apart (a
// first name's and the middle initial's) are told apart by their top and bottom edges, which stop at each comb's ends.

/** A comb of boxes drawn on a page: each box edge's x, left to right, and the comb's bottom and top. */
export interface Comb {
  page: number;
  edges: number[];
  y0: number;
  y1: number;
}

/** A comb's height, for one character: Georgia's are 17 to 18 points. */
const COMB_HEIGHT = [10, 26];
/** How far two edges may be apart and still be taken for one. */
const EDGE = 0.8;
/** The size Taxi writes in (forms-pdf.ts SIZE), and a capital's height at it (Helvetica's 718 per 1000 em). */
const CAPITAL = 9 * 0.718;

/** The combs a page draws, from its stroked segments: by page, from the top of the page, left to right. */
export function findCombs(shapes: Shape[]): Comb[] {
  const strokes = shapes.filter((shape) => shape.paint === "stroke");
  const verticals = strokes.filter((shape) => shape.x1 - shape.x0 < EDGE && shape.y1 - shape.y0 > 3);
  // Horizontal edges on one line that touch are one edge (a comb drawn box by box).
  const runs: { page: number; y: number; x0: number; x1: number }[] = [];
  const horizontals = strokes.filter((shape) => shape.y1 - shape.y0 < EDGE && shape.x1 - shape.x0 > 3).sort((a, b) => a.page - b.page || a.y0 - b.y0 || a.x0 - b.x0);
  for (const edge of horizontals) {
    const run = runs.find((each) => each.page === edge.page && Math.abs(each.y - edge.y0) < EDGE && edge.x0 <= each.x1 + EDGE && edge.x1 >= each.x0 - EDGE);
    if (run) {
      run.x0 = Math.min(run.x0, edge.x0);
      run.x1 = Math.max(run.x1, edge.x1);
    } else runs.push({ page: edge.page, y: edge.y0, x0: edge.x0, x1: edge.x1 });
  }
  const combs: Comb[] = [];
  for (const bottom of runs) {
    const top = runs.find(
      (each) =>
        each.page === bottom.page &&
        each.y - bottom.y >= COMB_HEIGHT[0]! &&
        each.y - bottom.y <= COMB_HEIGHT[1]! &&
        Math.abs(each.x0 - bottom.x0) < EDGE &&
        Math.abs(each.x1 - bottom.x1) < EDGE,
    );
    if (!top) continue;
    const xs = verticals
      .filter((edge) => edge.page === bottom.page && edge.x0 >= bottom.x0 - EDGE && edge.x0 <= bottom.x1 + EDGE && edge.y0 <= bottom.y + EDGE && edge.y1 >= top.y - EDGE)
      .map((edge) => (edge.x0 + edge.x1) / 2)
      .sort((a, b) => a - b)
      .filter((x, index, all) => index === 0 || x - all[index - 1]! >= EDGE);
    // A comb's first and last box edges are its ends.
    if (xs.length < 2 || Math.abs(xs[0]! - bottom.x0) >= EDGE || Math.abs(xs.at(-1)! - bottom.x1) >= EDGE) continue;
    combs.push({ page: bottom.page, edges: xs.map(round), y0: round(bottom.y), y1: round(top.y) });
  }
  return combs.sort((a, b) => a.page - b.page || b.y0 - a.y0 || a.edges[0]! - b.edges[0]!);
}

/** The baseline that centres a capital in a comb's boxes. */
const baselineOf = (comb: Comb) => round(comb.y0 + (comb.y1 - comb.y0 - CAPITAL) / 2);

/**
 * An amount's boxes: the comb given and the combs on its row that each sit less than a box from the next (the width of
 * the comma printed between an amount's groups), each box by its centre, left to right, and the baseline.
 */
export function amountCells(combs: Comb[], comb: Comb): { page: number; y: number; centres: number[] } {
  const row = combs.filter((each) => each.page === comb.page && Math.abs(each.y0 - comb.y0) < EDGE && Math.abs(each.y1 - comb.y1) < EDGE).sort((a, b) => a.edges[0]! - b.edges[0]!);
  const box = comb.edges[1]! - comb.edges[0]!;
  const near = (left: Comb, right: Comb) => right.edges[0]! - left.edges.at(-1)! > 0 && right.edges[0]! - left.edges.at(-1)! < box * 0.8;
  let first = row.indexOf(comb);
  let last = first;
  while (first > 0 && near(row[first - 1]!, row[first]!)) first -= 1;
  while (last < row.length - 1 && near(row[last]!, row[last + 1]!)) last += 1;
  const centres = row.slice(first, last + 1).flatMap((each) => each.edges.slice(1).map((edge, index) => round((each.edges[index]! + edge) / 2)));
  return { page: comb.page, y: baselineOf(comb), centres };
}

/** A comb for text in form-layout.yaml: its first box's left edge, the baseline, its box width and its number of boxes. */
export function letterComb(comb: Comb): [page: number, x: number, y: number, cell: number, cells: number] {
  const widths = comb.edges.slice(1).map((edge, index) => edge - comb.edges[index]!);
  const cell = widths.reduce((sum, width) => sum + width, 0) / widths.length;
  if (widths.some((width) => Math.abs(width - cell) > 0.3)) throw new Error(`The comb at ${comb.edges[0]}, ${comb.y0} on page ${comb.page}: its boxes aren't the same width (${widths.map(round).join(", ")})`);
  return [comb.page, comb.edges[0]!, baselineOf(comb), round(cell), widths.length];
}

/**
 * A place on a Georgia booklet page, by the label printed at it (its `nth` on the page from the top, 1 when not given):
 * a comb for text under its label (`letters`), an amount's boxes on its line number's row, right of it (`amount`), or a
 * tick box just left of its label (`tick`).
 */
export interface GaPlace {
  kind: "letters" | "amount" | "tick";
  page: number;
  label: string;
  nth?: number;
}

/** How far under its label a comb's top may be, and how far left of its label a tick box may end. */
const GA_UNDER = 12;
const GA_BEFORE = 10;

/** Georgia's places on a booklet page, from its text and the segments it strokes (findCombs). */
export function measureGaForm(items: TextItem[], shapes: Shape[], places: Record<string, GaPlace>): Measured {
  const combs = findCombs(shapes);
  const letters: NonNullable<Measured["letters"]> = {};
  const digitCells: NonNullable<Measured["digitCells"]> = {};
  const ticks: NonNullable<Measured["ticks"]> = {};
  for (const [key, spec] of Object.entries(places)) {
    const labels = items
      .filter((item) => item.page === spec.page && (item.text === spec.label || item.text.startsWith(`${spec.label} `)))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    // With no nth, every printing of the label is a candidate (a line's number is printed beside its words and its boxes).
    const candidates = spec.nth === undefined ? labels : labels.slice(spec.nth - 1, spec.nth);
    if (candidates.length === 0) fail(key, `no "${spec.label}"${spec.nth === undefined ? "" : ` (${spec.nth})`} on page ${spec.page}`);
    const onPage = combs.filter((comb) => comb.page === spec.page);
    if (spec.kind === "letters") {
      const under = candidates
        .flatMap((label) =>
          onPage
            .filter((comb) => comb.y1 <= label.y + 1 && label.y - comb.y1 <= GA_UNDER && label.x >= comb.edges[0]! - 4 && label.x <= comb.edges.at(-1)!)
            .map((comb) => ({ comb, distance: label.y - comb.y1 + Math.abs(label.x - comb.edges[0]!) / 100 })),
        )
        .sort((a, b) => a.distance - b.distance)[0];
      if (!under) fail(key, `no comb under "${spec.label}" on page ${spec.page}`);
      letters[key] = letterComb(under!.comb);
    } else if (spec.kind === "amount") {
      const right = candidates
        .flatMap((label) =>
          onPage
            .filter((comb) => label.y >= comb.y0 - 2 && label.y <= comb.y1 && comb.edges[0]! >= label.x + label.width)
            .map((comb) => ({ comb, distance: comb.edges[0]! - (label.x + label.width) })),
        )
        .sort((a, b) => a.distance - b.distance)[0];
      if (!right) fail(key, `no boxes right of "${spec.label}" on page ${spec.page}`);
      const { page, y, centres } = amountCells(onPage, right!.comb);
      digitCells[key] = [page, y, centres];
    } else {
      const box = candidates
        .flatMap((label) =>
          onPage
            .filter((comb) => comb.edges.length === 2 && comb.edges[1]! <= label.x + 1 && label.x - comb.edges[1]! <= GA_BEFORE && label.y >= comb.y0 - 2 && label.y <= comb.y1)
            .map((comb) => ({ comb, distance: label.x - comb.edges[1]! })),
        )
        .sort((a, b) => a.distance - b.distance)[0];
      if (!box) fail(key, `no tick box before "${spec.label}" on page ${spec.page}`);
      const { comb } = box!;
      ticks[key] = [spec.page, round((comb.edges[0]! + comb.edges[1]!) / 2), round((comb.y0 + comb.y1) / 2)];
    }
  }
  return {
    rows: {},
    ...(Object.keys(letters).length > 0 ? { letters } : {}),
    ...(Object.keys(digitCells).length > 0 ? { digitCells } : {}),
    ...(Object.keys(ticks).length > 0 ? { ticks } : {}),
  };
}

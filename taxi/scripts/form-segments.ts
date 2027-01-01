import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Shape } from "./form-measure.ts";

// The straight segments a page strokes, each on its own, from pdf.js's operator list. scripts/form-layout.ts reads most
// forms' drawing one path at a time (shapesOf: each path's bounding box), but a comb of boxes may be drawn as one path
// (its edges one after another) or box by box, and the boxes of Georgia's booklet pages are found from their edges
// (form-measure.ts findCombs). A path's data is pdf.js's: each drawing operation's code, then its points.

/** pdf.js's codes in a path's data (its DrawOPS), and how many numbers each takes. */
const MOVE_TO = 0;
const LINE_TO = 1;
const CURVE_TO = 2;
const QUADRATIC_CURVE_TO = 3;
const CLOSE_PATH = 4;

type Matrix = [number, number, number, number, number, number];
const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

/** Each straight segment the page strokes, as a shape from one end to the other, in page coordinates. */
export function segmentsOf(page: number, list: { fnArray: number[]; argsArray: unknown[][] }): Shape[] {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  const segments: Shape[] = [];
  const at = (x: number, y: number): [number, number] => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const segment = (from: [number, number], to: [number, number]) => {
    const [x0, y0] = at(...from);
    const [x1, y1] = at(...to);
    segments.push({ page, paint: "stroke", x0: round(Math.min(x0, x1)), y0: round(Math.min(y0, y1)), x1: round(Math.max(x0, x1)), y1: round(Math.max(y0, y1)) });
  };
  list.fnArray.forEach((fn, index) => {
    const args = list.argsArray[index]!;
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      saved.push(matrix);
      if (fn === OPS.paintFormXObjectBegin && args[0]) matrix = times(matrix, args[0] as Matrix);
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) {
      matrix = saved.pop() ?? matrix;
    } else if (fn === OPS.transform) {
      matrix = times(matrix, args as Matrix);
    } else if (fn === OPS.constructPath) {
      const [paint, paths] = args as [number, ArrayLike<number>[] | ArrayLike<number> | null];
      if (paint !== OPS.stroke && paint !== OPS.closeStroke && paint !== OPS.fillStroke && paint !== OPS.closeFillStroke && paint !== OPS.eoFillStroke && paint !== OPS.closeEOFillStroke) return;
      const data = paths === null ? [] : Array.isArray(paths) && typeof paths[0] !== "number" ? (paths as ArrayLike<number>[]) : [paths as ArrayLike<number>];
      for (const path of data) {
        let current: [number, number] = [0, 0];
        let start: [number, number] = [0, 0];
        for (let i = 0; i < path.length; ) {
          const code = path[i]!;
          if (code === MOVE_TO) {
            current = start = [path[i + 1]!, path[i + 2]!];
            i += 3;
          } else if (code === LINE_TO) {
            const next: [number, number] = [path[i + 1]!, path[i + 2]!];
            segment(current, next);
            current = next;
            i += 3;
          } else if (code === CURVE_TO) {
            current = [path[i + 5]!, path[i + 6]!];
            i += 7;
          } else if (code === QUADRATIC_CURVE_TO) {
            current = [path[i + 3]!, path[i + 4]!];
            i += 5;
          } else if (code === CLOSE_PATH) {
            if (current[0] !== start[0] || current[1] !== start[1]) segment(current, start);
            current = start;
            i += 1;
          } else {
            throw new Error(`Page ${page}: a path's data has a code pdf.js doesn't use (${code})`);
          }
        }
      }
    }
  });
  return segments;
}

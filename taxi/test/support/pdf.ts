import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

// What a printed PDF draws, as pdfjs reads it: for checks a page's text can't make, such as the colour it is in.

/**
 * Each page's fill colours (as pdfjs gives them, "#rrggbb") and how many texts it draws. It reads a copy: pdfjs takes
 * over the buffer it is given, so the caller can read the bytes again.
 */
export async function inkOf(bytes: ArrayBuffer): Promise<{ colours: string[]; texts: number }[]> {
  const doc = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  const pages = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    const { fnArray, argsArray } = await (await doc.getPage(page)).getOperatorList();
    const colours = new Set<string>();
    let texts = 0;
    fnArray.forEach((fn, index) => {
      if (fn === OPS.setFillRGBColor) colours.add(String((argsArray[index] as unknown[])[0]));
      else if (fn === OPS.showText) texts += 1;
    });
    pages.push({ colours: [...colours], texts });
  }
  return pages;
}

/** A text a page draws: its words, where its baseline starts, its size, and how wide pdfjs measures it. */
export interface PageText {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
}

/** Each page's texts, as pdfjs reads them (a copy, as inkOf). */
export async function textsOf(bytes: ArrayBuffer | Uint8Array): Promise<PageText[][]> {
  const doc = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  const pages = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    const items = (await (await doc.getPage(page)).getTextContent()).items.flatMap((item) =>
      "str" in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, size: item.transform[3] as number, width: item.width }] : [],
    );
    pages.push(items);
  }
  return pages;
}

/**
 * Each page's lines as drawn: pdfjs reads a text drawn in runs of two fonts (Helvetica, and the fallback font for the
 * characters it doesn't encode: forms-pdf.ts) as a text for each run, so the texts that follow each other on one
 * baseline with no gap between them are joined, spaces included, into one: where the first starts, its size, and the
 * width of them all. So is an accent drawn on its letter (forms-pdf.ts drawRuns): a text of no width over the one before.
 * A line of spaces only is left out (a copy, as inkOf).
 */
export async function linesOf(bytes: ArrayBuffer | Uint8Array): Promise<PageText[][]> {
  const doc = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  const pages = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    const lines: PageText[] = [];
    for (const item of (await (await doc.getPage(page)).getTextContent()).items) {
      if (!("str" in item) || item.str === "") continue;
      const text = { text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, size: item.transform[3] as number, width: item.width };
      const last = lines.at(-1);
      const touching = last && Math.abs(last.y - text.y) < 0.01 && last.size === text.size && Math.abs(last.x + last.width - text.x) < 0.05;
      const accent = last && text.width === 0 && Math.abs(last.y - text.y) < last.size && text.x > last.x - 0.05 && text.x < last.x + last.width + 0.05;
      if (touching) {
        last.text += text.text;
        last.width = text.x + text.width - last.x;
      } else if (accent) last.text += text.text;
      else lines.push(text);
    }
    pages.push(lines.filter((line) => line.text.trim()));
  }
  return pages;
}

/** The fonts a PDF embeds or names, by their PostScript names (a subset's has a suffix: "NotoSans-Regular-1234"). */
export async function fontsOf(bytes: ArrayBuffer | Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(new Uint8Array(bytes.slice(0)));
  const names = doc.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) => (object instanceof PDFDict && object.get(PDFName.of("Type"))?.toString() === "/Font" ? [object.get(PDFName.of("BaseFont"))?.toString() ?? ""] : []))
    .filter((name) => name !== "")
    .map((name) => name.replace(/^\//, ""));
  return [...new Set(names)].sort();
}

/**
 * Whether two texts of a page are drawn over each other: their boxes (from Helvetica's descender, 0.207 of the size
 * below the baseline, to its ascender, 0.718 above) share some area.
 */
export function overlap(a: PageText, b: PageText): boolean {
  const box = (text: PageText) => ({ left: text.x, right: text.x + text.width, bottom: text.y - 0.207 * text.size, top: text.y + 0.718 * text.size });
  const [one, two] = [box(a), box(b)];
  return one.left < two.right && two.left < one.right && one.bottom < two.top && two.bottom < one.top;
}

/** The pairs of a page's texts drawn over each other, as "text | text" (none for a clean page). */
export function overlapsOf(page: PageText[]): string[] {
  return page.flatMap((a, index) => page.slice(index + 1).flatMap((b) => (overlap(a, b) ? [`${a.text} | ${b.text}`] : [])));
}

/** A shape a page fills: its bounding box in page points. */
export interface FilledShape {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Each page's filled shapes (a filled oval's box), as pdfjs reads them (a copy, as inkOf). */
export async function fillsOf(bytes: ArrayBuffer | Uint8Array): Promise<FilledShape[][]> {
  type Matrix = [number, number, number, number, number, number];
  const times = (a: Matrix, b: Matrix): Matrix => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const doc = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  const pages: FilledShape[][] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    const { fnArray, argsArray } = await (await doc.getPage(page)).getOperatorList();
    let matrix: Matrix = [1, 0, 0, 1, 0, 0];
    const saved: Matrix[] = [];
    const shapes: FilledShape[] = [];
    fnArray.forEach((fn, index) => {
      const args = argsArray[index] as unknown[];
      if (fn === OPS.save) saved.push(matrix);
      else if (fn === OPS.restore) matrix = saved.pop() ?? matrix;
      else if (fn === OPS.transform) matrix = times(matrix, args as Matrix);
      else if (fn === OPS.constructPath) {
        const [paint, , box] = args as [number, unknown, number[] | null];
        if ((paint !== OPS.fill && paint !== OPS.eoFill) || !box) return;
        const [x0, y0] = [matrix[0] * box[0]! + matrix[2] * box[1]! + matrix[4], matrix[1] * box[0]! + matrix[3] * box[1]! + matrix[5]];
        const [x1, y1] = [matrix[0] * box[2]! + matrix[2] * box[3]! + matrix[4], matrix[1] * box[2]! + matrix[3] * box[3]! + matrix[5]];
        shapes.push({ x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) });
      }
    });
    pages.push(shapes);
  }
  return pages;
}

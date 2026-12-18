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

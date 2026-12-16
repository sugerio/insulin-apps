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

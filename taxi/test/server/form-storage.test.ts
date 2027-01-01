import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { KEEP_LIMIT, formToKeep, printablePages } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { textsOf } from "../support/pdf.ts";

// Where the server keeps a form's PDF once downloaded (form_files): in one D1 row, which holds 2,000,000 bytes at most.
// Georgia's 2026 booklet, whose pages Taxi prints Form 500 and its schedules on, is 72 pages and over 7 MB (SUG-12348):
// the server keeps a copy with only the pages Taxi may print, every other page blank, so each page keeps its number and
// the layout's places stay where they were measured.

/** A PDF of `count` pages, each saying which it is, the pages in `heavy` with a long text besides. */
async function pdfOf(count: number, heavy: number[] = []): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let number = 1; number <= count; number += 1) {
    const page = doc.addPage(number === 2 ? [612, 1008] : [612, 792]);
    page.drawText(`Page ${number}`, { x: 36, y: 700, size: 9, font });
    // Text that doesn't compress much: each line different.
    if (heavy.includes(number)) for (let line = 0; line < 400; line += 1) page.drawText(`${number}-${line}-${(line * 7919) % 104729}-${"x".repeat(line % 50)}`, { x: 36, y: 10 + (line % 60), size: 4, font });
  }
  return doc.save({ useObjectStreams: false });
}

describe("keeping a form's PDF", () => {
  it("keeps a PDF within the limit as it is", async () => {
    const bytes = await pdfOf(3);
    expect(await formToKeep(bytes, new Set([1]))).toBe(bytes);
    expect(KEEP_LIMIT).toBeLessThan(2_000_000);
  });

  it("keeps only the pages a form may print of one over the limit, every other blank at its own size, with its page count", async () => {
    const bytes = await pdfOf(5, [1, 3, 5]);
    const limit = bytes.byteLength - 1;
    const kept = (await formToKeep(bytes, new Set([2, 4]), limit))!;
    expect(kept.byteLength).toBeLessThanOrEqual(limit);
    const doc = await PDFDocument.load(kept);
    expect(doc.getPages().map((page) => page.getSize())).toEqual((await PDFDocument.load(bytes)).getPages().map((page) => page.getSize()));
    expect((await textsOf(kept)).map((page) => page.map((text) => text.text))).toEqual([[], ["Page 2"], [], ["Page 4"], []]);
  });

  it("keeps nothing when every page may print, or the pages kept are still over the limit", async () => {
    const bytes = await pdfOf(3, [1, 2, 3]);
    expect(await formToKeep(bytes, null, bytes.byteLength - 1)).toBeNull();
    expect(await formToKeep(bytes, new Set([1, 2, 3]), bytes.byteLength - 1)).toBeNull();
  });
});

describe("the pages of a publisher's PDF that Taxi may print", () => {
  it("are every page but those the forms at its address never print, and every page when one of them prints them all", () => {
    const us2026 = rulesFor("us", 2026)!;
    // Arizona's Form 140 never prints page 5, whose additions Taxi refuses.
    const az140 = us2026.forms.get("AZ140")!;
    expect(printablePages(us2026, az140.url)).toEqual(new Set(Array.from({ length: az140.pages }, (_, index) => index + 1).filter((page) => page !== 5)));
    expect(printablePages(us2026, us2026.forms.get("F1040")!.url)).toBeNull();
    expect(printablePages(us2026, "https://forms.example.test/none.pdf")).toBeNull();
  });
});

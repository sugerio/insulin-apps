import { PDFDocument, PDFString, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fileNumbers, hasLargeImage, MAX_CHECKED_BYTES, MAX_CHECKED_PAGES, MAX_CHECKED_RUNS, notInFile, numbersIn, numbersShown } from "../../src/app/server/lib/text-layer.ts";
import { damaged, digitalSlip, fillableSlip, jpeg, manyPages, manyRuns, padded, passwordProtected, png, scanBehindCover, scannedSlip, splitCentsSlip, withBlankPage, type Row } from "../support/pdfs.ts";

// The numbers a digital PDF holds, which AI's amounts are checked against (documents.ts), and which files aren't checked.

const sorted = (numbers: Iterable<string> | null) => (numbers === null ? null : [...numbers].sort());
const PDF = "application/pdf";
const T4: Row[] = [
  ["14 Employment income", "60,000.00"],
  ["16 Employee's CPP contributions", "3,361.75"],
  ["22 Income tax deducted", "9,000.00"],
];

describe("the numbers in a text", () => {
  it("reads thousands separators, a decimal comma, $ and a missing .00 as the amount's value", () => {
    expect(sorted(numbersIn("60,000.00"))).toEqual(["60000"]);
    expect(sorted(numbersIn("$60,000"))).toEqual(["60000"]);
    expect(sorted(numbersIn("1234"))).toEqual(["1234"]);
    expect(numbersIn("1 234.56")).toContain("1234.56");
    expect(numbersIn("1\u00a0234.56")).toContain("1234.56");
    expect(numbersIn("1\u202f234,56")).toContain("1234.56");
    // Quebec's RL slips: a space between thousands and a decimal comma.
    expect(numbersIn("45 000,00")).toContain("45000");
    expect(numbersIn("6 900,5")).toContain("6900.5");
    expect(numbersIn("1.234,56")).toContain("1234.56");
  });

  it("reads a negative amount as its magnitude, in parentheses or with a minus", () => {
    expect(sorted(numbersIn("(1,234.00)"))).toEqual(["1234"]);
    expect(sorted(numbersIn("-1,234.00"))).toEqual(["1234"]);
    expect(sorted(numbersIn("\u22121,234.00"))).toEqual(["1234"]);
  });

  it("finds whole numbers only, never part of an identifier or of a longer number", () => {
    expect(sorted(numbersIn("123456789"))).toEqual(["123456789"]);
    expect(numbersIn("123456789")).not.toContain("1234");
    expect(sorted(numbersIn("EIN 12-3456789"))).toEqual([]);
    expect(sorted(numbersIn("SSN 123-45-6789"))).toEqual([]);
    expect(sorted(numbersIn("Paid 2025-11-20 and 12/31/2025"))).toEqual([]);
    expect(sorted(numbersIn("version 1.2.3"))).toEqual([]);
    // An amount beside an identifier or a date in the same run of text is still found.
    expect(numbersIn("60000 12-3456789")).toContain("60000");
    expect(numbersIn("2026-01-15 1,234.00")).toContain("1234");
    expect(numbersIn("60000 12-3456789")).not.toContain("12");
    // Past what an amount can be: 10 digits, or more than two decimals.
    expect(sorted(numbersIn("1234567890"))).toEqual([]);
  });

  it("reads dollars and cents printed apart as one amount too", () => {
    expect(sorted(numbersIn("8123 45"))).toEqual(["45", "8123", "8123.45"]);
    expect(numbersIn("45 000 00")).toContain("45000");
  });

  it("joins runs of a line by where they are: dollars and cents in boxes side by side, a number split in two", () => {
    const at = (text: string, x: number, width: number, y = 500) => ({ text, x, y, width, height: 11 });
    // 8123 ends at x 131; the cents start 9 points on, past the line between them.
    expect(numbersShown([at("8123", 100, 31), at("45", 140, 12)])).toContain("8123.45");
    expect(numbersShown([at("45", 100, 12), at("000,00", 115, 36)])).toContain("45000");
    // Cents in a box of their own far to the right of the dollars are read with them too; on another line they aren't.
    expect(numbersShown([at("8123", 100, 31), at("45", 400, 12)])).toContain("8123.45");
    expect(numbersShown([at("8123", 100, 31), at("Box 22", 200, 30), at("45", 400, 12)])).toContain("8123.45");
    expect(numbersShown([at("8123", 100, 31), at("45", 140, 12, 470)])).not.toContain("8123.45");
    // Dollars printed in two runs that touch, with the cents far from them.
    expect(numbersShown([at("8", 100, 5), at("123", 105, 18), at("45", 400, 12)])).toContain("8123.45");
    // Numbers far apart are never one number.
    expect(numbersShown([at("8123", 100, 31), at("456", 400, 18)])).not.toContain("8123456");
  });
});

describe("the numbers in a file", () => {
  it("are those of every page's text", async () => {
    const numbers = await fileNumbers(PDF, await digitalSlip(T4, { pages: [[["24 EI insurable earnings", "60,000.00"], ["44 Union dues", "620.00"]]] }));
    expect(numbers).toContain("60000");
    expect(numbers).toContain("3361.75");
    expect(numbers).toContain("9000");
    expect(numbers).toContain("620");
    expect(numbers).not.toContain("3456789");
  });

  it("are found with the cents printed in a box of their own", async () => {
    const numbers = await fileNumbers(PDF, await splitCentsSlip([["14 Employment income", "8123", "45"], ["22 Income tax deducted", "1,200", "00"]]));
    expect(numbers).toContain("8123.45");
    expect(numbers).toContain("1200");
  });

  it("are read from a fillable form's field values, the cents in a field of their own too", async () => {
    const numbers = await fileNumbers(PDF, await fillableSlip([["14 Employment income", "52,300.00"]], [["22 Income tax deducted", "8123", "45"]]));
    expect(numbers).toContain("52300");
    expect(numbers).toContain("8123.45");
  });

  it("aren't read from a PNG or JPEG", async () => {
    expect(await fileNumbers("image/png", png(20, 20))).toBeNull();
    expect(await fileNumbers("image/jpeg", jpeg())).toBeNull();
  });

  it("aren't read from a file with a scanned page, a blank page or a page without a number", async () => {
    expect(await fileNumbers(PDF, await scannedSlip())).toBeNull();
    // A scanner's recognized text under the picture: still a scan.
    expect(await fileNumbers(PDF, await scannedSlip(T4))).toBeNull();
    // A digital cover that prints the totals, with the scan behind it.
    expect(await fileNumbers(PDF, await scanBehindCover(T4))).toBeNull();
    expect(await fileNumbers(PDF, await withBlankPage(T4))).toBeNull();
    const notes = await PDFDocument.load(await digitalSlip(T4));
    notes.addPage().drawText("Notes: none", { x: 40, y: 700, size: 12, font: await notes.embedFont(StandardFonts.Helvetica) });
    expect(await fileNumbers(PDF, await notes.save())).toBeNull();
    // A comment's numbers are found on a usable page, but don't make a page without one in its text or fields usable.
    const noted = await PDFDocument.load(await digitalSlip(T4));
    noted.getPage(0).node.addAnnot(noted.context.register(noted.context.obj({ Type: "Annot", Subtype: "Text", Rect: [40, 60, 60, 80], Contents: PDFString.of("Box 22 should read 7,777.77") })));
    expect(await fileNumbers(PDF, await noted.save())).toContain("7777.77");
    expect(await fileNumbers(PDF, await withBlankPage(T4, { comment: "22 Income tax deducted 9,000.00" }))).toBeNull();
  });

  it("aren't read from a file that needs a password, a damaged one or an XFA form", async () => {
    expect(await fileNumbers(PDF, passwordProtected())).toBeNull();
    expect(await fileNumbers(PDF, damaged())).toBeNull();
    expect(await fileNumbers(PDF, await fillableSlip([["14 Employment income", "52,300.00"]], [], { xfa: true }))).toBeNull();
  });

  it("aren't read at all past the bound: more pages, more bytes, or more runs of text", async () => {
    // A page of runs that are each two digits: past the bound, the file isn't read rather than taking long.
    expect(await fileNumbers(PDF, await manyRuns(1_000))).not.toBeNull();
    const runs = await manyRuns(MAX_CHECKED_RUNS + 1);
    expect(runs.byteLength).toBeLessThan(MAX_CHECKED_BYTES);
    expect(await fileNumbers(PDF, runs)).toBeNull();
    expect(await fileNumbers(PDF, await manyPages(T4, MAX_CHECKED_PAGES))).not.toBeNull();
    expect(await fileNumbers(PDF, await manyPages(T4, MAX_CHECKED_PAGES + 1))).toBeNull();
    const big = await padded(T4, MAX_CHECKED_BYTES);
    expect(big.byteLength).toBeGreaterThan(MAX_CHECKED_BYTES);
    expect(await fileNumbers(PDF, big)).toBeNull();
  }, 30_000);

  it("finds a picture as large as a scan in the file's bytes, but not a logo or a banner", async () => {
    expect(hasLargeImage(await scannedSlip())).toBe(true);
    // A name may be written with #xx escapes: /Im#61ge is /Image.
    const escaped = new TextEncoder().encode("%PDF-1.4\n5 0 obj\n<< /Type /XObject /Subtype /Im#61ge /W#69dth 1700 /Height 2200 /Length 0 >>\nstream\n\nendstream\nendobj\n");
    expect(hasLargeImage(escaped)).toBe(true);
    const small = new TextEncoder().encode("%PDF-1.4\n5 0 obj\n<< /Type /XObject /Subtype /Im#61ge /W#69dth 120 /H#65ight 60 /Length 0 >>\nstream\n\nendstream\nendobj\n");
    expect(hasLargeImage(small)).toBe(false);
    expect(hasLargeImage(await digitalSlip(T4))).toBe(false);
    for (const [width, height, large] of [[120, 60, false], [2550, 300, false], [400, 400, true]] as const) {
      const pdf = await PDFDocument.create();
      pdf.addPage().drawImage(await pdf.embedPng(png(width, height)), { x: 0, y: 0, width: 100, height: 50 });
      expect(hasLargeImage(await pdf.save()), `${width} by ${height}`).toBe(large);
    }
  });
});

describe("the boxes marked unsure", () => {
  const W2_CODES = { "12A": ["D"] };
  const numbers = new Set(["60000", "6500", "870", "42.1", "14", "2025"]);

  it("are the amounts the file doesn't hold, when another amount of the slip is in it", () => {
    expect(notInFile({ 1: "60000", 2: "6150", 6: "870" }, {}, numbers)).toEqual(["2"]);
    expect(notInFile({ 1: "60000", 2: "6500", 6: "870" }, {}, numbers)).toEqual([]);
  });

  it("leave out code boxes and amounts of 0, which never anchor a slip either", () => {
    expect(notInFile({ 1: "60000", "12A": "E", 3: "0" }, W2_CODES, numbers)).toEqual([]);
    expect(notInFile({ "12A": "D", 2: "6150", 3: "0" }, W2_CODES, new Set(["0", "60000"]))).toEqual([]);
  });

  it("are none on a slip no amount of which is in the file, or only a whole number under 100", () => {
    expect(notInFile({ 1: "61000", 2: "6150" }, {}, numbers)).toEqual([]);
    // 14 is printed (a box number), but so are box numbers on any slip: no anchor.
    expect(notInFile({ 1: "14", 2: "6150" }, {}, numbers)).toEqual([]);
    // 42.10 has cents: it anchors.
    expect(notInFile({ 7: "42.1", 1: "2400" }, {}, numbers)).toEqual(["1"]);
    // A slip of one amount read wrong has no anchor: an expected miss.
    expect(notInFile({ 1: "61000" }, {}, numbers)).toEqual([]);
  });
});

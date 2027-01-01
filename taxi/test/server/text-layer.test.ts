import { PDFDocument, PDFString, StandardFonts } from "pdf-lib";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";
import fontkit from "@pdf-lib/fontkit";
import { describe, expect, it } from "vitest";
import { fileNumbers, hasLargeImage, jpegSamples, MAX_CHECKED_BYTES, MAX_CHECKED_CHARS, MAX_CHECKED_PAGES, MAX_CHECKED_RUNS, MAX_DECODED_BYTES, MAX_DICTIONARIES, MAX_FONTS, notInFile, numbersIn, numbersShown, opensSafely } from "../../src/app/server/lib/text-layer.ts";
import { compressionBomb, damaged, digitalSlip, fillableSlip, jpeg, jpegHeader, manyPages, manyRuns, nestedForms, padded, passwordProtected, png, rawPage, scanBehindCover, scannedSlip, SLIP_TEXT, splitCentsSlip, withBlankPage, type Row } from "../support/pdfs.ts";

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

describe("a file whose bytes show work PDF.js can't be held to", () => {
  // Each is left unchecked before PDF.js opens it (opensSafely), so it costs a read of its bytes, not PDF.js's work.
  const checked = async (bytes: Uint8Array) => (await fileNumbers(PDF, bytes)) !== null;

  it("isn't opened when its compressed streams inflate past the bound: a 300 KB file of 300 MB", async () => {
    expect(await checked(compressionBomb(0.5))).toBe(true);
    const bomb = compressionBomb(300);
    expect(bomb.byteLength).toBeLessThan(400_000);
    expect(opensSafely(bomb)).toBe(false);
    expect(opensSafely(compressionBomb(MAX_DECODED_BYTES / 1024 / 1024))).toBe(false);
    // What isn't compressed counts too: PDF.js reads it all.
    expect(opensSafely(rawPage(`${SLIP_TEXT}${" ".repeat(MAX_DECODED_BYTES)}`, { plain: true }))).toBe(false);
    expect(await checked(rawPage(`${SLIP_TEXT}${" ".repeat(1000)}`, { plain: true }))).toBe(true);
  });

  it("isn't opened when a compressed stream doesn't inflate cleanly: PDF.js may inflate what zlib refuses", () => {
    const stream = deflateSync(new TextEncoder().encode(SLIP_TEXT));
    // A window size zlib refuses and PDF.js doesn't check.
    const window = Uint8Array.from(stream);
    window[0] = 0x88;
    window[1] = 31 - ((0x88 << 8) % 31);
    expect(((window[0]! << 8) | window[1]!) % 31).toBe(0);
    expect(opensSafely(rawPage(window, { plain: true, filter: "/Filter /FlateDecode" }))).toBe(false);
    // A wrong checksum, and data cut short.
    const checksum = Uint8Array.from(stream);
    checksum[checksum.length - 1] = checksum[checksum.length - 1]! ^ 0xff;
    expect(opensSafely(rawPage(checksum, { plain: true, filter: "/Filter /FlateDecode" }))).toBe(false);
    expect(opensSafely(rawPage(stream.subarray(0, stream.length - 6), { plain: true, filter: "/Filter /FlateDecode" }))).toBe(false);
    expect(opensSafely(rawPage(stream, { plain: true, filter: "/Filter /FlateDecode" }))).toBe(true);
  });

  it("isn't opened when its forms can draw forms, however little text they show", async () => {
    // Ten drawings of the next form, five deep: 100,000 drawings of a 1.8 KB file.
    expect(opensSafely(nestedForms(5, 10))).toBe(false);
    // Two forms at each level drawing both of the next: a million drawings and no text at all, which PDF.js's cache of
    // forms that show nothing doesn't stop (it is kept for each drawing).
    expect(opensSafely(nestedForms(20, 1, "AB", false))).toBe(false);
    // Escaped, the names are the same.
    expect(opensSafely(new TextEncoder().encode(new TextDecoder().decode(nestedForms(2, 1)).replaceAll("/Form", "/F#6frm")))).toBe(false);
    // A form by reference to its subtype can't be told from the bytes.
    expect(opensSafely(rawPage(SLIP_TEXT, { objects: ["<< /Type /XObject /Subtype 7 0 R >>", "/Form"] }))).toBe(false);
    // Forms drawn by nothing (a fillable form's fields) are read, and so are images drawn without forms.
    expect(await checked(await fillableSlip([["14 Employment income", "60,000.00"]]))).toBe(true);
    const image = { dict: "/Type /XObject /Subtype /Image /Width 100 /Height 50 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", data: jpegHeader(100, 50) };
    expect(await checked(rawPage(`${SLIP_TEXT}q 100 0 0 50 72 600 cm /Im1 Do Q`, { resources: "/XObject << /Im1 6 0 R >>", objects: [image] }))).toBe(true);
  });

  it("isn't opened with a filter other than Flate or DCT, a chain of them, or one by reference", () => {
    for (const filter of ["/LZWDecode", "/RunLengthDecode", "/CCITTFaxDecode", "/ASCII85Decode", "/AHx", "[/FlateDecode /FlateDecode]", "[/ASCII85Decode /FlateDecode]", "7 0 R", "[7 0 R]"]) {
      expect(opensSafely(rawPage(SLIP_TEXT, { plain: true, filter: `/Filter ${filter}` })), filter).toBe(false);
    }
    // /F is PDF.js's short key for /Filter; a comment between a key and its value changes nothing.
    expect(opensSafely(rawPage(SLIP_TEXT, { plain: true, filter: "/F /LZW" }))).toBe(false);
    expect(opensSafely(rawPage(SLIP_TEXT, { plain: true, filter: "/Filter %note\n/LZWDecode" }))).toBe(false);
    expect(opensSafely(rawPage(SLIP_TEXT, { filter: "/Filter [/FlateDecode]" }))).toBe(true);
    expect(opensSafely(rawPage(SLIP_TEXT, { filter: "/Filter /Fl" }))).toBe(true);
  });

  it("isn't opened when encrypted, an XFA form, or with an embedded font program or a Type 3 font", () => {
    expect(opensSafely(passwordProtected())).toBe(false);
    // PDF.js picks a font program's parser by its first bytes or, failing that, by the font's declared type, so a TrueType
    // key can hold a Type 1 or CFF program, whose glyph programs it runs with no bound on their calls of one another.
    for (const key of ["/FontFile 7 0 R", "/FontFile2 7 0 R", "/FontFile3 7 0 R", "/XFA 7 0 R"]) {
      expect(opensSafely(rawPage(SLIP_TEXT, { objects: [`<< /Type /FontDescriptor ${key} >>`] })), key).toBe(false);
    }
    expect(opensSafely(rawPage(SLIP_TEXT, { objects: ["<< /Type /Font /Subtype /Type3 >>"] }))).toBe(false);
  });

  it("isn't opened when its CMaps or CID widths would map more codes than the bound", () => {
    const cmap = (ranges: string) => `/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange ${ranges} endcmap end end`;
    const toUnicode = (ranges: string) => rawPage(SLIP_TEXT, { objects: [{ dict: "", data: cmap(ranges) }] });
    // A font's usual ToUnicode, and a two-byte identity range, are read.
    expect(opensSafely(toUnicode("2 beginbfchar <0003> <0020> <0011> <002E> endbfchar 1 beginbfrange <0013> <001C> <0030> endbfrange"))).toBe(true);
    expect(opensSafely(toUnicode("1 beginbfrange <0000> <FFFF> <0000> endbfrange"))).toBe(true);
    // One line mapping 16.7 million codes: PDF.js would keep a string for each (a 935-byte file took a 128 MB heap).
    expect(opensSafely(toUnicode("1 beginbfrange <000000> <FFFFFE> <0041> endbfrange"))).toBe(false);
    expect(opensSafely(toUnicode("1 begincidrange <000000> <FFFFFE> 1 endcidrange"))).toBe(false);
    // PDF.js passes over what isn't a hex digit in a code, and over comments.
    expect(opensSafely(toUnicode("1 beginbfrange <00 00 00 x> %note\n<FF FF FE x> <0041> endbfrange"))).toBe(false);
    // A range never ended, or codes written as literal strings, can't be counted here.
    expect(opensSafely(toUnicode("1 beginbfrange <0000> <0010> <0041>"))).toBe(false);
    expect(opensSafely(toUnicode("1 beginbfrange (\\000) (\\377) <0041> endbfrange"))).toBe(false);
    const widths = (value: string) => rawPage(SLIP_TEXT, { objects: [`<< /Type /Font /Subtype /CIDFontType2 /W ${value} >>`] });
    expect(opensSafely(widths("[1 [500 600 700] 10 20 500]"))).toBe(true);
    // A range of widths is set code by code: two billion of them.
    expect(opensSafely(widths("[0 2000000000 500]"))).toBe(false);
    expect(opensSafely(widths("[0 2000000000 0.5]"))).toBe(false);
    expect(opensSafely(widths("[0 7 0 R 500]"))).toBe(false);
    expect(opensSafely(widths("7 0 R"))).toBe(false);
  });

  it("isn't opened with more fonts than the bound, or fonts that would map more codes between them (each reads its CMap)", () => {
    const fonts = (count: number, last: string) =>
      rawPage(SLIP_TEXT, {
        objects: [
          { dict: "", data: `begincmap 1 beginbfrange <0000> <${last}> <0000> endbfrange endcmap` },
          ...Array.from({ length: count }, (_, index) => `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar ${index} /ToUnicode 6 0 R >>`),
        ],
      });
    expect(opensSafely(fonts(10, "00FF"))).toBe(true);
    expect(opensSafely(fonts(MAX_FONTS + 1, "0001"))).toBe(false);
    // 60 fonts sharing a CMap of 65,536 codes took more than a 128 MB heap.
    expect(opensSafely(fonts(1, "FFFF"))).toBe(true);
    expect(opensSafely(fonts(60, "FFFF"))).toBe(false);
  });

  it("isn't opened with more dictionaries than the bound: PDF.js keeps an object for each annotation of a page", () => {
    const annotations = (count: number) => rawPage(SLIP_TEXT, { objects: [`[${"<< /Subtype /Link /Rect [0 0 1 1] >> ".repeat(count)}]`] });
    expect(opensSafely(annotations(100))).toBe(true);
    expect(opensSafely(annotations(MAX_DICTIONARIES))).toBe(false);
  });

  it("isn't opened with a predictor's row past its bound, or a JPEG larger than the bound or unreadable", () => {
    expect(opensSafely(rawPage(SLIP_TEXT, { filter: "/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 5 >>" }))).toBe(true);
    expect(opensSafely(rawPage(SLIP_TEXT, { filter: "/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 100000000 >>" }))).toBe(false);
    expect(opensSafely(rawPage(SLIP_TEXT, { filter: "/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 7 0 R >>" }))).toBe(false);
    // A JPEG is decoded whole, whatever stream holds it: its pixels count against the bound.
    expect(jpegSamples(jpegHeader(100, 50))).toBe(15_000);
    const dct = (data: Uint8Array) => rawPage(SLIP_TEXT, { objects: [{ dict: "/Filter /DCTDecode", data }] });
    expect(opensSafely(dct(jpegHeader(100, 50)))).toBe(true);
    expect(opensSafely(dct(jpegHeader(8000, 8000)))).toBe(false);
    const unreadable = jpegHeader(100, 50);
    unreadable[2] = 0xff;
    unreadable[3] = 0xf7;
    expect(jpegSamples(unreadable)).toBeNull();
    expect(opensSafely(dct(unreadable))).toBe(false);
  });

  it("stops reading a page's text past the bound on its characters, as on its runs", async () => {
    // Lines of 20,000 characters, in type small enough that each fits across the page (PDF.js drops what is off it).
    const line = "12,345.67 ".repeat(2_000);
    const long = (count: number) => rawPage(`BT /F1 0.05 Tf ${Array.from({ length: count }, (_, index) => `1 0 0 1 1 ${780 - index} Tm (${line}) Tj`).join("\n")} ET`);
    expect(await checked(long(2))).toBe(true);
    const past = long(Math.ceil(MAX_CHECKED_CHARS / line.length) + 1);
    expect(opensSafely(past)).toBe(true);
    expect(await checked(past)).toBe(false);
  });

  it("reads a run of a million parts in about the time of its length", () => {
    // About 0.2 s each in Node; 1.6 s and 0.9 s before each part's values were read once.
    const started = performance.now();
    expect(sorted(numbersIn("1 ".repeat(1_000_000)))).toEqual(["1"]);
    expect(sorted(numbersIn("12 345 ".repeat(200_000)))).toEqual(["12", "12345", "12345.12", "345", "345.12"]);
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  it("doesn't read a digital slip whose font is embedded, as TrueType too, in its dictionaries or in an object stream", async () => {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const font = await pdf.embedFont(readFileSync(resolve(import.meta.dirname, "../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf")), { subset: true });
    const page = pdf.addPage([612, 792]);
    T4.forEach(([label, amount], index) => page.drawText(`${label}   ${amount}`, { x: 40, y: 700 - index * 20, size: 11, font }));
    // Its font's dictionaries written as they are, and inside an object stream (pdf-lib's default).
    const plain = await pdf.save({ useObjectStreams: false });
    expect(new TextDecoder("latin1").decode(plain)).toContain("/FontFile2");
    for (const bytes of [plain, await pdf.save()]) expect(await fileNumbers(PDF, bytes)).toBeNull();
  });
});

describe("the reading of a file's bytes before PDF.js opens it", () => {
  it("takes about the time of the file's length, whatever its text (no pattern backtracks)", () => {
    const started = performance.now();
    const bytes = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
    // A name then a comment, over and over, with no line break; a long number after a key; an array of names that never
    // closes (PDF.js refuses it); a comment left open after a filter's key (it may hide one).
    expect(opensSafely(bytes("/a %".repeat(450_000)))).toBe(true);
    expect(opensSafely(bytes(`/Subtype ${"1".repeat(1_800_000)}`))).toBe(true);
    expect(opensSafely(bytes(`/Filter [${"/a ".repeat(500_000)}`))).toBe(true);
    expect(opensSafely(bytes(`/F %${"%".repeat(1_800_000)}`))).toBe(false);
    expect(opensSafely(bytes(`${"stream\n".repeat(200_000)}`))).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

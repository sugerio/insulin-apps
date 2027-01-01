import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

// Synthetic PDFs for the check of AI's amounts against a file's own text (server/lib/text-layer.ts): fictional slips
// drawn with pdf-lib, as a payroll program or a bank prints them, filled in as a fillable form, or scanned. Nothing here is
// an official form.

/** A line of a slip: its box label and the amount printed beside it. */
export type Row = [label: string, amount: string];

const TITLE = "T4 2025 Statement of Remuneration Paid (synthetic sample)";

async function start() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  return { pdf, font };
}

function rows(page: PDFPage, font: PDFFont, lines: Row[], top = 640) {
  lines.forEach(([label, amount], index) => {
    const y = top - index * 24;
    page.drawText(label, { x: 40, y, size: 9, font });
    page.drawText(amount, { x: 300, y, size: 11, font });
  });
}

/** A slip printed as text: its title, the issuer and person, and each box's amount, on one page or one page each. */
export async function digitalSlip(lines: Row[], options: { issuer?: string; person?: string; pages?: Row[][] } = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { pdf, font } = await start();
  for (const page of [lines, ...(options.pages ?? [])]) {
    const drawn = pdf.addPage([612, 792]);
    drawn.drawText(TITLE, { x: 40, y: 740, size: 14, font });
    drawn.drawText(`Employer: ${options.issuer ?? "Maple Corp"}   Employer account 12-3456789`, { x: 40, y: 710, size: 9, font });
    drawn.drawText(`Employee: ${options.person ?? "Alex Martin"}   SIN 000-000-000   Page 1`, { x: 40, y: 694, size: 9, font });
    rows(drawn, font, page);
  }
  return bytesOf(pdf);
}

/**
 * A slip whose amounts are printed with the dollars and the cents in boxes of their own, a little apart (or `gap` points
 * further apart), as some forms print them: "8123" and "45" for 8123.45.
 */
export async function splitCentsSlip(lines: [label: string, dollars: string, cents: string][], gap = 0): Promise<Uint8Array<ArrayBuffer>> {
  const { pdf, font } = await start();
  const page = pdf.addPage([612, 792]);
  page.drawText(TITLE, { x: 40, y: 740, size: 14, font });
  lines.forEach(([label, dollars, cents], index) => {
    const y = 640 - index * 24;
    page.drawText(label, { x: 40, y, size: 9, font });
    page.drawText(dollars, { x: 360 - font.widthOfTextAtSize(dollars, 11), y, size: 11, font });
    page.drawRectangle({ x: 364, y: y - 4, width: 0.6, height: 16 });
    page.drawText(cents, { x: 368 + gap, y, size: 11, font });
  });
  return bytesOf(pdf);
}

/**
 * A fillable slip filled in and saved without flattening: its amounts are only in the form fields' values, which the
 * page's text leaves out. `split` boxes have a field for the dollars and one for the cents beside it.
 */
export async function fillableSlip(fields: Row[], split: [label: string, dollars: string, cents: string][] = [], options: { xfa?: boolean } = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { pdf, font } = await start();
  const page = pdf.addPage([612, 792]);
  page.drawText(TITLE, { x: 40, y: 740, size: 14, font });
  const form = pdf.getForm();
  fields.forEach(([label, amount], index) => {
    const y = 640 - index * 30;
    page.drawText(label, { x: 40, y: y + 6, size: 9, font });
    const field = form.createTextField(`box${index}`);
    field.setText(amount);
    field.addToPage(page, { x: 300, y, width: 120, height: 20, font });
  });
  split.forEach(([label, dollars, cents], index) => {
    const y = 640 - (fields.length + index) * 30;
    page.drawText(label, { x: 40, y: y + 6, size: 9, font });
    const whole = form.createTextField(`split${index}.dollars`);
    whole.setText(dollars);
    whole.addToPage(page, { x: 300, y, width: 90, height: 20, font });
    const part = form.createTextField(`split${index}.cents`);
    part.setText(cents);
    part.addToPage(page, { x: 392, y, width: 28, height: 20, font });
  });
  // A checkbox, and a signature's place, as fillable slips have: they don't make a page unchecked.
  const box = form.createCheckBox("statutory");
  box.addToPage(page, { x: 40, y: 120, width: 10, height: 10 });
  if (!options.xfa) return bytesOf(pdf);
  // An XFA form's template beside its fields (a hybrid form). pdf-lib drops XFA from a form it saves, so it goes in after.
  const hybrid = await PDFDocument.load(await pdf.save());
  const acroForm = hybrid.catalog.lookup(PDFName.of("AcroForm"), PDFDict);
  acroForm.set(PDFName.of("XFA"), hybrid.context.register(hybrid.context.flateStream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>')));
  return new Uint8Array(await hybrid.save({ updateFieldAppearances: false })) as Uint8Array<ArrayBuffer>;
}

/**
 * A scanned page: a picture of the slip, as large as a scan at 150 dpi, optionally with the text a scanner's character
 * recognition lays under it, invisible or not.
 */
async function scannedPage(pdf: PDFDocument, font: PDFFont, ocr: Row[] = []) {
  const page = pdf.addPage([612, 792]);
  const image = await pdf.embedPng(png(640, 480));
  page.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  rows(page, font, ocr);
}

/** A scanned slip, every page a picture: with `ocr`, the text recognized on it, as some scanners add. */
export async function scannedSlip(ocr: Row[] = [], pages = 1): Promise<Uint8Array<ArrayBuffer>> {
  const { pdf, font } = await start();
  for (let page = 0; page < pages; page += 1) await scannedPage(pdf, font, ocr);
  return bytesOf(pdf);
}

/** A digital cover page that prints the totals, with the scanned slip behind it. */
export async function scanBehindCover(totals: Row[]): Promise<Uint8Array<ArrayBuffer>> {
  const { pdf, font } = await start();
  const cover = pdf.addPage([612, 792]);
  cover.drawText("Year-end summary (synthetic sample)", { x: 40, y: 740, size: 14, font });
  rows(cover, font, totals);
  await scannedPage(pdf, font);
  return bytesOf(pdf);
}

/** A slip printed as text with a blank page after it, as a printer's PDF can have; with `comment`, a note on that page. */
export async function withBlankPage(lines: Row[], options: { comment?: string } = {}): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.load(await digitalSlip(lines));
  const page = pdf.addPage([612, 792]);
  if (options.comment) {
    const note = pdf.context.obj({ Type: "Annot", Subtype: "Text", Rect: [40, 700, 60, 720], Contents: PDFString.of(options.comment) });
    page.node.addAnnot(pdf.context.register(note));
  }
  return bytesOf(pdf);
}

/** A slip printed as text, of `pages` pages. */
export async function manyPages(lines: Row[], pages: number): Promise<Uint8Array<ArrayBuffer>> {
  return digitalSlip(lines, { pages: Array.from({ length: pages - 1 }, () => lines) });
}

/** A page of `count` runs of text, each "11", apart from one another: its content written directly, as drawing each is slow. */
export async function manyRuns(count: number): Promise<Uint8Array<ArrayBuffer>> {
  const { pdf, font } = await start();
  const page = pdf.addPage([612, 792]);
  page.drawText("11", { x: 0, y: 0, size: 1, font });
  const name = page.node.Resources()!.lookup(PDFName.of("Font"), PDFDict).keys()[0]!.asString();
  const shows = Array.from({ length: count }, (_, index) => `1 0 0 1 ${(index % 150) * 4} ${790 - Math.floor(index / 150) * 1.1} Tm (11) Tj`);
  page.node.set(PDFName.of("Contents"), pdf.context.register(pdf.context.flateStream(`BT ${name} 1 Tf\n${shows.join("\n")}\nET`)));
  return bytesOf(pdf);
}

/** A slip printed as text, with a file attached that takes it past `bytes` (an attachment isn't a picture). */
export async function padded(lines: Row[], bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.load(await digitalSlip(lines));
  // Random bytes don't compress, so the file keeps its size.
  await pdf.attach(new Uint8Array(randomBytes(bytes)), "filler.bin", { mimeType: "application/octet-stream" });
  return bytesOf(pdf);
}

/**
 * A PDF that needs a password to open: its encryption dictionary's keys match no empty password (the standard
 * security handler, revision 2), so a reader asks for one.
 */
export function passwordProtected(): Uint8Array<ArrayBuffer> {
  const hex = (seed: number) => Array.from({ length: 32 }, (_, index) => ((seed + index * 37) & 0xff).toString(16).padStart(2, "0")).join("");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R >>",
    `<< /Filter /Standard /V 1 /R 2 /O <${hex(11)}> /U <${hex(97)}> /P -4 >>`,
    "<< /Length 8 >>\nstream\nxxxxxxxx\nendstream",
  ];
  return assemble(objects, `/Root 1 0 R /Encrypt 4 0 R /ID [<00112233445566778899aabbccddeeff><00112233445566778899aabbccddeeff>]`);
}

/** Bytes that start as a PDF does and aren't one. */
export const damaged = () => new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 9 0 R\n%%EOF\n") as Uint8Array<ArrayBuffer>;

/** A PNG's bytes (grey noise), `width` by `height`. */
export function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width * 3; x += 1) raw[y * (width * 3 + 1) + 1 + x] = (x * 7 + y * 13 + ((x * y) % 251)) & 0xff;
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  return concat([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 1 })), chunk("IEND", new Uint8Array())]);
}

/** A JPEG's first bytes: enough for the app's check of what a file is. */
export const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]) as Uint8Array<ArrayBuffer>;

async function bytesOf(pdf: PDFDocument): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await pdf.save()) as Uint8Array<ArrayBuffer>;
}

function assemble(objects: string[], trailer: string): Uint8Array<ArrayBuffer> {
  let text = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  text += `trailer\n<< /Size ${objects.length + 1} ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat([new TextEncoder().encode(type), data]);
  let crc = 0xffffffff;
  for (const byte of typed) crc = CRC[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(typed, 4);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

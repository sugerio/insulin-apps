import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { api } from "#shared";

// Form 3921's Copy B, the employee's statement, as a substitute statement under IRS Publication 1179: the form's title,
// the tax year, CORRECTED on a correction, the transferor's name, address and TIN in full, the employee's name and
// address with their TIN cut to its last four digits, the account number, Boxes 1 to 6 in order, and the instructions
// for the employee. Drawn with pdf-lib's standard fonts; the bytes never depend on when they were made, so a retry makes
// the same file. And the print pack: a year's Copy B files as one PDF, for mailing.

/** What a Copy B shows, as the record holds it when it is issued. */
export interface CopyBContent {
  taxYear: number;
  corrected: boolean;
  accountNumber: string;
  transferor: { name: string; address: api.Address | null; ein: string | null };
  employee: { name: string; address: api.Address | null; tinLast4: string | null };
  boxes: {
    grantDate: string;
    exerciseDate: string;
    exercisePrice: string | null;
    fmv: string | null;
    shares: string;
    box6: { name: string; address: api.Address | null; ein: string | null } | null;
  };
}

const PAGE: [number, number] = [612, 792];
const MARGIN = 54;
const INK = rgb(0, 0, 0);
const RULE = rgb(0.55, 0.55, 0.55);

/** The IRS's instructions for the employee, in short. */
const INSTRUCTIONS = [
  "You received this statement because your employer (or its transfer agent) transferred stock to you when you exercised an incentive stock option (ISO).",
  "Generally, you do not recognize income when you exercise an ISO. However, you may need to include the amount in Box 4 minus the amount in Box 3, multiplied by Box 5, as an adjustment for the alternative minimum tax (AMT). See Form 6251 and its instructions.",
  "You must also report a sale or other disposition of the stock on your tax return. Keep this statement: the dates and amounts in Boxes 1 to 5 help you work out your basis and holding period. See Pub. 525 and the instructions for Schedule D (Form 1040).",
  "Box 1. The date the option was granted. Box 2. The date you exercised the option. Box 3. The exercise price per share. Box 4. The fair market value (FMV) per share on the date you exercised. Box 5. The number of shares transferred to you. Box 6. If the corporation whose stock was transferred isn't the transferor, its name, address and employer identification number (EIN).",
  "Account number. A number your employer assigned to this form. It may be needed if you contact the IRS or your employer about it.",
];

function addressLines(address: api.Address | null): string[] {
  if (!address) return ["(no address on record)"];
  const city = [address.city, [address.region, address.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [address.line1, ...(address.line2 ? [address.line2] : []), `${city}${address.country && address.country !== "US" ? `, ${address.country}` : ""}`];
}

function money(value: string | null): string {
  if (value === null) return "(missing)";
  return `$${value}`;
}

/** The text with each character the standard font can't draw (outside WinAnsi) as "?", so a name never fails the PDF. */
export function drawable(text: string, font: PDFFont): string {
  return Array.from(text, (char) => {
    try {
      font.encodeText(char);
      return char;
    } catch {
      return "?";
    }
  }).join("");
}

/** Splits text into lines that fit a width at a size, by words. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of drawable(text, font).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

class Writer {
  y: number;
  constructor(readonly document: PDFDocument, public page: PDFPage, readonly regular: PDFFont, readonly bold: PDFFont) {
    this.y = PAGE[1] - MARGIN;
  }

  ensure(height: number) {
    if (this.y - height >= MARGIN) return;
    this.page = this.document.addPage(PAGE);
    this.y = PAGE[1] - MARGIN;
  }

  text(value: string, options: { size?: number; bold?: boolean; x?: number; gap?: number } = {}) {
    const size = options.size ?? 10;
    const font = options.bold ? this.bold : this.regular;
    for (const line of wrap(value, font, size, PAGE[0] - MARGIN - (options.x ?? MARGIN))) {
      this.ensure(size + 4);
      this.page.drawText(line, { x: options.x ?? MARGIN, y: this.y - size, size, font, color: INK });
      this.y -= size + (options.gap ?? 4);
    }
  }

  rule() {
    this.ensure(10);
    this.page.drawLine({ start: { x: MARGIN, y: this.y - 4 }, end: { x: PAGE[0] - MARGIN, y: this.y - 4 }, thickness: 0.5, color: RULE });
    this.y -= 12;
  }

  field(label: string, lines: string[]) {
    this.text(label, { size: 8, bold: true, gap: 2 });
    for (const line of lines) this.text(line, { size: 10, x: MARGIN + 8, gap: 2 });
    this.y -= 6;
  }
}

async function draw(document: PDFDocument, content: CopyBContent) {
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const writer = new Writer(document, document.addPage(PAGE), regular, bold);
  if (content.corrected) writer.text("CORRECTED", { size: 12, bold: true });
  writer.text(`Form 3921 (${content.taxYear})`, { size: 16, bold: true, gap: 2 });
  writer.text("Exercise of an Incentive Stock Option Under Section 422(b)", { size: 12, bold: true });
  writer.text("Copy B, for employee. This is important tax information and is being furnished to the IRS.", { size: 9 });
  writer.text("Department of the Treasury, Internal Revenue Service. OMB No. 1545-2129.", { size: 8 });
  writer.rule();
  writer.field("TRANSFEROR'S name, address and TIN", [
    content.transferor.name, ...addressLines(content.transferor.address), `TIN: ${content.transferor.ein ?? "(missing)"}`,
  ]);
  writer.field("EMPLOYEE'S name, address and TIN", [
    content.employee.name, ...addressLines(content.employee.address),
    `TIN: ${content.employee.tinLast4 ? `***-**-${content.employee.tinLast4}` : "(missing)"}`,
  ]);
  writer.field("Account number", [content.accountNumber]);
  writer.rule();
  writer.field("1  Date option granted", [content.boxes.grantDate]);
  writer.field("2  Date option exercised", [content.boxes.exerciseDate]);
  writer.field("3  Exercise price per share", [money(content.boxes.exercisePrice)]);
  writer.field("4  Fair market value per share on exercise date", [money(content.boxes.fmv)]);
  writer.field("5  No. of shares transferred", [content.boxes.shares]);
  writer.field("6  If other than TRANSFEROR, name, address and EIN of corporation whose stock is being transferred", content.boxes.box6
    ? [content.boxes.box6.name, ...addressLines(content.boxes.box6.address), `EIN: ${content.boxes.box6.ein ?? "(missing)"}`]
    : ["(blank)"]);
  writer.rule();
  writer.text("Instructions for Employee", { size: 11, bold: true });
  for (const paragraph of INSTRUCTIONS) {
    writer.text(paragraph, { size: 9, gap: 3 });
    writer.y -= 4;
  }
}

async function save(document: PDFDocument): Promise<Uint8Array<ArrayBuffer>> {
  return await document.save({ useObjectStreams: false, addDefaultPage: false }) as Uint8Array<ArrayBuffer>;
}

/** One Copy B, as PDF bytes that depend only on its content. */
export async function copyBPdf(content: CopyBContent): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create({ updateMetadata: false });
  await draw(document, content);
  return save(document);
}

/** Copy B files as one PDF, in order, for mailing. */
export async function printPack(parts: readonly Uint8Array[]): Promise<Uint8Array<ArrayBuffer>> {
  const pack = await PDFDocument.create({ updateMetadata: false });
  for (const part of parts) {
    const source = await PDFDocument.load(part, { updateMetadata: false });
    for (const page of await pack.copyPages(source, source.getPageIndices())) pack.addPage(page);
  }
  return save(pack);
}

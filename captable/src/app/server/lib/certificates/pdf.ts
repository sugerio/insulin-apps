import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { engine } from "#shared";
import { drawable, wrap } from "../tax/copy-b.ts";

// A share lot's stock certificate, drawn with pdf-lib's standard fonts from what the company's records say when it is
// generated: the company's legal name and state, the certificate number (the lot's display ID), the holder, the number of
// shares in figures and in words, the class and its par value, the issue date, the officers' signature block and, on a
// second page, the legends on the lot. The bytes depend only on that content, never on when they were made, so a retry
// makes the same file.

/** What a certificate shows. Quantities and par values are canonical decimal strings, dates `YYYY-MM-DD`. */
export interface CertificateContent {
  company: { legalName: string; state: string };
  number: string;
  holder: string;
  shares: string;
  stockClass: { name: string; type: "COMMON" | "PREFERRED"; parValue: string | null; currency: string };
  issueDate: string;
  legends: { name: string; text: string }[];
  /** The company's certificate signatories, primary first; an empty list leaves two unnamed lines. */
  signatories: { name: string; title: string | null }[];
}

const PAGE: [number, number] = [792, 612];
const MARGIN = 54;
const INK = rgb(0, 0, 0);
const RULE = rgb(0.45, 0.45, 0.45);

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion", "sextillion", "septillion",
  "octillion", "nonillion", "decillion"];

function underThousand(n: number): string {
  const words: string[] = [];
  if (n >= 100) words.push(`${ONES[Math.floor(n / 100)]} hundred`);
  const rest = n % 100;
  if (rest > 0 && rest < 20) words.push(ONES[rest]!);
  else if (rest >= 20) words.push(rest % 10 ? `${TENS[Math.floor(rest / 10)]}-${ONES[rest % 10]}` : TENS[Math.floor(rest / 10)]!);
  return words.join(" ");
}

/**
 * A share count in words, as a certificate writes it: "four million", "ten thousand two hundred fifty", and a fractional
 * part digit by digit ("one hundred point five").
 */
export function sharesInWords(value: string): string {
  const [whole = "0", fraction = ""] = engine.Dec.from(value).toString().split(".");
  const groups: number[] = [];
  for (let end = whole.length; end > 0; end -= 3) groups.unshift(Number(whole.slice(Math.max(0, end - 3), end)));
  if (groups.length > SCALES.length) return engine.Dec.from(value).toString();
  const words = groups
    .map((group, index) => (group === 0 ? "" : [underThousand(group), SCALES[groups.length - 1 - index]].filter(Boolean).join(" ")))
    .filter(Boolean);
  const integer = words.length > 0 ? words.join(" ") : ONES[0]!;
  // Beyond the named scales (more than 36 digits), the exact figure stands in for the words.
  return fraction ? `${integer} point ${Array.from(fraction, (digit) => ONES[Number(digit)]).join(" ")}` : integer;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 25, 2026". */
export function longDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${MONTHS[Number(month) - 1]} ${Number(day)}, ${year}`;
}

/** "$0.0001 per share", or that none is recorded. */
function parValueText(stockClass: CertificateContent["stockClass"]): string {
  if (stockClass.parValue === null) return "Par value: none recorded";
  return `Par value: ${engine.formatPrice(stockClass.parValue, { currency: stockClass.currency, minDecimals: 2, maxDecimals: 12 })} per share`;
}

/** A line centered on the page, its size reduced (to 7 at least) until it fits between the margins. */
function centered(page: PDFPage, text: string, font: PDFFont, size: number, y: number) {
  const line = drawable(text, font);
  let fitted = size;
  while (fitted > 7 && font.widthOfTextAtSize(line, fitted) > PAGE[0] - 2 * MARGIN) fitted -= 0.5;
  page.drawText(line, { x: Math.max(MARGIN, (PAGE[0] - font.widthOfTextAtSize(line, fitted)) / 2), y, size: fitted, font, color: INK });
}

/** Text at a size reduced (to 6 at least) until it fits a width. */
function fittedSize(text: string, font: PDFFont, size: number, width: number): number {
  let fitted = size;
  while (fitted > 6 && font.widthOfTextAtSize(text, fitted) > width) fitted -= 0.5;
  return fitted;
}

function drawFront(page: PDFPage, content: CertificateContent, regular: PDFFont, bold: PDFFont) {
  const [width, height] = PAGE;
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: INK, borderWidth: 1.5 });
  page.drawRectangle({ x: 30, y: 30, width: width - 60, height: height - 60, borderColor: RULE, borderWidth: 0.5 });
  const shares = engine.formatShares(content.shares);
  page.drawText(drawable(`Certificate No. ${content.number}`, bold), { x: MARGIN, y: height - MARGIN - 12, size: 12, font: bold, color: INK });
  const sharesLabel = drawable(`${shares} Shares`, bold);
  page.drawText(sharesLabel, { x: width - MARGIN - bold.widthOfTextAtSize(sharesLabel, 12), y: height - MARGIN - 12, size: 12, font: bold, color: INK });
  centered(page, content.company.legalName, bold, 22, height - 120);
  centered(page, `Incorporated under the laws of the State of ${content.company.state}`, regular, 11, height - 142);
  centered(page, "STOCK CERTIFICATE", bold, 16, height - 176);
  const typeName = content.stockClass.type === "PREFERRED" ? "preferred stock" : "common stock";
  centered(page, `${content.stockClass.name} (${typeName}). ${parValueText(content.stockClass)}`, regular, 11, height - 198);

  const body = `This certifies that ${content.holder} is the registered holder of ${shares} (${sharesInWords(content.shares)}) shares `
    + `of the ${content.stockClass.name} of ${content.company.legalName}, transferable only on the books of the corporation by `
    + "the holder in person or by a duly authorized attorney, upon surrender of this certificate properly endorsed. The shares "
    + "are subject to the legends set out on the following page.";
  // The statement at the largest size that leaves the issue date clear of the signature block.
  const bodyWidth = width - 2 * MARGIN - 40;
  const size = [12, 11, 10, 9, 8].find((candidate) => height - 236 - wrap(body, regular, candidate, bodyWidth).length * (candidate + 5) >= 170) ?? 8;
  let y = height - 236;
  for (const line of wrap(body, regular, size, bodyWidth)) {
    page.drawText(line, { x: MARGIN + 20, y, size, font: regular, color: INK });
    y -= size + 5;
  }
  page.drawText(drawable(`Issue date: ${longDate(content.issueDate)}`, regular), { x: MARGIN + 20, y: y - 8, size: 11, font: regular, color: INK });

  // The signature block: two lines, one for each officer named (an unnamed line for a missing one), with the name and
  // title printed under it.
  const signers = [0, 1].map((index) => content.signatories[index] ?? { name: "", title: null });
  const columnWidth = (width - 2 * MARGIN - 40) / 2;
  signers.forEach((signer, index) => {
    const x = MARGIN + 20 + index * columnWidth;
    const lineY = 120;
    const labelWidth = columnWidth - 40;
    page.drawLine({ start: { x, y: lineY }, end: { x: x + labelWidth, y: lineY }, thickness: 0.75, color: INK });
    const name = drawable(signer.name || "Authorized officer", signer.name ? bold : regular);
    const nameFont = signer.name ? bold : regular;
    page.drawText(name, { x, y: lineY - 14, size: fittedSize(name, nameFont, 10, labelWidth), font: nameFont, color: INK });
    if (signer.title) {
      const title = drawable(signer.title, regular);
      page.drawText(title, { x, y: lineY - 27, size: fittedSize(title, regular, 10, labelWidth), font: regular, color: INK });
    }
  });
  // A legal name such as "Acme Robotics, Inc." already ends the sentence.
  const records = content.company.legalName.endsWith(".") ? content.company.legalName : `${content.company.legalName}.`;
  centered(page, `Generated by Cap Table from the records of ${records}`, regular, 8, 44);
}

function drawLegends(document: PDFDocument, content: CertificateContent, regular: PDFFont, bold: PDFFont) {
  let page = document.addPage(PAGE);
  let y = PAGE[1] - MARGIN;
  const ensure = (needed: number) => {
    if (y - needed >= MARGIN) return;
    page = document.addPage(PAGE);
    y = PAGE[1] - MARGIN;
  };
  page.drawText(drawable(`Legends: certificate No. ${content.number}`, bold), { x: MARGIN, y: y - 14, size: 14, font: bold, color: INK });
  y -= 34;
  if (content.legends.length === 0) {
    page.drawText("No legends are recorded for these shares.", { x: MARGIN, y: y - 10, size: 10, font: regular, color: INK });
    return;
  }
  for (const legend of content.legends) {
    ensure(30);
    for (const line of wrap(legend.name, bold, 10, PAGE[0] - 2 * MARGIN)) {
      ensure(14);
      page.drawText(line, { x: MARGIN, y: y - 10, size: 10, font: bold, color: INK });
      y -= 14;
    }
    y -= 2;
    for (const paragraph of legend.text.split(/\r?\n/)) {
      for (const line of wrap(paragraph, regular, 9, PAGE[0] - 2 * MARGIN)) {
        ensure(13);
        page.drawText(line, { x: MARGIN, y: y - 9, size: 9, font: regular, color: INK });
        y -= 12;
      }
    }
    y -= 10;
  }
}

/** The certificate as PDF bytes that depend only on its content. */
export async function certificatePdf(content: CertificateContent): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const regular = await document.embedFont(StandardFonts.TimesRoman);
  const bold = await document.embedFont(StandardFonts.TimesRomanBold);
  drawFront(document.addPage(PAGE), content, regular, bold);
  drawLegends(document, content, regular, bold);
  return await document.save({ useObjectStreams: false, addDefaultPage: false }) as Uint8Array<ArrayBuffer>;
}

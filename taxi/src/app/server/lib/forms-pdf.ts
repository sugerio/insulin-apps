import { PDFArray, PDFDict, PDFDocument, PDFName, PrintScaling, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { amountStyleOf, formAmount, formNumber, printedPages, styleOf, type FilledForm, type PlacedAmount, type PlacedMark } from "../../shared/engine/forms.ts";
import { agencyOnSite, isRevenuQuebec, type DigitCells, type FormSpec } from "../../shared/engine/rules.ts";
import type { ByHandSheet } from "../../shared/engine/by-hand.ts";
import { decryptPdf } from "./pdf-decrypt.ts";

// Builds one return's PDF: each form (the CRA's, or the IRS's and a state's) with its amounts written in; then, for the
// agencies whose forms are never drawn on (engine/by-hand.ts), each one's list of what goes on its forms: for a resident
// of Quebec, to copy by hand onto Revenu Québec's; for a resident of a listed state, to type into its own fill-in forms;
// then a worksheet that says how every number was worked out. Each amount is drawn at its place on
// the form's own page (the IRS's fill-in forms lose their empty fields first, so a reader shows only what is drawn): dollars ending just left of the line between dollars and
// cents, cents just right of it (in a box with no such line, the amount with its decimal point ends at the box's end),
// in its agency's style, or its own (styleOf). A whole number ends where its dollars would; text starts at its box (smaller
// when it doesn't fit, but never below 8 points: one that still doesn't fit is left for the worksheet), a date and the
// digits after FTB 3506's printed decimal point have one digit per cell, and a tick is an X. A form's own settings
// (forms.yaml) change that for the forms that ask: a tick is an oval filled to its box, an amount in a comb has one
// digit per cell, the last in the last cell (right-aligned to Virginia's printed ".00"), and in cells measured one by
// one (New Jersey's) its cents in the cents cells, and an amount written unsigned has its line's LOSS box or oval
// filled, or a "-" in its sign box (Ohio's), when it is negative. A form may leave out pages of its PDF (printPages:
// Arizona's pages 3 to 6 when not completed), and the others keep their numbers. Everything is in black ink: New York
// asks for black only (IT-201-I, "How to fill in the forms") and the IRS for black on a substitute form (Pub 1167
// §3.2.3); the CRA, Revenu Québec and California take it. The PDF asks to be printed at actual size (PrintScaling None),
// as Minnesota requires ("Your software must set the PDF Viewer Preference PrintScaling to None") and North Carolina
// and Wisconsin ask: a page shrunk to fit the paper moves every box.

const SIZE = 9;
/** The smallest text drawn on a form: "Entries of taxpayer data may be no smaller than 8 points" (Pub 1167 §3.3.2). */
const MIN_SIZE = 8;
const INK = rgb(0, 0, 0);
const PAGE: [number, number] = [612, 792];
const MARGIN = 54;
/** The least room on the worksheet between a row's text and the answer beside it. */
const ANSWER_GAP = 6;

export interface Worksheet {
  title: string;
  /** Short paragraphs at the top: what this is and how to file it. */
  intro: string[];
  sections: { heading: string; rows: WorksheetRow[] }[];
}
/** A line of the worksheet: a name and its amount, with notes under it (a formula, a source). */
export interface WorksheetRow {
  text: string;
  amount?: string;
  notes?: string[];
}

export { amountStyleOf };

/** A text too long for its box even at 8 points: its box is left empty, and the worksheet lists it. */
export interface TooLong {
  form: FormSpec;
  page: number;
  key: string;
  text: string;
}

/**
 * The forms, then each listed agency's list of what goes on its forms (Revenu Québec's, to copy by hand; a US agency's,
 * to type into its fill-in forms), then the worksheet, which is told the texts left off the forms. A listed agency's form
 * is refused: it is listed, never drawn on.
 */
export async function buildReturnPdf(
  forms: { filled: FilledForm; template: Uint8Array }[],
  worksheet: (tooLong: TooLong[]) => Worksheet,
  lists: ByHandSheet[] = [],
): Promise<Uint8Array> {
  const drawn = forms.find(({ filled }) => filled.form.byHand || isRevenuQuebec(filled.form));
  if (drawn) {
    const agency = agencyOnSite(drawn.filled.form);
    throw new Error(
      agency?.entry === "typed"
        ? `${drawn.filled.form.id} is the ${agency.name}'s: it is listed for the person to type into its own fill-in form, never drawn on`
        : `${drawn.filled.form.id} is Revenu Québec's: it is listed for the person to copy by hand, never drawn on`,
    );
  }
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const clean = textCleaner(font);
  const tooLong: TooLong[] = [];
  for (const { filled, template } of forms) {
    // Revenu Québec's forms are encrypted (with an empty password), which pdf-lib can't read.
    const source = await PDFDocument.load(await decryptPdf(template));
    dropFields(source);
    // The pages that print, each known by its number on the form: a page left out isn't copied, and nothing is placed on
    // it (printedPages leaves out only a page nothing is placed on).
    const printed = printedPages(filled, source.getPageCount());
    const copied = await out.copyPages(source, printed.map((page) => page - 1));
    for (const page of copied) out.addPage(page);
    const pages = new Map(printed.map((page, index) => [page, copied[index]!]));
    const style = styleOf(filled.form);
    for (const amount of filled.amounts) {
      const page = pages.get(amount.page);
      if (!page) continue;
      // The mark is beside the line, on its own page (the compiler checks it is the line's).
      if (amount.negative) drawNegative(pages.get(amount.negative.page) ?? page, font, amount.negative);
      if (amount.cell !== undefined && amount.cells !== undefined) {
        drawComb(page, font, amount, amount.cell, amount.cells);
        continue;
      }
      if (amount.digitCells) {
        drawDigitCells(page, font, amount, amount.digitCells);
        continue;
      }
      // A whole-dollar form (California's, New York's) prints its own cents: a whole amount is written as dollars only,
      // and a decimal in a box with no point printed (New York's IT-216 line 10) with its decimal point. A ratio (Form
      // 1116's line 19) is written with the decimals it was worked out to.
      if ((filled.form.wholeDollars && amount.value.isInteger()) || amount.decimals !== undefined) {
        // A ratio its form asks to a number of places is written with all of them (IT-270's line 5: 0.6700, 1.0000).
        const text = formNumber(amount.value, style, filled.language, amount.fixed ? amount.decimals : 0);
        page.drawText(text, { x: amount.x - 2.5 - font.widthOfTextAtSize(text, SIZE), y: amount.y, size: SIZE, font, color: INK });
        continue;
      }
      const { dollars, cents } = formAmount(amount.value, style, filled.language);
      if (amount.plain) {
        const text = `${dollars}${filled.language === "fr" ? "," : "."}${cents}`;
        page.drawText(text, { x: amount.x - 2.5 - font.widthOfTextAtSize(text, SIZE), y: amount.y, size: SIZE, font, color: INK });
        continue;
      }
      page.drawText(dollars, { x: amount.x - 2.5 - font.widthOfTextAtSize(dollars, SIZE), y: amount.y, size: SIZE, font, color: INK });
      page.drawText(cents, { x: amount.x + 2.5, y: amount.y, size: SIZE, font, color: INK });
    }
    for (const mark of filled.marks) {
      const page = pages.get(mark.page);
      if (page && !drawMark(page, font, clean, mark) && mark.kind === "text") tooLong.push({ form: filled.form, page: mark.page, key: mark.key, text: mark.text });
    }
  }
  for (const list of lists) writeWorksheet(out, font, bold, list);
  const sheet = worksheet(tooLong);
  writeWorksheet(out, font, bold, sheet);
  out.setTitle(sheet.title);
  out.setProducer("Taxi");
  out.setCreator("Taxi");
  out.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  return out.save();
}

/**
 * Takes a fill-in form's fields off its pages, and its form (with the XFA part, which a reader would show instead of
 * the pages): what Taxi writes is drawn on the page, and an empty field left over it would be shaded, or typed into
 * over Taxi's text.
 */
function dropFields(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    const kept = annots.asArray().filter((ref) => doc.context.lookupMaybe(ref, PDFDict)?.get(PDFName.of("Subtype"))?.toString() !== "/Widget");
    if (kept.length === annots.size()) continue;
    if (kept.length === 0) page.node.delete(PDFName.of("Annots"));
    else page.node.set(PDFName.of("Annots"), doc.context.obj(kept));
  }
  doc.catalog.delete(PDFName.of("AcroForm"));
}

/** An amount in a comb: its digits, unsigned, one per cell and centred in it, the last digit in the comb's last cell. */
function drawComb(page: PDFPage, font: PDFFont, amount: PlacedAmount, cell: number, cells: number): void {
  const digits = [...amount.value.abs().toString()];
  digits.forEach((digit, index) => {
    const at = cells - digits.length + index;
    page.drawText(digit, { x: amount.x + cell * (at + 0.5) - font.widthOfTextAtSize(digit, SIZE) / 2, y: amount.y, size: SIZE, font, color: INK });
  });
}

/**
 * An amount in cells measured one by one: its digits, unsigned, each centred in its cell; the dollars' last digit in the
 * last dollar cell and the cents in the cents cells (a zero asked for is "0" and "00"), with nothing between them: the
 * form prints its commas and decimal point.
 */
function drawDigitCells(page: PDFPage, font: PDFFont, amount: PlacedAmount, cells: DigitCells): void {
  const [dollars, cents] = amount.value.abs().toFixed(2).split(".") as [string, string];
  const write = (digits: string, centres: number[]) =>
    [...digits].forEach((digit, index) => {
      const centre = centres[centres.length - digits.length + index]!;
      page.drawText(digit, { x: centre - font.widthOfTextAtSize(digit, SIZE) / 2, y: amount.y, size: SIZE, font, color: INK });
    });
  write(dollars, cells.dollars);
  if (cells.cents) write(cents, cells.cents);
}

/** A negative amount's mark beside its line: its LOSS box or oval filled, or a "-" centred in its sign box. */
function drawNegative(page: PDFPage, font: PDFFont, mark: NonNullable<PlacedAmount["negative"]>): void {
  // An X for a loss is only ever listed (compile.ts): drawing it waits for the Massachusetts Department of Revenue's answer.
  if (mark.mark === "cross") throw new Error("A loss marked with an X is listed for the person, never drawn");
  if (mark.mark === "fill") {
    fillOval(page, mark.x, mark.y, mark.width, mark.height);
    return;
  }
  // Helvetica's hyphen is about 0.28 of the size above the baseline.
  page.drawText("-", { x: mark.x - font.widthOfTextAtSize("-", SIZE) / 2, y: mark.y - SIZE * 0.28, size: SIZE, font, color: INK });
}

/**
 * An oval filled to the box centred at x and y, as a fill-in form fills it. Drawn rotated by nothing, which pdf-lib
 * writes as one path; unrotated, it saves and restores the graphics state inside the path, which a PDF mustn't do.
 */
function fillOval(page: PDFPage, x: number, y: number, width: number, height: number): void {
  page.drawEllipse({ x, y, xScale: width / 2, yScale: height / 2, color: INK, rotate: degrees(0) });
}

/** Writes a name, a date, a whole number or a tick at its place; false for a text too long for its box, left empty. */
function drawMark(page: PDFPage, font: PDFFont, clean: (text: string) => string, mark: PlacedMark): boolean {
  if (mark.kind === "tick") {
    if (mark.oval) {
      fillOval(page, mark.x, mark.y, mark.oval.width, mark.oval.height);
      return true;
    }
    // An X centred in the box: Helvetica's capitals are about 0.72 of the size high.
    page.drawText("X", { x: mark.x - font.widthOfTextAtSize("X", SIZE) / 2, y: mark.y - SIZE * 0.36, size: SIZE, font, color: INK });
    return true;
  }
  const text = clean(mark.text);
  if (mark.cell !== undefined) {
    [...text].forEach((char, index) => {
      page.drawText(char, { x: mark.x + mark.cell! * (index + 0.5) - font.widthOfTextAtSize(char, SIZE) / 2, y: mark.y, size: SIZE, font, color: INK });
    });
  } else if (mark.kind === "count") {
    page.drawText(text, { x: mark.x - 2.5 - font.widthOfTextAtSize(text, SIZE), y: mark.y, size: SIZE, font, color: INK });
  } else {
    // A long name gets smaller to stay in its box, down to 8 points; one that still doesn't fit isn't written at all,
    // rather than smaller, cut or past its box.
    const width = widthOf(font, text, SIZE);
    if (mark.width !== undefined && width > mark.width && widthOf(font, text, MIN_SIZE) > mark.width) return false;
    const size = mark.width !== undefined && width > mark.width ? Math.max(MIN_SIZE, (SIZE * mark.width) / width) : SIZE;
    page.drawText(text, { x: mark.x, y: mark.y, size, font, color: INK });
  }
  return true;
}

/**
 * The worksheet's pages, and those of each listed agency's list: text wrapped to the page, a
 * row's answer or amount at the right. The answer goes beside the first line of its row's text when it leaves ANSWER_GAP points between them; one too wide for that goes under the
 * whole text, on lines of its own wrapped to the page, so it is never drawn over the text. A row's text and answer stay
 * on one page when they fit on one.
 */
function writeWorksheet(out: PDFDocument, font: PDFFont, bold: PDFFont, worksheet: Worksheet | ByHandSheet): void {
  const clean = textCleaner(font);
  const width = PAGE[0] - 2 * MARGIN;
  const amountColumn = 110;
  const line = SIZE + 3;
  let page: PDFPage = out.addPage(PAGE);
  let y = PAGE[1] - MARGIN;
  const room = (height: number) => {
    if (y - height >= MARGIN) return;
    page = out.addPage(PAGE);
    y = PAGE[1] - MARGIN;
  };
  const paragraph = (text: string, options: { font?: PDFFont; size?: number; indent?: number; maxWidth?: number; gap?: number } = {}) => {
    const size = options.size ?? SIZE;
    const using = options.font ?? font;
    const indent = options.indent ?? 0;
    for (const line of wrap(clean(text), using, size, (options.maxWidth ?? width) - indent)) {
      room(size + 3);
      page.drawText(line, { x: MARGIN + indent, y: y - size, size, font: using });
      y -= size + 3;
    }
    y -= options.gap ?? 0;
  };

  paragraph(worksheet.title, { font: bold, size: 14, gap: 6 });
  for (const text of worksheet.intro) paragraph(text, { gap: 4 });
  for (const section of worksheet.sections) {
    y -= 8;
    room(40);
    paragraph(section.heading, { font: bold, size: 11, gap: 3 });
    for (const row of section.rows) {
      const text = wrap(clean(row.text), font, SIZE, width - amountColumn);
      const answer = row.amount === undefined ? undefined : clean(row.amount);
      const beside = answer !== undefined && widthOf(font, text[0]!, SIZE) + ANSWER_GAP + widthOf(font, answer, SIZE) <= width;
      const under = answer === undefined || beside ? [] : wrap(answer, font, SIZE, width);
      // The text and its answer move to the next page together when they don't fit on this one; a row longer than a
      // page starts where it is and goes on over as many as it needs.
      const block = (text.length + under.length) * line;
      room(block <= PAGE[1] - 2 * MARGIN ? block : line);
      const right = (words: string) => page.drawText(words, { x: MARGIN + width - widthOf(font, words, SIZE), y: y - SIZE, size: SIZE, font });
      if (beside) right(answer);
      for (const words of text) {
        room(line);
        page.drawText(words, { x: MARGIN, y: y - SIZE, size: SIZE, font });
        y -= line;
      }
      for (const words of under) {
        room(line);
        right(words);
        y -= line;
      }
      for (const note of row.notes ?? []) paragraph(note, { indent: 12, size: 8, maxWidth: width - amountColumn });
      y -= 2;
    }
  }
}

/** Splits text into lines that fit the width, breaking at spaces, and a word longer than a line where the line ends. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    for (const piece of widthOf(font, word, size) <= width ? [word] : pieces(word, font, size, width)) {
      const next = line ? `${line} ${piece}` : piece;
      if (widthOf(font, next, size) <= width || !line) {
        line = next;
        continue;
      }
      lines.push(line);
      line = piece;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

/** A word longer than a line, in pieces that each fit it. */
function pieces(word: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let piece = "";
  for (const char of word) {
    if (piece && widthOf(font, piece + char, size) > width) {
      out.push(piece);
      piece = "";
    }
    piece += char;
  }
  return [...out, piece];
}

/**
 * A text's width as drawText draws it, which is without the font's kerning: pdf-lib's widthOfTextAtSize subtracts
 * Helvetica's kerning pairs (AV, TA, Yo…), so a name in capitals can measure about a tenth narrower than it is drawn.
 */
function widthOf(font: PDFFont, text: string, size: number): number {
  let width = 0;
  for (const char of text) width += font.widthOfTextAtSize(char, size);
  return width;
}

/** The standard fonts write only Windows-1252 text: other characters become their nearest plain form, or "?". */
function textCleaner(font: PDFFont): (text: string) => string {
  const known = new Map<string, string>();
  const plain: Record<string, string> = { "≤": "<=", "≥": ">=", "→": "->", "−": "-", " ": " " };
  return (text) =>
    [...text]
      .map((char) => {
        const cached = known.get(char);
        if (cached !== undefined) return cached;
        let written = plain[char] ?? char;
        try {
          font.encodeText(written);
        } catch {
          written = "?";
        }
        known.set(char, written);
        return written;
      })
      .join("");
}

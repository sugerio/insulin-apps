import fontkit, { type Font, type TypeFeatures } from "@pdf-lib/fontkit";
import { PDFArray, PDFDict, PDFDocument, PDFName, PrintScaling, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { amountStyleOf, formAmount, formNumber, printedPages, styleOf, type FilledForm, type PlacedAmount, type PlacedMark } from "../../shared/engine/forms.ts";
import { agencyOnSite, isRevenuQuebec, type DigitCells, type FormSpec } from "../../shared/engine/rules.ts";
import { PLACEHOLDER, PLACEHOLDER_MEANS, type ByHandSheet } from "../../shared/engine/by-hand.ts";
import { NOTO_SANS_REGULAR } from "../fonts/noto-sans-regular.ts";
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
// one (New Jersey's) its cents in the cents cells, and a negative one its minus sign in the cell before its first digit
// (Georgia's); an amount written unsigned has its line's LOSS box or oval filled, or a "-" in its sign box (Ohio's),
// when it is negative; and a text in a comb for text (Georgia's names and dates) has a character to a box, or is left
// for the worksheet when it has more characters than boxes. A form may leave out pages of its PDF (printPages:
// Arizona's pages 3 to 6 when not completed), and the others keep their numbers. Everything is in black ink: New York
// asks for black only (IT-201-I, "How to fill in the forms") and the IRS for black on a substitute form (Pub 1167
// §3.2.3); the CRA, Revenu Québec and California take it. The PDF asks to be printed at actual size (PrintScaling None),
// as Minnesota requires ("Your software must set the PDF Viewer Preference PrintScaling to None") and North Carolina
// and Wisconsin ask: a page shrunk to fit the paper moves every box. Text is written as it was typed (Fonts, below): in
// Helvetica, and a character Helvetica doesn't encode in the fallback font, Noto Sans; a character neither has leaves its
// text off a form for the worksheet, and shows as PLACEHOLDER on a page of Taxi's own, which says what it means.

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
  /** What PLACEHOLDER (by-hand.ts) stands for, said under the title when the sheet shows it: in English unless given. */
  placeholder?: string;
}
/** A line of the worksheet: a name and its amount, with notes under it (a formula, a source). */
export interface WorksheetRow {
  text: string;
  amount?: string;
  notes?: string[];
}

export { amountStyleOf };

/**
 * A text left off its box, which is left empty, for the worksheet to list: too long for it even at 8 points, or with a
 * character no font of the PDF has (Fonts).
 */
export interface TooLong {
  form: FormSpec;
  page: number;
  key: string;
  text: string;
  why: "long" | "characters";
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
        : agency?.state !== undefined
          ? `${drawn.filled.form.id} is the ${agency.name}': it is listed for the person to write by hand on its own form, never drawn on`
          : `${drawn.filled.form.id} is Revenu Québec's: it is listed for the person to copy by hand, never drawn on`,
    );
  }
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const fonts: Fonts = { regular: font, bold, kinds: new Map() };
  // The fallback font is embedded before the first text that needs it is measured: drawing doesn't wait.
  await embedFallback(out, fonts, [...forms.flatMap(({ filled }) => filled.marks.flatMap((mark) => (mark.kind === "tick" ? [] : [mark.text]))), ...lists.flatMap((list) => sheetTexts(list))]);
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
      const why = page ? drawMark(page, fonts, mark) : undefined;
      if (why && mark.kind === "text") tooLong.push({ form: filled.form, page: mark.page, key: mark.key, text: mark.text, why });
    }
  }
  for (const list of lists) writeWorksheet(out, fonts, list);
  const sheet = worksheet(tooLong);
  await embedFallback(out, fonts, sheetTexts(sheet));
  writeWorksheet(out, fonts, sheet);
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
 * An amount in cells measured one by one: its digits, each centred in its cell; the dollars' last digit in the last
 * dollar cell and the cents in the cents cells (a zero asked for is "0" and "00"), with nothing between them: the form
 * prints its commas and decimal point. A negative one is unsigned, its line's box marked, or on a form that writes a
 * minus sign (Georgia's), has it in the cell before its first digit.
 */
function drawDigitCells(page: PDFPage, font: PDFFont, amount: PlacedAmount, cells: DigitCells): void {
  const [digits, cents] = amount.value.abs().toFixed(2).split(".") as [string, string];
  const dollars = amount.value.isNegative() && !amount.negative ? `-${digits}` : digits;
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

/**
 * Writes a name, a date, a whole number or a tick at its place, as typed (Fonts); or leaves a text off, its box empty, and
 * says why: too long for its box, or with a character no font of the PDF has.
 */
function drawMark(page: PDFPage, fonts: Fonts, mark: PlacedMark): TooLong["why"] | undefined {
  const font = fonts.regular;
  if (mark.kind === "tick") {
    if (mark.oval) {
      fillOval(page, mark.x, mark.y, mark.oval.width, mark.oval.height);
      return undefined;
    }
    // An X centred in the box: Helvetica's capitals are about 0.72 of the size high.
    page.drawText("X", { x: mark.x - font.widthOfTextAtSize("X", SIZE) / 2, y: mark.y - SIZE * 0.36, size: SIZE, font, color: INK });
    return undefined;
  }
  const text = printable(mark.text);
  if (graphemes(text).some((grapheme) => kindOf(fonts, grapheme) === "none")) return "characters";
  // A comb for text holds a character to a box: a longer text isn't written at all, rather than cut or past its boxes.
  if (mark.kind === "text" && mark.cells !== undefined && graphemes(text).length > mark.cells) return "long";
  if (mark.cell !== undefined) {
    graphemes(text).forEach((grapheme, index) => {
      const x = mark.x + mark.cell! * (index + 0.5) - widthOf(fonts, grapheme, font, SIZE) / 2;
      drawRuns(page, fonts, grapheme, { x, y: mark.y, size: SIZE, font, color: INK });
    });
  } else if (mark.kind === "count") {
    drawRuns(page, fonts, text, { x: mark.x - 2.5 - widthOf(fonts, text, font, SIZE), y: mark.y, size: SIZE, font, color: INK });
  } else {
    // A long name gets smaller to stay in its box, down to 8 points; one that still doesn't fit isn't written at all,
    // rather than smaller, cut or past its box.
    const width = widthOf(fonts, text, font, SIZE);
    if (mark.width !== undefined && width > mark.width && widthOf(fonts, text, font, MIN_SIZE) > mark.width) return "long";
    const size = mark.width !== undefined && width > mark.width ? Math.max(MIN_SIZE, (SIZE * mark.width) / width) : SIZE;
    drawRuns(page, fonts, text, { x: mark.x, y: mark.y, size, font, color: INK });
  }
  return undefined;
}

/**
 * The worksheet's pages, and those of each listed agency's list: text wrapped to the page, a
 * row's answer or amount at the right. The answer goes beside the first line of its row's text when it leaves ANSWER_GAP points between them; one too wide for that goes under the
 * whole text, on lines of its own wrapped to the page, so it is never drawn over the text. A row's text and answer stay
 * on one page when they fit on one. A character no font of the PDF has shows as PLACEHOLDER, and a sheet that shows it
 * says what it stands for under its title.
 */
function writeWorksheet(out: PDFDocument, fonts: Fonts, worksheet: Worksheet | ByHandSheet): void {
  const { regular: font, bold } = fonts;
  const clean = (text: string) => sheetText(fonts, text);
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
    for (const line of wrap(fonts, clean(text), using, size, (options.maxWidth ?? width) - indent)) {
      room(size + 3);
      drawRuns(page, fonts, line, { x: MARGIN + indent, y: y - size, size, font: using });
      y -= size + 3;
    }
    y -= options.gap ?? 0;
  };

  paragraph(worksheet.title, { font: bold, size: 14, gap: 6 });
  if (sheetTexts(worksheet).some((text) => clean(text).includes(PLACEHOLDER))) paragraph(worksheet.placeholder ?? PLACEHOLDER_MEANS.en, { gap: 4 });
  for (const text of worksheet.intro) paragraph(text, { gap: 4 });
  for (const section of worksheet.sections) {
    y -= 8;
    room(40);
    paragraph(section.heading, { font: bold, size: 11, gap: 3 });
    for (const row of section.rows) {
      const text = wrap(fonts, clean(row.text), font, SIZE, width - amountColumn);
      const answer = row.amount === undefined ? undefined : clean(row.amount);
      const beside = answer !== undefined && widthOf(fonts, text[0]!, font, SIZE) + ANSWER_GAP + widthOf(fonts, answer, font, SIZE) <= width;
      const under = answer === undefined || beside ? [] : wrap(fonts, answer, font, SIZE, width);
      // The text and its answer move to the next page together when they don't fit on this one; a row longer than a
      // page starts where it is and goes on over as many as it needs.
      const block = (text.length + under.length) * line;
      room(block <= PAGE[1] - 2 * MARGIN ? block : line);
      const right = (words: string) => drawRuns(page, fonts, words, { x: MARGIN + width - widthOf(fonts, words, font, SIZE), y: y - SIZE, size: SIZE, font });
      if (beside) right(answer);
      for (const words of text) {
        room(line);
        drawRuns(page, fonts, words, { x: MARGIN, y: y - SIZE, size: SIZE, font });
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

/** Every text a sheet prints: its title, intro, headings, and each row's text, answer and notes. */
function sheetTexts(sheet: Worksheet | ByHandSheet): string[] {
  return [sheet.title, ...sheet.intro, ...sheet.sections.flatMap((section) => [section.heading, ...section.rows.flatMap((row) => [row.text, row.amount ?? "", ...(row.notes ?? [])])])];
}

/** Splits text into lines that fit the width, breaking at spaces, and a word longer than a line where the line ends. */
function wrap(fonts: Fonts, text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of wordsOf(text)) {
    for (const piece of widthOf(fonts, word, font, size) <= width ? [word] : pieces(fonts, word, font, size, width)) {
      const next = line ? `${line} ${piece}` : piece;
      if (widthOf(fonts, next, font, size) <= width || !line) {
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

/** A text's words: what is between its spaces, a grapheme never split (an accent typed after a space stays with it). */
function wordsOf(text: string): string[] {
  const words: string[] = [];
  let word = "";
  for (const grapheme of graphemes(text)) {
    if (!/^\s+$/u.test(grapheme)) word += grapheme;
    else if (word) {
      words.push(word);
      word = "";
    }
  }
  return word ? [...words, word] : words;
}

/** A word longer than a line, in pieces that each fit it, never splitting a grapheme (a letter and its accents). */
function pieces(fonts: Fonts, word: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let piece = "";
  for (const grapheme of graphemes(word)) {
    if (piece && widthOf(fonts, piece + grapheme, font, size) > width) {
      out.push(piece);
      piece = "";
    }
    piece += grapheme;
  }
  return [...out, piece];
}

/**
 * The fonts a PDF writes its text in. Helvetica (and Helvetica Bold), which every PDF reader has, writes each character
 * it encodes (Windows-1252), so a PDF whose text it all encodes embeds no other font and is drawn as it always was. Any
 * other character is written in the fallback font, Noto Sans (fonts/noto-sans-regular.ts: Latin Extended-A and -B, Latin
 * Extended Additional, Greek and Cyrillic, among others), bold text in its regular weight; it is embedded in the
 * document, as a subset of the characters drawn, only when the document has such a character. The font is chosen for
 * each grapheme (a letter and its accents), and a text is measured as it is drawn: in runs of one font. A grapheme
 * neither font has (Chinese, Japanese or Korean writing, Arabic, Hebrew, the scripts of India, emoji) has no font, as a
 * Chinese, Japanese or Korean font is too large for the platform's 1 MiB a file: a form leaves its text off for the
 * worksheet to list, and a page of Taxi's own shows PLACEHOLDER.
 */
interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  fallback?: PDFFont;
  /** Each grapheme seen, and which font writes it. */
  kinds: Map<string, "standard" | "fallback" | "none">;
}

/** Characters written as their nearest plain form, as Helvetica has none of them: before any font is chosen. */
const PLAIN: Record<string, string> = { "≤": "<=", "≥": ">=", "→": "->", "−": "-", "\u00A0": " " };
/**
 * Text of Windows-1252's printable characters alone, as most is: each is a grapheme of its own, unchanged by NFC, and
 * written in Helvetica, so it is measured and drawn without the segmenter, which made a long worksheet several times
 * slower to print.
 */
const WINDOWS_1252 =
  /^[\x20-\x7E\xA0-\xFF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201A\u201C-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]*$/;
const SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });
/**
 * The fallback font's shaping, all of it off: pdf-lib draws each glyph at its advance, without the positions shaping
 * gives, so a character shaping splits (Noto Sans makes ị an i and a dot below) would be drawn out of place and read
 * back wrong. Off, each character is the one glyph the font's character map gives it, as it is measured. An accent NFC
 * doesn't compose with its letter (q and U+0301) is placed as MARKS places it, one character at a time (drawRuns).
 */
const NO_SHAPING: TypeFeatures = {
  ccmp: false,
  locl: false,
  rlig: false,
  mark: false,
  mkmk: false,
  calt: false,
  clig: false,
  liga: false,
  rclt: false,
  curs: false,
  kern: false,
  ltra: false,
  ltrm: false,
  rvrn: false,
};
/** NO_SHAPING but the positioning of accents on their letters (and on each other), for drawRuns to apply. */
const MARKS: TypeFeatures = { ...NO_SHAPING, mark: true, mkmk: true };

let fallbackFile: { bytes: Uint8Array; font: Font } | undefined;
/** The fallback font's file, decoded from its base64 once, and read by fontkit to know its characters. */
function fallbackFont(): { bytes: Uint8Array; font: Font } {
  if (!fallbackFile) {
    const bytes = Uint8Array.from(atob(NOTO_SANS_REGULAR.replace(/\s/g, "")), (char) => char.charCodeAt(0));
    fallbackFile = { bytes, font: fontkit.create(bytes) };
  }
  return fallbackFile;
}

/**
 * A text as it is written: composed (NFC, so an accent typed after its letter is one character), with PLAIN's
 * characters replaced, a line break or tab as a space, and other control characters left out.
 */
function printable(text: string): string {
  // The no-break space is the only one of PLAIN's characters in Windows-1252.
  if (WINDOWS_1252.test(text)) return text.replaceAll("\u00A0", " ");
  return [...text.normalize("NFC").replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ").replace(/\p{Cc}/gu, "")].map((char) => PLAIN[char] ?? char).join("");
}

/** A text's graphemes, each a letter with its accents, or one emoji. */
function graphemes(text: string): string[] {
  return WINDOWS_1252.test(text) ? [...text] : Array.from(SEGMENTER.segment(text), ({ segment }) => segment);
}

/** Which font writes a grapheme: Helvetica when it encodes it, else the fallback font when it has every character of it. */
function kindOf(fonts: Fonts, grapheme: string): "standard" | "fallback" | "none" {
  let kind = fonts.kinds.get(grapheme);
  if (kind) return kind;
  try {
    fonts.regular.encodeText(grapheme);
    kind = "standard";
  } catch {
    const font = fallbackFont().font;
    kind = [...grapheme].every((char) => font.hasGlyphForCodePoint(char.codePointAt(0)!)) ? "fallback" : "none";
  }
  fonts.kinds.set(grapheme, kind);
  return kind;
}

/** Embeds the fallback font, once, when one of the texts has a character Helvetica doesn't encode. */
async function embedFallback(out: PDFDocument, fonts: Fonts, texts: string[]): Promise<void> {
  if (fonts.fallback || !texts.some((text) => graphemes(printable(text)).some((grapheme) => kindOf(fonts, grapheme) !== "standard"))) return;
  fonts.fallback = await out.embedFont(fallbackFont().bytes, { subset: true, features: NO_SHAPING });
}

/** A text for a page of Taxi's own: printable, with PLACEHOLDER for each grapheme no font has. */
function sheetText(fonts: Fonts, text: string): string {
  return graphemes(printable(text))
    .map((grapheme) => (kindOf(fonts, grapheme) === "none" ? PLACEHOLDER : grapheme))
    .join("");
}

/** A printable text in runs of one font: its graphemes in the font asked for (Helvetica), or else the fallback font. */
function runsOf(fonts: Fonts, text: string, font: PDFFont): { text: string; font: PDFFont }[] {
  if (WINDOWS_1252.test(text)) return text ? [{ text, font }] : [];
  const runs: { text: string; font: PDFFont }[] = [];
  for (const grapheme of graphemes(text)) {
    const using = kindOf(fonts, grapheme) === "standard" ? font : (fonts.fallback ?? font);
    const last = runs.at(-1);
    if (last?.font === using) last.text += grapheme;
    else runs.push({ text: grapheme, font: using });
  }
  return runs;
}

/**
 * A text's width as drawText draws it, run by run, which is without Helvetica's kerning: pdf-lib's widthOfTextAtSize
 * subtracts Helvetica's kerning pairs (AV, TA, Yo…), so a name in capitals can measure about a tenth narrower than it is
 * drawn. The fallback font's width is its glyphs' advances, as drawn.
 */
function widthOf(fonts: Fonts, text: string, font: PDFFont, size: number): number {
  let width = 0;
  for (const run of runsOf(fonts, text, font)) {
    if (run.font === fonts.fallback) width += run.font.widthOfTextAtSize(run.text, size);
    else for (const char of run.text) width += run.font.widthOfTextAtSize(char, size);
  }
  return width;
}

/**
 * Draws a printable text from x, run by run, each in its font. In the fallback font, a grapheme of a letter and accents
 * NFC doesn't compose is drawn a character at a time, each accent where the font's positioning puts it on its letter:
 * pdf-lib would draw it at the letter's end, as the font doesn't place every accent for that (Noto Sans's diaeresis).
 */
function drawRuns(page: PDFPage, fonts: Fonts, text: string, options: { x: number; y: number; size: number; font: PDFFont; color?: ReturnType<typeof rgb> }): void {
  let x = options.x;
  for (const run of runsOf(fonts, text, options.font)) {
    if (run.font === fonts.fallback && graphemes(run.text).some((grapheme) => [...grapheme].length > 1)) {
      for (const grapheme of graphemes(run.text)) {
        drawPlaced(page, run.font, grapheme, { ...options, x, font: run.font });
        x += widthOf(fonts, grapheme, run.font, options.size);
      }
      continue;
    }
    page.drawText(run.text, { ...options, x, font: run.font });
    x += widthOf(fonts, run.text, run.font, options.size);
  }
}

/** A grapheme in the fallback font, each of its characters at the advance and offset MARKS gives it (drawRuns). */
function drawPlaced(page: PDFPage, font: PDFFont, grapheme: string, options: { x: number; y: number; size: number; font: PDFFont; color?: ReturnType<typeof rgb> }): void {
  const glyphs = fallbackFont().font;
  const chars = [...grapheme];
  const run = glyphs.layout(grapheme, MARKS);
  const { positions } = run;
  // MARKS substitutes no glyph, so each character has its own glyph (its character map's) and position; if ever not,
  // the grapheme is drawn whole.
  if (run.glyphs.length !== chars.length || run.glyphs.some((glyph, index) => glyph.id !== glyphs.glyphForCodePoint(chars[index]!.codePointAt(0)!).id)) {
    page.drawText(grapheme, options);
    return;
  }
  const scale = options.size / glyphs.unitsPerEm;
  let x = options.x;
  chars.forEach((char, index) => {
    const at = positions[index]!;
    page.drawText(char, { ...options, x: x + at.xOffset * scale, y: options.y + at.yOffset * scale, font });
    x += at.xAdvance * scale;
  });
}

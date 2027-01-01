import { inflateSync } from "node:zlib";
import { getDocumentProxy } from "unpdf";
import { Dec } from "../../shared/engine/decimal.ts";

// A check on AI's reading of a digital PDF (documents.ts): the numbers the file itself holds, in its pages' text and its
// form fields' values, so that an amount AI read that the file holds nowhere is marked unsure, for the person to check at
// Confirm. It only ever adds to what is unsure. A file is checked only when every page has a text layer with a number in
// it: a scan, a photo, a blank page or a scanned page behind a digital one leaves the whole file unchecked, as does a file
// that is encrypted, an XFA form, one past the bounds below, or one whose bytes show work PDF.js can't be held to
// (opensSafely). The text stays in this request's memory: it holds identifiers, so it is never logged, stored, put in a
// message or sent to the reader.
//
// The Worker serves other people's requests in the same isolate, so the check's memory and CPU are bounded by counts, never
// by time (Date.now() doesn't advance while a Worker computes): a file past a bound is left unchecked, never partly read.

/**
 * The bound on the work: a file of more bytes isn't opened, and one of more pages isn't read, so nothing in it is checked.
 * Measured in workerd with the production build (SUG-13549): a one-slip PDF takes 4 to 25 ms (about 30 ms more for the
 * first one an isolate reads, which loads PDF.js), 50 pages of a statement about 0.35 s, and 50 pages holding 2 MiB of
 * nothing but numbers about 2 s; a 10 MiB file of 1,350 pages would have taken 9.6 s. A file past the bound costs nothing
 * (more bytes) or the opening alone (more pages: 40 to 80 ms).
 */
export const MAX_CHECKED_PAGES = 50;
export const MAX_CHECKED_BYTES = 2 * 1024 * 1024;
/**
 * And the runs of text and field values a file may show in all (the 2 MiB of numbers above are about 90,000), and their
 * characters: PDF.js's text is read as a stream and dropped past either, so a file that would show more isn't read further.
 */
export const MAX_CHECKED_RUNS = 100_000;
export const MAX_CHECKED_CHARS = 500_000;
/** And the distinct numbers they hold, each kept in memory until the file is done. */
export const MAX_CHECKED_NUMBERS = 200_000;
/**
 * What PDF.js may read in all, measured before it opens the file: the file's bytes with every compressed stream in them
 * inflated (the bytes bound only what is stored: a 307 KB file can inflate to 300 MB), and the pixels of every JPEG. PDF.js
 * keeps what each piece of text shown is made of (measured in Node, SUG-14524: 2 MiB of short, different numbers shown
 * fit in a 64 MB heap, 3 MiB didn't, against a Worker isolate's 128 MB), and takes about 0.1 s a MiB of operators.
 */
export const MAX_DECODED_BYTES = 2 * 1024 * 1024;
/** And the places a compressed stream may start, each inflated in turn. */
export const MAX_STREAMS = 4_096;
/**
 * An image at least this many pixels on each side is a scanned page or a photo (a logo or a banner is smaller on one
 * side): its file isn't checked. It is found in the file's bytes, as PDF.js would decode the image to see it.
 */
export const SCANNED_IMAGE_SIDE = 400;

/** The numbers a file holds, as canonical decimals without their sign (a slip prints a negative as -1,234.00 or (1,234.00)). */
export type FileNumbers = ReadonlySet<string>;

/**
 * The boxes of a slip AI read from a checked file whose amount the file holds nowhere: to be marked unsure. Only amounts
 * are checked, not codes (a W-2's box 12 code) or amounts of 0. A slip is checked only when one of its amounts is in the
 * file (its anchor), so a slip that is a picture under a page of text, or one whose numbers the text left out, isn't
 * flagged whole; and a whole number under 100 is too common on a page (box numbers, days, page numbers) to anchor one.
 * An amount found may still belong to another box, slip or year: it is a reason to look, not a proof.
 */
export function notInFile(boxes: Readonly<Record<string, string>>, codes: Readonly<Record<string, unknown>>, numbers: FileNumbers): string[] {
  const amounts = Object.entries(boxes).filter(([box, amount]) => !(box in codes) && /^\d+(\.\d+)?$/.test(amount) && !Dec.from(amount).isZero());
  const found = (amount: string) => numbers.has(Dec.from(amount).toString());
  if (!amounts.some(([, amount]) => found(amount) && !/^\d{1,2}$/.test(Dec.from(amount).toString()))) return [];
  return amounts.filter(([, amount]) => !found(amount)).map(([box]) => box);
}

/** What a page shows at a place: a run of its text, or a form field's value. */
interface Shown {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The numbers in a digital PDF, or null when the file isn't checked. Never throws: a file that can't be checked is
 * only left unchecked, and never fails the upload or the reading.
 */
export async function fileNumbers(contentType: string, bytes: Uint8Array): Promise<FileNumbers | null> {
  if (contentType !== "application/pdf" || bytes.byteLength > MAX_CHECKED_BYTES) return null;
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    if (hasLargeImage(bytes) || !opensSafely(bytes)) return null;
    // A copy: PDF.js may take the buffer it is given. An error stops it rather than skip a part of a page.
    pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0, stopAtErrors: true, disableFontFace: true });
    if (pdf.numPages === 0 || pdf.numPages > MAX_CHECKED_PAGES) return null;
    const numbers = new Set<string>();
    let runs = 0;
    let chars = 0;
    // Counts each run against the bounds: false once the file shows more than it may.
    const within = (text: string) => (runs += 1) <= MAX_CHECKED_RUNS && (chars += text.length) <= MAX_CHECKED_CHARS;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      // The page's text and its form fields' values; a comment's text (a note stuck on the page) is read too, but only these
      // two make the page usable.
      const shown: Shown[] = [];
      const noted: Shown[] = [];
      // The text as a stream, a chunk at a time: PDF.js waits for each chunk to be taken, so past a bound it is cancelled
      // rather than left to build the rest of the page.
      const reader = page.streamTextContent().getReader();
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        for (const item of chunk.value.items) {
          if (!("str" in item) || item.str.trim() === "") continue;
          if (!within(item.str)) {
            // Not awaited: the document is destroyed below in any case, and nothing waits on PDF.js to agree.
            reader.cancel(new Error("past the bound")).catch(() => undefined);
            return null;
          }
          shown.push({ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: item.height || Math.hypot(item.transform[2], item.transform[3]) });
        }
      }
      for (const annotation of (await page.getAnnotations()) as { rect?: number[]; fieldValue?: unknown; contentsObj?: { str?: unknown } }[]) {
        const rect = annotation.rect;
        if (!rect || rect.length !== 4) continue;
        const at = (text: string): Shown => ({ text, x: rect[0]!, y: rect[1]!, width: rect[2]! - rect[0]!, height: rect[3]! - rect[1]! });
        for (const [value, into] of [[annotation.fieldValue, shown], [annotation.contentsObj?.str, noted]] as const) {
          if (typeof value !== "string" || value.trim() === "") continue;
          if (!within(value)) return null;
          into.push(at(value));
        }
      }
      const onPage = numbersShown(shown);
      // A page without a number has no usable text layer (a scan, a photo, a blank page): nothing in the file is checked.
      if (onPage.size === 0) return null;
      for (const number of [...onPage, ...numbersShown(noted)]) numbers.add(number);
      if (numbers.size > MAX_CHECKED_NUMBERS) return null;
      page.cleanup();
    }
    return numbers;
  } catch {
    return null;
  } finally {
    await pdf?.loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * The numbers shown on a page: in each run of text or field value by itself, and in each line read across, where runs
 * a little apart are spaced, runs far apart stay separate, and runs that touch are read both joined and spaced. So a
 * number split over two runs is found whole (45 000,00), and dollars and cents printed in separate boxes, or fields side
 * by side, are found as one amount (8123 and 45 as 8123.45), as well as each part. A run of two digits alone is also read
 * as the cents of each whole number in the few runs before it on its line, however far: a form's cents box can be well
 * apart from its dollars.
 */
export function numbersShown(shown: readonly Shown[]): Set<string> {
  const numbers = new Set<string>();
  for (const each of shown) for (const number of numbersIn(each.text)) numbers.add(number);
  // Lines, top to bottom: a run within half a height of a line's first run is on that line.
  const lines: Shown[][] = [];
  for (const each of [...shown].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0]!.y - each.y) <= Math.max(line[0]!.height, each.height, 1) / 2) line.push(each);
    else lines.push([each]);
  }
  for (const line of lines) {
    if (line.length < 2) continue;
    line.sort((a, b) => a.x - b.x);
    for (const number of readAcross(line)) numbers.add(number);
    line.forEach((cents, index) => {
      const digits = cents.text.trim();
      if (index === 0 || !/^\d{2}$/.test(digits)) return;
      for (const whole of readAcross(line.slice(Math.max(0, index - CENTS_REACH), index))) {
        if (!whole.includes(".")) numbers.add(Dec.from(`${whole}.${digits}`).toString());
      }
    });
  }
  return numbers;
}

/** How many runs before a run of two digits are read for the dollars it may be the cents of. */
const CENTS_REACH = 8;

/** The numbers in a line's runs (left to right) read across: runs that touch joined, and again spaced. */
function readAcross(line: readonly Shown[]): Set<string> {
  let joined = line[0]!.text;
  let spaced = joined;
  for (let index = 1; index < line.length; index += 1) {
    const before = line[index - 1]!;
    const gap = line[index]!.x - (before.x + before.width);
    const size = Math.max(before.height, line[index]!.height, 1);
    joined += (gap < size / 4 ? "" : gap <= size * 3 ? " " : "\t") + line[index]!.text;
    spaced += (gap <= size * 3 ? " " : "\t") + line[index]!.text;
  }
  return new Set([...numbersIn(joined), ...numbersIn(spaced)]);
}

/** Digits with single separators between them: a point, a comma or a space (also a non-breaking, narrow or thin one). */
const RUN = /(?<!\d)\d+(?:[.,\u0020\u00a0\u202f\u2009]\d+)*/g;
const SPACE = /[\u0020\u00a0\u202f\u2009]/;
/** An identifier or a date: digits joined by a hyphen or a slash (12-3456789, 123-45-6789, 2026-01-15, 12/31/2026). */
const JOINED_BEFORE = /\d[-/]$/;
const JOINED_AFTER = /^[-/]\d/;

/**
 * The numbers in a text, as canonical decimals without a sign: with thousands separated by commas or spaces, a decimal
 * point or comma (Quebec slips print 45 000,00), with or without cents, whole numbers only (1234 isn't in 123456789, nor
 * in 12-3456789). Where the spaces could be read several ways, each way is a number: "8123 45" holds 8123, 45 and
 * 8123.45; "45 000,00" holds 45000, 45 and 0. Only numbers an amount could be are kept: up to 9 digits and 2 decimals.
 */
export function numbersIn(text: string): Set<string> {
  const numbers = new Set<string>();
  const canon = remembered();
  for (const match of text.matchAll(RUN)) {
    const start = match.index;
    const end = start + match[0].length;
    const parts = match[0].split(SPACE);
    // The part joined to an identifier or a date is its own; the rest of the run isn't (60000 12-3456789 holds 60000).
    if (JOINED_BEFORE.test(text.slice(Math.max(0, start - 2), start))) parts.shift();
    if (JOINED_AFTER.test(text.slice(end, end + 2))) parts.pop();
    for (let first = 0; first < parts.length; first += 1) {
      for (const value of valuesOfPart(parts[first]!, canon)) if (value !== "") numbers.add(value);
      for (let last = first + 1; last < parts.length && last < first + 5; last += 1) {
        // Parts between the first and the last are thousands (exactly three digits) in every reading valuesOf makes, and the
        // last is cents (two digits) or thousands, so a long run costs no more than a short one.
        if (last - 1 > first && !/^\d{3}$/.test(parts[last - 1]!)) break;
        if (!/^\d{2,3}$|^\d{3}[.,]\d{1,2}$/.test(parts[last]!)) continue;
        for (const value of valuesOf(parts.slice(first, last + 1), canon)) if (value !== "") numbers.add(value);
      }
    }
  }
  return numbers;
}

/** The values a run of space-separated parts can be read as, whole: one number, thousands in groups, or dollars and cents. */
function valuesOf(parts: string[], canon = canonical): string[] {
  if (parts.length === 1) return valuesOfPart(parts[0]!, canon);
  const values: string[] = [];
  const last = parts[parts.length - 1]!;
  const groups = parts.slice(1, -1);
  // Thousands in groups of three: 45 000,00, 1 234 567.89.
  if (/^\d{1,3}$/.test(parts[0]!) && groups.every((group) => /^\d{3}$/.test(group)) && /^\d{3}([.,]\d{1,2})?$/.test(last)) {
    values.push(...valuesOfPart(parts.join(""), canon));
  }
  // Dollars, then the cents printed apart: 8123 45, 45 000 00.
  if (/^\d{2}$/.test(last)) {
    const dollars = parts.slice(0, -1);
    const whole = dollars.length === 1 ? valuesOfPart(dollars[0]!, canon) : valuesOf(dollars, canon);
    for (const value of whole) if (!value.includes(".")) values.push(canon(`${value}.${last}`));
  }
  return values;
}

/** The values one part can be read as: 1234, 1,234, 1,234.56, 1234.5, 1234,56 or 1.234,56. */
function valuesOfPart(part: string, canon = canonical): string[] {
  if (/^\d+$/.test(part)) return [canon(part)];
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(part)) return [canon(part.replace(/,/g, ""))];
  if (/^\d+\.\d{1,2}$/.test(part)) return [canon(part)];
  if (/^\d+,\d{1,2}$/.test(part)) return [canon(part.replace(",", "."))];
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(part)) return [canon(part.replace(/\./g, "").replace(",", "."))];
  return [];
}

/** A decimal as the slips' amounts are kept (Dec's text: 1234, 1234.5), or "" past what an amount can be. */
function canonical(value: string): string {
  return /^\d{1,9}(\.\d{1,2})?$/.test(value) ? Dec.from(value).toString() : "";
}

/** canonical, read once for each value however often a text repeats it (for one text only: nothing of it is kept after). */
function remembered(): (value: string) => string {
  const read = new Map<string, string>();
  return (value) => {
    let text = read.get(value);
    if (text === undefined) read.set(value, (text = canonical(value)));
    return text;
  };
}

/**
 * Whether the file holds an image as large as a scanned page or a photo. An image's dictionary is never compressed (a
 * stream is never in an object stream), so its size can be read from the bytes, with its names' #xx escapes read as the
 * characters they are (/Im#61ge is /Image); one whose size isn't a plain number counts as large. An image inside a page's
 * compressed content (an inline image, which scanners hardly use for a page) isn't seen.
 */
export function hasLargeImage(bytes: Uint8Array): boolean {
  const text = unescaped(latin1(bytes));
  const image = /\/Subtype\s*\/Image\b/g;
  for (const match of text.matchAll(image)) {
    const start = text.lastIndexOf("obj", match.index);
    const end = text.indexOf("stream", match.index);
    if (start < 0 || end < 0 || end - start > 4096) return true;
    const dictionary = text.slice(start, end);
    const width = /\/(?:Width|W)\s+(\d+)(?![\d.]|\s+\d+\s+R)/.exec(dictionary);
    const height = /\/(?:Height|H)\s+(\d+)(?![\d.]|\s+\d+\s+R)/.exec(dictionary);
    if (!width || !height || Math.min(Number(width[1]), Number(height[1])) >= SCANNED_IMAGE_SIDE) return true;
  }
  return false;
}

/**
 * Whether PDF.js's work on the file is bounded, read from its bytes before PDF.js opens it. Limits on bytes, pages and runs
 * don't bound that work (a 307 KB file inflated to 300 MB; 1.8 KB of forms drawing forms took seconds), so the file is left
 * unchecked when any of these holds, each over every place it could be, with no need to know which object is which:
 * - it is encrypted (its streams can't be measured until PDF.js decrypts them), or an XFA form;
 * - it would read as more than MAX_DECODED_BYTES, or a compressed stream fails to inflate cleanly. Every place after the
 *   keyword `stream` that starts as zlib data does is inflated, by node:zlib with its output and input capped, so a bomb
 *   stops at the cap: PDF.js inflates what a stream holds, and no more;
 * - a stream names a filter other than FlateDecode or DCTDecode (LZW, RunLength and CCITT also expand, and a chain of
 *   filters multiplies), or one by reference; or predictor parameters of an unbounded row;
 * - it embeds a font program (FontFile, FontFile2 or FontFile3), or has a Type 3 font. PDF.js picks a program's parser by
 *   its first bytes or, failing that, by the font's declared type, so any of them may reach the Type 1 or CFF parser, which
 *   runs glyph programs with no bound on their calls of one another (and a TrueType cmap may map a million codes);
 * - its CMaps' ranges and CID fonts' ranges of widths would map more than MAX_MAPPED codes (PDF.js sets each, and a CMap
 *   may hold 16.7 million); it may load more than MAX_FONTS fonts, or fonts that map more than MAX_MAPPING codes between
 *   them (each font reads its CMap again, so many fonts may share one); or it holds more than MAX_DICTIONARIES
 *   dictionaries (PDF.js keeps an object for each annotation of a page);
 * - it has form XObjects and draws an XObject anywhere: a form may draw forms, each drawing them again, and PDF.js
 *   evaluates each drawing afresh (20 levels of two forms each drawing both of the next is a million drawings). Without
 *   forms, an XObject drawn is an image, which text extraction skips; with forms but no drawing, no form is drawn but
 *   as a form field's appearance, once.
 * A name's #xx escapes are read as the characters they are, and the values inside compressed streams (object streams)
 * are read as those outside.
 */
export function opensSafely(bytes: Uint8Array): boolean {
  const raw = latin1(bytes);
  const seen: Seen = { mapped: 0, largest: 0, fonts: 0, dictionaries: 0, form: false, drawing: false, jpeg: false };
  if (!safeText(unescaped(raw), seen)) return false;
  // What PDF.js could read: the bytes outside compressed streams, and what those inflate to.
  let decoded = bytes.length;
  let input = 0;
  // The end of the compressed data inflated so far: a stream found inside another's data adds its output, and takes
  // away no bytes already taken away.
  let covered = 0;
  let streams = 0;
  // Where the next line feed and carriage return are, kept so that finding each stream's start reads the file once.
  let lf = 0;
  let cr = 0;
  const next = (character: string, from: number) => {
    const index = raw.indexOf(character, from);
    return index < 0 ? Infinity : index;
  };
  for (let at = raw.indexOf("stream"); at >= 0; at = raw.indexOf("stream", at + 6)) {
    // A stream's data starts after the line break that follows its keyword, as PDF.js reads it.
    if (lf < at + 6) lf = next("\n", at + 6);
    if (cr < at + 6) cr = next("\r", at + 6);
    const eol = Math.min(lf, cr);
    if (eol === Infinity) break;
    const start = eol + (raw[eol] === "\r" && raw[eol + 1] === "\n" ? 2 : 1);
    // PDF.js's own check of a zlib header (it doesn't check the window's size: zlib does, and refuses it below).
    const method = bytes[start];
    const flags = bytes[start + 1];
    if (method === undefined || flags === undefined || (method & 0x0f) !== 8 || ((method << 8) | flags) % 31 !== 0 || flags & 0x20) continue;
    if ((streams += 1) > MAX_STREAMS) return false;
    let buffer: Uint8Array;
    let consumed: number;
    try {
      // Input past what is left of twice the byte bound is cut off, so a stream not done by then fails as unfinished.
      const inflation = inflateSync(bytes.subarray(start, Math.min(bytes.length, start + 2 * MAX_CHECKED_BYTES - input)), {
        maxOutputLength: MAX_DECODED_BYTES,
        info: true,
      }) as unknown as { buffer: Uint8Array; engine: { bytesWritten: number } };
      ({ buffer } = inflation);
      consumed = inflation.engine.bytesWritten;
    } catch {
      return false;
    }
    decoded += buffer.byteLength - Math.max(0, start + consumed - Math.max(start, covered));
    covered = Math.max(covered, start + consumed);
    input += consumed;
    if (decoded > MAX_DECODED_BYTES || !safeText(unescaped(latin1(buffer)), seen)) return false;
  }
  if (decoded > MAX_DECODED_BYTES || (seen.form && seen.drawing)) return false;
  if (!seen.jpeg) return true;
  const pixels = jpegSamples(bytes);
  return pixels !== null && decoded + pixels <= MAX_DECODED_BYTES;
}

/** What the file's text has shown so far. */
interface Seen {
  /** The codes mapped by CMaps' ranges, and the characters given a width by CID fonts' ranges (/W, /W2): in all, and most in one CMap or array. */
  mapped: number;
  largest: number;
  /** The fonts PDF.js may load, each reading its CMap and widths again (a CMap or an array may be shared by many). */
  fonts: number;
  /** Dictionaries: each annotation is one, and PDF.js keeps an object for each annotation of a page. */
  dictionaries: number;
  form: boolean;
  drawing: boolean;
  jpeg: boolean;
}

// Pieces of PDF syntax, for reading a text without parsing it. Each matches one way only, so no text makes them slow. A
// comment where a value is read (PDF allows one between any two tokens) is read as a value that leaves the file unchecked.
const WHITE = String.raw`[\0\t\n\f\r ]`;
/** Where a name or a keyword ends. */
const END = String.raw`(?=[\0\t\n\f\r /\[\]()<>{}%]|$)`;
const NAME = String.raw`/[^\0\t\n\f\r /\[\]()<>{}%]*`;
/** A reference (7 0 R), or numbers a comment breaks, which may be one. */
const REFERENCE = String.raw`\d+(?:${WHITE}*%|${WHITE}+\d+(?:${WHITE}*%|${WHITE}+R${END}))`;
const UNSAFE = new RegExp(String.raw`/(?:Encrypt|XFA|FontFile|FontFile2|FontFile3|Type3)${END}|/Subtype${END}${WHITE}*(?:%|${REFERENCE})`);
/** A stream's filters' key (/F is PDF.js's short key for /Filter), and what may come before its value: space, and comments closed within 128 characters. */
const FILTER = new RegExp(String.raw`/(?:Filter|F)${END}`, "g");
const SKIPPED = new RegExp(String.raw`(?:${WHITE}|%[^\r\n]{0,128}[\r\n])*`, "y");
/** An array's names, up to the first thing in it that isn't one (PDF.js refuses a filter that isn't a name there). */
const NAMES = new RegExp(String.raw`(?:${WHITE}|${NAME}|%[^\r\n]{0,128}[\r\n])*`, "y");
const NAME_AT = new RegExp(NAME, "y");
const REFERENCE_AT = new RegExp(REFERENCE, "y");
/** The filters PDF.js decodes with (any other name it passes over), and those of them whose work is measured here. */
const DECODING = new Set(["/FlateDecode", "/Fl", "/DCTDecode", "/DCT", "/LZWDecode", "/LZW", "/RunLengthDecode", "/RL", "/CCITTFaxDecode", "/CCF", "/JBIG2Decode", "/JPXDecode", "/JPX", "/ASCII85Decode", "/A85", "/ASCIIHexDecode", "/AHx", "/BrotliDecode", "/Crypt"]);
const MEASURED = new Set(["/FlateDecode", "/Fl", "/DCTDecode", "/DCT"]);
/** A predictor's parameters, which size the row PDF.js holds: each must be a plain integer within its bound. */
const PARAMETER = new RegExp(String.raw`/(Columns|Colors|BitsPerComponent|BPC)${END}${WHITE}*(?:(\d+)(?![\d.]|${WHITE}*%|${WHITE}+\d+${WHITE}+R${END}))?`, "g");
const PARAMETER_BOUND: Record<string, number> = { Columns: 10_000, Colors: 32, BitsPerComponent: 16, BPC: 16 };
const FORM = new RegExp(String.raw`/Form${END}`);
/**
 * An XObject drawn: its name, then Do; or Do first on a line, as after a comment (which runs to the line's end), so no
 * comment between the name and Do hides it.
 */
const DRAWING = new RegExp(String.raw`${NAME}${WHITE}+Do${END}|[\r\n][\0\t\f ]*Do${END}`);

/** Whether a text of the file (outside or inside a compressed stream) holds nothing that leaves the file unchecked. */
function safeText(text: string, seen: Seen): boolean {
  if (UNSAFE.test(text)) return false;
  for (const key of text.matchAll(FILTER)) {
    const filters = filtersAt(text, key.index + key[0].length);
    if (filters === null) return false;
    const decoding = filters.filter((filter) => DECODING.has(filter));
    // One filter, measured: a chain would decode what the first one gives (Flate of Flate), which isn't measured.
    if (decoding.length > 1 || decoding.some((filter) => !MEASURED.has(filter))) return false;
    seen.jpeg ||= decoding.some((filter) => filter.startsWith("/DCT"));
  }
  for (const [, key, value] of text.matchAll(PARAMETER)) {
    if (value === undefined || Number(value) > PARAMETER_BOUND[key!]!) return false;
  }
  seen.form ||= FORM.test(text);
  seen.drawing ||= DRAWING.test(text);
  seen.dictionaries += text.split("<<").length - 1;
  // PDF.js loads a font from a dictionary whose /Subtype is a name (it refuses one that isn't), once for each: every such
  // subtype but those of images, forms and annotations is counted as a font.
  for (const [, subtype] of text.matchAll(SUBTYPE)) if (!NOT_FONTS.has(subtype!)) seen.fonts += 1;
  let cmap = 0;
  for (const section of text.matchAll(CMAP_RANGES)) {
    const span = rangesSpan(text, section.index + section[0].length, "cmap");
    if (span === null || (seen.mapped += span) > MAX_MAPPED) return false;
    cmap += span;
  }
  seen.largest = Math.max(seen.largest, cmap);
  for (const key of text.matchAll(WIDTHS)) {
    SKIPPED.lastIndex = key.index + key[0].length;
    SKIPPED.exec(text);
    const at = SKIPPED.lastIndex;
    if (text[at] !== "[") {
      if (!readable(text, at)) return false;
      continue;
    }
    const span = rangesSpan(text, at + 1, "widths");
    if (span === null || (seen.mapped += span) > MAX_MAPPED) return false;
    seen.largest = Math.max(seen.largest, span);
  }
  return seen.dictionaries <= MAX_DICTIONARIES && seen.fonts <= MAX_FONTS && seen.fonts * seen.largest <= MAX_MAPPING;
}

/** A CMap's ranges (PDF.js maps each code of a range, up to 16.7 million in one CMap), and a CID font's widths (a range of them is set code by code, unbounded). */
const CMAP_RANGES = /begin(?:bf|cid|notdef)range(?=[\0\t\n\f\r /\[\]()<>{}%]|$)/g;
const WIDTHS = new RegExp(String.raw`/W2?${END}`, "g");
/** The codes a file's CMaps and CID widths may map in all (a CMap's identity range of two-byte codes is 65,536), and its dictionaries. */
export const MAX_MAPPED = 65_536;
export const MAX_DICTIONARIES = 10_000;
/**
 * The fonts PDF.js may load, and the codes they may map in all, each font reading its CMap or widths again. Measured in
 * Node (SUG-14524): 2,000 fonts took 5 s and 91 MB of heap; 60 fonts sharing a CMap of 65,536 codes took more than 128 MB.
 */
export const MAX_FONTS = 200;
export const MAX_MAPPING = 1_000_000;
const SUBTYPE = new RegExp(String.raw`/Subtype${END}${WHITE}*(${NAME})`, "g");
const NOT_FONTS = new Set(
  "Image Form PS XML Link Widget Text FreeText Line Square Circle Polygon PolyLine Highlight Underline Squiggly StrikeOut Stamp Caret Ink Popup FileAttachment Sound Movie Screen PrinterMark TrapNet Watermark 3D RichMedia Redact Projection"
    .split(" ")
    .map((name) => `/${name}`),
);
/**
 * How many codes the ranges starting at a place map: in a CMap, each pair of codes (low, high) up to its end keyword; in a
 * widths array, each three numbers in a row whose first two are integers (first, last, width: PDF.js sets every code from
 * first to last), up to the array's end. Null for what can't be read here: a code not in hex, a reference (PDF.js reads
 * a referenced value in a widths array), or no end. It reads the text once, token by token.
 */
function rangesSpan(text: string, at: number, kind: "cmap" | "widths"): number | null {
  let span = 0;
  let depth = 0;
  const numbers: number[] = [];
  const codes: number[] = [];
  // In a CMap, whether the next token is a range's destination, and whether it is inside the destination's array.
  let destination = false;
  let inDestination = false;
  for (let index = at; index < text.length; ) {
    const character = text[index]!;
    if (PDF_WHITE.has(character)) {
      index += 1;
      continue;
    }
    if (character === "%") {
      const lf = text.indexOf("\n", index);
      const cr = text.indexOf("\r", index);
      if (lf < 0 && cr < 0) return null;
      index = lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
      continue;
    }
    if (character === "<") {
      const close = text.indexOf(">", index);
      if (close < 0) return null;
      const code = codeOf(text.slice(index, close + 1));
      index = close + 1;
      if (kind === "widths") {
        numbers.length = 0;
        continue;
      }
      if (inDestination) continue;
      if (destination) {
        destination = false;
        continue;
      }
      codes.push(code);
      if (codes.length === 2) {
        span += Math.max(0, codes[1]! - codes[0]! + 1);
        codes.length = 0;
        destination = true;
      }
      continue;
    }
    if (character === "[" || character === "]") {
      index += 1;
      if (kind === "cmap") {
        if (character === "[" && destination) inDestination = true;
        else if (character === "]" && inDestination) inDestination = destination = false;
        continue;
      }
      if (character === "]" && depth === 0) return span;
      depth += character === "[" ? 1 : -1;
      numbers.length = 0;
      continue;
    }
    // A word or a number, up to the next delimiter or white space.
    let stop = index + 1;
    while (stop < text.length && !PDF_WHITE.has(text[stop]!) && !"%<>[]()/{}".includes(text[stop]!)) stop += 1;
    const token = text.slice(index, stop);
    index = stop;
    if (kind === "cmap") {
      if (/^end(?:bf|cid|notdef)range$/.test(token)) return span;
      if (character === "(") return null;
      // A number (a CID) as the destination.
      if (destination && !inDestination) destination = false;
      continue;
    }
    if (token === "R") return null;
    if (depth === 0 && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) {
      numbers.push(Number(token));
      if (numbers.length > 3) numbers.shift();
      if (numbers.length === 3 && Number.isInteger(numbers[0]) && Number.isInteger(numbers[1])) span += Math.max(0, numbers[1]! - numbers[0]! + 1);
    } else if (depth === 0) numbers.length = 0;
  }
  return null;
}

const PDF_WHITE = new Set(["\0", "\t", "\n", "\f", "\r", " "]);

/** A CMap code's value as PDF.js reads it: its bytes, big-endian, the last four kept. */
function codeOf(hex: string): number {
  let digits = hex.slice(1, -1).replace(/[^0-9A-Fa-f]/g, "");
  if (digits.length % 2 === 1) digits += "0";
  let value = 0;
  for (let index = 0; index < digits.length; index += 2) value = ((value << 8) | Number.parseInt(digits.slice(index, index + 2), 16)) >>> 0;
  return value;
}

/**
 * The filters named at a place after a filter's key: a name, or an array's names; none for a value that is neither (a number,
 * a string: not a filter to PDF.js); or null for a value that may be one but can't be read here: a reference, or a comment
 * not closed within 128 characters. Only a name PDF.js decodes with matters, so binary bytes that happen to follow /F are
 * read as names PDF.js would pass over.
 */
function filtersAt(text: string, at: number): string[] | null {
  SKIPPED.lastIndex = at;
  SKIPPED.exec(text);
  at = SKIPPED.lastIndex;
  const first = text[at];
  if (first === "/") {
    NAME_AT.lastIndex = at;
    return [NAME_AT.exec(text)![0]];
  }
  if (first === "[") {
    NAMES.lastIndex = at + 1;
    const names = NAMES.exec(text)![0];
    if (!readable(text, at + 1 + names.length)) return null;
    return names.replace(/%[^\r\n]*/g, " ").match(new RegExp(NAME, "g")) ?? [];
  }
  return readable(text, at) ? [] : null;
}

/** Whether the value at a place is read as what it is: not a reference, nor a comment left open. */
function readable(text: string, at: number): boolean {
  if (text[at] === "%") return false;
  REFERENCE_AT.lastIndex = at;
  return !REFERENCE_AT.test(text);
}

/**
 * The samples PDF.js would decode from the file's JPEGs, width × height × colours from each one's frame header, or null for
 * one whose header can't be read: PDF.js decodes a JPEG whole, whatever the stream says it is. A JPEG is bytes from its
 * start (FF D8), whose segments are read up to the frame's header, as PDF.js reads them.
 */
export function jpegSamples(bytes: Uint8Array): number | null {
  let total = 0;
  for (let at = bytes.indexOf(0xff); at >= 0; at = bytes.indexOf(0xff, at + 1)) {
    if (bytes[at + 1] !== 0xd8 || bytes[at + 2] !== 0xff) continue;
    const samples = frameSamples(bytes, at + 2);
    if (samples === null) return null;
    total += samples;
  }
  return total;
}

function frameSamples(bytes: Uint8Array, at: number): number | null {
  for (let segment = 0; segment < 64; segment += 1) {
    if (bytes[at] !== 0xff) return null;
    while (bytes[at] === 0xff) at += 1;
    const marker = bytes[at] ?? 0;
    // A frame's header: its height, width and colours.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = ((bytes[at + 4] ?? 0) << 8) | (bytes[at + 5] ?? 0);
      const width = ((bytes[at + 6] ?? 0) << 8) | (bytes[at + 7] ?? 0);
      const colours = bytes[at + 8] ?? 0;
      return height > 0 && width > 0 && colours > 0 && colours <= 4 ? height * width * colours : null;
    }
    // The segments PDF.js reads by their length before the frame: application data, comments, tables, restart interval.
    if (!((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe || marker === 0xdb || marker === 0xc4 || marker === 0xdd)) return null;
    const length = ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
    if (length < 2) return null;
    at += 1 + length;
  }
  return null;
}

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
/** A text with its names' #xx escapes read as the characters they are (/Im#61ge is /Image). */
const unescaped = (text: string) => text.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));

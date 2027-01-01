import { getDocumentProxy } from "unpdf";
import { Dec } from "../../shared/engine/decimal.ts";

// A check on AI's reading of a digital PDF (documents.ts): the numbers the file itself holds, in its pages' text and its
// form fields' values, so that an amount AI read that the file holds nowhere is marked unsure, for the person to check at
// Confirm. It only ever adds to what is unsure. A file is checked only when every page has a text layer with a number in
// it: a scan, a photo, a blank page or a scanned page behind a digital one leaves the whole file unchecked, as does a file
// PDF.js can't open without a password, an XFA form, or one past the bound below. The text stays in this request's memory:
// it holds identifiers, so it is never logged, stored, put in a message or sent to the reader.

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
 * And the runs of text and field values a file may show in all (the 2 MiB of numbers above are about 90,000): the bytes
 * bound what is stored, not what compressed pages hold once inflated, so a file past this isn't read further.
 */
export const MAX_CHECKED_RUNS = 100_000;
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
    if (hasLargeImage(bytes)) return null;
    // A copy: PDF.js may take the buffer it is given. An error stops it rather than skip a part of a page.
    pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0, stopAtErrors: true, disableFontFace: true });
    if (pdf.numPages === 0 || pdf.numPages > MAX_CHECKED_PAGES) return null;
    if (((await pdf.getMetadata()).info as { IsXFAPresent?: boolean }).IsXFAPresent) return null;
    const numbers = new Set<string>();
    let runs = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const [text, annotations] = await Promise.all([page.getTextContent(), page.getAnnotations()]);
      // The page's text and its form fields' values; a comment's text (a note stuck on the page) is read too, but only these
      // two make the page usable.
      const shown: Shown[] = [];
      const noted: Shown[] = [];
      for (const item of text.items) {
        if (!("str" in item) || item.str.trim() === "") continue;
        shown.push({ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: item.height || Math.hypot(item.transform[2], item.transform[3]) });
      }
      for (const annotation of annotations as { rect?: number[]; fieldValue?: unknown; contentsObj?: { str?: unknown } }[]) {
        const rect = annotation.rect;
        if (!rect || rect.length !== 4) continue;
        const at = (text: string): Shown => ({ text, x: rect[0]!, y: rect[1]!, width: rect[2]! - rect[0]!, height: rect[3]! - rect[1]! });
        if (typeof annotation.fieldValue === "string" && annotation.fieldValue.trim() !== "") shown.push(at(annotation.fieldValue));
        if (typeof annotation.contentsObj?.str === "string" && annotation.contentsObj.str.trim() !== "") noted.push(at(annotation.contentsObj.str));
      }
      runs += shown.length + noted.length;
      if (runs > MAX_CHECKED_RUNS) return null;
      const onPage = numbersShown(shown);
      // A page without a number has no usable text layer (a scan, a photo, a blank page): nothing in the file is checked.
      if (onPage.size === 0) return null;
      for (const number of [...onPage, ...numbersShown(noted)]) numbers.add(number);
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
  for (const match of text.matchAll(RUN)) {
    const start = match.index;
    const end = start + match[0].length;
    const parts = match[0].split(SPACE);
    // The part joined to an identifier or a date is its own; the rest of the run isn't (60000 12-3456789 holds 60000).
    if (JOINED_BEFORE.test(text.slice(Math.max(0, start - 2), start))) parts.shift();
    if (JOINED_AFTER.test(text.slice(end, end + 2))) parts.pop();
    for (let first = 0; first < parts.length; first += 1) {
      for (let last = first; last < parts.length && last < first + 5; last += 1) {
        for (const value of valuesOf(parts.slice(first, last + 1))) if (value !== "") numbers.add(value);
      }
    }
  }
  return numbers;
}

/** The values a run of space-separated parts can be read as, whole: one number, thousands in groups, or dollars and cents. */
function valuesOf(parts: string[]): string[] {
  if (parts.length === 1) return valuesOfPart(parts[0]!);
  const values: string[] = [];
  const last = parts[parts.length - 1]!;
  const groups = parts.slice(1, -1);
  // Thousands in groups of three: 45 000,00, 1 234 567.89.
  if (/^\d{1,3}$/.test(parts[0]!) && groups.every((group) => /^\d{3}$/.test(group)) && /^\d{3}([.,]\d{1,2})?$/.test(last)) {
    values.push(...valuesOfPart(parts.join("")));
  }
  // Dollars, then the cents printed apart: 8123 45, 45 000 00.
  if (/^\d{2}$/.test(last)) {
    const dollars = parts.slice(0, -1);
    const whole = dollars.length === 1 ? valuesOfPart(dollars[0]!) : valuesOf(dollars);
    for (const value of whole) if (!value.includes(".")) values.push(canonical(`${value}.${last}`));
  }
  return values;
}

/** The values one part can be read as: 1234, 1,234, 1,234.56, 1234.5, 1234,56 or 1.234,56. */
function valuesOfPart(part: string): string[] {
  if (/^\d+$/.test(part)) return [canonical(part)];
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(part)) return [canonical(part.replace(/,/g, ""))];
  if (/^\d+\.\d{1,2}$/.test(part)) return [canonical(part)];
  if (/^\d+,\d{1,2}$/.test(part)) return [canonical(part.replace(",", "."))];
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(part)) return [canonical(part.replace(/\./g, "").replace(",", "."))];
  return [];
}

/** A decimal as the slips' amounts are kept (Dec's text: 1234, 1234.5), or "" past what an amount can be. */
function canonical(value: string): string {
  return /^\d{1,9}(\.\d{1,2})?$/.test(value) ? Dec.from(value).toString() : "";
}

/**
 * Whether the file holds an image as large as a scanned page or a photo. An image's dictionary is never compressed (a
 * stream is never in an object stream), so its size can be read from the bytes, with its names' #xx escapes read as the
 * characters they are (/Im#61ge is /Image); one whose size isn't a plain number counts as large. An image inside a page's
 * compressed content (an inline image, which scanners hardly use for a page) isn't seen.
 */
export function hasLargeImage(bytes: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(bytes).replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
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

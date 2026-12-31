import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRadioGroup, PDFRawStream, PDFString, PDFHexString, PDFTextField, decodePDFRawStream } from "pdf-lib";
import type { Measured, Point, TextItem } from "./form-measure.ts";

// How the layout script places things on an IRS form. The IRS publishes its forms as fill-in PDFs: each box is a form
// field with its own rectangle, and the form's XFA part gives each field a spoken label that starts with its line
// number ("1a. Total amount from Form(s) W-2, box 1"). So nothing is measured from the drawing: a right-aligned field is
// an amount row named by the line number in its label, and the other places (names, ticks, a dependant's column) are
// named in the layout script by their field, with a piece of their label to check that the field is still the one meant.
//
// California's Franchise Tax Board publishes fill-in PDFs too, without an XFA part: each field's tooltip is its label
// ("Line 13. Enter federal adjusted gross income…", "Line 2b. Column B. Subtractions."), and a field set to the right
// holds an amount. readFtbFields reads them the same way, and ftbLineOf finds the line (and column) a label names.
//
// New York's Department of Taxation and Finance publishes fill-in PDFs mostly without tooltips: a field's name is then
// its label ("Line33" on Form IT-201, "6 dollars15" on IT-215, "line 3 dollars27" on IT-272). readNyFields reads them,
// and nyLineOf finds the line in the name. Some name every field by its zone ("Page 1 Zone 24") and label it with a
// tooltip ("Box 1 Wages, tips, other compensation"), the same on each record of a table (2025's Forms IT-2 and
// IT-1099-R as reissued in 2026): their places are found by the tooltip, the page and the record from the top
// (IrsPlaceByLabel), and each amount at the cents the form prints after its box (`printedCents`).
//
// Virginia Tax's fill-in PDFs (Form 760, Schedule ADJ, Virginia Schedule A) are read as FTB's are, by their tooltips,
// which start with the line ("1. Federal Adjusted Gross Income", "13 Total Deductions", "19a Your Virginia
// Witholding"): vaLineOf finds it. Each amount is a comb of one-digit cells (nine before a printed ".00").
//
// New Jersey's Division of Taxation publishes the NJ-1040 with each digit of an amount in a box of its own, a field of
// one character, and the commas and decimal point printed between the boxes. Its fields' names don't say their line
// (the field "51" is line 52's first box), so such a row is read by where its boxes are and what the form prints
// around them (digitRows).
//
// The Wisconsin Department of Revenue's fill-in PDFs (Form 1 and its Schedules I, AD, SB and WD) are read as New
// York's are, each field's tooltip its label, which names its line in one of a few ways ("Line 4; …", "Schedule 2,
// line 1, column A; …", "Additions to Income - Line 4 - …", "Part III, line 18. …"): wiLineOf finds it.
//
// Arizona's Department of Revenue names each field of its fill-in PDFs by its line ("12", "29a"), and readAzFields reads
// the name as the label, for azLineOf. Form 140 has no field for some lines (page 3's 8C, page 6's X and Z), which are
// placed at the line code the form prints beside them, in another field's column (`printed`).
//
// The Oklahoma Tax Commission names each field of its fill-in PDFs (Forms 511, 511-EIC and 538-S) by its part and line
// ("511 Part 1 3", "511A 1", "538-S Part 3 14-1", "Part II Tax Year 2024 Line 16"), and Form 538-S's fields have no
// tooltips: readOkFields reads each name as its label, for okLineOf.

/** A field's box on the form, with its label. */
export interface IrsField {
  /** The field's name inside its page, as the PDF names it: `f1_47[0]`, `Table_Dependents[0].Row1[0].f1_31[0]`. */
  name: string;
  kind: "text" | "tick";
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** A text field whose text is set to the right of its box: an amount. */
  right: boolean;
  /** A box of one character per cell (a social security number): never filled by the app, unless a place names it. */
  comb: boolean;
  /** A comb's number of cells (its MaxLen). */
  maxLength?: number;
  label: string;
}

/**
 * A place named in the layout script: the field, and a piece of its label. A text field can hold a whole number
 * (`count`, ending at the box's right end), a field with `cells` is the first of a row of one-character boxes (a
 * year of birth), and a `comb` is one field of one-character cells (the two digits after FTB 3506's printed decimal
 * point): both are written one character per box. A comb named with `text` is a text box instead, for text that never
 * has more characters than the comb has cells (IT-2's box 15b: a W-2's state, two letters in two cells).
 */
export interface IrsPlace {
  field: string;
  label: string;
  count?: true;
  /** A text box not set to the right that holds an amount (Form 760's exemptions in dollars): a row at its right end. */
  amount?: true;
  cells?: string[];
  comb?: true;
  text?: true;
  /**
   * The first box of a row of one-character boxes that is an amount (digitRows), named because the form prints no
   * line number just left of it.
   */
  digits?: true;
  /**
   * A row with no field of its own (Arizona's Form 140 has none for page 3's line 8C or page 6's lines X and Z): on the
   * baseline of the line code the form prints at the field's column on its page (`printed`, within LINE_REACH of the
   * field's left end), at the field's x. The field itself keeps its own row.
   */
  printed?: string;
  /**
   * The field of an amount's cents, a box of its own just right of its dollars' box (New Jersey's schedules: NJ-BUS-1's
   * `Text1` and `Paty111ada`): the amount is written with its dollars ending in the dollars' box and its cents in this
   * one, as a box with a line between dollars and cents is (the row isn't `plain`).
   */
  cents?: string;
  /**
   * An amount whose cents the form prints just after its box, "." and "00" or ".00", where the box may end anywhere a
   * few points short of them (New York's 2025 IT-2 and IT-1099-R as reissued: 1 to 6 points): the row is where that
   * point starts, on its baseline, so the dollars end just before it, as measureWiForm and measureCtForm place an
   * amount at the ".00" printed. It needs the form's printed text.
   */
  printedCents?: true;
  /**
   * A text box of more than one line, its text written on the first: New York's IT-1099-R as reissued has one box for
   * the payer's name and full address, where Taxi writes the name and leaves the lines below for the address, as the
   * first issue's "Payer's Name & Addr-1" did. Its baseline is as far below the box's top as a box of 12 points puts it.
   */
  firstLine?: true;
}

/**
 * A place whose field is found by its label, not its name, for a PDF whose names say nothing of what each field is
 * (New York's 2025 IT-2 and IT-1099-R as reissued, "Page 1 Zone 24"): `label` is then the field's whole label, which
 * `of` fields on the page have (one per record of a table), and the place is the `nth` of them from the top, from 1.
 * Any other count is refused, so a record is never taken by the order the PDF lists its fields in.
 */
export interface IrsPlaceByLabel extends Omit<IrsPlace, "field"> {
  page: number;
  nth: number;
  of: number;
}

/** The widest cents written, "00" in Helvetica at 9 points (forms-pdf.ts): a digit is 556/1000 em. */
const CENTS_WIDTH = 2 * 0.556 * 9;
/** forms-pdf.ts ends an amount's dollars this far left of its row's x, and starts its cents this far right of it. */
const CENTS_GAP = 2.5;
/** How far right of an amount's box its printed cents may start (`printedCents`), and how far left inside it: in points. */
const PRINTED_CENTS_REACH = 8;
const PRINTED_CENTS_INSIDE = 2;
/** How far the printed cents' baseline may be from the box's: 1.3 points on New York's reissued 2025 IT-2. */
const PRINTED_CENTS_BAND = 3;

/** Each field of an IRS fill-in PDF, with its label from the form's XFA part. */
export async function readIrsFields(bytes: Uint8Array): Promise<IrsField[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const acroForm = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  const xfa = acroForm?.lookupMaybe(PDFName.of("XFA"), PDFArray);
  if (!xfa) throw new Error("The PDF has no XFA part: it isn't an IRS fill-in form");
  let template: string | undefined;
  for (let index = 0; index + 1 < xfa.size(); index += 2) {
    const key = xfa.lookup(index);
    const name = key instanceof PDFString || key instanceof PDFHexString ? key.decodeText() : "";
    const stream = xfa.lookup(index + 1);
    if (name === "template" && stream instanceof PDFRawStream) template = new TextDecoder().decode(decodePDFRawStream(stream).decode());
  }
  if (!template) throw new Error("The PDF's XFA part has no template");
  const labels = xfaLabels(template);
  const pages = doc.getPages();
  // Read the fields before pdf-lib's form, which drops the XFA part, is asked for.
  const fields: IrsField[] = [];
  for (const field of doc.getForm().getFields()) {
    if (!(field instanceof PDFTextField) && !(field instanceof PDFCheckBox)) continue;
    // topmostSubform[0].Page1[0].f1_47[0] → f1_47[0], on page 1.
    const path = field.getName().split(".").slice(2).join(".");
    const label = labels.get(path);
    if (label === undefined) throw new Error(`The XFA part has no field ${path}`);
    const widgets = field.acroField.getWidgets();
    if (widgets.length !== 1) throw new Error(`${path} has ${widgets.length} boxes`);
    const widget = widgets[0]!;
    const page = pages.findIndex((each) => each.ref === widget.P()) + 1;
    const rect = widget.getRectangle();
    const text = field instanceof PDFTextField;
    fields.push({
      name: path,
      kind: text ? "text" : "tick",
      page,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      right: label.right,
      comb: text && field.isCombed(),
      ...(text && field.isCombed() ? { maxLength: field.getMaxLength() } : {}),
      label: label.text,
    });
  }
  return fields;
}

/**
 * Each field of an FTB fill-in PDF, with its label from the field's tooltip (`/TU`). A field with more than one box (a
 * radio group's choices, a name repeated on each page) is one field per box, named `<field>#<n>` in the order of its
 * boxes.
 */
export async function readFtbFields(bytes: Uint8Array): Promise<IrsField[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const fields: IrsField[] = [];
  for (const field of doc.getForm().getFields()) {
    if (!(field instanceof PDFTextField) && !(field instanceof PDFCheckBox) && !(field instanceof PDFRadioGroup)) continue;
    const tooltip = field.acroField.dict.lookup(PDFName.of("TU"));
    const label = tooltip instanceof PDFString || tooltip instanceof PDFHexString ? tooltip.decodeText().replace(/\s+/g, " ").trim() : "";
    const widgets = field.acroField.getWidgets();
    const text = field instanceof PDFTextField;
    const quadding = (dict: PDFDict) => {
      const q = dict.lookup(PDFName.of("Q"));
      return q instanceof PDFNumber ? q.asNumber() : null;
    };
    const fieldQ = quadding(field.acroField.dict);
    widgets.forEach((widget, index) => {
      const rect = widget.getRectangle();
      fields.push({
        name: widgets.length === 1 ? field.getName() : `${field.getName()}#${index + 1}`,
        kind: text ? "text" : "tick",
        page: pages.findIndex((each) => each.ref === widget.P()) + 1,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: (quadding(widget.dict) ?? fieldQ) === 2,
        comb: text && field.isCombed(),
        ...(text && field.isCombed() ? { maxLength: field.getMaxLength() } : {}),
        label,
      });
    });
  }
  return fields;
}

/**
 * The line an FTB label names, with its column when it has one: the last "Line …" of the label ("Line 6. Social
 * security benefits. Line 6b. Column A." is 6bA; "Line 1 h." is 1h; "Line 13 ." is 13). Lower-case "line" is a
 * reference to another line, never the field's own.
 */
export function ftbLineOf(label: string): string | null {
  const lines = [...label.matchAll(/\bLine (\d{1,3})(?: ?([a-z]\d?)\b)?/g)];
  const last = lines.at(-1);
  if (!last) return null;
  const column = /\bColumn ([A-D])\b/.exec(label)?.[1] ?? "";
  return `${last[1]}${last[2] ?? ""}${column}`;
}

/**
 * Each field of a New York fill-in PDF, its tooltip or else its name as its label (a field with more than one box is one per box, named
 * `<field>#<n>`, as readFtbFields names them). A box whose rectangle is drawn upside down (a negative height) is turned
 * the right way up.
 */
export async function readNyFields(bytes: Uint8Array): Promise<IrsField[]> {
  return (await readFtbFields(bytes)).map((field) => ({
    ...field,
    label: field.label || field.name.replace(/#\d+$/, ""),
    ...(field.height < 0 ? { y: field.y + field.height, height: -field.height } : {}),
  }));
}

/**
 * The line a New York field's name names: "Line33" and "line16a" (IT-201, IT-196, IT-270), "6 dollars15" and "28a
 * dollars" (IT-215), "5 dollars16" (IT-216), "line 3 dollars27" (IT-272), and IT-215's "Worksheet B 2 dollars15" as B2.
 * Any other name (a tick, a name, an SSN) isn't a line.
 */
export function nyLineOf(label: string): string | null {
  const name = label.trim();
  const worksheet = /^Worksheet ([A-Z]) (\d+) dollars\d*$/.exec(name);
  if (worksheet) return `${worksheet[1]}${worksheet[2]}`;
  const match = /^line ?(\d{1,2}[a-e]?)$/i.exec(name) ?? /^(?:line )?(\d{1,2}[a-z]?) dollars\d*$/i.exec(name);
  return match ? match[1]! : null;
}

/**
 * The line a Wisconsin field's tooltip names: Form 1's "Line 4; …" and "Line 10a amount - …"; the schedules on its
 * pages 4 and 5, "Schedule 2, line 1, column A; …" as S2-1A, and Schedule 3's donations ("Line 1a; Donations …", "Part
 * 1, Line 2; Total Donations …") as S3-1a and S3-2; Schedules AD's and SB's "Additions to Income - Line 4 - …"; and
 * Schedule I's and Schedule WD's "Part I, line 1j - …" and "Part III, line 18. …". On Schedule WD a line's column (h),
 * the gain or loss, is the line itself, and its columns (d), (e) and (g) follow it ("1ad"); on Schedule I, a line's
 * "List amount" box ("Part I, line 1h1") is that line's. Schedule I's Parts II and III, whose tooltips name their
 * columns "Col", number their lines from 1 again: they name no line (Taxi never fills them).
 */
export function wiLineOf(label: string): string | null {
  const schedule = /^Schedule ([12]), line (\d)(?:, column ([AB]))?[;,]/.exec(label);
  if (schedule) return `S${schedule[1]}-${schedule[2]}${schedule[3] ?? ""}`;
  const donation = /^(?:Part 1, )?Line (1[a-h]|2); (?:Total )?Donations/.exec(label);
  if (donation) return `S3-${donation[1]}`;
  if (/\bCol\b/.test(label)) return null;
  const part = /^Part (?:[IV]+|1), line (\d{1,2}[a-j]?)1?(?:, column \(([a-h])\))?(?=[ ,.;-])/.exec(label);
  if (part) return part[2] === undefined || part[2] === "h" ? part[1]! : `${part[1]}${part[2]}`;
  return /^(?:Line |(?:Additi?ons to|Subtractions from) Income - Line )(\d{1,2}[a-z]?)(?=[ ;])/.exec(label)?.[1] ?? null;
}

/**
 * Each field of an Arizona fill-in PDF (azdor.gov), its name as its label: ADOR names each field by its line ("12",
 * "29a"; page 3's "3_1c"), and some tooltips list several lines (Arizona Schedule A's "1 Medical and dental expenses …
 * 2 Medical expenses …"). A field with more than one box is one per box, named `<field>#<n>`, as readFtbFields names them.
 */
export async function readAzFields(bytes: Uint8Array): Promise<IrsField[]> {
  return (await readFtbFields(bytes)).map((field) => ({ ...field, label: field.name.replace(/#\d+$/, "") }));
}

/**
 * The line an Arizona field's name names: Form 140's "12", "29a" and "54c", Arizona Schedule A's "1" to "15", and Form
 * 140 page 3's "3_1c" as 1C. Form 140's pages 5 and 6 name their fields "5A" … "5T" and "6A" … "6W" in order, not by the
 * letters the form prints beside them, so they aren't lines: the layout script names the ones it places.
 */
export function azLineOf(label: string): string | null {
  const name = label.trim();
  const page3 = /^3_(\d)c$/.exec(name);
  if (page3) return `${page3[1]}C`;
  return /^\d{1,2}[a-c]?$/.test(name) ? name : null;
}

/**
 * Each field of an Oklahoma fill-in PDF (oklahoma.gov), its name as its label, as readAzFields reads Arizona's (Form
 * 538-S's fields have no tooltips), with a box drawn upside down turned the right way up, as readNyFields does (Form
 * 511's dependents).
 */
export async function readOkFields(bytes: Uint8Array): Promise<IrsField[]> {
  return (await readNyFields(bytes)).map((field) => ({ ...field, label: field.name.replace(/#\d+$/, "") }));
}

/**
 * The line an Oklahoma field's name names: Form 511's "511 Part 1 3" and "511 Part 2 14a" (line 1's is "511 Part 1  Line
 * 1 Federal Adjusted Gross Income"); its schedules' "511A 1" … "511G 4" as A1 … G4; Form 538-S's "538-S Part 3 1" …
 * "538-S Part 3 14-1" and "538-S Part 4 15-3" as 1 to 15; and Form 511-EIC's "Part I Tax Year 2024 Line 1" … "Part II Tax
 * Year 2024 Line 20" as 1 to 20. Form 511-EIC's fields keep the names of an earlier edition, whose columns were tax years
 * 2023 and 2024: its columns are now tax years 2025 and 2026, so "Tax Year 2024" is the 2026 column's line and "Tax Year
 * 2023" the 2025 column's, p1 to p20. A box beside a line (Form 511's number of exemptions on line 11, "511 Part 2 11 A",
 * and line 14's code, "511 Part 2 14-1"; Form 538-S's number of exemptions on line 15, "538-S Part 4 15-1"), a
 * description, Form 538-S's dependents and the parts of a percentage ("511F 6a") aren't lines.
 */
export function okLineOf(label: string): string | null {
  const name = label.trim();
  const form511 = /^511 Part [1-5] +(?:Line )?(\d{1,2}[ab]?)(?:$| Federal)/.exec(name);
  if (form511) return form511[1]!;
  const schedule = /^511([A-G]) (\d{1,2})$/.exec(name);
  if (schedule) return `${schedule[1]}${schedule[2]}`;
  const form538 = /^538-S Part (?:3 (\d{1,2})(?:-1)?|4 (15)-3)$/.exec(name);
  if (form538) return form538[1] ?? form538[2]!;
  const eic = /^Part II? Tax Year (2023|2024) Line (\d{1,2})$/.exec(name);
  if (eic) return eic[1] === "2024" ? eic[2]! : `p${eic[2]}`;
  return null;
}

/**
 * The line a Virginia field's tooltip starts with: "1. Federal Adjusted Gross Income" is 1, "13 Total Deductions" 13,
 * "19a Your Virginia Witholding" 19a. A step of a line ("12b. 1) Enter …", Schedule A's part-year steps) isn't the
 * line's own box, and any other tooltip (a name, "enter 1 if …", the "00" of a box's cents) names no line.
 */
export function vaLineOf(label: string): string | null {
  if (/^\d{1,2}[a-z]?\.?\s+\d\)/.test(label)) return null;
  return /^(\d{1,2}[a-z]?)\.?\s/.exec(label)?.[1] ?? null;
}

/**
 * Each field of a Minnesota Department of Revenue fill-in PDF (revenue.state.mn.us), its name as its label: their
 * tooltips say only "Form field" (a field with more than one box is one per box, named `<field>#<n>`, as readFtbFields
 * names them).
 */
export async function readMnFields(bytes: Uint8Array): Promise<IrsField[]> {
  return (await readFtbFields(bytes)).map((field) => ({ ...field, label: field.name.replace(/#\d+$/, "") }));
}

/**
 * The line a Minnesota field's name names: "m1line14a" (Form M1), "M1Mline21a" (Schedule M1M), "m1cdline7a" (Schedule
 * M1CD), "M1REFline14", or a bare "12" (Schedules M1W, M1CWFC, M1RENT and M1QPEN). A schedule's columns ("M1MAline1a"
 * and "M1SLCline1b", columns A and B; Schedule M1LTI's "1a") are named in IRS_PLACES, as is any field named otherwise
 * (Form M1's lines A to F). Any other name (a name, an SSN, a tick, a table's cell such as "a1") isn't a line.
 */
export function mnLineOf(label: string): string | null {
  return /^(?:m1[a-z0-9]*line)?(\d{1,2}[a-z]?)$/i.exec(label.trim())?.[1]?.toLowerCase() ?? null;
}

/**
 * Each field's label in an XFA template, by its path below the page (`Table_Dependents[0].Row1[0].f1_31[0]`), and
 * whether its text is set right. A name's index counts the earlier nodes of the same name under the same parent, as
 * the PDF's field names do.
 */
export function xfaLabels(template: string): Map<string, { text: string; right: boolean }> {
  const labels = new Map<string, { text: string; right: boolean }>();
  // The open nodes: a named subform or exclusion group is part of a field's path, a page's subform (the second level)
  // starts it, and each counts its children's names.
  const stack: { name: string | null; seen: Map<string, number> }[] = [];
  const tag = /<(\/?)(subform|exclGroup|field|area)\b([^>]*?)(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(template))) {
    const [, closing, element, attributes, selfClosing] = match;
    if (closing) {
      if (element !== "field") stack.pop();
      continue;
    }
    const name = /\bname="([^"]*)"/.exec(attributes!)?.[1] ?? null;
    const parent = stack.at(-1);
    let named: string | null = null;
    if (name !== null && parent) {
      const index = parent.seen.get(name) ?? 0;
      parent.seen.set(name, index + 1);
      named = `${name}[${index}]`;
    }
    if (element === "field") {
      const end = template.indexOf("</field", tag.lastIndex);
      const body = selfClosing || end < 0 ? "" : template.slice(tag.lastIndex, end);
      if (!selfClosing && end >= 0) tag.lastIndex = end;
      // Below the page: the path skips the form's root subform and the page's.
      const path = [...stack.slice(2).map((each) => each.name), named].filter((each): each is string => each !== null).join(".");
      const speak = /<speak\b[^>]*>([\s\S]*?)<\/speak/.exec(body)?.[1] ?? /<toolTip\b[^>]*>([\s\S]*?)<\/toolTip/.exec(body)?.[1] ?? "";
      const right = /<para\b[^>]*hAlign="right"/.test(body);
      if (named) labels.set(path, { text: decodeEntities(speak.replace(/\s+/g, " ").trim()), right });
      continue;
    }
    if (element === "area") {
      // An area groups fields without adding to their names.
      if (!selfClosing) stack.push({ name: null, seen: parent?.seen ?? new Map() });
      continue;
    }
    if (!selfClosing) stack.push({ name: named, seen: new Map() });
  }
  return labels;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number(decimal)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * The line number a label starts its line with: "1a" in "Income. Attach Form(s) W-2 here. … 1a. Total amount…", "11b"
 * in "Page 2. Tax and Credits. 11b. Amount from line 11a". A page number isn't one. A line whose first part is
 * lettered in its label is that part: "25a" in "25. Federal income tax withheld from: a. Form(s) W-2".
 */
export function lineOf(label: string): string | null {
  const match = /(?:^|\.\s|(?<!Row):\s)(\d{1,2}[a-z]?)\.\s(.*)$/.exec(label.replace(/^Page \d+\.\s*/, ""));
  if (!match) return null;
  const [, line, rest] = match as unknown as [string, string, string];
  return /^\d+$/.test(line) && /^[^.]*:\sa\.\s/.test(rest) ? `${line}a` : line;
}

// Where a value is written in a field's box, in points: an amount ends 0.5 before the box's right end (the drawing adds
// its own 2.5), text starts 2 in, and both sit on a baseline at the middle of the box less half a 9-point capital.
const BASELINE = (field: IrsField) => Math.round((field.y + (field.height - 6.5) / 2) * 10) / 10;
const round = (value: number) => Math.round(value * 10) / 10;
/** The baseline of a text on a box's first line (`firstLine`): as far below its top as BASELINE puts it in a box of 12. */
const FIRST_LINE = (field: IrsField) => round(field.y + field.height - (12 + 6.5) / 2);
/** The least height of a box with more than one line (`firstLine`): two lines of FIRST_LINE's 9.25 points. */
const FIRST_LINE_BOX = 12 + 6.5;

/**
 * An IRS form's layout: each amount row by its line number (`rows`, all `plain`: the IRS's boxes have no cents line,
 * but for a place whose cents have a box of their own, `cents`), and each named place (`places`) by its field. Two amount fields with the same line number are refused unless one is named; a named field whose label doesn't
 * hold the piece given is refused. A place found by its label (IrsPlaceByLabel) is the field that label, page and
 * record find.
 *
 * Only an unnamed text field set to the right is an amount row. The other unnamed text fields (a comb, a description)
 * are left out, but a later page's amount must not take the line number one of them has on an earlier page: FTB 3506's
 * Side 1 lines 7 and 9, combs left out, gave their numbers to the worksheet's lines 7 and 9 on Side 2, and the decimals
 * were printed there (incident SUG-5507). Such a row is refused, unless a place names the line or `exempt` names the
 * field left out, with why (IRS_EXEMPT in form-layout.ts); an exemption nothing needs is refused too.
 *
 * A form whose entry asks for it (forms.yaml: `ticks: oval`, `negative: marked`) is read for more: each tick box's
 * width and height (`sizes`), the oval filled or the LOSS box beside a line, and a comb its label numbers as that
 * line's amount (`amountCombs`), one digit per cell, with its cells (Virginia's nine before a printed ".00").
 */
export function measureIrsForm(
  fields: IrsField[],
  given: Record<string, IrsPlace | IrsPlaceByLabel> = {},
  options: {
    lineOf?: (label: string) => string | null;
    pagePrefix?: boolean;
    skipAmbiguous?: boolean;
    exempt?: Record<string, string>;
    sizes?: boolean;
    amountCombs?: boolean;
    /** The form's printed text, for its rows of one-character boxes (digitRows). */
    digitRows?: TextItem[];
    /** The form's printed text, for the rows placed by a line code it prints (IrsPlace's `printed`). */
    printed?: TextItem[];
  } = {},
): Measured {
  const lineFor = options.lineOf ?? lineOf;
  const byName = new Map(fields.map((field) => [field.name, field]));
  const fail = (message: string): never => {
    throw new Error(message);
  };
  const places = placedByName(fields, given);
  const named = new Set<string>();
  const counts = new Set<string>();
  // The rows written as dollars and cents in boxes of their own (`cents`).
  const split = new Set<string>();
  const rows: Record<string, Point> = {};
  const text: Record<string, [number, number, number, number]> = {};
  const combs: NonNullable<Measured["combs"]> = {};
  const ticks: NonNullable<Measured["ticks"]> = {};
  const fieldOf = (key: string, name: string) => byName.get(name) ?? fail(`${key}: the form has no field ${name}`);
  for (const [key, place] of Object.entries(places)) {
    const field = fieldOf(key, place.field);
    if (!field.label.toLowerCase().includes(place.label.toLowerCase())) fail(`${key}: ${place.field} is "${field.label}", not "${place.label}"`);
    if (place.firstLine && (field.kind !== "text" || field.comb || field.right || place.count || place.amount || place.cells || place.comb || place.text || place.digits || place.printed !== undefined || place.cents !== undefined || place.printedCents)) {
      fail(`${key}: firstLine is for a text box alone, not an amount, a tick box or a comb`);
    }
    if (place.firstLine && field.height < FIRST_LINE_BOX) fail(`${key}: firstLine is for a box of more than one line, at least ${FIRST_LINE_BOX} points tall: ${place.field} is ${round(field.height)}`);
    if (place.printedCents) {
      if (field.kind !== "text" || field.comb || place.count || place.amount || place.cells || place.comb || place.text || place.digits || place.printed !== undefined || place.cents !== undefined) {
        fail(`${key}: printedCents is for an amount's text box alone, not a tick box or a comb, nor with count, amount, cells, comb, text, digits, printed or cents`);
      }
      if (!options.printed) fail(`${key}: ${place.field}'s cents are printed after it, but the form isn't read for its text`);
      const printed = options.printed!;
      const end = field.x + field.width;
      const baseline = BASELINE(field);
      // ".00", or "." with "00" just after it on its line (a "." alone is a decimal's point), starting just after the box.
      const isCents = (item: TextItem) =>
        item.text === ".00" || (item.text === "." && printed.some((next) => next.page === item.page && next.text === "00" && Math.abs(next.y - item.y) < 1 && next.x > item.x && next.x - item.x < 6));
      const found = printed.filter(
        (item) => item.page === field.page && Math.abs(item.y - baseline) <= PRINTED_CENTS_BAND && item.x >= end - PRINTED_CENTS_INSIDE && item.x <= end + PRINTED_CENTS_REACH && isCents(item),
      );
      if (found.length !== 1) fail(`${key}: the form prints ${found.length} cents (".00", or "." and "00") just after ${place.field}, on its row: it must print one`);
      named.add(place.field);
      rows[key] = [field.page, round(found[0]!.x), round(found[0]!.y)];
      continue;
    }
    // A row with no field of its own, on its printed line code's baseline at the field's column; the field keeps its row.
    if (place.printed !== undefined) {
      if (!options.printed) fail(`${key}: ${place.field} names a printed line code, but the form isn't read for its text`);
      const found = options.printed!.filter((item) => item.page === field.page && item.text === place.printed && Math.abs(item.x - field.x) <= LINE_REACH);
      if (found.length !== 1) fail(`${key}: page ${field.page} prints "${place.printed}" ${found.length} times at ${place.field}'s column: name a field whose column has it once`);
      rows[key] = [field.page, round(field.x + field.width - 0.5), round(found[0]!.y)];
      continue;
    }
    if (place.cents !== undefined) {
      if (place.count || place.cells || place.comb || place.text || place.digits) fail(`${key}: cents is for a dollars box alone, not with count, cells, comb, text or digits`);
      const cents = fieldOf(key, place.cents);
      // Each box upright (a rectangle drawn from its top has a negative height), then the cents' box must be a text
      // field on the dollars' page and row, to its right.
      const box = (each: IrsField) => ({ ...each, y: Math.min(each.y, each.y + each.height), height: Math.abs(each.height), width: Math.abs(each.width) });
      const dollars = box(field);
      const right = box(cents);
      const middle = (each: IrsField) => each.y + each.height / 2;
      if (field.kind !== "text" || cents.kind !== "text") fail(`${key}: ${place.field} and its cents ${place.cents} must both be text fields`);
      if (cents.page !== field.page || Math.abs(middle(right) - middle(dollars)) > Math.min(right.height, dollars.height) / 2) {
        fail(`${key}: its cents ${place.cents} isn't on the row of ${place.field}`);
      }
      const end = dollars.x + dollars.width;
      if (right.x < end) fail(`${key}: its cents ${place.cents} isn't right of ${place.field}`);
      // The row's x is the middle of the gap between the boxes (NJ-BUS-2's line 4a has 3.1 points): the dollars end
      // inside theirs, and "00" fits inside the cents' box.
      const x = (end + right.x) / 2;
      if (x - CENTS_GAP <= dollars.x || x - CENTS_GAP > end) fail(`${key}: the dollars would end outside ${place.field}`);
      if (x + CENTS_GAP < right.x || x + CENTS_GAP + CENTS_WIDTH > right.x + right.width) fail(`${key}: the cents wouldn't fit in ${place.cents}`);
      named.add(place.field);
      named.add(place.cents);
      rows[key] = [field.page, round(x), BASELINE(dollars)];
      split.add(key);
      continue;
    }
    // A row of one-character boxes is read with the others (digitRows, below).
    if (place.digits) {
      if (!options.digitRows) fail(`${key}: ${place.field} is named as a row of one-character boxes, but the form isn't read for them (its entry has no negative: marked)`);
      continue;
    }
    named.add(place.field);
    // A comb is named as one (`comb`), so its cells are kept, or as the first of a row of boxes (`cells`), or as a text
    // box on purpose (`text`, for text that never has more characters than its cells): any other way, a value of more
    // characters than it has cells would be written past them.
    if (field.comb && !place.comb && !place.cells && !place.text) {
      fail(`${key}: ${place.field} is a comb of ${field.maxLength ?? "unknown"} one-character cells: name it with comb: true (or text: true, for text that always fits its cells)`);
    }
    if (place.text && (!field.comb || place.comb || place.cells || place.count)) fail(`${key}: text is only for a comb named as a text box`);
    if (place.amount && (field.kind !== "text" || field.comb || place.count)) fail(`${key}: amount is only for a text box that holds an amount`);
    if (place.text) {
      text[key] = [field.page, round(field.x + 2), BASELINE(field), round(field.width - 4)];
    } else if (place.cells) {
      // One character per box: the cells are the boxes' spacing, centred on each box.
      const boxes = [field, ...place.cells.map((name) => fieldOf(key, name))];
      for (const box of boxes) named.add(box.name);
      const cell = (boxes.at(-1)!.x - field.x) / (boxes.length - 1);
      combs[key] = [field.page, round(field.x + field.width / 2 - cell / 2), BASELINE(field), round(cell)];
    } else if (place.comb) {
      // Its cells, the comb's MaxLen, go in the layout: a count with more digits than that is never written in it.
      const cells = field.maxLength;
      if (!field.comb || cells === undefined || !Number.isInteger(cells) || cells < 1) fail(`${key}: ${place.field} isn't a row of one-character boxes`);
      combs[key] = [field.page, round(field.x), BASELINE(field), round(field.width / cells!), cells!];
    } else if (field.kind === "tick") {
      const centre: Point = [field.page, round(field.x + field.width / 2), round(field.y + field.height / 2)];
      ticks[key] = options.sizes ? [...centre, round(field.width), round(field.height)] : centre;
    } else if (field.right || place.count || place.amount) {
      rows[key] = [field.page, round(field.x + field.width - 0.5), BASELINE(field)];
      if (place.count) counts.add(key);
    } else {
      text[key] = [field.page, round(field.x + 2), place.firstLine ? FIRST_LINE(field) : BASELINE(field), round(field.width - 4)];
    }
  }
  const numbered = new Map<string, IrsField[]>();
  // The unnamed text fields that aren't amounts, with the line number their label names and why they aren't.
  const leftOut: { field: IrsField; line: string; why: string }[] = [];
  for (const field of fields) {
    if (named.has(field.name) || field.kind !== "text") continue;
    const line = lineFor(field.label);
    if (line === null) continue;
    if ((field.right && !field.comb) || (options.amountCombs && field.comb)) numbered.set(line, [...(numbered.get(line) ?? []), field]);
    else leftOut.push({ field, line, why: field.comb ? `it is a comb of ${field.maxLength ?? "unknown"} one-character cells` : "its text isn't set to the right, so it isn't an amount" });
  }
  for (const [line, found] of [...numbered]) {
    // A line a place names is that place, not a row too. An FTB form numbers each part from 1 (Schedule P's Part III,
    // Schedule CA's Part II, FTB 3506's worksheet for 2024 expenses): the same line on a later page is that page's,
    // `p<page>:<line>`, after the place named for it or after the first page that has it.
    const named = byName.get(places[line]?.field ?? "");
    if (named) {
      numbered.delete(line);
      if (!options.pagePrefix) continue;
      for (const field of found.filter((each) => each.page > named.page)) {
        const key = `p${field.page}:${line}`;
        numbered.set(key, [...(numbered.get(key) ?? []), field]);
      }
    } else if (options.pagePrefix && found.length > 1 && new Set(found.map((each) => each.page)).size === found.length) {
      const [first, ...later] = [...found].sort((a, b) => a.page - b.page);
      numbered.set(line, [first!]);
      for (const field of later) numbered.set(`p${field.page}:${line}`, [field]);
    }
  }
  // The rows found by a bare line number, by it.
  const bare = new Map<string, IrsField>();
  for (const [line, found] of numbered) {
    // A later page's line a place names (`p2:7`) is that place, as above.
    if (line in places) continue;
    if (found.length > 1) {
      // An FTB form's table repeats a line for each provider or child: such a line isn't a row unless a place names it.
      if (options.skipAmbiguous) continue;
      fail(`Line ${line} has ${found.length} amount fields (${found.map((each) => each.name).join(", ")}): name the one meant`);
    }
    const field = found[0]!;
    if (field.comb) {
      // An amount comb: one digit per cell, as many cells as its MaxLen.
      const cells = field.maxLength;
      if (cells === undefined || !Number.isInteger(cells) || cells < 1) fail(`${line}: ${field.name} is a comb with no number of cells, so its amount can't be placed in it`);
      combs[line] = [field.page, round(field.x), BASELINE(field), round(field.width / cells!), cells!];
    } else {
      rows[line] = [field.page, round(field.x + field.width - 0.5), BASELINE(field)];
    }
    if (!/^p\d+:/.test(line)) bare.set(line, field);
  }
  // A line's bare key (no `p<page>:`) on a later page than a field left out with that line number: the row may be that
  // field's line, not the later page's.
  const exempt = options.exempt ?? {};
  for (const [name, why] of Object.entries(exempt)) if (!why.trim()) fail(`IRS_EXEMPT names ${name} without saying why`);
  const exempted = new Set<string>();
  for (const [line, field] of [...bare].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))) {
    for (const each of leftOut) {
      if (each.line !== line || each.field.page >= field.page) continue;
      if (Object.hasOwn(exempt, each.field.name)) {
        exempted.add(each.field.name);
        continue;
      }
      fail(
        `Line ${line}: ${field.name} on page ${field.page} ("${field.label}") took the row "${line}", but ${each.field.name} on page ${each.field.page} ("${each.field.label}") ` +
          `has line ${line} too and was left out of the rows: ${each.why}. Name the place meant for line ${line} in IRS_PLACES (scripts/form-layout.ts)` +
          `${options.pagePrefix ? `, so that page ${field.page}'s field is p${field.page}:${line}` : ""}, or exempt ${each.field.name} in IRS_EXEMPT there, saying why its line ${line} isn't this one.`,
      );
    }
  }
  for (const name of Object.keys(exempt)) {
    if (!exempted.has(name)) fail(`IRS_EXEMPT names ${name}, which isn't a field left out of the rows whose line number a later page's row takes: remove it`);
  }
  const digitCells = options.digitRows ? digitRows(fields, options.digitRows, places, named) : {};
  for (const key of Object.keys(digitCells)) if (key in rows || key in combs || key in text) fail(`Line ${key} is a row of one-character boxes and another place too: name the one meant`);
  const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })));
  return {
    rows: sorted(rows),
    plain: Object.keys(sorted(rows)).filter((key) => !counts.has(key) && !split.has(key)),
    ...(Object.keys(text).length > 0 ? { text: sorted(text) } : {}),
    ...(Object.keys(combs).length > 0 ? { combs: sorted(combs) } : {}),
    ...(Object.keys(digitCells).length > 0 ? { digitCells: sorted(digitCells) } : {}),
    ...(Object.keys(ticks).length > 0 ? { ticks: sorted(ticks) } : {}),
  };
}

/** Each place found by its label (IrsPlaceByLabel) as a place of the field it finds, by that field's name. */
function placedByName(fields: IrsField[], places: Record<string, IrsPlace | IrsPlaceByLabel>): Record<string, IrsPlace> {
  return Object.fromEntries(
    Object.entries(places).map(([key, place]) => {
      if ("field" in place) {
        if ("page" in place || "nth" in place || "of" in place) throw new Error(`${key}: name a place by its field, or by its label, page and record, not both`);
        return [key, place];
      }
      const { page, nth, of, ...rest } = place;
      const found = fields.filter((field) => field.page === page && field.label === place.label).sort((a, b) => b.y + b.height - (a.y + a.height) || a.x - b.x);
      if (found.length !== of) throw new Error(`${key}: page ${page} has ${found.length} field${found.length === 1 ? "" : "s"} labelled "${place.label}", not ${of}`);
      if (!Number.isInteger(nth) || nth < 1 || nth > of) throw new Error(`${key}: nth is 1 to ${of}, not ${nth}`);
      return [key, { ...rest, field: found[nth - 1]!.name }];
    }),
  );
}

/** How far a box's text may be from a printed text's baseline, in points: the NJ-1040 prints its commas 1.6 to 2.6 below its boxes. */
const PRINTED_BELOW = 4;
/** The farthest a line's printed number ends left of its row's first box: 21 points on the NJ-1040. */
const LINE_REACH = 40;

/**
 * A fill-in form's amounts written one digit per box, each box a field of one character (New Jersey's NJ-1040), by the
 * line each is (`digitCells`): page, the baseline, each dollar box's centre and each cents box's centre.
 *
 * The boxes are grouped by their places, never their names, which don't say their line: a field no wider than half
 * again its height is a box of one character (unless a place of its own names it, `placed`), and the boxes side by side
 * on one page and line, none farther from the next than a box's width and no other field between them, are a row. A row is an amount when the form prints, between its boxes, exactly one decimal
 * point, with two boxes after it for the cents and nothing but commas between the boxes before it, the dollars'. Such a
 * row is the line whose number the form prints just left of it ("15.", "16a."), or the place that names its first box
 * (`digits`). Every other row is left alone: a social security number, a name, a code or a date has no decimal point
 * printed in it, and a row with one but no line number beside it isn't read unless a place names it.
 */
export function digitRows(
  fields: IrsField[],
  printed: TextItem[],
  places: Record<string, IrsPlace> = {},
  placed: ReadonlySet<string> = new Set(),
): Record<string, [number, number, number[], number[]]> {
  const fail = (message: string): never => {
    throw new Error(message);
  };
  const centre = (field: IrsField) => field.y + field.height / 2;
  const isBox = (field: IrsField) => field.kind === "text" && field.width <= 1.5 * field.height && !placed.has(field.name);
  const boxes = fields.filter(isBox).sort((a, b) => a.page - b.page || centre(b) - centre(a) || a.x - b.x);
  // Any other field between two boxes, on their line, ends a row: a tick box, a wider box, a place of its own.
  const between = (left: IrsField, right: IrsField) =>
    fields.some(
      (other) =>
        !isBox(other) &&
        other.page === left.page &&
        other.x < right.x &&
        other.x + other.width > left.x + left.width &&
        other.y < left.y + left.height &&
        other.y + other.height > left.y,
    );
  const grouped = new Set<string>();
  const runs: IrsField[][] = [];
  for (const box of boxes) {
    if (grouped.has(box.name)) continue;
    const line = boxes.filter((each) => !grouped.has(each.name) && each.page === box.page && Math.abs(centre(each) - centre(box)) <= 1.5).sort((a, b) => a.x - b.x);
    let run: IrsField[] = [];
    for (const each of line) {
      const last = run.at(-1);
      if (last && (each.x - (last.x + last.width) > Math.min(last.width, each.width) || between(last, each))) {
        runs.push(run);
        run = [];
      }
      run.push(each);
      grouped.add(each.name);
    }
    runs.push(run);
  }
  const namedBy = new Map(Object.entries(places).flatMap(([key, place]) => (place.digits ? [[place.field, key] as const] : [])));
  const found: Record<string, [number, number, number[], number[]]> = {};
  const read = new Set<string>();
  for (const run of runs) {
    const first = run[0]!;
    const last = run.at(-1)!;
    const near = (item: TextItem) => item.page === first.page && item.y >= Math.min(...run.map((box) => box.y)) - PRINTED_BELOW && item.y <= centre(first);
    // What the form prints between the boxes: each text's place, after the box it follows.
    const marks = printed
      .filter((item) => near(item) && item.x + item.width / 2 > first.x && item.x + item.width / 2 < last.x + last.width)
      .map((item) => {
        const middle = item.x + item.width / 2;
        return { text: item.text, after: run.findIndex((box, index) => index + 1 < run.length && middle >= box.x + box.width - 1 && middle <= run[index + 1]!.x + 1) };
      });
    const point = run.length - 3;
    const amount =
      run.length >= 3 &&
      marks.filter((item) => item.text === ".").length === 1 &&
      marks.every((item) => item.after >= 0 && ((item.text === "." && item.after === point) || (item.text === "," && item.after < point)));
    const name = namedBy.get(first.name);
    if (name !== undefined && !amount) fail(`${name}: ${first.name} doesn't start a row of one-character boxes with a decimal point printed before its last two`);
    if (!amount) continue;
    const label = printed
      .filter((item) => near(item) && item.x + item.width <= first.x + 1 && first.x - (item.x + item.width) < LINE_REACH)
      .sort((a, b) => b.x - a.x)[0];
    const key = name ?? /^(\d{1,3}[a-z]?)\.$/.exec(label?.text ?? "")?.[1];
    if (key === undefined) continue;
    if (key in found) fail(`Line ${key} has two rows of one-character boxes (from ${found[key]![2].length + found[key]![3].length} and ${run.length} boxes): name the one meant with digits`);
    read.add(first.name);
    const middles = run.map((box) => round(box.x + box.width / 2));
    found[key] = [first.page, BASELINE(first), middles.slice(0, -2), middles.slice(-2)];
  }
  for (const [field, key] of namedBy) if (!read.has(field)) fail(`${key}: ${field} doesn't start a row of one-character boxes with a decimal point printed before its last two`);
  return found;
}

import type { api } from "#shared";
import type { FormContent } from "./forms.ts";

// Copy A for IRIS (docs/architecture.md, Form 3921): the year's originals as a CSV in the layout of the IRS's Form 3921
// CSV template, which an app admin uploads in the IRIS Taxpayer Portal under the company's TCC. The column map lives
// here. The IRS publishes the template each filing season; an app admin downloads it, and the export compares its
// header row with this map's, refusing on a mismatch until the map is fixed, so a changed template never gets a file
// in the old layout. Whole tax ids leave the app only in this file, which is made on request and never stored.

/** One form as the export writes it: its record's content, account number and the employee's whole tax id. */
export interface IrisRow {
  taxYear: number;
  accountNumber: string;
  content: FormContent;
  tin: string;
  tinKind: api.TaxIdKind;
}

type Column = readonly [header: string, value: (row: IrisRow) => string];

const digits = (value: string | null) => (value ?? "").replace(/\D/g, "");
const address = (pick: (content: FormContent) => api.Address | null, part: keyof api.Address) =>
  (row: IrisRow) => String(pick(row.content)?.[part] ?? "");
const transferor = (content: FormContent) => content.transferor.address;
const employee = (content: FormContent) => content.recipient.address;
const box6 = (content: FormContent) => content.boxes.box6?.address ?? null;

/** The columns, in the template's order (TY2026, to check against the downloaded template each season). */
export const IRIS_3921_COLUMNS: readonly Column[] = [
  ["Tax Year", (row) => String(row.taxYear)],
  ["Account Number", (row) => row.accountNumber],
  ["Transferor TIN", (row) => digits(row.content.transferor.ein)],
  ["Transferor TIN Type", () => "EIN"],
  ["Transferor Name", (row) => row.content.transferor.name],
  ["Transferor Address Line 1", address(transferor, "line1")],
  ["Transferor Address Line 2", address(transferor, "line2")],
  ["Transferor City", address(transferor, "city")],
  ["Transferor State", address(transferor, "region")],
  ["Transferor ZIP Code", address(transferor, "postalCode")],
  ["Transferor Country", address(transferor, "country")],
  ["Employee TIN", (row) => row.tin],
  ["Employee TIN Type", (row) => row.tinKind],
  ["Employee Name", (row) => row.content.recipient.name],
  ["Employee Address Line 1", address(employee, "line1")],
  ["Employee Address Line 2", address(employee, "line2")],
  ["Employee City", address(employee, "city")],
  ["Employee State", address(employee, "region")],
  ["Employee ZIP Code", address(employee, "postalCode")],
  ["Employee Country", address(employee, "country")],
  ["Box 1 Date Option Granted", (row) => row.content.boxes.grantDate],
  ["Box 2 Date Option Exercised", (row) => row.content.boxes.exerciseDate],
  ["Box 3 Exercise Price Per Share", (row) => row.content.boxes.exercisePrice ?? ""],
  ["Box 4 Fair Market Value Per Share On Exercise Date", (row) => row.content.boxes.fmv ?? ""],
  ["Box 5 Number Of Shares Transferred", (row) => row.content.boxes.shares],
  ["Box 6 Corporation Name", (row) => row.content.boxes.box6?.name ?? ""],
  ["Box 6 Corporation EIN", (row) => digits(row.content.boxes.box6?.ein ?? null)],
  ["Box 6 Address Line 1", address(box6, "line1")],
  ["Box 6 Address Line 2", address(box6, "line2")],
  ["Box 6 City", address(box6, "city")],
  ["Box 6 State", address(box6, "region")],
  ["Box 6 ZIP Code", address(box6, "postalCode")],
  ["Box 6 Country", address(box6, "country")],
];

/** One CSV field: quoted when it holds a comma, a quote or a line break. */
function field(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** A CSV line's fields, unquoted, for comparing a template's header row with ours. */
function parseLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { current += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { fields.push(current); current = ""; }
    else current += char;
  }
  fields.push(current);
  return fields.map((value) => value.trim());
}

/**
 * How the template's header row differs from the export's, or null when they match: the first line of what the admin
 * pasted or chose, without a byte order mark, compared column by column, case and spacing aside.
 */
export function headerMismatch(templateHeader: string): string | null {
  const first = templateHeader.replace(/^﻿/, "").split(/\r?\n/)[0] ?? "";
  const theirs = parseLine(first);
  const ours = IRIS_3921_COLUMNS.map(([header]) => header);
  const same = (a: string, b: string) => a.replace(/\s+/g, " ").toLowerCase() === b.replace(/\s+/g, " ").toLowerCase();
  for (let index = 0; index < Math.max(theirs.length, ours.length); index += 1) {
    const mine = ours[index];
    const template = theirs[index];
    if (mine === undefined) return `The template has a column the export doesn't: "${template}" (column ${index + 1})`;
    if (template === undefined) return `The template has no column "${mine}" (column ${index + 1})`;
    if (!same(mine, template)) return `Column ${index + 1} is "${template}" in the template and "${mine}" in the export`;
  }
  return null;
}

/** The CSV: the header row, then one line per form, CRLF-separated as the template is. */
export function irisCsv(rows: readonly IrisRow[]): string {
  const lines = [IRIS_3921_COLUMNS.map(([header]) => field(header)).join(",")];
  for (const row of rows) lines.push(IRIS_3921_COLUMNS.map(([, value]) => field(value(row))).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

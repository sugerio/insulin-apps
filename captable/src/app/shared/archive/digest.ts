import type { ArchiveRow, ArchiveTableSummary, ArchiveValue } from "../api/archive.ts";
import { canonicalJson } from "../engine/canonical.ts";
import { sha256Hex } from "../engine/sha256.ts";
import { FORCED_COLUMNS, type ArchiveTable } from "./tables.ts";

// A table's line in the archive and its digest. A line is the row's canonical JSON, without the integer key the
// database assigns and the platform organization (both differ in any other database). The digest chains the lines in
// sort-key order, so the server can check a table in slices: digest = SHA-256(digest ‖ "\n" ‖ line), from a start
// that names the table.

const DROPPED = new Set<string>(FORCED_COLUMNS);

/** The row as the archive keeps it. */
export function archiveLine(table: ArchiveTable, row: ArchiveRow): string {
  const kept: Record<string, ArchiveValue> = {};
  for (const [column, value] of Object.entries(row)) {
    if (column === table.generatedKey || DROPPED.has(column)) continue;
    kept[column] = value;
  }
  return canonicalJson(kept);
}

export function digestStart(table: string): string {
  return sha256Hex(`cap-table:archive:v1:${table}`);
}

export function digestNext(digest: string, line: string): string {
  return sha256Hex(`${digest}\n${line}`);
}

/** Code point order, which is UTF-8 byte order: SQLite's BINARY collation, so the browser and D1 sort alike. */
export function compareText(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const difference = a[index]!.codePointAt(0)! - b[index]!.codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** SQLite's order for a column of one type: numbers before text, NULL first. */
export function compareValues(left: ArchiveValue | undefined, right: ArchiveValue | undefined): number {
  if (left === right) return 0;
  if (left === null || left === undefined) return -1;
  if (right === null || right === undefined) return 1;
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "number") return -1;
  if (typeof right === "number") return 1;
  return compareText(left, right);
}

export function compareRows(sortKey: readonly string[], left: ArchiveRow, right: ArchiveRow): number {
  for (const column of sortKey) {
    const difference = compareValues(left[column], right[column]);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function sortRows(table: ArchiveTable, rows: readonly ArchiveRow[]): ArchiveRow[] {
  return [...rows].sort((left, right) => compareRows(table.sortKey, left, right));
}

/** The count and digest of a table's rows, in any order. */
export function tableSummary(table: ArchiveTable, rows: readonly ArchiveRow[]): ArchiveTableSummary {
  let digest = digestStart(table.name);
  for (const row of sortRows(table, rows)) digest = digestNext(digest, archiveLine(table, row));
  return { rows: rows.length, sha256: digest };
}

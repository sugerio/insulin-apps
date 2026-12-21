import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import {
  ARCHIVE_FORMAT,
  ARCHIVE_LIMITS,
  FINISH_PHASES,
  archiveCompanySchema,
  archiveManifestSchema,
  archiveRowSchema,
  archiveStepSchema,
  type ArchiveDocument,
  type ArchiveExpected,
  type ArchiveImport,
  type ArchiveManifest,
  type ArchiveRow,
  type ArchiveStep,
  type ArchiveTableSummary,
  type CreateArchiveImportRequest,
  type ExportRowsResponse,
  type ExportSnapshot,
} from "../api/archive.ts";
import { canonicalJson } from "../engine/canonical.ts";
import { sha256Hex } from "../engine/sha256.ts";
import { archiveLine, sortRows, tableSummary } from "./digest.ts";
import { buildPlan } from "./plan.ts";
import { remapArchive } from "./remap.ts";
import { ARCHIVE_SCHEMA, ARCHIVE_TABLES, IMPORTED_TABLES } from "./tables.ts";

// The browser's side of the company archive (docs/architecture.md, The company archive): reading a company through the
// export routes into a zip, and reading a zip back into an import's steps. The page passes in how it calls the routes,
// so tests drive the same code against the Worker.

/** A problem with an archive or an import the person can act on, in words for them. */
export class ArchiveError extends Error {
  override name = "ArchiveError";
}

export type ArchiveProgress = (done: number, total: number, what: string) => void;

const bytesHex = async (bytes: Uint8Array): Promise<string> => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

// Export ---------------------------------------------------------------------------------------------------------------

/** How the export reads the company: the export routes, under its lease. */
export interface ExportReader {
  rows(table: string, after: (string | number)[] | null): Promise<ExportRowsResponse>;
  document(id: string): Promise<Uint8Array>;
}

export interface CompanyRead {
  tables: Record<string, ArchiveRow[]>;
  /** Each document's bytes, by SHA-256. */
  blobs: Map<string, Uint8Array>;
  documents: ArchiveDocument[];
}

/** Reads every table in pages, then every document, checking each one's SHA-256 and length. */
export async function readCompany(reader: ExportReader, progress?: ArchiveProgress): Promise<CompanyRead> {
  const tables: Record<string, ArchiveRow[]> = {};
  for (const [index, table] of ARCHIVE_TABLES.entries()) {
    progress?.(index, ARCHIVE_TABLES.length, table.name);
    const rows: ArchiveRow[] = [];
    let after: (string | number)[] | null = null;
    do {
      const page: ExportRowsResponse = await reader.rows(table.name, after);
      rows.push(...page.rows);
      after = page.next;
    } while (after);
    tables[table.name] = rows;
  }
  const documents: ArchiveDocument[] = [];
  const blobs = new Map<string, Uint8Array>();
  const rows = sortRows(ARCHIVE_TABLES.find((table) => table.name === "documents")!, tables.documents ?? []);
  for (const [index, row] of rows.entries()) {
    progress?.(index, rows.length, "documents");
    const document = { id: String(row.id), sha256: String(row.sha256), bytes: Number(row.byte_size) };
    if (!blobs.has(document.sha256)) {
      const bytes = await reader.document(document.id);
      if (bytes.byteLength !== document.bytes || (await bytesHex(bytes)) !== document.sha256) {
        throw new ArchiveError(`A document's bytes don't match its record (${document.id}): export again`);
      }
      blobs.set(document.sha256, bytes);
    }
    documents.push(document);
  }
  return { tables, blobs, documents };
}

export interface BuiltArchive {
  manifest: ArchiveManifest;
  /** The SHA-256 of `manifest.json`, which `company.exported` records. */
  manifestSha256: string;
  files: Record<string, Uint8Array>;
}

/** The archive's files: the manifest, each table's JSONL, the documents and the plan. */
export function buildArchive(input: {
  source: ArchiveManifest["source"];
  orgId: string;
  exportedAt: number;
  snapshot: ExportSnapshot;
  read: CompanyRead;
}): BuiltArchive {
  const files: Record<string, Uint8Array> = {};
  const summaries: Record<string, ArchiveTableSummary> = {};
  for (const table of ARCHIVE_TABLES) {
    const rows = sortRows(table, input.read.tables[table.name] ?? []);
    files[`tables/${table.name}.jsonl`] = strToU8(rows.map((row) => `${archiveLine(table, row)}\n`).join(""));
    summaries[table.name] = tableSummary(table, rows);
  }
  for (const [sha256, bytes] of input.read.blobs) files[`documents/${sha256}`] = bytes;
  const plan = planText(buildPlan(withoutGenerated(input.read.tables)));
  files["plan.jsonl"] = strToU8(plan.text);
  const manifest = archiveManifestSchema.parse({
    format: ARCHIVE_FORMAT,
    source: input.source,
    orgId: input.orgId,
    exportedAt: input.exportedAt,
    schema: ARCHIVE_SCHEMA,
    ledger: input.snapshot.ledger,
    auditOrgSeq: input.snapshot.auditOrgSeq,
    tables: summaries,
    documents: input.read.documents,
    plan: { steps: plan.steps, sha256: plan.sha256 },
  });
  const manifestText = canonicalJson(manifest);
  files["manifest.json"] = strToU8(manifestText);
  return { manifest, manifestSha256: sha256Hex(manifestText), files };
}

/** The zip itself. Documents are stored as they are: they are compressed already, or small. */
export function zipArchive(files: Record<string, Uint8Array>): Uint8Array {
  const zippable: Zippable = {};
  for (const [path, bytes] of Object.entries(files)) zippable[path] = [bytes, { level: path.startsWith("documents/") ? 0 : 6 }];
  return zipSync(zippable);
}

function planText(steps: readonly ArchiveStep[]): { text: string; steps: number; sha256: string } {
  const text = steps.map((step) => `${canonicalJson(step)}\n`).join("");
  return { text, steps: steps.length, sha256: sha256Hex(text) };
}

/** A table's rows as the archive keeps them: an integer key the database assigns never goes back in. */
function withoutGenerated(tables: Readonly<Record<string, readonly ArchiveRow[]>>): Record<string, ArchiveRow[]> {
  const out: Record<string, ArchiveRow[]> = {};
  for (const table of ARCHIVE_TABLES) {
    out[table.name] = (tables[table.name] ?? []).map((row) => JSON.parse(archiveLine(table, row)) as ArchiveRow);
  }
  return out;
}

// Import ---------------------------------------------------------------------------------------------------------------

export interface ArchiveContents {
  manifest: ArchiveManifest;
  manifestSha256: string;
  tables: Record<string, ArchiveRow[]>;
  /** Each document's bytes, by SHA-256. */
  blobs: Map<string, Uint8Array>;
  /** The plan the archive carries: the converter's, which a restore of its archives follows. */
  plan: ArchiveStep[];
}

/** Opens a zip and checks everything in it against its manifest. */
export async function readArchive(zip: Uint8Array): Promise<ArchiveContents> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip);
  } catch {
    throw new ArchiveError("This file isn't a Cap Table archive: it isn't a zip file");
  }
  const text = (path: string) => {
    const bytes = files[path];
    if (!bytes) throw new ArchiveError(`This archive is missing ${path}`);
    return strFromU8(bytes);
  };
  const manifestText = text("manifest.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText);
  } catch {
    throw new ArchiveError("This archive's manifest.json isn't JSON");
  }
  if ((parsed as { format?: unknown } | null)?.format !== ARCHIVE_FORMAT) {
    throw new ArchiveError(`This archive's format isn't one this Cap Table reads (format ${ARCHIVE_FORMAT})`);
  }
  const result = archiveManifestSchema.safeParse(parsed);
  if (!result.success) throw new ArchiveError("This archive's manifest.json isn't one Cap Table wrote");
  const manifest = result.data;
  if (manifest.schema > ARCHIVE_SCHEMA) throw new ArchiveError("This archive comes from a newer Cap Table: restore it once this one is updated");

  const tables: Record<string, ArchiveRow[]> = {};
  for (const table of ARCHIVE_TABLES) {
    const lines = text(`tables/${table.name}.jsonl`).split("\n").filter((line) => line.length > 0);
    const rows = lines.map((line) => {
      const row = archiveRowSchema.safeParse(JSON.parse(line));
      if (!row.success) throw new ArchiveError(`A ${table.name} row in this archive isn't one Cap Table wrote`);
      return row.data;
    });
    const summary = tableSummary(table, rows);
    const want = manifest.tables[table.name];
    if (!want || want.rows !== summary.rows || want.sha256 !== summary.sha256) {
      throw new ArchiveError(`This archive's ${table.name} differ from its manifest: the file is damaged`);
    }
    tables[table.name] = rows;
  }
  const blobs = new Map<string, Uint8Array>();
  for (const document of manifest.documents) {
    if (blobs.has(document.sha256)) continue;
    const bytes = files[`documents/${document.sha256}`];
    if (!bytes || bytes.byteLength !== document.bytes || (await bytesHex(bytes)) !== document.sha256) {
      throw new ArchiveError(`A document in this archive is missing or damaged (${document.id})`);
    }
    blobs.set(document.sha256, bytes);
  }
  const planLines = text("plan.jsonl");
  if (sha256Hex(planLines) !== manifest.plan.sha256) throw new ArchiveError("This archive's plan differs from its manifest: the file is damaged");
  const plan = planLines.split("\n").filter((line) => line.length > 0).map((line) => archiveStepSchema.parse(JSON.parse(line)));
  if (plan.length !== manifest.plan.steps) throw new ArchiveError("This archive's plan differs from its manifest: the file is damaged");
  return { manifest, manifestSha256: sha256Hex(manifestText), tables, blobs, plan };
}

export interface PreparedImport {
  request: CreateArchiveImportRequest;
  steps: ArchiveStep[];
  /** The documents to send, by their id in the import. */
  documents: Map<string, { sha256: string; bytes: Uint8Array }>;
  /** The ids that must be free in the database, in pages. */
  preflight: { table: string; ids: string[] }[];
}

/** What a remapped import's new ids start with: the attempt's time, which the company's new id carries. */
export function remapAttemptOf(orgId: string): number {
  return Number.parseInt(orgId.slice(0, 8) + orgId.slice(9, 13), 16);
}

/**
 * The import's create request, steps and documents. `keep` writes the archive's ids; `remap` gives the company new
 * ones, made from `attemptAt` (a resumed import passes its company's, so the steps come out the same). A Cap Table
 * export is planned again here; the converter's archives carry the plan they are restored with, and can't be remapped
 * here (the converter remaps them).
 */
export function prepareImport(contents: ArchiveContents, idMode: "keep" | "remap", attemptAt: number): PreparedImport {
  const { manifest } = contents;
  if (manifest.source === "converter" && idMode === "remap") {
    throw new ArchiveError("An archive from the earlier Cap Table is remapped by its converter: ask for a remapped archive");
  }
  const orgRow = contents.tables.orgs?.[0];
  if (!orgRow || contents.tables.orgs!.length !== 1 || orgRow.id !== manifest.orgId) throw new ArchiveError("This archive doesn't hold its company's record");
  const remapped = idMode === "remap" ? remapArchive(contents.tables, manifest.orgId, attemptAt) : null;
  const tables = remapped?.tables ?? contents.tables;
  const steps = manifest.source === "converter" ? contents.plan : buildPlan(withoutGenerated(tables));

  const company = archiveCompanySchema.safeParse(Object.fromEntries(Object.keys(archiveCompanySchema.shape).map((column) => [column, tables.orgs![0]![column] ?? null])));
  if (!company.success) throw new ArchiveError("This archive's company record isn't one Cap Table wrote");
  const expectedTables: Record<string, ArchiveTableSummary> = {};
  for (const table of IMPORTED_TABLES) expectedTables[table.name] = tableSummary(table, tables[table.name] ?? []);
  const head = tables.ledger_heads?.[0];
  const documents = new Map<string, { sha256: string; bytes: Uint8Array }>();
  const expectedDocuments: ArchiveDocument[] = [];
  for (const row of sortRows(ARCHIVE_TABLES.find((table) => table.name === "documents")!, tables.documents ?? [])) {
    const sha256 = String(row.sha256);
    const bytes = contents.blobs.get(sha256);
    if (!bytes) throw new ArchiveError(`A document in this archive is missing (${String(row.id)})`);
    documents.set(String(row.id), { sha256, bytes });
    expectedDocuments.push({ id: String(row.id), sha256, bytes: Number(row.byte_size) });
  }
  const expected: ArchiveExpected = {
    tables: expectedTables,
    documents: expectedDocuments,
    ledger: { seq: Number(head?.seq ?? 0), headHash: (head?.head_hash as string | null | undefined) ?? null },
  };
  const preflight: { table: string; ids: string[] }[] = [];
  for (const table of ARCHIVE_TABLES) {
    if (table.name === "users" || table.sortKey.length !== 1 || table.sortKey[0] !== "id") continue;
    const ids = (tables[table.name] ?? []).map((row) => row.id).filter((id): id is string => typeof id === "string");
    for (let start = 0; start < ids.length; start += ARCHIVE_LIMITS.preflightIds) {
      preflight.push({ table: table.name, ids: ids.slice(start, start + ARCHIVE_LIMITS.preflightIds) });
    }
  }
  const plan = planText(steps);
  return {
    request: {
      manifestSha256: contents.manifestSha256,
      source: manifest.source,
      sourceOrgId: manifest.orgId,
      idMode,
      company: company.data,
      expected,
      plan: { steps: plan.steps, sha256: plan.sha256 },
    },
    steps,
    documents,
    preflight,
  };
}

/** How an import reaches the server: the import routes. */
export interface ImportClient {
  /** The organization's open import, if any. */
  open(): Promise<ArchiveImport | null>;
  preflight(table: string, ids: string[]): Promise<number>;
  create(request: CreateArchiveImportRequest): Promise<ArchiveImport>;
  step(importId: string, step: ArchiveStep): Promise<number>;
  document(importId: string, id: string, sha256: string, bytes: Uint8Array): Promise<number>;
  finish(importId: string): Promise<ArchiveImport>;
}

/** Ids of the archive that exist in the database already: a keep import stops before writing anything. */
export class ArchiveIdsTakenError extends ArchiveError {
  override name = "ArchiveIdsTakenError";
}

/**
 * Runs an import to its end, or to where Finish found a problem: the preflight and create (unless `open` continues
 * one), the remaining steps, the missing documents, then Finish until the company arrives.
 */
export async function runImport(client: ImportClient, prepared: PreparedImport, open: ArchiveImport | null, progress?: ArchiveProgress): Promise<ArchiveImport> {
  let current = open;
  if (current && (current.manifestSha256 !== prepared.request.manifestSha256 || current.orgId !== prepared.request.company.id)) {
    throw new ArchiveError("This archive isn't the one the open import came from: pick that one, or abandon the import");
  }
  if (!current) {
    let collisions = 0;
    for (const [index, page] of prepared.preflight.entries()) {
      progress?.(index, prepared.preflight.length, "checking ids");
      collisions += await client.preflight(page.table, page.ids);
    }
    if (collisions > 0) {
      throw new ArchiveIdsTakenError(`${collisions.toLocaleString("en-US")} of this archive's ids are taken in this database: restore it with new ids`);
    }
    current = await client.create(prepared.request);
  }
  const importId = current.id;
  for (let n = current.stepsDone + 1; n <= prepared.steps.length; n++) {
    progress?.(n - 1, prepared.steps.length, "writing");
    await client.step(importId, prepared.steps[n - 1]!);
  }
  // The import lists the documents it still needs, a page at a time: a resumed one sends only those.
  let sent = 0;
  for (;;) {
    const state = await client.open();
    if (!state || state.id !== importId) break;
    if (state.missingDocuments.length === 0) break;
    for (const id of state.missingDocuments) {
      progress?.(sent, prepared.documents.size, "documents");
      const document = prepared.documents.get(id);
      if (!document) throw new ArchiveError(`The import needs a document this archive doesn't hold (${id})`);
      await client.document(importId, id, document.sha256, document.bytes);
      sent += 1;
    }
  }
  for (;;) {
    current = await client.finish(importId);
    progress?.(FINISH_PHASES.indexOf(current.finish?.phase ?? "counts"), FINISH_PHASES.length, "checking");
    if (current.status !== "finishing" || (current.finish?.problems.length ?? 0) > 0) return current;
  }
}

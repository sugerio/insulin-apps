import "./zod-config.ts";
import { z } from "zod";
import { HEADERS, mediaTypeSchema } from "./http.ts";
import { epochMsSchema, sha256HexSchema, uuidSchema, versionSchema } from "./primitives.ts";

// The company archive (docs/architecture.md, The company archive): a zip the browser builds and reads, never sent to
// the server whole. An app admin exports one under a lease that freezes the company; an import writes it into a new
// company, step by step in the plan's order, then Finish checks everything and the company arrives frozen until an
// app admin releases it. Every route is an app admin's, in a browser.

export const ARCHIVE_FORMAT = 1;

/** What one request may carry, and D1's limits a step stays inside (each named when a step breaks it). */
export const ARCHIVE_LIMITS = {
  stepBytes: 256 * 1024,
  statements: 50,
  boundValues: 100,
  sqlBytes: 100_000,
  valueBytes: 2_000_000,
  pageRows: 5_000,
  preflightIds: 500,
  leaseMs: 10 * 60_000,
  renewMs: 60_000,
  /** Needs attention reminds the company's app admins when no export finished for this long. */
  exportDueMs: 35 * 24 * 60 * 60_000,
} as const;

/** A column's value: the archive leaves out the tables that hold bytes, so every value is text, a number or null. */
export const archiveValueSchema = z.union([z.string(), z.number(), z.null()]);
export type ArchiveValue = z.infer<typeof archiveValueSchema>;
export const archiveRowSchema = z.record(z.string(), archiveValueSchema);
export type ArchiveRow = z.infer<typeof archiveRowSchema>;

export const archiveTableSummarySchema = z.strictObject({ rows: z.number().int().nonnegative(), sha256: sha256HexSchema });
export type ArchiveTableSummary = z.infer<typeof archiveTableSummarySchema>;
export const archiveDocumentSchema = z.strictObject({
  id: uuidSchema,
  sha256: sha256HexSchema,
  bytes: z.number().int().positive(),
});
export type ArchiveDocument = z.infer<typeof archiveDocumentSchema>;
export const archiveLedgerSchema = z.strictObject({ seq: z.number().int().nonnegative(), headHash: sha256HexSchema.nullable() });

/** Who wrote an archive: Cap Table's own export, or the converter from the earlier Cap Table. */
export const ARCHIVE_SOURCES = ["export", "converter"] as const;
/** An import keeps the archive's ids, or gives the company new ones. */
export const ARCHIVE_ID_MODES = ["keep", "remap"] as const;

/**
 * `manifest.json`. `source` says who wrote the archive: Cap Table's own export, or the converter from the earlier
 * Cap Table, whose people are history (`users.imported_at`).
 */
export const archiveManifestSchema = z.strictObject({
  format: z.literal(ARCHIVE_FORMAT),
  source: z.enum(ARCHIVE_SOURCES),
  orgId: z.string().min(1).max(64),
  exportedAt: epochMsSchema,
  /** The newest migration of the database it came from. */
  schema: z.string().min(1).max(100),
  ledger: archiveLedgerSchema,
  auditOrgSeq: z.number().int().nonnegative(),
  tables: z.record(z.string(), archiveTableSummarySchema),
  documents: z.array(archiveDocumentSchema),
  plan: z.strictObject({ steps: z.number().int().nonnegative(), sha256: sha256HexSchema }),
});
export type ArchiveManifest = z.infer<typeof archiveManifestSchema>;

/** One write: a row as it goes in, or a later change to it, scoped by its key and the state it must have. */
export const archiveOpSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("insert"), table: z.string().min(1).max(64), row: archiveRowSchema }),
  z.strictObject({
    op: z.literal("update"),
    table: z.string().min(1).max(64),
    key: archiveRowSchema,
    expect: archiveRowSchema,
    set: archiveRowSchema,
  }),
]);
export type ArchiveOp = z.infer<typeof archiveOpSchema>;
/** A line of `plan.jsonl`: one D1 batch, numbered from 1. Its SHA-256 is over its canonical JSON. */
export const archiveStepSchema = z.strictObject({
  n: z.number().int().positive(),
  ops: z.array(archiveOpSchema).min(1).max(ARCHIVE_LIMITS.statements),
});
export type ArchiveStep = z.infer<typeof archiveStepSchema>;

// Export ------------------------------------------------------------------------------------------------------------

/** What an export read when it started, and checks again at its end. */
export const exportSnapshotSchema = z.strictObject({
  ledger: archiveLedgerSchema,
  auditOrgSeq: z.number().int().nonnegative(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
});
export type ExportSnapshot = z.infer<typeof exportSnapshotSchema>;

export const exportLeaseSchema = z.object({
  leaseId: uuidSchema,
  holder: z.object({ userId: z.string(), email: z.string().nullable(), name: z.string().nullable() }),
  startedAt: epochMsSchema,
  expiresAt: epochMsSchema,
  mine: z.boolean(),
});
export type ExportLease = z.infer<typeof exportLeaseSchema>;

export const ARCHIVE_IMPORT_STATUSES = ["writing", "finishing", "arrived", "released", "abandoned"] as const;
export const archiveImportStatusSchema = z.enum(ARCHIVE_IMPORT_STATUSES);
export type ArchiveImportStatus = z.infer<typeof archiveImportStatusSchema>;

/** `GET …/archive`: a live export lease, the last finished export, and the import the company came from. */
export const archiveStatusSchema = z.object({
  lease: exportLeaseSchema.nullable(),
  lastExportAt: epochMsSchema.nullable(),
  exportDue: z.boolean(),
  arrival: z.object({ importId: uuidSchema, status: archiveImportStatusSchema, arrivedAt: epochMsSchema.nullable(), version: versionSchema }).nullable(),
});
export type ArchiveStatus = z.infer<typeof archiveStatusSchema>;

export const startExportResponseSchema = z.object({
  leaseId: uuidSchema,
  /** Only this page holds it: every later export request sends it. */
  token: z.string().min(32).max(128),
  expiresAt: epochMsSchema,
  snapshot: exportSnapshotSchema,
});
export type StartExportResponse = z.infer<typeof startExportResponseSchema>;

const leaseShape = { leaseId: uuidSchema, token: z.string().min(32).max(128) };
export const exportLeaseRequestSchema = z.strictObject(leaseShape);
export const renewExportResponseSchema = z.object({ expiresAt: epochMsSchema });
export const endExportRequestSchema = z.strictObject({ leaseId: uuidSchema });
export const exportRowsRequestSchema = z.strictObject({
  ...leaseShape,
  table: z.string().min(1).max(64),
  /** The sort key of the last row of the previous page; null for the first page. */
  after: z.array(z.union([z.string(), z.number()])).max(4).nullable(),
});
export const exportRowsResponseSchema = z.object({
  rows: z.array(archiveRowSchema),
  next: z.array(z.union([z.string(), z.number()])).nullable(),
});
export type ExportRowsResponse = z.infer<typeof exportRowsResponseSchema>;
export const finishExportRequestSchema = z.strictObject({ ...leaseShape, manifestSha256: sha256HexSchema });
export const finishExportResponseSchema = z.object({ exportedAt: epochMsSchema });

// Import ------------------------------------------------------------------------------------------------------------

/** A table's text keys that must not exist anywhere in the database yet, in pages. */
export const archivePreflightRequestSchema = z.strictObject({
  table: z.string().min(1).max(64),
  ids: z.array(z.string().min(1).max(64)).min(1).max(ARCHIVE_LIMITS.preflightIds),
});
/** Only how many collide: never whose. */
export const archivePreflightResponseSchema = z.object({ collisions: z.number().int().nonnegative() });

/** The company row the import creates, from the archive's (with its ids remapped when the import remaps). */
export const archiveCompanySchema = z.strictObject({
  id: uuidSchema,
  org_key: z.string().min(1).max(64),
  slug: z.string().min(1).max(64),
  legal_name: z.string().min(1).max(200),
  display_name: z.string().min(1).max(200),
  entity_type: z.string().min(1).max(40),
  jurisdiction: z.string().min(1).max(10),
  incorporation_date: z.string().nullable(),
  timezone: z.string().min(1).max(64),
  currency: z.string().length(3),
  fiscal_year_end: z.string(),
  ein: z.string().nullable(),
  address: z.string().nullable(),
  share_unit: z.string().min(1).max(40),
  settings: z.string().min(2).max(100_000),
  pulley_id: z.string().nullable(),
  created_at: epochMsSchema,
});
export type ArchiveCompany = z.infer<typeof archiveCompanySchema>;

/** What Finish compares the written company with: each table's count and digest, the documents and the ledger head. */
export const archiveExpectedSchema = z.strictObject({
  tables: z.record(z.string(), archiveTableSummarySchema),
  documents: z.array(archiveDocumentSchema),
  ledger: archiveLedgerSchema,
});
export type ArchiveExpected = z.infer<typeof archiveExpectedSchema>;

export const createArchiveImportRequestSchema = z.strictObject({
  manifestSha256: sha256HexSchema,
  source: archiveManifestSchema.shape.source,
  sourceOrgId: z.string().min(1).max(64),
  idMode: z.enum(ARCHIVE_ID_MODES),
  company: archiveCompanySchema,
  expected: archiveExpectedSchema,
  plan: z.strictObject({ steps: z.number().int().nonnegative(), sha256: sha256HexSchema }),
});
export type CreateArchiveImportRequest = z.infer<typeof createArchiveImportRequestSchema>;

export const FINISH_PHASES = ["counts", "digests", "ledger", "documents", "arrive"] as const;
export const finishPhaseSchema = z.enum(FINISH_PHASES);

export const archiveImportSchema = z.object({
  id: uuidSchema,
  orgId: uuidSchema,
  displayName: z.string(),
  status: archiveImportStatusSchema,
  idMode: z.enum(ARCHIVE_ID_MODES),
  manifestSha256: sha256HexSchema,
  stepCount: z.number().int().nonnegative(),
  stepsDone: z.number().int().nonnegative(),
  /** The documents whose bytes the import still needs. */
  missingDocuments: z.array(z.string()),
  /** Where Finish got to, and what it found wrong (empty when everything matched so far). */
  finish: z.object({ phase: finishPhaseSchema, problems: z.array(z.string()) }).nullable(),
  createdAt: epochMsSchema,
  arrivedAt: epochMsSchema.nullable(),
  version: versionSchema,
});
export type ArchiveImport = z.infer<typeof archiveImportSchema>;
export const openArchiveImportResponseSchema = z.object({ import: archiveImportSchema.nullable() });

export const archiveStepResponseSchema = z.object({ stepsDone: z.number().int().nonnegative() });

/** A document's bytes for an import: the raw body, with its SHA-256, which must be the archive's. */
export const archiveDocumentHeadersSchema = z.object({
  "content-type": mediaTypeSchema(z.literal("application/octet-stream")),
  [HEADERS.contentSha256]: sha256HexSchema,
});
export const archiveDocumentResponseSchema = z.object({ missingDocuments: z.number().int().nonnegative() });

export const typedCompanyNameRequestSchema = z.strictObject({ version: versionSchema, confirmation: z.string().max(200) });

import "./zod-config.ts";
import { z } from "zod";
import {
  REPORT_FORMATS_BY_KEY,
  type ReportFormat,
  reportFormatSchema,
  type ReportKey,
  reportKeySchema,
} from "./enums.ts";
import {
  epochMsSchema,
  holdingsQueryShape,
  isoDateSchema,
  ledgerSeqSchema,
  listSchema,
  queryBooleanSchema,
  sha256HexSchema,
  uuidSchema,
} from "./primitives.ts";

// Reports and exports. Every run writes `export.<reportKey>` (parameters, format, row count)
// before the first byte and counts against the durable export limit, for format=json too. Admins share these exports
// with outside auditors (the export rule); there are no auditor logins.

/**
 * `GET …/reports/:reportKey?asOf=&asKnownAt=&from=&to=&format=&includePii=`. `format` defaults to the report's first
 * format; one it doesn't offer is 400. Console administrators have PII access; holder routes never expose reports.
 */
export const reportQuerySchema = z.object({
  ...holdingsQueryShape,
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  format: reportFormatSchema.optional(),
  includePii: queryBooleanSchema.optional(),
});
export type ReportQuery = z.input<typeof reportQuerySchema>;

export function reportFormats(key: ReportKey): readonly ReportFormat[] {
  return REPORT_FORMATS_BY_KEY[key];
}

/** The format a report is produced in: the requested one if the report offers it, else null (a 400). */
export function resolveReportFormat(key: ReportKey, requested: ReportFormat | undefined): ReportFormat | null {
  const formats = reportFormats(key);
  if (requested === undefined) return formats[0] ?? null;
  return formats.includes(requested) ? requested : null;
}

/** Response content types. CSV is streamed; XLSX comes from the Worker's small OOXML writer. */
export const REPORT_CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  json: "application/json",
} as const satisfies Record<ReportFormat, string>;

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/**
 * A report as JSON: the same sheets the XLSX has, as columns and rows. Decimals are canonical strings and
 * percentages are exact percentage values (`ratio × 100`, as `n/d`), so JSON and spreadsheet columns use one unit
 * without losing precision to the spreadsheet's six-place display rounding.
 */
export const reportJsonSchema = z.object({
  reportKey: reportKeySchema,
  generatedAt: epochMsSchema,
  asOf: isoDateSchema.nullable(),
  asKnownAt: ledgerSeqSchema.nullable(),
  ledgerSeq: ledgerSeqSchema,
  ledgerHeadHash: sha256HexSchema.nullable(),
  engineVersion: z.string().min(1),
  includePii: z.boolean(),
  sheets: z.array(z.object({ name: z.string().min(1).max(31), columns: z.array(z.string()), rows: z.array(z.array(cellSchema)) })).min(1),
});
export type ReportJson = z.infer<typeof reportJsonSchema>;

// Snapshots ---------------------------------------------------------------------------------------------------------

/** MIGRATION_BASELINE comes only with an import; the others are taken on demand. */
export const SNAPSHOT_KINDS = ["MONTH_END", "YEAR_END", "EXPORT", "ADHOC", "MIGRATION_BASELINE"] as const;
export const snapshotKindSchema = z.enum(SNAPSHOT_KINDS);
export type SnapshotKind = z.infer<typeof snapshotKindSchema>;
export const CREATABLE_SNAPSHOT_KINDS = ["MONTH_END", "YEAR_END", "EXPORT", "ADHOC"] as const satisfies readonly SnapshotKind[];
export const SNAPSHOT_KIND_LABELS: Record<SnapshotKind, string> = {
  MONTH_END: "Month end", YEAR_END: "Year end", EXPORT: "For an export", ADHOC: "Ad hoc", MIGRATION_BASELINE: "Import baseline",
};

/** A snapshot: the cap table as of a date, as known at the ledger head when it was taken. Its JSON is a frozen document. */
export const snapshotSchema = z.object({
  id: uuidSchema,
  kind: snapshotKindSchema,
  asOfDate: isoDateSchema,
  ledgerSeq: ledgerSeqSchema,
  ledgerHeadHash: sha256HexSchema.nullable(),
  engineVersion: z.string().min(1),
  summary: z.record(z.string(), z.unknown()),
  /** The frozen `text/plain` document holding the full JSON, and its SHA-256. */
  documentId: uuidSchema,
  sha256: sha256HexSchema,
  note: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: epochMsSchema,
});
export type Snapshot = z.infer<typeof snapshotSchema>;
/** `GET …/snapshots`: newest first. */
export const snapshotListSchema = listSchema(snapshotSchema);
export type SnapshotList = z.infer<typeof snapshotListSchema>;

/** A decimal in a snapshot's JSON: the engine's decimal text, signed only where a total can go below zero. */
const snapshotDecimalSchema = z.string().regex(/^-?(0|[1-9]\d*)(\.\d*[1-9])?$/);

/**
 * `GET …/snapshots/:id/full`: the snapshot's JSON, `cap-table-snapshot/v1`. An explicit allowlist, strict at every
 * level: ids, dates, labels of classes and plans, and numbers. No stakeholder names, contact data, issuer-assigned or
 * source-system ids, documents or file names, raw terms, certificates or notes, so anyone who reads the cap table may
 * download it as it is.
 */
export const capTableSnapshotSchema = z.strictObject({
  format: z.literal("cap-table-snapshot/v1"),
  snapshotId: uuidSchema,
  orgId: uuidSchema,
  kind: snapshotKindSchema,
  asOfDate: isoDateSchema,
  ledgerSeq: ledgerSeqSchema,
  ledgerHeadHash: sha256HexSchema.nullable(),
  engineVersion: z.string().min(1),
  createdAt: epochMsSchema,
  replayHash: sha256HexSchema,
  // The engine's canonical state summary: the SHA-256 of its canonical JSON is `replayHash`, so the file verifies itself.
  state: z.strictObject({
    engineVersion: z.string().min(1),
    orgId: uuidSchema,
    asOf: isoDateSchema,
    asKnownAt: z.number().int().nonnegative().nullable(),
    ledgerSeq: ledgerSeqSchema,
    totals: z.strictObject({
      issuedAndOutstanding: snapshotDecimalSchema,
      fullyDiluted: snapshotDecimalSchema,
      executionPendingAwards: snapshotDecimalSchema,
      planAvailable: snapshotDecimalSchema,
      capitalContribution: snapshotDecimalSchema,
    }),
    securities: z.array(z.strictObject({
      id: uuidSchema,
      status: z.string().min(1).max(40),
      executionStatus: z.string().min(1).max(40),
      issued: snapshotDecimalSchema,
      outstanding: snapshotDecimalSchema,
      fullyDiluted: snapshotDecimalSchema,
      vested: snapshotDecimalSchema,
      unvested: snapshotDecimalSchema,
      exercised: snapshotDecimalSchema,
      exercisable: snapshotDecimalSchema,
      cancelled: snapshotDecimalSchema,
      repurchased: snapshotDecimalSchema,
      forfeited: snapshotDecimalSchema,
      contractualDeadline: isoDateSchema.nullable(),
      isoDeadline: isoDateSchema.nullable(),
    })),
    classes: z.array(z.strictObject({
      id: uuidSchema,
      authorized: snapshotDecimalSchema.nullable(),
      issuedAndOutstanding: snapshotDecimalSchema,
      conversionRatio: z.string().regex(/^[1-9]\d*(\/[1-9]\d*)?$/),
    })),
    plans: z.array(z.strictObject({
      id: uuidSchema,
      poolSize: snapshotDecimalSchema,
      equityOutstanding: snapshotDecimalSchema,
      equityRetired: snapshotDecimalSchema,
      availableToGrant: snapshotDecimalSchema,
    })),
    holders: z.array(z.strictObject({ id: uuidSchema, stock: snapshotDecimalSchema, fullyDiluted: snapshotDecimalSchema })),
    // Present once a duplicate stakeholder has been merged: which record each merged one now counts as.
    stakeholderAliases: z.array(z.strictObject({ merged: uuidSchema, survivor: uuidSchema })).optional(),
    violations: z.array(z.string().regex(/^(error|warning):[A-Z0-9_]+:[0-9a-f-]*:[0-9a-f-]*$/)),
  }),
  // Labels and identities for the ids above.
  classes: z.array(z.strictObject({ id: uuidSchema, name: z.string().min(1).max(200), classType: z.enum(["COMMON", "PREFERRED"]) })),
  plans: z.array(z.strictObject({ id: uuidSchema, name: z.string().min(1).max(200), stockClassId: uuidSchema })),
  securities: z.array(z.strictObject({
    id: uuidSchema,
    displayId: z.string().min(1).max(40),
    family: z.string().min(1).max(40),
    subtype: z.string().min(1).max(40),
    stakeholderId: uuidSchema,
    stockClassId: uuidSchema.nullable(),
    stockPlanId: uuidSchema.nullable(),
    parentSecurityId: uuidSchema.nullable(),
    issueDate: isoDateSchema.nullable(),
    exercisePrice: snapshotDecimalSchema.nullable(), // split-adjusted; options and warrants
    expirationDate: isoDateSchema.nullable(),
  })),
});
export type CapTableSnapshot = z.infer<typeof capTableSnapshotSchema>;

/** `POST …/snapshots`. */
export const createSnapshotRequestSchema = z.strictObject({
  asOfDate: isoDateSchema,
  kind: z.enum(CREATABLE_SNAPSHOT_KINDS),
  note: z.string().trim().min(1).max(2000).optional(),
});
export type CreateSnapshotRequest = z.output<typeof createSnapshotRequestSchema>;
export type CreateSnapshotRequestInput = z.input<typeof createSnapshotRequestSchema>;

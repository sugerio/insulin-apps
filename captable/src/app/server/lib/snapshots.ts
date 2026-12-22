import { api, engine } from "#shared";
import { freezeStatements } from "./documents/freeze.ts";
import { DocumentStore } from "./documents/store.ts";
import type { DocumentRow } from "./documents/types.ts";
import { bytesToHex } from "./encoding.ts";
import { notFound } from "./http.ts";
import { replayed, type ReadContext, type Viewer } from "./read/context.ts";

// Snapshots: the cap table as of a date, as known at the ledger head when it was taken. The full JSON is kept as a
// frozen text/plain STATEMENT document, so it is stored, hashed, verified and exported like any document; the row
// keeps a small summary and names the head the snapshot was computed from, so a later ledger write never makes it
// stale. The JSON is an explicit allowlist (`api.capTableSnapshotSchema`): ids, dates, class and plan labels and
// numbers, never a name, contact data, a source-system id, a document, raw terms or a note.

/** The replay reads no viewer-dependent field; the snapshot is built from ids and numbers only. */
export const SNAPSHOT_VIEWER: Viewer = { access: "admin_ro", fullAccess: false, pii: false, userId: null, email: null };
export const SNAPSHOT_FORMAT = "cap-table-snapshot/v1";

export interface SnapshotRow {
  id: string;
  org_id: string;
  kind: api.SnapshotKind;
  as_of_date: string;
  ledger_seq: number;
  ledger_head_hash: string | null;
  engine_version: string;
  summary: string;
  document_id: string;
  sha256: string;
  note: string | null;
  created_by: string | null;
  created_at: number;
}

/** A price as snapshot text: exact when it terminates within 12 places, else half-even to 12 (the storage precision). */
function priceText(value: engine.Rational | null): string | null {
  if (value === null) return null;
  const exact = value.toDecExact();
  return (exact !== null && engine.Dec.isCanonical(exact.toString()) ? exact : value.roundTo(12, "HALF_EVEN")).toString();
}

/** The full JSON, parsed by the strict schema before it is stored: a field outside the allowlist fails here. */
function snapshotDocument(
  ctx: ReadContext,
  state: engine.LedgerState,
  input: { id: string; kind: api.SnapshotKind; asOfDate: string; replayHash: string; now: number },
): api.CapTableSnapshot {
  const reference = ctx.ledger.reference;
  const securities = [...state.securities.values()].filter((security) => security.issued)
    .sort((a, b) => (a.identity.id < b.identity.id ? -1 : 1));
  return api.capTableSnapshotSchema.parse(JSON.parse(JSON.stringify({
    format: SNAPSHOT_FORMAT,
    snapshotId: input.id,
    orgId: ctx.org.id,
    kind: input.kind,
    asOfDate: input.asOfDate,
    ledgerSeq: ctx.ledger.seq,
    ledgerHeadHash: ctx.ledger.headHash,
    engineVersion: engine.ENGINE_VERSION,
    createdAt: input.now,
    replayHash: input.replayHash,
    state: engine.stateSummary(state),
    classes: reference.stockClasses.map((stockClass) => ({ id: stockClass.id, name: stockClass.name, classType: stockClass.classType })),
    plans: reference.stockPlans.map((plan) => ({ id: plan.id, name: plan.name, stockClassId: plan.stockClassId })),
    securities: securities.map((security) => ({
      id: security.identity.id,
      displayId: security.identity.displayId,
      family: security.identity.family,
      subtype: security.identity.subtype,
      stakeholderId: security.identity.stakeholderId,
      stockClassId: security.identity.stockClassId,
      stockPlanId: security.identity.stockPlanId,
      parentSecurityId: security.identity.parentSecurityId,
      issueDate: security.issueDate,
      exercisePrice: priceText(security.exercisePrice),
      expirationDate: security.expirationDate,
    })),
  })));
}

function summaryOf(state: engine.LedgerState, replayHash: string): Record<string, unknown> {
  const metrics = engine.computeMetrics(state);
  return {
    replayHash,
    totals: {
      issuedAndOutstanding: metrics.issuedAndOutstanding.toString(),
      fullyDiluted: metrics.fullyDiluted.toString(),
      planAvailable: metrics.planAvailable.toString(),
      capitalContribution: metrics.capitalContribution.toString(),
      executionPendingAwards: metrics.executionPendingAwards.toString(),
    },
    counts: { securities: metrics.securities.length, holders: metrics.holders.length, classes: metrics.classes.length, plans: metrics.plans.length },
  };
}

function filename(displayName: string, asOfDate: string, id: string): string {
  const company = displayName.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "") || "Company";
  return `${company}_Snapshot_${asOfDate}_${id.slice(0, 8)}.json`;
}

/**
 * A new snapshot's row and the batch that keeps it: its JSON staged as document bytes first (`stage`), then the
 * document, its bytes, its freeze and the row, all in the caller's batch.
 */
export async function prepareSnapshot(
  ctx: ReadContext,
  input: { kind: api.SnapshotKind; asOfDate: string; note: string | null; createdBy: string | null; now: number; consoleOrganizationId: string },
): Promise<{ row: SnapshotRow; statements: D1PreparedStatement[] }> {
  const state = replayed(ctx, { asOf: input.asOfDate, asKnownAt: null });
  const replayHash = engine.replayHash(state);
  const id = crypto.randomUUID();
  const full = snapshotDocument(ctx, state, { id, kind: input.kind, asOfDate: input.asOfDate, replayHash, now: input.now });
  const bytes = new TextEncoder().encode(JSON.stringify(full));
  const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const documentId = crypto.randomUUID();
  const store = new DocumentStore(ctx.db);
  await store.stage(input.consoleOrganizationId, ctx.org.id, documentId, bytes, input.now);
  const name = filename(ctx.org.display_name, input.asOfDate, id);
  const description = `Cap table snapshot as of ${input.asOfDate} (${api.SNAPSHOT_KIND_LABELS[input.kind].toLowerCase()}), at ledger seq ${ctx.ledger.seq}.`;
  const document: DocumentRow = {
    id: documentId, org_id: ctx.org.id, filename: name, content_type: "text/plain", byte_size: bytes.byteLength, sha256,
    kind: "STATEMENT", source: "generated", holder_visible: 0, holder_published_at: null, holder_published_by: null,
    collection_id: null, version_label: null, supersedes_document_id: null, description, source_created_at: null,
    uploaded_by: input.createdBy, created_at: input.now, updated_at: input.now, archived_at: null, version: 1, pulley_id: null,
    frozen_at: null, frozen_manifest_sha256: null, import_batch_id: null,
  };
  const row: SnapshotRow = {
    id, org_id: ctx.org.id, kind: input.kind, as_of_date: input.asOfDate, ledger_seq: ctx.ledger.seq,
    ledger_head_hash: ctx.ledger.headHash, engine_version: engine.ENGINE_VERSION, summary: JSON.stringify(summaryOf(state, replayHash)),
    document_id: documentId, sha256, note: input.note, created_by: input.createdBy, created_at: input.now,
  };
  const freeze = await freezeStatements(ctx.db, document, [], [], input.now);
  return {
    row,
    statements: [
      ctx.db.prepare(
        `INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, holder_visible, description,
           uploaded_by, created_at, updated_at)
         VALUES (?, ?, ?, 'text/plain', ?, ?, 'STATEMENT', 'generated', 0, ?, ?, ?, ?)`,
      ).bind(documentId, ctx.org.id, name, bytes.byteLength, sha256, description, input.createdBy, input.now, input.now),
      ...store.finalizeStatements(input.consoleOrganizationId, ctx.org.id, documentId, bytes.byteLength, input.now),
      ...freeze.statements,
      ctx.db.prepare(
        `INSERT INTO cap_table_snapshots (id, org_id, kind, as_of_date, ledger_seq, ledger_head_hash, engine_version, summary,
           document_id, sha256, note, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(row.id, row.org_id, row.kind, row.as_of_date, row.ledger_seq, row.ledger_head_hash, row.engine_version, row.summary,
        row.document_id, row.sha256, row.note, row.created_by, row.created_at),
    ],
  };
}

export function snapshotJson(row: SnapshotRow, createdBy: string | null): api.Snapshot {
  let summary: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.summary) as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) summary = parsed as Record<string, unknown>;
  } catch {
    summary = {};
  }
  return api.snapshotSchema.parse({
    id: row.id, kind: row.kind, asOfDate: row.as_of_date, ledgerSeq: row.ledger_seq, ledgerHeadHash: row.ledger_head_hash,
    engineVersion: row.engine_version, summary, documentId: row.document_id, sha256: row.sha256, note: row.note, createdBy,
    createdAt: row.created_at,
  });
}

export async function getSnapshotRow(db: D1Database, orgId: string, id: string): Promise<SnapshotRow> {
  const row = await db.prepare("SELECT * FROM cap_table_snapshots WHERE org_id = ? AND id = ?").bind(orgId, id).first<SnapshotRow>();
  if (!row) throw notFound("Snapshot not found");
  return row;
}

/** The snapshot's JSON bytes, or why they can't be served: missing, or not the bytes the row hashed. */
export async function snapshotBytes(db: D1Database, row: SnapshotRow): Promise<{ bytes: Uint8Array<ArrayBuffer> } | { problem: "missing" | "digest_mismatch" }> {
  const document = await db.prepare("SELECT byte_size FROM documents WHERE org_id = ? AND id = ?").bind(row.org_id, row.document_id)
    .first<{ byte_size: number }>();
  const store = new DocumentStore(db);
  if (!document || !await store.complete(row.org_id, row.document_id, document.byte_size)) return { problem: "missing" };
  const bytes = new Uint8Array(await new Response(store.stream(row.org_id, row.document_id, document.byte_size)).arrayBuffer());
  const digest = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  return digest === row.sha256 ? { bytes } : { problem: "digest_mismatch" };
}

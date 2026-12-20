import { sha256Hex } from "../crypto.ts";
import type { DocumentImportLinkRow, DocumentLinkRow, DocumentRow } from "./types.ts";

// The freeze: a document's details and the links it has at that moment become final, and the SHA-256 of a manifest
// over them is kept with it. The manifest is the earlier Cap Table's `manifest/v1`, byte for byte, so a document
// frozen before the move checks out here: its import provenance and its import-batch links (`document_import_links`
// here, a link target there) go in exactly where the earlier app put them.

/** JSON with its keys sorted at every level, so the manifest's bytes don't depend on property order. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
}

interface ManifestLink {
  id: string; role: string; securityId: string | null; stakeholderId: string | null; stockPlanId: string | null;
  stockClassId: string | null; valuationId: string | null; exerciseRequestId: string | null; transactionId: string | null;
  importBatchId: string | null; createdBy: string | null; createdAt: number;
}

function manifestLinks(links: readonly DocumentLinkRow[], importLinks: readonly DocumentImportLinkRow[]): (ManifestLink & { revokedAt: number | null })[] {
  return [
    ...links.map((link) => ({
      id: link.id, role: link.role, securityId: link.security_id, stakeholderId: link.stakeholder_id,
      stockPlanId: link.stock_plan_id, stockClassId: link.stock_class_id, valuationId: link.valuation_id,
      exerciseRequestId: link.exercise_request_id, transactionId: link.transaction_id, importBatchId: null,
      createdBy: link.created_by, createdAt: link.created_at, revokedAt: link.revoked_at,
    })),
    ...importLinks.map((link) => ({
      id: link.id, role: link.role, securityId: null, stakeholderId: null, stockPlanId: null, stockClassId: null,
      valuationId: null, exerciseRequestId: null, transactionId: null, importBatchId: link.import_batch_id,
      createdBy: link.created_by, createdAt: link.created_at, revokedAt: link.revoked_at,
    })),
  ];
}

function manifestPayload(row: DocumentRow, links: readonly DocumentLinkRow[], importLinks: readonly DocumentImportLinkRow[]) {
  const cutoff = row.frozen_at ?? Number.POSITIVE_INFINITY;
  return {
    format: "manifest/v1",
    document: {
      id: row.id, orgId: row.org_id,
      filename: row.filename, contentType: row.content_type, byteSize: row.byte_size, sha256: row.sha256,
      kind: row.kind, source: row.source, versionLabel: row.version_label,
      supersedesDocumentId: row.supersedes_document_id, description: row.description,
      sourceCreatedAt: row.source_created_at, uploadedBy: row.uploaded_by, createdAt: row.created_at,
      provenance: { pulleyId: row.pulley_id, importBatchId: row.import_batch_id },
    },
    links: manifestLinks(links, importLinks)
      .filter((link) => link.revokedAt === null && link.createdAt <= cutoff)
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(({ revokedAt: _revokedAt, ...link }) => link),
  };
}

/** The manifest's SHA-256: over the details and the live links made by the freeze (`row.frozen_at`). */
export function frozenManifest(
  row: DocumentRow, links: readonly DocumentLinkRow[], importLinks: readonly DocumentImportLinkRow[] = [],
): Promise<string> {
  return sha256Hex(canonicalJson(manifestPayload(row, links, importLinks)));
}

/** A frozen document whose details and links still hash to the manifest kept at its freeze. */
export async function verifyManifest(
  row: DocumentRow, links: readonly DocumentLinkRow[], importLinks: readonly DocumentImportLinkRow[] = [],
): Promise<boolean> {
  return row.frozen_manifest_sha256 !== null && await frozenManifest(row, links, importLinks) === row.frozen_manifest_sha256;
}

/** When a freeze takes effect: now, or the newest live link's time if that is later, so every live link is captured. */
export function freezeTime(now: number, links: readonly DocumentLinkRow[], importLinks: readonly DocumentImportLinkRow[] = []): number {
  return Math.max(now, ...[...links, ...importLinks].filter((link) => link.revoked_at === null).map((link) => link.created_at));
}

/** The ids of the live links, sorted and comma-joined (null for none): what an assertion compares at commit. */
export function liveLinkIds(links: readonly { id: string; revoked_at: number | null }[]): string | null {
  return links.filter((link) => link.revoked_at === null).map((link) => link.id).sort().join(",") || null;
}

/**
 * The batch statements that freeze a document read at `row.version`: assertions that its live links (and live import
 * links) are exactly the ones the manifest covers, then the row. A link added or revoked meanwhile fails the batch
 * ("batch assertion failed") instead of freezing a manifest that no longer matches; another change to the document,
 * a freeze included, fails it through the row's version ("stale version") or the frozen row ("final").
 */
export async function freezeStatements(
  db: D1Database,
  row: DocumentRow,
  links: readonly DocumentLinkRow[],
  importLinks: readonly DocumentImportLinkRow[],
  at: number,
): Promise<{ frozen: DocumentRow; statements: D1PreparedStatement[] }> {
  const frozenAt = freezeTime(at, links, importLinks);
  const manifest = await frozenManifest({ ...row, frozen_at: frozenAt }, links, importLinks);
  const frozen: DocumentRow = { ...row, frozen_at: frozenAt, frozen_manifest_sha256: manifest, version: row.version + 1, updated_at: frozenAt };
  return {
    frozen,
    statements: [
      db.prepare(
        `INSERT INTO batch_assertions (ok) SELECT (SELECT group_concat(id) FROM (SELECT id FROM document_links
           WHERE org_id = ?1 AND document_id = ?2 AND revoked_at IS NULL ORDER BY id)) IS ?3
         AND (SELECT group_concat(id) FROM (SELECT id FROM document_import_links
           WHERE org_id = ?1 AND document_id = ?2 AND revoked_at IS NULL ORDER BY id)) IS ?4`,
      ).bind(row.org_id, row.id, liveLinkIds(links), liveLinkIds(importLinks)),
      db.prepare(
        `UPDATE documents SET frozen_at = ?, frozen_manifest_sha256 = ?, version = ?, updated_at = ?
         WHERE org_id = ? AND id = ?`,
      ).bind(frozenAt, manifest, row.version + 1, frozenAt, row.org_id, row.id),
    ],
  };
}

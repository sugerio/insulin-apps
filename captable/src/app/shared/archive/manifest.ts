// A frozen document's manifest (the server's lib/documents/freeze.ts keeps its SHA-256 at the freeze): the
// earlier Cap Table's `manifest/v1`, byte for byte, so a document frozen before the move checks out here. Shared, as a
// restore that gives the company new ids computes it again in the browser.

/** The document columns the manifest covers. */
export interface ManifestDocument {
  id: string; org_id: string; filename: string; content_type: string; byte_size: number; sha256: string; kind: string;
  source: string; version_label: string | null; supersedes_document_id: string | null; description: string | null;
  source_created_at: number | null; uploaded_by: string | null; created_at: number; pulley_id: string | null;
  import_batch_id: string | null; frozen_at: number | null;
}
export interface ManifestLinkRow {
  id: string; role: string; security_id: string | null; stakeholder_id: string | null; stock_plan_id: string | null;
  stock_class_id: string | null; valuation_id: string | null; exercise_request_id: string | null;
  transaction_id: string | null; created_by: string | null; created_at: number; revoked_at: number | null;
}
export interface ManifestImportLinkRow {
  id: string; role: string; import_batch_id: string; created_by: string | null; created_at: number; revoked_at: number | null;
}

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

function manifestLinks(links: readonly ManifestLinkRow[], importLinks: readonly ManifestImportLinkRow[]): (ManifestLink & { revokedAt: number | null })[] {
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

function manifestPayload(row: ManifestDocument, links: readonly ManifestLinkRow[], importLinks: readonly ManifestImportLinkRow[]) {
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

/** The manifest's text, whose SHA-256 a frozen document keeps: its details and the live links made by `row.frozen_at`. */
export function frozenManifestText(
  row: ManifestDocument, links: readonly ManifestLinkRow[], importLinks: readonly ManifestImportLinkRow[] = [],
): string {
  return canonicalJson(manifestPayload(row, links, importLinks));
}

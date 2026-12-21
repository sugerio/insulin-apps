import { createHash } from "node:crypto";
import { api, archive } from "#shared";

// A small company as the archive holds it: the company, its ledger head, one holder and one document. The System
// card's export reads it through mocked export routes; the restore page reads it as a zip built with the same code.

export const DOCUMENT_BYTES = new TextEncoder().encode("%PDF-1.7 synthetic board consent");
export const DOCUMENT_SHA256 = createHash("sha256").update(DOCUMENT_BYTES).digest("hex");
const CREATED = Date.UTC(2026, 8, 1);

export function companyTables(orgId: string, displayName = "Acme Robotics"): Record<string, api.ArchiveRow[]> {
  const holder = `${orgId.slice(0, 24)}00000000a011`;
  const document = `${orgId.slice(0, 24)}00000000a012`;
  return {
    orgs: [{
      id: orgId, org_key: "acme-robotics", slug: "acme-robotics", legal_name: `${displayName}, Inc.`, display_name: displayName,
      entity_type: "C_CORPORATION", jurisdiction: "US-DE", incorporation_date: "2021-02-15", timezone: "America/Los_Angeles", currency: "USD",
      fiscal_year_end: "12-31", ein: null, address: null, share_unit: "1", settings: "{}", pulley_id: null, status: "active", created_at: CREATED,
      version: 3,
    }],
    ledger_heads: [{ org_id: orgId, seq: 3, head_hash: "a".repeat(64) }],
    stakeholders: [{
      id: holder, org_id: orgId, display_name: "Nadia Example", kind: "INDIVIDUAL", merged_into_id: null, merged_at: null, merged_by_command_id: null,
      created_at: CREATED + 1_000, version: 1,
    }],
    documents: [{
      id: document, org_id: orgId, title: "Board consent", sha256: DOCUMENT_SHA256, byte_size: DOCUMENT_BYTES.byteLength, content_type: "application/pdf",
      frozen_at: null, holder_visible: 0, holder_published_at: null, created_at: CREATED + 2_000, version: 1,
    }],
  };
}

/** The archive's zip of that company, as an export writes it. */
export function companyArchive(orgId: string, displayName?: string): Uint8Array {
  const built = archive.buildArchive({
    source: "export",
    orgId,
    exportedAt: Date.UTC(2026, 9, 20, 18),
    snapshot: { ledger: { seq: 3, headHash: "a".repeat(64) }, auditOrgSeq: 9, counts: {} },
    read: {
      tables: companyTables(orgId, displayName),
      blobs: new Map([[DOCUMENT_SHA256, DOCUMENT_BYTES]]),
      documents: [{ id: String(companyTables(orgId).documents![0]!.id), sha256: DOCUMENT_SHA256, bytes: DOCUMENT_BYTES.byteLength }],
    },
  });
  return archive.zipArchive(built.files);
}

/** A document's bytes as the export answers them: an attachment with its digest. */
export function documentResponse(bytes: Uint8Array = DOCUMENT_BYTES): Response {
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": "attachment; filename*=UTF-8''board-consent.pdf",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
      "content-security-policy": "sandbox; default-src 'none'",
      digest: `sha-256=${createHash("sha256").update(bytes).digest("base64")}`,
    },
  });
}

/** An import as the server answers it. */
export function archiveImport(overrides: Partial<api.ArchiveImport> = {}): api.ArchiveImport {
  return api.archiveImportSchema.parse({
    id: "0190a0b0-c000-7000-8000-00000000b001", orgId: "0190a0b0-c000-7000-8000-00000000a001", displayName: "Acme Robotics", status: "writing",
    idMode: "keep", manifestSha256: "b".repeat(64), stepCount: 1, stepsDone: 0, missingDocuments: [], finish: null, createdAt: Date.UTC(2026, 9, 21, 8),
    arrivedAt: null, version: 1, ...overrides,
  });
}

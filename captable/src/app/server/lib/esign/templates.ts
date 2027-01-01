import { api } from "#shared";
import { userActorLabels } from "../read/context.ts";
import { hasSignaturePage, parseBoxes, summarize } from "./boxes.ts";

// Signing templates and packets as the API returns them (docs/architecture.md, E-signature).

export interface TemplateRow {
  id: string;
  org_id: string;
  name: string;
  fields: string;
  page_count: number;
  source_sha256: string;
  esign_template_id: string | null;
  created_by: string;
  created_at: number;
  updated_by: string;
  updated_at: number;
  archived_at: number | null;
  version: number;
}

export interface EditorSessionRow {
  org_id: string;
  id: string;
  purpose: "new_template" | "template" | "packet";
  document_id: string | null;
  template_id: string | null;
  packet_id: string | null;
  source_sha256: string;
  page_count: number;
  connection_version: number;
  created_by: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

export interface PacketRow {
  id: string;
  org_id: string;
  security_id: string;
  parties: string;
  page_count: number;
  byte_size: number;
  sha256: string;
  fields: string;
  esign_template_id: string;
  connection_version: number;
  created_by: string;
  created_at: number;
  expires_at: number;
  esign_envelope_id: string | null;
  sent_via: "browser" | "ai_app" | null;
  version: number;
}

export interface PacketDocumentRow {
  packet_id: string;
  position: number;
  org_id: string;
  document_id: string;
  template_id: string | null;
  first_page: number;
  page_count: number;
  signed_document_id: string | null;
}

/** How long an editing session's result can be kept: Esign's editor is open in the person's page meanwhile. */
export const EDITOR_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
/** How long a prepared packet can be sent. */
export const PACKET_TTL_MS = 24 * 60 * 60 * 1000;

export async function templatesJson(db: D1Database, rows: readonly TemplateRow[], pii: boolean): Promise<api.EsignTemplate[]> {
  const labels = await userActorLabels(db, rows.flatMap((row) => [row.created_by, row.updated_by]), pii);
  return rows.map((row) => {
    const boxes = parseBoxes(row.fields);
    return api.esignTemplateSchema.parse({
      id: row.id,
      name: row.name,
      pageCount: row.page_count,
      boxes,
      summary: summarize(boxes),
      editable: row.esign_template_id !== null && row.archived_at === null,
      createdAt: row.created_at,
      createdBy: labels.get(row.created_by) ?? "Unknown",
      updatedAt: row.updated_at,
      updatedBy: labels.get(row.updated_by) ?? "Unknown",
      archivedAt: row.archived_at,
      version: row.version,
    });
  });
}

/** A company's signing templates, by name; archived ones only when asked for. */
export async function templateList(db: D1Database, orgId: string, input: { includeArchived: boolean; pii: boolean }): Promise<api.EsignTemplate[]> {
  const { results } = await db.prepare(
    `SELECT * FROM esign_templates WHERE org_id = ? ${input.includeArchived ? "" : "AND archived_at IS NULL"}
     ORDER BY name COLLATE NOCASE, created_at, id`,
  ).bind(orgId).all<TemplateRow>();
  return templatesJson(db, results, input.pii);
}

export async function templateRow(db: D1Database, orgId: string, id: string): Promise<TemplateRow | null> {
  return db.prepare("SELECT * FROM esign_templates WHERE org_id = ? AND id = ?").bind(orgId, id).first<TemplateRow>();
}

export async function editorSessionRow(db: D1Database, orgId: string, id: string): Promise<EditorSessionRow | null> {
  return db.prepare("SELECT * FROM esign_editor_sessions WHERE org_id = ? AND id = ?").bind(orgId, id).first<EditorSessionRow>();
}

export async function packetRow(db: D1Database, orgId: string, id: string): Promise<PacketRow | null> {
  return db.prepare("SELECT * FROM esign_packets WHERE org_id = ? AND id = ?").bind(orgId, id).first<PacketRow>();
}

export async function packetDocuments(db: D1Database, orgId: string, packetId: string): Promise<PacketDocumentRow[]> {
  const { results } = await db.prepare("SELECT * FROM esign_packet_documents WHERE org_id = ? AND packet_id = ? ORDER BY position")
    .bind(orgId, packetId).all<PacketDocumentRow>();
  return results;
}

/** A packet as the API returns it, its documents named. Only a review of its boxes moves its version before it is sent. */
export async function packetJson(db: D1Database, row: PacketRow, docs: readonly PacketDocumentRow[], waiting: readonly api.EsignParty[]): Promise<api.EsignPacket> {
  const names = new Map((await db.prepare("SELECT id, filename FROM documents WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))")
    .bind(row.org_id, JSON.stringify(docs.map((doc) => doc.document_id))).all<{ id: string; filename: string }>()).results.map((doc) => [doc.id, doc.filename]));
  const templateIds = docs.map((doc) => doc.template_id).filter((id): id is string => id !== null);
  const templateNames = new Map(templateIds.length === 0 ? [] : (await db.prepare("SELECT id, name FROM esign_templates WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))")
    .bind(row.org_id, JSON.stringify(templateIds)).all<{ id: string; name: string }>()).results.map((template) => [template.id, template.name]));
  const boxes = parseBoxes(row.fields);
  return api.esignPacketSchema.parse({
    id: row.id,
    securityId: row.security_id,
    parties: row.parties.split(","),
    waiting: [...waiting],
    documents: docs.map((doc) => ({
      summary: summarize(boxes.filter((box) => box.page >= doc.first_page && box.page < doc.first_page + doc.page_count)),
      documentId: doc.document_id,
      filename: names.get(doc.document_id) ?? "Document",
      templateId: doc.template_id,
      templateName: doc.template_id === null ? null : templateNames.get(doc.template_id) ?? null,
      boxed: boxes.some((box) => box.party !== null && box.page >= doc.first_page && box.page < doc.first_page + doc.page_count),
      firstPage: doc.first_page,
      pageCount: doc.page_count,
    })),
    pageCount: row.page_count,
    byteSize: row.byte_size,
    summary: summarize(boxes),
    signaturePage: hasSignaturePage(boxes),
    reviewed: row.version > 1,
    expiresAt: row.expires_at,
    version: row.version,
  });
}

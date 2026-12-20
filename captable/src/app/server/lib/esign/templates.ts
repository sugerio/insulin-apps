import { api } from "#shared";
import { userActorLabels } from "../read/context.ts";
import { parseBoxes, summarize } from "./boxes.ts";

// Signing templates as the API returns them (docs/architecture.md, E-signature).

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
  purpose: "new_template" | "template";
  document_id: string | null;
  template_id: string | null;
  source_sha256: string;
  page_count: number;
  connection_version: number;
  created_by: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

/** How long an editing session's result can be kept: Esign's editor is open in the person's page meanwhile. */
export const EDITOR_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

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

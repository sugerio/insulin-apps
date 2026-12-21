import { api } from "#shared";
import { sha256Hex } from "../crypto.ts";
import { bytesToHex } from "../encoding.ts";
import { orgLocalDate } from "../read/org.ts";
import { verifyOrgLedger } from "./verify.ts";

// The daily checks: a checkpoint of the ledger head and the audit trail each company-local day, and a
// verification of the chain, of the checkpoints already written and of a sample of stored documents. The checkpoints
// and the documents rotate through a cursor, so every one is checked again within a few days without a slow day.

/** Checkpoints whose audit rows a verification checks again, besides the newest. */
export const CHECKPOINTS_PER_VERIFICATION = 30;
/** Documents a verification hashes again. */
export const DOCUMENTS_PER_VERIFICATION = 5;

const AUDIT_FIELDS = [
  "id", "occurred_at", "console_organization_id", "org_id", "org_seq", "actor_kind", "actor_user_id", "actor_email",
  "auth_method", "action", "target_type", "target_id", "result", "reason", "ip", "user_agent", "request_id", "details",
] as const;

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

/** The SHA-256 over a company's audit rows with ids in (after, upTo], each as canonical JSON, one per line. */
async function auditDigest(db: D1Database, orgId: string, after: number, upTo: number): Promise<string> {
  const { results } = await db.prepare(
    `SELECT ${AUDIT_FIELDS.join(", ")} FROM audit_events WHERE org_id = ? AND id > ? AND id <= ? ORDER BY id`,
  ).bind(orgId, after, upTo).all<Record<string, unknown>>();
  return sha256Hex(results.map((row) => canonical(row)).join("\n"));
}

/** Writes the company's checkpoint for `localDate`, once: a second call that day changes nothing. */
export async function writeCheckpoint(db: D1Database, orgId: string, localDate: string, now: number): Promise<void> {
  const head = await db.prepare("SELECT seq, head_hash FROM ledger_heads WHERE org_id = ?").bind(orgId).first<{ seq: number; head_hash: string | null }>();
  if (!head) return;
  const previous = await db.prepare("SELECT COALESCE(MAX(audit_max_id), 0) AS id FROM ledger_checkpoints WHERE org_id = ?").bind(orgId).first<number>("id") ?? 0;
  const auditMaxId = await db.prepare("SELECT COALESCE(MAX(id), ?2) AS id FROM audit_events WHERE org_id = ?1").bind(orgId, previous).first<number>("id") ?? previous;
  const digest = await auditDigest(db, orgId, previous, auditMaxId);
  await db.prepare(
    `INSERT INTO ledger_checkpoints (org_id, local_date, seq, head_hash, audit_max_id, audit_digest, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, local_date) DO NOTHING`,
  ).bind(orgId, localDate, head.seq, head.head_hash, auditMaxId, digest, now).run();
}

interface CheckpointRow { id: number; local_date: string; seq: number; head_hash: string | null; audit_max_id: number; audit_digest: string }

/** Where the rotating checks resume: the last checkpoint and the last document checked. */
export interface CheckCursor { checkpointAfter: number; documentAfter: string }
const START: CheckCursor = { checkpointAfter: 0, documentAfter: "" };

export function parseCheckCursor(raw: string | null): CheckCursor {
  try {
    const value = raw ? JSON.parse(raw) as Partial<CheckCursor> : {};
    return {
      checkpointAfter: typeof value.checkpointAfter === "number" ? value.checkpointAfter : 0,
      documentAfter: typeof value.documentAfter === "string" ? value.documentAfter : "",
    };
  } catch {
    return START;
  }
}

/** The next `count` items after `after`, wrapping round to the start; each at most once. */
function rotate<T>(items: readonly T[], keyOf: (item: T) => number | string, after: number | string, count: number): T[] {
  const start = items.findIndex((item) => keyOf(item) > after);
  const ordered = start < 0 ? [...items] : [...items.slice(start), ...items.slice(0, start)];
  return ordered.slice(0, count);
}

async function checkCheckpoints(db: D1Database, orgId: string, cursor: CheckCursor): Promise<{ problems: string[]; last: number }> {
  const { results: checkpoints } = await db.prepare(
    "SELECT id, local_date, seq, head_hash, audit_max_id, audit_digest FROM ledger_checkpoints WHERE org_id = ? ORDER BY id",
  ).bind(orgId).all<CheckpointRow>();
  if (checkpoints.length === 0) return { problems: [], last: cursor.checkpointAfter };
  const rotated = rotate(checkpoints, (row) => row.id, cursor.checkpointAfter, CHECKPOINTS_PER_VERIFICATION);
  const newest = checkpoints.at(-1)!;
  const chosen = rotated.includes(newest) ? rotated : [...rotated, newest];
  const problems: string[] = [];
  for (const checkpoint of chosen) {
    const index = checkpoints.indexOf(checkpoint);
    const after = index > 0 ? checkpoints[index - 1]!.audit_max_id : 0;
    if (checkpoint.seq > 0) {
      const hash = await db.prepare("SELECT chain_hash FROM transactions WHERE org_id = ? AND seq = ?").bind(orgId, checkpoint.seq).first<string>("chain_hash");
      if (hash !== checkpoint.head_hash) problems.push(`The checkpoint of ${checkpoint.local_date} no longer matches the chain at seq ${checkpoint.seq}`);
    }
    if (await auditDigest(db, orgId, after, checkpoint.audit_max_id) !== checkpoint.audit_digest) {
      problems.push(`The audit rows covered by the checkpoint of ${checkpoint.local_date} have changed`);
    }
  }
  return { problems, last: rotated.at(-1)!.id };
}

async function checkDocuments(db: D1Database, orgId: string, cursor: CheckCursor): Promise<{ problems: string[]; last: string }> {
  const { results: documents } = await db.prepare(
    "SELECT id, filename, byte_size, sha256 FROM documents WHERE org_id = ? ORDER BY id",
  ).bind(orgId).all<{ id: string; filename: string; byte_size: number; sha256: string }>();
  const chosen = rotate(documents, (row) => row.id, cursor.documentAfter, DOCUMENTS_PER_VERIFICATION);
  const problems: string[] = [];
  for (const document of chosen) {
    const { results: chunks } = await db.prepare(
      "SELECT bytes FROM document_blobs WHERE org_id = ? AND document_id = ? ORDER BY chunk_index",
    ).bind(orgId, document.id).all<{ bytes: ArrayBuffer | Uint8Array | number[] }>();
    const parts = chunks.map((chunk) => chunk.bytes instanceof Uint8Array ? chunk.bytes : new Uint8Array(chunk.bytes as ArrayBuffer));
    const size = parts.reduce((sum, part) => sum + part.byteLength, 0);
    const whole = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      whole.set(part, offset);
      offset += part.byteLength;
    }
    const digest = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", whole)));
    if (size !== document.byte_size || digest !== document.sha256) {
      problems.push(`The stored bytes of document ${document.id} no longer match its SHA-256`);
    }
  }
  return { problems, last: chosen.at(-1)?.id ?? cursor.documentAfter };
}

export interface CompanyVerification {
  report: api.LedgerVerification;
  localDate: string;
  next: CheckCursor;
}

/** Verifies a company now: the ledger (`verifyOrgLedger`), its checkpoints and a sample of its documents. */
export async function verifyCompany(db: D1Database, orgId: string, now: number, cursor: CheckCursor = START): Promise<CompanyVerification> {
  const { report } = await verifyOrgLedger(db, orgId, now);
  const checkpoints = await checkCheckpoints(db, orgId, cursor);
  const documents = await checkDocuments(db, orgId, cursor);
  const checks = [
    ...report.checks,
    { name: "checkpoints" as const, ok: checkpoints.problems.length === 0, problems: checkpoints.problems },
    { name: "documents" as const, ok: documents.problems.length === 0, problems: documents.problems },
  ];
  const timezone = await db.prepare("SELECT timezone FROM orgs WHERE id = ?").bind(orgId).first<string>("timezone");
  return {
    report: { ...report, ok: checks.every((check) => check.ok), checks },
    localDate: orgLocalDate(timezone ?? "UTC", now),
    next: { checkpointAfter: checkpoints.last, documentAfter: documents.last },
  };
}

/** The statement that records a verification's outcome. */
export function recordVerification(db: D1Database, kind: (typeof api.VERIFICATION_KINDS)[number], verification: CompanyVerification, now: number): D1PreparedStatement {
  const { report } = verification;
  return db.prepare(
    `INSERT INTO ledger_verifications (org_id, kind, local_date, ok, ledger_seq, ledger_head_hash, checks, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(report.orgId, kind, verification.localDate, report.ok ? 1 : 0, report.ledgerSeq, report.ledgerHeadHash, JSON.stringify(report.checks), now);
}

import { attestedBy } from "../ledger/commands/mark-executed.ts";
import { stateAt, type LoadedLedger } from "../read/ledger.ts";
import { api, engine } from "#shared";
import { insertAudit, type AuditEntry } from "../audit.ts";
import { sha256Hex } from "../crypto.ts";
import { freezeStatements } from "../documents/freeze.ts";
import { DocumentStore } from "../documents/store.ts";
import type { DocumentKind, DocumentLinkRow, DocumentRow } from "../documents/types.ts";
import { bytesToHex } from "../encoding.ts";
import { log } from "../http.ts";
import { prepareNotification } from "../notifications/queue.ts";
import { mailOrganization, securityDisplayId } from "../notifications/templates.ts";
import { userActorLabels } from "../read/context.ts";
import { orgSettings } from "../read/org.ts";
import { parseBoxes, type Box } from "./boxes.ts";
import { EsignError, type EsignAuditEvent, type EsignClient, type EsignTask } from "./client.ts";
import { extractPages } from "./pdf.ts";
import type { PacketDocumentRow } from "./templates.ts";

// Cap Table's side of an Esign envelope (docs/architecture.md, E-signature): the rows it keeps, how they read, and how
// an envelope is brought up to date from Esign, on the tick or by "Check now". A completed envelope's signed PDF (with
// Esign's certificate of completion after it) becomes a document linked to the security as evidence, and so do each of
// its packet's documents' signed pages; its signature requests become SIGNED with that evidence. The grant is then marked
// executed by the system (execute.ts).

export type EsignParty = api.EsignParty;

/** What Esign last said about one signer, in signing order. Never an e-mail address. */
export interface TaskRecord {
  party: EsignParty;
  taskId: string;
  status: api.EsignTaskStatus;
  expiresAt: number | null;
  openedAt: number | null;
  signedAt: number | null;
}

export interface EnvelopeRow {
  id: string;
  org_id: string;
  security_id: string;
  envelope_id: string;
  template_id: string;
  document_id: string;
  parties: "holder" | "company" | "holder,company";
  company_signatory_id: string | null;
  status: api.EsignEnvelopeStatus;
  tasks: string;
  expires_on: string;
  requested_by: string;
  sent_at: number;
  checked_at: number | null;
  check_error: string | null;
  finished_at: number | null;
  signed_document_id: string | null;
  certificate_sha256: string | null;
  resolution_note: string | null;
  version: number;
}

interface SignerRow {
  id: string;
  esign_envelope_id: string;
  signer_role: string;
  signer_name: string | null;
  signer_email: string | null;
}

export const ROLE_OF_PARTY: Record<EsignParty, "HOLDER" | "COMPANY_SIGNATORY"> = { holder: "HOLDER", company: "COMPANY_SIGNATORY" };
const PARTY_OF_ROLE: Record<string, EsignParty> = { HOLDER: "holder", COMPANY_SIGNATORY: "company" };
const OPEN = "('IN_PROGRESS', 'FINALIZING')";

/** When a packet was prepared: the ledger head its batch asserted, kept with its audit row, and its time. */
export interface PreparedAt { seq: number | null; at: number }

export async function preparedAt(db: D1Database, orgId: string, packet: { id: string; created_at: number }): Promise<PreparedAt> {
  const row = await db.prepare(
    "SELECT json_extract(details, '$.ledgerSeq') AS seq FROM audit_events WHERE target_id = ? AND org_id = ? AND action = 'esign.packet_prepared' ORDER BY id LIMIT 1",
  ).bind(packet.id, orgId).first<{ seq: unknown }>();
  return { seq: typeof row?.seq === "number" ? row.seq : null, at: packet.created_at };
}

/**
 * Whoever the grant waits for now but didn't when the packet was prepared, as the ledger knew it then: a signature
 * recorded by hand was reversed meanwhile. An agreement prepared before that never asked them, and nobody was told
 * they'd be left out. A ledger entry carries the time its request started, so a reversal under way while the packet was
 * prepared looks older than the packet: the ledger head the packet was prepared at decides, and only a packet that
 * didn't keep it goes by its time.
 */
export function newlyAwaited(ledger: LoadedLedger, input: { securityId: string; since: PreparedAt; today: string }): EsignParty[] {
  const known = input.since.seq
    ?? ledger.transactions.reduce((seq, tx) => ((ledger.txMeta.get(tx.id)?.recordedAt ?? 0) <= input.since.at ? Math.max(seq, tx.seq) : seq), 0);
  const waitsFor = (asKnownAt: number | null) => {
    const status = stateAt(ledger, { asOf: input.today, asKnownAt }).securities.get(input.securityId)?.executionStatus;
    return api.ESIGN_PARTIES.filter((party) => status === "pending_both" || status === `pending_${party}`);
  };
  const then = waitsFor(known);
  return waitsFor(null).filter((party) => !then.includes(party));
}

export function partiesOf(row: Pick<EnvelopeRow, "parties">): EsignParty[] {
  return row.parties.split(",") as EsignParty[];
}

export function tasksOf(row: Pick<EnvelopeRow, "tasks">): TaskRecord[] {
  try {
    const value = JSON.parse(row.tasks) as unknown;
    return Array.isArray(value) ? value as TaskRecord[] : [];
  } catch {
    return [];
  }
}

/** A UUID that follows from `seed`: the same request makes the same record, and finds what it made in Esign. */
export async function uuidFromSeed(seed: string): Promise<string> {
  const hex = await sha256Hex(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function localDate(timezone: string, at: number): string {
  try {
    return engine.orgToday(timezone, at);
  } catch {
    return engine.orgToday("UTC", at);
  }
}

/** The instant a local date ends in a time zone: one second before the next local midnight. */
export function endOfLocalDay(timezone: string, date: string): number {
  const next = engine.addDays(date, 1);
  const utcMidnight = Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5, 7)) - 1, Number(next.slice(8, 10)));
  // The next local midnight is within ±14 hours of the UTC one; offsets come in quarter hours.
  let midnight = utcMidnight + 14 * 3_600_000;
  for (let t = utcMidnight - 14 * 3_600_000; t <= utcMidnight + 14 * 3_600_000; t += 900_000) {
    if (localDate(timezone, t) === next) {
      midnight = t;
      break;
    }
  }
  return midnight - 1000;
}

/**
 * What Mark executed records with the signed copy, or null when the copy doesn't bear the signature the security still
 * waits for (a holder-only copy once the holder's signature is recorded), or nothing is pending.
 */
export function signedWith(row: Pick<EnvelopeRow, "status" | "parties">, executionStatus: string | null): api.MarkExecutedSigned | null {
  if (row.status !== "COMPLETED") return null;
  const parties = partiesOf(row);
  if (executionStatus === "pending_both") return parties.length === 1 ? parties[0]! : "both";
  if (executionStatus === "pending_holder") return parties.includes("holder") ? "both" : null;
  if (executionStatus === "pending_company") return parties.includes("company") ? "both" : null;
  return null;
}

export async function envelopeRow(db: D1Database, orgId: string, id: string): Promise<EnvelopeRow | null> {
  return db.prepare("SELECT * FROM esign_envelopes WHERE org_id = ? AND id = ?").bind(orgId, id).first<EnvelopeRow>();
}

/** The open envelope of a security, if it has one. */
export async function openEnvelopeOf(db: D1Database, orgId: string, securityId: string): Promise<{ id: string } | null> {
  return db.prepare(`SELECT id FROM esign_envelopes WHERE org_id = ? AND security_id = ? AND status IN ${OPEN}`).bind(orgId, securityId).first<{ id: string }>();
}

/** The addresses at which the company has seen a member who hasn't left: as staff, or as a holder who visited. */
export async function seenAddresses(db: D1Database, orgId: string): Promise<Set<string>> {
  const { results } = await db.prepare(
    `SELECT lower(email) AS email FROM portal_visits WHERE org_id = ?1 AND left_at IS NULL
     UNION SELECT lower(email) FROM seen_members WHERE org_id = ?1 AND email IS NOT NULL AND left_at IS NULL`,
  ).bind(orgId).all<{ email: string }>();
  return new Set(results.map((row) => row.email));
}

/** The newest e-mail of each link: a resend replaces a failed one under `resend:<its id>`. */
async function latestLinkMail(db: D1Database, orgId: string, envelopeIds: readonly string[], firstIds: ReadonlyMap<string, string>) {
  const { results } = await db.prepare(
    `SELECT id, dedupe_key, status, sent_at FROM notifications
     WHERE org_id = ? AND type = 'esign.signing_link' AND related_type = 'esign_envelope' AND related_id IN (SELECT value FROM json_each(?))`,
  ).bind(orgId, JSON.stringify(envelopeIds)).all<{ id: string; dedupe_key: string; status: string; sent_at: number | null }>();
  const byId = new Map(results.map((row) => [row.id, row]));
  const resentAs = new Map(results.flatMap((row) => (row.dedupe_key.startsWith("resend:") ? [[row.dedupe_key.slice("resend:".length), row] as const] : [])));
  const latest = new Map<string, (typeof results)[number]>();
  for (const [key, id] of firstIds) {
    let row = byId.get(id);
    const seen = new Set<string>();
    while (row && resentAs.has(row.id) && !seen.has(row.id)) {
      seen.add(row.id);
      row = resentAs.get(row.id);
    }
    if (row) latest.set(key, row);
  }
  return latest;
}

/** A packet's documents as an envelope lists them: named, where each starts, and whether it carries boxes. */
export async function envelopeDocumentsJson(db: D1Database, orgId: string, docs: readonly PacketDocumentRow[], boxes: readonly Box[]): Promise<api.EsignEnvelopeDocument[]> {
  if (docs.length === 0) return [];
  const names = new Map((await db.prepare("SELECT id, filename FROM documents WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))")
    .bind(orgId, JSON.stringify(docs.map((doc) => doc.document_id))).all<{ id: string; filename: string }>()).results.map((doc) => [doc.id, doc.filename]));
  return docs.map((doc) => ({
    documentId: doc.document_id,
    filename: names.get(doc.document_id) ?? "Document",
    firstPage: doc.first_page,
    pageCount: doc.page_count,
    // Signed in its boxes: a signer's box is on its pages (a pre-filled one only shows values).
    boxed: boxes.some((box) => box.party !== null && box.page >= doc.first_page && box.page < doc.first_page + doc.page_count),
    signedDocumentId: doc.signed_document_id,
  }));
}

/** Envelopes as the API returns them, with each security's execution status as the ledger has it now. */
export async function envelopesJson(
  db: D1Database,
  orgId: string,
  rows: readonly EnvelopeRow[],
  input: { pii: boolean; executionStatus: (securityId: string) => string | null },
): Promise<api.EsignEnvelope[]> {
  if (rows.length === 0) return [];
  const ids = JSON.stringify(rows.map((row) => row.id));
  const [signers, links, packets, executions, seen] = await Promise.all([
    db.prepare(
      `SELECT id, esign_envelope_id, signer_role, signer_name, signer_email FROM signature_requests
       WHERE org_id = ? AND esign_envelope_id IN (SELECT value FROM json_each(?))`,
    ).bind(orgId, ids).all<SignerRow>(),
    db.prepare("SELECT signature_request_id, notification_id FROM esign_signing_links WHERE org_id = ? AND esign_envelope_id IN (SELECT value FROM json_each(?))")
      .bind(orgId, ids).all<{ signature_request_id: string; notification_id: string }>(),
    db.prepare("SELECT id, esign_envelope_id, fields, sent_via FROM esign_packets WHERE org_id = ? AND esign_envelope_id IN (SELECT value FROM json_each(?))")
      .bind(orgId, ids).all<{ id: string; esign_envelope_id: string; fields: string; sent_via: "browser" | "ai_app" }>(),
    db.prepare(
      `SELECT x.*, json_extract(t.payload, '$.attestation') AS attestation FROM esign_executions x
       LEFT JOIN transactions t ON t.org_id = x.org_id AND t.id = x.transaction_id
       WHERE x.org_id = ? AND x.esign_envelope_id IN (SELECT value FROM json_each(?))`,
    ).bind(orgId, ids).all<{ attestation: string | null; esign_envelope_id: string; status: "executed" | "refused"; transaction_id: string | null; refusal_code: string | null; refusal_message: string | null; recorded_at: number }>(),
    seenAddresses(db, orgId),
  ]);
  const labels = await userActorLabels(db, rows.map((row) => row.requested_by), input.pii);
  const mail = await latestLinkMail(db, orgId, rows.map((row) => row.id), new Map(links.results.map((link) => [link.signature_request_id, link.notification_id])));
  const linkOf = (requestId: string): { status: api.EsignSigner["linkStatus"]; sentAt: number | null } | null => {
    const row = mail.get(requestId);
    if (!row) return null;
    const status = row.status === "sent" ? "sent" : row.status === "held" ? "held" : row.status === "failed" || row.status === "cancelled" ? "failed" : "queued";
    return { status, sentAt: row.status === "sent" ? row.sent_at : null };
  };
  const packetDocs = packets.results.length === 0 ? [] : (await db.prepare(
    "SELECT * FROM esign_packet_documents WHERE org_id = ? AND packet_id IN (SELECT value FROM json_each(?)) ORDER BY position",
  ).bind(orgId, JSON.stringify(packets.results.map((packet) => packet.id))).all<PacketDocumentRow>()).results;
  const packetOf = new Map(packets.results.map((packet) => [packet.esign_envelope_id, packet]));
  const executionOf = new Map(executions.results.map((row) => [row.esign_envelope_id, row]));
  const out: api.EsignEnvelope[] = [];
  for (const row of rows) {
    const packet = packetOf.get(row.id);
    const documents = packet
      ? await envelopeDocumentsJson(db, orgId, packetDocs.filter((doc) => doc.packet_id === packet.id), parseBoxes(packet.fields))
      : [];
    const tasks = tasksOf(row);
    const byParty = new Map(signers.results.filter((signer) => signer.esign_envelope_id === row.id).map((signer) => [PARTY_OF_ROLE[signer.signer_role], signer]));
    const execution = executionOf.get(row.id);
    out.push(api.esignEnvelopeSchema.parse({
      id: row.id,
      securityId: row.security_id,
      envelopeId: row.envelope_id,
      documentId: row.document_id,
      signing: packet ? "boxes" : "page",
      documents,
      status: row.status,
      signers: partiesOf(row).flatMap((party, index) => {
        const signer = byParty.get(party);
        if (!signer) return [];
        const task = tasks.find((entry) => entry.party === party);
        const link = linkOf(signer.id);
        const email = signer.signer_email ?? "";
        return [{
          party,
          name: signer.signer_name ?? "",
          email,
          status: task?.status ?? (index === 0 ? "ACTIVE" : "PENDING"),
          openedAt: task?.openedAt ?? null,
          signedAt: task?.signedAt ?? null,
          linkStatus: link?.status ?? null,
          linkSentAt: link?.sentAt ?? null,
          member: seen.has(email.toLowerCase()),
          signatureRequestId: signer.id,
        }];
      }),
      expiresOn: row.expires_on,
      sentAt: row.sent_at,
      sentBy: labels.get(row.requested_by) ?? "Unknown",
      sentVia: packet?.sent_via ?? null,
      checkedAt: row.checked_at,
      checkError: row.check_error,
      finishedAt: row.finished_at,
      signedDocumentId: row.signed_document_id,
      signed: signedWith(row, input.executionStatus(row.security_id)),
      execution: execution
        ? {
          status: execution.status,
          at: execution.recorded_at,
          transactionId: execution.transaction_id,
          signed: execution.status === "refused" ? null : attestedBy(execution.attestation),
          refusal: execution.refusal_code === null ? null : { code: execution.refusal_code, message: execution.refusal_message ?? "" },
        }
        : null,
      resolutionNote: row.resolution_note,
      version: row.version,
    }));
  }
  return out;
}

/** The envelopes of a company (or one security), newest first. */
export async function envelopeList(
  db: D1Database,
  orgId: string,
  input: { securityId?: string | undefined; pii: boolean; executionStatus: (securityId: string) => string | null },
): Promise<api.EsignEnvelope[]> {
  const { results } = await db.prepare(
    "SELECT * FROM esign_envelopes WHERE org_id = ?1 AND (?2 IS NULL OR security_id = ?2) ORDER BY sent_at DESC, id DESC LIMIT 500",
  ).bind(orgId, input.securityId ?? null).all<EnvelopeRow>();
  return envelopesJson(db, orgId, results, input);
}

// ---------------------------------------------------------------------------
// The signing request: Esign e-mails no one, so Cap Table tells each signer when their turn comes

/**
 * The statements that record a signer's turn and queue its e-mail through the outbox (the holder-mail hold applies, as to
 * every holder message). One e-mail per envelope and task: a check that finds the turn again queues nothing new.
 */
export async function signingLinkStatements(
  db: D1Database,
  envelope: Pick<EnvelopeRow, "id" | "org_id" | "security_id" | "expires_on">,
  input: { task: TaskRecord; signer: { id: string; email: string; name: string | null }; now: number },
): Promise<{ statements: D1PreparedStatement[]; notificationId: string; held: boolean }> {
  const org = await db.prepare("SELECT display_name, settings FROM orgs WHERE id = ?").bind(envelope.org_id).first<{ display_name: string; settings: string }>();
  const security = await db.prepare("SELECT display_id FROM securities WHERE org_id = ? AND id = ?").bind(envelope.org_id, envelope.security_id).first<{ display_id: string }>();
  const agreement = securityDisplayId.safeParse(security?.display_id);
  const notification = prepareNotification(db, input.now, {
    orgId: envelope.org_id,
    type: "esign.signing_link",
    toEmail: input.signer.email,
    toName: input.signer.name,
    params: {
      organization: mailOrganization(org?.display_name ?? ""),
      ...(agreement.success ? { agreement: agreement.data } : {}),
      signBy: envelope.expires_on,
    },
    dedupeKey: `esign-link:${envelope.id}:${input.task.taskId}`,
    relatedType: "esign_envelope",
    relatedId: envelope.id,
  });
  return {
    notificationId: notification.id,
    // Held by the holder-mail hold, as the outbox row decides.
    held: org ? orgSettings(org.settings).notifications.hold : true,
    statements: [
      db.prepare(
        `INSERT INTO esign_signing_links (org_id, signature_request_id, esign_envelope_id, task_id, notification_id, sent_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).bind(envelope.org_id, input.signer.id, envelope.id, input.task.taskId, notification.id, input.now),
      notification.statement,
    ],
  };
}

/** Signing requests for the active signers who have none yet: their turn has come since the last check. */
async function dueLinks(db: D1Database, row: EnvelopeRow, tasks: readonly TaskRecord[], now: number): Promise<{ statements: D1PreparedStatement[]; notificationIds: string[] }> {
  const statements: D1PreparedStatement[] = [];
  const notificationIds: string[] = [];
  const org = await db.prepare("SELECT status FROM orgs WHERE id = ?").bind(row.org_id).first<{ status: string }>();
  if (org?.status !== "active") return { statements, notificationIds };
  for (const task of tasks.filter((entry) => entry.status === "ACTIVE")) {
    const signer = await db.prepare(
      `SELECT s.id, s.signer_email AS email, s.signer_name AS name FROM signature_requests s
       WHERE s.org_id = ? AND s.esign_envelope_id = ? AND s.signer_role = ? AND s.status = 'PENDING'
         AND NOT EXISTS (SELECT 1 FROM esign_signing_links l WHERE l.org_id = s.org_id AND l.signature_request_id = s.id)`,
    ).bind(row.org_id, row.id, ROLE_OF_PARTY[task.party]).first<{ id: string; email: string | null; name: string | null }>();
    if (!signer?.email) continue;
    const link = await signingLinkStatements(db, row, { task, signer: { id: signer.id, email: signer.email, name: signer.name }, now });
    statements.push(...link.statements);
    notificationIds.push(link.notificationId);
  }
  return { statements, notificationIds };
}

// ---------------------------------------------------------------------------
// Bringing an envelope up to date

export interface SyncActor {
  kind: "user" | "system";
  userId: string | null;
  email: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export type SyncOutcome = "unchanged" | "updated" | "completed" | "cancelled" | "failed" | "raced";

const ms = (iso: string | undefined): number | null => {
  if (iso === undefined) return null;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : null;
};

/** Esign's tasks as Cap Table keeps them, with each signer's signing time from the audit trail. */
function taskRecords(row: EnvelopeRow, tasks: readonly EsignTask[], audit: readonly EsignAuditEvent[]): TaskRecord[] {
  const known = new Set<string>(api.ESIGN_PARTIES);
  return tasks.filter((task) => known.has(task.role)).map((task) => {
    const signed = audit.filter((event) => event.type === "SIGNED" && event.recipient?.role === task.role).map((event) => ms(event.at)).find((at) => at !== null) ?? null;
    const previous = tasksOf(row).find((entry) => entry.party === task.role);
    return {
      party: task.role as EsignParty,
      taskId: task.id,
      status: task.status,
      expiresAt: ms(task.expiresAt),
      openedAt: ms(task.openedAt),
      signedAt: signed ?? previous?.signedAt ?? null,
    };
  });
}

function auditEntry(row: EnvelopeRow, actor: SyncActor, now: number, action: string, details: Record<string, unknown>): AuditEntry {
  return {
    occurredAt: now,
    orgId: row.org_id,
    actorKind: actor.kind,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    authMethod: actor.kind === "user" ? "console" : null,
    action,
    targetType: "esign_envelope",
    targetId: row.id,
    result: "success",
    ip: actor.ip ?? null,
    userAgent: actor.userAgent ?? null,
    details: { envelopeId: row.envelope_id, securityId: row.security_id, ...details },
  };
}

type EnvelopeChange = Partial<Pick<EnvelopeRow, "status" | "tasks" | "checked_at" | "check_error" | "finished_at" | "signed_document_id" | "certificate_sha256" | "resolution_note">>;

/** The guarded update of an open envelope: it applies only to the version that was read, so the slower writer loses. */
function envelopeUpdate(db: D1Database, row: EnvelopeRow, set: EnvelopeChange): D1PreparedStatement {
  const entries = Object.entries(set);
  return db.prepare(
    `UPDATE esign_envelopes SET ${entries.map(([column]) => `${column} = ?`).join(", ")}, version = version + 1
     WHERE org_id = ? AND id = ? AND version = ?`,
  ).bind(...entries.map(([, value]) => value ?? null), row.org_id, row.id, row.version);
}

/** Asserts the update just before it changed a row: a concurrent writer that moved the version aborts the batch. */
const changedOne = (db: D1Database) => db.prepare("INSERT INTO batch_assertions (ok) VALUES (changes() = 1)");

/** A batch another writer beat: its version guard, its assertion or the signed copy's id was taken first. */
export function raced(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /batch assertion failed|stale version|a finished esign envelope is final|UNIQUE constraint failed: (documents|document_links|document_blobs)\./.test(message);
}

async function recordCheckError(db: D1Database, row: EnvelopeRow, now: number, code: string): Promise<void> {
  try {
    await envelopeUpdate(db, row, { checked_at: now, check_error: code.slice(0, 200) }).run();
  } catch (error) {
    log("esign_check_error_not_recorded", { envelope: row.id, message: (error as Error).message });
  }
}

/** Cancels an envelope's pending signature requests, with the note and the envelope's final status as evidence. */
async function cancelRequests(db: D1Database, row: EnvelopeRow, status: string, note: string, now: number, resolvedBy: string | null): Promise<D1PreparedStatement> {
  const evidence = JSON.stringify({ envelopeId: row.envelope_id, status });
  return db.prepare(
    `UPDATE signature_requests SET status = 'CANCELLED', method = 'esign', evidence = ?, evidence_sha256 = ?, resolution_note = ?,
       resolved_at = ?, resolved_by = ?, updated_at = ?, version = version + 1
     WHERE org_id = ? AND esign_envelope_id = ? AND status = 'PENDING'`,
  ).bind(evidence, await sha256Hex(evidence), note, now, resolvedBy, now, row.org_id, row.id);
}

/** The statements that close an envelope as voided, declined or expired. */
export async function closeStatements(
  db: D1Database,
  row: EnvelopeRow,
  input: { status: "VOIDED" | "DECLINED" | "EXPIRED"; note: string; tasks: TaskRecord[]; now: number; actor: SyncActor },
): Promise<D1PreparedStatement[]> {
  const note = input.note.slice(0, 600);
  return [
    envelopeUpdate(db, row, {
      status: input.status, tasks: JSON.stringify(input.tasks), finished_at: input.now, resolution_note: note, checked_at: input.now, check_error: null,
    }),
    changedOne(db),
    await cancelRequests(db, row, input.status, note, input.now, input.actor.kind === "user" ? input.actor.userId : null),
    insertAudit(db, auditEntry(row, input.actor, input.now, `esign.envelope_${input.status.toLowerCase()}`, { status: input.status })),
  ];
}

const DEFAULT_VISIBLE_KINDS = new Set<string>(["GRANT_AGREEMENT", "STOCK_PURCHASE_AGREEMENT"]);

/**
 * The signed copy as a Cap Table document: its bytes staged first (a retry stages them again, under the same id), then
 * the document, its bytes and its evidence link to the security written in the envelope's batch, visible to the holder
 * as an uploaded agreement would be, and frozen with that link: a signed copy's details are final from the start.
 */
async function signedDocumentStatements(
  db: D1Database,
  row: EnvelopeRow,
  input: { pdf: Uint8Array; now: number; displayId: string; kind: DocumentKind; consoleOrganizationId: string; part?: { position: number; filename: string } },
): Promise<{ documentId: string; sha256: string; statements: D1PreparedStatement[] }> {
  const part = input.part;
  const documentId = await uuidFromSeed(part ? `esign-signed:${row.org_id}:${row.id}:${part.position}` : `esign-signed:${row.org_id}:${row.id}`);
  const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(input.pdf))));
  const store = new DocumentStore(db);
  await db.prepare("DELETE FROM document_upload_chunks WHERE org_id = ? AND document_id = ?").bind(row.org_id, documentId).run();
  await store.stage(input.consoleOrganizationId, row.org_id, documentId, input.pdf, input.now);
  // A control character or a path separator in a file name becomes a dash.
  const safe = (text: string) => Array.from(text, (char) => (char.charCodeAt(0) < 0x20 || char === "/" || char === "\\" ? "-" : char)).join("");
  const filename = (part
    ? `${safe(part.filename.replace(/\.pdf$/i, ""))} (signed).pdf`
    : `${safe(input.displayId)} agreement signed in Esign.pdf`).slice(0, 255);
  const description = part
    ? `Signed through Esign (envelope ${row.envelope_id}): this document's pages as signed. The whole signed packet, with Esign's certificate of completion, is kept with the grant too.`
    : `Signed through Esign (envelope ${row.envelope_id}): the signed agreement followed by Esign's certificate of completion.`;
  const linkId = await uuidFromSeed(part ? `esign-signed-link:${row.org_id}:${row.id}:${part.position}` : `esign-signed-link:${row.org_id}:${row.id}`);
  const visible = DEFAULT_VISIBLE_KINDS.has(input.kind) ? 1 : 0;
  const document: DocumentRow = {
    id: documentId, org_id: row.org_id, filename, content_type: "application/pdf", byte_size: input.pdf.byteLength, sha256,
    kind: input.kind, source: "generated", holder_visible: visible, holder_published_at: null, holder_published_by: null,
    collection_id: null, version_label: null, supersedes_document_id: null, description, source_created_at: null,
    uploaded_by: null, created_at: input.now, updated_at: input.now, archived_at: null, version: 1, pulley_id: null,
    frozen_at: null, frozen_manifest_sha256: null, import_batch_id: null,
  };
  const link: DocumentLinkRow = {
    id: linkId, role: "EVIDENCE", security_id: row.security_id, stakeholder_id: null, stock_plan_id: null, stock_class_id: null,
    valuation_id: null, exercise_request_id: null, transaction_id: null, created_by: null, created_at: input.now,
    revoked_at: null, revoke_reason: null,
  };
  const freeze = await freezeStatements(db, document, [link], [], input.now);
  return {
    documentId,
    sha256,
    statements: [
      db.prepare(
        `INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, holder_visible, description, created_at, updated_at)
         VALUES (?, ?, ?, 'application/pdf', ?, ?, ?, 'generated', ?, ?, ?, ?)`,
      ).bind(documentId, row.org_id, filename, input.pdf.byteLength, sha256, input.kind, visible, description, input.now, input.now),
      ...store.finalizeStatements(input.consoleOrganizationId, row.org_id, documentId, input.pdf.byteLength, input.now),
      db.prepare(
        "INSERT INTO document_links (id, org_id, document_id, role, security_id, created_by, created_at) VALUES (?, ?, ?, 'EVIDENCE', ?, NULL, ?)",
      ).bind(linkId, row.org_id, documentId, row.security_id, input.now),
      ...freeze.statements,
    ],
  };
}

export interface SyncDeps {
  db: D1Database;
  client: EsignClient;
  /** Only Esign's managed seal is accepted, except from a local Esign (a loopback http origin), whose seals are local. */
  localEsign: boolean;
  now: number;
  actor: SyncActor;
}

/**
 * Brings one envelope up to date from Esign. Open: its signers' progress, and a signing request to whoever's turn came.
 * Completed: the signed copy is stored and its signature requests signed. Voided, declined or expired in Esign: its
 * requests are cancelled. A failed read is recorded on the envelope and reported, never thrown.
 */
export async function syncEnvelope(deps: SyncDeps, row: EnvelopeRow): Promise<{ outcome: SyncOutcome; error: string | null; notificationIds: string[] }> {
  const { db, client, now, actor } = deps;
  if (!api.isOpenEsignStatus(row.status)) return { outcome: "unchanged", error: null, notificationIds: [] };
  try {
    const state = await client.envelope(row.envelope_id);
    const finished = !api.isOpenEsignStatus(state.status);
    const audit = finished || state.tasks.some((task) => task.status === "SIGNED") ? await client.audit(row.envelope_id) : [];
    const tasks = taskRecords(row, state.tasks, audit);
    if (state.status === "COMPLETED") {
      const org = await db.prepare("SELECT console_organization_id FROM orgs WHERE id = ?").bind(row.org_id).first<{ console_organization_id: string }>();
      const security = await db.prepare("SELECT display_id FROM securities WHERE org_id = ? AND id = ?").bind(row.org_id, row.security_id).first<{ display_id: string }>();
      const source = await db.prepare("SELECT kind FROM documents WHERE org_id = ? AND id = ?").bind(row.org_id, row.document_id).first<{ kind: DocumentKind }>();
      const certificate = await client.certificate(row.envelope_id);
      if (!deps.localEsign && certificate.mode !== "KEY_TSA") {
        await recordCheckError(db, row, now, "certificate_not_sealed");
        return { outcome: "failed", error: "certificate_not_sealed", notificationIds: [] };
      }
      // Esign records its SIGNED audit event best-effort; its certificate's verified signatures carry the consent time.
      // Without either, a signature's date is unknown: it is never the time of this check.
      const signedTasks = tasks.map((task) => ({ ...task, signedAt: task.signedAt ?? certificate.consentedAt[task.taskId] ?? null }));
      if (signedTasks.some((task) => task.signedAt === null)) {
        await recordCheckError(db, row, now, "signature_time_missing");
        return { outcome: "failed", error: "signature_time_missing", notificationIds: [] };
      }
      const pdf = await client.deliveryPdf(row.envelope_id);
      const certificateSha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(certificate.bytes))));
      const displayId = security?.display_id ?? "Security";
      const consoleOrganizationId = org?.console_organization_id ?? row.org_id;
      const signedDocument = await signedDocumentStatements(db, row, { pdf, now, displayId, kind: source?.kind ?? "GRANT_AGREEMENT", consoleOrganizationId });
      // A packet's documents: each one's pages cut from the signed copy (its signed pages come first, in the packet's
      // order, then Esign's certificate), as a document of its own.
      const parts: D1PreparedStatement[] = [];
      const packet = await db.prepare("SELECT id FROM esign_packets WHERE org_id = ? AND esign_envelope_id = ?").bind(row.org_id, row.id).first<{ id: string }>();
      const docs = packet
        ? (await db.prepare("SELECT * FROM esign_packet_documents WHERE org_id = ? AND packet_id = ? ORDER BY position").bind(row.org_id, packet.id).all<PacketDocumentRow>()).results
        : [];
      for (const doc of docs) {
        const original = await db.prepare("SELECT filename, kind FROM documents WHERE org_id = ? AND id = ?").bind(row.org_id, doc.document_id).first<{ filename: string; kind: DocumentKind }>();
        const signedPart = await signedDocumentStatements(db, row, {
          pdf: await extractPages(pdf, doc.first_page, doc.page_count), now, displayId, consoleOrganizationId,
          kind: original?.kind ?? "GRANT_AGREEMENT", part: { position: doc.position, filename: original?.filename ?? "Document" },
        });
        parts.push(...signedPart.statements, db.prepare(
          "UPDATE esign_packet_documents SET signed_document_id = ? WHERE org_id = ? AND packet_id = ? AND position = ? AND signed_document_id IS NULL",
        ).bind(signedPart.documentId, row.org_id, doc.packet_id, doc.position));
      }
      const signs: D1PreparedStatement[] = [];
      for (const task of signedTasks) {
        const evidence = JSON.stringify({
          envelopeId: row.envelope_id, taskId: task.taskId, documentId: signedDocument.documentId, documentSha256: signedDocument.sha256,
          certificateSha256, sealMode: certificate.mode,
        });
        signs.push(db.prepare(
          `UPDATE signature_requests SET status = 'SIGNED', method = 'esign', signed_at = ?, evidence = ?, evidence_sha256 = ?, resolved_at = ?,
             updated_at = ?, version = version + 1
           WHERE org_id = ? AND esign_envelope_id = ? AND status = 'PENDING' AND signer_role = ?`,
        ).bind(task.signedAt!, evidence, await sha256Hex(evidence), now, now, row.org_id, row.id, ROLE_OF_PARTY[task.party]));
      }
      await db.batch([
        ...signedDocument.statements,
        ...parts,
        envelopeUpdate(db, row, {
          status: "COMPLETED", tasks: JSON.stringify(signedTasks), finished_at: now, signed_document_id: signedDocument.documentId,
          certificate_sha256: certificateSha256, checked_at: now, check_error: null,
        }),
        changedOne(db),
        ...signs,
        insertAudit(db, auditEntry(row, actor, now, "esign.envelope_completed", {
          signedDocumentId: signedDocument.documentId, summary: `${displayId}: signed in Esign`,
        })),
      ]);
      return { outcome: "completed", error: null, notificationIds: [] };
    }
    if (finished) {
      const status = state.status as "VOIDED" | "DECLINED" | "EXPIRED";
      const declined = audit.find((event) => event.type === "DECLINED");
      const reason = typeof declined?.detail?.reason === "string" ? declined.detail.reason.trim() : "";
      const note = status === "DECLINED"
        ? `Declined in Esign${reason ? `: ${reason}` : ""}`
        : status === "EXPIRED" ? "The sign-by date passed in Esign before everyone signed" : "Voided in Esign";
      await db.batch(await closeStatements(db, row, { status, note, tasks, now, actor }));
      return { outcome: "cancelled", error: null, notificationIds: [] };
    }
    const changed = state.status !== row.status || JSON.stringify(tasks) !== JSON.stringify(tasksOf(row));
    const links = await dueLinks(db, row, tasks, now);
    await db.batch([
      envelopeUpdate(db, row, { status: state.status, tasks: JSON.stringify(tasks), checked_at: now, check_error: null }),
      changedOne(db),
      ...links.statements,
    ]);
    return { outcome: changed ? "updated" : "unchanged", error: null, notificationIds: links.notificationIds };
  } catch (error) {
    if (raced(error)) return { outcome: "raced", error: null, notificationIds: [] };
    const code = error instanceof EsignError ? `${error.code}${error.status ? ` (${error.status})` : ""}` : "sync_failed";
    log("esign_sync_failed", { envelope: row.id, code, message: (error as Error).message });
    await recordCheckError(db, row, now, code);
    return { outcome: "failed", error: code, notificationIds: [] };
  }
}

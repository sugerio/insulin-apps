import { api } from "#shared";
import type { AppConfig } from "../config.ts";
import { companyFreeze, notFrozenSql } from "../access/freeze.ts";
import { ApiError, log } from "../http.ts";
import { currentState } from "../ledger/commands/common.ts";
import { planMarkExecuted, type MarkExecutedFields } from "../ledger/commands/mark-executed.ts";
import { loadCommandContext, runCommand } from "../ledger/run.ts";
import type { Actor } from "../ledger/types.ts";
import { orgLocalDate } from "../read/org.ts";
import { partiesOf, signedWith, tasksOf, type EnvelopeRow } from "./envelopes.ts";

// Marking a grant executed once its packet is signed (docs/architecture.md, E-signature). A packet envelope Esign
// completed bears every signature the grant waited for, in the boxes placed for them, under Esign's sealed certificate:
// the system records mark-executed with the signed copy, each signer's date as Esign recorded it, and the attestation
// that the copy bears both signatures. What the ledger refuses (the grant was cancelled, reversed or marked executed by
// hand meanwhile, or a date rule) is recorded, and a person marks it executed by hand. An envelope an AI app sent is
// always left to a person, and nothing is executed while the company is frozen.

const ACTOR: Actor = { kind: "system", userId: null, email: null, authMethod: null, receiptActor: "system:esign", fullAccess: false, appAdmin: false };

export type ExecutionOutcome = "executed" | "refused" | "skipped" | "failed";

/** Marks one completed packet envelope's grant executed, once; a failure that may pass is left for the next tick. */
export async function executeSignedEnvelope(db: D1Database, config: AppConfig | null, row: EnvelopeRow, now: number): Promise<ExecutionOutcome> {
  if (row.status !== "COMPLETED" || row.signed_document_id === null) return "skipped";
  const packet = await db.prepare("SELECT id, sent_via FROM esign_packets WHERE org_id = ? AND esign_envelope_id = ?")
    .bind(row.org_id, row.id).first<{ id: string; sent_via: "browser" | "ai_app" }>();
  if (!packet) return "skipped";
  if (await db.prepare("SELECT 1 AS found FROM esign_executions WHERE org_id = ? AND esign_envelope_id = ?").bind(row.org_id, row.id).first()) return "skipped";
  const org = await db.prepare("SELECT timezone, status FROM orgs WHERE id = ?").bind(row.org_id).first<{ timezone: string; status: string }>();
  if (!org || org.status !== "active") return "skipped";
  // A frozen company's grants wait: the tick executes them once the freeze ends.
  if (await companyFreeze(db, row.org_id, now) !== null) return "skipped";

  const record = async (status: "executed" | "refused", fields: { transactionId?: string; code?: string; message?: string }): Promise<void> => {
    await db.prepare(
      `INSERT INTO esign_executions (org_id, esign_envelope_id, status, transaction_id, refusal_code, refusal_message, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    ).bind(row.org_id, row.id, status, fields.transactionId ?? null, fields.code?.slice(0, 80) ?? null, fields.message?.slice(0, 600) ?? null, now).run();
  };

  // Marking a grant executed is what a person attests, which an AI app can't do for them (Mark executed stays in a
  // browser): an envelope an AI app sent is left to a person's Mark executed.
  if (packet.sent_via === "ai_app") {
    await record("refused", { code: "ESIGN_SENT_BY_AI_APP", message: "Sent by an AI app: a person marks it executed (Actions › Mark executed)" });
    return "refused";
  }

  try {
    const ctx = await loadCommandContext({ db, now, config, orgId: row.org_id, actor: ACTOR, source: "system" });
    // Every signer the envelope was sent to, signed with a time: an answer from Esign that leaves one out executes nothing.
    const tasks = tasksOf(row);
    const dates: { holder?: string; company?: string } = {};
    for (const party of partiesOf(row)) {
      const task = tasks.find((entry) => entry.party === party && entry.status === "SIGNED" && entry.signedAt !== null);
      if (!task) {
        await record("refused", { code: "ESIGN_SIGNATURE_MISSING", message: `Esign recorded no signature by the ${party === "holder" ? "holder" : "company signatory"}` });
        return "refused";
      }
      dates[party] = orgLocalDate(org.timezone, task.signedAt!);
    }
    // The envelope must bear every signature the grant waits for now. Its parties were whoever it waited for when it was
    // sent; a signature recorded or reversed by hand since can leave one this envelope never collected.
    const status = currentState(ctx).securities.get(row.security_id)?.executionStatus ?? null;
    if (status?.startsWith("pending") && signedWith(row, status) !== "both") {
      await record("refused", {
        code: "ESIGN_SIGNATURES_CHANGED",
        message: "The grant waits for a signature this envelope didn't collect: its signatures changed since it was sent",
      });
      return "refused";
    }
    // mark-executed's own rules decide the rest: the grant still waiting for signatures, the dates not before its issue
    // date or its current status. Its confirmation is a person's typed display ID, which a system command doesn't ask.
    const body: MarkExecutedFields = {
      securityId: row.security_id,
      signed: "both",
      executedAgreementDocumentId: row.signed_document_id,
      signatureDates: dates,
      attestation: api.MARK_EXECUTED_ATTESTATIONS.both,
      confirmation: "",
      acknowledge: [],
      documentIds: [],
      note: "Signed through Esign by every party it waited for, in the boxes placed for them; recorded by Cap Table on Esign's sealed certificate.",
    } as MarkExecutedFields;
    const outcome = await runCommand(ctx, {
      route: "SYSTEM esign-mark-executed",
      path: `/system/esign/${row.id}`,
      body: { envelopeId: row.id, securityId: row.security_id, signatureDates: dates },
      dryRun: false,
      idempotencyKey: `system:esign-execute:${row.id}`,
      expectedLedgerSeq: null,
      expectedDiffSha256: null,
      acknowledge: [],
      autoAcknowledge: true,
    }, (current) => planMarkExecuted(current, body, { confirm: false }));
    const transactionId = outcome.result.transactions[0]?.id ?? null;
    if (transactionId === null) throw new Error("mark-executed recorded no transaction");
    await record("executed", { transactionId });
    return "executed";
  } catch (error) {
    // The ledger refused it: that won't pass by waiting. Anything else (D1 busy, a lost race) is tried again.
    if (error instanceof ApiError && (error.code === "invariant_violation" || error.code === "validation_failed" || error.code === "not_found")) {
      const violation = error.details?.violations?.[0];
      await record("refused", { code: violation?.code ?? error.code.toUpperCase(), message: violation?.message ?? error.message });
      log("esign_execution_refused", { envelope: row.id, code: violation?.code ?? error.code });
      return "refused";
    }
    log("esign_execution_failed", { envelope: row.id, message: (error as Error).message });
    return "failed";
  }
}

/** The tick's part: completed packet envelopes not yet executed, oldest first, of companies not frozen. */
export async function executeSignedEnvelopes(db: D1Database, config: AppConfig | null, now: number, limit: number, left: () => boolean): Promise<{ executed: number; refused: number; failed: number; cutOff: boolean }> {
  const { results } = await db.prepare(
    `SELECT e.* FROM esign_envelopes e
     JOIN esign_packets p ON p.org_id = e.org_id AND p.esign_envelope_id = e.id
     JOIN orgs o ON o.id = e.org_id AND o.status = 'active' AND ${notFrozenSql("o", String(Math.trunc(now)))}
     WHERE e.status = 'COMPLETED'
       AND NOT EXISTS (SELECT 1 FROM esign_executions x WHERE x.org_id = e.org_id AND x.esign_envelope_id = e.id)
     ORDER BY COALESCE(e.finished_at, 0), e.id LIMIT ?`,
  ).bind(limit).all<EnvelopeRow>();
  const totals = { executed: 0, refused: 0, failed: 0, cutOff: false };
  for (const row of results) {
    if (!left()) return { ...totals, cutOff: true };
    const outcome = await executeSignedEnvelope(db, config, row, now);
    if (outcome === "executed") totals.executed += 1;
    if (outcome === "refused") totals.refused += 1;
    if (outcome === "failed") totals.failed += 1;
  }
  return totals;
}

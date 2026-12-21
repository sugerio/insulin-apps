import type { AppConfig } from "../config.ts";
import { notFrozenSql } from "../access/freeze.ts";
import { esignReadiness, type EsignEnv, type EsignReadiness } from "./connection.ts";
import { syncEnvelope, type EnvelopeRow } from "./envelopes.ts";
import { executeSignedEnvelopes } from "./execute.ts";

// The tick's e-signature job (docs/architecture.md, E-signature): the open envelopes checked longest ago, through each
// company's own client, then the signed packets' grants marked executed. A frozen company's envelopes wait, and so does
// its execution. A signing request this queues goes out with the next tick's outbox sweep.

/** Open envelopes one tick checks with Esign. */
export const ESIGN_ENVELOPES_PER_TICK = 10;
/** Signed envelopes whose grants one tick marks executed. */
export const ESIGN_EXECUTIONS_PER_TICK = 10;

export interface EsignTickContext {
  db: D1Database;
  env: EsignEnv;
  config: AppConfig | null;
  now: () => number;
  left: () => boolean;
}

export async function esignTick(ctx: EsignTickContext): Promise<{ ran: number; cutOff: boolean; failed: boolean }> {
  const { db } = ctx;
  // Only companies whose connection is on: a stopped one's envelopes would take every slot and wait anyway.
  const { results } = await db.prepare(
    `SELECT e.* FROM esign_envelopes e
     JOIN orgs o ON o.id = e.org_id AND o.status = 'active' AND ${notFrozenSql("o", String(Math.trunc(ctx.now())))}
     JOIN esign_connections c ON c.org_id = e.org_id AND c.enabled = 1 AND c.stopped_at IS NULL
     WHERE e.status IN ('IN_PROGRESS', 'FINALIZING')
     ORDER BY COALESCE(e.checked_at, 0), e.id LIMIT ?`,
  ).bind(ESIGN_ENVELOPES_PER_TICK).all<EnvelopeRow>();
  const clients = new Map<string, EsignReadiness>();
  let failed = false;
  let ran = 0;
  for (const row of results) {
    if (!ctx.left()) return { ran, cutOff: true, failed };
    let readiness = clients.get(row.org_id);
    if (!readiness) {
      readiness = await esignReadiness(db, ctx.env, row.org_id, ctx.now);
      clients.set(row.org_id, readiness);
    }
    if (readiness.state !== "ready") continue;
    const result = await syncEnvelope({
      db, client: readiness.client, localEsign: readiness.local, now: ctx.now(), actor: { kind: "system", userId: null, email: null },
    }, row);
    ran += 1;
    if (result.outcome === "failed") failed = true;
  }
  if (!ctx.left()) return { ran, cutOff: true, failed };
  const executed = await executeSignedEnvelopes(db, ctx.config, ctx.now(), ESIGN_EXECUTIONS_PER_TICK, ctx.left);
  return { ran, cutOff: executed.cutOff, failed: failed || executed.failed > 0 };
}

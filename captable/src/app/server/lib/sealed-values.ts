import { api } from "#shared";
import { log } from "./http.ts";
import { adminNotices } from "./notifications/admins.ts";
import { mailOrganization } from "./notifications/templates.ts";
import { orgLocalDate } from "./read/org.ts";
import { open, parseKeyRing, seal } from "./seal.ts";

// The values Cap Table keeps sealed under its credential key (lib/seal.ts; docs/architecture.md, Sealed values): the
// Esign client's secret and its cached token (esign_connections), and holders' tax ids (stakeholder_tax_ids, re-sealed
// by lib/tax/housekeeping.ts). Housekeeping re-seals older values to the ring's
// current version, the System page counts them per version, and a missing or malformed ring alerts the companies whose
// values it can't open.

/** Secrets housekeeping re-seals per tick. */
export const RESEAL_PER_TICK = 20;

/** How many sealed values each key version holds, in every company, and how many secrets the ring can't open. */
export async function sealedValues(db: D1Database, sealKey: string | undefined): Promise<api.SealedValues> {
  const parsed = await parseKeyRing(sealKey);
  const ring = "ring" in parsed ? parsed.ring : null;
  const { results } = await db.prepare(
    `SELECT 'secret' AS kind, secret_key_version AS version, secret_key_fingerprint AS fingerprint FROM esign_connections
     UNION ALL
     SELECT 'token', token_key_version, token_key_fingerprint FROM esign_connections WHERE token_ciphertext IS NOT NULL
     UNION ALL
     SELECT 'tax_id', key_version, key_fingerprint FROM stakeholder_tax_ids`,
  ).all<{ kind: "secret" | "token" | "tax_id"; version: number; fingerprint: string }>();
  const counts = new Map<number, number>();
  let unreadable = 0;
  for (const value of results) {
    counts.set(value.version, (counts.get(value.version) ?? 0) + 1);
    // A token that won't open is only dropped and asked for again; a secret or a tax id has to be entered again.
    if (value.kind !== "token" && ring?.keys.get(value.version)?.fingerprint !== value.fingerprint) unreadable += 1;
  }
  return {
    ring: ring ? "ok" : "problem" in parsed && parsed.problem.reason === "ring_missing" ? "missing" : "invalid",
    currentVersion: ring?.current ?? null,
    byVersion: [...counts].sort(([a], [b]) => a - b).map(([version, count]) => ({ version, count })),
    unreadable,
  };
}

/**
 * Re-seals, a slice per tick, the secrets sealed under an older version of the ring to its current one. A value that
 * won't open is never re-sealed (it stays for an app admin to enter again), and each write applies only while the row
 * still holds what was read, so a secret an admin saved meanwhile is never overwritten. Tokens under an older version
 * are a cache: they are dropped, and the next call to Esign takes a new one.
 */
export async function resealValues(db: D1Database, sealKey: string | undefined, limit = RESEAL_PER_TICK): Promise<{ resealed: number; tokensDropped: number }> {
  const parsed = await parseKeyRing(sealKey);
  if ("problem" in parsed) return { resealed: 0, tokensDropped: 0 };
  const ring = parsed.ring;
  const tokens = await db.prepare(
    `UPDATE esign_connections SET token_ciphertext = NULL, token_key_version = NULL, token_key_fingerprint = NULL, token_expires_at = NULL
     WHERE token_key_version IS NOT NULL AND token_key_version <> ?`,
  ).bind(ring.current).run();
  // Only what an older key of the ring opens: a value whose key is gone would come back every tick.
  const older = [...ring.keys.values()].filter((key) => key.version !== ring.current);
  let resealed = 0;
  if (older.length > 0) {
    const { results } = await db.prepare(
      `SELECT org_id, secret_ciphertext, secret_key_version, secret_key_fingerprint FROM esign_connections
       WHERE ${older.map(() => "(secret_key_version = ? AND secret_key_fingerprint = ?)").join(" OR ")}
       ORDER BY org_id LIMIT ?`,
    ).bind(...older.flatMap((key) => [key.version, key.fingerprint]), limit)
      .all<{ org_id: string; secret_ciphertext: string; secret_key_version: number; secret_key_fingerprint: string }>();
    for (const row of results) {
      let secret: string;
      try {
        secret = await open(ring, "esign-client", row.org_id, {
          ciphertext: row.secret_ciphertext, keyVersion: row.secret_key_version, keyFingerprint: row.secret_key_fingerprint,
        });
      } catch {
        log("reseal_skipped", { orgId: row.org_id, use: "esign-client", keyVersion: row.secret_key_version });
        continue;
      }
      const sealed = await seal(ring, "esign-client", row.org_id, secret);
      const written = await db.prepare(
        `UPDATE esign_connections SET secret_ciphertext = ?, secret_key_version = ?, secret_key_fingerprint = ?
         WHERE org_id = ? AND secret_ciphertext = ? AND secret_key_version = ?`,
      ).bind(sealed.ciphertext, sealed.keyVersion, sealed.keyFingerprint, row.org_id, row.secret_ciphertext, row.secret_key_version).run();
      resealed += written.meta.changes;
    }
  }
  if (resealed > 0 || tokens.meta.changes > 0) log("sealed_values_resealed", { resealed, tokensDropped: tokens.meta.changes, keyVersion: ring.current });
  return { resealed, tokensDropped: tokens.meta.changes };
}

/**
 * A missing or malformed ring opens nothing and seals nothing: each active company that keeps a sealed value hears once
 * a company-local day, through a system alert to its app admins.
 */
export async function alertRingProblem(db: D1Database, sealKey: string | undefined, now: number): Promise<void> {
  const parsed = await parseKeyRing(sealKey);
  if (!("problem" in parsed)) return;
  const { results } = await db.prepare(
    `SELECT o.id, o.display_name, o.timezone FROM orgs o
     WHERE o.status = 'active' AND (EXISTS (SELECT 1 FROM esign_connections e WHERE e.org_id = o.id)
       OR EXISTS (SELECT 1 FROM stakeholder_tax_ids t WHERE t.org_id = o.id))`,
  ).all<{ id: string; display_name: string; timezone: string }>();
  if (results.length === 0) return;
  log("seal_key_problem", { reason: parsed.problem.reason, companies: results.length });
  for (const org of results) {
    const date = orgLocalDate(org.timezone, now);
    const alert = await adminNotices(db, now, org.id, "ops.system_alert", {
      organization: mailOrganization(org.display_name), kind: "seal_key_invalid", date,
    }, `system-alert:seal_key_invalid:${date}`, { type: "esign_connection", id: org.id });
    if (alert.statements.length > 0) await db.batch(alert.statements);
  }
}

import { api } from "#shared";
import { insertAudit } from "../audit.ts";
import { log } from "../http.ts";
import { adminNotices } from "../notifications/admins.ts";
import { mailOrganization } from "../notifications/templates.ts";
import { userActorLabels } from "../read/context.ts";
import { orgLocalDate } from "../read/org.ts";
import { keyRingOf, open, seal, SealError, type KeyRing, type SealedValue } from "../seal.ts";
import { esignClient, EsignError, type EsignClient, type EsignClientConfig, type EsignFetch, type EsignMe, type EsignTokenStore } from "./client.ts";

// A company's connection to Esign (esign_connections; docs/architecture.md, E-signature). The client's secret and its
// current token are sealed under the app's credential key, each with its own use and the company id as associated data,
// and opened only to call Esign. Esign's address and the platform's token endpoint come from the gateway's address the
// deploy gives the app (as the links in Cap Table's mail do), so an admin enters only the client.

export interface EsignEnv {
  /** The mail relay's address on the gateway (`<apex>/__insulin/mail`): its origin is the platform's. */
  SUGER_MAIL_URL?: string;
  /** The fetch Esign and the token endpoint are called with: the gateway's service binding, when the deploy gave one. */
  ESIGN_FETCH?: EsignFetch;
  CAPTABLE_SEAL_KEY?: string;
}

export interface EsignConnectionRow {
  org_id: string;
  client_id: string;
  secret_ciphertext: string;
  secret_key_version: number;
  secret_key_fingerprint: string;
  secret_set_at: number;
  secret_set_by: string;
  esign_organization_id: string | null;
  enabled: number;
  token_ciphertext: string | null;
  token_key_version: number | null;
  token_key_fingerprint: string | null;
  token_expires_at: number | null;
  stopped_at: number | null;
  stopped_reason: string | null;
  last_test_at: number | null;
  last_test_by: string | null;
  last_test_version: number | null;
  last_test_ok: number | null;
  last_test_result: string | null;
  config_version: number;
  created_at: number;
  created_by: string;
  updated_at: number;
  updated_by: string;
}

export async function connectionRow(db: D1Database, orgId: string): Promise<EsignConnectionRow | null> {
  return db.prepare("SELECT * FROM esign_connections WHERE org_id = ?").bind(orgId).first<EsignConnectionRow>();
}

const LOOPBACK = (host: string) => host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost");

/**
 * Where Esign and the platform's token endpoint are: `<apex>/oauth/token` and `esign.<apex>`, from the gateway's
 * address, and Cap Table's own pages (`captable.<apex>`, as in the links of its mail), which frame Esign's editor. Null
 * without an address (the local preview, most tests), or when it isn't https (http only on loopback).
 */
export function esignAddresses(env: EsignEnv): { origin: string; tokenUrl: string; appOrigin: string } | null {
  let url: URL;
  try {
    url = new URL(env.SUGER_MAIL_URL?.trim() ?? "");
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK(url.hostname))) return null;
  return { tokenUrl: `${url.origin}/oauth/token`, origin: `${url.protocol}//esign.${url.host}`, appOrigin: `${url.protocol}//captable.${url.host}` };
}

/**
 * The Esign origin a company's pages may frame (page-policy.ts): only while the connection of the organization's
 * active company is on, enabled and not stopped. Null otherwise, and where the platform gives no address.
 */
export async function esignFrameOrigin(db: D1Database, env: Pick<EsignEnv, "SUGER_MAIL_URL">, consoleOrganizationId: string): Promise<string | null> {
  const addresses = esignAddresses(env);
  if (!addresses) return null;
  const on = await db.prepare(
    `SELECT 1 AS on_ FROM orgs o JOIN esign_connections e ON e.org_id = o.id
     WHERE o.console_organization_id = ? AND o.status = 'active' AND e.enabled = 1 AND e.stopped_at IS NULL`,
  ).bind(consoleOrganizationId).first<{ on_: number }>();
  return on ? addresses.origin : null;
}

const secretOf = (row: EsignConnectionRow): SealedValue => ({
  ciphertext: row.secret_ciphertext, keyVersion: row.secret_key_version, keyFingerprint: row.secret_key_fingerprint,
});

/** The client's secret, opened; or why it can't be (the key ring is missing or malformed, or the value won't open). */
export async function openSecret(env: EsignEnv, row: EsignConnectionRow): Promise<{ secret: string } | { problem: SealError }> {
  try {
    const ring = await keyRingOf(env.CAPTABLE_SEAL_KEY);
    return { secret: await open(ring, "esign-client", row.org_id, secretOf(row)) };
  } catch (error) {
    if (error instanceof SealError) return { problem: error };
    throw error;
  }
}

/**
 * Keeps the token sealed in the connection's row, for the connection's version only: a save meanwhile (a new client or
 * secret) never takes a token of the one before. A token that won't open is dropped and a new one asked for.
 */
function rowTokenStore(db: D1Database, ring: KeyRing, row: EsignConnectionRow, now: () => number): EsignTokenStore {
  const where = "WHERE org_id = ? AND config_version = ?";
  return {
    async read() {
      const current = await db.prepare(`SELECT token_ciphertext, token_key_version, token_key_fingerprint, token_expires_at FROM esign_connections ${where}`)
        .bind(row.org_id, row.config_version).first<Pick<EsignConnectionRow, "token_ciphertext" | "token_key_version" | "token_key_fingerprint" | "token_expires_at">>();
      if (!current?.token_ciphertext || current.token_key_version === null || current.token_key_fingerprint === null) return null;
      if ((current.token_expires_at ?? 0) <= now()) return null;
      try {
        return await open(ring, "esign-token", row.org_id, {
          ciphertext: current.token_ciphertext, keyVersion: current.token_key_version, keyFingerprint: current.token_key_fingerprint,
        });
      } catch {
        return null;
      }
    },
    async write(token, expiresAt) {
      const sealed = await seal(ring, "esign-token", row.org_id, token);
      await db.prepare(`UPDATE esign_connections SET token_ciphertext = ?, token_key_version = ?, token_key_fingerprint = ?, token_expires_at = ? ${where}`)
        .bind(sealed.ciphertext, sealed.keyVersion, sealed.keyFingerprint, expiresAt, row.org_id, row.config_version).run();
    },
    async drop() {
      await db.prepare(`UPDATE esign_connections SET token_ciphertext = NULL, token_key_version = NULL, token_key_fingerprint = NULL, token_expires_at = NULL ${where}`)
        .bind(row.org_id, row.config_version).run();
    },
    async refused(_status, code) {
      await stopConnection(db, row.org_id, row.config_version, now(), code);
    },
  };
}

/**
 * Stops the connection after the platform refused its client: nothing is sent until an app admin saves the client
 * again or a test passes. Once per stop: the app admins seen get a system alert, and the audit log says so.
 */
export async function stopConnection(db: D1Database, orgId: string, version: number, now: number, code: string): Promise<void> {
  const stopped = await db.prepare(
    `UPDATE esign_connections SET stopped_at = ?, stopped_reason = ?, token_ciphertext = NULL, token_key_version = NULL,
       token_key_fingerprint = NULL, token_expires_at = NULL
     WHERE org_id = ? AND config_version = ? AND stopped_at IS NULL`,
  ).bind(now, code.slice(0, 64), orgId, version).run();
  if (stopped.meta.changes !== 1) return;
  const org = await db.prepare("SELECT display_name, timezone FROM orgs WHERE id = ?").bind(orgId).first<{ display_name: string; timezone: string }>();
  if (!org) return;
  const alert = await adminNotices(db, now, orgId, "ops.system_alert", {
    organization: mailOrganization(org.display_name), kind: "esign_stopped", date: orgLocalDate(org.timezone, now),
  }, `system-alert:esign_stopped:${version}:${now}`, { type: "esign_connection", id: orgId });
  await db.batch([
    insertAudit(db, {
      occurredAt: now, orgId, actorKind: "system", action: "esign.connection_stopped", targetType: "esign_connection",
      targetId: orgId, result: "error", details: { version, code: code.slice(0, 64), summary: "The platform refused the Esign client" },
    }),
    ...alert.statements,
  ]);
  log("esign_connection_stopped", { orgId, version, code });
}

/** A sealed value didn't open: one system alert a company-local day, and a log line. */
export async function alertUnreadable(db: D1Database, orgId: string, now: number, problem: SealError): Promise<void> {
  log("sealed_value_unreadable", { orgId, use: "esign-client", reason: problem.reason });
  const org = await db.prepare("SELECT display_name, timezone FROM orgs WHERE id = ?").bind(orgId).first<{ display_name: string; timezone: string }>();
  if (!org) return;
  const date = orgLocalDate(org.timezone, now);
  const alert = await adminNotices(db, now, orgId, "ops.system_alert", {
    organization: mailOrganization(org.display_name), kind: "sealed_value_unreadable", date,
  }, `system-alert:sealed_value_unreadable:${date}`, { type: "esign_connection", id: orgId });
  if (alert.statements.length > 0) await db.batch(alert.statements);
}

/**
 * What Needs attention says about the company's connection: stopped by the platform while sending is on, and a secret
 * the key ring no longer opens (its version gone, a different key under it, or a ring missing or malformed).
 */
export async function esignAttention(db: D1Database, orgId: string, sealKey: string | undefined): Promise<{ stopped: boolean; unreadable: boolean }> {
  const row = await connectionRow(db, orgId);
  if (!row) return { stopped: false, unreadable: false };
  const opened = await openSecret({ CAPTABLE_SEAL_KEY: sealKey }, row);
  return { stopped: row.enabled === 1 && row.stopped_at !== null, unreadable: "problem" in opened };
}

/** Whether Esign can be used for a company now, and the client to use it with when it can. */
export type EsignReadiness =
  | { state: "ready"; client: EsignClient; row: EsignConnectionRow; origin: string; appOrigin: string; local: boolean }
  | { state: "unavailable" | "not_set_up" | "disabled" | "stopped" | "secret_unreadable" };

/** The saved connection, ready to call Esign: set up, enabled, not stopped, and its secret readable. */
export async function esignReadiness(db: D1Database, env: EsignEnv, orgId: string, now: () => number, timeoutMs?: number): Promise<EsignReadiness> {
  const addresses = esignAddresses(env);
  if (!addresses) return { state: "unavailable" };
  const row = await connectionRow(db, orgId);
  if (!row) return { state: "not_set_up" };
  if (row.enabled !== 1) return { state: "disabled" };
  if (row.stopped_at !== null) return { state: "stopped" };
  const opened = await openSecret(env, row);
  if ("problem" in opened) {
    await alertUnreadable(db, orgId, now(), opened.problem);
    return { state: "secret_unreadable" };
  }
  const ring = await keyRingOf(env.CAPTABLE_SEAL_KEY);
  const config = { tokenUrl: addresses.tokenUrl, origin: addresses.origin, clientId: row.client_id, clientSecret: opened.secret };
  return {
    // A local Esign (loopback http, as in development) seals with a local test key; only it may.
    state: "ready", row, origin: addresses.origin, appOrigin: addresses.appOrigin, local: addresses.origin.startsWith("http:"),
    client: esignClient(config, env.ESIGN_FETCH ?? fetch, rowTokenStore(db, ring, row, now), now, timeoutMs),
  };
}

/** What a test of a client found: who Esign says it is, and whether it may send for this company. */
export interface TestOutcome {
  ok: boolean;
  error: api.EsignTestError | null;
  me: EsignMe | null;
  /** The token the test was given, to keep with a save. */
  token: { value: string; expiresAt: number } | null;
}

/**
 * Asks Esign who a client is (`GET /api/me`), with a token of its own that nothing else keeps. It passes when the
 * client belongs to the company's own Insulin organization and may send and manage envelopes.
 */
export async function testClient(config: EsignClientConfig, fetcher: EsignFetch, now: () => number, consoleOrganizationId: string): Promise<TestOutcome> {
  let token: TestOutcome["token"] = null;
  const store: EsignTokenStore = {
    read: async () => token?.value ?? null,
    write: async (value, expiresAt) => { token = { value, expiresAt }; },
    drop: async () => { token = null; },
    refused: async () => undefined,
  };
  try {
    const me = await esignClient(config, fetcher, store, now).me();
    const error: api.EsignTestError | null = me.organizationId !== consoleOrganizationId ? "other_organization"
      : !(me.permissions ?? []).includes("esign.manage") ? "missing_permission"
        : null;
    return { ok: error === null, error, me, token: error === null ? token : null };
  } catch (error) {
    if (!(error instanceof EsignError)) throw error;
    const code: api.EsignTestError = error.code === "client_refused" ? "client_refused"
      : error.code === "rate_limited" ? "rate_limited"
        : error.code === "unavailable" ? "unavailable"
          : error.status === 401 || error.status === 403 ? "client_refused"
            : "unexpected_response";
    return { ok: false, error: code, me: null, token: null };
  }
}

/** What a test recorded (`last_test_result`): Esign's answer about the client, never a token or the secret. */
export function testRecord(outcome: TestOutcome): string {
  return JSON.stringify({
    error: outcome.error,
    role: outcome.me?.role ?? null,
    permissions: outcome.me?.permissions ?? [],
    signingEnabled: outcome.me?.signingEnabled ?? null,
  });
}

function readRecord(raw: string | null): Omit<api.EsignConnectionTest, "ok" | "testedAt" | "testedBy" | "current"> {
  try {
    const value = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    return {
      error: (api.ESIGN_TEST_ERRORS as readonly unknown[]).includes(value.error) ? value.error as api.EsignTestError : null,
      role: typeof value.role === "string" ? value.role : null,
      permissions: Array.isArray(value.permissions) ? value.permissions.filter((item): item is string => typeof item === "string") : [],
      signingEnabled: typeof value.signingEnabled === "boolean" ? value.signingEnabled : null,
    };
  } catch {
    return { error: "unexpected_response", role: null, permissions: [], signingEnabled: null };
  }
}

/** The connection as an app admin sees it: never the secret, nor its length. */
export async function connectionJson(db: D1Database, env: EsignEnv, row: EsignConnectionRow | null): Promise<api.EsignConnection> {
  const origin = esignAddresses(env)?.origin ?? null;
  if (!row) {
    return api.esignConnectionSchema.parse({
      status: "not_set_up", origin, clientId: null, secret: null, enabled: false, stopped: null, lastTest: null,
      updatedAt: null, updatedBy: null, version: 0,
    });
  }
  const labels = await userActorLabels(db, [row.secret_set_by, row.updated_by, row.last_test_by], true);
  const readable = !("problem" in await openSecret(env, row));
  const current = row.last_test_version === row.config_version;
  const status: api.EsignConnectionStatus = !readable ? "secret_unreadable"
    : row.enabled !== 1 ? "disabled"
      : row.stopped_at !== null ? "stopped"
        : current && row.last_test_ok === 0 ? "error" : "connected";
  return api.esignConnectionSchema.parse({
    status,
    origin,
    clientId: row.client_id,
    secret: { setAt: row.secret_set_at, setBy: labels.get(row.secret_set_by) ?? "Unknown" },
    enabled: row.enabled === 1,
    stopped: row.stopped_at !== null ? { at: row.stopped_at, reason: row.stopped_reason ?? "refused" } : null,
    lastTest: row.last_test_at === null ? null : {
      ok: row.last_test_ok === 1,
      testedAt: row.last_test_at,
      testedBy: (row.last_test_by ? labels.get(row.last_test_by) : null) ?? "Unknown",
      current,
      ...readRecord(row.last_test_result),
    },
    updatedAt: row.updated_at,
    updatedBy: labels.get(row.updated_by) ?? "Unknown",
    version: row.config_version,
  });
}

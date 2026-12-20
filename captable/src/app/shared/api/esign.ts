import "./zod-config.ts";
import { z } from "zod";
import { epochMsSchema } from "./primitives.ts";

// E-signature through Esign (docs/architecture.md, E-signature). A company connects Cap Table to Esign with an OAuth
// client of its own organization, which an app admin enters on Company › Profile & Settings › E-signature, in a
// browser. Cap Table keeps the client's secret sealed and never shows it again; it reaches Esign over the platform's
// gateway, at the addresses the platform gives it, so the admin enters only the client.

/**
 * Not set up; the secret can't be opened (the seal key changed: enter it again); turned off; stopped (the platform
 * refused the client: enter it again, or test it); the last test of the saved client failed; or connected.
 */
export const ESIGN_CONNECTION_STATUSES = ["not_set_up", "secret_unreadable", "disabled", "stopped", "error", "connected"] as const;
export type EsignConnectionStatus = (typeof ESIGN_CONNECTION_STATUSES)[number];

/**
 * Why a connection test failed: the platform refused the client (`client_refused`); the client belongs to another
 * Insulin organization (`other_organization`); it lacks Esign's Send and manage envelopes (`missing_permission`);
 * Esign or the platform asked Cap Table to slow down (`rate_limited`), couldn't be reached or failed (`unavailable`), or
 * answered something unexpected (`unexpected_response`).
 */
export const ESIGN_TEST_ERRORS = ["client_refused", "other_organization", "missing_permission", "rate_limited", "unavailable", "unexpected_response"] as const;
export type EsignTestError = (typeof ESIGN_TEST_ERRORS)[number];

/** A connection test: what Esign's `GET /api/me` said about the client, or why it failed. */
export const esignConnectionTestSchema = z.object({
  ok: z.boolean(),
  testedAt: epochMsSchema,
  testedBy: z.string(),
  current: z.boolean(), // made with the client as saved now (false once it changed)
  error: z.enum(ESIGN_TEST_ERRORS).nullable(),
  role: z.string().nullable(),
  permissions: z.array(z.string()),
  signingEnabled: z.boolean().nullable(), // whether Esign can sign at all (its own set-up)
});
export type EsignConnectionTest = z.infer<typeof esignConnectionTestSchema>;

/** `GET …/esign/connection` (app admin). Never the secret, nor its length: only when and by whom it was set. */
export const esignConnectionSchema = z.object({
  status: z.enum(ESIGN_CONNECTION_STATUSES),
  /** Esign's address, as the platform gives it; null where there is no platform (a local preview). */
  origin: z.string().nullable(),
  clientId: z.string().nullable(),
  secret: z.strictObject({ setAt: epochMsSchema, setBy: z.string() }).nullable(),
  enabled: z.boolean(),
  /** When and why the platform refused the client; nothing is sent until it is saved again or a test passes. */
  stopped: z.object({ at: epochMsSchema, reason: z.string() }).nullable(),
  lastTest: esignConnectionTestSchema.nullable(),
  updatedAt: epochMsSchema.nullable(),
  updatedBy: z.string().nullable(),
  version: z.number().int().nonnegative(), // 0 until it is set up
});
export type EsignConnection = z.infer<typeof esignConnectionSchema>;

/**
 * `PUT …/esign/connection` (app admin, in a browser): save the client, typing CONFIRM. The first save (`version` 0)
 * needs the secret; afterwards a missing `clientSecret` keeps the one set, and a new one replaces it. A new client, a
 * new secret, or turning the connection on is tested first: a client the platform refuses, one of another
 * organization, or one without Send and manage envelopes is never saved.
 */
export const saveEsignConnectionRequestSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  clientId: z.string().trim().min(1, "Enter the client ID").max(200, "At most 200 characters"),
  clientSecret: z.string().min(1, "Enter the client secret").max(1000, "At most 1,000 characters").optional(),
  enabled: z.boolean(),
  confirmation: z.literal("CONFIRM"),
});
export type SaveEsignConnectionRequest = z.output<typeof saveEsignConnectionRequestSchema>;
export type SaveEsignConnectionRequestInput = z.input<typeof saveEsignConnectionRequestSchema>;

/** What a save changed, as the notice to the app admins and the audit event name it. */
export const ESIGN_CONNECTION_CHANGES = ["clientId", "clientSecret", "enabled", "disabled"] as const;
export type EsignConnectionChange = (typeof ESIGN_CONNECTION_CHANGES)[number];

/** What saving `next` over `saved` (null before the first save) changes. */
export function esignConnectionChanges(
  saved: { clientId: string | null; enabled: boolean } | null,
  next: { clientId: string; clientSecret?: string; enabled: boolean },
): EsignConnectionChange[] {
  return [
    ...(saved?.clientId !== next.clientId.trim() ? ["clientId" as const] : []),
    ...(next.clientSecret !== undefined ? ["clientSecret" as const] : []),
    ...(next.enabled && !saved?.enabled ? ["enabled" as const] : []),
    ...(!next.enabled && saved?.enabled ? ["disabled" as const] : []),
  ];
}

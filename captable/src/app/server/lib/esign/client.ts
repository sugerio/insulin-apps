import { z } from "zod";
import { log } from "../http.ts";

// Esign's management API (esign/docs/public/api.md), as a company's OAuth client (a service account of the company's
// Insulin organization, with Send and manage envelopes). Tokens come from the platform's token endpoint
// (client_credentials, for Esign's origin) and last an hour; the caller keeps the current one (lib/esign/connection.ts
// seals it in D1). Every call goes over the gateway's service binding when the deploy gave the app one: a Worker can't
// fetch another Worker of the same zone through its public URL. Every answer is parsed; nothing Esign doesn't say is
// guessed.

/** The client, with its secret opened for this call only, and where to reach the platform and Esign. */
export interface EsignClientConfig {
  tokenUrl: string;
  origin: string;
  clientId: string;
  clientSecret: string;
}

export type EsignFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Where the client keeps its token between calls, and what it does when the platform refuses the client. */
export interface EsignTokenStore {
  read(): Promise<string | null>;
  /** Keeps a new token until `expiresAt` (already short of its real end). */
  write(token: string, expiresAt: number): Promise<void>;
  drop(): Promise<void>;
  /** The token endpoint refused the client (a 401, or a 400 other than slow_down): the saved connection stops. */
  refused(status: number, code: string): Promise<void>;
}

/**
 * Esign or the platform answered with an error (`{"error": "<code>"}` and a status), or couldn't be reached (status
 * 0). Codes Cap Table sets itself: `client_refused` (the token endpoint refused the client: a 401, or a 400 other than
 * slow_down), `rate_limited` (a 429 or slow_down: try again later), `unavailable` (a 5xx, or no answer) and
 * `unexpected_response`.
 */
export class EsignError extends Error {
  override name = "EsignError";
  constructor(readonly status: number, readonly code: string, message?: string) {
    super(message ?? `Esign answered ${status} ${code}`);
  }

  /** Worth trying again later, unchanged. */
  get transient(): boolean {
    return this.code === "rate_limited" || this.code === "unavailable";
  }
}

const TIMEOUT_MS = 20_000;
/** A token is kept until this long before it ends. */
export const TOKEN_MARGIN_MS = 5 * 60_000;

const tokenSchema = z.object({ access_token: z.string().min(1).max(2000), expires_in: z.number().positive().optional() });
const meSchema = z.object({
  organizationId: z.string().nullable().optional(),
  role: z.string().nullable().optional(),
  permissions: z.array(z.string()).optional(),
  signingEnabled: z.boolean().optional(),
});
export type EsignMe = z.infer<typeof meSchema>;

export interface EsignClient {
  /** Who the client is to Esign: its organization, role and permissions, and whether Esign can sign at all. */
  me(): Promise<EsignMe>;
}

function basic(clientId: string, secret: string): string {
  // RFC 6749 §2.3.1: each part form-encoded, then base64.
  const encode = (value: string) => encodeURIComponent(value).replace(/%20/g, "+");
  return btoa(String.fromCharCode(...new TextEncoder().encode(`${encode(clientId)}:${encode(secret)}`)));
}

async function errorCodeOf(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown };
    if (typeof body.error === "string" && /^[a-z_]{1,64}$/.test(body.error)) return body.error;
  } catch {
    // Not JSON: the status says enough.
  }
  return "unexpected_response";
}

export function esignClient(config: EsignClientConfig, fetcher: EsignFetch, store: EsignTokenStore, now: () => number): EsignClient {
  async function call(input: string, init: RequestInit): Promise<Response> {
    try {
      return await fetcher(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      log("esign_unreachable", { path: new URL(input).pathname, name: (error as Error).name });
      throw new EsignError(0, "unavailable", "Esign can't be reached");
    }
  }

  async function newToken(): Promise<string> {
    const response = await call(config.tokenUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic(config.clientId, config.clientSecret)}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({ grant_type: "client_credentials", resource: config.origin }).toString(),
    });
    if (!response.ok) {
      const code = await errorCodeOf(response);
      log("esign_token_refused", { status: response.status, code });
      if (response.status === 429 || code === "slow_down") throw new EsignError(response.status, "rate_limited", "The platform asked Cap Table to slow down");
      if (response.status >= 500) throw new EsignError(response.status, "unavailable", "The platform's token endpoint failed");
      await store.refused(response.status, code);
      throw new EsignError(response.status, "client_refused", "The platform refused the Esign client");
    }
    const parsed = tokenSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new EsignError(response.status, "unexpected_response", "The token endpoint answered something unexpected");
    const lifetime = (parsed.data.expires_in ?? 3600) * 1000;
    // A token too short-lived to keep is used once and not kept.
    if (lifetime > TOKEN_MARGIN_MS) await store.write(parsed.data.access_token, now() + lifetime - TOKEN_MARGIN_MS);
    return parsed.data.access_token;
  }

  /** One API call with a bearer token; a 401 drops the kept token and tries once more with a new one. */
  async function api(path: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const token = (attempt === 0 ? await store.read() : null) ?? await newToken();
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      const response = await call(`${config.origin}${path}`, { ...init, headers });
      if (response.status === 401 && attempt === 0) {
        await store.drop();
        continue;
      }
      if (!response.ok) {
        const code = await errorCodeOf(response);
        if (response.status === 429) throw new EsignError(response.status, "rate_limited");
        if (response.status >= 500) throw new EsignError(response.status, "unavailable");
        throw new EsignError(response.status, code);
      }
      return response;
    }
  }

  async function json<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
    const response = await api(path, init);
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new EsignError(response.status, "unexpected_response", `Esign answered ${path} with something unexpected`);
    return parsed.data;
  }

  return {
    me() {
      return json("/api/me", meSchema);
    },
  };
}

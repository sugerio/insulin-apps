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
  /** The fields a refusal names (`{"fields": [...]}`), such as the pre-filled values Esign refused. */
  readonly fields: readonly string[];
  constructor(readonly status: number, readonly code: string, message?: string, fields: readonly string[] = []) {
    super(message ?? `Esign answered ${status} ${code}`);
    this.fields = fields;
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
/**
 * A placed field as Esign keeps it: whose (`role`; '' for a pre-filled one), its kind, its page and its box normalized
 * to the page's top-left. A pre-filled field has its `name`, `label` and maybe a `default`; a Text field maybe a `label`.
 */
const placedFieldSchema = z.object({
  type: z.string(),
  role: z.string(),
  page: z.number().int().positive(),
  required: z.boolean().optional(),
  rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  name: z.string().optional(),
  label: z.string().optional(),
  default: z.string().optional(),
});
export type EsignPlacedField = z.infer<typeof placedFieldSchema>;
/** A template's pre-filled field, once per name: whether it is required, and the value it shows when none is given. */
const prefillDefinitionSchema = z.object({ name: z.string(), label: z.string().optional(), required: z.boolean().optional(), default: z.string().optional() });
export type EsignPrefillDefinition = z.infer<typeof prefillDefinitionSchema>;
const templateDetailSchema = z.object({
  id: z.string().min(1),
  roles: z.array(z.string()),
  fields: z.array(placedFieldSchema),
  // Defaults are listed here, not on the fields.
  prefill: z.array(prefillDefinitionSchema).optional(),
});
export type EsignTemplateDetail = z.infer<typeof templateDetailSchema>;
const templateListSchema = z.object({ templates: z.array(z.object({ id: z.string().min(1), metadata: z.record(z.string(), z.string()).optional() })) });
const createdSchema = z.object({ id: z.string().min(1).max(200) });
const editorSessionSchema = z.object({ sessionId: z.string().min(1).max(200), url: z.url() });
const editorResultSchema = z.object({ templateId: z.string().min(1).max(200).nullable() });
export const ESIGN_TASK_STATUS = ["PENDING", "ACTIVE", "SIGNED"] as const;
const taskSchema = z.object({
  id: z.string().min(1).max(200),
  role: z.string(),
  status: z.enum(ESIGN_TASK_STATUS),
  expiresAt: z.string().optional(),
  openedAt: z.string().optional(),
});
const envelopeSchema = z.object({
  id: z.string().min(1).max(200),
  status: z.enum(["IN_PROGRESS", "FINALIZING", "COMPLETED", "VOIDED", "DECLINED", "EXPIRED"]),
  tasks: z.array(taskSchema),
});
const auditSchema = z.object({
  events: z.array(z.object({
    type: z.string(),
    at: z.string(),
    recipient: z.object({ role: z.string() }).optional(),
    detail: z.record(z.string(), z.unknown()).optional(),
  })),
});
const recipientViewSchema = z.object({ code: z.string().min(1), url: z.url() });
export type EsignTask = z.infer<typeof taskSchema>;
export type EsignEnvelopeState = z.infer<typeof envelopeSchema>;
export type EsignAuditEvent = z.infer<typeof auditSchema>["events"][number];

export interface EsignRecipient {
  role: string;
  name: string;
  email: string;
  expiresAt?: string;
  title?: string;
  onBehalfOf?: string;
  namedBy?: string;
  afterSigning?: string[];
}

/** `POST /api/envelopes`: every recipient signs on Cap Table's page (`delivery` host, Esign's default). */
export interface EsignEnvelopeRequest {
  templateId: string;
  recipients: EsignRecipient[];
  documentName?: string;
  sender?: { name: string; email?: string; organization?: string };
  metadata?: Record<string, string>;
  /** The template's pre-filled values by name, drawn on the document before anyone signs. */
  prefill?: Record<string, string>;
}

export interface EsignClient {
  /** Who the client is to Esign: its organization, role and permissions, and whether Esign can sign at all. */
  me(): Promise<EsignMe>;
  /** Whether Esign can sign at all: its seal key, mail relay and code pepper are set up. */
  signingEnabled(): Promise<boolean>;
  /** The newest template whose metadata carries every one of `metadata`'s entries, among the 100 newest. */
  findTemplate(metadata: Record<string, string>): Promise<string | null>;
  /**
   * Uploads a PDF as a template, signed in `fields` (each with an `id`), which Esign checks as its editor's save does.
   */
  uploadTemplate(input: {
    pdf: Uint8Array; filename: string; roles: readonly string[]; name: string; metadata: Record<string, string>;
    fields: readonly (EsignPlacedField & { id: string; required: boolean })[];
  }): Promise<string>;
  /** A template's roles and placed fields (without ids), and its pre-filled fields once per name. */
  template(id: string): Promise<EsignTemplateDetail>;
  /**
   * Opens Esign's editor for a page at `allowedParentOrigin` to frame: on a copy of an existing template, or (without
   * one) on the PDF staged next with `stageEditorSource`. The page's address carries the one-time code in its fragment,
   * and is always at Esign's origin.
   */
  openEditor(input: {
    allowedParentOrigin: string; roles?: readonly string[]; sourceTemplateId?: string; name?: string; metadata?: Record<string, string>;
    /** The only pre-filled fields its author may place: those Cap Table fills in when it sends. */
    prefill?: readonly { name: string; label: string }[];
  }): Promise<{ sessionId: string; url: string }>;
  /** The PDF a new editing session places fields on, once, before its page is opened. */
  stageEditorSource(sessionId: string, pdf: Uint8Array): Promise<void>;
  /** The template an editing session saved, or null while it hasn't. */
  editorResult(sessionId: string): Promise<string | null>;
  /** Idempotent by `idempotencyKey`: the same request answers the same envelope. */
  sendEnvelope(request: EsignEnvelopeRequest, idempotencyKey: string): Promise<string>;
  envelope(id: string): Promise<EsignEnvelopeState>;
  audit(id: string): Promise<EsignAuditEvent[]>;
  /** A completed envelope's signed PDF followed by its certificate of completion. */
  deliveryPdf(id: string): Promise<Uint8Array>;
  /**
   * A completed envelope's certificate, as the exact bytes Esign sent, its seal mode, and when each signer consented
   * (its verified signatures, by task id).
   */
  certificate(id: string): Promise<{ bytes: Uint8Array; mode: string | null; consentedAt: Record<string, number> }>;
  /**
   * The active signer's signing page, for a page at `allowedParentOrigin` to frame: one-time, within two minutes, while
   * their task is active, and only for `signedInEmail`, the signer's own address. Always at Esign's origin.
   */
  recipientView(envelopeId: string, taskId: string, signedInEmail: string, allowedParentOrigin: string): Promise<string>;
  /** Withdraws an envelope out for signature; repeating it is harmless. */
  voidEnvelope(id: string, reason: string): Promise<void>;
}

function basic(clientId: string, secret: string): string {
  // RFC 6749 §2.3.1: each part form-encoded, then base64.
  const encode = (value: string) => encodeURIComponent(value).replace(/%20/g, "+");
  return btoa(String.fromCharCode(...new TextEncoder().encode(`${encode(clientId)}:${encode(secret)}`)));
}

async function errorOf(response: Response): Promise<{ code: string; fields: string[] }> {
  try {
    const body = await response.json() as { error?: unknown; fields?: unknown };
    const fields = Array.isArray(body.fields)
      ? body.fields.filter((field): field is string => typeof field === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(field)).slice(0, 60)
      : [];
    if (typeof body.error === "string" && /^[a-z_]{1,64}$/.test(body.error)) return { code: body.error, fields };
    return { code: "unexpected_response", fields };
  } catch {
    // Not JSON: the status says enough.
  }
  return { code: "unexpected_response", fields: [] };
}

export function esignClient(
  config: EsignClientConfig, fetcher: EsignFetch, store: EsignTokenStore, now: () => number, timeoutMs = TIMEOUT_MS,
): EsignClient {
  async function call(input: string, init: RequestInit): Promise<Response> {
    try {
      return await fetcher(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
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
      const { code } = await errorOf(response);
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
        const { code, fields } = await errorOf(response);
        if (response.status === 429) throw new EsignError(response.status, "rate_limited");
        if (response.status >= 500) throw new EsignError(response.status, "unavailable");
        throw new EsignError(response.status, code, undefined, fields);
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

  const id = (value: string) => encodeURIComponent(value);

  return {
    me() {
      return json("/api/me", meSchema);
    },
    async signingEnabled() {
      return (await json("/api/me", meSchema)).signingEnabled === true;
    },
    async findTemplate(metadata) {
      const list = await json("/api/templates?limit=100", templateListSchema);
      return list.templates.find((template) => Object.entries(metadata).every(([key, value]) => template.metadata?.[key] === value))?.id ?? null;
    },
    async uploadTemplate(input) {
      const form = new FormData();
      form.set("file", new File([new Uint8Array(input.pdf)], input.filename, { type: "application/pdf" }));
      form.set("roles", JSON.stringify(input.roles));
      form.set("name", input.name);
      form.set("metadata", JSON.stringify(input.metadata));
      form.set("fields", JSON.stringify(input.fields));
      return (await json("/api/templates", createdSchema, { method: "POST", body: form })).id;
    },
    template(templateId) {
      return json(`/api/templates/${id(templateId)}`, templateDetailSchema);
    },
    async openEditor(input) {
      const opened = await json("/api/template-editing-sessions", editorSessionSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      // The page a person frames is Esign's own: never another address an answer names.
      if (new URL(opened.url).origin !== config.origin) throw new EsignError(201, "unexpected_response", "Esign's editor is at an unexpected address");
      return opened;
    },
    async stageEditorSource(sessionId, pdf) {
      await api(`/api/template-editing-sessions/${id(sessionId)}/source`, {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: new Uint8Array(pdf),
      });
    },
    async editorResult(sessionId) {
      return (await json(`/api/template-editing-sessions/${id(sessionId)}`, editorResultSchema)).templateId;
    },
    async sendEnvelope(request, idempotencyKey) {
      return (await json("/api/envelopes", createdSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(request),
      })).id;
    },
    envelope(envelopeId) {
      return json(`/api/envelopes/${id(envelopeId)}`, envelopeSchema);
    },
    async audit(envelopeId) {
      return (await json(`/api/envelopes/${id(envelopeId)}/audit`, auditSchema)).events;
    },
    async deliveryPdf(envelopeId) {
      const response = await api(`/api/envelopes/${id(envelopeId)}/delivery-pdf`, { headers: { Accept: "application/pdf" } });
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new EsignError(response.status, "unexpected_response", "Esign's signed copy isn't a PDF");
      return bytes;
    },
    async certificate(envelopeId) {
      const response = await api(`/api/envelopes/${id(envelopeId)}/certificate`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      let mode: string | null = null;
      const consentedAt: Record<string, number> = {};
      try {
        const body = JSON.parse(new TextDecoder().decode(bytes)) as { mode?: unknown; signatures?: unknown };
        mode = typeof body.mode === "string" ? body.mode : null;
        for (const signature of Array.isArray(body.signatures) ? body.signatures as { task_id?: unknown; consented_at?: unknown }[] : []) {
          if (typeof signature?.task_id === "string" && Number.isSafeInteger(signature.consented_at)) consentedAt[signature.task_id] = signature.consented_at as number;
        }
      } catch {
        throw new EsignError(response.status, "unexpected_response", "Esign's certificate isn't JSON");
      }
      return { bytes, mode, consentedAt };
    },
    async recipientView(envelopeId, taskId, signedInEmail, allowedParentOrigin) {
      const view = await json(`/api/envelopes/${id(envelopeId)}/tasks/${id(taskId)}/recipient-view`, recipientViewSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signedInEmail, allowedParentOrigin }),
      });
      // The page a signer frames is Esign's own: never another address an answer names.
      if (new URL(view.url).origin !== config.origin) throw new EsignError(200, "unexpected_response", "Esign's signing page is at an unexpected address");
      return view.url;
    },
    async voidEnvelope(envelopeId, reason) {
      await api(`/api/envelopes/${id(envelopeId)}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
    },
  };
}

import "./zod-config.ts";
import { z } from "zod";
import { epochMsSchema, queryBooleanSchema, uuidSchema, versionSchema } from "./primitives.ts";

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

/** Who signs a grant's agreements: the holder, then a company signatory. They are the roles of Cap Table's Esign templates. */
export const ESIGN_PARTIES = ["holder", "company"] as const;
export type EsignParty = (typeof ESIGN_PARTIES)[number];

/**
 * Esign's placed fields Cap Table uses: the boxes a signer fills in (Signature, Date signed, Title, and Text, which
 * the signer types), and pre-filled boxes (`Prefill`), nobody's to sign, which Cap Table fills from the grant when it
 * sends. Date signed is Esign's date of the signature.
 */
export const ESIGN_BOX_TYPES = ["Signature", "Date signed", "Title", "Text", "Prefill"] as const;
export type EsignBoxType = (typeof ESIGN_BOX_TYPES)[number];
/** At most this many documents go in one packet. */
export const ESIGN_MAX_PACKET_DOCUMENTS = 10;
/** Esign signs at most this many pages and bytes, this many boxes signers fill in one template, and this many pre-filled ones. */
export const ESIGN_MAX_PAGES = 100;
export const ESIGN_MAX_PDF_BYTES = 5 * 1024 * 1024;
export const ESIGN_MAX_BOXES = 20;
export const ESIGN_MAX_PREFILL_BOXES = 60;

/**
 * The values Cap Table fills into pre-filled boxes when it sends a grant for signature. Esign's editor offers only
 * these, under these labels; a template can't name its own.
 */
export const ESIGN_PREFILLS = [
  { name: "holder.name", label: "Holder name" },
  { name: "company.legalName", label: "Company legal name" },
  { name: "grant.id", label: "Grant ID" },
  { name: "grant.date", label: "Grant date" },
  { name: "grant.quantity", label: "Number of options or shares" },
  { name: "grant.exercisePrice", label: "Exercise price per share" },
  { name: "grant.vestingStartDate", label: "Vesting start date" },
  { name: "grant.expirationDate", label: "Expiration date" },
  { name: "plan.name", label: "Plan name" },
  { name: "grant.optionType", label: "Option type (ISO or NSO)" },
] as const;
export type EsignPrefillName = (typeof ESIGN_PREFILLS)[number]["name"];
export const ESIGN_PREFILL_NAMES = ESIGN_PREFILLS.map((prefill) => prefill.name) as [EsignPrefillName, ...EsignPrefillName[]];

/**
 * A box on a page: whose it is (a pre-filled box is nobody's: `party` null), its kind, and where, normalized to the
 * page's top-left (0–1). A pre-filled box names the value it shows; a Text box may say what its signer types.
 */
export const esignBoxSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  type: z.enum(ESIGN_BOX_TYPES),
  party: z.enum(ESIGN_PARTIES).nullable(),
  page: z.number().int().min(1).max(ESIGN_MAX_PAGES),
  required: z.boolean(),
  rect: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().gt(0).max(1), height: z.number().gt(0).max(1) }),
  name: z.enum(ESIGN_PREFILL_NAMES).optional(),
  label: z.string().min(1).max(80).optional(),
}).refine((box) => (box.type === "Prefill") === (box.party === null) && (box.type === "Prefill") === (box.name !== undefined), {
  message: "A pre-filled box is nobody's and names its value; every other box is a party's",
});
export type EsignBox = z.infer<typeof esignBoxSchema>;

/** How many boxes each party fills in, and the values Cap Table fills in, in `ESIGN_PREFILLS`' order. */
export const esignBoxCountSchema = z.object({
  signatures: z.number().int().nonnegative(),
  dates: z.number().int().nonnegative(),
  titles: z.number().int().nonnegative(),
  texts: z.number().int().nonnegative(),
});
export const esignBoxSummarySchema = z.object({ holder: esignBoxCountSchema, company: esignBoxCountSchema, prefill: z.array(z.enum(ESIGN_PREFILL_NAMES)) });
export type EsignBoxSummary = z.infer<typeof esignBoxSummarySchema>;

/** A signing template: boxes placed once in Esign's editor, used again on PDFs of the same form. */
export const esignTemplateSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  pageCount: z.number().int().positive(), // the PDF they were placed on; a document they're used on has as many pages
  boxes: z.array(esignBoxSchema),
  summary: esignBoxSummarySchema,
  editable: z.boolean(), // Esign still has the template, so its boxes can be moved in the editor
  createdAt: epochMsSchema,
  createdBy: z.string(),
  updatedAt: epochMsSchema,
  updatedBy: z.string(),
  archivedAt: epochMsSchema.nullable(),
  version: versionSchema,
});
export type EsignTemplate = z.infer<typeof esignTemplateSchema>;
/** `GET …/esign/templates`: by name. `esignReady` says whether the company's connection to Esign is on, so boxes can be placed. */
export const esignTemplateListSchema = z.object({ esignReady: z.boolean(), items: z.array(esignTemplateSchema) });
export type EsignTemplateList = z.infer<typeof esignTemplateListSchema>;
export const esignTemplateQuerySchema = z.object({ includeArchived: queryBooleanSchema.optional() });

/**
 * `POST …/esign/editor-sessions` (in a browser): opens Esign's editor, for Cap Table's page to frame: on a document (a
 * PDF of the company, for a new template's boxes) or on a template (to move its boxes).
 */
export const openEsignEditorRequestSchema = z.strictObject({
  documentId: uuidSchema.optional(),
  templateId: uuidSchema.optional(),
  packetId: uuidSchema.optional(),
}).refine((body) => [body.documentId, body.templateId, body.packetId].filter((value) => value !== undefined).length === 1, "Name one document, template or packet");
export type OpenEsignEditorRequest = z.output<typeof openEsignEditorRequestSchema>;
/** The session: Esign's editor page to frame (its one-time code in the fragment), and Esign's origin its messages come from. */
export const esignEditorSessionSchema = z.object({ sessionId: z.string(), url: z.string(), origin: z.string(), expiresAt: epochMsSchema });
export type EsignEditorSession = z.infer<typeof esignEditorSessionSchema>;

const templateNameSchema = z.string().trim().min(1, "Name the template").max(120, "At most 120 characters");
const sessionIdSchema = z.string().min(1).max(200);
/** `POST …/esign/templates` (in a browser): keeps the boxes saved in an editing session opened on a document, as a template. */
export const createEsignTemplateRequestSchema = z.strictObject({ sessionId: sessionIdSchema, name: templateNameSchema });
export type CreateEsignTemplateRequest = z.output<typeof createEsignTemplateRequestSchema>;
/** `PATCH …/esign/templates/:id` (in a browser): rename it, keep the boxes saved in a session opened on it, or archive (or restore) it. */
export const updateEsignTemplateRequestSchema = z.strictObject({
  version: versionSchema,
  name: templateNameSchema.optional(),
  sessionId: sessionIdSchema.optional(),
  archived: z.boolean().optional(),
}).refine((body) => body.name !== undefined || body.sessionId !== undefined || body.archived !== undefined, "Change the name, the boxes or whether it is archived");
export type UpdateEsignTemplateRequest = z.output<typeof updateEsignTemplateRequestSchema>;

/**
 * `POST …/esign/packets`: the PDFs to send for one security's signatures, in order, each with a template's boxes or none
 * (it is there to be read). PDFs attached to the security or to its plan.
 */
export const prepareEsignPacketRequestSchema = z.strictObject({
  securityId: uuidSchema,
  documents: z.array(z.strictObject({ documentId: uuidSchema, templateId: uuidSchema.nullable() })).min(1).max(ESIGN_MAX_PACKET_DOCUMENTS)
    .refine((documents) => new Set(documents.map((entry) => entry.documentId)).size === documents.length, "Each document goes in once"),
});
export type PrepareEsignPacketRequest = z.output<typeof prepareEsignPacketRequestSchema>;
/** `POST …/esign/packets/:id/boxes` (in a browser): keeps the boxes reviewed in an editing session opened on the packet. */
export const reviewEsignPacketRequestSchema = z.strictObject({ version: versionSchema, sessionId: sessionIdSchema });
export type ReviewEsignPacketRequest = z.output<typeof reviewEsignPacketRequestSchema>;

/** A packet prepared for sending: who signs, its documents and where each starts, and how many boxes each party has. */
export const esignPacketSchema = z.object({
  id: uuidSchema,
  securityId: uuidSchema,
  parties: z.array(z.enum(ESIGN_PARTIES)), // in signing order: whoever the grant waits for, holder first
  documents: z.array(z.object({
    documentId: uuidSchema,
    filename: z.string(),
    templateId: uuidSchema.nullable(),
    templateName: z.string().nullable(),
    firstPage: z.number().int().positive(),
    pageCount: z.number().int().positive(),
  })),
  pageCount: z.number().int().positive(),
  byteSize: z.number().int().positive(),
  summary: esignBoxSummarySchema,
  reviewed: z.boolean(), // its boxes were moved in the editor after it was prepared
  expiresAt: epochMsSchema, // it can be sent until then
  version: versionSchema,
});
export type EsignPacket = z.infer<typeof esignPacketSchema>;

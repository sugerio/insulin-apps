import "./zod-config.ts";
import { z } from "zod";
import { MARK_EXECUTED_SIGNED } from "./commands.ts";
import { emailSchema, epochMsSchema, isoDateSchema, queryBooleanSchema, uuidSchema, versionSchema } from "./primitives.ts";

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
 * PDF of the company, for a new template's boxes) or on a template (to move its boxes). With `securityId`, the document
 * (attached to that security or its plan) gets boxes for one send, where only those of whoever the security still waits for are used; `sessionId`
 * then names the session that placed its boxes before, to move them. With `securityId`, a template opens a copy of its
 * boxes on the document it was made on (`document` in the answer), for one send: the template itself stays as it is.
 */
export const openEsignEditorRequestSchema = z.strictObject({
  documentId: uuidSchema.optional(),
  templateId: uuidSchema.optional(),
  packetId: uuidSchema.optional(),
  securityId: uuidSchema.optional(),
  sessionId: z.string().min(1).max(200).optional(),
}).refine((body) => [body.documentId, body.templateId, body.packetId].filter((value) => value !== undefined).length === 1, "Name one document, template or packet")
  .refine((body) => body.securityId === undefined || body.packetId === undefined, "A security goes with a document or a template")
  .refine((body) => body.sessionId === undefined || (body.securityId !== undefined && body.documentId !== undefined), "Boxes placed before are moved for a security's document");
export type OpenEsignEditorRequest = z.output<typeof openEsignEditorRequestSchema>;
/** The session: Esign's editor page to frame (its one-time code in the fragment), and Esign's origin its messages come from. */
export const esignEditorSessionSchema = z.object({
  sessionId: z.string(), url: z.string(), origin: z.string(), expiresAt: epochMsSchema,
  // Opened on a template for one send: the document it was made on, to prepare with this session's boxes, and whether it
  // is also filed with a holder other than the security's.
  document: z.object({ id: uuidSchema, filename: z.string(), otherHolder: z.boolean() }).optional(),
});
export type EsignEditorSession = z.infer<typeof esignEditorSessionSchema>;

const templateNameSchema = z.string().trim().min(1, "Name the template").max(120, "At most 120 characters");
/** What two template names are compared by: the case of A to Z doesn't tell them apart (SQLite's NOCASE). */
export const templateNameKey = (name: string) => name.trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const sessionIdSchema = z.string().min(1).max(200);
/** `POST …/esign/templates` (in a browser): keeps the boxes saved in an editing session opened on a document, as a template.
 * `onlyTemplate`: the document was uploaded just to make it, so it is archived, unless it is used elsewhere.
 * Templates in use have names of their own, whatever the case (ESIGN_TEMPLATE_NAME_TAKEN); `replace` names the one that has
 * this name, as the person saw it, to archive in the same step. */
export const createEsignTemplateRequestSchema = z.strictObject({
  sessionId: sessionIdSchema,
  name: templateNameSchema,
  onlyTemplate: z.boolean().optional(),
  replace: z.strictObject({ id: uuidSchema, version: versionSchema }).optional(),
});
export type CreateEsignTemplateRequest = z.output<typeof createEsignTemplateRequestSchema>;
/** `PATCH …/esign/templates/:id` (in a browser): rename it, keep the boxes saved in a session opened on it, or archive (or restore) it.
 * A name another template in use has is refused; one restored may take a new `name` in the same change. */
export const updateEsignTemplateRequestSchema = z.strictObject({
  version: versionSchema,
  name: templateNameSchema.optional(),
  sessionId: sessionIdSchema.optional(),
  archived: z.boolean().optional(),
}).refine((body) => body.name !== undefined || body.sessionId !== undefined || body.archived !== undefined, "Change the name, the boxes or whether it is archived");
export type UpdateEsignTemplateRequest = z.output<typeof updateEsignTemplateRequestSchema>;

/**
 * `POST …/esign/packets`: the PDFs to send for one security's signatures, in order, each with a template's boxes, the
 * boxes the caller placed on it in an editing session (`sessionId`, for this send only: no template is kept) or none (it
 * is there to be read). PDFs attached to the security or to its plan, or, with placed boxes, one a template was made on.
 */
export const prepareEsignPacketRequestSchema = z.strictObject({
  securityId: uuidSchema,
  documents: z.array(z.strictObject({ documentId: uuidSchema, templateId: uuidSchema.nullable(), sessionId: sessionIdSchema.optional() })
    .refine((entry) => entry.templateId === null || entry.sessionId === undefined, "Give a template or placed boxes, not both")).min(1).max(ESIGN_MAX_PACKET_DOCUMENTS)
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
  parties: z.array(z.enum(ESIGN_PARTIES)), // in signing order, holder first: of those the grant waits for, whoever has a box of any type, or everyone when nobody has
  waiting: z.array(z.enum(ESIGN_PARTIES)), // whom the grant waits for now: one not in `parties` has no box and isn't asked
  documents: z.array(z.object({
    documentId: uuidSchema,
    filename: z.string(),
    templateId: uuidSchema.nullable(),
    templateName: z.string().nullable(),
    boxed: z.boolean(), // a signer has a box on its pages, from a template or placed for this send (else it is there to be read)
    summary: esignBoxSummarySchema, // the boxes on its pages
    firstPage: z.number().int().positive(),
    pageCount: z.number().int().positive(),
  })),
  pageCount: z.number().int().positive(),
  byteSize: z.number().int().positive(),
  summary: esignBoxSummarySchema,
  // No signer has a box: Cap Table added a page at the end where everyone signs, counted with the last document.
  signaturePage: z.boolean(),
  reviewed: z.boolean(), // its boxes were moved in the editor after it was prepared
  expiresAt: epochMsSchema, // it can be sent until then
  version: versionSchema,
});
export type EsignPacket = z.infer<typeof esignPacketSchema>;

// ---------------------------------------------------------------------------
// Envelopes: a packet sent for signature, followed until everyone signed

/** An envelope as Esign last said: out for signature (being signed, or being sealed once everyone signed), or finished. */
export const ESIGN_ENVELOPE_STATUSES = ["IN_PROGRESS", "FINALIZING", "COMPLETED", "VOIDED", "DECLINED", "EXPIRED"] as const;
export type EsignEnvelopeStatus = (typeof ESIGN_ENVELOPE_STATUSES)[number];
export const ESIGN_OPEN_STATUSES = ["IN_PROGRESS", "FINALIZING"] as const satisfies readonly EsignEnvelopeStatus[];
export function isOpenEsignStatus(status: EsignEnvelopeStatus): boolean {
  return (ESIGN_OPEN_STATUSES as readonly string[]).includes(status);
}
/** A signer's turn, as Esign says: not yet, now, or signed. */
export const ESIGN_TASK_STATUSES = ["PENDING", "ACTIVE", "SIGNED"] as const;
export type EsignTaskStatus = (typeof ESIGN_TASK_STATUSES)[number];
/** The e-mail telling a signer their turn came: waiting in the outbox, held by the holder-mail hold, sent, or failed for good. */
export const ESIGN_LINK_STATUSES = ["queued", "held", "sent", "failed"] as const;
/** The longest sign-by window Esign accepts. */
export const ESIGN_MAX_DAYS = 400;
/** Without a sign-by date, a holder still employed has this long; a leaver has until their exercise deadline. */
export const ESIGN_DEFAULT_DAYS = 30;

export const esignSignerSchema = z.object({
  party: z.enum(ESIGN_PARTIES),
  name: z.string(),
  email: z.string(),
  status: z.enum(ESIGN_TASK_STATUSES), // as Esign last said
  openedAt: epochMsSchema.nullable(), // when they first opened the signing page
  signedAt: epochMsSchema.nullable(),
  linkStatus: z.enum(ESIGN_LINK_STATUSES).nullable(), // the e-mail telling them their turn came, once it did
  linkSentAt: epochMsSchema.nullable(), // when that e-mail went out; null while queued, held or failed
  // Whether they were ever seen in Cap Table as a member at that address: they sign in Cap Table, signed in.
  member: z.boolean(),
  signatureRequestId: uuidSchema,
});
export type EsignSigner = z.infer<typeof esignSignerSchema>;

/** One document of an envelope's packet, and once it is signed, its signed pages. */
export const esignEnvelopeDocumentSchema = z.object({
  documentId: uuidSchema,
  filename: z.string(),
  firstPage: z.number().int().positive(), // where it starts in the packet
  pageCount: z.number().int().positive(),
  boxed: z.boolean(), // it carries signature boxes (else it is there to be read)
  signedDocumentId: uuidSchema.nullable(),
});
export type EsignEnvelopeDocument = z.infer<typeof esignEnvelopeDocumentSchema>;

/**
 * What became of marking the grant executed once its envelope completed: done by the system, with the ledger
 * transaction, or refused (a person marks it executed by hand). Null while it is to come.
 */
export const esignExecutionSchema = z.object({
  status: z.enum(["executed", "refused"]),
  at: epochMsSchema,
  transactionId: uuidSchema.nullable(),
  // Whose signatures it was marked executed with: both, or one signer's alone, when nobody else had a box. Null
  // when refused.
  signed: z.enum(["both", "holder", "company"]).nullable(),
  refusal: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type EsignExecution = z.infer<typeof esignExecutionSchema>;

export const esignEnvelopeSchema = z.object({
  id: uuidSchema,
  securityId: uuidSchema,
  envelopeId: z.string(), // Esign's id
  documentId: uuidSchema, // the agreement signed (the packet's first document with boxes)
  // Signed in boxes placed on the pages (a packet), or on a page Esign added (an envelope a moved company sent before
  // its app had packets).
  signing: z.enum(["boxes", "page"]),
  documents: z.array(esignEnvelopeDocumentSchema), // the packet's documents in order; empty without a packet
  status: z.enum(ESIGN_ENVELOPE_STATUSES),
  signers: z.array(esignSignerSchema), // in signing order
  expiresOn: isoDateSchema, // the sign-by date (the company's local date)
  sentAt: epochMsSchema,
  sentBy: z.string(),
  sentVia: z.enum(["browser", "ai_app"]).nullable(), // an AI app's envelope is never marked executed; null without a packet
  checkedAt: epochMsSchema.nullable(), // the last read from Esign
  checkError: z.string().nullable(), // why that read failed, if it did
  finishedAt: epochMsSchema.nullable(),
  // Once COMPLETED: the signed PDF with Esign's certificate of completion, frozen and linked to the security as
  // evidence, and what Mark executed records with it (both, or the one party who signed).
  signedDocumentId: uuidSchema.nullable(),
  signed: z.enum(MARK_EXECUTED_SIGNED).nullable(),
  execution: esignExecutionSchema.nullable(),
  resolutionNote: z.string().nullable(), // why it was voided, declined or expired
  version: versionSchema,
});
export type EsignEnvelope = z.infer<typeof esignEnvelopeSchema>;
export const esignEnvelopeListSchema = z.object({ esignReady: z.boolean(), items: z.array(esignEnvelopeSchema) });
export type EsignEnvelopeList = z.infer<typeof esignEnvelopeListSchema>;
export const esignEnvelopeQuerySchema = z.object({ securityId: uuidSchema.optional() });

/**
 * `POST …/esign/envelopes`: send a prepared packet for signature. The packet's `parties` sign, the holder
 * first. The company signs through an active signatory with an e-mail. `expiresOn` defaults to the holder's exercise deadline when they have left, else 30 days.
 */
export const sendForSignatureRequestSchema = z.strictObject({
  packetId: uuidSchema,
  holderEmail: emailSchema.optional(),
  companySignatoryId: uuidSchema.optional(),
  expiresOn: isoDateSchema.optional(),
});
export type SendForSignatureRequest = z.output<typeof sendForSignatureRequestSchema>;
export type SendForSignatureRequestInput = z.input<typeof sendForSignatureRequestSchema>;

/** `POST …/esign/envelopes/:id/void`: withdraw an open envelope. */
export const voidEsignEnvelopeRequestSchema = z.strictObject({
  version: versionSchema,
  reason: z.string().trim().min(1, "Say why").max(500, "At most 500 characters"),
});
export type VoidEsignEnvelopeRequest = z.output<typeof voidEsignEnvelopeRequestSchema>;

// ---------------------------------------------------------------------------
// Signing inside Cap Table: a signer is a member, and signs signed in, in Esign's signing page framed here

/** An agreement waiting for the caller's signature, or for someone before them. */
export const signingTaskSchema = z.object({
  signatureRequestId: uuidSchema,
  organization: z.string(),
  agreement: z.string(), // the security's display ID
  documentName: z.string(),
  party: z.enum(ESIGN_PARTIES),
  turn: z.enum(["yours", "waiting"]), // waiting: someone signs before them
  signBy: isoDateSchema,
  sentAt: epochMsSchema,
});
export type SigningTask = z.infer<typeof signingTaskSchema>;
export const signingTaskListSchema = z.object({ items: z.array(signingTaskSchema) });
export type SigningTaskList = z.infer<typeof signingTaskListSchema>;
/** Esign's signing page for the caller's turn, to frame: at Esign's origin, with a one-time code in its fragment. */
export const signingViewSchema = z.object({ url: z.string(), origin: z.string() });
export type SigningView = z.infer<typeof signingViewSchema>;

/**
 * `GET …/esign/signers?securityId=`: who may sign a security's agreement, for the send dialog. The holder at one of their
 * addresses, the company through an active signatory with an e-mail who isn't the holder; `member` says whether Cap Table
 * has seen a member at that address (they sign in Cap Table, signed in: one never seen may need inviting first).
 */
export const esignSignersSchema = z.object({
  holder: z.object({ name: z.string(), emails: z.array(z.object({ email: z.string(), member: z.boolean() })) }),
  signatories: z.array(z.object({ id: uuidSchema, name: z.string(), title: z.string().nullable(), email: z.string(), member: z.boolean() })),
  defaultExpiresOn: isoDateSchema, // the holder's exercise deadline when they have left, else 30 days
  latestExpiresOn: isoDateSchema,
});
export type EsignSigners = z.infer<typeof esignSignersSchema>;
export const esignSignersQuerySchema = z.object({ securityId: uuidSchema });

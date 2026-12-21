import "./zod-config.ts";
import { z } from "zod";
import { approvedStaffSchema, killSwitchesRequestSchema, ledgerVerificationSchema, saveApprovedStaffRequestSchema, systemStatusSchema } from "./admin.ts";
import {
  discardNotificationsRequestSchema,
  notificationItemsSchema,
  notificationListQuerySchema,
  notificationListSchema,
  notificationViewSchema,
  releaseNotificationsRequestSchema,
} from "./notifications.ts";
import { meResponseSchema } from "./auth.ts";
import { apiCatalogSchema } from "./catalog.ts";
import {
  COMMANDS,
  type CommandSpec,
  commandQuerySchema,
  confirmExpiryRunDryRunSchema,
  confirmExpiryRunResponseSchema,
  confirmExpiryRunSchema,
  expiryRunDetailSchema,
  expiryRunListSchema,
  reversalPreviewSchema,
} from "./commands.ts";
import {
  addDocumentLinkRequestSchema,
  createCollectionRequestSchema,
  freezeDocumentRequestSchema,
  documentCollectionListSchema,
  documentCollectionSchema,
  documentDetailSchema,
  documentListQuerySchema,
  documentPageSchema,
  documentSchema,
  holderVisibilityRequestSchema,
  issueTransferRequestSchema,
  patchCollectionRequestSchema,
  patchDocumentRequestSchema,
  revokeLinkRequestSchema,
  transferSchema,
} from "./documents.ts";
import {
  type CommandName,
  DOCUMENT_CONTENT_TYPES,
  type OrgAccess,
  reportKeySchema,
} from "./enums.ts";
import {
  emptyRequestSchema,
  stockClassDetailSchema,
  stockClassListSchema,
  stockPlanDetailSchema,
  stockPlanListSchema,
  vestingPreviewRequestSchema,
  vestingPreviewResponseSchema,
  vestingTermsListSchema,
  vestingTermsQuerySchema,
  vestingTermsSchema,
} from "./equity.ts";
import { API_ERROR_CODES, type ApiErrorCode } from "./errors.ts";
import {
  auditPageSchema,
  capTableQuerySchema,
  capTableResponseSchema,
  certificateListSchema,
  commandDetailSchema,
  dashboardResponseSchema,
  election83bListSchema,
  exerciseListSchema,
  exerciseRequestListSchema,
  exerciseRequestSchema,
  exercisesQuerySchema,
  isoSplitSchema,
  legendListSchema,
  orgAuditQuerySchema,
  securitiesStatusSchema,
  securityDetailSchema,
  securityFilterQuerySchema,
  securityListQuerySchema,
  securityListSchema,
  securityTimelineSchema,
  securityVestingSchema,
  signatureRequestListSchema,
  terminationPreviewQuerySchema,
  terminationPreviewSchema,
  transactionDetailSchema,
  transactionListQuerySchema,
  transactionPageSchema,
} from "./holdings.ts";
import { downloadResponseHeadersSchema, exportResponseHeadersSchema, LIMITS, uploadHeadersSchema } from "./http.ts";
import {
  IMPORT_LIMITS,
  importCommitFormSchema,
  importCommitResponseSchema,
  importPreviewFormSchema,
  importPreviewResponseSchema,
  importRunSchema,
} from "./imports.ts";
import {
  adminStakeholderLinkListSchema,
  adminStakeholderLinkSchema,
  createAdminLinkRequestSchema,
  createOrgRequestSchema,
  orgListSchema,
  orgSchema,
  createSignatoryRequestSchema,
  orgSignatoryListSchema,
  orgSignatorySchema,
  patchOrgRequestSchema,
  patchSignatoryRequestSchema,
  confirmPaymentInstructionsRequestSchema,
  paymentInstructionSchema,
  paymentInstructionsResponseSchema,
  proposePaymentInstructionsRequestSchema,
  reasonRequestSchema,
  rejectPaymentInstructionsRequestSchema,
  withdrawPaymentInstructionsRequestSchema,
} from "./orgs.ts";
import {
  createEsignTemplateRequestSchema,
  esignConnectionSchema,
  esignEditorSessionSchema,
  esignEnvelopeListSchema,
  esignEnvelopeQuerySchema,
  esignEnvelopeSchema,
  esignPacketSchema,
  esignSignersQuerySchema,
  esignSignersSchema,
  esignTemplateListSchema,
  esignTemplateQuerySchema,
  esignTemplateSchema,
  openEsignEditorRequestSchema,
  prepareEsignPacketRequestSchema,
  reviewEsignPacketRequestSchema,
  saveEsignConnectionRequestSchema,
  sendForSignatureRequestSchema,
  signingTaskListSchema,
  signingViewSchema,
  updateEsignTemplateRequestSchema,
  voidEsignEnvelopeRequestSchema,
} from "./esign.ts";
import {
  confirmedTaxYearRequestSchema,
  exportTaxFormsRequestSchema,
  importTaxIdsRequestSchema,
  importTaxIdsResponseSchema,
  issueTaxFormsResponseSchema,
  markTaxYearRequestSchema,
  recordUploadRequestSchema,
  saveTaxSettingsRequestSchema,
  setTaxIdRequestSchema,
  settleRecordRequestSchema,
  stakeholderTaxIdResponseSchema,
  submitCorrectionRequestSchema,
  taxConsentRequestSchema,
  taxFormPrintPackQuerySchema,
  taxFormsQuerySchema,
  taxFormsActionResponseSchema,
  taxFormsResponseSchema,
  taxFormVersionRequestSchema,
  taxSettingsSchema,
  taxYearRequestSchema,
} from "./tax.ts";
import {
  howToExerciseSchema, portalDocumentListSchema, portalOverviewSchema, portalSecurityDetailSchema, portalTaxIdResponseSchema, portalTaxSchema,
  portalVisitSchema, taxConsentResponseSchema,
} from "./portal/schemas.ts";
import { asOfQuerySchema, holdingsQuerySchema, pageQuerySchema, uuidSchema } from "./primitives.ts";
import {
  createSnapshotRequestSchema, REPORT_CONTENT_TYPES, reportJsonSchema, reportQuerySchema, snapshotListSchema, snapshotSchema,
} from "./reports.ts";
import {
  createStakeholderRequestSchema,
  patchStakeholderRequestSchema,
  removeStakeholderEmailRequestSchema,
  addStakeholderEmailRequestSchema,
  changeStakeholderEmailRequestSchema,
  stakeholderEmailSchema,
  stakeholderInvitationsSchema,
  inviteStakeholdersRequestSchema,
  waiveEmailDelayRequestSchema,
  stakeholderDetailSchema,
  stakeholderHoldingsSchema,
  stakeholderListSchema,
  stakeholderSchema,
} from "./stakeholders.ts";
import {
  fmvQuerySchema,
  fmvResponseSchema,
  materialEventRequestSchema,
  recordValuationRequestSchema,
  reverseValuationEventRequestSchema,
  reviewClearedRequestSchema,
  valuationDetailSchema,
  valuationListSchema,
  valuationSchema,
  voidValuationRequestSchema,
} from "./valuations.ts";

// The route table: every current endpoint as data, for the Worker (validation, authorization, idempotency,
// response checks) and the SPA (paths, typed requests and responses). `routes` is keyed by route id; `ROUTE_TABLE` is
// the ordered list, literal paths before overlapping parameter paths so a first-match router never shadows one.

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/**
 * Who may call a route: identity for any console user, admin for those with `captable.manage` or `captable.view`
 * according to `access`, and holder for `portfolio.view` records matched by their console e-mail.
 */
export const AUTH_CLASSES = ["identity", "admin", "holder"] as const;
export type AuthClass = (typeof AUTH_CLASSES)[number];

/** Idempotency-Key (the API contract): required on mutating `/api/*` requests, except dry runs and pure previews. */
export type Idempotency = "required" | "required_unless_dry_run" | "none";

export interface NoBody {
  readonly kind: "none";
}
/** A JSON body, parsed with its strict schema. Commands with a dry run validate `?dryRun=true` bodies with `dryRunSchema`. */
export interface JsonBody<S extends z.ZodType = z.ZodType, D extends z.ZodType | undefined = z.ZodType | undefined> {
  readonly kind: "json";
  readonly schema: S;
  readonly dryRunSchema: D;
  readonly maxBytes: number;
}
/** A raw document body described by its headers. */
export interface RawBody<H extends z.ZodType = z.ZodType> {
  readonly kind: "raw";
  readonly headers: H;
  readonly maxBytes: number;
}
/** A multipart/form-data body parsed into fields and uploaded files. */
export interface FormBody<S extends z.ZodType = z.ZodType> {
  readonly kind: "form";
  readonly schema: S;
  readonly maxBytes: number;
}
export type BodySpec = NoBody | JsonBody | RawBody | FormBody;

export interface JsonResponse<S extends z.ZodType = z.ZodType> {
  readonly kind: "json";
  readonly status: 200 | 201 | 202;
  readonly schema: S;
}
export interface EmptyResponse {
  readonly kind: "empty";
  readonly status: 204;
}
/** Streamed bytes (downloads, exports) with the headers they must carry; a JSON export's body follows `jsonSchema`. */
export interface FileResponse {
  readonly kind: "file";
  readonly status: 200;
  readonly contentTypes: readonly string[];
  readonly headers: z.ZodType;
  readonly jsonSchema: z.ZodType | null;
}
export type ResponseSpec = JsonResponse | EmptyResponse | FileResponse;

export interface Route<
  P extends string = string,
  Params extends z.ZodType | null = z.ZodType | null,
  Q extends z.ZodType | null = z.ZodType | null,
  B extends BodySpec = BodySpec,
  R extends ResponseSpec = ResponseSpec,
> {
  readonly id: string;
  readonly method: HttpMethod;
  /** Hono-style pattern. `:orgId` and every id are UUIDs; a segment that doesn't parse answers 404 (the API contract). */
  readonly path: P;
  /** The contract category shown in generated route documentation. */
  readonly section: string;
  readonly summary: string;
  readonly auth: AuthClass;
  /** The effective org roles allowed for admin routes; empty otherwise. */
  readonly access: readonly OrgAccess[];
  /**
   * Only an app admin may call it (`x-suger-app-role` ADMIN, with `captable.manage`): the powers that were a
   * super-admin's. The server refuses anyone else with 403 forbidden, and the catalog lists it only for app admins.
   */
  readonly adminOnly: boolean;
  /**
   * Still allowed while the company is frozen (an incident, an export lease, an arrival not yet released): lifting the
   * freeze, verification, and previews that change nothing. Every other write answers 403 `org_read_only` then.
   */
  readonly whileFrozen: boolean;
  /** Permission notes beyond the role: masking, two-person rules, scope. */
  readonly permission: string | null;
  /** Path parameters; a value that fails is 404, not 400. */
  readonly params: Params;
  readonly query: Q;
  readonly body: B;
  readonly response: R;
  readonly idempotency: Idempotency;
  /** The body sends back the optimistic `version` it read (the API contract): 409 stale_version when it moved. */
  readonly version: boolean;
  /** The body carries `expectedLedgerSeq` (and `expectedDiffSha256`): 409 stale_ledger / state_changed. */
  readonly ledgerGuard: boolean;
  /** The body carries a typed confirmation (the API contract). */
  readonly confirmation: boolean;
  /** `?cursor=&limit=` and a `{items, nextCursor}` page (the API contract). */
  readonly pagination: boolean;
  /** Every error code the route may answer with (the API contract). */
  readonly errors: readonly ApiErrorCode[];
  /** The product codes of its 422 invariant_violation and warnings_unacknowledged answers. */
  readonly violations: readonly string[];
  readonly warnings: readonly string[];
}
export type AnyRoute = Route;

// ---------------------------------------------------------------------------
// Path parameters

/** The names of a pattern's `:params`, as a type: "/api/orgs/:orgId/x/:id" → "orgId" | "id". */
export type ParamName<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamName<Rest>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;
type ParamsShape<P extends string, O> = {
  [K in ParamName<P>]: K extends keyof O ? (O[K] extends z.ZodType ? O[K] : typeof uuidSchema) : typeof uuidSchema;
};
export type ParamsSchema<P extends string, O> = [ParamName<P>] extends [never] ? null : z.ZodObject<ParamsShape<P, O>, z.core.$strip>;

/** The names of a pattern's `:params`, in order. */
export function pathParamNames(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map((match) => match[1]!);
}

function paramsSchemaFor(path: string, overrides: Record<string, z.ZodType>): z.ZodObject | null {
  const names = pathParamNames(path);
  if (names.length === 0) return null;
  return z.object(Object.fromEntries(names.map((name) => [name, overrides[name] ?? uuidSchema])));
}

// ---------------------------------------------------------------------------
// Building routes

export function jsonBody<S extends z.ZodType>(schema: S): JsonBody<S, undefined>;
export function jsonBody<S extends z.ZodType, D extends z.ZodType | undefined>(schema: S, dryRunSchema: D, maxBytes?: number): JsonBody<S, D>;
export function jsonBody(schema: z.ZodType, dryRunSchema?: z.ZodType, maxBytes: number = LIMITS.jsonBodyBytes): JsonBody {
  return { kind: "json", schema, dryRunSchema, maxBytes };
}
const rawBody = <H extends z.ZodType>(headers: H, maxBytes: number): RawBody<H> => ({ kind: "raw", headers, maxBytes });
const formBody = <S extends z.ZodType>(schema: S, maxBytes: number): FormBody<S> => ({ kind: "form", schema, maxBytes });
const json = <S extends z.ZodType>(schema: S, status: 200 | 201 | 202 = 200): JsonResponse<S> => ({ kind: "json", status, schema });
const created = <S extends z.ZodType>(schema: S): JsonResponse<S> => json(schema, 201);
const EMPTY: EmptyResponse = { kind: "empty", status: 204 };
const file = (contentTypes: readonly string[], headers: z.ZodType, jsonSchema: z.ZodType | null = null): FileResponse => ({
  kind: "file",
  status: 200,
  contentTypes,
  headers,
  jsonSchema,
});

const READ_ROLES = ["admin_rw", "admin_ro"] as const satisfies readonly OrgAccess[];
/** the API contract: the portal reveals nothing to a caller it doesn't serve. */
const HOLDER_PERMISSION =
  "The caller's own holdings only. A console user without an e-mail match gets 404 on every portal request";
const WRITE_ROLES = ["admin_rw"] as const satisfies readonly OrgAccess[];

interface RouteInput<P extends string, O, Q, B, R> {
  readonly id: string;
  readonly method: HttpMethod;
  readonly path: P;
  readonly section: string;
  readonly summary: string;
  readonly auth: AuthClass;
  readonly access?: readonly OrgAccess[];
  readonly adminOnly?: boolean;
  readonly whileFrozen?: boolean;
  readonly permission?: string;
  /** Path parameters that aren't UUIDs (for example `:reportKey` and `:runId`). */
  readonly params?: O;
  readonly query?: Q;
  readonly body?: B;
  readonly response: R;
  readonly idempotency?: Idempotency;
  readonly version?: boolean;
  readonly ledgerGuard?: boolean;
  readonly confirmation?: boolean;
  readonly pagination?: boolean;
  /** Errors beyond the ones the route's shape implies (see `impliedErrors`). */
  readonly errors?: readonly ApiErrorCode[];
  readonly violations?: readonly string[];
  readonly warnings?: readonly string[];
}

function impliedErrors(route: Omit<Route, "errors">, extra: readonly ApiErrorCode[]): ApiErrorCode[] {
  const codes = new Set<ApiErrorCode>(extra);
  codes.add("internal");
  codes.add("unavailable");
  if (route.query !== null || route.body.kind !== "none") {
    codes.add("validation_failed");
  }
  codes.add("unauthenticated");
  if (route.auth === "admin") codes.add("forbidden");
  if (route.method !== "GET") codes.add("forbidden");
  if (route.params !== null || route.auth === "holder") codes.add("not_found");
  if (route.idempotency !== "none" || route.version || route.ledgerGuard) codes.add("conflict");
  if (route.body.kind !== "none") codes.add("payload_too_large");
  if (route.body.kind === "raw" || route.body.kind === "form") {
    codes.add("unsupported_media_type");
    codes.add("digest_mismatch");
  }
  if (route.violations.length > 0) codes.add("invariant_violation");
  if (route.warnings.length > 0) codes.add("warnings_unacknowledged");
  return API_ERROR_CODES.filter((code) => codes.has(code));
}

function defaultIdempotency(method: HttpMethod, path: string, body: BodySpec): Idempotency {
  if (method === "GET") return "none";
  if (body.kind === "json" && body.dryRunSchema !== undefined) return "required_unless_dry_run";
  return "required";
}

function defaultAccess(auth: AuthClass, method: HttpMethod, id: string): readonly OrgAccess[] {
  if (auth !== "admin") return [];
  if (method === "GET") return READ_ROLES;
  return WRITE_ROLES;
}

/** Fills a route's defaults: UUID path params, idempotency from the method, access, and the implied errors. */
export function defineRoute<
  const P extends string,
  const R extends ResponseSpec,
  const O extends { readonly [K in ParamName<P>]?: z.ZodType } = {},
  const Q extends z.ZodType | null = null,
  const B extends BodySpec = NoBody,
>(input: RouteInput<P, O, Q, B, R>): Route<P, ParamsSchema<P, O>, Q, B, R> {
  const body = (input.body ?? { kind: "none" }) as B;
  const base = {
    id: input.id,
    method: input.method,
    path: input.path,
    section: input.section,
    summary: input.summary,
    auth: input.auth,
    access: input.access ?? defaultAccess(input.auth, input.method, input.id),
    adminOnly: input.adminOnly ?? false,
    whileFrozen: input.whileFrozen ?? false,
    permission: input.permission ?? null,
    params: paramsSchemaFor(input.path, (input.params ?? {}) as Record<string, z.ZodType>) as ParamsSchema<P, O>,
    query: (input.query ?? null) as Q,
    body,
    response: input.response,
    idempotency: input.idempotency ?? defaultIdempotency(input.method, input.path, body),
    version: input.version ?? false,
    ledgerGuard: input.ledgerGuard ?? false,
    confirmation: input.confirmation ?? false,
    pagination: input.pagination ?? false,
    violations: input.violations ?? [],
    warnings: input.warnings ?? [],
  };
  return { ...base, errors: impliedErrors(base, input.errors ?? []) };
}

/** A command's route, from its entry in the command index (the API contract). */
function commandRoute<
  const Name extends CommandName,
  S extends z.ZodType,
  D extends z.ZodType | null,
  Res extends z.ZodType,
>(id: string, spec: CommandSpec & { readonly name: Name; readonly schema: S; readonly dryRunSchema: D; readonly response: Res }) {
  return defineRoute({
    id,
    method: "POST",
    path: `/api/orgs/:orgId/commands/${spec.name}` as `/api/orgs/:orgId/commands/${Name}`,
    section: spec.section,
    summary: spec.summary,
    auth: "admin",
    access: WRITE_ROLES,
    adminOnly: spec.adminOnly,
    permission: "Never on the administrator's own holdings (403 self_dealing)",
    query: spec.dryRunSchema === null ? null : commandQuerySchema,
    body: jsonBody(spec.schema, (spec.dryRunSchema ?? undefined) as D extends z.ZodType ? D : undefined),
    response: json(spec.response),
    ledgerGuard: spec.ledgerGuard,
    confirmation: spec.confirmation,
    version: spec.name === "cancel-scheduled-termination",
    errors: ["self_dealing"],
    violations: spec.violations,
    warnings: spec.warnings,
  });
}

// ---------------------------------------------------------------------------
// The routes

export const routes = {
  // Routes retained by the Insulin runtime.
  getMe: defineRoute({
    id: "getMe",
    method: "GET",
    path: "/api/me",
    section: "Company setup",
    summary: "Console identity, company access and holder matches",
    auth: "identity",
    response: json(meResponseSchema),
  }),
  getCatalog: defineRoute({
    id: "getCatalog",
    method: "GET",
    path: "/api/catalog",
    section: "Company setup",
    summary: "The endpoints the caller's access allows, with their query and body schemas, for AI agents and API clients",
    auth: "identity",
    response: json(apiCatalogSchema),
  }),
  listOrgs: defineRoute({
    id: "listOrgs",
    method: "GET",
    path: "/api/orgs",
    section: "Company",
    summary: "The Insulin organization's active company, when one exists",
    auth: "admin",
    permission: "At most one active company",
    response: json(orgListSchema),
  }),
  createOrg: defineRoute({
    id: "createOrg",
    method: "POST",
    path: "/api/orgs",
    section: "Company",
    summary: "First-run company setup with an empty ledger",
    auth: "admin",
    body: jsonBody(createOrgRequestSchema),
    response: created(orgSchema),
  }),

  // Initial company import -------------------------------------------------------------------------------
  downloadImportTemplate: defineRoute({
    id: "downloadImportTemplate",
    method: "GET",
    path: "/api/import/template",
    section: "Company import",
    summary: "Download the blank Cap Table spreadsheet template",
    auth: "admin",
    access: WRITE_ROLES,
    response: file(
      ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      exportResponseHeadersSchema,
    ),
  }),
  previewImport: defineRoute({
    id: "previewImport",
    method: "POST",
    path: "/api/import/preview",
    section: "Company import",
    summary: "Validate uploaded Pulley reports or a filled Cap Table spreadsheet",
    auth: "admin",
    access: WRITE_ROLES,
    body: formBody(importPreviewFormSchema, IMPORT_LIMITS.requestBytes),
    response: created(importPreviewResponseSchema),
    idempotency: "none",
  }),
  commitImport: defineRoute({
    id: "commitImport",
    method: "POST",
    path: "/api/import/runs/:runId/commit",
    section: "Company import",
    summary: "Import the files that produced a reviewed preview",
    auth: "admin",
    access: WRITE_ROLES,
    body: formBody(importCommitFormSchema, IMPORT_LIMITS.requestBytes),
    response: json(importCommitResponseSchema),
    violations: ["IMPORT_NOT_READY"],
  }),
  getImportRun: defineRoute({
    id: "getImportRun",
    method: "GET",
    path: "/api/import/runs/:runId",
    section: "Company import",
    summary: "Get an import run's status and counts",
    auth: "admin",
    access: WRITE_ROLES,
    response: json(importRunSchema),
  }),
  getOrg: defineRoute({
    id: "getOrg",
    method: "GET",
    path: "/api/orgs/:orgId",
    section: "Company",
    summary: "Profile, settings and ledger head",
    auth: "admin",
    permission: "The EIN is masked for View-only",
    response: json(orgSchema),
  }),
  patchOrg: defineRoute({
    id: "patchOrg",
    method: "PATCH",
    path: "/api/orgs/:orgId",
    section: "Company and administrator links",
    summary: "Profile and company settings",
    auth: "admin",
    permission: "Only an app admin turns on automatic expiry or changes the company's e-mail domains; anyone who records changes may turn expiry back to report-only",
    body: jsonBody(patchOrgRequestSchema),
    response: json(orgSchema),
    version: true,
    violations: ["SHARE_UNIT_FROZEN"],
  }),
  listSignatories: defineRoute({
    id: "listSignatories",
    method: "GET",
    path: "/api/orgs/:orgId/signatories",
    section: "Signatories",
    summary: "The company's signatories, with the address each one's signing links go to",
    auth: "admin",
    response: json(orgSignatoryListSchema),
  }),
  createSignatory: defineRoute({
    id: "createSignatory",
    method: "POST",
    path: "/api/orgs/:orgId/signatories",
    section: "Signatories",
    summary: "Add an officer who signs for the company",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(createSignatoryRequestSchema),
    response: created(orgSignatorySchema),
  }),
  patchSignatory: defineRoute({
    id: "patchSignatory",
    method: "PATCH",
    path: "/api/orgs/:orgId/signatories/:id",
    section: "Signatories",
    summary: "Change a signatory: name, title, e-mail, types, or whether they're active",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(patchSignatoryRequestSchema),
    response: json(orgSignatorySchema),
    version: true,
  }),
  getEsignConnection: defineRoute({
    id: "getEsignConnection",
    method: "GET",
    path: "/api/orgs/:orgId/esign/connection",
    section: "E-signature",
    summary: "The company's connection to Esign: its OAuth client, never the secret, and its last test",
    auth: "admin",
    adminOnly: true,
    response: json(esignConnectionSchema),
  }),
  saveEsignConnection: defineRoute({
    id: "saveEsignConnection",
    method: "PUT",
    path: "/api/orgs/:orgId/esign/connection",
    section: "E-signature",
    summary: "Save the company's Esign OAuth client, tested first; every app admin is told",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(saveEsignConnectionRequestSchema),
    response: json(esignConnectionSchema),
    version: true,
    violations: ["ESIGN_UNAVAILABLE", "ESIGN_SEAL_KEY_MISSING", "ESIGN_CLIENT_REFUSED", "ESIGN_OTHER_ORGANIZATION", "ESIGN_PERMISSION_MISSING", "ESIGN_UNREACHABLE"],
  }),
  testEsignConnection: defineRoute({
    id: "testEsignConnection",
    method: "POST",
    path: "/api/orgs/:orgId/esign/connection/test",
    section: "E-signature",
    summary: "Ask Esign who the saved client is; a passing test restarts a stopped connection",
    auth: "admin",
    adminOnly: true,
    response: json(esignConnectionSchema),
    violations: ["ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_SECRET_UNREADABLE"],
  }),
  listEsignTemplates: defineRoute({
    id: "listEsignTemplates",
    method: "GET",
    path: "/api/orgs/:orgId/esign/templates",
    section: "E-signature",
    summary: "Signing templates: the signature and date boxes placed on a PDF in Esign's editor, to use again on PDFs of the same form",
    auth: "admin",
    query: esignTemplateQuerySchema,
    response: json(esignTemplateListSchema),
  }),
  openEsignEditor: defineRoute({
    id: "openEsignEditor",
    method: "POST",
    path: "/api/orgs/:orgId/esign/editor-sessions",
    section: "E-signature",
    summary: "Open Esign's editor, framed in Cap Table, on a PDF (a new template's boxes), a template (its boxes moved) or a packet not yet sent (its boxes reviewed)",
    auth: "admin",
    permission: "On a packet, never on the administrator's own holdings (403 self_dealing)",
    body: jsonBody(openEsignEditorRequestSchema),
    response: created(esignEditorSessionSchema),
    errors: ["self_dealing"],
    violations: [
      "ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "ESIGN_DOCUMENT_NOT_PDF", "ESIGN_TEMPLATE_NOT_EDITABLE",
      "ESIGN_EDITOR_REFUSED", "ESIGN_PACKET_NOT_OPEN",
    ],
  }),
  createEsignTemplate: defineRoute({
    id: "createEsignTemplate",
    method: "POST",
    path: "/api/orgs/:orgId/esign/templates",
    section: "E-signature",
    summary: "Keep the boxes saved in Esign's editor, opened on a document, as a signing template",
    auth: "admin",
    body: jsonBody(createEsignTemplateRequestSchema),
    response: created(esignTemplateSchema),
    violations: [
      "ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "ESIGN_EDITOR_SESSION_INVALID", "ESIGN_EDITOR_NOT_SAVED",
      "ESIGN_BOXES_INVALID",
    ],
  }),
  patchEsignTemplate: defineRoute({
    id: "patchEsignTemplate",
    method: "PATCH",
    path: "/api/orgs/:orgId/esign/templates/:id",
    section: "E-signature",
    summary: "Rename a signing template, keep the boxes saved in Esign's editor opened on it, or archive or restore it",
    auth: "admin",
    body: jsonBody(updateEsignTemplateRequestSchema),
    response: json(esignTemplateSchema),
    version: true,
    violations: [
      "ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "ESIGN_EDITOR_SESSION_INVALID", "ESIGN_EDITOR_NOT_SAVED",
      "ESIGN_BOXES_INVALID",
    ],
  }),
  prepareEsignPacket: defineRoute({
    id: "prepareEsignPacket",
    method: "POST",
    path: "/api/orgs/:orgId/esign/packets",
    section: "E-signature",
    summary: "Prepare a grant's documents for signature: PDFs attached to it or to its plan, in order, merged, each with a signing template's boxes or none, uploaded to Esign",
    auth: "admin",
    permission: "Never on the administrator's own holdings (403 self_dealing)",
    body: jsonBody(prepareEsignPacketRequestSchema),
    response: created(esignPacketSchema),
    errors: ["self_dealing"],
    violations: [
      "ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "SECURITY_NOT_OUTSTANDING", "NOT_EXECUTION_PENDING",
      "ESIGN_DOCUMENT_NOT_LINKED", "ESIGN_DOCUMENT_NOT_PDF", "ESIGN_TEMPLATE_NOT_FOUND", "ESIGN_PACKET_TOO_LARGE", "ESIGN_TEMPLATE_PAGES",
      "ESIGN_SIGNATURE_BOX_MISSING", "ESIGN_BOXES_INVALID", "ESIGN_PREFILL_REFUSED", "ESIGN_SIGNING_DISABLED", "ESIGN_ENVELOPE_OPEN",
    ],
  }),
  reviewEsignPacket: defineRoute({
    id: "reviewEsignPacket",
    method: "POST",
    path: "/api/orgs/:orgId/esign/packets/:id/boxes",
    section: "E-signature",
    summary: "Keep the boxes reviewed in Esign's editor opened on a packet not yet sent",
    auth: "admin",
    permission: "Never on the administrator's own holdings (403 self_dealing)",
    body: jsonBody(reviewEsignPacketRequestSchema),
    response: json(esignPacketSchema),
    version: true,
    errors: ["self_dealing"],
    violations: [
      "ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "ESIGN_PACKET_NOT_OPEN", "ESIGN_EDITOR_SESSION_INVALID",
      "ESIGN_EDITOR_NOT_SAVED", "ESIGN_BOXES_INVALID", "ESIGN_SIGNATURE_BOX_MISSING", "ESIGN_PREFILL_REFUSED",
    ],
  }),
  listEsignSigners: defineRoute({
    id: "listEsignSigners",
    method: "GET",
    path: "/api/orgs/:orgId/esign/signers",
    section: "E-signature",
    summary: "Who may sign a security's agreement (the holder's addresses, the company's signatories), whether each was seen as a member, and the default sign-by date",
    auth: "admin",
    access: WRITE_ROLES,
    query: esignSignersQuerySchema,
    response: json(esignSignersSchema),
  }),
  listEsignEnvelopes: defineRoute({
    id: "listEsignEnvelopes",
    method: "GET",
    path: "/api/orgs/:orgId/esign/envelopes",
    section: "E-signature",
    summary: "Agreements sent for signature, newest first (one security's with ?securityId): each signer's progress, the signed copy and whether the grant was marked executed",
    auth: "admin",
    query: esignEnvelopeQuerySchema,
    response: json(esignEnvelopeListSchema),
  }),
  sendForSignature: defineRoute({
    id: "sendForSignature",
    method: "POST",
    path: "/api/orgs/:orgId/esign/envelopes",
    section: "E-signature",
    summary: "Send a prepared packet for signature through Esign: everyone the grant waits for signs, the holder first, inside Cap Table",
    auth: "admin",
    permission: "Never on the administrator's own holdings (403 self_dealing). An envelope an AI app or API client sends is never marked executed by the system",
    body: jsonBody(sendForSignatureRequestSchema),
    response: created(esignEnvelopeSchema),
    errors: ["self_dealing"],
    violations: [
      "ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "ESIGN_PACKET_NOT_OPEN", "ESIGN_PACKET_STALE",
      "SECURITY_NOT_OUTSTANDING", "NOT_EXECUTION_PENDING", "ESIGN_ENVELOPE_OPEN", "ESIGN_HOLDER_EMAIL_UNKNOWN", "ESIGN_SIGNATORY_REQUIRED",
      "ESIGN_SIGNATORY_IS_HOLDER", "ESIGN_SIGNING_DISABLED", "ESIGN_EXPIRY_INVALID", "ESIGN_PREFILL_REFUSED", "ESIGN_RECIPIENT_REFUSED",
      "ESIGN_ENVELOPE_CLOSED",
    ],
  }),
  refreshEsignEnvelope: defineRoute({
    id: "refreshEsignEnvelope",
    method: "POST",
    path: "/api/orgs/:orgId/esign/envelopes/:id/refresh",
    section: "E-signature",
    summary: "Check now: read the envelope from Esign (the tick does too), keep a signed copy, and mark a signed packet's grant executed",
    auth: "admin",
    permission: "Never on the administrator's own holdings (403 self_dealing)",
    response: json(esignEnvelopeSchema),
    errors: ["self_dealing"],
    violations: ["ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE"],
  }),
  voidEsignEnvelope: defineRoute({
    id: "voidEsignEnvelope",
    method: "POST",
    path: "/api/orgs/:orgId/esign/envelopes/:id/void",
    section: "E-signature",
    summary: "Withdraw an agreement out for signature, saying why",
    auth: "admin",
    permission: "Never on the administrator's own holdings (403 self_dealing)",
    body: jsonBody(voidEsignEnvelopeRequestSchema),
    response: json(esignEnvelopeSchema),
    version: true,
    errors: ["self_dealing"],
    violations: ["ESIGN_UNAVAILABLE", "ESIGN_NOT_SET_UP", "ESIGN_STOPPED", "ESIGN_SECRET_UNREADABLE", "ESIGN_ENVELOPE_NOT_OPEN"],
  }),
  listMySigning: defineRoute({
    id: "listMySigning",
    method: "GET",
    path: "/api/signing",
    section: "E-signature",
    summary: "Agreements waiting for the caller's signature in their company, by their sign-in address",
    auth: "identity",
    permission: "The caller's own signing requests only: the address they sign in with is the signer's, still on the company's record",
    response: json(signingTaskListSchema),
  }),
  openSigningView: defineRoute({
    id: "openSigningView",
    method: "POST",
    path: "/api/signing/:id/view",
    section: "E-signature",
    summary: "Open Esign's signing page for the caller's turn, to sign inside Cap Table",
    auth: "identity",
    permission: "The caller's own turn only, in a browser: Esign opens it only for the address they sign in with",
    response: json(signingViewSchema),
    // Each call asks Esign for a new one-time code: a replayed answer would hand back a code already used.
    idempotency: "none",
    violations: ["ESIGN_SIGNING_ENDED", "ESIGN_NOT_YOUR_TURN"],
  }),
  listAdminLinks: defineRoute({
    id: "listAdminLinks",
    method: "GET",
    path: "/api/orgs/:orgId/admin-links",
    section: "Signatories",
    summary: "Admin-to-stakeholder links (the self-dealing block)",
    auth: "admin",
    response: json(adminStakeholderLinkListSchema),
  }),
  createAdminLink: defineRoute({
    id: "createAdminLink",
    method: "POST",
    path: "/api/orgs/:orgId/admin-links",
    section: "Signatories",
    summary: "Link an admin's address to a stakeholder",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(createAdminLinkRequestSchema),
    response: created(adminStakeholderLinkSchema),
  }),
  removeAdminLink: defineRoute({
    id: "removeAdminLink",
    method: "POST",
    path: "/api/orgs/:orgId/admin-links/:id/remove",
    section: "Signatories",
    summary: "Remove an admin link",
    auth: "admin",
    adminOnly: true,
    permission: "The linked administrator cannot remove their own link (403 self_dealing); a different administrators must remove it",
    body: jsonBody(reasonRequestSchema),
    response: json(adminStakeholderLinkSchema),
    errors: ["self_dealing"],
  }),

  // Payment instructions ------------------------------------------------------------------------------------
  getPaymentInstructions: defineRoute({
    id: "getPaymentInstructions",
    method: "GET",
    path: "/api/orgs/:orgId/payment-instructions",
    section: "Payment instructions",
    summary: "The active payment instructions, a change waiting for confirmation, and earlier versions; account numbers and IBANs masked except for app admins",
    auth: "admin",
    response: json(paymentInstructionsResponseSchema),
  }),
  proposePaymentInstructions: defineRoute({
    id: "proposePaymentInstructions",
    method: "POST",
    path: "/api/orgs/:orgId/payment-instructions",
    section: "Payment instructions",
    summary: "Propose new payment instructions; one change waits for confirmation at a time",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(proposePaymentInstructionsRequestSchema),
    response: created(paymentInstructionSchema),
    violations: ["ORG_NOT_ACTIVE"],
  }),
  confirmPaymentInstructions: defineRoute({
    id: "confirmPaymentInstructions",
    method: "POST",
    path: "/api/orgs/:orgId/payment-instructions/:id/confirm",
    section: "Payment instructions",
    summary: "Confirm a proposed change, typing CONFIRM (the proposer may): it becomes active, and every app admin is told",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(confirmPaymentInstructionsRequestSchema),
    response: json(paymentInstructionSchema),
    version: true,
    confirmation: true,
    violations: ["ORG_NOT_ACTIVE"],
  }),
  rejectPaymentInstructions: defineRoute({
    id: "rejectPaymentInstructions",
    method: "POST",
    path: "/api/orgs/:orgId/payment-instructions/:id/reject",
    section: "Payment instructions",
    summary: "Reject another app admin's proposed change, with a reason",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(rejectPaymentInstructionsRequestSchema),
    response: json(paymentInstructionSchema),
    version: true,
    violations: ["ORG_NOT_ACTIVE"],
  }),
  withdrawPaymentInstructions: defineRoute({
    id: "withdrawPaymentInstructions",
    method: "POST",
    path: "/api/orgs/:orgId/payment-instructions/:id/withdraw",
    section: "Payment instructions",
    summary: "Withdraw your own proposed change",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(withdrawPaymentInstructionsRequestSchema),
    response: json(paymentInstructionSchema),
    version: true,
    violations: ["ORG_NOT_ACTIVE"],
  }),
  listStakeholders: defineRoute({
    id: "listStakeholders",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders",
    section: "Stakeholders",
    summary: "Every stakeholder, with totals, portal state and e-mail addresses",
    auth: "admin",
    permission: "E-mails are masked for RO admins not in readOnlyPii",
    query: asOfQuerySchema,
    response: json(stakeholderListSchema),
  }),
  createStakeholder: defineRoute({
    id: "createStakeholder",
    method: "POST",
    path: "/api/orgs/:orgId/stakeholders",
    section: "Stakeholders",
    summary: "Create a stakeholder with e-mail addresses",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never with the administrator's own e-mail address (403 self_dealing)",
    body: jsonBody(createStakeholderRequestSchema),
    response: created(stakeholderSchema),
    errors: ["self_dealing"],
    violations: ["OUTSIDE_COUNSEL_COMPANY_ADDRESS"],
    warnings: ["DUPLICATE_EMAIL"],
  }),
  inviteStakeholders: defineRoute({
    id: "inviteStakeholders",
    method: "POST",
    path: "/api/orgs/:orgId/stakeholders/invitations",
    section: "Stakeholders",
    summary: "Record that holders are being invited to Cap Table, and list the addresses to invite on the platform's people page",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "In a browser only. The platform sends the invitation; never on a stakeholder the admin is linked to (403 self_dealing)",
    body: jsonBody(inviteStakeholdersRequestSchema),
    response: json(stakeholderInvitationsSchema),
    errors: ["self_dealing"],
  }),
  getStakeholder: defineRoute({
    id: "getStakeholder",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id",
    section: "Stakeholders",
    summary: "Profile, e-mail addresses, holdings summary, termination, leave and exercises",
    auth: "admin",
    query: asOfQuerySchema,
    response: json(stakeholderDetailSchema),
  }),
  patchStakeholder: defineRoute({
    id: "patchStakeholder",
    method: "PATCH",
    path: "/api/orgs/:orgId/stakeholders/:id",
    section: "Stakeholders",
    summary: "Edit stakeholder profile fields",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Only an app admin changes portal access; never on a stakeholder the admin is linked to (403 self_dealing)",
    body: jsonBody(patchStakeholderRequestSchema),
    response: json(stakeholderSchema),
    version: true,
    errors: ["self_dealing"],
    violations: ["REQUIRED_STAKEHOLDER_FIELD", "OUTSIDE_COUNSEL_COMPANY_ADDRESS", "OUTSIDE_COUNSEL_CANNOT_FORCE_OPEN"],
  }),
  addStakeholderEmail: defineRoute({
    id: "addStakeholderEmail",
    method: "POST",
    path: "/api/orgs/:orgId/stakeholders/:id/emails",
    section: "Stakeholders",
    summary: "Add a stakeholder e-mail",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a stakeholder the admin is linked to, nor the admin's own address (403 self_dealing)",
    body: jsonBody(addStakeholderEmailRequestSchema),
    response: created(stakeholderEmailSchema),
    errors: ["self_dealing"],
    violations: ["OUTSIDE_COUNSEL_COMPANY_ADDRESS"],
    warnings: ["DUPLICATE_EMAIL"],
  }),
  changeStakeholderEmail: defineRoute({
    id: "changeStakeholderEmail",
    method: "POST",
    path: "/api/orgs/:orgId/stakeholders/:id/emails/:emailId/change",
    section: "Stakeholders",
    summary: "Replace an individual's own e-mail with another",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a stakeholder the admin is linked to, nor to the admin's own address (403 self_dealing)",
    body: jsonBody(changeStakeholderEmailRequestSchema),
    response: json(stakeholderEmailSchema),
    errors: ["self_dealing"],
    violations: ["OUTSIDE_COUNSEL_COMPANY_ADDRESS"],
    warnings: ["DUPLICATE_EMAIL"],
  }),
  waiveStakeholderEmailDelay: defineRoute({
    id: "waiveStakeholderEmailDelay",
    method: "POST",
    path: "/api/orgs/:orgId/stakeholders/:id/emails/:emailId/waive-delay",
    section: "Stakeholders",
    summary: "Let a recovery address sign in before its 24-hour wait ends",
    auth: "admin",
    adminOnly: true,
    permission: "Never on a stakeholder the admin is linked to (403 self_dealing)",
    body: jsonBody(waiveEmailDelayRequestSchema),
    response: json(stakeholderEmailSchema),
    errors: ["self_dealing"],
  }),
  removeStakeholderEmail: defineRoute({
    id: "removeStakeholderEmail",
    method: "POST",
    path: "/api/orgs/:orgId/stakeholders/:id/emails/:emailId/remove",
    section: "Stakeholders",
    summary: "Remove a stakeholder e-mail",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a stakeholder the admin is linked to (403 self_dealing)",
    body: jsonBody(removeStakeholderEmailRequestSchema),
    response: json(stakeholderEmailSchema),
    errors: ["self_dealing"],
  }),
  getStakeholderHoldings: defineRoute({
    id: "getStakeholderHoldings",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/holdings",
    section: "Stakeholders",
    summary: "The stakeholder's securities with admin numbers",
    auth: "admin",
    query: holdingsQuerySchema,
    response: json(stakeholderHoldingsSchema),
  }),
  previewAsStakeholder: defineRoute({
    id: "previewAsStakeholder",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/preview",
    section: "Stakeholders",
    summary: "Preview as stakeholder: exactly the PortalOverview the holder would get",
    auth: "admin",
    query: asOfQuerySchema,
    response: json(portalOverviewSchema),
  }),
  previewPortalSecurity: defineRoute({
    id: "previewPortalSecurity",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/preview/securities/:securityId",
    section: "Stakeholders",
    summary: "Preview as stakeholder: exactly the holding detail the holder would get for one of their securities",
    auth: "admin",
    query: asOfQuerySchema,
    response: json(portalSecurityDetailSchema),
  }),
  previewPortalDocuments: defineRoute({
    id: "previewPortalDocuments",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/preview/documents",
    section: "Stakeholders",
    summary: "Preview as stakeholder: exactly the documents and company resources the holder would get",
    auth: "admin",
    response: json(portalDocumentListSchema),
  }),
  previewHowToExercise: defineRoute({
    id: "previewHowToExercise",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/preview/how-to-exercise",
    section: "Stakeholders",
    summary: "Preview as stakeholder: exactly the How to exercise page the holder would get",
    auth: "admin",
    response: json(howToExerciseSchema),
  }),
  getIsoSplit: defineRoute({
    id: "getIsoSplit",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/iso-split",
    section: "Ledger and holdings",
    summary: "ISO/NSO lots by year (the $100K test)",
    auth: "admin",
    response: json(isoSplitSchema),
  }),

  // Classes, plans and vesting terms -------------------------------------------------------------------
  listStockClasses: defineRoute({
    id: "listStockClasses",
    method: "GET",
    path: "/api/orgs/:orgId/stock-classes",
    section: "Stock classes",
    summary: "Classes with authorized, issued and outstanding, reserved and available to issue",
    auth: "admin",
    query: holdingsQuerySchema,
    response: json(stockClassListSchema),
  }),
  getStockClass: defineRoute({
    id: "getStockClass",
    method: "GET",
    path: "/api/orgs/:orgId/stock-classes/:id",
    section: "Stock classes",
    summary: "A class with the history of its terms and authorized shares",
    auth: "admin",
    query: holdingsQuerySchema,
    response: json(stockClassDetailSchema),
  }),
  listStockPlans: defineRoute({
    id: "listStockPlans",
    method: "GET",
    path: "/api/orgs/:orgId/stock-plans",
    section: "Stock plans",
    summary: "Plans with size, available and outstanding",
    auth: "admin",
    query: holdingsQuerySchema,
    response: json(stockPlanListSchema),
  }),
  getStockPlan: defineRoute({
    id: "getStockPlan",
    method: "GET",
    path: "/api/orgs/:orgId/stock-plans/:id",
    section: "Stock plans",
    summary: "Capacity, the return-to-pool rules and who confirmed them, exit-window defaults, amendments",
    auth: "admin",
    query: holdingsQuerySchema,
    response: json(stockPlanDetailSchema),
  }),
  listVestingTerms: defineRoute({
    id: "listVestingTerms",
    method: "GET",
    path: "/api/orgs/:orgId/vesting-terms",
    section: "Vesting terms",
    summary: "Vesting definitions (templates=true: templates only), with the grants using each",
    auth: "admin",
    query: vestingTermsQuerySchema,
    response: json(vestingTermsListSchema),
  }),
  previewVesting: defineRoute({
    id: "previewVesting",
    method: "POST",
    path: "/api/orgs/:orgId/vesting-terms/preview",
    section: "Vesting terms",
    summary: "Expand a definition for a quantity and start date (pure: no write, no Idempotency-Key)",
    auth: "admin",
    access: READ_ROLES,
    whileFrozen: true,
    body: jsonBody(vestingPreviewRequestSchema),
    response: json(vestingPreviewResponseSchema),
    idempotency: "none",
  }),
  getVestingTerms: defineRoute({
    id: "getVestingTerms",
    method: "GET",
    path: "/api/orgs/:orgId/vesting-terms/:id",
    section: "Vesting terms",
    summary: "One vesting definition",
    auth: "admin",
    response: json(vestingTermsSchema),
  }),
  confirmVestingTerms: defineRoute({
    id: "confirmVestingTerms",
    method: "POST",
    path: "/api/orgs/:orgId/vesting-terms/:id/confirm",
    section: "Vesting terms",
    summary: "Record once that an imported template matches the plan's schedule",
    auth: "admin",
    body: jsonBody(emptyRequestSchema),
    response: json(vestingTermsSchema),
    violations: ["NOT_AN_IMPORTED_TEMPLATE"],
  }),

  // Valuations ----------------------------------------------------------------------------------------------
  listValuations: defineRoute({
    id: "listValuations",
    method: "GET",
    path: "/api/orgs/:orgId/valuations",
    section: "Valuations",
    summary: "Valuations, newest effective first, with computed status and prices",
    auth: "admin",
    response: json(valuationListSchema),
  }),
  recordValuation: defineRoute({
    id: "recordValuation",
    method: "POST",
    path: "/api/orgs/:orgId/valuations",
    section: "Valuations",
    summary: "Record a 409A valuation with its report",
    auth: "admin",
    access: WRITE_ROLES,
    body: jsonBody(recordValuationRequestSchema),
    response: created(valuationSchema),
    violations: ["COMMON_PRICE_REQUIRED", "DUPLICATE_CLASS_PRICE", "EXPIRATION_NOT_AFTER_EFFECTIVE", "VALUATION_ON_DATE_EXISTS", "DOCUMENT_ARCHIVED"],
  }),
  getFmv: defineRoute({
    id: "getFmv",
    method: "GET",
    path: "/api/orgs/:orgId/valuations/fmv",
    section: "Valuations",
    summary: "The FMV in effect on a date: the presumptively valid valuation, split-adjusted, with its status",
    auth: "admin",
    query: fmvQuerySchema,
    response: json(fmvResponseSchema),
  }),
  flagMaterialEvent: defineRoute({
    id: "flagMaterialEvent",
    method: "POST",
    path: "/api/orgs/:orgId/valuations/material-events",
    section: "Valuations",
    summary: "Flag a material event on the valuation presumptively valid on its date (review required)",
    auth: "admin",
    access: WRITE_ROLES,
    body: jsonBody(materialEventRequestSchema),
    response: json(valuationSchema),
    violations: ["NO_PRESUMPTIVELY_VALID_409A", "EVENT_DATE_IN_FUTURE", "DOCUMENT_ARCHIVED"],
  }),
  getValuation: defineRoute({
    id: "getValuation",
    method: "GET",
    path: "/api/orgs/:orgId/valuations/:id",
    section: "Valuations",
    summary: "Events, prices, documents and the grants priced with it",
    auth: "admin",
    response: json(valuationDetailSchema),
  }),
  clearValuationReview: defineRoute({
    id: "clearValuationReview",
    method: "POST",
    path: "/api/orgs/:orgId/valuations/:id/review-cleared",
    section: "Valuations",
    summary: "Clear a review with the provider's or counsel's written confirmation",
    auth: "admin",
    body: jsonBody(reviewClearedRequestSchema),
    response: json(valuationSchema),
    violations: ["NO_REVIEW_REQUIRED", "EVENT_DATE_IN_FUTURE", "DOCUMENT_ARCHIVED"],
  }),
  reverseValuationEvent: defineRoute({
    id: "reverseValuationEvent",
    method: "POST",
    path: "/api/orgs/:orgId/valuations/:id/events/:eventId/reverse",
    section: "Valuations",
    summary: "Reverse a material-event flag raised in error (once)",
    auth: "admin",
    body: jsonBody(reverseValuationEventRequestSchema),
    response: json(valuationSchema),
    confirmation: true,
    violations: ["EVENT_NOT_REVERSIBLE"],
  }),
  voidValuation: defineRoute({
    id: "voidValuation",
    method: "POST",
    path: "/api/orgs/:orgId/valuations/:id/void",
    section: "Valuations",
    summary: "Void a valuation recorded in error",
    auth: "admin",
    body: jsonBody(voidValuationRequestSchema),
    response: json(valuationSchema),
    violations: ["EVENT_DATE_IN_FUTURE", "DOCUMENT_ARCHIVED"],
  }),

  // Commands --------------------------------------------------------------------------------------------------
  terminateStakeholder: commandRoute("terminateStakeholder", COMMANDS["terminate-stakeholder"]),
  scheduleTermination: commandRoute("scheduleTermination", COMMANDS["schedule-termination"]),
  cancelScheduledTermination: commandRoute("cancelScheduledTermination", COMMANDS["cancel-scheduled-termination"]),
  exerciseOption: commandRoute("exerciseOption", COMMANDS["exercise-option"]),
  grantEquityCompensation: commandRoute("grantEquityCompensation", COMMANDS["grant-equity-compensation"]),
  cancelSecurity: commandRoute("cancelSecurity", COMMANDS["cancel-security"]),
  recordRepurchase: commandRoute("recordRepurchase", COMMANDS["record-repurchase"]),
  markExecuted: commandRoute("markExecuted", COMMANDS["mark-executed"]),
  recordLeaveOfAbsence: commandRoute("recordLeaveOfAbsence", COMMANDS["record-leave-of-absence"]),
  extendExerciseDeadline: commandRoute("extendExerciseDeadline", COMMANDS["extend-exercise-deadline"]),
  setPlanTerms: commandRoute("setPlanTerms", COMMANDS["set-plan-terms"]),
  mergeStakeholders: commandRoute("mergeStakeholders", COMMANDS["merge-stakeholders"]),
  reverseCommand: commandRoute("reverseCommand", COMMANDS["reverse-command"]),
  getReversalPreview: defineRoute({
    id: "getReversalPreview",
    method: "GET",
    path: "/api/orgs/:orgId/commands/:id/reversal-preview",
    section: "Reversals",
    summary: "The inverse transactions, dependents, effects and diffSha256 of reversing a command",
    auth: "admin",
    response: json(reversalPreviewSchema),
  }),
  getCommand: defineRoute({
    id: "getCommand",
    method: "GET",
    path: "/api/orgs/:orgId/commands/:id",
    section: "Ledger and holdings",
    summary: "A command, its transactions, dependencies, dependents and reversal",
    auth: "admin",
    response: json(commandDetailSchema),
  }),
  listExpiryRuns: defineRoute({
    id: "listExpiryRuns",
    method: "GET",
    path: "/api/orgs/:orgId/expiry-runs",
    section: "Expiry processing",
    summary: "Report-only expiry runs pending confirmation (pending or confirming), newest first",
    auth: "admin",
    response: json(expiryRunListSchema),
  }),
  getExpiryRun: defineRoute({
    id: "getExpiryRun",
    method: "GET",
    path: "/api/orgs/:orgId/expiry-runs/:runId",
    section: "Expiry processing",
    summary: "One report-only expiry run: its state and the securities it proposes to expire",
    auth: "admin",
    params: { runId: z.coerce.number().int().positive() },
    response: json(expiryRunDetailSchema),
  }),
  confirmExpiryRun: defineRoute({
    id: "confirmExpiryRun",
    method: "POST",
    path: "/api/orgs/:orgId/expiry-runs/:runId/confirm",
    section: "Expiry processing",
    summary: "Confirm a report-only expiry run: append its cancellations, optionally switch to automatic",
    auth: "admin",
    adminOnly: true,
    params: { runId: z.coerce.number().int().positive() },
    query: commandQuerySchema,
    body: jsonBody(confirmExpiryRunSchema, confirmExpiryRunDryRunSchema),
    response: json(confirmExpiryRunResponseSchema),
    ledgerGuard: true,
    violations: ["NOT_IN_EXPIRY_RUN", "NOT_EXPIRABLE"],
  }),

  processDue: defineRoute({
    id: "processDue",
    method: "POST",
    path: "/api/orgs/:orgId/process-due",
    section: "Ledger commands",
    summary: "Process due scheduled terminations and expirations",
    auth: "admin",
    idempotency: "none",
    response: json(z.object({
      localDate: z.string(),
      appliedTerminations: z.number().int().nonnegative(),
      expiredSecurities: z.number().int().nonnegative(),
      proposedExpirations: z.number().int().nonnegative(),
      remainingExpirations: z.number().int().nonnegative(),
      failures: z.number().int().nonnegative(),
    })),
  }),

  // Ledger and holdings ---------------------------------------------------------------------------------------
  getDashboard: defineRoute({
    id: "getDashboard",
    method: "GET",
    path: "/api/orgs/:orgId/dashboard",
    section: "Dashboard",
    summary: "Company metrics, needs attention, in progress and recent activity",
    auth: "admin",
    response: json(dashboardResponseSchema),
  }),
  getCapTable: defineRoute({
    id: "getCapTable",
    method: "GET",
    path: "/api/orgs/:orgId/cap-table",
    section: "Cap table",
    summary: "The cap table as of a date and as known at a seq, by tab",
    auth: "admin",
    permission: "E-mail columns follow the PII rules",
    query: capTableQuerySchema,
    response: json(capTableResponseSchema),
  }),
  getSecuritiesStatus: defineRoute({
    id: "getSecuritiesStatus",
    method: "GET",
    path: "/api/orgs/:orgId/securities-status",
    section: "Dashboard",
    summary: "Execution pending, scheduled terminations, terminated holders' shares and options, expiring",
    auth: "admin",
    response: json(securitiesStatusSchema),
  }),
  listSecurities: defineRoute({
    id: "listSecurities",
    method: "GET",
    path: "/api/orgs/:orgId/securities",
    section: "Ledger and holdings",
    summary: "Every security with its numbers (a whole list; the SPA filters)",
    auth: "admin",
    query: securityListQuerySchema,
    response: json(securityListSchema),
  }),
  getSecurity: defineRoute({
    id: "getSecurity",
    method: "GET",
    path: "/api/orgs/:orgId/securities/:id",
    section: "Ledger and holdings",
    summary: "Terms, numbers, execution status, deadlines, lineage, certificate, legends, documents, provenance",
    auth: "admin",
    query: holdingsQuerySchema,
    response: json(securityDetailSchema),
  }),
  getSecurityVesting: defineRoute({
    id: "getSecurityVesting",
    method: "GET",
    path: "/api/orgs/:orgId/securities/:id/vesting",
    section: "Ledger and holdings",
    summary: "Vesting events with cumulative totals, accelerations and the stop",
    auth: "admin",
    query: asOfQuerySchema,
    response: json(securityVestingSchema),
  }),
  getSecurityTimeline: defineRoute({
    id: "getSecurityTimeline",
    method: "GET",
    path: "/api/orgs/:orgId/securities/:id/timeline",
    section: "Ledger and holdings",
    summary: "Transactions on the lot and its lineage, oldest first, with reversals, signature acts and document events",
    auth: "admin",
    response: json(securityTimelineSchema),
  }),
  getTerminationPreview: defineRoute({
    id: "getTerminationPreview",
    method: "GET",
    path: "/api/orgs/:orgId/securities/:id/termination-preview",
    section: "Ledger and holdings",
    summary: "Vested, unvested, exercisable, contractual and ISO deadlines, repurchaseable on a termination date",
    auth: "admin",
    query: terminationPreviewQuerySchema,
    response: json(terminationPreviewSchema),
  }),
  listTransactions: defineRoute({
    id: "listTransactions",
    method: "GET",
    path: "/api/orgs/:orgId/transactions",
    section: "Ledger and holdings",
    summary: "The ledger, newest seq first",
    auth: "admin",
    query: transactionListQuerySchema,
    response: json(transactionPageSchema),
    pagination: true,
  }),
  getTransaction: defineRoute({
    id: "getTransaction",
    method: "GET",
    path: "/api/orgs/:orgId/transactions/:id",
    section: "Ledger and holdings",
    summary: "One transaction: payload, hashes, prevHash, command, reversal",
    auth: "admin",
    response: json(transactionDetailSchema),
  }),
  listExercises: defineRoute({
    id: "listExercises",
    method: "GET",
    path: "/api/orgs/:orgId/exercises",
    section: "Ledger and holdings",
    summary: "Every exercise, migrated and recorded",
    auth: "admin",
    query: exercisesQuerySchema,
    response: json(exerciseListSchema),
  }),
  listExerciseRequests: defineRoute({
    id: "listExerciseRequests",
    method: "GET",
    path: "/api/orgs/:orgId/exercise-requests",
    section: "Ledger and holdings",
    summary: "Migrated exercise requests, read-only",
    auth: "admin",
    response: json(exerciseRequestListSchema),
  }),
  getExerciseRequest: defineRoute({
    id: "getExerciseRequest",
    method: "GET",
    path: "/api/orgs/:orgId/exercise-requests/:id",
    section: "Ledger and holdings",
    summary: "One migrated exercise request",
    auth: "admin",
    response: json(exerciseRequestSchema),
  }),
  listSignatureRequests: defineRoute({
    id: "listSignatureRequests",
    method: "GET",
    path: "/api/orgs/:orgId/signature-requests",
    section: "Ledger and holdings",
    summary: "Pulley's signature state at the freeze (immutable evidence)",
    auth: "admin",
    query: securityFilterQuerySchema,
    response: json(signatureRequestListSchema),
  }),
  listCertificates: defineRoute({
    id: "listCertificates",
    method: "GET",
    path: "/api/orgs/:orgId/certificates",
    section: "Ledger and holdings",
    summary: "Migrated certificates; view only",
    auth: "admin",
    response: json(certificateListSchema),
  }),
  listLegends: defineRoute({
    id: "listLegends",
    method: "GET",
    path: "/api/orgs/:orgId/legends",
    section: "Ledger and holdings",
    summary: "Migrated legends; view only",
    auth: "admin",
    response: json(legendListSchema),
  }),
  listCertificateTerms: defineRoute({
    id: "listCertificateTerms",
    method: "GET",
    path: "/api/orgs/:orgId/certificate-terms",
    section: "Ledger and holdings",
    summary: "Migrated certificate terms; view only",
    auth: "admin",
    response: json(legendListSchema),
  }),
  listElections83b: defineRoute({
    id: "listElections83b",
    method: "GET",
    path: "/api/orgs/:orgId/elections-83b",
    section: "Ledger and holdings",
    summary: "Migrated 83(b) records; view only",
    auth: "admin",
    query: securityFilterQuerySchema,
    response: json(election83bListSchema),
  }),
  listOrgAudit: defineRoute({
    id: "listOrgAudit",
    method: "GET",
    path: "/api/orgs/:orgId/audit",
    section: "Ledger and holdings",
    summary: "The org's audit log, newest first",
    auth: "admin",
    permission: "Personal data masked for RO admins outside readOnlyPii",
    query: orgAuditQuerySchema,
    response: json(auditPageSchema),
    pagination: true,
  }),

  // Mail ------------------------------------------------------------------------------------------------------
  listNotifications: defineRoute({
    id: "listNotifications",
    method: "GET",
    path: "/api/orgs/:orgId/notifications",
    section: "Mail",
    summary: "Messages the holder-mail hold keeps back, or that failed for good, newest first",
    auth: "admin",
    adminOnly: true,
    query: notificationListQuerySchema,
    response: json(notificationListSchema),
    pagination: true,
  }),
  releaseNotifications: defineRoute({
    id: "releaseNotifications",
    method: "POST",
    path: "/api/orgs/:orgId/notifications/release",
    section: "Mail",
    summary: "Send held messages (the holder-mail hold must be off)",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(releaseNotificationsRequestSchema),
    response: json(notificationItemsSchema),
    violations: ["HOLD_ON"],
  }),
  discardNotifications: defineRoute({
    id: "discardNotifications",
    method: "POST",
    path: "/api/orgs/:orgId/notifications/discard",
    section: "Mail",
    summary: "Discard held messages, with a reason; they are never sent",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(discardNotificationsRequestSchema),
    response: json(notificationItemsSchema),
  }),
  resendNotification: defineRoute({
    id: "resendNotification",
    method: "POST",
    path: "/api/orgs/:orgId/notifications/:id/resend",
    section: "Mail",
    summary: "Send a message that failed for good again, as a new message",
    auth: "admin",
    adminOnly: true,
    response: json(notificationViewSchema),
    violations: ["NOT_RESENDABLE"],
  }),

  // Documents -------------------------------------------------------------------------------------------------
  uploadDocument: defineRoute({
    id: "uploadDocument",
    method: "POST",
    path: "/api/orgs/:orgId/documents",
    section: "Documents",
    summary: "Upload a document: a raw body up to 10 MiB with X-Filename, X-Document-Kind and X-Content-SHA256",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: rawBody(uploadHeadersSchema, LIMITS.uploadBytes),
    response: created(documentSchema),
    errors: ["self_dealing"],
  }),
  listDocuments: defineRoute({
    id: "listDocuments",
    method: "GET",
    path: "/api/orgs/:orgId/documents",
    section: "Documents",
    summary: "Documents, newest first",
    auth: "admin",
    query: documentListQuerySchema,
    response: json(documentPageSchema),
    pagination: true,
  }),
  getDocument: defineRoute({
    id: "getDocument",
    method: "GET",
    path: "/api/orgs/:orgId/documents/:id",
    section: "Documents",
    summary: "Metadata, links and versions",
    auth: "admin",
    response: json(documentDetailSchema),
  }),
  patchDocument: defineRoute({
    id: "patchDocument",
    method: "PATCH",
    path: "/api/orgs/:orgId/documents/:id",
    section: "Documents",
    summary: "Edit metadata, folder and archived state",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: jsonBody(patchDocumentRequestSchema),
    response: json(documentSchema),
    version: true,
    violations: ["DOCUMENT_FROZEN"],
    errors: ["self_dealing"],
  }),
  freezeDocument: defineRoute({
    id: "freezeDocument",
    method: "POST",
    path: "/api/orgs/:orgId/documents/:id/freeze",
    section: "Documents",
    summary: "Freeze: the details and the live links become final, under a manifest's SHA-256 (a frozen document answers as it is)",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: jsonBody(freezeDocumentRequestSchema),
    response: json(documentSchema),
    version: true,
    errors: ["self_dealing"],
  }),
  addDocumentLink: defineRoute({
    id: "addDocumentLink",
    method: "POST",
    path: "/api/orgs/:orgId/documents/:id/links",
    section: "Documents",
    summary: "Link a document to a target (append-only)",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: jsonBody(addDocumentLinkRequestSchema),
    response: json(documentSchema),
    violations: ["MULTIPLE_HOLDERS", "DOCUMENT_IS_COMPANY_RESOURCE"],
    errors: ["self_dealing"],
  }),
  revokeDocumentLink: defineRoute({
    id: "revokeDocumentLink",
    method: "POST",
    path: "/api/orgs/:orgId/documents/:id/links/:linkId/revoke",
    section: "Documents",
    summary: "Revoke a live link once (an import link too); one the freeze captured is permanent",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: jsonBody(revokeLinkRequestSchema),
    response: json(documentSchema),
    violations: ["LINK_PERMANENT"],
    errors: ["self_dealing"],
  }),
  setHolderVisibility: defineRoute({
    id: "setHolderVisibility",
    method: "POST",
    path: "/api/orgs/:orgId/documents/:id/holder-visibility",
    section: "Documents",
    summary: "Show or hide a document in the portal",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Company resources (no holder link): administrators only, from the portal settings page; never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: jsonBody(holderVisibilityRequestSchema),
    response: json(documentSchema),
    version: true,
    violations: ["MULTIPLE_HOLDERS"],
    errors: ["self_dealing"],
  }),
  uploadDocumentVersion: defineRoute({
    id: "uploadDocumentVersion",
    method: "POST",
    path: "/api/orgs/:orgId/documents/:id/versions",
    section: "Documents",
    summary: "Upload a new version: a new document superseding this one, which stays",
    auth: "admin",
    access: WRITE_ROLES,
    permission: "Never on a document linked to the admin's own stakeholder record (403 self_dealing)",
    body: rawBody(uploadHeadersSchema, LIMITS.uploadBytes),
    response: created(documentSchema),
    errors: ["self_dealing"],
  }),
  downloadDocument: defineRoute({
    id: "downloadDocument",
    method: "GET",
    path: "/api/orgs/:orgId/documents/:id/download",
    section: "Documents",
    summary: "Stream the bytes, audited before delivery: 60 downloads a minute per person",
    auth: "admin",
    permission: "For RO admins a download counts as an export too (10 a minute, 100 an hour)",
    response: file(DOCUMENT_CONTENT_TYPES, downloadResponseHeadersSchema),
    errors: ["rate_limited"],
  }),
  issueTransfer: defineRoute({
    id: "issueTransfer",
    method: "POST",
    path: "/api/orgs/:orgId/transfers",
    section: "Documents",
    summary: "A one-time link for an AI app to send or fetch one file (a document, a report, a snapshot's full JSON): used once, within 15 minutes, with the token in X-Transfer-Token",
    auth: "admin",
    access: READ_ROLES,
    whileFrozen: true,
    permission: "AI apps only. Checked as the route it stands for, when issued and again when used; an upload needs RW access, and the person must still be a member",
    body: jsonBody(issueTransferRequestSchema),
    response: created(transferSchema),
    // A replayed answer would hand back a token already spent, or one meant for another call.
    idempotency: "none",
    errors: ["self_dealing"],
  }),
  listCollections: defineRoute({
    id: "listCollections",
    method: "GET",
    path: "/api/orgs/:orgId/collections",
    section: "Documents",
    summary: "Folders and migrated template groups",
    auth: "admin",
    response: json(documentCollectionListSchema),
  }),
  createCollection: defineRoute({
    id: "createCollection",
    method: "POST",
    path: "/api/orgs/:orgId/collections",
    section: "Documents",
    summary: "Create a folder",
    auth: "admin",
    access: WRITE_ROLES,
    body: jsonBody(createCollectionRequestSchema),
    response: created(documentCollectionSchema),
  }),
  patchCollection: defineRoute({
    id: "patchCollection",
    method: "PATCH",
    path: "/api/orgs/:orgId/collections/:id",
    section: "Documents",
    summary: "Rename, move or archive a folder (template groups are read-only)",
    auth: "admin",
    access: WRITE_ROLES,
    body: jsonBody(patchCollectionRequestSchema),
    response: json(documentCollectionSchema),
    version: true,
    violations: ["COLLECTION_CYCLE"],
  }),

  // Reports ---------------------------------------------------------------------------------------------------
  runReport: defineRoute({
    id: "runReport",
    method: "GET",
    path: "/api/orgs/:orgId/reports/:reportKey",
    section: "Reports",
    summary: "Run one of the six current-release exports (CSV, XLSX or JSON), audited before the first byte: 10 a minute and 100 an hour per person",
    auth: "admin",
    permission: "Console administrators may include PII; holder access cannot run reports",
    params: { reportKey: reportKeySchema },
    query: reportQuerySchema,
    response: file(Object.values(REPORT_CONTENT_TYPES), exportResponseHeadersSchema, reportJsonSchema),
    errors: ["payload_too_large", "rate_limited"],
  }),
  listSnapshots: defineRoute({
    id: "listSnapshots",
    method: "GET",
    path: "/api/orgs/:orgId/snapshots",
    section: "Reports",
    summary: "Snapshots of the cap table, newest first",
    auth: "admin",
    response: json(snapshotListSchema),
  }),
  createSnapshot: defineRoute({
    id: "createSnapshot",
    method: "POST",
    path: "/api/orgs/:orgId/snapshots",
    section: "Reports",
    summary: "Take a snapshot as of a date: its JSON is kept as a frozen document",
    auth: "admin",
    access: WRITE_ROLES,
    body: jsonBody(createSnapshotRequestSchema),
    response: created(snapshotSchema),
    violations: ["SNAPSHOT_DATE_IN_FUTURE"],
  }),
  getSnapshot: defineRoute({
    id: "getSnapshot",
    method: "GET",
    path: "/api/orgs/:orgId/snapshots/:id",
    section: "Reports",
    summary: "A snapshot's summary: as-of date, ledger seq and head hash, engine version",
    auth: "admin",
    response: json(snapshotSchema),
  }),
  getSnapshotFull: defineRoute({
    id: "getSnapshotFull",
    method: "GET",
    path: "/api/orgs/:orgId/snapshots/:id/full",
    section: "Reports",
    summary: "The snapshot's full JSON, checked against its SHA-256: an export, audited and counted (10 a minute, 100 an hour)",
    auth: "admin",
    response: file(["application/json"], exportResponseHeadersSchema),
    errors: ["rate_limited"],
  }),
  getStakeholderTaxId: defineRoute({
    id: "getStakeholderTaxId",
    method: "GET",
    path: "/api/orgs/:orgId/stakeholders/:id/tax-id",
    section: "Tax forms",
    summary: "A stakeholder's tax id for Form 3921: its kind and last four digits, never more",
    auth: "admin",
    adminOnly: true,
    response: json(stakeholderTaxIdResponseSchema),
  }),
  setStakeholderTaxId: defineRoute({
    id: "setStakeholderTaxId",
    method: "PUT",
    path: "/api/orgs/:orgId/stakeholders/:id/tax-id",
    section: "Tax forms",
    summary: "Save a stakeholder's SSN or ITIN, sealed; the answer and the audit show its last four digits only",
    auth: "admin",
    adminOnly: true,
    permission: "Never the administrator's own (403 self_dealing): a holder enters theirs in My portfolio. In a browser only",
    body: jsonBody(setTaxIdRequestSchema),
    response: json(stakeholderTaxIdResponseSchema),
    errors: ["self_dealing"],
  }),
  importTaxIds: defineRoute({
    id: "importTaxIds",
    method: "POST",
    path: "/api/orgs/:orgId/tax-ids/import",
    section: "Tax forms",
    summary: "Save tax ids, and optionally addresses, from rows the browser read from a CSV; bad rows are refused by line, without echoing the number",
    auth: "admin",
    adminOnly: true,
    permission: "In a browser only. No file is sent or kept; an address is saved as an audited stakeholder edit",
    body: jsonBody(importTaxIdsRequestSchema),
    response: json(importTaxIdsResponseSchema),
  }),
  getTaxSettings: defineRoute({
    id: "getTaxSettings",
    method: "GET",
    path: "/api/orgs/:orgId/tax-settings",
    section: "Tax forms",
    summary: "The company's tax settings: Box 6's corporation and the consent disclosure",
    auth: "admin",
    adminOnly: true,
    response: json(taxSettingsSchema),
  }),
  saveTaxSettings: defineRoute({
    id: "saveTaxSettings",
    method: "PUT",
    path: "/api/orgs/:orgId/tax-settings",
    section: "Tax forms",
    summary: "Save Box 6's corporation (only when it isn't the company) and the disclosure holders consent to before their statements come electronically",
    auth: "admin",
    adminOnly: true,
    permission: "In a browser only",
    body: jsonBody(saveTaxSettingsRequestSchema),
    response: json(taxSettingsSchema),
    version: true,
  }),
  getTaxForms: defineRoute({
    id: "getTaxForms",
    method: "GET",
    path: "/api/orgs/:orgId/tax-forms",
    section: "Tax forms",
    summary: "A tax year's Forms 3921: drafts, issued forms and corrections, their checks, the IRIS uploads and the corrections list",
    auth: "admin",
    adminOnly: true,
    query: taxFormsQuerySchema,
    response: json(taxFormsResponseSchema),
  }),
  prepareTaxForms: defineRoute({
    id: "prepareTaxForms",
    method: "POST",
    path: "/api/orgs/:orgId/tax-forms/prepare",
    section: "Tax forms",
    summary: "Write or refresh the year's drafts from the ledger: one per ISO portion of an unreversed exercise within the ISO deadline",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(taxYearRequestSchema),
    response: json(taxFormsActionResponseSchema),
    violations: ["TAX_YEAR_MARKED"],
  }),
  issueTaxForms: defineRoute({
    id: "issueTaxForms",
    method: "POST",
    path: "/api/orgs/:orgId/tax-forms/issue",
    section: "Tax forms",
    summary: "Issue the drafts that pass their checks, typing the tax year: each gets its Copy B, and goes out electronically or on paper",
    auth: "admin",
    adminOnly: true,
    permission: "Up to 50 forms a call: call it again for the rest",
    body: jsonBody(confirmedTaxYearRequestSchema),
    response: json(issueTaxFormsResponseSchema),
    confirmation: true,
    violations: ["TAX_YEAR_MARKED", "TAX_FORMS_NOT_PREPARED"],
  }),
  correctTaxForm: defineRoute({
    id: "correctTaxForm",
    method: "POST",
    path: "/api/orgs/:orgId/tax-forms/:id/correct",
    section: "Tax forms",
    summary: "Issue a CORRECTED form from the ledger now, with the same account number; zero amounts when its exercise was reversed",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(taxFormVersionRequestSchema),
    response: json(taxFormsActionResponseSchema),
    version: true,
    violations: ["TAX_YEAR_MARKED", "TAX_FORM_UNCHANGED", "TAX_FORM_CHECKS"],
  }),
  recordTaxFormMailed: defineRoute({
    id: "recordTaxFormMailed",
    method: "POST",
    path: "/api/orgs/:orgId/tax-forms/:id/mailed",
    section: "Tax forms",
    summary: "Record that a paper Copy B was mailed",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(taxFormVersionRequestSchema),
    response: json(taxFormsActionResponseSchema),
    version: true,
  }),
  downloadTaxFormPrintPack: defineRoute({
    id: "downloadTaxFormPrintPack",
    method: "GET",
    path: "/api/orgs/:orgId/tax-forms/print-pack",
    section: "Tax forms",
    summary: "One PDF of the year's paper Copy Bs not mailed yet, or of the forms named, for mailing",
    auth: "admin",
    adminOnly: true,
    query: taxFormPrintPackQuerySchema,
    response: file(["application/pdf"], exportResponseHeadersSchema),
  }),
  exportTaxForms: defineRoute({
    id: "exportTaxForms",
    method: "POST",
    path: "/api/orgs/:orgId/tax-forms/export",
    section: "Tax forms",
    summary: "The year's originals as the IRS's Form 3921 CSV for IRIS, with whole tax ids, typing the tax year; checked against the template's header row",
    auth: "admin",
    adminOnly: true,
    permission: "In a browser only. Made on request and never stored; audited with its count",
    body: jsonBody(exportTaxFormsRequestSchema),
    response: file(["text/csv"], exportResponseHeadersSchema),
    idempotency: "none",
    confirmation: true,
    violations: ["TAX_YEAR_MARKED", "TAX_TEMPLATE_MISMATCH", "TAX_UPLOAD_WAITING", "TAX_EXPORT_EMPTY", "TAX_ID_UNREADABLE"],
  }),
  recordTaxFormUpload: defineRoute({
    id: "recordTaxFormUpload",
    method: "POST",
    path: "/api/orgs/:orgId/tax-form-uploads/:id/status",
    section: "Tax forms",
    summary: "Record an IRIS upload's step: not uploaded, submitted with its receipt id, or IRIS's status, with a note",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(recordUploadRequestSchema),
    response: json(taxFormsActionResponseSchema),
    version: true,
    violations: ["TAX_UPLOAD_STEP", "TAX_UPLOAD_LATER_HOLDS"],
  }),
  submitTaxFormCorrection: defineRoute({
    id: "submitTaxFormCorrection",
    method: "POST",
    path: "/api/orgs/:orgId/tax-forms/:id/submit-correction",
    section: "Tax forms",
    summary: "Record a filed form's correction as submitted in the IRIS portal, with its receipt id",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(submitCorrectionRequestSchema),
    response: json(taxFormsActionResponseSchema),
    violations: ["TAX_CORRECTION_NOT_LISTED", "TAX_UPLOAD_WAITING"],
  }),
  settleTaxFormError: defineRoute({
    id: "settleTaxFormError",
    method: "POST",
    path: "/api/orgs/:orgId/tax-form-uploads/:uploadId/records/:id/settle",
    section: "Tax forms",
    summary: "Settle a form IRIS accepted with errors, with a note, when it needs no change",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(settleRecordRequestSchema),
    response: json(taxFormsActionResponseSchema),
    violations: ["TAX_ERROR_NOT_OPEN"],
  }),
  markTaxYear: defineRoute({
    id: "markTaxYear",
    method: "POST",
    path: "/api/orgs/:orgId/tax-years/mark",
    section: "Tax forms",
    summary: "Mark a tax year as handled outside Cap Table, typing it, with a note: its drafts go, and the ledger's list of its forms is kept",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(markTaxYearRequestSchema),
    response: json(taxFormsActionResponseSchema),
    confirmation: true,
    violations: ["TAX_YEAR_HAS_FORMS", "TAX_YEAR_MARKED"],
  }),
  acceptTaxYear: defineRoute({
    id: "acceptTaxYear",
    method: "POST",
    path: "/api/orgs/:orgId/tax-years/accept",
    section: "Tax forms",
    summary: "Accept the ledger's current list for a marked year, once its corrections and new forms are filed outside, typing the year, with a note",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(markTaxYearRequestSchema),
    response: json(taxFormsActionResponseSchema),
    confirmation: true,
    violations: ["TAX_YEAR_NOT_MARKED"],
  }),
  clearTaxYear: defineRoute({
    id: "clearTaxYear",
    method: "POST",
    path: "/api/orgs/:orgId/tax-years/clear",
    section: "Tax forms",
    summary: "Clear a year's mark, typing the year: Prepare, Issue and Export then run for it",
    auth: "admin",
    adminOnly: true,
    body: jsonBody(confirmedTaxYearRequestSchema),
    response: json(taxFormsActionResponseSchema),
    confirmation: true,
    violations: ["TAX_YEAR_NOT_MARKED"],
  }),
  getPortalOverview: defineRoute({
    id: "getPortalOverview",
    method: "GET",
    path: "/api/portal/overview",
    section: "Holder portal",
    summary: "The caller's holdings across every matched org (allowlist schema)",
    auth: "holder",
    permission: HOLDER_PERMISSION,
    query: asOfQuerySchema,
    response: json(portalOverviewSchema),
  }),
  getPortalSecurity: defineRoute({
    id: "getPortalSecurity",
    method: "GET",
    path: "/api/portal/orgs/:orgId/securities/:id",
    section: "Holder portal",
    summary: "One of the caller's own securities, with its holding detail",
    auth: "holder",
    permission: HOLDER_PERMISSION,
    query: asOfQuerySchema,
    response: json(portalSecurityDetailSchema),
  }),
  listPortalDocuments: defineRoute({
    id: "listPortalDocuments",
    method: "GET",
    path: "/api/portal/orgs/:orgId/documents",
    section: "Holder portal",
    summary: "The caller's documents plus company resources",
    auth: "holder",
    permission: HOLDER_PERMISSION,
    response: json(portalDocumentListSchema),
  }),
  getHowToExercise: defineRoute({
    id: "getHowToExercise",
    method: "GET",
    path: "/api/portal/orgs/:orgId/how-to-exercise",
    section: "Holder portal",
    summary: "How to exercise: text, counsel's notice form, the active payment instructions, the company contact",
    auth: "holder",
    permission: HOLDER_PERMISSION,
    response: json(howToExerciseSchema),
  }),
  getPortalTax: defineRoute({
    id: "getPortalTax",
    method: "GET",
    path: "/api/portal/orgs/:orgId/tax",
    section: "Holder portal",
    summary: "The caller's tax page: their tax id's last four digits, the consent disclosure and their answer, and their Forms 3921",
    auth: "holder",
    permission: HOLDER_PERMISSION,
    response: json(portalTaxSchema),
  }),
  setPortalTaxId: defineRoute({
    id: "setPortalTaxId",
    method: "PUT",
    path: "/api/portal/orgs/:orgId/tax-id",
    section: "Holder portal",
    summary: "Save the caller's own SSN or ITIN, sealed, for their Form 3921",
    auth: "holder",
    permission: `${HOLDER_PERMISSION}. In a browser only`,
    body: jsonBody(setTaxIdRequestSchema),
    response: json(portalTaxIdResponseSchema),
  }),
  saveTaxConsent: defineRoute({
    id: "saveTaxConsent",
    method: "POST",
    path: "/api/portal/orgs/:orgId/tax-consent",
    section: "Holder portal",
    summary: "Consent to tax statements electronically under the disclosure shown, or withdraw: then they come on paper",
    auth: "holder",
    permission: `${HOLDER_PERMISSION}. In a browser only`,
    body: jsonBody(taxConsentRequestSchema),
    response: json(taxConsentResponseSchema),
    errors: ["conflict"],
  }),
  recordPortalVisit: defineRoute({
    id: "recordPortalVisit",
    method: "POST",
    path: "/api/portal/orgs/:orgId/visits",
    section: "Holder portal",
    summary: "Record the caller's visit to their holdings; the first answers the company's privacy notice to show",
    auth: "holder",
    whileFrozen: true,
    permission: `${HOLDER_PERMISSION}. In a browser only; once per person and company`,
    response: json(portalVisitSchema),
  }),
  downloadPortalDocument: defineRoute({
    id: "downloadPortalDocument",
    method: "GET",
    path: "/api/portal/documents/:id/download",
    section: "Holder portal",
    summary: "Stream a document the caller may see, audited before delivery: 60 downloads a minute per person",
    auth: "holder",
    permission: HOLDER_PERMISSION,
    response: file(DOCUMENT_CONTENT_TYPES, downloadResponseHeadersSchema),
    errors: ["rate_limited"],
  }),

  // Audit and system -----------------------------------------------------------------------------------------
  verifyLedger: defineRoute({
    id: "verifyLedger",
    method: "POST",
    path: "/api/admin/orgs/:orgId/verify-ledger",
    section: "Audit and system",
    summary: "Verify an org's ledger now: the chain, the checkpoints and a sample of documents",
    auth: "admin",
    whileFrozen: true,
    response: json(ledgerVerificationSchema),
  }),
  getSystemStatus: defineRoute({
    id: "getSystemStatus",
    method: "GET",
    path: "/api/orgs/:orgId/system",
    section: "Audit and system",
    summary: "The scheduled work, the freeze, the last checkpoint and the last verification",
    auth: "admin",
    adminOnly: true,
    response: json(systemStatusSchema),
  }),
  setKillSwitches: defineRoute({
    id: "setKillSwitches",
    method: "POST",
    path: "/api/orgs/:orgId/kill-switches",
    section: "Audit and system",
    summary: "Freeze the company's records for an incident, or lift the freeze; turn the holder-mail hold or the holder view on or off",
    auth: "admin",
    adminOnly: true,
    whileFrozen: true,
    permission: "While frozen, nobody records changes, due items wait and no mail is sent",
    body: jsonBody(killSwitchesRequestSchema),
    response: json(orgSchema),
    version: true,
  }),
  getApprovedStaff: defineRoute({
    id: "getApprovedStaff",
    method: "GET",
    path: "/api/orgs/:orgId/approved-staff",
    section: "Audit and system",
    summary: "The approved staff list, and the people seen with staff access with how each compares with it",
    auth: "admin",
    adminOnly: true,
    response: json(approvedStaffSchema),
  }),
  saveApprovedStaff: defineRoute({
    id: "saveApprovedStaff",
    method: "POST",
    path: "/api/orgs/:orgId/approved-staff",
    section: "Audit and system",
    summary: "Replace the approved staff list; the first save turns the check on",
    auth: "admin",
    adminOnly: true,
    whileFrozen: true,
    body: jsonBody(saveApprovedStaffRequestSchema),
    response: json(approvedStaffSchema),
    version: true,
  }),

} as const;

export type Routes = typeof routes;
export type RouteId = keyof Routes;

/** Every route served by the app. */
export const ROUTE_TABLE: readonly AnyRoute[] = Object.values(routes as Record<string, AnyRoute>);

const BY_ID = new Map(ROUTE_TABLE.map((route) => [route.id, route]));
export function routeById(id: string): AnyRoute | undefined {
  return BY_ID.get(id);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pathPattern = (path: string) =>
  new RegExp(`^${path.split("/").map((segment) => (segment.startsWith(":") ? "[^/]+" : escapeRegExp(segment))).join("/")}$`);
const PATTERNS = ROUTE_TABLE.map((route) => ({ route, pattern: pathPattern(route.path) }));

/** The route a request is for: the first in the table's order whose method and path match (HEAD is a GET). */
export function routeFor(method: string, pathname: string): AnyRoute | undefined {
  const wanted = method === "HEAD" ? "GET" : method;
  return PATTERNS.find(({ route, pattern }) => route.method === wanted && pattern.test(pathname))?.route;
}

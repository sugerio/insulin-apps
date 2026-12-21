import "./zod-config.ts";
import { z } from "zod";
import { linkTargetSchema } from "./common.ts";
import {
  COLLECTION_KINDS,
  COLLECTION_SOURCES,
  DOCUMENT_SOURCES,
  DOCUMENT_VISIBILITY_SCOPES,
  documentContentTypeSchema,
  documentKindSchema,
  documentLinkRoleSchema,
  linkTargetTypeSchema,
  uploadContentTypeSchema,
} from "./enums.ts";
import { LIMITS } from "./http.ts";
import {
  epochMsSchema,
  listSchema,
  pageQueryShape,
  pageSchema,
  queryBooleanSchema,
  sha256HexSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.ts";

// Documents and records (the API contract). Uploads are a raw body with headers (`uploadHeadersSchema` in http.ts). A
// Holders see a document only when it is holder-visible and linked to them alone, or
// a company resource (holder-visible with no holder link); one linked to two or more holders is never visible.

export const documentLinkSchema = z.object({
  id: uuidSchema,
  role: documentLinkRoleSchema,
  targetType: linkTargetTypeSchema,
  targetId: uuidSchema,
  createdAt: epochMsSchema,
  createdBy: z.string().nullable(),
  // The freeze captured it: permanent, never revoked.
  capturedAtFreeze: z.boolean(),
  revokedAt: epochMsSchema.nullable(),
  revokeReason: z.string().nullable(),
});
export type DocumentLink = z.infer<typeof documentLinkSchema>;

/** A link to the import batch a document came from: provenance, revoked like any link. Only app admins see one. */
export const documentImportLinkSchema = z.object({
  id: uuidSchema,
  role: documentLinkRoleSchema,
  importBatchId: z.string(),
  createdAt: epochMsSchema,
  createdBy: z.string().nullable(),
  capturedAtFreeze: z.boolean(),
  revokedAt: epochMsSchema.nullable(),
  revokeReason: z.string().nullable(),
});
export type DocumentImportLink = z.infer<typeof documentImportLinkSchema>;

export const documentSchema = z.object({
  id: uuidSchema,
  filename: z.string(),
  contentType: documentContentTypeSchema,
  byteSize: z.number().int().positive(),
  sha256: sha256HexSchema,
  kind: documentKindSchema,
  source: z.enum(DOCUMENT_SOURCES),
  holderVisible: z.boolean(),
  visibilityScope: z.enum(DOCUMENT_VISIBILITY_SCOPES),
  collectionId: uuidSchema.nullable(),
  versionLabel: z.string().nullable(),
  supersedesDocumentId: uuidSchema.nullable(),
  description: z.string().nullable(),
  sourceCreatedAt: epochMsSchema.nullable(),
  uploadedBy: z.string().nullable(),
  createdAt: epochMsSchema,
  archivedAt: epochMsSchema.nullable(),
  // The freeze: from then on the details and the links it had are final, under the manifest's SHA-256.
  frozenAt: epochMsSchema.nullable(),
  frozenManifestSha256: sha256HexSchema.nullable(),
  // The import batch it came from, when an import brought it.
  importBatchId: z.string().nullable(),
  // Only app admins open it: an import's archive or report, import evidence, or a document in a restricted folder.
  adminsOnly: z.boolean(),
  links: z.array(documentLinkSchema),
  importLinks: z.array(documentImportLinkSchema),
  importedFromPulley: z.boolean(),
  version: versionSchema,
});
export type Document = z.infer<typeof documentSchema>;

/** `GET …/documents/:id`: metadata, links and the other versions of the same document. */
export const documentDetailSchema = documentSchema.extend({
  versions: z.array(
    z.object({ id: uuidSchema, versionLabel: z.string().nullable(), createdAt: epochMsSchema, supersedesDocumentId: uuidSchema.nullable() }),
  ),
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

/** `GET …/documents?…`: newest first. */
export const documentListQuerySchema = z
  .object({
    collectionId: uuidSchema.optional(),
    kind: documentKindSchema.optional(),
    targetType: linkTargetTypeSchema.optional(),
    targetId: uuidSchema.optional(),
    includeArchived: queryBooleanSchema.optional(),
    ...pageQueryShape,
  })
  .refine((query) => (query.targetType === undefined) === (query.targetId === undefined), "Send targetType and targetId together");
export const documentPageSchema = pageSchema(documentSchema);
export type DocumentPage = z.infer<typeof documentPageSchema>;

/**
 * `PATCH …/documents/:id`: update metadata, folder or archived state.
 */
export const patchDocumentRequestSchema = z
  .strictObject({
    version: versionSchema,
    filename: z.string().trim().min(1).max(255).optional(),
    kind: documentKindSchema.optional(),
    description: z.string().max(2000).nullable().optional(),
    versionLabel: z.string().max(40).nullable().optional(),
    collectionId: uuidSchema.nullable().optional(),
    archived: z.boolean().optional(),
  })
  .refine(({ version: _version, ...fields }) => Object.values(fields).some((value) => value !== undefined), "Nothing to update");
export type PatchDocumentRequest = z.output<typeof patchDocumentRequestSchema>;
export type PatchDocumentRequestInput = z.input<typeof patchDocumentRequestSchema>;

/** `POST …/documents/:id/freeze`: the version read; its details and live links become final. */
export const freezeDocumentRequestSchema = z.strictObject({ version: versionSchema });
export type FreezeDocumentRequest = z.output<typeof freezeDocumentRequestSchema>;

/** `POST …/documents/:id/links`: append-only. */
export const addDocumentLinkRequestSchema = z.strictObject({ role: documentLinkRoleSchema, target: linkTargetSchema });
export type AddDocumentLinkRequest = z.output<typeof addDocumentLinkRequestSchema>;

/** `POST …/documents/:id/holder-visibility`: 422 MULTIPLE_HOLDERS when it is linked to two or more holders. */
export const holderVisibilityRequestSchema = z.strictObject({ version: versionSchema, visible: z.boolean() });
export type HolderVisibilityRequest = z.output<typeof holderVisibilityRequestSchema>;

/** A folder (admins create them) or a template group (migrated, read-only). */
export const documentCollectionSchema = z.object({
  id: uuidSchema,
  kind: z.enum(COLLECTION_KINDS),
  name: z.string(),
  parentId: uuidSchema.nullable(),
  source: z.enum(COLLECTION_SOURCES),
  archivedAt: epochMsSchema.nullable(),
  createdAt: epochMsSchema,
  version: versionSchema,
  // Only app admins see the folder and what is filed in it (an import's own folder).
  restrictedToAdmins: z.boolean(),
});
export type DocumentCollection = z.infer<typeof documentCollectionSchema>;
export const documentCollectionListSchema = listSchema(documentCollectionSchema);

/** `POST …/collections`: a folder. */
export const createCollectionRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  parentId: uuidSchema.optional(),
});
export type CreateCollectionRequest = z.output<typeof createCollectionRequestSchema>;

/** `PATCH …/collections/:id`: folders only; template groups are read-only. */
export const patchCollectionRequestSchema = z
  .strictObject({
    version: versionSchema,
    name: z.string().trim().min(1).max(200).optional(),
    parentId: uuidSchema.nullable().optional(),
    archived: z.boolean().optional(),
  })
  .refine(({ version: _version, ...fields }) => Object.values(fields).some((value) => value !== undefined), "Nothing to update");
export type PatchCollectionRequest = z.output<typeof patchCollectionRequestSchema>;

/** `{reason}` for revoking a live link once. */
export const revokeLinkRequestSchema = z.strictObject({ reason: z.string().trim().min(1, "Enter a reason").max(500) });
export type RevokeLinkRequest = z.output<typeof revokeLinkRequestSchema>;

/** The header an AI app sends a one-time file link's token in (the gateway removes Authorization on public paths). */
export const TRANSFER_TOKEN_HEADER = "x-transfer-token";

const transferPathSchema = z.string().min(1).max(500).regex(/^\/api\/orgs\/[^?#]+$/, "Name a route of this company, without a query");

/**
 * `POST …/transfers`: a one-time link for an AI app, whose Connect AI tools carry JSON only. A download names a route
 * that answers with a file (a document, a report, a snapshot's full JSON) and its query; an upload names the document
 * or new-version route and says what the upload's headers would.
 */
export const issueTransferRequestSchema = z.discriminatedUnion("direction", [
  z.strictObject({
    direction: z.literal("download"),
    path: transferPathSchema,
    query: z.record(z.string().max(100), z.string().max(500)).optional(),
  }),
  z.strictObject({
    direction: z.literal("upload"),
    path: transferPathSchema,
    filename: z.string().min(1).max(255),
    contentType: uploadContentTypeSchema,
    byteSize: z.number().int().min(1).max(LIMITS.uploadBytes),
    sha256: sha256HexSchema,
    kind: documentKindSchema,
    collectionId: uuidSchema.optional(),
    link: z.strictObject({ type: linkTargetTypeSchema, id: uuidSchema, role: documentLinkRoleSchema }).optional(),
  }),
]);
export type IssueTransferRequest = z.output<typeof issueTransferRequestSchema>;

/** The link: used once, with the token in X-Transfer-Token, before `expiresAt` (15 minutes). */
export const transferSchema = z.object({
  id: uuidSchema,
  url: z.string(),
  method: z.enum(["GET", "PUT"]),
  token: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: epochMsSchema,
  headers: z.record(z.string(), z.string()),
  /** A curl command that does it, with `<file>` for the file's path. */
  curl: z.string(),
});
export type Transfer = z.infer<typeof transferSchema>;

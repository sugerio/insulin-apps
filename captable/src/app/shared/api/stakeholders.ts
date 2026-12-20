import "./zod-config.ts";
import { z } from "zod";
import { addressSchema } from "./common.ts";
import {
  emailAddedReasonSchema,
  portalAccessSchema,
  portalStateSchema,
  relationshipSchema,
  stakeholderAccessStateSchema,
  stakeholderEmailKindSchema,
  stakeholderEmailPurposeSchema,
  stakeholderKindSchema,
  taxStatusSchema,
  terminationTypeSchema,
} from "./enums.ts";
import { exerciseRecordSchema, securitySchema } from "./holdings.ts";
import { acknowledgeSchema } from "./errors.ts";
import {
  countryCodeSchema,
  decimalSchema,
  emailSchema,
  epochMsSchema,
  holdingsEchoShape,
  holdingsListSchema,
  isoDateSchema,
  noteSchema,
  ratioSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.ts";

// Stakeholders and contact e-mails. Audit events are `stakeholder.*`; their details carry field names and
// before/after values of non-personal fields only. Merge is an audited ledger identity fact; delete remains out of scope.

/**
 * An address on a stakeholder. A member signs in as the stakeholder through an address whose purpose includes signing
 * in, of any kind; an address in one of the company's e-mail domains only as an individual's own. `canSignIn` says
 * whether this one may (its recovery delay aside), and `usableFrom` when a recovery address may first be used.
 */
export const stakeholderEmailSchema = z.object({
  id: uuidSchema,
  email: z.string(), // masked (a•••@example.test) for RO admins outside readOnlyPii
  kind: stakeholderEmailKindSchema,
  purpose: stakeholderEmailPurposeSchema, // a row stored without one reads as `both` on a self row, `notices` elsewhere
  canSignIn: z.boolean(),
  contactName: z.string().nullable(),
  contactRole: z.string().nullable(),
  authorizingDocumentId: uuidSchema.nullable(),
  addedReason: emailAddedReasonSchema.nullable(),
  usableFrom: epochMsSchema.nullable(),
  invitedAt: epochMsSchema.nullable(),
  addedBy: z.string().nullable(),
  createdAt: epochMsSchema,
  removedAt: epochMsSchema.nullable(),
});
export type StakeholderEmail = z.infer<typeof stakeholderEmailSchema>;

export const stakeholderSchema = z.object({
  id: uuidSchema,
  kind: stakeholderKindSchema,
  displayName: z.string(),
  legalName: z.string().nullable(),
  relationship: relationshipSchema,
  issuerAssignedId: z.string().nullable(),
  address: addressSchema.nullable(), // null for RO admins outside readOnlyPii
  phone: z.string().nullable(),
  countryOfResidence: z.string().nullable(),
  taxStatus: taxStatusSchema,
  hireDate: isoDateSchema.nullable(),
  comments: z.string().nullable(),
  portalAccess: portalAccessSchema,
  outsideCounsel: z.boolean(),
  mergedInto: z.object({ id: uuidSchema, displayName: z.string(), commandId: uuidSchema }).nullable(),
  mergedRecords: z.array(z.object({ id: uuidSchema, displayName: z.string(), commandId: uuidSchema })),
  portalState: portalStateSchema, // computed on every read
  /**
   * The Access column: `invitedAt` is the latest invitation recorded on an address that signs in. `signInLostAt`: when
   * the member who signed in at one of their addresses (live, or since removed) lost access to Cap Table, while no one
   * signs in for them and their view is open; Needs attention counts these holders (`SIGN_IN_LOST`).
   */
  access: z.object({ state: stakeholderAccessStateSchema, invitedAt: epochMsSchema.nullable(), signInLostAt: epochMsSchema.nullable() }),
  termination: z
    .object({ date: isoDateSchema, type: terminationTypeSchema, vestingStopDate: isoDateSchema, commandId: uuidSchema })
    .nullable(), // from the ledger
  scheduledTermination: z.object({ id: uuidSchema, terminationDate: isoDateSchema, type: terminationTypeSchema }).nullable(),
  leaveOfAbsence: z.array(z.object({ startDate: isoDateSchema, endDate: isoDateSchema.nullable(), returnGuaranteed: z.boolean() })),
  emails: z.array(stakeholderEmailSchema),
  totals: z
    .object({
      issuedAndOutstanding: decimalSchema,
      fullyDiluted: decimalSchema,
      fullyDilutedPct: ratioSchema,
      capitalContribution: decimalSchema,
    })
    .optional(),
  provenance: z.object({ importedFromPulley: z.boolean(), pulleyId: z.string().nullable() }),
  version: versionSchema,
});
export type Stakeholder = z.infer<typeof stakeholderSchema>;

/** `GET …/stakeholders?asOf=`: the whole list, with totals as of the date and portal state. */
export const stakeholderListSchema = holdingsListSchema(stakeholderSchema);
export type StakeholderList = z.infer<typeof stakeholderListSchema>;

/** `POST …/stakeholders/invitations`: record that these holders are being invited to Cap Table on the platform. */
export const inviteStakeholdersRequestSchema = z.strictObject({ stakeholderIds: z.array(uuidSchema).min(1).max(50) });
export type InviteStakeholdersRequest = z.infer<typeof inviteStakeholdersRequestSchema>;

/**
 * The addresses to invite on the platform's people page, recorded as invited at `invitedAt`, and the holders left out:
 * with no address that signs in, or with a view the company's rules keep closed.
 */
export const stakeholderInvitationsSchema = z.strictObject({
  invitedAt: epochMsSchema,
  invited: z.array(z.strictObject({ stakeholderId: uuidSchema, displayName: z.string(), emails: z.array(z.string()) })),
  skipped: z.array(z.strictObject({ stakeholderId: uuidSchema, displayName: z.string(), reason: z.enum(["no_sign_in_email", "closed"]) })),
});
export type StakeholderInvitations = z.infer<typeof stakeholderInvitationsSchema>;

/** `GET …/stakeholders/:id?asOf=`: the profile and holdings summary, plus the holder's exercises. */
export const stakeholderDetailSchema = stakeholderSchema.extend({ ...holdingsEchoShape, exercises: z.array(exerciseRecordSchema) });
export type StakeholderDetail = z.infer<typeof stakeholderDetailSchema>;

/** `GET …/stakeholders/:id/holdings?asOf=&asKnownAt=`: the holder's securities with admin numbers (the API contract). */
export const stakeholderHoldingsSchema = holdingsListSchema(securitySchema);
export type StakeholderHoldings = z.infer<typeof stakeholderHoldingsSchema>;

const stakeholderEmailShape = {
  email: emailSchema,
  kind: stakeholderEmailKindSchema.default("self"),
  // Omitted: stored without one, which reads as `both` on the stakeholder's own address and `notices` on any other.
  purpose: stakeholderEmailPurposeSchema.optional(),
  contactName: z.string().max(200).optional(),
  contactRole: z.string().max(100).optional(),
  authorizingDocumentId: uuidSchema.optional(), // required for kind "representative"
};

// A representative (an estate's executor, a guardian) needs the document that authorizes them, as the CHECK requires.
const hasAuthorizingDocument = (email: { kind: string; authorizingDocumentId?: string | undefined }) =>
  email.kind !== "representative" || email.authorizingDocumentId !== undefined;
const AUTHORIZING_DOCUMENT_ISSUE = { path: ["authorizingDocumentId"], message: "A representative needs the authorizing document" };

/**
 * An e-mail address as entered, optionally with representative/contact metadata.
 */
export const stakeholderEmailRequestSchema = z.strictObject(stakeholderEmailShape).refine(hasAuthorizingDocument, AUTHORIZING_DOCUMENT_ISSUE);
export type StakeholderEmailRequest = z.output<typeof stakeholderEmailRequestSchema>;
export type StakeholderEmailRequestInput = z.input<typeof stakeholderEmailRequestSchema>;

/**
 * A lost-mailbox recovery: how the admin checked, out of band, that the person is the holder. The address then waits
 * 24 hours before it signs anyone in, unless an app admin waives the wait.
 */
const recoverySchema = z.strictObject({ evidenceNote: noteSchema });

/**
 * `POST …/stakeholders/:id/emails`: add one address, plus `acknowledge` so an address another stakeholder already
 * uses (warning DUPLICATE_EMAIL) can be confirmed by repeating the call.
 */
export const addStakeholderEmailRequestSchema = z
  .strictObject({ ...stakeholderEmailShape, recovery: recoverySchema.optional(), acknowledge: acknowledgeSchema })
  .refine(hasAuthorizingDocument, AUTHORIZING_DOCUMENT_ISSUE);
export type AddStakeholderEmailRequest = z.output<typeof addStakeholderEmailRequestSchema>;
export type AddStakeholderEmailRequestInput = z.input<typeof addStakeholderEmailRequestSchema>;

/** `POST …/stakeholders/:id/emails/:emailId/remove`. */
export const removeStakeholderEmailRequestSchema = z.strictObject({ reason: noteSchema.optional() });

/**
 * `POST …/stakeholders/:id/emails/:emailId/change`: an individual's own address replaced by another in one step,
 * keeping its purpose and invitation. While the company has e-mail domains, a company address is replaced by a
 * company address and a personal one by a personal one.
 */
export const changeStakeholderEmailRequestSchema = z.strictObject({
  email: emailSchema,
  reason: noteSchema,
  recovery: recoverySchema.optional(),
  acknowledge: acknowledgeSchema,
});
export type ChangeStakeholderEmailRequest = z.output<typeof changeStakeholderEmailRequestSchema>;
export type ChangeStakeholderEmailRequestInput = z.input<typeof changeStakeholderEmailRequestSchema>;

/** `POST …/stakeholders/:id/emails/:emailId/waive-delay` (app admin): a recovery address signs in from now. */
export const waiveEmailDelayRequestSchema = z.strictObject({ note: noteSchema });
export type WaiveEmailDelayRequest = z.output<typeof waiveEmailDelayRequestSchema>;

const stakeholderProfileShape = {
  kind: stakeholderKindSchema,
  displayName: z.string().trim().min(1).max(200),
  legalName: z.string().max(200),
  issuerAssignedId: z.string().max(64),
  address: addressSchema,
  phone: z.string().max(40),
  countryOfResidence: countryCodeSchema,
  taxStatus: taxStatusSchema,
  hireDate: isoDateSchema,
  comments: z.string().max(4000),
};

/** `POST …/stakeholders`: with its initial e-mail addresses. */
export const createStakeholderRequestSchema = z.strictObject({
  kind: stakeholderProfileShape.kind,
  displayName: stakeholderProfileShape.displayName,
  legalName: stakeholderProfileShape.legalName.optional(),
  relationship: relationshipSchema,
  issuerAssignedId: stakeholderProfileShape.issuerAssignedId.optional(),
  address: stakeholderProfileShape.address.optional(),
  phone: stakeholderProfileShape.phone.optional(),
  countryOfResidence: stakeholderProfileShape.countryOfResidence.optional(),
  taxStatus: stakeholderProfileShape.taxStatus.default("unknown"),
  hireDate: stakeholderProfileShape.hireDate.optional(),
  comments: stakeholderProfileShape.comments.optional(),
  emails: z.array(stakeholderEmailRequestSchema).max(20),
  acknowledge: acknowledgeSchema,
}).superRefine((value, context) => {
  if (value.kind === "institution" && value.emails.length === 0) {
    context.addIssue({ code: "custom", path: ["emails"], message: "An institution requires an e-mail address" });
  }
});
export type CreateStakeholderRequest = z.output<typeof createStakeholderRequestSchema>;
export type CreateStakeholderRequestInput = z.input<typeof createStakeholderRequestSchema>;

/**
 * `PATCH …/stakeholders/:id`: profile fields only, and only those sent. Built without the create defaults,
 * which would otherwise reset taxStatus on every edit. Termination, the relationship it sets, and leave are
 * command-driven.
 */
export const patchStakeholderRequestSchema = z
  .strictObject({
    version: versionSchema,
    kind: stakeholderProfileShape.kind.optional(),
    displayName: stakeholderProfileShape.displayName.optional(),
    legalName: stakeholderProfileShape.legalName.nullable().optional(),
    issuerAssignedId: stakeholderProfileShape.issuerAssignedId.nullable().optional(),
    address: stakeholderProfileShape.address.nullable().optional(),
    phone: stakeholderProfileShape.phone.nullable().optional(),
    countryOfResidence: stakeholderProfileShape.countryOfResidence.nullable().optional(),
    taxStatus: stakeholderProfileShape.taxStatus.optional(),
    hireDate: stakeholderProfileShape.hireDate.nullable().optional(),
    comments: stakeholderProfileShape.comments.nullable().optional(),
    // ex_employee is set by a termination, never here. An ex-employee's relationship changes here only when no
    // termination is recorded or scheduled (a record imported so); otherwise 409 state_changed: reverse it instead.
    relationship: relationshipSchema.exclude(["ex_employee"]).optional(),
    // An app admin's override of the holder window; outside counsel are never `open`.
    portalAccess: portalAccessSchema.optional(),
    // Outside counsel see their holdings only while they hold vested shares or vested options.
    outsideCounsel: z.boolean().optional(),
  })
  .refine(({ version: _version, ...fields }) => Object.values(fields).some((value) => value !== undefined), "Nothing to update");
export type PatchStakeholderRequest = z.output<typeof patchStakeholderRequestSchema>;
export type PatchStakeholderRequestInput = z.input<typeof patchStakeholderRequestSchema>;

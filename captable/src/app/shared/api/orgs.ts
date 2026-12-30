import "./zod-config.ts";
import { z } from "zod";
import { addressSchema } from "./common.ts";
import {
  adminLinkSourceSchema,
  ENTITY_TYPES,
  expiryModeSchema,
  orgStatusSchema,
} from "./enums.ts";
import {
  currencySchema,
  einSchema,
  emailSchema,
  epochMsSchema,
  isoDateSchema,
  ledgerSeqSchema,
  listSchema,
  monthDaySchema,
  noteSchema,
  orgKeySchema,
  platformEmailSchema,
  positiveDecimalSchema,
  sha256HexSchema,
  slugSchema,
  timezoneSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.ts";
import { freezeReasonSchema } from "./admin.ts";
import { importSourceSchema } from "./imports.ts";

// Orgs and access (the API contract).

// ---------------------------------------------------------------------------
// Orgs, profile and settings

/** The refusal shown when a company cannot accept a write. */
export function inactiveOrgMessage(_status: string | undefined): string {
  return "This organization can't be changed right now.";
}

/** A domain the company's own work addresses use, as typed after the "@" ("example.com"). Exact: no subdomains. */
export const emailDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, "Enter a domain such as example.com");

/** Non-calculation settings only: nothing here changes a number; every number-moving input is a ledger fact. */
export const orgSettingsSchema = z.strictObject({
  companyContact: z.strictObject({ name: z.string().max(200), email: emailSchema }).nullable(),
  display: z.strictObject({
    shareDecimals: z.number().int().min(0).max(4),
    priceDecimals: z.number().int().min(2).max(6),
  }),
  portal: z.strictObject({
    howToExerciseText: z.string().max(8000).nullable(),
    noticeFormDocumentId: uuidSchema.nullable(), // counsel's notice of exercise, a company resource for every holder
    // Counsel's privacy notice, a company resource the portal footer opens. Required on writes like its siblings: a
    // PATCH replaces the portal section whole, so only an explicit null clears a published notice.
    privacyNoticeDocumentId: uuidSchema.nullable(),
  }),
  // The company's own e-mail domains. An address in one of them signs a member in only as an individual's own
  // address, never as an institution's contact or a representative: a colleague's work address on an investor's record
  // only gets the investor's mail. With domains set, an individual has at most one company and one personal address.
  // The holder window: while on, a holder whose portal access is `auto` keeps it while they hold a security and until
  // April 30 of the year after their last one ended (their tax documents); off, `auto` is open. Off for every company
  // until turned on. Only an app admin changes this section, in a browser, and a PATCH sends it whole.
  access: z.strictObject({
    companyEmailDomains: z.array(emailDomainSchema).max(20).refine((domains) => new Set(domains).size === domains.length, "List each domain once"),
    holderWindow: z.boolean(),
  }),
  // Report-only until an administrator confirms the first expiry run.
  expiry: z.strictObject({ mode: expiryModeSchema }),
  // Due items (scheduled terminations, then expiries) are processed by the platform's tick once a company-local day,
  // as well as when someone who records changes opens the dashboard. Off until turned on.
  dueWork: z.strictObject({ onTick: z.boolean() }),
  // The incident freeze: no user writes, no due work, no mail. Only an app admin turns it on or off, with the
  // kill-switch route (`setKillSwitches`), never with PATCH.
  incident: z.strictObject({ readOnly: z.boolean() }),
  // The holder-mail hold: while on, mail to holders about their equity (the exit summary, an exercise recorded, a
  // correction) waits for an app admin to release or discard it. On for a new company; a company set up before it
  // existed reads it as on, so it sends no holder mail until an app admin turns it off. Changed only with the
  // kill-switch route (`setKillSwitches`), never with PATCH.
  notifications: z.strictObject({ hold: z.boolean() }),
  // The company's holder view, on unless an app admin turns it off with the kill-switch route: while off, no holder is
  // matched, so nobody sees their holdings, and admins still preview them.
  holderView: z.strictObject({ off: z.boolean() }),
});
export type OrgSettings = z.output<typeof orgSettingsSchema>;
/** The settings a company's PATCH or setup may send: all but the kill switches (freeze, holder-mail hold, holder view). */
export const editableOrgSettingsSchema = orgSettingsSchema.omit({ incident: true, notifications: true, holderView: true });

/**
 * The read side: decodes settings as stored in `orgs.settings` and as an org answer carries them. A row saved before
 * `portal.privacyNoticeDocumentId` existed lacks the key and reads as null (no notice designated); writes keep requiring
 * it (`orgSettingsSchema`), so omitting it never clears a notice.
 */
export const storedOrgSettingsSchema = orgSettingsSchema.extend({
  portal: orgSettingsSchema.shape.portal.extend({ privacyNoticeDocumentId: uuidSchema.nullable().default(null) }),
  // Sections added later read as their defaults in a row saved before them.
  access: orgSettingsSchema.shape.access.extend({ holderWindow: z.boolean().default(false) }).default({ companyEmailDomains: [], holderWindow: false }),
  dueWork: orgSettingsSchema.shape.dueWork.default({ onTick: false }),
  incident: orgSettingsSchema.shape.incident.default({ readOnly: false }),
  notifications: orgSettingsSchema.shape.notifications.default({ hold: true }),
  holderView: orgSettingsSchema.shape.holderView.default({ off: false }),
});

/**
 * The settings of a new company and of a row whose stored settings are still `{}`.
 */
export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  companyContact: null,
  display: { shareDecimals: 0, priceDecimals: 2 },
  portal: { howToExerciseText: null, noticeFormDocumentId: null, privacyNoticeDocumentId: null },
  access: { companyEmailDomains: [], holderWindow: false },
  expiry: { mode: "report_only" },
  dueWork: { onTick: false },
  incident: { readOnly: false },
  notifications: { hold: true },
  holderView: { off: false },
};

export const orgSchema = z.object({
  id: uuidSchema,
  orgKey: orgKeySchema,
  slug: slugSchema,
  status: orgStatusSchema,
  legalName: z.string(),
  displayName: z.string(),
  entityType: z.enum(ENTITY_TYPES),
  jurisdiction: z.string(),
  incorporationDate: isoDateSchema.nullable(),
  timezone: z.string(),
  currency: currencySchema,
  importSource: importSourceSchema.nullable(),
  fiscalYearEnd: monthDaySchema,
  ein: z.string().nullable(), // masked ("••-•••1234") for RW and RO
  address: addressSchema.nullable(),
  shareUnit: positiveDecimalSchema,
  shareUnitFrozen: z.boolean(),
  settings: storedOrgSettingsSchema, // decoded from the stored row (the read side)
  ledgerSeq: ledgerSeqSchema,
  ledgerHeadHash: sha256HexSchema.nullable(),
  /** Why the company refuses every write now, or null. */
  frozen: freezeReasonSchema.nullable(),
  version: versionSchema,
});
export type Org = z.infer<typeof orgSchema>;
export const orgListSchema = listSchema(orgSchema);
export type OrgList = z.infer<typeof orgListSchema>;

const orgProfileShape = {
  legalName: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1).max(100),
  jurisdiction: z.string().min(2).max(6),
  incorporationDate: isoDateSchema.nullable(),
  timezone: timezoneSchema,
  fiscalYearEnd: monthDaySchema,
  ein: einSchema.nullable(),
  address: addressSchema.nullable(),
  shareUnit: positiveDecimalSchema,
};

/**
 * `POST /api/orgs`: first-run setup for the Insulin organization's active company. The slug is the org_key. Omitted
 * fields take the schema's defaults (jurisdiction US-DE, USD, fiscal year end 12-31, share unit "1") and
 * DEFAULT_ORG_SETTINGS overlaid with `settings`.
 */
export const createOrgRequestSchema = z.strictObject({
  orgKey: orgKeySchema,
  legalName: orgProfileShape.legalName,
  displayName: orgProfileShape.displayName,
  timezone: orgProfileShape.timezone,
  jurisdiction: orgProfileShape.jurisdiction.optional(),
  incorporationDate: isoDateSchema.optional(),
  currency: currencySchema.optional(),
  fiscalYearEnd: orgProfileShape.fiscalYearEnd.optional(),
  ein: einSchema.optional(),
  address: addressSchema.optional(),
  shareUnit: orgProfileShape.shareUnit.optional(),
  // The company's e-mail domains are an app admin's, set once the company exists.
  settings: editableOrgSettingsSchema.omit({ access: true }).partial().optional(),
});
export type CreateOrgRequest = z.output<typeof createOrgRequestSchema>;
export type CreateOrgRequestInput = z.input<typeof createOrgRequestSchema>;

/** `PATCH /api/orgs/:orgId`. `shareUnit` changes only while the ledger is empty (422 SHARE_UNIT_FROZEN). */
export const patchOrgRequestSchema = z
  .strictObject({
    version: versionSchema,
    legalName: orgProfileShape.legalName.optional(),
    displayName: orgProfileShape.displayName.optional(),
    jurisdiction: orgProfileShape.jurisdiction.optional(),
    incorporationDate: orgProfileShape.incorporationDate.optional(),
    timezone: orgProfileShape.timezone.optional(),
    fiscalYearEnd: orgProfileShape.fiscalYearEnd.optional(),
    ein: orgProfileShape.ein.optional(),
    address: orgProfileShape.address.optional(),
    shareUnit: orgProfileShape.shareUnit.optional(),
    settings: editableOrgSettingsSchema.partial().optional(), // each section replaces that section whole
  })
  .refine(({ version: _version, ...fields }) => Object.values(fields).some((value) => value !== undefined), "Nothing to update");
export type PatchOrgRequest = z.output<typeof patchOrgRequestSchema>;
export type PatchOrgRequestInput = z.input<typeof patchOrgRequestSchema>;

/**
 * `GET /api/orgs/:orgId/signatories`: the officers who sign for the company (`org_signatories`), imported or added by
 * an app admin; their names and titles appear on grants, certificates, SAFEs and warrants. `email` is where e-signing
 * sends the company's signing link (masked for a viewer without personal data). `capabilities` are the signatory types,
 * lowercased (Pulley's OPTIONS_SIGNATORY → "options_signatory").
 */
export const orgSignatorySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  title: z.string().nullable(),
  email: z.string().nullable(),
  capabilities: z.array(z.string()),
  active: z.boolean(),
  importedFromPulley: z.boolean(),
  version: versionSchema,
});
export type OrgSignatory = z.infer<typeof orgSignatorySchema>;
export const orgSignatoryListSchema = listSchema(orgSignatorySchema);
export type OrgSignatoryList = z.infer<typeof orgSignatoryListSchema>;

/** The signatory types an app admin can give a signatory: Pulley's, lowercased. */
export const SIGNATORY_CAPABILITIES = [
  "options_signatory", "certificate_primary", "certificate_secondary", "safes_signatory", "warrants_signatory", "exercise_approver",
] as const;
const signatoryNameSchema = z.string().trim().min(1, "Enter the signatory's name").max(200);
const signatoryTitleSchema = z.string().trim().min(1, "Enter a title, or leave it out").max(100);
const signatoryCapabilitiesSchema = z.array(z.enum(SIGNATORY_CAPABILITIES)).max(SIGNATORY_CAPABILITIES.length)
  .refine((values) => new Set(values).size === values.length, "List each capability once");
/** `POST …/signatories` (app admin, browser only): an officer who signs for the company, with the address signing links go to. */
export const createSignatoryRequestSchema = z.strictObject({
  name: signatoryNameSchema,
  title: signatoryTitleSchema.optional(),
  email: emailSchema,
  capabilities: signatoryCapabilitiesSchema.default(["options_signatory"]),
});
export type CreateSignatoryRequest = z.output<typeof createSignatoryRequestSchema>;
export type CreateSignatoryRequestInput = z.input<typeof createSignatoryRequestSchema>;
/** `PATCH …/signatories/:id` (app admin, browser only): an imported signatory too; `null` clears the title or e-mail. */
export const patchSignatoryRequestSchema = z.strictObject({
  version: versionSchema,
  name: signatoryNameSchema.optional(),
  title: signatoryTitleSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  capabilities: signatoryCapabilitiesSchema.optional(),
  active: z.boolean().optional(),
});
export type PatchSignatoryRequest = z.output<typeof patchSignatoryRequestSchema>;

/** An admin-to-stakeholder link for the self-dealing block (the ledger rules; `admin_stakeholder_links`). */
export const adminStakeholderLinkSchema = z.object({
  id: uuidSchema,
  email: z.string(),
  stakeholderId: uuidSchema,
  source: adminLinkSourceSchema,
  createdBy: z.string().nullable(),
  createdAt: epochMsSchema,
  removedAt: epochMsSchema.nullable(),
  removedBy: z.string().nullable(),
});
export type AdminStakeholderLink = z.infer<typeof adminStakeholderLinkSchema>;
export const adminStakeholderLinkListSchema = listSchema(adminStakeholderLinkSchema);

/**
 * `POST …/admin-links` (app admin, browser only). A link names an administrator by the address the platform sends for
 * them, so it takes that address as the platform holds it, an internationalized one included, and the self-dealing
 * guard matches it as stored.
 */
export const createAdminLinkRequestSchema = z.strictObject({
  email: platformEmailSchema,
  stakeholderId: uuidSchema,
  source: adminLinkSourceSchema,
});
export type CreateAdminLinkRequest = z.output<typeof createAdminLinkRequestSchema>;
export type CreateAdminLinkRequestInput = z.input<typeof createAdminLinkRequestSchema>;

/** `{reason}`, used for removals of e-mails, links and admin links. */
export const reasonRequestSchema = z.strictObject({ reason: noteSchema });
export type ReasonRequest = z.output<typeof reasonRequestSchema>;

// ---------------------------------------------------------------------------
// Payment instructions

/**
 * The bank details holders see in the portal (`how-to-exercise`), never in e-mail. In admin views the account number
 * and IBAN are masked for everyone but app admins; the routing number and SWIFT code are bank identifiers and stay.
 */
export const paymentInstructionDetailsSchema = z.strictObject({
  bankName: z.string().max(200),
  beneficiaryName: z.string().max(200),
  beneficiaryAddress: z.string().max(500),
  accountNumber: z.string().max(34),
  routingNumber: z.string().regex(/^\d{9}$/).optional(),
  swift: z.string().regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/).optional(),
  iban: z.string().max(34).optional(),
  intermediaryBank: z.string().max(500).optional(),
  checkPayee: z.string().max(200).optional(),
  checkMailingAddress: z.string().max(500).optional(),
  referenceFormat: z.string().max(100), // e.g. "EX-<grant>-<holder initials>"
});
export type PaymentInstructionDetails = z.infer<typeof paymentInstructionDetailsSchema>;

/**
 * A version of the payment instructions: proposed by an app admin, then confirmed (ACTIVE, replacing the active one,
 * which becomes SUPERSEDED), rejected by another app admin, or withdrawn by its proposer.
 */
export const PAYMENT_INSTRUCTION_STATUSES = ["PROPOSED", "ACTIVE", "REJECTED", "WITHDRAWN", "SUPERSEDED"] as const;
export type PaymentInstructionStatus = (typeof PAYMENT_INSTRUCTION_STATUSES)[number];
export const PAYMENT_INSTRUCTION_STATUS_LABELS: Record<PaymentInstructionStatus, string> = {
  PROPOSED: "Waiting for confirmation",
  ACTIVE: "Active",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  SUPERSEDED: "Replaced",
};

export const paymentInstructionSchema = z.strictObject({
  id: uuidSchema,
  status: z.enum(PAYMENT_INSTRUCTION_STATUSES),
  details: paymentInstructionDetailsSchema,
  /** The proposer's user id: only they withdraw, and only someone else rejects. */
  proposedById: z.string().min(1),
  proposedBy: z.string().nullable(),
  proposedAt: epochMsSchema,
  decidedBy: z.string().nullable(),
  decidedAt: epochMsSchema.nullable(),
  /** A rejection's reason. */
  decisionNote: z.string().nullable(),
  version: versionSchema,
});
export type PaymentInstruction = z.infer<typeof paymentInstructionSchema>;

/** `GET …/payment-instructions`: the active version, a change waiting for confirmation, and earlier versions, newest first. */
export const paymentInstructionsResponseSchema = z.strictObject({
  active: paymentInstructionSchema.nullable(),
  proposed: paymentInstructionSchema.nullable(),
  history: z.array(paymentInstructionSchema),
});
export type PaymentInstructionsResponse = z.infer<typeof paymentInstructionsResponseSchema>;

export const proposePaymentInstructionsRequestSchema = z.strictObject({ details: paymentInstructionDetailsSchema });
export type ProposePaymentInstructionsRequest = z.output<typeof proposePaymentInstructionsRequestSchema>;
/** Any app admin confirms, the proposer included, typing CONFIRM. */
export const confirmPaymentInstructionsRequestSchema = z.strictObject({ version: versionSchema, confirmation: z.literal("CONFIRM") });
export type ConfirmPaymentInstructionsRequest = z.output<typeof confirmPaymentInstructionsRequestSchema>;
export const rejectPaymentInstructionsRequestSchema = z.strictObject({
  version: versionSchema,
  note: z.string().trim().min(1, "Say why the change is rejected").max(1000, "At most 1,000 characters"),
});
export type RejectPaymentInstructionsRequest = z.output<typeof rejectPaymentInstructionsRequestSchema>;
export const withdrawPaymentInstructionsRequestSchema = z.strictObject({ version: versionSchema });
export type WithdrawPaymentInstructionsRequest = z.output<typeof withdrawPaymentInstructionsRequestSchema>;

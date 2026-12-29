import "./zod-config.ts";
import { z } from "zod";
import { outboxCountsSchema } from "./notifications.ts";
import { epochMsSchema, isoDateSchema, ledgerSeqSchema, platformEmailSchema, sha256HexSchema, uuidSchema, versionSchema } from "./primitives.ts";

/** Result of an on-demand ledger verification. */
export const ledgerVerificationSchema = z.object({
  orgId: uuidSchema,
  checkedAt: epochMsSchema,
  ledgerSeq: ledgerSeqSchema,
  ledgerHeadHash: sha256HexSchema.nullable(),
  ok: z.boolean(),
  checks: z.array(z.object({
    // `checkpoints`: the daily checkpoints still match the chain and the audit rows they cover; `documents`: a sample of
    // stored documents still hash to their recorded SHA-256.
    name: z.enum(["payload_hashes", "chain", "seals", "replay", "dependencies", "checkpoints", "documents"]),
    ok: z.boolean(),
    problems: z.array(z.string()),
  })),
});
export type LedgerVerification = z.infer<typeof ledgerVerificationSchema>;

/**
 * Why a company is frozen: an app admin's incident freeze, an archive export under way, or a company restored from an
 * archive that an app admin hasn't released yet.
 */
export const FREEZE_REASONS = ["incident", "export", "arrival"] as const;
export const freezeReasonSchema = z.enum(FREEZE_REASONS);
export type FreezeReason = z.infer<typeof freezeReasonSchema>;
/** What a frozen company's refusals and banner say. */
export const FREEZE_TEXT: Record<FreezeReason, string> = {
  incident: "An app admin has frozen this company's records for an incident: nothing can be changed, due items wait and no mail is sent until the freeze is lifted",
  export: "An app admin is exporting this company's archive: nothing can be changed, due items wait and no mail is sent until the export ends, within 10 minutes of its page closing",
  arrival: "This company was restored from an archive: nothing can be changed, due items wait and no mail is sent until an app admin checks it and releases it",
};

/** `POST /api/orgs/:orgId/kill-switches`: the incident freeze, on or off. App admins only; allowed while frozen. */
export const killSwitchesRequestSchema = z
  .strictObject({
    version: versionSchema,
    incidentReadOnly: z.boolean().optional(),
    /** The holder-mail hold. Turning it on holds every holder message not yet sent. */
    holderMailHold: z.boolean().optional(),
    /** The company's holder view: off, no holder sees their holdings. */
    holderViewOff: z.boolean().optional(),
  })
  .refine(({ version: _version, ...fields }) => Object.values(fields).some((value) => value !== undefined), "Nothing to change");
export type KillSwitchesRequest = z.output<typeof killSwitchesRequestSchema>;

/** The platform's scheduled jobs, in the order a tick runs them. */
export const SYSTEM_JOBS = ["outbox", "esign", "due-work", "member-events", "daily-checks", "housekeeping", "usage-report"] as const;
export const systemJobSchema = z.enum(SYSTEM_JOBS);
export type SystemJob = z.infer<typeof systemJobSchema>;
export const JOB_STATUSES = ["ok", "error", "cut_off"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** A job's latest run across the app: when, and whether it finished. No errors: they may be another company's. */
export const systemJobRunSchema = z.object({
  job: systemJobSchema,
  lastStartedAt: epochMsSchema.nullable(),
  lastFinishedAt: epochMsSchema.nullable(),
  lastStatus: z.enum(JOB_STATUSES).nullable(),
});

/** A per-company job: the company-local date it last completed, and its latest run's outcome. */
export const companyJobSchema = z.object({
  lastLocalDate: isoDateSchema.nullable(),
  lastFinishedAt: epochMsSchema.nullable(),
  lastStatus: z.enum(JOB_STATUSES).nullable(),
  lastError: z.string().nullable(),
});

export const VERIFICATION_KINDS = ["daily", "on_demand"] as const;

/** `GET /api/orgs/:orgId/system`: the scheduled work and the checks, for an app admin. */
/** Whether the app's credential key (`CAPTABLE_SEAL_KEY`) is set and well formed: a ring of `v<n>:<key>` entries. */
export const SEAL_RING_STATES = ["ok", "missing", "invalid"] as const;
/**
 * The values Cap Table keeps sealed, in every company: how many each key version holds, and how many the ring can't
 * open (their version gone, or a different key under it). An operator removes an old version only when it holds none.
 */
export const sealedValuesSchema = z.object({
  ring: z.enum(SEAL_RING_STATES),
  currentVersion: z.number().int().positive().nullable(),
  byVersion: z.array(z.object({ version: z.number().int().positive(), count: z.number().int().positive() })),
  unreadable: z.number().int().nonnegative(),
});
export type SealedValues = z.infer<typeof sealedValuesSchema>;

export const systemStatusSchema = z.object({
  orgId: uuidSchema,
  frozen: freezeReasonSchema.nullable(),
  dueWorkOnTick: z.boolean(),
  jobs: z.array(systemJobRunSchema),
  dueWork: companyJobSchema,
  dailyChecks: companyJobSchema,
  /** The daily digest of messages that failed for good, sent to the app admins seen. */
  deliveryDigest: companyJobSchema,
  outbox: outboxCountsSchema,
  lastCheckpoint: z.object({
    localDate: isoDateSchema,
    ledgerSeq: ledgerSeqSchema,
    ledgerHeadHash: sha256HexSchema.nullable(),
    createdAt: epochMsSchema,
  }).nullable(),
  lastVerification: z.object({
    kind: z.enum(VERIFICATION_KINDS),
    checkedAt: epochMsSchema,
    ok: z.boolean(),
    ledgerSeq: ledgerSeqSchema,
    failedChecks: z.array(z.string()),
    problems: z.array(z.string()),
  }).nullable(),
  sealedValues: sealedValuesSchema,
});
export type SystemStatus = z.infer<typeof systemStatusSchema>;

// ---------------------------------------------------------------------------
// Approved staff

/** The Cap Table roles, most access first: an organization Owner or Admin is Admin here, an Editor Editor, a Viewer Viewer. */
export const STAFF_APP_ROLES = ["ADMIN", "EDITOR", "VIEWER"] as const;
export type StaffAppRole = (typeof STAFF_APP_ROLES)[number];
/** The organization roles, most access first. Everyone with one sees the organization's people page, holders included. */
export const STAFF_ORG_ROLES = ["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const;
export type StaffOrgRole = (typeof STAFF_ORG_ROLES)[number];
/** The organization roles the platform sends: `APPS` is access to specific apps only, which is no organization role. */
export const ORG_ROLES = [...STAFF_ORG_ROLES, "APPS"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const STAFF_APP_ROLE_LABELS: Record<StaffAppRole, string> = { ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Viewer" };
export const ORG_ROLE_LABELS: Record<OrgRole, string> = { OWNER: "Owner", ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Viewer", APPS: "Specific apps" };

/**
 * The most one person may hold: a Cap Table role, and an organization role or none. Keyed by the address the platform
 * sends for them, matched exactly: an internationalized one as the platform has it.
 */
export const approvedStaffEntrySchema = z.strictObject({
  email: platformEmailSchema,
  appRole: z.enum(STAFF_APP_ROLES),
  orgRole: z.enum(STAFF_ORG_ROLES).nullable(),
});
export type ApprovedStaffEntry = z.output<typeof approvedStaffEntrySchema>;

/**
 * How someone seen compares with the list: `approved` (an entry allows what they hold), `not_listed`, `above_level`
 * (their entry allows less), `not_identified` (seen only through a member event: checked from their first visit, which
 * carries their e-mail) or `not_checked` (the check is off, they left, or they hold no staff access).
 */
export const STAFF_CHECKS = ["approved", "not_listed", "above_level", "not_identified", "not_checked"] as const;
export type StaffCheck = (typeof STAFF_CHECKS)[number];

/**
 * Someone Cap Table has seen with staff access (Admin or Editor here, or an organization role), from their requests and
 * the platform's member events. Their roles are the latest Cap Table heard of.
 */
export const seenPersonSchema = z.object({
  userId: z.string().min(3).max(80),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  appRole: z.enum(STAFF_APP_ROLES),
  orgRole: z.enum(ORG_ROLES).nullable(),
  firstSeenAt: epochMsSchema,
  lastSeenAt: epochMsSchema,
  accessChangedAt: epochMsSchema,
  leftAt: epochMsSchema.nullable(),
  check: z.enum(STAFF_CHECKS),
});
export type SeenPerson = z.infer<typeof seenPersonSchema>;

/**
 * `GET /api/orgs/:orgId/approved-staff`: the approved staff list and the people seen with staff access. The check is off
 * (`enabled` false, `version` 0) until an app admin first saves the list.
 */
export const approvedStaffSchema = z.object({
  orgId: uuidSchema,
  enabled: z.boolean(),
  version: z.number().int().nonnegative(),
  updatedAt: epochMsSchema.nullable(),
  /** `bound`: the person's platform id is known from their first request, and the entry matches that id only. */
  entries: z.array(approvedStaffEntrySchema.extend({ bound: z.boolean() })),
  people: z.array(seenPersonSchema),
});
export type ApprovedStaff = z.infer<typeof approvedStaffSchema>;

/** Most entries a list holds: the platform's member limit per organization. */
export const APPROVED_STAFF_LIMIT = 300;

/**
 * `POST /api/orgs/:orgId/approved-staff`: replaces the list. `version` is the list's version as read (0 before the first
 * save, which turns the check on). App admins only, in a browser; allowed while the company is frozen.
 */
export const saveApprovedStaffRequestSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  entries: z.array(approvedStaffEntrySchema).max(APPROVED_STAFF_LIMIT)
    .refine((entries) => new Set(entries.map((entry) => entry.email)).size === entries.length, "Each e-mail address may be listed once"),
});
export type SaveApprovedStaffRequest = z.output<typeof saveApprovedStaffRequestSchema>;

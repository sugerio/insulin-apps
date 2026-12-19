import "./zod-config.ts";
import { z } from "zod";
import { outboxCountsSchema } from "./notifications.ts";
import { epochMsSchema, isoDateSchema, ledgerSeqSchema, sha256HexSchema, uuidSchema, versionSchema } from "./primitives.ts";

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

/** Why a company is frozen: an app admin's incident freeze. (An export lease and an unreleased arrival come later.) */
export const FREEZE_REASONS = ["incident"] as const;
export const freezeReasonSchema = z.enum(FREEZE_REASONS);
export type FreezeReason = z.infer<typeof freezeReasonSchema>;
/** What a frozen company's refusals and banner say. */
export const FREEZE_TEXT: Record<FreezeReason, string> = {
  incident: "An app admin has frozen this company's records for an incident: nothing can be changed, due items wait and no mail is sent until the freeze is lifted",
};

/** `POST /api/orgs/:orgId/kill-switches`: the incident freeze, on or off. App admins only; allowed while frozen. */
export const killSwitchesRequestSchema = z
  .strictObject({
    version: versionSchema,
    incidentReadOnly: z.boolean().optional(),
    /** The holder-mail hold. Turning it on holds every holder message not yet sent. */
    holderMailHold: z.boolean().optional(),
  })
  .refine(({ version: _version, ...fields }) => Object.values(fields).some((value) => value !== undefined), "Nothing to change");
export type KillSwitchesRequest = z.output<typeof killSwitchesRequestSchema>;

/** The platform's scheduled jobs, in the order a tick runs them. */
export const SYSTEM_JOBS = ["outbox", "due-work", "daily-checks", "housekeeping", "usage-report"] as const;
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
});
export type SystemStatus = z.infer<typeof systemStatusSchema>;

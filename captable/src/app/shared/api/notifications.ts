import "./zod-config.ts";
import { z } from "zod";
import { epochMsSchema, pageQueryShape, pageSchema, platformEmailSchema, uuidSchema } from "./primitives.ts";

// The mail Cap Table sends: an outbox row is written in the same batch as the change it tells someone about, and sent
// through the platform's mail relay after the commit and on each tick. Messages carry ids, dates, names and links
// only: never an amount, a quantity, bank details or a tax id.

/** The messages Cap Table sends. */
export const NOTIFICATION_TYPES = [
  "stakeholder.exit_summary",
  "exercise.recorded",
  "ledger.correction_notice",
  "holder.email_changed",
  "ops.delivery_failures",
  "ops.system_alert",
  "ops.access_changed",
  "ops.esign_changed",
  "esign.signing_link",
  "payment_instructions.changed",
  "tax_form.ready",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * Messages a moved company's history may hold that Cap Table doesn't send: sign-in mail, invitations and lockout
 * alerts, which the platform handles. They are kept as history and never resent.
 */
export const HISTORY_NOTIFICATION_TYPES = [
  "auth.sign_in_link",
  "auth.sign_in_use_google",
  "portal.invitation",
  "ops.sign_in_lockout",
] as const;

/** Mail to holders about their equity, which the holder-mail hold keeps back until an app admin releases it. */
export const HOLDER_NOTIFICATION_TYPES: readonly NotificationType[] = [
  "stakeholder.exit_summary",
  "exercise.recorded",
  "ledger.correction_notice",
  "esign.signing_link",
  "tax_form.ready",
];

export const NOTIFICATION_LABELS: Record<NotificationType | (typeof HISTORY_NOTIFICATION_TYPES)[number], string> = {
  "stakeholder.exit_summary": "Exit summary",
  "exercise.recorded": "Exercise recorded",
  "ledger.correction_notice": "Correction notice",
  "holder.email_changed": "Sign-in e-mail changed",
  "ops.delivery_failures": "Daily delivery failures",
  "ops.system_alert": "System alert",
  "ops.access_changed": "Access changed",
  "ops.esign_changed": "E-signature connection changed",
  "esign.signing_link": "Signing request",
  "payment_instructions.changed": "Payment instructions changed",
  "tax_form.ready": "Tax form ready",
  "auth.sign_in_link": "Sign-in link",
  "auth.sign_in_use_google": "Sign in with Google",
  "portal.invitation": "Invitation",
  "ops.sign_in_lockout": "Sign-in lockout",
};

/** The label of a message type, or the type itself for one this version doesn't know. */
export function notificationLabel(type: string): string {
  return (NOTIFICATION_LABELS as Record<string, string>)[type] ?? type;
}

export const NOTIFICATION_STATUSES = ["held", "queued", "sending", "sent", "failed", "cancelled"] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** One message, as the System page lists it. */
export const notificationViewSchema = z.object({
  id: uuidSchema,
  type: z.string(),
  label: z.string(),
  /** A holder's address, or an app admin's as the platform sent it (an internationalized one as given). */
  toEmail: platformEmailSchema,
  toName: z.string().nullable(),
  status: z.enum(NOTIFICATION_STATUSES),
  attempts: z.number().int().nonnegative(),
  relatedType: z.string().nullable(),
  relatedId: z.string().nullable(),
  createdAt: epochMsSchema,
  sentAt: epochMsSchema.nullable(),
  nextAttemptAt: epochMsSchema.nullable(),
  /** Why the last attempt failed, as an error class (`permanent:…` or `transient:…`); never the message. */
  lastError: z.string().nullable(),
});
export type NotificationView = z.infer<typeof notificationViewSchema>;

export const notificationListSchema = pageSchema(notificationViewSchema);
export type NotificationList = z.infer<typeof notificationListSchema>;

/**
 * `held`: what the holder-mail hold keeps back; `failed`: what failed for good, with no try left. `relatedId` keeps only
 * the messages about one record (a command's exit summaries, say).
 */
export const notificationListQuerySchema = z.strictObject({
  status: z.enum(["held", "failed"]),
  relatedId: uuidSchema.optional(),
  ...pageQueryShape,
});

export const releaseNotificationsRequestSchema = z.strictObject({
  ids: z.array(uuidSchema).min(1).max(200),
});
export const discardNotificationsRequestSchema = z.strictObject({
  ids: z.array(uuidSchema).min(1).max(200),
  reason: z.string().trim().min(1).max(500),
});
export const notificationItemsSchema = z.object({ items: z.array(notificationViewSchema) });
export type NotificationItems = z.infer<typeof notificationItemsSchema>;

/** The outbox, as the System page counts it. */
export const outboxCountsSchema = z.object({
  held: z.number().int().nonnegative(),
  queued: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Messages the relay took in the last 24 hours. */
  sentLastDay: z.number().int().nonnegative(),
  /** Whether the holder-mail hold is on. */
  hold: z.boolean(),
  /** Whether the platform's mail relay is set up for this deployment (it isn't in the local preview). */
  relay: z.boolean(),
});
export type OutboxCounts = z.infer<typeof outboxCountsSchema>;

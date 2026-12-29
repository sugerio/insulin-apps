import { z } from "zod";
import { api } from "#shared";

// What each message says. Parameters are typed and checked when the row is written and again when it is sent: ids,
// dates, names and display IDs only, never an amount, a quantity, bank details or a tax id. Links are built when the
// message is sent, from the app's address, so no host is stored.

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timestamp = z.number().int().nonnegative();
/** A name in a message: never a figure (a currency sign, or digits grouped like an amount). */
const noFigures = (value: string) => !/[\p{Sc}]|\p{Nd}{1,3}([,.\s]\p{Nd}{3})+/u.test(value);
const label = (maximum: number) => z.string().trim().min(1).max(maximum).refine(noFigures, "Names must not hold amounts");
const organization = label(200);
/**
 * The company's name as a message gives it. A display name may hold what reads as a figure ("Example 1,000 Holdings",
 * a currency sign), which a message never does: the sign and the separators inside digit groups are dropped, so the
 * change the message tells of is never refused for the company's name.
 */
export function mailOrganization(displayName: string): string {
  const name = displayName.replace(/\p{Sc}/gu, "").replace(/(\p{Nd})[,.\s](?=\p{Nd}{3})/gu, "$1").replace(/\s+/g, " ").trim();
  return organization.safeParse(name).success ? name : "the company";
}

/** Who made a change, as a message names them: their name, else their address, never what reads as a figure. */
export function mailPerson(name: string | null | undefined, email: string | null | undefined): string {
  for (const candidate of [name?.trim(), email?.trim()]) {
    if (candidate && label(200).safeParse(candidate).success) return candidate;
  }
  return "An app admin";
}

/**
 * An address as a message shows it: each invisible format character (Unicode's `Cf`, such as a right-to-left override
 * or a zero-width space) written out where it is, `[U+202E]`, so it can't reorder or hide part of the address on screen.
 * Nothing is removed; what is stored and matched stays exact.
 */
export function visibleFormatCharacters(address: string): string {
  return address.replace(/\p{Cf}/gu, (char) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`);
}

/** A security's display ID ("CS-7", "OPT-40"): never a quantity or an amount. */
export const securityDisplayId = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,63}$/);

export const notificationParamSchemas = {
  "stakeholder.exit_summary": z.strictObject({
    organization,
    effectiveDate: isoDate,
    lastVestingDate: isoDate,
    contractualDeadline: isoDate.optional(),
    isoDeadline: isoDate.optional(),
    // Option grants still waiting for the holder's own signature, which blocks exercising them: the grant's display ID
    // and its exercise deadline only.
    signatureNeeded: z.array(z.strictObject({ grant: securityDisplayId.optional(), deadline: isoDate.optional() })).min(1).max(50).optional(),
    personalSignInEmail: z.email().max(254).optional(),
  }),
  "exercise.recorded": z.strictObject({
    organization,
    exerciseDate: isoDate,
    resultingShareId: securityDisplayId.optional(),
    iso: z.boolean(),
    form3921Deadline: isoDate.optional(),
  }),
  "ledger.correction_notice": z.strictObject({ organization }),
  "holder.email_changed": z.strictObject({
    organization,
    change: z.enum(["added", "removed", "replaced"]),
    changedEmail: z.email().max(254),
  }),
  "ops.delivery_failures": z.strictObject({
    organization,
    localDate: isoDate,
    total: z.number().int().positive(),
    failures: z.array(z.strictObject({
      notificationId: z.uuid(),
      type: z.string().min(3).max(64),
      createdAt: timestamp,
      outcome: z.enum(["failed", "unknown"]),
    })).min(1).max(30),
  }),
  "ops.system_alert": z.strictObject({
    organization,
    // The daily ledger check failed; the platform refused the company's Esign client (nothing is sent for signature
    // until an app admin enters it again); a sealed value didn't open with Cap Table's key; or holders' tax ids didn't.
    kind: z.enum(["ledger_verification_failed", "esign_stopped", "sealed_value_unreadable", "seal_key_invalid", "tax_ids_unreadable"]),
    date: isoDate,
  }),
  "ops.access_changed": z.strictObject({
    organization,
    // The address the platform sent for them, as it has it: an internationalized one included.
    person: api.platformEmailSchema,
    appRole: z.enum(api.STAFF_APP_ROLES),
    orgRole: z.enum(api.STAFF_ORG_ROLES).nullable(),
    /** Not on the approved staff list, or on it with less than they hold. */
    reason: z.enum(["not_listed", "above_level"]),
  }),
  // A signer's turn came on an agreement sent for signature: they sign in Cap Table, signed in, by the sign-by date.
  "esign.signing_link": z.strictObject({
    organization,
    agreement: securityDisplayId.optional(),
    signBy: isoDate,
  }),
  "ops.esign_changed": z.strictObject({
    organization,
    changedBy: label(200),
    changes: z.array(z.enum(api.ESIGN_CONNECTION_CHANGES)).min(1).max(api.ESIGN_CONNECTION_CHANGES.length),
  }),
  "payment_instructions.changed": z.strictObject({
    organization,
    proposedBy: label(200),
    confirmedBy: label(200),
  }),
  // A holder who consented to electronic statements has a Form 3921 (or a corrected one) to open in My portfolio: the
  // tax year only, never an amount or a tax id.
  "tax_form.ready": z.strictObject({
    organization,
    taxYear: z.number().int().min(2000).max(2100),
    corrected: z.boolean(),
  }),
} as const satisfies Record<api.NotificationType, z.ZodType>;

export type NotificationParams<T extends api.NotificationType> = z.infer<(typeof notificationParamSchemas)[T]>;

/** Checks a message's parameters, refusing anything a template doesn't take. */
export function checkParams<T extends api.NotificationType>(type: T, params: unknown): NotificationParams<T> {
  return notificationParamSchemas[type].parse(params) as NotificationParams<T>;
}

export interface RenderContext {
  /** The app's address for a path (`/portfolio`), or null when it isn't known (no relay: nothing is sent then). */
  link: (path: string) => string | null;
  /** The company contact, when one is set: replies go there, and holder mail names it. */
  contact: { name: string; email: string } | null;
}

export interface RenderedMessage {
  subject: string;
  text: string;
  html: string;
  replyTo: string | null;
}

interface Content {
  subject: string;
  paragraphs: string[];
  action?: { label: string; path: string };
  /** Holder mail names the company contact for questions. */
  contactLine?: boolean;
}

const NO_BANK_DETAILS = "We never send bank details by e-mail.";

function contentFor(type: api.NotificationType, raw: unknown): Content {
  switch (type) {
    case "stakeholder.exit_summary": {
      const p = checkParams(type, raw);
      const deadlines = [
        `Your last vesting date is ${p.lastVestingDate}.`,
        p.contractualDeadline ? `Your contractual exercise deadline is ${p.contractualDeadline}.` : null,
        p.isoDeadline ? `Your ISO exercise deadline is ${p.isoDeadline}.` : null,
        ...(p.signatureNeeded ?? []).map((grant) => grant.deadline
          ? `Your signature is still needed on ${grant.grant ?? "another grant"}: you can exercise it only after you sign its agreement, and its exercise deadline is ${grant.deadline}.`
          : `Your signature is still needed on ${grant.grant ?? "another grant"}: you can exercise it only after you sign its agreement.`),
      ].filter((line): line is string => line !== null);
      const access = p.personalSignInEmail
        ? `After ${p.effectiveDate}, you keep seeing your equity in Cap Table by signing in with ${p.personalSignInEmail}.`
        : `No personal e-mail address is on record. Ask the company to keep your access to Cap Table after ${p.effectiveDate}.`;
      return {
        subject: `Your ${p.organization} equity exit summary`,
        paragraphs: [...deadlines, "Sign in to see your vested options and how to exercise them.", access, NO_BANK_DETAILS],
        action: { label: "How to exercise", path: "/portfolio/how-to-exercise" },
        contactLine: true,
      };
    }
    case "exercise.recorded": {
      const p = checkParams(type, raw);
      return {
        subject: `Your ${p.organization} exercise was recorded`,
        paragraphs: [
          `Your exercise dated ${p.exerciseDate} has been recorded.`,
          ...(p.resultingShareId ? [`Resulting share ID: ${p.resultingShareId}.`] : []),
          ...(p.iso ? [`If applicable, Form 3921 will be provided by ${p.form3921Deadline ?? "February 1"}.`] : []),
          NO_BANK_DETAILS,
        ],
        action: { label: "View your record", path: "/portfolio" },
        contactLine: true,
      };
    }
    case "tax_form.ready": {
      const p = checkParams(type, raw);
      return {
        subject: p.corrected ? `Your corrected ${p.organization} Form 3921 for ${p.taxYear}` : `Your ${p.organization} Form 3921 for ${p.taxYear}`,
        paragraphs: [
          p.corrected
            ? `A corrected Form 3921 for tax year ${p.taxYear} is ready. It replaces the one you had.`
            : `Your Form 3921 for tax year ${p.taxYear} is ready.`,
          "Sign in to open it in My portfolio, under Tax. You agreed to receive it electronically; you can ask for paper instead there.",
          NO_BANK_DETAILS,
        ],
        action: { label: "Open your tax forms", path: "/portfolio/tax" },
        contactLine: true,
      };
    }
    case "ledger.correction_notice": {
      const p = checkParams(type, raw);
      return {
        subject: `A record for ${p.organization} was corrected`,
        paragraphs: ["A record was corrected. Sign in to see the current details.", NO_BANK_DETAILS],
        action: { label: "Review the correction", path: "/portfolio" },
        contactLine: true,
      };
    }
    case "holder.email_changed": {
      const p = checkParams(type, raw);
      return {
        subject: `Your ${p.organization} sign-in e-mail changed`,
        paragraphs: [`A sign-in e-mail was ${p.change}: ${p.changedEmail}.`, "Contact the company immediately if this wasn't you."],
        action: { label: "Review your record", path: "/portfolio" },
        contactLine: true,
      };
    }
    case "ops.delivery_failures": {
      const p = checkParams(type, raw);
      const omitted = p.total - p.failures.length;
      return {
        subject: `${p.organization}: e-mail delivery failures on ${p.localDate}`,
        paragraphs: [
          `${p.total} e-mail${p.total === 1 ? " needs" : "s need"} a look: Cap Table couldn't deliver ${p.total === 1 ? "it" : "them"}.`,
          ...p.failures.map((failure) =>
            `${api.notificationLabel(failure.type)}, written ${new Date(failure.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC${failure.outcome === "unknown" ? " (delivery unknown)" : ""}`),
          ...(omitted > 0 ? [`And ${omitted} more.`] : []),
          "Resend them from Company › System.",
        ],
        action: { label: "Open Company › System", path: "/system" },
      };
    }
    case "ops.system_alert": {
      const p = checkParams(type, raw);
      if (p.kind === "esign_stopped") {
        return {
          subject: `${p.organization}: e-signature stopped`,
          paragraphs: [
            `On ${p.date} the platform refused the Esign client ${p.organization} sends agreements for signature with: it may have been deleted, or its secret rotated.`,
            "Nothing is sent for signature until an app admin enters the client again, or tests it, on Company › Profile & Settings › E-signature.",
          ],
          action: { label: "Open E-signature", path: "/company#esign" },
        };
      }
      if (p.kind === "seal_key_invalid") {
        return {
          subject: `${p.organization}: Cap Table's credential key is missing or malformed`,
          paragraphs: [
            `On ${p.date} Cap Table found its credential key missing or malformed, so it can't open the values it keeps sealed for ${p.organization}, such as the Esign client's secret and holders' tax ids, and nothing is sent for signature.`,
            "Ask the operator to set the key again: the same keys, each as v<n>:<key>, separated by commas.",
          ],
          action: { label: "Open Company › System", path: "/system" },
        };
      }
      if (p.kind === "tax_ids_unreadable") {
        return {
          subject: `${p.organization}: holders' tax ids can't be opened`,
          paragraphs: [
            `On ${p.date} Cap Table found tax ids it keeps sealed for ${p.organization} that its credential key can't open: the key they were sealed with is missing or changed.`,
            "They are never read as empty, and the IRIS export refuses until they open. Ask the operator to put the key back in Cap Table's credential key, or enter those tax ids again.",
          ],
          action: { label: "Open Tax forms", path: "/compliance/tax-forms" },
        };
      }
      if (p.kind === "sealed_value_unreadable") {
        return {
          subject: `${p.organization}: a sealed value can't be opened`,
          paragraphs: [
            `On ${p.date} Cap Table couldn't open a value it keeps sealed for ${p.organization}, such as the Esign client's secret: the key it was sealed with is missing or changed.`,
            "Ask the operator to check Cap Table's credential key. Until then, enter the Esign client again on Company › Profile & Settings › E-signature.",
          ],
          action: { label: "Open E-signature", path: "/company#esign" },
        };
      }
      return {
        subject: `${p.organization}: the daily ledger check found a problem`,
        paragraphs: [
          `The daily ledger check of ${p.date} found a problem in ${p.organization}'s records.`,
          "Look at the details on Company › System. Don't repair the ledger or its checkpoints by hand.",
        ],
        action: { label: "Open Company › System", path: "/system" },
      };
    }
    case "ops.access_changed": {
      const p = checkParams(type, raw);
      const access = `${api.STAFF_APP_ROLE_LABELS[p.appRole]} access to Cap Table${p.orgRole ? ` and the organization role ${api.ORG_ROLE_LABELS[p.orgRole]}` : ""}`;
      const person = visibleFormatCharacters(p.person);
      return {
        subject: p.reason === "not_listed"
          ? `${p.organization}: someone not on the approved staff list has access`
          : `${p.organization}: someone has more access than the approved staff list allows`,
        paragraphs: [
          p.reason === "not_listed"
            ? `${person} has ${access} in ${p.organization}, and isn't on the company's approved staff list.`
            : `${person} has ${access} in ${p.organization}, more than their entry on the approved staff list allows.`,
          ...(p.orgRole ? ["An organization role shows the organization's people page, which lists the company's holders."] : []),
          "Cap Table can't change roles. If this wasn't meant, ask an organization admin to change the role in Insulin; if it was, update the list on Company › System.",
        ],
        action: { label: "Open Company › System", path: "/system" },
      };
    }
    case "esign.signing_link": {
      const p = checkParams(type, raw);
      const what = p.agreement ? `the agreement for ${p.agreement}` : "an agreement";
      return {
        subject: `${p.organization}: please sign ${what}`,
        paragraphs: [
          `${p.organization} asks you to sign ${what} electronically, by ${p.signBy}.`,
          "Sign in to Cap Table with this address to review the document and sign. The signing page sends a 6-digit code to this address to confirm it's you.",
        ],
        action: { label: "Review and sign", path: "/signing" },
        contactLine: true,
      };
    }
    case "ops.esign_changed": {
      const p = checkParams(type, raw);
      const what: Record<api.EsignConnectionChange, string> = {
        clientId: "entered a new Esign client",
        clientSecret: "entered a new client secret",
        enabled: "turned e-signature on",
        disabled: "turned e-signature off",
      };
      const changes = p.changes.map((change) => what[change]);
      const list = changes.length > 1 ? `${changes.slice(0, -1).join(", ")} and ${changes.at(-1)}` : changes[0];
      return {
        subject: `${p.organization}: the e-signature connection changed`,
        paragraphs: [
          `${p.changedBy} ${list} for ${p.organization}. Agreements sent for signature go through the Esign client saved there.`,
          "If you didn't expect this, check Company › Profile & Settings › E-signature.",
        ],
        action: { label: "Open E-signature", path: "/company#esign" },
      };
    }
    case "payment_instructions.changed": {
      const p = checkParams(type, raw);
      return {
        subject: `${p.organization}: the payment instructions changed`,
        paragraphs: [
          p.proposedBy === p.confirmedBy
            ? `${p.confirmedBy} proposed and confirmed new payment instructions for ${p.organization}.`
            : `${p.confirmedBy} confirmed new payment instructions for ${p.organization}, proposed by ${p.proposedBy}.`,
          "Holders now see them on How to exercise when they pay for an exercise. This message holds no bank details.",
          "If you didn't expect this change, check Company › Profile & Settings › Payment instructions before a holder pays.",
        ],
        action: { label: "Open Payment instructions", path: "/company#payment" },
      };
    }
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Renders a message as plain text and the HTML that follows it. Throws on parameters its template doesn't take. */
export function renderNotification(type: string, rawParams: string, context: RenderContext): RenderedMessage {
  if (!(api.NOTIFICATION_TYPES as readonly string[]).includes(type)) throw new Error(`Cap Table doesn't send ${type}`);
  const content = contentFor(type as api.NotificationType, JSON.parse(rawParams) as unknown);
  const contact = content.contactLine && context.contact
    ? `Questions? Contact ${context.contact.name} at ${context.contact.email}.`
    : null;
  const url = content.action ? context.link(content.action.path) : null;
  const lines = [...content.paragraphs, ...(contact ? [contact] : [])];
  const text = [...lines, ...(url && content.action ? ["", `${content.action.label}: ${url}`] : [])].join("\n");
  const button = url && content.action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:#1f2937;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;font-weight:600">${escapeHtml(content.action.label)}</a></p>`
    : "";
  const html = "<!doctype html><html><body style=\"margin:0;background:#f6f7f9;color:#111827;font-family:Arial,sans-serif\">"
    + "<div style=\"max-width:600px;margin:0 auto;padding:28px 20px\"><div style=\"background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:24px\">"
    + lines.map((line) => `<p style="margin:0 0 14px">${escapeHtml(line)}</p>`).join("")
    + button
    + "</div><p style=\"color:#6b7280;font-size:12px;margin:16px 4px\">An automated message from Cap Table.</p></div></body></html>";
  return { subject: content.subject.slice(0, 200), text: text.slice(0, 20_000), html, replyTo: context.contact?.email ?? null };
}

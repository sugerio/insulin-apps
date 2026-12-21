import { engine } from "#shared";
import { canSignIn, emailType, isCompanyAddress, type EmailKind, type EmailPurpose } from "../../access/stakeholder-email.ts";
import { ApiError } from "../../http.ts";
import { prepareNotification } from "../../notifications/queue.ts";
import { mailOrganization, securityDisplayId } from "../../notifications/templates.ts";
import { CommandDocuments } from "../documents.ts";
import { auditInsert, stmt } from "../statements.ts";
import type { CommandContext, CommandPlan, NotificationDraft } from "../types.ts";
import {
  assertNotSelfDealing,
  currentState,
  holderOfTarget,
  isOptionOrWarrant,
  newPlan,
  securityOr404,
  stakeholderAddresses,
  stakeholderOr404,
  type StakeholderRow,
  violation,
} from "./common.ts";

/** The termination fields of `terminate-stakeholder`, `schedule-termination` and a stored scheduled termination. */
export interface TerminationInput {
  stakeholderId: string;
  terminationDate: string;
  terminationType: engine.TerminationType;
  vestingStopDate?: string | undefined;
  disabilityAttestation?: boolean | undefined;
  relationshipAfter: engine.Relationship;
  accelerations: { securityId: string; quantity: string; reason: string; documentId: string }[];
  deadlineExtensions: { securityId: string; newContractualDeadline: string; documentId: string }[];
  repurchaseDeadlines: { securityId: string; lastRepurchaseDate: string; documentId: string | null }[];
  documentIds: string[];
  note?: string | undefined;
  /** Send the holder the exit summary when the termination takes effect; left out, it is sent. */
  exitSummary?: boolean | undefined;
  /** The leaver's personal address, to keep signing in with after they leave: added with the termination (planHandover). */
  futureAccessEmail?: string | undefined;
}

export type TerminationMode =
  | { kind: "immediate" }
  /** Validated at schedule time against today's ledger, as if the date had come (the API contract). */
  | { kind: "schedule" }
  /** Due processing applies a scheduled termination: the same command, plus the SCHEDULED → APPLIED transition. */
  | { kind: "apply"; scheduledTerminationId: string; version: number; createdBy: string | null };

/** The termination fields as stored on a scheduled termination (`scheduled_terminations.request`). */
export function terminationRequest(input: TerminationInput): Record<string, unknown> {
  return {
    stakeholderId: input.stakeholderId,
    terminationDate: input.terminationDate,
    terminationType: input.terminationType,
    vestingStopDate: input.vestingStopDate ?? input.terminationDate,
    ...(input.disabilityAttestation !== undefined ? { disabilityAttestation: input.disabilityAttestation } : {}),
    relationshipAfter: input.relationshipAfter,
    accelerations: input.accelerations,
    deadlineExtensions: input.deadlineExtensions,
    repurchaseDeadlines: input.repurchaseDeadlines,
    documentIds: input.documentIds,
    ...(input.note !== undefined ? { note: input.note } : {}),
    ...(input.exitSummary !== undefined ? { exitSummary: input.exitSummary } : {}),
  };
}

function earliest(dates: (string | null)[]): string | undefined {
  const present = dates.filter((date): date is string => date !== null).sort();
  return present[0];
}

/**
 * The exit summary, to each address the holder signs in with: the last vesting date, the earliest exercise deadlines of
 * the options they keep, and the kept option grants still waiting for their own signature, which can't be exercised
 * until they sign while the window runs. Each such grant is named with its deadline (no quantities or prices), at most
 * the template's 50; a display ID the template refuses (one that could read as a figure) isn't named, and one line
 * says another grant, with the earliest of those deadlines.
 */
async function planExitSummary(
  ctx: CommandContext,
  plan: CommandPlan,
  stakeholder: StakeholderRow,
  state: engine.LedgerState,
  effects: engine.TerminationEffect[],
  effectiveDate: string,
  lastVestingDate: string,
  handover: Handover,
): Promise<void> {
  const kept = effects.filter((effect) => effect.family === "EQUITY_COMPENSATION" && effect.keep.isPositive());
  const contractual = earliest(kept.map((effect) => effect.contractualDeadline));
  const iso = earliest(kept.map((effect) => effect.isoDeadline));
  const pending = kept.flatMap((effect) => {
    const grant = state.securities.get(effect.securityId);
    const option = grant?.identity.subtype === "OPTION_ISO" || grant?.identity.subtype === "OPTION_NSO";
    return grant && option && engine.blocksExercise(grant.executionStatus) ? [{ grant: grant.identity.displayId, deadline: effect.contractualDeadline }] : [];
  });
  const named = pending.filter((entry) => securityDisplayId.safeParse(entry.grant).success);
  const unnamed = pending.filter((entry) => !named.includes(entry));
  const otherDeadline = earliest(unnamed.map((entry) => entry.deadline));
  const signatureNeeded = [
    ...named.map(({ grant, deadline }) => ({ grant, ...(deadline ? { deadline } : {}) })),
    ...(unnamed.length > 0 ? [otherDeadline ? { deadline: otherDeadline } : {}] : []),
  ].slice(0, 50);
  const recipients = await stakeholderAddresses(ctx, stakeholder.id);
  if (handover.added !== null && !recipients.includes(handover.added)) recipients.push(handover.added);
  for (const email of recipients) {
    plan.notifications.push({
      type: "stakeholder.exit_summary",
      toEmail: email,
      toName: stakeholder.display_name,
      params: {
        organization: mailOrganization(ctx.org.display_name),
        effectiveDate,
        lastVestingDate,
        ...(contractual ? { contractualDeadline: contractual } : {}),
        ...(iso ? { isoDeadline: iso } : {}),
        ...(signatureNeeded.length > 0 ? { signatureNeeded } : {}),
        ...(handover.signsInAfter !== null ? { personalSignInEmail: handover.signsInAfter } : {}),
      },
      dedupeKey: `exit-summary:${plan.commandId}:${email}`,
      relatedType: "command",
      relatedId: plan.commandId,
      // The company address the hand-over removes in this batch still gets the summary.
      ...(handover.removed.includes(email) ? {} : { stillAddressOf: stakeholder.id }),
    });
  }
}

interface LiveEmail {
  id: string;
  email: string;
  kind: EmailKind;
  purpose: EmailPurpose | null;
  invited_at: number | null;
}

/**
 * What the hand-over changes: the address added, and the addresses removed (lower-case). And the holder's own address
 * that signs in once the termination takes effect, which the exit summary names: the one added, or else one on file.
 */
interface Handover {
  added: string | null;
  removed: string[];
  signsInAfter: string | null;
}

/**
 * The hand-over of a leaver's sign-in. While the company has e-mail domains, an individual's company address stops
 * signing in when the termination takes effect (when it's recorded, or on its date when it's scheduled). A personal
 * address given with the termination is added at once, as their own address that signs in and gets notices, so they keep
 * seeing their holdings; without domains it is added beside the addresses they have. Every address they had, and the
 * one added, is told of each change. No change is made without a person to record it as (a scheduled termination
 * from an import has none).
 */
async function planHandover(
  ctx: CommandContext,
  plan: CommandPlan,
  stakeholder: StakeholderRow,
  input: TerminationInput,
  mode: TerminationMode,
): Promise<Handover> {
  const domains = ctx.settings.access.companyEmailDomains;
  const { results: live } = await ctx.db.prepare(
    `SELECT id, lower(email) AS email, kind, purpose, invited_at FROM stakeholder_emails
     WHERE org_id = ? AND stakeholder_id = ? AND removed_at IS NULL ORDER BY created_at, id`,
  ).bind(ctx.org.id, stakeholder.id).all<LiveEmail>();
  const typeOf = (row: Pick<LiveEmail, "email" | "kind">) => emailType(domains, stakeholder.kind, row);
  const company = live.filter((row) => typeOf(row) === "company");
  const personal = live.filter((row) => typeOf(row) === "personal");
  const future = input.futureAccessEmail?.toLowerCase();
  if (future !== undefined && stakeholder.kind !== "individual") {
    throw new ApiError("validation_failed", "Only an individual has a personal address to sign in with", [
      { path: "futureAccessEmail", message: "Add an institution's contacts on its stakeholder page" },
    ]);
  }
  if (future !== undefined && isCompanyAddress(domains, future)) {
    plan.violations.push(violation("FUTURE_ACCESS_EMAIL_IS_COMPANY", "The address for after they leave must be a personal one, not at one of the company's e-mail domains"));
  } else if (future !== undefined && personal.length > 0 && !personal.some((row) => row.email === future)) {
    plan.violations.push(violation("SECOND_PERSONAL_EMAIL", "They already have a personal address: change it on their stakeholder page instead"));
  }
  const added = future !== undefined && mode.kind !== "apply" && !isCompanyAddress(domains, future) && personal.length === 0
    && !live.some((row) => row.email === future) ? future : null;
  const leaving = mode.kind === "schedule" ? [] : company;
  // Only when the termination takes away the address they sign in with: a holder with none loses nothing by it.
  const keepsSigningIn = added !== null || live.some((row) => !company.includes(row) && canSignIn(domains, stakeholder.kind, row));
  if (company.length > 0 && mode.kind !== "apply" && !keepsSigningIn) {
    plan.warnings.push({ code: "NO_PERSONAL_SIGN_IN_EMAIL", message: "Their company address stops signing in and no other address would: add their personal address so they can still see their holdings" });
  }

  const onFile = live.find((row) => row.kind === "self" && !company.includes(row) && canSignIn(domains, stakeholder.kind, row))?.email ?? null;

  const actor = mode.kind === "apply" ? mode.createdBy : ctx.actor.userId;
  if (actor === null || (added === null && leaving.length === 0)) return { added: null, removed: [], signsInAfter: onFile };
  const audit = (action: string, emailId: string) => auditInsert({
    occurredAt: ctx.now, orgId: ctx.org.id, actorKind: ctx.actor.kind, actorUserId: actor, actorEmail: ctx.actor.email,
    authMethod: ctx.actor.authMethod, action, targetType: "stakeholder_email", targetId: emailId, result: "success",
    reason: "termination", ip: ctx.actor.ip ?? null, userAgent: ctx.actor.userAgent ?? null, requestId: ctx.actor.requestId ?? null,
    details: { stakeholderId: stakeholder.id },
  });
  const changes: { change: "added" | "removed"; email: string; operationId: string }[] = [];
  for (const row of leaving) {
    plan.workflow.push(stmt(
      "UPDATE stakeholder_emails SET removed_at = ?, removed_by = ? WHERE org_id = ? AND id = ? AND removed_at IS NULL",
      ctx.now, actor, ctx.org.id, row.id,
    ), audit("stakeholder_email.removed", row.id));
    changes.push({ change: "removed", email: row.email, operationId: row.id });
  }
  if (added !== null) {
    const id = crypto.randomUUID();
    const invited = live.map((row) => row.invited_at).filter((at): at is number => at !== null);
    plan.workflow.push(
      // Holds while nobody added the address, or (with domains) a personal one, since this was planned.
      stmt(
        `INSERT INTO batch_assertions (ok) SELECT NOT EXISTS (
           SELECT 1 FROM stakeholder_emails WHERE org_id = ?1 AND stakeholder_id = ?2 AND removed_at IS NULL
             AND (lower(email) = ?3 OR (?4 = 1 AND kind = 'self'
               AND lower(substr(email, instr(email, '@') + 1)) NOT IN (SELECT value FROM json_each(?5)))))`,
        ctx.org.id, stakeholder.id, added, domains.length > 0 ? 1 : 0, JSON.stringify(domains),
      ),
      stmt(
        `INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, purpose, added_reason, invited_at, added_by, created_at)
         VALUES (?, ?, ?, ?, 'self', 'both', 'admin', ?, ?, ?)`,
        id, ctx.org.id, stakeholder.id, added, invited.length > 0 ? Math.max(...invited) : null, actor, ctx.now,
      ),
      audit("stakeholder_email.added", id),
    );
    changes.push({ change: "added", email: added, operationId: id });
  }
  const recipients = [...new Set([...live.map((row) => row.email), ...(added !== null ? [added] : [])])];
  for (const change of changes) {
    for (const toEmail of recipients) {
      const notice: NotificationDraft = {
        type: "holder.email_changed",
        toEmail,
        params: { organization: mailOrganization(ctx.org.display_name), change: change.change, changedEmail: change.email },
        dedupeKey: `stakeholder-email:${change.change}:${change.operationId}:${toEmail}`,
        relatedType: "stakeholder",
        relatedId: stakeholder.id,
      };
      // A scheduled termination writes only its workflow rows, so its notices go there.
      if (mode.kind === "schedule") plan.workflow.push(prepareNotification(ctx.db, ctx.now, { ...notice, orgId: ctx.org.id }).statement);
      else plan.notifications.push(notice);
    }
  }
  return { added, removed: leaving.map((row) => row.email), signsInAfter: added ?? onFile };
}

/**
 * terminate-stakeholder (the API contract; the product rules): the termination fact, the unvested remainder of every award
 * cancelled at the vesting stop, the chosen accelerations, extensions and repurchase dates; in the same batch the
 * relationship change and scheduled-workflow transition.
 */
export async function planTermination(
  ctx: CommandContext,
  input: TerminationInput,
  mode: TerminationMode,
): Promise<{ plan: CommandPlan; documents: CommandDocuments }> {
  await assertNotSelfDealing(ctx, [input.stakeholderId]);
  const stakeholder = await stakeholderOr404(ctx, input.stakeholderId);
  const plan = newPlan(ctx, "terminate-stakeholder");
  plan.note = input.note ?? null;
  plan.codeMap = { FUTURE_EFFECTIVE_DATE: "TERMINATION_DATE_IN_FUTURE" };
  plan.ignoredEngineWarnings = [];
  const documents = new CommandDocuments(ctx.db, ctx.org.id);
  const stop = input.vestingStopDate ?? input.terminationDate;
  if (mode.kind === "immediate" && input.terminationDate > ctx.today) {
    plan.violations.push(violation("TERMINATION_DATE_IN_FUTURE", "A future termination date is scheduled instead (schedule-termination)"));
  }
  if (mode.kind === "schedule" && input.terminationDate <= ctx.today) {
    plan.violations.push(violation("TERMINATION_DATE_NOT_IN_FUTURE", "A scheduled termination is after today; record a past or today's date as a termination"));
  }
  if (stop > input.terminationDate) {
    plan.violations.push(violation("VESTING_STOP_AFTER_TERMINATION", "The vesting stop can be earlier than the termination date, never later"));
  }
  // Scheduled terminations are previewed as of their date, so vesting up to then is counted (the API contract).
  const state = currentState(ctx, mode.kind === "schedule" && input.terminationDate > ctx.today ? input.terminationDate : ctx.today);
  const standing = state.stakeholders.get(stakeholder.id);
  if (standing && (standing.terminations.length > 0 || standing.laterTerminations.length > 0)) {
    plan.violations.push(violation("ALREADY_TERMINATED", "This stakeholder's termination is already recorded"));
  }
  if (mode.kind !== "apply") {
    const scheduled = await ctx.db.prepare(
      "SELECT termination_date FROM scheduled_terminations WHERE org_id = ? AND stakeholder_id = ? AND status = 'SCHEDULED'",
    ).bind(ctx.org.id, stakeholder.id).first<{ termination_date: string }>();
    if (scheduled) {
      plan.violations.push(violation("ALREADY_TERMINATED", `A termination is scheduled for ${scheduled.termination_date}; cancel it first`));
    }
  }
  const own = (securityId: string, path: string) => {
    const security = securityOr404(state, securityId);
    if (security.identity.stakeholderId !== stakeholder.id) {
      throw new ApiError("validation_failed", "That security belongs to another stakeholder", [{ path, message: "Choose one of this stakeholder's securities" }]);
    }
    return security;
  };
  const accelerations: Record<string, engine.Dec> = {};
  input.accelerations.forEach((acceleration, index) => {
    own(acceleration.securityId, `accelerations.${index}.securityId`);
    accelerations[acceleration.securityId] = (accelerations[acceleration.securityId] ?? engine.Dec.ZERO).add(engine.Dec.parse(acceleration.quantity));
  });
  input.deadlineExtensions.forEach((extension, index) => {
    if (!isOptionOrWarrant(own(extension.securityId, `deadlineExtensions.${index}.securityId`))) {
      plan.violations.push(violation("NOT_OPTION_OR_WARRANT", "Only options and warrants have an exercise deadline to extend", { securityId: extension.securityId }));
    }
  });
  input.repurchaseDeadlines.forEach((deadline, index) => own(deadline.securityId, `repurchaseDeadlines.${index}.securityId`));

  const effects = engine.terminationPreview(state, stakeholder.id, {
    terminationDate: input.terminationDate,
    terminationType: input.terminationType,
    vestingStopDate: stop,
    disabilityAttestation: input.disabilityAttestation === true,
    accelerations,
  });
  for (const effect of effects) {
    if (effect.blockedBy === "stop_before_issue") {
      plan.violations.push(violation("VESTING_STOP_BEFORE_ISSUE", "The vesting stop is before this grant was issued", { securityId: effect.securityId }));
    }
    const requested = accelerations[effect.securityId];
    if (requested && requested.gt(effect.acceleration)) {
      plan.violations.push(violation("ACCELERATION_EXCEEDS_UNVESTED", `Accelerates ${requested} with ${effect.acceleration} unvested at the stop`, { securityId: effect.securityId }));
    }
  }

  plan.transactions.push({
    type: "X_STAKEHOLDER_TERMINATION",
    effectiveDate: input.terminationDate,
    payload: {
      stakeholder_id: stakeholder.id,
      termination_date: input.terminationDate,
      termination_type: input.terminationType,
      vesting_stop_date: stop,
      ...(input.disabilityAttestation !== undefined ? { disability_attestation: input.disabilityAttestation } : {}),
      relationship_before: stakeholder.relationship,
      relationship_after: input.relationshipAfter,
    },
  });
  await documents.requireAll([
    ...input.accelerations.map((a) => a.documentId),
    ...input.deadlineExtensions.map((d) => d.documentId),
    ...input.repurchaseDeadlines.flatMap((r) => (r.documentId === null ? [] : [r.documentId])),
    ...input.documentIds,
  ]);
  for (const acceleration of input.accelerations) {
    plan.transactions.push({
      type: "TX_VESTING_ACCELERATION",
      effectiveDate: stop,
      payload: {
        security_id: acceleration.securityId,
        quantity: acceleration.quantity,
        reason_text: acceleration.reason,
        x_document: documents.ref(acceleration.documentId),
      },
    });
    plan.documents.push({ documentId: acceleration.documentId, role: "EVIDENCE", target: { type: "security", id: acceleration.securityId } });
  }
  for (const effect of effects) {
    if (effect.family !== "EQUITY_COMPENSATION" || !effect.cancel.isPositive() || effect.blockedBy !== null) continue;
    plan.transactions.push({
      type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      effectiveDate: stop,
      payload: {
        security_id: effect.securityId,
        quantity: effect.cancel.toString(),
        reason_text: "Termination",
        x_reason: "TERMINATION",
        x_vesting_portion: "UNVESTED",
      },
    });
  }
  for (const extension of input.deadlineExtensions) {
    plan.transactions.push({
      type: "X_SECURITY_MODIFICATION",
      effectiveDate: input.terminationDate,
      payload: {
        kind: "CONTRACTUAL_DEADLINE_EXTENSION",
        security_id: extension.securityId,
        new_contractual_deadline: extension.newContractualDeadline,
        document: documents.ref(extension.documentId),
      },
    });
    plan.documents.push({ documentId: extension.documentId, role: "EVIDENCE", target: { type: "security", id: extension.securityId } });
  }
  const recorded = new Set(input.repurchaseDeadlines.map((r) => r.securityId));
  for (const deadline of input.repurchaseDeadlines) {
    plan.transactions.push({
      type: "X_SECURITY_MODIFICATION",
      effectiveDate: input.terminationDate,
      payload: {
        kind: "REPURCHASE_DEADLINE",
        security_id: deadline.securityId,
        last_repurchase_date: deadline.lastRepurchaseDate,
        ...(deadline.documentId !== null ? { document: documents.ref(deadline.documentId) } : {}),
      },
    });
    if (deadline.documentId !== null) plan.documents.push({ documentId: deadline.documentId, role: "EVIDENCE", target: { type: "security", id: deadline.securityId } });
  }
  // Restricted shares keep their unvested shares, repurchaseable until a date the agreement sets: without one recorded
  // anywhere the termination blocks until it is entered (the product rules). A lot whose agreement sets no deadline
  // (an `x_no_deadline` right) has its terms recorded.
  for (const effect of effects) {
    if (effect.family !== "STOCK" || !effect.unvestedShares.isPositive() || recorded.has(effect.securityId)) continue;
    const security = state.securities.get(effect.securityId)!;
    const plansDefault = engine.planTermsOn(state, security.identity.stockPlanId, input.terminationDate)?.defaultRepurchaseWindow ?? null;
    if (security.lastRepurchaseDate === null && (security.repurchaseRight?.window ?? null) === null && security.repurchaseRight?.noDeadline !== true && plansDefault === null) {
      plan.violations.push(violation("REPURCHASE_DEADLINE_NOT_RECORDED", `Enter the last repurchase date of ${security.identity.displayId} from its agreement`, { securityId: effect.securityId }));
    }
  }
  for (const documentId of input.documentIds) plan.documents.push({ documentId, role: "EVIDENCE", target: { type: "transaction_index", index: 0 } });
  plan.violations.push(...await documents.check(plan.documents, holderOfTarget(state, [])));
  const handover = await planHandover(ctx, plan, stakeholder, input, mode);

  if (mode.kind !== "schedule") {
    // Even when the relationship stays: the version read + 1 makes the stakeholders trigger refuse the batch (stale
    // version) after a profile edit, which appends nothing to the ledger, so the head check can't see it.
    plan.workflow.push(stmt(
      "UPDATE stakeholders SET relationship = ?, version = ?, updated_at = ? WHERE org_id = ? AND id = ?",
      input.relationshipAfter, stakeholder.version + 1, ctx.now, ctx.org.id, stakeholder.id,
    ));
    if (mode.kind === "apply") {
      plan.workflow.push(stmt(
        "UPDATE scheduled_terminations SET status = 'APPLIED', applied_command_id = ?, version = ?, updated_at = ? WHERE org_id = ? AND id = ?",
        plan.commandId, mode.version + 1, ctx.now, ctx.org.id, mode.scheduledTerminationId,
      ));
    }
    if (input.exitSummary !== false) await planExitSummary(ctx, plan, stakeholder, state, effects, input.terminationDate, stop, handover);
  }
  const cancelled = plan.transactions.filter((tx) => tx.type === "TX_EQUITY_COMPENSATION_CANCELLATION").length;
  plan.audit = {
    summary: mode.kind === "apply" ? "Scheduled termination applied" : "Termination recorded",
    targetType: "stakeholder",
    targetId: stakeholder.id,
    details: {
      stakeholderId: stakeholder.id,
      terminationType: input.terminationType,
      cancelledAwards: cancelled,
      ...(mode.kind === "apply" ? { scheduledTerminationId: mode.scheduledTerminationId } : {}),
    },
  };
  return { plan, documents };
}

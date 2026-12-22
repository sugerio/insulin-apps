import { api, engine } from "#shared";
import { ADMIN_SEEN_WITHIN_MS } from "../notifications/admins.ts";
import { unapprovedCount } from "../access/approved-staff.ts";
import { holderWindow } from "../access/holder-window.ts";
import { signInNowSql } from "../access/stakeholder-email.ts";
import { esignAttention } from "../esign/connection.ts";
import { taxAttention } from "../tax/attention.ts";
import { signedWith, type EnvelopeRow } from "../esign/envelopes.ts";
import { dec, decOrNull, echo, ratio, type ReadContext } from "./context.ts";
import { pendingExpiryRuns } from "./expiry-runs.ts";
import { describeAudit, ActorLabels } from "./records.ts";
import { repurchaseWindow, securityList, securityLookups } from "./securities.ts";
import { signInLostCount } from "./stakeholders.ts";
import { compareStockClasses } from "./structure.ts";
import { loadValuations } from "./valuations.ts";

/**
 * The cap table, dashboard and Securities Status queues, all computed from the replayed
 * ledger: the three metrics, plan capacity, holder totals and the queues that need an admin.
 */

async function namesAndRows(ctx: ReadContext) {
  const { results } = await ctx.db.prepare("SELECT id, display_name, relationship, issuer_assigned_id FROM stakeholders WHERE org_id = ?")
    .bind(ctx.org.id).all<{ id: string; display_name: string; relationship: api.Stakeholder["relationship"]; issuer_assigned_id: string | null }>();
  return new Map(results.map((row) => [row.id, row]));
}

/**
 * While the company's holder window is on: the last days of the windows that close within 30 days, of holders whose
 * access follows it (`auto`, not outside counsel) and who have an address. Their holdings are gone; this is the notice
 * to send them their tax documents, or to open their access.
 */
async function holderWindowsEnding(ctx: ReadContext, state: engine.LedgerState): Promise<string[]> {
  if (!ctx.settings.access.holderWindow || ctx.settings.holderView.off) return [];
  const { results } = await ctx.db.prepare(
    `SELECT s.id FROM stakeholders s JOIN orgs o ON o.id = s.org_id
     WHERE s.org_id = ?1 AND s.portal_access = 'auto' AND s.outside_counsel = 0 AND s.archived_at IS NULL AND s.merged_into_id IS NULL
       AND EXISTS (SELECT 1 FROM stakeholder_emails se WHERE se.org_id = s.org_id AND se.stakeholder_id = s.id AND se.removed_at IS NULL AND ${signInNowSql("?2")})`,
  ).bind(ctx.org.id, ctx.now).all<{ id: string }>();
  const horizon = engine.addDays(ctx.today, 30);
  return results.flatMap((row) => {
    const window = holderWindow(state, row.id);
    return !window.holding && window.lastDay !== null && window.lastDay >= ctx.today && window.lastDay <= horizon ? [window.lastDay] : [];
  });
}

async function scheduledStakeholders(ctx: ReadContext): Promise<Set<string>> {
  const { results } = await ctx.db.prepare("SELECT stakeholder_id FROM scheduled_terminations WHERE org_id = ? AND status = 'SCHEDULED'").bind(ctx.org.id).all<{ stakeholder_id: string }>();
  return new Set(results.map((row) => row.stakeholder_id));
}

/** The classes in the one order of every read and export (`compareStockClasses`): the cap table's columns and tiles. */
function classesJson(metrics: engine.CapTableMetrics): api.CapTableResponse["classes"] {
  const ordered = [...metrics.classes].sort((a, b) => compareStockClasses({ id: a.stockClassId, name: a.name, classType: a.classType }, { id: b.stockClassId, name: b.name, classType: b.classType }));
  return ordered.map((stockClass) => ({
    stockClassId: stockClass.stockClassId,
    name: stockClass.name,
    authorized: dec(stockClass.authorized),
    issuedAndOutstanding: dec(stockClass.issuedAndOutstanding),
    fullyDiluted: dec(stockClass.fullyDiluted),
    availableToIssue: dec(stockClass.availableToIssue),
  }));
}

function plansJson(metrics: engine.CapTableMetrics): api.CapTableResponse["plans"] {
  return metrics.plans.map((plan) => ({
    stockPlanId: plan.stockPlanId,
    name: plan.name,
    poolSize: dec(plan.poolSize),
    equityOutstanding: dec(plan.equityOutstanding),
    equityRetired: dec(plan.equityRetired),
    available: dec(plan.availableToGrant),
  }));
}

function decRecord(record: Record<string, engine.Dec>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, dec(value)]));
}

/**
 * The Ownership rows: the metrics' holders, who were each issued a security, then every other stakeholder not merged
 * away, with zeros, so the screen can show them on request and the export lists every stakeholder (the API contract).
 */
function ownershipHolders(state: engine.LedgerState, metrics: engine.CapTableMetrics): engine.HolderMetrics[] {
  const listed = new Set(metrics.holders.map((holder) => holder.stakeholderId));
  const empty = [...state.stakeholders.keys()]
    .filter((id) => !listed.has(id) && engine.resolveStakeholderId(state, id) === id)
    .sort()
    .map((id): engine.HolderMetrics => ({
      stakeholderId: id, relationship: engine.relationshipAsOf(state, id), byClass: {}, stockOutstanding: engine.Dec.ZERO, planAwards: {},
      awardsOutsidePlans: engine.Dec.ZERO, warrants: engine.Dec.ZERO, convertiblesOutstanding: engine.Dec.ZERO, fullyDiluted: engine.Dec.ZERO,
      issuedAndOutstandingPct: engine.Rational.ZERO, fullyDilutedPct: engine.Rational.ZERO, capitalContribution: engine.Dec.ZERO,
      vestedOptions: engine.Dec.ZERO, unvestedOptions: engine.Dec.ZERO, executionPending: engine.Dec.ZERO,
    }));
  return [...metrics.holders, ...empty];
}

export async function capTable(ctx: ReadContext, state: engine.LedgerState, tab: "ownership" | "shares" | "options" | "safes" | "warrants"): Promise<api.CapTableResponse> {
  const metrics = engine.computeMetrics(state);
  const response: api.CapTableResponse = {
    ...echo(ctx, state),
    metrics: {
      issuedAndOutstanding: dec(metrics.issuedAndOutstanding),
      fullyDiluted: dec(metrics.fullyDiluted),
      executionPendingAwards: dec(metrics.executionPendingAwards),
      planAvailable: dec(metrics.planAvailable),
      capitalContribution: dec(metrics.capitalContribution),
    },
    classes: classesJson(metrics),
    plans: plansJson(metrics),
    availablePool: { fullyDiluted: dec(metrics.availablePool.fullyDiluted), fullyDilutedPct: ratio(metrics.availablePool.fullyDilutedPct) },
    totals: { issuedAndOutstanding: dec(metrics.issuedAndOutstanding), fullyDiluted: dec(metrics.fullyDiluted) },
    openingBalances: metrics.openingBalances,
  };
  if (tab === "ownership") {
    const rows = await namesAndRows(ctx);
    const scheduled = await scheduledStakeholders(ctx);
    response.ownership = ownershipHolders(state, metrics).map((holder) => {
      const row = rows.get(holder.stakeholderId);
      const terminated = (state.stakeholders.get(holder.stakeholderId)?.terminations.length ?? 0) > 0;
      return {
        stakeholderId: holder.stakeholderId,
        name: row?.display_name ?? "",
        relationship: holder.relationship,
        issuerAssignedId: row?.issuer_assigned_id ?? null,
        status: terminated ? "terminated" : scheduled.has(holder.stakeholderId) ? "terminating" : "active",
        byClass: decRecord(holder.byClass),
        issuedAndOutstanding: dec(holder.stockOutstanding),
        issuedAndOutstandingPct: ratio(holder.issuedAndOutstandingPct),
        planAwards: decRecord(holder.planAwards),
        awardsOutsidePlans: dec(holder.awardsOutsidePlans),
        warrants: dec(holder.warrants),
        fullyDiluted: dec(holder.fullyDiluted),
        fullyDilutedPct: ratio(holder.fullyDilutedPct),
      };
    });
  } else if (tab === "safes") {
    const identities = new Map(ctx.ledger.reference.securities.map((s) => [s.id, s]));
    const lookups = await securityLookups(ctx, state);
    response.safes = [...state.securities.values()]
      .filter((security) => security.issued && security.identity.family === "CONVERTIBLE")
      .map((security) => {
        const terms = (lookups.txById.get(security.issuance!.transactionId)?.payload ?? {}) as { x_safe_terms?: { valuation_cap?: { amount: string } | null; conversion_timing?: string | null; discount_rate?: string | null } };
        const safe = terms.x_safe_terms;
        return {
          securityId: security.identity.id,
          displayId: security.identity.displayId,
          stakeholderId: security.identity.stakeholderId,
          principal: dec(security.issuedQuantity),
          issueDate: security.issueDate!,
          valuationCap: safe?.valuation_cap ? safe.valuation_cap.amount : null,
          conversionTiming: safe?.conversion_timing ?? null,
          discountRate: safe?.discount_rate ?? null,
          status: security.status,
          convertedInto: security.resultingSecurityIds.map((id) => ({ securityId: id, displayId: identities.get(id)?.displayId ?? id })),
        };
      });
  } else {
    const family = tab === "shares" ? "STOCK" : tab === "options" ? "EQUITY_COMPENSATION" : "WARRANT";
    response.rows = securityList(ctx, state, await securityLookups(ctx, state), family);
  }
  return response;
}

// ---------------------------------------------------------------------------
// Securities Status (the API contract; the product rules)

const MISSING: Record<string, "company_signatory" | "holder" | "both"> = {
  pending_company: "company_signatory",
  pending_holder: "holder",
  pending_both: "both",
};

type Side = (typeof api.PENDING_SIGNER_SIDES)[number];

/** The sides whose signature an execution status still waits for, company first. */
const MISSING_SIDES: Record<string, readonly Side[]> = {
  pending_company: ["company"],
  pending_holder: ["holder"],
  pending_both: ["company", "holder"],
};

/** The side a signature request's signer signs for: an approver signs for the company, a spouse with the holder. */
const SIGNER_SIDE: Record<api.SignatureRequest["signerRole"], Side> = {
  COMPANY_SIGNATORY: "company",
  APPROVER: "company",
  HOLDER: "holder",
  SPOUSE: "holder",
};

interface PendingSignatureRow {
  id: string;
  security_id: string;
  signer_role: api.SignatureRequest["signerRole"];
  signer_name: string | null;
  last_reminder_at: number | null;
}

/**
 * Who still has to sign, by the ledger's execution status (Securities Status "Waiting on"): each missing side's pending
 * signature requests with the signer's name and Pulley's last reminder, or the side alone when no request names it (a
 * grant recorded in the app before every signature was in). A request for a side the ledger no longer waits for is left
 * out, so the list always agrees with "Missing". Never the signer's e-mail.
 */
function pendingSigners(status: string, rows: readonly PendingSignatureRow[]): api.SecuritiesStatus["executionPending"][number]["pendingSigners"] {
  return (MISSING_SIDES[status] ?? []).flatMap((side) => {
    const signers = rows.filter((row) => SIGNER_SIDE[row.signer_role] === side);
    return signers.length
      ? signers.map((row) => ({ role: side, name: row.signer_name, lastReminderAt: row.last_reminder_at }))
      : [{ role: side, name: null, lastReminderAt: null }];
  });
}

type EnvelopeSummary = Pick<EnvelopeRow, "id" | "security_id" | "status" | "parties" | "sent_at" | "expires_on">;

/**
 * The newest envelope of a security, as Securities Status shows it; none once a signed copy can't execute it any more
 * (it doesn't bear the signature still missing).
 */
function envelopeOf(row: EnvelopeSummary | undefined, executionStatus: string): api.SecuritiesStatus["executionPending"][number]["esign"] {
  if (!row || (row.status === "COMPLETED" && signedWith(row, executionStatus) === null)) return null;
  return { id: row.id, status: row.status, sentAt: row.sent_at, expiresOn: row.expires_on };
}

export async function securitiesStatus(ctx: ReadContext, state: engine.LedgerState): Promise<api.SecuritiesStatus> {
  // Requests sent through Esign show as the security's envelope (`esign`), not as more signers waiting.
  const { results: signatureRows } = await ctx.db.prepare(
    `SELECT id, security_id, signer_role, signer_name, last_reminder_at FROM signature_requests
     WHERE org_id = ? AND status = 'PENDING' AND security_id IS NOT NULL AND esign_envelope_id IS NULL ORDER BY created_at, id`,
  ).bind(ctx.org.id).all<PendingSignatureRow>();
  const { results: envelopeRows } = await ctx.db.prepare(
    "SELECT id, security_id, status, parties, sent_at, expires_on FROM esign_envelopes WHERE org_id = ? ORDER BY sent_at, id",
  ).bind(ctx.org.id).all<EnvelopeSummary>();
  const newestEnvelope = new Map(envelopeRows.map((row) => [row.security_id, row]));
  const { results: scheduledRows } = await ctx.db.prepare(
    "SELECT id, stakeholder_id, termination_date, termination_type, vesting_stop_date, version FROM scheduled_terminations WHERE org_id = ? AND status = 'SCHEDULED' ORDER BY termination_date, id",
  ).bind(ctx.org.id).all<{ id: string; stakeholder_id: string; termination_date: string; termination_type: engine.TerminationType; vesting_stop_date: string; version: number }>();
  const pendingSignatures = new Map<string, PendingSignatureRow[]>();
  for (const row of signatureRows) pendingSignatures.set(row.security_id, [...(pendingSignatures.get(row.security_id) ?? []), row]);
  const executionPending: api.SecuritiesStatus["executionPending"] = [];
  const unvestedShares: api.SecuritiesStatus["unvestedSharesFromTerminated"] = [];
  const optionsFromTerminated: api.SecuritiesStatus["optionsFromTerminated"] = [];
  const expiring: api.SecuritiesStatus["expiringWithin90Days"] = [];
  const horizon = engine.addDays(ctx.today, 90);
  for (const security of state.securities.values()) {
    if (!security.issued || !security.outstanding.isPositive()) continue;
    const id = security.identity.id;
    const family = security.identity.family;
    const missing = MISSING[security.executionStatus];
    if (missing) {
      const requests = pendingSignatures.get(id) ?? [];
      executionPending.push({
        securityId: id,
        displayId: security.identity.displayId,
        stakeholderId: security.identity.stakeholderId,
        family,
        issueDate: security.issueDate!,
        missing,
        signatureRequestIds: requests.map((row) => row.id),
        pendingSigners: pendingSigners(security.executionStatus, requests),
        esign: envelopeOf(newestEnvelope.get(id), security.executionStatus),
      });
    }
    if (security.termination !== null && family === "STOCK" && engine.hasVestingSchedule(security)) {
      const position = engine.positionAt(state, security, state.asOf);
      if (position.unvestedOutstanding.isPositive()) {
        const window = repurchaseWindow(state, security, ctx.today);
        unvestedShares.push({
          securityId: id,
          stakeholderId: security.identity.stakeholderId,
          unvested: dec(position.unvestedOutstanding),
          repurchasePrice: decOrNull(security.repurchaseRight?.pricePerShare ?? null),
          lastRepurchaseDate: window.lastDate,
          status: window.status,
        });
      }
    }
    if (security.termination !== null && family === "EQUITY_COMPENSATION") {
      const contractual = engine.contractualDeadline(security);
      const position = engine.positionAt(state, security, state.asOf);
      if (contractual !== null && position.vestedOutstanding.isPositive()) {
        const iso = engine.isoDeadline(state, security);
        optionsFromTerminated.push({
          securityId: id,
          stakeholderId: security.identity.stakeholderId,
          vestedUnexercised: dec(position.vestedOutstanding),
          contractualDeadline: contractual.date,
          contractualDaysLeft: engine.daysBetween(ctx.today, contractual.date),
          isoDeadline: iso?.date ?? null,
          isoDaysLeft: iso?.date ? engine.daysBetween(ctx.today, iso.date) : null,
          executionStatus: security.executionStatus,
        });
      }
    }
    if ((family === "EQUITY_COMPENSATION" || family === "WARRANT") && security.expirationDate !== null && security.expirationDate >= ctx.today && security.expirationDate <= horizon) {
      expiring.push({ securityId: id, displayId: security.identity.displayId, expirationDate: security.expirationDate });
    }
  }
  const scheduledTerminations = scheduledRows.map((row) => {
    const effects = engine.terminationPreview(state, row.stakeholder_id, { terminationDate: row.termination_date, terminationType: row.termination_type, vestingStopDate: row.vesting_stop_date });
    return {
      id: row.id,
      stakeholderId: row.stakeholder_id,
      terminationDate: row.termination_date,
      type: row.termination_type,
      securitiesAffected: effects.length,
      unvestedToCancel: dec(engine.Dec.sum(effects.map((effect) => effect.cancel))),
      version: row.version,
    };
  });
  const status: api.SecuritiesStatus = {
    executionPending,
    scheduledTerminations,
    unvestedSharesFromTerminated: unvestedShares,
    optionsFromTerminated: optionsFromTerminated.sort((a, b) => (a.contractualDeadline < b.contractualDeadline ? -1 : 1)),
    expiringWithin90Days: expiring.sort((a, b) => (a.expirationDate < b.expirationDate ? -1 : 1)),
  };
  return status;
}

// ---------------------------------------------------------------------------
// Dashboard (the API contract; the product rules)

export async function dashboard(ctx: ReadContext, state: engine.LedgerState, sealKey?: string): Promise<api.DashboardResponse> {
  const metrics = engine.computeMetrics(state);
  const status = await securitiesStatus(ctx, state);
  const rows = await namesAndRows(ctx);
  const byRelationship = new Map<string, engine.Dec>();
  for (const holder of metrics.holders) byRelationship.set(holder.relationship, (byRelationship.get(holder.relationship) ?? engine.Dec.ZERO).add(holder.fullyDiluted));
  const fd = metrics.fullyDiluted;
  const share = (value: engine.Dec) => (fd.isZero() ? "0" : ratio(engine.Rational.fromDec(value).div(engine.Rational.fromDec(fd))));
  const ownership = [...byRelationship.entries()]
    .filter(([, value]) => value.isPositive())
    .sort((a, b) => b[1].cmp(a[1]))
    .map(([relationship, value]) => ({ relationship, fullyDiluted: dec(value), pct: share(value) }));
  if (metrics.planAvailable.isPositive()) ownership.push({ relationship: "available", fullyDiluted: dec(metrics.planAvailable), pct: share(metrics.planAvailable) });
  const valuations = await loadValuations(ctx.db, ctx.org.id);
  const inEffect = engine.valuationInEffect(valuations, ctx.today);
  const valuationStatus = inEffect ? engine.valuationStatus(inEffect, valuations, ctx.today) : null;
  const expiryRunsPending = await pendingExpiryRuns(ctx);
  const lastCheck = await ctx.db.prepare("SELECT ok FROM ledger_verifications WHERE org_id = ? ORDER BY id DESC LIMIT 1").bind(ctx.org.id).first<number>("ok");
  const mail = await ctx.db.prepare(
    `SELECT (SELECT COUNT(*) FROM notifications WHERE org_id = ?1 AND status = 'held') AS held,
       EXISTS (SELECT 1 FROM seen_members WHERE org_id = ?1 AND app_role = 'ADMIN' AND left_at IS NULL AND email IS NOT NULL AND last_seen_at > ?2) AS admin_seen`,
  ).bind(ctx.org.id, ctx.now - ADMIN_SEEN_WITHIN_MS).first<{ held: number; admin_seen: number }>();
  const unapprovedStaff = await unapprovedCount(ctx.db, ctx.org.id);
  const accessEnding = await holderWindowsEnding(ctx, state);
  const signInLost = await signInLostCount(ctx, state);
  const esign = await esignAttention(ctx.db, ctx.org.id, sealKey);
  const tax = await taxAttention(ctx.db, ctx.org, state, sealKey);
  const lastExport = await ctx.db.prepare(
    "SELECT MAX(occurred_at) AS at FROM audit_events WHERE org_id = ? AND action = 'company.exported'",
  ).bind(ctx.org.id).first<number | null>("at");
  const isoSoon = status.optionsFromTerminated.filter((row) => row.isoDaysLeft !== null && row.isoDaysLeft >= 0 && row.isoDaysLeft <= 30);
  const repurchaseSoon = status.unvestedSharesFromTerminated.filter((row) => row.status === "closing_soon");
  // A window that lapsed or was never recorded needs counsel's answer, not a countdown: its own line, while there is one.
  // A lot whose agreement sets no deadline has its terms recorded, so it isn't unresolved.
  const repurchaseUnresolved = status.unvestedSharesFromTerminated.filter((row) => row.status === "lapsed" || row.status === "not_recorded");
  const earliest = (dates: (string | null)[]) => dates.filter((d): d is string => d !== null).sort()[0] ?? null;
  const pendingByFamily = (["EQUITY_COMPENSATION", "STOCK", "WARRANT", "CONVERTIBLE"] as const)
    .map((family) => ({ family, count: status.executionPending.filter((row) => row.family === family).length }))
    .filter((entry) => entry.count > 0);
  // Signed in Esign, and not marked executed yet: by Cap Table within minutes, or by an admin (sent by an AI app, refused).
  const esignSigned = status.executionPending.filter((row) => row.esign?.status === "COMPLETED");
  const needsAttention: api.DashboardResponse["needsAttention"] = [
    { kind: "EXECUTION_PENDING", count: status.executionPending.length, dueDate: null, href: "/securities-status#exec", byFamily: pendingByFamily },
    // Only while there is one.
    ...(esignSigned.length > 0 ? [{ kind: "ESIGN_SIGNED" as const, count: esignSigned.length, dueDate: null, href: "/securities-status#exec" }] : []),
    { kind: "SCHEDULED_TERMINATION", count: status.scheduledTerminations.length, dueDate: earliest(status.scheduledTerminations.map((r) => r.terminationDate)), href: "/securities-status#sched" },
    { kind: "ISO_DEADLINE_SOON", count: isoSoon.length, dueDate: earliest(isoSoon.map((r) => r.isoDeadline)), href: "/securities-status#term" },
    { kind: "REPURCHASE_WINDOW_CLOSING", count: repurchaseSoon.length, dueDate: earliest(repurchaseSoon.map((r) => r.lastRepurchaseDate)), href: "/securities-status#rep" },
    // Only while there is one.
    ...(repurchaseUnresolved.length > 0
      ? [{ kind: "REPURCHASE_UNRESOLVED" as const, count: repurchaseUnresolved.length, dueDate: null, href: "/securities-status#rep" }]
      : []),
    {
      kind: "VALUATION_STATUS",
      count: valuationStatus === null || valuationStatus !== "presumptively_valid" ? 1 : 0,
      dueDate: inEffect?.expirationDate ?? null,
      href: "/compliance/409a",
    },
    // Only while a report-only run awaits an administrator: the runs pending confirmation, on their page.
    ...(expiryRunsPending > 0 ? [{ kind: "EXPIRY_RUN_TO_CONFIRM" as const, count: expiryRunsPending, dueDate: null, href: api.EXPIRY_RUNS_HREF }] : []),
    // Only while the newest verification, daily or on demand, failed: a later one that passes clears it.
    ...(lastCheck === 0 ? [{ kind: "LEDGER_CHECK_FAILED" as const, count: 1, dueDate: null, href: api.SYSTEM_HREF }] : []),
    // While the hold is on, and while anything stays held after it is lifted, until an app admin releases or discards it.
    ...(ctx.settings.notifications.hold || (mail?.held ?? 0) > 0 ? [{ kind: "HELD_EMAILS" as const, count: mail?.held ?? 0, dueDate: null, href: api.SYSTEM_HREF }] : []),
    // Admin notices go only to the app admins Cap Table has seen: with none lately, they reach nobody.
    ...(mail && !mail.admin_seen ? [{ kind: "NO_ADMIN_SEEN" as const, count: 1, dueDate: null, href: api.SYSTEM_HREF }] : []),
    // While someone not on the approved staff list, or above their entry, holds staff access: the check detects, and an
    // organization admin changes the role in Insulin, or an app admin the list.
    ...(unapprovedStaff > 0 ? [{ kind: "UNAPPROVED_ACCESS" as const, count: unapprovedStaff, dueDate: null, href: api.SYSTEM_HREF }] : []),
    ...(accessEnding.length > 0 ? [{ kind: "ACCESS_EXPIRING" as const, count: accessEnding.length, dueDate: earliest(accessEnding), href: "/stakeholders" }] : []),
    // While a holder's only sign-in has left (member events): an admin adds and invites another address, often a leaver's
    // personal one, and the line clears once someone signs in at it.
    ...(signInLost > 0 ? [{ kind: "SIGN_IN_LOST" as const, count: signInLost, dueDate: null, href: "/stakeholders" }] : []),
    // While the platform refuses the company's Esign client and sending is on: an app admin enters it again or tests it.
    ...(esign.stopped ? [{ kind: "ESIGN_STOPPED" as const, count: 1, dueDate: null, href: "/company#esign" }] : []),
    // While a value Cap Table keeps sealed no longer opens (its key gone or changed): never read as empty.
    ...(esign.unreadable ? [{ kind: "SEALED_VALUE_UNREADABLE" as const, count: 1, dueDate: null, href: "/company#esign" }] : []),
    // While an issued Form 3921 needs a CORRECTED one: its exercise was reversed or changed, its holder's details
    // changed, or IRIS found errors not settled yet.
    ...(tax.corrections.count > 0
      ? [{ kind: "TAX_FORM_CORRECTION" as const, count: tax.corrections.count, dueDate: null, href: `${api.TAX_FORMS_HREF}?year=${tax.corrections.taxYear}` }]
      : []),
    // While the ledger's list for a year handled outside Cap Table differs from the one kept: a correction or a new
    // form is due outside, then an app admin accepts the current list.
    ...(tax.changedYears.length > 0
      ? [{ kind: "TAX_YEAR_CHANGED" as const, count: tax.changedYears.length, dueDate: null, href: `${api.TAX_FORMS_HREF}?year=${tax.changedYears[0]}` }]
      : []),
    // While holders' tax ids don't open with the credential key: never read as empty.
    ...(tax.unreadableTaxIds > 0 ? [{ kind: "TAX_IDS_UNREADABLE" as const, count: tax.unreadableTaxIds, dueDate: null, href: api.TAX_FORMS_HREF }] : []),
    // For app admins, when no archive export finished in 35 days (or since the company began): the monthly backup.
    ...(ctx.viewer.appAdmin && ctx.now - (lastExport ?? ctx.org.created_at) > api.ARCHIVE_LIMITS.exportDueMs
      ? [{ kind: "ARCHIVE_EXPORT_DUE" as const, count: 1, dueDate: null, href: api.SYSTEM_HREF }]
      : []),
  ];
  const labels = new ActorLabels(ctx);
  const { results: audit } = await ctx.db.prepare(
    "SELECT org_seq AS id, occurred_at, actor_kind, actor_user_id, action, details FROM audit_events WHERE org_id = ? AND result = 'success' ORDER BY org_seq DESC LIMIT 8",
  ).bind(ctx.org.id).all<{ id: number; occurred_at: number; actor_kind: string; actor_user_id: string | null; action: string; details: string | null }>();
  const recentActivity = [];
  for (const row of audit) {
    const actor = row.actor_kind === "system" ? "System maintenance" : row.actor_kind === "import"
      ? api.importSourceLabel(ctx.org.import_source)
      : ((await labels.user(row.actor_user_id)) ?? "Unknown");
    recentActivity.push({ id: row.id, occurredAt: row.occurred_at, description: describeAudit(row), actor });
  }
  const answer: api.DashboardResponse = {
    asOf: state.asOf,
    company: {
      totalCapitalContribution: dec(metrics.capitalContribution),
      fullyDilutedShares: dec(metrics.fullyDiluted),
      stakeholdersWithSecurities: metrics.stakeholdersWithSecurities,
    },
    employeeEquity: metrics.plans.map((plan) => ({
      stockPlanId: plan.stockPlanId,
      name: plan.name,
      granted: dec(plan.equityOutstanding),
      available: dec(plan.availableToGrant),
      usedPct: plan.poolSize.isZero() ? "0" : ratio(engine.Rational.fromDec(plan.equityOutstanding.clampZero()).div(engine.Rational.fromDec(plan.poolSize))),
    })),
    ownershipByRelationship: ownership,
    topStakeholders: metrics.holders.filter((holder) => holder.fullyDiluted.isPositive()).slice(0, 10).map((holder) => ({
      stakeholderId: holder.stakeholderId,
      name: rows.get(holder.stakeholderId)?.display_name ?? "",
      fullyDiluted: dec(holder.fullyDiluted),
      pct: ratio(holder.fullyDilutedPct),
    })),
    needsAttention,
    inProgress: {
      executionPending: status.executionPending.length,
      unvestedSharesFromTerminated: status.unvestedSharesFromTerminated.length,
      optionsFromTerminated: status.optionsFromTerminated.length,
      scheduledTerminations: status.scheduledTerminations.length,
    },
    recentActivity,
  };
  return answer;
}

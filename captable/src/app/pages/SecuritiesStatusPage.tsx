import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api } from "#shared";
import { Badge as UiBadge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest } from "../api/request.ts";
import { OwnRecordScope, WriteButton } from "../components/Actions.tsx";
import { DataTable, byDecimal, byDisplayId, byNumber, byText, type Column } from "../components/DataTable.tsx";
import { Badge, ResourceView } from "../components/Feedback.tsx";
import { HolderLink, SecurityLink, holderState } from "../components/Links.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead } from "../components/Page.tsx";
import { CancelScheduledTerminationDialog } from "../components/flows/CancelScheduledTerminationDialog.tsx";
import { CancelSecurityDialog } from "../components/flows/CancelSecurityDialog.tsx";
import { MarkExecutedDialog } from "../components/flows/MarkExecutedDialog.tsx";
import { RecordRepurchaseDialog } from "../components/flows/RecordRepurchaseDialog.tsx";
import { ESIGN_STATUS_LABELS, ESIGN_STATUS_TONES } from "../lib/esign.ts";
import { DASH, daysBetween, formatDate, formatDaysRelative } from "../lib/format.ts";
import { MISSING_LABELS, TERMINATION_TYPE_LABELS } from "../lib/labels.ts";
import { allOf, useResource } from "../lib/useResource.ts";

// Securities Status: the queues that need admin attention, one card per section with a one-line
// explainer and a 10-row table; an empty section collapses to one line. Actions are for owners and admins; none show
// on the admin's own holdings. Mark executed, Cancel and Reverse (a scheduled termination's cancellation) open their
// dialogs, and the queues are read again after each.

type StatusDialog =
  | { kind: "markExecuted"; securityId: string }
  | { kind: "cancel"; securityId: string; reason: "NOT_EXECUTED" | "HOLDER_WAIVER" }
  | { kind: "repurchase"; securityId: string }
  | { kind: "cancelScheduled"; id: string; stakeholderName: string };

const REPURCHASE_LABELS = { open: ["Window open", "teal"], closing_soon: ["Closing soon", "amber"], lapsed: ["Lapsed", "red"], no_deadline: ["No deadline (per agreement)", "teal"], not_recorded: ["Not recorded", "grey"] } as const;

type PendingSigner = api.SecuritiesStatus["executionPending"][number]["pendingSigners"][number];
const SIGNER_SIDE_LABELS: Record<PendingSigner["role"], string> = { company: "Company signatory", holder: "Holder" };

/** Beside an exit-window deadline: whose signature a pending grant still awaits (only the holder's blocks exercise). */
const AWAITING_LABELS: Partial<Record<api.ExecutionStatus, readonly [string, "amber" | "grey"]>> = {
  pending_holder: ["Awaiting holder signature", "amber"],
  pending_both: ["Awaiting holder and company signatures", "amber"],
  pending_company: ["Awaiting company signature", "grey"],
};

interface Lookups {
  securities: ReadonlyMap<string, api.Security>;
  stakeholders: ReadonlyMap<string, api.Stakeholder>;
}

function Section<T>(props: { id: string; title: string; explainer: string; rows: readonly T[]; empty: string; columns: Column<T>[]; rowKey: (row: T) => string; extra?: ReactNode }) {
  const headingId = `${props.id}-title`;
  return (
    <Card id={props.id} className={props.rows.length ? undefined : "gap-2 py-3"} labelledBy={headingId}>
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold">
          {props.title} <UiBadge variant="secondary" className="tabular-nums">{props.rows.length}</UiBadge>
        </h2>
        <p className="text-sm text-muted-foreground">{props.explainer}</p>
      </div>
      {props.extra}
      {props.rows.length ? (
        <DataTable id={`ss-${props.id}`} label={props.title} rows={props.rows} rowKey={props.rowKey} columns={props.columns} toolbar={false} paginate={props.rows.length > 10} />
      ) : (
        <p className="text-xs text-muted-foreground">{props.empty}</p>
      )}
    </Card>
  );
}

export function SecuritiesStatusPage() {
  const { orgId, href } = useWorkspace();
  const status = useResource((signal) => apiRequest(api.routes.getSecuritiesStatus, { params: { orgId }, signal }), [orgId]);
  const securities = useResource((signal) => apiRequest(api.routes.listSecurities, { params: { orgId }, signal }), [orgId]);
  const stakeholders = useResource((signal) => apiRequest(api.routes.listStakeholders, { params: { orgId }, signal }), [orgId]);
  const [dialog, setDialog] = useState<StatusDialog | null>(null);
  const done = () => {
    setDialog(null);
    status.reload();
    securities.reload();
  };
  return (
    <Page title="Securities Status" crumbs={[["Cap Table", href("captable")], ["Securities Status"]]}>
      <Card><PageHead title="Securities Status" sub="The queues that need admin attention." /></Card>
      {/* Names, badges and the outstanding quantities come from the lookups: the queues wait for them. */}
      <ResourceView resource={allOf(status, securities, stakeholders)}>
        {([data, securityList, stakeholderList]) => (
          <StatusSections
            onAction={setDialog}
            data={data}
            lookups={{
              securities: new Map(securityList.items.map((item) => [item.id, item])),
              stakeholders: new Map(stakeholderList.items.map((item) => [item.id, item])),
            }}
          />
        )}
      </ResourceView>
      {dialog?.kind === "markExecuted" ? <MarkExecutedDialog securityId={dialog.securityId} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === "repurchase" ? <RecordRepurchaseDialog securityId={dialog.securityId} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === "cancel" ? <CancelSecurityDialog securityId={dialog.securityId} defaultReason={dialog.reason} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === "cancelScheduled" ? <CancelScheduledTerminationDialog scheduledTerminationId={dialog.id} stakeholderName={dialog.stakeholderName} onClose={() => setDialog(null)} onDone={done} /> : null}
    </Page>
  );
}

function StatusSections({ data, lookups, onAction }: { data: api.SecuritiesStatus; lookups: Lookups; onAction: (dialog: StatusDialog) => void }) {
  const workspace = useWorkspace();
  const { format, today, href } = workspace;
  const holder = (stakeholderId: string, fallback?: string) => {
    const stakeholder = lookups.stakeholders.get(stakeholderId);
    return <HolderLink id={stakeholderId} name={stakeholder?.displayName ?? fallback ?? "Stakeholder"} state={holderState(stakeholder)} />;
  };
  const holderName = (stakeholderId: string) => lookups.stakeholders.get(stakeholderId)?.displayName ?? lookups.securities.get(stakeholderId)?.stakeholderName ?? "";
  const security = (securityId: string, displayId?: string) => {
    const known = lookups.securities.get(securityId);
    return <SecurityLink id={securityId} family={known?.family ?? "EQUITY_COMPENSATION"} displayId={displayId ?? known?.displayId ?? "Security"} />;
  };
  const displayIdOf = (securityId: string) => lookups.securities.get(securityId)?.displayId ?? "";
  const days = (date: string) => <span className="text-xs text-muted-foreground"> ({daysBetween(today, date)} days)</span>;
  const relative = (date: string) => <span className="text-xs text-muted-foreground"> ({formatDaysRelative(today, date)})</span>;
  const awaiting = (status: api.ExecutionStatus) => {
    const label = AWAITING_LABELS[status];
    return label ? <> <Badge tone={label[1]}>{label[0]}</Badge></> : null;
  };
  // One line per pending signer, so a reminder lines up with its signer; no reminder anywhere is a single dash.
  const signerLines = (signers: readonly PendingSigner[], line: (signer: PendingSigner) => string) =>
    signers.map((signer, index) => <div key={index}>{line(signer)}</div>);
  const reminder = (signer: PendingSigner) => (signer.lastReminderAt === null ? DASH : formatDate(format.localDate(signer.lastReminderAt)));

  return (
    <>
      <Section
        id="exec"
        title="Execution pending"
        explainer="Securities with signatures still missing. They count in fully diluted and plan usage. Only a missing holder signature blocks exercise: a grant awaiting only the company's signature can be exercised."
        rows={data.executionPending}
        rowKey={(row) => row.securityId}
        empty="No securities are awaiting signatures."
        columns={[
          { key: "id", label: "Security", render: (row) => security(row.securityId, row.displayId), compare: byDisplayId((row) => row.displayId) },
          { key: "holder", label: "Stakeholder", render: (row) => holder(row.stakeholderId), compare: byText((row) => holderName(row.stakeholderId)) },
          { key: "date", label: "Issue date", render: (row) => formatDate(row.issueDate), compare: byText((row) => row.issueDate) },
          { key: "missing", label: "Missing", render: (row) => <Badge tone="amber">{MISSING_LABELS[row.missing]}</Badge> },
          {
            key: "waiting", label: "Waiting on",
            render: (row) => (
              <>
                {signerLines(row.pendingSigners, (signer) => `${SIGNER_SIDE_LABELS[signer.role]}${signer.name ? ` — ${signer.name}` : ""}`)}
                {row.esign ? (
                  <div>
                    <Badge tone={ESIGN_STATUS_TONES[row.esign.status]}>Esign: {ESIGN_STATUS_LABELS[row.esign.status]}</Badge>
                    {api.isOpenEsignStatus(row.esign.status) ? <span className="text-xs text-muted-foreground"> sign by {formatDate(row.esign.expiresOn)}</span> : null}
                  </div>
                ) : null}
              </>
            ),
          },
          {
            key: "reminder", label: "Last reminder in Pulley",
            render: (row) => (row.pendingSigners.some((signer) => signer.lastReminderAt !== null) ? signerLines(row.pendingSigners, reminder) : DASH),
          },
          {
            key: "actions", label: "",
            render: (row) => (
              <OwnRecordScope own={workspace.isOwn(row.stakeholderId)}>
                <div className="flex items-center gap-2">
                  <WriteButton label="Mark executed" kind="primary" size="xs" ariaLabel={`Mark ${row.displayId} executed`} onClick={() => onAction({ kind: "markExecuted", securityId: row.securityId })} />
                  <WriteButton label="Cancel" size="xs" ariaLabel={`Cancel ${row.displayId}`} onClick={() => onAction({ kind: "cancel", securityId: row.securityId, reason: "NOT_EXECUTED" })} />
                </div>
              </OwnRecordScope>
            ),
          },
        ]}
      />
      <Section
        id="sched"
        title="Scheduled terminations"
        explainer="Terminations recorded with a future date. Vesting continues until then; fully diluted is unchanged."
        rows={data.scheduledTerminations}
        rowKey={(row) => row.id}
        empty="No scheduled terminations."
        columns={[
          { key: "holder", label: "Stakeholder", render: (row) => holder(row.stakeholderId), compare: byText((row) => holderName(row.stakeholderId)) },
          { key: "date", label: "Termination date", render: (row) => <>{formatDate(row.terminationDate)} <span className="text-xs text-muted-foreground">(in {daysBetween(today, row.terminationDate)} days)</span></>, compare: byText((row) => row.terminationDate) },
          { key: "type", label: "Type", render: (row) => TERMINATION_TYPE_LABELS[row.type] },
          { key: "affected", label: "Securities affected", numeric: true, render: (row) => String(row.securitiesAffected), compare: byNumber((row) => row.securitiesAffected) },
          { key: "cancel", label: "Unvested to cancel on that date", numeric: true, render: (row) => format.shares(row.unvestedToCancel), compare: byDecimal((row) => row.unvestedToCancel) },
          {
            key: "actions", label: "",
            render: (row) => (
              <div className="flex items-center gap-2">
                <Button asChild variant="ghost" size="xs"><Link to={href(`stakeholders/${row.stakeholderId}`)}>Open</Link></Button>
                <OwnRecordScope own={workspace.isOwn(row.stakeholderId)}>
                  <WriteButton label="Reverse" size="xs" adminOnly ariaLabel={`Reverse the scheduled termination of ${holderName(row.stakeholderId)}`} onClick={() => onAction({ kind: "cancelScheduled", id: row.id, stakeholderName: holderName(row.stakeholderId) })} />
                </OwnRecordScope>
              </div>
            ),
          },
        ]}
      />
      <Section
        id="rep"
        title="Unvested shares from terminated holders"
        explainer="The company may repurchase unvested shares within the window in the stock purchase agreement."
        rows={data.unvestedSharesFromTerminated}
        rowKey={(row) => row.securityId}
        empty="No open repurchase windows."
        columns={[
          { key: "id", label: "Security", render: (row) => security(row.securityId), compare: byDisplayId((row) => displayIdOf(row.securityId)) },
          { key: "holder", label: "Stakeholder", render: (row) => holder(row.stakeholderId), compare: byText((row) => holderName(row.stakeholderId)) },
          { key: "unvested", label: "Unvested quantity", numeric: true, render: (row) => format.shares(row.unvested), compare: byDecimal((row) => row.unvested) },
          { key: "price", label: "Repurchase price", numeric: true, render: (row) => format.price(row.repurchasePrice) },
          { key: "last", label: "Last date to repurchase", render: (row) => (row.lastRepurchaseDate ? <>{formatDate(row.lastRepurchaseDate)}{relative(row.lastRepurchaseDate)}</> : row.status === "no_deadline" ? "none — the agreement sets no deadline" : "not recorded — see agreement"), compare: byText((row) => row.lastRepurchaseDate) },
          { key: "status", label: "Status", render: (row) => <Badge tone={REPURCHASE_LABELS[row.status][1]}>{REPURCHASE_LABELS[row.status][0]}</Badge> },
          {
            key: "action", label: "Action",
            render: (row) => (
              <OwnRecordScope own={workspace.isOwn(row.stakeholderId)}>
                <WriteButton label="Record repurchase" size="xs" ariaLabel={`Record a repurchase of ${displayIdOf(row.securityId)}`} onClick={() => onAction({ kind: "repurchase", securityId: row.securityId })} />
              </OwnRecordScope>
            ),
          },
        ]}
      />
      <Section
        id="term"
        title="Options from terminated holders"
        explainer="Vested options that former holders can still exercise. Each shows the contractual deadline and, for ISOs, the ISO deadline; a grant still awaiting the holder's signature can't be exercised until it is signed."
        rows={data.optionsFromTerminated}
        rowKey={(row) => row.securityId}
        empty="No open exit windows."
        columns={[
          { key: "id", label: "Security", render: (row) => security(row.securityId), compare: byDisplayId((row) => displayIdOf(row.securityId)) },
          { key: "holder", label: "Stakeholder", render: (row) => holder(row.stakeholderId), compare: byText((row) => holderName(row.stakeholderId)) },
          { key: "vested", label: "Vested and unexercised", numeric: true, render: (row) => format.shares(row.vestedUnexercised), compare: byDecimal((row) => row.vestedUnexercised) },
          { key: "deadline", label: "Contractual deadline", render: (row) => <>{formatDate(row.contractualDeadline)}{relative(row.contractualDeadline)}{awaiting(row.executionStatus)}</>, compare: byNumber((row) => row.contractualDaysLeft) },
          { key: "iso", label: "ISO deadline", render: (row) => (row.isoDeadline ? <>{formatDate(row.isoDeadline)}{relative(row.isoDeadline)}</> : <>— <span className="text-xs text-muted-foreground">(NSO)</span></>), compare: byNumber((row) => row.isoDaysLeft) },
          {
            key: "action", label: "",
            render: (row) => (
              <OwnRecordScope own={workspace.isOwn(row.stakeholderId)}>
                <WriteButton label="Cancel now" size="xs" ariaLabel={`Cancel ${displayIdOf(row.securityId)} now`} onClick={() => onAction({ kind: "cancel", securityId: row.securityId, reason: "HOLDER_WAIVER" })} />
              </OwnRecordScope>
            ),
          },
        ]}
      />
      <Section
        id="exp"
        title="Expiring within 90 days"
        explainer="Options and warrants reaching their expiration date."
        rows={data.expiringWithin90Days}
        rowKey={(row) => row.securityId}
        empty="Nothing expires in the next 90 days."
        columns={[
          { key: "id", label: "Security", render: (row) => security(row.securityId, row.displayId), compare: byDisplayId((row) => row.displayId) },
          { key: "holder", label: "Stakeholder", render: (row) => { const known = lookups.securities.get(row.securityId); return known ? holder(known.stakeholderId, known.stakeholderName) : DASH; } },
          { key: "exp", label: "Expiration", render: (row) => <>{formatDate(row.expirationDate)}{days(row.expirationDate)}</>, compare: byText((row) => row.expirationDate) },
          { key: "out", label: "Outstanding", numeric: true, render: (row) => format.shares(lookups.securities.get(row.securityId)?.numbers?.outstanding ?? null) },
        ]}
      />
    </>
  );
}

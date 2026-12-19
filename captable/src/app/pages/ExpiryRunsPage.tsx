import { useState } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { apiRequest } from "../api/request.ts";
import { Badge, EmptyState, InlineError, ResourceView } from "../components/Feedback.tsx";
import { WriteButton } from "../components/Actions.tsx";
import { ExpiryRunReview, ExpiryRunView } from "../components/flows/ExpiryRunReview.tsx";
import { ReportOnlyExpiryDialog } from "../components/flows/OrgDialogs.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead } from "../components/Page.tsx";
import { EXPIRY_RUN_STATE_LABELS } from "../lib/expiry.ts";
import { formatDate } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";

// Expiry runs. The dashboard's Needs attention
// line "Expiry run to confirm" leads here. Due items are processed when an admin opens the app or uses "Process due
// items", and every day on the platform's tick once the company turns that on. While expiry is report-only, a run that finds options or warrants past their last
// exercise day is recorded instead of expiring them. Admins and editors read the runs pending confirmation
// (`GET …/expiry-runs`) and each run's proposals (`GET …/expiry-runs/:runId`); owners and admins check and confirm a
// pending run (ExpiryRunReview), and may switch the company to automatic expiry.

export function ExpiryRunsPage() {
  return (
    <Page title="Expiry runs" crumbs={[["Expiry runs"]]}>
      <ExpiryRunsBody />
    </Page>
  );
}

function ExpiryRunsBody() {
  const { orgId, org, format, appAdmin, reloadOrg } = useWorkspace();
  const [switching, setSwitching] = useState(false);
  const runs = useResource((signal) => apiRequest(api.routes.listExpiryRuns, { params: { orgId }, signal }), [orgId]);
  // The run open below the list. A reload of the list never replaces it mid-confirmation: the panel reads it once.
  const [open, setOpen] = useState<number | null>(null);
  const automatic = org.settings.expiry.mode === "automatic";
  return (
    <>
      <Card>
        <PageHead
          title="Expiry runs"
          sub="While expiry is report-only, processing due items records what it would expire as a run for an admin to confirm, instead of expiring it."
          actions={automatic ? <WriteButton label="Switch to report-only" kind="secondary" size="sm" onClick={() => setSwitching(true)} /> : undefined}
        />
        {switching ? <ReportOnlyExpiryDialog org={org} onClose={() => setSwitching(false)} onDone={() => { setSwitching(false); reloadOrg(); }} /> : null}
        <p className="text-sm">
          Expiry mode: <b>{automatic ? "Automatic" : "Report-only"}</b>
          {automatic ? " — processing due items expires options and warrants past their last exercise day without review." : " — until an admin confirms a run and switches to automatic."}
          {appAdmin ? null : " Only an app admin confirms a run."}
        </p>
        <ResourceView resource={runs}>
          {(data) => data.items.length === 0 ? (
            <EmptyState>
              No expiry run is waiting for confirmation.{" "}
              {automatic ? "Expiry is automatic, so none is recorded." : "One is recorded when processing due items finds something past its last exercise day."}
            </EmptyState>
          ) : (
            <Table aria-label="Expiry runs pending confirmation">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Run</TableHead>
                    <TableHead scope="col">Recorded</TableHead>
                    <TableHead scope="col" className="text-right tabular-nums whitespace-nowrap">Proposed expiries</TableHead>
                    <TableHead scope="col">Status</TableHead>
                    <TableHead scope="col"><span className="sr-only">Open</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((run) => {
                    const label = `run of ${formatDate(run.localDate)}`;
                    const action = appAdmin && run.state === "pending" ? "Review" : "View";
                    return (
                      <TableRow key={run.runId}>
                        <TableCell>Run of {formatDate(run.localDate)}</TableCell>
                        <TableCell>{format.dateTime(run.startedAt)}</TableCell>
                        <TableCell className="text-right tabular-nums whitespace-nowrap">{run.proposalCount}</TableCell>
                        <TableCell><Badge tone={run.state === "pending" ? "amber" : "grey"}>{EXPIRY_RUN_STATE_LABELS[run.state]}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Button type="button" variant="outline" size="sm" disabled={open !== null} aria-label={`${action} the ${label}`} onClick={() => setOpen(run.runId)}>{action}</Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
          )}
        </ResourceView>
      </Card>
      {open !== null ? <ExpiryRunPanel key={open} runId={open} onClose={() => { setOpen(null); runs.reload(); }} onChanged={runs.reload} /> : null}
    </>
  );
}

/** One run, read once when opened: an admin's review of a pending run, or a read-only view for everyone else. */
function ExpiryRunPanel({ runId, onClose, onChanged }: { runId: number; onClose: () => void; onChanged: () => void }) {
  const { orgId, appAdmin, writeRestriction } = useWorkspace();
  const detail = useResource((signal) => apiRequest(api.routes.getExpiryRun, { params: { orgId, runId }, signal }), [orgId, runId]);
  if (detail.error !== undefined) {
    return (
      <Card>
        <InlineError what="this run" error={detail.error} onRetry={detail.reload} />
        <div className="flex"><Button type="button" variant="ghost" onClick={onClose}>Back to the runs</Button></div>
      </Card>
    );
  }
  if (!detail.data) return <Card><p className="text-sm text-muted-foreground" role="status">Loading the run…</p></Card>;
  const run = detail.data;
  if (appAdmin && run.state === "pending") return <ExpiryRunReview run={run} onClose={onClose} onChanged={onChanged} />;
  const note = writeRestriction
    ? `${writeRestriction.text} This run can't be confirmed now.`
    : !appAdmin
      ? "Only an app admin can confirm an expiry run. This is what it proposes, and what confirming would cancel today."
      : run.state === "confirming"
        ? "A confirmation of this run is under way or stopped. Only that confirmation can finish it: resending it with the same request resumes it."
        : `This run is ${EXPIRY_RUN_STATE_LABELS[run.state].toLowerCase()}: there is nothing to confirm.`;
  return <ExpiryRunView run={run} note={note} onClose={onClose} />;
}

import { useState } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { apiRequest } from "../api/request.ts";
import { DescriptionList } from "../components/DescriptionList.tsx";
import { Badge, EmptyState, ResourceView } from "../components/Feedback.tsx";
import { IncidentFreezeDialog } from "../components/flows/OrgDialogs.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead } from "../components/Page.tsx";
import { useToast } from "../components/Toast.tsx";
import { DASH, formatDate } from "../lib/format.ts";
import { describeError } from "../lib/errors.ts";
import { useResource } from "../lib/useResource.ts";

// Company › System, for an app admin: the incident freeze, the ledger checks (the last checkpoint and
// verification, and "Verify now") and the platform's scheduled jobs (`GET …/system`). It stays open while the company is
// frozen, so the freeze can be lifted here.

const JOB_LABELS: Record<api.SystemJob, string> = {
  "due-work": "Due items",
  "daily-checks": "Daily ledger checks",
  housekeeping: "Housekeeping",
  "usage-report": "Usage report",
};

const STATUS_BADGES: Record<api.JobStatus, [string, "green" | "red" | "amber"]> = {
  ok: ["Finished", "green"],
  error: ["Failed", "red"],
  cut_off: ["Out of time, resumes next tick", "amber"],
};

const CHECK_LABELS: Record<api.LedgerVerification["checks"][number]["name"], string> = {
  payload_hashes: "Transaction hashes",
  chain: "Chain",
  seals: "Seals",
  replay: "Replay",
  dependencies: "Dependencies",
  checkpoints: "Checkpoints",
  documents: "Stored documents",
};

function StatusBadge({ status }: { status: api.JobStatus | null }) {
  if (!status) return <>{DASH}</>;
  const [label, tone] = STATUS_BADGES[status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function SystemPage() {
  const { href, appAdminRole } = useWorkspace();
  return (
    <Page title="System" crumbs={[["Company", href("company")], ["System"]]}>
      <PageHead title="System" sub="The freeze, the ledger checks and the scheduled work. For app admins." />
      {appAdminRole ? <SystemBody /> : <EmptyState>Only an app admin (an owner or admin of the organization, or someone given Cap Table's Admin role) sees this page.</EmptyState>}
    </Page>
  );
}

function SystemBody() {
  const { orgId, org, format, reloadOrg } = useWorkspace();
  const toast = useToast();
  const status = useResource((signal) => apiRequest(api.routes.getSystemStatus, { params: { orgId }, signal }), [orgId]);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const verify = async () => {
    setVerifying(true);
    try {
      const report = await apiRequest(api.routes.verifyLedger, { params: { orgId }, idempotencyKey: crypto.randomUUID() });
      toast({ message: report.ok ? "The ledger checks passed" : "The ledger check found a problem" });
      status.reload();
    } catch (error) {
      toast({ message: `Couldn't verify the ledger. ${describeError(error)}` });
    } finally {
      setVerifying(false);
    }
  };
  return (
    <ResourceView resource={status}>
      {(data) => (
        <div className="flex min-w-0 flex-col gap-4">
          <Card
            id="freeze"
            title="Incident freeze"
            right={<Button type="button" size="sm" variant={data.frozen ? "default" : "outline"} onClick={() => setFreezeOpen(true)}>{data.frozen ? "Lift the freeze" : "Freeze the records"}</Button>}
          >
            <p className="text-sm">
              {data.frozen
                ? `${api.FREEZE_TEXT[data.frozen]}.`
                : "Not frozen. Freezing stops every change to the company's records, due items and mail until an app admin lifts it."}
            </p>
          </Card>
          <Card
            id="checks"
            title="Ledger checks"
            right={<Button type="button" size="sm" variant="outline" disabled={verifying} onClick={() => void verify()}>{verifying ? "Verifying…" : "Verify now"}</Button>}
          >
            <DescriptionList
              rows={[
                ["Last verification", data.lastVerification
                  ? <>{data.lastVerification.ok ? <Badge tone="green">Passed</Badge> : <Badge tone="red">Found a problem</Badge>} {format.dateTime(data.lastVerification.checkedAt)} · {data.lastVerification.kind === "daily" ? "daily" : "on demand"} · up to seq {data.lastVerification.ledgerSeq}</>
                  : "Not verified yet"],
                ["Last checkpoint", data.lastCheckpoint ? `${formatDate(data.lastCheckpoint.localDate)} · seq ${data.lastCheckpoint.ledgerSeq}` : "None yet"],
                ["Daily checks", data.dailyChecks.lastLocalDate ? `Last completed for ${formatDate(data.dailyChecks.lastLocalDate)}` : "Not run yet"],
              ]}
            />
            {data.lastVerification && !data.lastVerification.ok ? (
              <div className="mt-3 text-sm" role="status">
                <p><b>Failed:</b> {data.lastVerification.failedChecks.map((name) => CHECK_LABELS[name as keyof typeof CHECK_LABELS] ?? name).join(", ")}</p>
                <ul className="mt-1 list-disc pl-5">
                  {data.lastVerification.problems.map((problem) => <li key={problem}>{problem}</li>)}
                </ul>
              </div>
            ) : null}
          </Card>
          <Card id="jobs" title="Scheduled work">
            <DescriptionList
              rows={[
                ["Due items on schedule", data.dueWorkOnTick
                  ? `On${data.dueWork.lastLocalDate ? ` · last processed for ${formatDate(data.dueWork.lastLocalDate)}` : ""}`
                  : "Off (Profile & Settings › Due items)"],
                ...(data.dueWork.lastError ? [["Last due-items problem", data.dueWork.lastError] as const] : []),
                ...(data.dailyChecks.lastError ? [["Last daily-check problem", data.dailyChecks.lastError] as const] : []),
              ]}
            />
            <Table aria-label="Scheduled jobs" className="mt-3">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Job</TableHead>
                  <TableHead scope="col">Last run</TableHead>
                  <TableHead scope="col">Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.jobs.map((job) => (
                  <TableRow key={job.job}>
                    <TableCell>{JOB_LABELS[job.job]}</TableCell>
                    <TableCell>{job.lastStartedAt ? format.dateTime(job.lastStartedAt) : "Not run yet"}</TableCell>
                    <TableCell><StatusBadge status={job.lastStatus} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {freezeOpen ? (
            <IncidentFreezeDialog org={org} onClose={() => setFreezeOpen(false)} onDone={() => { setFreezeOpen(false); reloadOrg(); status.reload(); }} />
          ) : null}
        </div>
      )}
    </ResourceView>
  );
}

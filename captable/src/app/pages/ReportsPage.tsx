import { useState } from "react";
import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Field, FieldLabel } from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { apiRequest, saveFile } from "../api/request.ts";
import { WriteButton } from "../components/Actions.tsx";
import { fileStem } from "../components/CapTableDownload.tsx";
import { InlineError } from "../components/Feedback.tsx";
import { TakeSnapshotDialog } from "../components/flows/SnapshotDialog.tsx";
import { Icon } from "../components/Icon.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead, SectionTitle } from "../components/Page.tsx";
import { describeError } from "../lib/errors.ts";
import { useResource } from "../lib/useResource.ts";

// Company › Reports: every export the server produces, in each format it offers. Each run is the server's
// audited export (`GET …/reports/:reportKey`), redacted by its rules for whoever may not see personal data; nothing is
// assembled in the browser. Below them, the snapshots: the cap table kept as of a date, each a frozen document.

interface ReportSpec {
  key: api.ReportKey;
  title: string;
  description: string;
  /** Holdings reports are computed as of a date; the activity and exercise logs are whole. */
  asOf: boolean;
  /** The file name's middle part: "AcmeRobotics_CapTable_2026-10-21.xlsx". */
  stem: string;
}

const REPORTS: readonly ReportSpec[] = [
  { key: "cap-table", title: "Cap table", description: "Ownership by stakeholder and class, one sheet per instrument, and plan availability.", asOf: true, stem: "CapTable" },
  { key: "raw-cap-table", title: "Raw cap table", description: "Every security with its holder, class, plan and numbers, one row each.", asOf: true, stem: "RawCapTable" },
  { key: "stakeholders", title: "Stakeholders", description: "Everyone on the cap table with their details and holdings.", asOf: true, stem: "Stakeholders" },
  { key: "vesting-details", title: "Vesting details", description: "Each grant's vesting schedule, vested and unvested quantities.", asOf: true, stem: "VestingDetails" },
  { key: "exercise-history", title: "Exercise history", description: "Every recorded exercise with its payment and resulting shares.", asOf: false, stem: "ExerciseHistory" },
  { key: "audit-log", title: "Audit log", description: "The company's activity log: who did what, and when.", asOf: false, stem: "AuditLog" },
];

const FORMAT_LABELS: Record<api.ReportFormat, string> = { xlsx: "Excel", csv: "CSV", json: "JSON" };

export function ReportsPage() {
  const { orgId, today, name, canSeePii } = useWorkspace();
  const [asOf, setAsOf] = useState(today);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(asOf) && asOf <= today;
  const download = async (report: ReportSpec, format: api.ReportFormat) => {
    const id = `${report.key}.${format}`;
    setBusy(id);
    setError(null);
    try {
      await saveFile(
        api.routes.runReport,
        {
          params: { orgId, reportKey: report.key },
          query: { format, ...(report.asOf ? { asOf } : {}), ...(canSeePii ? { includePii: "true" } : {}) },
        },
        `${fileStem(name)}_${report.stem}_${report.asOf ? asOf : today}.${format}`,
      );
    } catch (cause) {
      setError(`${report.title}: ${describeError(cause, { not_found: "This export isn't available." })}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Page title="Reports" crumbs={[["Company"], ["Reports"]]}>
      <Card>
        <PageHead title="Reports" sub="Exports of the cap table and its records. Each download is written to the audit log." />
        <Field className="max-w-65" data-invalid={!validDate || undefined}>
          <FieldLabel htmlFor="reports-as-of">As of</FieldLabel>
          <Input id="reports-as-of" type="date" value={asOf} max={today} required aria-invalid={!validDate || undefined} onChange={(event) => setAsOf(event.target.value)} />
        </Field>
        {!validDate ? <p className="text-sm font-medium text-destructive" role="alert">Choose a date up to today.</p> : null}
        {error ? <p className="text-sm font-medium text-destructive" role="alert">{error}</p> : null}
        <Table aria-label="Reports">
            <TableHeader><TableRow><TableHead scope="col">Report</TableHead><TableHead scope="col">What it holds</TableHead><TableHead scope="col"><span className="sr-only">Download</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {REPORTS.map((report) => (
                <TableRow key={report.key}>
                  <TableCell><div className="font-medium">{report.title}</div>{report.asOf ? <div className="text-xs text-muted-foreground">As of the date above</div> : null}</TableCell>
                  <TableCell className="text-xs whitespace-normal">{report.description}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <span className="flex flex-wrap items-center justify-end gap-1">
                      {api.reportFormats(report.key).map((format) => (
                        <Button key={format} type="button" variant="ghost" size="sm" disabled={busy !== null || (report.asOf && !validDate)}
                          aria-label={`Download the ${report.title.toLowerCase()} as ${FORMAT_LABELS[format]}`} onClick={() => void download(report, format)}>
                          <Icon name="download" /> {busy === `${report.key}.${format}` ? "Downloading…" : FORMAT_LABELS[format]}
                        </Button>
                      ))}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        {canSeePii ? null : <p className="text-xs text-muted-foreground">Personal data (e-mails, addresses, phone numbers) is left out for your access level.</p>}
      </Card>
      <Snapshots />
    </Page>
  );
}

/** The snapshots, newest first: each one's JSON downloads as an export, and its frozen document opens under Documents. */
function Snapshots() {
  const { orgId, href, format } = useWorkspace();
  const snapshots = useResource((signal) => apiRequest(api.routes.listSnapshots, { params: { orgId }, signal }), [orgId]);
  const [taking, setTaking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const download = async (snapshot: api.Snapshot) => {
    setBusy(snapshot.id);
    setError(null);
    try {
      await saveFile(api.routes.getSnapshotFull, { params: { orgId, id: snapshot.id } }, `Snapshot_${snapshot.asOfDate}.json`);
    } catch (cause) {
      setError(`Snapshot as of ${format.date(snapshot.asOfDate)}: ${describeError(cause)}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <SectionTitle>Snapshots</SectionTitle>
        <WriteButton label="Take snapshot" icon="plus" kind="secondary" size="sm" onClick={() => setTaking(true)} />
      </div>
      <p className="text-xs text-muted-foreground">The cap table as of a date, as the ledger knew it when the snapshot was taken. Each is kept as a frozen document and never changes; downloading one counts as an export.</p>
      {error ? <p className="text-sm font-medium text-destructive" role="alert">{error}</p> : null}
      {snapshots.error !== undefined ? <InlineError what="the snapshots" error={snapshots.error} onRetry={snapshots.reload} />
        : !snapshots.data ? <p className="text-xs text-muted-foreground" role="status">Loading the snapshots…</p>
        : !snapshots.data.items.length ? <p className="text-xs text-muted-foreground">No snapshots yet.</p> : (
          <Table aria-label="Snapshots">
            <TableHeader><TableRow><TableHead scope="col">As of</TableHead><TableHead scope="col">Kind</TableHead><TableHead scope="col">Taken</TableHead><TableHead scope="col">Ledger</TableHead><TableHead scope="col">Note</TableHead><TableHead scope="col"><span className="sr-only">Download</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {snapshots.data.items.map((snapshot) => (
                <TableRow key={snapshot.id}>
                  <TableCell className="font-medium">{format.date(snapshot.asOfDate)}</TableCell>
                  <TableCell>{api.SNAPSHOT_KIND_LABELS[snapshot.kind]}</TableCell>
                  <TableCell>{format.dateTime(snapshot.createdAt)}{snapshot.createdBy ? <span className="text-xs text-muted-foreground"> · {snapshot.createdBy}</span> : null}</TableCell>
                  <TableCell>Seq {snapshot.ledgerSeq} · <Link className="underline-offset-4 hover:underline" to={href(`documents/${snapshot.documentId}`)}>document</Link></TableCell>
                  <TableCell className="text-xs whitespace-normal">{snapshot.note ?? ""}</TableCell>
                  <TableCell className="text-right">
                    <Button type="button" variant="ghost" size="sm" disabled={busy !== null} aria-label={`Download the snapshot as of ${format.date(snapshot.asOfDate)} as JSON`} onClick={() => void download(snapshot)}>
                      <Icon name="download" /> {busy === snapshot.id ? "Downloading…" : "JSON"}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      {taking ? <TakeSnapshotDialog onClose={() => setTaking(false)} onDone={() => { setTaking(false); snapshots.reload(); }} /> : null}
    </Card>
  );
}

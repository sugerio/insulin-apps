import { useState } from "react";
import { api } from "#shared";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { DateField, SelectField, TextAreaField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// "Take snapshot" (people who record changes): the cap table as of a date, as the ledger knows it now. Its JSON is kept
// as a frozen document; the snapshot never changes after, whatever the ledger records later.

export function TakeSnapshotDialog({ onClose, onDone }: { onClose: () => void; onDone: (snapshot: api.Snapshot) => void }) {
  const { orgId, today, format } = useWorkspace();
  const toast = useToast();
  const [asOfDate, setAsOfDate] = useState(today);
  const [kind, setKind] = useState<(typeof api.CREATABLE_SNAPSHOT_KINDS)[number]>("ADHOC");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ asOfDate?: string; note?: string }>({});
  const flow = useWriteFlow({
    request: (): api.CreateSnapshotRequestInput => ({ asOfDate, kind, ...(note.trim() ? { note: note.trim() } : {}) }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.createSnapshot, { params: { orgId }, body, idempotencyKey: key }),
    reconcile: async ({ request }) => ((await apiRequest(api.routes.listSnapshots, { params: { orgId } })).items
      .some((item) => item.asOfDate === request.asOfDate && item.kind === request.kind && item.note === (request.note ?? null)) ? "unknown" : "not_recorded"),
    fields: {
      issue: (path) => (path === "asOfDate" ? "asOfDate" : path === "note" ? "note" : null),
      violation: (violation) => (violation.code === "SNAPSHOT_DATE_IN_FUTURE" ? "asOfDate" : null),
    },
    onCommitted: (snapshot) => {
      toast({ message: `Snapshot as of ${format.date(snapshot.asOfDate)} taken` });
      onDone(snapshot);
    },
  });
  const review = () => {
    const next: typeof errors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) next.asOfDate = "Enter the date the snapshot is as of.";
    else if (asOfDate > today) next.asOfDate = "Choose a date up to today.";
    if (note.trim().length > 2000) next.note = "At most 2,000 characters.";
    setErrors(next);
    if (!next.asOfDate && !next.note) void flow.review();
  };
  return (
    <FlowDialog title="Take a snapshot" flow={flow as never} onClose={onClose} onReview={review} confirmLabel="Take snapshot"
      review={
        <ReviewPanel>
          <p>Keep the cap table as of <b>{format.date(asOfDate)}</b> ({api.SNAPSHOT_KIND_LABELS[kind].toLowerCase()}), as the ledger records it now.
            Its JSON is kept as a frozen document; later changes to the ledger never change it.</p>
        </ReviewPanel>
      }>
      <div className="grid gap-4 sm:grid-cols-2">
        <DateField label="As of" required max={today} value={asOfDate} onChange={(value) => { setAsOfDate(value); setErrors({ ...errors, asOfDate: undefined }); }} error={errors.asOfDate ?? fieldProblem(flow.problem, "asOfDate")} />
        <SelectField label="Kind" value={kind} onChange={(value) => setKind(value as typeof kind)} options={api.CREATABLE_SNAPSHOT_KINDS.map((item) => [item, api.SNAPSHOT_KIND_LABELS[item]] as const)} />
      </div>
      <TextAreaField label="Note" value={note} onChange={(value) => { setNote(value); setErrors({ ...errors, note: undefined }); }} placeholder="e.g. Shared with the auditors" error={errors.note ?? fieldProblem(flow.problem, "note")} />
    </FlowDialog>
  );
}

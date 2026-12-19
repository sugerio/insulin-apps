import { useState } from "react";
import { api } from "#shared";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { plural } from "../../lib/format.ts";
import { TextAreaField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// Company › System › Mail, for an app admin: the holder-mail hold, and what to do with held and failed messages. Each
// write is reviewed first and sent with its own Idempotency-Key, so a retry after a lost answer replays the recorded
// result instead of releasing, discarding or resending twice.

interface OrgDialogProps {
  org: api.Org;
  onClose: () => void;
  onDone: (org: api.Org) => void;
}

/** After a lost answer: a recorded switch moves the version on. */
async function orgUnchanged(orgId: string, version: number): Promise<"not_recorded" | "unknown"> {
  return (await apiRequest(api.routes.getOrg, { params: { orgId } })).version === version ? "not_recorded" : "unknown";
}

/** Turns the holder-mail hold on or off (`POST …/kill-switches`). */
export function HolderMailHoldDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const holding = !org.settings.notifications.hold;
  const flow = useWriteFlow({
    request: () => ({ version: base.version, holderMailHold: holding }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.setKillSwitches, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: holding ? "Holder mail held" : "Holder-mail hold turned off" });
      onDone(updated);
    },
  });
  const already = base.settings.notifications.hold === holding;
  return (
    <FlowDialog
      title={holding ? "Hold holder mail" : "Turn off the holder-mail hold"}
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel={holding ? "Hold holder mail" : "Turn off the hold"}
      confirmReady={!already}
      review={
        <ReviewPanel>
          {already ? <p>Nothing to change: {holding ? "holder mail is already held" : "the hold is already off"}.</p> : holding ? (
            <p>Exit summaries, exercise notices and correction notices to holders wait here until you release or discard them, including any waiting to be sent now. Admin notices and sign-in e-mail changes still go out.</p>
          ) : (
            <p>New mail to holders goes out as it is written. Mail held so far stays held until you release or discard it.</p>
          )}
        </ReviewPanel>
      }
    >
      <p className="text-sm">
        {holding
          ? "Hold mail to holders while the records are being checked, for example after a move or an import."
          : "Holder mail is held. Turn the hold off once the records are right, then release or discard what is held."}
      </p>
    </FlowDialog>
  );
}

interface MailDialogProps {
  items: readonly api.NotificationView[];
  onClose: () => void;
  onDone: () => void;
}

function Recipients({ items }: { items: readonly api.NotificationView[] }) {
  return (
    <ul className="mt-1 list-disc pl-5 text-sm">
      {items.slice(0, 10).map((item) => <li key={item.id}>{item.label} to {item.toName ? `${item.toName} <${item.toEmail}>` : item.toEmail}</li>)}
      {items.length > 10 ? <li>and {plural(items.length - 10, "more message")}</li> : null}
    </ul>
  );
}

/** Sends held messages (`POST …/notifications/release`); refused while the hold is on. */
export function ReleaseMailDialog({ items, onClose, onDone }: MailDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const flow = useWriteFlow({
    request: () => ({ ids: items.map((item) => item.id) }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.releaseNotifications, { params: { orgId }, body, idempotencyKey: key }),
    onCommitted: (result) => {
      toast({ message: `${plural(result.items.length, "message")} released` });
      onDone();
    },
  });
  return (
    <FlowDialog
      title="Release held mail"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Release"
      review={<ReviewPanel><p>Send {plural(items.length, "held message")} now, as written when the change was recorded:</p><Recipients items={items} /></ReviewPanel>}
    >
      <p className="text-sm">Each message goes out once, through the platform's mail relay. Discard instead any that the records no longer support.</p>
    </FlowDialog>
  );
}

/** Drops held messages for good, with a reason (`POST …/notifications/discard`). */
export function DiscardMailDialog({ items, onClose, onDone }: MailDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const flow = useWriteFlow({
    request: () => ({ ids: items.map((item) => item.id), reason: reason.trim() }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.discardNotifications, { params: { orgId }, body, idempotencyKey: key }),
    fields: { issue: (path) => (path === "reason" ? "reason" : null) },
    onCommitted: (result) => {
      toast({ message: `${plural(result.items.length, "message")} discarded` });
      onDone();
    },
  });
  const review = () => {
    if (!reason.trim()) {
      setReasonError("Say why these messages shouldn't go out.");
      return;
    }
    void flow.review();
  };
  return (
    <FlowDialog
      title="Discard held mail"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Discard"
      danger
      review={<ReviewPanel><p>Never send {plural(items.length, "held message")}. The audit log keeps your reason.</p><Recipients items={items} /></ReviewPanel>}
    >
      <TextAreaField
        label="Reason"
        required
        value={reason}
        onChange={(value) => { setReason(value); setReasonError(undefined); flow.clearProblem(); }}
        placeholder="e.g. Sent before the corrected exercise was recorded"
        error={reasonError ?? fieldProblem(flow.problem, "reason")}
        disabled={flow.locked}
      />
    </FlowDialog>
  );
}

/** Sends a failed message again, as a new message (`POST …/notifications/:id/resend`). */
export function ResendMailDialog({ item, onClose, onDone }: { item: api.NotificationView; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const flow = useWriteFlow({
    request: () => ({ id: item.id }),
    preview: null,
    // The route takes no body: the frozen request only names the message, and binds the key to it.
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.resendNotification, { params: { orgId, id: body.id }, idempotencyKey: key }),
    onCommitted: (result) => {
      toast({ message: result.status === "held" ? "Resent: the new message waits for the holder-mail hold" : "Message queued to send again" });
      onDone();
    },
  });
  return (
    <FlowDialog
      title="Send again"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Send again"
      review={<ReviewPanel><p>Queue a new copy of this message. The failed one stays in the history.</p><Recipients items={[item]} /></ReviewPanel>}
    >
      <p className="text-sm">{item.label} to {item.toEmail} failed{item.lastError ? ` (${item.lastError})` : ""}. Check the address first: a refused address fails again.</p>
    </FlowDialog>
  );
}

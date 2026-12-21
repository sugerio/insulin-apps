import { useState } from "react";
import { api } from "#shared";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { DescriptionList } from "../DescriptionList.tsx";
import { confirmationMatches, TypedConfirmation } from "../FlowParts.tsx";
import { TextAreaField, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// The payment instructions holders see on How to exercise change in two steps. An app admin proposes new details (one
// change pending at a time); then an app admin, the same one or another, checks them against the bank's own letter and
// confirms by typing CONFIRM, and every app admin is told. Another app admin may reject a proposal, with a reason; its
// proposer may withdraw it. A decision carries the version it reviewed: if the proposal was decided meanwhile, the
// server answers 409 and the dialog says so instead of deciding again.

export interface PaymentValues {
  bankName: string;
  beneficiaryName: string;
  beneficiaryAddress: string;
  accountNumber: string;
  routingNumber: string;
  swift: string;
  iban: string;
  intermediaryBank: string;
  checkPayee: string;
  checkMailingAddress: string;
  referenceFormat: string;
}

type PaymentErrors = Partial<Record<keyof PaymentValues, string>>;

const OPTIONAL = ["routingNumber", "swift", "iban", "intermediaryBank", "checkPayee", "checkMailingAddress"] as const;

const LIMITS: Record<keyof PaymentValues, number> = {
  bankName: 200, beneficiaryName: 200, beneficiaryAddress: 500, accountNumber: 34, routingNumber: 9, swift: 11, iban: 34,
  intermediaryBank: 500, checkPayee: 200, checkMailingAddress: 500, referenceFormat: 100,
};

export const PAYMENT_LABELS: Record<keyof PaymentValues, string> = {
  bankName: "Bank", beneficiaryName: "Beneficiary", beneficiaryAddress: "Beneficiary address", accountNumber: "Account number",
  routingNumber: "Routing number", swift: "SWIFT", iban: "IBAN", intermediaryBank: "Intermediary bank (international wires)",
  checkPayee: "Checks payable to", checkMailingAddress: "Check mailing address", referenceFormat: "Reference format",
};

export function paymentValues(details: api.PaymentInstructionDetails | null | undefined): PaymentValues {
  return {
    bankName: details?.bankName ?? "",
    beneficiaryName: details?.beneficiaryName ?? "",
    beneficiaryAddress: details?.beneficiaryAddress ?? "",
    accountNumber: details?.accountNumber ?? "",
    routingNumber: details?.routingNumber ?? "",
    swift: details?.swift ?? "",
    iban: details?.iban ?? "",
    intermediaryBank: details?.intermediaryBank ?? "",
    checkPayee: details?.checkPayee ?? "",
    checkMailingAddress: details?.checkMailingAddress ?? "",
    referenceFormat: details?.referenceFormat ?? "",
  };
}

/** The checks the contract makes, in words; the server still has the last word. */
export function validatePayment(values: PaymentValues): PaymentErrors {
  const errors: PaymentErrors = {};
  for (const key of ["bankName", "beneficiaryName", "beneficiaryAddress", "accountNumber", "referenceFormat"] as const) {
    if (!values[key].trim()) errors[key] = `Enter the ${PAYMENT_LABELS[key].toLowerCase()}.`;
  }
  for (const key of Object.keys(LIMITS) as (keyof PaymentValues)[]) {
    if (!errors[key] && values[key].trim().length > LIMITS[key]) errors[key] = `At most ${LIMITS[key]} characters.`;
  }
  if (values.routingNumber.trim() && !/^\d{9}$/.test(values.routingNumber.trim())) errors.routingNumber = "A routing number has 9 digits.";
  if (values.swift.trim() && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(values.swift.trim().toUpperCase())) errors.swift = "A SWIFT code has 8 or 11 letters and digits.";
  if (values.accountNumber.includes("•")) errors.accountNumber = "Enter the whole account number: the shown one is masked.";
  if (values.iban.includes("•")) errors.iban = "Enter the whole IBAN: the shown one is masked.";
  return errors;
}

/** The details as sent: trimmed, the optional ones left out when empty. */
export function paymentDetails(values: PaymentValues): api.PaymentInstructionDetails {
  const optional = Object.fromEntries(
    OPTIONAL.flatMap((key) => {
      const value = key === "swift" ? values[key].trim().toUpperCase() : values[key].trim();
      return value ? [[key, value]] : [];
    }),
  );
  return {
    bankName: values.bankName.trim(),
    beneficiaryName: values.beneficiaryName.trim(),
    beneficiaryAddress: values.beneficiaryAddress.trim(),
    accountNumber: values.accountNumber.trim(),
    referenceFormat: values.referenceFormat.trim(),
    ...optional,
  };
}

function sameDetails(left: api.PaymentInstructionDetails, right: api.PaymentInstructionDetails): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]) as Set<keyof api.PaymentInstructionDetails>;
  return [...keys].every((key) => (left[key] ?? "") === (right[key] ?? ""));
}

/** The details, each changed field marked against the active version. */
function DetailsReview({ details, compare }: { details: api.PaymentInstructionDetails; compare: api.PaymentInstructionDetails | null }) {
  const keys = (Object.keys(PAYMENT_LABELS) as (keyof PaymentValues)[]).filter((key) => details[key] || compare?.[key]);
  return (
    <DescriptionList
      rows={keys.map((key) => {
        const changed = compare !== null && (details[key] ?? "") !== (compare[key] ?? "");
        return [PAYMENT_LABELS[key], <span key={key}>{details[key] || "—"}{changed ? <b className="ml-2 text-xs">(changed)</b> : null}</span>];
      })}
    />
  );
}

/** "Propose a change": new details, prefilled from the active version (app admins see it unmasked). */
export function ProposePaymentDialog({ active, onClose, onDone }: { active: api.PaymentInstruction | null; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [values, setValues] = useState<PaymentValues>(() => paymentValues(active?.details));
  const [errors, setErrors] = useState<PaymentErrors>({});
  // Another app admin's change that became pending meanwhile (409): only one can be pending.
  const [pendingNow, setPendingNow] = useState<api.PaymentInstruction | null>(null);
  const set = (key: keyof PaymentValues, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
  };
  const flow = useWriteFlow({
    request: () => ({ details: paymentDetails(values) }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.proposePaymentInstructions, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setPendingNow((await apiRequest(api.routes.getPaymentInstructions, { params: { orgId } })).proposed),
    // A lost answer: a pending change with these details is this proposal; none pending means nothing was proposed.
    reconcile: async ({ request }) => {
      const { proposed } = await apiRequest(api.routes.getPaymentInstructions, { params: { orgId } });
      if (proposed === null) return "not_recorded";
      return sameDetails(proposed.details, request.details) ? { result: proposed } : "unknown";
    },
    fields: { issue: (path) => (path.startsWith("details.") ? path.slice("details.".length) : null) },
    onCommitted: () => {
      toast({ message: "Change proposed — it waits for an app admin to confirm it" });
      onDone();
    },
  });
  const review = () => {
    const found = validatePayment(values);
    if (!Object.keys(found).length && active && sameDetails(active.details, paymentDetails(values))) found.bankName = "Nothing has changed: a proposal must change something.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const errorOf = (key: keyof PaymentValues) => errors[key] ?? fieldProblem(flow.problem, key);
  const field = (key: keyof PaymentValues, options: { required?: boolean; hint?: string; placeholder?: string } = {}) => (
    <TextField label={PAYMENT_LABELS[key]} required={options.required} value={values[key]} onChange={(value) => set(key, value)} hint={options.hint} placeholder={options.placeholder} error={errorOf(key)} />
  );
  return (
    <FlowDialog
      title={active ? "Propose a change to the payment instructions" : "Propose payment instructions"}
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Propose change"
      confirmReady={pendingNow === null}
      review={flow.request ? (
        <ReviewPanel>
          {pendingNow ? <p role="alert"><b>Another change is pending now</b>, proposed by {pendingNow.proposedBy ?? "another app admin"}: it must be confirmed, rejected or withdrawn before a new proposal. Close this and reload the page.</p> : null}
          <DetailsReview details={flow.request.details} compare={active?.details ?? null} />
          <p className="text-xs text-muted-foreground">Holders see the change once an app admin — you or another — confirms it by typing CONFIRM. Then every app admin is told, without the bank details.</p>
        </ReviewPanel>
      ) : null}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {field("bankName", { required: true })}
        {field("beneficiaryName", { required: true })}
      </div>
      <TextAreaField label={PAYMENT_LABELS.beneficiaryAddress} required value={values.beneficiaryAddress} onChange={(value) => set("beneficiaryAddress", value)} error={errorOf("beneficiaryAddress")} />
      <div className="grid gap-4 sm:grid-cols-2">
        {field("accountNumber", { required: true })}
        {field("routingNumber", { hint: "9 digits, for US transfers." })}
        {field("swift", { hint: "8 or 11 characters, for international wires." })}
        {field("iban")}
      </div>
      {field("intermediaryBank")}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("checkPayee")}
        {field("checkMailingAddress")}
      </div>
      {field("referenceFormat", { required: true, placeholder: "EX-<grant>-<initials>", hint: "What holders quote with a payment, so it can be matched to their exercise." })}
    </FlowDialog>
  );
}

interface DecisionProps {
  proposed: api.PaymentInstruction;
  active: api.PaymentInstruction | null;
  onClose: () => void;
  onDone: () => void;
}

/**
 * Whether the pending change is still the one reviewed (same id and version). After a 409 the dialog reads it again:
 * one decided meanwhile can't be decided twice, so the dialog says so and offers nothing.
 */
function useStillPending(proposal: api.PaymentInstruction) {
  const { orgId } = useWorkspace();
  const [gone, setGone] = useState(false);
  const check = async (): Promise<"not_recorded" | "unknown"> => {
    const { proposed } = await apiRequest(api.routes.getPaymentInstructions, { params: { orgId } });
    return proposed?.id === proposal.id && proposed.version === proposal.version ? "not_recorded" : "unknown";
  };
  return { gone, check, refresh: async () => setGone((await check()) === "unknown") };
}

const GONE = <p role="alert"><b>This change is no longer pending</b>: another app admin confirmed, rejected or withdrew it meanwhile. Close this and reload the page.</p>;

/** "Review and confirm" (any app admin, the proposer included): typing CONFIRM makes the change active. */
export function ConfirmPaymentDialog({ proposed, active, onClose, onDone }: DecisionProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const pending = useStillPending(proposed);
  const flow = useWriteFlow({
    request: () => ({ version: proposed.version, confirmation: "CONFIRM" as const }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.confirmPaymentInstructions, { params: { orgId, id: proposed.id }, body, idempotencyKey: key }),
    refresh: pending.refresh,
    reconcile: pending.check,
    onCommitted: () => {
      toast({ message: "Payment instructions changed — every app admin is told" });
      onDone();
    },
  });
  return (
    <FlowDialog
      title="Confirm the change to the payment instructions"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Confirm change"
      confirmReady={!pending.gone && confirmationMatches(typed, "CONFIRM")}
      review={flow.request ? (
        <>
          <ReviewPanel>
            {pending.gone ? GONE : <p>Proposed by <b>{proposed.proposedBy ?? "an app admin"}</b>. Holders see these instructions on How to exercise from now on, and every app admin is told.</p>}
          </ReviewPanel>
          <TypedConfirmation expected="CONFIRM" value={typed} onChange={setTyped} disabled={flow.busy || flow.locked} />
        </>
      ) : null}
    >
      <p className="text-sm">Check each changed field against the bank's own letter before you confirm.</p>
      <DetailsReview details={proposed.details} compare={active?.details ?? null} />
    </FlowDialog>
  );
}

/** "Reject" (an app admin other than the proposer, who withdraws instead), with a reason. */
export function RejectPaymentDialog({ proposed, onClose, onDone }: Omit<DecisionProps, "active">) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>();
  const pending = useStillPending(proposed);
  const flow = useWriteFlow({
    request: () => ({ version: proposed.version, note: note.trim() }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.rejectPaymentInstructions, { params: { orgId, id: proposed.id }, body, idempotencyKey: key }),
    refresh: pending.refresh,
    reconcile: pending.check,
    fields: { issue: (path) => (path === "note" ? "note" : null) },
    onCommitted: () => {
      toast({ message: "Change rejected — the active instructions stay" });
      onDone();
    },
  });
  const review = () => {
    if (!note.trim()) setNoteError("Say why the change is rejected.");
    else if (note.trim().length > 1000) setNoteError("At most 1,000 characters.");
    else void flow.review();
  };
  return (
    <FlowDialog
      title="Reject the proposed change"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Reject change"
      danger
      confirmReady={!pending.gone}
      review={flow.request ? <ReviewPanel>{pending.gone ? GONE : <p>Reject the change {proposed.proposedBy ?? "an app admin"} proposed: “{flow.request.note}”. The active instructions stay.</p>}</ReviewPanel> : null}
    >
      <TextAreaField label="Reason" required value={note} onChange={(value) => { setNote(value); setNoteError(undefined); }} placeholder="The account number doesn't match the bank's letter" error={noteError ?? fieldProblem(flow.problem, "note")} />
    </FlowDialog>
  );
}

/** "Withdraw" (the proposer only). */
export function WithdrawPaymentDialog({ proposed, onClose, onDone }: Omit<DecisionProps, "active">) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const pending = useStillPending(proposed);
  const flow = useWriteFlow({
    request: () => ({ version: proposed.version }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.withdrawPaymentInstructions, { params: { orgId, id: proposed.id }, body, idempotencyKey: key }),
    refresh: pending.refresh,
    reconcile: pending.check,
    onCommitted: () => {
      toast({ message: "Your proposed change was withdrawn" });
      onDone();
    },
  });
  return (
    <FlowDialog
      title="Withdraw your proposed change"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Withdraw change"
      confirmReady={!pending.gone}
      review={flow.request ? <ReviewPanel>{pending.gone ? GONE : <p>Withdraw your proposal. The active instructions stay, and a new proposal can follow.</p>}</ReviewPanel> : null}
    >
      <p className="text-sm">You proposed this change, and no one has confirmed it yet.</p>
    </FlowDialog>
  );
}

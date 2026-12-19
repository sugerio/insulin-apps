import { useState } from "react";
import { api } from "#shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow, type FieldMap } from "../../lib/flow.ts";
import { EMAIL_PURPOSE_LABELS, emailKindLabel } from "../../lib/stakeholders.ts";
import { DocumentUpload, type UploadedDocument } from "../DocumentUpload.tsx";
import { Banner } from "../Feedback.tsx";
import { CheckLine, SelectField, TextAreaField, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { usePii } from "../Pii.tsx";
import { useToast } from "../Toast.tsx";
import { CommandPreview, confirmationMatches, TypedConfirmation } from "../FlowParts.tsx";
import { useResource } from "../../lib/useResource.ts";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// A stakeholder's e-mail addresses and the merge of two stakeholder records. An address is added, changed (an
// individual's own, replaced in one step) or removed, never edited. No admin changes these on their own record (403
// self_dealing). A recovery address, added for a holder who lost their mailbox, signs in 24 hours later unless an app
// admin waives the wait.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A name that ends a sentence: "Fund II, L.P." takes no second period. */
const endSentence = (name: string) => (name.endsWith(".") ? name : `${name}.`);

const EMAIL_FIELDS: FieldMap = {
  issue: (path) => ({
    email: "email", purpose: "purpose", contactName: "contactName", contactRole: "contactRole", authorizingDocumentId: "document",
    reason: "reason", "recovery.evidenceNote": "evidence", note: "note",
  } as Record<string, string>)[path] ?? null,
};

const PURPOSE_OPTIONS = (["both", "sign_in", "notices"] as const).map((value) => [value, EMAIL_PURPOSE_LABELS[value]] as const);

/** "This replaces a mailbox the holder lost": how the admin checked it's them, and the 24-hour wait it starts. */
function RecoveryFields({ recovery, setRecovery, evidence, setEvidence, error }: {
  recovery: boolean; setRecovery: (value: boolean) => void; evidence: string; setEvidence: (value: string) => void; error: string | undefined;
}) {
  return (
    <>
      <CheckLine checked={recovery} onChange={setRecovery}>
        The holder lost access to their mailbox, and this address replaces it. It signs in 24 hours after it's added, unless an app admin waives the wait.
      </CheckLine>
      {recovery ? (
        <TextAreaField label="How you confirmed it's them" required value={evidence} onChange={setEvidence}
          placeholder="e.g. Video call with the holder; checked their ID" error={error} />
      ) : null}
    </>
  );
}

/** Whether the stakeholder has this address now, not removed: after a lost answer, an add may be recorded. */
async function addressOnRecord(orgId: string, stakeholderId: string, address: string): Promise<boolean> {
  const fresh = await apiRequest(api.routes.getStakeholder, { params: { orgId, id: stakeholderId } });
  return fresh.emails.some((email) => email.removedAt === null && email.email.toLowerCase() === address.toLowerCase());
}

const KIND_OPTIONS = [["self", "Their own address"], ["contact", "An authorized contact"], ["representative", "A representative (executor, guardian)"]] as const;

/** "Add e-mail": an address of the stakeholder's own, an institution's authorized contact, or a representative's. */
export function AddEmailDialog({ stakeholder, onClose, onDone }: { stakeholder: api.Stakeholder; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [kind, setKind] = useState<api.StakeholderEmail["kind"]>(stakeholder.kind === "institution" ? "contact" : "self");
  // A contact or representative signs in only when the admin says so: their address gets notices until one is chosen.
  const [chosenPurpose, setPurpose] = useState<api.StakeholderEmailPurpose | null>(null);
  const purpose = chosenPurpose ?? (kind === "self" ? "both" : "notices");
  const [recovery, setRecovery] = useState(false);
  const [evidence, setEvidence] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactRole, setContactRole] = useState("");
  const [document, setDocument] = useState<UploadedDocument | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const clear = (key: string) => setErrors((current) => ({ ...current, [key]: undefined }));
  const flow = useWriteFlow({
    request: (): Omit<api.AddStakeholderEmailRequestInput, "acknowledge"> => ({
      email: email.trim(),
      kind,
      purpose,
      ...(recovery && purpose !== "notices" ? { recovery: { evidenceNote: evidence.trim() } } : {}),
      ...(kind !== "self" && contactName.trim() ? { contactName: contactName.trim() } : {}),
      ...(kind !== "self" && contactRole.trim() ? { contactRole: contactRole.trim() } : {}),
      ...(kind === "representative" && document ? { authorizingDocumentId: document.id } : {}),
    }),
    preview: null,
    // An address another stakeholder already uses needs DUPLICATE_EMAIL acknowledged.
    body: ({ request, acknowledge }) => ({ ...request, acknowledge: [...acknowledge] }),
    send: (body, key) => apiRequest(api.routes.addStakeholderEmail, { params: { orgId, id: stakeholder.id }, body, idempotencyKey: key }),
    reconcile: async ({ request }) => ((await addressOnRecord(orgId, stakeholder.id, request.email)) ? "unknown" : "not_recorded"),
    fields: EMAIL_FIELDS,
    onCommitted: (added) => {
      toast({ message: `${added.email} added to ${stakeholder.displayName}` });
      onDone();
    },
  });
  const review = () => {
    const found: Record<string, string> = {};
    if (!EMAIL.test(email.trim())) found.email = "Enter a valid e-mail address.";
    else if (stakeholder.emails.some((item) => item.removedAt === null && item.email.toLowerCase() === email.trim().toLowerCase())) found.email = "This stakeholder already has this address.";
    if (kind !== "self" && !contactName.trim()) found.contactName = kind === "representative" ? "Enter the representative's name." : "Enter the contact's name.";
    if (kind === "representative" && !document) found.document = "A representative needs the authorizing document.";
    if (recovery && purpose !== "notices" && !evidence.trim()) found.evidence = "Say how you confirmed it's the holder.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const errorOf = (key: string) => errors[key] ?? fieldProblem(flow.problem, key);
  const signsIn = purpose !== "notices";
  return (
    <FlowDialog
      title={`Add an e-mail — ${stakeholder.displayName}`}
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Add e-mail"
      review={
        <ReviewPanel>
          <p>Add <b>{email.trim().toLowerCase()}</b> ({emailKindLabel({ kind }).toLowerCase()}{kind !== "self" && contactName.trim() ? `: ${contactName.trim()}` : ""}) to {endSentence(stakeholder.displayName)}</p>
          <p className="text-xs">
            {signsIn ? `A console user with this e-mail sees ${stakeholder.displayName}'s holdings${recovery ? " from 24 hours after it's added" : ""}.` : "It signs no one in."}
            {purpose === "sign_in" ? " Mail about their equity doesn't go to it." : " Mail about their equity goes to it."}
          </p>
        </ReviewPanel>
      }
    >
      <TextField label="E-mail" type="email" required value={email} onChange={(value) => { setEmail(value); clear("email"); }} placeholder="name@mailbox.example" error={errorOf("email")} />
      <SelectField label="Whose address" value={kind} onChange={(value) => setKind(value as api.StakeholderEmail["kind"])} options={KIND_OPTIONS} />
      <SelectField label="Use" value={purpose} onChange={(value) => setPurpose(value as api.StakeholderEmailPurpose)} options={PURPOSE_OPTIONS}
        hint="Signing in lets a console account with this address see the holdings. Notices are mail about their equity." error={errorOf("purpose")} />
      {kind !== "self" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label={kind === "representative" ? "Representative's name" : "Contact name"} required value={contactName} onChange={(value) => { setContactName(value); clear("contactName"); }} error={errorOf("contactName")} />
          <TextField label="Role" value={contactRole} onChange={setContactRole} error={errorOf("contactRole")} />
        </div>
      ) : null}
      {kind === "representative" ? (
        <DocumentUpload label="Authorizing document" kind="OTHER" required value={document} onChange={(next) => { setDocument(next); clear("document"); }} error={errorOf("document")} disabled={flow.phase !== "edit"} />
      ) : null}
      {signsIn ? <RecoveryFields recovery={recovery} setRecovery={setRecovery} evidence={evidence} setEvidence={(value) => { setEvidence(value); clear("evidence"); }} error={errorOf("evidence")} /> : null}
    </FlowDialog>
  );
}

/**
 * "Change": an individual's own address replaced by a new one in one step, keeping what it is for. The holder hears of
 * it at both addresses.
 */
export function ChangeEmailDialog({ stakeholder, email, onClose, onDone }: { stakeholder: api.Stakeholder; email: api.StakeholderEmail; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const pii = usePii();
  const [address, setAddress] = useState("");
  const [reason, setReason] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [evidence, setEvidence] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const clear = (key: string) => setErrors((current) => ({ ...current, [key]: undefined }));
  const flow = useWriteFlow({
    request: (): Omit<api.ChangeStakeholderEmailRequestInput, "acknowledge"> => ({
      email: address.trim(),
      reason: reason.trim(),
      ...(recovery ? { recovery: { evidenceNote: evidence.trim() } } : {}),
    }),
    preview: null,
    body: ({ request, acknowledge }) => ({ ...request, acknowledge: [...acknowledge] }),
    send: (body, key) => apiRequest(api.routes.changeStakeholderEmail, { params: { orgId, id: stakeholder.id, emailId: email.id }, body, idempotencyKey: key }),
    reconcile: async ({ request }) => ((await addressOnRecord(orgId, stakeholder.id, request.email)) ? "unknown" : "not_recorded"),
    fields: EMAIL_FIELDS,
    onCommitted: (changed) => {
      toast({ message: `${stakeholder.displayName}'s address changed to ${changed.email}` });
      onDone();
    },
  });
  const review = () => {
    const found: Record<string, string> = {};
    if (!EMAIL.test(address.trim())) found.email = "Enter a valid e-mail address.";
    else if (address.trim().toLowerCase() === email.email.toLowerCase()) found.email = "Enter a different address.";
    if (!reason.trim()) found.reason = "Say why the address changes.";
    if (recovery && !evidence.trim()) found.evidence = "Say how you confirmed it's the holder.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const errorOf = (key: string) => errors[key] ?? fieldProblem(flow.problem, key);
  return (
    <FlowDialog
      title={`Change an e-mail — ${stakeholder.displayName}`}
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Change e-mail"
      review={
        <ReviewPanel>
          <p>Replace <b>{pii.email(email.email)}</b> with <b>{address.trim().toLowerCase()}</b> on {endSentence(stakeholder.displayName)}</p>
          <p className="text-xs">
            The old address stops working at once{email.purpose === "notices" ? "." : `, and the new one signs in ${recovery ? "24 hours after the change, unless an app admin waives the wait" : "at once"}.`} Both addresses are told of the change.
          </p>
        </ReviewPanel>
      }
    >
      <TextField label="New e-mail" type="email" required value={address} onChange={(value) => { setAddress(value); clear("email"); }} placeholder="name@mailbox.example" error={errorOf("email")} />
      <TextAreaField label="Reason" required value={reason} onChange={(value) => { setReason(value); clear("reason"); }} placeholder="e.g. The holder changed mailbox" error={errorOf("reason")} />
      {email.purpose !== "notices"
        ? <RecoveryFields recovery={recovery} setRecovery={setRecovery} evidence={evidence} setEvidence={(value) => { setEvidence(value); clear("evidence"); }} error={errorOf("evidence")} />
        : null}
    </FlowDialog>
  );
}

/** "Waive wait" (app admin): a recovery address signs in now, with a note of why. */
export function WaiveDelayDialog({ stakeholder, email, onClose, onDone }: { stakeholder: api.Stakeholder; email: api.StakeholderEmail; onClose: () => void; onDone: () => void }) {
  const { orgId, format } = useWorkspace();
  const toast = useToast();
  const pii = usePii();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const flow = useWriteFlow({
    request: () => ({ note: note.trim() }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.waiveStakeholderEmailDelay, { params: { orgId, id: stakeholder.id, emailId: email.id }, body, idempotencyKey: key }),
    reconcile: async () => {
      const fresh = await apiRequest(api.routes.getStakeholder, { params: { orgId, id: stakeholder.id } });
      const row = fresh.emails.find((item) => item.id === email.id);
      return row && row.usableFrom !== email.usableFrom ? "unknown" : "not_recorded";
    },
    fields: EMAIL_FIELDS,
    onCommitted: () => {
      toast({ message: `${pii.email(email.email)} can sign in now` });
      onDone();
    },
  });
  const review = () => {
    if (!note.trim()) { setError("Say why the wait is waived."); return; }
    void flow.review();
  };
  return (
    <FlowDialog
      title="Waive the recovery wait"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Waive the wait"
      review={
        <ReviewPanel>
          <p><b>{pii.email(email.email)}</b> signs in as {stakeholder.displayName} from now, instead of {email.usableFrom === null ? "later" : format.dateTime(email.usableFrom)}.</p>
        </ReviewPanel>
      }
    >
      <p className="text-sm text-muted-foreground">The wait gives the holder a day to notice a change they didn't ask for. Waive it only when you're sure the request came from them.</p>
      <TextAreaField label="Why" required value={note} onChange={(value) => { setNote(value); setError(undefined); }} placeholder="e.g. Confirmed on a call with the holder" error={error ?? fieldProblem(flow.problem, "note")} />
    </FlowDialog>
  );
}

/** "Remove": the address stops matching a console account at once; the record keeps it in its history. */
export function RemoveEmailDialog({ stakeholder, email, onClose, onDone }: { stakeholder: api.Stakeholder; email: api.StakeholderEmail; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const pii = usePii();
  const [reason, setReason] = useState("");
  const flow = useWriteFlow({
    request: () => (reason.trim() ? { reason: reason.trim() } : {}),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.removeStakeholderEmail, { params: { orgId, id: stakeholder.id, emailId: email.id }, body, idempotencyKey: key }),
    reconcile: async () => ((await addressOnRecord(orgId, stakeholder.id, email.email)) ? "not_recorded" : "unknown"),
    fields: EMAIL_FIELDS,
    onCommitted: () => {
      toast({ message: `${pii.email(email.email)} removed from ${stakeholder.displayName}` });
      onDone();
    },
  });
  return (
    <FlowDialog
      title="Remove the e-mail"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Remove e-mail"
      danger
      review={
        <ReviewPanel>
          <p>Remove <b>{pii.email(email.email)}</b> from {endSentence(stakeholder.displayName)}{email.kind === "self" ? " A console user with this e-mail no longer sees these holdings." : ""}</p>
        </ReviewPanel>
      }
    >
      <TextAreaField label="Reason (optional)" value={reason} onChange={setReason} placeholder="e.g. The holder changed address" error={fieldProblem(flow.problem, "reason")} />
    </FlowDialog>
  );
}

const previewValue = (value: unknown) => value === null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);

interface MergeProps {
  stakeholder: api.StakeholderDetail;
  onClose: () => void;
  onDone: (survivingStakeholderId: string) => void;
}

/** Identity merge: the server owns every guard and computes the before/after preview. */
export function MergeStakeholderDialog({ stakeholder, onClose, onDone }: MergeProps) {
  const { orgId, format } = useWorkspace();
  const toast = useToast();
  const candidates = useResource(
    (signal) => apiRequest(api.routes.listStakeholders, { params: { orgId }, signal }),
    [orgId],
  );
  const [survivorId, setSurvivorId] = useState("");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const request = () => ({ mergedStakeholderId: stakeholder.id, survivingStakeholderId: survivorId, reason: reason.trim() });
  const dryRun = (frozen: ReturnType<typeof request>, signal?: AbortSignal) => apiRequest(api.routes.mergeStakeholders, {
    params: { orgId }, dryRun: true, body: frozen, signal,
  });
  const flow = useWriteFlow({
    request,
    preview: dryRun,
    body: ({ request: frozen, preview, acknowledge }) => ({
      ...frozen,
      confirmation: typed.trim(),
      expectedLedgerSeq: preview!.ledgerSeq,
      expectedDiffSha256: preview!.diffSha256,
      acknowledge: [...acknowledge],
    }),
    send: (body, key) => apiRequest(api.routes.mergeStakeholders, { params: { orgId }, body, idempotencyKey: key }),
    reconcile: async ({ request: frozen, preview }) => {
      const next = await dryRun(frozen);
      return next.ledgerSeq === preview!.ledgerSeq ? "not_recorded" : "unknown";
    },
    onCommitted: (result) => {
      toast({ message: `${stakeholder.displayName} merged into ${result.stakeholderMerge!.survivor.displayName}` });
      onDone(result.stakeholderMerge!.survivor.id);
    },
  });
  const available = (candidates.data?.items ?? []).filter((item) => item.id !== stakeholder.id && item.kind === stakeholder.kind && item.mergedInto === null);
  const review = () => {
    const found: Record<string, string> = {};
    if (!survivorId) found.survivor = "Choose the record that will survive.";
    if (!reason.trim()) found.reason = "A reason is required.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const preview = flow.preview?.stakeholderMerge;
  const blocked = (preview?.blockingItems.length ?? 0) > 0;
  const economicChanges = flow.preview?.changes.filter((change) => !(change.entity === "stakeholder" && change.id === preview?.merged.id)) ?? [];
  return (
    <FlowDialog
      title="Merge into another stakeholder"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Merge stakeholder"
      confirmReady={!!preview && !blocked && confirmationMatches(typed, preview.confirmation)}
      danger
      review={preview ? (
        <ReviewPanel label="Merge preview">
          <p><b>{preview.merged.displayName}</b> will disappear from lists and all ledger holdings and history will be attributed to <b>{preview.survivor.displayName}</b>.</p>
          <Table aria-label="Holdings before and after merge" className="bg-background">
            <TableHeader><TableRow><TableHead>Record</TableHead><TableHead className="text-right tabular-nums">Securities</TableHead><TableHead className="text-right tabular-nums">Issued &amp; outstanding</TableHead><TableHead className="text-right tabular-nums">Fully diluted</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow><TableCell>{preview.survivor.displayName} before</TableCell><TableCell className="text-right tabular-nums">{preview.holdings.survivorBefore.securityCount}</TableCell><TableCell className="text-right tabular-nums">{format.shares(preview.holdings.survivorBefore.issuedAndOutstanding)}</TableCell><TableCell className="text-right tabular-nums">{format.shares(preview.holdings.survivorBefore.fullyDiluted)}</TableCell></TableRow>
              <TableRow><TableCell>{preview.merged.displayName} before</TableCell><TableCell className="text-right tabular-nums">{preview.holdings.mergedBefore.securityCount}</TableCell><TableCell className="text-right tabular-nums">{format.shares(preview.holdings.mergedBefore.issuedAndOutstanding)}</TableCell><TableCell className="text-right tabular-nums">{format.shares(preview.holdings.mergedBefore.fullyDiluted)}</TableCell></TableRow>
              <TableRow className="font-semibold"><TableCell>{preview.survivor.displayName} after</TableCell><TableCell className="text-right tabular-nums">{preview.holdings.survivorAfter.securityCount}</TableCell><TableCell className="text-right tabular-nums">{format.shares(preview.holdings.survivorAfter.issuedAndOutstanding)}</TableCell><TableCell className="text-right tabular-nums">{format.shares(preview.holdings.survivorAfter.fullyDiluted)}</TableCell></TableRow>
            </TableBody>
          </Table>
          <p className="text-xs"><b>E-mails:</b> {preview.addresses.length ? preview.addresses.map((item) => `${item.email} (${item.action})`).join(", ") : "None"}</p>
          {preview.profileDifferences.length ? (
            <div className="text-xs"><b>Profile differences kept on the archived record:</b>
              <ul className="mt-1 list-disc pl-5">{preview.profileDifferences.map((item) => (
                <li key={item.field}>{item.field}: survivor “{previewValue(item.survivorValue)}”; merged record “{previewValue(item.mergedValue)}”</li>
              ))}</ul>
              <p>Edit the survivor afterwards if needed.</p>
            </div>
          ) : null}
          {economicChanges.length ? <CommandPreview changes={economicChanges} title="Economic changes" /> : <p className="text-xs"><b>Economic changes:</b> None</p>}
          {blocked ? (
            <Banner kind="warn" title="Resolve these blockers first:">
              <ul className="list-disc pl-5">{preview.blockingItems.map((item) => <li key={`${item.type}:${item.id}`}>{item.label}</li>)}</ul>
            </Banner>
          ) : null}
          <TypedConfirmation expected={preview.confirmation} value={typed} onChange={setTyped} disabled={flow.busy || flow.locked || blocked} />
        </ReviewPanel>
      ) : null}
    >
      <SelectField label="Surviving record" required value={survivorId} onChange={(value) => { setSurvivorId(value); setErrors((current) => ({ ...current, survivor: undefined })); }}
        options={[["", candidates.data ? "Choose a stakeholder" : "Loading stakeholders…"], ...available.map((item) => [item.id, item.displayName] as const)]} error={errors.survivor} />
      <TextAreaField label="Reason" required value={reason} onChange={(value) => { setReason(value); setErrors((current) => ({ ...current, reason: undefined })); }} error={errors.reason} />
      <p className="text-xs text-muted-foreground">The survivor keeps its own profile fields. Holdings and ledger history are combined for every as-of date. An unmerge leaves moved e-mails on the survivor.</p>
    </FlowDialog>
  );
}

/** After a lost answer: whether the stakeholder's version moved since the edit was read. */
async function stakeholderUnchanged(orgId: string, id: string, version: number): Promise<"not_recorded" | "unknown"> {
  return (await apiRequest(api.routes.getStakeholder, { params: { orgId, id } })).version === version ? "not_recorded" : "unknown";
}

const PORTAL_ACCESS_OPTIONS = [
  ["auto", "By the company's rules"],
  ["open", "Keep open"],
  ["closed", "Close"],
] as const;

/**
 * "Portal access" (an app admin's): the company's rules (the holder window, outside counsel), or an override that keeps
 * the holder's view open or closes it. Outside counsel are never kept open.
 */
export function PortalAccessDialog({ stakeholder, onClose, onDone }: { stakeholder: api.Stakeholder; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(stakeholder);
  const [access, setAccess] = useState<api.Stakeholder["portalAccess"]>(stakeholder.portalAccess);
  const flow = useWriteFlow({
    request: () => ({ version: base.version, portalAccess: access }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchStakeholder, { params: { orgId, id: stakeholder.id }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getStakeholder, { params: { orgId, id: stakeholder.id } })),
    reconcile: ({ request }) => stakeholderUnchanged(orgId, stakeholder.id, request.version),
    fields: { issue: (path) => (path === "portalAccess" ? "portalAccess" : null) },
    onCommitted: () => {
      toast({ message: `${stakeholder.displayName}'s portal access saved` });
      onDone();
    },
  });
  const unchanged = base.portalAccess === access;
  const counselOpen = base.outsideCounsel && access === "open";
  return (
    <FlowDialog
      title={`Portal access — ${stakeholder.displayName}`}
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Save portal access"
      confirmReady={!unchanged && !counselOpen}
      review={
        <ReviewPanel>
          {unchanged ? <p>Nothing to save: this is the current setting.</p> : access === "auto" ? (
            <p>{stakeholder.displayName} sees their holdings as the company's rules allow: the holder window if it's on, and for outside counsel only while they hold vested equity.</p>
          ) : access === "open" ? (
            <p>{stakeholder.displayName} keeps seeing their holdings, even after the holder window ends.</p>
          ) : (
            <p>{stakeholder.displayName} stops seeing their holdings at once, whatever the company's rules allow.</p>
          )}
        </ReviewPanel>
      }
    >
      <SelectField label="Portal access" value={access} onChange={(value) => setAccess(value as api.Stakeholder["portalAccess"])} options={PORTAL_ACCESS_OPTIONS}
        error={counselOpen ? "Outside counsel see their holdings only while they hold vested equity: they can't be kept open." : fieldProblem(flow.problem, "portalAccess")} />
    </FlowDialog>
  );
}

/**
 * "Outside counsel": the record is the company's outside counsel, who see their holdings only while they hold vested
 * shares or vested options, and sign in with their own address, never a company one.
 */
export function OutsideCounselDialog({ stakeholder, onClose, onDone }: { stakeholder: api.Stakeholder; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(stakeholder);
  const marking = !stakeholder.outsideCounsel;
  const flow = useWriteFlow({
    request: () => ({ version: base.version, outsideCounsel: marking }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchStakeholder, { params: { orgId, id: stakeholder.id }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getStakeholder, { params: { orgId, id: stakeholder.id } })),
    reconcile: ({ request }) => stakeholderUnchanged(orgId, stakeholder.id, request.version),
    onCommitted: () => {
      toast({ message: marking ? `${stakeholder.displayName} marked as outside counsel` : `${stakeholder.displayName} is no longer outside counsel` });
      onDone();
    },
  });
  const already = base.outsideCounsel === marking;
  return (
    <FlowDialog
      title={marking ? "Mark as outside counsel" : "Not outside counsel"}
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel={marking ? "Mark as outside counsel" : "Remove the mark"}
      confirmReady={!already && !(marking && base.portalAccess === "open")}
      review={
        <ReviewPanel>
          {already ? <p>Nothing to change.</p> : marking ? (
            <p>{stakeholder.displayName} sees their holdings only while they hold vested shares or vested options, and signs in with their own address, never a company one.</p>
          ) : (
            <p>{stakeholder.displayName} sees their holdings as other holders do.</p>
          )}
        </ReviewPanel>
      }
    >
      {marking && base.portalAccess === "open" ? (
        <Banner kind="warn" title="Portal access is kept open">An app admin keeps this holder's view open. Set portal access back to the company's rules first.</Banner>
      ) : (
        <p className="text-sm">
          {marking
            ? "Mark the company's outside counsel who hold equity: their access follows their vested equity, not the holder window."
            : "Remove the outside-counsel mark from this record."}
        </p>
      )}
    </FlowDialog>
  );
}

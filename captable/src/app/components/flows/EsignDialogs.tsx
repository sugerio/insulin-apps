import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { ApiRequestError, apiRequest, newIdempotencyKey } from "../../api/request.ts";
import { ESIGN_PARTY_LABELS, ESIGN_STATUS_LABELS, ESIGN_STATUS_TONES, ESIGN_TASK_LABELS, esignProblemText, violationCodes } from "../../lib/esign.ts";
import { formatDate } from "../../lib/format.ts";
import { isExecutionPending } from "../../lib/labels.ts";
import { settingsLinks, usePlatformAccount } from "../../lib/platform.ts";
import { allOf, useResource, type Resource } from "../../lib/useResource.ts";
import { DismissButton, Modal } from "../Dialog.tsx";
import { Badge, Banner } from "../Feedback.tsx";
import { DateField, SelectField, TextAreaField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { usePii } from "../Pii.tsx";
import { useToast } from "../Toast.tsx";
import { EsignEditorDialog, NewTemplateDialog, summaryText } from "./EsignBoxes.tsx";
import { InvitationsResult, InviteDialog, invitable } from "./InviteDialogs.tsx";

// E-signature (docs/architecture.md, E-signature). Send for signature prepares an execution-pending grant's documents
// as a packet, with each signer's boxes from a signing template, and sends it to whoever the grant waits for, the
// holder first; each signs inside Cap Table, signed in. The panel on the security page follows each envelope, checks it
// now and voids it. Once everyone has signed, Cap Table marks the grant executed with the signed copies.

const UNAVAILABLE = "Esign can't be reached right now, so nothing was sent. Try again in a few minutes.";

type Pending = "pending_holder" | "pending_company" | "pending_both";

/** Who signs, in order: whoever the grant waits for, the holder first (never the holder alone on a grant awaiting both). */
const WHO_SIGNS: Record<Pending, string> = {
  pending_both: "The holder signs first, then the company signatory countersigns.",
  pending_holder: "The holder signs.",
  pending_company: "The company signatory signs.",
};

function Refusal({ error, title }: { error: unknown; title: string }) {
  if (error === undefined) return null;
  return <Banner kind="danger" title={title}>{esignProblemText(error, UNAVAILABLE)}</Banner>;
}

/**
 * Send for signature: the documents in order, each with a signing template's boxes or none (it is there to be read);
 * the packet Cap Table prepares from them, whose boxes can be reviewed; then who signs and by when.
 */
export function SendForSignatureDialog({ security, onClose, onDone }: { security: api.SecurityDetail; onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void }) {
  const { orgId } = useWorkspace();
  const signers = useResource((signal) => apiRequest(api.routes.listEsignSigners, { params: { orgId }, query: { securityId: security.id }, signal }), [orgId, security.id]);
  const stakeholder = useResource((signal) => apiRequest(api.routes.getStakeholder, { params: { orgId, id: security.stakeholderId }, signal }), [orgId, security.stakeholderId]);
  const templates = useResource((signal) => apiRequest(api.routes.listEsignTemplates, { params: { orgId }, query: {}, signal }), [orgId]);
  const plan = security.stockPlanId;
  const planDocuments = useResource(
    (signal) => (plan === null ? Promise.resolve({ items: [], nextCursor: null }) : apiRequest(api.routes.listDocuments, { params: { orgId }, query: { targetType: "stock_plan", targetId: plan, limit: 100 }, signal })),
    [orgId, plan],
  );
  const loaded = allOf(signers, stakeholder, templates, planDocuments);
  if (!loaded.data) {
    return (
      <Modal title={`Send ${security.displayId} for signature`} onClose={onClose} footer={<DismissButton onClick={onClose}>Close</DismissButton>}>
        {loaded.error !== undefined
          ? <Refusal error={loaded.error} title="Couldn't load" />
          : <p className="text-sm text-muted-foreground" role="status">Loading the documents, templates and signers…</p>}
      </Modal>
    );
  }
  const planPdfs = (planDocuments.data!.items as readonly api.Document[]).filter((document) => document.contentType === "application/pdf" && document.archivedAt === null);
  return (
    <SendWizard
      security={security} signers={signers.data!} stakeholder={stakeholder.data!} templates={templates.data!.items.filter((template) => template.archivedAt === null)}
      reloadTemplates={templates.reload} reloadStakeholder={stakeholder.reload}
      planDocuments={planPdfs.map((document) => ({ id: document.id, filename: document.filename }))}
      onClose={onClose} onDone={onDone}
    />
  );
}

interface Row { id: string; filename: string; source: "grant" | "plan"; include: boolean; templateId: string }
const NO_BOXES = "none";
const PLACE = "place";

type Aside = { kind: "place"; row: Row } | { kind: "review" } | { kind: "invite" } | { kind: "invited"; result: api.StakeholderInvitations };

function SendWizard({ security, signers, stakeholder, templates, reloadTemplates, reloadStakeholder, planDocuments, onClose, onDone }: {
  security: api.SecurityDetail; signers: api.EsignSigners; stakeholder: api.StakeholderDetail; templates: readonly api.EsignTemplate[];
  reloadTemplates: () => void; reloadStakeholder: () => void; planDocuments: readonly { id: string; filename: string }[];
  onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void;
}) {
  const { orgId, today } = useWorkspace();
  const toast = useToast();
  const pii = usePii();
  const platform = usePlatformAccount();
  const people = settingsLinks(platform).find((link) => link.key === "users")?.href ?? null;
  const pending = security.executionStatus as Pending;
  const holderSigns = pending !== "pending_company";
  const companySigns = pending !== "pending_holder";
  const emails = signers.holder.emails;
  const [known, setKnown] = useState<readonly api.EsignTemplate[]>(templates);
  useEffect(() => setKnown(templates), [templates]);
  const [rows, setRows] = useState<Row[]>(() => {
    const grant = security.documents.map((document) => ({ id: document.id, filename: document.filename, source: "grant" as const, include: document.kind === "GRANT_AGREEMENT", templateId: NO_BOXES }));
    // With one template, it goes on the grant's agreements to start with.
    const only = templates.length === 1 ? templates[0]!.id : NO_BOXES;
    return [
      ...grant.map((row) => (row.include ? { ...row, templateId: only } : row)),
      ...planDocuments.filter((document) => !grant.some((row) => row.id === document.id))
        .map((document) => ({ id: document.id, filename: document.filename, source: "plan" as const, include: false, templateId: NO_BOXES })),
    ];
  });
  const [step, setStep] = useState<"documents" | "signers">("documents");
  const [packet, setPacket] = useState<api.EsignPacket | null>(null);
  const [aside, setAside] = useState<Aside | null>(null);
  const [holderEmail, setHolderEmail] = useState(emails.length === 1 ? emails[0]!.email : "");
  const [signatoryId, setSignatoryId] = useState(signers.signatories.length === 1 ? signers.signatories[0]!.id : "");
  const [expiresOn, setExpiresOn] = useState(signers.defaultExpiresOn);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [refusal, setRefusal] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  // One key per request: a retry of the same request gets the same packet or envelope back; a changed one is new.
  const [prepareKey, setPrepareKey] = useState(newIdempotencyKey);
  const [sendKey, setSendKey] = useState(newIdempotencyKey);
  const [reviewKey, setReviewKey] = useState(newIdempotencyKey);

  // Changing the documents makes a new packet.
  const editRows = (apply: (current: Row[]) => Row[]) => {
    setRows(apply);
    setPacket(null);
    setRefusal(undefined);
    setErrors((current) => ({ ...current, documents: undefined }));
    setPrepareKey(newIdempotencyKey());
  };
  const changeSigner = (field: string, apply: () => void) => {
    apply();
    setErrors((current) => ({ ...current, [field]: undefined }));
    setRefusal(undefined);
    setSendKey(newIdempotencyKey());
  };
  // A move keeps focus on its arrow, or the other one at either end, and says where the document went, once.
  const table = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState<{ id: string; by: -1 | 1; text: string } | null>(null);
  const move = (index: number, by: -1 | 1) => {
    const row = rows[index]!;
    editRows((current) => {
      const next = [...current];
      next.splice(index, 1);
      next.splice(index + by, 0, row);
      return next;
    });
    setMoved({ id: row.id, by, text: `${row.filename} moved to position ${index + by + 1} of ${rows.length}.` });
  };
  useEffect(() => {
    if (!moved) return;
    const arrow = (by: -1 | 1) => table.current?.querySelector<HTMLButtonElement>(`[data-move="${moved.id}:${by}"]:not(:disabled)`);
    (arrow(moved.by) ?? arrow(moved.by === 1 ? -1 : 1))?.focus();
  }, [moved]);

  const prepare = async () => {
    const chosen = rows.filter((row) => row.include);
    if (chosen.length === 0) {
      setErrors({ documents: "Choose the documents to send." });
      return;
    }
    if (packet) {
      setStep("signers");
      return;
    }
    setBusy(true);
    setRefusal(undefined);
    try {
      const prepared = await apiRequest(api.routes.prepareEsignPacket, {
        params: { orgId },
        body: { securityId: security.id, documents: chosen.map((row) => ({ documentId: row.id, templateId: row.templateId === NO_BOXES ? null : row.templateId })) },
        idempotencyKey: prepareKey,
      });
      setPacket(prepared);
      // A new packet is a new send: the server keeps what each send key first asked Esign for.
      setSendKey(newIdempotencyKey());
      setStep("signers");
    } catch (error) {
      setRefusal(error);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!packet) return;
    const found: Record<string, string> = {};
    if (holderSigns && !holderEmail) found.email = "Choose the address the holder signs at.";
    if (companySigns && !signatoryId) found.signatory = "Choose who signs for the company.";
    if (!expiresOn) found.date = "Choose the sign-by date.";
    else if (expiresOn <= today) found.date = "The sign-by date must be after today.";
    else if (expiresOn > signers.latestExpiresOn) found.date = `Esign takes a sign-by date up to ${formatDate(signers.latestExpiresOn)}.`;
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const envelope = await apiRequest(api.routes.sendForSignature, {
        params: { orgId },
        body: {
          packetId: packet.id,
          ...(holderSigns ? { holderEmail } : {}),
          ...(companySigns ? { companySignatoryId: signatoryId } : {}),
          expiresOn,
        },
        idempotencyKey: sendKey,
      });
      toast({ message: `${security.displayId} sent for signature: each signer is e-mailed when it's their turn, and signs in Cap Table` });
      onDone(envelope);
    } catch (error) {
      setRefusal(error);
      const codes = violationCodes(error);
      // That send was withdrawn in Esign, or its key belongs to another request: sending again needs a new key.
      if (codes.includes("ESIGN_ENVELOPE_CLOSED") || (error instanceof ApiRequestError && error.reason === "idempotency_key_reused")) setSendKey(newIdempotencyKey());
      // The packet can't be sent any more: prepare it again.
      if (codes.includes("ESIGN_PACKET_NOT_OPEN") || codes.includes("ESIGN_PACKET_STALE")) {
        setPacket(null);
        setPrepareKey(newIdempotencyKey());
        setStep("documents");
      }
    } finally {
      setBusy(false);
    }
  };

  if (aside?.kind === "place") {
    const placing = aside.row;
    return (
      <NewTemplateDialog
        document={placing}
        onClose={() => setAside(null)}
        onDone={(template) => {
          setKnown((current) => [...current, template]);
          reloadTemplates();
          editRows((current) => current.map((row) => (row.id === placing.id ? { ...row, include: true, templateId: template.id } : row)));
          setAside(null);
        }}
      />
    );
  }
  if (aside?.kind === "review" && packet) {
    return (
      <EsignEditorDialog
        title={`Review ${security.displayId}'s boxes`}
        description="The whole packet as Esign will show it. Move a box if it isn't where the document asks for that signature or date, then save."
        openSession={(idempotencyKey) => apiRequest(api.routes.openEsignEditor, { params: { orgId }, body: { packetId: packet.id }, idempotencyKey })}
        saveLabel="Keep these boxes"
        onSaved={async (sessionId) => {
          const reviewed = await apiRequest(api.routes.reviewEsignPacket, { params: { orgId, id: packet.id }, body: { version: packet.version, sessionId }, idempotencyKey: reviewKey });
          setPacket(reviewed);
          setReviewKey(newIdempotencyKey());
          setSendKey(newIdempotencyKey());
          setAside(null);
        }}
        onClose={() => setAside(null)}
      />
    );
  }
  if (aside?.kind === "invite") {
    return <InviteDialog candidates={[stakeholder]} onClose={() => setAside(null)} onDone={(result) => { reloadStakeholder(); setAside({ kind: "invited", result }); }} />;
  }
  if (aside?.kind === "invited") return <InvitationsResult result={aside.result} onClose={() => setAside(null)} />;

  const title = `Send ${security.displayId} for signature`;
  if (step === "documents") {
    return (
      <Modal
        title={title}
        className="sm:max-w-3xl"
        onClose={onClose}
        dismissible={!busy}
        footer={
          <>
            <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>
            <Button type="button" onClick={() => void prepare()} disabled={busy}>{busy ? "Preparing…" : "Next"}</Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">Choose the documents in the order the signers read them. Put a signing template's boxes on each document they sign; one without boxes is there to be read. {WHO_SIGNS[pending]}</p>
        {rows.length === 0 ? <p className="text-sm">No document is attached to {security.displayId} or its plan: upload the agreement first (Actions › Upload document).</p> : (
          <div ref={table}>
          <Table aria-label="Documents">
            <TableHeader>
              <TableRow><TableHead>Send</TableHead><TableHead>Document</TableHead><TableHead>Boxes</TableHead><TableHead><span className="sr-only">Order</span></TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Checkbox checked={row.include} aria-label={`Send ${row.filename}`} disabled={busy}
                      onCheckedChange={(checked) => editRows((current) => current.map((entry) => (entry.id === row.id ? { ...entry, include: checked === true } : entry)))} />
                  </TableCell>
                  <TableCell className="whitespace-normal [overflow-wrap:anywhere]">{row.filename}{row.source === "plan" ? <span className="text-muted-foreground"> · the plan's</span> : null}</TableCell>
                  <TableCell>
                    <NativeSelect aria-label={`Boxes on ${row.filename}`} className="w-56" value={row.templateId} disabled={busy || !row.include}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === PLACE) setAside({ kind: "place", row });
                        else editRows((current) => current.map((entry) => (entry.id === row.id ? { ...entry, templateId: value } : entry)));
                      }}>
                      <NativeSelectOption value={NO_BOXES}>No boxes: to be read</NativeSelectOption>
                      {known.map((template) => <NativeSelectOption key={template.id} value={template.id}>{template.name} ({template.pageCount} p.)</NativeSelectOption>)}
                      <NativeSelectOption value={PLACE}>Place boxes…</NativeSelectOption>
                    </NativeSelect>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button type="button" size="icon" variant="ghost" data-move={`${row.id}:-1`} aria-label={`Move ${row.filename} up`} disabled={busy || index === 0} onClick={() => move(index, -1)}><ArrowUpIcon aria-hidden="true" /></Button>
                      <Button type="button" size="icon" variant="ghost" data-move={`${row.id}:1`} aria-label={`Move ${row.filename} down`} disabled={busy || index === rows.length - 1} onClick={() => move(index, 1)}><ArrowDownIcon aria-hidden="true" /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        )}
        <p role="status" className="sr-only">{moved?.text ?? ""}</p>
        {errors.documents ? <p className="text-sm font-medium text-destructive" role="alert">{errors.documents}</p> : null}
        <Refusal error={refusal} title="Not prepared" />
      </Modal>
    );
  }

  // Signers sign inside Cap Table, signed in at the address they sign at: one never seen there may need inviting first.
  const holderAddress = emails.find((entry) => entry.email === holderEmail);
  const signatory = signers.signatories.find((entry) => entry.id === signatoryId);
  const unseen = [
    holderSigns && holderAddress && !holderAddress.member ? { who: signers.holder.name, email: holderAddress.email, holder: true } : null,
    companySigns && signatory && !signatory.member ? { who: signatory.name, email: signatory.email, holder: false } : null,
  ].filter((entry): entry is { who: string; email: string; holder: boolean } => entry !== null);
  return (
    <Modal
      title={title}
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => { setStep("documents"); setRefusal(undefined); }} disabled={busy}>Back</Button>
          <Button type="button" onClick={() => void send()} disabled={busy}>{busy ? "Sending…" : "Send for signature"}</Button>
        </>
      }
    >
      <p className="text-sm text-muted-foreground">
        {WHO_SIGNS[pending]} Cap Table e-mails each signer when it's their turn; they sign in Cap Table, signed in at that address, and Esign e-mails them a code to confirm it's them. When everyone has signed, the signed documents are kept with {security.displayId} and it is marked executed.
      </p>
      {packet ? (
        <section aria-label="Packet" className="rounded-md border p-3 text-sm">
          <ul className="flex flex-col gap-1">
            {packet.documents.map((document) => (
              <li key={document.documentId} className="[overflow-wrap:anywhere]">{document.filename} · pages {document.firstPage}–{document.firstPage + document.pageCount - 1}{document.templateName ? ` · ${document.templateName}` : " · to be read"}</li>
            ))}
          </ul>
          <p className="mt-2 text-muted-foreground">{summaryText(packet.summary)}{packet.reviewed ? " · reviewed" : ""}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setAside({ kind: "review" })} disabled={busy}>Review boxes</Button>
        </section>
      ) : null}
      {holderSigns ? (
        <SelectField
          label="Holder's e-mail"
          required
          value={holderEmail}
          onChange={(value) => changeSigner("email", () => setHolderEmail(value))}
          placeholder={emails.length ? `Choose ${signers.holder.name}'s address` : "The holder has no e-mail address"}
          options={emails.map((entry) => [entry.email, `${pii.email(entry.email)}${entry.member ? "" : " (never signed in)"}`] as const)}
          hint={`${signers.holder.name} signs in Cap Table, signed in at this address; a leaver needs a personal one.`}
          error={errors.email}
          disabled={busy}
        />
      ) : null}
      {companySigns ? (
        <SelectField
          label="Company signatory"
          required
          value={signatoryId}
          onChange={(value) => changeSigner("signatory", () => setSignatoryId(value))}
          placeholder={signers.signatories.length ? "Choose who signs for the company" : "No signatory has an e-mail address"}
          options={signers.signatories.map((entry) => [entry.id, `${entry.name}${entry.title ? `, ${entry.title}` : ""}${entry.member ? "" : " (never signed in)"}`] as const)}
          hint="An active signatory with an e-mail address, who isn't the holder (Company › Signatories)."
          error={errors.signatory}
          disabled={busy}
        />
      ) : null}
      <DateField
        label="Sign by"
        required
        value={expiresOn}
        min={today}
        max={signers.latestExpiresOn}
        onChange={(value) => changeSigner("date", () => setExpiresOn(value))}
        hint="To begin with: the holder's exercise deadline if they have left, else 30 days from today."
        error={errors.date}
        disabled={busy}
      />
      {unseen.length ? (
        <Banner kind="warn" title={unseen.length === 1 ? `${unseen[0]!.who} has never signed in to Cap Table` : "These signers have never signed in to Cap Table"}>
          <p>
            {unseen.map((entry) => `${entry.who} (${pii.email(entry.email)})`).join(" and ")} sign{unseen.length === 1 ? "s" : ""} in Cap Table, signed in at that address. Invite {unseen.length === 1 ? "them" : "them"} before they're e-mailed, or they can't open the agreement.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {unseen.some((entry) => entry.holder) && invitable(stakeholder) ? <Button type="button" size="sm" variant="outline" onClick={() => setAside({ kind: "invite" })} disabled={busy}>Invite to Cap Table</Button> : null}
            {unseen.some((entry) => !entry.holder)
              ? (people ? <Button asChild size="sm" variant="outline"><a href={people}>Invite on the platform's People page</a></Button> : <span>Invite the signatory on the platform's People page.</span>)
              : null}
          </div>
        </Banner>
      ) : null}
      <Refusal error={refusal} title="Not sent" />
    </Modal>
  );
}

/** Void: withdraws an envelope out for signature; Esign tells no one, and its signature requests are cancelled. */
export function VoidEnvelopeDialog({ envelope, displayId, onClose, onDone }: { envelope: api.EsignEnvelope; displayId: string; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [refusal, setRefusal] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  const submit = async () => {
    if (!reason.trim()) {
      setError("Say why it's withdrawn.");
      return;
    }
    setBusy(true);
    setRefusal(undefined);
    try {
      await apiRequest(api.routes.voidEsignEnvelope, { params: { orgId, id: envelope.id }, body: { version: envelope.version, reason: reason.trim() }, idempotencyKey: key });
      toast({ message: `${displayId}: the agreement out for signature was voided` });
      onDone();
    } catch (caught) {
      setRefusal(caught);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Void ${displayId}'s signing`}
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <DismissButton onClick={onClose} disabled={busy}>Keep it</DismissButton>
          <Button type="button" variant="destructive" onClick={() => void submit()} disabled={busy}>{busy ? "Voiding…" : "Void"}</Button>
        </>
      }
    >
      <p className="text-sm text-muted-foreground">Nobody can sign it from now on. Anything already signed in it is not kept.</p>
      <TextAreaField label="Reason" required rows={4} value={reason} onChange={(value) => { setReason(value.slice(0, 500)); setError(undefined); }} error={error} disabled={busy} />
      <Refusal error={refusal} title="Not voided" />
    </Modal>
  );
}

/**
 * The security's envelopes, newest first: status, signers and their progress, when it was sent and by whom, the
 * sign-by date and the last check. An open one can be checked now or voided; a signed one names its signed copies.
 */
export function EsignPanel({ security, list, canAct, onChanged, onVoid }: {
  security: api.SecurityDetail; list: Resource<api.EsignEnvelopeList>; canAct: boolean; onChanged: () => void; onVoid: (envelope: api.EsignEnvelope) => void;
}) {
  const { orgId, format, href } = useWorkspace();
  const [checking, setChecking] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  if (list.error !== undefined) {
    return <p className="text-sm text-destructive" role="alert">Couldn't load what was sent for signature. <Button type="button" variant="link" size="sm" onClick={list.reload}>Try again</Button></p>;
  }
  if (!list.data) return <p className="text-sm text-muted-foreground" role="status">Loading what was sent for signature…</p>;
  const items = list.data.items;
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Not sent for signature through Esign.</p>;
  const check = async (envelope: api.EsignEnvelope) => {
    setChecking(envelope.id);
    setProblem(null);
    try {
      await apiRequest(api.routes.refreshEsignEnvelope, { params: { orgId, id: envelope.id }, idempotencyKey: newIdempotencyKey() });
      onChanged();
    } catch (error) {
      setProblem({ id: envelope.id, text: esignProblemText(error, "Esign can't be reached right now. Try again in a few minutes.") });
    } finally {
      setChecking(null);
    }
  };
  return (
    <section aria-label="E-signature" className="flex flex-col gap-3">
      {items.map((envelope) => {
        const open = api.isOpenEsignStatus(envelope.status);
        return (
          <article key={envelope.id} className="rounded-md border p-3 text-sm" aria-label={`Sent ${formatDate(format.localDate(envelope.sentAt))}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={ESIGN_STATUS_TONES[envelope.status]}>{ESIGN_STATUS_LABELS[envelope.status]}</Badge>
              <span className="text-muted-foreground">Sent {formatDate(format.localDate(envelope.sentAt))} by {envelope.sentBy}{envelope.sentVia === "ai_app" ? " through an AI app" : ""} · sign by {formatDate(envelope.expiresOn)}</span>
            </div>
            <ul className="mt-2 flex flex-col gap-1">
              {envelope.signers.map((signer) => (
                <li key={signer.signatureRequestId}>
                  {ESIGN_PARTY_LABELS[signer.party]}: {signer.name} · {signer.status === "SIGNED" && signer.signedAt !== null ? `Signed ${formatDate(format.localDate(signer.signedAt))}` : open ? ESIGN_TASK_LABELS[signer.status] : signer.status === "SIGNED" ? "Signed" : "Not signed"}
                  {signer.status !== "SIGNED" && signer.openedAt !== null ? ` · opened ${formatDate(format.localDate(signer.openedAt))}` : ""}
                  {signer.linkSentAt !== null ? ` · e-mailed ${format.dateTime(signer.linkSentAt)}`
                    : signer.linkStatus === "held" ? " · e-mail held" : signer.linkStatus === "failed" ? " · e-mail failed" : ""}
                  {open && !signer.member ? <span className="text-amber-700 dark:text-amber-400"> · never signed in to Cap Table</span> : null}
                </li>
              ))}
            </ul>
            {envelope.resolutionNote ? <p className="mt-2 text-muted-foreground [overflow-wrap:anywhere]">{envelope.resolutionNote}</p> : null}
            {envelope.documents.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1" aria-label="Documents">
                {envelope.documents.map((document) => (
                  <li key={document.documentId} className="[overflow-wrap:anywhere]">
                    {document.signedDocumentId ? <Link to={href(`documents/${document.signedDocumentId}`)}>{document.filename}, signed</Link> : document.filename}
                    <span className="text-muted-foreground"> · {document.boxed ? "signed in its boxes" : "to be read"}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {envelope.status === "COMPLETED" && envelope.signedDocumentId ? (
              <p className="mt-2">
                <Link to={href(`documents/${envelope.signedDocumentId}`)}>Signed copy</Link>, with Esign's certificate of completion.
                {envelope.execution?.status === "executed" ? ` Marked executed by Cap Table on ${formatDate(format.localDate(envelope.execution.at))}.` : null}
                {envelope.execution?.status === "refused" ? ` Cap Table couldn't mark it executed: ${envelope.execution.refusal?.message ?? "the ledger refused it"}` : null}
                {isExecutionPending(security.executionStatus) && envelope.signed !== null && envelope.execution?.status !== "executed"
                  ? (envelope.signing === "boxes" && envelope.execution === null && envelope.sentVia !== "ai_app" ? " Cap Table marks it executed within ten minutes." : " Mark the agreement executed with it (Actions › Mark executed).")
                  : null}
              </p>
            ) : null}
            {open && envelope.checkError ? <p className="mt-2 text-destructive">Last check failed: {envelope.checkError}</p> : null}
            {problem?.id === envelope.id ? <p className="mt-2 text-destructive" role="alert">{problem.text}</p> : null}
            {open && canAct ? (
              <div className="mt-2 flex gap-2">
                <Button type="button" size="sm" variant="outline" disabled={checking !== null} onClick={() => void check(envelope)}>{checking === envelope.id ? "Checking…" : "Check now"}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => onVoid(envelope)}>Void</Button>
              </div>
            ) : null}
            {open ? <p className="mt-1 text-xs text-muted-foreground">{envelope.checkedAt ? `Checked ${format.dateTime(envelope.checkedAt)}` : "Not checked yet"}; Cap Table checks every few minutes.</p> : null}
          </article>
        );
      })}
    </section>
  );
}

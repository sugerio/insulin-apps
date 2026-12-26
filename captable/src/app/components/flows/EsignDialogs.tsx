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
import { TextAreaField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { usePii } from "../Pii.tsx";
import { useToast } from "../Toast.tsx";
import { securityLinkIntent, UploadDocumentDialog } from "./DocumentDialogs.tsx";
import { EsignEditorDialog, PlaceBoxesDialog, summaryText } from "./EsignBoxes.tsx";
import { ConfirmSend, LEFT_OUT, missingBoxes, SendDocument, useSigners, WHO_SIGNS, whoSigns, type Chosen, type Pending } from "./EsignSend.tsx";
import { InvitationsResult, InviteDialog } from "./InviteDialogs.tsx";

// E-signature (docs/architecture.md, E-signature). Send for signature prepares an execution-pending grant's documents
// as a packet, with each signer's boxes placed for that send or from a signing template, and sends it to whoever the grant waits for, the
// holder first; each signs inside Cap Table, signed in. The panel on the security page follows each envelope, checks it
// now and voids it. Once everyone has signed, Cap Table marks the grant executed with the signed copies.

const UNAVAILABLE = "Esign can't be reached right now, so nothing was sent. Try again in a few minutes.";

/** Where the boxes go on a document placed for this send. */
const WHERE_BOXES_GO: Record<Pending, string> = {
  pending_both: "where the holder signs, and to where the company signatory signs",
  pending_holder: "where the holder signs",
  pending_company: "where the company signatory signs",
};

function Refusal({ error, title }: { error: unknown; title: string }) {
  if (error === undefined) return null;
  return <Banner kind="danger" title={title}>{esignProblemText(error, UNAVAILABLE)}</Banner>;
}

/**
 * Send for signature: one document, uploaded here, its boxes and signers on one screen (`SendDocument`); or, asked for
 * there, several documents together (`SendWizard`).
 */
export function SendForSignatureDialog({ security, onUploaded, onClose, onDone }: { security: api.SecurityDetail; onUploaded: () => void; onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void }) {
  const { orgId } = useWorkspace();
  const [several, setSeveral] = useState(false);
  // What was uploaded and saved in this dialog, for one document and several alike: the page's own lists reload later.
  const [uploaded, setUploaded] = useState<Chosen[]>([]);
  const [added, setAdded] = useState<api.EsignTemplate[]>([]);
  // Uploaded here and kept only as a template: not one of the grant's documents any more.
  const [kept, setKept] = useState<string[]>([]);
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
  const active = [...templates.data!.items.filter((template) => template.archivedAt === null), ...added];
  const planPdfs = (planDocuments.data!.items as readonly api.Document[]).filter((document) => document.contentType === "application/pdf" && document.archivedAt === null);
  const documents: Listed[] = [
    ...security.documents.map((document) => ({ id: document.id, filename: document.filename, uploaded: false, source: "grant" as const, agreement: document.kind === "GRANT_AGREEMENT" })),
    ...uploaded.map((document) => ({ ...document, uploaded: true, source: "grant" as const, agreement: true })),
    ...planPdfs.map((document) => ({ id: document.id, filename: document.filename, uploaded: false, source: "plan" as const, agreement: false })),
  ].filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index && !kept.includes(entry.id));
  if (!several) {
    return (
      <SendDocument
        security={security} signers={signers.data!} stakeholder={stakeholder.data!} templates={active} reloadStakeholder={stakeholder.reload}
        documents={documents}
        onStored={(document) => {
          setUploaded((current) => [...current, document]);
          onUploaded();
        }}
        onTemplate={(template, keptFrom) => {
          setAdded((current) => [...current, template]);
          if (keptFrom === null) return;
          setKept((current) => [...current, keptFrom]);
          onUploaded();
        }}
        onSeveral={() => setSeveral(true)} onClose={onClose} onDone={onDone}
      />
    );
  }
  return (
    <SendWizard
      security={security} signers={signers.data!} stakeholder={stakeholder.data!} templates={active}
      reloadStakeholder={stakeholder.reload}
      documents={documents}
      onUploaded={onUploaded} onClose={onClose} onDone={onDone}
    />
  );
}

/** A document either way of sending offers: the grant's or its plan's, and whether it was uploaded in this dialog. */
interface Listed extends Chosen { uploaded: boolean; source: "grant" | "plan"; agreement: boolean }

/** `boxes` is a template's id, NO_BOXES, or PLACED: those `sessionId`'s editor saved on it for this send. */
interface Row { id: string; filename: string; source: "grant" | "plan"; include: boolean; boxes: string; sessionId: string | null }
const NO_BOXES = "none";
const PLACED = "placed";
const PLACE = "place";

type Aside = { kind: "upload" } | { kind: "place"; row: Row } | { kind: "review" } | { kind: "invite" } | { kind: "invited"; result: api.StakeholderInvitations };

/**
 * Several documents sent together: the documents in order, one uploaded here included, each with boxes placed for this send, a
 * signing template's or none (it is there to be read); the packet Cap Table prepares from them, whose boxes can be reviewed; then who signs and by when.
 */
function SendWizard({ security, signers, stakeholder, templates, reloadStakeholder, documents, onUploaded, onClose, onDone }: {
  security: api.SecurityDetail; signers: api.EsignSigners; stakeholder: api.StakeholderDetail; templates: readonly api.EsignTemplate[];
  reloadStakeholder: () => void; documents: readonly Listed[];
  onUploaded: () => void; onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void;
}) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const pending = security.executionStatus as Pending;
  const [rows, setRows] = useState<Row[]>(() => {
    // With one template, it goes on the grant's agreements to start with.
    const only = templates.length === 1 ? templates[0]!.id : NO_BOXES;
    return documents.map(({ id, filename, source, agreement }) => ({ id, filename, source, include: agreement, boxes: agreement ? only : NO_BOXES, sessionId: null }));
  });
  const [step, setStep] = useState<"documents" | "signers">("documents");
  const [packet, setPacket] = useState<api.EsignPacket | null>(null);
  const [aside, setAside] = useState<Aside | null>(null);
  const [confirming, setConfirming] = useState(false);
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
  const people = useSigners({
    signers, stakeholder,
    onChange: () => { setRefusal(undefined); setSendKey(newIdempotencyKey()); },
    onInvite: () => setAside({ kind: "invite" }),
  });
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

  const requestPacket = async (chosen: readonly Row[], idempotencyKey: string) => {
    const prepared = await apiRequest(api.routes.prepareEsignPacket, {
      params: { orgId },
      body: {
        securityId: security.id,
        documents: chosen.map((row) => (row.boxes === PLACED && row.sessionId !== null
          ? { documentId: row.id, templateId: null, sessionId: row.sessionId }
          : { documentId: row.id, templateId: row.boxes === NO_BOXES ? null : row.boxes })),
      },
      idempotencyKey,
    });
    setPacket(prepared);
    // A new packet is a new send: the server keeps what each send key first asked Esign for.
    setSendKey(newIdempotencyKey());
    setStep("signers");
  };

  // Boxes saved on the only document to send: the packet is prepared at once, and only the signers are left to choose.
  // A refusal shows in the editor, where the boxes can be put right and saved again.
  const boxesPlaced = async (placing: Row, sessionId: string) => {
    const next = rows.map((row) => (row.id === placing.id ? { ...row, include: true, boxes: PLACED, sessionId } : row));
    editRows(() => next);
    const chosen = next.filter((row) => row.include);
    if (chosen.length === 1) await requestPacket(chosen, newIdempotencyKey());
    setAside(null);
  };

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
      await requestPacket(chosen, prepareKey);
    } catch (error) {
      setRefusal(error);
    } finally {
      setBusy(false);
    }
  };

  const send = async (confirmed = false) => {
    if (!packet) return;
    setConfirming(false);
    if (!people.check(packet.parties)) return;
    if (!confirmed && missingBoxes(packet, security, signers).length > 0) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      const envelope = await apiRequest(api.routes.sendForSignature, {
        params: { orgId },
        body: { packetId: packet.id, ...people.body(packet.parties) },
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

  if (aside?.kind === "upload") {
    return (
      <UploadDocumentDialog
        title={`Upload a document for ${security.displayId}`}
        link={securityLinkIntent(security)}
        onClose={() => setAside(null)}
        onDone={(document) => {
          // Uploaded here to be signed: its boxes come next.
          const row: Row = { id: document.id, filename: document.filename, source: "grant", include: true, boxes: NO_BOXES, sessionId: null };
          onUploaded();
          editRows((current) => [...current.filter((entry) => entry.id !== row.id), row]);
          setAside({ kind: "place", row });
        }}
      />
    );
  }
  if (aside?.kind === "place") {
    const placing = aside.row;
    return (
      <PlaceBoxesDialog
        key={placing.id}
        securityId={security.id}
        document={placing}
        placed={placing.sessionId}
        who={WHERE_BOXES_GO[pending]}
        leftOut={LEFT_OUT[pending]}
        onSaved={(sessionId) => boxesPlaced(placing, sessionId)}
        onClose={() => setAside(null)}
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
        <p className="text-sm text-muted-foreground">Choose the documents in the order the signers read them. On each document they sign, place the signature boxes or use a signing template's; one set to Read only is included for the signers to read, with nothing to sign. {WHO_SIGNS[pending]}</p>
        {rows.length === 0 ? <p className="text-sm">No document is attached to {security.displayId} or its plan yet: upload the agreement, then place the signature boxes on it.</p> : (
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
                    <NativeSelect aria-label={`Boxes on ${row.filename}`} className="w-56" value={row.boxes} disabled={busy || !row.include}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === PLACE) setAside({ kind: "place", row });
                        else editRows((current) => current.map((entry) => (entry.id === row.id ? { ...entry, boxes: value } : entry)));
                      }}>
                      <NativeSelectOption value={NO_BOXES}>Read only (no signing)</NativeSelectOption>
                      {row.sessionId !== null ? <NativeSelectOption value={PLACED}>Signature boxes placed</NativeSelectOption> : null}
                      <NativeSelectOption value={PLACE}>{row.sessionId !== null ? "Move the signature boxes…" : "Place signature boxes…"}</NativeSelectOption>
                      {templates.map((template) => <NativeSelectOption key={template.id} value={template.id}>Template: {template.name} ({template.pageCount} p.)</NativeSelectOption>)}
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
        <div><Button type="button" size="sm" variant="outline" onClick={() => setAside({ kind: "upload" })} disabled={busy}>Upload document</Button></div>
        <p role="status" className="sr-only">{moved?.text ?? ""}</p>
        {errors.documents ? <p className="text-sm font-medium text-destructive" role="alert">{errors.documents}</p> : null}
        <Refusal error={refusal} title="Not prepared" />
      </Modal>
    );
  }

  if (!packet) return null;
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
        {whoSigns(packet.parties)} Cap Table e-mails each signer when it's their turn; they sign in Cap Table, signed in at that address, and Esign e-mails them a code to confirm it's them.
      </p>
      {packet ? (
        <section aria-label="Packet" className="rounded-md border p-3 text-sm">
          <ul className="flex flex-col gap-1">
            {packet.documents.map((document) => (
              <li key={document.documentId} className="[overflow-wrap:anywhere]">{document.filename} · pages {document.firstPage}–{document.firstPage + document.pageCount - 1}{document.templateName ? ` · ${document.templateName}` : document.boxed ? " · boxes placed" : " · read only"}</li>
            ))}
          </ul>
          <p className="mt-2 text-muted-foreground">{summaryText(packet.summary)}{packet.reviewed ? " · reviewed" : ""}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setAside({ kind: "review" })} disabled={busy}>Review boxes</Button>
        </section>
      ) : null}
      {people.fields(packet.parties, busy)}
      <Refusal error={refusal} title="Not sent" />
      {confirming ? <ConfirmSend notes={missingBoxes(packet, security, signers)} busy={busy} onBack={() => setConfirming(false)} onSend={() => void send(true)} /> : null}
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
                    <span className="text-muted-foreground"> · {document.boxed ? "signed in its boxes" : "read only"}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {envelope.status === "COMPLETED" && envelope.signedDocumentId ? (
              <p className="mt-2">
                <Link to={href(`documents/${envelope.signedDocumentId}`)}>Signed copy</Link>, with Esign's certificate of completion.
                {envelope.execution?.status === "executed"
                  ? ` Marked executed by Cap Table on ${formatDate(format.localDate(envelope.execution.at))}${envelope.execution.signed === "company" ? "; only the company signatory was asked to sign" : envelope.execution.signed === "holder" ? "; only the holder was asked to sign" : ""}.`
                  : null}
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

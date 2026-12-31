import { useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest, newIdempotencyKey } from "../../api/request.ts";
import { ESIGN_PARTY_LABELS, ESIGN_STATUS_LABELS, ESIGN_STATUS_TONES, ESIGN_TASK_LABELS, esignProblemText } from "../../lib/esign.ts";
import { formatDate } from "../../lib/format.ts";
import { isExecutionPending } from "../../lib/labels.ts";
import { allOf, useResource, type Resource } from "../../lib/useResource.ts";
import { DismissButton, Modal } from "../Dialog.tsx";
import { Badge, Banner } from "../Feedback.tsx";
import { TextAreaField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { SendDocument, type Chosen } from "./EsignSend.tsx";

// E-signature (docs/architecture.md, E-signature). Send for signature prepares an execution-pending grant's documents
// as a packet, with each signer's boxes placed for that send, and sends it to whoever the grant waits for, the
// holder first; each signs inside Cap Table, signed in. The panel on the security page follows each envelope, checks it
// now and voids it. Once everyone has signed, Cap Table marks the grant executed with the signed copies.

const UNAVAILABLE = "Esign can't be reached right now, so nothing was sent. Try again in a few minutes.";

function Refusal({ error, title }: { error: unknown; title: string }) {
  if (error === undefined) return null;
  return <Banner kind="danger" title={title}>{esignProblemText(error, UNAVAILABLE)}</Banner>;
}

/**
 * Send for signature: a document, uploaded here, its boxes and signers on one screen, and any others that go with it
 * (`SendDocument`).
 */
export function SendForSignatureDialog({ security, onUploaded, onClose, onDone }: { security: api.SecurityDetail; onUploaded: () => void; onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void }) {
  const { orgId } = useWorkspace();
  // What was uploaded and saved in this dialog: the page's own lists reload later.
  const [uploaded, setUploaded] = useState<Chosen[]>([]);
  // Templates saved here, each with the one it replaced (archived, so no longer offered): they count only until the list
  // that was current (`since`) is read again, as someone else may have replaced or archived one meanwhile.
  const [saved, setSaved] = useState<{ template: api.EsignTemplate; replaced: string | null; since: api.EsignTemplateList | undefined }[]>([]);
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
  // As last loaded: a reload that fails after an invitation must not lose the documents added and their boxes.
  const lastHolder = useRef<api.StakeholderDetail>(undefined);
  if (stakeholder.data) lastHolder.current = stakeholder.data;
  // Nor may one after a template is saved.
  const lastTemplates = useRef<api.EsignTemplateList>(undefined);
  if (templates.data) lastTemplates.current = templates.data;
  const holder = stakeholder.data ?? lastHolder.current;
  const loaded = allOf(signers, { ...stakeholder, data: holder }, { ...templates, data: templates.data ?? lastTemplates.current }, planDocuments);
  if (!loaded.data) {
    return (
      <Modal title={`Send ${security.displayId} for signature`} onClose={onClose} footer={<DismissButton onClick={onClose}>Close</DismissButton>}>
        {loaded.error !== undefined
          ? <Refusal error={loaded.error} title="Couldn't load" />
          : <p className="text-sm text-muted-foreground" role="status">Loading the documents, templates and signers…</p>}
      </Modal>
    );
  }
  const listed = loaded.data[2];
  const unread = saved.filter((entry) => entry.since === listed);
  const active = [...listed.items.filter((template) => template.archivedAt === null), ...unread.map((entry) => entry.template)]
    .filter((template) => !unread.some((entry) => entry.replaced === template.id));
  const planPdfs = (planDocuments.data!.items as readonly api.Document[]).filter((document) => document.contentType === "application/pdf" && document.archivedAt === null);
  const documents = [
    ...security.documents.map((document) => ({ id: document.id, filename: document.filename, uploaded: false })),
    ...uploaded.map((document) => ({ ...document, uploaded: true })),
    ...planPdfs.map((document) => ({ id: document.id, filename: document.filename, uploaded: false })),
  ].filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index && !kept.includes(entry.id));
  return (
    <SendDocument
      security={security} signers={signers.data!} stakeholder={holder!} templates={active} reloadStakeholder={stakeholder.reload}
      documents={documents}
      onStored={(document) => {
        setUploaded((current) => [...current, document]);
        onUploaded();
      }}
      onTemplate={(template, keptFrom, replaced) => {
        setSaved((current) => [...current, { template, replaced, since: lastTemplates.current }]);
        templates.reload();
        if (keptFrom === null) return;
        setKept((current) => [...current, keptFrom]);
        onUploaded();
      }}
      onClose={onClose} onDone={onDone}
    />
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

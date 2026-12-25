import { useEffect, useRef, useState, type ReactNode } from "react";
import { UploadIcon } from "lucide-react";
import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { ApiRequestError, apiRequest, newIdempotencyKey } from "../../api/request.ts";
import { esignProblemText, violationCodes } from "../../lib/esign.ts";
import { formatDate } from "../../lib/format.ts";
import { settingsLinks, usePlatformAccount } from "../../lib/platform.ts";
import { DismissButton, Modal } from "../Dialog.tsx";
import { useStagedUpload } from "../DocumentUpload.tsx";
import { Banner } from "../Feedback.tsx";
import { FlowProblemBanner } from "../FlowParts.tsx";
import { DateField, SelectField, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { usePii } from "../Pii.tsx";
import { useToast } from "../Toast.tsx";
import { securityLinkIntent } from "./DocumentDialogs.tsx";
import { EsignEditorDialog, templateNameOf } from "./EsignBoxes.tsx";
import { InvitationsResult, InviteDialog, invitable } from "./InviteDialogs.tsx";

// Sending one document for signature (docs/architecture.md, E-signature): it is uploaded, its boxes are placed, and it is
// sent, from one screen. A missing box never blocks the send: Cap Table says what it means and asks first.

const UNAVAILABLE = "Esign can't be reached right now, so nothing was sent. Try again in a few minutes.";

export type Pending = "pending_holder" | "pending_company" | "pending_both";
type Parties = api.EsignPacket["parties"];

const WAITING: Record<Pending, Parties> = { pending_both: ["holder", "company"], pending_holder: ["holder"], pending_company: ["company"] };

/** Who signs, in order, the holder first. */
export function whoSigns(parties: Parties): string {
  if (parties.length > 1) return "The holder signs first, then the company signatory countersigns.";
  return parties[0] === "holder" ? "The holder signs." : "The company signatory signs.";
}
export const WHO_SIGNS: Record<Pending, string> = {
  pending_both: whoSigns(WAITING.pending_both), pending_holder: whoSigns(WAITING.pending_holder), pending_company: whoSigns(WAITING.pending_company),
};

/** Whose boxes a send leaves out, as the security doesn't wait for them; the editor offers both signers, for a template. */
export const LEFT_OUT: Record<Pending, string> = {
  pending_both: "",
  pending_holder: "The company signatory isn't asked this time: boxes placed for them are left out of this send, and kept only in a template.",
  pending_company: "The holder isn't asked this time: boxes placed for them are left out of this send, and kept only in a template.",
};

/** Whom the grant waited for when its packet was prepared, which may be after this page was read. */
const awaited = ({ waiting }: api.EsignPacket): Pending => (waiting.length > 1 ? "pending_both" : waiting[0] === "holder" ? "pending_holder" : "pending_company");

/** What the packet's missing boxes mean for the send, a sentence each; none when every signer has a signature and a date box. Anyone with a box of any kind is asked. */
export function missingBoxes(packet: api.EsignPacket, security: Pick<api.Security, "displayId">, signers: api.EsignSigners): string[] {
  const name = (party: Parties[number]) => (party === "holder" ? signers.holder.name : "The company signatory");
  if (packet.signaturePage) {
    return [`No box was placed for a signer. Cap Table adds a signature page at the end of the document, where ${packet.parties.length > 1 ? `${signers.holder.name} and the company signatory sign and date` : `${packet.parties[0] === "holder" ? signers.holder.name : "the company signatory"} signs and dates`} it.`];
  }
  const notes: string[] = [];
  for (const party of packet.waiting) {
    if (!packet.parties.includes(party)) notes.push(`${name(party)} has no box, so they won't be asked or e-mailed. ${security.displayId} is marked executed without them, once every box placed is filled in.`);
    else if (packet.summary[party].signatures === 0) notes.push(`${name(party)} has no signature box. They're still e-mailed to fill in their other boxes, but the document won't show their signature, and ${security.displayId} is marked executed without it.`);
    else if (packet.summary[party].dates === 0) notes.push(`${name(party)} has no date box. Cap Table still records the day they sign, but the document won't show it beside the signature.`);
  }
  return notes;
}

/** Asks before sending with boxes missing. */
export function ConfirmSend({ notes, busy, onBack, onSend }: { notes: readonly string[]; busy: boolean; onBack: () => void; onSend: () => void }) {
  return (
    <Modal title="Send with boxes missing?" onClose={onBack} dismissible={!busy} footer={
      <>
        <Button type="button" variant="outline" onClick={onBack} disabled={busy}>Go back</Button>
        <Button type="button" onClick={onSend} disabled={busy}>{busy ? "Sending…" : "Send anyway"}</Button>
      </>
    }>
      <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">{notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </Modal>
  );
}

/**
 * Who signs and by when: chosen already where there is one choice. `fields` draws the choices of those who sign, with a
 * warning about anyone never seen in Cap Table, where they sign.
 */
export function useSigners({ signers, stakeholder, onChange, onInvite }: { signers: api.EsignSigners; stakeholder: api.StakeholderDetail; onChange?: () => void; onInvite: () => void }) {
  const { today } = useWorkspace();
  const pii = usePii();
  const platform = usePlatformAccount();
  const people = settingsLinks(platform).find((link) => link.key === "users")?.href ?? null;
  const emails = signers.holder.emails;
  const [holderEmail, setHolderEmail] = useState(emails.length === 1 ? emails[0]!.email : "");
  const [signatoryId, setSignatoryId] = useState(signers.signatories.length === 1 ? signers.signatories[0]!.id : "");
  const [expiresOn, setExpiresOn] = useState(signers.defaultExpiresOn);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const change = (field: string, apply: () => void) => {
    apply();
    setErrors((current) => ({ ...current, [field]: undefined }));
    onChange?.();
  };
  const check = (parties: Parties): boolean => {
    const found: Record<string, string> = {};
    if (parties.includes("holder") && !holderEmail) found.email = "Choose the address the holder signs at.";
    if (parties.includes("company") && !signatoryId) found.signatory = "Choose who signs for the company.";
    if (!expiresOn) found.date = "Choose the sign-by date.";
    else if (expiresOn <= today) found.date = "The sign-by date must be after today.";
    else if (expiresOn > signers.latestExpiresOn) found.date = `Esign takes a sign-by date up to ${formatDate(signers.latestExpiresOn)}.`;
    setErrors(found);
    return Object.keys(found).length === 0;
  };
  const body = (parties: Parties) => ({
    ...(parties.includes("holder") ? { holderEmail } : {}),
    ...(parties.includes("company") ? { companySignatoryId: signatoryId } : {}),
    expiresOn,
  });
  const fields = (parties: Parties, busy: boolean, layout = "flex flex-col gap-4"): ReactNode => {
    const holderSigns = parties.includes("holder");
    const companySigns = parties.includes("company");
    // Signers sign inside Cap Table, signed in at the address they sign at: one never seen there may need inviting first.
    const address = emails.find((entry) => entry.email === holderEmail);
    const signatory = signers.signatories.find((entry) => entry.id === signatoryId);
    const unseen = [
      holderSigns && address && !address.member ? { who: signers.holder.name, email: address.email, holder: true } : null,
      companySigns && signatory && !signatory.member ? { who: signatory.name, email: signatory.email, holder: false } : null,
    ].filter((entry): entry is { who: string; email: string; holder: boolean } => entry !== null);
    return (
      <>
        <div className={layout}>
          {holderSigns ? (
            <SelectField
              label="Holder's e-mail"
              required
              value={holderEmail}
              onChange={(value) => change("email", () => setHolderEmail(value))}
              placeholder={emails.length ? `Choose ${signers.holder.name}'s address` : "The holder has no e-mail address"}
              options={emails.map((entry) => [entry.email, `${pii.email(entry.email)}${entry.member ? "" : " (never signed in)"}`] as const)}
              hint={`${signers.holder.name} signs in to Cap Table at this address.`}
              error={errors.email}
              disabled={busy}
            />
          ) : null}
          {companySigns ? (
            <SelectField
              label="Company signatory"
              required
              value={signatoryId}
              onChange={(value) => change("signatory", () => setSignatoryId(value))}
              placeholder={signers.signatories.length ? "Choose who signs for the company" : "No signatory has an e-mail address"}
              options={signers.signatories.map((entry) => [entry.id, `${entry.name}${entry.title ? `, ${entry.title}` : ""}${entry.member ? "" : " (never signed in)"}`] as const)}
              hint="From Company › Signatories; never the holder."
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
            onChange={(value) => change("date", () => setExpiresOn(value))}
            error={errors.date}
            disabled={busy}
          />
        </div>
        {unseen.length ? (
          <Banner kind="warn" title={unseen.length === 1 ? `${unseen[0]!.who} has never signed in to Cap Table` : "These signers have never signed in to Cap Table"}>
            <p>
              {unseen.map((entry) => `${entry.who} (${pii.email(entry.email)})`).join(" and ")} sign{unseen.length === 1 ? "s" : ""} in Cap Table, signed in at that address. Invite them before they're e-mailed, or they can't open the agreement.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {unseen.some((entry) => entry.holder) && invitable(stakeholder) ? <Button type="button" size="sm" variant="outline" onClick={onInvite} disabled={busy}>Invite to Cap Table</Button> : null}
              {unseen.some((entry) => !entry.holder)
                ? (people ? <Button asChild size="sm" variant="outline"><a href={people} target="_blank" rel="noreferrer">Invite on the platform's People page</a></Button> : <span>Invite the signatory on the platform's People page.</span>)
                : null}
            </div>
          </Banner>
        ) : null}
      </>
    );
  };
  return { check, body, fields };
}

export interface Chosen { id: string; filename: string }

/** Uploads a PDF to the security as soon as it is chosen, linked to it as its agreement. */
function UploadToSend({ security, onUploading, onStored }: { security: api.SecurityDetail; onUploading: (uploading: boolean) => void; onStored: (document: Chosen) => void }) {
  const intent = securityLinkIntent(security);
  const { input, staged, reading, refusal, flow, choose, discard } = useStagedUpload({
    kind: intent.defaultKind ?? "GRANT_AGREEMENT", link: { target: intent.target, role: intent.defaultRole, label: intent.label }, onChange: () => undefined,
    onStored: (document) => onStored({ id: document.id, filename: document.filename }),
  });
  const [notPdf, setNotPdf] = useState<string | null>(null);
  // Sent once by itself; after a problem, the banner's Retry sends it again.
  const sent = useRef<unknown>(null);
  useEffect(() => {
    if (flow.phase !== "review" || !staged || sent.current === staged) return;
    sent.current = staged;
    void flow.commit();
  }, [flow, staged]);
  const pick = (file: File) => {
    const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    setNotPdf(!pdf ? `${file.name} isn't a PDF: Esign signs PDFs only.` : file.size > api.ESIGN_MAX_PDF_BYTES ? `${file.name} is larger than 5 MB, the most Esign signs.` : null);
    if (pdf && file.size <= api.ESIGN_MAX_PDF_BYTES) void choose(file);
    else if (input.current) input.current.value = "";
  };
  const problem = notPdf ?? refusal;
  const working = reading || (staged !== null && !flow.problem);
  // Until its outcome is known, nothing else may be opened: the upload would take its place when it lands.
  const uploading = working || flow.unsettled;
  useEffect(() => { onUploading(uploading); }, [uploading]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed bg-muted/30 p-6 text-center"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file && staged === null && !reading) pick(file);
        }}>
        {staged ? <p className="text-sm [overflow-wrap:anywhere]">{staged.filename}</p> : null}
        {working ? <p className="text-sm text-muted-foreground" role="status">Uploading…</p> : staged ? (
          <>
            <FlowProblemBanner problem={flow.problem} onRetry={flow.phase === "edit" ? () => { sent.current = null; void flow.review(); } : () => void flow.commit()} onCheck={flow.canCheck ? () => void flow.check() : undefined} busy={flow.busy} />
            {!flow.unsettled ? <Button type="button" variant="ghost" size="sm" onClick={discard}>Choose another file</Button> : null}
          </>
        ) : (
          <>
            <Button asChild>
              <label className="cursor-pointer has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
                <UploadIcon aria-hidden="true" /> Upload document
                <input ref={input} type="file" className="sr-only" accept=".pdf,application/pdf" onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) pick(file);
                }} />
              </label>
            </Button>
            <p className="text-xs text-muted-foreground">Or drop it here. A PDF of at most 5 MB, kept with {security.displayId} and shown to {security.stakeholderName}.</p>
          </>
        )}
      </div>
      {problem ? <p className="text-sm text-destructive" role="alert">{problem}</p> : null}
    </div>
  );
}

/** Names the template the boxes just placed are kept as. */
function NameTemplate({ filename, note, onSave, onClose }: { filename: string; note: string; onSave: (name: string, idempotencyKey: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(templateNameOf(filename));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per name: trying again after an answer that got lost finds the template it made.
  const [key, setKey] = useState(newIdempotencyKey);
  const save = async () => {
    if (!name.trim()) {
      setProblem("Name the template.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await onSave(name.trim(), key);
    } catch (error) {
      setProblem(esignProblemText(error, "Esign can't be reached right now, so nothing was saved. Try again in a few minutes."));
      setBusy(false);
    }
  };
  return (
    <Modal title="Save these boxes as a template" onClose={onClose} dismissible={!busy} footer={
      <>
        <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>
        <Button type="button" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save template"}</Button>
      </>
    }>
      <p className="text-sm text-muted-foreground">{note}</p>
      <TextField label="Template name" value={name} onChange={(value) => { setName(value); setKey(newIdempotencyKey()); }} required />
      {problem ? <p className="text-sm text-destructive" role="alert">{problem}</p> : null}
    </Modal>
  );
}

/**
 * One document: upload it, or choose a template (the document it was made on, with its boxes) or a document attached
 * already. Each opens the same screen, where the boxes are placed or moved, the signers checked, and it is sent.
 */
export function SendDocument({ security, signers, stakeholder, templates, documents, reloadStakeholder, onStored, onTemplate, onSeveral, onClose, onDone }: {
  security: api.SecurityDetail; signers: api.EsignSigners; stakeholder: api.StakeholderDetail; templates: readonly api.EsignTemplate[];
  documents: readonly (Chosen & { uploaded: boolean })[]; reloadStakeholder: () => void;
  onStored: (document: Chosen) => void; onTemplate: (template: api.EsignTemplate, keptFrom: string | null) => void; onSeveral: () => void; onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void;
}) {
  const { orgId, href } = useWorkspace();
  const toast = useToast();
  // Whom it waits for: as the page had it, then as each packet prepared says.
  const [pending, setPending] = useState(security.executionStatus as Pending);
  const waiting = WAITING[pending];
  const [uploading, setUploading] = useState(false);
  const [template, setTemplate] = useState<api.EsignTemplate | null>(null);
  // The document sent: chosen, or a template's own, known once the editor has opened on it.
  const [document, setDocument] = useState<(Chosen & { otherHolder?: boolean }) | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [inviting, setInviting] = useState<true | api.StakeholderInvitations | null>(null);
  // What is about to be sent: asked about while boxes are missing, and kept after a send that failed, to try it again.
  const [ready, setReady] = useState<{ packet: api.EsignPacket; key: string; notes: string[]; body: api.SendForSignatureRequest; error?: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const people = useSigners({ signers, stakeholder, onInvite: () => setInviting(true) });

  const send = async (next: NonNullable<typeof ready>) => {
    setBusy(true);
    try {
      const envelope = await apiRequest(api.routes.sendForSignature, { params: { orgId }, body: next.body, idempotencyKey: next.key });
      toast({ message: `${security.displayId} sent for signature: each signer is e-mailed when it's their turn, and signs in Cap Table` });
      onDone(envelope);
    } catch (error) {
      setReady({ ...next, error });
    } finally {
      setBusy(false);
    }
  };

  /** Prepares the document as it is now, asks about missing boxes, and sends it. Answers what is still to fill in. */
  const prepareAndSend = async (entry: { templateId: string | null; sessionId?: string }): Promise<string | void> => {
    const packet = await apiRequest(api.routes.prepareEsignPacket, {
      params: { orgId }, body: { securityId: security.id, documents: [{ documentId: document!.id, ...entry }] }, idempotencyKey: newIdempotencyKey(),
    });
    const now = awaited(packet);
    if (now !== pending) {
      setPending(now);
      return `${security.displayId} changed since this opened, so nothing was sent. ${WHO_SIGNS[now]} Check the boxes and who signs, then send it again.`;
    }
    if (!people.check(packet.parties)) return "Fill in who signs and by when, above.";
    const next = { packet, key: newIdempotencyKey(), notes: missingBoxes(packet, security, signers), body: { packetId: packet.id, ...people.body(packet.parties) } };
    if (next.notes.length > 0) setReady(next);
    else await send(next);
  };

  const title = `Send ${security.displayId} for signature`;
  if (document === null && template === null) {
    const usable = templates.filter((entry) => entry.editable);
    return (
      <Modal title={title} onClose={onClose} footer={<DismissButton onClick={onClose}>Cancel</DismissButton>}>
        <UploadToSend security={security} onUploading={setUploading} onStored={(stored) => {
          onStored(stored);
          setDocument(stored);
        }} />
        {usable.length ? (
          <div className="flex flex-col items-start gap-1">
            <SelectField label="Or use a template" className="w-full" value="" placeholder="Choose a template" disabled={uploading}
              onChange={(id) => setTemplate(usable.find((entry) => entry.id === id) ?? null)}
              options={usable.map((entry) => [entry.id, `${entry.name} (${entry.pageCount} ${entry.pageCount === 1 ? "page" : "pages"})`] as const)} />
            <Button asChild variant="link" size="sm" className="h-auto p-0"><Link to={href("company#signing-templates")}>Manage templates</Link></Button>
          </div>
        ) : null}
        {documents.length ? (
          <SelectField label="Or a document already here" value="" placeholder="Choose a document" disabled={uploading}
            onChange={(id) => setDocument(documents.find((entry) => entry.id === id) ?? null)}
            options={documents.map((entry) => [entry.id, entry.filename] as const)} />
        ) : null}
        <div><Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onSeveral} disabled={uploading}>Send several documents together</Button></div>
      </Modal>
    );
  }

  const uploadedHere = template === null && documents.some((entry) => entry.uploaded && entry.id === document?.id);
  const back = () => {
    setDocument(null);
    setTemplate(null);
  };
  const codes = ready?.error === undefined ? [] : violationCodes(ready.error);
  // Withdrawn, changed since, or its key another request's: only a new send can go.
  const stale = codes.some((code) => ["ESIGN_ENVELOPE_CLOSED", "ESIGN_PACKET_NOT_OPEN", "ESIGN_PACKET_STALE"].includes(code)) || (ready?.error instanceof ApiRequestError && ready.error.reason === "idempotency_key_reused");
  const asides = (
    <>
      {ready && ready.error !== undefined ? (
        <Modal title="Not sent" onClose={() => setReady(null)} dismissible={!busy} footer={
          <>
            <Button type="button" variant="outline" onClick={() => setReady(null)} disabled={busy}>Go back</Button>
            {stale ? null : <Button type="button" onClick={() => void send(ready)} disabled={busy}>{busy ? "Sending…" : "Try again"}</Button>}
          </>
        }>
          <Banner kind="danger">{esignProblemText(ready.error, UNAVAILABLE)}</Banner>
        </Modal>
      ) : ready && ready.notes.length > 0 ? <ConfirmSend notes={ready.notes} busy={busy} onBack={() => setReady(null)} onSend={() => void send(ready)} /> : null}
      {naming !== null && document !== null ? (
        <NameTemplate filename={document.filename} note={uploadedHere
          ? `The file is kept only as this template, not in ${security.displayId}'s documents. Nothing is sent yet.`
          : "Use it for documents of the same form, with as many pages. Nothing is sent yet."} onClose={() => setNaming(null)} onSave={async (name, idempotencyKey) => {
          const saved = await apiRequest(api.routes.createEsignTemplate, {
            params: { orgId }, body: { sessionId: naming, name, ...(uploadedHere ? { onlyTemplate: true } : {}) }, idempotencyKey,
          });
          toast({ message: `Template ${saved.name} saved` });
          // Back to where the templates are listed, this one among them.
          onTemplate(saved, uploadedHere ? document.id : null);
          setNaming(null);
          back();
        }} />
      ) : null}
      {inviting === true ? <InviteDialog candidates={[stakeholder]} onClose={() => setInviting(null)} onDone={(result) => { reloadStakeholder(); setInviting(result); }} />
        : inviting !== null ? <InvitationsResult result={inviting} onClose={() => setInviting(null)} /> : null}
    </>
  );

  return (
    <>
      <EsignEditorDialog
        key={template?.id ?? document?.id}
        title={title}
        description={template
          ? <>The boxes of {template.name} are in place{document ? <> on {document.filename}</> : null}: send it as it is, or move them for this send. The template isn't changed. {WHO_SIGNS[pending]} {LEFT_OUT[pending]}</>
          : <>Drag a signature and a date box onto {document?.filename} for each signer. {WHO_SIGNS[pending]} {LEFT_OUT[pending]}</>}
        openSession={(idempotencyKey) => apiRequest(api.routes.openEsignEditor, {
          params: { orgId }, body: { ...(template ? { templateId: template.id } : { documentId: document!.id }), securityId: security.id }, idempotencyKey,
        })}
        onOpened={(opened) => { if (template && opened.document) setDocument(opened.document); }}
        above={(saving) => (
          <>
            {people.fields(waiting, saving || busy, "grid items-start gap-4 sm:grid-cols-3")}
            {document?.otherHolder ? (
              <Banner kind="warn" title="This document was filed with another holder">
                {signers.holder.name} will see all of <span className="[overflow-wrap:anywhere]">{document.filename}</span>. If it names the other holder or has their terms, go back and upload {signers.holder.name}'s own document.
              </Banner>
            ) : null}
          </>
        )}
        draft
        saveLabel="Send"
        savingLabel="Sending…"
        onSaved={(sessionId) => prepareAndSend({ templateId: null, sessionId })}
        secondary={{ label: "Save template", onSaved: async (sessionId) => { setNaming(sessionId); } }}
        onBack={back}
        onClose={onClose}
      />
      {asides}
    </>
  );
}

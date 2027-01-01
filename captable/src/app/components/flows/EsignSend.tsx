import { useEffect, useRef, useState, type ReactNode } from "react";
import { FileTextIcon, PlusIcon, UploadIcon } from "lucide-react";
import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { ApiRequestError, apiRequest, newIdempotencyKey } from "../../api/request.ts";
import { esignProblemText, violationCodes } from "../../lib/esign.ts";
import { formatDate } from "../../lib/format.ts";
import { settingsLinks, usePlatformAccount } from "../../lib/platform.ts";
import { DismissButton, Modal } from "../Dialog.tsx";
import { useStagedUpload } from "../DocumentUpload.tsx";
import { Badge, Banner } from "../Feedback.tsx";
import { FlowProblemBanner } from "../FlowParts.tsx";
import { DateField, SelectField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { usePii } from "../Pii.tsx";
import { useToast } from "../Toast.tsx";
import { securityLinkIntent } from "./DocumentDialogs.tsx";
import { EsignEditorDialog, freeTemplateName, SaveTemplateDialog, templateNameOf } from "./EsignBoxes.tsx";
import { InvitationsResult, InviteDialog, invitable } from "./InviteDialogs.tsx";

// Sending for signature (docs/architecture.md, E-signature): a document is uploaded, its boxes are placed, and it is sent,
// from one screen, alone or with others added the same way. A missing box never blocks the send: Cap Table says what it means and asks first.

const UNAVAILABLE = "Esign can't be reached right now, so nothing was sent. Try again in a few minutes.";

type Pending = "pending_holder" | "pending_company" | "pending_both";
type Parties = api.EsignPacket["parties"];

const WAITING: Record<Pending, Parties> = { pending_both: ["holder", "company"], pending_holder: ["holder"], pending_company: ["company"] };

/** Who signs, in order, the holder first. */
function whoSigns(parties: Parties): string {
  if (parties.length > 1) return "The holder signs first, then the company signatory countersigns.";
  return parties[0] === "holder" ? "The holder signs." : "The company signatory signs.";
}
const WHO_SIGNS: Record<Pending, string> = {
  pending_both: whoSigns(WAITING.pending_both), pending_holder: whoSigns(WAITING.pending_holder), pending_company: whoSigns(WAITING.pending_company),
};

/** Whose boxes a send leaves out, as the security doesn't wait for them; the editor offers both signers, for a template. */
const LEFT_OUT: Record<Pending, string> = {
  pending_both: "",
  pending_holder: "The company signatory isn't asked this time: boxes placed for them are left out of this send, and kept only in a template.",
  pending_company: "The holder isn't asked this time: boxes placed for them are left out of this send, and kept only in a template.",
};

/** Whom the grant waited for when its packet was prepared, which may be after this page was read. */
const awaited = ({ waiting }: api.EsignPacket): Pending => (waiting.length > 1 ? "pending_both" : waiting[0] === "holder" ? "pending_holder" : "pending_company");

/** A box a signer is missing: on which document (`id`; "" for all of several), whose, which, and what sending without it means. */
interface MissingBox { id: string; on: string; who: string; missing: string; means: string }

/**
 * The packet's missing boxes; none when each signer has a signature box, and a date box on every document they sign.
 * Anyone with a box of any kind is asked.
 */
function missingBoxes(packet: api.EsignPacket, security: Pick<api.Security, "displayId">, signers: api.EsignSigners): MissingBox[] {
  const name = (party: Parties[number]) => (party === "holder" ? signers.holder.name : "Company signatory");
  const several = packet.documents.length > 1;
  const all = several ? "All documents" : packet.documents[0]?.filename ?? "Document";
  // One document is asked about once, so what holds for all of them is its own.
  const every = several ? "" : packet.documents[0]?.documentId ?? "";
  if (packet.signaturePage) {
    return packet.parties.map((party) => ({
      id: every, on: all, who: name(party), missing: "No boxes",
      means: `Cap Table adds a signature page at the end of the ${several ? "last document" : "document"}, to sign and date.`,
    }));
  }
  const notes: MissingBox[] = [];
  for (const party of packet.waiting) {
    const who = name(party);
    if (!packet.parties.includes(party)) {
      notes.push({ id: every, on: all, who, missing: "No boxes", means: `They won't be asked or e-mailed. ${security.displayId} is marked executed without them, once every box placed is filled in.` });
      continue;
    }
    if (packet.summary[party].signatures === 0) {
      notes.push({ id: every, on: all, who, missing: "No signature box", means: `They're still e-mailed to fill in their other boxes, but their signature won't show, and ${security.displayId} is marked executed without it.` });
      continue;
    }
    for (const { documentId: id, filename, summary } of packet.documents) {
      const has = summary[party];
      if (has.signatures === 0 && has.dates + has.titles + has.texts > 0) notes.push({ id, on: filename, who, missing: "No signature box", means: "Their signature won't show on that document, only their other boxes." });
      if (has.signatures > 0 && has.dates === 0) notes.push({ id, on: filename, who, missing: "No date box", means: "Cap Table still records the day they sign, but the document won't show it." });
    }
  }
  // By document, in the order listed, not by signer.
  const order = ["", ...packet.documents.map((entry) => entry.documentId)];
  return notes.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** Asks before sending with boxes missing: who misses what on each document, then what each means, said once. */
function ConfirmSend({ notes, busy, onBack, onSend }: { notes: readonly MissingBox[]; busy: boolean; onBack: () => void; onSend: () => void }) {
  // By document, not by name: two may have the same file name.
  const documents = new Map(notes.map((note) => [note.id, note.on]));
  const meanings = notes.filter((note, index) => notes.findIndex((other) => other.missing === note.missing && other.means === note.means) === index);
  return (
    <Modal title="Send with boxes missing?" onClose={onBack} dismissible={!busy} footer={
      <>
        <Button type="button" variant="outline" onClick={onBack} disabled={busy}>Go back</Button>
        <Button type="button" onClick={onSend} disabled={busy}>{busy ? "Sending…" : "Send anyway"}</Button>
      </>
    }>
      <div className="flex flex-col gap-4 text-sm [overflow-wrap:anywhere]">
        {[...documents].map(([id, on]) => (
          <section key={id} aria-label={on} className="rounded-lg border">
            <h3 className="border-b px-3 py-2 font-semibold">{on}</h3>
            <ul className="flex flex-col gap-2 px-3 py-2.5">
              {notes.filter((note) => note.id === id).map((note) => (
                <li key={`${note.who} ${note.missing}`} className="flex items-center justify-between gap-3">
                  <span>{note.who}</span> <Badge tone="amber">{note.missing}</Badge>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className="flex flex-col gap-1 text-muted-foreground">
          {meanings.map((note) => <p key={note.missing + note.means}><b className="font-medium text-foreground">{note.missing}:</b> {note.means}</p>)}
        </div>
      </div>
    </Modal>
  );
}

/**
 * Who signs and by when: chosen already where there is one choice. `fields` draws the choices of those who sign, with a
 * warning about anyone never seen in Cap Table, where they sign.
 */
function useSigners({ signers, stakeholder, onInvite }: { signers: api.EsignSigners; stakeholder: api.StakeholderDetail; onInvite: () => void }) {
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
                ? (people ? <Button asChild size="sm" variant="outline"><a href={people}>Invite on the platform's People page</a></Button> : <span>Invite the signatory on the platform's People page.</span>)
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
/** A document that goes with the send, and the session that placed its boxes. */
interface Boxed extends Chosen { sessionId: string; otherHolder?: boolean; boxed?: boolean }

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

/**
 * The files to send, in the order they were added, with a plus sign to add one: upload it, or choose a template (the
 * document it was made on, with its boxes) or a document attached already. Each opens in the editor, where its boxes are
 * placed or moved and the signers checked, then joins the list. Send sends them all: a security has one agreement out at
 * a time, which executes it once signed, so all its documents go together.
 */
export function SendDocument({ security, signers, stakeholder, templates, documents, reloadStakeholder, onStored, onTemplate, onClose, onDone }: {
  security: api.SecurityDetail; signers: api.EsignSigners; stakeholder: api.StakeholderDetail; templates: readonly api.EsignTemplate[];
  documents: readonly (Chosen & { uploaded: boolean })[]; reloadStakeholder: () => void;
  onStored: (document: Chosen) => void; onTemplate: (template: api.EsignTemplate, keptFrom: string | null, replaced: string | null) => void; onClose: () => void; onDone: (envelope: api.EsignEnvelope) => void;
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
  // The documents that already go with this send, with the session that placed each one's boxes.
  const [others, setOthers] = useState<Boxed[]>([]);
  // The one of them whose boxes are open again, to change.
  const [editing, setEditing] = useState<Boxed | null>(null);
  // Choosing the next file, from the plus sign until its boxes are placed.
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // What is about to be sent: asked about while boxes are missing, and kept after a send that failed, to try it again.
  const [ready, setReady] = useState<{
    packet: api.EsignPacket; key: string; notes: MissingBox[]; body: api.SendForSignatureRequest; error?: unknown;
  } | null>(null);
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

  /** Sends, or asks first while boxes are missing. */
  const proceed = async (next: NonNullable<typeof ready>) => {
    if (next.notes.length > 0) setReady(next);
    else await send(next);
  };

  const preparePacket = (going: readonly Boxed[]) => apiRequest(api.routes.prepareEsignPacket, {
    params: { orgId },
    body: { securityId: security.id, documents: going.map((entry) => ({ documentId: entry.id, templateId: null, sessionId: entry.sessionId })) },
    idempotencyKey: newIdempotencyKey(),
  });

  /** What to fill in, or that the grant waits for someone else than this showed; null when neither. */
  const whoIsWrong = (packet: api.EsignPacket, next: "add" | "send"): string | null => {
    const now = awaited(packet);
    if (now !== pending) {
      setPending(now);
      return `${security.displayId} changed since this opened, so nothing was sent. ${WHO_SIGNS[now]} Check the boxes and who signs, then ${next} it again.`;
    }
    return people.check(packet.parties) ? null : next === "add" ? "Fill in who signs and by when, above." : "Fill in who signs and by when.";
  };

  /** Prepares the files as they are now, asks about missing boxes, and sends them. Answers what is still to fill in. */
  const prepareAndSend = async (): Promise<string | void> => {
    const packet = await preparePacket(others);
    const wrong = whoIsWrong(packet, "send");
    if (wrong) return wrong;
    await proceed({ packet, key: newIdempotencyKey(), notes: missingBoxes(packet, security, signers), body: { packetId: packet.id, ...people.body(packet.parties) } });
  };

  const sendAll = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setProblem(await prepareAndSend() ?? null);
    } catch (error) {
      setProblem(esignProblemText(error, UNAVAILABLE));
    } finally {
      setBusy(false);
    }
  };

  const title = `Send ${security.displayId} for signature`;
  const uploadedHere = template === null && documents.some((entry) => entry.uploaded && entry.id === document?.id);
  const back = () => {
    setDocument(null);
    setTemplate(null);
    setEditing(null);
  };
  /** Back to the files. */
  const toFiles = () => {
    back();
    setPicking(false);
  };
  /**
   * Adds the document with its boxes to the files, or keeps the boxes changed on one of them, once Cap Table takes them: a
   * refusal leaves the editor open. Only that document is asked about, so that one whose boxes are too old doesn't stop
   * another's from being placed again; but one that makes the files too much together is refused now, not at Send, and
   * who signs is asked of the files together.
   */
  const keepBoxes = async (entry: Boxed): Promise<string | void> => {
    if (!editing && others.some((other) => other.id === entry.id)) return `${entry.filename} already goes with this send: go back and choose another document.`;
    const packet = await preparePacket([entry]);
    const kept = { ...entry, boxed: !packet.signaturePage };
    // Who signs is asked of the files together, as Send asks it: alone, a file with no boxes gets a page everyone signs.
    let together = packet;
    if (!editing && others.length > 0) {
      try {
        together = await preparePacket([...others, kept]);
      } catch (error) {
        if (violationCodes(error).some((code) => code === "ESIGN_PACKET_TOO_LARGE" || code === "ESIGN_BOXES_INVALID")) throw error;
      }
    }
    // Who signs is on the same screen, so it is asked for there rather than at Send.
    const wrong = editing ? null : whoIsWrong(together, "add");
    if (wrong) return wrong;
    setOthers((current) => (editing ? current.map((other) => (other.id === entry.id ? kept : other)) : [...current, kept]));
    setProblem(null);
    toFiles();
  };
  const codes = ready?.error === undefined ? [] : violationCodes(ready.error);
  // Withdrawn, changed since, or its key another request's: only a new send can go.
  const stale = codes.some((code) => ["ESIGN_ENVELOPE_CLOSED", "ESIGN_PACKET_NOT_OPEN", "ESIGN_PACKET_STALE"].includes(code)) || (ready?.error instanceof ApiRequestError && ready.error.reason === "idempotency_key_reused");
  /** Leaves a send that failed: the files say why, with who signs and by when to change. */
  const leaveFailed = () => {
    setProblem(esignProblemText(ready?.error, UNAVAILABLE));
    setReady(null);
  };
  const asides = (
    <>
      {ready && ready.error !== undefined ? (
        <Modal title="Not sent" onClose={leaveFailed} dismissible={!busy} footer={
          <>
            <Button type="button" variant="outline" onClick={leaveFailed} disabled={busy}>Go back</Button>
            {stale ? null : <Button type="button" onClick={() => void send(ready)} disabled={busy}>{busy ? "Sending…" : "Try again"}</Button>}
          </>
        }>
          <Banner kind="danger">{esignProblemText(ready.error, UNAVAILABLE)}</Banner>
        </Modal>
      ) : ready && ready.notes.length > 0 ? <ConfirmSend notes={ready.notes} busy={busy} onBack={() => setReady(null)} onSend={() => void send(ready)} /> : null}
      {naming !== null && document !== null ? (
        <SaveTemplateDialog
          sessionId={naming} from={template ?? undefined} onlyTemplate={uploadedHere}
          initialName={template ? freeTemplateName(template.name, templates) : templateNameOf(document.filename)}
          note={uploadedHere
            ? `The file is kept only as this template, not in ${security.displayId}'s documents. Nothing is sent yet.`
            : "Sending the template opens this document with its boxes in place. Nothing is sent yet."}
          onClose={() => setNaming(null)}
          onSaved={(saved, replaced) => {
            toast({ message: `Template ${saved.name} saved` });
            // Back to where the templates are listed, this one among them.
            onTemplate(saved, uploadedHere ? document.id : null, replaced);
            setNaming(null);
            back();
          }}
        />
      ) : null}
      {inviting === true ? <InviteDialog candidates={[stakeholder]} onClose={() => setInviting(null)} onDone={(result) => { reloadStakeholder(); setInviting(result); }} />
        : inviting !== null ? <InvitationsResult result={inviting} onClose={() => setInviting(null)} /> : null}
    </>
  );

  if (document === null && template === null && !picking) {
    const room = others.length < api.ESIGN_MAX_PACKET_DOCUMENTS;
    return (
      <>
        <Modal title={title} onClose={onClose} dismissible={!busy} footer={
          <>
            <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>
            <Button type="button" onClick={() => void sendAll()} disabled={busy || others.length === 0}>{busy ? "Sending…" : "Send"}</Button>
          </>
        }>
          <p className="text-sm text-muted-foreground">Add every file to sign now. They go together as one agreement, and once it is signed, no more can be sent for {security.displayId}.</p>
          {others.length ? (
            <ol aria-label="Files to send" className="flex flex-col gap-2">
              {others.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
                  <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{entry.filename}{entry.boxed ? null : <span className="text-muted-foreground"> · no boxes</span>}</span>
                  <Button type="button" variant="ghost" size="sm" aria-label={`Edit ${entry.filename}`} disabled={busy} onClick={() => { setEditing(entry); setDocument(entry); }}>Edit</Button>
                  <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${entry.filename}`} disabled={busy}
                    onClick={() => { setProblem(null); setOthers((current) => current.filter((other) => other.id !== entry.id)); }}>Remove</Button>
                </li>
              ))}
            </ol>
          ) : null}
          {room ? (
            <Button type="button" variant="outline" className={`w-full flex-col gap-1 border-dashed text-muted-foreground ${others.length ? "h-16" : "h-32"}`} disabled={busy} onClick={() => { setProblem(null); setPicking(true); }}>
              <PlusIcon aria-hidden="true" className="size-6" />
              {others.length ? "Add another file" : "Add a file"}
            </Button>
          ) : <p className="text-sm text-muted-foreground">At most {api.ESIGN_MAX_PACKET_DOCUMENTS} files go together.</p>}
          {problem ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-destructive" role="alert">{problem}</p>
              {people.fields(waiting, busy)}
            </div>
          ) : null}
        </Modal>
        {asides}
      </>
    );
  }

  if (document === null && template === null) {
    const usable = templates.filter((entry) => entry.editable);
    const choices = documents.filter((entry) => !others.some((other) => other.id === entry.id));
    return (
      <>
        <Modal title={title} onClose={others.length ? toFiles : onClose} footer={<Button type="button" variant="outline" onClick={toFiles} disabled={uploading}>Back</Button>}>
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
          {choices.length ? (
            <SelectField label="Or a document already here" value="" placeholder="Choose a document" disabled={uploading}
              onChange={(id) => setDocument(choices.find((entry) => entry.id === id) ?? null)}
              options={choices.map((entry) => [entry.id, entry.filename] as const)} />
          ) : null}
        </Modal>
        {asides}
      </>
    );
  }

  return (
    <>
      <EsignEditorDialog
        key={template?.id ?? document?.id}
        title={title}
        description={editing
          ? <>Move, add or remove boxes on {editing.filename}. Nothing is sent yet. {WHO_SIGNS[pending]} {LEFT_OUT[pending]}</>
          : template
          ? <>The boxes of {template.name} are in place{document ? <> on {document.filename}</> : null}: add it as it is, or move them for this send. The template changes only if you save it. {WHO_SIGNS[pending]} {LEFT_OUT[pending]}</>
          : <>Drag a signature and a date box onto {document?.filename} for each signer. {WHO_SIGNS[pending]} {LEFT_OUT[pending]}</>}
        openSession={(idempotencyKey) => apiRequest(api.routes.openEsignEditor, {
          params: { orgId }, body: { ...(template ? { templateId: template.id } : { documentId: document!.id }), securityId: security.id, ...(editing ? { sessionId: editing.sessionId } : {}) }, idempotencyKey,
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
        saveLabel={editing ? "Save boxes" : "Add file"}
        savingLabel={editing ? "Saving…" : "Adding…"}
        onSaved={(sessionId) => keepBoxes({ ...document!, sessionId })}
        secondary={editing ? undefined : { label: "Save template", onSaved: async (sessionId) => { setNaming(sessionId); } }}
        onBack={editing ? toFiles : back}
        onClose={others.length ? toFiles : onClose}
      />
      {asides}
    </>
  );
}

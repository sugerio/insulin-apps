import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { ApiRequestError, apiRequest, newIdempotencyKey } from "../../api/request.ts";
import { esignProblemText, violationCodes } from "../../lib/esign.ts";
import { useResource } from "../../lib/useResource.ts";
import { WriteButton } from "../Actions.tsx";
import { DataTable } from "../DataTable.tsx";
import { DismissButton, Modal } from "../Dialog.tsx";
import { Badge, Banner, Pending } from "../Feedback.tsx";
import { CheckLine, SelectField, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { Card } from "../Page.tsx";
import { useToast } from "../Toast.tsx";

// Signing templates (docs/architecture.md, E-signature): Esign's editor framed in a dialog, where someone who records
// changes places each signer's signature, date, title and text boxes on a PDF, and the pre-filled boxes Cap Table fills
// from the grant; and the company's templates that keep them for PDFs of the same form. The page CSP lets Cap Table
// frame Esign only while the company's connection is on.

/** A refused request in words, with Esign or Cap Table out of reach in words that say nothing was kept. */
const problemText = (error: unknown) => esignProblemText(error, "Esign can't be reached right now, so nothing was saved. Try again in a few minutes.");

interface OriginApi {
  from(value: unknown): { isSameOrigin(other: unknown): boolean };
}

/**
 * Whether a message came from Esign's origin: compared as origins, never as text, and never an opaque "null" origin.
 * The browser's Origin API where it has one; parsed URLs elsewhere (Firefox).
 */
export function fromOrigin(event: MessageEvent, trusted: string): boolean {
  const Origin = (globalThis as { Origin?: OriginApi }).Origin;
  try {
    if (Origin) {
      let sender;
      try {
        sender = Origin.from(event);
      } catch {
        // A MessageEvent made in code (a test) has only its origin string.
        sender = Origin.from(event.origin);
      }
      return sender.isSameOrigin(Origin.from(trusted));
    }
    const origin = new URL(event.origin).origin;
    return origin !== "null" && origin === new URL(trusted).origin;
  } catch {
    return false;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** "1 signature, 1 date" for one party's boxes. */
export function boxesText(count: api.EsignBoxSummary["holder"]): string {
  const parts = [
    count.signatures ? `${count.signatures} signature${count.signatures === 1 ? "" : "s"}` : null,
    count.dates ? `${count.dates} date${count.dates === 1 ? "" : "s"}` : null,
    count.titles ? `${count.titles} title${count.titles === 1 ? "" : "s"}` : null,
    count.texts ? `${count.texts} text${count.texts === 1 ? "" : "s"}` : null,
  ].filter((part): part is string => part !== null);
  return parts.length ? parts.join(", ") : "no boxes";
}

const PREFILL_LABELS = new Map<string, string>(api.ESIGN_PREFILLS.map((prefill) => [prefill.name, prefill.label]));

/** Holder: …; company signatory: …; and the values Cap Table fills from the grant, when there are any. */
function summaryText(summary: api.EsignBoxSummary): string {
  const filled = summary.prefill.map((name) => PREFILL_LABELS.get(name) ?? name);
  return `Holder: ${boxesText(summary.holder)} · Company signatory: ${boxesText(summary.company)}${filled.length ? ` · Filled from the grant: ${filled.join(", ")}` : ""}`;
}

/**
 * Esign's editor in a dialog: the session opens as the dialog does, the page frames it, and Save asks the editor to
 * save (`esign.editor.save`). Once Esign says it saved, `onSaved` keeps the boxes in Cap Table, which reads them from
 * Esign, never from a message. Messages count only from the frame, at Esign's origin.
 */
export function EsignEditorDialog({ title, description, openSession, onOpened, saveLabel, savingLabel = "Keeping the boxes…", secondary, draft = false, validate, onSaved, onBack, onClose, above, children }: {
  title: string;
  description: ReactNode;
  openSession: (idempotencyKey: string) => Promise<api.EsignEditorSession>;
  /** Told of the session once it is open, only while this dialog is still on screen. */
  onOpened?: (session: api.EsignEditorSession) => void;
  saveLabel: string;
  /** What the button says while `onSaved` runs. */
  savingLabel?: string;
  /** Another button that saves in Esign first, then does something else with the boxes. */
  secondary?: { label: string; onSaved: (sessionId: string) => Promise<string | void> };
  /**
   * Saves an Esign draft, which needs no box for every role: Cap Table decides what a
   * missing one means when it reads the boxes, and a refusal leaves the editor open to put them right. Never for boxes Esign itself sends from.
   */
  draft?: boolean;
  /** Checks the dialog's own fields before the editor saves; a message refuses. */
  validate?: () => string | null;
  /** Uses the boxes saved; a message it answers says what is still to do, and the editor stays open. */
  onSaved: (sessionId: string) => Promise<string | void>;
  onBack?: () => void;
  onClose: () => void;
  /** Shown over the editor; `busy` from a save until its boxes are used, when nothing there may change. */
  above?: (busy: boolean) => ReactNode;
  children?: ReactNode;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [session, setSession] = useState<api.EsignEditorSession | null>(null);
  const [opening, setOpening] = useState<unknown>(undefined);
  const [ready, setReady] = useState(false);
  const flags = useRef(false);
  const pending = useRef<string | null>(null);
  const [using, setUsing] = useState<"primary" | "secondary">("primary");
  const [phase, setPhase] = useState<"idle" | "saving" | "keeping">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const keepRef = useRef<() => Promise<void>>(async () => undefined);

  // One session per dialog, opened as it opens: its key makes a retried open answer the same one.
  useEffect(() => {
    let live = true;
    openSession(key).then((opened) => {
      if (!live) return;
      setSession(opened);
      onOpened?.(opened);
    }, (error: unknown) => { if (live) setOpening(error); });
    return () => { live = false; };
    // The session opens once, as the dialog does, whatever the parent passes later.
  }, [key]);

  keepRef.current = async () => {
    if (!session) return;
    setPhase("keeping");
    try {
      const left = await (using === "secondary" && secondary ? secondary.onSaved : onSaved)(session.sessionId);
      if (typeof left === "string") setProblem(left);
      setPhase("idle");
    } catch (error) {
      setProblem(problemText(error));
      setPhase("idle");
    }
  };

  useEffect(() => {
    if (!session) return;
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || !fromOrigin(event, session.origin) || !isRecord(event.data)) return;
      const data = event.data;
      if (data.type === "esign.editor.ready") setReady(true);
      else if (data.type === "esign.editor.features" && data.flags === true) flags.current = true;
      else if (data.type === "esign.editor.saved" && pending.current !== null && data.requestId === pending.current) {
        pending.current = null;
        void keepRef.current();
      } else if (data.type === "esign.editor.save-error" && pending.current !== null && data.requestId === pending.current) {
        pending.current = null;
        setPhase("idle");
        // The editor showed it already; otherwise say it here.
        if (data.shown !== true) setProblem(typeof data.message === "string" ? data.message : "Esign couldn't save the boxes.");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [session]);

  const save = (as: "primary" | "secondary") => {
    setProblem(null);
    setUsing(as);
    const invalid = as === "primary" ? validate?.() ?? null : null;
    if (invalid) {
      setProblem(invalid);
      return;
    }
    if (!session || !frame.current?.contentWindow) return;
    const requestId = newIdempotencyKey().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
    pending.current = requestId;
    setPhase("saving");
    frame.current.contentWindow.postMessage({ type: "esign.editor.save", requestId, ...(draft ? { draft: true } : {}), ...(flags.current ? { flags: true } : {}) }, session.origin);
  };

  const busy = phase !== "idle";
  const footer = (
    <>
      {onBack ? <Button type="button" variant="outline" onClick={onBack} disabled={busy}>Back</Button> : <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>}
      {secondary ? <Button type="button" variant="outline" onClick={() => save("secondary")} disabled={!ready || busy}>{secondary.label}</Button> : null}
      <Button type="button" onClick={() => save("primary")} disabled={!ready || busy}>{using === "secondary" || phase === "idle" ? saveLabel : phase === "saving" ? "Saving in Esign…" : savingLabel}</Button>
    </>
  );
  return (
    <Modal title={title} onClose={onClose} footer={footer} dismissible={!busy} className="sm:max-w-5xl">
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p>
      {above?.(busy)}
      {opening !== undefined ? <Banner kind="danger" title="Esign's editor didn't open">{problemText(opening)}</Banner> : null}
      {session ? (
        // Esign checks who frames its editor: the session is bound to Cap Table's origin, which the frame's request
        // names (strict-origin: some browsers report the framing page only through the referrer).
        <iframe ref={frame} title="Esign's box editor" src={session.url} referrerPolicy="strict-origin" className="min-h-[60dvh] w-full shrink-0 rounded-md border" />
      ) : opening === undefined ? <p className="text-sm text-muted-foreground" role="status">Opening Esign's editor…</p> : null}
      {session && !ready ? <p className="text-xs text-muted-foreground">If the editor stays blank, reload this page: Cap Table frames Esign only once e-signature is on.</p> : null}
      {children}
      {problem ? <p className="text-sm text-destructive" role="alert">{problem}</p> : null}
    </Modal>
  );
}

/** The name suggested for a template made on a file: 120 characters at most, less the half of an emoji a cut can leave. */
export const templateNameOf = (filename: string) => filename.replace(/\.pdf$/i, "").trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, "") || "Signing template";

/** `name`, or with the first number no template in `templates` has: "Notice of grant (2)". At most 120 characters. */
export function freeTemplateName(name: string, templates: readonly Pick<api.EsignTemplate, "name">[]): string {
  const used = new Set(templates.map((template) => api.templateNameKey(template.name)));
  if (!used.has(api.templateNameKey(name))) return name;
  const base = name.trim().replace(/ \(\d+\)$/, "");
  for (let number = 2; ; number++) {
    const suffix = ` (${number})`;
    const free = `${base.slice(0, 120 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}${suffix}`;
    if (!used.has(api.templateNameKey(free))) return free;
  }
}

/** Whether a save was refused for the name, or because the template it replaces, or the name, changed meanwhile. */
const nameRefused = (error: unknown) => violationCodes(error).includes("ESIGN_TEMPLATE_NAME_TAKEN") || (error instanceof ApiRequestError && error.status === 409);

/** The template in use that has `name` as Cap Table has it now, and a name still free. */
async function nameHolder(orgId: string, name: string): Promise<{ taken: api.EsignTemplate | null; free: string }> {
  const { items } = await apiRequest(api.routes.listEsignTemplates, { params: { orgId }, query: {} });
  return { taken: items.find((template) => api.templateNameKey(template.name) === api.templateNameKey(name)) ?? null, free: freeTemplateName(name, items) };
}

/**
 * Keeps the boxes a session saved as a template: a new one, or in place of the one with its name, which is archived.
 * `from` is the template the boxes started as, updated unless the person says otherwise; `taken` a template already
 * known to have the name. Nothing is replaced unasked: a name taken is refused, and the dialog says by whom.
 */
export function SaveTemplateDialog({ sessionId, initialName, note, from, taken: known, onlyTemplate = false, onSaved, onClose }: {
  sessionId: string; initialName: string; note: string; from?: api.EsignTemplate; taken?: api.EsignTemplate; onlyTemplate?: boolean;
  onSaved: (template: api.EsignTemplate, replaced: string | null) => void; onClose: () => void;
}) {
  const { orgId, format } = useWorkspace();
  const [as, setAs] = useState<"update" | "new">(from ? "update" : "new");
  const [name, setName] = useState(initialName);
  const [taken, setTaken] = useState(known ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per save asked for: trying again after an answer that got lost finds the template it made.
  const keys = useRef(new Map<string, string>());
  const updating = from !== undefined && as === "update";
  const save = async (replace: api.EsignTemplate | null) => {
    const wanted = replace?.name ?? name.trim();
    if (!wanted) {
      setProblem("Name the template.");
      return;
    }
    const body = { sessionId, name: wanted, ...(onlyTemplate ? { onlyTemplate: true } : {}), ...(replace ? { replace: { id: replace.id, version: replace.version } } : {}) };
    const request = JSON.stringify(body);
    const key = keys.current.get(request) ?? newIdempotencyKey();
    keys.current.set(request, key);
    setBusy(true);
    setProblem(null);
    try {
      onSaved(await apiRequest(api.routes.createEsignTemplate, { params: { orgId }, body, idempotencyKey: key }), replace?.id ?? null);
    } catch (error) {
      const holder = nameRefused(error) ? await nameHolder(orgId, wanted).catch(() => null) : null;
      if (holder) {
        setTaken(holder.taken);
        setName(holder.free);
        setAs("new");
      }
      if (!holder?.taken) setProblem(holder && replace ? `${replace.name} was renamed or archived meanwhile: save the boxes as a new template.` : problemText(error));
      setBusy(false);
    }
  };
  return (
    <Modal title="Save these boxes as a template" onClose={onClose} dismissible={!busy} footer={
      <>
        <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>
        {taken && !updating ? <Button type="button" variant="outline" onClick={() => void save(taken)} disabled={busy}>Replace it</Button> : null}
        <Button type="button" onClick={() => void save(updating ? from : null)} disabled={busy}>{busy ? "Saving…" : updating ? "Update template" : "Save template"}</Button>
      </>
    }>
      {taken && !updating ? (
        <Banner kind="warn" title={<span className="[overflow-wrap:anywhere]">There is already a template named {taken.name}</span>}>
          {taken.updatedBy} last updated it on {format.dateTime(taken.updatedAt)}. Replace it with these boxes, or save them under another name. A template replaced is archived, and can be restored under another name.
        </Banner>
      ) : null}
      {from && !taken ? (
        <SelectField label="Save as" value={as} disabled={busy} onChange={(value) => { setAs(value === "update" ? "update" : "new"); setProblem(null); }}
          options={[["update", `Update ${from.name}`], ["new", "A new template"]]} />
      ) : null}
      <p className="text-sm text-muted-foreground">{updating ? "The template as it is now is archived, and can be restored under another name. Documents already sent keep the boxes they were sent with. Nothing is sent yet." : note}</p>
      {updating ? null : <TextField label="Template name" value={name} onChange={setName} disabled={busy} required />}
      {problem ? <p className="text-sm text-destructive" role="alert">{problem}</p> : null}
    </Modal>
  );
}

/** Places boxes on a document in Esign's editor and keeps them as a new template, named in the dialog. */
function NewTemplateDialog({ document, onClose, onDone }: { document: { id: string; filename: string }; onClose: () => void; onDone: (template: api.EsignTemplate) => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [name, setName] = useState(templateNameOf(document.filename));
  const [key] = useState(newIdempotencyKey);
  // Saved in Esign, but its name is another template's: replace that one, or take another name.
  const [clash, setClash] = useState<{ sessionId: string; free: string; taken: api.EsignTemplate } | null>(null);
  const done = (template: api.EsignTemplate) => {
    toast({ message: `Template ${template.name} saved` });
    onDone(template);
  };
  return (
    <>
      <EsignEditorDialog
        title="Place the signers' boxes"
        description={<>On {document.filename}: drag a signature and a date box to where the holder signs, and to where the company signatory signs. A text box is typed by its signer; a pre-filled box shows a value Cap Table fills from the grant when it sends, such as the holder's name or the number of options. Save keeps them as a template: sending it opens this document with the boxes in place.</>}
        openSession={(idempotencyKey) => apiRequest(api.routes.openEsignEditor, { params: { orgId }, body: { documentId: document.id }, idempotencyKey })}
        saveLabel="Save template"
        draft
        validate={() => (name.trim() ? null : "Name the template.")}
        onSaved={async (sessionId) => {
          try {
            done(await apiRequest(api.routes.createEsignTemplate, { params: { orgId }, body: { sessionId, name: name.trim() }, idempotencyKey: key }));
          } catch (error) {
            const holder = nameRefused(error) ? await nameHolder(orgId, name).catch(() => null) : null;
            if (!holder?.taken) throw error;
            setClash({ sessionId, free: holder.free, taken: holder.taken });
          }
        }}
        onClose={onClose}
      >
        <TextField label="Template name" value={name} onChange={setName} required />
      </EsignEditorDialog>
      {clash ? (
        <SaveTemplateDialog sessionId={clash.sessionId} initialName={clash.free} taken={clash.taken} note="Sending the template opens this document with its boxes in place."
          onSaved={done} onClose={() => setClash(null)} />
      ) : null}
    </>
  );
}

/** Updates a template's boxes in Esign's editor; the template keeps its name. */
function EditTemplateDialog({ template, onClose, onDone }: { template: api.EsignTemplate; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const [key] = useState(newIdempotencyKey);
  return (
    <EsignEditorDialog
      title={`Update ${template.name}`}
      description="Move, add or remove boxes. Documents already sent keep the boxes they were sent with."
      openSession={(idempotencyKey) => apiRequest(api.routes.openEsignEditor, { params: { orgId }, body: { templateId: template.id }, idempotencyKey })}
      saveLabel="Update template"
      draft
      onSaved={async (sessionId) => {
        await apiRequest(api.routes.patchEsignTemplate, { params: { orgId, id: template.id }, body: { version: template.version, sessionId }, idempotencyKey: key });
        onDone();
      }}
      onClose={onClose}
    />
  );
}

/** Choose a PDF of the company to place a new template's boxes on. */
function ChooseDocumentDialog({ onClose, onChosen }: { onClose: () => void; onChosen: (document: { id: string; filename: string }) => void }) {
  const { orgId } = useWorkspace();
  const documents = useResource((signal) => apiRequest(api.routes.listDocuments, { params: { orgId }, query: { limit: 200 }, signal }), [orgId]);
  const pdfs = (documents.data?.items ?? []).filter((document) => document.contentType === "application/pdf" && document.archivedAt === null);
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState<string | undefined>();
  const footer = (
    <>
      <DismissButton onClick={onClose}>Cancel</DismissButton>
      <Button type="button" disabled={!documents.data} onClick={() => {
        const document = pdfs.find((entry) => entry.id === chosen);
        if (!document) setError("Choose the document.");
        else onChosen({ id: document.id, filename: document.filename });
      }}>Place boxes</Button>
    </>
  );
  return (
    <Modal title="New signing template" onClose={onClose} footer={footer}>
      <p className="text-sm text-muted-foreground">Choose a PDF of the form, such as a notice of stock option grant. Sending the template opens it with the boxes in place.</p>
      <Pending resource={documents} what="the documents">
        {() => (
          <SelectField
            label="Document"
            value={chosen}
            onChange={(value) => { setChosen(value); setError(undefined); }}
            options={pdfs.map((document) => [document.id, document.filename] as const)}
            placeholder={pdfs.length ? "Choose a PDF" : "No PDF has been uploaded"}
            hint="Upload it under Documents first if it isn't here."
            error={error}
          />
        )}
      </Pending>
    </Modal>
  );
}

/** Renames a template; or, with `restoreAs`, restores one whose name another template has taken, under that name or another. */
function RenameTemplateDialog({ template, restoreAs, onClose, onDone }: { template: api.EsignTemplate; restoreAs?: string; onClose: () => void; onDone: (name: string) => void }) {
  const { orgId } = useWorkspace();
  const [name, setName] = useState(restoreAs ?? template.name);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per name, as another name is another request.
  const [key, setKey] = useState(newIdempotencyKey);
  const submit = async () => {
    if (!name.trim()) {
      setProblem("Name the template.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await apiRequest(api.routes.patchEsignTemplate, { params: { orgId, id: template.id }, body: { version: template.version, name: name.trim(), ...(restoreAs === undefined ? {} : { archived: false }) }, idempotencyKey: key });
      onDone(name.trim());
    } catch (error) {
      setProblem(problemText(error));
      setBusy(false);
    }
  };
  const footer = (
    <>
      <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>
      <Button type="button" onClick={() => void submit()} disabled={busy}>{busy ? "Saving…" : restoreAs === undefined ? "Save" : "Restore"}</Button>
    </>
  );
  return (
    <Modal title={`${restoreAs === undefined ? "Rename" : "Restore"} ${template.name}`} onClose={onClose} footer={footer} dismissible={!busy}>
      {restoreAs === undefined ? null : <p className="text-sm text-muted-foreground">Another template has this name now, so this one comes back under another.</p>}
      <TextField label="Template name" value={name} onChange={(value) => { setName(value); setKey(newIdempotencyKey()); }} required />
      {problem ? <p className="text-sm text-destructive" role="alert">{problem}</p> : null}
    </Modal>
  );
}

type TemplateDialog = { kind: "choose" } | { kind: "new"; document: { id: string; filename: string } } | { kind: "edit" | "rename"; template: api.EsignTemplate } | { kind: "restore"; template: api.EsignTemplate; name: string };

/**
 * Company › Signing templates: the boxes placed once on a form, used again when a grant is sent for signature. Those
 * who record changes make, update, rename, archive and restore them; everyone who sees the cap table sees them.
 */
export function SigningTemplatesSection() {
  const { orgId, format } = useWorkspace();
  const toast = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const templates = useResource((signal) => apiRequest(api.routes.listEsignTemplates, { params: { orgId }, query: showArchived ? { includeArchived: "true" } : {}, signal }), [orgId, showArchived]);
  const [dialog, setDialog] = useState<TemplateDialog | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const dialogOpen = useRef(false);
  dialogOpen.current = dialog !== null;
  const close = () => setDialog(null);
  const ready = templates.data?.esignReady ?? false;
  const notReady = "Turn e-signature on first: an app admin connects it under E-signature";
  const setArchived = async (template: api.EsignTemplate, archived: boolean) => {
    setProblem(null);
    try {
      await apiRequest(api.routes.patchEsignTemplate, { params: { orgId, id: template.id }, body: { version: template.version, archived }, idempotencyKey: newIdempotencyKey() });
      toast({ message: `${template.name} ${archived ? "archived" : "restored"}` });
      templates.reload();
    } catch (error) {
      const holder = !archived && violationCodes(error).includes("ESIGN_TEMPLATE_NAME_TAKEN") ? await nameHolder(orgId, template.name).catch(() => null) : null;
      // Never in place of a dialog opened meanwhile: the page says it instead.
      if (holder && !dialogOpen.current) setDialog({ kind: "restore", template, name: holder.free });
      else setProblem(problemText(error));
    }
  };
  const action = templates.data ? (
    <WriteButton label="New template" size="sm" kind="secondary" disabledReason={ready ? undefined : notReady} onClick={() => setDialog({ kind: "choose" })} />
  ) : null;
  return (
    <Card id="signing-templates" title="Signing templates" right={action}>
      <p className="text-xs text-muted-foreground">Where the holder and the company signatory sign and date each form, placed once in Esign's editor. Sending a grant for signature can start from a template: its document opens with the boxes in place; the signers can't finish without filling every box.</p>
      <CheckLine checked={showArchived} onChange={setShowArchived}>Show archived templates</CheckLine>
      <Pending resource={templates} what="the signing templates">
        {(data) => (
          <DataTable
            id="signing-templates"
            label="Signing templates"
            rows={data.items}
            rowKey={(template) => template.id}
            toolbar={false}
            paginate={false}
            empty="No signing templates yet."
            columns={[
              { key: "name", label: "Name", render: (template) => <>{template.name}{template.archivedAt !== null ? <> <Badge tone="grey">Archived</Badge></> : null}</> },
              { key: "pages", label: "Pages", numeric: true, render: (template) => String(template.pageCount) },
              { key: "boxes", label: "Boxes", render: (template) => summaryText(template.summary) },
              { key: "updated", label: "Updated", render: (template) => `${format.dateTime(template.updatedAt)} · ${template.updatedBy}` },
              {
                key: "actions", label: "",
                render: (template) => template.archivedAt !== null ? (
                  <WriteButton label="Restore" size="xs" ariaLabel={`Restore ${template.name}`} onClick={() => void setArchived(template, false)} />
                ) : (
                  <div className="flex flex-wrap gap-1">
                    <WriteButton label="Update" size="xs" ariaLabel={`Update ${template.name}`}
                      disabledReason={!ready ? notReady : template.editable ? undefined : "Esign no longer has this template's PDF: make a new one"}
                      onClick={() => setDialog({ kind: "edit", template })} />
                    <WriteButton label="Rename" size="xs" ariaLabel={`Rename ${template.name}`} onClick={() => setDialog({ kind: "rename", template })} />
                    <WriteButton label="Archive" size="xs" ariaLabel={`Archive ${template.name}`} onClick={() => void setArchived(template, true)} />
                  </div>
                ),
              },
            ]}
          />
        )}
      </Pending>
      {problem ? <p className="text-sm text-destructive" role="alert">{problem}</p> : null}
      {templates.data && !ready ? <p className="text-xs text-muted-foreground">Boxes are placed in Esign's editor, so e-signature must be on: an app admin turns it on under E-signature.</p> : null}
      {dialog?.kind === "choose" ? <ChooseDocumentDialog onClose={close} onChosen={(document) => setDialog({ kind: "new", document })} /> : null}
      {dialog?.kind === "new" ? <NewTemplateDialog document={dialog.document} onClose={close} onDone={() => { close(); templates.reload(); }} /> : null}
      {dialog?.kind === "edit" ? <EditTemplateDialog template={dialog.template} onClose={close} onDone={() => { close(); toast({ message: `${dialog.template.name}'s boxes saved` }); templates.reload(); }} /> : null}
      {dialog?.kind === "rename" ? <RenameTemplateDialog template={dialog.template} onClose={close} onDone={() => { close(); templates.reload(); }} /> : null}
      {dialog?.kind === "restore" ? <RenameTemplateDialog template={dialog.template} restoreAs={dialog.name} onClose={close} onDone={(name) => { close(); toast({ message: `${name} restored` }); templates.reload(); }} /> : null}
    </Card>
  );
}

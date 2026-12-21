import { useState, type ReactNode } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest, saveFile } from "../../api/request.ts";
import { describeError } from "../../lib/errors.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { parseCsv } from "../../import/reports.ts";
import { Banner } from "../Feedback.tsx";
import { BlockList, CheckLine, RadioCards, SelectField, TextAreaField, TextField } from "../Form.tsx";
import { confirmationMatches, TypedConfirmation } from "../FlowParts.tsx";
import { Modal } from "../Dialog.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// Form 3921's dialogs (docs/architecture.md, Form 3921), for an app admin on the Tax forms page and the stakeholder's
// page, and for a holder entering their own tax id. A tax id is typed, sent once, sealed by the server and shown again
// only as its last four digits. The year's big steps (Issue, Export, marking a year handled outside) take the tax year
// typed. The IRIS portal itself stays outside Cap Table: the admin records each step taken there.

const TIN_KINDS = [
  { value: "SSN", label: "SSN", sub: "Social Security number" },
  { value: "ITIN", label: "ITIN", sub: "Individual taxpayer identification number" },
] as const;

/** The tax id fields: the kind and the nine digits, never echoed back. */
function TinFields({ kind, tin, onKind, onTin, error }: { kind: api.TaxIdKind; tin: string; onKind: (kind: api.TaxIdKind) => void; onTin: (tin: string) => void; error: string | undefined }) {
  return (
    <>
      <RadioCards label="Kind" value={kind} onChange={(value) => onKind(value as api.TaxIdKind)} options={TIN_KINDS} />
      <TextField label="Number" required identifier inputMode="numeric" autoComplete="off" value={tin} onChange={onTin} error={error}
        hint="Nine digits, with or without dashes. It is sealed when saved; Cap Table shows only its last four digits after that." />
    </>
  );
}

/**
 * Sets a tax id: an app admin's for a stakeholder (`send` is the admin route), or a holder's own (the portal route).
 * A lost answer can't be checked (the number never comes back), so the dialog says to save again.
 */
export function TaxIdDialog({ title, whose, send, onClose, onDone }: {
  title: string;
  /** "Your", or the stakeholder's name with 's. */
  whose: string;
  send: (body: api.SetTaxIdRequest, key: string) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<api.TaxIdKind>("SSN");
  const [tin, setTin] = useState("");
  const [error, setError] = useState<string | undefined>();
  const flow = useWriteFlow({
    request: () => ({ kind, tin: api.normalizedTin(tin) }),
    preview: null,
    body: ({ request }) => request,
    send,
    fields: { issue: (path) => (path === "tin" ? "tin" : null) },
    onCommitted: () => {
      toast({ message: "Tax id saved" });
      onDone();
    },
  });
  const review = () => {
    const problem = api.tinProblem(kind, tin);
    setError(problem ?? undefined);
    if (!problem) void flow.review();
  };
  return (
    <FlowDialog title={title} flow={flow as never} onClose={onClose} onReview={review} confirmLabel="Save tax id"
      review={flow.request ? (
        <ReviewPanel>
          <p>{whose} {flow.request.kind} ending in <b className="font-mono">{flow.request.tin.slice(5)}</b> replaces any saved before. It is used only on Form 3921, and cleared four years after the last tax year it is on.</p>
        </ReviewPanel>
      ) : null}
    >
      <TinFields kind={kind} tin={tin} onKind={setKind} onTin={(value) => { setTin(value); setError(undefined); flow.clearProblem(); }} error={error ?? fieldProblem(flow.problem, "tin")} />
    </FlowDialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Tax settings

/** A starting point for the consent disclosure, which the company's counsel reviews before holders see it. */
export const DISCLOSURE_TEMPLATE = [
  "You may receive your Form 3921 (Exercise of an Incentive Stock Option) electronically instead of on paper.",
  "If you consent, we e-mail you when a form is ready, and you open it in Cap Table under My portfolio › Tax forms, as a PDF. You need a device that opens PDF files and an e-mail address on your stakeholder record.",
  "Your consent covers every Form 3921 we furnish until you withdraw it. You may withdraw at any time in My portfolio › Tax forms; forms furnished after that come on paper. Withdrawing doesn't change forms already furnished.",
  "You may ask for a paper copy of any form at any time, free of charge, by writing to the company's equity team, even after you consent.",
  "If you leave the company, your consent continues until you withdraw it. Keep your e-mail address and mailing address up to date with the company's equity team.",
].join("\n\n");

interface AddressValues {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

const addressValues = (address: api.Address | null | undefined): AddressValues => ({
  line1: address?.line1 ?? "", line2: address?.line2 ?? "", city: address?.city ?? "", region: address?.region ?? "",
  postalCode: address?.postalCode ?? "", country: address?.country ?? "US",
});

function addressOf(values: AddressValues): api.Address {
  return {
    line1: values.line1.trim(), ...(values.line2.trim() ? { line2: values.line2.trim() } : {}), city: values.city.trim(),
    ...(values.region.trim() ? { region: values.region.trim() } : {}), ...(values.postalCode.trim() ? { postalCode: values.postalCode.trim() } : {}),
    country: values.country.trim().toUpperCase(),
  };
}

export function TaxSettingsDialog({ settings, onClose, onDone }: { settings: api.TaxSettings; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(settings);
  const [box6On, setBox6On] = useState(settings.box6 !== null);
  const [name, setName] = useState(settings.box6?.name ?? "");
  const [ein, setEin] = useState(settings.box6?.ein ?? "");
  const [address, setAddress] = useState(addressValues(settings.box6?.address));
  const [consentOn, setConsentOn] = useState(settings.disclosure !== null);
  const [text, setText] = useState(settings.disclosure?.text ?? DISCLOSURE_TEMPLATE);
  const [version, setVersion] = useState(settings.disclosure?.version ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const flow = useWriteFlow({
    request: (): api.SaveTaxSettingsRequest => ({
      version: base.version,
      box6: box6On ? { name: name.trim(), ein: ein.trim(), address: addressOf(address) } : null,
      disclosure: consentOn ? { text: text.trim(), version: version.trim() } : null,
    }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.saveTaxSettings, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getTaxSettings, { params: { orgId } })),
    reconcile: async ({ request }) => ((await apiRequest(api.routes.getTaxSettings, { params: { orgId } })).version === request.version ? "not_recorded" : "unknown"),
    onCommitted: () => {
      toast({ message: "Tax settings saved" });
      onDone();
    },
  });
  const review = () => {
    const found: Record<string, string> = {};
    if (box6On) {
      if (!name.trim()) found.name = "Enter the corporation's name.";
      if (!/^\d{2}-\d{7}$/.test(ein.trim())) found.ein = "Use the EIN as 12-3456789.";
      if (!address.line1.trim()) found.line1 = "Enter the street address.";
      if (!address.city.trim()) found.city = "Enter the city.";
      if (!/^[A-Za-z]{2}$/.test(address.country.trim())) found.country = "Use a two-letter country code, e.g. US.";
    }
    if (consentOn) {
      if (!text.trim()) found.text = "Enter the disclosure holders consent to.";
      if (!version.trim()) found.version = "Name this version, e.g. 2026-1: a holder's consent names the version they read.";
    }
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const reviewed = flow.request;
  const changedText = reviewed?.disclosure && base.disclosure && (reviewed.disclosure.text !== base.disclosure.text || reviewed.disclosure.version !== base.disclosure.version);
  const setPart = (key: keyof AddressValues) => (value: string) => setAddress((previous) => ({ ...previous, [key]: value }));
  return (
    <FlowDialog title="Tax settings" flow={flow as never} onClose={onClose} onReview={review} confirmLabel="Save settings"
      review={reviewed ? (
        <ReviewPanel>
          <p>{reviewed.box6 ? `Box 6 names ${reviewed.box6.name} (EIN ${reviewed.box6.ein}) on forms issued from now on.` : "Box 6 stays blank: the options are on the company's own stock."}</p>
          <p>
            {reviewed.disclosure
              ? `Holders are asked to consent to electronic statements under version ${reviewed.disclosure.version}.${changedText ? " Consents given under the earlier text no longer count: those holders get paper until they consent again." : ""}`
              : "No consent is asked: every form goes on paper."}
          </p>
        </ReviewPanel>
      ) : null}
    >
      <CheckLine checked={box6On} onChange={setBox6On}>Box 6: the stock transferred is another corporation's (a parent's, say)</CheckLine>
      {box6On ? (
        <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Box 6 corporation</legend>
          <TextField label="Name" required value={name} onChange={setName} error={errors.name} />
          <TextField label="EIN" required identifier inputMode="numeric" value={ein} onChange={setEin} placeholder="12-3456789" error={errors.ein} />
          <TextField label="Street address" required autoComplete="address-line1" value={address.line1} onChange={setPart("line1")} error={errors.line1} />
          <TextField label="Address line 2" autoComplete="address-line2" value={address.line2} onChange={setPart("line2")} />
          <TextField label="City" required autoComplete="address-level2" value={address.city} onChange={setPart("city")} error={errors.city} />
          <TextField label="State or region" autoComplete="address-level1" value={address.region} onChange={setPart("region")} />
          <TextField label="ZIP or postal code" autoComplete="postal-code" value={address.postalCode} onChange={setPart("postalCode")} />
          <TextField label="Country" required identifier autoComplete="country" value={address.country} onChange={setPart("country")} hint="Two letters, e.g. US." error={errors.country} />
        </fieldset>
      ) : null}
      <CheckLine checked={consentOn} onChange={setConsentOn}>Offer holders electronic statements, with this disclosure</CheckLine>
      {consentOn ? (
        <>
          <TextAreaField label="Disclosure" required rows={10} value={text} onChange={setText} error={errors.text}
            hint="The company's counsel approves this text before holders see it. Holders consent to it in My portfolio › Tax forms." />
          <TextField label="Version" required identifier value={version} onChange={setVersion} placeholder="2026-1" error={errors.version} />
        </>
      ) : null}
    </FlowDialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Importing tax ids from a CSV, parsed in the browser

const ADDRESS_COLUMNS = ["address_line1", "address_line2", "city", "region", "postal_code", "country"] as const;

interface ParsedFile {
  name: string;
  rows: api.ImportTaxIdsRequest["rows"];
  problems: string[];
}

/** The CSV's rows, by its header: stakeholder (e-mail or id), kind, tin, and optionally the address columns. */
export function taxIdRows(text: string): { rows: api.ImportTaxIdsRequest["rows"]; problems: string[] } {
  // Blank rows are skipped but still counted, so a line number is the file's own.
  const table = parseCsv(text);
  const blank = (row: readonly string[]) => row.every((cell) => cell.trim() === "");
  const headerAt = table.findIndex((row) => !blank(row));
  if (headerAt < 0) return { rows: [], problems: ["The file is empty."] };
  const header = table[headerAt]!.map((cell) => cell.trim().toLowerCase().replace(/\s+/g, "_"));
  const at = (name: string) => header.indexOf(name);
  const missing = ["stakeholder", "kind", "tin"].filter((name) => at(name) < 0);
  if (missing.length > 0) return { rows: [], problems: [`The header row needs the columns ${missing.join(", ")}.`] };
  const rows: api.ImportTaxIdsRequest["rows"] = [];
  const problems: string[] = [];
  table.forEach((cells, index) => {
    if (index <= headerAt || blank(cells)) return;
    const line = index + 1;
    const cell = (name: string) => (at(name) >= 0 ? (cells[at(name)] ?? "").trim() : "");
    const parts = Object.fromEntries(ADDRESS_COLUMNS.map((name) => [name, cell(name)])) as Record<(typeof ADDRESS_COLUMNS)[number], string>;
    const anyAddress = ADDRESS_COLUMNS.some((name) => parts[name] !== "");
    let address: api.Address | undefined;
    if (anyAddress) {
      if (!parts.address_line1 || !parts.city || !/^[A-Za-z]{2}$/.test(parts.country)) {
        problems.push(`Line ${line}: an address needs address_line1, city and a two-letter country.`);
        return;
      }
      address = addressOf({ line1: parts.address_line1, line2: parts.address_line2, city: parts.city, region: parts.region, postalCode: parts.postal_code, country: parts.country });
    }
    rows.push({ line, stakeholder: cell("stakeholder").slice(0, 254), kind: cell("kind").slice(0, 10), tin: cell("tin").slice(0, 20), ...(address ? { address } : {}) });
  });
  return { rows, problems };
}

const BATCH = 200;

interface ImportResult {
  saved: number;
  addressesSaved: number;
  refused: { line: number; message: string }[];
}

export function ImportTaxIdsDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  // One key per batch, kept across retries, so a batch whose answer was lost is never saved twice.
  const [keys] = useState(() => new Map<number, string>());
  const [result, setResult] = useState<ImportResult>({ saved: 0, addressesSaved: 0, refused: [] });
  const [error, setError] = useState<string | null>(null);
  const choose = async (chosen: File | undefined) => {
    setError(null);
    setSent(0);
    keys.clear();
    setResult({ saved: 0, addressesSaved: 0, refused: [] });
    if (!chosen) return setFile(null);
    try {
      const parsed = taxIdRows(await chosen.text());
      setFile({ name: chosen.name, ...parsed });
    } catch (failure) {
      setFile({ name: chosen.name, rows: [], problems: [(failure as Error).message] });
    }
  };
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    let done = sent;
    try {
      while (done < file.rows.length) {
        const key = keys.get(done) ?? crypto.randomUUID();
        keys.set(done, key);
        const answer = await apiRequest(api.routes.importTaxIds, { params: { orgId }, body: { rows: file.rows.slice(done, done + BATCH) }, idempotencyKey: key });
        setResult((previous) => ({ saved: previous.saved + answer.saved, addressesSaved: previous.addressesSaved + answer.addressesSaved, refused: [...previous.refused, ...answer.refused] }));
        done += BATCH;
        setSent(Math.min(done, file.rows.length));
      }
      onDone();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  };
  const finished = file !== null && file.rows.length > 0 && sent >= file.rows.length;
  return (
    <Modal title="Import tax ids" onClose={onClose} dismissible={!busy}
      footer={finished ? <Button type="button" onClick={onClose}>Close</Button> : (
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={busy || !file || file.rows.length === 0 || file.problems.length > 0} onClick={() => void run()}>
            {busy ? "Importing…" : sent > 0 ? "Continue" : `Import ${file?.rows.length ?? 0} rows`}
          </Button>
        </>
      )}
    >
      <p className="text-sm">
        A CSV with the columns <code>stakeholder</code> (their e-mail address or stakeholder id), <code>kind</code> (SSN or ITIN) and <code>tin</code>, and
        optionally <code>{ADDRESS_COLUMNS.join(", ")}</code>. Your browser reads the file and sends its rows; the file itself is never uploaded or kept.
        An address in it updates the stakeholder's address, as an edit does.
      </p>
      <label className="flex flex-col gap-1 text-sm font-medium">
        File
        <input type="file" accept=".csv,text/csv" disabled={busy} className="text-sm font-normal" onChange={(event) => void choose(event.target.files?.[0])} />
      </label>
      {file && file.problems.length > 0 ? <Banner kind="danger" title="Fix the file first"><BlockList items={file.problems.slice(0, 20)} /></Banner> : null}
      {file && file.problems.length === 0 ? <p className="text-sm text-muted-foreground" role="status">{file.rows.length} rows in {file.name}{sent > 0 ? `; ${sent} sent` : ""}.</p> : null}
      {error ? <Banner kind="danger" title="The import stopped">{error} The rows already sent are saved; Continue sends the rest.</Banner> : null}
      {sent > 0 ? (
        <Banner kind={result.refused.length ? "warn" : "ok"} title={`${result.saved} tax ids saved${result.addressesSaved ? `, ${result.addressesSaved} addresses updated` : ""}`}>
          {result.refused.length ? <BlockList kind="warn" items={result.refused.map((row) => `Line ${row.line}: ${row.message}`)} /> : null}
        </Banner>
      ) : null}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The year's steps: typed year, and a note where the step keeps one

/** A step of the tax year: the year typed unless `typed` is false, and a note when `note` names its label. */
export function TaxYearDialog<R>({ title, taxYear, children, confirmLabel, note, danger, typed: needsTyping = true, send, done, onClose, onDone }: {
  title: string;
  taxYear: number;
  children: ReactNode;
  confirmLabel: string;
  note?: { label: string; hint: string };
  danger?: boolean;
  typed?: boolean;
  send: (body: { taxYear: number; confirmation: string; note?: string }, key: string) => Promise<R>;
  /** The toast once it is done. */
  done: (result: R) => string;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [typed, setTyped] = useState("");
  const year = String(taxYear);
  const flow = useWriteFlow({
    request: () => ({ taxYear, ...(note ? { note: text.trim() } : {}) }),
    preview: null,
    body: ({ request }) => ({ ...request, confirmation: year }),
    send,
    onCommitted: (result) => {
      toast({ message: done(result) });
      onDone();
    },
  });
  const review = () => {
    const problem = note && !text.trim() ? "Add a note." : undefined;
    setError(problem);
    setTyped("");
    if (!problem) void flow.review();
  };
  return (
    <FlowDialog title={title} flow={flow as never} onClose={onClose} onReview={review} confirmLabel={confirmLabel} danger={danger}
      confirmReady={!needsTyping || confirmationMatches(typed, year)}
      review={flow.request ? (
        <ReviewPanel>
          {children}
          {needsTyping ? <TypedConfirmation expected={year} value={typed} onChange={setTyped} disabled={flow.busy || flow.locked} /> : null}
        </ReviewPanel>
      ) : null}
    >
      {note ? <TextAreaField label={note.label} required rows={3} value={text} onChange={setText} hint={note.hint} error={error} /> : <div className="text-sm">{children}</div>}
    </FlowDialog>
  );
}

/** Export for IRIS: the IRS template's header row checked, the year typed, and the CSV saved; nothing of it is kept. */
export function ExportTaxFormsDialog({ taxYear, count, onClose, onDone }: { taxYear: number; count: number; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [header, setHeader] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [typed, setTyped] = useState("");
  const year = String(taxYear);
  const flow = useWriteFlow({
    request: () => ({ taxYear, templateHeader: header ?? "" }),
    preview: null,
    body: ({ request }) => ({ ...request, confirmation: year }),
    send: (body) => saveFile(api.routes.exportTaxForms, { params: { orgId }, body }, `Form 3921 ${taxYear} IRIS.csv`),
    onCommitted: (name) => {
      toast({ message: `${name} saved — upload it in the IRIS portal, then record its receipt id here` });
      onDone();
    },
  });
  const choose = async (file: File | undefined) => {
    setError(undefined);
    setHeader(file ? ((await file.text()).replace(/^﻿/, "").split(/\r?\n/)[0] ?? "") : null);
  };
  const review = () => {
    const problem = header ? undefined : "Choose the Form 3921 CSV template you downloaded from the IRIS Taxpayer Portal.";
    setError(problem);
    setTyped("");
    if (!problem) void flow.review();
  };
  return (
    <FlowDialog title={`Export ${taxYear} for IRIS`} flow={flow as never} onClose={onClose} onReview={review} confirmLabel="Export the CSV"
      confirmReady={confirmationMatches(typed, year)}
      review={flow.request ? (
        <ReviewPanel>
          <p>The CSV holds {count} {count === 1 ? "form" : "forms"} not yet filed, with whole tax ids. Keep it only as long as the upload needs, and never upload it to Cap Table as a document.</p>
          <p>Each step you take in the IRIS portal is recorded here: the receipt id once submitted, then IRIS's status.</p>
          <TypedConfirmation expected={year} value={typed} onChange={setTyped} disabled={flow.busy || flow.locked} />
        </ReviewPanel>
      ) : null}
    >
      <label className="flex flex-col gap-1 text-sm font-medium">
        IRS template (CSV)
        <input type="file" accept=".csv,text/csv" className="text-sm font-normal" aria-describedby="tax-template-hint" onChange={(event) => void choose(event.target.files?.[0])} />
      </label>
      <p id="tax-template-hint" className="text-xs text-muted-foreground">Only its header row is read and sent, to check the export's columns still match the IRS's layout this season.</p>
      {error ? <p className="text-sm font-medium text-destructive" role="alert">{error}</p> : null}
    </FlowDialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Recording IRIS's answers

const NEXT_STATES: Record<api.TaxFormUpload["state"], api.TaxFormUpload["state"][]> = {
  pending: ["submitted", "not_uploaded"],
  not_uploaded: ["submitted"],
  submitted: ["accepted", "accepted_with_errors", "partly_accepted", "rejected"],
  accepted: ["accepted_with_errors", "partly_accepted", "rejected"],
  accepted_with_errors: ["accepted", "partly_accepted", "rejected"],
  partly_accepted: ["accepted", "accepted_with_errors", "rejected"],
  rejected: ["accepted", "accepted_with_errors", "partly_accepted"],
};

export function RecordUploadDialog({ upload, onClose, onDone }: { upload: api.TaxFormUpload; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const options = NEXT_STATES[upload.state];
  const [state, setState] = useState<api.TaxFormUpload["state"]>(options[0]!);
  const [receiptId, setReceiptId] = useState("");
  const [note, setNote] = useState("");
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const marking: "error" | "rejected" | null = state === "accepted_with_errors" ? "error" : state === "partly_accepted" ? "rejected" : null;
  const replacing = !["pending", "submitted"].includes(upload.state);
  const flow = useWriteFlow({
    request: () => ({
      version: upload.version, state: state as Exclude<api.TaxFormUpload["state"], "pending">, note: note.trim(),
      ...(state === "submitted" ? { receiptId: receiptId.trim() } : {}),
      ...(marking ? { records: [...marked].map((recordId) => ({ recordId, result: marking })) } : {}),
    }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.recordTaxFormUpload, { params: { orgId, id: upload.id }, body, idempotencyKey: key }),
    onCommitted: () => {
      toast({ message: `Recorded as ${api.TAX_FORM_UPLOAD_STATE_LABELS[state].toLowerCase()}` });
      onDone();
    },
  });
  const review = () => {
    const found: Record<string, string> = {};
    if (state === "submitted" && !receiptId.trim()) found.receiptId = "Enter the receipt id IRIS gave.";
    if (!note.trim()) found.note = "Add a note.";
    if (marking && marked.size === 0) found.records = marking === "error" ? "Mark the forms IRIS found errors in." : "Mark the forms IRIS rejected.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const toggle = (recordId: string, on: boolean) => setMarked((previous) => {
    const next = new Set(previous);
    if (on) next.add(recordId);
    else next.delete(recordId);
    return next;
  });
  return (
    <FlowDialog title={upload.kind === "export" ? "Record the export's IRIS status" : "Record the correction's IRIS status"} flow={flow as never} onClose={onClose}
      onReview={review} confirmLabel="Record status"
      review={flow.request ? (
        <ReviewPanel>
          <p>
            {upload.count} {upload.count === 1 ? "form" : "forms"}: {api.TAX_FORM_UPLOAD_STATE_LABELS[upload.state]} → <b>{api.TAX_FORM_UPLOAD_STATE_LABELS[state]}</b>.
            {state === "accepted" ? " They become filed." : state === "rejected" || state === "not_uploaded" ? " They go back to be sent again." : ""}
            {marking ? ` ${marked.size} marked ${marking === "error" ? "with errors (still filed)" : "rejected (sent again)"}.` : ""}
          </p>
          {replacing ? <p>This replaces the status recorded before; the audit keeps both.</p> : null}
        </ReviewPanel>
      ) : null}
    >
      <SelectField label="IRIS status" required value={state} onChange={(value) => { setState(value as api.TaxFormUpload["state"]); setMarked(new Set()); }}
        options={options.map((value) => [value, api.TAX_FORM_UPLOAD_STATE_LABELS[value]] as const)} />
      {state === "submitted" ? <TextField label="Receipt id" required identifier value={receiptId} onChange={setReceiptId} error={errors.receiptId ?? fieldProblem(flow.problem, "receiptId")} /> : null}
      {marking ? (
        <fieldset className="flex flex-col gap-2" aria-describedby={errors.records ? "tax-records-error" : undefined}>
          <legend className="text-sm font-medium">{marking === "error" ? "Forms with errors" : "Forms rejected"}</legend>
          {upload.records.map((record) => (
            <CheckLine key={record.recordId} checked={marked.has(record.recordId)} onChange={(on) => toggle(record.recordId, on)}>
              {record.stakeholderName} · <span className="font-mono">{record.accountNumber}</span>
            </CheckLine>
          ))}
          {errors.records ? <p id="tax-records-error" className="text-sm font-medium text-destructive" role="alert">{errors.records}</p> : null}
        </fieldset>
      ) : null}
      <TextAreaField label="Note" required rows={3} value={note} onChange={setNote} error={errors.note} hint="What the IRIS portal showed, and when." />
    </FlowDialog>
  );
}

export function SubmitCorrectionDialog({ entry, taxYear, onClose, onDone }: { entry: api.TaxFormsResponse["corrections"][number]; taxYear: number; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [receiptId, setReceiptId] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const flow = useWriteFlow({
    request: () => ({ receiptId: receiptId.trim(), note: note.trim() }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.submitTaxFormCorrection, { params: { orgId, id: entry.recordId }, body, idempotencyKey: key }),
    onCommitted: () => {
      toast({ message: "Correction recorded as submitted — record IRIS's status when it comes" });
      onDone();
    },
  });
  const review = () => {
    const found: Record<string, string> = {};
    if (!receiptId.trim()) found.receiptId = "Enter the receipt id IRIS gave.";
    if (!note.trim()) found.note = "Add a note.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  return (
    <FlowDialog title="Record a correction submitted in IRIS" flow={flow as never} onClose={onClose} onReview={review} confirmLabel="Record submission"
      review={flow.request ? (
        <ReviewPanel>
          <p>The CORRECTED form for {entry.stakeholderName}, account number <span className="font-mono">{entry.accountNumber}</span>{entry.zeroed ? " (zero amounts)" : ""}, tax year {taxYear}, was submitted in the IRIS portal with receipt id {flow.request.receiptId}.</p>
        </ReviewPanel>
      ) : null}
    >
      <p className="text-sm">Enter the correction in the IRIS Taxpayer Portal under the company's TCC first, from the form's CORRECTED Copy B, then record it here.</p>
      <TextField label="Receipt id" required identifier value={receiptId} onChange={setReceiptId} error={errors.receiptId} />
      <TextAreaField label="Note" required rows={3} value={note} onChange={setNote} error={errors.note} />
    </FlowDialog>
  );
}

export function SettleErrorDialog({ uploadId, record, onClose, onDone }: { uploadId: string; record: api.TaxFormUpload["records"][number]; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const flow = useWriteFlow({
    request: () => ({ note: note.trim() }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.settleTaxFormError, { params: { orgId, uploadId, id: record.recordId }, body, idempotencyKey: key }),
    onCommitted: () => {
      toast({ message: "IRIS error settled" });
      onDone();
    },
  });
  const review = () => {
    setError(note.trim() ? undefined : "Say why the form needs no correction.");
    if (note.trim()) void flow.review();
  };
  return (
    <FlowDialog title="Settle an IRIS error" flow={flow as never} onClose={onClose} onReview={review} confirmLabel="Settle"
      review={flow.request ? <ReviewPanel><p>{record.stakeholderName}'s form <span className="font-mono">{record.accountNumber}</span> stays as filed; the note says why.</p></ReviewPanel> : null}
    >
      <TextAreaField label="Why it needs no correction" required rows={3} value={note} onChange={setNote} error={error} />
    </FlowDialog>
  );
}

/** Correct, or record a paper Copy B's mailing: one form, confirmed. */
export function TaxFormDialog({ form, action, onClose, onDone }: { form: api.TaxForm; action: "correct" | "mailed"; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const route = action === "correct" ? api.routes.correctTaxForm : api.routes.recordTaxFormMailed;
  const flow = useWriteFlow({
    request: () => ({ version: form.version }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(route, { params: { orgId, id: form.id }, body, idempotencyKey: key }),
    onCommitted: () => {
      toast({ message: action === "correct" ? "CORRECTED form issued" : "Mailing recorded" });
      onDone();
    },
  });
  const zeroed = form.needsCorrection === "exercise_reversed";
  return (
    <FlowDialog title={action === "correct" ? "Issue a CORRECTED form" : "Record the mailing"} flow={flow as never} onClose={onClose}
      onReview={() => void flow.review()} confirmLabel={action === "correct" ? "Issue CORRECTED form" : "Record mailing"}
      review={flow.request ? (
        <ReviewPanel>
          {action === "correct" ? (
            <p>
              {form.stakeholderName}'s form <span className="font-mono">{form.accountNumber}</span> is replaced by a CORRECTED one with the same account number
              {zeroed ? ", with zero amounts, as its exercise was reversed" : ", with what the ledger and the holder's details say now"}. Its CORRECTED Copy B is delivered as
              the first was{form.filing === "filed" ? ", and the correction goes on the corrections list for the IRIS portal" : ""}.
            </p>
          ) : <p>{form.stakeholderName}'s paper Copy B, account number <span className="font-mono">{form.accountNumber}</span>, was mailed today.</p>}
        </ReviewPanel>
      ) : null}
    >
      <p className="text-sm">{action === "correct" ? "The form is checked against the ledger and the holder's details again before it is issued." : "Record it once the envelope is in the mail."}</p>
    </FlowDialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The holder's consent

/** A holder consents to electronic statements under the disclosure shown, or withdraws: then forms come on paper. */
export function TaxConsentDialog({ orgId, disclosure, action, onClose, onDone }: {
  orgId: string;
  disclosure: { text: string; version: string; sha256: string } | null;
  action: "consent" | "withdraw";
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [read, setRead] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const flow = useWriteFlow({
    request: (): api.TaxConsentRequest => (action === "consent" ? { action, disclosureSha256: disclosure!.sha256 } : { action }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.saveTaxConsent, { params: { orgId }, body, idempotencyKey: key }),
    onCommitted: () => {
      toast({ message: action === "consent" ? "You'll get your tax forms electronically" : "You'll get your tax forms on paper" });
      onDone();
    },
  });
  const review = () => {
    const problem = action === "consent" && !read ? "Confirm you read the disclosure." : undefined;
    setError(problem);
    if (!problem) void flow.review();
  };
  return (
    <FlowDialog title={action === "consent" ? "Get tax forms electronically" : "Get tax forms on paper"} flow={flow as never} onClose={onClose} onReview={review}
      confirmLabel={action === "consent" ? "I consent" : "Withdraw consent"}
      review={flow.request ? (
        <ReviewPanel>
          <p>{action === "consent" ? `You consent under version ${disclosure!.version} of the disclosure. You can withdraw at any time.` : "Forms furnished from now on come on paper, to the address on your record. Forms already furnished stay as they are."}</p>
        </ReviewPanel>
      ) : null}
    >
      {action === "consent" ? (
        <>
          <div className="max-h-64 overflow-y-auto rounded-lg border p-3 text-sm whitespace-pre-wrap" tabIndex={0} role="region" aria-label="Disclosure">{disclosure!.text}</div>
          <CheckLine checked={read} onChange={(checked) => { setRead(checked); setError(undefined); }} error={error}>I have read this disclosure</CheckLine>
        </>
      ) : <p className="text-sm">Your company's equity team will mail your Form 3921 to the address on your record.</p>}
    </FlowDialog>
  );
}

import { useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item.tsx";
import { apiRequest, saveFile } from "../api/request.ts";
import { WriteButton } from "../components/Actions.tsx";
import { DataTable, byText, type Column } from "../components/DataTable.tsx";
import { DescriptionList } from "../components/DescriptionList.tsx";
import { Badge, Banner } from "../components/Feedback.tsx";
import { SelectField } from "../components/Form.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { SectionTitle } from "../components/Page.tsx";
import {
  ExportTaxFormsDialog, ImportTaxIdsDialog, RecordUploadDialog, SettleErrorDialog, SubmitCorrectionDialog, TaxFormDialog, TaxSettingsDialog, TaxYearDialog,
} from "../components/flows/TaxDialogs.tsx";
import { describeError } from "../lib/errors.ts";
import { formatDate } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";
import { ComplianceShell, Loaded } from "./CompliancePage.tsx";

// Compliance & Tax › Tax forms (docs/architecture.md, Form 3921), for app admins: a tax year's Forms 3921. Prepare writes
// the drafts from the ledger, Issue fixes those that pass their checks with a Copy B each (by e-mail to holders who
// consented, else in the print pack for mailing), and Correct writes a CORRECTED form. Copy A goes to the IRS through
// the IRIS portal: Export makes the year's CSV, and each IRIS step is recorded here. A year filed outside Cap Table is
// marked so, and keeps the ledger's list to compare.

type Dialog =
  | { kind: "prepare" | "issue" | "export" | "mark" | "accept" | "clear" | "settings" | "import" }
  | { kind: "correct" | "mailed"; form: api.TaxForm }
  | { kind: "record"; upload: api.TaxFormUpload }
  | { kind: "submit"; entry: api.TaxFormsResponse["corrections"][number] }
  | { kind: "settle"; uploadId: string; record: api.TaxFormUpload["records"][number] };

const NEEDS_CORRECTION: Record<NonNullable<api.TaxForm["needsCorrection"]>, string> = {
  details_changed: "Details changed since it was issued",
  exercise_reversed: "Its exercise was reversed",
  iris_errors: "IRIS found errors",
};
const FILING: Record<api.TaxForm["filing"], string> = { not_filed: "Not filed", in_upload: "In an upload", filed: "Filed" };
const CORRECTION_STATES: Record<api.TaxFormsResponse["corrections"][number]["state"], string> = {
  to_submit: "To submit in IRIS", waiting: "Submitted, waiting for IRIS", rejected: "Rejected: submit again",
};
const RESULT_TONES: Record<api.TaxFormUpload["records"][number]["result"], "green" | "red" | "amber" | "grey"> = {
  pending: "grey", accepted: "green", error: "amber", rejected: "red", not_uploaded: "grey",
};

/** The tax year shown: `?year=`, else last year until April (Copy B and Copy A are due then), else this year. */
function yearOf(search: URLSearchParams, today: string): number {
  const asked = Number(search.get("year"));
  if (Number.isInteger(asked) && asked >= 2000 && asked <= 2100) return asked;
  const year = Number(today.slice(0, 4));
  return today.slice(5, 7) < "04" ? year - 1 : year;
}

export function TaxFormsPage() {
  const { orgId, today, appAdminRole } = useWorkspace();
  const [search, setSearch] = useSearchParams();
  const taxYear = yearOf(search, today);
  const forms = useResource((signal) => apiRequest(api.routes.getTaxForms, { params: { orgId }, query: { taxYear }, signal }), [orgId, taxYear], appAdminRole);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: 6 }, (_, index) => thisYear - index);
  if (!years.includes(taxYear)) years.push(taxYear);
  return (
    <ComplianceShell selected="tax-forms">
      {!appAdminRole ? <Banner kind="info">Only an app admin sees tax forms.</Banner> : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <SelectField label="Tax year" value={String(taxYear)} onChange={(value) => setSearch({ year: value }, { replace: true })}
              options={years.sort((a, b) => b - a).map((year) => [String(year), String(year)] as const)} />
            <WriteButton kind="secondary" size="sm" adminOnly label="Import tax ids" icon="upload" onClick={() => setDialog({ kind: "import" })} />
          </div>
          <Loaded resource={forms} what="the tax forms">
            {(data) => <TaxYear data={data} open={setDialog} />}
          </Loaded>
        </>
      )}
      {forms.data ? <TaxDialogs dialog={dialog} data={forms.data} close={() => setDialog(null)} done={() => { setDialog(null); forms.reload(); }} /> : null}
      {dialog?.kind === "import" ? <ImportTaxIdsDialog onClose={() => setDialog(null)} onDone={forms.reload} /> : null}
    </ComplianceShell>
  );
}

function TaxDialogs({ dialog, data, close, done }: { dialog: Dialog | null; data: api.TaxFormsResponse; close: () => void; done: () => void }) {
  const { orgId } = useWorkspace();
  if (!dialog) return null;
  const taxYear = data.taxYear;
  const params = { params: { orgId } };
  const drafts = data.forms.filter((form) => form.status === "draft");
  const ready = drafts.filter((form) => form.checks.length === 0);
  switch (dialog.kind) {
    case "prepare":
      return (
        <TaxYearDialog title={`Prepare ${taxYear}`} taxYear={taxYear} typed={false} confirmLabel="Prepare drafts"
          send={(body, key) => apiRequest(api.routes.prepareTaxForms, { ...params, body: { taxYear: body.taxYear }, idempotencyKey: key })}
          done={(result) => `${result.changed} ${result.changed === 1 ? "draft" : "drafts"} written or refreshed`} onClose={close} onDone={done}>
          <p>Writes a draft for each ISO exercise of {taxYear} the ledger holds, refreshes the drafts not yet issued, and removes those whose exercise is gone. Issued forms never change.</p>
        </TaxYearDialog>
      );
    case "issue":
      return (
        <TaxYearDialog title={`Issue ${taxYear}`} taxYear={taxYear} confirmLabel="Issue forms"
          send={(body, key) => apiRequest(api.routes.issueTaxForms, { ...params, body: { taxYear: body.taxYear, confirmation: body.confirmation }, idempotencyKey: key })}
          done={(result) => `${result.changed} ${result.changed === 1 ? "form" : "forms"} issued${result.remaining ? `; issue again for the other ${result.remaining}` : ""}`} onClose={close} onDone={done}>
          <p>
            {ready.length} {ready.length === 1 ? "draft passes" : "drafts pass"} {ready.length === 1 ? "its" : "their"} checks and {ready.length === 1 ? "is" : "are"} issued
            {ready.length > api.TAX_FORMS_ISSUED_PER_CALL ? `, ${api.TAX_FORMS_ISSUED_PER_CALL} at a time` : ""}, each with its Copy B. {drafts.length - ready.length > 0 ? `${drafts.length - ready.length} with checks stay drafts. ` : ""}
            Holders who consented get an e-mail; the others' Copy B goes in the print pack. An issued form never changes: a change needs a CORRECTED form.
          </p>
        </TaxYearDialog>
      );
    case "export":
      return <ExportTaxFormsDialog taxYear={taxYear} count={data.forms.filter(exportable).length} onClose={close} onDone={done} />;
    case "mark":
      return (
        <TaxYearDialog title={`Mark ${taxYear} as handled outside Cap Table`} taxYear={taxYear} confirmLabel="Mark the year"
          note={{ label: "Note", hint: "How the year's forms were made and filed, e.g. by hand from the earlier Cap Table's reports." }}
          send={(body, key) => apiRequest(api.routes.markTaxYear, { ...params, body: { taxYear: body.taxYear, confirmation: body.confirmation, note: body.note! }, idempotencyKey: key })}
          done={() => `${taxYear} marked as handled outside Cap Table`} onClose={close} onDone={done}>
          <p>Drops the year's {drafts.length} {drafts.length === 1 ? "draft" : "drafts"} and keeps the ledger's list of its forms, without tax ids, to compare with the forms made outside. Prepare, Issue and Export then refuse for {taxYear}, and its corrections are made outside too.</p>
        </TaxYearDialog>
      );
    case "accept":
      return (
        <TaxYearDialog title={`Accept the ledger's list for ${taxYear}`} taxYear={taxYear} confirmLabel="Accept the list"
          note={{ label: "Note", hint: "What was corrected or filed outside for the change." }}
          send={(body, key) => apiRequest(api.routes.acceptTaxYear, { ...params, body: { taxYear: body.taxYear, confirmation: body.confirmation, note: body.note! }, idempotencyKey: key })}
          done={() => "The current list is kept"} onClose={close} onDone={done}>
          <p>The ledger's current list of {taxYear}'s forms replaces the one kept, so Needs attention clears until it changes again.</p>
        </TaxYearDialog>
      );
    case "clear":
      return (
        <TaxYearDialog title={`Clear ${taxYear}'s mark`} taxYear={taxYear} confirmLabel="Clear the mark" danger
          send={(body, key) => apiRequest(api.routes.clearTaxYear, { ...params, body: { taxYear: body.taxYear, confirmation: body.confirmation }, idempotencyKey: key })}
          done={() => `${taxYear} is no longer marked`} onClose={close} onDone={done}>
          <p>Prepare, Issue and Export then run for {taxYear} in Cap Table.</p>
        </TaxYearDialog>
      );
    case "settings":
      return <TaxSettingsDialog settings={data.settings} onClose={close} onDone={done} />;
    case "correct":
    case "mailed":
      return <TaxFormDialog form={dialog.form} action={dialog.kind} onClose={close} onDone={done} />;
    case "record":
      return <RecordUploadDialog upload={dialog.upload} onClose={close} onDone={done} />;
    case "submit":
      return <SubmitCorrectionDialog entry={dialog.entry} taxYear={taxYear} onClose={close} onDone={done} />;
    case "settle":
      return <SettleErrorDialog uploadId={dialog.uploadId} record={dialog.record} onClose={close} onDone={done} />;
    default:
      return null;
  }
}

/** A form the next export sends: issued, not filed, not waiting in an upload, and not zeroed. */
const exportable = (form: api.TaxForm) => form.status === "issued" && form.filing === "not_filed" && !form.zeroed;

function boxes(form: api.TaxForm) {
  return `${form.boxes.shares} shares at $${form.boxes.exercisePrice ?? "?"} (FMV $${form.boxes.fmv ?? "?"})`;
}

function TaxYear({ data, open }: { data: api.TaxFormsResponse; open: (dialog: Dialog) => void }) {
  const { orgId, format } = useWorkspace();
  const when = (at: number) => format.date(format.localDate(at));
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const mark = data.mark;
  const drafts = data.forms.filter((form) => form.status === "draft");
  const issued = data.forms.filter((form) => form.status !== "draft");
  const paper = data.forms.filter((form) => form.status === "issued" && form.delivery === "paper" && form.mailedAt === null);
  const download = async (run: () => Promise<string>) => {
    setDownloadError(null);
    try {
      await run();
    } catch (failure) {
      setDownloadError(describeError(failure));
    }
  };
  const copyB = (form: api.TaxForm) => download(() => saveFile(api.routes.downloadDocument, { params: { orgId, id: form.copyBDocumentId! } }, `Form 3921 ${form.taxYear} ${form.accountNumber}.pdf`));
  const columns: Column<api.TaxForm>[] = [
    { key: "holder", label: "Holder", render: (form) => form.stakeholderName, compare: byText((form) => form.stakeholderName) },
    { key: "account", label: "Account number", render: (form) => <span className="font-mono text-xs">{form.accountNumber}</span> },
    { key: "exercise", label: "Exercised", render: (form) => formatDate(form.boxes.exerciseDate), compare: byText((form) => form.boxes.exerciseDate) },
    { key: "boxes", label: "Boxes 3 to 5", render: boxes },
    { key: "tin", label: "Tax id", render: (form) => (form.tinLast4 ? `•••${form.tinLast4}` : <Badge tone="amber">Missing</Badge>) },
    {
      key: "status", label: "Status", render: (form) => (
        <div className="flex flex-col items-start gap-1">
          <span className="flex flex-wrap gap-1">
            <Badge tone={form.status === "issued" ? "green" : form.status === "draft" ? "blue" : "grey"}>{form.status === "draft" ? "Draft" : form.status === "issued" ? "Issued" : "Superseded"}</Badge>
            {form.correctsId ? <Badge tone="teal">CORRECTED</Badge> : null}
            {form.zeroed ? <Badge tone="grey">Zero amounts</Badge> : null}
          </span>
          {form.checks.map((check) => <span key={check} className="text-xs text-amber-700 dark:text-amber-400">{api.TAX_FORM_CHECK_LABELS[check]}</span>)}
          {form.needsCorrection ? <Badge tone="amber">{NEEDS_CORRECTION[form.needsCorrection]}</Badge> : null}
        </div>
      ),
    },
    {
      key: "delivery", label: "Copy B", render: (form) => (form.delivery === null ? "—" : form.delivery === "electronic" ? "E-mailed"
        : form.mailedAt ? `Mailed ${when(form.mailedAt)}` : "To mail"),
    },
    { key: "filing", label: "IRS", render: (form) => (form.status === "draft" ? "—" : FILING[form.filing]) },
    {
      key: "actions", label: "Actions", render: (form) => (
        <div className="flex flex-wrap gap-1">
          {form.copyBDocumentId ? <Button type="button" variant="ghost" size="sm" aria-label={`Copy B of ${form.accountNumber}`} onClick={() => void copyB(form)}>Copy B</Button> : null}
          {form.status === "issued" && form.needsCorrection && !mark ? (
            <WriteButton size="sm" kind="secondary" adminOnly label="Correct" ariaLabel={`Correct ${form.accountNumber}`} onClick={() => open({ kind: "correct", form })} />
          ) : null}
          {form.status === "issued" && form.delivery === "paper" && form.mailedAt === null ? (
            <WriteButton size="sm" adminOnly label="Mailed" ariaLabel={`Record ${form.accountNumber} mailed`} onClick={() => open({ kind: "mailed", form })} />
          ) : null}
        </div>
      ),
    },
  ];
  return (
    <>
      <DescriptionList split label={`Tax year ${data.taxYear}`} rows={[
        ["Copy B to employees by", formatDate(data.deadlines.copyB)],
        ["Copy A through IRIS by", formatDate(data.deadlines.copyAElectronic)],
        ["Box 6", data.settings.box6 ? `${data.settings.box6.name} (EIN ${data.settings.box6.ein})` : "Blank: the company's own stock"],
        ["Electronic statements", data.settings.disclosure ? `Offered under disclosure ${data.settings.disclosure.version}; ${data.consents} ${data.consents === 1 ? "holder has" : "holders have"} consented` : "Not offered: every Copy B goes on paper"],
      ]} />
      {downloadError ? <Banner kind="danger" title="Couldn't download">{downloadError}</Banner> : null}
      {mark ? (
        <Banner kind={mark.changed ? "warn" : "info"} title={`${data.taxYear} is handled outside Cap Table`}
          action={(
            <div className="flex flex-wrap gap-2">
              {mark.changed ? <WriteButton size="sm" kind="secondary" adminOnly label="Accept the current list" onClick={() => open({ kind: "accept" })} /> : null}
              <WriteButton size="sm" kind="secondary" adminOnly label="Clear the mark" onClick={() => open({ kind: "clear" })} />
            </div>
          )}>
          {mark.note} Marked{mark.markedBy ? ` by ${mark.markedBy}` : ""} on {when(mark.markedAt)}; the list kept holds {mark.kept} {mark.kept === 1 ? "form" : "forms"}.
          {mark.changed ? " The ledger's list changed since it was kept: correct or file the difference outside, then accept the current list." : ""}
        </Banner>
      ) : null}
      {!mark && data.unprepared > 0 ? (
        <Banner kind="warn" title={`${data.unprepared} ${data.unprepared === 1 ? "draft differs" : "drafts differ"} from the ledger`}>Prepare brings the drafts in line before they are issued.</Banner>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {!mark ? (
          <>
            <WriteButton kind="secondary" size="sm" adminOnly label="Prepare" onClick={() => open({ kind: "prepare" })} />
            <WriteButton kind="primary" size="sm" adminOnly label="Issue" disabledReason={drafts.some((form) => form.checks.length === 0) ? undefined : "No draft passes its checks"} onClick={() => open({ kind: "issue" })} />
            <WriteButton kind="secondary" size="sm" adminOnly label="Export for IRIS" disabledReason={data.forms.some(exportable) ? undefined : "No issued form waits to be filed"} onClick={() => open({ kind: "export" })} />
          </>
        ) : null}
        <Button type="button" variant="outline" size="sm" disabled={paper.length === 0} title={paper.length === 0 ? "No paper Copy B waits to be mailed" : undefined}
          onClick={() => void download(() => saveFile(api.routes.downloadTaxFormPrintPack, { params: { orgId }, query: { taxYear: data.taxYear } }, `Form 3921 ${data.taxYear} print pack.pdf`))}>
          Print pack ({paper.length})
        </Button>
        <WriteButton kind="ghost" size="sm" adminOnly label="Tax settings" onClick={() => open({ kind: "settings" })} />
        {!mark && issued.length === 0 && data.uploads.length === 0 ? (
          <WriteButton kind="ghost" size="sm" adminOnly label="Mark as handled outside" onClick={() => open({ kind: "mark" })} />
        ) : null}
      </div>
      <SectionTitle>Forms</SectionTitle>
      <DataTable id="tax-forms" label={`Forms 3921 for ${data.taxYear}`} rows={data.forms} rowKey={(form) => form.id} columns={columns} paginate={false}
        search={(form) => `${form.stakeholderName} ${form.accountNumber}`} searchPlaceholder="Search by holder or account number"
        empty={mark ? "Marked as handled outside Cap Table." : `No forms for ${data.taxYear} yet: Prepare writes them from the ledger.`} />
      {data.corrections.length ? (
        <>
          <SectionTitle>Corrections for the IRIS portal</SectionTitle>
          <p className="text-sm text-muted-foreground">Each form below was filed, then corrected. Enter its correction in the IRIS portal, then record the receipt id here.</p>
          <ItemGroup className="gap-2">
            {data.corrections.map((entry) => (
              <Item key={entry.recordId} variant="outline" size="sm">
                <ItemContent>
                  <ItemTitle>{entry.stakeholderName} · <span className="font-mono text-xs">{entry.accountNumber}</span>{entry.zeroed ? " · zero amounts" : ""}</ItemTitle>
                  <ItemDescription>{CORRECTION_STATES[entry.state]}</ItemDescription>
                </ItemContent>
                {entry.state !== "waiting" ? (
                  <ItemActions><WriteButton size="sm" kind="secondary" adminOnly label="Record submission" onClick={() => open({ kind: "submit", entry })} /></ItemActions>
                ) : null}
              </Item>
            ))}
          </ItemGroup>
        </>
      ) : null}
      {data.uploads.length ? (
        <>
          <SectionTitle>IRIS uploads</SectionTitle>
          <ItemGroup className="gap-2">
            {[...data.uploads].reverse().map((upload) => (
              <Item key={upload.id} variant="outline" size="sm" className="flex-col items-stretch">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <ItemContent>
                    <ItemTitle>
                      {upload.kind === "export" ? "Export" : "Correction"} · {upload.count} {upload.count === 1 ? "form" : "forms"} ·{" "}
                      {api.TAX_FORM_UPLOAD_STATE_LABELS[upload.state]}{upload.receiptId ? ` · receipt ${upload.receiptId}` : ""}
                    </ItemTitle>
                    <ItemDescription>
                      Made {when(upload.createdAt)}{upload.createdBy ? ` by ${upload.createdBy}` : ""}
                      {upload.note ? ` · ${upload.note}` : ""}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions><WriteButton size="sm" kind="secondary" adminOnly label="Record status" onClick={() => open({ kind: "record", upload })} /></ItemActions>
                </div>
                <ul className="flex flex-col gap-1 text-sm">
                  {upload.records.map((record) => (
                    <li key={record.recordId} className="flex flex-wrap items-center gap-2">
                      <Badge tone={RESULT_TONES[record.result]}>{record.result.replace("_", " ")}</Badge>
                      {record.stakeholderName} · <span className="font-mono text-xs">{record.accountNumber}</span>
                      {record.settledNote ? <span className="text-muted-foreground">Settled: {record.settledNote}</span> : null}
                      {record.result === "error" && record.settledNote === null ? (
                        <WriteButton size="xs" adminOnly label="Settle" ariaLabel={`Settle the IRIS error of ${record.accountNumber}`} onClick={() => open({ kind: "settle", uploadId: upload.id, record })} />
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Item>
            ))}
          </ItemGroup>
        </>
      ) : null}
    </>
  );
}

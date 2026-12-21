import { api, engine } from "#shared";
import { sha256Hex } from "../crypto.ts";
import { stateAt, type LoadedLedger } from "../read/ledger.ts";
import type { OrgRow } from "../read/org.ts";

// A tax year's Form 3921s (docs/architecture.md, Form 3921): what the engine says each one holds now, the checks that
// keep a draft from being issued, and where each chain stands with the IRS. Pure reads: the routes write.

export interface FormContent {
  transferor: { name: string; address: api.Address | null; ein: string | null };
  recipient: { name: string; address: api.Address | null };
  boxes: {
    grantDate: string;
    exerciseDate: string;
    exercisePrice: string | null;
    fmv: string | null;
    shares: string;
    box6: { name: string; address: api.Address; ein: string } | null;
  };
}

export interface RecordRow {
  id: string;
  org_id: string;
  tax_year: number;
  stakeholder_id: string;
  exercise_transaction_id: string;
  command_id: string;
  option_security_id: string;
  resulting_security_id: string;
  account_number: string;
  status: "draft" | "issued" | "superseded";
  corrects_id: string | null;
  zeroed: number;
  content: string;
  tin_last4: string | null;
  non_us: number;
  checks: string;
  copy_b_document_id: string | null;
  delivery: "electronic" | "paper" | null;
  notified_at: number | null;
  mailed_at: number | null;
  mailed_by: string | null;
  created_at: number;
  issued_at: number | null;
  issued_by: string | null;
  version: number;
}

/** What the engine says one form holds now, with its recipient's current details and checks. */
export interface FreshForm {
  key: string;
  taxYear: number;
  stakeholderId: string;
  exerciseTransactionId: string;
  commandId: string;
  optionSecurityId: string;
  resultingSecurityId: string;
  content: FormContent;
  tinLast4: string | null;
  /** When the recipient's tax id was last set to another number. */
  tinReplacedAt: number | null;
  nonUs: boolean;
  checks: (typeof api.TAX_FORM_CHECKS)[number][];
}

export const formKey = (exerciseTransactionId: string, resultingSecurityId: string) => `${exerciseTransactionId}:${resultingSecurityId}`;

/** Each form's own account number: the tax year and 16 hex digits of the exercise and share it is for. */
export async function accountNumber(taxYear: number, exerciseTransactionId: string, resultingSecurityId: string): Promise<string> {
  return `${taxYear}${(await sha256Hex(formKey(exerciseTransactionId, resultingSecurityId))).slice(0, 16).toUpperCase()}`;
}

function parseAddress(raw: string | null): api.Address | null {
  if (!raw) return null;
  const parsed = api.addressSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

export interface TaxInputs {
  org: Pick<OrgRow, "id" | "legal_name" | "ein" | "address">;
  box6: FormContent["boxes"]["box6"];
  stakeholders: Map<string, { name: string; address: api.Address | null }>;
  tinLast4: Map<string, string>;
  tinReplacedAt: Map<string, number | null>;
}

/** The company, Box 6, the stakeholders' names and addresses, and the last four digits of their tax ids. */
export async function taxInputs(db: D1Database, org: TaxInputs["org"]): Promise<TaxInputs> {
  const settings = await db.prepare("SELECT box6 FROM company_tax_settings WHERE org_id = ?").bind(org.id).first<{ box6: string | null }>();
  const { results: people } = await db.prepare("SELECT id, display_name, legal_name, address FROM stakeholders WHERE org_id = ?")
    .bind(org.id).all<{ id: string; display_name: string; legal_name: string | null; address: string | null }>();
  const { results: tins } = await db.prepare("SELECT stakeholder_id, last4, replaced_at FROM stakeholder_tax_ids WHERE org_id = ?")
    .bind(org.id).all<{ stakeholder_id: string; last4: string; replaced_at: number | null }>();
  return {
    org,
    box6: settings?.box6 ? JSON.parse(settings.box6) as FormContent["boxes"]["box6"] : null,
    stakeholders: new Map(people.map((row) => [row.id, { name: row.legal_name ?? row.display_name, address: parseAddress(row.address) }])),
    tinLast4: new Map(tins.map((row) => [row.stakeholder_id, row.last4])),
    tinReplacedAt: new Map(tins.map((row) => [row.stakeholder_id, row.replaced_at])),
  };
}

/** The ledger as it stands today, at its head: what the year's forms are made from. */
export function stateToday(ledger: LoadedLedger, today: string): engine.LedgerState {
  return stateAt(ledger, { asOf: today });
}

/** The year's forms as the engine finds them now (unreversed exercises, at the ledger's head). */
export function freshForms(state: engine.LedgerState, taxYear: number, inputs: TaxInputs): FreshForm[] {
  const companyAddress = parseAddress(inputs.org.address);
  return engine.form3921Records(state, taxYear).map((record) => {
    const person = inputs.stakeholders.get(record.stakeholderId) ?? { name: "Unknown stakeholder", address: null };
    const tinLast4 = inputs.tinLast4.get(record.stakeholderId) ?? null;
    const content: FormContent = {
      transferor: { name: inputs.org.legal_name, address: companyAddress, ein: inputs.org.ein },
      recipient: { name: person.name, address: person.address },
      boxes: {
        grantDate: record.grantDate,
        exerciseDate: record.exerciseDate,
        exercisePrice: record.exercisePricePerShare?.toString() ?? null,
        fmv: record.fmvPerShare?.toString() ?? null,
        shares: record.shares.toString(),
        box6: inputs.box6,
      },
    };
    const checks: FreshForm["checks"] = [];
    if (tinLast4 === null) checks.push("MISSING_TIN");
    if (person.address === null) checks.push("MISSING_ADDRESS");
    if (content.boxes.fmv === null) checks.push("MISSING_FMV");
    if (content.boxes.exercisePrice === null) checks.push("MISSING_EXERCISE_PRICE");
    if (!inputs.org.ein) checks.push("MISSING_COMPANY_EIN");
    if (companyAddress === null) checks.push("MISSING_COMPANY_ADDRESS");
    if (record.nonUsHolder) checks.push("NON_US_HOLDER");
    return {
      key: formKey(record.exerciseTransactionId, record.resultingSecurityId),
      taxYear,
      stakeholderId: record.stakeholderId,
      exerciseTransactionId: record.exerciseTransactionId,
      commandId: record.commandId,
      optionSecurityId: record.optionSecurityId,
      resultingSecurityId: record.resultingSecurityId,
      content,
      tinLast4,
      tinReplacedAt: inputs.tinReplacedAt.get(record.stakeholderId) ?? null,
      nonUs: record.nonUsHolder,
      checks,
    };
  });
}

/** A form's zeroed content: the IRS's remedy for one issued in error. */
export function zeroedContent(content: FormContent): FormContent {
  return { ...content, boxes: { ...content.boxes, exercisePrice: "0", fmv: "0", shares: "0" } };
}

/** The list a year marked as handled outside keeps: each form's stakeholder, exercise and Boxes 1 to 6, no tax ids. */
export function keptList(forms: readonly FreshForm[]): unknown[] {
  return forms.map((form) => ({
    stakeholderId: form.stakeholderId, exerciseTransactionId: form.exerciseTransactionId, resultingSecurityId: form.resultingSecurityId,
    boxes: form.content.boxes,
  })).sort((a, b) => (formKey(a.exerciseTransactionId, a.resultingSecurityId) < formKey(b.exerciseTransactionId, b.resultingSecurityId) ? -1 : 1));
}

/** A form's content without the addresses: what a correction is for. An address change alone needs no CORRECTED form. */
function correctable(content: FormContent, tinLast4: string | null) {
  return {
    transferor: { name: content.transferor.name, ein: content.transferor.ein },
    recipient: content.recipient.name,
    boxes: content.boxes,
    tinLast4,
  };
}

/** Whether an issued form's recipient has had their tax id replaced by another number since the form was issued. */
export function tinChangedSince(row: Pick<RecordRow, "issued_at">, tinReplacedAt: number | null): boolean {
  return row.issued_at !== null && tinReplacedAt !== null && tinReplacedAt > row.issued_at;
}

/**
 * Whether an issued form still says what the ledger and the holder's details say now. A tax id no longer on file was
 * cleared by housekeeping or left out of a restore: the form still carries the one it was issued with.
 */
export function sameForm(row: RecordRow, fresh: FreshForm): boolean {
  return JSON.stringify(correctable(contentOf(row), row.tin_last4)) === JSON.stringify(correctable(fresh.content, fresh.tinLast4 ?? row.tin_last4))
    && !tinChangedSince(row, fresh.tinReplacedAt);
}

export function contentOf(row: RecordRow): FormContent {
  return JSON.parse(row.content) as FormContent;
}

export interface UploadRow {
  id: string;
  org_id: string;
  tax_year: number;
  kind: "export" | "correction";
  record_count: number;
  state: (typeof api.TAX_FORM_UPLOAD_STATES)[number];
  receipt_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: number;
  updated_by: string | null;
  updated_at: number;
  version: number;
  seq: number;
}

export interface UploadResultRow {
  upload_id: string;
  record_id: string;
  result: (typeof api.TAX_FORM_RECORD_RESULTS)[number];
  settled_note: string | null;
  settled_at: number | null;
  /** The upload's order: later uploads come after. */
  seq: number;
}

export interface MarkRow {
  org_id: string;
  tax_year: number;
  note: string;
  kept: string;
  named_holders: string;
  marked_by: string | null;
  marked_at: number;
  accepted_by: string | null;
  accepted_at: number | null;
  accepted_note: string | null;
  version: number;
}

export interface YearData {
  records: RecordRow[];
  uploads: UploadRow[];
  results: UploadResultRow[];
  mark: MarkRow | null;
}

/** A tax year's records, IRIS uploads with each record's results, and its mark. */
export async function loadYear(db: D1Database, orgId: string, taxYear: number): Promise<YearData> {
  const [records, uploads, results, mark] = await Promise.all([
    db.prepare("SELECT * FROM tax_form_records WHERE org_id = ? AND tax_year = ? ORDER BY created_at, rowid").bind(orgId, taxYear).all<RecordRow>(),
    db.prepare("SELECT *, rowid AS seq FROM tax_form_uploads WHERE org_id = ? AND tax_year = ? ORDER BY rowid").bind(orgId, taxYear).all<UploadRow>(),
    db.prepare(
      `SELECT r.upload_id, r.record_id, r.result, r.settled_note, r.settled_at, u.rowid AS seq
       FROM tax_form_upload_records r JOIN tax_form_uploads u ON u.org_id = r.org_id AND u.id = r.upload_id
       WHERE r.org_id = ? AND u.tax_year = ? ORDER BY u.rowid`,
    ).bind(orgId, taxYear).all<UploadResultRow>(),
    db.prepare("SELECT * FROM tax_year_marks WHERE org_id = ? AND tax_year = ?").bind(orgId, taxYear).first<MarkRow>(),
  ]);
  return { records: records.results, uploads: uploads.results, results: results.results, mark };
}

/** The chains of a year's records: head first, then each correction. */
export function chainsOf(rows: readonly RecordRow[]): RecordRow[][] {
  const byCorrects = new Map(rows.filter((row) => row.corrects_id !== null).map((row) => [row.corrects_id!, row]));
  return rows.filter((row) => row.corrects_id === null).map((head) => {
    const chain = [head];
    let next = byCorrects.get(head.id);
    while (next) {
      chain.push(next);
      next = byCorrects.get(next.id);
    }
    return chain;
  });
}

/** Where one chain stands: its current record, the record IRIS accepted, and an upload of it still waiting. */
export interface ChainView {
  key: string;
  chain: RecordRow[];
  head: RecordRow;
  current: RecordRow;
  /** The record whose latest result is accepted (or accepted with an error), in the latest such upload. */
  accepted: UploadResultRow | null;
  /** A record of the chain in an upload not yet answered (made, or submitted): no record is in two at once. */
  waiting: UploadResultRow | null;
  /** The current record's latest result, if it was in an upload. */
  currentResult: UploadResultRow | null;
}

export function chainViews(data: YearData): ChainView[] {
  const latest = new Map<string, UploadResultRow>();
  for (const row of data.results) latest.set(row.record_id, row);
  return chainsOf(data.records).map((chain) => {
    const results = chain.map((row) => latest.get(row.id)).filter((row): row is UploadResultRow => row !== undefined);
    const accepted = results.filter((row) => row.result === "accepted" || row.result === "error").sort((a, b) => b.seq - a.seq)[0] ?? null;
    const current = chain[chain.length - 1]!;
    return {
      key: formKey(chain[0]!.exercise_transaction_id, chain[0]!.resulting_security_id),
      chain,
      head: chain[0]!,
      current,
      accepted,
      waiting: results.find((row) => row.result === "pending") ?? null,
      currentResult: latest.get(current.id) ?? null,
    };
  });
}

/** A chain is filed while the latest IRIS result of one of its records is accepted (with or without errors). */
export const filed = (view: ChainView) => view.accepted !== null;

/**
 * An export's originals: each chain not filed sends its current issued record, unless it waits in an upload or is
 * zeroed (a zeroed form of a chain never filed goes nowhere: the employee's CORRECTED Copy B is all it needs).
 */
export function exportable(view: ChainView): boolean {
  return !filed(view) && view.current.status === "issued" && view.current.zeroed === 0 && view.waiting === null;
}

/** A filed chain whose current record isn't the one IRIS accepted: its correction, for the IRIS portal. */
export function correctionState(view: ChainView): "to_submit" | "waiting" | "rejected" | null {
  if (!filed(view) || view.current.status !== "issued" || view.current.id === view.accepted!.record_id) return null;
  if (view.currentResult?.result === "pending") return "waiting";
  if (view.currentResult?.result === "rejected") return "rejected";
  return "to_submit";
}

/** Why an issued form needs a correction now, if it does. */
export function needsCorrection(view: ChainView, fresh: FreshForm | undefined): api.TaxForm["needsCorrection"] {
  const current = view.current;
  if (current.status !== "issued") return null;
  if (view.accepted?.record_id === current.id && view.accepted.result === "error" && view.accepted.settled_at === null) return "iris_errors";
  if (fresh === undefined) return current.zeroed === 1 ? null : "exercise_reversed";
  return current.zeroed === 1 || !sameForm(current, fresh) ? "details_changed" : null;
}

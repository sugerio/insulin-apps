import "./zod-config.ts";
import { z } from "zod";
import { addressSchema } from "./common.ts";
import { epochMsSchema, isoDateSchema, sha256HexSchema, uuidSchema, versionSchema } from "./primitives.ts";

// Form 3921 (the API contract): the company's tax settings, holders' tax ids (only ever their last four digits), consent
// to electronic statements, a tax year's forms, the IRIS uploads and the years handled outside Cap Table. Every write
// is an app admin's, in a browser, except a holder's own tax id and consent.

export const TAX_ID_KINDS = ["SSN", "ITIN"] as const;
export const taxIdKindSchema = z.enum(TAX_ID_KINDS);
export type TaxIdKind = z.infer<typeof taxIdKindSchema>;
export const TAX_ID_SOURCES = ["admin", "csv", "holder"] as const;
export const TAX_ID_KIND_LABELS: Record<TaxIdKind, string> = { SSN: "SSN", ITIN: "ITIN" };

/**
 * Nine digits, with or without dashes and spaces. An ITIN starts with 9 and has 50–65, 70–88, 90–92 or 94–99 as its
 * fourth and fifth digits; an SSN never starts with 9, 000 or 666, and has no 00 group or 0000 serial.
 */
export function tinProblem(kind: TaxIdKind, value: string): string | null {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^\d{9}$/.test(digits)) return "Enter 9 digits";
  if (kind === "ITIN") {
    const group = Number(digits.slice(3, 5));
    const valid = digits.startsWith("9") && ((group >= 50 && group <= 65) || (group >= 70 && group <= 88) || (group >= 90 && group <= 92) || group >= 94);
    return valid ? null : "This isn't an ITIN: it starts with 9, and its fourth and fifth digits are 50–65, 70–88, 90–92 or 94–99";
  }
  if (digits.startsWith("9") || digits.startsWith("000") || digits.startsWith("666") || digits.slice(3, 5) === "00" || digits.slice(5) === "0000") {
    return "This isn't a valid SSN";
  }
  return null;
}

export const normalizedTin = (value: string) => value.replace(/[\s-]/g, "");

/** `PUT …/stakeholders/:id/tax-id` and the holder's own: the kind and the number, checked, never echoed. */
export const setTaxIdRequestSchema = z.strictObject({ kind: taxIdKindSchema, tin: z.string().max(20) }).superRefine((value, ctx) => {
  const problem = tinProblem(value.kind, value.tin);
  if (problem) ctx.addIssue({ code: "custom", path: ["tin"], message: problem });
});
export type SetTaxIdRequest = z.output<typeof setTaxIdRequestSchema>;

/** A tax id as every read shows it: the kind and the last four digits, never more. */
export const taxIdSchema = z.strictObject({
  kind: taxIdKindSchema,
  last4: z.string().regex(/^\d{4}$/),
  source: z.enum(TAX_ID_SOURCES),
  setAt: epochMsSchema,
});
export type TaxId = z.infer<typeof taxIdSchema>;
/** `GET`/`PUT …/stakeholders/:id/tax-id`: the stakeholder's tax id as reads show it, or none. */
export const stakeholderTaxIdResponseSchema = z.strictObject({ taxId: taxIdSchema.nullable() });
export type StakeholderTaxIdResponse = z.infer<typeof stakeholderTaxIdResponseSchema>;

/** `POST …/tax-ids/import`: rows the browser parsed from a CSV, in batches; no file is sent or kept. */
export const importTaxIdsRequestSchema = z.strictObject({
  rows: z.array(z.strictObject({
    line: z.number().int().min(1),
    /** The stakeholder's e-mail address or id. */
    stakeholder: z.string().trim().min(1).max(254),
    kind: z.string().max(10),
    tin: z.string().max(20),
    address: addressSchema.optional(),
  })).min(1).max(200),
});
export type ImportTaxIdsRequest = z.output<typeof importTaxIdsRequestSchema>;
export const importTaxIdsResponseSchema = z.object({
  saved: z.number().int().nonnegative(),
  addressesSaved: z.number().int().nonnegative(),
  refused: z.array(z.object({ line: z.number().int().min(1), message: z.string() })),
});
export type ImportTaxIdsResponse = z.infer<typeof importTaxIdsResponseSchema>;

const einSchema = z.string().regex(/^\d{2}-\d{7}$/, "Use the EIN as 12-3456789");
const box6Schema = z.strictObject({ name: z.string().trim().min(1).max(200), address: addressSchema, ein: einSchema });

/** The company's tax settings: Box 6's corporation (only when it isn't the company) and the consent disclosure. */
export const taxSettingsSchema = z.object({
  box6: box6Schema.nullable(),
  disclosure: z.object({ text: z.string(), version: z.string(), sha256: sha256HexSchema }).nullable(),
  version: z.number().int().nonnegative(),
});
export type TaxSettings = z.infer<typeof taxSettingsSchema>;
export const saveTaxSettingsRequestSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  box6: box6Schema.nullable(),
  disclosure: z.strictObject({ text: z.string().trim().min(1).max(20_000), version: z.string().trim().min(1).max(40) }).nullable(),
});
export type SaveTaxSettingsRequest = z.output<typeof saveTaxSettingsRequestSchema>;

export const TAX_FORM_STATUSES = ["draft", "issued", "superseded"] as const;
export const taxFormStatusSchema = z.enum(TAX_FORM_STATUSES);
export const TAX_FORM_DELIVERIES = ["electronic", "paper"] as const;
export const TAX_FORM_CHECKS = ["MISSING_TIN", "MISSING_ADDRESS", "MISSING_FMV", "MISSING_EXERCISE_PRICE", "MISSING_COMPANY_EIN", "MISSING_COMPANY_ADDRESS", "NON_US_HOLDER"] as const;
export const TAX_FORM_CHECK_LABELS: Record<(typeof TAX_FORM_CHECKS)[number], string> = {
  MISSING_TIN: "No tax id",
  MISSING_ADDRESS: "No address",
  MISSING_FMV: "No FMV on the exercise date",
  MISSING_EXERCISE_PRICE: "No exercise price",
  MISSING_COMPANY_EIN: "The company has no EIN",
  MISSING_COMPANY_ADDRESS: "The company has no address",
  NON_US_HOLDER: "Non-US holder: handle by hand, with counsel",
};

const boxesSchema = z.strictObject({
  grantDate: isoDateSchema,
  exerciseDate: isoDateSchema,
  exercisePrice: z.string().nullable(),
  fmv: z.string().nullable(),
  shares: z.string(),
  box6: box6Schema.nullable(),
});

/** Where a form's chain stands with the IRS. */
export const TAX_FORM_FILING = ["not_filed", "in_upload", "filed"] as const;

export const taxFormSchema = z.strictObject({
  id: uuidSchema,
  taxYear: z.number().int(),
  status: taxFormStatusSchema,
  stakeholderId: uuidSchema,
  stakeholderName: z.string(),
  exerciseTransactionId: uuidSchema,
  accountNumber: z.string(),
  correctsId: uuidSchema.nullable(),
  zeroed: z.boolean(),
  boxes: boxesSchema,
  recipientAddress: addressSchema.nullable(),
  tinLast4: z.string().nullable(),
  checks: z.array(z.enum(TAX_FORM_CHECKS)),
  copyBDocumentId: uuidSchema.nullable(),
  delivery: z.enum(TAX_FORM_DELIVERIES).nullable(),
  notifiedAt: epochMsSchema.nullable(),
  mailedAt: epochMsSchema.nullable(),
  issuedAt: epochMsSchema.nullable(),
  filing: z.enum(TAX_FORM_FILING),
  /** The ledger or the holder's details changed since issue, the exercise was reversed, or IRIS found errors: correct it. */
  needsCorrection: z.enum(["details_changed", "exercise_reversed", "iris_errors"]).nullable(),
  version: versionSchema,
});
export type TaxForm = z.infer<typeof taxFormSchema>;

export const TAX_FORM_UPLOAD_KINDS = ["export", "correction"] as const;
export const TAX_FORM_UPLOAD_STATES = ["pending", "not_uploaded", "submitted", "accepted", "accepted_with_errors", "partly_accepted", "rejected"] as const;
export const taxFormUploadStateSchema = z.enum(TAX_FORM_UPLOAD_STATES);
export const TAX_FORM_UPLOAD_STATE_LABELS: Record<(typeof TAX_FORM_UPLOAD_STATES)[number], string> = {
  pending: "Made, not recorded yet",
  not_uploaded: "Not uploaded",
  submitted: "Submitted, waiting for IRIS",
  accepted: "Accepted",
  accepted_with_errors: "Accepted with errors",
  partly_accepted: "Partly accepted",
  rejected: "Rejected",
};
export const TAX_FORM_RECORD_RESULTS = ["pending", "accepted", "error", "rejected", "not_uploaded"] as const;

export const taxFormUploadSchema = z.object({
  id: uuidSchema,
  taxYear: z.number().int(),
  kind: z.enum(TAX_FORM_UPLOAD_KINDS),
  count: z.number().int().nonnegative(),
  state: taxFormUploadStateSchema,
  receiptId: z.string().nullable(),
  note: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: epochMsSchema,
  updatedBy: z.string().nullable(),
  updatedAt: epochMsSchema,
  records: z.array(z.object({ recordId: uuidSchema, accountNumber: z.string(), stakeholderName: z.string(), result: z.enum(TAX_FORM_RECORD_RESULTS), settledNote: z.string().nullable() })),
  version: versionSchema,
});
export type TaxFormUpload = z.infer<typeof taxFormUploadSchema>;

/** A tax year an app admin marked as handled outside Cap Table. */
export const taxYearMarkSchema = z.object({
  taxYear: z.number().int(),
  note: z.string(),
  markedBy: z.string().nullable(),
  markedAt: epochMsSchema,
  acceptedAt: epochMsSchema.nullable(),
  acceptedNote: z.string().nullable(),
  /** How many forms the kept list holds. */
  kept: z.number().int().nonnegative(),
  /** The engine's list for the year differs from the one kept: a correction or a new form is due outside. */
  changed: z.boolean(),
});
export type TaxYearMark = z.infer<typeof taxYearMarkSchema>;

export const taxFormsResponseSchema = z.object({
  taxYear: z.number().int(),
  deadlines: z.object({ copyB: isoDateSchema, copyAElectronic: isoDateSchema }),
  mark: taxYearMarkSchema.nullable(),
  /** The engine's forms for the year that have no draft or issued record yet, or whose draft differs: run Prepare. */
  unprepared: z.number().int().nonnegative(),
  forms: z.array(taxFormSchema),
  uploads: z.array(taxFormUploadSchema),
  /** Each filed chain's pending correction, for the IRIS portal's correction flow. */
  corrections: z.array(z.object({
    recordId: uuidSchema, accountNumber: z.string(), stakeholderName: z.string(), zeroed: z.boolean(),
    state: z.enum(["to_submit", "waiting", "rejected"]), uploadId: uuidSchema.nullable(),
  })),
  settings: taxSettingsSchema,
  /** Holders whose latest answer is consent to electronic statements, under the disclosure now set. */
  consents: z.number().int().nonnegative(),
});
export type TaxFormsResponse = z.infer<typeof taxFormsResponseSchema>;
/** `POST …/tax-forms/issue` issues a slice of the drafts that pass their checks per call: run it again for the rest. */
export const TAX_FORMS_ISSUED_PER_CALL = 50;
/** What a write on the Tax forms page answers: the year, and how many forms or records it changed. The page reads again. */
export const taxFormsActionResponseSchema = z.object({ taxYear: z.number().int(), changed: z.number().int().nonnegative() });
export type TaxFormsActionResponse = z.infer<typeof taxFormsActionResponseSchema>;
export const issueTaxFormsResponseSchema = taxFormsActionResponseSchema.extend({
  /** Drafts that pass their checks and are still to issue: call Issue again. */
  remaining: z.number().int().nonnegative(),
});
export type IssueTaxFormsResponse = z.infer<typeof issueTaxFormsResponseSchema>;
export const taxFormsQuerySchema = z.strictObject({ taxYear: z.coerce.number().int().min(2000).max(2100) });
/** `GET …/tax-forms/print-pack`: one PDF of the year's issued paper forms not mailed yet, or of the forms named. */
export const taxFormPrintPackQuerySchema = z.strictObject({
  taxYear: z.coerce.number().int().min(2000).max(2100),
  ids: z.string().max(4000).optional(),
});

export const taxYearRequestSchema = z.strictObject({ taxYear: z.number().int().min(2000).max(2100) });
/** Typing the tax year, for Issue, Export, marking and accepting. */
export const confirmedTaxYearRequestSchema = z.strictObject({ taxYear: z.number().int().min(2000).max(2100), confirmation: z.string() })
  .refine((value) => value.confirmation.trim() === String(value.taxYear), { message: "Type the tax year to confirm", path: ["confirmation"] });
export const markTaxYearRequestSchema = z.strictObject({ taxYear: z.number().int().min(2000).max(2100), confirmation: z.string(), note: z.string().trim().min(1).max(1000) })
  .refine((value) => value.confirmation.trim() === String(value.taxYear), { message: "Type the tax year to confirm", path: ["confirmation"] });
export const exportTaxFormsRequestSchema = z.strictObject({
  taxYear: z.number().int().min(2000).max(2100),
  confirmation: z.string(),
  /** The header row of the IRS's CSV template, pasted or read from the downloaded file: the export refuses on a mismatch. */
  templateHeader: z.string().min(1).max(10_000),
}).refine((value) => value.confirmation.trim() === String(value.taxYear), { message: "Type the tax year to confirm", path: ["confirmation"] });
export const recordUploadRequestSchema = z.strictObject({
  version: versionSchema,
  state: taxFormUploadStateSchema.exclude(["pending"]),
  receiptId: z.string().trim().min(1).max(100).optional(),
  note: z.string().trim().min(1).max(1000),
  /** For accepted with errors and partly accepted: the records in error or rejected. */
  records: z.array(z.strictObject({ recordId: uuidSchema, result: z.enum(["error", "rejected"]) })).max(1000).optional(),
});
export const settleRecordRequestSchema = z.strictObject({ note: z.string().trim().min(1).max(1000) });
/** A correction entered in the IRIS portal: its receipt id, and a note. */
export const submitCorrectionRequestSchema = z.strictObject({ receiptId: z.string().trim().min(1).max(100), note: z.string().trim().min(1).max(1000) });
export const taxFormVersionRequestSchema = z.strictObject({ version: versionSchema });

/** `POST /api/portal/orgs/:orgId/tax-consent`: consent names the disclosure the holder read, by its SHA-256. */
export const taxConsentRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("consent"), disclosureSha256: sha256HexSchema }),
  z.strictObject({ action: z.literal("withdraw") }),
]);
export type TaxConsentRequest = z.output<typeof taxConsentRequestSchema>;

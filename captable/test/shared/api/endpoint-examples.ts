import type { RouteId } from "../../../src/app/shared/api/routes.ts";
import {
  address,
  ADMIN_LINK_ID,
  auditEvent,
  CERTIFICATE_ID,
  collection,
  COLLECTION_ID,
  COMMAND_ID,
  commandResult,
  commandSummary,
  COMMON_CLASS_ID,
  document,
  DOCUMENT_ID,
  documentLink,
  echo,
  ELECTION_ID,
  EMAIL_ID,
  OTHER_EMAIL_ID,
  ENGINE,
  EXERCISE_REQUEST_ID,
  exerciseRecord,
  guard,
  HEAD,
  LEGEND_ID,
  ledgerVerification,
  LINK_ID,
  OPTION_ID,
  org,
  ORG_ID,
  SNAPSHOT_ID,
  PAYMENT_OLD_ID,
  TRANSFER_ID,
  TAX_FORM_ID,
  TAX_UPLOAD_ID,
  OTHER_TAX_FORM_ID,
  PAYMENT_PROPOSAL_ID,
  OTHER_COMMAND_ID,
  OTHER_DOCUMENT_ID,
  OTHER_STAKEHOLDER_ID,
  OTHER_TX_ID,
  paymentDetails,
  PLAN_ID,
  portalDocument,
  portalOverview,
  portalSecurity,
  portalSecurityDetail,
  SCHEDULED_TERMINATION_ID,
  SIGNATORY_ID,
  scheduledTermination,
  scheduleDefinition,
  SEED_CLASS_ID,
  security,
  SHARES_ID,
  sha,
  SIGNATURE_REQUEST_ID,
  stakeholder,
  stakeholderEmail,
  STAKEHOLDER_ID,
  T,
  TEMPLATE_ID,
  transaction,
  TX_ID,
  uid,
  USER_ID,
  valuation,
  VALUATION_EVENT_ID,
  VALUATION_ID,
  vestingEvent,
} from "./fixtures.ts";

/** One endpoint's synthetic examples: a valid call and answer, and requests or answers its schemas must refuse. */
export interface EndpointExample {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  dryRunBody?: unknown;
  headers?: Record<string, string | undefined>;
  response?: unknown;
  /** A file answer's headers. */
  responseHeaders?: Record<string, string>;
  invalid?: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; headers?: Record<string, string | undefined>; response?: unknown }[];
}

const orgParams = { orgId: ORG_ID };
const ESIGN_TEMPLATE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const esignBoxes = [
  { id: "holder-signature-1", type: "Signature", party: "holder", page: 2, required: true, rect: { x: 0.1, y: 0.7, width: 0.3, height: 0.05 } },
  { id: "holder-date-1", type: "Date signed", party: "holder", page: 2, required: true, rect: { x: 0.5, y: 0.7, width: 0.2, height: 0.04 } },
  { id: "prefill-1", type: "Prefill", party: null, page: 1, required: true, rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.03 }, name: "holder.name", label: "Holder name" },
];
const esignTemplate = {
  id: ESIGN_TEMPLATE_ID,
  name: "Notice of stock option grant",
  pageCount: 2,
  boxes: esignBoxes,
  summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 0, dates: 0, titles: 0, texts: 0 }, prefill: ["holder.name"] },
  editable: true,
  createdAt: T,
  createdBy: "Morgan Admin",
  updatedAt: T,
  updatedBy: "Morgan Admin",
  archivedAt: null,
  version: 1,
};

const ESIGN_PACKET_ID = "5f2b3c1d-8e4a-4b6c-9d0e-1f2a3b4c5d6e";
const esignPacket = {
  id: ESIGN_PACKET_ID,
  securityId: OPTION_ID,
  parties: ["holder", "company"],
  documents: [
    { documentId: OTHER_DOCUMENT_ID, filename: "Plan summary.pdf", templateId: null, templateName: null, boxed: false, summary: { holder: { signatures: 0, dates: 0, titles: 0, texts: 0 }, company: { signatures: 0, dates: 0, titles: 0, texts: 0 }, prefill: [] }, firstPage: 1, pageCount: 1 },
    { documentId: DOCUMENT_ID, filename: "Notice of grant.pdf", templateId: ESIGN_TEMPLATE_ID, templateName: "Notice of stock option grant", boxed: true, summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ["holder.name"] }, firstPage: 2, pageCount: 2 },
  ],
  pageCount: 3,
  byteSize: 48_213,
  summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ["holder.name"] },
  waiting: ["holder", "company"],
  signaturePage: false,
  reviewed: false,
  expiresAt: T + 86_400_000,
  version: 1,
};

const ESIGN_ENVELOPE_ID = "3d1f8a52-6b7c-4e9d-8f0a-2b3c4d5e6f70";
const esignEnvelope = {
  id: ESIGN_ENVELOPE_ID,
  securityId: OPTION_ID,
  envelopeId: "env_example",
  documentId: DOCUMENT_ID,
  signing: "boxes",
  documents: [
    { documentId: OTHER_DOCUMENT_ID, filename: "Plan summary.pdf", firstPage: 1, pageCount: 1, boxed: false, signedDocumentId: null },
    { documentId: DOCUMENT_ID, filename: "Notice of grant.pdf", firstPage: 2, pageCount: 2, boxed: true, signedDocumentId: null },
  ],
  status: "IN_PROGRESS",
  signers: [
    {
      party: "holder", name: "Avery Holder", email: "avery.holder@example.test", status: "ACTIVE", openedAt: null, signedAt: null,
      linkStatus: "sent", linkSentAt: T, member: true, signatureRequestId: SIGNATURE_REQUEST_ID,
    },
    {
      party: "company", name: "Sam Signatory", email: "sam.signatory@example.test", status: "PENDING", openedAt: null, signedAt: null,
      linkStatus: null, linkSentAt: null, member: false, signatureRequestId: uid(161),
    },
  ],
  expiresOn: "2026-01-15",
  sentAt: T,
  sentBy: "Morgan Admin",
  sentVia: "browser",
  checkedAt: null,
  checkError: null,
  finishedAt: null,
  signedDocumentId: null,
  signed: null,
  execution: null,
  resolutionNote: null,
  version: 1,
};

const esignConnection = {
  status: "connected",
  origin: "https://esign.example.test",
  clientId: "sa_example",
  secret: { setAt: T, setBy: "Owner Example" },
  enabled: true,
  stopped: null,
  lastTest: { ok: true, testedAt: T, testedBy: "Owner Example", current: true, error: null, role: "EDITOR", permissions: ["esign.view", "esign.manage"], signingEnabled: true },
  updatedAt: T,
  updatedBy: "Owner Example",
  version: 1,
};

const approvedStaff = {
  orgId: ORG_ID,
  enabled: true,
  version: 2,
  updatedAt: 1765300000000,
  entries: [
    { email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER", bound: true },
    { email: "blake@example.test", appRole: "EDITOR", orgRole: null, bound: false },
  ],
  people: [
    {
      userId: "user-avery", email: "avery@example.test", displayName: "Avery Example", appRole: "ADMIN", orgRole: "OWNER",
      firstSeenAt: 1765000000000, lastSeenAt: 1765300000000, accessChangedAt: 1765000000000, leftAt: null, check: "approved",
    },
    {
      userId: "user-casey", email: "casey@example.test", displayName: null, appRole: "VIEWER", orgRole: "VIEWER",
      firstSeenAt: 1765200000000, lastSeenAt: 1765200000000, accessChangedAt: 1765200000000, leftAt: null, check: "not_listed",
    },
  ],
};
const MAIL_ID = uid(198);
const OTHER_MAIL_ID = uid(199);
/** An exercise notice the holder-mail hold keeps back. */
const heldMail = {
  id: MAIL_ID, type: "exercise.recorded", label: "Exercise recorded", toEmail: "dana@example.test", toName: "Dana Example",
  status: "held", attempts: 0, relatedType: "exercise", relatedId: OPTION_ID, createdAt: T, sentAt: null, nextAttemptAt: null, lastError: null,
};
const stakeholderParams = { orgId: ORG_ID, id: STAKEHOLDER_ID };
const securityParams = { orgId: ORG_ID, id: OPTION_ID };
const documentParams = { orgId: ORG_ID, id: DOCUMENT_ID };

const uploadHeaders = {
  "content-type": "Application/PDF; name=agreement",
  "x-filename": "OPT-7%20grant%20agreement.pdf",
  "x-document-kind": "GRANT_AGREEMENT",
  "x-content-sha256": sha(6),
  "x-link-target": "security",
  "x-link-id": OPTION_ID,
  "x-link-role": "AGREEMENT",
};

const attachmentHeaders = (filename: string, contentType: string) => ({
  "content-type": contentType,
  "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "content-security-policy": "sandbox; default-src 'none'",
});
const snapshot = {
  id: SNAPSHOT_ID, kind: "MONTH_END", asOfDate: "2026-11-30", ledgerSeq: 412, ledgerHeadHash: HEAD, engineVersion: ENGINE,
  summary: { replayHash: sha(9) }, documentId: DOCUMENT_ID, sha256: sha(8), note: "November close", createdBy: "Morgan Ellis", createdAt: T,
};
const paymentActive = {
  id: PAYMENT_OLD_ID, status: "ACTIVE", details: paymentDetails, proposedById: "user-morgan", proposedBy: "Morgan Admin", proposedAt: T,
  decidedBy: "Morgan Admin", decidedAt: T, decisionNote: null, version: 2,
};
const paymentProposed = {
  ...paymentActive, id: PAYMENT_PROPOSAL_ID, status: "PROPOSED", details: { ...paymentDetails, accountNumber: "ACCT-EXAMPLE-01", swift: "EXAMUS33" },
  decidedBy: null, decidedAt: null, version: 1,
};
const downloadHeaders = { ...attachmentHeaders("OPT-7 grant agreement.pdf", "application/pdf"), digest: `sha-256=${"q".repeat(43)}=` };

const stockClass = {
  id: COMMON_CLASS_ID,
  name: "Common",
  classType: "COMMON",
  defaultIdPrefix: "CS",
  parValue: "0.00001",
  originalIssuePrice: null,
  currency: "USD",
  isCertificated: false,
  boardApprovalDate: "2019-03-14",
  stockholderApprovalDate: "2019-03-14",
  asOf: "2026-12-10",
  authorizedShares: "30000000",
  conversionRatio: { numerator: "1", denominator: "1" },
  terms: {
    votesPerShare: "1",
    excludeFromFullyDiluted: false,
    seniority: null,
    liquidationPreferenceMultiple: null,
    participation: null,
    participationCapMultiple: null,
    dividendTerms: null,
    antiDilution: null,
    notRecordedInPulley: ["participation"],
  },
  numbers: { issuedAndOutstanding: "15000000", reserved: "4000000", availableToIssue: "11000000", fullyDiluted: "19000000" },
  history: [{ effectiveDate: "2019-03-14", transactionId: TX_ID, type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT", summary: "Authorized 30,000,000" }],
  version: 1,
};

const window = (reason: string, period: string, unit = "MONTHS") => ({ period, unit, reason });
const sixWindows = [
  window("VOLUNTARY", "3"),
  window("INVOLUNTARY", "3"),
  window("WITH_CAUSE", "0", "DAYS"),
  window("DEATH", "12"),
  window("DISABILITY", "12"),
  window("RETIREMENT", "3"),
];
const returnRules = {
  cancelledUnvestedAwards: "RETURN",
  expiredVestedOptions: "RETURN",
  repurchasedUnvestedShares: "RETURN",
  repurchasedVestedShares: "RETURN",
  sharesWithheldForTax: "RETURN",
};

const stockPlan = {
  id: PLAN_ID,
  name: "2023 Example Equity Plan",
  stockClassId: COMMON_CLASS_ID,
  boardApprovalDate: "2023-01-20",
  stockholderApprovalDate: "2023-02-01",
  effectiveDate: "2023-01-20",
  expirationDate: "2033-01-19",
  asOf: "2026-12-10",
  poolSize: "4000000",
  equityOutstanding: "3700000",
  equityRetired: "50000",
  availableToGrant: "250000",
  returnRules,
  returnRulesConfirmation: { transactionId: TX_ID, effectiveDate: "2023-01-20", confirmedBy: "Casey Admin", confirmedAt: T, documentId: DOCUMENT_ID },
  defaultTerminationWindows: sixWindows,
  defaultRepurchaseWindow: { period: "90", unit: "DAYS" },
  status: "active",
  pourOverPlanId: null,
  amendments: [{ effectiveDate: "2024-06-01", transactionId: OTHER_TX_ID, type: "TX_STOCK_PLAN_POOL_ADJUSTMENT", kind: "reserve", poolSize: "4000000" }],
  version: 1,
};

const vestingTerms = {
  id: TEMPLATE_ID,
  name: "4 years, 1-year cliff, monthly",
  description: null,
  isTemplate: true,
  templateId: null,
  definition: scheduleDefinition,
  definitionSha256: sha(12),
  algorithmVersion: 1,
  grantsUsing: 31,
  confirmedBy: "Casey Admin",
  confirmedAt: T,
  importedFromPulley: true,
  createdAt: T - 86_400_000,
};

const terminateBody = {
  ...guard,
  stakeholderId: STAKEHOLDER_ID,
  terminationDate: "2026-12-04",
  terminationType: "voluntary",
  accelerations: [{ securityId: OPTION_ID, quantity: "3000", reason: "Separation agreement", documentId: OTHER_DOCUMENT_ID }],
  exitSummary: true,
};

const exerciseBody = {
  ...guard,
  securityId: OPTION_ID,
  quantity: "6000",
  notice: { documentId: DOCUMENT_ID, receivedOn: "2026-11-01" },
  payment: { amount: "5700", receivedOn: "2026-11-02", method: "ACH", reference: "EX-OPT7-DE" },
  exerciseDate: "2026-11-02",
  fmv: { source: "valuation", valuationId: VALUATION_ID },
  tax: { treatment: "W2", withholding: { federalIncome: "0", socialSecurity: "0", medicare: "0" }, zeroReason: "ISO exercise: no NSO spread" },
  resultingShares: [{ portion: "ISO" }],
};

const grantBody = {
  ...guard,
  stockPlanId: PLAN_ID,
  stakeholderId: STAKEHOLDER_ID,
  quantity: "48000",
  board: { approvalDate: "2026-12-10", consentDocumentId: DOCUMENT_ID },
  optionType: "ISO",
  isoAttestations: { employeeAtGrant: true, tenPercentHolder: false },
  vesting: {
    terms: { templateId: TEMPLATE_ID },
    vestingStartDate: "2026-12-10",
    earlyExercisable: false,
    accelerationTerms: { kind: "NONE" },
    matchesSignedAgreement: true,
  },
  exercisePrice: "0.95",
  valuationId: VALUATION_ID,
  expirationDate: "2036-12-09",
  exemption: { federal: "RULE_701" },
  executedAgreement: { documentId: OTHER_DOCUMENT_ID, signedByHolderAndSignatory: true },
};

const repurchaseBody = {
  ...guard,
  securityId: SHARES_ID,
  effectiveDate: "2026-11-20",
  quantity: "34500",
  pricePerShare: "0.31",
  consideration: { method: "CHECK", paidDate: "2026-11-20", reference: "Check 1042" },
  noticeDocumentId: DOCUMENT_ID,
  confirmation: "CS-4",
};

const reversalPreview = {
  commandId: COMMAND_ID,
  commandType: "exercise-option",
  importedFromPulley: false,
  inverse: [{ reversesTransactionId: TX_ID, type: "TX_EQUITY_COMPENSATION_EXERCISE", effectiveDate: "2026-11-02" }],
  dependents: [],
  changes: commandResult.changes,
  workflowEffects: [],
  violations: [],
  blocked: false,
  diffSha256: sha(13),
  ledgerSeq: 412,
  holderNotice: { original: "exercise.recorded", recipients: 1 },
};

const capTable = {
  ...echo,
  metrics: {
    issuedAndOutstanding: "15000000",
    fullyDiluted: "24000000",
    executionPendingAwards: "96000",
    planAvailable: "250000",
    capitalContribution: "16147718.6",
  },
  classes: [
    { stockClassId: COMMON_CLASS_ID, name: "Common", authorized: "30000000", issuedAndOutstanding: "11000000", fullyDiluted: "15000000", availableToIssue: "15000000" },
    { stockClassId: SEED_CLASS_ID, name: "Series Seed", authorized: "5000000", issuedAndOutstanding: "4000000", fullyDiluted: "4000000", availableToIssue: "1000000" },
  ],
  plans: [{ stockPlanId: PLAN_ID, name: "2023 Example Equity Plan", poolSize: "4000000", equityOutstanding: "3700000", equityRetired: "50000", available: "250000" }],
  ownership: [
    {
      stakeholderId: STAKEHOLDER_ID,
      name: "Dana Example",
      relationship: "employee",
      issuerAssignedId: "E-104",
      status: "active",
      byClass: { [COMMON_CLASS_ID]: "12000" },
      issuedAndOutstanding: "12000",
      issuedAndOutstandingPct: "1/1250",
      planAwards: { [PLAN_ID]: "48000" },
      awardsOutsidePlans: "0",
      warrants: "0",
      fullyDiluted: "60000",
      fullyDilutedPct: "1/400",
    },
  ],
  availablePool: { fullyDiluted: "250000", fullyDilutedPct: "1/96" },
  totals: { issuedAndOutstanding: "15000000", fullyDiluted: "24000000" },
  openingBalances: [],
};

const dashboard = {
  asOf: "2026-12-10",
  company: { totalCapitalContribution: "16147718.6", fullyDilutedShares: "24000000", stakeholdersWithSecurities: 118 },
  employeeEquity: [{ stockPlanId: PLAN_ID, name: "2023 Example Equity Plan", granted: "3700000", available: "250000", usedPct: "15/16" }],
  ownershipByRelationship: [{ relationship: "investor", fullyDiluted: "9000000", pct: "3/8" }],
  topStakeholders: [{ stakeholderId: OTHER_STAKEHOLDER_ID, name: "Robin Sample", fullyDiluted: "3000000", pct: "1/8" }],
  needsAttention: [{ kind: "EXECUTION_PENDING", count: 2, dueDate: null, href: "/companies/acme/securities-status", byFamily: [{ family: "EQUITY_COMPENSATION", count: 2 }] }],
  inProgress: { executionPending: 2 },
  recentActivity: [{ id: 9001, occurredAt: T, description: "Recorded grant OPT-7", actor: "Morgan Admin" }],
};

const securitiesStatus = {
  executionPending: [
    {
      securityId: OPTION_ID, displayId: "OPT-7", stakeholderId: STAKEHOLDER_ID, family: "EQUITY_COMPENSATION", issueDate: "2026-10-01", missing: "company_signatory",
      signatureRequestIds: [SIGNATURE_REQUEST_ID], pendingSigners: [{ role: "company", name: "Casey Officer", lastReminderAt: T }], esign: null,
    },
  ],
  scheduledTerminations: [
    { id: SCHEDULED_TERMINATION_ID, stakeholderId: STAKEHOLDER_ID, terminationDate: "2027-01-15", type: "voluntary", securitiesAffected: 1, unvestedToCancel: "30000", version: 1 },
  ],
  unvestedSharesFromTerminated: [],
  optionsFromTerminated: [
    { securityId: OPTION_ID, stakeholderId: STAKEHOLDER_ID, vestedUnexercised: "18000", contractualDeadline: "2027-03-04", contractualDaysLeft: 84, isoDeadline: "2027-03-04", isoDaysLeft: 84, executionStatus: "pending_company" },
  ],
  expiringWithin90Days: [{ securityId: OPTION_ID, displayId: "OPT-7", expirationDate: "2027-02-01" }],
};

const securityDetail = {
  ...security,
  ...echo,
  lineage: { parent: null, children: [{ id: SHARES_ID, displayId: "CS-4", transactionType: "TX_STOCK_ISSUANCE" }] },
  legends: [{ id: LEGEND_ID, name: "Rule 144" }],
  documents: [{ id: DOCUMENT_ID, filename: "OPT-7 grant agreement.pdf", kind: "GRANT_AGREEMENT" }],
};

const exerciseRequest = {
  id: EXERCISE_REQUEST_ID,
  requestNumber: 3,
  securityId: OPTION_ID,
  stakeholderId: STAKEHOLDER_ID,
  quantity: "6000",
  isoQuantity: "6000",
  nsoQuantity: "0",
  exercisePrice: "0.95",
  fmvPerShare: "1.2",
  valuationId: VALUATION_ID,
  estimatedWithholding: null,
  totalCost: "5700",
  currency: "USD",
  paymentMethod: "MANUAL_UNSPECIFIED",
  status: "EXERCISED",
  pulleyStatus: "COMPLETED",
  paymentDueDate: null,
  paymentReceivedOn: "2025-04-01",
  exerciseDate: "2025-04-01",
  completedCommandId: COMMAND_ID,
  decidedAt: T - 100_000_000,
  cancelledAt: null,
  documents: [{ id: DOCUMENT_ID, filename: "Notice of exercise.pdf", kind: "NOTICE_OF_EXERCISE" }],
  importedFromPulley: true,
  createdAt: T - 200_000_000,
};

const taxSettingsExample = {
  box6: null,
  disclosure: { text: "You agree to receive your Form 3921 electronically. You may ask for paper at any time.", version: "2026-1", sha256: sha(41) },
  version: 2,
};
const taxFormExample = {
  id: TAX_FORM_ID, taxYear: 2026, status: "issued", stakeholderId: STAKEHOLDER_ID, stakeholderName: "Dana Example",
  exerciseTransactionId: TX_ID, accountNumber: "20263F2A9C41D07B5E66", correctsId: null, zeroed: false,
  boxes: { grantDate: "2023-03-01", exerciseDate: "2026-06-15", exercisePrice: "0.25", fmv: "1.10", shares: "4000", box6: null },
  recipientAddress: address, tinLast4: "6789", checks: [], copyBDocumentId: DOCUMENT_ID, delivery: "paper", notifiedAt: null,
  mailedAt: null, issuedAt: T, filing: "not_filed", needsCorrection: null, version: 2,
};
const taxFormsExample = {
  taxYear: 2026,
  deadlines: { copyB: "2027-02-01", copyAElectronic: "2027-03-31" },
  mark: null,
  unprepared: 0,
  forms: [taxFormExample],
  uploads: [{
    id: TAX_UPLOAD_ID, taxYear: 2026, kind: "export", count: 1, state: "submitted", receiptId: "1095-12345-678", note: "Uploaded in IRIS",
    createdBy: "Morgan Admin", createdAt: T, updatedBy: "Morgan Admin", updatedAt: T,
    records: [{ recordId: TAX_FORM_ID, accountNumber: "20263F2A9C41D07B5E66", stakeholderName: "Dana Example", result: "pending", settledNote: null }],
    version: 2,
  }],
  corrections: [],
  settings: taxSettingsExample,
  consents: 3,
};
const taxIdExample = { taxId: { kind: "SSN", last4: "6789", source: "admin", setAt: T } };

const ARCHIVE_IMPORT_ID = uid(90);
const ARCHIVE_LEASE_ID = uid(91);
const ARCHIVE_TOKEN = "t".repeat(43);
const archiveLeaseBody = { leaseId: ARCHIVE_LEASE_ID, token: ARCHIVE_TOKEN };
const archiveLease = {
  leaseId: ARCHIVE_LEASE_ID,
  holder: { userId: USER_ID, email: "morgan.admin@example.test", name: "Morgan Admin" },
  startedAt: T,
  expiresAt: T + 600_000,
  mine: true,
};
const archiveSnapshot = { ledger: { seq: 412, headHash: HEAD }, auditOrgSeq: 2_040, counts: { stakeholders: 2, securities: 3 } };
const archiveCompany = {
  id: ORG_ID, org_key: "acme", slug: "acme", legal_name: "Acme Robotics, Inc.", display_name: "Acme Robotics", entity_type: "C_CORP",
  jurisdiction: "DE", incorporation_date: "2021-03-04", timezone: "America/Los_Angeles", currency: "USD", fiscal_year_end: "12-31",
  ein: null, address: null, share_unit: "shares", settings: "{}", pulley_id: null, created_at: T,
};
const archiveImport = {
  id: ARCHIVE_IMPORT_ID, orgId: ORG_ID, displayName: "Acme Robotics", status: "writing", idMode: "keep", manifestSha256: sha(40),
  stepCount: 14, stepsDone: 3, missingDocuments: [DOCUMENT_ID], finish: null, createdAt: T, arrivedAt: null, version: 4,
};

export const ENDPOINT_EXAMPLES: Record<RouteId, EndpointExample> = {
  getMe: {
    response: {
      user: { id: USER_ID, email: "morgan.admin@example.test", displayName: "Morgan Admin" },
      consoleRole: "ADMIN",
      permissions: ["captable.manage", "captable.view", "portfolio.view"],
      accessVia: "browser",
      appAdmin: true,
      preview: false,
      company: { id: ORG_ID, displayName: "Acme Robotics", legalName: "Acme Robotics, Inc.", timezone: "America/Los_Angeles", currency: "USD", importSource: "pulley" },
      access: "admin_rw",
      pii: true,
      ownStakeholderIds: [STAKEHOLDER_ID],
      portal: { matches: [{ orgId: ORG_ID, stakeholderId: STAKEHOLDER_ID, stakeholderName: "Dana Example" }], holderViewOff: false },
      serverTime: T,
    },
    invalid: [
      { response: { user: { id: USER_ID, email: null, displayName: null }, consoleRole: "STAFF", permissions: [], accessVia: "browser", appAdmin: false, preview: false, company: null, access: "none", pii: false, ownStakeholderIds: [], portal: { matches: [], holderViewOff: false }, serverTime: T } },
      { response: { user: { id: USER_ID, email: null, displayName: null }, consoleRole: "VIEWER", permissions: ["captable.delete"], accessVia: "browser", appAdmin: false, preview: false, company: null, access: "none", pii: false, ownStakeholderIds: [], portal: { matches: [], holderViewOff: false }, serverTime: T } },
    ],
  },
  getCatalog: {
    response: {
      endpoints: [
        { method: "GET", path: "/api/me", summary: "Console identity, company access and holder matches", query: null, body: null, idempotencyKey: false },
        { method: "POST", path: "/api/orgs/{orgId}/stakeholders", summary: "Add a stakeholder", query: null, body: { type: "object" }, idempotencyKey: true },
      ],
    },
    invalid: [
      { response: { endpoints: [{ method: "TRACE", path: "/api/me", summary: "", query: null, body: null, idempotencyKey: false }] } },
      { response: { endpoints: [{ method: "GET", path: "/elsewhere", summary: "", query: null, body: null, idempotencyKey: false }] } },
    ],
  },
  listOrgs: { response: { items: [org] }, invalid: [{ response: { items: [{ ...org, entityType: "LLC" }] } }] },
  createOrg: {
    body: { orgKey: "acme-demo", legalName: "Acme Robotics, Inc.", displayName: "Acme Robotics", timezone: "America/Los_Angeles" },
    response: org,
    invalid: [
      { body: { orgKey: "Acme Demo", legalName: "Acme Robotics, Inc.", displayName: "Acme Robotics", timezone: "America/Los_Angeles" } },
      { body: { orgKey: "acme-demo", legalName: "Acme Robotics, Inc.", displayName: "Acme Robotics", timezone: "Mars/Olympus_Mons" } },
    ],
  },
  downloadImportTemplate: {
    responseHeaders: attachmentHeaders("cap-table-template.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
  },
  previewImport: {
    response: {
      runId: ORG_ID,
      preview: {
        detectedFiles: [{ name: "cap-table-template.xlsx", kind: "template", format: "xlsx", sheets: ["Company"], warnings: [] }],
        currency: "USD",
        problems: [],
        openingBalances: [],
        assumptions: [],
        totals: { uploaded: null, app: { fullyDiluted: "100", issuedAndOutstanding: "100", byClass: {}, byPlan: {}, byHolder: {}, bySecurity: {} }, reconciliation: [] },
        canImport: true,
        suggestedAsOfDate: "2026-12-10",
        counts: { stakeholders: 1, shareClasses: 1, equityPlans: 0, securities: 1, commands: 2, transactions: 2 },
      },
    },
  },
  commitImport: {
    params: { runId: ORG_ID },
    response: { orgId: ORG_ID, counts: { stakeholders: 1, shareClasses: 1, equityPlans: 0, securities: 1, commands: 2, transactions: 2 } },
  },
  getImportRun: {
    params: { runId: ORG_ID },
    response: {
      runId: ORG_ID,
      source: "template",
      status: "previewed",
      asOfDate: "2026-12-10",
      fileHashes: [sha(20)],
      counts: { stakeholders: 1, shareClasses: 1, equityPlans: 0, securities: 1, commands: 2, transactions: 2 },
      orgId: null,
      errorMessage: null,
      createdAt: T,
      updatedAt: T,
    },
  },
  getOrg: { params: orgParams, response: org, invalid: [{ params: { orgId: "acme-demo" } }, { response: { ...org, shareUnit: "1.0" } }] },
  patchOrg: {
    params: orgParams,
    body: { version: 3, displayName: "Acme Robotics" },
    response: { ...org, version: 4 },
    invalid: [{ body: { version: 3 } }, { body: { version: 3, shareUnit: "0" } }, { body: { version: 0, displayName: "Acme" } }],
  },
  listSignatories: {
    params: orgParams,
    response: {
      items: [
        { id: SIGNATORY_ID, name: "Morgan Vale", title: "Chief Executive Officer", email: "morgan.vale@example.test", capabilities: ["options_signatory", "certificate_primary"], active: true, importedFromPulley: true, version: 2 },
      ],
    },
    invalid: [{ response: { items: [{ id: SIGNATORY_ID, name: "Morgan Vale", title: "Chief Executive Officer", email: null, capabilities: "options_signatory", active: true, importedFromPulley: true, version: 1 }] } }],
  },
  createSignatory: {
    params: orgParams,
    body: { name: "Casey Officer", title: "Chief Technology Officer", email: "casey.officer@example.test" },
    response: { id: SIGNATORY_ID, name: "Casey Officer", title: "Chief Technology Officer", email: "casey.officer@example.test", capabilities: ["options_signatory"], active: true, importedFromPulley: false, version: 1 },
    invalid: [
      { body: { name: "Casey Officer" } },
      { body: { name: " ", email: "casey.officer@example.test" } },
      { body: { name: "Casey Officer", email: "casey.officer@example.test", capabilities: ["options_signatory", "options_signatory"] } },
    ],
  },
  patchSignatory: {
    params: { orgId: ORG_ID, id: SIGNATORY_ID },
    body: { version: 1, email: null, active: false },
    response: { id: SIGNATORY_ID, name: "Casey Officer", title: "Chief Technology Officer", email: null, capabilities: ["options_signatory"], active: false, importedFromPulley: false, version: 2 },
    invalid: [{ body: { email: "casey.officer@example.test" } }, { body: { version: 1, role: "ceo" } }],
  },
  getEsignConnection: {
    params: orgParams,
    response: esignConnection,
    invalid: [{ response: { ...esignConnection, secret: { setAt: T, setBy: "Owner Example", value: "synthetic" } } }, { response: { ...esignConnection, status: "online" } }],
  },
  saveEsignConnection: {
    params: orgParams,
    body: { version: 0, clientId: "sa_example", clientSecret: "synthetic-secret", enabled: true, confirmation: "CONFIRM" },
    response: esignConnection,
    invalid: [
      { body: { version: 0, clientId: "sa_example", enabled: true } },
      { body: { version: 0, clientId: " ", enabled: true, confirmation: "CONFIRM" } },
      { body: { version: 0, clientId: "sa_example", enabled: true, confirmation: "CONFIRM", origin: "https://esign.example.test" } },
    ],
  },
  testEsignConnection: {
    params: orgParams,
    response: { ...esignConnection, lastTest: { ...esignConnection.lastTest, ok: false, error: "client_refused" }, status: "error" },
    invalid: [{ response: { ...esignConnection, lastTest: { ...esignConnection.lastTest, error: "teapot" } } }],
  },
  listEsignTemplates: {
    params: orgParams,
    query: { includeArchived: "true" },
    response: { esignReady: true, items: [esignTemplate] },
    invalid: [
      { query: { includeArchived: "yes" } },
      { response: { esignReady: true, items: [{ ...esignTemplate, boxes: [{ ...esignBoxes[2], party: "holder" }] }] } },
    ],
  },
  openEsignEditor: {
    params: orgParams,
    body: { documentId: DOCUMENT_ID },
    response: { sessionId: "edit_example", url: "https://esign.example.test/editor/page/edit_example#code=synthetic", origin: "https://esign.example.test", expiresAt: T + 7_200_000 },
    invalid: [{ body: { documentId: DOCUMENT_ID, templateId: ESIGN_TEMPLATE_ID } }, { body: { templateId: ESIGN_TEMPLATE_ID, packetId: ESIGN_PACKET_ID } }, { body: {} }, { body: { packetId: ESIGN_PACKET_ID, securityId: OPTION_ID } }, { body: { templateId: ESIGN_TEMPLATE_ID, securityId: OPTION_ID, sessionId: "edit_example" } }, { body: { documentId: DOCUMENT_ID, sessionId: "edit_example" } }],
  },
  createEsignTemplate: {
    params: orgParams,
    body: { sessionId: "edit_example", name: "Notice of stock option grant", replace: { id: ESIGN_TEMPLATE_ID, version: 1 } },
    response: esignTemplate,
    invalid: [{ body: { sessionId: "edit_example", name: "   " } }, { body: { sessionId: "edit_example", name: "Grant", fields: [] } }, { body: { sessionId: "edit_example", name: "Grant", replace: { id: ESIGN_TEMPLATE_ID } } }],
  },
  patchEsignTemplate: {
    params: { orgId: ORG_ID, id: ESIGN_TEMPLATE_ID },
    body: { version: 1, name: "Notice of grant (2027)" },
    response: { ...esignTemplate, name: "Notice of grant (2027)", version: 2 },
    invalid: [{ body: { version: 1 } }, { body: { version: 0, archived: true } }],
  },
  prepareEsignPacket: {
    params: orgParams,
    body: { securityId: OPTION_ID, documents: [{ documentId: OTHER_DOCUMENT_ID, templateId: null }, { documentId: DOCUMENT_ID, templateId: ESIGN_TEMPLATE_ID }] },
    response: esignPacket,
    invalid: [
      { body: { securityId: OPTION_ID, documents: [] } },
      { body: { securityId: OPTION_ID, documents: [{ documentId: DOCUMENT_ID, templateId: null }, { documentId: DOCUMENT_ID, templateId: ESIGN_TEMPLATE_ID }] } },
      { body: { securityId: OPTION_ID, documents: [{ documentId: DOCUMENT_ID }] } },
      { body: { securityId: OPTION_ID, documents: [{ documentId: DOCUMENT_ID, templateId: ESIGN_TEMPLATE_ID, sessionId: "edit_example" }] } },
    ],
  },
  reviewEsignPacket: {
    params: { orgId: ORG_ID, id: ESIGN_PACKET_ID },
    body: { version: 1, sessionId: "edit_example" },
    response: { ...esignPacket, reviewed: true, version: 2 },
    invalid: [{ body: { version: 1 } }, { response: { ...esignPacket, parties: ["seller"] } }],
  },
  listEsignSigners: {
    params: orgParams,
    query: { securityId: OPTION_ID },
    response: {
      holder: { name: "Avery Holder", emails: [{ email: "avery.holder@example.test", member: true }] },
      signatories: [{ id: SIGNATORY_ID, name: "Sam Signatory", title: "Chief Executive Officer", email: "sam.signatory@example.test", member: false }],
      defaultExpiresOn: "2026-01-15",
      latestExpiresOn: "2027-01-19",
    },
    invalid: [{ query: {} }, { query: { securityId: "OPT-7" } }],
  },
  listEsignEnvelopes: {
    params: orgParams,
    query: { securityId: OPTION_ID },
    response: { esignReady: true, items: [esignEnvelope] },
    invalid: [{ query: { securityId: "OPT-7" } }, { response: { esignReady: true, items: [{ ...esignEnvelope, status: "SENT" }] } }],
  },
  sendForSignature: {
    params: orgParams,
    body: { packetId: ESIGN_PACKET_ID, holderEmail: "avery.holder@example.test", companySignatoryId: SIGNATORY_ID, expiresOn: "2026-01-15" },
    response: esignEnvelope,
    invalid: [
      { body: { holderEmail: "avery.holder@example.test" } },
      { body: { packetId: ESIGN_PACKET_ID, expiresOn: "15/01/2026" } },
      { body: { packetId: ESIGN_PACKET_ID, holderEmail: "not an address" } },
      { body: { packetId: ESIGN_PACKET_ID, signers: [] } },
    ],
  },
  refreshEsignEnvelope: {
    params: { orgId: ORG_ID, id: ESIGN_ENVELOPE_ID },
    response: {
      ...esignEnvelope,
      status: "COMPLETED",
      documents: esignEnvelope.documents.map((doc, index) => ({ ...doc, signedDocumentId: uid(162 + index) })),
      signers: esignEnvelope.signers.map((signer) => ({ ...signer, status: "SIGNED", signedAt: T + 3_600_000 })),
      checkedAt: T + 7_200_000,
      finishedAt: T + 7_200_000,
      signedDocumentId: uid(164),
      signed: "both",
      execution: { status: "executed", at: T + 7_200_000, transactionId: TX_ID, signed: "both", refusal: null },
      version: 2,
    },
    invalid: [{ params: { orgId: ORG_ID, id: "env_example" } }, { response: { ...esignEnvelope, signed: "everyone" } }],
  },
  voidEsignEnvelope: {
    params: { orgId: ORG_ID, id: ESIGN_ENVELOPE_ID },
    body: { version: 1, reason: "Sent with the wrong plan summary" },
    response: { ...esignEnvelope, status: "VOIDED", finishedAt: T + 60_000, resolutionNote: "Voided in Cap Table: Sent with the wrong plan summary", version: 2 },
    invalid: [{ body: { version: 1, reason: "   " } }, { body: { reason: "Wrong plan" } }],
  },
  listMySigning: {
    response: {
      items: [{
        signatureRequestId: SIGNATURE_REQUEST_ID, organization: "Example Robotics", agreement: "OPT-7", documentName: "OPT-7: grant agreements",
        party: "holder", turn: "yours", signBy: "2026-01-15", sentAt: T,
      }],
    },
    invalid: [{ response: { items: [{ signatureRequestId: SIGNATURE_REQUEST_ID, turn: "later" }] } }],
  },
  openSigningView: {
    params: { id: SIGNATURE_REQUEST_ID },
    response: { url: "https://esign.example.test/sign?host=captable.example.test#code=synthetic", origin: "https://esign.example.test" },
    invalid: [{ params: { id: "not-a-uuid" } }, { response: { url: "https://esign.example.test/sign" } }],
  },
  listAdminLinks: {
    params: orgParams,
    response: { items: [{ id: ADMIN_LINK_ID, email: "morgan.admin@example.test", stakeholderId: STAKEHOLDER_ID, source: "directory", createdBy: null, createdAt: T, removedAt: null, removedBy: null }] },
  },
  createAdminLink: {
    params: orgParams,
    body: { email: "Morgan.Admin@Example.Test", stakeholderId: STAKEHOLDER_ID, source: "admin" },
    response: { id: ADMIN_LINK_ID, email: "morgan.admin@example.test", stakeholderId: STAKEHOLDER_ID, source: "admin", createdBy: "Owner Example", createdAt: T, removedAt: null, removedBy: null },
    invalid: [
      { body: { email: "morgan.admin@example.test", stakeholderId: STAKEHOLDER_ID, source: "manual" } },
      { body: { email: "morgan admin@example.test", stakeholderId: STAKEHOLDER_ID, source: "admin" } },
    ],
  },
  removeAdminLink: {
    params: { orgId: ORG_ID, id: ADMIN_LINK_ID },
    body: { reason: "Moved off the finance team" },
    response: { id: ADMIN_LINK_ID, email: "morgan.admin@example.test", stakeholderId: STAKEHOLDER_ID, source: "admin", createdBy: "Owner Example", createdAt: T, removedAt: T + 1000, removedBy: "Owner Example" },
    invalid: [{ body: { reason: "   " } }],
  },

  // §4.3 -------------------------------------------------------------------------------------------------------
  getPaymentInstructions: {
    params: orgParams,
    response: { active: paymentActive, proposed: paymentProposed, history: [{ ...paymentActive, id: PAYMENT_OLD_ID, status: "SUPERSEDED", version: 3 }] },
    invalid: [{ response: { active: { ...paymentActive, status: "CURRENT" }, proposed: null, history: [] } }, { response: { active: null, proposed: null } }],
  },
  proposePaymentInstructions: {
    params: orgParams,
    body: { details: { ...paymentDetails, accountNumber: "ACCT-EXAMPLE-01", swift: "EXAMUS33" } },
    response: paymentProposed,
    invalid: [{ body: { details: { ...paymentDetails, routingNumber: "12345" } } }, { body: { details: { ...paymentDetails, bankCountry: "US" } } }, { body: { details: paymentDetails, updatedAt: null } }],
  },
  confirmPaymentInstructions: {
    params: { ...orgParams, id: PAYMENT_PROPOSAL_ID },
    body: { version: 1, confirmation: "CONFIRM" },
    response: { ...paymentProposed, status: "ACTIVE", decidedBy: "Morgan Admin", decidedAt: T, version: 2 },
    invalid: [{ body: { version: 1, confirmation: "confirm" } }, { body: { version: 0, confirmation: "CONFIRM" } }],
  },
  rejectPaymentInstructions: {
    params: { ...orgParams, id: PAYMENT_PROPOSAL_ID },
    body: { version: 1, note: "The account number does not match the bank letter" },
    response: { ...paymentProposed, status: "REJECTED", decidedBy: "Morgan Admin", decidedAt: T, decisionNote: "The account number does not match the bank letter", version: 2 },
    invalid: [{ body: { version: 1, note: "" } }, { body: { version: 1 } }],
  },
  withdrawPaymentInstructions: {
    params: { ...orgParams, id: PAYMENT_PROPOSAL_ID },
    body: { version: 1 },
    response: { ...paymentProposed, status: "WITHDRAWN", decidedBy: "Morgan Admin", decidedAt: T, version: 2 },
    invalid: [{ body: { version: 1, note: "x" } }],
  },
  listStakeholders: {
    params: orgParams,
    query: { asOf: "2026-12-10" },
    response: { ...echo, items: [stakeholder] },
    invalid: [{ query: { asOf: "2026-02-30" } }, { response: { ...echo, items: [{ ...stakeholder, portalState: "maybe" }] } }],
  },
  inviteStakeholders: {
    params: orgParams,
    body: { stakeholderIds: [STAKEHOLDER_ID, OTHER_STAKEHOLDER_ID] },
    response: {
      invitedAt: T,
      invited: [{ stakeholderId: STAKEHOLDER_ID, displayName: "Dana Example", emails: ["dana@mailbox.example"] }],
      skipped: [{ stakeholderId: OTHER_STAKEHOLDER_ID, displayName: "Lee Example", reason: "no_sign_in_email" }],
    },
    invalid: [
      { body: { stakeholderIds: [] } },
      { body: { stakeholderIds: [STAKEHOLDER_ID], invitedAt: T } },
      { response: { invitedAt: T, invited: [], skipped: [{ stakeholderId: OTHER_STAKEHOLDER_ID, displayName: "Lee Example", reason: "maybe" }] } },
    ],
  },
  createStakeholder: {
    params: orgParams,
    body: {
      kind: "individual",
      displayName: "Dana Example",
      relationship: "employee",
      address,
      emails: [{ email: "Dana@Mailbox.Example" }],
    },
    response: stakeholder,
    invalid: [
      { body: { kind: "institution", displayName: "Dana Example", relationship: "investor", emails: [] } },
      { body: { kind: "individual", displayName: "Dana Example", relationship: "employee", emails: [{ email: "x@mailbox.example", kind: "representative" }] } },
      { body: { kind: "individual", displayName: "Dana Example", relationship: "partner", emails: [{ email: "x@mailbox.example" }] } },
    ],
  },
  getStakeholder: {
    params: stakeholderParams,
    query: { asOf: "2026-12-10" },
    response: { ...stakeholder, ...echo, exercises: [exerciseRecord] },
  },
  patchStakeholder: {
    params: stakeholderParams,
    body: { version: 2, phone: "+1 555 0199" },
    response: { ...stakeholder, phone: "+1 555 0199", version: 3 },
    invalid: [{ body: { version: 2 } }, { body: { version: 2, relationship: "ex_employee" } }, { body: { version: 2, emails: [] } }],
  },
  addStakeholderEmail: {
    params: stakeholderParams,
    body: { email: "dana.new@mailbox.example", kind: "self", purpose: "both", recovery: { evidenceNote: "Checked on a video call" } },
    response: {
      ...stakeholderEmail,
      email: "dana.new@mailbox.example",
      addedReason: "recovery",
      usableFrom: T + 86_400_000,
      addedBy: "Morgan Admin",
      createdAt: T,
    },
    invalid: [
      { body: { email: "dana.new@mailbox.example", kind: "representative" } },
      { body: { email: "dana.new@mailbox.example", purpose: "marketing" } },
      { body: { email: "dana.new@mailbox.example", recovery: {} } },
      { response: { ...stakeholderEmail, purpose: null } },
    ],
  },
  changeStakeholderEmail: {
    params: { orgId: ORG_ID, id: STAKEHOLDER_ID, emailId: EMAIL_ID },
    body: { email: "dana.next@mailbox.example", reason: "The holder changed mailbox" },
    response: { ...stakeholderEmail, id: OTHER_EMAIL_ID, email: "dana.next@mailbox.example", addedReason: "admin", addedBy: "Morgan Admin", createdAt: T },
    invalid: [{ body: { email: "dana.next@mailbox.example" } }, { body: { email: "not an address", reason: "Typo" } }],
  },
  waiveStakeholderEmailDelay: {
    params: { orgId: ORG_ID, id: STAKEHOLDER_ID, emailId: EMAIL_ID },
    body: { note: "Confirmed on a call with the holder" },
    response: { ...stakeholderEmail, addedReason: "recovery", usableFrom: T },
    invalid: [{ body: {} }, { body: { note: " " } }],
  },
  removeStakeholderEmail: {
    params: { orgId: ORG_ID, id: STAKEHOLDER_ID, emailId: EMAIL_ID },
    body: { reason: "Mailbox closed" },
    response: { ...stakeholderEmail, email: "dana@example.test", addedBy: "Morgan Admin", createdAt: T, removedAt: T + 1000 },
  },
  getStakeholderHoldings: { params: stakeholderParams, query: { asKnownAt: "410" }, response: { ...echo, items: [security] }, invalid: [{ query: { asKnownAt: "-1" } }] },
  previewAsStakeholder: { params: stakeholderParams, query: {}, response: portalOverview },
  previewPortalSecurity: {
    params: { ...stakeholderParams, securityId: OPTION_ID },
    query: {},
    response: portalSecurityDetail,
    invalid: [{ response: { ...portalSecurityDetail, detail: { family: "STOCK" } } }],
  },
  previewPortalDocuments: { params: stakeholderParams, response: [portalDocument, { ...portalDocument, id: OTHER_DOCUMENT_ID, kind: "PLAN_DOCUMENT", scope: "company" }] },
  previewHowToExercise: {
    params: stakeholderParams,
    response: { text: "", noticeForm: null, privacyNotice: null, paymentInstructions: paymentDetails, companyContact: { name: "Acme Equity Desk", email: "equity@acme.example" } },
  },
  getIsoSplit: {
    params: stakeholderParams,
    response: {
      stakeholderId: STAKEHOLDER_ID,
      years: [{ year: 2025, isoValueUsed: "11400", lots: [{ securityId: OPTION_ID, displayId: "OPT-7", fmvAtGrant: "0.95", isoQuantity: "12000", nsoQuantity: "0", exercisedIso: "6000", exercisedNso: "0" }] }],
    },
  },

  // §5.2–§5.4 --------------------------------------------------------------------------------------------------
  listStockClasses: { params: orgParams, query: {}, response: { ...echo, items: [stockClass] }, invalid: [{ response: { ...echo, items: [{ ...stockClass, authorizedShares: "-5" }] } }] },
  getStockClass: {
    params: { orgId: ORG_ID, id: COMMON_CLASS_ID },
    query: { asOf: "2026-12-10" },
    response: { ...stockClass, ...echo },
    invalid: [{ response: { ...stockClass, ...echo, conversionRatio: { numerator: "1.5", denominator: "1" } } }],
  },
  listStockPlans: { params: orgParams, query: {}, response: { ...echo, items: [stockPlan] } },
  getStockPlan: {
    params: { orgId: ORG_ID, id: PLAN_ID },
    query: {},
    response: { ...stockPlan, ...echo },
    invalid: [{ response: { ...stockPlan, ...echo, returnRules: { ...returnRules, sharesWithheldForTax: "KEEP" } } }],
  },
  listVestingTerms: { params: orgParams, query: { templates: "true" }, response: { items: [vestingTerms] }, invalid: [{ query: { templates: "yes" } }] },
  previewVesting: {
    params: orgParams,
    body: { definition: scheduleDefinition, quantity: "48000", vestingStartDate: "2026-12-10" },
    response: { events: [vestingEvent], total: "48000" },
    invalid: [
      { body: { definition: { ...scheduleDefinition, dayRule: "LAST_DAY" }, quantity: "48000", vestingStartDate: "2026-12-10" } },
      { body: { definition: { type: "EXPLICIT", events: [] }, quantity: "48000", vestingStartDate: "2026-12-10" } },
      { body: { definition: scheduleDefinition, quantity: "0", vestingStartDate: "2026-12-10" } },
    ],
  },
  getVestingTerms: { params: { orgId: ORG_ID, id: TEMPLATE_ID }, response: vestingTerms },
  confirmVestingTerms: { params: { orgId: ORG_ID, id: TEMPLATE_ID }, body: {}, response: vestingTerms },

  // §5.5 -------------------------------------------------------------------------------------------------------
  listValuations: { params: orgParams, response: { items: [valuation] } },
  recordValuation: {
    params: orgParams,
    body: {
      provider: "Example Valuation Partners",
      effectiveDate: "2026-12-01",
      prices: [{ stockClassId: COMMON_CLASS_ID, pricePerShare: "0.95" }],
      reportDocumentId: DOCUMENT_ID,
    },
    response: valuation,
    invalid: [
      { body: { provider: "Example Valuation Partners", effectiveDate: "2026-12-01", prices: [], reportDocumentId: DOCUMENT_ID } },
      { body: { provider: "Example Valuation Partners", effectiveDate: "2026-12-01", prices: [{ stockClassId: COMMON_CLASS_ID, pricePerShare: "0.950" }], reportDocumentId: DOCUMENT_ID } },
      { body: { provider: "Example Valuation Partners", effectiveDate: "2026-12-01", prices: [{ stockClassId: COMMON_CLASS_ID, pricePerShare: "0.95" }] } },
    ],
  },
  getFmv: {
    params: orgParams,
    query: { date: "2026-12-10" },
    response: { date: "2026-12-10", stockClassId: COMMON_CLASS_ID, fmv: { valuationId: VALUATION_ID, valuationName: "Dec 2026 Valuation", pricePerShare: "0.95", splitAdjusted: false, status: "presumptively_valid" } },
    invalid: [{ query: {} }],
  },
  flagMaterialEvent: {
    params: orgParams,
    body: { eventDate: "2026-12-20", description: "Signed term sheet for a priced round" },
    response: {
      ...valuation,
      status: "review_required",
      events: [{ id: VALUATION_EVENT_ID, kind: "MATERIAL_EVENT", eventDate: "2026-12-20", description: "Signed term sheet for a priced round", documentId: null, reversesEventId: null, createdBy: "Morgan Admin", createdAt: T }],
    },
  },
  getValuation: {
    params: { orgId: ORG_ID, id: VALUATION_ID },
    response: {
      ...valuation,
      documents: [{ id: DOCUMENT_ID, filename: "409A report.pdf", kind: "VALUATION_REPORT" }],
      grants: [{ securityId: OPTION_ID, displayId: "OPT-7", stakeholderId: STAKEHOLDER_ID, grantDate: "2026-12-10", exercisePrice: "0.95" }],
    },
    invalid: [{ params: { orgId: ORG_ID, id: "fmv" } }],
  },
  clearValuationReview: {
    params: { orgId: ORG_ID, id: VALUATION_ID },
    body: { eventDate: "2027-01-05", description: "Provider confirms the 409A stands", documentId: DOCUMENT_ID },
    response: valuation,
    invalid: [{ body: { eventDate: "2027-01-05", description: "Provider confirms the 409A stands" } }],
  },
  reverseValuationEvent: {
    params: { orgId: ORG_ID, id: VALUATION_ID, eventId: VALUATION_EVENT_ID },
    body: { note: "Flagged on the wrong valuation", confirmation: "Dec 2026 Valuation" },
    response: valuation,
  },
  voidValuation: {
    params: { orgId: ORG_ID, id: VALUATION_ID },
    body: { eventDate: "2026-12-11", description: "Recorded with the wrong price" },
    response: { ...valuation, status: "voided" },
  },

  // §6 ---------------------------------------------------------------------------------------------------------
  terminateStakeholder: {
    params: orgParams,
    query: { dryRun: "true" },
    body: terminateBody,
    dryRunBody: { stakeholderId: STAKEHOLDER_ID, terminationDate: "2026-12-04", terminationType: "voluntary" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false, notifications: [{ type: "stakeholder.exit_summary", recipients: 2, held: true }] },
    invalid: [
      { body: { ...terminateBody, terminationType: "layoff" } },
      { body: { ...terminateBody, exitSummary: "yes" } },
      { body: { ...terminateBody, accelerations: [{ securityId: OPTION_ID, quantity: "-3", reason: "x", documentId: DOCUMENT_ID }] } },
      { body: { ...terminateBody, expectedDiffSha256: undefined } },
      { query: { dryRun: "1" } },
    ],
  },
  scheduleTermination: {
    params: orgParams,
    query: { dryRun: "false" },
    body: { ...terminateBody, terminationDate: "2027-01-15", expectedLedgerSeq: undefined },
    dryRunBody: { stakeholderId: STAKEHOLDER_ID, terminationDate: "2027-01-15", terminationType: "voluntary" },
    response: { scheduledTerminationId: SCHEDULED_TERMINATION_ID, preview: commandResult },
    invalid: [{ body: { ...terminateBody, expectedDiffSha256: undefined } }],
  },
  cancelScheduledTermination: {
    params: orgParams,
    body: { scheduledTerminationId: SCHEDULED_TERMINATION_ID, version: 1, note: "Offer withdrawn" },
    response: scheduledTermination,
    invalid: [{ body: { scheduledTerminationId: SCHEDULED_TERMINATION_ID, version: 1, note: "Offer withdrawn", ...guard } }],
  },
  exerciseOption: {
    params: orgParams,
    query: {},
    body: exerciseBody,
    dryRunBody: { ...exerciseBody, expectedLedgerSeq: undefined, expectedDiffSha256: undefined },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false, warnings: [{ code: "PAYMENT_EXCEEDS_COST", message: "Refund 0.01" }] },
    invalid: [
      { body: { ...exerciseBody, payment: { ...exerciseBody.payment, payerIsHolder: false } } },
      { body: { ...exerciseBody, payment: { ...exerciseBody.payment, method: "MANUAL_UNSPECIFIED" } } },
      { body: { ...exerciseBody, lots: [{ portion: "ISO", quantity: "3000" }, { portion: "ISO", quantity: "3000" }] } },
      { body: { ...exerciseBody, fmv: { source: "manual", pricePerShare: "1.2" } } },
      { body: { ...exerciseBody, quantity: 6000 } },
    ],
  },
  grantEquityCompensation: {
    params: orgParams,
    query: { dryRun: "true" },
    body: grantBody,
    dryRunBody: { ...grantBody, expectedLedgerSeq: undefined, expectedDiffSha256: undefined },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false, created: { securityIds: [OPTION_ID], scheduledTerminationIds: [], vestingTermsIds: [] } },
    invalid: [
      { body: { ...grantBody, isoAttestations: undefined } },
      { body: { ...grantBody, grantDate: "2026-12-12" } },
      { body: { ...grantBody, vesting: { ...grantBody.vesting, matchesSignedAgreement: false } } },
      { body: { ...grantBody, executedAgreement: { documentId: DOCUMENT_ID, signedByHolderAndSignatory: false } } },
      // Executed or awaiting signatures, never both; the holder-signed agreement when only the company signs later.
      { body: { ...grantBody, awaitingSignatures: { missing: "both" } } },
      { body: { ...grantBody, executedAgreement: undefined, awaitingSignatures: { missing: "company" } } },
      { body: { ...grantBody, optionType: "INTL" } },
    ],
  },
  cancelSecurity: {
    params: orgParams,
    body: { ...guard, securityId: OPTION_ID, effectiveDate: "2026-12-10", reason: "HOLDER_WAIVER", documentId: DOCUMENT_ID, confirmation: "OPT-7" },
    dryRunBody: { securityId: OPTION_ID, effectiveDate: "2026-12-10", reason: "NOT_EXECUTED", documentId: DOCUMENT_ID, confirmation: "OPT-7" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false },
    invalid: [
      { body: { ...guard, securityId: OPTION_ID, effectiveDate: "2026-12-10", reason: "EXPIRED", documentId: DOCUMENT_ID, confirmation: "OPT-7" } },
      { body: { ...guard, securityId: OPTION_ID, effectiveDate: "2026-12-10", reason: "HOLDER_WAIVER", confirmation: "OPT-7" } },
    ],
  },
  recordRepurchase: {
    params: orgParams,
    body: repurchaseBody,
    dryRunBody: { ...repurchaseBody, expectedLedgerSeq: undefined, expectedDiffSha256: undefined, confirmation: undefined },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false, created: { securityIds: [uid(34)], scheduledTerminationIds: [], vestingTermsIds: [] } },
    invalid: [
      { body: { ...repurchaseBody, consideration: { ...repurchaseBody.consideration, method: "MANUAL_UNSPECIFIED" } } },
      { body: { ...repurchaseBody, noticeDocumentId: undefined } },
      { body: { ...repurchaseBody, pricePerShare: "0" } },
      { body: { ...repurchaseBody, confirmation: undefined } },
      { body: { ...repurchaseBody, balanceDisplayId: "CS-9" } },
    ],
  },
  markExecuted: {
    params: orgParams,
    body: { ...guard, securityId: OPTION_ID, executedAgreementDocumentId: DOCUMENT_ID, signatureDates: { company: "2026-12-08" }, attestation: "This PDF bears both signatures", confirmation: "OPT-7" },
    dryRunBody: { securityId: OPTION_ID, executedAgreementDocumentId: DOCUMENT_ID, signatureDates: {}, attestation: "This PDF bears both signatures", confirmation: "OPT-7" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false },
    invalid: [
      { body: { ...guard, securityId: OPTION_ID, executedAgreementDocumentId: DOCUMENT_ID, signatureDates: {}, attestation: "Signed", confirmation: "OPT-7" } },
      // One party's signature attests that party's signature, with that party's date only.
      { body: { ...guard, securityId: OPTION_ID, signed: "holder", executedAgreementDocumentId: DOCUMENT_ID, signatureDates: {}, attestation: "This PDF bears both signatures", confirmation: "OPT-7" } },
      { body: { ...guard, securityId: OPTION_ID, signed: "company", executedAgreementDocumentId: DOCUMENT_ID, signatureDates: { holder: "2026-12-08" }, attestation: "This PDF bears the company signatory's signature", confirmation: "OPT-7" } },
    ],
  },
  recordLeaveOfAbsence: {
    params: orgParams,
    body: { ...guard, stakeholderId: STAKEHOLDER_ID, startDate: "2026-09-01", endDate: null, returnGuaranteed: false },
    dryRunBody: { stakeholderId: STAKEHOLDER_ID, startDate: "2026-09-01", endDate: "2026-12-01", returnGuaranteed: true },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false },
    invalid: [{ body: { ...guard, stakeholderId: STAKEHOLDER_ID, startDate: "2026-09-01", returnGuaranteed: false } }],
  },
  extendExerciseDeadline: {
    params: orgParams,
    body: { ...guard, securityId: OPTION_ID, newContractualDeadline: "2027-06-30", documentId: DOCUMENT_ID, note: "Separation agreement section 4", confirmation: "OPT-7" },
    dryRunBody: { securityId: OPTION_ID, newContractualDeadline: "2027-06-30", documentId: DOCUMENT_ID, note: "Separation agreement section 4", confirmation: "OPT-7" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false, warnings: [{ code: "ISO_MODIFICATION_RISK", message: "Counsel decides" }] },
    invalid: [{ body: { ...guard, securityId: OPTION_ID, newContractualDeadline: "2027-06-30", documentId: DOCUMENT_ID, confirmation: "OPT-7" } }],
  },
  setPlanTerms: {
    params: orgParams,
    body: { ...guard, stockPlanId: PLAN_ID, effectiveDate: "2027-01-01", returnRules, defaultTerminationWindows: sixWindows, defaultRepurchaseWindow: null, status: "active", pourOverPlanId: null, documentId: DOCUMENT_ID, note: "Counsel confirmed the plan's rules" },
    dryRunBody: { stockPlanId: PLAN_ID, effectiveDate: "2027-01-01", returnRules, defaultTerminationWindows: sixWindows, defaultRepurchaseWindow: { period: "90", unit: "DAYS" }, status: "active", pourOverPlanId: null, documentId: DOCUMENT_ID, note: "Counsel confirmed the plan's rules" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false },
    invalid: [
      { body: { ...guard, stockPlanId: PLAN_ID, effectiveDate: "2027-01-01", returnRules: { ...returnRules, sharesWithheldForTax: undefined }, defaultTerminationWindows: sixWindows, defaultRepurchaseWindow: null, status: "active", pourOverPlanId: null, documentId: DOCUMENT_ID, note: "n" } },
      { body: { ...guard, stockPlanId: PLAN_ID, effectiveDate: "2027-01-01", returnRules, defaultTerminationWindows: sixWindows.slice(0, 5), defaultRepurchaseWindow: null, status: "active", pourOverPlanId: null, documentId: DOCUMENT_ID, note: "n" } },
      { body: { ...guard, stockPlanId: PLAN_ID, effectiveDate: "2027-01-01", returnRules, defaultTerminationWindows: [...sixWindows.slice(0, 5), window("VOLUNTARY", "6")], defaultRepurchaseWindow: null, status: "active", pourOverPlanId: null, documentId: DOCUMENT_ID, note: "n" } },
    ],
  },
  mergeStakeholders: {
    params: orgParams,
    body: { ...guard, mergedStakeholderId: OTHER_STAKEHOLDER_ID, survivingStakeholderId: STAKEHOLDER_ID, reason: "Duplicate import record", confirmation: "Robin Sample" },
    dryRunBody: { mergedStakeholderId: OTHER_STAKEHOLDER_ID, survivingStakeholderId: STAKEHOLDER_ID, reason: "Duplicate import record" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false },
    invalid: [{ body: { ...guard, mergedStakeholderId: OTHER_STAKEHOLDER_ID, survivingStakeholderId: STAKEHOLDER_ID, confirmation: "Robin Sample" } }],
  },
  reverseCommand: {
    params: orgParams,
    body: { commandId: OTHER_COMMAND_ID, note: "Recorded against the wrong grant", notifyHolder: true, expectedLedgerSeq: 412, expectedDiffSha256: sha(13), confirmation: "OPT-7" },
    response: { ...commandResult, commandId: COMMAND_ID, dryRun: false, notifications: [{ type: "ledger.correction_notice", recipients: 1, held: false }] },
    invalid: [{ body: { commandId: OTHER_COMMAND_ID, expectedLedgerSeq: 412, expectedDiffSha256: sha(13), confirmation: "OPT-7" } }],
  },
  getReversalPreview: { params: { orgId: ORG_ID, id: COMMAND_ID }, response: reversalPreview },
  getCommand: {
    params: { orgId: ORG_ID, id: COMMAND_ID },
    response: { ...commandSummary, transactions: [transaction], dependencies: [], dependents: [{ commandId: OTHER_COMMAND_ID, type: "exercise-option", kind: "consumes_security", reversed: false }] },
  },
  listExpiryRuns: {
    params: { orgId: ORG_ID },
    response: { items: [{ runId: 77, localDate: "2027-01-02", startedAt: 1798909200000, state: "pending", proposalCount: 1 }] },
    invalid: [{ params: { orgId: "acme" } }],
  },
  getExpiryRun: {
    params: { orgId: ORG_ID, runId: "77" },
    response: {
      runId: 77, localDate: "2027-01-02", startedAt: 1798909200000, state: "confirming", proposalCount: 1,
      confirmedAt: null, confirmedBy: null, confirmationStartedAt: 1798912800000,
      proposals: [{
        securityId: OPTION_ID, displayId: "OPT-26", family: "EQUITY_COMPENSATION",
        holder: { stakeholderId: STAKEHOLDER_ID, name: "Synthetic Holder S27", email: "s•••@acme.test" },
        quantity: "21250", reason: "contractual_deadline", lastExerciseDate: "2027-01-01", effectiveDate: "2027-01-02",
        confirmable: { quantity: "21250", effectiveDate: "2027-01-02" },
      }],
    },
    invalid: [{ params: { orgId: ORG_ID, runId: "seventy" } }],
  },
  confirmExpiryRun: {
    params: { orgId: ORG_ID, runId: "77" },
    body: { expectedLedgerSeq: 412, securityIds: [OPTION_ID], expectedEffectSha256s: { [OPTION_ID]: sha(6) }, switchToAutomatic: true },
    dryRunBody: { securityIds: [OPTION_ID] },
    response: { runId: 77, commands: [{ ...commandResult, commandId: COMMAND_ID, dryRun: false }], expiryMode: "automatic" },
    invalid: [
      { params: { orgId: ORG_ID, runId: "seventy" } },
      { body: { expectedLedgerSeq: 412, securityIds: [OPTION_ID], switchToAutomatic: true } },
      // A reviewed effect for every security confirmed, and for no other.
      { body: { expectedLedgerSeq: 412, securityIds: [OPTION_ID], expectedEffectSha256s: {}, switchToAutomatic: true } },
      { body: { expectedLedgerSeq: 412, securityIds: [], expectedEffectSha256s: { [OPTION_ID]: sha(6) }, switchToAutomatic: true } },
    ],
  },

  // §7 ---------------------------------------------------------------------------------------------------------
  getDashboard: { params: orgParams, response: dashboard, invalid: [{ response: { ...dashboard, topStakeholders: [{ stakeholderId: OTHER_STAKEHOLDER_ID, name: "Robin Sample", fullyDiluted: "3000000", pct: "12.5" }] } }] },
  getCapTable: {
    params: orgParams,
    query: { asOf: "2026-12-10", tab: "ownership" },
    response: capTable,
    invalid: [{ query: { tab: "pie" } }, { response: { ...capTable, availablePool: { fullyDiluted: "250000", fullyDilutedPct: "10/960" } } }],
  },
  getSecuritiesStatus: { params: orgParams, response: securitiesStatus },
  listSecurities: {
    params: orgParams,
    query: { family: "EQUITY_COMPENSATION" },
    response: { ...echo, items: [security] },
    invalid: [{ query: { family: "OPTION" } }, { response: { ...echo, items: [{ ...security, subtype: "OPTION_INTL" }] } }],
  },
  getSecurity: { params: securityParams, query: { asKnownAt: "412" }, response: securityDetail },
  downloadSecurityCertificate: {
    params: { orgId: ORG_ID, id: SHARES_ID },
    responseHeaders: { ...attachmentHeaders("Stock certificate CS-4.pdf", "application/pdf"), digest: `sha-256=${"q".repeat(43)}=` },
  },
  getSecurityVesting: {
    params: securityParams,
    query: { asOf: "2026-12-10" },
    response: { ...echo, securityId: OPTION_ID, quantity: "48000", vested: "18000", unvested: "30000", vestingStartDate: "2024-12-10", vestingStopDate: null, events: [vestingEvent] },
  },
  getSecurityTimeline: {
    params: securityParams,
    response: { items: [{ kind: "transaction", at: T, effectiveDate: "2024-12-10", transactionId: TX_ID, commandId: COMMAND_ID, type: "TX_EQUITY_COMPENSATION_ISSUANCE", summary: "Granted 48,000 ISO", actor: "Morgan Admin", note: null, securityId: OPTION_ID }] },
  },
  getTerminationPreview: {
    params: securityParams,
    query: { terminationDate: "2026-12-04", terminationType: "voluntary" },
    response: { securityId: OPTION_ID, terminationDate: "2026-12-04", terminationType: "voluntary", vestingStopDate: "2026-12-04", vested: "18000", unvested: "30000", exercisable: "18000", repurchaseable: "0", contractualDeadline: "2027-03-04", isoDeadline: "2027-03-04" },
    invalid: [{ query: { terminationDate: "2026-12-04" } }],
  },
  listTransactions: {
    params: orgParams,
    query: { type: "TX_EQUITY_COMPENSATION_ISSUANCE", cursor: "c-411", limit: "25" },
    response: { items: [transaction], nextCursor: "c-410" },
    invalid: [{ query: { limit: "500" } }, { query: { type: "grant" } }, { response: { items: [{ ...transaction, quantity: "48000.00" }], nextCursor: null } }],
  },
  getTransaction: {
    params: { orgId: ORG_ID, id: TX_ID },
    response: { ...transaction, command: commandSummary, reversal: null },
  },
  listExercises: { params: orgParams, query: { year: "2026" }, response: { items: [exerciseRecord] }, invalid: [{ query: { year: "twenty" } }] },
  listExerciseRequests: { params: orgParams, response: { items: [exerciseRequest] } },
  getExerciseRequest: { params: { orgId: ORG_ID, id: EXERCISE_REQUEST_ID }, response: exerciseRequest },
  listSignatureRequests: {
    params: orgParams,
    query: { securityId: OPTION_ID },
    response: {
      items: [
        { id: SIGNATURE_REQUEST_ID, securityId: OPTION_ID, exerciseRequestId: null, documentId: DOCUMENT_ID, signerRole: "COMPANY_SIGNATORY", signerName: "Casey Officer", signerEmail: null, status: "PENDING", lastReminderAt: T, method: null, evidence: null, evidenceSha256: null, signedAt: null, resolvedAt: null, resolutionNote: null, importedFromPulley: true, createdAt: T },
      ],
    },
  },
  listCertificates: {
    params: orgParams,
    response: {
      items: [
        { id: CERTIFICATE_ID, securityId: SHARES_ID, certificateNumber: "CS-4", status: "ISSUED", issuedDate: "2025-04-01", cancelledDate: null, cancelReason: null, documentId: DOCUMENT_ID, signatories: [], legends: [{ name: "Rule 144", text: "These shares are restricted." }], renderingNote: "Unsigned, rendered by the previous provider", importedFromPulley: true, generated: false },
      ],
    },
  },
  listLegends: { params: orgParams, response: { items: [{ id: LEGEND_ID, kind: "LEGEND", name: "Rule 144", text: "These shares are restricted.", archivedAt: null, version: 1 }] } },
  listCertificateTerms: { params: orgParams, response: { items: [{ id: LEGEND_ID, kind: "CERTIFICATE_TERMS", name: "Standard terms", text: "Terms text.", archivedAt: null, version: 1 }] } },
  listElections83b: {
    params: orgParams,
    query: {},
    response: { items: [{ id: ELECTION_ID, securityId: SHARES_ID, status: "FILED", transferDate: "2024-01-10", dueDate: "2024-02-09", filedDate: "2024-01-20", proofDocumentId: DOCUMENT_ID, supersedesId: null, importedFromPulley: true, createdAt: T }] },
  },
  listOrgAudit: {
    params: orgParams,
    query: { action: "command.grant-equity-compensation", actorType: "user" },
    response: { items: [auditEvent], nextCursor: null },
    invalid: [{ query: { actorType: "robot" } }, { query: { actorId: "" } }, { query: { actorId: "u".repeat(129) } }],
  },

  // §8 ---------------------------------------------------------------------------------------------------------
  uploadDocument: {
    params: orgParams,
    headers: uploadHeaders,
    response: { ...document, links: [{ ...documentLink }], version: 1 },
    invalid: [
      { headers: { ...uploadHeaders, "x-content-sha256": "ABC" } },
      { headers: { ...uploadHeaders, "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation" } },
      { headers: { ...uploadHeaders, "x-link-role": undefined } },
      { headers: { ...uploadHeaders, "content-type": "application/x-msdownload" } },
    ],
  },
  listDocuments: {
    params: orgParams,
    query: { kind: "GRANT_AGREEMENT", targetType: "security", targetId: OPTION_ID },
    response: { items: [document], nextCursor: null },
    invalid: [{ query: { targetType: "security" } }, { query: { kind: "MEMO" } }],
  },
  getDocument: {
    params: documentParams,
    response: { ...document, versions: [{ id: OTHER_DOCUMENT_ID, versionLabel: "v1", createdAt: T - 1000, supersedesDocumentId: null }] },
  },
  patchDocument: {
    params: documentParams,
    body: { version: 3, collectionId: COLLECTION_ID },
    response: { ...document, collectionId: COLLECTION_ID, version: 4 },
    invalid: [{ body: { version: 3 } }, { body: { version: 3, sha256: sha(1) } }],
  },
  freezeDocument: {
    params: documentParams,
    body: { version: 3 },
    response: { ...document, frozenAt: T, frozenManifestSha256: sha(7), links: [{ ...document.links[0], capturedAtFreeze: true }], version: 4 },
    invalid: [{ body: {} }, { body: { version: 3, confirm: true } }],
  },
  addDocumentLink: {
    params: documentParams,
    body: { role: "AGREEMENT", target: { type: "security", id: OPTION_ID } },
    response: document,
    invalid: [{ body: { role: "AGREEMENT", target: { type: "org", id: ORG_ID } } }, { body: { role: "AGREEMENT", target: { type: "security", id: OPTION_ID, extra: true } } }],
  },
  revokeDocumentLink: {
    params: { orgId: ORG_ID, id: DOCUMENT_ID, linkId: LINK_ID },
    body: { reason: "Linked to the wrong grant" },
    response: { ...document, links: [{ ...documentLink, revokedAt: T, revokeReason: "Linked to the wrong grant" }] },
    invalid: [{ body: { reason: "x".repeat(501) } }],
  },
  setHolderVisibility: { params: documentParams, body: { version: 3, visible: true }, response: document },
  uploadDocumentVersion: { params: documentParams, headers: { ...uploadHeaders, "x-link-target": undefined, "x-link-id": undefined, "x-link-role": undefined }, response: { ...document, id: OTHER_DOCUMENT_ID, supersedesDocumentId: DOCUMENT_ID } },
  downloadDocument: { params: documentParams, responseHeaders: downloadHeaders },
  issueTransfer: {
    params: orgParams,
    body: { direction: "download", path: `/api/orgs/${ORG_ID}/documents/${DOCUMENT_ID}/download` },
    response: {
      id: TRANSFER_ID, url: `https://captable.example.test/api/transfers/${TRANSFER_ID}`, method: "GET", token: "a".repeat(64), expiresAt: T,
      headers: { "X-Transfer-Token": "a".repeat(64) },
      curl: `curl --fail -sS -o <file> -H 'X-Transfer-Token: ${"a".repeat(64)}' 'https://captable.example.test/api/transfers/${TRANSFER_ID}'`,
    },
    invalid: [
      { body: { direction: "download", path: "/api/me" } },
      { body: { direction: "upload", path: `/api/orgs/${ORG_ID}/documents`, filename: "Consent.pdf", contentType: "application/pdf", byteSize: 10 * 1024 * 1024 + 1, sha256: "a".repeat(64), kind: "board_consent" } },
      { response: { method: "POST" } },
    ],
  },
  listCollections: { params: orgParams, response: { items: [collection] } },
  createCollection: { params: orgParams, body: { name: "Board consents" }, response: collection, invalid: [{ body: { name: "" } }] },
  patchCollection: { params: { orgId: ORG_ID, id: COLLECTION_ID }, body: { version: 1, archived: true }, response: { ...collection, archivedAt: T, version: 2 } },

  // §9 ---------------------------------------------------------------------------------------------------------
  runReport: {
    params: { orgId: ORG_ID, reportKey: "cap-table" },
    query: { format: "json", asOf: "2026-12-31", includePii: "false" },
    responseHeaders: attachmentHeaders("AcmeRobotics_CapTable_2026-12-31.json", "application/json"),
    response: {
      reportKey: "cap-table",
      generatedAt: T,
      asOf: "2026-12-31",
      asKnownAt: null,
      ledgerSeq: 412,
      ledgerHeadHash: HEAD,
      engineVersion: ENGINE,
      includePii: false,
      sheets: [{ name: "Ownership", columns: ["Stakeholder", "Fully diluted", "FD %"], rows: [["Dana Example", "60000", "1/400"]] }],
    },
    invalid: [{ params: { orgId: ORG_ID, reportKey: "ownership" } }, { query: { format: "pdf" } }, { query: { includePii: "yes" } }],
  },
  listSnapshots: { params: orgParams, response: { items: [snapshot] } },
  createSnapshot: {
    params: orgParams,
    body: { asOfDate: "2026-11-30", kind: "MONTH_END", note: "November close" },
    response: snapshot,
    invalid: [{ body: { asOfDate: "2026-11-30", kind: "MIGRATION_BASELINE" } }, { body: { asOfDate: "2026-11-31", kind: "ADHOC" } }, { body: { asOfDate: "2026-11-30", kind: "ADHOC", note: "" } }],
  },
  getSnapshot: { params: { orgId: ORG_ID, id: SNAPSHOT_ID }, response: snapshot, invalid: [{ response: { ...snapshot, sha256: "not-a-hash" } }] },
  getSnapshotFull: { params: { orgId: ORG_ID, id: SNAPSHOT_ID }, responseHeaders: attachmentHeaders("AcmeRobotics_Snapshot_2026-11-30_00000000.json", "application/json") },
  getStakeholderTaxId: {
    params: { orgId: ORG_ID, id: STAKEHOLDER_ID },
    response: taxIdExample,
    invalid: [{ response: { taxId: { ...taxIdExample.taxId, tin: "123-45-6789" } } }, { response: { taxId: { ...taxIdExample.taxId, last4: "678" } } }],
  },
  setStakeholderTaxId: {
    params: { orgId: ORG_ID, id: STAKEHOLDER_ID },
    body: { kind: "SSN", tin: "123-45-6789" },
    response: taxIdExample,
    invalid: [{ body: { kind: "SSN", tin: "12345678" } }, { body: { kind: "ITIN", tin: "123-45-6789" } }, { body: { kind: "EIN", tin: "123456789" } }, { body: { kind: "SSN", tin: "666-12-3456" } }],
  },
  importTaxIds: {
    params: orgParams,
    body: { rows: [{ line: 2, stakeholder: "dana@example.test", kind: "SSN", tin: "123-45-6789", address }, { line: 3, stakeholder: STAKEHOLDER_ID, kind: "itin", tin: "912-70-1234" }] },
    response: { saved: 2, addressesSaved: 1, refused: [{ line: 4, message: "Enter 9 digits" }] },
    invalid: [{ body: { rows: [] } }, { body: { rows: [{ line: 0, stakeholder: "dana@example.test", kind: "SSN", tin: "123456789" }] } }, { body: { file: "a.csv" } }],
  },
  getTaxSettings: { params: orgParams, response: taxSettingsExample, invalid: [{ response: { ...taxSettingsExample, disclosure: { text: "x", version: "1", sha256: "nope" } } }] },
  saveTaxSettings: {
    params: orgParams,
    body: { version: 1, box6: null, disclosure: { text: taxSettingsExample.disclosure.text, version: "2026-1" } },
    response: taxSettingsExample,
    invalid: [
      { body: { version: 1, box6: { name: "Parent Example Corp.", address, ein: "123456789" }, disclosure: null } },
      { body: { version: 1, box6: null, disclosure: { text: " ", version: "1" } } },
    ],
  },
  getTaxForms: {
    params: orgParams,
    query: { taxYear: "2026" },
    response: taxFormsExample,
    invalid: [{ query: { taxYear: "26" } }, { response: { ...taxFormsExample, forms: [{ ...taxFormExample, tin: "123456789" }] } }, { response: { ...taxFormsExample, forms: [{ ...taxFormExample, status: "filed" }] } }],
  },
  prepareTaxForms: { params: orgParams, body: { taxYear: 2026 }, response: { taxYear: 2026, changed: 4 }, invalid: [{ body: { taxYear: "2026" } }] },
  issueTaxForms: {
    params: orgParams,
    body: { taxYear: 2026, confirmation: "2026" },
    response: { taxYear: 2026, changed: 4, remaining: 0 },
    invalid: [{ body: { taxYear: 2026, confirmation: "2025" } }, { body: { taxYear: 2026 } }],
  },
  correctTaxForm: { params: { orgId: ORG_ID, id: TAX_FORM_ID }, body: { version: 2 }, response: { taxYear: 2026, changed: 1 }, invalid: [{ body: { version: 0 } }] },
  recordTaxFormMailed: { params: { orgId: ORG_ID, id: TAX_FORM_ID }, body: { version: 2 }, response: { taxYear: 2026, changed: 1 } },
  downloadTaxFormPrintPack: {
    params: orgParams,
    query: { taxYear: "2026", ids: `${TAX_FORM_ID},${OTHER_TAX_FORM_ID}` },
    responseHeaders: attachmentHeaders("Form 3921 2026 print pack.pdf", "application/pdf"),
    invalid: [{ query: { taxYear: "next" } }],
  },
  exportTaxForms: {
    params: orgParams,
    body: { taxYear: 2026, confirmation: "2026", templateHeader: "Tax Year,Account Number,Transferor TIN" },
    responseHeaders: attachmentHeaders("Form 3921 2026 IRIS.csv", "text/csv"),
    invalid: [{ body: { taxYear: 2026, confirmation: "2026" } }, { body: { taxYear: 2026, confirmation: "yes", templateHeader: "Tax Year" } }],
  },
  recordTaxFormUpload: {
    params: { orgId: ORG_ID, id: TAX_UPLOAD_ID },
    body: { version: 2, state: "accepted_with_errors", note: "IRIS listed one error", records: [{ recordId: TAX_FORM_ID, result: "error" }] },
    response: { taxYear: 2026, changed: 1 },
    invalid: [{ body: { version: 2, state: "pending", note: "Back" } }, { body: { version: 2, state: "accepted", note: "" } }, { body: { version: 2, state: "rejected", note: "No", records: [{ recordId: TAX_FORM_ID, result: "accepted" }] } }],
  },
  submitTaxFormCorrection: {
    params: { orgId: ORG_ID, id: TAX_FORM_ID },
    body: { receiptId: "1095-12345-999", note: "Entered in the IRIS correction flow" },
    response: { taxYear: 2026, changed: 1 },
    invalid: [{ body: { note: "Entered" } }],
  },
  settleTaxFormError: {
    params: { orgId: ORG_ID, uploadId: TAX_UPLOAD_ID, id: TAX_FORM_ID },
    body: { note: "The name control matches the SSA's record; no change needed" },
    response: { taxYear: 2026, changed: 1 },
    invalid: [{ body: { note: "" } }],
  },
  markTaxYear: {
    params: orgParams,
    body: { taxYear: 2026, confirmation: "2026", note: "Copy B and Copy A made by hand from the earlier reports" },
    response: { taxYear: 2026, changed: 3 },
    invalid: [{ body: { taxYear: 2026, confirmation: "2026", note: "" } }, { body: { taxYear: 2026, confirmation: "2027", note: "By hand" } }],
  },
  acceptTaxYear: {
    params: orgParams,
    body: { taxYear: 2026, confirmation: "2026", note: "CORRECTED form filed outside for the reversed exercise" },
    response: { taxYear: 2026, changed: 2 },
    invalid: [{ body: { taxYear: 2026, note: "Filed" } }],
  },
  clearTaxYear: { params: orgParams, body: { taxYear: 2026, confirmation: "2026" }, response: { taxYear: 2026, changed: 1 }, invalid: [{ body: { taxYear: 2026, confirmation: "" } }] },
  getPortalOverview: {
    query: { asOf: "2026-12-10" },
    response: portalOverview,
    invalid: [{ response: { ...portalOverview, fullyDilutedPct: "1/400" } }],
  },
  getPortalSecurity: {
    params: { orgId: ORG_ID, id: OPTION_ID },
    query: {},
    response: portalSecurityDetail,
    invalid: [
      { response: { ...portalSecurityDetail, status: "RETRACTED" } },
      { response: { ...portalSecurityDetail, numbers: { ...portalSecurityDetail.numbers, fullyDiluted: "48000" } } },
      { response: portalSecurity },
      { response: { ...portalSecurityDetail, detail: { ...portalSecurityDetail.detail, exercises: [{ ...portalSecurityDetail.detail.exercises[0], fmvAtExercise: "1.10" }] } } },
    ],
  },
  listPortalDocuments: { params: orgParams, response: [portalDocument, { ...portalDocument, id: OTHER_DOCUMENT_ID, kind: "PLAN_DOCUMENT", scope: "company" }] },
  getHowToExercise: {
    params: orgParams,
    response: {
      text: "Sign the notice of exercise and send payment.",
      noticeForm: { ...portalDocument, kind: "NOTICE_OF_EXERCISE", scope: "company" },
      privacyNotice: { ...portalDocument, id: OTHER_DOCUMENT_ID, filename: "Privacy notice.pdf", kind: "OTHER", scope: "company" },
      paymentInstructions: paymentDetails,
      companyContact: { name: "Acme Equity Desk", email: "equity@acme.example" },
    },
    invalid: [
      { response: { text: "", noticeForm: null, paymentInstructions: null, companyContact: null } },
      { response: { text: "", noticeForm: null, privacyNotice: { ...portalDocument, id: OTHER_DOCUMENT_ID, scope: "company", counselApprovedBy: "Example LLP" }, paymentInstructions: null, companyContact: null } },
    ],
  },
  getPortalTax: {
    params: orgParams,
    response: {
      taxId: { kind: "SSN", last4: "6789" },
      disclosure: taxSettingsExample.disclosure,
      consent: { given: true, at: T, disclosureVersion: "2026-1", current: true },
      forms: [{ id: TAX_FORM_ID, taxYear: 2026, corrected: false, documentId: DOCUMENT_ID, issuedAt: T }],
    },
    invalid: [{ response: { taxId: { kind: "SSN", last4: "6789", tin: "123456789" }, disclosure: null, consent: null, forms: [] } }],
  },
  setPortalTaxId: {
    params: orgParams,
    body: { kind: "ITIN", tin: "912-70-1234" },
    response: { taxId: { kind: "ITIN", last4: "1234" } },
    invalid: [{ body: { kind: "ITIN", tin: "912-40-1234" } }],
  },
  saveTaxConsent: {
    params: orgParams,
    body: { action: "consent", disclosureSha256: sha(41) },
    response: { given: true, at: T, disclosureVersion: "2026-1" },
    invalid: [{ body: { action: "consent" } }, { body: { action: "withdraw", disclosureSha256: sha(41) } }],
  },
  recordPortalVisit: {
    params: orgParams,
    response: { firstVisit: true, privacyNotice: { ...portalDocument, id: OTHER_DOCUMENT_ID, filename: "Privacy notice.pdf", kind: "OTHER", scope: "company" } },
    invalid: [
      { response: { firstVisit: true } },
      { response: { firstVisit: false, privacyNotice: null, seenAt: T } },
    ],
  },
  downloadPortalDocument: { params: { id: DOCUMENT_ID }, responseHeaders: downloadHeaders },
  downloadPortalCertificate: {
    params: { orgId: ORG_ID, id: SHARES_ID },
    responseHeaders: { ...attachmentHeaders("Stock certificate CS-4.pdf", "application/pdf"), digest: `sha-256=${"q".repeat(43)}=` },
  },

  listNotifications: {
    params: orgParams,
    query: { status: "held", relatedId: COMMAND_ID, limit: "50" },
    response: { items: [heldMail], nextCursor: null },
    invalid: [{ query: { status: "sent" } }, { query: { status: "held", type: "exercise.recorded" } }, { query: { status: "held", relatedId: "OPT-7" } }, { response: { items: [{ ...heldMail, lastError: 5 }], nextCursor: null } }],
  },
  releaseNotifications: {
    params: orgParams,
    body: { ids: [MAIL_ID] },
    response: { items: [{ ...heldMail, status: "queued", nextAttemptAt: T }] },
    invalid: [{ body: { ids: [] } }, { body: { ids: ["not-an-id"] } }],
  },
  discardNotifications: {
    params: orgParams,
    body: { ids: [MAIL_ID], reason: "Written before the correction" },
    response: { items: [{ ...heldMail, status: "cancelled" }] },
    invalid: [{ body: { ids: [MAIL_ID] } }, { body: { ids: [MAIL_ID], reason: "  " } }],
  },
  resendNotification: {
    params: { orgId: ORG_ID, id: MAIL_ID },
    response: { ...heldMail, id: OTHER_MAIL_ID, type: "holder.email_changed", label: "Sign-in e-mail changed", status: "queued", nextAttemptAt: T },
    invalid: [{ response: { ...heldMail, status: "bounced" } }],
  },

  // §11 --------------------------------------------------------------------------------------------------------
  verifyLedger: { params: orgParams, response: ledgerVerification },
  getSystemStatus: {
    params: orgParams,
    response: {
      orgId: ORG_ID,
      frozen: null,
      dueWorkOnTick: true,
      jobs: [
        { job: "outbox", lastStartedAt: 1765300000000, lastFinishedAt: 1765300000500, lastStatus: "ok" },
        { job: "due-work", lastStartedAt: 1765300000000, lastFinishedAt: 1765300001000, lastStatus: "ok" },
        { job: "member-events", lastStartedAt: 1765300001000, lastFinishedAt: 1765300001000, lastStatus: "ok" },
        { job: "daily-checks", lastStartedAt: 1765300001000, lastFinishedAt: 1765300002000, lastStatus: "cut_off" },
        { job: "housekeeping", lastStartedAt: null, lastFinishedAt: null, lastStatus: null },
        { job: "usage-report", lastStartedAt: 1765300002000, lastFinishedAt: 1765300002500, lastStatus: "ok" },
      ],
      dueWork: { lastLocalDate: "2026-12-10", lastFinishedAt: 1765300001000, lastStatus: "ok", lastError: null },
      dailyChecks: { lastLocalDate: "2026-12-09", lastFinishedAt: 1765200000000, lastStatus: "error", lastError: "checkpoints" },
      deliveryDigest: { lastLocalDate: "2026-12-09", lastFinishedAt: 1765200000000, lastStatus: "ok", lastError: null },
      outbox: { held: 2, queued: 1, failed: 1, sentLastDay: 14, hold: true, relay: true },
      lastCheckpoint: { localDate: "2026-12-09", ledgerSeq: 412, ledgerHeadHash: "a".repeat(64), createdAt: 1765200000000 },
      lastVerification: { kind: "daily", checkedAt: 1765200000000, ok: false, ledgerSeq: 412, failedChecks: ["checkpoints"], problems: ["The audit rows covered by the checkpoint of 2026-12-08 have changed"] },
      sealedValues: { ring: "ok", currentVersion: 2, byVersion: [{ version: 1, count: 1 }, { version: 2, count: 3 }], unreadable: 0 },
    },
    invalid: [{ response: { orgId: ORG_ID, frozen: "maintenance" } }],
  },
  setKillSwitches: {
    params: orgParams,
    body: { version: 3, incidentReadOnly: true },
    response: { ...org, version: 4, settings: { ...org.settings, incident: { readOnly: true } } },
    invalid: [{ body: { version: 3 } }, { body: { version: 3, incidentReadOnly: "yes" } }, { body: { version: 3, notificationsKillSwitch: true } }],
  },
  getApprovedStaff: {
    params: orgParams,
    response: approvedStaff,
    invalid: [{ response: { ...approvedStaff, people: [{ ...approvedStaff.people[0], check: "maybe" }] } }],
  },
  saveApprovedStaff: {
    params: orgParams,
    body: { version: 2, entries: [{ email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER" }, { email: "blake@example.test", appRole: "EDITOR", orgRole: null }] },
    response: { ...approvedStaff, version: 3 },
    invalid: [
      { body: { version: 2, entries: [{ email: "avery@example.test", appRole: "OWNER", orgRole: null }] } },
      { body: { version: 2, entries: [{ email: "avery@example.test", appRole: "ADMIN", orgRole: "APPS" }] } },
      { body: { version: 2, entries: [{ email: "avery@example.test", appRole: "ADMIN", orgRole: null }, { email: "Avery@example.test", appRole: "EDITOR", orgRole: null }] } },
      { body: { entries: [] } },
    ],
  },
  processDue: {
    params: orgParams,
    response: { localDate: "2026-12-10", appliedTerminations: 0, expiredSecurities: 0, proposedExpirations: 0, remainingExpirations: 0, failures: 0 },
  },

  // Company archive ---------------------------------------------------------------------------------------------
  getArchiveStatus: {
    params: orgParams,
    response: { lease: archiveLease, lastExportAt: T, exportDue: false, arrival: null },
    invalid: [{ response: { lease: null, lastExportAt: null, exportDue: false, arrival: { importId: ARCHIVE_IMPORT_ID, status: "pending", arrivedAt: null, version: 1 } } }],
  },
  startExport: {
    params: orgParams,
    response: { leaseId: ARCHIVE_LEASE_ID, token: ARCHIVE_TOKEN, expiresAt: T + 600_000, snapshot: archiveSnapshot },
    invalid: [{ response: { leaseId: ARCHIVE_LEASE_ID, token: "short", expiresAt: T, snapshot: archiveSnapshot } }],
  },
  renewExport: {
    params: orgParams,
    body: archiveLeaseBody,
    response: { expiresAt: T + 600_000 },
    invalid: [{ body: { leaseId: ARCHIVE_LEASE_ID } }, { body: { ...archiveLeaseBody, token: "short" } }],
  },
  endExport: { params: orgParams, body: { leaseId: ARCHIVE_LEASE_ID }, invalid: [{ body: { leaseId: "lease" } }] },
  exportRows: {
    params: orgParams,
    body: { ...archiveLeaseBody, table: "stakeholders", after: [ORG_ID, STAKEHOLDER_ID] },
    response: { rows: [{ id: OTHER_STAKEHOLDER_ID, org_id: ORG_ID, display_name: "Robin Sample", version: 1, deleted_at: null }], next: null },
    invalid: [{ body: { ...archiveLeaseBody, table: "stakeholders" } }, { response: { rows: [{ id: OTHER_STAKEHOLDER_ID, flags: [1] }], next: null } }],
  },
  exportDocument: {
    params: { orgId: ORG_ID, id: DOCUMENT_ID },
    body: archiveLeaseBody,
    responseHeaders: { ...attachmentHeaders(sha(6), "application/pdf"), digest: `sha-256=${"q".repeat(43)}=` },
  },
  finishExport: {
    params: orgParams,
    body: { ...archiveLeaseBody, manifestSha256: sha(40) },
    response: { exportedAt: T },
    invalid: [{ body: { ...archiveLeaseBody, manifestSha256: "ABC" } }],
  },
  preflightArchiveImport: {
    body: { table: "stakeholders", ids: [STAKEHOLDER_ID, OTHER_STAKEHOLDER_ID] },
    response: { collisions: 0 },
    invalid: [{ body: { table: "stakeholders", ids: [] } }],
  },
  createArchiveImport: {
    body: {
      manifestSha256: sha(40),
      source: "export",
      sourceOrgId: ORG_ID,
      idMode: "keep",
      company: archiveCompany,
      expected: { tables: { stakeholders: { rows: 2, sha256: sha(41) } }, documents: [{ id: DOCUMENT_ID, sha256: sha(6), bytes: 48_213 }], ledger: { seq: 412, headHash: HEAD } },
      plan: { steps: 14, sha256: sha(42) },
    },
    response: archiveImport,
    invalid: [
      { body: { manifestSha256: sha(40), source: "copy", sourceOrgId: ORG_ID, idMode: "keep", company: archiveCompany, expected: { tables: {}, documents: [], ledger: { seq: 0, headHash: null } }, plan: { steps: 0, sha256: sha(42) } } },
      { body: { manifestSha256: sha(40), source: "export", sourceOrgId: ORG_ID, idMode: "fresh", company: archiveCompany, expected: { tables: {}, documents: [], ledger: { seq: 0, headHash: null } }, plan: { steps: 0, sha256: sha(42) } } },
    ],
  },
  getOpenArchiveImport: { response: { import: archiveImport }, invalid: [{ response: { import: { ...archiveImport, status: "paused" } } }] },
  writeArchiveStep: {
    params: { importId: ARCHIVE_IMPORT_ID },
    body: { n: 1, ops: [{ op: "insert", table: "stakeholders", row: { id: STAKEHOLDER_ID, org_id: ORG_ID, display_name: "Dana Example", version: 1 } }] },
    response: { stepsDone: 1 },
    invalid: [{ body: { n: 0, ops: [] } }, { body: { n: 1, ops: [{ op: "delete", table: "stakeholders", key: { id: STAKEHOLDER_ID } }] } }],
  },
  putArchiveDocument: {
    params: { importId: ARCHIVE_IMPORT_ID, id: DOCUMENT_ID },
    headers: { "content-type": "application/octet-stream", "x-content-sha256": sha(6) },
    response: { missingDocuments: 0 },
    invalid: [{ headers: { "content-type": "application/pdf", "x-content-sha256": sha(6) } }],
  },
  finishArchiveImport: {
    params: { importId: ARCHIVE_IMPORT_ID },
    response: { ...archiveImport, status: "arrived", stepsDone: 14, missingDocuments: [], finish: { phase: "arrive", problems: [] }, arrivedAt: T, version: 6 },
  },
  abandonArchiveImport: {
    params: { importId: ARCHIVE_IMPORT_ID },
    body: { version: 6, confirmation: "Acme Robotics" },
    response: { ...archiveImport, status: "abandoned", version: 7 },
    invalid: [{ body: { confirmation: "Acme Robotics" } }],
  },
  releaseArchiveImport: {
    params: { importId: ARCHIVE_IMPORT_ID },
    body: { version: 6, confirmation: "Acme Robotics" },
    response: { ...archiveImport, status: "released", stepsDone: 14, missingDocuments: [], arrivedAt: T, version: 7 },
    invalid: [{ body: { version: 6 } }],
  },

};

/** Ids the fixtures use that a holder-scoped answer may contain (for the allowlist walk). */
export const DANA_VISIBLE_IDS = new Set([ORG_ID, STAKEHOLDER_ID, OPTION_ID, DOCUMENT_ID, OTHER_DOCUMENT_ID]);
export { uid };

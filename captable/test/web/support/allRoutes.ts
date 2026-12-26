import { api } from "#shared";
import {
  IDS, SEED_CLASS, VALUATIONS, VESTING_TERMS, auditEvent, capTable, dashboard, document, me, org, securitiesStatus, securityList, stakeholderList,
  expiryRun, expiryRunSummary, stockClass, stockPlan, TODAY, uuid, valuation,
} from "./acme.ts";
import { apiError, mock, type MockHandler, type MockRequest } from "./mockApi.ts";
import { COMPANY_RESOURCES, NADIA, NADIA_OPTION, detailOf, howToExercise, overview } from "./portal.ts";
import { ECHO, STAKEHOLDER_DETAILS, securityHandlers } from "./securities.ts";

// Every admin read route answered from the synthetic Acme fixtures, so a test can render any page completely and then
// hold back or fail one route at a time (the page walk). Bodies are parsed with the contract by the mock.

export const REQUEST_ID = uuid(22, 2);

const exercise = (overrides: Partial<api.ExerciseRecord> = {}): api.ExerciseRecord => api.exerciseRecordSchema.parse({
  transactionId: uuid(17, 1), commandId: uuid(9, 7), exerciseDate: "2026-03-20", stakeholderId: IDS.daniel, stakeholderName: "Daniel Achterberg",
  securityId: IDS.opt1, grantDisplayId: "OPT-1", quantity: "50000", isoQuantity: "50000", nsoQuantity: "0", exercisePrice: "0.1", cost: "5000",
  paymentMethod: "CHECK", paymentReference: "1042", fmvPerShare: "0.44", taxTreatment: null, withholding: null,
  resultingShares: [{ securityId: IDS.cs7, displayId: "CS-7", portion: "ISO" }], source: { kind: "recorded", requestNumber: null }, reversed: false,
  ...overrides,
});

const request = api.exerciseRequestSchema.parse({
  id: REQUEST_ID, requestNumber: 2, securityId: IDS.opt21, stakeholderId: IDS.nadia, quantity: "19000", isoQuantity: "0", nsoQuantity: "19000",
  exercisePrice: "0.31", fmvPerShare: "0.95", valuationId: IDS.v5, estimatedWithholding: "4699.84", totalCost: "10589.84", currency: "USD", paymentMethod: "ACH",
  status: "EXERCISED", pulleyStatus: "EXERCISED", paymentDueDate: "2026-08-10", paymentReceivedOn: "2026-08-11", exerciseDate: "2026-08-12",
  completedCommandId: uuid(9, 20), decidedAt: Date.UTC(2026, 7, 3, 17), cancelledAt: null,
  documents: [{ id: uuid(10, 20), filename: "ER-2 Notice of exercise.pdf", kind: "NOTICE_OF_EXERCISE" }], importedFromPulley: true, createdAt: Date.UTC(2026, 7, 1, 17),
});

const certificates = [
  { id: uuid(13, 1), securityId: IDS.cs1, certificateNumber: "CS-1", status: "ISSUED", issuedDate: "2021-02-15", cancelledDate: null, cancelReason: null, documentId: IDS.doc2, signatories: [], legends: [], renderingNote: null, importedFromPulley: true, generated: false },
];

const valuationDetail = api.valuationDetailSchema.parse({
  ...valuation({ prices: [{ stockClassId: IDS.seed, pricePerShare: "1.6" }, { stockClassId: IDS.common, pricePerShare: "0.95" }] }),
  documents: [{ id: IDS.doc1, filename: "Nov 2025 Valuation.pdf", kind: "VALUATION_REPORT" }],
  grants: [{ securityId: IDS.opt49, displayId: "OPT-49", stakeholderId: IDS.daniel, grantDate: "2026-09-04", exercisePrice: "0.95" }],
});

// One draft held by a check and one issued paper form, under a disclosure (the Tax forms page).
const taxForms = api.taxFormsResponseSchema.parse({
  taxYear: 2026, deadlines: { copyB: "2027-02-01", copyAElectronic: "2027-03-31" }, mark: null, unprepared: 1,
  forms: [
    { status: "draft", stakeholderId: IDS.nadia, stakeholderName: "Nadia Pereira-Stone", accountNumber: "3921-2026-0001", tinLast4: null, checks: ["MISSING_TIN"], delivery: null, issuedAt: null, copyBDocumentId: null, version: 1 },
    { status: "issued", stakeholderId: IDS.daniel, stakeholderName: "Daniel Achterberg", accountNumber: "3921-2026-0002", tinLast4: "6701", checks: [], delivery: "paper", issuedAt: Date.UTC(2026, 9, 3, 17), copyBDocumentId: uuid(10, 40), version: 2 },
  ].map((form, index) => ({
    id: uuid(40, index + 1), taxYear: 2026, exerciseTransactionId: uuid(17, index + 1), correctsId: null, zeroed: false,
    boxes: { grantDate: "2023-04-14", exerciseDate: "2026-03-20", exercisePrice: "0.1", fmv: "0.95", shares: "50000", box6: null },
    recipientAddress: { line1: "1 Example Way", city: "Oakland", region: "CA", postalCode: "94607", country: "US" },
    notifiedAt: null, mailedAt: null, filing: "not_filed", needsCorrection: null, ...form,
  })),
  uploads: [], corrections: [],
  settings: { box6: null, disclosure: { text: "Form 3921 by e-mail, or on paper if you ask.", version: "2026-1", sha256: "ab".repeat(32) }, version: 1 },
  consents: 1,
});

const stakeholderDetail = (id: string) => STAKEHOLDER_DETAILS[id] ?? apiError(404, "not_found", "Not found");

export function allRoutes(): MockHandler[] {
  return [
    mock(api.routes.getMe, me("owner")),
    // Non-default decimals, so a figure formatted before the org's settings arrive would differ from the complete page.
    mock(api.routes.getOrg, org({}, { display: { shareDecimals: 0, priceDecimals: 4 } })),
    mock(api.routes.getDashboard, dashboard()),
    mock(api.routes.listValuations, { items: VALUATIONS }),
    mock(api.routes.getValuation, valuationDetail),
    mock(api.routes.listStockClasses, { ...ECHO, items: [stockClass(), SEED_CLASS] }),
    mock(api.routes.listStockPlans, { ...ECHO, items: [stockPlan()] }),
    mock(api.routes.getCapTable, (req: MockRequest) => capTable((req.query.get("tab") ?? "ownership") as Parameters<typeof capTable>[0], { asOf: req.query.get("asOf") ?? TODAY })),
    mock(api.routes.listSecurities, securityList()),
    mock(api.routes.listStakeholders, stakeholderList()),
    mock(api.routes.getStakeholder, (req: MockRequest) => stakeholderDetail(req.params.id!)),
    mock(api.routes.getStakeholderHoldings, (req: MockRequest) => ({ ...ECHO, items: securityList().items.filter((item) => item.stakeholderId === req.params.id) })),
    mock(api.routes.listVestingTerms, { items: VESTING_TERMS }),
    mock(api.routes.previewVesting, { events: [{ date: "2027-10-21", quantity: "2500", cumulative: "2500", state: "ACTIVE", kind: "CLIFF", source: "computed" }], total: "10000" }),
    mock(api.routes.getTerminationPreview, (req: MockRequest) => ({
      securityId: req.params.id!, terminationDate: "2026-12-04", terminationType: "voluntary", vestingStopDate: "2026-12-04",
      vested: "50625", unvested: "89375", exercisable: "50625", repurchaseable: "0", contractualDeadline: "2027-03-04", isoDeadline: "2027-03-04",
    })),
    mock(api.routes.listDocuments, { items: [document({ id: uuid(10, 4), filename: "Board consent.pdf", kind: "BOARD_CONSENT" })], nextCursor: null }),
    mock(api.routes.getDocument, api.documentDetailSchema.parse({ ...document({ id: uuid(10, 4), filename: "Board consent.pdf", kind: "BOARD_CONSENT" }), versions: [{ id: uuid(10, 4), versionLabel: null, createdAt: Date.UTC(2026, 9, 1), supersedesDocumentId: null }] })),
    mock(api.routes.listCollections, { items: [] }),
    mock(api.routes.listOrgAudit, { items: [auditEvent(1), auditEvent(2)], nextCursor: null }),
    mock(api.routes.getSecuritiesStatus, securitiesStatus()),
    mock(api.routes.listExercises, { items: [exercise(), exercise({ transactionId: uuid(17, 2), exerciseDate: "2025-08-20", paymentMethod: "WIRE" })] }),
    mock(api.routes.listExerciseRequests, { items: [request] }),
    mock(api.routes.getExerciseRequest, request),
    mock(api.routes.listCertificates, { items: certificates }),
    mock(api.routes.listLegends, { items: [{ id: uuid(18, 1), kind: "LEGEND", name: "L1 · Securities Act legend", text: "THE SHARES HAVE NOT BEEN REGISTERED.", archivedAt: null, version: 1 }] }),
    mock(api.routes.listCertificateTerms, { items: [{ id: uuid(18, 9), kind: "CERTIFICATE_TERMS", name: "Common stock certificate", text: "This certifies that {{holder_name}} owns {{quantity}} shares of {{share_class}}.", archivedAt: null, version: 1 }] }),
    mock(api.routes.getPaymentInstructions, {
      active: {
        id: "00000000-0000-4000-8000-0000000000f1", status: "ACTIVE",
        details: { bankName: "First Example Bank", beneficiaryName: "Acme Robotics, Inc.", beneficiaryAddress: "400 Harbor Way, Suite 12, Oakland, CA", accountNumber: "••••4321", routingNumber: "000000000", swift: "EXMPUS00", referenceFormat: "EX-<grant>-<initials>" },
        proposedById: "admin-user", proposedBy: "Rachel Ostrowski", proposedAt: Date.UTC(2026, 9, 2, 17), decidedBy: "Rachel Ostrowski", decidedAt: Date.UTC(2026, 9, 2, 17), decisionNote: null, version: 2,
      },
      proposed: null,
      history: [],
    }),
    // Today's report-only expiry run (the expiry runs page).
    mock(api.routes.listExpiryRuns, { items: [expiryRunSummary(expiryRun())] }),
    mock(api.routes.getExpiryRun, expiryRun()),
    mock(api.routes.previewAsStakeholder, overview([NADIA])),
    mock(api.routes.previewPortalSecurity, (request: MockRequest) => (request.params.securityId === NADIA_OPTION.id ? detailOf(NADIA_OPTION) : apiError(404, "not_found", "Not found"))),
    mock(api.routes.previewPortalDocuments, [...NADIA_OPTION.documents, ...COMPANY_RESOURCES]),
    mock(api.routes.previewHowToExercise, howToExercise()),
    mock(api.routes.getEsignConnection, {
      status: "connected", origin: "http://localhost:3001", clientId: "sa_example", secret: { setAt: Date.UTC(2026, 9, 2, 17), setBy: "Rachel Ostrowski" }, enabled: true, stopped: null,
      lastTest: { ok: true, testedAt: Date.UTC(2026, 9, 2, 17), testedBy: "Rachel Ostrowski", current: true, error: null, role: "EDITOR", permissions: ["esign.view", "esign.manage"], signingEnabled: true },
      updatedAt: Date.UTC(2026, 9, 2, 17), updatedBy: "Rachel Ostrowski", version: 1,
    }),
    mock(api.routes.listEsignTemplates, {
      esignReady: true,
      items: [{
        id: uuid(25, 1), name: "Notice of grant", pageCount: 2, editable: true, archivedAt: null, version: 1,
        boxes: [
          { id: "holder-signature-1", type: "Signature", party: "holder", page: 2, required: true, rect: { x: 0.1, y: 0.7, width: 0.3, height: 0.05 } },
          { id: "holder-date-1", type: "Date signed", party: "holder", page: 2, required: true, rect: { x: 0.5, y: 0.7, width: 0.2, height: 0.04 } },
        ],
        summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 0, dates: 0, titles: 0, texts: 0 }, prefill: [] },
        createdAt: Date.UTC(2026, 9, 2, 17), createdBy: "Rachel Ostrowski", updatedAt: Date.UTC(2026, 9, 2, 17), updatedBy: "Rachel Ostrowski",
      }],
    }),
    mock(api.routes.listSignatories, { items: [{ id: uuid(24, 1), name: "Freya Lindqvist", title: "Chief Executive Officer", email: "freya.lindqvist@example.test", capabilities: ["options_signatory"], active: true, importedFromPulley: true, version: 1 }] }),
    // The security pages' routes (getSecurity, vesting, timeline, vesting terms, plan, class, FMV, ISO split, 83(b),
    // documents), minus the routes already answered above.
    ...securityHandlers.filter((handler) => ![api.routes.getStakeholder, api.routes.listDocuments, api.routes.getStockPlan, api.routes.getStockClass].includes(handler.route as never)),
    mock(api.routes.getStockPlan, stockPlan()),
    mock(api.routes.getStockClass, (req: MockRequest) => (req.params.id === IDS.seed ? SEED_CLASS : stockClass())),
    mock(api.routes.getStakeholderTaxId, { taxId: { kind: "SSN", last4: "6701", source: "admin", setAt: Date.UTC(2026, 9, 2, 17) } }),
    mock(api.routes.getTaxForms, taxForms),
  ];
}

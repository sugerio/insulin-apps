import "./setup.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { api } from "#shared";
import { AuthProvider } from "../../src/app/auth/AuthProvider.tsx";
import { taxIdRows } from "../../src/app/components/flows/TaxDialogs.tsx";
import { routes } from "../../src/app/router.tsx";
import { IDS, ORG_ID, uuid } from "./support/acme.ts";
import { allRoutes } from "./support/allRoutes.ts";
import { errorOf, type, unavailable } from "./support/flows.ts";
import { apiError, mock, mockApi, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { NADIA, holderMe, howToExercise, overview } from "./support/portal.ts";
import { renderPage } from "./support/render.tsx";

// Form 3921's pages: Compliance & Tax › Tax forms for app admins, a stakeholder's tax id, and the holder's own
// My portfolio › Tax forms. A tax id is typed, checked in the browser, sent once and never shown again past its last
// four digits; the year's big steps take the tax year typed.

const AT = Date.UTC(2026, 9, 1, 17);
const SHA = "ab".repeat(32);
const DISCLOSURE = { text: "Form 3921 by e-mail, or on paper if you ask.", version: "2026-1", sha256: SHA };

function taxForm(n: number, overrides: Partial<api.TaxForm> = {}): api.TaxForm {
  return api.taxFormSchema.parse({
    id: uuid(40, n), taxYear: 2026, status: "draft", stakeholderId: IDS.daniel, stakeholderName: "Daniel Achterberg", exerciseTransactionId: uuid(17, n),
    accountNumber: `3921-2026-${String(n).padStart(4, "0")}`, correctsId: null, zeroed: false,
    boxes: { grantDate: "2023-04-14", exerciseDate: "2026-03-20", exercisePrice: "0.1", fmv: "0.95", shares: "50000", box6: null },
    recipientAddress: { line1: "1 Example Way", city: "Oakland", region: "CA", postalCode: "94607", country: "US" }, tinLast4: "6701", checks: [],
    copyBDocumentId: null, delivery: null, notifiedAt: null, mailedAt: null, issuedAt: null, filing: "not_filed", needsCorrection: null, version: 1,
    ...overrides,
  });
}

const DRAFT = taxForm(1);
const HELD = taxForm(2, { stakeholderId: IDS.nadia, stakeholderName: "Nadia Pereira-Stone", tinLast4: null, checks: ["MISSING_TIN"] });
const PAPER = taxForm(3, {
  stakeholderId: IDS.marcus, stakeholderName: "Marcus Oyelaran", status: "issued", copyBDocumentId: uuid(10, 40), delivery: "paper", issuedAt: AT, version: 2,
});

function upload(overrides: Partial<api.TaxFormUpload> = {}): api.TaxFormUpload {
  return api.taxFormUploadSchema.parse({
    id: uuid(41, 1), taxYear: 2026, kind: "export", count: 2, state: "submitted", receiptId: "1234567890", note: "Uploaded", createdBy: "Rachel Ostrowski",
    createdAt: AT, updatedBy: "Rachel Ostrowski", updatedAt: AT, version: 2,
    records: [
      { recordId: PAPER.id, accountNumber: PAPER.accountNumber, stakeholderName: PAPER.stakeholderName, result: "pending", settledNote: null },
      { recordId: uuid(40, 9), accountNumber: "3921-2026-0009", stakeholderName: "Mateo Ruiz", result: "pending", settledNote: null },
    ],
    ...overrides,
  });
}

function year(overrides: Partial<api.TaxFormsResponse> = {}): api.TaxFormsResponse {
  return api.taxFormsResponseSchema.parse({
    taxYear: 2026, deadlines: { copyB: "2027-02-01", copyAElectronic: "2027-03-31" }, mark: null, unprepared: 0,
    forms: [DRAFT, HELD, PAPER], uploads: [], corrections: [], settings: { box6: null, disclosure: DISCLOSURE, version: 1 }, consents: 1,
    ...overrides,
  });
}

function taxPage(handlers: MockHandler[] = [], options: Parameters<typeof renderPage>[2] & { path?: string; forms?: (request: MockRequest) => unknown } = {}) {
  return renderPage(options.path ?? "compliance/tax-forms", [mock(api.routes.getTaxForms, options.forms ?? ((request: MockRequest) => year({ taxYear: Number(request.query.get("taxYear")) }))), ...handlers], options);
}

const table = () => screen.findByRole("table", { name: /Forms 3921 for/ });
const dialog = (name: string | RegExp) => screen.findByRole("dialog", { name });

describe("Tax forms: the year", () => {
  it("shows the year's deadlines, forms and checks, with the steps that can run", async () => {
    const { callsTo } = taxPage();
    const forms = await table();
    expect(callsTo(api.routes.getTaxForms).map((call) => call.query.get("taxYear"))).toEqual(["2026"]);
    expect(within(screen.getByRole("tablist")).getByRole("tab", { name: "Tax forms", selected: true })).toBeTruthy();
    expect(screen.getByText("Feb 1, 2027")).toBeTruthy();
    expect(screen.getByText(/Offered under disclosure 2026-1; 1 holder has consented/)).toBeTruthy();
    const held = within(forms).getByText("Nadia Pereira-Stone").closest("tr")!;
    expect(within(held).getByText("No tax id")).toBeTruthy();
    expect(within(held).getByText("Missing")).toBeTruthy();
    const paper = within(forms).getByText("Marcus Oyelaran").closest("tr")!;
    expect(within(paper).getByText("To mail")).toBeTruthy();
    expect(within(paper).getByRole("button", { name: `Record ${PAPER.accountNumber} mailed` })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Issue" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Print pack (1)" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Export for IRIS" }) as HTMLButtonElement).disabled).toBe(false);
    // A year with issued forms can't be marked as handled outside.
    expect(screen.queryByRole("button", { name: "Mark as handled outside" })).toBeNull();
  });

  it("reads the year asked for, and offers marking a year with nothing issued", async () => {
    const { callsTo } = taxPage([], { path: "compliance/tax-forms?year=2025", forms: () => year({ taxYear: 2025, forms: [], consents: 0, settings: { box6: null, disclosure: null, version: 0 } }) });
    await screen.findByText("No forms for 2025 yet: Prepare writes them from the ledger.");
    expect(callsTo(api.routes.getTaxForms).map((call) => call.query.get("taxYear"))).toEqual(["2025"]);
    expect(screen.getByText("Not offered: every Copy B goes on paper")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark as handled outside" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Print pack (0)" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("issues once the tax year is typed, with an idempotency key, then reads the year again", async () => {
    const { callsTo } = taxPage([mock(api.routes.issueTaxForms, { taxYear: 2026, changed: 1, remaining: 0 })]);
    await table();
    fireEvent.click(screen.getByRole("button", { name: "Issue" }));
    const issue = await dialog("Issue 2026");
    expect(within(issue).getByText(/1 draft passes its checks and is issued/)).toBeTruthy();
    expect(within(issue).getByText(/1 with checks stay drafts/)).toBeTruthy();
    fireEvent.click(within(issue).getByRole("button", { name: "Review" }));
    const confirm = await within(issue).findByRole("button", { name: "Issue forms" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(issue).getByLabelText(/to confirm/), { target: { value: "2026" } });
    fireEvent.click(confirm);
    await screen.findByText("1 form issued");
    const [sent] = callsTo(api.routes.issueTaxForms);
    expect(sent!.body).toEqual({ taxYear: 2026, confirmation: "2026" });
    expect(sent!.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(callsTo(api.routes.getTaxForms)).toHaveLength(2));
  });

  it("records IRIS's accepted-with-errors only with the forms in error marked", async () => {
    const { callsTo } = taxPage([mock(api.routes.recordTaxFormUpload, { taxYear: 2026, changed: 2 })], { forms: () => year({ uploads: [upload()] }) });
    await table();
    fireEvent.click(screen.getByRole("button", { name: "Record status" }));
    const record = await dialog("Record the export's IRIS status");
    fireEvent.change(within(record).getByLabelText(/IRIS status/), { target: { value: "accepted_with_errors" } });
    fireEvent.change(within(record).getByLabelText(/^Note/), { target: { value: "IRIS listed one form with an error." } });
    fireEvent.click(within(record).getByRole("button", { name: "Review" }));
    expect(await within(record).findByText("Mark the forms IRIS found errors in.")).toBeTruthy();
    expect(callsTo(api.routes.recordTaxFormUpload)).toHaveLength(0);
    fireEvent.click(within(within(record).getByRole("group", { name: "Forms with errors" })).getByLabelText(/Marcus Oyelaran/));
    fireEvent.click(within(record).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(record).findByRole("button", { name: "Record status" }));
    await screen.findByText("Recorded as accepted with errors");
    expect(callsTo(api.routes.recordTaxFormUpload)[0]!.body).toEqual({
      version: 2, state: "accepted_with_errors", note: "IRIS listed one form with an error.", records: [{ recordId: PAPER.id, result: "error" }],
    });
  });

  it("shows a marked year's banner, and no Prepare, Issue or Export", async () => {
    taxPage([], {
      forms: () => year({
        taxYear: 2026, forms: [], mark: { taxYear: 2026, note: "Filed by hand.", markedBy: "Rachel Ostrowski", markedAt: AT, acceptedAt: null, acceptedNote: null, kept: 3, changed: true },
      }),
    });
    expect(await screen.findByText("2026 is handled outside Cap Table")).toBeTruthy();
    expect(screen.getByText(/The ledger's list changed since it was kept/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept the current list" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Issue" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Export for IRIS" })).toBeNull();
  });

  it("isn't offered to an editor, who reads no tax forms", async () => {
    const { callsTo } = taxPage([], { role: "editor" });
    expect(await screen.findByText("Only an app admin sees tax forms.")).toBeTruthy();
    expect(within(screen.getByRole("tablist")).queryByRole("tab", { name: "Tax forms" })).toBeNull();
    expect(callsTo(api.routes.getTaxForms)).toHaveLength(0);
  });
});

describe("Tax forms: importing tax ids", () => {
  it("reads the CSV by its header, with an optional address, and says which lines are wrong", () => {
    expect(taxIdRows("Stakeholder,Kind,TIN,Address Line1,City,Country\nnadia@example.test,SSN,123-45-6701,1 Example Way,Oakland,us\n,,,,,\nS2,ITIN,912-70-1234,,,\nS3,SSN,123456702,2 Example Way,,US\n")).toEqual({
      rows: [
        { line: 2, stakeholder: "nadia@example.test", kind: "SSN", tin: "123-45-6701", address: { line1: "1 Example Way", city: "Oakland", country: "US" } },
        { line: 4, stakeholder: "S2", kind: "ITIN", tin: "912-70-1234" },
      ],
      problems: ["Line 5: an address needs address_line1, city and a two-letter country."],
    });
    expect(taxIdRows("email,tin\nx,1\n").problems).toEqual(["The header row needs the columns stakeholder, kind."]);
    expect(taxIdRows("").problems).toEqual(["The file is empty."]);
  });

  it("sends the rows in batches of 200, each under its own key, and Continue resends a failed batch under its key", async () => {
    let failed = false;
    const { callsTo } = taxPage([mock(api.routes.importTaxIds, (request: MockRequest) => {
      const rows = (request.body as api.ImportTaxIdsRequest).rows;
      if (rows.length === 1 && !failed) {
        failed = true;
        return unavailable();
      }
      return { saved: rows.length, addressesSaved: 0, refused: rows[0]!.line === 2 ? [{ line: 2, message: "No stakeholder matches s0@example.test" }] : [] };
    })]);
    await table();
    fireEvent.click(screen.getByRole("button", { name: "Import tax ids" }));
    const importing = await dialog("Import tax ids");
    const lines = Array.from({ length: 201 }, (_, index) => `s${index}@example.test,SSN,123-45-${String(6000 + index)}`);
    const file = new File([["stakeholder,kind,tin", ...lines].join("\n")], "ids.csv", { type: "text/csv" });
    fireEvent.change(within(importing).getByLabelText("File"), { target: { files: [file] } });
    await within(importing).findByText("201 rows in ids.csv.");
    fireEvent.click(within(importing).getByRole("button", { name: "Import 201 rows" }));
    expect(await within(importing).findByText("The import stopped")).toBeTruthy();
    expect(within(importing).getByText("200 tax ids saved")).toBeTruthy();
    fireEvent.click(within(importing).getByRole("button", { name: "Continue" }));
    expect(await within(importing).findByText("201 tax ids saved")).toBeTruthy();
    expect(within(importing).getByText("Line 2: No stakeholder matches s0@example.test")).toBeTruthy();
    const calls = callsTo(api.routes.importTaxIds);
    expect(calls.map((call) => (call.body as api.ImportTaxIdsRequest).rows.length)).toEqual([200, 1, 1]);
    const keys = calls.map((call) => call.headers.get("Idempotency-Key"));
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[2]).toBe(keys[1]);
  });
});

describe("Tax forms: a stakeholder's tax id", () => {
  /** Daniel's page, every route answered as the page walk does, except those `handlers` answer. */
  const stakeholderPage = (handlers: MockHandler[], options: Parameters<typeof renderPage>[2] = {}) => {
    const own = new Set<api.AnyRoute>([api.routes.getMe, api.routes.getOrg, ...handlers.map((handler) => handler.route)]);
    return renderPage(`stakeholders/${IDS.daniel}`, [...allRoutes().filter((handler) => !own.has(handler.route)), ...handlers], options);
  };

  it("shows only the last four digits, checks a new one in the browser and sends it once", async () => {
    let saved: api.TaxId | null = { kind: "SSN", last4: "6701", source: "csv", setAt: AT };
    const { callsTo } = stakeholderPage([
      mock(api.routes.getStakeholderTaxId, () => ({ taxId: saved })),
      mock(api.routes.setStakeholderTaxId, (request: MockRequest) => {
        saved = { kind: "ITIN", last4: (request.body as api.SetTaxIdRequest).tin.slice(5), source: "admin", setAt: AT };
        return { taxId: saved };
      }),
    ]);
    // The stakeholder's page is a large one: under a full run it can take a few seconds.
    expect(await screen.findByText(/SSN ending in 6701 · entered by import on/, {}, { timeout: 5_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Replace tax id" }));
    const editing = await dialog("Tax id of Daniel Achterberg");
    fireEvent.click(within(editing).getByRole("radio", { name: /ITIN/ }));
    type(/^Number/, "123-45-6789");
    fireEvent.click(within(editing).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Number/)).toMatch(/This isn't an ITIN/);
    expect(callsTo(api.routes.setStakeholderTaxId)).toHaveLength(0);
    type(/^Number/, "912 70 1234");
    fireEvent.click(within(editing).getByRole("button", { name: "Review" }));
    expect(await within(editing).findByText(/Daniel Achterberg's ITIN ending in/)).toBeTruthy();
    fireEvent.click(within(editing).getByRole("button", { name: "Save tax id" }));
    expect(await screen.findByText(/ITIN ending in 1234 · entered by an app admin on/)).toBeTruthy();
    expect(callsTo(api.routes.setStakeholderTaxId)[0]!.body).toEqual({ kind: "ITIN", tin: "912701234" });
    // The number is never put back on the page.
    expect(document.body.textContent).not.toContain("912701234");
  }, 30_000);

  it("isn't shown to an editor", async () => {
    const { callsTo } = stakeholderPage([], { role: "editor" });
    await screen.findByText("Preview as stakeholder", {}, { timeout: 5_000 });
    await waitFor(() => expect(screen.queryByText("Tax id (Form 3921)")).toBeNull());
    expect(callsTo(api.routes.getStakeholderTaxId)).toHaveLength(0);
  }, 30_000);
});

describe("My portfolio › Tax forms", () => {
  const PATH = `/portfolio/${ORG_ID}/tax`;

  function portalTax(tax: () => api.PortalTax, handlers: MockHandler[] = []) {
    const mocks = mockApi([
      mock(api.routes.getMe, holderMe([NADIA])),
      mock(api.routes.getPortalOverview, overview([NADIA])),
      mock(api.routes.getHowToExercise, howToExercise()),
      mock(api.routes.getPortalTax, () => tax()),
      ...handlers,
    ]);
    render(<AuthProvider><RouterProvider router={createMemoryRouter(routes, { initialEntries: [PATH] })} /></AuthProvider>);
    return mocks;
  }

  it("lists the holder's forms and downloads one through the portal", async () => {
    const headers = {
      "Content-Type": "application/pdf", "Content-Disposition": "attachment; filename*=UTF-8''Form%203921.pdf", "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store", "Content-Security-Policy": "sandbox; default-src 'none'", Digest: `sha-256=${"A".repeat(43)}=`,
    };
    const { callsTo } = portalTax(() => ({
      taxId: { kind: "SSN", last4: "6701" }, disclosure: null, consent: null,
      forms: [{ id: uuid(40, 1), taxYear: 2026, corrected: true, documentId: uuid(10, 41), issuedAt: AT }],
    }), [mock(api.routes.downloadPortalDocument, () => new Response("%PDF", { status: 200, headers }))]);
    expect(await screen.findByText("Form 3921 for 2026 (CORRECTED)")).toBeTruthy();
    expect(screen.getByText("SSN ending in 6701")).toBeTruthy();
    expect(screen.getByText("The company sends tax forms on paper, to the address on your record.")).toBeTruthy();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:form"), revokeObjectURL: vi.fn() }));
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(anchor).toHaveBeenCalledOnce());
    expect(callsTo(api.routes.downloadPortalDocument).map((call) => call.url.pathname)).toEqual([`/api/portal/documents/${uuid(10, 41)}/download`]);
  });

  it("asks for consent again after the disclosure changed, and sends the disclosure's hash once read", async () => {
    let consent: api.PortalTax["consent"] = { given: true, at: AT, disclosureVersion: "2025-1", current: false };
    const { callsTo } = portalTax(() => ({ taxId: null, disclosure: DISCLOSURE, consent, forms: [] }), [
      mock(api.routes.saveTaxConsent, () => {
        consent = { given: true, at: AT, disclosureVersion: "2026-1", current: true };
        return { given: true, at: AT, disclosureVersion: "2026-1" };
      }),
    ]);
    expect(await screen.findByText("The disclosure changed since you consented: you get paper until you consent again.")).toBeTruthy();
    expect(screen.getByText("None on record. The company needs it for your Form 3921.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Get them electronically" }));
    const consenting = await dialog("Get tax forms electronically");
    expect(within(consenting).getByRole("region", { name: "Disclosure" }).textContent).toBe(DISCLOSURE.text);
    fireEvent.click(within(consenting).getByRole("button", { name: "Review" }));
    expect(await within(consenting).findByText("Confirm you read the disclosure.")).toBeTruthy();
    fireEvent.click(within(consenting).getByRole("checkbox", { name: "I have read this disclosure" }));
    fireEvent.click(within(consenting).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(consenting).findByRole("button", { name: "I consent" }));
    expect(await screen.findByText(/You get your tax forms electronically \(consented/)).toBeTruthy();
    expect(callsTo(api.routes.saveTaxConsent)[0]!.body).toEqual({ action: "consent", disclosureSha256: SHA });
  });

  it("shows the admin's preview no tax details", async () => {
    const { callsTo } = renderPage(`stakeholders/${IDS.nadia}/preview/tax`, allRoutes().filter((handler) => handler.route !== api.routes.getMe && handler.route !== api.routes.getOrg));
    expect(await screen.findByText("A holder's tax id, consent and tax forms aren't part of the preview.")).toBeTruthy();
    expect(callsTo(api.routes.getPortalTax)).toHaveLength(0);
  });

  it("says so when the tax details can't be read", async () => {
    portalTax(() => apiError(503, "unavailable", "D1 is unavailable") as never);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

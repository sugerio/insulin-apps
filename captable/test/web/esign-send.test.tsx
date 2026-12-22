import "./setup.ts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { api } from "#shared";
import { IDS, SECURITIES, dashboard, securitiesStatus, securityList, stakeholderList, uuid } from "./support/acme.ts";
import { refused, unavailable } from "./support/flows.ts";
import { mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { detailOf, securityHandlers } from "./support/securities.ts";
import { base, renderPage } from "./support/render.tsx";

// Send for signature and the E-signature panel on a security's page: the grant's documents in order with each one's
// boxes, the packet, then who signs and by when, holder first; the envelopes followed, checked now and voided.

const NOTICE = uuid(71, 1);
const EXHIBIT = uuid(71, 2);
const TEMPLATE = uuid(71, 3);
const PACKET = uuid(71, 4);
const ENVELOPE = uuid(71, 5);
const SIGNATORY = uuid(71, 6);
const HOLDER_WORK = "daniel@acmerobotics.example";
const HOLDER_HOME = "daniel.achterberg@mailbox.example";
const SENT_AT = Date.UTC(2026, 9, 21, 18);

const OPT49 = detailOf(SECURITIES.opt49, {
  documents: [
    { id: NOTICE, filename: "OPT-49 Notice of grant.pdf", kind: "GRANT_AGREEMENT" },
    { id: EXHIBIT, filename: "OPT-49 Exhibit A.pdf", kind: "OTHER" },
  ],
});

const summary = { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: [] };

const TEMPLATES: api.EsignTemplateList = {
  esignReady: true,
  items: [{
    id: TEMPLATE, name: "Notice of grant", pageCount: 2, editable: true, archivedAt: null, version: 1, boxes: [], summary,
    createdAt: SENT_AT, createdBy: "Morgan Ellis", updatedAt: SENT_AT, updatedBy: "Morgan Ellis",
  }],
};

const SIGNERS: api.EsignSigners = {
  holder: { name: "Daniel Achterberg", emails: [{ email: HOLDER_HOME, member: true }, { email: HOLDER_WORK, member: false }] },
  signatories: [{ id: SIGNATORY, name: "Freya Lindqvist", title: "Chief Executive Officer", email: "freya@acmerobotics.example", member: true }],
  defaultExpiresOn: "2026-11-20",
  latestExpiresOn: "2027-11-25",
};

function packet(): api.EsignPacket {
  return {
    id: PACKET, securityId: IDS.opt49, parties: ["holder", "company"],
    documents: [
      { documentId: EXHIBIT, filename: "OPT-49 Exhibit A.pdf", templateId: null, templateName: null, firstPage: 1, pageCount: 1 },
      { documentId: NOTICE, filename: "OPT-49 Notice of grant.pdf", templateId: TEMPLATE, templateName: "Notice of grant", firstPage: 2, pageCount: 2 },
    ],
    pageCount: 3, byteSize: 12_000, summary, reviewed: false, expiresAt: SENT_AT + 7 * 86_400_000, version: 1,
  };
}

function envelope(overrides: Partial<api.EsignEnvelope> = {}): api.EsignEnvelope {
  return {
    id: ENVELOPE, securityId: IDS.opt49, envelopeId: "env_synthetic_1", documentId: NOTICE, signing: "boxes",
    documents: [
      { documentId: EXHIBIT, filename: "OPT-49 Exhibit A.pdf", firstPage: 1, pageCount: 1, boxed: false, signedDocumentId: null },
      { documentId: NOTICE, filename: "OPT-49 Notice of grant.pdf", firstPage: 2, pageCount: 2, boxed: true, signedDocumentId: null },
    ],
    status: "IN_PROGRESS",
    signers: [
      { party: "holder", name: "Daniel Achterberg", email: HOLDER_WORK, status: "ACTIVE", openedAt: null, signedAt: null, linkStatus: "held", linkSentAt: null, member: false, signatureRequestId: uuid(71, 7) },
      { party: "company", name: "Freya Lindqvist", email: "freya@acmerobotics.example", status: "PENDING", openedAt: null, signedAt: null, linkStatus: null, linkSentAt: null, member: true, signatureRequestId: uuid(71, 8) },
    ],
    expiresOn: "2026-11-20", sentAt: SENT_AT, sentBy: "Morgan Ellis", sentVia: "browser", checkedAt: null, checkError: null, finishedAt: null,
    signedDocumentId: null, signed: null, execution: null, resolutionNote: null, version: 1,
    ...overrides,
  };
}

interface Options { ready?: boolean; envelopes?: () => api.EsignEnvelope[]; send?: unknown; prepare?: unknown }

function handlers(options: Options = {}): MockHandler[] {
  const extra = [
    mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.opt49 ? OPT49 : detailOf(SECURITIES.opt1))),
    mock(api.routes.listEsignEnvelopes, () => ({ esignReady: options.ready ?? true, items: options.envelopes?.() ?? [] })),
    mock(api.routes.listEsignSigners, SIGNERS),
    mock(api.routes.listEsignTemplates, TEMPLATES),
    mock(api.routes.listDocuments, { items: [], nextCursor: null }),
    mock(api.routes.prepareEsignPacket, options.prepare ?? packet()),
    mock(api.routes.sendForSignature, options.send ?? envelope()),
    mock(api.routes.refreshEsignEnvelope, () => envelope({ checkedAt: SENT_AT + 60_000, version: 2 })),
    mock(api.routes.voidEsignEnvelope, () => envelope({ status: "VOIDED", resolutionNote: "Voided in Cap Table: wrong document", version: 2 })),
  ];
  const routes = new Set(extra.map((handler) => handler.route));
  return [...securityHandlers.filter((handler) => !routes.has(handler.route)), ...extra];
}

async function openSend() {
  await screen.findByRole("heading", { name: "OPT-49 Options", level: 1 });
  fireEvent.click(await screen.findByRole("button", { name: "Actions" }));
  fireEvent.click(await within(screen.getByRole("menu")).findByRole("menuitem", { name: /Send for signature/ }));
  // The documents step, once the signers, templates and documents are in (a loading dialog comes first).
  await screen.findByRole("table", { name: "Documents" });
  return screen.getByRole("dialog", { name: "Send OPT-49 for signature" });
}

function rowOf(dialog: HTMLElement, filename: string): HTMLElement {
  return within(within(dialog).getByRole("table", { name: "Documents" })).getByText(filename).closest("tr") as HTMLElement;
}

describe("Send for signature", () => {
  it("prepares the documents in order, then sends to the holder first, with the default sign-by date", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers(), { role: "admin_rw" });
    const dialog = await openSend();
    // The grant's agreement goes with the only template; the rest are offered, unchosen.
    const notice = rowOf(dialog, "OPT-49 Notice of grant.pdf");
    expect((within(notice).getByRole("checkbox") as HTMLElement).getAttribute("data-state")).toBe("checked");
    expect((within(notice).getByLabelText("Boxes on OPT-49 Notice of grant.pdf") as HTMLSelectElement).value).toBe(TEMPLATE);
    const exhibit = rowOf(dialog, "OPT-49 Exhibit A.pdf");
    fireEvent.click(within(exhibit).getByRole("checkbox", { name: "Send OPT-49 Exhibit A.pdf" }));
    // Moved up: it says where the document went, once, and the arrow keeps the focus (the other one at the top).
    fireEvent.click(within(exhibit).getByRole("button", { name: "Move OPT-49 Exhibit A.pdf up" }));
    expect(within(dialog).getByRole("status").textContent).toBe("OPT-49 Exhibit A.pdf moved to position 1 of 2.");
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Move OPT-49 Exhibit A.pdf down"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    await screen.findByRole("region", { name: "Packet" });
    const [prepared] = mocks.callsTo(api.routes.prepareEsignPacket);
    expect(prepared!.body).toEqual({ securityId: IDS.opt49, documents: [{ documentId: EXHIBIT, templateId: null }, { documentId: NOTICE, templateId: TEMPLATE }] });
    expect(prepared!.headers.get("idempotency-key")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Packet" }).textContent).toContain("OPT-49 Notice of grant.pdf · pages 2–3 · Notice of grant");

    // The holder has two addresses: one is chosen. The one never seen signed in is named, with Invite to Cap Table.
    const holder = screen.getByLabelText(/Holder's e-mail/) as HTMLSelectElement;
    expect(holder.value).toBe("");
    fireEvent.change(holder, { target: { value: HOLDER_WORK } });
    expect(screen.getByText("Daniel Achterberg has never signed in to Cap Table")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite to Cap Table" })).toBeTruthy();
    fireEvent.change(holder, { target: { value: HOLDER_HOME } });
    expect(screen.queryByText(/never signed in to Cap Table/)).toBeNull();
    expect((screen.getByLabelText(/Company signatory/) as HTMLSelectElement).value).toBe(SIGNATORY);
    expect((screen.getByLabelText(/Sign by/) as HTMLInputElement).value).toBe("2026-11-20");

    fireEvent.click(screen.getByRole("button", { name: "Send for signature" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [sent] = mocks.callsTo(api.routes.sendForSignature);
    expect(sent!.body).toEqual({ packetId: PACKET, holderEmail: HOLDER_HOME, companySignatoryId: SIGNATORY, expiresOn: "2026-11-20" });
    expect(sent!.headers.get("idempotency-key")).toBeTruthy();
    expect(sent!.headers.get("idempotency-key")).not.toBe(prepared!.headers.get("idempotency-key"));
    await waitFor(() => expect(mocks.callsTo(api.routes.listEsignEnvelopes)).toHaveLength(2));
  });

  it("checks the signers and the date before sending", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers(), { role: "admin_rw" });
    await openSend();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("region", { name: "Packet" });
    fireEvent.change(screen.getByLabelText(/Sign by/), { target: { value: "2027-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Send for signature" }));
    expect(screen.getByText("Choose the address the holder signs at.")).toBeTruthy();
    expect(screen.getByText("Esign takes a sign-by date up to Nov 25, 2027.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Sign by/), { target: { value: "2026-10-21" } });
    fireEvent.click(screen.getByRole("button", { name: "Send for signature" }));
    expect(screen.getByText("The sign-by date must be after today.")).toBeTruthy();
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
  });

  it("goes back to the documents, with a new packet to prepare, when the packet can't be sent any more", async () => {
    const stale = refused([{ code: "ESIGN_PACKET_STALE", message: "The grant changed since its documents were prepared: prepare them again." }]);
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers({ send: stale }), { role: "admin_rw" });
    await openSend();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("region", { name: "Packet" });
    fireEvent.change(screen.getByLabelText(/Holder's e-mail/), { target: { value: HOLDER_HOME } });
    fireEvent.click(screen.getByRole("button", { name: "Send for signature" }));
    expect(await screen.findByText("The grant changed since its documents were prepared: prepare them again.")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Documents" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.prepareEsignPacket)).toHaveLength(2));
    const [first, second] = mocks.callsTo(api.routes.prepareEsignPacket);
    expect(second!.headers.get("idempotency-key")).not.toBe(first!.headers.get("idempotency-key"));
  });

  it("isn't offered while e-signature is off, or while an agreement is out", async () => {
    renderPage(`securities/${IDS.opt49}`, handlers({ ready: false }), { role: "admin_rw" });
    await screen.findByRole("heading", { name: "OPT-49 Options", level: 1 });
    fireEvent.click(await screen.findByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: /Send for signature/ })).toBeNull();
    // Off, with nothing sent: no E-signature section either.
    expect(screen.queryByRole("region", { name: "E-signature" })).toBeNull();
  });

  it("opens from ?send=1 once it can be sent, and otherwise leaves the grant's page", async () => {
    let view = renderPage(`securities/${IDS.opt49}?send=1`, handlers(), { role: "admin_rw" });
    expect(await screen.findByRole("dialog", { name: "Send OPT-49 for signature" })).toBeTruthy();
    // Unmount the first page before the second: emptying the body under a mounted root fails on a busy runner, when
    // its late renders reach nodes that are gone.
    cleanup();
    view.router.dispose();
    view = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ ready: false }), { role: "admin_rw" });
    await waitFor(() => expect(view.router.state.location.search).toBe(""));
    expect(view.router.state.location.pathname).toBe(`${base}/securities/${IDS.opt49}`);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the E-signature panel", () => {
  it("follows each signer, checks now and voids, saying why", async () => {
    let current = envelope();
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers({ envelopes: () => [current] }), { role: "admin_rw" });
    let panel = await screen.findByRole("region", { name: "E-signature" });
    await within(panel).findByText("Out for signature");
    expect(panel.textContent).toContain("Holder: Daniel Achterberg · Their turn · e-mail held · never signed in to Cap Table");
    expect(panel.textContent).toContain("Company signatory: Freya Lindqvist · Waiting their turn");
    expect(panel.textContent).toContain("OPT-49 Exhibit A.pdf · to be read");
    // An agreement is out: it can't be sent again meanwhile.
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: /Send for signature/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    fireEvent.click(within(panel).getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.refreshEsignEnvelope)).toHaveLength(1));
    expect(mocks.callsTo(api.routes.refreshEsignEnvelope)[0]!.headers.get("idempotency-key")).toBeTruthy();
    // A check reads the security again too: the page body comes back with it.
    await waitFor(() => expect(mocks.callsTo(api.routes.listEsignEnvelopes).length).toBeGreaterThanOrEqual(2));
    panel = await screen.findByRole("region", { name: "E-signature" });

    fireEvent.click(await within(panel).findByRole("button", { name: "Void" }));
    const dialog = await screen.findByRole("dialog", { name: "Void OPT-49's signing" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(within(dialog).getByText("Say why it's withdrawn.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "wrong document" } });
    current = envelope({ status: "VOIDED", resolutionNote: "Voided in Cap Table: wrong document", version: 2 });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.callsTo(api.routes.voidEsignEnvelope)[0]!.body).toEqual({ version: 1, reason: "wrong document" });
    expect(await screen.findByText("Voided in Cap Table: wrong document")).toBeTruthy();
  });

  it("says what Esign or Cap Table refused when a check fails", async () => {
    const extra = mock(api.routes.refreshEsignEnvelope, unavailable());
    const all = handlers({ envelopes: () => [envelope()] }).filter((handler) => handler.route !== api.routes.refreshEsignEnvelope);
    renderPage(`securities/${IDS.opt49}`, [...all, extra], { role: "admin_rw" });
    const panel = await screen.findByRole("region", { name: "E-signature" });
    fireEvent.click(await within(panel).findByRole("button", { name: "Check now" }));
    expect((await within(panel).findByRole("alert")).textContent).toBe("Esign can't be reached right now. Try again in a few minutes.");
  });

  it("shows a reader the envelopes, with nothing to press", async () => {
    renderPage(`securities/${IDS.opt49}`, handlers({ envelopes: () => [envelope()] }), { role: "admin_ro" });
    const panel = await screen.findByRole("region", { name: "E-signature" });
    await within(panel).findByText("Out for signature");
    expect(within(panel).queryByRole("button")).toBeNull();
  });

  it("names the signed copies once everyone signed, and whether Cap Table marked the grant executed", async () => {
    const signed = envelope({
      status: "COMPLETED", signedDocumentId: uuid(71, 9), signed: "both", sentVia: "ai_app", finishedAt: SENT_AT + 3_600_000,
      documents: [{ documentId: NOTICE, filename: "OPT-49 Notice of grant.pdf", firstPage: 1, pageCount: 2, boxed: true, signedDocumentId: uuid(71, 10) }],
      execution: { status: "refused", at: SENT_AT + 3_600_000, transactionId: null, refusal: { code: "ESIGN_SENT_BY_AI_APP", message: "An AI app sent it: an admin marks it executed." } },
    });
    renderPage(`securities/${IDS.opt49}`, handlers({ envelopes: () => [signed] }), { role: "admin_rw" });
    const panel = await screen.findByRole("region", { name: "E-signature" });
    await within(panel).findByText("Signed");
    expect(within(panel).getByRole("link", { name: "OPT-49 Notice of grant.pdf, signed" }).getAttribute("href")).toBe(`${base}/documents/${uuid(71, 10)}`);
    expect(within(panel).getByRole("link", { name: "Signed copy" }).getAttribute("href")).toBe(`${base}/documents/${uuid(71, 9)}`);
    expect(panel.textContent).toContain("Cap Table couldn't mark it executed: An AI app sent it: an admin marks it executed.");
    expect(panel.textContent).toContain("Mark the agreement executed with it (Actions › Mark executed).");
    expect(within(panel).queryByRole("button", { name: "Check now" })).toBeNull();
  });
});

describe("e-signature elsewhere", () => {
  it("shows the agreement out for signature and Pulley's last reminder on Securities Status", async () => {
    const status = securitiesStatus();
    const row = status.executionPending[0]!;
    const withEsign = {
      ...status,
      executionPending: [{ ...row, pendingSigners: [{ role: "company" as const, name: "Freya Lindqvist", lastReminderAt: Date.UTC(2026, 9, 12, 18) }, { role: "holder" as const, name: null, lastReminderAt: null }], esign: { id: ENVELOPE, status: "IN_PROGRESS" as const, sentAt: SENT_AT, expiresOn: "2026-11-20" } }],
    };
    renderPage("securities-status", [mock(api.routes.getSecuritiesStatus, withEsign), mock(api.routes.listSecurities, securityList()), mock(api.routes.listStakeholders, stakeholderList())], { role: "admin_rw" });
    const table = await screen.findByRole("table", { name: "Execution pending" });
    const line = within(table).getByText("OPT-49").closest("tr")!;
    expect(line.textContent).toContain("Esign: Out for signature");
    expect(line.textContent).toContain("sign by Nov 20, 2026");
    expect(line.textContent).toContain("Oct 12, 2026—");
    expect(within(table).getByRole("columnheader", { name: /Last reminder in Pulley/ })).toBeTruthy();
  });

  it("lists agreements signed in Esign and not marked executed on the dashboard", async () => {
    const data = dashboard();
    renderPage("dashboard", [mock(api.routes.getDashboard, { ...data, needsAttention: [...data.needsAttention, { kind: "ESIGN_SIGNED", count: 2, dueDate: null, href: "/securities-status#exec" }] })], { role: "admin_rw" });
    const line = (await screen.findByText("Signed in Esign")).closest("a")!;
    expect(line.textContent).toContain("2 agreements signed, not marked executed yet");
    expect(line.getAttribute("href")).toBe(`${base}/securities-status#exec`);
  });
});

import "./setup.ts";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "#shared";
import { freeTemplateName } from "../../src/app/components/flows/EsignBoxes.tsx";
import { IDS, SECURITIES, dashboard, securitiesStatus, securityList, stakeholderList, uuid } from "./support/acme.ts";
import { refused, stage, unavailable, uploads } from "./support/flows.ts";
import { mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { detailOf, securityHandlers } from "./support/securities.ts";
import { base, renderPage } from "./support/render.tsx";
import { APEX, platformAccount } from "./support/platform.ts";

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

const NO_BOXES = { signatures: 0, dates: 0, titles: 0, texts: 0 };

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
      { documentId: EXHIBIT, filename: "OPT-49 Exhibit A.pdf", templateId: null, templateName: null, boxed: false, summary: { ...summary, holder: NO_BOXES, company: NO_BOXES }, firstPage: 1, pageCount: 1 },
      { documentId: NOTICE, filename: "OPT-49 Notice of grant.pdf", templateId: TEMPLATE, templateName: "Notice of grant", boxed: true, summary, firstPage: 2, pageCount: 2 },
    ],
    pageCount: 3, byteSize: 12_000, summary, waiting: ["holder", "company"], signaturePage: false, reviewed: false, expiresAt: SENT_AT + 7 * 86_400_000, version: 1,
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

const INVITED = { invitedAt: SENT_AT, invited: [{ stakeholderId: IDS.daniel, displayName: "Daniel Achterberg", emails: [HOLDER_WORK] }], skipped: [] };

const ESIGN = "http://localhost:3001";

interface Options { security?: api.SecurityDetail; templates?: api.EsignTemplateList | (() => unknown); signers?: api.EsignSigners; ready?: boolean; envelopes?: () => api.EsignEnvelope[]; send?: unknown; prepare?: unknown; source?: api.EsignEditorSession["document"]; hold?: Promise<void>; keep?: () => unknown }

function handlers(options: Options = {}): MockHandler[] {
  let sessions = 0;
  // As the server does, the list has what was saved, and no longer what it replaced.
  const saved = { made: [] as api.EsignTemplate[], replaced: [] as string[] };
  const extra = [
    mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.opt49 ? options.security ?? OPT49 : detailOf(SECURITIES.opt1))),
    mock(api.routes.listEsignEnvelopes, () => ({ esignReady: options.ready ?? true, items: options.envelopes?.() ?? [] })),
    mock(api.routes.createEsignTemplate, async (request: MockRequest) => {
      const made = await (options.keep ? options.keep() : TEMPLATES.items[0]!) as api.EsignTemplate;
      const { replace } = request.body as { replace?: { id: string } };
      if (!(made instanceof Response)) saved.made.push(made);
      if (!(made instanceof Response) && replace) saved.replaced.push(replace.id);
      return made;
    }),
    mock(api.routes.listEsignSigners, options.signers ?? SIGNERS),
    mock(api.routes.listEsignTemplates, typeof options.templates === "function" ? options.templates as () => api.EsignTemplateList : () => {
      const list = (options.templates ?? TEMPLATES) as api.EsignTemplateList;
      return { ...list, items: [...list.items.filter((item) => !saved.made.some((made) => made.id === item.id)), ...saved.made].filter((item) => !saved.replaced.includes(item.id)) };
    }),
    uploads(),
    mock(api.routes.openEsignEditor, async () => {
      const id = `edit-${++sessions}`;
      await options.hold;
      return { sessionId: id, url: `${ESIGN}/editor/page/${id}#code=synthetic`, origin: ESIGN, expiresAt: SENT_AT + 7_200_000, ...(options.source ? { document: options.source } : {}) };
    }),
    mock(api.routes.listDocuments, { items: [], nextCursor: null }),
    mock(api.routes.prepareEsignPacket, options.prepare ?? packet()),
    mock(api.routes.sendForSignature, options.send ?? envelope()),
    mock(api.routes.refreshEsignEnvelope, () => envelope({ checkedAt: SENT_AT + 60_000, version: 2 })),
    mock(api.routes.voidEsignEnvelope, () => envelope({ status: "VOIDED", resolutionNote: "Voided in Cap Table: wrong document", version: 2 })),
  ];
  const routes = new Set(extra.map((handler) => handler.route));
  return [...securityHandlers.filter((handler) => !routes.has(handler.route)), ...extra];
}

/** Saves in the framed editor with one of its buttons, as Esign answers a save. */
async function saveBoxes(button: string, dialog: string) {
  const editor = await screen.findByRole("dialog", { name: dialog });
  const frame = await within(editor).findByTitle("Esign's box editor") as HTMLIFrameElement;
  const post = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, origin: ESIGN, source: frame.contentWindow })); });
  post({ type: "esign.editor.ready" });
  const posted = vi.spyOn(frame.contentWindow!, "postMessage");
  fireEvent.click(within(editor).getByRole("button", { name: button }));
  const { requestId, draft } = posted.mock.calls.at(-1)![0] as unknown as { requestId: string; draft?: boolean };
  // A draft: Esign's own rule, a signature box for every role, isn't Cap Table's.
  expect(draft).toBe(true);
  posted.mockRestore();
  post({ type: "esign.editor.saved", requestId });
}

const SEND = "Send OPT-49 for signature";
/** Presses the plus sign, to choose a file. */
const plus = async () => { fireEvent.click(await screen.findByRole("button", { name: /^Add (a|another) file$/ })); };
/** Presses Send among the files. */
const sendAll = async () => { fireEvent.click(await screen.findByRole("button", { name: "Send" })); };
const files = () => within(screen.getByRole("list", { name: "Files to send" })).getAllByRole("listitem").map((item) => item.textContent!.replace(/EditRemove$/, ""));
/** Adds the file open in the editor, and waits until it is listed. */
async function addFile(name?: string) {
  await saveBoxes("Add file", SEND);
  await screen.findByRole("list", { name: "Files to send" });
  if (name) expect(files()).toContain(name);
}
/** Adds the file open in the editor, then sends. */
async function pressSend() {
  await addFile();
  await sendAll();
}

describe("uploading a document, placing its boxes and sending it", () => {
  const UPLOADED = uuid(40, 1);
  const oneOff = (): api.EsignPacket => ({ ...packet(), documents: [{ documentId: UPLOADED, filename: "Signed today.pdf", templateId: null, templateName: null, boxed: true, summary, firstPage: 1, pageCount: 2 }] });
  const one: api.EsignSigners = { ...SIGNERS, holder: { ...SIGNERS.holder, emails: [SIGNERS.holder.emails[0]!] } };
  const bare = { security: { ...OPT49, documents: [] }, templates: { esignReady: true, items: [] }, signers: one };

  /** Chooses Send for signature, then a file, which uploads by itself. */
  async function upload(filename = "Signed today.pdf") {
    await screen.findByRole("heading", { name: "OPT-49 Options", level: 1 });
    fireEvent.click(await screen.findByRole("button", { name: "Actions" }));
    fireEvent.click(await within(screen.getByRole("menu")).findByRole("menuitem", { name: /Send for signature/ }));
    await plus();
    await screen.findByLabelText("Upload document");
    stage("Upload document", filename);
    await screen.findByTitle("Esign's box editor");
  }

  it("uploads, places the boxes and sends from one screen, and shows the document on the page after", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers({ ...bare, prepare: oneOff() }), { role: "admin_rw" });
    await upload();
    expect(mocks.callsTo(api.routes.uploadDocument)).toHaveLength(1);
    expect(mocks.callsTo(api.routes.uploadDocument)[0]!.headers.get("x-link-id")).toBe(IDS.opt49);
    const reads = mocks.callsTo(api.routes.getSecurity).length;
    await pressSend();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.callsTo(api.routes.openEsignEditor).map((call) => call.body)).toEqual([{ documentId: UPLOADED, securityId: IDS.opt49 }]);
    expect(mocks.callsTo(api.routes.prepareEsignPacket).at(-1)!.body).toEqual({ securityId: IDS.opt49, documents: [{ documentId: UPLOADED, templateId: null, sessionId: "edit-1" }] });
    expect(mocks.callsTo(api.routes.sendForSignature).map((call) => call.body)).toEqual([{ packetId: PACKET, holderEmail: HOLDER_HOME, companySignatoryId: SIGNATORY, expiresOn: "2026-11-20" }]);
    expect(mocks.callsTo(api.routes.createEsignTemplate)).toEqual([]);
    await waitFor(() => expect(mocks.callsTo(api.routes.getSecurity).length).toBeGreaterThan(reads));
  }, 60_000);

  const none = { signatures: 0, dates: 0, titles: 0, texts: 0 };
  it.each([
    ["the holder's boxes", { parties: ["company"], summary: { ...summary, holder: none } }, /Daniel Achterberg No boxes.*They won't be asked or e-mailed. OPT-49 is marked executed without them/, { companySignatoryId: SIGNATORY }],
    ["the company's boxes", { parties: ["holder"], summary: { ...summary, company: none } }, /Company signatory No boxes/, { holderEmail: HOLDER_HOME }],
    ["a signature where there is a date", { summary: { ...summary, company: { ...none, dates: 1 } } }, /Company signatory No signature box.*They're still e-mailed to fill in their other boxes/, { holderEmail: HOLDER_HOME, companySignatoryId: SIGNATORY }],
    ["a date", { summary: { ...summary, holder: { ...none, signatures: 1 } } }, /Daniel Achterberg No date box/, { holderEmail: HOLDER_HOME, companySignatoryId: SIGNATORY }],
    ["every box", { signaturePage: true }, /Daniel Achterberg No boxes.*Cap Table adds a signature page/, { holderEmail: HOLDER_HOME, companySignatoryId: SIGNATORY }],
  ] as const)("asks before sending without %s, and sends once confirmed", async (_what, change, text, signers) => {
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers({ ...bare, prepare: { ...oneOff(), ...change, documents: oneOff().documents.map((document) => ({ ...document, summary: { ...summary, ...("summary" in change ? change.summary : {}) } })) } }), { role: "admin_rw" });
    await upload();
    await pressSend();
    let ask = await screen.findByRole("dialog", { name: "Send with boxes missing?" });
    expect(ask.textContent).toMatch(text);
    // Going back keeps the files as they were, and sends nothing.
    fireEvent.click(within(ask).getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Send with boxes missing?" })).toBeNull());
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    await sendAll();
    expect(mocks.callsTo(api.routes.openEsignEditor)).toHaveLength(1);
    ask = await screen.findByRole("dialog", { name: "Send with boxes missing?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Send anyway" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect(mocks.callsTo(api.routes.sendForSignature)[0]!.body).toEqual({ packetId: PACKET, expiresOn: "2026-11-20", ...signers });
  }, 60_000);

  it("saves the boxes as a template and goes back to where the templates are listed, this one among them", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers({ ...bare, prepare: oneOff() }), { role: "admin_rw" });
    await upload();
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    expect((within(naming).getByLabelText(/Template name/) as HTMLInputElement).value).toBe("Signed today");
    fireEvent.click(within(naming).getByRole("button", { name: "Save template" }));
    const choice = await screen.findByLabelText("Or use a template") as HTMLSelectElement;
    expect([...choice.options].map((option) => option.textContent)).toEqual(["Choose a template", "Notice of grant (2 pages)"]);
    expect(screen.getByRole("link", { name: "Manage templates" }).getAttribute("href")).toMatch(/\/company#signing-templates$/);
    expect(screen.getByLabelText("Upload document")).toBeTruthy();
    expect(screen.queryByTitle("Esign's box editor")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Save these boxes as a template" })).toBeNull();
    expect(mocks.callsTo(api.routes.createEsignTemplate)[0]!.body).toEqual({ sessionId: "edit-1", name: "Signed today", onlyTemplate: true });
    expect(mocks.callsTo(api.routes.prepareEsignPacket)).toHaveLength(0);
    // Kept as a template only: not offered as a document too.
    expect(screen.queryByLabelText("Or a document already here")).toBeNull();
  }, 60_000);

  it("links the platform's People page for a signatory never seen signed in, opening no new window", async () => {
    const unseen = { ...one, signatories: [{ ...one.signatories[0]!, member: false }] };
    renderPage(`securities/${IDS.opt49}`, handlers({ ...bare, signers: unseen, prepare: oneOff() }), { role: "admin_rw", platform: platformAccount() });
    await upload();
    const link = await screen.findByRole("link", { name: "Invite on the platform's People page" });
    expect(link.getAttribute("href")).toBe(`${APEX}/apps/captable/settings/users`);
    // The app's pages open no new window (captable/AGENTS.md: in the console they run in a sandboxed frame).
    expect(link.getAttribute("target")).toBeNull();
  });

  it("suggests a template name of at most 120 characters that never ends in half an emoji", async () => {
    renderPage(`securities/${IDS.opt49}`, handlers(bare), { role: "admin_rw" });
    // The 120th character is the first half of the last emoji that starts within the limit.
    await upload(`A${"\u{1F680}".repeat(70)}.pdf`);
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    expect((within(naming).getByLabelText(/Template name/) as HTMLInputElement).value).toBe(`A${"\u{1F680}".repeat(59)}`);
  }, 60_000);

  it("wraps a long file name without spaces, so a narrow dialog doesn't scroll sideways", async () => {
    renderPage(`securities/${IDS.opt49}`, handlers(bare), { role: "admin_rw" });
    const filename = `Agreement_${"x".repeat(120)}.pdf`;
    await upload(filename);
    expect(screen.getByText(new RegExp(`onto ${filename} for each signer`)).className).toContain("[overflow-wrap:anywhere]");
  }, 60_000);

  it("asks for the holder's address when they have several, and tries a failed send again as the same one", async () => {
    let tries = 0;
    const send = () => (++tries === 1 ? unavailable() : envelope());
    const mocks = renderPage(`securities/${IDS.opt49}`, handlers({ ...bare, signers: SIGNERS, prepare: oneOff(), send }), { role: "admin_rw" });
    await upload();
    await saveBoxes("Add file", SEND);
    expect(await screen.findByText("Choose the address the holder signs at.")).toBeTruthy();
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/Holder's e-mail/), { target: { value: HOLDER_HOME } });
    await pressSend();
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Not sent" })).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(2));
    const [first, second] = mocks.callsTo(api.routes.sendForSignature);
    expect([second!.body, second!.headers.get("idempotency-key")]).toEqual([first!.body, first!.headers.get("idempotency-key")]);
  }, 60_000);

  it("offers no second try of a send that can't go any more", async () => {
    const send = refused([{ code: "ESIGN_PACKET_STALE", message: "The grant changed since its documents were prepared: prepare them again." }]);
    renderPage(`securities/${IDS.opt49}`, handlers({ ...bare, prepare: oneOff(), send }), { role: "admin_rw" });
    await upload();
    await pressSend();
    const failed = await screen.findByRole("dialog", { name: "Not sent" });
    expect(within(failed).getByText(/The grant changed since its documents were prepared/)).toBeTruthy();
    expect(within(failed).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(failed).getByRole("button", { name: "Go back" }));
    // The file is still there with its boxes, to send afresh.
    expect(files()).toEqual(["Signed today.pdf"]);
  }, 60_000);

  it("lists no template whose PDF Esign no longer has", async () => {
    const items = [TEMPLATES.items[0]!, { ...TEMPLATES.items[0]!, id: uuid(71, 30), name: "Lost form", editable: false }];
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, templates: { esignReady: true, items } }), { role: "admin_rw" });
    await plus();
    const choice = await screen.findByLabelText("Or use a template") as HTMLSelectElement;
    expect([...choice.options].map((option) => option.textContent)).toEqual(["Choose a template", "Notice of grant (2 pages)"]);
  });

  it("opens a chosen template straight away on its own document, boxes in place, and sends it", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: oneOff(), source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await waitFor(() => expect(mocks.callsTo(api.routes.openEsignEditor)).toHaveLength(1));
    expect(mocks.callsTo(api.routes.openEsignEditor)[0]!.body).toEqual({ templateId: TEMPLATE, securityId: IDS.opt49 });
    const dialog = screen.getByRole("dialog", { name: SEND });
    await waitFor(() => expect(dialog.textContent).toContain("The boxes of Notice of grant are in place on Standard notice.pdf"));
    expect(within(dialog).getByLabelText(/Company signatory/)).toBeTruthy();
    expect(within(dialog).queryByText("This document was filed with another holder")).toBeNull();
    await pressSend();
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect(mocks.callsTo(api.routes.prepareEsignPacket)[0]!.body).toEqual({ securityId: IDS.opt49, documents: [{ documentId: UPLOADED, templateId: null, sessionId: "edit-1" }] });
  }, 60_000);

  it("updates the template the boxes started as, offering the new one in its place", async () => {
    const next = { ...TEMPLATES.items[0]!, id: uuid(71, 40) };
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false }, keep: () => next }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    expect(within(naming).queryByLabelText(/Template name/)).toBeNull();
    fireEvent.click(within(naming).getByRole("button", { name: "Update template" }));
    const choice = await screen.findByLabelText("Or use a template") as HTMLSelectElement;
    expect([...choice.options].map((option) => option.value)).toEqual(["", next.id]);
    expect(mocks.callsTo(api.routes.createEsignTemplate)[0]!.body).toEqual({ sessionId: "edit-1", name: "Notice of grant", replace: { id: TEMPLATE, version: 1 } });
  }, 60_000);

  it("saves the boxes a template started as a new one, under a free name", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    fireEvent.change(within(naming).getByLabelText("Save as"), { target: { value: "new" } });
    fireEvent.click(within(naming).getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.createEsignTemplate)[0]?.body).toEqual({ sessionId: "edit-1", name: "Notice of grant (2)" }));
  }, 60_000);

  it("shows who changed the template meanwhile before it replaces it", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false },
      keep: () => new Response(JSON.stringify({ error: { code: "conflict", message: "The template changed", reason: "stale_version" } }), { status: 409, headers: { "content-type": "application/json" } }),
    }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    fireEvent.click(within(naming).getByRole("button", { name: "Update template" }));
    expect(await within(naming).findByText("There is already a template named Notice of grant")).toBeTruthy();
    expect(within(naming).getByRole("button", { name: "Replace it" })).toBeTruthy();
    expect(mocks.callsTo(api.routes.createEsignTemplate)).toHaveLength(1);
  }, 60_000);

  it("offers the templates in use after someone else changed them, whatever was saved here before", async () => {
    const named = (n: number, name: string) => ({ ...TEMPLATES.items[0]!, id: uuid(71, n), name });
    const [first, theirs, other] = [named(41, "Notice of grant"), named(42, "Notice of grant"), named(43, "Plan")];
    let current: api.EsignTemplate[] = [TEMPLATES.items[0]!];
    let saves = 0;
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false },
      templates: () => ({ ...TEMPLATES, items: current }),
      keep: () => {
        saves += 1;
        // Replaced here, then by someone else before the next one is saved.
        current = saves === 1 ? [first] : [theirs, other];
        return saves === 1 ? first : other;
      },
    }), { role: "admin_rw" });
    const values = () => [...(screen.getByLabelText("Or use a template") as HTMLSelectElement).options].map((option) => option.value);
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Save template", SEND);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Save these boxes as a template" })).getByRole("button", { name: "Update template" }));
    await waitFor(() => expect(values()).toEqual(["", first.id]));
    fireEvent.change(screen.getByLabelText("Or use a template"), { target: { value: first.id } });
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    fireEvent.change(within(naming).getByLabelText("Save as"), { target: { value: "new" } });
    fireEvent.change(within(naming).getByLabelText(/^Template name/), { target: { value: "Plan" } });
    fireEvent.click(within(naming).getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(values()).toEqual(["", theirs.id, other.id]));
  }, 60_000);

  it("offers a template whose save answers after an earlier read of the list", async () => {
    const [first, second] = [{ ...TEMPLATES.items[0]!, id: uuid(71, 45) }, { ...TEMPLATES.items[0]!, id: uuid(71, 46), name: "Plan" }];
    const gate = () => { let open!: () => void; const wait = new Promise<void>((resolve) => { open = resolve; }); return { open, wait }; };
    const [slowRead, slowSave] = [gate(), gate()];
    let saves = 0;
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false },
      templates: async () => {
        if (saves === 0) return TEMPLATES;
        // The read after the first save is slow; the one after the second fails.
        if (mocks.callsTo(api.routes.createEsignTemplate).length === 2 && saves === 2) return new Response("{}", { status: 503 });
        await slowRead.wait;
        return { ...TEMPLATES, items: [first] };
      },
      keep: async () => {
        if (mocks.callsTo(api.routes.createEsignTemplate).length === 1) {
          saves = 1;
          return first;
        }
        await slowSave.wait;
        saves = 2;
        return second;
      },
    }), { role: "admin_rw" });
    const values = () => [...(screen.getByLabelText("Or use a template") as HTMLSelectElement).options].map((option) => option.value);
    const settle = (open: () => void) => act(async () => { open(); await new Promise((resolve) => setTimeout(resolve, 100)); });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Save template", SEND);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Save these boxes as a template" })).getByRole("button", { name: "Update template" }));
    await waitFor(() => expect(values()).toEqual(["", first.id]));
    fireEvent.change(screen.getByLabelText("Or use a template"), { target: { value: first.id } });
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    fireEvent.change(within(naming).getByLabelText("Save as"), { target: { value: "new" } });
    fireEvent.change(within(naming).getByLabelText(/^Template name/), { target: { value: "Plan" } });
    fireEvent.click(within(naming).getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.createEsignTemplate)).toHaveLength(2));
    await settle(slowRead.open);
    await settle(slowSave.open);
    expect(values()).toEqual(["", first.id, second.id]);
  }, 60_000);

  it("keeps the files added, and offers the template saved, when the templates can't be read again", async () => {
    const last = { ...TEMPLATES.items[0]!, id: uuid(71, 44) };
    let answer: (() => void) | undefined;
    const refused = new Promise<void>((resolve) => { answer = resolve; });
    let saved = false;
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false },
      templates: async () => {
        if (!saved) return TEMPLATES;
        await refused;
        return new Response("{}", { status: 503 });
      },
      keep: () => {
        saved = true;
        return last;
      },
    }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await saveBoxes("Add file", SEND);
    await screen.findByRole("list", { name: "Files to send" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Save template", SEND);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Save these boxes as a template" })).getByRole("button", { name: "Update template" }));
    await screen.findByLabelText("Or use a template");
    await act(async () => { answer!(); await new Promise((resolve) => setTimeout(resolve, 100)); });
    expect([...(screen.getByLabelText("Or use a template") as HTMLSelectElement).options].map((option) => option.value)).toEqual(["", last.id]);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(within(await screen.findByRole("list", { name: "Files to send" })).getAllByRole("listitem")).toHaveLength(1);
  }, 60_000);

  it("finds a free name of at most 120 characters", () => {
    const named = (...names: string[]) => names.map((name) => ({ name }));
    expect(freeTemplateName("Notice", named("Other"))).toBe("Notice");
    expect(freeTemplateName("notice", named("Notice", "NOTICE (2)"))).toBe("notice (3)");
    expect(freeTemplateName("Notice (2)", named("Notice (2)"))).toBe("Notice (3)");
    expect(freeTemplateName("x".repeat(120), named("x".repeat(120)))).toBe(`${"x".repeat(116)} (2)`);
  });

  it("stays where a file is chosen when a template left with Back opens after all", async () => {
    let open = () => {};
    const hold = new Promise<void>((resolve) => { open = resolve; });
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, hold, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await waitFor(() => expect(mocks.callsTo(api.routes.openEsignEditor)).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    await screen.findByLabelText("Upload document");
    await act(async () => { open(); await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(screen.getByLabelText("Upload document")).toBeTruthy();
    expect(mocks.callsTo(api.routes.openEsignEditor)).toHaveLength(1);
  }, 60_000);

  it("locks who signs and by when while a file is added, so what is shown is what is sent", async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const prepare = async () => { await held; return oneOff(); };
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ prepare }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await screen.findByTitle("Esign's box editor");
    fireEvent.change(screen.getByLabelText(/Holder's e-mail/), { target: { value: HOLDER_WORK } });
    const choices = () => [/Holder's e-mail/, /Company signatory/, /Sign by/].map((label) => (screen.getByLabelText(label) as HTMLInputElement).disabled);
    const invite = () => (screen.getByRole("button", { name: "Invite to Cap Table" }) as HTMLButtonElement).disabled;
    expect([...choices(), invite()]).toEqual([false, false, false, false]);
    await saveBoxes("Add file", SEND);
    await waitFor(() => expect(mocks.callsTo(api.routes.prepareEsignPacket)).toHaveLength(1));
    expect([...choices(), invite()]).toEqual([true, true, true, true]);
    await act(async () => { answer(); await held; });
    await sendAll();
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect(mocks.callsTo(api.routes.sendForSignature)[0]!.body).toMatchObject({ holderEmail: HOLDER_WORK });
  }, 60_000);

  it("starts nothing else while a file uploads", async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const all = handlers({ signers: one }).map((handler) => (handler.route === api.routes.uploadDocument
      ? { ...handler, respond: async (request: MockRequest) => { await held; return typeof handler.respond === "function" ? (handler.respond as (request: MockRequest) => unknown)(request) : handler.respond; } } as MockHandler
      : handler));
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, all, { role: "admin_rw" });
    await plus();
    await screen.findByLabelText("Upload document");
    const others = () => [screen.getByLabelText("Or use a template"), screen.getByLabelText("Or a document already here")]
      .map((control) => (control as HTMLButtonElement).disabled);
    expect(others()).toEqual([false, false]);
    stage("Upload document", "Signed today.pdf");
    await waitFor(() => expect(mocks.callsTo(api.routes.uploadDocument)).toHaveLength(1));
    expect(others()).toEqual([true, true]);
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { answer(); await held; });
    // It opens once uploaded; back where a file is chosen, everything can be chosen again.
    await screen.findByTitle("Esign's box editor");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByLabelText("Upload document");
    expect(others()).toEqual([false, false]);
  }, 60_000);

  /** The packet of the documents asked for, as the server would answer it. */
  const asAsked = (request: MockRequest): api.EsignPacket => ({
    ...packet(),
    documents: (request.body as api.PrepareEsignPacketRequest).documents.map((entry, index) => ({
      documentId: entry.documentId, filename: { [NOTICE]: "OPT-49 Notice of grant.pdf", [EXHIBIT]: "OPT-49 Exhibit A.pdf" }[entry.documentId] ?? "Signed today.pdf",
      templateId: null, templateName: null, boxed: entry.documentId !== EXHIBIT, summary: entry.documentId === EXHIBIT ? { ...summary, holder: NO_BOXES, company: NO_BOXES } : summary, firstPage: index + 1, pageCount: 1,
    })),
  });

  it("adds files one at a time from the plus sign, listing them, and sends them together", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: asAsked }), { role: "admin_rw" });
    const send = async () => await screen.findByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect((await send()).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add a file" }));
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await saveBoxes("Add file", SEND);
    const files = () => within(screen.getByRole("list", { name: "Files to send" })).getAllByRole("listitem").map((item) => item.textContent);
    fireEvent.click(await screen.findByRole("button", { name: "Add another file" }));
    const choice = await screen.findByLabelText("Or a document already here") as HTMLSelectElement;
    expect([...choice.options].map((option) => option.value)).toEqual(["", EXHIBIT]);
    fireEvent.change(choice, { target: { value: EXHIBIT } });
    await saveBoxes("Add file", SEND);
    await screen.findByRole("button", { name: "Add another file" });
    expect(files()).toEqual(["OPT-49 Notice of grant.pdfEditRemove", "OPT-49 Exhibit A.pdfEditRemove"]);
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    fireEvent.click(await send());
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect((mocks.callsTo(api.routes.prepareEsignPacket).at(-1)!.body as api.PrepareEsignPacketRequest).documents).toEqual([
      { documentId: NOTICE, templateId: null, sessionId: "edit-1" }, { documentId: EXHIBIT, templateId: null, sessionId: "edit-2" },
    ]);
  }, 60_000);

  it("opens the boxes of a document already added again, and keeps them only once Cap Table takes them", async () => {
    let refuse = true;
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: one,
      prepare: (request: MockRequest) => ((request.body as api.PrepareEsignPacketRequest).documents[0]!.sessionId === "edit-2" && refuse
        ? refused([{ code: "ESIGN_BOXES_INVALID", message: "Every box is required: tick Required on each box in the editor" }]) : asAsked(request)),
    }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile();
    fireEvent.click(await screen.findByRole("button", { name: "Edit OPT-49 Notice of grant.pdf" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.openEsignEditor).at(-1)!.body).toEqual({ documentId: NOTICE, securityId: IDS.opt49, sessionId: "edit-1" }));
    await screen.findByTitle("Esign's box editor");
    expect(screen.queryByRole("button", { name: "Save template" })).toBeNull();
    await saveBoxes("Save boxes", SEND);
    expect(await screen.findByText("Every box is required: tick Required on each box in the editor")).toBeTruthy();
    refuse = false;
    await saveBoxes("Save boxes", SEND);
    // Back among the documents, still once, with nothing asked or sent.
    await screen.findByRole("list", { name: "Files to send" });
    expect(files()).toEqual(["OPT-49 Notice of grant.pdf"]);
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect((mocks.callsTo(api.routes.prepareEsignPacket).at(-1)!.body as api.PrepareEsignPacketRequest).documents).toEqual([{ documentId: NOTICE, templateId: null, sessionId: "edit-2" }]);
  }, 60_000);

  it("keeps the boxes changed on one document though another one's are too old to send", async () => {
    const live = new Set<string>();
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: one,
      prepare: (request: MockRequest) => {
        const old = live.size === 0 ? undefined : (request.body as api.PrepareEsignPacketRequest).documents.find((entry) => !live.has(entry.sessionId!));
        return old ? refused([{ code: "ESIGN_EDITOR_SESSION_INVALID", message: "The boxes were placed too long ago" }]) : asAsked(request);
      },
    }), { role: "admin_rw" });
    for (const id of [NOTICE, EXHIBIT]) {
      await plus();
      fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: id } });
      await addFile();
    }
    // Two hours later: both documents' boxes need placing again, one at a time.
    live.add("edit-3").add("edit-4");
    for (const name of ["OPT-49 Notice of grant.pdf", "OPT-49 Exhibit A.pdf"]) {
      fireEvent.click(await screen.findByRole("button", { name: `Edit ${name}` }));
      await saveBoxes("Save boxes", SEND);
    }
    await screen.findByRole("list", { name: "Files to send" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
  }, 60_000);

  it("changes nothing among the files while they are being sent", async () => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    let calls = 0;
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: async (request: MockRequest) => { if (++calls > 1) await held; return asAsked(request); } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile();
    const buttons = ["Add another file", "Edit OPT-49 Notice of grant.pdf", "Remove OPT-49 Notice of grant.pdf"].map((name) => screen.getByRole("button", { name }) as HTMLButtonElement);
    expect(buttons.map((button) => button.disabled)).toEqual([false, false, false]);
    await sendAll();
    expect(buttons.map((button) => button.disabled)).toEqual([true, true, true]);
    await act(async () => { answer(); await held; });
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
  }, 60_000);

  it("keeps the documents added when the holder can't be loaded again after an invitation", async () => {
    let loads = 0;
    let down = false;
    const all = handlers({ prepare: asAsked });
    const holder = all.find((handler) => handler.route === api.routes.getStakeholder)!;
    renderPage(`securities/${IDS.opt49}?send=1`, [
      ...all.filter((handler) => handler !== holder && handler.route !== api.routes.inviteStakeholders),
      mock(api.routes.getStakeholder, (request: MockRequest) => (++loads, down ? unavailable() : typeof holder.respond === "function" ? holder.respond(request) : holder.respond) as api.StakeholderDetail),
      mock(api.routes.inviteStakeholders, INVITED),
    ], { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await screen.findByTitle("Esign's box editor");
    fireEvent.change(screen.getByLabelText(/Holder's e-mail/), { target: { value: HOLDER_WORK } });
    await addFile();
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: EXHIBIT } });
    await screen.findByTitle("Esign's box editor");
    const before = loads;
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "Invite to Cap Table" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Review/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Record the invitation" }));
    await waitFor(() => expect(loads).toBeGreaterThan(before));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(screen.queryByText("Couldn't load")).toBeNull();
    expect(screen.getByTitle("Esign's box editor")).toBeTruthy();
  }, 60_000);

  it("says which files have no boxes, though a page added for the signatures counts as boxed", async () => {
    const none = { ...oneOff(), signaturePage: true, documents: oneOff().documents.map((document) => ({ ...document, boxed: true })) };
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: none }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile("OPT-49 Notice of grant.pdf · no boxes");
  }, 60_000);

  it("asks about missing boxes before it sends the files", async () => {
    const undated = { ...summary, holder: { ...NO_BOXES, signatures: 1 } };
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: (request: MockRequest) => {
      const answer = asAsked(request);
      return { ...answer, summary: undated, documents: answer.documents.map((document) => ({ ...document, summary: undated })) };
    } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile();
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    const asked = await screen.findByRole("dialog", { name: "Send with boxes missing?" });
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    fireEvent.click(within(asked).getByRole("button", { name: "Send anyway" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
  }, 60_000);

  it("offers no eleventh file, and sends the ten in order", async () => {
    const ids = Array.from({ length: api.ESIGN_MAX_PACKET_DOCUMENTS }, (_, index) => uuid(72, index + 1));
    const security = { ...OPT49, documents: ids.map((id, index) => ({ ...OPT49.documents[0]!, id, filename: `Part ${index + 1}.pdf` })) };
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, security, prepare: asAsked }), { role: "admin_rw" });
    for (const id of ids) {
      await plus();
      fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: id } });
      await addFile();
    }
    expect(screen.getByText("At most 10 files go together.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add another file" })).toBeNull();
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    await sendAll();
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect((mocks.callsTo(api.routes.prepareEsignPacket).at(-1)!.body as api.PrepareEsignPacketRequest).documents.map((entry) => entry.documentId)).toEqual(ids);
  }, 60_000);

  it("sends nothing until who signs and by when are filled in, in the editor or for what was added", async () => {
    // The holder is asked only once the documents are sent together.
    let calls = 0;
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ prepare: (request: MockRequest) => ({ ...asAsked(request), parties: ++calls > 3 ? ["holder", "company"] : ["company"] }) }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await screen.findByTitle("Esign's box editor");
    const date = (value: string) => fireEvent.change(screen.getByLabelText(/Sign by/), { target: { value } });
    date("2027-12-01");
    await saveBoxes("Add file", SEND);
    expect(await screen.findByText("Esign takes a sign-by date up to Nov 25, 2027.")).toBeTruthy();
    expect(screen.getByText("Fill in who signs and by when, above.")).toBeTruthy();
    date("2026-10-21");
    await saveBoxes("Add file", SEND);
    expect(await screen.findByText("The sign-by date must be after today.")).toBeTruthy();
    date("2026-11-20");
    await addFile();
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    expect(await screen.findByText("Fill in who signs and by when.")).toBeTruthy();
    expect(screen.getByText("Choose the address the holder signs at.")).toBeTruthy();
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/Holder's e-mail/), { target: { value: HOLDER_WORK } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
  }, 60_000);

  it("adds a file with no boxes to one that asks only the company, without asking for the holder's address", async () => {
    // Alone, a file with no boxes gets a page for everyone to sign; with the notice, only the company signs.
    const noAddress: api.EsignSigners = { ...SIGNERS, holder: { ...SIGNERS.holder, emails: [] } };
    const companyOnly = { ...summary, holder: NO_BOXES };
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({
      signers: noAddress,
      prepare: (request: MockRequest) => {
        const asked = asAsked(request);
        const notice = asked.documents.some((entry) => entry.documentId === NOTICE);
        return notice
          ? { ...asked, parties: ["company"], summary: companyOnly, documents: asked.documents.map((entry) => (entry.documentId === NOTICE ? { ...entry, summary: companyOnly } : entry)) }
          : { ...asked, signaturePage: true };
      },
    }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile("OPT-49 Notice of grant.pdf");
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: EXHIBIT } });
    await addFile("OPT-49 Exhibit A.pdf · no boxes");
    expect(screen.queryByText("Choose the address the holder signs at.")).toBeNull();
    await sendAll();
    const asked = await screen.findByRole("dialog", { name: "Send with boxes missing?" });
    expect(within(within(asked).getByRole("region", { name: "All documents" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Daniel Achterberg No boxes"]);
    fireEvent.click(within(asked).getByRole("button", { name: "Send anyway" }));
    await waitFor(() => expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1));
    expect(mocks.callsTo(api.routes.sendForSignature)[0]!.body).toEqual({ packetId: PACKET, companySignatoryId: SIGNATORY, expiresOn: "2026-11-20" });
  }, 60_000);

  it("names the documents a box is missing on when several go together", async () => {
    const signed = { ...NO_BOXES, signatures: 1 };
    const both = { holder: { signatures: 2, dates: 1, titles: 0, texts: 0 }, company: { signatures: 1, dates: 0, titles: 1, texts: 0 }, prefill: [] };
    const several = { ...packet(), summary: both, documents: packet().documents.map((document) => ({ ...document, summary: document.documentId === EXHIBIT
      ? { holder: signed, company: { ...NO_BOXES, titles: 1 }, prefill: [] } : { holder: { ...signed, dates: 1 }, company: signed, prefill: [] } })) };
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: several }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await pressSend();
    const asked = await screen.findByRole("dialog", { name: "Send with boxes missing?" });
    // The holder's date on the notice doesn't stand for the exhibit's.
    const on = (name: string) => within(within(asked).getByRole("region", { name })).getAllByRole("listitem").map((item) => item.textContent);
    expect(on("OPT-49 Exhibit A.pdf")).toEqual(["Daniel Achterberg No date box", "Company signatory No signature box"]);
    expect(on("OPT-49 Notice of grant.pdf")).toEqual(["Company signatory No date box"]);
    // What a missing date box means is said once, however many documents miss one.
    expect(within(asked).getAllByText(/Cap Table still records the day they sign/)).toHaveLength(1);
  }, 60_000);

  it("asks about each document once, in the order listed, whoever misses a box", async () => {
    // Alone: the holder misses a date and the company has no box at all.
    const one1 = { ...oneOff(), parties: ["holder" as const], documents: oneOff().documents.map((document) => ({ ...document, summary: { ...summary, holder: { ...NO_BOXES, signatures: 1 }, company: NO_BOXES } })) };
    const alone = { ...one1, summary: { ...summary, holder: { ...NO_BOXES, signatures: 1 }, company: NO_BOXES } };
    // Together: the company misses a date on the first, the holder a signature on the second.
    const boxes = { holder: { ...NO_BOXES, signatures: 1, dates: 1 }, company: { ...NO_BOXES, signatures: 1, dates: 1 }, prefill: [] };
    const both = { ...packet(), summary: boxes, documents: packet().documents.map((document, index) => ({ ...document, summary: index === 0
      ? { ...boxes, company: { ...NO_BOXES, signatures: 1 } } : { ...boxes, holder: { ...NO_BOXES, dates: 1 } } })) };
    for (const [prepare, expected] of [[alone, [["Signed today.pdf", 2]]], [both, [["OPT-49 Exhibit A.pdf", 1], ["OPT-49 Notice of grant.pdf", 1]]]] as const) {
      renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare }), { role: "admin_rw" });
      await plus();
      fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
      await pressSend();
      const sections = within(await screen.findByRole("dialog", { name: "Send with boxes missing?" })).getAllByRole("region");
      expect(sections.map((section) => [section.getAttribute("aria-label"), within(section).getAllByRole("listitem").length])).toEqual(expected);
      cleanup();
    }
  }, 60_000);

  it("keeps two documents of one name apart when both miss a box", async () => {
    const undated = { holder: { ...NO_BOXES, signatures: 1 }, company: { ...NO_BOXES, signatures: 1, dates: 1 }, prefill: [] };
    const twins = { ...packet(), summary: undated, documents: packet().documents.map((document) => ({ ...document, filename: "Agreement.pdf", summary: undated })) };
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: twins }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await pressSend();
    const cards = within(await screen.findByRole("dialog", { name: "Send with boxes missing?" })).getAllByRole("region", { name: "Agreement.pdf" });
    expect(cards.map((card) => within(card).getAllByRole("listitem").map((item) => item.textContent))).toEqual([["Daniel Achterberg No date box"], ["Daniel Achterberg No date box"]]);
  }, 60_000);

  it("keeps the files when a send fails, and takes one out", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: asAsked, send: refused([{ code: "ESIGN_SIGNATORY_REQUIRED", message: "Choose an active company signatory with an e-mail address (Company › Signatories)" }]) }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile();
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Not sent" })).getByRole("button", { name: "Go back" }));
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(1);
    // The list says why, with who signs to change, until the files change.
    expect(screen.getByRole("alert").textContent).toContain("Choose an active company signatory");
    expect(screen.getByLabelText(/Company signatory/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Remove OPT-49 Notice of grant.pdf" }));
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    await plus();
    expect([...(await screen.findByLabelText("Or a document already here") as HTMLSelectElement).options].map((option) => option.value)).toContain(NOTICE);
  }, 60_000);

  it.each([
    ["refuses a file that makes them too much together before it joins the others", "ESIGN_PACKET_TOO_LARGE", "Together the documents are over 5 MB (6.0 MB): Esign takes at most 5 MB", false],
    ["adds a file though another's boxes are too old, which is said at Send", "ESIGN_EDITOR_SESSION_INVALID", "The boxes on OPT-49 Notice of grant.pdf were placed too long ago", true],
  ] as const)("%s", async (_what, code, message, added) => {
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: (request: MockRequest) =>
      ((request.body as api.PrepareEsignPacketRequest).documents.length > 1 ? refused([{ code, message }]) : asAsked(request)) }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile();
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: EXHIBIT } });
    await saveBoxes("Add file", SEND);
    if (added) {
      await screen.findByRole("list", { name: "Files to send" });
      expect(files()).toHaveLength(2);
      await sendAll();
    }
    expect((await screen.findByText(message)).textContent).toBe(message);
    if (!added) expect(screen.getByTitle("Esign's box editor")).toBeTruthy();
    // X goes back to the files, still there, rather than closing over them.
    if (!added) fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(files()).toHaveLength(added ? 2 : 1);
  }, 60_000);

  it("refuses a document that already goes", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: asAsked, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: false } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await addFile();
    // A template opens the document it was made on: the same one twice.
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    await saveBoxes("Add file", SEND);
    expect(await screen.findByText("Standard notice.pdf already goes with this send: go back and choose another document.")).toBeTruthy();
    expect(mocks.callsTo(api.routes.prepareEsignPacket)).toHaveLength(1);
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
  }, 60_000);

  it("stops when the grant waits for someone else than the page showed, then asks about them", async () => {
    const none = { signatures: 0, dates: 0, titles: 0, texts: 0 };
    const prepare: api.EsignPacket = { ...oneOff(), parties: ["holder"], summary: { ...summary, company: none } };
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, security: { ...OPT49, executionStatus: "pending_holder" }, prepare }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await screen.findByTitle("Esign's box editor");
    expect(screen.queryByLabelText(/Company signatory/)).toBeNull();
    await saveBoxes("Add file", SEND);
    expect(await screen.findByText(/OPT-49 changed since this opened, so nothing was sent. The holder signs first, then the company signatory countersigns./)).toBeTruthy();
    expect(screen.getByLabelText(/Company signatory/)).toBeTruthy();
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
    await pressSend();
    expect((await screen.findByRole("dialog", { name: "Send with boxes missing?" })).textContent).toContain("Company signatory No boxes");
    expect(mocks.callsTo(api.routes.sendForSignature)).toHaveLength(0);
  }, 60_000);

  it("tries saving a template again as the same one, and as another once renamed", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, keep: () => unavailable() }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await saveBoxes("Save template", SEND);
    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    const again = async (times: number) => {
      fireEvent.click(await within(naming).findByRole("button", { name: "Save template" }));
      await waitFor(() => expect(mocks.callsTo(api.routes.createEsignTemplate)).toHaveLength(times));
      await within(naming).findByRole("alert");
    };
    await again(1);
    await again(2);
    fireEvent.change(within(naming).getByLabelText(/Template name/), { target: { value: "Another name" } });
    await again(3);
    const keys = mocks.callsTo(api.routes.createEsignTemplate).map((call) => call.headers.get("idempotency-key"));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  }, 60_000);

  it.each([["pending_holder", "The company signatory isn't asked this time"], ["pending_company", "The holder isn't asked this time"], ["pending_both", null]] as const)("says whose boxes are left out of the send (%s)", async (executionStatus, text) => {
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, security: { ...OPT49, executionStatus } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    const dialog = await screen.findByRole("dialog", { name: SEND });
    await within(dialog).findByTitle("Esign's box editor");
    if (text === null) expect(dialog.textContent).not.toContain("left out of this send");
    else expect(dialog.textContent).toContain(text);
  }, 60_000);

  it("says when a template's document is also another holder's", async () => {
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, source: { id: UPLOADED, filename: "Standard notice.pdf", otherHolder: true } }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or use a template"), { target: { value: TEMPLATE } });
    expect(await screen.findByText("This document was filed with another holder")).toBeTruthy();
  }, 60_000);

  it("leaves a document the grant already had where it is when its boxes are saved as a template", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await saveBoxes("Save template", SEND);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Save these boxes as a template" })).getByRole("button", { name: "Save template" }));
    const choice = await screen.findByLabelText("Or a document already here") as HTMLSelectElement;
    expect([...choice.options].map((option) => option.value)).toContain(NOTICE);
    expect(mocks.callsTo(api.routes.createEsignTemplate)[0]!.body).toEqual({ sessionId: "edit-1", name: "OPT-49 Notice of grant" });
  }, 60_000);

  it("opens a document already here straight away, with templates there too, and goes back", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await waitFor(() => expect(mocks.callsTo(api.routes.openEsignEditor)[0]?.body).toEqual({ documentId: NOTICE, securityId: IDS.opt49 }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("Upload document")).toBeTruthy();
    expect((screen.getByLabelText("Or a document already here") as HTMLSelectElement).value).toBe("");
  }, 60_000);

  it("closes the choice of a file back to the files once one is added, and the dialog itself before that", async () => {
    renderPage(`securities/${IDS.opt49}?send=1`, handlers({ signers: one, prepare: asAsked }), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Or a document already here"), { target: { value: NOTICE } });
    await addFile();
    await plus();
    await screen.findByLabelText("Upload document");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(files()).toEqual(["OPT-49 Notice of grant.pdf"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove OPT-49 Notice of grant.pdf" }));
    await plus();
    await screen.findByLabelText("Upload document");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }, 60_000);

  it("refuses a file that isn't a PDF before uploading it", async () => {
    const mocks = renderPage(`securities/${IDS.opt49}?send=1`, handlers(bare), { role: "admin_rw" });
    await plus();
    fireEvent.change(await screen.findByLabelText("Upload document"), { target: { files: [new File(["x"], "Notes.docx")] } });
    expect(await screen.findByText("Notes.docx isn't a PDF: Esign signs PDFs only.")).toBeTruthy();
    expect(mocks.callsTo(api.routes.uploadDocument)).toHaveLength(0);
  }, 60_000);

});

describe("Send for signature", () => {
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
    expect(panel.textContent).toContain("OPT-49 Exhibit A.pdf · read only");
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
      execution: { status: "refused", at: SENT_AT + 3_600_000, transactionId: null, signed: null, refusal: { code: "ESIGN_SENT_BY_AI_APP", message: "An AI app sent it: an admin marks it executed." } },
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

describe("an agreement only one side was asked to sign", () => {
  it.each([["company", "only the company signatory was asked to sign"], ["holder", "only the holder was asked to sign"], ["both", null]] as const)("says so once it is executed (%s)", async (signed, text) => {
    const done = envelope({
      status: "COMPLETED", signedDocumentId: uuid(71, 9), finishedAt: SENT_AT + 3_600_000,
      execution: { status: "executed", at: SENT_AT + 3_600_000, transactionId: uuid(71, 11), signed, refusal: null },
    });
    renderPage(`securities/${IDS.opt49}`, handlers({ envelopes: () => [done] }), { role: "admin_rw" });
    const panel = await screen.findByRole("region", { name: "E-signature" });
    await within(panel).findByText("Signed");
    expect(panel.textContent).toContain("Marked executed by Cap Table on Oct 21, 2026");
    if (text === null) expect(panel.textContent).not.toContain("was asked to sign");
    else expect(panel.textContent).toContain(text);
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

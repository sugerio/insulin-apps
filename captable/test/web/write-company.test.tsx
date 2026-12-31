import "./setup.ts";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "#shared";
import { document as documentFixture, org, USER_ID, uuid } from "./support/acme.ts";
import { choose, errorOf, keysOf, LOST, refused, staleVersion, type, unavailable } from "./support/flows.ts";
import { mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { base, renderPage } from "./support/render.tsx";

// Company › Profile & Settings writes: the profile, the holder contact and display.
// Owners and admins; each write is reviewed, sends the company's version, keeps its key across a lost answer and reads
// the company again after a stale one.

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const NO_PAYMENT: api.PaymentInstructionsResponse = { active: null, proposed: null, history: [] };
const ACTIVE: api.PaymentInstruction = {
  id: uuid(31, 1), status: "ACTIVE",
  details: { bankName: "First Example Bank", beneficiaryName: "Acme Robotics, Inc.", beneficiaryAddress: "400 Harbor Way, Suite 12, Oakland, CA", accountNumber: "000123454321", routingNumber: "000000000", referenceFormat: "EX-<grant>-<initials>" },
  proposedById: "another-admin", proposedBy: "Freya Lindqvist", proposedAt: Date.UTC(2026, 9, 1, 17),
  decidedBy: "Rachel Ostrowski", decidedAt: Date.UTC(2026, 9, 2, 17), decisionNote: null, version: 2,
};
const PAYMENT: api.PaymentInstructionsResponse = {
  active: { ...ACTIVE, details: { ...ACTIVE.details, accountNumber: "••••4321" } }, proposed: null, history: [],
};

/** The org as the server holds it now: getOrg answers it, and a test changes it as the server would. */
function orgState(initial: api.Org) {
  const state = { current: initial };
  return { state, response: () => json(state.current) };
}

const NOT_CONNECTED: api.EsignConnection = {
  status: "not_set_up", origin: "http://localhost:3001", clientId: null, secret: null, enabled: false, stopped: null, lastTest: null,
  updatedAt: null, updatedBy: null, version: 0,
};
const CONNECTED: api.EsignConnection = {
  status: "connected", origin: "http://localhost:3001", clientId: "sa_example", secret: { setAt: Date.UTC(2026, 9, 2, 17), setBy: "Morgan Ellis" },
  enabled: true, stopped: null,
  lastTest: { ok: true, testedAt: Date.UTC(2026, 9, 2, 17), testedBy: "Morgan Ellis", current: true, error: null, role: "EDITOR", permissions: ["esign.view", "esign.manage"], signingEnabled: true },
  updatedAt: Date.UTC(2026, 9, 2, 17), updatedBy: "Morgan Ellis", version: 1,
};

function companyHandlers(_options: Record<string, never> = {}, ...extra: MockHandler[]): MockHandler[] {
  return [
    ...extra,
    mock(api.routes.getPaymentInstructions, NO_PAYMENT),
    mock(api.routes.listSignatories, { items: [] }),
    mock(api.routes.getEsignConnection, NOT_CONNECTED),
    mock(api.routes.listEsignTemplates, { esignReady: false, items: [] }),
  ];
}

describe("company profile", () => {
  it("reviews only the changed fields and retries a lost answer with the same key", async () => {
    const server = orgState(org());
    let answers = 0;
    const patch = mock(api.routes.patchOrg, () => {
      answers += 1;
      if (answers === 1) return unavailable();
      server.state.current = org({ displayName: "Acme Robotics Labs", fiscalYearEnd: "06-30", version: 4 });
      return server.state.current;
    });
    const { callsTo } = renderPage("company", companyHandlers({}, patch), { orgResponse: server.response });
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company profile" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit company profile" });
    type(/^Company name/, "Acme Robotics Labs");
    choose("Fiscal year end", "06-30");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    const changes = await within(dialog).findByLabelText("Changes");
    expect(changes.textContent).toContain("Company nameAcme Robotics→Acme Robotics Labs");
    expect(changes.textContent).toContain("Fiscal year endDecember 31→June 30");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save profile" }));
    expect(await within(dialog).findByText(LOST)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Company profile saved")).toBeTruthy();
    const calls = callsTo(api.routes.patchOrg);
    expect(calls.map((call) => call.body)).toEqual([
      { version: 3, displayName: "Acme Robotics Labs", fiscalYearEnd: "06-30" },
      { version: 3, displayName: "Acme Robotics Labs", fiscalYearEnd: "06-30" },
    ]);
    expect(keysOf(calls)[0]).toBe(keysOf(calls)[1]);
    // The page shows the saved profile (the org is read again).
    await waitFor(() => expect(screen.getAllByText("Acme Robotics Labs").length).toBeGreaterThan(0));
  }, 60_000);

  it("holds in-app navigation while an outcome is unknown, and never asks the browser to confirm leaving", async () => {
    const listen = vi.spyOn(window, "addEventListener");
    const patch = mock(api.routes.patchOrg, () => unavailable());
    const { router } = renderPage("company", companyHandlers({}, patch));
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company profile" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit company profile" });
    type(/^Company name/, "Acme Robotics Labs");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save profile" }));
    expect(await within(dialog).findByText(LOST)).toBeTruthy();
    // A browser prompt would interrupt the console the app runs in: there is none, and leaving isn't held back.
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(false);
    expect(listen.mock.calls.filter(([event]) => event === "beforeunload")).toEqual([]);
    // Inside the app, a navigation waits with a word on why.
    const here = router.state.location.pathname;
    await act(() => router.navigate(`${base}/dashboard`));
    expect(await screen.findByText("A write's outcome isn't known yet. Try again, or Check what was recorded, before you leave this page.")).toBeTruthy();
    expect(router.state.location.pathname).toBe(here);
  }, 60_000);

  it("after a stale answer keeps the admin's edit over the fresh org and names what someone else changed", async () => {
    const server = orgState(org());
    let answers = 0;
    const patch = mock(api.routes.patchOrg, () => {
      answers += 1;
      if (answers === 1) {
        // Another admin saved the legal name meanwhile.
        server.state.current = org({ legalName: "Acme Robotics Holdings, Inc.", version: 4 });
        return staleVersion();
      }
      return org({ legalName: "Acme Robotics Holdings, Inc.", displayName: "Acme Robotics Labs", version: 5 });
    });
    const { callsTo } = renderPage("company", companyHandlers({}, patch), { orgResponse: server.response });
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company profile" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit company profile" });
    type(/^Company name/, "Acme Robotics Labs");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save profile" }));
    const serverSide = await within(dialog).findByLabelText("Changed on the server");
    expect(serverSide.textContent).toContain("Legal nameAcme Robotics, Inc.→Acme Robotics Holdings, Inc.");
    expect((within(dialog).getByLabelText(/^Legal name/) as HTMLInputElement).value).toBe("Acme Robotics Holdings, Inc.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Company profile saved")).toBeTruthy();
    const calls = callsTo(api.routes.patchOrg);
    // The second request carries the fresh version and only the admin's own change: the legal name is never overwritten.
    expect(calls[1]!.body).toEqual({ version: 4, displayName: "Acme Robotics Labs" });
    expect(keysOf(calls)[1]).not.toBe(keysOf(calls)[0]);
  }, 60_000);

  it("offers the share unit only while the ledger is empty, and puts SHARE_UNIT_FROZEN on its field", async () => {
    const server = orgState(org({ shareUnitFrozen: false }));
    const patch = mock(api.routes.patchOrg, () => refused([{ code: "SHARE_UNIT_FROZEN", message: "The share unit cannot change after the ledger is populated" }]));
    renderPage("company", companyHandlers({}, patch), { orgResponse: server.response });
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company profile" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit company profile" });
    type(/^Share unit/, "0.0001");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Changes")).textContent).toContain("Share unit1→0.0001");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(errorOf(/^Share unit/)).toBe("The share unit cannot change after the ledger is populated"));
  }, 60_000);

  it("disables the share unit once the ledger has transactions", async () => {
    renderPage("company", companyHandlers());
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company profile" }));
    await screen.findByRole("dialog", { name: "Edit company profile" });
    expect((screen.getByLabelText(/^Share unit/) as HTMLInputElement).disabled).toBe(true);
  });

  it("checks the profile before sending anything", async () => {
    const { callsTo } = renderPage("company", companyHandlers());
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company profile" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit company profile" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Company name/)).toBe("Nothing has changed.");
    type(/^Company name/, "");
    type(/^Country/, "USA");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Company name/)).toBe("Enter the company name.");
    expect(errorOf(/^Country/)).toBe("Use a two-letter country code, e.g. US.");
    expect(callsTo(api.routes.patchOrg)).toHaveLength(0);
  });
});

describe("holder contact and display", () => {
  it("saves the holder contact as one settings section", async () => {
    const patch = mock(api.routes.patchOrg, () => org({ version: 4 }, { companyContact: { name: "Equity desk", email: "equity-desk@acmerobotics.example" } }));
    const { callsTo } = renderPage("company", companyHandlers({}, patch));
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company contact" }));
    const dialog = await screen.findByRole("dialog", { name: "Company contact for holders" });
    type(/^Name/, "Equity desk");
    type(/^Role e-mail/, "equity-desk");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Role e-mail/)).toBe("Enter a valid e-mail address.");
    type(/^Role e-mail/, "equity-desk@acmerobotics.example");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("(instead of Equity team · equity@acmerobotics.example)");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save contact" }));
    expect(await screen.findByText("Company contact saved — holders see it in the portal")).toBeTruthy();
    expect(callsTo(api.routes.patchOrg)[0]!.body).toEqual({ version: 3, settings: { companyContact: { name: "Equity desk", email: "equity-desk@acmerobotics.example" } } });
  });

  it("saves the display decimals, and has nothing to save when they are unchanged", async () => {
    const patch = mock(api.routes.patchOrg, () => org({ version: 4 }, { display: { shareDecimals: 2, priceDecimals: 2 } }));
    const { callsTo } = renderPage("company", companyHandlers({}, patch));
    fireEvent.click(await screen.findByRole("button", { name: "Edit the display decimals" }));
    const dialog = await screen.findByRole("dialog", { name: "Display" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Nothing to save");
    expect((within(dialog).getByRole("button", { name: "Save display" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    choose("Share quantity decimals", "2");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save display" }));
    expect(await screen.findByText("Display saved")).toBeTruthy();
    expect(callsTo(api.routes.patchOrg)[0]!.body).toEqual({ version: 3, settings: { display: { shareDecimals: 2, priceDecimals: 2 } } });
  });
});

describe("due items", () => {
  it("turns on processing due items every day, and has nothing to save when unchanged", async () => {
    const patch = mock(api.routes.patchOrg, () => org({ version: 4 }, { dueWork: { onTick: true } }));
    const { callsTo } = renderPage("company", companyHandlers({}, patch));
    const card = await screen.findByRole("button", { name: "Edit when due items are processed" });
    expect(screen.getByText("Off: when someone who records changes opens the dashboard")).toBeTruthy();
    fireEvent.click(card);
    const dialog = await screen.findByRole("dialog", { name: "Due items" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Nothing to save");
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    choose("Process due items every day", "on");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("every day after 00:15 company time");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save due items" }));
    expect(await screen.findByText("Due items saved")).toBeTruthy();
    expect(callsTo(api.routes.patchOrg)[0]!.body).toEqual({ version: 3, settings: { dueWork: { onTick: true } } });
  });
});

describe("company e-mail domains", () => {
  it("lets an app admin save them, checked and lower-cased, and says what they change", async () => {
    const patch = mock(api.routes.patchOrg, () => org({ version: 4 }, { access: { companyEmailDomains: ["acmerobotics.example"], holderWindow: false } }));
    const { callsTo } = renderPage("company", companyHandlers({}, patch), { role: "admin_rw" });
    fireEvent.click(await screen.findByRole("button", { name: "Edit the company e-mail domains" }));
    const dialog = await screen.findByRole("dialog", { name: "Company e-mail domains" });
    type("Domains", "acmerobotics.example, acmerobotics");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf("Domains")).toBe("acmerobotics isn't a domain. Enter domains such as example.com.");
    type("Domains", "AcmeRobotics.example");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Addresses at acmerobotics.example sign in only as an individual's own address.");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save domains" }));
    expect(await screen.findByText("Company e-mail domains saved")).toBeTruthy();
    expect(callsTo(api.routes.patchOrg)[0]!.body).toEqual({ version: 3, settings: { access: { companyEmailDomains: ["acmerobotics.example"], holderWindow: false } } });
  });

  it("turns the holder window on, sending the access section whole", async () => {
    const patch = mock(api.routes.patchOrg, () => org({ version: 4 }, { access: { companyEmailDomains: [], holderWindow: true } }));
    const { callsTo } = renderPage("company", companyHandlers({}, patch), { role: "admin_rw" });
    expect(await screen.findByText("Off: holders keep access")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit the holder window" }));
    const dialog = await screen.findByRole("dialog", { name: "Holder window" });
    choose("Window", "on");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("until April 30 of the year after their last one ended");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save holder window" }));
    expect(await screen.findByText("Holder window saved")).toBeTruthy();
    expect(callsTo(api.routes.patchOrg)[0]!.body).toEqual({ version: 3, settings: { access: { companyEmailDomains: [], holderWindow: true } } });
  });

  it("are shown to an editor, who can't change them", async () => {
    renderPage("company", companyHandlers(), { role: "editor" });
    expect(await screen.findByRole("button", { name: "Edit the display decimals" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit the company e-mail domains" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit the holder window" })).toBeNull();
  });
});

describe("payment instructions", () => {
  /**
   * The instructions as the server holds them. A proposal is refused while another waits (409); a decision names the
   * version it reviewed (409 otherwise) and is replayed for its key; `answer` may refuse a write or lose its answer.
   */
  function paymentServer(initial: api.PaymentInstructionsResponse, answer: (writes: number) => Response | null = () => null) {
    const state = { current: initial, writes: 0 };
    const receipts = new Map<string, api.PaymentInstruction>();
    const write = (decide: (request: MockRequest) => Response | api.PaymentInstruction) => (request: MockRequest) => {
      const key = request.headers.get("Idempotency-Key") ?? "";
      const receipt = receipts.get(key);
      if (receipt) return receipt;
      state.writes += 1;
      const early = answer(state.writes);
      if (early && early.status < 500) return early;
      const result = decide(request);
      if (result instanceof Response) return result;
      receipts.set(key, result);
      return early ?? result;
    };
    const pending = (request: MockRequest) => {
      const proposal = state.current.proposed;
      const version = (request.body as { version: number }).version;
      return proposal && proposal.id === request.params.id && proposal.version === version ? proposal : null;
    };
    const changed = () => new Response(JSON.stringify({ error: { code: "conflict", message: "The payment instruction proposal changed meanwhile", reason: "state_changed" } }), { status: 409, headers: { "Content-Type": "application/json" } });
    const handlers = [
      mock(api.routes.getPaymentInstructions, () => state.current),
      mock(api.routes.proposePaymentInstructions, write((request) => {
        if (state.current.proposed) return changed();
        const proposal: api.PaymentInstruction = {
          id: uuid(31, 10 + state.writes), status: "PROPOSED", details: (request.body as api.ProposePaymentInstructionsRequest).details,
          proposedById: USER_ID, proposedBy: "Rachel Ostrowski", proposedAt: Date.UTC(2026, 9, 21, 17) + state.writes,
          decidedBy: null, decidedAt: null, decisionNote: null, version: 1,
        };
        state.current = { ...state.current, proposed: proposal };
        return proposal;
      })),
      mock(api.routes.confirmPaymentInstructions, write((request) => {
        const proposal = pending(request);
        if (!proposal) return changed();
        const confirmed: api.PaymentInstruction = { ...proposal, status: "ACTIVE", decidedBy: "Rachel Ostrowski", decidedAt: Date.UTC(2026, 9, 21, 18), version: proposal.version + 1 };
        const old = state.current.active ? [{ ...state.current.active, status: "SUPERSEDED" as const, version: state.current.active.version + 1 }] : [];
        state.current = { active: confirmed, proposed: null, history: [...old, ...state.current.history] };
        return confirmed;
      })),
      mock(api.routes.rejectPaymentInstructions, write((request) => {
        const proposal = pending(request);
        if (!proposal) return changed();
        const rejected: api.PaymentInstruction = { ...proposal, status: "REJECTED", decidedBy: "Rachel Ostrowski", decidedAt: Date.UTC(2026, 9, 21, 18), decisionNote: (request.body as api.RejectPaymentInstructionsRequest).note, version: proposal.version + 1 };
        state.current = { ...state.current, proposed: null, history: [rejected, ...state.current.history] };
        return rejected;
      })),
      mock(api.routes.withdrawPaymentInstructions, write((request) => {
        const proposal = pending(request);
        if (!proposal) return changed();
        const withdrawn: api.PaymentInstruction = { ...proposal, status: "WITHDRAWN", decidedBy: "Rachel Ostrowski", decidedAt: Date.UTC(2026, 9, 21, 18), version: proposal.version + 1 };
        state.current = { ...state.current, proposed: null, history: [withdrawn, ...state.current.history] };
        return withdrawn;
      })),
      mock(api.routes.listSignatories, { items: [] }),
    ];
    return { state, handlers };
  }

  const proposal = (overrides: Partial<api.PaymentInstruction> = {}): api.PaymentInstruction => ({
    ...ACTIVE, id: uuid(31, 2), status: "PROPOSED", details: { ...ACTIVE.details, bankName: "Second Example Bank" },
    proposedById: "another-admin", proposedBy: "Freya Lindqvist", proposedAt: Date.UTC(2026, 9, 20, 17), decidedBy: null, decidedAt: null, version: 1,
    ...overrides,
  });

  it("proposes them: checks the form, reviews, and sends exactly the details typed; holders keep the active ones", async () => {
    const server = paymentServer(NO_PAYMENT);
    const { callsTo } = renderPage("company", server.handlers, { role: "owner" });
    expect(await screen.findByText("No payment instructions are active yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Propose a change to the payment instructions" }));
    const dialog = await screen.findByRole("dialog", { name: "Propose payment instructions" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Bank/)).toBe("Enter the bank.");
    expect(errorOf(/^Reference format/)).toBe("Enter the reference format.");
    type(/^Bank/, "First Example Bank");
    type(/^Beneficiary\W*$/, "Acme Robotics, Inc.");
    type(/^Beneficiary address/, "400 Harbor Way, Suite 12, Oakland, CA");
    type(/^Account number/, " 000123454321 ");
    type(/^Routing number/, "12345");
    type(/^SWIFT/, "exmpus00");
    type(/^Reference format/, "EX-<grant>-<initials>");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Routing number/)).toBe("A routing number has 9 digits.");
    type(/^Routing number/, "000000000");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Holders see the change once an app admin");
    fireEvent.click(within(dialog).getByRole("button", { name: "Propose change" }));
    expect(await screen.findByText("Change proposed — it waits for an app admin to confirm it")).toBeTruthy();
    const [call] = callsTo(api.routes.proposePaymentInstructions);
    expect(call!.body).toEqual({
      details: {
        bankName: "First Example Bank", beneficiaryName: "Acme Robotics, Inc.", beneficiaryAddress: "400 Harbor Way, Suite 12, Oakland, CA",
        accountNumber: "000123454321", routingNumber: "000000000", swift: "EXMPUS00", referenceFormat: "EX-<grant>-<initials>",
      },
    });
    expect(call!.headers.get("Idempotency-Key")).toBeTruthy();
    // The card shows the change waiting, and still no active instructions; the proposer may withdraw, not reject.
    expect(await screen.findByText("A change is waiting for confirmation")).toBeTruthy();
    expect(screen.getByText("No payment instructions are active yet.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Withdraw your proposed change" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reject the proposed change" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Propose a change to the payment instructions" })).toBeNull();
  }, 60_000);

  it("asks for the whole masked number, refuses a proposal that changes nothing, and keeps one key across a lost answer", async () => {
    const server = paymentServer({ active: ACTIVE, proposed: null, history: [] }, (writes) => (writes === 1 ? unavailable() : null));
    const { callsTo } = renderPage("company", server.handlers);
    fireEvent.click(await screen.findByRole("button", { name: "Propose a change to the payment instructions" }));
    const dialog = await screen.findByRole("dialog", { name: "Propose a change to the payment instructions" });
    expect((within(dialog).getByLabelText(/^Bank/) as HTMLInputElement).value).toBe("First Example Bank");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Bank/)).toBe("Nothing has changed: a proposal must change something.");
    type(/^Account number/, "••••4321");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Account number/)).toBe("Enter the whole account number: the shown one is masked.");
    type(/^Account number/, "000123454321");
    type(/^Bank/, "Second Example Bank");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Second Example Bank(changed)");
    fireEvent.click(within(dialog).getByRole("button", { name: "Propose change" }));
    expect(await within(dialog).findByText(LOST)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Change proposed — it waits for an app admin to confirm it")).toBeTruthy();
    const calls = callsTo(api.routes.proposePaymentInstructions);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual(calls[0]!.body);
    expect(keysOf(calls)[0]).toBe(keysOf(calls)[1]);
  }, 60_000);

  it("confirms another admin's change only after CONFIRM is typed, and the old version moves to Earlier versions", async () => {
    const server = paymentServer({ active: ACTIVE, proposed: proposal(), history: [] });
    const { callsTo } = renderPage("company", server.handlers);
    expect(await screen.findByText("A change is waiting for confirmation")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw your proposed change" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Review and confirm" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm the change to the payment instructions" });
    expect(within(dialog).getByText("Second Example Bank")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    const confirm = await within(dialog).findByRole("button", { name: "Confirm change" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "confirm" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "CONFIRM" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(await screen.findByText("Payment instructions changed — every app admin is told")).toBeTruthy();
    const [call] = callsTo(api.routes.confirmPaymentInstructions);
    expect(call!.params.id).toBe(uuid(31, 2));
    expect(call!.body).toEqual({ version: 1, confirmation: "CONFIRM" });
    expect(await screen.findByText("Earlier versions (1)")).toBeTruthy();
    expect(await screen.findByText("Second Example Bank")).toBeTruthy();
    expect(screen.queryByText("A change is waiting for confirmation")).toBeNull();
  }, 60_000);

  it("rejects another admin's change with a reason, and says so when it was decided meanwhile", async () => {
    const server = paymentServer({ active: ACTIVE, proposed: proposal(), history: [] });
    const { callsTo } = renderPage("company", server.handlers);
    fireEvent.click(await screen.findByRole("button", { name: "Reject the proposed change" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject the proposed change" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Reason/)).toBe("Say why the change is rejected.");
    type(/^Reason/, "The account number doesn't match the bank's letter");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    // Another admin withdraws it meanwhile.
    server.state.current = { ...server.state.current, proposed: null };
    fireEvent.click(await within(dialog).findByRole("button", { name: "Reject change" }));
    expect(await within(dialog).findByText(/This change is no longer pending/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Reject change" }) as HTMLButtonElement).disabled).toBe(true);
    expect(callsTo(api.routes.rejectPaymentInstructions)).toHaveLength(1);
  }, 60_000);

  it("withdraws one's own change", async () => {
    const server = paymentServer({ active: ACTIVE, proposed: proposal({ proposedById: USER_ID, proposedBy: "Rachel Ostrowski" }), history: [] });
    const { callsTo } = renderPage("company", server.handlers);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw your proposed change" }));
    const dialog = await screen.findByRole("dialog", { name: "Withdraw your proposed change" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Withdraw change" }));
    expect(await screen.findByText("Your proposed change was withdrawn")).toBeTruthy();
    expect(callsTo(api.routes.withdrawPaymentInstructions)[0]!.body).toEqual({ version: 1 });
    expect(await screen.findByRole("button", { name: "Propose a change to the payment instructions" })).toBeTruthy();
  }, 60_000);

  it("offers an editor and a View-only person no payment write, and says the numbers are masked", async () => {
    for (const role of ["editor", "admin_ro"] as const) {
      renderPage("company", [mock(api.routes.getPaymentInstructions, { ...PAYMENT, proposed: proposal() }), mock(api.routes.listSignatories, { items: [] })], { role });
      expect(await screen.findByText("A change is waiting for confirmation")).toBeTruthy();
      expect(screen.getByText("Account numbers and IBANs are masked except for app admins.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /payment instructions|proposed change|Review and confirm/ })).toBeNull();
      cleanup();
    }
  });
});

describe("signatories", () => {
  const MORGAN: api.OrgSignatory = {
    id: uuid(24, 1), name: "Morgan Vale", title: "Chief Executive Officer", email: null, capabilities: ["options_signatory"], active: true, importedFromPulley: true, version: 1,
  };

  it("lets an app admin add one, checked first, and give an imported one the address its signing links go to", async () => {
    const create = mock(api.routes.createSignatory, { ...MORGAN, id: uuid(24, 2), name: "Casey Officer", title: null, email: "casey.officer@example.test", importedFromPulley: false });
    const patch = mock(api.routes.patchSignatory, { ...MORGAN, email: "morgan.vale@example.test", version: 2 });
    const { callsTo } = renderPage("company", [create, patch, mock(api.routes.getPaymentInstructions, NO_PAYMENT), mock(api.routes.listSignatories, { items: [MORGAN] })], { role: "admin_rw" });
    fireEvent.click(await screen.findByRole("button", { name: "Add signatory" }));
    let dialog = await screen.findByRole("dialog", { name: "Add a signatory" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Name/)).toBe("Enter the signatory's name.");
    expect(errorOf(/^E-mail/)).toBe("Enter the address their signing links go to.");
    type(/^Name/, "Casey Officer");
    type(/^E-mail/, "Casey.Officer@Example.Test");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("e-signing sends the company's signing link to casey.officer@example.test");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add signatory" }));
    expect(await screen.findByText("Casey Officer added as a signatory")).toBeTruthy();
    expect(callsTo(api.routes.createSignatory).map((call) => call.body)).toEqual([{ name: "Casey Officer", email: "casey.officer@example.test" }]);

    fireEvent.click(screen.getByRole("button", { name: "Edit Morgan Vale" }));
    dialog = await screen.findByRole("dialog", { name: "Edit Morgan Vale" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Name/)).toBe("Nothing has changed.");
    type(/^E-mail/, "morgan.vale@example.test");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save signatory" }));
    expect(await screen.findByText("Morgan Vale saved")).toBeTruthy();
    expect(callsTo(api.routes.patchSignatory).map((call) => call.body)).toEqual([{ version: 1, email: "morgan.vale@example.test" }]);
  }, 60_000);

  it("offers only an app admin to add or edit one", async () => {
    renderPage("company", [mock(api.routes.getPaymentInstructions, NO_PAYMENT), mock(api.routes.listSignatories, { items: [MORGAN] })], { role: "editor" });
    expect(await screen.findByRole("table", { name: "Signatories" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add signatory" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Morgan Vale" })).toBeNull();
  });
});

describe("e-signature", () => {
  it("lets an app admin connect Esign: the secret is needed the first time, CONFIRM is typed, and the secret is never shown", async () => {
    const state = { current: NOT_CONNECTED };
    const save = mock(api.routes.saveEsignConnection, () => {
      state.current = CONNECTED;
      return CONNECTED;
    });
    const { callsTo } = renderPage("company", [save, mock(api.routes.getEsignConnection, () => json(state.current)), mock(api.routes.getPaymentInstructions, NO_PAYMENT), mock(api.routes.listSignatories, { items: [] }), mock(api.routes.listEsignTemplates, { esignReady: false, items: [] })], { role: "admin_rw" });
    const card = (await screen.findByRole("heading", { name: "E-signature" })).closest("section, .card") as HTMLElement;
    expect(await within(card).findByText("Not set up")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Connect e-signature" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect e-signature" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Client ID/)).toBe("Enter the client ID.");
    expect(errorOf(/^Client secret/)).toBe("Enter the client secret.");
    const secret = within(dialog).getByLabelText(/^Client secret/) as HTMLInputElement;
    expect([secret.type, secret.autocomplete]).toEqual(["password", "new-password"]);
    const clientId = within(dialog).getByLabelText(/^Client ID/);
    expect(["autocorrect", "autocapitalize", "spellcheck"].map((name) => clientId.getAttribute(name))).toEqual(["off", "none", "false"]);
    type(/^Client ID/, " sa_example ");
    type(/^Client secret/, "cs_synthetic_secret");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    const review = await within(dialog).findByLabelText("Review");
    expect(review.textContent).toContain("through Esign with the client sa_example and the new secret.");
    expect(review.textContent).toContain("a client of another organization, one the platform refuses, or one that can't send envelopes isn't saved");
    const confirm = within(dialog).getByRole("button", { name: "Save connection" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "CONFIRM" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(await screen.findByText("E-signature connection saved — every app admin is told by e-mail")).toBeTruthy();
    expect(callsTo(api.routes.saveEsignConnection).map((call) => call.body)).toEqual([
      { version: 0, clientId: "sa_example", clientSecret: "cs_synthetic_secret", enabled: true, confirmation: "CONFIRM" },
    ]);
    expect(await within(card).findByText("Connected")).toBeTruthy();
    expect(document.body.textContent).not.toContain("cs_synthetic_secret");
  }, 60_000);

  it("keeps the saved secret when left empty, and turns sending off", async () => {
    const save = mock(api.routes.saveEsignConnection, { ...CONNECTED, status: "disabled", enabled: false, version: 2 });
    const { callsTo } = renderPage("company", [save, mock(api.routes.getEsignConnection, CONNECTED), mock(api.routes.getPaymentInstructions, NO_PAYMENT), mock(api.routes.listSignatories, { items: [] }), mock(api.routes.listEsignTemplates, { esignReady: false, items: [] })], { role: "admin_rw" });
    fireEvent.click(await screen.findByRole("button", { name: "Edit the e-signature connection" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the e-signature connection" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(errorOf(/^Client ID/)).toBe("Nothing has changed.");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^On:/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("with the client sa_example, with sending turned off.");
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "CONFIRM" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save connection" }));
    await waitFor(() => expect(callsTo(api.routes.saveEsignConnection)).toHaveLength(1));
    expect(callsTo(api.routes.saveEsignConnection)[0]!.body).toEqual({ version: 1, clientId: "sa_example", enabled: false, confirmation: "CONFIRM" });
  }, 60_000);

  it("says when e-signature stopped, and a test that passes restarts it", async () => {
    const state = { current: { ...CONNECTED, status: "stopped", stopped: { at: Date.UTC(2026, 9, 3, 9), reason: "invalid_client" } } as api.EsignConnection };
    const test = mock(api.routes.testEsignConnection, () => {
      state.current = CONNECTED;
      return CONNECTED;
    });
    const { callsTo } = renderPage("company", [test, mock(api.routes.getEsignConnection, () => json(state.current)), mock(api.routes.getPaymentInstructions, NO_PAYMENT), mock(api.routes.listSignatories, { items: [] }), mock(api.routes.listEsignTemplates, { esignReady: false, items: [] })], { role: "admin_rw" });
    expect(await screen.findByText("E-signature stopped")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Test the e-signature connection" }));
    expect(await screen.findByText("Esign answered: the connection works")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("E-signature stopped")).toBeNull());
    expect(callsTo(api.routes.testEsignConnection)[0]!.headers.get("Idempotency-Key")).toBeTruthy();
  }, 60_000);

  it("can still be changed and tested while the company is frozen, so a leaked secret is replaced without lifting the freeze", async () => {
    const save = mock(api.routes.saveEsignConnection, { ...CONNECTED, version: 2 });
    const test = mock(api.routes.testEsignConnection, CONNECTED);
    const { callsTo } = renderPage("company", [save, test, mock(api.routes.getEsignConnection, CONNECTED), mock(api.routes.getPaymentInstructions, NO_PAYMENT), mock(api.routes.listSignatories, { items: [] }), mock(api.routes.listEsignTemplates, { esignReady: false, items: [] })], { role: "admin_rw", orgOverrides: [{ frozen: "incident" }] });
    const card = (await screen.findByRole("heading", { name: "E-signature" })).closest("section, .card") as HTMLElement;
    expect(await within(card).findByText("Connected")).toBeTruthy();
    // The other settings can't be changed while frozen.
    expect(screen.queryByRole("button", { name: "Edit the company profile" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Test the e-signature connection" }));
    expect(await screen.findByText("Esign answered: the connection works")).toBeTruthy();
    expect(callsTo(api.routes.testEsignConnection)).toHaveLength(1);
    fireEvent.click(within(card).getByRole("button", { name: "Edit the e-signature connection" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the e-signature connection" });
    type(/^Client secret/, "cs_synthetic_replacement");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    await within(dialog).findByLabelText("Review");
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "CONFIRM" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save connection" }));
    await waitFor(() => expect(callsTo(api.routes.saveEsignConnection)).toHaveLength(1));
    expect(callsTo(api.routes.saveEsignConnection)[0]!.body).toMatchObject({ version: 1, clientId: "sa_example", clientSecret: "cs_synthetic_replacement" });
  }, 60_000);

  it("isn't shown to someone who isn't an app admin", async () => {
    const { callsTo } = renderPage("company", companyHandlers(), { role: "editor" });
    const sections = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(sections).queryByRole("link", { name: "E-signature" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "E-signature" })).toBeNull();
    expect(callsTo(api.routes.getEsignConnection)).toEqual([]);
  });
});

const ESIGN = "http://localhost:3001";
const TEMPLATE: api.EsignTemplate = {
  id: uuid(25, 1), name: "Notice of grant", pageCount: 2, editable: true, archivedAt: null, version: 1,
  boxes: [
    { id: "prefill-1", type: "Prefill", party: null, page: 1, required: true, rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.03 }, name: "holder.name", label: "Holder name" },
    { id: "holder-signature-1", type: "Signature", party: "holder", page: 2, required: true, rect: { x: 0.1, y: 0.7, width: 0.3, height: 0.05 } },
    { id: "holder-date-1", type: "Date signed", party: "holder", page: 2, required: true, rect: { x: 0.5, y: 0.7, width: 0.2, height: 0.04 } },
  ],
  summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 0 }, company: { signatures: 0, dates: 0, titles: 0, texts: 0 }, prefill: ["holder.name"] },
  createdAt: Date.UTC(2026, 9, 2, 17), createdBy: "Morgan Ellis", updatedAt: Date.UTC(2026, 9, 2, 17), updatedBy: "Morgan Ellis",
};
const PDF = { id: uuid(10, 7), filename: "Notice of grant.pdf", contentType: "application/pdf" };

function templateHandlers(list: () => api.EsignTemplateList, ...extra: MockHandler[]): MockHandler[] {
  return [
    ...extra,
    mock(api.routes.listEsignTemplates, () => json(list())),
    mock(api.routes.getPaymentInstructions, NO_PAYMENT),
    mock(api.routes.listSignatories, { items: [] }),
    mock(api.routes.getEsignConnection, CONNECTED),
  ];
}

/** A message the framed editor posts, as the browser delivers it. */
function post(data: unknown, options: { origin?: string; source?: Window | null } = {}) {
  const frame = screen.getByTitle("Esign's box editor") as HTMLIFrameElement;
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, origin: options.origin ?? ESIGN, source: options.source === undefined ? frame.contentWindow : options.source }));
  });
}

describe("signing templates", () => {
  it("places a new template's boxes in Esign's framed editor, and keeps them once Esign says it saved", async () => {
    const state = { current: { esignReady: true, items: [] } as api.EsignTemplateList };
    const open = mock(api.routes.openEsignEditor, { sessionId: "edit-1", url: `${ESIGN}/editor/page/edit-1#code=synthetic`, origin: ESIGN, expiresAt: Date.UTC(2026, 9, 3, 19) });
    const create = mock(api.routes.createEsignTemplate, () => {
      state.current = { esignReady: true, items: [TEMPLATE] };
      return TEMPLATE;
    });
    const documents = mock(api.routes.listDocuments, {
      items: [
        { ...documentFixture(), ...PDF },
        { ...documentFixture(), id: uuid(10, 8), filename: "Grants.csv", contentType: "text/csv" },
      ],
      nextCursor: null,
    });
    const { callsTo } = renderPage("company", templateHandlers(() => state.current, open, create, documents), { role: "editor" });
    const card = (await screen.findByRole("heading", { name: "Signing templates" })).closest("section, .card") as HTMLElement;
    expect(await within(card).findByText("No signing templates yet.")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "New template" }));

    const choose = await screen.findByRole("dialog", { name: "New signing template" });
    const select = await within(choose).findByLabelText(/^Document/) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(["Choose a PDF", "Notice of grant.pdf"]);
    fireEvent.click(within(choose).getByRole("button", { name: "Place boxes" }));
    expect(await within(choose).findByText("Choose the document.")).toBeTruthy();
    fireEvent.change(select, { target: { value: PDF.id } });
    fireEvent.click(within(choose).getByRole("button", { name: "Place boxes" }));

    const editor = await screen.findByRole("dialog", { name: "Place the signers' boxes" });
    const frame = await within(editor).findByTitle("Esign's box editor") as HTMLIFrameElement;
    expect([frame.getAttribute("src"), frame.getAttribute("referrerpolicy")]).toEqual([`${ESIGN}/editor/page/edit-1#code=synthetic`, "strict-origin"]);
    expect(callsTo(api.routes.openEsignEditor).map((call) => call.body)).toEqual([{ documentId: PDF.id }]);
    const save = within(editor).getByRole("button", { name: "Save template" }) as HTMLButtonElement;
    // Only Esign's own frame, at Esign's origin, can say the editor is ready.
    post({ type: "esign.editor.ready" }, { origin: "http://localhost:3002" });
    post({ type: "esign.editor.ready" }, { source: window });
    post({ type: "esign.editor.ready" }, { origin: "null" });
    expect(save.disabled).toBe(true);
    post({ type: "esign.editor.ready" });
    post({ type: "esign.editor.features", flags: true });
    expect(save.disabled).toBe(false);

    const posted = vi.spyOn(frame.contentWindow!, "postMessage");
    fireEvent.change(within(editor).getByLabelText(/^Template name/), { target: { value: " " } });
    fireEvent.click(save);
    expect(within(editor).getByRole("alert").textContent).toBe("Name the template.");
    expect(posted).not.toHaveBeenCalled();
    fireEvent.change(within(editor).getByLabelText(/^Template name/), { target: { value: "Notice of grant" } });
    fireEvent.click(save);
    expect(posted).toHaveBeenCalledTimes(1);
    const [message, target] = posted.mock.calls[0]! as [{ type: string; requestId: string; flags?: boolean }, string];
    expect([message.type, message.flags, target]).toEqual(["esign.editor.save", true, ESIGN]);
    expect(message.requestId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(save.textContent).toBe("Saving in Esign…");

    // A save answer for another request, or from elsewhere, keeps nothing; Esign's own does.
    post({ type: "esign.editor.saved", requestId: "another-request" });
    post({ type: "esign.editor.saved", requestId: message.requestId }, { origin: "http://localhost:3002" });
    expect(callsTo(api.routes.createEsignTemplate)).toEqual([]);
    post({ type: "esign.editor.saved", requestId: message.requestId, templateId: "00000000-0000-4000-8000-000000000001" });
    expect(await screen.findByText("Template Notice of grant saved")).toBeTruthy();
    expect(callsTo(api.routes.createEsignTemplate).map((call) => call.body)).toEqual([{ sessionId: "edit-1", name: "Notice of grant" }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const row = (await within(card).findByText("Notice of grant")).closest("tr") as HTMLElement;
    expect(row.textContent).toContain("Holder: 1 signature, 1 date · Company signatory: no boxes · Filled from the grant: Holder name");
  }, 60_000);

  it("shows the editor's refusal of a save, and Cap Table's of the boxes, and lets the person save again", async () => {
    const open = mock(api.routes.openEsignEditor, { sessionId: "edit-1", url: `${ESIGN}/editor/page/edit-1#code=synthetic`, origin: ESIGN, expiresAt: Date.UTC(2026, 9, 3, 19) });
    let answers = 0;
    const patch = mock(api.routes.patchEsignTemplate, () => (++answers === 1
      ? refused([{ code: "ESIGN_BOXES_INVALID", message: "Every box is required: tick Required on each box in the editor" }])
      : { ...TEMPLATE, version: 2 }));
    const { callsTo } = renderPage("company", templateHandlers(() => ({ esignReady: true, items: [TEMPLATE] }), open, patch), { role: "editor" });
    fireEvent.click(await screen.findByRole("button", { name: "Update Notice of grant" }));
    const editor = await screen.findByRole("dialog", { name: "Update Notice of grant" });
    const frame = await within(editor).findByTitle("Esign's box editor") as HTMLIFrameElement;
    expect(callsTo(api.routes.openEsignEditor).map((call) => call.body)).toEqual([{ templateId: TEMPLATE.id }]);
    post({ type: "esign.editor.ready" });
    const posted = vi.spyOn(frame.contentWindow!, "postMessage");
    const save = within(editor).getByRole("button", { name: "Update template" }) as HTMLButtonElement;

    fireEvent.click(save);
    const first = (posted.mock.calls[0]![0] as { requestId: string; flags?: boolean });
    expect(first.flags).toBeUndefined();
    post({ type: "esign.editor.save-error", requestId: first.requestId, message: "Boxes may not overlap" });
    expect(within(editor).getByRole("alert").textContent).toBe("Boxes may not overlap");
    expect(save.disabled).toBe(false);

    fireEvent.click(save);
    const second = (posted.mock.calls[1]![0] as { requestId: string });
    post({ type: "esign.editor.saved", requestId: second.requestId });
    expect(await within(editor).findByText("Every box is required: tick Required on each box in the editor")).toBeTruthy();
    fireEvent.click(save);
    post({ type: "esign.editor.saved", requestId: (posted.mock.calls[2]![0] as { requestId: string }).requestId });
    expect(await screen.findByText("Notice of grant's boxes saved")).toBeTruthy();
    // The same keep, tried again, is the same request: one key for both.
    expect(keysOf(callsTo(api.routes.patchEsignTemplate))).toHaveLength(2);
    expect(new Set(keysOf(callsTo(api.routes.patchEsignTemplate))).size).toBe(1);
    expect(callsTo(api.routes.patchEsignTemplate).map((call) => call.body)).toEqual([
      { version: 1, sessionId: "edit-1" }, { version: 1, sessionId: "edit-1" },
    ]);
  }, 60_000);

  it("says a new template's name is taken, by whom, and replaces that template only when asked", async () => {
    const open = mock(api.routes.openEsignEditor, { sessionId: "edit-1", url: `${ESIGN}/editor/page/edit-1#code=synthetic`, origin: ESIGN, expiresAt: Date.UTC(2026, 9, 3, 19) });
    const create = mock(api.routes.createEsignTemplate, (request: MockRequest) => ((request.body as { replace?: unknown }).replace
      ? { ...TEMPLATE, id: uuid(25, 2) } : refused([{ code: "ESIGN_TEMPLATE_NAME_TAKEN", message: "Another signing template is named Notice of grant: choose another name" }])));
    const documents = mock(api.routes.listDocuments, { items: [{ ...documentFixture(), ...PDF }], nextCursor: null });
    const { callsTo } = renderPage("company", templateHandlers(() => ({ esignReady: true, items: [TEMPLATE] }), open, create, documents), { role: "editor" });
    fireEvent.click(await screen.findByRole("button", { name: "New template" }));
    const choose = await screen.findByRole("dialog", { name: "New signing template" });
    fireEvent.change(await within(choose).findByLabelText(/^Document/), { target: { value: PDF.id } });
    fireEvent.click(within(choose).getByRole("button", { name: "Place boxes" }));
    const editor = await screen.findByRole("dialog", { name: "Place the signers' boxes" });
    const frame = await within(editor).findByTitle("Esign's box editor") as HTMLIFrameElement;
    post({ type: "esign.editor.ready" });
    const posted = vi.spyOn(frame.contentWindow!, "postMessage");
    fireEvent.click(within(editor).getByRole("button", { name: "Save template" }));
    post({ type: "esign.editor.saved", requestId: (posted.mock.calls[0]![0] as { requestId: string }).requestId });

    const naming = await screen.findByRole("dialog", { name: "Save these boxes as a template" });
    expect(naming.textContent).toContain("There is already a template named Notice of grant");
    expect(naming.textContent).toContain("Morgan Ellis last updated it on");
    expect((within(naming).getByLabelText(/^Template name/) as HTMLInputElement).value).toBe("Notice of grant (2)");
    expect(callsTo(api.routes.createEsignTemplate)).toHaveLength(1);
    fireEvent.click(within(naming).getByRole("button", { name: "Replace it" }));
    expect(await screen.findByText("Template Notice of grant saved")).toBeTruthy();
    expect(callsTo(api.routes.createEsignTemplate)[1]!.body).toEqual({ sessionId: "edit-1", name: "Notice of grant", replace: { id: TEMPLATE.id, version: 1 } });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }, 60_000);

  it("asks for another name to restore a template whose name was taken", async () => {
    const old = { ...TEMPLATE, id: uuid(25, 3), archivedAt: Date.UTC(2026, 9, 3), editable: false, version: 2 };
    const patch = mock(api.routes.patchEsignTemplate, (request: MockRequest) => ((request.body as { name?: string }).name
      ? { ...old, name: "Notice of grant (2)", archivedAt: null, version: 3 } : refused([{ code: "ESIGN_TEMPLATE_NAME_TAKEN", message: "Another signing template is named Notice of grant: choose another name" }])));
    const { callsTo } = renderPage("company", templateHandlers(() => ({ esignReady: true, items: [TEMPLATE, old] }), patch), { role: "editor" });
    fireEvent.click(await screen.findByRole("button", { name: "Restore Notice of grant" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore Notice of grant" });
    expect((within(dialog).getByLabelText(/^Template name/) as HTMLInputElement).value).toBe("Notice of grant (2)");
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Notice of grant (2) restored")).toBeTruthy();
    expect(callsTo(api.routes.patchEsignTemplate).map((call) => call.body)).toEqual([{ version: 2, archived: false }, { version: 2, name: "Notice of grant (2)", archived: false }]);
  }, 60_000);

  it("leaves a dialog opened meanwhile alone when a restore needs another name", async () => {
    const old = { ...TEMPLATE, id: uuid(25, 3), archivedAt: Date.UTC(2026, 9, 3), editable: false, version: 2 };
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const patch = mock(api.routes.patchEsignTemplate, async () => {
      await held;
      return refused([{ code: "ESIGN_TEMPLATE_NAME_TAKEN", message: "Another signing template is named Notice of grant: choose another name" }]);
    });
    renderPage("company", templateHandlers(() => ({ esignReady: true, items: [TEMPLATE, old] }), patch), { role: "editor" });
    fireEvent.click(await screen.findByRole("button", { name: "Restore Notice of grant" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename Notice of grant" }));
    await act(async () => { answer(); await held; });
    expect(await screen.findByText("Another signing template is named Notice of grant: choose another name")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Rename Notice of grant" })).toBeTruthy();
  }, 60_000);

  it("renames, archives and restores a template", async () => {
    const state = { current: { esignReady: true, items: [TEMPLATE] } as api.EsignTemplateList };
    const patch = mock(api.routes.patchEsignTemplate, (request: MockRequest) => {
      const body = request.body as { version: number; name?: string; archived?: boolean };
      const current = state.current.items[0]!;
      const next = { ...current, name: body.name ?? current.name, archivedAt: body.archived ? Date.UTC(2026, 9, 3, 9) : null, editable: !body.archived, version: body.version + 1 };
      state.current = { esignReady: true, items: [next] };
      return next;
    });
    const { callsTo } = renderPage("company", templateHandlers(() => state.current, patch), { role: "editor" });
    fireEvent.click(await screen.findByRole("button", { name: "Rename Notice of grant" }));
    const rename = await screen.findByRole("dialog", { name: "Rename Notice of grant" });
    fireEvent.change(within(rename).getByLabelText(/^Template name/), { target: { value: " Notice of grant (2027) " } });
    fireEvent.click(within(rename).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Archive Notice of grant (2027)" }));
    expect(await screen.findByText("Notice of grant (2027) archived")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show archived templates" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore Notice of grant (2027)" }));
    expect(await screen.findByText("Notice of grant (2027) restored")).toBeTruthy();
    expect(callsTo(api.routes.patchEsignTemplate).map((call) => call.body)).toEqual([
      { version: 1, name: "Notice of grant (2027)" }, { version: 2, archived: true }, { version: 3, archived: false },
    ]);
    expect(callsTo(api.routes.listEsignTemplates).some((call) => call.query.get("includeArchived") === "true")).toBe(true);
  }, 60_000);

  it("can't place boxes while e-signature is off, and shows a reader the templates only", async () => {
    renderPage("company", templateHandlers(() => ({ esignReady: false, items: [TEMPLATE] })), { role: "editor" });
    const card = (await screen.findByRole("heading", { name: "Signing templates" })).closest("section, .card") as HTMLElement;
    const add = await within(card).findByRole("button", { name: "New template" }) as HTMLButtonElement;
    expect([add.disabled, add.title]).toEqual([true, "Turn e-signature on first: an app admin connects it under E-signature"]);
    expect((within(card).getByRole("button", { name: "Update Notice of grant" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(card).getByText(/so e-signature must be on/)).toBeTruthy();
  });

  it("shows someone who only views the cap table the templates, with no way to change them", async () => {
    renderPage("company", templateHandlers(() => ({ esignReady: true, items: [TEMPLATE] })), { role: "admin_ro" });
    const card = (await screen.findByRole("heading", { name: "Signing templates" })).closest("section, .card") as HTMLElement;
    expect(await within(card).findByText("Notice of grant")).toBeTruthy();
    expect(within(card).queryByRole("button")).toBeNull();
  });
});

describe("who edits, and the read-only sections", () => {
  it("gives an editor no settings write", async () => {
    renderPage("company", companyHandlers(), { role: "admin_ro" });
    expect(await screen.findByText("View only — owners, admins and editors edit.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
  });

  it("shows no access list, e-mail settings or held e-mails: access is managed in the console", async () => {
    renderPage("company", companyHandlers());
    expect(await screen.findByText("Owners, admins and editors edit; read-only roles view.")).toBeTruthy();
    const sections = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(sections).getAllByRole("link").map((link) => link.textContent)).toEqual(["Company profile", "Signatories", "Holder contact", "Payment instructions", "E-signature", "Signing templates", "Display", "Due items", "Company e-mail domains", "Holder window"]);
  });

  it("shows an editor the payment instructions read-only", async () => {
    renderPage("company", [mock(api.routes.getPaymentInstructions, PAYMENT), mock(api.routes.listSignatories, { items: [] })], { role: "admin_ro" });
    const card = (await screen.findByText("First Example Bank")).closest("section, .card") as HTMLElement;
    expect(within(card).getByText("EX-<grant>-<initials>")).toBeTruthy();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("says when there are no payment instructions yet", async () => {
    renderPage("company", companyHandlers());
    expect(await screen.findByText("No payment instructions are active yet.")).toBeTruthy();
  });
});

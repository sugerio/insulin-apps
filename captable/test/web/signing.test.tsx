import "./setup.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { api } from "#shared";
import { AuthProvider } from "../../src/app/auth/AuthProvider.tsx";
import { routes } from "../../src/app/router.tsx";
import { ORG_ID, dashboard, uuid } from "./support/acme.ts";
import { apiError, mock, mockApi, type MockHandler } from "./support/mockApi.ts";
import { DANIEL, holderMe, overview } from "./support/portal.ts";
import { renderPage } from "./support/render.tsx";

// Signing inside Cap Table: the agreements waiting for the person's signature, Esign's signing page framed on their
// turn, and only that frame's messages, at Esign's origin, count.

// Esign at a loopback origin, as in development (web sources name no other site).
const ESIGN = "http://localhost:3001";
const VIEW_URL = `${ESIGN}/recipient/view#code=one-time-code`;

function task(overrides: Partial<api.SigningTask> = {}): api.SigningTask {
  return {
    signatureRequestId: uuid(70, 1),
    organization: "Acme Robotics, Inc.",
    agreement: "OPT-2",
    documentName: "Notice of grant.pdf",
    party: "holder",
    turn: "yours",
    signBy: "2026-11-20",
    sentAt: Date.UTC(2026, 9, 21, 20),
    ...overrides,
  };
}

const WAITING = task({ signatureRequestId: uuid(70, 2), agreement: "OPT-3", party: "company", turn: "waiting" });

function signing(items: readonly api.SigningTask[] | (() => readonly api.SigningTask[]), view: unknown = { url: VIEW_URL, origin: ESIGN }): MockHandler[] {
  return [
    mock(api.routes.listMySigning, typeof items === "function" ? () => ({ items: items() }) : { items }),
    mock(api.routes.openSigningView, view),
  ];
}

/** Esign's page posting to Cap Table, from `source` at `origin`. */
function post(data: unknown, origin: string, source: MessageEventSource | null) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
  });
}

async function openFrame() {
  fireEvent.click(await screen.findByRole("button", { name: "Review and sign" }));
  const frame = (await screen.findByTitle("Esign's signing page for OPT-2")) as HTMLIFrameElement;
  // The page listens once React has run its effects; Esign's page posts much later.
  await act(async () => {});
  return frame;
}

describe("Signing", () => {
  it("lists the agreements waiting for the person, and whose turn it is", async () => {
    renderPage("/signing", signing([task(), WAITING]));
    const list = await screen.findByRole("list", { name: "Agreements to sign" });
    const items = within(list).getAllByRole("listitem");
    expect(items[0]?.textContent).toContain("OPT-2: Notice of grant.pdf");
    expect(items[0]?.textContent).toContain("From Acme Robotics, Inc., for you to sign, by");
    expect(within(items[0]!).getByRole("button", { name: "Review and sign" })).toBeTruthy();
    expect(items[1]?.textContent).toContain("for you to sign for the company");
    expect(within(items[1]!).queryByRole("button")).toBeNull();
    expect(within(items[1]!).getByText("Someone signs first")).toBeTruthy();
  });

  it("says when nothing waits", async () => {
    renderPage("/signing", signing([]));
    expect(await screen.findByText(/Nothing waits for your signature/)).toBeTruthy();
  });

  it("frames Esign's page on the person's turn, with a new code each time and no Idempotency-Key", async () => {
    const mocks = renderPage("/signing", signing([task()]));
    const frame = await openFrame();
    expect(frame.getAttribute("src")).toBe(VIEW_URL);
    expect(frame.getAttribute("referrerpolicy")).toBe("strict-origin");
    const [call] = mocks.callsTo(api.routes.openSigningView);
    expect(call!.params.id).toBe(uuid(70, 1));
    expect(call!.headers.get("idempotency-key")).toBeNull();
    expect(screen.getByText(/If the signing page stays blank/)).toBeTruthy();
  });

  it("counts only messages from the frame, at Esign's origin", async () => {
    renderPage("/signing", signing([task()]));
    const frame = await openFrame();
    const done = { type: "esign.signing.finished", outcome: "signed" };
    // Another origin, an opaque origin, another window, or a message of another shape: still signing.
    post(done, "http://localhost.attacker.example:3001", frame.contentWindow);
    post(done, "null", frame.contentWindow);
    post(done, ESIGN, window);
    post({ type: "esign.signing.finished", outcome: "maybe" }, ESIGN, frame.contentWindow);
    post("esign.signing.finished", ESIGN, frame.contentWindow);
    expect(screen.getByTitle("Esign's signing page for OPT-2")).toBeTruthy();
    post(done, ESIGN, frame.contentWindow);
    expect(await screen.findByText("You signed OPT-2")).toBeTruthy();
    expect(screen.queryByTitle("Esign's signing page for OPT-2")).toBeNull();
  });

  it("shows the outcome and reads the list again once signed or declined", async () => {
    let items: api.SigningTask[] = [task()];
    const mocks = renderPage("/signing", signing(() => items));
    const frame = await openFrame();
    items = [];
    post({ type: "esign.signing.finished", outcome: "declined" }, ESIGN, frame.contentWindow);
    expect(await screen.findByText("You declined to sign OPT-2")).toBeTruthy();
    expect(await screen.findByText(/Nothing waits for your signature/)).toBeTruthy();
    expect(mocks.callsTo(api.routes.listMySigning)).toHaveLength(2);
    // The heading takes the focus the frame had.
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Signing"));
  });

  it("goes back to the list when the person closes Esign's page, or presses Back", async () => {
    renderPage("/signing", signing([task()]));
    let frame = await openFrame();
    post({ type: "esign.signing.cancel" }, ESIGN, frame.contentWindow);
    expect(await screen.findByRole("button", { name: "Review and sign" })).toBeTruthy();
    expect(screen.queryByText(/You signed/)).toBeNull();
    frame = await openFrame();
    fireEvent.click(screen.getByRole("button", { name: "Back to Signing" }));
    expect(await screen.findByRole("button", { name: "Review and sign" })).toBeTruthy();
  });

  it("says why the page didn't open, and reads the list again", async () => {
    const refusal = apiError(422, "invariant_violation", "Not your turn", {
      violations: [{ code: "ESIGN_NOT_YOUR_TURN", message: "Someone else signs before you." }],
    });
    const mocks = renderPage("/signing", signing([task()], refusal));
    fireEvent.click(await screen.findByRole("button", { name: "Review and sign" }));
    expect(await screen.findByText("Someone else signs before you.")).toBeTruthy();
    expect(screen.getByText("The signing page didn't open")).toBeTruthy();
    await waitFor(() => expect(mocks.callsTo(api.routes.listMySigning)).toHaveLength(2));
  });

  it("says Esign is out of reach in words", async () => {
    renderPage("/signing", signing([task()], apiError(503, "unavailable", "Esign unavailable")));
    fireEvent.click(await screen.findByRole("button", { name: "Review and sign" }));
    expect(await screen.findByText("Can't open the signing page right now; try again in a few minutes.")).toBeTruthy();
  });
});

describe("The signing banner", () => {
  it("shows on the dashboard while an agreement is the person's turn", async () => {
    renderPage("dashboard", [mock(api.routes.getDashboard, dashboard()), ...signing([task(), WAITING])]);
    const banner = await screen.findByText("An agreement waits for your signature");
    const note = banner.closest("[data-kind]") as HTMLElement;
    expect(note?.textContent).toContain("OPT-2, from Acme Robotics, Inc.");
    expect(within(note).getByRole("link", { name: "Review and sign" }).getAttribute("href")).toBe("/signing");
  });

  it("isn't there when nothing is the person's turn", async () => {
    const mocks = renderPage("dashboard", [mock(api.routes.getDashboard, dashboard()), ...signing([WAITING])]);
    await screen.findByText("Needs attention");
    await waitFor(() => expect(mocks.callsTo(api.routes.listMySigning)).toHaveLength(1));
    expect(screen.queryByText(/waits? for your signature/)).toBeNull();
  });

  it("shows on a holder's portfolio, never in an admin's preview of it", async () => {
    const handlers = [mock(api.routes.getPortalOverview, overview([DANIEL])), ...signing([task(), task({ signatureRequestId: uuid(70, 3), agreement: "OPT-4" })])];
    let mocks = mockApi([mock(api.routes.getMe, holderMe([DANIEL], { email: "daniel@acmerobotics.example" })), ...handlers]);
    render(<AuthProvider><RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/portfolio/${ORG_ID}`] })} /></AuthProvider>);
    expect(await screen.findByText("2 agreements wait for your signature")).toBeTruthy();
    expect(screen.getByText("OPT-2, OPT-4")).toBeTruthy();
    cleanup();
    mocks = renderPage(`stakeholders/${DANIEL.stakeholderId}/preview`, [mock(api.routes.previewAsStakeholder, overview([DANIEL])), ...signing([task()])]);
    await screen.findAllByText(DANIEL.securities[0]!.displayId);
    expect(mocks.callsTo(api.routes.listMySigning)).toHaveLength(0);
    expect(screen.queryByText(/waits? for your signature/)).toBeNull();
  });
});

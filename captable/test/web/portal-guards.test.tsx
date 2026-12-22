import "./setup.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { api } from "#shared";
import { AuthProvider } from "../../src/app/auth/AuthProvider.tsx";
import { routes } from "../../src/app/router.tsx";
import { dashboard, ORG_ID, org, VALUATIONS } from "./support/acme.ts";
import { apiError, mock, mockApi, type MockHandler } from "./support/mockApi.ts";
import { COMPANY_RESOURCES, DANIEL, NADIA, OTHER_ORG_ID, PRIVACY_NOTICE, holderMe, howToExercise, overview } from "./support/portal.ts";
import "./support/render.tsx";

type Me = api.MeResponse;

// Routing guards for holders: the server answers /api/me with the access a console role gives here. Holder access (a
// console USER or VIEWER whose e-mail matches a stakeholder) never reaches the company workspace; an admin or editor
// who also holds equity reaches both. A holder whose access has ended, or who asks for another company, gets the
// shell's no-access page.

const PORTFOLIO = `/portfolio/${ORG_ID}`;
const DASHBOARD = `/companies/${ORG_ID}/dashboard`;

function handlers(holdings: readonly api.PortalHolding[]): MockHandler[] {
  return [
    mock(api.routes.getPortalOverview, overview(holdings)),
    mock(api.routes.getHowToExercise, howToExercise()),
    mock(api.routes.listPortalDocuments, COMPANY_RESOURCES),
    mock(api.routes.getOrg, org()),
    mock(api.routes.getDashboard, dashboard()),
    mock(api.routes.listValuations, { items: VALUATIONS }),
  ];
}

function renderAt(path: string, me: Me | (() => Me), extra: MockHandler[] = handlers(typeof me === "function" || me.portal.matches.length ? [NADIA] : [])) {
  const mocks = mockApi([mock(api.routes.getMe, me), ...extra]);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<AuthProvider><RouterProvider router={router} /></AuthProvider>);
  return { router, ...mocks };
}

describe("holder access", () => {
  it.each(["USER", "VIEWER"] as const)("sends a console %s who holds equity from / to the company's portfolio", async (consoleRole) => {
    const { router } = renderAt("/", holderMe([NADIA], { consoleRole }));
    await waitFor(() => expect(router.state.location.pathname).toBe(PORTFOLIO));
    expect(await screen.findByText(/You can exercise 60,000 vested options/)).toBeTruthy();
    expect(screen.getByText(consoleRole === "USER" ? "User" : "Viewer")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Portfolio", "How to exercise", "Documents", "Tax forms", "Docs"]);
    expect(within(nav).getByRole("link", { name: "Portfolio" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(screen.queryByRole("button", { name: /New/ })).toBeNull();
  });

  it("sends a holder who opens a company URL to the no-access page", async () => {
    const { router, callsTo } = renderAt(DASHBOARD, holderMe([NADIA]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
    expect(await screen.findByRole("heading", { name: "No access" })).toBeTruthy();
    expect(callsTo(api.routes.getDashboard)).toHaveLength(0);
  });

  it("follows the server's access, never the console role alone", async () => {
    const odd = holderMe([NADIA], { consoleRole: "ADMIN" });
    const { router, callsTo } = renderAt(DASHBOARD, odd);
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
    expect(callsTo(api.routes.getOrg)).toHaveLength(0);
    const home = renderAt("/", odd);
    await waitFor(() => expect(home.router.state.location.pathname).toBe(PORTFOLIO));
  });
});

describe("admins and editors who hold equity", () => {
  it("offers My portfolio beside the workspace, and the portfolio's pages inside it", async () => {
    const adminHolder = holderMe([DANIEL], { email: "daniel@acmerobotics.example", access: "admin_ro" });
    const { router } = renderAt("/", adminHolder, handlers([DANIEL]));
    await waitFor(() => expect(router.state.location.pathname).toBe(DASHBOARD));
    const nav = await screen.findByRole("navigation", { name: "Primary" });
    expect(within(nav).getByText("Essentials")).toBeTruthy();
    expect(within(nav).getByText("My equity")).toBeTruthy();
    // One link in the workspace, not the portfolio's three: its Documents would sit beside the company's.
    expect(within(nav).queryByRole("link", { name: "How to exercise" })).toBeNull();
    fireEvent.click(within(nav).getByRole("link", { name: "My portfolio" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(PORTFOLIO));
    const inside = await screen.findByRole("navigation", { name: "Primary" });
    expect(within(inside).getByRole("link", { name: "How to exercise" }).getAttribute("href")).toBe(`${PORTFOLIO}/how-to-exercise`);
    expect(within(inside).getByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(within(inside).queryByRole("link", { name: "My portfolio" })).toBeNull();
  });

  it("offers no portfolio to an admin whose e-mail matches no stakeholder", async () => {
    const admin = holderMe([], { email: "morgan@acmerobotics.example", access: "admin_rw" });
    const { router } = renderAt(PORTFOLIO, admin, handlers([]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
  });
});

describe("the holder view switched off", () => {
  it("says so instead of No access", async () => {
    const { router } = renderAt(PORTFOLIO, holderMe([], { email: "nadia.ps@mailbox.example", holderViewOff: true }), handlers([]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
    expect(await screen.findByRole("heading", { name: "The holder view is off" })).toBeTruthy();
    expect(screen.getByText(/has turned off the holder view for now/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "No access" })).toBeNull();
  });
});

describe("a holder's first visit", () => {
  it("shows the company's privacy notice once, and records the visit once", async () => {
    const visit = mock(api.routes.recordPortalVisit, { firstVisit: true, privacyNotice: PRIVACY_NOTICE });
    const { router, callsTo } = renderAt(PORTFOLIO, holderMe([NADIA]), [...handlers([NADIA]), visit]);
    const dialog = await screen.findByRole("dialog", { name: "Before you start" });
    expect(within(dialog).getByRole("button", { name: "Read the privacy notice" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await router.navigate(`${PORTFOLIO}/documents`);
    await screen.findByRole("heading", { name: "Documents", level: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(callsTo(api.routes.recordPortalVisit)).toHaveLength(1);
  });

  it("shows nothing on a later visit", async () => {
    const visit = mock(api.routes.recordPortalVisit, { firstVisit: false, privacyNotice: null });
    const { callsTo } = renderAt(PORTFOLIO, holderMe([NADIA]), [...handlers([NADIA]), visit]);
    await waitFor(() => expect(callsTo(api.routes.recordPortalVisit)).toHaveLength(1));
    await screen.findByRole("navigation", { name: "Primary" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("holders whose access has ended", () => {
  it("sends a holder with no open access to the no-access page", async () => {
    const ended = holderMe([], { email: "marcus.oyelaran@kensington.example", name: "Marcus Oyelaran" });
    const { router, callsTo } = renderAt(PORTFOLIO, ended, handlers([]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
    expect(await screen.findByText("You don't have access to this page.")).toBeTruthy();
    // The page names the console account the app sees: what the equity team needs to connect it to a record.
    expect(screen.getByText("marcus.oyelaran@kensington.example")).toBeTruthy();
    expect(screen.queryByText(/sign out/i)).toBeNull();
    expect(callsTo(api.routes.getPortalOverview)).toHaveLength(0);
  });

  /** /api/me as the server answers it before and after the holder's access ends mid-session. */
  function accessEndsAfterFirstRead(): () => Me {
    let reads = 0;
    return () => (++reads === 1 ? holderMe([NADIA]) : holderMe([]));
  }

  it("goes to the no-access page when the portal stops serving the holder mid-session (404, and /api/me agrees)", async () => {
    const extra = [...handlers([NADIA]).filter((handler) => handler.route !== api.routes.getPortalOverview), mock(api.routes.getPortalOverview, () => apiError(404, "not_found", "Not found"))];
    const { router, callsTo } = renderAt(PORTFOLIO, accessEndsAfterFirstRead(), extra);
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
    expect(await screen.findByRole("heading", { name: "No access" })).toBeTruthy();
    expect(callsTo(api.routes.getMe)).toHaveLength(2);
  });

  it("goes to the no-access page when a company's page answers 404 and /api/me no longer lists the company", async () => {
    const extra = [...handlers([NADIA]).filter((handler) => handler.route !== api.routes.listPortalDocuments), mock(api.routes.listPortalDocuments, () => apiError(404, "not_found", "Not found"))];
    const { router } = renderAt(`${PORTFOLIO}/documents`, accessEndsAfterFirstRead(), extra);
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
  });

  it("refuses another company's portfolio", async () => {
    const { router, callsTo } = renderAt(`/portfolio/${OTHER_ORG_ID}`, holderMe([NADIA]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/no-access"));
    expect(callsTo(api.routes.getPortalOverview)).toHaveLength(0);
  });
});

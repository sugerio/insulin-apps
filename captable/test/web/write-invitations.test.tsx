import "./setup.ts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "#shared";
import { IDS, STAKEHOLDERS, stakeholderList, uuid } from "./support/acme.ts";
import { keysOf, realCalls } from "./support/flows.ts";
import { apiError, mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { APEX, platformAccount } from "./support/platform.ts";
import { ECHO, STAKEHOLDER_DETAILS } from "./support/securities.ts";
import { renderPage } from "./support/render.tsx";

// The Stakeholders list's Access column and "Invite to Cap Table": the admin picks holders, Cap Table records the
// invitation, then lists the addresses to invite on the platform's People page, which sends the e-mail.

const INVITED_AT = Date.UTC(2026, 9, 12, 18);
const LIST = stakeholderList([
  { ...STAKEHOLDERS.freya, access: { state: "signed_in", invitedAt: INVITED_AT, signInLostAt: null } },
  { ...STAKEHOLDERS.daniel, access: { state: "invited", invitedAt: INVITED_AT, signInLostAt: null } },
  STAKEHOLDERS.mateo,
  STAKEHOLDERS.nadia,
  STAKEHOLDERS.rafael,
  { ...STAKEHOLDERS.northgate, access: { state: "no_sign_in_email", invitedAt: null, signInLostAt: null } },
  STAKEHOLDERS.marcus,
]);
const NOTICE_SET = { ...api.DEFAULT_ORG_SETTINGS.portal, privacyNoticeDocumentId: uuid(6, 1) };

function invitations(request: MockRequest): api.StakeholderInvitations {
  const ids = (request.body as api.InviteStakeholdersRequest).stakeholderIds;
  const all = Object.values(STAKEHOLDERS);
  return {
    invitedAt: INVITED_AT,
    invited: ids.map((id) => {
      const holder = all.find((item) => item.id === id)!;
      return { stakeholderId: id, displayName: holder.displayName, emails: holder.emails.map((email) => email.email) };
    }),
    skipped: [{ stakeholderId: IDS.northgate, displayName: STAKEHOLDERS.northgate.displayName, reason: "no_sign_in_email" }],
  };
}

function handlers(...extra: MockHandler[]): MockHandler[] {
  const routes = new Set(extra.map((handler) => handler.route));
  return [
    mock(api.routes.listStakeholders, LIST),
    mock(api.routes.getStakeholder, (request: MockRequest) => STAKEHOLDER_DETAILS[request.params.id!] ?? apiError(404, "not_found", "Not found")),
    mock(api.routes.getStakeholderHoldings, { ...ECHO, items: [] }),
    mock(api.routes.listVestingTerms, { items: [] }),
    mock(api.routes.listDocuments, { items: [], nextCursor: null }),
    mock(api.routes.listOrgAudit, { items: [], nextCursor: null }),
  ].filter((handler) => !routes.has(handler.route)).concat(extra);
}

function row(name: string): HTMLElement {
  return screen.getAllByRole("row").find((item) => within(item).queryByText(name) !== null)!;
}

async function openInvite() {
  fireEvent.click(await screen.findByRole("button", { name: "Actions" }));
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Invite to Cap Table" }));
  return screen.findByRole("dialog", { name: "Invite to Cap Table" });
}

const checkbox = (dialog: HTMLElement, name: string | RegExp) => within(dialog).getByRole("checkbox", { name });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Access column", () => {
  it("shows whether each holder uses Cap Table, and filters by it", async () => {
    renderPage("stakeholders", handlers(), { role: "admin_rw" });
    await screen.findByRole("table", { name: "Stakeholders" });
    expect(row("Freya Lindqvist").textContent).toContain("Signed in");
    expect(row("Daniel Achterberg").textContent).toContain("Invited");
    expect(row("Daniel Achterberg").textContent).toContain("Oct 12, 2026");
    expect(row("Mateo Villalobos").textContent).toContain("Not invited");
    expect(row("Rafael Duarte").textContent).toContain("Closed");
    expect(row("Northgate Ventures Fund II, L.P.").textContent).toContain("No sign-in address");
  }, 60_000);

  it("says when a holder's only sign-in left, and filters to them", async () => {
    const leftAt = Date.UTC(2026, 9, 20, 12);
    const lost = { state: "not_invited" as const, invitedAt: null, signInLostAt: leftAt };
    renderPage("stakeholders", handlers(mock(api.routes.listStakeholders, stakeholderList([STAKEHOLDERS.freya, { ...STAKEHOLDERS.mateo, access: lost }]))), { role: "admin_rw" });
    const table = await screen.findByRole("table", { name: "Stakeholders" });
    expect(row("Mateo Villalobos").textContent).toContain("Sign-in left Oct 20, 2026");
    expect(row("Freya Lindqvist").textContent).not.toContain("Sign-in left");
    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Sign-in left" }), { target: { value: "yes" } });
    expect(within(table).getAllByRole("row").filter((item) => within(item).queryByText("Freya Lindqvist") !== null)).toEqual([]);
    expect(within(table).getByText("Mateo Villalobos")).toBeTruthy();
    cleanup();
    renderPage(`stakeholders/${IDS.mateo}`, handlers(mock(api.routes.getStakeholder, { ...STAKEHOLDER_DETAILS[IDS.mateo]!, access: lost })), { role: "admin_rw" });
    expect((await screen.findByText("Cap Table access")).parentElement?.textContent).toContain("Not invited · their sign-in left Oct 20, 2026");
  }, 60_000);

  it("says when holder mail is on hold", async () => {
    renderPage("stakeholders", handlers(), { role: "admin_rw" });
    expect((await screen.findByText("Holder mail is on hold")).closest("[data-kind]")?.textContent).toContain("until an app admin releases or discards them");
    cleanup();
    renderPage("stakeholders", handlers(), { role: "admin_rw", orgOverrides: [{}, { notifications: { hold: false } }] });
    await screen.findByRole("table", { name: "Stakeholders" });
    expect(screen.queryByText("Holder mail is on hold")).toBeNull();
  }, 60_000);
});

describe("invite to Cap Table", () => {
  it("records the holders picked, then lists their addresses to invite on the platform's People page", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const invite = mock(api.routes.inviteStakeholders, invitations);
    const { callsTo } = renderPage("stakeholders", handlers(invite), { role: "admin_rw", platform: platformAccount() });
    const dialog = await openInvite();
    // Those never invited are picked; one invited before is offered with the date; the rest aren't offered.
    expect((checkbox(dialog, /Mateo Villalobos/) as HTMLButtonElement).getAttribute("aria-checked")).toBe("true");
    expect((checkbox(dialog, /Daniel Achterberg/) as HTMLButtonElement).getAttribute("aria-checked")).toBe("false");
    expect(within(dialog).getByText(/invited Oct 12, 2026/)).toBeTruthy();
    for (const name of ["Freya Lindqvist", "Rafael Duarte", "Northgate Ventures Fund II, L.P."]) expect(within(dialog).queryByText(name)).toBeNull();
    expect(within(dialog).getByText("No privacy notice is set")).toBeTruthy();

    fireEvent.click(checkbox(dialog, /Marcus Oyelaran/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Record that 2 holders are being invited.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Record the invitation" }));

    const result = await screen.findByRole("dialog", { name: "Invite them on the platform" });
    expect(realCalls(callsTo(api.routes.inviteStakeholders)).map((call) => call.body)).toEqual([{ stakeholderIds: [IDS.mateo, IDS.nadia] }]);
    expect(keysOf(callsTo(api.routes.inviteStakeholders))).toHaveLength(1);
    const addresses = "mateo.villalobos@mailbox.example\nmateo@acmerobotics.example\nnadia.ps@mailbox.example";
    expect(within(result).getByText((_, element) => element?.tagName === "PRE" && element.textContent === addresses)).toBeTruthy();
    // The platform's account arrives on its own request; until then the dialog names the page without a link.
    expect((await within(result).findByRole("link", { name: "People page" })).getAttribute("href")).toBe(`${APEX}/apps/captable/settings/users`);
    expect(result.textContent).toContain("Northgate Ventures Fund II, L.P.: no address on the record can sign in");
    fireEvent.click(within(result).getByRole("button", { name: "Copy addresses" }));
    expect(await within(result).findByText("Copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(addresses);
    // The list is read again, for the new Access column.
    await waitFor(() => expect(callsTo(api.routes.listStakeholders).length).toBeGreaterThan(1));
  }, 60_000);

  it("says when copying fails, and asks for at least one holder", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    const invite = mock(api.routes.inviteStakeholders, invitations);
    const { callsTo } = renderPage("stakeholders", handlers(invite), {
      role: "admin_rw", orgOverrides: [{}, { portal: NOTICE_SET, holderView: { off: true } }],
    });
    const dialog = await openInvite();
    expect(within(dialog).queryByText("No privacy notice is set")).toBeNull();
    expect(within(dialog).getByText("The holder view is off")).toBeTruthy();
    for (const name of [/Mateo Villalobos/, /Nadia Pereira-Stone/, /Marcus Oyelaran/]) fireEvent.click(checkbox(dialog, name));
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Pick at least one holder.");
    expect(callsTo(api.routes.inviteStakeholders)).toHaveLength(0);

    fireEvent.click(checkbox(dialog, /Nadia Pereira-Stone/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Record the invitation" }));
    const result = await screen.findByRole("dialog", { name: "Invite them on the platform" });
    expect(result.textContent).toContain("People page (Cap Table's settings on the platform)");
    fireEvent.click(within(result).getByRole("button", { name: "Copy address" }));
    expect(await within(result).findByText("Copy failed: select the addresses and copy them")).toBeTruthy();
  }, 60_000);

  it("is offered only to those who record changes, and never on the admin's own record", async () => {
    renderPage("stakeholders", handlers(), { role: "admin_ro" });
    await screen.findByRole("table", { name: "Stakeholders" });
    expect(screen.queryByRole("menuitem", { name: "Invite to Cap Table" })).toBeNull();
    const actions = screen.queryByRole("button", { name: "Actions" });
    if (actions) {
      fireEvent.click(actions);
      expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Invite to Cap Table" })).toBeNull();
    }
    cleanup();
    renderPage("stakeholders", handlers(), { role: "admin_rw", ownStakeholderId: IDS.mateo });
    const dialog = await openInvite();
    expect(within(dialog).queryByText(/Mateo Villalobos/)).toBeNull();
    expect(checkbox(dialog, /Nadia Pereira-Stone/)).toBeTruthy();
  }, 60_000);

  it("invites one holder from their page, and not one whose view is closed", async () => {
    const invite = mock(api.routes.inviteStakeholders, invitations);
    const { callsTo } = renderPage(`stakeholders/${IDS.nadia}`, handlers(invite), { role: "admin_rw" });
    expect(await screen.findByText("Cap Table access")).toBeTruthy();
    const dialog = await openInvite();
    expect(checkbox(dialog, /Nadia Pereira-Stone/).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Record the invitation" }));
    expect(await screen.findByRole("dialog", { name: "Invite them on the platform" })).toBeTruthy();
    expect(realCalls(callsTo(api.routes.inviteStakeholders)).map((call) => call.body)).toEqual([{ stakeholderIds: [IDS.nadia] }]);
    cleanup();
    renderPage(`stakeholders/${IDS.rafael}`, handlers(), { role: "admin_rw" });
    fireEvent.click(await screen.findByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Invite to Cap Table" })).toBeNull();
  }, 60_000);
});

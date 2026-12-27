import "./setup.ts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OWNER, VIEWER } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The shell's navigation (DESIGN.md §3.2): Taxi's sections in level 1 (Returns, Profile), then Docs and Settings, whose
// level 2 lists the manifest's settings items (Sharing) and then the platform's settings pages that /__insulin/me gives
// a personal app (Integrations, API access, Connect AI; none yet in production). Settings links to level 2's first
// entry, and level 2 shows on its pages. Each level collapses to its icons, and this browser remembers it. On a narrow
// screen, the menu's sheet holds both levels stacked.

const APEX = "http://insulinapps.localhost:8787";
const stored = () => JSON.parse(window.localStorage.getItem("insulin-nav") ?? "null") as unknown;
const shell = () => document.querySelector<HTMLElement>("[data-insulin-shell]")!;
const primary = () => screen.getByRole("navigation", { name: "Primary" });
const settingsLink = () => within(primary()).getByRole("link", { name: "Settings" });
const linksIn = (nav: HTMLElement) => within(nav).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

/** `/__insulin/me` for a person signed in to Insulin Apps, as the gateway gives it to a personal app: no organization's say. */
function account(settings: Record<string, string | null> = {}) {
  return {
    user: { name: OWNER.name, email: OWNER.email },
    organization: null,
    organizations: [],
    apex: APEX,
    settings: { users: null, integrations: null, api: null, connectAi: null, ...settings },
    links: { members: null, integrations: null, api: null, connectAi: null, organizations: `${APEX}/`, account: `${APEX}/account`, apps: `${APEX}/` },
  };
}

/** Waits until the shell has read /__insulin/me: the person's menu then offers Sign out. */
async function platformRead() {
  fireEvent.keyDown(await screen.findByRole("button", { name: /, (Owner|Admin|Editor|Viewer)$/ }), { key: "Enter" });
  await screen.findByRole("menuitem", { name: "Sign out" });
  fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}

/** A screen this wide: `innerWidth`, and the media queries on width answered for it. */
function screenWidth(px: number) {
  vi.stubGlobal("innerWidth", px);
  vi.stubGlobal("matchMedia", (query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    return {
      matches: max ? px <= Number(max[1]) : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList;
  });
}

describe("the navigation", () => {
  it("has Returns and Profile, then Docs and Settings, whose link opens Sharing in level 2", async () => {
    const { router } = await renderApp("/returns");
    await screen.findByRole("navigation", { name: "Primary" });
    expect(within(primary()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Returns", "Profile", "Docs", "Settings"]);
    expect(within(primary()).queryByRole("link", { name: "Sharing" })).toBeNull();
    // Settings goes to level 2's first entry, never to a page of its own (the gateway keeps /settings/*).
    expect(settingsLink().getAttribute("href")).toBe("/sharing");
    expect(settingsLink().hasAttribute("aria-current")).toBe(false);
    expect(settingsLink().getAttribute("aria-expanded")).toBe("false");
    expect(settingsLink().getAttribute("aria-controls")).toBe("insulin-nav-section");
    expect(settingsLink().querySelector("svg")).not.toBeNull();
    expect(screen.queryByRole("navigation", { name: "Section" })).toBeNull();
    // The column Settings controls is there, hidden until a settings page opens.
    expect(document.getElementById("insulin-nav-section")?.hidden).toBe(true);

    fireEvent.click(settingsLink());
    await waitFor(() => expect(router.state.location.pathname).toBe("/sharing"));
    const section = await screen.findByRole("navigation", { name: "Section" });
    expect(linksIn(section)).toEqual([["Sharing", "/sharing"]]);
    expect(within(section).getByRole("link", { name: "Sharing" }).getAttribute("aria-current")).toBe("page");
    expect(settingsLink().getAttribute("aria-expanded")).toBe("true");
  });

  it("selects Settings › Sharing when /sharing is opened directly", async () => {
    await renderApp("/sharing");
    expect(await screen.findByRole("heading", { level: 1, name: "Sharing" })).toBeTruthy();
    // Level 1: Settings holds the page; level 2, headed Settings: Sharing is the page.
    expect(settingsLink().getAttribute("aria-current")).toBe("true");
    for (const name of ["Returns", "Profile", "Docs"]) expect(within(primary()).getByRole("link", { name }).hasAttribute("aria-current")).toBe(false);
    const level2 = document.getElementById("insulin-nav-section")!;
    expect(within(level2).getByRole("heading", { level: 2, name: "Settings" })).toBeTruthy();
    const section = within(level2).getByRole("navigation", { name: "Section" });
    expect(within(section).getByRole("link", { name: "Sharing" }).getAttribute("aria-current")).toBe("page");
    // The breadcrumb: Settings, a section with no page of its own, then Sharing, the page.
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    const items = Array.from(crumbs.querySelectorAll("[data-slot=breadcrumb-item]"), (item) => item.textContent);
    expect(items).toEqual(["Settings", "Sharing"]);
    expect(within(crumbs).queryAllByRole("link").map((link) => link.textContent)).toEqual(["Sharing"]);
    expect(within(crumbs).getByText("Settings").getAttribute("aria-current")).toBeNull();
    expect(within(crumbs).getByText("Sharing").getAttribute("aria-current")).toBe("page");
  });

  it("keeps Sharing in the profile menu, to the same page", async () => {
    await renderApp("/returns");
    fireEvent.keyDown(await screen.findByRole("button", { name: /^Profile: / }), { key: "Enter" });
    expect((await screen.findByRole("menuitem", { name: "Sharing" })).getAttribute("href")).toBe("/sharing");
  });

  it("is used from the keyboard: every entry of both levels is a link or a button, in reading order", async () => {
    await renderApp("/sharing");
    await screen.findByRole("navigation", { name: "Section" });
    const docs = within(primary()).getByRole("link", { name: "Docs" });
    // Docs, then Settings, in level 1; then level 2's header and entries.
    expect(docs.compareDocumentPosition(settingsLink()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const level2 = document.getElementById("insulin-nav-section")!;
    expect(primary().compareDocumentPosition(level2) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const toggle = within(level2).getByRole("button", { name: "Collapse Settings" });
    for (const entry of [settingsLink(), ...within(level2).getAllByRole("link")]) {
      expect(entry.tagName).toBe("A");
      expect(entry.getAttribute("href")).toBeTruthy();
      expect(entry.tabIndex).toBe(0);
    }
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-controls")).toBe("insulin-nav-section");
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
  });

  it("collapses level 1 to its icons, with Docs and Settings named by their tooltips, and remembers it", async () => {
    await renderApp("/returns");
    fireEvent.click(await screen.findByRole("button", { name: "Collapse navigation" }));
    expect(stored()).toEqual({ l1: "collapsed", l2: "expanded" });
    for (const name of ["Returns", "Profile", "Docs", "Settings"]) {
      const link = within(primary()).getByRole("link", { name });
      expect(link.getAttribute("title")).toBe(name);
      expect(link.getAttribute("aria-label")).toBe(name);
    }
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(stored()).toEqual({ l1: "expanded", l2: "expanded" });
    expect(settingsLink().hasAttribute("title")).toBe(false);
  });

  it("collapses level 2 on its own, with its entries named by their tooltips, and remembers it in this browser", async () => {
    await renderApp("/sharing");
    const level2 = () => document.getElementById("insulin-nav-section")!;
    await screen.findByRole("navigation", { name: "Section" });
    fireEvent.click(within(level2()).getByRole("button", { name: "Collapse Settings" }));
    expect(stored()).toEqual({ l1: "expanded", l2: "collapsed" });
    expect(shell().dataset.l2).toBe("collapsed");
    const sharing = within(level2()).getByRole("link", { name: "Sharing" });
    expect(sharing.getAttribute("title")).toBe("Sharing");
    expect(within(level2()).getByRole("button", { name: "Expand Settings" }).getAttribute("aria-expanded")).toBe("false");
    // Level 1 stays as it was.
    expect(shell().dataset.l1).toBe("expanded");

    cleanup();
    await renderApp("/sharing");
    await screen.findByRole("navigation", { name: "Section" });
    expect(shell().dataset.l2).toBe("collapsed");
    fireEvent.click(within(level2()).getByRole("button", { name: "Expand Settings" }));
    expect(stored()).toEqual({ l1: "expanded", l2: "expanded" });
    expect(within(level2()).getByRole("link", { name: "Sharing" }).hasAttribute("title")).toBe(false);
  });
});

describe("Settings' level 2 and the platform's pages", () => {
  it("lists Sharing alone when the gateway gives no settings page, as for a personal app today", async () => {
    await renderApp("/sharing", { platform: account() });
    await platformRead();
    expect(linksIn(await screen.findByRole("navigation", { name: "Section" }))).toEqual([["Sharing", "/sharing"]]);
  });

  it("lists Sharing, then the pages the gateway gives, in level 2's order, and never People or a link that isn't one", async () => {
    await renderApp("/sharing", {
      platform: account({
        // A personal app has no People: drawn even if given.
        users: `${APEX}/apps/taxi/settings/users`,
        integrations: "javascript:alert(1)",
        connectAi: `${APEX}/apps/taxi/settings/connect-ai`,
        api: `${APEX}/apps/taxi/settings/api`,
      }),
    });
    const section = await screen.findByRole("navigation", { name: "Section" });
    await waitFor(() => expect(within(section).getAllByRole("link")).toHaveLength(3));
    expect(linksIn(section)).toEqual([
      ["Sharing", "/sharing"],
      ["API access", `${APEX}/apps/taxi/settings/api`],
      ["Connect AI", `${APEX}/apps/taxi/settings/connect-ai`],
    ]);
    // Settings still goes to level 2's first entry.
    expect(settingsLink().getAttribute("href")).toBe("/sharing");
  });

  it("reads the pages the gateway gives a share's Viewer too: Settings is the same for every role on a profile", async () => {
    await renderApp("/sharing", { as: VIEWER, platform: account({ integrations: `${APEX}/apps/taxi/settings/integrations` }) });
    const section = await screen.findByRole("navigation", { name: "Section" });
    await waitFor(() => expect(within(section).getAllByRole("link")).toHaveLength(2));
    expect(linksIn(section)).toEqual([["Sharing", "/sharing"], ["Integrations", `${APEX}/apps/taxi/settings/integrations`]]);
  });
});

describe("the narrow-screen layout", () => {
  it("below 768px, holds both levels stacked in the menu's sheet on a settings page", async () => {
    screenWidth(500);
    await renderApp("/sharing");
    const button = await screen.findByRole("button", { name: "Open navigation" });
    expect(button.getAttribute("aria-controls")).toBe("insulin-nav");
    fireEvent.click(button);
    const menu = await screen.findByRole("dialog");
    const top = within(menu).getByRole("navigation", { name: "Primary" });
    const section = within(menu).getByRole("navigation", { name: "Section" });
    expect(top.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(section).getByRole("link", { name: "Sharing" }).getAttribute("aria-current")).toBe("page");
    expect(within(top).getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe("true");
    // Level 2's column isn't drawn beside the page as well: only in the sheet.
    expect(document.querySelectorAll("#insulin-nav-section")).toHaveLength(1);
    expect(menu.contains(document.getElementById("insulin-nav-section"))).toBe(true);
    expect(within(menu).queryByRole("button", { name: "Collapse Settings" })).toBeNull();
  });

  it("below 768px, opens Sharing from Settings in the sheet, and closes the sheet", async () => {
    screenWidth(500);
    const { router } = await renderApp("/returns");
    fireEvent.click(await screen.findByRole("button", { name: "Open navigation" }));
    const menu = await screen.findByRole("dialog");
    expect(within(menu).queryByRole("navigation", { name: "Section" })).toBeNull();
    // The column Settings controls is in the sheet, hidden until a settings page opens.
    const settings = within(menu).getByRole("link", { name: "Settings" });
    expect(settings.getAttribute("aria-expanded")).toBe("false");
    const controlled = document.getElementById(settings.getAttribute("aria-controls")!);
    expect(controlled && menu.contains(controlled)).toBe(true);
    expect(controlled!.hidden).toBe(true);
    fireEvent.click(settings);
    await waitFor(() => expect(router.state.location.pathname).toBe("/sharing"));
    await waitFor(() => expect(shell().dataset.menu).toBe("closed"));
    expect(await screen.findByRole("heading", { level: 1, name: "Sharing" })).toBeTruthy();
  });
});

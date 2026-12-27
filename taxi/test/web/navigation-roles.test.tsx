import "./setup.ts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OWNER, VIEWER } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// No empty Settings (DESIGN.md §3.2): Settings is drawn only when level 2 has an entry for this person once their role
// has filtered it, and links to its first entry. Taxi's own manifest gives every role Sharing, so this file's manifest
// gives its settings item to admins only: a Viewer then has no settings item of their own.

vi.mock("../../src/app/lib/navigation.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/app/lib/navigation.ts")>();
  return {
    ...actual,
    NAVIGATION: actual.navigationSchema.parse([
      { key: "returns", label: "Returns", icon: "file-text", path: "/returns", group: "Taxi" },
      { key: "profile", label: "Profile", icon: "users", path: "/profile", group: "Taxi" },
      { key: "sharing", label: "Sharing", icon: "send", path: "/sharing", role: "ADMIN", section: "settings" },
    ]),
  };
});

const APEX = "http://insulinapps.localhost:8787";
const primary = () => screen.getByRole("navigation", { name: "Primary" });
const account = (connectAi: string | null) => ({
  user: { name: VIEWER.name, email: VIEWER.email },
  organization: null,
  organizations: [],
  apex: APEX,
  settings: { users: null, integrations: null, api: null, connectAi },
  links: { members: null, integrations: null, api: null, connectAi: null, organizations: `${APEX}/`, account: `${APEX}/account`, apps: `${APEX}/` },
});

describe("Settings for a role that sees no settings item", () => {
  it("isn't drawn when the gateway gives no settings page either", async () => {
    await renderApp("/returns", { as: VIEWER, platform: account(null) });
    await screen.findByRole("navigation", { name: "Primary" });
    expect(within(primary()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Returns", "Profile", "Docs"]);
    expect(within(primary()).queryByRole("link", { name: "Settings" })).toBeNull();
    expect(document.getElementById("insulin-nav-section")).toBeNull();
  });

  it("isn't drawn on a page that would be a settings item's, and nothing there is current", async () => {
    await renderApp("/sharing", { as: VIEWER });
    expect(await screen.findByRole("heading", { level: 1, name: "Sharing" })).toBeTruthy();
    expect(within(primary()).queryByRole("link", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Section" })).toBeNull();
    expect(primary().querySelector("[aria-current]")).toBeNull();
  });

  it("links to the gateway's page when that is level 2's first entry", async () => {
    await renderApp("/returns", { as: VIEWER, platform: account(`${APEX}/apps/taxi/settings/connect-ai`) });
    const settings = await waitFor(() => within(primary()).getByRole("link", { name: "Settings" }));
    expect(settings.getAttribute("href")).toBe(`${APEX}/apps/taxi/settings/connect-ai`);
    expect(within(primary()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Returns", "Profile", "Docs", "Settings"]);
  });

  it("is drawn, to the settings item, for the role that sees it", async () => {
    await renderApp("/returns", { as: OWNER });
    await screen.findByRole("navigation", { name: "Primary" });
    expect(within(primary()).getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/sharing");
  });
});

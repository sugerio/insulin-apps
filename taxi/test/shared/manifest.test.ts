import { describe, expect, it } from "vitest";
import packageJson from "../../package.json";
import { rolePermissions } from "#shared";
import { APP_ROLES, NAVIGATION, matchNavigation, navigationFor, settingsNavigation, visibleNavigation } from "../../src/app/lib/navigation.ts";

describe("the package.json manifest", () => {
  it("is a personal app: no organization's custom roles, API clients or limits, and AI reading's own key", () => {
    const insulin = packageJson.insulin as Record<string, unknown>;
    expect(insulin.personal).toBe(true);
    for (const field of ["permissions", "clientSettings", "limits"]) expect(insulin[field]).toBeUndefined();
    expect(insulin.secrets).toEqual(["TAXI_ANTHROPIC_API_KEY"]);
  });

  it("describes the app for both countries, as the home page's card and the docs index show it", () => {
    expect(packageJson.description).toMatch(/^Prepare Canadian and US personal income tax returns: /);
    expect(packageJson.description).not.toMatch(/T1 returns|e-?fil/i);
    expect(packageJson.description.length).toBeLessThanOrEqual(300);
  });

  it("gives each role on a profile what it says", () => {
    expect(rolePermissions("OWNER")).toEqual(["taxi.prepare", "taxi.view", "taxi.share"]);
    expect(rolePermissions("ADMIN")).toEqual(["taxi.prepare", "taxi.view", "taxi.share"]);
    expect(rolePermissions("EDITOR")).toEqual(["taxi.prepare", "taxi.view"]);
    expect(rolePermissions("VIEWER")).toEqual(["taxi.view"]);
  });

  // NAVIGATION is the real package.json's navigation, parsed at load: a manifest the parser refuses fails this file.
  it("has a navigation every role sees: Returns and Profile in level 1, and Sharing in Settings' level 2", () => {
    expect(NAVIGATION.map((item) => item.path)).toEqual(["/returns", "/profile", "/sharing"]);
    expect(NAVIGATION.find((item) => item.key === "sharing")).toMatchObject({ section: "settings", path: "/sharing" });
    // A settings item has no group (G1's rule, list-apps.mjs and the gateway's config.ts).
    expect(NAVIGATION.find((item) => item.key === "sharing")?.group).toBeUndefined();
    for (const role of APP_ROLES) {
      expect(navigationFor(NAVIGATION, role).map((item) => item.key)).toEqual(["returns", "profile"]);
      expect(settingsNavigation(NAVIGATION, role).map((item) => item.key)).toEqual(["sharing"]);
      // A page is matched against every item the role sees, so /sharing is still Sharing's once it leaves level 1.
      expect(matchNavigation(visibleNavigation(NAVIGATION, role), "/sharing")?.key).toBe("sharing");
    }
  });
});

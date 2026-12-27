import { describe, expect, it } from "vitest";
import {
  NAVIGATION_SETTINGS_LIMIT, matchNavigation, navigationFor, navigationSchema, settingsNavigation, visibleNavigation,
} from "../../src/app/lib/navigation.ts";

// The navigation manifest's schema (`insulin.navigation`, DESIGN.md §3.2): Taxi parses it again in the browser, so it
// accepts no manifest that .github/scripts/list-apps.mjs and the gateway's config.ts refuse (it may refuse more: it has
// no `children` or `maxRole`). An item with `section: "settings"` is one of the app's own settings items, drawn in
// Settings' level 2 instead of level 1.

const item = (key: string, extra: Record<string, unknown> = {}) => ({ key, label: key, icon: "send", path: `/${key}`, ...extra });
const settingsItem = (key: string, extra: Record<string, unknown> = {}) => item(key, { section: "settings", ...extra });
const accepts = (navigation: unknown[]) => navigationSchema.safeParse(navigation).success;

describe("the navigation manifest's schema", () => {
  it("accepts settings items, at most 4 of them, with no group", () => {
    expect(NAVIGATION_SETTINGS_LIMIT).toBe(4);
    expect(accepts([item("returns", { group: "Taxi" }), settingsItem("sharing")])).toBe(true);
    expect(accepts([item("returns"), ...["a", "b", "c", "d"].map((key) => settingsItem(key, { role: "ADMIN" }))])).toBe(true);
  });

  it("refuses a section other than settings, a settings item with a group, and a fifth settings item", () => {
    expect(accepts([item("sharing", { section: "other" })])).toBe(false);
    expect(accepts([settingsItem("sharing", { group: "Taxi" })])).toBe(false);
    expect(accepts([item("returns"), ...["a", "b", "c", "d", "e"].map((key) => settingsItem(key))])).toBe(false);
  });

  it("gives a settings item the same path rules as any item: never one of the gateway's paths", () => {
    for (const path of ["/settings", "/settings/sharing", "/SETTINGS/api", "/__insulin/me", "/mcp", "/.well-known/x", "/api/__suger/x"]) {
      expect(accepts([settingsItem("sharing", { path })]), path).toBe(false);
      expect(accepts([item("sharing", { path })]), path).toBe(false);
    }
    // list-apps.mjs's other path rules: a single leading slash, no whitespace, fragment, percent sign or dot segment.
    for (const path of ["sharing", "//example.test", "/a b", "/a#b", "/a%2Fb", "/a/../b", "/a//b", `/${"a".repeat(200)}`]) {
      expect(accepts([item("sharing", { path })]), path).toBe(false);
    }
    expect(accepts([item("sharing", { path: "/settings-help" })])).toBe(true);
    expect(accepts([item("sharing", { path: "/sharing?tab=%41" })])).toBe(true);
  });

  it("refuses what list-apps.mjs refuses in any item: a key listed twice or longer than 40, and a blank group", () => {
    expect(accepts([item("sharing"), settingsItem("sharing", { path: "/other" })])).toBe(false);
    expect(accepts([item("a".repeat(41))])).toBe(false);
    expect(accepts([item("returns", { group: "  " })])).toBe(false);
    // And fields Taxi doesn't draw, which list-apps.mjs allows: Taxi may accept less, never more.
    expect(accepts([item("returns", { children: [] })])).toBe(false);
    expect(accepts([item("returns", { maxRole: "VIEWER" })])).toBe(false);
  });
});

describe("level 1 and Settings' level 2", () => {
  const navigation = navigationSchema.parse([
    item("returns", { group: "Taxi" }),
    item("profile", { group: "Taxi", role: "EDITOR" }),
    settingsItem("sharing"),
    settingsItem("audit", { role: "ADMIN" }),
  ]);

  it("draws settings items in level 2 only, filtered by role as level 1 is", () => {
    expect(navigationFor(navigation, "VIEWER").map((entry) => entry.key)).toEqual(["returns"]);
    expect(navigationFor(navigation, "ADMIN").map((entry) => entry.key)).toEqual(["returns", "profile"]);
    expect(settingsNavigation(navigation, "VIEWER").map((entry) => entry.key)).toEqual(["sharing"]);
    expect(settingsNavigation(navigation, "EDITOR").map((entry) => entry.key)).toEqual(["sharing"]);
    expect(settingsNavigation(navigation, "ADMIN").map((entry) => entry.key)).toEqual(["sharing", "audit"]);
  });

  it("matches a page against every item the role sees, settings items included", () => {
    expect(matchNavigation(visibleNavigation(navigation, "VIEWER"), "/sharing")?.key).toBe("sharing");
    expect(matchNavigation(visibleNavigation(navigation, "VIEWER"), "/audit")).toBeNull();
    expect(matchNavigation(visibleNavigation(navigation, "ADMIN"), "/audit/2026")?.key).toBe("audit");
  });
});

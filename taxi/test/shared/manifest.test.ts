import { describe, expect, it } from "vitest";
import packageJson from "../../package.json";
import { rolePermissions } from "#shared";
import { NAVIGATION, navigationFor } from "../../src/app/lib/navigation.ts";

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

  it("has a navigation every role sees, with Returns, Profile and Sharing", () => {
    expect(NAVIGATION.map((item) => item.path)).toEqual(["/returns", "/profile", "/sharing"]);
    expect(navigationFor(NAVIGATION, "VIEWER")).toHaveLength(3);
  });
});

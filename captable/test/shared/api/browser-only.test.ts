import { describe, expect, it } from "vitest";
import { BROWSER_ONLY_FIELDS, BROWSER_ONLY_ROUTES, browserOnlyReason, routeById, routeFor } from "../../../src/app/shared/api/index.ts";

describe("what stays in a browser", () => {
  it("names only routes in the route table", () => {
    for (const id of [...Object.values(BROWSER_ONLY_ROUTES).flat(), ...Object.keys(BROWSER_ONLY_FIELDS)]) {
      expect.soft(routeById(id), id).toBeDefined();
    }
  });

  it("gives each browser-only route its reason, and none to the others", () => {
    expect(browserOnlyReason("markExecuted")).toContain("attests its signatures");
    expect(browserOnlyReason("createStakeholder")).toBeNull();
  });

  it("lets an AI agent add a notices-only address, and nothing that signs someone in", () => {
    const create = BROWSER_ONLY_FIELDS.createStakeholder!;
    expect(create({ emails: [] })).toBeNull();
    expect(create({ emails: [{ email: "notices@example.test", purpose: "notices" }] })).toBeNull();
    expect(create({ emails: [{ email: "notices@example.test", purpose: "notices" }, { email: "self@example.test" }] })).toContain("Sign-in e-mails");
    expect(create({ emails: [{ email: "both@example.test", purpose: "both" }] })).toContain("Sign-in e-mails");
    expect(create({ outsideCounsel: false })).toBeNull();
    expect(create("not an object")).toBeNull();
  });

  it("refuses a disability attestation only when it is made", () => {
    const terminate = BROWSER_ONLY_FIELDS.terminateStakeholder!;
    expect(terminate({ disabilityAttestation: false })).toBeNull();
    expect(terminate({ disabilityAttestation: true })).toContain("disability attestation");
  });
});

describe("routeFor", () => {
  it("finds a request's route by method and path, literal paths first, HEAD as GET", () => {
    const org = "00000000-0000-4000-8000-000000000001";
    expect(routeFor("POST", `/api/orgs/${org}/admin-links`)?.id).toBe("createAdminLink");
    expect(routeFor("HEAD", `/api/orgs/${org}`)?.id).toBe("getOrg");
    expect(routeFor("POST", `/api/orgs/${org}/commands/reverse-command`)?.id).toBe("reverseCommand");
    expect(routeFor("DELETE", `/api/orgs/${org}/admin-links`)).toBeUndefined();
    expect(routeFor("GET", "/api/unknown")).toBeUndefined();
  });
});

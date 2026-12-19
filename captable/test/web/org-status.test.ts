import "./setup.ts";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/app/api/client.ts";
import { describeError } from "../../src/app/lib/errors.ts";
import { orgWriteRestriction } from "../../src/app/lib/org.ts";
import { org } from "./support/acme.ts";

describe("company write restrictions", () => {
  it("accepts writes in an active company", () => {
    expect(orgWriteRestriction(org())).toBeNull();
  });

  it("refuses writes in a company that isn't active, in plain words", () => {
    expect(orgWriteRestriction({ ...org(), status: "archived" })).toEqual({ title: "Changes unavailable", text: "This company can't be changed right now." });
  });

  it("refuses writes while an app admin has frozen the company, and says why", () => {
    expect(orgWriteRestriction(org({}, { incident: { readOnly: true } }))).toEqual({
      title: "Records frozen",
      text: "An app admin has frozen this company's records for an incident: nothing can be changed, due items wait and no mail is sent until the freeze is lifted.",
    });
    const message = "An app admin has frozen this company's records for an incident: nothing can be changed, due items wait and no mail is sent until the freeze is lifted";
    expect(describeError(new ApiError(403, "forbidden", message, "org_read_only"))).toBe(`${message}.`);
  });

  it("keeps the server's inactive-company copy, and says plainly when the console no longer vouches for the caller", () => {
    const message = "This organization can't be changed right now.";
    expect(describeError(new ApiError(403, "forbidden", message, "org_inactive"))).toBe(message);
    expect(describeError(new ApiError(403, "forbidden", "", "org_inactive"))).toBe("This company can't be changed right now.");
    expect(describeError(new ApiError(401, "unauthenticated", "No console identity"))).toBe("Open this app from the Insulin console to continue.");
    expect(describeError(new ApiError(0, "network_error", "offline"))).toBe("Couldn't reach Cap Table. Check your connection and try again.");
  });
});

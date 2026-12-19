import { describe, expect, it } from "vitest";
import { auditActor, auditChanges, auditDescription } from "../../src/app/lib/audit.ts";
import { api } from "../../src/app/shared/index.ts";

const BASE = {
  id: 1,
  occurredAt: Date.UTC(2026, 9, 21),
  orgId: null,
  actor: { kind: "import", userId: null, email: null, authMethod: null },
  action: "import.recorded",
  targetType: null,
  targetId: null,
  result: "success",
  reason: null,
  ip: null,
  userAgent: null,
} as const;

function event(details: Record<string, unknown> | null): api.AuditEvent {
  return api.auditEventSchema.parse({ ...BASE, details });
}

describe("audit import actors", () => {
  it("uses a declared or described source and stays neutral when the source is unknown", () => {
    expect(auditActor(event({ source: "template" }), String)).toBe("Imported from the spreadsheet");
    expect(auditActor(event({ summary: "Pulley import recorded" }), String)).toBe("Imported from Pulley");
    expect(auditActor(event(null), String)).toBe("Imported");
  });
});

describe("audit descriptions and changes", () => {
  const edit = (action: string, details: Record<string, unknown> | null) =>
    api.auditEventSchema.parse({ ...BASE, actor: { kind: "user", userId: null, email: "owner@example.test", authMethod: null }, action, details });

  it("reads a migrated action in plain words, and the summary first when the event has one", () => {
    expect(auditDescription(edit("esign.envelope_withdrawn", null))).toBe("Signing request voided");
    expect(auditDescription(edit("payment_instructions.confirmed", {}))).toBe("Payment instructions confirmed");
    expect(auditDescription(edit("signatory.created", { summary: "Added a signatory" }))).toBe("Added a signatory");
    expect(auditDescription(edit("widget.polished", null))).toBe("Polished (widget)");
    expect(api.auditActionLabel("nothing.like_this")).toBeNull();
  });

  it("reads before and after values, personal fields by whether they are set, and settings only when they moved", () => {
    expect(auditChanges(edit("stakeholder.updated", { fields: {
      taxStatus: { from: "us", to: "non_us" },
      outsideCounsel: { from: false, to: true },
      phone: { from: null, to: "set" },
      address: { from: "set", to: "set" },
    } }))).toEqual([
      { field: "Tax status", old: "us", new: "non_us" },
      { field: "Outside counsel", old: "No", new: "Yes" },
      { field: "Phone", old: "—", new: "Set" },
      { field: "Address", old: null, new: null },
    ]);
    expect(auditChanges(edit("organization.updated", { fields: { "settings.expiry": { from: { mode: "report_only" }, to: { mode: "automatic" } } }, redactedFields: ["ein"] })))
      .toEqual([{ field: "Settings expiry", old: '{"mode":"report_only"}', new: '{"mode":"automatic"}' }]);
    expect(auditChanges(edit("organization.updated", { fields: ["displayName", "ein"] })))
      .toEqual([{ field: "Display name", old: null, new: null }, { field: "Ein", old: null, new: null }]);
    expect(auditChanges(edit("organization.updated", { summary: "Settings saved", display: { from: 2, to: 2 }, portal: { from: "off", to: "on" } })))
      .toEqual([{ field: "Portal", old: "off", new: "on" }]);
    expect(auditChanges(edit("stakeholder.updated", { changes: [{ field: "Relationship", old: "EMPLOYEE", new: "ADVISOR" }, { nope: true }] })))
      .toEqual([{ field: "Relationship", old: "EMPLOYEE", new: "ADVISOR" }]);
    expect(auditChanges(edit("stakeholder.updated", null))).toEqual([]);
  });
});

describe("audit labels", () => {
  it("has plain words for each action the internal app wrote", () => {
    // The actions a company's imported history may carry (the internal app's, as of its last release).
    const imported = [
      "access.admin_link_created", "access.admin_link_removed", "access.denied", "auth.login", "auth.logout", "command.rejected",
      "document.collection.create", "document.download", "document.freeze", "document.link.revoke", "document.version.upload",
      "esign.envelope_sent", "esign.envelope_completed", "import.run.commit", "ledger.verified", "notifications.released",
      "organization.created", "organization.updated", "payment_instructions.confirmed", "scheduled_termination.created",
      "signatory.created", "snapshot.created", "stakeholder_email.added", "system.expiry_run_confirmed", "valuation.recorded",
      "vesting_terms.confirmed",
    ];
    expect(imported.filter((action) => api.auditActionLabel(action) === null)).toEqual([]);
  });
});

import "./setup.ts";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api, archive } from "#shared";
import { org, ORG_ID } from "./support/acme.ts";
import { companyTables, documentResponse, DOCUMENT_SHA256 } from "./support/archive.ts";
import { realCalls } from "./support/flows.ts";
import { apiError, deferred, mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { renderPage } from "./support/render.tsx";

// Company › System, for an app admin: the freeze, mail (the holder-mail hold, held and failed messages), the approved
// staff list and the people seen with staff access, the ledger checks with "Verify now", and the platform's scheduled jobs. A frozen company shows why in a banner, offers no write
// buttons, and keeps this page open.

function status(overrides: Partial<api.SystemStatus> = {}): api.SystemStatus {
  return api.systemStatusSchema.parse({
    orgId: ORG_ID,
    frozen: null,
    dueWorkOnTick: true,
    jobs: [
      { job: "outbox", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "ok" },
      { job: "due-work", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "ok" },
      { job: "member-events", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "ok" },
      { job: "daily-checks", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "cut_off" },
      { job: "housekeeping", lastStartedAt: null, lastFinishedAt: null, lastStatus: null },
      { job: "usage-report", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "error" },
    ],
    dueWork: { lastLocalDate: "2026-10-21", lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "ok", lastError: null },
    dailyChecks: { lastLocalDate: "2026-10-20", lastFinishedAt: Date.UTC(2026, 9, 20, 8, 20), lastStatus: "error", lastError: "checkpoints" },
    deliveryDigest: { lastLocalDate: "2026-10-20", lastFinishedAt: Date.UTC(2026, 9, 20, 8, 20), lastStatus: "ok", lastError: null },
    outbox: { held: 2, queued: 1, failed: 1, sentLastDay: 6, hold: true, relay: true },
    lastCheckpoint: { localDate: "2026-10-20", ledgerSeq: 412, ledgerHeadHash: "a".repeat(64), createdAt: Date.UTC(2026, 9, 20, 8, 20) },
    lastVerification: {
      kind: "daily", checkedAt: Date.UTC(2026, 9, 20, 8, 20), ok: false, ledgerSeq: 412, failedChecks: ["checkpoints"],
      problems: ["The audit rows covered by the checkpoint of 2026-10-19 have changed"],
    },
    sealedValues: { ring: "ok", currentVersion: 2, byVersion: [{ version: 1, count: 1 }, { version: 2, count: 3 }], unreadable: 0 },
    ...overrides,
  });
}

function message(n: number, overrides: Partial<api.NotificationView> = {}): api.NotificationView {
  return api.notificationViewSchema.parse({
    id: `0000000${n}-0000-4000-8000-00000000000${n}`, type: "exercise.recorded", label: "Exercise recorded", toEmail: `holder${n}@example.test`,
    toName: `Holder ${n}`, status: "held", attempts: 0, relatedType: "exercise", relatedId: null, createdAt: Date.UTC(2026, 9, 21, 8, n),
    sentAt: null, nextAttemptAt: null, lastError: null, ...overrides,
  });
}

const HELD = [message(1), message(2)];
const FAILED = [message(3, { type: "holder.email_changed", label: "Sign-in e-mail changed", status: "failed", attempts: 5, lastError: "permanent:400" })];

/** The held and failed lists, as `GET …/notifications?status=` answers them. */
function mailLists(held: readonly api.NotificationView[] = HELD, failed: readonly api.NotificationView[] = FAILED): MockHandler {
  return mock(api.routes.listNotifications, (request: MockRequest) => ({ items: request.query.get("status") === "held" ? held : failed, nextCursor: null }));
}

/** The approved staff list and the people seen, as `GET …/approved-staff` answers. */
function staffView(overrides: Partial<api.ApprovedStaff> = {}): api.ApprovedStaff {
  const seen = (name: string, appRole: api.StaffAppRole, orgRole: api.OrgRole | null, check: api.StaffCheck, email: string | null = `${name.toLowerCase()}@example.test`) => ({
    userId: `user-${name.toLowerCase()}`, email, displayName: email ? `${name} Example` : null, appRole, orgRole,
    firstSeenAt: Date.UTC(2026, 9, 1), lastSeenAt: Date.UTC(2026, 9, 21, 8), accessChangedAt: Date.UTC(2026, 9, 1), leftAt: null, check,
  });
  return api.approvedStaffSchema.parse({
    orgId: ORG_ID,
    enabled: true,
    version: 2,
    updatedAt: Date.UTC(2026, 9, 20, 18),
    entries: [{ email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER", bound: true }],
    people: [
      seen("Avery", "ADMIN", "OWNER", "approved"),
      seen("Casey", "VIEWER", "VIEWER", "not_listed"),
      seen("Drew", "EDITOR", "APPS", "not_identified", null),
    ],
    ...overrides,
  });
}

function staffList(view: api.ApprovedStaff = staffView()): MockHandler {
  return mock(api.routes.getApprovedStaff, view);
}

/** The list as the server kept it after a save: one version on, with winner@bücher.test added; Casey has since been given Editor. */
function keptView(): api.ApprovedStaff {
  return staffView({
    version: 3,
    updatedAt: Date.UTC(2026, 9, 21, 9),
    entries: [...staffView().entries, { email: "winner@bücher.test", appRole: "EDITOR", orgRole: null, bound: false }],
    people: staffView().people.map((person) => (person.userId === "user-casey" ? { ...person, appRole: "EDITOR" as const } : person)),
  });
}

/** A save against a version someone else's save has moved on. */
function staleStaff(): Response {
  return apiError(409, "conflict", "The approved staff list changed; refresh and try again", { reason: "stale_version" });
}

/** The addresses the approved staff dialog starts from, in order. */
function addressesIn(dialog: HTMLElement): string[] {
  return within(dialog).getAllByLabelText(/^E-mail \d+/).map((field) => (field as HTMLInputElement).value);
}

/** The archive card's status: no export running, none made yet, no arrival. */
function archiveStatus(overrides: Partial<api.ArchiveStatus> = {}): MockHandler {
  return mock(api.routes.getArchiveStatus, { lease: null, lastExportAt: null, exportDue: false, arrival: null, ...overrides });
}

const REPORT: api.LedgerVerification = {
  orgId: ORG_ID, checkedAt: Date.UTC(2026, 9, 21, 20), ledgerSeq: 412, ledgerHeadHash: "a".repeat(64), ok: true,
  checks: (["payload_hashes", "chain", "seals", "replay", "dependencies", "checkpoints", "documents"] as const).map((name) => ({ name, ok: true, problems: [] })),
};

describe("the System page", () => {
  it("shows an app admin the last check's problems, the checkpoint and each job's last run", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList(), archiveStatus()]);
    expect(await screen.findByText("Found a problem")).toBeTruthy();
    expect(screen.getByText(/Failed:/).parentElement!.textContent).toContain("Checkpoints");
    expect(screen.getByText("The audit rows covered by the checkpoint of 2026-10-19 have changed")).toBeTruthy();
    expect(screen.getByText("Oct 20, 2026 · seq 412")).toBeTruthy();
    const jobs = screen.getByRole("table", { name: "Scheduled jobs" });
    const rows = within(jobs).getAllByRole("row").slice(1).map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
    expect(rows.map((row) => [row[0], row[2]])).toEqual([
      ["Mail", "Finished"], ["Due items", "Finished"], ["Member changes", "Finished"], ["Daily ledger checks", "Out of time, resumes next tick"], ["Housekeeping", "—"], ["Usage report", "Failed"],
    ]);
    expect(screen.getByText("Last daily-check problem")).toBeTruthy();
  });

  it("counts the sealed values under each key version, and says when the key is missing or a value can't be opened", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList(), archiveStatus()]);
    const card = (await screen.findByRole("heading", { name: "Sealed values" })).closest("section") as HTMLElement;
    expect(within(card).getByText("Current version v2")).toBeTruthy();
    expect(within(card).getByText("v1: 1 · v2: 3")).toBeTruthy();
    expect(within(card).queryByText("Can't be opened")).toBeNull();
  });

  it("says the credential key is missing, and how many sealed values can't be opened", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status({ sealedValues: { ring: "missing", currentVersion: null, byVersion: [{ version: 1, count: 2 }], unreadable: 1 } })), mailLists(), staffList(), archiveStatus()]);
    const card = (await screen.findByRole("heading", { name: "Sealed values" })).closest("section") as HTMLElement;
    expect(within(card).getByText("Not set")).toBeTruthy();
    expect(within(card).getByText("Can't be opened").nextElementSibling!.textContent).toBe("1");
  });

  it("verifies the ledger now, and reads the page again", async () => {
    let reads = 0;
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, () => {
        reads += 1;
        return reads === 1 ? status() : status({ lastVerification: { kind: "on_demand", checkedAt: REPORT.checkedAt, ok: true, ledgerSeq: 412, failedChecks: [], problems: [] } });
      }),
      mock(api.routes.verifyLedger, REPORT),
      mailLists(),
      staffList(),
      archiveStatus(),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Verify now" }));
    expect(await screen.findByText("The ledger checks passed")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Passed")).toBeTruthy());
    const call = callsTo(api.routes.verifyLedger)[0]!;
    expect(call.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("freezes the records once the app admin has reviewed it", async () => {
    let frozen = false;
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, () => status({ frozen: frozen ? "incident" : null })),
      mock(api.routes.setKillSwitches, () => {
        frozen = true;
        return org({ version: 4 }, { incident: { readOnly: true } });
      }),
      mailLists(),
      staffList(),
      archiveStatus(),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Freeze the records" }));
    const dialog = await screen.findByRole("dialog", { name: "Freeze the records" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("nobody records changes in this company");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Freeze the records" }));
    expect(await screen.findByText("Records frozen")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.setKillSwitches)).map((call) => call.body)).toEqual([{ version: 3, incidentReadOnly: true }]);
  });

  it("while frozen, says why at the top, and keeps the way to lift the freeze and to verify", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status({ frozen: "incident" })), mailLists(), staffList(), archiveStatus()], { orgOverrides: [{}, { incident: { readOnly: true } }] });
    expect((await screen.findAllByText(`${api.FREEZE_TEXT.incident}.`)).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByRole("button", { name: "Lift the freeze" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verify now" })).toBeTruthy();
  });

  it("shows the outbox and the hold, and keeps held mail from being released while the hold is on", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList(), archiveStatus()]);
    const held = await screen.findByRole("table", { name: "Held mail" });
    expect(within(held).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText(/1 message to send · 2 held · 1 failed · 6 sent in the last 24 hours/)).toBeTruthy();
    fireEvent.click(within(held).getByRole("checkbox", { name: "Select all held mail" }));
    expect((screen.getByRole("button", { name: "Release 2" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Discard 2" }) as HTMLButtonElement).disabled).toBe(false);
    const failed = screen.getByRole("table", { name: "Failed mail" });
    expect(within(failed).getByText("permanent:400 · 5 attempts")).toBeTruthy();
  });

  it("turns the holder-mail hold off once the app admin has reviewed it", async () => {
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.setKillSwitches, org({ version: 4 }, { notifications: { hold: false } })),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off the hold" }));
    const dialog = await screen.findByRole("dialog", { name: "Turn off the holder-mail hold" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Mail held so far stays held");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Turn off the hold" }));
    expect(await screen.findByText("Holder-mail hold turned off")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.setKillSwitches)).map((call) => call.body)).toEqual([{ version: 3, holderMailHold: false }]);
  });

  it("turns the holder view off once the app admin has reviewed it", async () => {
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.setKillSwitches, org({ version: 4 }, { holderView: { off: true } })),
    ]);
    const card = await screen.findByRole("button", { name: "Turn off the holder view" });
    expect(screen.getByText(/^On: holders see their holdings as the company's rules allow/)).toBeTruthy();
    fireEvent.click(card);
    const dialog = await screen.findByRole("dialog", { name: "Turn off the holder view" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("no holder sees their holdings: each sees No access");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Holder view turned off")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.setKillSwitches)).map((call) => call.body)).toEqual([{ version: 3, holderViewOff: true }]);
  });

  it("releases the held mail chosen once the hold is off", async () => {
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status({ outbox: { held: 2, queued: 0, failed: 0, sentLastDay: 0, hold: false, relay: true } })),
      mailLists(HELD, []),
      staffList(),
      archiveStatus(),
      mock(api.routes.releaseNotifications, { items: [{ ...HELD[1]!, status: "queued", nextAttemptAt: Date.UTC(2026, 9, 21, 20) }] }),
    ], { orgOverrides: [{}, { notifications: { hold: false } }] });
    const held = await screen.findByRole("table", { name: "Held mail" });
    fireEvent.click(within(held).getByRole("checkbox", { name: "Select Exercise recorded to holder2@example.test" }));
    fireEvent.click(screen.getByRole("button", { name: "Release 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Release held mail" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("Exercise recorded to Holder 2 <holder2@example.test>");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Release" }));
    expect(await screen.findByText("1 message released")).toBeTruthy();
    const call = realCalls(callsTo(api.routes.releaseNotifications))[0]!;
    expect(call.body).toEqual({ ids: [HELD[1]!.id] });
    expect(call.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("discards held mail only with a reason", async () => {
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.discardNotifications, { items: HELD.map((item) => ({ ...item, status: "cancelled" as const })) }),
    ]);
    const held = await screen.findByRole("table", { name: "Held mail" });
    fireEvent.click(within(held).getByRole("checkbox", { name: "Select all held mail" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Discard held mail" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(await within(dialog).findByText("Say why these messages shouldn't go out.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "Written before the correction" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("2 messages discarded")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.discardNotifications)).map((call) => call.body)).toEqual([
      { ids: HELD.map((item) => item.id), reason: "Written before the correction" },
    ]);
  });

  it("sends a failed message again", async () => {
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.resendNotification, { ...FAILED[0]!, id: "00000009-0000-4000-8000-000000000009", status: "queued", attempts: 0, lastError: null, nextAttemptAt: Date.UTC(2026, 9, 21, 20) }),
    ]);
    const failed = await screen.findByRole("table", { name: "Failed mail" });
    fireEvent.click(within(failed).getByRole("button", { name: "Send again" }));
    const dialog = await screen.findByRole("dialog", { name: "Send again" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Send again" }));
    expect(await screen.findByText("Message queued to send again")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.resendNotification)).map((call) => call.params)).toEqual([{ orgId: ORG_ID, id: FAILED[0]!.id }]);
  });

  it("while frozen, offers no write buttons elsewhere but the E-signature card's", async () => {
    renderPage("company", [mock(api.routes.getPaymentInstructions, { active: null, proposed: null, history: [] }), mock(api.routes.listSignatories, { items: [] }), mock(api.routes.listEsignTemplates, { esignReady: false, items: [] }), mock(api.routes.getEsignConnection, {
      status: "connected", origin: "http://localhost:3001", clientId: "sa_example", secret: { setAt: Date.UTC(2026, 9, 2, 17), setBy: "Avery Example" }, enabled: true, stopped: null, lastTest: null,
      updatedAt: Date.UTC(2026, 9, 2, 17), updatedBy: "Avery Example", version: 1,
    })], { orgOverrides: [{}, { incident: { readOnly: true } }] });
    expect(await screen.findByText("Decimals for share quantities")).toBeTruthy();
    expect(await screen.findByText("sa_example")).toBeTruthy();
    // The connection can be changed under the freeze, so a leaked secret is replaced without lifting it.
    expect(screen.getByRole("button", { name: "Edit the e-signature connection" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test the e-signature connection" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit the display decimals" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit when due items are processed" })).toBeNull();
  });

  it("shows the people seen with staff access, and how each compares with the approved staff list", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList(), archiveStatus()]);
    const people = await screen.findByRole("table", { name: "People seen with staff access" });
    const rows = within(people).getAllByRole("row").slice(1).map((row) => [...row.querySelectorAll("td")].slice(0, 4).map((cell) => cell.textContent));
    expect(rows.map((row) => [row[0], row[1], row[3]])).toEqual([
      ["Avery Example · avery@example.test", "Admin · organization Owner", "Approved"],
      ["Casey Example · casey@example.test", "Viewer · organization Viewer", "Not on the list"],
      ["Not identified yet: seen through a member change", "Editor", "Checked at their first visit"],
    ]);
    expect(within(people).getAllByRole("button", { name: "Approve…" })).toHaveLength(1);
    expect(screen.getByText(/avery@example.test \(Admin, organization Owner\)/)).toBeTruthy();
  });

  it("sets the list up, which turns the check on", async () => {
    const off = staffView({ enabled: false, version: 0, updatedAt: null, entries: [], people: staffView().people.map((person) => ({ ...person, check: "not_checked" as const })) });
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(off),
      mock(api.routes.saveApprovedStaff, staffView({ version: 1 })),
    ]);
    expect(await screen.findByText("Off until you first save the list")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set up the list" }));
    const dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.change(within(dialog).getByLabelText(/E-mail 1/), { target: { value: "not an address" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(await within(dialog).findByText("Enter an e-mail address.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/E-mail 1/), { target: { value: "Avery@Example.test" } });
    fireEvent.change(within(dialog).getByLabelText(/Organization role/), { target: { value: "OWNER" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    const review = (await within(dialog).findByLabelText("Review")).textContent;
    expect(review).toContain("The check turns on");
    expect(review).toContain("1 person on the list · 1 added · 0 removed · 0 changed");
    expect(review).toContain("Casey Example · casey@example.test");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save, and turn the check on" }));
    expect(await screen.findByText("Approved staff list saved; the check is on")).toBeTruthy();
    const call = realCalls(callsTo(api.routes.saveApprovedStaff))[0]!;
    expect(call.body).toEqual({ version: 0, entries: [{ email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER" }] });
    expect(call.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("approves someone seen who isn't on the list", async () => {
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.saveApprovedStaff, staffView({ version: 3 })),
    ]);
    const people = await screen.findByRole("table", { name: "People seen with staff access" });
    fireEvent.click(within(people).getByRole("button", { name: "Approve…" }));
    const dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("2 people on the list · 1 added · 0 removed · 0 changed");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    expect(await screen.findByText("Approved staff list saved")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.saveApprovedStaff)).map((call) => call.body)).toEqual([{
      version: 2,
      entries: [
        { email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER" },
        { email: "casey@example.test", appRole: "VIEWER", orgRole: "VIEWER" },
      ],
    }]);
  });

  it("keeps an internationalized address exactly as given, added or approved, and lists mail to one", async () => {
    // The address Needs attention shows is the one the platform sent: an internationalized domain stays as typed.
    const ida = {
      userId: "user-ida", email: "ida@bücher.test", displayName: "Ida Example", appRole: "EDITOR" as const, orgRole: "APPS" as const,
      firstSeenAt: Date.UTC(2026, 9, 1), lastSeenAt: Date.UTC(2026, 9, 21, 8), accessChangedAt: Date.UTC(2026, 9, 1), leftAt: null, check: "not_listed" as const,
    };
    const view = staffView({ people: [...staffView().people, ida] });
    const toAdmin = message(4, { type: "ops.access_changed", label: "Access changed", toEmail: "admin@bücher.test", toName: null, status: "failed", attempts: 5, lastError: "permanent:400" });
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(HELD, [...FAILED, toAdmin]),
      staffList(view),
      archiveStatus(),
      mock(api.routes.saveApprovedStaff, staffView({ version: 3 })),
    ]);
    expect(await screen.findByText("admin@bücher.test")).toBeTruthy();

    // "Add a person": typed, checked and sent as given.
    fireEvent.click(await screen.findByRole("button", { name: "Edit the list" }));
    let dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a person" }));
    const field = within(dialog).getByLabelText(/E-mail 2/) as HTMLInputElement;
    // A text field, so the browser never rewrites the domain to punycode, with the keyboard for addresses.
    expect([field.type, field.inputMode]).toEqual(["text", "email"]);
    fireEvent.change(field, { target: { value: "Ida@Bücher.test" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("2 people on the list · 1 added · 0 removed · 0 changed");
    expect(within(dialog).queryByText("Enter an e-mail address.")).toBeNull();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    expect(await screen.findByText("Approved staff list saved")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Approved staff" })).toBeNull());

    // Approving her from the people seen: the same address, as Needs attention shows it.
    const people = await screen.findByRole("table", { name: "People seen with staff access" });
    const row = within(people).getByText("Ida Example · ida@bücher.test").closest("tr")!;
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Approve…" }));
    dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    await waitFor(() => expect(realCalls(callsTo(api.routes.saveApprovedStaff))).toHaveLength(2));
    const saved = realCalls(callsTo(api.routes.saveApprovedStaff)).map((call) => (call.body as api.SaveApprovedStaffRequest).entries);
    const editor = { email: "ida@bücher.test", appRole: "EDITOR", orgRole: null };
    expect(saved[0]).toEqual([{ email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER" }, editor]);
    expect(saved[1]).toContainEqual(editor);
  });

  it("refuses an invisible character pasted into an address, and approves someone seen at an address that holds one", async () => {
    // A zero-width space or a soft hyphen can come along when an address is pasted: kept, the entry would never match the
    // person it seems to name. An address the platform sent with one in it is approved as it is.
    const sam = {
      userId: "user-sam", email: "sam@exa\u00admple.test", displayName: "Sam Example", appRole: "EDITOR" as const, orgRole: "APPS" as const,
      firstSeenAt: Date.UTC(2026, 9, 1), lastSeenAt: Date.UTC(2026, 9, 21, 8), accessChangedAt: Date.UTC(2026, 9, 1), leftAt: null, check: "not_listed" as const,
    };
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(staffView({ people: [...staffView().people, sam] })),
      archiveStatus(),
      mock(api.routes.saveApprovedStaff, staffView({ version: 3 })),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit the list" }));
    let dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a person" }));
    const field = within(dialog).getByLabelText(/E-mail 2/);
    fireEvent.change(field, { target: { value: "casey@example.test\u200b" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(await within(dialog).findByText("This address holds an invisible character, such as a zero-width space: type it again, or use Approve… beside the person.")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Review")).toBeNull();
    fireEvent.change(field, { target: { value: "casey@example.test" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("2 people on the list · 1 added · 0 removed · 0 changed");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    expect(await screen.findByText("Approved staff list saved")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Approved staff" })).toBeNull());

    const people = await screen.findByRole("table", { name: "People seen with staff access" });
    const row = within(people).getByText("Sam Example · sam@exa\u00admple.test").closest("tr")!;
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Approve…" }));
    dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    await waitFor(() => expect(realCalls(callsTo(api.routes.saveApprovedStaff))).toHaveLength(2));
    const saved = realCalls(callsTo(api.routes.saveApprovedStaff)).map((call) => (call.body as api.SaveApprovedStaffRequest).entries);
    expect(saved[0]).toContainEqual({ email: "casey@example.test", appRole: "EDITOR", orgRole: null });
    expect(saved[1]).toContainEqual({ email: "sam@exa\u00admple.test", appRole: "EDITOR", orgRole: null });
  });

  it("keeps an entry already listed with an invisible character, and the joiners a domain name may hold", async () => {
    // An entry saved through Approve… keeps its address after the person it named is no longer seen with it; and the
    // zero-width non-joiner and joiner are part of some internationalized domains (Persian, Sinhala), so they pass as typed.
    const listed = { email: "lee@exa\u00admple.test", appRole: "EDITOR" as const, orgRole: null, bound: false };
    const mina = "mina@\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645.test";
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(staffView({ entries: [...staffView().entries, listed] })),
      archiveStatus(),
      mock(api.routes.saveApprovedStaff, staffView({ version: 3 })),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit the list" }));
    const dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a person" }));
    fireEvent.change(within(dialog).getByLabelText(/E-mail 3/), { target: { value: mina } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("3 people on the list · 1 added · 0 removed · 0 changed");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    await waitFor(() => expect(realCalls(callsTo(api.routes.saveApprovedStaff))).toHaveLength(1));
    expect((realCalls(callsTo(api.routes.saveApprovedStaff))[0]!.body as api.SaveApprovedStaffRequest).entries).toEqual([
      { email: "avery@example.test", appRole: "ADMIN", orgRole: "OWNER" },
      { email: "lee@exa\u00admple.test", appRole: "EDITOR", orgRole: null },
      { email: mina, appRole: "EDITOR", orgRole: null },
    ]);
  });

  it("reads the list again when the dialog closes after a stale save, so the card and Edit the list show what the server kept", async () => {
    let won = false;
    renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      archiveStatus(),
      mock(api.routes.getApprovedStaff, () => (won ? keptView() : staffView())),
      mock(api.routes.saveApprovedStaff, () => {
        won = true;
        return staleStaff();
      }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit the list" }));
    let dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a person" }));
    fireEvent.change(within(dialog).getByLabelText(/E-mail 2/), { target: { value: "pat@example.test" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    expect(await within(dialog).findByText("The approved staff list changed; refresh and try again")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Approved staff" })).toBeNull());

    expect(await screen.findByText(/winner@bücher\.test \(Editor\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit the list" }));
    dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    expect(addressesIn(dialog)).toEqual(["avery@example.test", "winner@bücher.test"]);
  });

  it("doesn't open from the list the card showed at the close, even when it is asked for before the list is read again", async () => {
    let won = false;
    let held: ReturnType<typeof deferred<void>> | null = null;
    renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      archiveStatus(),
      mock(api.routes.getApprovedStaff, async () => {
        if (held) await held.promise;
        return won ? keptView() : staffView();
      }),
      mock(api.routes.saveApprovedStaff, () => {
        won = true;
        return staleStaff();
      }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit the list" }));
    let dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save the list" }));
    expect(await within(dialog).findByText("The approved staff list changed; refresh and try again")).toBeTruthy();
    // The close and the next Edit the list in one batch: the list's reading again hasn't started when the dialog is asked for.
    held = deferred<void>();
    const close = within(dialog).getByRole("button", { name: "Close" });
    const edit = screen.getByRole("button", { name: "Edit the list", hidden: true });
    act(() => {
      close.click();
      edit.click();
    });
    await new Promise((settle) => setTimeout(settle, 50));
    expect(screen.queryByRole("dialog", { name: "Approved staff" })).toBeNull();
    held.resolve();
    dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    expect(addressesIn(dialog)).toEqual(["avery@example.test", "winner@bücher.test"]);
  });

  it.each([
    ["after a stale save's conflict and a close", "Edit the list"],
    ["after a stale save's conflict and a close", "Approve…"],
    ["after a save", "Edit the list"],
    ["after a save", "Approve…"],
  ] as const)("%s, %s opens only once the list read again has answered", async (after, opener) => {
    const conflict = after !== "after a save";
    let saved = false;
    let held: ReturnType<typeof deferred<void>> | null = null;
    renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      archiveStatus(),
      mock(api.routes.getApprovedStaff, async () => {
        if (held) await held.promise;
        return saved ? keptView() : staffView();
      }),
      mock(api.routes.saveApprovedStaff, () => {
        saved = true;
        return conflict ? staleStaff() : keptView();
      }),
    ]);
    const edit = await screen.findByRole("button", { name: "Edit the list" });
    edit.focus();
    fireEvent.click(edit);
    const first = await screen.findByRole("dialog", { name: "Approved staff" });
    fireEvent.click(within(first).getByRole("button", { name: "Add a person" }));
    fireEvent.change(within(first).getByLabelText(/E-mail 2/), { target: { value: conflict ? "pat@example.test" : "winner@bücher.test" } });
    fireEvent.click(within(first).getByRole("button", { name: "Review" }));
    if (conflict) {
      fireEvent.click(await within(first).findByRole("button", { name: "Save the list" }));
      expect(await within(first).findByText("The approved staff list changed; refresh and try again")).toBeTruthy();
      held = deferred<void>();
      fireEvent.click(within(first).getByRole("button", { name: "Close" }));
    } else {
      held = deferred<void>();
      fireEvent.click(await within(first).findByRole("button", { name: "Save the list" }));
      expect(await screen.findByText("Approved staff list saved")).toBeTruthy();
    }
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Approved staff" })).toBeNull());
    // The button isn't disabled while the list is read again, so the focus goes back to it.
    await waitFor(() => expect(document.activeElement).toBe(edit));

    // The card still shows the list from before; the dialog waits for the server's answer rather than start from it.
    const people = screen.getByRole("table", { name: "People seen with staff access" });
    fireEvent.click(opener === "Approve…" ? within(people).getByRole("button", { name: "Approve…" }) : edit);
    await new Promise((settle) => setTimeout(settle, 50));
    expect(screen.queryByRole("dialog", { name: "Approved staff" })).toBeNull();
    held.resolve();
    const dialog = await screen.findByRole("dialog", { name: "Approved staff" });
    expect(addressesIn(dialog)).toEqual(opener === "Approve…"
      ? ["avery@example.test", "winner@bücher.test", "casey@example.test"]
      : ["avery@example.test", "winner@bücher.test"]);
    // Approve… adds Casey at what the answer says Casey holds now, not what the row showed when it was chosen.
    if (opener === "Approve…") expect((within(dialog).getAllByLabelText("Cap Table role")[2] as HTMLSelectElement).value).toBe("EDITOR");
  });

  it.each([
    {
      card: "Freeze the records", confirm: "Freeze the records", already: "Nothing to change: the records are already frozen.", then: "Lift the freeze",
      settings: (moved: boolean): Partial<api.OrgSettings> => ({ incident: { readOnly: moved } }),
      status: (moved: boolean) => status({ frozen: moved ? "incident" : null }),
    },
    {
      card: "Turn off the hold", confirm: "Turn off the hold", already: "Nothing to change: the hold is already off.", then: "Hold holder mail",
      settings: (moved: boolean): Partial<api.OrgSettings> => ({ notifications: { hold: !moved } }),
      status: (moved: boolean) => status({ outbox: { ...status().outbox, hold: !moved } }),
    },
    {
      card: "Turn off the holder view", confirm: "Turn off", already: "Nothing to change: the holder view is already off.", then: "Turn on the holder view",
      settings: (moved: boolean): Partial<api.OrgSettings> => ({ holderView: { off: moved } }),
      status: () => status(),
    },
  ])("after a stale switch's conflict, $card reads the company again on close, and opens again only from its answer", async (change) => {
    // Another app admin switched it first: this one's request is refused, and the dialog reads the company for itself.
    let moved = false;
    let held: ReturnType<typeof deferred<void>> | null = null;
    const answer = (value: api.Org) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
    renderPage("system", [
      mock(api.routes.getSystemStatus, async () => {
        if (held) await held.promise;
        return change.status(moved);
      }),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.setKillSwitches, () => {
        moved = true;
        return apiError(409, "conflict", "The company changed; refresh and try again", { reason: "stale_version" });
      }),
    ], {
      orgResponse: async () => {
        if (held) await held.promise;
        return answer(org({ version: moved ? 4 : 3 }, change.settings(moved)));
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: change.card }));
    const first = await screen.findByRole("dialog");
    fireEvent.click(within(first).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(first).findByRole("button", { name: change.confirm }));
    expect(await within(first).findByText(change.already)).toBeTruthy();
    held = deferred<void>();
    fireEvent.click(within(first).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // While the company and the page are read again, the card shows what it read before, and its dialog waits.
    fireEvent.click(screen.getByRole("button", { name: change.card }));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
    held.resolve();
    const dialog = await screen.findByRole("dialog", { name: change.then });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("button", { name: change.then })).toBeTruthy();
  });

  it("opens the hold's dialog again only once the page's status has answered too, as the card's button reads the hold from it", async () => {
    let moved = false;
    let held: ReturnType<typeof deferred<void>> | null = null;
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, async () => {
        if (held) await held.promise;
        return status({ outbox: { ...status().outbox, hold: !moved } });
      }),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.setKillSwitches, () => {
        moved = true;
        return apiError(409, "conflict", "The company changed; refresh and try again", { reason: "stale_version" });
      }),
    ], {
      orgResponse: () => new Response(JSON.stringify(org({ version: moved ? 4 : 3 }, { notifications: { hold: !moved } })), { status: 200, headers: { "Content-Type": "application/json" } }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Turn off the hold" }));
    const first = await screen.findByRole("dialog");
    fireEvent.click(within(first).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(first).findByRole("button", { name: "Turn off the hold" }));
    expect(await within(first).findByText("Nothing to change: the hold is already off.")).toBeTruthy();
    held = deferred<void>();
    fireEvent.click(within(first).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // The company answers at once; the status, where the card's button reads the hold, is still out.
    await waitFor(() => expect(callsTo(api.routes.getOrg)).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Turn off the hold" }));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
    held.resolve();
    const dialog = await screen.findByRole("dialog", { name: "Hold holder mail" });
    expect(screen.getByRole("button", { name: "Hold holder mail", hidden: true })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps a switch's dialog open while the company is read again for something else, such as an export ending", async () => {
    const started = deferred<void>();
    let held: ReturnType<typeof deferred<void>> | null = null;
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()),
      mailLists(),
      staffList(),
      archiveStatus(),
      mock(api.routes.startExport, async () => {
        await started.promise;
        return apiError(409, "conflict", "Another export is running", { reason: "state_changed" });
      }),
    ], {
      orgResponse: async () => {
        if (held) await held.promise;
        return new Response(JSON.stringify(org()), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    });
    const exporting = await screen.findByRole("button", { name: "Export the archive" });
    await waitFor(() => expect(exporting.hasAttribute("disabled")).toBe(false));
    fireEvent.click(exporting);
    fireEvent.click(screen.getByRole("button", { name: "Freeze the records" }));
    const dialog = await screen.findByRole("dialog", { name: "Freeze the records" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect((await within(dialog).findByLabelText("Review")).textContent).toContain("nobody records changes in this company");

    // The export stops, and its card reads the company again: the dialog under review stays as it is.
    held = deferred<void>();
    started.resolve();
    await waitFor(() => expect(callsTo(api.routes.getOrg)).toHaveLength(2));
    expect(screen.getByRole("dialog", { name: "Freeze the records" })).toBe(dialog);
    held.resolve();
    await waitFor(() => expect(callsTo(api.routes.getArchiveStatus)).toHaveLength(2));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(screen.getByRole("dialog", { name: "Freeze the records" })).toBe(dialog);
    expect(within(dialog).getByLabelText("Review").textContent).toContain("nobody records changes in this company");
  });

  it("is an app admin's alone", async () => {
    const handlers: MockHandler[] = [mock(api.routes.getSystemStatus, status()), mailLists(), staffList(), archiveStatus()];
    const { callsTo } = renderPage("system", handlers, { role: "editor" });
    expect(await screen.findByText(/Only an app admin/)).toBeTruthy();
    expect(callsTo(api.routes.getSystemStatus)).toHaveLength(0);
    expect(callsTo(api.routes.listNotifications)).toHaveLength(0);
    expect(callsTo(api.routes.getApprovedStaff)).toHaveLength(0);
    expect(callsTo(api.routes.getArchiveStatus)).toHaveLength(0);
  });
});

describe("the company archive on the System page", () => {
  const LEASE = { leaseId: "0190a0b0-c000-7000-8000-00000000c001", token: "t".repeat(43) };
  const STARTED = { ...LEASE, expiresAt: Date.UTC(2026, 9, 21, 9, 10), snapshot: { ledger: { seq: 3, headHash: "a".repeat(64) }, auditOrgSeq: 9, counts: {} } };
  const IMPORT_ID = "0190a0b0-c000-7000-8000-00000000b001";

  /** The browser's download: the blobs made and the names saved. */
  function downloads() {
    const blobs: Blob[] = [];
    const names: string[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn((blob: Blob) => { blobs.push(blob); return "blob:archive"; }), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    return { blobs, names };
  }

  /** The export button, once the card has read the status (it is disabled until then). */
  async function exportButton(): Promise<HTMLElement> {
    const button = await screen.findByRole("button", { name: "Export the archive" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    return button;
  }

  /** The Incident freeze card, by its button (not frozen for an incident). */
  function incidentCard(): HTMLElement {
    return screen.getByRole("button", { name: "Freeze the records" }).closest("section")!;
  }

  /** Every table a page at a time (the holders in two), as the export routes answer under the lease. */
  function exportRows(): MockHandler {
    const tables = companyTables(ORG_ID);
    return mock(api.routes.exportRows, (request: MockRequest) => {
      const { table, after } = request.body as { table: string; after: unknown[] | null };
      const rows = tables[table] ?? [];
      if (table === "stakeholders" && after === null) return { rows, next: [String(rows[0]!.id)] };
      return { rows: after === null ? rows : [], next: null };
    });
  }

  it("exports the company into a zip made in the browser, and saves it", async () => {
    const saved = downloads();
    const finish = deferred<void>();
    let exportedAt: number | null = null;
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()), mailLists(), staffList(),
      mock(api.routes.getArchiveStatus, () => ({ lease: null, lastExportAt: exportedAt, exportDue: exportedAt === null, arrival: null })),
      mock(api.routes.startExport, STARTED),
      exportRows(),
      mock(api.routes.exportDocument, () => documentResponse()),
      mock(api.routes.finishExport, async () => {
        await finish.promise;
        exportedAt = Date.UTC(2026, 9, 21, 9);
        return { exportedAt };
      }),
    ]);
    const card = (await screen.findByRole("heading", { name: "Company archive" })).closest("section")!;
    expect(await within(card).findByText("None yet")).toBeTruthy();
    expect(within(card).getByText("Due")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Export the archive" }));
    expect(await within(card).findByRole("progressbar", { name: "Export progress" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Exporting…" }).hasAttribute("disabled")).toBe(true);
    await waitFor(() => expect(callsTo(api.routes.finishExport)).toHaveLength(1));
    expect(within(card).getByText(/^Reading documents/)).toBeTruthy();
    finish.resolve();
    expect(await screen.findByText(/^Archive saved as acme-robotics archive \d{4}-\d{2}-\d{2}\.zip$/)).toBeTruthy();
    expect(saved.names).toEqual([expect.stringMatching(/^acme-robotics archive \d{4}-\d{2}-\d{2}\.zip$/)]);

    // Every table was read under the lease, the holders in two pages; the document once.
    const reads = callsTo(api.routes.exportRows).map((call) => call.body as { table: string; leaseId: string; token: string });
    expect(reads.every((body) => body.leaseId === LEASE.leaseId && body.token === LEASE.token)).toBe(true);
    expect(reads.map((body) => body.table)).toEqual(archive.ARCHIVE_TABLES.flatMap((table) => (table.name === "stakeholders" ? [table.name, table.name] : [table.name])));
    expect(callsTo(api.routes.exportDocument)).toHaveLength(1);
    expect(callsTo(api.routes.endExport)).toHaveLength(0);

    // The saved zip opens as an archive of this company, and Finish recorded its manifest.
    const contents = await archive.readArchive(new Uint8Array(await saved.blobs[0]!.arrayBuffer()));
    expect(contents.manifest).toMatchObject({ source: "export", orgId: ORG_ID, ledger: STARTED.snapshot.ledger, auditOrgSeq: 9 });
    expect(contents.tables.stakeholders).toHaveLength(1);
    expect(contents.manifest.documents).toEqual([{ id: companyTables(ORG_ID).documents![0]!.id, sha256: DOCUMENT_SHA256, bytes: 32 }]);
    expect(callsTo(api.routes.finishExport)[0]!.body).toEqual({ ...LEASE, manifestSha256: contents.manifestSha256 });
    await waitFor(() => expect(within(card).queryByText("Due")).toBeNull());
    expect(within(card).queryByText("None yet")).toBeNull();
  });

  it("ends the lease at once when an export stops, and saves nothing", async () => {
    const saved = downloads();
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, status()), mailLists(), staffList(), archiveStatus(),
      mock(api.routes.startExport, STARTED),
      exportRows(),
      mock(api.routes.exportDocument, () => documentResponse(new TextEncoder().encode("%PDF-1.7 a different file of 32 b"))),
      mock(api.routes.endExport, () => new Response(null, { status: 204 })),
    ]);
    fireEvent.click(await exportButton());
    expect(await screen.findByText("The export stopped")).toBeTruthy();
    const alert = screen.getByText("The export stopped").closest("[role=alert]")!;
    expect(alert.textContent).toMatch(/A document's bytes don't match its record \(.+\): export again The freeze is lifted; export again\.$/);
    expect(realCalls(callsTo(api.routes.endExport)).map((call) => call.body)).toEqual([{ leaseId: LEASE.leaseId }]);
    expect(callsTo(api.routes.finishExport)).toHaveLength(0);
    expect(saved.blobs).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Export the archive" }).hasAttribute("disabled")).toBe(false);
  });

  it("shows another admin's export, which an app admin can end", async () => {
    let lease: api.ArchiveStatus["lease"] = {
      leaseId: LEASE.leaseId, holder: { userId: "user-avery", email: "avery@example.test", name: "Avery Example" },
      startedAt: Date.UTC(2026, 9, 21, 9), expiresAt: Date.UTC(2026, 9, 21, 9, 10), mine: false,
    };
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, () => status({ frozen: lease ? "export" : null })), mailLists(), staffList(),
      mock(api.routes.getArchiveStatus, () => ({ lease, lastExportAt: null, exportDue: false, arrival: null })),
      mock(api.routes.endExport, () => {
        lease = null;
        return new Response(null, { status: 204 });
      }),
    ], { orgOverrides: [{ frozen: "export" }] });
    const banner = (await screen.findByText("Another app admin is exporting")).closest("div")!.parentElement!;
    expect(banner.textContent).toContain("Avery Example started it");
    expect(screen.getByRole("button", { name: "Export the archive" }).hasAttribute("disabled")).toBe(true);
    // The incident card says the company is frozen, but not for an incident, and offers no way to lift it.
    expect(within(incidentCard()).getByText(/^Not frozen for an incident\./)).toBeTruthy();
    expect(within(incidentCard()).getByText(`${api.FREEZE_TEXT.export}.`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "End the export" }));
    expect(await screen.findByText("Export ended")).toBeTruthy();
    expect(realCalls(callsTo(api.routes.endExport)).map((call) => call.body)).toEqual([{ leaseId: LEASE.leaseId }]);
    await waitFor(() => expect(screen.queryByText("Another app admin is exporting")).toBeNull());
    expect(screen.getByRole("button", { name: "Export the archive" }).hasAttribute("disabled")).toBe(false);
  });

  it("releases a restored company only once its name is typed", async () => {
    let status_: api.ArchiveImportStatus = "arrived";
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, () => status({ frozen: status_ === "arrived" ? "arrival" : null })), mailLists(), staffList(),
      mock(api.routes.getArchiveStatus, () => ({
        lease: null, lastExportAt: null, exportDue: false,
        arrival: { importId: IMPORT_ID, status: status_, arrivedAt: Date.UTC(2026, 9, 21, 8), version: status_ === "arrived" ? 6 : 7 },
      })),
      mock(api.routes.releaseArchiveImport, () => {
        status_ = "released";
        return api.archiveImportSchema.parse({
          id: IMPORT_ID, orgId: ORG_ID, displayName: "Acme Robotics", status: "released", idMode: "keep", manifestSha256: "b".repeat(64), stepCount: 1,
          stepsDone: 1, missingDocuments: [], finish: { phase: "arrive", problems: [] }, createdAt: Date.UTC(2026, 9, 21, 7), arrivedAt: Date.UTC(2026, 9, 21, 8), version: 7,
        });
      }),
    ], { orgOverrides: [{ frozen: "arrival" }] });
    expect(await screen.findByText("Check the restored company, then release it")).toBeTruthy();
    expect(screen.getByText("Waiting for release")).toBeTruthy();
    expect(within(incidentCard()).getByText(`${api.FREEZE_TEXT.arrival}.`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export the archive" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Release the company" }));
    const dialog = await screen.findByRole("dialog", { name: "Release the restored company" });
    const release = within(dialog).getByRole("button", { name: "Release" });
    expect(release.hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type Acme Robotics to confirm"), { target: { value: "Acme" } });
    expect(release.hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type Acme Robotics to confirm"), { target: { value: "Acme Robotics" } });
    expect(release.hasAttribute("disabled")).toBe(false);
    fireEvent.click(release);
    expect(await screen.findByText("Company released")).toBeTruthy();
    const [call] = realCalls(callsTo(api.routes.releaseArchiveImport));
    expect(call!.params).toEqual({ importId: IMPORT_ID });
    expect(call!.body).toEqual({ version: 6, confirmation: "Acme Robotics" });
    await waitFor(() => expect(screen.queryByText("Check the restored company, then release it")).toBeNull());
    expect(screen.getByText(/^Released · arrived/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the abandon dialog open with the server's refusal", async () => {
    renderPage("system", [
      mock(api.routes.getSystemStatus, status({ frozen: "arrival" })), mailLists(), staffList(),
      archiveStatus({ arrival: { importId: IMPORT_ID, status: "arrived", arrivedAt: Date.UTC(2026, 9, 21, 8), version: 6 } }),
      mock(api.routes.abandonArchiveImport, () => apiError(409, "conflict", "This import changed since the page read it. Reload it and try again.", { reason: "state_changed" })),
    ], { orgOverrides: [{ frozen: "arrival" }] });
    fireEvent.click(await screen.findByRole("button", { name: "Abandon it" }));
    const dialog = await screen.findByRole("dialog", { name: "Abandon the restore" });
    fireEvent.change(within(dialog).getByLabelText("Type Acme Robotics to confirm"), { target: { value: "Acme Robotics" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Abandon" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Abandon the restore" })).toBeTruthy();
  });
});

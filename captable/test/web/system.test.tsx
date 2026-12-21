import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { api } from "#shared";
import { org, ORG_ID } from "./support/acme.ts";
import { realCalls } from "./support/flows.ts";
import { mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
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

const REPORT: api.LedgerVerification = {
  orgId: ORG_ID, checkedAt: Date.UTC(2026, 9, 21, 20), ledgerSeq: 412, ledgerHeadHash: "a".repeat(64), ok: true,
  checks: (["payload_hashes", "chain", "seals", "replay", "dependencies", "checkpoints", "documents"] as const).map((name) => ({ name, ok: true, problems: [] })),
};

describe("the System page", () => {
  it("shows an app admin the last check's problems, the checkpoint and each job's last run", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList()]);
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
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList()]);
    const card = (await screen.findByRole("heading", { name: "Sealed values" })).closest("section") as HTMLElement;
    expect(within(card).getByText("Current version v2")).toBeTruthy();
    expect(within(card).getByText("v1: 1 · v2: 3")).toBeTruthy();
    expect(within(card).queryByText("Can't be opened")).toBeNull();
  });

  it("says the credential key is missing, and how many sealed values can't be opened", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status({ sealedValues: { ring: "missing", currentVersion: null, byVersion: [{ version: 1, count: 2 }], unreadable: 1 } })), mailLists(), staffList()]);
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
    renderPage("system", [mock(api.routes.getSystemStatus, status({ frozen: "incident" })), mailLists(), staffList()], { orgOverrides: [{}, { incident: { readOnly: true } }] });
    expect((await screen.findAllByText(`${api.FREEZE_TEXT.incident}.`)).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByRole("button", { name: "Lift the freeze" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verify now" })).toBeTruthy();
  });

  it("shows the outbox and the hold, and keeps held mail from being released while the hold is on", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList()]);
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

  it("while frozen, offers no write buttons elsewhere", async () => {
    renderPage("company", [mock(api.routes.getPaymentInstructions, { active: null, proposed: null, history: [] }), mock(api.routes.listSignatories, { items: [] }), mock(api.routes.listEsignTemplates, { esignReady: false, items: [] }), mock(api.routes.getEsignConnection, {
      status: "connected", origin: "http://localhost:3001", clientId: "sa_example", secret: { setAt: Date.UTC(2026, 9, 2, 17), setBy: "Avery Example" }, enabled: true, stopped: null, lastTest: null,
      updatedAt: Date.UTC(2026, 9, 2, 17), updatedBy: "Avery Example", version: 1,
    })], { orgOverrides: [{}, { incident: { readOnly: true } }] });
    expect(await screen.findByText("Decimals for share quantities")).toBeTruthy();
    expect(await screen.findByText("sa_example")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit the e-signature connection" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Test the e-signature connection" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit the display decimals" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit when due items are processed" })).toBeNull();
  });

  it("shows the people seen with staff access, and how each compares with the approved staff list", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status()), mailLists(), staffList()]);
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

  it("is an app admin's alone", async () => {
    const handlers: MockHandler[] = [mock(api.routes.getSystemStatus, status()), mailLists(), staffList()];
    const { callsTo } = renderPage("system", handlers, { role: "editor" });
    expect(await screen.findByText(/Only an app admin/)).toBeTruthy();
    expect(callsTo(api.routes.getSystemStatus)).toHaveLength(0);
    expect(callsTo(api.routes.listNotifications)).toHaveLength(0);
    expect(callsTo(api.routes.getApprovedStaff)).toHaveLength(0);
  });
});

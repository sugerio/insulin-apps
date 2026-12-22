import "./setup.ts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { api } from "#shared";
import { IDS, securitiesStatus, securityList, stockPlan, uuid } from "./support/acme.ts";
import { DIFF_A, DIFF_B, attach, choose, click, commandRoute, dryRuns, errorOf, field, keysOf, realCalls, refused, result, stale, staleVersion, type, unavailable, uploads, waitForCalls, LOST, expectSentAsPreviewed } from "./support/flows.ts";
import { mock, type MockHandler, type MockRequest } from "./support/mockApi.ts";
import { ECHO, STAKEHOLDER_DETAILS } from "./support/securities.ts";
import { base, renderPage } from "./support/render.tsx";

// Terminate stakeholder: the four steps, the server's termination preview per security, the dry
// run of the command (or of the schedule for a future date), and the write cycle; and cancelling a scheduled one.

const previews: Record<string, api.TerminationPreview> = {
  [IDS.opt1]: { securityId: IDS.opt1, terminationDate: "2026-10-21", terminationType: "voluntary", vestingStopDate: "2026-10-21", vested: "268750", unvested: "31250", exercisable: "218750", repurchaseable: "0", contractualDeadline: "2027-01-21", isoDeadline: "2027-01-21" },
  [IDS.opt49]: { securityId: IDS.opt49, terminationDate: "2026-10-21", terminationType: "voluntary", vestingStopDate: "2026-10-21", vested: "0", unvested: "50000", exercisable: "0", repurchaseable: "0", contractualDeadline: null, isoDeadline: null },
};

const preview = (overrides: Partial<api.CommandResult> = {}) => result({
  transactions: [
    { id: null, seq: null, type: "X_STAKEHOLDER_TERMINATION", effectiveDate: "2026-10-21", securityId: null, quantity: null },
    { id: null, seq: null, type: "TX_EQUITY_COMPENSATION_CANCELLATION", effectiveDate: "2026-10-21", securityId: IDS.opt1, quantity: "31250" },
    { id: null, seq: null, type: "TX_EQUITY_COMPENSATION_CANCELLATION", effectiveDate: "2026-10-21", securityId: IDS.opt49, quantity: "50000" },
  ],
  changes: [
    { entity: "deadline", id: IDS.opt1, before: null, after: { contractual: "2027-01-21", iso: "2027-01-21", repurchase: null } },
    { entity: "stakeholder", id: IDS.daniel, before: { relationship: "employee", termination: null, leaves: [] }, after: { relationship: "ex_employee", termination: { date: "2026-10-21", type: "voluntary", vestingStopDate: "2026-10-21" }, leaves: [] } },
    { entity: "pool", id: IDS.plan, before: { poolSize: "4500000", equityOutstanding: "4039250", equityRetired: "0", availableToGrant: "460750" }, after: { poolSize: "4500000", equityOutstanding: "3958000", equityRetired: "0", availableToGrant: "542000" } },
  ],
  notifications: [{ type: "stakeholder.exit_summary", recipients: 2, held: true }],
  ...overrides,
});
const recorded = result({ ...preview(), commandId: uuid(30, 3), dryRun: false, ledgerSeq: 413 }, true);

function handlers(...routes: MockHandler[]): MockHandler[] {
  return [
    mock(api.routes.getStakeholder, (request: MockRequest) => STAKEHOLDER_DETAILS[request.params.id!]),
    mock(api.routes.getStakeholderHoldings, (request: MockRequest) => ({ ...ECHO, items: securityList().items.filter((item) => item.stakeholderId === request.params.id) })),
    mock(api.routes.getTerminationPreview, (request: MockRequest) => ({ ...previews[request.params.id!]!, terminationDate: request.query.get("terminationDate")!, vestingStopDate: request.query.get("vestingStopDate")! })),
    mock(api.routes.getStockPlan, stockPlan()),
    uploads(),
    ...routes,
  ];
}

async function toStep4(date = "2026-10-21") {
  await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
  type(/Termination date/, date);
  click("Next");
  await screen.findByRole("table", { name: "Vesting outcome" });
  click("Next");
  await screen.findByRole("table", { name: "Windows" });
  click("Next");
  await screen.findByRole("heading", { name: /4\. Review/ });
}

describe("terminate stakeholder", () => {
  it("checks each step before moving on", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: preview() });
    const { callsTo } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
    type(/Vesting stop date/, "2026-10-25");
    type(/Personal e-mail for after they leave/, "daniel.home");
    click("Next");
    expect(errorOf(/Vesting stop date/)).toBe("The vesting stop date may be earlier than the termination date, never later.");
    expect(errorOf(/Personal e-mail for after they leave/)).toBe("Enter a valid e-mail address.");
    type(/Vesting stop date/, "2026-10-21");
    type(/Personal e-mail for after they leave/, "");
    click("Next");
    const outcome = await screen.findByRole("table", { name: "Vesting outcome" });
    expect(within(outcome).getAllByRole("row")[1]!.textContent).toContain("268,750");
    expect(within(outcome).getAllByRole("row")[2]!.textContent).toContain("50,000 (whole grant)");
    choose("Acceleration for OPT-1", "manual");
    click("Next");
    expect(await screen.findByText("Enter the quantity to accelerate.")).toBeTruthy();
    expect(callsTo(api.routes.terminateStakeholder)).toHaveLength(0);
  }, 60_000);

  it("shows the windows from the server's termination preview, then the dry run figure for figure", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: preview() });
    const { callsTo } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
    click("Next");
    await screen.findByRole("table", { name: "Vesting outcome" });
    click("Next");
    const windows = await screen.findByRole("table", { name: "Windows" });
    expect(field("Contractual deadline OPT-1").value).toBe("2027-01-21");
    expect(within(windows).getByText("Same date")).toBeTruthy();
    expect(within(windows).getByText("3 months after voluntary termination (grant)")).toBeTruthy();
    expect(within(windows).getByText("Cancelled in full")).toBeTruthy();
    click("Next");
    await waitForCalls(() => dryRuns(callsTo(api.routes.terminateStakeholder)), 1);
    expect(dryRuns(callsTo(api.routes.terminateStakeholder))[0]!.body).toEqual({
      stakeholderId: IDS.daniel, terminationDate: "2026-10-21", terminationType: "voluntary", vestingStopDate: "2026-10-21", relationshipAfter: "ex_employee",
      exitSummary: true, accelerations: [], deadlineExtensions: [], repurchaseDeadlines: [],
    });
    const panel = await screen.findByRole("region", { name: "Server preview" });
    const rows = within(within(panel).getByRole("table", { name: "Transactions" })).getAllByRole("row").map((row) => row.textContent);
    expect(rows.slice(1)).toEqual(["TerminationOct 21, 2026——", "Option cancellationOct 21, 2026OPT-131,250", "Option cancellationOct 21, 2026OPT-4950,000"]);
    expect(within(panel).getByRole("region", { name: "2023 Equity Incentive Plan — pool" }).textContent).toContain("Available to grant460,750→542,000");
    expect(within(panel).getByRole("region", { name: "Daniel Achterberg" }).textContent).toContain("RelationshipEmployee→Ex Employee");
    expect(within(panel).getByRole("region", { name: "OPT-1 — exercise deadlines" }).textContent).toContain("Contractual deadline—→Jan 21, 2027");
    // The mail the server would write, held while the company's holder-mail hold is on (a new company's default).
    expect(within(panel).getByRole("region", { name: "E-mails" }).textContent).toContain("Exit summary to 2 addresses · held while holder mail is on hold");
    const summary = screen.getByRole("checkbox", { name: /E-mail the exit summary/ });
    expect(summary.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/E-mail the exit summary to daniel\.achterberg@mailbox\.example, daniel@acmerobotics\.example · held while holder mail is on hold/)).toBeTruthy();
  }, 60_000);

  it("previews again without the exit summary when it is unticked, and records it so", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, {
      preview: (request: MockRequest) => preview((request.body as { exitSummary: boolean }).exitSummary ? {} : { notifications: [], diffSha256: DIFF_B }),
      commit: recorded,
    });
    const { callsTo } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await toStep4();
    await screen.findByRole("region", { name: "E-mails" });
    fireEvent.click(screen.getByRole("checkbox", { name: /E-mail the exit summary/ }));
    await waitForCalls(() => dryRuns(callsTo(api.routes.terminateStakeholder)), 2);
    expect(dryRuns(callsTo(api.routes.terminateStakeholder))[1]!.body).toMatchObject({ exitSummary: false });
    await waitFor(() => expect(screen.queryByRole("region", { name: "E-mails" })).toBeNull());
    click("Terminate");
    await waitForCalls(() => realCalls(callsTo(api.routes.terminateStakeholder)), 1);
    expect(realCalls(callsTo(api.routes.terminateStakeholder))[0]!.body).toMatchObject({ exitSummary: false, expectedDiffSha256: DIFF_B });
  }, 60_000);

  it("says no exit summary goes to a stakeholder with no e-mail address", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: preview({ notifications: [] }) });
    // The first matching mock answers: this one comes before the page's usual stakeholder.
    renderPage(`stakeholders/${IDS.daniel}/terminate`, [mock(api.routes.getStakeholder, { ...STAKEHOLDER_DETAILS[IDS.daniel]!, emails: [] }), ...handlers(terminate)], { role: "admin_rw" });
    await toStep4();
    await screen.findByRole("region", { name: "Server preview" });
    expect(screen.getByText("Daniel Achterberg has no e-mail address on record, so no exit summary is sent.")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /exit summary/ })).toBeNull();
  }, 60_000);

  it("terminates with the reviewed seq, diff and key", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: preview(), commit: recorded });
    const { callsTo, router } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await toStep4();
    await screen.findByRole("region", { name: "Server preview" });
    click("Terminate");
    await waitFor(() => expect(router.state.location.pathname).toBe(`${base}/stakeholders/${IDS.daniel}`));
    const real = realCalls(callsTo(api.routes.terminateStakeholder))[0]!;
    expect(real.body).toMatchObject({ expectedLedgerSeq: 412, expectedDiffSha256: DIFF_A, acknowledge: [] });
    expect(real.body).toMatchObject({ exitSummary: true });
    expect(real.headers.get("Idempotency-Key")).toBeTruthy();
    expect(await screen.findByText("Daniel Achterberg terminated — 81,250 options cancelled")).toBeTruthy();
  }, 60_000);

  it("sends a refused dry run back to the step whose field the violation names", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: refused([{ code: "ACCELERATION_EXCEEDS_UNVESTED", message: "OPT-1 accelerates more than its 31250 unvested", securityId: IDS.opt1 }]) });
    renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
    click("Next");
    await screen.findByRole("table", { name: "Vesting outcome" });
    choose("Acceleration for OPT-1", "manual");
    type("Quantity to accelerate (OPT-1)", "1,000");
    type("Reason (OPT-1)", "Board approved a partial acceleration");
    await attach(/Acceleration document \(OPT-1\)/, "OPT-1 acceleration consent.pdf", "%PDF");
    click("Next");
    await screen.findByRole("table", { name: "Windows" });
    click("Next");
    expect(await screen.findByText("OPT-1 accelerates more than its 31250 unvested")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Vesting outcome" })).toBeTruthy();
  }, 60_000);

  it("retries a lost answer with the same Idempotency-Key", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: preview(), commit: [unavailable(), recorded] });
    const { callsTo, router } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await toStep4();
    await screen.findByRole("region", { name: "Server preview" });
    click("Terminate");
    expect(await screen.findByText(LOST)).toBeTruthy();
    // Nothing can be changed until the outcome is known.
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    click("Try again");
    await waitFor(() => expect(router.state.location.pathname).toBe(`${base}/stakeholders/${IDS.daniel}`));
    const real = realCalls(callsTo(api.routes.terminateStakeholder));
    const keys = keysOf(real);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(real[1]!.body).toEqual(real[0]!.body);
    expectSentAsPreviewed(dryRuns(callsTo(api.routes.terminateStakeholder))[0]!, real[0]!);
  }, 60_000);

  it("refreshes the preview on a stale ledger before terminating", async () => {
    const fresh = preview({ ledgerSeq: 416, diffSha256: DIFF_B, changes: [
      { entity: "pool", id: IDS.plan, before: { poolSize: "4500000", equityOutstanding: "4049250", equityRetired: "0", availableToGrant: "450750" }, after: { poolSize: "4500000", equityOutstanding: "3968000", equityRetired: "0", availableToGrant: "532000" } },
    ] });
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: [preview(), fresh], commit: [stale(), recorded] });
    const { callsTo, router } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(terminate), { role: "admin_rw" });
    await toStep4();
    await screen.findByRole("region", { name: "Server preview" });
    click("Terminate");
    expect(await screen.findByText("Review again")).toBeTruthy();
    expect((await screen.findByRole("region", { name: "2023 Equity Incentive Plan — pool" })).textContent).toContain("450,750→532,000");
    click("Terminate");
    await waitFor(() => expect(router.state.location.pathname).toBe(`${base}/stakeholders/${IDS.daniel}`));
    expect(realCalls(callsTo(api.routes.terminateStakeholder)).map((call) => (call.body as { expectedDiffSha256: string }).expectedDiffSha256)).toEqual([DIFF_A, DIFF_B]);
  }, 60_000);

  it("schedules a future termination through schedule-termination", async () => {
    const schedule = commandRoute(api.routes.scheduleTermination, {
      preview: { scheduledTerminationId: null, preview: preview() },
      commit: { scheduledTerminationId: uuid(12, 9), preview: preview({ created: { securityIds: [], scheduledTerminationIds: [uuid(12, 9)], vestingTermsIds: [] } }) },
    });
    const { callsTo } = renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(schedule), { role: "admin_rw" });
    await toStep4("2026-12-04");
    expect(screen.getByText("Scheduled termination — Dec 4, 2026")).toBeTruthy();
    // No scheduler: the termination is recorded once its date arrives, when an admin opens the app or processes due items.
    expect(screen.getByText(/recorded once that date arrives, the next time an admin opens Cap Table/)).toBeTruthy();
    expect(await screen.findByText("What happens on Dec 4, 2026")).toBeTruthy();
    click("Schedule termination");
    expect(await screen.findByText("Termination scheduled for Dec 4, 2026 — TERMINATING badge shown")).toBeTruthy();
    const real = realCalls(callsTo(api.routes.scheduleTermination))[0]!;
    expect(real.body).toMatchObject({ terminationDate: "2026-12-04", vestingStopDate: "2026-12-04", expectedLedgerSeq: 412, expectedDiffSha256: DIFF_A });
  }, 60_000);

  it("is closed to read-only admins, on the admin's own record, and when a termination is scheduled", async () => {
    renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(), { role: "admin_ro" });
    expect(await screen.findByText("You have read-only access")).toBeTruthy();
    renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(), { role: "admin_rw", ownStakeholderId: IDS.daniel });
    expect(await screen.findByText("This is your own record")).toBeTruthy();
    renderPage(`stakeholders/${IDS.mateo}/terminate`, handlers(), { role: "admin_rw" });
    expect(await screen.findByText("A termination is already scheduled")).toBeTruthy();
  }, 60_000);
});

describe("the hand-over of a leaver's sign-in", () => {
  const DOMAINS: Parameters<typeof renderPage>[2] = { role: "admin_rw", orgOverrides: [{}, { access: { ...api.DEFAULT_ORG_SETTINGS.access, companyEmailDomains: ["acmerobotics.example"] } }] };
  const companyOnly = { ...STAKEHOLDER_DETAILS[IDS.daniel]!, emails: STAKEHOLDER_DETAILS[IDS.daniel]!.emails.filter((email) => email.email === "daniel@acmerobotics.example") };
  const withCompanyOnly = (...routes: MockHandler[]) => [...handlers(...routes).filter((handler) => handler.route !== api.routes.getStakeholder), mock(api.routes.getStakeholder, companyOnly), mock(api.routes.listVestingTerms, { items: [] }), mock(api.routes.listDocuments, { items: [], nextCursor: null }), mock(api.routes.listOrgAudit, { items: [], nextCursor: null })];

  async function nextSteps() {
    click("Next");
    await screen.findByRole("table", { name: "Vesting outcome" });
    click("Next");
    await screen.findByRole("table", { name: "Windows" });
    click("Next");
  }

  it("adds a personal address in place of the company one, then offers to invite it to Cap Table", async () => {
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: preview(), commit: recorded });
    const invite = mock(api.routes.inviteStakeholders, { invitedAt: Date.UTC(2026, 9, 21, 20), invited: [{ stakeholderId: IDS.daniel, displayName: "Daniel Achterberg", emails: ["daniel.home@mailbox.example"] }], skipped: [] });
    const { callsTo } = renderPage(`stakeholders/${IDS.daniel}/terminate`, withCompanyOnly(terminate, invite), DOMAINS);
    await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
    expect(screen.getByText(/daniel@acmerobotics\.example stops signing in when the termination takes effect/)).toBeTruthy();
    type(/Personal e-mail for after they leave/, "daniel.next@acmerobotics.example");
    click("Next");
    expect(errorOf(/Personal e-mail for after they leave/)).toBe("Enter a personal address, not one at the company's e-mail domains.");
    type(/Personal e-mail for after they leave/, "Daniel.Home@mailbox.example");
    await nextSteps();
    const addresses = screen.getByRole("list", { name: "Sign-in addresses" });
    expect(addresses.textContent).toContain("daniel@acmerobotics.example stops signing in.");
    expect(addresses.textContent).toContain("daniel.home@mailbox.example is added as their own address that signs in.");
    await screen.findByRole("region", { name: "Server preview" });
    expect(screen.getByText(/E-mail the exit summary to daniel@acmerobotics\.example, daniel\.home@mailbox\.example/)).toBeTruthy();
    click("Terminate");
    expect(realCalls(callsTo(api.routes.terminateStakeholder))[0]!.body).toMatchObject({ futureAccessEmail: "daniel.home@mailbox.example" });
    expect(dryRuns(callsTo(api.routes.terminateStakeholder))[0]!.body).toMatchObject({ futureAccessEmail: "daniel.home@mailbox.example" });

    fireEvent.click(await screen.findByRole("button", { name: "Invite daniel.home@mailbox.example to Cap Table" }));
    const dialog = await screen.findByRole("dialog", { name: "Invite to Cap Table" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Record the invitation" }));
    const done = await screen.findByRole("dialog", { name: "Invite them on the platform" });
    expect(done.textContent).toContain("daniel.home@mailbox.example");
    fireEvent.click(within(done).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Invite daniel.home@mailbox.example to Cap Table" })).toBeNull());
  }, 60_000);

  it("asks nothing when they already have a personal address, and shows the server's refusal on the field", async () => {
    renderPage(`stakeholders/${IDS.daniel}/terminate`, handlers(), DOMAINS);
    await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
    expect(screen.queryByLabelText(/Personal e-mail for after they leave/)).toBeNull();
    cleanup();
    const terminate = commandRoute(api.routes.terminateStakeholder, { preview: refused([{ code: "SECOND_PERSONAL_EMAIL", message: "They already have a personal address: change it on their stakeholder page instead" }]) });
    renderPage(`stakeholders/${IDS.daniel}/terminate`, withCompanyOnly(terminate), DOMAINS);
    await screen.findByRole("heading", { name: "Terminate Daniel Achterberg", level: 1 });
    type(/Personal e-mail for after they leave/, "daniel.home@mailbox.example");
    await nextSteps();
    // The refusal sends the admin back to step 1, where the field shows it.
    await waitFor(() => expect(errorOf(/Personal e-mail for after they leave/)).toBe("They already have a personal address: change it on their stakeholder page instead"));
  }, 60_000);
});

describe("cancel a scheduled termination", () => {
  const status = (version: number) => securitiesStatus({ scheduledTerminations: [{ id: uuid(12, 1), stakeholderId: IDS.mateo, terminationDate: "2026-12-04", type: "voluntary", securitiesAffected: 3, unvestedToCancel: "89375", version }] });
  const cancelled = (version: number): api.ScheduledTermination => ({
    id: uuid(12, 1), stakeholderId: IDS.mateo, terminationDate: "2026-12-04", terminationType: "voluntary", vestingStopDate: "2026-12-04", status: "CANCELLED",
    appliedCommandId: null, cancelledBy: "Rachel Ostrowski", cancelledAt: Date.UTC(2026, 9, 21), cancelNote: "Employee decided to stay", createdBy: "Morgan Ellis", createdAt: Date.UTC(2026, 9, 15), version,
  });

  it("cancels with the version read and a reason, and reads the version again after a stale answer", async () => {
    let reads = 0;
    const cancel = commandRoute(api.routes.cancelScheduledTermination, { commit: [staleVersion(), cancelled(3)] });
    const { callsTo } = renderPage(`stakeholders/${IDS.mateo}`, [
      mock(api.routes.getStakeholder, (request: MockRequest) => STAKEHOLDER_DETAILS[request.params.id!]),
      mock(api.routes.getStakeholderHoldings, { ...ECHO, items: [] }),
      mock(api.routes.listVestingTerms, { items: [] }),
      mock(api.routes.listDocuments, { items: [], nextCursor: null }),
      mock(api.routes.listOrgAudit, { items: [], nextCursor: null }),
      mock(api.routes.getSecuritiesStatus, () => status(++reads === 1 ? 1 : 2)),
      cancel,
    ]);
    await screen.findByRole("heading", { name: /Mateo Villalobos/, level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Reverse scheduled termination/ }));
    // The dialog reads the queue first, then shows its form.
    fireEvent.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByText("A reason is required.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Employee decided to stay" } });
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByText(/the 89,375 unvested options it would cancel stay outstanding/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel scheduled termination" }));
    expect(await screen.findByText("Review again")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel scheduled termination" }));
    expect(await screen.findByText("Scheduled termination cancelled — Mateo Villalobos stays active")).toBeTruthy();
    const calls = callsTo(api.routes.cancelScheduledTermination);
    expect(calls.map((call) => call.body)).toEqual([
      { scheduledTerminationId: uuid(12, 1), version: 1, note: "Employee decided to stay" },
      { scheduledTerminationId: uuid(12, 1), version: 2, note: "Employee decided to stay" },
    ]);
    // The version read again makes a new body, so it gets a new key.
    expect(keysOf(calls)[1]).not.toBe(keysOf(calls)[0]);
  }, 60_000);

  it("is offered to every admin, and to no editor", async () => {
    const pageHandlers = [
      mock(api.routes.getStakeholder, (request: MockRequest) => STAKEHOLDER_DETAILS[request.params.id!]),
      mock(api.routes.getStakeholderHoldings, { ...ECHO, items: [] }),
      mock(api.routes.listVestingTerms, { items: [] }),
    ];
    renderPage(`stakeholders/${IDS.mateo}`, pageHandlers, { role: "admin_rw" });
    await screen.findByRole("heading", { name: /Mateo Villalobos/, level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Reverse scheduled termination/ })).toBeTruthy();
    cleanup();
    renderPage(`stakeholders/${IDS.mateo}`, pageHandlers, { role: "admin_ro" });
    await screen.findByRole("heading", { name: /Mateo Villalobos/, level: 1 });
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  }, 60_000);
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { api } from "#shared";
import { org, ORG_ID } from "./support/acme.ts";
import { realCalls } from "./support/flows.ts";
import { mock, type MockHandler } from "./support/mockApi.ts";
import { renderPage } from "./support/render.tsx";

// Company › System, for an app admin: the freeze, the ledger checks with "Verify now", and the
// platform's scheduled jobs. A frozen company shows why in a banner, offers no write buttons, and keeps this page open.

function status(overrides: Partial<api.SystemStatus> = {}): api.SystemStatus {
  return api.systemStatusSchema.parse({
    orgId: ORG_ID,
    frozen: null,
    dueWorkOnTick: true,
    jobs: [
      { job: "due-work", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "ok" },
      { job: "daily-checks", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "cut_off" },
      { job: "housekeeping", lastStartedAt: null, lastFinishedAt: null, lastStatus: null },
      { job: "usage-report", lastStartedAt: Date.UTC(2026, 9, 21, 8, 20), lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "error" },
    ],
    dueWork: { lastLocalDate: "2026-10-21", lastFinishedAt: Date.UTC(2026, 9, 21, 8, 20), lastStatus: "ok", lastError: null },
    dailyChecks: { lastLocalDate: "2026-10-20", lastFinishedAt: Date.UTC(2026, 9, 20, 8, 20), lastStatus: "error", lastError: "checkpoints" },
    lastCheckpoint: { localDate: "2026-10-20", ledgerSeq: 412, ledgerHeadHash: "a".repeat(64), createdAt: Date.UTC(2026, 9, 20, 8, 20) },
    lastVerification: {
      kind: "daily", checkedAt: Date.UTC(2026, 9, 20, 8, 20), ok: false, ledgerSeq: 412, failedChecks: ["checkpoints"],
      problems: ["The audit rows covered by the checkpoint of 2026-10-19 have changed"],
    },
    ...overrides,
  });
}

const REPORT: api.LedgerVerification = {
  orgId: ORG_ID, checkedAt: Date.UTC(2026, 9, 21, 20), ledgerSeq: 412, ledgerHeadHash: "a".repeat(64), ok: true,
  checks: (["payload_hashes", "chain", "seals", "replay", "dependencies", "checkpoints", "documents"] as const).map((name) => ({ name, ok: true, problems: [] })),
};

describe("the System page", () => {
  it("shows an app admin the last check's problems, the checkpoint and each job's last run", async () => {
    renderPage("system", [mock(api.routes.getSystemStatus, status())]);
    expect(await screen.findByText("Found a problem")).toBeTruthy();
    expect(screen.getByText(/Failed:/).parentElement!.textContent).toContain("Checkpoints");
    expect(screen.getByText("The audit rows covered by the checkpoint of 2026-10-19 have changed")).toBeTruthy();
    expect(screen.getByText("Oct 20, 2026 · seq 412")).toBeTruthy();
    const jobs = screen.getByRole("table", { name: "Scheduled jobs" });
    const rows = within(jobs).getAllByRole("row").slice(1).map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
    expect(rows.map((row) => [row[0], row[2]])).toEqual([
      ["Due items", "Finished"], ["Daily ledger checks", "Out of time, resumes next tick"], ["Housekeeping", "—"], ["Usage report", "Failed"],
    ]);
    expect(screen.getByText("Last daily-check problem")).toBeTruthy();
  });

  it("verifies the ledger now, and reads the page again", async () => {
    let reads = 0;
    const { callsTo } = renderPage("system", [
      mock(api.routes.getSystemStatus, () => {
        reads += 1;
        return reads === 1 ? status() : status({ lastVerification: { kind: "on_demand", checkedAt: REPORT.checkedAt, ok: true, ledgerSeq: 412, failedChecks: [], problems: [] } });
      }),
      mock(api.routes.verifyLedger, REPORT),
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
    renderPage("system", [mock(api.routes.getSystemStatus, status({ frozen: "incident" }))], { orgOverrides: [{}, { incident: { readOnly: true } }] });
    expect((await screen.findAllByText(`${api.FREEZE_TEXT.incident}.`)).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByRole("button", { name: "Lift the freeze" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verify now" })).toBeTruthy();
  });

  it("while frozen, offers no write buttons elsewhere", async () => {
    renderPage("company", [mock(api.routes.getPaymentInstructions, null), mock(api.routes.listSignatories, { items: [] })], { orgOverrides: [{}, { incident: { readOnly: true } }] });
    expect(await screen.findByText("Decimals for share quantities")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit the display decimals" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit when due items are processed" })).toBeNull();
  });

  it("is an app admin's alone", async () => {
    const handlers: MockHandler[] = [mock(api.routes.getSystemStatus, status())];
    const { callsTo } = renderPage("system", handlers, { role: "editor" });
    expect(await screen.findByText(/Only an app admin/)).toBeTruthy();
    expect(callsTo(api.routes.getSystemStatus)).toHaveLength(0);
  });
});

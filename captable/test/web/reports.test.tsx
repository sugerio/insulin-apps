import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "#shared";
import { TODAY } from "./support/acme.ts";
import { apiError, mock, type MockRequest } from "./support/mockApi.ts";
import { base, renderPage } from "./support/render.tsx";

// Company › Reports: every export the server produces, each saved as a download (a blob and `<a download>`, which the
// console's sandboxed frame allows), never opened in a new window.

function attachment(name: string): Response {
  return new Response("PK", {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}

describe("reports", () => {
  it("lists every export with the formats it comes in, and is reachable from the Company group", async () => {
    renderPage("reports", []);
    const table = await screen.findByRole("table", { name: "Reports" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell")[0]!.textContent?.replace("As of the date above", ""))).toEqual([
      "Cap table", "Raw cap table", "Stakeholders", "Vesting details", "Exercise history", "Audit log",
    ]);
    expect(within(rows[5]!).getAllByRole("button").map((button) => button.textContent?.trim())).toEqual(["CSV"]);
    expect(within(rows[1]!).getAllByRole("button").map((button) => button.textContent?.trim())).toEqual(["CSV", "Excel", "JSON"]);
    expect(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Company" }).getAttribute("aria-current")).toBe("true");
    const section = screen.getByRole("navigation", { name: "Section" });
    expect(within(section).getByRole("link", { name: "Reports" }).getAttribute("href")).toBe(`${base}/reports`);
    expect(within(section).getByRole("link", { name: "Reports" }).getAttribute("aria-current")).toBe("page");
  });

  it("downloads a report as of the chosen date, with personal data for those who may see it", async () => {
    const createObjectURL = vi.fn(() => "blob:report");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { callsTo } = renderPage("reports", [mock(api.routes.runReport, (request: MockRequest) => attachment(`AcmeRobotics_CapTable_${request.query.get("asOf")}.xlsx`))]);
    fireEvent.change(await screen.findByLabelText("As of"), { target: { value: "2025-12-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Download the cap table as Excel" }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const [call] = callsTo(api.routes.runReport);
    expect(call!.url.pathname).toBe(`${base.replace("/companies", "/api/orgs")}/reports/cap-table`);
    expect(Object.fromEntries(call!.query)).toEqual({ format: "xlsx", asOf: "2025-12-31", includePii: "true" });
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it("asks for no date on the whole logs, and leaves personal data out for editors who may not see it", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:report"), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { callsTo } = renderPage("reports", [mock(api.routes.runReport, () => attachment(`AcmeRobotics_AuditLog_${TODAY}.csv`))], { role: "admin_ro" });
    expect(await screen.findByText(/Personal data .* is left out for your access level/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download the audit log as CSV" }));
    await waitFor(() => expect(callsTo(api.routes.runReport)).toHaveLength(1));
    expect(Object.fromEntries(callsTo(api.routes.runReport)[0]!.query)).toEqual({ format: "csv" });
  });

  it("says which report couldn't be downloaded", async () => {
    renderPage("reports", [mock(api.routes.runReport, () => apiError(404, "not_found", "Unknown API route"))]);
    fireEvent.click(await screen.findByRole("button", { name: "Download the stakeholders as CSV" }));
    expect(await screen.findByText("Stakeholders: This export isn't available.")).toBeTruthy();
  });

  it("refuses a date after today", async () => {
    renderPage("reports", []);
    fireEvent.change(await screen.findByLabelText("As of"), { target: { value: "2099-01-01" } });
    expect(screen.getByText("Choose a date up to today.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Download the cap table as Excel" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Download the audit log as CSV" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("snapshots", () => {
  const snapshot = (n: number, overrides: Partial<api.Snapshot> = {}): api.Snapshot => ({
    id: `00000000-0000-4000-8000-0000000005${String(n).padStart(2, "0")}`, kind: "MONTH_END", asOfDate: "2026-09-30", ledgerSeq: 40 + n,
    ledgerHeadHash: "ab".repeat(32), engineVersion: "1.1.0", summary: {}, documentId: `00000000-0000-4000-8000-0000000006${String(n).padStart(2, "0")}`,
    sha256: "cd".repeat(32), note: null, createdBy: "Morgan Ellis", createdAt: Date.UTC(2026, 9, 1, 17), ...overrides,
  });

  it("lists them with their documents, and downloads one's JSON as an export", async () => {
    const createObjectURL = vi.fn(() => "blob:snapshot");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const full = mock(api.routes.getSnapshotFull, () => new Response("{}", {
      headers: { "Content-Type": "application/json", "Content-Disposition": "attachment; filename*=UTF-8''AcmeRobotics_Snapshot_2026-09-30_00000000.json", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Content-Security-Policy": "sandbox; default-src 'none'" },
    }));
    const { callsTo } = renderPage("reports", [mock(api.routes.listSnapshots, { items: [snapshot(1, { note: "September close" })] }), full], { role: "admin_ro" });
    const table = await screen.findByRole("table", { name: "Snapshots" });
    const row = within(table).getAllByRole("row")[1]!;
    expect(within(row).getByText("Month end")).toBeTruthy();
    expect(within(row).getByText("September close")).toBeTruthy();
    expect(within(row).getByRole("link", { name: "document" }).getAttribute("href")).toBe(`${base}/documents/${snapshot(1).documentId}`);
    // View-only people read and download them, and take none.
    expect(screen.queryByRole("button", { name: "Take snapshot" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: /^Download the snapshot as of .* as JSON$/ }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(callsTo(api.routes.getSnapshotFull)[0]!.params.id).toBe(snapshot(1).id);
  });

  it("says when a download would go over the export limit", async () => {
    renderPage("reports", [
      mock(api.routes.listSnapshots, { items: [snapshot(1)] }),
      mock(api.routes.getSnapshotFull, () => apiError(429, "rate_limited", "Too many exports: each person has 10 a minute and 100 an hour. Try again once the window resets")),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: /^Download the snapshot as of .* as JSON$/ }));
    expect(await screen.findByText(/Too many exports: each person has 10 a minute and 100 an hour/)).toBeTruthy();
  });

  it("takes one as of a date up to today, with a kind and a note", async () => {
    let items = [snapshot(1)];
    const create = mock(api.routes.createSnapshot, (request: MockRequest) => {
      const body = request.body as api.CreateSnapshotRequest;
      const created = snapshot(2, { kind: body.kind, asOfDate: body.asOfDate, note: body.note ?? null });
      items = [created, ...items];
      return created;
    });
    const { callsTo } = renderPage("reports", [mock(api.routes.listSnapshots, () => ({ items })), create], { role: "admin_rw" });
    fireEvent.click(await screen.findByRole("button", { name: "Take snapshot" }));
    const dialog = await screen.findByRole("dialog", { name: "Take a snapshot" });
    fireEvent.change(within(dialog).getByLabelText(/^As of/), { target: { value: "2099-01-01" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(await within(dialog).findByText("Choose a date up to today.")).toBeTruthy();
    expect(callsTo(api.routes.createSnapshot)).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText(/^As of/), { target: { value: "2026-09-30" } });
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "YEAR_END" } });
    fireEvent.change(within(dialog).getByLabelText("Note"), { target: { value: "For the auditors" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByLabelText("Review").textContent).toContain("(year end), as the ledger records it now");
    fireEvent.click(within(dialog).getByRole("button", { name: "Take snapshot" }));
    expect(await screen.findByText(/^Snapshot as of .* taken$/)).toBeTruthy();
    expect(callsTo(api.routes.createSnapshot)[0]!.body).toEqual({ asOfDate: "2026-09-30", kind: "YEAR_END", note: "For the auditors" });
    expect(callsTo(api.routes.createSnapshot)[0]!.headers.get("Idempotency-Key")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Snapshots" });
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(3));
    expect(within(table).getByText("For the auditors")).toBeTruthy();
  }, 60_000);
});

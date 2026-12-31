import "./setup.ts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api, engine } from "#shared";
import { blocksExercise } from "../../src/app/lib/labels.ts";
import { IDS, ORG_ID, uuid } from "./support/acme.ts";
import { uploads } from "./support/flows.ts";
import { mock, type MockRequest } from "./support/mockApi.ts";
import { DETAILS, securityHandlers as handlers, STAKEHOLDER_DETAILS } from "./support/securities.ts";
import { base, renderPage } from "./support/render.tsx";

const withoutElections = handlers.filter((handler) => handler.route !== api.routes.listElections83b);

function definitionOf(label: string): HTMLElement {
  const term = screen.getAllByRole("term").find((item) => item.textContent === label);
  if (!term) throw new Error(`No term ${label}`);
  return term.nextElementSibling as HTMLElement;
}

describe("option detail", () => {
  it("marks a reversed exercise in the option's Exercises", async () => {
    // An exercise recorded again after a reversal: both stay on record, and only the live one reads as plain.
    const daniel = STAKEHOLDER_DETAILS[IDS.daniel]!;
    const first = daniel.exercises[0]!;
    const exercises = [
      { ...first, transactionId: uuid(17, 2), commandId: uuid(9, 8), resultingShares: [{ securityId: uuid(6, 8), displayId: "CS-8", portion: "ISO" as const }], reversed: true },
      first,
    ];
    renderPage(`securities/${IDS.opt1}`, [
      mock(api.routes.getStakeholder, (request: MockRequest) => (request.params.id === IDS.daniel ? { ...daniel, exercises } : STAKEHOLDER_DETAILS[request.params.id!])),
      ...handlers.filter((handler) => handler.route !== api.routes.getStakeholder),
    ]);
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    const lines = await waitFor(() => {
      const found = Array.from(definitionOf("Exercises").children) as HTMLElement[];
      expect(found).toHaveLength(2);
      return found;
    });
    expect(lines[0]!.textContent).toBe("Mar 20, 2026 · 50,000 ISO → CS-8 Reversed");
    expect(lines[1]!.textContent).toBe("Mar 20, 2026 · 50,000 ISO → CS-7");
  });

  it("lists every attachment and every activity entry, newest first, each in a list that scrolls by itself", async () => {
    const documents = Array.from({ length: 12 }, (_, index) => ({ id: uuid(41, index + 1), filename: `OPT-1 Attachment ${index + 1}.pdf`, kind: "OTHER" as const }));
    const items = Array.from({ length: 25 }, (_, index) => ({
      kind: "transaction" as const, at: Date.UTC(2026, 0, index + 1), effectiveDate: null, transactionId: uuid(42, index + 1), commandId: uuid(43, index + 1),
      type: "TX_EQUITY_COMPENSATION_EXERCISE", summary: `Entry ${index + 1}`, actor: "Morgan Ellis", note: null, securityId: IDS.opt1,
    }));
    const replaced: unknown[] = [api.routes.getSecurity, api.routes.getSecurityTimeline];
    renderPage(`securities/${IDS.opt1}`, [
      mock(api.routes.getSecurity, { ...DETAILS[IDS.opt1]!, documents }),
      mock(api.routes.getSecurityTimeline, { items }),
      ...handlers.filter((handler) => !replaced.includes(handler.route)),
    ]);
    const activity = await screen.findByRole("region", { name: "All activity" });
    const entries = within(within(activity).getByRole("list", { name: "Activity" })).getAllByRole("listitem");
    expect(entries).toHaveLength(25);
    expect(entries[0]!.textContent).toContain("Entry 25");
    expect(entries[24]!.textContent).toContain("Entry 1");
    const attachments = screen.getByRole("region", { name: "All attachments" });
    expect(within(attachments).getAllByText(/OPT-1 Attachment \d+\.pdf$/, { selector: "button" })).toHaveLength(12);
    // A long file name wraps instead of making the list scroll sideways: its button may shrink.
    expect(within(attachments).getByRole("button", { name: "OPT-1 Attachment 1.pdf" }).className).toMatch(/min-w-0 shrink .*wrap-anywhere/);
    // Upload stays in view, outside the part that scrolls.
    expect(within(attachments).queryByRole("button", { name: /^Upload/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Upload a document for OPT-1" })).toBeTruthy();
    for (const list of [activity, attachments]) {
      expect(list.className).toMatch(/max-h-80.*overflow-y-auto/);
      // Positioned, so that the hidden "of <file>" text stays inside it instead of adding blank space under the page.
      expect(list.className).toMatch(/(^| )relative( |$)/);
      // The keyboard can reach and scroll it.
      expect(list.tabIndex).toBe(0);
      // Tab scrolls an item into view short of the list's edge, so the edge doesn't clip the item's focus ring.
      expect(list.className).toMatch(/(^| )scroll-py-1( |$)/);
    }
  });

  it("shows the overview, vesting, ISO/NSO split, details and post-termination exercise", async () => {
    renderPage(`securities/${IDS.opt1}`, handlers);
    expect(await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Acme RoboticsOptionsDaniel AchterbergOPT-1");
    expect(definitionOf("Granted").textContent).toBe("300,000 options");
    expect(definitionOf("Vested and unexercised").textContent).toBe("218,750 options");
    expect(definitionOf("Exercise price").textContent).toBe("$0.10");
    await screen.findByText("$0.95");
    expect(definitionOf("Current FMV").textContent).toBe("$0.95 (Nov 2025 Valuation · Expiring soon)");
    expect(definitionOf("Expiration date").textContent).toBe("Apr 14, 2033");
    expect(await screen.findByText(/268,750 of the total 300,000 options \(89\.6%\) have vested\. Next: 6,250 on Nov 1, 2026\./)).toBeTruthy();
    expect(screen.getByRole("img", { name: "Cumulative vested options over time for OPT-1" })).toBeTruthy();
    // The full schedule opens on demand.
    fireEvent.click(screen.getByRole("button", { name: "Full vesting schedule (37 events)" }));
    const schedule = await screen.findByRole("table", { name: "Vesting schedule" });
    expect(within(schedule).getAllByText("from Pulley")).toHaveLength(37);
    expect(within(schedule).getByText(/Mar 1, 2024 · cliff/)).toBeTruthy();
    expect(definitionOf("Schedule").textContent).toBe("4 years monthly, 1-year cliff (25%)");
    expect(definitionOf("Cliff").textContent).toBe("12 months");
    const split = await screen.findByRole("table", { name: "ISO/NSO split" });
    const totals = within(split).getAllByRole("row").at(-1)!;
    expect(within(totals).getByText("$30,000.00")).toBeTruthy();
    expect(within(split).getAllByText("· partly exercised")).toHaveLength(1);
    expect(definitionOf("Option type").textContent).toBe("ISO");
    // OPT-1 records no legends, and an exercise adds none to its shares: no "defaults" are promised.
    expect(definitionOf("Legend(s)").textContent).toBe("—");
    expect(definitionOf("Consent document").textContent).toBe("Board consent 2023-04-14.pdf");
    expect(definitionOf("Execution status").textContent).toBe("Executed");
    expect(within(definitionOf("Exercises")).getByRole("link", { name: "CS-7" }).getAttribute("href")).toBe(`${base}/securities/${IDS.cs7}`);
    expect(definitionOf("Voluntary").textContent).toBe("3 months inherited from the plan");
    expect(definitionOf("With cause").textContent).toBe("0 days inherited from the plan");
    expect(await screen.findByText("Exercised 50,000 ISO → CS-7 · Check")).toBeTruthy();
    expect(screen.getByRole("button", { name: "OPT-1 Option Agreement.pdf" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Imported from Pulley" })).toBeTruthy();
  }, 60_000); // the largest page test: give it room on a busy machine

  it("shows the deadlines of a terminated holder's option and its non-US exemption", async () => {
    renderPage(`securities/${IDS.opt21}`, handlers);
    await screen.findByRole("heading", { name: "OPT-21 Options", level: 1 });
    expect(definitionOf("Contractual deadline").textContent).toBe("Nov 30, 2026 (40 days)3 months after involuntary termination");
    expect(definitionOf("ISO deadline").textContent).toBe("— (NSO)");
    expect(definitionOf("Federal exemption").textContent).toBe("Non-US");
    expect(definitionOf("Country").textContent).toBe("CA");
    expect(definitionOf("Early exercise allowed").textContent).toBe("Yes");
    expect(await within(definitionOf("Stakeholder")).findByText("Terminated")).toBeTruthy();
    expect(await screen.findByText("Stopped")).toBeTruthy();
  });

  it("marks an execution-pending grant and offers read-write admins Cancel, Mark executed and Upload document", async () => {
    renderPage(`securities/${IDS.opt49}`, handlers, { role: "admin_rw" });
    await screen.findByRole("heading", { name: "OPT-49 Options", level: 1 });
    expect(screen.getAllByText("Execution pending").length).toBeGreaterThan(0);
    expect(definitionOf("Board approval date").textContent).toBe("not recorded in Pulley");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    const labels = items.map((item) => item.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Record exercise"))).toBe(false);
    expect(labels.some((label) => label.startsWith("Mark executed"))).toBe(true);
    expect(labels.some((label) => label.startsWith("Reverse last transaction"))).toBe(true);
    expect(labels.some((label) => label.startsWith("Upload document"))).toBe(true);
    // Every write is wired: nothing in the menu is disabled.
    for (const item of items) expect(item.getAttribute("aria-disabled")).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers Record exercise and Mark executed on a grant awaiting only the company signatory", async () => {
    const companyPending = { ...DETAILS[IDS.opt1]!, executionStatus: "pending_company" as const };
    renderPage(`securities/${IDS.opt1}`, [
      mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.opt1 ? companyPending : DETAILS[request.params.id!])),
      ...handlers.filter((handler) => handler.route !== api.routes.getSecurity),
    ], { role: "admin_rw" });
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    expect(screen.getAllByText("Execution pending").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const labels = within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Record exercise"))).toBe(true);
    expect(labels.some((label) => label.startsWith("Mark executed"))).toBe(true);
    // The page's rule is the engine's.
    for (const status of api.EXECUTION_STATUSES) expect(blocksExercise(status), status).toBe(engine.blocksExercise(status));
  });

  it("gives owners Reverse last transaction", async () => {
    renderPage(`securities/${IDS.opt1}`, handlers);
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Reverse last transaction/ })).toBeTruthy();
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Record exercise/ })).toBeTruthy();
  });

  it("doesn't offer an editor what only an app admin records: reversals and deadline extensions", async () => {
    const late = { ...DETAILS[IDS.opt1]!, deadlines: { contractual: "2027-01-01", iso: "2027-01-01", reason: "Synthetic deadline" } };
    renderPage(`securities/${IDS.opt1}`, [
      mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.opt1 ? late : DETAILS[request.params.id!])),
      ...handlers.filter((handler) => handler.route !== api.routes.getSecurity),
    ], { role: "editor" });
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const labels = within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Record exercise"))).toBe(true);
    expect(labels.some((label) => label.startsWith("Reverse last transaction"))).toBe(false);
    expect(labels.some((label) => label.startsWith("Extend exercise deadline"))).toBe(false);
  });

  // Today (Oct 21, 2026) is after this deadline: nothing is exercisable on time, but vested options are unexercised.
  async function menuPastDeadline(role: "admin_rw" | "editor"): Promise<string[]> {
    const past = {
      ...DETAILS[IDS.opt1]!,
      deadlines: { contractual: "2026-10-01", iso: "2026-10-01", reason: "Synthetic deadline" },
      numbers: { ...DETAILS[IDS.opt1]!.numbers!, exercisable: "0" },
    };
    renderPage(`securities/${IDS.opt1}`, [
      mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.opt1 ? past : DETAILS[request.params.id!])),
      ...handlers.filter((handler) => handler.route !== api.routes.getSecurity),
    ], { role });
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    return within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent ?? "");
  }

  it("offers an app admin Record exercise past the exercise deadline, for a late exercise", async () => {
    expect((await menuPastDeadline("admin_rw")).some((label) => label.startsWith("Record exercise"))).toBe(true);
  });

  it("doesn't offer an editor Record exercise past the exercise deadline", async () => {
    expect((await menuPastDeadline("editor")).some((label) => label.startsWith("Record exercise"))).toBe(false);
  });

  it("shows no write actions on the admin's own holding", async () => {
    renderPage(`securities/${IDS.opt1}`, handlers, { role: "admin_rw", ownStakeholderId: IDS.daniel });
    expect(await screen.findByText("Your own holding")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  });

  it("masks the holder's e-mail and hides actions for read-only admins", async () => {
    renderPage(`securities/${IDS.opt1}`, handlers, { role: "admin_ro" });
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    expect(await screen.findByText("d•••@mailbox.example")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.getByText("Read-only")).toBeTruthy();
  });
});

describe("share, warrant and SAFE detail", () => {
  it("shows a founder share with its certificate, vesting and 83(b)", async () => {
    renderPage(`securities/${IDS.cs1}`, handlers);
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(definitionOf("Price per share").textContent).toBe("$0.0001");
    expect(await screen.findByText("$0.00001")).toBeTruthy();
    expect(definitionOf("Capital contribution").textContent).toBe("$400.00");
    expect(definitionOf("Certificate").textContent).toContain("Unsigned PDF (migrated)");
    expect(screen.getByRole("button", { name: "Download PDF stock certificate CS-1" })).toBeTruthy();
    expect(await screen.findByText(/4,000,000 of the total 4,000,000 shares \(100\.0%\) have vested/)).toBeTruthy();
    expect(definitionOf("Repurchase right").textContent).toContain("not recorded in Pulley");
    expect(definitionOf("Rule 144 date").textContent).toBe("Feb 15, 2022");
    expect(definitionOf("Legends").textContent).toBe("L1 · Securities Act legend, L2 · Transfer restrictions");
    expect(await screen.findByText("Filed on Mar 1, 2021 (proof on file)")).toBeTruthy();
  });

  it("downloads a share's stock certificate, which Cap Table generates, and names a void one", async () => {
    const headers = {
      "Content-Type": "application/pdf", "Content-Disposition": "attachment; filename*=UTF-8''Stock%20certificate%20CS-1.pdf", "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store", "Content-Security-Policy": "sandbox; default-src 'none'", Digest: `sha-256=${"A".repeat(43)}=`,
    };
    const cs1 = DETAILS[IDS.cs1]!;
    const detailWith = (certificate: api.SecurityDetail["certificate"], status: api.SecurityDetail["status"] = "OUTSTANDING") => [
      mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.cs1 ? { ...cs1, status, certificate } : DETAILS[request.params.id!])),
      mock(api.routes.downloadSecurityCertificate, () => new Response("%PDF", { status: 200, headers })),
      ...handlers.filter((handler) => handler.route !== api.routes.getSecurity),
    ];
    // Generated by Cap Table: the share page downloads it through the certificate route.
    const { callsTo } = renderPage(`securities/${IDS.cs1}`, detailWith({ ...cs1.certificate!, documentId: uuid(10, 77), generated: true }));
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(definitionOf("Certificate").textContent).toBe("Generated by Cap Table Download PDF stock certificate CS-1");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:certificate"), revokeObjectURL: vi.fn() }));
    const anchors: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { anchors.push(this.download); });
    fireEvent.click(screen.getByRole("button", { name: "Download PDF stock certificate CS-1" }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(anchors).toEqual(["Stock certificate CS-1.pdf"]);
    expect(callsTo(api.routes.downloadSecurityCertificate)[0]?.url.pathname).toBe(`/api/orgs/${ORG_ID}/securities/${IDS.cs1}/certificate`);
    click.mockRestore();
    cleanup();

    // None yet: the first download generates it.
    renderPage(`securities/${IDS.cs1}`, detailWith(null));
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(definitionOf("Certificate").textContent).toBe("Generated by Cap Table at the first download Download PDF stock certificate CS-1");
    cleanup();

    // Void once the shares are no longer outstanding: kept, and still downloadable here.
    renderPage(`securities/${IDS.cs1}`, detailWith({ ...cs1.certificate!, status: "VOID", documentId: uuid(10, 77), generated: true }, "REPURCHASED"));
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(definitionOf("Certificate").textContent).toBe("Void: the shares are no longer outstanding Download PDF stock certificate CS-1");
    cleanup();

    // A lot that was never given one and is no longer outstanding has none.
    renderPage(`securities/${IDS.cs1}`, detailWith(null, "REPURCHASED"));
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(definitionOf("Certificate").textContent).toBe("None");
  });

  it("says a repurchase right whose agreement sets no deadline has none, whatever window sits beside it", async () => {
    const right = { price_per_share: { amount: "0.0001", currency: "USD" }, window: { period: 90, period_type: "DAYS" }, x_no_deadline: true };
    const noDeadline = { ...DETAILS[IDS.cs1]!, terms: { ...DETAILS[IDS.cs1]!.terms, x_repurchase_right: right } };
    renderPage(`securities/${IDS.cs1}`, [
      mock(api.routes.getSecurity, (request: MockRequest) => (request.params.id === IDS.cs1 ? noDeadline : DETAILS[request.params.id!])),
      ...handlers.filter((handler) => handler.route !== api.routes.getSecurity),
    ]);
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(definitionOf("Repurchase right").textContent).toBe(
      "If the holder leaves before vesting, the company may buy back unvested shares at $0.0001 — no deadline (per agreement)",
    );
  });

  it("says a restricted share's 83(b) is not recorded when no record exists, never that none was required", async () => {
    renderPage(`securities/${IDS.cs1}`, [...withoutElections, mock(api.routes.listElections83b, { items: [] })]);
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    await waitFor(() => expect(definitionOf("83(b)").textContent).toBe("Not recorded"));
  });

  it("shows the 83(b) record in force by supersession, not the last one listed", async () => {
    const record = (n: number, overrides: Partial<api.Election83b>): api.Election83b => ({
      id: uuid(20, n), securityId: IDS.cs1, status: "UNCONFIRMED_DEADLINE_PASSED", transferDate: "2021-02-15", dueDate: "2021-03-17", filedDate: null,
      proofDocumentId: null, supersedesId: null, importedFromPulley: true, createdAt: 1, ...overrides,
    });
    // The correction supersedes the migrated record but is listed first (an earlier timestamp).
    const items = [
      record(2, { status: "FILED", filedDate: "2021-03-01", supersedesId: uuid(20, 1), importedFromPulley: false, createdAt: 1 }),
      record(1, { createdAt: 2 }),
    ];
    renderPage(`securities/${IDS.cs1}`, [...withoutElections, mock(api.routes.listElections83b, { items })]);
    await screen.findByRole("heading", { name: "CS-1 Shares", level: 1 });
    expect(await screen.findByText("Filed on Mar 1, 2021")).toBeTruthy();
    expect(screen.queryByText("Unconfirmed — deadline passed")).toBeNull();
  });

  it("shows where exercise shares came from", async () => {
    renderPage(`securities/${IDS.cs7}`, handlers);
    await screen.findByRole("heading", { name: "CS-7 Shares", level: 1 });
    expect(screen.getByText("Exercised from OPT-1")).toBeTruthy();
    expect(within(definitionOf("Exercised from")).getByRole("link", { name: "OPT-1" })).toBeTruthy();
    expect(definitionOf("Board approval date").textContent).toBe("n/a (exercise of an approved grant)");
    // The 83(b) line waits for the elections lookup: it never says "Not required" before the answer is in.
    await waitFor(() => expect(definitionOf("83(b)").textContent).toBe("Not required"));
  });

  it("shows a warrant with its imported exercise provisions", async () => {
    renderPage(`securities/${IDS.war1}`, handlers, { role: "admin_rw" });
    await screen.findByRole("heading", { name: "WAR-1 Warrant", level: 1 });
    expect(definitionOf("Exercise price").textContent).toBe("$0.31");
    expect(definitionOf("Expiration date").textContent).toBe("May 1, 2031");
    expect(definitionOf("Exercise provisions (imported)").textContent).toBe("Cash or net exercise allowed (section 2.3 of the warrant).");
    expect(screen.getByText(/The app doesn't record warrant exercises/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent?.split("Not available")[0])).toEqual(["Cancel", "Upload document", "Reverse last transaction"]);
  });

  it("shows a converted SAFE's terms and conversion per the closing memo", async () => {
    renderPage(`convertibles/${IDS.safe1}`, handlers);
    expect(await screen.findByRole("heading", { name: "SAFE-1", level: 1 })).toBeTruthy();
    expect(screen.getByText("Converted to PS-1")).toBeTruthy();
    expect(await screen.findByText(/Converted on Mar 31, 2023 into/)).toBeTruthy();
    expect(screen.getByText(/at \$0\.48 per share \(per closing memo\)/)).toBeTruthy();
    expect(definitionOf("Valuation cap").textContent).toBe("$6,000,000");
    expect(definitionOf("Discount").textContent).toBe("20%");
    expect(definitionOf("Principal").textContent).toBe("$250,000");
    expect(definitionOf("Pro rata").textContent).toBe("Yes");
    expect(definitionOf("MFN").textContent).toBe("No");
    expect(await screen.findByText("520,833")).toBeTruthy();
    expect(definitionOf("Funds received").textContent).toBe("Apr 4, 2022");
    expect(await screen.findByRole("button", { name: "Download SAFE-1 Agreement.pdf" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem")).toHaveLength(1);
  });

  it("answers an unknown security with the not-found state", async () => {
    renderPage(`securities/${uuid(6, 999)}`, handlers);
    expect(await screen.findByText("This security does not exist.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to dashboard" })).toBeTruthy();
  });
});

describe("focus after a dialog the Actions menu opened", () => {
  it("goes back to the Actions button when the dialog closes", async () => {
    renderPage(`securities/${IDS.opt1}`, [...handlers, uploads()], { role: "admin_rw" });
    await screen.findByRole("heading", { name: "OPT-1 Options", level: 1 });
    const actions = screen.getByRole("button", { name: "Actions" });
    actions.focus();
    fireEvent.keyDown(actions, { key: "ArrowDown" });
    const item = within(await screen.findByRole("menu")).getByRole("menuitem", { name: /^Cancel/ });
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });
    const dialog = await screen.findByRole("dialog", { name: "Cancel OPT-1" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(actions));
  });
});

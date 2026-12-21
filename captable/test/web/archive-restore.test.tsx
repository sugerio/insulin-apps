import "./setup.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { api, archive } from "#shared";
import { AuthProvider } from "../../src/app/auth/AuthProvider.tsx";
import { routes } from "../../src/app/router.tsx";
import { COMPANY, me } from "./support/acme.ts";
import { archiveImport, companyArchive, companyTables, DOCUMENT_SHA256 } from "./support/archive.ts";
import { deferred, mock, mockApi, type MockHandler, type MockRequest } from "./support/mockApi.ts";

// The first run's "Restore from a Cap Table archive": an app admin picks the zip, sees what it holds, chooses the ids,
// and the browser writes the company step by step until it arrives; an open restore continues or is abandoned.

type Me = api.MeResponse;

const ARCHIVE_ORG = "0190a0b0-c000-7000-8000-00000000a001";
const DOCUMENT_ID = String(companyTables(ARCHIVE_ORG).documents![0]!.id);

function renderRoute(path: string, session: Me | (() => Me), handlers: MockHandler[] = []) {
  const mocks = mockApi([mock(api.routes.getMe, session), ...handlers]);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<AuthProvider><RouterProvider router={router} /></AuthProvider>);
  return { router, ...mocks };
}

function pick(zip: Uint8Array | string, name = "acme-robotics archive 2026-10-20.zip") {
  const file = new File([zip as Uint8Array<ArrayBuffer>], name, { type: "application/zip" });
  fireEvent.change(screen.getByLabelText("Archive file"), { target: { files: [file] } });
}

/** The restore's button once the picked file has been read and checked (it is disabled until then). */
async function ready(name = "Restore the company"): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  return button;
}

/**
 * The import routes over one import's state: the preflight finds `taken` ids (only the archive's own, so a remap is
 * free), the steps and the document fill it in, and Finish takes two calls to arrive (or reports `problems`).
 */
function server(options: { open?: api.ArchiveImport | null; taken?: number; problems?: string[] } = {}) {
  let current: api.ArchiveImport | null = options.open ?? null;
  let company: Me["company"] = null;
  let finishes = 0;
  const finishing = deferred<void>();
  const handlers: MockHandler[] = [
    mock(api.routes.getOpenArchiveImport, () => ({ import: current })),
    mock(api.routes.preflightArchiveImport, (request: MockRequest) => {
      const { ids } = request.body as { ids: string[] };
      return { collisions: ids.includes(ARCHIVE_ORG) ? (options.taken ?? 0) : 0 };
    }),
    mock(api.routes.createArchiveImport, (request: MockRequest) => {
      const body = request.body as api.CreateArchiveImportRequest;
      current = archiveImport({
        orgId: body.company.id, idMode: body.idMode, manifestSha256: body.manifestSha256, stepCount: body.plan.steps,
        missingDocuments: body.expected.documents.map((document) => document.id),
      });
      return current;
    }),
    mock(api.routes.writeArchiveStep, (request: MockRequest) => {
      current = { ...current!, stepsDone: (request.body as { n: number }).n };
      return { stepsDone: current.stepsDone };
    }),
    mock(api.routes.putArchiveDocument, (request: MockRequest) => {
      current = { ...current!, missingDocuments: current!.missingDocuments.filter((id) => id !== request.params.id) };
      return { missingDocuments: current.missingDocuments.length };
    }),
    mock(api.routes.finishArchiveImport, async () => {
      finishes += 1;
      if (options.problems) {
        current = { ...current!, status: "finishing", finish: { phase: "counts", problems: options.problems } };
        return current;
      }
      if (finishes === 1) {
        await finishing.promise;
        current = { ...current!, status: "finishing", finish: { phase: "digests", problems: [] } };
        return current;
      }
      current = { ...current!, status: "arrived", finish: { phase: "arrive", problems: [] }, arrivedAt: Date.UTC(2026, 9, 21, 9) };
      company = { ...COMPANY, id: current.orgId };
      return current;
    }),
    mock(api.routes.abandonArchiveImport, () => {
      current = { ...current!, status: "abandoned", version: current!.version + 1 };
      const abandoned = current;
      current = null;
      return abandoned;
    }),
  ];
  return { handlers, session: () => me("owner", { company }), finishing, state: () => current };
}

describe("restoring a company from an archive", () => {
  it("is offered to app admins only", async () => {
    renderRoute("/setup", me("owner", { company: null }));
    expect(await screen.findByRole("link", { name: "Restore from an archive" })).toBeTruthy();
  });

  it("isn't offered to an editor, even at its address", async () => {
    renderRoute("/setup?start=archive", me("editor", { company: null }));
    expect(await screen.findByRole("link", { name: "Start with an empty company" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Restore from an archive" })).toBeNull();
    expect(screen.queryByLabelText("Archive file")).toBeNull();
  });

  it("is open to an app admin whose organization already has a company, which the server refuses if it holds records", async () => {
    renderRoute("/setup?start=archive", me("owner"), server().handlers);
    expect(await screen.findByRole("heading", { name: "Restore from a Cap Table archive" })).toBeTruthy();
    expect(await screen.findByLabelText("Archive file")).toBeTruthy();
  });

  it("restores a picked archive with its own ids, and opens System once it arrives", async () => {
    const { handlers, session, finishing } = server();
    const { router, callsTo } = renderRoute("/setup?start=archive", session, handlers);
    expect(await screen.findByRole("heading", { name: "Restore from a Cap Table archive" })).toBeTruthy();
    const restore = await screen.findByRole("button", { name: "Restore the company" });
    expect(restore.hasAttribute("disabled")).toBe(true);
    pick(companyArchive(ARCHIVE_ORG));
    expect(await screen.findByText("1 stakeholder · 0 securities · 1 document · ledger at seq 3")).toBeTruthy();
    expect(screen.getByText("acme-robotics archive 2026-10-20.zip")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Keep the archive's ids/ }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(restore.hasAttribute("disabled")).toBe(false));
    fireEvent.click(restore);
    expect(await screen.findByRole("progressbar", { name: "Restore progress" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restoring…" }).hasAttribute("disabled")).toBe(true);
    await waitFor(() => expect(callsTo(api.routes.finishArchiveImport)).toHaveLength(1));
    finishing.resolve();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/companies/${ARCHIVE_ORG}/system`));
    expect(router.state.location.hash).toBe("#archive");

    const [create] = callsTo(api.routes.createArchiveImport);
    const body = create!.body as api.CreateArchiveImportRequest;
    expect(body).toMatchObject({ source: "export", sourceOrgId: ARCHIVE_ORG, idMode: "keep", company: { id: ARCHIVE_ORG, display_name: "Acme Robotics" } });
    expect(body.expected.documents).toEqual([{ id: DOCUMENT_ID, sha256: DOCUMENT_SHA256, bytes: 32 }]);
    expect(callsTo(api.routes.preflightArchiveImport).length).toBeGreaterThan(0);
    expect(callsTo(api.routes.writeArchiveStep).map((call) => (call.body as { n: number }).n)).toEqual(Array.from({ length: body.plan.steps }, (_, index) => index + 1));
    const [upload] = callsTo(api.routes.putArchiveDocument);
    expect(upload!.params.id).toBe(DOCUMENT_ID);
    expect(upload!.headers.get("content-type")).toBe("application/octet-stream");
    expect(upload!.headers.get("x-content-sha256")).toBe(DOCUMENT_SHA256);
    expect(callsTo(api.routes.finishArchiveImport)).toHaveLength(2);
  });

  it("stops before writing when the archive's ids are taken, and offers new ids", async () => {
    const { handlers, session, finishing } = server({ taken: 2 });
    finishing.resolve();
    const { router, callsTo } = renderRoute("/setup?start=archive", session, handlers);
    await screen.findByLabelText("Archive file");
    pick(companyArchive(ARCHIVE_ORG));
    fireEvent.click(await ready());
    const alert = (await screen.findByText("The restore stopped")).closest("[role=alert]")!;
    expect(alert.textContent).toContain("2 of this archive's ids are taken in this database: restore it with new ids");
    expect(callsTo(api.routes.createArchiveImport)).toHaveLength(0);
    expect(callsTo(api.routes.writeArchiveStep)).toHaveLength(0);
    // The choice moved to new ids; the second try gives the company a new id and arrives.
    expect(screen.getByRole("radio", { name: /Give it new ids/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(await ready());
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/system$/));
    const body = callsTo(api.routes.createArchiveImport)[0]!.body as api.CreateArchiveImportRequest;
    expect(body).toMatchObject({ sourceOrgId: ARCHIVE_ORG, idMode: "remap" });
    expect(body.company.id).not.toBe(ARCHIVE_ORG);
    expect(body.expected.documents[0]!.id).not.toBe(DOCUMENT_ID);
  });

  it("continues an open restore from the same file, sending only what it still needs", async () => {
    const zip = companyArchive(ARCHIVE_ORG);
    const contents = await archive.readArchive(zip);
    const steps = archive.prepareImport(contents, "keep", 0).steps.length;
    const open = archiveImport({ orgId: ARCHIVE_ORG, manifestSha256: contents.manifestSha256, stepCount: steps, stepsDone: steps, missingDocuments: [DOCUMENT_ID], version: 4 });
    const { handlers, session, finishing } = server({ open });
    finishing.resolve();
    const { router, callsTo } = renderRoute("/setup?start=archive", session, handlers);
    const banner = (await screen.findByText("A restore of Acme Robotics is open")).closest("[role=note]")!;
    expect(banner.textContent).toContain(`${steps} of ${steps} step${steps === 1 ? "" : "s"} written, 1 document still to send.`);
    pick(zip);
    expect(await screen.findByText("1 stakeholder · 0 securities · 1 document · ledger at seq 3")).toBeTruthy();
    // An open restore keeps the ids it started with.
    expect(screen.queryByRole("radiogroup", { name: "Ids" })).toBeNull();
    fireEvent.click(await ready("Continue the restore"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/system$/));
    expect(callsTo(api.routes.preflightArchiveImport)).toHaveLength(0);
    expect(callsTo(api.routes.createArchiveImport)).toHaveLength(0);
    expect(callsTo(api.routes.writeArchiveStep)).toHaveLength(0);
    expect(callsTo(api.routes.putArchiveDocument).map((call) => call.params.id)).toEqual([DOCUMENT_ID]);
  });

  it("refuses another archive for an open restore", async () => {
    const open = archiveImport({ orgId: ARCHIVE_ORG, manifestSha256: "c".repeat(64), stepCount: 1, stepsDone: 0 });
    const { handlers, session } = server({ open });
    const { callsTo } = renderRoute("/setup?start=archive", session, handlers);
    await screen.findByText("A restore of Acme Robotics is open");
    pick(companyArchive(ARCHIVE_ORG));
    fireEvent.click(await ready("Continue the restore"));
    const alert = (await screen.findByText("The restore stopped")).closest("[role=alert]")!;
    expect(alert.textContent).toContain("This archive isn't the one the open import came from");
    expect(callsTo(api.routes.writeArchiveStep)).toHaveLength(0);
  });

  it("abandons an open restore once the company's name is typed", async () => {
    const open = archiveImport({ orgId: ARCHIVE_ORG, stepCount: 1, stepsDone: 1, version: 4 });
    const { handlers, session } = server({ open });
    const { callsTo } = renderRoute("/setup?start=archive", session, handlers);
    fireEvent.click(await screen.findByRole("button", { name: "Abandon it" }));
    const dialog = await screen.findByRole("dialog", { name: "Abandon the restore" });
    const abandon = within(dialog).getByRole("button", { name: "Abandon" });
    expect(abandon.hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type Acme Robotics to confirm"), { target: { value: "Acme Robotics" } });
    fireEvent.click(abandon);
    await waitFor(() => expect(screen.queryByText("A restore of Acme Robotics is open")).toBeNull());
    const [call] = callsTo(api.routes.abandonArchiveImport);
    expect(call!.params).toEqual({ importId: open.id });
    expect(call!.body).toEqual({ version: 4, confirmation: "Acme Robotics" });
    expect(screen.getByRole("button", { name: "Restore the company" })).toBeTruthy();
  });

  it("says when the file isn't an archive, and writes nothing", async () => {
    const { handlers, session } = server();
    const { callsTo } = renderRoute("/setup?start=archive", session, handlers);
    await screen.findByLabelText("Archive file");
    pick("not a zip file", "notes.zip");
    const alert = (await screen.findByText("The restore stopped")).closest("[role=alert]")!;
    expect(alert.textContent).toContain("This file isn't a Cap Table archive: it isn't a zip file");
    expect(screen.getByRole("button", { name: "Restore the company" }).hasAttribute("disabled")).toBe(true);
    expect(callsTo(api.routes.preflightArchiveImport)).toHaveLength(0);
  });

  it("lists what Finish found when the written company differs from the archive", async () => {
    const { handlers, session } = server({ problems: ["stakeholders: 2 rows written, the archive has 1"] });
    const { router } = renderRoute("/setup?start=archive", session, handlers);
    await screen.findByLabelText("Archive file");
    pick(companyArchive(ARCHIVE_ORG));
    fireEvent.click(await ready());
    const alert = (await screen.findByText("The restored company differs from the archive")).closest("[role=alert]")!;
    expect(within(alert as HTMLElement).getByText("stakeholders: 2 rows written, the archive has 1")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/setup");
  });
});

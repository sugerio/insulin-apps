import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, onTestFinished, vi } from "vitest";
import { AuthProvider } from "../../src/app/auth/AuthProvider.tsx";
import { routes } from "../../src/app/router.tsx";
import type { AppOptions } from "../../src/app/server/app.ts";
import { rememberProfile } from "../../src/app/lib/profile.ts";
import { openForTests, openedForTests } from "../../src/app/shared/rules/index.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { ORIGIN, OWNER, identityHeaders, startServer, type Identity, type TestBindings, type TestServer } from "../support/server.ts";

// Renders the whole app (router, auth, shell) at a path, with the browser's fetch answered by the real server and a
// fresh database in this process: what the page sends is what the API receives, with no mocked answers. Rendered as
// someone a profile is shared with, the app has that profile open. `platform` answers `/__insulin/me` as the Insulin
// Apps gateway would on the app's host (the account and its links); without it the server answers, as in the console.

let server: TestServer | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
  window.localStorage.clear();
  rememberProfile(null);
});

export async function renderApp(
  path: string,
  options: {
    as?: Identity;
    seed?: (server: TestServer) => Promise<void>;
    server?: AppOptions;
    env?: Omit<TestBindings, "DB">;
    profile?: string | null;
    platform?: Record<string, unknown>;
  } = {},
) {
  server = await startServer({ enforceSameOrigin: false, ...options.server }, options.env);
  // The IRS's 2026 forms, as the server keeps them once downloaded: a 2026 US return prints on them (SUG-8864).
  await keepIrsForms2026(server.db);
  await options.seed?.(server);
  const as = options.as ?? OWNER;
  const app = server;
  // Someone a profile is shared with has opened it in this browser, as the profile switcher does.
  rememberProfile(options.profile === undefined ? await app.profileOf(as) : options.profile);
  // The server and the page share this process's modules, but not a browser's: the years a test stack's server opens for
  // itself (server/lib/test-years.ts) reach the page only as /api/me says them. The page's are set aside while the server
  // answers, and put back once no request is in flight. The page sets them once, on /api/me, before any other request,
  // and starts with OPEN's only, whatever the server opened for itself while the test seeded it.
  let inFlight = 0;
  let pageOpened: ReturnType<typeof openedForTests> = [];
  openForTests(pageOpened);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    if (options.platform && url.pathname === "/__insulin/me") {
      return new Response(JSON.stringify(options.platform), { headers: { "Content-Type": "application/json" } });
    }
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(identityHeaders(as))) headers.set(name, value);
    // A file from jsdom is jsdom's own Blob, which Node's Request can't read: pass its bytes.
    const body = init.body && typeof init.body === "object" && "arrayBuffer" in init.body ? await (init.body as Blob).arrayBuffer() : (init.body ?? null);
    if (inFlight++ === 0) pageOpened = openedForTests();
    try {
      return await app.app.fetch(new Request(url, { method: init.method ?? "GET", headers, body }), app.bindings);
    } finally {
      if (--inFlight === 0) openForTests(pageOpened);
    }
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
  return { router, server: app };
}

/**
 * Holds the page's requests that `match` before they reach the server, until released: what the page does meanwhile is
 * what a slow network shows. Call it after `renderApp`, which answers the page's requests.
 */
export function holdRequests(match: (method: string, path: string) => boolean) {
  const send = globalThis.fetch;
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    if (match(init.method ?? "GET", url.pathname)) {
      held += 1;
      await released;
    }
    return send(input, init);
  });
  return { release, held: () => held };
}

/** A step's own Save: the last on the page, as each slip open on it has one too. */
export const pageSave = () => screen.getAllByRole("button", { name: "Save" }).at(-1)!;

/**
 * Clicks a control once it is enabled: one an earlier request disabled is enabled again only once that request has
 * ended and the page has rendered, and a click on it before then does nothing.
 */
export async function clickWhenEnabled(control: () => HTMLElement) {
  await waitFor(() => expect((control() as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(control());
}

/** Answers the page's next request that `match` with a 500, as a server having trouble would; the ones after reach it. */
export function failRequestOnce(match: (method: string, path: string) => boolean) {
  const send = globalThis.fetch;
  let failed = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    if (!failed && match(init.method ?? "GET", url.pathname)) {
      failed = true;
      return new Response(JSON.stringify({ error: { code: "internal", message: "Something went wrong" } }), { status: 500, headers: { "Content-Type": "application/json" } });
    }
    return send(input, init);
  });
  return { failed: () => failed };
}

/** The files the page hands to the browser's download (a Blob URL and an `<a download>` click): each one's name and bytes. */
export function catchDownloads() {
  const saved: { name: string; blob: Blob }[] = [];
  const blobs = new Map<string, Blob>();
  const created = URL.createObjectURL;
  const revoked = URL.revokeObjectURL;
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:taxi-test/${blobs.size}`;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download && blobs.has(this.href)) saved.push({ name: this.download, blob: blobs.get(this.href)! });
  });
  onTestFinished(() => {
    URL.createObjectURL = created;
    // saveFile revokes its URL a second later, maybe after this test: jsdom has no revokeObjectURL, so a late call would
    // throw in whichever test runs then. Its own URLs are let go quietly; any other goes to the original, if there is one.
    URL.revokeObjectURL = (url: string) => {
      if (!url.startsWith("blob:taxi-test/")) revoked?.call(URL, url);
    };
    click.mockRestore();
  });
  return saved;
}

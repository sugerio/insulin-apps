import { drizzle } from "drizzle-orm/d1";
import { migrate } from "drizzle-orm/d1/migrator";
import { resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import type { Country, ShareRole } from "#shared";
import { createApp, type AppEnv, type AppOptions } from "../../src/app/server/app.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor, storedRuleFiles } from "../../src/app/shared/rules/index.ts";
import { type LocalD1, openLocalD1 } from "../../src/local-d1.ts";

// The real server against a fresh in-memory D1 (src/local-d1.ts: foreign keys on, `batch()` atomic), with every
// migration applied the way the preview applies them. Requests carry the platform's identity headers, as the gateway
// sends them for a personal app (DESIGN.md §2.6).

export const MIGRATIONS_FOLDER = resolve(import.meta.dirname, "../../src/app/db/migrations");
export const ORIGIN = "http://app.test";

export async function openMigratedDatabase(): Promise<LocalD1> {
  const database = await openLocalD1(":memory:");
  await migrate(drizzle(database), { migrationsFolder: MIGRATIONS_FOLDER });
  return database;
}

/**
 * A person calling, as the gateway sends a personal app's caller: their id (also as the organization id), their
 * address and name, as the app's admin in the browser. `of` makes them someone the other person's profile is shared
 * with, as `role`: their calls then open that profile (`?profile=`), and the share is made the first time they call.
 */
export interface Identity {
  userId: string;
  email: string;
  name?: string;
  via?: string;
  /** `x-suger-app-role` as sent (null: none): `ADMIN` by default; an AI agent's or API client's access (`agentOf`). */
  appRole?: string | null;
  /** `x-suger-client-id`, which the gateway sends on `mcp` and `api`: the agent's or the API client's id. */
  clientId?: string;
  of?: { owner: Identity; role: ShareRole };
}

export const OWNER: Identity = { userId: "user-owner", email: "avery.owner@example.test", name: "Avery Owner" };
/** Someone Avery shared their profile with as a Viewer. */
export const VIEWER: Identity = { userId: "user-viewer", email: "vic.viewer@example.test", name: "Vic Viewer", of: { owner: OWNER, role: "VIEWER" } };
/** Someone Avery shared their profile with as an Editor. */
export const EDITOR: Identity = { userId: "user-editor", email: "eden.editor@example.test", name: "Eden Editor", of: { owner: OWNER, role: "EDITOR" } };
/** Someone Avery shared their profile with as an Admin. */
export const ADMIN: Identity = { userId: "user-admin", email: "ada.admin@example.test", name: "Ada Admin", of: { owner: OWNER, role: "ADMIN" } };
/** Another person, with nothing shared with them: they see their own profile only. */
export const OTHER: Identity = { userId: "user-other", email: "olive.other@example.test", name: "Olive Other" };

/**
 * The headers the gateway sends for a personal app: the person's id as the organization, and ADMIN in the browser; on
 * `mcp` and `api`, the access the person gave their agent or client as the app role, and its id (DESIGN.md §2.6).
 */
export function identityHeaders(identity: Identity): Record<string, string> {
  const role = identity.appRole === undefined ? "ADMIN" : identity.appRole;
  return {
    "x-suger-user-id": identity.userId,
    "x-suger-organization-id": identity.userId,
    "x-suger-app-id": "app-taxi",
    ...(role === null ? {} : { "x-suger-app-role": role }),
    "x-suger-user-email": identity.email,
    "x-suger-user-name": identity.name ?? "Test Person",
    ...(identity.via === undefined ? {} : { "x-suger-access-via": identity.via }),
    ...(identity.clientId === undefined ? {} : { "x-suger-client-id": identity.clientId }),
  };
}

/**
 * A client id of each channel's shape, as the gateway sends it: an AI agent's `mcp_` and 22 characters (G2), an API
 * client's `ia_psa_` and 22 (G3). Taxi never reads the prefix.
 */
export const CLIENT_IDS = { mcp: "mcp_Ab3dEf6hIj9kLm2oPq5rSt", api: "ia_psa_Zy8xWv5uTs2rQp9oNm6lKj" } as const;

/** `identity` calling through their own AI agent (`mcp`) or API client (`api`) with `access`, and the channel's id. */
export function agentOf(identity: Identity, via: "mcp" | "api", access: string | null, clientId: string = CLIENT_IDS[via]): Identity {
  return { ...identity, via, appRole: access, clientId };
}

/** `path` with `?profile=<id>` added. */
export function withProfileParam(path: string, profileId: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}profile=${profileId}`;
}

/** The Worker's environment the tests give the server: the database, and any variables a test adds. */
export type TestBindings = { DB: LocalD1 } & Omit<AppEnv["Bindings"], "DB">;

export interface TestServer {
  db: LocalD1;
  app: ReturnType<typeof createApp>;
  /** The Worker's environment each request gets: the database, and the variables `startServer` was given. */
  bindings: TestBindings;
  /** Sends a request as `identity` (null: no identity), with a JSON body when given. */
  call(method: string, path: string, options?: { as?: Identity | null; body?: unknown; raw?: Uint8Array<ArrayBuffer>; headers?: Record<string, string> }): Promise<Response>;
  /** The profile `identity` opens: the one shared with them (shared first, if it isn't yet), else none (their own). */
  profileOf(identity: Identity): Promise<string | null>;
  close(): void;
}

/**
 * The forms a test server prints on unless the test gives its own source: blank pages, as many as the layout measured
 * on the form published at the url (or on its French version), never downloaded and never checked against the PDF's
 * SHA-256. It keeps nothing between calls. So no test depends on a publisher's site, or on a publisher leaving its PDF
 * as it was measured (incident SUG-13400). A test that means to download the forms passes `officialForms` itself
 * (server/lib/forms.ts), with a stand-in for fetch, as test/server/forms.test.ts does.
 */
export const STAND_IN_FORMS: FormSource = {
  checkHash: false,
  async fetch(url) {
    const pages = measuredPages(url);
    if (pages === undefined) throw new Error(`No compiled rule set has a form published at ${url}`);
    // Without the dates pdf-lib writes by default, the same url gives the same bytes whenever it is asked for.
    const pdf = await PDFDocument.create({ updateMetadata: false });
    for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
    return pdf.save();
  },
};

/** The pages the layout measured on the form, or its French version, published at `url`, in any compiled year. */
function measuredPages(url: string): number | undefined {
  // A year's own file (`us-2026`) is read with its states' (`us-2026-il`), so its forms are theirs too.
  for (const name of storedRuleFiles()) {
    const year = /^([a-z]{2})-(\d{4})$/.exec(name);
    if (!year) continue;
    for (const form of rulesFor(year[1] as Country, Number(year[2]))!.forms.values()) {
      if (form.url === url) return form.pages;
      if (form.french?.url === url) return form.french.pages;
    }
  }
  return undefined;
}

/**
 * The real server on a fresh database; `env` adds variables to its Worker's environment (none by default). It prints on
 * `STAND_IN_FORMS` unless `options.forms` is a source.
 */
export async function startServer(options: AppOptions = {}, env: Omit<TestBindings, "DB"> = {}): Promise<TestServer> {
  const db = await openMigratedDatabase();
  const app = createApp({ enforceSameOrigin: true, ...options, forms: options.forms ?? STAND_IN_FORMS });
  const bindings: TestBindings = { ...env, DB: db };
  const send = (method: string, path: string, as: Identity | null, body: unknown, raw: Uint8Array<ArrayBuffer> | undefined, headers: Record<string, string>) =>
    Promise.resolve(
      app.fetch(
        new Request(`${ORIGIN}${path}`, {
          method,
          headers: {
            ...(as ? identityHeaders(as) : {}),
            ...(method === "GET" ? {} : { Origin: ORIGIN }),
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            ...headers,
          },
          body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
        }),
        bindings,
      ),
    );
  async function profileOf(identity: Identity): Promise<string | null> {
    if (!identity.of) return null;
    const { owner, role } = identity.of;
    const shared = await db
      .prepare("SELECT h.id FROM households h JOIN profile_shares s ON s.profile_id = h.id WHERE h.org_id = ? AND s.email = ?")
      .bind(owner.email, identity.email)
      .first<{ id: string }>();
    if (shared) return shared.id;
    const response = await send("POST", "/api/shares", owner, { email: identity.email, role }, undefined, {});
    if (response.status !== 201) throw new Error(`Sharing with ${identity.email} failed: ${response.status} ${await response.text()}`);
    return (await db.prepare("SELECT id FROM households WHERE org_id = ?").bind(owner.email).first<{ id: string }>())!.id;
  }
  return {
    db,
    app,
    bindings,
    async call(method, path, { as = OWNER, body, raw, headers = {} } = {}) {
      const profile = as ? await profileOf(as) : null;
      return send(method, profile ? withProfileParam(path, profile) : path, as, body, raw, headers);
    },
    profileOf,
    close: () => db.close(),
  };
}

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROUTE_TABLE, type ApiCatalog, type CreatedShare, type Me, type Person, type ProfileList, type ReadResult, type ShareList, type TaxYear } from "#shared";
import type { ReadOutcome, SlipReader } from "../../src/app/server/lib/reader.ts";
import { ADMIN, CLIENT_IDS, EDITOR, OTHER, OWNER, VIEWER, agentOf, startServer, withProfileParam, type Identity, type TestServer } from "../support/server.ts";

// A person's own AI agents (`mcp`, G2) and API clients (`api`, G3) in Taxi, which opts in with `agentAccess`
// (package.json; DESIGN.md §2.6). The gateway sends each request with the person in `x-suger-user-*`, the access they
// gave the agent or client as `x-suger-app-role` (exactly VIEWER or EDITOR), and its id as `x-suger-client-id`. Taxi
// refuses anything else before a route runs, caps the person's role on the profile they open at that access, never
// lets it share, records the client id with each change, and lets agents count at most half of a profile's AI reads.
//
// The `api` tests are the ones G3's release condition C14 cites: the role check, the client id check, the permission cap
// and sharing browser-only, each on `mcp` and on `api` alike.

const NOW = 1_767_225_600_000;
const VIAS = ["mcp", "api"] as const;
type Via = (typeof VIAS)[number];

let server: TestServer;
/** When set, each read waits on it before answering. */
let barrier: (() => Promise<void>) | undefined;
const reader: SlipReader = {
  async read() {
    await barrier?.();
    const answer: ReadOutcome = { kind: "read", taxYear: 2025, model: "test-model", slips: [] };
    return answer;
  },
};

beforeEach(async () => {
  barrier = undefined;
  server = await startServer({ now: () => NOW, reader: () => reader });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const pdf = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n%%EOF\n`) as Uint8Array<ArrayBuffer>;

/** `as` uploads a PDF into 2025 of the profile they open. */
const upload = (as: Identity, name = "t4.pdf", profile?: string) =>
  server.call("POST", profile ? withProfileParam("/api/years/2025/documents", profile) : "/api/years/2025/documents", {
    as,
    raw: pdf(name),
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(name) },
  });

/** Avery's profile with Alex in 2025, a T4 entered by hand and an uploaded file; `owner` makes it someone else's. */
async function seed(owner: Identity = OWNER) {
  const alex = await json<Person>(server.call("POST", "/api/people", { as: owner, body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { as: owner, body: { year: 2025, people: [alex.id] } }), 201);
  year = await json<TaxYear>(
    server.call("POST", "/api/years/2025/slips", { as: owner, body: { revision: year.revision, personId: alex.id, type: "T4", issuer: "Maple Tools Ltd.", boxes: { 14: "52000" } } }),
    201,
  );
  const document = (await json<ReadResult>(upload(owner, "t4.pdf"))).document!;
  year = await json<TaxYear>(server.call("GET", "/api/years/2025", { as: owner }));
  const slips = (await json<{ slips: { id: string }[] }>(server.call("GET", "/api/years/2025/slips", { as: owner }))).slips;
  const profile = (await json<Me>(server.call("GET", "/api/me", { as: owner }))).profile.id!;
  return { alex, year, document, slip: slips[0]!, profile };
}

/** Every kind of path an agent reaches: the caller's, the catalog, JSON reads and writes, the files, the PDF, uploads. */
function everyPath(data: Awaited<ReturnType<typeof seed>>) {
  return [
    ["GET", "/api/me"],
    ["GET", "/api/profiles"],
    ["GET", "/api/catalog"],
    ["GET", "/api/people"],
    ["GET", "/api/years/2025"],
    ["POST", "/api/people", { name: "Riley Martin", relationship: "child", birthDate: "2019-06-20" }],
    ["PUT", "/api/years/2025/answers", { revision: data.year.revision, personId: data.alex.id, answers: { rrspDeduction: "1000" } }],
    ["GET", `/api/years/2025/documents/${data.document.id}/file`],
    ["GET", `/api/years/2025/returns/${data.alex.id}/forms`],
    ["POST", "/api/years/2025/documents", "upload"],
    ["POST", `/api/years/2025/documents/${data.document.id}/read`],
  ] as const;
}

async function send(as: Identity, [method, path, body]: readonly [string, string, unknown?]) {
  if (body === "upload") return upload(as, "again.pdf");
  return server.call(method, path, { as, ...(body === undefined ? {} : { body }) });
}

/** What a change leaves behind, to check that a refused request changed nothing. */
async function footprint() {
  const count = async (table: string) => (await server.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
  return { audit: await count("audit_events"), people: await count("people"), documents: await count("documents"), reads: await count("ai_reads"), shares: await count("profile_shares") };
}

const permissionsOf = async (as: Identity, profile?: string) => (await json<Me>(server.call("GET", profile ? withProfileParam("/api/me", profile) : "/api/me", { as }))).permissions;

describe.each(VIAS)("on %s", (via: Via) => {
  describe("the role check", () => {
    it("refuses every path, before the route runs, when x-suger-app-role isn't exactly VIEWER or EDITOR", async () => {
      const data = await seed();
      const before = await footprint();
      // getCurrentUser (@fours/app) refuses these itself: a missing, empty or unknown role, or one in the wrong case.
      for (const role of [null, "", "viewer", "Editor", "SUPERUSER", "VIEWER,EDITOR"]) {
        for (const request of everyPath(data)) {
          const response = await send(agentOf(OWNER, via, role), request);
          expect(response.status, `${role} ${request[0]} ${request[1]}`).toBe(401);
        }
      }
      // The roles it accepts for organizations' apps, which an agent or API client never has: refused by Taxi.
      for (const role of ["ADMIN", "OWNER", "USER"]) {
        for (const request of everyPath(data)) {
          const response = await send(agentOf(OWNER, via, role), request);
          expect(response.status, `${role} ${request[0]} ${request[1]}`).toBe(403);
          expect(((await response.json()) as { error: { code: string } }).error.code).toBe("forbidden");
        }
      }
      expect(await footprint()).toEqual(before);
    });

    it("refuses them on a profile shared with the person too", async () => {
      await seed();
      const profile = (await server.profileOf(ADMIN))!;
      for (const role of ["ADMIN", "OWNER", "USER"]) {
        expect((await server.call("GET", withProfileParam("/api/people", profile), { as: agentOf({ ...ADMIN, of: undefined }, via, role) })).status, role).toBe(403);
      }
    });

    it("lets VIEWER and EDITOR in", async () => {
      await seed();
      for (const access of ["VIEWER", "EDITOR"]) {
        expect((await server.call("GET", "/api/people", { as: agentOf(OWNER, via, access) })).status, access).toBe(200);
      }
    });
  });

  describe("the client id check", () => {
    it("refuses every path, before the route runs, without x-suger-client-id or with one that isn't 1 to 64 of [A-Za-z0-9_-]", async () => {
      const data = await seed();
      const before = await footprint();
      const missing: Identity = { ...agentOf(OWNER, via, "EDITOR"), clientId: undefined };
      for (const request of everyPath(data)) {
        const response = await send(missing, request);
        expect(response.status, `missing ${request[0]} ${request[1]}`).toBe(403);
      }
      for (const clientId of ["", "mcp_has space", "ia_psa_dot.ted", "mcp_slash/slash", "x".repeat(65), "mcp_é123", "mcp_+plus"]) {
        for (const request of everyPath(data)) {
          const response = await send(agentOf(OWNER, via, "EDITOR", clientId), request);
          expect(response.status, `${JSON.stringify(clientId)} ${request[0]} ${request[1]}`).toBe(403);
        }
      }
      expect(await footprint()).toEqual(before);
    });

    it("takes the id as opaque: any 1 to 64 of [A-Za-z0-9_-], whatever its prefix", async () => {
      await seed();
      for (const clientId of ["a", "x".repeat(64), CLIENT_IDS.mcp, CLIENT_IDS.api, "some_other-client"]) {
        expect((await server.call("GET", "/api/people", { as: agentOf(OWNER, via, "VIEWER", clientId) })).status, clientId).toBe(200);
      }
    });

    it("records it with each change, with the channel, and never for the browser", async () => {
      const data = await seed();
      const added = await json<Person>(server.call("POST", "/api/people", { as: agentOf(OWNER, via, "EDITOR"), body: { name: "Riley Martin", relationship: "child", birthDate: "2019-06-20" } }), 201);
      await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { as: agentOf(OWNER, via, "EDITOR"), body: { revision: data.year.revision, personId: data.alex.id, answers: { rrspDeduction: "1000" } } }));
      const events = await server.db
        .prepare("SELECT action, actor_id, access_via, client_id FROM audit_events WHERE at = ? ORDER BY rowid")
        .bind(NOW)
        .all<{ action: string; actor_id: string; access_via: string; client_id: string | null }>();
      const mine = events.results.filter((event) => event.access_via === via);
      expect(mine.length).toBeGreaterThanOrEqual(2);
      expect(mine.every((event) => event.client_id === CLIENT_IDS[via] && event.actor_id === OWNER.userId)).toBe(true);
      expect(events.results.find((event) => event.action === "person.added" && event.access_via === via)).toBeTruthy();
      // The browser's changes (seed's) carry no client id, even when a header says one.
      expect(events.results.filter((event) => event.access_via === "browser").every((event) => event.client_id === null)).toBe(true);
      await server.call("DELETE", `/api/people/${added.id}`, { as: { ...OWNER, clientId: CLIENT_IDS[via] } });
      const removed = await server.db.prepare("SELECT access_via, client_id FROM audit_events WHERE action = 'person.removed'").first<{ access_via: string; client_id: string | null }>();
      expect(removed).toEqual({ access_via: "browser", client_id: null });
    });
  });

  describe("the permission cap", () => {
    it("gives a VIEWER agent on the person's own profile only taxi.view: it reads, and every write is refused", async () => {
      const data = await seed();
      const viewer = agentOf(OWNER, via, "VIEWER");
      expect(await permissionsOf(viewer)).toEqual(["taxi.view"]);
      expect((await json<Me>(server.call("GET", "/api/me", { as: viewer }))).role).toBe("OWNER");
      const before = await footprint();
      for (const request of everyPath(data)) {
        const response = await send(viewer, request);
        if (request[0] === "GET") {
          // The PDF of a return that isn't finished: the route ran, and says what is left.
          expect(response.status, `${request[0]} ${request[1]}`).toBe(request[1].endsWith("/forms") ? 409 : 200);
        } else {
          expect(response.status, `${request[0]} ${request[1]}`).toBe(403);
        }
      }
      for (const [method, path, body] of [
        ["POST", "/api/years", { year: 2026, people: [data.alex.id] }],
        ["PATCH", `/api/people/${data.alex.id}`, { name: "Taken" }],
        ["DELETE", `/api/people/${data.alex.id}`, undefined],
        ["POST", "/api/years/2025/slips", { revision: data.year.revision, personId: data.alex.id, type: "T4", issuer: "X", boxes: { 14: "1" } }],
        ["DELETE", `/api/years/2025/slips/${data.slip.id}`, { revision: data.year.revision }],
        ["DELETE", `/api/years/2025/documents/${data.document.id}`, { revision: data.year.revision }],
      ] as const) {
        expect((await server.call(method, path, { as: viewer, ...(body === undefined ? {} : { body }) })).status, `${method} ${path}`).toBe(403);
      }
      expect(await footprint()).toEqual(before);
    });

    it("gives an EDITOR agent on the person's own profile taxi.prepare and taxi.view, never taxi.share", async () => {
      await seed();
      const editor = agentOf(OWNER, via, "EDITOR");
      expect(await permissionsOf(editor)).toEqual(["taxi.prepare", "taxi.view"]);
      expect((await server.call("POST", "/api/people", { as: editor, body: { name: "Riley Martin", relationship: "child", birthDate: "2019-06-20" } })).status).toBe(201);
      expect((await upload(editor, "w2.pdf")).status).toBe(200);
    });

    // The brief's §6 table: each agent gets the lower of its own access and the share's role on that profile.
    const TABLE = [
      { share: ADMIN, access: "VIEWER", permissions: ["taxi.view"] },
      { share: ADMIN, access: "EDITOR", permissions: ["taxi.prepare", "taxi.view"] },
      { share: EDITOR, access: "VIEWER", permissions: ["taxi.view"] },
      { share: EDITOR, access: "EDITOR", permissions: ["taxi.prepare", "taxi.view"] },
      { share: VIEWER, access: "VIEWER", permissions: ["taxi.view"] },
      { share: VIEWER, access: "EDITOR", permissions: ["taxi.view"] },
    ] as const;
    for (const { share, access, permissions } of TABLE) {
      it(`gives ${access === "EDITOR" ? "an" : "a"} ${access} agent on a profile shared as ${share.of!.role} ${permissions.join(" and ")}`, async () => {
        const data = await seed();
        const agent = agentOf(share, via, access);
        const prepares = (permissions as readonly string[]).includes("taxi.prepare");
        expect(await permissionsOf(agent)).toEqual(permissions);
        const added = await server.call("POST", "/api/people", { as: agent, body: { name: "Riley Martin", relationship: "child", birthDate: "2019-06-20" } });
        expect(added.status).toBe(prepares ? 201 : 403);
        const saved = await server.call("PUT", "/api/years/2025/answers", { as: agent, body: { revision: data.year.revision, personId: data.alex.id, answers: { rrspDeduction: "1000" } } });
        expect(saved.status).toBe(prepares ? 200 : 403);
        expect((await upload(agent, "w2.pdf")).status).toBe(prepares ? 200 : 403);
        // Reads, the stored file and the PDF on every share.
        expect((await server.call("GET", "/api/years/2025", { as: agent })).status).toBe(200);
        expect((await server.call("GET", `/api/years/2025/documents/${data.document.id}/file`, { as: agent })).status).toBe(200);
        expect((await server.call("GET", `/api/years/2025/returns/${data.alex.id}/forms`, { as: agent })).status).toBe(409);
        // Never sharing, on an Admin share too.
        expect((await server.call("POST", "/api/shares", { as: agent, body: { email: "pat@example.test", role: "VIEWER" } })).status).toBe(403);
      });
    }

    it("publishes in GET /api/profiles each profile's permissions after the cap", async () => {
      await seed();
      await seed(OTHER);
      await server.profileOf(EDITOR);
      await json<CreatedShare>(server.call("POST", "/api/shares", { as: OTHER, body: { email: EDITOR.email, role: "ADMIN" } }), 201);
      const person = { ...EDITOR, of: undefined };
      const listed = async (as: Identity) =>
        (await json<ProfileList>(server.call("GET", "/api/profiles", { as }))).profiles.map((profile) => [profile.owner.email, profile.role, profile.permissions]);
      expect(await listed(agentOf(person, via, "VIEWER"))).toEqual([
        [EDITOR.email, "OWNER", ["taxi.view"]],
        [OWNER.email, "EDITOR", ["taxi.view"]],
        [OTHER.email, "ADMIN", ["taxi.view"]],
      ]);
      expect(await listed(agentOf(person, via, "EDITOR"))).toEqual([
        [EDITOR.email, "OWNER", ["taxi.prepare", "taxi.view"]],
        [OWNER.email, "EDITOR", ["taxi.prepare", "taxi.view"]],
        [OTHER.email, "ADMIN", ["taxi.prepare", "taxi.view"]],
      ]);
      // The browser's are its role's, as before.
      expect(await listed(person)).toEqual([
        [EDITOR.email, "OWNER", ["taxi.prepare", "taxi.view", "taxi.share"]],
        [OWNER.email, "EDITOR", ["taxi.prepare", "taxi.view"]],
        [OTHER.email, "ADMIN", ["taxi.prepare", "taxi.view", "taxi.share"]],
      ]);
    });

    it("lists in GET /api/catalog only what the capped caller may use on the profile it names", async () => {
      await seed();
      const profile = (await server.profileOf(ADMIN))!;
      const person = { ...ADMIN, of: undefined };
      const catalog = async (as: Identity, on?: string) =>
        (await json<ApiCatalog>(server.call("GET", on ? withProfileParam("/api/catalog", on) : "/api/catalog", { as }))).endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`);
      const viewerOnShared = await catalog(agentOf(person, via, "VIEWER"), profile);
      expect(viewerOnShared.filter((path) => !path.startsWith("GET "))).toEqual([]);
      expect(viewerOnShared).toContain("GET /api/years/{year}/documents/{id}/file");
      expect(viewerOnShared).toContain("GET /api/years/{year}/returns/{personId}/forms");
      const editorOnShared = await catalog(agentOf(person, via, "EDITOR"), profile);
      expect(editorOnShared).toContain("POST /api/people");
      expect(editorOnShared).toContain("PUT /api/years/{year}/answers");
      // No share route at all, the list of shares included: sharing is the browser's.
      for (const paths of [viewerOnShared, editorOnShared, await catalog(agentOf(person, via, "EDITOR"))]) {
        expect(paths.filter((path) => path.includes("/api/shares"))).toEqual([]);
        expect(paths).toContain("GET /api/profiles");
      }
      // The browser's catalog on the same profile keeps them.
      expect(await catalog(person, profile)).toEqual(expect.arrayContaining(["GET /api/shares", "POST /api/shares", "PATCH /api/shares/{id}", "DELETE /api/shares/{id}"]));
      // An EDITOR agent on a profile shared as Viewer gets the Viewer's catalog.
      await seed(OTHER);
      await json<CreatedShare>(server.call("POST", "/api/shares", { as: OTHER, body: { email: ADMIN.email, role: "VIEWER" } }), 201);
      const others = (await json<Me>(server.call("GET", "/api/me", { as: OTHER }))).profile.id!;
      expect((await catalog(agentOf(person, via, "EDITOR"), others)).filter((path) => !path.startsWith("GET "))).toEqual([]);
    });
  });

  describe("sharing is browser-only", () => {
    it("marks every share route browser-only, and refuses it as that before any permission", async () => {
      const shareRoutes = ROUTE_TABLE.filter((route) => route.path.startsWith("/api/shares"));
      expect(shareRoutes.map((route) => `${route.method} ${route.path}`).sort()).toEqual(["DELETE /api/shares/:id", "GET /api/shares", "PATCH /api/shares/:id", "POST /api/shares"]);
      expect(shareRoutes.every((route) => "browserOnly" in route && route.browserOnly === true)).toBe(true);
      // The browser-only refusal, not a missing permission's: an EDITOR agent on its own profile lists, views and leaves
      // with taxi.view, and the owner's permissions would let it share were it not the browser's to do.
      await seed();
      const { share } = await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } }), 201);
      const agent = agentOf(OWNER, via, "EDITOR");
      for (const [method, path, body] of [
        ["GET", "/api/shares", undefined],
        ["POST", "/api/shares", { email: "kim@example.test", role: "VIEWER" }],
        ["PATCH", `/api/shares/${share.id}`, { role: "ADMIN" }],
        ["DELETE", `/api/shares/${share.id}`, undefined],
      ] as const) {
        const response = await server.call(method, path, { as: agent, ...(body === undefined ? {} : { body }) });
        expect(response.status, `${method} ${path}`).toBe(403);
        expect(((await response.json()) as { error: { message: string } }).error.message, `${method} ${path}`).toBe("Sharing is done in the browser, by a person");
      }
    });

    it("refuses every share route, listing the shares included, on an Admin share and on the person's own profile", async () => {
      await seed();
      const profile = (await server.profileOf(ADMIN))!;
      const { share } = await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } }), 201);
      const mine = (await json<ShareList>(server.call("GET", "/api/shares"))).shares.find((each) => each.email === ADMIN.email)!;
      const before = await footprint();
      for (const access of ["VIEWER", "EDITOR"]) {
        for (const as of [agentOf(ADMIN, via, access), agentOf(OWNER, via, access)]) {
          const on = (path: string) => (as.of ? withProfileParam(path, profile) : path);
          expect((await server.call("GET", on("/api/shares"), { as: { ...as, of: undefined } })).status, `${access} list`).toBe(403);
          expect((await server.call("POST", on("/api/shares"), { as: { ...as, of: undefined }, body: { email: "kim@example.test", role: "VIEWER" } })).status, `${access} share`).toBe(403);
          expect((await server.call("PATCH", on(`/api/shares/${share.id}`), { as: { ...as, of: undefined }, body: { role: "ADMIN" } })).status, `${access} change`).toBe(403);
          expect((await server.call("DELETE", on(`/api/shares/${share.id}`), { as: { ...as, of: undefined } })).status, `${access} remove`).toBe(403);
        }
        // Not even to leave: that is done in the browser too.
        expect((await server.call("DELETE", withProfileParam(`/api/shares/${mine.id}`, profile), { as: agentOf({ ...ADMIN, of: undefined }, via, access) })).status).toBe(403);
      }
      expect(await footprint()).toEqual(before);
    });

    it("still lets the person share in the browser", async () => {
      await seed();
      expect((await server.call("GET", "/api/shares")).status).toBe(200);
      expect((await server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } })).status).toBe(201);
    });
  });

  describe("which profiles", () => {
    it("loses a profile at the next request after its share is removed, and gets the lower role's permissions after it is lowered", async () => {
      await seed();
      const profile = (await server.profileOf(ADMIN))!;
      const agent = agentOf({ ...ADMIN, of: undefined }, via, "EDITOR");
      const people = () => server.call("POST", withProfileParam("/api/people", profile), { as: agent, body: { name: "Riley Martin", relationship: "child", birthDate: "2019-06-20" } });
      expect((await people()).status).toBe(201);
      const share = (await json<ShareList>(server.call("GET", "/api/shares"))).shares.find((each) => each.email === ADMIN.email)!;
      await json(server.call("PATCH", `/api/shares/${share.id}`, { body: { role: "VIEWER" } }));
      expect((await people()).status).toBe(403);
      expect(await permissionsOf(agent, profile)).toEqual(["taxi.view"]);
      expect((await server.call("DELETE", `/api/shares/${share.id}`)).status).toBe(204);
      expect((await server.call("GET", withProfileParam("/api/people", profile), { as: agent })).status).toBe(404);
      expect((await server.call("GET", withProfileParam("/api/me", profile), { as: agent })).status).toBe(404);
      expect((await json<ProfileList>(server.call("GET", "/api/profiles", { as: agent }))).profiles.map((each) => each.owner.email)).toEqual([ADMIN.email]);
    });

    it("finishes an upload under the access it was admitted with when the share is lowered or removed during it, and the next request gets the new one", async () => {
      await seed();
      const profile = (await server.profileOf(ADMIN))!;
      const agent = agentOf({ ...ADMIN, of: undefined }, via, "EDITOR");
      const share = (await json<ShareList>(server.call("GET", "/api/shares"))).shares.find((each) => each.email === ADMIN.email)!;
      for (const change of ["lower", "remove"] as const) {
        // Each upload starts on an Admin share.
        await json(server.call("PATCH", `/api/shares/${share.id}`, { body: { role: "ADMIN" } }));
        let started!: () => void;
        const reading = new Promise<void>((resolve) => (started = resolve));
        let release!: () => void;
        barrier = () => {
          started();
          return new Promise<void>((resolve) => (release = resolve));
        };
        const pending = upload(agent, `${change}.pdf`, profile);
        await reading;
        if (change === "lower") await json(server.call("PATCH", `/api/shares/${share.id}`, { body: { role: "VIEWER" } }));
        else expect((await server.call("DELETE", `/api/shares/${share.id}`)).status).toBe(204);
        release();
        const finished = await pending;
        expect(finished.status, change).toBe(200);
        // Read and kept in the profile it was admitted to.
        expect(((await finished.json()) as ReadResult).document?.name).toBe(`${change}.pdf`);
        barrier = undefined;
        expect((await upload(agent, `${change}-next.pdf`, profile)).status, change).toBe(change === "lower" ? 403 : 404);
      }
    });

    it("reaches a profile shared after the agent connected at once, and switches between an Admin share and a Viewer share in turn", async () => {
      await seed();
      await seed(OTHER);
      const person = { ...EDITOR, of: undefined };
      const agent = agentOf(person, via, "EDITOR");
      expect((await json<ProfileList>(server.call("GET", "/api/profiles", { as: agent }))).profiles).toHaveLength(1);
      // Shared after its first request: reachable at the next one.
      await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: EDITOR.email, role: "ADMIN" } }), 201);
      await json<CreatedShare>(server.call("POST", "/api/shares", { as: OTHER, body: { email: EDITOR.email, role: "VIEWER" } }), 201);
      const { profiles } = await json<ProfileList>(server.call("GET", "/api/profiles", { as: agent }));
      const admin = profiles.find((each) => each.owner.email === OWNER.email)!.id!;
      const viewer = profiles.find((each) => each.owner.email === OTHER.email)!.id!;
      const add = (on: string, name: string) => server.call("POST", withProfileParam("/api/people", on), { as: agent, body: { name, relationship: "child", birthDate: "2019-06-20" } });
      expect((await add(admin, "One")).status).toBe(201);
      expect((await add(viewer, "Two")).status).toBe(403);
      expect((await add(admin, "Three")).status).toBe(201);
      expect((await add(viewer, "Four")).status).toBe(403);
      expect((await server.call("GET", withProfileParam("/api/people", viewer), { as: agent })).status).toBe(200);
    });

    it("answers a profile that isn't shared with the person as not found, the same as one that doesn't exist", async () => {
      const data = await seed();
      const agent = agentOf(OTHER, via, "EDITOR");
      const unshared = await server.call("GET", withProfileParam("/api/people", data.profile), { as: agent });
      const missing = await server.call("GET", withProfileParam("/api/people", crypto.randomUUID()), { as: agent });
      expect([unshared.status, missing.status]).toEqual([404, 404]);
      expect(await unshared.json()).toEqual(await missing.json());
      expect((await server.call("GET", withProfileParam(`/api/years/2025/documents/${data.document.id}/file`, data.profile), { as: agent })).status).toBe(404);
    });

    it("never takes one profile's ids under another's ?profile=", async () => {
      const a = await seed();
      const b = await seed(OTHER);
      await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: EDITOR.email, role: "EDITOR" } }), 201);
      await json<CreatedShare>(server.call("POST", "/api/shares", { as: OTHER, body: { email: EDITOR.email, role: "EDITOR" } }), 201);
      const agent = agentOf({ ...EDITOR, of: undefined }, via, "EDITOR");
      const underB = (path: string) => withProfileParam(path, b.profile);
      const before = await footprint();
      expect((await server.call("PATCH", underB(`/api/people/${a.alex.id}`), { as: agent, body: { name: "Taken" } })).status).toBe(404);
      expect((await server.call("DELETE", underB(`/api/people/${a.alex.id}`), { as: agent })).status).toBe(404);
      expect((await server.call("GET", underB(`/api/years/2025/documents/${a.document.id}/file`), { as: agent })).status).toBe(404);
      expect((await server.call("DELETE", underB(`/api/years/2025/documents/${a.document.id}`), { as: agent, body: { revision: b.year.revision } })).status).toBe(404);
      expect((await server.call("POST", underB(`/api/years/2025/documents/${a.document.id}/read`), { as: agent })).status).toBe(404);
      expect((await server.call("PATCH", underB(`/api/years/2025/slips/${a.slip.id}`), { as: agent, body: { revision: b.year.revision, issuer: "Taken" } })).status).toBe(404);
      expect((await server.call("DELETE", underB(`/api/years/2025/slips/${a.slip.id}`), { as: agent, body: { revision: b.year.revision } })).status).toBe(404);
      expect((await server.call("GET", underB(`/api/years/2025/returns/${a.alex.id}/forms`), { as: agent })).status).toBe(404);
      expect((await server.call("PUT", underB("/api/years/2025/answers"), { as: agent, body: { revision: b.year.revision, personId: a.alex.id, answers: { rrspDeduction: "1" } } })).status).toBe(400);
      expect(await footprint()).toEqual(before);
      // A's ids still work under A's own ?profile=.
      expect((await server.call("GET", withProfileParam(`/api/years/2025/documents/${a.document.id}/file`, a.profile), { as: agent })).status).toBe(200);
    });
  });

  describe("the two routes before the identity check", () => {
    it("answers /api/health with no identity and no data, whatever the headers", async () => {
      for (const role of ["VIEWER", "ADMIN", null]) {
        const response = await server.call("GET", "/api/health", { as: agentOf(OWNER, via, role) });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, service: "taxi" });
      }
      // With no identity at all, marked with the channel or not.
      for (const headers of [{ "x-suger-access-via": via }, {}] as Record<string, string>[]) {
        const response = await server.call("GET", "/api/health", { as: null, headers });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, service: "taxi" });
      }
    });

    it("refuses /api/scheduled to a request marked mcp or api, with an identity or without", async () => {
      for (const access of ["VIEWER", "EDITOR"]) {
        expect((await server.call("POST", "/api/scheduled", { as: agentOf(OWNER, via, access) })).status).toBe(403);
      }
      expect((await server.call("POST", "/api/scheduled", { as: null, headers: { "x-suger-access-via": via } })).status).toBe(403);
      expect((await server.call("POST", "/api/scheduled", { as: null, headers: { "x-suger-access-via": "schedule" } })).status).toBe(200);
    });
  });
});

describe("one channel", () => {
  it("takes an unknown x-suger-access-via as an API client, the most limited, for the cap, the client id and the audit", async () => {
    await seed();
    const unknown = (access: string | null, clientId?: string): Identity => ({ ...OWNER, via: "cli", appRole: access, ...(clientId ? { clientId } : {}) });
    expect((await server.call("GET", "/api/people", { as: unknown("ADMIN", "cli_1") })).status).toBe(403);
    expect((await server.call("GET", "/api/people", { as: unknown("EDITOR") })).status).toBe(403);
    const me = await json<Me>(server.call("GET", "/api/me", { as: unknown("EDITOR", "cli_1") }));
    expect(me).toMatchObject({ accessVia: "api", permissions: ["taxi.prepare", "taxi.view"] });
    expect((await server.call("GET", "/api/shares", { as: unknown("EDITOR", "cli_1") })).status).toBe(403);
    await json<Person>(server.call("POST", "/api/people", { as: unknown("EDITOR", "cli_1"), body: { name: "Riley Martin", relationship: "child", birthDate: "2019-06-20" } }), 201);
    const event = await server.db.prepare("SELECT access_via, client_id FROM audit_events WHERE action = 'person.added' ORDER BY rowid DESC").first();
    expect(event).toEqual({ access_via: "api", client_id: "cli_1" });
  });

  it("leaves the browser as it was: no app role counts, and the person is the owner of their own profile", async () => {
    await seed();
    for (const role of ["ADMIN", "VIEWER", "EDITOR", "OWNER", "USER"]) {
      const me = await json<Me>(server.call("GET", "/api/me", { as: { ...OWNER, appRole: role } }));
      expect(me, role).toMatchObject({ role: "OWNER", accessVia: "browser", permissions: ["taxi.prepare", "taxi.view", "taxi.share"] });
    }
    expect((await json<Me>(server.call("GET", "/api/me", { as: { ...OWNER, via: "browser", appRole: "VIEWER" } }))).permissions).toContain("taxi.share");
    expect((await server.call("GET", "/api/shares")).status).toBe(200);
  });
});

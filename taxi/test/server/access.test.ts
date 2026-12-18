import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ApiCatalog, type CreatedShare, type Me, type Person, type ProfileList, type Share, type ShareList } from "#shared";
import { ADMIN, EDITOR, OTHER, OWNER, VIEWER, startServer, withProfileParam, type Identity, type TestServer } from "../support/server.ts";

let server: TestServer;
beforeEach(async () => {
  server = await startServer();
});
afterEach(() => server.close());

const json = async <T>(response: Promise<Response>): Promise<T> => (await response).json() as Promise<T>;

async function seed(): Promise<Person> {
  const response = await server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } });
  const alex = (await response.json()) as Person;
  expect((await server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } })).status).toBe(201);
  return alex;
}

/** Someone with their own profile and nothing shared: a fresh identity, by address. */
const person = (name: string): Identity => ({ userId: `user-${name}`, email: `${name}@example.test`, name });

describe("identity", () => {
  it("answers 401 without the platform's identity", async () => {
    expect((await server.call("GET", "/api/me", { as: null })).status).toBe(401);
  });

  it("answers 401 without an e-mail address, which is how Taxi knows someone", async () => {
    expect((await server.call("GET", "/api/me", { as: { ...OWNER, email: "" } })).status).toBe(401);
    expect((await server.call("GET", "/api/me", { as: { ...OWNER, email: "not an address" } })).status).toBe(401);
  });

  it("treats a request marked as the tick as nobody on every other route", async () => {
    expect((await server.call("GET", "/api/me", { as: { ...OWNER, via: "schedule" } })).status).toBe(401);
  });

  it("makes everyone the owner of their own profile, whatever the platform sends as their app role", async () => {
    const me = await json<Me>(server.call("GET", "/api/me", { as: OTHER, headers: { "x-suger-app-role": "VIEWER", "x-suger-app-permissions": "" } }));
    expect(me).toMatchObject({
      role: "OWNER",
      permissions: ["taxi.prepare", "taxi.view", "taxi.share"],
      accessVia: "browser",
      preview: false,
      profile: { id: null, own: true, owner: { email: OTHER.email, name: OTHER.name } },
    });
  });

  it("lets in every address the platform signs people in with, and shares with it", async () => {
    // Shaped like someone@example.test, as Insulin Apps checks them, though not all are what a stricter rule would take.
    for (const email of ["sam&co@example.test", "josé@example.test", "lee@my_host.example.test"]) {
      const me = await server.call("GET", "/api/me", { as: { userId: `user-${email.length}`, email, name: "Someone" } });
      expect(me.status, email).toBe(200);
      expect(((await me.json()) as Me).profile.owner.email).toBe(email);
      expect((await server.call("POST", "/api/shares", { body: { email: email.toUpperCase(), role: "VIEWER" } })).status, email).toBe(201);
    }
    const { shares } = await json<ShareList>(server.call("GET", "/api/shares"));
    expect(shares.map((share) => share.email).sort()).toEqual(["josé@example.test", "lee@my_host.example.test", "sam&co@example.test"]);
  });

  it("knows a person by their address, whatever the case it comes in", async () => {
    const alex = await seed();
    const shouting = { ...OWNER, userId: "user-owner-2", email: OWNER.email.toUpperCase() };
    const people = await json<{ people: Person[] }>(server.call("GET", "/api/people", { as: shouting }));
    expect(people.people.map((each) => each.id)).toEqual([alex.id]);
  });

  it("says the role on a profile shared with someone", async () => {
    await seed();
    const me = await json<Me>(server.call("GET", "/api/me", { as: VIEWER }));
    expect(me).toMatchObject({ role: "VIEWER", permissions: ["taxi.view"], profile: { own: false, owner: { email: OWNER.email } } });
    expect(me.profile.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("roles on a shared profile", () => {
  it("lets a viewer read but not change", async () => {
    const alex = await seed();
    expect((await server.call("GET", "/api/years/2025", { as: VIEWER })).status).toBe(200);
    expect((await server.call("POST", "/api/people", { as: VIEWER, body: { name: "X", relationship: "child", birthDate: "2020-01-01" } })).status).toBe(403);
    expect((await server.call("DELETE", `/api/people/${alex.id}`, { as: VIEWER })).status).toBe(403);
    expect((await server.call("POST", "/api/years", { as: VIEWER, body: { year: 2025, people: [alex.id] } })).status).toBe(403);
  });

  it("lets an editor prepare the owner's returns, in the owner's profile", async () => {
    await seed();
    const added = await server.call("POST", "/api/people", { as: EDITOR, body: { name: "Jamie Martin", relationship: "child", birthDate: "2019-06-20" } });
    expect(added.status).toBe(201);
    const owners = await json<{ people: Person[] }>(server.call("GET", "/api/people"));
    expect(owners.people.map((each) => each.name)).toContain("Jamie Martin");
    // The editor's own profile is untouched.
    const own = await json<{ people: Person[] }>(server.call("GET", "/api/people", { as: { ...EDITOR, of: undefined } }));
    expect(own.people).toEqual([]);
  });

  it("lets an editor change nothing about who has access", async () => {
    await seed();
    expect((await server.call("POST", "/api/shares", { as: EDITOR, body: { email: "pat@example.test", role: "VIEWER" } })).status).toBe(403);
    const { shares } = await json<ShareList>(server.call("GET", "/api/shares", { as: EDITOR }));
    const viewer = await server.call("POST", "/api/shares", { body: { email: VIEWER.email, role: "VIEWER" } });
    const viewerShare = ((await viewer.json()) as CreatedShare).share;
    expect((await server.call("PATCH", `/api/shares/${viewerShare.id}`, { as: EDITOR, body: { role: "ADMIN" } })).status).toBe(403);
    expect((await server.call("DELETE", `/api/shares/${viewerShare.id}`, { as: EDITOR })).status).toBe(403);
    expect(shares.map((share) => share.email)).toEqual([EDITOR.email]);
  });

  it("lets an admin share the owner's profile, as the owner does", async () => {
    await seed();
    const created = await server.call("POST", "/api/shares", { as: ADMIN, body: { email: "pat@example.test", role: "EDITOR" } });
    expect(created.status).toBe(201);
    const { shares, owner } = await json<ShareList>(server.call("GET", "/api/shares"));
    expect(owner).toEqual({ email: OWNER.email, name: OWNER.name });
    expect(shares.map((share) => [share.email, share.role, share.invitedBy])).toEqual([
      [ADMIN.email, "ADMIN", OWNER.email],
      ["pat@example.test", "EDITOR", ADMIN.email],
    ]);
  });

  it("follows a change of role at once", async () => {
    await seed();
    const viewerProfile = await server.profileOf(VIEWER);
    const { shares } = await json<ShareList>(server.call("GET", "/api/shares"));
    const updated = await server.call("PATCH", `/api/shares/${shares[0]!.id}`, { body: { role: "EDITOR" } });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as Share).role).toBe("EDITOR");
    expect((await json<Me>(server.call("GET", "/api/me", { as: VIEWER }))).role).toBe("EDITOR");
    expect(viewerProfile).toBe(await server.profileOf(VIEWER));
    expect((await server.call("POST", "/api/people", { as: VIEWER, body: { name: "X", relationship: "child", birthDate: "2020-01-01" } })).status).toBe(201);
  });

  it("publishes only the routes the caller may use", async () => {
    await seed();
    const catalog = async (as: Identity) => (await json<ApiCatalog>(server.call("GET", "/api/catalog", { as }))).endpoints;
    const ownerPaths = (await catalog(OWNER)).map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(ownerPaths).toContain("PUT /api/years/{year}/personal-info");
    expect(ownerPaths).toContain("POST /api/shares");
    expect(ownerPaths).not.toContain("POST /api/scheduled");
    // A viewer changes nothing, but may leave the profile.
    const viewerChanges = (await catalog(VIEWER)).filter((endpoint) => endpoint.method !== "GET").map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(viewerChanges).toEqual(["DELETE /api/shares/{id}"]);
    const editorPaths = (await catalog(EDITOR)).map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(editorPaths).toContain("POST /api/people");
    expect(editorPaths).not.toContain("POST /api/shares");
  });

  it("offers the profile in every catalog entry that acts on one", async () => {
    const endpoints = (await json<ApiCatalog>(server.call("GET", "/api/catalog"))).endpoints;
    const people = endpoints.find((endpoint) => endpoint.method === "GET" && endpoint.path === "/api/people");
    expect(people!.query).toMatchObject({ properties: { profile: expect.objectContaining({ type: "string" }) } });
    const profiles = endpoints.find((endpoint) => endpoint.path === "/api/profiles");
    expect(profiles!.query).toBeNull();
  });

  it("publishes the endpoints that answer with a file to those who may read them", async () => {
    await seed();
    const viewer = (await json<ApiCatalog>(server.call("GET", "/api/catalog", { as: VIEWER }))).endpoints;
    const file = viewer.find((endpoint) => endpoint.path === "/api/years/{year}/documents/{id}/file");
    expect(file).toMatchObject({ method: "GET", body: null, summary: expect.stringMatching(/PDF, PNG or JPEG/) });
    const forms = viewer.find((endpoint) => endpoint.path === "/api/years/{year}/returns/{personId}/forms");
    expect(forms).toMatchObject({ method: "GET", body: null, summary: expect.stringMatching(/PDF/) });
    expect(forms!.query).toMatchObject({ type: "object", properties: { download: expect.objectContaining({ type: "string" }) } });
  });

  it("blocks a cross-site write", async () => {
    const response = await server.call("POST", "/api/people", {
      body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" },
      headers: { Origin: "https://elsewhere.example" },
    });
    expect(response.status).toBe(403);
  });
});

describe("whose profile", () => {
  it("never shows or changes a profile that isn't shared with the caller", async () => {
    const alex = await seed();
    expect((await server.call("GET", "/api/years/2025", { as: OTHER })).status).toBe(404);
    expect((await server.call("PATCH", `/api/people/${alex.id}`, { as: OTHER, body: { name: "Taken" } })).status).toBe(404);
    expect((await server.call("DELETE", `/api/people/${alex.id}`, { as: OTHER })).status).toBe(404);
    const theirs = await json<{ years: unknown[]; people: unknown[] }>(server.call("GET", "/api/years", { as: OTHER }));
    expect(theirs).toMatchObject({ years: [], people: [] });
    // Each person has a profile of their own.
    expect((await server.call("POST", "/api/people", { as: OTHER, body: { name: "Olive", relationship: "self", birthDate: "1980-01-01" } })).status).toBe(201);
  });

  it("answers a profile id that isn't shared with the caller as not found, the same as one that doesn't exist", async () => {
    await seed();
    const owners = await server.profileOf(VIEWER);
    const unshared = await server.call("GET", withProfileParam("/api/people", owners!), { as: OTHER });
    const missing = await server.call("GET", withProfileParam("/api/people", crypto.randomUUID()), { as: OTHER });
    expect([unshared.status, missing.status]).toEqual([404, 404]);
    expect(await unshared.json()).toEqual(await missing.json());
    expect((await server.call("GET", "/api/people?profile=not-an-id", { as: OTHER })).status).toBe(400);
  });

  it("opens your own profile by its id too", async () => {
    await seed();
    const id = (await server.profileOf(VIEWER))!;
    const me = await json<Me>(server.call("GET", withProfileParam("/api/me", id)));
    expect(me).toMatchObject({ role: "OWNER", profile: { id, own: true } });
  });

  it("gives no organization's owner or admin any way in: the headers that would are ignored", async () => {
    await seed();
    const orgOwner = { ...person("org-owner"), userId: "user-org-owner" };
    const headers = { "x-suger-org-role": "OWNER", "x-suger-app-role": "OWNER", "x-suger-organization-id": "org-shared" };
    const id = (await server.profileOf(VIEWER))!;
    expect((await server.call("GET", withProfileParam("/api/people", id), { as: orgOwner, headers })).status).toBe(404);
    expect((await json<{ people: Person[] }>(server.call("GET", "/api/people", { as: orgOwner, headers }))).people).toEqual([]);
  });

  it("lists your own profile first, then those shared with you", async () => {
    await seed();
    await server.profileOf(VIEWER);
    await server.call("POST", "/api/people", { as: OTHER, body: { name: "Olive", relationship: "self", birthDate: "1980-01-01" } });
    await server.call("POST", "/api/shares", { as: OTHER, body: { email: VIEWER.email, role: "EDITOR" } });
    const { profiles } = await json<ProfileList>(server.call("GET", "/api/profiles", { as: { ...VIEWER, of: undefined } }));
    expect(profiles.map((profile) => [profile.own, profile.owner.email, profile.role])).toEqual([
      [true, VIEWER.email, "OWNER"],
      [false, OWNER.email, "VIEWER"],
      [false, OTHER.email, "EDITOR"],
    ]);
    expect(profiles[1]!.owner.name).toBe(OWNER.name);
    expect(profiles[0]!.id).toBeNull();
  });
});

describe("sharing", () => {
  it("shares by address, in lower case, and refuses the owner's own address or a second share", async () => {
    await seed();
    const created = await server.call("POST", "/api/shares", { body: { email: "  Pat.Lee@Example.TEST ", role: "VIEWER" } });
    expect(created.status).toBe(201);
    expect((await created.json()) as CreatedShare).toMatchObject({ share: { email: "pat.lee@example.test", role: "VIEWER", invitedBy: OWNER.email }, emailed: false });
    expect((await server.call("POST", "/api/shares", { body: { email: "pat.lee@example.test", role: "EDITOR" } })).status).toBe(409);
    expect((await server.call("POST", "/api/shares", { body: { email: OWNER.email.toUpperCase(), role: "EDITOR" } })).status).toBe(409);
    expect((await server.call("POST", "/api/shares", { body: { email: "nobody", role: "EDITOR" } })).status).toBe(400);
    expect((await server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "OWNER" } })).status).toBe(400);
  });

  it("lists shares made in the same millisecond in the order they were made", async () => {
    // A fixed clock gives every share the same created_at, and ids that count down would put them last first if the
    // id broke the tie.
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000 });
    await seed();
    let next = 0xffff;
    const ids = vi.spyOn(crypto, "randomUUID").mockImplementation(() => `00000000-0000-4000-8000-${(next--).toString(16).padStart(12, "0")}`);
    try {
      expect((await server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } })).status).toBe(201);
      await server.profileOf(ADMIN);
      expect((await server.call("POST", "/api/shares", { as: ADMIN, body: { email: "kim@example.test", role: "EDITOR" } })).status).toBe(201);
      expect((await server.call("POST", "/api/shares", { body: { email: "eli@example.test", role: "VIEWER" } })).status).toBe(201);
    } finally {
      ids.mockRestore();
    }
    const { shares } = await json<ShareList>(server.call("GET", "/api/shares"));
    expect(shares.map((share) => [share.email, share.createdAt])).toEqual([
      ["pat@example.test", 1_767_225_600_000],
      [ADMIN.email, 1_767_225_600_000],
      ["kim@example.test", 1_767_225_600_000],
      ["eli@example.test", 1_767_225_600_000],
    ]);
  });

  it("starts a profile when someone shares it before saving anything", async () => {
    const created = await server.call("POST", "/api/shares", { as: OTHER, body: { email: "pat@example.test", role: "EDITOR" } });
    expect(created.status).toBe(201);
    const me = await json<Me>(server.call("GET", "/api/me", { as: OTHER }));
    expect(me.profile.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("is done in the browser only: an AI agent or API client can't share, change or remove", async () => {
    await seed();
    const viaApi = { ...OWNER, via: "api" };
    const viaMcp = { ...OWNER, via: "mcp" };
    expect((await server.call("POST", "/api/shares", { as: viaApi, body: { email: "pat@example.test", role: "VIEWER" } })).status).toBe(403);
    expect((await server.call("POST", "/api/shares", { as: viaMcp, body: { email: "pat@example.test", role: "VIEWER" } })).status).toBe(403);
    const { share } = await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } }));
    expect((await server.call("PATCH", `/api/shares/${share.id}`, { as: viaMcp, body: { role: "ADMIN" } })).status).toBe(403);
    expect((await server.call("DELETE", `/api/shares/${share.id}`, { as: viaApi })).status).toBe(403);
    // They can still see who has access, and their catalog leaves the browser-only routes out.
    expect((await server.call("GET", "/api/shares", { as: viaMcp })).status).toBe(200);
    const paths = (await json<ApiCatalog>(server.call("GET", "/api/catalog", { as: viaMcp }))).endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(paths).toContain("GET /api/shares");
    expect(paths.filter((path) => /^(POST|PATCH|DELETE) \/api\/shares/.test(path))).toEqual([]);
  });

  it("lets someone leave a profile shared with them, and then it is closed to them", async () => {
    await seed();
    await server.profileOf(VIEWER);
    const { shares } = await json<ShareList>(server.call("GET", "/api/shares", { as: VIEWER }));
    const mine = shares.find((share) => share.email === VIEWER.email)!;
    expect((await server.call("DELETE", `/api/shares/${mine.id}`, { as: VIEWER })).status).toBe(204);
    const id = (await json<Me>(server.call("GET", "/api/me"))).profile.id!;
    expect((await server.call("GET", withProfileParam("/api/years", id), { as: { ...VIEWER, of: undefined } })).status).toBe(404);
    const audit = await server.db.prepare("SELECT action FROM audit_events WHERE subject_id = ?").bind(mine.id).all<{ action: string }>();
    expect(audit.results.map((row) => row.action)).toEqual(["share.created", "share.left"]);
  });

  it("lets the owner remove someone, and records it", async () => {
    await seed();
    const { share } = await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } }));
    expect((await server.call("DELETE", `/api/shares/${share.id}`)).status).toBe(204);
    expect((await json<ShareList>(server.call("GET", "/api/shares"))).shares).toEqual([]);
    expect((await server.call("DELETE", `/api/shares/${share.id}`)).status).toBe(404);
    const audit = await server.db.prepare("SELECT action, actor_id FROM audit_events WHERE subject_id = ?").bind(share.id).all<{ action: string; actor_id: string }>();
    expect(audit.results).toEqual([{ action: "share.created", actor_id: OWNER.userId }, { action: "share.removed", actor_id: OWNER.userId }]);
  });

  it("never changes or removes a share of another profile", async () => {
    await seed();
    const { share } = await json<CreatedShare>(server.call("POST", "/api/shares", { body: { email: "pat@example.test", role: "VIEWER" } }));
    expect((await server.call("PATCH", `/api/shares/${share.id}`, { as: OTHER, body: { role: "ADMIN" } })).status).toBe(404);
    expect((await server.call("DELETE", `/api/shares/${share.id}`, { as: OTHER })).status).toBe(404);
    const audit = await server.db.prepare("SELECT count(*) AS n FROM audit_events WHERE subject_id = ?").bind(share.id).first<{ n: number }>();
    expect(audit?.n).toBe(1);
  });

  it("shares with at most 20 people", async () => {
    for (let index = 0; index < 20; index += 1) {
      expect((await server.call("POST", "/api/shares", { body: { email: `p${index}@example.test`, role: "VIEWER" } })).status).toBe(201);
    }
    expect((await server.call("POST", "/api/shares", { body: { email: "p20@example.test", role: "VIEWER" } })).status).toBe(409);
  });

  it("shares with at most 20 people when shares arrive together", async () => {
    for (let index = 0; index < 19; index += 1) {
      expect((await server.call("POST", "/api/shares", { body: { email: `p${index}@example.test`, role: "VIEWER" } })).status).toBe(201);
    }
    const together = await Promise.all(
      ["late-a", "late-b", "late-c"].map((name) => server.call("POST", "/api/shares", { body: { email: `${name}@example.test`, role: "VIEWER" } })),
    );
    expect(together.map((response) => response.status).sort()).toEqual([201, 409, 409]);
    const { shares } = await json<ShareList>(server.call("GET", "/api/shares"));
    expect(shares).toHaveLength(20);
  });

  it("tells the person by e-mail through the platform's relay, for the person sharing", async () => {
    const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const mailed = await startServer();
    const env = {
      DB: mailed.db,
      SUGER_MAIL_URL: "https://insulinapps.example/__insulin/mail",
      SUGER_APP_TOKEN: "test-token",
      MAIL_FETCH: (async (url: string, init: RequestInit) => {
        sent.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Record<string, unknown> });
        return new Response(null, { status: 202 });
      }) as unknown as typeof fetch,
    };
    try {
      const request = new Request("http://app.test/api/shares", {
        method: "POST",
        headers: {
          "x-suger-user-id": OWNER.userId,
          "x-suger-organization-id": OWNER.userId,
          "x-suger-app-id": "app-taxi",
          "x-suger-app-role": "ADMIN",
          "x-suger-user-email": OWNER.email,
          "x-suger-user-name": OWNER.name!,
          Origin: "http://app.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "pat@example.test", role: "EDITOR" }),
      });
      const response = await mailed.app.fetch(request, env);
      expect(response.status).toBe(201);
      expect(((await response.json()) as CreatedShare).emailed).toBe(true);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.url).toBe("https://insulinapps.example/__insulin/mail");
      expect(sent[0]!.headers.get("authorization")).toBe("Bearer test-token");
      expect(sent[0]!.headers.get("x-suger-organization-id")).toBe(OWNER.userId);
      expect(sent[0]!.body).toMatchObject({ to: "pat@example.test", replyTo: OWNER.email, subject: `${OWNER.name} shared a tax profile with you on Taxi` });
      expect(String(sent[0]!.body.text)).toContain("as Editor");
      expect(String(sent[0]!.body.text)).toContain("http://app.test/sharing");
      expect(String(sent[0]!.body.text)).toContain("Taxi prepares Canadian and US personal income tax returns.");
    } finally {
      mailed.close();
    }
  });

  it("keeps the share when the e-mail can't be sent, and says so", async () => {
    const mailed = await startServer();
    const env = {
      DB: mailed.db,
      SUGER_MAIL_URL: "https://insulinapps.example/__insulin/mail",
      SUGER_APP_TOKEN: "test-token",
      MAIL_FETCH: (async () => new Response(JSON.stringify({ error: "quota_exceeded" }), { status: 429 })) as unknown as typeof fetch,
    };
    const errors = console.error;
    console.error = () => {};
    try {
      const request = new Request("http://app.test/api/shares", {
        method: "POST",
        headers: {
          "x-suger-user-id": OWNER.userId,
          "x-suger-organization-id": OWNER.userId,
          "x-suger-app-id": "app-taxi",
          "x-suger-app-role": "ADMIN",
          "x-suger-user-email": OWNER.email,
          Origin: "http://app.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "pat@example.test", role: "VIEWER" }),
      });
      const response = await mailed.app.fetch(request, env);
      expect(response.status).toBe(201);
      expect(((await response.json()) as CreatedShare).emailed).toBe(false);
      const shares = await mailed.db.prepare("SELECT email FROM profile_shares").all<{ email: string }>();
      expect(shares.results).toEqual([{ email: "pat@example.test" }]);
    } finally {
      console.error = errors;
      mailed.close();
    }
  });
});

describe("the platform's tick", () => {
  it("accepts only the tick, and reports nothing without a metrics address", async () => {
    expect((await server.call("POST", "/api/scheduled", { as: OWNER })).status).toBe(403);
    const tick = await server.call("POST", "/api/scheduled", { as: null, headers: { "x-suger-access-via": "schedule" } });
    expect(tick.status).toBe(200);
    expect(await tick.json()).toEqual({ metrics: "not_configured" });
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROUTE_TABLE, fileRoutes, type Me, type TaxYear, type YearList } from "#shared";
import { onLocalStack, testYearsOf } from "../../src/app/server/lib/test-years.ts";
import { isOpen, openForTests, openYears, openedForTests } from "../../src/app/shared/rules/index.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Every compiled year is open since the United States' 2026 opened (rules/open.ts), so the switch has no year of its
// own to open: these tests close the United States' 2026 again, as it was before, to stand for a compiled year that
// production keeps closed. Everything else here is the app's own: the switch, OPEN's use and the routes.
vi.mock("../../src/app/shared/rules/open.ts", () => ({ OPEN: { ca: [2025, 2026], us: [2025] } }));

// The switch that opens a compiled year production keeps closed, on a local or test stack only (lib/test-years.ts):
// TAXI_TEST_OPEN_YEARS=us:2026 opens the United States' 2026 in the dev server and behind a local gateway (/e2e-test's
// stack), and changes nothing on a Worker the deploy set up, whatever else is set on it.

/** What the deploy gives Taxi's Worker (deploy-apps.mjs: buildAppConfig, gatewayUrls): the real gateway's https addresses. */
const PRODUCTION = {
  SUGER_MAIL_URL: "https://insulinapps.com/__insulin/mail",
  SUGER_METRICS_URL: "https://insulinapps.com/__insulin/metrics",
  SUGER_APP_TOKEN: "app-token.test",
};
/** What /e2e-test's stack gives it (the gateway's scripts/dev.mjs, startDev): a local gateway's addresses. */
const LOCAL_STACK = {
  SUGER_MAIL_URL: "http://insulinapps.localhost:8797/__insulin/mail",
  SUGER_METRICS_URL: "http://insulinapps.localhost:8797/__insulin/metrics",
  SUGER_APP_TOKEN: "app-token.test",
};
const SWITCH = { TAXI_TEST_OPEN_YEARS: "us:2026" };
const US_2026 = { country: "us", year: 2026 } as const;

let server: TestServer | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
  vi.unstubAllEnvs();
  openForTests([]);
});

/** A built Worker: `npm run build` (the deploy's, and the one /e2e-test drives) has import.meta.env.DEV false. */
const asBuilt = () => vi.stubEnv("DEV", false);

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** The years the server offers each country (`GET /api/years`). */
async function offered(): Promise<YearList["supported"]> {
  return (await json<YearList>(server!.call("GET", "/api/years"))).supported;
}

/** Every route that names a year (reading, preparing and printing it), with `year` in its path and made-up, well-formed values for the rest. */
const yearRoutes = [...ROUTE_TABLE, ...Object.values(fileRoutes)]
  .filter((route) => route.path.includes(":year"))
  .map((route) => ({
    method: route.method,
    path: (year: string, personId: string) =>
      route.path.replace(":year", year).replace(":personId", personId).replace(":hint", "someHint").replace(/:[A-Za-z]+/g, "0b6c3f4e-8a52-4d7f-9a43-5b0c2d9e1f70"),
  }));

/** What every route says of a year that isn't open for its country, as main does without the switch. */
const NOT_OPEN = "Taxi doesn't prepare 2026 US returns yet";

/**
 * Expects every year route to refuse the United States' 2026 as a year Taxi doesn't prepare, before it reads anything,
 * by each of `keys`: its key, and the bare year once the profile has the year (Canada's 2026 is open, so `2026` names it).
 */
async function expectEveryRouteRefuses(personId: string, keys: string[] = ["2026-us"]): Promise<void> {
  expect(yearRoutes.length).toBeGreaterThan(15);
  expect(yearRoutes.map((route) => route.path("2026-us", personId))).toEqual(
    expect.arrayContaining(["/api/years/2026-us/estimate", "/api/years/2026-us/answers", `/api/years/2026-us/returns/${personId}/forms`]),
  );
  for (const route of yearRoutes) {
    for (const key of keys) {
      const path = route.path(key, personId);
      const refused = await json<{ error: { message: string } }>(server!.call(route.method, path, route.method === "GET" ? {} : { body: {} }), 404);
      expect(refused.error.message, `${route.method} ${path}`).toBe(NOT_OPEN);
    }
  }
}

/** Starts the United States' 2026 for Alex alone. */
async function startUs2026(): Promise<Response> {
  const alex = await json<{ id: string }>(server!.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" } }), 201);
  return server!.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [alex.id] } });
}

describe("where the switch counts", () => {
  it("is a local stack in the dev server, and behind a local gateway, over http or https", () => {
    expect(onLocalStack({}, true)).toBe(true);
    expect(onLocalStack(LOCAL_STACK, false)).toBe(true);
    expect(onLocalStack({ SUGER_MAIL_URL: "https://insulinapps.localhost:8797/__insulin/mail", SUGER_METRICS_URL: "https://insulinapps.localhost:8797/__insulin/metrics" }, false)).toBe(true);
    expect(onLocalStack({ SUGER_MAIL_URL: "http://localhost:8787/__insulin/mail", SUGER_METRICS_URL: "http://127.0.0.1:8787/__insulin/metrics" }, false)).toBe(true);
  });

  it("is never a build the deploy set up, nor one without a local gateway's addresses", () => {
    expect(onLocalStack(PRODUCTION, false)).toBe(false);
    expect(onLocalStack({ ...PRODUCTION, ...SWITCH }, false)).toBe(false);
    expect(onLocalStack({}, false)).toBe(false);
    // Each of the gateway's addresses must be local: one left at the real gateway is production's.
    expect(onLocalStack({ ...PRODUCTION, SUGER_MAIL_URL: LOCAL_STACK.SUGER_MAIL_URL }, false)).toBe(false);
    expect(onLocalStack({ ...PRODUCTION, SUGER_METRICS_URL: LOCAL_STACK.SUGER_METRICS_URL }, false)).toBe(false);
    expect(onLocalStack({ SUGER_MAIL_URL: LOCAL_STACK.SUGER_MAIL_URL }, false)).toBe(false);
    // A host that only looks local is not.
    expect(onLocalStack({ SUGER_MAIL_URL: "https://insulinapps.localhost.example.com/m", SUGER_METRICS_URL: "https://localhost.example.com/m" }, false)).toBe(false);
    expect(onLocalStack({ SUGER_MAIL_URL: "not a url", SUGER_METRICS_URL: "localhost" }, false)).toBe(false);
  });
});

describe("what the switch says", () => {
  it("names a country and a year, several separated by commas or spaces", () => {
    expect(testYearsOf(SWITCH, true)).toEqual([US_2026]);
    expect(testYearsOf({ TAXI_TEST_OPEN_YEARS: " us:2026, ca:2027 us:2026 " }, true)).toEqual([US_2026, { country: "ca", year: 2027 }]);
    expect(testYearsOf({ TAXI_TEST_OPEN_YEARS: "" }, true)).toEqual([]);
    expect(testYearsOf({}, true)).toEqual([]);
  });

  it("leaves out what isn't a country and a year", () => {
    expect(testYearsOf({ TAXI_TEST_OPEN_YEARS: "US:2026,fr:2026,us:26,us-2026,us:2026x,2026,us:" }, true)).toEqual([]);
  });

  it("says nothing off a local stack, whatever it is set to", () => {
    expect(testYearsOf({ ...PRODUCTION, ...SWITCH }, false)).toEqual([]);
    expect(testYearsOf(SWITCH, false)).toEqual([]);
  });
});

describe("the years open besides OPEN", () => {
  it("are none until a test stack opens one, and a year opened is open for its country only", () => {
    expect(openedForTests()).toEqual([]);
    expect(isOpen("us", 2026)).toBe(false);
    openForTests([US_2026]);
    expect(isOpen("us", 2026)).toBe(true);
    expect(openYears("us")).toEqual([2025, 2026]);
    expect(openYears("ca")).toEqual([2025, 2026]);
    expect(openedForTests()).toEqual([US_2026]);
    openForTests([]);
    expect(isOpen("us", 2026)).toBe(false);
    expect(openYears("us")).toEqual([2025]);
  });

  it("are only compiled years: one the app has no rules for stays closed", () => {
    openForTests([{ country: "us", year: 2031 }, US_2026, { country: "ca", year: 1999 }]);
    expect(isOpen("us", 2031)).toBe(false);
    expect(isOpen("ca", 1999)).toBe(false);
    expect(openedForTests()).toEqual([US_2026]);
  });

  it("leave out a year OPEN has already", () => {
    openForTests([{ country: "us", year: 2025 }, US_2026]);
    expect(openYears("us")).toEqual([2025, 2026]);
    expect(openedForTests()).toEqual([US_2026]);
  });
});

describe("the server with the switch", () => {
  it("opens the United States' 2026 behind a local gateway: offered, started, read, and named on /api/me", async () => {
    asBuilt();
    server = await startServer({}, { ...LOCAL_STACK, ...SWITCH });
    expect(await offered()).toEqual([
      { country: "ca", years: [2025, 2026] },
      { country: "us", years: [2025, 2026] },
    ]);
    const year = await json<TaxYear>(startUs2026(), 201);
    expect(year.key).toBe("2026-us");
    expect((await json<TaxYear>(server.call("GET", "/api/years/2026-us"))).key).toBe("2026-us");
    expect((await json<Me>(server.call("GET", "/api/me"))).openedForTests).toEqual([US_2026]);
  });

  it("opens it in the dev server", async () => {
    server = await startServer({}, SWITCH);
    expect((await offered()).find((each) => each.country === "us")!.years).toEqual([2025, 2026]);
    expect((await json<TaxYear>(startUs2026(), 201)).key).toBe("2026-us");
  });

  it("changes nothing in production: the year isn't offered, can't be started or reached, and /api/me doesn't name it", async () => {
    asBuilt();
    server = await startServer({}, { ...PRODUCTION, ...SWITCH });
    expect(await offered()).toEqual([
      { country: "ca", years: [2025, 2026] },
      { country: "us", years: [2025] },
    ]);
    const refused = await startUs2026();
    expect(refused.status).toBe(400);
    expect(JSON.stringify(await refused.json())).toContain("Taxi doesn't prepare 2026 US returns yet");
    expect((await server.call("GET", "/api/years/2026-us")).status).toBe(404);
    const me = await json<Me>(server.call("GET", "/api/me"));
    expect("openedForTests" in me).toBe(false);
    expect(isOpen("us", 2026)).toBe(false);
  });

  it("closes the year again on a request without it: one stack's switch never outlives its environment", async () => {
    asBuilt();
    server = await startServer({}, { ...LOCAL_STACK, ...SWITCH });
    expect((await offered()).find((each) => each.country === "us")!.years).toEqual([2025, 2026]);
    const without = await startServer({}, PRODUCTION);
    try {
      expect((await json<YearList>(without.call("GET", "/api/years"))).supported.find((each) => each.country === "us")!.years).toEqual([2025]);
      expect(isOpen("us", 2026)).toBe(false);
    } finally {
      without.close();
    }
  });

  // Where the switch opens nothing, the server keeps the United States' 2026 closed as main does: GET /api/years
  // neither offers nor lists it, starting it is refused, and every route that reads, prepares or prints it answers as
  // for a year Taxi doesn't prepare.
  describe.each([
    { stack: "a build behind a local gateway without the switch", env: LOCAL_STACK, built: true },
    { stack: "the dev server without the switch", env: {}, built: false },
    { stack: "the production deploy", env: PRODUCTION, built: true },
    { stack: "the production deploy with the switch set", env: { ...PRODUCTION, ...SWITCH }, built: true },
    { stack: "a build with the switch and one gateway address that isn't local", env: { ...PRODUCTION, SUGER_MAIL_URL: LOCAL_STACK.SUGER_MAIL_URL, ...SWITCH }, built: true },
  ])("on $stack", ({ env, built }) => {
    it("keeps the year closed: not offered, not started, and refused by every year route", async () => {
      if (built) asBuilt();
      server = await startServer({}, env);
      expect(await offered()).toEqual([
        { country: "ca", years: [2025, 2026] },
        { country: "us", years: [2025] },
      ]);
      const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(startUs2026(), 400);
      expect(refused.error.issues).toEqual([{ path: "year", message: NOT_OPEN }]);
      const alex = (await server.db.prepare("SELECT id FROM people").first<{ id: string }>())!.id;
      await expectEveryRouteRefuses(alex);
      expect(await server.db.prepare("SELECT count(*) AS n FROM tax_years").first<{ n: number }>()).toEqual({ n: 0 });
      expect("openedForTests" in (await json<Me>(server.call("GET", "/api/me")))).toBe(false);
    });

    it("closes a year a test stack started, on the same database: it isn't listed and no route reaches it", async () => {
      asBuilt();
      server = await startServer({}, { ...LOCAL_STACK, ...SWITCH });
      const started = await json<TaxYear>(startUs2026(), 201);
      expect((await json<YearList>(server.call("GET", "/api/years"))).years.map((year) => year.key)).toEqual(["2026-us"]);
      // The same data, served by this stack instead.
      vi.unstubAllEnvs();
      if (built) asBuilt();
      for (const name of ["TAXI_TEST_OPEN_YEARS", "SUGER_MAIL_URL", "SUGER_METRICS_URL"] as const) delete server.bindings[name];
      Object.assign(server.bindings, env);
      const list = await json<YearList>(server.call("GET", "/api/years"));
      expect(list.years).toEqual([]);
      expect(list.supported.find((each) => each.country === "us")!.years).toEqual([2025]);
      await expectEveryRouteRefuses(started.members[0]!, ["2026-us", "2026"]);
    });
  });

  it("is never one of the variables the deploy sets: Taxi doesn't declare it among its secrets", () => {
    // The deploy gives an app the platform's variables and the secrets its package.json declares (insulin.secrets),
    // nothing else (deploy-apps.mjs: buildAppConfig, appSecretValues).
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../package.json"), "utf8")) as { insulin: { secrets?: string[] } };
    expect(manifest.insulin.secrets ?? []).not.toContain("TAXI_TEST_OPEN_YEARS");
  });
});

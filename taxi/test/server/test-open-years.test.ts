import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me, TaxYear, YearList } from "#shared";
import { onLocalStack, testYearsOf } from "../../src/app/server/lib/test-years.ts";
import { isOpen, openForTests, openYears, openedForTests } from "../../src/app/shared/rules/index.ts";
import { startServer, type TestServer } from "../support/server.ts";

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

  it("is never one of the variables the deploy sets: Taxi doesn't declare it among its secrets", () => {
    // The deploy gives an app the platform's variables and the secrets its package.json declares (insulin.secrets),
    // nothing else (deploy-apps.mjs: buildAppConfig, appSecretValues).
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../package.json"), "utf8")) as { insulin: { secrets?: string[] } };
    expect(manifest.insulin.secrets ?? []).not.toContain("TAXI_TEST_OPEN_YEARS");
  });
});

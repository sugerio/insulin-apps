import "./setup.ts";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me, Person, TaxYear } from "#shared";
import { AuthProvider, useAuth } from "../../src/app/auth/AuthProvider.tsx";
import { isOpen, openForTests } from "../../src/app/shared/rules/index.ts";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Every compiled year is open since the United States' 2026 opened (rules/open.ts), so the switch has no year of its
// own to open: these tests close the United States' 2026 again, as it was before, to stand for a compiled year that
// production keeps closed. Everything else here is the app's own: the switch, OPEN's use and the routes.
vi.mock("../../src/app/shared/rules/open.ts", () => ({ OPEN: { ca: [2025, 2026], us: [2025] } }));

// The switch that opens a compiled year production keeps closed (server/lib/test-years.ts), in the browser: on a local
// stack the United States' 2026 is offered on Returns and its return opens, as /e2e-test drives it; in production
// neither. The browser learns the years a test stack opened from /api/me, so its own checks of a year's key agree.

const LOCAL_STACK = {
  SUGER_MAIL_URL: "http://insulinapps.localhost:8797/__insulin/mail",
  SUGER_METRICS_URL: "http://insulinapps.localhost:8797/__insulin/metrics",
  TAXI_TEST_OPEN_YEARS: "us:2026",
};
const PRODUCTION = {
  SUGER_MAIL_URL: "https://insulinapps.com/__insulin/mail",
  SUGER_METRICS_URL: "https://insulinapps.com/__insulin/metrics",
  TAXI_TEST_OPEN_YEARS: "us:2026",
};

afterEach(() => {
  vi.unstubAllEnvs();
  openForTests([]);
});

/**
 * Alex in the profile, and with `started`, a 2026 US year for them, started in the dev server (where the switch counts
 * whatever the gateway's addresses): a year the profile holds. The page then runs as a build (import.meta.env.DEV false).
 */
async function seed(server: TestServer, started: boolean): Promise<void> {
  const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" } })).json()) as Person;
  if (started) {
    vi.stubEnv("DEV", true);
    const year = (await (await server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [alex.id] } })).json()) as TaxYear;
    expect(year.key).toBe("2026-us");
  }
  vi.stubEnv("DEV", false);
}

describe("on a local stack with TAXI_TEST_OPEN_YEARS=us:2026", () => {
  it("offers 2026 on Returns for the United States as well as Canada", async () => {
    await renderApp("/returns", { env: LOCAL_STACK, seed: (server) => seed(server, false) });
    const card = (await screen.findByRole("heading", { name: "2026 tax year" })).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(card).getByText("Canada or the United States, or both.")).toBeTruthy();
  });

  it("opens a 2026 US return", async () => {
    await renderApp("/returns/2026-us/personal-info", { env: LOCAL_STACK, seed: (server) => seed(server, true) });
    expect(await screen.findByRole("heading", { name: "Personal info" })).toBeTruthy();
    expect(screen.queryByText("Page not found")).toBeNull();
  });
});

describe("in production, with the same switch", () => {
  it("offers 2026 on Returns for Canada only", async () => {
    await renderApp("/returns", { env: PRODUCTION, seed: (server) => seed(server, false) });
    const card = (await screen.findByRole("heading", { name: "2026 tax year" })).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(card).getByText("Canada.")).toBeTruthy();
  });

  it("has no 2026 US return to open", async () => {
    await renderApp("/returns/2026-us/personal-info", { env: PRODUCTION, seed: (server) => seed(server, true) });
    expect(await screen.findByText("Page not found")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Personal info" })).toBeNull();
  });
});

describe("the browser", () => {
  /** /api/me as the server answers it, with the years it says a test stack opened, if any. */
  function answerMe(openedForTests?: Me["openedForTests"]) {
    const me: Me = {
      user: { id: "user-owner", email: "avery.owner@example.test", displayName: "Avery Owner" },
      role: "OWNER",
      permissions: ["taxi.prepare", "taxi.view", "taxi.share"],
      accessVia: "browser",
      preview: false,
      profile: { id: null, owner: { email: "avery.owner@example.test", name: "Avery Owner" }, own: true },
      ...(openedForTests ? { openedForTests } : {}),
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(me), { status: 200, headers: { "Content-Type": "application/json" } }));
  }
  function Status() {
    const { state } = useAuth();
    return <p>{state.status}</p>;
  }

  it("opens the years /api/me names, before any page reads them", async () => {
    answerMe([{ country: "us", year: 2026 }]);
    render(
      <AuthProvider>
        <Status />
      </AuthProvider>,
    );
    await screen.findByText("authenticated");
    expect(isOpen("us", 2026)).toBe(true);
  });

  it("closes them again when /api/me names none", async () => {
    openForTests([{ country: "us", year: 2026 }]);
    answerMe();
    render(
      <AuthProvider>
        <Status />
      </AuthProvider>,
    );
    await screen.findByText("authenticated");
    await waitFor(() => expect(isOpen("us", 2026)).toBe(false));
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { ORIGIN, OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, renderApp } from "./support.tsx";
import { goldenInput } from "../support/golden.ts";

// The three state itemized answers on the Deductions page's itemized card (SUG-9144, PR #194's e2e T09 and E08): each
// shows only where the return reads it, as the engine asks it (test/engine/state-itemized.test.ts), and so is saved only
// there. Before, the card showed all three to every itemizer, a Californian and a Texan too, and saved what was typed in
// them. People and amounts are the golden cases', fictional.

const LONG_TERM_CARE = "Of your medical expenses, premiums for long-term care insurance";
const STAR = "STAR credit and other New York property tax credits or rebates you received in 2026";
const FOREIGN = "Real estate taxes you paid to another country";
const shown = () => [LONG_TERM_CARE, STAR, FOREIGN].filter((label) => screen.queryByLabelText(label) !== null);

const golden = (name: string) => goldenInput(`us-2026/${name}`);

/**
 * A single resident's golden case entered through the API, in `province` if given, with `answers` over its own; with
 * `noStateLines`, its W-2s without their state lines (boxes 15 to 17).
 */
function seedGolden(name: string, change: { province?: string; answers?: Record<string, string>; noStateLines?: boolean } = {}) {
  return async (server: TestServer) => {
    const input = golden(name);
    const call = async <T,>(method: string, path: string, body: unknown) => {
      const response = await server.call(method, path, { as: OWNER, body });
      expect(response.status, `${method} ${path}`).toBeLessThan(300);
      return (await response.json()) as T;
    };
    const [each] = input.people;
    const person = await call<Person>("POST", "/api/people", { name: each!.name, relationship: each!.role, birthDate: each!.birthDate });
    let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
    const adults = [{ personId: person.id, province: change.province ?? each!.province, residentAllYear: true }];
    year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "single", adults });
    for (const slip of input.slips) {
      const boxes = change.noStateLines && slip.type === "W2" ? Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => !["15", "16", "17"].includes(box))) : slip.boxes;
      year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes });
    }
    const answers = { ...input.answers[each!.id], ...change.answers };
    year = await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: person.id, answers });
    await call("POST", "/api/years/2026-us/slips/confirm", { revision: year.revision });
  };
}

async function openDeductions(seed: (server: TestServer) => Promise<void>) {
  const rendered = await renderApp("/returns/2026-us/deductions", { seed });
  await screen.findByLabelText("Real estate taxes paid to a U.S. state, territory or local government");
  return rendered;
}

/** The answers each save of the page sends. */
function recordSaves() {
  const send = globalThis.fetch;
  const sent: Record<string, string | boolean | null>[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    if (init.method === "PUT" && url.pathname === "/api/years/2026-us/answers") sent.push((JSON.parse(String(init.body)) as { answers: Record<string, string | boolean | null> }).answers);
    return send(input, init);
  });
  return { sent, last: () => sent.at(-1)! };
}

describe("the state itemized answers on the Deductions page", () => {
  it("shows a New Yorker whose answers can change IT-196 all three", async () => {
    await openDeductions(seedGolden("ny-itemized-long-term-care"));
    expect(shown()).toEqual([LONG_TERM_CARE, STAR, FOREIGN]);
  });

  it("shows a Californian only the real estate tax paid to another country", async () => {
    await openDeductions(seedGolden("ca-itemized-foreign-real-estate-tax"));
    expect(shown()).toEqual([FOREIGN]);
  });

  it("shows a Texan none of them, and saves none of them", async () => {
    // The New Yorker's answers to the three are stored: moved to Texas, the return reads none of them. (Without its W-2's
    // New York line: with it, a Texan files New York's nonresident Form IT-203, whose line 33 is Form IT-196's, SUG-12313.)
    const { server, router } = await openDeductions(seedGolden("ny-itemized-long-term-care", { province: "TX", noStateLines: true }));
    expect(shown()).toEqual([]);
    const saves = recordSaves();
    await clickWhenEnabled(() => screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/credits$/));
    for (const id of ["itemLongTermCare", "nyPropertyTaxCredits", "foreignRealEstateTax"]) expect(saves.last()).not.toHaveProperty(id);
    const estimate = (await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate;
    expect(estimate.result.people[0]!.missing).toEqual([]);
  });

  it("shows the STAR credit once the amount typed in the card can put IT-196 over the standard deduction", async () => {
    // $7,000 of real estate tax: IT-196 can't pass New York's $8,000 standard deduction, so the credits change nothing.
    await openDeductions(seedGolden("ny-itemized-star-credit", { answers: { itemRealEstateTax: "7000" } }));
    expect(shown()).toEqual([FOREIGN]);
    // $1,500 on a house abroad brings it to $8,500 (IT-196 line 8): the credits now lower the deduction it takes.
    fireEvent.change(screen.getByLabelText(FOREIGN), { target: { value: "1500" } });
    expect(shown()).toEqual([STAR, FOREIGN]);
  });
});

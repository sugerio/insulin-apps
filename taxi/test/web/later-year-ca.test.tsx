import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { LATER } from "../support/later-year.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The later year open for Canada only (test/support/later-year.ts), where none of its forms is out: Finish names them,
// and offers no choice of language for Revenu Québec's forms, which the download doesn't hold.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => (await import("../support/later-year.ts")).withLaterYear(await actual(), "ca"));

/** Camille, single in Quebec with a T4 and an RL-1, every answer given: a finished later-year return. */
async function seed(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body?: unknown) => (await (await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) })).json()) as T;
  const camille = await call<Person>("POST", "/api/people", { name: "Camille Roy", relationship: "self", birthDate: "1985-04-02" });
  let year = await call<TaxYear>("POST", "/api/years", { year: LATER, country: "ca", people: [camille.id] });
  year = await call<TaxYear>("PUT", `/api/years/${LATER}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: camille.id, province: "QC", residentAllYear: true }] });
  const t4 = { 14: "62000", 17: "3744", 18: "812.20", 22: "7400", 24: "62000", 26: "62000", 55: "306.28", 56: "62000" };
  year = await call<TaxYear>("POST", `/api/years/${LATER}/slips`, { revision: year.revision, personId: camille.id, type: "T4", issuer: "Erable inc.", boxes: t4 });
  const rl1 = { A: "62000", B_A: "3744", C: "812.20", E: "6900", G: "62000", H: "306.28", I: "62000" };
  year = await call<TaxYear>("POST", `/api/years/${LATER}/slips`, { revision: year.revision, personId: camille.id, type: "RL1", issuer: "Erable inc.", boxes: rl1 });
  // Every question answered as the engine would assume it, and no to those it can't.
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${LATER}/estimate`)).result.people[0]!;
    const answers = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(answers).length === 0) break;
    year = await call<TaxYear>("PUT", `/api/years/${LATER}/answers`, { revision: year.revision, personId: camille.id, answers });
  }
  await call("POST", `/api/years/${LATER}/slips/confirm`, { revision: year.revision });
}

describe("a later year with none of its forms out, for a resident of Quebec", () => {
  it("names the CRA's and Revenu Québec's forms, and offers no language for forms it doesn't print", async () => {
    await renderApp(`/returns/${LATER}/finish`, { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^CRA:/)).toBeTruthy();
    expect(within(notOut).getByText(/^Revenu Québec: TP-1/)).toBeTruthy();
    expect(within(forms).getByRole("button", { name: "Download the worksheet (PDF)" })).toBeTruthy();
    expect(within(forms).queryByRole("radiogroup")).toBeNull();
  });
});

import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Finish for a 2026 California joint return while FTB's 2026 forms aren't out (SUG-9211): among the forms to fill in
// yourself, what California asks Form 540 to carry that Taxi doesn't print, each only where its condition holds. Ana is
// blind, Ben took $10,000 out of an IRA early, and each paid California estimated tax. The real rules and the real year
// gate: nothing here is mocked. People, payers and amounts are fictional.

const YEAR = 2026;

async function seed(server: TestServer, options: { ben: { estimated: string } }): Promise<void> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const ana = await call<Person>("POST", "/api/people", { name: "Ana Example", relationship: "self", birthDate: "1984-03-08" });
  const ben = await call<Person>("POST", "/api/people", { name: "Ben Example", relationship: "spouse", birthDate: "1986-11-21" });
  let year = await call<TaxYear>("POST", "/api/years", { year: YEAR, country: "us", people: [ana.id, ben.id] });
  const key = year.key;
  year = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: [ana, ben].map((each) => ({ personId: each.id, province: "CA", residentAllYear: true })),
  });
  const w2 = { 1: "64000", 2: "6400", 3: "64000", 4: "3968", 5: "64000", 6: "928", 15: "CA", 16: "64000", 17: "2400" };
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: ana.id, type: "W2", issuer: "Harbor Lane Clinic", boxes: w2 });
  const ira = { 1: "10000", "2A": "10000", 4: "1000", "7A": "1" };
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: ben.id, type: "RIRA", issuer: "Example Trust Co.", boxes: ira });
  const own = {
    [ana.id]: { hasWages: true, hasIraDistribution: false, isBlind: true, caEstimatedPayments: "600" },
    [ben.id]: { hasWages: false, hasIraDistribution: true, isBlind: false, caEstimatedPayments: options.ben.estimated },
  };
  // Every other question answered as the engine would assume it, and no to those it can't, but yes to having lived in
  // the state all year, to health coverage all year and to a social security number valid for work.
  const yes = ["livedInStateAllYear", "caFullYearCoverage", "hasValidSSN"];
  for (const person of [ana, ben]) year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: person.id, answers: own[person.id] });
  for (let round = 0; round < 5; round += 1) {
    const people = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people;
    let changed = false;
    for (const person of people) {
      const answers = Object.fromEntries([
        ...person.estimates.map((each) => [each.question, each.assumed]),
        ...person.missing.map((each) => [each.question, each.question === "caUseTax" ? "0" : yes.includes(each.question)]),
      ]);
      if (Object.keys(answers).length === 0) continue;
      changed = true;
      year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: person.personId, answers });
    }
    if (!changed) break;
  }
  year = await call<TaxYear>("POST", `/api/years/${key}/slips/confirm`, { revision: year.revision });
  expect(year.returns[0]!.steps.finish).toBe("done");
}

/** The forms to fill in yourself that Finish lists, each as "form: why". */
async function formsToFillIn(): Promise<string[]> {
  const forms = await screen.findByRole("region", { name: "Your forms" });
  return within(within(forms).getByRole("list", { name: "Forms to fill in yourself" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("Finish for a 2026 California return", () => {
  it("names what California asks Form 540 to carry: FTB 3805P, a copy of the federal return, the estimated payments' statement and the doctor's statement", async () => {
    await renderApp(`/returns/${YEAR}-us/finish`, { seed: (server) => seed(server, { ben: { estimated: "400" } }) });
    const forms = await formsToFillIn();
    const named = (start: string) => forms.filter((text) => text.startsWith(start));
    expect(named("Form FTB 3805P, Additional Taxes on Qualified Plans (Including IRAs) and Other Tax-Favored Accounts: because Form 540, line 63, has $250.00")).toHaveLength(1);
    expect(named("Form FTB 3805P")[0]).toContain("On a joint return, each of you who had an early distribution fills in an FTB 3805P of their own");
    expect(named("A copy of your federal return, for Form 540: because your federal return has forms or schedules other than Schedules A and B")).toHaveLength(1);
    expect(named("A statement of your estimated tax payments, attached to the front of Form 540: because you and your spouse each entered California estimated tax payments for 2026, which line 72 adds together on your joint return ($1,000.00). If each of you made your payments separately")).toHaveLength(1);
    expect(named("A doctor's statement for the blind exemption credit, attached to the back of Form 540: because Form 540, line 8, claims the blind exemption credit")).toHaveLength(1);
    // The forms not out yet are still named by agency, Form 540 among the Franchise Tax Board's.
    const notOut = within(await screen.findByRole("region", { name: "Your forms" })).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^California's Franchise Tax Board \(FTB\):|^Franchise Tax Board:/).textContent).toContain("Form 540");
  });

  it("names no statement of estimated payments when only one of the couple paid", async () => {
    await renderApp(`/returns/${YEAR}-us/finish`, { seed: (server) => seed(server, { ben: { estimated: "0" } }) });
    const forms = await formsToFillIn();
    expect(forms.some((text) => text.startsWith("A statement of your estimated tax payments"))).toBe(false);
    expect(forms.some((text) => text.startsWith("A doctor's statement for the blind exemption credit"))).toBe(true);
  });
});

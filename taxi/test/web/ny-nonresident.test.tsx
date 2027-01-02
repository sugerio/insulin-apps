import "./setup.ts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { renderApp } from "./support.tsx";

// New York's 2026 nonresident return, Form IT-203 (SUG-12313), in the app: Personal info tells a Floridian with New York
// wages that Taxi prepares their New York return beside the federal one, in the state picker's group too (the carried-over
// F14 of #255's review), asks item H there, and the Docs describe Form IT-203.

const KEY = "2026-us";

/** The golden case ny-nr-fl-schedule-a's Floridian, entered through the API. */
async function seed(server: TestServer): Promise<Person> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const input = goldenInput("us-2026/ny-nr-fl-schedule-a");
  const who = input.people[0]!;
  const person = await call<Person>("POST", "/api/people", { name: who.name, relationship: "self", birthDate: who.birthDate });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "FL", residentAllYear: true }],
  });
  for (const slip of input.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers: input.answers.p1 });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

describe("Form IT-203 on Personal info", () => {
  it("says Taxi prepares the federal and New York returns for a Floridian with New York wages, and asks item H", async () => {
    let person!: Person;
    const { router } = await renderApp("/returns", { seed: async (s) => void (person = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${person.id}/personal`);
    const words = "Florida has no state income tax return for wages and interest. Taxi prepares your federal return and your New York return.";
    expect(await screen.findByText(words, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText(/Taxi prepares your federal return\.$/)).toBeNull();
    // The picker's group of states whose own return Taxi doesn't prepare names the New York return too.
    const picker = screen.getByLabelText("State on December 31");
    expect(within(picker).getByRole("group", { name: "Federal and New York's returns only" })).toBeTruthy();
    expect(within(within(picker).getByRole("group", { name: "Federal and New York's returns only" })).getByRole("option", { name: "Florida" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Federal return only" })).toBeNull();
    // Item H, in the form's own words.
    expect(screen.getByText("You or your spouse kept or had use of an apartment or other living quarters in New York State at any time in 2026")).toBeTruthy();
  });
});

describe("Form IT-203 in the Docs", () => {
  it("describe the nonresident return on US tax basics", async () => {
    await renderApp("/docs/us-tax-basics");
    expect(await screen.findByText(/Living in another state and working in New York \(Form IT-203\)\./, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText(/a normal workday at home counts as a day in New York when your office is your\s+employer's office in New York State/)).toBeTruthy();
  });
});

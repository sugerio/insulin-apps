import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// What else the 2026 US return refuses around earned income (SUG-8975; rules/us/2025/screening.yaml SCOPE.schedule2 and
// SCOPE.inmateWages): Income asks someone with W-2 wages whether some were earned as an inmate, Credits asks everyone
// whether they owe another tax on Schedule 2, and a yes added there is saved and refused on Finish, so nothing prints.
// The United States' 2026 is opened here as it will be once its rules are all in (shared/rules/index.ts keeps it closed
// until then). People, employers and amounts are fictional.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => {
  const rules = await actual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: Country) => [...rules.openYears(country), ...(country === "us" ? [2026] : [])];
  return { ...rules, openYears, isOpen: (country: Country, year: number) => openYears(country).includes(year) };
});

const INMATE_ASK = "Some of your wages were for work you did as an inmate in a penal institution";
const INMATE = "Wages for work done as an inmate in a penal institution go on Schedule 1, line 8u, and aren't earned income for the earned income credit, which this app doesn't work out yet";
const SCHEDULE_2_ASK = "You owe another federal tax for 2026 listed on Schedule 2 (Form 1040)";
const SCHEDULE_2 = "Another tax you owe on Schedule 2 isn't worked out by this app yet, so this return can't be printed until it is";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Riley, single in Florida for 2026, with one W-2: every question answered as the engine assumes it (no to those it
 * can't) but those in `unanswered`, and the slip confirmed.
 */
async function seed(server: TestServer, unanswered: string[]) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const riley = await call<Person>("POST", "/api/people", { name: "Riley Navarro", relationship: "self", birthDate: "1984-10-02" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [riley.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: riley.id, province: "FL", residentAllYear: true }] });
  const boxes = { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" };
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: riley.id, type: "W2", issuer: "Summit Dental", boxes });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: riley.id, answers: { hasWages: true, hasValidSSN: true } });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => !unanswered.includes(question as string)),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: riley.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

/** Finish says why the return can't be printed, and offers no download. */
async function refusedOnFinish(message: string) {
  const before = await screen.findByRole("region", { name: "Before you file" });
  expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(message);
  const forms = screen.getByRole("region", { name: "Your forms" });
  expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
  expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
}

describe("the 2026 US return's other refusals around earned income", () => {
  it("asks on Income about wages earned as an inmate, and a yes added there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, ["inmateWages"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${INMATE_ASK}` });
    expect(button.textContent).toContain("Such wages go on Schedule 1, line 8u, instead of Form 1040, line 1a, and aren't earned income for the earned income credit.");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ inmateWages: true }));
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    await refusedOnFinish(INMATE);
  });

  it("asks on Credits about another tax on Schedule 2, and a yes added there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, ["otherSchedule2Tax"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${SCHEDULE_2_ASK}` });
    expect(button.textContent).toContain("Self-employment tax, the alternative minimum tax, the net investment income tax, Additional Medicare Tax and the 10% tax on an early distribution with code 1 are worked out by this app: don't count them.");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ otherSchedule2Tax: true }));
    await router.navigate(router.state.location.pathname.replace(/credits$/, "finish"));
    await refusedOnFinish(SCHEDULE_2);
  });
});

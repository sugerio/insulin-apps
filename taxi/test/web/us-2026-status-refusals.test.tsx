import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The filing status conditions the 2026 US return names (SUG-8978): a spouse's boxes on line 12d on a separate return
// is refused on Finish, so nothing prints (rules/us/2025/screening.yaml SCOPE.separateSpouse); and Personal info says
// when a nonresident spouse counts as a resident alien all year, under a choice made for an earlier year. The United
// States' 2026 is opened here as it will be once its rules are all in. People, employers and amounts are fictional.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => {
  const rules = await actual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: Country) => [...rules.openYears(country), ...(country === "us" ? [2026] : [])];
  return { ...rules, openYears, isOpen: (country: Country, year: number) => openYears(country).includes(year) };
});

const SEPARATE_SPOUSE =
  "Filing separately, your spouse's boxes on Form 1040, line 12d (born before January 2, 1962, or blind) count when your spouse had no income, isn't filing a return and can't be claimed as a dependent, which this app doesn't work out yet";
const RESIDENT_HELP =
  "Answer Yes for a nonresident spouse treated as a U.S. resident under the choice the two of you made for an earlier year, if it is still in effect. Then check the box on Form 1040 for a spouse treated as a resident and write their name: Taxi doesn't fill it in. Making that choice for 2026 takes a joint return with a statement you both sign, which Taxi doesn't prepare: answer No. If you aren't a U.S. citizen and came to live in the United States in 2026, Pub. 519, First Year of Residency, says from which day you are a resident alien: unless it is January 1 (as when you were also a resident in 2025), answer No.";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Jordan, married in Florida for 2026 and filing separately, with their spouse in the Profile but not in the year, and
 * one W-2: every question answered as the engine assumes it (no to those it can't), then `answers`.
 */
async function seed(server: TestServer, answers: Record<string, string | boolean>): Promise<Person> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const jordan = await call<Person>("POST", "/api/people", { name: "Jordan Hale", relationship: "self", birthDate: "1978-04-04" });
  await call<Person>("POST", "/api/people", { name: "Robin Hale", relationship: "spouse", birthDate: "1956-09-09" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [jordan.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, {
    revision: taxYear.revision,
    maritalStatus: "married",
    filingStatus: "separate",
    adults: [{ personId: jordan.id, province: "FL", residentAllYear: true }],
  });
  const boxes = { 1: "50000", 2: "4000", 4: "3100", 5: "50000", 6: "725" };
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: jordan.id, type: "W2", issuer: "Harbor Freightworks", boxes });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: jordan.id, answers: { hasWages: true, hasValidSSN: true } });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: jordan.id, answers: assumed });
  }
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: jordan.id, answers });
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
  return jordan;
}

describe("the 2026 filing status conditions the return names", () => {
  it("refuses a separate return whose spouse has boxes on line 12d on Finish, which prints nothing", async () => {
    let jordan: Person | undefined;
    const { router } = await renderApp("/returns", { seed: async (s) => void (jordan = await seed(s, { separateSpouseBoxes: true })), server: { forms: noForms } });
    await screen.findByText(/United States\. File by April 15, 2027\./);
    await router.navigate(`/returns/2026-us/${jordan!.id}/finish`);
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(SEPARATE_SPOUSE);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  });

  it("says on Personal info when a nonresident spouse counts as a resident alien all year", async () => {
    let jordan: Person | undefined;
    const { router } = await renderApp("/returns", { seed: async (s) => void (jordan = await seed(s, { separateSpouseBoxes: false })), server: { forms: noForms } });
    await screen.findByText(/United States\. File by April 15, 2027\./);
    await router.navigate(`/returns/2026-us/${jordan!.id}/personal`);
    const resident = await screen.findByRole("radiogroup", { name: "A U.S. citizen or resident alien all year?" });
    expect(resident.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(resident.getAttribute("aria-describedby")!)!.textContent).toBe(RESIDENT_HELP);
  });
});

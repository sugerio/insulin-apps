import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The interest and dividend conditions the 2026 US return refuses (SUG-8980; rules/us/2025/investments.yaml
// SCOPE.dividends): Income asks about nondividend distributions over the basis only with box 3 of a 1099-DIV, and a yes
// added there is saved and refused on Finish, so nothing prints. The United States' 2026 is opened here as it will be
// once its rules are all in (shared/rules/index.ts keeps it closed until then). People, payers and amounts are fictional.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => {
  const rules = await actual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: Country) => [...rules.openYears(country), ...(country === "us" ? [2026] : [])];
  return { ...rules, openYears, isOpen: (country: Country, year: number) => openYears(country).includes(year) };
});

const ASK = "Some of your nondividend distributions (box 3 of your Forms 1099-DIV) are more than the basis left in the shares they were paid on";
const REFUSED =
  "Nondividend distributions (box 3 of a Form 1099-DIV) more than your basis in the shares they were paid on are a capital gain, reported on Form 8949 and Schedule D, which this app doesn't prepare yet";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Lee, single in Florida for 2026, with a W-2 and a fund's 1099-DIV of these boxes: every question answered as the engine
 * assumes it (no to those it can't) but those in `unanswered`, and the slips confirmed.
 */
async function seed(server: TestServer, dividends: Record<string, string>, unanswered: string[] = []) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const lee = await call<Person>("POST", "/api/people", { name: "Lee Okafor", relationship: "self", birthDate: "1984-07-21" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [lee.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: lee.id, province: "FL", residentAllYear: true }] });
  const wages = { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" };
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: lee.id, type: "W2", issuer: "Acme Tools", boxes: wages });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: lee.id, type: "DIV", issuer: "Harbor Income Fund", boxes: dividends });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: lee.id, answers: { hasWages: true, hasDividends: true, hasValidSSN: true } });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => !unanswered.includes(question as string)),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: lee.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("the 2026 interest and dividend conditions the return refuses", () => {
  it("asks on Income about nondividend distributions over the basis with box 3, and a yes added there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/income", {
      seed: (s) => seed(s, { "1A": "150", "1B": "150", 3: "2000" }, ["nondividendOverBasis"]),
      server: { forms: noForms },
    });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${ASK}` });
    expect(button.textContent).toContain("A nondividend distribution gives you back part of what you paid for the shares");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ nondividendOverBasis: true }));
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(REFUSED);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  });

  it("doesn't ask about nondividend distributions without box 3", async () => {
    await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, { "1A": "150", "1B": "150" }), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: "Add Other income" })).toBeTruthy();
    expect(within(add).queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
  });
});

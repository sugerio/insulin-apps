import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// A business with a permanent establishment outside the province or territory on the page (questions.yaml
// businessOutsideProvince, federal.yaml SCOPE.establishment), in 2025 and 2026: Income asks it once self-employment is
// on the return, and not otherwise; until it is answered the return isn't worked out, and a yes is refused on Finish.
// The real rules and server; people, businesses and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const ASK = "A place of business outside your province or territory, or outside Canada";
const MESSAGE = (year: Year) =>
  `A business with a permanent establishment outside the province or territory where you lived at the end of ${year} (or when you left Canada), or outside Canada, isn't handled by this app yet. Its income may have to be allocated on Form T2203, Provincial and Territorial Taxes for Multiple Jurisdictions, which replaces Form 428 and can add a federal surtax on income earned outside Canada or change the Quebec abatement. If you lived in Quebec and the establishment was elsewhere in Canada, Quebec's tax is worked out on form TP-22-V; if you lived elsewhere and it was in Quebec, you may also have to file a Quebec return, with form TP-25-V`;

/** No form is downloaded here: the refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Rowan, single in British Columbia for `year`, with a T4, and a business when `selfEmployed`. `finished`: every other
 * question answered as the engine assumes it (no to those it can't), then `answers`, and the slips confirmed.
 */
async function seed(
  server: TestServer,
  year: Year,
  { selfEmployed, finished = false, answers = {} }: { selfEmployed: boolean; finished?: boolean; answers?: Record<string, boolean> },
) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const rowan = await call<Person>("POST", "/api/people", { name: "Rowan Ashby", relationship: "self", birthDate: "1983-02-17" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year, country: "ca", people: [rowan.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: rowan.id, province: "BC", residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: rowan.id, type: "T4", issuer: "Cedar Row Ltd.", boxes: { 14: "42000", 22: "5200" } });
  const business = selfEmployed
    ? { hasSelfEmployment: true, selfEmploymentKind: "business", selfEmploymentGross: "38000", selfEmploymentExpenses: "9000", businessCcaClass: "none" }
    : { hasSelfEmployment: false };
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: rowan.id, answers: business });
  if (!finished) return;
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: rowan.id, answers: assumed });
  }
  if (Object.keys(answers).length > 0) taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: rowan.id, answers });
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer, year: Year) =>
  Object.values(((await (await server.call("GET", `/api/years/${year}-ca/estimate`, { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("the permanent establishment question on Income", () => {
  for (const year of YEARS) {
    it(`${year}: is asked once self-employment is on the return, with its help, and the return waits for it`, async () => {
      const { server } = await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { selfEmployed: true }) });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      const button = within(add).getByRole("button", { name: `Add ${ASK}` });
      // The help keeps its lines (shown as they break): when it is yes, the two places that count, a move, and no.
      expect(button.querySelector(".whitespace-pre-line")?.textContent).toMatch(new RegExp(`^Answer Yes if, at any time in ${year}, a business of yours`));
      expect(button.textContent).toContain("You also have one in a place where:\n- an employee or agent of yours, based there, can sign contracts for you");
      expect(button.textContent).toContain(`\n- you used substantial machinery or equipment, owned or rented, at any time in ${year}`);
      expect(button.textContent).toContain(`\nIf you moved in ${year} and carried on the business from a place in the province or territory you left, an office in your home there included, that counts.`);
      expect(button.textContent).toContain(`\nAnswer No if every place of business you had in ${year} was in the province or territory where you lived on December 31`);
      // Not answered yet: the estimate isn't worked out, and says what it needs.
      const summary = screen.getByRole("group", { name: "Estimate" });
      expect(within(summary).getByText("Not worked out yet")).toBeTruthy();
      fireEvent.click(within(summary).getByRole("button", { name: "Estimate details" }));
      expect(await within(await screen.findByRole("dialog")).findByText(`Needed: ${ASK}`)).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // Saving the step without adding it answers no: the estimate is then worked out.
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ businessOutsideProvince: false }));
      await waitFor(() => expect(within(screen.getByRole("group", { name: "Estimate" })).queryByText("Not worked out yet")).toBeNull());
    });

    it(`${year}: isn't asked without self-employment`, async () => {
      await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { selfEmployed: false }) });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      expect(within(add).getByRole("button", { name: "Add Self-employment or business income" })).toBeTruthy();
      expect(within(add).queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
      expect(screen.queryByText(ASK)).toBeNull();
    });

    it(`${year}: a yes added on the page is saved and refused on Finish, which prints nothing`, async () => {
      const { server, router } = await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { selfEmployed: true, finished: true }), server: { forms: noForms } });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      fireEvent.click(within(add).getByRole("button", { name: `Add ${ASK}` }));
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ businessOutsideProvince: true }));
      await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
      const before = await screen.findByRole("region", { name: "Before you file" });
      expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(MESSAGE(year));
      const forms = screen.getByRole("region", { name: "Your forms" });
      expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
      expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
    });
  }
});

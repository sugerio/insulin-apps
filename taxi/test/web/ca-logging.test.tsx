import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The logging tax credits on the page (questions.yaml loggingTax, federal.yaml SCOPE.logging), in 2025 and 2026: Income
// asks it of a resident of British Columbia or Quebec once self-employment is on the return, and not of a resident of
// Ontario; until it is answered the return isn't worked out, and a yes is refused on Finish. The real rules and
// server; people, businesses and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const ASK = "Logging tax to British Columbia or Quebec";
const MESSAGE_BC =
  "The logging tax credits aren't handled by this app yet: the federal logging tax credit (Step 5, Part C of your return), for logging tax paid to British Columbia or Quebec, and British Columbia's logging tax credit (line 81 of Form BC428)";

/** No form is downloaded here: the refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Wren, single in `province` for `year`, with a T4, and a business when `selfEmployed`. `finished`: every other
 * question answered as the engine assumes it (no to those it can't), then the slips confirmed.
 */
async function seed(server: TestServer, year: Year, { province, selfEmployed, finished = false }: { province: "BC" | "QC" | "ON"; selfEmployed: boolean; finished?: boolean }) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const wren = await call<Person>("POST", "/api/people", { name: "Wren Halloway", relationship: "self", birthDate: "1979-08-04" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year, country: "ca", people: [wren.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: wren.id, province, residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: wren.id, type: "T4", issuer: "Alder Bend Mill Ltd.", boxes: { 14: "42000", 22: "5200" } });
  const business = selfEmployed
    ? { hasSelfEmployment: true, selfEmploymentKind: "business", selfEmploymentGross: "38000", selfEmploymentExpenses: "9000", businessCcaClass: "none" }
    : { hasSelfEmployment: false };
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: wren.id, answers: business });
  if (!finished) return;
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: wren.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer, year: Year) =>
  Object.values(((await (await server.call("GET", `/api/years/${year}-ca/estimate`, { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("the logging tax question on Income", () => {
  for (const year of YEARS) {
    for (const province of ["BC", "QC"] as const) {
      it(`${year}, ${province}: is asked once self-employment is on the return, with its help, and the return waits for it`, async () => {
        const { server } = await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { province, selfEmployed: true }) });
        const add = await screen.findByRole("region", { name: "Add to your return" });
        const button = within(add).getByRole("button", { name: `Add ${ASK}` });
        // The help keeps its lines (shown as they break): the three cases for a yes, then when it is no.
        expect(button.querySelector(".whitespace-pre-line")?.textContent).toMatch(/^Answer Yes if any of these applies to you:\n- British Columbia's logging tax \(Logging Tax Act;/);
        expect(button.textContent).toContain(`\n- Quebec's logging tax (Logging Operations Return, form TPZ-1179-V) is payable by you for ${year}.`);
        expect(button.textContent).toContain("\n- An excess of Quebec logging tax from an earlier year is still to be deducted from your Quebec income tax.");
        expect(button.textContent).toContain(`\nAnswer No if none of these applies: for example, you had no such income, or your logging tax return shows no tax for ${year}`);
        // Not answered yet: the estimate isn't worked out, and says what it needs.
        const summary = screen.getByRole("group", { name: "Estimate" });
        expect(within(summary).getByText("Not worked out yet")).toBeTruthy();
        fireEvent.click(within(summary).getByRole("button", { name: "Estimate details" }));
        expect(await within(await screen.findByRole("dialog")).findByText(`Needed: ${ASK}`)).toBeTruthy();
        fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        // Saving the step without adding it answers no.
        await clickWhenEnabled(pageSave);
        await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ loggingTax: false }));
      });
    }

    for (const [where, province, selfEmployed] of [
      ["a resident of Ontario with self-employment", "ON", true],
      ["a resident of British Columbia without self-employment", "BC", false],
    ] as const) {
      it(`${year}: isn't asked of ${where}`, async () => {
        await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { province, selfEmployed }) });
        const add = await screen.findByRole("region", { name: "Add to your return" });
        expect(within(add).getByRole("button", { name: selfEmployed ? "Add Rental income" : "Add Self-employment or business income" })).toBeTruthy();
        expect(within(add).queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
        expect(screen.queryByText(ASK)).toBeNull();
      });
    }

    it(`${year}: a yes added on the page is saved and refused on Finish, which prints nothing`, async () => {
      const { server, router } = await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { province: "BC", selfEmployed: true, finished: true }), server: { forms: noForms } });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      fireEvent.click(within(add).getByRole("button", { name: `Add ${ASK}` }));
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ loggingTax: true }));
      await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
      const before = await screen.findByRole("region", { name: "Before you file" });
      expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(MESSAGE_BC);
      const forms = screen.getByRole("region", { name: "Your forms" });
      expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
      expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
    });
  }
});

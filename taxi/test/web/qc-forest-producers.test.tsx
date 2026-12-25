import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Quebec's measures for forest producers on the page (questions.yaml qcForestProducer, qc.yaml QC.scope), in 2025 and
// 2026: Deductions asks a resident of Quebec, and no one else; until it is answered the Quebec return isn't worked out,
// and a yes is refused on Finish. The real rules and server; people, employers and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const ASK = "Forest producers (Quebec)";
const MESSAGE =
  "Quebec's measures for forest producers aren't handled on the Quebec return by this app yet: income averaging for forest producers (form TP-726.30-V: the deduction from taxable income on line 297, point 21, the amounts deducted in earlier years that must be added back on line 276, point 8, and their effect on the health services fund contribution, Schedule F) and the property tax refund for forest producers (line 462, point 05, Schedule E, Part C)";

/** No form is downloaded here: the refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Noémie, single in `province` for `year`, with a T4 (and in Quebec its RL-1). `finished`: every other question answered
 * as the engine assumes it (no to those it can't), then `answers`, and the slips confirmed.
 */
async function seed(server: TestServer, year: Year, province: "QC" | "ON", { finished = false, answers = {} }: { finished?: boolean; answers?: Record<string, boolean> } = {}) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const noemie = await call<Person>("POST", "/api/people", { name: "Noémie Tremblay", relationship: "self", birthDate: "1984-05-09" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year, country: "ca", people: [noemie.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: noemie.id, province, residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: noemie.id, type: "T4", issuer: "Épinette inc.", boxes: { 14: "58000", 22: "7000" } });
  if (province === "QC") {
    taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: noemie.id, type: "RL1", issuer: "Épinette inc.", boxes: { A: "58000", E: "6500" } });
  }
  if (!finished) return;
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: noemie.id, answers: assumed });
  }
  if (Object.keys(answers).length > 0) taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: noemie.id, answers });
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer, year: Year) =>
  Object.values(((await (await server.call("GET", `/api/years/${year}-ca/estimate`, { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("the forest producers' question on Deductions", () => {
  for (const year of YEARS) {
    it(`${year}: is asked of a resident of Quebec, with its help, and the Quebec return waits for it`, async () => {
      const { server } = await renderApp(`/returns/${year}-ca/deductions`, { seed: (s) => seed(s, year, "QC") });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      const button = within(add).getByRole("button", { name: `Add ${ASK}` });
      // The help keeps its lines (shown as they break): the three cases for a yes, and when it is no.
      expect(button.querySelector(".whitespace-pre-line")?.textContent).toMatch(/^Answer Yes if any of these applies to you:\n/);
      expect(button.textContent).toContain(`Answer Yes if any of these applies to you:\n- An earlier deduction still coming back.`);
      expect(button.textContent).toContain(`\n- A property tax refund for forest producers that you are claiming for ${year} (line 462, point 05; Schedule E, Part C).`);
      expect(button.textContent).toContain("\nAnswer No if none applies.");
      // Not answered yet: the estimate isn't worked out, and says what it needs.
      const summary = screen.getByRole("group", { name: "Estimate" });
      expect(within(summary).getByText("Not worked out yet")).toBeTruthy();
      fireEvent.click(within(summary).getByRole("button", { name: "Estimate details" }));
      expect(await within(await screen.findByRole("dialog")).findByText(`Needed: ${ASK}`)).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // Saving the step without adding it answers no: both estimates are then worked out.
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ qcForestProducer: false }));
      await within(screen.getByRole("group", { name: "Estimate" })).findByText(/^Federal (refund|balance owing) \$[\d,.]+ · Quebec (refund|balance owing) \$[\d,.]+/);
    });

    it(`${year}: isn't asked outside Quebec`, async () => {
      await renderApp(`/returns/${year}-ca/deductions`, { seed: (s) => seed(s, year, "ON") });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      expect(within(add).getByRole("button", { name: "Add Moving expenses" })).toBeTruthy();
      expect(within(add).queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
      expect(screen.queryByText(ASK)).toBeNull();
    });

    it(`${year}: a yes added on the page is saved and refused on Finish, which prints nothing`, async () => {
      const { server, router } = await renderApp(`/returns/${year}-ca/deductions`, { seed: (s) => seed(s, year, "QC", { finished: true }), server: { forms: noForms } });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      fireEvent.click(within(add).getByRole("button", { name: `Add ${ASK}` }));
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ qcForestProducer: true }));
      await router.navigate(router.state.location.pathname.replace(/deductions$/, "finish"));
      const before = await screen.findByRole("region", { name: "Before you file" });
      expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(MESSAGE);
      const forms = screen.getByRole("region", { name: "Your forms" });
      expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
      expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
    });
  }
});

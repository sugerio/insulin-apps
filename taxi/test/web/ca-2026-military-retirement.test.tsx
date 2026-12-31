import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, SlipList, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, renderApp } from "./support.tsx";

// A Form 1099-R's box CA5B on the slip's page (rules/us/2026/retirement.yaml, `asked`): what it pays, a choice for
// California's exclusion of uniformed services retired pay and Survivor Benefit Plan annuities (Schedule CA (540), line 5,
// column B; Figures SUG-9209 §1.3). It isn't on the form, so it has no box number; its page asks it only where the return
// reads it, a California return, and only on a 1099-R with an amount in box 2a. The real rules and server: nothing here
// is mocked. People, payers and amounts are fictional.

const LABEL = "What this 1099-R pays (California)";
const CHOICES = [
  "—",
  "Retired pay for my service in the uniformed services",
  "A Survivor Benefit Plan annuity (uniformed services)",
  "My share, as a former spouse, of a service member's retired pay",
  "Railroad retirement (Form RRB-1099-R)",
  "None of these",
];
const PAYER = "Defense Finance and Accounting Service";

/** What the golden case answers (ca-military-retirement.json) where no answer can be assumed, and the earned income credit's choice, a code; every other question is no. */
const GIVEN: Record<string, string | boolean> = { livedInStateAllYear: true, caFullYearCoverage: true, hasValidSSN: true, caUseTax: "0", qualifyingChildOfOther: "no" };

/** Dale, single in 2026 with $40,000 of wages and $36,000 of retired pay from DFAS, every question answered; in California unless `state`. */
async function seed(server: TestServer, state = "CA"): Promise<void> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const dale = await call<Person>("POST", "/api/people", { name: "Dale Ortiz", relationship: "self", birthDate: "1964-05-05" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [dale.id] });
  const key = year.key;
  year = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: dale.id, province: state, residentAllYear: true }] });
  const w2 = { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580", ...(state === "CA" ? { 15: "CA", 16: "40000", 17: "1200" } : {}) };
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: dale.id, type: "W2", issuer: "Coastal Shipyard", boxes: w2 });
  const r = { 1: "36000", "2A": "36000", 4: "3600", "7A": "7", ...(state === "CA" ? { 14: "1000", 15: "CA" } : {}) };
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: dale.id, type: "R", issuer: PAYER, boxes: r });
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const answers = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, GIVEN[each.question] ?? false])]);
    if (Object.keys(answers).length === 0) break;
    year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: dale.id, answers });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: year.revision });
}

/**
 * The 1099-R's form on Confirm. After a save, its Edit stays drawn but disabled until the page has loaded the slips again
 * (ConfirmStep's `busy`; the server having the slip doesn't mean the page has it yet). Here the slip, confirmed by `seed`
 * and unconfirmed again by the save, then moves up and its row is drawn anew: a click on the button found meanwhile opens
 * nothing. So it is found again until enabled.
 */
async function editForm(): Promise<HTMLElement> {
  const name = `Edit R from ${PAYER}`;
  await clickWhenEnabled(() => screen.getByRole("button", { name }));
  return screen.findByRole("form", { name });
}

describe("a Form 1099-R's choice of what it pays, for California's exclusion of military retired pay", () => {
  it("is asked on a California return in F1's words, with no box number and its help, and saved as a code", async () => {
    const { server } = await renderApp("/returns/2026-us/confirm", { seed: (s) => seed(s) });
    const form = await editForm();
    const choice = within(form).getByRole("combobox", { name: LABEL });
    expect([...(choice as HTMLSelectElement).options].map((option) => option.textContent)).toEqual(CHOICES);
    const row = choice.closest("tr")!;
    expect(row.querySelector("td")!.textContent).toBe("");
    expect(within(row).getByText(/^California doesn't tax up to \$20,000 of retired pay for service in the uniformed services/)).toBeTruthy();
    expect(within(row).getByText(/A Retired Serviceman's Family Protection Plan annuity isn't a Survivor Benefit Plan annuity: choose None of these\.$/)).toBeTruthy();

    fireEvent.change(choice, { target: { value: "USRP" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const slips = (await (await server.call("GET", "/api/years/2026-us/slips")).json()) as SlipList;
      expect(slips.slips.find((slip) => slip.type === "R")?.boxes).toEqual({ 1: "36000", "2A": "36000", 4: "3600", "7A": "7", 14: "1000", 15: "CA", CA5B: "USRP" });
    });
    // The slip's summary names it in its words; $20,000 comes off California AGI (Form 540, line 17).
    expect(await screen.findByText((_content, element) => element?.tagName === "SPAN" && element.textContent === ` · ${LABEL}: Retired pay for my service in the uniformed services`)).toBeTruthy();
    const estimate = (await (await server.call("GET", "/api/years/2026-us/estimate")).json()) as Estimate;
    expect(estimate.result.people[0]!.lines.find((line) => line.id === "F540.17")?.value).toBe("56000");
  });

  it("is shown only on a 1099-R with an amount in box 2a", async () => {
    await renderApp("/returns/2026-us/confirm", { seed: (s) => seed(s) });
    const form = await editForm();
    expect(within(form).getByRole("combobox", { name: LABEL })).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Box 2A Taxable amount"), { target: { value: "0.00" } });
    expect(within(form).queryByRole("combobox", { name: LABEL })).toBeNull();
    fireEvent.change(within(form).getByLabelText("Box 2A Taxable amount"), { target: { value: "1,000." } });
    expect(within(form).getByRole("combobox", { name: LABEL })).toBeTruthy();
  });

  it("stays shown once a choice is made, also with box 2a at 0, so a railroad retirement choice that refuses the return can be undone", async () => {
    const { server } = await renderApp("/returns/2026-us/confirm", { seed: (s) => seed(s) });
    let form = await editForm();
    fireEvent.change(await within(form).findByRole("combobox", { name: LABEL }), { target: { value: "RRB" } });
    fireEvent.change(within(form).getByLabelText("Box 2A Taxable amount"), { target: { value: "0" } });
    expect(within(form).getByRole("combobox", { name: LABEL })).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const slips = (await (await server.call("GET", "/api/years/2026-us/slips")).json()) as SlipList;
      expect(slips.slips.find((slip) => slip.type === "R")?.boxes).toMatchObject({ "2A": "0", CA5B: "RRB" });
    });
    // The saved slip still refuses the California return; its form, opened again, still offers the choice to change it.
    await waitFor(async () => {
      const estimate = (await (await server.call("GET", "/api/years/2026-us/estimate")).json()) as Estimate;
      expect(estimate.result.people[0]!.unhandled.some((each) => each.startsWith("A Form RRB-1099-R (railroad retirement from the Railroad Retirement Board) isn't worked out by this app"))).toBe(true);
    });
    form = await editForm();
    const choice = await within(form).findByRole("combobox", { name: LABEL });
    expect((choice as HTMLSelectElement).value).toBe("RRB");
    // Cleared, with nothing in box 2a, it is no longer asked.
    fireEvent.change(choice, { target: { value: "" } });
    expect(within(form).queryByRole("combobox", { name: LABEL })).toBeNull();
  });

  it("isn't asked on a return California doesn't read it for", async () => {
    await renderApp("/returns/2026-us/confirm", { seed: (s) => seed(s, "FL") });
    const form = await editForm();
    expect(within(form).getByLabelText("Box 2A Taxable amount")).toBeTruthy();
    expect(within(form).queryByRole("combobox", { name: LABEL })).toBeNull();
    expect(within(form).queryByText(LABEL)).toBeNull();
  });
});

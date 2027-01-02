import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The Atlantic low-income tax reductions of someone who moved to or from Canada, on the page (SUG-11940; figures,
// SUG-11565 §2, §3, cases C1 and C3): Personal info asks a part-year resident of Nova Scotia whether they were a resident
// of Canada on December 31, and Income asks a newcomer who sold property whether any of it was owned on arriving. The
// people, the T4s and the answers are those of ca-2026/ns-emigrant-low-income-reduction and
// ns-newcomer-low-income-reduction: fictional.

const KEY = "2026-ca";
const DEC31 = "You were a resident of Canada on December 31, 2026";
const ARRIVAL = "Did you own any of the property you sold in 2026 when you came (or came back) to live in Canada in 2026?";

async function seed(server: TestServer, name: string, skip: string[], extra: Record<string, string | boolean> = {}): Promise<Person> {
  const golden = goldenInput(`ca-2026/${name}`);
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [adult] = golden.people;
  const person = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [person.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "single",
    adults: [{ personId: person.id, province: "NS", residentAllYear: false }],
  });
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const answers = { ...Object.fromEntries(Object.entries(golden.answers.p1!).filter(([id]) => !skip.includes(id))), ...extra };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const personOf = (estimate: Estimate, person: Person) => estimate.result.people.find((each) => each.personId === person.id)!;
const line = (estimate: Estimate, person: Person, id: string) => personOf(estimate, person).lines.find((each) => each.id === id);

describe("the Atlantic low-income tax reductions of people who moved to or from Canada, on the page", () => {
  it("asks an emigrant on Personal info whether they were a resident of Canada on December 31, and a No gives no reduction", async () => {
    let ellis!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (ellis = await seed(s, "ns-emigrant-low-income-reduction", ["residentDec31"])) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(personOf(before, ellis).missing.map((each) => each.question)).toContain("residentDec31");
    expect(line(before, ellis, "T1.42800")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${ellis.id}/personal`);
    const dec31 = await screen.findByRole("radiogroup", { name: DEC31 });
    expect(document.body.textContent).toContain("No if you left Canada in 2026 and didn't come back to live here before the year ended.");
    fireEvent.click(within(dec31).getByRole("radio", { name: "No" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[ellis.id]).toMatchObject({ residentDec31: false });
      expect(personOf(after, ellis).missing).toEqual([]);
      // The figures' C3: no reduction, Nova Scotia tax of $648.33.
      expect(line(after, ellis, "T1.42800")).toMatchObject({ value: "648.33", status: "complete" });
    });
  });

  it("asks a newcomer who sold property on Income whether they owned it on arriving: Yes isn't prepared, No is worked out", async () => {
    let noor!: Person;
    const sale = { soldProperty: true, propertyUse: "personal_use", propertyProceeds: "50000", propertyCost: "50000", propertyOutlays: "0" };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (noor = await seed(s, "ns-newcomer-low-income-reduction", [], sale)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(personOf(await estimateOf(server), noor).missing.map((each) => each.question)).toEqual(["soldArrivalProperty"]);

    await router.navigate(`/returns/${KEY}/${noor.id}/income`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const arrival = (await within(onReturn).findByLabelText(ARRIVAL)) as HTMLSelectElement;
    expect(arrival.value).toBe("");
    expect(arrival.closest<HTMLElement>("[data-slot=card]")!.textContent).toContain("Nova Scotia Income Tax Act, s. 35(2)");
    fireEvent.change(arrival, { target: { value: "yes" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[noor.id]).toMatchObject({ soldArrivalProperty: "yes" });
      expect(line(after, noor, "T1.42800")!.status).toBe("missing");
    });

    await router.navigate(`/returns/${KEY}/${noor.id}/confirm`);
    await router.navigate(`/returns/${KEY}/${noor.id}/income`);
    fireEvent.change(await screen.findByLabelText(ARRIVAL), { target: { value: "no" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[noor.id]).toMatchObject({ soldArrivalProperty: "no" });
      // The figures' C1: the reduction at world income, Nova Scotia tax of $699.81.
      expect(line(after, noor, "T1.42800")).toMatchObject({ value: "699.81", status: "complete" });
    });
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The Atlantic low-income tax reductions of someone who moved to or from Canada, on the page (SUG-11940; figures,
// SUG-11565 §2, §3, cases C1 and C3): Personal info asks a part-year resident of Nova Scotia whether they were a resident
// of Canada on December 31, and Income asks a newcomer who sold property whether any of it was owned on arriving. Credits
// asks whether a spouse or partner whose return isn't prepared here, or a Nova Scotia late spouse, moved to or from Canada
// with property (SUG-14891; figures, SUG-14780 §1, cases C1 and C2). The people, the T4s and the answers are those of
// ca-2026/ns-emigrant-low-income-reduction, ns-newcomer-low-income-reduction, pe-unprepared-spouse-arrival-property-refused
// and ns-survivor-arrival-property-refused: fictional.

const KEY = "2026-ca";
const DEC31 = "You were a resident of Canada on December 31, 2026";
const ARRIVAL = "Did you own any of the property you sold in 2026, other than real estate in Canada, on a day you came (or came back) to live in Canada in 2026?";
const SPOUSE_ARRIVAL = "Did your spouse or partner move to or from Canada in 2026 and, that year, sell property they owned on the day they moved, or have it counted as sold when they left Canada or died?";

/** The year's facts of the one adult: single and moving to or from Nova Scotia, unless a test says otherwise. */
interface Facts {
  maritalStatus: "single" | "married" | "widowed";
  province: string;
  residentAllYear: boolean;
}

async function seed(
  server: TestServer,
  name: string,
  skip: string[],
  extra: Record<string, string | boolean> = {},
  facts: Facts = { maritalStatus: "single", province: "NS", residentAllYear: false },
): Promise<Person> {
  const golden = goldenInput(`ca-2026/${name}`);
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [adult] = golden.people;
  const person = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  // Married: a spouse in the profile whose return isn't prepared in this year.
  if (facts.maritalStatus === "married") await call<Person>("POST", "/api/people", { name: "Rowan Ellery", relationship: "spouse", birthDate: "1990-02-17" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [person.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: facts.maritalStatus,
    adults: [{ personId: person.id, province: facts.province, residentAllYear: facts.residentAllYear }],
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
    // A cottage outside Canada: the question leaves out real estate in Canada, which keeps its cost on arriving.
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

  it("asks on Credits whether a spouse whose return isn't prepared here moved with property: Yes isn't prepared, No is worked out", async () => {
    let avery!: Person;
    const married: Facts = { maritalStatus: "married", province: "PE", residentAllYear: true };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (avery = await seed(s, "pe-unprepared-spouse-arrival-property-refused", ["spouseArrivalProperty"], {}, married)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(personOf(await estimateOf(server), avery).missing.map((each) => each.question)).toEqual(["spouseArrivalProperty"]);

    await router.navigate(`/returns/${KEY}/${avery.id}/credits`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const moved = (await within(onReturn).findByLabelText(SPOUSE_ARRIVAL)) as HTMLSelectElement;
    expect(moved.value).toBe("");
    const card = moved.closest<HTMLElement>("[data-slot=card]")!.textContent;
    expect(card).toContain("Leave out real estate in Canada: moving doesn't change its cost.");
    expect(card).toContain("Prince Edward Island Income Tax Act, s. 32(6)");
    fireEvent.change(moved, { target: { value: "yes" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[avery.id]).toMatchObject({ spouseArrivalProperty: "yes" });
      expect(line(after, avery, "T1.42800")!.status).toBe("missing");
      expect(personOf(after, avery).unhandled.join("\n")).toContain("Prince Edward Island's low-income tax reduction when your spouse or partner moved to or from Canada in 2026");
    });

    await router.navigate(`/returns/${KEY}/${avery.id}/confirm`);
    await router.navigate(`/returns/${KEY}/${avery.id}/credits`);
    fireEvent.change(await screen.findByLabelText(SPOUSE_ARRIVAL), { target: { value: "no" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[avery.id]).toMatchObject({ spouseArrivalProperty: "no" });
      // The figures' C1 with No: a reduction of $200, so Prince Edward Island tax of $178.67.
      expect(line(after, avery, "T1.42800")).toMatchObject({ value: "178.67", status: "complete" });
    });
  });

  it("asks it on Credits of a Nova Scotia survivor about the late spouse, and not in Newfoundland and Labrador or New Brunswick", async () => {
    let jordan!: Person;
    const widowed: Facts = { maritalStatus: "widowed", province: "NS", residentAllYear: true };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (jordan = await seed(s, "ns-survivor-arrival-property-refused", ["spouseArrivalProperty"], {}, widowed)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(personOf(await estimateOf(server), jordan).missing.map((each) => each.question)).toEqual(["spouseArrivalProperty"]);

    await router.navigate(`/returns/${KEY}/${jordan.id}/credits`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const moved = (await within(onReturn).findByLabelText(SPOUSE_ARRIVAL)) as HTMLSelectElement;
    expect(moved.value).toBe("");
    expect(moved.closest<HTMLElement>("[data-slot=card]")!.textContent).toContain("Nova Scotia Income Tax Act, s. 35(2)");
    fireEvent.change(moved, { target: { value: "yes" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[jordan.id]).toMatchObject({ spouseArrivalProperty: "yes" });
      // The figures' C2: refused.
      expect(personOf(after, jordan).unhandled.join("\n")).toContain("Nova Scotia's low-income tax reduction when your spouse or partner moved to or from Canada in 2026");
      expect(line(after, jordan, "T1.42800")!.status).toBe("missing");
    });

    // The same people in Newfoundland and Labrador and New Brunswick: never asked, and the return is worked out.
    for (const [name, facts] of [
      ["pe-unprepared-spouse-arrival-property-refused", { maritalStatus: "married", province: "NL", residentAllYear: true }],
      ["ns-survivor-arrival-property-refused", { maritalStatus: "widowed", province: "NB", residentAllYear: true }],
    ] as const) {
      const other = await renderApp("/returns", { seed: async (s) => void (jordan = await seed(s, name, ["spouseArrivalProperty"], {}, facts)) });
      await waitFor(() => expect(other.router.state.location.pathname).toBe("/returns"));
      const estimate = await estimateOf(other.server);
      expect(personOf(estimate, jordan).questions, facts.province).not.toContain("spouseArrivalProperty");
      expect(line(estimate, jordan, "T1.42800")!.status, facts.province).toBe("complete");
    }
  });
});

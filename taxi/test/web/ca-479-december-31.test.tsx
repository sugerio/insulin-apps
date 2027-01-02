import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The Form 479 credits that need residence in the province on December 31, on the page (SUG-12192; figures, SUG-11939
// §3, cases E2 and E3): Personal info asks a part-year resident of British Columbia whose sales tax credit could be more
// than $0 whether they were a resident of Canada on December 31, and never a resident all year; Income asks a newcomer
// who sold property whether any of it was owned on arriving, in British Columbia's words. The people, the T4s and the
// answers are those of ca-2026/bc-emigrant-sales-tax-credit and bc-newcomer-sales-tax-credit-world-income: fictional.

const KEY = "2026-ca";
const DEC31 = "You were a resident of Canada on December 31, 2026";
const ARRIVAL = "Did you own any of the property you sold in 2026, other than real estate in Canada, on a day you came (or came back) to live in Canada in 2026?";

async function seed(server: TestServer, name: string, residentAllYear: boolean, skip: string[], extra: Record<string, string | boolean> = {}): Promise<Person> {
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
    adults: [{ personId: person.id, province: "BC", residentAllYear }],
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

describe("the Form 479 credits that need residence in the province on December 31, on the page", () => {
  it("asks someone who left British Columbia on Personal info whether they were a resident on December 31, and a No gives no sales tax credit", async () => {
    let kiri!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (kiri = await seed(s, "bc-emigrant-sales-tax-credit", false, ["residentDec31"])) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(personOf(before, kiri).missing.map((each) => each.question)).toContain("residentDec31");
    expect(line(before, kiri, "T1.48400")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${kiri.id}/personal`);
    const dec31 = await screen.findByRole("radiogroup", { name: DEC31 });
    expect(document.body.textContent).toContain("British Columbia's sales tax credit and renter's tax credit.");
    fireEvent.click(within(dec31).getByRole("radio", { name: "No" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[kiri.id]).toMatchObject({ residentDec31: false });
      expect(personOf(after, kiri).missing).toEqual([]);
      // The figures' E2: no sales tax credit, a refund of the $800 withheld.
      expect(line(after, kiri, "T1.48400")).toMatchObject({ value: "800", status: "complete" });
    });
  });

  it("doesn't ask a resident of British Columbia all year, whose sales tax credit is worked out", async () => {
    let lucia!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (lucia = await seed(s, "bc-newcomer-sales-tax-credit-world-income", true, ["residentDec31"])) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const estimate = await estimateOf(server);
    expect(personOf(estimate, lucia).missing).toEqual([]);
    expect(line(estimate, lucia, "T1.48400")!.status).toBe("complete");
    await router.navigate(`/returns/${KEY}/${lucia.id}/personal`);
    await screen.findAllByLabelText("Province on December 31");
    expect(screen.queryByRole("radiogroup", { name: DEC31 })).toBeNull();
  });

  it("asks a newcomer to British Columbia who sold property on Income whether they owned it on arriving: Yes isn't prepared", async () => {
    let lucia!: Person;
    // A cottage outside Canada: the question leaves out real estate in Canada, which keeps its cost on arriving.
    const sale = { soldProperty: true, propertyUse: "personal_use", propertyProceeds: "50000", propertyCost: "50000", propertyOutlays: "0", loggingTax: false };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (lucia = await seed(s, "bc-newcomer-sales-tax-credit-world-income", false, [], sale)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(personOf(await estimateOf(server), lucia).missing.map((each) => each.question)).toEqual(["soldArrivalProperty"]);

    await router.navigate(`/returns/${KEY}/${lucia.id}/income`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const arrival = (await within(onReturn).findByLabelText(ARRIVAL)) as HTMLSelectElement;
    expect(arrival.value).toBe("");
    expect(arrival.closest<HTMLElement>("[data-slot=card]")!.textContent).toContain("British Columbia Income Tax Act, ss. 8(1.2) and 8.3(3)");
    fireEvent.change(arrival, { target: { value: "yes" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[lucia.id]).toMatchObject({ soldArrivalProperty: "yes" });
      expect(line(after, lucia, "T1.48400")!.status).toBe("missing");
    });
  });

  it("says in Canadian tax basics, in the app and on the public page, which credits need December 31", async () => {
    const title = "The provincial credits of someone who moved to or from Canada (Form 479)";
    const said = "Someone who left Canada during the year and didn't come back before it ended can't claim them";
    await renderApp("/docs/tax-basics");
    const heading = await screen.findByRole("heading", { level: 2, name: title });
    expect(heading.closest("section")!.textContent!.replace(/\s+/g, " ")).toContain(said);
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain(`## ${title}`);
    expect(page).toContain(said);
  });
});

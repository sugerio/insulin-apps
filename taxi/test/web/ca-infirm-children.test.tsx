import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { pageSave, renderApp } from "./support.tsx";

// Line 30500 claimed for each child, on one return (SUG-12194): once either spouse says on Credits that one of their
// children under 18 has an impairment, Personal info asks about each dependant under 18, once for the couple. The
// couple, answers and T4s are those of ca-2026/ab-infirm-child-either-spouse-higher-income-claims: Ari and Blake, and
// Nico, 11, who lived with both all year. Fictional people.

const KEY = "2026-ca";
const IMPAIRMENT = "They have an impairment that makes them depend on others much more than children their age";
const CLAIM = "Who may claim line 30500 for them";
const GATE = "One of your children under 18 has an impairment (line 30500)";
const golden = goldenInput("ca-2026/ab-infirm-child-either-spouse-higher-income-claims");

async function seed(server: TestServer): Promise<{ ari: Person; blake: Person; nico: Person }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const ari = await call<Person>("POST", "/api/people", { name: "Ari Novak", relationship: "self", birthDate: "1987-06-21" });
  const blake = await call<Person>("POST", "/api/people", { name: "Blake Novak", relationship: "spouse", birthDate: "1985-01-30" });
  const nico = await call<Person>("POST", "/api/people", { name: "Nico Novak", relationship: "child", birthDate: "2015-08-14" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [ari.id, blake.id, nico.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    adults: [ari, blake].map((person) => ({ personId: person.id, province: "AB", residentAllYear: true })),
  });
  for (const [slip, person] of [[golden.slips[0]!, ari], [golden.slips[1]!, blake]] as const) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: ari.id, answers: golden.answers.p1 });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: blake.id, answers: golden.answers.p2 });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { ari, blake, nico };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id);

describe("line 30500, asked about each child on Personal info", () => {
  it("asks whether Nico has an impairment and who may claim it, once for the couple, and claims it on one return", async () => {
    let people!: { ari: Person; blake: Person; nico: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (people = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    // Not answered yet, and no usual answer: line 30500, and the tax after it, wait on both returns.
    expect(before.result.dependants.find((each) => each.dependantId === people.nico.id)!.missing.map((each) => each.question)).toEqual(["childImpairment"]);
    expect(line(before, people.ari, "T1.42000")!.status).toBe("missing");
    expect(line(before, people.blake, "T1.42000")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${people.ari.id}/personal`);
    const card = (await screen.findByRole("heading", { name: "Dependant: Nico Novak" })).closest<HTMLElement>("[data-slot=card]")!;
    fireEvent.click(within(await within(card).findByRole("radiogroup", { name: IMPAIRMENT })).getByRole("radio", { name: "Yes" }));
    fireEvent.click(pageSave());
    const claim = (await screen.findByRole("combobox", { name: CLAIM }, { timeout: 5000 })) as HTMLSelectElement;
    expect([...claim.options].map((option) => option.value).filter(Boolean)).toEqual(["either", "self", "spouse", "neither"]);
    fireEvent.change(claim, { target: { value: "either" } });
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.family.dependants.find((each) => each.id === people.nico.id)!.answers).toMatchObject({ childImpairment: true, childImpairmentClaim: "either" });
      // Blake has the higher net income: Blake's return claims $2,740, and Ari's nothing (the figures' C2: line 42000).
      expect(line(after, people.blake, "T1.42000")).toMatchObject({ value: "4248.47", status: "complete" });
      expect(line(after, people.ari, "T1.42000")).toMatchObject({ value: "2691.25", status: "complete" });
    });

    // Blake's Personal info doesn't ask them again: they are Nico's, asked once for the couple on the Personal info of
    // the person preparing, whose return lists the dependants. Wait for Blake's page first (the navigation renders in a
    // transition, so Ari's page is still there at first), and for its answers, which the dependants' cards need too: Save
    // is enabled once they are loaded.
    await router.navigate(`/returns/${KEY}/${people.blake.id}/personal`);
    await screen.findByRole("button", { name: "Return of Blake Novak: switch return" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("heading", { name: "Dependant: Nico Novak" })).toBeNull();
  });

  it("asks the gate on Credits without the number of children it asked before", async () => {
    let people!: { ari: Person; blake: Person; nico: Person };
    const { router } = await renderApp("/returns", { seed: async (s) => void (people = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${people.ari.id}/credits`);
    expect(await screen.findByText(GATE)).toBeTruthy();
    expect(screen.queryByText("Number of children")).toBeNull();
    // On the spouse's Credits too, the gate says where the questions about each child are asked.
    await router.navigate(`/returns/${KEY}/${people.blake.id}/credits`);
    await screen.findByRole("button", { name: "Return of Blake Novak: switch return" });
    expect(await screen.findByText(/Personal info then asks which child, on the return of the person preparing, where your dependants are\./)).toBeTruthy();
  });
});

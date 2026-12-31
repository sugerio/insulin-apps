import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { pageSave, renderApp } from "./support.tsx";

// Manitoba's family tax benefit counts a dependant who turned 18 on line 9 of Schedule MB428-A as a child, or on line 8
// as the adult with an impairment claimed on line 58200, never both (SUG-13446): Personal info asks about each such
// dependant once a Manitoba return claims line 58200. The couple, answers and T4s are those of
// ca-2026/mb-couple-infirm-child-turned-18-named-for-58200: Avery and Rowan, and Kit, 18, whom Rowan names on Credits.
// Fictional people.

const KEY = "2026-ca";
const QUESTION = "They are the adult relative with an impairment you or your spouse named for Manitoba's amount for infirm dependants (line 58200)";
const golden = goldenInput("ca-2026/mb-couple-infirm-child-turned-18-named-for-58200");

async function seed(server: TestServer): Promise<{ avery: Person; rowan: Person; kit: Person }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const avery = await call<Person>("POST", "/api/people", { name: "Avery Lindqvist", relationship: "self", birthDate: "1981-06-20" });
  const rowan = await call<Person>("POST", "/api/people", { name: "Rowan Lindqvist", relationship: "spouse", birthDate: "1983-10-02" });
  const kit = await call<Person>("POST", "/api/people", { name: "Kit Lindqvist", relationship: "child", birthDate: "2008-03-15" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [avery.id, rowan.id, kit.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    adults: [avery, rowan].map((person) => ({ personId: person.id, province: "MB", residentAllYear: true })),
  });
  for (const [slip, person] of [[golden.slips[0]!, avery], [golden.slips[1]!, rowan]] as const) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: avery.id, answers: golden.answers.p1 });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: rowan.id, answers: golden.answers.p2 });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { avery, rowan, kit };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id);

describe("Manitoba's line 9 and a dependant who turned 18 named for line 58200", () => {
  it("asks on the person preparing's Personal info whether Kit is the relative Rowan named, and takes Kit out of line 9 on a yes", async () => {
    let people!: { avery: Person; rowan: Person; kit: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (people = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    // Not answered yet, and no usual answer: Manitoba tax waits for it on Avery's return, which claims line 9.
    expect(before.result.dependants.find((each) => each.dependantId === people.kit.id)!.missing.map((each) => each.question)).toEqual(["mbInfirmDependantIsThisChild"]);
    expect(line(before, people.avery, "T1.42800")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${people.avery.id}/personal`);
    const card = (await screen.findByRole("heading", { name: "Dependant: Kit Lindqvist" })).closest<HTMLElement>("[data-slot=card]")!;
    fireEvent.click(within(await within(card).findByRole("radiogroup", { name: QUESTION })).getByRole("radio", { name: "Yes" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.family.dependants.find((each) => each.id === people.kit.id)!.answers).toMatchObject({ mbInfirmDependantIsThisChild: true });
      // The golden case's Manitoba tax: line 8 counts Kit, line 9 doesn't.
      expect(line(after, people.avery, "T1.42800")).toMatchObject({ value: "2175.81", status: "complete" });
      expect(line(after, people.rowan, "T1.42800")).toMatchObject({ value: "424.25", status: "complete" });
    });

    // Rowan's Personal info doesn't ask it again: the dependants are on the person preparing's return.
    await router.navigate(`/returns/${KEY}/${people.rowan.id}/personal`);
    await screen.findByRole("button", { name: "Return of Rowan Lindqvist: switch return" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("heading", { name: "Dependant: Kit Lindqvist" })).toBeNull();
  });
});

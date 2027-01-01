import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// New Brunswick's low-income tax reduction for a survivor whose cohabiting spouse died in the year, on the page
// (SUG-11567; figures, SUG-11526 §H, case C9): Personal info asks Schedule 5's box 55220 narrowed to a change from married
// or common-law, Credits whether they were living together when the spouse died and then the spouse's net income for the
// year, and Finish says the reduction is claimed on this return. Jo, the T4 and the answers are those of
// ca-2026/nb-survivor-low-income-reduction: fictional.

const KEY = "2026-ca";
const GATE = "Did your marital status change in 2026 from married or living common-law?";
const COHABITING = "You and your spouse or partner were living together when they died (not apart for 90 days or more because of a breakdown)";
const INCOME = "Their net income for 2026 while you were married or living common-law and not separated";
const NOTE = "Your New Brunswick low-income tax reduction counts your spouse or partner who died in 2026, with their net income for the year, and is claimed on this return (Form NB428, line 86)";
const golden = goldenInput("ca-2026/nb-survivor-low-income-reduction");
const NEW = ["maritalStatusChangedFrom", "lateSpouseCohabiting", "formerSpouseIncome"];

async function seed(server: TestServer): Promise<Person> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [adult] = golden.people;
  const jo = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [jo.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "widowed",
    adults: [{ personId: jo.id, province: "NB", residentAllYear: true }],
  });
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: jo.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const answers = Object.fromEntries(Object.entries(golden.answers.p1!).filter(([id]) => !NEW.includes(id)));
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: jo.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return jo;
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const personOf = (estimate: Estimate, person: Person) => estimate.result.people.find((each) => each.personId === person.id)!;
const line = (estimate: Estimate, person: Person, id: string) => personOf(estimate, person).lines.find((each) => each.id === id);

describe("New Brunswick's low-income tax reduction after a spouse died, on the page", () => {
  it("asks the gate on Personal info, then on Credits whether they lived together and the spouse's income, and says so on Finish", async () => {
    let jo!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (jo = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(personOf(before, jo).missing.map((each) => each.question)).toContain("maritalStatusChangedFrom");
    expect(personOf(before, jo).questions).not.toContain("lateSpouseCohabiting");
    expect(line(before, jo, "T1.42800")!.status).toBe("missing");

    // Personal info: the gate, with Schedule 5's words.
    await router.navigate(`/returns/${KEY}/${jo.id}/personal`);
    const gate = await screen.findByRole("radiogroup", { name: GATE });
    expect(document.body.textContent).toContain("Schedule 5's box 55220 asks about any change, but only a change from married or common-law counts here");
    fireEvent.click(within(gate).getByRole("radio", { name: "Yes" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[jo.id]).toMatchObject({ maritalStatusChangedFrom: true });
      expect(personOf(after, jo).questions).toContain("lateSpouseCohabiting");
    });

    // Credits: living together when they died, added for a Yes.
    await router.navigate(`/returns/${KEY}/${jo.id}/credits`);
    const add = await screen.findByRole("button", { name: `Add ${COHABITING}` });
    expect(add.textContent).toContain("NB428 (New Brunswick)");
    fireEvent.click(add);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[jo.id]).toMatchObject({ lateSpouseCohabiting: true });
      expect(personOf(after, jo).missing.map((each) => each.question)).toContain("formerSpouseIncome");
    });

    // Then the spouse's net income for the year, asked as a figure: blank, it isn't 0.
    await router.navigate(`/returns/${KEY}/${jo.id}/confirm`);
    await router.navigate(`/returns/${KEY}/${jo.id}/credits`);
    const income = (await screen.findByLabelText(INCOME)) as HTMLInputElement;
    expect(income.value).toBe("");
    fireEvent.change(income, { target: { value: "20000" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[jo.id]).toMatchObject({ formerSpouseIncome: "20000" });
      expect(personOf(after, jo).missing).toEqual([]);
      // The figures' C9: New Brunswick tax of $1,692.46, where the single reduction left $1,910.46.
      expect(line(after, jo, "T1.42800")).toMatchObject({ value: "1692.46", status: "complete" });
    });

    await router.navigate(`/returns/${KEY}/${jo.id}/finish`);
    await waitFor(() => expect(document.body.textContent).toContain(NOTE));
  });
});

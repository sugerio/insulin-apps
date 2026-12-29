import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { pageSave, renderApp } from "./support.tsx";

// The provincial or territorial tuition a student transfers to their spouse (SUG-11375): Credits asks the student, and
// only where their spouse's schedule has an amount to transfer, line (2) of the T2202's designation, each option with what
// it comes to. The couple, answers and slips are those of test/golden/ca-2026/nu-tuition-to-spouse-territorial.json:
// Kai, a student with no income, can transfer the federal $2,000 and $5,000 of Nunavut amounts to Noa. Fictional people.

const KEY = "2026-ca";
const ASK = "Provincial or territorial tuition to transfer to your spouse or partner";
const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/nu-tuition-to-spouse-territorial.json"), "utf8")) as { input: EngineInput }).input;

async function seed(server: TestServer, province = "NU", tuitionTransfer?: string): Promise<{ noa: Person; kai: Person }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const noa = await call<Person>("POST", "/api/people", { name: "Noa Arnatsiaq", relationship: "self", birthDate: "1988-04-12" });
  const kai = await call<Person>("POST", "/api/people", { name: "Kai Arnatsiaq", relationship: "spouse", birthDate: "2001-09-30" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [noa.id, kai.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    adults: [noa, kai].map((person) => ({ personId: person.id, province, residentAllYear: true })),
  });
  const ids: Record<string, string> = { p1: noa.id, p2: kai.id };
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  // Every answer of the golden case, but the one this test asks.
  const { provincialTuitionTransfer: _, ...kaiAnswers } = golden.answers.p2!;
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: noa.id, answers: golden.answers.p1 });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: kai.id, answers: { ...kaiAnswers, ...(tuitionTransfer === undefined ? {} : { tuitionTransfer }) } });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { noa, kai };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;

describe("the provincial or territorial tuition transferred to a spouse, on Credits", () => {
  it("asks the student, with each option's amount, and takes the territorial amount once it is chosen", async () => {
    let couple!: { noa: Person; kai: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    // Not answered yet: the federal amount, as an estimate.
    const before = await estimateOf(server);
    const kai = before.result.people.find((person) => person.personId === couple.kai.id)!;
    expect(kai.estimates).toEqual([{ question: "provincialTuitionTransfer", ask: ASK, assumed: "federal" }]);
    expect(before.result.people.find((person) => person.personId === couple.noa.id)!.lines.find((line) => line.id === "T1.42800")?.value).toBe("2708.66");

    await router.navigate(`/returns/${KEY}/${couple.kai.id}/credits`);
    const choice = (await screen.findByRole("combobox", { name: ASK })) as HTMLSelectElement;
    expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Choose…",
      "The most this schedule allows: $5,000.00",
      "The federal amount, up to this schedule's maximum: $2,000.00",
      "None: $0.00",
      "Another amount",
    ]);
    fireEvent.change(choice, { target: { value: "most" } });
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[couple.kai.id]).toMatchObject({ provincialTuitionTransfer: "most", tuitionTransfer: "2000" });
      expect(after.result.people.find((person) => person.personId === couple.kai.id)!.estimates).toEqual([]);
      // Noa's NU(S2) takes the territorial $5,000: Nunavut tax $120.00 less (the figures of SUG-11340).
      expect(after.result.people.find((person) => person.personId === couple.noa.id)!.lines.find((line) => line.id === "T1.42800")?.value).toBe("2588.66");
    });
  });

  it("shows each option's amount with the page's amounts as typed, before they are saved", async () => {
    let couple!: { noa: Person; kai: Person };
    const { router } = await renderApp("/returns", { seed: async (s) => void (couple = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${couple.kai.id}/credits`);
    const choice = (await screen.findByRole("combobox", { name: ASK })) as HTMLSelectElement;
    const federal = () => within(choice).getAllByRole("option")[2]!.textContent;
    expect(federal()).toBe("The federal amount, up to this schedule's maximum: $2,000.00");
    // The federal amount Kai designates, changed and not saved yet: the option says what it would move.
    fireEvent.change(screen.getByRole("textbox", { name: "Tuition to transfer to your spouse or partner" }), { target: { value: "1500" } });
    await waitFor(() => expect(federal()).toBe("The federal amount, up to this schedule's maximum: $1,500.00"));
  });

  it("doesn't ask the spouse who has no tuition to transfer", async () => {
    let couple!: { noa: Person; kai: Person };
    const { router } = await renderApp("/returns", { seed: async (s) => void (couple = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${couple.noa.id}/credits`);
    await screen.findByRole("heading", { name: "On your return" });
    expect(screen.queryByRole("combobox", { name: ASK })).toBeNull();
  });
});

describe("who Credits asks for the provincial or territorial tuition to transfer (SUG-11756)", () => {
  /** Whether Credits shows Kai the choice, for the couple in the province given, with the federal amount given. */
  async function asked(province: string, tuitionTransfer?: string): Promise<boolean> {
    let couple!: { noa: Person; kai: Person };
    const { router } = await renderApp("/returns", { seed: async (s) => void (couple = await seed(s, province, tuitionTransfer)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${couple.kai.id}/credits`);
    await screen.findByRole("heading", { name: "On your return" });
    return screen.queryByRole("combobox", { name: ASK }) !== null;
  }

  it("asks a British Columbia student, whose Schedule BC(S11) moves the amount they designate", async () => {
    expect(await asked("BC")).toBe(true);
  });

  it("asks a Manitoba student with a federal amount to transfer", async () => {
    expect(await asked("MB")).toBe(true);
  });

  it("doesn't ask a Manitoba student with no federal amount to transfer, as Manitoba's Act moves none then", async () => {
    expect(await asked("MB", "0")).toBe(false);
  });

  it("doesn't ask where neither spouse lives in a province or territory whose schedule moves it", async () => {
    expect(await asked("ON")).toBe(false);
  });
});

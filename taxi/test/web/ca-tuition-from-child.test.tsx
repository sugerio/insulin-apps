import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { pageSave, renderApp } from "./support.tsx";

// The provincial or territorial tuition a student designates to a parent or grandparent (line 58600 of Form 428,
// SUG-11754): Credits asks for it wherever Form 428 has line 58600, even with no federal amount, but in Manitoba only
// with a federal amount from the child (The Income Tax Act (Manitoba), s. 4.6(15)). The person, answers and slip are
// those of test/golden/ca-2026/mb-tuition-from-child-provincial-only.json, with no provincial amount answered yet.
// A fictional person.

const KEY = "2026-ca";
const ASK = "Provincial or territorial tuition transferred from a child or grandchild";
const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/mb-tuition-from-child-provincial-only.json"), "utf8")) as { input: EngineInput }).input;

const seed = (province: string, childTuitionTransfer: string, childProvincialTuitionTransfer?: string) => async (server: TestServer): Promise<Person> => {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const morgan = await call<Person>("POST", "/api/people", { name: "Morgan Fehr", relationship: "self", birthDate: "1972-10-05" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [morgan.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "single",
    adults: [{ personId: morgan.id, province, residentAllYear: true }],
  });
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: morgan.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const { childProvincialTuitionTransfer: _, ...answers } = golden.answers.p1!;
  const provincial = childProvincialTuitionTransfer === undefined ? {} : { childProvincialTuitionTransfer };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: morgan.id, answers: { ...answers, childTuitionTransfer, ...provincial } });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return morgan;
};

/** Whether Credits shows the provincial or territorial amount from a child, for a single person in the province given. */
async function asked(province: string, childTuitionTransfer: string): Promise<boolean> {
  let morgan!: Person;
  const { router } = await renderApp("/returns", { seed: async (s) => void (morgan = await seed(province, childTuitionTransfer)(s)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${morgan.id}/credits`);
  // The federal amount from a child is asked in every province: the page is drawn once it is.
  await screen.findAllByText("Tuition transferred from a child or grandchild");
  return screen.queryAllByText(ASK).length > 0;
}

describe("the provincial or territorial tuition transferred from a child, on Credits", () => {
  it("isn't asked of a Manitoba parent with no federal amount from a child", async () => {
    expect(await asked("MB", "0")).toBe(false);
  });

  it("is asked of a Manitoba parent with a federal amount from a child", async () => {
    expect(await asked("MB", "1000")).toBe(true);
  });

  it("is asked of a British Columbia parent with no federal amount from a child", async () => {
    expect(await asked("BC", "0")).toBe(true);
  });
});

// Where the student resided on December 31 (SUG-11756, item 7): asked once line 58600 takes an amount, a choice of Yes or
// No, so it stays unanswered until one is chosen. Unanswered, the return takes yes as an estimate; No refuses line 58600.
// The person of test/golden/ca-2026/mb-tuition-from-child-provincial-only.json in British Columbia, with $2,500 from a
// child. A fictional person.

const RESIDED = "Did the student (each student, if this amount is for more than one) reside in your province or territory on December 31, 2026?";
const REFUSED = "Tuition transferred from a student who resided in another province or territory on December 31 isn't handled by this app: special rules may apply. Prepare this return yourself";
const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;

describe("where the student resided on December 31, on Credits", () => {
  it("asks, with what resides means, takes yes until it is answered, and refuses line 58600 on No", async () => {
    let morgan!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (morgan = await seed("BC", "0", "2500")(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = (await estimateOf(server)).result.people[0]!;
    expect(before.estimates).toEqual([{ question: "childTuitionStudentResided", ask: RESIDED, assumed: "yes" }]);
    expect(before.lines.find((line) => line.id === "T1.42800")?.value).toBe("4645.52");

    await router.navigate(`/returns/${KEY}/${morgan.id}/credits`);
    const choice = (await screen.findByRole("combobox", { name: RESIDED })) as HTMLSelectElement;
    expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual(["Choose…", "Yes", "No"]);
    expect(screen.getByText(/Where a student resides is where they normally live, not where they were that day: a student away at school usually still resides in your province or territory/)).toBeTruthy();
    fireEvent.change(choice, { target: { value: "no" } });
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[morgan.id]).toMatchObject({ childTuitionStudentResided: "no" });
      const person = after.result.people[0]!;
      expect(person.estimates).toEqual([]);
      expect(person.unhandled).toEqual([REFUSED]);
      expect(person.lines.find((line) => line.id === "T1.42800")?.value).toBeNull();
    });
  });

  it("isn't asked of a Manitoba parent with no federal amount from a child", async () => {
    let morgan!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (morgan = await seed("MB", "0", "2500")(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect((await estimateOf(server)).result.people[0]!.questions).not.toContain("childTuitionStudentResided");
    await router.navigate(`/returns/${KEY}/${morgan.id}/credits`);
    await screen.findByRole("heading", { name: "On your return" });
    expect(screen.queryByRole("combobox", { name: RESIDED })).toBeNull();
  });
});

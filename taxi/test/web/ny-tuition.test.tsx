import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// New York's own college tuition questions on the pages that ask them (SUG-12031, incident SUG-12028 F10): an adult's on
// Credits, and a dependant's on Personal info, in the dependant's card (a dependant's question on any other step isn't
// shown yet, SUG-10176), each yes/no then its amount on Yes. The returns are us-2026's golden cases, saved without the
// answers the page is to give.

const KEY = "2026-us";
const OWN = "Tuition was paid in 2026 for your own undergraduate courses at a school New York's college tuition credit counts";
const OWN_AMOUNT =
  "Undergraduate tuition paid in 2026 for your own courses, by you, by your spouse on a joint return, by someone else for you (such as a relative), or from a 529 account";
const THEIRS = "Tuition was paid in 2026 for their undergraduate courses at a school New York's college tuition credit counts";
const THEIR_AMOUNT = "Undergraduate tuition paid in 2026 for their courses, by you, by them, by anyone else for them, or from a 529 account";

const caller = (server: TestServer) => async <T,>(method: string, path: string, body: unknown) => {
  const response = await server.call(method, path, { as: OWNER, body });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
};
const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((line) => line.id === id)?.value ?? null;

/** A us-2026 golden case of one adult, entered through the API without the answers `leave` names; its person's id. */
async function seed(server: TestServer, name: string, leave: string[]): Promise<Person> {
  const { input } = JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  const call = caller(server);
  const [adult] = input.people;
  const person = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  const children = [];
  for (const each of input.family.dependants) children.push({ each, person: await call<Person>("POST", "/api/people", { name: each.name, relationship: "child", birthDate: each.birthDate }) });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [person.id, ...children.map((child) => child.person.id)] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "NY", residentAllYear: true }] });
  for (const slip of input.slips) year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  const kept = (answers: Record<string, string | boolean>) => Object.fromEntries(Object.entries(answers).filter(([id]) => !leave.includes(id)));
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers: kept(input.answers.p1!) });
  for (const child of children) year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: child.person.id, answers: kept(child.each.answers ?? {}) });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

async function open(name: string, leave: string[], step: string) {
  let person!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void (person = await seed(s, name, leave)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${person.id}/${step}`);
  return { server, person };
}

describe("New York's own college tuition questions", () => {
  it("ask a dependant with no federal amount on Personal info, in their card: the yes/no, then the amount on Yes", async () => {
    // Ada, 13, at a Regents-approved community college (ny-tuition-dependant-under-14.json).
    const { server } = await open("ny-tuition-dependant-under-14", ["nyStudentTuitionPaid", "nyStudentTuition"], "personal");
    // The card is drawn again once the estimate comes back: found again after each save.
    const card = async () => (await screen.findByRole("heading", { name: "Dependant: Ada Quinn" })).closest<HTMLElement>("[data-slot=card]")!;
    expect(within(await card()).queryByRole("textbox", { name: THEIR_AMOUNT })).toBeNull();
    fireEvent.click(within(await within(await card()).findByRole("radiogroup", { name: THEIRS })).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(within(await card()).getByRole("textbox", { name: THEIR_AMOUNT })).toBeTruthy(), { timeout: 10_000 });
    fireEvent.change(within(await card()).getByRole("textbox", { name: THEIR_AMOUNT }), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.family.dependants[0]!.answers).toMatchObject({ nyStudentTuitionPaid: true, nyStudentTuition: "1500" }));
    const estimate = await estimateOf(server);
    // IT-272's $200 (line 5) and the Empire State child credit's $500: line 76 is 4,000 and line 78 1,127, as the case says.
    expect([lineOf(estimate, "IT201.76"), lineOf(estimate, "IT201.78")]).toEqual(["4000", "1127"]);
    expect(estimate.result.dependants[0]!.missing).toEqual([]);
  });

  it("ask an adult whose federal education amount is 0 on Credits: the yes/no, then the amount on Yes", async () => {
    // $6,000 at a Regents-approved trade school outside federal aid, paidForEducation No (ny-tuition-occupational-school.json).
    const { server, person } = await open("ny-tuition-occupational-school", ["nyTuitionPaid", "nyTuition"], "credits");
    // A yes/no on Credits is added to the return (Yes) from "Add to your return".
    fireEvent.click(await within(await screen.findByRole("region", { name: "Add to your return" })).findByRole("button", { name: `Add ${OWN}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Yes reaches the amount, offered to add, as every amount on the step.
    const add = () => within(screen.getByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${OWN_AMOUNT}` });
    await waitFor(() => expect(add()).toBeTruthy(), { timeout: 10_000 });
    fireEvent.click(add());
    fireEvent.change(await screen.findByRole("textbox", { name: OWN_AMOUNT }, { timeout: 10_000 }), { target: { value: "6000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nyTuitionPaid: true, nyTuition: "6000" }));
    const estimate = await estimateOf(server);
    // 4% of $6,000 (IT-272 line 7): line 76 is 2,940 and line 78 295, as the case says.
    expect([lineOf(estimate, "IT201.76"), lineOf(estimate, "IT201.78")]).toEqual(["2940", "295"]);
    expect(estimate.result.people[0]!.missing).toEqual([]);
  });
});

import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { goldenInput } from "../support/golden.ts";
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
const LISTED = "Someone lists you as a dependent on their 2026 New York State return";

const caller = (server: TestServer) => async <T,>(method: string, path: string, body: unknown) => {
  const response = await server.call(method, path, { as: OWNER, body });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
};
const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((line) => line.id === id)?.value ?? null;

/** A us-2026 golden case of one adult, entered through the API without the answers `leave` names; its person's id. */
async function seed(server: TestServer, name: string, leave: string[]): Promise<Person> {
  const input = goldenInput(`us-2026/${name}`);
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
    // Yes reaches the amount, on the return with nothing to add: a figure the return asks for.
    fireEvent.change(await screen.findByRole("textbox", { name: OWN_AMOUNT }, { timeout: 10_000 }), { target: { value: "6000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nyTuitionPaid: true, nyTuition: "6000" }));
    const estimate = await estimateOf(server);
    // 4% of $6,000 (IT-272 line 7): line 76 is 2,940 and line 78 295, as the case says.
    expect([lineOf(estimate, "IT201.76"), lineOf(estimate, "IT201.78")]).toEqual(["2940", "295"]);
    expect(estimate.result.people[0]!.missing).toEqual([]);
  });

  it("after Yes on Credits, leave the amount blank unanswered, never 0: the return waits for it and doesn't print", async () => {
    const { server, person } = await open("ny-tuition-occupational-school", ["nyTuitionPaid", "nyTuition"], "credits");
    fireEvent.click(await within(await screen.findByRole("region", { name: "Add to your return" })).findByRole("button", { name: `Add ${OWN}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const amount = (await screen.findByRole("textbox", { name: OWN_AMOUNT }, { timeout: 10_000 })) as HTMLInputElement;
    expect(amount.closest("[aria-label='On your return']")).toBeTruthy();
    expect(amount.value).toBe("");
    expect(screen.queryByRole("button", { name: `Add ${OWN_AMOUNT}` })).toBeNull();
    const revision = async () => ((await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear).revision;
    const before = await revision();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(await revision()).toBeGreaterThan(before));
    const estimate = await estimateOf(server);
    expect(estimate.input.answers[person.id]).toMatchObject({ nyTuitionPaid: true });
    expect(estimate.input.answers[person.id]).not.toHaveProperty("nyTuition");
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toEqual(["nyTuition"]);
    expect((await server.call("GET", `/api/years/${KEY}/returns/${person.id}/forms`, { as: OWNER })).status).toBe(409);
  });

  it("ask the amount on the federal route as a figure too: on the return with nothing to add, a blank never 0", async () => {
    // Her own federal education amount is $3,000 (ny-student-tuition.json): the New York amount is asked straight away,
    // and no yes/no.
    const { server, person } = await open("ny-student-tuition", ["nyTuition"], "credits");
    const amount = (await screen.findByRole("textbox", { name: OWN_AMOUNT }, { timeout: 10_000 })) as HTMLInputElement;
    expect(amount.closest("[aria-label='On your return']")).toBeTruthy();
    expect(amount.value).toBe("");
    expect(screen.queryByRole("button", { name: `Add ${OWN_AMOUNT}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Add ${OWN}` })).toBeNull();
    const revision = async () => ((await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear).revision;
    const before = await revision();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(await revision()).toBeGreaterThan(before));
    const estimate = await estimateOf(server);
    expect(estimate.input.answers[person.id]).not.toHaveProperty("nyTuition");
    expect(estimate.input.answers[person.id]).not.toHaveProperty("nyTuitionPaid");
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toEqual(["nyTuition"]);
  });

  it("ask someone who can be claimed, with tuition, on Credits whether another taxpayer lists them on a New York return (SUG-9190)", async () => {
    // Lea, 21, whom a parent can claim, with $6,000 of her own tuition (ny-tuition-claimable-not-claimed.json).
    const { server, person } = await open("ny-tuition-claimable-not-claimed", ["nyClaimedAsDependent"], "credits");
    const add = await within(await screen.findByRole("region", { name: "Add to your return" })).findByRole("button", { name: `Add ${LISTED}` });
    expect(add).toBeTruthy();
    // Saved without adding it: No, and the credit, 4% of her tuition: line 76 is 640 and line 78 155, as the case says.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nyClaimedAsDependent: false }));
    const no = await estimateOf(server);
    expect([lineOf(no, "IT201.76"), lineOf(no, "IT201.78"), lineOf(no, "IT201.80")]).toEqual(["640", "155", "0"]);
    expect(no.result.people[0]!.missing).toEqual([]);
    // Added (Yes): she is listed on her parent's New York return, so no credit (IT-272 question 1).
    fireEvent.click(await within(await screen.findByRole("region", { name: "Add to your return" })).findByRole("button", { name: `Add ${LISTED}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nyClaimedAsDependent: true }));
    const yes = await estimateOf(server);
    expect([lineOf(yes, "IT201.76"), lineOf(yes, "IT201.78"), lineOf(yes, "IT201.80")]).toEqual(["400", "0", "85"]);
  });

  it("in the Docs, say to check the New York tuition already entered when correcting an earlier print, and what a separate return counts, in the app and in the public docs", async () => {
    // A student the federal answers already counted gets no new question: their amount, entered under the old help ("you
    // paid"), is what to check. Filing separately, what New York treats as paid by you counts too (IT-272-I).
    // Filing separately, what your spouse paid for your courses, and anyone's payment for your spouse's, stay on their return.
    const check =
      /check the New York tuition you entered before for your own courses \(filing jointly, your spouse's own courses too\) and for each dependent, and add what someone else or a 529 account paid for them \(filing separately, not what your spouse paid for your courses, which goes on their return\)/;
    const separate = /On a separate return, it counts only the tuition you paid, or that New York treats as paid by you, for yourself, your spouse or a dependent you claim\./;
    const school = /accredits, and that offers a course of study leading to a post-secondary degree, certificate or diploma, whether or not it takes part in federal student aid/;
    const spouse = /Credits asks what you paid for your spouse's courses, and for those the return counts only what you paid\./;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "New York's Form IT-201" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(check);
    expect(section).toMatch(separate);
    expect(section).toMatch(school);
    expect(section).toMatch(/the student can be of any age, and needn't be in such a program or attend full time/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    const printed = markdown.slice(markdown.indexOf("**A New York return with the college tuition credit, printed earlier.**"));
    expect(printed.indexOf("**", 80)).toBeGreaterThan(0);
    expect(printed.slice(0, printed.indexOf("**", 80))).toMatch(check);
    expect(markdown).toMatch(school);
    expect(markdown).toMatch(spouse);
    // IT-272 question 1 (SUG-9190): being listed on another's New York return, not being someone another can claim.
    expect(section).toMatch(/A student another taxpayer claims as a dependent on their New York return can't take the credit \(Form IT-272, question 1\)/);
    expect(section).toMatch(/Taxi used to give no college tuition credit to anyone another person could claim/);
    expect(markdown).toMatch(/Someone another person can claim as a dependent gets it unless another taxpayer lists them as a dependent on a New York return \(Form IT-272, question 1\)/);
    expect(markdown).toMatch(/\*\*A New York return of a student someone can claim, printed earlier\.\*\* Taxi used to give no college tuition credit/);
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The new questions of SUG-11566 on Deductions (figures, SUG-11526 sections G and E), each in its card:
// - child care's supporting person: whether the spouses lived together at some time in the year and in the first 60
//   days of the next (ITA 63(3)), and whether anyone else who lived with you then is a supporting person, both No/Yes
//   choices that a save leaves unanswered until chosen (the default Yes is kept as an estimate, never saved as a No);
// - the northern residents deduction: where a couple both in the North lived, on the return that would claim both
//   amounts only.
// The couples, answers and T4s are those of ca-2026/on-child-care-separated-no-supporting-person and
// ca-2026/nt-couple-northern-adult-child. Fictional people.

const KEY = "2026-ca";
const LIVED = "You and your spouse or partner lived together at some time in 2026 and again at some time in the first 60 days of 2027";
const OTHER =
  "At some time in 2026 and again in the first 60 days of 2027, someone other than your spouse or partner on December 31 lived with you who is the child's other parent, a spouse or partner you had separated from, or someone who claims an amount for the child on line 30400, 30425, 30450 or 30500";
const NORTH = "Where you and your spouse or partner lived in the North";

type Couple = { self: Person; spouse: Person };

async function seed(server: TestServer, name: string, province: string, leaveOut: string[], child?: { name: string; birthDate: string }): Promise<Couple> {
  const golden = goldenInput(name);
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [first, second] = golden.people;
  const self = await call<Person>("POST", "/api/people", { name: first!.name, relationship: "self", birthDate: first!.birthDate });
  const spouse = await call<Person>("POST", "/api/people", { name: second!.name, relationship: "spouse", birthDate: second!.birthDate });
  const kid = child ? await call<Person>("POST", "/api/people", { name: child.name, relationship: "child", birthDate: child.birthDate }) : undefined;
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [self.id, spouse.id, ...(kid ? [kid.id] : [])] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    adults: [self, spouse].map((person) => ({ personId: person.id, province, residentAllYear: true })),
  });
  for (const [slip, person] of [[golden.slips[0]!, self], [golden.slips[1]!, spouse]] as const) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  for (const [id, person] of [["p1", self], ["p2", spouse]] as const) {
    const answers = Object.fromEntries(Object.entries(golden.answers[id]!).filter(([question]) => !leaveOut.includes(question)));
    year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers });
  }
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { self, spouse };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id);
const select = (label: string) => screen.queryByLabelText(label) as HTMLSelectElement | null;

describe("child care's supporting person on Deductions", () => {
  it("asks both questions in the child care card, keeps them unanswered until chosen, and gives each spouse what they paid once both say No", async () => {
    let couple!: Couple;
    const { server, router } = await renderApp("/returns", {
      seed: async (s) => void (couple = await seed(s, "ca-2026/on-child-care-separated-no-supporting-person", "ON", ["childCareLivedTogether", "childCareOtherSupporter"], { name: "Jo Tremblay", birthDate: "2020-05-05" })),
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    // Unanswered, the couple shares the child care, as an estimate: Sam, with the lower income, deducts what both paid
    // ($8,000) from net income (line 23600).
    const before = await estimateOf(server);
    expect(line(before, couple.spouse, "T1.23600")).toMatchObject({ value: "27675", status: "estimate" });
    expect(line(before, couple.self, "T1.23600")?.value).toBe("65375");

    await router.navigate(`/returns/${KEY}/${couple.self.id}/deductions`);
    await waitFor(() => expect(select(LIVED)).not.toBeNull());
    expect(select(OTHER)).not.toBeNull();
    expect(select(LIVED)!.value).toBe("");
    expect([...select(LIVED)!.options].map((option) => [option.value, option.textContent])).toEqual([
      ["", "Choose…"],
      ["yes", "Yes"],
      ["no", "No"],
    ]);
    // Saved unchosen, they stay unanswered: never a No.
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[couple.self.id]).toMatchObject({ hasChildCare: true, childCareExpenses: "6000" }));
    expect((await estimateOf(server)).input.answers[couple.self.id]).not.toHaveProperty("childCareLivedTogether");
    expect((await estimateOf(server)).input.answers[couple.self.id]).not.toHaveProperty("childCareOtherSupporter");
    // The step names them as left to answer.
    const banner = (await screen.findByText("To finish this step")).closest<HTMLElement>("[role=status]")!;
    expect(within(banner).getByRole("button", { name: LIVED })).toBeTruthy();

    await waitFor(() => expect(select(LIVED)).not.toBeNull());
    fireEvent.change(select(LIVED)!, { target: { value: "no" } });
    fireEvent.change(select(OTHER)!, { target: { value: "no" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[couple.self.id]).toMatchObject({ childCareLivedTogether: "no", childCareOtherSupporter: "no" }));
    // The two answers differ (Sam's is still the default, Yes): both returns are refused until they agree.
    const differ = await estimateOf(server);
    for (const person of [couple.self, couple.spouse]) {
      expect(line(differ, person, "T1.23600")?.value ?? null, person.name).toBeNull();
      expect(differ.result.people.find((each) => each.personId === person.id)!.unhandled.join(" "), person.name).toContain("Your two returns answer differently");
    }

    await router.navigate(`/returns/${KEY}/${couple.spouse.id}/deductions`);
    await screen.findByRole("button", { name: "Return of Sam Tremblay: switch return" });
    await waitFor(() => expect(select(LIVED)).not.toBeNull());
    fireEvent.change(select(LIVED)!, { target: { value: "no" } });
    fireEvent.change(select(OTHER)!, { target: { value: "no" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[couple.spouse.id]).toMatchObject({ childCareLivedTogether: "no", childCareOtherSupporter: "no" }));
    // The figures' C6: each deducts what they paid ($6,000 and $2,000).
    const after = await estimateOf(server);
    expect(line(after, couple.self, "T1.23600")).toMatchObject({ value: "59375", status: "complete" });
    expect(line(after, couple.spouse, "T1.23600")).toMatchObject({ value: "33675", status: "complete" });
    expect(line(after, couple.self, "T1.42000")).toMatchObject({ value: "5270.72", status: "complete" });
    expect(line(after, couple.spouse, "T1.42000")).toMatchObject({ value: "1893.7", status: "complete" });
  });
});

describe("the northern residents deduction on Deductions", () => {
  it("asks where a couple both in the North lived on the return of the higher net income only", async () => {
    let couple!: Couple;
    const { server, router } = await renderApp("/returns", {
      seed: async (s) => void (couple = await seed(s, "ca-2026/nt-couple-northern-adult-child", "NT", ["northernSpouseHome"])),
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    // Unanswered, the deduction isn't worked out: taxable income (line 26000) waits for it.
    expect(line(await estimateOf(server), couple.self, "T1.26000")?.value ?? null).toBeNull();

    // Bay's card doesn't ask it.
    await router.navigate(`/returns/${KEY}/${couple.spouse.id}/deductions`);
    await screen.findByRole("button", { name: "Return of Bay Kakfwi: switch return" });
    await screen.findByLabelText("Days you lived there in 2026");
    expect(select(NORTH)).toBeNull();

    await router.navigate(`/returns/${KEY}/${couple.self.id}/deductions`);
    await screen.findByRole("button", { name: "Return of Ash Kakfwi: switch return" });
    await waitFor(() => expect(select(NORTH)).not.toBeNull());
    expect([...select(NORTH)!.options].map((option) => option.value)).toEqual(["", "same", "separate", "some"]);
    fireEvent.change(select(NORTH)!, { target: { value: "same" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[couple.self.id]).toMatchObject({ northernSpouseHome: "same" }));
    // The figures' C5: their adult child claims too, so each deducts the basic amount only ($4,015).
    const after = await estimateOf(server);
    expect(line(after, couple.self, "T1.26000")).toMatchObject({ value: "63340", status: "complete" });
    expect(line(after, couple.spouse, "T1.26000")).toMatchObject({ value: "25720", status: "complete" });
  });
});

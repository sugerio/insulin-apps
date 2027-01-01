import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { pageSave, renderApp } from "./support.tsx";

// Quebec's tests past December 31 on the page (SUG-11578; figures, SUG-11527 §J, §L and §P): Personal info's dependant
// card asks whether each listed dependant is a dependent child for the drug insurance premium (Schedule K), its
// marital status says Widowed covers a common-law partner who died and asks a widowed survivor in Quebec whether the
// death came in the year while they lived together, and Credits asks someone who turned 18 whether the supplement for
// handicapped children was paid for them. Each starts unanswered and the TP-1 waits for it. The people, slips and
// answers are the golden cases' (test/golden/ca-2026/): fictional.

const KEY = "2026-ca";
const CHILD = "A dependent child for the drug insurance premium (Schedule K)";
const DIED = "Your spouse or partner died in 2026, while you were living together (Quebec)";
const SUPPLEMENT = "The supplement for handicapped children was paid for you in 2026 (Quebec)";

/** A golden case's single person (and their dependants) as a 2026 year of the profile, without the answers `left` out. */
async function seed(server: TestServer, golden: EngineInput, left: { person?: string[]; dependants?: string[] }) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [adult] = golden.people;
  const self = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  const children: Person[] = [];
  for (const dependant of golden.family.dependants) {
    children.push(await call<Person>("POST", "/api/people", { name: dependant.name, relationship: "child", birthDate: dependant.birthDate }));
  }
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [self.id, ...children.map((child) => child.id)] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: golden.family.maritalStatus,
    adults: [{ personId: self.id, province: "QC", residentAllYear: true }],
  });
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: self.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const answers = Object.fromEntries(Object.entries(golden.answers.p1!).filter(([id]) => !(left.person ?? []).includes(id)));
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: self.id, answers });
  for (const [index, dependant] of golden.family.dependants.entries()) {
    const theirs = Object.fromEntries(Object.entries(dependant.answers ?? {}).filter(([id]) => !(left.dependants ?? []).includes(id)));
    if (Object.keys(theirs).length > 0) year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: children[index]!.id, answers: theirs });
  }
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { self, children };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id);

describe("Quebec's tests past December 31, on the page", () => {
  it("asks on Léa's card whether she is a dependent child for the drug insurance premium, and the TP-1 waits for it", async () => {
    let people!: { self: Person; children: Person[] };
    const golden = goldenInput("ca-2026/qc-drug-premium-child-without-family-allowance");
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (people = await seed(s, golden, { dependants: ["qcDrugDependentChild"] })) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const [lea] = people.children;
    const before = await estimateOf(server);
    expect(before.result.dependants.find((each) => each.dependantId === lea!.id)!.missing.map((each) => each.question)).toContain("qcDrugDependentChild");
    expect(line(before, people.self, "TP1.478")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${people.self.id}/personal`);
    const card = (await screen.findByRole("heading", { name: "Dependant: Léa Gagnon" })).closest<HTMLElement>("[data-slot=card]")!;
    const group = await within(card).findByRole("radiogroup", { name: CHILD });
    expect(card.textContent).toContain("received the Family Allowance from Retraite Québec for them for December 2026");
    // Her December allowance went to her other parent: No, so Schedule K counts no child and the premium is $481.
    fireEvent.click(within(group).getByRole("radio", { name: "No" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.family.dependants.find((each) => each.id === lea!.id)!.answers).toMatchObject({ qcDrugDependentChild: false });
      expect(line(after, people.self, "TP1.478")).toMatchObject({ value: "757.1", status: "complete" });
    });
  });

  it("says Widowed covers a common-law partner who died, and asks a widowed survivor in Quebec whether the death came in the year", async () => {
    let people!: { self: Person; children: Person[] };
    const golden = goldenInput("ca-2026/qc-spouse-died-in-year-refused");
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (people = await seed(s, golden, { person: ["qcSpouseDiedInYear"] })) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(line(await estimateOf(server), people.self, "TP1.478")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${people.self.id}/personal`);
    expect(await screen.findByText(/Widowed means your spouse or common-law partner died and you had no new one on December 31\./)).toBeTruthy();
    const group = await screen.findByRole("radiogroup", { name: DIED });
    fireEvent.click(within(group).getByRole("radio", { name: "Yes" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[people.self.id]).toMatchObject({ qcSpouseDiedInYear: true });
      const person = after.result.people.find((each) => each.personId === people.self.id)!;
      expect(person.unhandled.join(" ")).toContain("A Quebec return for someone whose spouse or partner died in 2026, while they were living together, isn't prepared by this app yet");
      expect(line(after, people.self, "TP1.478")!.status).toBe("missing");
      // The federal return is still worked out.
      expect(line(after, people.self, "T1.48400")!.status).toBe("complete");
    });
  });

  it("asks on Credits whether the supplement for handicapped children was paid, and prorates line 376 for the months until the birthday", async () => {
    let people!: { self: Person; children: Person[] };
    const golden = goldenInput("ca-2026/qc-impairment-amount-turned-18");
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (people = await seed(s, golden, { person: ["qcHandicappedSupplement"] })) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(line(await estimateOf(server), people.self, "TP1.479")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${people.self.id}/credits`);
    const select = (await screen.findByLabelText(SUPPLEMENT)) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ["", "Choose…"],
      ["no", "No"],
      ["untilBirthday", "Yes, every month until I turned 18"],
      ["someMonths", "Yes, but only for some of those months"],
    ]);
    fireEvent.change(select, { target: { value: "untilBirthday" } });
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[people.self.id]).toMatchObject({ qcHandicappedSupplement: "untilBirthday" });
      // $4,208 less 7 × $350.67 (January to July): the balance due is $1,116.26.
      expect(line(after, people.self, "TP1.479")).toMatchObject({ value: "1116.26", status: "complete" });
    });
  });
});

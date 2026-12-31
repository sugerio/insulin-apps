import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { pageSave, renderApp } from "./support.tsx";

// Medical expenses moved to the spouse's return (line 33099) stay on the return they were entered on when some are from
// before the marriage (SUG-11563; Income Tax Folio S1-F1-C1, ¶1.10). The couple, answers and T4s are those of
// ca-2026/ab-medical-spouse-before-marriage: Kai, with $3,000 of medical expenses from before they met, and Lee, the
// lower income, whose return the hint offers to claim them on. Fictional people.

const KEY = "2026-ca";
const ASK = "Some of these medical expenses are from before you and your spouse or partner married or started living common-law";
const HINT = "Claim the family's medical expenses on this return";
const golden = goldenInput("ca-2026/ab-medical-spouse-before-marriage");

async function seed(server: TestServer): Promise<{ kai: Person; lee: Person }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const kai = await call<Person>("POST", "/api/people", { name: "Kai Lindqvist", relationship: "self", birthDate: "1990-04-12" });
  const lee = await call<Person>("POST", "/api/people", { name: "Lee Okafor", relationship: "spouse", birthDate: "1992-08-30" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [kai.id, lee.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    adults: [kai, lee].map((person) => ({ personId: person.id, province: "AB", residentAllYear: true })),
  });
  for (const [slip, person] of [[golden.slips[0]!, kai], [golden.slips[1]!, lee]] as const) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  // Neither has answered yet: Kai's expenses are on Kai's return, and nobody has moved them.
  const { medicalBeforeUnion: _, ...kaiAnswers } = golden.answers.p1!;
  const { claimSpouseMedical: __, ...leeAnswers } = golden.answers.p2!;
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: kai.id, answers: kaiAnswers });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: lee.id, answers: leeAnswers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { kai, lee };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id);
const questionsOf = (estimate: Estimate, person: Person) => estimate.result.people.find((each) => each.personId === person.id)!.questions;

describe("medical expenses from before the marriage", () => {
  it("asks Kai once the hint moves them to Lee's return, and keeps them on Kai's after a Yes", async () => {
    let couple!: { kai: Person; lee: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(questionsOf(before, couple.kai)).not.toContain("medicalBeforeUnion");

    // Lee's Finish offers the move; applying it asks Kai's Credits about expenses from before.
    await router.navigate(`/returns/${KEY}/${couple.lee.id}/finish`);
    const hints = await screen.findByRole("list", { name: "Hints" });
    fireEvent.click(within(hints).getByRole("button", { name: `Apply: ${HINT}` }));
    await waitFor(async () => {
      const moved = await estimateOf(server);
      expect(moved.input.answers[couple.lee.id]).toMatchObject({ claimSpouseMedical: true });
      expect(questionsOf(moved, couple.kai)).toContain("medicalBeforeUnion");
      expect(questionsOf(moved, couple.lee)).not.toContain("medicalBeforeUnion");
      // Until Kai answers, the move counts, as an estimate on both returns.
      expect(line(moved, couple.lee, "T1.42000")).toMatchObject({ value: "1102.26", status: "estimate" });
    });

    await router.navigate(`/returns/${KEY}/${couple.kai.id}/credits`);
    fireEvent.click(await screen.findByRole("button", { name: `Add ${ASK}` }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[couple.kai.id]).toMatchObject({ medicalBeforeUnion: true });
      // The figures' C1: line 42000 on each return.
      expect(line(after, couple.kai, "T1.42000")).toMatchObject({ value: "6355.3", status: "complete" });
      expect(line(after, couple.lee, "T1.42000")).toMatchObject({ value: "1397.37", status: "complete" });
    });

    // Lee's Credits don't ask it: it is a question about the expenses on Kai's return.
    await router.navigate(`/returns/${KEY}/${couple.lee.id}/credits`);
    await screen.findByRole("button", { name: "Return of Lee Okafor: switch return" });
    await screen.findByRole("heading", { name: "On your return" });
    expect(screen.queryByText(ASK)).toBeNull();
  });
});

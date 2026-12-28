import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { pageSave, renderApp } from "./support.tsx";

// Nunavut's supplement for single parents (SUG-11376): Credits asks a resident of Nunavut whose adjusted net income is
// over $60,000 whether they were a single parent at any time in the year, and nobody else. Unanswered, the return takes
// no, as an estimate. The parent, answers and T4 are those of test/golden/ca-2026/nu-single-parent-answer-no.json: no
// spouse, a child of 10, $88,873 of adjusted net income. Fictional people.

const KEY = "2026-ca";
const ASK = "Were you a single parent at any time in 2026?";
const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/nu-single-parent-answer-no.json"), "utf8")) as { input: EngineInput }).input;

async function seed(server: TestServer, wages: string): Promise<Person> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const avery = await call<Person>("POST", "/api/people", { name: "Avery Nashook", relationship: "self", birthDate: "1984-02-11" });
  const lou = await call<Person>("POST", "/api/people", { name: "Lou Nashook", relationship: "child", birthDate: "2016-05-30" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [avery.id, lou.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "single",
    adults: [{ personId: avery.id, province: "NU", residentAllYear: true }],
  });
  const t4 = golden.slips[0]!;
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: avery.id, type: t4.type, issuer: t4.issuer, boxes: { ...t4.boxes, "14": wages, "24": wages, "26": wages } });
  // Every answer of the golden case, but the one this test asks.
  const { nuSingleParent: _, ...answers } = golden.answers.p1!;
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: avery.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return avery;
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id)?.value;

describe("Nunavut's supplement for single parents, on Credits", () => {
  it("asks a Nunavut resident over $60,000, takes no until it is answered, and gives the supplement once they add it", async () => {
    let avery!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (avery = await seed(s, "90000.00")) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(before.result.people[0]!.estimates).toEqual([{ question: "nuSingleParent", ask: ASK, assumed: false }]);
    const refund = Number(line(before, avery, "T1.48400"));
    expect(refund).toBeGreaterThan(0);

    await router.navigate(`/returns/${KEY}/${avery.id}/credits`);
    fireEvent.click(await screen.findByRole("button", { name: `Add ${ASK}` }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[avery.id]).toMatchObject({ nuSingleParent: true });
      expect(after.result.people[0]!.estimates).toEqual([]);
      // NU479 line 13's $255.12 more on line 47900 (the figures of SUG-11340).
      expect(Number(line(after, avery, "T1.48400"))).toBeCloseTo(refund + 255.12, 2);
    });
  });

  it("doesn't ask at $60,000 of adjusted net income or less", async () => {
    let avery!: Person;
    // $55,000 of wages: an adjusted net income under $60,000.
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (avery = await seed(s, "55000.00")) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect((await estimateOf(server)).result.people[0]!.questions).not.toContain("nuSingleParent");
    await router.navigate(`/returns/${KEY}/${avery.id}/credits`);
    await screen.findByRole("heading", { name: "On your return" });
    expect(screen.queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
    expect(screen.queryByText(ASK)).toBeNull();
  });
});

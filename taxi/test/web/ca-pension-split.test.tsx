import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Pension income splitting in a year the couple weren't married or common-law partners all year (SUG-11552; figures,
// SUG-11525): Personal info asks the spouse who splits whether that was so, and only then the months of Form T1032's
// line 18, a count from 1 to 12. The couple, answers and slips are those of
// test/golden/ca-2026/pension-split-married-in-year-on.json: Morgan splits $39,400 with Jamie, married on July 11, 2026,
// which the months hold to $20,000. Fictional people.

const KEY = "2026-ca";
const GATE = "You and your spouse or partner weren't married to, or common-law partners of, each other for all of 2026";
const MONTHS = "Months of 2026 in which you were married to, or common-law partners of, each other";
const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/pension-split-married-in-year-on.json"), "utf8")) as { input: EngineInput }).input;

async function seed(server: TestServer): Promise<{ morgan: Person; jamie: Person }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const morgan = await call<Person>("POST", "/api/people", { name: "Morgan Okafor", relationship: "self", birthDate: "1958-03-14" });
  const jamie = await call<Person>("POST", "/api/people", { name: "Jamie Lindqvist", relationship: "spouse", birthDate: "1963-09-30" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [morgan.id, jamie.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    adults: [morgan, jamie].map((person) => ({ personId: person.id, province: "ON", residentAllYear: true })),
  });
  const ids: Record<string, string> = { p1: morgan.id, p2: jamie.id };
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  // Every answer of the golden case, but the two this test asks.
  const { pensionSplitPartYear: _gate, pensionSplitMonths: _months, ...morganAnswers } = golden.answers.p1!;
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: morgan.id, answers: morganAnswers });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: jamie.id, answers: golden.answers.p2 });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { morgan, jamie };
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const lineOf = (estimate: Estimate, personId: string, id: string) =>
  estimate.result.people.find((person) => person.personId === personId)!.lines.find((line) => line.id === id);

describe("pension income splitting in a year the couple weren't married or partners all year, on Personal info", () => {
  it("asks the spouse who splits, then the months from 1 to 12, and holds the split to them", async () => {
    let couple!: { morgan: Person; jamie: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    // Not answered yet: the whole half, as an estimate.
    const before = await estimateOf(server);
    expect(before.result.people.find((person) => person.personId === couple.morgan.id)!.estimates.map((each) => each.question)).toEqual(["pensionSplitPartYear"]);
    expect(lineOf(before, couple.jamie.id, "T1.43500")?.status).toBe("estimate");

    await router.navigate(`/returns/${KEY}/${couple.morgan.id}/personal`);
    const gate = await screen.findByRole("radiogroup", { name: GATE });
    // Asked once, of Morgan: not of Jamie, who receives the split, and no months before a yes.
    expect(screen.getAllByRole("radiogroup", { name: GATE })).toHaveLength(1);
    expect(screen.queryByLabelText(MONTHS)).toBeNull();
    fireEvent.click(within(gate).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[couple.morgan.id]).toMatchObject({ pensionSplitPartYear: true }));
    // The months are now missing: nothing is worked out with the split until they are given.
    expect((await estimateOf(server)).result.people.find((person) => person.personId === couple.morgan.id)!.missing.map((each) => each.question)).toContain("pensionSplitMonths");

    await router.navigate(`/returns/${KEY}/${couple.morgan.id}/personal`);
    const months = await screen.findByLabelText(MONTHS);
    expect(months.getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(months, { target: { value: "0" } });
    expect(screen.getByText("Enter a whole number from 1 to 12")).toBeTruthy();
    fireEvent.change(months, { target: { value: "13" } });
    expect(screen.getByText("Enter a whole number from 1 to 12")).toBeTruthy();
    fireEvent.change(months, { target: { value: "6" } });
    expect(screen.queryByText("Enter a whole number from 1 to 12")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[couple.morgan.id]).toMatchObject({ pensionSplitPartYear: true, pensionSplitMonths: "6" });
      // Form T1032: $80,000 x 6/12 x 50% = $20,000 of the $39,400 (G1 of the figures).
      expect(lineOf(after, couple.morgan.id, "T1.43500")).toMatchObject({ value: "10679.64", status: "complete" });
      expect(lineOf(after, couple.jamie.id, "T1.43500")).toMatchObject({ value: "2685.08", status: "complete" });
    });
  });
});

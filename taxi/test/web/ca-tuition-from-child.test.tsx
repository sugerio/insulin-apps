import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The provincial or territorial tuition a student designates to a parent or grandparent (line 58600 of Form 428,
// SUG-11754): Credits asks for it wherever Form 428 has line 58600, even with no federal amount, but in Manitoba only
// with a federal amount from the child (The Income Tax Act (Manitoba), s. 4.6(15)). The person, answers and slip are
// those of test/golden/ca-2026/mb-tuition-from-child-provincial-only.json, with no provincial amount answered yet.
// A fictional person.

const KEY = "2026-ca";
const ASK = "Provincial or territorial tuition transferred from a child or grandchild";
const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/mb-tuition-from-child-provincial-only.json"), "utf8")) as { input: EngineInput }).input;

const seed = (province: string, childTuitionTransfer: string) => async (server: TestServer): Promise<Person> => {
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
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: morgan.id, answers: { ...answers, childTuitionTransfer } });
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

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Form 2441, lines 12 and 21 (incident SUG-13333; SUG-13371; SUG-14027): Credits asks a person whose W-2s have box 10
// whether some or all of it is over their plan's exclusion, or in their wages in box 1, and a Yes is refused on Finish,
// so nothing prints. Without box 10 it isn't asked, and a year saved with the question's earlier words asks it again.
// People, employers and amounts are fictional.

const ASK =
  "Some or all of the dependent care benefits in box 10 of your 2026 W-2s are over what your employer's plan lets you exclude, or your employer included some or all of them in your wages in box 1";
const REFUSED =
  "Some or all of your dependent care benefits in box 10 are over your plan's exclusion or already in your wages in box 1: Form 2441 then leaves them out of line 12, or enters no more than your plan's maximum on line 21, which this app doesn't work out yet";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Nora, head of household in Florida for 2026 with her son of 6: a W-2 with $5,500 in box 1 and, when `box10`, $6,000 of
 * dependent care benefits in box 10, for $6,000 of care her account paid. Every question is answered but this one, and
 * the slips are confirmed.
 */
async function seed(server: TestServer, box10: boolean) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const nora = await call<Person>("POST", "/api/people", { name: "Nora Quill", relationship: "self", birthDate: "1990-04-04" });
  const owen = await call<Person>("POST", "/api/people", { name: "Owen Quill", relationship: "child", birthDate: "2020-03-03" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [nora.id, owen.id] });
  const key = year.key;
  year = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: nora.id, province: "FL", residentAllYear: true }] });
  const boxes = { 1: "5500", 2: "0", 3: "5500", 4: "341", 5: "5500", 6: "79.75", ...(box10 ? { 10: "6000" } : {}) };
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: nora.id, type: "W2", issuer: "Lakeside Clinic", boxes });
  const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, cantCareForSelf: false, careExpenses: "6000", ...(box10 ? { careAccountPaid: "6000" } : {}) };
  year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: owen.id, answers: child });
  year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, {
    revision: year.revision,
    personId: nora.id,
    answers: {
      ...{ hasWages: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, paidForCare: true, paidHalfOfHome: true, qualifyingChildOfOther: "no", wantsPublicBenefit: "no" },
      // Asked only once the credits can be worked out, which waits for this question with box 10.
      ...{ priorDisallowedEic: false, priorDisallowedCtc: false },
    },
  });
  // The rest as the engine assumes them, and no to the questions with no usual answer, but this one.
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => question !== "careBenefitsOverPlanOrInWages"),
    );
    if (Object.keys(assumed).length === 0) break;
    year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: nora.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: year.revision });
}

const storedOf = async (server: TestServer) => {
  const estimate = (await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate;
  return { answers: Object.values(estimate.input.answers)[0] ?? {}, result: estimate.result.people[0]! };
};

describe("Form 2441, lines 12 and 21: box 10 over the plan's exclusion or in box 1, on Credits and Finish (SUG-13371, SUG-14027)", () => {
  it("asks a person with box 10 on Credits, with its help, and refuses a Yes on Finish", async () => {
    const { server, router } = await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, true), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const question = within(add).getByRole("button", { name: `Add ${ASK}` });
    expect(question.textContent).toContain("A plan's yearly maximum can be lower than the law's limit of $7,500 ($3,750 if married filing separately, unless you're treated as unmarried for it).");
    expect(question.textContent).toContain("compare each W-2's box 10 with that employer's own plan");
    expect(question.textContent).toContain("Form 2441, line 12 leaves out what is already in box 1, and line 21 takes no more than the plan's maximum.");
    // Unanswered, the return waits for it.
    expect((await storedOf(server)).result.missing.map((each) => each.question)).toEqual(["careBenefitsOverPlanOrInWages"]);
    fireEvent.click(question);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await storedOf(server)).answers).toMatchObject({ careBenefitsOverPlanOrInWages: true }));
    expect((await storedOf(server)).result.unhandled).toEqual([REFUSED]);
    await router.navigate(router.state.location.pathname.replace(/credits$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(REFUSED);
    expect(within(screen.getByRole("region", { name: "Your forms" })).queryByRole("button", { name: /^Download/ })).toBeNull();
  });

  it("saves a No when it is left off the return, and doesn't ask it without box 10", async () => {
    const { server } = await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, true), server: { forms: noForms } });
    await screen.findByRole("button", { name: `Add ${ASK}` });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await storedOf(server)).answers).toMatchObject({ careBenefitsOverPlanOrInWages: false }));
    const { result } = await storedOf(server);
    expect(result.missing).toEqual([]);
    expect(result.unhandled).toEqual([]);
    // Line 12 is box 10 whole, so $500 of it is taxed on line 1e (total income $6,000), as the probe of SUG-13226 has it.
    const value = (id: string) => result.lines.find((line) => line.id === id)?.value;
    expect([value("F1040.9"), value("F1040.24"), value("F1040.27a"), value("F1040.28")]).toEqual(["6000", "0", "2049", "525"]);
  });

  it("asks again on Credits in a year saved with the earlier words, and saving the new answer removes the old one (decision 2)", async () => {
    const { server } = await renderApp("/returns/2026-us/credits", {
      seed: async (s) => {
        await seed(s, true);
        // A No saved to the question before it was reworded (PR #281's words).
        const { id: taxYearId } = (await s.db.prepare("SELECT id FROM tax_years").first<{ id: string }>())!;
        const { id: personId } = (await s.db.prepare("SELECT id FROM people WHERE relationship = 'self'").first<{ id: string }>())!;
        await s.db
          .prepare("INSERT INTO answers (id, org_id, tax_year_id, person_id, question, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)")
          .bind("before-the-rewording", OWNER.email, taxYearId, personId, "careBenefitsOverPlan", "false")
          .run();
      },
      server: { forms: noForms },
    });
    await screen.findByRole("button", { name: `Add ${ASK}` });
    expect((await storedOf(server)).result.missing.map((each) => each.question)).toEqual(["careBenefitsOverPlanOrInWages"]);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await storedOf(server)).answers).toMatchObject({ careBenefitsOverPlanOrInWages: false }));
    expect((await storedOf(server)).answers).not.toHaveProperty("careBenefitsOverPlan");
    expect((await server.db.prepare("SELECT question FROM answers WHERE question LIKE 'careBenefitsOverPlan%'").all<{ question: string }>()).results).toEqual([
      { question: "careBenefitsOverPlanOrInWages" },
    ]);
  });

  it("isn't asked of a person without box 10", async () => {
    const { server } = await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, false), server: { forms: noForms } });
    // The step's other questions are there, this one isn't.
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getAllByRole("button").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
    expect((await storedOf(server)).result.questions).not.toContain("careBenefitsOverPlanOrInWages");
  });
});

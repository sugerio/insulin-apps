import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Schedule 1, lines 16 and 17 on the 2026 US return (SUG-7739; rules/us/2025/self-employment.yaml
// SCOPE.selfEmployedPlans): Deductions asks the owner of a business with a profit, a yes added there is saved and
// refused on Finish, and nothing prints; on a joint return the spouse with the business is asked, and the person preparing
// isn't. Taking the business off the return takes the refusal with it. People, employers and amounts are fictional.

const PLAN_ASK = "Contributions for 2026 to a SEP, a SIMPLE IRA or a solo 401(k) as a self-employed person";
const INSURANCE_ASK = "Health insurance premiums for 2026 you paid as a self-employed person";
const PLAN = "Contributions to a SEP, SIMPLE or qualified plan for yourself (Schedule 1, line 16, as Pub. 560 explains) aren't worked out by this app yet";
const INSURANCE = "The self-employed health insurance deduction (Schedule 1, line 17, with the worksheet in the Instructions for Form 1040 or Form 7206) isn't worked out by this app yet";
const SPOUSE_INSURANCE =
  "Your spouse's self-employed health insurance deduction (Schedule 1, line 17, with the worksheet in the Instructions for Form 1040 or Form 7206) isn't worked out by this app yet";
const KEY = "2026-us";

/** A refused return prints nothing; one that prints uses the IRS's 2026 forms the test server keeps (renderApp). */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/** A business of $20,000 with no expenses: a profit, so both questions are asked. */
const BUSINESS = {
  ...{ hasSelfEmployment: true, businessIncome: "20000", businessExtras: "none", businessAdvertising: "0", businessCar: "0", businessContractLabor: "0" },
  ...{ businessInsurance: "0", businessProfessional: "0", businessOffice: "0", businessRent: "0", businessSupplies: "0", businessTravel: "0" },
  ...{ businessMeals: "0", businessUtilities: "0", businessOtherExpenses: "0" },
};

const call = async <T,>(server: TestServer, method: string, path: string, body?: unknown) => {
  const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
};

/** Answers every question a person's return still needs as the engine assumes it (no to those it can't), but `unanswered`. */
async function answerTheRest(server: TestServer, taxYear: TaxYear, unanswered: string[] = []): Promise<TaxYear> {
  for (let round = 0; round < 6; round += 1) {
    const people = (await call<Estimate>(server, "GET", `/api/years/${KEY}/estimate`)).result.people;
    let changed = false;
    for (const person of people) {
      const assumed = Object.fromEntries(
        [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, each.question === "saverDistributions" ? "0" : false])].filter(
          ([question]) => !unanswered.includes(question as string),
        ),
      );
      if (Object.keys(assumed).length === 0) continue;
      taxYear = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: person.personId, answers: assumed });
      changed = true;
    }
    if (!changed) break;
  }
  return taxYear;
}

/** Taylor, single in Florida for 2026, with a W-2 and the business: every question answered but those in `unanswered`. */
async function seedSingle(server: TestServer, unanswered: string[]) {
  const taylor = await call<Person>(server, "POST", "/api/people", { name: "Taylor Brandt", relationship: "self", birthDate: "1981-03-03" });
  let taxYear = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: [taylor.id] });
  taxYear = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: taylor.id, province: "FL", residentAllYear: true }] });
  const boxes = { 1: "40000", 2: "3000", 4: "2480", 5: "40000", 6: "580" };
  taxYear = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: taxYear.revision, personId: taylor.id, type: "W2", issuer: "Orchard Systems", boxes });
  taxYear = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: taylor.id, answers: { hasWages: true, hasValidSSN: true, ...BUSINESS } });
  taxYear = await answerTheRest(server, taxYear, unanswered);
  await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: taxYear.revision });
}

/**
 * Alex and Sam, married in Florida and filing jointly for 2026: Alex with a W-2 and no business, Sam with the business,
 * who answered Yes about health insurance premiums paid as a self-employed person.
 */
async function seedCouple(server: TestServer): Promise<{ alex: Person; sam: Person }> {
  const alex = await call<Person>(server, "POST", "/api/people", { name: "Alex Rivera", relationship: "self", birthDate: "1984-02-02" });
  const sam = await call<Person>(server, "POST", "/api/people", { name: "Sam Rivera", relationship: "spouse", birthDate: "1986-06-06" });
  let taxYear = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: [alex.id, sam.id] });
  taxYear = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, {
    revision: taxYear.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: [alex, sam].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })),
  });
  const boxes = { 1: "60000", 2: "6000", 4: "3720", 5: "60000", 6: "870" };
  taxYear = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: taxYear.revision, personId: alex.id, type: "W2", issuer: "Acme", boxes });
  taxYear = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: alex.id, answers: { hasWages: true, hasValidSSN: true, hasSelfEmployment: false } });
  taxYear = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, {
    revision: taxYear.revision,
    personId: sam.id,
    answers: { hasWages: false, hasValidSSN: true, ...BUSINESS, businessRetirementPlan: false, businessHealthInsurance: true },
  });
  taxYear = await answerTheRest(server, taxYear);
  await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: taxYear.revision });
  return { alex, sam };
}

const estimateOf = async (server: TestServer) => call<Estimate>(server, "GET", `/api/years/${KEY}/estimate`);
const storedOf = async (server: TestServer) => Object.values((await estimateOf(server)).input.answers)[0] ?? {};

/** Finish says why the return can't be printed, offers no download, and the forms route refuses it with the same words. */
async function refusedOnFinish(server: TestServer, personId: string, message: string) {
  const before = await screen.findByRole("region", { name: "Before you file" });
  expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(message);
  const forms = screen.getByRole("region", { name: "Your forms" });
  expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
  expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  const response = await server.call("GET", `/api/years/${KEY}/returns/${personId}/forms`, { as: OWNER });
  expect(response.status).toBe(409);
  expect(((await response.json()) as { error: { message: string } }).error.message).toContain(message);
}

describe("self-employed retirement plans and health insurance on the 2026 return", () => {
  for (const [ask, question, message] of [
    [PLAN_ASK, "businessRetirementPlan", PLAN],
    [INSURANCE_ASK, "businessHealthInsurance", INSURANCE],
  ] as const) {
    it(`asks on Deductions of the owner of a business with a profit, and a yes to ${question} is refused on Finish, which prints nothing`, async () => {
      const { server, router } = await renderApp(`/returns/${KEY}/deductions`, { seed: (s) => seedSingle(s, [question]), server: { forms: noForms } });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      // Not answered yet (as on a return saved before the question was asked): the return doesn't print.
      const personId = (await estimateOf(server)).result.people[0]!.personId;
      const unanswered = await server.call("GET", `/api/years/${KEY}/returns/${personId}/forms`, { as: OWNER });
      expect(unanswered.status).toBe(409);
      expect(((await unanswered.json()) as { error: { message: string } }).error.message).toContain(`Not answered yet: ${ask}`);
      // Both are asked: the other one answered No is listed to add too.
      expect(within(add).getByRole("button", { name: `Add ${PLAN_ASK}` })).toBeTruthy();
      expect(within(add).getByRole("button", { name: `Add ${INSURANCE_ASK}` })).toBeTruthy();
      const button = within(add).getByRole("button", { name: `Add ${ask}` });
      expect(button.textContent).toContain(question === "businessRetirementPlan" ? "(Schedule 1, line 16; Pub. 560)" : "with the policy in your name or your business's (Schedule 1, line 17)");
      fireEvent.click(button);
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server)).toMatchObject({ [question]: true }));
      await router.navigate(router.state.location.pathname.replace(/deductions$/, "finish"));
      await refusedOnFinish(server, personId, message);
    });
  }

  it("asks the spouse with the business on a joint return, not the person preparing, and refuses the return in the spouse's words", async () => {
    let couple!: { alex: Person; sam: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seedCouple(s)), server: { forms: noForms } });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    // Alex's Deductions page asks neither: Alex has no business.
    await router.navigate(`/returns/${KEY}/${couple.alex.id}/deductions`);
    await screen.findByRole("region", { name: "Add to your return" });
    expect(screen.queryByRole("button", { name: `Add ${INSURANCE_ASK}` })).toBeNull();
    expect(screen.queryByText(INSURANCE_ASK)).toBeNull();
    expect(screen.queryByText(PLAN_ASK)).toBeNull();
    // Sam's has Sam's Yes on the return, and the other question to add.
    await router.navigate(`/returns/${KEY}/${couple.sam.id}/deductions`);
    await waitFor(() => expect(screen.getByRole("region", { name: "On your return" }).textContent).toContain(INSURANCE_ASK));
    expect(screen.getByRole("region", { name: "On your return" }).textContent).not.toContain(PLAN_ASK);
    expect(within(screen.getByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${PLAN_ASK}` })).toBeTruthy();
    await router.navigate(`/returns/${KEY}/${couple.alex.id}/finish`);
    await refusedOnFinish(server, couple.alex.id, SPOUSE_INSURANCE);
  });

  it("takes the refusal off once the business is off the return, and prints it again", async () => {
    let couple!: { alex: Person; sam: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seedCouple(s)), server: { forms: noForms } });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const taxYear = await call<TaxYear>(server, "GET", `/api/years/${KEY}`);
    await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: couple.sam.id, answers: { hasSelfEmployment: false } });
    await router.navigate(`/returns/${KEY}/${couple.alex.id}/finish`);
    const forms = await screen.findByRole("region", { name: "Your forms" });
    await waitFor(() => expect(within(forms).getByRole("button", { name: /^Download/ })).toBeTruthy());
    expect(screen.queryByRole("region", { name: "Before you file" })).toBeNull();
    expect((await server.call("GET", `/api/years/${KEY}/returns/${couple.alex.id}/forms`, { as: OWNER })).status).toBe(200);
  });
});

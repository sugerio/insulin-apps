import "./setup.ts";
import { screen, waitFor, within, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Arkansas's question about a spouse's active-duty pay on Personal info (R-AR10; SUG-14095, from tax check SUG-13588's
// L2): a separate return (Filing Status 5) of spouses living together, with $2,000 of dependent care benefits and the
// spouse's return not in the year, asks it with its help; a Yes saved on the page is refused on Finish, which prints
// nothing. The real rules and server; people and amounts are fictional.

const ASK = "Did your spouse have active-duty military pay in 2026?";
const REFUSAL = "Your dependent care benefits may be taxed in part in Arkansas";
const { input } = goldenCase("us-2026/ar-married-filing-separately") as { input: EngineInput };

/** No 2026 form is out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

/** The golden case's person preparing, filing separately with their spouse in the profile but not in the year, every answer given but this one. */
async function seed(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const self = input.people.find((person) => person.id === "p1")!;
  const spouse = input.people.find((person) => person.id === "p2")!;
  const sam = await call<Person>("POST", "/api/people", { name: self.name, relationship: "self", birthDate: self.birthDate });
  await call<Person>("POST", "/api/people", { name: spouse.name, relationship: "spouse", birthDate: spouse.birthDate });
  const leo = await call<Person>("POST", "/api/people", { name: "Leo Vega", relationship: "child", birthDate: "2021-02-02" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [sam.id, leo.id] });
  year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [{ personId: sam.id, province: "AR", residentAllYear: true }] });
  for (const slip of input.slips.filter((each) => each.person === "p1")) {
    const boxes = slip.type === "W2" ? { ...slip.boxes, "10": "2000" } : slip.boxes;
    year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: sam.id, type: slip.type, issuer: slip.issuer, boxes });
  }
  const answers = {
    ...input.answers.p1,
    ...{ paidForCare: true, careBenefitsForfeited: "0", careBenefitsCarriedOver: "0", careBenefitsOverPlanOrInWages: false, householdEmployer: false, priorYearCare: false, priorDisallowedCtc: false },
    ...{ livedApartLastSixMonths: false, spouseNonresidentAlien: false, qualifiedOvertime: "0", careSpouseEarned: "30000", separateSpouseBoxes: false, arSpouseItemizes: false },
  };
  year = await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: sam.id, answers });
  const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, careExpenses: "4000", careAccountPaid: "2000", cantCareForSelf: false, releasedToOther: false };
  year = await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: leo.id, answers: child });
  await call("POST", "/api/years/2026-us/slips/confirm", { revision: year.revision });
}

const storedOf = async (server: TestServer) => {
  const estimate = (await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate;
  return Object.values(estimate.input.answers).find((answers) => "arSpouseItemizes" in answers) ?? {};
};

describe("Arkansas's question about a spouse's active-duty pay on Personal info", () => {
  it("is asked with its help, and a Yes saved on the page is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/personal", { seed, server: { forms: noForms } });
    const question = await screen.findByRole("radiogroup", { name: ASK });
    const card = question.parentElement!;
    expect(card.textContent).toContain("Arkansas excludes your dependent care benefits only up to your spouse's earned income, which it counts without active-duty pay (Form AR2441, line 18)");
    expect(await storedOf(server)).not.toHaveProperty("arSpouseActiveDuty");
    fireEvent.click(within(question).getByRole("radio", { name: "Yes" }));
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ arSpouseActiveDuty: true }));
    await router.navigate(router.state.location.pathname.replace(/personal$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").some((item) => (item.textContent ?? "").includes(REFUSAL))).toBe(true);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
  });
});

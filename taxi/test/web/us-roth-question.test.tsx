import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The Roth IRA question on Deductions (incident SUG-8916 D2): asked beside the traditional IRA question, its amount after a
// Yes. A 2025 return saved before it was asked, with a No about a traditional IRA, lists it as still to answer.

const KEY = "2025-us";
const ROTH = "Contributions to a Roth IRA";
const AMOUNT = "Roth IRA contributions for 2025";

/** Alex, single in Florida, with a W-2 and every answer a finished return asked before the Roth IRA question was. */
async function seed(server: TestServer): Promise<Person> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const alex = await call<Person>("POST", "/api/people", { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2025, country: "us", people: [alex.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" } });
  const before = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
    ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false },
    ...{ hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
    ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasItemized: false, canBeClaimed: false },
    ...{ isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
  };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: alex.id, answers: before });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return alex;
}

async function estimateOf(server: TestServer): Promise<Estimate> {
  return (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
}

describe("the Roth IRA question on Deductions", () => {
  it("is still to answer on a return saved with a No about a traditional IRA, and asks the amount once added", async () => {
    let alex!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (alex = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${alex.id}/deductions`);
    const toFinish = await screen.findByText("To finish this step");
    const left = toFinish.closest("[role=status]") as HTMLElement;
    expect(within(left).getByRole("button", { name: ROTH })).toBeTruthy();
    expect(screen.queryByLabelText(AMOUNT)).toBeNull();

    // Added, its card asks the amount; saved, the return has its answer and nothing left to answer.
    fireEvent.click(screen.getByRole("button", { name: `Add ${ROTH}` }));
    const amount = (await screen.findByLabelText(AMOUNT)) as HTMLInputElement;
    fireEvent.change(amount, { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[alex.id]).toMatchObject({ hasIraContribution: false, hasRothContribution: true, rothContribution: "1000" });
      expect(estimate.result.people[0]!.missing).toEqual([]);
    });
  });
});

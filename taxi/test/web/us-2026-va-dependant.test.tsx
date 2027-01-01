import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Virginia's question about a dependant's own Virginia return (SUG-10596, SUG-10104), on Credits: asked where the return
// would give a credit a dependant's claim bars, and not otherwise.

const KEY = "2026-us";
const CLAIMS =
  "Someone claimed as a dependant on your 2026 return, or on your spouse's, claims Virginia's age deduction, an exemption for 65 or older or blind, or the subtraction for Virginia National Guard pay, military basic pay or a federal or state employee's salary (subtraction code 28, 38 or 39) on their own return";

/**
 * Ana in Virginia, single, a head of household with her son of 8. With $32,850 of wages her federal earned income credit
 * is $2,991, whose 20%, $598, is her Virginia earned income credit (over the guideline, no low-income credit); with
 * $80,000 she has neither credit.
 */
async function seedAna(server: TestServer, wages: number): Promise<Person> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const ana = await call<Person>("POST", "/api/people", { name: "Ana Reyes", relationship: "self", birthDate: "1990-04-12" });
  const leo = await call<Person>("POST", "/api/people", { name: "Leo Reyes", relationship: "child", birthDate: "2018-09-09" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [ana.id, leo.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision, maritalStatus: "single", adults: [{ personId: ana.id, province: "VA", residentAllYear: true }],
  });
  const boxes = { 1: String(wages), 2: "900", 4: (wages * 0.062).toFixed(2), 5: String(wages), 6: (wages * 0.0145).toFixed(2), 15: "VA", 16: String(wages), 17: "900" };
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: ana.id, type: "W2", issuer: "Clinic", boxes });
  const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: leo.id, answers: child });
  const answers = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, paidForCare: false, paidHalfOfHome: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
    ...{ registeredPartnerInCommunityState: false, livedInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false, qualifyingChildOfOther: "no" },
    ...{ qualifiedOpportunityFund: false, hasOtherSales: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, wantsPublicBenefit: "yes", publicBenefitEligible: "yes" },
    ...{ hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, priorYearCare: false, priorDisallowedEic: false, priorDisallowedCtc: false },
    ...{ livedInStateAllYear: true, vaSubtractions: false, vaCredits: false, vaOtherStateInterest: "0", va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0" },
  };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: ana.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return ana;
}

interface Estimate {
  input: { answers: Record<string, Record<string, unknown>> };
  result: { people: { personId: string; lines: { id: string; value: string | null }[]; unhandled: string[] }[] };
}

async function estimate(server: TestServer): Promise<Estimate> {
  return (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
}

/** Virginia's credit on Form 760 line 23 for the seeded person. */
async function virginiaCredit(server: TestServer, personId: string): Promise<string | null | undefined> {
  return (await estimate(server)).result.people.find((person) => person.personId === personId)!.lines.find((line) => line.id === "F760.23")?.value;
}

/** The seeded person's Credits page. */
async function openCredits(wages: number) {
  let ana!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void (ana = await seedAna(s, wages)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${ana.id}/credits`);
  return { server, ana };
}

describe("Virginia's question about a dependant's own Virginia return, on Credits", () => {
  it("asks a head of household with the Virginia earned income credit, and a yes takes the credit off", async () => {
    const { server, ana } = await openCredits(32850);
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    expect(await within(toAdd).findByRole("button", { name: `Add ${CLAIMS}` })).toBeTruthy();
    expect(await virginiaCredit(server, ana.id)).toBe("598");
    fireEvent.click(within(toAdd).getByRole("button", { name: `Add ${CLAIMS}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimate(server)).input.answers[ana.id]).toMatchObject({ vaDependantClaims: true }));
    expect(within(await screen.findByRole("region", { name: "On your return" })).getByText(CLAIMS)).toBeTruthy();
    // Both credits are barred, and nothing is refused.
    expect(await virginiaCredit(server, ana.id)).toBe("0");
    expect((await estimate(server)).result.people.find((person) => person.personId === ana.id)!.unhandled).toEqual([]);
  });

  it("doesn't ask where the return has no credit a dependant's claim could bar", async () => {
    const { server, ana } = await openCredits(80000);
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    expect(await within(toAdd).findByRole("button", { name: /^Add Virginia consumer's use tax/ })).toBeTruthy();
    expect(screen.queryByText(CLAIMS)).toBeNull();
    expect(await virginiaCredit(server, ana.id)).toBe("0");
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Virginia's questions about a spouse whose Virginia return Taxi doesn't read (SUG-10581, SUG-10595), on Credits: each
// is asked where its answer can change the return, and not otherwise.

const KEY = "2026-us";
const CLAIMS =
  "Your spouse claims Virginia's age deduction, an exemption for 65 or older or blind, the subtraction for Virginia National Guard pay, military basic pay or a federal or state employee's salary (Schedule ADJ code 28, 38 or 39), or the credit for low-income individuals on their own 2026 return";
const FAMILY = "Your spouse had a loss for 2026 as Virginia counts income, or claims any dependants on their own return";
const CREDIT = "Your spouse claims Virginia's credit for low-income individuals or its earned income credit on their own 2026 return";
const CREDIT_REFUSED =
  "Your spouse claims Virginia's credit for low-income individuals or its earned income credit, which your family can't claim with your age deduction or your exemption for 65 or older or blind; Virginia lets your family take whichever is better, and Taxi doesn't compare the two yet";

/** Who is seeded: Ana, married or single, with her son (below); or Ida, 89, filing separately without her spouse. */
type Who = "married" | "single" | "senior";

/**
 * Ana in Virginia with her son of 8 and $32,850 of wages: a federal earned income credit of $2,991, whose 20% is $598,
 * under the credit for low-income individuals' 2 x $300. Married, she lived apart from her spouse (not in this year) the
 * last 6 months and kept up the home, so she is a head of household (va-eic-hoh-spouse-claims-nothing at $32,850);
 * single, the same return with no spouse. Ida, 89, lives with her spouse (not in this year), files separately and has
 * $40,000 of wages: the full $12,000 age deduction and the $800 exemption (va-age-full-separate-spouse-credit).
 */
async function seedAna(server: TestServer, who: Who): Promise<Person> {
  const married = who !== "single";
  const senior = who === "senior";
  const wages = senior ? 40000 : 32850;
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const ana = await call<Person>("POST", "/api/people", senior ? { name: "Ida Brook", relationship: "self", birthDate: "1937-06-15" } : { name: "Ana Reyes", relationship: "self", birthDate: "1990-04-12" });
  const leo = await call<Person>("POST", "/api/people", { name: "Leo Reyes", relationship: "child", birthDate: "2018-09-09" });
  // Her spouse is in the profile, not in this year: their return isn't prepared here.
  if (married) await call<Person>("POST", "/api/people", { name: "Sam Reyes", relationship: "spouse", birthDate: "1989-11-11" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: senior ? [ana.id] : [ana.id, leo.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision, maritalStatus: married ? "married" : "single", ...(married ? { filingStatus: "separate" } : {}),
    adults: [{ personId: ana.id, province: "VA", residentAllYear: true }],
  });
  const boxes = { 1: String(wages), 2: "900", 4: (wages * 0.062).toFixed(2), 5: String(wages), 6: (wages * 0.0145).toFixed(2), 15: "VA", 16: String(wages), 17: "900" };
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: ana.id, type: "W2", issuer: "Clinic", boxes });
  const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
  if (!senior) year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: leo.id, answers: child });
  const answers = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, paidForCare: false, paidHalfOfHome: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
    ...{ registeredPartnerInCommunityState: false, livedInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false, qualifyingChildOfOther: "no" },
    ...{ qualifiedOpportunityFund: false, hasOtherSales: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, wantsPublicBenefit: "yes", publicBenefitEligible: "yes" },
    ...{ livedInStateAllYear: true, vaSubtractions: false, vaCredits: false, vaOtherStateInterest: "0", va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0" },
    ...(married ? { livedApartLastSixMonths: !senior, spouseNonresidentAlien: false, spouseItemizes: false, partnerNotMarried: false, spouseLivedInCommunityState: false, heldCommunityProperty: false } : {}),
  };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: ana.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return ana;
}

async function storedAnswers(server: TestServer, personId: string): Promise<Record<string, unknown>> {
  const estimate = (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as { input: { answers: Record<string, Record<string, unknown>> } };
  return estimate.input.answers[personId] ?? {};
}

/** The seeded person's Credits page. */
async function openCredits(who: Who) {
  let ana!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void (ana = await seedAna(s, who)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${ana.id}/credits`);
  return { server, ana };
}

describe("Virginia's questions about a spouse whose return Taxi doesn't read, on Credits", () => {
  it("asks a married head of household about the spouse's claims and family where they can change the return, and not about the family once the claims bar the credits", async () => {
    const { server, ana } = await openCredits("married");
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    expect(await within(toAdd).findByRole("button", { name: `Add ${CLAIMS}` })).toBeTruthy();
    expect(within(toAdd).getByRole("button", { name: `Add ${FAMILY}` })).toBeTruthy();
    // No age deduction or exemption for 65 or older or blind: the spouse's credits change nothing.
    expect(screen.queryByRole("button", { name: `Add ${CREDIT}` })).toBeNull();
    // A yes bars both credits, so the family's VAGI can't change them: the question goes.
    fireEvent.click(within(toAdd).getByRole("button", { name: `Add ${CLAIMS}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(await storedAnswers(server, ana.id)).toMatchObject({ vaSpouseClaims: true }));
    // Saving reloads the estimate, and the page draws no form until it is back, so the family's question is missing
    // meanwhile too: wait for the form drawn again, with the claims on the return and the question gone (SUG-11427).
    await waitFor(() => {
      expect(within(screen.getByRole("region", { name: "On your return" })).getByText(CLAIMS)).toBeTruthy();
      expect(screen.queryByRole("button", { name: `Add ${FAMILY}` })).toBeNull();
      expect(screen.queryByText(FAMILY)).toBeNull();
    });
  });

  it("asks a single head of household none of them", async () => {
    await openCredits("single");
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    expect(await within(toAdd).findByRole("button", { name: /^Add Virginia consumer's use tax/ })).toBeTruthy();
    for (const ask of [CLAIMS, FAMILY, CREDIT]) expect(screen.queryByText(ask)).toBeNull();
  });

  it("asks a filer with the full age deduction whether the spouse claims a credit, and refuses the return on a yes", async () => {
    const { server, ana } = await openCredits("senior");
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    expect(await within(toAdd).findByRole("button", { name: `Add ${CREDIT}` })).toBeTruthy();
    // No earned income credit, and over the guideline the low-income credit is barred by her age: nothing else to ask.
    expect(screen.queryByText(CLAIMS)).toBeNull();
    expect(screen.queryByText(FAMILY)).toBeNull();
    fireEvent.click(within(toAdd).getByRole("button", { name: `Add ${CREDIT}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(await storedAnswers(server, ana.id)).toMatchObject({ vaSpouseCredit: true }));
    const estimate = (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as { result: { people: { personId: string; unhandled: string[] }[] } };
    expect(estimate.result.people.find((person) => person.personId === ana.id)!.unhandled).toEqual([CREDIT_REFUSED]);
  });
});

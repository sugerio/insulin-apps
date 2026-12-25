import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The 2026 question on prepaid mortgage insurance on each spouse's Deductions page (SUG-4237, PR #92's review F18): each
// person answers it about their own Forms 1098, on a joint return too (Taxi Lead's card cbe474d0 on SUG-8775). The US
// 2026 isn't open yet, so this file opens it, as us-2026-credits.test.tsx does.

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...new Set([...actual.openYears(country), ...(country === "us" ? [2026] : [])])].sort();
  return { ...actual, openYears, isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year) };
});

const KEY = "2026-us";
const PREPAID = "Does box 5 of your Form 1098 include premiums for periods after 2026?";
const ITEMIZED = "Gifts to charity, or expenses you can itemize";

/**
 * Alex and Sam file jointly. Alex, with $60,000 of wages, itemizes, with a Form 1098 of interest only; Sam, who said No
 * to itemizing, has a Form 1098 with $300 of mortgage insurance premiums in box 5.
 */
async function seedCouple(server: TestServer): Promise<{ alex: Person; sam: Person }> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const alex = await call<Person>("POST", "/api/people", { name: "Alex Rivera", relationship: "self", birthDate: "1984-02-02" });
  const sam = await call<Person>("POST", "/api/people", { name: "Sam Rivera", relationship: "spouse", birthDate: "1986-06-06" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [alex.id, sam.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: [alex, sam].map((person) => ({ personId: person.id, province: "FL", residentAllYear: true })),
  });
  const slips = [
    { personId: alex.id, type: "W2", issuer: "Acme", boxes: { 1: "60000", 2: "6000", 4: "3720", 5: "60000", 6: "870" } },
    { personId: alex.id, type: "F1098", issuer: "Home Lender", boxes: { 1: "8000", 2: "200000" } },
    { personId: sam.id, type: "F1098", issuer: "Other Lender", boxes: { 1: "2000", 2: "50000", 5: "300" } },
  ];
  for (const slip of slips) year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, ...slip });
  // Every other question is answered: a return not worked out that far doesn't read the question at all.
  const none = {
    ...{ hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasOtherIncome: false, hasValidSSN: true, digitalAssets: false, died: "no", hasMarketplace: false },
    ...{ livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, earlierMarriageInCommunityState: false },
  };
  const items = { itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
  const alexs = { ...none, hasWages: true, paidForCare: false, hasItemized: true, ...items, mortgageQualifies: "yes" };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: alex.id, answers: alexs });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: sam.id, answers: { ...none, hasWages: false, hasItemized: false } });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { alex, sam };
}

async function estimateOf(server: TestServer): Promise<Estimate> {
  return (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
}

describe("the prepaid mortgage insurance question on a joint return's Deductions pages", () => {
  it("asks the spouse whose Form 1098 has premiums in box 5, after they said No to itemizing, and not the person preparing", async () => {
    let couple!: { alex: Person; sam: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seedCouple(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));

    // Alex's page doesn't ask it: Alex's own Form 1098 has nothing in box 5.
    await router.navigate(`/returns/${KEY}/${couple.alex.id}/deductions`);
    const alexsReturn = await screen.findByRole("region", { name: "On your return" });
    await within(alexsReturn).findByText(ITEMIZED);
    expect(screen.queryByLabelText(PREPAID)).toBeNull();
    expect(screen.queryByRole("button", { name: PREPAID })).toBeNull();

    // Sam's page says it isn't answered, though Sam's itemized deductions aren't on the return, and goes to them.
    await router.navigate(`/returns/${KEY}/${couple.sam.id}/deductions`);
    const toFinish = await screen.findByText("To finish this step");
    const left = toFinish.closest("[role=status]") as HTMLElement;
    expect(within(left).getByRole("button", { name: PREPAID })).toBeTruthy();
    expect(screen.queryByLabelText(PREPAID)).toBeNull();
    // Added, the group's card asks it, and Sam's No is saved as Sam's.
    fireEvent.click(screen.getByRole("button", { name: `Add ${ITEMIZED}` }));
    const prepaid = (await screen.findByLabelText(PREPAID)) as HTMLSelectElement;
    expect(prepaid.value).toBe("");
    fireEvent.change(prepaid, { target: { value: "no" } });
    // The page's own Save, beside Save and continue (each Form 1098 on the card has one of its own).
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[couple.sam.id]).toMatchObject({ hasItemized: true, mortgageInsurancePrepaid: "no" });
      expect(estimate.input.answers[couple.alex.id]).not.toHaveProperty("mortgageInsurancePrepaid");
      expect(estimate.result.people.flatMap((each) => each.missing.map((item) => item.question))).not.toContain("mortgageInsurancePrepaid");
    });
  });
});

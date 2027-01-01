import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The care credit's questions after incident SUG-8918 (SUG-8922), on the pages that ask them: each spouse's months as a
// full-time student and unable to care for themselves (C4), the number of a qualifying person who isn't a dependent (C1),
// and California's night school. On a 2025 return: the rules are 2026's too.

const KEY = "2025-us";
const STUDENT = "Months of 2025 you were enrolled as a full-time student";
const DISABLED = "Months of 2025 you weren't able to care for yourself";
const REPLACED = "Months of 2025 you were a full-time student or weren't able to care for yourself";
const SSN = "Has a social security number valid for employment";
const NUMBER = "The number the IRS knows them by";
const NIGHT = "Some of your months as a full-time student in 2025 were only at a night school";

const NONE = {
  ...{ hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
  ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
  ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, digitalAssets: false },
  ...{ died: "no", hasMarketplace: false, medicaidWaiverPayments: false, qualifiedOpportunityFund: false, hasOtherSales: false, partnerNotMarried: false },
  ...{ livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, earlierMarriageInCommunityState: false },
};
const CARE = { paidForCare: true, householdEmployer: false, priorYearCare: false, careBenefitsCarriedOver: "0" };
const CHILD = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, cantCareForSelf: false, careExpenses: "4000" };

const caller = (server: TestServer) => async <T,>(method: string, path: string, body: unknown) => {
  const response = await server.call(method, path, { as: OWNER, body });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
};

/** Ari and Bea file jointly in `state`: Ari with $52,000 of wages, Bea with none, and Kip, 1, with $4,000 of care. */
async function seedCouple(server: TestServer, state: string, beaAnswers: Record<string, string | boolean>): Promise<{ ari: Person; bea: Person }> {
  const call = caller(server);
  const ari = await call<Person>("POST", "/api/people", { name: "Ari Lund", relationship: "self", birthDate: "1990-02-02" });
  const bea = await call<Person>("POST", "/api/people", { name: "Bea Lund", relationship: "spouse", birthDate: "1994-03-03" });
  const kip = await call<Person>("POST", "/api/people", { name: "Kip Lund", relationship: "child", birthDate: "2024-05-05" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2025, country: "us", people: [ari.id, bea.id, kip.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: [ari, bea].map((person) => ({ personId: person.id, province: state, residentAllYear: true })),
  });
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: ari.id, type: "W2", issuer: "Harbor Inc", boxes: { 1: "52000", 2: "3500", 4: "3224", 5: "52000", 6: "754", ...(state === "CA" ? { 15: "CA", 16: "52000", 17: "1500" } : {}) } });
  const ca = state === "CA" ? { caCareInCalifornia: true, caPaidRent: false, livedInCaliforniaAllYear: true, caEstimatedPayments: "0" } : {};
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: ari.id, answers: { ...NONE, ...CARE, ...ca, hasWages: true, spouseNeedsCare: false, careStudentMonths: "0", careDisabledMonths: "0" } });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: bea.id, answers: { ...NONE, ...(state === "CA" ? { caPaidRent: false, livedInCaliforniaAllYear: true, caEstimatedPayments: "0" } : {}), hasWages: false, ...beaAnswers } });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: kip.id, answers: CHILD });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { ari, bea };
}

async function estimateOf(server: TestServer): Promise<Estimate> {
  return (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
}

describe("the care credit's questions (incident SUG-8918)", () => {
  it("ask a spouse filing jointly the months as a full-time student and the months unable to care for themselves, apart", async () => {
    let couple!: { ari: Person; bea: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seedCouple(s, "FL", {})) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${couple.bea.id}/personal`);
    // First the months unable to care for themselves, as such a spouse is a qualifying person on line 2; then, with none,
    // the months as a full-time student, for the earned income of lines 4 and 5. Never the question the two replace.
    const disabled = (await screen.findByRole("textbox", { name: DISABLED })) as HTMLInputElement;
    expect(screen.queryByRole("textbox", { name: REPLACED })).toBeNull();
    fireEvent.change(disabled, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const student = (await screen.findByRole("textbox", { name: STUDENT }, { timeout: 5000 })) as HTMLInputElement;
    expect(screen.queryByRole("textbox", { name: REPLACED })).toBeNull();
    fireEvent.change(student, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[couple.bea.id]).toMatchObject({ careStudentMonths: "3", careDisabledMonths: "0" });
      // Fewer than 5 months: no deemed income, so no credit, and nothing refused (C4).
      const ari = estimate.result.people.find((person) => person.personId === couple.ari.id)!;
      expect(ari.unhandled).toEqual([]);
      expect(ari.lines.find((line) => line.id === "S3.2")?.value).toMatch(/^0(\.00)?$/);
    });
  });

  it("ask the number of a parent in care who isn't a dependent, after what makes them a qualifying person", async () => {
    let ruth!: Person;
    let ama!: Person;
    const { server, router } = await renderApp("/returns", {
      seed: async (s) => {
        const call = caller(s);
        ruth = await call<Person>("POST", "/api/people", { name: "Ruth Okafor", relationship: "self", birthDate: "1980-04-04" });
        ama = await call<Person>("POST", "/api/people", { name: "Ama Okafor", relationship: "other_dependant", birthDate: "1950-03-03" });
        let year = await call<TaxYear>("POST", "/api/years", { year: 2025, country: "us", people: [ruth.id, ama.id] });
        year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: ruth.id, province: "FL", residentAllYear: true }] });
        year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: ruth.id, type: "W2", issuer: "Acme", boxes: { 1: "45000", 2: "3500", 4: "2790", 5: "45000", 6: "653" } });
        year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: ruth.id, answers: { ...NONE, ...CARE, hasWages: true, paidHalfOfHome: true } });
        // $8,000 of gross income: not a dependent ($5,200 or more), still a qualifying person (Form 2441, 3a).
        const parent = { relationship: "parent", monthsWithYou: "12", grossIncome: "8000", supportedByYou: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, cantCareForSelf: true, careExpenses: "3000" };
        year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: ama.id, answers: parent });
        await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
      },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${ruth.id}/personal`);
    const card = (await screen.findByRole("heading", { name: "Dependant: Ama Okafor" })).closest<HTMLElement>("[data-slot=card]")!;
    fireEvent.click(within(await within(card).findByRole("radiogroup", { name: SSN })).getByRole("radio", { name: "No" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const number = (await screen.findByRole("combobox", { name: NUMBER }, { timeout: 5000 })) as HTMLSelectElement;
    fireEvent.change(number, { target: { value: "applying" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ hasSSN: false, dependantTin: "applying" });
      // Not a dependent: a Form W-7 sent with this return doesn't count her, so no credit.
      const lines = estimate.result.people[0]!.lines;
      expect(lines.find((line) => line.id === "S3.2")?.value).toMatch(/^0(\.00)?$/);
    });
  });

  it("ask a California spouse with months as a full-time student about a night school, and refuse the California credit on yes", async () => {
    let couple!: { ari: Person; bea: Person };
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (couple = await seedCouple(s, "CA", { careStudentMonths: "7", careDisabledMonths: "0" })) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${couple.bea.id}/credits`);
    // Not answered yet, and a yes/no of Credits: added, it is a yes.
    const left = (await screen.findByText("To finish this step")).closest("[role=status]") as HTMLElement;
    expect(within(left).getByRole("button", { name: NIGHT })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Add ${NIGHT}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[couple.bea.id]).toMatchObject({ caCareNightSchool: true });
      const ari = estimate.result.people.find((person) => person.personId === couple.ari.id)!;
      expect(ari.unhandled.join(" ")).toMatch(/only at a school that isn't a night school/);
    });
  });
});

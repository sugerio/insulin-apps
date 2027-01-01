import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// New York City residence and a separate return's spouse AGI on Personal info (SUG-9143, Fix C of incident SUG-9136):
// the city's questions follow one another as they apply, a count over 366 says so as it is typed, and the spouse's federal
// AGI takes a negative amount (a minus sign, the typographic one too) where another amount on the return doesn't.

const KEY = "2026-us";
const SPOUSE_AGI = "Your spouse's federal adjusted gross income for 2026";
const QUARTERS = "You or your spouse kept or had use of an apartment or other living quarters in New York City at any time in 2026";
const DAYS = "Days you were in New York City in 2026";
const ABODE = "You kept a permanent place of abode in New York City for substantially all of 2026";
const PUBLIC_RETIREMENT = "414(h) retirement contributions from your wages";

/** Ines, married filing separately in Albany, $40,000 of wages, her spouse in the profile and not in this year. */
async function seed(server: TestServer): Promise<Person> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const person = await call<Person>("POST", "/api/people", { name: "Ines Ward", relationship: "self", birthDate: "1991-10-20" });
  await call<Person>("POST", "/api/people", { name: "Theo Ward", relationship: "spouse", birthDate: "1987-03-03" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [{ personId: person.id, province: "NY", residentAllYear: true }],
  });
  const boxes = { 1: "40000", 2: "3000", 4: "2480.00", 5: "40000", 6: "580.00", 15: "NY", 16: "40000", 17: "1700" };
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: "W2", issuer: "Example Works", boxes });
  const answers = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, hasValidSSN: true, livedAbroadPartYear: false },
    ...{ registeredPartnerInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false, qualifiedOpportunityFund: false, hasOtherSales: false },
    ...{ medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, hasForeignAccounts: false, foreignTrust: false, hasOtherInterest: false },
    ...{ livedInStateAllYear: true, nyLocality: "elsewhere", nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, ny529: "0", nyEstimatedPayments: "0", nySalesTax: "0" },
    ...{ livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, partnerNotMarried: false, spouseItemizes: false, separateSpouseBoxes: false },
    ...{ nySpouseTuition: "0", yonkersLivingQuarters: false, spouseNyDependents: "0" },
  };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;

async function open(step: string) {
  let person!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void (person = await seed(s)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${person.id}/${step}`);
  return { server, person };
}

describe("New York City residence and the spouse's AGI on Personal info", () => {
  it("asks the city's questions as they apply, and takes the spouse's AGI as a negative amount", async () => {
    const { server, person } = await open("personal");
    // The spouse's federal AGI, asked whatever her own, typed with a minus sign (a typographic one here).
    const agi = (await screen.findByRole("textbox", { name: SPOUSE_AGI })) as HTMLInputElement;
    expect(agi.inputMode).toBe("text");
    fireEvent.change(agi, { target: { value: "−5,000" } });
    // Living quarters in the city: Yes, then the days, then the abode once there are 184 or more.
    expect(screen.queryByRole("textbox", { name: DAYS })).toBeNull();
    fireEvent.click(within(await screen.findByRole("radiogroup", { name: QUARTERS })).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ spouseNyFederalAgi: "-5000", nycLivingQuarters: true }));
    const days = (await screen.findByRole("textbox", { name: DAYS }, { timeout: 5000 })) as HTMLInputElement;
    expect(screen.queryByRole("radiogroup", { name: ABODE })).toBeNull();
    fireEvent.change(days, { target: { value: "367" } });
    expect(await screen.findByText("Enter a whole number from 0 to 366")).toBeTruthy();
    fireEvent.change(days, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("radiogroup", { name: ABODE }, { timeout: 5000 })).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[person.id]).toMatchObject({ nycDays: "200", nycAbode: true });
      // A New York City resident: the city's tax is on her return (IT-201 line 58 holds lines 54 and 55).
      expect(Number(estimate.result.people[0]!.lines.find((line) => line.id === "IT201.58")?.value)).toBeGreaterThan(0);
    });
  });

  it("refuses a negative amount for any other answer", async () => {
    const { server, person } = await open("income");
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    fireEvent.click(await within(toAdd).findByRole("button", { name: `Add ${PUBLIC_RETIREMENT}` }));
    const field = (await screen.findByRole("textbox", { name: PUBLIC_RETIREMENT })) as HTMLInputElement;
    expect(field.inputMode).toBe("decimal");
    fireEvent.change(field, { target: { value: "-5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    expect(await screen.findByText("Enter an amount like 1234.56")).toBeTruthy();
    expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nyPublicRetirement: "0" });
  });
});

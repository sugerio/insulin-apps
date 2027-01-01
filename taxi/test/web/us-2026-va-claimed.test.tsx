import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Virginia bars its credit for low-income individuals and its earned income credit only for someone who is claimed as
// a dependent on another's return, not someone who only can be (SUG-10619, SUG-10620): Personal info asks whether they
// are where the answer changes Virginia's credit, and not otherwise.

const KEY = "2026-us";
const CLAIMED = "Someone claims you as a dependent on their 2026 return";

/**
 * Rowan in Virginia, single, 21, whom her parents can claim. With $15,000 of wages her Virginia tax is $136 and her
 * family is under the guideline, so the credit for low-income individuals is at stake; with $11,000 she has no tax.
 */
async function seedRowan(server: TestServer, wages: number): Promise<Person> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const rowan = await call<Person>("POST", "/api/people", { name: "Rowan Ellery", relationship: "self", birthDate: "2005-05-05" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [rowan.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision, maritalStatus: "single", adults: [{ personId: rowan.id, province: "VA", residentAllYear: true }],
  });
  const boxes = { 1: String(wages), 2: "600", 4: (wages * 0.062).toFixed(2), 5: String(wages), 6: (wages * 0.0145).toFixed(2), 15: "VA", 16: String(wages), 17: "400" };
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: rowan.id, type: "W2", issuer: "Harbor Books", boxes });
  const answers = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: true, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
    ...{ registeredPartnerInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false },
    ...{ qualifiedOpportunityFund: false, hasOtherSales: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false },
    ...{ hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false },
    ...{ livedInStateAllYear: true, vaSubtractions: false, vaCredits: false, va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0" },
  };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: rowan.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return rowan;
}

interface Estimate {
  input: { answers: Record<string, Record<string, unknown>> };
  result: { people: { personId: string; lines: { id: string; value: string | null }[]; unhandled: string[] }[] };
}

async function estimate(server: TestServer): Promise<Estimate> {
  return (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
}

/** A line of the seeded person's estimate. */
async function lineOf(server: TestServer, personId: string, id: string): Promise<string | null | undefined> {
  return (await estimate(server)).result.people.find((person) => person.personId === personId)!.lines.find((line) => line.id === id)?.value;
}

/** The seeded person's Personal info. */
async function openPersonal(wages: number) {
  let rowan!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void (rowan = await seedRowan(s, wages)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${rowan.id}/personal`);
  expect(await screen.findByRole("heading", { name: "Personal info" })).toBeTruthy();
  return { server, rowan };
}

describe("Virginia's question whether someone who can be claimed is claimed, on Personal info", () => {
  it("asks a filer under the guideline with Virginia tax, with Virginia's credits in its help, and a no gives her the credit for low-income individuals", async () => {
    const { server, rowan } = await openPersonal(15000);
    const group = await screen.findByRole("radiogroup", { name: CLAIMED });
    expect(screen.getByText(/^They list you as a dependent on their return; that they could isn't enough\./).textContent).toContain(
      "On a Virginia return, you can't claim the credit for low-income individuals or the earned income credit either (Schedule ADJ, lines 13 and 16b).",
    );
    // Unanswered, Virginia's credit waits for it.
    expect(await lineOf(server, rowan.id, "F760.23")).toBeNull();
    fireEvent.click(within(group).getByRole("radio", { name: "No" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimate(server)).input.answers[rowan.id]).toMatchObject({ claimedAsDependent: false }));
    // Line 23 (Schedule ADJ line 17): the smaller of $300 and her $136 of tax; her refund is $400.
    expect(await lineOf(server, rowan.id, "F760.23")).toBe("136");
    expect(await lineOf(server, rowan.id, "F760.36")).toBe("400");
    expect((await estimate(server)).result.people.find((person) => person.personId === rowan.id)!.unhandled).toEqual([]);
  });

  it("doesn't ask a filer with no Virginia tax and no earned income credit", async () => {
    const { server, rowan } = await openPersonal(11000);
    expect(await screen.findByRole("radiogroup", { name: "Someone can claim you as a dependent" })).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: CLAIMED })).toBeNull();
    expect(await lineOf(server, rowan.id, "F760.23")).toBe("0");
    expect(await lineOf(server, rowan.id, "F760.36")).toBe("400");
  });
});

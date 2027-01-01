import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { ORIGIN, OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, renderApp } from "./support.tsx";

// New York's line 29 on Income (SUG-9141, Fix B of incident SUG-9136): the person's own qualifying part is asked as a
// figure, and what they received as a beneficiary (Form 1099-R, code 4) is a card the return puts on itself, with the
// decedent's 59½ as a choice, the qualifying part it asks for, and the share and the decedent's own exclusion only once
// they can change line 29.

const KEY = "2026-us";
type Answers = Record<string, string | boolean>;

async function call<T>(server: TestServer, method: string, path: string, body?: unknown): Promise<T> {
  const response = await server.call(method, path, { as: OWNER, body });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
}

/** Every answer a finished 2026 return of a single New Yorker outside New York City asks, with a pension and an IRA. */
const NEW_YORK: Answers = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false },
  ...{ hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: true, iraBasis: false, hasPension: true, indirectRollover: false, earlyException: false },
  ...{ hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false },
  ...{ foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false },
  ...{ livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false },
  ...{ earlierMarriageInCommunityState: false, hasValidSSN: true, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", paidForCare: false },
  ...{ livedInStateAllYear: true, nyLocality: "elsewhere", nycLivingQuarters: false, yonkersLivingQuarters: false, nySalesTax: "0", nyEstimatedPayments: "0", nyPublicRetirement: "0", nyOtherAdditions: false },
  ...{ nyOtherSubtractions: false, nyGovernmentPension: "0", ny529: "0", nyRealPropertyCredit: false, nyTuitionPaid: false },
};

/** Rhea, 62, single in New York: $30,000 of wages, her own $14,000 pension and $6,000 from an IRA she inherited (code 4). */
async function seed(server: TestServer): Promise<Person> {
  const person = await call<Person>(server, "POST", "/api/people", { name: "Rhea Stone", relationship: "self", birthDate: "1964-01-10" });
  let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "NY", residentAllYear: true }] });
  const slips = [
    { type: "W2", issuer: "Capital Co", boxes: { 1: "30000", 2: "2500", 4: "1860", 5: "30000", 6: "435", 15: "NY", 16: "30000", 17: "1200" } },
    { type: "R", issuer: "Harbor Pension Plan", boxes: { 1: "14000", "2A": "14000", 4: "1400", "7A": "7" } },
    { type: "RIRA", issuer: "Fund IRA", boxes: { 1: "6000", "2A": "6000", 4: "600", "7A": "4" } },
  ];
  for (const slip of slips) year = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, ...slip });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers: NEW_YORK });
  await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

function recordSaves() {
  const send = globalThis.fetch;
  const sent: Record<string, string | boolean | null>[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    if (init.method === "PUT" && url.pathname === `/api/years/${KEY}/answers`) sent.push((JSON.parse(String(init.body)) as { answers: Record<string, string | boolean | null> }).answers);
    return send(input, init);
  });
  return { sent, last: () => sent.at(-1)! };
}

const OWN = "Of your own pensions, annuities and IRA distributions, the taxable part that qualifies for New York's pension exclusion";
const CARD = "Pension or IRA income you received as a beneficiary (Form 1099-R, code 4)";
const WHEN = "When the person whose pension or IRA you received as a beneficiary turned 59½, or would have";
const QUALIFYING = "Of what you received as their beneficiary, the taxable part that qualifies for New York's pension exclusion";
const SHARE = "Your share of the pensions, annuities and IRAs they left to all their beneficiaries";
const THEIRS = "Pension exclusion they took on their own 2026 New York return";

describe("New York's pension exclusion on Income", () => {
  it("asks the qualifying part, and the beneficiary's card with its share only once it can change line 29", async () => {
    let person!: Person;
    let server!: TestServer;
    const rendered = await renderApp("/returns", { seed: async (s) => void ((server = s), (person = await seed(s))) });
    await waitFor(() => expect(rendered.router.state.location.pathname).toBe("/returns"));
    await rendered.router.navigate(`/returns/${KEY}/${person.id}/income`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });

    // Her own qualifying part, a figure with nothing to add or remove; the beneficiary's card, put on by the 1099-R.
    expect(within(onReturn).getByRole("heading", { name: OWN })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Remove ${OWN}` })).toBeNull();
    expect(within(onReturn).getByRole("heading", { name: CARD })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Remove ${CARD}` })).toBeNull();
    // The decedent's 59½ decides what else is asked: no qualifying part until it is made. The share shows while line 29
    // can't be worked out yet (as every part asked by a line), and goes once it can't change line 29.
    expect(screen.getByLabelText(WHEN)).toBeTruthy();
    expect(screen.queryByLabelText(QUALIFYING)).toBeNull();
    fireEvent.change(screen.getByLabelText(WHEN), { target: { value: "after" } });
    expect(screen.queryByLabelText(QUALIFYING)).toBeNull();
    expect(screen.queryByLabelText(SHARE)).toBeNull();
    expect(screen.queryByLabelText(THEIRS)).toBeNull();
    fireEvent.change(screen.getByLabelText(WHEN), { target: { value: "before" } });
    expect(screen.getByLabelText(QUALIFYING)).toBeTruthy();
    // None of it qualifies: the share can't change line 29, so it isn't asked.
    fireEvent.change(screen.getByLabelText(QUALIFYING), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText(OWN), { target: { value: "14000" } });
    expect(screen.queryByLabelText(SHARE)).toBeNull();
    fireEvent.change(screen.getByLabelText(QUALIFYING), { target: { value: "6000" } });
    expect(screen.getByLabelText(SHARE)).toBeTruthy();
    expect(screen.getByLabelText(THEIRS)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(SHARE), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText(THEIRS), { target: { value: "0" } });

    const saves = recordSaves();
    await clickWhenEnabled(() => screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(rendered.router.state.location.pathname).toMatch(/\/deductions$/));
    expect(saves.last()).toMatchObject({ nyPensionQualifying: "14000", nyDecedent59: "before", nyInheritedQualifying: "6000", nyBeneficiaryShare: "25", nyDecedentExclusion: "0" });
    expect(saves.last()).not.toHaveProperty("nyDecedentAfter59");
    // IT-201-I's example: her own $14,000 and her $5,000 share of the decedent's $20,000.
    const estimate = await call<Estimate>(server, "GET", `/api/years/${KEY}/estimate`);
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect(estimate.result.people[0]!.lines.find((line) => line.id === "IT201.33")!.value).toBe("31000");
  });
});

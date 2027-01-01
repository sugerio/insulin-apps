import "./setup.ts";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { ANY_CAUTION, cautionOf } from "../support/state-caution.ts";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The caution on California's and New York's returns on Finish (SUG-8457): once for the agency, after how to file its
// state's return, on a return that files it, alone or joint, and on no other return. These are 2025 returns, the only US
// year that prints these forms: on a 2026 return Finish says nothing of filing a state's return until its forms are out
// (state-notes-not-out.test.tsx, which checks it for Virginia's, Ohio's and Pennsylvania's 2026 returns, SUG-10757), and
// 2026's entries carry the same caution, and Virginia's, Ohio's and Pennsylvania's theirs
// (test/engine/state-caution.test.ts).

const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
  ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false },
  ...{ died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
  ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
};

/** Each state's answers, the person preparing's (`first`) with those its return asks only of them. */
function stateAnswers(state: string, first: boolean): Record<string, string | boolean> {
  if (state === "CA") return { livedInCaliforniaAllYear: true, caPaidRent: false, caEstimatedPayments: "0", ...(first ? { caFullYearCoverage: true, caUseTax: "0" } : {}) };
  if (state === "NY") {
    return { livedInNewYorkAllYear: true, nyLocality: "nyc", yonkersLivingQuarters: false, nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, ny529: "0", nyEstimatedPayments: "0", nyTuitionPaid: false, ...(first ? { nySalesTax: "0" } : {}) };
  }
  return {};
}

/** A W-2's state boxes for a resident of `state`: California's or New York's (New York City's too), else none. */
function stateBoxes(state: string, wages: string): Record<string, string> {
  if (state === "CA") return { 15: "CA", 16: wages, 17: "1500" };
  if (state === "NY") return { 15: "NY", 16: wages, 17: "1500", 18: wages, 19: "600", 20: "NYC" };
  return {};
}

async function call<T>(server: TestServer, method: string, path: string, body?: object): Promise<T> {
  const response = await server.call(method, path, body ? { body } : {});
  const answer = await response.json();
  expect(response.status, JSON.stringify(answer)).toBeLessThan(300);
  return answer as T;
}

/** Jordan Lee alone, or Jordan and Casey Lee filing jointly, both in `state`, each with a W-2: a finished 2025 US return. */
async function finishedUs(server: TestServer, state: string, joint: boolean): Promise<Person> {
  const add = (name: string, relationship: string, birthDate: string) => call<Person>(server, "POST", "/api/people", { name, relationship, birthDate });
  const jordan = await add("Jordan Lee", "self", "1985-05-05");
  const adults = joint ? [jordan, await add("Casey Lee", "spouse", "1987-07-07")] : [jordan];
  let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2025, country: "us", people: adults.map((each) => each.id) });
  year = await call<TaxYear>(server, "PUT", "/api/years/2025-us/personal-info", {
    revision: year.revision,
    maritalStatus: joint ? "married" : "single",
    ...(joint ? { filingStatus: "joint" } : {}),
    adults: adults.map((each) => ({ personId: each.id, province: state, residentAllYear: true })),
  });
  for (const [index, each] of adults.entries()) {
    const wages = index ? "30000" : "45000";
    const boxes = { 1: wages, 2: "3500", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), ...stateBoxes(state, wages) };
    year = await call<TaxYear>(server, "POST", "/api/years/2025-us/slips", { revision: year.revision, personId: each.id, type: "W2", issuer: index ? "Globex" : "Acme Tools", boxes });
    year = await call<TaxYear>(server, "PUT", "/api/years/2025-us/answers", { revision: year.revision, personId: each.id, answers: { ...ANSWERS, ...stateAnswers(state, index === 0) } });
  }
  year = await call<TaxYear>(server, "POST", "/api/years/2025-us/slips/confirm", { revision: year.revision });
  expect(year.returns[0]!.steps.finish).toBe("done");
  return jordan;
}

/** Jordan Lee alone in Ontario with a T4, every question as the estimate assumes it: a finished 2025 Canadian return. */
async function finishedCanadian(server: TestServer): Promise<Person> {
  const jordan = await call<Person>(server, "POST", "/api/people", { name: "Jordan Lee", relationship: "self", birthDate: "1985-05-05" });
  let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2025, country: "ca", people: [jordan.id] });
  year = await call<TaxYear>(server, "PUT", "/api/years/2025-ca/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ON", residentAllYear: true }] });
  year = await call<TaxYear>(server, "POST", "/api/years/2025-ca/slips", { revision: year.revision, personId: jordan.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } });
  const estimate = await call<Estimate>(server, "GET", "/api/years/2025-ca/estimate");
  const answers = Object.fromEntries(estimate.result.people[0]!.estimates.map((item) => [item.question, item.assumed]));
  year = await call<TaxYear>(server, "PUT", "/api/years/2025-ca/answers", { revision: year.revision, personId: jordan.id, answers });
  year = await call<TaxYear>(server, "POST", "/api/years/2025-ca/slips/confirm", { revision: year.revision });
  expect(year.returns[0]!.steps.finish).toBe("done");
  return jordan;
}

/** Finish's "Your forms" for the finished return `seed` makes, as one string with single spaces. */
async function yourForms(key: string, seed: (server: TestServer) => Promise<Person>): Promise<string> {
  let jordan!: Person;
  const { router } = await renderApp("/returns", { seed: async (s) => void (jordan = await seed(s)) });
  await screen.findByRole("heading", { name: `2025 ${key.endsWith("-us") ? "US" : "Canadian"} tax year` });
  await router.navigate(`/returns/${key}/${jordan.id}/finish`);
  const forms = await screen.findByRole("region", { name: "Your forms" });
  return (forms.textContent ?? "").replace(/\s+/g, " ");
}

const count = (text: string, part: string) => text.split(part).length - 1;
const FINISH = { CA: "After them comes California's Form 540", NY: "After them comes New York's Form IT-201" } as const;

describe("Finish's caution on California's and New York's returns", () => {
  for (const state of ["CA", "NY"] as const) {
    const other = state === "CA" ? "NY" : "CA";
    for (const joint of [false, true]) {
      it(`says it once for ${state}'s agency, after how to file its return, ${joint ? "on a joint return with both spouses in the state" : "for a resident alone"}`, async () => {
        const text = await yourForms("2025-us", (server) => finishedUs(server, state, joint));
        expect(count(text, cautionOf(state))).toBe(1);
        expect(count(text, ANY_CAUTION)).toBe(1);
        expect(text).not.toContain(cautionOf(other));
        // After the state's own text, so what Finish says of Form 1040 doesn't say it.
        expect(text.indexOf(cautionOf(state))).toBeGreaterThan(text.indexOf(FINISH[state]));
        expect(text.indexOf(FINISH[state])).toBeGreaterThan(text.indexOf("Form 1040 and the schedules and forms your return uses"));
      });
    }
  }

  it("says it on no federal-only return (Texas)", async () => {
    const text = await yourForms("2025-us", (server) => finishedUs(server, "TX", false));
    expect(text).toContain("Form 1040 and the schedules and forms your return uses");
    expect(count(text, ANY_CAUTION)).toBe(0);
  });

  it("says it on no Canadian return", async () => {
    const text = await yourForms("2025-ca", finishedCanadian);
    expect(text).toContain("The CRA's T1");
    expect(count(text, "hasn't confirmed whether")).toBe(0);
  });
});

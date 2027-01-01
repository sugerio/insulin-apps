import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Finish for a 2026 US return names the forms new in 2026 that aren't out yet with the year before's, each under its
// agency (SUG-10546): Schedule 3-A (Form 1040), the IRS's one form this return uses that isn't out (SUG-8864), for a
// refundable credit (its line 2 over 0). Form
// IT-225, for the tips subtraction (Form IT-201, line 31), was named among New York's until 2026's New York folder
// printed it (SUG-9200): only Form IT-201 is named there now. The real rules and the real year gate: nothing here is
// mocked. The person, the employer and the amounts are fictional.

/** Answers to every question a single New York server's return asks, as us-2026/ny-tips-server gives them. */
const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: true, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
  ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
  ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasItemized: false, hasOtherIncome: false, qualifiedOvertime: "0", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, paidForCare: false },
  ...{ livedInStateAllYear: true, nyLocality: "elsewhere", nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, ny529: "0", nyEstimatedPayments: "0" },
  ...{ nySalesTax: "0", nyGovernmentPension: "0", nyRealPropertyCredit: false, registeredPartnerInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false },
  ...{ qualifiedOpportunityFund: false, hasOtherSales: false, hasRothContribution: false, hasSaverContributions: false, medicaidWaiverPayments: false, unreportedTips: "no" },
};

/** Noor Alvarez, single in New York outside New York City, a server with $14,000 of wages and $4,000 of them tips. */
async function seed(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const noor = await call<Person>("POST", "/api/people", { name: "Noor Alvarez", relationship: "self", birthDate: "1994-06-06" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [noor.id] });
  year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: noor.id, province: "NY", residentAllYear: true }] });
  const boxes = { 1: "14000", 2: "0", 4: "868", 5: "14000", 6: "203", 7: "4000", 15: "NY", 16: "14000", 17: "150", "12TP": "4000" };
  year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: noor.id, type: "W2", issuer: "Lakeside Diner", boxes });
  // With the earned income credit of someone without a qualifying child, and Schedule 3-A's two questions answered Yes.
  const credit = { qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes", priorDisallowedEic: false };
  await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: noor.id, answers: { ...ANSWERS, ...credit, qualifiedTips: "4000" } });
  // The return has a federal public benefit (Schedule 3-A, line 6) and New York's tips subtraction (IT-201, line 31).
  const estimate = (await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate;
  const evaluation = new Evaluation(rulesFor("us", 2026)!, estimate.input);
  expect(Number(evaluation.line(noor.id, "S3A.6").value)).toBeGreaterThan(0);
  expect(evaluation.line(noor.id, "IT201.31").value?.toString()).toBe("4000");
}

describe("Finish for a 2026 US return with forms new in 2026", () => {
  it("names Schedule 3-A among the IRS's forms not out yet, and among New York's only Form IT-201, now that Form IT-225 prints", async () => {
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    // A New York return isn't ready to file while Form IT-201 isn't out, though it needs none of IT-196, IT-213, IT-215,
    // IT-216, IT-270, IT-272 or IT-1099-R, and New York's forms that are out print (SUG-9200).
    expect(forms.textContent).toContain("Not ready to file yet.");
    expect(forms.textContent).toContain("The download has the forms that are out, filled in, and a worksheet");
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    // The IRS's 2026 Form 1040 and the schedules this return uses are out and print (SUG-8864): Schedule 3-A alone isn't.
    const irs = within(notOut).getByText(/^IRS:/).textContent!;
    expect(irs).toBe("IRS: Schedule 3-A (Form 1040), Federal Public Benefit");
    const newYork = within(notOut).getByText(/^New York State Department of Taxation and Finance:/).textContent!;
    expect(newYork.split(": ").slice(1).join(": ").split("; ")).toEqual(["Form IT-201, Resident Income Tax Return (New York State)"]);
    // Each form is named once.
    for (const text of [irs, newYork]) {
      const named = text.split(": ").slice(1).join(": ").split("; ");
      expect(new Set(named).size, text).toBe(named.length);
    }
  });
});

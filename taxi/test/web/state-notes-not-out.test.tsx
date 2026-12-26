import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Finish for a 2026 Virginia return while a form of its year isn't out yet (SUG-10200): it says what Taxi leaves out of
// Virginia's return, which can make its amounts too high, and none of its filing steps; once every form is out, it says
// both, as before. The United States' 2026 is opened for this test only; with `formsOut.all`, no form is listed as not
// out, and 2025's Form 1040 and a blank Form 760 stand in for the forms that are.

const formsOut = vi.hoisted(() => ({ all: false }));

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...new Set([...actual.openYears(country), ...(country === "us" ? [2026] : [])])].sort();
  const f1040 = actual.rulesFor("us", 2025)!.forms.get("F1040")!;
  const f760 = { ...f1040, id: "F760", title: "Form 760, Virginia Resident Income Tax Return", url: "https://forms.example.test/760-2026.pdf", pages: 1, fields: [], dependants: undefined, slips: undefined };
  const allOut = { ...actual.rulesFor("us", 2026)!, formsNotOut: [], forms: new Map([["F1040", f1040], ["F760", f760]]) };
  return {
    ...actual,
    openYears,
    isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year),
    rulesFor: (country: "ca" | "us", year: number) => (country === "us" && year === 2026 && formsOut.all ? allOut : actual.rulesFor(country, year)),
  };
});

afterEach(() => {
  formsOut.all = false;
});

/** What Finish has said of Virginia's return since #123: how to file it, then what Taxi leaves out of it. */
const FILING =
  "After them comes Virginia's Form 760 with Schedule ADJ and Virginia Schedule A when you have them: sign it and mail it to the Virginia Department of Taxation apart from the federal return (the worksheet gives the address).";
const DISCLOSURES =
  "Taxi doesn't claim some of Virginia's deductions (such as foster care, long-term health care premiums, ABLEnow contributions or the $500 eligible educator deduction), or subtract income from U.S. obligations other than the interest in box 3 of your Forms 1099-INT, so your Virginia tax may be lower; and a couple filing a joint federal return may file separate Virginia returns, which can cost less, though Taxi prepares a joint one. The worksheet says more.";

const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
  ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasOtherSales: false },
  ...{ died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
  ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0" },
  ...{ livedInStateAllYear: true, vaOtherStateInterest: "0", vaSubtractions: false, va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0", vaCredits: false },
};

/** Chris and Riya Patel, married filing jointly in Virginia, each with a W-2: a finished 2026 joint Virginia return. */
async function seed(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const chris = await call<Person>("POST", "/api/people", { name: "Chris Patel", relationship: "self", birthDate: "1986-01-01" });
  const riya = await call<Person>("POST", "/api/people", { name: "Riya Patel", relationship: "spouse", birthDate: "1988-02-02" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [chris.id, riya.id] });
  year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", {
    revision: year.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: [chris, riya].map((each) => ({ personId: each.id, province: "VA", residentAllYear: true })),
  });
  for (const [each, wages, issuer] of [[chris, "90000", "Northwind"], [riya, "30000", "Contoso"]] as const) {
    const boxes = { 1: wages, 2: "5000", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), 15: "VA", 16: wages, 17: "2000" };
    year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: each.id, type: "W2", issuer, boxes });
    year = await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: each.id, answers: ANSWERS });
  }
  year = await call<TaxYear>("POST", "/api/years/2026-us/slips/confirm", { revision: year.revision });
  expect(year.returns[0]!.steps.finish).toBe("done");
}

describe("Finish for a 2026 Virginia return", () => {
  it("says what Taxi leaves out of Virginia's return while a form isn't out, and none of its filing steps", async () => {
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(within(forms).getByRole("list", { name: "Forms not out yet" })).getByText(/^Virginia Department of Taxation:/).textContent).toContain("Form 760");
    expect(within(forms).getByText(DISCLOSURES)).toBeTruthy();
    expect(forms.textContent).not.toContain(FILING);
    expect(forms.textContent).not.toMatch(/mail it to|sign Form 1040/);
  });

  it("says how to file Virginia's return, then what Taxi leaves out of it, once every form is out, as before", async () => {
    formsOut.all = true;
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("list", { name: "Forms not out yet" })).toBeNull();
    expect(forms.textContent).toContain(`${FILING} ${DISCLOSURES}`);
    expect(forms.textContent?.split(DISCLOSURES)).toHaveLength(2);
  });
});

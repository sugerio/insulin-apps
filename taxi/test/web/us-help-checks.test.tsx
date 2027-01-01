import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The checks of incident SUG-8967's Fix A (SUG-8968) in the browser, on a 2026 US return: tips not reported to an
// employer, qualified dividends over the ordinary ones and social security repaid over the benefits are each said on
// Finish and keep the forms from printing. The United States' 2026 isn't open yet, so this file opens it, the only
// thing mocked: the rules are 2026's, which extend 2025's. People, employers and amounts are fictional.

const YEAR = 2026;

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  // vi.mock is hoisted above YEAR, so the year is written here too.
  const open = (country: "us" | "ca", year: number) => actual.isOpen(country, year) || (country === "us" && year === 2026);
  return { ...actual, isOpen: open, openYears: (country: "us" | "ca") => [...new Set([...actual.openYears(country), ...(country === "us" ? [2026] : [])])].sort((a, b) => a - b) };
});

/** Every question answered No, as a return with nothing out of the ordinary answers it. */
const NONE = {
  hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false,
  hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false,
  hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true, died: "no",
  digitalAssets: false, hasMarketplace: false, spouseItemizes: false, paidForCare: false, livedInCommunityState: false, spouseLivedInCommunityState: false,
  heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false,
};

/** A single filer's US 2026 year in Florida with a W-2 (its $5,000 of reported tips in box 7 and in box 12, code TP), more slips, and every question answered as `answers` says. */
async function seedYear(server: TestServer, answers: Record<string, string | boolean>, slips: { type: string; issuer: string; boxes: Record<string, string> }[] = []): Promise<Person> {
  const call = async (method: string, path: string, body: object) => {
    const response = await server.call(method, path, { body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as TaxYear;
  };
  const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1960-03-03" } })).json()) as Person;
  let year = await call("POST", "/api/years", { year: YEAR, country: "us", people: [alex.id] });
  year = await call("PUT", `/api/years/${YEAR}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
  for (const slip of [{ type: "W2", issuer: "Corner Diner", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580", 7: "5000", "12TP": "5000" } }, ...slips]) {
    year = await call("POST", `/api/years/${YEAR}/slips`, { revision: year.revision, personId: alex.id, ...slip });
  }
  year = await call("PUT", `/api/years/${YEAR}/answers`, { revision: year.revision, personId: alex.id, answers: { ...NONE, ...answers } });
  await call("POST", `/api/years/${YEAR}/slips/confirm`, { revision: year.revision });
  return alex;
}

/** Finish for Alex's 2026 return: what it says before filing, and its forms. */
async function finishOf(answers: Record<string, string | boolean>, slips?: Parameters<typeof seedYear>[2]) {
  let alex: Person | undefined;
  const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seedYear(s, answers, slips)) });
  await screen.findByText(`United States. File by April 15, ${YEAR + 1}.`);
  await router.navigate(`/returns/${YEAR}/${alex!.id}/finish`);
  const forms = await screen.findByRole("region", { name: "Your forms" });
  const download = () => within(forms).queryByRole("button", { name: "Download the forms (PDF)" });
  const before = screen.queryByRole("region", { name: "Before you file" });
  return { forms, download, before: before?.textContent ?? "" };
}

describe("the 2026 US checks of SUG-8968 on Finish", () => {
  const tips = { hasTipsOrOvertime: true, qualifiedTips: "5000", qualifiedOvertime: "0" };
  const refusals: [string, Record<string, string | boolean>, Parameters<typeof seedYear>[2], RegExp][] = [
    ["tips not reported to the employer", { ...tips, unreportedTips: "yes" }, [], /Tips you didn't report to your employer are income on Form 1040, line 1c.*Form 4137, which this app doesn't prepare yet/],
    ["qualified dividends over the ordinary ones", { hasDividends: true }, [{ type: "DIV", issuer: "Index Fund", boxes: { "1A": "400", "1B": "500" } }], /The qualified dividends on your Forms 1099-DIV \(box 1b\) are more than their ordinary dividends \(box 1a\)/],
    ["social security repaid over the benefits", { hasSocialSecurity: true }, [{ type: "SSA", issuer: "Social Security Administration", boxes: { 3: "2000", 4: "3000", 5: "1000" } }], /The benefits you repaid in 2026 \(box 4 of your Forms SSA-1099\) are more than the benefits paid to you \(box 3\)/],
  ];
  for (const [what, answers, slips, message] of refusals) {
    it(`says it doesn't work out ${what}, and doesn't print`, async () => {
      const { forms, download, before } = await finishOf(answers, slips);
      expect(before).toMatch(message);
      expect(download()).toBeNull();
      expect(forms.textContent).toMatch(/Finish the items under Before you file, above, to download them/);
    });
  }

  it("says nothing of tips when they were all reported", async () => {
    const { before } = await finishOf({ ...tips, unreportedTips: "no" });
    expect(before).not.toMatch(/Form 4137/);
  });
});

describe("the 2026 US property tax asks on Deductions", () => {
  it("ask for property taxes paid to a U.S. state, territory or local government, and say which ones count", async () => {
    const items = { itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    let alex: Person | undefined;
    const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seedYear(s, { hasItemized: true, ...items })) });
    await screen.findByText(`United States. File by April 15, ${YEAR + 1}.`);
    await router.navigate(`/returns/${YEAR}/${alex!.id}/deductions`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(within(onReturn).getByLabelText("Real estate taxes paid to a U.S. state, territory or local government")).toBeTruthy();
    expect(within(onReturn).getByLabelText("Personal property taxes paid to a U.S. state, territory or local government")).toBeTruthy();
    const where = "a U.S. state, the District of Columbia, a U.S. territory such as Puerto Rico or Guam, or a local government in one of them";
    expect(within(onReturn).getByText((_, node) => node?.textContent?.startsWith(`Property tax you paid in ${YEAR} on your home or land, yourself or through your lender (box 10 of a Form 1098 often shows it), to ${where}.`) === true && node.children.length === 0)).toBeTruthy();
  });
});

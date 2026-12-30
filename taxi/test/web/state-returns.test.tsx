import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Several state returns for one person in the browser (SUG-12311): Finish lists each with its own balance, form and
// what Taxi leaves out of it. The test states of test/fixtures/state-machinery/ are in the 2026 rules by real states'
// codes, so Personal info takes them: Wren, a resident's return that takes another state's wages, as Wyoming (a state with
// no income tax return, so no rules folder of its own), and Yarrow, which prepares a nonresident's return too, as Idaho
// (one with no folder yet, that taxes a nonresident's wages). The person, the employer and the amounts are fictional.

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const { testStateRules } = await import("../support/state-machinery.ts");
  const withStates = testStateRules({ WW: "WY", YY: "ID" });
  return {
    ...actual,
    rulesFor: (country: "ca" | "us", year: number) => (country === "us" && year === 2026 ? withStates : actual.rulesFor(country, year)),
  };
});

/** Answers to every question a single wage earner's 2026 return asks. */
const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false },
  ...{ hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false },
  ...{ hasSocialSecurity: false, hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false, hasOtherIncome: false },
  ...{ medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherSales: false, hasOtherInterest: false },
  ...{ foreignTrust: false, nomineeAmounts: false, hasForeignAccounts: false, paidForCare: false, digitalAssets: false, hasValidSSN: true, livedAbroadPartYear: false },
  ...{ hasForeignIncomeOrFunds: false, died: "no", livedInStateAllYear: true, hasMarketplace: false, registeredPartnerInCommunityState: false },
};

/** Sam Okafor, single in Wren (Wyoming's code) on December 31, with $40,000 of Wren wages and $20,000 of Yarrow (Idaho's). */
async function seed(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const sam = await call<Person>("POST", "/api/people", { name: "Sam Okafor", relationship: "self", birthDate: "1985-04-05" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [sam.id] });
  year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: sam.id, province: "WY", residentAllYear: true }] });
  // One W-2 with two lines of state boxes, as two W-2s: the federal boxes on the first.
  const wren = { 1: "60000", 2: "6000", 4: "3720", 5: "60000", 6: "870", 15: "WY", 16: "40000", 17: "1600" };
  year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: sam.id, type: "W2", issuer: "Example Works", boxes: wren });
  year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: sam.id, type: "W2", issuer: "Example Works", boxes: { 15: "ID", 16: "20000", 17: "900" } });
  year = await call<TaxYear>("POST", "/api/years/2026-us/slips/confirm", { revision: year.revision });
  await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: sam.id, answers: ANSWERS });
}

describe("Finish with two state returns (SUG-12311)", () => {
  it("shows each state return's balance, names each one's form not out yet, and says only what Taxi leaves out of each", async () => {
    await renderApp("/returns/2026-us/finish", { seed });
    // Wren's resident return and Yarrow's nonresident return, each with its own balance, beside the federal one.
    expect(await screen.findByText("Federal refund")).toBeTruthy();
    const card = screen.getByText("Federal refund").closest("[data-slot=card-content]") as HTMLElement;
    const headline = (title: string) => within(card).getByText(title).nextElementSibling?.textContent;
    expect(headline("Federal refund")).toBe("$977.00");
    expect(headline("Wren refund")).toBe("$400.00");
    expect(headline("Yarrow nonresident balance owing")).toBe("$100.00");
    // Nothing stands before filing: neither return is refused.
    expect(within(card).queryByRole("region", { name: "Before you file" })?.textContent ?? null).toBeNull();
    const forms = screen.getByRole("region", { name: "Your forms" });
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText("Wren Revenue Office: Form WY-1")).toBeTruthy();
    expect(within(notOut).getByText("Yarrow Department of Taxation: Form ID-40NR")).toBeTruthy();
    // What Taxi leaves out of Yarrow's nonresident return, while its forms aren't out.
    expect(forms.textContent).toContain("Taxi works out Yarrow's nonresident tax on the wages your Forms W-2 report to Yarrow alone.");
    // Yarrow's form to add, with Yarrow's withholding; and nothing says Sam may need Idaho's nonresident return, which
    // Taxi prepares as Yarrow's.
    const toAdd = within(forms).getByRole("list", { name: "Forms to fill in yourself" });
    expect(toAdd.textContent).toContain("Copy 2 of each Form W-2 that reports Yarrow wages: because your Forms W-2 show $900.00 of Yarrow tax withheld");
    expect(forms.textContent).not.toContain("nonresident return, ");
    expect(forms.textContent).not.toContain("Taxi doesn't prepare it");
  });
});

describe("Docs on several state returns (SUG-12311)", () => {
  it("say a person may get more than one state return once Taxi prepares them, each with its own balance, form and mailing", async () => {
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Wages in another state" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toContain("Once Taxi prepares a state's nonresident return (none yet), you may get more than one state return");
    expect(section).toContain("the download prints each, in place of the note that you may need it");
  });
});

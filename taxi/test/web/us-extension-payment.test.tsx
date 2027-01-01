import "./setup.ts";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, onTestFinished } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The amount paid with an extension request on Credits (SUG-8973): asked on a 2026 US return as an amount to add, saved
// as its answer, and shown in the estimate as Schedule 3's line 15 on Form 1040 line 31, under Total payments.

const KEY = "2026-us";
const ASK = "Paid with an extension request (Form 4868 or Form 2350)";

async function call<T>(server: TestServer, method: string, path: string, body?: unknown): Promise<T> {
  const response = await server.call(method, path, { as: OWNER, body });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
}

/** Every answer a finished 2026 return of a single Florida employee asks, but the amount paid with an extension request. */
const FLORIDA = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false },
  ...{ hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false },
  ...{ medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false },
  ...{ livedInCommunityState: false, registeredPartnerInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", paidForCare: false },
};

/** Noor, single in Florida with $32,000 of W-2 wages and no tax withheld: $1,663 owed before the payment. */
async function seed(server: TestServer): Promise<Person> {
  const noor = await call<Person>(server, "POST", "/api/people", { name: "Noor Castellan", relationship: "self", birthDate: "1986-12-01" });
  let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: [noor.id] });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: noor.id, province: "FL", residentAllYear: true }] });
  const boxes = { 1: "32000", 2: "0", 4: "1984", 5: "32000", 6: "464" };
  year = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: noor.id, type: "W2", issuer: "Cobalt Logistics", boxes });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: noor.id, answers: FLORIDA });
  await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return noor;
}

/** A screen as wide as the query asks: the estimate is the column beside the step. */
function wideScreen() {
  const narrow = window.matchMedia;
  window.matchMedia = (query: string) => ({ ...narrow(query), matches: true });
  onTestFinished(() => {
    window.matchMedia = narrow;
  });
}

/** Opens a row of an explanation, then each value named under the one before. */
function open(first: HTMLElement, labels: string[]): HTMLElement[] {
  const rows = [first];
  fireEvent.click(first);
  for (const label of labels) {
    const parent = rows.at(-1)!;
    const row = within(parent.parentElement!)
      .getAllByText(label, { selector: "button > span" })
      .map((span) => span.closest("button")!)
      .find((button) => button !== parent);
    expect(row, `${label}, under ${parent.textContent}`).toBeTruthy();
    fireEvent.click(row!);
    rows.push(row!);
  }
  return rows;
}

describe("the amount paid with an extension request on Credits", () => {
  it("is added on Credits, saved as its answer, and in the estimate as Form 1040 line 31 under Total payments", async () => {
    wideScreen();
    let noor!: Person;
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (noor = await seed(s)) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await act(() => router.navigate(`/returns/${KEY}/${noor.id}/credits`));
    await screen.findByRole("region", { name: "On your return" });

    // Not answered yet: the step names it, and it is one of the amounts to add.
    const banner = screen.getByText("To finish this step").closest<HTMLElement>("[role=status]")!;
    expect(within(banner).getByRole("button", { name: ASK })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${ASK}` }));
    const field = screen.getByLabelText(ASK) as HTMLInputElement;
    // Its help: what goes in it, and what doesn't.
    expect(screen.getByText(/^What you paid with Form 4868 or Form 2350 to get more time to file your 2026 return/).textContent).toMatch(/fee[\s\S]*Form 1040, line 26/);
    fireEvent.change(field, { target: { value: "1500" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const estimate = await call<Estimate>(server, "GET", `/api/years/${KEY}/estimate`);
      expect(estimate.input.answers[noor.id]).toMatchObject({ extensionPayment: "1500" });
    });
    await waitFor(() => expect(screen.queryByText("To finish this step")).toBeNull());

    // The estimate: $1,500 paid less, under Total payments as Form 1040 line 31, from Schedule 3's lines 15 and 10.
    const column = await screen.findByRole("complementary", { name: "Return and estimate" });
    await waitFor(() => expect(within(column).getByRole("button", { name: /^Amount you owe\s*\$163\.00$/ })).toBeTruthy());
    const total = within(column).getByRole("button", { name: /^Total payments\s*\$1,500\.00$/ });
    const rows = open(total, [
      "Other payments and refundable credits, less the federal public benefit taken back",
      "Other payments and refundable credits",
      "Credits and payments from Schedule 3",
    ]);
    expect(rows.at(-1)!.textContent).toMatch(/Credits and payments from Schedule 3\s*\$1,500\.00$/);
    const line15 = within(rows.at(-1)!.parentElement!).getAllByText(/^Other payments and refundable credits on Schedule 3$/, { selector: "button > span" });
    expect(line15[0]!.closest("button")!.textContent).toMatch(/\$1,500\.00$/);
  });
});

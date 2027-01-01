import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { LATER, LATER_F1040 } from "../support/later-year.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { catchDownloads, renderApp } from "./support.tsx";

// A later year open for the United States only (test/support/later-year.ts): Returns offers it there, and Finish names
// the forms that aren't out yet for it, by agency, and downloads the forms that are with the worksheet.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => (await import("../support/later-year.ts")).withLaterYear(await actual(), "us"));

/** Alex, single in California with a W-2, every answer given: a finished later-year return. */
async function seed(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body: unknown) => (await (await server.call(method, path, { as: OWNER, body })).json()) as T;
  const alex = await call<Person>("POST", "/api/people", { name: "Alex Rivera", relationship: "self", birthDate: "1984-02-02" });
  let year = await call<TaxYear>("POST", "/api/years", { year: LATER, country: "us", people: [alex.id] });
  year = await call<TaxYear>("PUT", `/api/years/${LATER}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "CA", residentAllYear: true }] });
  const boxes = { 1: "40000", 2: "3500", 4: "0", 5: "40000", 6: "580", 15: "CA", 16: "40000", 17: "1500" };
  year = await call<TaxYear>("POST", `/api/years/${LATER}/slips`, { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes });
  const answers = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
    ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false },
    ...{ hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
    ...{ livedInCaliforniaAllYear: true, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false, caEstimatedPayments: "0" },
  };
  year = await call<TaxYear>("PUT", `/api/years/${LATER}/answers`, { revision: year.revision, personId: alex.id, answers });
  await call("POST", `/api/years/${LATER}/slips/confirm`, { revision: year.revision });
}

/** Blank pages for the later year's own forms; the urls asked for. */
function standIn(): FormSource & { fetched: string[] } {
  const fetched: string[] = [];
  return {
    fetched,
    checkHash: false,
    async fetch(url) {
      fetched.push(url);
      const form = [...rulesFor("us", LATER)!.forms.values()].find((each) => each.url === url)!;
      const pdf = await PDFDocument.create();
      for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
      return pdf.save();
    },
  };
}

describe("a later year open for one country", () => {
  it("is offered on Returns, and started, for that country only", async () => {
    const { router } = await renderApp("/returns", {
      seed: async (server) => {
        await server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1984-02-02" } });
      },
    });
    // Its card names the one country it is open for.
    const card = (await screen.findByRole("heading", { name: `${LATER} tax year` })).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(card).getByText("United States.")).toBeTruthy();
    expect(within(card).queryByText(/Canada/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: `Start ${LATER}` }));
    expect(await screen.findByRole("heading", { name: `Start ${LATER}: who is in this year?` })).toBeTruthy();
    // No choice of country: only the United States' is open.
    expect(screen.queryByRole("radiogroup", { name: "Which country's return?" })).toBeNull();
    expect(screen.getByText(/^United States\. File by/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Start ${LATER}` }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(new RegExp(`^/returns/${LATER}-us/[0-9a-f-]{36}/personal$`)));
  });

  it("names on Finish the forms not out yet, by agency, and downloads the forms that are out with the worksheet", async () => {
    const source = standIn();
    const saved = catchDownloads();
    await renderApp(`/returns/${LATER}/finish`, { seed, server: { forms: source } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^California's Franchise Tax Board \(FTB\):/).textContent).toContain("Form 540, California Resident Income Tax Return");
    expect(within(notOut).queryByText(/Form 1040, U\.S\. Individual Income Tax Return/)).toBeNull();
    expect(within(forms).getByText(/Don't file until every form is out/)).toBeTruthy();
    fireEvent.click(within(forms).getByRole("button", { name: "Download the forms that are out (PDF)" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe(`Taxi ${LATER} US return - Alex Rivera.pdf`);
    // Only the later year's own form, never a 2025 PDF.
    expect(source.fetched).toEqual([LATER_F1040.url]);
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// U.S. Government pay and the foreign earned income exclusion on Income (SUG-8929; incident SUG-8926, E4): asked of
// the person who claims the exclusion, on their own page, and an answer the return no longer reads changes nothing.
// And the AMT Form 1116 on Finish (SUG-8928; E1): refused when Form 6251 line 7 is more than line 10. The browser opens
// 2025, the US year that is open; 2026 shares these rules (rules/us/2025/feie.yaml, amt.yaml).

const ASK = "Any of the wages you would exclude were paid to you as an employee of the U.S. Government";
const EXCLUDE = "Exclude your Canadian wages from US income (Form 2555), instead of crediting Canada's tax on them";
const REFUSED = /Pay you received as an employee of the U\.S\. Government/;
const AMT_FORM_1116 = /With Form 1116, the alternative minimum tax foreign tax credit \(Form 6251, line 8\) is figured on a separate AMT Form 1116, which this app doesn't prepare/;

const NO = {
  hasWages: false, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false,
  paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false,
  hasSocialSecurity: false, hasOtherIncome: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false,
  spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false,
  earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false,
  hasValidSSN: true, estimatedPayments: "0", extensionPayment: "0", hasOtherForeignIncome: false, hasCanadianFunds: false, hasCanadianPension: false,
  hasForeignAccounts: false, hasForeignAssets8938: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, usHomeHalfYear: false, paidHalfOfHome: false,
};
/** Canadian wages, excluded or not, with no Canadian interest or dividends. */
const canadian = (wages: string, tax: string, exclude: boolean) => ({
  hasCanadianIncome: true, canadianWages: wages, canadianWagesTax: tax, canadianInterest: "0", canadianDividends: "0",
  canadianQualifiedDividends: "0", canadianInvestmentTax: "0", claimForeignExclusion: exclude, foreignBonaFide: true,
});

/** Jordan and Sam Lee, U.S. citizens living in Canada, filing jointly, each with Canadian wages and the answers given. */
async function seedCouple(server: TestServer, jordan: Record<string, string | boolean>, sam: Record<string, string | boolean>) {
  const add = async (name: string, relationship: string, birthDate: string) =>
    (await (await server.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
  const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
  const people = { jordan: await add("Jordan Lee", "self", "1988-02-02"), sam: await add("Sam Lee", "spouse", "1987-07-07") };
  let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [people.jordan.id, people.sam.id] });
  year = await call("PUT", "/api/years/2025-us/personal-info", {
    revision: year.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: [people.jordan, people.sam].map((person) => ({ personId: person.id, province: "ABROAD", residentAllYear: true })),
  });
  year = await call("PUT", "/api/years/2025-us/answers", { revision: year.revision, personId: people.jordan.id, answers: { ...NO, ...jordan } });
  await call("PUT", "/api/years/2025-us/answers", { revision: year.revision, personId: people.sam.id, answers: { ...NO, ...sam } });
  return people;
}
const estimateOf = async (server: TestServer) => (await (await server.call("GET", "/api/years/2025-us/estimate")).json()) as Estimate;

describe("U.S. Government pay on Income, with the foreign earned income exclusion", () => {
  it("is asked on the page of the spouse who claims the exclusion, and on the other's once they claim it too", async () => {
    let people!: { jordan: Person; sam: Person };
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => void (people = await seedCouple(s, canadian("50000", "10000", false), canadian("90000", "20000", true))),
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    // Sam claims the exclusion: Sam is asked.
    await router.navigate(`/returns/2025-us/${people.sam.id}/income`);
    expect(within(await screen.findByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${ASK}` })).toBeTruthy();
    // Jordan doesn't: not on Jordan's page, which offers the exclusion instead.
    await router.navigate(`/returns/2025-us/${people.jordan.id}/income`);
    await screen.findByRole("button", { name: `Add ${EXCLUDE}` });
    expect(screen.queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
    expect(screen.queryByText(ASK)).toBeNull();
    // Jordan claims it on the page: once saved, Jordan is asked too.
    fireEvent.click(within(screen.getByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${EXCLUDE}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[people.jordan.id]).toMatchObject({ claimForeignExclusion: true }));
    expect(await screen.findByRole("button", { name: `Add ${ASK}` })).toBeTruthy();
    // Answered Yes, it is refused on that return; answered No, it isn't.
    fireEvent.click(screen.getByRole("button", { name: `Add ${ASK}` }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[people.jordan.id]).toMatchObject({ usGovernmentPay: true }));
    const refused = (await estimateOf(server)).result.people.find((person) => person.personId === people.jordan.id)!;
    expect(refused.unhandled.some((reason) => REFUSED.test(reason))).toBe(true);
  });

  it("changes nothing with an answer left from before, once the exclusion isn't claimed", async () => {
    let people!: { jordan: Person; sam: Person };
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => void (people = await seedCouple(s, { ...canadian("50000", "10000", false), usGovernmentPay: true }, canadian("90000", "20000", true))),
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    await router.navigate(`/returns/2025-us/${people.jordan.id}/income`);
    await screen.findByRole("button", { name: `Add ${EXCLUDE}` });
    expect(screen.queryByText(ASK)).toBeNull();
    const before = await estimateOf(server);
    const jordan = before.result.people.find((person) => person.personId === people.jordan.id)!;
    expect(jordan.questions).not.toContain("usGovernmentPay");
    expect(jordan.unhandled.some((reason) => REFUSED.test(reason))).toBe(false);
    // The same year without the answer has the same lines.
    const year = (await (await server.call("GET", "/api/years/2025-us")).json()) as TaxYear;
    const cleared = await server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: people.jordan.id, answers: { usGovernmentPay: null } } });
    expect(cleared.status).toBe(200);
    const after = await estimateOf(server);
    expect(after.input.answers[people.jordan.id]).not.toHaveProperty("usGovernmentPay");
    const lines = (estimate: Estimate) => estimate.result.people.map((person) => person.lines.map((line) => [line.id, line.value, line.status]));
    expect(lines(after)).toEqual(lines(before));
  });
});

describe("the alternative minimum tax with Form 1116, on Finish", () => {
  it("says the AMT Form 1116 isn't prepared when Form 6251 line 7 is more than line 10, once for the joint return, and doesn't print", async () => {
    // Both credit their Canadian tax (Form 1116): with all their income from Canada, line 10 is 0 and line 7 isn't.
    const answered = { qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false };
    let people!: { jordan: Person; sam: Person };
    const { router } = await renderApp("/returns", {
      seed: async (s) =>
        void (people = await seedCouple(s, { ...canadian("100000", "25000", false), ...answered }, { ...canadian("80000", "18000", false), ...answered })),
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    await router.navigate(`/returns/2025-us/${people.jordan.id}/finish`);
    const forms = await screen.findByRole("region", { name: "Your forms" });
    // Finish lists both spouses' items, the spouse's under their name: the refusal is on the person preparing's return only.
    const refusals = () =>
      within(screen.getByRole("region", { name: "Before you file" })).getAllByRole("listitem").map((item) => item.textContent ?? "").filter((text) => AMT_FORM_1116.test(text));
    await waitFor(() => expect(refusals()).toEqual([expect.stringMatching(/^With Form 1116, /)]));
    expect(within(forms).queryByRole("button", { name: "Download the forms (PDF)" })).toBeNull();
    expect(forms.textContent).toMatch(/Finish the items under Before you file, above, to download them/);
  });
});

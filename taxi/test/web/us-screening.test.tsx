import "./setup.ts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// What the 2025 US return can't do yet, in the browser (SUG-4226, SUG-7313): each refusal is said on Finish and keeps
// the forms from printing; a number's notes, Form W-7 and its mailing line are said on Finish, and the return prints.

/** Every question answered No, as a return with nothing out of the ordinary answers it. */
const NONE = {
  hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false,
  hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false,
  hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, died: "no",
  digitalAssets: false, hasMarketplace: false, spouseItemizes: false, paidForCare: false, livedInCommunityState: false, spouseLivedInCommunityState: false,
  heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false,
  qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false,
};

interface Seed {
  maritalStatus: string;
  filingStatus?: string;
  province?: string;
  answers?: Record<string, string | boolean>;
  /** A spouse in the Profile, with their return prepared here (`inYear`) or not. */
  spouse?: { inYear: boolean; province?: string; answers?: Record<string, string | boolean> };
  /** Questions of the person preparing left unanswered. */
  unanswered?: string[];
}

/** A US 2025 year with one W-2 each, every question answered as `seed` says and the slips confirmed. */
async function seedYear(server: TestServer, seed: Seed): Promise<Person> {
  const add = async (name: string, relationship: string, birthDate: string) => (await (await server.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
  const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
  const alex = await add("Alex Rivera", "self", "1985-03-03");
  const sam = seed.spouse ? await add("Sam Rivera", "spouse", "1986-06-06") : undefined;
  const adults = [alex, ...(sam && seed.spouse?.inYear ? [sam] : [])];
  let year = await call("POST", "/api/years", { year: 2025, country: "us", people: adults.map((each) => each.id) });
  year = await call("PUT", "/api/years/2025/personal-info", {
    revision: year.revision,
    maritalStatus: seed.maritalStatus,
    ...(seed.filingStatus ? { filingStatus: seed.filingStatus } : {}),
    adults: adults.map((each, index) => ({ personId: each.id, province: index ? (seed.spouse?.province ?? "FL") : (seed.province ?? "FL"), residentAllYear: true })),
  });
  for (const [index, each] of adults.entries()) {
    year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: each.id, type: "W2", issuer: index ? "Initech" : "Acme Tools", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" } });
    const answers: Record<string, string | boolean> = { ...NONE, ...(index ? seed.spouse?.answers : seed.answers) };
    for (const question of index ? [] : (seed.unanswered ?? [])) delete answers[question];
    year = await call("PUT", "/api/years/2025/answers", { revision: year.revision, personId: each.id, answers });
  }
  await call("POST", "/api/years/2025/slips/confirm", { revision: year.revision });
  return alex;
}

/** Finish for Alex's return: what it says before filing, and its forms. */
async function finishOf(seed: Seed) {
  let alex: Person | undefined;
  const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seedYear(s, seed)) });
  await screen.findByText("United States. File by April 15, 2026.");
  await router.navigate(`/returns/2025/${alex!.id}/finish`);
  const forms = await screen.findByRole("region", { name: "Your forms" });
  // Only a finished return has the button; one with items before filing says to finish them.
  const download = () => within(forms).queryByRole("button", { name: "Download the forms (PDF)" });
  const before = screen.queryByRole("region", { name: "Before you file" });
  return { forms, download, before: before?.textContent ?? "" };
}

describe("the 2025 US screening on Finish", () => {
  const refusals: [string, Seed, RegExp][] = [
    ["someone who has died", { maritalStatus: "single", answers: { died: "inYear" } }, /A return for someone who has died isn't prepared by this app yet/],
    ["advance payments of the premium tax credit", { maritalStatus: "single", answers: { hasMarketplace: true, marketplaceAdvance: "yes" } }, /must include Form 8962, which this app doesn't prepare yet/],
    ["a digital asset sold", { maritalStatus: "single", answers: { digitalAssets: true, digitalAssetsDisposed: "yes", digitalAssetsGift: "no", digitalAssetsWages: "no", digitalAssetsBusiness: "no", digitalAssetsRewards: "no" } }, /Form 8949 and Schedule D/],
    ["digital assets from staking", { maritalStatus: "single", answers: { digitalAssets: true, digitalAssetsDisposed: "no", digitalAssetsGift: "no", digitalAssetsWages: "no", digitalAssetsBusiness: "no", digitalAssetsRewards: "yes" } }, /Schedule 1, line 8v/],
    ["other income", { maritalStatus: "single", answers: { hasOtherIncome: true } }, /so this return can't be printed until it is/],
    // The sales the return can't report yet (SUG-8974), the spouse's named on a joint return.
    ["sales not on a broker's 1099-B", { maritalStatus: "single", answers: { hasOtherSales: true } }, /Sales or exchanges not on a broker's 1099-B .* go on Form 8949 and Schedule D, or on the form for each/],
    ["a spouse's qualified opportunity fund", { maritalStatus: "married", filingStatus: "joint", spouse: { inYear: true, answers: { qualifiedOpportunityFund: true } }, answers: {} }, /Your spouse's investment in a qualified opportunity fund, if made with a deferred capital gain, is reported on Form 8997/],
    ["a separate return in Texas (M1)", { maritalStatus: "married", filingStatus: "separate", province: "TX", spouse: { inYear: false }, answers: { livedApartLastSixMonths: false } }, /^.*Filing separately while you live in a community property state/],
    ["a move from Texas (M2a)", { maritalStatus: "married", filingStatus: "separate", spouse: { inYear: false }, answers: { partnerNotMarried: false, livedInCommunityState: true } }, /Your permanent legal home was in a community property state while you were married in 2025/],
    ["a spouse in California, both returns here (M3s)", { maritalStatus: "married", filingStatus: "separate", spouse: { inYear: true, province: "CA" }, answers: {} }, /With your spouse living in a community property state/],
    ["a former spouse's home in Texas (M3b)", { maritalStatus: "divorced", answers: { livedInCommunityState: false, spouseLivedInCommunityState: true } }, /The permanent legal home of your spouse or former spouse was in a community property state/],
    ["a registered domestic partner in California (M4)", { maritalStatus: "single", province: "CA", answers: { registeredPartnerInCommunityState: true } }, /Registered domestic partners with a home in California, Nevada or Washington may have community income.*married\/RDP/],
    ["a partner who isn't a spouse (M5)", { maritalStatus: "married", filingStatus: "joint", spouse: { inYear: true }, answers: { partnerNotMarried: true } }, /weren't married to each other on December 31, 2025/],
    ["an earlier marriage in Arizona (M6)", { maritalStatus: "married", filingStatus: "joint", spouse: { inYear: true }, answers: { partnerNotMarried: false, earlierMarriageInCommunityState: true } }, /A marriage or registered domestic partnership that ended in 2025/],
    ["income from community property (M7)", { maritalStatus: "divorced", answers: { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: true } }, /Income in 2025, while you were married, from a pension earned or property acquired/],
  ];
  for (const [what, seed, message] of refusals) {
    it(`says it doesn't prepare ${what}, and doesn't print`, async () => {
      const { forms, download, before } = await finishOf(seed);
      expect(before).toMatch(message);
      expect(download()).toBeNull();
      expect(forms.textContent).toMatch(/Finish the items under Before you file, above, to download them/);
    });
  }

  it("names Form W-7 and the ITIN Operation's address for someone applying, and prints", async () => {
    const { forms, download } = await finishOf({ maritalStatus: "single", answers: { hasValidSSN: false, tin: "applying" } });
    const toAdd = within(forms).getByRole("list", { name: "Forms to fill in yourself" });
    expect(toAdd.textContent).toMatch(/^Form W-7, Application for IRS Individual Taxpayer Identification Number, for each person applying or renewing: because you are applying for an ITIN/);
    expect(forms.textContent).toMatch(/Mail the return, with each Form W-7 and its documents, to: Internal Revenue Service, ITIN Operation, P\.O\. Box 149342, Austin, TX 78714-9342\. Don't use the address on irs\.gov\/WhereToFile\./);
    expect(forms.textContent).not.toMatch(/mail it to the IRS; or copy the amounts into IRS e-file software/);
    await waitFor(() => expect(download()).not.toBeNull());
  });

  for (const [tin, note] of [
    ["itin", "Write your ITIN where the return asks for a social security number."],
    ["ssn", "Use your social security number on the return, even though it isn't valid for employment."],
    ["none", "If you don't have a social security number and can't get one, the IRS asks you to apply for an ITIN with Form W-7, sent with this return. If you've applied for a social security number and are waiting for it, don't apply for an ITIN."],
  ] as const) {
    it(`notes on Finish what a number answered ${tin} means, and prints`, async () => {
      const { forms, download } = await finishOf({ maritalStatus: "single", answers: { hasValidSSN: false, tin } });
      // Then the note on every US return, of the credits it doesn't take (notes.CREDITS, SUG-8975), and the one on every
      // return with a W-2, of educator expenses (notes.EDUCATOR, SUG-7739).
      const notes = within(within(forms).getByRole("list", { name: "Notes on filing" })).getAllByRole("listitem").map((item) => item.textContent);
      expect(notes).toEqual([
        note,
        expect.stringMatching(/^This return doesn't claim these credits, which this app doesn't work out yet: /),
        "Taxi doesn't take the deduction for educator expenses (Schedule 1, line 11). Who can take it, and how, is in the Instructions for Form 1040 (2025), Schedule 1, line 11.",
      ]);
      expect(within(forms).queryByRole("list", { name: "Forms to fill in yourself" })).toBeNull();
      expect(forms.textContent).toMatch(/mail it to the IRS/);
      await waitFor(() => expect(download()).not.toBeNull());
    });
  }

  it("notes Marketplace coverage without advance payments, and prints", async () => {
    const { forms, download } = await finishOf({ maritalStatus: "single", answers: { hasMarketplace: true, marketplaceAdvance: "no" } });
    expect(within(forms).getByRole("list", { name: "Notes on filing" }).textContent).toMatch(/^This return doesn't claim the premium tax credit for the Marketplace coverage/);
    await waitFor(() => expect(download()).not.toBeNull());
  });

  it("ends Form 1040's digital asset question with its own question mark, on Finish and on Income", async () => {
    // Its words are the form's, and end in "?": "…a digital asset)?." took a full stop after them (the e2e run's bug B1).
    let alex: Person | undefined;
    const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seedYear(s, { maritalStatus: "single", unanswered: ["digitalAssets"] })) });
    await screen.findByText("United States. File by April 15, 2026.");
    await router.navigate(`/returns/2025/${alex!.id}/finish`);
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(before.textContent).toMatch(/Needed: At any time during 2025, did you: .*a digital asset \(or a financial interest in a digital asset\)\?/);
    expect(before.textContent).not.toMatch(/\?\./);
    await router.navigate(`/returns/2025/${alex!.id}/income`);
    const banner = (await screen.findByText("To finish this step")).closest("[role=status]")!;
    expect(banner.textContent).toMatch(/Not answered yet: At any time during 2025, did you: .*a digital asset\)\? Add what applies below/);
    expect(banner.textContent).not.toMatch(/\?\./);
  });
});

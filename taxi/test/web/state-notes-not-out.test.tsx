import "./setup.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { ANY_CAUTION, cautionOf } from "../support/state-caution.ts";
import { renderApp } from "./support.tsx";

// Finish for a 2026 Virginia return while a form of its year isn't out yet (SUG-10200): it says what Taxi leaves out of
// Virginia's return, which can make its amounts too high, and none of its filing steps; once every form is out, it says
// both, as before, its filing steps ending with the caution (SUG-10757). Nor does Finish say the caution on a 2026
// Virginia, Ohio or Pennsylvania return while a form of the return isn't out (test/support/state-caution.ts). Virginia's
// 2026 forms are out and printed (SUG-10759), and so are the IRS's 2026 forms such a return uses (SUG-8864): so that a
// Virginia return has a form not out yet, the IRS's 2026 Form 1040 is named as not out here, as it was before it was
// out, unless `formsOut.all`. The United States' 2026 is opened for this test only.

const formsOut = vi.hoisted(() => ({ all: false }));

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...new Set([...actual.openYears(country), ...(country === "us" ? [2026] : [])])].sort();
  const rules = actual.rulesFor("us", 2026)!;
  const f1040 = rules.forms.get("F1040")!;
  const irsNotOut = {
    ...rules,
    forms: new Map([...rules.forms].filter(([id]) => id !== "F1040")),
    formsNotOut: [{ id: "F1040", title: f1040.title, site: "www.irs.gov", applies: f1040.applies, appliesText: f1040.appliesText }, ...rules.formsNotOut],
  };
  return {
    ...actual,
    openYears,
    isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year),
    rulesFor: (country: "ca" | "us", year: number) => (country === "us" && year === 2026 && !formsOut.all ? irsNotOut : actual.rulesFor(country, year)),
  };
});

afterEach(() => {
  formsOut.all = false;
});

/** What Finish has said of Virginia's return since #123: how to file it, then what Taxi leaves out of it. */
const FILING =
  "After them comes Virginia's Form 760 with Schedule ADJ and Virginia Schedule A when you have them: sign it and mail it to the Virginia Department of Taxation apart from the federal return (the worksheet gives the address).";
/** How to file it ends with the caution (SUG-10757). */
const FILED = `${FILING} ${cautionOf("VA")}`;
const DISCLOSURES =
  "Taxi doesn't claim some of Virginia's deductions (such as foster care, long-term health care premiums, ABLEnow contributions or the $500 eligible educator deduction), or subtract income from U.S. obligations other than the interest in box 3 of your Forms 1099-INT, so your Virginia tax may be lower; and a couple filing a joint federal return may file separate Virginia returns, which can cost less, though Taxi prepares a joint one. The worksheet says more.";

const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
  ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasOtherSales: false },
  ...{ died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
  ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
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
    // The IRS's Form 1040 isn't out here; Virginia's forms are, and are printed.
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^IRS:/).textContent).toContain("Form 1040");
    expect(within(notOut).queryByText(/^Virginia Department of Taxation:/)).toBeNull();
    expect(within(forms).getByText(DISCLOSURES)).toBeTruthy();
    expect(forms.textContent).not.toContain(FILING);
    expect(forms.textContent).not.toMatch(/mail it to|sign Form 1040/);
  });

  it("says how to file Virginia's return, then what Taxi leaves out of it, once every form is out, as before", async () => {
    formsOut.all = true;
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("list", { name: "Forms not out yet" })).toBeNull();
    expect(forms.textContent).toContain(`${FILED} ${DISCLOSURES}`);
    expect(forms.textContent?.split(DISCLOSURES)).toHaveLength(2);
    expect(forms.textContent?.split(ANY_CAUTION)).toHaveLength(2);
  });
});

const golden = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };

/** A single resident's golden case (one person, their slips and answers), entered through the API: a finished 2026 return. */
function seedGolden(name: string): (server: TestServer) => Promise<void> {
  return async (server) => {
    const { input } = golden(name);
    const call = async <T,>(method: string, path: string, body: unknown) => {
      const response = await server.call(method, path, { as: OWNER, body });
      expect(response.status, `${method} ${path}`).toBeLessThan(300);
      return (await response.json()) as T;
    };
    const [each] = input.people;
    const person = await call<Person>("POST", "/api/people", { name: each!.name, relationship: each!.role, birthDate: each!.birthDate });
    let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
    year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: each!.province, residentAllYear: true }] });
    for (const slip of input.slips) {
      year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
    }
    year = await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: person.id, answers: input.answers[each!.id] });
    year = await call<TaxYear>("POST", "/api/years/2026-us/slips/confirm", { revision: year.revision });
    expect(year.returns[0]!.steps.finish).toBe("done");
  };
}

describe("Finish for a 2026 Virginia, Ohio, Pennsylvania or Georgia return while a form of it isn't out", () => {
  // Ohio's, Pennsylvania's and Georgia's are a single resident's golden case.
  it.each([
    { state: "OH" as const, agency: "Ohio Department of Taxation", form: "Form IT 1040", seed: seedGolden("oh-single-wages") },
    { state: "PA" as const, agency: "Pennsylvania Department of Revenue", form: "PA-40", seed: seedGolden("pa-single") },
    { state: "GA" as const, agency: "Georgia Department of Revenue", form: "Form 500", seed: seedGolden("ga-single-wages-interest") },
  ])("names the $state form by its agency as not out, and doesn't say the caution", async ({ state, agency, form, seed }) => {
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(new RegExp(`^${agency}:`)).textContent).toContain(form);
    expect(document.body.textContent).not.toContain(cautionOf(state));
    expect(document.body.textContent).not.toContain(ANY_CAUTION);
  });

  it("doesn't name Virginia's forms, which are out, nor say its caution while the IRS's aren't", async () => {
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(within(forms).getByRole("list", { name: "Forms not out yet" })).queryByText(/^Virginia Department of Taxation:/)).toBeNull();
    expect(document.body.textContent).not.toContain(cautionOf("VA"));
    expect(document.body.textContent).not.toContain(ANY_CAUTION);
  });
});

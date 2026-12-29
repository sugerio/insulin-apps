import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Schedule CA (540) items the 2026 California return asks as a yes/no and refuses on a Yes (SUG-9214;
// rules/us/2026/states/ca/schedule-ca.yaml): a California resident with a W-2, a 1099-INT and an IRA's 1099-R is asked
// three of them on Income and two on Deductions, each with its help, and a Yes added there is saved and refused on
// Finish, so nothing prints. People, employers and amounts are fictional.

const QUESTIONS = {
  caUsObligations: "You had dividends a fund paid from U.S. government obligations, from a fund with at least half its assets in U.S., California or U.S. territory obligations at the end of each quarter of its year (its year-end statement says whether it did and gives the shares), or interest on U.S. obligations that isn't in box 3 of a 1099-INT",
  caWageDifferences: "Your income includes any of these: IHSS supplementary payments; sick pay under FICA or the Railroad Retirement Act; ridesharing benefits, or pay from exercising a California qualified stock option; earnings from California Indian country while you lived in California Indian country (any tribe's) as an enrolled member of a federally recognized California Indian tribe (form FTB 3504); income a tax treaty excludes from your federal return, such as a student's or researcher's scholarship, fellowship grant or wages; business income California treats as an employee's wages; or student loan payments your employer made for you",
  caBasisDifferences: "In 2026, California counts a different taxable amount, gain or loss than the federal return for any of these: a distribution from an IRA or pension whose California basis is different (for example, IRA contributions California didn't let you deduct, such as some made before 1987, or a contribution you chose to treat as nondeductible on only one of the two returns); something you sold whose California basis is different; payments from an annuity begun between July 1, 1986 and January 1, 1987 under the three-year rule; or a capital loss carried over from your 2025 California Schedule D (540) that isn't the same as the federal one, including one with no federal carryover",
  caOnlyItemized: "You had any of these, which California deducts: job expenses your employer didn't pay you back, tax preparation fees, or investment and other expenses that together come to more than 2% of your federal AGI; a casualty, theft or disaster loss of personal property, including one in a federally or state declared disaster; or interest on a loan from your utility for energy-efficient equipment",
  caMovingOrAlimony: "In 2026 you moved for a new job or business location at least 50 miles farther from your old home than your old workplace was (or at least 50 miles from your old home, if you had no old workplace), or you paid or received alimony or separate maintenance under a divorce or separation agreement made after December 31, 2018 and on or before December 31, 2025",
} as const;
const WAGE_ITEMS = "Wage, business and treaty items California taxes differently from the federal return (Schedule CA (540), lines 1a to 1h, 3, 8c and 8z) aren't worked out by this app";
const MOVING = "Moving expenses for a new job (form FTB 3913), and alimony paid or received under an agreement California still counts (Schedule CA (540), lines 2a, 14 and 19a, column C), aren't worked out by this app";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Lena, single in California for 2026, with a W-2, a 1099-INT and an IRA's 1099-R: every question answered as the
 * engine assumes it, and no to those it can't (but yes to having lived in the state all year, to health coverage and to
 * a social security number valid for work), but those in `unanswered`, and the slips confirmed.
 */
async function seed(server: TestServer, unanswered: string[]) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const lena = await call<Person>("POST", "/api/people", { name: "Lena Ortiz", relationship: "self", birthDate: "1962-03-08" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [lena.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: lena.id, province: "CA", residentAllYear: true }] });
  const slips = [
    { type: "W2", issuer: "Harbor Clinic", boxes: { 1: "48000", 2: "4500", 4: "2976", 5: "48000", 6: "696", 15: "CA", 16: "48000", 17: "1700" } },
    { type: "INT", issuer: "Bayside Credit Union", boxes: { 1: "240" } },
    { type: "RIRA", issuer: "Pine IRA Trust", boxes: { 1: "6000", "2A": "6000", 4: "600", "7A": "7" } },
  ];
  for (const slip of slips) taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: lena.id, ...slip });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, {
    revision: taxYear.revision,
    personId: lena.id,
    answers: { hasWages: true, hasInterest: true, hasIraDistribution: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, livedInStateAllYear: true, caFullYearCoverage: true, caUseTax: "0" },
  });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => !unanswered.includes(question as string)),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: lena.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

/** Finish says why the return can't be printed, and offers no download. */
async function refusedOnFinish(message: string) {
  const before = await screen.findByRole("region", { name: "Before you file" });
  expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(message);
  const forms = screen.getByRole("region", { name: "Your forms" });
  expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
}

describe("Schedule CA's items on the 2026 California return", () => {
  it("asks on Income about U.S. obligations, wage, business and treaty items and a California basis, and a yes added there is refused on Finish", async () => {
    const unanswered = ["caUsObligations", "caWageDifferences", "caBasisDifferences"];
    const { server, router } = await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, unanswered), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: `Add ${QUESTIONS.caUsObligations}` }).textContent).toContain("Fannie Mae, Ginnie Mae and Freddie Mac securities don't count: California taxes them (FTB Pub. 1001).");
    expect(within(add).getByRole("button", { name: `Add ${QUESTIONS.caBasisDifferences}` }).textContent).toContain("FTB Publication 1005");
    const wages = within(add).getByRole("button", { name: `Add ${QUESTIONS.caWageDifferences}` });
    expect(wages.textContent).toContain("California taxes these differently from the federal return (Schedule CA (540), lines 1a to 1h, 3, 8c and 8z), and doesn't follow tax treaties unless one exempts the income from state tax too.");
    fireEvent.click(wages);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ caWageDifferences: true, caUsObligations: false, caBasisDifferences: false }));
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    await refusedOnFinish(WAGE_ITEMS);
  });

  it("asks on Deductions about California-only itemized deductions and about moving expenses or alimony, and a yes added there is refused on Finish", async () => {
    const unanswered = ["caOnlyItemized", "caMovingOrAlimony"];
    const { server, router } = await renderApp("/returns/2026-us/deductions", { seed: (s) => seed(s, unanswered), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: `Add ${QUESTIONS.caOnlyItemized}` }).textContent).toContain("A loss in a declared disaster counts too: it may be deductible on the federal return as well, but this app doesn't work it out on either return.");
    const moving = within(add).getByRole("button", { name: `Add ${QUESTIONS.caMovingOrAlimony}` });
    expect(moving.textContent).toContain("California deducts moving expenses for a new job for everyone, not only the Armed Forces");
    fireEvent.click(moving);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ caMovingOrAlimony: true, caOnlyItemized: false }));
    await router.navigate(router.state.location.pathname.replace(/deductions$/, "finish"));
    await refusedOnFinish(MOVING);
  });
});

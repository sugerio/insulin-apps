import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Living outside the United States for part of the year (SUG-11452, incident SUG-11449): Personal info asks it of an
// adult whose state on December 31 is a state, never of someone abroad then, and its follow-up (the main home for the
// earned income credit on Personal info) comes only after a Yes. The income from Canada is asked on Income after the gate
// every adult in a state answers, whatever this answer (SUG-11455, us-2026-foreign-income.test.tsx). Someone abroad on
// December 31 is asked the mirror, whether they lived in the United States for part of the year, only once they claim
// the exclusion. People, employers and amounts are fictional.

const LIVED_ABROAD = "You lived outside the United States for part of 2026";
const LIVED_IN_US = "You lived in the United States for part of 2026";
const MAIN_HOME = "Your main home was in the United States for more than half of 2026";
const CANADIAN_INCOME = "Income from Canada";
const GATE =
  "Income from Canada or another country in 2026 (pay from a foreign employer or for work done there, a pension, CPP or OAS included), foreign mutual funds or ETFs outside an RRSP or RRIF, or 10% or more of a foreign company";
const EXCLUDE = "Exclude your Canadian wages from US income (Form 2555), instead of crediting Canada's tax on them";

/** The answers that are a choice, not a yes/no: the earned income credit's and the rest. */
const CHOICES = { died: "no", qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes", estimatedPayments: "0" };

/**
 * Morgan Ellis, single, in `province` on December 31, 2026, with a W-2 of $6,020 (low enough for the earned income
 * credit without a qualifying child): every question answered as the engine assumes it (no to those it can't), then
 * `answers`.
 */
async function seed(server: TestServer, province: string, answers: Record<string, string | boolean>): Promise<{ morgan: Person; key: string }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const morgan = await call<Person>("POST", "/api/people", { name: "Morgan Ellis", relationship: "self", birthDate: "1990-05-10" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [morgan.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, {
    revision: taxYear.revision,
    maritalStatus: "single",
    adults: [{ personId: morgan.id, province, residentAllYear: true }],
  });
  const boxes = { 1: "6020", 2: "150", 4: "373.24", 5: "6020", 6: "87.29" };
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: morgan.id, type: "W2", issuer: "Gulf Coast Diner", boxes });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: morgan.id, answers: { hasWages: true, hasValidSSN: true, ...CHOICES, ...answers } });
  for (let round = 0; round < 6; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: morgan.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
  return { morgan, key };
}

const estimateOf = async (server: TestServer, key: string) => (await (await server.call("GET", `/api/years/${key}/estimate`, { as: OWNER })).json()) as Estimate;
const question = (name: string) => screen.queryByRole("radiogroup", { name });

describe("living outside the United States for part of 2026", () => {
  it("is asked of an adult in a state, and asks the main home only after a Yes, and the income from Canada after the gate's Yes", async () => {
    let seeded!: { morgan: Person; key: string };
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (seeded = await seed(s, "FL", { livedAbroadPartYear: false })) });
    await screen.findByText(/United States\. File by April 15, 2027\./);
    await router.navigate(`/returns/${seeded.key}/${seeded.morgan.id}/personal`);
    const livedAbroad = await screen.findByRole("radiogroup", { name: LIVED_ABROAD });
    expect(within(livedAbroad).getByRole("radio", { name: "No" }).getAttribute("aria-checked")).toBe("true");
    // A U.S. citizen who moved from Canada is a citizen all year: the first year of residency's No is only for an alien.
    const residency = document.getElementById(screen.getByRole("radiogroup", { name: "A U.S. citizen or resident alien all year?" }).getAttribute("aria-describedby")!)!;
    expect(residency.textContent).toContain("If you aren't a U.S. citizen and came to live in the United States in 2026");
    // No: neither the main home nor the income from Canada is asked, and the credit without a child is given.
    expect(question(MAIN_HOME)).toBeNull();
    expect(question(LIVED_IN_US)).toBeNull();
    const before = await estimateOf(server, seeded.key);
    expect(before.result.people[0]!.questions).not.toContain("hasCanadianIncome");
    expect(before.result.people[0]!.lines.find((line) => line.id === "F1040.27a")?.value).toBe("461");
    // Yes, saved on the page: the main home is asked on Personal info; the income from Canada waits for the gate on Income.
    fireEvent.click(within(livedAbroad).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server, seeded.key)).input.answers[seeded.morgan.id]).toMatchObject({ livedAbroadPartYear: true }));
    expect(await screen.findByRole("radiogroup", { name: MAIN_HOME })).toBeTruthy();
    const after = (await estimateOf(server, seeded.key)).result.people[0]!;
    expect(after.questions).toEqual(expect.arrayContaining(["usHomeHalfYear", "hasForeignIncomeOrFunds"]));
    expect(after.questions).not.toContain("hasCanadianIncome");
    expect(after.missing.map((each) => each.question)).toContain("usHomeHalfYear");
    await router.navigate(`/returns/${seeded.key}/${seeded.morgan.id}/income`);
    fireEvent.click(await screen.findByRole("button", { name: `Add ${GATE}` }));
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server, seeded.key)).input.answers[seeded.morgan.id]).toMatchObject({ hasForeignIncomeOrFunds: true }));
    expect(await screen.findByRole("button", { name: `Add ${CANADIAN_INCOME}` })).toBeTruthy();
  });

  it("isn't asked of someone outside the United States on December 31, who is asked the mirror only once they claim the exclusion", async () => {
    const canadian = {
      hasCanadianIncome: true, canadianWages: "60000", canadianWagesTax: "12000", canadianInterest: "0", canadianDividends: "0",
      canadianQualifiedDividends: "0", canadianInvestmentTax: "0", canadianWagesWorkInUs: "no", w2WagesWorkInCanada: "0",
    };
    let seeded!: { morgan: Person; key: string };
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (seeded = await seed(s, "ABROAD", { ...canadian, claimForeignExclusion: false })) });
    await screen.findByText(/United States\. File by/);
    await router.navigate(`/returns/${seeded.key}/${seeded.morgan.id}/personal`);
    await screen.findByRole("radiogroup", { name: "A U.S. citizen or resident alien all year?" });
    expect(question(LIVED_ABROAD)).toBeNull();
    expect(question(LIVED_IN_US)).toBeNull();
    expect((await estimateOf(server, seeded.key)).result.people[0]!.questions).not.toContain("livedInUsPartYear");
    // Claiming the exclusion on Income asks it; a Yes refuses the exclusion as a qualifying period of part of the year.
    await router.navigate(`/returns/${seeded.key}/${seeded.morgan.id}/income`);
    fireEvent.click(within(await screen.findByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${EXCLUDE}` }));
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server, seeded.key)).input.answers[seeded.morgan.id]).toMatchObject({ claimForeignExclusion: true }));
    expect((await estimateOf(server, seeded.key)).result.people[0]!.questions).toContain("livedInUsPartYear");
    await router.navigate(`/returns/${seeded.key}/${seeded.morgan.id}/personal`);
    const livedInUs = await screen.findByRole("radiogroup", { name: LIVED_IN_US });
    fireEvent.click(within(livedInUs).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server, seeded.key)).input.answers[seeded.morgan.id]).toMatchObject({ livedInUsPartYear: true }));
    const refused = (await estimateOf(server, seeded.key)).result.people[0]!;
    expect(refused.unhandled).toContain(
      "A qualifying period of only part of 2026 prorates the foreign earned income exclusion by its days (Form 2555, lines 38 and 39), which this app doesn't work out",
    );
    expect(question(LIVED_ABROAD)).toBeNull();
  });
});

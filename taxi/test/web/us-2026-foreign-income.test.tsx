import "./setup.ts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Income from Canada or another country (SUG-11455, incident SUG-11449; figures SUG-11454 §1 and §5): Income asks each
// adult whose state on December 31 is a state, all year or after a move, whether they had income from Canada or another
// country, foreign funds or 10% of a foreign company; its Yes asks what someone abroad is asked about it: the Canadian
// income card, the pensions, the funds and the other income from outside the United States. Someone abroad on December 31
// is asked the card without it. People, employers and amounts are fictional.

const GATE =
  "Income from Canada or another country in 2026 (pay from a foreign employer or for work done there, a pension, CPP or OAS included), foreign mutual funds or ETFs outside an RRSP or RRIF, or 10% or more of a foreign company";
const CARD = [
  "Income from Canada",
  "Payments from a Canadian pension, RRSP, RRIF, CPP or OAS",
  "Canadian mutual funds or ETFs outside an RRSP or RRIF",
  "Other income from outside the United States or from a foreign employer not asked above, mutual funds or ETFs organized in a country other than Canada or the United States (outside an RRSP or RRIF), or 10% or more of a foreign company",
];

/** The answers that are a choice, not a yes/no. */
const CHOICES = { died: "no", qualifyingChildOfOther: "no", estimatedPayments: "0", extensionPayment: "0" };

/** Riley Quinn, single, in `province` on December 31, 2026, with a W-2: every question answered as the engine assumes it, then `answers`. */
async function seed(server: TestServer, province: string, answers: Record<string, string | boolean>): Promise<{ riley: Person; key: string }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const riley = await call<Person>("POST", "/api/people", { name: "Riley Quinn", relationship: "self", birthDate: "1981-03-14" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [riley.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: riley.id, province, residentAllYear: true }] });
  const boxes = { 1: "52000", 2: "5000", 3: "52000", 4: "3224", 5: "52000", 6: "754" };
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: riley.id, type: "W2", issuer: "Harbor Logistics Inc.", boxes });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: riley.id, answers: { hasWages: true, hasValidSSN: true, ...CHOICES, ...answers } });
  for (let round = 0; round < 6; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: riley.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
  return { riley, key };
}

const estimateOf = async (server: TestServer, key: string) => (await (await server.call("GET", `/api/years/${key}/estimate`, { as: OWNER })).json()) as Estimate;
const adding = (ask: string) => screen.queryByRole("button", { name: `Add ${ask}` });

describe("income from Canada or another country on a 2026 US return", () => {
  it("is asked on Income of an adult in a state all year, and asks the card, the pensions, the funds and the other income only after a Yes", async () => {
    let seeded!: { riley: Person; key: string };
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (seeded = await seed(s, "FL", { livedAbroadPartYear: false })) });
    await screen.findByText(/United States\. File by April 15, 2027\./);
    await router.navigate(`/returns/${seeded.key}/${seeded.riley.id}/income`);
    const gate = await screen.findByRole("button", { name: `Add ${GATE}` });
    // Its help says what counts: pay from a foreign employer for work done at home, and a foreign fund at a U.S. broker.
    expect(gate.textContent).toContain("even for work you did from home in the United States");
    expect(gate.textContent).toContain("a Canadian or European fund at a U.S. broker does");
    for (const ask of CARD) expect(adding(ask), ask).toBeNull();
    // Yes, saved on the page: the card and the other three are asked.
    fireEvent.click(gate);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server, seeded.key)).input.answers[seeded.riley.id]).toMatchObject({ hasForeignIncomeOrFunds: true }));
    for (const ask of CARD) expect(await screen.findByRole("button", { name: `Add ${ask}` }), ask).toBeTruthy();
    // The card holds its amounts, and its help says what someone living in the United States enters.
    const card = screen.getByRole("button", { name: "Add Income from Canada" });
    expect(card.textContent).toContain("Living in the United States: the interest and dividends on your NR4 slips");
    fireEvent.click(card);
    expect(await screen.findByText("Interest paid in Canada, in US dollars")).toBeTruthy();
  });

  it("isn't asked of someone outside the United States on December 31, who is asked the card as before", async () => {
    let seeded!: { riley: Person; key: string };
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (seeded = await seed(s, "ABROAD", {})) });
    await screen.findByText(/United States\. File by/);
    await router.navigate(`/returns/${seeded.key}/${seeded.riley.id}/income`);
    expect(await screen.findByRole("button", { name: "Add Income from Canada" })).toBeTruthy();
    expect(adding(GATE)).toBeNull();
    expect((await estimateOf(server, seeded.key)).result.people[0]!.questions).not.toContain("hasForeignIncomeOrFunds");
  });
});

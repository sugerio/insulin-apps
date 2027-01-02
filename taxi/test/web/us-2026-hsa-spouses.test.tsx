import "./setup.ts";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { ORIGIN, OWNER, type TestServer } from "../support/server.ts";
import { pageSave, renderApp } from "./support.tsx";

// Spouses sharing the family HSA limit on the 2026 Deductions pages (SUG-7236, figures SUG-9332). With only one return
// here, the spouse's eligibility, coverage and HSA are asked before the agreed split (PR #65's F12); with both, a spouse
// without an HSA answers, on their own page, what the other's limit depends on. And two activations of Save and continue
// in one task send the answers once, with the HSA card a W-2's box 12, code W, puts on the return (PR #76's review, F16).

const KEY = "2026-us";
const AGREED = "You and your spouse agreed on another split of your family HSA limit";
const SPOUSE_ELIGIBLE = "Your spouse was eligible for an HSA on the first day of every month of 2026";
const SPOUSE_COVERAGE = "Your spouse's high-deductible health plan covered";
const SPOUSE_HSA = "Your spouse has an HSA of their own";
const ELIGIBLE = "Were you eligible for an HSA on the first day of every month of 2026?";
const COVERAGE = "Your high-deductible health plan covered";

/** Every screening answer of a 2026 Florida return with wages and nothing else. */
const NONE = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
  ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasLossCarryover: false },
  ...{ hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, paidForCare: false, hasValidSSN: true, digitalAssets: false, died: "no" },
  ...{ hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false },
  ...{ earlierMarriageInCommunityState: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false },
  ...{ hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
};
const HSA = { hasHsa: true, hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" };

const call = async <T,>(server: TestServer, method: string, path: string, body?: unknown) => {
  const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
  if (response.status >= 300) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
};
const estimateOf = (server: TestServer) => call<Estimate>(server, "GET", `/api/years/${KEY}/estimate`);
const revisionOf = async (server: TestServer) => (await call<TaxYear>(server, "GET", `/api/years/${KEY}`)).revision;

/** A 2026 Florida year of these people, with their W-2s and answers, its slips confirmed. */
async function seedYear(
  server: TestServer,
  people: { person: Omit<Person, "id">; wages: string; box12W?: string; answers: Record<string, string | boolean> }[],
  family: { maritalStatus: string; filingStatus?: string },
  /** Someone in the Profile but not in the year: a spouse whose return isn't prepared here. */
  outside?: Omit<Person, "id">,
): Promise<Person[]> {
  const made: Person[] = [];
  for (const each of people) made.push(await call<Person>(server, "POST", "/api/people", each.person));
  if (outside) await call<Person>(server, "POST", "/api/people", outside);
  let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: made.map((person) => person.id) });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    ...family,
    adults: made.map((person) => ({ personId: person.id, province: "FL", residentAllYear: true })),
  });
  for (const [n, each] of people.entries()) {
    const wages = each.wages;
    const boxes = { 1: wages, 2: String(Number(wages) / 10), 4: String(Number(wages) * 0.062), 5: wages, 6: String(Number(wages) * 0.0145), ...(each.box12W ? { "12W": each.box12W } : {}) };
    year = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: made[n]!.id, type: "W2", issuer: `Example Works ${n + 1}`, boxes });
  }
  for (const [n, each] of people.entries()) {
    year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: made[n]!.id, answers: each.answers });
  }
  await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return made;
}

/** The page's answer saves, each as sent: the revision it named and the status the server answered. */
function recordSaves() {
  const send = globalThis.fetch;
  const saves: Promise<{ revision: number; status: number }>[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    const answer = send(input, init);
    if (init.method === "PUT" && url.pathname === `/api/years/${KEY}/answers`) {
      const { revision } = JSON.parse(String(init.body)) as { revision: number };
      saves.push(answer.then((response) => ({ revision, status: response.status })));
    }
    return answer;
  });
  return { all: () => Promise.all(saves) };
}

/** Whether `a` comes before `b` in the page. */
const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("married, only one return here: the spouse's questions, then the agreed split (F12)", () => {
  const zoe = (answers: Record<string, string | boolean>) => (server: TestServer) =>
    seedYear(
      server,
      [{
        person: { name: "Zoe Lane", relationship: "self", birthDate: "1982-09-09" },
        wages: "66000",
        box12W: "1000",
        answers: { ...NONE, ...HSA, hsaContributions: "3000", hsaCoverage: "self", spouseItemizes: false, livedApartAllYear: false, separateSpouseBoxes: false, ...answers },
      }],
      { maritalStatus: "married", filingStatus: "separate" },
      { name: "Kit Lane", relationship: "spouse", birthDate: "1981-03-03" },
    ).then(() => undefined);

  it("asks whether the spouse was eligible first, then their coverage and their HSA, each once the one before is answered", async () => {
    const { router } = await renderApp("/returns", { seed: zoe({}) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}`);
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/returns\/2026-us\/[^/]+\//));
    const person = router.state.location.pathname.split("/")[3]!;
    await router.navigate(`/returns/${KEY}/${person}/deductions`);
    const eligible = (await screen.findByLabelText(SPOUSE_ELIGIBLE)) as HTMLSelectElement;
    expect(screen.queryByLabelText(SPOUSE_COVERAGE)).toBeNull();
    expect(screen.queryByText(SPOUSE_HSA)).toBeNull();
    expect(screen.queryByText(AGREED)).toBeNull();
    fireEvent.change(eligible, { target: { value: "yes" } });
    fireEvent.click(pageSave());
    const coverage = (await screen.findByLabelText(SPOUSE_COVERAGE)) as HTMLSelectElement;
    expect(screen.queryByText(SPOUSE_HSA)).toBeNull();
    fireEvent.change(coverage, { target: { value: "family" } });
    fireEvent.click(pageSave());
    expect((await screen.findAllByText(SPOUSE_HSA)).length).toBeGreaterThan(0);
    // The spouse without an HSA: the whole $8,750, and no agreement to ask about.
    expect(screen.queryByText(AGREED)).toBeNull();
  });

  it("shows the agreed split after the spouse's questions, once the spouse has an HSA", async () => {
    const { router } = await renderApp("/returns", {
      seed: zoe({ spouseHsaEligible: "yes", spouseHsaCoverage: "family", spouseHasHsa: true, hsaAgreedSplit: true, hsaFamilyShare: "5000" }),
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}`);
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/returns\/2026-us\/[^/]+\//));
    const person = router.state.location.pathname.split("/")[3]!;
    await router.navigate(`/returns/${KEY}/${person}/deductions`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const agreed = await within(onReturn).findByRole("heading", { name: AGREED });
    const eligible = within(onReturn).getByLabelText(SPOUSE_ELIGIBLE);
    const coverage = within(onReturn).getByLabelText(SPOUSE_COVERAGE);
    const hasHsa = within(onReturn).getByRole("heading", { name: SPOUSE_HSA });
    expect(before(eligible, coverage)).toBe(true);
    expect(before(coverage, hasHsa)).toBe(true);
    expect(before(hasHsa, agreed)).toBe(true);
    expect(within(onReturn).getByLabelText("Your share of the $8,750 family limit")).toBeTruthy();
  });
});

describe("married, both returns here: a spouse without an HSA answers on their own page (SUG-9332 H7)", () => {
  it("asks Yuri whether he was eligible, then his coverage, and gives Xena the whole family limit", async () => {
    let xena!: Person;
    let yuri!: Person;
    const { server, router } = await renderApp("/returns", {
      seed: async (s) => {
        const made = await seedYear(
          s,
          [
            { person: { name: "Xena Park", relationship: "self", birthDate: "1987-01-20" }, wages: "80000", box12W: "1200", answers: { ...NONE, ...HSA, hsaContributions: "5000", hsaCoverage: "self" } },
            { person: { name: "Yuri Park", relationship: "spouse", birthDate: "1985-04-30" }, wages: "50000", answers: { ...NONE, hasHsa: false } },
          ],
          { maritalStatus: "married", filingStatus: "joint" },
        );
        xena = made[0]!;
        yuri = made[1]!;
      },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect((await estimateOf(server)).result.people.find((each) => each.personId === yuri.id)!.missing.map((each) => each.question)).toEqual(["hdhpAllYear"]);
    await router.navigate(`/returns/${KEY}/${yuri.id}/deductions`);
    const eligible = (await screen.findByLabelText(ELIGIBLE)) as HTMLSelectElement;
    expect(screen.queryByLabelText(COVERAGE)).toBeNull();
    fireEvent.change(eligible, { target: { value: "yes" } });
    fireEvent.click(pageSave());
    const coverage = (await screen.findByLabelText(COVERAGE)) as HTMLSelectElement;
    fireEvent.change(coverage, { target: { value: "family" } });
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[yuri.id]).toMatchObject({ hasHsa: false, hdhpAllYear: "yes", hdhpCoverage: "family" });
      const xenas = estimate.result.people.find((each) => each.personId === xena.id)!;
      // Xena's $5,000 and her employer's $1,200 are within the whole $8,750: at her self-only $4,400 they would be refused.
      expect(xenas.missing).toEqual([]);
      expect(xenas.unhandled).toEqual([]);
      expect(xenas.questions).not.toContain("hsaAgreedSplit");
      expect(estimate.result.people.find((each) => each.personId === yuri.id)!.missing).toEqual([]);
    });
  });
});

describe("two activations of Save and continue in one task, with the HSA card a W-2's box 12, code W, puts on the return (F16)", () => {
  /** Alex, single, with $1,500 in box 12 of the W-2, code W, and the HSA's card not answered yet. */
  const alex = (server: TestServer) =>
    seedYear(server, [{ person: { name: "Alex Rivera", relationship: "self", birthDate: "1984-02-02" }, wages: "62000", box12W: "1500", answers: { ...NONE } }], { maritalStatus: "single" }).then(
      () => undefined,
    );
  const open = async () => {
    const rendered = await renderApp("/returns", { seed: alex });
    await waitFor(() => expect(rendered.router.state.location.pathname).toBe("/returns"));
    await rendered.router.navigate(`/returns/${KEY}`);
    await waitFor(() => expect(rendered.router.state.location.pathname).toMatch(/\/returns\/2026-us\/[^/]+\//));
    const person = rendered.router.state.location.pathname.split("/")[3]!;
    await rendered.router.navigate(`/returns/${KEY}/${person}/deductions`);
    await screen.findByRole("heading", { name: "A health savings account (HSA)" });
    return rendered;
  };
  const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const clickTwice = (button: HTMLElement) =>
    act(() => {
      button.click();
      button.click();
    });
  const cases: [string, () => void][] = [
    ["every choice made", () => {
      choose("HSA contributions for 2026 made by you, or by someone else for you, but not by your employer", "0");
      choose(COVERAGE, "self");
      choose(ELIGIBLE, "yes");
    }],
    ["the coverage not chosen", () => choose(ELIGIBLE, "yes")],
    ["a contribution typed", () => choose("HSA contributions for 2026 made by you, or by someone else for you, but not by your employer", "2000")],
  ];
  for (const [name, fill] of cases) {
    it(`sends the answers once, with no stale year: ${name}`, async () => {
      const { server } = await open();
      fill();
      choose("You took money out of an HSA in 2026", "no");
      choose("Any of these apply to your HSA", "no");
      choose("Contributions to an Archer MSA for 2026", "no");
      const revision = await revisionOf(server);
      const saves = recordSaves();
      clickTwice(screen.getByRole("button", { name: "Save and continue" }));
      await waitFor(async () => expect(await revisionOf(server)).toBe(revision + 1));
      expect(await saves.all()).toEqual([{ revision, status: 200 }]);
      expect(screen.queryByText("Someone else changed this year")).toBeNull();
    });
  }
});

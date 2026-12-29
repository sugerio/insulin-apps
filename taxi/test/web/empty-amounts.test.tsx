import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { ORIGIN, OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// An amount left empty on Income, Deductions or Credits (SUG-10053, E12r of PR #120's e2e): it is left unanswered, never
// saved as 0. Nothing is sent for it (null when an answer is stored, which the server clears); Save and continue saves
// the rest, stays and goes to it, and the step's banner and Finish name it; nothing prints. An amount typed as 0 is
// saved as 0, and a stored 0 shows as 0, so saving the step untouched keeps it. An item not added is still saved as
// none. The two amounts the return asks as figures (`required`, incident SUG-8916 D3, Chengjun Yuan's card 7351a7ae) are
// on their step like a choice: no Add, never saved as none. The US 2026 isn't open yet, so this file opens it.

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...new Set([...actual.openYears(country), ...(country === "us" ? [2026] : [])])].sort();
  return { ...actual, openYears, isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year) };
});

const KEY = "2026-us";
const ENTER = "Enter an amount to finish this step.";

type Answers = Record<string, string | boolean>;

async function call<T>(server: TestServer, method: string, path: string, body?: unknown): Promise<T> {
  const response = await server.call(method, path, { as: OWNER, body });
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
}

/** Every answer a finished 2026 return of a single Florida employee asks, with no tips, IRA or HSA. */
const FLORIDA: Answers = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false },
  ...{ hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false },
  ...{ medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false },
  ...{ livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false },
  ...{ earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", paidForCare: false },
};

/**
 * Every answer a finished 2026 return asked of Glen, single in New York outside New York City, before the two code G
 * amounts were asked: $140,000 of wages, a $4,000 Roth IRA contribution, and a federal plan's $20,000 rolled over with
 * code G. Both amounts are asked: New York with taxable code G, and a Roth modified AGI of $160,000 over $153,000.
 */
const NEW_YORK: Answers = {
  ...FLORIDA,
  ...{ hasPension: true, indirectRollover: false, hasRothContribution: true, rothContribution: "4000" },
  ...{ livedInStateAllYear: true, nyLocality: "elsewhere", nycLivingQuarters: false, yonkersLivingQuarters: false, nySalesTax: "0", nyEstimatedPayments: "0", nyPublicRetirement: "0", nyOtherAdditions: false },
  ...{ nyOtherSubtractions: false, nyGovernmentPension: "0", ny529: "0", nyRealPropertyCredit: false },
};

/** One person's 2026 return: Florida (a W-2 with $800 of cash tips in box 12, code TP) or New York (with the code G rollover), answered as given. */
async function seed(server: TestServer, state: "FL" | "NY", answers: Answers): Promise<Person> {
  const person = await call<Person>(server, "POST", "/api/people", { name: state === "FL" ? "Alex Rivera" : "Glen Park", relationship: "self", birthDate: state === "FL" ? "1985-02-02" : "1964-03-03" });
  let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: state, residentAllYear: true }] });
  const slips =
    state === "FL"
      ? [{ type: "W2", issuer: "Acme Tools", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580", "12TP": "800" } }]
      : [
          { type: "W2", issuer: "Acme Tools", boxes: { 1: "140000", 2: "25000", 4: "8680", 5: "140000", 6: "2030", 15: "NY", 16: "140000", 17: "7000" } },
          { type: "R", issuer: "Thrift Savings Plan", boxes: { 1: "20000", "2A": "20000", "7A": "G" } },
        ];
  for (const slip of slips) year = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, ...slip });
  year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers });
  await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

/** Without these keys. */
const without = (answers: Answers, ...keys: string[]): Answers => Object.fromEntries(Object.entries(answers).filter(([key]) => !keys.includes(key)));

/** The answers each save of the step sent, as the server received them. */
function recordSaves(key = KEY) {
  const send = globalThis.fetch;
  const sent: Record<string, string | boolean | null>[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, ORIGIN);
    if (init.method === "PUT" && url.pathname === `/api/years/${key}/answers`) sent.push((JSON.parse(String(init.body)) as { answers: Record<string, string | boolean | null> }).answers);
    return send(input, init);
  });
  return { sent, last: () => sent.at(-1)! };
}

async function estimateOf(server: TestServer): Promise<Estimate> {
  return call<Estimate>(server, "GET", `/api/years/${KEY}/estimate`);
}
const storedOf = async (server: TestServer, person: Person) => (await estimateOf(server)).input.answers[person.id] ?? {};
const missingOf = async (server: TestServer) => (await estimateOf(server)).result.people[0]!.missing.map((item) => item.question).sort();
const printsOf = async (server: TestServer, person: Person) => (await server.call("GET", `/api/years/${KEY}/returns/${person.id}/forms`, { as: OWNER })).status;
const revisionOf = async (server: TestServer) => (await call<TaxYear>(server, "GET", `/api/years/${KEY}`)).revision;

async function open(state: "FL" | "NY", answers: Answers, step: string) {
  let person!: Person;
  const rendered = await renderApp("/returns", { seed: async (s) => void (person = await seed(s, state, answers)) });
  await waitFor(() => expect(rendered.router.state.location.pathname).toBe("/returns"));
  await rendered.router.navigate(`/returns/${KEY}/${person.id}/${step}`);
  await screen.findByRole("region", { name: "On your return" });
  return { ...rendered, person };
}

const add = async (name: string) => fireEvent.click(within(await screen.findByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${name}` }));
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const banner = () => screen.getByText("To finish this step").closest<HTMLElement>("[role=status]")!;
/** The words under a field: why it is marked. */
const markOf = (label: string) => field(label).closest("div.flex-col")!.textContent ?? "";
const saveAndContinue = () => clickWhenEnabled(() => screen.getByRole("button", { name: "Save and continue" }));

/** Finish's "Before you file", as the page shows it. */
async function beforeYouFile(router: Awaited<ReturnType<typeof renderApp>>["router"], person: Person): Promise<string> {
  await router.navigate(`/returns/${KEY}/${person.id}/finish`);
  return (await screen.findByRole("region", { name: "Before you file" })).textContent ?? "";
}

describe("an amount left empty in a card added on Income, Deductions or Credits", () => {
  const SALES_TAX = "New York sales or use tax";

  it("is left unanswered: Save and continue sends nothing for it, stays and goes to it, and Finish and printing wait for it", async () => {
    const { server, router, person } = await open("NY", { ...without(NEW_YORK, "nySalesTax"), nyGovernmentRothRollover: "0", rothIraRollover: "0" }, "credits");
    expect(within(banner()).getByRole("button", { name: SALES_TAX })).toBeTruthy();
    await add(SALES_TAX);
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).not.toHaveProperty("nySalesTax");
    // It stays, its card still on the return and empty, marked, and focused; the banner names it.
    await waitFor(() => expect(document.activeElement).toBe(field(SALES_TAX)));
    expect(router.state.location.pathname).toMatch(/\/credits$/);
    expect(field(SALES_TAX).value).toBe("");
    expect(field(SALES_TAX).getAttribute("aria-invalid")).toBe("true");
    expect(markOf(SALES_TAX)).toContain(ENTER);
    expect(screen.queryByRole("button", { name: `Add ${SALES_TAX}` })).toBeNull();
    expect(within(banner()).getByRole("button", { name: SALES_TAX })).toBeTruthy();
    expect(within(banner()).getByText(/an amount asked for must be entered\./)).toBeTruthy();
    expect(await storedOf(server, person)).not.toHaveProperty("nySalesTax");
    expect(await missingOf(server)).toEqual(["nySalesTax"]);
    expect(await printsOf(server, person)).toBe(409);
    expect(await beforeYouFile(router, person)).toContain(`Needed: ${SALES_TAX}.`);
  });

  it("clears a stored amount emptied in its card: null is sent, the answer is gone, and the step goes to it", async () => {
    const { server, router, person } = await open("NY", { ...NEW_YORK, nySalesTax: "125", nyGovernmentRothRollover: "0", rothIraRollover: "0" }, "credits");
    expect(field(SALES_TAX).value).toBe("125");
    fireEvent.change(field(SALES_TAX), { target: { value: "" } });
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ nySalesTax: null });
    await waitFor(() => expect(document.activeElement).toBe(field(SALES_TAX)));
    expect(router.state.location.pathname).toMatch(/\/credits$/);
    expect(await storedOf(server, person)).not.toHaveProperty("nySalesTax");
    expect(await missingOf(server)).toEqual(["nySalesTax"]);
    expect(await printsOf(server, person)).toBe(409);
  });

  it("saves the rest of a Roth IRA card with its amount empty, stays and goes to it; 0 typed is saved, goes on, and shows as 0 again", async () => {
    const ROTH = "Contributions to a Roth IRA";
    const AMOUNT = "Roth IRA contributions for 2026";
    const { server, router, person } = await open("FL", FLORIDA, "deductions");
    await add(ROTH);
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ hasRothContribution: true });
    expect(saves.last()).not.toHaveProperty("rothContribution");
    await waitFor(() => expect(document.activeElement).toBe(field(AMOUNT)));
    expect(router.state.location.pathname).toMatch(/\/deductions$/);
    expect(markOf(AMOUNT)).toContain(ENTER);
    expect(within(banner()).getByRole("button", { name: AMOUNT })).toBeTruthy();
    expect(await missingOf(server)).toEqual(["rothContribution"]);
    expect(await printsOf(server, person)).toBe(409);
    expect(await beforeYouFile(router, person)).toContain(`Needed: ${AMOUNT}.`);

    // 0 typed is an answer: saved as 0, and the page goes on in one click.
    await router.navigate(`/returns/${KEY}/${person.id}/deductions`);
    fireEvent.change(await screen.findByLabelText(AMOUNT), { target: { value: "0" } });
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/credits$/));
    expect(saves.last()).toMatchObject({ hasRothContribution: true, rothContribution: "0" });
    expect(await missingOf(server)).toEqual([]);

    // Opened again, it shows 0, and saving the step untouched keeps it.
    await router.navigate(`/returns/${KEY}/${person.id}/deductions`);
    expect(((await screen.findByLabelText(AMOUNT)) as HTMLInputElement).value).toBe("0");
    const before = await revisionOf(server);
    fireEvent.click(pageSave());
    await waitFor(async () => expect(await revisionOf(server)).toBeGreaterThan(before));
    expect(saves.last()).toMatchObject({ rothContribution: "0" });
    expect(await storedOf(server, person)).toMatchObject({ hasRothContribution: true, rothContribution: "0" });
  });

  it("saves the part of a card that is filled, and goes to the one left empty", async () => {
    const SHORT = "Short-term capital loss carryover";
    const LONG = "Long-term capital loss carryover";
    const { server, router, person } = await open("FL", FLORIDA, "income");
    await add("A capital loss carried over from 2025");
    fireEvent.change(field(SHORT), { target: { value: "1200" } });
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ hasLossCarryover: true, shortLossCarryover: "1200" });
    expect(saves.last()).not.toHaveProperty("longLossCarryover");
    await waitFor(() => expect(document.activeElement).toBe(field(LONG)));
    expect(router.state.location.pathname).toMatch(/\/income$/);
    expect(markOf(LONG)).toContain(ENTER);
    expect(markOf(SHORT)).not.toContain(ENTER);
    expect(await storedOf(server, person)).toMatchObject({ hasLossCarryover: true, shortLossCarryover: "1200" });
    expect(await missingOf(server)).toEqual(["longLossCarryover"]);
  });

  it("still saves an item not added as none, and goes on in one click", async () => {
    const { server, router, person } = await open("FL", without(FLORIDA, "estimatedPayments"), "credits");
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/confirm$/));
    expect(saves.last()).toMatchObject({ estimatedPayments: "0", extensionPayment: "0" });
    expect(await missingOf(server)).toEqual([]);
    expect(await storedOf(server, person)).toMatchObject({ estimatedPayments: "0", extensionPayment: "0" });
  });

  it("saves a starting amount suggested from documents as shown, and keeps it empty once emptied and saved", async () => {
    const TIPS = "Qualified tips as an employee";
    const { server, person } = await open("FL", FLORIDA, "income");
    await add("Tips or overtime pay");
    expect(field(TIPS).value).toBe("800");
    const saves = recordSaves();
    fireEvent.click(pageSave());
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ hasTipsOrOvertime: true, qualifiedTips: "800" });
    // Emptied and saved, it is cleared, and stays empty: the suggestion isn't put back as if it were the answer.
    await waitFor(() => expect([field(TIPS).disabled, field(TIPS).value]).toEqual([false, "800"]));
    const emptied = field(TIPS);
    fireEvent.change(emptied, { target: { value: "" } });
    fireEvent.click(pageSave());
    await waitFor(() => expect(saves.sent).toHaveLength(2));
    expect(saves.last()).toMatchObject({ qualifiedTips: null });
    // The save is over once the form has started again from the year it saved (a new field), ready to change.
    await waitFor(() => expect([field(TIPS) !== emptied, field(TIPS).disabled]).toEqual([true, false]));
    expect(field(TIPS).value).toBe("");
    expect(await storedOf(server, person)).not.toHaveProperty("qualifiedTips");
  });

  it("waits only for an amount the return reads: overtime on a separate return is left unanswered, and the page goes on", async () => {
    const OVERTIME = "Qualified overtime pay";
    let person!: Person;
    const rendered = await renderApp("/returns", {
      seed: async (s) => {
        person = await call<Person>(s, "POST", "/api/people", { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" });
        // Sam is Alex's spouse, whose return isn't prepared here.
        await call<Person>(s, "POST", "/api/people", { name: "Sam Rivera", relationship: "spouse", birthDate: "1986-06-06" });
        let year = await call<TaxYear>(s, "POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
        year = await call<TaxYear>(s, "PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [{ personId: person.id, province: "FL", residentAllYear: true }] });
        year = await call<TaxYear>(s, "POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: "W2", issuer: "Acme Tools", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580", "12TP": "800" } });
        await call<TaxYear>(s, "PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers: FLORIDA });
      },
    });
    const { server, router } = rendered;
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/${KEY}/${person.id}/income`);
    await screen.findByRole("region", { name: "On your return" });
    await add("Tips or overtime pay");
    expect(field(OVERTIME).value).toBe("");
    fireEvent.change(screen.getByLabelText("Some of your tips as an employee weren't reported to your employer"), { target: { value: "no" } });
    const saves = recordSaves();
    await saveAndContinue();
    // A separate return takes no overtime deduction (Schedule 1-A), so the step and Finish don't ask it: neither does the page.
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/deductions$/));
    expect(saves.last()).toMatchObject({ hasTipsOrOvertime: true });
    expect(saves.last()).not.toHaveProperty("qualifiedOvertime");
    expect(await storedOf(server, person)).not.toHaveProperty("qualifiedOvertime");
    expect(await missingOf(server)).not.toContain("qualifiedOvertime");
  });

  it("shows a part asked only when a line isn't zero while the amount it depends on is empty, and doesn't save it once hidden", async () => {
    const CONTRIBUTIONS = "HSA contributions for 2026 made by you, or by someone else for you, but not by your employer";
    const COVERAGE = "Your high-deductible health plan covered";
    const ELIGIBLE = "Were you eligible for an HSA on the first day of every month of 2026?";
    const { router } = await open("FL", FLORIDA, "deductions");
    await add("A health savings account (HSA)");
    // Nothing entered: the line can't be worked out yet, so its parts show, and are answered.
    fireEvent.change(screen.getByLabelText(COVERAGE), { target: { value: "self" } });
    fireEvent.change(screen.getByLabelText(ELIGIBLE), { target: { value: "yes" } });
    // Nothing went in: they go, and aren't saved.
    fireEvent.change(field(CONTRIBUTIONS), { target: { value: "0" } });
    expect(screen.queryByLabelText(COVERAGE)).toBeNull();
    expect(screen.queryByLabelText(ELIGIBLE)).toBeNull();
    fireEvent.change(screen.getByLabelText("You took money out of an HSA in 2026"), { target: { value: "no" } });
    fireEvent.change(screen.getByLabelText("Any of these apply to your HSA"), { target: { value: "no" } });
    fireEvent.change(screen.getByLabelText("Contributions to an Archer MSA for 2026"), { target: { value: "no" } });
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/credits$/));
    expect(saves.last()).toMatchObject({ hasHsa: true, hsaContributions: "0", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" });
    expect(saves.last()).not.toHaveProperty("hsaCoverage");
    expect(saves.last()).not.toHaveProperty("hsaAllYear");
  });
});

describe("the code G amounts asked as figures (incident SUG-8916 D3)", () => {
  const NY_ROLLOVER =
    "Of box 2a of your Forms 1099-R with code G, the part a government plan (of New York State or a New York local government, the federal government, a U.S. territory or the District of Columbia) rolled into a Roth IRA or a Roth account in the plan";
  const ROTH_ROLLOVER = "Of box 2a of your Forms 1099-R with code G, the part rolled over into a Roth IRA";

  it("are on their steps with nothing to add, and a return saved before them, saved untouched, still waits for both and doesn't print", async () => {
    const { server, router, person } = await open("NY", NEW_YORK, "income");
    const onReturn = screen.getByRole("region", { name: "On your return" });
    expect(within(onReturn).getByRole("heading", { name: NY_ROLLOVER })).toBeTruthy();
    expect(field(NY_ROLLOVER).value).toBe("");
    // Unanswered doesn't look like 0: no grey 0 shows in the empty field.
    expect(field(NY_ROLLOVER).placeholder).toBe("");
    expect(screen.queryByRole("button", { name: `Add ${NY_ROLLOVER}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Remove ${NY_ROLLOVER}` })).toBeNull();
    const saves = recordSaves();
    let before = await revisionOf(server);
    fireEvent.click(pageSave());
    await waitFor(async () => expect(await revisionOf(server)).toBeGreaterThan(before));
    expect(saves.last()).not.toHaveProperty("nyGovernmentRothRollover");

    await router.navigate(`/returns/${KEY}/${person.id}/deductions`);
    expect((await screen.findByRole("heading", { name: ROTH_ROLLOVER })).closest("[aria-label='On your return']")).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Add ${ROTH_ROLLOVER}` })).toBeNull();
    before = await revisionOf(server);
    fireEvent.click(pageSave());
    await waitFor(async () => expect(await revisionOf(server)).toBeGreaterThan(before));
    expect(saves.last()).not.toHaveProperty("rothIraRollover");
    expect(await missingOf(server)).toEqual(["nyGovernmentRothRollover", "rothIraRollover"]);
    expect(await printsOf(server, person)).toBe(409);
  });

  it("left blank, send nothing: Save and continue stays and goes to each, and Finish lists both", async () => {
    const { server, router, person } = await open("NY", NEW_YORK, "income");
    expect(within(banner()).getByRole("button", { name: NY_ROLLOVER })).toBeTruthy();
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).not.toHaveProperty("nyGovernmentRothRollover");
    await waitFor(() => expect(document.activeElement).toBe(field(NY_ROLLOVER)));
    expect(router.state.location.pathname).toMatch(/\/income$/);
    expect(markOf(NY_ROLLOVER)).toContain(ENTER);

    await router.navigate(`/returns/${KEY}/${person.id}/deductions`);
    await screen.findByLabelText(ROTH_ROLLOVER);
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(2));
    expect(saves.last()).not.toHaveProperty("rothIraRollover");
    await waitFor(() => expect(document.activeElement).toBe(field(ROTH_ROLLOVER)));
    expect(router.state.location.pathname).toMatch(/\/deductions$/);
    expect(within(banner()).getByRole("button", { name: ROTH_ROLLOVER })).toBeTruthy();
    expect(await missingOf(server)).toEqual(["nyGovernmentRothRollover", "rothIraRollover"]);
    const finish = await beforeYouFile(router, person);
    expect(finish).toContain(`Needed: ${NY_ROLLOVER}.`);
    expect(finish).toContain(`Needed: ${ROTH_ROLLOVER}.`);
    expect(await printsOf(server, person)).toBe(409);
  });

  it("typed as 0, are saved as 0, show as 0 when the step opens again, and stay 0 when it is saved untouched", async () => {
    const { server, router, person } = await open("NY", NEW_YORK, "income");
    const saves = recordSaves();
    fireEvent.change(field(NY_ROLLOVER), { target: { value: "0" } });
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/deductions$/));
    expect(saves.last()).toMatchObject({ nyGovernmentRothRollover: "0" });
    fireEvent.change(await screen.findByLabelText(ROTH_ROLLOVER), { target: { value: "0" } });
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/credits$/));
    expect(saves.last()).toMatchObject({ rothIraRollover: "0" });
    expect(await missingOf(server)).toEqual([]);

    for (const [step, label, id] of [["income", NY_ROLLOVER, "nyGovernmentRothRollover"], ["deductions", ROTH_ROLLOVER, "rothIraRollover"]] as const) {
      await router.navigate(`/returns/${KEY}/${person.id}/${step}`);
      expect(((await screen.findByLabelText(label)) as HTMLInputElement).value).toBe("0");
      const before = await revisionOf(server);
      fireEvent.click(pageSave());
      await waitFor(async () => expect(await revisionOf(server)).toBeGreaterThan(before));
      expect(saves.last()).toMatchObject({ [id]: "0" });
    }
    expect(await storedOf(server, person)).toMatchObject({ nyGovernmentRothRollover: "0", rothIraRollover: "0" });
    expect(await missingOf(server)).toEqual([]);
  });

  it("aren't waited for once a slip changed in the same save stops asking them: box 2a set to 0 on the 1099-R's open form", async () => {
    const { server, router, person } = await open("NY", NEW_YORK, "income");
    expect(field(NY_ROLLOVER).value).toBe("");
    fireEvent.change(within(screen.getByRole("region", { name: "On your return" })).getByLabelText(/^Box 2A /), { target: { value: "0" } });
    const saves = recordSaves();
    await saveAndContinue();
    // The slip is saved first, so the return no longer reads the line 26 amount: the page goes on, and nothing is stored for it.
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/deductions$/));
    expect(saves.last()).not.toHaveProperty("nyGovernmentRothRollover");
    const estimate = await estimateOf(server);
    expect(estimate.input.slips.find((slip) => slip.type === "R")!.boxes).toMatchObject({ "2A": "0" });
    expect(estimate.input.answers[person.id]).not.toHaveProperty("nyGovernmentRothRollover");
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).not.toContain("nyGovernmentRothRollover");
  });

  it("emptied once answered, send null: the answer is gone and the step waits for it again", async () => {
    const { server, router, person } = await open("NY", { ...NEW_YORK, nyGovernmentRothRollover: "12000", rothIraRollover: "15000" }, "income");
    expect(field(NY_ROLLOVER).value).toBe("12000");
    fireEvent.change(field(NY_ROLLOVER), { target: { value: "" } });
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ nyGovernmentRothRollover: null });
    await waitFor(() => expect(document.activeElement).toBe(field(NY_ROLLOVER)));
    expect(router.state.location.pathname).toMatch(/\/income$/);
    expect(await storedOf(server, person)).not.toHaveProperty("nyGovernmentRothRollover");

    await router.navigate(`/returns/${KEY}/${person.id}/deductions`);
    const rollover = (await screen.findByLabelText(ROTH_ROLLOVER)) as HTMLInputElement;
    expect(rollover.value).toBe("15000");
    fireEvent.change(rollover, { target: { value: "" } });
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(2));
    expect(saves.last()).toMatchObject({ rothIraRollover: null });
    await waitFor(() => expect(document.activeElement).toBe(field(ROTH_ROLLOVER)));
    expect(await storedOf(server, person)).not.toHaveProperty("rothIraRollover");
    expect(await missingOf(server)).toEqual(["nyGovernmentRothRollover", "rothIraRollover"]);
    expect(await printsOf(server, person)).toBe(409);
  });
});

// New Jersey's property taxes and rent (rules/us/2026/states/nj/questions.yaml), asked as figures once the home is
// answered: a tenant who leaves the rent blank used to get it saved as 0, the return complete with no property tax
// deduction or credit and nothing said (PR #176's e2e, E12, B2). From the golden case nj-tenant-credit (a tenant paying
// $10,000 of rent), with the rent unanswered; as a homeowner, the property taxes.
describe("New Jersey's rent and property taxes, asked as figures (PR #176's e2e, B2)", () => {
  const RENT = "Rent you paid for your main home for 2026 (your share)";
  const PROPERTY_TAX = "Property taxes due and paid on your main home for 2026 (your share)";
  const tenant = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/nj-tenant-credit.json"), "utf8")) as {
    input: { people: { name: string; birthDate: string }[]; answers: { p1: Answers }; slips: { type: string; issuer: string; boxes: Record<string, string> }[] };
  };

  async function openNewJersey(answers: Answers) {
    let person!: Person;
    const rendered = await renderApp("/returns", {
      seed: async (server) => {
        const [jo] = tenant.input.people;
        person = await call<Person>(server, "POST", "/api/people", { name: jo!.name, relationship: "self", birthDate: jo!.birthDate });
        let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
        year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "NJ", residentAllYear: true }] });
        for (const slip of tenant.input.slips) year = await call<TaxYear>(server, "POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
        year = await call<TaxYear>(server, "PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers });
        await call(server, "POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
      },
    });
    await waitFor(() => expect(rendered.router.state.location.pathname).toBe("/returns"));
    await rendered.router.navigate(`/returns/${KEY}/${person.id}/deductions`);
    await screen.findByRole("region", { name: "On your return" });
    return { ...rendered, person };
  }

  it("is on Deductions for a tenant with nothing to add; left blank, Save and continue sends nothing for it, stays, and Finish and printing wait for it", async () => {
    const { server, router, person } = await openNewJersey(without(tenant.input.answers.p1, "njRent"));
    expect(within(screen.getByRole("region", { name: "On your return" })).getByRole("heading", { name: RENT })).toBeTruthy();
    expect(field(RENT).value).toBe("");
    expect(screen.queryByRole("button", { name: `Add ${RENT}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Remove ${RENT}` })).toBeNull();
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).not.toHaveProperty("njRent");
    await waitFor(() => expect(document.activeElement).toBe(field(RENT)));
    expect(router.state.location.pathname).toMatch(/\/deductions$/);
    expect(markOf(RENT)).toContain(ENTER);
    expect(await storedOf(server, person)).not.toHaveProperty("njRent");
    expect(await missingOf(server)).toEqual(["njRent"]);
    expect(await printsOf(server, person)).toBe(409);
    expect(await beforeYouFile(router, person)).toContain(`Needed: ${RENT}.`);
  });

  it("asks a homeowner's property taxes the same way, and takes 0 typed as an answer", async () => {
    const { server, router, person } = await openNewJersey({ ...without(tenant.input.answers.p1, "njRent"), njHomeStatus: "homeowner" });
    expect(within(screen.getByRole("region", { name: "On your return" })).getByRole("heading", { name: PROPERTY_TAX })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Add ${PROPERTY_TAX}` })).toBeNull();
    expect(screen.queryByLabelText(RENT)).toBeNull();
    const saves = recordSaves();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).not.toHaveProperty("njPropertyTax");
    await waitFor(() => expect(document.activeElement).toBe(field(PROPERTY_TAX)));
    expect(await missingOf(server)).toEqual(["njPropertyTax"]);
    fireEvent.change(field(PROPERTY_TAX), { target: { value: "0" } });
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/credits$/));
    expect(saves.last()).toMatchObject({ njPropertyTax: "0" });
    expect(await missingOf(server)).toEqual([]);
    expect(await storedOf(server, person)).toMatchObject({ njHomeStatus: "homeowner", njPropertyTax: "0" });
  });
});

describe("an amount shown with its receipts (Canada 2026)", () => {
  const MEDICAL = "Not on an uploaded receipt";

  /** Alex, single in Ontario, with a T4 and a $300 medical receipt, answered as given. */
  async function seedOntario(server: TestServer, answers: Answers): Promise<Person> {
    const alex = await call<Person>(server, "POST", "/api/people", { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" });
    let year = await call<TaxYear>(server, "POST", "/api/years", { year: 2026, country: "ca", people: [alex.id] });
    year = await call<TaxYear>(server, "PUT", "/api/years/2026-ca/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] });
    year = await call<TaxYear>(server, "POST", "/api/years/2026-ca/slips", { revision: year.revision, personId: alex.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } });
    year = await call<TaxYear>(server, "POST", "/api/years/2026-ca/slips", { revision: year.revision, personId: alex.id, type: "MEDICAL", issuer: "Lakeview Pharmacy", boxes: { 1: "300" } });
    if (Object.keys(answers).length > 0) await call<TaxYear>(server, "PUT", "/api/years/2026-ca/answers", { revision: year.revision, personId: alex.id, answers });
    return alex;
  }

  async function openCredits(answers: Answers) {
    let alex!: Person;
    const rendered = await renderApp("/returns", { seed: async (s) => void (alex = await seedOntario(s, answers)) });
    await waitFor(() => expect(rendered.router.state.location.pathname).toBe("/returns"));
    await rendered.router.navigate(`/returns/2026-ca/${alex.id}/credits`);
    await screen.findByLabelText(MEDICAL);
    return { ...rendered, alex };
  }
  const stored = async (server: TestServer, alex: Person) => ((await call<Estimate>(server, "GET", "/api/years/2026-ca/estimate")).input.answers[alex.id] ?? {});

  it("shows a stored 0 as 0, and keeps it when the step is saved untouched", async () => {
    const { server, alex } = await openCredits({ medicalExpenses: "0" });
    expect(field(MEDICAL).value).toBe("0");
    const saves = recordSaves("2026-ca");
    fireEvent.click(pageSave());
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ medicalExpenses: "0" });
    expect(await stored(server, alex)).toMatchObject({ medicalExpenses: "0" });
  });

  it("keeps the card on the return, its amount empty, once its last receipt is removed, and never saves it as 0", async () => {
    const { server, router, alex } = await openCredits({});
    const saves = recordSaves("2026-ca");
    fireEvent.click(screen.getByRole("button", { name: "Remove Medical expense receipt from Lakeview Pharmacy" }));
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).not.toHaveProperty("medicalExpenses");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove Medical expense receipt from Lakeview Pharmacy" })).toBeNull());
    await waitFor(() => expect(field(MEDICAL).disabled).toBe(false));
    expect(field(MEDICAL).value).toBe("");
    expect(screen.queryByRole("button", { name: "Add Medical expenses" })).toBeNull();
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(2));
    expect(saves.last()).not.toHaveProperty("medicalExpenses");
    await waitFor(() => expect(document.activeElement).toBe(field(MEDICAL)));
    expect(router.state.location.pathname).toMatch(/\/credits$/);
    expect(markOf(MEDICAL)).toContain(ENTER);
    expect(await stored(server, alex)).not.toHaveProperty("medicalExpenses");
  });
});

describe("the words that mark an amount left empty (Canada 2026)", () => {
  const LIMIT = "Most capital cost allowance to claim, if less than the maximum";

  it("don't say what 0 means, which the field's help says: 0 claims the most capital cost allowance", async () => {
    let alex!: Person;
    const { server, router } = await renderApp("/returns", {
      seed: async (s) => {
        alex = await call<Person>(s, "POST", "/api/people", { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" });
        let year = await call<TaxYear>(s, "POST", "/api/years", { year: 2026, country: "ca", people: [alex.id] });
        year = await call<TaxYear>(s, "PUT", "/api/years/2026-ca/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] });
        await call<TaxYear>(s, "POST", "/api/years/2026-ca/slips", { revision: year.revision, personId: alex.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } });
      },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/2026-ca/${alex.id}/income`);
    await add("Rental income");
    fireEvent.change(field("Rents received"), { target: { value: "18000" } });
    fireEvent.change(field("Rental expenses"), { target: { value: "6000" } });
    fireEvent.change(field("Capital cost allowance"), { target: { value: "class1" } });
    for (const label of ["Undepreciated capital cost at the start of 2026", "Property bought and put in use in 2026", "Property of the class sold in 2026"]) {
      fireEvent.change(await screen.findByLabelText(label), { target: { value: label.startsWith("Undepreciated") ? "200000" : "0" } });
    }
    const saves = recordSaves("2026-ca");
    await saveAndContinue();
    await waitFor(() => expect(saves.sent).toHaveLength(1));
    expect(saves.last()).toMatchObject({ hasRentalIncome: true, rentalCcaClass: "class1", rentalCcaAdditions: "0" });
    expect(saves.last()).not.toHaveProperty("rentalCcaLimit");
    await waitFor(() => expect(document.activeElement).toBe(field(LIMIT)));
    expect(router.state.location.pathname).toMatch(/\/income$/);
    // Someone who wants none must not read "0 if none" beside a help that says 0 claims the most.
    expect(markOf(LIMIT)).toContain(ENTER);
    expect(markOf(LIMIT)).toContain("Enter 0 to claim the most allowed.");
    expect(markOf(LIMIT)).not.toContain("0 if none");
    expect(within(banner()).getByRole("button", { name: LIMIT })).toBeTruthy();
    expect(banner().textContent).not.toContain("0 if none");
    const estimate = await call<Estimate>(server, "GET", "/api/years/2026-ca/estimate");
    expect(estimate.input.answers[alex.id]).not.toHaveProperty("rentalCcaLimit");
  });
});

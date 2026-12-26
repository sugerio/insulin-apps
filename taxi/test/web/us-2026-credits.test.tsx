import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Schedule 3-A's questions on Credits (SUG-4237, review findings F1 and F3 of PR #92). The US 2026 isn't open yet, so
// this file opens it, as a later year's tests open theirs (test/support/later-year.ts): the year's own rules, open for
// the United States too. Lines 7 and 8 have no default (Chengjun Yuan's Q1a on SUG-4246; TD 10064, preamble, part F):
// leaving one isn't a No, so saving keeps it unanswered and the step says so.

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...new Set([...actual.openYears(country), ...(country === "us" ? [2026] : [])])].sort();
  return { ...actual, openYears, isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year) };
});

const KEY = "2026-us";
const LINE_7 = "Do you want to receive your federal public benefit?";

/**
 * Rosa, head of household with two children and $25,000 of wages (the golden case public-benefit-eligible): a federal
 * public benefit of $10,452 on Schedule 3-A line 6. Every answer is given but lines 7 and 8.
 */
async function seedRosa(server: TestServer): Promise<{ rosa: Person }> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const rosa = await call<Person>("POST", "/api/people", { name: "Rosa Vega", relationship: "self", birthDate: "1990-05-05" });
  const leo = await call<Person>("POST", "/api/people", { name: "Leo Vega", relationship: "child", birthDate: "2019-02-02" });
  const mia = await call<Person>("POST", "/api/people", { name: "Mia Vega", relationship: "child", birthDate: "2022-08-08" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [rosa.id, leo.id, mia.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: rosa.id, province: "FL", residentAllYear: true }] });
  const boxes = { 1: "25000", 2: "500", 4: "1550", 5: "25000", 6: "362.50" };
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: rosa.id, type: "W2", issuer: "Clinic", boxes });
  const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
  for (const kid of [leo, mia]) year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: kid.id, answers: child });
  const answers = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false, hasOtherIncome: false, paidForCare: false, paidHalfOfHome: true, hasValidSSN: true },
    ...{ registeredPartnerInCommunityState: false, livedInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false, qualifyingChildOfOther: "no" },
  };
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: rosa.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return { rosa };
}

async function storedAnswers(server: TestServer, personId: string): Promise<Record<string, unknown>> {
  const estimate = (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as { input: { answers: Record<string, Record<string, unknown>> } };
  return estimate.input.answers[personId] ?? {};
}

/** Rosa's Credits page, with her year seeded. */
async function openCredits() {
  let rosa!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void ({ rosa } = await seedRosa(s)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${rosa.id}/credits`);
  return { server, router, rosa };
}

describe("Schedule 3-A's questions on Credits", () => {
  it("asks line 7 on the return, never as something to add", async () => {
    await openCredits();
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const line7 = await within(onReturn).findByLabelText(LINE_7);
    expect((line7 as HTMLSelectElement).value).toBe("");
    // Not a thing to add: a No declines the benefit, so it is never what isn't added, and it can't be removed.
    expect(screen.queryByRole("button", { name: `Add ${LINE_7}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Remove ${LINE_7}` })).toBeNull();
  });

  it("shows line 6 from the return without explaining it", async () => {
    // Line 6's explanation writes out everything it reads, each time it is read: about two million values for Rosa. The
    // step shows its amount on each render, and only a line opened on the Estimate or Finish is explained. Every
    // explanation is written by explainKey, a private method.
    const explain = vi.spyOn(Evaluation.prototype as unknown as { explainKey: () => unknown }, "explainKey");
    await openCredits();
    const fromSlips = await screen.findByRole("region", { name: "From your slips" });
    expect(within(fromSlips).getByText("Federal public benefit (Schedule 3-A, line 6)").closest("li")!.textContent).toContain("$10,452.00");
    expect(explain).not.toHaveBeenCalled();
  });

  it("saves the rest without line 7, and Save and continue stays and goes to it", async () => {
    const { server, router, rosa } = await openCredits();
    await screen.findByLabelText(LINE_7);
    const revision = async () => ((await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear).revision;
    const before = await revision();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Saved: the year has a new revision, and line 7 is still unanswered.
    await waitFor(async () => expect(await revision()).toBeGreaterThan(before));
    expect(screen.queryByText("That didn't work")).toBeNull();
    expect(await storedAnswers(server, rosa.id)).not.toHaveProperty("wantsPublicBenefit");
    // The step isn't done: it says what is left, and Save and continue goes to the choice instead of on.
    fireEvent.click(await screen.findByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Choose one to finish this step.")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/returns/${KEY}/${rosa.id}/credits`);
    expect(within(screen.getByText("To finish this step").closest<HTMLElement>("[role=status]")!).getByRole("button", { name: LINE_7 })).toBeTruthy();
    // A Yes asks line 8, in this return's words: a single filer's own status. (Each save starts the form again.)
    fireEvent.change(screen.getByLabelText(LINE_7), { target: { value: "yes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const line8 = await screen.findByLabelText("Are you a U.S. citizen, U.S. national, or qualified alien?");
    expect(await storedAnswers(server, rosa.id)).toMatchObject({ wantsPublicBenefit: "yes" });
    expect(await storedAnswers(server, rosa.id)).not.toHaveProperty("publicBenefitEligible");
    fireEvent.change(line8, { target: { value: "no" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/${KEY}/${rosa.id}/confirm`));
    expect(await storedAnswers(server, rosa.id)).toMatchObject({ wantsPublicBenefit: "yes", publicBenefitEligible: "no" });
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Form FTB 3532's questions on Personal info (incident SUG-9223, Build C SUG-9232; figures, SUG-9177 §1 and §4), each
// asked only where the figures say: line 5's days where the months don't settle them (a baby born before July with
// exactly 7 months too, alive or not: tax check SUG-14764, M1), whether someone died only of the person named, not born
// in the year, with 7 months or fewer, the time since a birth in the second half of the year, how a divorced filer's
// marriage ended, and, where line 1 is d, whether a spouse or former spouse lived in the home, whose Yes is refused. A
// 2026 return: the rules are 2025's too. People, employers and amounts are fictional.

const KEY = "2026-us";
const DAYS = "Number of days they lived with you in 2026";
const DIED = "Died during 2026";
const SINCE_BIRTH = "Your home was their main home all the time since they were born";
const ENDED = "How your marriage ended";
const SPOUSE_IN_HOME = "Lived in your home at the same time as your spouse or former spouse, at some time in 2026";

/** No 2026 California form is printed: nothing is downloaded here. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

const YOU = { hasWages: true, hasValidSSN: true, livedInStateAllYear: true, caFullYearCoverage: true, caUseTax: "0", caEstimatedPayments: "0", paidHalfOfHome: true, died: "no", estimatedPayments: "0", extensionPayment: "0" };
const CHILD = { relationship: "child", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, grossIncome: "0" };

interface Seed {
  maritalStatus?: string;
  state?: string;
  you?: Record<string, string | boolean>;
  dependant: { name: string; birthDate: string; relationship?: string; answers: Record<string, string | boolean> };
  /** Questions left for the page to ask. */
  unanswered: string[];
}

/**
 * Noor, in `state` (California) for 2026 with one W-2 and one dependant: every other question the engine asks answered
 * No (or 0 for an amount), and the slip confirmed.
 */
async function seed(server: TestServer, options: Seed) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    const json = await response.json();
    expect(response.status, `${method} ${path}: ${JSON.stringify(json)}`).toBeLessThan(300);
    return json as T;
  };
  const state = options.state ?? "CA";
  const noor = await call<Person>("POST", "/api/people", { name: "Noor Haddad", relationship: "self", birthDate: "1984-05-21" });
  const kid = await call<Person>("POST", "/api/people", { name: options.dependant.name, relationship: options.dependant.relationship ?? "child", birthDate: options.dependant.birthDate });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [noor.id, kid.id] });
  taxYear = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, { revision: taxYear.revision, maritalStatus: options.maritalStatus ?? "single", adults: [{ personId: noor.id, province: state, residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, {
    revision: taxYear.revision,
    personId: noor.id,
    type: "W2",
    issuer: "Bayview Clinic",
    boxes: { 1: "58000", 2: "4600", 4: "3596", 5: "58000", 6: "841", 15: state, 16: "58000", ...(state === "CA" ? { 17: "1400" } : {}) },
  });
  taxYear = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: noor.id, answers: { ...YOU, ...options.you } });
  taxYear = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: kid.id, answers: options.dependant.answers });
  for (let round = 0; round < 6; round += 1) {
    const { result } = await call<Estimate>("GET", `/api/years/${KEY}/estimate`);
    const left = <T extends { question: string }>(items: T[]) => items.filter((each) => !options.unanswered.includes(each.question) && !each.question.startsWith("slips."));
    const person = result.people[0]!;
    const yours = Object.fromEntries([...left(person.estimates).map((each) => [each.question, each.assumed]), ...left(person.missing).map((each) => [each.question, false])]);
    const theirs = Object.fromEntries(left(result.dependants[0]?.missing ?? []).map((each) => [each.question, each.question === "grossIncome" ? "0" : false]));
    if (Object.keys(yours).length === 0 && Object.keys(theirs).length === 0) break;
    if (Object.keys(yours).length > 0) taxYear = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: noor.id, answers: yours });
    if (Object.keys(theirs).length > 0) taxYear = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: taxYear.revision, personId: kid.id, answers: theirs });
  }
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: taxYear.revision });
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const cardOf = async (name: string) => (await screen.findByRole("heading", { name: `Dependant: ${name}` })).closest<HTMLElement>("[data-slot=card]")!;

describe("form FTB 3532's questions on Personal info (SUG-9232)", () => {
  it("asks a niece's days with you where her months don't settle line 5, and not whether she died", async () => {
    const { server } = await renderApp(`/returns/${KEY}/personal`, {
      seed: (s) => seed(s, { dependant: { name: "Elena Moreno", birthDate: "2012-01-15", answers: { ...CHILD, relationship: "descendant", monthsWithYou: "9" } }, unanswered: ["daysWithYou"] }),
      server: { forms: noForms },
    });
    const card = await cardOf("Elena Moreno");
    const days = (await within(card).findByRole("textbox", { name: DAYS })) as HTMLInputElement;
    expect(within(card).queryByRole("radiogroup", { name: DIED })).toBeNull();
    expect(within(card).queryByRole("radiogroup", { name: SINCE_BIRTH })).toBeNull();
    fireEvent.change(days, { target: { value: "275" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ daysWithYou: "275" });
      expect(estimate.result.people[0]!.unhandled).toEqual([]);
    });
  });

  it("asks a baby born in March with 7 months the days, not whether she died, and refuses 178 days (California's 183)", async () => {
    const { server } = await renderApp(`/returns/${KEY}/personal`, {
      seed: (s) => seed(s, { dependant: { name: "Tilde Haddad", birthDate: "2026-03-10", answers: { ...CHILD, monthsWithYou: "7" } }, unanswered: ["daysWithYou", "diedInYear"] }),
      server: { forms: noForms },
    });
    const card = await cardOf("Tilde Haddad");
    const days = (await within(card).findByRole("textbox", { name: DAYS })) as HTMLInputElement;
    expect(within(card).queryByRole("radiogroup", { name: DIED })).toBeNull();
    expect(within(card).queryByRole("radiogroup", { name: SINCE_BIRTH })).toBeNull();
    fireEvent.change(days, { target: { value: "178" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ daysWithYou: "178" });
      expect(estimate.input.family.dependants[0]!.answers).not.toHaveProperty("diedInYear");
      expect(estimate.result.dependants[0]!.missing).toEqual([]);
      expect(estimate.result.people[0]!.unhandled).toEqual([
        "FTB 3532: California counts head of household through a qualifying person who lives with you only if your home was their main home at least 183 days of 2026 or, for someone born or who died in 2026 who was alive for half of 2026 or less, all of the time they were alive; and you file California with the federal return's status. This app doesn't prepare that return yet",
      ]);
    });
  });

  it("asks whether someone died only of the person named with 7 months or fewer: a father who lived in his own home", async () => {
    const { server } = await renderApp(`/returns/${KEY}/personal`, {
      seed: (s) =>
        seed(s, {
          dependant: {
            name: "Walt Haddad",
            birthDate: "1948-11-02",
            relationship: "other_dependant",
            answers: { relationship: "parent", parentKind: "fatherMother", monthsWithYou: "0", grossIncome: "3900", supportedByYou: true, paidHalfOfParentHome: true, filedJointReturn: false, citizenOrResident: true, hasSSN: true, disabled: false },
          },
          unanswered: ["diedInYear"],
        }),
      server: { forms: noForms },
    });
    const card = await cardOf("Walt Haddad");
    const died = await within(card).findByRole("radiogroup", { name: DIED });
    expect(within(card).queryByRole("textbox", { name: DAYS })).toBeNull();
    fireEvent.click(within(died).getByRole("radio", { name: "Yes" }));
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ diedInYear: true });
      expect(estimate.result.dependants[0]!.missing).toEqual([]);
    });
  });

  it("asks a baby born in September whether your home was theirs since the birth, and neither the days nor a death", async () => {
    const { server } = await renderApp(`/returns/${KEY}/personal`, {
      seed: (s) => seed(s, { dependant: { name: "Sofia Haddad", birthDate: "2026-09-10", answers: { ...CHILD, monthsWithYou: "4" } }, unanswered: ["withYouSinceBirth"] }),
      server: { forms: noForms },
    });
    const card = await cardOf("Sofia Haddad");
    const since = await within(card).findByRole("radiogroup", { name: SINCE_BIRTH });
    expect(within(card).queryByRole("textbox", { name: DAYS })).toBeNull();
    expect(within(card).queryByRole("radiogroup", { name: DIED })).toBeNull();
    fireEvent.click(within(since).getByRole("radio", { name: "Yes" }));
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect((await estimateOf(server)).input.family.dependants[0]!.answers).toMatchObject({ withYouSinceBirth: true }));
  });

  it("asks a divorced filer how the marriage ended, and, for a divorce in the year, whether the former spouse lived in the home, refusing a Yes", async () => {
    const { server } = await renderApp(`/returns/${KEY}/personal`, {
      seed: (s) => seed(s, { maritalStatus: "divorced", dependant: { name: "Nora Haddad", birthDate: "2017-02-11", answers: { ...CHILD, monthsWithYou: "12" } }, unanswered: ["marriageEnded", "spouseInHome"] }),
      server: { forms: noForms },
    });
    const ended = (await screen.findByRole("combobox", { name: ENDED })) as HTMLSelectElement;
    expect([...ended.options].map((option) => option.textContent)).toEqual([
      "Choose…",
      "By a final decree of divorce before 2026: you weren't married at any time in 2026",
      "By a final decree of divorce in 2026",
      "It was annulled",
    ]);
    expect(within(await cardOf("Nora Haddad")).queryByRole("radiogroup", { name: SPOUSE_IN_HOME })).toBeNull();
    fireEvent.change(ended, { target: { value: "decree" } });
    await clickWhenEnabled(pageSave);
    // Saved, the page draws the card again: only Nora is asked it.
    const home = await screen.findByRole("radiogroup", { name: SPOUSE_IN_HOME }, { timeout: 5000 });
    expect(within(await cardOf("Nora Haddad")).getByRole("radiogroup", { name: SPOUSE_IN_HOME })).toBe(home);
    fireEvent.click(within(home).getByRole("radio", { name: "Yes" }));
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const estimate = await estimateOf(server);
      expect(estimate.input.answers[Object.keys(estimate.input.answers)[0]!]).toMatchObject({ marriageEnded: "decree" });
      expect(estimate.result.people[0]!.unhandled).toEqual([
        "Your spouse or former spouse lived in your home in 2026 at the same time as the person who qualifies you for head of household, and California's FTB 3532 may then count only half of those days on line 5. This app doesn't work out that count yet, which doesn't mean you don't qualify as head of household",
      ]);
    });
  });

  it("asks none of them of a head of household outside California", async () => {
    await renderApp(`/returns/${KEY}/personal`, {
      seed: (s) => seed(s, { state: "TX", maritalStatus: "divorced", dependant: { name: "Elena Moreno", birthDate: "2012-01-15", answers: { ...CHILD, relationship: "descendant", monthsWithYou: "9" } }, unanswered: [] }),
      server: { forms: noForms },
    });
    const card = await cardOf("Elena Moreno");
    expect(within(card).queryByRole("textbox", { name: DAYS })).toBeNull();
    expect(within(card).queryByRole("radiogroup", { name: SPOUSE_IN_HOME })).toBeNull();
    expect(screen.queryByRole("combobox", { name: ENDED })).toBeNull();
  });
});

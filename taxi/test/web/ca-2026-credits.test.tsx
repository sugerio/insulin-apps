import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// What the 2026 California return asks on Credits and refuses (SUG-9213; rules/us/2026/states/ca/california.yaml,
// CALSCOPE.credits): the Joint Custody Head of Household credit of a Single filer, the Senior Head of Household credit of
// someone 65 or older, and the prior year AMT credit (FTB 3510), each asked where it could reduce the tax; a Yes added
// there is saved and refused on Finish, so nothing prints. Finish also says when a W-2 has wages without California's
// state boxes (rules/us/2026/california.yaml), and warns of California's estimated tax penalty (FTB 5805). People,
// employers and amounts are fictional.

const JOINT_CUSTODY_ASK =
  "A child, stepchild or grandchild of yours lived in your home 146 to 219 days in 2026, under a custody decree or a written separation agreement, and you paid more than half the cost of keeping up that home";
const SENIOR_ASK = "You were head of household for 2025 or the year before, keeping a home for a qualifying person who died in one of those two years";
const AMT_ASK =
  "You have a California credit for alternative minimum tax carried over from 2025, or you paid California alternative minimum tax for 2025 (Schedule P (540))";

/** No 2026 form is out, and a refused return prints nothing: no form is downloaded here. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Lena, single in California for 2026, born `birthDate`, with one W-2 (`boxes`): every question answered as the engine
 * assumes it (no to those it can't) but those in `unanswered`, and the slip confirmed.
 */
async function seed(server: TestServer, options: { unanswered?: string[]; birthDate?: string; boxes?: Record<string, string> } = {}) {
  const unanswered = options.unanswered ?? [];
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const lena = await call<Person>("POST", "/api/people", { name: "Lena Ortiz", relationship: "self", birthDate: options.birthDate ?? "1980-03-14" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [lena.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: lena.id, province: "CA", residentAllYear: true }] });
  const boxes = options.boxes ?? { 1: "52000", 2: "4800", 4: "3224", 5: "52000", 6: "754", 15: "CA", 16: "52000", 17: "1900" };
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: lena.id, type: "W2", issuer: "Pacific Tile Co.", boxes });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: lena.id, answers: CALIFORNIAN });
  for (let round = 0; round < 5; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => !unanswered.includes(question as string)),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: lena.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

/** What Lena answers first: she lived in California all year with health coverage, and owes no use tax. */
const CALIFORNIAN = { hasWages: true, hasValidSSN: true, livedInStateAllYear: true, caFullYearCoverage: true, caUseTax: "0", caEstimatedPayments: "0", qualifyingChildOfOther: "no", wantsPublicBenefit: "no" };

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

/** Finish says why the return can't be printed, and offers no download. */
async function refusedOnFinish(message: string) {
  const before = await screen.findByRole("region", { name: "Before you file" });
  expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(message);
  const forms = screen.getByRole("region", { name: "Your forms" });
  expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
  expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
}

describe("the 2026 California return's credits Taxi doesn't work out, on Credits and Finish", () => {
  const CASES = [
    {
      what: "the Joint Custody Head of Household credit of a Single filer",
      question: "caJointCustody",
      ask: JOINT_CUSTODY_ASK,
      help: "This can give the Credit for Joint Custody Head of Household (Form 540, line 43, code 170): 30% of your tax, up to $631.",
      refused: "The Credit for Joint Custody Head of Household (Form 540, line 43, code 170) isn't worked out by this app",
    },
    {
      what: "the Senior Head of Household credit of someone 65 or older",
      question: "caSeniorHeadOfHousehold",
      birthDate: "1959-09-09",
      ask: SENIOR_ASK,
      help: "At 65 or older, with California AGI of $102,006 or less, this can give the Credit for Senior Head of Household (Form 540, line 43, code 163): 2% of your taxable income, up to $1,923.",
      refused: "The Credit for Senior Head of Household (Form 540, line 43, code 163) isn't worked out by this app",
    },
    {
      what: "the prior year AMT credit (FTB 3510)",
      question: "caPriorYearAmt",
      ask: AMT_ASK,
      help: "Either can give a credit for prior year alternative minimum tax (form FTB 3510) when you owe no California alternative minimum tax for 2026.",
      refused: "The credit for prior year alternative minimum tax (form FTB 3510, code 188) isn't worked out by this app",
    },
  ];
  for (const each of CASES) {
    it(`asks on Credits about ${each.what}, and a yes added there is refused on Finish, which prints nothing`, async () => {
      const { server, router } = await renderApp("/returns/2026-us/credits", {
        seed: (s) => seed(s, { unanswered: [each.question], ...(each.birthDate ? { birthDate: each.birthDate } : {}) }),
        server: { forms: noForms },
      });
      const add = await screen.findByRole("region", { name: "Add to your return" });
      const button = within(add).getByRole("button", { name: `Add ${each.ask}` });
      expect(button.textContent).toContain(each.help);
      fireEvent.click(button);
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server)).toMatchObject({ [each.question]: true }));
      await router.navigate(router.state.location.pathname.replace(/credits$/, "finish"));
      await refusedOnFinish(each.refused);
    });
  }

  it("asks someone under 65 nothing of the Senior Head of Household credit", async () => {
    await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, { unanswered: ["caSeniorHeadOfHousehold", "caJointCustody"] }), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: `Add ${JOINT_CUSTODY_ASK}` })).toBeTruthy();
    expect(within(add).queryByRole("button", { name: `Add ${SENIOR_ASK}` })).toBeNull();
  });
});

describe("Finish on a 2026 California return", () => {
  it("says when a W-2 has wages without California's state boxes", async () => {
    // $9,000 of wages, no state boxes: no California earned income, so no California EITC.
    await renderApp("/returns/2026-us/finish", { seed: (s) => seed(s, { boxes: { 1: "9000", 2: "0", 4: "558", 5: "9000", 6: "130.5" } }), server: { forms: noForms } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notes = within(forms).getByRole("list", { name: "Notes on filing" });
    expect(within(notes).getByText(/^A W-2 on your return shows wages in box 1 that its state boxes don't show as California wages \(box 15 CA and box 16\)/).textContent).toContain(
      "if the work was in California, check the state boxes of each W-2 at Confirm.",
    );
  });

  it("warns of California's estimated tax penalty (FTB 5805) when $500 or more of California tax is due", async () => {
    // $52,000 of wages with only $100 of California tax withheld.
    await renderApp("/returns/2026-us/finish", {
      seed: (s) => seed(s, { boxes: { 1: "52000", 2: "4800", 4: "3224", 5: "52000", 6: "754", 15: "CA", 16: "52000", 17: "100" } }),
      server: { forms: noForms },
    });
    const hints = await screen.findByRole("list", { name: "Hints" });
    expect(within(hints).getByText("You may owe California a penalty for paying too little during the year")).toBeTruthy();
    expect(within(hints).getByText(/This app doesn't work out the penalty \(form FTB 5805\): leave line 113 blank\./)).toBeTruthy();
  });
});

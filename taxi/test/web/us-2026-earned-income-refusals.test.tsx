import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The W-2 facts the 2026 US return refuses (SUG-9845; rules/us/2025/screening.yaml SCOPE.w2): Income asks about excess
// deferrals only over the lowest plan limit, a yes added there is saved and refused on Finish, and a W-2 code that
// changes the return beyond box 1 is refused there too, so nothing prints. So is a yes to Medicaid waiver payments,
// asked of someone with W-2 wages (federal.yaml SCOPE.medicaidWaiver). The United States' 2026 is opened here as it
// will be once its rules are all in (shared/rules/index.ts keeps it closed until then). People, employers and amounts are
// fictional.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => {
  const rules = await actual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: Country) => [...rules.openYears(country), ...(country === "us" ? [2026] : [])];
  return { ...rules, openYears, isOpen: (country: Country, year: number) => openYears(country).includes(year) };
});

const ASK = "Your elective deferrals for 2026 were more than your plan's limit (an excess deferral)";
const EXCESS = "Elective deferrals over the plan limit go on Form 1040, line 1h, which this app doesn't work out yet";
const COMBAT =
  "A W-2 shows box 12 code Q: nontaxable combat pay counts as earned income for the additional child tax credit and an IRA, and you can choose to count it for the earned income credit (Form 1040, line 1i) and the child and dependent care credit. This app doesn't work it out yet";

const MEDICAID_ASK = "You received Medicaid waiver payments in 2026 for caring for someone who lived in your home with you";
const MEDICAID =
  "Medicaid waiver payments for caring for someone who lived in your home with you may be nontaxable: the nontaxable part comes off on Schedule 1, line 8s, or as a Schedule C expense in a home care business, and you can choose to count it as earned income for the earned income credit and the additional child tax credit. This app doesn't work these out yet";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Taylor, single in Florida for 2026, with one W-2 of these boxes: every question answered as the engine assumes it (no
 * to those it can't) but those in `unanswered`, and the slip confirmed.
 */
async function seed(server: TestServer, boxes: Record<string, string>, unanswered: string[] = []) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const taylor = await call<Person>("POST", "/api/people", { name: "Taylor Brandt", relationship: "self", birthDate: "1981-03-03" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [taylor.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: taylor.id, province: "FL", residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: taylor.id, type: "W2", issuer: "Orchard Systems", boxes });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: taylor.id, answers: { hasWages: true, hasValidSSN: true } });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, each.question === "saverDistributions" ? "0" : false])].filter(([question]) => !unanswered.includes(question as string)),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: taylor.id, answers: assumed });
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
  expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
}

describe("the 2026 W-2 facts the return refuses", () => {
  it("asks on Income about excess deferrals over the lowest plan limit, and a yes added there is refused on Finish, which prints nothing", async () => {
    // $26,500 of 401(k) deferrals (code D) with one employer: over $17,000, so the question is asked.
    const boxes = { 1: "70000", 2: "8000", 4: "4340", 5: "96500", 6: "1399.25", "12D": "26500" };
    const { server, router } = await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, boxes, ["excessDeferrals"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${ASK}` });
    expect(button.textContent).toContain("Box 12 codes D, E, F, G, S, AA, BB and EE are what you put into employer retirement plans from your pay.");
    expect(button.textContent).toContain("answer No: those are already in box 1.");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ excessDeferrals: true }));
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    await refusedOnFinish(EXCESS);
  });

  it("doesn't ask about excess deferrals at or under the limit, and refuses a W-2 with code Q (combat pay) on Finish", async () => {
    const boxes = { 1: "40000", 2: "3000", 4: "2480", 5: "40000", 6: "580", "12D": "17000", "12Q": "9000" };
    const { router } = await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, boxes), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: "Add Other income" })).toBeTruthy();
    expect(within(add).queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    await refusedOnFinish(COMBAT);
  });

  it("asks on Income about Medicaid waiver payments with a W-2, and a yes added there is refused on Finish, which prints nothing", async () => {
    const boxes = { 1: "30000", 2: "2400", 4: "1860", 5: "30000", 6: "435" };
    const { server, router } = await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, boxes, ["medicaidWaiverPayments"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${MEDICAID_ASK}` });
    expect(button.textContent).toContain("Payments from a state Medicaid waiver program for care you gave someone living in your home with you may be nontaxable.");
    expect(button.textContent).toContain("If they appear only in box 12 of your W-2 with code II, answer No: that code has its own message.");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ medicaidWaiverPayments: true }));
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    await refusedOnFinish(MEDICAID);
  });
});

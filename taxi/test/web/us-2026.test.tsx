import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, SlipList, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { stateFixture, stateFolders } from "../support/state-fixtures.ts";
import { catchDownloads, clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The United States' 2026, open: Returns offers it beside Canada's, a single California resident fills in Personal info
// and a W-2 and sees the federal and the California estimates, and Finish names the 2025 forms that aren't out for 2026
// yet by agency (the IRS's Form 1040, the Franchise Tax Board's Form 540) and downloads the worksheet alone. The real
// rules and the real year gate: nothing here is mocked. People, employers and amounts are fictional.

const YEAR = 2026;
const NAME = "Dana Okafor";

/** No 2026 form is out, so printing a 2026 return downloads none: a download would be a 2025 form. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded for ${YEAR}: ${url}`);
  },
};

/** Dana's W-2 from a fictional employer: $58,000 of wages, with federal and California tax withheld. */
const W2: Record<string, string> = { 1: "58000", 2: "5200", 3: "58000", 4: "3596", 5: "58000", 6: "841", 15: "CA", 16: "58000", 17: "2100" };
/** The W-2's amount boxes, by their labels on the form Income opens (box 15, the state, is a choice). */
const W2_AMOUNTS: Record<string, string> = {
  1: "Wages, tips, other compensation",
  2: "Federal income tax withheld",
  3: "Social security wages",
  4: "Social security tax withheld",
  5: "Medicare wages and tips",
  6: "Medicare tax withheld",
  16: "State wages, tips, etc.",
  17: "State income tax",
};

/**
 * The question asking whether you lived in your state all of 2026: the shared machinery's (rules/us/2026/state-returns.yaml),
 * or California's own while its 2026 folder still asks it.
 */
const LIVED_ALL_YEAR = /^(You lived all of 2026 in the state you lived in on December 31|You lived in California all of 2026)$/;

/** A yes/no question on the page, by its words, answered. */
function answer(ask: string | RegExp, choice: string) {
  fireEvent.click(within(screen.getByRole("radiogroup", { name: ask })).getByRole("radio", { name: choice }));
}

/** Dana alone, single in California, with the W-2, every question answered as the engine assumes it, and the slip confirmed. */
async function seedFinished(server: TestServer): Promise<void> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const dana = await call<Person>("POST", "/api/people", { name: NAME, relationship: "self", birthDate: "1988-04-12" });
  let year = await call<TaxYear>("POST", "/api/years", { year: YEAR, country: "us", people: [dana.id] });
  const key = year.key;
  year = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: dana.id, province: "CA", residentAllYear: true }] });
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: dana.id, type: "W2", issuer: "Juniper Ridge Bakery", boxes: W2 });
  // Every question answered as the engine would assume it, and no to those it can't (the use tax 0, and not someone
  // else's qualifying child, which California's EITC asks), but yes to having lived in the state all year (whichever
  // question asks it), to health coverage all year and to a social security number valid for work.
  const yes = ["livedInStateAllYear", "livedInCaliforniaAllYear", "caFullYearCoverage", "hasValidSSN"];
  const given: Record<string, string> = { caUseTax: "0", qualifyingChildOfOther: "no" };
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const answers = Object.fromEntries([
      ...person.estimates.map((each) => [each.question, each.assumed]),
      ...person.missing.map((each) => [each.question, given[each.question] ?? yes.includes(each.question)]),
    ]);
    if (Object.keys(answers).length === 0) break;
    year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: dana.id, answers });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: year.revision });
}

describe("the United States' 2026 tax year", () => {
  it("is started from Returns, filled in through Personal info and a W-2, and shows the federal and California estimates and the forms not out yet", async () => {
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        await s.call("POST", "/api/people", { body: { name: NAME, relationship: "self", birthDate: "1988-04-12" } });
      },
    });

    // Returns: 2026 is both countries' now, as 2025 is.
    const card = (await screen.findByRole("heading", { name: `${YEAR} tax year` })).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(card).getByText("Canada or the United States, or both.")).toBeTruthy();
    const earlier = screen.getByRole("heading", { name: "2025 tax year" }).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(earlier).getByText("Canada or the United States, or both.")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: `Start ${YEAR}` }));
    expect(await screen.findByRole("heading", { name: `Start ${YEAR}: who is in this year?` })).toBeTruthy();
    const country = screen.getByRole("radiogroup", { name: "Which country's return?" });
    fireEvent.click(within(country).getByRole("radio", { name: "United States" }));
    // The deadline is 2027's.
    expect(screen.getByText("United States. File by April 15, 2027.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Start ${YEAR}` }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(new RegExp(`^/returns/${YEAR}-us/[0-9a-f-]{36}/personal$`)));
    const danaId = router.state.location.pathname.split("/")[3]!;

    // Personal info: single, a U.S. citizen all year, in California on December 31. Saving the state asks California's
    // questions.
    expect(await screen.findByRole("heading", { name: "Personal info" })).toBeTruthy();
    // The card beside it gives 2026's amounts, from the 2026 rules: the standard deduction and the care credit's rate.
    const notes = screen.getByRole("heading", { name: "How these answers affect the tax" }).closest<HTMLElement>('[data-slot="card"]')!;
    expect(notes.textContent).toContain("Standard deduction. $16,100, plus $2,050 ($1,650 if married)");
    expect(notes.textContent).toContain("The credit is 20% to 50% of up to $3,000 ($6,000 for two");
    // Married and not filing jointly, no standard deduction when the spouse itemizes on their own return (SUG-10891).
    expect(notes.textContent).toContain("If you file separately, or as head of household only because your spouse was a nonresident alien, you get no standard deduction when your spouse itemizes deductions on their own U.S. return (Form 1040-NR included)");
    // And the states whose return 2026 prepares with the federal one, from the same rules: every state with a 2026 folder,
    // by its name in its fixture (test/support/states/), in the order of their names.
    const states = stateFolders(2026).map((code) => stateFixture(code).name).sort();
    expect(notes.textContent).toContain(`A resident of ${states.slice(0, -1).join(", ")} or ${states.at(-1)} on December 31 also gets that state's return`);
    answer(`Marital status on December 31, ${YEAR}`, "Single");
    answer("A U.S. citizen or resident alien all year?", "Yes");
    fireEvent.change(screen.getByLabelText("State on December 31"), { target: { value: "CA" } });
    await clickWhenEnabled(() => screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("radiogroup", { name: LIVED_ALL_YEAR });
    answer(LIVED_ALL_YEAR, "Yes");
    answer("You have a social security number valid for employment", "Yes");
    if (screen.queryByRole("radiogroup", { name: `Everyone on your return had health coverage all of ${YEAR}` })) answer(`Everyone on your return had health coverage all of ${YEAR}`, "Yes");
    // Every other question on the page: No.
    for (const group of screen.getAllByRole("radiogroup")) {
      if (within(group).queryAllByRole("radio").some((radio) => radio.getAttribute("aria-checked") === "true")) continue;
      const no = within(group).queryByRole("radio", { name: "No" });
      if (no) fireEvent.click(no);
    }
    fireEvent.change(screen.getByRole("combobox", { name: "The person this return is for has died" }), { target: { value: "no" } });
    await clickWhenEnabled(() => screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/${YEAR}-us/${danaId}/upload`));
    const saved = (await (await server.call("GET", `/api/years/${YEAR}-us`)).json()) as TaxYear;
    expect(saved.maritalStatus).toBe("single");
    expect(saved.adults).toEqual([expect.objectContaining({ personId: danaId, province: "CA", residentAllYear: true })]);

    // Income: the W-2, typed in.
    await router.navigate(`/returns/${YEAR}-us/${danaId}/income`);
    fireEvent.click(await screen.findByRole("button", { name: "Add Wages from an employer" }));
    fireEvent.click(screen.getByRole("button", { name: "Enter the W-2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Issued by" }), { target: { value: "Juniper Ridge Bakery" } });
    for (const [box, label] of Object.entries(W2_AMOUNTS)) fireEvent.change(screen.getByRole("textbox", { name: `Box ${box} ${label}` }), { target: { value: W2[box] } });
    fireEvent.change(screen.getByRole("combobox", { name: "Box 15 State" }), { target: { value: W2[15] } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(async () => {
      const slips = (await (await server.call("GET", `/api/years/${YEAR}-us/slips`)).json()) as SlipList;
      expect(slips.slips.map((slip) => [slip.personId, slip.type, slip.issuer, slip.boxes["1"], slip.boxes["15"], slip.boxes["17"]])).toEqual([
        [danaId, "W2", "Juniper Ridge Bakery", "58000", "CA", "2100"],
      ]);
    });
    // Three questions have no answer to assume: digital assets on Income, a Roth IRA contribution on Deductions and
    // California's use tax on Credits. Saving each page saves what isn't added as none.
    const answers = async () => ((await (await server.call("GET", `/api/years/${YEAR}-us/estimate`)).json()) as Estimate).input.answers[danaId];
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await answers()).toMatchObject({ digitalAssets: false }));
    await router.navigate(`/returns/${YEAR}-us/${danaId}/deductions`);
    expect(await screen.findByRole("button", { name: "Contributions to a Roth IRA" })).toBeTruthy();
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await answers()).toMatchObject({ hasRothContribution: false, hasSaverContributions: false }));
    await router.navigate(`/returns/${YEAR}-us/${danaId}/credits`);
    expect(await screen.findByRole("button", { name: "California use tax" })).toBeTruthy();
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await answers()).toMatchObject({ caUseTax: "0" }));

    // The estimate: the federal return's refund or balance, then California's Form 540's.
    const summary = await screen.findByRole("group", { name: "Estimate" });
    await within(summary).findByText(/^Federal (refund|balance owing) \$[\d,.]+ · California (refund|balance owing) \$[\d,.]+/);

    // Finish: the IRS's and the Franchise Tax Board's 2026 forms aren't out yet, and each is named by its agency.
    await router.navigate(`/returns/${YEAR}-us/${danaId}/finish`);
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(forms).getByText(/Some of your return's 2026 forms aren't out yet/)).toBeTruthy();
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^IRS:/).textContent).toMatch(/^IRS: Form 1040,? /);
    expect(within(notOut).getByText(/^[^:]*Franchise Tax Board[^:]*:/).textContent).toMatch(/: Form 540, California Resident Income Tax Return/);
  });

  it("downloads a finished 2026 California resident's return as the worksheet alone, naming the forms not out yet", async () => {
    const saved = catchDownloads();
    await renderApp(`/returns/${YEAR}-us/finish`, { seed: seedFinished, server: { forms: noForms } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^IRS:/).textContent).toContain("Form 1040");
    expect(within(notOut).getByText(/Franchise Tax Board/).textContent).toContain("Form 540");
    fireEvent.click(within(forms).getByRole("button", { name: "Download the worksheet (PDF)" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe(`Taxi ${YEAR} US return - ${NAME}.pdf`);
  });
});

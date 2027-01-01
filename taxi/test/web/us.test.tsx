import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// A United States year in the browser: chosen when the year is started, asked the state instead of a province, worked
// out with the US rules, and printed on the IRS's forms.

async function seedAlex(server: TestServer): Promise<Person> {
  const response = await server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1991-03-03" } });
  return (await response.json()) as Person;
}

/** A finished US 2025 return: single, one W-2, every question answered and the slip confirmed. */
async function seedFinishedUs(server: TestServer) {
  const alex = await seedAlex(server);
  const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
  let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id] });
  year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
  year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" } });
  year = await call("PUT", "/api/years/2025/answers", {
    revision: year.revision,
    personId: alex.id,
    answers: { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
  });
  await call("POST", "/api/years/2025/slips/confirm", { revision: year.revision });
  return alex;
}

describe("a United States year", () => {
  it("is chosen when the year is started", async () => {
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (await seedAlex(s)) });
    fireEvent.click(await screen.findByRole("button", { name: "Start 2025" }));
    const choice = screen.getByRole("radiogroup", { name: "Which country's return?" });
    expect(within(choice).getByRole("radio", { name: "Canada" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(choice).getByRole("radio", { name: "United States" }));
    expect(screen.getByText("United States. File by April 15, 2026.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a new person" }).getAttribute("href")).toBe(`/profile?back=${encodeURIComponent("/returns?start=2025&country=us")}`);
    fireEvent.click(screen.getByRole("button", { name: "Start 2025" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/personal$/));
    const year = (await (await server.call("GET", "/api/years/2025")).json()) as TaxYear;
    expect(year.country).toBe("us");
  });

  it("can be started for Canada too, as a year of its own with its own card and pages", async () => {
    let alex!: Person;
    const { router } = await renderApp("/returns", {
      seed: async (s) => {
        alex = await seedAlex(s);
        await s.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } });
      },
    });
    expect(await screen.findByRole("heading", { name: "2025 US tax year" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Alex Rivera: continue, Personal info" }).getAttribute("href")).toBe(`/returns/2025-us/${alex.id}/personal`);
    // The other country is offered for the same year.
    expect(screen.getByRole("heading", { name: "Also file for 2025 in Canada" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start the 2025 Canadian returns" }));
    expect(screen.queryByRole("radiogroup", { name: "Which country's return?" })).toBeNull();
    expect(screen.getByText("Canada. File by April 30, 2026.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start 2025" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/2025-ca/${alex.id}/personal`));
    expect(await screen.findByLabelText("Province on December 31")).toBeTruthy();
    // Both years are listed, and nothing is left to start for 2025: only 2026, for either country.
    await router.navigate("/returns");
    expect(await screen.findByRole("heading", { name: "2025 Canadian tax year" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2025 US tax year" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Start/ }).map((button) => button.textContent)).toEqual(["Start 2026"]);
  });

  it("opens a link without the country at the year's key, or on Returns when the profile has both countries' year", async () => {
    let alex!: Person;
    const { router, server } = await renderApp("/returns/2025/upload", {
      seed: async (s) => {
        alex = await seedAlex(s);
        await s.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } });
      },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/2025-us/${alex.id}/upload`));
    await server.call("POST", "/api/years", { body: { year: 2025, country: "ca", people: [alex.id] } });
    await router.navigate(`/returns/2025/${alex.id}/income`);
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    expect(await screen.findByRole("heading", { name: "2025 Canadian tax year" })).toBeTruthy();
  });

  it("fills a US return's income from Canada from the Canadian return, and the Canadian return's foreign income from the US one", async () => {
    let alex!: Person;
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        alex = await seedAlex(s);
        const call = async (method: string, path: string, body: object) => (await (await s.call(method, path, { body })).json()) as TaxYear;
        let us = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id] });
        us = await call("PUT", "/api/years/2025-us/personal-info", { revision: us.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ABROAD", residentAllYear: true }] });
        await call("POST", "/api/years/2025-us/slips", { revision: us.revision, personId: alex.id, type: "W2", issuer: "Example Tools Inc.", boxes: { 1: "10000", 2: "1000", 4: "620", 5: "10000", 6: "145" } });
        let ca = await call("POST", "/api/years", { year: 2025, country: "ca", people: [alex.id] });
        ca = await call("PUT", "/api/years/2025-ca/personal-info", { revision: ca.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] });
        await call("POST", "/api/years/2025-ca/slips", { revision: ca.revision, personId: alex.id, type: "T4", issuer: "Example Maple Ltd.", boxes: { 14: "72000", 22: "12000" } });
      },
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    await router.navigate(`/returns/2025-us/${alex.id}/income`);
    const panel = await screen.findByRole("region", { name: "From your 2025 Canadian return" });
    expect(within(panel).getByText("Wages from a Canadian employer").closest("li")?.textContent).toContain("US$51,502.15");
    expect(within(panel).getByText("Wages from a Canadian employer").closest("li")?.textContent).toContain("C$72,000.00");
    // The rate is the year's.
    expect(panel.textContent).toContain("Canadian dollars to the US dollar (the IRS's 2025 average).");
    fireEvent.click(within(panel).getByRole("button", { name: "Use these amounts" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "From your 2025 Canadian return" })).getByText("These amounts are on this return.")).toBeTruthy());
    const saved = ((await (await server.call("GET", "/api/years/2025-us/estimate")).json()) as Estimate).input.answers[alex.id]!;
    expect(saved).toMatchObject({ hasCanadianIncome: true, canadianWages: "51502.15" });
    // The Canadian return's Income offers the US wages, in Canadian dollars.
    await router.navigate(`/returns/2025-ca/${alex.id}/income`);
    const back = await screen.findByRole("region", { name: "From your 2025 US return" });
    expect(within(back).getByText("Employment income earned abroad").closest("li")?.textContent).toContain("C$13,978.00");
    expect(back.textContent).toContain("to the US dollar (the Bank of Canada's 2025 average).");
    expect(within(back).getByText(/Add your state's income tax/)).toBeTruthy();
  });

  it("uses the other return's amounts as they are when Use these amounts is chosen, even if it changed meanwhile", async () => {
    let alex!: Person;
    let t4!: string;
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        alex = await seedAlex(s);
        const call = async (method: string, path: string, body: object) => (await (await s.call(method, path, { body })).json()) as TaxYear;
        const us = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id] });
        await call("PUT", "/api/years/2025-us/personal-info", { revision: us.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ABROAD", residentAllYear: true }] });
        let ca = await call("POST", "/api/years", { year: 2025, country: "ca", people: [alex.id] });
        ca = await call("PUT", "/api/years/2025-ca/personal-info", { revision: ca.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] });
        ca = await call("POST", "/api/years/2025-ca/slips", { revision: ca.revision, personId: alex.id, type: "T4", issuer: "Example Maple Ltd.", boxes: { 14: "72000", 22: "12000" } });
        t4 = ((await (await s.call("GET", "/api/years/2025-ca/slips")).json()) as { slips: { id: string }[] }).slips[0]!.id;
      },
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    await router.navigate(`/returns/2025-us/${alex.id}/income`);
    const panel = await screen.findByRole("region", { name: "From your 2025 Canadian return" });
    expect(within(panel).getByText("Wages from a Canadian employer").closest("li")?.textContent).toContain("US$51,502.15");
    // The T4 is changed in another tab while this page is open.
    const ca = (await (await server.call("GET", "/api/years/2025-ca")).json()) as TaxYear;
    await server.call("PATCH", `/api/years/2025-ca/slips/${t4}`, { body: { revision: ca.revision, boxes: { 14: "100000", 22: "18000" } } });
    fireEvent.click(within(panel).getByRole("button", { name: "Use these amounts" }));
    await waitFor(async () => {
      const saved = ((await (await server.call("GET", "/api/years/2025-us/estimate")).json()) as Estimate).input.answers[alex.id]!;
      expect(saved.canadianWages).toBe("71530.76");
    });
    await waitFor(() => expect(within(screen.getByRole("region", { name: "From your 2025 Canadian return" })).getByText("Wages from a Canadian employer").closest("li")?.textContent).toContain("US$71,530.76"));
  });

  it("tells someone living outside the United States on Finish that they have until June 15 to file", async () => {
    let alex!: Person;
    const { router } = await renderApp("/returns", {
      seed: async (s) => {
        alex = await seedAlex(s);
        const us = (await (await s.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } })).json()) as TaxYear;
        await s.call("PUT", "/api/years/2025-us/personal-info", {
          body: { revision: us.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "ABROAD", residentAllYear: true }] },
        });
      },
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    await router.navigate(`/returns/2025-us/${alex.id}/finish`);
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(forms.textContent).toContain(
      "Living outside the United States on April 15, 2026, and your main place of work is outside the United States too, you have until June 15, 2026 to file and pay: attach a statement saying so. Interest on tax owed still runs from April 15, 2026.",
    );
  });

  it("asks about residency without a province, in the US's words", async () => {
    await renderApp("/returns/2025", {
      seed: async (s) => {
        const alex = await seedAlex(s);
        await s.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } });
      },
    });
    expect(await screen.findByRole("heading", { name: "Personal info" })).toBeTruthy();
    // The card beside it keeps 2025's amounts and states, from the 2025 rules.
    const notes = screen.getByRole("heading", { name: "How these answers affect the tax" }).closest<HTMLElement>('[data-slot="card"]')!;
    expect(notes.textContent).toContain("Standard deduction. $15,750, plus $2,000 ($1,600 if married)");
    expect(notes.textContent).toContain("The credit is 20% to 35% of up to $3,000 ($6,000 for two");
    expect(notes.textContent).toContain("A resident of California or New York on December 31 also gets that state's return");
    expect(screen.queryByLabelText("Province on December 31")).toBeNull();
    expect(screen.getByRole("radiogroup", { name: "A U.S. citizen or resident alien all year?" })).toBeTruthy();
    // The state: California's and New York's returns are prepared too; another state's says where to file it, or that
    // it has none.
    const state = screen.getByLabelText("State on December 31") as HTMLSelectElement;
    expect(within(state).getByRole("group", { name: "State return prepared here too" }).textContent).toBe("CaliforniaNew York");
    // Living outside the United States on December 31 (in Canada, say): no state return.
    expect(within(state).getByRole("group", { name: "No state" }).textContent).toBe("Outside the United States");
    fireEvent.change(state, { target: { value: "ABROAD" } });
    expect(screen.getByText(/No state return\. Income asks about your income from Canada/)).toBeTruthy();
    expect(within(state).getAllByRole("option")).toHaveLength(53);
    fireEvent.change(state, { target: { value: "NJ" } });
    expect(screen.getByText("Taxi prepares your federal return only. File your New Jersey return with other software.")).toBeTruthy();
    fireEvent.change(state, { target: { value: "TX" } });
    expect(screen.getByText("Texas has no state income tax return for wages and interest. Taxi prepares your federal return.")).toBeTruthy();
    fireEvent.change(state, { target: { value: "CA" } });
    expect(screen.queryByText(/Taxi prepares your federal return only/)).toBeNull();
    const statuses = screen.getByRole("radiogroup", { name: "Marital status on December 31, 2025" });
    expect(within(statuses).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual(["Single", "Widowed", "Divorced", "Legally separated"]);
    expect(screen.getByText(/Filing status\./).closest("p")?.textContent).toMatch(/A married couple chooses: jointly, one return with both incomes/);
    // The years before the year's own.
    expect(screen.getByText(/Filing status\./).closest("p")?.textContent).toContain("Qualifying surviving spouse when the spouse died in 2023 or 2024 and a child lived with you all year.");
  });

  it("shows the federal refund, and offers the IRS's forms to download", async () => {
    let alex: Person | undefined;
    const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seedFinishedUs(s)) });
    await screen.findByText("United States. File by April 15, 2026.");
    await router.navigate(`/returns/2025/${alex!.id}/finish`);
    const results = await screen.findByRole("list", { name: "Key lines" });
    expect(screen.getByText("Refund").nextElementSibling?.textContent).toBe("$825.00");
    expect(within(results).getByText("Tax")).toBeTruthy();
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(forms.textContent).toMatch(/Form 1040 and the schedules and forms your return uses/);
    expect(forms.textContent).toMatch(/mail it to the IRS/);
    expect(forms.textContent).not.toMatch(/CRA|NETFILE/);
    expect((within(forms).getByRole("button", { name: "Download the forms (PDF)" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

/** Alex and Sam, married, both in a US 2025 year; with `joint`, filing jointly. */
async function seedCouple(server: TestServer, joint: boolean) {
  const add = async (name: string, relationship: string, birthDate: string) =>
    (await (await server.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
  const alex = await add("Alex Rivera", "self", "1984-02-02");
  const sam = await add("Sam Rivera", "spouse", "1986-06-06");
  const year = (await (await server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id, sam.id] } })).json()) as TaxYear;
  if (joint) {
    await server.call("PUT", "/api/years/2025/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: "married",
        filingStatus: "joint",
        adults: [alex, sam].map((person) => ({ personId: person.id, province: "FL", residentAllYear: true })),
      },
    });
  }
  return { alex, sam };
}

describe("a joint return in the browser", () => {
  it("is chosen on Personal info; then each spouse's page asks about them alone", async () => {
    let couple: { alex: Person; sam: Person } | undefined;
    const { router, server } = await renderApp("/returns/2025", { seed: async (s) => void (couple = await seedCouple(s, false)) });
    await screen.findByRole("heading", { name: "Personal info" });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Marital status on December 31, 2025" })).getByRole("radio", { name: "Married" }));
    const filing = screen.getByRole("radiogroup", { name: "Filing status" });
    fireEvent.click(within(filing).getByRole("radio", { name: "Married filing jointly" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "A U.S. citizen or resident alien all year?" })).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(((await (await server.call("GET", "/api/years/2025")).json()) as TaxYear).filingStatus).toBe("joint"));
    const year = (await (await server.call("GET", "/api/years/2025")).json()) as TaxYear;
    expect(year.returns).toHaveLength(1);
    expect(year.returns[0]!.memberSteps.map((each) => each.personId)).toEqual([couple!.alex.id, couple!.sam.id]);
    // The person preparing's page has no card for the spouse: the spouse has their own page, from the switcher.
    expect(screen.queryByRole("heading", { name: "Where you lived: Sam Rivera" })).toBeNull();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Return of Alex Rivera: switch return" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Sam Rivera/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/2025-us/${couple!.sam.id}/personal`));
    expect(await screen.findByRole("button", { name: "Return of Sam Rivera: switch return" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "A U.S. citizen or resident alien all year?" })).toBeTruthy();
    expect(await screen.findByText("You are blind")).toBeTruthy();
  });

  it("moves on from each spouse's Personal info once their own part of it is done", async () => {
    let couple: { alex: Person; sam: Person } | undefined;
    const { router } = await renderApp("/returns/2025", {
      seed: async (s) => {
        couple = await seedCouple(s, true);
        // Alex's part is done; Sam's isn't.
        const year = (await (await s.call("GET", "/api/years/2025")).json()) as TaxYear;
        await s.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: couple.alex.id, answers: { canBeClaimed: false, isBlind: false, paidForEducation: false, died: "no", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, partnerNotMarried: false, earlierMarriageInCommunityState: false } } });
      },
    });
    const saveAndContinue = async () => {
      const button = (await screen.findByRole("button", { name: "Save and continue" })) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
    };
    await screen.findByRole("heading", { name: "Personal info" });
    expect(router.state.location.pathname).toBe(`/returns/2025-us/${couple!.alex.id}/personal`);
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/2025-us/${couple!.alex.id}/upload`));
    // Sam's page: once Sam's own questions are answered, it goes on to Sam's Upload.
    await router.navigate(`/returns/2025/${couple!.sam.id}/personal`);
    await screen.findByRole("button", { name: "Return of Sam Rivera: switch return" });
    expect(router.state.location.pathname).toBe(`/returns/2025-us/${couple!.sam.id}/personal`);
    for (const ask of ["Someone can claim you as a dependent", "You are blind", "You paid for college or other higher education in 2025, for yourself or for a dependant", "You lived outside the United States for part of 2025"]) {
      fireEvent.click(within(await screen.findByRole("radiogroup", { name: ask })).getByRole("radio", { name: "No" }));
    }
    fireEvent.click(within(await screen.findByRole("radiogroup", { name: "You have a social security number valid for employment" })).getByRole("radio", { name: "Yes" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "The person this return is for has died" }), { target: { value: "no" } });
    await saveAndContinue();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/2025-us/${couple!.sam.id}/upload`));
  });

  it("shows each spouse's own income on their own page, with no choice of whose, and keeps each spouse's W-2 as theirs", async () => {
    let couple: { alex: Person; sam: Person } | undefined;
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (couple = await seedCouple(s, true)) });
    await screen.findByText("United States. File by April 15, 2026.");
    expect(screen.getByRole("list", { name: "2025 US returns" }).querySelectorAll(":scope > li")).toHaveLength(1);
    // Sam's own address opens Sam's part of the joint return.
    await router.navigate(`/returns/2025/${couple!.sam.id}/income`);
    await screen.findByRole("heading", { name: "Income" });
    expect(router.state.location.pathname).toBe(`/returns/2025-us/${couple!.sam.id}/income`);
    expect(screen.queryByRole("radiogroup", { name: "Whose income?" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Add Wages from an employer" }));
    fireEvent.click(screen.getByRole("button", { name: "Enter the W-2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Issued by" }), { target: { value: "Initech" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Box 1 Wages, tips, other compensation" }), { target: { value: "50000" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(async () => {
      const slips = (await (await server.call("GET", "/api/years/2025/slips")).json()) as { slips: { personId: string; issuer: string }[] };
      expect(slips.slips.map((slip) => [slip.personId, slip.issuer])).toEqual([[couple!.sam.id, "Initech"]]);
    });
  });
});

describe("dependants in the browser", () => {
  it("asks about each dependant on Personal info, and shows the child tax credit and the care credit on Finish", async () => {
    let ids: { alex: string; ava: string } | undefined;
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        const add = async (name: string, relationship: string, birthDate: string) =>
          (await (await s.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
        const alex = await add("Alex Rivera", "self", "1985-02-02");
        const ava = await add("Ava Rivera", "child", "2017-05-05");
        ids = { alex: alex.id, ava: ava.id };
        const call = async (method: string, path: string, body: object) => (await (await s.call(method, path, { body })).json()) as TaxYear;
        let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id, ava.id] });
        year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
        year = await call("POST", "/api/years/2025/slips", {
          revision: year.revision,
          personId: alex.id,
          type: "W2",
          issuer: "City Clinic",
          boxes: { 1: "58000", 2: "1500", 4: "3596", 5: "58000", 6: "841" },
        });
        await call("PUT", "/api/years/2025/answers", {
          revision: year.revision,
          personId: alex.id,
          answers: { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", paidHalfOfHome: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
        });
      },
    });
    await screen.findByText("United States. File by April 15, 2026.");
    await router.navigate(`/returns/2025/${ids!.alex}/personal`);
    const card = (await screen.findByRole("heading", { name: "Dependant: Ava Rivera" })).closest<HTMLElement>("[data-slot=card]")!;
    const relationship = within(card).getByRole("combobox", { name: "Their relationship to you" }) as HTMLSelectElement;
    expect([...relationship.options].map((option) => option.textContent)).toContain("Son, daughter, stepchild or adopted child (a child lawfully placed with you for legal adoption too)");
    fireEvent.change(relationship, { target: { value: "child" } });
    fireEvent.change(within(card).getByRole("textbox", { name: "Months they lived with you in 2025" }), { target: { value: "12" } });
    // The rest of the child's questions, once the relationship and months are saved, appear with them.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = (await (await server.call("GET", "/api/years/2025/estimate")).json()) as { input: { family: { dependants: { answers?: Record<string, unknown> }[] } } };
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ relationship: "child", monthsWithYou: "12" });
    });
    // The rest of the child's questions appear once the relationship and months are saved: answer them on the page.
    const again = (await screen.findByRole("heading", { name: "Dependant: Ava Rivera" })).closest<HTMLElement>("[data-slot=card]")!;
    const answer = (question: string, choice: "Yes" | "No") =>
      fireEvent.click(within(within(again).getByRole("radiogroup", { name: question })).getByRole("radio", { name: choice }));
    await within(again).findByRole("radiogroup", { name: "Has a social security number valid for employment" });
    answer("Has a social security number valid for employment", "Yes");
    answer("Paid over half of their own support in 2025", "No");
    answer("Files a joint return for 2025", "No");
    answer("A U.S. citizen, U.S. national or U.S. resident alien", "Yes");
    // Your own child who lived with you: whether you released your claim to them to their other parent (Form 8332).
    answer("You, or your spouse filing jointly, released the claim to them to their other parent for 2025", "No");
    // A child who lived with you: whether you paid for care so you could work.
    const yes = (question: string, choice: "Yes" | "No") =>
      fireEvent.click(within(screen.getByRole("radiogroup", { name: question })).getByRole("radio", { name: choice }));
    yes("You paid for the care of a child under 13, or of a dependant who can't care for themselves, so you could work", "Yes");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = (await (await server.call("GET", "/api/years/2025/estimate")).json()) as { input: { family: { dependants: { answers?: Record<string, unknown> }[] } } };
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ hasSSN: true, citizenOrResident: true });
    });
    // Then the care paid for the child, on the child's card, and two questions about you.
    const child = (await screen.findByRole("heading", { name: "Dependant: Ava Rivera" })).closest<HTMLElement>("[data-slot=card]")!;
    fireEvent.change(await within(child).findByRole("textbox", { name: "Care you paid for them in 2025 so you could work" }), { target: { value: "4000" } });
    yes("You paid a household employee, such as a nanny, $2,800 or more in 2025, or $1,000 or more in a calendar quarter of 2024 or 2025", "No");
    yes("You paid in 2025 for care given in 2024", "No");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = (await (await server.call("GET", "/api/years/2025/estimate")).json()) as { input: { family: { dependants: { answers?: Record<string, unknown> }[] } } };
      expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ careExpenses: "4000" });
    });
    await router.navigate(`/returns/2025/${ids!.alex}/finish?r=1`);
    const keyLines = await screen.findByRole("list", { name: "Key lines" });
    expect(within(keyLines).getByText("Child tax credit and credit for other dependents").closest("li")?.textContent).toMatch(/\$2,200\.00/);
    // 20% of $3,000 at $58,000 of AGI.
    expect(within(keyLines).getByText("Credit for child and dependent care expenses").closest("li")?.textContent).toMatch(/\$600\.00/);
  });
});

describe("the explanation of a line", () => {
  it("shows the facts and answers that aren't money as what they are, down to a newborn's answers", async () => {
    let alex!: Person;
    const { router } = await renderApp("/returns", {
      seed: async (s) => {
        const add = async (name: string, relationship: string, birthDate: string) =>
          (await (await s.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
        alex = await add("Alex Rivera", "self", "1985-02-02");
        const kit = await add("Kit Rivera", "child", "2025-11-01");
        const call = async (method: string, path: string, body: object) => (await (await s.call(method, path, { body })).json()) as TaxYear;
        let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id, kit.id] });
        year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
        year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "W2", issuer: "City Clinic", boxes: { 1: "58000", 2: "1500", 4: "3596", 5: "58000", 6: "841" } });
        // Not paid for care: with a child, whether 2024 benefits were used in 2025's grace period (line 1e) depends on it.
        year = await call("PUT", "/api/years/2025/answers", { revision: year.revision, personId: alex.id, answers: { hasWages: true, paidHalfOfHome: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, paidForCare: false } });
        await call("PUT", "/api/years/2025/answers", {
          revision: year.revision,
          personId: kit.id,
          answers: { relationship: "child", monthsWithYou: "2", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
        });
      },
    });
    await screen.findByRole("heading", { name: "2025 US tax year" });
    await router.navigate(`/returns/2025/${alex.id}/finish`);
    const keyLines = await screen.findByRole("list", { name: "Key lines" });
    const open = (name: RegExp) => fireEvent.click(within(keyLines).getAllByRole("button", { name })[0]!);
    const shown = (name: RegExp) => within(keyLines).getAllByRole("button", { name }).map((button) => button.textContent);
    open(/^Standard deduction or itemized deductions/);
    open(/^Standard deduction with line 12d's boxes/);
    // The standard deduction unless the spouse itemizes (IRC 63(c)(6)(A), SUG-10891), one level down.
    open(/^Standard deduction with line 12d's boxes, unless the spouse itemizes/);
    // Its formula reads the marital status: before, every value but an answer was shown as money, and "single" threw.
    open(/^Filing status is Head of household \(1 for yes\)/);
    expect(shown(/^Marital status on December 31/)).toEqual(["Marital status on December 31single"]);
    open(/^Lets you file as head of household, living with you \(1 for yes\), for each dependant/);
    open(/^Kit Rivera: Lets you file as head of household/);
    open(/^Kit Rivera: Meets the qualifying child's tests other than the citizen test/);
    expect(shown(/^Kit Rivera: Paid over half of their own support in 2025/)).toEqual(["Kit Rivera: Paid over half of their own support in 2025no"]);
    open(/^Kit Rivera: Related as a qualifying child can be/);
    expect(shown(/^Kit Rivera: Their relationship to you/)).toEqual(["Kit Rivera: Their relationship to youSon, daughter, stepchild or adopted child (a child lawfully placed with you for legal adoption too)"]);
    // The residency test, with the exception for a child adopted or placed in the year (SUG-8925 §B6.2).
    open(/^Kit Rivera: Lived with you more than half of 2025, or more than half the time since an adoption or placement in 2025/);
    open(/^Kit Rivera: Months they lived with you, a child born in 2025 counting as all year/);
    expect(shown(/^Kit Rivera: Months they lived with you in 2025/)).toEqual(["Kit Rivera: Months they lived with you in 20252"]);
    expect(shown(/^Kit Rivera: month of birth/)).toEqual(["Kit Rivera: month of birth11"]);
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });
});

describe("a couple filing separately in the browser", () => {
  it("chooses whose return claims a dependant from either spouse's page, in that spouse's words", async () => {
    let people: { alex: Person; sam: Person; ava: Person } | undefined;
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        const add = async (name: string, relationship: string, birthDate: string) =>
          (await (await s.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
        const alex = await add("Alex Rivera", "self", "1984-02-02");
        const sam = await add("Sam Rivera", "spouse", "1986-06-06");
        const ava = await add("Ava Rivera", "child", "2018-04-04");
        const year = (await (await s.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id, sam.id, ava.id] } })).json()) as TaxYear;
        await s.call("PUT", "/api/years/2025/personal-info", {
          body: { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [alex, sam].map((person) => ({ personId: person.id, province: "FL", residentAllYear: true })) },
        });
        people = { alex, sam, ava };
      },
    });
    await screen.findByText("United States. File by April 15, 2026.");
    await router.navigate(`/returns/2025/${people!.sam.id}/personal`);
    await screen.findByRole("heading", { name: "Dependant: Ava Rivera" });
    // On Sam's page, "Yours" is Sam's return.
    const claimer = (await screen.findByLabelText("Claimed on whose return")) as HTMLSelectElement;
    expect([...claimer.options].map((option) => option.text)).toEqual(["Choose…", "Alex Rivera's", "Yours"]);
    fireEvent.change(claimer, { target: { value: claimer.options[2]!.value } });
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(async () => {
      const estimate = (await (await server.call("GET", "/api/years/2025/estimate")).json()) as Estimate;
      expect(estimate.input.family.dependants.map((each) => each.claimedBy)).toEqual([people!.sam.id]);
    });
    // On Alex's page, the same answer is Sam's return.
    await router.navigate(`/returns/2025/${people!.alex.id}/personal`);
    await screen.findByRole("button", { name: "Return of Alex Rivera: switch return" });
    await waitFor(() => {
      const theirs = screen.getByLabelText("Claimed on whose return") as HTMLSelectElement;
      expect([...theirs.options].map((option) => option.text)).toEqual(["Choose…", "Yours", "Sam Rivera's"]);
      expect(theirs.selectedOptions[0]!.text).toBe("Sam Rivera's");
    });
  });
});

describe("a New Yorker filing separately without their spouse in the year", () => {
  it("asks about the spouse's AGI and dependents for the household credit in the spouse's card", async () => {
    await renderApp("/returns/2025", {
      seed: async (s) => {
        const alex = await seedAlex(s);
        // Sam is Alex's spouse, whose return isn't prepared here.
        await s.call("POST", "/api/people", { body: { name: "Sam Rivera", relationship: "spouse", birthDate: "1986-06-06" } });
        const call = async (method: string, path: string, body: object) => (await (await s.call(method, path, { body })).json()) as TaxYear;
        let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id] });
        year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [{ personId: alex.id, province: "NY", residentAllYear: true }] });
        year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes: { 1: "20000", 2: "0", 5: "20000", 6: "0", 15: "NY", 16: "20000", 17: "0" } });
        await call("PUT", "/api/years/2025/answers", {
          revision: year.revision,
          personId: alex.id,
          answers: {
            hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, estimatedPayments: "0", extensionPayment: "0",
            livedInNewYorkAllYear: true, nySalesTax: "0", nyEstimatedPayments: "0", nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, nyGovernmentPension: "0", ny529: "0",
            // The dependents are asked once the two returns' total is in a table: with the spouse's AGI of 0, $20,000 is.
            spouseNyFederalAgi: "0",
          },
        });
      },
    });
    const card = (await screen.findByRole("heading", { name: "Your spouse or partner" })).closest("[data-slot=card]") as HTMLElement;
    expect(within(card).getByText("Your spouse's federal adjusted gross income for 2025")).toBeTruthy();
    expect(within(card).getByText("Dependents your spouse claims on their own 2025 return")).toBeTruthy();
  });
});

describe("US forms that start an amount", () => {
  it("offers a 1098-T's payments, less grants, as the start of your own education expenses on Personal info", async () => {
    let alexId = "";
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        const alex = await seedFinishedUs(s);
        alexId = alex.id;
        const call = async (method: string, path: string, body: object) => (await (await s.call(method, path, { body })).json()) as TaxYear;
        let year = (await (await s.call("GET", "/api/years/2025")).json()) as TaxYear;
        year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "F1098T", issuer: "Valley College", boxes: { 1: "6000", 5: "1500" } });
        await call("PUT", "/api/years/2025/answers", { revision: year.revision, personId: alex.id, answers: { paidForEducation: true } });
      },
    });
    await screen.findByText("United States. File by April 15, 2026.");
    await router.navigate(`/returns/2025/${alexId}/personal`);
    const expenses = (await screen.findByRole("textbox", { name: "Your own qualified education expenses in 2025" })) as HTMLInputElement;
    expect(expenses.value).toBe("");
    expect(screen.getByText(/From your documents: \$4,500\.00/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use $4,500.00" }));
    expect(expenses.value).toBe("4500");
    expect(screen.queryByRole("button", { name: "Use $4,500.00" })).toBeNull();
    // The credit is asked once there are expenses.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "The credit for your expenses" }), { target: { value: "llc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const estimate = (await (await server.call("GET", "/api/years/2025/estimate")).json()) as { input: { answers: Record<string, Record<string, unknown>> } };
      expect(estimate.input.answers[alexId]).toMatchObject({ educationExpenses: "4500", educationCredit: "llc" });
    });
  });
});

describe("an HSA on Deductions (SUG-7232)", () => {
  /** Alex, single in Florida, with one W-2 (box 12, code W as given) and an HSA answered "no" as it was asked before. */
  async function seedHsa(server: TestServer, box12W: string | null) {
    const alex = await seedAlex(server);
    const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
    let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [alex.id] });
    year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
    const boxes = { 1: "62000", 2: "6500", 4: "3844", 5: "62000", 6: "899", ...(box12W ? { "12W": box12W } : {}) };
    year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "W2", issuer: "Harbor Supply", boxes });
    year = await call("PUT", "/api/years/2025/answers", {
      revision: year.revision,
      personId: alex.id,
      answers: { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
    });
    await call("POST", "/api/years/2025/slips/confirm", { revision: year.revision });
    return alex;
  }
  const estimateOf = async (server: TestServer) => (await (await server.call("GET", "/api/years/2025/estimate")).json()) as Estimate;

  it("puts an HSA shown only by box 12 of a W-2, code W, on the return, and asks its coverage, whatever was answered before", async () => {
    let alex!: Person;
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (alex = await seedHsa(s, "3000")) });
    await router.navigate(`/returns/2025-us/${alex.id}/deductions`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(within(onReturn).getByRole("heading", { name: "A health savings account (HSA)" })).toBeTruthy();
    // The W-2 says there is one: it can't be taken off.
    expect(within(onReturn).queryByRole("button", { name: "Remove A health savings account (HSA)" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add A health savings account (HSA)" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Your high-deductible health plan covered"), { target: { value: "self" } });
    fireEvent.change(screen.getByLabelText("Were you eligible for an HSA on the first day of every month of 2025?"), { target: { value: "yes" } });
    fireEvent.change(screen.getByLabelText("You took money out of an HSA in 2025"), { target: { value: "no" } });
    fireEvent.change(screen.getByLabelText("Any of these apply to your HSA"), { target: { value: "no" } });
    fireEvent.change(screen.getByLabelText("HSA contributions for 2025 made by you, or by someone else for you, but not by your employer"), { target: { value: "0" } });
    // Archer MSA contributions are asked by themselves, with nothing chosen for anyone (SUG-10084).
    expect((screen.getByLabelText("Contributions to an Archer MSA for 2025") as HTMLSelectElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Contributions to an Archer MSA for 2025"), { target: { value: "no" } });
    expect(screen.queryByLabelText("What you took out of your HSAs in 2025")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/credits$/));
    const estimate = await estimateOf(server);
    expect(estimate.input.answers[alex.id]).toMatchObject({ hasHsa: true, hsaContributions: "0", hsaCoverage: "self", hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" });
    const lines = Object.fromEntries(estimate.result.people[0]!.lines.map((line) => [line.id, line]));
    expect([lines["F1040.11a"]!.value, lines["F1040.11a"]!.status]).toEqual(["62000", "complete"]);
  });

  it("asks someone who only took money out what they took, not their coverage, once they say they put none in", async () => {
    let alex!: Person;
    const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seedHsa(s, null)) });
    await router.navigate(`/returns/2025-us/${alex.id}/deductions`);
    fireEvent.click(within(await screen.findByRole("region", { name: "Add to your return" })).getByRole("button", { name: "Add A health savings account (HSA)" }));
    const coverage = () => screen.queryByLabelText("Your high-deductible health plan covered");
    const contributions = () => screen.getByLabelText("HSA contributions for 2025 made by you, or by someone else for you, but not by your employer");
    // Nothing entered yet, so whether money went in can't be worked out: the coverage questions show (SUG-10053).
    expect(coverage()).toBeTruthy();
    fireEvent.change(contributions(), { target: { value: "0" } });
    expect(coverage()).toBeNull();
    expect(screen.queryByLabelText("Were you eligible for an HSA on the first day of every month of 2025?")).toBeNull();
    fireEvent.change(screen.getByLabelText("You took money out of an HSA in 2025"), { target: { value: "yes" } });
    expect(screen.getByLabelText("What you took out of your HSAs in 2025")).toBeTruthy();
    expect(screen.getByLabelText("Was any of it not spent on qualified medical expenses?")).toBeTruthy();
    // Money put in for 2025: Part I, with its coverage questions.
    fireEvent.change(contributions(), { target: { value: "500" } });
    expect(coverage()).toBeTruthy();
    expect(screen.getByLabelText("Were you eligible for an HSA on the first day of every month of 2025?")).toBeTruthy();
    fireEvent.change(contributions(), { target: { value: "0" } });
    expect(coverage()).toBeNull();
    // Emptied, it can't be worked out again: they show.
    fireEvent.change(contributions(), { target: { value: "" } });
    expect(coverage()).toBeTruthy();
  });
});

describe("a choice of a step's own (PR #92's review, SUG-4237)", () => {
  // A New Yorker's business over $50,000 of net earnings asks where it is carried on (nyBusinessZone, a choice of the
  // Income step, not a part of a group). It was offered as something to add, and every save of Income sent it as a
  // No, which the server refuses for a choice: the step couldn't be saved at all.
  it("asks it on the return, saves the rest without it, and keeps the choice made", async () => {
    let zoe!: Person;
    const seed = async (server: TestServer) => {
      const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
      zoe = (await (await server.call("POST", "/api/people", { body: { name: "Zoe Lin", relationship: "self", birthDate: "1988-06-06" } })).json()) as Person;
      let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [zoe.id] });
      year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: zoe.id, province: "NY", residentAllYear: true }] });
      year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: zoe.id, type: "NEC", issuer: "Agency", boxes: { 1: "110000" } });
      year = await call("PUT", "/api/years/2025/answers", {
        revision: year.revision,
        personId: zoe.id,
        answers: {
          ...{ hasWages: false, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: true },
          ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
          ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, businessIncome: "0", businessExtras: "none" },
          ...{ businessAdvertising: "0", businessCar: "0", businessContractLabor: "0", businessInsurance: "0", businessProfessional: "0", businessOffice: "1000", businessRent: "0" },
          ...{ businessSupplies: "2000", businessTravel: "0", businessMeals: "0", businessUtilities: "0", businessOtherExpenses: "0", paidForCare: false },
          ...{ livedInNewYorkAllYear: true, nyLocality: "nyc", nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, ny529: "0", nyEstimatedPayments: "6000" },
          ...{ nySalesTax: "0", nyGovernmentPension: "0", nyRealPropertyCredit: false, registeredPartnerInCommunityState: false, digitalAssets: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, died: "no", hasMarketplace: false },
        },
      });
      await call("POST", "/api/years/2025/slips/confirm", { revision: year.revision });
    };
    const { router, server } = await renderApp("/returns", { seed });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    await router.navigate(`/returns/2025-us/${zoe.id}/income`);
    const ask = "Where your business is carried on";
    const zone = await within(await screen.findByRole("region", { name: "On your return" })).findByLabelText(ask);
    expect((zone as HTMLSelectElement).value).toBe("");
    expect(screen.queryByRole("button", { name: `Add ${ask}` })).toBeNull();
    const stored = async () => ((await (await server.call("GET", "/api/years/2025-us/estimate")).json()) as Estimate).input.answers[zoe.id]!;
    const save = () => fireEvent.click(screen.getAllByRole("button", { name: "Save" }).at(-1)!);
    // Saved without it: the rest is kept, and it stays unanswered.
    const revision = async () => ((await (await server.call("GET", "/api/years/2025-us")).json()) as TaxYear).revision;
    const before = await revision();
    save();
    await waitFor(async () => expect(await revision()).toBeGreaterThan(before));
    expect(screen.queryByText("That didn't work")).toBeNull();
    expect(await stored()).not.toHaveProperty("nyBusinessZone");
    // Chosen, it is saved as chosen.
    const chosen = await screen.findByLabelText(ask);
    fireEvent.change(chosen, { target: { value: "zone1" } });
    save();
    await waitFor(async () => expect(await stored()).toMatchObject({ nyBusinessZone: "zone1" }));
    // Set back to "Choose…", it is cleared, not kept as it was (PR #92's e2e, T07). The first save is over once the
    // form has started again from the year it saved (a new select), ready to change.
    const field = () => screen.getByLabelText(ask) as HTMLSelectElement;
    await waitFor(() => expect([field() !== chosen, field().disabled, field().value]).toEqual([true, false, "zone1"]));
    const cleared = field();
    fireEvent.change(cleared, { target: { value: "" } });
    save();
    await waitFor(async () => expect(await stored()).not.toHaveProperty("nyBusinessZone"));
    await waitFor(() => expect([field() !== cleared, field().value]).toEqual([true, ""]));
  });
});

// A business's tips (Schedule 1-A line 5, SUG-8954): asked in the tips card only of someone with a business. The rule is
// 2026's too, but the US 2026 year isn't open, so the page is 2025's.
describe("a United States year's tips", () => {
  it("asks the tips included in a business's income only once there is a business, and saves them apart from an employee's", async () => {
    let alex!: Person;
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (alex = await seedFinishedUs(s)) });
    await router.navigate(`/returns/2025-us/${alex.id}/income`);
    const add = async (name: string) => fireEvent.click(within(await screen.findByRole("region", { name: "Add to your return" })).getByRole("button", { name: `Add ${name}` }));
    const businessTips = () => screen.queryByLabelText("Qualified tips included in your business's income");
    await add("Tips or overtime pay");
    expect(screen.getByLabelText("Qualified tips as an employee")).toBeTruthy();
    expect(businessTips()).toBeNull();
    await add("Self-employment income");
    expect(businessTips()).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Qualified tips as an employee"), { target: { value: "0" } });
    fireEvent.change(businessTips()!, { target: { value: "3000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    const stored = async () => ((await (await server.call("GET", "/api/years/2025/estimate")).json()) as Estimate).input.answers[alex.id];
    await waitFor(async () => expect(await stored()).toMatchObject({ hasTipsOrOvertime: true, hasSelfEmployment: true, qualifiedTips: "0", businessTips: "3000" }));
  });
});

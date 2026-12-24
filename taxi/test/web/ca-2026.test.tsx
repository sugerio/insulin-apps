import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { catchDownloads, renderApp } from "./support.tsx";

// Canada's 2026, open: Returns offers it beside 2025, a resident of Quebec gets both estimates (federal and Quebec),
// and Finish names the 2025 forms that aren't out for 2026 yet, by agency, and downloads the worksheet alone. What the
// 2025 return can't do (a death, crypto-assets) it can't do in 2026 either, in 2026's words, and someone without a SIN
// is pointed to Form T1261 as in 2025. The real rules and the real year gate: nothing here is mocked. People, employers
// and amounts are fictional.

const YEAR = 2026;

/** No 2026 form is out, so printing a 2026 return downloads none: a download would be a 2025 form. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded for ${YEAR}: ${url}`);
  },
};

/** Mathis, single with a T4 (and in Quebec, an RL-1), every question answered as the engine assumes it, then `answers`. */
async function seed(server: TestServer, options: { province?: "QC" | "ON"; answers?: Record<string, string | boolean> } = {}): Promise<void> {
  const province = options.province ?? "QC";
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const mathis = await call<Person>("POST", "/api/people", { name: "Mathis Lavoie", relationship: "self", birthDate: "1987-09-14" });
  let year = await call<TaxYear>("POST", "/api/years", { year: YEAR, country: "ca", people: [mathis.id] });
  const key = year.key;
  year = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: mathis.id, province, residentAllYear: true }] });
  // 2026 deductions on $64,000 of wages: in Quebec, QPP at 6.3% over the $3,500 exemption, EI at 1.30% and QPIP at
  // 0.430%; elsewhere, CPP at 5.95% over the exemption and EI at 1.63%.
  const t4 =
    province === "QC"
      ? { 14: "64000", 17: "3811.50", 18: "832.00", 22: "7500", 24: "64000", 26: "64000", 55: "275.20", 56: "64000" }
      : { 14: "64000", 16: "3599.75", 18: "1043.20", 22: "9200", 24: "64000", 26: "64000" };
  year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: mathis.id, type: "T4", issuer: "Bouleau Conseil inc.", boxes: t4 });
  if (province === "QC") {
    const rl1 = { A: "64000", B_A: "3811.50", C: "832.00", E: "7100", G: "64000", H: "275.20", I: "64000" };
    year = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: year.revision, personId: mathis.id, type: "RL1", issuer: "Bouleau Conseil inc.", boxes: rl1 });
  }
  // Every question answered as the engine would assume it, and no to those it can't.
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const answers = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(answers).length === 0) break;
    year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: mathis.id, answers });
  }
  if (options.answers) year = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: year.revision, personId: mathis.id, answers: options.answers });
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: year.revision });
}

describe("Canada's 2026 tax year", () => {
  it("is offered on Returns beside 2025, and started for Canada", async () => {
    const { router } = await renderApp("/returns", {
      seed: async (server) => {
        await server.call("POST", "/api/people", { body: { name: "Mathis Lavoie", relationship: "self", birthDate: "1987-09-14" } });
      },
    });
    // 2026 is both countries', as 2025 is.
    const card = (await screen.findByRole("heading", { name: `${YEAR} tax year` })).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(card).getByText("Canada or the United States, or both.")).toBeTruthy();
    const earlier = screen.getByRole("heading", { name: "2025 tax year" }).closest<HTMLElement>('[data-slot="card"]')!;
    expect(within(earlier).getByText("Canada or the United States, or both.")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: `Start ${YEAR}` }));
    expect(await screen.findByRole("heading", { name: `Start ${YEAR}: who is in this year?` })).toBeTruthy();
    // Canada is the country chosen to begin with (the United States' 2026 is test/web/us-2026.test.tsx's). The deadline
    // is 2027's.
    const choice = screen.getByRole("radiogroup", { name: "Which country's return?" });
    expect(within(choice).getByRole("radio", { name: "Canada" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Canada. File by April 30, 2027.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Start ${YEAR}` }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(new RegExp(`^/returns/${YEAR}-ca/[0-9a-f-]{36}/personal$`)));
  });

  it("shows a resident of Quebec both estimates, the federal and the Quebec one", async () => {
    await renderApp(`/returns/${YEAR}-ca/upload`, { seed });
    const summary = await screen.findByRole("group", { name: "Estimate" });
    await within(summary).findByText(/^Federal (refund|balance owing) \$[\d,.]+ · Quebec (refund|balance owing) \$[\d,.]+/);
  });

  it("names on Finish the CRA's and Revenu Québec's forms not out yet, and downloads the worksheet alone", async () => {
    const saved = catchDownloads();
    await renderApp(`/returns/${YEAR}-ca/finish`, { seed, server: { forms: noForms } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(forms).getByText(/Some of your return's 2026 forms aren't out yet/)).toBeTruthy();
    const notOut = within(forms).getByRole("list", { name: "Forms not out yet" });
    expect(within(notOut).getByText(/^CRA:/).textContent).toContain("T1 Income Tax and Benefit Return");
    expect(within(notOut).getByText(/^Revenu Québec: TP-1/)).toBeTruthy();
    // Nothing printed is Revenu Québec's, so there is no language to choose.
    expect(within(forms).queryByRole("radiogroup")).toBeNull();
    fireEvent.click(within(forms).getByRole("button", { name: "Download the worksheet (PDF)" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe(`Taxi ${YEAR} Canadian return - Mathis Lavoie.pdf`);
  });
});

describe("what a 2026 Canadian return can't do, on Finish", () => {
  /** Finish's items under Before you file, once it is clear nothing can be downloaded. */
  async function refused(options: Parameters<typeof seed>[1]): Promise<string[]> {
    await renderApp(`/returns/${YEAR}-ca/finish`, { seed: (server) => seed(server, options), server: { forms: noForms } });
    const before = await screen.findByRole("region", { name: "Before you file" });
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
    return within(before).getAllByRole("listitem").map((item) => item.textContent ?? "");
  }

  it("says a final return for someone who died in 2026 isn't prepared, naming line 20 of the TP-1, and doesn't print it", async () => {
    expect(await refused({ answers: { died: "inYear" } })).toContain(
      "A final return for someone who died in 2026 isn't prepared by this app yet. It reports income to the date of death and property the person is deemed to have disposed of at death, may come with optional returns, and is mailed by the legal representative. Revenu Québec's TP-1 then has “Succession” after the name and the date of death on line 20",
    );
  });

  it("says a disposition of crypto-assets isn't worked out, and doesn't print it", async () => {
    expect(await refused({ province: "ON", answers: { cryptoDisposed: true } })).toContain(
      "Selling, trading, spending or giving away crypto-assets may result in a disposition, which gives a capital gain or loss, or business income or a business loss. This app doesn't work them out yet",
    );
  });

  it("names the letter for someone without a SIN, with Form T1261 as a pointer, without blocking the worksheet", async () => {
    await renderApp(`/returns/${YEAR}-ca/finish`, { seed: (server) => seed(server, { province: "ON", answers: { sinStatus: "none" } }), server: { forms: noForms } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const toAdd = within(forms).getByRole("list", { name: "Forms to fill in yourself" });
    const letter = within(toAdd).getByText(/^A cover letter, and a certified copy of a proof of identity: because you have no SIN: leave the SIN box blank on your return,/);
    expect(letter.textContent).toContain(
      "The CRA's application for an individual tax number for non-residents is Form T1261: it is mailed separately from this return, and its instructions say who may apply",
    );
    expect(within(within(forms).getByRole("list", { name: "Forms not out yet" })).getByText(/^CRA:/).textContent).toContain("Form ON428, Ontario Tax");
    expect(within(forms).getByRole("button", { name: "Download the worksheet (PDF)" })).toBeTruthy();
  });
});

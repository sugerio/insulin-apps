import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// A fact the 2026 US return refuses (SUG-9846; rules/us/2025/retirement.yaml SCOPE.qcd): Income asks someone 70½ or older
// with a taxed IRA distribution whether part of it was a qualified charitable distribution, a yes added there is saved
// and refused on Finish, and nothing prints. People, payers and amounts are fictional.

const ASK = "All or part of an IRA distribution was paid directly to a charity (a qualified charitable distribution)";
const QCD =
  "A qualified charitable distribution, paid from your IRA directly to a charity, isn't taxable: Form 1040, line 4b leaves it out and box 2 of line 4c is checked, which this app doesn't work out yet";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Ruth, single in Florida for 2026, born in this year's `birthDate`, with one Form 1099-R from an IRA: every question
 * answered as the engine assumes it (no to those it can't) but those in `unanswered`, and the slip confirmed.
 */
async function seed(server: TestServer, birthDate: string, unanswered: string[] = []) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const ruth = await call<Person>("POST", "/api/people", { name: "Ruth Calder", relationship: "self", birthDate });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [ruth.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: ruth.id, province: "FL", residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, {
    revision: taxYear.revision,
    personId: ruth.id,
    type: "RIRA",
    issuer: "Harbor IRA",
    boxes: { 1: "10000", "2A": "10000", 4: "1000", "7A": "7" },
  });
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: ruth.id, answers: { hasWages: false, hasIraDistribution: true, hasValidSSN: true } });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => !unanswered.includes(question as string)),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: ruth.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("a qualified charitable distribution on the 2026 return", () => {
  it("asks on Income of someone 75 with a taxed IRA distribution, and a yes added there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, "1951-03-15", ["qualifiedCharitableDistribution"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${ASK}` });
    expect(button.textContent).toContain("A qualified charitable distribution is paid by your IRA's trustee straight to a charity");
    expect(button.textContent).toContain("If you reached 70½ in 2026 after the distribution was paid, answer No.");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ qualifiedCharitableDistribution: true }));
    await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(QCD);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  });

  it("doesn't ask someone who reaches 70½ only in 2027", async () => {
    await renderApp("/returns/2026-us/income", { seed: (s) => seed(s, "1956-07-01"), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: "Add Other income" })).toBeTruthy();
    expect(within(add).queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// A Schedule A item the 2026 US return doesn't take (SUG-8981; rules/us/2026/itemized.yaml SCOPE.itemized): Deductions
// asks someone who itemizes whether they have one, a Yes chosen there is saved and refused on Finish, and nothing
// prints. People, lenders and amounts are fictional.

const ASK = "You have another Schedule A item, listed below, that Taxi doesn't take";
const REFUSED =
  "A Schedule A item this app doesn't work out yet: general sales taxes instead of income taxes (line 5a), points not on a Form 1098 (line 8c), investment interest (line 9, Form 4952), gifts to charity carried over from an earlier year (line 14), a casualty or theft loss (line 16, Form 4684), or another itemized deduction (line 17), a net qualified disaster loss with the standard deduction included (lines 17b and 17c)";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Dana, single in Florida for 2026, with $60,000 of wages and a Form 1098, itemizing her mortgage interest, real estate
 * tax and gifts: every question answered as the engine assumes it (no to those it can't) but the Schedule A items it
 * doesn't take, and the slips confirmed.
 */
async function seed(server: TestServer) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const dana = await call<Person>("POST", "/api/people", { name: "Dana Reyes", relationship: "self", birthDate: "1986-04-04" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [dana.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: dana.id, province: "FL", residentAllYear: true }] });
  for (const slip of [
    { type: "W2", issuer: "Northwind", boxes: { 1: "60000", 2: "5000", 4: "3720", 5: "60000", 6: "870" } },
    { type: "F1098", issuer: "Home Lender", boxes: { 1: "13000", 2: "280000" } },
  ]) {
    taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: dana.id, ...slip });
  }
  const items = { itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "3000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "2500", itemNoncashGifts: "0" };
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, {
    revision: taxYear.revision,
    personId: dana.id,
    answers: { hasWages: true, hasItemized: true, ...items, mortgageQualifies: "yes", mortgageSharedBorrower: "no", mortgageOverValue: "no", cashGiftsNot12f: "no", hasValidSSN: true },
  });
  for (let round = 0; round < 4; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries(
      [...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])].filter(([question]) => question !== "itemizedNotTaken"),
    );
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: dana.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("a Schedule A item the 2026 return doesn't take", () => {
  it("asks on Deductions in the itemized card, and a Yes chosen there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/deductions", { seed, server: { forms: noForms } });
    const select = (await screen.findByLabelText(ASK)) as HTMLSelectElement;
    expect(select.value).toBe("");
    fireEvent.change(select, { target: { value: "yes" } });
    // The page's own Save, beside Save and continue (the card's Form 1098 has one of its own).
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ itemizedNotTaken: "yes" }));
    await router.navigate(router.state.location.pathname.replace(/deductions$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(REFUSED);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  });
});

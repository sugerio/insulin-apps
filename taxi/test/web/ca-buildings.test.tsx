import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The class 1 buildings the Canadian return can't depreciate, on the page (questions.yaml businessBuildingSeparateClass
// and the four after it; federal.yaml T2125.9936 and T776.9936): Income asks them in the self-employment and rental
// cards once class 1 is chosen, and a yes is refused on Finish, which prints nothing. Taxi Tax Analyst's figures for
// SUG-5848 (SUG-5847, section 1). The real rules and server; people, buildings and amounts are fictional.

type Year = 2025 | 2026;
const SEPARATE = "The building is in a separate class you chose for it";
const MANUFACTURING = (year: Year) => `A building for manufacturing or processing, bought or built in ${year}`;
const PURPOSE_BUILT = "A new purpose-built rental building";
const R1 =
  "A building in a class of its own under Income Tax Regulations 1101(5b.1) isn't handled by this app yet: its extra 6% or 2% allowance, the first-year deduction for a manufacturing building and the recapture when its use changes aren't worked out";
const R1_RENTAL =
  "A rental building in a class of its own under Income Tax Regulations 1101(5b.1) isn't handled by this app yet: its extra 6% or 2% allowance, the first-year deduction for a manufacturing building and the recapture when its use changes aren't worked out";
const R2 = (year: Year) =>
  `A manufacturing or processing building bought or built in ${year} isn't handled by this app yet: any choice of a separate class for it must be made on this return (Income Tax Regulations 1101(5b.1)), and its first-year deduction of up to 100% (1100(1)(a.1)(i)) isn't worked out`;
const R3 = "A new purpose-built rental building isn't handled by this app yet: its class of its own (Income Tax Regulations 1101(1ac.1)) and its extra 6% allowance (1100(1)(a.4)) aren't worked out";

/** No form is downloaded here: the refused return prints nothing. Each attempt is counted, in case one is caught. */
const fetched: string[] = [];
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    fetched.push(url);
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

const BUSINESS = {
  hasSelfEmployment: true,
  selfEmploymentKind: "business",
  selfEmploymentGross: "150000",
  selfEmploymentExpenses: "60000",
  businessOutsideProvince: false,
  businessCcaClass: "class1",
  businessUccStart: "300000",
  businessCcaAdditions: "0",
  businessCcaDispositions: "0",
  businessCcaPersonalUse: "0",
  businessCcaLimit: "0",
};
const RENTAL = {
  hasRentalIncome: true,
  rentalGross: "60000",
  rentalExpenses: "18000",
  rentalCcaClass: "class1",
  rentalUccStart: "520000",
  rentalCcaAdditions: "0",
  rentalCcaDispositions: "0",
  rentalCcaLimit: "0",
};

/**
 * Jordan, single in Ontario for `year`, with a T4 and a class 1 building of their business or rented out. `finished`:
 * every other question answered as the engine assumes it (no to those it can't), then the slips confirmed.
 */
async function seed(server: TestServer, year: Year, { building, finished = false }: { building: "business" | "rental"; finished?: boolean }) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const jordan = await call<Person>("POST", "/api/people", { name: "Jordan Okafor", relationship: "self", birthDate: "1975-05-21" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year, country: "ca", people: [jordan.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ON", residentAllYear: true }] });
  taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: jordan.id, type: "T4", issuer: "Maple Row Fabrication Inc.", boxes: { 14: "42000", 22: "5200" } });
  const answers = building === "business" ? { ...BUSINESS, hasRentalIncome: false } : { ...RENTAL, hasSelfEmployment: false };
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: jordan.id, answers });
  if (!finished) return;
  for (let round = 0; round < 3; round += 1) {
    const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: jordan.id, answers: assumed });
  }
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer, year: Year) =>
  Object.values(((await (await server.call("GET", `/api/years/${year}-ca/estimate`, { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

describe("the class 1 building questions on Income", () => {
  it("2026: a business's class 1 building asks the two in its card, no until answered, and another class takes them away", async () => {
    await renderApp("/returns/2026-ca/income", { seed: (s) => seed(s, 2026, { building: "business" }) });
    await screen.findByLabelText("Capital cost allowance");
    for (const label of [SEPARATE, MANUFACTURING(2026)]) {
      expect(select(label).value, label).toBe("");
      expect([...select(label).options].map((option) => option.textContent), label).toEqual(expect.arrayContaining(["No", "Yes"]));
    }
    expect(screen.queryByLabelText(PURPOSE_BUILT)).toBeNull();
    // The help says what the choice is, with the return's year.
    expect(document.body.textContent).toContain("If you bought the building in 2026, answer yes too if you want to make that choice on this return.");
    expect(document.body.textContent).toContain("Answer yes if, in 2026 and after November 3, 2025, you bought or built a building in Canada");
    fireEvent.change(screen.getByLabelText("Capital cost allowance"), { target: { value: "class8" } });
    await waitFor(() => expect(screen.queryByLabelText(SEPARATE)).toBeNull());
    expect(screen.queryByLabelText(MANUFACTURING(2026))).toBeNull();
  });

  it("2026: a rental's class 1 building asks the three in its card", async () => {
    await renderApp("/returns/2026-ca/income", { seed: (s) => seed(s, 2026, { building: "rental" }) });
    await screen.findByLabelText("Capital cost allowance");
    for (const label of [SEPARATE, MANUFACTURING(2026), PURPOSE_BUILT]) expect(select(label).value, label).toBe("");
    expect(document.body.textContent).toContain("Answer no if the only separate class is the one every rental building that cost $50,000 or more is in (1101(1ac))");
    fireEvent.change(screen.getByLabelText("Capital cost allowance"), { target: { value: "class3" } });
    await waitFor(() => expect(screen.queryByLabelText(PURPOSE_BUILT)).toBeNull());
  });
});

describe("a yes is refused on Finish, which prints nothing", () => {
  for (const [year, building, label, key, message] of [
    [2026, "business", SEPARATE, "businessBuildingSeparateClass", R1],
    [2026, "business", MANUFACTURING(2026), "businessManufacturingBuilding", R2(2026)],
    [2025, "business", MANUFACTURING(2025), "businessManufacturingBuilding", R2(2025)],
    [2026, "rental", SEPARATE, "rentalBuildingSeparateClass", R1_RENTAL],
    [2026, "rental", MANUFACTURING(2026), "rentalManufacturingBuilding", R2(2026)],
    [2026, "rental", PURPOSE_BUILT, "rentalPurposeBuilt", R3],
  ] as const) {
    it(`${year}, ${building}: "${label}" answered yes`, async () => {
      const { server, router } = await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { building, finished: true }), server: { forms: noForms } });
      fetched.length = 0;
      await screen.findByLabelText(label);
      // Finished: each was answered no as assumed, and nothing is missing, refused or assumed, so nothing but this answer
      // stops the return.
      expect(select(label).value).toBe("no");
      const before = ((await (await server.call("GET", `/api/years/${year}-ca/estimate`, { as: OWNER })).json()) as Estimate).result.people[0]!;
      expect({ missing: before.missing, unhandled: before.unhandled, estimates: before.estimates }).toEqual({ missing: [], unhandled: [], estimates: [] });
      fireEvent.change(select(label), { target: { value: "yes" } });
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, year)).toMatchObject({ [key]: "yes" }));
      await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
      const toDo = await screen.findByRole("region", { name: "Before you file" });
      expect(within(toDo).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(message);
      const forms = screen.getByRole("region", { name: "Your forms" });
      expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
      expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
      expect(fetched).toEqual([]);
    });
  }
});

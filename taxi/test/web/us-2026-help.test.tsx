import "./setup.ts";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { Country } from "../../src/app/shared/people.ts";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The United States' 2026, opened here as it will be once its rules are all in (shared/rules/index.ts keeps it closed
// until then). Its care, education, student loan interest and HSA questions are 2025's a year on (rules/us/2025/), and
// their help says what each credit or deduction leaves out or counts (incident SUG-8967, Fix B): the pages show it.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => {
  const rules = await actual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: Country) => [...rules.openYears(country), ...(country === "us" ? [2026] : [])];
  return { ...rules, openYears, isOpen: (country: Country, year: number) => openYears(country).includes(year) };
});

/** Alex, single in Florida with a W-2 and Ava, 10, who paid for care, for college and on a student loan, with an HSA. */
async function seed(server: TestServer): Promise<Person> {
  const add = async (name: string, relationship: string, birthDate: string) =>
    (await (await server.call("POST", "/api/people", { body: { name, relationship, birthDate } })).json()) as Person;
  const alex = await add("Alex Rivera", "self", "1991-03-03");
  const ava = await add("Ava Rivera", "child", "2016-04-04");
  const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
  let year = await call("POST", "/api/years", { year: 2026, country: "us", people: [alex.id, ava.id] });
  year = await call("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] });
  year = await call("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: alex.id, type: "W2", issuer: "Harbor Supply", boxes: { 1: "52000", 2: "4200", 4: "3224", 5: "52000", 6: "754" } });
  year = await call("PUT", "/api/years/2026-us/answers", {
    revision: year.revision,
    personId: alex.id,
    answers: { hasWages: true, hasValidSSN: true, paidHalfOfHome: true, paidForCare: true, paidForEducation: true, hasStudentLoan: true, hasHsa: true },
  });
  await call("PUT", "/api/years/2026-us/answers", {
    revision: year.revision,
    personId: ava.id,
    answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true },
  });
  return alex;
}

describe("the 2026 care, education, student loan interest and HSA questions", () => {
  it("say on Personal info what isn't care, and each education credit's rule for books, less refunds", async () => {
    let alex!: Person;
    const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seed(s)) });
    await screen.findByRole("heading", { name: "2026 US tax year" });
    await router.navigate(`/returns/2026-us/${alex.id}/personal`);
    const child = (await screen.findByRole("heading", { name: "Dependant: Ava Rivera" })).closest<HTMLElement>("[data-slot=card]")!;
    const care = await within(child).findByRole("textbox", { name: "Care you paid for them in 2026 so you could work" });
    const careHelp = care.closest("label")?.textContent ?? within(child).getByText(/^Paid in 2026 for care given in 2026/).textContent!;
    expect(careHelp).toContain("your share of the employment taxes on a care provider's wages");
    expect(careHelp).toContain("summer school, tutoring or overnight camp; transportation, unless the care provider takes them to or from the care; child support");
    expect(careHelp).toContain("Care outside your home counts for someone 13 or older only if they regularly spend at least 8 hours a day in your home");
    expect(screen.getByText(/Not overnight camp, summer school or tutoring, school from kindergarten up/)).toBeTruthy();
    const own = await screen.findByRole("textbox", { name: "Your own qualified education expenses in 2026" });
    const ownHelp = own.closest("label")?.textContent ?? screen.getByText(/^Tuition and the fees you had to pay the school/).textContent!;
    expect(ownHelp).toContain("and less refunds of these expenses you got in 2026, or after it but before you file");
    expect(ownHelp).toContain("but for the lifetime learning credit only if you had to pay them to the school to enroll or attend");
    expect(ownHelp).toContain("Either credit needs a Form 1098-T from the school for 2026");
  });

  it("say on Deductions what student loan interest isn't deducted, and that someone else's HSA contributions for you count", async () => {
    let alex!: Person;
    const { router } = await renderApp("/returns", { seed: async (s) => void (alex = await seed(s)) });
    await screen.findByRole("heading", { name: "2026 US tax year" });
    await router.navigate(`/returns/2026-us/${alex.id}/deductions`);
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(
      within(onReturn).getByText(/Not interest your employer paid through an educational assistance program, or interest paid with tax-free earnings of a qualified tuition program \(a 529 plan\): neither is deducted/),
    ).toBeTruthy();
    const contributions = within(onReturn).getByLabelText("HSA contributions for 2026 made by you, or by someone else for you, but not by your employer");
    fireEvent.change(contributions, { target: { value: "2000" } });
    expect(within(onReturn).getByText(/^Such as money a parent or a relative put in your HSA for you\. Not your employer's, or your pre-tax contributions through your employer's payroll \(a cafeteria plan\)/)).toBeTruthy();
    expect(within(onReturn).getByText(/even if only your employer, your payroll or someone else put money in/)).toBeTruthy();
  });
});

import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// New York's two questions about the spouse of a married filer not filing jointly (SUG-10582): the tuition paid for the
// spouse's courses, on Credits, and whether the spouse is required to file a New York return, on Deductions: asked of a
// married head of household (SUG-10582) and of a married filer filing separately (SUG-11053) whose spouse's New York
// return isn't prepared here. Each is asked only where it can change the return, and a return saved before they were
// asked lists them until they are answered.

const KEY = "2026-us";
const TUITION = "Undergraduate tuition you paid in 2026 for your spouse's courses";
const NY_RETURN = "Your spouse is required to file a New York return for 2026";
/** The answer for a spouse filing as a head of household considered unmarried under IRC 7703(b) (SUG-11053, row 3). */
const SPOUSE_HOH = /^My spouse files as head of household, considered unmarried under IRC 7703\(b\)/;
const LIVED_APART = "You and your spouse lived apart all of the last 6 months of 2026";

/**
 * Who is seeded: Ines, married filing separately, her spouse living with her and not in this year, or the same return
 * single; with `-itemized`, $9,000 of mortgage interest (IT-196 9,000, over the 8,000 standard deduction), or with
 * `-at-standard` $8,000 (IT-196 8,000, no more); or `separate-spouse-nj`, Ines with $9,000 and her spouse Theo in this
 * year, living in New Jersey (no New York return of his is prepared); or Kenji, head of household with his daughter, married to a nonresident alien who lives in the home (route
 * (i)), who itemizes $6,000 of real estate tax (IT-196 15,000, over the 11,200 standard deduction) or $2,200 (IT-196
 * 11,200, no more); or Kenji with $6,000, married to a U.S. citizen who didn't live in his home from July through
 * December (route (ii), considered unmarried under IRC 7703(b)).
 */
type Who = "separate" | "separate-itemized" | "separate-at-standard" | "separate-spouse-nj" | "single" | "single-itemized" | "hoh" | "hoh-at-standard" | "hoh-apart";

/** The seeded return, answered but for SUG-10582's two questions unless `answers` adds them (`null` leaves one out). */
async function seed(server: TestServer, who: Who, answers: Record<string, string | boolean | null> = {}): Promise<Person> {
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const hoh = who === "hoh" || who === "hoh-at-standard" || who === "hoh-apart";
  const single = who === "single" || who === "single-itemized";
  const separate = who === "separate" || who === "separate-itemized" || who === "separate-at-standard" || who === "separate-spouse-nj";
  const spouseInYear = who === "separate-spouse-nj";
  // Mortgage interest on a Form 1098: IT-196 is it, with the real estate tax.
  const interest = hoh || who.endsWith("-itemized") || spouseInYear ? 9000 : who === "separate-at-standard" ? 8000 : 0;
  const person = await call<Person>("POST", "/api/people", hoh ? { name: "Kenji Arai", relationship: "self", birthDate: "1985-11-02" } : { name: "Ines Ward", relationship: "self", birthDate: "1991-10-20" });
  const emi = hoh ? await call<Person>("POST", "/api/people", { name: "Emi Arai", relationship: "child", birthDate: "2016-07-07" }) : null;
  // The spouse is in the profile, not in this year: their return isn't prepared here.
  // The spouse is in the profile; in this year only for `separate-spouse-nj`, else their return isn't prepared here.
  const spouse = single ? null : await call<Person>("POST", "/api/people", { name: hoh ? "Yui Arai" : "Theo Ward", relationship: "spouse", birthDate: "1987-03-03" });
  const inYear = [person.id, ...(emi ? [emi.id] : []), ...(spouseInYear ? [spouse!.id] : [])];
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: inYear });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision, maritalStatus: single ? "single" : "married", ...(single ? {} : { filingStatus: "separate" }),
    adults: [{ personId: person.id, province: "NY", residentAllYear: true }, ...(spouseInYear ? [{ personId: spouse!.id, province: "NJ", residentAllYear: true }] : [])],
  });
  const wages = hoh ? 70000 : 40000;
  const boxes = { 1: String(wages), 2: hoh ? "6500" : "3000", 4: (wages * 0.062).toFixed(2), 5: String(wages), 6: (wages * 0.0145).toFixed(2), 15: "NY", 16: String(wages), 17: hoh ? "3300" : "1700" };
  year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: "W2", issuer: "Example Works", boxes });
  if (interest > 0) year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: person.id, type: "F1098", issuer: "Example Home Lender", boxes: { 1: String(interest), 2: "250000" } });
  if (emi) {
    const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
    year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: emi.id, answers: child });
  }
  const itemized = { itemMedical: "0", itemStateTax: "0", itemRealEstateTax: !hoh ? "0" : who === "hoh-at-standard" ? "2200" : "6000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0", mortgageQualifies: "yes", mortgageSharedBorrower: "no", mortgageOverValue: "no", foreignRealEstateTax: "0", nyPropertyTaxCredits: "0", itemizedNotTaken: "no" };
  const given = {
    ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasCarLoan: false, hasSelfEmployment: false },
    ...{ hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false },
    ...{ hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: interest > 0, hasOtherIncome: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false },
    ...{ registeredPartnerInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false, qualifiedOpportunityFund: false, hasOtherSales: false },
    ...{ medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, foreignTrust: false, hasOtherInterest: false },
    ...{ livedInStateAllYear: true, nyLocality: "elsewhere", nycLivingQuarters: false, yonkersLivingQuarters: false, nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, ny529: "0", nyEstimatedPayments: "0", nySalesTax: "0", nyTuitionPaid: false },
    ...(single ? {} : { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, partnerNotMarried: false }),
    ...(separate && !spouseInYear ? { spouseItemizes: false, separateSpouseBoxes: false, spouseNyFederalAgi: "0", spouseNyDependents: "0" } : {}),
    ...(interest > 0 ? itemized : {}),
    // A married head of household through a nonresident-alien spouse (route (i)) is asked whether the spouse itemizes on
    // a U.S. return (IRC 63(c)(6)(A), SUG-10891): this one doesn't.
    ...(hoh ? { paidForCare: false, priorYearCare: false, priorDisallowedCtc: false, paidHalfOfHome: true, spouseNonresidentAlien: who !== "hoh-apart", livedApartLastSixMonths: who === "hoh-apart", spouseItemizes: false } : {}),
    ...answers,
  };
  // An answer left out (null) is one the return was saved without.
  const saved = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null));
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: person.id, answers: saved });
  if (spouseInYear) {
    // Theo: $30,000 of wages in New Jersey, the federal return's answers, none of New York's.
    const theo = { 1: "30000", 2: "2000", 4: "1860.00", 5: "30000", 6: "435.00", 15: "NJ", 16: "30000", 17: "600" };
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: spouse!.id, type: "W2", issuer: "Example Harbor Co", boxes: theo });
    const own = Object.fromEntries(Object.entries(given).filter(([key]) => !/^(ny|livedInStateAllYear|item|mortgage|partnerNotMarried)/.test(key)));
    year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: spouse!.id, answers: { ...own, hasItemized: false } });
  }
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return person;
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((line) => line.id === id)?.value;
const stepsOf = async (server: TestServer) => ((await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear).returns[0]!.steps;

/** The seeded person's page for a step. */
async function open(who: Who, step: string, answers: Record<string, string | boolean | null> = {}) {
  let person!: Person;
  const { server, router } = await renderApp("/returns", { seed: async (s) => void (person = await seed(s, who, answers)) });
  await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  await router.navigate(`/returns/${KEY}/${person.id}/${step}`);
  return { server, router, person };
}

describe("New York's questions about the spouse of a married filer not filing jointly", () => {
  it("lists the spouse's New York return on a separate return saved before it was asked, as needed, until it is answered", async () => {
    const { server, person } = await open("separate-itemized", "finish", { nySpouseTuition: "0" });
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(await within(before).findByText(`Needed: ${NY_RETURN}.`)).toBeTruthy();
    expect((await stepsOf(server)).deductions).toBe("todo");
    let estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toEqual(["nySpouseNyReturn"]);
    expect(lineOf(estimate, "IT201.38")).toBeNull();

    const year = (await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear;
    const saved = await server.call("PUT", `/api/years/${KEY}/answers`, { as: OWNER, body: { revision: year.revision, personId: person.id, answers: { nySpouseNyReturn: "no" } } });
    expect(saved.status).toBe(200);
    estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.missing).toEqual([]);
    // Not required to file: the larger, IT-196's 9,000, though the federal return takes its standard deduction.
    expect(lineOf(estimate, "IT201.38")).toBe("31000");
    expect((await stepsOf(server)).deductions).toBe("done");
  });

  it("asks a married head of household's return saved before the lived-apart question that first, then the spouse's New York return", async () => {
    // Route (i) (the spouse a nonresident alien) or route (ii) (considered unmarried under IRC 7703(b)): only the second is
    // outside Tax Law 615(b)(1), so the lived-apart question (Personal info) comes before the spouse's New York return.
    const { server, person } = await open("hoh", "finish", { nySpouseTuition: "0", livedApartLastSixMonths: null });
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(await within(before).findByText(`Needed: ${LIVED_APART}.`)).toBeTruthy();
    expect(within(before).queryByText(`Needed: ${NY_RETURN}.`)).toBeNull();
    let estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toContain("livedApartLastSixMonths");
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).not.toContain("nySpouseNyReturn");

    const year = (await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear;
    const saved = await server.call("PUT", `/api/years/${KEY}/answers`, { as: OWNER, body: { revision: year.revision, personId: person.id, answers: { livedApartLastSixMonths: false } } });
    expect(saved.status).toBe(200);
    estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toEqual(["nySpouseNyReturn"]);
  });

  it("asks a married filer filing separately the tuition paid for the spouse's courses on Credits, and counts it", async () => {
    const { server, person } = await open("separate", "credits");
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    fireEvent.click(await within(toAdd).findByRole("button", { name: `Add ${TUITION}` }));
    fireEvent.change(await screen.findByRole("textbox", { name: TUITION }), { target: { value: "3000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nySpouseTuition: "3000" }));
    // The college tuition credit, $200 under $5,000 of tuition: payments 1,700 + 200, less the tax of 1,565.
    const estimate = await estimateOf(server);
    expect(lineOf(estimate, "IT201.76")).toBe("1900");
    expect(lineOf(estimate, "IT201.78")).toBe("335");
  });

  it("asks a married filer filing separately whose New York itemized deductions are larger whether the spouse files a New York return, on Deductions", async () => {
    // Married filing separately with the spouse's return not here, New York no longer takes the federal return's choice
    // (Tax Law 615(a), (b)(1); SUG-11053, row 2): this one takes the federal standard deduction.
    const { server, person } = await open("separate-itemized", "deductions", { nySpouseTuition: "0" });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const choice = (await within(onReturn).findByLabelText(NY_RETURN)) as HTMLSelectElement;
    expect(choice.value).toBe("");
    expect([...choice.options].some((option) => SPOUSE_HOH.test(option.text))).toBe(true);
    fireEvent.change(choice, { target: { value: "standard" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nySpouseNyReturn: "standard" }));
    // The spouse takes New York's standard deduction, so does this return: 40,000 - 8,000.
    expect(lineOf(await estimateOf(server), "IT201.38")).toBe("32000");
    expect((await stepsOf(server)).deductions).toBe("done");
  });

  it("asks a separate filer whose spouse's return is here but who lives in New Jersey whether the spouse files a New York return", async () => {
    // Taxi prepares no Form IT-203, which Tax Law 651(a)(3) may require of the spouse (SUG-11053, row 1).
    const { server, person } = await open("separate-spouse-nj", "deductions", { nySpouseTuition: "0" });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const choice = (await within(onReturn).findByLabelText(NY_RETURN)) as HTMLSelectElement;
    expect(choice.value).toBe("");
    let estimate = await estimateOf(server);
    expect(estimate.result.people.find((each) => each.personId === person.id)!.missing.map((each) => each.question)).toContain("nySpouseNyReturn");
    fireEvent.change(choice, { target: { value: "standard" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nySpouseNyReturn: "standard" }));
    estimate = await estimateOf(server);
    const ines = estimate.result.people.find((each) => each.personId === person.id)!;
    // Required to file and taking its standard deduction: so does this return, 40,000 - 8,000.
    expect(ines.lines.find((line) => line.id === "IT201.38")?.value).toBe("32000");
    expect(ines.missing).toEqual([]);
  });

  it("takes IT-196 for a separate filer whose spouse is a head of household considered unmarried, and leaves the federal return as it was", async () => {
    const { server, person } = await open("separate-itemized", "deductions", { nySpouseTuition: "0", nySpouseNyReturn: "standard" });
    await screen.findByRole("region", { name: "On your return" });
    const federal = (estimate: Estimate) => estimate.result.people[0]!.lines.filter((line) => !line.id.startsWith("IT") && !line.id.startsWith("NY"));
    const before = await estimateOf(server);
    expect(lineOf(before, "IT201.38")).toBe("32000");
    const year = (await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear;
    const saved = await server.call("PUT", `/api/years/${KEY}/answers`, { as: OWNER, body: { revision: year.revision, personId: person.id, answers: { nySpouseNyReturn: "headOfHousehold" } } });
    expect(saved.status).toBe(200);
    const after = await estimateOf(server);
    expect(after.input.answers[person.id]).toMatchObject({ nySpouseNyReturn: "headOfHousehold" });
    // Outside Tax Law 615(b)(1): the larger, IT-196's 9,000 (40,000 - 9,000), and New York's alone.
    expect(lineOf(after, "IT201.38")).toBe("31000");
    expect(federal(after)).toEqual(federal(before));
    expect(after.result.people[0]!.missing).toEqual([]);
  });

  it("doesn't ask a married filer filing separately whose New York standard deduction is more than the itemized deductions", async () => {
    const { server } = await open("separate-at-standard", "deductions", { nySpouseTuition: "0" });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(await within(onReturn).findByText("Gifts to charity, or expenses you can itemize")).toBeTruthy();
    expect(screen.queryByText(NY_RETURN)).toBeNull();
    const estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.questions).not.toContain("nySpouseNyReturn");
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect(lineOf(estimate, "IT201.38")).toBe("32000");
    expect((await stepsOf(server)).deductions).toBe("done");
  });

  it("doesn't ask a single filer on Deductions, who takes the larger", async () => {
    const { server } = await open("single-itemized", "deductions");
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(await within(onReturn).findByText("Gifts to charity, or expenses you can itemize")).toBeTruthy();
    expect(screen.queryByText(NY_RETURN)).toBeNull();
    const estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.questions).not.toContain("nySpouseNyReturn");
    // IT-196's 9,000: 40,000 - 9,000.
    expect(lineOf(estimate, "IT201.38")).toBe("31000");
    expect((await stepsOf(server)).deductions).toBe("done");
  });

  it("asks a single filer neither", async () => {
    await open("single", "credits");
    const toAdd = await screen.findByRole("region", { name: "Add to your return" });
    expect(await within(toAdd).findByRole("button", { name: /^Add New York sales or use tax/ })).toBeTruthy();
    expect(screen.queryByText(TUITION)).toBeNull();
  });

  it("asks a married head of household whose New York itemized deductions are larger whether the spouse files a New York return, on Deductions", async () => {
    const { server, person, router } = await open("hoh", "deductions", { nySpouseTuition: "0" });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const choice = (await within(onReturn).findByLabelText(NY_RETURN)) as HTMLSelectElement;
    // No default: it is on the return, not chosen, until it is answered.
    expect(choice.value).toBe("");
    expect(screen.queryByRole("button", { name: `Add ${NY_RETURN}` })).toBeNull();
    fireEvent.change(choice, { target: { value: "standard" } });
    // The page's own Save, beside Save and continue (the Form 1098 on the card has one of its own).
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }).previousElementSibling as HTMLButtonElement);
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nySpouseNyReturn: "standard" }));
    // The spouse takes New York's standard deduction, so does this return: 70,000 - 11,200 - 1,000.
    expect(lineOf(await estimateOf(server), "IT201.38")).toBe("57800");
    expect((await stepsOf(server)).deductions).toBe("done");
    expect(router.state.location.pathname).toBe(`/returns/${KEY}/${person.id}/deductions`);
  });

  it("doesn't ask a married head of household whose New York standard deduction is at least the itemized deductions", async () => {
    const { server } = await open("hoh-at-standard", "deductions", { nySpouseTuition: "0" });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(await within(onReturn).findByText("Gifts to charity, or expenses you can itemize")).toBeTruthy();
    expect(screen.queryByText(NY_RETURN)).toBeNull();
    const estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.questions).not.toContain("nySpouseNyReturn");
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect(lineOf(estimate, "IT201.38")).toBe("57800");
    expect((await stepsOf(server)).deductions).toBe("done");
  });

  it("doesn't ask a married head of household who lived apart from the spouse, who takes the larger", async () => {
    // Considered unmarried under IRC 7703(b), outside Tax Law 615(b)(1) with the spouse (Chengjun Yuan, SUG-10883).
    const { server } = await open("hoh-apart", "deductions", { nySpouseTuition: "0" });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    expect(await within(onReturn).findByText("Gifts to charity, or expenses you can itemize")).toBeTruthy();
    expect(screen.queryByText(NY_RETURN)).toBeNull();
    const estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.questions).not.toContain("nySpouseNyReturn");
    expect(estimate.result.people[0]!.missing).toEqual([]);
    // IT-196's 15,000: 70,000 - 15,000 - 1,000.
    expect(lineOf(estimate, "IT201.38")).toBe("54000");
    expect((await stepsOf(server)).deductions).toBe("done");
  });

  it("lists both on a return saved before they were asked until they are answered, the tuition as an estimate of 0", async () => {
    const { server, router, person } = await open("hoh", "finish");
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(await within(before).findByText(`Not answered yet: ${TUITION}.`)).toBeTruthy();
    // With no default, it is needed: the lines it changes wait for it.
    expect(within(before).getByText(`Needed: ${NY_RETURN}.`)).toBeTruthy();
    expect(await stepsOf(server)).toMatchObject({ deductions: "todo", credits: "todo" });
    // The tuition counts as 0 until it is answered; the deduction waits for the spouse's answer.
    let estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.estimates.map((each) => each.question)).toContain("nySpouseTuition");
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toContain("nySpouseNyReturn");
    expect(lineOf(estimate, "IT201.38")).toBeNull();

    // Credits names it at the top; saving the step answers it as none.
    await router.navigate(`/returns/${KEY}/${person.id}/credits`);
    const left = (await screen.findByText("To finish this step")).closest<HTMLElement>("[role=status]")!;
    expect(within(left).getByRole("button", { name: TUITION })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server)).input.answers[person.id]).toMatchObject({ nySpouseTuition: "0" }));
    expect((await stepsOf(server)).credits).toBe("done");

    const year = (await (await server.call("GET", `/api/years/${KEY}`, { as: OWNER })).json()) as TaxYear;
    const saved = await server.call("PUT", `/api/years/${KEY}/answers`, { as: OWNER, body: { revision: year.revision, personId: person.id, answers: { nySpouseNyReturn: "no" } } });
    expect(saved.status).toBe(200);
    estimate = await estimateOf(server);
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect(estimate.result.people[0]!.estimates).toEqual([]);
    // Not required to file: the larger, IT-196's 15,000.
    expect(lineOf(estimate, "IT201.38")).toBe("54000");
    expect(await stepsOf(server)).toMatchObject({ deductions: "done", credits: "done" });
  });
});

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTE_TABLE, fileRoutes, type ApiCatalog, type Estimate, type Person, type TaxYear, type YearList } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { LATER, LATER_F1040 } from "../support/later-year.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A later year compiled for both countries and open for the United States only (test/support/later-year.ts): it is
// offered, started and opened there, and refused for Canada on every route; and it prints only the forms it lists
// itself, never an earlier year's PDF, naming the forms that aren't out yet.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => (await import("../support/later-year.ts")).withLaterYear(await actual(), "us"));

let server: TestServer;
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const addPerson = (name: string, relationship: string, birthDate = "1984-02-02") =>
  json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);
const start = (year: number, country: "ca" | "us", people: string[]) => server.call("POST", "/api/years", { body: { year, country, people } });

/** A year of the profile written straight into the database, as one started while its year was open would be. */
async function insertYear(year: number, country: "ca" | "us", personId: string): Promise<void> {
  const owner = "avery.owner@example.test";
  const profile = await server.db.prepare("SELECT id FROM households WHERE org_id = ?").bind(owner).first<{ id: string }>();
  const id = crypto.randomUUID();
  await server.db.batch([
    server.db
      .prepare("INSERT INTO tax_years (id, org_id, household_id, year, country, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, 0)")
      .bind(id, owner, profile!.id, year, country),
    server.db.prepare("INSERT INTO tax_year_people (tax_year_id, person_id, org_id, created_at) VALUES (?, ?, ?, 0)").bind(id, personId, owner),
  ]);
}

/** Every route that names a year, with `year` in its path and made-up, well-formed values for the rest. */
const yearRoutes = [...ROUTE_TABLE, ...Object.values(fileRoutes)]
  .filter((route) => route.path.includes(":year"))
  .map((route) => ({
    method: route.method,
    path: (year: string) => route.path.replace(":year", year).replace(":hint", "someHint").replace(/:[A-Za-z]+/g, "0b6c3f4e-8a52-4d7f-9a43-5b0c2d9e1f70"),
  }));

describe("a year opened for one country", () => {
  beforeEach(async () => {
    server = await startServer();
  });

  it("is offered, started and opened for that country only", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    const list = await json<YearList>(server.call("GET", "/api/years"));
    expect(list.supported).toEqual([
      { country: "ca", years: [2025, 2026] },
      { country: "us", years: [2025, 2026, LATER] },
    ]);
    const us = await json<TaxYear>(start(LATER, "us", [jordan.id]), 201);
    expect(us.key).toBe(`${LATER}-us`);
    expect((await json<TaxYear>(server.call("GET", `/api/years/${LATER}-us`))).key).toBe(`${LATER}-us`);
    expect((await json<TaxYear>(server.call("GET", `/api/years/${LATER}`))).key).toBe(`${LATER}-us`);
    expect((await json<Estimate>(server.call("GET", `/api/years/${LATER}-us/estimate`))).input.year).toBe(LATER);
    // Canada's isn't open: starting it is refused, saying so.
    const refused = await json<{ error: { code: string; issues: { path: string; message: string }[] } }>(start(LATER, "ca", [jordan.id]), 400);
    expect(refused.error.code).toBe("validation_failed");
    expect(refused.error.issues).toEqual([{ path: "year", message: `Taxi doesn't prepare ${LATER} Canadian returns yet` }]);
    // A year open for no country, as before.
    const never = await json<{ error: { issues: { path: string; message: string }[] } }>(start(2031, "us", [jordan.id]), 400);
    expect(never.error.issues).toEqual([{ path: "year", message: `Only 2025, 2026 and ${LATER} are supported` }]);
    expect((await json<YearList>(server.call("GET", "/api/years"))).years.map((year) => year.key)).toEqual([`${LATER}-us`]);
  });

  it("refuses the other country's year on every year route, by its key or by a bare year", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    await json<TaxYear>(start(2025, "ca", [jordan.id]), 201);
    // Canada's later year in the database, as if it had been started while it was open: no route reaches it.
    await insertYear(LATER, "ca", jordan.id);
    expect((await json<YearList>(server.call("GET", "/api/years"))).years.map((year) => year.key)).toEqual(["2025-ca"]);
    expect(yearRoutes.length).toBeGreaterThan(15);
    for (const route of yearRoutes) {
      for (const year of [`${LATER}-ca`, String(LATER)]) {
        const refused = await json<{ error: { message: string } }>(server.call(route.method, route.path(year), route.method === "GET" ? {} : { body: {} }), 404);
        expect(refused.error.message, `${route.method} ${route.path(year)}`).toBe(`Taxi doesn't prepare ${LATER} Canadian returns yet`);
      }
    }
    // A year open for neither country names nothing, as before.
    expect((await json<{ error: { message: string } }>(server.call("GET", "/api/years/2031-us"), 404)).error.message).toBe(`Only 2025, 2026 and ${LATER} are supported`);
    // A write with a valid body is refused too, before it changes anything.
    const write = await json<{ error: { message: string } }>(
      server.call("PUT", `/api/years/${LATER}/answers`, { body: { revision: 1, personId: jordan.id, answers: { hasWages: true } } }),
      404,
    );
    expect(write.error.message).toBe(`Taxi doesn't prepare ${LATER} Canadian returns yet`);
    expect(await server.db.prepare("SELECT count(*) AS n FROM answers").first<{ n: number }>()).toEqual({ n: 0 });

    // With the United States' later year started too, a bare year names it alone, and it names no other year.
    await json<TaxYear>(start(LATER, "us", [jordan.id]), 201);
    const us = await json<TaxYear>(server.call("GET", `/api/years/${LATER}`));
    expect([us.key, us.otherKey]).toEqual([`${LATER}-us`, null]);
    expect((await json<YearList>(server.call("GET", "/api/years"))).years.map((year) => year.key)).toEqual([`${LATER}-us`, "2025-ca"]);
    expect((await server.call("GET", `/api/years/${LATER}-ca/estimate`)).status).toBe(404);
  });
});

describe("a later year's forms", () => {
  const forms2025 = [...rulesFor("us", 2025)!.forms.values()];
  /** Blank pages for each form the later year lists, counting the downloads. */
  function standIn(): FormSource & { fetched: string[] } {
    const fetched: string[] = [];
    return {
      fetched,
      checkHash: false,
      async fetch(url) {
        fetched.push(url);
        const form = [...rulesFor("us", LATER)!.forms.values()].find((each) => each.url === url)!;
        const pdf = await PDFDocument.create();
        for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
        return pdf.save();
      },
    };
  }
  const ANSWERS = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" };

  /** Alex, single in California with a W-2, every answer given: a finished later-year return. */
  async function finishedInCalifornia(): Promise<Person> {
    const alex = await addPerson("Alex Rivera", "self");
    let year = await json<TaxYear>(start(LATER, "us", [alex.id]), 201);
    year = await json<TaxYear>(
      server.call("PUT", `/api/years/${LATER}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "CA", residentAllYear: true }] } }),
    );
    const boxes = { 1: "40000", 2: "3500", 4: "0", 5: "40000", 6: "580", 15: "CA", 16: "40000", 17: "1500" };
    year = await json<TaxYear>(server.call("POST", `/api/years/${LATER}/slips`, { body: { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes } }), 201);
    const california = { livedInCaliforniaAllYear: true, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false, caEstimatedPayments: "0" };
    year = await json<TaxYear>(server.call("PUT", `/api/years/${LATER}/answers`, { body: { revision: year.revision, personId: alex.id, answers: { ...ANSWERS, ...california } } }));
    year = await json<TaxYear>(server.call("POST", `/api/years/${LATER}/slips/confirm`, { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    return alex;
  }

  it("says in GET /api/catalog what the PDF holds while some forms aren't out", async () => {
    server = await startServer();
    const { endpoints } = await json<ApiCatalog>(server.call("GET", "/api/catalog"));
    const forms = endpoints.find((each) => each.method === "GET" && each.path === "/api/years/{year}/returns/{personId}/forms")!;
    expect(forms.summary).toMatch(/aren't out yet.*the forms that are out.*worksheet/s);
  });

  it("prints only the forms it lists, never an earlier year's PDF, and names the forms not out yet by agency", async () => {
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const alex = await finishedInCalifornia();
    for (const query of ["", "?download=1", "?language=fr"]) {
      const response = await server.call("GET", `/api/years/${LATER}-us/returns/${alex.id}/forms${query}`);
      expect(response.status, await response.clone().text()).toBe(200);
      const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
      const text: string[] = [];
      for (let page = 1; page <= doc.numPages; page += 1) {
        text.push((await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item ? [item.str] : [])).join(" "));
      }
      // Form 1040's own pages, then the worksheet, which comes first with what isn't out.
      const worksheet = text.slice(2).join(" ").replace(/\s+/g, " ");
      expect(worksheet).toContain(`Not ready to file yet: these ${LATER} forms aren't out yet`);
      expect(worksheet).toContain("California's Franchise Tax Board (FTB): Form 540, California Resident Income Tax Return");
      expect(worksheet).not.toMatch(/IRS: .*Form 1040, U\.S\. Individual Income Tax Return/);
      // Nor does it say how to file a return that isn't ready, or that Form 540, which isn't out, follows Form 1040.
      expect(worksheet).not.toMatch(/come after the federal forms|Mail the return|Mail Form 540|To file online/);
      expect(worksheet).toContain("Every line Taxi works out is listed below with how it was worked out.");
    }
    // Only the later year's own Form 1040 was downloaded, never a 2025 form; none of 2025's is kept for printing.
    expect(source.fetched).toEqual([LATER_F1040.url]);
    expect(source.fetched.some((url) => forms2025.some((form) => form.url === url))).toBe(false);
    const kept = await server.db.prepare("SELECT url FROM form_files").all<{ url: string }>();
    expect(kept.results.map((row) => row.url)).toEqual([LATER_F1040.url]);
  }, 60_000);
});

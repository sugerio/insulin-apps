import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { ANY_CAUTION, cautionOf } from "../support/state-caution.ts";
import { textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The caution on California's and New York's returns on the worksheet (SUG-8457): once for the agency on a return that
// files its state's return, alone or joint, after where to mail it, and on no other return. These are 2025 returns, the
// only US year that prints these forms: 2026 lists none of its own yet, and its worksheet leaves out every state's filing
// steps, the caution with them, until they are out (state-notes-not-out.test.ts, which checks it for Virginia's, Ohio's
// and Pennsylvania's 2026 returns, SUG-10757). 2026's entries carry the same caution, and Virginia's, Ohio's and
// Pennsylvania's theirs (test/engine/state-caution.test.ts).

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** Blank pages for each 2025 form, US or Canadian, each with one empty fill-in field as the IRS's have. */
function standIn(): FormSource {
  const forms = [...rulesFor("us", 2025)!.forms.values(), ...rulesFor("ca", 2025)!.forms.values()];
  return {
    checkHash: false,
    async fetch(url) {
      const form = forms.find((each) => each.url === url)!;
      const pdf = await PDFDocument.create();
      for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
      pdf.getForm().createTextField("topmostSubform[0].Page1[0].f1_01[0]").addToPage(pdf.getPage(0), { x: 36, y: 700, width: 200, height: 14 });
      return pdf.save();
    },
  };
}

const addPerson = (name: string, relationship: string, birthDate: string) => json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);

const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
  ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false },
  ...{ died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
  ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
};

/** Each state's answers, the person preparing's (`first`) with those its return asks only of them. */
function stateAnswers(state: string, first: boolean): Record<string, string | boolean> {
  if (state === "CA") return { livedInCaliforniaAllYear: true, caPaidRent: false, caEstimatedPayments: "0", ...(first ? { caFullYearCoverage: true, caUseTax: "0" } : {}) };
  if (state === "NY") {
    return { livedInNewYorkAllYear: true, nyLocality: "nyc", yonkersLivingQuarters: false, nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false, ny529: "0", nyEstimatedPayments: "0", nyTuitionPaid: false, ...(first ? { nySalesTax: "0" } : {}) };
  }
  return {};
}

/** A W-2's state boxes for a resident of `state`: California's or New York's (New York City's too), else none. */
function stateBoxes(state: string, wages: string): Record<string, string> {
  if (state === "CA") return { 15: "CA", 16: wages, 17: "1500" };
  if (state === "NY") return { 15: "NY", 16: wages, 17: "1500", 18: wages, 19: "600", 20: "NYC" };
  return {};
}

/**
 * Jordan Lee alone, or Jordan and Casey Lee filing jointly or separately, both in `state`, each with a W-2: a finished
 * 2025 US year, and its adults.
 */
async function finishedUs(state: string, filing: "single" | "joint" | "separate"): Promise<Person[]> {
  const jordan = await addPerson("Jordan Lee", "self", "1985-05-05");
  const adults = filing === "single" ? [jordan] : [jordan, await addPerson("Casey Lee", "spouse", "1987-07-07")];
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: adults.map((each) => each.id) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2025-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: filing === "single" ? "single" : "married",
        ...(filing === "single" ? {} : { filingStatus: filing }),
        adults: adults.map((each) => ({ personId: each.id, province: state, residentAllYear: true })),
      },
    }),
  );
  for (const [index, each] of adults.entries()) {
    const wages = index ? "30000" : "45000";
    const boxes = { 1: wages, 2: "3500", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), ...stateBoxes(state, wages) };
    year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips", { body: { revision: year.revision, personId: each.id, type: "W2", issuer: index ? "Globex" : "Acme Tools", boxes } }), 201);
    // Filing separately, each return asks its own state's questions of its own filer, and New York's the tuition paid for
    // the spouse's courses (SUG-10582).
    const first = index === 0 || filing === "separate";
    const spouseTuition = state === "NY" && filing === "separate" ? { nySpouseTuition: "0" } : {};
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: each.id, answers: { ...ANSWERS, ...stateAnswers(state, first), ...spouseTuition } } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips/confirm", { body: { revision: year.revision } }));
  // Each return printed: a joint return is the person preparing's alone.
  for (const each of filing === "joint" ? year.returns.slice(0, 1) : year.returns) expect(each.steps.finish, each.personId).toBe("done");
  return adults;
}

/** Jordan Lee alone in Ontario with a T4, every question as the estimate assumes it: a finished 2025 Canadian return. */
async function finishedCanadian(): Promise<Person> {
  const jordan = await addPerson("Jordan Lee", "self", "1985-05-05");
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "ca", people: [jordan.id] } }), 201);
  year = await json<TaxYear>(server.call("PUT", "/api/years/2025-ca/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ON", residentAllYear: true }] } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2025-ca/slips", { body: { revision: year.revision, personId: jordan.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } } }), 201);
  const estimate = await json<Estimate>(server.call("GET", "/api/years/2025-ca/estimate"));
  const answers = Object.fromEntries(estimate.result.people[0]!.estimates.map((item) => [item.question, item.assumed]));
  year = await json<TaxYear>(server.call("PUT", "/api/years/2025-ca/answers", { body: { revision: year.revision, personId: jordan.id, answers } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2025-ca/slips/confirm", { body: { revision: year.revision } }));
  expect(year.returns[0]!.steps.finish).toBe("done");
  return jordan;
}

/** The whole PDF's text, forms and worksheet, as one string with single spaces. */
async function printed(key: string, personId: string): Promise<string> {
  const response = await server.call("GET", `/api/years/${key}/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/pdf");
  const pages = await textsOf(await response.arrayBuffer());
  return pages.flat().map((item) => item.text).join(" ").replace(/\s+/g, " ");
}

const count = (text: string, part: string) => text.split(part).length - 1;
const MAIL = { CA: "Mail Form 540 to the Franchise Tax Board", NY: "Mail Form IT-201 to the New York State Department of Taxation and Finance" } as const;

describe("the worksheet's caution on California's and New York's returns", () => {
  for (const state of ["CA", "NY"] as const) {
    const other = state === "CA" ? "NY" : "CA";
    // A couple in California filing separately isn't printed (community property: Form 8958, which Taxi doesn't
    // prepare), so only New York's has two returns to print.
    for (const [filing, who] of [
      ["single", "for a resident alone"],
      ["joint", "on a joint return with both spouses in the state, which only the person preparing downloads"],
      ...(state === "NY" ? ([["separate", "on each return of a couple in the state filing separately"]] as const) : []),
    ] as const) {
      it(`says it once for ${state}'s agency, after where to mail its return, ${who}`, async () => {
        const adults = await finishedUs(state, filing);
        // A joint return prints from the person preparing's return only: the spouse's download is refused.
        if (filing === "joint") expect((await server.call("GET", `/api/years/2025-us/returns/${adults[1]!.id}/forms`)).status).toBe(404);
        for (const person of filing === "joint" ? adults.slice(0, 1) : adults) {
          const text = await printed("2025-us", person.id);
          expect(count(text, cautionOf(state)), person.name).toBe(1);
          expect(count(text, ANY_CAUTION), person.name).toBe(1);
          expect(text).not.toContain(cautionOf(other));
          // After the state's mailing line, so none of Form 1040's text, nor how to file it with the IRS, says it.
          expect(text.indexOf(cautionOf(state))).toBeGreaterThan(text.indexOf(MAIL[state]));
          expect(text.indexOf(MAIL[state])).toBeGreaterThan(text.indexOf("Mail the return to the IRS address for your state on irs.gov/WhereToFile"));
        }
      });
    }
  }

  it("says it on no federal-only return (Texas)", async () => {
    const [jordan] = await finishedUs("TX", "single");
    const text = await printed("2025-us", jordan!.id);
    expect(text).toContain("Texas has no state income tax return for wages and interest.");
    expect(count(text, ANY_CAUTION)).toBe(0);
  });

  it("says it on no Canadian return", async () => {
    const jordan = await finishedCanadian();
    const text = await printed("2025-ca", jordan.id);
    expect(text).toContain("Prepared with Taxi on");
    expect(count(text, "hasn't confirmed whether")).toBe(0);
  });
});

import { createHash } from "node:crypto";
import { PDFArray, PDFDocument, PDFName, type PDFPage } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiCatalog, Estimate, Person, SlipList, TaxYear, YearList } from "#shared";
import { amountStyleOf, buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { userAgentFor, type FormSource } from "../../src/app/server/lib/forms.ts";
import type { ReadSlip } from "../../src/app/server/lib/reader.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { PLACEHOLDER, PLACEHOLDER_MEANS } from "../../src/app/shared/engine/by-hand.ts";
import { fontsOf, inkOf, linesOf, overlap, overlapsOf, textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// A United States year on the real server: started for the US, federal only (no state), with its own marital
// statuses, and worked out with the US rules.

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_767_225_600_000 });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const addPerson = (name: string, relationship: string, birthDate = "1990-03-03") =>
  json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);

describe("a United States year", () => {
  it("starts for the United States, and for Canada as a year of its own", async () => {
    const alex = await addPerson("Alex Rivera", "self");
    const year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } }), 201);
    expect(year.country).toBe("us");
    expect(year.issues.map((issue) => issue.code).sort()).toEqual(["no_marital_status", "no_province", "no_residency"]);
    expect(year.issues.find((issue) => issue.code === "no_residency")?.message).toBe("Say whether Alex Rivera was a U.S. citizen or resident alien all year.");
    expect(year.key).toBe("2025-us");
    // Starting it again for the US gives the same year; for Canada, a year of its own.
    expect((await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } }))).key).toBe("2025-us");
    const canadian = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "ca", people: [alex.id] } }), 201);
    expect(canadian.key).toBe("2025-ca");
    const list = await json<YearList>(server.call("GET", "/api/years"));
    expect(list.years.map((each) => [each.key, each.year, each.country])).toEqual([
      ["2025-ca", 2025, "ca"],
      ["2025-us", 2025, "us"],
    ]);
  });

  it("is Canada's when no country is given", async () => {
    const alex = await addPerson("Alex Rivera", "self");
    expect((await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } }), 201)).country).toBe("ca");
  });

  it("records a state, not a province, and no common-law status", async () => {
    const alex = await addPerson("Alex Rivera", "self");
    const sam = await addPerson("Sam Rivera", "spouse");
    const year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id, sam.id] } }), 201);
    let revision = year.revision;
    const save = (maritalStatus: string, province: string | null) =>
      server.call("PUT", "/api/years/2025/personal-info", {
        body: { revision, maritalStatus, adults: [{ personId: alex.id, province, residentAllYear: true }] },
      });
    const withProvince = await json<{ error: { issues: { path: string }[] } }>(save("married", "ON"), 400);
    expect(withProvince.error.issues.map((issue) => issue.path)).toEqual(["adults.0.province"]);
    expect((await save("common_law", null)).status).toBe(400);
    const noState = await json<TaxYear>(save("married", null));
    revision = noState.revision;
    expect(noState.adults[0]).toEqual({ personId: alex.id, province: null, residentAllYear: true, prepared: true });
    expect(noState.issues.filter((issue) => issue.personId === alex.id).map((issue) => [issue.code, issue.message])).toEqual([
      ["no_province", "Choose Alex Rivera's state on December 31."],
    ]);
    // Any state is recorded: one whose return the app doesn't prepare isn't an issue, as the federal return is complete.
    const saved = await json<TaxYear>(save("married", "NY"));
    expect(saved.adults[0]).toEqual({ personId: alex.id, province: "NY", residentAllYear: true, prepared: true });
    // Married, the couple still has to choose to file jointly or separately; Sam's state and residency are still to say.
    expect(saved.issues.map((issue) => [issue.code, issue.personId])).toEqual([
      ["no_filing_status", null],
      ["no_province", sam.id],
      ["no_residency", sam.id],
    ]);
  });

  it("works out the return with the US rules, from a W-2 to the refund, and finishes it", async () => {
    const alex = await addPerson("Alex Rivera", "self", "1991-03-03");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", {
        body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] },
      }),
    );
    // A Canadian slip doesn't belong on a US return.
    expect((await server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: alex.id, type: "T4", issuer: "Acme", boxes: { 14: "1" } } })).status).toBe(400);
    year = await json<TaxYear>(
      server.call("POST", "/api/years/2025/slips", {
        body: { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes: { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" } },
      }),
      201,
    );
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.input.country).toBe("us");
    const line = (from: Estimate, id: string) => from.result.people[0]!.lines.find((each) => each.id === id)?.value;
    // $40,000 less $15,750 is $24,250: the Tax Table's $24,250-$24,300 row, $2,675. Until tips, overtime and a car loan
    // are answered, none is assumed: an estimate. The total tax waits for the digital-asset question, which has no usual
    // answer (Form 1040, page 1: it is never left unanswered).
    expect([line(estimate, "F1040.15"), line(estimate, "F1040.16"), line(estimate, "F1040.24")]).toEqual(["24250", "2675", null]);
    expect(estimate.result.people[0]!.estimates.map((item) => item.question)).toEqual(expect.arrayContaining(["hasTipsOrOvertime", "hasCarLoan"]));
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual(expect.arrayContaining(["digitalAssets"]));

    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/answers", {
        body: { revision: year.revision, personId: alex.id, answers: { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" } },
      }),
    );
    const answered = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect([line(answered, "F1040.24"), line(answered, "F1040.34"), line(answered, "F1040.37")]).toEqual(["2675", "825", "0"]);
    year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps).toMatchObject({ personal: "done", income: "done", deductions: "done", credits: "done", confirm: "done", finish: "done" });
  });
});

describe("printing a US return", () => {
  const rules = rulesFor("us", 2025)!;
  /** Blank pages for each IRS form, each with an empty fill-in field as the IRS's have, counting the downloads. */
  function standIn(): FormSource & { fetched: string[] } {
    const fetched: string[] = [];
    return {
      fetched,
      checkHash: false,
      async fetch(url) {
        fetched.push(url);
        const form = [...rules.forms.values()].find((each) => each.url === url)!;
        const pdf = await PDFDocument.create();
        for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
        pdf.getForm().createTextField("topmostSubform[0].Page1[0].f1_01[0]").addToPage(pdf.getPage(0), { x: 36, y: 700, width: 200, height: 14 });
        return pdf.save();
      },
    };
  }
  /** Each page's text, with where it is and its size. */
  async function pagesOf(bytes: ArrayBuffer) {
    const doc = await getDocument({ data: new Uint8Array(bytes) }).promise;
    const pages = [];
    for (let page = 1; page <= doc.numPages; page += 1) {
      const items = (await (await doc.getPage(page)).getTextContent()).items.flatMap((item) =>
        "str" in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, size: item.transform[3] as number, width: item.width }] : [],
      );
      pages.push(items);
    }
    return pages;
  }
  const W2 = (personId: string, issuer: string, wages: string) => ({ personId, type: "W2", issuer, boxes: { 1: wages, 2: "3500", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2) } });
  const ANSWERS = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", priorYearCare: false, priorDisallowedEic: false, priorDisallowedCtc: false, priorDisallowedAotc: false };

  /**
   * A finished US year: Alex alone, or Alex and Sam filing jointly; each with a W-2 and every answer given. Alex's name,
   * birth date, employer, wages, other answers and other slips, Sam's birth date, wages and other answers, and children
   * with their answers, can be given.
   */
  async function finished(
    joint: boolean,
    state = "FL",
    {
      name = "Alex Rivera",
      birthDate = "1984-02-02",
      employer = "Acme Tools",
      wages = "40000",
      answers = {} as Record<string, string | boolean>,
      slips = [] as { type: string; issuer: string; boxes: Record<string, string> }[],
      children = [] as { name: string; birthDate: string; answers: Record<string, string | boolean> }[],
      spouse = {} as { birthDate?: string; wages?: string; answers?: Record<string, string | boolean>; state?: string },
    } = {},
  ) {
    const alex = await addPerson(name, "self", birthDate);
    const sam = joint ? await addPerson("Sam Rivera", "spouse", spouse.birthDate ?? "1986-06-06") : undefined;
    const adults = [alex, ...(sam ? [sam] : [])];
    const kids = [];
    for (const child of children) kids.push({ person: await addPerson(child.name, "child", child.birthDate), answers: child.answers });
    const people = [...adults, ...kids.map((kid) => kid.person)];
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: people.map((each) => each.id) } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", {
        body: {
          revision: year.revision,
          maritalStatus: joint ? "married" : "single",
          ...(joint ? { filingStatus: "joint" } : {}),
          adults: adults.map((each, index) => ({ personId: each.id, province: index ? (spouse.state ?? state) : state, residentAllYear: true })),
        },
      }),
    );
    for (const [index, each] of adults.entries()) {
      const w2 = W2(each.id, index ? "Initech" : employer, index ? (spouse.wages ?? "30000") : wages);
      const boxes =
        index && spouse.state
          ? w2.boxes
          : state === "CA"
          ? { ...w2.boxes, 15: "CA", 16: w2.boxes[1], 17: "1500" }
          : state === "NY"
            ? { ...w2.boxes, 15: "NY", 16: w2.boxes[1], 17: "1500", 18: w2.boxes[1], 19: "600", 20: "NYC" }
            : w2.boxes;
      year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, ...w2, boxes } }), 201);
      for (const slip of index ? [] : slips) {
        year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: each.id, ...slip } }), 201);
      }
      const california = state === "CA" ? { livedInCaliforniaAllYear: true, caPaidRent: false, ...(index === 0 ? { caFullYearCoverage: true, caUseTax: "0" } : {}), caEstimatedPayments: "0" } : {};
      const newYork =
        state === "NY"
          ? {
              livedInNewYorkAllYear: true,
              nyLocality: "nyc",
              yonkersLivingQuarters: false,
              nyPublicRetirement: "0",
              nyOtherAdditions: false,
              nyOtherSubtractions: false,
              ny529: "0",
              nyEstimatedPayments: "0",
              nyTuitionPaid: false,
              ...(index === 0 ? { nySalesTax: "0" } : {}),
            }
          : {};
      const own = index ? (spouse.answers ?? {}) : answers;
      year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: each.id, answers: { ...ANSWERS, ...california, ...newYork, ...own } } }));
    }
    // A New York return asks each dependant whose federal education amount is 0 about New York tuition (SUG-12031), and
    // whether a child with an SSN is a U.S. citizen or national, for the Empire State child credit (SUG-9189).
    const studentTuition = state === "NY" ? { nyStudentTuitionPaid: false, nyCitizenOrNational: true } : {};
    // A California head of household return asks the gross income of the person FTB 3532 names, for its line 4 (SUG-9232).
    const ftb3532 = state === "CA" ? { grossIncome: "0" } : {};
    for (const kid of kids) {
      year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: kid.person.id, answers: { ...studentTuition, ...ftb3532, ...kid.answers } } }));
    }
    year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    return { alex, sam };
  }

  describe("what the 2025 screening names and notes (SUG-4226, SUG-7313)", () => {
    /** The worksheet's text, after the forms, and Form 1040's pages, of a finished return. */
    async function printed(personId: string) {
      const response = await server.call("GET", `/api/years/2025/returns/${personId}/forms`);
      expect(response.status, await response.clone().text()).toBe(200);
      const pages = await pagesOf(await response.arrayBuffer());
      const f1040 = rules.forms.get("F1040")!;
      const items = pages.slice(f1040.pages).flat();
      const section = (heading: RegExp, next: string) => {
        const start = items.findIndex((item) => heading.test(item.text));
        expect(start, `${heading}`).toBeGreaterThan(-1);
        return items.slice(start, items.findIndex((item) => item.text === next)).map((item) => item.text).join(" ");
      };
      // Every answer listed, from the first heading: "Answers this return uses", or on a joint return each person's.
      return { pages, text: items.map((item) => item.text).join(" "), answers: section(/^(?:.+'s answers|Answers) this return uses$/, "How each line is worked out") };
    }
    const W7 = "Form W-7, Application for IRS Individual Taxpayer Identification Number";
    const ITIN_OPERATION = "Internal Revenue Service, ITIN Operation, P.O. Box 149342, Austin, TX 78714-9342";
    const USUAL_MAIL = "Mail the return to the IRS address for your state on irs.gov/WhereToFile";
    const CREDITS_START = "This return doesn't claim these credits, which this app doesn't work out yet:";

    /** A new server, for another profile's finished year. */
    const fresh = async () => {
      server.close();
      server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    };
    beforeEach(fresh);

    it("names Form W-7 with the ITIN Operation's address instead of the usual one, and never lists the number's answer", async () => {
      for (const [tin, why] of [
        ["applying", "because you are applying for an ITIN: attach each Form W-7 to the front of this return"],
        ["renewing", "because your ITIN has expired: attach Form W-7, marked as a renewal"],
      ] as const) {
        await fresh();
        const { alex } = await finished(false, "FL", { name: `Alex ${tin}`, answers: { hasValidSSN: false, tin } });
        const { text, answers } = await printed(alex.id);
        expect(text, tin).toContain("Forms to fill in yourself");
        expect(text.replace(/\s+/g, " "), tin).toContain(W7);
        expect(text.replace(/\s+/g, " "), tin).toContain(why);
        expect(text.replace(/\s+/g, " "), tin).toContain(ITIN_OPERATION);
        expect(text, tin).not.toContain(USUAL_MAIL);
        expect(text, tin).not.toContain("IRS e-file software");
        expect(answers, tin).not.toContain("The number the IRS knows you by");
        expect(answers, tin).toContain("You have a social security number valid for employment");
        // The numbers to write by hand are named in words right for every answer.
        expect(text.replace(/\s+/g, " ")).toContain("the social security numbers, or the ITIN or ATIN in their place, of those who have one");
      }
    });

    it("prints no W-7 line for an ITIN, the usual mailing line, and none of the number's notes on the worksheet", async () => {
      for (const tin of ["itin", "ssn", "none"]) {
        await fresh();
        const { alex } = await finished(false, "FL", { name: `Alex ${tin}`, answers: { hasValidSSN: false, tin } });
        const { text, answers } = await printed(alex.id);
        expect(text, tin).not.toContain("Form W-7");
        expect(text, tin).toContain(USUAL_MAIL);
        // The only note is the one on every US return, of the credits it doesn't take (notes.CREDITS).
        expect(text.replace(/\s+/g, " ").split(CREDITS_START).length - 1, tin).toBe(1);
        expect(text, tin).not.toContain("ITIN where the return asks");
        expect(text, tin).not.toContain("isn't valid for employment");
        expect(answers, tin).not.toContain("The number the IRS knows you by");
      }
    });

    it("names Form W-7 for a spouse and a dependant on a joint return, each by who they are", async () => {
      const { alex } = await finished(true, "FL", {
        spouse: { answers: { hasValidSSN: false, tin: "applying" } },
        children: [{ name: "Lia Rivera", birthDate: "2016-07-07", answers: { relationship: "child", monthsWithYou: "12", hasSSN: false, dependantTin: "renewing", paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } }],
        // The spouse's ITIN applied for, with a dependant for the credit for other dependents: mailed by the due date.
        answers: { paidForCare: false, w7Mailed: "onTime" },
      });
      const { text, answers } = await printed(alex.id);
      const flat = text.replace(/\s+/g, " ");
      expect(flat).toContain("because your spouse is applying for an ITIN");
      expect(flat).toContain("because Lia Rivera's ITIN has expired");
      expect(flat).toContain("The credit for other dependents on this return needs Lia Rivera's ITIN, and may not be allowed unless the IRS renews it");
      expect(flat).toContain(ITIN_OPERATION);
      expect(answers).not.toContain("The number the IRS knows");
    });

    it("prints the same return for a number answer left from before the person had a valid social security number", async () => {
      const { alex } = await finished(false, "FL", { answers: { hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false } });
      const before = await printed(alex.id);
      const year = await json<TaxYear>(server.call("GET", "/api/years/2025"));
      await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: alex.id, answers: { tin: "applying" } } }));
      const after = await printed(alex.id);
      expect(after.text).toBe(before.text);
    });

    it("ticks the digital-asset answer on Form 1040, page 1", async () => {
      const f1040 = rules.forms.get("F1040")!;
      const place = (key: string) => f1040.fields.find((field) => field.key === key)!;
      const ticked = (pages: Awaited<ReturnType<typeof printed>>["pages"], key: string) =>
        pages[place(key).page - 1]!.some((item) => item.text === "X" && Math.abs(item.y - (place(key).y - 9 * 0.36)) < 1 && Math.abs(item.x - place(key).x) < 12);
      const { alex } = await finished(false, "FL", { name: "Alex Yes", answers: { digitalAssets: true, digitalAssetsDisposed: "no", digitalAssetsGift: "no", digitalAssetsWages: "yes", digitalAssetsBusiness: "no", digitalAssetsRewards: "no" } });
      const yes = await printed(alex.id);
      expect([ticked(yes.pages, "digitalAssetsYes"), ticked(yes.pages, "digitalAssetsNo")]).toEqual([true, false]);
      expect(yes.text).toContain("Digital assets paid to you as wages are already in box 1 of your W-2");
      await fresh();
      const { alex: other } = await finished(false, "FL", { name: "Alex No" });
      const no = await printed(other.id);
      expect([ticked(no.pages, "digitalAssetsYes"), ticked(no.pages, "digitalAssetsNo")]).toEqual([false, true]);
      // On a joint return, Yes when either spouse answered Yes: here only the spouse.
      await fresh();
      const spouseOnly = { digitalAssets: true, digitalAssetsDisposed: "no", digitalAssetsGift: "no", digitalAssetsWages: "yes", digitalAssetsBusiness: "no", digitalAssetsRewards: "no" };
      const { alex: joint } = await finished(true, "FL", { name: "Alex Joint", spouse: { answers: spouseOnly } });
      const both = await printed(joint.id);
      expect([ticked(both.pages, "digitalAssetsYes"), ticked(both.pages, "digitalAssetsNo")]).toEqual([true, false]);
      // No longer among the questions Taxi doesn't ask.
      expect(no.text.replace(/\s+/g, " ")).toContain("the questions Taxi doesn't ask (the presidential election campaign fund, whether your main home was in the U.S.");
    });

    it("names another state's nonresident return in place of the own state's line, and keeps each spouse's own state line", async () => {
      const newYork = { type: "W2", issuer: "Hudson Works", boxes: { 1: "5000", 2: "0", 4: "0", 5: "5000", 6: "72.50", 15: "NY", 16: "5000", 17: "200" } };
      const { alex } = await finished(false, "TX", { slips: [newYork] });
      const texas = (await printed(alex.id)).text.replace(/\s+/g, " ");
      expect(texas).toContain("New York's nonresident return");
      expect(texas).toContain("because a W-2 shows wages reported to New York, which taxes wages a nonresident earned there: you may need to file it");
      expect(texas).not.toContain("Texas has no state income tax return");
      // A joint return of a Floridian and an Ohioan: each spouse's own state.
      await fresh();
      const { alex: joint } = await finished(true, "FL", { name: "Alex Joint", spouse: { state: "OH" } });
      const both = (await printed(joint.id)).text.replace(/\s+/g, " ");
      expect(both).toContain("Florida has no state income tax return for wages and interest.");
      expect(both).toContain("Taxi doesn't prepare your spouse's Ohio return: file it with other software.");
    });

    it("prints neither the federal nor the California return of someone whose wages were earned as an inmate (SUG-8975)", async () => {
      // One answer serves both returns: the federal refusal stops the one PDF that holds Form 540 too.
      const { alex } = await finished(false, "CA", { answers: { inmateWages: false } });
      expect((await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`)).status).toBe(200);
      const year = await json<TaxYear>(server.call("GET", "/api/years/2025"));
      await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: alex.id, answers: { inmateWages: true } } }));
      const refused = await json<{ error: { message: string } }>(server.call("GET", `/api/years/2025/returns/${alex.id}/forms`), 409);
      expect(refused.error.message).toContain(
        "Wages for work done as an inmate in a penal institution go on Schedule 1, line 8u, and aren't earned income for the earned income credit, which this app doesn't work out yet",
      );
    });

    it("names the credits the return doesn't take on the worksheet of a single and a joint return, once (SUG-8975)", async () => {
      const CREDITS =
        "This return doesn't claim these credits, which this app doesn't work out yet: the residential clean energy credit (Form 5695), the general business credit (Form 3800), the credit for prior year minimum tax (Form 8801), the adoption credit (Form 8839), the credit for the elderly or disabled (Schedule R), the clean vehicle credits (Form 8936), the mortgage interest credit (Form 8396), the District of Columbia first-time homebuyer credit (Form 8859), the credit for federal tax on fuels (Form 4136), and the other credits of Schedule 3, lines 6 and 13. If one applies to you, it would lower your tax or raise your refund";
      for (const joint of [false, true]) {
        await fresh();
        const { alex } = await finished(joint, "FL", { name: joint ? "Alex Joint" : "Alex Single" });
        const text = (await printed(alex.id)).text.replace(/\s+/g, " ");
        expect(text, String(joint)).toContain("Notes on filing");
        expect(text.split(CREDITS).length - 1, String(joint)).toBe(1);
      }
    });

    it("names educator expenses on the worksheet of a single and a joint return with a W-2, once, in 2025's words (SUG-7739)", async () => {
      // 2025's words name only Schedule 1, line 11: Schedule A's educator deduction starts in 2026 (rules/us/2026/adjustments.yaml).
      const EDUCATOR =
        "Taxi doesn't take the deduction for educator expenses (Schedule 1, line 11). Who can take it, and how, is in the Instructions for Form 1040 (2025), Schedule 1, line 11";
      for (const joint of [false, true]) {
        await fresh();
        const { alex } = await finished(joint, "FL", { name: joint ? "Alex Joint" : "Alex Single" });
        const text = (await printed(alex.id)).text.replace(/\s+/g, " ");
        expect(text.split(EDUCATOR).length - 1, String(joint)).toBe(1);
        expect(text, String(joint)).not.toContain("Schedule A. Who can take them");
      }
    });

    it("never lists a registered domestic partner's or a partner's answer on the worksheet, and notes Marketplace coverage", async () => {
      const { alex } = await finished(false, "FL", { answers: { hasMarketplace: true, marketplaceAdvance: "no" } });
      const { text, answers } = await printed(alex.id);
      expect(answers).not.toContain("registered domestic partner");
      expect(text.replace(/\s+/g, " ")).toContain("This return doesn't claim the premium tax credit for the Marketplace coverage");
      await fresh();
      const { alex: joint } = await finished(true, "FL", { name: "Alex Joint" });
      const couple = await printed(joint.id);
      expect(couple.answers).not.toContain("not married to each other");
      expect(couple.answers).not.toContain("another marriage or registered domestic partnership");
    });
  });

  it("prints a finished return on Form 1040, downloaded from irs.gov, then the US worksheet; the empty fields are gone", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const { alex } = await finished(false);
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const bytes = await response.arrayBuffer();
    expect(source.fetched).toEqual(["https://www.irs.gov/pub/irs-prior/f1040--2025.pdf"]);
    // The stand-in's fill-in field isn't in the printed file: only what Taxi draws.
    const printed = await PDFDocument.load(bytes);
    expect(printed.catalog.has(PDFName.of("AcroForm"))).toBe(false);
    const annotations = (page: PDFPage) => page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.size() ?? 0;
    expect(printed.getPages().slice(0, rules.forms.get("F1040")!.pages).map(annotations)).toEqual([0, 0]);

    const pages = await pagesOf(bytes);
    const f1040 = rules.forms.get("F1040")!;
    const place = (key: string) => f1040.fields.find((field) => field.key === key)!;
    const near = (key: string) => pages[place(key).page - 1]!.filter((item) => Math.abs(item.y - place(key).y) < 4).map((item) => item.text);
    // Line 1a: the amount with its cents, ending at the box's right end; the name and the filing status.
    expect(near("1a")).toContain("40,000.00");
    expect(near("firstName")).toEqual(expect.arrayContaining(["Alex", "Rivera"]));
    const single = place("single");
    expect(pages[0]!.some((item) => item.text === "X" && Math.abs(item.y - (single.y - 9 * 0.36)) < 1)).toBe(true);
    // $40,000 less $15,750: the refund is line 34, and all of it is refunded (35a).
    expect(near("35a")).toContain("825.00");
    const worksheet = pages.slice(f1040.pages).flat().map((item) => item.text).join(" ");
    expect(worksheet).toContain("Alex Rivera: 2025 US return worksheet");
    expect(worksheet).toContain("Refund (line 34)");
    expect(worksheet).toContain("irs.gov/WhereToFile");
    expect(worksheet).toContain("W-2 from Acme Tools");
  });

  it("prints an answer too wide to go beside its question under it on the worksheet: an HSA's family coverage", async () => {
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    const hsa = { hasHsa: true, hsaContributions: "2000", hsaCoverage: "family", hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" };
    const { alex } = await finished(false, "FL", { answers: hsa });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const pages = await textsOf(await response.arrayBuffer());
    const label = "You and at least one other person (family coverage)";
    const worksheet = pages.findIndex((page) => page.some((text) => text.text === "Alex Rivera: 2025 US return worksheet"));
    const at = pages.findIndex((page) => page.some((text) => text.text === label));
    expect(worksheet).toBeGreaterThan(0);
    expect(at, "the worksheet page with the answer").toBeGreaterThanOrEqual(worksheet);
    const page = pages[at]!;
    const answer = page.find((text) => text.text === label)!;
    // The question's lines: from its first, down the left margin, as long as they are its words.
    const asked = "A health savings account (HSA): Your high-deductible health plan covered";
    const first = page.find((text) => text.text.startsWith("A health savings account (HSA): Your high-deductible"))!;
    const question = [first];
    for (const text of page.filter((each) => each.x === first.x && each.y < first.y).sort((a, b) => b.y - a.y)) {
      if (!asked.startsWith([...question, text].map((each) => each.text).join(" "))) break;
      question.push(text);
    }
    expect(question.map((text) => text.text).join(" ")).toBe(asked);
    for (const line of question) expect(overlap(line, answer), line.text).toBe(false);
    expect(answer.x + answer.width).toBeCloseTo(558, 1);
    expect(overlapsOf(page)).toEqual([]);
  });

  it("ticks both spouses' boxes for age, and prints Schedule 1-A's line 36b only for a spouse with a valid social security number", async () => {
    // Lee and Kim, both born in 1958, file jointly; only Lee has a social security number valid for employment.
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const lee = await addPerson("Lee Marsh", "self", "1958-03-03");
    const kim = await addPerson("Kim Marsh", "spouse", "1958-08-08");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [lee.id, kim.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", {
        body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: [lee, kim].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })) },
      }),
    );
    const boxes = { 1: "80000", 2: "4000", 4: "4960", 5: "80000", 6: "1160" };
    year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: lee.id, type: "W2", issuer: "Delta Works", boxes } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: lee.id, answers: { ...ANSWERS, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false } } }));
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: kim.id, answers: { ...ANSWERS, hasWages: false, hasValidSSN: false, tin: "itin" } } }));
    year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps.finish).toBe("done");

    const response = await server.call("GET", `/api/years/2025/returns/${lee.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(source.fetched).toEqual(["https://www.irs.gov/pub/irs-prior/f1040--2025.pdf", "https://www.irs.gov/pub/irs-prior/f1040s1a--2025.pdf"]);
    const pages = await pagesOf(await response.arrayBuffer());
    const f1040 = rules.forms.get("F1040")!;
    const s1a = rules.forms.get("S1A")!;
    const ticked = (key: string) => {
      const place = f1040.fields.find((field) => field.key === key)!;
      return pages[place.page - 1]!.some((item) => item.text === "X" && Math.abs(item.x - place.x) < 6 && Math.abs(item.y - place.y) < 6);
    };
    expect([ticked("youSenior"), ticked("spouseSenior")]).toEqual([true, true]);
    // Schedule 1-A follows Form 1040: Part V's lines 36a, 36b and 37, at their rows' right ends.
    const row = (key: string) => {
      const place = s1a.fields.find((field) => field.key === key)!;
      return pages[f1040.pages + place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 4 && Math.abs(item.x - place.x) < 80).map((item) => item.text);
    };
    expect([row("36a"), row("36b"), row("37")]).toEqual([["6,000.00"], [], ["6,000.00"]]);
  });

  it("prints a U.S. citizen living in Canada's return with Form 1116 for each category, and no state return", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const jordan = await addPerson("Jordan Lee", "self", "1988-02-02");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [jordan.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ABROAD", residentAllYear: true }] } }),
    );
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/answers", {
        body: {
          revision: year.revision,
          personId: jordan.id,
          answers: {
            ...ANSWERS,
            hasWages: false,
            hasCanadianIncome: true,
            canadianWages: "60000",
            canadianWagesTax: "9000",
            canadianWagesWorkInUs: "no",
            foreignLossAccount: false,
            foreignTaxCarryover: false,
            exclusionEarlierYear: false,
            canadianInterest: "2000",
            canadianDividends: "0",
            canadianQualifiedDividends: "0",
            canadianInvestmentTax: "300",
            usHomeHalfYear: false,
            hasOtherForeignIncome: false,
            hasCanadianFunds: false,
            hasCanadianPension: false,
            hasForeignAccounts: true,
            hasForeignAssets8938: false,
            hasForeignAssets8938Us: false,
            claimForeignExclusion: false,
          },
        },
      }),
    );
    expect(year.returns[0]!.steps.finish).toBe("done");
    const response = await server.call("GET", `/api/years/2025-us/returns/${jordan.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("Content-Disposition")).toBe(`inline; filename*=UTF-8''${encodeURIComponent("Taxi 2025 US return - Jordan Lee.pdf")}`);
    expect(source.fetched).toEqual([
      "https://www.irs.gov/pub/irs-prior/f1040--2025.pdf",
      "https://www.irs.gov/pub/irs-prior/f1040s3--2025.pdf",
      "https://www.irs.gov/pub/irs-prior/f1116--2025.pdf",
    ]);
    const pages = await pagesOf(await response.arrayBuffer());
    const before = rules.forms.get("F1040")!.pages + rules.forms.get("S3")!.pages;
    const passive = pages.slice(before, before + 2).flat().map((item) => item.text);
    const general = pages.slice(before + 2, before + 4).flat().map((item) => item.text);
    expect(passive).toEqual(expect.arrayContaining(["Canada", "Interest and dividends", "2,000.00", "0.0323", "300.00", "171.14"]));
    expect(general).toEqual(expect.arrayContaining(["Canada", "Wages", "60,000.00", "0.9678", "9,000.00", "5,143.86", "5,315.00"]));
    const worksheet = pages.slice(before + 4).flat().map((item) => item.text).join(" ");
    expect(worksheet).toContain("there is no state return");
    expect(worksheet).toContain("and your main place of work is outside the United States too, you have until June 15, 2026");
    expect(worksheet).toContain("interest on tax owed still runs from April 15, 2026. Working in the United States, the return is due April 15, 2026.");
    expect(worksheet).toContain("someone living in a foreign country");
    expect(worksheet).toContain("FinCEN Form 114");
    expect(worksheet).toContain("on each Form 1116, the Canadian tax in Canadian dollars (Part II, in foreign currency: column p on the 2025 form, q on the 2026 form)");
    // Form 1116's statements (SUG-8971, foreign-G4), named once.
    expect(worksheet.split("A statement of the deductions on Form 1116, lines 3a and 3b").length - 1).toBe(1);
    expect(worksheet.split("A statement of how the Canadian amounts on Form 1116 were converted into US dollars").length - 1).toBe(1);
  });

  // SUG-8973: the amount paid with an extension request is on Schedule 3 line 10, carried by line 15 to Form 1040 line 31.
  // 2025's Schedule 3 prints with line 10 as its only payment, line 11 left blank.
  it("prints Schedule 3 when the amount paid with an extension request is its only payment, on lines 10 and 15, and Form 1040 line 31", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const { alex } = await finished(false, "FL", { answers: { extensionPayment: "1500" } });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(source.fetched).toEqual(["https://www.irs.gov/pub/irs-prior/f1040--2025.pdf", "https://www.irs.gov/pub/irs-prior/f1040s3--2025.pdf"]);
    const pages = await pagesOf(await response.arrayBuffer());
    const at = (form: string, start: number, key: string) => {
      const place = rules.forms.get(form)!.fields.find((field) => field.key === key)!;
      return pages[start + place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 4).map((item) => item.text);
    };
    const schedule3 = rules.forms.get("F1040")!.pages;
    expect(at("S3", schedule3, "10")).toEqual(["1,500.00"]);
    expect(at("S3", schedule3, "15")).toEqual(["1,500.00"]);
    expect(at("S3", schedule3, "11")).toEqual([]);
    expect(at("F1040", 0, "31")).toEqual(["1,500.00"]);
  });

  it("prints a California resident's Form 540 after Form 1040, from ftb.ca.gov, in whole dollars, with where to mail it", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const { alex } = await finished(false, "CA");
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(source.fetched).toEqual(["https://www.irs.gov/pub/irs-prior/f1040--2025.pdf", "https://www.ftb.ca.gov/forms/2025/2025-540.pdf"]);
    const pages = await pagesOf(await response.arrayBuffer());
    const f540 = rules.forms.get("F540")!;
    const start = rules.forms.get("F1040")!.pages;
    const place = (key: string) => f540.fields.find((field) => field.key === key)!;
    const near = (key: string) => pages[start + place(key).page - 1]!.filter((item) => Math.abs(item.y - place(key).y) < 4).map((item) => item.text);
    // Whole dollars: FTB prints the cents.
    expect(near("13")).toContain("40,000");
    expect(near("13")).not.toContain("40,000.00");
    expect(near("71")).toContain("1,500");
    const worksheet = pages.slice(start + f540.pages).flat().map((item) => item.text).join(" ");
    expect(worksheet).toContain("California: Refund or no amount due (Form 540, line 115)");
    expect(worksheet).toContain("PO Box 942840");
    // No Foster Youth Tax Credit: nothing to say about FTB 3514's Part IX.
    expect(worksheet).not.toContain("Part IX");
    // ftb.ca.gov refuses a User-Agent with "https://" in it (canada.ca needs one): it gets the contact without it.
    expect(userAgentFor(f540.url)).toMatch(/Taxi\/\d.*\+taxi\.insulinapps\.com\)$/);
    expect(userAgentFor(rules.forms.get("F1040")!.url)).toContain("+https://");
  });

  // FTB 3506's Part III: lines 7 and 9 are a printed decimal point and two one-digit boxes (". ___ ___"); the federal
  // and California decimals from the charts of the 3506 instructions go in those boxes, never on Side 2's worksheet for
  // 2024 expenses, whose lines are numbered from 1 too. The cases take each chart's highest and lowest value: line 7's .35
  // (federal AGI up to $15,000) and .20 (over $43,000), line 9's .50 (up to $40,000) and .34 (over $70,000 up to $100,000).
  for (const [wages, line7, line9, amounts] of [
    ["14000", "35", "50", ["3,000", "1,050", "525", "525"]],
    ["40000", "22", "50", ["3,000", "660", "330", "330"]],
    ["70000", "20", "43", ["3,000", "600", "258", "258"]],
    ["85000", "20", "34", ["3,000", "600", "204", "204"]],
  ] as const) {
    it(`prints FTB 3506's decimals .${line7} and .${line9} on Side 1, a digit in each box after the printed point, and nothing on Side 2 ($${wages} of wages)`, async () => {
      server.close();
      const source = standIn();
      server = await startServer({ now: () => 1_767_225_600_000, forms: source });
      const care = { paidForCare: true, householdEmployer: false, priorYearCare: false, careBenefitsCarriedOver: "0", paidHalfOfHome: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, caCareInCalifornia: true, qualifyingChildOfOther: "no" };
      const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, careExpenses: "3000", cantCareForSelf: false };
      const { alex } = await finished(false, "CA", { wages, answers: care, children: [{ name: "Leo Rivera", birthDate: "2020-02-02", answers: child }] });
      const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
      expect(response.status, await response.clone().text()).toBe(200);
      const pages = await pagesOf(await response.arrayBuffer());
      const f3506 = rules.forms.get("F3506")!;
      expect(source.fetched).toContain(f3506.url);
      const start = source.fetched.slice(0, source.fetched.indexOf(f3506.url)).reduce((sum, url) => sum + [...rules.forms.values()].find((each) => each.url === url)!.pages, 0);
      const place = (key: string) => f3506.fields.find((field) => field.key === key)!;
      const near = (key: string) => pages[start + place(key).page - 1]!.filter((item) => Math.abs(item.y - place(key).y) < 4 && item.x > 470);
      for (const [key, digits] of [["7", line7], ["9", line9]] as const) {
        const field = place(key);
        expect(field.kind === "count" && field.page).toBe(1);
        const cell = field.kind === "count" ? field.cell! : NaN;
        // Only the two digits, each drawn on its own and centred in its box: no decimal point or leading 0 beside the
        // printed one.
        const written = near(key).sort((a, b) => a.x - b.x);
        expect(written.map((item) => item.text), `line ${key}`).toEqual([...digits]);
        written.forEach((item, index) => expect(item.x + item.width / 2, `line ${key}, digit ${index + 1}`).toBeCloseTo(field.x + cell * (index + 0.5), 0));
      }
      expect(["6", "8", "10", "12"].map((key) => near(key).map((item) => item.text).join(" "))).toEqual(amounts);
      // Side 2 (Part IV, and the worksheet for 2024 expenses paid in 2025) stays blank.
      expect(pages[start + 1]).toEqual([]);
    });
  }

  it("prints a New York City resident's Form IT-201 and Form IT-2 after Form 1040, from tax.ny.gov, in whole dollars, with where to mail it", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const { alex } = await finished(false, "NY");
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(source.fetched).toEqual([
      "https://www.irs.gov/pub/irs-prior/f1040--2025.pdf",
      "https://www.tax.ny.gov/pdf/2025/inc/it201_2025_fill_in.pdf",
      "https://www.tax.ny.gov/pdf/2025/inc/it2_2025_fill_in.pdf",
    ]);
    const bytes = await response.arrayBuffer();
    const ink = await inkOf(bytes);
    const pages = await pagesOf(bytes);
    const it201 = rules.forms.get("IT201")!;
    const it2 = rules.forms.get("IT2")!;
    const start = rules.forms.get("F1040")!.pages;
    const near = (pageOffset: number, place: { page: number; y: number }) =>
      pages[pageOffset + place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 4).map((item) => item.text);
    const field = (key: string) => it201.fields.find((each) => each.key === key)!;
    // Whole dollars: New York prints the cents, and asks for no commas (IT-201-I, "How to fill in the forms"). New York
    // City's resident tax, and its withholding from box 19.
    expect(near(start, field("33"))).toContain("40000");
    expect(near(start, field("33"))).not.toContain("40000.00");
    expect(near(start, field("72"))).toContain("1500");
    expect(near(start, field("73"))).toContain("600");
    expect(near(start, field("nycMonths"))).toContain("12");
    // Form IT-2: the W-2 record, from the slip's own boxes.
    const record = (key: string) => it2.slips!.fields.find((each) => each.key === key)!;
    expect(near(start + it201.pages, record("employer@1"))).toContain("Acme Tools");
    expect(near(start + it201.pages, record("16a@1"))).toContain("40000");
    expect(near(start + it201.pages, record("20a@1"))).toContain("NYC");
    // No amount on a New York page has a comma or a bracket; Form 1040 keeps the IRS's.
    const newYork = pages.slice(start, start + it201.pages + it2.pages).flat().filter((item) => /\d/.test(item.text));
    expect(newYork.length).toBeGreaterThan(10);
    expect(newYork.filter((item) => /[,()]/.test(item.text))).toEqual([]);
    expect(pages[0]!.map((item) => item.text)).toContain("40,000.00");
    // Everything Taxi writes on a form is in black ink (IT-201-I: "Use black ink only"; Pub 1167 §3.2.3).
    const forms = ink.slice(0, start + it201.pages + it2.pages);
    expect(forms.reduce((sum, page) => sum + page.texts, 0)).toBeGreaterThan(20);
    expect([...new Set(forms.flatMap((page) => page.colours))]).toEqual(["#000000"]);
    const worksheet = pages.slice(start + it201.pages + it2.pages).flat().map((item) => item.text).join(" ");
    // $1,500 and $600 withheld don't cover New York State's and New York City's tax on $40,000: an amount owed.
    expect(worksheet).toContain("New York: Amount you owe (Form IT-201, line 80)");
    expect(worksheet).toContain("PO Box 15555");
    expect(userAgentFor(it201.url)).toContain("+https://");
  });

  it("prints Form IT-2's W-2 records in whole dollars, asks for another copy for a third W-2, in whole dollars too, and totals them on line 72", async () => {
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    const { alex } = await finished(false, "NY", {
      slips: [
        { type: "W2", issuer: "Globex", boxes: { 1: "1200.50", 2: "0", 5: "1200.50", 6: "17.41", 15: "NY", 16: "1200.50", 17: "48.50" } },
        { type: "W2", issuer: "Initrode", boxes: { 1: "800.49", 2: "0", 5: "800.49", 6: "11.61", 15: "NY", 16: "800.49", 17: "32.50" } },
      ],
    });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const pages = await pagesOf(await response.arrayBuffer());
    const it201 = rules.forms.get("IT201")!;
    const it2 = rules.forms.get("IT2")!;
    // The New York forms come last, before the worksheet: Form IT-201, then Form IT-2. The federal forms before them
    // depend on the return (Form 8959 here).
    const start = pages.findIndex((page) => page.some((item) => item.text.includes("2025 US return worksheet"))) - it2.pages;
    // Two of the three W-2s, whichever comes first: each amount in whole dollars, before the ".00" New York prints.
    const record = pages.slice(start, start + it2.pages).flat();
    const wages = it2.slips!.fields.filter((field) => field.key.startsWith("1@")).map((field) => record.find((item) => Math.abs(item.y - field.y) < 0.5 && item.x < field.x)?.text);
    expect(wages).toHaveLength(2);
    expect(wages.filter((text) => !["40000", "1201", "800"].includes(text!))).toEqual([]);
    expect(record.filter((item) => item.text.includes("."))).toEqual([]);
    // Form IT-201, line 72, totals the three W-2s' entries, 1500 + 49 + 33, where their 1581.00 would round to 1581.
    const line72 = it201.fields.find((each) => each.key === "72")!;
    const onLine72 = pages[start - it201.pages + line72.page - 1]!.filter((item) => Math.abs(item.y - line72.y) < 4 && item.x < line72.x);
    expect(onLine72.map((item) => item.text)).toEqual(["1582"]);
    const worksheet = pages.slice(start + it2.pages).flat().map((item) => item.text).join(" ");
    expect(worksheet).toContain("Another Form IT-2 for your other forms");
    expect(worksheet).toMatch(/Form IT-2 has room for 2: fill in another copy, the same way, for W-2 from (Acme Tools|Globex|Initrode), in whole dollars \(the form prints the cents\): leave out cents under 50, and round 50 cents or more up to the next dollar/);
  });

  // New York replaced its 2025 Form IT-2 in 2026 (incident SUG-13400). The copy kept in form_files is the one first
  // downloaded, under the old SHA-256: the next print downloads the form again, refuses it while it isn't the layout's,
  // and keeps it in that copy's place once it is. A blank stand-in, pinned as the layout's for this test, plays the new
  // file; no network.
  it("replaces a copy of Form IT-2 kept under the old SHA-256 with the form as reissued, and refuses a file that isn't the layout's", async () => {
    const it2 = rules.forms.get("IT2")!;
    const OLD = "45f6a7b5e67511c3a72c8c3416edd752f37574222240b2830abe59d02bf03901";
    const blank = async (pages: number) => {
      const pdf = await PDFDocument.create();
      for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
      return pdf.save();
    };
    const old = await blank(1);
    const reissued = await blank(it2.pages);
    const fetched: string[] = [];
    let serving = old;
    const start = async () => {
      server.close();
      server = await startServer({
        now: () => 1_767_225_600_000,
        forms: {
          checkHash: true,
          async fetch(url) {
            fetched.push(url);
            if (url !== it2.url) throw new Error(`${url} was asked for`);
            return serving;
          },
        },
      });
      // Form 1040 and Form IT-201 kept as measured, Form IT-2 as first downloaded.
      for (const id of ["F1040", "IT201"]) {
        const form = rules.forms.get(id)!;
        await server.db.prepare("INSERT INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES ('*', ?, ?, ?, 1)").bind(form.url, form.sha256, await blank(form.pages)).run();
      }
      await server.db.prepare("INSERT INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES ('*', ?, ?, ?, 1)").bind(it2.url, OLD, old).run();
      return (await finished(false, "NY")).alex;
    };
    const kept = async () => (await server.db.prepare("SELECT sha256, bytes, fetched_at FROM form_files WHERE url = ?").bind(it2.url).first<{ sha256: string; bytes: ArrayBuffer; fetched_at: number }>())!;

    // The layout's SHA-256 is the reissued form's: the old file, served again, is refused, and its copy stays as it was.
    expect(it2.sha256).not.toBe(OLD);
    let alex = await start();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2025/returns/${alex.id}/forms`), 503);
    expect(refused.error).toEqual({
      code: "unavailable",
      message: "The New York State Department of Taxation and Finance has changed Form IT-2, Summary of W-2 Statements on tax.ny.gov since this app measured it, so it isn't filled in. The app needs an update for the new form.",
    });
    expect(fetched).toEqual([it2.url]);
    expect(await kept()).toMatchObject({ sha256: OLD, fetched_at: 1 });

    // The reissued form, as the layout pins it: downloaded once, printed, and kept in the old copy's place.
    const pinned = it2.sha256;
    try {
      it2.sha256 = createHash("sha256").update(reissued).digest("hex");
      serving = reissued;
      fetched.length = 0;
      alex = await start();
      const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(fetched).toEqual([it2.url]);
      const copy = await kept();
      expect([copy.sha256, copy.fetched_at]).toEqual([it2.sha256, 1_767_225_600_000]);
      expect(new Uint8Array(copy.bytes)).toEqual(reissued);
      const rows = await server.db.prepare("SELECT COUNT(*) AS count FROM form_files WHERE url = ?").bind(it2.url).first<{ count: number }>();
      expect(rows!.count).toBe(1);
      // The next print uses the copy kept, downloading nothing.
      fetched.length = 0;
      expect((await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`)).status).toBe(200);
      expect(fetched).toEqual([]);
    } finally {
      it2.sha256 = pinned;
    }
  });

  // Every qualifying person on Form IT-216's line 3 and Form 2441's line 2, in the forms' orders (SUG-8395): six children
  // with care, entered out of age order, Bo and Di born the same day, Fay unable to care for herself, Cy and Fay with no
  // care paid. IT-216 takes the five youngest and the worksheet gives Cy for the separate sheet; Form 2441 the three with
  // the highest care, its box checked, and the worksheet gives the others for the statement.
  it("prints every qualifying person on IT-216 line 3 and Form 2441 line 2, and the sheet and statement for the others", async () => {
    server.close();
    const source = standIn();
    // A clock that moves on with each call: people are in the order they were added (created_at), which decides between
    // Bo and Di, born the same day.
    let clock = 1_767_225_600_000;
    server = await startServer({ now: () => (clock += 1), forms: source });
    const care = { paidForCare: true, householdEmployer: false, priorYearCare: false, careBenefitsCarriedOver: "0", paidHalfOfHome: true };
    const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, cantCareForSelf: false };
    const children = [
      ["Ada Rivera", "2016-01-10", "2500"],
      ["Bo Rivera", "2021-03-03", "2500"],
      ["Cy Rivera", "2014-07-07", "0"],
      ["Di Rivera", "2021-03-03", "2500"],
      ["Ed Rivera", "2023-09-09", "4000"],
      ["Fay Rivera", "2018-11-11", "0"],
    ].map(([name, birthDate, paid]) => ({ name: name!, birthDate: birthDate!, answers: { ...child, careExpenses: paid!, cantCareForSelf: name === "Fay Rivera" } }));
    const { alex } = await finished(false, "NY", { wages: "80000", answers: care, children });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    const pages = await textsOf(await response.arrayBuffer());
    const startOf = (id: string) => {
      const url = rules.forms.get(id)!.url;
      expect(source.fetched).toContain(url);
      return source.fetched.slice(0, source.fetched.indexOf(url)).reduce((sum, each) => sum + [...rules.forms.values()].find((form) => form.url === each)!.pages, 0);
    };
    /** What a form's page has at a table's place: the text on its row, ending at (an amount) or starting at it. */
    const atPlace = (id: string, key: string) => {
      const form = rules.forms.get(id)!;
      const field = form.dependants!.fields.find((each) => each.key === key) ?? form.fields.find((each) => each.key === key)!;
      const page = pages[startOf(id) + field.page - 1]!;
      return page.filter((item) => Math.abs(item.y - field.y) < 4 && (field.kind === "tick" ? Math.abs(item.x + item.width / 2 - field.x) < 2 : field.kind === "text" ? Math.abs(item.x - field.x) < 1 : Math.abs(item.x + item.width - (field.x - 2.5)) < 1)).map((item) => item.text);
    };
    // IT-216: the five youngest, Bo before Di; Fay's 0 and her X in column D; the count of six.
    expect([1, 2, 3, 4, 5].map((row) => [atPlace("IT216", `firstName@${row}`), atPlace("IT216", `expenses@${row}`), atPlace("IT216", `disabled@${row}`)])).toEqual([
      [["Ed"], ["4000"], []],
      [["Bo"], ["2500"], []],
      [["Di"], ["2500"], []],
      [["Fay"], ["0"], ["X"]],
      [["Ada"], ["2500"], []],
    ]);
    expect(atPlace("IT216", "3")).toEqual(["6"]);
    // Form 2441: Ed, then Ada and Bo of the three equal ones, in the order entered; the box for more than three checked.
    expect([1, 2, 3].map((row) => [atPlace("F2441", `firstName@${row}`), atPlace("F2441", `expenses@${row}`)])).toEqual([
      [["Ed"], ["4,000.00"]],
      [["Ada"], ["2,500.00"]],
      [["Bo"], ["2,500.00"]],
    ]);
    const more = rules.forms.get("F2441")!.dependants!.more!;
    expect(pages[startOf("F2441") + more.page - 1]!.filter((item) => item.text === "X" && Math.abs(item.x + item.width / 2 - more.x) < 2 && Math.abs(item.y - more.y) < 4)).toHaveLength(1);
    // The worksheet: the separate sheet with Cy, the statement with Di, Cy and Fay, and New York's columns E and F.
    const worksheet = pages.slice(pages.findIndex((page) => page.some((item) => item.text.includes("2025 US return worksheet")))).flat().map((item) => item.text).join(" ").replace(/\s+/g, " ");
    expect(worksheet).toContain("A separate sheet with your other qualifying persons, submitted with Form IT-216");
    expect(worksheet).toContain("Cy Rivera: A, first name: Cy; B, last name: Rivera; C, qualified expenses paid: 0; D, person with disability: leave blank; E, social security number: fill in yourself; F, date of birth: fill in yourself");
    expect(worksheet).toContain("A statement with your other qualifying persons, attached to Form 2441");
    for (const [name, amount] of [["Di", "2,500.00"], ["Cy", "0.00"], ["Fay", "0.00"]]) {
      expect(worksheet).toContain(`${name} Rivera: (a) first name: ${name}; (a) last name: Rivera; (b) social security number: fill in yourself; (c) over age 12 and disabled: leave blank; (d) qualified expenses: ${amount}`);
    }
    expect(worksheet).toContain("each qualifying person's social security number and date of birth (columns E and F, on the form and on any separate sheet)");
  });

  /** A capital loss carried over from 2024, larger than the $3,000 a year can deduct: Form 1040, line 7a is -3,000. */
  const CARRYOVER = { hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "5000" };

  it("prints a New York loss with a minus sign, and California's in brackets", async () => {
    server.close();
    let source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const { alex } = await finished(false, "NY", { answers: CARRYOVER });
    let response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    let pages = await pagesOf(await response.arrayBuffer());
    /** What is written on a row of a form, from the forms printed (in the order they were downloaded). */
    const at = (form: string, key: string) => {
      const printed = source.fetched.map((url) => [...rules.forms.values()].find((each) => each.url === url)!);
      const start = printed.slice(0, printed.findIndex((each) => each.id === form)).reduce((sum, each) => sum + each.pages, 0);
      const field = rules.forms.get(form)!.fields.find((each) => each.key === key)!;
      return pages[start + field.page - 1]!.filter((item) => Math.abs(item.y - field.y) < 4).map((item) => item.text);
    };
    // IT-201-I: "place a minus sign immediately to the left of the loss amount. Do not use brackets or parentheses."
    expect(at("IT201", "7")).toContain("-3000");
    expect(at("IT201", "19")).toContain("37000");
    // Form 1040 keeps the IRS's brackets, around the dollars and the cents of its plain box.
    expect(at("F1040", "7a")).toContain("(3,000.00)");

    // California's forms print their own cents, and a negative amount goes in parentheses (Form 540, line 15: "If less
    // than zero, enter the result in parentheses"): both of them. Lines 13 and 15 are the AGI, which a printed return
    // can't have negative yet, so Schedule CA's federal capital loss (line 7, column A), printed with the Treasury
    // interest California doesn't tax.
    server.close();
    source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const second = await finished(false, "CA", {
      answers: { ...CARRYOVER, hasInterest: true, nomineeAmounts: false },
      slips: [{ type: "INT", issuer: "Harbor Savings Bank", boxes: { 1: "0", 3: "200" } }],
    });
    response = await server.call("GET", `/api/years/2025/returns/${second.alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    pages = await pagesOf(await response.arrayBuffer());
    expect(at("SCA540", "7aA")).toContain("(3,000)");
    expect(at("SCA540", "2bB")).toContain("200");
    // No bracket is left open on California's pages.
    const printed = source.fetched.map((url) => [...rules.forms.values()].find((each) => each.url === url)!);
    const first = printed.findIndex((each) => each.id === "F540");
    const california = pages.slice(printed.slice(0, first).reduce((sum, each) => sum + each.pages, 0), printed.reduce((sum, each) => sum + each.pages, 0)).flat();
    expect(california.some((item) => item.text === "(3,000)")).toBe(true);
    expect(california.filter((item) => item.text.includes("(") !== item.text.includes(")"))).toEqual([]);
  });

  it("writes no text below 8 points: one too long for its box is left for the worksheet's \"Still to do by hand\"", async () => {
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    // Synthetic, within the 100 characters the app accepts: a first name wider than Form 1040's box at 8 points, and
    // employers wider than Form IT-2's, the second in one word longer than a line of the worksheet.
    const first = "Maximiliana Alexandria Konstantina Evangelina Bartholomea Wilhelmina";
    const employer = "NORTHWIND MEMORIAL HOSPITAL AND MEDICAL CENTER OF GREATER WESTCHESTER COUNTY EMPLOYEES TRUST";
    const word = "HARBORVIEWREGIONALMEDICALCENTERANDTEACHINGHOSPITALEMPLOYEESBENEFITTRUSTOFNORTHERNWESTCHESTER";
    const second = { type: "W2", issuer: word, boxes: { 1: "1000", 2: "100", 4: "0", 5: "1000", 6: "14.50", 15: "NY", 16: "1000", 17: "40", 18: "1000", 19: "10", 20: "NYC" } };
    const { alex } = await finished(false, "NY", { name: `${first} Rivera`, employer, answers: {}, slips: [second] });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const bytes = await response.arrayBuffer();
    const ink = await inkOf(bytes);
    const pages = await pagesOf(bytes);
    const f1040 = rules.forms.get("F1040")!;
    const it201 = rules.forms.get("IT201")!;
    const it2 = rules.forms.get("IT2")!;
    const forms = f1040.pages + it201.pages + it2.pages;
    const written = pages.slice(0, forms).flat();
    expect(written.length).toBeGreaterThan(20);
    expect(written.filter((item) => item.size < 8 - 1e-6)).toEqual([]);
    // Neither is drawn smaller, cut or past its box: the boxes are empty, and the last name, which fits, is written.
    expect(written.filter((item) => /Maximiliana|NORTHWIND/.test(item.text))).toEqual([]);
    expect(written.map((item) => item.text)).toContain("Rivera");
    // The worksheet lists each with its form, page and box, and the whole text.
    const worksheet = pages.slice(forms).flat().map((item) => item.text);
    const text = worksheet.join(" ");
    expect(worksheet).toContain("Still to do by hand");
    expect(text).toContain(`Form 1040, page 1, first name ${first}`);
    expect(text).toContain(`Form IT-201, page 1, first name ${first}`);
    // Two W-2s of the same day, in either order: one employer in each of Form IT-2's records.
    expect(text).toMatch(new RegExp(`Form IT-2, page 1, employer [12] ${employer}`));
    // The word is broken where a line ends: every piece within the page's margin, and every character kept.
    const items = pages.slice(forms).flat();
    const section = items.slice(items.findIndex((item) => item.text === "Still to do by hand"), items.findIndex((item) => item.text === "Slips, receipts and notices"));
    const pieces = section.filter((item) => word.includes(item.text));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((item) => item.text).join("")).toBe(word);
    expect(pieces.filter((item) => item.x + item.width > 612 - 54 + 0.5)).toEqual([]);
    expect(text).toContain("Form IT-2, page 1, employer 1");
    expect(text).toContain("Form IT-2, page 1, employer 2");
    expect(text).toContain('each entry under "Still to do by hand", below');
    // Everything Taxi writes on a form is in black ink.
    expect([...new Set(ink.slice(0, forms).flatMap((page) => page.colours))]).toEqual(["#000000"]);
  });

  it("leaves a name with a character no font of the PDF has off its box for the worksheet to list, with a placeholder, never \"?\" (SUG-11124)", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    // Synthetic: a first name in Chinese characters, which no font Taxi embeds has (a Chinese, Japanese or Korean font is
    // larger than a stored file may be), and a last name Helvetica writes. 2026 prints no agency form yet: Form 1040 of 2025.
    const { alex } = await finished(false, "FL", { name: "小明 Rivera" });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const bytes = await response.arrayBuffer();
    const pages = await linesOf(bytes);
    const printed = source.fetched.map((url) => [...rules.forms.values()].find((each) => each.url === url)!);
    expect(printed.map((form) => form.id)).toContain("F1040");
    const forms = printed.reduce((sum, form) => sum + form.pages, 0);
    const written = pages.slice(0, forms).flat();
    // The first-name box is left empty, and the last name, which Helvetica writes, is written.
    expect(written.map((item) => item.text)).toContain("Rivera");
    expect(written.filter((item) => /[?\u25CC小明]/u.test(item.text))).toEqual([]);
    // The worksheet lists it to write by hand, says why, and what its placeholder stands for, once.
    const text = pages.slice(forms).flat().map((item) => item.text).join(" ");
    expect(text).toContain(`Form 1040, page 1, first name ${PLACEHOLDER.repeat(2)}`);
    expect(text).toContain('each entry under "Still to do by hand", below, with a character Taxi can\'t print; ');
    expect(text.split(PLACEHOLDER_MEANS.en).length - 1).toBe(1);
    // No "?" stands for a character: each one there ends a question the worksheet repeats ("…a digital asset)? No").
    expect(text).not.toMatch(/[小明]/u);
    expect(text.match(/.\?./gu)?.filter((each) => !/^[a-z)]\? $/.test(each)) ?? []).toEqual([]);
    // The placeholder is written in the fallback font, embedded once.
    expect((await fontsOf(bytes)).filter((font) => font.startsWith("NotoSans-Regular"))).toHaveLength(1);
  });

  it("measures a text as it is drawn, without the font's kerning: a name that fits only kerned is left for the worksheet", async () => {
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    // Synthetic capitals with many of Helvetica's kerning pairs (AV, VA, AY, TA…): at 8 points the first name is 93.5
    // points kerned but 103.2 as drawn, wider than IT-201's 97.5-point box; the employer is one word wider than a line.
    const first = "AVA TAVITA VAYA LAVAYA";
    const word = "AVATAWAYTOYOTA".repeat(7).slice(0, 95);
    const second = { type: "W2", issuer: word, boxes: { 1: "1000", 2: "100", 4: "0", 5: "1000", 6: "14.50", 15: "NY", 16: "1000", 17: "40", 18: "1000", 19: "10", 20: "NYC" } };
    const { alex } = await finished(false, "NY", { name: `${first} Rivera`, answers: {}, slips: [second] });
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const pages = await pagesOf(await response.arrayBuffer());
    const f1040 = rules.forms.get("F1040")!;
    const forms = f1040.pages + rules.forms.get("IT201")!.pages + rules.forms.get("IT2")!.pages;
    // Form 1040's wider box takes it; IT-201's first-name box is left empty, and the worksheet lists it.
    expect(pages.slice(0, f1040.pages).flat().map((item) => item.text)).toContain(first);
    expect(pages[f1040.pages]!.filter((item) => item.text.includes("TAVITA"))).toEqual([]);
    const items = pages.slice(forms).flat();
    expect(items.map((item) => item.text).join(" ")).toContain(`Form IT-201, page 1, first name ${first}`);
    // The word is broken so that each piece, as drawn, ends within the note's column: the page less its margins and
    // the worksheet's amount column.
    const section = items.slice(items.findIndex((item) => item.text === "Still to do by hand"), items.findIndex((item) => item.text === "Slips, receipts and notices"));
    const pieces = section.filter((item) => word.includes(item.text));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((item) => item.text).join("")).toBe(word);
    expect(pieces.filter((item) => item.x + item.width > 612 - 54 - 110 + 0.5)).toEqual([]);
  });

  it("ends the worksheet's right-hand column at the page's margin, measured as it is drawn: a \"Yes\" answer too", async () => {
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    const { alex } = await finished(false, "NY");
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    const pages = await pagesOf(await response.arrayBuffer());
    const forms = rules.forms.get("F1040")!.pages + rules.forms.get("IT201")!.pages + rules.forms.get("IT2")!.pages;
    const items = pages.slice(forms).flat();
    // "Ye" is one of Helvetica's kerning pairs: kerned, "Yes" measures 14.25 points at 9, but it is drawn 15.51 wide.
    const answers = items.slice(items.findIndex((item) => item.text === "Answers this return uses"), items.findIndex((item) => item.text === "How each line is worked out"));
    const yes = answers.filter((item) => item.text === "Yes");
    expect(yes.length).toBeGreaterThan(0);
    for (const item of yes) expect(item.x + item.width).toBeCloseTo(612 - 54, 2);
    // Nothing on the worksheet, answers and amounts included, runs past the right margin.
    expect(items.filter((item) => item.x + item.width > 612 - 54 + 0.01)).toEqual([]);
  });

  // Form IT-270's line 5: "Divide line 4 by 5,000 and enter the percentage (as a decimal rounded to the fourth decimal
  // place)", in a box with no printed point. On tax.ny.gov's PDF (the layout's SHA-256), that box (its fill-in field
  // Line5) is x 480 to 576 and y 252 to 262, and the line's number, printed before it, ends at x 476. A head of household
  // in New York City with one child has a threshold of $31,503 (IT-270-I, line 2): $33,160 of wages is $1,657 over it,
  // a share of 3,343 / 5,000; $30,000 is under it, the whole credit.
  for (const [wages, share] of [
    ["33160", "0.6686"],
    ["30000", "1.0000"],
  ] as const) {
    it(`prints Form IT-270's line 5 as ${share}, to the fourth decimal place, within its box ($${wages} of wages)`, async () => {
      server.close();
      const source = standIn();
      server = await startServer({ now: () => 1_767_225_600_000, forms: source });
      const household = { paidHalfOfHome: true, paidForCare: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, qualifyingChildOfOther: "no" };
      const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };
      const { alex } = await finished(false, "NY", { wages, answers: household, children: [{ name: "Leo Rivera", birthDate: "2020-02-02", answers: child }] });
      const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
      expect(response.status, await response.clone().text()).toBe(200);
      const pages = await textsOf(await response.arrayBuffer());
      const it270 = rules.forms.get("IT270")!;
      expect(source.fetched).toContain(it270.url);
      const start = source.fetched.slice(0, source.fetched.indexOf(it270.url)).reduce((sum, url) => sum + [...rules.forms.values()].find((each) => each.url === url)!.pages, 0);
      const place = it270.fields.find((field) => field.key === "5")!;
      const written = pages[start + place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 4);
      // The share alone, in one piece, with all four decimals.
      expect(written.map((item) => item.text)).toEqual([share]);
      const [text] = written;
      // At 9 points, ending 2.5 points inside the box's right end, as the layout places it: right of the printed line
      // number and inside the box's edges, its digits between the box's bottom and top.
      expect(text!.size).toBe(9);
      expect(text!.x + text!.width).toBeCloseTo(place.x - 2.5, 1);
      expect(text!.x).toBeGreaterThan(480);
      expect(text!.x + text!.width).toBeLessThan(576);
      expect(text!.y).toBeGreaterThanOrEqual(252);
      expect(text!.y + 0.718 * text!.size).toBeLessThanOrEqual(262);
    });
  }

  // Only a ratio marked `fixed` gets zeros added: Form 1116's lines 3f and 19 are written as worked out. $20,000 of
  // Canadian interest beside $60,000 of Canadian wages is 3f = 20,000 / 80,000 = 0.25 (passive) and 0.75 (general); 3g
  // spreads the $15,750 standard deduction the same way, so line 19, line 17 over the taxable income of $64,250, is too.
  it("writes Form 1116's ratios as worked out, with no zeros added (0.25, 0.75)", async () => {
    server.close();
    const source = standIn();
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    const jordan = await addPerson("Jordan Lee", "self", "1988-02-02");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [jordan.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ABROAD", residentAllYear: true }] } }),
    );
    const canadian = { hasCanadianIncome: true, canadianWages: "60000", canadianWagesTax: "9000", canadianWagesWorkInUs: "no", canadianInterest: "20000", canadianDividends: "0", canadianQualifiedDividends: "0", canadianInvestmentTax: "3000", foreignLossAccount: false, foreignTaxCarryover: false, exclusionEarlierYear: false };
    const abroad = { usHomeHalfYear: false, hasOtherForeignIncome: false, hasCanadianFunds: false, hasCanadianPension: false, hasForeignAccounts: false, hasForeignAssets8938: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, claimForeignExclusion: false };
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: jordan.id, answers: { ...ANSWERS, hasWages: false, ...canadian, ...abroad } } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    const response = await server.call("GET", `/api/years/2025/returns/${jordan.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(source.fetched).toEqual(["https://www.irs.gov/pub/irs-prior/f1040--2025.pdf", "https://www.irs.gov/pub/irs-prior/f1040s3--2025.pdf", "https://www.irs.gov/pub/irs-prior/f1116--2025.pdf"]);
    const pages = await textsOf(await response.arrayBuffer());
    const before = rules.forms.get("F1040")!.pages + rules.forms.get("S3")!.pages;
    const written = (form: "F1116P" | "F1116G", key: string) => {
      const place = rules.forms.get(form)!.fields.find((field) => field.key === key)!;
      const start = before + (form === "F1116G" ? rules.forms.get("F1116P")!.pages : 0);
      return pages[start + place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 4 && Math.abs(item.x + item.width - (place.x - 2.5)) < 1).map((item) => item.text);
    };
    expect([written("F1116P", "3fA"), written("F1116P", "19")]).toEqual([["0.25"], ["0.25"]]);
    expect([written("F1116G", "3fA"), written("F1116G", "19")]).toEqual([["0.75"], ["0.75"]]);
  });

  it("writes each agency's amounts its way, by the form's host", () => {
    const NEW_YORK = { negative: "minus", separators: false };
    const QUEBEC = { negative: "minus", separators: true };
    const BRACKETS = { negative: "brackets", separators: true };
    const forms = [rulesFor("us", 2025)!, rulesFor("ca", 2025)!].flatMap((each) => [...each.forms.values()].flatMap((form) => [form.url, ...(form.french ? [form.french.url] : [])]));
    // Every agency Taxi prints for: a new one's forms fail here until its way of writing amounts is chosen.
    const hosts = new Set(forms.map((url) => new URL(url).hostname));
    expect([...hosts].sort()).toEqual(["www.canada.ca", "www.ftb.ca.gov", "www.irs.gov", "www.revenuquebec.ca", "www.tax.ny.gov"]);
    for (const url of forms) {
      const host = new URL(url).hostname;
      expect(amountStyleOf(url), url).toEqual(host === "www.tax.ny.gov" ? NEW_YORK : host === "www.revenuquebec.ca" ? QUEBEC : BRACKETS);
    }
    // The host itself, not a part of the address.
    expect(amountStyleOf("https://www.tax.ny.gov.example.test/pdf/it201.pdf")).toEqual(BRACKETS);
    expect(amountStyleOf("https://forms.example.test/www.revenuquebec.ca/tp1.pdf")).toEqual(BRACKETS);
  });

  it("says a state other than California and New York is filed elsewhere", async () => {
    const { alex } = await finished(false, "NJ");
    const year = await json<TaxYear>(server.call("GET", "/api/years/2025"));
    expect(year.issues).toEqual([]);
    const estimate = await json<{ result: { people: { lines: { id: string }[] }[] } }>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.result.people[0]!.lines.some((line) => line.id.startsWith("F540") || line.id.startsWith("IT201"))).toBe(false);
    void alex;
  });

  it("refuses a province on a US year and a state on a Canadian one", async () => {
    const alex = await addPerson("Alex Rivera", "self");
    const year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "ca", people: [alex.id] } }), 201);
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("PUT", "/api/years/2025/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "CA", residentAllYear: true }] } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "adults.0.province", message: "Choose a province or territory" }]);
  });

  it("prints a joint return once, as the person preparing's, with both names; the spouse has none to print", async () => {
    server.close();
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
    const { alex, sam } = await finished(true);
    const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
    expect(response.status).toBe(200);
    const pages = await pagesOf(await response.arrayBuffer());
    const f1040 = rules.forms.get("F1040")!;
    const spouse = f1040.fields.find((field) => field.key === "spouseFirstName")!;
    expect(pages[0]!.filter((item) => Math.abs(item.y - spouse.y) < 4).map((item) => item.text)).toEqual(expect.arrayContaining(["Sam", "Rivera"]));
    expect(pages.slice(f1040.pages).flat().map((item) => item.text).join(" ")).toContain("your names");
    const theirs = await json<{ error: { message: string } }>(server.call("GET", `/api/years/2025/returns/${sam!.id}/forms`), 404);
    expect(theirs.error.message).toBe("This person is on a joint return: print it from the return of the person preparing");
  });

  // FTB 3514's lines 26, 27, 37 and 38 are decimals: FTB prints their point, between a box for the whole part and a box
  // for the two digits after it (FTB 3514 2025, the layout's PDF: the point at x 549.4 on page 3 and 550.5 on page 4; the
  // box after it from x 552 on page 3 and 553.2 on page 4, to 571.2 or a little more). The golden cases' Form 3514 is
  // filled and drawn as a return is printed, on blank pages: at $29,000, with a trailing zero ($28,995) and with a whole
  // part of 0 ($27,468), for the Young Child Tax Credit (Part VII) and the Foster Youth Tax Credit (Part IX).
  for (const [wages, lines] of [
    ["29000", [["1,575"], ["15", "75"], ["341", "93"], ["847"]]],
    ["28995", [["1,570"], ["15", "70"], ["340", "84"], ["848"]]],
    ["27468", [["43"], ["0", "43"], ["9", "33"], ["1,180"]]],
  ] as const) {
    for (const [name, page, keys] of [
      ["ca-joint-young-children", 3, ["25", "26", "27", "28"]],
      ["ca-foster-youth", 4, ["36", "37", "38", "39"]],
    ] as const) {
      it(`prints FTB 3514's decimals in the boxes either side of FTB's point, with no point of its own (${name}, $${wages})`, async () => {
        const { input } = goldenCase(`us-2025/${name}`) as { input: EngineInput };
        Object.assign(input.slips.find((slip) => slip.person === "p1" && slip.type === "W2")!.boxes, { 1: wages, 5: wages, 16: wages });
        const evaluation = new Evaluation(rules, input);
        const joint = input.family.filingStatus === "joint";
        const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint })).find((each) => each.form.id === "F3514")!;
        const template = await PDFDocument.create();
        for (let index = 0; index < filled.form.pages; index += 1) template.addPage([612, 792]);
        const bytes = await buildReturnPdf([{ filled, template: await template.save() }], () => ({ title: "Worksheet", intro: [], sections: [] }));
        const items = (await pagesOf(bytes.slice().buffer))[page - 1]!;
        const place = (key: string) => filled.form.fields.find((field) => field.key === key)!;
        const written = (key: string) =>
          items
            .filter((item) => Math.abs(item.y - place(key).y) < 4 && item.x > 440)
            .sort((a, b) => a.x - b.x);
        keys.forEach((key, index) => {
          expect(written(key).map((item) => item.text), `line ${key}`).toEqual(lines[index]);
          // The whole part ends where any amount of the form does, 2.5 before its box's end: left of FTB's point.
          const [whole, digits] = written(key);
          expect(whole!.x + whole!.width, `line ${key}`).toBeCloseTo(place(key).x - 2.5, 1);
          if (!digits) return;
          const point = page === 3 ? 549.4 : 550.5;
          expect(whole!.x + whole!.width, `line ${key}`).toBeLessThan(point);
          // The two digits in the box after FTB's point, ending where a count ends in its box.
          expect(digits.x, `line ${key}`).toBeGreaterThan(point + 2);
          expect(digits.x + digits.width, `line ${key}`).toBeCloseTo(place(`${key}digits`).x - 2.5, 1);
          expect(digits.x + digits.width, `line ${key}`).toBeLessThan(571.2);
        });
        expect(items.map((item) => item.text).join(" ")).not.toContain(".");
      });
    }
  }

  /** ca-foster-youth's input: alone, or filing jointly with Kai Diaz, 22, with no W-2; each says whether they were in foster care. */
  function fosterYouths(you: boolean, spouse: boolean | null): EngineInput {
    const { input } = goldenCase("us-2025/ca-foster-youth") as { input: EngineInput };
    if (spouse === null) return input;
    input.people.push({ id: "p2", name: "Kai Diaz", role: "spouse", birthDate: "2003-08-08", province: "CA", residentAllYear: true });
    input.family = { maritalStatus: "married", dependants: [], filingStatus: "joint" };
    const { caFullYearCoverage: _coverage, caUseTax: _useTax, caPaidRent: _rent, ...theirs } = input.answers.p1!;
    input.answers.p1 = { ...input.answers.p1!, fosterYouth: you };
    input.answers.p2 = { ...theirs, hasWages: false, caPaidRent: false, fosterYouth: spouse };
    return input;
  }

  // FTB 3514's line 31, "Who is claiming the FYTC?", on Side 3 (FTB 3514 2025, the layout's PDF): box a (Primary
  // Taxpayer) from x 372.03 to 388.69 and y 189.4 to 206.4, box b (Spouse/RDP) the same from y 165.28 to 182.28. Line 32's
  // boxes are below them on Side 3 (y 105.25 to 146.22), and line 33's at the top of Side 4 (x 372.5 to 389.16, y 645.5 to
  // 662.5 and 573.4 to 590.4). The X is drawn as a return is printed, on blank pages.
  for (const [about, you, spouse] of [
    ["one claimant", true, null],
    ["joint, the spouse claims", false, true],
    ["joint, both claim", true, true],
  ] as const) {
    it(`prints the X of FTB 3514's line 31 inside FTB's box for each claimant, and nothing on lines 32 and 33 (${about})`, async () => {
      const input = fosterYouths(you, spouse);
      const evaluation = new Evaluation(rules, input);
      const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: spouse !== null })).find((each) => each.form.id === "F3514")!;
      const template = await PDFDocument.create();
      for (let index = 0; index < filled.form.pages; index += 1) template.addPage([612, 792]);
      const bytes = await buildReturnPdf([{ filled, template: await template.save() }], () => ({ title: "Worksheet", intro: [], sections: [] }));
      const pages = await pagesOf(bytes.slice().buffer);
      const BOXES = { "31a": [372.03, 189.4, 388.69, 206.4], "31b": [372.03, 165.28, 388.69, 182.28] } as const;
      // An X sits on its baseline, and Helvetica's capitals are about 0.72 of the size high (9 points).
      const inside = (item: { x: number; y: number; width: number }, [x0, y0, x1, y1]: readonly number[]) =>
        item.x >= x0! && item.x + item.width <= x1! && item.y >= y0! && item.y + 9 * 0.72 <= y1!;
      const claimed = [...(you ? (["31a"] as const) : []), ...(spouse ? (["31b"] as const) : [])];
      // Side 3 holds only line 31's marks: Parts VI to VIII are blank, and so is line 32.
      const side3 = pages[2]!;
      expect(side3.map((item) => item.text)).toEqual(claimed.map(() => "X"));
      for (const key of claimed) expect(side3.filter((item) => inside(item, BOXES[key])), key).toHaveLength(1);
      // Side 4 starts at line 34 (y 518.7): nothing on or above line 33's boxes.
      expect(pages[3]!.filter((item) => item.y + 9 * 0.72 > 560)).toEqual([]);
      expect(pages[3]!.map((item) => item.text)).toContain(spouse && you ? "2,378" : "1,189");
    });
  }

  // What is left on FTB 3514's Part IX (3514 Booklet, Step 10): line 32, a name in foster care different from the
  // return's; line 33, each claimant's own consent, or else a letter or other proof attached.
  for (const [about, you, spouse, says] of [
    [
      "one claimant",
      true,
      null,
      [
        "California's Foster Youth Tax Credit (FTB 3514, Part IX): Taxi checked line 31a (Primary Taxpayer) for you.",
        "Still to do by hand: on line 32, the first and last name you had while in foster care, only if it is different from the name on this return;",
        "and check line 33a if you consent to the California Department of Social Services (CDSS) sharing limited information about you with the Franchise Tax Board to verify your eligibility for the credit (consent is optional, and you may only consent for yourself).",
        "If you don't check it, attach to this return a letter issued by a county or state agency confirming your status as a foster youth at or after age 13, or other proof of that status.",
      ],
    ],
    [
      "joint, the spouse claims",
      false,
      true,
      [
        "Taxi checked line 31b (Spouse/RDP) for your spouse.",
        "Still to do by hand: on line 32, in the Spouse/RDP column, the first and last name your spouse had while in foster care, only if it is different from the name on this return;",
        "and your spouse checks line 33b if they consent to the California Department of Social Services (CDSS) sharing limited information about them with the Franchise Tax Board to verify their eligibility for the credit (consent is optional, and only your spouse may give it).",
        "If your spouse doesn't check it, attach to this return a letter issued by a county or state agency confirming their status as a foster youth at or after age 13, or other proof of that status.",
      ],
    ],
    [
      "joint, both claim",
      true,
      true,
      [
        "Taxi checked line 31a (Primary Taxpayer) for you and line 31b (Spouse/RDP) for your spouse.",
        "Still to do by hand: on line 32, in each of your columns, the first and last name each of you had while in foster care, only if it is different from the name on this return;",
        "and on line 33, each of you checks your own box (33a for you, 33b for your spouse) if you consent to the California Department of Social Services (CDSS) sharing limited information about you with the Franchise Tax Board to verify your eligibility for the credit (consent is optional, and each of you may only consent for yourself).",
        "For each of you who doesn't check it, attach to this return a letter issued by a county or state agency confirming that person's status as a foster youth at or after age 13, or other proof of that status.",
      ],
    ],
    ["joint, neither claims", false, false, []],
  ] as const) {
    it(`says on the worksheet what is left on FTB 3514's Part IX, only with the Foster Youth Tax Credit (${about})`, async () => {
      server.close();
      server = await startServer({ now: () => 1_767_225_600_000, forms: standIn() });
      // Alex, 22, with $14,000 of wages alone or $10,000 of the couple's $14,000; Sam, 23, the other $4,000.
      const { alex } = await finished(spouse !== null, "CA", {
        birthDate: "2003-07-07",
        wages: spouse === null ? "14000" : "10000",
        // Alone, FTB 3514 asks whether Alex could be someone else's qualifying child (Step 4 e), from 18, and Schedule P
        // line 22 asks about a living parent and being a full-time student, under 24 (SUG-9229).
        answers: { fosterYouth: you, qualifyingChildOfOther: "no", parentAlive: true, fullTimeStudentSelf: false },
        spouse: { birthDate: "2002-08-08", wages: "4000", answers: { fosterYouth: spouse ?? false } },
      });
      const response = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms`);
      expect(response.status, await response.clone().text()).toBe(200);
      const text = (await pagesOf(await response.arrayBuffer())).flat().map((item) => item.text).join(" ").replace(/\s+/g, " ");
      // The worksheet lists line 39, after its amount, when there is a credit: $1,189 for each claimant.
      expect(text.includes(`${you && spouse ? "$2,378.00" : "$1,189.00"} F3514.39 Foster Youth Tax Credit`), about).toBe(says.length > 0);
      for (const sentence of says) expect(text).toContain(sentence);
      if (says.length === 0) expect(text).not.toContain("Part IX");
    });
  }
});

describe("an upload in a United States year", () => {
  it("reads the US forms into the returns of the people named on them; a dependant's 1098-T isn't added", async () => {
    server.close();
    const asked: string[] = [];
    server = await startServer({
      now: () => 1_767_225_600_000,
      reader: () => ({
        read: async (_, context) => {
          asked.push(context.rules.reading.documents);
          const slips: ReadSlip[] = [
            { type: "W2", person: "Alex Rivera", issuer: "Maple Corp", boxes: { 1: "60000.00", 2: "6500.00", a: "123-45-6789" }, unsure: [] },
            { type: "F1098E", person: "Alex Rivera", issuer: "Great Lakes Student Loans", boxes: { 1: "1800.00" }, unsure: [] },
            { type: "F1098T", person: "Riley Rivera", issuer: "Prairie Community College", boxes: { 1: "3800.00" }, unsure: [] },
          ];
          return { kind: "read", taxYear: 2025, model: "test", slips };
        },
      }),
    });
    const alex = await addPerson("Alex Rivera", "self");
    const riley = await addPerson("Riley Rivera", "child", "2006-04-04");
    await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id, riley.id] } }), 201);
    const response = await server.call("POST", "/api/years/2025/documents", {
      raw: new TextEncoder().encode("%PDF-1.4\n% forms\n%%EOF\n") as Uint8Array<ArrayBuffer>,
      headers: { "Content-Type": "application/pdf", "X-File-Name": "forms.pdf", "X-Person-Id": alex.id },
    });
    const body = await json<{ status: string; message: string }>(response);
    expect(asked).toEqual(["United States information returns (Forms W-2, 1099, 1098 and SSA-1099)"]);
    expect(body.status).toBe("read");
    expect(body.message).toBe(
      "W-2 from Maple Corp; 1098-E from Great Lakes Student Loans; 1098-T from Prairie Community College is Riley Rivera's, who has no return here: not added",
    );
    const { slips } = await json<SlipList>(server.call("GET", "/api/years/2025/slips"));
    // Only the boxes of the form's type are kept: box "a" (the employee's SSN) isn't one.
    expect(slips.map((slip) => [slip.type, slip.personId, slip.boxes]).sort(([a], [b]) => String(b).localeCompare(String(a)))).toEqual([
      ["W2", alex.id, { 1: "60000", 2: "6500" }],
      ["F1098E", alex.id, { 1: "1800" }],
    ]);
  });
});

describe("a joint return", () => {
  /** Alex and Sam, married, both in a US 2025 year. */
  async function couple() {
    const alex = await addPerson("Alex Rivera", "self", "1984-02-02");
    const sam = await addPerson("Sam Rivera", "spouse", "1986-06-06");
    const year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id, sam.id] } }), 201);
    return { alex, sam, year };
  }
  const personal = (revision: number, filingStatus: string | null, adults: { personId: string }[]) =>
    server.call("PUT", "/api/years/2025/personal-info", {
      body: { revision, maritalStatus: "married", filingStatus, adults: adults.map(({ personId }) => ({ personId, province: "FL", residentAllYear: true })) },
    });

  it("is one return with both spouses on it, and two again when they file separately", async () => {
    const { alex, sam, year } = await couple();
    expect(year.returns.map((each) => each.members)).toEqual([[alex.id], [sam.id]]);
    const joint = await json<TaxYear>(personal(year.revision, "joint", [{ personId: alex.id }, { personId: sam.id }]));
    expect(joint.filingStatus).toBe("joint");
    expect(joint.issues).toEqual([]);
    expect(joint.returns.map((each) => [each.personId, each.members])).toEqual([[alex.id, [alex.id, sam.id]]]);
    const list = await json<YearList>(server.call("GET", "/api/years"));
    expect(list.years[0]!.returns.map((each) => [each.name, each.members])).toEqual([["Alex Rivera", [alex.id, sam.id]]]);
    const separate = await json<TaxYear>(personal(joint.revision, "separate", [{ personId: alex.id }, { personId: sam.id }]));
    expect(separate.returns.map((each) => each.members)).toEqual([[alex.id], [sam.id]]);
  });

  it("becomes married filing separately when the spouse is taken out of the year", async () => {
    const { alex, sam, year } = await couple();
    const joint = await json<TaxYear>(personal(year.revision, "joint", [{ personId: alex.id }, { personId: sam.id }]));
    const alone = await json<TaxYear>(server.call("PUT", "/api/years/2025/people", { body: { revision: joint.revision, people: [alex.id] } }));
    expect([alone.filingStatus, alone.issues]).toEqual(["separate", []]);
    expect(alone.returns.map((each) => each.members)).toEqual([[alex.id]]);
  });

  it("is chosen only by a married couple on a US return, and needs the spouse in the year", async () => {
    const { alex, year } = await couple();
    // Without the spouse in the year, a joint return can't be prepared: the year says so.
    let changed = await json<TaxYear>(server.call("PUT", "/api/years/2025/people", { body: { revision: year.revision, people: [alex.id] } }));
    changed = await json<TaxYear>(personal(changed.revision, "joint", [{ personId: alex.id }]));
    expect(changed.issues.map((issue) => [issue.code, issue.message])).toEqual([
      ["no_filing_status", "Sam Rivera isn't in this year: add them to file jointly, or file separately."],
    ]);
    expect(changed.returns.map((each) => each.members)).toEqual([[alex.id]]);
    // A Canadian year has no filing status, even in a profile that also has the US year.
    const ca = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "ca", people: [alex.id] } }), 201);
    const refused = await server.call("PUT", "/api/years/2025-ca/personal-info", {
      body: { revision: ca.revision, maritalStatus: "single", filingStatus: "joint", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] },
    });
    expect(refused.status).toBe(400);
  });

  it("files separately with both itemizing or neither, whichever costs the couple less, and doesn't take an answer to that choice", async () => {
    const { alex, sam, year } = await couple();
    let current = await json<TaxYear>(personal(year.revision, "separate", [{ personId: alex.id }, { personId: sam.id }]));
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    const done = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false };
    for (const [personId, wages, medical] of [[alex.id, "100000", "0"], [sam.id, "60000", "40000"]] as const) {
      current = await json<TaxYear>(
        server.call("POST", "/api/years/2025/slips", { body: { revision: current.revision, personId, type: "W2", issuer: "Globex", boxes: { 1: wages, 2: "0", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2) } } }),
        201,
      );
      current = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId, answers: { ...done, ...items, itemMedical: medical } } }));
    }
    // Sam's medical expenses deduct more itemized, but both taking the standard deduction costs the two of them less.
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    const deduction = (index: number) => estimate.result.people[index]!.lines.find((each) => each.id === "F1040.12e")?.value;
    expect([deduction(0), deduction(1)]).toEqual(["15750", "15750"]);
    expect(estimate.input.answers[alex.id]!.itemizeTogether).toBe("standard");
    // The choice is the app's.
    const refused = await server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId: alex.id, answers: { itemizeTogether: "itemize" } } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { issues: { path: string; message: string }[] } }).error.issues).toEqual([
      { path: "answers.itemizeTogether", message: "The app makes this choice: it works out the year each way and keeps the better one" },
    ]);
  });

  it("shares the family HSA limit between spouses, half each or as they agree, and doesn't take an answer to California's itemizing choice", async () => {
    const { alex, sam, year } = await couple();
    let current = await json<TaxYear>(personal(year.revision, "joint", [{ personId: alex.id }, { personId: sam.id }]));
    const done = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false };
    for (const [personId, wages, coverage, contributions] of [[alex.id, "90000", "family", "5000"], [sam.id, "60000", "self", "2000"]] as const) {
      current = await json<TaxYear>(
        server.call("POST", "/api/years/2025/slips", { body: { revision: current.revision, personId, type: "W2", issuer: "Globex", boxes: { 1: wages, 2: "0", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2) } } }),
        201,
      );
      const hsa = { hasHsa: true, hsaContributions: contributions, hsaCoverage: coverage, hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no", hsaAgreedSplit: false };
      current = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId, answers: { ...done, ...hsa } } }));
    }
    const agi = async () => {
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
      const line = estimate.result.people[0]!.lines.find((each) => each.id === "F1040.11a")!;
      return [line.value, line.status, estimate.result.people[0]!.unhandled.some((note) => note.includes("excess contribution"))];
    };
    // Alex's family coverage makes both of them family: $8,550 shared, $4,275 each, and Alex's $5,000 is over it.
    expect(await agi()).toEqual([null, "missing", true]);
    // Agreed: $6,000 to Alex, and Sam has the rest, $2,550: both fit, $7,000 deducted from $150,000 of wages.
    current = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId: alex.id, answers: { hsaAgreedSplit: true, hsaFamilyShare: "6000" } } }));
    expect(await agi()).toEqual(["143000", "complete", false]);
    const stored = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect([stored.input.answers[alex.id]!.hsaFamilyShare, stored.input.answers[sam.id]!.hsaAgreedSplit]).toEqual(["6000", false]);
    // California's choice is the app's, like the federal one.
    const refused = await server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId: alex.id, answers: { caItemizeTogether: "itemize" } } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { issues: { path: string; message: string }[] } }).error.issues).toEqual([
      { path: "answers.caItemizeTogether", message: "The app makes this choice: it works out the year each way and keeps the better one" },
    ]);
  });

  it("takes HSA eligibility in no month of 2025: that spouse's payroll money is an excess, and the other keeps the whole limit", async () => {
    const { alex, sam, year } = await couple();
    let current = await json<TaxYear>(personal(year.revision, "separate", [{ personId: alex.id }, { personId: sam.id }]));
    const done = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false };
    // Alex: family coverage and $5,000 of his own, over half the family limit. Sam: only her payroll's $500 (box 12 of her
    // W-2, code W).
    for (const [personId, wages, box12W] of [[alex.id, "90000", null], [sam.id, "60000", "500"]] as const) {
      const boxes = { 1: wages, 2: "0", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), ...(box12W ? { "12W": box12W } : {}) };
      current = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: current.revision, personId, type: "W2", issuer: "Globex", boxes } }), 201);
    }
    const hsa = { hsaContributions: "0", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" };
    current = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId: alex.id, answers: { ...done, ...hsa, hasHsa: true, hsaContributions: "5000", hsaCoverage: "family", hsaAllYear: "yes", hsaAgreedSplit: false } } }),
    );
    // A choice that isn't one of the question's is refused; "none", not in any month, is one.
    const refused = await server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId: sam.id, answers: { hsaAllYear: "never" } } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { issues: { path: string; message: string }[] } }).error.issues).toEqual([{ path: "answers.hsaAllYear", message: "Choose one of yes, no, none" }]);
    const answer = (eligible: string) =>
      json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: current.revision, personId: sam.id, answers: { ...done, ...hsa, hasHsa: false, hsaCoverage: "self", hsaAllYear: eligible } } }));
    current = await answer("none");
    const outcome = async () => {
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
      const person = (id: string) => estimate.result.people.find((each) => each.personId === id)!;
      const line = (id: string, line: string) => person(id).lines.find((each) => each.id === line)!;
      return {
        stored: estimate.input.answers[sam.id]!.hsaAllYear,
        alex: [line(alex.id, "F1040.11a").value, line(alex.id, "F1040.11a").status],
        sam: [line(sam.id, "F1040.11a").status, person(sam.id).unhandled.some((note) => note.includes("are an excess contribution (Form 5329)"))],
        alexRefused: person(alex.id).unhandled.some((note) => note.includes("covered for only part of 2025")),
      };
    };
    // Sam shares nothing: Alex has the whole $8,550 and deducts his $5,000; Sam's $500 is over her limit of 0.
    expect(await outcome()).toEqual({ stored: "none", alex: ["85000", "complete"], sam: ["missing", true], alexRefused: false });
    // "no", only part of the year, refuses sharing as before.
    current = await answer("no");
    expect(await outcome()).toMatchObject({ stored: "no", alex: [null, "missing"], alexRefused: true });
  });

  it("works out both spouses' income on one return, and finishes when both are done", async () => {
    const { alex, sam, year } = await couple();
    let current = await json<TaxYear>(personal(year.revision, "joint", [{ personId: alex.id }, { personId: sam.id }]));
    const w2 = (personId: string, issuer: string, wages: string, withheld: string) =>
      json<TaxYear>(
        server.call("POST", "/api/years/2025/slips", {
          body: { revision: current.revision, personId, type: "W2", issuer, boxes: { 1: wages, 2: withheld, 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2) } },
        }),
        201,
      );
    current = await w2(alex.id, "Globex", "140000", "24000");
    current = await w2(sam.id, "Initech", "50000", "4200");
    const answers = (personId: string) =>
      server.call("PUT", "/api/years/2025/answers", {
        body: { revision: current.revision, personId, answers: { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" } },
      });
    current = await json<TaxYear>(answers(alex.id));
    // Sam's answers are still missing: the joint return isn't done, but Alex's own income step is.
    expect(current.returns[0]!.steps.income).toBe("todo");
    const own = (year: TaxYear, personId: string) => year.returns[0]!.memberSteps.find((each) => each.personId === personId)!.steps;
    expect([own(current, alex.id).income, own(current, sam.id).income]).toEqual(["done", "todo"]);
    current = await json<TaxYear>(answers(sam.id));
    // Confirming Alex's slips is Alex's step done; Sam's waits for Sam's W-2.
    current = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: current.revision, personId: alex.id } }));
    expect([own(current, alex.id).confirm, own(current, sam.id).confirm, current.returns[0]!.steps.confirm]).toEqual(["done", "todo", "todo"]);
    current = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: current.revision } }));
    expect(current.returns[0]!.steps).toMatchObject({ personal: "done", income: "done", confirm: "done", finish: "done" });
    expect(own(current, sam.id)).toMatchObject({ income: "done", confirm: "done", finish: "done" });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.input.family.filingStatus).toBe("joint");
    const [mine, theirs] = estimate.result.people;
    const line = (id: string) => mine!.lines.find((each) => each.id === id)?.value;
    // $190,000 of wages less $31,500: $158,500, on the Tax Computation Worksheet's Section B (22% less $10,172).
    expect([line("F1040.9"), line("F1040.15"), line("F1040.16"), line("F1040.33")]).toEqual(["190000", "158500", "24698", "28200"]);
    expect(theirs!.lines).toEqual([]);
  });
});

describe("dependants on a US return", () => {
  const childAnswers = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false };

  /** Alex, single, with a child of 8 in a US 2025 year, the facts saved; `spouse` adds Sam, married. */
  async function family(spouse = false) {
    const alex = await addPerson("Alex Rivera", "self", "1985-02-02");
    const sam = spouse ? await addPerson("Sam Rivera", "spouse", "1986-06-06") : undefined;
    const ava = await addPerson("Ava Rivera", "child", "2017-05-05");
    const people = [alex, ...(sam ? [sam] : []), ava];
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: people.map((each) => each.id) } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", {
        body: {
          revision: year.revision,
          maritalStatus: sam ? "married" : "single",
          ...(sam ? { filingStatus: "separate" } : {}),
          adults: [alex, ...(sam ? [sam] : [])].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })),
        },
      }),
    );
    return { alex, sam, ava, year };
  }
  const save = (revision: number, personId: string, answers: Record<string, unknown>) =>
    server.call("PUT", "/api/years/2025/answers", { body: { revision, personId, answers } });

  it("keeps answers about a dependant apart from an adult's", async () => {
    const { alex, ava, year } = await family();
    const adultQuestion = await json<{ error: { issues: { path: string; message: string }[] } }>(save(year.revision, ava.id, { isBlind: false }), 400);
    expect(adultQuestion.error.issues).toEqual([{ path: "answers.isBlind", message: "Not a question about a dependant" }]);
    const dependantQuestion = await json<{ error: { issues: { path: string; message: string }[] } }>(save(year.revision, alex.id, { relationship: "child" }), 400);
    expect(dependantQuestion.error.issues).toEqual([{ path: "answers.relationship", message: "A question about a dependant" }]);
    await json<TaxYear>(save(year.revision, ava.id, childAnswers));
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.input.family.dependants[0]!.answers).toMatchObject({ relationship: "child", monthsWithYou: "12" });
  });

  it("makes a single parent head of household with the child tax credit, once the child's questions are answered", async () => {
    const { alex, ava, year } = await family();
    let current = await json<TaxYear>(
      server.call("POST", "/api/years/2025/slips", {
        body: { revision: year.revision, personId: alex.id, type: "W2", issuer: "City Clinic", boxes: { 1: "58000", 2: "1500", 4: "3596", 5: "58000", 6: "841" } },
      }),
      201,
    );
    current = await json<TaxYear>(save(current.revision, alex.id, { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", paidHalfOfHome: true, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, paidForCare: false, priorYearCare: false, priorDisallowedCtc: false }));
    // The child's questions are still to answer: Personal info isn't done.
    expect(current.returns[0]!.steps.personal).toBe("todo");
    current = await json<TaxYear>(save(current.revision, ava.id, childAnswers));
    expect(current.returns[0]!.steps.personal).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    const line = (id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id)?.value;
    // $58,000 less $23,625: $34,375, the Tax Table's head of household row ($3,785); one child tax credit of $2,200.
    expect([line("F1040.15"), line("F1040.16"), line("F1040.19"), line("F1040.24")]).toEqual(["34375", "3785", "2200", "1585"]);
  });

  it("puts a dependant on the spouse's return when a couple filing separately says so", async () => {
    const { sam, ava, year } = await family(true);
    const current = await json<TaxYear>(save(year.revision, ava.id, { ...childAnswers, claimedBy: "spouse" }));
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.input.family.dependants[0]!.claimedBy).toBe(sam!.id);
    await json<TaxYear>(save(current.revision, ava.id, { claimedBy: "self" }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.input.family.dependants[0]!.claimedBy).toBeUndefined();
  });
});

describe("the earned income credit", () => {
  it("is worked out for a low income, once the filer's SSN is answered", async () => {
    const rae = await addPerson("Rae Lopez", "self", "1995-04-04");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [rae.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: rae.id, province: "FL", residentAllYear: true }] } }),
    );
    year = await json<TaxYear>(
      server.call("POST", "/api/years/2025/slips", {
        body: { revision: year.revision, personId: rae.id, type: "W2", issuer: "Corner Market", boxes: { 1: "9000", 2: "0", 4: "558", 5: "9000", 6: "130.50" } },
      }),
      201,
    );
    const answers = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" };
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: rae.id, answers } }));
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    // The credit needs a valid SSN: asked before the credit is worked out.
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual(["hasValidSSN"]);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: rae.id, answers: { hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false } } }));
    // Then, last, whether she could be someone else's qualifying child (Step 4, question 5; SUG-8925 §B2.3).
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual(["qualifyingChildOfOther"]);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: rae.id, answers: { qualifyingChildOfOther: "no" } } }));
    // Once the credit is claimed, whether the IRS disallowed it before (Form 8862; SUG-8979).
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual(["priorDisallowedEic"]);
    await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: rae.id, answers: { priorDisallowedEic: false } } }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    const line = (id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id)?.value;
    // $9,000 of earned income without a qualifying child: the largest credit, $649.
    expect([line("F1040.27a"), line("F1040.34")]).toEqual(["649", "649"]);
  });

  it("asks a couple filing separately whether they lived apart, only with a qualifying child", async () => {
    const max = await addPerson("Max Ford", "self", "1992-10-10");
    const liv = await addPerson("Liv Ford", "spouse", "1993-11-11");
    const kit = await addPerson("Kit Ford", "child", "2021-06-06");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [max.id, liv.id, kit.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", {
        body: { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [max, liv].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })) },
      }),
    );
    year = await json<TaxYear>(
      server.call("POST", "/api/years/2025/slips", {
        body: { revision: year.revision, personId: max.id, type: "W2", issuer: "Garage", boxes: { 1: "20000", 2: "400", 4: "1240", 5: "20000", 6: "290" } },
      }),
      201,
    );
    const questions = async () => (await json<Estimate>(server.call("GET", "/api/years/2025/estimate"))).result.people[0]!.questions;
    expect(await questions()).not.toContain("livedApartLastSixMonths");
    await json<TaxYear>(
      server.call("PUT", "/api/years/2025/answers", {
        body: { revision: year.revision, personId: kit.id, answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, filedJointReturn: false, releasedToOther: false } },
      }),
    );
    expect(await questions()).toContain("livedApartLastSixMonths");
  });
});

describe("the US contract in GET /api/catalog", () => {
  it("describes each route as it serves a US year", async () => {
    const { endpoints } = await json<ApiCatalog>(server.call("GET", "/api/catalog"));
    const summary = (method: string, path: string) => endpoints.find((each) => each.method === method && each.path === path)?.summary ?? "";
    expect(summary("POST", "/api/years")).toMatch(/each country.*2025-ca and 2025-us/s);
    expect(summary("GET", "/api/years/{year}")).toMatch(/filingStatus/);
    expect(summary("PUT", "/api/years/{year}/personal-info")).toMatch(/filingStatus.*state/s);
    expect(summary("PUT", "/api/years/{year}/answers")).toMatch(/dependant/);
    expect(summary("POST", "/api/years/{year}/slips")).toMatch(/W2/);
    expect(summary("GET", "/api/years/{year}/returns/{personId}/forms")).toMatch(/IRS.*ftb\.ca\.gov.*tax\.ny\.gov/s);
  });
});

describe("a US form with a code box", () => {
  it("keeps a code the box can hold, and refuses another, or an amount, there", async () => {
    const alex = await addPerson("Alex Rivera", "self");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } }), 201);
    const add = (boxes: Record<string, string>) => server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: alex.id, type: "B", issuer: "Broker", boxes } });
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(add({ CAT: "Z", "1D": "100", "1E": "50" }), 400);
    expect(refused.error.issues).toEqual([{ path: "boxes.CAT", message: "One of A, B, D, E" }]);
    const amount = await json<{ error: { issues: { path: string; message: string }[] } }>(add({ CAT: "A", "1D": "D" }), 400);
    expect(amount.error.issues).toEqual([{ path: "boxes.1D", message: "Enter an amount like 1234.56" }]);
    // A code's characters, or more than nine digits, in an amount box: refused like any other wrong amount, not a 500.
    for (const wrong of ["12AB", "1234567890"]) {
      const refusal = await json<{ error: { issues: { path: string; message: string }[] } }>(add({ CAT: "A", "1D": wrong }), 400);
      expect(refusal.error.issues).toEqual([{ path: "boxes.1D", message: "Enter an amount like 1234.56" }]);
    }
    year = await json<TaxYear>(add({ CAT: "A", "1D": "100.50", "1E": "50" }), 201);
    const { slips } = await json<SlipList>(server.call("GET", "/api/years/2025/slips"));
    expect(slips[0]!.boxes).toEqual({ CAT: "A", "1D": "100.5", "1E": "50" });
  });
});

describe("hints on a US year", () => {
  it("tells a couple filing separately what filing jointly saves, as the year filed jointly works out", async () => {
    const alex = await addPerson("Alex Rivera", "self", "1985-02-02");
    const sam = await addPerson("Sam Rivera", "spouse", "1986-06-06");
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id, sam.id] } }), 201);
    const facts = (filingStatus: "joint" | "separate") => ({
      revision: year.revision,
      maritalStatus: "married",
      filingStatus,
      adults: [alex, sam].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })),
    });
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/personal-info", { body: facts("separate") }));
    const none = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", spouseItemizes: false };
    for (const [person, wages, withheld] of [[alex, "140000", "24000"], [sam, "20000", "1500"]] as const) {
      year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: person.id, type: "W2", issuer: "Acme", boxes: { 1: wages, 2: withheld } } }), 201);
      year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: person.id, answers: none } }));
    }
    const net = async () => {
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
      return estimate.result.people.reduce((total, person) => {
        const value = (id: string) => Number(person.lines.find((line) => line.id === id)?.value ?? 0);
        return total + value("F1040.34") - value("F1040.37");
      }, 0);
    };
    const separately = await net();
    const { hints } = await json<{ hints: { id: string; personId: string; kind: string; effect: string | null; state: string }[] }>(server.call("GET", "/api/years/2025/hints"));
    const joint = hints.filter((hint) => hint.id === "fileJointly");
    expect(joint).toHaveLength(1);
    expect(joint[0]).toMatchObject({ personId: alex.id, kind: "info", state: "open" });
    // It is only something to know: the filing status is changed on Personal info.
    const refused = await json<{ error: { message: string } }>(server.call("POST", "/api/years/2025/hints/fileJointly", { body: { revision: year.revision, personId: alex.id, decision: "accept" } }), 400);
    expect(refused.error.message).toBe("Only a saving can be accepted");
    // Filed jointly for real, the two of them get what the hint said.
    year = await json<TaxYear>(server.call("GET", "/api/years/2025"));
    await json<TaxYear>(server.call("PUT", "/api/years/2025/personal-info", { body: facts("joint") }));
    expect((await net()) - separately).toBe(Number(joint[0]!.effect));
  });
});

import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { goldenCase } from "../support/golden.ts";

// Kansas's 2026 Form K-40 through the API (SUG-12278, SUG-12598, SUG-12743): golden cases entered as a person would, worked
// out as each case says, the questions of Kansas's filing requirement asked and stored, and printed on the Kansas Department of Revenue's own forms: Form K-40's two pages, Schedule S's page 1
// when line 2 isn't 0 (its page 2 never), Kansas Schedule A when the K-40 itemizes; a refusal keeps the return from
// printing. The PDFs are stand-ins with KDOR's page counts, each page saying which it is: the official PDFs are never
// committed.

let server: TestServer;
afterEach(() => server.close());

/** A blank PDF of `count` pages, each saying which form and page it is ("K40 page 2") at its top. */
async function numbered(form: string, count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= count; page += 1) doc.addPage([612, 792]).drawText(`${form} page ${page}`, { x: 300, y: 780, size: 6, font });
  return doc.save();
}

/** KDOR's three 2026 forms, as stand-ins with their page counts; no other form is listed for 2026. */
const kansasForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    if (url === "https://www.ksrevenue.gov/pdf/k-4026.pdf") return numbered("K40", 2);
    if (url === "https://www.ksrevenue.gov/pdf/schs26.pdf") return numbered("SchS", 2);
    if (url === "https://www.ksrevenue.gov/pdf/scha26.pdf") return numbered("SchA", 1);
    throw new Error(`Only Kansas's 2026 forms are listed: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: kansasForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const goldenOf = (name: string) => goldenCase(`us-2026/${name}`) as Golden;

/** A golden case's people, answers and slips, entered through the API, with the slips confirmed. */
async function enter(golden: Golden, change: (input: EngineInput, answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const input = structuredClone(golden.input);
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(input.answers);
  for (const each of input.family.dependants ?? []) answers[each.id] = structuredClone(each.answers ?? {});
  change(input, answers);
  const ids: Record<string, string> = {};
  for (const each of input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  for (const each of input.family.dependants ?? []) {
    const child = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201);
    ids[each.id] = child.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  const couple = input.family.maritalStatus === "married";
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: input.family.maritalStatus,
        ...(couple ? { filingStatus: input.family.filingStatus } : {}),
        adults: input.people.map((each) => ({ personId: ids[each.id], province: each.province, residentAllYear: true })),
      },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

/** The return's printed PDF, page by page. */
async function printed(personId: string): Promise<PageText[][]> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/pdf");
  return textsOf(new Uint8Array(await response.arrayBuffer()));
}

/** Each printed page's form and source page ("K40 page 1"), or "worksheet" for one of Taxi's own. */
const sources = (pages: PageText[][]) => pages.map((texts) => texts.find((text) => /^(K40|SchS|SchA) page \d$/.test(text.text))?.text ?? "worksheet");

/** Kansas's own pages of the return's PDF, from Form K-40's first: the IRS's 2026 forms the return uses print before them
 * (SUG-8864). */
async function kansasPages(personId: string): Promise<PageText[][]> {
  const all = await printed(personId);
  const first = sources(all).indexOf("K40 page 1");
  expect(first, "Form K-40 is printed").toBeGreaterThanOrEqual(0);
  return all.slice(first);
}

/** The texts written on a page at about a baseline, left to right. */
const onLine = (texts: PageText[], y: number) => texts.filter((text) => Math.abs(text.y - y) < 1.5).sort((a, b) => a.x - b.x).map((text) => text.text);

/**
 * ks-joint-children (a couple filing jointly with $120,000 of wages and three children) itemizing for Kansas, with
 * $3,000 of 529 contributions: Kansas Schedule A takes $9,000 of real estate taxes, $18,000 of mortgage interest and
 * $4,000 of gifts ($31,000, over the $8,240 standard deduction), and line 2 is -$3,000.
 */
function itemizingFamily(input: EngineInput, answers: Record<string, Record<string, string | boolean>>) {
  input.slips.push({ id: "p1-m1098-0", person: "p1", type: "F1098", issuer: "Home Lender", boxes: { "1": "18000", "2": "500000" } });
  answers.p1 = {
    ...answers.p1,
    ...{ hasItemized: true, itemizedNotTaken: "no", itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "9000", itemPersonalPropertyTax: "0" },
    ...{ itemMortgageOther: "0", itemCashGifts: "4000", cashGiftsNot12f: "no", itemNoncashGifts: "0", mortgageQualifies: "yes" },
    ...{ mortgageSharedBorrower: "no", mortgageOverValue: "no", ks529: "3000" },
  };
}

describe("a 2026 Form K-40 through the API", () => {
  it("is worked out for a couple filing jointly with dependants, itemizing for Kansas, stored, and printed with Schedule S and Schedule A", async () => {
    const { ids, year } = await enter(goldenOf("ks-joint-children"), itemizingFamily);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    // Line 3: $120,000 less $3,000; line 7: $117,000 less $31,000 and the $25,280 of exemptions, $60,720. The table's row
    // $60,701 to $60,750, middle $60,725.50: $2,392 + 5.58% of $14,725.50 = $3,213.68. Withheld $5,400 and estimated
    // payments of $1,000: a refund of $3,186.
    expect([lines["K40.3"], lines["K40.7"], lines["K40.8"], lines["K40.18"], lines["K40.27"], lines["K40.43"], lines["K40.32"]]).toEqual([
      "117000", "60720", "3214", "3214", "6400", "3186", "0",
    ]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("K40"))).toEqual([]);
    // What is stored: the answers Kansas asked, read back with the estimate's input.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ ks529: "3000", ksEstimatedPayments: "1000", ksOtherAdditions: false });
    expect(self.questions).toEqual(expect.arrayContaining(["ks529", "ksEstimatedPayments", "ksOtherAdditions", "ksOtherCredits"]));

    const all = await printed(ids.p1!);
    expect(sources(all).filter((each) => each !== "worksheet")).toEqual(["K40 page 1", "K40 page 2", "SchS page 1", "SchA page 1"]);
    // The IRS's 2026 forms the return uses print first, on blank stand-ins (test/support/irs-2026.ts, SUG-8864), from
    // Form 1040: Kansas's pages come after them.
    const first = sources(all).indexOf("K40 page 1");
    expect(first).toBeGreaterThanOrEqual(2);
    const pages = all.slice(first);
    const [page1, page2, scheduleS, scheduleA] = pages;
    // Page 1: the names in capitals, the joint exemption's box marked with its "2" and $18,320, three dependants and $6,960, the totals.
    expect(onLine(page1!, 669)).toEqual(["CHRIS", "PATEL"]);
    expect(onLine(page1!, 426.1)).toEqual(["X", "2", "18,320"]);
    expect(onLine(page1!, 350.1)).toEqual(["3", "6,960"]);
    expect(onLine(page1!, 214.2)).toEqual(["5", "25,280"]);
    expect(page1!.map((text) => text.text)).toEqual(expect.arrayContaining(["ASHA PATEL", "DEV PATEL", "MIRA PATEL", "CHILD"]));
    // Page 2, whole dollars before the printed "00": line 2 without a sign (its minus box shaded), lines 3, 7 and 43.
    expect(onLine(page2!, 732.3)).toEqual(["120,000"]);
    expect(onLine(page2!, 718.4)).toEqual(["3,000"]);
    expect(onLine(page2!, 703.8)).toEqual(["117,000"]);
    expect(onLine(page2!, 648.5)).toEqual(["60,720"]);
    expect(onLine(page2!, 121.6)).toEqual(["3,186"]);
    // Schedule S: line A16's $3,000 and line A27, unsigned; Kansas Schedule A's total.
    expect(onLine(scheduleS!, 272.2)).toEqual(["3,000"]);
    expect(onLine(scheduleS!, 68.3)).toEqual(["3,000"]);
    expect(onLine(scheduleA!, 133.4)).toEqual(["31,000"]);
    // The worksheet names no Kansas form as not out, and ends Kansas's mailing with the caution.
    const worksheet = pages.slice(4).map((page) => page.map((text) => text.text).join(" ")).join(" ");
    expect(worksheet).toContain("Form K-40, Kansas Individual Income Tax");
    expect(worksheet).not.toContain("Kansas Department of Revenue: Form K-40");
  }, 30_000);

  it("isn't printed when it is refused: another Kansas credit", async () => {
    const { ids, year } = await enter(goldenOf("ks-joint-children"), (_input, answers) => {
      answers.p2!.ksOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    // The spouse's Yes refuses the joint return, said once on it.
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled.filter((text) => text.startsWith("Taxi works out Kansas's credit for child and dependent care expenses and its earned income tax credit only"))).toHaveLength(1);
    expect(self.lines.find((line) => line.id === "K40.32")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Taxi works out Kansas's credit for child and dependent care expenses and its earned income tax credit only");
  });

  it("asks whether the social security number was issued during the year where a credit would be over 0, and prints the credits", async () => {
    // ks-hoh-care: a head of household with day care and the federal earned income credit, the number had all year.
    const { ids, year } = await enter(goldenOf("ks-hoh-care"));
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    let self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.questions).toContain("ksSsnIssuedInYear");
    expect(self.unhandled).toEqual([]);
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ ksSsnIssuedInYear: false });
    const valueOf = (id: string) => self.lines.find((line) => line.id === id)?.value;
    expect(["K40.18", "K40.27", "K40.43"].map(valueOf)).toEqual(["172", "1250", "1078"]);
    // Page 2: line 14's care credit and line 17's earned income tax credit, before the printed "00".
    const pages = await kansasPages(ids.p1!);
    expect(onLine(pages[1]!, 546.6)).toEqual(["555"]);
    expect(onLine(pages[1]!, 505.7)).toEqual(["314"]);
    // Issued during 2026: no Kansas credit, and the return still prints.
    await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: (await json<TaxYear>(server.call("GET", "/api/years/2026-us"))).revision, personId: ids.p1, answers: { ksSsnIssuedInYear: true } } }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ ksSsnIssuedInYear: true });
    expect(["K40.18", "K40.27", "K40.43"].map(valueOf)).toEqual(["1041", "1250", "209"]);
    expect(self.unhandled).toEqual([]);
    await printed(ids.p1!);
  }, 30_000);

  it("is worked out and printed with the exemptions for a disabled veteran and a stillborn child, the counts on page 1", async () => {
    // ks-disabled-veteran-stillbirth: a couple filing jointly, the spouse a disabled veteran, a certificate of stillbirth in 2026.
    const { ids } = await enter(goldenOf("ks-disabled-veteran-stillbirth"));
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const spouse = estimate.result.people.find((each) => each.personId === ids.p2)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    // $18,320 + $2,320 + $2,320 of exemptions: taxable income $120,000 - $8,240 - $22,960 = $88,800, its table row's tax
    // $4,779; $5,400 withheld, a refund of $621.
    expect([lines["K40.7"], lines["K40.8"], lines["K40.43"]]).toEqual(["88800", "4779", "621"]);
    // Each spouse is asked about themselves; the certificates once, of the person preparing. Only the answers are stored.
    expect(self.questions).toEqual(expect.arrayContaining(["ksDisabledVeteran", "ksStillbirths"]));
    expect(spouse.questions).toContain("ksDisabledVeteran");
    expect(spouse.questions).not.toContain("ksStillbirths");
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ ksDisabledVeteran: false, ksStillbirths: "1" });
    expect(estimate.input.answers[ids.p2!]).toMatchObject({ ksDisabledVeteran: true });
    const [page1] = await kansasPages(ids.p1!);
    // Page 1: the stillborn child's line and the disabled veterans', each a count of 1 and $2,320, and the totals.
    expect(onLine(page1!, 270.2)).toEqual(["1", "2,320"]);
    expect(onLine(page1!, 240.5)).toEqual(["1", "2,320"]);
    expect(onLine(page1!, 214.2)).toEqual(["4", "22,960"]);
  }, 30_000);

  it("prints line 8 as $0 where Kansas doesn't require the return, after asking Chart C's other tests and the home sale, and refunds the withholding", async () => {
    // ks-not-required-no-tax (SUG-12466's case): $12,000 of wages and $1,500 of KPERS contributions, the form's arithmetic
    // $38 of tax. Entered without the two answers, each is asked in turn, and the lines wait for it.
    const { ids, year } = await enter(goldenOf("ks-not-required-no-tax"), (_input, answers) => {
      delete answers.p1!.ksFederalOtherTest;
      delete answers.p1!.ksExcludedHomeSale;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const selfOf = async () => {
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
      return { estimate, self: estimate.result.people.find((each) => each.personId === ids.p1)! };
    };
    const answer = async (answers: Record<string, boolean>) =>
      json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: (await json<TaxYear>(server.call("GET", "/api/years/2026-us"))).revision, personId: ids.p1, answers } }));
    let { self } = await selfOf();
    expect(self.missing.map((each) => each.question)).toContain("ksFederalOtherTest");
    expect(self.questions).not.toContain("ksExcludedHomeSale");
    expect(self.lines.find((line) => line.id === "K40.8")!.value).toBeNull();
    await answer({ ksFederalOtherTest: false });
    ({ self } = await selfOf());
    expect(self.missing.map((each) => each.question)).toContain("ksExcludedHomeSale");
    const done = await answer({ ksExcludedHomeSale: false });
    expect(done.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    let estimate: Estimate;
    ({ estimate, self } = await selfOf());
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ ksFederalOtherTest: false, ksExcludedHomeSale: false });
    const valueOf = (id: string) => self.lines.find((line) => line.id === id)?.value;
    expect(["K40.7", "K40.8", "K40.18", "K40.27", "K40.43", "K40.32"].map(valueOf)).toEqual(["735", "0", "0", "360", "360", "0"]);
    expect(self.unhandled).toEqual([]);
    // Printed, with the worksheet's note citing K.S.A. 79-3220(a)(1).
    const pages = await kansasPages(ids.p1!);
    expect(sources(pages).slice(0, 2)).toEqual(["K40 page 1", "K40 page 2"]);
    const worksheetText = pages.filter((_, index) => sources(pages)[index] === "worksheet").flat().map((text) => text.text).join(" ").replace(/\s+/g, " ");
    expect(worksheetText).toContain("isn't liable for any Kansas tax (K.S.A. 79-3220(a)(1)), so line 8 is $0 although line 7 shows taxable income");
    // A Yes to the home sale: Taxi can't tell, so the return isn't printed.
    await answer({ ksExcludedHomeSale: true });
    ({ self } = await selfOf());
    expect(self.unhandled).toEqual([
      "Whether a federal return is required, and with it whether Kansas requires your Form K-40 and whether you owe Kansas tax (K.S.A. 79-3220(a)(1)), counts the gain on the sale of your main home even when you exclude it, so Taxi can't tell: Taxi doesn't prepare this Kansas return yet",
    ]);
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.message).toContain("counts the gain on the sale of your main home even when you exclude it");
  }, 30_000);

  it("asks a couple filing jointly whether they lived apart at the end of the year, and a Yes works out the tax", async () => {
    // ks-joint-apart-no: $25,000 of wages and $2,000 of KPERS contributions, under $26,560 and Chart A's $32,200.
    const { ids } = await enter(goldenOf("ks-joint-apart-no"), (_input, answers) => {
      for (const id of ["ksJointApartAtYearEnd", "ksFederalOtherTest", "ksExcludedHomeSale"]) delete answers.p1![id];
    });
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    let self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.missing.map((each) => each.question)).toContain("ksJointApartAtYearEnd");
    expect(self.questions).not.toContain("ksFederalOtherTest");
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.questions).not.toContain("ksJointApartAtYearEnd");
    await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: (await json<TaxYear>(server.call("GET", "/api/years/2026-us"))).revision, personId: ids.p1, answers: { ksJointApartAtYearEnd: true } } }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ ksJointApartAtYearEnd: true });
    // Required (Chart A's note ***): line 8 $22, which the earned income tax credit takes, its $1 left refunded with the $750
    // withheld (line 27): $751 back. Nothing more is asked.
    expect(self.missing).toEqual([]);
    expect(self.questions).not.toContain("ksFederalOtherTest");
    expect(["K40.8", "K40.18", "K40.27", "K40.43"].map((id) => self.lines.find((line) => line.id === id)?.value)).toEqual(["22", "0", "751", "751"]);
    await printed(ids.p1!);
  }, 30_000);

  it("isn't printed on a Form K-40 that isn't the PDF its layout was measured on, naming the Kansas Department of Revenue and ksrevenue.gov", async () => {
    server.close();
    // The stand-ins, checked against the SHA-256 that pins KDOR's own PDFs.
    server = await startServer({ now: () => 1_798_761_600_000, forms: { ...kansasForms, checkHash: true } });
    await keepIrsForms2026(server.db);
    const { ids } = await enter(goldenOf("ks-single"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Kansas Department of Revenue has changed Form K-40, Kansas Individual Income Tax on ksrevenue\.gov since this app measured it/);
  });
});

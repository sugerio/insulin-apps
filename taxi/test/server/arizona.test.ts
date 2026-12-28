import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { textsOf, type PageText } from "../support/pdf.ts";

// Arizona's 2026 Form 140 through the API (SUG-6859): golden cases entered as a person would, worked out as each case
// says, and printed on Form 140's own pages (A4: pages 1 and 2, pages 3 and 4 together if completed, page 6 if
// completed, page 5 never), Arizona Schedule A when Arizona itemizes; a refusal keeps the return from printing. The
// PDFs are stand-ins with ADOR's page counts, each page saying which it is: the official PDFs are never committed.

let server: TestServer;
afterEach(() => server.close());

/** A blank PDF of `count` pages, each saying which it is ("Source page 3") at its top. */
async function numbered(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= count; page += 1) doc.addPage([612, 792]).drawText(`Source page ${page}`, { x: 300, y: 780, size: 6, font });
  return doc.save();
}

/** ADOR's two 2026 forms, as stand-ins with their page counts; no other form is listed for 2026. */
const arizonaForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    if (url.endsWith("/FORMS_INDIVIDUAL_2026_140_f.pdf")) return numbered(6);
    if (url.endsWith("/FORMS_INDIVIDUAL_2026_140SCHA_f.pdf")) return numbered(2);
    throw new Error(`Only Arizona's 2026 forms are listed: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: arizonaForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const goldenOf = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as Golden;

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
  const pages = await textsOf(new Uint8Array(await response.arrayBuffer()));
  // The IRS's 2026 forms print first, on blank stand-ins (test/support/irs-2026.ts), from Form 1040: Arizona's pages
  // come after them.
  const first = pages.findIndex((texts) => texts.some((text) => text.text.startsWith("Source page")));
  expect(first).toBeGreaterThanOrEqual(2);
  return pages.slice(first);
}

/** Each printed page's form and source page ("140 p1", "SchA p1"), or "worksheet" for one of Taxi's own. */
function sources(pages: PageText[][]): string[] {
  let form = "140";
  return pages.map((texts) => {
    const source = texts.find((text) => text.text.startsWith("Source page"))?.text.replace("Source page ", "");
    if (!source) return "worksheet";
    if (source === "1" && pages.indexOf(texts) > 0) form = "SchA";
    return `${form} p${source}`;
  });
}

/** The texts written on a page at about a baseline, left to right. */
const onLine = (texts: PageText[], y: number) => texts.filter((text) => Math.abs(text.y - y) < 1.5).sort((a, b) => a.x - b.x).map((text) => text.text);

describe("a 2026 Form 140 through the API", () => {
  it("is worked out for a couple filing jointly with three children as the golden case says, stored, and printed on pages 1 and 2", async () => {
    const golden = goldenOf("az-joint-children-529");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["AZ140.12", "AZ140.42", "AZ140.43", "AZ140.45", "AZ140.46", "AZ140.49", "AZ140.52", "AZ140.59", "AZ140.79", "AZ140.80"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("AZ"))).toEqual([]);
    // What is stored: the answers Arizona asked, read back with the estimate's input.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ az529: "5500", azAble: "600", azOtherAdditions: false });
    expect(self.questions).toEqual(expect.arrayContaining(["az529", "azAble", "azOtherAdditions"]));

    const pages = await printed(ids.p1!);
    expect(sources(pages).filter((each) => each !== "worksheet")).toEqual(["140 p1", "140 p2"]);
    const [page1, page2] = pages;
    // Line 12 in whole dollars, the form's "00" printed; lines 20 to 23 as zeros; the numbers in boxes 10a and 10b.
    expect(onLine(page1!, 332.9)).toEqual(["120,000"]);
    expect(onLine(page1!, 236).slice(-1)).toEqual(["0"]);
    expect(page1!.map((text) => text.text)).toEqual(expect.arrayContaining(["Chris", "Patel", "Riya", "Asha", "Dev", "Mira", "Child", "12"]));
    // Page 2: the dependent tax credit and the refund.
    expect(page2!.map((text) => text.text)).toEqual(expect.arrayContaining(["275", "482"]));
  });

  it("prints page 3 and page 4 together for the charitable increase, and page 6 for the seniors' deduction", async () => {
    const charity = await enter(goldenOf("az-charity-joint"));
    const together = await printed(charity.ids.p1!);
    expect(sources(together).filter((each) => each !== "worksheet")).toEqual(["140 p1", "140 p2", "140 p3", "140 p4"]);
    // Each page after the first carries "Your Name (as shown on page 1)", page 4 too, though only page 3 has the
    // charitable increase (the e2e's T03 at 01b984e7).
    expect(together.slice(1, 4).map((page) => page.some((text) => text.text === "Kai Moreno and Lee Moreno"))).toEqual([true, true, true]);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: arizonaForms });
    await keepIrsForms2026(server.db);
    const retirees = await enter(goldenOf("az-retirees-joint"));
    const pages = await printed(retirees.ids.p1!);
    expect(sources(pages).filter((each) => each !== "worksheet")).toEqual(["140 p1", "140 p2", "140 p6"]);
    // Line V and the total, line Z, which has no field of its own on ADOR's PDF.
    expect(onLine(pages[2]!, 156 + 3.3)).toContain("12,000");
    expect(onLine(pages[2]!, 74.2)).toContain("12,000");
  });

  it("prints page 4, Part 1, with page 3, for a fourth dependent, and Arizona Schedule A when Arizona itemizes", async () => {
    const four = await enter(goldenOf("az-joint-children-529"), (input, answers) => {
      input.family.dependants!.push({ ...structuredClone(input.family.dependants![0]!), id: "d4", name: "Noor Patel", birthDate: "2019-09-09" });
      answers.d4 = structuredClone(input.family.dependants![0]!.answers ?? {});
    });
    const pages = await printed(four.ids.p1!);
    expect(sources(pages).filter((each) => each !== "worksheet")).toEqual(["140 p1", "140 p2", "140 p3", "140 p4"]);
    // Three dependents on page 1 (lines 10c to 10e), the fourth on page 4 (line 10f), and the box for more space.
    const names = (page: PageText[]) => ["Asha", "Dev", "Mira", "Noor"].filter((name) => page.some((text) => text.text === name));
    expect([names(pages[0]!).length, names(pages[3]!).length]).toEqual([3, 1]);
    // Page 3 prints with page 4, so it carries the names too (the e2e's T03 at 01b984e7, its mirror case E12).
    expect(pages.slice(1, 4).map((page) => page.some((text) => text.text === "Chris Patel and Riya Patel"))).toEqual([true, true, true]);
    // The worksheet names no Arizona form as not out: Form 140 is printed before it.
    const worksheet = pages.slice(4).map((page) => page.map((text) => text.text).join(" ")).join(" ");
    // The IRS's 2026 forms the return uses are out too, and print first (SUG-8864): every form of the return is out.
    expect(worksheet).not.toContain("Not ready to file yet");
    expect(worksheet).toContain(
      "filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents; Form 140, Arizona Resident Personal Income Tax Return.",
    );
    expect(worksheet).not.toContain("Arizona Department of Revenue: Form 140");
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: arizonaForms });
    await keepIrsForms2026(server.db);
    const itemized = await enter(goldenOf("az-itemized-joint"));
    const sheets = await printed(itemized.ids.p1!);
    expect(sources(sheets).filter((each) => each !== "worksheet")).toEqual(["140 p1", "140 p2", "SchA p1"]);
    // Line 18, on the line code ADOR prints (its field isn't set to the right).
    expect(onLine(sheets[2]!, 153)).toContain("43,150");
  });

  it("isn't printed when it is refused: another Arizona subtraction", async () => {
    const { ids, year } = await enter(goldenOf("az-joint-children-529"), (_input, answers) => {
      answers.p1!.azOtherSubtractions = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toContain(
      "Other Arizona subtractions (Form 140 lines 25 to 27, 31 and 33, or page 6), such as adoption expenses, long-term care insurance premiums, or wages of an enrolled tribal member earned on their reservation, aren't worked out by Taxi",
    );
    expect(self.lines.find((line) => line.id === "AZ140.80")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Other Arizona subtractions");
  });

  it("isn't printed on a Form 140 that isn't the PDF its layout was measured on, naming the Arizona Department of Revenue and azdor.gov", async () => {
    server.close();
    // The stand-ins, checked against the SHA-256 that pins ADOR's own PDFs.
    server = await startServer({ now: () => 1_798_761_600_000, forms: { ...arizonaForms, checkHash: true } });
    await keepIrsForms2026(server.db);
    const { ids } = await enter(goldenOf("az-joint-children-529"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Arizona Department of Revenue has changed Form 140, Arizona Resident Personal Income Tax Return on azdor\.gov since this app measured it/);
  });
});

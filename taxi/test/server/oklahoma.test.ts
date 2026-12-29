import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { textsOf, type PageText } from "../support/pdf.ts";

// Oklahoma's 2026 Form 511 through the API (SUG-11010): golden cases entered as a person would, worked out as each case
// says, and printed on the Oklahoma Tax Commission's own forms (§9): Form 511's pages 1 to 3, each of pages 4 to 8 only
// when completed, Form 511-EIC's two pages with an earned income credit and Form 538-S's two with a sales tax relief
// credit; written as §9.1 asks (K1 to K7: a minus sign, no commas, whole dollars, no zeros, capitals, an X in the boxes
// and numbers in the exemption boxes); a refusal keeps the return from printing. The PDFs are stand-ins with OTC's page
// counts, each page saying which it is: the official PDFs are never committed.

let server: TestServer;
afterEach(() => server.close());

/** A blank PDF of `count` pages, each saying which form and page it is ("Source 511 page 3") at its top. */
async function numbered(form: string, count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= count; page += 1) doc.addPage([612, 792]).drawText(`Source ${form} page ${page}`, { x: 300, y: 780, size: 6, font });
  return doc.save();
}

/** OTC's three 2026 forms, as stand-ins with their page counts: Form 511 has 8, Form 511-EIC 10, Form 538-S 3. */
const oklahomaForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    if (url.endsWith("/current/511.pdf")) return numbered("511", 8);
    if (url.endsWith("/current/511-EIC.pdf")) return numbered("511-EIC", 10);
    if (url.endsWith("/current/538-S.pdf")) return numbered("538-S", 3);
    throw new Error(`Only Oklahoma's 2026 forms are listed: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: oklahomaForms });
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
  return textsOf(new Uint8Array(await response.arrayBuffer()));
}

/** Each printed page's form and source page ("511 p1", "511-EIC p2"), or "worksheet" for one of Taxi's own. */
const sourceOf = (texts: PageText[]) => {
  const match = texts.map((text) => /^Source (\S+) page (\d+)$/.exec(text.text)).find(Boolean);
  return match ? `${match[1]} p${match[2]}` : "worksheet";
};
const sources = (pages: PageText[][]) => pages.map(sourceOf).filter((each) => each !== "worksheet");

// Where forms.yaml's fields are placed (form-layout.yaml), to read what is written at each.
const rules = rulesFor("us", 2026)!;
const placeOf = (form: string, key: string) => {
  const found = rules.forms.get(form)!.fields.find((field) => field.key === key) ?? rules.forms.get(form)!.dependants?.fields.find((field) => field.key === key);
  if (!found) throw new Error(`${form} has no field ${key}`);
  return found;
};
/** The printed page of a form's page, by the stand-in's label. */
const LABELS: Record<string, string> = { F511: "511", OK511EIC: "511-EIC", OK538S: "538-S" };
const pageOf = (pages: PageText[][], form: string, page: number) => pages.find((texts) => sourceOf(texts) === `${LABELS[form]} p${page}`)!;
/** What is written at a field: an amount or a count ends at its place, a name starts there. */
const at = (pages: PageText[][], form: string, key: string): string[] => {
  const place = placeOf(form, key);
  const texts = pageOf(pages, form, place.page).filter((text) => Math.abs(text.y - place.y) < 1);
  if (place.kind === "text" || place.kind === "choice") return texts.filter((text) => Math.abs(text.x - place.x) < 1).map((text) => text.text);
  return texts.filter((text) => text.x < place.x && text.x + text.width <= place.x + 1 && text.x + text.width >= place.x - 30).map((text) => text.text);
};
/** Whether a tick box has its X: centred on the box, as forms-pdf.ts draws it. */
const ticked = (pages: PageText[][], form: string, key: string) => {
  const place = placeOf(form, key);
  return pageOf(pages, form, place.page).some((text) => text.text === "X" && Math.abs(text.x + text.width / 2 - place.x) < 1 && Math.abs(text.y - (place.y - 9 * 0.36)) < 1);
};

describe("a 2026 Form 511 through the API", () => {
  it("is worked out for a couple filing jointly with one earner as the golden case says, stored, and printed with Forms 511-EIC and 538-S", async () => {
    const golden = goldenOf("ok-joint-eic-one-earner");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    // The result lines, and the credits of Forms 538-S and 511-EIC (Schedule 511-G) worked out again from what is stored.
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F511.1", "F511.7", "F511.13", "F511.14", "F511.20", "F511.33", "F511.38", "F511.42"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    const stored = new Evaluation(rules, estimate.input);
    for (const id of ["F511.25", "F511.28", "OKG.4", "OK538S.15"]) {
      expect(stored.line(ids.p1!, id).value?.toString(), id).toBe(golden.expected.p1![id]);
      expect(stored.line(ids.p1!, id).status, id).toBe("complete");
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // Form 511 is the person preparing's: the spouse's return has none of its lines.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => /^(OK|F511\.)/.test(line.id))).toEqual([]);
    // What is stored: the answers Oklahoma asked, read back with the estimate's input.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ okUseTax: "none", okHouseholdOtherIncome: "0", okSalesTaxBarred: false, okPriorEarnedIncome: "0", okOtherCredits: false });
    expect(self.questions).toEqual(expect.arrayContaining(["okUseTax", "okHouseholdOtherIncome", "okOtherCredits"]));

    const pages = await printed(ids.p1!);
    // Form 511's pages 1 to 3, page 6 (Schedule 511-F) and page 7 (Schedule 511-G), never pages 4, 5 and 8 with nothing
    // on them; Form 511-EIC's two pages, never its EIC Table; Form 538-S's two pages, never its instructions.
    expect(sources(pages)).toEqual(["511 p1", "511 p2", "511 p3", "511 p6", "511 p7", "511-EIC p1", "511-EIC p2", "538-S p1", "538-S p2"]);
    // Whole dollars with no commas (K2, K3); a zero left blank (K4).
    expect(at(pages, "F511", "1")).toEqual(["33500"]);
    expect(at(pages, "F511", "13")).toEqual(["17800"]);
    expect(at(pages, "F511", "2")).toEqual([]);
    expect(at(pages, "F511", "38")).toEqual(["652"]);
    const formPages = pages.filter((texts) => sourceOf(texts) !== "worksheet");
    expect(formPages.flat().filter((text) => /\d,\d/.test(text.text))).toEqual([]);
    // Names in capitals (K6), the spouse's on a joint return, and the dependent with their relationship.
    expect([at(pages, "F511", "firstName"), at(pages, "F511", "lastName"), at(pages, "F511", "spouseFirstName"), at(pages, "F511", "spouseLastName")]).toEqual([["SAM"], ["HART"], ["ANA"], ["HART"]]);
    expect([at(pages, "F511", "firstName@1"), at(pages, "F511", "lastName@1"), at(pages, "F511", "relationship@1")]).toEqual([["IVY"], ["HART"], ["CHILD"]]);
    expect(formPages.flat().map((text) => text.text)).not.toContain("Sam");
    // An X in the filing status box and none in the others; the exemptions as numbers in their boxes (K7).
    expect(["single", "joint", "separate", "hoh", "qss"].filter((key) => ticked(pages, "F511", key))).toEqual(["joint"]);
    expect(["regularYou", "regularSpouse", "totalYou", "totalSpouse", "dependents", "exemptions", "exemptions11"].map((key) => at(pages, "F511", key))).toEqual([["1"], ["1"], ["1"], ["1"], ["1"], ["3"], ["3"]]);
    expect(at(pages, "F511", "specialYou")).toEqual([]);
    expect(ticked(pages, "F511", "noUseTax")).toBe(true);
    // Schedules 511-F and 511-G on pages 6 and 7.
    expect([at(pages, "F511", "F3"), at(pages, "F511", "F7"), at(pages, "F511", "G1"), at(pages, "F511", "G4")]).toEqual([["1831"], ["92"], ["2256"], ["113"]]);
    // Form 511-EIC: line 15 under the limit, lines 15 and 17 not the same, and line 17 over its amount, so line 19 is
    // looked up and line 20 is the smaller of lines 16 and 19; the 2025 column is blank.
    expect([at(pages, "OK511EIC", "names"), at(pages, "OK511EIC", "names2")]).toEqual([["SAM HART AND ANA HART"], ["SAM HART AND ANA HART"]]);
    expect(["15", "16", "17", "19", "20", "p15", "p20"].map((key) => at(pages, "OK511EIC", key))).toEqual([["32000"], ["2496"], ["33500"], ["2256"], ["2256"], [], []]);
    expect(["15yes", "15no", "18yes", "18no", "19yes", "19no", "p15yes", "p15no"].filter((key) => ticked(pages, "OK511EIC", key))).toEqual(["15yes", "18no", "19no"]);
    // Form 538-S: a resident all year, the exemptions in boxes A to D and on line 15, and the credit.
    expect(ticked(pages, "OK538S", "resident")).toBe(true);
    expect(["A", "B", "C", "D", "1", "2", "14", "exemptions15", "15"].map((key) => at(pages, "OK538S", key))).toEqual([["1"], ["1"], ["1"], ["3"], ["32000"], ["1500"], ["33500"], ["3"], ["120"]]);
  });

  it("writes a negative amount with a minus sign: a dependent student's line 13", async () => {
    const { ids } = await enter(goldenOf("ok-dependent-student"));
    const pages = await printed(ids.p1!);
    expect(sources(pages)).toEqual(["511 p1", "511 p2", "511 p3"]);
    expect(at(pages, "F511", "13")).toEqual(["-3350"]);
    expect(at(pages, "F511", "9")).toEqual(["3000"]);
  });

  it("prints page 4 with Schedule 511-A's subtractions and page 5 with Schedule 511-D, each only when completed", async () => {
    const retirees = await enter(goldenOf("ok-retirees-joint"));
    const pages = await printed(retirees.ids.p1!);
    expect(sources(pages)).toEqual(["511 p1", "511 p2", "511 p3", "511 p4"]);
    expect(["A2", "A5", "A6", "A18", "A1"].map((key) => at(pages, "F511", key))).toEqual([["26400"], ["10000"], ["10000"], ["46400"], []]);
    expect(at(pages, "F511", "2")).toEqual(["46400"]);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: oklahomaForms });
    const itemized = await enter(goldenOf("ok-itemized-joint"));
    const sheets = await printed(itemized.ids.p1!);
    expect(sources(sheets)).toEqual(["511 p1", "511 p2", "511 p3", "511 p5"]);
    // Line 6 over $17,000: YES on line 7, then lines 9 and 10 (medical expenses 0, left blank) and line 11.
    expect(["D1", "D2", "D3", "D5", "D6", "D9", "D10", "D11"].map((key) => at(sheets, "F511", key))).toEqual([["44550"], ["12000"], ["32550"], ["4150"], ["28400"], [], ["4150"], ["21150"]]);
    expect([ticked(sheets, "F511", "D7yes"), ticked(sheets, "F511", "D7no")]).toEqual([true, false]);
    // The use tax from the table, so no X for none due.
    expect([at(sheets, "F511", "19"), ticked(sheets, "F511", "noUseTax")]).toEqual([["140"], false]);
  });

  it("isn't printed when it is refused: another Oklahoma credit", async () => {
    const { ids, year } = await enter(goldenOf("ok-single"), (_input, answers) => {
      answers.p1!.okOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const words = "Taxi works out Oklahoma's child care/child tax credit, earned income credit and sales tax relief credit only";
    expect(self.unhandled.some((each) => each.includes(words))).toBe(true);
    expect(self.lines.find((line) => line.id === "F511.42")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(words);
  });

  it("isn't printed on a Form 511 that isn't the PDF its layout was measured on, naming the Oklahoma Tax Commission and oklahoma.gov", async () => {
    server.close();
    // The stand-ins, checked against the SHA-256 that pins OTC's own PDFs.
    server = await startServer({ now: () => 1_798_761_600_000, forms: { ...oklahomaForms, checkHash: true } });
    const { ids } = await enter(goldenOf("ok-single"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Oklahoma Tax Commission has changed Form 511, Oklahoma Resident Income Tax Return on oklahoma\.gov since this app measured it/);
  });
});

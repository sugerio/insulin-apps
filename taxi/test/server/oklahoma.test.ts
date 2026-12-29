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
// when completed, and Form 511-EIC's two pages with an earned income credit; written as §9.1 asks (K1 to K7: a minus
// sign, no commas, whole dollars, no zeros, capitals, an X in the boxes and numbers in the exemption boxes); a refusal
// keeps the return from printing. Form 538-S can't print yet: until the questions of a disability and of what bars the
// sales tax relief credit (okDisabled, okSalesTaxBarred) are approved, every return with its credit is refused (R-OK10,
// interim), and so is one where a disability could give it (R-OK9). The PDFs are stand-ins with OTC's page counts, each
// page saying which it is: the official PDFs are never committed.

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

/** Each line of a golden case, worked out again from what is stored (the estimate's input), complete where it has a value. */
function expectGolden(input: EngineInput, personId: string, expected: Record<string, string | null>) {
  const stored = new Evaluation(rules, input);
  const actual = Object.fromEntries(Object.keys(expected).map((id) => [id, stored.line(personId, id).value?.toString() ?? null]));
  expect(actual).toEqual(expected);
  for (const [id, value] of Object.entries(expected)) if (value !== null) expect(stored.line(personId, id).status, id).toBe("complete");
}

// R-OK9 and R-OK10 (interim): until the questions of a disability and of what bars the sales tax relief credit are
// approved, a return the credit could reach is refused, so Form 538-S never prints yet.
const REFUSED_538S = "Oklahoma's sales tax relief credit (Form 538-S) isn't allowed if in 2026";
const REFUSED_DISABILITY = "allows household income up to $50,000 for someone with a physical disability";
// The federal refusal of a spouse's boxes on line 12d on a separate return (rules/us/2025/screening.yaml).
const SEPARATE_SPOUSE =
  "Filing separately, your spouse's boxes on Form 1040, line 12d (born before January 2, 1962, or blind) count when your spouse had no income, isn't filing a return and can't be claimed as a dependent, which this app doesn't work out yet";

describe("a 2026 Form 511 through the API", () => {
  it("is worked out for a head of household with a child as the golden case says, stored, and printed on pages 1 to 3 and 6", async () => {
    const golden = goldenOf("ok-child-credit-agi-100000");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([]);
    // The result lines, and every line of the case worked out again from what is stored.
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F511.1", "F511.7", "F511.13", "F511.14", "F511.20", "F511.33", "F511.42"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expectGolden(estimate.input, ids.p1!, golden.expected.p1!);
    // What is stored: the answers Oklahoma asked, read back with the estimate's input; none of the two not yet approved.
    const asked = Object.fromEntries(Object.entries(golden.input.answers.p1!).filter(([question]) => question.startsWith("ok")));
    expect(asked).toMatchObject({ okUseTax: "none", okHouseholdOtherIncome: "0", okOtherCredits: false });
    expect(estimate.input.answers[ids.p1!]).toMatchObject(asked);
    expect(estimate.input.answers[ids.p1!]).not.toHaveProperty("okSalesTaxBarred");
    expect(estimate.input.answers[ids.p1!]).not.toHaveProperty("okDisabled");
    // Form 538-S's household income isn't asked over its limits (a federal AGI of $100,000).
    expect(self.questions).toEqual(expect.arrayContaining(["okUseTax", "okOtherCredits", "ok529"]));
    expect(self.questions).not.toContain("okHouseholdOtherIncome");

    const pages = await printed(ids.p1!);
    // Form 511's pages 1 to 3 and page 6 (Schedule 511-F); no earned income credit and no sales tax relief credit, so
    // neither Form 511-EIC nor Form 538-S, and nothing on pages 4, 5, 7 and 8.
    expect(sources(pages)).toEqual(["511 p1", "511 p2", "511 p3", "511 p6"]);
    // Whole dollars with no commas (K2, K3); a zero left blank (K4).
    expect(at(pages, "F511", "1")).toEqual(["100000"]);
    expect(at(pages, "F511", "2")).toEqual([]);
    expect(["13", "14", "15", "18", "21", "39", "42"].map((key) => at(pages, "F511", key))).toEqual([["88650"], ["3561"], ["132"], ["3429"], ["3000"], ["429"], ["429"]]);
    const formPages = pages.filter((texts) => sourceOf(texts) !== "worksheet");
    expect(formPages.flat().filter((text) => /\d,\d/.test(text.text))).toEqual([]);
    // Names in capitals (K6), and the dependent with their relationship; no spouse's name.
    expect([at(pages, "F511", "firstName"), at(pages, "F511", "lastName"), at(pages, "F511", "spouseFirstName")]).toEqual([["ROSA"], ["VEGA"], []]);
    expect([at(pages, "F511", "firstName@1"), at(pages, "F511", "lastName@1"), at(pages, "F511", "relationship@1")]).toEqual([["LEO"], ["VEGA"], ["CHILD"]]);
    expect(formPages.flat().map((text) => text.text)).not.toContain("Rosa");
    // An X in the head of household box alone; the exemptions as numbers in their boxes (K7); line 19's box: no use tax.
    expect(["single", "joint", "separate", "hoh", "qss", "you65", "spouse65"].filter((key) => ticked(pages, "F511", key))).toEqual(["hoh"]);
    expect(["regularYou", "totalYou", "dependents", "exemptions", "exemptions11", "regularSpouse", "specialYou"].map((key) => at(pages, "F511", key))).toEqual([["1"], ["1"], ["1"], ["2"], ["2"], [], []]);
    expect([at(pages, "F511", "19"), ticked(pages, "F511", "noUseTax")]).toEqual([[], true]);
    // Schedule 511-F on page 6: 20% of the federal child care credit, 5% of the child tax credit, the larger.
    expect(["F1", "F2", "F3", "F4", "F5", "F7"].map((key) => at(pages, "F511", key))).toEqual([["660"], ["132"], ["2200"], ["110"], ["132"], ["132"]]);
  });

  it("prints Form 511-EIC without Form 538-S: three children and household income over $50,000", async () => {
    const { ids } = await enter(goldenOf("ok-eic-family"), (input, answers) => {
      input.family.dependants!.push({ ...structuredClone(input.family.dependants![0]!), id: "d3", name: "Kit Shaw", birthDate: "2018-06-06" });
      answers.d3 = structuredClone(input.family.dependants![0]!.answers ?? {});
      for (const slip of input.slips) for (const box of ["1", "3", "5", "16"]) slip.boxes[box] = "50500";
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([]);
    // The 2020 EIC Table, three children, the row $50,500 to $50,550: $6,660 less 21.06% of ($50,525 - $19,330), $90;
    // lines 15 and 17 the same, so line 20 is line 16; Schedule 511-G line 2, 5% of it, $4.50 rounded to $5.
    const stored = new Evaluation(rules, estimate.input);
    const value = (id: string) => stored.line(ids.p1!, id).value?.toString() ?? null;
    expect(["OKEIC.15", "OKEIC.16", "OKEIC.17", "OKEIC.19", "OKEIC.now", "OKEIC.20", "OKG.1", "OKG.2", "OKG.4", "F511.28", "OK538S.15", "F511.25"].map(value)).toEqual([
      "50500", "90", "50500", "0", "90", "90", "90", "5", "5", "5", "0", "0",
    ]);
    const pages = await printed(ids.p1!);
    expect(sources(pages)).toEqual(["511 p1", "511 p2", "511 p3", "511 p6", "511 p7", "511-EIC p1", "511-EIC p2"]);
    // The three children in the year's order, the oldest first.
    expect(["firstName@1", "firstName@2", "firstName@3", "firstName@4"].map((key) => at(pages, "F511", key))).toEqual([["RAY"], ["KIT"], ["ZOE"], []]);
    expect([at(pages, "F511", "dependents"), at(pages, "F511", "exemptions"), at(pages, "F511", "28"), at(pages, "F511", "25")]).toEqual([["3"], ["4"], ["5"], []]);
    expect(["G1", "G2", "G4"].map((key) => at(pages, "F511", key))).toEqual([["90"], ["5"], ["5"]]);
    // Form 511-EIC: the name atop both pages; the 2026 column's lines 1 to 5 and 15 to 20, YES on lines 15 and 18, and
    // nothing on line 19; the 2025 column blank.
    expect([at(pages, "OK511EIC", "names"), at(pages, "OK511EIC", "names2")]).toEqual([["LEE SHAW"], ["LEE SHAW"]]);
    expect(["1", "3", "5", "15", "16", "17", "19", "20", "p15", "p20"].map((key) => at(pages, "OK511EIC", key))).toEqual([["50500"], ["50500"], ["50500"], ["50500"], ["90"], ["50500"], [], ["90"], [], []]);
    expect(["15yes", "15no", "18yes", "18no", "19yes", "19no", "p15yes", "p15no", "p18yes", "p19yes"].filter((key) => ticked(pages, "OK511EIC", key))).toEqual(["15yes", "18yes"]);
  });

  it("is worked out up to the tax but not printed where the sales tax relief credit could apply (R-OK10 and R-OK9)", async () => {
    const golden = goldenOf("ok-joint-eic-one-earner");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled.some((each) => each.startsWith(REFUSED_538S))).toBe(true);
    expect(self.lines.find((line) => line.id === "F511.14")!.value).toBe(golden.expected.p1!["F511.14"]);
    expect(self.lines.find((line) => line.id === "F511.42")!.value).toBeNull();
    const stored = new Evaluation(rules, estimate.input);
    expect([stored.line(ids.p1!, "F511.14").value?.toString(), stored.line(ids.p1!, "F511.25").value]).toEqual([golden.expected.p1!["F511.14"], null]);
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(REFUSED_538S);

    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: oklahomaForms });
    const single = await enter(goldenOf("ok-single"));
    const disability = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${single.ids.p1}/forms`), 409);
    expect(disability.error.message).toContain(REFUSED_DISABILITY);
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

  // Filing separately, Form 511 doesn't work out the spouse's special (65 or older) and blind exemptions: a spouse with no
  // income, no return and no one to claim them who is 65 or older or blind is the federal return's refusal
  // (separateSpouseBoxes, SCOPE.separateSpouse), so no Form 511 prints without them (tax check SUG-12434, L5).
  it("isn't printed for a separate return whose spouse, claimed as an exemption, is 65 or older or blind: the federal refusal", async () => {
    // ok-separate-spouse-not-in-taxi with $60,000 of wages, over the limits the sales tax relief credit's refusals test.
    const separate = (boxes: boolean) => (input: EngineInput, answers: Record<string, Record<string, string | boolean>>) => {
      input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "60000", "3": "60000", "5": "60000", "16": "60000" } } : slip));
      Object.assign(answers.p1!, { okSpouseExemption: true, separateSpouseBoxes: boxes });
    };
    // The spouse is in the Profile, not in the year.
    const spouse = () => json<Person>(server.call("POST", "/api/people", { body: { name: "Lee Reyes", relationship: "spouse", birthDate: "1955-02-02" } }), 201);
    await spouse();
    const { ids } = await enter(goldenOf("ok-separate-spouse-not-in-taxi"), separate(true));
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.questions).toEqual(expect.arrayContaining(["okSpouseExemption", "separateSpouseBoxes"]));
    expect(self.unhandled).toEqual([SEPARATE_SPOUSE]);
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(SEPARATE_SPOUSE);
    // A spouse under 65 and not blind: Form 511 prints, with the spouse's regular exemption.
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: oklahomaForms });
    await spouse();
    const under = await enter(goldenOf("ok-separate-spouse-not-in-taxi"), separate(false));
    const pages = await printed(under.ids.p1!);
    expect(sources(pages)).toContain("511 p1");
    expect(at(pages, "F511", "regularSpouse")).toEqual(["1"]);
  });

  it("isn't printed on a Form 511 that isn't the PDF its layout was measured on, naming the Oklahoma Tax Commission and oklahoma.gov", async () => {
    server.close();
    // The stand-ins, checked against the SHA-256 that pins OTC's own PDFs.
    server = await startServer({ now: () => 1_798_761_600_000, forms: { ...oklahomaForms, checkHash: true } });
    const { ids } = await enter(goldenOf("ok-child-credit-agi-100000"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Oklahoma Tax Commission has changed Form 511, Oklahoma Resident Income Tax Return on oklahoma\.gov since this app measured it/);
  });
});

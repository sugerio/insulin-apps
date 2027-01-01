import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { userAgentFor, type FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase } from "../support/golden.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Michigan's 2026 MI-1040 through the API (SUG-9750): a couple filing jointly in Michigan with three children and a
// certificate of stillbirth, from the golden case mi-joint-children-mesp, is worked out as the case says and stored as
// entered; the code G answer saved blank stays to be given; a refusal keeps the return from printing; a form that isn't
// the PDF its layout was measured on is refused, naming the Michigan Department of Treasury; and Michigan's forms as
// drawn on their measured layout. People and amounts are fictional.

let server: TestServer;
afterEach(() => server.close());

/** No form is downloaded here. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

interface Golden {
  input: EngineInput;
  expected: Record<string, Record<string, string>>;
}
const read = (name: string) => goldenCase<Golden>(`us-2026/${name}`);

/** A golden case's people, answers and slips, entered through the API, with the slips confirmed. */
async function enter(golden: Golden, change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201)).id;
  }
  for (const each of golden.input.family.dependants) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201)).id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: golden.input.family.maritalStatus,
        ...(golden.input.family.filingStatus ? { filingStatus: golden.input.family.filingStatus } : {}),
        adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "MI", residentAllYear: true })),
      },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
  for (const each of golden.input.family.dependants) answers[each.id] = structuredClone(each.answers) as Record<string, string | boolean>;
  change(answers);
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

const RESULT = ["MI1040.10", "MI1040.13", "MI1040.15", "MI1040.16", "MI1040.17", "MI1040.25", "MI1040.26", "MI1040.28b", "MI1040.34", "MI1040.42", "MI1040.39"];

describe("a 2026 Michigan MI-1040 through the API", () => {
  it("is worked out as the golden case says for a couple with three children, stored as entered, on the person preparing's return, and prints", async () => {
    // Treasury's forms on the blank stand-ins a test server prints on (test/support/server.ts).
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000 });
    const golden = read("mi-joint-children-mesp");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    // What was stored: each spouse's MESP contributions, the second spouse's MiABLE ones, the certificate of stillbirth,
    // and the children on the joint return.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ miEducationSavings: "7000", miStillbirths: "1", livedInStateAllYear: true });
    expect(estimate.input.answers[ids.p2!]).toMatchObject({ miEducationSavings: "5000", miAbleContributions: "1500", livedInStateAllYear: true });
    expect(estimate.input.family.dependants.map((each) => each.id).sort()).toEqual([ids.d1, ids.d2, ids.d3].sort());
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of RESULT) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect([lines["MI1040.42"], lines["MI1040.39"], lines["MI1040.15"]]).toEqual(["1127", "0", "35400"]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates].filter((each) => each.question.startsWith("mi"))).toEqual([]);
    // The joint MI-1040 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => /^MI(1040|S1|SW|4884)\./.test(line.id) && line.value !== "0")).toEqual([]);
    // It prints: the forms route answers with a PDF (on blank stand-in forms in a test server).
    const printed = await server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`);
    expect(printed.status).toBe(200);
    expect(printed.headers.get("Content-Type")).toBe("application/pdf");
  });

  it("keeps the code G answer to be given until it is saved, and stores 0 as 0", async () => {
    // Saved without it, as a return saved before the question existed is: the answer is never taken as 0.
    const { ids, year } = await enter(read("mi-roth-rollover-capped"), (answers) => {
      delete answers.p1!.miRothRolloverRetirement;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    let self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.missing.map((each) => each.question)).toContain("miRothRolloverRetirement");
    expect(self.lines.find((line) => line.id === "MI1040.42")!.value).toBeNull();
    const saved = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p1, answers: { miRothRolloverRetirement: "0" } } }));
    expect(saved.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    expect(estimate.input.answers[ids.p1!]!.miRothRolloverRetirement).toBe("0");
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.missing.map((each) => each.question)).not.toContain("miRothRolloverRetirement");
    expect(self.lines.find((line) => line.id === "MI1040.13")!.value).not.toBeNull();
  });

  it("isn't printed when it is refused: another Michigan credit claimed by the spouse", async () => {
    const { ids, year } = await enter(read("mi-joint-children-mesp"), (answers) => {
      answers.p2!.miOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([
      "Your spouse's Michigan historic preservation credit, credit for organ donation expenses, credit for paid organ donation leave given to an employee, or credit for tax paid by a flow-through entity isn't worked out by Taxi",
    ]);
    expect(self.lines.find((line) => line.id === "MI1040.42")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("historic preservation credit");
  });

  it("refuses a Michigan form that isn't the PDF its layout was measured on, naming the Michigan Department of Treasury and michigan.gov", async () => {
    server.close();
    // A blank page in place of each of Treasury's forms: not the PDF its SHA-256 pins.
    server = await startServer({
      now: () => 1_798_761_600_000,
      forms: {
        checkHash: true,
        async fetch(url) {
          if (!new URL(url).hostname.endsWith("michigan.gov")) throw new Error(`${url} was asked for`);
          const doc = await PDFDocument.create();
          doc.addPage([612, 792]);
          return doc.save();
        },
      },
    });
    // The IRS's 2026 forms, which print first, are kept (keepIrsForms2026, SUG-8864): only Treasury's are downloaded.
    await keepIrsForms2026(server.db);
    const { ids } = await enter(read("mi-single-wages"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Michigan Department of Treasury has changed Form MI-1040, Michigan Individual Income Tax Return on michigan\.gov since this app measured it/);
  });

  it("downloads Treasury's forms with the User-Agent its server answers, without the scheme (measured 2026-12-31)", () => {
    const url = "https://www.michigan.gov/taxes/-/media/Project/Websites/taxes/Forms/IIT/TY2026/MI-1040.pdf";
    expect(userAgentFor(url)).toBe("Mozilla/5.0 (compatible; InsulinAppsTaxi/1.0; +taxi.insulinapps.com)");
    expect(userAgentFor("https://www.irs.gov/pub/irs-pdf/f1040.pdf")).toBe("Mozilla/5.0 (compatible; InsulinAppsTaxi/1.0; +https://taxi.insulinapps.com)");
    expect(userAgentFor("https://michigan.gov.example.test/MI-1040.pdf")).toBe("Mozilla/5.0 (compatible; InsulinAppsTaxi/1.0; +https://taxi.insulinapps.com)");
  });
});

// Michigan's forms as Taxi draws them on the layout npm run form-layout measured from Treasury's fill-in PDFs, on blank
// pages ([BOOK] p. 5): whole dollars beside the printed "00", no commas, a minus sign, names in capitals, an X in each
// box; Schedule 1, Schedule W and Form 4884 only when they have a line.
describe("Michigan's forms as drawn", () => {
  const rules = rulesFor("us", 2026)!;
  const blank = async (pages: number) => {
    const doc = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) doc.addPage([612, 792]);
    return doc.save();
  };
  async function drawn(input: EngineInput): Promise<{ forms: string[]; pages: Record<string, PageText[][]> }> {
    const filled = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1")).filter((each) => each.form.id.startsWith("MI"));
    const pages: Record<string, PageText[][]> = {};
    for (const each of filled) {
      const bytes = await buildReturnPdf([{ filled: each, template: await blank(each.form.pages) }], () => ({ title: "Test", intro: [], sections: [] }));
      pages[each.form.id] = await textsOf(bytes);
    }
    return { forms: filled.map((each) => each.form.id), pages };
  }
  /** The text drawn on a row's baseline, ending at its place (a field of the form, or of its table of slips), on its page. */
  const row = (pages: Record<string, PageText[][]>, form: string, id: string) => {
    const spec = rules.forms.get(form)!;
    const place = [...spec.fields, ...(spec.slips?.fields ?? [])].find((field) => field.key === id)!;
    return (pages[form]![place.page - 1] ?? [])
      .filter((each) => Math.abs(each.y - place.y) < 1 && each.x < place.x && each.x + each.width <= place.x + 1 && each.x + each.width >= place.x - 40)
      .map((each) => each.text);
  };
  const ticked = (pages: Record<string, PageText[][]>, form: string, id: string) => {
    const place = rules.forms.get(form)!.fields.find((field) => field.key === id)!;
    return pages[form]![place.page - 1]!.some((each) => Math.abs(each.x + each.width / 2 - place.x) < 4 && Math.abs(each.y - place.y) < 6);
  };
  const golden = (name: string) => read(name).input;

  it("writes the MI-1040's amounts in whole dollars with no commas, left of the printed 00, on all three pages", async () => {
    const { forms, pages } = await drawn(golden("mi-single-wages"));
    expect(forms).toEqual(["MI1040", "MISW"]);
    // The three pages of Form MI-1040 (the PDF's last page is the worksheet's).
    expect(pages.MI1040!.length).toBeGreaterThanOrEqual(3);
    expect(row(pages, "MI1040", "10")).toEqual(["40120"]);
    expect(row(pages, "MI1040", "16")).toEqual(["34220"]);
    expect(row(pages, "MI1040", "17")).toEqual(["1454"]);
    expect(row(pages, "MI1040", "31")).toEqual(["1450"]);
    expect(row(pages, "MI1040", "39")).toEqual(["18"]);
    // A line at 0 is left blank ([BOOK] p. 5).
    expect(row(pages, "MI1040", "42")).toEqual([]);
    const words = pages.MI1040!.flat().map((each) => each.text);
    expect(words.filter((each) => /\.\d\d$|\d,\d/.test(each))).toEqual([]);
    // Each amount ends left of the "00" Treasury prints at x 564, in its own box.
    expect(rules.forms.get("MI1040")!.fields.find((field) => field.key === "10")!.x).toBeLessThan(564);
    expect([ticked(pages, "MI1040", "single"), ticked(pages, "MI1040", "joint"), ticked(pages, "MI1040", "resident")]).toEqual([true, false, true]);
  });

  it("writes the names in capitals, the joint return's status and line 9's counts, and Schedule 1 with its lines", async () => {
    const input = golden("mi-joint-children-mesp");
    const { forms, pages } = await drawn(input);
    expect(forms).toEqual(["MI1040", "MIS1", "MISW"]);
    const [first] = input.people[0]!.name.split(" ");
    expect(pages.MI1040![0]!.map((each) => each.text)).toContain(first!.toUpperCase());
    expect([ticked(pages, "MI1040", "joint"), ticked(pages, "MI1040", "single")]).toEqual([true, false]);
    expect([row(pages, "MI1040", "9aNumber"), row(pages, "MI1040", "9a"), row(pages, "MI1040", "9dNumber"), row(pages, "MI1040", "9d")]).toEqual([["5"], ["29500"], ["1"], ["5900"]]);
    expect(row(pages, "MIS1", "20")).toEqual([read("mi-joint-children-mesp").expected.p1!["MIS1.20"]]);
  });

  it("writes Schedule W's Table 1, a row for each Michigan W-2 rounded on its own, and line 4 their total", async () => {
    // mi-joint-children-mesp: rows of $3,212.50 and $1,020.50 make $3,213 + $1,021 = $4,234 (SUG-9734 §5).
    const { pages } = await drawn(golden("mi-joint-children-mesp"));
    expect([row(pages, "MISW", "withheld@1"), row(pages, "MISW", "withheld@2"), row(pages, "MISW", "4"), row(pages, "MISW", "7")]).toEqual([["3213"], ["1021"], ["4234"], ["4234"]]);
    expect([row(pages, "MISW", "wages@1"), row(pages, "MISW", "wages@2")]).toEqual([["90000"], ["30000"]]);
    // Line 7 is on page 2, which prints with page 1.
    expect(pages.MISW!.length).toBeGreaterThanOrEqual(2);
  });

  it("prints Schedule W for qualified tips with no Michigan tax withheld, as Table 1 is reported even then", async () => {
    // mi-tips-server with box 17 empty: $9,000 of qualified tips on Schedule 1 line 14a, no Michigan tax withheld.
    const input = golden("mi-tips-server");
    const untaxed: EngineInput = { ...input, slips: input.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "17")) })) };
    expect(new Evaluation(rules, untaxed).line("p1", "MI1040.31").value?.toString()).toBe("0");
    const { forms, pages } = await drawn(untaxed);
    expect(forms).toEqual(["MI1040", "MIS1", "MISW"]);
    expect([row(pages, "MISW", "wages@1"), row(pages, "MISW", "withheld@1"), row(pages, "MISW", "4")]).toEqual([["38000"], [], []]);
    expect(row(pages, "MIS1", "14a")).toEqual(["9000"]);
  });

  it("writes Form 4884's Section B for a key person born after 1945, and Section A's lines for one born before 1946", async () => {
    const retirees = await drawn(golden("mi-retirees-joint"));
    expect(retirees.forms).toContain("MI4884");
    expect([row(retirees.pages, "MI4884", "17"), row(retirees.pages, "MI4884", "20"), row(retirees.pages, "MI4884", "21"), row(retirees.pages, "MI4884", "9")]).toEqual([["135220"], ["50000"], ["50000"], []]);
    const born1945 = await drawn(golden("mi-born-1945-public-pension"));
    const expected = read("mi-born-1945-public-pension").expected.p1!;
    expect(row(born1945.pages, "MI4884", "12")).toEqual([expected["MI4884.12"]]);
    expect(row(born1945.pages, "MI4884", "16")).toEqual([expected["MI4884.16"]]);
    expect(row(born1945.pages, "MI4884", "21")).toEqual([]);
  });

  it("writes a negative AGI with a minus sign", async () => {
    // $2,500 of wages and a $3,000 capital loss carried over: federal AGI is -$380 with the interest.
    const input = golden("mi-single-wages");
    const loss: EngineInput = {
      ...input,
      slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "2500", "3": "2500", "5": "2500", "16": "2500", "17": "0" } } : slip)),
      answers: { ...input.answers, p1: { ...input.answers.p1, hasLossCarryover: true, shortLossCarryover: "5000", longLossCarryover: "0" } },
    };
    // The earned income credit's question for someone with earnings this low, answered as the golden cases do.
    loss.answers.p1 = { ...loss.answers.p1, qualifyingChildOfOther: "no" };
    expect(new Evaluation(rules, loss).line("p1", "MI1040.10").value?.toString()).toBe("-380");
    const { pages } = await drawn(loss);
    expect([row(pages, "MI1040", "10"), row(pages, "MI1040", "12")]).toEqual([["-380"], ["-380"]]);
  });
});

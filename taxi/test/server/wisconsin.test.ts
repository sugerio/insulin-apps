import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Wisconsin's 2026 Form 1 through the API (SUG-6889): a couple filing jointly in Wisconsin with three children, from the
// golden case wi-joint-children-two-earners, is worked out as the case says and stored as entered; a retiree's return
// gets the app's choice of the retirement income subtraction from the server, never from an answer; and a refusal keeps
// the return from printing.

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
const read = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as Golden;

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
  const joint = golden.input.family.filingStatus === "joint";
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: golden.input.family.maritalStatus,
        ...(golden.input.family.filingStatus ? { filingStatus: golden.input.family.filingStatus } : {}),
        adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "WI", residentAllYear: true })),
      },
    }),
  );
  expect(joint || golden.input.people.length === 1).toBe(true);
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

const RESULT = ["WI1.1", "WI1.7", "WI1.8", "WI1.11", "WI1.12", "WI1.22", "WI1.28", "WI1.38", "WI1.42", "WI1.46"];

describe("a 2026 Wisconsin Form 1 through the API", () => {
  it("is worked out as the golden case says for a couple with three children, stored as entered, on the person preparing's return", async () => {
    const golden = read("wi-joint-children-two-earners");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    // What was stored: the home's property tax on the person preparing's answers, and the children on the joint return.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ wiHomePropertyTax: "3400", wiUseTax: "0", livedInStateAllYear: true });
    expect(estimate.input.family.dependants.map((each) => each.id).sort()).toEqual([ids.d1, ids.d2, ids.d3].sort());
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of RESULT) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates].filter((each) => each.question.startsWith("wi"))).toEqual([]);
    // The joint Form 1 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("WI"))).toEqual([]);
  });

  it("makes the app's choice of the retirement income subtraction on the server, and takes no answer to it", async () => {
    // A retiree of 68 with a $23,500 pension and an $84 homestead credit: the subtraction leaves $700 refunded, against
    // $643 with the credits (SUG-9741 §10.3). The golden case holds the choice the app makes; the year never does.
    const golden = read("wi-retiree-subtraction-over-homestead");
    const { ids, year } = await enter(golden, (answers) => {
      delete answers.p1!.wiClaimRetirementSubtraction;
    });
    const refused = await json<{ error: { code: string; issues: { path: string; message: string }[] } }>(
      server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p1, answers: { wiClaimRetirementSubtraction: false } } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "answers.wiClaimRetirementSubtraction", message: "The app makes this choice: it works out the year each way and keeps the better one" }]);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of RESULT) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(lines["WI1.42"]).toBe("700");
    expect(estimate.input.answers[ids.p1!]!.wiClaimRetirementSubtraction).toBe(true);
  });

  it("isn't printed when it is refused: a Schedule CR credit claimed by the spouse", async () => {
    const { ids, year } = await enter(read("wi-joint-children-two-earners"), (answers) => {
      answers.p2!.wiOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const message = "You claim a Wisconsin credit Taxi doesn't work out (on Schedule CR, for farmland preservation on Schedule FC or FC-A, or the repayment credit), so Taxi doesn't prepare your Wisconsin Form 1";
    expect(self.unhandled).toContain(message);
    expect(self.lines.find((line) => line.id === "WI1.46")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Schedule CR");
  });

  it("refuses a Wisconsin form that isn't the PDF its layout was measured on, naming the Department of Revenue and revenue.wi.gov", async () => {
    server.close();
    // A blank page in place of each of DOR's forms: not the PDF its SHA-256 pins.
    server = await startServer({
      now: () => 1_798_761_600_000,
      forms: {
        checkHash: true,
        async fetch(url) {
          if (!new URL(url).hostname.endsWith("revenue.wi.gov")) throw new Error(`${url} was asked for`);
          const doc = await PDFDocument.create();
          doc.addPage([612, 792]);
          return doc.save();
        },
      },
    });
    // The IRS's 2026 forms the return uses are kept, as the server keeps those it downloaded: they print first (SUG-8864).
    await keepIrsForms2026(server.db);
    const { ids } = await enter(read("wi-single-renter"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Wisconsin Department of Revenue has changed Wisconsin Form 1, Income Tax on revenue\.wi\.gov since this app measured it/);
  });
});

// Wisconsin's forms as Taxi draws them on the layout npm run form-layout measured from DOR's fill-in PDFs, on blank
// pages (SUG-10763 §10.5): a minus sign and no commas (W1, W2), capitals (W3), a 0 on lines 9, 11 and 23 and nowhere
// else (W4), whole dollars (W5), all five pages of Form 1, and each schedule only when it has a line.
describe("Wisconsin's forms as drawn", () => {
  const rules = rulesFor("us", 2026)!;
  const blank = async (pages: number) => {
    const doc = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) doc.addPage([612, 792]);
    return doc.save();
  };
  async function drawn(name: string): Promise<{ forms: string[]; pages: Record<string, PageText[][]> }> {
    const input = read(name).input;
    const filled = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1")).filter((each) => each.form.id.startsWith("WI"));
    const pages: Record<string, PageText[][]> = {};
    for (const each of filled) {
      const bytes = await buildReturnPdf([{ filled: each, template: await blank(each.form.pages) }], () => ({ title: "Test", intro: [], sections: [] }));
      pages[each.form.id] = (await textsOf(bytes)).slice(0, each.form.pages);
    }
    return { forms: filled.map((each) => each.form.id), pages };
  }
  /** The text drawn on a row's baseline, ending at its place. */
  const at = (page: PageText[], y: number, x: number) => page.filter((each) => Math.abs(each.y - y) < 1 && each.x < x && each.x + each.width <= x + 1).map((each) => each.text);
  const row = (pages: Record<string, PageText[][]>, form: string, id: string) => {
    const place = rules.forms.get(form)!.fields.find((field) => field.key === id)!;
    return at(pages[form]![place.page - 1]!, place.y, place.x);
  };

  it("writes Form 1's amounts in whole dollars with no commas, its names in capitals, and all five pages", async () => {
    const { forms, pages } = await drawn("wi-single-renter");
    expect(forms).toEqual(["WI1"]);
    expect(pages.WI1).toHaveLength(5);
    expect(row(pages, "WI1", "1")).toEqual(["40120"]);
    expect(row(pages, "WI1", "9")).toEqual(["28576"]);
    expect(row(pages, "WI1", "17a")).toEqual(["232"]);
    // Line 4 is 0, and the form asks for no 0 there: blank.
    expect(row(pages, "WI1", "4")).toEqual([]);
    const words = pages.WI1!.flat().map((each) => each.text);
    expect(words).toContain("RIVERA");
    expect(words).not.toContain("Rivera");
    expect(words.filter((each) => /\d,\d/.test(each))).toEqual([]);
  });

  it("writes a 0 on lines 9, 11 and 23, which the form asks to fill in", async () => {
    const { pages } = await drawn("wi-eic-one-child");
    for (const id of ["9", "11", "23"]) expect(row(pages, "WI1", id), id).toEqual(["0"]);
    expect(row(pages, "WI1", "12")).toEqual([]);
    // Line 31, with the federal credit and its percentage beside it on the same line.
    expect(row(pages, "WI1", "31")).toEqual(["164", "4089", "4"]);
  });

  it("writes a loss with a minus sign on Schedule WD, printed only with a sale on Schedule D, a Wisconsin carryover or Part IV's adjustment", async () => {
    const { forms, pages } = await drawn("wi-capital-loss-carryover");
    expect(forms).toEqual(["WI1", "WIAD", "WIWD"]);
    expect(row(pages, "WIWD", "7")).toEqual(["-2000"]);
    expect(row(pages, "WIWD", "28")).toEqual(["-2000"]);
    expect(row(pages, "WIAD", "2")).toEqual(["1000"]);
  });

  it("prints Schedule I and Schedule WI-2441 when they have a line", async () => {
    const { forms, pages } = await drawn("wi-care-benefits-over-5000");
    expect(forms).toEqual(["WI1", "WISI", "WI2441"]);
    expect(row(pages, "WISI", "3")).toEqual(["2500"]);
    expect(row(pages, "WI2441", "12")).toEqual(["1050"]);
    expect(row(pages, "WI2441", "13")).toEqual(["0"]);
  });
});

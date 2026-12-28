import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// New Jersey's 2026 NJ-1040 through the API (SUG-9752): a couple filing jointly in New Jersey with three children, from
// the golden case nj-joint-children, is worked out as the case says, beside the federal return; a refusal keeps it from
// printing.

let server: TestServer;
afterEach(() => {
  server.close();
});

/** No form is downloaded here. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/nj-joint-children.json"), "utf8")) as { input: EngineInput; expected: Record<string, Record<string, string>> };

/** The golden case's couple, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  for (const each of golden.input.family.dependants) {
    const child = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201);
    ids[each.id] = child.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "NJ", residentAllYear: true })) },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = structuredClone(golden.input.answers);
  change(answers);
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  for (const each of golden.input.family.dependants) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[each.id], answers: each.answers } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

/** The worksheet's text. */
async function worksheet(personId: string): Promise<string> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  return items.join(" ").replace(/\s+/g, " ");
}

describe("a 2026 NJ-1040 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, on the person preparing's return", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["NJ1040.27", "NJ1040.29", "NJ1040.42", "NJ1040.43", "NJ1040.66", "NJ1040.80", "NJ1040.79"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint NJ-1040 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("NJ"))).toEqual([]);
    // The New Jersey questions it asked were answered, so nothing is missing or estimated.
    expect([...self.missing, ...self.estimates].filter((each) => each.question.startsWith("nj"))).toEqual([]);
  });

  it("isn't printed when it is refused: a civil union couple", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p1!.njPartner = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const message = "Taxi doesn't prepare a New Jersey return for a civil union couple, or one that claims a registered domestic partner: New Jersey taxes them as spouses, with a filing status that may differ from your federal one";
    expect(self.unhandled).toContain(message);
    expect(self.lines.find((line) => line.id === "NJ1040.79")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Taxi doesn't prepare a New Jersey return for a civil union couple");
  });

  it("refuses a New Jersey form that isn't the PDF its layout was measured on, naming the Division and nj.gov (PR #176's e2e, B3)", async () => {
    server.close();
    // A blank page in place of each of the Division's forms: not the PDF its SHA-256 pins.
    server = await startServer({
      now: () => 1_798_761_600_000,
      forms: {
        checkHash: true,
        async fetch(url) {
          if (!new URL(url).hostname.endsWith("nj.gov")) throw new Error(`${url} was asked for`);
          const doc = await PDFDocument.create();
          doc.addPage([612, 792]);
          return doc.save();
        },
      },
    });
    // The IRS's 2026 forms, which print first, are the ones measured (kept as downloaded).
    await keepIrsForms2026(server.db);
    const { ids } = await enter();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The New Jersey Division of Taxation has changed Form NJ-1040, New Jersey Resident Income Tax Return on nj\.gov since this app measured it/);
  });
});

// The schedules' amounts as Taxi draws them on the layout npm run form-layout measured (Taxi Lead's answer Q1 on
// SUG-9752), on blank pages: each amount's dollars end in its dollars box and its cents fit the cents box, the boxes
// being those of the Division's fill-in fields (resbus1.pdf: 4_2 and Paty111ada44; resbus2.pdf: 5b and 6b_2ewfSDFvz,
// percentage).
describe("New Jersey's schedules as drawn", () => {
  it("write each amount's dollars in its dollars box and its cents in the cents box, and NJ-BUS-2's 5b inside its parentheses", async () => {
    const rules = rulesFor("us", 2026)!;
    const input = (JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/nj-self-employed.json"), "utf8")) as { input: EngineInput }).input;
    const filled = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1")).filter((each) => each.form.id === "NJBUS1" || each.form.id === "NJBUS2");
    const blank = async () => {
      const doc = await PDFDocument.create();
      doc.addPage([612, 792]);
      return doc.save();
    };
    const bytes = await buildReturnPdf(await Promise.all(filled.map(async (each) => ({ filled: each, template: await blank() }))), () => ({ title: "Test", intro: [], sections: [] }));
    const [bus1, bus2] = await textsOf(bytes);
    const within = (page: PageText[], text: string, y: number, [from, to]: [number, number]) => {
      const drawn = page.find((each) => each.text === text && Math.abs(each.y - y) < 1);
      expect(drawn, `${text} at ${y}`).toBeDefined();
      expect([drawn!.x >= from, drawn!.x + drawn!.width <= to], `${text} at ${y}`).toEqual([true, true]);
    };
    within(bus1!, "52,000", 564.2, [378.0, 539.9]);
    within(bus1!, "00", 564.2, [539.9, 558.2]);
    // Line 5b's loss carried from 2025, between the "(" printed at 428 and the ")" at 551.
    within(bus2!, "2,000", 519, [431.4, 535.7]);
    within(bus2!, "00", 519, [538.6, 551]);
    // Line 10's 50%, before the "%" printed at 390.
    within(bus2!, "50", 391.2, [268.5, 390]);
  });
});

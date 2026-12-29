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

// Indiana's 2026 IT-40 through the API (SUG-11856): a couple filing jointly in Hamilton County with three children, from
// the golden case in-joint-children-private-school, is worked out as the case says, beside the federal return; a refusal
// keeps it from printing; a changed form is refused naming the Indiana Department of Revenue.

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
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/in-joint-children-private-school.json"), "utf8")) as { input: EngineInput; expected: Record<string, Record<string, string>> };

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
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "IN", residentAllYear: true })) },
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

describe("a 2026 IT-40 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, on the person preparing's return", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IN40.1", "IN40.7", "IN40.8", "IN40.9", "IN40.14", "IN40.21", "IN40.26"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint IT-40 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("IN"))).toEqual([]);
    // The Indiana questions it asked were answered, so nothing is missing or estimated.
    expect([...self.missing, ...self.estimates].filter((each) => /^in[A-Z0-9]/.test(each.question))).toEqual([]);
  });

  it("isn't printed when it is refused: spouses in two Indiana counties on January 1 (R-IN6)", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.inCounty = "49";
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const message =
      "You and your spouse lived in different Indiana counties on January 1, 2026: your county tax is then split between you on Schedule CT-40, which Taxi doesn't work out, so Taxi doesn't prepare your Indiana Form IT-40";
    expect(self.unhandled).toContain(message);
    expect(self.lines.find((line) => line.id === "IN40.26")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("You and your spouse lived in different Indiana counties on January 1, 2026");
  });

  it("keeps a county's code as chosen, its leading zero too: Allen County's 02 sets its rate", async () => {
    const { ids } = await enter((answers) => {
      answers.p1!.inCounty = "02";
      answers.p2!.inCounty = "02";
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    // The county tax (IT-40 line 9) at Allen County's .0159, as the engine works it out from the same answers.
    const input = structuredClone(golden.input);
    for (const personId of ["p1", "p2"]) input.answers[personId]!.inCounty = "02";
    const allen = new Evaluation(rulesFor("us", 2026)!, input);
    expect(allen.line("p1", "INCT.2A").value?.toString()).toBe("0.0159");
    expect(lines["IN40.9"]).toBe(allen.line("p1", "IN40.9").value!.toString());
    expect(lines["IN40.9"]).not.toBe("0");
    expect(self.unhandled).toEqual([]);
  });

  it("refuses an Indiana form that isn't the PDF its layout was measured on, naming the Department and forms.in.gov", async () => {
    server.close();
    // A blank page in place of each of the Division's forms: not the PDF its SHA-256 pins.
    server = await startServer({
      now: () => 1_798_761_600_000,
      forms: {
        checkHash: true,
        async fetch(url) {
          if (new URL(url).hostname !== "forms.in.gov") throw new Error(`${url} was asked for`);
          const doc = await PDFDocument.create();
          doc.addPage([612, 792]);
          return doc.save();
        },
      },
    });
    // The IRS's 2026 forms the return uses are kept, as the server keeps those it downloaded: they print first (SUG-8864).
    await keepIrsForms2026(server.db);
    const { ids } = await enter();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Indiana Department of Revenue has changed Form IT-40, .* on forms\.in\.gov since this app measured it/);
  });
});

// The amounts as Taxi draws them on DOR's forms, on blank pages (SUG-9746 §9.1): a minus sign, no commas, whole dollars,
// and CT-40 line 2A's rate as its digits after the printed "0.".
describe("Indiana's forms as drawn", () => {
  it("write a negative amount with a minus sign and no commas, and the county rate's digits", async () => {
    const rules = rulesFor("us", 2026)!;
    const draw = async (name: string) => {
      const input = (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
      const filled = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1", { joint: input.family.filingStatus === "joint" })).filter(
        (each) => each.form.id === "IT40" || each.form.id === "CT40",
      );
      const blank = async () => {
        const doc = await PDFDocument.create();
        for (let page = 0; page < 2; page += 1) doc.addPage([612, 792]);
        return doc.save();
      };
      const bytes = await buildReturnPdf(await Promise.all(filled.map(async (each) => ({ filled: each, template: await blank() }))), () => ({ title: "Test", intro: [], sections: [] }));
      return (await textsOf(bytes)).flat().map((each: PageText) => each.text);
    };
    // in-elderly-credit-joint: Indiana AGI of -$4,200 (line 7 and CT-40 line 1A), Allen County's .0159.
    const elderly = await draw("in-elderly-credit-joint");
    expect(elderly).toEqual(expect.arrayContaining(["-4200", "0159", "GUS", "HALE"]));
    expect(elderly.some((text) => /\(4,?200\)/.test(text))).toBe(false);
    // in-joint-children-private-school: $120,000 of federal AGI with no comma, Hamilton County's .011.
    const joint = await draw("in-joint-children-private-school");
    expect(joint).toEqual(expect.arrayContaining(["120000", "106000", "011"]));
    expect(joint.some((text) => text.includes(","))).toBe(false);
  });
});

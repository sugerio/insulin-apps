import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { openForTests } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Interest on U.S. territory bonds through the API (SUG-11276, incident SUG-10842: GA1, MA1; figures SUG-11273): a
// Georgia and a Massachusetts resident with Puerto Rico bond interest, from the golden cases, are worked out as the cases
// say, and the worksheet printed while their 2026 forms aren't out says under the state's name to check the answer
// given before Taxi asked about the territories' bonds; without tax-exempt interest it doesn't.

let server: TestServer;
afterEach(() => {
  server.close();
  openForTests([]);
});

/** No 2026 form is out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms }, { TAXI_TEST_OPEN_YEARS: "us:2026" });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const golden = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as Golden;

/** A single person's golden case entered through the API, with the slips confirmed (only those `keep` lets through). */
async function enter(golden: Golden, keep: (slip: EngineInput["slips"][number]) => boolean = () => true): Promise<{ id: string; year: TaxYear }> {
  const [each] = golden.input.people;
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each!.name, relationship: each!.role, birthDate: each!.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: each!.province, residentAllYear: true }] } }),
  );
  for (const slip of golden.input.slips.filter(keep)) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers: golden.input.answers.p1 } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { id: person.id, year };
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

const NOTES = {
  GA:
    "Taxi now asks for all the tax-exempt interest Georgia doesn't tax, U.S. territory bonds included (Puerto Rico, Guam, the U.S. Virgin " +
    "Islands, the Northern Mariana Islands and American Samoa). If you answered before, check your answer on Income.",
  MA:
    "Taxi now asks for all the tax-exempt interest Massachusetts doesn't tax, U.S. territory bonds included (Puerto Rico, Guam, the U.S. " +
    "Virgin Islands, the Northern Mariana Islands and American Samoa). If you answered before, check your answer on Income.",
};

describe("U.S. territory bond interest on a 2026 state return, through the API", () => {
  for (const [code, name, lines] of [
    ["GA", "ga-territory-bond-interest", ["GA500.8", "GA500.10", "GA500.16", "GA500.45", "GA500.46"]],
    ["MA", "ma-territory-bond-interest", ["MA1.21", "MA1.28", "MA1.54", "MA1.55"]],
  ] as const) {
    it(`is left out of the ${code} return as the golden case says, and its worksheet asks to check the answer given before`, async () => {
      const each = golden(name);
      const { id, year } = await enter(each);
      expect(year.returns.find((one) => one.personId === id)!.steps.finish).toBe("done");
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
      const self = estimate.result.people.find((one) => one.personId === id)!;
      const values = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
      for (const line of lines) expect([line, values[line]]).toEqual([line, each.expected.p1![line]]);
      expect(await worksheet(id)).toContain(NOTES[code]);
    });
  }

  it("says nothing of the territories' bonds on a Georgia worksheet without tax-exempt interest", async () => {
    const { id } = await enter(golden("ga-territory-bond-interest"), (slip) => !(slip.type === "INT" && slip.boxes["8"]));
    const text = await worksheet(id);
    expect(text).toContain("Georgia");
    expect(text).not.toContain("U.S. territory bonds included");
  });
});

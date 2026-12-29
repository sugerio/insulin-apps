import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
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
// given before Taxi asked about the territories' bonds; without tax-exempt interest it doesn't. New York's and
// California's the same way (SUG-11275, incident SUG-10842: NY1 and CA-AS; figures SUG-10843): a New Yorker with Puerto
// Rico bond interest and a Californian with an American Samoa bond issued in 2015.

let server: TestServer;
afterEach(() => {
  server.close();
  openForTests([]);
});

/** Blank pages in a form's place: the official PDFs are never committed. */
async function blank(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

/**
 * Of the 2026 forms, only New York's posted ones are out (rules/us/2026/states/ny/forms.yaml): printing a New York
 * return downloads them, here stand-ins of blank pages. It downloads no other.
 */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    if (url.startsWith("https://www.tax.ny.gov/pdf/2026/")) return blank(6);
    throw new Error(`No other 2026 form is out: ${url} was asked for`);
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
  NY:
    "Taxi now asks for all the tax-exempt interest New York doesn't tax, U.S. territory bonds included (Puerto Rico, Guam, the U.S. Virgin " +
    "Islands, the Northern Mariana Islands, and American Samoa's issued after October 16, 2004 and its industrial development bonds, which no " +
    "state may tax: 48 USC 745, 1423a, 1403, 1670(b) and 1670, and the Covenant, section 607(a)). If you answered before, check your answer on " +
    "Income.",
  CA:
    "Taxi now asks for all the tax-exempt interest California doesn't tax, American Samoa's bonds issued after October 16, 2004 and its " +
    "industrial development bonds included, which no state may tax (48 USC 1670(b) and 1670), though the Schedule CA instructions list them " +
    "among the interest California adds (line 2, column C). If you answered before, check your answer on Income.",
};

describe("U.S. territory bond interest on a 2026 state return, through the API", () => {
  for (const [code, name, lines] of [
    ["GA", "ga-territory-bond-interest", ["GA500.8", "GA500.10", "GA500.16", "GA500.45", "GA500.46"]],
    ["MA", "ma-territory-bond-interest", ["MA1.21", "MA1.28", "MA1.54", "MA1.55"]],
    // The estimate's result lines: New York's AGI (line 33, with line 20) to its refund, and California's AGI (line 17,
    // with Schedule CA's column C).
    ["NY", "ny-territory-bond-interest", ["IT201.33", "IT201.38", "IT201.46", "IT201.62", "IT201.78"]],
    ["CA", "ca-american-samoa-bond-interest", ["F540.17"]],
  ] as const) {
    it(`is left out of the ${code} return as the golden case says, and its worksheet asks to check the answer given before`, async () => {
      const each = golden(name);
      const { id, year } = await enter(each);
      // New York's 2026 return waits for Form IT-201, which isn't out (rules/us/2026/states/ny/forms.yaml).
      if (code !== "NY") expect(year.returns.find((one) => one.personId === id)!.steps.finish).toBe("done");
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

  it("says nothing of the territories' bonds on a New York or California worksheet without tax-exempt interest", async () => {
    const { id } = await enter(golden("ny-territory-bond-interest"), (slip) => !(slip.type === "INT" && slip.boxes["8"]));
    const text = await worksheet(id);
    expect(text).toContain("New York");
    expect(text).not.toContain(NOTES.NY);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms }, { TAXI_TEST_OPEN_YEARS: "us:2026" });
    await keepIrsForms2026(server.db);
    // ca-american-samoa-bond-interest's only 1099-INT is the tax-exempt one: a Californian with none instead.
    const californian = await enter(golden("ca-single-renter"));
    const californiaText = await worksheet(californian.id);
    expect(californiaText).toContain("California");
    expect(californiaText).not.toContain(NOTES.CA);
  });
});

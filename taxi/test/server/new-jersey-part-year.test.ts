import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { irsForm2026, keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// New Jersey's part-year NJ-1040 with the NJ-1040NR through the API (SUG-12316): the mover of nj-py-nr-to-texas, who left
// New Jersey for Texas on May 1 and kept the New Jersey job through May, entered as a person would, gets both returns,
// each with its own balance, and both print, on blank pages in the Division's forms' place (the official PDFs are never
// committed; the layouts' SHA-256 isn't checked here).

let server: TestServer;
afterEach(() => {
  server.close();
});

/** The Division's forms as blank pages, as many as each layout's; the IRS's as irs-2026.ts keeps them. */
const blankForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    const irs = await irsForm2026(url);
    if (irs) return irs;
    const form = [...rulesFor("us", 2026)!.forms.values()].find((each) => each.url === url);
    if (!form || new URL(url).hostname !== "www.nj.gov") throw new Error(`${url} was asked for`);
    const pdf = await PDFDocument.create();
    for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
    return pdf.save();
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: blankForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const golden = goldenCase("us-2026/nj-py-nr-to-texas") as { input: EngineInput; expected: Record<string, Record<string, string>> };

/** The golden case's mover, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, string | boolean>) => void = () => {}): Promise<{ id: string; year: TaxYear }> {
  const [mover] = golden.input.people;
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: mover!.name, relationship: "self", birthDate: mover!.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "TX", residentAllYear: true }] } }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = structuredClone(golden.input.answers.p1!) as Record<string, string | boolean>;
  change(answers);
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { id: person.id, year };
}

/** The return's PDF, as its pages' text. */
async function printed(personId: string): Promise<string> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  return items.join(" ").replace(/\s+/g, " ");
}

describe("a 2026 part-year NJ-1040 with the NJ-1040NR through the API", () => {
  it("works out both returns as the golden case says, each with its balance, and prints both", async () => {
    const { id, year } = await enter();
    expect(year.returns.find((each) => each.personId === id)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === id)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const each of ["NJ1040.29", "NJ1040.42", "NJ1040.43", "NJ1040.66", "NJ1040.80", "NJ1040.79", "NJNR.29A", "NJNR.29B", "NJNR.41", "NJNR.42", "NJNR.57", "NJNR.64", "NJNR.63"]) {
      expect(lines[each], each).toBe(golden.expected.p1![each]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.unhandled]).toEqual([]);
    const text = await printed(id);
    // Both New Jersey returns' balances and mailing on the worksheet: the NJ-1040's refund of $268, the NJ-1040NR's $7.
    expect(text).toContain("PO Box 555, Trenton NJ 08647-0555");
    expect(text).toContain("PO Box 244, Trenton NJ 08646-0244");
    // The period of New Jersey residency on the NJ-1040NR (the NJ-1040's is written one digit to a box), so the worksheet
    // asks for no dates.
    expect(text).toContain("01/01/26");
    expect(text).toContain("04/30/26");
    expect(text).not.toContain("write the dates you lived in New Jersey");
    // The NJ-1040NR's columns, drawn: $48,000 and $6,000 of wages, $48,800 and $6,000 in all.
    for (const amount of ["48,000", "6,000", "48,800", "12.30"]) expect(text, amount).toContain(amount);
  });

  it("waits for the New Jersey tax withheld while a resident, and never takes a blank one as 0", async () => {
    const { id, year } = await enter((answers) => {
      delete answers.njResidentWithheld;
    });
    expect(year.returns.find((each) => each.personId === id)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === id)!;
    expect(self.missing.map((each) => each.question)).toContain("njResidentWithheld");
    expect(self.lines.find((line) => line.id === "NJ1040.80")!.value).toBeNull();
    expect(self.lines.find((line) => line.id === "NJNR.64")!.value).toBeNull();
  });
});

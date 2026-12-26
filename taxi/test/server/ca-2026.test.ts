import { afterEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear, YearList } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Canada's 2026, open (shared/rules/index.ts), through the API: offered, started and computed beside 2025, which is
// unchanged. None of its forms is out, so a finished return prints the worksheet alone, naming the 2025 forms by
// agency; what the 2025 return refuses (a death, crypto-assets) is refused for 2026 too, in 2026's words, and someone
// without a SIN is pointed to Form T1261. The real rules, nothing mocked; people, employers and amounts are fictional.

let server: TestServer;
afterEach(() => server.close());

/** No 2026 form is out, so printing downloads none: a download would be a 2025 form. */
const fetched: string[] = [];
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    fetched.push(url);
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** A Quebec employee's 2026 slips: a T4 and its RL-1 for $64,000 of wages, with 2026's QPP, EI and QPIP. */
const T4_QC = { 14: "64000", 17: "3811.50", 18: "832.00", 22: "7500", 24: "64000", 26: "64000", 55: "275.20", 56: "64000" };
const RL1 = { A: "64000", B_A: "3811.50", C: "832.00", E: "7100", G: "64000", H: "275.20", I: "64000" };

/** Starts `year` for Canada with `person` alone, single in `province`, with their slips; the year as it then is. */
async function startWithSlips(person: Person, year: number, province: "QC" | "ON"): Promise<TaxYear> {
  let taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year, country: "ca", people: [person.id] } }), 201);
  const key = taxYear.key;
  taxYear = await json<TaxYear>(
    server.call("PUT", `/api/years/${key}/personal-info`, { body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: person.id, province, residentAllYear: true }] } }),
  );
  const t4 = province === "QC" ? T4_QC : { 14: "64000", 16: "3599.75", 18: "1043.20", 22: "9200", 24: "64000", 26: "64000" };
  taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: taxYear.revision, personId: person.id, type: "T4", issuer: "Pin gris inc.", boxes: t4 } }), 201);
  if (province === "QC") {
    taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: taxYear.revision, personId: person.id, type: "RL1", issuer: "Pin gris inc.", boxes: RL1 } }), 201);
  }
  return taxYear;
}

/** Every question answered as the engine assumes it (no to those it can't), then `answers`, and the slips confirmed. */
async function finish(person: Person, taxYear: TaxYear, answers: Record<string, string | boolean> = {}): Promise<TaxYear> {
  let year = taxYear;
  for (let round = 0; round < 3; round += 1) {
    const own = (await json<Estimate>(server.call("GET", `/api/years/${year.key}/estimate`))).result.people[0]!;
    const assumed = Object.fromEntries([...own.estimates.map((each) => [each.question, each.assumed]), ...own.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    year = await json<TaxYear>(server.call("PUT", `/api/years/${year.key}/answers`, { body: { revision: year.revision, personId: person.id, answers: assumed } }));
  }
  if (Object.keys(answers).length > 0) year = await json<TaxYear>(server.call("PUT", `/api/years/${year.key}/answers`, { body: { revision: year.revision, personId: person.id, answers } }));
  return json<TaxYear>(server.call("POST", `/api/years/${year.key}/slips/confirm`, { body: { revision: year.revision } }));
}

/** The text of a downloaded PDF, its pages' texts joined. */
async function textOf(response: Response): Promise<string> {
  return (await textsOf(await response.arrayBuffer()))
    .flat()
    .map((item) => item.text)
    .join(" ")
    .replace(/\s+/g, " ");
}

const line = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id);

describe("Canada's 2026 through the API", () => {
  it("is offered beside 2025, started and computed, and 2025 is unchanged", async () => {
    server = await startServer({ forms: noForms });
    expect((await json<YearList>(server.call("GET", "/api/years"))).supported).toEqual([
      { country: "ca", years: [2025, 2026] },
      { country: "us", years: [2025] },
    ]);
    const elise = await json<Person>(server.call("POST", "/api/people", { body: { name: "Élise Fortin", relationship: "self", birthDate: "1989-03-21" } }), 201);

    const started = await startWithSlips(elise, 2026, "QC");
    expect([started.key, started.year, started.country]).toEqual(["2026-ca", 2026, "ca"]);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-ca/estimate"));
    expect([estimate.input.year, estimate.result.year]).toEqual([2026, 2026]);
    // Worked out, with the questions not answered yet assumed (an estimate).
    expect(line(estimate, "T1.15000")).toMatchObject({ value: "64000", status: "estimate" });
    // Both returns: the federal refund or balance, and the TP-1's once the forest producers' question is answered: it has
    // no default, so until then the TP-1 waits for it.
    for (const id of ["T1.48400", "T1.48500"]) expect(line(estimate, id)?.value, id).toMatch(/^\d+(\.\d+)?$/);
    expect(line(estimate, "TP1.478")).toMatchObject({ status: "missing" });
    expect(estimate.result.people[0]!.missing).toContainEqual({ question: "qcForestProducer", ask: "Forest producers (Quebec)" });
    await json<TaxYear>(server.call("PUT", "/api/years/2026-ca/answers", { body: { revision: started.revision, personId: elise.id, answers: { qcForestProducer: false } } }));
    const answered = await json<Estimate>(server.call("GET", "/api/years/2026-ca/estimate"));
    for (const id of ["T1.48400", "T1.48500", "TP1.478", "TP1.479"]) expect(line(answered, id)?.value, id).toMatch(/^\d+(\.\d+)?$/);
    expect(line(answered, "T1.42800")).toBeUndefined();
    expect(answered.result.people[0]!.unhandled).toEqual([]);

    // 2025 for Canada: still offered, started and computed, from the same slips, beside 2026.
    const earlier = await startWithSlips(elise, 2025, "QC");
    expect(earlier.key).toBe("2025-ca");
    const estimate2025 = await json<Estimate>(server.call("GET", "/api/years/2025-ca/estimate"));
    expect(estimate2025.input.year).toBe(2025);
    expect(line(estimate2025, "T1.15000")).toMatchObject({ value: "64000", status: "estimate" });
    expect((await json<YearList>(server.call("GET", "/api/years"))).years.map((year) => year.key)).toEqual(["2026-ca", "2025-ca"]);
    // A bare 2026 names the profile's only 2026.
    expect((await json<TaxYear>(server.call("GET", "/api/years/2026"))).key).toBe("2026-ca");

    // The United States' 2026 isn't open: refused, saying so.
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [elise.id] } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "year", message: "Taxi doesn't prepare 2026 US returns yet" }]);
    // A year open for no country, as before.
    const never = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("POST", "/api/years", { body: { year: 2027, country: "ca", people: [elise.id] } }),
      400,
    );
    expect(never.error.issues).toEqual([{ path: "year", message: "Only 2025 and 2026 are supported" }]);
  });

  it("prints the notes 2026 keeps from 2025 with 2026's figures and birth years on the worksheet", async () => {
    // An Ontario employee of 68 with OAS: net income over 2026's OAS recovery threshold, and a federal age amount left. Their
    // worksheet lines' notes are 2025's texts, written for 2026 (test/engine/inherited-texts.test.ts).
    server = await startServer({ forms: noForms });
    const sam = await json<Person>(server.call("POST", "/api/people", { body: { name: "Sam Okafor", relationship: "self", birthDate: "1958-05-10" } }), 201);
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "ca", people: [sam.id] } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2026-ca/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: sam.id, province: "ON", residentAllYear: true }] } }),
    );
    const t4 = { 14: "95000", 16: "4230.45", "16A": "416.00", 18: "1123.07", 22: "21000", 24: "68900", 26: "95000" };
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-ca/slips", { body: { revision: year.revision, personId: sam.id, type: "T4", issuer: "Lakeshore Tools Ltd.", boxes: t4 } }), 201);
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-ca/slips", { body: { revision: year.revision, personId: sam.id, type: "T4AOAS", issuer: "Service Canada", boxes: { 18: "8814.00" } } }), 201);
    year = await finish(sam, year);
    expect(year.returns[0]!.steps.finish).toBe("done");

    const response = await server.call("GET", `/api/years/2026-ca/returns/${sam.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    // The worksheet lists the lines with an amount, each with its note.
    const text = await textOf(response);
    expect(text).toContain("T1.23500 Social benefits repayment");
    expect(text).toContain("over $95,323, up to the OAS and net federal supplements received");
    expect(text).toContain("for people born in 1961 or earlier, $9,208 less 15% of net income over $46,432");
    expect(text).not.toMatch(/\$93,454|born in 1960 or earlier/);
  });

  it("prints a finished 2026 return as the worksheet alone, naming the forms not out yet by agency, and Form T1261 for someone without a SIN", async () => {
    fetched.length = 0;
    server = await startServer({ forms: noForms });
    const elise = await json<Person>(server.call("POST", "/api/people", { body: { name: "Élise Fortin", relationship: "self", birthDate: "1989-03-21" } }), 201);
    const year = await finish(elise, await startWithSlips(elise, 2026, "QC"), { sinStatus: "none" });
    expect(year.returns[0]!.steps.finish).toBe("done");

    const response = await server.call("GET", `/api/years/2026-ca/returns/${elise.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(fetched).toEqual([]);
    const text = await textOf(response);
    expect(text).toContain("Élise Fortin: 2026 Canadian return worksheet");
    expect(text).toContain("None of this return's forms is out yet, so none comes before this worksheet.");
    expect(text).toContain("CRA: T1 Income Tax and Benefit Return");
    expect(text).toMatch(/Revenu Québec: TP-1/);
    // No Revenu Québec page and no list until Revenu Québec's 2026 forms are out; nothing promises a TP-1 filled in.
    expect(text).not.toContain("to fill in by hand Taxi doesn't fill in Revenu Québec's forms");
    expect(text).toContain("once its agency puts out its 2026 version, Taxi adds each of the CRA's forms, and for each of Revenu Québec's the list of what to copy onto it by hand (Taxi doesn't fill them in)");
    expect(text).not.toMatch(/Taxi adds each one once its agency|filled in with what Taxi knows: first the federal return/);
    // The letter for someone without a SIN, with Form T1261 named once, in its pointer sentence.
    expect(text).toContain("A cover letter, and a certified copy of a proof of identity because you have no SIN: leave the SIN box blank on your federal return");
    expect(text.match(/T1261/g)).toEqual(["T1261"]);
    expect(text).toContain("The CRA's application for an individual tax number for non-residents is Form T1261: it is mailed separately from this return, and its instructions say who may apply");
  });

  it("refuses to print a 2026 return for someone who died in 2026, or who disposed of crypto-assets, saying why", async () => {
    server = await startServer({ forms: noForms });
    const elise = await json<Person>(server.call("POST", "/api/people", { body: { name: "Élise Fortin", relationship: "self", birthDate: "1989-03-21" } }), 201);
    const year = await finish(elise, await startWithSlips(elise, 2026, "QC"), { died: "inYear" });
    expect(year.returns[0]!.steps.finish).not.toBe("done");
    const died = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-ca/returns/${elise.id}/forms`), 409);
    expect(died.error.message).toContain("A final return for someone who died in 2026 isn't prepared by this app yet.");
    expect(died.error.message).toContain("Revenu Québec's TP-1 then has “Succession” after the name and the date of death on line 20");

    await json<TaxYear>(server.call("PUT", "/api/years/2026-ca/answers", { body: { revision: year.revision, personId: elise.id, answers: { died: "no", cryptoDisposed: true } } }));
    const crypto = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-ca/returns/${elise.id}/forms`), 409);
    expect(crypto.error.message).toContain("Selling, trading, spending or giving away crypto-assets may result in a disposition");
    expect(crypto.error.message).not.toContain("died");
  });
});

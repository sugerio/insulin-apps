import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear, YearList } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { LATER } from "../support/later-year.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The later year open for Canada only (test/support/later-year.ts), where it lists no form of its own: a finished
// return prints the worksheet alone, naming the CRA's forms that aren't out yet, and downloads no form at all.

vi.mock("../../src/app/shared/rules/index.ts", async (actual) => (await import("../support/later-year.ts")).withLaterYear(await actual(), "ca"));

let server: TestServer;
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

describe("a later year with none of its forms out", () => {
  it("prints the worksheet alone, naming the forms not out yet, and downloads no form", async () => {
    const fetched: string[] = [];
    const source: FormSource = {
      checkHash: false,
      async fetch(url) {
        fetched.push(url);
        throw new Error(`No form should be downloaded: ${url}`);
      },
    };
    server = await startServer({ now: () => 1_767_225_600_000, forms: source });
    expect((await json<YearList>(server.call("GET", "/api/years"))).supported).toEqual([
      { country: "ca", years: [2025, 2026, LATER] },
      { country: "us", years: [2025, 2026] },
    ]);
    const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } }), 201);
    await json<TaxYear>(server.call("POST", "/api/years", { body: { year: LATER, country: "ca", people: [alex.id] } }), 201);
    let year = await json<TaxYear>(
      server.call("PUT", `/api/years/${LATER}/personal-info`, { body: { revision: 1, maritalStatus: "single", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] } }),
    );
    year = await json<TaxYear>(
      server.call("POST", `/api/years/${LATER}/slips`, { body: { revision: year.revision, personId: alex.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } } }),
      201,
    );
    const estimate = await json<Estimate>(server.call("GET", `/api/years/${LATER}/estimate`));
    const assumed = Object.fromEntries(estimate.result.people[0]!.estimates.map((item) => [item.question, item.assumed]));
    year = await json<TaxYear>(server.call("PUT", `/api/years/${LATER}/answers`, { body: { revision: year.revision, personId: alex.id, answers: assumed } }));
    year = await json<TaxYear>(server.call("POST", `/api/years/${LATER}/slips/confirm`, { body: { revision: year.revision, personId: alex.id } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    // The United States' later year isn't open here.
    expect((await server.call("POST", "/api/years", { body: { year: LATER, country: "us", people: [alex.id] } })).status).toBe(400);

    const response = await server.call("GET", `/api/years/${LATER}-ca/returns/${alex.id}/forms`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(fetched).toEqual([]);
    const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
    let text = "";
    for (let page = 1; page <= doc.numPages; page += 1) {
      text += ` ${(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item ? [item.str] : [])).join(" ")}`;
    }
    text = text.replace(/\s+/g, " ");
    expect(text).toContain(`Alex Martin: ${LATER} Canadian return worksheet`);
    expect(text).toContain("None of this return's forms is out yet, so none comes before this worksheet.");
    expect(text).toContain("CRA: T1 Income Tax and Benefit Return");
    expect(text).toContain("CRA: Form ON428, Ontario Tax");
    // Nothing on it says how to file a return that isn't ready, or what is filled in on forms it doesn't hold.
    expect(text).not.toMatch(/Filled in for you|sign the T1|To file online/);
    expect(text).toContain("Every line Taxi works out is listed below with how it was worked out.");
  });
});

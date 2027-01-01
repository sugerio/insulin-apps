import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Form 8938 (SUG-11456; the audit SUG-9517's M5 and O2): yes/no answers about foreign accounts and assets over its
// thresholds and its presence-abroad test, approved by Taxi Lead under the owner's conditions of 2026-12-19 and
// 2026-12-25 (taxi-routine §4). Each is stored as itself only (no copy in another table), never written to a log, and
// not in the usage report. People, employers and amounts are fictional.

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  await keepIrsForms2026(server.db);
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** The IRS's 2026 forms are kept (keepIrsForms2026), and Form 8938 isn't printed: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

const NEW_ANSWERS = /hasForeignAssets8938|presenceAbroad8938/;
const F8938 = "Form 8938, Statement of Specified Foreign Financial Assets";
const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id)?.value ?? null;

/** The text of the person's printed return: the IRS's 2026 forms it uses, then the worksheet, which names the forms to add. */
async function printed(path: string, personId: string): Promise<string> {
  const response = await server.call("GET", `${path}/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  return items.join(" ").replace(/\s+/g, " ");
}

/** Saves these answers, then every other question the return asks, at its default (No): a finished return. */
async function answer(path: string, personId: string, given: Record<string, string | boolean>): Promise<TaxYear> {
  let year = await json<TaxYear>(server.call("GET", path));
  year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId, answers: given } }));
  for (let round = 0; round < 8; round += 1) {
    const person = (await json<Estimate>(server.call("GET", `${path}/estimate`))).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId, answers: assumed } }));
  }
  return year;
}

/** The Income screening answers: wages, and No to every other kind of income. */
const SCREENING = {
  hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false,
  hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false,
  hasOtherIncome: false, hasValidSSN: true, died: "no", qualifyingChildOfOther: "no", estimatedPayments: "0", extensionPayment: "0",
};

/** Rowan Price, single, in Florida for 2026, with a W-2 of $52,000 and $4,800 withheld. */
async function florida(): Promise<{ rowan: Person; path: string }> {
  const rowan = await json<Person>(server.call("POST", "/api/people", { body: { name: "Rowan Price", relationship: "self", birthDate: "1983-04-22" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [rowan.id] } }), 201);
  const path = `/api/years/${year.key}`;
  year = await json<TaxYear>(server.call("PUT", `${path}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: rowan.id, province: "FL", residentAllYear: true }] } }));
  const boxes = { 1: "52000", 2: "4800", 4: "3224.00", 5: "52000", 6: "754.00" };
  year = await json<TaxYear>(server.call("POST", `${path}/slips`, { body: { revision: year.revision, personId: rowan.id, type: "W2", issuer: "Example Bayside Freight", boxes } }), 201);
  await json<TaxYear>(server.call("POST", `${path}/slips/confirm`, { body: { revision: year.revision } }));
  await answer(path, rowan.id, SCREENING);
  return { rowan, path };
}

describe("Form 8938's answers", () => {
  it("asks someone in a state the U.S. thresholds, names the form on a Yes, and stores the answers only as themselves, in no log and no usage count", async () => {
    const { rowan, path } = await florida();
    let estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.result.people[0]!.questions).toContain("hasForeignAssets8938Us");
    expect(estimate.result.people[0]!.questions).not.toContain("hasForeignAssets8938");
    // $52,000 less the standard deduction of $16,100: tax $4,063 (Tax Table row $35,900-$35,950), refund $737.
    expect(lineOf(estimate, "F1040.34")).toBe("737");
    expect(await printed(path, rowan.id)).not.toContain(F8938);

    // A value that isn't yes or no is refused, naming the answer.
    let year = await json<TaxYear>(server.call("GET", path));
    const wrong = await server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: rowan.id, answers: { hasForeignAssets8938Us: "maybe" } } });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(await wrong.json())).toContain("hasForeignAssets8938Us");

    // Yes, saved with the logs watched: Form 8938 is named, and no amount changes.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await answer(path, rowan.id, { hasForeignAssets8938Us: true });
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.input.answers[rowan.id]).toMatchObject({ hasForeignAssets8938Us: true });
    expect(lineOf(estimate, "F1040.34")).toBe("737");
    expect(year.returns[0]!.steps).toMatchObject({ income: "done", finish: "done" });
    expect(await printed(path, rowan.id)).toContain(F8938);

    // Moved to Canada in September with $150,000 there, not meeting the presence-abroad test: the U.S. thresholds still,
    // so the Yes above names Form 8938 (the audit's O2).
    year = await json<TaxYear>(server.call("PUT", `${path}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: rowan.id, province: "ABROAD", residentAllYear: true }] } }));
    year = await answer(path, rowan.id, { hasForeignAssets8938: false, livedInUsPartYear: true, presenceAbroad8938: false, hasCanadianIncome: false });
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.result.people[0]!.questions).toEqual(expect.arrayContaining(["hasForeignAssets8938Us", "hasForeignAssets8938", "presenceAbroad8938"]));
    expect(year.returns[0]!.steps).toMatchObject({ finish: "done" });
    expect(await printed(path, rowan.id)).toContain(F8938);
    // Meeting it: the abroad thresholds, and $150,000 is under them.
    year = await answer(path, rowan.id, { presenceAbroad8938: true });
    expect(year.returns[0]!.steps).toMatchObject({ finish: "done" });
    expect(await printed(path, rowan.id)).not.toContain(F8938);
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => NEW_ANSWERS.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();

    // Stored once each, as the answer itself, in the answers table and nowhere else; the usage report is unchanged.
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (NEW_ANSWERS.test(JSON.stringify(row))) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding.sort()).toEqual(["answers.hasForeignAssets8938", "answers.hasForeignAssets8938Us", "answers.presenceAbroad8938"]);
    expect(await usage()).toBe(counted);
    expect(counted).not.toMatch(/8938|presence/i);
  });
});

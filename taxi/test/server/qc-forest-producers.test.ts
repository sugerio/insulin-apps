import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Quebec's measures for forest producers through the API (questions.yaml qcForestProducer, qc.yaml QC.scope), for 2025
// and 2026: the answer is saved as yes or no and nothing else, a yes refuses the Quebec return and its download, an
// unanswered question keeps the return from printing and says why, a no or a move out of Quebec changes nothing. The
// real rules and server; people, employers and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const QUESTION = "qcForestProducer";
const ASK = "Forest producers (Quebec)";
const MESSAGE =
  "Quebec's measures for forest producers aren't handled on the Quebec return by this app yet: income averaging for forest producers (form TP-726.30-V: the deduction from taxable income on line 297, point 21, the amounts deducted in earlier years that must be added back on line 276, point 8, and their effect on the health services fund contribution, Schedule F) and the property tax refund for forest producers (line 462, point 05, Schedule E, Part C)";

let server: TestServer;
afterEach(() => server.close());

/** Blank pages for each 2025 form (no 2026 form is out, so a 2026 download fetches none). */
const standIn: FormSource = {
  checkHash: false,
  async fetch(url) {
    const form = [...rulesFor("ca", 2025)!.forms.values()].find((each) => each.url === url || each.french?.url === url);
    if (!form) throw new Error(`Not a 2025 form: ${url}`);
    const pdf = await PDFDocument.create();
    for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
    return pdf.save();
  },
};

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** A Quebec employee: a T4 and its RL-1. */
const T4 = { 14: "58000", 17: "3500", 22: "7000", 26: "58000", 55: "250", 56: "58000" };
const RL1 = { A: "58000", B_A: "3500", E: "6500", G: "58000", H: "250", I: "58000" };

/**
 * Lucie, single in Quebec for `year`, with her slips, every other question answered as the engine assumes it, and the
 * slips confirmed; the forest producers' question left unanswered.
 */
async function lucie(year: Year): Promise<{ person: Person; key: string; revision: number }> {
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: "Lucie Pelletier", relationship: "self", birthDate: "1979-08-23" } }), 201);
  let taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year, country: "ca", people: [person.id] } }), 201);
  const key = taxYear.key;
  taxYear = await json<TaxYear>(
    server.call("PUT", `/api/years/${key}/personal-info`, { body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "QC", residentAllYear: true }] } }),
  );
  taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: taxYear.revision, personId: person.id, type: "T4", issuer: "Mélèze inc.", boxes: T4 } }), 201);
  taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: taxYear.revision, personId: person.id, type: "RL1", issuer: "Mélèze inc.", boxes: RL1 } }), 201);
  const own = (await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!;
  const assumed = Object.fromEntries(own.estimates.map((each) => [each.question, each.assumed]));
  taxYear = await json<TaxYear>(server.call("PUT", `/api/years/${key}/answers`, { body: { revision: taxYear.revision, personId: person.id, answers: assumed } }));
  taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips/confirm`, { body: { revision: taxYear.revision } }));
  return { person, key, revision: taxYear.revision };
}

const estimateOf = (key: string) => json<Estimate>(server.call("GET", `/api/years/${key}/estimate`));
const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id);
const download = (key: string, personId: string) => server.call("GET", `/api/years/${key}/returns/${personId}/forms`);
const save = async (key: string, revision: number, personId: string, answers: Record<string, unknown>, status = 200) =>
  json<TaxYear & { error?: { issues: { path: string; message: string }[] } }>(server.call("PUT", `/api/years/${key}/answers`, { body: { revision, personId, answers } }), status);
async function textOf(response: Response): Promise<string> {
  return (await textsOf(await response.arrayBuffer()))
    .flat()
    .map((item) => item.text)
    .join(" ")
    .replace(/\s+/g, " ");
}

describe("the forest producers' question through the API", () => {
  for (const year of YEARS) {
    it(`${year}: unanswered, the Quebec return isn't worked out and its download says why`, async () => {
      server = await startServer({ forms: standIn });
      const { person, key } = await lucie(year);
      const estimate = await estimateOf(key);
      expect(estimate.result.people[0]!.missing).toEqual([{ question: QUESTION, ask: ASK }]);
      expect(lineOf(estimate, "TP1.478")).toMatchObject({ value: null, status: "missing" });
      expect(lineOf(estimate, "T1.48400")?.status).toBe("complete");
      const refused = await json<{ error: { message: string } }>(download(key, person.id), 409);
      expect(refused.error.message).toContain(`Needed: ${ASK}.`);
      expect(refused.error.message).not.toContain(MESSAGE);
    });

    it(`${year}: a yes is saved as yes, refused on the estimate and the download, and still refused when the return is opened again`, async () => {
      server = await startServer({ forms: standIn });
      const { person, key, revision } = await lucie(year);
      // Yes or no only: never an amount, a year or a certificate number.
      const wrong = await save(key, revision, person.id, { [QUESTION]: "40000" }, 400);
      expect(wrong.error!.issues).toEqual([{ path: `answers.${QUESTION}`, message: "Answer yes or no" }]);
      await save(key, revision, person.id, { [QUESTION]: true });
      for (let opened = 0; opened < 2; opened += 1) {
        const estimate = await estimateOf(key);
        expect(estimate.input.answers[person.id]![QUESTION]).toBe(true);
        expect(estimate.result.people[0]!.unhandled).toEqual([MESSAGE]);
        expect(estimate.result.people[0]!.missing).toEqual([]);
        expect([lineOf(estimate, "TP1.478")?.value, lineOf(estimate, "TP1.479")?.value]).toEqual([null, null]);
        // The federal return is worked out all the same.
        expect(lineOf(estimate, "T1.15000")).toMatchObject({ value: "58000", status: "complete" });
        const refused = await json<{ error: { message: string } }>(download(key, person.id), 409);
        expect(refused.error.message).toContain(MESSAGE);
        // Opened again: the year and its returns as the browser reads them.
        const opened = await json<TaxYear>(server.call("GET", `/api/years/${key}`));
        expect(opened.returns.find((each) => each.personId === person.id)!.steps.finish).not.toBe("done");
      }
    });

    it(`${year}: after a yes, a no clears the refusal, and the download prints, listing the answer`, async () => {
      server = await startServer({ forms: standIn });
      const { person, key, revision } = await lucie(year);
      const yes = await save(key, revision, person.id, { [QUESTION]: true });
      await save(key, yes.revision, person.id, { [QUESTION]: false });
      const estimate = await estimateOf(key);
      expect(estimate.input.answers[person.id]![QUESTION]).toBe(false);
      expect(estimate.result.people[0]!.unhandled).toEqual([]);
      expect(lineOf(estimate, "TP1.478")?.status).toBe("complete");
      const printed = await download(key, person.id);
      expect(printed.status).toBe(200);
      const text = await textOf(printed);
      expect(text).toContain(`No ${ASK}`);
      expect(text).not.toContain("Quebec's measures for forest producers");
      if (year === 2026) expect(text).toMatch(/Revenu Québec: TP-1/);
    });

    it(`${year}: a yes saved while the return was Quebec's changes nothing once the person lives in Ontario`, async () => {
      server = await startServer({ forms: standIn });
      const { person, key, revision } = await lucie(year);
      let taxYear = await save(key, revision, person.id, { [QUESTION]: true });
      taxYear = await json<TaxYear>(
        server.call("PUT", `/api/years/${key}/personal-info`, { body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "ON", residentAllYear: true }] } }),
      );
      const estimate = await estimateOf(key);
      const own = estimate.result.people[0]!;
      expect(own.questions).not.toContain(QUESTION);
      expect(own.missing.map((each) => each.question)).not.toContain(QUESTION);
      expect(own.unhandled.join(" ")).not.toContain("forest producers");
      expect(lineOf(estimate, "TP1.478")).toBeUndefined();
      // The answer stays stored, unread.
      expect(estimate.input.answers[person.id]![QUESTION]).toBe(true);
      // The same Ontario return without it.
      await save(key, taxYear.revision, person.id, { [QUESTION]: null });
      const without = await estimateOf(key);
      expect(without.result.people[0]!.lines).toEqual(own.lines);
      expect(without.result.people[0]!.unhandled).toEqual(own.unhandled);
    });
  }
});

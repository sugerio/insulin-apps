import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A business with a permanent establishment outside the province or territory through the API (questions.yaml
// businessOutsideProvince, federal.yaml SCOPE.establishment, qc.yaml QC.scope), for 2025 and 2026: the answer is saved
// as yes or no and nothing else, a yes refuses the return (a Quebec resident's TP-1 too) and its download, an
// unanswered question keeps the return from printing and says why, and a no, or self-employment taken off, changes
// nothing. The real rules and server; people, employers and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const QUESTION = "businessOutsideProvince";
const ASK = "A place of business outside your province or territory, or outside Canada";
const MESSAGE = (year: Year) =>
  `A business with a permanent establishment outside the province or territory where you lived at the end of ${year} (or when you left Canada), or outside Canada, isn't handled by this app yet. Its income may have to be allocated on Form T2203, Provincial and Territorial Taxes for Multiple Jurisdictions, which replaces Form 428 and can add a federal surtax on income earned outside Canada or change the Quebec abatement. If you lived in Quebec and the establishment was elsewhere in Canada, Quebec's tax is worked out on form TP-22-V; if you lived elsewhere and it was in Quebec, you may also have to file a Quebec return, with form TP-25-V`;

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

const T4 = { 14: "42000", 16: "2400", 18: "690", 22: "5200", 24: "42000", 26: "42000" };
const T4_QC = { 14: "42000", 17: "2600", 22: "4300", 26: "42000", 55: "200", 56: "42000" };
const RL1 = { A: "42000", B_A: "2600", E: "4500", G: "42000", H: "200", I: "42000" };
const BUSINESS = { hasSelfEmployment: true, selfEmploymentKind: "business", selfEmploymentGross: "38000", selfEmploymentExpenses: "9000", businessCcaClass: "none" };

/**
 * Rowan, single in `province` for `year`, employed (a T4, and in Quebec its RL-1) and running a business, with every
 * other question answered as the engine assumes it (the questions with no default answered no: the logging tax
 * question, and in Quebec the forest producers') and the slips confirmed; this rule's question left unanswered.
 */
async function rowan(year: Year, province: "BC" | "QC"): Promise<{ person: Person; key: string; revision: number }> {
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: "Rowan Ashby", relationship: "self", birthDate: "1983-02-17" } }), 201);
  let taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year, country: "ca", people: [person.id] } }), 201);
  const key = taxYear.key;
  taxYear = await json<TaxYear>(
    server.call("PUT", `/api/years/${key}/personal-info`, { body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: person.id, province, residentAllYear: true }] } }),
  );
  const slip = async (type: string, boxes: Record<string, string>) =>
    (taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: taxYear.revision, personId: person.id, type, issuer: "Cedar Row Ltd.", boxes } }), 201));
  await slip("T4", province === "QC" ? T4_QC : T4);
  if (province === "QC") await slip("RL1", RL1);
  taxYear = await json<TaxYear>(server.call("PUT", `/api/years/${key}/answers`, { body: { revision: taxYear.revision, personId: person.id, answers: BUSINESS } }));
  const own = (await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!;
  const assumed = Object.fromEntries(own.estimates.map((each) => [each.question, each.assumed]));
  // A 2026 Quebec business is also asked about the six sectors of the health services fund (SUG-8324).
  const noDefault = province === "QC" ? { qcForestProducer: false, loggingTax: false, ...(year === 2026 ? { qcHsfSectorBusiness: "no" } : {}) } : { loggingTax: false };
  taxYear = await json<TaxYear>(server.call("PUT", `/api/years/${key}/answers`, { body: { revision: taxYear.revision, personId: person.id, answers: { ...assumed, ...noDefault } } }));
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

describe("the permanent establishment question through the API", () => {
  for (const year of YEARS) {
    for (const province of ["BC", "QC"] as const) {
      it(`${year}, ${province}: unanswered, the return isn't worked out and its download says why`, async () => {
        server = await startServer({ forms: standIn });
        const { person, key } = await rowan(year, province);
        const estimate = await estimateOf(key);
        expect(estimate.result.people[0]!.missing).toEqual([{ question: QUESTION, ask: ASK }]);
        expect(lineOf(estimate, "T1.15000")).toMatchObject({ value: null, status: "missing" });
        if (province === "QC") expect(lineOf(estimate, "TP1.478")).toMatchObject({ value: null, status: "missing" });
        const refused = await json<{ error: { message: string } }>(download(key, person.id), 409);
        expect(refused.error.message).toContain(`Needed: ${ASK}.`);
        expect(refused.error.message).not.toContain(MESSAGE(year));
      });

      it(`${year}, ${province}: a yes is saved as yes, refused on the estimate and the download, and still refused when the return is opened again`, async () => {
        server = await startServer({ forms: standIn });
        const { person, key, revision } = await rowan(year, province);
        // Yes or no only: never a place, an amount or a share.
        const wrong = await save(key, revision, person.id, { [QUESTION]: "New Brunswick" }, 400);
        expect(wrong.error!.issues).toEqual([{ path: `answers.${QUESTION}`, message: "Answer yes or no" }]);
        await save(key, revision, person.id, { [QUESTION]: true });
        for (let opened = 0; opened < 2; opened += 1) {
          const estimate = await estimateOf(key);
          expect(estimate.input.answers[person.id]![QUESTION]).toBe(true);
          expect(estimate.result.people[0]!.unhandled).toEqual([MESSAGE(year)]);
          expect(estimate.result.people[0]!.missing).toEqual([]);
          for (const id of ["T1.15000", "T1.26000", "T1.48400", "T1.48500"]) expect(lineOf(estimate, id)?.value, id).toBeNull();
          if (province === "QC") expect([lineOf(estimate, "TP1.478")?.value, lineOf(estimate, "TP1.479")?.value]).toEqual([null, null]);
          const refused = await json<{ error: { message: string } }>(download(key, person.id), 409);
          expect(refused.error.message).toContain(MESSAGE(year));
          // Opened again: the year and its returns as the browser reads them.
          const opened = await json<TaxYear>(server.call("GET", `/api/years/${key}`));
          expect(opened.returns.find((each) => each.personId === person.id)!.steps.finish).not.toBe("done");
        }
      });

      it(`${year}, ${province}: after a yes, a no clears the refusal, and the download prints, listing the answer`, async () => {
        server = await startServer({ forms: standIn });
        const { person, key, revision } = await rowan(year, province);
        const yes = await save(key, revision, person.id, { [QUESTION]: true });
        await save(key, yes.revision, person.id, { [QUESTION]: false });
        const estimate = await estimateOf(key);
        expect(estimate.input.answers[person.id]![QUESTION]).toBe(false);
        expect(estimate.result.people[0]!.unhandled).toEqual([]);
        expect(lineOf(estimate, "T1.15000")).toMatchObject({ value: "71000", status: "complete" });
        if (province === "QC") expect(lineOf(estimate, "TP1.478")?.status).toBe("complete");
        const printed = await download(key, person.id);
        expect(printed.status).toBe(200);
        const text = await textOf(printed);
        expect(text).toContain(`No ${ASK}`);
        expect(text).not.toContain("isn't handled by this app yet. Its income may have to be allocated on Form T2203");
        // The worksheet's line 42800 (outside Quebec) or 44000 (in Quebec) says such a return is refused, where it said
        // Form T2203 wasn't handled.
        expect(text).toContain(
          province === "QC"
            ? "where Form T2203 works out the abatement on Quebec's share of the income only, is refused (SCOPE.establishment)"
            : "which may need Form T2203 in place of Form 428, is refused (SCOPE.establishment)",
        );
        expect(text).not.toMatch(/Form T2203 \(a business with a permanent establishment outside Quebec\)(, which)? isn't handled/);
      });

      it(`${year}, ${province}: a yes saved, then self-employment taken off: not asked, and nothing refused`, async () => {
        server = await startServer({ forms: standIn });
        const { person, key, revision } = await rowan(year, province);
        const taxYear = await save(key, revision, person.id, { [QUESTION]: true });
        const off = await save(key, taxYear.revision, person.id, { hasSelfEmployment: false });
        const estimate = await estimateOf(key);
        const own = estimate.result.people[0]!;
        expect(own.questions).not.toContain(QUESTION);
        expect(own.missing.map((each) => each.question)).not.toContain(QUESTION);
        expect(own.unhandled).toEqual([]);
        expect(lineOf(estimate, "T1.15000")).toMatchObject({ value: "42000", status: "complete" });
        // The answer stays stored, unread: the same return without it is the same.
        expect(estimate.input.answers[person.id]![QUESTION]).toBe(true);
        await save(key, off.revision, person.id, { [QUESTION]: null });
        const without = await estimateOf(key);
        expect(without.input.answers[person.id]![QUESTION]).toBeUndefined();
        expect(without.result.people[0]!.lines).toEqual(own.lines);
      });
    }
  }
});

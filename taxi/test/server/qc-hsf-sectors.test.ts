import { afterEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The health services fund's six sectors through the API (rules/ca/2026/questions.yaml qcHsfSectorBusiness, qc.yaml
// QC.hsfSectorAsked and QC.newMeasures; SUG-8324): on a 2026 Quebec return with a business on Form T2125, the answer is
// saved as no or yes and nothing else, a yes refuses the TP-1 on the estimate and the download, and again once the
// return is opened again, an unanswered question keeps the return from printing and says why, and a no, a move to
// another province, self-employment taken off or farming chosen changes what a stale yes did. The real rules and
// server; people, employers and amounts are fictional.

const QUESTION = "qcHsfSectorBusiness";
const ASK = "Is any of this business's income from farming, fishing, forestry or logging, or a sawmill or pulp mill?";
const MESSAGE =
  "For 2026 and 2027, Québec announced that net income from farming, fishing, forestry and logging, sawmills (other than shingle and shake mills) and pulp mills will be left out of the income on which the health services fund contribution is paid (Schedule F). This app doesn't work it out on the Québec return yet";

let server: TestServer;
afterEach(() => server.close());

/** No 2026 form is out, so a 2026 download fetches none: it is the worksheet alone. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const T4_QC = { 14: "42000", 17: "2600", 22: "4300", 26: "42000", 55: "200", 56: "42000" };
const RL1 = { A: "42000", B_A: "2600", E: "4500", G: "42000", H: "200", I: "42000" };
const BUSINESS = { hasSelfEmployment: true, selfEmploymentKind: "business", selfEmploymentGross: "38000", selfEmploymentExpenses: "9000", businessCcaClass: "none" };

/**
 * Rosalie, single in Quebec for 2026, employed (a T4 and its RL-1) and running a business on Form T2125 that sells
 * sawlogs from a woodlot, with every other question answered as the engine assumes it (those with no default answered
 * no) and the slips confirmed; this question left unanswered.
 */
async function rosalie(): Promise<{ person: Person; key: string; revision: number }> {
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: "Rosalie Ferland", relationship: "self", birthDate: "1981-03-17" } }), 201);
  let taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "ca", people: [person.id] } }), 201);
  const key = taxYear.key;
  taxYear = await json<TaxYear>(
    server.call("PUT", `/api/years/${key}/personal-info`, { body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "QC", residentAllYear: true }] } }),
  );
  const slip = async (type: string, boxes: Record<string, string>) =>
    (taxYear = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: taxYear.revision, personId: person.id, type, issuer: "Cèdre Rouge Sawmill Inc.", boxes } }), 201));
  await slip("T4", T4_QC);
  await slip("RL1", RL1);
  taxYear = await json<TaxYear>(server.call("PUT", `/api/years/${key}/answers`, { body: { revision: taxYear.revision, personId: person.id, answers: BUSINESS } }));
  const own = (await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!;
  const assumed = Object.fromEntries(own.estimates.map((each) => [each.question, each.assumed]));
  const noDefault = { businessOutsideProvince: false, loggingTax: false, qcForestProducer: false };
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

describe("the six sectors question through the API, on a 2026 Quebec return", () => {
  it("unanswered: the TP-1 isn't worked out, the federal return is, and the download says why", async () => {
    server = await startServer({ forms: noForms });
    const { person, key } = await rosalie();
    const estimate = await estimateOf(key);
    expect(estimate.result.people[0]!.missing).toEqual([{ question: QUESTION, ask: ASK }]);
    expect(estimate.result.people[0]!.questions).toContain(QUESTION);
    expect(estimate.input.answers[person.id]![QUESTION]).toBeUndefined();
    expect(lineOf(estimate, "TP1.478")).toMatchObject({ value: null, status: "missing" });
    expect(lineOf(estimate, "T1.48400")?.status).toBe("complete");
    const refused = await json<{ error: { message: string } }>(download(key, person.id), 409);
    expect(refused.error.message).toContain(`Needed: ${ASK}`);
    expect(refused.error.message).not.toContain(MESSAGE);
  });

  it("stores no or yes only: never a boolean, an amount or an industry code", async () => {
    server = await startServer({ forms: noForms });
    const { person, key, revision } = await rosalie();
    for (const wrong of [true, false, "5000", "113110", "Yes", ""]) {
      const refused = await save(key, revision, person.id, { [QUESTION]: wrong }, 400);
      expect(refused.error!.issues).toEqual([{ path: `answers.${QUESTION}`, message: "Choose one of no, yes" }]);
    }
    const number = await save(key, revision, person.id, { [QUESTION]: 113110 }, 400);
    expect(number.error!.issues.map((each) => each.path)).toEqual([`answers.${QUESTION}`]);
    expect((await estimateOf(key)).input.answers[person.id]![QUESTION]).toBeUndefined();
  });

  // The ruling's cases (SUG-8322 figures, section 2) and the other kinds: each refused on the estimate and the download,
  // and again when the return is opened again; farming and fishing without being asked.
  for (const [facts, business, sectors] of [
    ["F3-1, a woodlot that sells sawlogs and pulpwood (business, Yes)", { selfEmploymentKind: "business", selfEmploymentGross: "38000", selfEmploymentExpenses: "9000" }, "yes"],
    ["F3-2, a forest nursery (business, Yes)", { selfEmploymentKind: "business", selfEmploymentGross: "61000", selfEmploymentExpenses: "24000" }, "yes"],
    ["F3-3b, a tree planter who also fells and skids timber (business, Yes)", { selfEmploymentKind: "business", selfEmploymentGross: "47000", selfEmploymentExpenses: "8000" }, "yes"],
    ["F3-4, a custom sawmill (business, Yes)", { selfEmploymentKind: "business", selfEmploymentGross: "83000", selfEmploymentExpenses: "41000" }, "yes"],
    ["a logger who chose professional income (Yes)", { selfEmploymentKind: "professional" }, "yes"],
    ["a woodlot owner who sells pulpwood on commission (Yes)", { selfEmploymentKind: "commission" }, "yes"],
    ["farming, not asked", { selfEmploymentKind: "farming" }, null],
    ["fishing, not asked", { selfEmploymentKind: "fishing" }, null],
  ] as const) {
    it(`${facts}: refused on the estimate and the download, and still refused when the return is opened again`, async () => {
      server = await startServer({ forms: noForms });
      const { person, key, revision } = await rosalie();
      await save(key, revision, person.id, { ...business, ...(sectors === null ? {} : { [QUESTION]: sectors }) });
      for (let opened = 0; opened < 2; opened += 1) {
        const estimate = await estimateOf(key);
        const own = estimate.result.people[0]!;
        expect(estimate.input.answers[person.id]![QUESTION]).toBe(sectors ?? undefined);
        if (sectors === null) expect(own.questions).not.toContain(QUESTION);
        else expect(own.questions).toContain(QUESTION);
        expect(own.unhandled).toEqual([MESSAGE]);
        expect(own.missing).toEqual([]);
        expect([lineOf(estimate, "TP1.478")?.value, lineOf(estimate, "TP1.479")?.value]).toEqual([null, null]);
        expect(lineOf(estimate, "T1.48400")?.status).toBe("complete");
        const refused = await json<{ error: { message: string } }>(download(key, person.id), 409);
        expect(refused.error.message).toContain(MESSAGE);
        // Opened again: the year and its returns as the browser reads them.
        const reopened = await json<TaxYear>(server.call("GET", `/api/years/${key}`));
        expect(reopened.returns.find((each) => each.personId === person.id)!.steps.finish).not.toBe("done");
      }
    });
  }

  for (const [facts, business] of [
    ["F3-3, a tree planter who cuts no timber (No)", { selfEmploymentGross: "47000", selfEmploymentExpenses: "8000" }],
    ["F3-4c, a shingle mill (No)", { selfEmploymentGross: "72000", selfEmploymentExpenses: "35000" }],
  ] as const) {
    it(`${facts}: the TP-1 is worked out, and the download is the worksheet`, async () => {
      server = await startServer({ forms: noForms });
      const { person, key, revision } = await rosalie();
      await save(key, revision, person.id, { ...business, [QUESTION]: "no" });
      const estimate = await estimateOf(key);
      expect(estimate.input.answers[person.id]![QUESTION]).toBe("no");
      expect(estimate.result.people[0]!.unhandled).toEqual([]);
      expect(estimate.result.people[0]!.missing).toEqual([]);
      for (const id of ["TP1.478", "TP1.479"]) expect(lineOf(estimate, id)?.status, id).toBe("complete");
      expect((await download(key, person.id)).status).toBe(200);
    });
  }

  it("after a yes, a no clears the refusal: the TP-1 is worked out, and the download is the worksheet, listing the answer", async () => {
    server = await startServer({ forms: noForms });
    const { person, key, revision } = await rosalie();
    const yes = await save(key, revision, person.id, { [QUESTION]: "yes" });
    await save(key, yes.revision, person.id, { [QUESTION]: "no" });
    const estimate = await estimateOf(key);
    expect(estimate.input.answers[person.id]![QUESTION]).toBe("no");
    expect(estimate.result.people[0]!.unhandled).toEqual([]);
    expect(estimate.result.people[0]!.missing).toEqual([]);
    for (const id of ["TP1.478", "TP1.479"]) expect(lineOf(estimate, id)?.status, id).toBe("complete");
    const printed = await download(key, person.id);
    expect(printed.status).toBe(200);
    const text = await textOf(printed);
    expect(text).toContain(ASK);
    expect(text).not.toContain(MESSAGE);
  });

  it("a yes saved, then self-employment taken off: not asked, and nothing refused", async () => {
    server = await startServer({ forms: noForms });
    const { person, key, revision } = await rosalie();
    const yes = await save(key, revision, person.id, { [QUESTION]: "yes" });
    // Without the business, the work premium is reached: no designated child, not a student (SUG-11606).
    const off = await save(key, yes.revision, person.id, { hasSelfEmployment: false, qcWorkPremiumChild: false, qcWorkPremiumStudent: "no" });
    const estimate = await estimateOf(key);
    const own = estimate.result.people[0]!;
    expect(own.questions).not.toContain(QUESTION);
    expect(own.missing.map((each) => each.question)).not.toContain(QUESTION);
    expect(own.unhandled).toEqual([]);
    expect(lineOf(estimate, "TP1.478")?.status).toBe("complete");
    // The answer stays stored, unread: the same return without it is the same.
    expect(estimate.input.answers[person.id]![QUESTION]).toBe("yes");
    await save(key, off.revision, person.id, { [QUESTION]: null });
    const without = await estimateOf(key);
    expect(without.input.answers[person.id]![QUESTION]).toBeUndefined();
    expect(without.result.people[0]!.lines).toEqual(own.lines);
  });

  it("a yes saved, then the return moved to Ontario: not asked, and not refused for it", async () => {
    server = await startServer({ forms: noForms });
    const { person, key, revision } = await rosalie();
    const yes = await save(key, revision, person.id, { [QUESTION]: "yes" });
    const moved = await json<TaxYear>(
      server.call("PUT", `/api/years/${key}/personal-info`, {
        body: { revision: yes.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "ON", residentAllYear: true }] },
      }),
    );
    const estimate = await estimateOf(key);
    const own = estimate.result.people[0]!;
    expect(own.questions).not.toContain(QUESTION);
    expect(own.missing.map((each) => each.question)).not.toContain(QUESTION);
    // Only what Rosalie's Quebec T4 gives a resident of Ontario (QPP and PPIP on it) is said, never this refusal.
    expect(own.unhandled).not.toContain(MESSAGE);
    expect(estimate.input.answers[person.id]![QUESTION]).toBe("yes");
    // The same Ontario return without the answer is the same.
    await save(key, moved.revision, person.id, { [QUESTION]: null });
    const without = (await estimateOf(key)).result.people[0]!;
    expect(without.lines).toEqual(own.lines);
    expect(without.unhandled).toEqual(own.unhandled);
  });

  it("a yes keeps its refusal when the kind changes to professional or commission; farming hides the question, with farming's own refusal", async () => {
    server = await startServer({ forms: noForms });
    const { person, key, revision } = await rosalie();
    let taxYear = await save(key, revision, person.id, { [QUESTION]: "yes" });
    for (const kind of ["professional", "commission"]) {
      taxYear = await save(key, taxYear.revision, person.id, { selfEmploymentKind: kind });
      const own = (await estimateOf(key)).result.people[0]!;
      expect(own.questions, kind).toContain(QUESTION);
      expect(own.unhandled, kind).toEqual([MESSAGE]);
    }
    taxYear = await save(key, taxYear.revision, person.id, { selfEmploymentKind: "farming" });
    const farming = (await estimateOf(key)).result.people[0]!;
    expect(farming.questions).not.toContain(QUESTION);
    expect(farming.unhandled).toEqual([MESSAGE]);
    await save(key, taxYear.revision, person.id, { [QUESTION]: null });
    expect((await estimateOf(key)).result.people[0]!.lines).toEqual(farming.lines);
  });

  it("isn't a question of a 2025 return", async () => {
    server = await startServer({ forms: noForms });
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: "Rosalie Ferland", relationship: "self", birthDate: "1981-03-17" } }), 201);
    const taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "ca", people: [person.id] } }), 201);
    const refused = await save(taxYear.key, taxYear.revision, person.id, { ...BUSINESS, [QUESTION]: "no" }, 400);
    expect(refused.error!.issues).toEqual([{ path: `answers.${QUESTION}`, message: "Not a question of this year" }]);
  });
});

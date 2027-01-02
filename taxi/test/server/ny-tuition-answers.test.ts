import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase } from "../support/golden.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// New York's college tuition credit on its own test through the API (SUG-12031, incident SUG-12028 F2 and F10; Figures
// SUG-12029): a return saved before New York's own yes/no was asked reaches it unanswered, lists it as missing for the
// person or dependant it is about, and doesn't print; once every question it reaches is answered (Yes reaches the
// amount), it is worked out as the golden case says and prints. Only the yes/no is stored, and no answer goes in a log
// line or the usage report. Someone another taxpayer can claim is asked, after their tuition, whether that taxpayer lists
// them on a New York return (IT-272 question 1, SUG-9190), in the same way.

let server: TestServer;
afterEach(() => server.close());

/** Blank pages in a form's place: the official PDFs are never committed. */
async function blank(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

/** Of the 2026 forms only New York's posted ones are out: printing downloads them, here stand-ins of blank pages. */
const nyForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    if (url.startsWith("https://www.tax.ny.gov/pdf/2026/")) return blank(6);
    throw new Error(`No other 2026 form is out: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: nyForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const golden = (name: string) => goldenCase<Golden>(`us-2026/${name}`);

/** A golden case's people, answers and slips, entered through the API without the answers `leave` names, slips confirmed. */
async function enter(each: Golden, leave: Record<string, string[]>) {
  const input = each.input;
  const ids: Record<string, string> = {};
  for (const one of input.people) ids[one.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: one.name, relationship: one.role, birthDate: one.birthDate } }), 201)).id;
  for (const one of input.family.dependants) ids[one.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: one.name, relationship: "child", birthDate: one.birthDate } }), 201)).id;
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: input.family.maritalStatus, adults: input.people.map((one) => ({ personId: ids[one.id], province: one.province, residentAllYear: true })) },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answersOf: Record<string, Record<string, string | boolean>> = { ...input.answers };
  for (const one of input.family.dependants) answersOf[one.id] = one.answers ?? {};
  for (const [who, answers] of Object.entries(answersOf)) {
    const kept = Object.fromEntries(Object.entries(answers).filter(([id]) => !(leave[who] ?? []).includes(id)));
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[who], answers: kept } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  const state = { year };
  return {
    ids,
    state,
    saved: async (who: string, answers: Record<string, string | boolean>) => {
      state.year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: state.year.revision, personId: ids[who], answers } }));
    },
    estimate: () => json<Estimate>(server.call("GET", "/api/years/2026-us/estimate")),
    forms: () => server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`),
    stored: async (who: string) =>
      (
        await server.db
          .prepare("SELECT question, value FROM answers WHERE person_id = ? AND question IN ('nyTuitionPaid', 'nyTuition', 'nyStudentTuitionPaid', 'nyStudentTuition', 'nyClaimedAsDependent') ORDER BY question")
          .bind(ids[who])
          .all<{ question: string; value: string }>()
      ).results,
  };
}

/** What is missing on each adult's return and about each dependant, by the golden case's ids. */
function missingOf(estimate: Estimate, ids: Record<string, string>) {
  const key = (id: string) => Object.entries(ids).find(([, value]) => value === id)![0];
  return Object.fromEntries([
    ...estimate.result.people.map((person) => [key(person.personId), person.missing.map((each) => each.question)] as const),
    ...estimate.result.dependants.map((dependant) => [key(dependant.dependantId), dependant.missing.map((each) => each.question)] as const),
  ]);
}
/**
 * Lines of a return: a result line from the estimate, any other from the estimate's own input, as the page explains a
 * number (shared/estimate.ts), each with its status.
 */
const linesOf = (estimate: Estimate, personId: string, ids: string[]) => {
  const lines = estimate.result.people.find((person) => person.personId === personId)!.lines;
  const evaluation = new Evaluation(rulesFor("us", 2026)!, estimate.input);
  return Object.fromEntries(
    ids.map((id) => {
      const line = lines.find((each) => each.id === id) ?? { ...evaluation.line(personId, id), value: evaluation.line(personId, id).value?.toString() ?? null };
      return [id, line.status === "complete" ? line.value : line.status];
    }),
  );
};
/** IT-272's lines, line 68, and the result lines after it (76 and 78, from the estimate itself). */
const LINES = ["NYS.ownTuition", "IT272.3", "IT272.credit", "IT201.68", "IT201.76", "IT201.78"];

describe("New York's college tuition questions through the API", () => {
  it("ask an adult whose federal education amount is 0, then the amount on Yes, and print once answered", async () => {
    // Her own $3,000 at an occupational school outside federal aid (her educationExpenses 0), and Sky's $5,000 on the
    // federal route (ny-tuition-own-federal-zero.json), saved before New York's own question was asked.
    const each = golden("ny-tuition-own-federal-zero");
    const ret = await enter(each, { p1: ["nyTuitionPaid", "nyTuition"] });
    expect(missingOf(await ret.estimate(), ret.ids)).toEqual({ p1: ["nyTuitionPaid"], d1: [] });
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ credits: "todo", finish: "todo" });
    const refused = await ret.forms();
    expect(refused.status).toBe(409);

    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    await ret.saved("p1", { nyTuitionPaid: true });
    // Yes reaches the amount, which the return waits for.
    expect(missingOf(await ret.estimate(), ret.ids)).toEqual({ p1: ["nyTuition"], d1: [] });
    expect((await ret.forms()).status).toBe(409);
    await ret.saved("p1", { nyTuition: "3000" });
    const now = await ret.estimate();
    expect(missingOf(now, ret.ids)).toEqual({ p1: [], d1: [] });
    expect(linesOf(now, ret.ids.p1!, LINES)).toEqual(Object.fromEntries(LINES.map((id) => [id, each.expected.p1![id]])));
    expect(linesOf(now, ret.ids.p1!, ["IT272.3", "IT201.68"])).toEqual({ "IT272.3": "8000", "IT201.68": "320" });
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ credits: "done" });
    // The usage report counts no answer (before printing, which keeps the forms it downloads: storage_bytes).
    expect(await usage()).toBe(counted);
    const printed = await ret.forms();
    expect(printed.status, await printed.clone().text()).toBe(200);
    expect(printed.headers.get("content-type")).toBe("application/pdf");

    // Stored: the yes/no as a boolean, the amount as entered; nothing in a log line or the usage report.
    expect(await ret.stored("p1")).toEqual([
      { question: "nyTuition", value: '"3000"' },
      { question: "nyTuitionPaid", value: "true" },
    ]);
    expect(now.input.answers[ret.ids.p1!]).toMatchObject({ nyTuitionPaid: true, nyTuition: "3000" });
    const said = logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call));
    expect(said.filter((text) => /nyTuition|nyStudentTuition|tuition/i.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    expect(counted.toLowerCase()).not.toMatch(/tuition|answer/);
  }, 60_000);

  it("ask a dependant with no federal amount on Personal info, under their name, then the amount on Yes, whatever their age", async () => {
    // Ada, 13, at a Regents-approved community college: the federal amount isn't asked under 14
    // (ny-tuition-dependant-under-14.json).
    const each = golden("ny-tuition-dependant-under-14");
    const ret = await enter(each, { d1: ["nyStudentTuitionPaid", "nyStudentTuition"] });
    expect(missingOf(await ret.estimate(), ret.ids)).toEqual({ p1: [], d1: ["nyStudentTuitionPaid"] });
    // A dependant's questions are on Personal info, which isn't done until they are answered.
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ personal: "todo", finish: "todo" });
    expect((await ret.forms()).status).toBe(409);

    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    await ret.saved("d1", { nyStudentTuitionPaid: true });
    expect(missingOf(await ret.estimate(), ret.ids)).toEqual({ p1: [], d1: ["nyStudentTuition"] });
    expect((await ret.forms()).status).toBe(409);
    await ret.saved("d1", { nyStudentTuition: "1500" });
    const now = await ret.estimate();
    expect(missingOf(now, ret.ids)).toEqual({ p1: [], d1: [] });
    expect(linesOf(now, ret.ids.p1!, LINES)).toEqual(Object.fromEntries(LINES.map((id) => [id, each.expected.p1![id]])));
    expect(linesOf(now, ret.ids.p1!, ["IT272.3", "IT272.credit", "IT201.68"])).toEqual({ "IT272.3": "1500", "IT272.credit": "200", "IT201.68": "200" });
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ personal: "done" });
    expect((await ret.forms()).status).toBe(200);
    expect(await ret.stored("d1")).toEqual([
      { question: "nyStudentTuition", value: '"1500"' },
      { question: "nyStudentTuitionPaid", value: "true" },
    ]);
    const said = logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call));
    expect(said.filter((text) => /nyStudentTuition|tuition|1500/i.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();

    // No: the amount isn't asked, and an amount kept from before isn't read.
    await ret.saved("d1", { nyStudentTuitionPaid: false });
    const no = await ret.estimate();
    expect(missingOf(no, ret.ids)).toEqual({ p1: [], d1: [] });
    expect(no.result.dependants[0]!.questions).not.toContain("nyStudentTuition");
    expect(linesOf(no, ret.ids.p1!, ["IT272.3", "IT201.68"])).toEqual({ "IT272.3": "0", "IT201.68": "0" });
  }, 60_000);

  it("ask someone who can be claimed, with tuition, whether another taxpayer lists them on a New York return, and print once answered (SUG-9190)", async () => {
    // Lea, 21, whom a parent can claim, with $6,000 of her own tuition (ny-tuition-claimable-not-claimed.json), saved
    // before New York's question was asked.
    const each = golden("ny-tuition-claimable-not-claimed");
    const ret = await enter(each, { p1: ["nyClaimedAsDependent"] });
    expect(missingOf(await ret.estimate(), ret.ids)).toEqual({ p1: ["nyClaimedAsDependent"] });
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ credits: "todo", finish: "todo" });
    expect((await ret.forms()).status).toBe(409);

    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    // No: the credit, 4% of her tuition, as the golden case says.
    await ret.saved("p1", { nyClaimedAsDependent: false });
    const now = await ret.estimate();
    expect(missingOf(now, ret.ids)).toEqual({ p1: [] });
    const credit = [...LINES.slice(1), "NYS.claimedOnNyReturn", "IT201.80"];
    expect(linesOf(now, ret.ids.p1!, credit)).toEqual(Object.fromEntries(credit.map((id) => [id, each.expected.p1![id]])));
    expect(linesOf(now, ret.ids.p1!, ["IT272.credit", "IT201.68", "IT201.80"])).toEqual({ "IT272.credit": "240", "IT201.68": "240", "IT201.80": "0" });
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ credits: "done" });
    expect(await usage()).toBe(counted);
    const printed = await ret.forms();
    expect(printed.status, await printed.clone().text()).toBe(200);
    expect(printed.headers.get("content-type")).toBe("application/pdf");
    // Stored: the yes/no as a boolean, and nothing of it in a log line or the usage report.
    expect((await ret.stored("p1")).find((row) => row.question === "nyClaimedAsDependent")).toEqual({ question: "nyClaimedAsDependent", value: "false" });
    const said = logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call));
    expect(said.filter((text) => /nyClaimedAsDependent|dependent/i.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    expect(counted.toLowerCase()).not.toMatch(/claimed|dependent|answer/);

    // Yes, listed on her parent's New York return: no credit, and the return still prints, without Form IT-272.
    await ret.saved("p1", { nyClaimedAsDependent: true });
    const yes = await ret.estimate();
    expect(missingOf(yes, ret.ids)).toEqual({ p1: [] });
    expect(linesOf(yes, ret.ids.p1!, ["IT272.3", "IT272.credit", "IT201.68", "IT201.76", "IT201.80"])).toEqual({ "IT272.3": "6000", "IT272.credit": "0", "IT201.68": "0", "IT201.76": "400", "IT201.80": "85" });
    expect((await ret.forms()).status).toBe(200);
  }, 60_000);
});

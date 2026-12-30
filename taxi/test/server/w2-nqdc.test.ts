import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, ReadResult, SlipList, TaxYear } from "#shared";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { promptFor, type ReadContext, type ReadOutcome, type SlipReader } from "../../src/app/server/lib/reader.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A W-2's box NQ (rules/us/2025/slips.yaml, `asked`): the part of box 1 that is a pension or annuity from a nonqualified
// deferred compensation plan or a nongovernmental 457(b) plan, which goes on Schedule 1, line 8t (SUG-8916 D4). It isn't
// printed on the form, so the person enters it and AI reading leaves it: needed when box 11 has an amount (0 is an
// answer, an empty box isn't), never more than box 1, and 0 when left empty on any other W-2. A W-2 saved before it was
// asked, with an amount in box 11, keeps its return from being worked out until it is entered.

let server: TestServer;
let answers: ReadOutcome[];
let contexts: ReadContext[];
const reader: SlipReader = {
  async read(_file, context) {
    contexts.push(context);
    return answers.shift() ?? { kind: "read", taxYear: 2025, slips: [], model: "test-model" };
  },
};
beforeEach(async () => {
  answers = [];
  contexts = [];
  server = await startServer({ now: () => 1_767_225_600_000, reader: () => reader });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Refusal = { error: { message: string; issues: { path: string; message: string }[] } };

/** Ray alone in a 2025 US year, single, in Florida, with the answers the EIC reads. */
async function florida(): Promise<{ ray: Person; key: string; revision: number }> {
  const ray = await json<Person>(server.call("POST", "/api/people", { body: { name: "Ray Dunn", relationship: "self", birthDate: "1996-04-04" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [ray.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", `/api/years/${year.key}/personal-info`, {
      body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: ray.id, province: "FL", residentAllYear: true }] },
    }),
  );
  // In Florida all year: line 1a doesn't take income from Canada (foreign.yaml US.livedAbroad).
  year = await json<TaxYear>(server.call("PUT", `/api/years/${year.key}/answers`, { body: { revision: year.revision, personId: ray.id, answers: { livedAbroadPartYear: false, hasForeignIncomeOrFunds: false } } }));
  return { ray, key: year.key, revision: year.revision };
}

/** The incident's W-2: $9,000 in box 1, all a nonqualified plan distribution, box 11 $9,000, boxes 3 and 5 0. */
const W2 = { 1: "9000", 2: "0", 3: "0", 5: "0", 11: "9000" };
const NQ_LABEL = "Of box 1, a pension or annuity from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan";

/** A line of the year's return as the estimate's input works it out, with its status. */
async function lines(key: string, personId: string, ids: string[]): Promise<{ value: string | null; status: string }[]> {
  const estimate = await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`));
  const evaluation = new Evaluation(rulesFor("us", 2025)!, estimate.input);
  return ids.map((id) => {
    const line = evaluation.line(personId, id);
    return { value: line.value?.toString() ?? null, status: line.status };
  });
}

describe("a W-2's box NQ, the part of box 1 that is a pension from a nonqualified plan", () => {
  it("is needed when box 11 has an amount, can't be more than box 1, and moves box 1 to Schedule 1 line 8t once entered", async () => {
    const { ray, key, revision } = await florida();
    const add = (boxes: Record<string, string>, status: number) =>
      json<TaxYear & Refusal>(server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: ray.id, type: "W2", issuer: "Former Employer", boxes } }), status);

    const needed = await add(W2, 400);
    expect(needed.error.issues).toEqual([{ path: "boxes.NQ", message: "Box 11 has an amount, so enter this: 0 if none of it applies" }]);
    const over = await add({ ...W2, NQ: "9000.01" }, 400);
    expect(over.error.issues).toEqual([{ path: "boxes.NQ", message: "Can't be more than box 1 (Wages, tips, other compensation)" }]);
    expect((await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips).toEqual([]);

    await add({ ...W2, NQ: "9000" }, 201);
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ ...W2, NQ: "9000" });
    expect((await lines(key, ray.id, ["F1040.1a", "S1.8t", "F1040.8", "F1040.11a", "US.earnedIncome"])).map((line) => line.value)).toEqual(["0", "9000", "9000", "9000", "0"]);
  });

  it("is 0 when left empty on a W-2 with nothing in box 11, and 0 is an answer when box 11 is deferred pay that vested", async () => {
    const { ray, key, revision } = await florida();
    const added = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: ray.id, type: "W2", issuer: "Harbor Co", boxes: { 1: "50000", 2: "5000", 3: "50000", 5: "50000" } } }),
      201,
    );
    expect((await lines(key, ray.id, ["F1040.1a", "S1.8t"])).map((line) => line.value)).toEqual(["50000", "0"]);
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    await json<TaxYear>(
      server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: added.revision, boxes: { 1: "50000", 2: "5000", 3: "65000", 5: "65000", 11: "15000", NQ: "0" } } }),
    );
    expect(await lines(key, ray.id, ["F1040.1a", "S1.8t"])).toEqual([
      { value: "50000", status: "complete" },
      { value: "0", status: "complete" },
    ]);
  });

  it("asks for it on a W-2 saved before it was asked, with an amount in box 11: the return is complete only once it is entered", async () => {
    const { ray, key, revision } = await florida();
    let year = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: ray.id, type: "W2", issuer: "Former Employer", boxes: { 1: "9000" } } }),
      201,
    );
    let [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    year = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips/confirm`, { body: { revision: year.revision, personId: ray.id } }));
    // As a release before box NQ stored it: box 11 with its amount, confirmed, and no box NQ.
    await server.db.prepare("UPDATE slips SET boxes = ? WHERE id = ?").bind(JSON.stringify(W2), slip!.id).run();
    year = await json<TaxYear>(server.call("GET", `/api/years/${key}`));
    expect(year.returns[0]!.steps.confirm).toBe("todo");
    expect(year.returns[0]!.steps.finish).toBe("todo");

    // Not read as 0: the lines that read it aren't worked out, and the return names what is needed, at Confirm.
    expect(await lines(key, ray.id, ["F1040.1a", "S1.8t"])).toEqual([
      { value: null, status: "missing" },
      { value: null, status: "missing" },
    ]);
    const estimate = await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`));
    const person = estimate.result.people[0]!;
    // (The questions the year hasn't been asked yet are missing too.)
    expect(person.missing.filter((item) => item.question.startsWith("slips."))).toEqual([{ question: `slips.${slip!.id}.boxes.NQ`, ask: `W-2 from Former Employer: ${NQ_LABEL}` }]);
    const slips = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    const blockers = printBlockers({ rules: rulesFor("us", 2025)!, issues: year.issues, answers: estimate.input.answers, slips }, person);
    expect(blockers.filter((blocker) => blocker.text.startsWith("Needed: W-2"))).toEqual([{ text: `Needed: W-2 from Former Employer: ${NQ_LABEL}.`, confirm: true }]);

    // Entered, the slip is to confirm again; confirmed, the return is worked out.
    year = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: year.revision, boxes: { ...W2, NQ: "9000" } } }));
    [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.status).toBe("unconfirmed");
    year = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips/confirm`, { body: { revision: year.revision, personId: ray.id } }));
    expect(year.returns[0]!.steps.confirm).toBe("done");
    expect((await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!.missing.filter((item) => item.question.startsWith("slips."))).toEqual([]);
    expect(await lines(key, ray.id, ["F1040.1a", "S1.8t"])).toEqual([
      { value: "0", status: "complete" },
      { value: "9000", status: "complete" },
    ]);
  });

  it("is left to the person by AI reading, which isn't asked for it, and a W-2 read with box 11 isn't confirmed without it", async () => {
    const { ray, key } = await florida();
    answers.push({
      kind: "read",
      taxYear: 2025,
      slips: [{ type: "W2", person: "RAY DUNN", issuer: "Former Employer", boxes: { 1: "9000.00", 3: "0", 5: "0", 11: "9000.00", NQ: "9000" }, unsure: ["NQ"] }],
      model: "test-model",
    });
    const pdf = new TextEncoder().encode("%PDF-1.4\n% w2\n%%EOF\n") as Uint8Array<ArrayBuffer>;
    const result = await json<ReadResult>(
      server.call("POST", `/api/years/${key}/documents`, { raw: pdf, headers: { "Content-Type": "application/pdf", "X-File-Name": "w2.pdf", "X-Person-Id": ray.id } }),
    );
    expect(result.status).toBe("read");
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ 1: "9000", 3: "0", 5: "0", 11: "9000" });
    expect(slip!.unsure).toEqual([]);
    const prompt = promptFor(contexts[0]!);
    expect(prompt).toContain("11 (Nonqualified plans)");
    expect(prompt).not.toContain("NQ");
    // W-2 code Z names a nonqualified deferred compensation plan of its own (SUG-9845): box NQ's words aren't there.
    expect(prompt).not.toContain(NQ_LABEL);

    const year = await json<TaxYear>(server.call("GET", `/api/years/${key}`));
    const refused = await json<Refusal>(server.call("POST", `/api/years/${key}/slips/confirm`, { body: { revision: year.revision, personId: ray.id } }), 400);
    expect(refused.error.message).toBe(`W-2 from Former Employer: ${NQ_LABEL} (box 11 has an amount). Enter it before confirming, 0 if none of it applies.`);
    expect(refused.error.issues).toEqual([{ path: `slips.${slip!.id}.boxes.NQ`, message: "Needed: enter it, 0 if none of it applies" }]);
  });

  it("is stored as the W-2's box and nowhere else, kept out of the logs, and not in the usage report", async () => {
    const { ray, key, revision } = await florida();
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const year = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: ray.id, type: "W2", issuer: "Former Employer", boxes: { 1: "5000", 11: "4321.98", NQ: "4321.98" } } }),
      201,
    );
    await json<TaxYear>(server.call("POST", `/api/years/${key}/slips/confirm`, { body: { revision: year.revision, personId: ray.id } }));
    await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`));
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes("4321.98"))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (
      await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()
    ).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("4321.98")) holding.push(`${table}.${String(row.type ?? row.id)}`);
    }
    // Box 11 holds the same amount here, on the same slip: the slip's boxes are its only copy.
    expect(holding).toEqual(["slips.W2"]);
    // The report counts profiles, people, years, returns, documents, shares and sizes: a slip and its boxes change none.
    expect(await usage()).toBe(counted);
    expect(counted.toLowerCase()).not.toMatch(/nq|nonqualified|slip|box/);
  });
});

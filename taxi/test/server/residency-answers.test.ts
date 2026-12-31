import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// Where each adult lived in 2026 (SUG-12314), through the API: someone who didn't live all year in their state on
// December 31 is asked each state they lived in, in order, and the day each move's period starts (a date answer). Chengjun
// Yuan approved storing the states and the dates (SUG-12266, card f911a17a); they are kept as given, with the year, in
// the answers alone, never logged or counted. Illinois prepares a full-year resident's return only, so its return is
// still refused, now naming the state lived in on January 1, and isn't printed. The couple of the golden case
// il-joint-children-k12 is fictional; the spouse's history is invented.

let server: TestServer;
afterEach(() => server.close());

/** No 2026 form is out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const golden = goldenCase("us-2026/il-joint-children-k12") as { input: EngineInput };
const HISTORY = ["residence1State", "residence2State", "residence2From"];

/** The golden case's couple and children in Illinois, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201)).id;
  }
  for (const each of golden.input.family.dependants) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201)).id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "IL", residentAllYear: true })) },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
  for (const each of golden.input.family.dependants) answers[each.id] = structuredClone(each.answers) as Record<string, string | boolean>;
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

const save = (year: TaxYear, personId: string, answers: Record<string, unknown>) => server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId, answers } });

/** The rows of every table that hold `text`, as `<table>.<question or id>`. */
async function holding(text: string): Promise<string[]> {
  const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
  const found: string[] = [];
  for (const table of tables) {
    const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
    for (const row of rows) if (JSON.stringify(row).includes(text)) found.push(`${table}.${String(row.question ?? row.id)}`);
  }
  return found.sort();
}

describe("where each adult lived in 2026, through the API", () => {
  it("asks a mover's states and days, refuses a malformed date, keeps them as given and nowhere else, and still refuses Illinois's return by name", async () => {
    let { ids, year } = await enter();
    const p2 = ids.p2!;
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    expect(estimate.result.people.flatMap((person) => person.questions)).not.toContain("residence1State");
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");

    // The spouse didn't live all year in Illinois: where they lived is asked of them, and the joint return is refused.
    year = await json<TaxYear>(save(year, p2, { livedInStateAllYear: false }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const spouse = () => estimate.result.people.find((each) => each.personId === p2)!;
    const self = () => estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(spouse().missing.map((each) => each.question)).toEqual(HISTORY);
    expect(self().unhandled).toContain("Your spouse didn't live in Illinois all of 2026: you file Form IL-1040 with Schedule NR, which Taxi doesn't prepare");

    // A date that isn't a day of 2026 as YYYY-MM-DD, or a state that isn't a code, is refused (400) naming the answer, and nothing is saved.
    for (const [answers, path] of [
      [{ residence2From: "2026-02-29" }, "answers.residence2From"],
      [{ residence2From: "2026-13-01" }, "answers.residence2From"],
      [{ residence2From: "June 15, 2026" }, "answers.residence2From"],
      [{ residence2From: "2025-06-15" }, "answers.residence2From"],
      [{ residence2From: "" }, "answers.residence2From"],
      [{ residence1State: "Ohio" }, "answers.residence1State"],
    ] as const) {
      const refused = await json<{ error: { code: string; issues: { path: string; message: string }[] } }>(save(year, p2, answers), 400);
      expect(refused.error.issues.map((issue) => issue.path), JSON.stringify(answers)).toEqual([path]);
    }
    expect((await json<{ error: { code: string } }>(save(year, p2, { residence2From: 20260615 }), 400)).error.code).toBe("validation_failed");
    expect(await holding("residence")).toEqual([]);

    // Ohio until June 14, Illinois from June 15: saved with the logs watched.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(save(year, p2, { residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    expect(estimate.input.answers[p2]).toMatchObject({ livedInStateAllYear: false, residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" });
    expect(spouse().missing).toEqual([]);
    expect(spouse().questions).toEqual(expect.arrayContaining(HISTORY));
    expect(spouse().questions).not.toContain("residence3State");
    // Illinois prepares no part-year return: refused, naming Ohio, and not printed (409).
    const named = "Your spouse didn't live in Illinois all of 2026, and lived in Ohio on January 1: you file Form IL-1040 with Schedule NR, which Taxi doesn't prepare";
    expect(self().unhandled).toContain(named);
    expect(self().lines.find((line) => line.id === "IL1040.41")!.value).toBeNull();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.message).toContain("lived in Ohio on January 1");
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /residence|2026-06-15|"OH"/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();

    // Stored once each, as given, in the answers table and nowhere else; the usage report is unchanged.
    const rows = (await server.db.prepare("SELECT question, value FROM answers WHERE person_id = ? AND question LIKE 'residence%' ORDER BY question").bind(p2).all<{ question: string; value: string }>()).results;
    expect(rows).toEqual([
      { question: "residence1State", value: '"OH"' },
      { question: "residence2From", value: '"2026-06-15"' },
      { question: "residence2State", value: '"IL"' },
    ]);
    expect(await holding("residence")).toEqual(["answers.residence1State", "answers.residence2From", "answers.residence2State"]);
    expect(await holding("2026-06-15")).toEqual(["answers.residence2From"]);
    expect(await usage()).toBe(counted);
    expect(counted).not.toMatch(/residence|2026-06-15/);

    // Cleared one by one (null), each answer goes; a Yes to living all year in Illinois removes the rest with it.
    year = await json<TaxYear>(save(year, p2, { residence2From: null }));
    expect(await holding("2026-06-15")).toEqual([]);
    // Sent with the history, as Personal info sends what it shows, a Yes still removes it.
    year = await json<TaxYear>(save(year, p2, { livedInStateAllYear: true, residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" }));
    expect(await holding("residence")).toEqual([]);
    expect(await holding("2026-06-15")).toEqual([]);
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    expect(estimate.result.people.flatMap((person) => person.unhandled)).toEqual([]);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
  });

  it("keeps where someone lived only beside a No: sent alone after a Yes or with no answer, it isn't stored, and clearing the No removes it", async () => {
    let { ids, year } = await enter();
    const p2 = ids.p2!;
    const history = { residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" };
    // The golden case's Yes is stored: the history sent alone, by a later request, is dropped; so it is with no answer.
    year = await json<TaxYear>(save(year, p2, history));
    expect(await holding("residence")).toEqual([]);
    year = await json<TaxYear>(save(year, p2, { livedInStateAllYear: null }));
    year = await json<TaxYear>(save(year, p2, history));
    expect(await holding("residence")).toEqual([]);
    expect(await holding("2026-06-15")).toEqual([]);
    // After a No it is kept, sent alone; clearing the No (null) removes it with it.
    year = await json<TaxYear>(save(year, p2, { livedInStateAllYear: false }));
    year = await json<TaxYear>(save(year, p2, history));
    expect(await holding("residence")).toHaveLength(3);
    year = await json<TaxYear>(save(year, p2, { livedInStateAllYear: null }));
    expect(await holding("residence")).toEqual([]);
  });

  it("says in the catalog and the API's docs how a date is answered, and that where someone lived is kept only beside their No", async () => {
    const catalog = (await json<{ endpoints: { method: string; path: string; summary: string }[] }>(server.call("GET", "/api/catalog"))).endpoints;
    const summary = catalog.find((each) => each.method === "PUT" && each.path.endsWith("/answers"))!.summary;
    const api = readFileSync(resolve(import.meta.dirname, "../../docs/public/api.md"), "utf8");
    const row = api.split("\n").find((line) => line.startsWith("| `PUT /api/years/{year}/answers` |"))!;
    for (const text of [summary, row].map((each) => each.replaceAll("`", ""))) {
      expect(text).toMatch(/A date is YYYY-MM-DD, a day of the year's own/);
      expect(text).toMatch(/where an adult of a US year lived \(residence1State to residence3From\) is kept only beside their No to livedInStateAllYear: a Yes, or clearing that answer, removes it/);
    }
  });

  it("asks a third state after a move to another state first, and refuses a fourth by name", async () => {
    let { ids, year } = await enter();
    const p2 = ids.p2!;
    year = await json<TaxYear>(save(year, p2, { livedInStateAllYear: false, residence1State: "OH", residence2State: "IN", residence2From: "2026-03-01" }));
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    expect(estimate.result.people.find((each) => each.personId === p2)!.missing.map((each) => each.question)).toEqual(["residence3State", "residence3From"]);
    year = await json<TaxYear>(save(year, p2, { residence3State: "WI", residence3From: "2026-08-01" }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const unhandled = estimate.result.people.flatMap((each) => each.unhandled);
    expect(unhandled).toContain("You lived in more than three states in 2026, the last the one you lived in on December 31: Taxi takes three at most, and doesn't prepare your state returns");
    expect((await server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`)).status).toBe(409);
  });

  it("deletes where someone lived with their place in the year: taken out of it, or out of the profile, their answers go", async () => {
    let { ids, year } = await enter();
    year = await json<TaxYear>(save(year, ids.p2!, { livedInStateAllYear: false, residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" }));
    expect(await holding("residence")).toHaveLength(3);
    const others = Object.entries(ids).filter(([id]) => id !== "p2").map(([, id]) => id);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/people", { body: { revision: year.revision, people: others } }));
    expect(await holding("residence")).toEqual([]);
    expect(await holding("2026-06-15")).toEqual([]);
  });

  it("deletes where someone lived when they are removed from the profile", async () => {
    const { ids, year } = await enter();
    await json<TaxYear>(save(year, ids.p2!, { livedInStateAllYear: false, residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" }));
    expect(await holding("residence")).toHaveLength(3);
    expect((await server.call("DELETE", `/api/people/${ids.p2}`)).status).toBeLessThan(300);
    expect(await holding("residence")).toEqual([]);
  });
});

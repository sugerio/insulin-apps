import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// New York City and Yonkers residence and a separate return's spouse AGI through the API (SUG-9143, Fix C of incident
// SUG-9136; Chengjun Yuan's approval of SUG-9138's Q4, with conditions): each city question is asked only where it
// applies, the server refuses days outside 0 to 366 (not only the page), the spouse's federal AGI takes a negative amount
// while every other amount still refuses one, and no answer goes in a log line or the usage report.

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000 });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

interface Case {
  input: {
    people: { birthDate: string }[];
    family: { maritalStatus: string; filingStatus?: string };
    answers: { p1: Record<string, string | boolean> };
    slips: { type: string; issuer: string; boxes: Record<string, string> }[];
  };
}
const golden = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2026/${name}.json`), "utf8")) as Case;
const CITY = ["nycLivingQuarters", "nycDays", "nycAbode", "yonkersLivingQuarters", "yonkersDays", "yonkersAbode"];

/** A 2026 New York return of one adult from a golden case, its answers saved but `leave`, its slips confirmed. */
async function fromCase(name: string, leave: string[]) {
  const golden_ = golden(name);
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: "Noor Haddad", relationship: "self", birthDate: golden_.input.people[0]!.birthDate } }), 201);
  const { maritalStatus, filingStatus } = golden_.input.family;
  // Married, with the spouse's return not prepared here: the spouse is in the Profile, not in the year.
  if (maritalStatus === "married") await json<Person>(server.call("POST", "/api/people", { body: { name: "Sami Haddad", relationship: "spouse", birthDate: "1984-03-03" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus, ...(filingStatus ? { filingStatus } : {}), adults: [{ personId: person.id, province: "NY", residentAllYear: true }] },
    }),
  );
  for (const slip of golden_.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = Object.fromEntries(Object.entries(golden_.input.answers.p1).filter(([id]) => !leave.includes(id)));
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  const state = { person, year };
  return {
    state,
    save: (given: Record<string, string | boolean>) => server.call("PUT", "/api/years/2026-us/answers", { body: { revision: state.year.revision, personId: person.id, answers: given } }),
    saved: async (given: Record<string, string | boolean>) => {
      state.year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: state.year.revision, personId: person.id, answers: given } }));
    },
    estimate: () => json<Estimate>(server.call("GET", "/api/years/2026-us/estimate")),
  };
}
const issuesOf = async (response: Response) => ((await response.json()) as { error: { issues: { path: string; message: string }[] } }).error.issues;
const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id)?.value;

describe("New York City and Yonkers residence answers", () => {
  it("are asked only where they apply, take days from 0 to 366, and stay out of logs and usage", async () => {
    // Domiciled in Scarsdale, a Manhattan apartment all year, 200 days in the city (us-2026 nyc-statutory-resident.json).
    const ret = await fromCase("nyc-statutory-resident", CITY);
    const asked = async () => {
      const person = (await ret.estimate()).result.people[0]!;
      return [...person.missing, ...person.estimates].map((item) => item.question).filter((id) => CITY.includes(id)).sort();
    };
    expect(await asked()).toEqual(["nycLivingQuarters", "yonkersLivingQuarters"]);
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ personal: "todo" });
    await ret.saved({ nycLivingQuarters: true, yonkersLivingQuarters: false });
    expect(await asked()).toEqual(["nycDays"]);

    // The server refuses days outside 0 to 366, and anything but a whole number, whatever the page does.
    for (const days of ["367", "-1", "1.5", "two hundred"]) {
      const refused = await ret.save({ nycDays: days, yonkersDays: days });
      expect(refused.status, days).toBe(400);
      expect(await issuesOf(refused)).toEqual([
        { path: "answers.nycDays", message: "Enter a whole number from 0 to 366" },
        { path: "answers.yonkersDays", message: "Enter a whole number from 0 to 366" },
      ]);
    }
    await ret.saved({ nycDays: "0" });
    expect(await asked()).toEqual([]);
    await ret.saved({ nycDays: "366" });
    expect(await asked()).toEqual(["nycAbode"]);

    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    await ret.saved({ nycDays: "237", nycAbode: true });
    const now = await ret.estimate();
    // A New York City resident: the city's tax and credits (figures SUG-9138 §11: line 62 is $3,939 + $2,821).
    expect([lineOf(now, "IT201.38"), lineOf(now, "IT201.46"), lineOf(now, "IT201.62")]).toEqual(["76000", "3939", "6760"]);
    expect([now.result.people[0]!.missing, now.result.people[0]!.unhandled]).toEqual([[], []]);
    expect(ret.state.year.returns[0]!.steps).toMatchObject({ personal: "done" });
    expect(await usage()).toBe(counted);
    const said = logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call));
    expect(said.filter((text) => /nycDays|nycAbode|nycLivingQuarters|yonkers/i.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const stored = await server.db.prepare("SELECT question, value FROM answers WHERE question IN ('nycLivingQuarters', 'nycDays', 'nycAbode', 'yonkersLivingQuarters') ORDER BY question").all<{ question: string; value: string }>();
    expect(stored.results).toEqual([
      { question: "nycAbode", value: "true" },
      { question: "nycDays", value: '"237"' },
      { question: "nycLivingQuarters", value: "true" },
      { question: "yonkersLivingQuarters", value: "false" },
    ]);
    expect(counted.toLowerCase()).not.toMatch(/nyc|yonkers|abode|days|answer/);

    // Domiciled in the city: nothing about the city is asked, only Yonkers.
    await ret.saved({ nyLocality: "nyc" });
    expect((await ret.estimate()).result.people[0]!.questions.filter((id) => CITY.includes(id))).toEqual(["yonkersLivingQuarters"]);
  }, 60_000);
});

describe("A separate return's spouse federal AGI", () => {
  it("takes a negative amount, and every other amount still refuses one", async () => {
    // Married filing separately, the spouse's return not here, $35,000 of her own (us-2026
    // ny-separate-household-negative-spouse-agi.json): table 3 on the $25,000 total.
    const ret = await fromCase("ny-separate-household-negative-spouse-agi", ["spouseNyFederalAgi"]);
    expect((await ret.estimate()).result.people[0]!.missing.map((item) => item.question)).toEqual(["spouseNyFederalAgi"]);
    for (const value of ["-", "--5", "-1.234", "- 5", "5-"]) {
      const refused = await ret.save({ spouseNyFederalAgi: value });
      expect(refused.status, value).toBe(400);
      expect(await issuesOf(refused)).toEqual([{ path: "answers.spouseNyFederalAgi", message: "Enter an amount like 1234.56, or -1234.56 for a loss" }]);
    }
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    await ret.saved({ spouseNyFederalAgi: "-10000.50" });
    const now = await ret.estimate();
    // Stored as canonical decimal text, like every amount.
    expect(now.input.answers[ret.state.person.id]!.spouseNyFederalAgi).toBe("-10000.5");
    // Line 40 is $30 (figures SUG-9138 §11): line 46 is $1,295 less $30. With the spouse's AGI at 0 it would be $1,295.
    expect(lineOf(now, "IT201.46")).toBe("1265");
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /10000\.5|spouseNyFederalAgi/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    await ret.saved({ spouseNyFederalAgi: "0" });
    expect(lineOf(await ret.estimate(), "IT201.46")).toBe("1295");

    // Every other amount a person answers is refused below 0, in one request: only this answer is signed.
    const rules = rulesFor("us", 2026)!;
    const reworded = new Set([...rules.questions.values()].flatMap((question) => question.replaces ?? []));
    const others = [...rules.questions.values()].filter((question) => question.type === "money" && !question.signed && !question.dependant && !question.best && !reworded.has(question.id));
    expect(others.length).toBeGreaterThan(100);
    expect([...rules.questions.values()].filter((question) => question.signed).map((question) => question.id)).toEqual(["spouseNyFederalAgi"]);
    const refused = await ret.save(Object.fromEntries(others.map((question) => [question.id, "-1"])));
    expect(refused.status).toBe(400);
    expect(await issuesOf(refused)).toEqual(others.map((question) => ({ path: `answers.${question.id}`, message: "Enter an amount like 1234.56" })));
  }, 60_000);
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Person, ReadResult, SlipList, TaxYear, YearList } from "#shared";
import type { ReadOutcome, SlipReader } from "../../src/app/server/lib/reader.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A profile with Canada's and the United States' returns for the same year: two years of their own, each named by its
// key (2025-ca, 2025-us), and a bare year only while there is one.

let server: TestServer;
/** Runs during a read, before the reader answers. */
let duringRead: (() => Promise<void>) | undefined;
/** What the next read answers, when set: by default, a file with no slips. */
let nextOutcome: ReadOutcome | undefined;
const reader: SlipReader = {
  async read() {
    await duringRead?.();
    const outcome = nextOutcome ?? { kind: "read", taxYear: 2025, slips: [], model: "test-model" };
    nextOutcome = undefined;
    return outcome;
  },
};

beforeEach(async () => {
  duringRead = undefined;
  nextOutcome = undefined;
  server = await startServer({ now: () => 1_767_225_600_000, reader: () => reader });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const addPerson = (name: string, relationship: string, birthDate = "1988-02-02") =>
  json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);
const start = (country: "ca" | "us", people: string[], status = 201) =>
  json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country, people } }), status);

describe("both countries' returns for one year", () => {
  it("starts the other country's year as a year of its own, each with its key", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    const us = await start("us", [jordan.id]);
    const ca = await start("ca", [jordan.id]);
    expect([us.key, ca.key]).toEqual(["2025-us", "2025-ca"]);
    // Each names the other, for the pages that fill one return's foreign income from the other.
    expect([us.otherKey, ca.otherKey]).toEqual([null, "2025-us"]);
    expect((await json<TaxYear>(server.call("GET", "/api/years/2025-us"))).otherKey).toBe("2025-ca");
    expect(ca.revision).toBe(1);
    // Starting either again gives it back unchanged.
    expect((await start("ca", [jordan.id], 200)).key).toBe("2025-ca");
    const list = await json<YearList>(server.call("GET", "/api/years"));
    expect(list.years.map((year) => year.key)).toEqual(["2025-ca", "2025-us"]);
    expect((await json<TaxYear>(server.call("GET", "/api/years/2025-us"))).country).toBe("us");
    expect((await json<TaxYear>(server.call("GET", "/api/years/2025-ca"))).country).toBe("ca");
  });

  it("takes a bare year while the profile has one country's, and refuses it with 409 once it has both", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    await start("us", [jordan.id]);
    expect((await json<TaxYear>(server.call("GET", "/api/years/2025"))).key).toBe("2025-us");
    const missing = await json<{ error: { message: string } }>(server.call("GET", "/api/years/2025-ca"), 404);
    expect(missing.error.message).toBe("The 2025 tax year hasn't been started for Canada");
    await start("ca", [jordan.id]);
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", "/api/years/2025/estimate"), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toBe("Your profile has 2025 returns for Canada and the United States: name one, as 2025-ca or 2025-us.");
    // A key the app doesn't know names nothing.
    for (const path of ["/api/years/2025-mx", "/api/years/2019-us", "/api/years/25-us"]) expect((await server.call("GET", path)).status).toBe(404);
  });

  it("keeps each year's people, facts and slips apart", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    const riley = await addPerson("Riley Lee", "child", "2019-06-06");
    const us = await start("us", [jordan.id, riley.id]);
    const ca = await start("ca", [jordan.id]);
    expect([us.members, ca.members]).toEqual([[jordan.id, riley.id], [jordan.id]]);
    await json<TaxYear>(
      server.call("PUT", "/api/years/2025-us/personal-info", {
        body: { revision: us.revision, maritalStatus: "single", adults: [{ personId: jordan.id, province: "NY", residentAllYear: true }] },
      }),
    );
    await json<TaxYear>(
      server.call("POST", "/api/years/2025-us/slips", { body: { revision: us.revision + 1, personId: jordan.id, type: "W2", issuer: "Example Tools Inc.", boxes: { 1: "40000" } } }),
      201,
    );
    const canada = await json<TaxYear>(server.call("GET", "/api/years/2025-ca"));
    expect([canada.revision, canada.maritalStatus, canada.adults[0]!.province]).toEqual([1, null, null]);
    expect((await json<SlipList>(server.call("GET", "/api/years/2025-ca/slips"))).slips).toEqual([]);
    expect((await json<SlipList>(server.call("GET", "/api/years/2025-us/slips"))).slips.map((slip) => slip.issuer)).toEqual(["Example Tools Inc."]);
    // A US year takes "outside the United States", for a U.S. citizen living in Canada; a Canadian year doesn't.
    const living = await json<TaxYear>(
      server.call("PUT", "/api/years/2025-us/personal-info", {
        body: { revision: us.revision + 2, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ABROAD", residentAllYear: true }] },
      }),
    );
    expect(living.adults[0]!.province).toBe("ABROAD");
    expect(living.issues).toEqual([]);
    expect((await server.call("PUT", "/api/years/2025-ca/personal-info", { body: { revision: 1, maritalStatus: "single", adults: [{ personId: jordan.id, province: "ABROAD", residentAllYear: true }] } })).status).toBe(400);
    // A Canadian year takes a province, not a state.
    const refused = await server.call("PUT", "/api/years/2025-ca/personal-info", {
      body: { revision: 1, maritalStatus: "single", adults: [{ personId: jordan.id, province: "NY", residentAllYear: true }] },
    });
    expect(refused.status).toBe(400);
  });

  it("finishes a request on the year it named, even when the other country's is started meanwhile", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    await start("ca", [jordan.id]);
    // While AI reads the file uploaded under the bare year, someone starts the US year.
    duringRead = async () => {
      duringRead = undefined;
      await start("us", [jordan.id]);
    };
    const result = await json<ReadResult>(
      server.call("POST", "/api/years/2025/documents", { raw: new TextEncoder().encode("%PDF-1.4\n%%EOF\n") as Uint8Array<ArrayBuffer>, headers: { "Content-Type": "application/pdf", "X-File-Name": "t4.pdf" } }),
    );
    expect(result.year.key).toBe("2025-ca");
    expect((await json<YearList>(server.call("GET", "/api/years"))).years.map((year) => year.key)).toEqual(["2025-ca", "2025-us"]);
  });

  it("serves a year's stored files and printed forms by its key, and refuses a bare year once there are both", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    await start("ca", [jordan.id]);
    // A file AI couldn't read is kept, to read again.
    nextOutcome = { kind: "not_available", message: "Files can't be read by AI here yet." };
    const uploaded = await json<ReadResult>(
      server.call("POST", "/api/years/2025-ca/documents", { raw: new TextEncoder().encode("%PDF-1.4\n%%EOF\n") as Uint8Array<ArrayBuffer>, headers: { "Content-Type": "application/pdf", "X-File-Name": "t4.pdf" } }),
    );
    const id = uploaded.document!.id;
    expect((await server.call("GET", `/api/years/2025/documents/${id}/file`)).status).toBe(200);
    await start("us", [jordan.id]);
    expect((await server.call("GET", `/api/years/2025-ca/documents/${id}/file`)).status).toBe(200);
    // The other country's year has no such file; a bare year names neither.
    expect((await server.call("GET", `/api/years/2025-us/documents/${id}/file`)).status).toBe(404);
    expect((await server.call("GET", `/api/years/2025/documents/${id}/file`)).status).toBe(409);
    expect((await server.call("GET", `/api/years/2025/returns/${jordan.id}/forms`)).status).toBe(409);
    // A year not started for a country, or a key the app doesn't know, names nothing.
    expect((await server.call("GET", `/api/years/2025-mx/returns/${jordan.id}/forms`)).status).toBe(404);
  });

  it("removes someone taken out of the profile from both years", async () => {
    const jordan = await addPerson("Jordan Lee", "self");
    const riley = await addPerson("Riley Lee", "child", "2019-06-06");
    await start("us", [jordan.id, riley.id]);
    await start("ca", [jordan.id, riley.id]);
    expect((await server.call("DELETE", `/api/people/${riley.id}`)).status).toBe(204);
    const list = await json<YearList>(server.call("GET", "/api/years"));
    expect(list.years.map((year) => year.members)).toEqual([[jordan.id], [jordan.id]]);
  });
});

describe("2026, open for both countries", () => {
  it("offers and starts Canada's 2026 and the United States' 2026, each a year of its own beside 2025", async () => {
    // The United States' 2026 is open with its federal rules and California's and New York's (rules/us/2026/), as
    // Canada's is with its own (rules/ca/2026/). A year open for one country only is test/server/later-year.test.ts's.
    expect(rulesFor("us", 2026)?.year).toBe(2026);
    expect((await json<YearList>(server.call("GET", "/api/years"))).supported).toEqual([
      { country: "ca", years: [2025, 2026] },
      { country: "us", years: [2025, 2026] },
    ]);
    const jordan = await addPerson("Jordan Lee", "self");
    const us = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [jordan.id] } }), 201);
    expect([us.key, us.country, us.otherKey]).toEqual(["2026-us", "us", null]);
    // A bare 2026 names the profile's only 2026.
    expect((await json<TaxYear>(server.call("GET", "/api/years/2026"))).key).toBe("2026-us");
    const ca = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "ca", people: [jordan.id] } }), 201);
    expect([ca.key, ca.otherKey]).toEqual(["2026-ca", "2026-us"]);
    expect((await json<TaxYear>(server.call("GET", "/api/years/2026-us"))).otherKey).toBe("2026-ca");
    // With both, a bare 2026 is refused, as a bare 2025 is.
    const refused = await json<{ error: { message: string } }>(server.call("GET", "/api/years/2026/estimate"), 409);
    expect(refused.error.message).toBe("Your profile has 2026 returns for Canada and the United States: name one, as 2026-ca or 2026-us.");
    await start("us", [jordan.id]);
    const list = await json<YearList>(server.call("GET", "/api/years"));
    expect(list.years.map((year) => year.key)).toEqual(["2026-ca", "2026-us", "2025-us"]);
    // A year open for neither country, as before.
    const never = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("POST", "/api/years", { body: { year: 2027, country: "us", people: [jordan.id] } }),
      400,
    );
    expect(never.error.issues).toEqual([{ path: "year", message: "Only 2025 and 2026 are supported" }]);
  });
});

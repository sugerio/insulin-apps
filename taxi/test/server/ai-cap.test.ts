import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Person, ReadResult } from "#shared";
import { AI_AGENT_READS_PER_DAY, AI_READS_PER_DAY, capReads } from "../../src/app/server/lib/ai.ts";
import type { ReadOutcome, SlipReader } from "../../src/app/server/lib/reader.ts";
import { OTHER, OWNER, agentOf, startServer, type Identity, type TestServer } from "../support/server.ts";

// AI reading's daily cap per profile (ai.ts): every file read counts, however the upload ends, so no profile reads more
// than its share of the app's one key. A reader with recorded answers stands in for the model; the cap here is 2.

const NOW = 1_767_225_600_000;
const DAY = 24 * 60 * 60 * 1000;
const LIMIT = 2;
let server: TestServer;
let clock: number;
let reads: number;
/** When set, each read waits on it before answering. */
let barrier: (() => Promise<void>) | undefined;

const model: SlipReader = {
  async read() {
    reads += 1;
    await barrier?.();
    const answer: ReadOutcome = { kind: "read", taxYear: 2025, model: "test-model", slips: [{ type: "T4", person: "Alex Martin", issuer: `Maple ${reads}`, boxes: { 14: "1000.00" }, unsure: [] }] };
    return answer;
  },
};

beforeEach(async () => {
  reads = 0;
  barrier = undefined;
  clock = NOW;
  server = await startServer({ now: () => clock, reader: (caller, db, now) => capReads(model, caller, db, now, LIMIT) });
  const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } })).json()) as Person;
  await server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } });
});
afterEach(() => server.close());

const pdf = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n%%EOF\n`) as Uint8Array<ArrayBuffer>;
const upload = async (name: string, tag: string, as = undefined as Identity | undefined) =>
  (await (await server.call("POST", "/api/years/2025/documents", {
    raw: pdf(tag),
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(name) },
    ...(as ? { as } : {}),
  })).json()) as ReadResult;

describe("AI reading's daily cap", () => {
  it("counts a file uploaded again under its name, which replaces the earlier one", async () => {
    expect((await upload("t4.pdf", "first")).status).toBe("read");
    expect((await upload("t4.pdf", "second")).status).toBe("read");
    const third = await upload("t4.pdf", "third");
    expect(third.status).toBe("not_available");
    expect(third.message).toMatch(/AI has read 2 files for this profile today/);
    expect(reads).toBe(LIMIT);
  });

  it("holds when uploads arrive together", async () => {
    const waiting: (() => void)[] = [];
    barrier = () => new Promise<void>((resolve) => {
      waiting.push(resolve);
      if (waiting.length === LIMIT) for (const release of waiting.splice(0)) release();
    });
    const results = await Promise.all(["a", "b", "c", "d"].map((tag) => upload(`${tag}.pdf`, tag)));
    expect(reads).toBe(LIMIT);
    expect(results.filter((result) => result.status === "not_available")).toHaveLength(4 - LIMIT);
  });

  it("is each profile's own, and starts again a day later", async () => {
    await upload("a.pdf", "a");
    await upload("b.pdf", "b");
    expect((await upload("c.pdf", "c")).status).toBe("not_available");
    // Someone else's profile has its own cap.
    const olive = (await (await server.call("POST", "/api/people", { as: OTHER, body: { name: "Olive Other", relationship: "self", birthDate: "1980-01-01" } })).json()) as Person;
    await server.call("POST", "/api/years", { as: OTHER, body: { year: 2025, people: [olive.id] } });
    expect((await upload("a.pdf", "olive", OTHER)).status).not.toBe("not_available");
    // A day after its first reads, the profile reads again.
    clock = NOW + DAY + 1;
    expect((await upload("d.pdf", "d")).status).toBe("read");
  });
});

describe("AI agents' and API clients' share of the daily cap", () => {
  // Here the profile reads 4 files a day, at most 2 of them for agents and API clients.
  const TOTAL = 4;
  const AGENTS = 2;
  const agent = agentOf(OWNER, "mcp", "EDITOR");
  const client = agentOf(OWNER, "api", "EDITOR");

  beforeEach(async () => {
    server.close();
    server = await startServer({ now: () => clock, reader: (caller, db, now) => capReads(model, caller, db, now, TOTAL, AGENTS) });
    const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } })).json()) as Person;
    await server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } });
  });

  const channels = async () =>
    (await server.db.prepare("SELECT access_via FROM ai_reads ORDER BY rowid").all<{ access_via: string }>()).results.map((row) => row.access_via);

  it("is 50 of the profile's 100 a day: the 51st read an agent asks for is refused, and the browser still reads", async () => {
    expect([AI_READS_PER_DAY, AI_AGENT_READS_PER_DAY]).toEqual([100, 50]);
    server.close();
    server = await startServer({ now: () => clock, reader: (caller, db, now) => capReads(model, caller, db, now) });
    const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } })).json()) as Person;
    await server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } });
    for (let index = 0; index < AI_AGENT_READS_PER_DAY; index += 1) {
      expect((await upload(`agent-${index}.pdf`, `agent-${index}`, index % 2 ? client : agent)).status, String(index)).toBe("read");
    }
    const refused = await upload("agent-50.pdf", "agent-50", agent);
    expect(refused.status).toBe("not_available");
    expect(refused.message).toMatch(/AI agents and API clients have had AI read 50 files for this profile today/);
    expect((await upload("browser.pdf", "browser")).status).toBe("read");
    expect(reads).toBe(AI_AGENT_READS_PER_DAY + 1);
  });

  it("lets agents and API clients count at most their share together, and the browser read the rest", async () => {
    expect((await upload("a.pdf", "a", agent)).status).toBe("read");
    expect((await upload("b.pdf", "b", client)).status).toBe("read");
    const refused = await upload("c.pdf", "c", agent);
    expect(refused.status).toBe("not_available");
    expect(refused.message).toMatch(/AI agents and API clients have had AI read 2 files for this profile today/);
    expect((await upload("d.pdf", "d")).status).toBe("read");
    expect((await upload("e.pdf", "e")).status).toBe("read");
    const full = await upload("f.pdf", "f");
    expect(full.status).toBe("not_available");
    expect(full.message).toMatch(/AI has read 4 files for this profile today/);
    expect(reads).toBe(TOTAL);
    expect(await channels()).toEqual(["mcp", "api", "browser", "browser"]);
  });

  it("refuses agents once the profile's whole day is read in the browser", async () => {
    for (const tag of ["a", "b", "c", "d"]) expect((await upload(`${tag}.pdf`, tag)).status).toBe("read");
    const refused = await upload("e.pdf", "e", agent);
    expect(refused.status).toBe("not_available");
    expect(refused.message).toMatch(/AI has read 4 files for this profile today/);
  });

  it("holds the share when agents' and API clients' reads arrive together", async () => {
    const waiting: (() => void)[] = [];
    barrier = () => new Promise<void>((resolve) => {
      waiting.push(resolve);
      if (waiting.length === AGENTS) for (const release of waiting.splice(0)) release();
    });
    const results = await Promise.all(["a", "b", "c", "d", "e"].map((tag, index) => upload(`${tag}.pdf`, tag, index % 2 ? client : agent)));
    expect(reads).toBe(AGENTS);
    expect(results.filter((result) => result.status === "not_available")).toHaveLength(5 - AGENTS);
    expect((await channels()).filter((via) => via !== "browser")).toHaveLength(AGENTS);
  });

  it("holds both limits when agents and the browser read together", async () => {
    const waiting: (() => void)[] = [];
    barrier = () => new Promise<void>((resolve) => {
      waiting.push(resolve);
      if (waiting.length === TOTAL) for (const release of waiting.splice(0)) release();
    });
    const results = await Promise.all(["a", "b", "c", "d", "e", "f"].map((tag, index) => upload(`${tag}.pdf`, tag, index % 2 ? agent : undefined)));
    expect(reads).toBe(TOTAL);
    expect(results.filter((result) => result.status === "not_available")).toHaveLength(6 - TOTAL);
    const stored = await channels();
    expect(stored).toHaveLength(TOTAL);
    expect(stored.filter((via) => via !== "browser").length).toBeLessThanOrEqual(AGENTS);
  });
});

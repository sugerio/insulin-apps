import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Person, ReadResult } from "#shared";
import { capReads } from "../../src/app/server/lib/ai.ts";
import type { ReadOutcome, SlipReader } from "../../src/app/server/lib/reader.ts";
import { OTHER, startServer, type TestServer } from "../support/server.ts";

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
const upload = async (name: string, tag: string, as = undefined as typeof OTHER | undefined) =>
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

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person, ReadResult, SlipList, TaxYear } from "#shared";
import type { ReadOutcome, ReadSlip, SlipReader } from "../../src/app/server/lib/reader.ts";
import type { FileNumbers } from "../../src/app/server/lib/text-layer.ts";
import { ORIGIN, OWNER, identityHeaders, startServer, type TestServer } from "../support/server.ts";
import { compressionBomb, digitalSlip, fillableSlip, nestedForms, scannedSlip, splitCentsSlip, withBlankPage, type Row } from "../support/pdfs.ts";

// An amount AI read from a digital PDF that the file's text holds nowhere comes back unsure, for the person to check at
// Confirm (server/lib/text-layer.ts), on an upload and on a file read again. The reader gives recorded answers: no test
// calls the model. Every file is synthetic.

/** What each file's check found, in order: its numbers, or null for a file that wasn't checked. */
const checks = vi.hoisted(() => [] as (FileNumbers | null)[]);
vi.mock("../../src/app/server/lib/text-layer.ts", async (original) => {
  const actual = await original<typeof import("../../src/app/server/lib/text-layer.ts")>();
  return {
    ...actual,
    fileNumbers: async (...args: Parameters<typeof actual.fileNumbers>) => {
      const numbers = await actual.fileNumbers(...args);
      checks.push(numbers);
      return numbers;
    },
  };
});

let server: TestServer;
let answers: ReadOutcome[];
const reader: SlipReader = {
  async read() {
    const answer = answers.shift() ?? { kind: "read", taxYear: 2025, slips: [], model: "test-model" };
    return answer;
  },
};

beforeEach(async () => {
  answers = [];
  checks.length = 0;
  server = await startServer({ now: () => 1_767_225_600_000, reader: () => reader });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const addPerson = (name: string, relationship: string, birthDate: string) => json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);

/** Alex and Sam in 2025, in Canada or the United States: the year's key. */
async function couple(country: "ca" | "us" = "ca") {
  const alex = await addPerson("Alex Martin", "self", "1985-04-02");
  const sam = await addPerson("Sam Martin", "spouse", "1987-09-15");
  const year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country, people: [alex.id, sam.id] } }), 201);
  return { alex, sam, key: year.key };
}

const upload = (bytes: Uint8Array<ArrayBuffer>, name: string, key = "2025") =>
  server.call("POST", `/api/years/${key}/documents`, { raw: bytes, headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(name) } });
const read = (slips: ReadSlip[], taxYear = 2025): ReadOutcome => ({ kind: "read", taxYear, slips, model: "test-model" });
const slipsOf = async (key = "2025") => (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;

/** A T4 as printed, and AI's reading of it with box 22 read as 9,100.00. */
const PRINTED: Row[] = [
  ["14 Employment income", "60,000.00"],
  ["16 Employee's CPP contributions", "3,361.75"],
  ["22 Income tax deducted", "9,000.00"],
];
const T4 = { type: "T4", person: "Alex Martin", issuer: "Maple Corp", boxes: { 14: "60000.00", 16: "3361.75", 22: "9000.00" }, unsure: [] };
const MISREAD = { ...T4, boxes: { ...T4.boxes, 22: "9100.00" } };

describe("Taxi's sample slips as digital PDFs", () => {
  const root = resolve(import.meta.dirname, "../..");
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "taxi-sample-slips-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  for (const country of ["ca", "us"] as const) {
    it(`flag no box of the ${country === "ca" ? "Canadian" : "US"} samples read as printed`, async () => {
      const { key } = await couple(country);
      const samples = JSON.parse(execFileSync(process.execPath, ["scripts/sample-slips.ts", "--country", country, "--out", folder, "--json"], { cwd: root, encoding: "utf8" })) as { file: string; type: string; person: string; issuer: string; boxes: Record<string, string> }[];
      expect(samples.length).toBeGreaterThan(8);
      for (const sample of samples) {
        // A receipt or notice for another year carries that year (an RRSP receipt for early 2026, last year's notice).
        const taxYear = /^RRSP-/.test(sample.file) ? 2026 : /^NOA-/.test(sample.file) ? 2024 : 2025;
        answers.push(read([{ type: sample.type, person: sample.person, issuer: sample.issuer, boxes: sample.boxes, unsure: [] }], taxYear));
        const result = await json<ReadResult>(upload(new Uint8Array(readFileSync(join(folder, sample.file))), sample.file, key));
        expect(result.status, `${sample.file}: ${result.message}`).toBe("read");
      }
      // Every sample was checked, and none of their boxes is marked unsure.
      expect(checks).toHaveLength(samples.length);
      expect(checks.every((numbers) => numbers !== null && numbers.size > 0)).toBe(true);
      const slips = await slipsOf(key);
      expect(slips.length).toBeGreaterThan(8);
      expect(slips.filter((slip) => slip.unsure.length > 0)).toEqual([]);
    });
  }
});

describe("an amount the file's text doesn't hold", () => {
  it("comes back unsure on an upload, the correct ones don't, and the amount is kept and confirmable", async () => {
    const { alex } = await couple();
    answers.push(read([MISREAD]));
    const result = await json<ReadResult>(upload(await digitalSlip(PRINTED), "T4 Maple.pdf"));
    expect(result.status).toBe("read");
    const [slip] = await slipsOf();
    expect(slip).toMatchObject({ personId: alex.id, boxes: { 14: "60000", 16: "3361.75", 22: "9100" }, unsure: ["22"] });
    // Confirm refuses only an unsure box with no amount: this one has its amount, so it is confirmed as it stands.
    await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: result.year.revision } }));
    expect((await slipsOf())[0]).toMatchObject({ status: "confirmed", boxes: { 22: "9100" }, unsure: ["22"] });
  });

  it("adds to what AI was unsure of, and never takes a box out of it", async () => {
    await couple();
    answers.push(read([{ ...MISREAD, unsure: ["14"] }]));
    await json<ReadResult>(upload(await digitalSlip(PRINTED), "T4 Maple.pdf"));
    expect((await slipsOf())[0]!.unsure.sort()).toEqual(["14", "22"]);
  });

  it("comes back unsure on a file read again", async () => {
    await couple();
    answers.push({ kind: "failed", message: "Reading this file failed (500). Try again." });
    const failed = (await json<ReadResult>(upload(await digitalSlip(PRINTED), "T4 Maple.pdf"))).document!;
    expect(await slipsOf()).toEqual([]);
    answers.push(read([MISREAD]));
    const result = await json<ReadResult>(server.call("POST", `/api/years/2025/documents/${failed.id}/read`));
    expect(result).toMatchObject({ status: "read", document: { id: failed.id, status: "read" } });
    expect((await slipsOf())[0]).toMatchObject({ boxes: { 22: "9100" }, unsure: ["22"] });
  });

  it("comes back unsure after the upload's publish is tried again, the file's text read once", async () => {
    await couple();
    answers.push(read([MISREAD]));
    // Another change to the year is saved once the file is staged, so the first publish is refused and tried again.
    let changed = false;
    let refused = 0;
    const db = new Proxy(server.db, {
      get(target, key) {
        if (key === "batch") {
          return async (statements: Parameters<typeof target.batch>[0]) => {
            try {
              const result = await target.batch(statements);
              if (!changed && statements.some((statement) => (statement as unknown as { sql: string }).sql.includes("INSERT INTO documents"))) {
                changed = true;
                await target.prepare("UPDATE tax_years SET revision = revision + 1").run();
              }
              return result;
            } catch (error) {
              refused += 1;
              throw error;
            }
          };
        }
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const headers = { ...identityHeaders(OWNER), Origin: ORIGIN, "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("maple.pdf") };
    const body = await digitalSlip(PRINTED);
    const result = await json<ReadResult>(server.app.fetch(new Request(`${ORIGIN}/api/years/2025/documents`, { method: "POST", headers, body }), { DB: db }));
    expect(result.status).toBe("read");
    expect(refused).toBe(1);
    expect(checks).toHaveLength(1);
    expect((await slipsOf())[0]).toMatchObject({ boxes: { 22: "9100" }, unsure: ["22"] });
  });

  it("is found with the cents printed in a box of their own, near or far from the dollars: no false flag", async () => {
    await couple();
    const reading = { ...T4, boxes: { 14: "60000.00", 22: "8123.45" } };
    answers.push(read([reading]), read([{ ...reading, issuer: "Harbour Cafe" }]));
    await json<ReadResult>(upload(await splitCentsSlip([["14 Employment income", "60,000", "00"], ["22 Income tax deducted", "8,123", "45"]]), "near.pdf"));
    await json<ReadResult>(upload(await splitCentsSlip([["14 Employment income", "60,000", "00"], ["22 Income tax deducted", "8,123", "45"]], 150), "far.pdf"));
    expect(checks.every((numbers) => numbers !== null)).toBe(true);
    expect((await slipsOf()).map((slip) => slip.unsure)).toEqual([[], []]);
  });

  it("is found in a filled fillable form's field values, the cents in a field of their own: only the changed one is unsure", async () => {
    await couple();
    const form = await fillableSlip([["14 Employment income", "60,000.00"], ["16 Employee's CPP contributions", "3,361.75"]], [["22 Income tax deducted", "9000", "45"]]);
    answers.push(read([{ ...T4, boxes: { ...T4.boxes, 22: "9000.45" } }]), read([{ ...T4, issuer: "Maple Corp Payroll", boxes: { ...T4.boxes, 16: "3316.75", 22: "9000.45" } }]));
    await json<ReadResult>(upload(form, "T4 form.pdf"));
    await json<ReadResult>(upload(new Uint8Array([...form, 0x0a]) as Uint8Array<ArrayBuffer>, "T4 form copy.pdf"));
    expect(checks.every((numbers) => numbers !== null)).toBe(true);
    expect(Object.fromEntries((await slipsOf()).map((slip) => [slip.issuer, slip.unsure]))).toEqual({ "Maple Corp": [], "Maple Corp Payroll": ["16"] });
  });
});

describe("a file that isn't checked", () => {
  it("flags nothing in a scanned PDF, even with recognized text under the picture", async () => {
    await couple();
    answers.push(read([MISREAD]));
    await json<ReadResult>(upload(await scannedSlip(PRINTED), "scan.pdf"));
    expect(checks).toEqual([null]);
    expect((await slipsOf())[0]).toMatchObject({ boxes: { 22: "9100" }, unsure: [] });
  });

  it("flags nothing in a hostile PDF, left unchecked before PDF.js opens it, and the upload and its reading go on (SUG-14524)", async () => {
    await couple();
    answers.push(read([MISREAD]), read([{ ...MISREAD, issuer: "Birch Ltd" }]));
    const started = performance.now();
    // A 300 KB file that inflates to 300 MB, and forms five deep each drawing the next ten times.
    expect((await json<ReadResult>(upload(compressionBomb(300), "bomb.pdf"))).status).toBe("read");
    expect((await json<ReadResult>(upload(nestedForms(5, 10), "forms.pdf"))).status).toBe("read");
    expect(checks).toEqual([null, null]);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect((await slipsOf()).map((slip) => slip.unsure)).toEqual([[], []]);
  });

  it("flags nothing in a file with a blank page: an expected miss", async () => {
    await couple();
    answers.push(read([MISREAD]));
    await json<ReadResult>(upload(await withBlankPage(PRINTED), "T4 and a blank page.pdf"));
    expect(checks).toEqual([null]);
    expect((await slipsOf())[0]!.unsure).toEqual([]);
  });
});

describe("what the check can't see, tested as misses", () => {
  it("a box AI left out, a wrong person, a wrong amount of 0 and a slip of one amount read wrong", async () => {
    const { sam } = await couple();
    const { 16: _left, ...withoutBox16 } = T4.boxes;
    answers.push(
      read([{ ...T4, boxes: withoutBox16 }]),
      read([{ ...T4, person: "Sam Martin", issuer: "Island Grocers" }]),
      read([{ ...T4, issuer: "Lakeview Diner", boxes: { ...T4.boxes, 22: "0" } }]),
      read([{ type: "T5", person: "Alex Martin", issuer: "Lakeview Credit Union", boxes: { 13: "1205.00" }, unsure: [] }]),
    );
    await json<ReadResult>(upload(await digitalSlip(PRINTED), "left out.pdf"));
    await json<ReadResult>(upload(await digitalSlip(PRINTED, { issuer: "Island Grocers" }), "wrong person.pdf"));
    await json<ReadResult>(upload(await digitalSlip(PRINTED, { issuer: "Lakeview Diner" }), "zero.pdf"));
    await json<ReadResult>(upload(await digitalSlip([["13 Interest from Canadian sources", "1,250.00"]], { issuer: "Lakeview Credit Union" }), "T5.pdf"));
    expect(checks.every((numbers) => numbers !== null)).toBe(true);
    const slips = await slipsOf();
    expect(Object.fromEntries(slips.map((slip) => [slip.issuer, slip.unsure]))).toEqual({ "Maple Corp": [], "Island Grocers": [], "Lakeview Diner": [], "Lakeview Credit Union": [] });
    expect(slips.find((slip) => slip.issuer === "Island Grocers")!.personId).toBe(sam.id);
    expect(slips.find((slip) => slip.issuer === "Maple Corp")!.boxes).not.toHaveProperty("16");
  });

  it("a wrong type read with the file's amounts", async () => {
    await couple();
    answers.push(read([{ type: "T4A", person: "Alex Martin", issuer: "Maple Corp", boxes: { "016": "60000.00", "022": "9000.00" }, unsure: [] }]));
    await json<ReadResult>(upload(await digitalSlip(PRINTED), "T4A.pdf"));
    expect((await slipsOf())[0]).toMatchObject({ type: "T4A", unsure: [] });
  });
});

describe("a reading that adds nothing to a slip already here", () => {
  it("keeps the flag of a copy of the slip in the same file: flags depend only on the amount and the file", async () => {
    await couple();
    answers.push(read([MISREAD, { ...MISREAD, boxes: { 14: "60000.00", 22: "9100.00" } }]));
    await json<ReadResult>(upload(await digitalSlip(PRINTED, { pages: [PRINTED] }), "two copies.pdf"));
    const slips = await slipsOf();
    expect(slips).toHaveLength(1);
    expect(slips[0]!.unsure).toEqual(["22"]);
  });

  it("drops the flag with a reading of a confirmed slip already in the year, and of an unconfirmed one: expected misses", async () => {
    await couple();
    const printedAs9100: Row[] = [PRINTED[0]!, PRINTED[1]!, ["22 Income tax deducted", "9,100.00"]];
    answers.push(read([MISREAD]), read([MISREAD]));
    // The slip as printed in one file (9,100.00), unconfirmed; then another file printing 9,000.00, read as 9,100.00.
    await json<ReadResult>(upload(await digitalSlip(printedAs9100), "first.pdf"));
    const unconfirmed = await json<ReadResult>(upload(await digitalSlip(PRINTED), "second.pdf"));
    expect(unconfirmed.status).toBe("duplicate");
    expect((await slipsOf()).map((slip) => [slip.status, slip.unsure])).toEqual([["unconfirmed", []]]);

    const year = await json<TaxYear>(server.call("GET", "/api/years/2025"));
    await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision } }));
    answers.push(read([MISREAD]));
    const confirmed = await json<ReadResult>(upload(await digitalSlip(PRINTED, { person: "Alex Martin." }), "third.pdf"));
    expect(confirmed.status).toBe("duplicate");
    expect((await slipsOf()).map((slip) => [slip.status, slip.unsure])).toEqual([["confirmed", []]]);
  });
});

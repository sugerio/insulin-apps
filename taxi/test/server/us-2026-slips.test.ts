import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, ReadResult, SlipList, TaxYear } from "#shared";
import { promptFor, type ReadContext, type ReadOutcome, type SlipReader } from "../../src/app/server/lib/reader.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The 2026 W-2 (rules/us/2026/slips.yaml): box 12's codes TP, TT and TA and boxes 14a and 14b (General Instructions for
// Forms W-2 and W-3 (2026), What's New; SUG-4230 §1, Slips), beside a box 20 that names a locality other than New York
// City or Yonkers (SUG-7132), typed or read, and what AI reading is told of the 2026 slips (year.yaml, `reading`). The
// United States' 2026 is opened for this test only (it isn't open: rules/index.ts).

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...actual.openYears(country), ...(country === "us" ? [2026] : [])];
  return { ...actual, openYears, isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year) };
});

let server: TestServer;
let answers: ReadOutcome[];
let contexts: ReadContext[];
const reader: SlipReader = {
  async read(_file, context) {
    contexts.push(context);
    return answers.shift() ?? { kind: "read", taxYear: 2026, slips: [], model: "test-model" };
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

/** Alex alone in a US year, living in Pennsylvania on December 31. */
async function pennsylvania(year: number): Promise<{ alex: Person; key: string; revision: number }> {
  const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" } }), 201);
  let taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year, country: "us", people: [alex.id] } }), 201);
  taxYear = await json<TaxYear>(
    server.call("PUT", `/api/years/${taxYear.key}/personal-info`, {
      body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "PA", residentAllYear: true }] },
    }),
  );
  return { alex, key: taxYear.key, revision: taxYear.revision };
}

/** A server's 2026 W-2 in Philadelphia: tips (box 7 and code TP), overtime (TT), a Trump account (TA), box 14a and 14b. */
const SERVER_W2 = {
  1: "52000", 2: "5200", 4: "3224", 5: "52000", 6: "754", 7: "9000", "12TA": "500", "12TP": "9000", "12TT": "1200", "14A": "350", "14B": "101, 000",
  15: "PA", 16: "52000", 17: "1596", 18: "52000", 19: "1950", 20: "Philadelphia",
};

describe("the 2026 W-2's new boxes beside another box 20 locality", () => {
  it("saves box 12's codes TP, TT and TA and boxes 14a and 14b typed in, with Philadelphia in box 20, and the return reads them", async () => {
    const { alex, key, revision } = await pennsylvania(2026);
    const added = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: alex.id, type: "W2", issuer: "Example Diner", boxes: SERVER_W2 } }), 201);
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ ...SERVER_W2, 20: "PHILADELPHIA" });
    // 14b's code 000, an occupation not on the IRS's list, stays 000.
    const changed = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: added.revision, boxes: { ...SERVER_W2, "14B": "000" } } }));
    expect((await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips[0]!.boxes["14B"]).toBe("000");

    // None of the new boxes is "not handled": TP and TT start the tips and overtime asked on Income, TA, 14a and 14b
    // change nothing. A box the W-2 doesn't have is still refused.
    const estimate = await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`));
    expect(estimate.result.people[0]!.unhandled.filter((note) => note.includes("isn't handled"))).toEqual([]);
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: changed.revision, boxes: { ...SERVER_W2, "12DD": "4000" } } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "boxes.12DD", message: "W2 has no box 12DD" }]);
  });

  it("keeps them as AI read them, 14b's codes as printed, with another locality, and AI reading is told how to read them", async () => {
    const { alex, key } = await pennsylvania(2026);
    answers.push({
      kind: "read",
      taxYear: 2026,
      slips: [
        {
          type: "W2",
          person: "ALEX RIVERA",
          issuer: "Example Diner",
          boxes: { 1: "52,000.00", 7: "9000", "12TP": "9000.00", "12TT": "1200", "12TA": "500", "14b": "101, 000", 18: "52000", 19: "1950", 20: "Pittsburgh SD" },
          unsure: [],
        },
      ],
      model: "test-model",
    });
    const pdf = new TextEncoder().encode("%PDF-1.4\n% w2\n%%EOF\n") as Uint8Array<ArrayBuffer>;
    const result = await json<ReadResult>(
      server.call("POST", `/api/years/${key}/documents`, { raw: pdf, headers: { "Content-Type": "application/pdf", "X-File-Name": "w2.pdf", "X-Person-Id": alex.id } }),
    );
    expect(result.status).toBe("read");
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ 1: "52000", 7: "9000", "12TP": "9000", "12TT": "1200", "12TA": "500", "14B": "101, 000", 18: "52000", 19: "1950", 20: "PITTSBURGH SD" });

    const prompt = promptFor(contexts[0]!);
    for (const box of [
      "12TA (Box 12, code TA: employer contributions to a Trump account)",
      "12TP (Box 12, code TP: cash tips reported to your employer)",
      "12TT (Box 12, code TT: qualified overtime compensation)",
      "14A (Other)",
      "14B (Treasury tipped occupation code(s); a code, one of 000, or any other name as printed)",
      "20 (Locality name; a code, one of NYC, YONKERS, or any other name as printed)",
    ]) {
      expect(prompt).toContain(box);
    }
    // The W-2's note, with #93's localities kept; the 1099-NEC's box 1a; the 1099-R's boxes 7a to 7d.
    expect(prompt).toContain("Box 12 holds codes with amounts: report only the amounts with codes W, TA, TP and TT, under 12W, 12TA, 12TP and 12TT.");
    expect(prompt).toContain("Boxes 13 and 14a aren't read. Box 14b holds one or two Treasury tipped occupation codes, three digits each (000 for an occupation not on the IRS's list): report them under 14B as printed, two with a comma between them (101, 000).");
    expect(prompt).toContain("report any other locality (a city, township, borough or school district) by its name as printed");
    expect(prompt).toContain("box 1a of a 1099-DIV or a 1099-NEC is 1A");
    expect(prompt).toContain("Its box 7a holds one or two distribution codes: report the first under 7A and a second, if any, under 7A2");
    expect(prompt).toContain("When its Trump account box (7c) is checked, report X under 7C. Box 7d isn't read.");
    expect(prompt).not.toMatch(/under 7B\b/);
  });

  it("keeps a 2026 Form 1099-NEC's box 1c, the tipped occupation code, as typed: 000 stays 000", async () => {
    const { alex, key, revision } = await pennsylvania(2026);
    const added = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: alex.id, type: "NEC", issuer: "Example Catering", boxes: { "1A": "6400", "1B": "800", "1C": "000" } } }),
      201,
    );
    let [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ "1A": "6400", "1B": "800", "1C": "000" });
    await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: added.revision, boxes: { "1A": "6400", "1B": "800", "1C": "102" } } }));
    [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes["1C"]).toBe("102");
  });

  it("is 2025's W-2 on a 2025 return: none of the new boxes", async () => {
    const { alex, key, revision } = await pennsylvania(2025);
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("POST", `/api/years/${key}/slips`, {
        body: { revision, personId: alex.id, type: "W2", issuer: "Example Diner", boxes: { 1: "52000", 2: "5200", "12TP": "9000", "14B": "101" } },
      }),
      400,
    );
    expect(refused.error.issues).toEqual([
      { path: "boxes.12TP", message: "W2 has no box 12TP" },
      { path: "boxes.14B", message: "W2 has no box 14B" },
    ]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person, ReadResult, SlipList, TaxYear } from "#shared";
import { promptFor, type ReadContext, type ReadOutcome, type SlipReader } from "../../src/app/server/lib/reader.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A W-2 whose box 20 names a locality other than New York City or Yonkers (a Pennsylvania municipality or school
// district, say) is saved, typed or read (SUG-7132), on 2026's W-2 (rules/us/2026/slips.yaml), with the United States'
// 2026 opened for this test only (it isn't open: rules/index.ts). 2025's box 20 is unchanged.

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

const PHILADELPHIA_W2 = { 1: "50000", 2: "5000", 4: "3100", 5: "50000", 6: "725", 15: "PA", 16: "50000", 17: "1535", 18: "50000", 19: "1875", 20: "Philadelphia" };

describe("a W-2's box 20 with another locality (2026)", () => {
  it("is saved as typed, in capitals, and New York City's or Yonkers' code typed in any case is the code", async () => {
    const { alex, key, revision } = await pennsylvania(2026);
    const added = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: alex.id, type: "W2", issuer: "Example Works", boxes: PHILADELPHIA_W2 } }), 201);
    let [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ ...PHILADELPHIA_W2, 20: "PHILADELPHIA" });

    // Changed to a township with spaces, then to Yonkers typed in lower case.
    let changed = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: added.revision, boxes: { ...PHILADELPHIA_W2, 20: "Lower  Merion Twp" } } }));
    [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes["20"]).toBe("LOWER MERION TWP");
    changed = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: changed.revision, boxes: { ...PHILADELPHIA_W2, 20: "yonkers" } } }));
    [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes["20"]).toBe("YONKERS");
    // New York City as a W-2 prints it in full is its code, which New York's return counts.
    for (const printed of ["New York City", "ny  city"]) {
      changed = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: changed.revision, boxes: { ...PHILADELPHIA_W2, 20: printed } } }));
      [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
      expect(slip!.boxes["20"], printed).toBe("NYC");
    }

    // A name is letters, digits, spaces and a few marks; box 15 still holds a state's code only.
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: changed.revision, boxes: { ...PHILADELPHIA_W2, 15: "Pennsylvania" } } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "boxes.15", message: expect.stringContaining("One of AL, AK") }]);
    await json(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: changed.revision, boxes: { ...PHILADELPHIA_W2, 20: "<b>Philadelphia</b>" } } }), 400);
  });

  it("is kept trimmed and single-spaced, with a curly apostrophe straight, and a name it can't be is refused for what a name holds", async () => {
    const { alex, key, revision } = await pennsylvania(2026);
    // As a form prints it, or a person types it: a space before it, and a curly apostrophe (O’Fallon).
    let year = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: alex.id, type: "W2", issuer: "Example Works", boxes: { ...PHILADELPHIA_W2, 20: " O’Fallon  " } } }),
      201,
    );
    let [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes["20"]).toBe("O'FALLON");
    year = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: year.revision, boxes: { ...PHILADELPHIA_W2, 20: "  Coeur d‘Alene   School District " } } }));
    [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes["20"]).toBe("COEUR D'ALENE SCHOOL DISTRICT");

    // What a name can't be is refused at box 20 for what a name holds, never as an amount, and nothing is stored.
    const name = "One of NYC, YONKERS, or another name of up to 40 letters, digits, spaces and . , ' & / ( ) # -";
    for (const wrong of ["<b>Philadelphia</b>", "Philadelphia; DROP", "", " ", "A".repeat(41), `${"A".repeat(40)}     `.repeat(3)]) {
      const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
        server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: year.revision, boxes: { ...PHILADELPHIA_W2, 20: wrong } } }),
        400,
      );
      expect(refused.error.issues, JSON.stringify(wrong)).toEqual([{ path: "boxes.20", message: wrong.length > 100 ? "Too long for a slip's box" : name }]);
    }
    // An amount's box still says what an amount is.
    const amount = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: year.revision, boxes: { ...PHILADELPHIA_W2, 1: " O’Fallon" } } }),
      400,
    );
    expect(amount.error.issues).toEqual([{ path: "boxes.1", message: "Enter an amount like 1234.56" }]);
    expect((await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).revision).toBe(year.revision);
    expect((await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips[0]!.boxes["20"]).toBe("COEUR D'ALENE SCHOOL DISTRICT");
  });

  it("is kept as AI read it, and AI reading is told to read it", async () => {
    const { alex, key } = await pennsylvania(2026);
    answers.push({
      kind: "read",
      taxYear: 2026,
      slips: [{ type: "W2", person: "ALEX RIVERA", issuer: "Example Works", boxes: { 1: "50,000.00", 18: "50000", 19: "1500", 20: "Pittsburgh SD" }, unsure: [] }],
      model: "test-model",
    });
    const pdf = new TextEncoder().encode("%PDF-1.4\n% w2\n%%EOF\n") as Uint8Array<ArrayBuffer>;
    const result = await json<ReadResult>(
      server.call("POST", `/api/years/${key}/documents`, { raw: pdf, headers: { "Content-Type": "application/pdf", "X-File-Name": "w2.pdf", "X-Person-Id": alex.id } }),
    );
    expect(result.status).toBe("read");
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ 1: "50000", 18: "50000", 19: "1500", 20: "PITTSBURGH SD" });
    expect(slip!.unsure).toEqual([]);
    const prompt = promptFor(contexts[0]!);
    expect(prompt).toContain("20 (Locality name; a code, one of NYC, YONKERS, or any other name as printed)");
    expect(prompt).toContain("report any other locality (a city, township, borough or school district) by its name as printed");
  });

  it("is kept as AI read it with a curly apostrophe, its apostrophe straight", async () => {
    const { alex, key } = await pennsylvania(2026);
    answers.push({
      kind: "read",
      taxYear: 2026,
      slips: [{ type: "W2", person: "ALEX RIVERA", issuer: "Example Works", boxes: { 1: "50,000.00", 18: "50000", 19: "1500", 20: " O’Fallon " }, unsure: [] }],
      model: "test-model",
    });
    const pdf = new TextEncoder().encode("%PDF-1.4\n% w2 apostrophe\n%%EOF\n") as Uint8Array<ArrayBuffer>;
    const result = await json<ReadResult>(
      server.call("POST", `/api/years/${key}/documents`, { raw: pdf, headers: { "Content-Type": "application/pdf", "X-File-Name": "w2.pdf", "X-Person-Id": alex.id } }),
    );
    expect(result.status).toBe("read");
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    expect(slip!.boxes).toEqual({ 1: "50000", 18: "50000", 19: "1500", 20: "O'FALLON" });
    expect(slip!.unsure).toEqual([]);
  });

  it("stays New York City or Yonkers only on a 2025 W-2", async () => {
    const { alex, key, revision } = await pennsylvania(2025);
    const refused = await json<{ error: { issues: { path: string; message: string }[] } }>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: alex.id, type: "W2", issuer: "Example Works", boxes: PHILADELPHIA_W2 } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "boxes.20", message: "One of NYC, YONKERS" }]);
  });
});

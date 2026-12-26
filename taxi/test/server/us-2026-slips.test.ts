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
    // The W-2's note, with #93's localities kept; the 1099-NEC's boxes 1a and 1c (its codes as printed, so 000 alone stays
    // 000 for US.boxBusinessTips: SUG-9801 §4); the 1099-R's boxes 7a to 7d.
    expect(prompt).toContain("A 1099-NEC's box 1c holds one or two Treasury tipped occupation codes, three digits each (000 for an occupation not on the IRS's list): report them under 1C as printed, two with a comma between them (802, 000).");
    expect(prompt).toContain("1C (Treasury tipped occupation code (TTOC); a code, one of 000, or any other name as printed)");
    expect(prompt).toContain("Box 12 holds codes with amounts: report the amounts with codes A, B, D, E, F, G, H, K, M, N, P, Q, R, S, T, W, Z, AA, BB, EE, II, TA, TP and TT, each under 12 and its code (12W, 12TA, 12AA); leave out the other codes (C, J, L, V, Y, DD, FF, GG, HH)");
    expect(prompt).toContain("In box 14a, report X under 14R when it shows railroad retirement (RRTA) compensation or tax (often labelled RRTA, Tier 1, Tier 2 or RRTA Medicare); leave its other items out. Box 14b holds one or two Treasury tipped occupation codes, three digits each (000 for an occupation not on the IRS's list): report them under 14B as printed, two with a comma between them (101, 000).");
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

// The W-2's box 12 codes, box 13 and box 14a that change the return beyond box 1 (rules/us/2025/screening.yaml SCOPE.w2,
// rules/us/2026/screening.yaml SCOPE.w2Form; Figures SUG-8970 §1, §2 and §6, for SUG-9845): AI reading reports them, and
// leaves out the codes that change nothing, which then neither refuse the return nor show as not handled. Each W-2 has
// Pennsylvania's wages (box 15 PA, box 16), which the PA-40 needs (rules/us/2026/states/pa/scope.yaml, PASCOPE.w2).
describe("the 2026 W-2's box 12 codes, box 13 and box 14a, as AI reads them", () => {
  async function read(boxes: Record<string, string>) {
    const { alex, key } = await pennsylvania(2026);
    answers.push({ kind: "read", taxYear: 2026, slips: [{ type: "W2", person: "ALEX RIVERA", issuer: "Example Shipyard", boxes, unsure: [] }], model: "test-model" });
    const pdf = new TextEncoder().encode("%PDF-1.4\n% w2\n%%EOF\n") as Uint8Array<ArrayBuffer>;
    const result = await json<ReadResult>(
      server.call("POST", `/api/years/${key}/documents`, { raw: pdf, headers: { "Content-Type": "application/pdf", "X-File-Name": "w2.pdf", "X-Person-Id": alex.id } }),
    );
    expect(result.status).toBe("read");
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips;
    const person = (await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!;
    return { boxes: slip!.boxes, person, prompt: promptFor(contexts[0]!) };
  }

  it("leaves out codes C and DD, which change nothing: kept by no box, they neither refuse the return nor show as not handled", async () => {
    const { boxes, person, prompt } = await read({ 1: "60000.00", 2: "6000.00", "12C": "1200.00", "12DD": "8000.00", "12D": "5000.00", "12AA": "1000.00", 15: "PA", 16: "60000.00" });
    expect(boxes).toEqual({ 1: "60000", 2: "6000", "12D": "5000", "12AA": "1000", 15: "PA", 16: "60000" });
    expect(person.unhandled).toEqual([]);
    // $6,000 of deferrals is under the lowest plan limit, $17,000: excess deferrals aren't asked.
    expect(person.questions).not.toContain("excessDeferrals");
    expect(prompt).toContain("leave out the other codes (C, J, L, V, Y, DD, FF, GG, HH), and any amount with a year after its code");
    expect(prompt).toContain("12D (Box 12, code D: elective deferrals to a 401(k) plan)");
    expect(prompt).not.toMatch(/\b12C\b|\b12DD\b/);
  });

  it("keeps code Q, the Statutory employee box and railroad retirement as read, and the return says why it can't be printed", async () => {
    const { boxes, person } = await read({ 1: "40000.00", 2: "3000.00", "12Q": "9000.00", "13S": "X", "14R": "X", 15: "PA", 16: "40000.00" });
    expect(boxes).toEqual({ 1: "40000", 2: "3000", "12Q": "9000", "13S": "X", "14R": "X", 15: "PA", 16: "40000" });
    expect(person.unhandled).toEqual([
      "A W-2 shows box 12 code Q: nontaxable combat pay counts as earned income for the additional child tax credit and an IRA, and you can choose to count it for the earned income credit (Form 1040, line 1i) and the child and dependent care credit. This app doesn't work it out yet",
      "A W-2 has the 'Statutory employee' box in box 13 checked: its box 1 wages go on Schedule C with their expenses, without self-employment tax, and may get the qualified business income deduction, which this app doesn't work out yet",
      "A W-2 shows railroad retirement (RRTA) compensation or tax in box 14a: it counts on Form 8959 and for excess tier 1 RRTA tax withheld (Schedule 3, line 11), which this app doesn't work out yet",
    ]);
  });
});

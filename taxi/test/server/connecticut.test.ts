import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Connecticut's 2026 CT-1040 through the API (SUG-12276), the United States' 2026 being open: a couple filing jointly with
// three children, from the golden case ct-joint-children, and a head of household with the Connecticut earned income tax
// credit, from ct-eitc-two-children, are worked out as the cases say, and their PDFs list the entries of Form CT-1040,
// Schedule CT-EITC and Schedule CT-Dependent to write by hand on the Connecticut Department of Revenue Services' own
// forms, drawing none of them; a refusal keeps a return from printing.

let server: TestServer;
afterEach(() => server.close());

/** No 2026 IRS form is out, and Connecticut's are listed, never drawn: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No form is drawn: ${url} was asked for`);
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

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const goldenOf = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as Golden;

/** The golden case's couple, their dependants, answers and slips, entered through the API, with the slips confirmed. */
async function enter(golden: Golden, change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const { input } = golden;
  const ids: Record<string, string> = {};
  for (const each of input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  for (const each of input.family.dependants) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: input.family.maritalStatus,
        ...(input.family.filingStatus ? { filingStatus: input.family.filingStatus } : {}),
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "CT", residentAllYear: true })),
      },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(input.answers);
  for (const each of input.family.dependants) answers[each.id] = structuredClone(each.answers ?? {});
  change(answers);
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

/** The worksheet's text. */
async function worksheet(personId: string): Promise<string> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  return items.join(" ").replace(/\s+/g, " ");
}

describe("a 2026 CT-1040 through the API", () => {
  it("is worked out as the golden case says for a joint return, and lists Connecticut's entries to write by hand on DRS's own forms", async () => {
    const golden = goldenOf("ct-joint-children");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "CT1040.1", "CT1040.5", "CT1040.6", "CT1040.11", "CT1040.15", "CT1040.17", "CT1040.18", "CT1040.21", "CT1040.25", "CT1040.30"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(lines["CT1040.11"]).toBe("75");
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint CT-1040 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("CT1040"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    expect(text).toContain("your 2026 Connecticut Department of Revenue Services forms, to fill in by hand");
    expect(text).toContain("write each entry listed on it by hand, in blue or black ink");
    for (const form of ["Form CT-1040, Connecticut Resident Income Tax Return", "Schedule CT-Dependent, Connecticut Resident Dependent Information"]) expect(text, form).toContain(form);
    // No earned income credit: no Schedule CT-EITC.
    expect(text).not.toContain("Schedule CT-EITC, Connecticut Earned Income Tax Credit");
    expect(text).toContain("portal.ct.gov/-/media/drs/forms/2026/income/ct-1040_1226.pdf");
    expect(text).toContain("Filing status: Married filing jointly");
    // The IRS's 2026 forms aren't out yet, so the worksheet doesn't say yet how to file the state's return (mail, finish).
    expect(text).not.toContain("type them into");
  });

  it("lists Schedule CT-EITC with the Connecticut earned income tax credit", async () => {
    const golden = goldenOf("ct-eitc-two-children");
    const { ids } = await enter(golden);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const lines = Object.fromEntries(estimate.result.people.find((each) => each.personId === ids.p1)!.lines.map((line) => [line.id, line.value]));
    for (const id of ["CT1040.6", "CT1040.20a", "CT1040.25"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    const text = await worksheet(ids.p1!);
    expect(text).toContain("Schedule CT-EITC, Connecticut Earned Income Tax Credit");
    expect(text).toContain("Attach to the back of Form CT-1040.");
  });

  it("isn't printed when it is refused: another Connecticut credit", async () => {
    const { ids, year } = await enter(goldenOf("ct-joint-children"), (answers) => {
      answers.p2!.ctOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason =
      "You claim a Connecticut credit Taxi doesn't prepare (Schedule CT-IT Credit, Schedule CT-PE, Form CT-1040 CRC, Form CT-FIP, Form CT-QSB XCH, or Form CT-1040 line 20d or 20e), so Taxi doesn't prepare your Connecticut Form CT-1040";
    expect(self.unhandled).toContain(reason);
    expect(self.lines.find((line) => line.id === "CT1040.30")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});

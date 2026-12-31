import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Maryland's 2026 Form 502 through the API (SUG-12604), the United States' 2026 being open: a couple filing jointly with
// three children in Baltimore City, from the golden case md-joint-two-children-and-a-teen, is worked out as the case
// says, with Form 502B's dependants and the city's tax on line 29, only the answers Maryland stores are kept, and its PDF
// is the IRS's 2026 forms it uses and the worksheet, naming Form 502 and Form 502B as not out yet by the Comptroller of
// Maryland; a refusal keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Maryland's aren't out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const golden = goldenCase<Golden>("us-2026/md-joint-two-children-and-a-teen");

/** The golden case's couple, their dependants, answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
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
        maritalStatus: "married",
        filingStatus: "joint",
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "MD", residentAllYear: true })),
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

describe("a 2026 Form 502 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, with the county answer stored, and printed as the worksheet while Form 502 isn't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "MD502.1", "MD502.16", "MD502.20", "MD502.21", "MD502.29", "MD502.35", "MD502.51", "MD502.54"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint Form 502 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("MD502"))).toEqual([]);
    // What is stored: the county's code and the joint return's No, on the person preparing's return, and neither on the
    // spouse's; the engine input is the stored answers.
    const answers = estimate.input.answers;
    expect(answers[ids.p1!]?.mdCounty).toBe("04");
    expect(answers[ids.p1!]?.mdJointDifferentArea).toBe(false);
    expect(answers[ids.p2!]?.mdCounty).toBeUndefined();
    expect(self.questions).toEqual(expect.arrayContaining(["mdCounty", "mdJointDifferentArea"]));

    const text = await worksheet(ids.p1!);
    // Maryland's 2026 forms aren't out: the worksheet names Form 502 and Form 502B by their agency, and sums Form 502 up.
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864); Maryland's aren't.
    expect(text).toContain("filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents.");
    expect(text).toContain("Comptroller of Maryland: Form 502, Maryland Resident Income Tax Return");
    expect(text).toContain("Form 502B, Dependents' Information");
    // Each amount comes before its line.
    expect(text).toContain("$3,070.00 Maryland: Local tax (Form 502, line 29)");
    expect(text).toContain("$4,506.00 Maryland: Maryland tax after credits (Form 502, line 28)");
    expect(text).toContain("$2,176.00 Maryland: Total amount due (Form 502, line 54)");
  });

  it("isn't printed when it is refused: another Maryland credit", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.mdOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "You claim a Maryland credit Taxi doesn't work out (on Form 502CR or Form 500CR)";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "MD502.54")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});

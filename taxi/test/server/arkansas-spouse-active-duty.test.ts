import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// Arkansas's R-AR10 through the API, for a separate return (Filing Status 5) of spouses living together, with $2,000 of
// dependent care benefits, whose spouse's return isn't in Taxi (SUG-14095, from tax check SUG-13588's L2): the estimate
// asks arSpouseActiveDuty, PUT /api/years/{year}/answers keeps a yes or no and refuses anything else, a Yes refuses the
// Arkansas return on the estimate and its printing, and a No works it out as before.

let server: TestServer;
afterEach(() => server.close());

/** No 2026 form is out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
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

const { input } = goldenCase("us-2026/ar-married-filing-separately") as { input: EngineInput };
const refusal = "Your dependent care benefits may be taxed in part in Arkansas";

/** The golden case's person preparing, filing separately without their spouse in the year, with a child in care paid in part from a dependent care account. */
async function enter(): Promise<{ self: string; year: TaxYear }> {
  const each = input.people.find((person) => person.id === "p1")!;
  const self = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "self", birthDate: each.birthDate } }), 201)).id;
  // The spouse is in the profile, but not in the year: their return isn't prepared here.
  const spouse = input.people.find((person) => person.id === "p2")!;
  await json<Person>(server.call("POST", "/api/people", { body: { name: spouse.name, relationship: "spouse", birthDate: spouse.birthDate } }), 201);
  const child = (await json<Person>(server.call("POST", "/api/people", { body: { name: "Leo Vega", relationship: "child", birthDate: "2021-02-02" } }), 201)).id;
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [self, child] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [{ personId: self, province: "AR", residentAllYear: true }] },
    }),
  );
  for (const slip of input.slips.filter((slip) => slip.person === "p1")) {
    const boxes = slip.type === "W2" ? { ...slip.boxes, "10": "2000" } : slip.boxes;
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: self, type: slip.type, issuer: slip.issuer, boxes } }), 201);
  }
  const answers = {
    ...input.answers.p1,
    paidForCare: true,
    careBenefitsForfeited: "0",
    careBenefitsCarriedOver: "0",
    careBenefitsOverPlanOrInWages: false,
    householdEmployer: false,
    priorYearCare: false,
    priorDisallowedCtc: false,
    livedApartLastSixMonths: false,
    spouseNonresidentAlien: false,
    qualifiedOvertime: "0",
    careSpouseEarned: "30000",
    separateSpouseBoxes: false,
    arSpouseItemizes: false,
  };
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: self, answers } }));
  const childAnswers = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, careExpenses: "4000", careAccountPaid: "2000", cantCareForSelf: false, releasedToOther: false };
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: child, answers: childAnswers } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { self, year };
}

async function selfResult(self: string) {
  const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
  const person = estimate.result.people.find((each) => each.personId === self)!;
  const lines = Object.fromEntries(person.lines.map((line) => [line.id, line.value]));
  return { estimate, person, lines };
}

describe("Arkansas's question about a spouse's active-duty pay (R-AR10) through the API", () => {
  it("is asked on a separate return of spouses living together with dependent care benefits, the spouse's return not here, and keeps only a yes or no", async () => {
    const { self, year } = await enter();
    const before = await selfResult(self);
    expect(before.person.questions).toContain("arSpouseActiveDuty");
    expect(before.person.missing.map((each) => each.question)).toContain("arSpouseActiveDuty");
    expect(before.lines["AR1000F.38"]).toBeNull();
    expect(year.returns.find((each) => each.personId === self)!.steps.finish).not.toBe("done");

    // Anything but a yes or no is refused, and nothing is stored.
    const refused = await json<{ error: { code: string; issues: { path: string; message: string }[] } }>(
      server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: self, answers: { arSpouseActiveDuty: "30000" } } }),
      400,
    );
    expect(refused.error.code).toBe("validation_failed");
    expect(refused.error.issues).toEqual([{ path: "answers.arSpouseActiveDuty", message: "Answer yes or no" }]);
    expect((await selfResult(self)).estimate.input.answers[self]).not.toHaveProperty("arSpouseActiveDuty");

    // Yes: stored as the answer alone, and the Arkansas return is refused, on the estimate and when printed.
    const yes = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: self, answers: { arSpouseActiveDuty: true } } }));
    const refusedReturn = await selfResult(self);
    expect(refusedReturn.estimate.input.answers[self]!.arSpouseActiveDuty).toBe(true);
    expect(refusedReturn.person.missing.map((each) => each.question)).not.toContain("arSpouseActiveDuty");
    expect(refusedReturn.person.unhandled.join("\n")).toContain(refusal);
    expect(refusedReturn.person.unhandled.join("\n")).toContain("counts earned income, yours or your spouse's, without active-duty military pay");
    expect(refusedReturn.lines["AR1000F.38"]).toBeNull();
    expect(refusedReturn.lines["AR1000F.51"]).toBeNull();
    expect(yes.returns.find((each) => each.personId === self)!.steps.finish).not.toBe("done");
    const forms = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${self}/forms`), 409);
    expect(forms.error.code).toBe("conflict");
    expect(forms.error.message).toContain(refusal);

    // No: worked out as before the question, nothing refused.
    const no = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: yes.revision, personId: self, answers: { arSpouseActiveDuty: false } } }));
    const worked = await selfResult(self);
    expect(worked.estimate.input.answers[self]!.arSpouseActiveDuty).toBe(false);
    expect(worked.person.unhandled).toEqual([]);
    expect(worked.person.missing).toEqual([]);
    expect(worked.lines["AR1000F.38"]).toBe("4945");
    expect(no.returns.find((each) => each.personId === self)!.steps.finish).toBe("done");
  });

  it("isn't asked when the spouses lived apart, the person preparing then treated as unmarried for the benefits", async () => {
    const { self, year } = await enter();
    await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: self, answers: { livedApartLastSixMonths: true, paidHalfOfHome: true } } }));
    const apart = await selfResult(self);
    expect(apart.person.questions).not.toContain("arSpouseActiveDuty");
    expect(apart.person.unhandled.join("\n")).not.toContain(refusal);
    expect(apart.lines["AR1000F.38"]).not.toBeNull();
  });
});

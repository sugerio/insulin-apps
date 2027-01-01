import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { buildReturnPdf, type Worksheet } from "../../src/app/server/lib/forms-pdf.ts";
import { printedReturn, type FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { goldenCase } from "../support/golden.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Nebraska's 2026 Form 1040N through the API (SUG-12282): a couple filing jointly in Nebraska with three children, from
// the golden case ne-joint-children, is worked out as the case says and stored as entered; a refusal keeps the return
// from printing; and a form that isn't the PDF its layout was measured on is refused, naming the Department of Revenue.

let server: TestServer;
afterEach(() => server.close());

/** No form is downloaded here. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`${url} was asked for`);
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

interface Golden {
  input: EngineInput;
  expected: Record<string, Record<string, string>>;
}
const read = (name: string) => goldenCase<Golden>(`us-2026/${name}`);

/** A golden case's people, answers and slips, entered through the API, with the slips confirmed. */
async function enter(golden: Golden, change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201)).id;
  }
  for (const each of golden.input.family.dependants) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201)).id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: golden.input.family.maritalStatus,
        ...(golden.input.family.filingStatus ? { filingStatus: golden.input.family.filingStatus } : {}),
        adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "NE", residentAllYear: true })),
      },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
  for (const each of golden.input.family.dependants) answers[each.id] = structuredClone(each.answers) as Record<string, string | boolean>;
  change(answers);
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

const RESULT = ["NE1040.5", "NE1040.14", "NE1040.15", "NE1040.35", "NE1040.54", "NE1040.60", "NE1040.64"];

describe("a 2026 Nebraska Form 1040N through the API", () => {
  it("is worked out as the golden case says for a couple with three children, stored as entered, on the person preparing's return", async () => {
    const golden = read("ne-joint-children");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    // What was stored: each spouse's NEST contributions (the second spouse's too, the lane's O2) and the Child Care Tax
    // Credit DOR reserved, and the children on the joint return.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ neCollegeSavings: "7000", neChildCareTaxCredit: "1000", livedInStateAllYear: true });
    expect(estimate.input.answers[ids.p2!]).toMatchObject({ neCollegeSavings: "4000", livedInStateAllYear: true });
    expect(estimate.input.family.dependants.map((each) => each.id).sort()).toEqual([ids.d1, ids.d2, ids.d3].sort());
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of RESULT) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect([lines["NE1040.64"], lines["NE1040.60"]]).toEqual(["2382", "0"]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates].filter((each) => each.question.startsWith("ne"))).toEqual([]);
    // The joint Form 1040N is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("NE"))).toEqual([]);
  });

  it("isn't printed when it is refused: another Nebraska credit claimed by the spouse", async () => {
    const { ids, year } = await enter(read("ne-joint-children"), (answers) => {
      answers.p2!.neOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([
      "Other Nebraska credits (Form 1040N, lines 21, 22, 24 to 33, 41, 43, 46, 47 and 49 to 51), such as the Form 3800N credits, the School Readiness, Family Caregiver and volunteer emergency responder credits, or the stillborn child credit, aren't worked out by Taxi",
    ]);
    expect(self.lines.find((line) => line.id === "NE1040.64")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Other Nebraska credits");
  });

  it("refuses a Nebraska form that isn't the PDF its layout was measured on, naming the Department of Revenue and revenue.nebraska.gov", async () => {
    server.close();
    // A blank page in place of each of DOR's forms: not the PDF its SHA-256 pins.
    server = await startServer({
      now: () => 1_798_761_600_000,
      forms: {
        checkHash: true,
        async fetch(url) {
          if (!new URL(url).hostname.endsWith("revenue.nebraska.gov")) throw new Error(`${url} was asked for`);
          const doc = await PDFDocument.create();
          doc.addPage([612, 792]);
          return doc.save();
        },
      },
    });
    // The IRS's 2026 forms, which print first, are kept (keepIrsForms2026, SUG-8864): only DOR's are downloaded.
    await keepIrsForms2026(server.db);
    const { ids } = await enter(read("ne-single-wages-interest"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Nebraska Department of Revenue has changed Form 1040N, Nebraska Individual Income Tax Return on revenue\.nebraska\.gov since this app measured it/);
  });
});

// Nebraska's forms as Taxi draws them on the layout npm run form-layout measured from DOR's fill-in PDFs, on blank pages
// (SUG-11019 §9.1 item 4): whole dollars beside the printed "00" (F1), lines 5 and 59 written even when 0 (F2), a minus
// sign (F3), both questions atop page 1 answered (F4); all three pages of Form 1040N, and each other form only when it
// has a line, on its own pages.
describe("Nebraska's forms as drawn", () => {
  const rules = rulesFor("us", 2026)!;
  const blank = async (pages: number) => {
    const doc = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) doc.addPage([612, 792]);
    return doc.save();
  };
  async function drawn(input: EngineInput): Promise<{ forms: string[]; pages: Record<string, PageText[][]> }> {
    const filled = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1")).filter((each) => each.form.id.startsWith("NE"));
    const pages: Record<string, PageText[][]> = {};
    for (const each of filled) {
      const bytes = await buildReturnPdf([{ filled: each, template: await blank(each.form.pages) }], () => ({ title: "Test", intro: [], sections: [] }));
      pages[each.form.id] = await textsOf(bytes);
    }
    return { forms: filled.map((each) => each.form.id), pages };
  }
  /** The text drawn on a row's baseline, ending at its place, on the page of the form's PDF it is on. */
  const row = (pages: Record<string, PageText[][]>, form: string, id: string) => {
    const place = rules.forms.get(form)!.fields.find((field) => field.key === id)!;
    const spec = rules.forms.get(form)!;
    const printedPages = [...Array(spec.pages).keys()].map((index) => index + 1).filter((page) => !(spec.printPages?.never ?? []).includes(page));
    const page = pages[form]![printedPages.indexOf(place.page)] ?? [];
    return page.filter((each) => Math.abs(each.y - place.y) < 1 && each.x < place.x && each.x + each.width <= place.x + 1).map((each) => each.text);
  };
  const ticked = (pages: Record<string, PageText[][]>, form: string, id: string) => {
    const place = rules.forms.get(form)!.fields.find((field) => field.key === id)!;
    return pages[form]![place.page - 1]!.some((each) => Math.abs(each.x + each.width / 2 - place.x) < 4 && Math.abs(each.y - place.y) < 6);
  };
  const golden = (name: string) => read(name).input;

  it("writes Form 1040N's amounts in whole dollars beside the printed 00, with no cents, on all three pages (F1)", async () => {
    const { forms, pages } = await drawn(golden("ne-single-wages-interest"));
    expect(forms).toEqual(["NE1040N"]);
    expect(row(pages, "NE1040N", "5")).toEqual(["40,120"]);
    expect(row(pages, "NE1040N", "14")).toEqual(["31,270"]);
    expect(row(pages, "NE1040N", "15")).toEqual(["1,122"]);
    expect(row(pages, "NE1040N", "35")).toEqual(["946"]);
    expect(row(pages, "NE1040N", "64")).toEqual(["54"]);
    const words = pages.NE1040N!.slice(0, 3).flat().map((each) => each.text);
    expect(words.filter((each) => /\.\d\d$/.test(each))).toEqual([]);
    // Each amount ends left of the "00" DOR prints at x 572, in its own box.
    const place = rules.forms.get("NE1040N")!.fields.find((field) => field.key === "5")!;
    expect(place.x).toBeLessThan(572);
  });

  it("writes line 5 and line 59 even when they are 0, and leaves other zero lines blank (F2)", async () => {
    const input = golden("ne-single-wages-interest");
    const none = { ...input, slips: [] };
    const { pages } = await drawn(none);
    expect(row(pages, "NE1040N", "5")).toEqual(["0"]);
    expect(row(pages, "NE1040N", "59")).toEqual(["0"]);
    expect(row(pages, "NE1040N", "15")).toEqual([]);
    expect(row(pages, "NE1040N", "64")).toEqual([]);
  });

  it("writes a negative amount with a minus sign (F3)", async () => {
    // A head of household with $10,000 of wages: line 11 is $10,000 less the $12,950 deduction.
    const input = golden("ne-care-agi-22000");
    const low = { ...input, slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "10000", "5": "10000", "16": "10000" } } : slip)) };
    const { pages } = await drawn(low);
    expect(row(pages, "NE1040N", "11")).toEqual(["-2,950"]);
    expect(row(pages, "NE1040N", "14")).toEqual([]);
    // $2,500 of wages and a $3,000 capital loss: federal AGI is -$500, on Form 1040N line 5 and Form 2441N line 7 alike.
    const loss = {
      ...input,
      slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "2500", "5": "2500", "16": "2500" } } : slip)),
      answers: { ...input.answers, p1: { ...input.answers.p1, hasLossCarryover: true, shortLossCarryover: "5000", longLossCarryover: "0" } },
    };
    const care = await drawn(loss);
    expect(care.forms).toContain("NE2441N");
    expect([row(care.pages, "NE1040N", "5"), row(care.pages, "NE2441N", "7")]).toEqual([["-500"], ["-500"]]);
  });

  it("answers both questions atop page 1: digital assets as the federal return does, and No to the foreign adversarial company (F4)", async () => {
    const no = await drawn(golden("ne-joint-children"));
    expect([ticked(no.pages, "NE1040N", "digitalAssetsYes"), ticked(no.pages, "NE1040N", "digitalAssetsNo"), ticked(no.pages, "NE1040N", "foreignAdversarialNo")]).toEqual([false, true, true]);
    const input = golden("ne-joint-children");
    const yes = await drawn({ ...input, answers: { ...input.answers, p2: { ...input.answers.p2, digitalAssets: true } } });
    expect([ticked(yes.pages, "NE1040N", "digitalAssetsYes"), ticked(yes.pages, "NE1040N", "digitalAssetsNo")]).toEqual([true, false]);
  });

  it("fills in the joint return's status, exemptions and dependents, and Schedule I with its lines (pages 1 and 2 only)", async () => {
    const { forms, pages } = await drawn(golden("ne-joint-children"));
    expect(forms).toEqual(["NE1040N", "NESI"]);
    expect([ticked(pages, "NE1040N", "joint"), ticked(pages, "NE1040N", "single"), ticked(pages, "NE1040N", "resident")]).toEqual([true, false, true]);
    expect([row(pages, "NE1040N", "4a"), row(pages, "NE1040N", "4b"), row(pages, "NE1040N", "4c"), row(pages, "NE1040N", "4")]).toEqual([["1"], ["1"], ["3"], ["5"]]);
    const words = pages.NE1040N!.flat().map((each) => each.text);
    for (const name of ["Asha", "Dev", "Mira"]) expect(words).toContain(name);
    expect(row(pages, "NE1040N", "13")).toEqual(["10,000"]);
    expect(row(pages, "NE1040N", "48")).toEqual(["1,000"]);
    expect(row(pages, "NESI", "22")).toEqual(["10,000"]);
    expect(row(pages, "NESI", "49")).toEqual(["10,000"]);
    expect(rules.forms.get("NESI")!.printPages?.never).toEqual([3, 4]);
  });

  it("places Schedule I line 22, whose box DOR's PDF draws upside down, upright inside its box, between lines 21 and 23", async () => {
    // DOR's 2026 Schedules I to III (8-418-2026, the SHA-256 its layout pins) draw line 22's field from y 606.42 down to
    // 596.75 (a negative height); lines 21 and 23 are drawn the right way up, 9.67 points high.
    const layout = (parse(readFileSync(join(APP_ROOT, "rules/us/2026/states/ne/form-layout.yaml"), "utf8")) as { formLayout: { NESI: { sha256: string; rows: Record<string, [number, number, number]> } } }).formLayout.NESI;
    expect(layout.sha256).toBe("eeaec4a4a380a362d45dcd2dc7a51b2d49affdb0dd0ca9149c951f1a27bb133c");
    const [page, , y] = layout.rows["22"]!;
    expect(page).toBe(2);
    expect(y).toBeGreaterThan(596.75);
    expect(y).toBeLessThan(606.42 - 4);
    expect(layout.rows["21"]![2] - y).toBeGreaterThan(8);
    expect(y - layout.rows["23"]![2]).toBeGreaterThan(8);
    const place = (id: string) => rules.forms.get("NESI")!.fields.find((field) => field.key === id)!;
    expect(place("22").y).toBe(y);
    // Its value is written there, its dollars ending in the box.
    const { pages } = await drawn(golden("ne-joint-children"));
    expect(row(pages, "NESI", "22")).toEqual(["10,000"]);
    expect(place("22").x).toBeLessThan(497.6 + 64.1);
  });

  it("prints Form 2441N page 1 with the refundable care credit, its decimals about the printed point, and line 35's box with the federal tax", async () => {
    const care = await drawn(golden("ne-care-agi-22001"));
    expect(care.forms).toEqual(["NE1040N", "NE2441N"]);
    expect(row(care.pages, "NE2441N", "6")).toEqual(["3,000"]);
    expect(row(care.pages, "NE2441N", "11")).toEqual(["1,242"]);
    expect(row(care.pages, "NE1040N", "42")).toEqual(["1,242"]);
    // .46 and .90: the whole part before DOR's point, the hundredths after it.
    const decimal = (id: string) => {
      const place = rules.forms.get("NE2441N")!.fields.find((field) => field.key === id)!;
      return care.pages.NE2441N![0]!.filter((each) => Math.abs(each.y - place.y) < 1).map((each) => [each.text, each.x < place.x ? "before" : "after"]);
    };
    expect(decimal("8")).toEqual([["0", "before"], ["46", "after"]]);
    expect(decimal("9")).toEqual([["0", "before"], ["90", "after"]]);
    // 1.00 at $22,000: "1" before the point, "00" after it.
    const whole = await drawn(golden("ne-care-agi-22000"));
    const place = rules.forms.get("NE2441N")!.fields.find((field) => field.key === "9")!;
    expect(whole.pages.NE2441N![0]!.filter((each) => Math.abs(each.y - place.y) < 1).map((each) => [each.text, each.x < place.x ? "before" : "after"])).toEqual([["1", "before"], ["00", "after"]]);
    const limited = await drawn(golden("ne-single-65-federal-tax-limit"));
    expect([ticked(limited.pages, "NE1040N", "federalTax"), row(limited.pages, "NE1040N", "35")]).toEqual([true, ["86"]]);
    expect(ticked(care.pages, "NE1040N", "federalTax")).toBe(false);
  });

  it("prints Form 2441N page 2, Part III, with dependent care benefits, its lines those of the federal Form 2441 two lines on", async () => {
    // $1,000 of dependent care benefits in box 10 of the W-2, all of it paid for the child's care: the return waits for
    // that answer, as Form 2441N's column (C) is each person's care without their share of the benefits (R-1).
    const input = golden("ne-care-agi-22001");
    const child = input.family.dependants[0]!;
    const benefits: EngineInput = {
      ...input,
      family: { ...input.family, dependants: [{ ...child, answers: { ...child.answers, careAccountPaid: "1000" } }] },
      answers: { ...input.answers, p1: { ...input.answers.p1, careBenefitsOverPlanOrInWages: false } },
      slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "1000" } } : slip)),
    };
    const evaluation = new Evaluation(rules, benefits);
    expect(evaluation.line("p1", "US.carePartIII").value?.toString()).toBe("1");
    const { forms, pages } = await drawn(benefits);
    expect(forms).toEqual(["NE1040N", "NE2441N"]);
    // Page 2 prints (ifCompleted), after page 1; the instructions (pages 3 to 5) never.
    const page2 = (id: string) => {
      const place = rules.forms.get("NE2441N")!.fields.find((field) => field.key === id)!;
      expect(place.page).toBe(2);
      return pages.NE2441N![1]!.filter((each) => Math.abs(each.y - place.y) < 1 && each.x < place.x && each.x + each.width <= place.x + 1).map((each) => each.text);
    };
    expect(page2("14")).toEqual(["1,000"]);
    // All $1,000 excluded (federal line 25), none taxable (26); line 6 is the $3,000 limit less them.
    expect([page2("27"), page2("28")]).toEqual([["1,000"], ["0"]]);
    expect(row(pages, "NE2441N", "6")).toEqual(["2,000"]);
    expect(page2("24")).toEqual(["0"]);
    // Lines 31 to 33: the $3,000 limit less the benefits, the care without them, the smaller on line 3.
    expect([page2("31"), page2("32"), page2("33"), row(pages, "NE2441N", "3")]).toEqual([["2,000"], ["3,000"], ["2,000"], ["2,000"]]);
    // Unanswered, the return waits for it: no Form 2441N.
    const unanswered = { ...benefits, family: input.family };
    expect(new Evaluation(rules, unanswered).line("p1", "NE1040.42").value).toBeNull();
  });

  it("prints Form 2441N's lines 3, 32 and 33 as column (C)'s total, each person's expenses in whole dollars (tax check SUG-13019, R-1)", async () => {
    // Two children with $2,000.50 of care each and $1,000 of benefits, $500 paid for each: $1,501 each in column (C).
    const input = golden("ne-care-agi-22001");
    const child = input.family.dependants[0]!;
    const answers = { ...child.answers, careExpenses: "2000.50", careAccountPaid: "500" };
    const two: EngineInput = {
      ...input,
      family: { ...input.family, dependants: ["Ana", "Ben"].map((name, index) => ({ ...child, id: `d${index + 1}`, name: `${name} Vega`, birthDate: `202${index + 1}-03-03`, answers })) },
      answers: { ...input.answers, p1: { ...input.answers.p1, careBenefitsOverPlanOrInWages: false } },
      slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "1000" } } : slip)),
    };
    const { pages } = await drawn(two);
    const page2 = (id: string) => {
      const place = rules.forms.get("NE2441N")!.fields.find((field) => field.key === id)!;
      return pages.NE2441N![1]!.filter((each) => Math.abs(each.y - place.y) < 1 && each.x < place.x && each.x + each.width <= place.x + 1).map((each) => each.text);
    };
    expect([page2("31"), page2("32"), page2("33")]).toEqual([["5,000"], ["3,002"], ["3,002"]]);
    expect([row(pages, "NE2441N", "3"), row(pages, "NE2441N", "6"), row(pages, "NE2441N", "11"), row(pages, "NE1040N", "42")]).toEqual([["3,002"], ["3,002"], ["1,243"], ["1,243"]]);
  });

  it("prints Form PTC page 1 with the community college property tax credit, and the voucher with an amount due", async () => {
    const credit = await drawn(golden("ne-retirees-joint"));
    expect(credit.forms).toEqual(["NE1040N", "NESI", "NEPTC"]);
    expect([row(credit.pages, "NEPTC", "1"), row(credit.pages, "NEPTC", "2a"), row(credit.pages, "NE1040N", "45")]).toEqual([["310"], ["310"], ["310"]]);
    expect(rules.forms.get("NEPTC")!.printPages?.never).toEqual([2, 3]);
    const owes = await drawn(golden("ne-freelancer-single"));
    expect(owes.forms).toEqual(["NE1040N", "NE1040V"]);
    expect(row(owes.pages, "NE1040V", "amount")).toEqual(["336"]);
  });
});

// What the worksheet, printed after the forms, gives for Nebraska's statements (tax check SUG-12818): the statement for
// Schedule I, line 1, with the interest on U.S. territory obligations left off it (Taxi Lead's option A), and Form
// 2441N's qualifying persons over the three its line 2 has room for (N1).
describe("Nebraska's statements, as the worksheet prints them", () => {
  const rules = rulesFor("us", 2026)!;
  const blank = async (pages: number) => {
    const doc = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) doc.addPage([612, 792]);
    return doc.save();
  };
  /** The return as it prints, its forms on blank pages: the worksheet, and every text the PDF draws, in order. */
  async function printed(input: EngineInput): Promise<{ sheet: Worksheet; text: string }> {
    const evaluation = new Evaluation(rules, input);
    const joint = input.family.filingStatus === "joint";
    const { filled, worksheet } = printedReturn(rules, evaluation, {
      year: { year: 2026, country: "us" },
      joint,
      personId: "p1",
      name: input.people[0]!.name,
      facts: personalFacts(input, "p1"),
      language: "en",
      slips: [],
      people: input.people.filter((each) => joint || each.id === "p1").map((each) => ({ personId: each.id, name: each.name, answers: input.answers[each.id]! })),
      hints: [],
      now: Date.UTC(2027, 1, 1),
    });
    const bytes = await buildReturnPdf(await Promise.all(filled.map(async (each) => ({ filled: each, template: await blank(each.form.pages) }))), worksheet);
    const text = (await textsOf(bytes)).flat().map((each) => each.text).join(" ").replace(/\s+/g, " ");
    return { sheet: worksheet([]), text };
  }
  const toFill = (sheet: Worksheet) => sheet.sections.find((section) => section.heading === "Forms to fill in yourself")?.rows ?? [];

  it("prints the statement for Schedule I, line 1 with the couple's amounts as the federal return prints them, and the blank line for the obligations", async () => {
    const { sheet, text } = await printed(read("ne-territory-bond-interest-joint").input);
    expect(toFill(sheet).map((row) => row.text)).toContain("A statement for Nebraska Schedule I, line 1, attached to Schedule I");
    for (const words of [
      'On it, with your name and Social Security number, write: "Statement for Nebraska Schedule I, line 1: interest on U.S. territory obligations.',
      "Federal Form 1040, line 2a (tax-exempt interest): $3,700.40.",
      "Less interest on obligations of U.S. territories included in it: $1,300.90.",
      "Nebraska Schedule I, line 1: $2,399.50, rounded to $2,400.00.",
      "isn't interest on obligations of the District of Columbia or of another state, which Neb. Rev. Stat. 77-2716(1)(c) adds.",
      "Puerto Rico 48 U.S.C. 745; Guam 48 U.S.C. 1423a; the U.S. Virgin Islands 48 U.S.C. 1403; American Samoa 48 U.S.C. 1670(b) (obligations issued after October 16, 2004); the Northern Mariana Islands, Covenant § 607(a) (48 U.S.C. 1801 note).",
      'Obligations (name each, and its territory): ______________________". Then name each obligation, and its territory, on its last line',
      // N2's notes, on the worksheet's Nebraska filing steps.
      "Nebraska: on Schedule I, write the name and the amount of each obligation whose interest is on line 1 (lines 1a and 1b) and on line 2 (lines 2a and 2b), and of each U.S. government obligation on line 17 (lines 17a and 17b).",
      'Nebraska: name each territory\'s obligation, and its territory, on the statement for Schedule I, line 1 (under "Forms to fill in yourself"): the return isn\'t finished until you do.',
    ]) {
      expect(text, words).toContain(words);
    }
    // Schedule I's line 1 as printed: $2,400.
    expect(text).toContain("2,400");
  });

  it("attaches the statement to Form 1040N when only a territory's bond interest leaves the return with no Schedule I", async () => {
    const { sheet, text } = await printed(read("ne-territory-bond-interest-not-required").input);
    expect(toFill(sheet).map((row) => row.text)).toEqual(["A statement for Nebraska Schedule I, line 1, attached to Form 1040N"]);
    expect(text).toContain("Federal Form 1040, line 2a (tax-exempt interest): $6,000.00. Less interest on obligations of U.S. territories included in it: $6,000.00. Nebraska Schedule I, line 1: $0.00, rounded to $0.00.");
    expect(text).not.toContain("Nebraska: on Schedule I, write the name and the amount of each obligation");
  });

  it("lists Form 2441N's fourth qualifying person for its statement", async () => {
    // ne-care-agi-22000 with four children in care: three on Form 2441N's line 2, the fourth on a statement (the federal
    // Form 2441 isn't printed: with no federal tax, there is no federal credit, so neither the note nor column (C)'s
    // heading sends the person to it; tax check SUG-13019, O8-1).
    const input = read("ne-care-agi-22000").input;
    const child = input.family.dependants[0]!;
    const four: EngineInput = {
      ...input,
      family: {
        ...input.family,
        dependants: ["Ana", "Ben", "Cal", "Dee"].map((name, index) => ({ ...child, id: `d${index + 1}`, name: `${name} Vega`, birthDate: `202${index}-03-03`, answers: { ...child.answers, careExpenses: String(2000 - index * 100) } })),
      },
    };
    const { sheet } = await printed(four);
    const rows = toFill(sheet);
    const statement = rows.find((row) => row.text === "A statement with your other qualifying persons, attached to Form 2441N")!;
    expect(statement.notes).toEqual([
      expect.stringMatching(/^Form 2441N's line 2 has room for three qualifying persons: Taxi listed the three with the highest qualifying expenses\. On a statement .*put your name and Social Security number on it\./),
      "Dee Vega: (A) first name: Dee; (A) last name: Vega; (B) Social Security number: fill in yourself; (C) qualified expenses incurred and paid in 2026 for them, in whole dollars: the care you entered for them in Taxi or, when Taxi filled in Form 2441N's Part III, their column (d) on your federal Form 2441's statement: fill in yourself",
    ]);
  });
});

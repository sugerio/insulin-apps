import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { textsOf, type PageText } from "../support/pdf.ts";
import { goldenCase } from "../support/golden.ts";

// Iowa's 2026 IA 1040 through the API (SUG-12280): golden cases entered as a person would, worked out as each case
// says, and printed on the IA 1040's own six pages, after the IRS's 2026 forms the return uses, with Schedule 1 on
// page 5 (SUG-11015 §9.1: a minus sign, "00" in each cents box, the county and school district numbers with their zeros); a
// refusal keeps the return from printing. The PDF is a stand-in with IDR's page count, each page saying which it is:
// the official PDF is never committed.

let server: TestServer;
afterEach(() => server.close());

/** A blank PDF of `count` pages, each saying which it is ("Source page 3") at its top. */
async function numbered(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= count; page += 1) doc.addPage([612, 792]).drawText(`Source page ${page}`, { x: 300, y: 780, size: 6, font });
  return doc.save();
}

/** IDR's 2026 IA 1040, as a stand-in with its page count; no other form is listed for an Iowa return. */
const iowaForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    if (url === "https://revenue.iowa.gov/media/4642/download") return numbered(6);
    throw new Error(`Only Iowa's 2026 IA 1040 is listed: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: iowaForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const goldenOf = (name: string) => goldenCase(`us-2026/${name}`) as Golden;

/**
 * A golden case's people, answers and slips, entered through the API, with the slips confirmed. The people named in
 * `outOfYear` are in the profile but not in the year (a spouse whose return isn't in Taxi).
 */
async function enter(
  golden: Golden,
  change: (input: EngineInput, answers: Record<string, Record<string, string | boolean>>) => void = () => {},
  outOfYear: string[] = [],
): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const input = structuredClone(golden.input);
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(input.answers);
  for (const each of input.family.dependants ?? []) answers[each.id] = structuredClone(each.answers ?? {});
  change(input, answers);
  const ids: Record<string, string> = {};
  for (const each of input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  for (const each of input.family.dependants ?? []) {
    const child = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201);
    ids[each.id] = child.id;
  }
  const inYear = Object.entries(ids).filter(([id]) => !outOfYear.includes(id)).map(([, id]) => id);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: inYear } }), 201);
  const couple = input.family.maritalStatus === "married";
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: input.family.maritalStatus,
        ...(couple ? { filingStatus: input.family.filingStatus } : {}),
        adults: input.people.filter((each) => !outOfYear.includes(each.id)).map((each) => ({ personId: ids[each.id], province: each.province, residentAllYear: true })),
      },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

/** The return's printed PDF, page by page. */
async function printed(personId: string): Promise<PageText[][]> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/pdf");
  return textsOf(new Uint8Array(await response.arrayBuffer()));
}

/** Each printed page's source page of the IA 1040 ("p1"), or "worksheet" for one of Taxi's own. */
const sources = (pages: PageText[][]) => pages.map((texts) => texts.find((text) => text.text.startsWith("Source page"))?.text.replace("Source page ", "p") ?? "worksheet");

/** The printed pages from the IA 1040's first: the IRS's 2026 forms the return uses print before it (SUG-8864). */
const fromIowa = (pages: PageText[][]) => {
  // Without its first page, slice(-1) would read the last page as the IA 1040's.
  const first = sources(pages).indexOf("p1");
  expect(first, "the IA 1040's first page is printed").toBeGreaterThanOrEqual(0);
  return pages.slice(first);
};

/** The texts written on a page at about a baseline, left to right. */
const onLine = (texts: PageText[], y: number) => texts.filter((text) => Math.abs(text.y - y) < 1.5).sort((a, b) => a.x - b.x).map((text) => text.text);

describe("a 2026 IA 1040 through the API", () => {
  it("is worked out for a couple filing jointly with three children as the golden case says, stored, and printed on its six pages", async () => {
    const golden = goldenOf("ia-joint-children");
    const { ids, year } = await enter(golden);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IA1040.2", "IA1040.3", "IA1040.4", "IA1040.5", "IA1040.19", "IA1040.22", "IA1040.30", "IA1040.32", "IA1040.37"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("IA"))).toEqual([]);
    // What is stored: the answers Iowa asked, the school district's code among them, read back with the estimate's input.
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ iaSchoolDistrict: "c85-d0225", iaCollegeSavings: "7000", iaCollegeSavingsMore: false, iaOtherAdditions: false });
    expect(self.questions).toEqual(expect.arrayContaining(["iaSchoolDistrict", "iaCollegeSavings", "iaCollegeSavingsMore", "iaOtherAdditions"]));

    const pages = await printed(ids.p1!);
    expect(sources(pages).filter((each) => each !== "worksheet")).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    const [page1, page2, page3, , page5] = fromIowa(pages);
    // Step 1: Story County (85), Ames (0225); Step 3: two personal credits and three dependants, with "00" in each
    // cents box.
    expect(page1!.map((text) => text.text)).toEqual(expect.arrayContaining(["Chris", "Patel", "Riya"]));
    expect(page1!.filter((text) => /^\d$/.test(text.text) && text.y > 410 && text.y < 435).map((text) => text.text).join("")).toBe("850225");
    expect(onLine(page1!, 194.9)).toEqual(["2", "80", "00"]);
    expect(onLine(page1!, 113.5)).toEqual(["3", "120", "00"]);
    // Page 2: the dependants, federal taxable income and the tax; page 3: the surtax (3% of $2,254) and the refund.
    expect(page2!.map((text) => text.text)).toEqual(expect.arrayContaining(["Asha", "Dev", "Mira", "Child"]));
    expect(onLine(page2!, 394.7)).toEqual(["87,800", "00"]);
    expect(onLine(page2!, 375.5)).toEqual(["-8,100", "00"]);
    expect(onLine(page2!, 283.7)).toEqual(["3,029", "00"]);
    expect(onLine(page3!, 593.1)).toEqual(["68", "00"]);
    expect(onLine(page3!, 183.9)).toEqual(["1,778", "00"]);
    // Schedule 1 (page 5): College Savings Iowa on line 14, and line 21 as a negative number.
    expect(onLine(page5!, 284.7)).toEqual(["8,100", "00"]);
    expect(onLine(page5!, 86)).toEqual(["-8,100", "00"]);
    // The worksheet names no Iowa form as not out: the IA 1040 is printed before it.
    const worksheet = fromIowa(pages).slice(6).map((page) => page.map((text) => text.text).join(" ")).join(" ");
    expect(worksheet).not.toContain("Iowa Department of Revenue: Form IA 1040");
    // Its Iowa lines (until the federal forms are out, it doesn't say how to file or where to mail: that is Finish's).
    expect(worksheet).toContain("Iowa: Iowa tax (Form IA 1040, line 5)");
  });

  it("adds the county's EMS surtax in Shelby County: Harlan's 7% and 1%", async () => {
    const { ids } = await enter(goldenOf("ia-joint-children"), (_input, answers) => {
      answers.p1!.iaSchoolDistrict = "c83-d2826";
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const lines = Object.fromEntries(estimate.result.people.find((each) => each.personId === ids.p1)!.lines.map((line) => [line.id, line.value]));
    // 8% of line 18's $2,254 is $180.32.
    expect([lines["IA1040.19"], lines["IA1040.22"]]).toEqual(["180", "2434"]);
    const [page1, , page3] = fromIowa(await printed(ids.p1!));
    expect(page1!.filter((text) => /^\d$/.test(text.text) && text.y > 410 && text.y < 435).map((text) => text.text).join("")).toBe("832826");
    expect(onLine(page3!, 593.1)).toEqual(["180", "00"]);
  });

  it("isn't printed when it is refused: another Iowa addition", async () => {
    const { ids, year } = await enter(goldenOf("ia-joint-children"), (_input, answers) => {
      answers.p2!.iaOtherAdditions = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toContain(
      "Other Iowa additions (IA 1040 Schedule 1, lines 3, 10 and 11), such as a withdrawal from an Iowa 529, ABLE or FirstHome Iowa account not used for qualified expenses, aren't worked out by Taxi",
    );
    expect(self.lines.find((line) => line.id === "IA1040.37")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Other Iowa additions");
  });

  it("isn't printed for spouses filing jointly who lived in different Iowa counties or school districts (R-IA8), and stores only the answer", async () => {
    const { ids, year } = await enter(goldenOf("ia-joint-children"), (_input, answers) => {
      answers.p1!.iaSpousesApartDistricts = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([
      "You and your spouse lived in different Iowa counties or school districts on December 31, and the Iowa Department of Revenue doesn't say which one a joint IA 1040 uses for the school district and EMS surtaxes (line 19), so Taxi doesn't prepare it",
    ]);
    expect(self.questions).toContain("iaSpousesApartDistricts");
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.questions).not.toContain("iaSpousesApartDistricts");
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ iaSpousesApartDistricts: true });
    for (const id of ["IA1040.5", "IA1040.19", "IA1040.22", "IA1040.32", "IA1040.37"]) expect(self.lines.find((line) => line.id === id)!.value, id).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("lived in different Iowa counties or school districts on December 31");
  });

  it("asks a separate filer whose spouse isn't in Taxi whether the spouse's Iowa net income was below zero: Not sure isn't printed, No is (R-IA6's gate)", async () => {
    // ia-married-filing-separately's person preparing alone, with $200,000 of wages and no Iowa tax withheld (SUG-11015
    // revision 3, §8).
    const { ids } = await enter(
      goldenOf("ia-married-filing-separately"),
      (input, answers) => {
        input.slips = input.slips
          .filter((slip) => slip.person === "p1")
          .map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "200000", "3": "200000", "5": "200000", "16": "200000", "17": "0" } } : slip));
        delete answers.p2;
        answers.p1 = { ...answers.p1!, spouseNonresidentAlien: false, qualifiedOvertime: "0", spouseItemizes: false, separateSpouseBoxes: false, iaSpouseNetIncomeBelowZero: "notSure" };
      },
      ["p2"],
    );
    const reason =
      "Iowa's alternate tax counts your spouse's income too, even on separate returns (IA 1040 Step 2 and the Alternate Tax Worksheet, 41-145), and Taxi doesn't have it, which can lower your tax when your spouse's Iowa net income is below zero";
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    let self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect([self.unhandled, self.questions.includes("iaSpouseNetIncomeBelowZero")]).toEqual([[reason], true]);
    expect(estimate.input.answers[ids.p1!]).toMatchObject({ iaSpouseNetIncomeBelowZero: "notSure" });
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.message).toContain("which can lower your tax when your spouse's Iowa net income is below zero");
    // No: prepared, owing $5,726, and printed.
    const year = await json<TaxYear>(server.call("GET", "/api/years/2026-us"));
    await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p1, answers: { iaSpouseNetIncomeBelowZero: "no" } } }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([]);
    expect(["IA1040.5", "IA1040.22", "IA1040.37"].map((id) => self.lines.find((line) => line.id === id)!.value)).toEqual(["6988", "7226", "5726"]);
    expect(sources(await printed(ids.p1!)).filter((each) => each !== "worksheet")).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
  });

  it("isn't printed on an IA 1040 that isn't the PDF its layout was measured on, naming the Iowa Department of Revenue and revenue.iowa.gov", async () => {
    server.close();
    // The stand-in, checked against the SHA-256 that pins IDR's own PDF.
    server = await startServer({ now: () => 1_798_761_600_000, forms: { ...iowaForms, checkHash: true } });
    await keepIrsForms2026(server.db);
    const { ids } = await enter(goldenOf("ia-joint-children"));
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 503);
    expect(refused.error.code).toBe("unavailable");
    expect(refused.error.message).toMatch(/^The Iowa Department of Revenue has changed Form IA 1040, Iowa Individual Income Tax Return on revenue\.iowa\.gov since this app measured it/);
  });
});

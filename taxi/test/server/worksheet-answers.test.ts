import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import type { Estimate, Person, Slip, TaxYear } from "#shared";
import { answerRow, printedReturn, type FormSource } from "../../src/app/server/lib/forms.ts";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { textsOf } from "../support/pdf.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCases as everyCase, goldenFolders, goldenInput } from "../support/golden.ts";

// The worksheet's answers are the answers the return read, and no other: an answer kept on the year from an earlier run
// (another state's, another province's, or one behind a condition that is no) changes nothing on it, so isn't printed.
// Such an answer stays stored, and printing changes nothing stored. Names, amounts and employers are fictional.

let server: TestServer | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** Blank pages for each form of the year's rules, as the other print tests use. */
function standIn(country: "ca" | "us"): FormSource {
  const rules = rulesFor(country, 2025)!;
  return {
    checkHash: false,
    async fetch(url) {
      const form = [...rules.forms.values()].find((each) => each.url === url || each.french?.url === url)!;
      const pdf = await PDFDocument.create();
      for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
      return pdf.save();
    },
  };
}

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const api = () => server!;
const addPerson = (name: string, relationship: string, birthDate: string) => json<Person>(api().call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);
const download = async (key: string, personId: string) => {
  const response = await api().call("GET", `/api/years/${key}/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.arrayBuffer();
};

/** A heading of the worksheet's answers: "Answers this return uses", or, on a joint return, each person's. */
const ANSWERS = /^(?:(.+)'s answers|Answers) this return uses$/;
/** The worksheet's headings that can come after its answers. */
const AFTER = ["Hints applied", "How each line is worked out"];

/** The worksheet's answers as printed, by heading: each section's texts, joined as they read. */
async function printedAnswers(bytes: ArrayBuffer): Promise<Map<string, string>> {
  const items = (await textsOf(bytes)).flat().map((item) => item.text);
  const sections = new Map<string, string>();
  let heading: string | undefined;
  for (const text of items) {
    if (ANSWERS.test(text)) {
      heading = text;
      sections.set(heading, "");
    } else if (AFTER.includes(text)) heading = undefined;
    else if (heading) sections.set(heading, `${sections.get(heading)} ${text}`.trim());
  }
  return sections;
}
/** A single return's answers, as printed. */
async function answersOf(bytes: ArrayBuffer): Promise<string> {
  const sections = await printedAnswers(bytes);
  expect([...sections.keys()]).toEqual(["Answers this return uses"]);
  return sections.get("Answers this return uses")!;
}

const storedAnswers = async (key: string, personId: string) =>
  (await json<Estimate>(api().call("GET", `/api/years/${key}/estimate`))).input.answers[personId] ?? {};

describe("the worksheet's answers on a US return", () => {
  const W2 = (personId: string, issuer: string, wages: string, state: string) => ({
    personId,
    type: "W2",
    issuer,
    boxes: { 1: wages, 2: "3500", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), ...(state === "CA" ? { 15: "CA", 16: wages, 17: "1500" } : {}) },
  });
  const FEDERAL = {
    hasWages: true,
    hasInterest: false,
    hasTipsOrOvertime: false,
    hasCarLoan: false,
    hasSelfEmployment: false,
    hasStudentLoan: false,
    paidForEducation: false,
    hasDividends: false,
    hasBrokerSales: false,
    hasLossCarryover: false,
    hasIraDistribution: false,
    hasPension: false,
    hasSocialSecurity: false,
    hasOtherIncome: false,
    medicaidWaiverPayments: false,
    otherSchedule2Tax: false,
    inmateWages: false,
    qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false,
    hasOtherSales: false,
    died: "no",
    digitalAssets: false,
    hasMarketplace: false,
    livedInCommunityState: false,
    spouseLivedInCommunityState: false,
    heldCommunityProperty: false,
    // Which number a person has, and the partnership questions: never listed (Question.identifier).
    registeredPartnerInCommunityState: false,
    partnerNotMarried: false,
    earlierMarriageInCommunityState: false,
    hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false,
    hasHsa: false,
    hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false,
    hasItemized: false,
    canBeClaimed: false,
    isBlind: false,
    estimatedPayments: "0", extensionPayment: "0",
  };
  const CALIFORNIA = { livedInCaliforniaAllYear: true, caEstimatedPayments: "0" };

  /** A finished 2025 US year in a state: Alex alone, or with Sam filing jointly, each with a W-2 and these answers. */
  async function finished(state: "FL" | "CA", answers: Record<string, string | boolean>, spouse?: Record<string, string | boolean>) {
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn("us") });
    const alex = await addPerson("Alex Rivera", "self", "1984-02-02");
    const sam = spouse ? await addPerson("Sam Rivera", "spouse", "1986-06-06") : undefined;
    const adults = [alex, ...(sam ? [sam] : [])];
    let year = await json<TaxYear>(api().call("POST", "/api/years", { body: { year: 2025, country: "us", people: adults.map((each) => each.id) } }), 201);
    year = await json<TaxYear>(
      api().call("PUT", "/api/years/2025-us/personal-info", {
        body: {
          revision: year.revision,
          maritalStatus: sam ? "married" : "single",
          ...(sam ? { filingStatus: "joint" } : {}),
          adults: adults.map((each) => ({ personId: each.id, province: state, residentAllYear: true })),
        },
      }),
    );
    for (const [index, each] of adults.entries()) {
      year = await json<TaxYear>(api().call("POST", "/api/years/2025-us/slips", { body: { revision: year.revision, ...W2(each.id, index ? "Initech" : "Acme Tools", index ? "30000" : "40000", state) } }), 201);
      const own = index ? spouse! : answers;
      year = await json<TaxYear>(api().call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: each.id, answers: { ...FEDERAL, ...own } } }));
    }
    year = await json<TaxYear>(api().call("POST", "/api/years/2025-us/slips/confirm", { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    return { alex, sam: sam! };
  }

  it("doesn't print California's question on a Florida return that still holds its answer, nor an answer behind a no", async () => {
    // Left on the year from an earlier run, in California and with tips: Florida has no state return, and with no tips
    // or overtime the return never reads the amount of tips.
    const { alex } = await finished("FL", { livedInCaliforniaAllYear: true, qualifiedTips: "500" });
    const answers = await answersOf(await download("2025-us", alex.id));
    expect(answers).not.toContain("You lived in California all of 2025");
    expect(answers).not.toContain("Qualified tips");
    // What the return did read is there, as it was: the no that left the tips unread, and a stored no as "No".
    expect(answers).toContain("No Tips or overtime pay");
    expect(answers).toContain("No You are blind");
    expect(answers).toContain("$0.00 Estimated tax payments");
    // Whether there were wages only asks for the W-2: the return reads the W-2's boxes, listed under the slips.
    expect(answers).not.toContain("Wages from an employer");
    // Both answers stay stored: printing changes nothing stored.
    expect(await storedAnswers("2025-us", alex.id)).toMatchObject({ livedInCaliforniaAllYear: true, qualifiedTips: "500" });
  });

  it("prints California's question on a California return", async () => {
    const { alex } = await finished("CA", { ...CALIFORNIA, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false });
    const answers = await answersOf(await download("2025-us", alex.id));
    expect(answers).toContain("Yes You lived in California all of 2025");
    expect(answers).toContain("No You rented your home in California for at least half of 2025");
  });

  it("lists each spouse's answers on a joint return under their name, each only as the return reads it", async () => {
    // Sam's New York answer is left from an earlier run; the joint California return reads Sam's California answer
    // (as spouse.answer.livedInCaliforniaAllYear), which is Sam's. Sam has an ITIN, which the return reads (the credits
    // that need a number) but never lists, as it doesn't list either spouse's partnership answers.
    const { alex } = await finished("CA", { ...CALIFORNIA, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false, livedInNewYorkAllYear: true }, {
      ...CALIFORNIA,
      isBlind: true,
      caPaidRent: false,
      livedInNewYorkAllYear: true,
      hasValidSSN: false,
      tin: "itin",
    });
    const sections = await printedAnswers(await download("2025-us", alex.id));
    expect([...sections.keys()]).toEqual(["Alex Rivera's answers this return uses", "Sam Rivera's answers this return uses"]);
    const alexs = sections.get("Alex Rivera's answers this return uses")!;
    const sams = sections.get("Sam Rivera's answers this return uses")!;
    expect(alexs).toContain("Yes You lived in California all of 2025");
    expect(alexs).toContain("No You are blind");
    expect(sams).toContain("Yes You lived in California all of 2025");
    expect(sams).toContain("Yes You are blind");
    expect(alexs).toContain("Yes You have a social security number valid for employment");
    expect(sams).toContain("No You have a social security number valid for employment");
    for (const each of [alexs, sams]) {
      expect(each).not.toContain("New York");
      expect(each).not.toContain("The number the IRS knows you by");
      expect(each).not.toContain("registered domestic partner");
      expect(each).not.toContain("not married to each other");
    }
  });
});

describe("the worksheet's answers on a Canadian return", () => {
  // A Quebec employer gives an RL-1 for the same pay as the T4 (its boxes for Quebec: QPP, QPIP and tax withheld).
  const SLIPS: Record<string, { type: string; issuer: string; boxes: Record<string, string> }[]> = {
    ON: [{ type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } }],
    QC: [
      { type: "T4", issuer: "Érable Conseil inc.", boxes: { 14: "62000", 17: "3744", 22: "7400", 26: "62000", 55: "306.28", 56: "62000" } },
      { type: "RL1", issuer: "Érable Conseil inc.", boxes: { A: "62000", B_A: "3744", E: "6900", G: "62000", H: "306.28", I: "62000" } },
    ],
  };

  /** People in a 2025 Canadian year in Ontario or Quebec, each with their slips confirmed and every question answered. */
  async function finished(province: "ON" | "QC", people: { name: string; answers: Record<string, string | boolean> }[]) {
    server = await startServer({ now: () => 1_767_225_600_000, forms: standIn("ca") });
    const added = [];
    for (const [index, each] of people.entries()) added.push(await addPerson(each.name, index ? "spouse" : "self", index ? "1987-09-15" : "1985-04-02"));
    let year = await json<TaxYear>(api().call("POST", "/api/years", { body: { year: 2025, people: added.map((each) => each.id) } }), 201);
    year = await json<TaxYear>(
      api().call("PUT", "/api/years/2025-ca/personal-info", {
        body: { revision: year.revision, maritalStatus: added.length > 1 ? "married" : "single", adults: added.map((each) => ({ personId: each.id, province, residentAllYear: true })) },
      }),
    );
    for (const each of added) {
      for (const slip of SLIPS[province]!) year = await json<TaxYear>(api().call("POST", "/api/years/2025-ca/slips", { body: { revision: year.revision, personId: each.id, ...slip } }), 201);
    }
    const estimate = await json<Estimate>(api().call("GET", "/api/years/2025-ca/estimate"));
    // A Quebec return's forest producers' question has no default: a no.
    const noDefault = province === "QC" ? { qcForestProducer: false } : {};
    for (const [index, each] of added.entries()) {
      const assumed = Object.fromEntries(estimate.result.people.find((person) => person.personId === each.id)!.estimates.map((item) => [item.question, item.assumed]));
      year = await json<TaxYear>(api().call("PUT", "/api/years/2025-ca/answers", { body: { revision: year.revision, personId: each.id, answers: { ...assumed, ...noDefault, ...people[index]!.answers } } }));
    }
    year = await json<TaxYear>(api().call("POST", "/api/years/2025-ca/slips/confirm", { body: { revision: year.revision } }));
    for (const each of year.returns) expect(each.steps.finish).toBe("done");
    return added;
  }

  it("doesn't print a question only Quebec's return reads on an Ontario return, and prints the T1's own, a no too", async () => {
    // Left from a year in Quebec. The T1 ticks the foreign property question, yes or no, though no line reads it.
    const [alex] = await finished("ON", [{ name: "Alex Martin", answers: { qcLivedAlone: true, hasForeignProperty: false } }]);
    const answers = await answersOf(await download("2025-ca", alex!.id));
    expect(answers).not.toContain("Lived alone all year (Quebec)");
    expect(answers).toContain("No Property outside Canada that cost more than $100,000");
    expect(await storedAnswers("2025-ca", alex!.id)).toMatchObject({ qcLivedAlone: true, hasForeignProperty: false });
  });

  it("prints the same question on a Quebec return, which reads it", async () => {
    const [camille] = await finished("QC", [{ name: "Camille Roy", answers: { qcLivedAlone: true } }]);
    expect(await answersOf(await download("2025-ca", camille!.id))).toContain("Yes Lived alone all year (Quebec)");
  });

  it("keeps each spouse's own answers on their own return's worksheet", async () => {
    const [alex, sam] = await finished("ON", [
      { name: "Alex Martin", answers: { hasForeignProperty: true } },
      { name: "Sam Martin", answers: { hasForeignProperty: false, qcLivedAlone: true } },
    ]);
    const alexs = await answersOf(await download("2025-ca", alex!.id));
    const sams = await answersOf(await download("2025-ca", sam!.id));
    expect(alexs).toContain("Yes Property outside Canada that cost more than $100,000");
    expect(alexs).not.toContain("No Property outside Canada");
    expect(sams).toContain("No Property outside Canada that cost more than $100,000");
    expect(sams).not.toContain("Yes Property outside Canada");
    expect(sams).not.toContain("Lived alone all year (Quebec)");
  });
});

describe("the worksheet's answers across the rules", () => {
  /** Each folder of golden cases with its year's rules, loaded once here before any test runs, and its cases' inputs. */
  const folders = goldenFolders().map((folder) => {
    const [country, year] = folder.split("-") as ["ca" | "us", string];
    return { folder, rules: rulesFor(country, Number(year))!, cases: everyCase(folder).map(({ name, golden }) => ({ name, input: golden.input })) };
  });

  /** A couple on one US return: the person preparing's, as the spouse has none of their own to print. */
  const filesJointly = (rules: NonNullable<ReturnType<typeof rulesFor>>, input: EngineInput) =>
    rules.country === "us" && input.family.maritalStatus === "married" && input.family.filingStatus === "joint" && input.people.length === 2;
  /** The people of a case with a return of their own: not a joint return's spouse, left out before anything is worked out. */
  const ownReturns = (rules: NonNullable<ReturnType<typeof rulesFor>>, input: EngineInput) =>
    input.people.filter((person) => !(filesJointly(rules, input) && person.role === "spouse"));

  /** What printing a golden case's return takes: the input printedReturn needs, and whether the app would print it. */
  function printing(rules: NonNullable<ReturnType<typeof rulesFor>>, input: EngineInput, person: EngineInput["people"][number], decided: Evaluation) {
    const jointly = filesJointly(rules, input);
    const result = decided.result();
    const own = result.people.find((each) => each.personId === person.id)!;
    const other = result.people.find((each) => each.personId !== person.id);
    const partner = input.people.find((each) => each.id !== person.id);
    const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
    const blockers = printBlockers({ rules, issues: [], answers: input.answers, slips }, own, other && partner ? { name: partner.name, result: other, joint: jointly } : undefined);
    const people = (jointly ? input.people : [person]).map((each) => ({ personId: each.id, name: each.name, answers: input.answers[each.id] ?? {} }));
    const printed = (evaluation: Evaluation) =>
      printedReturn(rules, evaluation, {
        year: { year: rules.year, country: rules.country as "ca" | "us" },
        joint: jointly,
        personId: person.id,
        name: person.name,
        facts: personalFacts(evaluation.input, person.id, { spouseName: partner?.name, spouseBirthDate: partner?.birthDate, joint: jointly }),
        language: "en",
        slips: slips.filter((slip) => slip.personId === person.id),
        people,
        hints: [],
        now: 1_767_225_600_000,
      });
    return { jointly, prints: blockers.length === 0 && (rules.forms.size > 0 || rules.formsNotOut.length > 0), people, printed, print: (evaluation: Evaluation) => printed(evaluation).worksheet([]) };
  }
  const listedIn = (worksheet: ReturnType<ReturnType<typeof printing>["print"]>) => worksheet.sections.filter((section) => ANSWERS.test(section.heading)).map((section) => section.rows);

  /**
   * Checks the answers listed on each return of a golden case that prints. What a return's printing reads, seen as an
   * evaluation that has worked out nothing else works each value out: not from the worksheet's own filter, so an answer
   * the filter leaves out (or lists unread) shows up. The worksheet's walk of what was read (reading().answers) isn't
   * counted: it reaches only values the printing worked out, so a value the walk works out itself is one the printing
   * never read, which fails the check. Evaluation.prototype is patched for this case only, and the file's tests run one
   * after another.
   */
  function checkListed(rules: NonNullable<ReturnType<typeof rulesFor>>, name: string, input: EngineInput) {
    const prototype = Evaluation.prototype as unknown as { compute(this: Evaluation, key: string): unknown; reading: Evaluation["reading"] };
    const { compute, reading } = prototype;
    const reads = new WeakMap<Evaluation, Set<string>>();
    const walked = new WeakMap<Evaluation, Set<string>>();
    let walking = false;
    try {
      prototype.compute = function (this: Evaluation, key: string) {
        const into = walking ? walked : reads;
        if (!into.has(this)) into.set(this, new Set());
        into.get(this)!.add(key);
        return compute.call(this, key);
      };
      prototype.reading = function (this: Evaluation) {
        const read = reading.call(this);
        return {
          ...read,
          answers: (personId: string) => {
            walking = true;
            try {
              return read.answers(personId);
            } finally {
              walking = false;
            }
          },
        };
      };
      for (const person of ownReturns(rules, input)) {
        // The year with the app's decisions made, as printReturn works it out for each return it prints.
        const decided = decide(rules, input);
        const { prints, people, print } = printing(rules, input, person, decided);
        if (!prints) continue;
        const fresh = new Evaluation(rules, decided.input);
        const listed = listedIn(print(fresh));
        const seen = reads.get(fresh)!;
        expect([...(walked.get(fresh) ?? [])], `${name}, ${person.id}: worked out by the worksheet's walk, not its printing`).toEqual([]);
        // Each person's answers that the printing read: never an identifying number's (Question.identifier), and never a
        // best decision's, which is the app's choice (decide sets a stored one aside).
        const expected = people.map((each) =>
          [...rules.questions.values()]
            .filter((question) => seen.has(`${each.personId}:answer.${question.id}`) && question.id in each.answers && !question.identifier && !question.best)
            .map((question) => answerRow(rules, question, each.answers[question.id]!)),
        );
        expect(listed, `${name}, ${person.id}`).toEqual(expected);
        // printReturn prints on the evaluation it worked the year's returns out on, both of a couple's: the same answers.
        expect(listedIn(print(decided)), `${name}, ${person.id}, after the year's result`).toEqual(expected);
      }
    } finally {
      prototype.compute = compute;
      prototype.reading = reading;
    }
  }

  // A test for each golden case, so that no test grows with the number of states.
  for (const { folder, rules, cases } of folders) {
    describe(`golden cases ${folder}: each return that prints lists every answer of the people on it that its printing read, and no other`, () => {
      for (const { name, input } of cases) it(`${name}.json`, () => checkListed(rules, `${folder}/${name}.json`, input));
    });
  }

  it("has returns that print in every folder, joint ones in each of the United States', over 300 of them and over 20 joint", () => {
    // The tests above pass a return that doesn't print: these keep them from passing on none. Whether a return prints is
    // worked out as they work it out, without printing it, and only until each count is reached, so that this test
    // doesn't grow with the number of states either.
    const returns = folders.flatMap(({ folder, rules, cases }) =>
      cases.flatMap(({ input }) => ownReturns(rules, input).map((person) => ({ folder, rules, input, person, joint: filesJointly(rules, input) }))),
    );
    const known = new Map<(typeof returns)[number], boolean>();
    let printed = 0;
    let joint = 0;
    const prints = (each: (typeof returns)[number]) => {
      if (!known.has(each)) {
        const yes = printing(each.rules, each.input, each.person, decide(each.rules, each.input)).prints;
        known.set(each, yes);
        if (yes) printed += 1;
        if (yes && each.joint) joint += 1;
      }
      return known.get(each)!;
    };
    for (const { folder, rules } of folders) {
      const own = returns.filter((each) => each.folder === folder);
      expect(own.some(prints), `${folder}: a return that prints`).toBe(true);
      if (rules.country === "us") expect(own.some((each) => each.joint && prints(each)), `${folder}: a joint return that prints`).toBe(true);
    }
    for (const each of returns) if (each.joint && joint <= 20) prints(each);
    for (const each of returns) if (printed <= 300) prints(each);
    expect(printed).toBeGreaterThan(300);
    expect(joint).toBeGreaterThan(20);
  });

  it("leaves off a spouse's worksheet their answer that only the other return reads", () => {
    // 2026's forms aren't out, so nothing on Jordan's return reads the tuition Jordan transfers: only Casey's return
    // does (spouse.line.S11.24, on its Schedule 2). It is Jordan's answer, and not one Jordan's return uses.
    const input = goldenInput("ca-2026/bc-student-couple");
    const rules = rulesFor("ca", 2026)!;
    const decided = decide(rules, input);
    const p1 = input.people.find((each) => each.id === "p1")!;
    expect(decided.result().people.find((each) => each.personId === "p1")!.questions).toContain("tuitionTransfer");
    expect(Number(input.answers.p1!.tuitionTransfer)).toBeGreaterThan(0);
    const { prints, print, printed } = printing(rules, input, p1, decided);
    expect(prints).toBe(true);
    const ask = rules.questions.get("tuitionTransfer")!.ask;
    const [rows] = listedIn(print(decided));
    expect(rows!.map((row) => row.text)).not.toContain(ask);
    expect(rows!.length).toBeGreaterThan(5);
    // Each print notes only its own work: Casey's return printed on the same evaluation before Jordan's worksheet is
    // drawn (which reads Jordan's transfer) leaves Jordan's answers as they were.
    const jordans = printed(decided);
    printing(rules, input, input.people.find((each) => each.id === "p2")!, decided).print(decided);
    const [after] = listedIn(jordans.worksheet([]));
    expect(after).toEqual(rows);
  });
});

import { describe, expect, it } from "vitest";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import { partApplies } from "../../src/app/shared/progress.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// New York's nonresident return for 2026, Form IT-203, with Form IT-203-B's Schedule A, and the hook New Jersey's
// Schedule NJ-COJ reads it through (rules/us/2026/states/ny/nonresident.yaml; Build SUG-12313, Figures SUG-12306 with
// Taxi Lead's decisions of card 93c0013b). The golden cases (us-2026 ny-nr-*) hold the figures' lines to the cent; these
// tests hold what each rule changes, each failing without it. Every amount below is worked out by hand from the forms'
// lines (IT-203-I (2026), IT-203-B (2026) and the 2026 New York State rate schedule), never read from the engine.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A case's input with some of the person's answers changed (undefined removes one), and its slips replaced. */
function changed(input: EngineInput, answers: Record<string, string | boolean | undefined>, slips?: InputSlip[], personId = "p1"): EngineInput {
  const copy = structuredClone(input);
  const theirs = { ...copy.answers[personId] } as Record<string, string | boolean>;
  for (const [id, value] of Object.entries(answers)) {
    if (value === undefined) delete theirs[id];
    else theirs[id] = value;
  }
  copy.answers[personId] = theirs;
  if (slips) copy.slips = slips;
  return copy;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line(personId, id).value?.toString() ?? null);
};
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const refused = (input: EngineInput, personId = "p1") => person(input, personId).unhandled.join(" ");
const w2 = (id: string, boxes: Record<string, string>, issuer: string, personId = "p1"): InputSlip => ({ id, person: personId, type: "W2", issuer, boxes });

/** What stands between the return and its printing (Finish's "Before you file"). */
function blockers(input: EngineInput, personId = "p1"): string[] {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const own = result.people.find((each) => each.personId === personId)!;
  return printBlockers(year, own, undefined).map((blocker) => blocker.text);
}

// The IT-203 questions, each asked only where it changes the return.
const NONRESIDENT = [
  "nyLivingQuarters", "nyAbodeSubstantiallyAllYear", "ny184Days", "nyYonkersEarnings", "nyAllocatedIncome", "nyWorkedOutside", "nyDaysTotal", "nyDaysWeekend", "nyDaysHolidays",
  "nyDaysSick", "nyDaysVacation", "nyDaysOther", "nyDaysOutside", "nyDaysHome", "nyHomeOfficeEmployer", "nyOtherW2NyWork",
];
const askedOf = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => NONRESIDENT.includes(id)).sort();
// The Schedule A days Income's card draws (ModuleStep's partApplies), each part's askedWhen line worked out on the saved answers.
const SCHEDULE_A_DAYS = ["nyDaysTotal", "nyDaysWeekend", "nyDaysHolidays", "nyDaysSick", "nyDaysVacation", "nyDaysOther", "nyDaysOutside", "nyDaysHome"];
const drawnOf = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return SCHEDULE_A_DAYS.filter((id) => partApplies(rules, rules.questions.get(id)!, () => "", (each) => evaluation.line(personId, each).value?.toString() !== "0"));
};

// A New Jersey resident with $85,000 of New York wages (box 16 = box 1): line 45 1.0000.
const njWages = golden("ny-nr-nj-wages");
// A Floridian with $110,000 from a New York employer and 58 workdays outside New York (Schedule A, 0.8712).
const scheduleA = golden("ny-nr-fl-schedule-a");
// Pair A: a New Jersey resident, one W-2 read as two slips (New York's line first), $200 of bank interest.
const pair = golden("ny-nr-pair-nj-commuter");
// Connecticut residents filing jointly, only one with New York wages.
const joint = golden("ny-nr-ct-joint-one-earner");

describe("Form IT-203's income percentage (line 45)", () => {
  it("is line 31's New York State amount over its Federal amount, rounded to the fourth decimal place", () => {
    // $117 of bank interest beside the $85,000: New York AGI $85,117, taxable income $77,117, tax $586 + 5.4% × $63,217 =
    // $3,999.72 → $4,000. 85,000 / 85,117 = 0.998625… → 0.9986, and line 46 $4,000 × 0.9986 = $3,994.40 → $3,994 (unrounded,
    // $3,994.50 → $3,995; to two decimals, 1.00 → $4,000).
    const interest = changed(njWages, { hasInterest: true, nomineeAmounts: false }, [...njWages.slips, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Savings Bank", boxes: { "1": "117" } }]);
    expect(lines(interest, ["IT203.31", "IT203.31s", "IT203.37", "IT203.38", "IT203.45", "IT203.46"])).toEqual(["85117", "85000", "77117", "4000", "0.9986", "3994"]);
  });

  it("can be more than 1.0000 (IT-203-I (2026), line 45)", () => {
    // A Floridian's $50,000 of New York wages and $5,000 paid into New York's 529 program: the Federal amount column
    // subtracts it (line 29, $45,000), the New York State amount column doesn't (it relates to no New York income):
    // 50,000 / 45,000 = 1.1111. Taxable income $37,000, the Tax Table's row $37,000 to $37,050 at its middle: $586 +
    // 5.4% × $23,125 = $1,834.75 → $1,835; line 46 $1,835 × 1.1111 = $2,038.87 → $2,039.
    const wages = [w2("p1-w2-0", { "1": "50000", "2": "5000", "3": "50000", "4": "3100", "5": "50000", "6": "725", "15": "NY", "16": "50000", "17": "2000" }, "Harbor Point Capital")];
    const input = changed(scheduleA, { hasInterest: false, nyWorkedOutside: false, ny529: "5000" }, wages);
    expect(lines(input, ["IT203.31", "IT203.31s", "IT203.37", "IT203.38", "IT203.45", "IT203.46"])).toEqual(["45000", "50000", "37000", "1835", "1.1111", "2039"]);
  });
});

describe("Form IT-203's New York wages (line 1)", () => {
  it("are box 1 of the New York W-2, not box 16, once some workdays were outside New York (Schedule A)", () => {
    // ny-nr-nj-box16-differs: box 16 $68,000 of box 1's $85,000; 234 of 234 days in New York.
    const differs = golden("ny-nr-nj-box16-differs");
    expect(lines(differs, ["IT203B.1o", "IT203B.1n", "IT203B.1p", "IT203.1s"])).toEqual(["85000", "1", "85000", "85000"]);
    // Without Schedule A (every workday in New York) line 1 is box 1 too, whatever box 16 says.
    const inNewYork = changed(differs, { nyWorkedOutside: false });
    expect(line(inNewYork, "IT203.1s")).toBe("85000");
    expect(askedOf(inNewYork)).toEqual(["nyAllocatedIncome", "nyLivingQuarters", "nyWorkedOutside", "nyYonkersEarnings"]);
  });

  it("take Schedule A's days: line 1f's other nonworking days too, and line 1n to four decimals", () => {
    // 5 other nonworking days: 1g 137, 1h 228, 1l 228 - 30 = 198, 1n 198 / 228 = 0.868421… → 0.8684, 1p $110,000 × 0.8684 =
    // $95,524.
    const other = changed(scheduleA, { nyDaysOther: "5" });
    expect(lines(other, ["IT203B.1f", "IT203B.1g", "IT203B.1h", "IT203B.1k", "IT203B.1l", "IT203B.1m", "IT203B.1n", "IT203B.1p", "IT203.1s"])).toEqual([
      "5", "137", "228", "30", "198", "228", "0.8684", "95524", "95524",
    ]);
    // The days are asked only with a Yes; the bona fide office question only with days at home taken back (line 1j).
    expect(askedOf(scheduleA)).toEqual(NONRESIDENT.filter((id) => !["nyAbodeSubstantiallyAllYear", "ny184Days", "nyOtherW2NyWork"].includes(id)).sort());
    expect(askedOf(changed(scheduleA, { nyDaysHome: "0", nyHomeOfficeEmployer: undefined }))).not.toContain("nyHomeOfficeEmployer");
  });

  it("refuse days that don't fit together, a home office that is the employer's, and a second New York job with Schedule A", () => {
    expect(refused(changed(scheduleA, { nyDaysHome: "59" }))).toContain("Your days for Form IT-203-B's Schedule A don't fit together");
    expect(refused(changed(scheduleA, { nyDaysOutside: "240" }))).toContain("Your days for Form IT-203-B's Schedule A don't fit together");
    expect(refused(changed(scheduleA, { nyHomeOfficeEmployer: true }))).toContain("Your employer made your home office one of its own offices");
    const second = [...scheduleA.slips, w2("p1-w2-1", { "1": "20000", "2": "2000", "3": "20000", "4": "1240", "5": "20000", "6": "290", "15": "NY", "16": "20000", "17": "900" }, "Midtown Advisory LLC")];
    expect(refused(changed(scheduleA, {}, second))).toContain("More than one of your Forms W-2 shows New York, and you worked outside New York State at one of those jobs");
    // Refused whatever the days: they aren't asked then, nor drawn on Income's card (the e2e test SUG-14642).
    expect(askedOf(changed(scheduleA, {}, second))).not.toContain("nyDaysTotal");
    expect(drawnOf(changed(scheduleA, {}, second))).toEqual([]);
    expect(drawnOf(scheduleA)).toEqual(SCHEDULE_A_DAYS);
    // Two New York jobs with every workday in New York: both W-2s' box 1.
    expect(line(changed(scheduleA, { nyWorkedOutside: false }, second), "IT203.1s")).toBe("130000");
  });

  it("are the same wages New Jersey's return takes from its own line, counted once on the federal return", () => {
    // Pair A's W-2 read as two slips: New York's line first, with the federal boxes; New Jersey's second.
    expect(lines(pair, ["F1040.1a", "IT203.1", "IT203.1s", "NJ1040.15"])).toEqual(["90000", "90000", "90000", "90000"]);
  });

  it("refuse a New York line entered without the federal boxes, and ask before they stop there", () => {
    // The same W-2 with New Jersey's line first: the New York slip has no box 1 (Figures SUG-12306 §4, refusal 6).
    const [ny, nj, interest] = pair.slips as [InputSlip, InputSlip, InputSlip];
    const njFirst = [{ ...ny, boxes: { ...ny.boxes, "15": "NJ", "17": "0" } }, { ...nj, boxes: { "15": "NY", "16": "90000", "17": "4400" } }, interest];
    const input = changed(pair, {}, njFirst);
    expect(refused(input)).toContain("A Form W-2 shows New York on a line without its federal boxes: Form IT-203 takes a job's New York wages from its federal wages (box 1), not from box 16");
    expect(blockers(input).some((text) => text.startsWith("A Form W-2 shows New York on a line without its federal boxes"))).toBe(true);
    // Refused first: the question about the New Jersey line's W-2 isn't asked then.
    expect(askedOf(input)).not.toContain("nyOtherW2NyWork");
  });

  it("ask once about work in New York for a job whose W-2 doesn't show it, and refuse a Yes", () => {
    // The Floridian's second job, a W-2 with no state line: No keeps its wages in the Federal amount column only.
    const noState = [...scheduleA.slips, w2("p1-w2-1", { "1": "10000", "2": "1000", "3": "10000", "4": "620", "5": "10000", "6": "145" }, "Gulf Coast Supply")];
    const without = changed(scheduleA, {}, noState);
    expect(askedOf(without)).toContain("nyOtherW2NyWork");
    const no = changed(scheduleA, { nyOtherW2NyWork: false }, noState);
    expect(lines(no, ["IT203.1", "IT203.1s"])).toEqual(["120000", "95832"]);
    expect(refused(changed(scheduleA, { nyOtherW2NyWork: true }, noState))).toContain("for a job whose Form W-2 doesn't show New York in box 15, or were paid for earlier work there: Form IT-203 needs that job's New York wages (line 1)");
    // Pay in the year for New York work of an earlier year is New York source income too (Tax Law 631(b)(1)(F)): the same
    // question asks about it, so severance from a former New York job on a W-2 that doesn't show New York is refused.
    expect(rules.questions.get("nyOtherW2NyWork")!.ask).toContain("received pay in 2026 from such a job for work you did in New York State in an earlier year (such as a bonus, deferred pay, termination or severance pay, or pay for a covenant not to compete)");
    // Not asked without such a W-2, nor for a W-2's second state line (no box 1 of its own), nor for one of box 1 $0.
    expect(askedOf(scheduleA)).not.toContain("nyOtherW2NyWork");
    expect(askedOf(pair)).not.toContain("nyOtherW2NyWork");
    const deferred = [...scheduleA.slips, w2("p1-w2-1", { "1": "0", "3": "5000", "5": "5000", "12E": "5000", "15": "FL" }, "Gulf Coast Schools")];
    expect(askedOf(changed(scheduleA, {}, deferred))).not.toContain("nyOtherW2NyWork");
  });
});

describe("New York's hook for another state's credit", () => {
  it("gives New Jersey's Schedule NJ-COJ line 50 and line 31's New York State amount, not the entries", () => {
    // Entries that would give other amounts are neither asked nor read while Taxi prepares the IT-203.
    const entries = changed(pair, { njCojTax: "1", njCojIncome: "1" });
    expect(lines(entries, ["IT203.50", "NJCOJ.9a", "IT203.31s", "NJCOJ.1"])).toEqual(["4273", "4273", "90000", "90000"]);
    expect(person(pair).questions).not.toContain("njCojTax");
    expect(person(pair).questions).not.toContain("njCojIncome");
  });

  /** nj-coj-ny-limit-binds-joint with the couple's W-2s the other way round: only the spouse had New York wages. */
  const spouseOnly = (): EngineInput => {
    const base = golden("nj-coj-ny-limit-binds-joint");
    const { njCojTax: _tax, njCojIncome: _income, ...own } = base.answers.p1 as Record<string, string | boolean>;
    return {
      ...base,
      slips: base.slips.map((slip) => (slip.type === "W2" ? { ...slip, person: slip.person === "p1" ? "p2" : "p1" } : slip)),
      answers: { ...base.answers, p1: { ...own, nyOtherW2NyWork: false }, p2: { ...base.answers.p2, nyWorkedOutside: false, nyAllocatedIncome: false } },
    };
  };

  it("gives it on a joint New Jersey return where only the spouse has New York wages, as the joint IT-203 holds it", () => {
    // The joint IT-203 is the same ($2,945 on $70,000), worked out on the person preparing's side though only the spouse
    // had New York wages, so Schedule NJ-COJ reads it there and asks neither entry.
    const swapped = spouseOnly();
    expect(lines(swapped, ["IT203.files", "IT203.50", "NJCOJ.9a", "IT203.31s", "NJCOJ.1"])).toEqual(["1", "2945", "2945", "70000", "70000"]);
    expect(person(swapped).questions).not.toContain("njCojTax");
    expect(person(swapped).questions).not.toContain("njCojIncome");
  });

  it("falls back on the entries when Taxi refuses that joint IT-203 too", () => {
    const yonkers = changed(spouseOnly(), { nyYonkersEarnings: true });
    expect(refused(yonkers)).toContain("the Yonkers nonresident earnings tax (Form Y-203) goes on Form IT-203, line 53");
    expect(person(yonkers).questions).toEqual(expect.arrayContaining(["njCojTax", "njCojIncome"]));
    expect(lines(yonkers, ["NJCOJ.9a", "NJCOJ.1"])).toEqual([null, null]);
    expect(lines(changed(yonkers, { njCojTax: "2500", njCojIncome: "65000" }), ["NJCOJ.9a", "NJCOJ.1"])).toEqual(["2500", "65000"]);
  });

  it("falls back on the entries when Taxi refuses the IT-203", () => {
    // The Yonkers nonresident earnings tax refuses the IT-203: New Jersey asks both entries, and reads them.
    const yonkers = changed(pair, { nyYonkersEarnings: true });
    expect(refused(yonkers)).toContain("the Yonkers nonresident earnings tax (Form Y-203) goes on Form IT-203, line 53, which Taxi doesn't prepare");
    expect(person(yonkers).questions).toEqual(expect.arrayContaining(["njCojTax", "njCojIncome"]));
    expect(lines(changed(yonkers, { njCojTax: "4000", njCojIncome: "90000" }), ["NJCOJ.9a", "NJCOJ.1"])).toEqual(["4000", "90000"]);
  });

  it("lists Form IT-203 as a return of its own, not New York's nonresident return as a form the return may need", () => {
    const evaluation = new Evaluation(rules, pair);
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).not.toContain("New York's nonresident return");
    // The credit the NJ-1040 claims on Schedule NJ-COJ is its own line, printed with it (NJCOJ.9B), and New York's statutory
    // residency is asked on the IT-203 itself: no note says either (the carried-over F5 of #255's review).
    expect(notesOf(rules, evaluation, "p1", "finish").join(" ")).not.toContain("statutory resident");
    expect(line(pair, "NJ1040.44")).toBe("3549");
  });
});

describe("Item H and the statutory residency test", () => {
  it("are asked of every IT-203 filer, the abode only after a Yes and the days only after a second Yes", () => {
    expect(askedOf(njWages)).toEqual(["nyAllocatedIncome", "nyLivingQuarters", "nyWorkedOutside", "nyYonkersEarnings"]);
    const quarters = changed(njWages, { nyLivingQuarters: true });
    expect(askedOf(quarters)).toContain("nyAbodeSubstantiallyAllYear");
    expect(askedOf(quarters)).not.toContain("ny184Days");
    expect(askedOf(changed(quarters, { nyAbodeSubstantiallyAllYear: true }))).toContain("ny184Days");
  });

  it("refuse a statutory resident, naming Form IT-201, and take the return with either answer No", () => {
    const resident = changed(njWages, { nyLivingQuarters: true, nyAbodeSubstantiallyAllYear: true, ny184Days: true });
    expect(refused(resident)).toContain("New York taxes you as a resident for all of 2026 (a statutory resident), on Form IT-201 rather than Form IT-203");
    expect(line(resident, "IT203.68")).toBeNull();
    const notResident = changed(njWages, { nyLivingQuarters: true, nyAbodeSubstantiallyAllYear: true, ny184Days: false });
    expect(lines(notResident, ["IT203.H", "IT203.50", "IT203.68"])).toEqual(["1", "3993", "107"]);
  });

  it("aren't asked of a New York resident, nor of someone in another state without New York wages", () => {
    expect(askedOf(golden("ny-single-albany"))).toEqual([]);
    const elsewhere = changed(njWages, {}, [w2("p1-w2-0", { "1": "85000", "2": "9200", "3": "85000", "4": "5270", "5": "85000", "6": "1232.50", "15": "NJ", "16": "85000", "17": "2500" }, "Hudson Analytics LLC")]);
    expect(askedOf(elsewhere)).toEqual([]);
    expect(line(elsewhere, "IT203.files")).toBe("0");
  });
});

describe("what Form IT-203's first build refuses (Figures SUG-12306 §14)", () => {
  it("gives a part-year resident Form IT-203 as a part-year resident's (SUG-12315), never New York's nonresident return for the whole year", () => {
    const wholeYear = "Taxi works out New York's nonresident return (Form IT-203) only for someone who lived all year in another state";
    const named = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).map((each) => each.form);
    // From New York to New Jersey on June 15: New York's resident for a time, not a nonresident. Until SUG-12315 Taxi named
    // New York's part-year resident return; now it prepares it (test/engine/new-york-part-year.test.ts).
    const moved = changed(njWages, { livedInStateAllYear: false, residence1State: "NY", residence2State: "NJ", residence2From: "2026-06-15" });
    expect(new Evaluation(rules, moved).stateReturns("p1")).toEqual([{ code: "NJ", kind: "partYear" }, { code: "NY", kind: "partYear" }]);
    expect(lines(moved, ["IT203.files", "NYPY.is"])).toEqual(["1", "1"]);
    expect(refused(moved)).not.toContain(wholeYear);
    expect(named(moved)).not.toContain("New York's part-year resident return");
    expect(named(moved)).not.toContain("New York's nonresident return");
    // The middle state of three: Pennsylvania, New York from March 1, New Jersey from September 1: a part-year resident
    // too, whose return Taxi refuses for its two moves.
    const middle = changed(njWages, { livedInStateAllYear: false, residence1State: "PA", residence2State: "NY", residence2From: "2026-03-01", residence3State: "NJ", residence3From: "2026-09-01" });
    expect(lines(middle, ["IT203.files", "NYPY.is"])).toEqual(["1", "1"]);
    expect(refused(middle)).toContain("You lived in three states in 2026, or in New York for two separate parts of it");
    // Never in New York (Pennsylvania, then New Jersey): still a nonresident, and refused in a nonresident's words, as before.
    const elsewhere = changed(njWages, { livedInStateAllYear: false, residence1State: "PA", residence2State: "NJ", residence2From: "2026-06-15" });
    expect(line(elsewhere, "IT203.files")).toBe("1");
    expect(refused(elsewhere)).toContain(wholeYear);
    // Where they lived not given yet: the kind of return waits on it, never reading it as 0 days in New York, and is
    // asked of a Floridian too, whose state has no return to ask it.
    const unsaid = changed(njWages, { livedInStateAllYear: false });
    expect(line(unsaid, "IT203.files")).toBeNull();
    const floridian = changed(scheduleA, { livedInStateAllYear: undefined });
    expect(line(floridian, "IT203.files")).toBeNull();
    expect(person(floridian).missing.map((each) => each.question)).toEqual(["livedInStateAllYear"]);
    // Once answered, those questions stay asked, on the part-year resident's Form IT-203 they give (the e2e test
    // SUG-14642), so a move from New York can be changed back on Personal info.
    const fromNewYork = changed(scheduleA, { livedInStateAllYear: false, residence1State: "NY", residence2State: "FL", residence2From: "2026-06-15" });
    expect(lines(fromNewYork, ["IT203.files", "NYPY.is"])).toEqual(["1", "1"]);
    expect(person(fromNewYork).questions).toEqual(expect.arrayContaining(["livedInStateAllYear", "residence1State", "residence2State", "residence2From"]));
    // As on a Floridian couple's joint return where the spouse without the New York W-2 moved from New York: theirs stay
    // asked, and the joint Form IT-203 with a part-year resident spouse is refused.
    const floridians = golden("nj-nr-joint-one-earner");
    const newYorkW2 = floridians.slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip));
    const spouseFromNewYork = changed(floridians, { livedInStateAllYear: false, residence1State: "NY", residence2State: "FL", residence2From: "2026-06-15" }, newYorkW2, "p2");
    expect(lines(spouseFromNewYork, ["IT203.files", "NYPY.is"], "p2")).toEqual(["1", "1"]);
    expect(refused(spouseFromNewYork)).toContain("at least one of you was a New York part-year resident");
    expect(person(spouseFromNewYork, "p2").questions).toEqual(expect.arrayContaining(["livedInStateAllYear", "residence1State", "residence2State", "residence2From"]));
    // New Jersey's credit for New York's tax waits on it too, asking neither of its entries meanwhile.
    const pair = golden("nj-coj-pair-ny-commuter");
    const waiting = changed(pair, { livedInStateAllYear: undefined });
    expect(person(waiting).missing.map((each) => each.question)).toEqual(["livedInStateAllYear"]);
    expect(person(waiting).questions).not.toEqual(expect.arrayContaining(["njCojTax"]));
  });

  it("refuses the joint Form IT-203 of a couple either of whom lived in New York for part of the year (SUG-12315)", () => {
    // New Jersey residents filing jointly, the person preparing with a New York W-2; either of them, or both, from New
    // York. New York's joint return is then a joint Form IT-203 with a part-year resident, which the figures give no case
    // for (NYPYSCOPE.joint). New Jersey's own refusal of spouses who didn't live there for the same part of the year is
    // #309's to keep.
    const couple = golden("nj-coj-ny-limit-binds-joint");
    const fromNewYork = { livedInStateAllYear: false, residence1State: "NY", residence2State: "NJ", residence2From: "2026-06-15" };
    const both = changed(changed(couple, fromNewYork, undefined, "p1"), fromNewYork, undefined, "p2");
    const kinds = [["partYear", "none"], ["nonresident", "partYear"], ["partYear", "partYear"]];
    [changed(couple, fromNewYork, undefined, "p1"), changed(couple, fromNewYork, undefined, "p2"), both].forEach((input, index) => {
      const evaluation = new Evaluation(rules, input);
      expect(["p1", "p2"].map((id) => evaluation.value(id, "state.kind@NY"))).toEqual(kinds[index]);
      expect(["p1", "p2"].map((id) => line(input, "IT203.files", id))).toEqual(["1", "1"]);
      expect(refused(input)).toContain("You file a joint federal return and at least one of you was a New York part-year resident");
    });
  });

  it("reads the spouse's days only for a state without a part-year resident's return, and only of a spouse in the same state", () => {
    // New Jersey prepares a part-year resident's return and takes a couple itself: a Floridian's New Jersey wages keep
    // their NJ-1040NR though the spouse lived in New Jersey until June, or hasn't said where they lived.
    const floridians = golden("nj-nr-joint-one-earner");
    const spouseFromNewJersey = changed(floridians, { livedInStateAllYear: false, residence1State: "NJ", residence2State: "FL", residence2From: "2026-06-15" }, undefined, "p2");
    expect(new Evaluation(rules, spouseFromNewJersey).value("p1", "state.kind@NJ")).toBe("nonresident");
    expect(new Evaluation(rules, changed(floridians, { livedInStateAllYear: undefined }, undefined, "p2")).value("p1", "state.kind@NJ")).toBe("nonresident");
    // New York prepares a part-year resident's return too (SUG-12315), so it reads only the person's own days, as New
    // Jersey does: the spouse's unanswered question leaves the person's kind alone (it holds the joint return's refusals).
    const unsaid = changed(golden("nj-coj-ny-limit-binds-joint"), { livedInStateAllYear: undefined }, undefined, "p2");
    expect(new Evaluation(rules, unsaid).value("p1", "state.kind@NY")).toBe("nonresident");
    expect(line(unsaid, "NYNRSCOPE.return")).toBeNull();
    // Not on a spouse outside the United States on December 31, who isn't asked where they lived: that joint return is
    // refused, as before.
    const abroad = changed({ ...joint, people: joint.people.map((each) => (each.id === "p2" ? { ...each, province: "ABROAD" } : each)) }, { livedInStateAllYear: undefined }, undefined, "p2");
    expect(new Evaluation(rules, abroad).value("p1", "state.kind@NY")).toBe("nonresident");
    expect(refused(abroad)).toContain("One of you lived in another state on December 31");
    expect(person(abroad, "p2").questions).not.toContain("livedInStateAllYear");
  });

  it("refuses spouses in two states on a joint return", () => {
    const apart = { ...joint, people: joint.people.map((each) => (each.role === "spouse" ? { ...each, province: "NJ" } : each)) };
    expect(refused(apart)).toContain("with a joint federal return, Taxi doesn't work out whether you file New York's nonresident return (Form IT-203) together or apart");
  });

  it("refuses a business, other income, and an IRA deduction or the tips subtraction with wages only partly New York's", () => {
    // Schedule C income of a nonresident (Form IT-203-A).
    const freelance = Object.fromEntries(Object.entries(golden("freelancer-single").answers.p1!).filter(([id]) => id.startsWith("business")));
    const business = changed(njWages, { hasSelfEmployment: true, ...freelance, nyBusinessZone: "outside" });
    expect(refused(business)).toContain("Business, farm or rental income while you lived outside New York: its New York part (Form IT-203-A) isn't worked out by Taxi");
    // An IRA deduction beside wages 87% New York's (Schedule A).
    const ira = changed(scheduleA, { hasIraContribution: true, iraContribution: "3000", hasRothContribution: false, coveredByPlan: false });
    expect(refused(ira)).toContain("An IRA deduction, with wages only partly for work done in New York State");
    // All the wages New York's: the IRA deduction is the New York State amount's too (line 18), $3,000 off line 19.
    const iraAll = changed(njWages, { hasIraContribution: true, iraContribution: "3000", hasRothContribution: false, coveredByPlan: false });
    expect(lines(iraAll, ["IT203.19", "IT203.19s", "IT203.31s"])).toEqual(["82000", "82000", "82000"]);
  });

  it("refuses income New York allocates on Form IT-203-F or by business volume, as the person answers (refusal 8)", () => {
    expect(refused(changed(njWages, { nyAllocatedIncome: true }))).toContain("commissions earned partly in New York, or pay for an earlier year's work: Form IT-203-F");
    // It names each item Form IT-203-F takes (IT-203-I (2026), line 1), restricted stock units as restricted stock
    // (TSB-A-24(9)I), and pay for an earlier year's work, split by that year's workdays (TSB-M-18(2)C,(3)I).
    const allocated = rules.questions.get("nyAllocatedIncome")!;
    for (const item of ["a termination agreement", "a covenant not to compete", "a stock option", "restricted stock or restricted stock units", "a stock appreciation right", "commissions", "work in an earlier year"]) {
      expect(allocated.ask, item).toContain(item);
    }
    expect(refused(changed(njWages, { nyAllocatedIncome: true }))).toContain("a covenant not to compete");
    // Commissions split by business volume, in the instructions' words (Taxi Lead's approval, SUG-12313 card f69472cd).
    expect(allocated.help).toContain("by the volume of business you transacted in New York State over your total volume of business");
    // The spouse's refusal on a joint IT-203 names the same items: the Connecticut spouse's W-2 made to show New York.
    const spouseNy = changed(joint, { nyWorkedOutside: false, nyAllocatedIncome: true, nyOtherW2NyWork: undefined }, joint.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip)), "p2");
    expect(refused(spouseNy)).toContain("Your spouse's income from a termination agreement, a covenant not to compete, a stock option, restricted stock or restricted stock units, or a stock appreciation right, commissions earned partly in New York");
    // Asked only of someone with wages on a W-2 that shows New York: not of the Connecticut spouse without one.
    expect(askedOf(joint, "p2")).not.toContain("nyAllocatedIncome");
  });

  it("refuses other income (a nonqualified plan's pension in box 11), and the tips subtraction with wages only partly New York's", () => {
    // The hand-over W-2 of w2-box11-nqdc-new-york, its $9,000 all a nonqualified plan's distribution (Schedule 1, line 8t).
    const nqdc = golden("w2-box11-nqdc-new-york").slips[0]!;
    const other = changed(njWages, {}, [...njWages.slips, { ...nqdc, id: "p1-w2-1", issuer: "Former Employer" }]);
    expect(refused(changed(other, { nyOtherW2NyWork: false }))).toContain("Other income on your federal return (Schedule 1, line 9");
    // ny-tips-server's $9,000 of qualified tips, on the Floridian's Schedule A job (0.8712 of the days in New York).
    const tips = golden("ny-tips-server");
    const partly = changed(scheduleA, { hasTipsOrOvertime: true, qualifiedTips: "9000", qualifiedOvertime: "0", unreportedTips: "no" }, scheduleA.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "7": "9000", "12TP": "9000" } } : slip)));
    expect(tips.slips[0]!.boxes["12TP"]).toBe("9000");
    expect(refused(partly)).toContain("New York's subtraction for qualified tips, with wages only partly for work done in New York State");
  });

  it("refuses 414(h) retirement contributions with Schedule A's nonconvenience days outside New York, and adds them in full when all the wages are New York's", () => {
    // Taxi Lead's answers of 2027-01-01 (SUG-14401, to the tax check SUG-14410 F4 and on line 1k): IT-203-I (2026) line 21
    // says both columns take the 414(h) contributions, while Step 4 and Tax Law 631(a)(2) take a modification into the
    // New York State amount column only to the extent it relates to New York sources. With days outside New York on
    // Schedule A's line 1k the two differ, and Taxi takes neither position. The Floridian's job, 58 days outside New York
    // of which 28 at home (line 1k 30, line 1n 0.8712), with $1,500 of 414(h) contributions.
    const message = "414(h) retirement contributions, with workdays outside New York State at your New York job that weren't days at home counted back to New York (Form IT-203-B, Schedule A, line 1k): Taxi can't yet say how much of the contributions goes in the New York State amount column of Form IT-203, line 21";
    const partly = changed(scheduleA, { nyPublicRetirement: "1500" });
    expect(refused(partly)).toContain(message);
    expect(blockers(partly).join(" ")).toContain(message);
    // Every workday outside New York (line 1n 0): line 1 has nothing in the New York State amount column, and the full
    // $1,500 there alone would make the return required, with tax on it.
    const outside = changed(scheduleA, { nyPublicRetirement: "1500", nyDaysOutside: "233", nyDaysHome: "0", nyHomeOfficeEmployer: undefined });
    expect(lines(outside, ["IT203B.1n", "IT203.1s"])).toEqual(["0", "0"]);
    expect(refused(outside)).toContain(message);
    // Every workday in New York (no Schedule A): the contributions relate to New York wages alone, and both columns take
    // them in full (line 21): $85,000 + $1,500 = $86,500 in each, line 45 1.0000.
    const inNewYork = changed(njWages, { nyPublicRetirement: "1500" });
    expect(refused(inNewYork)).not.toContain("414(h)");
    expect(lines(inNewYork, ["IT203.31", "IT203.31s", "IT203.45"])).toEqual(["86500", "86500", "1"]);
    // Every day outside New York a day at home counted back to New York (line 1k 0): lines 1l and 1h are 233, line 1n is
    // 1.0000 and line 1p is the whole $110,000, so both readings take the $1,500 in full. Federal column $110,000 + $1,200
    // of interest + $1,500 = $112,700; New York State column $110,000 + $1,500 = $111,500; line 45 111,500 / 112,700 =
    // 0.989352… → 0.9894.
    const atHome = changed(scheduleA, { nyPublicRetirement: "1500", nyDaysOutside: "28", nyDaysHome: "28" });
    expect(lines(atHome, ["IT203B.1k", "IT203B.1n", "IT203B.1p", "IT203.1s", "IT203.31", "IT203.31s", "IT203.45"])).toEqual(["0", "1", "110000", "110000", "112700", "111500", "0.9894"]);
    expect(refused(atHome)).toBe("");
    expect(blockers(atHome).join(" ")).not.toContain("414(h)");
    // One nonconvenience day outside New York (line 1k 1, line 1n 232 / 233 = 0.9957) is refused.
    const oneDay = changed(scheduleA, { nyPublicRetirement: "1500", nyDaysOutside: "29", nyDaysHome: "28" });
    expect(lines(oneDay, ["IT203B.1k", "IT203B.1n"])).toEqual(["1", "0.9957"]);
    expect(refused(oneDay)).toContain(message);
    // Without 414(h) contributions, the Schedule A return stands.
    expect(refused(changed(scheduleA, { nyPublicRetirement: "0" }))).not.toContain("414(h)");
    // A second W-2 that shows New York refuses the Schedule A whatever its days: the days outside New York and at home
    // aren't asked for the 414(h) contributions either, and days answered before don't add the 414(h) refusal.
    const second = [...scheduleA.slips, w2("p1-w2-1", { "1": "20000", "2": "2000", "3": "20000", "4": "1240", "5": "20000", "6": "290", "15": "NY", "16": "20000", "17": "900" }, "Midtown Advisory LLC")];
    const unasked = changed(scheduleA, { nyPublicRetirement: "1500", nyDaysOutside: undefined, nyDaysHome: undefined, nyHomeOfficeEmployer: undefined }, second);
    expect(askedOf(unasked)).not.toContain("nyDaysOutside");
    expect(askedOf(unasked)).not.toContain("nyDaysHome");
    expect(refused(unasked)).toContain("More than one of your Forms W-2 shows New York");
    expect(refused(changed(scheduleA, { nyPublicRetirement: "1500" }, second))).not.toContain("414(h)");
    // Nor while the contributions have no amount yet (box 11 on the W-2 without its part from a nonqualified plan).
    const pending = [{ ...second[0]!, boxes: { ...second[0]!.boxes, "11": "5000" } }, ...second.slice(1)];
    expect(askedOf(changed(scheduleA, { nyPublicRetirement: "1500", nyDaysOutside: undefined, nyDaysHome: undefined, nyHomeOfficeEmployer: undefined }, pending))).not.toContain("nyDaysOutside");
  });

  it("refuses a spouse's Schedule A on a joint IT-203: Taxi prints the person preparing's", () => {
    const both = changed(
      changed(joint, { nyWorkedOutside: true, nyAllocatedIncome: false, nyOtherW2NyWork: undefined, nyDaysTotal: "365", nyDaysWeekend: "104", nyDaysHolidays: "10", nyDaysSick: "0", nyDaysVacation: "10", nyDaysOther: "0", nyDaysOutside: "20", nyDaysHome: "0" }, joint.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip)), "p2"),
      {},
    );
    expect(refused(both)).toContain("Your spouse's New York job had workdays outside New York State: a joint Form IT-203 then needs a Form IT-203-B Schedule A for your spouse's job");
    // Refused whatever the days: the spouse isn't asked them, nor drawn them.
    expect(askedOf(changed(both, { nyDaysTotal: undefined, nyDaysOutside: undefined }, undefined, "p2"), "p2")).not.toContain("nyDaysTotal");
    expect(drawnOf(changed(both, { nyDaysTotal: undefined, nyDaysOutside: undefined }, undefined, "p2"), "p2")).toEqual([]);
  });

  it("refuses a W-2 that names Yonkers, as Form IT-201 does, whatever the answer about work in Yonkers", () => {
    // Yonkers tax withheld from a nonresident's wages is the Yonkers nonresident earnings tax's (Form Y-203): without the
    // refusal, line 64 would give the $425 back.
    const yonkers = changed(njWages, { nyYonkersEarnings: false }, njWages.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, "18": "85000", "19": "425", "20": "YONKERS" } })));
    expect(refused(yonkers)).toContain("A Form W-2 names Yonkers (box 20)");
    expect(askedOf(yonkers)).not.toContain("nyYonkersEarnings");
  });

  it("refuses Yonkers on the spouse's W-2 on a joint IT-203", () => {
    // The Connecticut spouse's W-2, with a second locality line (no box 1) for Yonkers.
    const spouse = changed(joint, {}, [...joint.slips, w2("p2-w2-1", { "18": "48000", "19": "240", "20": "YONKERS" }, "Mystic Harbor Co", "p2")]);
    expect(refused(spouse)).toContain("A Form W-2 names Yonkers (box 20)");
    expect(askedOf(spouse)).not.toContain("nyYonkersEarnings");
  });

  it("refuses Yonkers on a W-2's second state or locality line too", () => {
    // Pair A's W-2, read as two slips, with Yonkers on the New Jersey slip, which has no box 1.
    const second = changed(pair, {}, pair.slips.map((slip) => (slip.type === "W2" && !("1" in slip.boxes) ? { ...slip, boxes: { ...slip.boxes, "18": "90000", "19": "425", "20": "YONKERS" } } : slip)));
    expect(second.slips.some((slip) => slip.boxes["20"] === "YONKERS" && !("1" in slip.boxes))).toBe(true);
    expect(refused(second)).toContain("A Form W-2 names Yonkers (box 20)");
  });

  it("refuses taxable dependent care benefits, which line 1's New York State amount would need a part of", () => {
    // care-benefits-taxable's Floridian, the W-2 from a New York job: $1,700 of the $5,000 in box 10 is taxable (Form 1040,
    // line 1e), in line 1's Federal amount and not in its New York State amount, which would lower line 45.
    const care = golden("care-benefits-taxable");
    const input = changed(care, { livedInStateAllYear: true, nyWorkedOutside: false, nyLivingQuarters: false, nyYonkersEarnings: false, nySalesTax: "0", nyPublicRetirement: "0", ny529: "0", nyOtherAdditions: false, nyOtherSubtractions: false, nyEstimatedPayments: "0", nyAllocatedIncome: false }, care.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY", "16": slip.boxes["1"]!, "17": "2000" } } : slip)));
    expect(lines(input, ["IT203.files", "F1040.1e", "IT203.1", "IT203.1s"])).toEqual(["1", "1700", "49700", "48000"]);
    expect(refused(input)).toContain("Taxable dependent care benefits on your federal return (Form 1040, line 1e, from Form 2441)");
  });

  it("refuses New York tax withheld on a 1099-INT, and stops the printing", () => {
    const withheld = changed(pair, {}, [...pair.slips.filter((slip) => slip.type !== "INT"), { id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Savings Bank", boxes: { "1": "200", "15": "NY", "17": "10" } }]);
    expect(refused(withheld)).toContain("shows New York tax withheld on interest, dividends or nonemployee compensation, which Taxi can't claim on Form IT-203");
    expect(blockers(withheld).some((text) => text.includes("which Taxi can't claim on Form IT-203"))).toBe(true);
  });
});

describe("Form IT-203's itemized deduction (line 33, Form IT-196)", () => {
  it("takes subtraction F and the property tax credits off a nonresident's Form IT-196, as a resident's, and names Form IT-249", () => {
    // ny-nr-itemized-ltc: the New Jersey resident with $85,000 of New York wages, itemizing $12,000 of medical expenses, $4,000
    // of them long-term care premiums, and $9,000 of real estate tax. IT-196-I (2026)'s lines 5 through 7 and 41 apply to
    // every filer of Form IT-196: subtraction F is 0.3333 × $5,625 = $1,875, line 41 $4,100 + $1,875 = $5,975, line 49
    // $10,625, taxable $74,375, tax $586 + 5.4% × $60,475 = $3,851.65 → $3,852. Taxi asked neither of a nonresident
    // (#308; the tax check SUG-14888's N2): line 46 was $3,750, New York's tax $102 too low.
    const itemizer = golden("ny-nr-itemized-ltc");
    expect(lines(itemizer, ["NYS.lowersCanChange", "NYS.ltcAdjustment", "IT196.41", "IT196.49", "IT203.37", "IT203.46"])).toEqual(["1", "1875", "5975", "10625", "74375", "3852"]);
    expect(person(changed(itemizer, { itemLongTermCare: undefined })).missing.map((each) => each.question)).toEqual(["itemLongTermCare"]);
    expect(person(changed(itemizer, { nyPropertyTaxCredits: undefined })).missing.map((each) => each.question)).toEqual(["nyPropertyTaxCredits"]);
    // A $500 property tax rebate takes line 6 to $8,500.
    expect(line(changed(itemizer, { nyPropertyTaxCredits: "500" }), "IT196.6")).toBe("8500");
    // Form IT-249's credit, prorated by line 45 (1.0000 here), is named with Form IT-203-ATT (N5).
    expect(formsToAdd(rules, new Evaluation(rules, itemizer), "p1").map((each) => each.form)).toContain("Form IT-249, Claim for Long-Term Care Insurance Credit, with Form IT-203-ATT");
  });

  it("asks the spouse on a joint IT-203 nothing of item H for Form IT-249's note, which is the person preparing's", () => {
    // ny-nr-ct-joint-one-earner without the spouse's answer about living quarters in New York: item H is one answer on
    // a joint return, the person preparing's (IT203.H), so it waits for nothing on the spouse's side.
    const joint = golden("ny-nr-ct-joint-one-earner");
    const unasked = changed(joint, { nyLivingQuarters: undefined }, undefined, "p2");
    expect(person(unasked, "p2").missing.map((each) => each.question)).not.toContain("nyLivingQuarters");
    expect(blockers(unasked, "p2")).toEqual(blockers(joint, "p2"));
  });
});

describe("Form IT-203's deduction beside a spouse's New York return (line 33)", () => {
  /**
   * ny-itemize-separate-spouse-nj-files-itemizes, filing separately, with the spouse a Floridian whose W-2 shows New York
   * (`wages`, $1,500 withheld) and who has `spouseInterest` of mortgage interest, and the New York resident's mortgage
   * interest `interest`.
   */
  const separately = (wages: string, interest: string, spouse: Record<string, string | boolean> = {}, spouseInterest = "3000"): EngineInput => {
    const base = golden("ny-itemize-separate-spouse-nj-files-itemizes");
    const items = Object.fromEntries(Object.entries(base.answers.p1!).filter(([id]) => /^item|^mortgage/.test(id)));
    return {
      ...base,
      people: base.people.map((each) => (each.id === "p2" ? { ...each, province: "FL" } : each)),
      slips: [
        ...base.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "1": wages, "3": wages, "5": wages, "15": "NY", "16": wages, "17": "1500" } } : slip.type === "F1098" ? { ...slip, boxes: { ...slip.boxes, "1": interest } } : slip)),
        { id: "p2-m1098-0", person: "p2", type: "F1098", issuer: "Example Home Lender", boxes: { "1": spouseInterest, "2": "100000" } },
      ],
      answers: {
        ...base.answers,
        p2: { ...base.answers.p2, ...items, hasItemized: true, livedInStateAllYear: true, nyWorkedOutside: false, nyLivingQuarters: false, nyYonkersEarnings: false, nySalesTax: "0", nyPublicRetirement: "0", ny529: "0", nyOtherAdditions: false, nyOtherSubtractions: false, nyEstimatedPayments: "0", nyAllocatedIncome: false, nyTuitionPaid: false, ...spouse },
      },
    };
  };

  it("follows the rule that both spouses itemize or neither does, with a New York resident spouse filing separately", () => {
    // $40,000 of New York wages and the New York resident's $20,000 of mortgage interest: both New York returns are here and
    // required, so the couple's choice is made once for both (Tax Law 615(b)(1)), and both itemize. The IT-203 alone taking
    // the standard deduction would give $1,565.
    const input = separately("40000", "20000");
    // Every answer is given, so the choice is the one the couple pays less with, not its default.
    expect([...person(input).missing, ...person(input, "p2").missing]).toEqual([]);
    const decided = decide(rules, input);
    expect(["p1", "p2"].map((id) => decided.line(id, "NYS.itemizes").value?.toString())).toEqual(["1", "1"]);
    expect([decided.line("p1", "IT201.34"), decided.line("p2", "IT203.33"), decided.line("p2", "IT203.38")].map((each) => each.value?.toString())).toEqual(["20000", "3000", "1835"]);
    // The New York resident isn't asked whether the spouse itemizes on a New York return that is prepared here.
    expect(person(input).questions).not.toContain("nySpouseNyReturn");
  });

  it("asks the New York resident bound to itemize with the spouse's Form IT-203 for the STAR credit, though their own IT-196 is under the standard deduction", () => {
    // $3,000 of mortgage interest and $2,000 of real estate tax, $5,000 under the $8,000 standard deduction, beside the
    // Floridian's required IT-203 with $20,000 of mortgage interest: the two itemize (Tax Law 615(b)(1)), so the STAR credit
    // changes the New York resident's line 34. Taxi asked it only when the spouse lived in New York (the tax check
    // SUG-14888's N1).
    const input = changed(separately("40000", "3000", {}, "20000"), { itemRealEstateTax: "2000" });
    expect(lines(input, ["NYS.itemizedAtMost", "NYS.lowersCanChange"])).toEqual(["5000", "1"]);
    expect(person(input).missing.map((each) => each.question)).toContain("nyPropertyTaxCredits");
    const answered = changed(input, { nyPropertyTaxCredits: "500" });
    expect(["p1", "p2"].map((id) => decide(rules, answered).line(id, "NYS.itemizes").value?.toString())).toEqual(["1", "1"]);
    expect(line(answered, "IT196.6")).toBe("1500");
  });

  it("doesn't bind a New York resident to a spouse's Form IT-203 that New York doesn't require, and asks neither", () => {
    // $5,000 of New York wages, under the $8,000 standard deduction: the Floridian files Form IT-203 only to get back the
    // $1,500 withheld, which New York doesn't require (651(a)(3)), so 615(b)(1) doesn't bind the two returns, both here: each
    // itemizes the larger deductions (the New York resident's $9,000 and the Floridian's $10,000 of mortgage interest), and
    // neither is asked about the other's New York return, which the couple's choice would have taken back.
    const { nySpouseNyReturn: _answer, ...resident } = golden("ny-itemize-separate-spouse-nj-files-itemizes").answers.p1 as Record<string, string | boolean>;
    const input = { ...separately("5000", "9000", {}, "10000"), answers: { ...separately("5000", "9000", {}, "10000").answers, p1: resident } };
    expect(line(input, "IT203.required", "p2")).toBe("1");
    expect([...person(input).questions, ...person(input, "p2").questions]).not.toContain("nySpouseNyReturn");
    expect([...person(input).missing, ...person(input, "p2").missing]).toEqual([]);
    const decided = decide(rules, input);
    expect(["p1", "p2"].map((id) => decided.line(id, "NYS.itemizes").value?.toString())).toEqual(["1", "1"]);
    // With the Floridian's $3,000, the couple's choice would take the standard deduction for both ($9,000 + $3,000 is less
    // than $16,000): the New York resident itemizes the $9,000 alone, a tax of $2,105 rather than $2,159.
    const low = { ...separately("5000", "9000"), answers: { ...separately("5000", "9000").answers, p1: resident } };
    expect(person(low).questions).not.toContain("nySpouseNyReturn");
    expect([decide(rules, low).line("p1", "NYS.itemizes"), decide(rules, low).line("p1", "IT201.39")].map((each) => each.value?.toString())).toEqual(["1", "2105"]);
  });

  it("takes a part-year resident spouse's Form IT-203, prepared here since SUG-12315, as a New York return of the couple's", () => {
    // The Floridian moved from New York on June 15: $20,000 of the New York W-2's $40,000 earned while a resident, the
    // rest after. Their part-year Form IT-203 is prepared here, so the New York resident isn't asked about it, and it
    // isn't named as a return Taxi doesn't prepare.
    const moved = separately("40000", "20000", {
      livedInStateAllYear: false, residence1State: "NY", residence2State: "FL", residence2From: "2026-06-15",
      nyResidentWages: "20000", nyNonresidentNyWages: "20000", nyLocality: "elsewhere",
    });
    expect(lines(moved, ["IT203.files", "NYPY.is", "NYNR.preparedHere"], "p2")).toEqual(["1", "1", "1"]);
    expect(formsToAdd(rules, new Evaluation(rules, moved), "p2").map((each) => each.form)).not.toContain("New York's part-year resident return");
    expect(person(moved).questions).not.toContain("nySpouseNyReturn");
  });

  it("asks the New York resident about a statutory resident spouse's return, which is Form IT-201, not Taxi's", () => {
    const statutory = separately("40000", "20000", { nyLivingQuarters: true, nyAbodeSubstantiallyAllYear: true, ny184Days: true });
    expect(refused(statutory, "p2")).toContain("New York taxes you as a resident for all of 2026 (a statutory resident), on Form IT-201");
    expect(person(statutory).questions).toContain("nySpouseNyReturn");
    // The days only after a Yes to the abode, as on a return of one's own.
    const quarters = separately("40000", "20000", { nyLivingQuarters: true, nyAbodeSubstantiallyAllYear: undefined as never, ny184Days: undefined as never });
    const { nyAbodeSubstantiallyAllYear: _abode, ny184Days: _days, ...answered } = quarters.answers.p2 as Record<string, string | boolean>;
    const asking = { ...quarters, answers: { ...quarters.answers, p2: answered } };
    expect(askedOf(asking, "p2")).toContain("nyAbodeSubstantiallyAllYear");
    expect(askedOf(asking, "p2")).not.toContain("ny184Days");
  });
});

describe("Form IT-203's filing requirement and Form IT-203-C", () => {
  it("asks for the return over the standard deduction with New York income, or with New York tax withheld", () => {
    // $5,000 of New York wages alone, none withheld: New York AGI $5,000, not over $8,000.
    const small = [w2("p1-w2-0", { "1": "5000", "2": "300", "3": "5000", "4": "310", "5": "5000", "6": "72.50", "15": "NY", "16": "5000" }, "Harbor Point Capital")];
    const under = changed(scheduleA, { hasInterest: false, nyWorkedOutside: false, qualifyingChildOfOther: "no" }, small);
    expect(lines(under, ["IT203.files", "IT203.required"])).toEqual(["1", "0"]);
    expect(notesOf(rules, new Evaluation(rules, under), "p1", "finish").join(" ")).toContain("New York's filing requirement doesn't ask you to file Form IT-203 for 2026");
    // With $60,000 more of wages (outside New York): New York AGI $65,000, over $8,000 (Figures §1's example).
    const more = [...small, w2("p1-w2-1", { "1": "60000", "2": "6000", "3": "60000", "4": "3720", "5": "60000", "6": "870" }, "Gulf Coast Supply")];
    expect(line(changed(under, { nyOtherW2NyWork: false }, more), "IT203.required")).toBe("1");
    // With New York tax withheld, to get it back.
    const withheld = [{ ...small[0]!, boxes: { ...small[0]!.boxes, "17": "100" } }];
    expect(line(changed(under, {}, withheld), "IT203.required")).toBe("1");
  });

  it("goes with a joint IT-203 when only one spouse has New York income", () => {
    expect(line(joint, "IT203C.files")).toBe("1");
    const both = changed(joint, { nyWorkedOutside: false, nyAllocatedIncome: false, nyOtherW2NyWork: undefined }, joint.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip)), "p2");
    expect(lines(both, ["IT203.1s", "IT203C.files"])).toEqual(["120000", "0"]);
  });
});

describe("Form IT-203's printing", () => {
  /** The forms a person's PDF holds, by id, each with its amounts and its other entries by place. */
  const printed = (input: EngineInput, personId = "p1") => {
    const evaluation = new Evaluation(rules, input);
    const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
    return fillForms(rules, evaluation, personId, personalFacts(evaluation.input, personId, { joint })).map((filled) => ({
      id: filled.form.id,
      amounts: Object.fromEntries(filled.amounts.map((each) => [each.key, each.value.toString()])),
      marks: Object.fromEntries(filled.marks.map((each) => [each.key, each.kind === "tick" ? "X" : each.text])),
    }));
  };

  it("prints Form IT-203-B's Schedule A from the days, line 1n to four decimals, and Form IT-2", () => {
    const forms = printed(scheduleA);
    const it203b = forms.find((each) => each.id === "IT203B")!;
    expect(it203b.marks).toMatchObject({ "1a": "365", "1b": "104", "1g": "132", "1h": "233", "1i": "58", "1j": "28", "1k": "30", "1l": "203", "1m": "233" });
    expect([it203b.amounts["1n"], it203b.amounts["1o"], it203b.amounts["1p"]]).toEqual(["0.8712", "110000", "95832"]);
    expect(forms.map((each) => each.id)).toContain("IT2");
    // No Schedule A without workdays outside New York; but with item H's Yes, Form IT-203-B for Schedule B, which the person
    // completes by hand, with Schedule A left blank.
    expect(printed(njWages).map((each) => each.id)).not.toContain("IT203B");
    const quarters = printed(golden("ny-nr-nj-living-quarters")).find((each) => each.id === "IT203B")!;
    expect([quarters.amounts, quarters.marks["1a"]]).toEqual([{}, undefined]);
  });

  it("prints the person preparing's Schedule A on a joint IT-203, with Form IT-203-C", () => {
    // The Connecticut couple's New York earner with 20 workdays outside New York: 365 days less 124 not worked is 241, of
    // which 221 in New York State, 0.9170 (221 / 241 = 0.91701…), and line 1p $72,000 × 0.9170 = $66,024. Line 45 is then
    // $66,024 / $120,000 = 0.5502, and line 46 $5,363 × 0.5502 = $2,950.72 → $2,951.
    const days = changed(joint, { nyWorkedOutside: true, nyDaysTotal: "365", nyDaysWeekend: "104", nyDaysHolidays: "10", nyDaysSick: "0", nyDaysVacation: "10", nyDaysOther: "0", nyDaysOutside: "20", nyDaysHome: "0" });
    // No refusal of the IT-203's: only Connecticut's own, as without Schedule A.
    expect(refused(days)).toBe(refused(joint));
    const forms = printed(days);
    const it203b = forms.find((each) => each.id === "IT203B")!;
    expect(it203b.marks).toMatchObject({ "1a": "365", "1g": "124", "1h": "241", "1i": "20", "1k": "20", "1l": "221", "1m": "241" });
    expect([it203b.amounts["1n"], it203b.amounts["1o"], it203b.amounts["1p"]]).toEqual(["0.917", "72000", "66024"]);
    expect(forms.map((each) => each.id)).toContain("IT203C");
    expect(printed(days, "p2").map((each) => each.id)).not.toContain("IT203B");
    expect(lines(days, ["IT203.1s", "IT203.45", "IT203.46"])).toEqual(["66024", "0.5502", "2951"]);
  });

  it("prints Form IT-203-C with a joint IT-203 where one spouse has no New York income, the tax year written in", () => {
    const it203c = printed(joint).find((each) => each.id === "IT203C")!;
    expect(it203c.marks).toEqual({ taxYear: "2026" });
    expect(printed(njWages).map((each) => each.id)).not.toContain("IT203C");
  });

  it("shows the return's amounts on the estimate and the worksheet, not line 45's income percentage, which isn't one", () => {
    // Result and worksheet lines are shown as money: line 45's 0.8712 would read $0.87.
    const nonresident = rules.states.find((state) => state.title === "New York nonresident and part-year resident")!;
    expect(nonresident.result).not.toContain("IT203.45");
    expect(nonresident.worksheet).not.toContain("IT203.45");
  });

  it("names Form IT-203 among the Department's forms not out yet, not Form IT-201", () => {
    const notOut = formsNotOut(rules, new Evaluation(rules, njWages), "p1").find((each) => each.agency === "New York State Department of Taxation and Finance");
    expect(notOut?.forms).toEqual(["Form IT-203, Nonresident and Part-Year Resident Income Tax Return (New York State)"]);
  });
});

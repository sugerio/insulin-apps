import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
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
    // Refused whatever the days: they aren't asked then.
    expect(askedOf(changed(scheduleA, {}, second))).not.toContain("nyDaysTotal");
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
    expect(refused(changed(scheduleA, { nyOtherW2NyWork: true }, noState))).toContain("for a job whose Form W-2 doesn't show New York in box 15: Form IT-203 needs that job's New York wages (line 1)");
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
  it("refuses a part-year resident, in a nonresident's words, until SUG-12315", () => {
    const moved = changed(njWages, { livedInStateAllYear: false, residence1State: "NY", residence2State: "NJ", residence2From: "2026-06-15" });
    expect(refused(moved)).toContain("Taxi works out New York's nonresident return (Form IT-203) only for someone who lived all year in another state");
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
    expect(refused(changed(njWages, { nyAllocatedIncome: true }))).toContain("Income from a stock option, restricted stock, a termination agreement or commissions earned partly in New York: Form IT-203-F");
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

  it("refuses a spouse's Schedule A on a joint IT-203: Taxi prints the person preparing's", () => {
    const both = changed(
      changed(joint, { nyWorkedOutside: true, nyAllocatedIncome: false, nyOtherW2NyWork: undefined, nyDaysTotal: "365", nyDaysWeekend: "104", nyDaysHolidays: "10", nyDaysSick: "0", nyDaysVacation: "10", nyDaysOther: "0", nyDaysOutside: "20", nyDaysHome: "0" }, joint.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip)), "p2"),
      {},
    );
    expect(refused(both)).toContain("Your spouse's New York job had workdays outside New York State: a joint Form IT-203 then needs a Form IT-203-B Schedule A for each of you");
    // Refused whatever the days: the spouse isn't asked them.
    expect(askedOf(changed(both, { nyDaysTotal: undefined, nyDaysOutside: undefined }, undefined, "p2"), "p2")).not.toContain("nyDaysTotal");
  });

  it("refuses New York tax withheld on a 1099-INT, and stops the printing", () => {
    const withheld = changed(pair, {}, [...pair.slips.filter((slip) => slip.type !== "INT"), { id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Savings Bank", boxes: { "1": "200", "15": "NY", "17": "10" } }]);
    expect(refused(withheld)).toContain("shows New York tax withheld on interest, dividends or nonemployee compensation, which Taxi can't claim on Form IT-203");
    expect(blockers(withheld).some((text) => text.includes("which Taxi can't claim on Form IT-203"))).toBe(true);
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

  it("prints Form IT-203-C with a joint IT-203 where one spouse has no New York income, the tax year written in", () => {
    const it203c = printed(joint).find((each) => each.id === "IT203C")!;
    expect(it203c.marks).toEqual({ taxYear: "2026" });
    expect(printed(njWages).map((each) => each.id)).not.toContain("IT203C");
  });

  it("names Form IT-203 among the Department's forms not out yet, not Form IT-201", () => {
    const notOut = formsNotOut(rules, new Evaluation(rules, njWages), "p1").find((each) => each.agency === "New York State Department of Taxation and Finance");
    expect(notOut?.forms).toEqual(["Form IT-203, Nonresident and Part-Year Resident Income Tax Return (New York State)"]);
  });
});

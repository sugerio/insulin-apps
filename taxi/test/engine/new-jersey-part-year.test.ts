import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsToAdd, notesOf, printBlockers, statesOf } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// New Jersey's part-year NJ-1040, its NJ-1040NR for a nonresident and for the rest of a mover's year, and spouses in two
// states (rules/us/2026/states/nj/part-year.yaml and nonresident.yaml; Build SUG-12316, figures SUG-13783 §1 to §3, §6,
// §7 and §11). The golden cases (us-2026 nj-py-*, nj-nr-*, nj-joint-*) hold the figures' lines to the cent; these tests
// hold what each rule changes, each failing without it, with amounts worked out by hand from the figures.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];
type Answers = Record<string, string | boolean | null>;

/** A golden case's input with some answers changed (by person; null removes one), its people changed, and its slips replaced or added to. */
function changed(name: string, { answers = {}, people = {}, slips, add = [] }: { answers?: Record<string, Answers>; people?: Record<string, Partial<EngineInput["people"][number]>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) {
    const next = { ...input.answers[personId] } as Record<string, string | boolean>;
    for (const [id, value] of Object.entries(changes)) {
      if (value === null) delete next[id];
      else next[id] = value;
    }
    input.answers[personId] = next;
  }
  input.people = input.people.map((person) => ({ ...person, ...people[person.id] }));
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line(personId, id).value?.toString() ?? null);
};
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const missing = (input: EngineInput, personId = "p1") => person(input, personId).missing.map((each) => each.question);
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const w2 = (id: string, boxes: Record<string, string>, issuer = "Raritan Example Works", who = "p1"): InputSlip => ({ id, person: who, type: "W2", issuer, boxes });

/** What stands between the return and its printing (Finish's "Before you file"). */
function blockers(input: EngineInput, personId = "p1"): string[] {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const own = result.people.find((each) => each.personId === personId)!;
  const other = result.people.find((each) => each.personId !== personId);
  return printBlockers(year, own, other ? { name: "Spouse", result: other, joint: input.family.filingStatus === "joint" } : undefined).map((blocker) => blocker.text);
}

/** What the worksheet says is left to do on each of the person's New Jersey returns (its notes whose line is 1). */
function njNotes(input: EngineInput, personId = "p1"): string {
  const evaluation = new Evaluation(rules, input);
  return rules.states
    .filter((state) => state.code === "NJ")
    .flatMap((state) => state.notes.filter((note) => evaluation.line(personId, note.line).value?.toString() === "1").map((note) => note.text))
    .join("\n");
}

/** The mover of nj-py-nr-to-texas (New Jersey to Texas on May 1), moved on another day, in or out. */
const moved = (from: string, to: string, day: string, province = to) =>
  changed("nj-py-nr-to-texas", { answers: { p1: { residence1State: from, residence2State: to, residence2From: day } }, people: { p1: { province } } });

describe("New Jersey's months of residence and of nonresidence (15 days or more)", () => {
  it("counts each return's months by its own rule, so a move month can count on both or on neither", () => {
    // Out of New Jersey on May 1: January to April in New Jersey, May to December away.
    expect(lines(golden("nj-py-nr-to-texas"), ["NJ.months", "NJNR.months"])).toEqual(["4", "8"]);
    // Into New Jersey on June 16 from Delaware: June has 15 days on each side ([I-26] p.5; [NRI-26] p.23), so both count
    // it, 7 and 6 months.
    expect(lines(moved("DE", "NJ", "2026-06-16"), ["NJ.months", "NJNR.months"])).toEqual(["7", "6"]);
    // Out on February 15: 14 days of February on each side, so neither counts it: 1 and 10 months.
    expect(lines(moved("NJ", "TX", "2026-02-15"), ["NJ.months", "NJNR.months"])).toEqual(["1", "10"]);
    // Out on June 17: June's 16 days in New Jersey count, its 14 away don't.
    expect(lines(moved("NJ", "TX", "2026-06-17"), ["NJ.months", "NJNR.months"])).toEqual(["6", "6"]);
    // A full-year resident: 12, as before, and no NJ-1040NR.
    expect(lines(golden("nj-single"), ["NJ.months", "NJ.partYear", "NJNR.files"])).toEqual(["12", "0", "0"]);
  });

  it("prorates the exemptions, the property tax credit, the college deductions and the NJEITC by the months of residence", () => {
    // $1,000 × 4/12 = $333 on the NJ-1040, $1,000 × 8/12 = $667 on the NJ-1040NR (SUG-13783 §9.3).
    expect(lines(golden("nj-py-nr-to-texas"), ["NJ1040.30", "NJNR.30"])).toEqual(["333", "667"]);
    // The credit compared unrounded: $50 × 4/12 = $16.67, under the deduction's $19 saving; at 7 months $29.17, over pair
    // B's $1 saving, printed $29 on line 56.
    expect(lines(golden("nj-py-nr-to-texas"), ["NJ.propertyTaxCredit", "NJWSH.7", "NJ1040.41", "NJ1040.56"]).map((each) => each?.slice(0, 7))).toEqual(["16.6666", "19", "1080", "0"]);
    expect(lines(golden("nj-py-pair-from-ny"), ["NJWSI.4", "NJ1040.41", "NJ1040.56"])).toEqual(["1", "0", "29"]);
    // NJBEST $6,000 for 4 months: $2,000 on line 37a ([I-26] p.25), the year's income deciding it ($73,200, under $200,000).
    const best = changed("nj-py-nr-to-texas", { answers: { p1: { njBest: "6000" } } });
    expect(lines(best, ["NJ.college37a", "NJ1040.37a"])).toEqual(["6000", "2000"]);
    // The NJEITC: $12,000 of wages for the year, $6,000 of them from New Jersey, and a federal earned income credit of $575
    // without a qualifying child: 40% × $575 × 4/12 = $76.67, $77 on line 58 ([I-26] p.42; $230 for a full year).
    const earned = changed("nj-py-nr-to-texas", {
      answers: { p1: { hasInterest: false, njResidentWages: "4000", njResidentInterest: null, njYearWages: "12000", njNonresidentWages: "2000", njResidentWithheld: "60", njRent: "0", njHomeStatus: "neither", qualifyingChildOfOther: "no" } },
      slips: [w2("nj", { "1": "6000", "3": "6000", "4": "372", "5": "6000", "6": "87", "15": "NJ", "16": "6000", "17": "90" }, "Trenton Tile Works"), w2("tx", { "1": "6000", "3": "6000", "4": "372", "5": "6000", "6": "87", "15": "TX", "16": "6000" }, "Hill Country Instruments")],
    });
    expect(lines(earned, ["F1040.27a", "NJ.months", "NJ1040.58"])).toEqual(["575", "4", "77"]);
  });
});

describe("a mover with both New Jersey returns (SUG-13783 §9.3: nj-py-nr-to-texas)", () => {
  const input = golden("nj-py-nr-to-texas");

  it("files the NJ-1040 and the NJ-1040NR, each with its own balance, mailing and line on Finish", () => {
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "NJ", kind: "partYear" }]);
    expect(statesOf(rules, evaluation, "p1").map((state) => [state.title, state.form])).toEqual([["New Jersey", "Form NJ-1040"], ["New Jersey nonresident", "Form NJ-1040NR"]]);
    expect(lines(input, ["NJ1040.80", "NJ1040.79", "NJNR.64", "NJNR.63"])).toEqual(["268", "0", "7", "0"]);
    const [resident, nonresident] = statesOf(rules, evaluation, "p1");
    expect(resident!.mail).toContain("PO Box 555, Trenton NJ 08647-0555");
    expect(nonresident!.mail).toContain("PO Box 244, Trenton NJ 08646-0244");
    // Both required: the year's income, $73,200, is over $10,000 ([I-26] p.5; [NRI-26] p.23).
    expect(lines(input, ["NJ.yearIncome", "NJ.required", "NJNR.required"])).toEqual(["73200", "1", "1"]);
  });

  it("splits the New Jersey tax withheld between the two returns in their own lines: line 55 the asked part, line 50 the rest (#255's F10)", () => {
    // One W-2's $750: $600 withheld while a resident (asked), $150 after.
    expect(lines(input, ["ST.ownWithheld@NJ", "NJ1040.55", "NJNR.50"])).toEqual(["750", "600", "150"]);
    // At most all of it: an answer over it gives the NJ-1040 all $750 and the NJ-1040NR none.
    expect(lines(changed("nj-py-nr-to-texas", { answers: { p1: { njResidentWithheld: "900" } } }), ["NJ1040.55", "NJNR.50"])).toEqual(["750", "0"]);
    // Without New Jersey wages after the move there is no NJ-1040NR, nothing is asked, and line 55 takes it all.
    const one = changed("nj-py-nr-to-texas", { answers: { p1: { njResidentWages: "30000", njNonresidentWages: "0", njResidentWithheld: null, njNrTelecommute: null } } });
    expect(lines(one, ["NJNR.files", "NJ1040.55"])).toEqual(["0", "750"]);
    expect(person(one).questions).not.toContain("njResidentWithheld");
    // A blank one waits: never taken as 0.
    const blank = changed("nj-py-nr-to-texas", { answers: { p1: { njResidentWithheld: null } } });
    expect(missing(blank)).toContain("njResidentWithheld");
    expect(line(blank, "NJ1040.55")).toBeNull();
  });

  it("takes each column of the NJ-1040NR from the months away: the year's amounts less the NJ-1040's", () => {
    // Column A: $72,000 of wages less the NJ-1040's $24,000, $1,200 of interest less $400; column B: New Jersey's box 16
    // $30,000 less $24,000.
    expect(lines(input, ["NJNR.15A", "NJNR.16A", "NJNR.15B", "NJNR.16B", "NJNR.41"])).toEqual(["48000", "800", "6000", "0", "0.123"]);
    // The resident period's wages are at most the year's, and column B's at most the New Jersey lines' box 16.
    expect(line(changed("nj-py-nr-to-texas", { answers: { p1: { njResidentWages: "90000" } } }), "NJ1040.15")).toBe("72000");
    expect(line(changed("nj-py-nr-to-texas", { answers: { p1: { njNonresidentWages: "40000" } } }), "NJNR.15B")).toBe("30000");
    // Column B is asked, not the New Jersey lines less the resident period's wages: a Pennsylvania job while a resident
    // ($40,000) and a New Jersey one after the move ($20,000) would leave none (the Codex review of this build).
    const pennsylvania = changed("nj-py-nr-to-texas", {
      answers: { p1: { njYearWages: "60000", njResidentWages: "40000", njNonresidentWages: "20000", njResidentInterest: "400", njResidentWithheld: "0" } },
      slips: [
        w2("pa", { "1": "40000", "3": "40000", "5": "40000", "15": "PA", "16": "40000", "17": "0" }, "Keystone Example Mill"),
        w2("nj", { "1": "20000", "3": "20000", "5": "20000", "15": "NJ", "16": "20000", "17": "400" }, "Trenton Example Works"),
        ...golden("nj-py-nr-to-texas").slips.filter((slip) => slip.type === "INT"),
      ],
    });
    expect(lines(pennsylvania, ["NJ1040.15", "NJNR.files", "NJNR.15A", "NJNR.15B", "NJNR.50"])).toEqual(["40000", "1", "20000", "20000", "400"]);
    // Blank, it waits.
    expect(missing(changed("nj-py-nr-to-texas", { answers: { p1: { njNonresidentWages: null } } }))).toContain("njNonresidentWages");
  });

  it("prints the NJ-1040NR on the Division's form: its columns, percentage and balance, and a part-year nonresident's Yes to the dwelling question", () => {
    const forms = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1"));
    // The NJ-1040 (with Schedule NJ-HCC), then the NJ-1040NR.
    expect(forms.map((each) => each.form.id).filter((id) => id.startsWith("NJ"))).toEqual(["NJ1040", "NJ1040NR", "NJHCC"]);
    const nr = forms.find((each) => each.form.id === "NJ1040NR")!;
    const amounts = Object.fromEntries(nr.amounts.map((each) => [each.key, Number(each.value.toString())]));
    expect([amounts["15A"], amounts["15B"], amounts["16A"], amounts["16B"], amounts["29A"], amounts["29B"], amounts["30"], amounts["41"], amounts["42"], amounts["50"], amounts["64"]]).toEqual([
      48000, 6000, 800, 0, 48800, 6000, 667, 12.3, 143, 150, 7,
    ]);
    const ticks = nr.marks.filter((each) => each.kind === "tick").map((each) => each.key);
    expect(ticks).toEqual(expect.arrayContaining(["single", "dwellingYes", "telecommuteNo", "regularYou"]));
    expect(ticks).not.toContain("dwellingNo");
  });

  it("says on the worksheet what the person writes by hand: the NJ-1040NR's Part IV, and no residency dates, which Taxi prints", () => {
    const notes = njNotes(input);
    expect(notes).toContain("New Jersey: on the NJ-1040NR, in Part IV, write the address of the New Jersey home you lived in");
    expect(notes).not.toContain("write the dates you lived in New Jersey");
    expect(njNotes(golden("nj-single"))).not.toContain("Part-Year Residents");
  });
});

describe("the residency dates at the top of both New Jersey returns (Build SUG-14471)", () => {
  /** The dates a person's New Jersey forms print: each form's From and To boxes, as written. */
  const dates = (input: EngineInput, personId = "p1") =>
    Object.fromEntries(
      fillForms(rules, new Evaluation(rules, input), personId, personalFacts(input, personId))
        .filter((each) => each.form.id === "NJ1040" || each.form.id === "NJ1040NR")
        .map((each) => [each.form.id, Object.fromEntries(each.marks.flatMap((mark) => (mark.kind === "text" && /^(from|to)/.test(mark.key) ? [[mark.key, mark.text]] : [])))]),
    );

  it("prints a mover out's period of New Jersey residency on the NJ-1040 and on the NJ-1040NR, as each form asks for it", () => {
    // In New Jersey from January 1 to April 30 (days 1 to 120 of 2026), in Texas from May 1. The NJ-1040: "provide
    // months/days you were a New Jersey resident", MM and DD in their boxes (the year, 26, is printed). The NJ-1040NR: "give
    // the period of New Jersey residency", the same period, with its year.
    const input = golden("nj-py-nr-to-texas");
    expect(lines(input, ["NJ.residentFrom", "NJ.residentTo"])).toEqual(["1", "120"]);
    expect(dates(input)).toEqual({
      NJ1040: { fromMonth: "01", fromDay: "01", toMonth: "04", toDay: "30" },
      NJ1040NR: { from: "01/01/26", to: "04/30/26" },
    });
    // Out on August 31 instead, to Florida: January 1 to August 31 on the NJ-1040 alone.
    expect(dates(golden("nj-py-to-florida"))).toEqual({ NJ1040: { fromMonth: "01", fromDay: "01", toMonth: "08", toDay: "31" } });
  });

  it("prints a mover in's period from the day they moved to December 31, the NJ-1040NR's too ([NRI-26] p.4: 8/4/26 to 12/31/26)", () => {
    expect(dates(golden("nj-py-from-ny-june-nj-job"))).toEqual({ NJ1040: { fromMonth: "06", fromDay: "01", toMonth: "12", toDay: "31" } });
    // Into New Jersey from Delaware on June 16, with New Jersey wages before the move: both returns, each with the period
    // of residency.
    const input = moved("DE", "NJ", "2026-06-16");
    expect(dates(input)).toEqual({
      NJ1040: { fromMonth: "06", fromDay: "16", toMonth: "12", toDay: "31" },
      NJ1040NR: { from: "06/16/26", to: "12/31/26" },
    });
  });

  it("prints none for a nonresident all year or a full-year resident, whom the forms ask for none", () => {
    expect(dates(golden("nj-nr-florida-resident-nj-wages"))).toEqual({ NJ1040NR: {} });
    expect(dates(golden("nj-single"))).toEqual({ NJ1040: {} });
    expect(lines(golden("nj-single"), ["NJ.residentFrom", "NJ.residentTo"])).toEqual(["0", "0"]);
  });

  it("prints a joint return's dates only for spouses who lived in New Jersey on the same days, refusing as many days at other times (R-SP2)", () => {
    // Both in Texas on December 31, filing jointly: the person preparing in New Jersey from January 1 to April 30, the
    // spouse from the same day or, in New York first, from February 1 to May 31, as many days (120).
    const couple = (spouse: Answers) => {
      const input = golden("nj-py-nr-to-texas");
      input.family = { ...input.family, maritalStatus: "married", filingStatus: "joint" };
      input.people.push({ id: "p2", name: "Jordan Brennan", role: "spouse", birthDate: "1988-02-02", province: "TX", residentAllYear: true });
      input.answers.p1 = { ...input.answers.p1, hasSaverContributions: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasForeignAssets8938JointUs: false };
      input.answers.p2 = { ...input.answers.p1, hasWages: false, hasInterest: false, ...spouse } as EngineInput["answers"][string];
      return input;
    };
    const same = couple({});
    expect(lines(same, ["NJ.joint", "NJ.samePeriod", "NJSCOPE.sp2"])).toEqual(["1", "1", "0"]);
    expect(dates(same)).toEqual({ NJ1040: { fromMonth: "01", fromDay: "01", toMonth: "04", toDay: "30" }, NJ1040NR: { from: "01/01/26", to: "04/30/26" } });
    const apart = couple({ residence1State: "NY", residence2State: "NJ", residence2From: "2026-02-01", residence3State: "TX", residence3From: "2026-06-01" });
    expect(lines(apart, ["NJ.joint", "NJ.samePeriod"])).toEqual(["1", "0"]);
    const message =
      "You and your spouse didn't live in New Jersey for the same part of 2026: with a joint federal return, your New Jersey return is then the NJ-1040 for the part of the year each of you was a resident, with the NJ-1040NR for the rest, or a return apart from your spouse's, which Taxi doesn't prepare";
    expect(unhandled(apart)).toContain(message);
    expect(blockers(apart)).toContain(message);
  });

  it("gives no dates for two New Jersey periods, which one From and To can't hold, and which the NJ-1040 refuses (R-PY1)", () => {
    // New Jersey to April 30, Texas from May 1, New Jersey again from October 1.
    const input = changed("nj-py-nr-to-texas", { answers: { p1: { residence3State: "NJ", residence3From: "2026-10-01" } }, people: { p1: { province: "NJ" } } });
    expect(lines(input, ["NJ.partYear", "NJ.residentFrom", "NJ.residentTo"])).toEqual(["1", "0", "0"]);
    expect(dates(input)).toEqual({ NJ1040: {}, NJ1040NR: {} });
    expect(unhandled(input).join(" ")).toContain("You lived in New Jersey for two separate parts of 2026");
  });
});

describe("a nonresident's NJ-1040NR (nj-nr-florida-resident-nj-wages)", () => {
  it("takes the NJ-1040's questions for the year's medical expenses and college deductions, and its own for estimated payments", () => {
    // Worked by hand: 31 = $3,000 less 2% of $65,300 ($1,306) = $1,694; 37a to 37c $2,000, $500 and $1,000; 38 = $1,000 +
    // $1,694 + $3,500 = $6,194; 39 = $59,106; 40 = Table A at $59,125 = $280 + $262.50 + $175 + 5.525% × $19,125 =
    // $1,774.16 → $1,774; 42 = $1,774 × 0.3828 = $679.09 → $679; 57 = $500 + $100; 63 = $79.
    const input = changed("nj-nr-florida-resident-nj-wages", { answers: { p1: { njMedicalExpenses: "3000", njBest: "2000", njClass: "500", njTuition: "1000", njNrEstimatedPayments: "100" } } });
    expect(lines(input, ["NJNR.31", "NJNR.37a", "NJNR.37b", "NJNR.37c", "NJNR.38", "NJNR.39", "NJNR.40", "NJNR.42", "NJNR.51", "NJNR.57", "NJNR.63"])).toEqual([
      "1694", "2000", "500", "1000", "6194", "59106", "1774", "679", "100", "600", "79",
    ]);
  });

  it("takes dividends in column A and none in column B", () => {
    const input = changed("nj-nr-florida-resident-nj-wages", { add: [{ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Index Fund", boxes: { "1A": "500" } }] });
    expect(lines(input, ["NJNR.17A", "NJNR.17B", "NJNR.27A"])).toEqual(["500", "0", "65800"]);
  });

  it("gets back the tax withheld at or under the filing threshold, with a copy of the federal return", () => {
    // $5,000 of New Jersey wages, $8,000 from everywhere: under $10,000, so lines 39 and 40 are 0, and the $100 comes back.
    // Lines 30 to 38 are completed all the same ([NRI-26] p.23: "Enter zero on lines 39 and 40 and complete the return";
    // Taxi Lead's answer Q5 on SUG-14469).
    const input = changed("nj-nr-florida-resident-nj-wages", {
      answers: { p1: { njYearWages: "8000", hasInterest: false } },
      slips: [w2("a", { "1": "3000", "3": "3000", "5": "3000", "15": "FL", "16": "3000" }), w2("b", { "1": "5000", "3": "5000", "5": "5000", "15": "NJ", "16": "5000", "17": "100" }, "Newark Example Port")],
    });
    expect(lines(input, ["NJNR.required", "NJNR.30", "NJNR.38", "NJNR.39", "NJNR.40", "NJNR.42", "NJNR.64", "NJNR.refundOnly"])).toEqual(["0", "1000", "1000", "0", "0", "0", "100", "1"]);
    expect(formsToAdd(rules, new Evaluation(rules, input), "p1").map((each) => each.form)).toContain("A copy of your federal return, with your NJ-1040NR");
  });

  it("gets back the tax withheld at or under the filing threshold when married filing apart, without the college deductions the couple shares", () => {
    // Lines 39 and 40 are 0 whatever lines 37a to 37c hold, so the spouses' combined limits ([NRI-26] p.25) can't change
    // the tax: the deductions stay 0 and the return is prepared, where NJSCOPE.nrCollegeSeparate refuses one over it.
    const input = changed("nj-nr-florida-resident-nj-wages", {
      answers: { p1: { njYearWages: "8000", hasInterest: false, njBest: "1000" } },
      slips: [w2("a", { "1": "3000", "3": "3000", "5": "3000", "15": "FL", "16": "3000" }), w2("b", { "1": "5000", "3": "5000", "5": "5000", "15": "NJ", "16": "5000", "17": "100" }, "Newark Example Port")],
    });
    input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
    expect(unhandled(input)).toEqual([]);
    expect(lines(input, ["NJNR.required", "NJNR.30", "NJNR.37a", "NJNR.38", "NJNR.39", "NJNR.64"])).toEqual(["0", "1000", "0", "1000", "0", "100"]);
  });

  it("is a nonresident's return only with New Jersey wages, and names the NJ-1040NR, never the NJ-1040, in its texts (#255's F3)", () => {
    const evaluation = new Evaluation(rules, golden("nj-nr-florida-resident-nj-wages"));
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "NJ", kind: "nonresident" }]);
    expect(statesOf(rules, evaluation, "p1").map((state) => state.title)).toEqual(["New Jersey nonresident"]);
    expect(lines(golden("nj-nr-florida-resident-nj-wages"), ["NJ.files", "NJNR.files"])).toEqual(["0", "1"]);
    // {stateForm} is the state's first return's form, the NJ-1040: no New Jersey text says it.
    const texts = [...rules.lines.values()].filter((each) => each.id.startsWith("NJNR.") || each.id.startsWith("NJSCOPE.nr")).map((each) => each.text);
    const nonresident = rules.states.find((each) => each.title === "New Jersey nonresident")!;
    for (const text of [...texts, nonresident.finish, nonresident.mail, nonresident.toDo.alone, ...nonresident.notes.map((each) => each.text)]) expect(text).not.toContain("{stateForm}");
    expect([nonresident.finish, nonresident.mail, nonresident.toDo.alone].every((text) => text.includes("NJ-1040NR"))).toBe(true);
  });
});

// The separate NJ-1040NR of spouses who were both nonresidents all year, only one of them with New Jersey income, and
// the hints that compare it with the joint one (Build SUG-14470, figures SUG-14469 §1 to §3, §6.7 and §8). Case 1 is
// nj-nr-spouses-separate-cheaper chosen separate, and nj-nr-joint-one-earner, the same couple, chosen joint; case 2 is
// nj-nr-spouses-joint-cheaper.
const R_SP5 =
  "Your spouse has business income or sales of property, and a separate NJ-1040NR is allowed only when your spouse had no income from New Jersey sources: Taxi can't tell where that income came from, so it doesn't prepare the separate NJ-1040NR";
const R_SP7 =
  "Some of your or your spouse's interest or dividends are from accounts you hold together: on separate federal returns each of you reports your own share, as the law of your state sets it (IRS Publication 550). Your separate NJ-1040NR takes income as if you had filed separate federal returns, and Taxi doesn't divide that income, so it doesn't prepare it. The joint NJ-1040NR doesn't need this";
const SEPARATE_CASES = ["nj-nr-spouses-separate-cheaper", "nj-nr-spouses-separate-under-threshold", "nj-nr-spouses-separate-dependants-refused", "nj-nr-spouses-separate-community-refused"];

/**
 * A case's couple with the New Jersey earner as the spouse (p2) and the person preparing the other one: every answer and
 * slip of the two swapped, but the answers only the person preparing is asked (those the earner alone has, but New
 * Jersey's), which p1 keeps too; then some answers changed (by person; null removes one).
 */
function earnerAsSpouse(name = "nj-nr-spouses-separate-cheaper", answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name);
  const { p1, p2 } = input.answers as Record<string, Record<string, string | boolean>>;
  const household = Object.keys(p1!).filter((id) => !(id in p2!) && !id.startsWith("nj"));
  input.answers = { p1: { ...p2, ...Object.fromEntries(household.map((id) => [id, p1![id]!])) }, p2: { ...p1 } };
  input.slips = input.slips.map((slip) => ({ ...slip, id: `${slip.id}-moved`, person: slip.person === "p1" ? "p2" : "p1" }));
  for (const [personId, changes] of Object.entries(answers)) {
    const next = input.answers[personId] as Record<string, string | boolean>;
    for (const [id, value] of Object.entries(changes)) {
      if (value === null) delete next[id];
      else next[id] = value;
    }
  }
  return input;
}

describe("the separate NJ-1040NR of a nonresident couple with one New Jersey earner ([NRI-26] p.4)", () => {
  it("asks the New Jersey earner which return, with no default, and prepares the one chosen", () => {
    // Separate: status 3, Table A, the earner's own income and exemption ($350); the other spouse files none.
    expect(lines(golden("nj-nr-spouses-separate-cheaper"), ["NJ.nrSeparate", "NJ.joint", "NJ.mfs", "NJ.tableB", "NJNR.29A", "NJNR.30", "NJNR.42", "NJNR.64"])).toEqual(["1", "0", "1", "0", "25000", "1000", "350", "150"]);
    expect(lines(golden("nj-nr-spouses-separate-cheaper"), ["NJ.nrSeparate", "NJ.joint", "NJNR.files", "NJ.files"], "p2")).toEqual(["1", "0", "0", "0"]);
    // Joint: #309's, both incomes in column A, both exemptions, Table B ($804).
    expect(lines(golden("nj-nr-joint-one-earner"), ["NJ.nrSeparate", "NJ.joint", "NJ.mfs", "NJ.tableB", "NJNR.29A", "NJNR.30", "NJNR.42"])).toEqual(["0", "1", "0", "1", "125000", "2000", "804"]);
    // Blank: the New Jersey return waits for it, asked of the earner only.
    const blank = changed("nj-nr-spouses-separate-cheaper", { answers: { p1: { njNrSpouseReturn: null } } });
    expect(missing(blank)).toContain("njNrSpouseReturn");
    expect(person(blank, "p2").questions).not.toContain("njNrSpouseReturn");
    expect(line(blank, "NJNR.42")).toBeNull();
    // Nothing of the NJ-1040 is asked meanwhile, or while either spouse's livedInStateAllYear is blank: neither files one,
    // whichever the choice.
    const nj1040 = ["njUninsuredNow", "njHomeStatus", "njHealthCoverage", "njUseTax", "njEstimatedPayments"];
    const none = Object.fromEntries(nj1040.map((id) => [id, null]));
    for (const p1 of [{ njNrSpouseReturn: null }, { livedInStateAllYear: null }] as Answers[]) {
      const waiting = changed("nj-nr-spouses-separate-cheaper", { answers: { p1: { ...p1, ...none }, p2: none } });
      expect(missing(waiting)).toEqual(Object.keys(p1));
      expect(missing(waiting, "p2")).toEqual([]);
      for (const personId of ["p1", "p2"]) expect(person(waiting, personId).questions.filter((id) => nj1040.includes(id)), personId).toEqual([]);
    }
  });

  it("names each return in a few words, whole in the closed select at phone width", () => {
    // A choice shows its chosen option on one line of a native select, about 38 characters at 390px (36 leaves a margin), so
    // a longer label was cut to "A separate NJ-1040NR for the spouse wi…". The question's own words explain each return.
    const question = rules.questions.get("njNrSpouseReturn")!;
    expect(question.optionLabels).toEqual({ separate: "A separate NJ-1040NR", joint: "A joint NJ-1040NR" });
    for (const label of Object.values(question.optionLabels!)) expect(label.length, label).toBeLessThanOrEqual(36);
  });

  it("prints the separate one with status 3 and the earner alone, and the note for the spouse's number on line 3", () => {
    const input = golden("nj-nr-spouses-separate-cheaper");
    const nr = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1")).find((each) => each.form.id === "NJ1040NR")!;
    const ticks = nr.marks.filter((each) => each.kind === "tick").map((each) => each.key);
    expect(ticks).toEqual(expect.arrayContaining(["separate", "regularYou"]));
    expect(ticks).not.toContain("joint");
    expect(ticks).not.toContain("regularSpouse");
    const note = "New Jersey: on the NJ-1040NR's line 3, write your spouse's social security number, or their ITIN.";
    expect(njNotes(input)).toContain(note);
    expect(njNotes(golden("nj-nr-joint-one-earner"))).not.toContain(note);
    // A copy of the spouse's Form W-7 if their ITIN hasn't come ([NRI-26] p.4), named on the separate one only.
    const w7 = "A copy of your spouse's Form W-7, with your NJ-1040NR, if it applies";
    expect(formsToAdd(rules, new Evaluation(rules, input), "p1").map((each) => each.form)).toContain(w7);
    expect(formsToAdd(rules, new Evaluation(rules, golden("nj-nr-joint-one-earner")), "p1").map((each) => each.form)).not.toContain(w7);
    expect(formsToAdd(rules, new Evaluation(rules, input), "p2").map((each) => each.form)).not.toContain(w7);
    // #309's note that Taxi doesn't prepare the separate one isn't shown to a couple offered it.
    expect(njNotes(golden("nj-nr-joint-one-earner"))).not.toContain("Taxi doesn't prepare the separate one");
  });

  it("is offered only to spouses both nonresidents all year in one state, only one of them with New Jersey income", () => {
    const asked = (input: EngineInput) => person(input).questions.includes("njNrSpouseReturn") || person(input, "p2").questions.includes("njNrSpouseReturn");
    expect(asked(golden("nj-nr-joint-one-earner"))).toBe(true);
    // Both with New Jersey wages: the joint NJ-1040NR, as the federal status.
    const both = changed("nj-nr-joint-one-earner", { add: [w2("p2-w2-nj", { "1": "10000", "3": "10000", "5": "10000", "15": "NJ", "16": "10000", "17": "200" }, "Trenton Example Labs", "p2")] });
    expect(lines(both, ["NJ.nrSpousesApart", "NJ.joint", "NJNR.15B"])).toEqual(["0", "1", "35000"]);
    expect(asked(both)).toBe(false);
    // A nonresident alone.
    expect(line(golden("nj-nr-florida-resident-nj-wages"), "NJ.nrSpousesApart")).toBe("0");
    // A couple who both moved from New Jersey to Texas on May 1, one keeping New Jersey wages after the move: part-year
    // residents, not nonresidents all year.
    const movers = changed("nj-nr-joint-one-earner", {
      people: { p1: { province: "TX" }, p2: { province: "TX" } },
      answers: {
        p1: { livedInStateAllYear: false, residence1State: "NJ", residence2State: "TX", residence2From: "2026-05-01", njResidentWages: "15000", njNonresidentWages: "10000", njResidentWithheld: "300" },
        p2: { livedInStateAllYear: false, residence1State: "NJ", residence2State: "TX", residence2From: "2026-05-01", njResidentWages: "30000", njNonresidentWages: "0" },
      },
      slips: golden("nj-nr-joint-one-earner").slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "15": "TX" } } : slip)),
    });
    expect(lines(movers, ["NJ.partYear", "NJNR.files", "NJ.nrSpousesApart"])).toEqual(["1", "1", "0"]);
    expect(asked(movers)).toBe(false);
    // Spouses in two states stay refused by the shared refusals.
    const twoStates = changed("nj-nr-joint-one-earner", {
      people: { p2: { province: "GA" } },
      slips: golden("nj-nr-joint-one-earner").slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "15": "GA" } } : slip)),
    });
    expect(line(twoStates, "NJ.nrSpousesApart")).toBe("0");
    expect(asked(twoStates)).toBe(false);
  });

  it("asks the other spouse's wages whichever the choice, their exemptions only for the joint one, and joint accounts only for the separate one with interest or dividends", () => {
    const other = (input: EngineInput) => person(input, "p2").questions.filter((each) => ["njYearWages", "njDisabled", "njVeteran"].includes(each)).sort();
    expect(other(golden("nj-nr-spouses-separate-cheaper"))).toEqual(["njYearWages"]);
    expect(other(golden("nj-nr-joint-one-earner"))).toEqual(["njDisabled", "njVeteran", "njYearWages"]);
    expect(missing(changed("nj-nr-spouses-separate-cheaper", { answers: { p2: { njYearWages: null } } }), "p2")).toContain("njYearWages");
    // Case 2 chosen separate: Sam's $2,000 of interest asks Morgan; chosen joint, or separate without interest or dividends, not.
    expect(missing(changed("nj-nr-spouses-joint-cheaper", { answers: { p1: { njNrSpouseReturn: "separate" } } }))).toContain("njNrJointAccounts");
    expect(person(golden("nj-nr-spouses-joint-cheaper")).questions).not.toContain("njNrJointAccounts");
    expect(person(golden("nj-nr-spouses-separate-cheaper")).questions).not.toContain("njNrJointAccounts");
  });

  it("refuses the separate one with what it doesn't work out (R-SP4 to R-SP7), and never the joint one", () => {
    // R-SP4 and R-SP6 (their golden cases): chosen joint, prepared.
    for (const name of ["nj-nr-spouses-separate-dependants-refused", "nj-nr-spouses-separate-community-refused"]) {
      const joint = changed(name, { answers: { p1: { njNrSpouseReturn: "joint" }, p2: { njDisabled: false, njVeteran: false } } });
      expect(unhandled(joint), name).toEqual([]);
      expect(line(joint, "NJNR.42"), name).not.toBeNull();
    }
    // R-SP5: the other spouse's sales (a Form 1099-B), or business income.
    const sale = { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { "1D": "5000", "1E": "4000" } };
    expect(unhandled(changed("nj-nr-spouses-separate-cheaper", { answers: { p2: { hasBrokerSales: true } }, add: [sale] }))).toContain(R_SP5);
    expect(unhandled(changed("nj-nr-spouses-separate-cheaper", { answers: { p2: { hasSelfEmployment: true } } }))).toContain(R_SP5);
    expect(unhandled(changed("nj-nr-joint-one-earner", { answers: { p2: { hasBrokerSales: true } }, add: [sale] }))).not.toContain(R_SP5);
    // R-SP7: a Yes refuses; a No prepares it: column A $90,000 (Sam's interest is Sam's), Table A $3,545, $1,545 owed.
    const accounts = (answer: boolean) => changed("nj-nr-spouses-joint-cheaper", { answers: { p1: { njNrSpouseReturn: "separate", njNrJointAccounts: answer } } });
    expect(unhandled(accounts(true))).toEqual([R_SP7]);
    expect(line(accounts(true), "NJNR.scope")).toBeNull();
    expect(unhandled(accounts(false))).toEqual([]);
    expect(lines(accounts(false), ["NJNR.29A", "NJNR.30", "NJNR.39", "NJNR.40", "NJNR.42", "NJNR.63"])).toEqual(["90000", "1000", "89000", "3545", "3545", "1545"]);
  });

  it("offers no choice with the New Jersey earner as the spouse: the joint NJ-1040NR, printed, says the separate one is allowed", () => {
    // The e2e of SUG-14627: a joint federal return's print, Finish and hints are the person preparing's, so the
    // separate NJ-1040NR on the spouse's record was worked out but never printed, and the hints of the spouse's record
    // never shown. Taxi Lead's answer there (card e69207e0, notOffered): the choice only when the earner is the person
    // preparing; otherwise the joint one, as before the choice. An answer the earner gave before is ignored.
    const pageOne = { njDwelling: false, njNrTelecommute: false, njOtherItems: false, njPartner: false };
    const note = "Taxi doesn't prepare the separate one";
    for (const choice of [null, "separate", "joint"]) {
      const input = earnerAsSpouse("nj-nr-spouses-separate-cheaper", { p1: { njDisabled: false, njVeteran: false, ...pageOne }, p2: { njNrSpouseReturn: choice } });
      expect(missing(input), String(choice)).toEqual([]);
      expect(missing(input, "p2"), String(choice)).toEqual([]);
      for (const personId of ["p1", "p2"]) {
        expect(person(input, personId).questions, String(choice)).not.toContain("njNrSpouseReturn");
        expect(lines(input, ["NJ.nrOneEarner", "NJ.nrSpousesApart", "NJ.nrSeparate", "NJ.joint"], personId), String(choice)).toEqual(["1", "0", "0", "1"]);
      }
      expect(lines(input, ["NJNR.files", "NJNR.29A", "NJNR.30", "NJNR.42", "NJNR.63", "NJNR.scope"]), String(choice)).toEqual(["1", "125000", "2000", "804", "304", "0"]);
      const evaluation = new Evaluation(rules, input);
      expect(statesOf(rules, evaluation, "p1").map((state) => state.form), String(choice)).toEqual(["Form NJ-1040NR"]);
      expect(fillForms(rules, evaluation, "p1", personalFacts(input, "p1")).map((each) => each.form.id), String(choice)).toContain("NJ1040NR");
      expect(njNotes(input), String(choice)).toContain(note);
      expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form).join("\n"), String(choice)).not.toContain("nonresident return, for your spouse");
      expect(findHints(rules, input).filter((hint) => hint.id.startsWith("njNr")), String(choice)).toEqual([]);
    }
    // While the person preparing's residence waits for an answer, nothing of an NJ-1040NR of the earner's own is asked.
    const waiting = changed("nj-nr-joint-spouse-earner", { answers: { p1: { livedInStateAllYear: null } } });
    expect(missing(waiting)).toEqual(["livedInStateAllYear"]);
    expect(missing(waiting, "p2")).toEqual([]);
    expect(person(waiting, "p2").questions.filter((id) => Object.keys(pageOne).includes(id))).toEqual([]);
    // The earner as the person preparing is offered it, without the note.
    expect(njNotes(golden("nj-nr-joint-one-earner"))).not.toContain(note);
    // Without income of the person preparing's in column A the joint one never costs more: no note.
    const alone = earnerAsSpouse("nj-nr-spouses-separate-cheaper", { p1: { njDisabled: false, njVeteran: false, hasWages: false, ...pageOne } });
    const nonNj = alone.slips.filter((slip) => slip.person === "p1").map((slip) => slip.id);
    alone.slips = alone.slips.filter((slip) => !nonNj.includes(slip.id));
    expect(lines(alone, ["NJ.nrOneEarner", "NJ.joint", "NJNR.separateAllowed"])).toEqual(["1", "1", "0"]);
  });

  it("says the separate one is allowed wherever it isn't offered, as #309 did", () => {
    // The other spouse's W-2 reports New Jersey tax withheld but no New Jersey wages: still only one New Jersey earner, but
    // not offered the choice (SUG-14469 §1.2), with either spouse the earner.
    for (const name of ["nj-nr-joint-one-earner", "nj-nr-joint-spouse-earner"]) {
      const other = name === "nj-nr-joint-one-earner" ? "p2" : "p1";
      const input = changed(name, { add: [w2(`${other}-w2-nj`, { "1": "0", "15": "NJ", "16": "0", "17": "50" }, "Trenton Example Labs", other)] });
      expect(lines(input, ["NJ.nrOneEarner", "NJ.nrSpousesApart", "NJ.joint", "NJNR.42", "NJNR.separateAllowed"]), name).toEqual(["0", "0", "1", "804", "1"]);
      expect(njNotes(input), name).toContain("Taxi doesn't prepare the separate one");
    }
  });

  it("asks the NJ-1040NR's page 1 questions of the person preparing, whoever earned the New Jersey income", () => {
    const pageOne = ["njDwelling", "njNrTelecommute", "njOtherItems", "njPartner"];
    const asked = (input: EngineInput, personId: string) => person(input, personId).questions.filter((id) => pageOne.includes(id)).sort();
    const exemptions = { njDisabled: false, njVeteran: false };
    const no = Object.fromEntries(pageOne.map((id) => [id, false]));
    for (const input of [golden("nj-nr-spouses-separate-cheaper"), golden("nj-nr-joint-one-earner"), earnerAsSpouse("nj-nr-joint-one-earner", { p1: { ...exemptions, ...no } })]) {
      expect(missing(input)).toEqual([]);
      expect(asked(input, "p1")).toEqual([...pageOne].sort());
      expect(asked(input, "p2")).toEqual([]);
    }
    // With the earner as the spouse, the joint one reads the person preparing's answers ("you or your spouse"): their Yes
    // refuses it, and the earner's own isn't read.
    for (const id of pageOne) {
      const yes = earnerAsSpouse("nj-nr-joint-one-earner", { p1: { ...exemptions, ...no, [id]: true } });
      expect(line(yes, "NJNR.scope"), id).toBeNull();
      expect(unhandled(yes), id).toHaveLength(1);
      expect(line(earnerAsSpouse("nj-nr-joint-one-earner", { p1: { ...exemptions, ...no }, p2: { [id]: true } }), "NJNR.scope"), id).toBe("0");
    }
  });
});

describe("the hints that compare the two NJ-1040NRs (SUG-14469 §3 and §6.7)", () => {
  const nj = (input: EngineInput) =>
    findHints(rules, input)
      .filter((hint) => hint.id.startsWith("njNr"))
      .map((hint) => ({ id: hint.id, personId: hint.personId, title: hint.title, effect: hint.effect }));

  it("says what the other choice saves, as worked out from what was entered", () => {
    // Case 1 chosen joint: the joint return owes $304, the separate one gets back $150.
    expect(nj(golden("nj-nr-joint-one-earner"))).toEqual([{ id: "njNrSeparateSaves", personId: "p1", title: "A separate NJ-1040NR would cost you less", effect: "454" }]);
    // Case 2 chosen separate, no joint accounts: the separate return owes $1,545, the joint one $151.
    const separate = changed("nj-nr-spouses-joint-cheaper", { answers: { p1: { njNrSpouseReturn: "separate", njNrJointAccounts: false } } });
    expect(nj(separate)).toEqual([{ id: "njNrJointSaves", personId: "p1", title: "A joint NJ-1040NR would cost you less", effect: "1394" }]);
  });

  it("shows no joint one while the other spouse, on a separate choice, has an HSA, whose earnings the joint return asks", () => {
    // Taxi Lead's answer on SUG-14627 (card caba19f0, leave): the joint what-if reads the other spouse's njHsaEarned,
    // which the separate choice never asks, so the hint doesn't show; it changes no amount.
    const separate = { njNrSpouseReturn: "separate", njNrJointAccounts: false };
    const account = { hasHsa: true, hsaArcherMsa: "no", hsaContributions: "0" };
    const hsa = changed("nj-nr-spouses-joint-cheaper", { answers: { p1: separate, p2: account } });
    expect(missing(hsa, "p2")).toEqual([]);
    expect(person(hsa, "p2").questions).not.toContain("njHsaEarned");
    expect(nj(hsa)).toEqual([]);
    const saves = (personId: string) => [{ id: "njNrJointSaves", personId, title: "A joint NJ-1040NR would cost you less", effect: "1394" }];
    expect(nj(changed("nj-nr-spouses-joint-cheaper", { answers: { p1: separate, p2: { ...account, njHsaEarned: false } } }))).toEqual(saves("p1"));
  });

  it("shows neither for the figures' cases as chosen", () => {
    for (const name of [...SEPARATE_CASES, "nj-nr-spouses-joint-cheaper", "nj-py-nr-deductions-other-months"]) expect(nj(golden(name)), name).toEqual([]);
  });

  it("says so with no amount when only an unanswered question's other answer would save", () => {
    // Separate chosen, $25,000 of New Jersey wages and the spouse's $5,000 of Florida wages: joint, counting the spouse's
    // njDisabled and njVeteran as No, is $350 too; with both Yes, $248.
    const u1 = changed("nj-nr-spouses-separate-cheaper", {
      answers: { p2: { njYearWages: "5000" } },
      slips: [
        w2("p1-w2-0", { "1": "25000", "2": "1600", "3": "25000", "4": "1550", "5": "25000", "6": "362.5", "15": "NJ", "16": "25000", "17": "500" }, "Meadowlands Event Staffing"),
        w2("p2-w2-0", { "1": "5000", "3": "5000", "4": "310", "5": "5000", "6": "72.5", "15": "FL", "16": "5000", "17": "0" }, "Gulf Coast Logistics", "p2"),
      ],
    });
    expect(nj(u1)).toEqual([{ id: "njNrJointSaves", personId: "p1", title: "A joint NJ-1040NR may cost you less", effect: null }]);
    // Joint chosen, and Jordan's $1,000 of interest from a Florida bank: the separate what-if counts njNrJointAccounts,
    // never asked, as Yes (refused); with No it would save $459.
    const u2 = changed("nj-nr-joint-one-earner", { answers: { p2: { hasInterest: true, nomineeAmounts: false } }, add: [{ id: "p2-int-0", person: "p2", type: "INT", issuer: "Example Florida Bank", boxes: { "1": "1000" } }] });
    expect(nj(u2)).toEqual([{ id: "njNrSeparateSaves", personId: "p1", title: "A separate NJ-1040NR may cost you less", effect: null }]);
    expect(nj(changed("nj-nr-joint-one-earner", { answers: { p1: { njNrJointAccounts: false }, p2: { hasInterest: true, nomineeAmounts: false } }, add: [{ id: "p2-int-0", person: "p2", type: "INT", issuer: "Example Florida Bank", boxes: { "1": "1000" } }] }))).toEqual([
      { id: "njNrSeparateSaves", personId: "p1", title: "A separate NJ-1040NR would cost you less", effect: "459" },
    ]);
  });

  it("shows neither while an amount that means both spouses' on the joint return isn't 0, on either record", () => {
    for (const id of ["njMedicalExpenses", "njBest", "njClass", "njTuition", "njNrEstimatedPayments"]) {
      for (const personId of ["p1", "p2"]) expect(nj(changed("nj-nr-joint-one-earner", { answers: { [personId]: { [id]: "1" } } })), `${personId} ${id}`).toEqual([]);
    }
  });

  it("leaves the federal hints' Schedule 3-A words to Schedule 3-A, with a New Jersey choice left from a joint return", () => {
    // Separate federal returns, $25,000 of wages each, with njNrSpouseReturn "joint" kept from when they filed jointly and
    // the other spouse's njDisabled and njVeteran never asked (SUG-14469 §3, the build check). Filed jointly, the federal
    // returns cost the same, and the joint NJ-1040NR $385 against the separate one's $350; with the Florida spouse's
    // exemptions at best, $324. Only Schedule 3-A's questions are answered at best for fileJointly's words
    // (unanswered.questions), so they don't show for a New Jersey exemption.
    const input = changed("nj-nr-joint-one-earner", {
      answers: {
        p1: { livedApartLastSixMonths: false, hasSaverContributions: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
        p2: {
          njDisabled: null, njVeteran: null, njYearWages: "25000", livedApartLastSixMonths: false, extensionPayment: "0", hasMarketplace: false, paidForCare: false, hasSaverContributions: false,
          livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, njOtherItems: false, njPartner: false, njDwelling: false, njNrTelecommute: false,
        },
      },
      slips: golden("nj-nr-joint-one-earner").slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "1": "25000", "2": "1000", "3": "25000", "5": "25000", "16": "25000" } } : slip)),
    });
    input.family = { ...input.family, filingStatus: "separate" };
    expect(missing(input)).toEqual([]);
    expect(missing(input, "p2")).toEqual([]);
    expect(findHints(rules, input).filter((hint) => hint.id === "fileJointly")).toEqual([]);
  });
});

describe("a part-year nonresident's deductions of the months lived elsewhere (SUG-14469 §4)", () => {
  it("asks the medical expenses of those months only for the NJ-1040NR's line 31, not prorated, over 2% of its column A", () => {
    const input = golden("nj-py-nr-deductions-other-months");
    expect(person(input).questions).toEqual(expect.arrayContaining(["njMedicalExpenses", "njNrMedicalExpenses", "njBest"]));
    // Each return takes its own: $5,000 on the NJ-1040NR is $5,000 less $645.
    expect(lines(changed("nj-py-nr-deductions-other-months", { answers: { p1: { njNrMedicalExpenses: "5000" } } }), ["NJ1040.31", "NJNR.31"])).toEqual(["373", "4355"]);
    // A nonresident all year: the year's expenses (njMedicalExpenses), and no njNrMedicalExpenses.
    expect(person(golden("nj-nr-florida-resident-nj-wages")).questions).not.toContain("njNrMedicalExpenses");
    // A full-year resident, or a part-year resident without an NJ-1040NR: not asked.
    expect(person(golden("nj-single")).questions).not.toContain("njNrMedicalExpenses");
    expect(person(changed("nj-py-nr-deductions-other-months", { answers: { p1: { njNonresidentWages: "0", njResidentWithheld: null } } })).questions).not.toContain("njNrMedicalExpenses");
  });

  it("prorates the year's NJBEST, NJCLASS and tuition deductions by the months lived elsewhere, eligible on the year's income", () => {
    // NJCLASS $3,000 (its $2,500 limit) and tuition $6,000: × 5/12 on the NJ-1040NR, × 7/12 on the NJ-1040.
    const input = changed("nj-py-nr-deductions-other-months", { answers: { p1: { njClass: "3000", njTuition: "6000" } } });
    expect(lines(input, ["NJNR.37a", "NJNR.37b", "NJNR.37c", "NJ1040.37a", "NJ1040.37b", "NJ1040.37c"])).toEqual(["4167", "1042", "2500", "5833", "1458", "3500"]);
    // $204,600 for the year, though the NJ-1040NR's column A is $148,250: neither return takes them.
    const over = changed("nj-py-nr-deductions-other-months", {
      answers: { p1: { njYearWages: "204000" } },
      slips: golden("nj-py-nr-deductions-other-months").slips.map((slip) => (slip.boxes["15"] === "FL" ? { ...slip, boxes: { ...slip.boxes, "1": "140000", "3": "140000", "5": "140000", "16": "140000" } } : slip)),
    });
    expect(lines(over, ["NJ.yearIncome", "NJNR.29A", "NJNR.college", "NJNR.37a", "NJ1040.37a"])).toEqual(["204600", "148250", "0", "0", "0"]);
  });
});

describe("a Pennsylvania resident's New Jersey wages (the agreement, SUG-13783 §6)", () => {
  it("get no New Jersey return, and Finish names the NJ-1040NR refund with the Statement of NJ Nonresidency", () => {
    const input = changed("nj-nr-florida-resident-nj-wages", { people: { p1: { province: "PA" } }, answers: { p1: { livedInStateAllYear: true } } });
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.stateReturns("p1").map((each) => each.code)).not.toContain("NJ");
    expect(lines(input, ["NJ.files", "NJNR.files"])).toEqual(["0", "0"]);
    expect(notesOf(rules, evaluation, "p1", "finish").join("\n")).toContain("Form NJ-1040NR with the Statement of NJ Nonresidency");
    // None of the NJ-1040NR's questions is asked.
    expect(person(input).questions.filter((each) => ["njYearWages", "njDwelling", "njNrTelecommute"].includes(each))).toEqual([]);
  });
});

describe("who is asked where they lived, for New Jersey", () => {
  it("asks it of someone whose W-2 reports New Jersey wages, and of no one else outside New Jersey", () => {
    // A Florida resident with a New Jersey W-2 is asked whether they lived all year in Florida, as the NJ-1040NR needs.
    expect(missing(changed("nj-nr-florida-resident-nj-wages", { answers: { p1: { livedInStateAllYear: null } } }))).toContain("livedInStateAllYear");
    // One without: nothing of New Jersey's, nor where they lived.
    const florida = changed("nj-nr-florida-resident-nj-wages", { answers: { p1: { livedInStateAllYear: null, njYearWages: null } }, slips: golden("nj-nr-florida-resident-nj-wages").slips.filter((slip) => slip.boxes["15"] !== "NJ") });
    expect(person(florida).questions.filter((each) => each === "livedInStateAllYear" || each.startsWith("nj") || each.startsWith("residence"))).toEqual([]);
    // A full-year New Jersey resident isn't asked the year's wages or the resident period's.
    expect(person(golden("nj-single")).questions.filter((each) => each.startsWith("njResident") || each === "njYearWages")).toEqual([]);
  });

  it("asks a part-year resident the resident period's amounts of the income they have, each required", () => {
    const blank = changed("nj-py-nr-to-texas", { answers: { p1: { njResidentWages: null, njResidentInterest: null, njYearWages: null } } });
    expect(missing(blank)).toEqual(expect.arrayContaining(["njResidentWages", "njResidentInterest", "njYearWages"]));
    expect(line(blank, "NJ1040.15")).toBeNull();
    // Without dividends or tax-exempt interest, those aren't asked.
    expect(person(golden("nj-py-nr-to-texas")).questions.filter((each) => each === "njResidentDividends" || each === "njResidentExemptInterest")).toEqual([]);
  });
});

describe("Schedule NJ-COJ of a part-year resident", () => {
  it("asks whether another state taxed wages of the resident period, and takes the schedule only on a Yes", () => {
    // The June mover's New York W-2 was all before the move: No, and no schedule (GIT-3W example 12).
    expect(lines(golden("nj-py-from-ny-june-nj-job"), ["NJ.pyCojGate", "NJCOJ.applies", "NJ1040.44"])).toEqual(["0", "0", "0"]);
    expect(person(golden("nj-py-from-ny-june-nj-job")).questions).toContain("njPyOtherStateWages");
    // Yes: the schedule, reading New York's part-year Form IT-203 through the hook since SUG-12315, whose own answers are
    // then asked (no 0 assumed), not New Jersey's two entries.
    const yes = changed("nj-py-from-ny-june-nj-job", { answers: { p1: { njPyOtherStateWages: "yes" } } });
    expect(line(yes, "NJCOJ.applies")).toBe("1");
    expect(missing(yes)).toEqual(expect.arrayContaining(["nyResidentWages", "nyNonresidentNyWages"]));
    expect(missing(yes)).not.toEqual(expect.arrayContaining(["njCojTax"]));
    // Blank: it waits.
    expect(missing(changed("nj-py-from-ny-june-nj-job", { answers: { p1: { njPyOtherStateWages: null } } }))).toContain("njPyOtherStateWages");
    // Not asked of a full-year resident (pair A) nor of a mover whose other state doesn't tax wages (Florida).
    expect(person(golden("nj-coj-pair-ny-commuter")).questions).not.toContain("njPyOtherStateWages");
    expect(person(golden("nj-py-from-florida-credits-agree")).questions).not.toContain("njPyOtherStateWages");
  });

  it("takes on line 1 at most the resident period's wages (line 15), though the other state's return taxed the year's", () => {
    // Pair B's New York return, entered whole: all $100,000 of the year's wages and its $4,866 of tax on them. Only the
    // $54,000 earned after the move are line 1's ([I-26] p.33), and box 9a the tax on them, $4,866 × 54,000 / 100,000 =
    // $2,628 (p.34): the credit the golden case's prorated entries give. Capped only at line 29 ($54,300), line 3 would be
    // 1.0000000 (SUG-14408 M2). New York's Form IT-203 is refused here (a New York City resident for part of the year), so
    // New Jersey takes the entries rather than reading it (SUG-12315).
    const whole = changed("nj-py-pair-from-ny", { answers: { p1: { njCojIncome: "100000", njCojTax: "4866", nyLocality: "nyc" } } });
    expect(lines(whole, ["NJ1040.15", "NJCOJ.1", "NJCOJ.3", "NJCOJ.9a", "NJ1040.44"])).toEqual(["54000", "54000", "0.9944751", "2628", "1468"]);
    // Nothing of New Jersey's stops the printing: only New York's refusal.
    expect(blockers(whole).filter((text) => !text.includes("Form IT-360.1"))).toEqual([]);
  });

  it("takes on box 9a only the tax on line 1's part of the income entered, when a cap lowers line 1", () => {
    // $1,000 of tax on $100,000: $540 on line 1's $54,000, less than line 8's $1,468, so it is the credit (SUG-14462 T4).
    const binds = changed("nj-py-pair-from-ny", { answers: { p1: { njCojIncome: "100000", njCojTax: "1000", nyLocality: "nyc" } } });
    expect(lines(binds, ["NJCOJ.1", "NJCOJ.9a", "NJCOJ.8B", "NJ1040.44"])).toEqual(["54000", "540", "1468", "540"]);
    // No cap lowers line 1: box 9a is the tax New York's part-year Form IT-203 gives on its column C, $4,881 × 54,000 /
    // 100,300 = $2,627.88 (SUG-12315).
    expect(lines(golden("nj-py-pair-from-ny"), ["NJCOJ.1", "NJCOJ.9a"])).toEqual(["54000", "2628"]);
  });
});

describe("spouses in two states, one a New Jersey resident all year (SUG-13783 §7, Decision 3)", () => {
  it("prepares the separate NJ-1040 they choose, as if filed separately federally: status 3, Table A, the resident's own income", () => {
    const input = golden("nj-joint-spouses-nj-fl");
    expect(lines(input, ["NJ.spousesApart", "NJ.separateApart", "NJ.joint", "NJ.mfs", "NJ.tableB", "NJ.threshold", "NJ1040.15", "NJ1040.13", "NJ1040.43"])).toEqual([
      "1", "1", "0", "1", "0", "10000", "60000", "1000", "1769",
    ]);
    // The spouse in Florida files no New Jersey return.
    expect(lines(input, ["NJ.files", "NJNR.files"], "p2")).toEqual(["0", "0"]);
    const nj = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1", { joint: true })).find((each) => each.form.id === "NJ1040")!;
    const ticks = nj.marks.filter((each) => each.kind === "tick").map((each) => each.key);
    expect(ticks).toContain("separate");
    expect(ticks).not.toContain("joint");
    expect(njNotes(input)).toContain("New Jersey: on the NJ-1040's line 3, write your spouse's social security number.");
  });

  it("asks the resident which return, with no default, and refuses the joint one by name", () => {
    const blank = changed("nj-joint-spouses-nj-fl", { answers: { p1: { njSpouseReturn: null } } });
    expect(missing(blank)).toContain("njSpouseReturn");
    expect(line(blank, "NJ1040.79")).toBeNull();
    expect(person(blank, "p2").questions).not.toContain("njSpouseReturn");
    const joint = golden("nj-joint-spouses-joint-refused");
    const message = "You chose a joint NJ-1040, which taxes your joint income as if you both were New Jersey residents: Taxi doesn't prepare it. Taxi prepares only the separate NJ-1040 the New Jersey resident can file, with income and exemptions as if you had filed separate federal returns";
    expect(blockers(joint)).toContain(message);
    // Not asked of a couple who both lived in New Jersey, nor of one whose other spouse moved (ST.scopeSpouse refuses it).
    expect(person(golden("nj-joint-children")).questions).not.toContain("njSpouseReturn");
    const moving = changed("nj-joint-spouses-nj-fl", { answers: { p2: { livedInStateAllYear: false, residence1State: "GA", residence2State: "FL", residence2From: "2026-05-01" } } });
    expect(line(moving, "NJ.spousesApart")).toBe("0");
    expect(unhandled(moving)).toContain(
      "One of you lived in another state on December 31: with a joint federal return, your New Jersey return is then the NJ-1040 for the part of the year you were a resident, with the NJ-1040NR for the rest, or a return apart from your spouse's, which Taxi doesn't prepare",
    );
  });

  it("refuses the separate NJ-1040 where the nonresident spouse has New Jersey income (R-SP1)", () => {
    const input = changed("nj-joint-spouses-nj-fl", { add: [w2("p2-w2-nj", { "1": "5000", "3": "5000", "5": "5000", "15": "NJ", "16": "5000", "17": "100" }, "Newark Example Port", "p2")] });
    const message =
      "Your separate NJ-1040 takes income and exemptions as if you had filed a separate federal return. Taxi doesn't prepare it when you claim dependants, your federal return has the earned income credit or the child and dependent care credit, you would get New Jersey's earned income tax credit without a qualifying child, or your spouse, a nonresident, has New Jersey income";
    expect(unhandled(input)).toContain(message);
    expect(blockers(input)).toContain(message);
  });

  it("refuses spouses on one return who lived in New Jersey for different parts of the year (R-SP2)", () => {
    const input = changed("nj-joint-spouses-nj-fl", {
      people: { p2: { province: "NJ" } },
      answers: { p1: { njSpouseReturn: null }, p2: { livedInStateAllYear: false, residence1State: "NY", residence2State: "NJ", residence2From: "2026-06-15", njResidentWages: "20000", njYearWages: "50000" } },
    });
    expect(lines(input, ["NJ.spousesApart", "NJ.joint", "NJ.samePeriod"])).toEqual(["0", "1", "0"]);
    expect(unhandled(input)).toContain(
      "You and your spouse didn't live in New Jersey for the same part of 2026: with a joint federal return, your New Jersey return is then the NJ-1040 for the part of the year each of you was a resident, with the NJ-1040NR for the rest, or a return apart from your spouse's, which Taxi doesn't prepare",
    );
  });
});

describe("what the part-year NJ-1040 and the NJ-1040NR refuse, each stopping the printing (SUG-13783 §11)", () => {
  const cases: [string, EngineInput, string, string][] = [
    [
      "R-PY2: a part-year resident's business",
      changed("nj-py-nr-to-texas", { answers: { p1: { hasSelfEmployment: true } } }),
      "As a part-year New Jersey resident with business, partnership or S corporation income, your NJ-1040 takes only the part earned while a resident, which Taxi doesn't work out",
      "NJ1040.79",
    ],
    [
      "R-PY3: a part-year resident's capital gain distributions",
      changed("nj-py-from-florida-credits-agree", { add: [{ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Index Fund", boxes: { "1A": "100", "2A": "100" } }] }),
      "As a part-year New Jersey resident, your NJ-1040 takes only the gains, pensions and IRA withdrawals you received while a resident, which Taxi doesn't work out yet",
      "NJ1040.79",
    ],
    [
      "R-PY4: a part-year resident's other retirement income exclusion, at 62 with no wages",
      changed("nj-py-from-florida-credits-agree", { people: { p1: { birthDate: "1960-02-02" } }, answers: { p1: { njResidentWages: null, njYearWages: null, hasWages: false, hasInterest: true, njResidentInterest: "30000", nomineeAmounts: false } }, slips: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Savings", boxes: { "1": "40000" } }] }),
      "As a part-year New Jersey resident, your pension exclusion is prorated by months and the rest worked out on Worksheet E, which Taxi doesn't do yet",
      "NJ1040.79",
    ],
    [
      "R-NR1: telecommuting for a New Jersey employer from outside it",
      changed("nj-nr-florida-resident-nj-wages", { answers: { p1: { njNrTelecommute: true } } }),
      "You worked outside New Jersey for a New Jersey employer: which of those wages New Jersey taxes depends on its convenience of the employer test and the NJ-1040NR's Part II, which Taxi doesn't work out",
      "NJNR.63",
    ],
    [
      "R-NR2: an NJ-1040NR with capital gain distributions",
      changed("nj-nr-florida-resident-nj-wages", { add: [{ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Index Fund", boxes: { "1A": "100", "2A": "100" } }] }),
      "Your NJ-1040NR has income other than wages, interest and dividends (a business, a sale, or a pension or IRA withdrawal), which Taxi doesn't work out on it",
      "NJNR.63",
    ],
    [
      "R-NR3: a W-2 with no state line on an NJ-1040NR",
      changed("nj-nr-florida-resident-nj-wages", { add: [w2("none", { "1": "1000", "3": "1000", "5": "1000" }, "Example Cafe")] }),
      "A W-2 doesn't show New Jersey's state wages (box 16): New Jersey taxes State wages, which can differ from box 1, so Taxi doesn't work out your New Jersey return",
      "NJNR.63",
    ],
    [
      "R-NR4: a nonresident's dwelling in New Jersey",
      changed("nj-nr-florida-resident-nj-wages", { answers: { p1: { njDwelling: true } } }),
      "You kept or could use a home in New Jersey in 2026: the NJ-1040NR then lists each one (Part IV), and with more than 183 days there you may be a New Jersey resident, which Taxi doesn't work out",
      "NJNR.63",
    ],
    [
      "an NJ-1040NR filer 62 or older with $3,000 or less of wages (line 28b)",
      changed("nj-nr-florida-resident-nj-wages", {
        people: { p1: { birthDate: "1960-02-02" } },
        answers: { p1: { njYearWages: "2000" } },
        slips: [w2("nj", { "1": "2000", "3": "2000", "5": "2000", "15": "NJ", "16": "2000", "17": "40" }, "Newark Example Port")],
      }),
      "You are 62 or older with little or no wages: your NJ-1040NR may take the other retirement income exclusion (line 28b, Worksheet D, or Worksheet E for a part-year nonresident), which Taxi doesn't work out",
      "NJNR.63",
    ],
  ];
  // Married filing separately, the spouse's return not in Taxi: the college deductions' limits are the couple's.
  const apart = changed("nj-nr-florida-resident-nj-wages", { answers: { p1: { njBest: "1000" } } });
  apart.family = { ...apart.family, maritalStatus: "married", filingStatus: "separate" };
  cases.push([
    "a married nonresident filing apart with college deductions on the NJ-1040NR",
    apart,
    "Filing apart from your spouse, your and your spouse's New Jersey college deductions (NJ-1040NR lines 37a to 37c) together can't pass $10,000 for NJBEST, $2,500 for NJCLASS or $10,000 for tuition, and Taxi doesn't add your spouse's to yours, so it doesn't prepare your NJ-1040NR with them",
    "NJNR.63",
  ]);
  for (const [name, input, message, balance] of cases) {
    it(name, () => {
      expect(unhandled(input)).toContain(message);
      expect(blockers(input)).toContain(message);
      expect(line(input, balance)).toBeNull();
    });
  }

  it("R-PY5 and R-PY6: each credit on its own, printed when its two readings agree (Decision 1)", () => {
    // The Florida mover in: $223 and $188 on either reading, printed.
    expect(lines(golden("nj-py-from-florida-credits-agree"), ["NJ.care64A", "NJ.care64B", "NJ1040.64", "NJ.ctc65A", "NJ.ctc65B", "NJ1040.65"])).toEqual(["223", "223", "223", "188", "188", "188"]);
    // The Texas mover: the care credit agrees ($233), the Child Tax Credit doesn't ($417 and $625): only line 65 refused.
    const differs = golden("nj-py-ctc-differs-refused");
    expect(lines(differs, ["NJ.care64A", "NJ.care64B", "NJ.ctc65A", "NJ.ctc65B"])).toEqual(["233", "233", "417", "625"]);
    expect(unhandled(differs).filter((each) => each.includes("line 64"))).toEqual([]);
    // Over $80,000 of taxable income for the year, the Child Tax Credit is 0 with no comparison and no refusal.
    const over = changed("nj-py-ctc-differs-refused", { answers: { p1: { njYearWages: "90000" } } });
    expect(lines(over, ["NJ.ctcEligible", "NJ1040.65"])).toEqual(["0", "0"]);
    expect(unhandled(over).filter((each) => each.includes("line 65"))).toEqual([]);
  });
});

describe("what a part-year resident and a nonresident are asked, and what each return takes from it", () => {
  it("leaves out of a nonresident's column A the interest and dividends New Jersey doesn't tax, as the NJ-1040 does", () => {
    // $1,500 of tax-exempt interest (box 8), $1,000 of it from New Jersey bonds, and $400 of dividends, $300 of them a New
    // Jersey qualified investment fund's: column A takes $300 + $500 of interest and $100 of dividends ([NRI-26] p.6).
    const input = changed("nj-nr-florida-resident-nj-wages", {
      answers: { p1: { njExemptInterestNJ: "1000", njExemptDividends: "300" } },
      add: [
        { id: "p1-int-8", person: "p1", type: "INT", issuer: "Example Municipal Fund", boxes: { "8": "1500" } },
        { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Garden State Fund", boxes: { "1A": "400" } },
      ],
    });
    expect(lines(input, ["NJ.files", "NJNR.files", "NJ.ownExemptInterest", "NJ.ownExemptDividends", "NJNR.16A", "NJNR.17A", "NJNR.29A"])).toEqual([
      "0", "1", "1000", "300", "800", "100", "65900",
    ]);
    expect(person(input).questions).toEqual(expect.arrayContaining(["njExemptInterestNJ", "njExemptDividends"]));
  });

  it("asks a part-year resident only the resident period's medical expenses, property taxes or rent, estimated payments and Schedule NJ-COJ amounts", () => {
    // The part-year NJ-1040 takes only what was paid, or taxed elsewhere, while a resident (SUG-13783 §2.3, §2.4, §2.6,
    // §4): the NJ-1040's questions, asked of the full-year resident too, say so.
    for (const id of ["njMedicalExpenses", "njPropertyTax", "njRent", "njEstimatedPayments", "njCojIncome", "njCojTax"]) {
      expect(rules.questions.get(id)!.help, id).toMatch(/If you lived in New Jersey for only part of (\{year\}|2026)/);
    }
    // Only when the NJ-1040NR is prepared, which asks for the rest: without it, no payment is left off both returns. A
    // payment goes by the months whose tax it pays, not by when it was made ([I-26] p.42; GIT-6 p.16; SUG-14462 T2).
    expect(rules.questions.get("njEstimatedPayments")!.help).toContain("and Taxi also prepares your NJ-1040NR");
    expect(rules.questions.get("njEstimatedPayments")!.help).toContain("only the payments for the months you lived in New Jersey (those made to meet the tax of those months), whenever you made them");
    // Medical expenses incurred and paid while a resident ([I-26] p.23; T3); the property tax credit prorated by the months
    // in a main home there, which Taxi leaves to the person ([I-26] p.41; SUG-14408 L4).
    expect(rules.questions.get("njMedicalExpenses")!.help).toContain("only those you incurred and paid while you lived there");
    expect(rules.questions.get("njHomeStatus")!.help).toContain("lower line 56 by hand in proportion to the months you had one, then work out line 66");
    // On a joint part-year NJ-1040, the spouse's wages count for Schedule NJ-COJ too.
    expect(rules.questions.get("njPyOtherStateWages")!.ask).toContain("or your spouse, on a joint return");
  });

  it("refuses a Pennsylvania mover's New Jersey wages of the months in Pennsylvania, which the agreement leaves untaxed", () => {
    const message =
      "You lived in Pennsylvania for part of 2026 and earned New Jersey wages then: under the agreement between New Jersey and Pennsylvania, New Jersey doesn't tax a Pennsylvania resident's wages, and the New Jersey tax withheld from them comes back on an NJ-1040NR with the Statement of NJ Nonresidency, which Taxi doesn't prepare for someone who also lived in New Jersey in 2026";
    const fromPennsylvania = moved("PA", "NJ", "2026-07-01");
    expect(unhandled(fromPennsylvania)).toContain(message);
    expect(blockers(fromPennsylvania)).toContain(message);
    // None of those wages: the NJ-1040 alone, with no refusal. From Delaware, the NJ-1040NR takes them.
    const none = moved("PA", "NJ", "2026-07-01");
    none.answers.p1 = { ...none.answers.p1, njNonresidentWages: "0" };
    expect(unhandled(none)).not.toContain(message);
    expect(line(none, "NJNR.files")).toBe("0");
    expect(unhandled(moved("DE", "NJ", "2026-07-01"))).not.toContain(message);
  });

  it("leaves a joint couple with a spouse outside the United States refused as before, not asking which New Jersey return they file", () => {
    const abroad = changed("nj-joint-spouses-nj-fl", { people: { p2: { province: "ABROAD" } }, answers: { p1: { njSpouseReturn: null }, p2: { livedInStateAllYear: null } } });
    expect(line(abroad, "NJ.spousesApart")).toBe("0");
    expect(person(abroad).questions).not.toContain("njSpouseReturn");
    expect(unhandled(abroad)).toContain(
      "One of you lived in another state on December 31: with a joint federal return, your New Jersey return is then the NJ-1040 for the part of the year you were a resident, with the NJ-1040NR for the rest, or a return apart from your spouse's, which Taxi doesn't prepare",
    );
  });

  it("gives a part-year resident 65 or older the property tax credit, never the deduction, though line 29 is at or under the threshold", () => {
    // Out of New Jersey on May 1 with $5,400 of New Jersey income (line 29) and $73,200 for the year: required, and 65 or
    // older with line 29 at or under the threshold, so the property tax credit only ([I-26] p.25): $50 × 4 / 12 = $16.67,
    // $17 on line 56, with $6,000 of rent (line 40a $1,080).
    const senior = changed("nj-py-nr-to-texas", { people: { p1: { birthDate: "1958-03-03" } }, answers: { p1: { njResidentWages: "5000" } } });
    expect(lines(senior, ["NJ1040.29", "NJ.required", "NJ1040.40a", "NJ.propertyTaxCreditOnly", "NJ.worksheetH", "NJ1040.41", "NJ1040.56"])).toEqual(["5400", "1", "1080", "1", "0", "0", "17"]);
    // With $12,000 of rent, Worksheet H's deduction would save $30, more than the credit: still the credit, and the tax on
    // the whole $4,733 ($66), as golden nj-py-senior-credit-only holds (SUG-14462 T1).
    const moreRent = changed("nj-py-nr-to-texas", { people: { p1: { birthDate: "1958-03-03" } }, answers: { p1: { njResidentWages: "5000", njRent: "12000" } } });
    expect(lines(moreRent, ["NJ1040.40a", "NJ1040.41", "NJ1040.43", "NJ1040.56"])).toEqual(["2160", "0", "66", "17"]);
    // Under 65, neither.
    const younger = changed("nj-py-nr-to-texas", { answers: { p1: { njResidentWages: "5000" } } });
    expect(lines(younger, ["NJ.propertyTaxCreditOnly", "NJ.worksheetH", "NJ1040.41", "NJ1040.56"])).toEqual(["0", "0", "0", "0"]);
    // Over the threshold, Worksheet H chooses, as for the golden case's mover (the deduction).
    expect(lines(golden("nj-py-nr-to-texas"), ["NJ.propertyTaxCreditOnly", "NJ.worksheetH", "NJ1040.41", "NJ1040.56"])).toEqual(["0", "1", "1080", "0"]);
  });

  it("names the part-year resident return of a state the person lived in, not its nonresident return or an agreement's refund", () => {
    // From New York to New Jersey on June 15, with a New York W-2 of the months before: New York's part-year resident
    // return is prepared here since SUG-12315, so it isn't named.
    const fromNewYork = new Evaluation(rules, golden("nj-py-from-ny-june-nj-job"));
    const forms = formsToAdd(rules, fromNewYork, "p1");
    expect(fromNewYork.stateReturns("p1")).toContainEqual({ code: "NY", kind: "partYear" });
    expect(forms.map((each) => each.form)).not.toContain("New York's part-year resident return");
    expect(forms.map((each) => each.form)).not.toContain("New York's nonresident return");
    // From Pennsylvania, with a Pennsylvania W-2 and its tax withheld: no Form PA-40 refund of it.
    const fromPennsylvania = moved("PA", "NJ", "2026-07-01");
    fromPennsylvania.answers.p1 = { ...fromPennsylvania.answers.p1, njNonresidentWages: "0" };
    fromPennsylvania.slips = fromPennsylvania.slips.map((slip) => (slip.boxes["15"] === "TX" ? { ...slip, boxes: { ...slip.boxes, "15": "PA", "17": "1290" } } : slip));
    const evaluation = new Evaluation(rules, fromPennsylvania);
    expect(notesOf(rules, evaluation, "p1", "finish").join("\n")).not.toContain("PA-40");
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).toContain("Pennsylvania's part-year resident return");
    expect(formsToAdd(rules, evaluation, "p1").find((each) => each.form === "Pennsylvania's part-year resident return")!.why).toContain("Your New Jersey return takes only what you received while you lived in New Jersey");
    // From New York to Florida, which has no income tax return, with a New Jersey W-2 (its NJ-1040NR) and a New York
    // one; a third state left from an earlier answer after the move to Florida isn't one they lived in.
    const toFlorida = changed("nj-py-to-florida", {
      answers: { p1: { residence1State: "NY", residence2State: "FL", residence2From: "2026-06-01", residence3State: "CT", residence3From: "2026-09-01" } },
      add: [w2("p1-w2-ny", { "1": "20000", "3": "20000", "5": "20000", "15": "NY", "16": "20000", "17": "900" }, "Empire Example Co"), w2("p1-w2-ct", { "1": "1000", "3": "1000", "5": "1000", "15": "CT", "16": "1000", "17": "30" }, "Nutmeg Example Co")],
    });
    const floridaEvaluation = new Evaluation(rules, toFlorida);
    const floridaForms = formsToAdd(rules, floridaEvaluation, "p1");
    // New York's part-year resident return is prepared here since SUG-12315, not named.
    expect(floridaEvaluation.stateReturns("p1")).toContainEqual({ code: "NY", kind: "partYear" });
    expect(floridaForms.map((each) => each.form)).not.toContain("New York's part-year resident return");
    expect(floridaForms.map((each) => each.form)).not.toContain("Connecticut's part-year resident return");
  });
});

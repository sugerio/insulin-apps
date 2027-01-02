import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsToAdd, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// New York's part-year resident for 2026: Form IT-203 for someone who moved into or out of New York State during the
// year (rules/us/2026/states/ny/part-year.yaml, with the lines it shares in nonresident.yaml; Build SUG-12315, Figures
// SUG-12306 with Taxi Lead's decisions of card 93c0013b). The golden cases (us-2026 ny-py-*, and New Jersey's
// nj-py-pair-from-ny) hold the figures' lines to the cent; these tests hold what each rule changes, each failing without
// it. Every amount below is worked out by hand from the forms' lines (IT-203-I (2026), its Part-year resident income
// allocation worksheet, IT-203-B (2026) and the 2026 New York State rate schedule), never read from the engine.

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

// The part-year questions, each asked only where it changes the return.
const PART_YEAR = ["nyResidentWages", "nyNonresidentNyWages", "nyResidentInterest", "nyPyOtherStateWages", "nyLocality", "nyLivingQuarters", "nyAbodeSubstantiallyAllYear", "ny184Days", "nyWorkedOutside", "nyAllocatedIncome", "nyOtherW2NyWork"];
const askedOf = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => PART_YEAR.includes(id)).sort();

// From New Jersey to White Plains on June 15: a New Jersey W-2 of the months before, a New York W-2 of the months after.
const movedIn = golden("ny-py-nj-to-ny-june");
// From Albany to Florida on September 1: the New York job's $63,000 with a bonus paid after the move, a Florida W-2.
const movedOut = golden("ny-py-ny-to-fl");
// Pair B: from White Plains to Hoboken on June 15, the same Manhattan employer all year (the W-2 read as two slips).
const pair = golden("ny-py-pair-to-nj");

describe("a part-year resident's Form IT-203", () => {
  it("is a move into New York: New York's kind partYear, no Form IT-201, and the New York State amount column of the resident period", () => {
    expect(new Evaluation(rules, movedIn).stateReturns("p1")).toContainEqual({ code: "NY", kind: "partYear" });
    expect(lines(movedIn, ["NYS.files", "IT203.files", "NYPY.is"])).toEqual(["0", "1", "1"]);
    // Column D's $52,000 of wages and $400 of interest; nothing in column C (no New York job before the move).
    expect(lines(movedIn, ["IT203PY.1c", "IT203PY.1d", "IT203PY.2c", "IT203PY.2d", "IT203.1s", "IT203.2s", "IT203.17s"])).toEqual(["0", "52000", "0", "400", "52000", "400", "52400"]);
    // Column D is the entry, not box 1 of the New York W-2: $50,000 entered gives line 45 $50,400 / $92,900 = 0.54252… →
    // 0.5425, and line 46 $4,442 × 0.5425 = $2,409.79 → $2,410.
    expect(lines(changed(movedIn, { nyResidentWages: "50000" }), ["IT203.1s", "IT203.45", "IT203.46"])).toEqual(["50000", "0.5425", "2410"]);
  });

  it("is a move out of New York: a Floridian's Form IT-203, with the Florida W-2 in the Federal amount column only", () => {
    expect(lines(movedOut, ["NYS.files", "IT203.files", "NYPY.is", "IT203.1", "IT203.1s", "IT203.45", "IT203.46"])).toEqual(["0", "1", "1", "87000", "63000", "0.7234", "2986"]);
    // The Florida W-2 names no state: the question about New York work on it is asked, for the nonresident period.
    expect(askedOf(movedOut)).toContain("nyOtherW2NyWork");
  });

  it("takes the accruals at the move as the entries count them (Tax Law 639)", () => {
    // The $3,000 bonus awarded before the move and paid after it accrued to the resident period: in column D. Left out,
    // line 45 would be $60,300 / $87,500 = 0.68914… → 0.6891, and line 46 $4,128 × 0.6891 = $2,844.60 → $2,845.
    expect(lines(changed(movedOut, { nyResidentWages: "60000" }), ["IT203PY.1d", "IT203.45", "IT203.46"])).toEqual(["60000", "0.6891", "2845"]);
    const help = rules.questions.get("nyResidentWages")!.help ?? "";
    expect(help).toContain("it accrues to your resident period");
    expect(help).toContain("If you moved into New York, leave out pay fixed before the move");
    expect(help).toContain("Tax Law 639");
  });

  it("asks each column's amounts only for the lines the federal return has, each required", () => {
    expect(askedOf(movedIn)).toEqual(expect.arrayContaining(["nyResidentWages", "nyNonresidentNyWages", "nyResidentInterest"]));
    const noInterest = changed(movedIn, { hasInterest: false, nyResidentInterest: undefined }, movedIn.slips.filter((slip) => slip.type !== "INT"));
    expect(askedOf(noInterest)).not.toContain("nyResidentInterest");
    expect(line(changed(movedIn, { nyResidentWages: undefined }), "IT203.1s")).toBeNull();
    // A Floridian who never lived in New York isn't asked them: a nonresident's return.
    expect(askedOf(golden("ny-nr-fl-schedule-a"))).not.toContain("nyResidentWages");
  });

  it("takes the New York job's wages of the nonresident period in column C, by Form IT-203-B's Schedule A when some of its workdays were outside New York", () => {
    // Pair B: $54,000 of the Manhattan job's $100,000 after the move, every workday in New York: column C.
    expect(lines(pair, ["IT203PY.1c", "IT203PY.1d", "IT203.1s", "IT203.46"])).toEqual(["54000", "46000", "100000", "4881"]);
    // With 14 of the nonresident period's workdays at clients in New Jersey (the employer's necessity): Schedule A on that
    // period only, 200 days (June 15 to December 31) less 66 not worked is 134, of which 120 in New York State, 0.8955
    // (120 / 134 = 0.89552…); line 1o the period's $54,000 (the entry, not box 1's $100,000), line 1p $54,000 × 0.8955 =
    // $48,357. Line 1's New York State amount $48,357 + $46,000 = $94,357, line 31 $94,657, line 45 $94,657 / $100,600 =
    // 0.94092… → 0.9409, line 46 $4,896 × 0.9409 = $4,606.65 → $4,607.
    const days = changed(pair, { nyWorkedOutside: true, nyDaysTotal: "200", nyDaysWeekend: "56", nyDaysHolidays: "5", nyDaysSick: "0", nyDaysVacation: "5", nyDaysOther: "0", nyDaysOutside: "14", nyDaysHome: "0" });
    expect(lines(days, ["IT203B.1h", "IT203B.1l", "IT203B.1n", "IT203B.1o", "IT203B.1p", "IT203PY.1c", "IT203.1s", "IT203.45", "IT203.46"])).toEqual([
      "134", "120", "0.8955", "54000", "48357", "48357", "94357", "0.9409", "4607",
    ]);
    const evaluation = new Evaluation(rules, days);
    const it203b = fillForms(rules, evaluation, "p1", personalFacts(days, "p1", { joint: false })).find((each) => each.form.id === "IT203B")!;
    expect(Object.fromEntries(it203b.amounts.map((each) => [each.key, each.value.toString()]))).toMatchObject({ "1o": "54000", "1p": "48357" });
    // No Schedule A when the New York job had no wages in the nonresident period: not asked of the mover into New York.
    expect(askedOf(movedIn)).not.toContain("nyWorkedOutside");
    expect(askedOf(pair)).toContain("nyWorkedOutside");
  });

  it("asks about Form IT-203-F's income only when the New York job had wages in the nonresident period", () => {
    expect(askedOf(pair)).toContain("nyAllocatedIncome");
    expect(askedOf(movedIn)).not.toContain("nyAllocatedIncome");
    expect(askedOf(movedOut)).not.toContain("nyAllocatedIncome");
  });

  it("gives another state's credit New York's tax on column C's income alone (the hook, states.NY creditTax)", () => {
    // Pair B: $4,881 × $54,000 / $100,300 = $2,627.86, which New Jersey's Schedule NJ-COJ rounds on box 9a.
    expect(lines(pair, ["IT203.creditIncome", "NJCOJ.1", "NJCOJ.9a"])).toEqual(["54000", "54000", "2628"]);
    expect(Math.round(Number(line(pair, "IT203.creditTax")) * 100)).toBe(262786);
    // A nonresident's is line 50 and line 31's New York State amount, as before (pair A).
    const commuter = golden("ny-nr-pair-nj-commuter");
    expect(lines(commuter, ["IT203.creditTax", "IT203.creditIncome"])).toEqual(lines(commuter, ["IT203.50", "IT203.31s"]));
  });
});

describe("a part-year resident's statutory residency (Item H)", () => {
  it("is asked of the part-year resident too: the abode only after a Yes, the days only after a second Yes", () => {
    expect(askedOf(movedOut)).toEqual(expect.arrayContaining(["nyLivingQuarters", "nyAbodeSubstantiallyAllYear"]));
    expect(askedOf(movedOut)).not.toContain("ny184Days");
    expect(askedOf(changed(movedOut, { nyAbodeSubstantiallyAllYear: true }))).toContain("ny184Days");
    expect(askedOf(changed(movedOut, { nyLivingQuarters: false, nyAbodeSubstantiallyAllYear: undefined }))).not.toContain("nyAbodeSubstantiallyAllYear");
  });

  it("refuses a statutory resident, naming Form IT-201, and stops the printing", () => {
    const resident = changed(movedOut, { nyAbodeSubstantiallyAllYear: true, ny184Days: true });
    expect(refused(resident)).toContain("New York taxes you as a resident for all of 2026 (a statutory resident), on Form IT-201 rather than Form IT-203, even for any time your home was in another state");
    expect(blockers(resident).join(" ")).toContain("a statutory resident");
    expect(lines(changed(movedOut, { nyAbodeSubstantiallyAllYear: true, ny184Days: false }), ["IT203.H", "IT203.46"])).toEqual(["1", "2986"]);
  });
});

describe("what a part-year resident's Form IT-203 refuses", () => {
  it("refuses New York City and Yonkers for part of the year (Form IT-360.1), and stops the printing", () => {
    for (const locality of ["nyc", "partYear"]) {
      const city = changed(movedIn, { nyLocality: locality });
      expect(refused(city)).toContain("New York City's tax for your resident period goes on Form IT-203, line 51, from Form IT-360.1");
      expect(blockers(city).join(" ")).toContain("Form IT-360.1");
    }
    expect(refused(changed(movedIn, { nyLocality: "yonkers" }))).toContain("the Yonkers resident income tax surcharge for that part goes on Form IT-203, line 54");
    expect(refused(movedIn)).toBe("");
  });

  it("asks whether another state taxed wages of the resident period, where a W-2 shows a state that taxes them, and refuses a Yes (Form IT-112-R)", () => {
    expect(askedOf(movedIn)).toContain("nyPyOtherStateWages");
    const yes = changed(movedIn, { nyPyOtherStateWages: "yes" });
    expect(refused(yes)).toContain("Income you earned in another state while living in New York: New York's credit for it (Form IT-112-R)");
    expect(blockers(yes).join(" ")).toContain("Form IT-112-R");
    // A blank waits; a Florida W-2 (no state) doesn't ask it.
    expect(line(changed(movedIn, { nyPyOtherStateWages: undefined }), "IT203.50")).toBeNull();
    expect(askedOf(movedOut)).not.toContain("nyPyOtherStateWages");
  });

  it("refuses income other than wages and interest, and entries more than the federal amounts", () => {
    const dividends = changed(movedOut, { hasDividends: true }, [...movedOut.slips, { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "1A": "700" } }]);
    expect(refused(dividends)).toContain("your income other than wages and taxable interest");
    expect(refused(changed(movedOut, { nyResidentWages: "90000" }))).toContain("add up to more than your federal wages");
    expect(refused(changed(movedOut, { nyResidentInterest: "600" }))).toContain("is more than your federal taxable interest");
    expect(refused(changed(pair, { nyNonresidentNyWages: "100500" }))).toContain("are more than the wages (box 1) of your Forms W-2 that show New York");
  });

  it("refuses the earned income credit, whose refundable part it doesn't work out", () => {
    // $12,000 of New York wages all year as a resident until the move, no other income: the federal earned income credit,
    // and New York's 30% of it.
    const low = changed(movedOut, { hasInterest: false, qualifyingChildOfOther: "no", nyResidentWages: "12000", nyResidentInterest: undefined, nyOtherW2NyWork: undefined }, [
      w2("p1-w2-0", { "1": "12000", "2": "0", "3": "12000", "4": "744", "5": "12000", "6": "174", "15": "NY", "16": "12000", "17": "300" }, "Capitol District Labs"),
    ]);
    expect(Number(line(low, "IT215.16"))).toBeGreaterThan(0);
    expect(refused(low)).toContain("part of your New York State earned income credit is refundable (Form IT-215, lines 18 to 26");
  });

  it("refuses a couple filing jointly in New York on December 31, one of them there all year and the other for part of it, on Form IT-201", () => {
    const couple = golden("ny-care-credit-2026-joint");
    const movedInSpouse = changed(couple, { livedInStateAllYear: false, residence1State: "NJ", residence2State: "NY", residence2From: "2026-06-15" }, undefined, "p2");
    expect(["p1", "p2"].map((id) => line(movedInSpouse, "NYS.files", id))).toEqual(["1", "1"]);
    expect(refused(movedInSpouse)).toContain("One of you lived in New York State all of 2026 and the other for part of it: New York then requires separate returns");
    expect(refused(couple)).not.toContain("for part of it");
  });

  it("keeps refusing spouses in two states with one a New York resident all year (Item A's separate returns)", () => {
    const couple = golden("ny-care-credit-2026-joint");
    const apart = { ...couple, people: couple.people.map((each) => (each.id === "p2" ? { ...each, province: "NJ" } : each)) };
    expect(refused(apart)).toContain("One of you lived in another state on December 31: with a joint federal return, your New York return is then Form IT-203, or a return apart from your spouse's, which Taxi doesn't prepare");
  });
});

describe("who is asked where they lived, for New York", () => {
  it("asks it of a New York resident and of someone whose W-2 shows New York, and of no one else", () => {
    // A Texan without a New York W-2: New York's part-year return isn't looked for, so nothing of it is asked.
    const texan = golden("election-us-resident-1099-only");
    expect(person(texan).questions.filter((each) => each === "livedInStateAllYear" || each.startsWith("residence") || PART_YEAR.includes(each))).toEqual([]);
    expect(line(texan, "IT203.files")).toBe("0");
    // A Floridian with a New York W-2 is asked whether they lived all year in Florida.
    expect(person(changed(golden("ny-nr-fl-schedule-a"), { livedInStateAllYear: undefined })).missing.map((each) => each.question)).toEqual(["livedInStateAllYear"]);
  });

  it("no longer names New York's part-year resident return as one Taxi doesn't prepare", () => {
    expect(formsToAdd(rules, new Evaluation(rules, movedOut), "p1").map((each) => each.form)).not.toContain("New York's part-year resident return");
  });
});

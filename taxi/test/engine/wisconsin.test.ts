import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Wisconsin's 2026 resident return (rules/us/2026/states/wi/, SUG-6889, from SUG-9741's figures): what its golden cases
// don't show. The app's choice of the retirement income subtraction (decide.ts) gives each golden case its own lines,
// both ways and on a tie; each of Wisconsin's own refusals stops the printing, the person's and, on a joint return, the
// spouse's; its questions are asked only where they change the return; the worksheet says what the choice gave up and
// which schedules to attach; and a return Wisconsin doesn't require says so.

const rules = rulesFor("us", 2026)!;
const wisconsin = rules.states.find((state) => state.code === "WI")!;
type Answers = Record<string, string | boolean>;
const GOLDEN = join(APP_ROOT, "test/golden/us-2026");

interface Golden {
  input: EngineInput;
  expected: Record<string, Record<string, string | null>>;
}

const read = (name: string) => JSON.parse(readFileSync(join(GOLDEN, `${name}.json`), "utf8")) as Golden;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = read(name);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** The input without the app's choice, as a person's year holds it: decide() makes it. */
function unchosen(input: EngineInput): EngineInput {
  return {
    ...input,
    answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, Object.fromEntries(Object.entries(given).filter(([key]) => key !== "wiClaimRetirementSubtraction"))])),
  };
}

/** Each slip of the input as a year holds it, confirmed: printBlockers reads them. */
const confirmed = (input: EngineInput): Slip[] =>
  input.slips.map((slip) => ({
    id: slip.id,
    personId: slip.person,
    type: slip.type,
    issuer: slip.issuer,
    boxes: slip.boxes,
    status: "confirmed",
    source: "manual",
    documentId: null,
    unsure: [],
    confirmedAt: 1,
    updatedAt: 1,
  }));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const year = { rules, issues: [], answers: input.answers, slips: confirmed(input) };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      const spouse = other ? { name: "Spouse", result: other, joint: couple } : undefined;
      return [person.personId, printBlockers(year, person, spouse).map((blocker) => blocker.text)];
    }),
  );
}

/** Answers without the given questions, as if never answered. */
const without = (answers: Answers, ...ids: string[]): Answers => Object.fromEntries(Object.entries(answers).filter(([id]) => !ids.includes(id)));

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
const line = (evaluation: Evaluation, id: string, personId = "p1") => evaluation.line(personId, id).value?.toString() ?? null;

/** What the worksheet leaves to do by hand on the Wisconsin return, its notes included (stateToDo). */
function toDo(evaluation: Evaluation): string[] {
  const value = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(wisconsin, stateJoint(wisconsin, evaluation.input.family.filingStatus === "joint", value), value);
}

describe("Wisconsin's 2026 return (Form 1)", () => {
  it("is prepared beside the federal return for a Wisconsin resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("wi-single-renter"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Wisconsin", "631", "0"],
    ]);
    expect(line(evaluation, "WI.net")).toBe("631");
    const florida = golden("wi-single-renter");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("wi"))).toEqual([]);
  });

  it("puts a joint Form 1 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("wi-joint-children-two-earners"));
    expect(line(evaluation, "WI1.29")).toBe("5000");
    expect(line(evaluation, "WI.return", "p2")).toBe("0");
    for (const id of ["WI1.1", "WI1.12", "WI1.29", "WI1.42"]) expect(line(evaluation, id, "p2"), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Wisconsin");
  });

  describe("the retirement income subtraction, the app's choice (SUG-9741 §12.1 Q1)", () => {
    it("gives every golden case its own lines when the app makes the choice", () => {
      for (const file of readdirSync(GOLDEN).filter((name) => name.startsWith("wi-"))) {
        const { input, expected } = read(file.replace(/\.json$/, ""));
        const decided = decide(rules, unchosen(input));
        for (const [personId, lines] of Object.entries(expected)) {
          expect(Object.fromEntries(Object.keys(lines).map((id) => [id, line(decided, id, personId)])), file).toEqual(lines);
        }
      }
    });

    it("claims it when it leaves the person better off than the credits it gives up", () => {
      // $700 refunded with it, against $643 with the $176 renter's credit and the $84 homestead credit (§10.3).
      const decided = decide(rules, unchosen(golden("wi-retiree-subtraction-over-homestead")));
      expect(decided.input.answers.p1!.wiClaimRetirementSubtraction).toBe(true);
      expect([line(decided, "WISB.16"), line(decided, "WI1.17a"), line(decided, "WI1.34"), line(decided, "WI1.42")]).toEqual(["23500", "0", "0", "700"]);
      expect(line(decided, "WI.7withoutRis")).toBe("23500");
      const notes = toDo(decided);
      expect(notes).toContain(wisconsin.notes.find((note) => note.line === "WI.risClaimed")!.text);
      expect(notes).toContain(wisconsin.notes.find((note) => note.line === "WI.risOverHomestead")!.text);
      // No Schedule H with it, and the return goes to the refund address.
      expect(notes).not.toContain(wisconsin.notes.find((note) => note.line === "WI.attachH")!.text);
    });

    it("keeps the credits when the subtraction gains nothing on them", () => {
      const decided = decide(rules, unchosen(golden("wi-retiree-credits-kept")));
      expect(decided.input.answers.p1!.wiClaimRetirementSubtraction).toBeUndefined();
      expect([line(decided, "WISB.16"), line(decided, "WI1.34"), line(decided, "WI.risAvailable")]).toEqual(["0", "640", "9000"]);
      const notes = toDo(decided);
      expect(notes).toContain(wisconsin.notes.find((note) => note.line === "WI.risNotClaimed")!.text);
      expect(notes).toContain(wisconsin.notes.find((note) => note.line === "WI.attachH")!.text);
    });

    it("doesn't claim it on a tie, the default", () => {
      // 68, a $12,000 pension and nothing else: no tax and no credit either way, $400 withheld refunded both ways.
      const input = golden("wi-retirement-5000-at-14999");
      input.people = input.people.map((each) => ({ ...each, birthDate: "1958-06-06" }));
      input.slips = input.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "1": "12000", "2A": "12000" } } : slip));
      const claimed = new Evaluation(rules, { ...input, answers: { p1: { ...input.answers.p1, wiClaimRetirementSubtraction: true } } });
      const kept = new Evaluation(rules, input);
      expect([line(claimed, "WISB.16"), line(claimed, "WI1.42")]).toEqual(["12000", "400"]);
      expect([line(kept, "WISB.16"), line(kept, "WI1.42")]).toEqual(["0", "400"]);
      const decided = decide(rules, input);
      expect(decided.input.answers.p1!.wiClaimRetirementSubtraction).toBeUndefined();
      expect(line(decided, "WISB.16")).toBe("0");
      // Line 7 without the subtraction, for a Schedule H: line 17's worksheet takes $5,000 then (AGI under $15,000).
      expect([line(claimed, "WI1.7"), line(claimed, "WISB.17"), line(claimed, "WI.7withoutRis")]).toEqual(["0", "0", "7000"]);
    });

    it("is never claimed with a homestead credit claim filed by itself, which is asked only where it could be", () => {
      const alone = golden("wi-retiree-homestead-filed-alone");
      expect(asked(alone)).toContain("wiHomesteadFiledAlone");
      const decided = decide(rules, unchosen(alone));
      expect([line(decided, "WISB.16"), line(decided, "WI1.34"), line(decided, "WI1.42")]).toEqual(["0", "0", "559"]);
      expect(toDo(decided)).toContain(wisconsin.notes.find((note) => note.line === "WI.risFiledAlone")!.text);
      // Under 67: nothing to choose, so not asked.
      expect(asked(golden("wi-single-renter"))).not.toContain("wiHomesteadFiledAlone");
      expect(rules.questions.get("wiClaimRetirementSubtraction")!.best).toBe(true);
    });

    it("leaves out retirement income not from a qualified plan or an IRA, asked from 65 with IRA or pension income", () => {
      const input = golden("wi-retiree-subtraction-over-homestead", { p1: { wiNonqualifiedRetirement: "3500" } });
      expect(asked(input)).toContain("wiNonqualifiedRetirement");
      expect(asked(golden("wi-single-renter"))).not.toContain("wiNonqualifiedRetirement");
      // Schedule SB instructions, line 16: income from a qualified retirement plan or an IRA, which an employer's plan isn't always.
      expect(rules.questions.get("wiNonqualifiedRetirement")!.ask).toBe("Of your taxable IRA and pension income, the part not from a qualified retirement plan or an IRA");
      const evaluation = new Evaluation(rules, input);
      expect([line(evaluation, "WI.ownNonqualified"), line(evaluation, "WI.risAvailable"), line(evaluation, "WISB.16")]).toEqual(["3500", "20000", "20000"]);
    });

    it("splits a joint return's line 16 between the spouses for line 17's worksheet, in proportion to their income", () => {
      // 67 and 68, pensions of $15,000 and $5,000, AGI $20,000: line 16 takes all $20,000, so line 17 is 0 for both;
      // without it, line 17 is $5,000 each and line 7 is $10,000.
      const input = golden("wi-joint-5000-both-spouses");
      input.people = input.people.map((each) => ({ ...each, birthDate: each.id === "p1" ? "1959-03-03" : "1958-04-04" }));
      input.slips = input.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "1": slip.person === "p1" ? "15000" : "5000", "2A": slip.person === "p1" ? "15000" : "5000" } } : slip));
      input.answers = Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, wiClaimRetirementSubtraction: true }]));
      const evaluation = new Evaluation(rules, input);
      expect([line(evaluation, "WI1.3"), line(evaluation, "WISB.16"), line(evaluation, "WISB.17a"), line(evaluation, "WISB.17b")]).toEqual(["20000", "20000", "0", "0"]);
      expect(line(evaluation, "WI.7withoutRis")).toBe("10000");
    });
  });

  it("gives line 16 to the spouse it is for when only one is 67 or older, for line 17's worksheet", () => {
    // 68 and 65, pensions of $10,000 each, AGI $20,000: line 16 is the older spouse's $10,000, so their line 17 is 0,
    // and the younger spouse's is $5,000 (SUG-9741 §3.4.3: each person's line 4 is what lines 12 to 16 subtract for them).
    const input = golden("wi-joint-5000-both-spouses");
    input.people = input.people.map((each) => ({ ...each, birthDate: each.id === "p1" ? "1958-04-04" : "1961-04-04" }));
    input.slips = input.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "1": "10000", "2A": "10000" } } : slip));
    input.answers = { ...input.answers, p1: { ...input.answers.p1, wiClaimRetirementSubtraction: true } };
    const evaluation = new Evaluation(rules, input);
    expect([line(evaluation, "WI1.3"), line(evaluation, "WISB.16"), line(evaluation, "WISB.17a"), line(evaluation, "WISB.17b"), line(evaluation, "WI1.7")]).toEqual(["20000", "10000", "0", "5000", "5000"]);
  });

  it("leaves retirement income not from a qualified plan or an IRA out of the $5,000 subtraction too", () => {
    // 65, a $14,999 annuity bought from an insurer: no line 17 subtraction (Schedule SB instructions, line 17).
    const evaluation = new Evaluation(rules, golden("wi-retirement-5000-at-14999", { p1: { wiNonqualifiedRetirement: "14999" } }));
    expect([line(evaluation, "WI.ownNonqualified"), line(evaluation, "WISB.17")]).toEqual(["14999", "0"]);
  });

  it("counts the interest on a second home outside Wisconsin in Worksheet B, and leaves it out only of Schedule 1, line 2", () => {
    // Worksheet B, line 1 takes all of Worksheet A's lines 10 to 12; only Worksheet C, line 5 leaves that interest out
    // (Schedule I instructions, Worksheets A to C). $10,000 of the $20,000 mortgage interest is on a second home.
    const evaluation = new Evaluation(rules, golden("wi-itemized-limit-top-bracket", { p1: { wiInterestNotAllowed: "10000" } }));
    expect(line(evaluation, "WIC.4")).toBe("0.8622");
    expect(line(evaluation, "WIS1.2")).toBe("8622");
    expect(line(evaluation, "WIS1.3")).toBe("25866");
    expect(line(evaluation, "WI1.13")).toBe("1724");
  });

  it("prints Schedule WD whenever its Part IV gives Schedule AD or SB a line, also with no Wisconsin gain or loss", () => {
    // A federal carryover and none for Wisconsin: line 18 is 0, but Part IV adds the $3,000 federal loss back.
    const input = golden("wi-capital-loss-carryover", { p1: { wiShortCarryover: "0" } });
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "WIWD.18")).toBe("0");
    expect(line(evaluation, "WIAD.2")).toBe("3000");
    const forms = fillForms(rules, evaluation, "p1", personalFacts(input, "p1")).map((each) => each.form.id).filter((id) => id.startsWith("WI"));
    expect(forms).toEqual(["WI1", "WIAD", "WIWD"]);
  });

  it("prints Schedule WD for sales that net to zero, which Schedule D reports", () => {
    // A $1,000 short-term gain and a $1,000 long-term loss: line 18 and Part IV are 0, but every amount on Schedule D
    // goes on Schedule WD (Schedule WD instructions, p. 1).
    const input = golden("wi-capital-gains-joint");
    input.slips = input.slips.map((slip) =>
      slip.id === "p1-b-0" ? { ...slip, boxes: { ...slip.boxes, "1D": "16000", "1E": "15000" } }
      : slip.id === "p1-b-1" ? { ...slip, boxes: { ...slip.boxes, "1D": "29000", "1E": "30000" } }
      : slip.type === "DIV" ? { ...slip, boxes: { ...slip.boxes, "2A": "0" } } : slip);
    const evaluation = new Evaluation(rules, input);
    expect(["WIWD.1a", "WIWD.9a", "WIWD.18", "WI.capitalDifference"].map((id) => line(evaluation, id))).toEqual(["1000", "-1000", "0", "0"]);
    expect(fillForms(rules, evaluation, "p1", personalFacts(input, "p1")).map((each) => each.form.id)).toContain("WIWD");
    // A worthless security (no proceeds, a $1,000 cost) and a $1,000 capital gain distribution: no proceeds, and 0 again.
    const worthless = golden("wi-capital-gains-joint");
    worthless.slips = worthless.slips
      .filter((slip) => slip.id !== "p1-b-1")
      .map((slip) => (slip.id === "p1-b-0" ? { ...slip, boxes: { ...slip.boxes, "1D": "0", "1E": "1000" } } : slip));
    const offset = new Evaluation(rules, worthless);
    expect(["WIWD.1a", "WIWD.14", "WIWD.18", "WI.capitalDifference"].map((id) => line(offset, id))).toEqual(["-1000", "1000", "0", "0"]);
    expect(fillForms(rules, offset, "p1", personalFacts(worthless, "p1")).map((each) => each.form.id)).toContain("WIWD");
  });

  it("asks a Wisconsin capital loss carryover also of someone with no federal one, and deducts it", () => {
    // Wisconsin allowed $500 of net capital loss a year before 2023 (Wis. Stat. 71.05(10)(c)), so its carryover can
    // remain after the federal one is used up (Publication 103). No federal carryover and a $2,000 Wisconsin one:
    // Schedule WD deducts $2,000 on Schedule SB, line 5, and the tax is $1,481, not $1,578.
    const federally = { hasLossCarryover: false, shortLossCarryover: "0" };
    const none = golden("wi-capital-loss-carryover", { p1: federally });
    expect(asked(none)).toContain("wiHasLossCarryover");
    expect(asked(none)).not.toContain("wiShortCarryover");
    expect(line(new Evaluation(rules, none), "WI1.12")).toBe("1578");
    const input = golden("wi-capital-loss-carryover", { p1: { ...federally, wiHasLossCarryover: true } });
    expect(asked(input)).toEqual(expect.arrayContaining(["wiShortCarryover", "wiLongCarryover"]));
    const evaluation = new Evaluation(rules, input);
    expect(["WIWD.7", "WIWD.18", "WIWD.28", "WISB.5", "WI1.7", "WI1.12"].map((id) => line(evaluation, id))).toEqual(["-2000", "-2000", "2000", "2000", "48000", "1481"]);
    const forms = fillForms(rules, evaluation, "p1", personalFacts(input, "p1")).map((each) => each.form.id).filter((id) => id.startsWith("WI"));
    expect(forms).toEqual(["WI1", "WISB", "WIWD"]);
    // A long-term one alone, the same way: Schedule WD, line 16.
    const long = new Evaluation(rules, golden("wi-capital-loss-carryover", { p1: { ...federally, wiHasLossCarryover: true, wiShortCarryover: "0", wiLongCarryover: "2000" } }));
    expect(["WI.ownLongCarryover", "WIWD.16", "WIWD.18", "WISB.5", "WI1.12"].map((id) => line(long, id))).toEqual(["2000", "-2000", "-2000", "2000", "1481"]);
    // With a federal carryover, the federal answer asks the Wisconsin amounts, and the Wisconsin yes/no isn't asked.
    expect(asked(golden("wi-capital-loss-carryover"))).not.toContain("wiHasLossCarryover");
    // On a joint return, a joint carryover is entered once, not by each spouse.
    expect(rules.questions.get("wiHasLossCarryover")!.help!.replace(/\s+/g, " ")).toMatch(/On a joint return, a carryover from a joint 2025 return is entered once/);
    for (const id of ["wiShortCarryover", "wiLongCarryover"]) {
      expect(rules.questions.get(id)!.help!.replace(/\s+/g, " "), id).toMatch(/On a joint return, a joint carryover is entered on one of your returns only/);
    }
  });

  it("asks a joint return's veteran for the property taxes on the home of both spouses, once", () => {
    // On a joint return the credit is on 100% of the couple's combined share (Form 1 instructions, line 35).
    const help = rules.questions.get("wiVeteranPropertyTax")!.help!.replace(/\s+/g, " ");
    expect(help).toMatch(/On a joint return, the property taxes on the home paid by both of you/);
    expect(help).toMatch(/if your spouse is certified too, enter them on one of your returns only/);
  });

  it("keeps asking the credits' amounts where the app claims the retirement income subtraction, which it compares them with", () => {
    // 68, with a $2,000 pension and $12,500 of rent with heat included: the credits beat the subtraction. With the rent
    // still unanswered the app claims the subtraction, so the rent must stay asked for the choice to be made again.
    const input = golden("wi-single-renter", { p1: { hasPension: true, indirectRollover: false, wiRentHeatIncluded: "12500" } });
    input.people = input.people.map((person) => ({ ...person, birthDate: "1958-03-03" }));
    input.slips = [...input.slips, { id: "p1-r-0", person: "p1", type: "R", issuer: "Badger Pension Fund", boxes: { "1": "2000", "4": "0", "2A": "2000", "7A": "7" } }];
    expect(line(decide(rules, input), "WISB.16")).toBe("0");
    const unanswered = { ...input, answers: { p1: Object.fromEntries(Object.entries(input.answers.p1!).filter(([id]) => id !== "wiRentHeatIncluded")) } };
    const chosen = decide(rules, unanswered);
    expect(line(chosen, "WISB.16")).toBe("2000");
    const questions = chosen.result().people.find((each) => each.personId === "p1")!.questions;
    for (const id of ["wiRentHeatIncluded", "wiRentHeatNotIncluded", "wiHomePropertyTax", "wiStillbirths"]) expect(questions, id).toContain(id);
  });

  it("caps the dividends from U.S. government obligations at the person's ordinary dividends", () => {
    const at = (amount: string) => line(new Evaluation(rules, golden("wi-capital-gains-joint", { p1: { wiUsGovDividends: amount } })), "WISB.2");
    expect(at("5000")).toBe(at("2000"));
  });

  it("gives a certified veteran who pays no property tax on a home the school property tax credit, and the homestead credit", () => {
    // The veterans credit rules them out only when it is claimed (Form 1 instructions, line 35): a renter claims none.
    const renter = golden("wi-single-renter", { p1: { wiVeteranCredit: true, wiVeteranPropertyTax: "0" } });
    expect(line(new Evaluation(rules, renter), "WI1.17a")).toBe("232");
    expect(unhandled(golden("wi-single-renter", { p1: { wiVeteranCredit: true, wiVeteranPropertyTax: "0", wiHomesteadCredit: "300" } }))).toEqual([]);
  });

  it("refuses no earned income credit without a qualifying child, which Wisconsin gives none of, for a Schedule I adjustment", () => {
    const input = golden("wi-ira-spousal-both");
    input.slips = input.slips.map((slip) => (slip.type === "W2" && slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "12TA": "500" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "WISI.3")).toBe("500");
    expect(Number(line(evaluation, "F1040.27a"))).toBeGreaterThan(0);
    expect(unhandled(input)).toEqual([]);
    expect(line(evaluation, "WI1.31")).toBe("0");
  });

  it("asks a joint return's Schedule PS and Schedule CS amounts once", () => {
    for (const id of ["wiPrivateSchoolSubtraction", "wiCollegeSavingsSubtraction"]) {
      expect(rules.questions.get(id)!.help!.replace(/\s+/g, " "), id).toMatch(/On a joint return, your joint schedule's line, entered on one of your returns only/);
    }
  });

  it("refuses no gifts to charity on a return with a negative AGI", () => {
    // A $5,000 short-term carryover and nothing else: AGI -$3,000, and no gift at all.
    const input = golden("wi-medical-zero-agi", { p1: { hasInterest: false, itemMedical: "0" } });
    input.slips = [];
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "WI1.3")).toBe("-3000");
    expect(unhandled(input)).toEqual([]);
  });

  it("counts only a dependent child's tuition, and reads the school property tax tables in whole dollars", () => {
    // A head of household whose dependent is their mother, in Wisconsin: her tuition isn't asked, and counts nothing.
    const parent = golden("hoh-parent-elsewhere");
    parent.people = parent.people.map((each) => ({ ...each, province: "WI" }));
    const evaluation = new Evaluation(rules, parent);
    expect(line(evaluation, "DEP.dependent", "d1")).toBe("1");
    expect(line(evaluation, "DEP.wiTuition", "d1")).toBe("0");
    expect(evaluation.result().dependants.find((each) => each.dependantId === "d1")!.questions).not.toContain("wiStudentTuition");
    // $24.50 of property tax is $25 on line 17b's box, the $25 to $50 row: $5, not the first row's $2.
    const home = new Evaluation(rules, golden("wi-single-renter", { p1: { wiRentHeatIncluded: "0", wiHomePropertyTax: "24.50" } }));
    expect(line(home, "WI1.17b")).toBe("5");
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("wi-single-renter"));
    expect(single).toEqual(expect.arrayContaining(["wiMedicalInsurance", "wiRentHeatIncluded", "wiHomesteadCredit", "wiUseTax", "wiOtherAdditions", "wiOtherSubtractions", "wiOtherCredits"]));
    for (const id of ["wiExemptInterest", "wiUsGovDividends", "wiShortCarryover", "wiLongCarryover", "wiMilitaryRetirement", "wiNonqualifiedRetirement", "wiBlindTransport", "wiVeteranPropertyTax", "wiInterestNotAllowed"]) {
      expect(single, id).not.toContain(id);
    }
    expect(asked(golden("wi-senior-blind-worker"))).toEqual(expect.arrayContaining(["wiExemptInterest", "wiBlindTransport"]));
    expect(asked(golden("wi-capital-loss-carryover"))).toEqual(expect.arrayContaining(["wiShortCarryover", "wiLongCarryover"]));
    expect(asked(golden("wi-veteran-property-tax-credit"))).toContain("wiVeteranPropertyTax");
    // On a joint return, the home's questions are the person preparing's, the money questions each spouse's.
    const joint = golden("wi-joint-children-two-earners");
    expect(asked(joint)).toEqual(expect.arrayContaining(["wiRentHeatIncluded", "wiHomePropertyTax", "wiUseTax", "wiMedicalInsurance"]));
    expect(asked(joint, "p2")).toContain("wiMedicalInsurance");
    for (const id of ["wiRentHeatIncluded", "wiHomePropertyTax", "wiUseTax", "wiHomesteadCredit", "wiStillbirths"]) expect(asked(joint, "p2"), id).not.toContain(id);
  });

  it("stores a count of stillbirths only up to 2, where line 15's credit is already at its most (Taxi Lead, card 9095ec17)", () => {
    expect(rules.questions.get("wiStillbirths")?.max).toBe(2);
    expect(line(new Evaluation(rules, golden("wi-single-renter", { p1: { wiStillbirths: "1" } })), "WI1.15")).toBe("1000");
    expect(line(new Evaluation(rules, golden("wi-single-renter", { p1: { wiStillbirths: "2" } })), "WI1.15")).toBe("2000");
  });

  it("counts a dependent child's tuition, and a Wisconsin long-term carryover", () => {
    // A $9,000 tuition paid for a dependent child counts $8,030, under the phase-out ($59,000 of AGI).
    const input = golden("wi-hoh-two-children");
    input.family = { ...input.family, dependants: input.family.dependants.map((each, i) => ({ ...each, answers: { ...each.answers, wiStudentTuition: i === 0 ? "9000" : "0" } })) };
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "DEP.wiTuition", input.family.dependants[0]!.id)).toBe("8030");
    expect(line(evaluation, "WISB.8")).toBe("8030");
    // A $1,000 Wisconsin long-term carryover with the federal $5,000 short-term one: Schedule WD line 17 is -$1,000.
    const carryover = new Evaluation(rules, golden("wi-capital-loss-carryover", { p1: { wiLongCarryover: "1000" } }));
    expect([line(carryover, "WI.ownLongCarryover"), line(carryover, "WIWD.17"), line(carryover, "WIWD.18"), line(carryover, "WIWD.28")]).toEqual(["1000", "-1000", "-3000", "3000"]);
  });

  // SUG-9741 §8, R-WI1 to R-WI3: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, string, Answers, string][] = [
    ["R-WI1", "wi-joint-children-two-earners", { wiOtherAdditions: true }, "You have a Wisconsin addition to income Taxi doesn't work out"],
    ["R-WI2", "wi-joint-children-two-earners", { wiOtherSubtractions: true }, "You have a Wisconsin subtraction from income Taxi doesn't work out (on Schedule SB)"],
    ["R-WI3", "wi-joint-children-two-earners", { wiOtherCredits: true }, "You claim a Wisconsin credit Taxi doesn't work out"],
  ];
  for (const [id, name, answers, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const input = golden(name, { [who]: answers });
        const reasons = unhandled(input);
        expect(reasons).toHaveLength(1);
        expect(reasons[0]).toContain(words);
        expect(blockers(input).p1).toContain(reasons[0]);
        expect(new Evaluation(rules, input).line("p1", "WI1.12").value).toBeNull();
      });
    }
  }

  it("refuses premiums subtracted beside medical expenses on Schedule A (R-WI4), and the veterans credit with a homestead credit (R-WI7)", () => {
    for (const [name, words] of [
      ["wi-medical-insurance-and-schedule-a-refused", "You subtract medical care or long-term care insurance on Wisconsin Schedule SB"],
      ["wi-veteran-and-homestead-refused", "You can't claim both the veterans and surviving spouses property tax credit and the homestead credit"],
    ]) {
      const input = golden(name!);
      expect(unhandled(input), name).toEqual([expect.stringContaining(words!)]);
      expect(blockers(input).p1, name).toContain(unhandled(input)[0]);
      expect(new Evaluation(rules, input).line("p1", "WI1.12").value, name).toBeNull();
    }
  });

  it("refuses gifts to charity over half of federal AGI for Wisconsin (R-WI5)", () => {
    const input = golden("wi-single-renter", {
      p1: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "21000", itemNoncashGifts: "0", cashGiftsNot12f: "no" },
    });
    const reasons = unhandled(input);
    expect(reasons).toContain("Your gifts to charity are more than half your income: Wisconsin's itemized deduction credit counts them up to 50% of income and carries the rest over, which Taxi doesn't work out");
    expect(new Evaluation(rules, input).line("p1", "WI1.12").value).toBeNull();
  });

  it("refuses an earned income credit with a Schedule I adjustment (R-WI6)", () => {
    const input = golden("wi-eic-two-children");
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "12TA": "500" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "WISI.3")).toBe("500");
    expect(unhandled(input)).toContain(
      "Your Wisconsin earned income credit comes from your federal credit worked out again with Wisconsin's adjustments to your income (Schedule I, Part III), which Taxi doesn't work out",
    );
    expect(evaluation.line("p1", "WI1.12").value).toBeNull();
  });

  it("flags a homestead credit over Schedule H's largest, $1,168, as an error rather than capping it", () => {
    expect(unhandled(golden("wi-retiree-credits-kept", { p1: { wiHomesteadCredit: "1168" } }))).toEqual([]);
    const over = golden("wi-retiree-credits-kept", { p1: { wiHomesteadCredit: "1169" } });
    expect(unhandled(over)).toEqual([expect.stringContaining("The homestead credit you entered is more than $1,168")]);
    expect(new Evaluation(rules, over).line("p1", "WI1.12").value).toBeNull();
  });

  it("refuses what every state's return refuses, in Wisconsin's words", () => {
    const partYear = golden("wi-single-renter", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Wisconsin all of 2026: you file Form 1NPR, which Taxi doesn't prepare"]);
    const otherState = golden("wi-single-renter");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "MN" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Schedule OS) on your Wisconsin return, or what Wisconsin's reciprocity agreements with other states change");
    // Taxi Lead's checklist (SUG-11002 item 3): a spouse in another state on December 31, on a joint return.
    const apart = golden("wi-joint-children-two-earners");
    apart.people = apart.people.map((each) => (each.id === "p2" ? { ...each, province: "MN" } : each));
    expect(unhandled(apart).join("\n")).toContain("your Wisconsin return is then Form 1NPR, or a return apart from your spouse's, which Taxi doesn't prepare");
  });

  it("never reaches a separate return or a married head of household: the federal community property rule refuses them first", () => {
    // Taxi Lead's checklist (SUG-11002 items 1 and 2): Wisconsin is a marital property state.
    const separate = golden("wi-married-filing-separately");
    for (const who of ["p1", "p2"]) {
      expect(unhandled(separate, who).join("\n"), who).toContain("Filing separately while you live in a community property state");
      expect(blockers(separate)[who], who).toEqual(expect.arrayContaining([expect.stringContaining("This app doesn't prepare Form 8958 yet")]));
    }
  });

  it("asks for the territories' bonds among the interest Wisconsin doesn't tax, American Samoa's included", () => {
    // 48 USC 1670(b), as Pub. L. 108-326 rewrote it, bars any state from taxing them (SUG-10842).
    expect(rules.questions.get("wiExemptInterest")!.help).toContain(
      "Interest from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds), which federal law bars any state from taxing",
    );
    expect(rules.lines.get("WI.ownExemptInterest")!.source).toContain("48 USC 1670(b)");
    const bonds = new Evaluation(rules, golden("wi-puerto-rico-bonds"));
    expect([line(bonds, "F1040.2a"), line(bonds, "WIAD.1")]).toEqual(["3000", "0"]);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and which schedules to attach", () => {
    expect(toDo(new Evaluation(rules, golden("wi-single-renter")))[0]).toBe(wisconsin.toDo.alone);
    expect(toDo(new Evaluation(rules, golden("wi-joint-children-two-earners")))[0]).toBe(wisconsin.toDo.joint);
    const schedules = toDo(new Evaluation(rules, golden("wi-joint-stillbirth-ltc-able")));
    for (const id of ["WI.attachPS", "WI.attachCS"]) expect(schedules, id).toContain(wisconsin.notes.find((note) => note.line === id)!.text);
    expect(toDo(new Evaluation(rules, golden("wi-capital-gains-joint")))).toContain(wisconsin.notes.find((note) => note.line === "WI.scheduleU")!.text);
    for (const text of [wisconsin.toDo.alone, wisconsin.toDo.joint, wisconsin.mail, wisconsin.finish, ...wisconsin.notes.map((note) => note.text)]) expect(text).not.toMatch(/[{}]/);
    expect(wisconsin.mail).toContain("April 15, 2027");
    for (const box of ["PO Box 34, Madison WI 53786-0001", "Box 268, Madison WI 53790-0001", "PO Box 59, Madison WI 53785-0001", "not a photocopy, and don't staple"]) expect(wisconsin.mail).toContain(box);
  });

  it("says when Wisconsin doesn't require the return, and asks for it with a penalty on Schedule 2", () => {
    // 65, a $14,999 pension: under the $14,910 threshold? No, over it; at 68 with $12,000, under it.
    const low = golden("wi-retirement-5000-at-14999");
    low.slips = low.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "1": "12000", "2A": "12000" } } : slip));
    const evaluation = new Evaluation(rules, low);
    expect(line(evaluation, "WI.required")).toBe("0");
    expect(notesOf(rules, evaluation, "p1", "finish")).toContain(
      "Wisconsin's filing requirement doesn't ask you to file Wisconsin Form 1 for 2026: Taxi prepared it all the same. File it to get back Wisconsin tax withheld, or a refundable Wisconsin credit, on it",
    );
    expect(line(new Evaluation(rules, golden("wi-retirement-5000-at-14999")), "WI.required")).toBe("1");
    expect(line(new Evaluation(rules, golden("wi-early-distribution")), "WI.required")).toBe("1");
    // Wages Schedule I adds back are gross income too: $14,000 of wages, $120 of interest and a $1,000 Trump account
    // contribution reach the single $14,660.
    const added = golden("wi-trump-account");
    added.slips = added.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "14000", "16": "14000" } } : slip));
    expect(line(new Evaluation(rules, added), "WI.grossIncome")).toBe("15120");
    expect(line(new Evaluation(rules, added), "WI.required")).toBe("1");
    // Someone another person can claim: $3,000 of wages, under $13,960 and with no unearned income.
    expect(line(new Evaluation(rules, golden("wi-dependent-student-tuition")), "WI.required")).toBe("0");
  });

  it("counts a Canadian employer's wages in gross income for the filing requirement, and not military retirement pay", () => {
    // $15,000 of wages from a Canadian employer, on federal line 1a but on no W-2, and a $1,000 pension from a
    // nonqualified plan in a W-2's box 1, which line 1a leaves out for Schedule 1, line 8t: $16,000, over the single $14,660.
    const canadian = golden("wi-single-renter", {
      p1: {
        hasInterest: false, livedAbroadPartYear: true, hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianWages: "15000",
        canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0", canadianWagesTax: "0", canadianInvestmentTax: "0",
        hasCanadianFunds: false, hasCanadianPension: false, claimForeignExclusion: false, hasOtherForeignIncome: false, w2WagesWorkInCanada: "0",
      },
    });
    canadian.slips = [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Old Works", boxes: { "1": "1000", NQ: "1000", "15": "WI", "16": "1000" } }];
    const abroad = new Evaluation(rules, canadian);
    expect(["F1040.1a", "S1.8t", "WI1.3w", "WI.grossIncome", "WI.required"].map((id) => line(abroad, id))).toEqual(["15000", "1000", "1000", "16000", "1"]);
    // Military retirement pay is exempt from Wisconsin tax (Wis. Stat. 71.05(1)(am) and (an)), so it isn't gross income:
    // $30,000 of it alone, at 58, doesn't require the return.
    const military = new Evaluation(rules, golden("wi-military-retirement"));
    expect([line(military, "WISB.12"), line(military, "WI.grossIncome"), line(military, "WI.required")]).toEqual(["30000", "0", "0"]);
  });

  it("counts the earned income on line 7 in the standard deduction worksheet for dependents", () => {
    // $3,000 of wages, $500 of Trump account contributions Schedule I adds back, $1,000 of active-duty pay Schedule SB
    // subtracts: $2,500 of earned income on line 7, so $2,950 (Form 1 instructions, p. 15, worksheet line 1).
    const input = golden("wi-dependent-student-tuition", { p1: { wiMilitaryPay: "1000" } });
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "12TA": "500" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(["WISI.1i", "WISB.18", "WI.earned", "WI1.8"].map((id) => line(evaluation, id))).toEqual(["500", "1000", "2500", "2950"]);
    // $70,000 of wages, $7,500 of dependent care benefits and $6,000 of care: $1,500 taxable on federal line 1e, and
    // Schedule I adds back the $1,000 Wisconsin's $5,000 exclusion leaves: $72,500.
    const care = golden("wi-care-benefits-over-5000");
    care.family = { ...care.family, dependants: care.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, careExpenses: "6000" } })) };
    expect(["F1040.1e", "WISI.1h", "WI.earned"].map((id) => line(new Evaluation(rules, care), id))).toEqual(["1500", "1000", "72500"]);
  });

  it("asks a renter for the rent and the home's property tax beside the veterans credit, before it is answered (e2e T17)", () => {
    // The veterans credit rules out the school property tax credit only once claimed, so until its question is answered
    // the credit's own questions are asked with it on Credits, and a Save there doesn't leave them for a second visit.
    const input = golden("wi-single-renter");
    const unanswered = { ...input, answers: { p1: without(input.answers.p1!, "wiVeteranCredit", "wiRentHeatIncluded") } };
    expect(asked(unanswered)).toEqual(expect.arrayContaining(["wiVeteranCredit", "wiRentHeatIncluded", "wiRentHeatNotIncluded", "wiHomePropertyTax"]));
    // Its No is assumed only to ask them: the return still doesn't print until it is answered.
    expect(blockers(unanswered).p1).toContain(`Not answered yet: ${rules.questions.get("wiVeteranCredit")!.ask}.`);
  });

  it("counts a pension from a nonqualified plan as earned income in the standard deduction worksheet for dependents", () => {
    // Someone another person can claim, with only a $5,000 nongovernmental 457 pension in Form W-2 box 1 (Schedule 1,
    // line 8t): $5,000 + $450 = $5,450 on line 8, not the $1,350 least (Form 1 instructions, p. 15; IRS i1040 p. 35).
    const input = golden("wi-dependent-student-tuition", { p1: { wiTuition: "0" } });
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "5000", "11": "5000", NQ: "5000" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(["S1.8t", "WI.earned", "WI1.8"].map((id) => line(evaluation, id))).toEqual(["5000", "5000", "5450"]);
  });

  it("doesn't print Schedule WD for capital gain distributions alone, unless there is a Wisconsin carryover", () => {
    // Schedule SB instructions, line 5: 30% of the distribution on line 5, and "Do not complete Wisconsin Schedule WD".
    const input = golden("wi-capital-gains-joint");
    input.slips = input.slips.filter((slip) => slip.type !== "B");
    const evaluation = new Evaluation(rules, input);
    expect(["SD.13", "WISB.5"].map((id) => line(evaluation, id))).toEqual(["1000", "300"]);
    const forms = (each: EngineInput) => fillForms(rules, new Evaluation(rules, each), "p1", personalFacts(each, "p1")).map((form) => form.form.id);
    expect(forms(input)).not.toContain("WIWD");
    expect(forms(input)).toContain("WISB");
    // With a Wisconsin carryover, Schedule WD is completed (the same instructions: "and you have no Wisconsin capital
    // loss carryover").
    const carried = { ...input, answers: { ...input.answers, p1: { ...input.answers.p1!, wiHasLossCarryover: true, wiShortCarryover: "500" } } };
    expect(forms(carried)).toContain("WIWD");
    // A sale with its cost and no proceeds entered (no box 1d) is on Schedule D's line 1a, so on Schedule WD too.
    const sale = golden("wi-capital-gains-joint");
    sale.slips = sale.slips.filter((slip) => slip.id !== "p1-b-1").map((slip) => (slip.id === "p1-b-0" ? { ...slip, boxes: { CAT: "A", "1E": "1000" } } : slip));
    expect(line(new Evaluation(rules, sale), "SD.1ae")).toBe("1000");
    expect(forms(sale)).toContain("WIWD");
  });

  it("says who enters only part of a carryover: after a joint return for the year of the loss, or a spouse who died", () => {
    for (const id of ["wiShortCarryover", "wiLongCarryover"]) {
      expect(rules.questions.get(id)!.help!.replace(/\s+/g, " "), id).toMatch(/Filing your own return for 2026 after a joint return for the year of the loss, or if your spouse died before 2026: only your part of it \(Schedule WD instructions\)/);
    }
  });
});

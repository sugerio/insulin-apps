import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { byHandAmount } from "../../src/app/shared/engine/by-hand.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet, type CompiledRules, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsToAdd, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// New York's resident credit, Form IT-112-R, for a resident all year whose wages another state taxed
// (rules/us/2026/states/ny/it112r.yaml; Build SUG-12317, figures SUG-12306 §7, §8 and §12). The golden cases (us-2026
// ny-it112r-*) hold the figures' lines to the cent; these tests hold what each rule changes, each failing without it.

const rules = rulesFor("us", 2026)!;
const compiled = compiledRulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person; null removes one) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean | null>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) {
    const next = { ...input.answers[personId] } as Record<string, string | boolean>;
    for (const [id, value] of Object.entries(changes)) {
      if (value === null) delete next[id];
      else next[id] = value;
    }
    input.answers[personId] = next;
  }
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1", set: RuleSet = rules) => new Evaluation(set, input).line(personId, id).value?.toString() ?? null;
const person = (input: EngineInput, personId = "p1", set: RuleSet = rules) => new Evaluation(set, input).result().people.find((each) => each.personId === personId)!;
const w2 = (id: string, boxes: Record<string, string>, issuer = "Mahwah Instruments", personId = "p1"): InputSlip => ({ id, person: personId, type: "W2", issuer, boxes });
/** The case's W-2 with its state line moved to another state (and its boxes changed). */
const movedTo = (name: string, state: string, boxes: Record<string, string> = {}) =>
  golden(name).slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": state, ...boxes } } : slip));

/** What stands between the return and its printing (Finish's "Before you file"). */
function blockers(input: EngineInput, personId = "p1", set: RuleSet = rules): string[] {
  const result = new Evaluation(set, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: set, issues: [], answers: input.answers, slips };
  const own = result.people.find((each) => each.personId === personId)!;
  const other = result.people.find((each) => each.personId !== personId);
  return printBlockers(year, own, other ? { name: "Spouse", result: other, joint: input.family.filingStatus === "joint" } : undefined).map((blocker) => blocker.text);
}

const NOT_BINDING = "ny-it112r-nj-limit-not-binding";
const BINDS = "ny-it112r-nj-limit-binds";

describe("New York's Form IT-112-R (2026)", () => {
  it("credits the smaller of the other state's tax and New York's limit: the limit binds, and doesn't", () => {
    // New Jersey's $2,948 is under New York's $3,734 (line 27): the credit is New Jersey's tax.
    const free = golden(NOT_BINDING);
    expect(["IT112R.24", "IT112R.27", "IT112R.28", "IT112R.34", "IT201.41", "IT201.46"].map((id) => line(free, id))).toEqual(["2948", "3734", "2948", "2948", "2948", "856"]);
    // New Jersey's $74,484 is over New York's $67,952 on that income: the limit binds, and New York's tax is 0.
    const binds = golden(BINDS);
    expect(["IT112R.24", "IT112R.27", "IT112R.28", "IT112R.34", "IT201.41", "IT201.46"].map((id) => line(binds, id))).toEqual(["74484", "67952", "67952", "67952", "67952", "0"]);
    // The limit is New York's tax payable times the share of New York AGI the other state taxed, to four decimals:
    // 80,000 / 81,500 = 0.98159… → 0.9816, and 3,804 × 0.9816 = 3,734.01.
    expect([line(free, "IT112R.25"), line(free, "IT112R.26")]).toEqual(["3804", "0.9816"]);
    // A smaller tax there than New York's limit, in the case the limit binds: the other state's tax again.
    const less = changed(BINDS, { answers: { p1: { ny112rOtherTax: "60000" } } });
    expect([line(less, "IT112R.28"), line(less, "IT201.46")]).toEqual(["60000", "7952"]);
  });

  it("takes the household credit off the limit and off the tax the credit applies to (lines 25 and 32), and the credit off IT-215's Worksheet B", () => {
    // $24,000 of New Jersey wages, single: the household credit of $20 (table 1) comes first.
    const low = changed(NOT_BINDING, {
      answers: { p1: { hasInterest: false, ny112rOtherTax: "400", ny112rOtherWages: "24000" } },
      slips: [w2("p1-w2-0", { "1": "24000", "2": "1500", "3": "24000", "4": "1488", "5": "24000", "6": "348", "15": "NJ", "16": "24000", "17": "300" })],
    });
    const [tax, household] = [Number(line(low, "IT201.39")), Number(line(low, "IT201.40"))];
    expect(household).toBeGreaterThan(0);
    expect([line(low, "IT112R.25"), line(low, "IT112R.31"), line(low, "IT112R.32"), line(low, "IT112R.33")]).toEqual([String(tax - household), String(tax), String(household), String(tax - household)]);
    // The credit, at most what is left after the household credit, leaves New York's tax at 0 or more.
    expect(Number(line(low, "IT201.44"))).toBeGreaterThanOrEqual(0);
    expect(line(low, "IT201.43")).toBe(String(household + Number(line(low, "IT201.41"))));
    // Form IT-215's Worksheet B takes the resident credit (Form IT-112-R, line 30) off the tax, for the earned income
    // credit's limit on the household credit (IT-215-I (2026), Worksheet B, line 2).
    expect(Number(line(low, "IT112R.30"))).toBeGreaterThan(0);
    expect(line(low, "IT215.13")).toBe(String(tax - Number(line(low, "IT112R.30"))));
    expect(line(golden(BINDS), "IT215.13")).toBe("0");
  });

  it("asks the other state's tax, wages and payments where Taxi doesn't prepare its return, and waits for them: never a 0 assumed", () => {
    const input = golden(NOT_BINDING);
    expect(person(input).questions.filter((id) => id.startsWith("ny112r")).sort()).toEqual(["ny112rDualResident", "ny112rOtherIncome", "ny112rOtherPayments", "ny112rOtherTax", "ny112rOtherWages", "ny112rWorkOutside"]);
    for (const question of ["ny112rOtherTax", "ny112rOtherWages"]) {
      const unanswered = changed(NOT_BINDING, { answers: { p1: { [question]: null } } });
      expect(person(unanswered).missing.map((each) => each.question)).toContain(question);
      expect([line(unanswered, "IT201.41"), line(unanswered, "IT201.46"), line(unanswered, "IT201.80")]).toEqual([null, null, null]);
    }
    // Part 4's payments change no amount of New York's tax, but the form must have them: the return waits for them.
    const payments = changed(NOT_BINDING, { answers: { p1: { ny112rOtherPayments: null } } });
    expect(person(payments).missing.map((each) => each.question)).toContain("ny112rOtherPayments");
    expect([line(payments, "IT112R.35"), line(payments, "IT201.46"), line(payments, "IT201.80")]).toEqual([null, "856", null]);
    // With estimated payments there, Part 4 adds them to the W-2's withholding: $2,600 + $500 is over the $2,948 tax.
    const paid = changed(NOT_BINDING, { answers: { p1: { ny112rOtherPayments: "500" } } });
    expect([line(paid, "IT112R.35"), line(paid, "IT112R.36"), line(paid, "IT112R.37")]).toEqual(["3100", "152", "0"]);
    // Without another state's wages, nothing is asked and there's no credit.
    const home = changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NY") });
    expect(person(home).questions.filter((id) => id.startsWith("ny112r"))).toEqual([]);
    expect([line(home, "IT201.41"), line(home, "NY112R.applies")]).toEqual(["0", "0"]);
    // Nor where New York's tax payable is 0, so no credit can change it.
    const none = changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NJ", { "1": "7000", "3": "7000", "5": "7000", "16": "7000", "17": "100" }).filter((slip) => slip.type === "W2"), answers: { p1: { hasInterest: false } } });
    expect(line(none, "IT201.39")).toBe("0");
    expect(person(none).questions.filter((id) => id.startsWith("ny112r"))).toEqual([]);
  });

  it("takes another state's W-2 on the resident return now, still refusing a W-2 that names no state", () => {
    // Before this build, the shared refusal (ST.scopeOtherState) stopped every New York return with another state's W-2.
    expect(person(golden(NOT_BINDING)).unhandled).toEqual([]);
    const unnamed = changed(NOT_BINDING, { slips: [w2("p1-w2-0", { "1": "80000", "2": "8000", "16": "80000", "17": "2600" })] });
    expect(blockers(unnamed).some((text) => text.startsWith("A form shows wages or state tax withheld for no state named"))).toBe(true);
    // A state with no income tax, with wages and no tax withheld: no credit, and nothing refused.
    const texas = changed(NOT_BINDING, { add: [w2("p1-w2-1", { "1": "5000", "2": "500", "15": "TX", "16": "5000" }, "Lone Star Supply")] });
    expect(person(texas).unhandled).toEqual([]);
    expect(line(texas, "IT112R.1b")).toBe("80000");
  });

  it("refuses, and stops the printing, what its Form IT-112-R doesn't take", () => {
    // Two other states: one form each.
    const two = changed(NOT_BINDING, { add: [w2("p1-w2-1", { "1": "5000", "2": "500", "15": "CT", "16": "5000", "17": "200" }, "Nutmeg Tools")] });
    expect(blockers(two)).toContain("Your forms show wages for more than one other state: New York's resident credit then takes a Form IT-112-R for each, which Taxi doesn't prepare");
    expect(line(two, "IT201.80")).toBeNull();
    // Tax withheld for a state with no income tax: no credit counts it.
    const texas = changed(NOT_BINDING, { add: [w2("p1-w2-1", { "1": "5000", "2": "500", "15": "TX", "16": "5000", "17": "50" }, "Lone Star Supply")] });
    expect(blockers(texas).some((text) => text.startsWith("A W-2 shows state income tax withheld (box 17) for a state that doesn't tax your wages there"))).toBe(true);
    // The other state's tax withheld with no wages reported to it.
    const noWages = changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NJ", { "16": "0" }) });
    expect(blockers(noWages)).toContain("A W-2 shows another state's income tax withheld (box 17) with no wages for that state (box 16): Taxi can't tell which of your wages that state taxed, so it doesn't work out Form IT-112-R");
    // More taxed there than the W-2s' wages for it.
    const more = changed(NOT_BINDING, { answers: { p1: { ny112rOtherWages: "81000" } } });
    expect(blockers(more)).toContain("The other state taxed more of your income than your wages there (box 16 of the W-2s for that state): Taxi works out Form IT-112-R only for wages another state taxed");
    // Column B takes no more wages than New York taxes (the W-2's box 1): a 403(b) deferral New Jersey's box 16 counts, and
    // line 24 then takes only New Jersey's tax on column B's share, 2,948 × 80,000 / 86,000 = $2,742.
    const deferred = changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NJ", { "16": "86000" }), answers: { p1: { ny112rOtherWages: "86000" } } });
    expect([line(deferred, "IT112R.1a"), line(deferred, "IT112R.1b"), line(deferred, "IT112R.24a"), line(deferred, "IT201.41")]).toEqual(["80000", "80000", "2742", "2742"]);
    expect(person(deferred).unhandled).toEqual([]);
    // The cap is that W-2's box 1, not the return's wages: with $20,000 more wages from a New York job, still $80,000.
    const more2 = changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NJ", { "16": "86000" }), answers: { p1: { ny112rOtherWages: "86000" } }, add: [w2("p1-w2-1", { "1": "20000", "2": "1000", "15": "NY", "16": "20000", "17": "900" }, "Hudson Valley Dairy")] });
    expect([line(more2, "IT112R.1a"), line(more2, "IT112R.1b"), line(more2, "IT112R.24a")]).toEqual(["100000", "80000", "2742"]);
  });

  it("asks whether the other state taxed income other than wages, or wages for work done outside it, and whether it took you as its resident: a Yes refuses, a blank waits", () => {
    const input = golden(NOT_BINDING);
    const other = "You answered that the other state taxed income other than wages (or a city's tax there): Taxi's Form IT-112-R takes only wages another state taxed, so it doesn't prepare your New York return";
    const dual = "You answered that you were also a resident of the other state under its own law: New York's resident credit for someone with dual residency status is worked out otherwise, or not allowed, as Form IT-112-R's instructions say, which Taxi doesn't work out";
    const outside = "You answered that the other state taxed wages for work done outside it, such as days you worked in New York or at home: New York's resident credit (Form IT-112-R) is only for that state's tax on the pay for work done in that state, which Taxi doesn't split out, so it doesn't prepare your New York return";
    expect(person(input).unhandled).toEqual([]);
    for (const [question, reason] of [["ny112rOtherIncome", other], ["ny112rWorkOutside", outside], ["ny112rDualResident", dual]] as const) {
      const yes = changed(NOT_BINDING, { answers: { p1: { [question]: "yes" } } });
      expect(blockers(yes)).toContain(reason);
      expect(line(yes, "IT201.80")).toBeNull();
      // A blank is never taken as No.
      const blank = changed(NOT_BINDING, { answers: { p1: { [question]: null } } });
      expect(person(blank).missing.map((each) => each.question)).toContain(question);
      expect(line(blank, "IT201.80")).toBeNull();
      expect(blockers(blank)).not.toContain(reason);
    }
  });

  it("refuses federal adjustments to income only where the other state allowing them could change the credit", () => {
    // $2,000 to a traditional IRA: New York's tax payable is $3,696, and column B could lose up to $2,000 (line 17), so the
    // limit could be as low as $3,626 (78,000 / 79,500 = 0.9811). New Jersey's $2,948 is under it either way: nothing to
    // refuse.
    const ira = { hasIraContribution: true, iraContribution: "2000", coveredByPlan: false, spouseCoveredByPlan: false };
    const fine = changed(NOT_BINDING, { answers: { p1: ira } });
    expect(line(fine, "IT112R.17a")).not.toBe("0");
    expect(person(fine).unhandled).toEqual([]);
    // A tax there between the lowest limit and the one without adjustments (3,696 × 1.0063 = $3,719): refused.
    expect(line(changed(NOT_BINDING, { answers: { p1: { ...ira, ny112rOtherTax: "3626" } } }), "IT201.80")).not.toBeNull();
    const near = changed(NOT_BINDING, { answers: { p1: { ...ira, ny112rOtherTax: "3650" } } });
    expect(blockers(near).some((text) => text.startsWith("You have federal adjustments to income (Schedule 1, Part II)"))).toBe(true);
  });

  it("keeps a part-year resident's credit refused on Form IT-203", () => {
    expect(rules.lines.get("NYPYSCOPE.otherState")!.formula).toBeDefined();
    const text = JSON.stringify(rules.lines.get("NYPYSCOPE.otherState")!.formula);
    expect(text).toContain("comes on your part-year Form IT-203, which Taxi doesn't work out yet");
  });

  it("prints Form IT-112-R, with the resident credit on Form IT-201's line 41, and keeps the other return with the records", () => {
    const filled = (input: EngineInput) => {
      const forms = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1", { joint: input.family.filingStatus === "joint" }));
      return forms.find((form) => form.form.id === "IT112R");
    };
    const form = filled(golden(NOT_BINDING))!;
    const amounts = Object.fromEntries(form.amounts.map((each) => [each.key, byHandAmount(form.form, form.language, each)]));
    expect([amounts["1a"], amounts["1b"], amounts["22a"], amounts["22b"], amounts["24a"], amounts["24"], amounts["25"], amounts["26"], amounts["27"], amounts["28"], amounts["34"], amounts["35"], amounts["37"]]).toEqual(
      ["80000", "80000", "81500", "80000", "2948", "2948", "3804", "0.9816", "3734", "2948", "2948", "2600", "348"],
    );
    // Line 26 with its four decimals, 1.0000 for a ratio of 1.
    const binds = filled(golden(BINDS))!;
    expect(byHandAmount(binds.form, binds.language, binds.amounts.find((each) => each.key === "26")!)).toBe("1.0000");
    // Without a credit, no form.
    expect(filled(changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NY") }))).toBeUndefined();
    const evaluation = new Evaluation(rules, golden(NOT_BINDING));
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).toContain("A copy of the return you filed with the other state, kept with your records");
    // Line 23, the other state's abbreviation, is the person's to write: the worksheet's note on the New York return.
    const note = rules.states.find((each) => each.code === "NY" && each.form === "Form IT-201")!.notes.find((each) => each.line === "NY112R.note")!;
    expect(note.text).toContain("on Form IT-112-R, write the other state's two-letter abbreviation at line 23");
    expect([evaluation.line("p1", "NY112R.note").value!.toString(), line(changed(NOT_BINDING, { slips: movedTo(NOT_BINDING, "NY") }), "NY112R.note")]).toEqual(["1", "0"]);
  });
});

describe("New York's Form IT-112-R through the hook (rules.ts StateReturn.creditHook)", () => {
  const load = (change: (rules: CompiledRules) => CompiledRules) => loadRuleSet(change(structuredClone(compiled)));

  it("reads the tax and the wages of the New Jersey return Taxi prepares, and then asks neither", () => {
    const set = load((each) => ({ ...each, states: { ...each.states, NJ: { ...each.states!.NJ!, creditTax: "NJNR.49", creditIncome: "NJNR.29B" } } }));
    const input = changed(NOT_BINDING, {
      answers: { p1: { ny112rOtherTax: null, ny112rOtherWages: null, njYearWages: "80000", njDisabled: false, njVeteran: false, njPartner: false, njOtherItems: false, njNrTelecommute: false, njDwelling: false, njNrEstimatedPayments: "0" } },
    });
    const evaluation = new Evaluation(set, input);
    expect(evaluation.stateReturns("p1").map((each) => `${each.code} ${each.kind}`)).toEqual(["NJ nonresident", "NY resident"]);
    // New Jersey's NJ-1040NR: $3,003 on $80,500 times 80,000 / 81,500 (0.9816), the figures' entered $2,948.
    expect([evaluation.line("p1", "NJNR.42").value!.toString(), line(input, "IT112R.24", "p1", set), line(input, "IT112R.1b", "p1", set), line(input, "IT201.41", "p1", set)]).toEqual(["2948", "2948", "80000", "2948"]);
    expect(person(input, "p1", set).missing.map((each) => each.question).filter((id) => id.startsWith("ny112r"))).toEqual([]);
    expect(evaluation.answersRead("p1", "NY112R.taxedTax").map((each) => each.question)).not.toContain("ny112rOtherTax");
    // New Jersey's return refused (a dwelling there): the entries are asked, as for a state whose return Taxi doesn't prepare.
    const dwelling = changed(NOT_BINDING, { answers: { p1: { njDwelling: true } } });
    expect(new Evaluation(set, dwelling).answersRead("p1", "NY112R.taxedTax").map((each) => each.question)).toContain("ny112rOtherTax");
  });
});

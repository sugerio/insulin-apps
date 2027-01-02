import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { RuleError } from "../../src/app/shared/engine/errors.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The 2025 hints (rules/ca/2025/hints.yaml). Each saving is checked against a hand calculation on one golden case, kept
// simple enough to do on paper: Ontario couples with T4 income only (no CPP or EI boxes), incomes where the Ontario
// surtax, tax reduction, LIFT credit and the federal top-up credit are all zero.

const rules = rulesFor("ca", 2025)!;

/** Every question that has a default, answered with it: a return with nothing else to say. */
const NONE = Object.fromEntries(
  [...rules.questions.values()].flatMap((question) => (question.default !== undefined && !question.decision ? [[question.id, question.default]] : [])),
) as Record<string, string | boolean>;

function couple(
  incomes: [number, number],
  answers: [Record<string, string | boolean>, Record<string, string | boolean>] = [{}, {}],
  slips: EngineInput["slips"] = [],
): EngineInput {
  return {
    year: 2025,
    people: [
      { id: "a", name: "Alex", role: "self", birthDate: "1985-01-01", province: "ON" },
      { id: "b", name: "Blair", role: "spouse", birthDate: "1986-01-01", province: "ON" },
    ],
    family: { maritalStatus: "married", dependants: [] },
    answers: { a: { ...NONE, ...answers[0] }, b: { ...NONE, ...answers[1] } },
    slips: [
      { id: "t4a", person: "a", type: "T4", issuer: "Maple Corp", boxes: { 14: String(incomes[0]) } },
      { id: "t4b", person: "b", type: "T4", issuer: "Birch Ltd", boxes: { 14: String(incomes[1]) } },
      // A T5 each, so the reminder about interest without a slip stays out of the way.
      { id: "t5a", person: "a", type: "T5", issuer: "Lakeview Credit Union", boxes: { 13: "1" } },
      { id: "t5b", person: "b", type: "T5", issuer: "Lakeview Credit Union", boxes: { 13: "1" } },
      ...slips,
    ],
  };
}

const ids = (input: EngineInput) => findHints(rules, input).map((hint) => `${hint.personId}:${hint.id}`);

describe("2025 hints", () => {
  it("pools both spouses' donations on one return: $20.60 by hand", () => {
    // $150 each, $60,000 each. Apart: 2 × $150 at 14.5% federal (21.75) and 5.05% Ontario (7.575 → 7.58) = 58.66.
    // Together: $200 at 14.5% (29.00) and 5.05% (10.10), $100 at 29% (29.00) and 11.16% (11.16) = 79.26. Saves 20.60.
    const input = couple([60000, 60000], [{ donations: "150" }, { donations: "150" }]);
    const hints = findHints(rules, input);
    const pool = hints.filter((hint) => hint.id === "poolDonations");
    expect(pool).toHaveLength(1); // the same either way: offered once, on the first return
    expect(pool[0]).toMatchObject({
      personId: "a",
      kind: "saving",
      effect: "20.6",
      amount: { label: "Your spouse's or partner's donations", value: "150" },
      change: [
        { personId: "a", question: "claimSpouseDonations", value: true },
        { personId: "b", question: "claimSpouseDonations", value: false },
      ],
    });
  });

  it("offers nothing once the donations are pooled, and the pooled return claims both", () => {
    const input = couple([60000, 60000], [{ donations: "150", claimSpouseDonations: true }, { donations: "150" }]);
    expect(ids(input)).not.toContain("a:poolDonations");
    expect(ids(input)).not.toContain("b:poolDonations"); // moving them back would cost
  });

  it("moves medical expenses to the lower income: $117.30 by hand", () => {
    // $3,000 on Alex ($70,000): threshold $2,100 federal and Ontario, so $900 counts. On Blair ($50,000): threshold
    // $1,500, so $1,500 counts. $600 more at 14.5% (87.00) and 5.05% (30.30) = 117.30.
    const input = couple([70000, 50000], [{ medicalExpenses: "3000" }, {}]);
    const medical = findHints(rules, input).filter((hint) => hint.id === "medicalOnOneReturn");
    expect(medical).toEqual([expect.objectContaining({ personId: "b", effect: "117.3", amount: { label: "Your spouse's or partner's medical expenses", value: "3000" } })]);
  });

  it("transfers tuition the student can't use: $725.00 by hand", () => {
    // Alex earns $10,000, under the basic personal amount, so none of the $8,000 of tuition is used; $5,000 can move.
    // Blair claims it at 14.5% = 725.00 (Ontario has no tuition credit).
    const input = couple([10000, 60000], [{}, {}], [{ id: "t2202", person: "a", type: "T2202", issuer: "Lakeshore College", boxes: { 26: "8000" } }]);
    const tuition = findHints(rules, input).filter((hint) => hint.id === "tuitionTransfer");
    expect(tuition).toEqual([
      expect.objectContaining({ personId: "a", effect: "725", change: [{ personId: "a", question: "tuitionTransfer", value: "5000" }], amount: { label: "Tuition you can transfer", value: "5000" } }),
    ]);
  });

  it("explains claiming the RRSP deduction later in the lowest bracket, without a saving to accept", () => {
    // $52,000 each: $49,000 or $52,000 of taxable income is in the lowest federal and Ontario brackets either way, the
    // Ontario health premium is $600 either way, and the family's income is past the LIFT credit. So not deducting the
    // $3,000 costs it at 14.5% (435.00) and 5.05% (151.50).
    const input = couple([52000, 52000], [{ rrspDeduction: "3000" }, {}]);
    const rrsp = findHints(rules, input).find((hint) => hint.id === "rrspNowOrLater")!;
    expect(rrsp).toMatchObject({ personId: "a", kind: "info", effect: "-586.5", effectLabel: "Deducting it this year saves" });
    expect(ids(couple([80000, 40000], [{ rrspDeduction: "3000" }, {}]))).not.toContain("a:rrspNowOrLater");
  });

  it("warns about RRSP contributions over the limit plus $2,000", () => {
    const notice = { id: "noa", person: "a", type: "NOA", issuer: "Canada Revenue Agency", boxes: { 1: "5000", 2: "0", 3: "0" } };
    const over = couple([60000, 60000], [{}, {}], [notice, { id: "r", person: "a", type: "RRSP", issuer: "Northwind Bank", boxes: { 1: "6000", 2: "2500" } }]);
    expect(findHints(rules, over).find((hint) => hint.id === "rrspOverContribution")).toMatchObject({ kind: "warning", amount: { value: "1500" } });
    const within = couple([60000, 60000], [{}, {}], [notice, { id: "r", person: "a", type: "RRSP", issuer: "Northwind Bank", boxes: { 1: "7000" } }]);
    expect(ids(within)).not.toContain("a:rrspOverContribution");
  });

  it("reminds about interest without a T5 only to a return with no interest on one", () => {
    const input = couple([60000, 60000]);
    input.slips = input.slips.filter((slip) => slip.id !== "t5b");
    expect(ids(input).filter((id) => id.endsWith(":interestWithoutSlip"))).toEqual(["b:interestWithoutSlip"]);
  });

  it("splits a pension with the spouse to bring the two net incomes together, up to half the pension", () => {
    const input = couple([0, 0], [{}, {}], [{ id: "p", person: "a", type: "T4A", issuer: "Teachers' Plan", boxes: { "016": "60000", "022": "9000" } }]);
    input.people[0]!.birthDate = "1955-01-01";
    const hint = findHints(rules, input).find((each) => each.id === "pensionSplit" && each.personId === "a");
    // Net incomes $60,001 and $1 (a T5 each): half the difference is $30,000, the most that can be split.
    expect(hint).toMatchObject({ kind: "saving", amount: { value: "30000" } });
    expect(Number(hint!.effect)).toBeGreaterThan(1000);
    const split = { ...input, answers: { ...input.answers, a: { ...input.answers.a!, pensionSplit: "30000" } } };
    const evaluation = new Evaluation(rules, split);
    expect(evaluation.line("b", "T1.11600").value!.toString()).toBe("30000");
    expect(evaluation.line("b", "T1.43700").value!.toString()).toBe("4500");
    expect(ids(split).filter((id) => id.endsWith(":pensionSplit"))).toEqual([]);
  });

  it("offers no allocation to a single person", () => {
    const input = couple([60000, 60000], [{ donations: "150", medicalExpenses: "3000" }, {}]);
    const single: EngineInput = { ...input, people: [input.people[0]!], family: { maritalStatus: "single", dependants: [] }, answers: { a: input.answers.a! }, slips: input.slips.filter((slip) => slip.person === "a") };
    expect(ids(single).filter((id) => /pool|medical|tuition/i.test(id))).toEqual([]);
  });

  it("leaves the allocation decisions out of a return's estimates", () => {
    const result = new Evaluation(rules, couple([60000, 60000], [{ donations: "150" }, { donations: "150" }])).result();
    for (const person of result.people) {
      expect(person.estimates.map((each) => each.question)).not.toContain("claimSpouseDonations");
      expect(person.lines.every((line) => line.status === "complete")).toBe(true);
    }
  });
});

describe("the provincial or territorial tuition hint (2026)", () => {
  // The Nunavut couple of ca-2026/nu-tuition-to-spouse-territorial: Kai can transfer $5,000 of Nunavut
  // amounts (NU(S11) line 23) but only the federal $2,000 moves while the answer is "federal". With all $5,000, Noa's
  // Nunavut tax is $120.00 less: $3,000 × 4% (the figures of SUG-11340).
  const ca2026 = rulesFor("ca", 2026)!;
  const golden = goldenInput("ca-2026/nu-tuition-to-spouse-territorial");
  const withChoice = (choice: string | undefined, studentProvince = "NU"): EngineInput => {
    const input = structuredClone(golden);
    if (choice === undefined) delete input.answers.p2!.provincialTuitionTransfer;
    else input.answers.p2!.provincialTuitionTransfer = choice;
    input.people = input.people.map((person) => (person.id === "p2" ? { ...person, province: studentProvince } : person));
    return input;
  };
  const hint = (input: EngineInput) => findHints(ca2026, input).filter((each) => each.id === "provincialTuitionTransfer");

  it("offers the most the schedule allows, from the federal amount or none: $120.00 by hand", () => {
    for (const choice of ["federal", "none", undefined]) {
      expect(hint(withChoice(choice)), String(choice)).toEqual([
        expect.objectContaining({
          personId: "p2",
          change: [{ personId: "p2", question: "provincialTuitionTransfer", value: "most" }],
          amount: { label: "Provincial or territorial tuition you can transfer", value: "5000" },
        }),
      ]);
    }
    expect(hint(withChoice("federal"))[0]!.effect).toBe("120");
    expect(hint(withChoice("none"))[0]!.effect).toBe("200");
  });

  it("offers nothing once the most is chosen, or to a couple in different provinces or territories", () => {
    expect(hint(withChoice("most"))).toEqual([]);
    expect(hint(withChoice("federal", "NT"))).toEqual([]);
  });

  it("offers British Columbia's most only to a spouse who gets a federal amount, and Manitoba's only with a federal amount", () => {
    // British Columbia's Act allows the transfer to a spouse entitled to the federal one (s. 4.65), and Manitoba's moves a
    // Manitoba amount only to the person the federal amount goes to (s. 4.6(14.1)): with no federal amount, BC(S11) line 17
    // is refused and MB(S11) line 20 is 0, so the hint offers neither (SUG-11756).
    const offered = (province: string, tuitionTransfer: string) => {
      const input = withChoice("none");
      input.people = input.people.map((person) => ({ ...person, province }));
      input.answers.p2!.tuitionTransfer = tuitionTransfer;
      return hint(input).map((each) => each.amount);
    };
    // British Columbia has no education amount: its $2,000 of tuition. Manitoba adds $400 a month: $5,000 at most.
    for (const [province, most] of [["BC", "2000"], ["MB", "5000"]] as const) {
      expect(offered(province, "2000"), province).toEqual([{ label: "Provincial or territorial tuition you can transfer", value: most }]);
      expect(offered(province, "0"), province).toEqual([]);
    }
  });
});

describe("hint rules", () => {
  const year = (hints: unknown, extra: Record<string, unknown> = {}) => [
    {
      dir: "rules/xx/2025",
      files: [
        { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"], outcome: "R.net", ...extra } },
        {
          path: "rules/xx/2025/rules.yaml",
          data: {
            lines: { "R.net": { label: "Net", formula: "answer.amount" } },
            questions: { amount: { type: "money", ask: "Amount", default: 0 }, flag: { type: "boolean", ask: "Flag", default: false, decision: true } },
            hints,
          },
        },
      ],
    },
  ];
  const compile = (hints: unknown, extra?: Record<string, unknown>) => compileRules(year(hints, extra), () => "test");
  const base = { kind: "saving", title: "T", text: "T", when: "line.R.net > 0", change: { "answer.amount": "1" } };

  it("compiles a hint and checks its formulas", () => {
    expect(compile({ ok: base }).hints.ok).toBeDefined();
    expect(() => compile({ bad: { ...base, when: "line.R.net" } })).toThrow(/when must be a yes\/no value/);
    expect(() => compile({ bad: { ...base, change: { "answer.flag": "1" } } })).toThrow(/The change to flag must be a yes\/no value/);
    expect(() => compile({ bad: { ...base, change: { "answer.nope": "1" } } })).toThrow(/No question nope/);
    expect(() => compile({ bad: { ...base, change: { "line.R.net": "1" } } })).toThrow(/write answer/);
    expect(() => compile({ bad: { ...base, change: {} } })).toThrow(/A saving hint changes at least one answer/);
    expect(() => compile({ bad: { ...base, kind: "info" } })).toThrow(/effectLabel/);
    expect(() => compile({ bad: { ...base, amount: "1" } })).toThrow(/amount and amountLabel together/);
    expect(() => compile({ ok: base }, { outcome: undefined })).toThrow(RuleError);
  });

  it("lets only an info hint, with its effect named, file the year the other way", () => {
    const refile = { kind: "info", title: "T", text: "T", when: "line.R.net > 0", filingStatus: "joint", effectLabel: "Saves", onlyIfSaving: true };
    expect(compile({ ok: refile }).hints.ok).toMatchObject({ filingStatus: "joint", onlyIfSaving: true });
    expect(() => compile({ bad: { ...base, filingStatus: "joint" } })).toThrow(/Only an info hint changes the filing status/);
    expect(() => compile({ bad: { ...refile, effectLabel: undefined } })).toThrow(/effectLabel/);
    expect(() => compile({ bad: { ...refile, filingStatus: "both" } })).toThrow(RuleError);
    expect(() => compile({ bad: { kind: "warning", title: "T", text: "T", when: "line.R.net > 0", onlyIfSaving: true } })).toThrow(/onlyIfSaving is for an info hint with a change/);
  });
});

describe("a what-if that reads a question nobody was asked", () => {
  // A small year: a benefit of 5 comes with more than 10 of income, or with a bonus and the decision `pick` at b, and is
  // kept only with a Yes to `keep`, a choice with no default (as Schedule 3-A's lines 7 and 8 are). In a what-if (a hint's
  // change, or the app's best decisions) an unanswered `keep` counts as its whatIf's `counts`, No: no outcome rests on an
  // answer nobody gave, and that answer is never kept.
  const year = (questions: Record<string, unknown> = {}, hints: Record<string, unknown> = {}) => [
    {
      dir: "rules/xx/2025",
      files: [
        { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"], outcome: "R.net" } },
        {
          path: "rules/xx/2025/rules.yaml",
          data: {
            lines: {
              "R.benefit": { label: "Benefit", formula: 'if(answer.amount > 10 or (answer.pick == "b" and answer.bonus != 0), 5, 0)' },
              "R.net": { label: "Net", formula: 'answer.amount + if(answer.pick == "b", answer.bonus, 0) + if(line.R.benefit == 0, 0, if(answer.keep == "yes", line.R.benefit, 0))' },
            },
            questions: {
              amount: { type: "money", ask: "Amount", default: 0 },
              bonus: { type: "money", ask: "Bonus", default: 0 },
              pick: { type: "choice", ask: "Pick", options: ["a", "b"], default: "a", decision: true, best: true },
              keep: { type: "choice", ask: "Keep it?", options: ["yes", "no"], whatIf: { counts: "no", atBest: "yes" }, ...questions },
              // Another question with a whatIf, which no line reads (as New Jersey's exemptions are to the federal hints).
              other: { type: "boolean", ask: "Other?", whatIf: { counts: false, atBest: true } },
            },
            hints: {
              more: {
                kind: "info",
                title: "More would cost you less",
                text: "Worked out from what you entered.",
                when: "answer.amount <= 10",
                change: { "answer.amount": "10.5" },
                effectLabel: "More saves",
                onlyIfSaving: true,
                unanswered: { title: "More may cost you less", text: "With a Yes to Keep it, which Taxi asks if you change it." },
                ...hints,
              },
            },
          },
        },
      ],
    },
  ];
  const compile = (questions: Record<string, unknown> = {}, hints: Record<string, unknown> = {}) => loadRuleSet(compileRules(year(questions, hints), () => "test"));
  const rules = compile();
  const input = (answers: Record<string, string | boolean>): EngineInput => ({
    year: 2025,
    people: [{ id: "a", name: "Alex", role: "self", birthDate: "1985-01-01", province: "ON" }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { a: { amount: "10", ...answers } },
    slips: [],
  });

  it("counts the question's whatIf answer, and shows the hint with no amount where only the better answer saves", () => {
    // 10 to 10.5 saves 0.50 with the benefit counted as not kept, under $1; kept, it saves 5.50.
    expect(findHints(rules, input({}))).toEqual([
      expect.objectContaining({ id: "more", title: "More may cost you less", text: "With a Yes to Keep it, which Taxi asks if you change it.", effect: null, change: [{ personId: "a", question: "amount", value: "10.5" }] }),
    ]);
    // An answer given is used: a Yes saves 5.50, shown with the hint's own words; a No saves 0.50, so nothing shows.
    expect(findHints(rules, input({ keep: "yes" }))).toEqual([expect.objectContaining({ title: "More would cost you less", effect: "5.5" })]);
    expect(findHints(rules, input({ keep: "no" }))).toEqual([]);
    // Without words for that case, a hint that saves only with the better answer doesn't show.
    expect(findHints(compile({}, { unanswered: undefined }), input({}))).toEqual([]);
  });

  it("answers at best only the questions its unanswered words name, when they name some (SUG-14470)", () => {
    expect(findHints(compile({}, { unanswered: { title: "More may cost you less", text: "With a Yes to Keep it.", questions: ["keep"] } }), input({}))).toEqual([
      expect.objectContaining({ title: "More may cost you less", effect: null }),
    ]);
    // Naming only another question, Keep it stays No at best too: nothing saves $1, so nothing shows.
    expect(findHints(compile({}, { unanswered: { title: "More may cost you less", text: "With a Yes to Other.", questions: ["other"] } }), input({}))).toEqual([]);
    expect(() => compile({}, { unanswered: { title: "T", text: "T", questions: ["nope"] } })).toThrow(/unanswered.questions: no question nope/);
    expect(() => compile({}, { unanswered: { title: "T", text: "T", questions: ["amount"] } })).toThrow(/unanswered.questions: amount is an adult's yes\/no or choice with a whatIf/);
  });

  it("shows a saving that holds with the whatIf answer with its amount", () => {
    // 10 to 12 saves 2 even with the benefit counted as not kept.
    expect(findHints(compile({}, { change: { "answer.amount": "12" } }), input({}))).toEqual([expect.objectContaining({ title: "More would cost you less", effect: "2" })]);
  });

  it("makes the best decision counting the whatIf answer, and never keeps that answer", () => {
    // b adds a bonus of 2 and the benefit: with the benefit counted as not kept, b still comes out 2 better.
    const better = decide(rules, input({ amount: "1", bonus: "2" }));
    expect(better.input.answers.a).toEqual({ amount: "1", bonus: "2", pick: "b" });
    // The year itself still asks the question, and has no outcome until it is answered.
    expect(better.result().people[0]!.missing.map((each) => each.question)).toEqual(["keep"]);
    expect(better.line("a", "R.net").value).toBeNull();
    // b at a cost of 1 is better only if the benefit is kept, which nobody said: a stays, until a Yes.
    expect(decide(rules, input({ amount: "1", bonus: "-1" })).input.answers.a).toEqual({ amount: "1", bonus: "-1" });
    expect(decide(rules, input({ amount: "1", bonus: "-1", keep: "yes" })).input.answers.a).toEqual({ amount: "1", bonus: "-1", keep: "yes", pick: "b" });
  });

  it("is a yes/no or a choice with no default, counting one of its answers and at best another", () => {
    expect(rules.questions.get("keep")!.whatIf).toEqual({ counts: "no", atBest: "yes" });
    expect(() => compile({ default: "no" })).toThrow(/A question with whatIf has no default/);
    expect(() => compile({ whatIf: { counts: "maybe", atBest: "yes" } })).toThrow(/whatIf's answers are two of its answers/);
    expect(() => compile({ whatIf: { counts: "yes", atBest: "yes" } })).toThrow(/whatIf's answers are two of its answers/);
    expect(() => compile({ type: "money", options: undefined })).toThrow(/whatIf is for a yes\/no, a choice or a count/);
    expect(() => compile({}, { onlyIfSaving: undefined })).toThrow(/unanswered is for an info hint shown only when it saves/);
    expect(() => compile({}, { amount: "answer.amount", amountLabel: "Amount" })).toThrow(/unanswered is for an info hint shown only when it saves \(onlyIfSaving\), with no amount/);
  });
});

describe("2025 US hints", () => {
  // The golden couples (test/golden/us-2025), whose returns the independent oracle checks.
  const us = rulesFor("us", 2025)!;
  const golden = (name: string) => goldenInput(`us-2025/${name}`);
  const net = (input: EngineInput) => {
    const evaluation = new Evaluation(us, input);
    return input.people.reduce((total, person) => total + Number(evaluation.line(person.id, "RESULT.net").value), 0);
  };

  it("counts a joint return's outcome once: the spouse has none of their own", () => {
    const input = golden("joint-same-couple");
    const evaluation = new Evaluation(us, input);
    expect(evaluation.line("p1", "RESULT.net").value!.toString()).toBe("5112");
    expect(evaluation.line("p2", "RESULT.net").value!.toString()).toBe("0");
  });

  // The community property questions a return of the other filing status asks (rules/us/2025/community-property.yaml):
  // a joint return asks whether either spouse had another marriage that ended in the year, a separate one where each
  // spouse's home was. Each has no usual answer, so a filing status is compared only once they are answered.
  const answeredFor = (input: EngineInput, filingStatus: "joint" | "separate"): EngineInput => {
    const cp = filingStatus === "joint" ? { p1: { earlierMarriageInCommunityState: false } } : Object.fromEntries(input.people.map((person) => [person.id, { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false }]));
    return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...(cp as Record<string, object>)[id] }])) };
  };

  it("doesn't compare a filing status whose own community property questions aren't answered yet", () => {
    // Filing separately, nothing asks whether either spouse had another marriage that ended in 2025: filed jointly, that
    // is unanswered, so the joint return can't be worked out, and filing jointly isn't compared.
    expect(findHints(us, golden("married-filing-separately")).map((hint) => hint.id)).not.toContain("fileJointly");
    expect(findHints(us, answeredFor(golden("married-filing-separately"), "joint")).map((hint) => hint.id)).toContain("fileJointly");
  });

  it("tells a couple filing separately what filing jointly saves, worked out as the year filed jointly", () => {
    const input = answeredFor(golden("married-filing-separately"), "joint");
    const joint = { ...input, family: { ...input.family, filingStatus: "joint" } };
    // $5,112 jointly, against $3,198 and $135 separately (the golden cases).
    expect(net(joint) - net(input)).toBe(1779);
    const found = findHints(us, input).filter((hint) => hint.id === "fileJointly");
    expect(found).toEqual([expect.objectContaining({ personId: "p1", kind: "info", effect: "1779", effectLabel: "Filing jointly saves", change: [] })]);
  });

  it("tells a couple filing separately what filing jointly saves when one of them is a head of household who lived apart", () => {
    // Married persons who live apart (IRC 7703(b)): Alex lived apart from Sam with their daughter, so files as head of
    // household, still a separate return from Sam's. With Sam's wages at $150,000, filing jointly still costs less.
    const input = answeredFor(golden("care-separate-living-apart"), "joint");
    // Filed jointly, the care credit also asks whether Sam needed care, and each spouse's months as a student or unable
    // to care for themselves (none); and the child tax credit asks Sam, too, whether it was disallowed before (no).
    input.answers.p1 = { ...input.answers.p1, spouseNeedsCare: false, careStudentMonths: "0", careDisabledMonths: "0" };
    input.answers.p2 = { ...input.answers.p2, careStudentMonths: "0", careDisabledMonths: "0", priorDisallowedCtc: false };
    input.slips = input.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, 1: "150000", 5: "150000" } } : slip));
    const evaluation = new Evaluation(us, input);
    expect(["US.hoh", "US.separate"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["1", "0"]);
    const joint = { ...input, family: { ...input.family, filingStatus: "joint" } };
    const saving = net(joint) - net(input);
    expect(saving).toBeGreaterThan(0);
    const found = findHints(us, input).filter((hint) => hint.id === "fileJointly");
    expect(found).toEqual([expect.objectContaining({ personId: "p1", kind: "info", effect: String(saving), effectLabel: "Filing jointly saves" })]);
    // 2026's hint, its own copy, the same.
    const us2026 = rulesFor("us", 2026)!;
    const next = goldenInput("us-2026/care-separate-living-apart");
    const answered = answeredFor(next, "joint");
    answered.answers.p1 = { ...answered.answers.p1, spouseNeedsCare: false, careStudentMonths: "0", careDisabledMonths: "0" };
    answered.answers.p2 = { ...answered.answers.p2, careStudentMonths: "0", careDisabledMonths: "0", priorDisallowedCtc: false };
    answered.slips = answered.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, 1: "150000", 5: "150000" } } : slip));
    expect(new Evaluation(us2026, answered).line("p1", "US.hoh").value?.toString()).toBe("1");
    expect(findHints(us2026, answered).map((hint) => hint.id)).toContain("fileJointly");
  });

  it("works the other filing status out with the caller's input, and says nothing when it costs more", () => {
    const input = golden("joint-same-couple");
    const asked: string[] = [];
    const hints = findHints(us, input, (given, filingStatus) => {
      asked.push(filingStatus);
      return { ...given, family: { ...given.family, filingStatus } };
    });
    expect(asked).toEqual(["separate"]);
    expect(hints.map((hint) => hint.id)).not.toContain("fileSeparately");
  });

  it("compares filing jointly with separate returns that both itemize or neither does", () => {
    const input = answeredFor(golden("joint-same-couple"), "separate");
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" };
    const medical: EngineInput = {
      ...input,
      slips: [
        { id: "a", person: "p1", type: "W2", issuer: "Globex", boxes: { 1: "100000", 2: "0", 5: "100000", 6: "1450" } },
        { id: "b", person: "p2", type: "W2", issuer: "Initech", boxes: { 1: "60000", 2: "0", 5: "60000", 6: "870" } },
      ],
      answers: { p1: { ...input.answers.p1, ...items }, p2: { ...input.answers.p2, hasInterest: false, ...items, itemMedical: "40000" } },
    };
    const filed = (given: EngineInput, filingStatus: string) => ({ ...given, family: { ...given.family, filingStatus } });
    // Separately, Ana's $40,000 of medical expenses has both of them itemize (Sam with nothing), which costs more than
    // filing jointly; Sam taking the standard deduction beside Ana's itemized ones would cost less, but isn't allowed.
    expect(net(filed(medical, "separate"))).toBeLessThan(net(medical));
    expect(findHints(us, medical, filed).map((hint) => hint.id)).not.toContain("fileSeparately");
  });

  it("warns of the estimated tax penalty from $1,000 owed and over a tenth of the tax, on the return of the person preparing", () => {
    const owing = findHints(us, golden("joint-high-earners")).filter((hint) => hint.id === "estimatedTaxPenalty");
    expect(owing).toEqual([expect.objectContaining({ personId: "p1", kind: "warning", amount: { label: "Amount you owe", value: "7960.4" } })]);
    expect(findHints(us, golden("joint-same-couple")).map((hint) => hint.id)).not.toContain("estimatedTaxPenalty");
  });

  it("reminds about interest without a 1099-INT once on a joint return, and not with interest on one", () => {
    expect(findHints(us, golden("joint-two-children-and-a-teen")).filter((hint) => hint.id === "interestWithoutForm").map((hint) => hint.personId)).toEqual(["p1"]);
    expect(findHints(us, golden("joint-high-earners")).map((hint) => hint.id)).not.toContain("interestWithoutForm");
  });
});

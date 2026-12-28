import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What the US return never asked about retirement income and a scholarship (SUG-8977, from the audit's gaps, SUG-8913): a
// conversion of an IRA to a Roth IRA, which names Form 8606, Part II (sch1-G8 (b)); a required minimum distribution taken
// short, refused (sch1-G9); an IRA paid directly into an employer's plan, which names the statement Form 1040's
// instructions ask for (sch1-G12); a scholarship over the tuition, refused (sch1-G15); and what a qualified rollover from
// a 529 plan to a Roth IRA means for the Roth questions and the phase-out refusal (tax check SUG-9911, G3). The golden
// cases (us-2026: ira-roth-conversion-georgia.json, joint-spouse-roth-conversion.json, ira-missed-rmd-*.json,
// joint-spouse-missed-rmd-refused.json, scholarship-over-tuition-refused.json) give the lines and each refusal's words.
// This checks the owner's conditions on each new question (SUG-4212): it is asked only where its answer changes the
// return, and an answer to it where it isn't asked changes no line, message, form to add or note.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withBoxes = (input: EngineInput, boxes: Record<string, string>, slip = 0): EngineInput => {
  const changed = structuredClone(input);
  changed.slips[slip]!.boxes = { ...changed.slips[slip]!.boxes, ...boxes };
  return changed;
};
/** The person's first IRA's Form 1099-R, with these boxes. */
const onIra = (input: EngineInput, boxes: Record<string, string>): EngineInput => withBoxes(input, boxes, input.slips.findIndex((slip) => slip.type === "RIRA"));
const withSlip = (input: EngineInput, slip: EngineInput["slips"][number]): EngineInput => ({ ...input, slips: [...input.slips, slip] });
const bornOn = (input: EngineInput, birthDate: string, personId = "p1"): EngineInput => ({
  ...input,
  people: input.people.map((person) => (person.id === personId ? { ...person, birthDate } : person)),
});
/** The input for 2025: box 7 for 2026's box 7a. */
const in2025 = (input: EngineInput): EngineInput => {
  const changed = structuredClone(input);
  changed.year = 2025;
  for (const slip of changed.slips) {
    if (!("7A" in slip.boxes)) continue;
    slip.boxes["7"] = slip.boxes["7A"]!;
    delete slip.boxes["7A"];
  }
  return changed;
};
const person = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).questions;
const unhandled = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).unhandled;
const value = (input: EngineInput, line: string, personId = "p1") => new Evaluation(rules2026, input).line(personId, line).value?.toString() ?? null;
const toAdd = (input: EngineInput, personId = "p1", rules = rules2026) => formsToAdd(rules, new Evaluation(rules, input), personId);
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput, rules = rules2026) => {
  const evaluation = new Evaluation(rules, input);
  return evaluation.result().people.map(({ personId, lines, missing, estimates, unhandled }) => ({
    personId,
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules, evaluation, personId),
    finish: notesOf(rules, evaluation, personId, "finish"),
    worksheet: notesOf(rules, evaluation, personId, "worksheet"),
    mail: mailOf(rules, evaluation, personId),
  }));
};
/** Each adult's result lines. */
const linesOf = (input: EngineInput, rules = rules2026) => new Evaluation(rules, input).result().people.map(({ lines }) => lines);

const PART_II = {
  form: "Form 8606, Nondeductible IRAs, Part II",
  why: "because you converted money from a traditional, SEP or SIMPLE IRA to a Roth IRA in 2026: report the conversion on Form 8606, Part II, and attach it (this app doesn't prepare it)",
};
const PART_II_SPOUSE = {
  form: "Form 8606, Nondeductible IRAs, Part II, for your spouse",
  why: "because your spouse converted money from a traditional, SEP or SIMPLE IRA to a Roth IRA in 2026: report the conversion on your spouse's own Form 8606, Part II, and attach it (this app doesn't prepare it)",
};
const ROLLOVER = {
  form: "A statement explaining your rollover into an employer's plan, attached to Form 1040",
  why: "because an IRA paid money directly into an employer's retirement plan (code G on the IRA's Form 1099-R): the instructions for Form 1040, lines 4a and 4b, ask for a statement explaining what you did when you roll a distribution over into a qualified plan. Line 4c checks box 1 (Rollover). This app doesn't write the statement",
};
const RMD = "You took less than a required minimum distribution from an IRA or retirement plan that was due in 2026: the shortfall owes an additional tax on Form 5329, Part IX, which this app doesn't prepare";
const RMD_SPOUSE = "Your spouse took less than a required minimum distribution from an IRA or retirement plan that was due in 2026: the shortfall owes an additional tax on your spouse's Form 5329, Part IX, which this app doesn't prepare";
const SCHOLARSHIP =
  "Scholarships or grants that paid for room, board or other costs that aren't tuition and course-related expenses, or any you received while not working toward a degree, are taxable on Schedule 1, line 8r, which this app doesn't work out yet";
const SCHOLARSHIP_SPOUSE =
  "Your spouse's scholarships or grants that paid for room, board or other costs that aren't tuition and course-related expenses, or any they received while not working toward a degree, are taxable on Schedule 1, line 8r, which this app doesn't work out yet";

describe("a conversion of an IRA to a Roth IRA (sch1-G8 (b))", () => {
  it("asks each person whose IRA's Form 1099-R has an amount in box 1 with code 2 or 7, and no one else", () => {
    const conversion = golden("ira-roth-conversion-georgia");
    expect(asked(conversion)).toContain("rothConversion");
    expect(asked(onIra(conversion, { "7A": "2" }))).toContain("rothConversion");
    // Asked on box 1, not box 2a: Part II is needed even when none of the conversion is taxable.
    expect(asked(onIra(conversion, { "2A": "0" }))).toContain("rothConversion");
    for (const [what, input] of [
      ["code 1", onIra(conversion, { "7A": "1" })],
      ["code 4", onIra(conversion, { "7A": "4" })],
      ["code G", onIra(conversion, { "7A": "G", "2A": "0" })],
      ["box 1 of 0", onIra(conversion, { 1: "0", "2A": "0" })],
    ] as const) {
      expect(asked(input), what).not.toContain("rothConversion");
    }
    // A plan's Form 1099-R isn't an IRA's.
    const plan = structuredClone(conversion);
    plan.slips.find((slip) => slip.type === "RIRA")!.type = "R";
    expect(asked(withAnswers(plan, { hasIraDistribution: false, hasPension: true }))).not.toContain("rothConversion");
    // On a joint return each spouse answers for their own IRA: his is a direct rollover (code G), hers code 7.
    const joint = golden("joint-spouse-roth-conversion");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("rothConversion"))).toEqual([false, true]);
    // 2025 shares the question, reading box 7.
    expect(asked(in2025(conversion), "p1", rules2025)).toContain("rothConversion");
    expect(asked(in2025(onIra(conversion, { "7A": "1" })), "p1", rules2025)).not.toContain("rothConversion");
  });

  it("names Form 8606, Part II, on Finish for a Yes, in the person's words or the spouse's, and changes no line", () => {
    const conversion = golden("ira-roth-conversion-georgia");
    expect(toAdd(conversion)).toEqual([PART_II]);
    expect(unhandled(conversion)).toEqual([]);
    expect(value(conversion, "F1040.4b")).toBe("15000");
    const no = withAnswers(conversion, { rothConversion: false });
    expect(toAdd(no)).toEqual([]);
    expect(linesOf(conversion)).toEqual(linesOf(no));
    // Filing jointly, the spouse's conversion is named on the return in the spouse's words, and on the spouse's side in hers.
    const joint = golden("joint-spouse-roth-conversion");
    expect(toAdd(joint, "p1")).toContainEqual(PART_II_SPOUSE);
    expect(toAdd(joint, "p1")).not.toContainEqual(PART_II);
    expect(toAdd(joint, "p2")).toContainEqual(PART_II);
    expect(linesOf(joint)).toEqual(linesOf(withAnswers(joint, { rothConversion: false }, "p2")));
    // 2025 names it too.
    expect(toAdd(in2025(conversion), "p1", rules2025)).toEqual([{ ...PART_II, why: PART_II.why.replace("2026", "2025") }]);
  });

  it("names Part II beside Part I for this year's nondeductible contributions, as the same Form 8606", () => {
    // ira-benefits-just-over-start has nondeductible contributions (Part I). A $5,000 conversion (code 2, box 2a $5,000)
    // beside them is partly tax free by Form 8606, which Taxi doesn't work out: refused, as before. Finish still names
    // both parts, Part II saying it is the same form, as the task asks (Part II also when Part I is named).
    const base = golden("ira-benefits-just-over-start");
    const converted = withAnswers(
      withSlip(base, { id: "p1-rira-9", person: "p1", type: "RIRA", issuer: "Harbor IRA", boxes: { 1: "5000", "2A": "5000", "7A": "2" } }),
      { hasIraDistribution: true, iraBasis: false, indirectRollover: false, earlyException: false, rothConversion: true },
    );
    expect(unhandled(converted)).toContain("Nondeductible contributions make part of an IRA distribution tax free, figured on Form 8606, which this app doesn't prepare");
    expect(toAdd(converted).map((each) => each.form)).toEqual(["Form 8606, Nondeductible IRAs", PART_II.form]);
    expect(toAdd(converted)[1]!.why).toBe(`${PART_II.why}. It is the same Form 8606 as for your nondeductible contributions, above`);
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const conversion = golden("ira-roth-conversion-georgia");
    for (const [what, input, personId] of [
      ["code 1", onIra(conversion, { "7A": "1" }), "p1"],
      ["code G", onIra(conversion, { "7A": "G", "2A": "0" }), "p1"],
      ["the husband whose IRA was rolled over", golden("joint-spouse-roth-conversion"), "p1"],
    ] as const) {
      const without = withAnswers(input, { rothConversion: false }, personId);
      expect(shown(withAnswers(without, { rothConversion: true }, personId)), what).toEqual(shown(without));
    }
  });
});

describe("a required minimum distribution taken short (sch1-G9)", () => {
  it("asks someone who reached 73 by the end of last year, with an IRA or a plan, and no one else", () => {
    const rmd = golden("ira-qcd-no");
    expect(asked(rmd)).toContain("missedRmd");
    // The tax is for the year of the deadline: reaching 73 in 2025 (74 on December 31, 2026), the first was due April 1,
    // 2026; reaching 73 in 2026, it is due April 1, 2027, on next year's return.
    expect(asked(bornOn(rmd, "1952-12-31"))).toContain("missedRmd");
    expect(asked(bornOn(rmd, "1953-01-01"))).not.toContain("missedRmd");
    // A plan's Form 1099-R is asked about too.
    const plan = structuredClone(rmd);
    plan.slips[0]!.type = "R";
    expect(asked(withAnswers(plan, { hasIraDistribution: false, hasPension: true }))).toContain("missedRmd");
    // Without a Form 1099-R, traditional IRA contributions say there is an IRA; without either, nothing does.
    const none = withAnswers({ ...rmd, slips: [] }, { hasIraDistribution: false });
    expect(asked(none)).not.toContain("missedRmd");
    expect(asked(withAnswers(none, { hasIraContribution: true, iraContribution: "1000" }))).toContain("missedRmd");
    // On a joint return each spouse answers for themselves: he is 70, she is 75.
    const joint = golden("joint-spouse-missed-rmd-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("missedRmd"))).toEqual([false, true]);
    // 2025 shares the question: 74 on December 31, 2025 is asked, 73 isn't.
    expect(asked(in2025(rmd), "p1", rules2025)).toContain("missedRmd");
    expect(asked(in2025(bornOn(rmd, "1952-01-01")), "p1", rules2025)).not.toContain("missedRmd");
    expect(unhandled(withAnswers(in2025(rmd), { missedRmd: true }), "p1", rules2025)).toEqual([RMD.replace("2026", "2025")]);
  });

  it("says in its help that the IRAs' amounts can be taken from any of them, in 2025 and 2026", () => {
    // Instructions for Form 5329 (2026), lines 53a and 53b, and Pub. 590-B, p. 12: each IRA's amount is worked out on its
    // own, but their total can come from any one or more of the IRAs, so taking nothing from one isn't a shortfall.
    for (const year of [rules2026, rules2025]) {
      const help = year.questions.get("missedRmd")!.help ?? "";
      expect(help, `${year.year}`).toContain("Each IRA's amount is worked out on its own, but their total can be taken from any one or more of the IRAs you own.");
      expect(help).not.toContain("out of each traditional");
      // A plan's amount still comes from that plan, and the IRAs' total only from the IRAs the person owns.
      expect(help).toContain("out of your traditional, SEP and SIMPLE IRAs and out of each employer's retirement plan");
      expect(help).toContain("can be taken from any one or more of the IRAs you own. The first minimum distribution, for the year you reach 73, is due");
    }
  });

  it("refuses a Yes in the person's own words or the spouse's, and a No leaves the lines as they were", () => {
    expect(unhandled(golden("ira-missed-rmd-refused"))).toEqual([RMD]);
    expect(unhandled(golden("joint-spouse-missed-rmd-refused"), "p1")).toEqual([RMD_SPOUSE]);
    // ira-qcd-no answers No: taxed as before, $1,000 refunded.
    expect(unhandled(golden("ira-qcd-no"))).toEqual([]);
    expect(["F1040.4b", "F1040.34"].map((line) => value(golden("ira-qcd-no"), line))).toEqual(["10000", "1000"]);
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    for (const [what, input, personId] of [
      ["73 on December 31", bornOn(golden("ira-qcd-no"), "1953-01-01"), "p1"],
      ["no IRA or plan", withAnswers({ ...golden("ira-qcd-no"), slips: [] }, { hasIraDistribution: false }), "p1"],
      ["the husband of 70", golden("joint-spouse-missed-rmd-refused"), "p1"],
    ] as const) {
      const without = withAnswers(input, { missedRmd: false }, personId);
      expect(shown(withAnswers(without, { missedRmd: true }, personId)), what).toEqual(shown(without));
    }
  });
});

describe("an IRA paid directly into an employer's plan (sch1-G12)", () => {
  it("names the statement on Finish for an IRA's code G, on a single and a joint return, and not otherwise", () => {
    const single = golden("rollover-code-g-ira-to-plan");
    expect(toAdd(single)).toContainEqual(ROLLOVER);
    // A plan's code G is a rollover out of a plan, and an IRA's code 7 isn't a rollover.
    const plan = structuredClone(single);
    plan.slips.find((slip) => slip.type === "RIRA")!.type = "R";
    expect(toAdd(withAnswers(plan, { hasIraDistribution: false, hasPension: true }))).not.toContainEqual(ROLLOVER);
    const index = single.slips.findIndex((slip) => slip.type === "RIRA");
    expect(toAdd(withBoxes(single, { "7A": "7", "2A": "15000" }, index))).not.toContainEqual(ROLLOVER);
    // Filing jointly, one statement for the return, whichever spouse's IRA it was: his here, on both sides.
    const joint = golden("retirees-joint");
    expect([toAdd(joint, "p1"), toAdd(joint, "p2")].map((forms) => forms.filter((each) => each.form === ROLLOVER.form).length)).toEqual([1, 1]);
    // 2025 names it too, reading box 7.
    expect(toAdd(in2025(single), "p1", rules2025)).toContainEqual(ROLLOVER);
  });
});

describe("a scholarship over the tuition (sch1-G15)", () => {
  it("asks a person whose Forms 1098-T show more in box 5 than in box 1, and no one else", () => {
    const scholarship = golden("scholarship-over-tuition-refused");
    const index = scholarship.slips.findIndex((slip) => slip.type === "F1098T");
    expect(asked(scholarship)).toContain("scholarshipTaxable");
    expect(asked(withBoxes(scholarship, { 5: "4000" }, index))).not.toContain("scholarshipTaxable");
    // The totals of every Form 1098-T, as Pub. 970's Worksheet 1-1 adds them up.
    const second = withSlip(scholarship, { id: "p1-t1098-1", person: "p1", type: "F1098T", issuer: "Hill University", boxes: { 1: "6000" } });
    expect(asked(second)).not.toContain("scholarshipTaxable");
    // 2025 shares it.
    expect(asked(in2025(scholarship), "p1", rules2025)).toContain("scholarshipTaxable");
  });

  it("asks in words that cover a student not working toward a degree, as its help and its refusal do, in 2025 and 2026", () => {
    for (const year of [rules2026, rules2025]) {
      const question = year.questions.get("scholarshipTaxable")!;
      expect(question.ask, `${year.year}`).toBe("Some of the scholarships or grants on your Forms 1098-T are taxable: they paid for room, board or other costs that aren't tuition and course-related expenses, or you weren't working toward a degree");
      expect(question.help).toContain("and so is all of it if you weren't working toward a degree: then answer Yes. Leave out any part a Form W-2 already counts in box 1.");
    }
  });

  it("refuses a Yes in the person's own words or the spouse's, and a No leaves the lines as they were", () => {
    const scholarship = golden("scholarship-over-tuition-refused");
    expect(unhandled(scholarship)).toEqual([SCHOLARSHIP]);
    const no = withAnswers(scholarship, { scholarshipTaxable: false });
    expect(unhandled(no)).toEqual([]);
    expect(value(no, "F1040.1a")).toBe("32000");
    // Filing jointly, the spouse's 1098-T and answer are refused on the return in the spouse's words.
    const joint = withAnswers(
      withSlip(golden("retirees-joint"), { id: "p2-t1098-0", person: "p2", type: "F1098T", issuer: "Valley College", boxes: { 1: "1000", 5: "3000" } }),
      { scholarshipTaxable: true },
      "p2",
    );
    expect(unhandled(joint, "p1")).toEqual([SCHOLARSHIP_SPOUSE]);
    expect(asked(joint, "p1")).not.toContain("scholarshipTaxable");
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const scholarship = golden("scholarship-over-tuition-refused");
    const index = scholarship.slips.findIndex((slip) => slip.type === "F1098T");
    for (const [what, input] of [
      ["box 5 equal to box 1", withBoxes(scholarship, { 5: "4000" }, index)],
      ["no Form 1098-T", { ...scholarship, slips: scholarship.slips.filter((slip) => slip.type !== "F1098T") }],
    ] as const) {
      const without = withAnswers(input, { scholarshipTaxable: false });
      expect(shown(withAnswers(without, { scholarshipTaxable: true })), what).toEqual(shown(without));
    }
  });
});

describe("a qualified rollover from a 529 plan to a Roth IRA (tax check SUG-9911, G3)", () => {
  it("counts it with the Roth contributions, says which rollovers qualify, and says the income limit doesn't reduce it, in 2025 and 2026", () => {
    const count = (text: string, words: string) => text.split(words).length - 1;
    for (const year of [rules2026, rules2025]) {
      const has = year.questions.get("hasRothContribution")!.help ?? "";
      expect(has, `${year.year} hasRothContribution`).toContain("Not a rollover or a conversion, except a qualified rollover from a 529 plan to a Roth IRA, which counts here");
      expect(has).toContain("a direct transfer from a 529 account open more than 15 years into its beneficiary's own Roth IRA, of money other than the last 5 years' contributions and their earnings, within the yearly IRA limit and a $35,000 lifetime limit");
      expect(year.params.get("qtpRothLifetimeLimit")?.value?.toString()).toBe("35000");
      expect(year.questions.get("rothContribution")!.help, `${year.year} rothContribution`).toContain("Box 10 also holds a qualified rollover from a 529 plan to a Roth IRA: include it.");
      // The phase-out refusal, in its 4 forms, each in the person's and the spouse's words.
      const own = year.lines.get("US.ownIraScope")!.text;
      const spouse = year.lines.get("US.spouseIraScope")!.text;
      expect(count(own, "If your Roth IRA contributions include a qualified rollover from a 529 plan to a Roth IRA (box 10 of the Roth IRA's Form 5498), this income limit doesn't reduce that part"), `${year.year} own`).toBe(4);
      expect(count(spouse, "If your spouse's Roth IRA contributions include a qualified rollover from a 529 plan to a Roth IRA (box 10 of the Roth IRA's Form 5498), this income limit doesn't reduce that part"), `${year.year} spouse`).toBe(4);
    }
  });
});

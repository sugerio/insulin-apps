import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { byHandAmount } from "../../src/app/shared/engine/by-hand.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet, type CompiledRules, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { readChain } from "../../scripts/rules-source.ts";
import { goldenInput } from "../support/golden.ts";

// New Jersey's Schedule NJ-COJ for a full-year resident whose wages another state taxed, the hook through which a state's
// credit reads another state's tax, and the New Jersey–Pennsylvania agreement (rules/us/2026/states/nj/coj.yaml; Build
// SUG-12312, figures SUG-13783 §4 to §6 and §11). The golden cases (us-2026 nj-coj-*) hold the figures' lines to the cent;
// these tests hold what each rule changes, each failing without it.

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
const w2 = (id: string, boxes: Record<string, string>, issuer = "Hudson Ledger Co."): InputSlip => ({ id, person: "p1", type: "W2", issuer, boxes });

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

describe("New Jersey's Schedule NJ-COJ (2026)", () => {
  it("takes the lesser of the limit and the other state's tax: the limit binds, and doesn't", () => {
    // Pair A: New Jersey allows $3,549 of New York's $4,273 (line 8 under box 9a).
    const binds = golden("nj-coj-pair-ny-commuter");
    expect([line(binds, "NJCOJ.8B"), line(binds, "NJCOJ.9a"), line(binds, "NJ1040.44")]).toEqual(["3549", "4273", "3549"]);
    // $3,000,000 of New York wages: New York's 9.65% is under New Jersey's 10.75%, so the credit is New York's tax.
    const free = golden("nj-coj-ny-limit-not-binding");
    expect([line(free, "NJCOJ.8B"), line(free, "NJCOJ.9a"), line(free, "NJ1040.44"), line(free, "NJ1040.45")]).toEqual(["289466", "288728", "288728", "738"]);
    // Line 3 to seven decimals, half up: 90,000 / 90,200 = 0.99778270…, and 10,000 / 2,560,000 = 0.00390625 exactly, an
    // eighth decimal 5, rounds up to 0.0039063 (half even would give 0.0039062).
    expect(line(binds, "NJCOJ.3")).toBe("0.9977827");
    // On Delaware's lines, whose nonresident return Taxi doesn't prepare, so line 1 is the entry (New York's Form IT-203,
    // which Taxi prepares from SUG-12313, would give its own line 31).
    const free2 = golden("nj-coj-ny-limit-not-binding");
    const tie = changed("nj-coj-ny-limit-not-binding", {
      answers: { p1: { njCojIncome: "10000" } },
      slips: free2.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, ...(slip.boxes["1"] ? { "1": "2560000", "5": "2560000" } : {}), "16": "2560000", ...(slip.boxes["15"] === "NY" ? { "15": "DE" } : {}) } })),
    });
    expect([line(tie, "NJCOJ.2"), line(tie, "NJCOJ.3")]).toEqual(["2560000", "0.0039063"]);
  });

  it("chooses the property tax deduction or the credit by Worksheet I, from the tax after the credit in each column", () => {
    // Worksheet H alone would take the deduction ($277 saved, over $50); after the credit the deduction saves $1, so the
    // $50 credit (line 56) and column B.
    const input = golden("nj-coj-pair-ny-commuter");
    expect(line(input, "NJWSH.7")).toBe("277");
    expect([line(input, "NJWSI.4"), line(input, "NJ1040.41"), line(input, "NJ1040.56"), line(input, "NJ1040.44")]).toEqual(["1", "0", "50", "3549"]);
    // The joint case's deduction saves $151 after the credit: column A, line 41 and line 44 from it.
    const joint = golden("nj-coj-ny-limit-binds-joint");
    expect([line(joint, "NJWSI.4"), line(joint, "NJ1040.41"), line(joint, "NJ1040.44"), line(joint, "NJ1040.56")]).toEqual(["151", "9000", "1512", "0"]);
  });

  it("asks the other state's tax and income where Taxi doesn't prepare its return, and waits for them: never a 0 assumed", () => {
    const input = golden("nj-coj-de-asked");
    expect(person(input).questions.filter((id) => id.startsWith("njCoj") || id === "njTelecommuteNJ").sort()).toEqual(["njCojIncome", "njCojOtherIncome", "njCojTax", "njTelecommuteNJ"]);
    const unanswered = changed("nj-coj-de-asked", { answers: { p1: { njCojTax: null } } });
    expect(person(unanswered).missing.map((each) => each.question)).toContain("njCojTax");
    expect([line(unanswered, "NJCOJ.9a"), line(unanswered, "NJ1040.44"), line(unanswered, "NJ1040.79")]).toEqual([null, null, null]);
    // Box 9a's help keeps the instructions' exception ([I-26] p.34; the tax check SUG-13872 F3).
    expect(rules.questions.get("njCojTax")!.help).toContain("If that state doesn't require you to file a return, enter the tax withheld for it instead.");
    // Without another state's wages nothing is asked.
    const home = changed("nj-coj-de-asked", { slips: [w2("p1-w2-0", { "1": "70000", "2": "7000", "15": "NJ", "16": "70000", "17": "0" })] });
    expect(person(home).questions.filter((id) => id.startsWith("njCoj") || id === "njTelecommuteNJ")).toEqual([]);
    expect(line(home, "NJ1040.44")).toBe("0");
  });

  it("counts the same wages on a W-2's two state lines once, and refuses a W-2 whose one state line isn't New Jersey's", () => {
    const input = golden("nj-coj-pair-ny-commuter");
    expect([line(input, "F1040.1a"), line(input, "NJ1040.15")]).toEqual(["90000", "90000"]);
    // The same W-2 with its New York line only: New York's box 16 isn't New Jersey's State wages (R-NR3).
    const nyOnly = changed("nj-coj-pair-ny-commuter", { slips: input.slips.filter((slip) => slip.id !== "p1-w2-1") });
    expect(person(nyOnly).unhandled.some((text) => text.startsWith("A W-2 doesn't show New Jersey's state wages (box 16)"))).toBe(true);
    expect(line(nyOnly, "NJ1040.79")).toBeNull();
    // Two W-2s of one employer, each with its federal boxes, are two W-2s.
    const two = changed("nj-coj-de-asked", {
      slips: [w2("a", { "1": "30000", "15": "NJ", "16": "30000" }, "Brandywine Mills"), w2("b", { "1": "40000", "15": "NJ", "16": "40000" }, "Brandywine Mills")],
    });
    expect(line(two, "NJ1040.15")).toBe("70000");
  });

  it("counts every New Jersey line of a W-2, and refuses one whose second New Jersey line has no box 16 (SUG-14069 F4)", () => {
    // Line 15 is the total of State wages from box 16 ([I-26] p.9): a W-2 with two New Jersey lines (two New Jersey
    // employer account numbers) counts both, as the NJ-1040's withholding (line 55) does.
    const input = golden("nj-w2-two-nj-lines");
    expect([line(input, "NJ1040.15"), line(input, "NJ1040.55"), line(input, "NJ1040.79")]).toEqual(["60000", "1500", "269"]);
    expect(person(input).unhandled).toEqual([]);
    // The second New Jersey line without box 16 doesn't show its State wages: refused, as a first line without it is.
    const second = golden("nj-w2-second-nj-line-no-box16-refused");
    expect(blockers(second).some((text) => text.startsWith("A W-2 doesn't show New Jersey's state wages (box 16)"))).toBe(true);
    expect(line(second, "NJ1040.79")).toBeNull();
  });

  it("taxes a resident's Pennsylvania compensation with no credit, and names Pennsylvania's refund on Finish", () => {
    const input = golden("nj-coj-pa-wages-reciprocity");
    expect([line(input, "NJ1040.15"), line(input, "NJCOJ.states"), line(input, "NJ1040.44"), line(input, "NJ1040.79")]).toEqual(["60000", "0", "0", "1769"]);
    expect(person(input).questions).not.toContain("njCojTax");
    expect(person(input).unhandled).toEqual([]);
    expect(notesOf(rules, new Evaluation(rules, input), "p1", "finish").join("\n")).toContain("To get back Pennsylvania tax withheld on them (box 17), you file Pennsylvania's Form PA-40");
  });

  it("is one schedule for spouses with wages in the same state, and refuses two states", () => {
    const joint = golden("nj-coj-ny-limit-binds-joint");
    const both = changed("nj-coj-ny-limit-binds-joint", { slips: joint.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip)) });
    expect(line(both, "NJCOJ.states")).toBe("1");
    const two = changed("nj-coj-pair-ny-commuter", { add: [w2("p1-w2-2", { "1": "5000", "15": "DE", "16": "5000", "17": "200" }, "Brandywine Mills")] });
    const reason = "Your forms show wages for more than one other state: New Jersey's credit then takes a Schedule NJ-COJ for each (with the Multiple Jurisdictions code on the NJ-1040, line 44), which Taxi doesn't prepare";
    expect(person(two).unhandled).toContain(reason);
    expect(blockers(two)).toContain(reason);
    expect(line(two, "NJ1040.79")).toBeNull();
  });

  it("refuses, and stops the printing: other income the other state taxed, Yonkers on other wages, and a W-2 that names no state", () => {
    const more = changed("nj-coj-de-asked", { answers: { p1: { njCojIncome: "71000" } } });
    expect(blockers(more)).toContain("Another state taxed more of your income than your wages there: Taxi works out Schedule NJ-COJ only for wages another state taxed");
    const pair = golden("nj-coj-pair-ny-commuter");
    const yonkers = (wages: string) => changed("nj-coj-pair-ny-commuter", { slips: pair.slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, "18": wages, "19": "300", "20": "YONKERS" } } : slip)) });
    const differs = "Taxi can't establish that New York and Yonkers taxed the same wages, so it can't tell whether their taxes share one Schedule NJ-COJ or take one each, and it doesn't prepare your New Jersey return";
    expect(blockers(yonkers("50000"))).toContain(differs);
    // The same wages taxed by both: New Jersey's schedule would take them, but New York's Form IT-203 refuses a W-2 that
    // names Yonkers (the Yonkers nonresident earnings tax, Form Y-203), and says so alone.
    expect(person(yonkers("90000")).unhandled).toEqual(["A Form W-2 names Yonkers (box 20): the Yonkers nonresident earnings tax (Form Y-203) goes on Form IT-203, line 53, with the Yonkers tax withheld from a nonresident's wages, and Taxi doesn't prepare it"]);
    const unnamed = changed("nj-coj-de-asked", { slips: [w2("p1-w2-0", { "1": "70000", "2": "7000", "16": "70000", "17": "500" }, "Brandywine Mills")] });
    expect(blockers(unnamed).some((text) => text.startsWith("A form shows wages or state tax withheld for no state named"))).toBe(true);
    expect(line(unnamed, "NJ1040.79")).toBeNull();
  });

  it("asks whether the other state taxed income other than wages, refuses a Yes, and waits for a blank (R-COJ3)", () => {
    const other = "You answered that the other state taxed income other than wages: Taxi works out Schedule NJ-COJ only for wages another state taxed, so it doesn't prepare your New Jersey return";
    const input = golden("nj-coj-de-asked");
    expect(person(input).questions).toContain("njCojOtherIncome");
    expect(person(input).unhandled).toEqual([]);
    // A Yes refuses, whether the income entered for line 1 is under the W-2's box 16 or equal to it: an exclusion there
    // may offset the other income, so the amounts alone don't show it.
    for (const income of ["60000", "70000"]) {
      const yes = changed("nj-coj-de-asked", { answers: { p1: { njCojOtherIncome: "yes", njCojIncome: income } } });
      expect(blockers(yes)).toContain(other);
      expect(line(yes, "NJ1040.79")).toBeNull();
    }
    // No goes on, to the golden case's credit.
    expect(line(changed("nj-coj-de-asked", { answers: { p1: { njCojOtherIncome: "no" } } }), "NJ1040.44")).toBe("2343");
    // A blank waits: it is never taken as No.
    const blank = changed("nj-coj-de-asked", { answers: { p1: { njCojOtherIncome: null } } });
    expect(person(blank).missing.map((each) => each.question)).toContain("njCojOtherIncome");
    expect([line(blank, "NJ1040.79"), line(blank, "NJ1040.80")]).toEqual([null, null]);
    expect(blockers(blank)).not.toContain(other);
    // The amount check stays, in its own words.
    expect(blockers(changed("nj-coj-de-asked", { answers: { p1: { njCojIncome: "71000" } } }))).toContain(
      "Another state taxed more of your income than your wages there: Taxi works out Schedule NJ-COJ only for wages another state taxed",
    );
    // On a joint NJ-1040 it covers the spouse's income too: a Yes for the spouse's refuses, and the spouse isn't asked apart.
    expect(blockers(changed("nj-coj-ny-limit-binds-joint", { answers: { p1: { njCojOtherIncome: "yes" } } }))).toContain(other);
    expect(person(golden("nj-coj-ny-limit-binds-joint"), "p2").questions).not.toContain("njCojOtherIncome");
    // Without a Schedule NJ-COJ it isn't asked.
    expect(person(golden("nj-coj-pa-wages-reciprocity")).questions).not.toContain("njCojOtherIncome");
    expect(person(golden("nj-single")).questions).not.toContain("njCojOtherIncome");
  });

  it("refuses a local tax in box 19 whose box 20 names a place other than New York City or Yonkers, as when it names none", () => {
    // Box 20 holds the locality's name as printed (slips.yaml otherNames): Philadelphia's wage tax, on a Pennsylvania
    // W-2 or a New Jersey one.
    const local = "A W-2 shows local income tax (box 19) without naming New York City or Yonkers as the place (box 20)";
    const named = (boxes: Record<string, string>) => {
      const input = golden("nj-coj-local-tax-refused");
      return changed("nj-coj-local-tax-refused", { slips: input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, ...boxes } })) });
    };
    for (const input of [named({ "20": "PHILADELPHIA" }), named({ "15": "NJ", "20": "PHILADELPHIA" })]) {
      expect(blockers(input).some((text) => text.startsWith(local))).toBe(true);
      expect(line(input, "NJ1040.79")).toBeNull();
    }
    expect(blockers(named({ "15": "NJ", "19": "0", "20": "PHILADELPHIA" })).some((text) => text.startsWith(local))).toBe(false);
  });

  it("counts a spouse's wages on a W-2 with another state's line and New Jersey's once, as line 15 does, as their own income for line 28b", () => {
    // nj-one-spouse-62: Gus, 62 or older, with $2,500 of wages on a W-2 with a Pennsylvania line and a New Jersey line
    // (line 15 takes the New Jersey line's), so his own income on line 27, which caps line 28b, has them once.
    const nj = changed("nj-one-spouse-62", { add: [w2("p1-w2-nj", { "1": "2500", "15": "NJ", "16": "2500" }, "Keystone Freight")] });
    const pair = changed("nj-one-spouse-62", {
      add: [w2("p1-w2-pa", { "1": "2500", "15": "PA", "16": "2500" }, "Keystone Freight"), w2("p1-w2-nj", { "15": "NJ", "16": "2500" }, "Keystone Freight")],
    });
    expect(line(pair, "NJWSD.8")).toBe("2500");
    expect([line(pair, "NJ.own27"), line(pair, "NJ1040.28b"), line(pair, "NJ1040.29")]).toEqual([line(nj, "NJ.own27"), line(nj, "NJ1040.28b"), line(nj, "NJ1040.29")]);
    expect(person(pair).unhandled).toEqual(person(nj).unhandled);
    // The same $2,500 on a W-2 of two New Jersey lines ($1,500 and $1,000) counts both, as line 15 does (SUG-14069 F4).
    const split = changed("nj-one-spouse-62", {
      add: [w2("p1-w2-nj", { "1": "2500", "15": "NJ", "16": "1500" }, "Keystone Freight"), w2("p1-w2-nj2", { "15": "NJ", "16": "1000" }, "Keystone Freight")],
    });
    expect([line(split, "NJ.own27"), line(split, "NJ1040.28b"), line(split, "NJ1040.29")]).toEqual([line(nj, "NJ.own27"), line(nj, "NJ1040.28b"), line(nj, "NJ1040.29")]);
  });

  it("prints Schedule NJ-COJ with the NJ-1040, line 3 as the form's percentage and column A only with the property tax benefit", () => {
    const filled = (input: EngineInput) => {
      const forms = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1", { joint: input.family.filingStatus === "joint" }));
      return Object.fromEntries(forms.filter((form) => form.form.id === "NJCOJ" || form.form.id === "NJ1040").map((form) => [form.form.id, Object.fromEntries(form.amounts.map((each) => [each.key, Number(each.value.toString())]))]));
    };
    const pair = filled(golden("nj-coj-pair-ny-commuter"));
    expect(pair.NJ1040!["44"]).toBe(3549);
    expect([pair.NJCOJ!["1"], pair.NJCOJ!["3"], pair.NJCOJ!["5A"], pair.NJCOJ!["7A"], pair.NJCOJ!["8A"], pair.NJCOJ!["9B"]]).toEqual([90000, 99.77827, 4320, 3280, 3273, 3549]);
    const asked = filled(golden("nj-coj-de-asked"));
    expect([asked.NJCOJ!["4A"], asked.NJCOJ!["7A"], asked.NJCOJ!["4B"], asked.NJCOJ!["9a"]]).toEqual([undefined, undefined, 70000, 3250]);
    // Without another state's wages there's no schedule.
    expect(filled(golden("nj-coj-pa-wages-reciprocity")).NJCOJ).toBeUndefined();
    // Written as the form asks, the PDF as Finish's list: whole dollars (its boxes have no cents), and line 3 the percentage
    // with all five of its decimals, 100.00000 for a ratio of 1 (the e2e of SUG-13929, T01 8b and E09).
    const written = (name: string) => {
      const input = golden(name);
      const form = fillForms(rules, new Evaluation(rules, input), "p1", personalFacts(input, "p1", { joint: input.family.filingStatus === "joint" })).find((each) => each.form.id === "NJCOJ")!;
      return Object.fromEntries(form.amounts.map((each) => [each.key, byHandAmount(form.form, form.language, each)]));
    };
    const pairWritten = written("nj-coj-pair-ny-commuter");
    expect([pairWritten["1"], pairWritten["3"], pairWritten["9a"], pairWritten["9B"]]).toEqual(["90,000", "99.77827", "4,273", "3,549"]);
    expect(written("nj-coj-ny-limit-not-binding")["3"]).toBe("100.00000");
    // The other state's return is kept, not enclosed; the jurisdiction's code is written by hand.
    expect(formsToAdd(rules, new Evaluation(rules, golden("nj-coj-de-asked")), "p1").map((each) => each.form)).toContain("A copy of the other state's return Schedule NJ-COJ credits, kept with your records");
  });
});

describe("the hook through which a state's credit reads another state's tax (rules.ts StateReturn.creditHook)", () => {
  const load = (change: (rules: CompiledRules) => CompiledRules) => loadRuleSet(change(structuredClone(compiled)));
  /** The year's rules with Delaware preparing a nonresident's return and naming its hook (PITRES.33, its tax after credits). */
  const withDelaware = (de: Partial<NonNullable<CompiledRules["states"]>[string]> = {}, more: (rules: CompiledRules) => CompiledRules = (rules) => rules) =>
    load((rules) => more({ ...rules, states: { ...rules.states, DE: { ...rules.states!.DE!, kinds: ["resident", "nonresident"], creditTax: "PITRES.33", creditIncome: "PITRES.23", ...de } } }));

  it("reads the line the other state names, on the person's return there, and then asks nothing", () => {
    const set = withDelaware();
    // The entries aren't answered: with the other state's return, none is asked or missing.
    const input = changed("nj-coj-de-asked", { answers: { p1: { njCojIncome: null, njCojTax: null } } });
    expect(person(input, "p1", set).missing.map((each) => each.question).filter((id) => id.startsWith("njCoj"))).toEqual([]);
    const evaluation = new Evaluation(set, input);
    expect(evaluation.stateReturns("p1").map((each) => `${each.code} ${each.kind}`)).toEqual(["DE nonresident", "NJ resident"]);
    const tax = evaluation.line("p1", "PITRES.33").value;
    expect(tax).not.toBeNull();
    expect(evaluation.line("p1", "NJCOJ.9a").value!.toString()).toBe(tax!.roundTo(0, "HALF_UP").toString());
    expect(evaluation.answersRead("p1", "NJCOJ.9a").map((each) => each.question)).not.toContain("njCojTax");
    expect(evaluation.answersRead("p1", "NJCOJ.taxedIncome").map((each) => each.question)).not.toContain("njCojIncome");
    // Without its return there (no nonresident kind), the entries are asked again.
    expect(person(input, "p1", withDelaware({ kinds: ["resident"] })).missing.map((each) => each.question)).toEqual(expect.arrayContaining(["njCojIncome", "njCojTax"]));
  });

  it("asks both entries when Taxi refuses the other state's return, as when it doesn't prepare it", () => {
    const set = withDelaware({}, (rules) => ({
      ...rules,
      lines: { ...rules.lines, "PITRES.33": { ...rules.lines["PITRES.33"]!, formula: 'if(line.DESCOPE.return == 0, unsupported("A test refusal"), 0)', state: "DE" } },
    }));
    const input = golden("nj-coj-de-asked");
    expect(line(input, "NJCOJ.9a", "p1", set)).toBe("3250");
    expect(new Evaluation(set, input).answersRead("p1", "NJCOJ.9a").map((each) => each.question)).toContain("njCojTax");
    // The refused return's income line is still worked out, but a refused return gives neither: the income is the entry's.
    expect(new Evaluation(set, input).line("p1", "PITRES.23").value).not.toBeNull();
    expect(line(input, "NJCOJ.taxedIncome", "p1", set)).toBe("70000");
    expect(new Evaluation(set, input).answersRead("p1", "NJCOJ.taxedIncome").map((each) => each.question)).toContain("njCojIncome");
  });

  it("refuses two returns whose credits read each other's tax, naming both states", () => {
    const set = withDelaware({}, (rules) => ({
      ...rules,
      states: { ...rules.states, NJ: { ...rules.states!.NJ!, creditTax: "NJ1040.54", creditIncome: "NJ1040.29" } },
      lines: { ...rules.lines, "PITRES.33": { ...rules.lines["PITRES.33"]!, formula: 'otherStateTax("NJ", 0) + line.DESCOPE.return', state: "DE" } },
    }));
    const input = golden("nj-coj-de-asked");
    expect(line(input, "NJ1040.44", "p1", set)).toBeNull();
    expect(person(input, "p1", set).unhandled).toContain(
      "Your Delaware return and your New Jersey return each credit the tax of the other, so each waits on the other: Taxi doesn't work out which comes first, and doesn't prepare them",
    );
    // Both returns are refused, whichever is worked out first: neither credit falls back to the entries.
    for (const first of ["NJ1040.44", "PITRES.33"]) {
      const evaluation = new Evaluation(set, input);
      evaluation.line("p1", first);
      expect([evaluation.line("p1", "NJ1040.44").value, evaluation.line("p1", "PITRES.33").value]).toEqual([null, null]);
    }
  });

  it("is checked when the rules load: both lines named, lines of the return, and never a refund or a balance", () => {
    const ca = compiled.states!.CA!;
    const withCa = (fields: Record<string, unknown>) => () => load((rules) => ({ ...rules, states: { ...rules.states, CA: { ...rules.states!.CA!, ...fields } } }));
    expect(withCa({ creditTax: "F540.64", creditIncome: "F540.17" })).not.toThrow();
    expect(withCa({ creditTax: "F540.64" })).toThrow("states.CA: Name its creditTax and its creditIncome together");
    expect(withCa({ creditTax: "CA.typo", creditIncome: "F540.17" })).toThrow("states.CA: No line CA.typo");
    expect(withCa({ creditTax: ca.balance.refund, creditIncome: "F540.17" })).toThrow(`states.CA: ${ca.balance.refund} is or reads ${ca.balance.refund}, a refund, a balance or an outcome`);
    expect(withCa({ creditTax: "ST.ownWages", creditIncome: "F540.17" })).toThrow("not a shared state line");
    expect(withCa({ creditTax: "F540.17", creditIncome: "F540.17" })).toThrow("states.CA: F540.17 doesn't read the state's refusals");
    // The compiler checks they are lines of the state's own folder: not another state's, nor the federal return's.
    const chain = readChain("us-2026");
    const file = chain.at(-1)!.files.find((each) => (each.data as { states?: Record<string, unknown> }).states?.NJ !== undefined)!;
    const states = (file.data as { states: Record<string, Record<string, unknown>> }).states;
    states.NJ = { ...states.NJ, creditTax: "F1040.24", creditIncome: "NJ1040.29" };
    expect(() => compileRules(chain, () => "test")).toThrow("F1040.24 isn't a line of states/nj/: its creditTax and creditIncome name lines of its own return");
    // Only a state's own lines read another state's tax.
    expect(() => load((rules) => ({ ...rules, lines: { ...rules.lines, "F1040.1z": { ...rules.lines["F1040.1z"]!, formula: 'otherStateTax("NY", 0)' } } }))).toThrow(
      "otherStateTax: only a line of a state's folder reads it, for its own state's credit",
    );
  }, 60_000);
});

describe("Finish for a New Jersey resident with wages another state taxed", () => {
  it("names the other state's nonresident return, and says the NJ-1040 credits its tax on Schedule NJ-COJ", () => {
    // Delaware's, which Taxi doesn't prepare. New York's Form IT-203, which it does (SUG-12313), is a return of its own
    // instead (test/engine/new-york-nonresident.test.ts).
    const toAdd = formsToAdd(rules, new Evaluation(rules, golden("nj-coj-de-asked")), "p1");
    const de = toAdd.find((each) => each.form === "Delaware's nonresident return")!;
    expect(de.why).toContain("Your New Jersey return includes these wages, with its credit for tax paid to Delaware on Schedule NJ-COJ");
  });

  it("claims no credit on Finish where Schedule NJ-COJ doesn't apply: under New Jersey's filing threshold", () => {
    // $8,000 of Delaware wages and $1,000 of interest: New Jersey's $10,000 threshold isn't passed, so no schedule.
    const input = changed("nj-coj-de-asked", { slips: [w2("a", { "1": "8000", "2": "800", "15": "DE", "16": "8000", "17": "300" })], add: [] });
    const under = { ...input, slips: [...input.slips, ...golden("nj-coj-de-asked").slips.filter((slip) => slip.type === "INT")] };
    expect(line(under, "NJCOJ.applies")).toBe("0");
    const de = formsToAdd(rules, new Evaluation(rules, under), "p1").find((each) => each.form === "Delaware's nonresident return")!;
    expect(de.why).toContain("Your New Jersey return includes these wages, with its credit for tax paid to Delaware on Schedule NJ-COJ if one applies");
  });
});

describe("what Schedule NJ-COJ's first build refuses about the Forms W-2 (SUG-13783 §3.1, §11)", () => {
  const blocked = (input: EngineInput, start: string) => blockers(input).some((text) => text.startsWith(start));

  it("refuses a W-2 of two state lines neither New Jersey's, which doesn't say which box 16 New Jersey taxes", () => {
    const input = changed("nj-coj-pair-ny-commuter", {
      slips: [w2("a", { "1": "90000", "2": "9000", "15": "NY", "16": "90000", "17": "4400" }), w2("b", { "15": "PA", "16": "85000", "17": "0" })],
    });
    expect(blocked(input, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
    expect(line(input, "NJ1040.79")).toBeNull();
  });

  it("refuses a W-2 whose only state line is another state's, whose box 16 isn't New Jersey's State wages, a spouse's too", () => {
    // The tax check SUG-13872 F1: New York's box 16 leaves out a 403(b) New Jersey taxes, and holds only New York's share
    // of wages it allocates; Pennsylvania's has the 401(k) deferrals New Jersey doesn't tax. A W-2 with New Jersey's line
    // beside the other state's is taken (nj-coj-pair-ny-commuter).
    const only = (code: string) => changed("nj-coj-de-asked", { slips: [w2("a", { "1": "70000", "2": "7000", "15": code, "16": "70000", "17": "2500" }, "Brandywine Mills")] });
    for (const code of ["NY", "PA", "DE"]) {
      expect(blocked(only(code), "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
      expect(line(only(code), "NJ1040.79")).toBeNull();
    }
    expect(blocked(golden("nj-coj-pair-ny-commuter"), "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(false);
    // The spouse's W-2 on a joint NJ-1040, its one line Pennsylvania's instead of New Jersey's.
    const joint = golden("nj-coj-ny-limit-binds-joint");
    const pa = (slip: InputSlip): InputSlip => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "PA", "17": "0" } } : slip);
    const spouse = changed("nj-coj-ny-limit-binds-joint", { slips: joint.slips.map(pa) });
    expect(blocked(spouse, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
    expect(blocked(joint, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(false);
    // Another state's box 16 with box 1 0 (all of it deferred, say) still isn't New Jersey's State wages.
    expect(blocked(changed("nj-coj-de-asked", { slips: [w2("a", { "1": "0", "15": "NY", "16": "70000", "17": "2500" }, "Brandywine Mills")] }), "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
  });

  it("takes a W-2 of no wages beside the New Jersey W-2, such as the extra one for more than four box 12 codes, as main does", () => {
    // The extra W-2 repeats the employer and carries only box 12 (General Instructions for Forms W-2 and W-3, Multiple
    // forms): no wages, so line 15 is the New Jersey W-2's alone. Nor is a W-2 of zeros on another state's line refused.
    const base = golden("nj-coj-de-asked");
    const home = changed("nj-coj-de-asked", { slips: [w2("a", { "1": "70000", "2": "7000", "15": "NJ", "16": "70000", "17": "0" }, "Brandywine Mills")], add: base.slips.filter((slip) => slip.type === "INT") });
    for (const extra of [w2("x", { "12AA": "3000" }, "Brandywine Mills"), w2("z", { "1": "0", "15": "PA", "16": "0", "17": "0" }, "Keystone Freight")]) {
      const input = { ...home, slips: [...home.slips, extra] };
      expect(blockers(input)).toEqual(blockers(home));
      expect([line(input, "NJ1040.15"), line(input, "NJ1040.79")]).toEqual([line(home, "NJ1040.15"), line(home, "NJ1040.79")]);
      expect(line(input, "NJ1040.79")).not.toBeNull();
    }
  });

  it("refuses a W-2 with no state line, whose wages line 15 would leave out", () => {
    const input = changed("nj-coj-de-asked", { slips: [w2("a", { "1": "70000", "2": "7000" }, "Brandywine Mills")] });
    expect(line(input, "NJSCOPE.w2Lines")).toBeNull();
    expect(blocked(input, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
    expect(line(input, "NJ1040.79")).toBeNull();
  });

  it("refuses state tax withheld for a state with no income tax, and takes Pennsylvania's and DC's, whose refunds Finish names", () => {
    // Each on a W-2 that also has New Jersey's line, which shows its State wages (one without it is refused, R-NR3).
    const withheld = (code: string) =>
      changed("nj-coj-de-asked", {
        slips: [w2("a", { "1": "70000", "2": "7000", "15": code, "16": "70000", "17": "500" }, "Brandywine Mills"), w2("b", { "15": "NJ", "16": "70000", "17": "0" }, "Brandywine Mills")],
      });
    const reason = "A W-2 shows state income tax withheld (box 17) for a state that doesn't tax your wages there";
    expect(blocked(withheld("TX"), reason)).toBe(true);
    expect(line(withheld("TX"), "NJ1040.79")).toBeNull();
    for (const [code, refund] of [["PA", "Form PA-40"], ["DC", "Form D-40B"]] as const) {
      expect(blocked(withheld(code), reason)).toBe(false);
      expect(person(withheld(code)).unhandled).toEqual([]);
      expect([line(withheld(code), "NJ1040.15"), line(withheld(code), "NJ1040.44")]).toEqual(["70000", "0"]);
      expect(notesOf(rules, new Evaluation(rules, withheld(code)), "p1", "finish").join("\n")).toContain(refund);
    }
    // The tax of Schedule NJ-COJ's own state is box 9a's, not refused here; a spouse's on a joint return is.
    expect(line(golden("nj-coj-de-asked"), "NJSCOPE.cojOtherTax")).toBe("0");
    const joint = golden("nj-coj-ny-limit-binds-joint");
    const spouse = changed("nj-coj-ny-limit-binds-joint", { slips: joint.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "TX", "17": "100" } } : slip)) });
    expect(blocked(spouse, reason)).toBe(true);
  });

  it("refuses a W-2 whose New Jersey line has no state wages (box 16), and takes a box 16 of 0 as the W-2's", () => {
    const pair = golden("nj-coj-pair-ny-commuter");
    const noWages = changed("nj-coj-pair-ny-commuter", { slips: pair.slips.map((slip) => (slip.id === "p1-w2-1" ? { ...slip, boxes: { "15": "NJ", "17": "2000" } } : slip)) });
    expect(blocked(noWages, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
    // Box 16 entered as 0 is the W-2's state wages, and nothing else is refused.
    const zero = changed("nj-coj-de-asked", { slips: [w2("a", { "1": "70000", "2": "7000", "15": "NJ", "16": "0" }, "Brandywine Mills")] });
    expect(blocked(zero, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(false);
  });

  it("refuses a W-2 that names New Jersey with wages in box 1 and box 16 left blank, a spouse's on a joint return too", () => {
    // Taxi Lead's check on SUG-12312 (card ff5778f2): with box 16 left blank, nj-high-income's NJ-1040 took none of the
    // $520,000 on line 15, and gave no refusal.
    const noBox16 = (slip: InputSlip): InputSlip => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "16")) });
    const single = golden("nj-high-income");
    const blank = changed("nj-high-income", { slips: single.slips.map((slip) => (slip.type === "W2" ? noBox16(slip) : slip)) });
    expect(blocked(blank, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
    expect(line(blank, "NJ1040.79")).toBeNull();
    // Only the spouse's W-2, on a joint NJ-1040.
    const joint = golden("nj-joint-children");
    const spouse = changed("nj-joint-children", { slips: joint.slips.map((slip) => (slip.type === "W2" && slip.person === "p2" ? noBox16(slip) : slip)) });
    expect(blocked(spouse, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(true);
    expect(line(spouse, "NJ1040.80")).toBeNull();
    expect(blocked(joint, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(false);
  });

  it("refuses another state's tax withheld with no wages for it", () => {
    const input = changed("nj-coj-de-asked", {
      slips: [w2("a", { "1": "70000", "2": "7000", "15": "NJ", "16": "70000" }, "Brandywine Mills"), w2("b", { "15": "DE", "17": "3100" }, "Brandywine Mills")],
    });
    expect(line(input, "NJCOJ.states")).toBe("1");
    expect(blocked(input, "A W-2 shows another state's income tax withheld (box 17) with no wages for that state (box 16)")).toBe(true);
  });

  it("joins a W-2's second state line to its own W-2 whatever the order of the slips", () => {
    const pair = golden("nj-coj-pair-ny-commuter");
    const [ny, nj, int] = pair.slips as [InputSlip, InputSlip, InputSlip];
    const other = w2("other", { "1": "1000", "15": "NJ", "16": "1000" }, "Garden State Diner");
    // Another employer's W-2 between them, or the New Jersey line first: each W-2's wages count once, and the New York
    // line's W-2 is the one with the New Jersey line, not one with no New Jersey line (R-NR3).
    for (const slips of [[ny, other, nj, int], [nj, ny, other, int], [other, nj, ny, int]]) {
      const input = changed("nj-coj-pair-ny-commuter", { slips });
      expect(line(input, "NJ1040.15")).toBe("91000");
      expect(blocked(input, "A W-2 doesn't show New Jersey's state wages (box 16)")).toBe(false);
    }
  });

  it("gives one answer in every order of one employer's slips, refusing a W-2 that may be left without a New Jersey line (SUG-14150 F5)", () => {
    // The slips read from one file share their time and get random ids, so they reach the engine in any order.
    const orders = <T,>(items: T[]): T[][] => (items.length <= 1 ? [items] : items.flatMap((item, at) => orders([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest])));
    const reason = "A W-2 doesn't show New Jersey's state wages (box 16)";
    // One employer's two W-2s, one with two New Jersey lines and one with a New York line only: the second New Jersey
    // line's W-2 can't be told, and the New York W-2's wages may be left out of line 15, so it is refused.
    const same = golden("nj-w2-same-issuer-ny-only-refused");
    for (const slips of orders(same.slips)) {
      const input = changed("nj-w2-same-issuer-ny-only-refused", { slips });
      expect(blocked(input, reason)).toBe(true);
      expect(line(input, "NJ1040.79")).toBeNull();
    }
    // The employer's extra W-2 with box 12 only beside its New York and New Jersey W-2: the W-2 that shows wages has the
    // second line, in every order.
    const pair = golden("nj-coj-pair-ny-commuter");
    const [ny, nj, int] = pair.slips as [InputSlip, InputSlip, InputSlip];
    const extra = w2("x", { "12AA": "3000" }, ny.issuer);
    for (const slips of orders([ny, nj, extra])) {
      const input = changed("nj-coj-pair-ny-commuter", { slips: [...slips, int] });
      expect(blockers(input)).toEqual(blockers(pair));
      expect([line(input, "NJ1040.15"), line(input, "NJ1040.44")]).toEqual(["90000", "3549"]);
    }
    // The same with the New Jersey line first and the New York line second. New York's Form IT-203 (SUG-12313) refuses a
    // New York line without the federal boxes (Figures SUG-12306 §4), so Schedule NJ-COJ reads the case's two entries:
    // New Jersey's return is as before.
    const njFirst = { ...ny, boxes: { ...ny.boxes, "15": "NJ", "16": "90000", "17": "0" } };
    const nySecond = { ...nj, boxes: { "15": "NY", "16": "90000", "17": "4400" } };
    const newYorkLine = "A Form W-2 shows New York on a line without its federal boxes";
    for (const slips of orders([njFirst, nySecond, extra])) {
      const input = changed("nj-coj-pair-ny-commuter", { slips: [...slips, int] });
      expect(blockers(input).filter((text) => text.startsWith(newYorkLine))).toHaveLength(1);
      expect(blockers(input).filter((text) => !text.startsWith(newYorkLine))).toEqual(blockers(pair));
      expect([line(input, "NJ1040.15"), line(input, "NJ1040.44")]).toEqual(["90000", "3549"]);
    }
  });

  it("counts a W-2 whose Social Security or Medicare wages (box 3 or 5) aren't 0 as showing wages, such as a 403(b)'s (the tax check SUG-14231 L6)", () => {
    const orders = <T,>(items: T[]): T[][] => (items.length <= 1 ? [items] : items.flatMap((item, at) => orders([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest])));
    const reason = "A W-2 doesn't show New Jersey's state wages (box 16)";
    const pair = golden("nj-coj-pair-ny-commuter");
    const int = pair.slips.find((slip) => slip.type === "INT")!;
    // New York's tax and income for the W-2 below, so that nothing but R-NR3 stands in the way.
    const ny = { p1: { njCojIncome: "20000", njCojTax: "900" } };
    // One employer's wage W-2 with a New York line only, and its W-2 whose pay all went to a 403(b) (box 1 0, boxes 3 and
    // 5 $5,000, box 12 E), which New Jersey taxes, with a New York line of 0 and a second line, New Jersey's. That W-2
    // shows wages, unlike the extra W-2 for box 12 codes (General Instructions for Forms W-2 and W-3, Multiple forms), so
    // the New Jersey line may be either W-2's, and the wage W-2 may have none.
    const wages = w2("a", { "1": "20000", "2": "2000", "3": "20000", "5": "20000", "15": "NY", "16": "20000", "17": "900" });
    const deferred = w2("b", { "1": "0", "3": "5000", "5": "5000", "12E": "5000", "15": "NY", "16": "0", "17": "0" });
    const njLine = w2("c", { "15": "NJ", "16": "5000", "17": "0" });
    for (const slips of orders([wages, deferred, njLine])) {
      const input = changed("nj-coj-pair-ny-commuter", { answers: ny, slips: [...slips, int] });
      expect(blocked(input, `${reason}, or Taxi can't tell which of one employer's W-2s a second state line is on`)).toBe(true);
      expect(line(input, "NJ1040.79")).toBeNull();
    }
    // The same with a New Jersey line on the wage W-2 too is refused as well: Taxi can't tell the two apart until the
    // reading keeps each W-2's lines together (SUG-14150's way (b)), and refusing errs on the safe side.
    const wagesNj = w2("d", { "15": "NJ", "16": "20000", "17": "0" });
    for (const slips of orders([wages, wagesNj, deferred, njLine])) {
      expect(blocked(changed("nj-coj-pair-ny-commuter", { answers: ny, slips: [...slips, int] }), reason)).toBe(true);
    }
    // Beside the employer's extra W-2 for box 12 codes instead, the 403(b) W-2 is the one that shows wages, and holds the
    // New Jersey line in every order.
    const extra = w2("x", { "12AA": "3000" });
    for (const slips of orders([deferred, extra, njLine])) {
      const input = changed("nj-coj-pair-ny-commuter", { add: slips.map((slip) => ({ ...slip, issuer: "Palisade Schools" })) });
      expect(blockers(input)).toEqual(blockers(pair));
      expect(line(input, "NJ1040.15")).toBe("95000");
    }
    // Such a W-2 alone, another employer's beside the pair's, with a New York line of 0 or no state line: its $5,000 is
    // pay New Jersey taxes that no New Jersey line shows, so it is refused. With its New Jersey line, line 15 counts it.
    const school = (boxes: Record<string, string>) => w2("z", { "1": "0", "3": "5000", "5": "5000", "12E": "5000", ...boxes }, "Palisade Schools");
    // Box 5 alone too: Medicare wages, where a government employee outside Social Security has box 3 0.
    for (const lone of [school({ "15": "NY", "16": "0", "17": "0" }), school({}), school({ "3": "0", "15": "NY", "16": "0", "17": "0" })]) {
      const input = changed("nj-coj-pair-ny-commuter", { add: [lone] });
      expect(blocked(input, reason)).toBe(true);
      expect(line(input, "NJ1040.79")).toBeNull();
    }
    const counted = changed("nj-coj-pair-ny-commuter", { add: [school({ "15": "NJ", "16": "5000", "17": "0" })] });
    expect(blockers(counted)).toEqual(blockers(pair));
    expect(line(counted, "NJ1040.15")).toBe("95000");
  });

  it("refuses Yonkers tax whose wages (box 18) aren't the New York wages, box 18 left blank included", () => {
    const pair = golden("nj-coj-pair-ny-commuter");
    const yonkers = (boxes: Record<string, string>) => changed("nj-coj-pair-ny-commuter", { slips: pair.slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip)) });
    expect(blocked(yonkers({ "19": "300", "20": "YONKERS" }), "Taxi can't establish that New York and Yonkers taxed the same wages")).toBe(true);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Delaware's 2026 resident return (rules/us/2026/states/de/, SUG-12300, from SUG-11026's figures): what its golden cases
// don't show. Each of Delaware's own refusals (R-DE1 to R-DE4, R-DE6, R-DE7, and the interims R-DE8 and R-DE9 that stand
// for the status questions still waiting for approval) is said once a return and stops the printing; the interims don't
// fire just outside their conditions; the tax table holds on every row; a couple filing jointly federally is compared
// with Filing Status 4 where Taxi can divide their amounts, and not where it can't (N7); its questions are asked only where
// they change the return; its forms are named by the Delaware Division of Revenue while they aren't out; and its notes are
// said where they apply.

const rules = rulesFor("us", 2026)!;
const delaware = rules.states.find((state) => state.code === "DE")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case with each W-2's wages (boxes 1, 3, 5 and 16) set, by person. */
function withWages(name: string, wages: Record<string, string>): EngineInput {
  const input = golden(name);
  return {
    ...input,
    slips: input.slips.map((slip) =>
      slip.type === "W2" && wages[slip.person] !== undefined
        ? { ...slip, boxes: { ...slip.boxes, "1": wages[slip.person]!, "3": wages[slip.person]!, "5": wages[slip.person]!, "16": wages[slip.person]! } }
        : slip,
    ),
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

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
const lineOf = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

/** 30 Del. C. 1102(a)(14) on an amount, exactly, in ten-thousandths of a dollar. */
function statute(amount: number): bigint {
  const rows: [number, number][] = [[2000, 0], [5000, 220], [10000, 390], [20000, 480], [25000, 520], [60000, 555], [Infinity, 660]];
  let tax = 0n;
  let floor = 0;
  for (const [top, rate] of rows) {
    if (amount <= floor) break;
    tax += BigInt(Math.min(amount, top) - floor) * BigInt(rate);
    floor = top;
  }
  return tax;
}
/** In whole dollars, 50 cents up: ten-thousandths to dollars. */
const dollars = (tenThousandths: bigint) => (tenThousandths + 5000n) / 10000n;

describe("Delaware's 2026 return (Form PIT-RES)", () => {
  it("is prepared beside the federal return for a Delaware resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("de-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Delaware", "150", "0"],
    ]);
    expect(evaluation.line("p1", "DER.net").value?.toString()).toBe("150");
    const maryland = golden("de-single");
    maryland.people = maryland.people.map((each) => ({ ...each, province: "MD" }));
    const elsewhere = new Evaluation(rules, maryland).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).not.toContain("Delaware");
    expect(elsewhere.questions.filter((id) => /^de[A-Z0-9]/.test(id))).toEqual([]);
  });

  it("takes the tax from the 2026 table on every row below $60,000, each the rates at the row's middle, and from the schedule from $60,000", () => {
    // Every row of the table from $2,000 (rows of $50: "At least / But less than"), at its first and last dollar, and the
    // rows below $2,000 at $0 (Figures §5: all 1,162 rows of TY26_taxtable.pdf follow this rule).
    const incomes: number[] = [0, 999, 1999];
    for (let row = 2000; row < 60000; row += 50) incomes.push(row, row + 49);
    incomes.push(60000, 60001, 75000, 125000, 1000000);
    const input = golden("de-single");
    const failures: string[] = [];
    for (const taxable of incomes) {
      const wages = String(taxable + 3250 + (taxable === 0 ? 0 : 0));
      const each = withWages("de-single", { p1: wages });
      // de-single's $120 of interest: none, so line 23 is the wages less the $3,250.
      each.slips = each.slips.filter((slip) => slip.type !== "INT");
      each.answers = { ...each.answers, p1: { ...each.answers.p1, hasInterest: false } };
      const evaluation = new Evaluation(rules, each);
      const line23 = evaluation.line("p1", "PITRES.23").value?.toString();
      const line24 = evaluation.line("p1", "PITRES.24").value?.toString();
      const expected = taxable < 2000 ? 0n : taxable < 60000 ? dollars(statute(2000 + 50 * Math.floor((taxable - 2000) / 50) + 25)) : dollars(statute(taxable));
      if (line23 !== String(taxable) || line24 !== expected.toString()) failures.push(`${taxable}: line 23 ${line23}, line 24 ${line24}, the table ${expected}`);
    }
    expect(input.people).toHaveLength(1);
    expect(failures).toEqual([]);
    // The table's two ends (Figures §5): $59,999 is $2,942, and $60,000 takes the schedule, $2,943.50 rounded to $2,944.
    expect(lineOf(golden("de-tax-table-top"), "PITRES.24")).toBe("2942");
    expect(lineOf(golden("de-tax-schedule-60000"), "PITRES.24")).toBe("2944");
  }, 600_000);

  const refusals: [string, () => EngineInput, string, Answers, string][] = [
    ["R-DE1", () => golden("de-joint-children"), "deOtherAdditions", { deOtherAdditions: true }, "Delaware adds an amount to your income that Taxi doesn't work out"],
    ["R-DE2", () => golden("de-joint-children"), "deOtherSubtractions", { deOtherSubtractions: true }, "Delaware subtracts an amount from your income that Taxi doesn't work out"],
    ["R-DE3", () => golden("de-joint-children"), "deOtherCredits", { deOtherCredits: true }, "the volunteer firefighter credit (Form PIT-RES, line 29)"],
  ];
  for (const [id, base, question, yes, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint federal return, once, and stops the printing`, () => {
        const before = base();
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], ...yes } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(unhandled(input, "p2").filter((reason) => reason.includes(words))).toEqual([]);
        expect(blockers(input).p1).toContain(reasons[0]);
        // No comparison is made: the joint return's lines before the refusal stay, and its balance isn't worked out.
        expect(lineOf(input, "DER.compared")).toBe("0");
        expect(lineOf(input, "PITRES.1")).toBe("120000");
        for (const line of ["PITRES.33", "PITRES.46", "PITRES.47"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("refuses an earned income tax credit with Schedule 3-A's credits given back (R-DE4), and the 37%-bracket limit when itemizing (R-DE6)", () => {
    const benefit = golden("de-public-benefit-refused");
    expect(unhandled(benefit)).toEqual([expect.stringContaining("Your federal return gives back refundable credits on Schedule 3-A")]);
    expect(blockers(benefit).p1).toContain(unhandled(benefit)[0]);
    expect(lineOf(benefit, "PITRES.34")).toBeNull();
    expect(lineOf(benefit, "PITRES.32")).toBe("330");
    const itemizer = golden("de-itemized-salt-capped");
    expect(lineOf(itemizer, "DER.itemizes")).toBe("1");
    expect(lineOf(itemizer, "ITEMW.8")).toBe("0");
    expect(unhandled(itemizer)).toEqual([]);
    // $1,000,000 of wages: federal taxable income in the 37% bracket, so the itemized deductions are reduced (ITEMW.8).
    const top = withWages("de-itemized-salt-capped", { p1: "1000000" });
    const reason = "Your federal itemized deductions are reduced in the 37% bracket, and Delaware hasn't said yet how its Schedule A (Form PIT-RSA) takes that reduction for 2026: Taxi doesn't prepare this Delaware return yet";
    expect(new Evaluation(rules, top).line("p1", "ITEMW.8").value!.gt(0)).toBe(true);
    expect(unhandled(top)).toEqual([reason]);
    expect(blockers(top).p1).toContain(reason);
    expect(lineOf(top, "PITRES.13")).toBeNull();
    expect(lineOf(top, "PITRES.12")).toBe(lineOf(top, "PITRES.1"));
  });

  it("refuses a pension exclusion at 60 or over until the domicile question is approved (the interim R-DE8), but not at 59 or without a pension or retirement income", () => {
    const reason =
      "Since August 2026, Delaware's pension exclusion at 60 or older needs 3 years of Delaware domicile (30 Del. C. 1106(b)(3)f.4, Senate Bill 219), and Taxi doesn't ask about it yet, so it doesn't prepare this Delaware return when someone 60 or older has a pension or retirement income";
    const sixty = golden("de-born-january-1-1967");
    expect(unhandled(sixty)).toEqual([reason]);
    expect(blockers(sixty).p1).toContain(reason);
    expect(lineOf(sixty, "PITRES.6")).toBeNull();
    expect(lineOf(sixty, "PITRES.1")).toBe("15000");
    // Born on January 2, 1967: 59 at the end of 2026 (the federal meaning of age, 1101), so the $2,000 exclusion under 60.
    const fiftyNine = golden("de-born-january-2-1967");
    expect(unhandled(fiftyNine)).toEqual([]);
    expect(lineOf(fiftyNine, "PITRES.6")).toBe("2000");
    // 60 or over with wages only: no pension or retirement income, so no refusal, and the $110 senior credit.
    const worker = golden("de-single");
    worker.people = worker.people.map((each) => ({ ...each, birthDate: "1964-05-05" }));
    worker.slips = worker.slips.filter((slip) => slip.type !== "INT");
    worker.answers = { ...worker.answers, p1: { ...worker.answers.p1, hasInterest: false } };
    expect(unhandled(worker)).toEqual([]);
    expect(lineOf(worker, "PITRES.6")).toBe("0");
    expect(lineOf(worker, "PITRES.27b")).toBe("110");
    // A spouse 60 or over with a pension refuses the joint return once, on the person preparing's.
    const couple = golden("de-retirees-joint");
    expect(unhandled(couple)).toEqual([reason]);
    expect(unhandled(couple, "p2")).toEqual([]);
    expect(blockers(couple).p1).toContain(reason);
  });

  it("refuses the line 11 exclusion under 60 until the disability question is approved (the interim R-DE9), but not at $2,500 of earned income or a line 10 of $10,001", () => {
    const reason =
      "Delaware excludes $2,000 for someone totally and permanently disabled with little earned income (Form PIT-RES, line 11), and Taxi doesn't ask about disability yet, so it doesn't prepare this Delaware return when that exclusion could apply";
    const disabled = golden("de-disabled-exclusion");
    expect(unhandled(disabled)).toEqual([reason]);
    expect(blockers(disabled).p1).toContain(reason);
    expect(lineOf(disabled, "PITRES.11")).toBeNull();
    expect(lineOf(disabled, "PITRES.10")).toBe("9000");
    expect(lineOf(disabled, "US.ownEarned")).toBe("2000");
    // Earned income of $2,500, and a line 10 of $10,001: the exclusion can't apply, so no refusal.
    const earned = withWages("de-low-income-credit", { p1: "2500" });
    expect(lineOf(earned, "US.ownEarned")).toBe("2500");
    expect(unhandled(earned)).toEqual([]);
    const interest = (amount: string) => {
      const input = golden("de-disabled-exclusion");
      return { ...input, slips: input.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "1": amount } } : slip)) };
    };
    expect(lineOf(interest("8001"), "PITRES.10")).toBe("10001");
    expect(unhandled(interest("8001"))).toEqual([]);
    expect(lineOf(interest("8000"), "PITRES.10")).toBe("10000");
    expect(unhandled(interest("8000"))).toEqual([reason]);
  });

  it("refuses a joint-account amount outside the person's own interest, dividends and gains", () => {
    const input = golden("de-joint-account", { p1: { deJointAccountIncome: "999999" } });
    expect(unhandled(input).join("\n")).toContain("The part of your interest, dividends and capital gains from accounts you hold jointly");
    expect(lineOf(input, "PITRES.24")).toBeNull();
    const spouse = golden("de-joint-account", { p2: { hasInterest: true, deJointAccount: true, deJointAccountIncome: "999999" } });
    spouse.slips = [...spouse.slips, { id: "p2-int-9", person: "p2", type: "INT", issuer: "Joint Bank", boxes: { "1": "100" } }];
    expect(unhandled(spouse).join("\n")).toContain("The part of your spouse's interest, dividends and capital gains");
    expect(unhandled(spouse, "p2")).toEqual([]);
  });

  it("refuses what every state's return refuses, in Delaware's words", () => {
    const partYear = golden("de-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual([
      "You didn't live in Delaware all of 2026: you file Form PIT-NON (or Form PIT-RES as a part-year resident), which Taxi doesn't prepare",
    ]);
    expect(blockers(partYear).p1).toContain(unhandled(partYear)[0]);
    const otherState = golden("de-single");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "PA" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (Form PIT-RES, line 28) on your Delaware return",
    );
    const twoStates = golden("de-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "PA" } : each));
    expect(unhandled(twoStates).join("\n")).toContain("One of you lived in another state on December 31");
  });

  it("compares a joint federal couple's Filing Status 4 only where Taxi can divide their amounts (N7), and says so", () => {
    const compared = new Evaluation(rules, golden("de-joint-children"));
    expect(compared.line("p1", "DER.compared").value?.toString()).toBe("1");
    expect(compared.line("p1", "DER.notComparedJointly").value?.toString()).toBe("0");
    // Interest Taxi holds on the joint return only (the federal Form 1040 line 2b more than the spouses' own): N7.
    const input = golden("de-joint-children");
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "DEF.unattributed").value?.toString()).toBe("0");
    const n7 = new Evaluation(rules, golden("de-joint-account-capital-limit"));
    expect(n7.line("p1", "DER.notCompared").value?.toString()).toBe("1");
    expect(n7.line("p1", "DER.notComparedCapital").value?.toString()).toBe("1");
    expect(n7.line("p1", "DER.notComparedJointly").value?.toString()).toBe("0");
    const notes = (each: EngineInput) => {
      const ev = new Evaluation(rules, each);
      const line = (id: string) => ev.line("p1", id).value;
      return stateToDo(delaware, stateJoint(delaware, each.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    expect(notes(golden("de-joint-account-capital-limit"))).toContain("your capital losses are limited for the two of you together");
    expect(notes(golden("de-joint-children"))).toContain("prepared the combined separate return");
    expect(notes(golden("de-joint-one-earner"))).toContain("prepared the joint return");
    expect(notes(golden("de-joint-itemized-note"))).toContain("a combined separate return that itemizes isn't worked out");
    expect(notes(golden("de-joint-student-loan-limited"))).toContain("Taxi divided it in proportion to the interest each of you paid");
    expect(notes(golden("de-joint-capital-losses"))).toContain("This is Taxi's rule, not Delaware's.");
    expect(notes(golden("de-joint-care-equal"))).toContain("Your taxable incomes are equal");
    expect(notes(golden("de-single"))).not.toContain("Filing Status 4");
  });

  it("doesn't compare Filing Status 4 when an amount of federal AGI isn't on a spouse's own lines (N7), and says why", () => {
    // Ohio's couple with a pension from a nonqualified plan on a W-2 (Schedule 1, line 8t), moved to Delaware, both under 60.
    const { input: ohio } = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/oh-joint-nqdc-spouse-qualifying.json"), "utf8")) as { input: EngineInput };
    const input: EngineInput = {
      ...ohio,
      people: ohio.people.map((person) => ({ ...person, province: "DE", birthDate: person.id === "p1" ? "1975-01-15" : "1976-06-20" })),
      slips: ohio.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, "15": "DE" } })),
      answers: Object.fromEntries(Object.entries(ohio.answers).map(([id, given]) => [id, Object.fromEntries(Object.entries(given).filter(([key]) => !/^oh[A-Z0-9]/.test(key)))])),
    };
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "DEF.unattributed").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DER.notCompared").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DER.notComparedJointly").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DER.combined").value?.toString()).toBe("0");
    expect(evaluation.line("p1", "DER.status").value?.toString()).toBe("2");
    const line = (id: string) => evaluation.line("p1", id).value;
    const notes = stateToDo(delaware, stateJoint(delaware, true, line), line).slice(1).join("\n");
    expect(notes).toContain("Taxi couldn't divide an amount on your federal return between you");
  });

  it("refuses the line 11 exclusion in a column under 60 when Filing Status 4 is compared (the interim R-DE9), though the joint return has none", () => {
    // The spouse has $5,000 of interest and no wages: Column A's earned income is 0 and its line 10 $5,000.
    const input = golden("de-joint-children", { p2: { hasWages: false, hasInterest: true, deJointAccount: false } });
    input.slips = [...input.slips.filter((slip) => !(slip.person === "p2" && slip.type === "W2")), { id: "p2-int-0", person: "p2", type: "INT", issuer: "First Bank", boxes: { "1": "5000" } }];
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.result().people.flatMap((person) => person.missing.map((each) => `${person.personId} ${each.question}`))).toEqual([]);
    expect(evaluation.line("p1", "DER.disabledAsked").value?.toString()).toBe("0");
    expect(evaluation.line("p2", "DEC.disabledAsked").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DEF.columnsDisabled").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DER.compared").value?.toString()).toBe("0");
    expect(unhandled(input)).toEqual([expect.stringContaining("Delaware excludes $2,000 for someone totally and permanently disabled")]);
    expect(unhandled(input, "p2")).toEqual([]);
    expect(evaluation.line("p1", "PITRES.10").value?.toString()).toBe("95000");
  });

  it("splits the dependants' $110s for the best net balance, putting some in Column A when Column B's tax can't take them all", () => {
    // The person preparing earns $9,000 and the spouse $90,000, with three children: Column B's tax ($96 on $5,750) is
    // less than its own $110, so each child's $110 is worth more in Column A.
    const input = withWages("de-joint-children", { p1: "9000", p2: "90000" });
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "DER.combined").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DEF.k").value?.toString()).toBe("3");
    expect(evaluation.line("p2", "DE.exemptions").value?.toString()).toBe("4");
    expect(evaluation.line("p1", "DE.exemptions").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "DER.fs4Net").value!.gte(evaluation.line("p1", "DEF.netB0").value!)).toBe(true);
  });

  it("gives Filing Status 4's earned income tax credit to one column only, the one with the greater line 33, and files the balance it was compared on", () => {
    // $20,000 and $15,000 of wages with three children: a federal earned income credit, and Filing Status 4 compared.
    const input = withWages("de-joint-children", { p1: "20000", p2: "15000" });
    const benefit = { publicBenefitEligible: "yes", publicBenefitEligibleJoint: "yes", wantsPublicBenefit: "yes" };
    input.answers = { ...input.answers, p1: { ...input.answers.p1, ...benefit }, p2: { ...input.answers.p2, ...benefit } };
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.result().people.flatMap((person) => person.missing.map((each) => each.question))).toEqual([]);
    const line = (id: string, who = "p1") => evaluation.line(who, id).value!;
    expect(line("DE.eic").gt(0)).toBe(true);
    expect(line("DER.compared").toString()).toBe("1");
    const columns = ["p1", "p2"].filter((who) => line("DEC.eic", who).gt(0));
    expect(columns).toHaveLength(1);
    const [taker, other] = columns[0] === "p1" ? ["p1", "p2"] : ["p2", "p1"];
    expect(line("DEC.33", taker).gte(line("DEC.33", other!))).toBe(true);
    const net = line("DEC.42").add(line("DEC.42", "p2")).sub(line("DEC.41")).sub(line("DEC.41", "p2"));
    expect(net.toString()).toBe(line("DEF.best").toString());
    if (line("DER.combined").toString() === "1") expect(line("PITRES.47").sub(line("PITRES.46")).toString()).toBe(line("DER.fs4Net").toString());
  });

  it("puts each spouse's other states' bond interest, U.S. obligation interest and ABLE contributions in their own column", () => {
    const input = golden("de-joint-children", { p2: { deAble: "6000" } });
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "DER.combined").value?.toString()).toBe("1");
    expect(evaluation.line("p2", "DEC.able").value?.toString()).toBe("5000");
    expect(evaluation.line("p2", "DE.able").value?.toString()).toBe("5000");
    expect(evaluation.line("p1", "DE.able").value?.toString()).toBe("0");
    const bonds = golden("de-joint-children", { p2: { hasInterest: true, deOtherStateInterest: "300" } });
    bonds.slips = [...bonds.slips, { id: "p2-int-0", person: "p2", type: "INT", issuer: "City Bonds", boxes: { "1": "200", "3": "150", "8": "300" } }];
    const both = new Evaluation(rules, bonds);
    expect(both.line("p2", "DEC.2").value?.toString()).toBe("300");
    expect(both.line("p2", "DEC.5").value?.toString()).toBe("150");
    expect(both.line("p1", "DEC.2").value?.toString()).toBe("0");
  });

  it("has both separate returns of a couple in Taxi take the method that costs the two of them less, the standard deduction here", () => {
    const input = golden("de-separate");
    const evaluation = new Evaluation(rules, input);
    const sum = (id: string) => evaluation.line("p1", id).value!.add(evaluation.line("p2", id).value!);
    expect(sum("DES.netStandard").gte(sum("DES.netItemized"))).toBe(true);
    expect(lineOf(input, "DES.itemize")).toBe("0");
    expect(lineOf(input, "DER.itemizes")).toBe("0");
    expect(lineOf(input, "DER.itemizes", "p2")).toBe("0");
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("de-single"));
    expect(single).toEqual(expect.arrayContaining(["de529", "deAble", "deEstimatedPayments", "deExtensionPayment", "deOtherAdditions", "deOtherSubtractions", "deOtherCredits"]));
    for (const id of ["deMilitaryPension", "deJointAccount", "deJointAccountIncome", "deSpouseItemizes", "deSpouseNoIncome", "deLocalIncomeTax", "deUnionDues"]) {
      expect(single, id).not.toContain(id);
    }
    expect(asked(golden("de-pension-under-60"))).toContain("deMilitaryPension");
    expect(asked(golden("de-joint-account"))).toEqual(expect.arrayContaining(["deJointAccount", "deJointAccountIncome"]));
    expect(asked(golden("de-joint-children"))).not.toContain("deJointAccount");
    expect(asked(golden("de-separate-spouse-not-in-taxi"))).toEqual(expect.arrayContaining(["deSpouseItemizes", "deSpouseNoIncome"]));
    expect(asked(golden("de-itemized-not-federal"))).toEqual(expect.arrayContaining(["deLocalIncomeTax", "deUnionDues"]));
    for (const id of ["deDomicile3Years", "deDisabled", "deVolunteerFirefighter"]) expect(rules.questions.has(id), id).toBe(false);
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's, South Carolina's and Virginia's help does", () => {
    expect(rules.questions.get("deOtherStateInterest")!.help).toContain(
      "nor bonds of Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands, which aren't a state's",
    );
  });

  it("names its forms by the Delaware Division of Revenue while they aren't out, PIT-RSA when it itemizes and PIT-RSS with the EITC or withholding, and draws none", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Delaware Division of Revenue");
    expect(agency(golden("de-dependent-student"))).toEqual({
      agency: "Delaware Division of Revenue",
      forms: ["Form PIT-RES, Delaware Individual Resident Income Tax Return", "Schedule PIT-RSS, Delaware Resident Schedules"],
    });
    expect(agency(golden("de-itemized-medical"))!.forms).toEqual([
      "Form PIT-RES, Delaware Individual Resident Income Tax Return",
      "Schedule PIT-RSA, Delaware Resident Itemized Deductions",
      "Schedule PIT-RSS, Delaware Resident Schedules",
    ]);
    expect(agency(golden("de-joint-children"), "p2")).toBeUndefined();
    expect([...rules.forms.keys()].filter((id) => /^(PITRES|PITRSA|PITRSS)/.test(id))).toEqual([]);
  });

  it("says its notes where they apply: the Wilmington wage tax, an ITIN, the separate spouse's filing amount, the penalty over $800", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(delaware, stateJoint(delaware, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    expect(notes(golden("de-single"))).toContain("the City Wage Tax");
    expect(notes(golden("de-single"))).not.toContain("ITIN");
    expect(notes(golden("de-itin"))).toContain("If you have an ITIN instead of a Social Security number");
    expect(notes(golden("de-separate-spouse-not-in-taxi"))).toContain("together more than $15,449");
    expect(notes(golden("de-single"))).not.toContain("$15,449");
    expect(notes(golden("de-separate"))).toContain("Form PIT-UND");
    expect(notes(golden("de-single"))).not.toContain("Form PIT-UND");
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(delaware, stateJoint(delaware, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("de-single"))[0]).toBe(delaware.toDo.alone);
    expect(toDo(golden("de-joint-children"))[0]).toBe(delaware.toDo.joint);
    for (const text of [delaware.toDo.alone, delaware.toDo.joint, delaware.mail, delaware.finish, delaware.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(delaware.mail).toContain("by April 30, 2027");
    expect(delaware.mail).toContain("PO Box 508, Wilmington, DE 19899-0508");
    expect(delaware.mail).toContain("PO Box 8710, Wilmington, DE 19899-8710");
    expect(delaware.mail).toContain("PO Box 8711, Wilmington, DE 19899-8711");
    expect(delaware.mail).toContain("October 15, 2027");
    expect(delaware.mail).toContain("separate envelopes");
    expect(delaware.mail).not.toContain("April 15");
  });

  it("says when Delaware doesn't require the return, by the statute's amount or the instructions' table, whichever is stricter", () => {
    const line = (name: string, id: string) => lineOf(golden(name), id);
    expect(line("de-filing-threshold-at", "DER.required")).toBe("0");
    expect(line("de-filing-threshold-over", "DER.required")).toBe("1");
    expect(line("de-filing-threshold-over", "DER.tableRequired")).toBe("0");
    expect(line("de-filing-threshold-dependant", "DER.required")).toBe("1");
    expect(line("de-filing-threshold-dependant", "DER.threshold")).toBe("5250");
    expect(line("de-separate-low-income", "DER.required")).toBe("1");
    expect(line("de-married-hoh", "DER.statuteThreshold")).toBe("9378");
    const threshold = new Evaluation(rules, golden("de-filing-threshold-at"));
    expect(notesOf(rules, threshold, "p1", "finish").join("\n")).toContain("Delaware");
  });
});

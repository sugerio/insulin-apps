import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput, goldenNames } from "../support/golden.ts";
import { listedOf } from "../support/state-list.ts";

// Delaware's 2026 resident return (rules/us/2026/states/de/, SUG-12300, from SUG-11026's figures): what its golden cases
// don't show. Each of Delaware's own refusals (R-DE1 to R-DE7) is said once a return and stops the printing; the status
// questions Chengjun Yuan approved (card 89fa6a0a: the 3-year domicile, a disability under 60 and the volunteer
// firefighter credit) are asked only where their lines use them, and not just outside; the tax table holds on every row; a couple filing jointly federally is compared
// with Filing Status 4 where Taxi can divide their amounts, and not where it can't (N7); its questions are asked only where
// they change the return; its forms are named by the Delaware Division of Revenue while they aren't out; and its notes are
// said where they apply.

const rules = rulesFor("us", 2026)!;
const delaware = rules.states.find((state) => state.code === "DE")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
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
    ["R-DE3", () => golden("de-joint-children"), "deOtherCredits", { deOtherCredits: true }, "Taxi works out Delaware's personal, child care, volunteer firefighter and earned income tax credits only"],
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

  it("asks the 3 years of domicile of someone 60 or over with a pension or retirement income, refuses a No (R-DE5), and works out the exclusion with a Yes", () => {
    // Whose answer refuses the joint return, each said once: the person preparing's, the spouse's, or both.
    const reason =
      "You're 60 or older and haven't been a Delaware resident for 3 years, as Delaware's pension exclusion counts it: since August 2026, the exclusion at 60 or older needs 3 years in which you were legally domiciled in Delaware, which counts the years you were a Delaware resident (30 Del. C. 1106(b)(3)f.4, Senate Bill 219), and the Division of Revenue hasn't said yet how it counts them on 2026 returns, so Taxi doesn't prepare this Delaware return yet";
    const spouseReason =
      "Your spouse is 60 or older and hasn't been a Delaware resident for 3 years, as Delaware's pension exclusion counts it: since August 2026, the exclusion at 60 or older needs 3 years in which they were legally domiciled in Delaware, which counts the years they were a Delaware resident (30 Del. C. 1106(b)(3)f.4, Senate Bill 219), and the Division of Revenue hasn't said yet how it counts them on 2026 returns, so Taxi doesn't prepare this Delaware return yet";
    // As SB 219 counts domicile (1106(b)(3)f.4.B): the years of a Delaware resident individual under 1103 (the tax check,
    // SUG-12950 F1), not only a permanent home.
    const question = rules.questions.get("deDomicile3Years")!;
    expect(question.ask).toBe("You have been a Delaware resident for at least 3 years, as Delaware's pension exclusion counts it");
    expect(question.help).toContain("you kept a place to live in Delaware and spent more than 183 days in total of the year here");
    expect(question.help).toContain("in foreign countries for at least 495 full days");
    expect(question.help).not.toContain("Your domicile is your permanent home");
    // In the statute's terms (the tax check at eaa4a150, SUG-13084 L1): "for at least 3 years", not three calendar years;
    // the 495 days abroad take time out of 1103(1)'s test only; and 1103(1)'s exception names the United States' agencies.
    expect(question.help).toContain("needs you to have been legally domiciled in Delaware for at least 3 years (30 Del. C. 1106(b)(3)f.4");
    expect(question.help).toContain("doesn't count under that first test if");
    expect(question.help).toContain("employees of the United States, its agencies or instrumentalities, members of the Armed Forces included");
    const sixty = golden("de-born-january-1-1967");
    expect(asked(sixty)).toContain("deDomicile3Years");
    expect(unhandled(sixty)).toEqual([]);
    expect(lineOf(sixty, "PITRES.6")).toBe("12500");
    // No answer yet: the question has no default, so the return waits for it.
    const unanswered = golden("de-born-january-1-1967");
    delete unanswered.answers.p1!.deDomicile3Years;
    expect(new Evaluation(rules, unanswered).result().people[0]!.missing.map((each) => each.question)).toContain("deDomicile3Years");
    const no = golden("de-born-january-1-1967", { p1: { deDomicile3Years: false } });
    expect(unhandled(no)).toEqual([reason]);
    expect(blockers(no).p1).toContain(reason);
    for (const line of ["PITRES.6", "DEPEN.1", "DEPEN.2", "PITRES.47"]) expect(lineOf(no, line), line).toBeNull();
    expect(lineOf(no, "PITRES.1")).toBe("15000");
    // Born on January 2, 1967: 59 at the end of 2026 (the federal meaning of age, 1101), so the $2,000 exclusion under 60,
    // and no question.
    const fiftyNine = golden("de-born-january-2-1967");
    expect(asked(fiftyNine)).not.toContain("deDomicile3Years");
    expect(lineOf(fiftyNine, "PITRES.6")).toBe("2000");
    // 60 or over with wages only: no pension or retirement income, so no question, and the $110 senior credit.
    const worker = golden("de-single");
    worker.people = worker.people.map((each) => ({ ...each, birthDate: "1964-05-05" }));
    worker.slips = worker.slips.filter((slip) => slip.type !== "INT");
    worker.answers = { ...worker.answers, p1: { ...worker.answers.p1, hasInterest: false } };
    expect(asked(worker)).not.toContain("deDomicile3Years");
    expect(unhandled(worker)).toEqual([]);
    expect(lineOf(worker, "PITRES.6")).toBe("0");
    expect(lineOf(worker, "PITRES.27b")).toBe("110");
    // Each spouse 60 or over with a pension is asked; the spouse's No refuses the joint return once, on the person
    // preparing's, and no comparison with Filing Status 4 is made.
    const couple = golden("de-retirees-joint");
    expect(asked(couple, "p1")).toContain("deDomicile3Years");
    expect(asked(couple, "p2")).toContain("deDomicile3Years");
    const spouseNo = golden("de-retirees-joint", { p2: { deDomicile3Years: false } });
    expect(unhandled(spouseNo)).toEqual([spouseReason]);
    expect(unhandled(spouseNo, "p2")).toEqual([]);
    expect(blockers(spouseNo).p1).toContain(spouseReason);
    expect(lineOf(spouseNo, "DER.compared")).toBe("0");
    expect(unhandled(golden("de-retirees-joint", { p1: { deDomicile3Years: false } }))).toEqual([reason]);
    expect(unhandled(golden("de-retirees-joint", { p1: { deDomicile3Years: false }, p2: { deDomicile3Years: false } }))).toEqual([reason, spouseReason]);
    // The person preparing's No refuses at once, before the spouse answers.
    const spouseUnanswered = golden("de-retirees-joint", { p1: { deDomicile3Years: false } });
    delete spouseUnanswered.answers.p2!.deDomicile3Years;
    expect(unhandled(spouseUnanswered)).toEqual([reason]);
    // On separate returns (Filing Status 3) each No is its filer's own, on their own return.
    const separate = golden("de-retirees-joint", { p2: { deDomicile3Years: false } });
    separate.family = { ...separate.family, filingStatus: "separate" };
    expect(unhandled(separate, "p2")).toEqual([reason]);
    expect(unhandled(separate)).toEqual([]);
    // R-DE5 alone says why where R-DE7's test is met too: a person refused by R-DE5 counts no eligible retirement income.
    const both = golden("de-joint-account-loss-refused", { p1: { deDomicile3Years: false } });
    expect(unhandled(both)).toEqual([reason]);
    // R-DE7 on its own, as its golden case has it: once, on the person preparing's, stopping the printing and the comparison.
    const jointPension = golden("de-joint-account-loss-refused");
    expect(unhandled(jointPension)).toEqual([expect.stringContaining("Delaware's pension exclusion at 60 or older counts half of the income from an account you hold jointly")]);
    expect(unhandled(jointPension, "p2")).toEqual([]);
    expect(blockers(jointPension).p1).toContain(unhandled(jointPension)[0]);
    expect(lineOf(jointPension, "DER.compared")).toBe("0");
  });

  it("leaves the form and line of each line its worksheet names to the worksheet, and lists no filing status as an amount", () => {
    // forms.ts names each as "Delaware: <label> (Form PIT-RES, line <n>)", with its amount in dollars (the e2e's B1, B2).
    for (const id of [delaware.balance.refund, delaware.balance.owing, ...delaware.worksheet]) {
      expect(rules.lines.get(id)!.label, id).not.toMatch(/\(Form PIT-RES, line/);
    }
    expect(delaware.worksheet).not.toContain("DER.status");
  });

  it("asks about a disability under 60 only where the line 11 exclusion could apply, with line 10 over 0, and takes $2,000 with a Yes", () => {
    const disabled = golden("de-disabled-exclusion");
    expect(asked(disabled)).toContain("deDisabled");
    expect(unhandled(disabled)).toEqual([]);
    expect(lineOf(disabled, "PITRES.10")).toBe("9000");
    expect(lineOf(disabled, "PITRES.11")).toBe("2000");
    expect(lineOf(disabled, "US.ownEarned")).toBe("2000");
    expect(lineOf(golden("de-disabled-exclusion", { p1: { deDisabled: false } }), "PITRES.11")).toBe("0");
    // Earned income of $2,500, a line 10 of $10,001, or of 0 or less: the exclusion can't apply or changes nothing, so
    // the question isn't asked.
    const earned = withWages("de-disabled-exclusion", { p1: "2500" });
    expect(lineOf(earned, "US.ownEarned")).toBe("2500");
    expect(asked(earned)).not.toContain("deDisabled");
    expect(lineOf(earned, "PITRES.11")).toBe("0");
    const interest = (amount: string) => {
      const input = golden("de-disabled-exclusion");
      return { ...input, slips: input.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "1": amount } } : slip)) };
    };
    expect(lineOf(interest("8001"), "PITRES.10")).toBe("10001");
    expect(asked(interest("8001"))).not.toContain("deDisabled");
    expect(lineOf(interest("8000"), "PITRES.10")).toBe("10000");
    expect(asked(interest("8000"))).toContain("deDisabled");
    expect(lineOf(interest("8000"), "PITRES.11")).toBe("2000");
    // No income at all: line 10 is 0, so the question isn't asked.
    const none = golden("de-disabled-exclusion");
    none.slips = [];
    none.answers = { ...none.answers, p1: { ...none.answers.p1, hasWages: false, hasInterest: false } };
    expect(lineOf(none, "PITRES.10")).toBe("0");
    expect(asked(none)).not.toContain("deDisabled");
    // 60 or over, the exclusion needs no question.
    expect(asked(golden("de-born-january-1-1967"))).not.toContain("deDisabled");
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
    const ohio = goldenInput("us-2026/oh-joint-nqdc-spouse-qualifying");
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

  it("asks about a disability in a Filing Status 4 column when the columns are compared, and in each column on its own, though the joint return has none", () => {
    // The spouse has $5,000 of interest and no wages: Column A's earned income is 0 and its line 10 $5,000.
    const input = golden("de-joint-children", { p2: { hasWages: false, hasInterest: true, deJointAccount: false } });
    input.slips = [...input.slips.filter((slip) => !(slip.person === "p2" && slip.type === "W2")), { id: "p2-int-0", person: "p2", type: "INT", issuer: "First Bank", boxes: { "1": "5000" } }];
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "DER.compared").value?.toString()).toBe("1");
    expect(asked(input, "p2")).toContain("deDisabled");
    expect(asked(input, "p1")).not.toContain("deDisabled");
    expect(evaluation.line("p2", "DEC.11").value?.toString()).toBe("0");
    const yes = golden("de-joint-children", { p2: { hasWages: false, hasInterest: true, deJointAccount: false, deDisabled: true } });
    yes.slips = input.slips;
    const both = new Evaluation(rules, yes);
    expect(both.result().people.flatMap((person) => person.missing.map((each) => `${person.personId} ${each.question}`))).toEqual([]);
    expect(both.line("p2", "DEC.10").value?.toString()).toBe("5000");
    expect(both.line("p2", "DEC.11").value?.toString()).toBe("2000");
    expect(both.line("p1", "DEJ.11").value?.toString()).toBe("0");
    expect(unhandled(yes)).toEqual([]);
    expect(both.line("p1", "DEJ.10").value?.toString()).toBe("95000");
    expect(both.line("p1", "DEC.10").value?.toString()).toBe("90000");
    // A couple with $5,000 of the first spouse's interest and nothing else: the joint return takes $4,000 when both are
    // disabled; in Filing Status 4, the spouse's column, at a line 10 of 0, isn't asked and takes none, and the first
    // spouse's takes $2,000.
    const small = golden("de-joint-children", { p1: { hasWages: false, hasInterest: true, deJointAccount: false, deDisabled: true }, p2: { hasWages: false, deDisabled: true } });
    small.slips = [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "First Bank", boxes: { "1": "5000" } }];
    const couple = new Evaluation(rules, small);
    expect(couple.line("p1", "DEJ.10").value?.toString()).toBe("5000");
    expect(couple.line("p1", "DEJ.11").value?.toString()).toBe("4000");
    expect(couple.line("p1", "DER.compared").value?.toString()).toBe("1");
    expect(couple.line("p2", "DEC.10").value?.toString()).toBe("0");
    expect(couple.line("p2", "DEC.11").value?.toString()).toBe("0");
    expect(couple.line("p1", "DEC.11").value?.toString()).toBe("2000");
    // The joint return needs both spouses: one not disabled, none.
    const one = golden("de-joint-children", { p1: { hasWages: false, hasInterest: true, deJointAccount: false, deDisabled: true }, p2: { hasWages: false, deDisabled: false } });
    one.slips = small.slips;
    expect(new Evaluation(rules, one).line("p1", "DEJ.11").value?.toString()).toBe("0");
  });

  it("gives the volunteer firefighter credit of $1,000 to each spouse who is one, in their own column on Filing Status 4, at most the tax", () => {
    expect(asked(golden("de-single"))).toContain("deVolunteerFirefighter");
    const single = golden("de-firefighter");
    expect(lineOf(single, "PITRES.29")).toBe("1000");
    expect(lineOf(single, "PITRES.32")).toBe("1100");
    expect(unhandled(single)).toEqual([]);
    const joint = golden("de-joint-one-earner", { p1: { deVolunteerFirefighter: true }, p2: { deVolunteerFirefighter: true } });
    expect(asked(golden("de-joint-one-earner"), "p2")).toContain("deVolunteerFirefighter");
    const evaluation = new Evaluation(rules, joint);
    expect(evaluation.line("p1", "DEJ.29").value?.toString()).toBe("2000");
    expect(evaluation.line("p1", "DEC.29").value?.toString()).toBe("1000");
    expect(evaluation.line("p2", "DEC.29").value?.toString()).toBe("1000");
    // Each column's credits are at most its own tax.
    for (const who of ["p1", "p2"]) expect(evaluation.line(who, "DEC.32").value!.lte(evaluation.line(who, "DEC.24").value!), who).toBe(true);
    const filed = evaluation.line("p1", "DER.combined").value?.toString() === "1" ? "DEC.29" : "DEJ.29";
    expect(evaluation.line("p1", "PITRES.29").value?.toString()).toBe(evaluation.line("p1", filed).value?.toString());
    // Separate returns of a couple both in Taxi weigh the two methods with it too (DES.*): each method's line 33 takes it,
    // at most the tax.
    const separate = new Evaluation(rules, golden("de-separate", { p1: { deVolunteerFirefighter: true } }));
    const amount = (id: string, who = "p1") => Number(separate.line(who, id).value!.toString());
    expect(amount("DEJ.29")).toBe(1000);
    expect(amount("DEJ.29", "p2")).toBe(0);
    const credits = amount("DEJ.27a") + amount("DEJ.27b") + amount("DEJ.29") + amount("DEJ.31");
    for (const method of ["Standard", "Itemized"]) {
      expect(amount(`DES.balance${method}`), method).toBe(amount(`DES.tax${method}`) - Math.min(amount(`DES.tax${method}`), credits));
    }
    expect(amount("PITRES.32")).toBe(Math.min(amount("PITRES.26"), credits));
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
    const benefit = { publicBenefitEligible: "yes", publicBenefitEligibleJoint: "yes", wantsPublicBenefit: "yes", priorDisallowedEic: false, hasSaverContributions: false };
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
    // A joint account's tax-exempt interest on one spouse's form: each spouse gives their half, so the other is asked too.
    const joint = golden("de-joint-children", { p1: { hasInterest: true, deOtherStateInterest: "500" }, p2: { deOtherStateInterest: "500" } });
    joint.slips = [...joint.slips, { id: "p1-int-8", person: "p1", type: "INT", issuer: "Joint Muni Fund", boxes: { "8": "1000" } }];
    expect(asked(joint, "p2")).toContain("deOtherStateInterest");
    const halves = new Evaluation(rules, joint);
    expect(halves.line("p1", "DEJ.2").value?.toString()).toBe("1000");
    expect(halves.line("p1", "DEC.2").value?.toString()).toBe("500");
    expect(halves.line("p2", "DEC.2").value?.toString()).toBe("500");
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

  it("has both separate returns itemize when that costs the two of them less, though only one of them deducts more than the standard deduction", () => {
    const input = golden("de-separate", {
      p1: {
        hasItemized: true,
        itemRealEstateTax: "6000",
        mortgageQualifies: "yes",
        mortgageSharedBorrower: "no",
        mortgageOverValue: "no",
        itemizedNotTaken: "no",
        ...Object.fromEntries(["itemMedical", "itemStateTax", "itemPersonalPropertyTax", "itemMortgageOther", "itemCashGifts", "itemNoncashGifts"].map((id) => [id, "0"])),
      },
    });
    input.slips = [...input.slips, { id: "p1-1098-0", person: "p1", type: "F1098", issuer: "Home Bank", boxes: { "1": "18000", "2": "300000" } }];
    const evaluation = new Evaluation(rules, input);
    const sum = (id: string) => evaluation.line("p1", id).value!.add(evaluation.line("p2", id).value!);
    expect(sum("DES.netItemized").gt(sum("DES.netStandard"))).toBe(true);
    // The spouse loses by itemizing on their own return, but the two of them gain.
    expect(evaluation.line("p2", "DES.netItemized").value!.lt(evaluation.line("p2", "DES.netStandard").value!)).toBe(true);
    for (const person of ["p1", "p2"]) {
      expect(lineOf(input, "DES.itemize", person), person).toBe("1");
      expect(lineOf(input, "DER.itemizes", person), person).toBe("1");
      expect(lineOf(input, "PITRES.47", person) ?? lineOf(input, "PITRES.46", person), person).not.toBeNull();
    }
    expect(lineOf(input, "PITRES.23", "p2")).toBe(lineOf(input, "PITRES.12", "p2"));
    expect(unhandled(input)).toEqual([]);
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("de-single"));
    expect(single).toEqual(expect.arrayContaining(["de529", "deAble", "deEstimatedPayments", "deExtensionPayment", "deOtherAdditions", "deOtherSubtractions", "deOtherCredits"]));
    for (const id of ["deMilitaryPension", "deJointAccount", "deJointAccountIncome", "deSpouseItemizes", "deSpouseNoIncomeNoReturn", "deLocalIncomeTax", "deUnionDues"]) {
      expect(single, id).not.toContain(id);
    }
    expect(asked(golden("de-pension-under-60"))).toContain("deMilitaryPension");
    // Under 60, a military pension changes line 6 only past the $2,000 that any pension takes.
    const pension = (boxes: Record<string, string>) => {
      const input = golden("de-pension-under-60");
      input.slips = input.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip));
      return input;
    };
    expect(asked(pension({ "1": "1500", "2A": "1500" }))).not.toContain("deMilitaryPension");
    expect(asked(pension({ "7A": "1" }))).not.toContain("deMilitaryPension");
    // Interest Delaware takes off in full (U.S. obligations) leaves a joint-account amount nothing to come from.
    const treasury = golden("de-joint-children", { p1: { hasInterest: true } });
    treasury.slips = [...treasury.slips, { id: "p1-int-3", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "3": "400" } }];
    expect(asked(treasury)).not.toContain("deJointAccount");
    expect(asked(golden("de-joint-account"))).toEqual(expect.arrayContaining(["deJointAccount", "deJointAccountIncome"]));
    expect(asked(golden("de-joint-children"))).not.toContain("deJointAccount");
    expect(asked(golden("de-separate-spouse-not-in-taxi"))).toEqual(expect.arrayContaining(["deSpouseItemizes", "deSpouseNoIncomeNoReturn"]));
    expect(asked(golden("de-itemized-not-federal"))).toEqual(expect.arrayContaining(["deLocalIncomeTax", "deUnionDues"]));
    expect(single).toContain("deVolunteerFirefighter");
    for (const id of ["deDomicile3Years", "deDisabled"]) expect(single, id).not.toContain(id);
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's, South Carolina's and Virginia's help does", () => {
    expect(rules.questions.get("deOtherStateInterest")!.help).toContain(
      "nor bonds of Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands, which aren't a state's",
    );
  });

  it("says to enter half of a joint account's other states' bond interest only filing jointly, where the spouse is asked for theirs", () => {
    const help = rules.questions.get("deOtherStateInterest")!.help;
    expect(help).toContain("Filing jointly, for an account you hold together with your spouse, enter your half, even when it is on your spouse's form: your spouse enters theirs. Otherwise, enter the part on your own forms.");
    expect(help).not.toContain("From an account you hold jointly with your spouse, enter your half");
  });

  it("says what a separate return claims for a spouse with no income who isn't in Taxi, that Taxi follows the IRS's instructions, and that it leaves out their 65 or over and blind boxes", () => {
    const question = rules.questions.get("deSpouseNoIncomeNoReturn")!;
    expect(question.ask).toBe("Your spouse had no gross income in 2026, isn't filing a 2026 federal return, and nobody can claim them as a dependent");
    expect(question.help).toContain("With a Yes, your separate Delaware return claims your spouse's $110 personal credit too (Form PIT-RES, line 27a).");
    expect(question.help).toContain(
      "Taxi follows the IRS's instructions, which count a spouse's exemption on a separate return only when the spouse files no return; Delaware's statute (30 Del. C. 1110(b)(1), with IRC 151(b)) doesn't name that condition.",
    );
    // A No may be the spouse's income: the help never says what a No means.
    expect(question.help).not.toMatch(/65 or over|blind|\bNo\b/);
    expect(delaware.disclosures).toContain(
      "the 65 or over and blind boxes of a spouse with no gross income whom nobody can claim, on a separate return (line 21),",
    );
  });

  // Card 82de0c8c (SUG-13092): a spouse whose return Taxi prepares files one, so the IRS's test gives the filer no $110
  // for them, and Finish no longer invites the person to add it (PR #241's interim clause, SUG-13084 L2).
  it("doesn't name line 27a's personal credit of a spouse in Taxi among what a separate return leaves out", () => {
    expect(delaware.disclosures).not.toContain("line 27a");
    expect(delaware.disclosures).not.toContain("personal credit");
  });

  // Card 82de0c8c (SUG-13092, SUG-14064): a separate return's spouse who isn't in Taxi gives the filer their $110 (line
  // 27a) only with no gross income, no federal return of their own and nobody who can claim them (the IRS's test). The
  // question asked before without the filing condition (deSpouseNoIncome) stays a question of the year, so an answer
  // saved under it isn't refused as unused, but nothing reads it.
  it("asks whether a separate return's spouse not in Taxi files a federal return, and reads no answer saved before without that condition", () => {
    const yes = golden("de-separate-spouse-no-income");
    expect(asked(yes)).toContain("deSpouseNoIncomeNoReturn");
    expect(lineOf(yes, "PITRES.27a")).toBe("220");
    expect(lineOf(golden("de-separate-spouse-no-income", { p1: { deSpouseNoIncomeNoReturn: false } }), "PITRES.27a")).toBe("110");
    // Only on a separate return whose spouse isn't in Taxi: not both spouses' separate returns, a joint one or a head of
    // household's, nor a single person's.
    const people = (name: string) => goldenInput(`us-2026/${name}`).people.map((each) => each.id);
    // A Yes stored there (saved while the person's return was one that asks it) changes nothing.
    for (const name of ["de-separate", "de-single", "de-joint-children", "de-married-hoh"]) {
      for (const person of people(name)) {
        const stale = golden(name, Object.fromEntries(people(name).map((each) => [each, { deSpouseNoIncomeNoReturn: true }])));
        expect(asked(golden(name), person), `${name} ${person}`).not.toContain("deSpouseNoIncomeNoReturn");
        expect(asked(stale, person), `${name} ${person}`).not.toContain("deSpouseNoIncomeNoReturn");
        expect(lineOf(stale, "DE.exemptions", person), `${name} ${person}`).toBe(lineOf(golden(name), "DE.exemptions", person));
        expect(unhandled(stale, person), `${name} ${person}`).toEqual(unhandled(golden(name), person));
      }
    }
    // The old question is never asked, in any of Delaware's cases.
    for (const name of goldenNames("us-2026").filter((each) => each.startsWith("de-"))) {
      for (const person of people(name)) expect(asked(golden(name), person), `${name} ${person}`).not.toContain("deSpouseNoIncome");
    }
    // A return saved with only the old question's Yes: the filer's own $110, nothing unhandled, and the new question not
    // answered yet.
    const before = golden("de-separate-spouse-no-income");
    delete before.answers.p1!.deSpouseNoIncomeNoReturn;
    before.answers.p1 = { ...before.answers.p1, deSpouseNoIncome: true };
    expect(lineOf(before, "DE.exemptions")).toBe("1");
    expect(lineOf(before, "PITRES.27a")).toBe("110");
    expect(unhandled(before)).toEqual([]);
    const result = new Evaluation(rules, before).result().people.find((each) => each.personId === "p1")!;
    expect(result.estimates.map((each) => each.question)).toEqual(["deSpouseNoIncomeNoReturn"]);
    expect(blockers(before).p1).toEqual([
      "Not answered yet: Your spouse had no gross income in 2026, isn't filing a 2026 federal return, and nobody can claim them as a dependent.",
    ]);
    // Answered now, beside the old Yes: two $110s with a Yes, one with a No.
    const answered = (given: boolean): EngineInput => ({ ...before, answers: { p1: { ...before.answers.p1, deSpouseNoIncomeNoReturn: given } } });
    expect(lineOf(answered(true), "PITRES.27a")).toBe("220");
    expect(lineOf(answered(false), "PITRES.27a")).toBe("110");
    expect(unhandled(answered(false))).toEqual([]);
  });

  // A spouse who itemizes on their own U.S. return files one (as the federal SCOPE.separateSpouse reads spouseItemizes), so
  // the IRS's test gives the filer no $110 for them: the question isn't asked, and a Yes stored before counts nothing.
  it("doesn't ask about a spouse who itemizes on their own U.S. return, and counts no $110 for them", () => {
    const itemizes = golden("de-separate-spouse-no-income", { p1: { spouseItemizes: true } });
    expect(asked(itemizes)).toContain("spouseItemizes");
    expect(asked(itemizes)).not.toContain("deSpouseNoIncomeNoReturn");
    expect(lineOf(itemizes, "DE.exemptions")).toBe("1");
    expect(lineOf(itemizes, "PITRES.27a")).toBe("110");
    expect(unhandled(itemizes)).toEqual([]);
  });

  it("says the list's sentence with the Division's own fill-in forms, last in Finish and once on the worksheet", () => {
    const sentence = listedOf("DE");
    expect(sentence).toBe(
      "Until the Delaware Division of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Division's own fill-in forms from revenue.delaware.gov, then print, sign and mail those forms, not Taxi's list.",
    );
    expect(delaware.finish.endsWith(sentence)).toBe(true);
    expect(delaware.mail.split(sentence)).toHaveLength(2);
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
    // Filing Status 4 with only the spouse's W-2 withheld: Schedule IV lists it, on the couple's one form.
    const spouseWithheld = golden("de-joint-children");
    spouseWithheld.slips = spouseWithheld.slips.map((slip) => (slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "17": "0" } } : slip));
    expect(lineOf(spouseWithheld, "DER.combined")).toBe("1");
    expect(lineOf(spouseWithheld, "PITRES.35")).toBe("0");
    expect(agency(spouseWithheld)!.forms).toContain("Schedule PIT-RSS, Delaware Resident Schedules");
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
    for (const text of [delaware.toDo.alone, delaware.toDo.joint]) {
      expect(text).toContain("the fire company's number on line 29 if you claim the volunteer firefighter credit");
      expect(text).toContain("phone number and e-mail");
    }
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
    // A couple claimed as dependants, filing jointly federally only to get back what was withheld: each Filing Status 4
    // column takes the table's amount for someone claimed as a dependant, as the joint return does.
    const claimed = golden("de-joint-one-earner");
    claimed.family = { ...claimed.family, dependants: [] };
    const w2 = claimed.slips.find((slip) => slip.type === "W2")!;
    claimed.slips = ["p1", "p2"].map((person) => ({ ...w2, id: `${person}-w2-7`, person, boxes: { ...w2.boxes, "1": "7000", "2": "100", "3": "7000", "5": "7000", "16": "7000", "17": "0" } }));
    claimed.answers = Object.fromEntries(Object.entries(claimed.answers).map(([id, given]) => [id, { ...given, hasWages: true, hasInterest: false, canBeClaimed: true, claimedAsDependent: true }]));
    expect(lineOf(claimed, "DER.combined")).toBe("1");
    for (const person of ["p1", "p2"]) {
      expect(lineOf(claimed, "PITRES.12", person)).toBe("7000");
      expect(lineOf(claimed, "DER.threshold", person)).toBe("5250");
    }
    expect(lineOf(claimed, "DER.required")).toBe("1");
    const threshold = new Evaluation(rules, golden("de-filing-threshold-at"));
    expect(notesOf(rules, threshold, "p1", "finish").join("\n")).toContain("Delaware");
  });
});

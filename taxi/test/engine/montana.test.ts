import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";
import { listedOf } from "../support/state-list.ts";

// Montana's 2026 Form 2 (rules/us/2026/states/mt/, SUG-12299; figures SUG-11025): what its golden cases don't show.
// Each of Montana's own refusals stops the printing, the person's and, on a joint return, the spouse's, once; its
// questions are asked only where they change the return, and of whom; its filing requirement's two tests; the amount
// for the filing status and the subtraction at 65, by the federal return's status and each taxpayer's age; Form 2 and
// Schedule I named as not out yet by the Montana Department of Revenue, and nothing of the Department's drawn on. The
// amounts are the golden cases' (test/golden/us-2026/mt.json); these start from them.

const rules = rulesFor("us", 2026)!;
const montana = rules.states.find((state) => state.code === "MT")!;
type Answers = Record<string, string | boolean>;
type InputSlip = EngineInput["slips"][number];

/** A golden case's input, with some of each adult's answers changed and its slips replaced or added to. */
function golden(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Answers>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.filter((id) => /^mt[A-Z]/.test(id));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      return [person.personId, printBlockers(year, person, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

const MTDOR = "Montana Department of Revenue";
const FORM_2 = "Form 2, Montana Individual Income Tax Return";
const SCHEDULE_I = "Form 2 Schedule I, Montana Adjustments to Federal Taxable Income";
const notOut = (input: EngineInput, personId = "p1") => formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === MTDOR)?.forms ?? [];

/** A W-2 for Montana with these wages, its Social Security and Medicare boxes as on a W-2, and no tax withheld. */
const w2 = (id: string, person: string, wages: number): InputSlip => ({
  id, person, type: "W2", issuer: "Big Sky Works", boxes: { "1": String(wages), "4": (wages * 0.062).toFixed(2), "5": String(wages), "6": (wages * 0.0145).toFixed(2), "15": "MT", "16": String(wages) },
});

describe("Montana's 2026 Form 2", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("mt-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Montana", "371", "0"],
    ]);
    expect(evaluation.line("p1", "MT.net").value?.toString()).toBe("371");
    expect(blockers(golden("mt-single-wages-interest")).p1).toEqual([]);
    // A Florida resident with the same W-2 gets no Form 2, and isn't asked Montana's questions.
    const florida = golden("mt-single-wages-interest");
    florida.people[0]!.province = "FL";
    florida.slips = florida.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "FL", "17": "0" } } : slip));
    for (const id of Object.keys(florida.answers.p1!)) if (/^mt[A-Z]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^mt[A-Z]/.test(id))).toEqual([]);
    expect(notOut(florida)).toEqual([]);
  });

  it("puts a joint Form 2 on the return of the person preparing, with both spouses' withholding and line 7 for each", () => {
    const input = golden("mt-retirees-joint");
    const [self, spouse] = new Evaluation(rules, input).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("MT2.")).map((each) => each.id)).toEqual(["MT2.8", "MT2.9", "MT2.16", "MT2.27", "MT2.23"]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("MT2."))).toEqual([]);
    expect(balancesOf(rules, spouse!.lines).map((balance) => balance.name)).not.toContain("Montana");
    // Both spouses' Forms 1099-R ($900 and $600), and $5,810 for each spouse 65 or older.
    expect(["MT2.12a", "MT2.12b", "MT2.7", "MT.seniors"].map((id) => line(input, id))).toEqual(["0", "1500", "11620", "2"]);
    for (const id of ["MT.return", "MT2.1", "MT2.7", "MT2.12b", "MT2.27"]) expect(line(input, id, "p2"), id).toBe("0");
  });

  it("names Form 2 by the Montana Department of Revenue while it isn't out, and Schedule I with an addition or a subtraction, drawing on nothing of the Department's", () => {
    expect(notOut(golden("mt-single-wages-interest"))).toEqual([FORM_2]);
    expect(notOut(golden("mt-us-obligations"))).toEqual([FORM_2, SCHEDULE_I]);
    expect(notOut(golden("mt-itemized-joint"))).toEqual([FORM_2, SCHEDULE_I]);
    // A joint return's are the person preparing's.
    expect(notOut(golden("mt-joint-children"), "p2")).toEqual([]);
    // No form of the Department is in the rules: its forms aren't out, and once they are they're listed, never drawn on.
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("mt.gov"))).toEqual([]);
    expect(montana.agency).toBe(MTDOR);
    expect(montana.site).toBe("revenue.mt.gov");
  });

  it("asks a question of its own only where it changes the return, and the payments of the person preparing alone on a joint return", () => {
    // Wages and bank interest, under 62: no tax-exempt interest, no elderly credit.
    const single = asked(golden("mt-single-wages-interest"));
    expect(single).toEqual(expect.arrayContaining(["mtUsObligationIncome", "mtEstimatedPayments", "mtOverpaymentApplied", "mtExtensionPayment", "mtOtherSubtractions", "mtOtherAdditions", "mtOtherCredits"]));
    for (const id of ["mtBondInterest", "mtElderlyCredit"]) expect(single, id).not.toContain(id);
    // No Form 1099-INT or 1099-DIV: no U.S. obligations question.
    expect(asked(golden("mt-eic-no-child"))).not.toContain("mtUsObligationIncome");
    // Tax-exempt interest asks which part Montana doesn't tax.
    expect(asked(golden("mt-senior-blind"))).toContain("mtBondInterest");
    // The elderly credit's question, from 62, of each spouse on a joint return.
    expect(asked(golden("mt-retirees-joint"))).toContain("mtElderlyCredit");
    expect(asked(golden("mt-retirees-joint"), "p2")).toContain("mtElderlyCredit");
    // The payments are the return's, asked of the person preparing; the refusals of each spouse.
    const joint = golden("mt-joint-children");
    expect(asked(joint)).toEqual(expect.arrayContaining(["mtEstimatedPayments", "mtOverpaymentApplied", "mtExtensionPayment"]));
    for (const id of ["mtEstimatedPayments", "mtOverpaymentApplied", "mtExtensionPayment", "mtElderlyCredit"]) expect(asked(joint, "p2"), id).not.toContain(id);
    expect(asked(joint, "p2")).toEqual(expect.arrayContaining(["mtOtherSubtractions", "mtOtherAdditions", "mtOtherCredits"]));
    // On separate returns, each spouse's own.
    expect(asked(golden("mt-married-filing-separately"), "p2")).toEqual(expect.arrayContaining(["mtEstimatedPayments", "mtUsObligationIncome"]));
  });

  it("names the 2026 form's lines in the payments' questions, and an estimated payment made before April 15 apart from an extension payment", () => {
    const question = (id: string) => rules.questions.get(id)!;
    // [BK26] p. 8: line 13 takes "any payment you made before April 15, 2027", line 15 "any payment you make on or after".
    expect(question("mtEstimatedPayments").ask).toBe("Montana estimated tax payments for 2026, including one made before April 15, 2027");
    expect(question("mtExtensionPayment").ask).toContain("on or after April 15, 2027");
    expect(question("mtEstimatedPayments").help).toContain("(Form 2, line 13)");
    expect(question("mtOverpaymentApplied").help).toContain("(Form 2, line 14)");
    expect(question("mtExtensionPayment").help).toContain("(Form 2, line 15)");
  });

  it("adds each spouse's other states' bond interest and U.S. obligation interest on a joint return, and takes out the part Montana doesn't tax", () => {
    const interest = (person: string, boxes: Record<string, string>): InputSlip => ({ id: `${person}-int`, person, type: "INT", issuer: "Example Bank", boxes });
    const input = golden("mt-joint-children", {
      answers: { p1: { hasInterest: true, mtBondInterest: "100", mtUsObligationIncome: "25" }, p2: { hasInterest: true, mtBondInterest: "999" } },
      add: [interest("p1", { "1": "60", "3": "300", "8": "400" }), interest("p2", { "3": "50", "8": "200" })],
    });
    // $400 less $100, and $200 less all of it (at most the interest); $300 + $25 (at most box 1) and $50.
    expect(["MTI.1", "MTI.9", "MT2.5", "MT2.6"].map((id) => line(input, id))).toEqual(["300", "375", "300", "375"]);
    expect(rules.questions.get("mtBondInterest")!.help).toContain(
      "or of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds)",
    );
    expect(rules.questions.get("mtUsObligationIncome")!.help).toContain("Not Ginnie Mae, Fannie Mae or Freddie Mac securities");
  });

  it("subtracts U.S. obligation interest not in box 3 only from the interest and fund dividends in federal income, at most them", () => {
    const interest = (boxes: Record<string, string>): InputSlip => ({ id: "p1-int", person: "p1", type: "INT", issuer: "Example Bank", boxes });
    // A Form 1099-INT with box 3 alone: no other interest or fund dividend can be from U.S. obligations, so the question
    // isn't asked and an answer left from earlier isn't added to box 3.
    const treasury = golden("mt-eic-no-child", { answers: { p1: { hasInterest: true, mtUsObligationIncome: "800" } }, add: [interest({ "3": "800" })] });
    expect(line(treasury, "MTI.9")).toBe("800");
    expect(asked(treasury)).not.toContain("mtUsObligationIncome");
    // With box 1, at most box 1.
    const bank = golden("mt-eic-no-child", { answers: { p1: { hasInterest: true, mtUsObligationIncome: "500" } }, add: [interest({ "1": "120", "3": "800" })] });
    expect(line(bank, "MTI.9")).toBe("920");
    expect(asked(bank)).toContain("mtUsObligationIncome");
  });
});

describe("what Montana's 2026 return refuses", () => {
  // SUG-11025 §8, R-MT1 to R-MT4: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, string, Answers, string][] = [
    ["R-MT1", "mt-joint-children", { mtOtherSubtractions: true }, "Montana subtractions Taxi doesn't work out (Form 2, Schedule I), such as exempt tribal income (Form ETM)"],
    ["R-MT2", "mt-joint-children", { mtOtherAdditions: true }, "Montana additions or taxes Taxi doesn't work out (Form 2, Schedules I and IV)"],
    ["R-MT3", "mt-joint-children", { mtOtherCredits: true }, "Montana's other credits (Form 2, Schedule III)"],
    ["R-MT4", "mt-retirees-joint", { mtElderlyCredit: true }, "Montana's Elderly Homeowner/Renter Credit (Schedule 2EC) isn't worked out by Taxi"],
  ];
  for (const [id, name, answers, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const input = golden(name, { answers: { [who]: answers } });
        const reasons = unhandled(input);
        expect(reasons).toHaveLength(1);
        expect(reasons[0]).toContain(words);
        expect(blockers(input).p1).toContain(reasons[0]);
        expect(line(input, "MT2.9")).toBeNull();
        expect(line(input, "MT2.27")).toBeNull();
      });
    }
    it(`says ${id} once when both spouses answer it`, () => {
      expect(unhandled(golden(name, { answers: { p1: answers, p2: answers } }))).toEqual([expect.stringContaining(words)]);
    });
  }

  it("asks about the elderly credit only from 62, and refuses it only there", () => {
    // 61 at the end of 2026: not asked, and an answer given doesn't refuse.
    const younger = golden("mt-single-wages-interest", { answers: { p1: { mtElderlyCredit: true } } });
    younger.people[0]!.birthDate = "1965-06-06";
    expect(asked(younger)).not.toContain("mtElderlyCredit");
    expect(unhandled(younger)).toEqual([]);
    younger.people[0]!.birthDate = "1964-12-31";
    expect(asked(younger)).toContain("mtElderlyCredit");
    expect(unhandled(younger)).toEqual(["Montana's Elderly Homeowner/Renter Credit (Schedule 2EC) isn't worked out by Taxi"]);
  });

  it("refuses the earned income credit with refundable credits given back on Schedule 3-A (R-MT5), and stops the printing", () => {
    // New Jersey's public benefit case, in Montana: $7,077 of EIC, $10,452 given back on Form 1040 line 32b.
    const input = golden("nj-public-benefit");
    input.people = input.people.map((each) => ({ ...each, province: "MT" }));
    input.slips = input.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, "15": "MT" } }));
    input.answers.p1 = Object.fromEntries(Object.entries(input.answers.p1!).filter(([id]) => !/^nj[A-Z]/.test(id)));
    const evaluation = new Evaluation(rules, input);
    expect(["F1040.27a", "F1040.32b"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["7077", "10452"]);
    const reason =
      "Your federal return gives back refundable credits on Schedule 3-A (Form 1040 line 32b). Montana's instructions take its earned income credit (20% of the federal credit) from Form 1040 line 27a, but don't say whether the credits given back change it: Taxi doesn't prepare this Montana return yet";
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    expect(line(input, "MT2.9")).toBeNull();
    // Wages of $60,000: no earned income credit (line 27a at 0), but $449 of the additional child tax credit is given back
    // on line 32b. Montana's credit is 0 either way, so the return is prepared; at $58,000 there is $127 of it, refused.
    const wages = (amount: number) => ({ ...input, slips: [w2("p1-w2-0", "p1", amount)] });
    const none = new Evaluation(rules, wages(60000));
    expect(["F1040.27a", "F1040.32b", "MT2.16"].map((id) => none.line("p1", id).value?.toString())).toEqual(["0", "449", "0"]);
    expect(unhandled(wages(60000))).toEqual([]);
    expect(line(wages(58000), "F1040.27a")).toBe("127");
    expect(unhandled(wages(58000))).toEqual([reason]);
    // The earned income credit alone is worked out (mt-eic-two-children: 20% of $6,024).
    expect(unhandled(golden("mt-eic-two-children"))).toEqual([]);
    expect(line(golden("mt-eic-two-children"), "MT2.16")).toBe("1205");
  });

  // R-MT6 (Taxi Lead, on SUG-12955 and SUG-12299): the Montana Entrepreneur Magnet Act's 0% rate ([BK26] pp. i, 11, 12; MCA 15-30-3704),
  // page 2's line 4, asked only where page 2's line 3 (net long-term capital gains, at most taxable income) is over 0.
  const MAGNET =
    "Gains from stock you got through your work as an employee or director of a company that qualifies under the Montana Entrepreneur Magnet Act, which Montana taxes at 0% (Form 2, page 2, line 4), aren't worked out by Taxi";
  for (const who of ["p1", "p2"]) {
    it(`refuses the Montana Entrepreneur Magnet Act's gains (R-MT6) for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return with net long-term capital gains, and stops the printing`, () => {
      const input = golden("mt-capital-gains-joint", { answers: { [who]: { mtEntrepreneurMagnet: true } } });
      expect(line(input, "MTTAX.3")).toBe("21000");
      expect(unhandled(input)).toEqual([MAGNET]);
      expect(blockers(input).p1).toContain(MAGNET);
      expect(line(input, "MT2.9")).toBeNull();
    });
  }

  it("asks each spouse about the Montana Entrepreneur Magnet Act where page 2's line 3 is over 0, and says R-MT6 once", () => {
    expect(asked(golden("mt-capital-gains-joint"))).toContain("mtEntrepreneurMagnet");
    expect(asked(golden("mt-capital-gains-joint"), "p2")).toContain("mtEntrepreneurMagnet");
    expect(unhandled(golden("mt-capital-gains-joint", { answers: { p1: { mtEntrepreneurMagnet: true }, p2: { mtEntrepreneurMagnet: true } } }))).toEqual([MAGNET]);
  });

  it("neither asks about the Montana Entrepreneur Magnet Act nor refuses it where page 2's line 3 is 0: no net long-term capital gain, or no taxable income", () => {
    // Wages and bank interest: no net long-term capital gain.
    const noGain = golden("mt-single-wages-interest", { answers: { p1: { mtEntrepreneurMagnet: true } } });
    expect(["MTTAX.2", "MTTAX.3"].map((id) => line(noGain, id))).toEqual(["0", "0"]);
    expect(asked(noGain)).not.toContain("mtEntrepreneurMagnet");
    expect(unhandled(noGain)).toEqual([]);
    // $9,000 of wages and $500 of capital gain distributions: a net long-term capital gain, but no Montana taxable income.
    const distribution: InputSlip = { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Index Fund", boxes: { "2A": "500" } };
    const noIncome = golden("mt-eic-no-child", { answers: { p1: { hasDividends: true, mtEntrepreneurMagnet: true } }, add: [distribution] });
    expect(["MTTAX.1", "MTTAX.2", "MTTAX.3"].map((id) => line(noIncome, id))).toEqual(["0", "500", "0"]);
    expect(asked(noIncome)).not.toContain("mtEntrepreneurMagnet");
    expect(unhandled(noIncome)).toEqual([]);
  });

  it("reads each separate return's own answer about the Montana Entrepreneur Magnet Act", () => {
    // The second spouse alone has a net long-term capital gain.
    const distribution: InputSlip = { id: "p2-div-0", person: "p2", type: "DIV", issuer: "Index Fund", boxes: { "2A": "4000" } };
    const separate = (answers: Record<string, Answers>) => golden("mt-married-filing-separately", { answers: { p2: { hasDividends: true }, ...answers }, add: [distribution] });
    expect(["p1", "p2"].map((who) => line(separate({}), "MTTAX.3", who))).toEqual(["0", "4000"]);
    expect(asked(separate({}), "p1")).not.toContain("mtEntrepreneurMagnet");
    expect(asked(separate({}), "p2")).toContain("mtEntrepreneurMagnet");
    const first = separate({ p1: { mtEntrepreneurMagnet: true } });
    expect([unhandled(first, "p1"), unhandled(first, "p2")]).toEqual([[], []]);
    const second = separate({ p2: { hasDividends: true, mtEntrepreneurMagnet: true } });
    expect([unhandled(second, "p1"), unhandled(second, "p2")]).toEqual([[], [MAGNET]]);
  });

  it("refuses what every state's return refuses, in Montana's words", () => {
    const partYear = golden("mt-single-wages-interest", { answers: { p1: { livedInStateAllYear: false } } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Montana all of 2026: you file Form 2 with Schedule II, Tax on Montana Source Income, which Taxi doesn't prepare"]);
    // Wages for North Dakota: its reciprocity agreement with Montana is named.
    const otherState = golden("mt-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "ND" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (Schedule III, Part II) on your Montana return, or what Montana's reciprocity agreements with other states change",
    );
    const twoStates = golden("mt-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "WY" } : each));
    expect(unhandled(twoStates).join("\n")).toContain("your Montana return is then Form 2 with Schedule II, Tax on Montana Source Income, or a return apart from your spouse's");
  });

  it("asks neither spouse Montana's questions on a joint return of spouses in two states, which it refuses as the shared machinery does", () => {
    // The person preparing in Wyoming, the spouse in Montana, each with tax-exempt and U.S. bond interest.
    const interest = (person: string): InputSlip => ({ id: `${person}-int`, person, type: "INT", issuer: "Example Bank", boxes: { "3": "100", "8": "200" } });
    for (const [self, spouse] of [["WY", "MT"], ["MT", "WY"]] as const) {
      const input = golden("mt-joint-children", { add: [interest("p1"), interest("p2")] });
      input.people = input.people.map((each) => ({ ...each, province: each.id === "p1" ? self : spouse }));
      input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": slip.person === "p1" ? self : spouse } } : slip));
      for (const answers of Object.values(input.answers)) for (const id of Object.keys(answers)) if (/^(mt[A-Z]|livedInStateAllYear$)/.test(id)) delete answers[id];
      const evaluation = new Evaluation(rules, input);
      expect(evaluation.line("p1", "MT.return").value?.toString(), self).toBe("1");
      expect(unhandled(input), self).toEqual([
        "One of you lived in another state on December 31: with a joint federal return, your Montana return is then Form 2 with Schedule II, Tax on Montana Source Income, or a return apart from your spouse's, which Taxi doesn't prepare",
      ]);
      expect([...asked(input), ...asked(input, "p2")], self).toEqual([]);
    }
  });
});

describe("Montana's filing requirement", () => {
  // A single filer of 30 with wages alone (mt-eic-no-child), under the federal filing requirement's $16,100: Montana
  // asks for Form 2 when its taxable income (line 8) is over $0, when Schedule I has an addition or a subtraction (lines 5
  // and 6), or when the federal return may be required.
  const wages = (amount: number, add: InputSlip[] = []) =>
    golden("mt-eic-no-child", { answers: { p1: { hasInterest: add.length > 0, mtBondInterest: "0" } }, slips: [w2("p1-w2-0", "p1", amount), ...add] });
  const required = (input: EngineInput) => [line(input, "MT2.8"), line(input, "MT.grossIncome"), line(input, "MT.required")];

  it("asks for the return with Montana taxable income over $0, under the federal filing requirement", () => {
    // $1 of another state's bond interest, tax-exempt federally, makes line 8 $1.
    const bond: InputSlip = { id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Fund", boxes: { "8": "1" } };
    expect(required(wages(16099, [bond]))).toEqual(["1", "16099", "1"]);
    expect(required(wages(16099))).toEqual(["0", "16099", "0"]);
  });

  it("asks for the return at the federal filing requirement's gross income, with no Montana taxable income", () => {
    expect(required(wages(16100))).toEqual(["0", "16100", "1"]);
    expect(required(wages(16099))).toEqual(["0", "16099", "0"]);
  });

  it("asks for the return with a Schedule I addition or subtraction, under the federal filing requirement and with no Montana taxable income", () => {
    // [BK26] p. 1: "If you did not have a federal filing requirement, but have a Montana addition or subtraction, you also
    // must file a Montana income tax return". $100 of U.S. savings bond interest (box 3) is subtracted from nothing.
    const savings: InputSlip = { id: "p1-int-0", person: "p1", type: "INT", issuer: "Treasury", boxes: { "3": "100" } };
    const subtraction = wages(9000, [savings]);
    expect(["MT2.6", "MT2.8", "MT.required"].map((id) => line(subtraction, id))).toEqual(["100", "0", "1"]);
    // At 65, $100 of another state's bond interest is added, and the $5,810 subtraction leaves no taxable income.
    const bond: InputSlip = { id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Fund", boxes: { "8": "100" } };
    const addition = wages(9000, [bond]);
    addition.people[0]!.birthDate = "1956-03-03";
    expect(["MT2.5", "MT2.7", "MT2.8", "MT.required"].map((id) => line(addition, id))).toEqual(["100", "5810", "0", "1"]);
    // Without either: not required.
    expect(line(wages(9000), "MT.required")).toBe("0");
  });

  it("takes the federal filing requirement's gross income at 65 from the additional amount", () => {
    // Single and 65 or older: $16,100 and $2,050, $18,150 ([I1040d] p. 12, Chart A).
    const older = (amount: number) => {
      const input = wages(amount);
      input.people[0]!.birthDate = "1960-03-03";
      return input;
    };
    expect([line(older(18149), "MT.filingThreshold"), line(older(18149), "MT.required")]).toEqual(["18150", "0"]);
    expect(line(older(18150), "MT.required")).toBe("1");
  });

  it("says when Montana doesn't require the return, and files it all the same", () => {
    const young = new Evaluation(rules, golden("mt-eic-no-child"));
    expect(young.line("p1", "MT.required").value?.toString()).toBe("0");
    expect(notesOf(rules, young, "p1", "finish")).toContain(
      "Montana's filing requirement doesn't ask you to file Form 2 for 2026: Taxi prepared it all the same. File it to get back Montana tax withheld, or a refundable Montana credit, on it",
    );
    for (const name of ["mt-single-wages-interest", "mt-retirees-joint", "mt-married-filing-separately", "mt-freelancer-single", "mt-dependent-student", "mt-negative-agi"]) {
      expect(line(golden(name), "MT.required"), name).toBe("1");
    }
  });
});

describe("Montana's amounts by the federal filing status and each taxpayer's age", () => {
  it("takes the amount for the federal filing status: a qualifying surviving spouse's is the joint one, and a head of household's through a nonresident-alien spouse a head of household's", () => {
    const bracket = (name: string, personId = "p1") => line(golden(name), "MT.bracket", personId);
    expect(bracket("mt-single-wages-interest")).toBe("47500");
    expect(bracket("mt-married-filing-separately", "p2")).toBe("47500");
    expect(bracket("mt-hoh-two-children")).toBe("71250");
    expect(bracket("mt-married-hoh")).toBe("71250");
    expect(bracket("mt-married-hoh-nra")).toBe("71250");
    expect(bracket("mt-joint-children")).toBe("95000");
    expect(bracket("mt-qss")).toBe("95000");
  });

  it("subtracts $5,810 for each taxpayer 65 or older, reached on the day before the birthday, a separate return's for its own filer alone", () => {
    const ageLine = (name: string, born: Record<string, string>, personId = "p1") => {
      const input = golden(name);
      input.people = input.people.map((each) => (born[each.id] ? { ...each, birthDate: born[each.id]! } : each));
      return line(input, "MT2.7", personId);
    };
    // Born on January 1, 1962: 65 on December 31, 2026, the day before the birthday; on January 2, not yet.
    expect(ageLine("mt-retirees-joint", { p1: "1962-01-01", p2: "1970-05-05" })).toBe("5810");
    expect(ageLine("mt-retirees-joint", { p1: "1962-01-02", p2: "1970-05-05" })).toBe("0");
    expect(line(golden("mt-retirees-one-senior"), "MT2.7")).toBe("5810");
    // Separate returns: a spouse of 70 doesn't give the other spouse's return the subtraction.
    expect(ageLine("mt-married-filing-separately", { p2: "1956-01-01" }, "p1")).toBe("0");
    expect(ageLine("mt-married-filing-separately", { p2: "1956-01-01" }, "p2")).toBe("5810");
  });

  it("gives a married person filing separately who itemizes no standard deduction on Worksheet B", () => {
    // mt-itemized-separate: the second spouse's $1,000 of state income tax is added back in full, as $3,250 of itemized
    // deductions less a standard deduction of 0 is more than it.
    const input = golden("mt-itemized-separate");
    expect(["US.standard", "MTWB.8", "MTI.4"].map((id) => line(input, id, "p2"))).toEqual(["16100", "3250", "1000"]);
  });

  it("gives a head of household only through a nonresident-alien spouse who itemizes no standard deduction on Worksheet B, and one unmarried under IRC 7703(b) the head of household's", () => {
    // mt-married-hoh-nra-itemizes-spouse-standard (route (i), SUG-13567): married under 7703, so a married individual
    // filing a separate return (IRC 63(c)(6)(A), CQ1) whose return itemizes: line 7 is 0 though the federal return keeps
    // its $26,200 standard deduction unused, and all $5,700 is added back.
    const nra = golden("mt-married-hoh-nra-itemizes-spouse-standard");
    expect(["US.livingApart", "US.marriedNotJoint", "US.standard", "MTWB.8", "MTI.4"].map((id) => line(nra, id))).toEqual(["0", "1", "26200", "30250", "5700"]);
    // The control (route (ii)): the same return with a child who lived with them all year in the home they kept up, apart
    // from the spouse the last six months: unmarried under 7703(b), the spouse a nonresident alien or not, so line 7 is the
    // head of household's $26,200 ($24,150 and $2,050 at 65), line 8 $30,250 less it, $4,050, and only that is added back.
    for (const spouseNonresidentAlien of [false, true]) {
      const apart = golden("mt-married-hoh-nra-itemizes-spouse-standard", { answers: { p1: { spouseNonresidentAlien } } });
      apart.family.dependants = [{
        id: "d1", name: "Ada Vance", birthDate: "2014-05-01",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
      }];
      expect(["US.livingApart", "US.marriedNotJoint", "US.hoh", "US.standard", "F1040.12e", "MTWB.8", "MTI.4"].map((id) => line(apart, id)), `spouseNonresidentAlien ${spouseNonresidentAlien}`).toEqual(["1", "0", "1", "26200", "30250", "4050", "4050"]);
    }
  });
});

describe("what Finish and the worksheet say of filing Montana's return", () => {
  const toDo = (input: EngineInput, personId = "p1") => {
    const evaluation = new Evaluation(rules, input);
    const value = (id: string) => evaluation.line(personId, id).value;
    return stateToDo(montana, stateJoint(montana, input.family.filingStatus === "joint", value), value);
  };

  it("says what is left to type in, alone and joint, and a separate return's spouse", () => {
    expect(toDo(golden("mt-single-wages-interest"))).toEqual([montana.toDo.alone]);
    expect(toDo(golden("mt-joint-children"))).toEqual([montana.toDo.joint]);
    expect(montana.toDo.joint).toContain("sign it (both of you)");
    expect(toDo(golden("mt-married-filing-separately"), "p2")).toEqual([
      montana.toDo.alone,
      "On Form 2, also type your spouse's name and Social Security number (or ITIN), as you file separately (Married Filing Separately).",
    ]);
  });

  it("names the due date, the two addresses and the extension, and ends with the listed sentence once", () => {
    for (const text of [montana.toDo.alone, montana.toDo.joint, montana.mail, montana.finish, montana.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(montana.mail).toContain("Mail Form 2 by April 15, 2027");
    expect(montana.mail).toContain("PO Box 6308, Helena, MT 59604-6308, with your check and Form IT");
    expect(montana.mail).toContain("PO Box 6577, Helena, MT 59604-6577");
    expect(montana.mail).toContain("until October 15, 2027, but not to pay");
    expect(montana.mail).toContain("without staples");
    // [BK26] p. 3: "You must sign and mail pages 1 and 2 to us"; the signature is on page 2 (pp. 13-14).
    expect(montana.mail).toContain("Sign Form 2 on page 2");
    for (const text of [montana.finish, montana.mail]) expect(text.trimEnd().endsWith(listedOf("MT"))).toBe(true);
    // Schedule IV, lines 25 and 26 and direct deposit are left to the person; no caution, as the forms are listed.
    expect(montana.disclosures).toContain("Taxi doesn't fill in Montana's Schedule IV");
    expect(montana.disclosures).toContain("(Form 2, lines 25 and 26)");
    expect(`${montana.finish} ${montana.mail}`).not.toContain("hasn't confirmed whether a return printed this way");
  });
});

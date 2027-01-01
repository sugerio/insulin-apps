import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Michigan's 2026 MI-1040 (rules/us/2026/states/mi/, SUG-9750; figures SUG-9734): what it refuses, each refusal
// stopping the printing, on a return with tax and on one without; which questions it asks of whom (Schedule 1 line 1's
// answer only with tax-exempt interest, the code G answer only with a taxable code G, required and never 0 when blank);
// a dependant's special exemption and disabled veteran apart from the adults'; the forms to add and the note of the
// year; and a Canadian province's tax the federal credit leaves unused (R-MI5). The amounts are the golden cases'
// (us-2026/mi-*); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);

/** A golden case's input with some answers changed (by person) and slips added. */
function changed(name: string, { answers = {}, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; add?: EngineInput["slips"] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...input.slips, ...add];
  return input;
}
const evaluate = (input: EngineInput) => new Evaluation(rules, input);
const unhandled = (input: EngineInput, personId = "p1") => evaluate(input).result().people.find((each) => each.personId === personId)!.unhandled;
const line = (input: EngineInput, id: string, personId = "p1") => evaluate(input).line(personId, id);
const value = (input: EngineInput, id: string, personId = "p1") => line(input, id, personId).value?.toString() ?? null;
const michiganQuestions = (input: EngineInput, personId = "p1") =>
  evaluate(input).result().people.find((each) => each.personId === personId)!.questions.filter((id) => /^mi[A-Z]/.test(id));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = evaluate(input).result();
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

const CAUTION = "The Michigan Department of Treasury hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.";
const R_MI1 =
  "Retirement benefits Michigan treats apart from its general limit (a police, fire, state police or county corrections retirement; a government pension not covered by social security; or a distribution with code 2 that is part of a series of substantially equal payments or an early retirement under the plan), retirement or pension benefits from a spouse who died before 2026 (Form 4884, Part 2 and line 8, column B), and a surviving spouse's deductions by a deceased spouse's year of birth are figured on Form 4884 or Schedule 1 by rules Taxi doesn't work out";
const R_MI2 =
  "Other Michigan additions (Schedule 1), such as a withdrawal from a Michigan education savings, MiABLE or first-time home buyer savings account not used for qualified expenses, or a Michigan Education Trust refund, and a gain or loss Michigan adjusts on Form MI-1040D or MI-4797 (from selling U.S. government obligations, or real or tangible property located outside Michigan, or a Section 271 adjustment), aren't worked out by Taxi";
const R_MI3 =
  "Other Michigan subtractions (Schedule 1), such as Michigan Education Trust contracts, a first-time home buyer savings account (Form 5792), a Renaissance Zone, income of a resident tribal member, wagering losses, the dividends a fund's statement identifies as income from U.S. government obligations, or business income earned in another state (line 16, Form MI-1040H), aren't worked out by Taxi";
const R_MI4 =
  "Michigan's historic preservation credit, the credit for organ donation expenses, the credit for paid organ donation leave given to an employee, and the credit for tax paid by a flow-through entity aren't worked out by Taxi";
const R_MI5 =
  "Canada's tax entered under Income from Canada isn't all used by the federal foreign tax credit, and part of it may be a Canadian province's: Michigan may credit the provincial tax left (Form 777, MI-1040 line 18), which Taxi doesn't work out";
const BONDS =
  "Your answer for the tax-exempt interest Michigan doesn't tax is more than your tax-exempt interest (box 8 of your Forms 1099-INT and box 12 of your Forms 1099-DIV): check it on Income";
const SPOUSE_BONDS =
  "Your spouse's answer for the tax-exempt interest Michigan doesn't tax is more than their tax-exempt interest (box 8 of their Forms 1099-INT and box 12 of their Forms 1099-DIV): check it on Income";

describe("Michigan's 2026 MI-1040", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, on Treasury's 2026 forms, and ends Finish and the mailing with the caution", () => {
    const evaluation = evaluate(golden("mi-single-wages"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Michigan", "0", "18"],
    ]);
    // Its four forms are listed (forms.yaml), so none is named as not out by Treasury.
    expect(formsNotOut(rules, evaluation, "p1").map((each) => each.agency)).not.toContain("Michigan Department of Treasury");
    expect(["MI1040", "MIS1", "MISW", "MI4884"].map((id) => rules.forms.get(id)?.url)).toEqual(
      ["MI-1040", "Schedule-1", "Schedule-W", "4884"].map((file) => `https://www.michigan.gov/taxes/-/media/Project/Websites/taxes/Forms/IIT/TY2026/${file}.pdf`),
    );
    expect(blockers(golden("mi-single-wages")).p1).toEqual([]);
    const michigan = rules.states.find((state) => state.code === "MI")!;
    expect(michigan.finish.endsWith(CAUTION)).toBe(true);
    expect(michigan.mail.endsWith(CAUTION)).toBe(true);
    expect(michigan.mail.split(CAUTION)).toHaveLength(2);
    // An Ohio resident with the same W-2 gets no MI-1040, and isn't asked Michigan's questions.
    const ohio = golden("mi-single-wages");
    ohio.people[0]!.province = "OH";
    for (const id of Object.keys(ohio.answers.p1!)) if (/^mi[A-Z]/.test(id)) delete ohio.answers.p1![id];
    const elsewhere = evaluate(ohio).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).not.toContain("Michigan");
    expect(elsewhere.questions.filter((id) => /^mi[A-Z]/.test(id))).toEqual([]);
  });

  it("lists what's left by hand: the spouse's Social Security number filing separately, and Form 4884 line 8's rows at the part Michigan counts", () => {
    // MI-1040 line 7c: "complete line 3", the spouse's number. Form 4884 line 8, column F, is each benefit's amount in AGI
    // that qualifies ("only report your qualifying retirement benefits"), so the rows add up to the lines Taxi prints
    // (12 and 14, or 20): box 2a less what Michigan doesn't count, and for code G the person's answer.
    const michigan = rules.states.find((state) => state.code === "MI")!;
    expect(michigan.toDo.alone).toContain("your Social Security number (or ITIN) and, filing separately, your spouse's on line 3,");
    for (const text of [michigan.toDo.alone, michigan.toDo.joint]) {
      expect(text).toContain("whether it is public or private, its payer's FEIN and name, its code, and the part of its taxable amount Michigan counts (for code G, your answer)");
      expect(text).not.toContain("its code and its taxable amount");
    }
  });

  it("puts the joint MI-1040 on the person preparing's return, and separate MI-1040s on each spouse's", () => {
    const joint = evaluate(golden("mi-joint-children-mesp")).result();
    expect(joint.people.find((each) => each.personId === "p2")!.lines.filter((each) => /^MI1040\./.test(each.id) && each.value !== "0")).toEqual([]);
    const separate = golden("mi-married-filing-separately");
    expect([value(separate, "MI1040.10"), value(separate, "MI1040.10", "p2")]).toEqual(["140000", "52000"]);
    expect([value(separate, "MI1040.42"), value(separate, "MI1040.39", "p2")]).toEqual(["501", "29"]);
  });

  it("notes a return Michigan's law may not require only when AGI before rounding is at most the exemption allowance and there is no tax", () => {
    const at = golden("mi-filing-threshold-at");
    expect(value(at, "MI.mayNotFile")).toBe("1");
    const michigan = rules.states.find((state) => state.code === "MI")!;
    expect(michigan.notes?.map((note) => note.line)).toEqual(["MI.mayNotFile"]);
    // With use tax owed, there is tax.
    expect(value(changed("mi-filing-threshold-at", { answers: { p1: { miUseTax: "2" } } }), "MI.mayNotFile")).toBe("0");
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const cases: [string, string, string][] = [
      ["miRetirementOther", R_MI1, "retirement benefits"],
      ["miOtherAdditions", R_MI2, "additions"],
      ["miOtherSubtractions", R_MI3, "subtractions"],
      ["miOtherCredits", R_MI4, "credits"],
    ];
    for (const [answer, reason, what] of cases) {
      it(`refuses other ${what} on a return with tax and on one without, the spouse's in their own words`, () => {
        for (const name of ["mi-single-wages", "mi-filing-threshold-at"]) {
          const refused = changed(name, { answers: { p1: { [answer]: true } } });
          expect(unhandled(refused), name).toEqual([reason]);
          expect(value(refused, "MI1040.17"), name).toBeNull();
          expect(value(refused, "MI1040.42"), name).toBeNull();
          expect(blockers(refused).p1!.length, name).toBeGreaterThan(0);
        }
        const spouse = changed("mi-joint-children-mesp", { answers: { p2: { [answer]: true } } });
        expect(unhandled(spouse)).toEqual([expect.stringMatching(/^Your spouse's /)]);
        expect(value(spouse, "MI1040.17")).toBeNull();
      });
    }

    it("asks an unremarried surviving spouse about a deduction by the deceased spouse's year of birth, with or without retirement benefits", () => {
      // Schedule 1 line 32 has its own box for a surviving spouse claiming the deduction for someone born before 1946,
      // which needs no pension; Form 4884 Part 2 the retirement subtraction by the deceased spouse's year of birth.
      const question = rules.questions.get("miRetirementOther")!;
      expect(question.ask).toMatch(/, or you are an unremarried surviving spouse claiming Michigan's retirement and pension subtraction by your deceased spouse's year of birth \(Form 4884, Part 2\) or the dividend, interest and capital gains deduction for a spouse born before 1946 who was at least 65 when they died \(Schedule 1, line 32\)$/);
      expect(question.help).toMatch(/^Michigan figures these on Form 4884 or Schedule 1 by rules of their own/);
      expect(unhandled(changed("mi-joint-children-mesp", { answers: { p2: { miRetirementOther: true } } }))).toEqual([
        expect.stringMatching(/^Your spouse's retirement benefits .* are figured on Form 4884 or Schedule 1 by rules Taxi doesn't work out$/),
      ]);
    });

    it("asks about retirement or pension benefits from a spouse who died before the year, which need Form 4884's Part 2 and line 8 column B", () => {
      // Form 4884 Part 2: "If you are receiving retirement/pension benefits from a deceased spouse, or are otherwise
      // claiming … based on your deceased spouse's year of birth, complete lines 7a through 7c"; Taxi prints neither Part 2
      // nor column B, and the form denies an incomplete form's subtraction (SUG-14045 M2). Not limited to the unremarried.
      const question = rules.questions.get("miRetirementOther")!;
      expect(question.ask).toContain("the plan), you receive retirement or pension benefits from a spouse who died before 2026 (Form 4884, Part 2 and line 8, column B), or you are an unremarried surviving spouse");
      expect(unhandled(changed("mi-single-wages", { answers: { p1: { miRetirementOther: true } } }))).toEqual([
        expect.stringContaining("retirement or pension benefits from a spouse who died before 2026 (Form 4884, Part 2 and line 8, column B), and a surviving spouse's deductions by a deceased spouse's year of birth are figured on Form 4884 or Schedule 1"),
      ]);
      expect(unhandled(changed("mi-joint-children-mesp", { answers: { p2: { miRetirementOther: true } } }))).toEqual([
        expect.stringContaining("their retirement or pension benefits from a spouse who died before 2026 (Form 4884, Part 2 and line 8, column B), or their deductions as a surviving spouse"),
      ]);
    });

    it("asks about a gain or loss Michigan adjusts on Form MI-1040D or MI-4797 with the other additions, as Taxi takes the federal amount either way", () => {
      // Michigan doesn't tax a gain on U.S. government obligations and adds back a loss on them (MCL 206.30(1)(c), (d);
      // MI-1040D lines 12 and 13 to Schedule 1 lines 15 and 5). Taxi keeps the federal gain or loss in line 10, so the
      // question names them as "a gain or loss", and a Yes refuses (SUG-14045 M1: a $3,000 loss made the tax $127 too low).
      const loss = changed("mi-single-wages", { add: [{ id: "p1-b-treasury-note", person: "p1", type: "B", issuer: "Contoso Brokerage", boxes: { CAT: "D", "1D": "7000", "1E": "10000" } }] });
      const agi = Number(value(golden("mi-single-wages"), "MI1040.10"));
      expect([value(loss, "MI1040.10"), unhandled(loss)]).toEqual([String(agi - 3000), []]);
      const question = rules.questions.get("miOtherAdditions")!;
      expect(question.ask).toContain("or you have a gain or loss Michigan adjusts on Form MI-1040D or MI-4797: from selling U.S. government obligations such as Treasury notes or bonds, or real or tangible property located outside Michigan, or a Section 271 adjustment for property acquired before October 1, 1967");
      expect(unhandled({ ...loss, answers: { ...loss.answers, p1: { ...loss.answers.p1, miOtherAdditions: true } } })).toEqual([R_MI2]);
      expect(unhandled(changed("mi-joint-children-mesp", { answers: { p2: { miOtherAdditions: true } } }))).toEqual([
        expect.stringMatching(/^Your spouse's other Michigan additions \(Schedule 1\), .*, and a gain or loss Michigan adjusts on Form MI-1040D or MI-4797 \(/),
      ]);
    });

    it("asks about a fund's dividends from U.S. government obligations and a business in another state with the other subtractions, as line 11 takes only Form 1099-INT box 3", () => {
      // A Treasury fund's dividends (Form 1099-DIV, box 1a) leave Schedule 1 line 11 at 0, so R-MI3 names them, in the
      // spouse's words too, and its help no longer says Taxi works out every U.S. obligation ([BOOK] p. 14). What passes
      // through is the part the fund's statement identifies (SUG-14045 L1). Schedule 1 line 16 subtracts a business's
      // income earned in another state, apportioned on Form MI-1040H, which Taxi doesn't (SUG-14045 M1).
      const fund = changed("mi-single-wages", { add: [{ id: "p1-div-treasury-fund", person: "p1", type: "DIV", issuer: "Example Treasury Fund", boxes: { "1A": "5000" } }] });
      expect(value(fund, "MIS1.11")).toBe("0");
      const question = rules.questions.get("miOtherSubtractions")!;
      expect(question.ask).toMatch(/wagering losses, dividends that a fund's statement identifies as income from U\.S\. government obligations, or business income earned in another state \(Schedule 1, line 16, and Form MI-1040H\)$/);
      expect(question.help).toMatch(/^The subtractions of Schedule 1 besides those Taxi works out \(the interest in box 3 of your Forms 1099-INT, /);
      expect(unhandled(changed("mi-joint-children-mesp", { answers: { p2: { miOtherSubtractions: true } } }))).toEqual([
        "Your spouse's other Michigan subtractions (Schedule 1), such as Michigan Education Trust contracts, a first-time home buyer savings account (Form 5792), a Renaissance Zone, income of a resident tribal member, wagering losses, the dividends a fund's statement identifies as income from U.S. government obligations, or business income earned in another state (line 16, Form MI-1040H), aren't worked out by Taxi",
      ]);
    });

    it("refuses an answer for the interest Michigan doesn't tax over the person's own tax-exempt interest, and prints one equal to it", () => {
      // mi-territory-and-other-state-bonds: $4,500 of tax-exempt interest, $2,000 of it Michigan's or a territory's.
      const input = golden("mi-territory-and-other-state-bonds");
      const own = value(input, "US.ownExemptInterest")!;
      const equal = changed("mi-territory-and-other-state-bonds", { answers: { p1: { miMichiganBondInterest: own } } });
      expect([value(equal, "MIS1.1"), unhandled(equal)]).toEqual(["0", []]);
      const over = changed("mi-territory-and-other-state-bonds", { answers: { p1: { miMichiganBondInterest: String(Number(own) + 1) } } });
      expect(unhandled(over)).toEqual([BONDS]);
      expect(value(over, "MI1040.17")).toBeNull();
    });

    it("refuses a spouse's answer over the spouse's own tax-exempt interest in the spouse's words, though the person preparing has interest Michigan adds", () => {
      const input = changed("mi-joint-children-mesp", {
        answers: { p1: { hasInterest: true }, p2: { hasInterest: true, miMichiganBondInterest: "500" } },
        add: [
          { id: "mi-int-p1", person: "p1", type: "INT", issuer: "Lakeshore Muni Fund", boxes: { "8": "800" } },
          { id: "mi-int-p2", person: "p2", type: "INT", issuer: "Great Lakes Savings", boxes: { "8": "300" } },
        ],
      });
      expect(unhandled(input)).toEqual([SPOUSE_BONDS]);
    });

    it("asks for the interest Michigan doesn't tax only of someone with tax-exempt interest, and only on a Michigan return", () => {
      expect(michiganQuestions(golden("mi-single-wages"))).not.toContain("miMichiganBondInterest");
      expect(michiganQuestions(golden("mi-territory-and-other-state-bonds"))).toContain("miMichiganBondInterest");
      const ohio = golden("mi-territory-and-other-state-bonds");
      ohio.people[0]!.province = "OH";
      expect(michiganQuestions(ohio)).toEqual([]);
    });
  });

  describe("asks the part of a taxable code G Form 1099-R that Michigan counts (Chengjun Yuan, card e4e11110)", () => {
    it("leaves Form 4884 line 8 and the Michigan lines after it missing until it is answered, and takes 0 as 0 (test/server/michigan.test.ts saves a blank)", () => {
      // A return saved before the answer existed: no miRothRolloverRetirement.
      const saved = golden("mi-roth-rollover-capped");
      delete saved.answers.p1!.miRothRolloverRetirement;
      expect(line(saved, "MI4884.8").status).toBe("missing");
      expect(value(saved, "MI1040.42")).toBeNull();
      expect(michiganQuestions(saved)).toContain("miRothRolloverRetirement");
      // The federal return is worked out as before.
      expect(value(saved, "F1040.11a")).toBe(value(golden("mi-roth-rollover-capped"), "F1040.11a"));
      const zero = golden("mi-roth-rollover-not-counted");
      expect([line(zero, "MI4884.8").status, value(zero, "MI.ownRothRolloverRetirement")]).toEqual(["complete", "0"]);
    });

    it("counts an answer only up to the person's own taxable code G, each spouse's on a joint return", () => {
      // mi-roth-rollover-capped: $15,000 of taxable code G, an answer of $20,000.
      expect(value(golden("mi-roth-rollover-capped"), "MI.ownRothRolloverRetirement")).toBe("15000");
      const joint = golden("mi-roth-rollover-joint");
      const own = value(joint, "MI.ownRothRolloverRetirement");
      const spouses = changed("mi-roth-rollover-joint", { answers: { p2: { miRothRolloverRetirement: "999999" } } });
      // The spouse's cap is their own code G, which the person preparing's doesn't raise.
      expect(value(spouses, "MI.ownRothRolloverRetirement", "p2")).toBe(value(joint, "US.ownRothRolloverTaxable", "p2"));
      expect(value(spouses, "MI.ownRothRolloverRetirement")).toBe(own);
    });

    it("isn't asked without a taxable code G (a tax-free rollover's box 2a at 0), nor on another state's return", () => {
      expect(michiganQuestions(golden("mi-retirees-joint"))).not.toContain("miRothRolloverRetirement");
      const ohio = golden("mi-roth-rollover-capped");
      ohio.people[0]!.province = "OH";
      delete ohio.answers.p1!.miRothRolloverRetirement;
      expect(michiganQuestions(ohio)).toEqual([]);
      expect(value(ohio, "F1040.11a")).not.toBeNull();
    });
  });

  it("gives a dependant's special exemption and disabled veteran exemption from the dependant's own answers, apart from the adults'", () => {
    const input = golden("mi-joint-children-mesp");
    input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, miDependantSpecialExemption: true };
    input.family.dependants[1]!.answers = { ...input.family.dependants[1]!.answers, miDependantDisabledVeteran: true };
    expect([value(input, "MI1040.9b"), value(input, "MI.special"), value(input, "MI1040.9c"), value(input, "MI.veterans")]).toEqual(["3500", "1", "500", "1"]);
    // The adults' answers stay theirs: the person preparing's special exemption adds one more.
    const both = structuredClone(input);
    both.answers.p1!.miSpecialExemption = true;
    expect(value(both, "MI1040.9b")).toBe("7000");
    // A dependant isn't asked the adults' questions, nor an adult the dependants'.
    const asked = evaluate(golden("mi-joint-children-mesp")).result().people[0]!.questions;
    expect(asked).toContain("miSpecialExemption");
    expect(rules.questions.get("miDependantSpecialExemption")!.dependant).toBe(true);
    expect(rules.questions.get("miSpecialExemption")!.dependant).toBeFalsy();
  });

  it("counts a dependant and their special exemption on separate returns only on the return of the spouse who claims them", () => {
    const input = golden("mi-married-filing-separately");
    const child = structuredClone(golden("mi-joint-children-mesp").family.dependants[0]!);
    input.family.dependants = [{ ...child, claimedBy: "p2", answers: { ...child.answers, miDependantSpecialExemption: true } }];
    expect(["p1", "p2"].map((id) => [value(input, "MI1040.9a", id), value(input, "MI1040.9b", id)])).toEqual([
      ["5900", "0"],
      ["11800", "3500"],
    ]);
  });

  it("asks the person preparing a joint MI-1040 for both spouses' certificates of stillbirth, and the spouse not at all", () => {
    // [BOOK] p. 10, line 9d, is for a parent issued a certificate; on a joint return the spouse's count too (Schedule
    // NR's "spouse's Certificates of Stillbirth from MI-1040, line 9d"), so the question names the spouse.
    const joint = golden("mi-joint-children-mesp");
    expect(michiganQuestions(joint)).toContain("miStillbirths");
    expect(michiganQuestions(joint, "p2")).not.toContain("miStillbirths");
    const question = rules.questions.get("miStillbirths")!;
    expect(question.ask).toBe("Certificates of stillbirth the Michigan Department of Health and Human Services issued you (or, filing jointly, your spouse) for 2026");
    expect(question.help).toContain("Filing jointly, count your spouse's certificates too, one for each stillborn child.");
  });

  it("counts someone another taxpayer can claim on line 9e instead of 9a", () => {
    const student = golden("mi-dependent-student");
    expect([value(student, "MI1040.9a"), value(student, "MI1040.9e")]).toEqual(["0", "1500"]);
  });

  it("gives someone another taxpayer can claim no exemption on line 9a, nor a dependant's on 9b or 9c, even when they claim their dependants on the federal return", () => {
    // [MI1040] line 9's note: "If someone else can claim you as a dependent, check box 9e, enter 0 on line 9a and enter
    // $1,500 on line 9e"; MCL 206.30(4). The federal return lets them claim their dependants when everyone who can claim
    // them needn't file and files none or only for a refund (claimerRefundOnly); Michigan's line 9a still gives none.
    const input = changed("mi-disabled-veteran", { answers: { p1: { canBeClaimed: true, claimerRefundOnly: true } } });
    expect(value(input, "US.claimsDependants")).toBe("1");
    expect(["MI1040.9a", "MI1040.9b", "MI1040.9c", "MI1040.9e"].map((id) => value(input, id))).toEqual(["0", "0", "0", "1500"]);
  });

  describe("names what goes with the MI-1040 that Taxi doesn't prepare", () => {
    const toAdd = (input: EngineInput, personId = "p1") => formsToAdd(rules, evaluate(input), personId).map((each) => each.form);

    it("names each city's income tax return from its answer, and none without one", () => {
      expect(toAdd(golden("mi-single-wages"))).toEqual([]);
      expect(toAdd(golden("mi-hoh-two-children"))).toEqual(["A City of Detroit income tax return for 2026"]);
      const both = changed("mi-single-wages", { answers: { p1: { miCityFlint: true, miCityOther: true } } });
      expect(toAdd(both)).toEqual(["A City of Flint income tax return for 2026", "A city income tax return for 2026, filed with the city"]);
      const why = formsToAdd(rules, evaluate(golden("mi-hoh-two-children")), "p1")[0]!.why;
      expect(why).toContain("April 15, 2027");
      expect(why).toContain("www.michigan.gov/citytax");
    });

    it("names the person's own property tax credit claim when line 26 has its credit, and the certificates of stillbirth for line 9d", () => {
      const entered = formsToAdd(rules, evaluate(golden("mi-property-tax-credit-entered")), "p1");
      expect(entered.map((each) => each.form)).toEqual(["Your own Form MI-1040CR or MI-1040CR-2, with your MI-1040"]);
      expect(entered[0]!.why).toContain("$812.00");
      expect(toAdd(golden("mi-joint-children-mesp"))).toEqual([
        "A copy of each Certificate of Stillbirth the Michigan Department of Health and Human Services issued you (or, filing jointly, your spouse) for 2026, with your MI-1040",
      ]);
    });

    it("says the property tax and home heating credit note on every Michigan return, its first sentence by whether line 26 has a credit", () => {
      const none = notesOf(rules, evaluate(golden("mi-single-wages")), "p1", "finish").join("\n");
      expect(none).toContain("Taxi doesn't prepare these claims");
      expect(none).toContain("enter the credit in Taxi so it goes on line 26");
      expect(none).toContain("September 30, 2027");
      const entered = notesOf(rules, evaluate(golden("mi-property-tax-credit-entered")), "p1", "finish").join("\n");
      expect(entered).toContain("Line 26 of your MI-1040 has the $812.00 you entered");
      expect(entered).not.toContain("enter the credit in Taxi so it goes on line 26");
      const ohio = golden("mi-single-wages");
      ohio.people[0]!.province = "OH";
      expect(notesOf(rules, evaluate(ohio), "p1", "finish").join("\n")).not.toContain("home heating credit");
    });
  });

  describe("refuses a Canadian province's tax that the federal foreign tax credit leaves unused (R-MI5)", () => {
    /** The gate's Yes and the card, with nothing in it but `amounts`. */
    const card = (amounts: Record<string, string>) => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
    });
    const withCard = (name: string, amounts: Record<string, string>, person = "p1") => changed(name, { answers: { [person]: card(amounts) } });

    it("is 0 without Canadian tax, and with Canadian interest Canada doesn't tax", () => {
      const single = golden("mi-single-wages");
      expect([value(single, "MISCOPE.canadaTax"), unhandled(single)]).toEqual(["0", []]);
      expect(unhandled(withCard("mi-single-wages", { canadianInterest: "1000" }))).toEqual([]);
    });

    it("refuses Canada's tax on wages the federal credit leaves unused, and prints when it uses it all", () => {
      const unused = withCard("mi-single-wages", { canadianWages: "5000", canadianWagesTax: "900" });
      expect(Number(value(unused, "F1116.35"))).toBeLessThan(900);
      expect(unhandled(unused)).toEqual([R_MI5]);
      expect(value(unused, "MI1040.17")).toBeNull();
      const used = withCard("mi-single-wages", { canadianWages: "5000", canadianWagesTax: "100" });
      expect([value(used, "F1116.35"), unhandled(used)]).toEqual(["100", []]);
    });

    it("prints Canada's tax on dividends it leaves unused for someone in the United States all year, and refuses it for someone who lived outside it part of the year", () => {
      const dividends = { canadianDividends: "4000", canadianQualifiedDividends: "4000", canadianInvestmentTax: "600" };
      expect(unhandled(withCard("mi-single-wages", dividends))).toEqual([]);
      const abroad = changed("mi-single-wages", { answers: { p1: { ...card(dividends), livedAbroadPartYear: true } } });
      expect([value(abroad, "US.livedAbroad"), Number(value(abroad, "F1116.35")) < 600]).toEqual(["1", true]);
      expect(unhandled(abroad)).toEqual([R_MI5]);
    });

    it("counts the spouse's Canadian wages on a joint return", () => {
      const spouse = withCard("mi-joint-children-mesp", { canadianWages: "5000", canadianWagesTax: "900" }, "p2");
      expect(unhandled(spouse)).toEqual([R_MI5]);
    });
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Massachusetts's 2026 Form 1 (rules/us/2026/states/ma/, SUG-9753; figures SUG-9737): what it refuses, each refusal
// stopping the printing; what Finish names that Taxi doesn't work out, and Form 1 itself while it isn't out; and which
// questions it asks of whom. The amounts are the golden cases' (test/golden/us-2026/ma-*.json); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const value = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const maQuestions = (questions: string[]) => questions.filter((id) => /^ma[A-Z0-9]/.test(id));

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

const toAdd = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId);

describe("Massachusetts's 2026 Form 1", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names Form 1 by its agency until it is out", () => {
    const evaluation = new Evaluation(rules, golden("ma-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Massachusetts", "370", "0"],
    ]);
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Massachusetts Department of Revenue", forms: ["Form 1"] });
    expect(blockers(golden("ma-single")).p1).toEqual([]);
    // A New Hampshire resident with the same W-2 gets no Form 1, and isn't asked Massachusetts's questions.
    const elsewhere = golden("ma-single");
    elsewhere.people[0]!.province = "NH";
    for (const id of Object.keys(elsewhere.answers.p1!)) if (/^ma[A-Z0-9]/.test(id)) delete elsewhere.answers.p1![id];
    elsewhere.slips = elsewhere.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { "1": "40000", "2": "3500", "4": "2480", "5": "40000", "6": "580" } } : slip));
    const result = new Evaluation(rules, elsewhere).result().people[0]!;
    expect(balancesOf(rules, result.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(maQuestions(result.questions)).toEqual([]);
    expect(toAdd(elsewhere).map((each) => each.form).filter((form) => /Paid Family|dependent care/.test(form))).toEqual([]);
  });

  it("shows the joint Form 1 on the person preparing's return, and asks the spouse only about their own forms and costs", () => {
    const evaluation = new Evaluation(rules, golden("ma-joint"));
    const [self, spouse] = evaluation.result().people;
    expect(self!.lines.filter((line) => line.id.startsWith("MA1.")).map((line) => line.id)).toEqual(["MA1.21", "MA1.28", "MA1.51", "MA1.54", "MA1.55"]);
    expect(spouse!.lines.filter((line) => line.id.startsWith("MA"))).toEqual([]);
    expect(maQuestions(spouse!.questions).sort()).toEqual(["maCommuterCosts", "maCoverage"]);
    expect(self!.questions).toEqual(expect.arrayContaining(["maRentPaid", "ma529", "maUseTax", "maEstimatedPayments", "maOtherItems", "maCoverage"]));
  });

  it("asks a spouse who isn't a Massachusetts resident none of its questions, on separate returns", () => {
    const input = golden("ma-separate");
    input.people[1]!.province = "NH";
    for (const id of Object.keys(input.answers.p2!)) if (/^ma[A-Z0-9]/.test(id)) delete input.answers.p2![id];
    input.slips = input.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => !["15", "16", "17"].includes(box))) } : slip));
    const result = new Evaluation(rules, input).result();
    expect(maQuestions(result.people.find((each) => each.personId === "p2")!.questions)).toEqual([]);
    expect(blockers(input).p2!.filter((text) => /Massachusetts/.test(text))).toEqual([]);
    // The person preparing's lines a and b still add the spouse's federal income, as they lived together.
    expect([value(input, "MA1.a"), value(input, "MA1.b")]).toEqual(["192000", "192000"]);
  });

  it("asks none of its questions before the state someone lived in is given", () => {
    for (const name of ["ma-single", "ma-joint", "ma-seniors-renters"]) {
      const input = golden(name);
      for (const person of input.people) person.province = null;
      for (const answers of Object.values(input.answers)) for (const id of Object.keys(answers)) if (/^ma[A-Z0-9]/.test(id)) delete answers[id];
      for (const person of new Evaluation(rules, input).result().people) {
        expect([name, person.personId, maQuestions(person.questions)]).toEqual([name, person.personId, []]);
        expect(person.missing.map((each) => each.question).filter((question) => /^ma[A-Z0-9]/.test(question))).toEqual([]);
      }
    }
  });

  it("asks the circuit breaker's questions only of a senior who can't be claimed as a dependent and isn't married without a joint return, and the home's only of an owner", () => {
    const owner = new Evaluation(rules, golden("ma-senior-homeowner-cap")).result().people[0]!;
    expect(owner.questions).toEqual(expect.arrayContaining(["maHome", "maAssessedValue", "maPropertyTax", "maWaterSewer", "maCbComplex", "maCbMoved", "maCbOtherIncome"]));
    expect(owner.questions).not.toContain("maRentSubsidy");
    const renters = new Evaluation(rules, golden("ma-seniors-renters")).result().people[0]!;
    expect(renters.questions).toEqual(expect.arrayContaining(["maHome", "maRentSubsidy", "maCbMoved"]));
    expect(renters.questions.filter((id) => ["maAssessedValue", "maPropertyTax", "maCbComplex"].includes(id))).toEqual([]);
    const younger = new Evaluation(rules, golden("ma-single")).result().people[0]!;
    expect(younger.questions.filter((id) => id === "maHome" || id.startsWith("maCb"))).toEqual([]);
    // M.G.L. c. 62 §6(k)(2)'s "not a dependent of another taxpayer", read as a dependant's status under the Code: someone
    // who can be claimed, whether or not they are.
    const claimable = changed("ma-senior-homeowner-cap", { answers: { p1: { canBeClaimed: true } } });
    expect(value(claimable, "MA1.44")).toBe("0");
    expect(new Evaluation(rules, claimable).result().people[0]!.questions.filter((id) => id === "maHome" || id.startsWith("maCb"))).toEqual([]);
  });

  it("gives a married person filing as head of household the head of household's exemption, but no circuit breaker without a joint return", () => {
    // M.G.L. c. 62 §6(k)(5): "No credit shall be allowed for a married individual unless a joint return is filed"; living
    // apart doesn't end a marriage under §1(g), where a decree of divorce or separate maintenance does. The senior
    // homeowner at the cap, married, living apart from the spouse for the last 6 months with their son of 16:
    // considered unmarried federally, so head of household in Massachusetts too (Instructions, p. 9).
    const input = changed("ma-senior-homeowner-cap", {
      answers: { p1: { livedApartLastSixMonths: true, paidHalfOfHome: true, spouseNonresidentAlien: false, spouseItemizes: false, qualifyingChildOfOther: "no" } },
    });
    input.family = {
      maritalStatus: "married",
      filingStatus: "separate",
      dependants: [{
        id: "d1", name: "Kim Moreno", birthDate: "2010-03-03",
        answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
      }],
    };
    expect(["US.marriedHoh", "MA.hoh", "MA.separate", "MA1.2a"].map((id) => value(input, id))).toEqual(["1", "1", "0", "6800"]);
    expect(["MA.cb", "MACB.17", "MA1.44"].map((id) => value(input, id))).toEqual(["0", "0", "0"]);
    const person = new Evaluation(rules, input).result().people[0]!;
    expect(person.questions.filter((id) => id === "maHome" || id.startsWith("maCb"))).toEqual([]);
  });

  it("counts a married head of household's spouse on Schedule HC line 1c, unless they lived apart all year", () => {
    // Line 1c's spouse is every filer's, "if living in the same household at any point during the year"; only a
    // separate return adds the spouse's dependents and AGI (Schedule HC instructions (2025), lines 1c and 2).
    expect(value(golden("ma-married-hoh-lived-together-first-half"), "MAHC.1c")).toBe("4");
    const apart = changed("ma-married-hoh-lived-together-first-half", { answers: { p1: { livedApartAllYear: true } } });
    expect(["MAHC.1c", "MAHC.2"].map((id) => value(apart, id))).toEqual(["3", "59000"]);
  });

  it("counts a taxable code G distribution in the circuit breaker's income once, as Form 1 line 4 takes it", () => {
    // Schedule CB line 5 is the pensions and IRA distributions Form 1 doesn't tax: their gross amounts less lines 4 and 9.
    // An in-plan Roth rollover (code G) has its taxable amount in box 2a, which line 4 takes; a direct rollover (box 2a
    // 0) is no income. The senior homeowner at the cap, retired: a pension of $50,000 ($10,000 taxable) and a $20,000
    // in-plan Roth rollover make total income $70,800, whose 10% is more than the $6,000 of real estate tax.
    const pension = (id: string, boxes: Record<string, string>): InputSlip => ({ id, person: "p1", type: "R", issuer: "Example Retirement Plan", boxes });
    const retired = (add: InputSlip[]) => changed("ma-senior-homeowner-cap", {
      answers: { p1: { hasWages: false, hasPension: true, indirectRollover: false, maExemptPension: "0", maPensionOther: false, maPropertyTax: "6000" } },
      slips: [...golden("ma-senior-homeowner-cap").slips.filter((slip) => slip.type !== "W2"), pension("r1", { "1": "50000", "2A": "10000", "7A": "7" }), ...add],
    });
    const inPlan = retired([pension("r2", { "1": "20000", "2A": "20000", "7A": "G" })]);
    expect(["MA1.4", "MACB.5", "MACB.7", "MA1.44"].map((id) => value(inPlan, id))).toEqual(["30000", "40000", "70800", "0"]);
    const direct = retired([pension("r2", { "1": "20000", "2A": "0", "7A": "G" })]);
    expect(["MA1.4", "MACB.5", "MACB.7"].map((id) => value(direct, id))).toEqual(["10000", "40000", "50800"]);
  });

  it("takes off Schedule B and Schedule Y no more of an amount than the forms show of it", () => {
    // Massachusetts bond interest is part of the tax-exempt interest (Forms 1099-INT box 8, 1099-DIV box 12), a fund's
    // U.S. and Massachusetts obligations part of its dividends (box 1a), and household goods part of the gifts other than
    // by cash or check (federal Schedule A line 12): an answer over its whole takes nothing more off.
    const dividends = (answers: Record<string, string>) => changed("ma-dividends-excess-exemptions", {
      answers: { p1: { hasInterest: true, ...answers } },
      add: [{ id: "i1", person: "p1", type: "INT", issuer: "Example Municipal Fund", boxes: { "8": "1000" } }],
    });
    expect(["MAB.6a", "MAB.7", "MA1.28"].map((id) => value(dividends({ maExemptInterest: "1000" }), id))).toEqual(["1000", "100000", "4745"]);
    expect(["MAB.6a", "MAB.7", "MA1.28"].map((id) => value(dividends({ maExemptInterest: "101000" }), id))).toEqual(["1000", "100000", "4745"]);
    expect(["MAB.6a", "MAB.7"].map((id) => value(dividends({ maExemptDividends: "150000" }), id))).toEqual(["100000", "1000"]);
    const goods = changed("ma-itemized-joint", { answers: { p1: { maHouseholdGoods: "5000" } } });
    expect([value(goods, "SA.12"), value(goods, "MAY.9c")]).toEqual(["400", "5000"]);
  });

  it("counts the age 65 exemption from December 31, not the federal day before the birthday", () => {
    // Born January 1, 1962: 65 federally for 2026, but not 65 before January 1, 2027 for Massachusetts.
    const input = golden("ma-born-january-1-1962");
    expect(value(input, "MA1.2cn")).toBe("0");
    input.people[0]!.birthDate = "1961-12-31";
    expect([value(input, "MA1.2cn"), value(input, "MA1.2c")]).toEqual(["1", "700"]);
  });

  it("works out the tax from the table up to $24,000, by its rows of $50, and at 5% over it", () => {
    const at = (wages: string) => {
      const input = changed("ma-single", {
        slips: [{ id: "w1", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": wages, "2": "0", "4": "0", "5": wages, "6": "0", "15": "MA", "16": wages, "17": "0" } }],
        answers: { p1: { hasInterest: false, maRentPaid: "0", maCommuterCosts: "0" } },
      });
      return [value(input, "MA1.21"), value(input, "MA1.22")];
    };
    // Line 21 is the wages less the $4,400 exemption: "more than $0, not more than $9": $0; then $1 to $50: $1.
    expect(at("4409")).toEqual(["9", "0"]);
    expect(at("4410")).toEqual(["10", "1"]);
    expect(at("4450")).toEqual(["50", "1"]);
    // $51 is in the row $50 to $100: 5% of $75, $3.75, rounds to $4.
    expect(at("4451")).toEqual(["51", "4"]);
    expect(at("28400")).toEqual(["24000", "1199"]);
    expect(at("28401")).toEqual(["24001", "1200"]);
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const cases: [string, EngineInput, string, string][] = [
      [
        "a part-year resident (the shared refusal, in Massachusetts's words)",
        changed("ma-single", { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Massachusetts all of 2026: you file Form 1-NR/PY, which Taxi doesn't prepare",
        "MA1.28",
      ],
      [
        "a W-2 without box 16",
        changed("ma-single", { add: [{ id: "w9", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000", "15": "MA" } }] }),
        "A Form W-2 shows wages in box 1 but no Massachusetts wages in box 16. Form 1 line 3 takes the wages Massachusetts taxes from box 16, which can differ from box 1: enter box 16 at Confirm, or ask your employer for it",
        "MA1.28",
      ],
      [
        "a spouse's W-2 without box 16",
        changed("ma-joint", { add: [{ id: "w9", person: "p2", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000", "15": "MA" } }] }),
        "A Form W-2 of your spouse's shows wages in box 1 but no Massachusetts wages in box 16. Form 1 line 3 takes the wages Massachusetts taxes from box 16, which can differ from box 1: enter box 16 at Confirm, or ask the employer for it",
        "MA1.28",
      ],
      [
        // W-2 by W-2 (tax check SUG-11160, Q4): box 16 entered as 0 beside a W-2 whose box 16 is right would drop wages.
        "a W-2 whose box 16 is below its box 1, beside one whose isn't",
        changed("ma-single", { add: [{ id: "w9", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000", "15": "MA", "16": "0" } }] }),
        "A Massachusetts Form W-2 shows less in box 16 (Massachusetts wages) than in box 1. Form 1 line 3 takes the wages Massachusetts taxes from box 16: check box 16 against the form at Confirm. If it is right as printed, because your employer left a bicycle commuting or moving expense reimbursement out of your Massachusetts wages, Taxi doesn't prepare this return yet",
        "MA1.28",
      ],
      [
        "a spouse's W-2 whose box 16 is below its box 1",
        changed("ma-joint", { add: [{ id: "w9", person: "p2", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000", "15": "MA", "16": "760" } }] }),
        "A Massachusetts Form W-2 of your spouse's shows less in box 16 (Massachusetts wages) than in box 1. Form 1 line 3 takes the wages Massachusetts taxes from box 16: check box 16 against the form at Confirm. If it is right as printed, because the employer left a bicycle commuting or moving expense reimbursement out of your spouse's Massachusetts wages, Taxi doesn't prepare this return yet",
        "MA1.28",
      ],
      [
        "another state's government pension",
        changed("ma-retirees-joint", { answers: { p1: { maPensionOther: true } } }),
        "A pension from another state's or its cities' or towns' retirement system, or a plan you paid into with contributions Massachusetts taxed, changes the amount Massachusetts taxes (Form 1 line 4, Schedule Y line 13), which Taxi doesn't work out yet",
        "MA1.28",
      ],
      [
        "coverage for part of the year",
        changed("ma-single", { answers: { p1: { maCoverage: "partYear" } } }),
        "You didn't have health insurance that met Massachusetts's minimum creditable coverage all of 2026. Whether you owe the penalty depends on Schedule HC's income, affordability and exemption tests, which Taxi doesn't work out yet",
        "MA1.28",
      ],
      [
        "a spouse without coverage",
        changed("ma-joint", { answers: { p2: { maCoverage: "none" } } }),
        "Your spouse didn't have health insurance that met Massachusetts's minimum creditable coverage all of 2026. Whether you owe the penalty depends on Schedule HC's income, affordability and exemption tests, which Taxi doesn't work out yet",
        "MA1.28",
      ],
      [
        "the 4% surtax",
        golden("ma-surtax-single"),
        "Your Massachusetts taxable income is over $1,107,750, so the 4% surtax applies (Schedule 4% Surtax), and the Department of Revenue requires a return with the surtax to be filed, and its tax paid, electronically. Taxi prints returns to mail, so it doesn't prepare this one",
        "MA1.28",
      ],
      [
        "a separate return of spouses who lived together, the spouse's return not prepared here",
        (() => {
          const input = golden("ma-separate");
          input.people = input.people.filter((person) => person.id === "p1");
          input.slips = input.slips.filter((slip) => slip.person === "p1");
          delete input.answers.p2;
          return input;
        })(),
        "You file separately and lived with your spouse during 2026: Schedule HC (line 2) adds your spouse's federal AGI to yours, and Form 1 (lines a and b) your spouse's federal income and AGI if you lived together in the last 6 months of 2026, which Taxi has only when it prepares both returns together. Add your spouse to this year to prepare both",
        "MA1.28",
      ],
      [
        "the items Form 1 doesn't cover",
        changed("ma-single", { answers: { p1: { maOtherItems: true } } }),
        "Taxi's Massachusetts return doesn't cover the items you said apply: credits on Schedule CMS (such as the lead paint, septic system or solar and wind credits), the Child and Family Tax Credit for a spouse who can't care for themselves, the college tuition or undergraduate student loan interest deduction, adoption agency fees, the organ donation deduction, or income excluded for a disabled firefighter or police officer or under a tax treaty",
        "MA1.28",
      ],
      [
        "gifts to charity over half of federal AGI, on Schedule Y line 9c",
        golden("ma-gifts-over-half-of-agi-refused"),
        "Your gifts to charity are more than 50% of your federal AGI. Massachusetts deducts them (Schedule Y line 9c) under the Internal Revenue Code as it was on January 1, 2024, whose 60% limit for cash gifts covers only years before 2026, so in 2026 they are limited to 50% of AGI and the rest carries over, which Taxi doesn't work out yet",
        "MAY.9c",
      ],
      [
        "the circuit breaker for a homeowner's multi-family building, on Schedule CB",
        changed("ma-senior-homeowner-cap", { answers: { p1: { maCbComplex: true } } }),
        "Taxi doesn't work out the senior circuit breaker credit (Schedule CB) yet when it needs your share of the real estate tax on a multi-family or mixed-use building or on more than one acre, or a separate computation for each home you lived in during 2026, as after a move within Massachusetts",
        "MA1.44",
      ],
      [
        "the circuit breaker after a move within Massachusetts",
        golden("ma-senior-moved-refused"),
        "Taxi doesn't work out the senior circuit breaker credit (Schedule CB) yet when it needs your share of the real estate tax on a multi-family or mixed-use building or on more than one acre, or a separate computation for each home you lived in during 2026, as after a move within Massachusetts",
        "MA1.44",
      ],
    ];
    for (const [name, input, message, line] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
        expect(value(input, line)).toBeNull();
        expect(value(input, "MA1.54")).toBeNull();
      });
    }

    it("a W-2 whose box 16 is below its box 1 is refused beside one with box 16 and no box 1, which doesn't hide it", () => {
      const masked = changed("ma-single", {
        add: [
          { id: "w8", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "0", "5": "0", "15": "MA", "16": "500" } },
          { id: "w9", person: "p1", type: "W2", issuer: "Example Shop", boxes: { "1": "1000", "5": "1000", "15": "MA", "16": "600" } },
        ],
      });
      expect(unhandled(masked)).toContain(
        "A Massachusetts Form W-2 shows less in box 16 (Massachusetts wages) than in box 1. Form 1 line 3 takes the wages Massachusetts taxes from box 16: check box 16 against the form at Confirm. If it is right as printed, because your employer left a bicycle commuting or moving expense reimbursement out of your Massachusetts wages, Taxi doesn't prepare this return yet",
      );
    });

    it("a W-2 whose box 16 is above its box 1 isn't refused, as Massachusetts wages can be more than federal ones", () => {
      const more = changed("ma-single", { add: [{ id: "w9", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000", "15": "MA", "16": "1200" } }] });
      expect(unhandled(more)).toEqual([]);
      expect(Number(value(more, "MA1.3")) - Number(value(golden("ma-single"), "MA1.3"))).toBe(1200);
    });

    it("the circuit breaker's refusal leaves the tax worked out, and a renter in an apartment building isn't asked about the building", () => {
      const moved = golden("ma-senior-moved-refused");
      expect([value(moved, "MA1.28"), value(moved, "MACB.21"), value(moved, "MA1.44")]).toEqual(["1353", null, null]);
      expect(new Evaluation(rules, golden("ma-seniors-renters")).result().people[0]!.questions).not.toContain("maCbComplex");
    });

    it("a refused return still shows Form 1's lines before the refusal", () => {
      const gifts = golden("ma-gifts-over-half-of-agi-refused");
      expect([value(gifts, "MA1.10"), value(gifts, "MAW.agi"), value(gifts, "MA1.38")]).toEqual(["60000", "60000", "1250"]);
      // $1 less is deducted in full, $300 more than the federal return after its floor.
      expect(unhandled(golden("ma-gifts-half-of-agi"))).toEqual([]);
    });
  });

  describe("names on Finish what Taxi doesn't work out", () => {
    it("the excess Paid Family and Medical Leave contributions, with two Massachusetts employers over the wage base", () => {
      const pfml = "The worksheet for Form 1 line 49, excess Paid Family and Medical Leave contributions";
      const two = changed("ma-single", {
        add: [{ id: "w8", person: "p1", type: "W2", issuer: "Example Labs", boxes: { "1": "150000", "2": "30000", "4": "9300", "5": "150000", "6": "2175", "15": "MA", "16": "150000", "17": "7000" } }],
      });
      expect(toAdd(two).map((each) => each.form)).toContain(pfml);
      expect(toAdd(two).find((each) => each.form === pfml)!.why).toContain("($848.70)");
      expect(toAdd(golden("ma-single")).map((each) => each.form)).not.toContain(pfml);
    });

    it("a W-2's dependent care benefits over $5,000, for box 16 to include", () => {
      const care = "A corrected Form W-2 from your employer, if its box 16 leaves out dependent care benefits over $5,000";
      const input = changed("ma-single", {
        slips: golden("ma-single").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "6000" } } : slip)),
        answers: { p1: { paidForCare: false } },
      });
      expect(toAdd(input).map((each) => each.form)).toContain(care);
      expect(toAdd(golden("ma-single")).map((each) => each.form)).not.toContain(care);
    });

    it("a copy of Form 8332 with Form 1, when line 46 counts a child released to you", () => {
      // TIR 24-4, §II.A: a noncustodial parent claiming the Child and Family Tax Credit attaches the release (Code §152(e)(2)).
      const form8332 = "If Form 1 line 46 counts a child whose other parent released the claim to you: a copy of Form 8332 (or of the pages of the decree or agreement that release the child), enclosed with Form 1";
      const child = (releasedToYou: string) => {
        const input = golden("ma-single");
        input.family.dependants = [{
          id: "d1", name: "Mia Ito", birthDate: "2018-04-04",
          answers: {
            relationship: "child", monthsWithYou: "3", grossIncome: "0", supportedByYou: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true,
            hasSSN: true, fullTimeStudent: false, disabled: false, releasedToYou, parentsApart: true, parentsCustody: true, livedWithOther: "taxpayer", placedInYear: "no",
          },
        }];
        return input;
      };
      expect(value(child("form8332"), "MA1.46a")).toBe("1");
      expect(toAdd(child("form8332")).map((each) => each.form)).toContain(form8332);
      expect(value(child("no"), "MA1.46a")).toBe("0");
      expect(toAdd(child("no")).map((each) => each.form)).not.toContain(form8332);
      expect(toAdd(golden("ma-hoh-two-children")).map((each) => each.form)).not.toContain(form8332);
    });

    it("that Form 1 isn't required at $8,000 of Massachusetts gross income or less, though Taxi prepared it", () => {
      const evaluation = new Evaluation(rules, golden("ma-dependent-student"));
      expect(evaluation.line("p1", "MA.required").value?.toString()).toBe("0");
      expect(notesOf(rules, evaluation, "p1", "finish").some((note) => /Massachusetts's filing requirement doesn't ask you to file Form 1/.test(note))).toBe(true);
      expect(notesOf(rules, new Evaluation(rules, golden("ma-single")), "p1", "finish").some((note) => /Massachusetts's filing requirement/.test(note))).toBe(false);
    });
  });
});

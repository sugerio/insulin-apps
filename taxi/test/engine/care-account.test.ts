import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The 2025 care credit with care paid through a dependent care account, a grace-period carryover with no box 10, and a
// claimable filer's disabled child (incident SUG-6952, fix SUG-8394; the figures and cases are SUG-6953's). The golden
// cases hold the lines; this file holds what they can't: the questions each return asks, what is refused or warned
// about, and what Form 2441 and Form IT-216 print for each person.

const rules = rulesFor("us", 2025)!;
const golden = (name: string): EngineInput => goldenInput(`us-2025/${name}`);

function print(input: EngineInput): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  const self = input.people.find((person) => person.role === "self")!.id;
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  return fillForms(rules, evaluation, self, personalFacts(evaluation.input, self, { joint }));
}
const formOf = (filled: FilledForm[], id: string) => filled.find((each) => each.form.id === id);
/** What a form has at a place: an amount as text, a count's or a name's text, or "X" for a tick; undefined for blank. */
function at(form: FilledForm, key: string): string | undefined {
  const amount = form.amounts.find((each) => each.key === key);
  if (amount) return amount.value.toString();
  const mark = form.marks.find((each) => each.key === key);
  return mark ? (mark.kind === "tick" ? "X" : mark.text) : undefined;
}
/** Each person's row of a form's line 2 (Form 2441) or line 3 (IT-216): first name and amount, in order. */
const rows = (form: FilledForm, count: number) => Array.from({ length: count }, (_, index) => [at(form, `firstName@${index + 1}`), at(form, `expenses@${index + 1}`)]);
const without = (input: EngineInput, dependant: string, question: string): EngineInput => {
  const copy = structuredClone(input);
  delete copy.family.dependants.find((each) => each.id === dependant)!.answers![question];
  return copy;
};

describe("the 2025 care credit with a dependent care account (SUG-8394)", () => {
  it("asks what the account paid for each qualifying person with care only when Part III applies", () => {
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().dependants.map((each) => each.questions.includes("careAccountPaid"));
    // Box 10 (case 1, two children), a carryover with no box 10 (case 10): asked for each person with care.
    expect(asked(golden("ny-nyc-hoh-care-account-paid-younger"))).toEqual([true, true]);
    expect(asked(golden("ny-hoh-carryover-no-box10"))).toEqual([true]);
    // No benefits and no carryover: not asked.
    expect(asked(golden("ny-nyc-hoh-care"))).toEqual([false]);
    const noCarryover = golden("ny-hoh-carryover-no-box10");
    noCarryover.answers.p1!.careBenefitsCarriedOver = "0";
    expect(asked(noCarryover)).toEqual([false]);
    // Not for someone who isn't a qualifying person: a claimable filer's child who can care for themselves (case 4's
    // second child), even with benefits.
    const claimable = golden("ny-claimable-disabled-child");
    claimable.slips[0]!.boxes["10"] = "1000";
    claimable.family.dependants[0]!.answers!.careAccountPaid = "1000";
    expect(asked(claimable)).toEqual([true, false]);
    // Unanswered, it is missing (it has no usual answer): the return waits for it.
    // The child is a U.S. citizen, as the Empire State child credit asks of a child with an SSN (SUG-9189).
    const paid = golden("ny-hoh-care-account-paid");
    paid.family.dependants[0]!.answers!.nyCitizenOrNational = true;
    const unanswered = new Evaluation(rules, without(paid, "d1", "careAccountPaid")).result();
    expect(unanswered.dependants[0]!.missing.map((each) => each.question)).toEqual(["careAccountPaid"]);
    expect(unanswered.people[0]!.lines.find((line) => line.id === "F1040.24")!.status).toBe("missing");
  });

  it("offers the smaller of line 15 and the care, with one person in care", () => {
    const suggest = (input: EngineInput) => input.family.dependants.map((each) => new Evaluation(rules, input).line(each.id, "DEP.careAccountSuggest").value?.toString());
    expect(rules.questions.get("careAccountPaid")!.suggest).toBe("DEP.careAccountSuggest");
    // $5,000 of care and $2,000 of benefits; $4,000 of care and a $1,500 carryover.
    expect(suggest(golden("ny-hoh-care-account-paid"))).toEqual(["2000"]);
    expect(suggest(golden("ny-hoh-carryover-no-box10"))).toEqual(["1500"]);
    // Two persons in care: nothing is offered, as the split isn't known.
    expect(suggest(golden("ny-hoh-carryover-under-limit"))).toEqual(["0", "0"]);
  });

  it("refuses more than the person's care, and warns when the answers don't add up to the benefits", () => {
    const over = golden("ny-hoh-care-account-paid");
    over.family.dependants[0]!.answers!.careAccountPaid = "5000.01";
    const result = new Evaluation(rules, over).result().people[0]!;
    expect(result.unhandled).toEqual([
      "The care a dependent care account paid for someone can't be more than their care: check it on their card on Personal info",
    ]);
    expect(result.lines.find((line) => line.id === "F1040.24")!.value).toBeNull();
    // Up to the care, it is taken.
    const all = golden("ny-hoh-care-account-paid");
    all.family.dependants[0]!.answers!.careAccountPaid = "5000";
    expect(new Evaluation(rules, all).result().people[0]!.unhandled).toEqual([]);
    // The answers add up to min(line 15, the care): no warning. Otherwise a warning, and the return is still worked out.
    const warned = (input: EngineInput) => findHints(rules, input).filter((hint) => hint.id === "careAccountTotal").map((hint) => hint.amount?.value);
    expect(warned(golden("ny-hoh-care-account-paid"))).toEqual([]);
    expect(warned(golden("ny-hoh-care-account-paid-short"))).toEqual(["500"]);
    expect(warned(all)).toEqual(["5000"]);
    expect(new Evaluation(rules, golden("ny-hoh-care-account-paid-short")).line("p1", "IT201.64").value?.toString()).toBe("400");
  });

  it("asks whether a child under 13 can care for themselves, with no as the usual answer", () => {
    const input = golden("ny-nyc-hoh-care");
    delete input.family.dependants[0]!.answers!.cantCareForSelf;
    const result = new Evaluation(rules, input).result();
    expect(result.dependants[0]!.questions).toContain("cantCareForSelf");
    expect(result.dependants[0]!.estimates).toEqual([expect.objectContaining({ question: "cantCareForSelf", assumed: false })]);
    expect(rules.questions.get("cantCareForSelf")!.help).toMatch(/while you paid for their care/);
    expect(rules.questions.get("careExpenses")!.help).toMatch(/turned 13 in 2025 and can care for themselves, only care before their birthday/);
  });

  it("doesn't ask whether a child can care for themselves when you paid for no care, in New York City too", () => {
    // A New York City return with federal AGI of $30,000 or less and a child under 4 works out line 24: with no care paid,
    // it holds no question about the child, so the return still prints.
    const input = golden("ny-nyc-hoh-care");
    input.answers.p1!.paidForCare = false;
    delete input.family.dependants[0]!.answers!.careExpenses;
    delete input.family.dependants[0]!.answers!.cantCareForSelf;
    const result = new Evaluation(rules, input).result();
    expect(result.dependants[0]!.questions).not.toContain("cantCareForSelf");
    expect(result.dependants[0]!.estimates).toEqual([]);
    expect(result.people[0]!.estimates).toEqual([]);
    expect(result.people[0]!.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(new Evaluation(rules, input).line("p1", "IT216.24").value?.toString()).toBe("0");
  });

  it("asks for the 2024 carryover with no box 10, and reaches Part III by it alone", () => {
    const input = golden("ny-hoh-carryover-no-box10");
    const result = new Evaluation(rules, input).result();
    expect(result.people[0]!.questions).toContain("careBenefitsCarriedOver");
    // Line 14 stays tied to line 12: what was lost or carried forward isn't asked without box 10.
    expect(result.people[0]!.questions).not.toContain("careBenefitsForfeited");
    expect(new Evaluation(rules, input).line("p1", "US.carePartIII").value?.toString()).toBe("1");
  });

  it("asks about care when a dependant didn't live with you, so a carryover alone is taxed", () => {
    // Case 10's filer, whose child lived with the other parent: not a qualifying person, but the grace-period money
    // that paid for the care is a benefit for 2025 with no qualified expenses (Form 2441, lines 13 to 26).
    const input = golden("ny-hoh-carryover-no-box10");
    input.family.dependants[0]!.answers!.monthsWithYou = "3";
    input.family.dependants[0]!.answers!.placedInYear = "no";
    // Their other parent is their custodial parent and released nothing to the filer (IRC 21(e)(5)), so the care isn't
    // for a qualifying person either way.
    input.family.dependants[0]!.answers!.releasedToYou = "no";
    input.family.dependants[0]!.answers!.careSpecialRule = "other";
    input.answers.p1!.paidHalfOfHome = false;
    delete input.family.dependants[0]!.answers!.careAccountPaid;
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.result().people[0]!.questions).toEqual(expect.arrayContaining(["paidForCare", "careBenefitsCarriedOver"]));
    expect(["F2441.2", "F2441.13", "F2441.16", "F2441.25", "F2441.26", "F1040.1e", "F2441.11"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual([
      "0", "1500", "0", "0", "1500", "1500", "0",
    ]);
    expect(evaluation.result().dependants[0]!.questions).not.toContain("careAccountPaid");
    // A return with no dependant at all and no box 10 isn't asked about care.
    const alone = golden("ny-hoh-carryover-no-box10");
    alone.family.dependants = [];
    expect(new Evaluation(rules, alone).result().people[0]!.questions).not.toContain("paidForCare");
  });

  it("refuses a taxable carryover alone on a joint return, and takes one that is all excluded", () => {
    // Case 3's couple with no box 10 and a $6,000 carryover: $1,000 of it taxable, whose earned income it is isn't known.
    const joint = golden("ny-joint-care-taxable-benefits");
    for (const slip of joint.slips) delete slip.boxes["10"];
    joint.answers.p1!.careBenefitsCarriedOver = "6000";
    const refused = new Evaluation(rules, joint).result().people[0]!;
    expect(refused.unhandled).toEqual([expect.stringMatching(/^Filing jointly, 2024 dependent care benefits used in 2025's grace period are partly taxable/)]);
    // $3,000 carried over, all of it excluded: nothing to share, and the credit is worked out.
    joint.answers.p1!.careBenefitsCarriedOver = "3000";
    for (const [id, paid] of [["d1", "1500"], ["d2", "1500"], ["d3", "0"]] as const) joint.family.dependants.find((each) => each.id === id)!.answers!.careAccountPaid = paid;
    const evaluation = new Evaluation(rules, joint);
    expect(evaluation.result().people[0]!.unhandled).toEqual([]);
    expect(["F2441.25", "F2441.26", "F2441.31", "F2441.3"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["3000", "0", "3000", "3000"]);
  });

  it("prints column (d) and column C for each person, 0 for one the account paid in full", () => {
    const cases: [string, (string | undefined)[][], (string | undefined)[][]][] = [
      ["ny-nyc-hoh-care-account-paid-younger", [["Lina", "1000"], ["Omar", "3000"]], [["Lina", "1000"], ["Omar", "3000"]]],
      ["ny-hoh-care-account-paid", [["Ben", "3000"]], [["Ben", "3000"]]],
      ["ny-joint-care-taxable-benefits", [["Ida", "2000"], ["Jon", "2000"], ["Kit", "3000"]], [["Ida", "0"], ["Jon", "0"], ["Kit", "2000"]]],
      ["ny-hoh-carryover-over-limit", [["Ole", "666.67"], ["Pia", "2333.33"]], [["Ole", "0"], ["Pia", "2000"]]],
      ["ny-hoh-carryover-under-limit", [["Ole", "2000"], ["Pia", "2000"]], [["Ole", "2000"], ["Pia", "2000"]]],
      ["ny-hoh-carryover-no-box10", [["Axel", "2500"]], [["Axel", "2500"]]],
      // Cents: column (d) to the cent, column C rounded for each person.
      ["ny-hoh-care-account-paid-cents", [["Ben", "1500.5"], ["Zia", "500.5"]], [["Ben", "1501"], ["Zia", "501"]]],
      // The answers add up to $500, less than line 28 ($2,000): line 28 is shared by the care, $1,500 and $500.
      ["ny-hoh-care-account-paid-short", [["Ben", "1500"], ["Zia", "500"]], [["Ben", "3000"], ["Zia", "500"]]],
    ];
    for (const [name, columnD, columnC] of cases) {
      const filled = print(golden(name));
      const f2441 = formOf(filled, "F2441")!;
      expect(rows(f2441, columnD.length), name).toEqual(columnD);
      expect(rows(formOf(filled, "IT216")!, columnC.length), name).toEqual(columnC);
      // Column (d) adds up to line 30.
      const total = Dec.sum(f2441.amounts.filter((amount) => amount.key.startsWith("expenses@")).map((amount) => amount.value));
      expect(total.toString(), name).toBe(at(f2441, "30"));
    }
  });

  it("splits line 28 so that column (d) is never below 0 and adds up to line 30, whatever the answers", () => {
    const base = golden("ny-hoh-carryover-over-limit");
    const lines = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return { shares: input.family.dependants.map((each) => evaluation.line(each.id, "DEP.careNetExpenses").value!), line30: evaluation.line("p1", "F2441.30").value! };
    };
    // Answers that disagree with the benefits ($5,000 excluded): all on one, too little, nothing, uneven cents, and more
    // than the care (refused, but the split still holds).
    for (const [ole, pia] of [["4000", "4000"], ["4000", "0"], ["0", "0"], ["100", "50"], ["3333.33", "1.01"], ["0.01", "4000"], ["9000", "0"], ["9000", "9000"]] as const) {
      const input = structuredClone(base);
      input.family.dependants[0]!.answers!.careAccountPaid = ole;
      input.family.dependants[1]!.answers!.careAccountPaid = pia;
      const { shares, line30 } = lines(input);
      for (const share of shares) {
        expect(share.lt(Dec.ZERO), `${ole}, ${pia}`).toBe(false);
        expect(share.gt(Dec.from("4000")), `${ole}, ${pia}`).toBe(false);
      }
      expect(Dec.sum(shares).toString(), `${ole}, ${pia}`).toBe(line30.toString());
    }
  });

  it("prints Part III for a carryover with no box 10, line 12 as 0", () => {
    const f2441 = formOf(print(golden("ny-hoh-carryover-no-box10")), "F2441")!;
    expect(["12", "13", "14", "15", "16", "17", "25", "26", "28", "29", "30", "31", "3", "11"].map((key) => at(f2441, key))).toEqual([
      "0", "1500", "0", "1500", "4000", "1500", "1500", "0", "1500", "1500", "2500", "1500", "1500", "300",
    ]);
    expect(at(f2441, "line22No")).toBe("X");
    const it216 = formOf(print(golden("ny-hoh-carryover-no-box10")), "IT216")!;
    expect(["3a", "3b", "5", "14"].map((key) => at(it216, key))).toEqual(["2500", "1500", "1500", "300"]);
    // California: Form 2441's Part III, and FTB 3506 from its line 3.
    const california = print(golden("ca-hoh-carryover-no-box10"));
    expect(["12", "13", "31", "3"].map((key) => at(formOf(california, "F2441")!, key))).toEqual(["0", "1500", "1500", "1500"]);
    expect(at(formOf(california, "F3506")!, "12")).toBe("102");
    // Without Part III, line 12 stays blank.
    expect(at(formOf(print(golden("care-one-child")), "F2441")!, "12")).toBeUndefined();
  });

  it("lists only the persons line 2 counts: not a claimable filer's child who can care for themselves", () => {
    const filled = print(golden("ny-claimable-disabled-child"));
    const f2441 = formOf(filled, "F2441")!;
    expect([...rows(f2441, 2), [at(f2441, "disabled@1")]]).toEqual([["Remy", "4000"], [undefined, undefined], [undefined]]);
    expect(rows(formOf(filled, "IT216")!, 2)).toEqual([["Remy", "4000"], [undefined, undefined]]);
    // Not claimable, Lou is a qualifying child too.
    const notClaimable = golden("ny-claimable-disabled-child");
    notClaimable.answers.p1!.canBeClaimed = false;
    expect(rows(formOf(print(notClaimable), "F2441")!, 2)).toEqual([["Remy", "4000"], ["Lou", "2000"]]);
    // A claimable filer's child who can care for themselves: no qualifying person, nothing printed.
    expect(formOf(print(golden("ny-claimable-child-not-disabled")), "F2441")).toBeUndefined();
    // The disabled child of 2 in New York City, of a claimable filer: listed, and on line 23.
    const nyc = print(golden("ny-nyc-claimable-disabled-child-under-4"));
    expect(rows(formOf(nyc, "IT216")!, 1)).toEqual([["Ava", "3000"]]);
    expect(["23", "24"].map((key) => at(formOf(nyc, "IT216")!, key))).toEqual(["3000", "792"]);
  });

  it("ticks column (c) for a person who can't care for themselves only at 14 or older", () => {
    const tick = (birthDate: string) => {
      const input = golden("ny-disabled-child-counted-once");
      input.family.dependants[0]!.birthDate = birthDate;
      return at(formOf(print(input), "F2441")!, "disabled@1");
    };
    // 10 and 13 on December 31 (care may have been only before the 13th birthday): unticked; 14: ticked.
    expect([tick("2015-05-05"), tick("2012-05-05"), tick("2011-05-05")]).toEqual([undefined, undefined, "X"]);
  });

  it("notes on the worksheet that New York's Worksheet 1 takes the plan's limit as $5,000 with a carryover", () => {
    const note = (name: string) => new Evaluation(rules, golden(name)).line("p1", "NYS.carePlanLimit").value?.toString();
    expect([note("ny-hoh-carryover-over-limit"), note("ny-hoh-carryover-no-box10"), note("ny-hoh-care-account-paid")]).toEqual(["1", "1", "0"]);
  });
});

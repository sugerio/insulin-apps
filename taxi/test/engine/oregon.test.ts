import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";

// Oregon's 2026 resident return (rules/us/2026/states/or/, SUG-12285, from SUG-11011's figures): what its golden cases
// don't show. Each of Oregon's own refusals (R-OR1, R-OR2, R-OR4 to R-OR7, and Canada's tax) stops the printing, once for
// the return; its filing requirement holds at Table 1's edges; a spouse filing separately is read from their own return or
// asked about; the Kids Credit's Part B adds back a loss over $20,000; its questions are asked only where they change the
// return; its forms are named by the Oregon Department of Revenue while they aren't out; and its notes are said where they
// apply.

const rules = rulesFor("us", 2026)!;
const oregon = rules.states.find((state) => state.code === "OR")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A federal golden case (a Florida resident's) moved to Oregon, with the residency question answered. */
function moved(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name);
  return {
    ...input,
    people: input.people.map((person) => ({ ...person, province: "OR" })),
    answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, livedInStateAllYear: true, ...answers[id] }])),
  };
}

/** A case's input with each W-2's wages (boxes 1, 3, 5 and 16) and Oregon tax withheld (box 17) set, and no other slip. */
function wages(input: EngineInput, amounts: Record<string, [string, string]>): EngineInput {
  return {
    ...input,
    slips: input.slips
      .filter((slip) => slip.type === "W2" && amounts[slip.person] !== undefined)
      .map((slip) => {
        const [wage, withheld] = amounts[slip.person]!;
        return { ...slip, boxes: { ...slip.boxes, "1": wage, "3": wage, "5": wage, "16": wage, "2": "0", "4": "0", "6": "0", "17": withheld } };
      }),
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

/** One spouse of a separate return alone in the year, as the person preparing, with the federal questions such a return asks. */
function alone(name: string, personId: string, answers: Answers = {}): EngineInput {
  const input = golden(name);
  return {
    ...input,
    people: input.people.filter((each) => each.id === personId).map((each) => ({ ...each, role: "self" as const })),
    slips: input.slips.filter((slip) => slip.person === personId),
    answers: { [personId]: { ...input.answers[personId], spouseItemizes: false, separateSpouseBoxes: false, ...answers } },
  };
}

describe("Oregon's 2026 return (Form OR-40)", () => {
  it("is prepared beside the federal return for an Oregon resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("or-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Oregon", "0", "41"],
    ]);
    expect(evaluation.line("p1", "OR.net").value?.toString()).toBe("-41");
    // Living in Florida: no Oregon return, and no Oregon question asked.
    const florida = golden("or-single");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^or[A-Z]/.test(id))).toEqual([]);
  });

  it("puts a joint Form OR-40 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("or-joint-children"));
    expect(evaluation.line("p1", "OR40.33").value?.toString()).toBe("7900");
    expect(evaluation.line("p1", "OR40.6e").value?.toString()).toBe("5");
    expect(evaluation.line("p2", "OR.return").value?.toString()).toBe("0");
    for (const id of ["OR40.7", "OR40.6e", "OR40.33", "ORFTW.11", "OR40.17", "OR40.47"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Oregon");
  });

  it("takes the tax from the table's row middle below $50,000, and from the chart from $50,000", () => {
    // $49,999 is in the row $49,900 to $50,000: $678 + 8.75% of $38,550 = $4,051.125, so $4,051. From $50,000, chart S:
    // "$4,056 plus 8.75% of excess over $50,000" up to and including $125,000, then "$10,618 plus 9.9% of excess over
    // $125,000" (Figures §5, SUG-12912). Its $4,056 is 50 cents over the brackets' $678 + 8.75% of $38,600, $4,055.50.
    expect(lineOf(golden("or-tax-table-49999"), "OR40.19")).toBe("49999");
    expect(lineOf(golden("or-tax-table-49999"), "OR40.20")).toBe("4051");
    expect(lineOf(golden("or-tax-chart-50000"), "OR40.19")).toBe("50000");
    expect(lineOf(golden("or-tax-chart-50000"), "OR40.20")).toBe("4056");
    // $50,006: the chart's $4,056.525 is $4,057, where the brackets' $4,056.025 would be $4,056.
    const over = wages(golden("or-tax-chart-50000"), { p1: ["57657", "0"] });
    expect(lineOf(over, "OR40.19")).toBe("50006");
    expect(lineOf(over, "OR40.20")).toBe("4057");
    // Exactly $125,000 is "not over $125,000": $4,056 + 8.75% of $75,000 = $10,618.50, so $10,619.
    expect(lineOf(golden("or-tax-chart-125000"), "OR40.19")).toBe("125000");
    expect(lineOf(golden("or-tax-chart-125000"), "OR40.20")).toBe("10619");
    // $90 is in the row $50 to $100: 4.75% of $75, $3.5625, so $4.
    expect(lineOf(golden("or-dependent-student"), "OR40.19")).toBe("90");
    expect(lineOf(golden("or-dependent-student"), "OR40.20")).toBe("4");
  });

  // Figures §1, Table 1: gross income more than the amount for the filing status and the boxes, or a federal return
  // required; a return under it is filed for the Oregon tax withheld or a refundable credit.
  it("requires the return over Table 1's amount, or with a federal return required, and says when it doesn't", () => {
    const single = (wage: string, withheld = "0") => wages(golden("or-single", { p1: { qualifyingChildOfOther: "no" } }), { p1: [wage, withheld] });
    expect(lineOf(single("8155"), "OR.filingThreshold")).toBe("8155");
    expect(lineOf(single("8155"), "OR.required")).toBe("0");
    expect(lineOf(single("8156"), "OR.required")).toBe("1");
    // Married filing jointly, both 65 or older: two boxes, $18,310.
    const couple = (wage: string) => {
      const input = wages(golden("or-joint-children"), { p1: [wage, "0"] });
      return {
        ...input,
        people: input.people.map((each) => ({ ...each, birthDate: each.role === "self" ? "1955-03-03" : "1956-04-04" })),
        family: { ...input.family, dependants: [] },
        answers: Object.fromEntries(Object.entries(input.answers).map(([id, each]) => [id, { ...each, orSeniorMedical: "0" }])),
      };
    };
    expect(lineOf(couple("18310"), "OR40.17boxes")).toBe("2");
    expect(lineOf(couple("18310"), "OR.filingThreshold")).toBe("18310");
    expect(lineOf(couple("18310"), "OR.required")).toBe("0");
    expect(lineOf(couple("18311"), "OR.required")).toBe("1");
    // Someone another can claim: the larger of $1,350 and earned income plus $450, up to the standard deduction, $2,910.
    const student = (wage: string) => wages(golden("or-dependent-student"), { p1: [wage, "0"] });
    expect(lineOf(student("2000"), "OR.filingThreshold")).toBe("2450");
    expect(lineOf(student("2000"), "OR.required")).toBe("0");
    expect(lineOf(student("3000"), "OR.filingThreshold")).toBe("2910");
    expect(lineOf(student("3000"), "OR.required")).toBe("1");
    // Married filing separately: the federal return is required from $5 of gross income, so Oregon's is too, under its
    // $8,155.
    const separate = wages(alone("or-separate", "p2"), { p2: ["5000", "0"] });
    expect(lineOf(separate, "OR.filingThreshold", "p2")).toBe("8155");
    expect(lineOf(separate, "OR.federalRequired", "p2")).toBe("1");
    expect(lineOf(separate, "OR.required", "p2")).toBe("1");
    // With $4 of gross income (Chart A's $5 not reached), neither is required.
    const under = wages(alone("or-separate", "p2"), { p2: ["4", "0"] });
    expect(lineOf(under, "OR.federalRequired", "p2")).toBe("0");
    expect(lineOf(under, "OR.required", "p2")).toBe("0");
    // Under Table 1 with only Oregon tax withheld: prepared all the same, and Finish says to file it to get it back.
    const withheld = single("5000", "100");
    const evaluation = new Evaluation(rules, withheld);
    expect(evaluation.line("p1", "OR.files").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "OR.required").value?.toString()).toBe("0");
    // $100 withheld, and the earned income credit: 14% of the federal $382.50, $54.
    expect(evaluation.line("p1", "OR40.37").value?.toString()).toBe("54");
    expect(evaluation.line("p1", "OR40.47").value?.toString()).toBe("154");
    expect(notesOf(rules, evaluation, "p1", "finish")).toContain(
      "Oregon's filing requirement doesn't ask you to file Form OR-40 for 2026: Taxi prepared it all the same. File it to get back Oregon tax withheld, or a refundable Oregon credit, on it",
    );
  });

  // Figures §2: filing separately, the spouse's exemption (6b) when the spouse had no income and nobody can claim them,
  // and a $0 standard deduction when the other spouse itemizes on their Oregon return.
  it("asks about a spouse whose separate return Taxi doesn't prepare, and reads one it does", () => {
    // Ana alone, married filing separately, $52,000 of AGI.
    const ana = (answers: Answers) => alone("or-separate", "p2", answers);
    expect(asked(ana({}), "p2")).toEqual(expect.arrayContaining(["orSpouseNoIncome", "orSpouseItemizes"]));
    expect(lineOf(ana({ orSpouseNoIncome: false }), "OR40.6b", "p2")).toBe("0");
    expect(lineOf(ana({ orSpouseNoIncome: false }), "OR40.25", "p2")).toBe("263");
    expect(lineOf(ana({ orSpouseNoIncome: true }), "OR40.6b", "p2")).toBe("1");
    expect(lineOf(ana({ orSpouseNoIncome: true }), "OR40.25", "p2")).toBe("526");
    // A spouse who itemizes on their Oregon return: no standard deduction, and no itemized deductions of Ana's own.
    expect(lineOf(ana({ orSpouseItemizes: false }), "OR40.17", "p2")).toBe("2910");
    expect(lineOf(ana({ orSpouseItemizes: true }), "OR40.17", "p2")).toBe("0");
    expect(lineOf(ana({ orSpouseItemizes: true }), "OR40.18", "p2")).toBe("0");
    // Both returns prepared here: neither question is asked, the spouse's return answers them.
    const both = golden("or-separate");
    for (const who of ["p1", "p2"]) for (const id of ["orSpouseNoIncome", "orSpouseItemizes"]) expect(asked(both, who), `${who} ${id}`).not.toContain(id);
    expect(lineOf(both, "OR40.6b", "p2")).toBe("0");
    // Sam itemizes $10,500 for Oregon ($8,000 of mortgage interest and $2,500 of property tax), more than both standard
    // deductions together: Sam itemizes, and Ana's standard deduction is $0. Ana, with nothing to itemize, doesn't.
    const itemizer = golden("or-itemized-oregon-only");
    const samItemizes: EngineInput = {
      ...both,
      slips: [...both.slips, ...itemizer.slips.filter((slip) => slip.type === "F1098").map((slip) => ({ ...slip, id: "p1-1098-0" }))],
      answers: {
        ...both.answers,
        p1: { ...both.answers.p1, ...Object.fromEntries(Object.entries(itemizer.answers.p1!).filter(([id]) => /^(item|mortgage|hasItemized)/.test(id))) },
      },
    };
    expect(lineOf(samItemizes, "ORA.33")).toBe("10500");
    expect(lineOf(samItemizes, "OR.itemizes")).toBe("1");
    expect(lineOf(samItemizes, "OR40.16")).toBe("10500");
    expect(lineOf(samItemizes, "OR.itemizes", "p2")).toBe("0");
    expect(lineOf(samItemizes, "OR40.17", "p2")).toBe("0");
    expect(lineOf(samItemizes, "OR40.18", "p2")).toBe("0");
    // Ana claims no itemized deduction on line 16, so her return names no Schedule OR-A.
    expect(formsNotOut(rules, new Evaluation(rules, samItemizes), "p2").find((each) => each.agency === "Oregon Department of Revenue")!.forms).toEqual([
      "Form OR-40, Oregon Individual Income Tax Return for Full-year Residents",
    ]);
    // Without Sam's itemizing, Ana keeps her $2,910.
    expect(lineOf(both, "OR40.17", "p2")).toBe("2910");
    // One spouse itemizes and the other doesn't (SUG-12912): Ana's only item is $1,000 of cash gifts. Itemized, Schedule
    // OR-A gives her $740 ($1,000 less 0.5% of $52,000); not itemized, her standard deduction is $0, as Sam itemizes, but
    // she subtracts the federal $1,000 for gifts by people who don't itemize (code 393). Sam alone itemizing deducts the
    // most together: Ana's tax is $3,797, not the $3,824 of both itemizing.
    const anaGifts: EngineInput = {
      ...samItemizes,
      answers: {
        ...samItemizes.answers,
        p2: {
          ...samItemizes.answers.p2, hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0",
          itemMortgageOther: "0", itemCashGifts: "1000", itemNoncashGifts: "0", cashGiftsNot12f: "no", itemizedNotTaken: "no",
        },
      },
    };
    expect(lineOf(anaGifts, "ORA.33", "p2")).toBe("740");
    expect(lineOf(anaGifts, "OR.separateSpouse")).toBe("740");
    expect(lineOf(anaGifts, "OR.separateSelf")).toBe("11500");
    expect(lineOf(anaGifts, "OR.itemizes")).toBe("1");
    expect(lineOf(anaGifts, "OR.itemizes", "p2")).toBe("0");
    expect(lineOf(anaGifts, "OR40.17", "p2")).toBe("0");
    expect(lineOf(anaGifts, "ORASC.B393", "p2")).toBe("1000");
    expect(lineOf(anaGifts, "OR40.19", "p2")).toBe("47057");
    expect(lineOf(anaGifts, "OR40.20", "p2")).toBe("3797");
    // Her spouse's return elsewhere, itemizing for Oregon: she itemizes only if Schedule OR-A is more than the $1,000.
    const anaGiftsAlone = alone("or-separate", "p2", { ...anaGifts.answers.p2, orSpouseItemizes: true });
    expect(lineOf(anaGiftsAlone, "OR.itemizes", "p2")).toBe("0");
    expect(lineOf(anaGiftsAlone, "OR40.17", "p2")).toBe("0");
    expect(lineOf(anaGiftsAlone, "ORASC.B393", "p2")).toBe("1000");
    // Sam itemizes only $4,000 of property tax, under both standard deductions together ($5,820), but Ana has no income
    // for a standard deduction to take off: Sam itemizes, and Ana loses nothing (Codex's review).
    const anaNoIncome: EngineInput = {
      ...samItemizes,
      slips: samItemizes.slips.filter((slip) => slip.person === "p1" && slip.type !== "F1098"),
      answers: {
        ...samItemizes.answers,
        p1: { ...samItemizes.answers.p1, itemRealEstateTax: "4000" },
        p2: { ...samItemizes.answers.p2, hasInterest: false, hasWages: false, canBeClaimed: false },
      },
    };
    expect(lineOf(anaNoIncome, "ORA.33")).toBe("4000");
    expect(lineOf(anaNoIncome, "OR.deductible", "p2")).toBe("0");
    expect(lineOf(anaNoIncome, "OR.itemizes")).toBe("1");
    expect(lineOf(anaNoIncome, "OR40.18")).toBe("4000");
    expect(lineOf(anaNoIncome, "OR40.17", "p2")).toBe("0");
    // With $2,500 of it, Sam's standard deduction is larger: neither itemizes.
    const smaller: EngineInput = { ...anaNoIncome, answers: { ...anaNoIncome.answers, p1: { ...anaNoIncome.answers.p1, itemRealEstateTax: "2500" } } };
    expect(lineOf(smaller, "OR.itemizes")).toBe("0");
    expect(lineOf(smaller, "OR40.18")).toBe("2910");
    // With Sam's mortgage interest back ($12,000 in all), both itemize; Ana, with no income and nobody claiming her, gives
    // Sam her exemption.
    const anaNoIncomeSamItemizes: EngineInput = { ...anaNoIncome, slips: samItemizes.slips.filter((slip) => slip.person === "p1") };
    expect(lineOf(anaNoIncomeSamItemizes, "OR.itemizes")).toBe("1");
    expect(lineOf(anaNoIncomeSamItemizes, "OR.spouseNoIncome")).toBe("1");
    expect(lineOf(anaNoIncomeSamItemizes, "OR40.6b")).toBe("1");
    // Any income of hers is read from its source, not from line 9, which a loss could net to $0: $2,000 of interest.
    const anaInterest: EngineInput = {
      ...anaNoIncomeSamItemizes,
      slips: [...anaNoIncomeSamItemizes.slips, { id: "p2-int-1", person: "p2", type: "INT", issuer: "Example Bank", boxes: { "1": "2000" } }],
      answers: { ...anaNoIncomeSamItemizes.answers, p2: { ...anaNoIncomeSamItemizes.answers.p2, hasInterest: true } },
    };
    expect(lineOf(anaInterest, "OR.spouseIncome")).toBe("1");
    expect(lineOf(anaInterest, "OR.spouseNoIncome")).toBe("0");
  });

  it("counts a spouse's severe disability box filing jointly, and only at federal AGI of $100,000 or less", () => {
    const couple = golden("or-retirees-joint", { p2: { orSevereDisability: true } });
    expect(lineOf(couple, "OR.severeSpouse")).toBe("1");
    expect(lineOf(couple, "OR40.6b")).toBe("2");
    expect(lineOf(couple, "OREX.2")).toBe("1");
    expect(lineOf(couple, "OR40.25")).toBe("789");
    expect(asked(couple, "p2")).toContain("orSevereDisability");
    // Over $100,000 of federal AGI the question isn't asked.
    expect(asked(golden("or-fed-sub-125000"))).not.toContain("orSevereDisability");
    expect(asked(golden("or-exemption-credit-100000"))).toContain("orSevereDisability");
    expect(asked(golden("or-exemption-credit-100001"))).not.toContain("orSevereDisability");
  });

  // Figures §6, the Kids Credit worksheet's line 3 (Part B): losses over $20,000 and excluded foreign earned income are
  // added back to the qualifying income. In Taxi's scope it is always 0: the federal return refuses a Schedule C loss
  // (self-employment.yaml SC.31), a capital loss is at most $3,000, and someone who excludes foreign earned income lived
  // abroad, so didn't live in Oregon all year (ST.scopeResidency).
  it("keeps the Kids Credit's Part B at 0: a Schedule C loss over $20,000 is refused before it reaches Oregon", () => {
    const loss = golden("or-kids-credit-full", {
      p1: { hasSelfEmployment: true, businessIncome: "1000", businessExtras: "none", businessAdvertising: "0", businessCar: "0", businessContractLabor: "0", businessInsurance: "0", businessProfessional: "0", businessOffice: "0", businessRent: "0", businessSupplies: "0", businessTravel: "0", businessMeals: "0", businessUtilities: "0", businessOtherExpenses: "26000", notaryFees: false },
    });
    expect(unhandled(loss)).toContain("A business loss (Schedule C) isn't worked out by this app yet");
    expect(lineOf(loss, "ORKC.3")).toBeNull();
    expect(lineOf(loss, "OR40.38")).toBeNull();
    // A profit leaves it at 0.
    const profit = golden("or-kids-credit-full", {
      p1: { hasSelfEmployment: true, businessIncome: "1000", businessExtras: "none", businessAdvertising: "0", businessCar: "0", businessContractLabor: "0", businessInsurance: "0", businessProfessional: "0", businessOffice: "0", businessRent: "0", businessSupplies: "0", businessTravel: "0", businessMeals: "0", businessUtilities: "0", businessOtherExpenses: "0", notaryFees: false },
    });
    expect(lineOf(profit, "S1.3")).toBe("1000");
    expect(lineOf(profit, "ORKC.3")).toBe("0");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages only, under 66, no tax-exempt interest, no Form 1099-R, nothing to itemize, single.
    const single = asked(golden("or-single"));
    expect(single).toEqual(expect.arrayContaining(["orSevereDisability", "orAdjustments", "orCredits", "orEstimatedPayments", "orPriorYearRefundApplied"]));
    for (const id of ["orOtherStateInterest", "orSeniorMedical", "orItemNonOregonTax", "orFederalPension", "orSpouseNoIncome", "orSpouseItemizes", "orDisabledChild"]) {
      expect(single, id).not.toContain(id);
    }
    // Tax-exempt interest asks which part is from other states' bonds; 66 or older under the AGI limit asks the medical costs.
    expect(asked(golden("or-senior-blind"))).toEqual(expect.arrayContaining(["orOtherStateInterest", "orSeniorMedical"]));
    // A Form 1099-R pension asks R-OR2's federal pension question; income tax paid not on a form, to itemize, asks its part
    // that isn't Oregon's.
    expect(asked(golden("or-retirees-joint"))).toContain("orFederalPension");
    expect(asked(golden("or-itemized-local-tax"))).toContain("orItemNonOregonTax");
    expect(asked(golden("or-itemized-joint"))).not.toContain("orItemNonOregonTax");
    // The spouse of a joint return answers their own refusal questions, not the payments.
    expect(asked(golden("or-joint-children"), "p2")).toEqual(expect.arrayContaining(["orAdjustments", "orCredits"]));
    expect(asked(golden("or-joint-children"), "p2")).not.toContain("orEstimatedPayments");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's, Virginia's and South Carolina's help does", () => {
    expect(rules.questions.get("orOtherStateInterest")!.help).toContain(
      "nor bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa, which aren't a state's",
    );
  });

  // Figures §8: each refusal stops the printing, the person's own and, filing jointly, the spouse's, once for the return.
  const refusals: [string, () => EngineInput, string, Answers, string][] = [
    ["R-OR2 (an addition or subtraction)", () => golden("or-joint-children"), "orAdjustments", { orAdjustments: true }, "You have income Oregon adds or subtracts, or a credit Oregon allows, on Schedule OR-ASC"],
    ["R-OR2 (a credit)", () => golden("or-joint-children"), "orCredits", { orCredits: true }, "You have income Oregon adds or subtracts, or a credit Oregon allows, on Schedule OR-ASC"],
  ];
  for (const [id, base, question, yes, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const before = base();
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], ...yes } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        // The return isn't worked out from its tax on (line 20), nor its balance.
        for (const line of ["OR40.20", "OR40.31", "OR40.47", "OR40.46"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  /** A refusal's reason, once, stopping the printing and the return from line 20 on. */
  function refuses(input: EngineInput, reason: string) {
    expect(unhandled(input).filter((each) => each === reason)).toHaveLength(1);
    expect(blockers(input).p1).toContain(reason);
    for (const line of ["OR40.20", "OR40.31", "OR40.47", "OR40.46"]) expect(lineOf(input, line), line).toBeNull();
  }

  it("refuses a federal pension for service before October 1991 (R-OR2), asked with a Form 1099-R", () => {
    refuses(
      golden("or-retirees-joint", { p1: { orFederalPension: true } }),
      "You have income Oregon adds or subtracts, or a credit Oregon allows, on Schedule OR-ASC (a federal pension for service before October 1991, military pay, an Oregon college savings or ABLE account, and the like), which Taxi doesn't work out yet",
    );
  });

  it("refuses the working family household and dependent care credit (R-OR1) under 300% of the poverty guideline", () => {
    // Head of household, $40,000, a household of 2: under $64,920.
    const care = moved("care-one-child");
    const reason = "You paid for care so you could work or study: Oregon's working family household and dependent care credit (Schedule OR-WFHDC) may lower your Oregon tax, and Taxi doesn't prepare it yet";
    expect(lineOf(care, "OR.household")).toBe("2");
    refuses(care, reason);
    // Without care, none.
    expect(unhandled(golden("or-hoh-children"))).toEqual([]);
  });

  it("refuses the retirement income credit (R-OR4) where it may apply: 62 or older, with a pension and little social security", () => {
    const reason = "You may qualify for Oregon's retirement income credit, which needs your household income: Taxi doesn't prepare it yet";
    // The retirees have $36,000 of social security, over $15,000: no credit.
    expect(unhandled(golden("or-retirees-joint"))).toEqual([]);
    // With no social security and $20,000 of pension and IRA income it may apply.
    const input = golden("or-retirees-joint");
    input.slips = input.slips.filter((slip) => slip.type !== "SSA").map((slip) => (slip.type === "R" || slip.type === "RIRA" ? { ...slip, boxes: { ...slip.boxes, "1": "10000", "2A": "10000" } } : slip));
    input.answers = Object.fromEntries(Object.entries(input.answers).map(([id, each]) => [id, { ...each, hasSocialSecurity: false }]));
    expect(lineOf(input, "F1040.6a")).toBe("0");
    refuses(input, reason);
    // Both 61 at the end of the year: none.
    const younger = { ...input, people: input.people.map((each) => ({ ...each, birthDate: "1965-06-06" })) };
    expect(unhandled(younger)).not.toContain(reason);
  });

  it("refuses the Kids Credit of a parent who released a child's exemption (R-OR5)", () => {
    const reason = "Oregon's Kids Credit may be yours for a child whose exemption you released to the other parent, and Taxi doesn't claim it in that case yet";
    const input = golden("or-separate-eic-child");
    // Married filing separately: no Kids Credit, so no refusal; as head of household with the child released, it is.
    expect(unhandled(input)).toEqual([]);
    const released = golden("or-kids-credit-full");
    released.family = {
      ...released.family,
      dependants: released.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, releasedToOther: true } })),
    };
    expect(lineOf(released, "DEP.releasedAway", released.family.dependants[0]!.id)).toBe("1");
    refuses(released, reason);
  });

  it("refuses Oregon's earned income credit for ITIN filers (R-OR6) under the federal credit's limit", () => {
    const reason = "Oregon has an earned income credit for filers and children with ITINs (Schedule OR-EIC-ITIN), which Taxi doesn't prepare yet";
    // An ITIN, $9,000 of wages, no child: under the federal limit for no child.
    refuses(moved("eic-filer-without-ssn-no-child"), reason);
    // An ITIN, $38,000 of wages: over it, so prepared (or-itin).
    expect(unhandled(golden("or-itin"))).toEqual([]);
    expect(unhandled(moved("tips-without-ssn"))).toEqual([]);
  });

  it("refuses Schedule OR-A when the federal limit in the 37% bracket may reach it (R-OR7)", () => {
    const reason = "The federal limit on itemized deductions for income in the 37% bracket also applies to Oregon's Schedule OR-A, and Taxi doesn't work it out for Oregon yet";
    const top = moved("itemized-limit-top-bracket");
    expect(lineOf(top, "OR.itemizes")).toBe("1");
    refuses(top, reason);
    // An itemizer under the bracket's start isn't refused.
    expect(unhandled(golden("or-itemized-joint"))).toEqual([]);
  });

  it("takes income from Canada from federal AGI, and refuses any foreign income tax, which Oregon may subtract (code 311) under line 10's limit", () => {
    // The federal gate's Yes and the Canadian income card (SUG-11455), with nothing in it but the amounts.
    const card = (amounts: Answers): Answers => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
    });
    const reason = "Income tax paid to a foreign country, such as Canada's or the foreign tax on a Form 1099-DIV or 1099-INT, may be subtracted on your Oregon return (Schedule OR-ASC, subtraction code 311, foreign income tax), which Taxi doesn't work out";
    // Interest, dividends and a Canadian employer's wages with no Canadian tax: in federal AGI, so on line 7, and nothing
    // refused.
    const single = golden("or-single");
    for (const [amounts, more] of [
      [{ canadianInterest: "1000" }, 1000],
      [{ canadianDividends: "2000", canadianQualifiedDividends: "2000" }, 2000],
      [{ canadianWages: "6000" }, 6000],
    ] as const) {
      const input = golden("or-single", { p1: card(amounts) });
      expect(Number(lineOf(input, "OR40.7")) - Number(lineOf(single, "OR40.7")), JSON.stringify(amounts)).toBe(more);
      expect(unhandled(input)).toEqual([]);
    }
    // Canada's 15% on dividends, and Canada's tax on wages: Oregon may subtract it, line 10 being under $8,750.
    expect(Number(lineOf(single, "OR40.10"))).toBeLessThan(8750);
    refuses(golden("or-single", { p1: card({ canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" }) }), reason);
    refuses(golden("or-single", { p1: card({ canadianWages: "20000", canadianWagesTax: "2500" }) }), reason);
    // On a joint return, the spouse's Canadian tax too, once for the return (line 10 is $5,143 of $8,750).
    refuses(golden("or-joint-children", { p2: card({ canadianWages: "20000", canadianWagesTax: "2500" }) }), reason);
    // Line 10 already at $8,750: the subtraction is 0 (OR-17, Part C's "Stop"), so nothing is refused.
    const atLimit = golden("or-ira-early", { p1: card({ canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" }) });
    expect(lineOf(atLimit, "OR40.10")).toBe("8750");
    expect(unhandled(atLimit)).toEqual([]);
    // Any country's tax, credited without Form 1116: a fund's foreign tax on a Form 1099-DIV (box 7) is refused too
    // (Taxi Lead, SUG-12912), and with line 10 at $8,750 it isn't.
    const fund = (input: EngineInput): EngineInput => ({
      ...input,
      answers: { ...input.answers, p1: { ...input.answers.p1, hasDividends: true, nomineeAmounts: false } },
      slips: [...input.slips, { id: "p1-div-fund", person: "p1", type: "DIV", issuer: "Example World Index Fund", boxes: { "1A": "2000", "1B": "1500", "7": "120" } }],
    });
    expect(lineOf(fund(single), "S3.1")).toBe("120");
    refuses(fund(single), reason);
    expect(unhandled(fund(golden("or-ira-early")))).toEqual([]);
    // Under the flat $8,750, whatever the income: line 10 phased out to 0 at $275,000 of AGI is refused.
    const high = fund(golden("or-single-high-earner"));
    expect(lineOf(high, "OR40.10")).toBe("0");
    refuses(high, reason);
  });

  it("refuses what every state's return refuses, in Oregon's words", () => {
    const partYear = golden("or-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Oregon all of 2026: you file Form OR-40-P or Form OR-40-N, which Taxi doesn't prepare"]);
    const otherState = golden("or-single");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "WA" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Schedule OR-ASC, code 802 or 815) on your Oregon return");
    const twoStates = golden("or-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.role === "spouse" ? { ...each, province: "WA" } : each));
    expect(unhandled(twoStates).join("\n")).toContain("your Oregon return is then Form OR-40-P or Form OR-40-N, or a return apart from your spouse's");
  });

  it("names its forms by the Oregon Department of Revenue while they aren't out, Schedules OR-ASC and OR-A where they apply", () => {
    const agency = (input: EngineInput, personId = "p1") => formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Oregon Department of Revenue");
    expect(agency(golden("or-single"))).toEqual({ agency: "Oregon Department of Revenue", forms: ["Form OR-40, Oregon Individual Income Tax Return for Full-year Residents"] });
    expect(agency(golden("or-tips"))!.forms).toEqual([
      "Form OR-40, Oregon Individual Income Tax Return for Full-year Residents",
      "Schedule OR-ASC, Oregon Adjustments for Form OR-40 Filers",
    ]);
    expect(agency(golden("or-itemized-joint"))!.forms).toEqual([
      "Form OR-40, Oregon Individual Income Tax Return for Full-year Residents",
      "Schedule OR-A, Oregon Itemized Deductions",
    ]);
    // The non-itemizer's gifts take Schedule OR-ASC (code 393), not Schedule OR-A.
    expect(agency(golden("or-gifts-non-itemizer"))!.forms).toEqual([
      "Form OR-40, Oregon Individual Income Tax Return for Full-year Residents",
      "Schedule OR-ASC, Oregon Adjustments for Form OR-40 Filers",
    ]);
    // The spouse of a joint return has none of their own; no Oregon form is drawn.
    expect(agency(golden("or-joint-children"), "p2")).toBeUndefined();
    expect([...rules.forms.keys()].filter((id) => /^OR(40|ASC|A|ADDDEP)/.test(id))).toEqual([]);
  });

  it("says its notes where they apply: the records of a disability, underpayment interest, an ITIN", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(oregon, stateJoint(oregon, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    const severe = "Keep the letter from a licensed physician that describes the disability with your tax records";
    const child = "Keep the eligibility statement and the cover sheet of the child's IEP or IFSP with your tax records";
    const interest = "Oregon may charge interest for underpaying estimated tax (Form OR-10)";
    const itin = "If you have an ITIN instead of a Social Security number, write it wherever Form OR-40 asks for your Social Security number";
    expect(notes(golden("or-severe-disability"))).toContain(severe);
    expect(notes(golden("or-senior-blind"))).not.toContain(severe);
    expect(notes(golden("or-disabled-child"))).toContain(child);
    expect(notes(golden("or-hoh-children"))).not.toContain(child);
    // $8,695 to pay, and $41.
    expect(notes(golden("or-single-high-earner"))).toContain(interest);
    expect(notes(golden("or-single"))).not.toContain(interest);
    expect(notes(golden("or-single"))).not.toContain(itin);
    expect(notes(golden("or-single", { p1: { hasValidSSN: false, tin: "itin" } }))).toContain(itin);
  });

  it("says what is left to do by hand, the local taxes it doesn't prepare, and where and when to mail it", () => {
    for (const text of [oregon.toDo.alone, oregon.toDo.joint, oregon.mail, oregon.finish, oregon.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(oregon.mail).toContain("April 15, 2027");
    expect(oregon.mail).toContain("PO Box 14555, Salem OR 97309-0940");
    expect(oregon.mail).toContain("PO Box 14700, Salem OR 97309-0930");
    expect(oregon.mail).toContain("in the same envelope (don't use a payment voucher)");
    expect(oregon.mail).toContain("October 15, 2027 to file, but not to pay");
    for (const tax of ["Metro Supportive Housing Services tax", "Multnomah County Preschool for All tax", "the Arts Tax", "Form OR-TM or OR-LTD", "Form OR-STI"]) {
      expect(oregon.disclosures, tax).toContain(tax);
    }
    expect(oregon.disclosures).toContain("Oregon gives a credit for contributions to Oregon candidates, parties and political action committees");
  });
});

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";

// Kentucky's 2026 resident return (rules/us/2026/states/ky/, SUG-12265, from SUG-11012's figures): what its golden cases
// don't show. Each of Kentucky's refusals (R-KY1 to R-KY10) and the three every state's return makes stop the printing,
// once per return, the person's and, on a joint return, the spouse's; a joint federal return gets Filing Status 2 or 3,
// whichever has the smaller line 26 (on a tie, 3), and separate ones Filing Status 4; the family size tax credit and the
// filing requirement hold at their edges; the Kentucky National Guard credit is each member's own; its questions are
// asked only where they change the return; its forms are named by the Kentucky Department of Revenue while they aren't
// out, and none is drawn.

const rules = rulesFor("us", 2026)!;
const kentucky = rules.states.find((state) => state.code === "KY")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** Another state's golden case moved to Kentucky: its people, its forms' state boxes, and Kentucky's answers in its state's place. */
function moved(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name);
  const state = /^(co|va|nc|il|ga|ma|nj|oh|pa|ny|ca|sc|az)[A-Z]/;
  return {
    ...input,
    people: input.people.map((person) => ({ ...person, province: "KY" })),
    slips: input.slips.map((slip) => ({
      ...slip,
      boxes: Object.fromEntries(Object.entries(slip.boxes).map(([box, value]) => [box, /^[A-Z]{2}$/.test(value) && ["15", "14", "6"].includes(box) ? "KY" : value])),
    })),
    answers: Object.fromEntries(
      Object.entries(input.answers).map(([id, given]) => [
        id,
        {
          ...Object.fromEntries(Object.entries(given).filter(([key]) => !state.test(key))),
          livedInStateAllYear: true,
          livedApartAllYear: false,
          kyExemptInterest: "0",
          kyActiveDutyPay: "0",
          kyEstimatedPayments: "0",
          kyGovernmentPension: false,
          kyOtherAdditions: false,
          kyOtherSubtractions: false,
          kyOtherCredits: false,
          kyTuitionCredit: false,
          kyNotMainHomeInterest: "0",
          kyUseTax: "0",
          kySpouseShareIncome: "0",
          kySpouseItemizes: false,
          kyNationalGuard: false,
          ...answers[id],
        },
      ]),
    ),
  };
}

/** The input with each W-2's wages (boxes 1, 3, 5 and 16) of a person set. */
function wages(input: EngineInput, person: string, amount: string): EngineInput {
  return {
    ...input,
    slips: input.slips.map((slip) =>
      slip.type === "W2" && slip.person === person ? { ...slip, boxes: { ...slip.boxes, "1": amount, "3": amount, "5": amount, "16": amount } } : slip,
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
/** The worksheet's Kentucky notes of the person preparing: what is left to do, then the notes of the lines that are 1. */
const worksheetNotes = (input: EngineInput) => {
  const evaluation = new Evaluation(rules, input);
  const line = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(kentucky, stateJoint(kentucky, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
};

describe("Kentucky's 2026 return (Form 740)", () => {
  it("is prepared beside the federal return for a Kentucky resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("ky-single-wages"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Kentucky", "13", "0"],
    ]);
    expect(evaluation.line("p1", "KY.net").value?.toString()).toBe("13");
    // Living in Tennessee: no Kentucky return, and no Kentucky question asked.
    const tennessee = golden("ky-single-wages");
    tennessee.people = tennessee.people.map((each) => ({ ...each, province: "TN" }));
    tennessee.slips = tennessee.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => !["15", "16", "17"].includes(box))) }));
    const elsewhere = new Evaluation(rules, tennessee).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("ky"))).toEqual([]);
  });

  it("puts a combined Form 740 on the return of the person preparing, with the spouse's column on theirs (Filing Status 2)", () => {
    const evaluation = new Evaluation(rules, golden("ky-joint-combined"));
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect(line("KY.status")).toBe("2");
    expect([line("KY740.5"), line("KY740.5", "p2")]).toEqual(["90000", "30000"]);
    expect([line("KY740.10"), line("KY740.10", "p2")]).toEqual(["3360", "3360"]);
    expect(line("KY740.19")).toBe("3964");
    expect([line("KY.fs2Line19"), line("KY.fs3Line19")]).toEqual(["3964", "4082"]);
    expect(line("KY.return", "p2")).toBe("0");
    expect(line("KY.colA", "p2")).toBe("1");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Kentucky");
    expect(worksheetNotes(golden("ky-joint-combined"))).toContain("and prepared the combined return, which owes less");
  });

  it("prepares a joint Form 740 (Filing Status 3) when a column's Kentucky AGI isn't above zero, the spouse's lines then 0", () => {
    const retirees = golden("ky-retirees-joint");
    const evaluation = new Evaluation(rules, retirees);
    expect(evaluation.line("p1", "KY.status").value?.toString()).toBe("3");
    expect(evaluation.line("p1", "KY.fs2Possible").value?.toString()).toBe("0");
    for (const id of ["KY740.5", "KY740.9", "KY740.10", "KYM.9", "KYM.10", "KY740.17", "KY740.18"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(worksheetNotes(retirees)).toContain("A combined return (Filing Status 2) can't owe less here than a joint one, so Taxi prepared the joint return.");
    expect(worksheetNotes(retirees)).not.toContain("which owes less");
  });

  it("prepares the joint Form 740 on a tie, and says so", () => {
    // ky-joint-one-income's spouse with $1 of interest: Filing Status 2 is worked out (Column A's Kentucky AGI is $1), and
    // its line 19 ($1,702.40 rounds to $1,702, and Column A owes nothing) ties the joint return's ($1,702.435, $1,702).
    const input = golden("ky-joint-one-income", { p2: { hasInterest: true } });
    input.slips = [...input.slips, { id: "p2-int-0", person: "p2", type: "INT", issuer: "Example Savings", boxes: { "1": "1" } }];
    const evaluation = new Evaluation(rules, input);
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect([line("KY.fs2Possible"), line("KY.fs2Line19"), line("KY.fs3Line19"), line("KY.status")]).toEqual(["1", "1702", "1702", "3"]);
    expect(line("KY.jointNote")).toBe("1");
    expect(line("KY740.5", "p2")).toBe("0");
    expect(worksheetNotes(input)).toContain("and prepared the joint return, as the combined one doesn't owe less");
    expect(worksheetNotes(input)).toContain("When the two are the same, Taxi prepares the joint return.");
  });

  it("moves to the other spouse's column the part of a person's investment income that is theirs (kySpouseShareIncome)", () => {
    const base = golden("ky-capital-gains-use-tax");
    const given = Number(base.answers.p1!.kySpouseShareIncome ?? 0) + Number(base.answers.p2!.kySpouseShareIncome ?? 0);
    expect(given).toBeGreaterThan(0);
    const none = golden("ky-capital-gains-use-tax", { p1: { kySpouseShareIncome: "0" }, p2: { kySpouseShareIncome: "0" } });
    const b = (input: EngineInput) => Number(lineOf(input, "KY.c5"));
    const a = (input: EngineInput) => Number(lineOf(input, "KY.c5", "p2"));
    expect(b(base) + a(base)).toBe(b(none) + a(none));
    expect(Math.abs(b(base) - b(none))).toBe(given);
    // Asked only of a spouse on a joint return with interest, dividends or capital gains of their own.
    expect(asked(base)).toContain("kySpouseShareIncome");
    expect(asked(golden("ky-joint-combined"))).not.toContain("kySpouseShareIncome");
    expect(asked(golden("ky-single-wages"))).not.toContain("kySpouseShareIncome");
  });

  it("divides one Kentucky Schedule A between the columns by line 9 when both itemize (Schedule A lines 16 to 20)", () => {
    const evaluation = new Evaluation(rules, golden("ky-itemized-joint"));
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect([line("KY.status"), line("KY.itemizes"), line("KY.fs2Itemizes")]).toEqual(["2", "1", "1"]);
    expect([line("KYA.15"), line("KYA.17"), line("KYA.18"), line("KYA.19"), line("KYA.20")]).toEqual(["20150", "0.32", "0.68", "6448", "13702"]);
    expect([line("KY740.10"), line("KY740.10", "p2")]).toEqual(["13702", "6448"]);
  });

  it("takes an uploaded Form 1098 on Kentucky Schedule A without the itemized card, as federal Schedule A does", () => {
    // ky-itemized-not-federal with the card left at No: the Form 1098's $6,000 of interest and $600 of premiums still beat
    // $3,360 (its gifts are the card's, so they go).
    const card = golden("ky-itemized-not-federal", { p1: { hasItemized: false } });
    expect([lineOf(card, "SA.8a"), lineOf(card, "KY.itemizes"), lineOf(card, "KY740.10"), lineOf(card, "KY740.12")]).toEqual(["6000", "1", "6600", "1869"]);
  });

  it("takes the combined return's 0.5% floor on both columns' Kentucky AGI, which each column's rounding can make a dollar less", () => {
    // ky-itemized-joint with $99 more of wages and $0.49 of other states' bond interest each: one column rounds $0.98 to
    // $1 (Kentucky AGI $250,100, a $1,251 floor), each of two rounds $0.49 to $0 ($250,099, a $1,250 floor).
    const input = wages(golden("ky-itemized-joint", { p1: { hasInterest: true }, p2: { hasInterest: true } }), "p1", "170099");
    input.slips = [
      ...input.slips,
      { id: "p1-int-9", person: "p1", type: "INT", issuer: "Example Fund", boxes: { "8": "0.49" } },
      { id: "p2-int-9", person: "p2", type: "INT", issuer: "Example Fund", boxes: { "8": "0.49" } },
    ];
    const evaluation = new Evaluation(rules, input);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("KY.w9"), line("KY.tot9")]).toEqual(["250100", "250099"]);
    expect([line("KY.wFloor"), line("KY.fs2Floor")]).toEqual(["1251", "1250"]);
    // Each status is compared with its own Schedule A: the columns divide the combined return's, a dollar more.
    expect(Number(line("KY.sa2"))).toBe(Number(line("KY.wSA")) + 1);
    expect(Number(line("KY.dedA")) + Number(line("KY.dedB"))).toBe(Number(line("KY.sa2")));
    // Here the joint return ties (line 19 $8,048 each), so it is prepared, with its own floor on the form.
    expect([line("KY.fs2Line19"), line("KY.fs3Line19"), line("KY.status")]).toEqual(["8048", "8048", "3"]);
    expect([line("KYA.floor"), line("KYA.15")]).toEqual(["1251", line("KY.wSA")]);
  });

  it("divides a student loan interest deduction by who paid it, and halves the rest of federal AGI, on a combined return, saying so", () => {
    const input = moved("ma-student-loan-joint");
    const evaluation = new Evaluation(rules, input);
    const line = (id: string, person = "p1") => evaluation.line(person, id).value?.toString();
    expect(line("KY.status")).toBe("2");
    expect(Number(line("S1.21"))).toBeGreaterThan(0);
    expect(line("KY.loanNote")).toBe("1");
    expect(worksheetNotes(input)).toContain("Taxi divided it by what each of you paid. This is Taxi's rule, not Kentucky's.");
    // The columns' line 5 add up to federal AGI, in whole dollars.
    expect(Number(line("KY740.5")) + Number(line("KY740.5", "p2"))).toBe(Math.round(Number(line("F1040.11a"))));
    // A capital loss over the joint return's $3,000 is neither spouse's own item: halved. ky-capital-gains-use-tax with
    // a $10,000 long-term loss instead of the $20,000 gain: $4,000 of net loss on p1's forms ($1,000 of capital gain
    // distributions in it), $3,000 of it in federal AGI.
    const loss = golden("ky-capital-gains-use-tax");
    loss.slips = loss.slips.map((slip) => (slip.id === "p1-b-1" ? { ...slip, boxes: { ...slip.boxes, "1D": "20000", "1E": "30000" } } : slip));
    expect(lineOf(loss, "F1040.7a")).toBe("-3000");
    expect(lineOf(loss, "KY.rest")).toBe("1000");
    expect([lineOf(loss, "KY.status"), lineOf(loss, "KY.restNote")]).toEqual(["2", "1"]);
    expect(worksheetNotes(loss)).toContain("Taxi divided it equally. This is Taxi's rule, not Kentucky's.");
  });

  it("prepares Filing Status 4 for separate federal returns, each with the couple's income for the family size tax credit", () => {
    const evaluation = new Evaluation(rules, golden("ky-separate-low-income"));
    for (const person of ["p1", "p2"]) {
      expect(evaluation.line(person, "KY.status").value?.toString(), person).toBe("4");
      expect(evaluation.line(person, "KY740.20").value?.toString(), person).toBe("2");
      expect(evaluation.line(person, "KYFS.j").value?.toString(), person).toBe("21000");
      expect(evaluation.line(person, "KYFS.decimal").value?.toString(), person).toBe("1");
    }
    // Living apart all year: each counts alone, on their own income.
    const apart = new Evaluation(rules, golden("ky-separate-low-income", { p1: { livedApartAllYear: true }, p2: { livedApartAllYear: true } }));
    expect([apart.line("p1", "KY740.20").value?.toString(), apart.line("p1", "KYFS.j").value?.toString()]).toEqual(["1", "12000"]);
  });

  it("itemizes on both separate returns or on neither, whichever costs less together, and follows a spouse elsewhere who itemizes", () => {
    // ky-separate-low-income's spouses, p1 with $4,000 of mortgage interest on Kentucky Schedule A: $4,000 and $0
    // itemized against $3,360 each standard. p1 saves $22.40 itemizing, p2 loses $117.60: both take the standard deduction.
    const withMortgage = (input: EngineInput, interest: string) => ({
      ...input,
      slips: [...input.slips, { id: "p1-1098-0", person: "p1", type: "F1098", issuer: "Example Mortgage Bank", boxes: { "1": interest, "2": "150000" } }],
    });
    const itemAnswers = {
      hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0",
      mortgageQualifies: "yes", mortgageInsurancePrepaid: "no", itemCashGifts: "0", itemNoncashGifts: "0", cashGiftsNot12f: "no",
      mortgageSharedBorrower: "no", mortgageOverValue: "no", itemizedNotTaken: "no",
    };
    const small = withMortgage(golden("ky-separate-low-income", { p1: itemAnswers }), "4000");
    expect([lineOf(small, "KY.sepBoth"), lineOf(small, "KY.sepItemize"), lineOf(small, "KY740.10"), lineOf(small, "KY740.10", "p2")]).toEqual(["1", "0", "3360", "3360"]);
    // $12,000 of it: p1 saves $302 (its whole tax), p2 loses $117.60: both itemize, p2 with $0.
    const large = withMortgage(golden("ky-separate-low-income", { p1: itemAnswers }), "12000");
    expect([lineOf(large, "KY.sepItemize"), lineOf(large, "KY740.10"), lineOf(large, "KY740.10", "p2")]).toEqual(["1", "12000", "0"]);
    // Spouses who lived apart all year aren't linked (KRS 141.081(4): "a husband and wife living together"): p1 itemizes,
    // p2 keeps $3,360.
    const apart = withMortgage(golden("ky-separate-low-income", { p1: { ...itemAnswers, livedApartAllYear: true }, p2: { livedApartAllYear: true } }), "12000");
    expect([lineOf(apart, "KY.sepBoth"), lineOf(apart, "KY740.10"), lineOf(apart, "KY740.10", "p2")]).toEqual(["0", "12000", "3360"]);
    // A spouse elsewhere: asked whether they itemize only where p1's Schedule A is under $3,360.
    const elsewhere = golden("ky-separate-spouse-elsewhere-refused");
    expect(asked(elsewhere)).toContain("kySpouseItemizes");
    const itemizing = golden("ky-separate-spouse-elsewhere-refused", { p1: { kySpouseItemizes: true } });
    expect([lineOf(itemizing, "KY.spouseItemizes"), lineOf(itemizing, "KY.wItemizes"), lineOf(itemizing, "KY740.10")]).toEqual(["1", "1", "0"]);
    expect(asked(golden("ky-married-filing-separately"))).not.toContain("kySpouseItemizes");
  });

  it("gives the family size tax credit by DOR's rounded rows: $21,227 is in the 10% row for one, $21,228 over it", () => {
    // $21,226.80 is 133% of $15,960: the table rounds it up to $21,227, a dollar the statute's "less than or equal to"
    // leaves out (SUG-11012 §6.1, §12.2).
    const at = wages(golden("ky-fstc-133-percent"), "p1", "21227");
    expect([lineOf(at, "KYFS.j"), lineOf(at, "KYFS.decimal")]).toEqual(["21227", "0.1"]);
    const over = wages(golden("ky-fstc-133-percent"), "p1", "21228");
    expect([lineOf(over, "KYFS.j"), lineOf(over, "KYFS.decimal")]).toEqual(["21228", "0"]);
    // Each table's first row is its family size's threshold amount.
    for (const size of [1, 2, 3, 4]) {
      const table = rules.params.get(`kyFstcSize${size}`)!.value as unknown as { upTo: { toString(): string } | null }[];
      expect(table[0]!.upTo?.toString(), String(size)).toBe(rules.params.get(`kyFstcThreshold${size}`)!.value.toString());
    }
  });

  it("takes modified gross income as the worksheet's line (j): federal AGI at least zero, plus other states' bond interest", () => {
    // ky-fstc-single-100 with no wages, $20,000 of other states' bond interest and a $10,000 loss carryover: federal AGI
    // is -$3,000, so line (a) is 0, (e) $20,000 and (i) $17,000. Line (j), the greater, is $20,000: the 30% row.
    const input = golden("ky-fstc-single-100", { p1: { hasWages: false, hasInterest: true, hasLossCarryover: true, shortLossCarryover: "10000", longLossCarryover: "0" } });
    input.slips = [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Fund", boxes: { "1": "0", "8": "20000" } }];
    expect([lineOf(input, "F1040.11a"), lineOf(input, "KYFS.e"), lineOf(input, "KYFS.i"), lineOf(input, "KYFS.j"), lineOf(input, "KYFS.decimal")]).toEqual(["-3000", "20000", "17000", "20000", "0.3"]);
    // The worksheet names the statute's reading, which doesn't floor federal AGI before adding the interest (Chengjun
    // Yuan's rule for state returns, SUG-12036; tax check SUG-12451, L6), on a return with tax on line 19.
    const statute = "KRS 141.010(23) adds that interest to the federal adjusted gross income itself";
    expect([lineOf(input, "KY740.19"), lineOf(input, "KY.mgiFloorNote")]).toEqual(["477", "1"]);
    expect(worksheetNotes(input)).toContain(statute);
    expect(lineOf(golden("ky-fstc-single-100"), "KY.mgiFloorNote")).toBe("0");
    expect(worksheetNotes(golden("ky-fstc-single-100"))).not.toContain(statute);
    // A separate return counting a living-together spouse's return here: the spouse's federal AGI below zero (a separate
    // return's $1,500 of the loss) with $4,000 of bond interest names it on the return with tax, p1's, and not on p2's,
    // whose Kentucky AGI of $2,500 leaves no tax on line 19.
    const spouse = golden("ky-separate-low-income", { p2: { hasWages: false, hasInterest: true, hasLossCarryover: true, shortLossCarryover: "3000", longLossCarryover: "0" } });
    spouse.slips = [...spouse.slips.filter((slip) => slip.person !== "p2"), { id: "p2-int-0", person: "p2", type: "INT", issuer: "Example Fund", boxes: { "1": "0", "8": "4000" } }];
    expect([lineOf(spouse, "KY740.19", "p2"), lineOf(spouse, "KY.w5", "p2")]).toEqual(["0", "-1500"]);
    expect([lineOf(spouse, "KY.mgiFloorNote"), lineOf(spouse, "KY.mgiFloorNote", "p2")]).toEqual(["1", "0"]);
    expect(lineOf(golden("ky-separate-low-income"), "KY.mgiFloorNote")).toBe("0");
    // A joint return, Filing Status 3 alone (p2 has no income): its federal AGI of -$3,000 with $20,000 of bond interest.
    const joint = golden("ky-joint-one-income", { p1: { hasWages: false, hasInterest: true, hasLossCarryover: true, shortLossCarryover: "3000", longLossCarryover: "0" } });
    joint.slips = [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Fund", boxes: { "1": "0", "8": "20000" } }];
    expect([lineOf(joint, "KY.w5"), lineOf(joint, "KY.fs2Possible"), lineOf(joint, "KY.fs3Line19"), lineOf(joint, "KY.mgiFloorNote")]).toEqual(["-3000", "0", "477", "1"]);
  });

  it("chooses Filing Status 2 or 3 on the tax after the family size tax and care credits (line 26), whose income can differ", () => {
    // ky-fstc-joint-family-four with p2's wages replaced by a $3,000 loss carryover and $10,000 of other states' bond
    // interest: Column A's line 5 is -$3,000, its line 9 $7,000. Filing Status 2's line 19 is less ($1,059 against
    // $1,177), but its worksheet floors Column A's federal AGI at zero: income $40,000 (40%) against the joint return's
    // $37,000 (60%), so the joint return owes less after the credit ($471 against $635).
    const input = golden("ky-fstc-joint-family-four", { p2: { hasWages: false, hasInterest: true, hasLossCarryover: true, shortLossCarryover: "3000", longLossCarryover: "0" } });
    input.slips = [...input.slips.filter((slip) => slip.person !== "p2"), { id: "p2-int-0", person: "p2", type: "INT", issuer: "Example Fund", boxes: { "1": "0", "8": "10000" } }];
    const evaluation = new Evaluation(rules, input);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("KY.fs2Line19"), line("KY.fs3Line19"), line("KY.fs2Mgi"), line("KY.fs3Mgi")]).toEqual(["1059", "1177", "40000", "37000"]);
    expect([line("KY.fs2Line22"), line("KY.fs3Line22"), line("KY.status"), line("KY740.22"), line("KYFS.j")]).toEqual(["635", "471", "3", "471", "37000"]);
    expect([line("KY.fs2Line26"), line("KY.fs3Line26"), line("KY740.26")]).toEqual(["635", "471", "471"]);
    // Filing Status 2's worksheet floored Column A's federal AGI, with bond interest in it: the note names the statute.
    expect(line("KY.mgiFloorNote")).toBe("1");
    // Where the credit takes all of either status's tax, the two are the same: the joint return, as the note says.
    const both = wages(wages(golden("ky-joint-combined"), "p1", "15000"), "p2", "10000");
    expect([lineOf(both, "KY.fs2Line22"), lineOf(both, "KY.fs3Line22"), lineOf(both, "KY.status"), lineOf(both, "KY.jointNote")]).toEqual(["0", "0", "3", "1"]);
    expect(lineOf(both, "KY.mgiFloorNote")).toBe("0");
    // The care credit (line 24) can take both line 22s, which differ: both owe nothing on line 26, a tie, so the joint
    // return (tax check SUG-12451, L5; the golden case ky-combined-care-credit-tie).
    const tie = golden("ky-combined-care-credit-tie");
    expect([lineOf(tie, "KY.fs2Line22"), lineOf(tie, "KY.fs3Line22"), lineOf(tie, "KY740.24")]).toEqual(["254", "372", "420"]);
    expect([lineOf(tie, "KY.fs2Line26"), lineOf(tie, "KY.fs3Line26"), lineOf(tie, "KY.status"), lineOf(tie, "KY.jointNote"), lineOf(tie, "KY.combinedNote")]).toEqual(["0", "0", "3", "1", "0"]);
  });

  // The filing requirement (SUG-11012 §1): a note, not a gate.
  describe("says when Kentucky doesn't require the return, and prepares it all the same", () => {
    const required = (input: EngineInput, person = "p1") => lineOf(input, "KY.required", person);
    it("at modified gross income of $15,960 for one, and requires it at $15,961", () => {
      const at = wages(golden("ky-fstc-single-100"), "p1", "15960");
      expect(lineOf(at, "KYFS.j")).toBe("15960");
      expect(required(at)).toBe("0");
      expect(notesOf(rules, new Evaluation(rules, at), "p1", "finish")).toContain(
        "Kentucky's filing requirement doesn't ask you to file Form 740 for 2026: Taxi prepared it all the same. File it to get back Kentucky tax withheld, or a refundable Kentucky credit, on it",
      );
      expect(required(wages(golden("ky-fstc-single-100"), "p1", "15961"))).toBe("1");
      // Cents count before the form rounds them: $15,960.40 of federal AGI is over $15,960, though line 5 is $15,960.
      const cents = wages(golden("ky-fstc-single-100"), "p1", "15960.40");
      expect(lineOf(cents, "KY740.5")).toBe("15960");
      expect(required(cents)).toBe("1");
    });

    it("at $33,000 for a family of four, and requires it at $33,001", () => {
      const four = (b: string, a: string) => wages(wages(golden("ky-fstc-joint-family-four"), "p1", b), "p2", a);
      expect(lineOf(four("27000", "6000"), "KY740.20")).toBe("4");
      expect(required(four("27000", "6000"))).toBe("0");
      expect(required(four("27001", "6000"))).toBe("1");
    });

    it("on a couple's combined income when they live together, filing separately", () => {
      // $16,000 and $5,000: each over or under one's $15,960, but $21,000 together is under two's $21,640.
      const couple = wages(wages(golden("ky-separate-low-income"), "p1", "16000"), "p2", "5000");
      expect([lineOf(couple, "KYFS.j"), required(couple), required(couple, "p2")]).toEqual(["21000", "0", "0"]);
      const over = wages(wages(golden("ky-separate-low-income"), "p1", "16641"), "p2", "5000");
      expect([required(over), required(over, "p2")]).toEqual(["1", "1"]);
    });

    it("never says so when living with a spouse whose return isn't here, whose income Taxi doesn't have", () => {
      // ky-separate-spouse-elsewhere-refused at $3,000 of wages, prepared (line 19 is 0): under one's $15,960, but the
      // couple's combined income decides.
      const low = wages(golden("ky-separate-spouse-elsewhere-refused"), "p1", "3000");
      expect(required(low)).toBe("1");
      const apart = wages(golden("ky-separate-spouse-elsewhere-refused", { p1: { livedApartAllYear: true } }), "p1", "3000");
      expect(required(apart)).toBe("0");
    });

    it("and requires it when gross income from self-employment is over the threshold, whatever the rest", () => {
      // ky-freelancer-single with $45,000 of supplies: $60,000 of gross receipts, a small profit.
      const input = golden("ky-freelancer-single", { p1: { businessSupplies: "45000" } });
      expect(Number(lineOf(input, "KYFS.j"))).toBeLessThanOrEqual(15960);
      expect(Number(lineOf(input, "KY.seGross"))).toBeGreaterThan(15960);
      expect(required(input)).toBe("1");
    });

    it("on each person's own gross income from self-employment, not a couple's together", () => {
      // KRS 141.180(2)(b): "an individual having ... gross income from self-employment exceeding the threshold amount"
      // (tax check SUG-12399, L3). ky-joint-both-self-employed: each spouse's own Schedule C line 7.
      const input = golden("ky-joint-both-self-employed");
      const own = [Number(lineOf(input, "SC.7")), Number(lineOf(input, "SC.7", "p2"))];
      expect(Math.min(...own)).toBeGreaterThan(0);
      expect(Number(lineOf(input, "KY.seGross"))).toBe(Math.max(...own));
    });
  });

  // SUG-11012 §8: each stops the printing, the person's own and, on a joint return, the spouse's, said once.
  const refusals: [string, () => EngineInput, string, Answers, string][] = [
    ["R-KY1", () => golden("ky-joint-combined"), "kyOtherAdditions", { kyOtherAdditions: true }, "You have a Kentucky addition to income Taxi doesn't work out"],
    ["R-KY2", () => golden("ky-joint-combined"), "kyOtherSubtractions", { kyOtherSubtractions: true }, "You have a Kentucky subtraction from income Taxi doesn't work out"],
    ["R-KY5", () => golden("ky-joint-combined"), "kyOtherCredits", { kyOtherCredits: true }, "You claim a Kentucky credit or owe a Kentucky recapture Taxi doesn't prepare"],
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
        for (const line of ["KY740.12", "KY740.19", "KY740.41", "KY740.36"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("says each refusal once, though both spouses answer Yes", () => {
    const both = golden("ky-joint-combined", { p1: { kyOtherAdditions: true }, p2: { kyOtherAdditions: true } });
    expect(unhandled(both).filter((reason) => reason.includes("Kentucky addition"))).toHaveLength(1);
  });

  it("refuses a pension over $31,110 with government retirement income (R-KY3), asked only over it", () => {
    const words = "Kentucky's pension income exclusion is then figured on Schedule P";
    const over = golden("ky-pension-over-31110");
    expect(asked(over)).toContain("kyGovernmentPension");
    expect(unhandled(over).filter((reason) => reason.includes(words))).toEqual([]);
    const yes = golden("ky-pension-over-31110", { p1: { kyGovernmentPension: true } });
    expect(unhandled(yes).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(blockers(yes).p1!.join("\n")).toContain(words);
    expect(lineOf(yes, "KY740.12")).toBeNull();
    // Under $31,110 each: not asked, and a Yes changes nothing.
    expect(asked(golden("ky-retirees-joint"))).not.toContain("kyGovernmentPension");
    expect(asked(golden("ky-retirees-joint"), "p2")).not.toContain("kyGovernmentPension");
    expect(unhandled(golden("ky-retirees-joint", { p1: { kyGovernmentPension: true } }))).toEqual([]);
  });

  it("refuses Kentucky's education tuition tax credit (R-KY4), asked only with a federal education credit", () => {
    const words = "You claim Kentucky's education tuition tax credit, figured on Form 8863-K";
    const no = golden("ky-tuition-credit-refused", { p1: { kyTuitionCredit: false } });
    expect(asked(no)).toContain("kyTuitionCredit");
    expect(unhandled(no).filter((reason) => reason.includes(words))).toEqual([]);
    expect(lineOf(no, "KY740.12")).not.toBeNull();
    const yes = golden("ky-tuition-credit-refused");
    expect(blockers(yes).p1!.join("\n")).toContain(words);
    expect(asked(golden("ky-single-wages"))).not.toContain("kyTuitionCredit");
  });

  it("refuses a separate return living with a spouse elsewhere (R-KY6) only where the family size tax credit could apply", () => {
    const words = "Kentucky's family size tax credit then reads your spouse's income too";
    expect(blockers(golden("ky-separate-spouse-elsewhere-refused")).p1!.join("\n")).toContain(words);
    expect(asked(golden("ky-separate-spouse-elsewhere-refused"))).not.toContain("kyChildNotOnReturn");
    // Over 133% of two's threshold ($28,781): no credit whatever the spouse's income, unless the couple's family size
    // counts children on the spouse's return, which Taxi doesn't see: $30,000 is at 100% for four (KRS 141.066(4) and
    // (1)(e); tax check SUG-12451, M5). Asked; No prepares it at the family size Taxi sees, $932, and Yes refuses.
    const over = wages(golden("ky-separate-spouse-elsewhere-refused"), "p1", "30000");
    expect(asked(over)).toContain("kyChildNotOnReturn");
    const none = wages(golden("ky-separate-spouse-elsewhere-refused", { p1: { kyChildNotOnReturn: false } }), "p1", "30000");
    expect(unhandled(none).filter((reason) => reason.includes(words))).toEqual([]);
    expect([lineOf(none, "KY740.20"), lineOf(none, "KYFS.decimal"), lineOf(none, "KY740.21"), lineOf(none, "KY740.26")]).toEqual(["2", "0", "0", "932"]);
    const child = wages(golden("ky-separate-spouse-elsewhere-refused", { p1: { kyChildNotOnReturn: true } }), "p1", "30000");
    expect(blockers(child).p1!.join("\n")).toContain(words);
    // Over 133% of four's ($43,890): no credit at any family size, so not asked.
    const overFour = wages(golden("ky-separate-spouse-elsewhere-refused"), "p1", "43891");
    expect(asked(overFour)).not.toContain("kyChildNotOnReturn");
    expect(unhandled(overFour).filter((reason) => reason.includes(words))).toEqual([]);
    expect(lineOf(overFour, "KY740.21")).toBe("0");
    // Living apart all year: the spouse doesn't count.
    const apart = golden("ky-separate-spouse-elsewhere-refused", { p1: { livedApartAllYear: true } });
    expect(unhandled(apart).filter((reason) => reason.includes(words))).toEqual([]);
    expect(lineOf(apart, "KY740.20")).toBe("1");
    // Under $3,360 of Kentucky AGI line 19 is 0, so the credit is 0 whatever the spouse's income: prepared, its Kentucky
    // withholding refunded.
    const low = wages(golden("ky-separate-spouse-elsewhere-refused"), "p1", "3000");
    expect(unhandled(low).filter((reason) => reason.includes(words))).toEqual([]);
    expect(asked(low)).not.toContain("kyChildNotOnReturn");
    // No Kentucky tax at a decimal of 0 for two but not for four: $30,000 of U.S. Treasury interest is in modified gross
    // income but subtracted from Kentucky AGI (Schedule M line 8), so line 19 is 0 and the question can change nothing.
    const treasury = golden("ky-separate-spouse-elsewhere-refused", { p1: { hasWages: false, hasInterest: true } });
    treasury.slips = [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "0", "3": "30000" } }];
    expect([lineOf(treasury, "KYFS.j"), lineOf(treasury, "KYFS.decimal"), lineOf(treasury, "KY740.19")]).toEqual(["30000", "0", "0"]);
    expect(asked(treasury)).not.toContain("kyChildNotOnReturn");
    expect(asked(apart)).not.toContain("kyChildNotOnReturn");
    // The spouse's return here: the couple's children are counted (KY.children), so not asked.
    expect(asked(golden("ky-separate-low-income"))).not.toContain("kyChildNotOnReturn");
    expect([lineOf(low, "KY740.19"), lineOf(low, "KY740.41")]).toEqual(["0", lineOf(low, "KY740.31a")]);
  });

  it("refuses gifts over Kentucky's limits on Kentucky AGI (R-KY7), a reduced mortgage insurance premium (R-KY8) and the 37% bracket limit (R-KY9)", () => {
    const itemized = {
      hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0",
      mortgageQualifies: "yes", mortgageInsurancePrepaid: "no", itemCashGifts: "0", itemNoncashGifts: "0", cashGiftsNot12f: "no",
      mortgageSharedBorrower: "no", mortgageOverValue: "no", itemizedNotTaken: "no",
    };
    // R-KY7: $9,000 of cash gifts is under 60% of the $62,000 federal AGI but over 60% of the $13,890 Kentucky AGI.
    const gifts = golden("ky-pension-over-31110", { p1: { ...itemized, itemCashGifts: "9000" } });
    expect(lineOf(gifts, "KY.itemizes")).toBe("1");
    expect(blockers(gifts).p1!.join("\n")).toContain("Your gifts to charity are over Kentucky's limits");
    const under = golden("ky-pension-over-31110", { p1: { ...itemized, itemCashGifts: "5000" } });
    expect(unhandled(under).join("\n")).not.toContain("Kentucky's limits");
    // On a combined return, the limits are on both columns' Kentucky AGI: ky-itemized-joint with wages of $75,149 and
    // $35,150, $5,050 of U.S. bond interest and $0.49 of other states' bond interest each, and $66,180 of cash gifts. Filing
    // Status 2 is prepared, on $110,299 (the joint return's is $110,300): 60% of it is $66,179.40.
    const combined = golden("ky-itemized-joint", {
      p1: { hasInterest: true, itemCashGifts: "66180", itemNoncashGifts: "0", itemRealEstateTax: "0", itemStateTax: "0" },
      p2: { hasInterest: true },
    });
    combined.slips = [
      ...combined.slips
        .filter((slip) => slip.type !== "F1098")
        .map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": slip.person === "p1" ? "75149" : "35150", "16": slip.person === "p1" ? "75149" : "35150" } } : slip)),
      { id: "p1-int-9", person: "p1", type: "INT", issuer: "Example Fund", boxes: { "3": "5050", "8": "0.49" } },
      { id: "p2-int-9", person: "p2", type: "INT", issuer: "Example Fund", boxes: { "3": "5050", "8": "0.49" } },
    ];
    expect([lineOf(combined, "KY.status"), lineOf(combined, "KY.itemizes"), lineOf(combined, "KY.tot9"), lineOf(combined, "KY.w9")]).toEqual(["2", "1", "110299", "110300"]);
    expect(blockers(combined).p1!.join("\n")).toContain("Your gifts to charity are over Kentucky's limits");
    // R-KY8: ky-itemized-not-federal's $600 of premiums, at $120,000 of wages, reduced by the federal phase-out.
    const premiums = wages(golden("ky-itemized-not-federal"), "p1", "120000");
    expect(Number(lineOf(premiums, "US.mortgageInsurance"))).toBeGreaterThan(Number(lineOf(premiums, "SA.8d")));
    expect(blockers(premiums).p1!.join("\n")).toContain("Your mortgage insurance premiums are reduced for your federal AGI");
    expect(unhandled(golden("ky-itemized-not-federal")).join("\n")).not.toContain("mortgage insurance premiums are reduced");
    // R-KY9: at $700,000 of wages the federal limit takes off part of the itemized deductions.
    const top = wages(golden("ky-itemized-not-federal"), "p1", "700000");
    expect(Number(lineOf(top, "ITEMW.8"))).toBeGreaterThan(0);
    expect(blockers(top).p1!.join("\n")).toContain("Your federal itemized deductions are limited for the 37% tax bracket");
  });

  it("refuses a joint federal return whose spouses lived apart all year (R-KY10), asking it of a Kentucky joint return", () => {
    const words = "You and your spouse didn't live together in 2026: Kentucky then has you file separate returns";
    expect(asked(golden("ky-joint-combined"))).toContain("livedApartAllYear");
    const apart = golden("ky-joint-combined", { p1: { livedApartAllYear: true } });
    expect(unhandled(apart).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(blockers(apart).p1!.join("\n")).toContain(words);
  });

  // Schedule ITC, Section B's $20 credit for "a member of the Kentucky National Guard at the close of the taxable year"
  // (KRS 141.020(3)(a)8; SUG-11012 §6), asked as kyNationalGuard, which Chengjun Yuan approved (card 89fa6a0a on
  // SUG-12240, ky_guard), in place of the interim R-KY11 that refused every return with military pay (SUG-12599). The
  // statute sets no pay test, so it is asked of each person on a Kentucky return, with or without military pay (Taxi
  // Lead on SUG-12599).
  describe("gives the $20 credit to a member of the Kentucky National Guard (kyNationalGuard)", () => {
    it("asked of each person on a Kentucky return, with or without military pay, and prepares a return with military pay", () => {
      const member = golden("ky-active-duty-pay");
      expect(asked(member)).toContain("kyNationalGuard");
      expect(unhandled(member)).toEqual([]);
      expect(blockers(member).p1!.join("\n")).not.toContain("military pay");
      expect(lineOf(member, "KY740.12")).not.toBeNull();
      expect(rules.lines.has("KYSCOPE.military")).toBe(false);
      // No military pay: asked all the same, with wages or without (military pay is asked only with wages).
      expect(asked(golden("ky-single-wages"))).toEqual(expect.arrayContaining(["kyActiveDutyPay", "kyNationalGuard"]));
      expect(asked(golden("ky-pension-over-31110"))).not.toContain("kyActiveDutyPay");
      expect(asked(golden("ky-pension-over-31110"))).toContain("kyNationalGuard");
      // Each spouse, for themselves: on a combined return (Filing Status 2), a joint one whose spouse has no income
      // (Filing Status 3) and separate ones (Filing Status 4).
      for (const name of ["ky-joint-combined", "ky-joint-one-income", "ky-separate-low-income"]) {
        for (const who of ["p1", "p2"]) expect(asked(golden(name), who), `${name} ${who}`).toContain("kyNationalGuard");
      }
    });

    it("isn't asked where a refusal every state's return makes stops the Kentucky return", () => {
      const partYear = golden("ky-single-wages", { p1: { livedInStateAllYear: false } });
      expect(unhandled(partYear)).toEqual([expect.stringContaining("Form 740-NP")]);
      expect(asked(partYear)).not.toContain("kyNationalGuard");
      // A joint federal return with the spouse living in Tennessee: neither spouse is asked.
      const twoStates = golden("ky-joint-combined");
      twoStates.people = twoStates.people.map((person) => (person.id === "p2" ? { ...person, province: "TN" } : person));
      expect(unhandled(twoStates).join("\n")).toContain("One of you lived in another state on December 31");
      for (const who of ["p1", "p2"]) expect(asked(twoStates, who), who).not.toContain("kyNationalGuard");
    });

    it("on Filing Status 4, a spouse's refused return doesn't stop the other's, which reads its line 18 (KRS 141.081(4))", () => {
      // ky-separate-low-income: spouses living together, each on their own Form 740, whose deductions are chosen together
      // from both returns' line 18. The spouse didn't live in Kentucky all year, or has a W-2 for Ohio: the spouse's return
      // is refused, and the person preparing's is still worked out ($302, a $250 refund), so the spouse is still asked.
      const partYear = golden("ky-separate-low-income", { p2: { livedInStateAllYear: false } });
      const ohio = golden("ky-separate-low-income");
      ohio.slips = ohio.slips.map((slip) => (slip.type === "W2" && slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "15": "OH" } } : slip));
      for (const [name, input] of [["part-year", partYear], ["Ohio W-2", ohio]] as const) {
        expect(unhandled(input, "p2"), name).toHaveLength(1);
        expect([lineOf(input, "KY.sepBoth"), lineOf(input, "KY740.19"), lineOf(input, "KY740.41"), lineOf(input, "KY740.19", "p2")], name).toEqual(["1", "302", "250", null]);
        expect(unhandled(input), name).toEqual([]);
        expect(asked(input, "p2"), name).toContain("kyNationalGuard");
      }
      // The other way round: the person preparing's return refused, the spouse's still worked out ($197, a $150 refund).
      const selfPartYear = golden("ky-separate-low-income", { p1: { livedInStateAllYear: false } });
      expect([lineOf(selfPartYear, "KY740.19", "p2"), lineOf(selfPartYear, "KY740.41", "p2"), lineOf(selfPartYear, "KY740.19")]).toEqual(["197", "150", null]);
      expect(unhandled(selfPartYear, "p2")).toEqual([]);
      expect(asked(selfPartYear)).toContain("kyNationalGuard");
      // Both returns refused: the answer changes neither, so neither spouse is asked.
      const bothPartYear = golden("ky-separate-low-income", { p1: { livedInStateAllYear: false }, p2: { livedInStateAllYear: false } });
      for (const who of ["p1", "p2"]) {
        expect(unhandled(bothPartYear, who), who).toHaveLength(1);
        expect(asked(bothPartYear, who), who).not.toContain("kyNationalGuard");
      }
    });

    it("Yes without military pay: $20 on line 17 and in Schedule ITC, Section B; No: none", () => {
      // ky-single-wages: Kentucky AGI $40,120 less $3,360 is $36,760; 3.5% is $1,286.60, $1,287; less $20, $1,267; $1,300
      // withheld, a $33 refund. No (the golden case): $1,287, a $13 refund.
      const yes = golden("ky-single-wages", { p1: { kyNationalGuard: true } });
      expect([lineOf(yes, "KYM.13"), lineOf(yes, "KY740.17"), lineOf(yes, "KYITC.B"), lineOf(yes, "KY740.18"), lineOf(yes, "KY740.19"), lineOf(yes, "KY740.41")]).toEqual(["0", "20", "20", "1267", "1267", "33"]);
      expect(unhandled(yes)).toEqual([]);
      const no = golden("ky-single-wages");
      expect([lineOf(no, "KY740.17"), lineOf(no, "KYITC.B"), lineOf(no, "KY740.18"), lineOf(no, "KY740.41")]).toEqual(["0", "0", "1287", "13"]);
      const forms = (input: EngineInput) => formsNotOut(rules, new Evaluation(rules, input), "p1").find((each) => each.agency === "Kentucky Department of Revenue")!.forms;
      expect(forms(yes)).toContain("Schedule ITC, Individual Tax Credit Summary");
      expect(forms(no)).not.toContain("Schedule ITC, Individual Tax Credit Summary");
    });

    it("Yes: $20 on line 17 and in Schedule ITC, Section B; No: the military pay still subtracted, with no credit", () => {
      // ky-active-duty-pay: $12,000 of Kentucky AGI less $3,360 is $8,640; 3.5% is $302.40, $302; less $20, $282; $420
      // withheld, a $138 refund. Without the credit: $302, a $118 refund.
      const member = golden("ky-active-duty-pay");
      expect([lineOf(member, "KYM.13"), lineOf(member, "KY740.17"), lineOf(member, "KYITC.B"), lineOf(member, "KY740.18"), lineOf(member, "KY740.41")]).toEqual(["30000", "20", "20", "282", "138"]);
      const not = golden("ky-active-duty-pay", { p1: { kyNationalGuard: false } });
      expect([lineOf(not, "KYM.13"), lineOf(not, "KY740.17"), lineOf(not, "KYITC.B"), lineOf(not, "KY740.18"), lineOf(not, "KY740.41")]).toEqual(["30000", "0", "0", "302", "118"]);
      // Schedule ITC is among the forms Finish names because of the credit; without it, it isn't.
      const forms = (input: EngineInput) => formsNotOut(rules, new Evaluation(rules, input), "p1").find((each) => each.agency === "Kentucky Department of Revenue")!.forms;
      expect(forms(member)).toContain("Schedule ITC, Individual Tax Credit Summary");
      expect(forms(not)).not.toContain("Schedule ITC, Individual Tax Credit Summary");
    });

    it("in the member's own column of a combined return (Filing Status 2), each spouse answering for themselves", () => {
      // ky-joint-combined, no military pay: Column A's (the spouse's) Kentucky AGI $30,000 less $3,360 is $26,640; 3.5% is
      // $932.40, $932; less the spouse's $20, $912. Column B's is unchanged, $3,032: line 19 is $3,944, against $3,964 with
      // neither, and $4,200 withheld, a $256 refund. The joint return would owe more: $116,640 at 3.5% is $4,082.40,
      // $4,082, less $20, $4,062.
      const spouse = golden("ky-joint-combined", { p2: { kyNationalGuard: true } });
      expect([lineOf(spouse, "KY.status"), lineOf(spouse, "KY740.17"), lineOf(spouse, "KY740.17", "p2"), lineOf(spouse, "KY740.18", "p2"), lineOf(spouse, "KYITC.B")]).toEqual(["2", "0", "20", "912", "20"]);
      expect([lineOf(spouse, "KY.fs2Line19"), lineOf(spouse, "KY.fs3Line19"), lineOf(spouse, "KY740.19"), lineOf(spouse, "KY740.41")]).toEqual(["3944", "4062", "3944", "256"]);
      // The person preparing alone: Column B's $3,032 less $20 is $3,012, and $3,012 + $932 is $3,944.
      const self = golden("ky-joint-combined", { p1: { kyNationalGuard: true } });
      expect([lineOf(self, "KY740.17"), lineOf(self, "KY740.18"), lineOf(self, "KY740.17", "p2"), lineOf(self, "KY740.18", "p2"), lineOf(self, "KY740.19")]).toEqual(["20", "3012", "0", "932", "3944"]);
      // Both: $3,012 + $912 is $3,924; the joint return, $4,082 less $40, $4,042.
      const both = golden("ky-joint-combined", { p1: { kyNationalGuard: true }, p2: { kyNationalGuard: true } });
      expect([lineOf(both, "KY.status"), lineOf(both, "KYITC.B"), lineOf(both, "KY.fs3Line19"), lineOf(both, "KY740.19")]).toEqual(["2", "40", "4042", "3924"]);
      expect(lineOf(golden("ky-joint-combined"), "KY740.19")).toBe("3964");
    });

    it("on a joint return (Filing Status 3), and on each separate return its own person's", () => {
      // ky-joint-one-income is Filing Status 3 (the spouse has no income), no military pay: line 9 $52,000 less $3,360 is
      // $48,640; 3.5% is $1,702.40, $1,702; less $20, $1,682, and $1,900 withheld, a $218 refund. Both members: less $40,
      // $1,662, a $238 refund.
      const self = golden("ky-joint-one-income", { p1: { kyNationalGuard: true } });
      expect([lineOf(self, "KY.status"), lineOf(self, "KY740.17"), lineOf(self, "KYITC.B"), lineOf(self, "KY740.19"), lineOf(self, "KY740.41")]).toEqual(["3", "20", "20", "1682", "218"]);
      // The spouse with no income is a member: their credit is on the return's line 17.
      const noIncome = golden("ky-joint-one-income", { p2: { kyNationalGuard: true } });
      expect([lineOf(noIncome, "KY.status"), lineOf(noIncome, "KY740.17"), lineOf(noIncome, "KY740.17", "p2"), lineOf(noIncome, "KY740.19")]).toEqual(["3", "20", "0", "1682"]);
      const bothJoint = golden("ky-joint-one-income", { p1: { kyNationalGuard: true }, p2: { kyNationalGuard: true } });
      expect([lineOf(bothJoint, "KY740.17"), lineOf(bothJoint, "KYITC.B"), lineOf(bothJoint, "KY740.19"), lineOf(bothJoint, "KY740.41")]).toEqual(["40", "40", "1662", "238"]);
      // Filing Status 4, no military pay (ky-separate-low-income): each return takes only its own person's credit. The
      // spouse's $197 less $20 is $177, all of it taken by the family size tax credit (100%), so still no tax; the person
      // preparing's $302 is unchanged.
      const apart = golden("ky-separate-low-income", { p2: { kyNationalGuard: true } });
      expect([lineOf(apart, "KY.status", "p2"), lineOf(apart, "KY740.17", "p2"), lineOf(apart, "KY740.19", "p2"), lineOf(apart, "KY740.21", "p2"), lineOf(apart, "KY740.22", "p2")]).toEqual(["4", "20", "177", "177", "0"]);
      expect([lineOf(apart, "KY740.17"), lineOf(apart, "KY740.19")]).toEqual(["0", "302"]);
      const own = golden("ky-separate-low-income", { p1: { kyNationalGuard: true } });
      expect([lineOf(own, "KY740.17"), lineOf(own, "KY740.19"), lineOf(own, "KY740.17", "p2"), lineOf(own, "KY740.19", "p2")]).toEqual(["20", "282", "0", "197"]);

      // With military pay: the person preparing's own credit on Filing Status 3 is the return's too.
      const joint = golden("ky-joint-one-income", { p1: { kyActiveDutyPay: "1000", kyNationalGuard: true } });
      expect([lineOf(joint, "KY.status"), lineOf(joint, "KY740.17"), lineOf(joint, "KYITC.B")]).toEqual(["3", "20", "20"]);
      // The spouse with a $1,000 military W-2: their column's Kentucky AGI is 0, so still Filing Status 3, whose line 17
      // adds the spouse's credit. Line 9 $52,000 less $3,360 is $48,640; 3.5% is $1,702.40, $1,702; less $20, $1,682.
      // Both members, each with $1,000 of military pay: $47,640 at 3.5% is $1,667.40, $1,667; less $40, $1,627.
      const guardSpouse = (answers: Record<string, Answers>) => {
        const input = golden("ky-joint-one-income", { ...answers, p2: { hasWages: true, kyActiveDutyPay: "1000", ...answers.p2 } });
        input.slips = [...input.slips, { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Example Guard Pay Office", boxes: { "1": "1000", "3": "1000", "5": "1000", "15": "KY", "16": "1000", "17": "0" } }];
        return input;
      };
      const spouseOnly = guardSpouse({ p2: { kyNationalGuard: true } });
      expect(asked(spouseOnly, "p2")).toContain("kyNationalGuard");
      expect([lineOf(spouseOnly, "KY.status"), lineOf(spouseOnly, "KY740.9"), lineOf(spouseOnly, "KY740.17"), lineOf(spouseOnly, "KY740.17", "p2"), lineOf(spouseOnly, "KY740.19")]).toEqual(["3", "52000", "20", "0", "1682"]);
      const twoMembers = guardSpouse({ p1: { kyActiveDutyPay: "1000", kyNationalGuard: true }, p2: { kyNationalGuard: true } });
      expect([lineOf(twoMembers, "KY.status"), lineOf(twoMembers, "KY740.17"), lineOf(twoMembers, "KYITC.B"), lineOf(twoMembers, "KY740.19")]).toEqual(["3", "40", "40", "1627"]);
      expect(lineOf(guardSpouse({ p2: { kyNationalGuard: false } }), "KY740.19")).toBe("1702");
    });

    it("asks it in the form's words, and the military pay question no longer says Taxi refuses it", () => {
      const question = rules.questions.get("kyNationalGuard")!;
      expect(question.ask).toBe("You were a member of the Kentucky National Guard at the end of 2026");
      expect(question.help).toContain("Schedule ITC, Section B), whether or not you had military pay");
      expect(question.module).toBe("credits");
      expect(rules.questions.get("kyActiveDutyPay")!.help).not.toContain("doesn't prepare");
    });
  });

  it("refuses what every state's return refuses, in Kentucky's words", () => {
    const partYear = golden("ky-single-wages", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Kentucky all of 2026: you file Form 740-NP, which Taxi doesn't prepare"]);
    expect(lineOf(partYear, "KY740.12")).toBeNull();
    const otherState = golden("ky-single-wages");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "IN" } } : slip));
    const words = unhandled(otherState).join("\n");
    expect(words).toContain("Taxi doesn't work out the credit for tax paid to another state (Schedule ITC, Section A, line 6) on your Kentucky return");
    expect(words).toContain("or what Kentucky's reciprocity agreements with other states change");
    const twoStates = golden("ky-joint-combined");
    twoStates.people = twoStates.people.map((person) => (person.id === "p2" ? { ...person, province: "IN" } : person));
    expect(unhandled(twoStates).join("\n")).toContain("One of you lived in another state on December 31: with a joint federal return, your Kentucky return is then Form 740-NP");
  });

  it("asks a question of its own only where it changes the return", () => {
    expect(asked(golden("ky-senior-blind"))).toContain("kyExemptInterest");
    expect(asked(golden("ky-single-wages"))).not.toContain("kyExemptInterest");
    expect(asked(golden("ky-itemized-joint"))).toContain("kyNotMainHomeInterest");
    expect(asked(golden("ky-single-wages"))).not.toContain("kyNotMainHomeInterest");
    // The use tax, once a return: the person preparing's.
    expect(asked(golden("ky-joint-combined"))).toContain("kyUseTax");
    expect(asked(golden("ky-joint-combined"), "p2")).not.toContain("kyUseTax");
    expect(asked(golden("ky-joint-combined"), "p2")).toContain("kyEstimatedPayments");
  });

  it("names a tuition tax credit carried forward with the credits it refuses (R-KY5), which no federal credit this year gates", () => {
    // KRS 141.069(5): "Any unused credit may be carried forward five (5) years" (tax check SUG-12451, L4).
    expect(rules.questions.get("kyOtherCredits")!.ask).toContain("a Kentucky education tuition tax credit carried forward from an earlier year (Form 8863-K, Part V)");
    expect(asked(golden("ky-single-wages"))).toContain("kyOtherCredits");
    expect(blockers(golden("ky-single-wages", { p1: { kyOtherCredits: true } })).p1!.join("\n")).toContain("a Kentucky education tuition tax credit carried forward from an earlier year, Form 8863-K, Part V");
  });

  it("asks for drill and annual training pay with active duty pay, and for the spouse's share without U.S. obligation interest", () => {
    // KRS 141.175(1): Kentucky's "active duty" includes active duty for training and inactive duty training (tax check
    // SUG-12399, M1); U.S. obligation interest stays in the holder's column with its subtraction (L1).
    expect(rules.questions.get("kyActiveDutyPay")!.ask).toContain("active duty for training (such as annual training) and inactive duty training (drills)");
    expect(rules.questions.get("kySpouseShareIncome")!.ask).toContain("leaving out interest on U.S. savings bonds and Treasury obligations, Form 1099-INT box 3");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's and Virginia's help does", () => {
    const question = rules.questions.get("kyExemptInterest")!;
    for (const place of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) {
      expect(question.ask, place).toContain(place);
      expect(question.help, place).toContain(place);
    }
  });

  it("names its forms by the Kentucky Department of Revenue while they aren't out, and draws none", () => {
    const agency = (input: EngineInput, person = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), person).find((each) => each.agency === "Kentucky Department of Revenue");
    expect(agency(golden("ky-single-wages"))!.forms).toEqual([
      "Form 740, Kentucky Individual Income Tax Return, Full-Year Residents Only",
      "Schedule KW-2, Kentucky Income Tax Withheld",
    ]);
    expect(agency(golden("ky-senior-blind"))!.forms).toEqual([
      "Form 740, Kentucky Individual Income Tax Return, Full-Year Residents Only",
      "Schedule M, Modifications to Federal Adjusted Gross Income",
      "Schedule ITC, Individual Tax Credit Summary",
      "Schedule KW-2, Kentucky Income Tax Withheld",
    ]);
    expect(agency(golden("ky-itemized-not-federal"))!.forms).toContain("Schedule A, Kentucky Itemized Deductions");
    // The family size tax credit with a qualifying child: Schedule ITC.
    expect(agency(golden("ky-fstc-hoh-two-children"))!.forms).toContain("Schedule ITC, Individual Tax Credit Summary");
    expect(agency(golden("ky-fstc-single-100"))!.forms).not.toContain("Schedule ITC, Individual Tax Credit Summary");
    // The spouse of a combined return has none of their own; no Kentucky form is drawn.
    expect(agency(golden("ky-joint-combined"), "p2")).toBeUndefined();
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("revenue.ky.gov")).map((form) => form.id)).toEqual([]);
  });

  it("says its notes where they apply: the federal return enclosed, the penalty, and the local taxes", () => {
    expect(worksheetNotes(golden("ky-freelancer-single"))).toContain("Enclose a complete copy of your federal return with Form 740, because it has business income or a business loss.");
    expect(worksheetNotes(golden("ky-single-wages"))).toContain("check the box that says you aren't required to enclose a copy of your federal return");
    // A business with no receipts this year: the federal return goes with Form 740 all the same.
    const loss = golden("ky-freelancer-single", { p1: { businessIncome: "0" } });
    loss.slips = loss.slips.filter((slip) => slip.type !== "NEC");
    expect([lineOf(loss, "KY.seGross"), lineOf(loss, "KY.businessNote"), lineOf(loss, "KY.copyNotNeededNote")]).toEqual(["0", "1", "0"]);
    expect(worksheetNotes(golden("ky-single-wages"))).not.toContain("occupational license tax");
    expect(worksheetNotes(golden("ky-freelancer-single"))).toContain("occupational license tax");
    // A W-2 with local tax (box 19) names them too.
    const local = golden("ky-single-wages");
    local.slips = local.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "18": "40000", "19": "880" } } : slip));
    expect(lineOf(local, "KY.localTaxNote")).toBe("1");
    expect(lineOf(local, "KY740.31a")).toBe(lineOf(golden("ky-single-wages"), "KY740.31a"));
    expect(worksheetNotes(local)).toContain("Kentucky's cities, counties and school districts charge their own occupational license tax");
    // More than $500 due: the penalty for underpaid estimated tax.
    const owing = golden("ky-single-wages", { p1: { kyUseTax: "600" } });
    expect(Number(lineOf(owing, "KY740.33"))).toBeGreaterThan(500);
    expect(worksheetNotes(owing)).toContain("may charge a penalty for underpaid estimated tax (Form 2210-K)");
    expect(worksheetNotes(golden("ky-single-wages"))).not.toContain("Form 2210-K");
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(kentucky, stateJoint(kentucky, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("ky-single-wages"))[0]).toBe(kentucky.toDo.alone);
    expect(toDo(golden("ky-joint-combined"))[0]).toBe(kentucky.toDo.joint);
    for (const text of [kentucky.toDo.alone, kentucky.toDo.joint, kentucky.mail, kentucky.finish, kentucky.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(kentucky.toDo.alone).toContain("each employer's or payer's federal ID on Schedule KW-2");
    expect(kentucky.mail).toContain("April 15, 2027");
    expect(kentucky.mail).toContain("Frankfort, KY 40618-0006");
    expect(kentucky.mail).toContain("Frankfort, KY 40619-0008");
    expect(kentucky.mail).toContain('payable to "Kentucky State Treasurer"');
    expect(kentucky.mail).toContain("six months more to file, but not to pay");
    expect(kentucky.disclosures).toContain("local occupational license tax returns");
    expect(kentucky.disclosures).not.toContain("doesn't prepare a Kentucky return with military pay");
    // The Guard credit is asked of each person, so the disclosures leave nothing of it to the person.
    expect(kentucky.disclosures).not.toContain("National Guard");
    expect(kentucky.disclosures).not.toContain("military pay");
  });
});

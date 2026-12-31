import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// New Mexico's 2026 resident return (rules/us/2026/states/nm/, SUG-12328, from SUG-11018's figures): what its golden
// cases don't show. Each of New Mexico's own refusals (R-NM1 to R-NM8) stops the printing, the person's and, on a joint
// return, the spouse's, and so do the shared three and the federal community property refusal; the filing requirement,
// the tax table and the exemptions hold at their edges; the working families tax credit takes the federal credit an ITIN
// or an age of 18 to 24 kept the filer from; the low income comprehensive tax rebate counts out whoever doesn't qualify
// for it; its questions are asked only where they change the return; its forms are named by the New Mexico Taxation and
// Revenue Department while they aren't out, with the provisional tax said; and its notes are said where they apply.

const rules = rulesFor("us", 2026)!;
const newMexico = rules.states.find((state) => state.code === "NM")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case's input with each W-2's wages (boxes 1, 3, 5 and 16) of the person set to an amount. */
function wages(name: string, amount: string, person = "p1"): EngineInput {
  const input = golden(name);
  return {
    ...input,
    slips: input.slips.map((slip) => (slip.type === "W2" && slip.person === person ? { ...slip, boxes: { ...slip.boxes, "1": amount, "3": amount, "5": amount, "16": amount } } : slip)),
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
/** What the worksheet says under New Mexico's name: what is left to do by hand, then the notes that apply. */
function toDo(input: EngineInput): string[] {
  const evaluation = new Evaluation(rules, input);
  const line = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(newMexico, stateJoint(newMexico, input.family.filingStatus === "joint", line), line);
}

const PROVISIONAL =
  "Form PIT-1, line 18: the New Mexico Taxation and Revenue Department hasn't published its 2026 tax rate table yet, so this figure is Taxi's estimate from the published rates; it may change by a few dollars when the New Mexico Taxation and Revenue Department publishes it.";
const REBATE =
  "You were outside New Mexico or an inmate of a public institution for more than six months of 2026 and your spouse wasn't, so New Mexico's low income comprehensive tax rebate (Schedule PIT-RC, line 14) may still be your spouse's to claim on your joint return. Taxi doesn't work that out yet, so it doesn't prepare your New Mexico Form PIT-1";
const CLAIMABLE =
  "Someone can claim you as a dependant and your spouse can't be claimed, so your spouse may still qualify on your joint return for New Mexico's rebate and credits (Schedule PIT-RC) or a public school teacher's deduction for school supplies (Schedule PIT-ADJ, line 27). Taxi doesn't work out your spouse's own claim yet, so it doesn't prepare your New Mexico Form PIT-1";
const CANADA =
  "Canada taxed wages for work done in Canada, or interest or dividends in a year you lived outside the United States: New Mexico may credit a Canadian province's tax on that income (Form PIT-1, line 20, the credit for taxes paid to another state, which counts a Canadian province), which Taxi doesn't work out, so it doesn't prepare your New Mexico Form PIT-1";

describe("New Mexico's 2026 return (Form PIT-1)", () => {
  it("is prepared beside the federal return for a New Mexico resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("nm-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["New Mexico", "1027", "0"],
    ]);
    expect(evaluation.line("p1", "NMR.net").value?.toString()).toBe("1027");
    // Living in Texas: no New Mexico return, and no New Mexico question asked.
    const texas = golden("nm-single");
    texas.people = texas.people.map((each) => ({ ...each, province: "TX" }));
    const elsewhere = new Evaluation(rules, texas).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("nm"))).toEqual([]);
  });

  it("puts a joint PIT-1 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("nm-joint-children"));
    expect(evaluation.line("p1", "PIT1.27").value?.toString()).toBe("5400");
    expect(evaluation.line("p1", "PIT1.5").value?.toString()).toBe("5");
    expect(evaluation.line("p2", "NMR.return").value?.toString()).toBe("0");
    for (const id of ["PIT1.9", "PIT1.17", "PIT1.18", "PIT1.27", "PIT1.42"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("New Mexico");
  });

  // Figures §2: New Mexico is a community property state, so the federal return refuses a married couple not filing
  // jointly (SCOPE.communityProperty), and no PIT-1 is prepared beside it.
  it.each(["nm-separate-refused", "nm-married-hoh-refused", "nm-separate-low-income-refused", "nm-separate-spouse-not-in-taxi-refused"])(
    "stops a married couple not filing jointly at the federal community property refusal, with no New Mexico line (%s)",
    (name) => {
      const input = golden(name);
      const result = new Evaluation(rules, input).result();
      for (const person of result.people) {
        expect(person.unhandled.join("\n"), person.personId).toMatch(/community property state/);
        expect(person.unhandled.join("\n"), person.personId).not.toMatch(/New Mexico's low income|Schedule PIT-ADJ|Schedule PIT-RC/);
        expect(lineOf(input, "NMR.return", person.personId), person.personId).toBe("0");
        expect(balancesOf(rules, person.lines).map((balance) => balance.name), person.personId).not.toContain("New Mexico");
        expect(person.questions.filter((id) => id.startsWith("nm")), person.personId).toEqual([]);
      }
      expect(blockers(input).p1!.join("\n")).toMatch(/community property state/);
    },
  );

  it("asks for the PIT-1 as the federal return does: Chart A's gross income, less $1 and exactly, Chart B for someone who can be claimed, and no unmarried centenarian", () => {
    // Single and under 65: $16,100 of gross income (Chart A).
    expect(lineOf(wages("nm-low-income", "16099"), "NMR.required")).toBe("0");
    expect(lineOf(wages("nm-low-income", "16100"), "NMR.required")).toBe("1");
    // Chart B: earned income over $16,100 for someone who can be claimed.
    expect(lineOf(wages("nm-claimable-claimed", "16100"), "NMR.required")).toBe("0");
    expect(lineOf(wages("nm-claimable-claimed", "16101"), "NMR.required")).toBe("1");
    // Self-employment: Chart C.
    expect(lineOf(golden("nm-self-employed"), "NMR.required")).toBe("1");
    // An unmarried centenarian who isn't a dependant needn't file, whatever the income, and Finish says the PIT-1 is still
    // worth filing for the tax withheld.
    const centenarian = new Evaluation(rules, golden("nm-centenarian"));
    expect(centenarian.line("p1", "NMR.federalRequired").value?.toString()).toBe("1");
    expect(centenarian.line("p1", "NMR.required").value?.toString()).toBe("0");
    expect(notesOf(rules, centenarian, "p1", "finish")).toContain(
      "New Mexico's filing requirement doesn't ask you to file Form PIT-1 for 2026: Taxi prepared it all the same. File it to get back New Mexico tax withheld, or a refundable New Mexico credit, on it",
    );
  });

  it("takes the tax from the table at each row's middle up to $100,000, and from the table's schedule over it", () => {
    // $100,000 is the table's last row, $99,900 to $100,000: 7-2-7(B) on $99,950 = $4,355.55, so $4,356.
    expect(lineOf(golden("nm-tax-table-100000"), "PIT1.17")).toBe("100000");
    expect(lineOf(golden("nm-tax-table-100000"), "NMR.tableRow")).toBe("99950");
    expect(lineOf(golden("nm-tax-table-100000"), "PIT1.18")).toBe("4356");
    // $100,250: the schedule, $4,356 plus 4.9% of $250 = $4,368.25, so $4,368 ($2 under 7-2-7's own $4,370).
    expect(lineOf(golden("nm-tax-over-100000"), "PIT1.17")).toBe("100250");
    expect(lineOf(golden("nm-tax-over-100000"), "PIT1.18")).toBe("4368");
    // The rows' edges: "More Than / But Not Over".
    const at = (taxable: number) => golden("nm-tax-table-100000", { p1: { nm529: String(100000 - taxable) } });
    const rows: [number, string, string][] = [
      [60, "30", "0"], // 0 to 60: 1.5% of $30 = $0.45
      [61, "80", "1"], // 60 to 100: $1.20
      [100, "80", "1"],
      [101, "150", "2"], // 100 to 200: $2.25
      [5500, "5450", "82"], // 5,400 to 5,500: $81.75
      [5501, "5550", "84"], // 5,500 to 5,600: $82.50 + 3.2% of $50 = $84.10
    ];
    for (const [taxable, middle, tax] of rows) {
      expect(lineOf(at(taxable), "PIT1.17"), String(taxable)).toBe(String(taxable));
      expect(lineOf(at(taxable), "NMR.tableRow"), String(taxable)).toBe(middle);
      expect(lineOf(at(taxable), "PIT1.18"), String(taxable)).toBe(tax);
    }
  });

  it("holds its exemptions at their edges: the low- and middle-income exemption, 65 or older, social security and the child income tax credit", () => {
    // $36,667 single: $16,667 × 0.15 = $2,500.05, rounded to $2,500, so none; a dollar more and the worksheet is blank.
    expect(lineOf(golden("nm-lmi-single-36667"), "NMLMI.5")).toBe("2500");
    expect(lineOf(golden("nm-lmi-single-36667"), "PIT1.14")).toBe("0");
    expect(lineOf(wages("nm-lmi-single-36667", "36668"), "NMR.lmiApplies")).toBe("0");
    expect(lineOf(golden("nm-lmi-single-25000"), "PIT1.14")).toBe("1750");
    // 65 or older, joint: $1,000 each to $51,000 of AGI, none over it.
    expect(lineOf(golden("nm-age65-joint-51000"), "ADJ.13")).toBe("2000");
    expect(lineOf(golden("nm-age65-joint-51001"), "ADJ.13")).toBe("0");
    // One exemption a person, even 65 and blind.
    expect(lineOf(golden("nm-senior-blind"), "ADJ.13")).toBe("7000");
    // Social security: all of it at an AGI of $100,000 single, none a dollar over.
    expect(lineOf(golden("nm-ss-limit-single-at"), "ADJ.25")).toBe("23800");
    expect(lineOf(golden("nm-ss-limit-single-over"), "ADJ.25")).toBe("0");
    // The child income tax credit: $656 a child to $25,000 of AGI, $437 a dollar over.
    expect(lineOf(golden("nm-citc-25000"), "NMCITC.2")).toBe("656");
    expect(lineOf(golden("nm-citc-25001"), "NMCITC.2")).toBe("437");
    // A dependant (line 5 is 00) gets no low- and middle-income exemption, rebate or child credit, claimed or not.
    for (const name of ["nm-claimable-claimed", "nm-claimable-not-claimed"]) {
      expect(lineOf(golden(name), "PIT1.5"), name).toBe("0");
      expect(lineOf(golden(name), "PIT1.14"), name).toBe("0");
      expect(lineOf(golden(name), "NMR.rebate"), name).toBe("0");
    }
    // A head of household who can be claimed gets no child income tax credit for the qualifying children.
    expect(lineOf(golden("nm-hoh-two-children"), "NMCITC.3")).toBe("2");
    const claimableParent = golden("nm-hoh-two-children", { p1: { canBeClaimed: true, claimerRefundOnly: false } });
    expect(lineOf(claimableParent, "NMCITC.3")).toBe("0");
    expect(lineOf(claimableParent, "NMR.rcCredits")).toBe("0");
    // Line 13's $4,000 for each dependant after the first is a head of household's and a joint return's, not a
    // surviving spouse's.
    expect(lineOf(golden("nm-hoh-two-children"), "PIT1.13")).toBe("4000");
    expect(lineOf(golden("nm-qss-two-children"), "PIT1.13")).toBe("0");
  });

  it("works the rebate's 2026 table out of 7-2-14(D)'s amounts with the CPI, never under 2025's (7-2-14(F))", () => {
    // 7-2-14(D)'s amounts, by modified gross income (rows) and exemptions (columns), and SUG-11018 §6's CPI-U.
    const base = [
      [195, 260, 325, 390, 455, 520], [220, 315, 405, 505, 570, 675], [220, 315, 405, 505, 570, 705], [220, 315, 405, 505, 570, 730],
      [205, 310, 390, 495, 575, 730], [185, 285, 375, 480, 575, 700], [170, 250, 340, 425, 510, 665], [145, 210, 275, 360, 445, 600],
      [130, 185, 235, 295, 365, 480], [115, 170, 220, 275, 315, 390], [105, 155, 185, 235, 285, 335], [100, 130, 165, 210, 250, 300],
      [90, 115, 145, 180, 220, 260], [80, 105, 140, 165, 185, 230], [80, 105, 140, 165, 185, 230], [75, 100, 120, 145, 170, 195],
      [65, 90, 115, 140, 155, 180], [55, 80, 105, 130, 140, 170], [50, 75, 100, 115, 130, 155], [40, 55, 80, 100, 115, 130],
      [35, 50, 65, 80, 100, 105], [25, 40, 50, 65, 80, 90], [15, 35, 40, 55, 65, 75],
    ];
    const indexed = (cpi: number) => base.map((row) => row.map((amount) => Math.floor((amount * cpi) / 274310)));
    const before = indexed(315301);
    const expected = indexed(324800).map((row, i) => row.map((amount, j) => Math.max(amount, before[i]![j]!)));
    for (let column = 1; column <= 6; column += 1) {
      const table = rules.params.get(`nmRebate${column}`)!.value as { upTo: { toString(): string } | null; rate: { toString(): string } }[];
      expect(table.map((row) => Number(row.rate.toString())), `column ${column}`).toEqual([...expected.map((row) => row[column - 1]), 0]);
      expect(table.at(-2)!.upTo!.toString()).toBe("36000");
    }
  });

  it("takes the federal earned income credit an ITIN, or an age of 18 to 24, kept the filer from, with line 25b marked", () => {
    // SUG-11018's wouldBeEic: $422 at $14,000 without the SSN test, $1,849 with a child, $664 at 22 and $9,000; the credit
    // is 25% of it.
    for (const [name, base, credit] of [["nm-itin", "422", "106"], ["nm-itin-hoh-child", "1849", "462"], ["nm-young-no-child", "664", "166"]] as const) {
      expect(lineOf(golden(name), "F1040.27a"), name).toBe("0");
      expect(lineOf(golden(name), "NMR.wftcBase"), name).toBe(base);
      expect(lineOf(golden(name), "PIT1.25a"), name).toBe(base);
      expect(lineOf(golden(name), "PIT1.25b"), name).toBe("1");
      expect(lineOf(golden(name), "PIT1.25"), name).toBe(credit);
    }
    // The federal credit itself: line 25b blank.
    expect(lineOf(golden("nm-hoh-care"), "PIT1.25a")).toBe("1849");
    expect(lineOf(golden("nm-hoh-care"), "PIT1.25b")).toBe("0");
    // 25, with no qualifying child and an SSN, the federal credit's own age test passes: nothing to add. At 17, none.
    expect(lineOf(golden("nm-single"), "NMR.wftcBase")).toBe("0");
    const seventeen = golden("nm-young-no-child");
    seventeen.people = seventeen.people.map((each) => ({ ...each, birthDate: "2009-06-01" }));
    expect(lineOf(seventeen, "NMR.youngWorker")).toBe("0");
    expect(lineOf(seventeen, "PIT1.25a")).toBe("0");
    // Someone who can be claimed by a person who files a full return gets none (Pub. 596's dependant rule), and is asked
    // nothing about being someone else's qualifying child.
    expect(lineOf(golden("nm-claimable-not-claimed"), "PIT1.25a")).toBe("0");
    expect(asked(golden("nm-claimable-not-claimed"))).not.toContain("qualifyingChildOfOther");
    // A child with an ITIN counts for the child income tax credit, not for the federal credit (32(c)(3)(D)).
    expect(lineOf(golden("nm-eitc-child-itin"), "NMCITC.3")).toBe("2");
    expect(lineOf(golden("nm-eitc-child-itin"), "PIT1.25a")).toBe("3447");
    expect(lineOf(golden("nm-eitc-child-itin"), "PIT1.25b")).toBe("0");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages only, single, under 65, an income over the rebate's.
    const single = asked(golden("nm-single"));
    expect(single).toEqual(expect.arrayContaining(["nm529", "nmActiveDutyPay", "nmTeacherSupplies", "nmEstimatedPayments", "nmExtensionPayment", "nmOtherAdditions", "nmOtherDeductions", "nmOtherCredits"]));
    for (const id of ["nmUsObligationDividends", "nmMilitaryRetirement", "nmMedical65", "nmWorkersComp", "nmPublicAssistance", "nmExcludedGain", "nmGifts", "nmOtherIncome"]) {
      expect(single, id).not.toContain(id);
    }
    // Interest asks which part is from New Mexico's or a territory's bonds: tax-exempt interest, or a Form 1099-INT's
    // taxable interest (box 1), which holds a New Mexico bond's federally taxable interest; wages alone don't. A taxable
    // pension asks for military retirement pay.
    expect(asked(golden("nm-bonds-teacher"))).toContain("nmExemptInterest");
    expect(single).toContain("nmExemptInterest");
    expect(asked(golden("nm-low-income"))).not.toContain("nmExemptInterest");
    expect(asked(golden("nm-military-retiree"))).toContain("nmMilitaryRetirement");
    // Treasury and savings bond interest is box 3 of the Form 1099-INT, not a question (PIT-ADJ line 9); only a Form
    // 1099-DIV asks for a fund's dividends from U.S. government obligations.
    expect(lineOf(golden("nm-bonds-teacher"), "ADJ.9")).toBe("600");
    expect(asked(golden("nm-bonds-teacher"))).not.toContain("nmUsObligationDividends");
    expect(asked(golden("nm-capital-gain"))).toContain("nmUsObligationDividends");
    // Someone 65 or older on the return: the medical care question, of the spouse filing jointly too where the person
    // preparing's No leaves it open; under 65, none.
    expect(asked(golden("nm-medical-65"))).toContain("nmMedical65");
    expect(asked(golden("nm-medical-65"), "p2")).not.toContain("nmMedical65");
    expect(asked(golden("nm-medical-65", { p1: { nmMedical65: false } }), "p2")).toContain("nmMedical65");
    expect(asked(golden("nm-joint-children"))).not.toContain("nmMedical65");
    // The $28,000 is the couple's on a joint return (7-2-18.13(B) halves the credit only for a separate return).
    expect(rules.questions.get("nmMedical65")!.help).toContain("On a joint return, count what you and your spouse paid together.");
    // The rebate's income is asked where the rebate can be over 0, of the person preparing only; its status tests of each
    // spouse, and its nonresident dependants of the person preparing where there are dependants.
    expect(asked(golden("nm-low-income"))).toEqual(expect.arrayContaining(["nmWorkersComp", "nmPublicAssistance", "nmExcludedGain", "nmGifts", "nmOtherIncome"]));
    expect(asked(golden("nm-joint-rebate-spouse-inmate"), "p2")).not.toContain("nmGifts");
    expect(asked(golden("nm-low-income"))).toEqual(expect.arrayContaining(["nmAbsent6Months", "nmInmate6Months"]));
    expect(asked(golden("nm-low-income"))).not.toContain("nmNonresidentDependants");
    expect(asked(golden("nm-eic-family"))).toContain("nmNonresidentDependants");
    expect(asked(golden("nm-joint-rebate-spouse-inmate"), "p2")).toEqual(expect.arrayContaining(["nmAbsent6Months", "nmInmate6Months"]));
    expect(asked(golden("nm-joint-rebate-spouse-inmate"), "p2")).not.toContain("nmNonresidentDependants");
    for (const id of ["nmAbsent6Months", "nmInmate6Months", "nmNonresidentDependants"]) {
      // Over $36,000 the federal return holds, or a dependant: no rebate, so none of them.
      expect(single, id).not.toContain(id);
      expect(asked(golden("nm-joint-children")), id).not.toContain(id);
      expect(asked(golden("nm-joint-children"), "p2"), id).not.toContain(id);
      expect(asked(golden("nm-claimable-claimed")), id).not.toContain(id);
    }
    // The person preparing away more than six months, alone: no rebate, so its dependants aren't asked, nor the inmate
    // question, which can't change that.
    expect(asked(golden("nm-eic-family", { p1: { nmAbsent6Months: true } }))).not.toContain("nmNonresidentDependants");
    expect(asked(golden("nm-low-income", { p1: { nmAbsent6Months: true } }))).not.toContain("nmInmate6Months");
    // Modified gross income over $36,000 by the income answers: no rebate, so no status test.
    for (const id of ["nmAbsent6Months", "nmInmate6Months"]) expect(asked(golden("nm-low-income", { p1: { nmOtherIncome: "21001" } })), id).not.toContain(id);
    expect(asked(golden("nm-eic-family", { p1: { nmOtherIncome: "6001" } }))).not.toContain("nmNonresidentDependants");
    // A dependant: no rebate, so no question about it, and no teachers' deduction.
    for (const id of ["nmGifts", "nmTeacherSupplies"]) expect(asked(golden("nm-claimable-claimed")), id).not.toContain(id);
    // On a joint return the 529 contributions are the person preparing's to give, once.
    expect(asked(golden("nm-joint-children"))).toContain("nm529");
    expect(asked(golden("nm-joint-children"), "p2")).not.toContain("nm529");
    expect(asked(golden("nm-joint-children"), "p2")).toEqual(expect.arrayContaining(["nmEstimatedPayments", "nmOtherAdditions"]));
  });

  it("takes out a New Mexico bond's federally taxable interest too (PIT-ADJ line 7 may be more than line 1), at most the interest", () => {
    // nm-single: $120 of taxable interest on a Form 1099-INT, none tax-exempt.
    expect(lineOf(golden("nm-single"), "ADJ.1")).toBe("0");
    expect(lineOf(golden("nm-single", { p1: { nmExemptInterest: "120" } }), "ADJ.7")).toBe("120");
    expect(lineOf(golden("nm-single", { p1: { nmExemptInterest: "500" } }), "ADJ.7")).toBe("120");
  });

  it("counts each spouse who can't be claimed on line 5, and adds the spouses' payments before rounding them", () => {
    // A joint return whose person preparing can be claimed: the spouse who can't still counts (the Line 5 Worksheet).
    const claimable = golden("nm-lmi-joint-45000", { p1: { canBeClaimed: true, claimerRefundOnly: false } });
    expect(lineOf(claimable, "PIT1.5")).toBe("1");
    expect(lineOf(golden("nm-lmi-joint-45000"), "PIT1.5")).toBe("2");
    // $100.49 each: $200.98, so $201 on line 30 (and on line 31).
    const payments = golden("nm-joint-children", {
      p1: { nmEstimatedPayments: "100.49", nmExtensionPayment: "100.49" },
      p2: { nmEstimatedPayments: "100.49", nmExtensionPayment: "100.49" },
    });
    expect(lineOf(payments, "PIT1.30")).toBe("201");
    expect(lineOf(payments, "PIT1.31")).toBe("201");
  });

  it("names Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa and the Northern Mariana Islands with New Mexico's own bonds (SUG-10842)", () => {
    const question = rules.questions.get("nmExemptInterest")!;
    for (const name of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) {
      expect(question.ask, name).toContain(name);
      expect(question.help, name).toContain(name);
    }
  });

  // Figures §8, R-NM1 to R-NM3: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, string, string][] = [
    ["R-NM1", "nmOtherAdditions", "New Mexico adds some amounts to your income on Schedule PIT-ADJ that Taxi doesn't work out"],
    ["R-NM2", "nmOtherDeductions", "Taxi doesn't work out this New Mexico deduction or exemption on Schedule PIT-ADJ"],
    ["R-NM3", "nmOtherCredits", "Taxi works out New Mexico's working families tax credit, child income tax credit, low income comprehensive tax rebate and medical care credit for persons 65 or older only"],
  ];
  for (const [id, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const before = golden("nm-joint-children");
        expect(unhandled(before)).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = golden("nm-joint-children", { [who]: { [question]: true } });
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        // The return isn't worked out from its tax on (line 18), nor its credits or balance.
        for (const line of ["PIT1.18", "PIT1.23", "RC.25", "PIT1.25", "PIT1.32", "PIT1.42", "PIT1.38"]) expect(lineOf(input, line), line).toBeNull();
        // Lines 5 to 17 stand.
        expect(lineOf(input, "PIT1.17")).toBe("79800");
      });
    }
  }

  it("refuses a spouse 100 or older on a joint return (R-NM4), either spouse, but works out an unmarried centenarian's", () => {
    const words = "A married person 100 or older exempts half of the couple's community income";
    const input = golden("nm-centenarian-joint-refused");
    expect(unhandled(input).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(blockers(input).p1!.join("\n")).toContain(words);
    // The other spouse 100 or older instead.
    const other = golden("nm-centenarian-joint-refused");
    const births = Object.fromEntries(other.people.map((each) => [each.id, each.birthDate]));
    other.people = other.people.map((each) => ({ ...each, birthDate: births[each.id === "p1" ? "p2" : "p1"]! }));
    expect(unhandled(other).filter((reason) => reason.includes(words))).toHaveLength(1);
    // Unmarried: line 12 takes what is left of net income.
    expect(lineOf(golden("nm-centenarian"), "ADJ.12")).not.toBe("0");
    expect(lineOf(golden("nm-centenarian"), "PIT1.17")).toBe("0");
    expect(unhandled(golden("nm-centenarian"))).toEqual([]);
  });

  it("refuses a working families tax credit beside Schedule 3-A's take-back (R-NM5)", () => {
    const words = "New Mexico hasn't said whether its working families tax credit (25% of the federal earned income credit) starts from the credit before or after that";
    const input = golden("nm-public-benefit-refused");
    expect(lineOf(input, "F1040.32b")).not.toBe("0");
    expect(unhandled(input).filter((reason) => reason.includes(words))).toHaveLength(1);
    expect(blockers(input).p1!.join("\n")).toContain(words);
    expect(lineOf(input, "PIT1.25")).toBeNull();
    // Without the take-back (the federal public benefit kept), the credit is worked out: the federal one isn't taken back.
    expect(unhandled(golden("nm-eic-family")).filter((reason) => reason.includes(words))).toEqual([]);
  });

  // The rebate's status tests (7-2-14(B), (C); [RC25] p. RC-3), Chengjun Yuan's approval on SUG-12240 (card 89fa6a0a).
  // The amounts are SUG-11018 §6's 2026 table: at $30,000 of modified gross income $47, $65 and $94 for 1, 2 and 3
  // exemptions; at $21,000, $94 and $124 for 1 and 2.
  it("counts out of the rebate a spouse who was away or an inmate more than six months, and dependants who weren't residents", () => {
    // nm-joint-rebate-spouse-inmate: without the spouse's answer, both count (2 exemptions, $124); with it, one ($94).
    const both = golden("nm-joint-rebate-spouse-inmate", { p2: { nmInmate6Months: false } });
    expect(lineOf(both, "RC.2a")).toBe("0");
    expect(lineOf(both, "RC.13a")).toBe("2");
    expect(lineOf(both, "RC.14")).toBe("124");
    expect(lineOf(golden("nm-joint-rebate-spouse-inmate"), "RC.14")).toBe("94");
    // Away more than six months counts the spouse out the same way.
    const away = golden("nm-joint-rebate-spouse-inmate", { p2: { nmInmate6Months: false, nmAbsent6Months: true } });
    expect(lineOf(away, "RC.2a")).toBe("1");
    expect(lineOf(away, "RC.14")).toBe("94");
    expect(unhandled(away)).toEqual([]);
    // nm-eic-family: 3 exemptions, $94; one dependant not a resident, 2 ($65); more than the dependants, at most both ($47).
    expect(lineOf(golden("nm-eic-family"), "RC.14")).toBe("94");
    const one = golden("nm-eic-family", { p1: { nmNonresidentDependants: "1" } });
    expect(lineOf(one, "RC.2a")).toBe("1");
    expect(lineOf(one, "RC.14")).toBe("65");
    const five = golden("nm-eic-family", { p1: { nmNonresidentDependants: "5" } });
    expect(lineOf(five, "RC.2a")).toBe("2");
    expect(lineOf(five, "RC.14")).toBe("47");
  });

  // Lines 2c, 2e and 2f, the extra exemptions, are those of the household members the rebate counts: a filer counted out
  // on line 2a, or who can be claimed, adds none ([RC25] p. RC-3; tax check SUG-13031 D4). nm-joint-rebate-spouse-inmate-65
  // and nm-joint-claimable-spouse-65's golden cases show the spouse 65 or older; here the rest of the tax check's rows.
  it("gives no blind or 65-or-older exemption on PIT-RC lines 2c, 2e and 2f to a filer the rebate counts out", () => {
    const born1956 = (input: EngineInput, ids: string[]): EngineInput => ({
      ...input,
      people: input.people.map((person) => (ids.includes(person.id) ? { ...person, birthDate: "1956-02-02" } : person)),
    });
    // The inmate spouse blind: line 2c 0, so line 3 is 1 and the rebate $94, as without the blindness ($124 before).
    const blind = golden("nm-joint-rebate-spouse-inmate", { p2: { isBlind: true } });
    expect(lineOf(blind, "RC.2c")).toBe("0");
    expect(lineOf(blind, "RC.3")).toBe("1");
    expect(lineOf(blind, "RC.14")).toBe("94");
    // Counted in, the same spouse adds the blind exemption: 3, $165.
    const blindIn = golden("nm-joint-rebate-spouse-inmate", { p2: { isBlind: true, nmInmate6Months: false } });
    expect(lineOf(blindIn, "RC.2c")).toBe("1");
    expect(lineOf(blindIn, "RC.3")).toBe("3");
    expect(lineOf(blindIn, "RC.14")).toBe("165");
    // The spouse away more than six months and 65 or older: line 2f 0, $94; counted in, 2f is 2 and line 3 is 4 ($195).
    const away = born1956(golden("nm-joint-rebate-spouse-inmate", { p2: { nmInmate6Months: false, nmAbsent6Months: true } }), ["p2"]);
    expect(lineOf(away, "RC.2f")).toBe("0");
    expect(lineOf(away, "RC.3")).toBe("1");
    expect(lineOf(away, "RC.14")).toBe("94");
    const awayIn = born1956(golden("nm-joint-rebate-spouse-inmate", { p2: { nmInmate6Months: false } }), ["p2"]);
    expect(lineOf(awayIn, "RC.2f")).toBe("2");
    expect(lineOf(awayIn, "RC.3")).toBe("4");
    expect(lineOf(awayIn, "RC.14")).toBe("195");
    // A spouse who can be claimed, blind: line 2c 0, $94.
    const claimable = golden("nm-joint-claimable-spouse-65", { p2: { isBlind: true } });
    expect(lineOf(claimable, "RC.2c")).toBe("0");
    expect(lineOf(claimable, "RC.3")).toBe("1");
    expect(lineOf(claimable, "RC.14")).toBe("94");
    // Both spouses away, both 65 or older, the person preparing blind: no filer qualifies, so line 3 is 0 (it printed 5)
    // and there's no rebate.
    const both = born1956(golden("nm-joint-rebate-spouse-inmate", { p1: { nmAbsent6Months: true, isBlind: true }, p2: { nmInmate6Months: false, nmAbsent6Months: true } }), ["p1", "p2"]);
    expect(lineOf(both, "RC.2a")).toBe("2");
    expect(lineOf(both, "RC.2c")).toBe("0");
    expect(lineOf(both, "RC.2e")).toBe("0");
    expect(lineOf(both, "RC.2f")).toBe("0");
    expect(lineOf(both, "RC.3")).toBe("0");
    expect(lineOf(both, "RC.14")).toBe("0");
    expect(unhandled(both)).toEqual([]);
    // A person preparing 65 or older and blind who can be claimed isn't on line 1, and adds no extra exemption either.
    const claimed = born1956(golden("nm-claimable-claimed", { p1: { isBlind: true } }), ["p1"]);
    expect(lineOf(claimed, "RC.1")).toBe("0");
    expect(lineOf(claimed, "RC.2c")).toBe("0");
    expect(lineOf(claimed, "RC.2e")).toBe("0");
    expect(lineOf(claimed, "RC.3")).toBe("0");
  });

  // [RC25] p. RC-3, line 2a's Example 1: a couple with children, one spouse out of state seven months; then both. Here
  // nm-joint-children at $20,000 and $10,000 of wages: 5 exemptions, $30,000 of modified gross income ($136; 4, $118).
  // The federal earned income credit it now has asks for Schedule 3-A's public benefit: kept; and whether the IRS
  // disallowed either spouse's earned income credit before (Form 8862): no.
  function lowJoint(answers: Record<string, Answers> = {}): EngineInput {
    const input = wages("nm-joint-children", "20000");
    const federal: Record<string, Answers> = {
      p1: { wantsPublicBenefit: "yes", publicBenefitEligibleJoint: "yes", priorDisallowedEic: false },
      p2: { priorDisallowedEic: false },
    };
    return {
      ...input,
      answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...federal[id], ...answers[id] }])),
      slips: input.slips.map((slip) => (slip.type === "W2" && slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "1": "10000", "3": "10000", "5": "10000", "16": "10000" } } : slip)),
    };
  }

  it("follows line 2a's Example 1: one spouse out of New Mexico counts out alone, both count out everyone", () => {
    expect(lineOf(lowJoint(), "RC.13")).toBe("30000");
    expect(lineOf(lowJoint(), "RC.1")).toBe("5");
    expect(lineOf(lowJoint(), "RC.14")).toBe("136");
    // One spouse away: line 2a is 1, line 2b 4, $118.
    const one = lowJoint({ p2: { nmAbsent6Months: true } });
    expect(lineOf(one, "RC.2a")).toBe("1");
    expect(lineOf(one, "RC.2b")).toBe("4");
    expect(lineOf(one, "RC.14")).toBe("118");
    expect(unhandled(one)).toEqual([]);
    // Both away: line 2a is 5, line 2b 0, no rebate, and the dependants aren't asked.
    const both = lowJoint({ p1: { nmAbsent6Months: true }, p2: { nmAbsent6Months: true } });
    expect(lineOf(both, "RC.2a")).toBe("5");
    expect(lineOf(both, "RC.2b")).toBe("0");
    expect(lineOf(both, "RC.14")).toBe("0");
    expect(unhandled(both)).toEqual([]);
    expect(asked(both)).not.toContain("nmNonresidentDependants");
    // A spouse who can be claimed isn't on line 5 (nor are the children: a couple who can be claimed claims no
    // dependant), so isn't counted out again on line 2a, and isn't asked the status tests: 1 exemption, $47.
    const claimable = lowJoint({ p2: { canBeClaimed: true } });
    expect(lineOf(claimable, "RC.1")).toBe("1");
    expect(lineOf(claimable, "RC.2a")).toBe("0");
    expect(lineOf(claimable, "RC.14")).toBe("47");
    for (const id of ["nmAbsent6Months", "nmInmate6Months"]) expect(asked(claimable, "p2"), id).not.toContain(id);
    // The person preparing away, the spouse claimable: neither qualifies, so no rebate and no refusal.
    const neither = lowJoint({ p1: { nmAbsent6Months: true }, p2: { canBeClaimed: true } });
    expect(lineOf(neither, "RC.14")).toBe("0");
    expect(unhandled(neither)).toEqual([]);
  });

  it("gives no rebate where no filer qualifies, alone or both spouses, and nothing else changes", () => {
    // nm-low-income, away more than six months or an inmate: no rebate ($124), so $124 less refund; line 2a is everyone.
    for (const answer of ["nmAbsent6Months", "nmInmate6Months"]) {
      const input = golden("nm-low-income", { p1: { [answer]: true } });
      expect(lineOf(input, "RC.2a"), answer).toBe("1");
      expect(lineOf(input, "RC.2b"), answer).toBe("0");
      expect(lineOf(input, "RC.14"), answer).toBe("0");
      expect(lineOf(input, "PIT1.25"), answer).toBe("86");
      expect(lineOf(input, "PIT1.42"), answer).toBe("236");
      expect(unhandled(input), answer).toEqual([]);
    }
    // Both spouses: neither qualifies, so none.
    const neither = golden("nm-joint-rebate-spouse-inmate", { p1: { nmAbsent6Months: true } });
    expect(lineOf(neither, "RC.2a")).toBe("2");
    expect(lineOf(neither, "RC.14")).toBe("0");
    expect(unhandled(neither)).toEqual([]);
  });

  it("refuses a joint return whose person preparing doesn't qualify for the rebate and whose spouse does (R-NM6), and only one", () => {
    const input = golden("nm-joint-rebate-spouse-inmate", { p1: { nmAbsent6Months: true }, p2: { nmInmate6Months: false } });
    expect(unhandled(input)).toEqual([REBATE]);
    expect(blockers(input).p1).toContain(REBATE);
    for (const line of ["PIT1.18", "RC.14", "PIT1.24", "PIT1.25", "PIT1.42"]) expect(lineOf(input, line), line).toBeNull();
    // Lines 5 to 17 and the modified gross income stand.
    expect(lineOf(input, "PIT1.17")).toBe("0");
    expect(lineOf(input, "RC.13")).toBe("21000");
    // An inmate the same way.
    expect(unhandled(golden("nm-joint-rebate-spouse-inmate", { p1: { nmInmate6Months: true }, p2: { nmInmate6Months: false } }))).toEqual([REBATE]);
    // Where no rebate can be paid, nothing is refused: modified gross income over $36,000 by the answers, where the status
    // tests aren't asked, or the household's over it already (nm-joint-children, where none of the questions is asked).
    const over = golden("nm-joint-rebate-spouse-inmate", { p1: { nmAbsent6Months: true, nmOtherIncome: "15001" }, p2: { nmInmate6Months: false } });
    expect(unhandled(over)).toEqual([]);
    expect(asked(over)).not.toContain("nmAbsent6Months");
    expect(unhandled(golden("nm-joint-children", { p1: { nmAbsent6Months: true } }))).toEqual([]);
  });

  // R-NM7 (Taxi Lead's answer on card 8d9a6676): a joint return whose person preparing can be claimed and whose spouse
  // can't, where the spouse's own claim could change the result. The figures test only the person preparing's
  // canBeClaimed (SUG-11018 §10.1 item 4), so the rebate, the medical care credit, the child income tax credit and the
  // teachers' deduction are 0; TRD's instructions say the spouse "may still qualify to claim rebates or credits". The guard
  // follows the figures' limits, so it refuses where the spouse's claim could change the result, not only where it would.
  it("refuses a joint return whose person preparing can be claimed and whose spouse can't (R-NM7) where the spouse's own claim could change it, and not outside the figures' limits", () => {
    const claimable: Answers = { canBeClaimed: true, claimerRefundOnly: true };
    const refused = (input: EngineInput) => {
      expect(unhandled(input)).toEqual([CLAIMABLE]);
      expect(unhandled(input, "p2")).toEqual([]);
      expect(blockers(input).p1).toContain(CLAIMABLE);
      for (const line of ["PIT1.18", "RC.14", "RC.23", "RC.25", "PIT1.25", "PIT1.42", "PIT1.38"]) expect(lineOf(input, line), line).toBeNull();
    };
    // Income the federal return holds within the rebate's $36,000: nm-joint-rebate-spouse-inmate's $18,000.
    const lowIncome = golden("nm-joint-rebate-spouse-inmate", { p1: claimable, p2: { nmInmate6Months: false } });
    expect(lineOf(lowIncome, "NMR.incomeKnown")).toBe("18000");
    refused(lowIncome);
    // Lines 5 to 17 stand: the spouse alone on line 5.
    expect(lineOf(lowIncome, "PIT1.5")).toBe("1");
    expect(lineOf(lowIncome, "PIT1.17")).toBe("0");
    // A qualifying child, whose child income tax credit for line 9's AGI is over 0: nm-joint-children's three, $82 each at
    // $120,000.
    const children = golden("nm-joint-children", { p1: claimable });
    expect(lineOf(children, "NMCITC.2")).toBe("82");
    refused(children);
    // A spouse 65 or older with $28,000 or more of medical care (nm-medical-65's $2,800 credit).
    const medical = golden("nm-medical-65", { p1: claimable });
    expect(lineOf(medical, "NMR.incomeKnown")).toBe("86000");
    refused(medical);
    // The figures test the medical care at 65 of the couple (NMR.medical65): the person preparing 70, the spouse 56.
    const mixed = golden("nm-medical-65", { p1: claimable });
    mixed.people = mixed.people.map((each) => (each.id === "p2" ? { ...each, birthDate: "1970-03-03" } : each));
    expect(lineOf(mixed, "NMR.medical65")).toBe("1");
    refused(mixed);
    // The spouse's own school supplies as a public school teacher (nm-itemized-joint, $250,000, no child, under 65).
    const teacher = golden("nm-itemized-joint", { p1: claimable, p2: { nmTeacherSupplies: "500" } });
    expect(asked(teacher, "p2")).toContain("nmTeacherSupplies");
    refused(teacher);
    // Outside those, the figures' $0 stands: over $36,000, no qualifying child, no medical care answer, no supplies.
    for (const [name, input] of [
      ["nm-itemized-joint", golden("nm-itemized-joint", { p1: claimable })],
      ["nm-retirees-joint", golden("nm-retirees-joint", { p1: claimable })],
      ["nm-medical-65", golden("nm-medical-65", { p1: { ...claimable, nmMedical65: false } })],
    ] as const) {
      expect(unhandled(input), name).toEqual([]);
      expect(lineOf(input, "RC.26"), name).toBe("0");
    }
    // The child income tax credit is at least $27 a child at any income (over $350,000 of AGI), so a qualifying child is
    // always a reason: nm-joint-children at $500,000 of wages.
    const rich = golden("nm-joint-children", { p1: claimable });
    rich.slips = rich.slips.map((slip) => (slip.type === "W2" && slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "1": "500000", "3": "176100", "5": "500000", "16": "500000" } } : slip));
    expect(lineOf(rich, "NMCITC.2")).toBe("27");
    refused(rich);
    // Neither can be claimed, or both: nothing to refuse.
    expect(unhandled(golden("nm-joint-rebate-spouse-inmate", { p2: { nmInmate6Months: false } }))).toEqual([]);
    expect(unhandled(golden("nm-joint-rebate-spouse-inmate", { p1: claimable, p2: { ...claimable, nmInmate6Months: false } }))).toEqual([]);
  });

  // Both edges of card 8d9a6676 the other way round give the figures' result, and refuse nothing.
  it("works out the reverse of R-NM6 and R-NM7: the spouse away or an inmate is counted out on line 2a, a spouse who can be claimed is left off line 5", () => {
    // The spouse an inmate more than six months, the person preparing not (nm-joint-rebate-spouse-inmate): NMR.spouseOut,
    // line 2a 1, one exemption at $21,000 of modified gross income: $94.
    const spouseOut = golden("nm-joint-rebate-spouse-inmate");
    expect(lineOf(spouseOut, "NMR.spouseOut")).toBe("1");
    expect(lineOf(spouseOut, "RC.2a")).toBe("1");
    expect(lineOf(spouseOut, "RC.14")).toBe("94");
    expect(unhandled(spouseOut)).toEqual([]);
    // The spouse can be claimed, the person preparing can't: not on line 5, so one exemption, $94 again.
    const spouseClaimable = golden("nm-joint-rebate-spouse-inmate", { p2: { canBeClaimed: true, claimerRefundOnly: true, nmInmate6Months: false } });
    expect(lineOf(spouseClaimable, "PIT1.5")).toBe("1");
    expect(lineOf(spouseClaimable, "RC.1")).toBe("1");
    expect(lineOf(spouseClaimable, "RC.2a")).toBe("0");
    expect(lineOf(spouseClaimable, "RC.14")).toBe("94");
    expect(unhandled(spouseClaimable)).toEqual([]);
  });

  // R-NM8: New Mexico credits tax paid to "another state" (7-2-13), which counts "any political subdivision of a foreign
  // country" (7-2-2(U)), so a Canadian province's tax on wages for work done in Canada, and on interest and dividends
  // in a year the person lived outside the United States (where they lived isn't asked); Canada alone taxes them for
  // someone in the United States all year (Part XIII).
  it("refuses Canadian tax a province may have taxed (R-NM8): on wages for work in Canada, a Canadian employer's or a W-2's, the person preparing's or the spouse's, or on interest and dividends in a year abroad, and not without it", () => {
    const abroad = (tax: string, wages: "canadianWages" | "w2WagesWorkInCanada"): Answers => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: tax, canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", canadianWagesWorkInUs: "no", w2WagesWorkInCanada: "0", foreignLossAccount: false, [wages]: "30000",
    });
    for (const wages of ["canadianWages", "w2WagesWorkInCanada"] as const) {
      const canadian = (tax: string) => golden("nm-single", { p1: abroad(tax, wages) });
      expect(unhandled(canadian("0")), wages).not.toContain(CANADA);
      expect(unhandled(canadian("4000")).filter((each) => each === CANADA), wages).toHaveLength(1);
      expect(blockers(canadian("4000")).p1, wages).toContain(CANADA);
      expect(lineOf(canadian("4000"), "PIT1.18"), wages).toBeNull();
      // The spouse's, on a joint return: once, on the person preparing's return.
      const spouse = golden("nm-joint-children", { p2: abroad("4000", wages) });
      expect(unhandled(spouse).filter((each) => each === CANADA), wages).toHaveLength(1);
      expect(unhandled(spouse, "p2"), wages).not.toContain(CANADA);
      expect(blockers(spouse).p1, wages).toContain(CANADA);
      expect(unhandled(golden("nm-joint-children", { p2: abroad("0", wages) })), wages).not.toContain(CANADA);
    }
    // Canada's 15% on dividends paid to someone in the United States all year: Canada's own, nothing to refuse. While
    // they lived in Canada part of the year, a province's tax may be in it: refused, the spouse's too.
    const dividends = (lived: boolean): Answers => ({
      ...abroad("0", "canadianWages"), canadianWages: "0", canadianDividends: "1000", canadianInvestmentTax: "150", livedAbroadPartYear: lived, usHomeHalfYear: true,
    });
    expect(unhandled(golden("nm-single", { p1: dividends(false) }))).not.toContain(CANADA);
    expect(unhandled(golden("nm-single", { p1: dividends(true) })).filter((each) => each === CANADA)).toHaveLength(1);
    expect(unhandled(golden("nm-joint-children", { p2: dividends(true) })).filter((each) => each === CANADA)).toHaveLength(1);
    expect(unhandled(golden("nm-joint-children", { p2: dividends(false) }))).not.toContain(CANADA);
    // Each person's own wages with their own tax, and their own dividends' tax with their own year abroad: crossed
    // between the spouses, nothing to refuse.
    const crossedWages = golden("nm-joint-children", { p1: { ...abroad("0", "canadianWages") }, p2: { ...abroad("4000", "canadianWages"), canadianWages: "0" } });
    expect(unhandled(crossedWages)).not.toContain(CANADA);
    const crossedDividends = golden("nm-joint-children", { p1: { ...dividends(true), canadianInvestmentTax: "0" }, p2: dividends(false) });
    expect(unhandled(crossedDividends)).not.toContain(CANADA);
  });

  it("counts in modified gross income and gross income what federal AGI holds: a nonqualified plan's pension on a W-2, a code G rollover's taxable part", () => {
    // nm-low-income: $15,000 of wages, modified gross income $15,000 and a $124 rebate. $5,000 of the W-2's box 1 a
    // pension from a nonqualified plan (Schedule 1, line 8t): still $15,000 of AGI, so the same.
    const base = golden("nm-low-income");
    const nqdc = { ...base, slips: base.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, NQ: "5000" } } : slip)) };
    expect(lineOf(nqdc, "F1040.11a")).toBe("15000");
    expect(lineOf(nqdc, "RC.13")).toBe(lineOf(base, "RC.13"));
    expect(lineOf(nqdc, "RC.14")).toBe("124");
    expect(lineOf(nqdc, "NMR.grossIncome")).toBe(lineOf(base, "NMR.grossIncome"));
    // $8,000 of wages and $8,000 rolled from a plan to a Roth IRA, all taxable (code G, box 2a): $16,000 of AGI, and of
    // modified gross income; a rollover with nothing taxable stays out.
    const low = wages("nm-low-income", "8000");
    const rollover = (taxable: string): EngineInput => ({
      ...low,
      answers: { p1: { ...low.answers.p1, hasPension: true } },
      slips: [...low.slips, { id: "p1-r-g", person: "p1", type: "R", issuer: "Mesa Retirement System", boxes: { "1": "8000", "2A": taxable, "7A": "G" } }],
    });
    expect(lineOf(rollover("8000"), "F1040.11a")).toBe("16000");
    expect(lineOf(rollover("8000"), "RC.5")).toBe("8000");
    expect(lineOf(rollover("8000"), "RC.13")).toBe("16000");
    expect(lineOf(rollover("0"), "RC.5")).toBe("0");
  });

  it("takes a public school teacher's school supplies only from someone who can't be claimed, the spouse filing jointly too", () => {
    const supplies = (who: "p1" | "p2", canBeClaimed: boolean) =>
      golden("nm-lmi-joint-45000", { [who]: { nmTeacherSupplies: "800", ...(canBeClaimed ? { canBeClaimed: true, claimerRefundOnly: false } : {}) } });
    expect(lineOf(supplies("p2", false), "ADJ.27")).toBe("800");
    expect(lineOf(supplies("p2", true), "ADJ.27")).toBe("0");
    expect(asked(supplies("p2", true), "p2")).not.toContain("nmTeacherSupplies");
    expect(asked(supplies("p2", false), "p2")).toContain("nmTeacherSupplies");
  });

  it("asks the rebate's income and status questions only of a full-year New Mexico resident, whose rebate Taxi works out", () => {
    const rebate = ["nmWorkersComp", "nmPublicAssistance", "nmExcludedGain", "nmGifts", "nmOtherIncome", "nmAbsent6Months", "nmInmate6Months"];
    expect(asked(golden("nm-low-income"))).toEqual(expect.arrayContaining(rebate));
    // A part-year resident: ST.scope refuses the return, and the rebate's questions aren't asked.
    const partYear = golden("nm-low-income", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear).join(" ")).toContain("You didn't live in New Mexico all of 2026");
    for (const id of rebate) expect(asked(partYear), id).not.toContain(id);
    // A joint return whose spouse didn't live in New Mexico all year: the same, for both of them.
    const spouse = golden("nm-joint-rebate-spouse-inmate", { p2: { livedInStateAllYear: false } });
    expect(unhandled(spouse).join(" ")).toContain("Your spouse didn't live in New Mexico all of 2026");
    for (const id of rebate) expect(asked(spouse), id).not.toContain(id);
    for (const id of ["nmAbsent6Months", "nmInmate6Months"]) expect(asked(spouse, "p2"), id).not.toContain(id);
  });

  it("asks the rebate's status tests only once the income and Personal info's residency answers leave a rebate possible", () => {
    // $250,000 of AGI, the residency answers not given yet: no rebate whatever they are, so no status test.
    const input = golden("nm-itemized-joint");
    for (const id of ["p1", "p2"]) delete input.answers[id]!.livedInStateAllYear;
    for (const who of ["p1", "p2"]) for (const id of ["nmAbsent6Months", "nmInmate6Months"]) expect(asked(input, who), `${who} ${id}`).not.toContain(id);
    // Under the rebate's income, they wait for the residency answers: a part-year resident gets no rebate.
    const low = golden("nm-joint-rebate-spouse-inmate");
    for (const id of ["p1", "p2"]) delete low.answers[id]!.livedInStateAllYear;
    for (const who of ["p1", "p2"]) for (const id of ["nmAbsent6Months", "nmInmate6Months"]) expect(asked(low, who), `${who} ${id}`).not.toContain(id);
    expect(asked(golden("nm-joint-rebate-spouse-inmate"), "p2")).toEqual(expect.arrayContaining(["nmAbsent6Months", "nmInmate6Months"]));
    // A joint return whose spouse lives in another state: refused (ST.scope), and the person preparing isn't asked
    // whether they lived in New Mexico all year, which nothing then reads.
    const apart = golden("nm-joint-rebate-spouse-inmate");
    apart.people = apart.people.map((each) => (each.id === "p2" ? { ...each, province: "TX" } : each));
    delete apart.answers.p1!.livedInStateAllYear;
    expect(unhandled(apart).join(" ")).toContain("One of you lived in another state on December 31");
    expect(asked(apart)).not.toContain("livedInStateAllYear");
  });

  it("refuses R-NM7 on a spouse's school supplies only where line 27 would take them: a whole dollar or more", () => {
    const supplies = (amount: string) =>
      golden("nm-lmi-joint-45000", { p1: { canBeClaimed: true, claimerRefundOnly: false }, p2: { nmTeacherSupplies: amount } });
    expect(lineOf(supplies("0"), "NMR.spouseMayClaim")).toBe("0");
    expect(lineOf(supplies("0.40"), "NMR.spouseMayClaim")).toBe("0");
    expect(lineOf(supplies("0.50"), "NMR.spouseMayClaim")).toBe("1");
  });

  it("rounds each line once: the spouses' amounts, and each line's parts, are added before rounding", () => {
    // $100.49 each, $200.98 together: $201.
    const each = { nmActiveDutyPay: "100.49", nmTeacherSupplies: "100.49", nmExemptInterest: "100.49" };
    const base = golden("nm-lmi-joint-45000", { p1: { ...each, hasInterest: true }, p2: { ...each, hasInterest: true } });
    const joint: EngineInput = {
      ...base,
      slips: [
        ...base.slips,
        { id: "p1-int-r", person: "p1", type: "INT", issuer: "Rio Grande Savings", boxes: { "1": "0", "3": "100.49", "8": "100.49" } },
        { id: "p2-int-r", person: "p2", type: "INT", issuer: "Rio Grande Savings", boxes: { "1": "0", "3": "100.49", "8": "100.49" } },
      ],
    };
    for (const id of ["ADJ.7", "ADJ.9", "ADJ.17", "ADJ.27"]) expect(lineOf(joint, id), id).toBe("201");
    // PIT-RC line 11: $100.49 of interest and $100.49 of other income, $201.
    const low = golden("nm-low-income", { p1: { hasInterest: true, nmOtherIncome: "100.49" } });
    const interest: EngineInput = { ...low, slips: [...low.slips, { id: "p1-int-r", person: "p1", type: "INT", issuer: "Rio Grande Savings", boxes: { "1": "100.49" } }] };
    expect(lineOf(interest, "RC.11")).toBe("201");
  });

  it("refuses a rebate the losses netted in a Form 1099-B summary could change (R-NM9), and works out one they can't", () => {
    // The rebate is line 14; line 9 is the gains (tax check SUG-13031 N1).
    const words = "(Schedule PIT-RC, line 14) counts on line 9 the gain of each sale on your Forms 1099-B, not reduced by the losses their summaries net";
    // A single filer and one box D summary: line 9 is at least the summary's gain and at most its proceeds (tax check
    // SUG-12973 D1).
    const summary = (pay: string, proceeds: string, basis: string): EngineInput => {
      const input = wages("nm-low-income", pay);
      return {
        ...input,
        answers: { p1: { ...input.answers.p1, hasBrokerSales: true } },
        slips: [...input.slips, { id: "p1-b-d", person: "p1", type: "B", issuer: "Big Broker", boxes: { CAT: "D", "1D": proceeds, "1E": basis } }],
      };
    };
    // $20,000 of wages, $10,000 of proceeds and $9,000 of basis: line 13 $21,000 ($94) to $30,000 ($47).
    const refused = summary("20000", "10000", "9000");
    expect(lineOf(refused, "RC.13")).toBe("21000");
    expect(lineOf(refused, "NMR.rebate")).toBe("94");
    expect(lineOf(refused, "NMR.rebateMost")).toBe("47");
    const reasons = unhandled(refused).filter((reason) => reason.includes(words));
    expect(reasons).toHaveLength(1);
    expect(blockers(refused).p1).toContain(reasons[0]);
    expect(lineOf(refused, "RC.14")).toBeNull();
    // $2,000 of wages, $300 of proceeds and $200 of basis: $2,100 to $2,300, $260 either way.
    const computed = summary("2000", "300", "200");
    expect(lineOf(computed, "NMR.gainMore")).toBe("200");
    expect(unhandled(computed).filter((reason) => reason.includes(words))).toEqual([]);
    expect(lineOf(computed, "RC.14")).toBe("260");
    // Rounded once, as line 9 is: $0.98 of proceeds and $0.49 of basis at $36,000 of wages make line 13 $36,001 at most.
    const edge = summary("36000", "0.98", "0.49");
    expect(lineOf(edge, "RC.13")).toBe("36000");
    expect(lineOf(edge, "NMR.rc13Most")).toBe("36001");
    expect(unhandled(edge).filter((reason) => reason.includes(words))).toHaveLength(1);
    // The spouse's summary on a joint return counts too: $22,000 ($94) to $31,000 ($47).
    const joint = golden("nm-joint-rebate-spouse-inmate", { p2: { hasBrokerSales: true } });
    joint.slips = [...joint.slips, { id: "p2-b-d", person: "p2", type: "B", issuer: "Big Broker", boxes: { CAT: "D", "1D": "10000", "1E": "9000" } }];
    expect(unhandled(joint).filter((reason) => reason.includes(words))).toHaveLength(1);
    // Someone who can be claimed gets no rebate either way: nothing to refuse.
    const claimable = summary("20000", "10000", "9000");
    claimable.answers.p1 = { ...claimable.answers.p1, canBeClaimed: true, claimerRefundOnly: false };
    expect(unhandled(claimable).filter((reason) => reason.includes(words))).toEqual([]);
    expect(lineOf(claimable, "RC.14")).toBe("0");
  });

  it("refuses what every state's return refuses, in New Mexico's words", () => {
    const partYear = golden("nm-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in New Mexico all of 2026: you file Form PIT-1 with Schedule PIT-B, which Taxi doesn't prepare"]);
    expect(blockers(partYear).p1).toContain(unhandled(partYear)[0]);
    expect(lineOf(partYear, "PIT1.18")).toBeNull();
    const otherState = golden("nm-single");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "AZ" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (Form PIT-1, line 20) on your New Mexico return",
    );
    // New Mexico has no reciprocity agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
    const twoStates = golden("nm-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "AZ" } : each));
    expect(unhandled(twoStates).join("\n")).toContain("your New Mexico return is then Form PIT-1 with Schedule PIT-B");
  });

  it("names its forms by the New Mexico Taxation and Revenue Department while they aren't out, each schedule where it applies, and draws none", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "New Mexico Taxation and Revenue Department");
    // nm-single: an exemption on Schedule PIT-ADJ (line 15), no rebate or credit.
    expect(agency(golden("nm-single"))).toEqual({
      agency: "New Mexico Taxation and Revenue Department",
      forms: ["Form PIT-1, New Mexico Personal Income Tax Return", "Schedule PIT-ADJ, Schedule of Additions, Deductions, and Exemptions"],
    });
    // nm-joint-children: the child income tax credit (line 24), nothing on lines 11 or 15.
    expect(agency(golden("nm-joint-children"))!.forms).toEqual(["Form PIT-1, New Mexico Personal Income Tax Return", "Schedule PIT-RC, Rebate and Credit Schedule"]);
    expect(agency(golden("nm-joint-children"), "p2")).toBeUndefined();
    // Six dependants: Schedule PIT-S, and the worksheet's note.
    const six = golden("nm-joint-children");
    const extra = six.family.dependants.map((each, i) => ({ ...each, id: `d${i + 4}`, name: `${each.name} Junior`, birthDate: `201${i + 5}-03-0${i + 1}` }));
    six.family = { ...six.family, dependants: [...six.family.dependants, ...extra] };
    expect(lineOf(six, "NMR.dependants")).toBe("6");
    expect(agency(six)!.forms).toContain("Schedule PIT-S, Supplemental Schedule for Dependents");
    expect(toDo(six).join("\n")).toContain("You have more than five dependants: list the others on Schedule PIT-S");
    expect(toDo(golden("nm-joint-children")).join("\n")).not.toContain("Schedule PIT-S");
    expect([...rules.forms.keys()].filter((id) => /^PIT/.test(id))).toEqual([]);
  });

  it("says the tax is Taxi's estimate until TRD's 2026 tax rate table is out, on the worksheet where there is New Mexico taxable income and on Finish", () => {
    expect(toDo(golden("nm-single"))).toContain(PROVISIONAL);
    expect(toDo(golden("nm-claimable-claimed"))).not.toContain(PROVISIONAL);
    expect(lineOf(golden("nm-claimable-claimed"), "PIT1.17")).toBe("0");
    expect(newMexico.disclosures).toContain(PROVISIONAL);
  });

  it("says its notes where they apply: an ITIN, a refund of $1 or less", () => {
    const notes = (input: EngineInput) => toDo(input).slice(1).join("\n");
    const itin = "If you have an ITIN instead of a Social Security number, write it everywhere Form PIT-1";
    const small = "doesn't pay a refund of $1 or less unless you attach a signed statement";
    expect(notes(golden("nm-single"))).not.toContain(itin);
    expect(notes(golden("nm-itin-hoh-child"))).toContain(itin);
    expect(notes(golden("nm-single"))).not.toContain(small);
    // nm-tax-table-100000 owes $873; $874 of estimated payments leaves a $1 refund, $875 one of $2.
    expect(lineOf(golden("nm-tax-table-100000", { p1: { nmEstimatedPayments: "874" } }), "PIT1.42")).toBe("1");
    expect(notes(golden("nm-tax-table-100000", { p1: { nmEstimatedPayments: "874" } }))).toContain(small);
    expect(notes(golden("nm-tax-table-100000", { p1: { nmEstimatedPayments: "875" } }))).not.toContain(small);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    expect(toDo(golden("nm-single"))[0]).toBe(newMexico.toDo.alone);
    expect(toDo(golden("nm-joint-children"))[0]).toBe(newMexico.toDo.joint);
    for (const text of [newMexico.toDo.alone, newMexico.toDo.joint, newMexico.mail, newMexico.finish, newMexico.disclosures!]) {
      expect(text).not.toMatch(/[{}]/);
    }
    expect(newMexico.toDo.alone).toContain("the residency letter R in box 1e");
    expect(newMexico.toDo.joint).toContain("both of you, even if only one had income");
    expect(newMexico.mail).toContain("April 15, 2027");
    expect(newMexico.mail).toContain("P.O. Box 8390, Santa Fe, NM 87504-8390, with Form PIT-PV");
    expect(newMexico.mail).toContain("P.O. Box 25122, Santa Fe, NM 87504-5122");
    expect(newMexico.mail).toContain("don't use staples or tape");
    expect(newMexico.mail).toContain("not a photocopy");
    expect(newMexico.mail).toContain("New Mexico accepts the IRS's automatic six-month extension");
  });
});

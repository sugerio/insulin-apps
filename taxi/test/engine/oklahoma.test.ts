import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Oklahoma's 2026 resident return (rules/us/2026/states/ok/, SUG-12289, from SUG-11010's figures): what its golden
// cases don't show. Each of Oklahoma's own refusals (R-OK1 to R-OK8, R-OK11 to R-OK16) stops the printing, once, the
// person's and on a joint return the spouse's; the tax table and the worksheet hold at their edges; the filing
// requirement and the spouses' rules hold; its questions are asked only where they change the return, Form 538-S's two
// status answers (okDisabled, okSalesTaxBarred) and whether someone it counts lived outside Oklahoma (okClaimedLivedOutside)
// only where they can change its line 15; its notes are said where they
// apply; and Finish and the worksheet say how to file it, with SUG-4203's caution.

const rules = rulesFor("us", 2026)!;
const oklahoma = rules.states.find((state) => state.code === "OK")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case with each W-2's wages (boxes 1, 3, 5 and 16) set to an amount. */
function withWages(name: string, wages: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name, answers);
  return { ...input, slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": wages, "3": wages, "5": wages, "16": wages } } : slip)) };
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
const missing = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.missing.map((each) => each.question);
/** A golden case with one of an adult's answers left unanswered. */
function unanswered(name: string, question: string, personId = "p1"): EngineInput {
  const input = golden(name);
  const { [question]: _left, ...rest } = input.answers[personId]!;
  return { ...input, answers: { ...input.answers, [personId]: rest } };
}
const notes = (input: EngineInput) => {
  const evaluation = new Evaluation(rules, input);
  const line = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(oklahoma, stateJoint(oklahoma, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
};
const caution = "The Oklahoma Tax Commission hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.";
// The federal refusal of a spouse's boxes on line 12d on a separate return (rules/us/2025/screening.yaml), and R-OK14.
const separateSpouse =
  "Filing separately, your spouse's boxes on Form 1040, line 12d (born before January 2, 1962, or blind) count when your spouse had no income, isn't filing a return and can't be claimed as a dependent, which this app doesn't work out yet";
const hohSpouse =
  "Married and filing as head of household, your spouse's special exemption (65 or older) and blind exemption on Form 511 count when your spouse had no income, isn't filing a return and can't be claimed as a dependent, which Taxi doesn't work out yet: Taxi doesn't prepare this Oklahoma return yet";
// R-OK15: a married filer not filing jointly, whose spouse 65 or older Form 538-S and Oklahoma's law count differently.
const spouse65 =
  "Married and not filing jointly, Form 538-S raises its sales tax relief credit's limit to $50,000 of household income when your spouse is 65 or older by December 31, 2026, while Oklahoma's law (68 O.S. 5011) tests only your own age, and Taxi doesn't settle which applies (nor does it know your spouse's age when your spouse's return isn't in Taxi): Taxi doesn't prepare this Oklahoma return yet";
// R-OK16: a dependant, or a spouse claimed on a return not filed jointly, who lived outside Oklahoma in the year.
const elsewhere =
  "A dependent you claim, or your spouse claimed on this return, lived outside Oklahoma at some time in 2026, and Oklahoma's sales tax relief credit (Form 538-S) counts the exemption only of someone who lived in Oklahoma all year (68 O.S. 5011(D)(3)), which Taxi doesn't work out yet: Taxi doesn't prepare this Oklahoma return yet";

describe("Oklahoma's 2026 return (Form 511)", () => {
  it("is prepared beside the federal return for an Oklahoma resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("ok-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Oklahoma", "530", "0"],
    ]);
    expect(evaluation.line("p1", "OKR.net").value?.toString()).toBe("530");
    // Living in Texas: no Oklahoma return, and no Oklahoma question asked.
    const texas = golden("ok-single");
    texas.people = texas.people.map((each) => ({ ...each, province: "TX" }));
    const elsewhere = new Evaluation(rules, texas).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("ok"))).toEqual([]);
  });

  it("puts a joint Form 511 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("ok-retirees-joint"));
    // One spouse's government pension (line 5) and the other's other retirement income (line 6), each up to $10,000.
    expect(evaluation.line("p1", "OKA.5").value?.toString()).toBe("10000");
    expect(evaluation.line("p1", "OKA.6").value?.toString()).toBe("10000");
    expect(evaluation.line("p2", "OKR.return").value?.toString()).toBe("0");
    for (const id of ["F511.1", "OKA.18", "F511.14", "F511.38"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Oklahoma");
  });

  it("files two Forms 511 for spouses filing separately, each with its own deduction, exemption and tax", () => {
    const evaluation = new Evaluation(rules, golden("ok-separate"));
    expect(["p1", "p2"].map((id) => evaluation.line(id, "OKR.return").value?.toString())).toEqual(["1", "1"]);
    expect(["p1", "p2"].map((id) => evaluation.line(id, "F511.10").value?.toString())).toEqual(["6350", "6350"]);
    expect(["p1", "p2"].map((id) => evaluation.line(id, "F511.14").value?.toString())).toEqual(["5304", "1796"]);
    // The single rates and the separate special exemption's limit ($12,500) apply to each.
    expect(evaluation.line("p1", "OKR.jointRates").value?.toString()).toBe("0");
    expect(evaluation.line("p1", "OKR.specialLimit").value?.toString()).toBe("12500");
  });

  it("takes the tax from the table at each row's middle below $95,000, and from the worksheet from $95,000", () => {
    expect([lineOf(golden("ok-tax-table-94999"), "F511.13"), lineOf(golden("ok-tax-table-94999"), "F511.14a")]).toEqual(["94999", "4059"]);
    expect([lineOf(golden("ok-tax-formula-95000"), "F511.13"), lineOf(golden("ok-tax-formula-95000"), "F511.14a")]).toEqual(["95000", "4060"]);
    // The joint worksheet's $3,845 at $95,000, where the brackets give $3,845.50.
    expect([lineOf(golden("ok-joint-formula-95000"), "F511.13"), lineOf(golden("ok-joint-formula-95000"), "F511.14a")]).toEqual(["95000", "3845"]);
    // Below $3,750 the table's first row is 0, and a negative taxable income (no floor on line 13) is taxed 0.
    expect([lineOf(golden("ok-filing-threshold-over"), "F511.13"), lineOf(golden("ok-filing-threshold-over"), "F511.14a")]).toEqual(["1", "0"]);
    expect([lineOf(golden("ok-dependent-student"), "F511.13"), lineOf(golden("ok-dependent-student"), "F511.14a")]).toEqual(["-3350", "0"]);
    // $14,793 joint, the packet's own example: the row $14,750 to $14,800, $235.
    const example = withWages("ok-joint-eic-one-earner", "28993");
    expect(lineOf(example, "F511.13")).toBe("14793");
    expect(lineOf(example, "F511.14a")).toBe("235");
  });

  it("requires the return over Chart A's gross income, or Chart B's $6,350 for someone another can claim", () => {
    expect(lineOf(golden("ok-filing-threshold-at"), "OKR.grossIncome")).toBe("7350");
    expect(lineOf(golden("ok-filing-threshold-at"), "OKR.required")).toBe("0");
    expect(lineOf(golden("ok-filing-threshold-over"), "OKR.required")).toBe("1");
    // Someone their parents can claim (Chart B): $6,350 isn't over it, $6,351 is.
    expect(lineOf(withWages("ok-claimable-claimed", "6350"), "OKR.required")).toBe("0");
    expect(lineOf(withWages("ok-claimable-claimed", "6351"), "OKR.required")).toBe("1");
    expect(lineOf(golden("ok-dependent-student"), "OKR.required")).toBe("0");
    // A head of household's $10,350, a joint return's $14,700.
    expect(lineOf(withWages("ok-hoh-care", "10350"), "OKR.required")).toBe("0");
    expect(lineOf(withWages("ok-hoh-care", "10351"), "OKR.required")).toBe("1");
    expect(lineOf(golden("ok-joint-formula-95000"), "OKR.required")).toBe("1");
  });

  it("says when Oklahoma doesn't require the return, and files it all the same", () => {
    const threshold = new Evaluation(rules, golden("ok-filing-threshold-at"));
    expect(notesOf(rules, threshold, "p1", "finish")).toContain(
      "Oklahoma's filing requirement doesn't ask you to file Form 511 for 2026: Taxi prepared it all the same. File it to get back Oklahoma tax withheld, or a refundable Oklahoma credit, on it",
    );
    expect(notesOf(rules, new Evaluation(rules, golden("ok-single")), "p1", "finish").join("\n")).not.toContain("Oklahoma's filing requirement");
  });

  it("counts a married filer's spouse with no income, no return and no one to claim them, only when the spouse's return isn't in Taxi", () => {
    // Married head of household, the spouse not in Taxi: Yes gives the spouse's exemption.
    expect(asked(golden("ok-married-hoh-spouse-exemption"))).toContain("okSpouseExemption");
    expect(lineOf(golden("ok-married-hoh-spouse-exemption"), "F511.regularSpouse")).toBe("1");
    expect(lineOf(golden("ok-married-hoh-spouse-exemption", { p1: { okSpouseExemption: false } }), "F511.exemptions")).toBe("3");
    // Married filing separately, the spouse not in Taxi: No gives none; Yes one.
    expect(lineOf(golden("ok-separate-spouse-not-in-taxi"), "F511.regularSpouse")).toBe("0");
    expect(lineOf(golden("ok-separate-spouse-not-in-taxi", { p1: { okSpouseExemption: true } }), "F511.regularSpouse")).toBe("1");
    // Not asked with the spouse's return in Taxi (they file one), nor on a joint or single return.
    for (const name of ["ok-separate", "ok-joint-children", "ok-single"]) expect(asked(golden(name)), name).not.toContain("okSpouseExemption");
    expect(lineOf(golden("ok-separate"), "F511.regularSpouse")).toBe("0");
  });

  // The tax check's L5 (SUG-12434), Taxi Lead's answer (card c0974a91): the spouse's special (65 or older) and blind
  // exemptions of a married filer not filing jointly are never worked out. Filing separately, the federal return's
  // separateSpouseBoxes refuses a spouse with no income, no return and no one to claim them who is 65 or older or blind
  // (SCOPE.separateSpouse); a married head of household isn't asked it, so Oklahoma refuses (R-OK14).
  it("asks a spouse's exemption on a separate return only where the spouse doesn't itemize, and leaves a spouse 65 or older or blind to the federal refusal", () => {
    // A spouse who itemizes on their separate return files one: no exemption, and neither question asked.
    const itemizes = golden("ok-separate-spouse-not-in-taxi", { p1: { spouseItemizes: true, okSpouseExemption: true } });
    expect(asked(itemizes)).not.toContain("okSpouseExemption");
    expect(asked(itemizes)).not.toContain("separateSpouseBoxes");
    expect(lineOf(itemizes, "F511.regularSpouse")).toBe("0");
    // While it isn't known whether the filer is considered unmarried (a head of household's spouse may itemize), the
    // spouse's itemizing isn't asked, as the federal return doesn't ask it yet either.
    const open = golden("ok-married-hoh-spouse-exemption");
    const unknown = ["spouseNonresidentAlien", "livedApartLastSixMonths", "paidHalfOfHome"];
    open.answers = { p1: Object.fromEntries(Object.entries(open.answers.p1!).filter(([id]) => !unknown.includes(id))) };
    expect(lineOf(open, "US.considerUnmarried")).toBeNull();
    expect(asked(open)).not.toContain("spouseItemizes");
    // Not itemizing, both are asked; a Yes to the federal one refuses the return, so no Form 511 prints without the
    // spouse's two exemptions. ($60,000 of wages: over Form 538-S's limits, where R-OK15 doesn't refuse.)
    const boxes = withWages("ok-separate-spouse-not-in-taxi", "60000", { p1: { okSpouseExemption: true, separateSpouseBoxes: true } });
    expect(asked(boxes)).toEqual(expect.arrayContaining(["okSpouseExemption", "separateSpouseBoxes"]));
    expect(unhandled(boxes)).toEqual([separateSpouse]);
    expect(blockers(boxes).p1).toContain(separateSpouse);
  });

  it("refuses a married head of household's spouse exemption (R-OK14), whose special and blind exemptions Taxi doesn't ask about", () => {
    const hoh = golden("ok-married-hoh-spouse-exemption");
    expect(lineOf(hoh, "US.hoh")).toBe("1");
    expect(asked(hoh)).not.toContain("separateSpouseBoxes");
    expect(unhandled(hoh)).toEqual([hohSpouse]);
    expect(unhandled(hoh).filter((reason) => reason === hohSpouse)).toHaveLength(1);
    expect(blockers(hoh).p1).toContain(hohSpouse);
    // The return isn't worked out from its tax on (line 14); its lines before it are.
    for (const line of ["F511.14", "F511.20", "F511.38", "F511.42"]) expect(lineOf(hoh, line), line).toBeNull();
    expect(lineOf(hoh, "F511.13")).not.toBeNull();
    // No spouse exemption claimed: nothing refused, and the tax is worked out.
    const without = golden("ok-married-hoh-spouse-exemption", { p1: { okSpouseExemption: false } });
    expect(unhandled(without)).toEqual([]);
    expect(lineOf(without, "F511.14")).not.toBeNull();
    // An unmarried head of household isn't asked, and a spouse filing separately isn't refused by it.
    expect(asked(golden("ok-hoh-care"))).not.toContain("okSpouseExemption");
    expect(unhandled(golden("ok-hoh-care"))).toEqual([]);
    expect(unhandled(withWages("ok-separate-spouse-not-in-taxi", "60000", { p1: { okSpouseExemption: true } }))).toEqual([]);
  });

  it("refuses the sales tax relief credit where a separate or married head of household filer's spouse 65 or older could raise its limit (R-OK15), which Form 538-S and Oklahoma's law settle differently", () => {
    // Spouses filing separately, living together, under 65 with $13,000 of wages each: $26,000 in each household, no
    // dependant and no disability, so the $20,000 limit and $0, unless the spouse's age counts.
    const separate = (spouseBorn: string) => {
      const input = withWages("ok-separate-low-income", "13000");
      return { ...input, people: input.people.map((each) => (each.id === "p2" ? { ...each, birthDate: spouseBorn } : each)) };
    };
    // The spouse's return in Taxi, 65 or older by the end of 2026: refused from line 15 on, once; the spouse's own Form
    // 538-S, 65 or older, has the $50,000 limit and isn't.
    const older = separate("1962-01-01");
    expect([lineOf(older, "OK538S.14"), lineOf(older, "OKR.anyone65")]).toEqual(["26000", "0"]);
    expect(unhandled(older)).toEqual([spouse65]);
    expect(blockers(older).p1).toContain(spouse65);
    for (const line of ["OK538S.15", "F511.25", "F511.38", "F511.42"]) expect(lineOf(older, line), line).toBeNull();
    expect(lineOf(older, "F511.14")).not.toBeNull();
    expect([unhandled(older, "p2"), lineOf(older, "OK538S.15", "p2")]).toEqual([[], "40"]);
    // A spouse under 65 (a day younger): worked out, $0.
    const younger = separate("1962-01-02");
    expect([unhandled(younger), unhandled(younger, "p2"), lineOf(younger, "OK538S.15"), lineOf(younger, "OK538S.15", "p2")]).toEqual([[], [], "0", "0"]);
    // The spouse's return not in Taxi, whose age Taxi doesn't know: refused (ok-separate-spouse-not-in-taxi, $25,000), so
    // also a filer whose spouse is under 65.
    const notInTaxi = golden("ok-separate-spouse-not-in-taxi");
    expect(unhandled(notInTaxi)).toEqual([spouse65]);
    expect(lineOf(notInTaxi, "OK538S.15")).toBeNull();
    // Over $20,000 and at most $50,000.
    expect(["20001", "50000"].map((wages) => unhandled(withWages("ok-separate-spouse-not-in-taxi", wages)))).toEqual([[spouse65], [spouse65]]);
    // Not where the spouse's age can't change line 15: $20,000 or less ($40), over $50,000 ($0), a disability ($40), or a
    // dependant (the $50,000 limit: ok-eic-separate-separated, $28,000, $80).
    for (const [input, credit] of [
      [withWages("ok-separate-spouse-not-in-taxi", "20000"), "40"],
      [withWages("ok-separate-spouse-not-in-taxi", "50001"), "0"],
      [golden("ok-separate-spouse-not-in-taxi", { p1: { okDisabled: true } }), "40"],
      [golden("ok-eic-separate-separated"), "80"],
    ] as const) {
      expect([unhandled(input), lineOf(input, "OK538S.15")]).toEqual([[], credit]);
    }
    // The disability unanswered: asked first, and nothing refused until it is No.
    const open = unanswered("ok-separate-spouse-not-in-taxi", "okDisabled");
    expect([missing(open), unhandled(open), lineOf(open, "OK538S.15")]).toEqual([["okDisabled"], [], null]);
    // Nor on a joint return, or for someone not married: the $20,000 limit, $0.
    const joint = withWages("ok-joint-formula-95000", "15000", { p1: { okDisabled: false }, p2: { okDisabled: false } });
    expect([unhandled(joint), lineOf(joint, "OK538S.15")]).toEqual([[], "0"]);
    const single = golden("ok-sales-tax-relief-disabled", { p1: { okDisabled: false } });
    expect([unhandled(single), lineOf(single, "OK538S.15")]).toEqual([[], "0"]);
  });

  it("counts the income of a spouse filing separately in the household of Form 538-S, from their return, while they live together", () => {
    // $9,000 and $8,000 of wages: each household has $17,000, $40 each.
    const together = golden("ok-separate-low-income");
    expect(["p1", "p2"].map((id) => lineOf(together, "OK538S.14", id))).toEqual(["17000", "17000"]);
    expect(lineOf(together, "OK538S.13")).toBe("8000");
    // Apart all year: the spouse isn't in the household; living together part of the year, they are.
    const apart = golden("ok-separate-low-income", { p1: { livedApartAllYear: true } });
    expect(lineOf(apart, "OK538S.14")).toBe("9000");
    expect(lineOf(golden("ok-separate-low-income", { p1: { livedApartLastSixMonths: true } }), "OK538S.14")).toBe("17000");
    // No Oklahoma earned income credit on a separate return (the 2020 rules), though the federal one may be allowed.
    expect(lineOf(golden("ok-eic-separate-separated"), "OKEIC.eligible")).toBe("0");
    // The nontaxable income of the Forms W-2 is read from them: dependent care benefits (box 10).
    const care = golden("ok-low-income");
    care.slips = care.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "1200" } } : slip));
    expect(lineOf(care, "OK538S.1")).toBe("16200");
  });

  it("limits the sales tax relief credit to $20,000 of household income, or $50,000 with a dependant, someone 65 or older or a disability", () => {
    expect(lineOf(golden("ok-sales-tax-relief-20000"), "OK538S.15")).toBe("40");
    expect(lineOf(golden("ok-sales-tax-relief-20001"), "OK538S.15")).toBe("0");
    expect(lineOf(golden("ok-sales-tax-relief-disabled"), "OK538S.15")).toBe("40");
    expect(lineOf(golden("ok-sales-tax-relief-disabled", { p1: { okDisabled: false } }), "OK538S.15")).toBe("0");
    expect(lineOf(golden("ok-sales-tax-relief-household-50000"), "OK538S.15")).toBe("80");
    expect(lineOf(golden("ok-sales-tax-relief-household-50001"), "OK538S.15")).toBe("0");
    expect(lineOf(golden("ok-sales-tax-relief-barred"), "OK538S.15")).toBe("0");
    // Someone another can claim has no exemption to multiply.
    expect(lineOf(golden("ok-claimable-claimed"), "OK538S.D")).toBe("0");
  });

  // Form 538-S's two status answers, which Chengjun Yuan approved (SUG-12240, card 89fa6a0a), in place of the interim
  // refusals R-OK9 and R-OK10 (SUG-12597).
  it("asks whether a disability raises Form 538-S's limit only where it can change line 15, each person's own", () => {
    const disability = (input: EngineInput, personId = "p1") => asked(input, personId).includes("okDisabled");
    // ok-sales-tax-relief-disabled: single, 34, no dependant, $30,000 of wages.
    expect(disability(golden("ok-sales-tax-relief-disabled"))).toBe(true);
    // Only over $20,000 (the credit is allowed without it) and at most $50,000 (nothing allows it above).
    expect(["20000", "20001", "50000", "50001"].map((wages) => disability(withWages("ok-sales-tax-relief-disabled", wages)))).toEqual([false, true, true, false]);
    // The household's other income counts: $20,000 more is $50,000 (asked, $40 with a Yes), $20,001 more is over.
    const other = (amount: string) => golden("ok-sales-tax-relief-disabled", { p1: { okHouseholdOtherIncome: amount } });
    expect(["20000", "20001"].map((amount) => [lineOf(other(amount), "OK538S.14"), disability(other(amount)), lineOf(other(amount), "OK538S.15")])).toEqual([
      ["50000", true, "40"],
      ["50001", false, "0"],
    ]);
    // Not at 65 or older by the end of 2026, nor with a dependant: the $50,000 limit anyway.
    const older = golden("ok-sales-tax-relief-disabled");
    older.people = older.people.map((each) => ({ ...each, birthDate: "1962-01-01" }));
    expect([lineOf(older, "OKR.anyone65"), lineOf(older, "OK538S.limit")]).toEqual(["1", "50000"]);
    expect(disability(older)).toBe(false);
    expect(lineOf(golden("ok-hoh-care"), "OK538S.14")).toBe("40000");
    expect(disability(golden("ok-hoh-care"))).toBe(false);
    // Nor without an exemption to multiply (someone another can claim).
    const claimable = withWages("ok-claimable-claimed", "30000");
    expect(lineOf(claimable, "OK538S.D")).toBe("0");
    expect(disability(claimable)).toBe(false);

    // Yes: the $50,000 limit, so $40 up to $50,000 and Part 1's box ticked; No: the $20,000 limit, nothing.
    expect(["OK538S.disabled", "OK538S.limit", "OK538S.15", "F511.25"].map((id) => lineOf(golden("ok-sales-tax-relief-disabled"), id))).toEqual(["1", "50000", "40", "40"]);
    expect(lineOf(withWages("ok-sales-tax-relief-disabled", "50000"), "OK538S.15")).toBe("40");
    expect(lineOf(withWages("ok-sales-tax-relief-disabled", "50001"), "OK538S.15")).toBe("0");
    const no = golden("ok-sales-tax-relief-disabled", { p1: { okDisabled: false } });
    expect(["OK538S.disabled", "OK538S.limit", "OK538S.15", "F511.25"].map((id) => lineOf(no, id))).toEqual(["0", "20000", "0", "0"]);
    // Unanswered: line 15 and the balance wait for it, and it is listed as needed.
    const open = unanswered("ok-sales-tax-relief-disabled", "okDisabled");
    expect(missing(open)).toEqual(["okDisabled"]);
    expect(["OK538S.15", "F511.25", "F511.38", "F511.42"].map((id) => lineOf(open, id))).toEqual([null, null, null, null]);
    expect(blockers(open).p1).toContain("Needed: You have a physical disability constituting a substantial handicap to employment.");

    // A joint return of two under 65 with $15,000 of wages each: the person preparing is asked, and the spouse where the
    // person preparing answers No; either one's Yes gives the $50,000 limit.
    const joint = (p1: boolean, p2: boolean) => withWages("ok-joint-formula-95000", "15000", { p1: { okDisabled: p1 }, p2: { okDisabled: p2 } });
    expect(lineOf(joint(false, false), "OK538S.14")).toBe("30000");
    expect([disability(joint(false, false)), disability(joint(false, false), "p2")]).toEqual([true, true]);
    expect([disability(joint(true, false)), disability(joint(true, false), "p2")]).toEqual([true, false]);
    expect([joint(false, false), joint(true, false), joint(false, true)].map((input) => lineOf(input, "OK538S.15"))).toEqual(["0", "80", "80"]);
    expect(lineOf(joint(false, true), "OK538S.disabled")).toBe("1");
    // The spouse's, unanswered after the person preparing's No: needed, and line 15 waits for it.
    const spouseOpen = joint(false, false);
    const { okDisabled: _spouse, ...spouseRest } = spouseOpen.answers.p2!;
    spouseOpen.answers = { ...spouseOpen.answers, p2: spouseRest };
    expect(missing(spouseOpen, "p2")).toEqual(["okDisabled"]);
    expect(lineOf(spouseOpen, "OK538S.15")).toBeNull();
    // Separate returns ($12,000 of wages each, living together: $24,000 in each household): each spouse's own answer gives
    // only their own Form 538-S the $50,000 limit.
    const separate = withWages("ok-separate-low-income", "12000", { p1: { okDisabled: true }, p2: { okDisabled: false } });
    expect(["p1", "p2"].map((id) => [lineOf(separate, "OK538S.14", id), disability(separate, id), lineOf(separate, "OK538S.15", id)])).toEqual([
      ["24000", true, "40"],
      ["24000", true, "0"],
    ]);
  });

  it("asks what bars the sales tax relief credit once per return, only where line 15 as if no one were barred is above $0, and never takes it unanswered as No", () => {
    const bars = (input: EngineInput, personId = "p1") => asked(input, personId).includes("okSalesTaxBarred");
    // ok-low-income: $15,000 of wages, $40 as if no one were barred.
    expect(lineOf(golden("ok-low-income"), "OK538S.credit")).toBe("40");
    expect(bars(golden("ok-low-income"))).toBe(true);
    // No credit to bar: over the limit, no exemption to multiply, or a No to the disability over $20,000.
    for (const name of ["ok-sales-tax-relief-20001", "ok-sales-tax-relief-household-50001", "ok-claimable-claimed", "ok-itemized-medical", "ok-single"]) {
      expect(lineOf(golden(name), "OK538S.credit"), name).toBe("0");
      expect(bars(golden(name)), name).toBe(false);
    }
    expect(bars(golden("ok-sales-tax-relief-disabled"))).toBe(true);
    expect(bars(golden("ok-sales-tax-relief-disabled", { p1: { okDisabled: false } }))).toBe(false);
    // Once per return: a joint return's person preparing; on separate returns, each spouse's own Form 538-S.
    expect([bars(golden("ok-joint-eic-one-earner")), bars(golden("ok-joint-eic-one-earner"), "p2")]).toEqual([true, false]);
    expect([bars(golden("ok-separate-low-income")), bars(golden("ok-separate-low-income"), "p2")]).toEqual([true, true]);

    // Yes: line 15 is $0, and so is line 25 (ok-sales-tax-relief-barred: refund $322, figures SUG-11010 §10).
    expect(["OK538S.credit", "OK538S.barred", "OK538S.15", "F511.25", "F511.38"].map((id) => lineOf(golden("ok-sales-tax-relief-barred"), id))).toEqual(["40", "1", "0", "0", "322"]);
    const yesJoint = golden("ok-joint-eic-one-earner", { p1: { okSalesTaxBarred: true } });
    expect([lineOf(golden("ok-joint-eic-one-earner"), "OK538S.15"), lineOf(yesJoint, "OK538S.15")]).toEqual(["120", "0"]);
    // Unanswered, it is never "not barred": line 15, line 25 and the balance aren't worked out, it is listed as needed,
    // and nothing is refused.
    const open = unanswered("ok-low-income", "okSalesTaxBarred");
    expect(["OK538S.credit", "OK538S.15", "F511.25", "F511.38", "F511.42"].map((id) => lineOf(open, id))).toEqual(["40", null, null, null, null]);
    expect(missing(open)).toEqual(["okSalesTaxBarred"]);
    expect(blockers(open).p1!.some((each) => each.startsWith("Needed: In 2026 you (or your spouse, on a joint return) received Temporary Assistance for Needy Families (TANF)"))).toBe(true);
    expect(unhandled(open)).toEqual([]);
    expect(rules.questions.get("okSalesTaxBarred")!.default).toBeUndefined();
    expect(rules.questions.get("okDisabled")!.default).toBeUndefined();
  });

  it("asks what bars the credit in Form 538-S's own words, a temporary visa among them, not a green card (M1, card b484eefa)", () => {
    const question = rules.questions.get("okSalesTaxBarred")!;
    expect(question.ask).toMatch(/, or lived in Oklahoma under a visa$/);
    expect(question.ask).not.toMatch(/visitor|student/);
    expect(question.help).toContain("a temporary visa (a visitor's, student's, exchange visitor's or work visa), not a permanent resident's green card");
    // The same combined yes or no, with no default.
    expect([question.type, question.default]).toEqual(["boolean", undefined]);
  });

  it("asks once per return whether a dependant or a claimed spouse lived outside Oklahoma, only where line 15 is above $0 and counts one, and refuses a Yes (R-OK16)", () => {
    const outside = (input: EngineInput, personId = "p1") => asked(input, personId).includes("okClaimedLivedOutside");
    // Line 15 above $0 with a dependant: a head of household with a child ($80), a family ($120), $50,000 of household
    // income with a child ($80), and separated and filing separately with a child ($80).
    for (const name of ["ok-hoh-care", "ok-eic-family", "ok-sales-tax-relief-household-50000", "ok-eic-separate-separated"]) {
      expect(Number(lineOf(golden(name), "OK538S.C")), name).toBeGreaterThan(0);
      expect(outside(golden(name)), name).toBe(true);
    }
    // Once per return: a joint return's person preparing, never the spouse filing with them, whose own residence the
    // shared refusals settle (livedInStateAllYear).
    expect([outside(golden("ok-joint-eic-one-earner")), outside(golden("ok-joint-eic-one-earner"), "p2")]).toEqual([true, false]);
    // A joint return without a dependant counts the two filers only: not asked, though line 15 is above $0.
    const jointLow = withWages("ok-joint-formula-95000", "8000");
    expect([lineOf(jointLow, "OK538S.D"), lineOf(jointLow, "OK538S.C"), lineOf(jointLow, "OK538S.15")]).toEqual(["2", "0", "80"]);
    expect(outside(jointLow)).toBe(false);
    // No dependant and no claimed spouse, or no credit (over the limit), or the credit barred: not asked.
    for (const name of ["ok-low-income", "ok-senior-blind", "ok-child-credit-agi-100000", "ok-joint-children", "ok-sales-tax-relief-household-50001"]) {
      expect(outside(golden(name)), name).toBe(false);
    }
    const barred = golden("ok-hoh-care", { p1: { okSalesTaxBarred: true } });
    expect([lineOf(barred, "OK538S.15"), outside(barred)]).toEqual(["0", false]);
    // What bars the credit unanswered: line 15 before this answer isn't known yet, so it is asked first, alone.
    const barredOpen = unanswered("ok-hoh-care", "okSalesTaxBarred");
    expect([missing(barredOpen), outside(barredOpen)]).toEqual([["okSalesTaxBarred"], false]);
    // Separate returns whose spouse's return is in Taxi: each claims only themselves (Form 538-S, B is 0), so neither is
    // asked, though each has $40.
    for (const id of ["p1", "p2"]) {
      expect([lineOf(golden("ok-separate-low-income"), "OK538S.B", id), lineOf(golden("ok-separate-low-income"), "OK538S.15", id)], id).toEqual(["0", "40"]);
      expect(outside(golden("ok-separate-low-income"), id), id).toBe(false);
    }
    // A married head of household claiming the spouse's exemption (okSpouseExemption) counts the spouse and two
    // children: asked, though R-OK14 refuses the return anyway.
    const hohSpouse = golden("ok-married-hoh-spouse-exemption");
    expect([lineOf(hohSpouse, "OK538S.B"), lineOf(hohSpouse, "OK538S.C"), outside(hohSpouse)]).toEqual(["1", "2", true]);
    // A spouse claimed on a separate return (okSpouseExemption: no income, no return), under the $20,000 limit.
    const claimed = withWages("ok-separate-spouse-not-in-taxi", "12000", { p1: { okSpouseExemption: true, separateSpouseBoxes: false } });
    expect([lineOf(claimed, "OK538S.B"), lineOf(claimed, "OK538S.C"), outside(claimed)]).toEqual(["1", "0", true]);
    expect(lineOf(withWages("ok-separate-spouse-not-in-taxi", "12000", { p1: { okSpouseExemption: true, separateSpouseBoxes: false, okClaimedLivedOutside: false } }), "OK538S.15")).toBe("80");

    // No: line 15 as the golden case says ($80, SUG-11010 §10).
    expect(["OK538S.credit", "OK538S.15", "F511.25"].map((id) => lineOf(golden("ok-hoh-care"), id))).toEqual(["80", "80", "80"]);
    // Yes: refused from line 15 on, once, and the return isn't printed; the lines before it are worked out.
    const yes = golden("ok-hoh-care", { p1: { okClaimedLivedOutside: true } });
    expect(unhandled(yes)).toEqual([elsewhere]);
    expect(blockers(yes).p1).toContain(elsewhere);
    expect(["OK538S.credit", "F511.14", "OK538S.15", "F511.25", "F511.38", "F511.42"].map((id) => lineOf(yes, id))).toEqual(["80", lineOf(golden("ok-hoh-care"), "F511.14"), null, null, null, null]);
    const yesJoint = golden("ok-joint-eic-one-earner", { p1: { okClaimedLivedOutside: true } });
    expect([unhandled(yesJoint), unhandled(yesJoint, "p2")]).toEqual([[elsewhere], []]);
    // Unanswered, it is never No: line 15 and the balance wait for it, it is listed as needed, and nothing is refused.
    const open = unanswered("ok-hoh-care", "okClaimedLivedOutside");
    expect(["OK538S.credit", "OK538S.15", "F511.25", "F511.38"].map((id) => lineOf(open, id))).toEqual(["80", null, null, null]);
    expect(missing(open)).toEqual(["okClaimedLivedOutside"]);
    expect(unhandled(open)).toEqual([]);
    expect(rules.questions.get("okClaimedLivedOutside")!.default).toBeUndefined();
    expect(rules.questions.get("okClaimedLivedOutside")!.ask).toBe("A dependent you claim, or your spouse claimed on this return, lived outside Oklahoma at any time in 2026");
  });

  it("no longer refuses the credit a disability could give or what could bar it (R-OK9 and R-OK10)", () => {
    for (const id of ["OKSCOPE.disability", "OKSCOPE.barred"]) expect(rules.lines.has(id), id).toBe(false);
    // The cases they refused are worked out: a disability's limit asked (ok-single, No: no credit) and a credit with what
    // bars it answered (ok-low-income, No: $40).
    for (const name of ["ok-single", "ok-sales-tax-relief-disabled", "ok-low-income", "ok-joint-eic-one-earner", "ok-senior-blind", "ok-separate-low-income", "ok-sales-tax-relief-barred"]) {
      expect(unhandled(golden(name)), name).toEqual([]);
      expect(blockers(golden(name)).p1, name).toEqual([]);
      expect(lineOf(golden(name), "F511.25"), name).not.toBeNull();
    }
    expect([lineOf(golden("ok-single"), "F511.25"), lineOf(golden("ok-low-income"), "F511.25")]).toEqual(["0", "40"]);
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("ok-single"));
    // A Form 1099-DIV, tax-exempt interest, a pension: none in ok-single.
    for (const id of ["okUsObligationDividends", "okOtherStateInterest", "okCsrsRetirement", "okMilitaryRetirement", "okGovRetirement"]) expect(single, id).not.toContain(id);
    expect(asked(golden("ok-military-retiree"))).toEqual(expect.arrayContaining(["okMilitaryRetirement", "okCsrsRetirement", "okGovRetirement"]));
    expect(single).toContain("okMilitaryPay");
    // The disability only where it can change the credit: no dependant, no one 65 or older, the household's income over
    // $20,000 and at most $50,000.
    expect(asked(golden("ok-sales-tax-relief-disabled"))).toContain("okDisabled");
    for (const name of ["ok-low-income", "ok-itemized-medical", "ok-hoh-care", "ok-claimable-claimed"]) expect(asked(golden(name)), name).not.toContain("okDisabled");
    // What bars the credit only where line 15 can be above $0.
    expect(asked(golden("ok-low-income"))).toContain("okSalesTaxBarred");
    for (const name of ["ok-itemized-medical", "ok-claimable-claimed", "ok-sales-tax-relief-20001"]) expect(asked(golden(name)), name).not.toContain("okSalesTaxBarred");
    // The 2025 amounts only where an Oklahoma earned income credit can be; the 2025 AGI only with 2025's earned income.
    expect(asked(golden("ok-low-income"))).toContain("okPriorEarnedIncome");
    expect(asked(golden("ok-low-income"))).not.toContain("okPriorAgi");
    expect(asked(golden("ok-eic-prior-year"))).toContain("okPriorAgi");
    // 2026's income over the federal limit doesn't hold back the 2025 column (tax check SUG-12434, H1): ok-single is asked
    // its 2025 earned income, and with none under the 2020 limit, none of the federal credit's other questions.
    expect(single).toContain("okPriorEarnedIncome");
    expect(single).not.toContain("qualifyingChildOfOther");
    // A married filer not filing jointly, or with investment income over $3,650, isn't asked: no Oklahoma credit.
    expect(asked(golden("ok-separate"))).not.toContain("okPriorEarnedIncome");
    // The use tax's amount only when the person worked it out; the spouse of a joint return isn't asked the use tax.
    expect(single).not.toContain("okUseTaxAmount");
    expect(asked(golden("ok-single", { p1: { okUseTax: "amount", okUseTaxAmount: "75" } }))).toContain("okUseTaxAmount");
    expect(lineOf(golden("ok-single", { p1: { okUseTax: "amount", okUseTaxAmount: "75" } }), "F511.19")).toBe("75");
    expect(asked(golden("ok-joint-children"), "p2")).not.toContain("okUseTax");
    expect(asked(golden("ok-joint-children"), "p2")).toContain("okOtherCredits");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's, South Carolina's and Virginia's help does", () => {
    const help = rules.questions.get("okOtherStateInterest")!.help ?? "";
    expect(help).toContain("Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands");
  });

  it("takes the use tax from the table on federal AGI, or 0.056% of it from $54,670", () => {
    expect(lineOf(golden("ok-single"), "OKUSE.table")).toBe("22");
    expect(lineOf(golden("ok-itemized-joint"), "F511.19")).toBe("140");
    expect(lineOf(golden("ok-joint-children", { p1: { okUseTax: "table" } }), "F511.19")).toBe("67");
    expect(lineOf(golden("ok-joint-children"), "OKR.noUseTax")).toBe("1");
    // From $54,670, 0.056% of $56,242 is $31.4955: rounded once, to $31 ([P26] p. 3: round only the final total).
    const rate = withWages("ok-single", "56122");
    expect(lineOf(rate, "F511.1")).toBe("56242");
    expect(lineOf(rate, "F511.19")).toBe("31");
  });

  // SUG-11010 §8: each stops the printing, the person's own and, filing jointly, the spouse's, said once.
  const refusals: [string, string, string][] = [
    ["R-OK1", "okOtherSubtractions", "Oklahoma subtracts some income on its Schedule 511-A that Taxi doesn't work out"],
    ["R-OK2", "okOtherAdditions", "Oklahoma adds back some income on its Schedule 511-B that Taxi doesn't work out"],
    ["R-OK3", "okOutOfStateIncome", "You had income from property or a business in another state (Form 511, line 4)"],
    ["R-OK4", "okOtherAdjustments", "Oklahoma's other adjustments on Schedule 511-C aren't worked out by Taxi"],
    ["R-OK5", "okOtherCredits", "Taxi works out Oklahoma's child care/child tax credit, earned income credit and sales tax relief credit only"],
  ];
  for (const [id, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const before = golden("ok-joint-children");
        expect(unhandled(before)).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], [question]: true } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        // The return isn't worked out from its tax on (line 14), nor its balance; its lines before it are.
        for (const line of ["F511.14", "F511.18", "F511.20", "F511.34", "F511.38", "F511.42"]) expect(lineOf(input, line), line).toBeNull();
        expect(lineOf(input, "F511.13")).toBe("82300");
        // Both spouses saying Yes is still one refusal.
        const both = { ...input, answers: { p1: { ...input.answers.p1, [question]: true }, p2: { ...input.answers.p2, [question]: true } } };
        expect(unhandled(both).filter((reason) => reason.includes(words))).toHaveLength(1);
      });
    }
  }

  it("refuses a limited SALT deduction (R-OK6) only with property taxes in it besides income or sales taxes", () => {
    // Limited, with income taxes alone: all of line 5e is line 5a's, so Schedule 511-D takes it.
    expect(unhandled(golden("ok-itemized-salt-limited"))).toEqual([]);
    expect(lineOf(golden("ok-itemized-salt-limited"), "OKD.2")).toBe(lineOf(golden("ok-itemized-salt-limited"), "SA.5e"));
    const refused = golden("ok-salt-limited-refused");
    const reason =
      "Your federal deduction for state and local taxes is limited (Schedule A, line 5e) and includes real estate or personal property taxes as well as income or sales taxes: Oklahoma adds back only the part of line 5e that is income or sales tax (Schedule 511-D, line 2) and hasn't said how to work it out, so Taxi doesn't prepare this Oklahoma return yet";
    expect(unhandled(refused)).toEqual([reason]);
    expect(blockers(refused).p1).toContain(reason);
    for (const line of ["OKD.2", "OKD.11", "F511.10", "F511.13", "F511.14"]) expect(lineOf(refused, line), line).toBeNull();
    expect(lineOf(refused, "OKD.1")).not.toBeNull();
    // Not limited (the joint itemizers): no refusal, whatever the property taxes.
    expect(unhandled(golden("ok-itemized-joint"))).toEqual([]);
  });

  it("refuses Schedule 3-A's credits given back (R-OK7) and the credit for other dependents (R-OK8) only where the 5% route is the larger", () => {
    const publicBenefit = golden("ok-public-benefit-refused");
    expect(lineOf(publicBenefit, "F1040.32b")).not.toBe("0");
    expect(unhandled(publicBenefit)).toHaveLength(1);
    expect(blockers(publicBenefit).p1).toContain(unhandled(publicBenefit)[0]);
    const otherDependent = golden("ok-other-dependent-refused");
    expect(unhandled(otherDependent)).toEqual([
      "Your federal child tax credit on Form 1040 line 19 includes the credit for other dependents, and Oklahoma hasn't said whether its 5% of the federal child tax credit (Schedule 511-F) counts that credit: Taxi doesn't prepare this Oklahoma return yet",
    ]);
    // ok-hoh-care's care credit route (20% of $1,110, $222) is the larger: a 17-year-old's credit for other dependents
    // added to line 19 changes nothing Oklahoma takes.
    const care = golden("ok-hoh-care");
    const teen = golden("ok-other-dependent-refused").family.dependants[0]!;
    care.family = { ...care.family, dependants: [...care.family.dependants, { ...teen, id: "d2", name: "Ada Vega" }] };
    expect(lineOf(care, "S8812.7")).not.toBe("0");
    expect(Number(lineOf(care, "OKF.2"))).toBeGreaterThan(Number(lineOf(care, "OKF.4")));
    expect(unhandled(care)).toEqual([]);
    // Over $100,000 there is no Oklahoma credit to divide: ok-joint-children has the credit for other dependents.
    expect(lineOf(golden("ok-joint-children"), "S8812.7")).not.toBe("0");
    expect(unhandled(golden("ok-joint-children"))).toEqual([]);
  });

  it("refuses a credit Schedules 511-F and 511-G prorate (R-OK11): Oklahoma AGI below federal AGI, or federal AGI of $0 or less", () => {
    const below = "Your Oklahoma adjusted gross income (Form 511, line 7) is less than your federal adjusted gross income (line 1), so Oklahoma prorates its child care/child tax credit and earned income credit to Oklahoma's share of your income (Schedule 511-F, line 6, and Schedule 511-G, line 3), and Taxi doesn't prorate them yet: Taxi doesn't prepare this Oklahoma return yet";
    const none = "Your federal adjusted gross income (Form 511, line 1) is $0 or less, where the share of your income that Oklahoma prorates its child care/child tax credit and earned income credit by (line 7 divided by line 1, on Schedule 511-F, line 6, and Schedule 511-G, line 3) isn't a percentage Taxi works out: Taxi doesn't prepare this Oklahoma return yet";
    /** A line's amount, worked out (never missing). */
    const amount = (input: EngineInput, id: string) => {
      const value = lineOf(input, id);
      expect(value, id).not.toBeNull();
      return Number(value);
    };
    /** Whether each credit, at 100%, is above $0: Schedule 511-F's line 5 and Schedule 511-G's line 2. */
    const credits = (input: EngineInput) => [amount(input, "OKF.5") > 0, amount(input, "OKG.2") > 0];
    /** A golden case with $100 of U.S. Treasury interest (Schedule 511-A, line 1) for one adult. */
    const treasury = (name: string, personId = "p1") => {
      const input = golden(name, { [personId]: { hasInterest: true } });
      return { ...input, slips: [...input.slips, { id: `${personId}-int-9`, person: personId, type: "INT", issuer: "Treasury Direct", boxes: { "3": "100" } }] };
    };
    // ok-eic-family's $30,000 of wages with $100 of U.S. Treasury interest: line 7 is $100 less than line 1, with both
    // credits.
    const prorated = treasury("ok-eic-family");
    expect([lineOf(prorated, "F511.1"), lineOf(prorated, "F511.7")]).toEqual(["30100", "30000"]);
    expect(credits(prorated)).toEqual([true, true]);
    expect(unhandled(prorated)).toEqual([below]);
    expect(blockers(prorated).p1).toContain(below);
    expect(lineOf(prorated, "F511.14")).toBeNull();
    // The child care/child tax credit alone (ok-sales-tax-relief-household-50000: no earned income credit at $45,000).
    const childOnly = treasury("ok-sales-tax-relief-household-50000");
    expect([lineOf(childOnly, "F511.1"), lineOf(childOnly, "F511.7")]).toEqual(["45100", "45000"]);
    expect(credits(childOnly)).toEqual([true, false]);
    expect(unhandled(childOnly)).toEqual([below]);
    // The earned income credit alone (ok-eic-prior-year).
    const eicOnly = treasury("ok-eic-prior-year");
    expect(credits(eicOnly)).toEqual([false, true]);
    expect(unhandled(eicOnly)).toEqual([below]);
    // On a joint return, the spouse's subtraction: one refusal, the return's.
    const joint = treasury("ok-joint-eic-one-earner", "p2");
    expect([lineOf(joint, "F511.1"), lineOf(joint, "F511.7")]).toEqual(["33600", "33500"]);
    expect(unhandled(joint)).toEqual([below]);
    expect(blockers(joint).p1).toContain(below);
    // The same interest from a bank: no subtraction, no proration (line 7 equals line 1).
    const bank = golden("ok-eic-family", { p1: { hasInterest: true } });
    bank.slips = [...bank.slips, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Sooner Bank", boxes: { "1": "100" } }];
    expect([lineOf(bank, "F511.1"), lineOf(bank, "F511.7")]).toEqual(["30100", "30100"]);
    expect(credits(bank)).toEqual([true, true]);
    expect(unhandled(bank)).toEqual([]);
    // Another state's bond interest (Schedule 511-B): line 7 above line 1 is 100%, nothing to prorate.
    const added = golden("ok-eic-family", { p1: { hasInterest: true, okOtherStateInterest: "100" } });
    added.slips = [...added.slips, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Sooner Bank", boxes: { "8": "100" } }];
    expect([lineOf(added, "F511.1"), lineOf(added, "F511.7")]).toEqual(["30000", "30100"]);
    expect(credits(added)).toEqual([true, true]);
    expect(unhandled(added)).toEqual([]);
    // A subtraction without these credits (ok-senior-blind: social security and the sales tax relief credit, which isn't
    // prorated) isn't refused.
    const senior = golden("ok-senior-blind");
    expect([lineOf(senior, "F511.1"), lineOf(senior, "F511.7")]).toEqual(["30500", "30200"]);
    expect(credits(senior)).toEqual([false, false]);
    expect(unhandled(senior)).toEqual([]);
    // Federal AGI of $0 and below: $3,000 and $2,000 of wages with a $3,000 capital loss, and an earned income credit.
    const withLoss = (name: string, wages: string) => {
      const input = withWages(name, wages, { p1: { hasBrokerSales: true, brokerBasisCorrection: false, hasLossCarryover: false } });
      return { ...input, slips: [...input.slips, { id: "p1-b-0", person: "p1", type: "B", issuer: "Big Broker", boxes: { CAT: "A", "1D": "1000", "1E": "9000" } }] };
    };
    for (const [wages, agi] of [["3000", "0"], ["2000", "-1000"]] as const) {
      const loss = withLoss("ok-eic-family", wages);
      expect([lineOf(loss, "F511.1"), lineOf(loss, "F511.7")], wages).toEqual([agi, agi]);
      expect(credits(loss)[1], wages).toBe(true);
      expect(unhandled(loss), wages).toEqual([none]);
      expect(blockers(loss).p1, wages).toContain(none);
      expect(lineOf(loss, "F511.14"), wages).toBeNull();
      // Without either credit (ok-itin: no earned income credit with an ITIN, no child), nothing to prorate.
      const itin = withLoss("ok-itin", wages);
      expect(lineOf(itin, "F511.1"), wages).toBe(agi);
      expect(credits(itin), wages).toEqual([false, false]);
      expect(unhandled(itin), wages).toEqual([]);
    }
  });

  it("refuses what every state's return refuses, in Oklahoma's words", () => {
    const partYear = golden("ok-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Oklahoma all of 2026: you file Form 511-NR, which Taxi doesn't prepare"]);
    expect(lineOf(partYear, "F511.14")).toBeNull();
    const otherState = golden("ok-single");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "KS" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Form 511-TX) on your Oklahoma return");
    // Oklahoma has no reciprocal agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
  });

  it("says its notes where they apply: Form 538-S's deadline, Form 511-EIC's 2025 column, underpayment interest", () => {
    const deadline = "Form 538-S must be filed with this return by April 15, 2027, or the extended due date";
    const prior = "Form 511-EIC compares your 2025 earned income";
    const interest = "Taxi doesn't work out Oklahoma's interest on underpaid estimated tax (Form OW-8-P, line 40)";
    expect(notes(golden("ok-low-income"))).toContain(deadline);
    expect(notes(golden("ok-single"))).not.toContain(deadline);
    expect(notes(golden("ok-eic-prior-year"))).toContain(prior);
    expect(notes(golden("ok-low-income"))).not.toContain(prior);
    expect(notes(golden("ok-self-employed"))).toContain(interest);
    expect(notes(golden("ok-single"))).not.toContain(interest);
  });

  it("says on Finish and the worksheet what is left to do by hand, alone and joint, where and when to mail it, and the caution", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(oklahoma, stateJoint(oklahoma, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("ok-single"))[0]).toBe(oklahoma.toDo.alone);
    expect(toDo(golden("ok-joint-children"))[0]).toBe(oklahoma.toDo.joint);
    for (const text of [oklahoma.toDo.alone, oklahoma.toDo.joint, oklahoma.mail, oklahoma.finish, oklahoma.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(oklahoma.mail).toContain("PO Box 26800, Oklahoma City, OK 73126-0800");
    expect(oklahoma.mail).toContain("April 15, 2027");
    expect(oklahoma.mail).toContain('payable to "Oklahoma Tax Commission" in the same envelope');
    expect(oklahoma.mail).toContain("Form 504-I");
    expect(oklahoma.toDo.alone).toContain("use a paper clip");
    // SUG-4203's caution (SUG-11010 §9.1): the last sentence of Finish's text, and said once in the mailing.
    expect(oklahoma.finish!.endsWith(caution)).toBe(true);
    expect(oklahoma.mail!.split(caution)).toHaveLength(2);
    expect(oklahoma.mail!.endsWith(caution)).toBe(true);
  });

  // Lines no golden case of SUG-11010 makes non-zero (golden.test.ts, ALWAYS_ZERO), each worked here by hand.
  it("gives a spouse filing jointly the special exemption at 65 under the joint limit, and the blind exemption", () => {
    // ok-joint-eic-one-earner with $20,000 of wages: federal AGI $21,500, under the joint $25,000; the spouse born in 1960.
    const older = withWages("ok-joint-eic-one-earner", "20000");
    older.people = older.people.map((each) => (each.role === "spouse" ? { ...each, birthDate: "1960-03-03" } : each));
    expect(lineOf(older, "F511.1")).toBe("21500");
    expect([lineOf(older, "F511.specialYou"), lineOf(older, "F511.specialSpouse"), lineOf(older, "F511.totalSpouse")]).toEqual(["0", "1", "2"]);
    expect(lineOf(older, "F511.exemptions")).toBe("4");
    // Over the limit ($33,500 of AGI) the spouse is still 65 (the box), without the exemption.
    const over = golden("ok-joint-eic-one-earner");
    over.people = over.people.map((each) => (each.role === "spouse" ? { ...each, birthDate: "1960-03-03" } : each));
    expect([lineOf(over, "OKR.age65Spouse"), lineOf(over, "F511.specialSpouse")]).toEqual(["1", "0"]);
    // A blind spouse: one more exemption, $1,000.
    const blind = golden("ok-joint-children", { p2: { isBlind: true } });
    expect([lineOf(blind, "F511.blindSpouse"), lineOf(blind, "F511.exemptions"), lineOf(blind, "F511.11")]).toEqual(["1", "6", "6000"]);
  });

  it("counts the gains of the sales on Form 538-S and in gross income, not net of a loss in the other category", () => {
    // A $5,000 short-term gain and a $5,000 long-term loss: Form 1040 line 7 is $0, but the gains are $5,000.
    const sales = golden("ok-low-income", { p1: { hasBrokerSales: true } });
    sales.slips = [
      ...sales.slips,
      { id: "p1-b-0", person: "p1", type: "B", issuer: "Red River Brokerage", boxes: { CAT: "A", "1D": "6000", "1E": "1000" } },
      { id: "p1-b-1", person: "p1", type: "B", issuer: "Red River Brokerage", boxes: { CAT: "D", "1D": "1000", "1E": "6000" } },
    ];
    expect(lineOf(sales, "F1040.7a")).toBe("0");
    expect(lineOf(sales, "OK538S.11")).toBe("5000");
    expect(lineOf(sales, "OK538S.14")).toBe("20000");
    expect(lineOf(sales, "OKR.grossIncome")).toBe("20000");
  });

  it("counts each 1099-B summary's gain, not net of another summary's loss in its category", () => {
    // Two brokers' box A summaries, a $5,000 gain and a $2,000 loss: Form 1040 line 7 is $3,000, but the gains are $5,000.
    const sales = golden("ok-low-income", { p1: { hasBrokerSales: true } });
    sales.slips = [
      ...sales.slips,
      { id: "p1-b-0", person: "p1", type: "B", issuer: "Red River Brokerage", boxes: { CAT: "A", "1D": "6000", "1E": "1000" } },
      { id: "p1-b-1", person: "p1", type: "B", issuer: "Cimarron Securities", boxes: { CAT: "A", "1D": "1000", "1E": "3000" } },
    ];
    expect(lineOf(sales, "F1040.7a")).toBe("3000");
    expect(lineOf(sales, "OK538S.11")).toBe("5000");
    expect(lineOf(sales, "OKR.grossIncome")).toBe("20000");
  });

  it("asks spouses filing separately whether they lived apart all year only where Form 538-S's credit can be", () => {
    const without = (name: string): EngineInput => {
      const input = golden(name);
      return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, Object.fromEntries(Object.entries(given).filter(([key]) => key !== "livedApartAllYear"))])) };
    };
    // Each spouse's own income is over $50,000 ($140,000 and $52,000): no credit either way, so neither is asked, and
    // each household's income is their own.
    const over = without("ok-separate");
    for (const id of ["p1", "p2"]) expect(asked(over, id), id).not.toContain("livedApartAllYear");
    expect(["p1", "p2"].map((id) => lineOf(over, "OK538S.14", id))).toEqual(["140000", "52000"]);
    for (const id of ["p1", "p2"]) expect(blockers(over)[id]!.join("\n"), id).not.toMatch(/lived apart/);
    // Within $50,000, with an exemption, it changes the household's income: asked.
    expect(asked(without("ok-separate-low-income"))).toContain("livedApartAllYear");
  });

  it("asks the household's other income only where the sales tax relief credit can be", () => {
    expect(asked(golden("ok-low-income"))).toContain("okHouseholdOtherIncome");
    // No exemption to multiply (someone another can claim), or more than $50,000 of income Taxi holds.
    for (const name of ["ok-claimable-claimed", "ok-itemized-medical", "ok-joint-children"]) expect(asked(golden(name)), name).not.toContain("okHouseholdOtherIncome");
  });

  it("counts a gain (Form 1040, line 7) on Form 538-S's line 11, and no loss", () => {
    const gains = golden("ok-low-income", { p1: { hasDividends: true } });
    gains.slips = [...gains.slips, { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Prairie Fund", boxes: { "2A": "500" } }];
    expect(lineOf(gains, "F1040.7a")).toBe("500");
    expect(lineOf(gains, "OK538S.11")).toBe("500");
    expect(lineOf(gains, "OK538S.14")).toBe("15500");
  });

  it("writes self-employment on Form 511-EIC's lines 6 to 13, with Schedule SE or without it", () => {
    // $12,000 of nonemployee compensation and no expenses: Schedule SE's line 3 is $12,000, its line 13 $847.78 (15.3% of
    // 92.35%, halved), so earned income and AGI are $11,152; no qualifying child, the 2020 table's row $11,150 to $11,200:
    // $537.795 less 7.65% of ($11,175 - $8,790), $355; 5% is $18.
    const business = golden("ok-self-employed", {
      p1: { qualifyingChildOfOther: "no", businessIncome: "0", businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0" },
    });
    business.slips = [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "12000" } }];
    expect(["OKEIC.6", "OKEIC.8", "OKEIC.9", "OKEIC.10", "OKEIC.12", "OKEIC.15", "OKEIC.16", "OKEIC.now", "OKG.4"].map((id) => lineOf(business, id))).toEqual([
      "12000", "12000", "848", "11152", "0", "11152", "355", "355", "18",
    ]);
    // A $300 profit beside $15,000 of wages: net earnings under $400, so no Schedule SE and the profit is on line 12:
    // earned income $15,300, the row $15,300 to $15,350, $537.795 less 7.65% of ($15,325 - $8,790), $38.
    const small = golden("ok-low-income", {
      p1: { ...golden("ok-self-employed").answers.p1, hasWages: true, businessIncome: "0", businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0" },
    });
    small.slips = [...small.slips, { id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "300" } }];
    expect(["OKEIC.5", "OKEIC.6", "OKEIC.12", "OKEIC.13", "OKEIC.15", "OKEIC.16"].map((id) => lineOf(small, id))).toEqual(["15000", "0", "300", "300", "15300", "38"]);
  });

  it("looks up Form 511-EIC's 2025 column by its own AGI when it differs (line 19), and takes the smaller", () => {
    // $9,000 of 2025 earned income: the row $9,000 to $9,050, $537.795 less 7.65% of ($9,025 - $8,790), $520; $12,000 of
    // 2025 AGI: the row $12,000 to $12,050, less 7.65% of ($12,025 - $8,790), $290. Line 20 for 2025 is $290, the larger
    // of the two years' (2026's $61 on $15,000).
    const prior = golden("ok-eic-prior-year", { p1: { okPriorEarnedIncome: "9000", okPriorAgi: "12000" } });
    expect(["OKEIC.prior15", "OKEIC.prior16", "OKEIC.prior17", "OKEIC.prior19", "OKEIC.prior", "OKEIC.now", "OKEIC.20"].map((id) => lineOf(prior, id))).toEqual([
      "9000", "520", "12000", "290", "290", "61", "290",
    ]);
    // 2025's earned income over the 2020 limit gives no credit: 2025's AGI isn't asked.
    const over = golden("ok-eic-prior-year", { p1: { okPriorEarnedIncome: "100000" } });
    expect(asked(over)).not.toContain("okPriorAgi");
    expect(["OKEIC.prior16", "OKEIC.prior", "OKEIC.20"].map((id) => lineOf(over, id))).toEqual(["0", "0", "61"]);
    // Under the $8,800 test, line 19 is left blank and line 20 is line 16.
    const under = golden("ok-eic-prior-year", { p1: { okPriorEarnedIncome: "9000", okPriorAgi: "8000" } });
    expect(["OKEIC.prior19skip", "OKEIC.prior19", "OKEIC.prior"].map((id) => lineOf(under, id))).toEqual(["1", "0", "520"]);
  });

  it("works out Form 511-EIC's 2025 column when 2026's income fails the federal test, on the federal credit's other tests (tax check SUG-12434, H1)", () => {
    // ok-eic-prior-year-over-2026-limit: $25,000 of 2026 wages, no federal credit; 2025's $7,000 gives $538, so $27.
    const over = golden("ok-eic-prior-year-over-2026-limit");
    expect(["US.eicEligible", "OKEIC.15", "OKEIC.16", "OKEIC.prior", "OKEIC.20", "OKG.2", "F511.28"].map((id) => lineOf(over, id))).toEqual(["0", "25000", "0", "538", "538", "27", "27"]);
    expect(asked(over)).toEqual(expect.arrayContaining(["okPriorEarnedIncome", "okPriorAgi", "qualifyingChildOfOther"]));
    // The federal credit's other tests still hold it back: someone else's qualifying child; 65 or older with no child.
    expect(lineOf(golden("ok-eic-prior-year-over-2026-limit", { p1: { qualifyingChildOfOther: "taxpayer" } }), "F511.28")).toBe("0");
    const older = golden("ok-eic-prior-year-over-2026-limit");
    older.people = older.people.map((each) => ({ ...each, birthDate: "1950-03-03" }));
    expect([lineOf(older, "OKEIC.prior"), lineOf(older, "F511.28")]).toEqual(["0", "0"]);
    // What the federal return already rules out (65 or older with no child, no valid SSN) doesn't ask 2025's income.
    expect(asked(older)).not.toContain("okPriorEarnedIncome");
    expect(asked(golden("ok-eic-prior-year-over-2026-limit", { p1: { hasValidSSN: false } }))).not.toContain("okPriorEarnedIncome");
    for (const name of ["ok-senior-blind", "ok-claimable-claimed", "ok-itin", "ok-retirees-joint"]) expect(asked(golden(name)), name).not.toContain("okPriorEarnedIncome");
    // 2025's earned income at the 2020 limit gives nothing, and asks neither 2025's AGI nor the other questions.
    const atLimit = golden("ok-eic-prior-year-over-2026-limit", { p1: { okPriorEarnedIncome: "15820" } });
    expect(lineOf(atLimit, "F511.28")).toBe("0");
    expect(asked(atLimit)).not.toEqual(expect.arrayContaining(["okPriorAgi"]));
    expect(asked(atLimit)).not.toEqual(expect.arrayContaining(["qualifyingChildOfOther"]));
  });

  it("counts a pension from a nonqualified plan (Schedule 1, line 8t) in gross income and on Form 538-S line 6 (tax check SUG-12434, L4)", () => {
    // ok-single's $40,000 W-2 with $5,000 of it a nonqualified plan's pension (box NQ): Form 1040 line 1a $35,000.
    const input = golden("ok-single");
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, NQ: "5000" } } : slip));
    expect(["F1040.1a", "S1.8t", "OKR.grossIncome", "OK538S.1", "OK538S.6"].map((id) => lineOf(input, id))).toEqual(["35000", "5000", "40120", "35000", "5000"]);
    expect(lineOf(golden("ok-single"), "OKR.grossIncome")).toBe("40120");
  });

  it("refuses the special exemption where a Roth conversion can decide it (R-OK12), and a qualifying surviving spouse's at 65 (R-OK13)", () => {
    const roth =
      "Oklahoma's special exemption for someone 65 or older (Form 511, line 11) tests your federal adjusted gross income without the income of a conversion to a Roth IRA, and Taxi doesn't know how much of the IRA distribution was converted: Taxi doesn't prepare this Oklahoma return yet";
    const survivor =
      "Oklahoma's special exemption for someone 65 or older (Form 511, line 11) lists federal adjusted gross income limits for single, joint, separate and head of household returns, but not for a qualifying surviving spouse, and Oklahoma hasn't said whether a qualifying surviving spouse can claim it: Taxi doesn't prepare this Oklahoma return yet";
    // ok-special-exemption-roth-conversion: 70, $15,000 of wages and a $5,000 IRA distribution (code 7), converted.
    // Federal AGI $20,000 is over the $15,000 single limit, and $15,000 without the distribution isn't: refused, from
    // the exemptions on (lines 11 to 14 aren't worked out).
    const converted = golden("ok-special-exemption-roth-conversion");
    expect(unhandled(converted)).toEqual([roth]);
    expect(["F511.1", "F511.specialYou", "F511.11", "F511.14"].map((id) => lineOf(converted, id))).toEqual(["20000", null, null, null]);
    expect(blockers(converted).p1).toContain(roth);
    // AGI less the distribution still over the limit ($16,000 of wages): no exemption either way, nothing refused.
    const over = withWages("ok-special-exemption-roth-conversion", "16000");
    expect(unhandled(over)).toEqual([]);
    expect([lineOf(over, "F511.specialYou"), lineOf(over, "F511.exemptions")]).toEqual(["0", "1"]);
    // AGI at the limit with the distribution in it ($10,000 of wages): the exemption, nothing refused.
    const under = withWages("ok-special-exemption-roth-conversion", "10000");
    expect(unhandled(under)).toEqual([]);
    expect([lineOf(under, "F511.1"), lineOf(under, "F511.specialYou")]).toEqual(["15000", "1"]);
    // No conversion, or under 65: nothing to refuse.
    expect(unhandled(golden("ok-special-exemption-roth-conversion", { p1: { rothConversion: false } }))).toEqual([]);
    const younger = golden("ok-special-exemption-roth-conversion");
    younger.people = younger.people.map((each) => ({ ...each, birthDate: "1980-03-03" }));
    expect(unhandled(younger)).toEqual([]);
    // A qualifying surviving spouse of 65 (the federal qualifying-surviving-spouse case, in Oklahoma): refused; at 46, not.
    const qss = golden("qualifying-surviving-spouse");
    const { okUseTax, okUseTaxAmount, ...oklahomaAnswers } = Object.fromEntries(Object.entries(golden("ok-single").answers.p1!).filter(([id]) => id.startsWith("ok")));
    const inOklahoma = (birthDate: string): EngineInput => ({
      ...qss,
      people: qss.people.map((each) => ({ ...each, province: "OK", birthDate })),
      answers: { p1: { ...qss.answers.p1, ...oklahomaAnswers, okUseTax: okUseTax ?? "none", okUseTaxAmount: okUseTaxAmount ?? "0", livedInStateAllYear: true, hasForeignIncomeOrFunds: false } },
    });
    expect(lineOf(inOklahoma("1958-03-03"), "US.qss")).toBe("1");
    expect(unhandled(inOklahoma("1958-03-03"))).toEqual([survivor]);
    expect(unhandled(inOklahoma("1980-09-09"))).toEqual([]);
  });

  it("prints the 2026 forms the OTC published, each measured on its own PDF", () => {
    expect(["F511", "OK511EIC", "OK538S"].map((id) => rules.forms.get(id)?.url)).toEqual([
      "https://oklahoma.gov/content/dam/ok/en/tax/documents/forms/individuals/current/511.pdf",
      "https://oklahoma.gov/content/dam/ok/en/tax/documents/forms/individuals/current/511-EIC.pdf",
      "https://oklahoma.gov/content/dam/ok/en/tax/documents/forms/individuals/current/538-S.pdf",
    ]);
    expect(["F511", "OK511EIC", "OK538S"].map((id) => rules.forms.get(id)?.sha256)).toEqual([
      "97ac4b9fbcc6834081105c9318f11c49325752b6948f977f2c07a8810a4be1ab",
      "5dff38988a0225813a64314d9905125a196a4d9057416c522dcf6701b5ab9f6e",
      "267e5d88978c2b304e6fc4a44c50d48670f80f18de70e88f80ddcf1287ec5dda",
    ]);
  });
});

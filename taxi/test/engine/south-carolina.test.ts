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

// South Carolina's 2026 resident return (rules/us/2026/states/sc/, SUG-11852, from SUG-9744's figures): what its golden
// cases don't show. Each of South Carolina's own refusals (R-SC1 to R-SC7) stops the printing, the person's and, on a
// joint return, the spouse's; the tax table and the SCIAD hold at their edges; its questions are asked only where they
// change the return; its forms are named by the South Carolina Department of Revenue while they aren't out; its notes
// are said where they apply; and a return South Carolina doesn't require says so.

const rules = rulesFor("us", 2026)!;
const southCarolina = rules.states.find((state) => state.code === "SC")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** Another state's golden case moved to South Carolina: its people, its forms' state boxes, and South Carolina's answers in its state's place. */
function moved(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name);
  const state = /^(co|va|nc|il|ga|ma|nj|oh|pa|ny|ca)[A-Z]/;
  return {
    ...input,
    people: input.people.map((person) => ({ ...person, province: "SC" })),
    slips: input.slips.map((slip) => ({
      ...slip,
      boxes: Object.fromEntries(Object.entries(slip.boxes).map(([box, value]) => [box, /^[A-Z]{2}$/.test(value) && ["15", "14", "6"].includes(box) ? "SC" : value])),
    })),
    answers: Object.fromEntries(
      Object.entries(input.answers).map(([id, given]) => [
        id,
        { ...Object.fromEntries(Object.entries(given).filter(([key]) => !state.test(key))), livedInStateAllYear: true, ...answers[id] },
      ]),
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

describe("South Carolina's 2026 return (Form SC1040)", () => {
  it("is prepared beside the federal return for a South Carolina resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("sc-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["South Carolina", "1214", "0"],
    ]);
    expect(evaluation.line("p1", "SCR.net").value?.toString()).toBe("1214");
    // Living in Florida: no South Carolina return, and no South Carolina question asked.
    const florida = golden("sc-single");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("sc"))).toEqual([]);
  });

  it("puts a joint SC1040 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("sc-joint-children"));
    expect(evaluation.line("p1", "SC1040.16").value?.toString()).toBe("5400");
    expect(evaluation.line("p1", "SCADJ.college529").value?.toString()).toBe("3000");
    expect(evaluation.line("p2", "SCR.return").value?.toString()).toBe("0");
    for (const id of ["SC1040.1", "SC1040.16", "SCADJ.subtractions", "SC1040.30"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("South Carolina");
  });

  it("takes the tax from the table at each row's midpoint below $100,000, and from the rate schedule from $100,000", () => {
    // Taxable income of exactly $30,000 is in the row $30,000 to $30,100: 5.21% of $30,050 less $966 = $599.605, so $600,
    // where the schedule on $30,000 gives $597 (Figures §5).
    expect(lineOf(golden("sc-tax-bracket-30000"), "SC1040.5")).toBe("30000");
    expect(lineOf(golden("sc-tax-bracket-30000"), "SC1040.6")).toBe("600");
    // $99,999 is in the last row, $99,900 to $100,000: $4,241.395, so $4,241; $100,000 takes the schedule, $4,244.
    expect(lineOf(golden("sc-tax-table-99999"), "SC1040.5")).toBe("99999");
    expect(lineOf(golden("sc-tax-table-99999"), "SC1040.6")).toBe("4241");
    expect(lineOf(golden("sc-tax-schedule-100000"), "SC1040.5")).toBe("100000");
    expect(lineOf(golden("sc-tax-schedule-100000"), "SC1040.6")).toBe("4244");
    // Rows are $50 wide below $7,000: $200 of taxable income is in the row $200 to $250, 1.99% of $225 = $4.4775, so $4.
    expect(lineOf(golden("sc-senior-blind"), "SC1040.5")).toBe("200");
    expect(lineOf(golden("sc-senior-blind"), "SC1040.6")).toBe("4");
  });

  it("rounds exactly the rows whose midpoint tax ends in a half cent, as SCDOR's published table may not (Figures §5)", () => {
    // A Future Scholar contribution lowers line 5 dollar for dollar without touching the SCIAD: from $30,000
    // (sc-tax-bracket-30000) and $99,999 (sc-tax-table-99999, no SCIAD) to the row each test needs.
    const at = (name: string, contribution: number) => golden(name, { p1: { sc529: String(contribution) } });
    const rows: [string, number, string, string][] = [
      ["sc-tax-bracket-30000", 29975, "25", "0"], // $0 to $50: $0.4975
      ["sc-tax-bracket-30000", 14950, "15050", "299"], // $15,000 to $15,100: $299.495
      ["sc-tax-bracket-30000", 4950, "25050", "498"], // $25,000 to $25,100: $498.495
      ["sc-tax-table-99999", 69049, "30950", "646"], // $30,900 to $31,000: $646.495
      ["sc-tax-table-99999", 9049, "90950", "3772"], // $90,900 to $91,000: $3,772.495
    ];
    for (const [name, contribution, income, tax] of rows) {
      expect(lineOf(at(name, contribution), "SC1040.5"), income).toBe(income);
      expect(lineOf(at(name, contribution), "SC1040.6"), income).toBe(tax);
    }
  });

  // Figures §3: up to $3,000 of the person's own qualified retirement income under 65, $10,000 from the year they reach 65
  // (born before January 1, 1962), with the $15,000 age 65 deduction less it; not an early distribution (code 1) or a
  // beneficiary's (code 4). Every golden case with a Form 1099-R is 65 or older, where the age 65 deduction brings the two
  // back to $15,000 whatever the retirement deduction is.
  it("deducts $3,000 of retirement income under 65 and $10,000 from the year a person reaches 65, without early or beneficiary distributions", () => {
    const retiree = (birthDate: string, slips: Record<string, string>[]) => {
      const input = golden("sc-military-retiree", { p1: { scMilitaryRetirement: "0" } });
      const pension = input.slips[0]!;
      return {
        ...input,
        people: input.people.map((person) => ({ ...person, birthDate })),
        slips: slips.map((boxes, index) => ({ ...pension, id: `${pension.id}-${index}`, boxes: { ...pension.boxes, "4": "0", "14": "0", ...boxes } })),
      };
    };
    const pension = (amount: string, code: string) => ({ "1": amount, "2A": amount, "16": amount, "7A": code });
    // Born in 1970, 56 in 2026: $3,000 of an $80,000 pension, and no age 65 deduction.
    const under65 = retiree("1970-06-15", [pension("80000", "7")]);
    expect(lineOf(under65, "SCADJ.retirementYou")).toBe("3000");
    expect(lineOf(under65, "SCADJ.age65You")).toBe("0");
    expect(lineOf(under65, "SCR.filingThreshold")).toBe("15000");
    // Born December 31, 1961, 65 in 2026: $10,000, the age 65 deduction of $5,000 and the larger filing threshold; born
    // January 1, 1962, 64: neither.
    const turns65 = retiree("1961-12-31", [pension("80000", "7")]);
    expect(lineOf(turns65, "SCADJ.retirementYou")).toBe("10000");
    expect(lineOf(turns65, "SCADJ.age65You")).toBe("5000");
    expect(lineOf(turns65, "SCR.filingThreshold")).toBe("30000");
    const turns64 = retiree("1962-01-01", [pension("80000", "7")]);
    expect(lineOf(turns64, "SCADJ.retirementYou")).toBe("3000");
    expect(lineOf(turns64, "SCADJ.age65You")).toBe("0");
    // The cap is less the military retirement deduction as Schedule ADJ prints it, in whole dollars: $1,000.50 of military
    // pay is $1,001, which leaves $1,999 of the $3,000, not $2,000.
    const military = golden("sc-military-retiree", { p1: { scMilitaryRetirement: "1000.50" } });
    const withMilitary = { ...retiree("1970-06-15", [pension("10000", "7")]), answers: military.answers };
    expect(lineOf(withMilitary, "SCADJ.militaryYou")).toBe("1001");
    expect(lineOf(withMilitary, "SCADJ.retirementYou")).toBe("1999");
    // A $2,000 pension beside $5,000 taken early (code 1) or as a beneficiary (code 4): only the $2,000 counts.
    expect(lineOf(retiree("1970-06-15", [pension("2000", "7"), pension("5000", "1")]), "SCADJ.retirementYou")).toBe("2000");
    expect(lineOf(retiree("1970-06-15", [pension("2000", "7"), pension("5000", "4")]), "SCADJ.retirementYou")).toBe("2000");
  });

  // Figures §3: 44% of net capital gain, net long-term gain less net short-term loss (Schedule D lines 15 and 16), and none
  // with a net long-term loss. The joint case has a short-term gain, where line 15 alone gives the same.
  it("deducts 44% of the long-term gain less a short-term loss, and nothing with a long-term loss", () => {
    const sales = (shortTerm: [string, string], longTerm: [string, string]) => {
      const input = golden("sc-capital-gains-joint");
      return {
        ...input,
        slips: input.slips.map((slip) =>
          slip.type !== "B" ? slip : { ...slip, boxes: { ...slip.boxes, ...(slip.boxes.CAT === "A" ? { "1D": shortTerm[0], "1E": shortTerm[1] } : { "1D": longTerm[0], "1E": longTerm[1] }) } },
        ),
      };
    };
    // A $5,000 short-term loss against $21,000 of long-term gain (with $1,000 of capital gain distributions): 44% of $16,000.
    const shortLoss = sales(["10000", "15000"], ["50000", "30000"]);
    expect(lineOf(shortLoss, "SD.15")).toBe("21000");
    expect(lineOf(shortLoss, "SD.16")).toBe("16000");
    expect(lineOf(shortLoss, "SCADJ.capitalGain")).toBe("7040");
    // A $3,000 net long-term loss with a $5,000 short-term gain: no deduction.
    const longLoss = sales(["20000", "15000"], ["30000", "34000"]);
    expect(lineOf(longLoss, "SD.15")).toBe("-3000");
    expect(lineOf(longLoss, "SD.16")).toBe("2000");
    expect(lineOf(longLoss, "SCADJ.capitalGain")).toBe("0");
  });

  it("reduces the SCIAD with federal AGI, the reduction rounded down to $10, and leaves none from $95,000 single", () => {
    // $15,000 × $54,999 / $55,000 = $14,999.73, down to $14,990: a SCIAD of $10.
    expect(lineOf(golden("sc-sciad-single-94999"), "SCADJ.sciad")).toBe("10");
    expect(lineOf(golden("sc-sciad-single-95000"), "SCADJ.sciad")).toBe("0");
    expect(lineOf(golden("sc-sciad-single-40000"), "SCADJ.sciad")).toBe("15000");
    // $32.73 down to $30: $14,970.
    expect(lineOf(golden("sc-single"), "SCADJ.sciad")).toBe("14970");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages only: no tax-exempt interest, no Form 1099-R, no HSA, single.
    const single = asked(golden("sc-single"));
    expect(single).toEqual(expect.arrayContaining(["sc529", "scSubsistenceDays", "scEstimatedPayments", "scExtensionPayment", "scUseTax", "scOtherAdditions", "scOtherSubtractions", "scOtherCredits"]));
    for (const id of ["scOtherStateInterest", "scMilitaryRetirement", "scRetirementOther", "scHsaOutsideSc", "scWagesFromSpouse"]) expect(single, id).not.toContain(id);
    // Tax-exempt interest asks which part is from other states' bonds; a Form 1099-R asks R-SC3's question and the
    // military retirement pay.
    expect(asked(golden("sc-senior-blind"))).toContain("scOtherStateInterest");
    expect(asked(golden("sc-retirees-joint"))).toEqual(expect.arrayContaining(["scRetirementOther", "scMilitaryRetirement"]));
    // The spouse's Form 1099-R is an IRA's: R-SC3's question, but no military retirement pay, which is a pension.
    expect(asked(golden("sc-retirees-joint"), "p2")).toContain("scRetirementOther");
    expect(asked(golden("sc-retirees-joint"), "p2")).not.toContain("scMilitaryRetirement");
    // A joint return where both earn asks for wages from the spouse's business; the use tax is asked of the person
    // preparing only.
    expect(asked(golden("sc-joint-children"))).toEqual(expect.arrayContaining(["scWagesFromSpouse", "scUseTax"]));
    expect(asked(golden("sc-joint-children"), "p2")).toContain("scWagesFromSpouse");
    expect(asked(golden("sc-joint-children"), "p2")).not.toContain("scUseTax");
    // An HSA asks R-SC7's question.
    expect(asked(moved("hsa-joint-family-and-self-only"))).toContain("scHsaOutsideSc");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's and Virginia's help does", () => {
    expect(rules.questions.get("scOtherStateInterest")!.help).toContain(
      "nor bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa, which aren't a state's",
    );
  });

  // Figures §3: National Guard and Reserve retirement is one of the other subtractions (R-SC2), and a surviving spouse's
  // retirement income is treated apart (R-SC3), so the military retirement question doesn't take either in.
  it("keeps out of the military retirement deduction what R-SC2 and R-SC3 refuse: Guard or Reserve retirement and a surviving spouse's", () => {
    const help = rules.questions.get("scMilitaryRetirement")!.help!;
    expect(help).not.toMatch(/Survivor Benefit Plan|beneficiary/);
    expect(help).toContain("National Guard or Reserve retirement, and military retirement you receive as a surviving spouse, aren't entered here");
    expect(rules.questions.get("scOtherSubtractions")!.help).toContain("National Guard or Reserve pay or retirement");
    expect(rules.questions.get("scRetirementOther")!.ask).toContain("a plan you receive from as a surviving spouse");
  });

  // Figures §8, R-SC1 to R-SC4 and R-SC7: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, () => EngineInput, string, Answers, string][] = [
    ["R-SC1", () => golden("sc-joint-children"), "scOtherAdditions", { scOtherAdditions: true }, "South Carolina adds back some income on its Schedule ADJ that Taxi doesn't work out"],
    ["R-SC2", () => golden("sc-joint-children"), "scOtherSubtractions", { scOtherSubtractions: true }, "South Carolina subtracts some income on its Schedule ADJ that Taxi doesn't work out"],
    ["R-SC3", () => golden("sc-retirees-joint"), "scRetirementOther", { scRetirementOther: true }, "Retirement income South Carolina treats apart"],
    ["R-SC4", () => golden("sc-joint-children"), "scOtherCredits", { scOtherCredits: true }, "South Carolina credits other than the earned income tax credit aren't worked out by Taxi"],
    ["R-SC7", () => moved("hsa-joint-family-and-self-only"), "scHsaOutsideSc", { scHsaOutsideSc: true }, "Your HSA qualifies under the federal rules for 2026 that South Carolina doesn't follow"],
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
        // The return isn't worked out from its tax on (line 6), nor its balance.
        for (const line of ["SC1040.6", "SC1040.15", "SC1040.30", "SC1040.34"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("refuses a return that owes $15,000 or more (R-SC5), which SCDOR's instructions say to file and pay electronically", () => {
    // sc-tax-schedule-100000 owes $244; with $14,756 of use tax it owes exactly $15,000, and a dollar less passes.
    const reason = "You owe South Carolina $15,000 or more: the SCDOR's instructions say such a return must be filed and the tax paid electronically, and Taxi only prints a paper return";
    const owing = (useTax: string) => golden("sc-tax-schedule-100000", { p1: { scUseTax: useTax } });
    expect(lineOf(owing("14755"), "SC1040.34")).toBe("14999");
    expect(unhandled(owing("14755"))).toEqual([]);
    expect(unhandled(owing("14756"))).toEqual([reason]);
    expect(blockers(owing("14756")).p1).toContain(reason);
    expect(lineOf(owing("14756"), "SC1040.34")).toBeNull();
    expect(lineOf(owing("14756"), "SCR.owing")).toBe("15000");
  });

  it("refuses the care credit of a spouse filing separately while living apart (R-SC6), where the instructions and the law disagree", () => {
    // Married, living apart the last 6 months, a granddaughter's care: separate federally, with the federal care credit
    // (IRC 21(e)(4)). South Carolina's instructions say a separate return can't claim its credit; its law follows IRC 21.
    const input = moved("co-care-separate-grandchild");
    const reason =
      "Filing separately while living apart from your spouse, the federal rules let you claim the credit for child and dependent care expenses, which South Carolina's law follows, but South Carolina's instructions say a separate return can't claim its 7% credit: Taxi doesn't decide between them";
    expect(lineOf(input, "US.separate")).toBe("1");
    expect(unhandled(input)).toContain(reason);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "SC1040.6")).toBeNull();
    // The spouse, without care, files separately with no care credit and no refusal.
    expect(unhandled(input, "p2")).not.toContain(reason);
    expect(lineOf(input, "SC1040.11", "p2")).toBe("0");
  });

  it("refuses what every state's return refuses, in South Carolina's words", () => {
    const partYear = golden("sc-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in South Carolina all of 2026: you file Form SC1040 with Schedule NR, which Taxi doesn't prepare"]);
    const otherState = golden("sc-single");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "GA" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (Form SC1040TC, credit code 100) on your South Carolina return",
    );
    // South Carolina has no reciprocity agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
  });

  it("names its forms by the South Carolina Department of Revenue while they aren't out, the SC1040TC and TC-60 with the earned income tax credit", () => {
    const agency = (input: EngineInput) => formsNotOut(rules, new Evaluation(rules, input), "p1").find((each) => each.agency === "South Carolina Department of Revenue");
    expect(agency(golden("sc-single"))).toEqual({
      agency: "South Carolina Department of Revenue",
      forms: ["Form SC1040, Individual Income Tax Return", "Schedule ADJ, South Carolina Adjustments Schedule"],
    });
    expect(agency(golden("sc-hoh-care"))!.forms).toEqual([
      "Form SC1040, Individual Income Tax Return",
      "Schedule ADJ, South Carolina Adjustments Schedule",
      "Form SC1040TC, Tax Credits",
      "Schedule TC-60, South Carolina Earned Income Tax Credit",
    ]);
    // The spouse of a joint return has none of their own; no South Carolina form is drawn.
    expect(formsNotOut(rules, new Evaluation(rules, golden("sc-joint-children")), "p2").map((each) => each.agency)).not.toContain("South Carolina Department of Revenue");
    expect([...rules.forms.keys()].filter((id) => /^(SC1040|SCADJ|TC60)/.test(id))).toEqual([]);
  });

  it("says its notes where they apply: the I-335 election with a business, a fund's U.S. obligation dividends, an ITIN, a refund under $5", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(southCarolina, stateJoint(southCarolina, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    const election = "South Carolina lets you elect a 3% rate on part of its income (Form I-335)";
    const fund = "if a fund paid you dividends from U.S. Treasury securities, your South Carolina tax may be lower";
    const itin = "If you have an ITIN instead of a Social Security number, write it where Form SC1040";
    const small = "doesn't automatically issue a refund under $5";
    expect(notes(golden("sc-self-employed"))).toContain(election);
    expect(notes(golden("sc-single"))).not.toContain(election);
    expect(notes(golden("sc-single"))).toContain(fund);
    expect(notes(golden("sc-single"))).not.toContain(itin);
    expect(notes(golden("sc-single", { p1: { hasValidSSN: false, tin: "itin" } }))).toContain(itin);
    expect(notes(golden("sc-single"))).not.toContain(small);
    // sc-single's $1,214 refund, less $1,210 more of use tax: $4.
    const four = golden("sc-single", { p1: { scUseTax: "1245" } });
    expect(lineOf(four, "SC1040.30")).toBe("4");
    expect(notes(four)).toContain(small);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(southCarolina, stateJoint(southCarolina, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("sc-single"))[0]).toBe(southCarolina.toDo.alone);
    expect(toDo(golden("sc-joint-children"))[0]).toBe(southCarolina.toDo.joint);
    for (const text of [southCarolina.toDo.alone, southCarolina.toDo.joint, southCarolina.mail, southCarolina.finish, southCarolina.disclosures]) {
      expect(text).not.toMatch(/[{}]/);
    }
    expect(southCarolina.toDo.alone).toContain("county code");
    expect(southCarolina.toDo.alone).toContain("line 35's choice of a refund");
    expect(southCarolina.mail).toContain("April 15, 2027");
    expect(southCarolina.mail).toContain("Taxable Processing Center, PO Box 101105, Columbia SC 29211-0105");
    expect(southCarolina.mail).toContain("SC1040 Processing Center, PO Box 101100, Columbia SC 29211-0100");
    expect(southCarolina.mail).toContain('payable to "SCDOR" sent with the return');
  });

  it("says when South Carolina doesn't require the return, and files it all the same", () => {
    // $15,000 of wages, single: South Carolina gross income isn't over the $15,000 SCIAD (Figures §1).
    const threshold = new Evaluation(rules, golden("sc-filing-threshold"));
    expect(threshold.line("p1", "SCR.required").value?.toString()).toBe("0");
    expect(notesOf(rules, threshold, "p1", "finish")).toContain(
      "South Carolina's filing requirement doesn't ask you to file Form SC1040 for 2026: Taxi prepared it all the same. File it to get back South Carolina tax withheld, or a refundable South Carolina credit, on it",
    );
    // Over it, or 65 or older with more, or with a business, it does.
    for (const name of ["sc-single", "sc-joint-children", "sc-self-employed", "sc-military-retiree"]) {
      expect(new Evaluation(rules, golden(name)).line("p1", "SCR.required").value?.toString(), name).toBe("1");
    }
    // The test is on the amounts before they are rounded: $15,000.40 of wages and $0.60 of Treasury interest is $15,000.40
    // of South Carolina gross income, over $15,000, though line 9 is $15,001 and the U.S. interest subtracted rounds to $1.
    const cents = golden("sc-filing-threshold", { p1: { hasInterest: true } });
    cents.slips = [
      ...cents.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "15000.40", "16": "15000.40" } } : slip)),
      { id: "p1-int-0", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "3": "0.60" } },
    ];
    expect(lineOf(cents, "F1040.9")).toBe("15001");
    expect(lineOf(cents, "SCADJ.usInterest")).toBe("1");
    expect(lineOf(cents, "SCR.grossIncome")).toBe("15000.4");
    expect(lineOf(cents, "SCR.required")).toBe("1");
    // Two retirees of 70 and 68: $60,000 for a joint return with both 65 or older.
    expect(lineOf(golden("sc-retirees-joint"), "SCR.filingThreshold")).toBe("60000");
  });
});

import { describe, expect, it } from "vitest";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// What a 2026 US return with Form 1116 names for the person to attach (SUG-4261, Figures SUG-11765; rules/us/2025/forms.yaml
// SB1116P, SB1116G, SB1116PY and F1116LOSS, shared with 2025): Schedule B (Form 1116) for each category with foreign tax
// this year doesn't credit (the audit's foreign-G3), one for unused foreign tax from earlier years, which this app doesn't
// put on line 10 (foreignTaxCarryover), and the statement of the loss accounts this year's return creates (foreign-G7).
// Each is on Finish (formsToAdd, which FinishStep shows) and on the worksheet's "Forms to fill in yourself", with its
// amounts in its words (only a form to add reads those lines, so the worksheet doesn't list them), on a single and a joint
// return, and not on a return it doesn't apply to. People and amounts are the golden cases'.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => goldenInput(`us-2026/${name}`);

const PASSIVE = "Schedule B (Form 1116), Foreign Tax Carryover Reconciliation Schedule, for the passive category";
const GENERAL = "Schedule B (Form 1116), Foreign Tax Carryover Reconciliation Schedule, for the general category";
const EARLIER = "Schedule B (Form 1116), Foreign Tax Carryover Reconciliation Schedule, for unused foreign tax from earlier years";
const LOSS = "A statement of your foreign loss accounts, for Form 1116";
const OURS = [PASSIVE, GENERAL, EARLIER, LOSS];

/** What Finish and the worksheet name, of this change's forms, on this person's return, which Forms 1116 print, and the questions it asks. */
function named(input: EngineInput, personId = "p1", year = rules) {
  const evaluation = new Evaluation(year, input);
  const joint = input.family.maritalStatus === "married" && evaluation.line(personId, "US.joint").value?.toString() === "1";
  const people = input.people.filter((each) => joint || each.id === personId);
  const { filled, worksheet } = printedReturn(year, evaluation, {
    year: { year: year.year, country: "us" },
    joint,
    personId,
    name: input.people.find((each) => each.id === personId)!.name,
    facts: personalFacts(evaluation.input, personId),
    language: "en",
    slips: [],
    people: people.map((each) => ({ personId: each.id, name: each.name, answers: input.answers[each.id]! })),
    hints: [],
    now: Date.UTC(year.year + 1, 1, 1),
  });
  const rows = worksheet([]).sections.find((section) => section.heading === "Forms to fill in yourself")?.rows ?? [];
  return {
    finish: formsToAdd(year, evaluation, personId).filter((each) => OURS.includes(each.form)),
    worksheet: rows.filter((row) => OURS.includes(row.text)).map((row) => ({ form: row.text, why: row.notes?.[0] })),
    printed: filled.map((each) => each.form.id).filter((id) => id === "F1116P" || id === "F1116G"),
    asked: evaluation.result().people.find((person) => person.personId === personId)!.questions,
  };
}

const forms = (each: ReturnType<typeof named>) => each.finish.map((form) => form.form);
const why = (each: ReturnType<typeof named>, form: string) => each.finish.find((named) => named.form === form)?.why;

describe("Schedule B (Form 1116) for this year's unused foreign tax", () => {
  it("is named for each category with tax left over, with its amount and the year's own words, on Finish and the worksheet alike", () => {
    const carryover = named(golden("ftc-attachments-carryover-single"));
    expect(forms(carryover)).toEqual([PASSIVE, GENERAL]);
    expect(carryover.worksheet).toEqual(carryover.finish);
    const passive = why(carryover, PASSIVE)!;
    expect(passive).toMatch(/^because the Canadian tax on your interest and dividends is more than Form 1116 credits for it this year/);
    expect(passive).toContain("the rest, $130.53, is unused foreign tax, carried back to 2025 first and then forward for up to 10 years");
    expect(passive).toContain("Check box c, passive category income, and enter it on line 6, in columns (xiii) and (xiv)");
    expect(passive).toContain("Line 8 combines lines 3 to 7: what carries to 2027, so keep a copy");
    expect(passive).toContain("unused foreign tax from the 10 years before 2026");
    const general = why(carryover, GENERAL)!;
    expect(general).toContain("the rest, $3,906.47, is unused foreign tax");
    expect(general).toContain("Check box d, general category income, and enter it on line 6");
    for (const each of carryover.finish) expect(each.why).not.toMatch(/[{}]/);
  });

  it("isn't named for a category whose tax is all credited, or whose only excess is the tax on excluded wages", () => {
    expect(forms(named(golden("ftc-attachments-none-single")))).toEqual([]);
    // Line 12 takes the tax on the wages excluded on Form 2555 out of the general category, so only passive is left over.
    const loss = named(golden("ftc-attachments-feie-hoh-loss"));
    expect(forms(loss)).toEqual([PASSIVE, LOSS]);
    expect(why(loss, PASSIVE)).toContain("the rest, $300.00, is unused foreign tax");
    // The high-taxed passive income moved to the general category (line 13) leaves passive with nothing.
    expect(forms(named(golden("abroad-canada-hoh-nra-spouse")))).toEqual([GENERAL]);
    expect(forms(named(golden("abroad-ftc-wages-interest-single")))).toEqual([PASSIVE, GENERAL]);
  });

  it("is named once on each return of a joint one, whose Form 1116 takes both spouses' income", () => {
    for (const personId of ["p1", "p2"]) {
      const joint = named(golden("ftc-attachments-joint-sll"), personId);
      expect(forms(joint), personId).toEqual([PASSIVE, GENERAL, LOSS]);
      expect(joint.worksheet, personId).toEqual(joint.finish);
      expect(why(joint, PASSIVE), personId).toContain("the rest, $354.00, is unused foreign tax");
      expect(why(joint, GENERAL), personId).toContain("the rest, $4,500.00, is unused foreign tax");
    }
  });
});

describe("Schedule B (Form 1116) for unused foreign tax from earlier years", () => {
  it("is asked of each adult with Form 1116, both spouses on a joint return, and not without Form 1116", () => {
    expect(named(golden("ftc-attachments-none-single")).asked).toContain("foreignTaxCarryover");
    for (const personId of ["p1", "p2"]) expect(named(golden("ftc-attachments-joint-sll"), personId).asked, personId).toContain("foreignTaxCarryover");
    // No Canadian tax, no Form 1116: the question isn't asked, and a Yes kept from before names nothing.
    const input = golden("ftc-attachments-none-single");
    const without = { ...input, answers: { p1: { ...input.answers.p1!, canadianWagesTax: "0", canadianInvestmentTax: "0" } } };
    expect(new Evaluation(rules, without).line("p1", "US.form1116").value?.toString()).toBe("0");
    expect(named(without).asked).not.toContain("foreignTaxCarryover");
    expect(forms(named({ ...without, answers: { p1: { ...without.answers.p1!, foreignTaxCarryover: true } } }))).toEqual([]);
  });

  it("is named after a Yes, with each category's room, and the credit stays as without it", () => {
    const yes = named(golden("ftc-prior-carryover-single"));
    expect(forms(yes)).toEqual([EARLIER]);
    expect(yes.worksheet).toEqual(yes.finish);
    const earlier = why(yes, EARLIER)!;
    expect(earlier).toMatch(/^because you have unused foreign tax from the 10 years before 2026, which this app doesn't put on Form 1116, line 10/);
    expect(earlier).toContain("Line 1 is line 8 of the Schedule B filed for 2025");
    expect(earlier).toContain("as far as the category's limit has room ($69.47 in the passive category and $1,093.53 in the general category)");
    expect(earlier).toContain("the part that fits is used up even if you leave it off line 10");
    expect(earlier).toContain("What is left of the tax from the 10th year before 2026 expires after 2026 (line 5)");
    expect(earlier).not.toMatch(/[{}]/);
    const credit = (name: string) => new Evaluation(rules, golden(name)).line("p1", "F1116.35").value?.toString();
    expect([credit("ftc-prior-carryover-single"), credit("ftc-attachments-none-single")]).toEqual(["4100", "4100"]);
    // A No names nothing.
    expect(forms(named(golden("ftc-attachments-none-single")))).toEqual([]);
  });

  it("is named on both returns of a joint one when either spouse has a carryover", () => {
    for (const personId of ["p1", "p2"]) {
      const joint = named(golden("ftc-prior-carryover-joint-no-room"), personId);
      expect(forms(joint), personId).toEqual([PASSIVE, GENERAL, EARLIER, LOSS]);
      expect(joint.worksheet, personId).toEqual(joint.finish);
      // Neither category has room, so none of the carryover is used this year.
      expect(why(joint, EARLIER), personId).toContain("has room ($0.00 in the passive category and $0.00 in the general category)");
    }
  });
});

describe("the statement of the foreign loss accounts", () => {
  it("is named for a general category loss, listing both accounts with their balances", () => {
    const loss = named(golden("ftc-attachments-feie-hoh-loss"));
    expect(loss.worksheet).toEqual(loss.finish);
    expect(loss.printed).toEqual(["F1116P", "F1116G"]);
    const statement = why(loss, LOSS)!;
    expect(statement).toMatch(/^because your general category income from Canada is a loss \(Form 1116, line 15\)/);
    expect(statement).toContain("on a statement attached to Form 1116, every year it has one, even a year you claim no foreign tax credit");
    expect(statement).toContain("list each account with its balance at the end of 2026, which is what this return adds. Separate limitation loss account");
    expect(statement).toContain("reduced passive category income by $1,526.66 (line 16 of your passive category Form 1116). Balance at the end of 2026: $1,526.66");
    expect(statement).not.toContain("no Form 1116 for the passive category");
    expect(statement).not.toContain("no Form 1116 for the general category");
    expect(statement).toMatch(/Overall foreign loss account, general category: \$12,678\.37 of the general category's loss reduced your U\.S\. source taxable income\. Balance at the end of 2026: \$12,678\.37$/);
    expect(statement).not.toMatch(/[{}]/);
    // The overall foreign loss account grows only as far as there is U.S. income.
    const capped = named(golden("ftc-attachments-feie-hoh-capped"));
    expect(forms(capped)).toEqual([PASSIVE, LOSS]);
    expect(why(capped, LOSS)).toContain("Balance at the end of 2026: $1,277.91");
    expect(why(capped, LOSS)).toMatch(/Overall foreign loss account, general category: \$3,198\.42 of the general category's loss reduced your U\.S\. source taxable income\. Balance at the end of 2026: \$3,198\.42$/);
  });

  // A category without Canadian tax gets no Form 1116 (forms.yaml F1116P, F1116G), so the statement points to no form that
  // isn't filed and shows what that form would hold (tax check SUG-14599: Regulations section 1.905-2(a)(2)).
  it("shows the passive category's income itself when it has no Canadian tax, as its Form 1116 isn't printed", () => {
    const input = golden("ftc-attachments-feie-hoh-loss");
    const noPassiveTax = { ...input, answers: { p1: { ...input.answers.p1!, canadianInvestmentTax: "0" } } };
    const loss = named(noPassiveTax);
    expect(forms(loss)).toEqual([LOSS]);
    expect(loss.printed).toEqual(["F1116G"]);
    expect(loss.worksheet).toEqual(loss.finish);
    const statement = why(loss, LOSS)!;
    expect(statement).not.toContain("passive category Form 1116");
    expect(statement).toContain(
      "the general category's loss reduced passive category income by $1,526.66. This return has no Form 1116 for the passive category, as it has no Canadian tax to credit, so show that income here, worked out as on that form: your interest and dividends from Canada on line 1a, $2,000.00, less their share of your deductions on line 6, $473.34, make line 15 $1,526.66, which the loss reduces by $1,526.66 (line 16) to $0.00 (line 17). Balance at the end of 2026: $1,526.66",
    );
    expect(statement).toContain("Overall foreign loss account, general category: $12,678.37");
    expect(statement).not.toContain("This return has no Form 1116 for the general category");
    expect(statement).not.toMatch(/[{}]/);
  });

  it("shows the general category's loss itself when its wages have no Canadian tax, as its Form 1116 isn't printed", () => {
    const input = golden("ftc-attachments-feie-hoh-loss");
    const noWageTax = { ...input, answers: { p1: { ...input.answers.p1!, canadianWagesTax: "0" } } };
    const loss = named(noWageTax);
    expect(forms(loss)).toEqual([PASSIVE, LOSS]);
    expect(loss.printed).toEqual(["F1116P"]);
    expect(why(loss, PASSIVE)).toContain("the rest, $300.00, is unused foreign tax");
    expect(loss.worksheet).toEqual(loss.finish);
    const statement = why(loss, LOSS)!;
    expect(statement).toContain("reduced passive category income by $1,526.66 (line 16 of your passive category Form 1116). Balance at the end of 2026: $1,526.66");
    expect(statement).not.toContain("no Form 1116 for the passive category");
    expect(statement).toMatch(
      /Balance at the end of 2026: \$12,678\.37\. This return has no Form 1116 for the general category, as it has no Canadian tax to credit, so also show its loss here, worked out as on that form: its income on line 1a, \$0\.00 \(the wages you didn't exclude on Form 2555\), less its share of your deductions on line 6, \$14,205\.03, makes line 15 -\$14,205\.03$/,
    );
    expect(statement).not.toMatch(/[{}]/);
  });

  it("lists a separate limitation loss account alone, single and joint, and isn't named without a loss", () => {
    const single = why(named(golden("abroad-feie-hoh")), LOSS)!;
    expect(single).toMatch(/passive category income by \$4,209\.96 .*Balance at the end of 2026: \$4,209\.96$/);
    expect(single).not.toContain("Overall foreign loss account, general category:");
    for (const personId of ["p1", "p2"]) {
      const joint = why(named(golden("ftc-attachments-joint-sll"), personId), LOSS)!;
      expect(joint, personId).toMatch(/Balance at the end of 2026: \$1,159\.94$/);
      expect(joint, personId).not.toContain("Overall foreign loss account, general category:");
    }
    for (const name of ["ftc-attachments-carryover-single", "ftc-attachments-none-single", "ftc-prior-carryover-single", "abroad-ftc-wages-interest-single"]) {
      expect(forms(named(golden(name))), name).not.toContain(LOSS);
    }
  });

  it("isn't named for a general category loss without Form 2555, which only deductions over all gross income make", () => {
    // $12,000 of Canadian income against the $16,100 standard deduction: both categories are losses (line 3c is more than
    // line 3e), so the general loss reduces no passive income, and there is no U.S. income for it to reduce. No tax on the
    // interest, so it isn't high-taxed and stays passive.
    const input = golden("ftc-attachments-none-single");
    const low = { ...input, answers: { p1: { ...input.answers.p1!, canadianWages: "10000", canadianWagesTax: "500", canadianInterest: "2000", canadianInvestmentTax: "0" } } };
    const evaluation = new Evaluation(rules, low);
    const line = (id: string) => evaluation.line("p1", id).value?.toString();
    expect([line("F1116G.7"), line("F1116P.7")].map((value) => Number(value) < 0)).toEqual([true, true]);
    expect([line("F1116G.sll"), line("F1116G.ofl"), line("F1116.usLoss")]).toEqual(["0", "0", "0"]);
    expect(forms(named(low))).toEqual([GENERAL]);
  });
});

describe("the words, shared with 2025", () => {
  it("say each year's own years", () => {
    const rules2025 = rulesFor("us", 2025)!;
    const earlier = named({ ...golden("ftc-attachments-carryover-single"), year: 2025 }, "p1", rules2025);
    expect(forms(earlier)).toEqual([PASSIVE, GENERAL]);
    expect(why(earlier, PASSIVE)).toContain("carried back to 2024 first");
    expect(why(earlier, PASSIVE)).toContain("what carries to 2026");
    expect(why(earlier, PASSIVE)).toContain("the 10 years before 2025");
    expect(rules2025.questions.get("foreignTaxCarryover")!.ask).toBe("You have unused foreign tax from the 10 years before 2025 (a foreign tax carryover)");
    expect(rules.questions.get("foreignTaxCarryover")!.ask).toBe("You have unused foreign tax from the 10 years before 2026 (a foreign tax carryover)");
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { formsNotOut } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Virginia's 2026 forms (rules/us/2026/states/va/forms.yaml, SUG-10759): Form 760 (Rev. 06/26), Schedule ADJ (Rev.
// 11/26) and Virginia Schedule A (Rev. 10/26), each placed by npm run form-layout on its own PDF and pinned by its
// SHA-256 (SUG-7126's figures, §9; checked again by SUG-10745, §1.2). They print as Virginia asks (SUG-10745 §1.5): a
// negative amount unsigned with its LOSS box filled (V1), one digit per cell of each amount's comb with no comma (V2),
// filled ovals (V3), whole dollars (V4), and the first four letters of each last name in capitals, one per box. The
// amounts are the golden cases' (test/golden/us-2026/va-*.json, from SUG-7126); a case changed here says how.

const rules = rulesFor("us", 2026)!;
const GOLDEN = resolve(import.meta.dirname, "../golden/us-2026");
const caseInput = (file: string): EngineInput => structuredClone(JSON.parse(readFileSync(resolve(GOLDEN, file), "utf8")).input);
const VIRGINIA_FORMS = ["F760", "VAADJ", "VASA"];

/** The answers every Virginia return carries, for a federal case moved to Virginia. */
const VIRGINIA_ANSWERS = {
  livedInStateAllYear: true,
  vaSubtractions: false,
  vaCredits: false,
  ...{ vaOtherStateInterest: "0", va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0" },
};

/** A federal case moved to Virginia, every adult a full-year resident. */
function movedToVirginia(file: string): EngineInput {
  const input = caseInput(file);
  for (const person of input.people) {
    person.province = "VA";
    Object.assign(input.answers[person.id]!, VIRGINIA_ANSWERS);
  }
  return input;
}

/** The Virginia forms a person's PDF holds, with what goes on each. */
function virginia(input: EngineInput, personId = "p1"): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  return fillForms(rules, evaluation, personId, personalFacts(evaluation.input, personId)).filter((each) => VIRGINIA_FORMS.includes(each.form.id));
}

/** A form's amounts by place, as its digits are written, with "loss" when the LOSS box beside the line is filled. */
const amounts = (form: FilledForm) => Object.fromEntries(form.amounts.map((each) => [each.key, `${each.value.abs().toString()}${each.negative ? " loss" : ""}`]));
/** A form's other entries by place: the text written, or "oval" for an oval filled. */
const marks = (form: FilledForm) => Object.fromEntries(form.marks.map((each) => [each.key, each.kind === "tick" ? (each.oval ? "oval" : "X") : each.text]));

describe("Virginia's 2026 forms", () => {
  it("are Form 760, Schedule ADJ and Virginia Schedule A, each placed on its own 2026 PDF, as Virginia asks them written", () => {
    const forms = VIRGINIA_FORMS.map((id) => rules.forms.get(id)!);
    const site = "https://www.tax.virginia.gov/sites/default/files/taxforms/individual-income-tax/2026";
    expect(forms.map(({ title, url, sha256, pages }) => ({ title, url, sha256, pages }))).toEqual([
      { title: "Form 760, Virginia Resident Income Tax Return", url: `${site}/760-2026.pdf`, sha256: "52eaec8708e66bf5b8b70113a254c58da9e77182a8a57cdd5359c3aaf2781490", pages: 2 },
      { title: "Virginia Schedule ADJ (Form 760-ADJ)", url: `${site}/schedule-adj-2026.pdf`, sha256: "09bf4efbbcbe156726221dc99e0025f386ece821d5ddf4b86eec3a993c32ecee", pages: 2 },
      { title: "Virginia Schedule A, Itemized Deductions", url: `${site}/schedule-2026.pdf`, sha256: "4bd7af43363d0ba581e831b606df01ae516f9876cf3aaa3e45ef85be5ae25c4a", pages: 2 },
    ]);
    // Whole dollars, a negative amount marked in its LOSS box, filled ovals; names as entered (no rule asks capitals).
    expect(forms.map((form) => [form.wholeDollars, form.negative, form.ticks, form.capitals ?? false])).toEqual(VIRGINIA_FORMS.map(() => [true, "marked", "oval", false]));
  });

  it("are no longer named on Finish as not out, nor is the IRS's 2026 Form 1040, which prints too", () => {
    for (const file of ["va-single.json", "va-joint-children.json"]) {
      const notOut = formsNotOut(rules, new Evaluation(rules, caseInput(file)), "p1");
      expect(notOut.map((each) => each.agency), file).not.toContain("Virginia Department of Taxation");
      expect(notOut.find((each) => each.agency === "IRS")?.forms ?? [], file).not.toContain("Form 1040, U.S. Individual Income Tax Return");
    }
  });

  it("put a negative amount's mark in the LOSS box beside each line that has one, and on no other line", () => {
    const losses = (id: string) =>
      Object.fromEntries(rules.forms.get(id)!.fields.flatMap((field) => (field.kind === "amount" && field.negative ? [[field.key, field.negative.mark]] : [])));
    // Form 760's lines 1, 3, 9, 13, 14 and 15, and the spouse's VAGI beside line 17; Schedule ADJ's 8a, 8b, 9 and 10.
    expect(losses("F760")).toEqual({ "1": "fill", "3": "fill", "9": "fill", "13": "fill", "14": "fill", "15": "fill", spouseVagi: "fill" });
    expect(losses("VAADJ")).toEqual({ "8a": "fill", "8b": "fill", "9": "fill", "10": "fill" });
    expect(losses("VASA")).toEqual({});
  });
});

describe("a 2026 Virginia return printed", () => {
  it("is a single filer's Form 760, with Schedule ADJ for a deduction: each amount in its comb, the name and its four letters", () => {
    const forms = virginia(caseInput("va-single.json"));
    expect(forms.map((each) => each.form.id)).toEqual(["F760", "VAADJ"]);
    const [f760, adj] = forms as [FilledForm, FilledForm];
    expect(amounts(f760)).toEqual({
      ...{ "1": "40120", "3": "40120", "9": "40120", dollarsA: "930", "11": "8750", "12": "930", "13": "2500", "14": "12180", "15": "27940" },
      ...{ "16": "1349", "18": "1349", "19a": "1700", "26": "1700", "28": "351", "33": "35", "34": "35", "36": "316" },
    });
    // Filing Status 1, one exemption in Section A ("You" is printed 1 on the form), no oval: use tax is due.
    expect(marks(f760)).toEqual({ firstName: "Alex", lastName: "Rivera", lastNameLetters: "RIVE", filingStatus: "1", exemptionsA: "1" });
    // The Commonwealth Savers contribution, deduction code 104.
    expect(amounts(adj)).toEqual({ "8a": "2500", "9": "2500" });
    expect(marks(adj)).toEqual({ names: "Alex Rivera", "8aCode": "104" });
  });

  it("puts each amount one digit per cell of its comb, the four letters one per box, and an oval in its box, where the form has them", () => {
    const [f760] = virginia(caseInput("va-joint-children.json"));
    const place = (key: string) => {
      const amount = f760!.amounts.find((each) => each.key === key);
      if (amount) return [amount.page, amount.x, amount.y, amount.cell, amount.cells];
      const mark = f760!.marks.find((each) => each.key === key)!;
      return mark.kind === "tick" ? [mark.page, mark.x, mark.y, mark.oval?.width, mark.oval?.height] : [mark.page, mark.x, mark.y, "cell" in mark ? mark.cell : undefined];
    };
    // Line 1: nine cells of 14.5 points from 423.7, the last ending at the ".00" printed after it (Form 760, page 1).
    expect(place("1")).toEqual([1, 423.7, 408.3, 14.5, 9]);
    // Line 17's two boxes on page 2: the spouse's VAGI in nine cells, and the adjustment in the three before ".00".
    expect(place("spouseVagi")).toEqual([2, 229.4, 686.5, 13.1, 9]);
    expect(place("17")).toEqual([2, 505.3, 686.9, 14.6, 3]);
    // The first four letters of each last name, one per box of four, beside the Social Security numbers.
    expect(place("lastNameLetters")).toEqual([1, 511.7, 689.1, 14.1]);
    expect(place("spouseLastNameLetters")).toEqual([1, 511.7, 665.2, 14.1]);
    // The oval for no use tax due, filled to its box.
    expect(place("noUseTax")).toEqual([2, 402.7, 273.2, 16.9, 9.3]);
  });

  it("is a joint return with dependants on the person preparing's PDF: both names, Filing Status 2, the exemptions and line 17's two boxes", () => {
    const input = caseInput("va-joint-children.json");
    const [f760, ...others] = virginia(input);
    expect([f760!.form.id, others]).toEqual(["F760", []]);
    expect(amounts(f760!)).toEqual({
      ...{ "1": "120000", "3": "120000", "9": "120000", dollarsA: "4650", "11": "17500", "12": "4650", "14": "22150", "15": "97850", "16": "5369" },
      ...{ "17": "259", spouseVagi: "30000", "18": "5110", "19a": "4100", "19b": "1300", "26": "5400", "28": "290", "36": "290" },
    });
    // The spouse's exemption and the three children in Section A, five in all; no use tax due, so its oval.
    expect(marks(f760!)).toEqual({
      ...{ firstName: "Chris", lastName: "Patel", lastNameLetters: "PATE", spouseFirstName: "Riya", spouseLastName: "Patel", spouseLastNameLetters: "PATE" },
      ...{ filingStatus: "2", spouseExemption: "1", dependants: "3", exemptionsA: "5", noUseTax: "oval" },
    });
    // The joint return is printed once, on the person preparing's PDF: the spouse's holds no Virginia form.
    expect(virginia(input, "p2")).toEqual([]);
  });

  it("writes a loss on line 1 unsigned, with its LOSS box filled, and lines 3, 9 and 15's", () => {
    // negative-agi-loss-only, in Virginia: a federal AGI of -$3,000 (a short-term loss carried over and nothing else).
    const [f760, ...others] = virginia(movedToVirginia("negative-agi-loss-only.json"));
    expect(others).toEqual([]);
    expect(amounts(f760!)).toEqual({ "1": "3000 loss", "3": "3000 loss", "9": "3000 loss", dollarsA: "930", "11": "8750", "12": "930", "14": "9680", "15": "12680 loss" });
    // The LOSS box beside line 1, filled to its size (Form 760, page 1).
    expect(f760!.amounts.find((each) => each.key === "1")!.negative).toEqual({ mark: "fill", page: 1, x: 413.9, y: 408, width: 11.9, height: 5.8 });
  });

  it("fills the ovals Taxi knows, each only where it applies: head of household, the earned income credit with its amount, dependent on another's return, Schedule C", () => {
    /** The ovals Form 760 fills for a case. */
    const ovals = (input: EngineInput) => Object.entries(marks(virginia(input)[0]!)).flatMap(([key, mark]) => (mark === "oval" ? [key] : []));
    // Head of household (Filing Status 1, its oval), two children, and the federal earned income credit of $6,024.
    const [eic, eicAdj] = virginia(caseInput("va-eic-family.json")) as [FilledForm, FilledForm];
    expect(ovals(caseInput("va-eic-family.json"))).toEqual(["eic", "headOfHousehold", "noUseTax"]);
    expect(marks(eic)).toMatchObject({ filingStatus: "1", dependants: "2", exemptionsA: "3" });
    expect(amounts(eic)).toMatchObject({ eicAmount: "6024", "23": "1205" });
    // Schedule ADJ's page 2 for the credit: family VAGI, the family, and 20% of the federal credit, on line 17.
    expect(amounts(eicAdj)).toEqual({ "10": "30000", "11": "3", "14": "6024", "16b": "1205", "17": "1205" });
    expect(ovals(caseInput("va-claimable-claimed.json"))).toEqual(["claimable", "noUseTax"]);
    expect(ovals(caseInput("va-self-employed.json"))).toEqual(["scheduleC", "noUseTax"]);
    // Schedule C is filed for the self-employment income said on Income, even at no profit.
    const breakEven = caseInput("va-self-employed.json");
    // Its $52,400 of profit spent on supplies too: no profit.
    breakEven.answers.p1!.businessSupplies = "55400";
    expect(new Evaluation(rules, breakEven).line("p1", "SC.31").value?.toString()).toBe("0");
    expect(ovals(breakEven)).toContain("scheduleC");
    // None of them on a return they don't apply to (use tax is due on this one).
    expect(ovals(caseInput("va-single.json"))).toEqual([]);
  });

  it("leaves Schedule ADJ's line 10 for the person when the family VAGI has more digits than its five boxes", () => {
    // va-eic-family with $20,000 of wages and $90,000 of the children's own income, which Virginia counts at a VAGI under
    // the poverty guideline: a family VAGI of $110,000, beside the Virginia earned income credit.
    const input = caseInput("va-eic-family.json");
    Object.assign(input.slips.find((slip) => slip.type === "W2")!.boxes, { "1": "20000", "3": "20000", "4": "1240", "5": "20000", "6": "290", "16": "20000" });
    input.answers.p1!.vaDependantIncome = "90000";
    expect(new Evaluation(rules, input).line("p1", "VAADJ.10").value?.toString()).toBe("110000");
    const [, adj] = virginia(input) as [FilledForm, FilledForm];
    expect(amounts(adj)).not.toHaveProperty("10");
    expect(amounts(adj)).toMatchObject({ "11": "3" });
    expect(Number(amounts(adj)["17"])).toBeGreaterThan(0);
  });

  it("prints Schedule ADJ's credit for low-income individuals on page 2, and each deduction with its code", () => {
    const [, adj] = virginia(caseInput("va-low-income-credit.json")) as [FilledForm, FilledForm];
    expect(amounts(adj)).toEqual({ "10": "15000", "11": "1", "12": "1", "13": "300", "14": "345", "16b": "69", "17": "136" });
    // va-hoh-care with a $1,000 Commonwealth Savers contribution too: the care expenses (code 101), then it (104).
    const input = caseInput("va-hoh-care.json");
    input.answers.p1!.va529 = "1000";
    const [, deductions] = virginia(input) as [FilledForm, FilledForm];
    expect(amounts(deductions)).toMatchObject({ "8a": "3000", "8b": "1000", "9": "4000" });
    expect(marks(deductions)).toMatchObject({ "8aCode": "101", "8bCode": "104" });
  });

  it("prints Virginia Schedule A when the return itemizes, with its conformity worksheet's FAGI and the limited itemized deduction worksheet", () => {
    const forms = virginia(caseInput("va-itemized-limit.json"));
    expect(forms.map((each) => each.form.id)).toEqual(["F760", "VASA"]);
    const schedule = forms[1]!;
    expect(amounts(schedule)).toEqual({
      ...{ "2": "600000", "3": "60000", "5a": "11900", "7": "11900", "8a": "30000", "8e": "30000", "10": "30000", "17": "34122", "18": "9687", "19": "24435" },
      ...{ c1: "600000", c3: "600000", c5: "600000" },
      ...{ w1: "41900", w3: "41900", w4: "33520", w5: "600000", w6: "340750", w7: "259250", w8: "7778", w9: "7778", w10: "41900", w11: "0.186" },
      ...{ w12a: "34122", w13: "11900", w14: "2213", w15: "9687" },
    });
    // Line 11 of the worksheet to three decimal places, as it asks, in a plain box.
    expect(schedule.amounts.find((each) => each.key === "w11")).toMatchObject({ decimals: 3, fixed: true });
    expect(marks(schedule)).toEqual({ names: "Robin Hale", federalStatus: "1" });
  });

  it("prints Virginia Schedule A for an itemizer whose federal AGI is negative, its line 2 as 0 and the conformity worksheet blank", () => {
    // negative-agi-medical, in Virginia, itemizing $36,000: a federal AGI of -$3,000. Schedule A's line 2 says "If
    // negative enter 0", and it has no LOSS box; Form 760's line 1 has its own.
    const input = movedToVirginia("negative-agi-medical.json");
    Object.assign(input.answers.p1!, { itemMedical: "30000", itemRealEstateTax: "6000" });
    const forms = virginia(input);
    expect(forms.map((each) => each.form.id)).toEqual(["F760", "VASA"]);
    const [f760, schedule] = forms as [FilledForm, FilledForm];
    expect(amounts(f760)).toMatchObject({ "1": "3000 loss", "10": "36000" });
    // Line 2 is 0, so blank; line 3's floor is 0 too; the conformity worksheet's FAGI is left out, as it has no sign.
    expect(amounts(schedule)).toEqual({ "1": "30000", "4": "30000", "5b": "6000", "7": "6000", "17": "36000", "19": "36000" });
  });

  it("counts Section B's 65 or older and blind in their boxes, beside line 4's age deductions, and Filing Status 3 with the spouse's name", () => {
    // va-senior-blind: born in 1956 and blind. Section B is two exemptions of $800; line 4 is the age deduction.
    const [alone] = virginia(caseInput("va-senior-blind.json"));
    expect(marks(alone!)).toMatchObject({ filingStatus: "1", exemptionsA: "1", you65: "1", youBlind: "1", exemptionsB: "2" });
    expect(marks(alone!)).not.toHaveProperty("spouse65");
    expect(amounts(alone!)).toMatchObject({ dollarsA: "930", dollarsB: "1600", ageYou: "12000", "4": "12000" });
    // va-retirees-joint: both born before 1962, filing jointly: each one's box and age deduction.
    const [joint] = virginia(caseInput("va-retirees-joint.json"));
    expect(marks(joint!)).toMatchObject({ filingStatus: "2", spouseExemption: "1", exemptionsA: "2", you65: "1", spouse65: "1", exemptionsB: "2" });
    expect(amounts(joint!)).toMatchObject({ dollarsA: "1860", dollarsB: "1600", ageYou: "12000", ageSpouse: "12000", "4": "24000" });
    // The spouse's boxes are the spouse's own: a spouse under 65 has none, and a blind spouse's is the spouse's box.
    const younger = caseInput("va-retirees-joint.json");
    younger.people.find((each) => each.id === "p2")!.birthDate = "1975-01-01";
    const [youngerSpouse] = virginia(younger);
    expect(marks(youngerSpouse!)).toMatchObject({ you65: "1", exemptionsB: "1" });
    expect(marks(youngerSpouse!)).not.toHaveProperty("spouse65");
    expect(amounts(youngerSpouse!)).toMatchObject({ dollarsB: "800" });
    const blind = caseInput("va-retirees-joint.json");
    blind.answers.p2!.isBlind = true;
    const [blindSpouse] = virginia(blind);
    expect(marks(blindSpouse!)).toMatchObject({ you65: "1", spouse65: "1", spouseBlind: "1", exemptionsB: "3" });
    expect(marks(blindSpouse!)).not.toHaveProperty("youBlind");
    expect(amounts(blindSpouse!)).toMatchObject({ dollarsB: "2400" });
    // va-separate: Filing Status 3, with the spouse's name beside it, and none of the joint return's spouse boxes (no use
    // tax is due).
    const [separate] = virginia(caseInput("va-separate.json"));
    expect(marks(separate!)).toEqual({ firstName: "Sam", lastName: "Ortiz", lastNameLetters: "ORTI", filingStatus: "3", separateSpouseName: "Ana Ortiz", exemptionsA: "1", noUseTax: "oval" });
  });

  it("prints each Virginia golden case's exemption boxes adding up to the totals beside them, and line 4 to its two age deductions", () => {
    let checked = 0;
    for (const file of readdirSync(GOLDEN).filter((name) => /^va-.*\.json$/.test(name))) {
      const input = caseInput(file);
      for (const person of new Evaluation(rules, input).result().people) {
        if (person.unhandled.length > 0) continue;
        const f760 = virginia(input, person.personId).find((each) => each.form.id === "F760");
        if (f760 === undefined) continue;
        const count = (key: string) => Number(marks(f760)[key] ?? 0);
        const amount = (key: string) => Number(amounts(f760)[key] ?? 0);
        const where = `${file} ${person.personId}`;
        // "You" is printed 1 on the form.
        expect(1 + count("spouseExemption") + count("dependants"), where).toBe(count("exemptionsA"));
        expect(count("you65") + count("spouse65") + count("youBlind") + count("spouseBlind"), where).toBe(count("exemptionsB"));
        expect([amount("dollarsA"), amount("dollarsB")], where).toEqual([930 * count("exemptionsA"), 800 * count("exemptionsB")]);
        expect(amount("ageYou") + amount("ageSpouse"), where).toBe(amount("4"));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it("writes every amount of every Virginia golden case's forms in whole dollars, the worksheet's ratio aside", () => {
    // V4 (F5): every amount Virginia's forms print is rounded before it is written; a comb refuses cents rather than
    // round them (forms.ts), so a case whose forms fill is one whose comb amounts are whole.
    let printed = 0;
    for (const file of readdirSync(GOLDEN).filter((name) => /^va-.*\.json$/.test(name))) {
      const input = caseInput(file);
      const evaluation = new Evaluation(rules, input);
      for (const person of evaluation.result().people) {
        if (person.unhandled.length > 0) continue;
        for (const form of virginia(input, person.personId)) {
          for (const amount of form.amounts) if (amount.key !== "w11") expect(amount.value.isInteger(), `${file} ${person.personId} ${form.form.id} ${amount.key}`).toBe(true);
          printed += 1;
        }
      }
    }
    expect(printed).toBeGreaterThan(60);
  });
});

describe("filing a 2026 Virginia return by hand", () => {
  const virginiaEntry = rules.states.find((state) => state.code === "VA")!;

  it("encloses each W-2 and 1099 with Virginia tax withheld, without staples, and leaves Schedule ADJ's table of the family to the person", () => {
    // Instructions, p.8: "Do not use staples"; line 19: "Enclose copies of Forms W-2, W-2G, 1099, and/or VK-1".
    for (const text of [virginiaEntry.toDo.alone, virginiaEntry.toDo.joint]) {
      expect(text.replace(/\s+/g, " ")).toContain("Enclose Copy 2 of each W-2 and 1099 that shows Virginia tax withheld, without staples.");
      expect(text).not.toMatch(/Attach/);
      expect(text.replace(/\s+/g, " ")).toContain("above its line 10");
    }
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// New York's IT-196 lines 6, 8 and 41 and California's Schedule CA (540) line 6, column C (SUG-9144, Fix D of incident
// SUG-9136; Figures SUG-9138 §D8 to §D10b): subtraction F for long-term care premiums (Worksheet 1), the STAR credit and
// other property tax credits off line 6, and the real estate tax paid to another country, which the federal return
// doesn't deduct and both states do. Each answer is asked only where it changes the return (Chengjun Yuan's conditions on
// SUG-9138's Q4). The cases are us-2026's golden cases, changed here; people and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) =>
  structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input);
const answered = (input: EngineInput, person: string, answers: Record<string, string | boolean | undefined>): EngineInput => {
  const theirs = { ...input.answers[person], ...answers };
  for (const [id, given] of Object.entries(answers)) if (given === undefined) delete theirs[id];
  return { ...input, answers: { ...input.answers, [person]: theirs as Record<string, string | boolean> } };
};
const NEW = ["itemLongTermCare", "nyPropertyTaxCredits", "foreignRealEstateTax"];
const askedOf = (input: EngineInput, person = "p1", ruleSet = rules) =>
  new Evaluation(ruleSet, input).result().people.find((each) => each.personId === person)!.questions.filter((id) => NEW.includes(id)).sort();
const refusedOf = (input: EngineInput, person = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === person)!.unhandled;
const line = (input: EngineInput, id: string, person = "p1", ruleSet = rules) => new Evaluation(ruleSet, input).line(person, id).value?.toString();
const moved = (input: EngineInput, province: string): EngineInput => ({ ...input, people: input.people.map((person) => ({ ...person, province })) });

// She is 65, with $12,000 of medical expenses ($3,000 of them long-term care premiums) and $8,500 of real estate tax.
const longTermCare = golden("ny-itemized-long-term-care");
// $9,000 of real estate tax and a $700 STAR credit; the federal standard deduction.
const star = golden("ny-itemized-star-credit");
// $6,000 of New York real estate tax and $2,500 on a cottage in Canada.
const foreign = golden("ny-itemized-foreign-real-estate-tax");
// California: $3,000 of tax on a house in Portugal, itemizing.
const california = golden("ca-itemized-foreign-real-estate-tax");

describe("New York's IT-196 and California's Schedule CA for state itemized deductions the federal return doesn't take", () => {
  it("ask each answer only where it changes the return", () => {
    expect(askedOf(longTermCare)).toEqual(["foreignRealEstateTax", "itemLongTermCare", "nyPropertyTaxCredits"]);
    expect(askedOf(star)).toEqual(["foreignRealEstateTax", "nyPropertyTaxCredits"]);
    // Medical expenses under federal Schedule A's 7.5% floor: no subtraction F to work out.
    expect(askedOf(answered(longTermCare, "p1", { itemMedical: "5000", itemLongTermCare: undefined }))).toEqual(["foreignRealEstateTax", "nyPropertyTaxCredits"]);
    // No real estate tax: no property tax credit to take off it.
    expect(askedOf(answered(star, "p1", { itemRealEstateTax: "0", itemCashGifts: "9000", nyPropertyTaxCredits: undefined }))).toEqual(["foreignRealEstateTax"]);
    // IT-196 at most $7,000, under New York's $8,000 standard deduction with neither: neither can change the return.
    expect(askedOf(answered(star, "p1", { itemRealEstateTax: "7000", nyPropertyTaxCredits: undefined }))).toEqual(["foreignRealEstateTax"]);
    expect(line(answered(star, "p1", { itemRealEstateTax: "7000", nyPropertyTaxCredits: undefined }), "IT201.34")).toBe("8000");
    // The foreign real estate tax can lift it over: then the credit is asked.
    expect(askedOf(answered(star, "p1", { itemRealEstateTax: "7000", foreignRealEstateTax: "1500", nyPropertyTaxCredits: undefined }))).toEqual([
      "foreignRealEstateTax",
      "nyPropertyTaxCredits",
    ]);
    // Over line 40's federal AGI, where Worksheet 2's rounding can leave line 42 over the sum they are tested on, both
    // are asked whatever it is.
    const high = structuredClone(answered(star, "p1", { itemRealEstateTax: "7000", nyPropertyTaxCredits: undefined }));
    for (const box of ["1", "5", "16"]) high.slips.find((slip) => slip.type === "W2")!.boxes[box] = "400000";
    expect(Number(line(high, "IT201.19"))).toBeGreaterThan(Number(line(high, "NYS.peaseFloor")));
    expect(askedOf(high)).toEqual(["foreignRealEstateTax", "nyPropertyTaxCredits"]);
    // Not itemizing: none. A return outside New York and California: none. A California return: only the foreign tax.
    expect(askedOf(answered(longTermCare, "p1", { hasItemized: false }))).toEqual([]);
    expect(askedOf(moved(longTermCare, "TX"))).toEqual([]);
    expect(askedOf(moved(longTermCare, "CA"))).toEqual(["foreignRealEstateTax"]);
    expect(askedOf(california)).toEqual(["foreignRealEstateTax"]);
  });

  it("ask a married couple filing separately, both here in New York, whatever one return's IT-196 comes to", () => {
    // Both itemize or neither does (NYS.itemizes): the spouse's $6,000 of real estate tax, under the $8,000 standard
    // deduction, is still deducted when the other's $12,000 makes them itemize, so the spouse's STAR credit is asked and
    // taken off.
    const items = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0", itemizedNotTaken: "no", foreignRealEstateTax: "0" };
    const separate = structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/ny-tuition-separate-both-here.json"), "utf8")) as { input: EngineInput }).input);
    separate.answers.p1 = { ...separate.answers.p1!, ...items, itemRealEstateTax: "12000", nyPropertyTaxCredits: "0" };
    separate.answers.p2 = { ...separate.answers.p2!, ...items, itemRealEstateTax: "6000", nyPropertyTaxCredits: "700" };
    expect(line(separate, "NYS.itemizedAtMost", "p2")).toBe("6000");
    expect(askedOf(separate, "p2")).toEqual(["foreignRealEstateTax", "nyPropertyTaxCredits"]);
    expect(line(separate, "IT196.6", "p2")).toBe("5300");
  });

  it("add subtraction F after Worksheet 2's ratio over line 40's federal AGI, unscaled", () => {
    // $400,000 of federal AGI: Worksheet 2 takes .0529 of subtraction A's $20,000 off it ($18,942), and F, .25 of
    // Schedule A line 4's $10,000, is added whole: $21,442, not $21,310 with F scaled too.
    const high = structuredClone(answered(longTermCare, "p1", { itemMedical: "40000", itemLongTermCare: "10000" }));
    const wages = high.slips.find((slip) => slip.type === "W2")!.boxes;
    Object.assign(wages, { "1": "400000", "16": "400000", "17": "20000" });
    expect(line(high, "NYS.subtractionRatio")).toBe("0.0529");
    expect(line(high, "NYS.ltcAdjustment")).toBe("2500");
    expect(line(high, "IT196.41")).toBe("21442");
  });

  it("round Worksheet 1's ratio to the fourth decimal place before multiplying by Schedule A line 4", () => {
    // $30,000 of medical expenses, $4,900 of them premiums: .163333 rounds to .1633, times line 4's $24,000 is $3,919.20.
    const input = answered(longTermCare, "p1", { itemMedical: "30000", itemLongTermCare: "4900" });
    expect(line(input, "SA.4")).toBe("24000");
    expect(line(input, "NYS.ltcRatio")).toBe("0.1633");
    expect(line(input, "NYS.ltcAdjustment")).toBe("3919");
    // Subtraction A, the $4,000 of New York income tax withheld, and F.
    expect(line(input, "IT196.41")).toBe("7919");
  });

  it("name Form IT-249's long-term care insurance credit, which Taxi doesn't prepare, where premiums are taken off", () => {
    const named = (input: EngineInput) => formsToAdd(rules, new Evaluation(rules, input), "p1").filter((each) => each.form.startsWith("Form IT-249"));
    expect(named(longTermCare)).toEqual([
      {
        form: "Form IT-249, Claim for Long-Term Care Insurance Credit, with Form IT-201-ATT",
        why: "because you paid long-term care insurance premiums: New York gives a credit of 20% of the premiums for a qualified policy, up to $1,500, when your New York AGI is under $250,000 (Form IT-249, with Form IT-201-ATT and line 42 of Form IT-201), which this app doesn't prepare. To claim it, get the form at tax.ny.gov, fill it in and attach it with Form IT-201-ATT, add the credit on line 42 of Form IT-201, and work out the lines after it again, down to your refund or the amount you owe, before you sign",
      },
    ]);
    expect(named(answered(longTermCare, "p1", { itemLongTermCare: "0" }))).toEqual([]);
    // $1 of premiums in $30,000 of medical expenses: Worksheet 1's ratio rounds to 0, but the credit is still named.
    const oneDollar = answered(longTermCare, "p1", { itemMedical: "30000", itemLongTermCare: "1" });
    expect(line(oneDollar, "NYS.ltcRatio")).toBe("0");
    expect(named(oneDollar)).toHaveLength(1);
    expect(named(star)).toEqual([]);
    // On a joint return, once, on the return of the person preparing.
    expect(named(jointLongTermCare())).toHaveLength(1);
    expect(formsToAdd(rules, new Evaluation(rules, jointLongTermCare()), "p2").filter((each) => each.form.startsWith("Form IT-249"))).toEqual([]);
  });

  it("refuse long-term care premiums over the medical expenses they are part of, for each spouse", () => {
    expect(refusedOf(answered(longTermCare, "p1", { itemLongTermCare: "12000.01" }))).toEqual([
      "Your premiums for long-term care insurance are more than your medical and dental expenses: they are a part of them. Check the amount on Deductions",
    ]);
    expect(refusedOf(answered(longTermCare, "p1", { itemLongTermCare: "12000" }))).toEqual([]);
    // The federal return stays complete.
    expect(new Evaluation(rules, answered(longTermCare, "p1", { itemLongTermCare: "12000.01" })).line("p1", "F1040.24").status).toBe("complete");
    const joint = jointLongTermCare();
    expect(refusedOf(answered(joint, "p2", { itemLongTermCare: "2000.01" }))).toEqual([
      "Your spouse's premiums for long-term care insurance are more than your spouse's medical and dental expenses: they are a part of them. Check the amount on Deductions",
    ]);
  });

  it("add both spouses' answers on a joint return, and floor line 6 at 0", () => {
    const joint = jointLongTermCare();
    expect(askedOf(joint, "p1")).toEqual(["foreignRealEstateTax", "itemLongTermCare", "nyPropertyTaxCredits"]);
    // He has medical expenses of his own and no real estate tax, but received the STAR credit on their home: he is asked
    // both, as line 6 takes the credits off the real estate taxes of the two of them.
    expect(askedOf(joint, "p2")).toEqual(["foreignRealEstateTax", "itemLongTermCare", "nyPropertyTaxCredits"]);
    const evaluation = new Evaluation(rules, joint);
    // $3,000 and $1,000 of premiums in $14,000 of medical expenses: .2857 of line 4.
    expect(evaluation.line("p1", "NYS.ltcRatio").value?.toString()).toBe("0.2857");
    expect(evaluation.line("p1", "IT196.8").value?.toString()).toBe("3000");
    expect(evaluation.line("p1", "IT196.6").value?.toString()).toBe("8000");
    // A credit over the real estate taxes: line 6 is 0, not less.
    expect(line(answered(star, "p1", { nyPropertyTaxCredits: "9500" }), "IT196.6")).toBe("0");
  });

  it("ask a joint return's mortgage questions of the person preparing only, as before, when the spouse itemizes too", () => {
    // Her mortgage's Form 1098, with its answers on her side only: his side works out whether the credits and premiums
    // can change the return from the one joint return, not from mortgage answers he is never asked.
    const joint = jointLongTermCare();
    joint.slips.push({ id: "p1-m1098-0", person: "p1", type: "F1098", issuer: "Example Home Lender", boxes: { "1": "12000", "2": "250000" } });
    joint.answers.p1 = { ...joint.answers.p1!, mortgageQualifies: "yes", mortgageSharedBorrower: "no", mortgageOverValue: "no" };
    const result = new Evaluation(rules, joint).result();
    const his = result.people.find((each) => each.personId === "p2")!;
    expect(his.questions.filter((id) => id.startsWith("mortgage"))).toEqual([]);
    expect(his.missing).toEqual([]);
    expect(askedOf(joint, "p2")).toEqual(["foreignRealEstateTax", "itemLongTermCare", "nyPropertyTaxCredits"]);
    // His $500 STAR credit off their $8,500, and his premiums in subtraction F.
    expect(line(joint, "IT196.6")).toBe("8000");
    expect(line(joint, "NYS.ltcPremiums")).toBe("4000");
    expect(new Evaluation(rules, joint).line("p1", "IT201.38").status).toBe("complete");
  });

  it("put the foreign real estate tax on IT-196 line 8 and Schedule CA line 6, column C, and back on Schedule P line 3, never on federal Schedule A", () => {
    expect(line(foreign, "IT196.8")).toBe("2500");
    expect(line(foreign, "SA.5b")).toBe("6000");
    expect(line(foreign, "SA.17")).toBe(line(answered(foreign, "p1", { foreignRealEstateTax: "0" }), "SA.17"));
    expect(line(california, "SCA.6C")).toBe("3000");
    expect(line(california, "SCA.17C")).toBe("3000");
    expect(line(california, "SP.3")).toBe("11000");
    expect(line(answered(california, "p1", { foreignRealEstateTax: "0" }), "SP.3")).toBe("8000");
    // Not itemizing in California (no mortgage, $200 of taxes): Schedule P line 3 takes nothing.
    const small = answered(california, "p1", { itemRealEstateTax: "100", itemCashGifts: "0", foreignRealEstateTax: "100" });
    const standard = { ...small, slips: small.slips.filter((slip) => slip.type !== "F1098") };
    expect(line(standard, "CAL.itemizes")).toBe("0");
    expect(line(standard, "SP.3")).toBe("0");
  });

  it("are the 2025 return's too, in the rules 2026 shares with it", () => {
    const rules2025 = rulesFor("us", 2025)!;
    const in2025 = (input: EngineInput): EngineInput => {
      const year = { ...input, year: 2025, people: input.people.map((person) => ({ ...person, birthDate: `${Number(person.birthDate.slice(0, 4)) - 1}${person.birthDate.slice(4)}` })) };
      for (const answers of Object.values(year.answers)) {
        if ("livedInStateAllYear" in answers) answers.livedInNewYorkAllYear = answers.livedInStateAllYear!;
      }
      return year;
    };
    expect(line(in2025(foreign), "IT196.8", "p1", rules2025)).toBe("2500");
    expect(line(in2025(star), "IT196.6", "p1", rules2025)).toBe("8300");
    expect(line(in2025(longTermCare), "NYS.ltcAdjustment", "p1", rules2025)).toBe("1500");
    expect(line(in2025(california), "SCA.6C", "p1", rules2025)).toBe("3000");
    expect(askedOf(in2025(moved(longTermCare, "TX")), "p1", rules2025)).toEqual([]);
  });
});

/** ny-itemized-long-term-care, married filing jointly: her $12,000 of medical expenses with $3,000 of premiums and his
 * $2,000 with $1,000, her $8,500 of real estate tax and $3,000 of his on a house abroad, and his $500 STAR credit. */
function jointLongTermCare(): EngineInput {
  const input = structuredClone(longTermCare);
  const self = input.people[0]!;
  input.people.push({ ...self, id: "p2", name: "Abe Cole", role: "spouse", birthDate: "1960-04-02" });
  input.family = { ...input.family, maritalStatus: "married", filingStatus: "joint" } as EngineInput["family"];
  const own = input.answers.p1!;
  input.answers.p2 = { ...own, itemMedical: "2000", itemLongTermCare: "1000", itemRealEstateTax: "0", itemStateTax: "0", foreignRealEstateTax: "3000", nyPropertyTaxCredits: "500" };
  input.answers.p1 = { ...own, itemRealEstateTax: "8500", nyPropertyTaxCredits: "0" };
  return input;
}

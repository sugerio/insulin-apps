import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, formAmount, formNumber, personalFacts, splitName, type AmountStyle } from "../../src/app/shared/engine/forms.ts";
import { formatDate, loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { PROVINCE_NAMES, type Province } from "../../src/app/shared/people.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { goldenCase, goldenNames } from "../support/golden.ts";

// The CRA forms a return is printed on (rules/ca/2025/forms.yaml): which forms each golden case's returns get,
// every amount written on them against the case's expected lines, the bracket tables against the tax lines, and
// the other kinds of field (Step 1's name and dates, ticks, counts).

const rules = rulesFor("ca", 2025)!;
// How the agencies ask for amounts: the CRA's, the IRS's and California's brackets, Revenu Québec's minus sign, and New
// York's minus sign with no commas.
const BRACKETS: AmountStyle = { negative: "brackets", separators: true };
const MINUS: AmountStyle = { negative: "minus", separators: true };
const NEW_YORK: AmountStyle = { negative: "minus", separators: false };

interface Golden {
  input: { people: { id: string }[] };
  expected: Record<string, Record<string, string>>;
}
const golden = (name: string) => goldenCase(`ca-2025/${name}`) as Golden;

/** Every row of the profile's forms that holds one of its expected lines as it is: blank when zero, else that amount. */
function checkForms(name: string, forms: readonly string[]) {
  const example = golden(name);
  const evaluation = new Evaluation(rules, example.input);
  for (const [personId, expected] of Object.entries(example.expected)) {
    const filled = fillForms(rules, evaluation, personId, personalFacts(evaluation.input, personId));
    expect(filled.map((each) => each.form.id)).toEqual(forms);
    let checked = 0;
    for (const { form, amounts } of filled) {
      for (const field of form.fields) {
        if (field.kind !== "amount") continue;
        const line = /^line\.([A-Z0-9]+\.[A-Za-z0-9_]+)$/.exec(field.text)?.[1];
        if (!line || !(line in expected) || field.when) continue;
        const written = amounts.find((amount) => amount.key === field.key)?.value.toString() ?? "0";
        expect(written, `${form.id} row ${field.key} (${line})`).toBe(Dec.from(expected[line]!).roundTo(2, "HALF_UP").toString());
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(30);
  }
}

describe("2025 forms", () => {
  // Each case's forms, per person, in the order they print: the T1, the schedules and forms the return uses, then
  // the provincial ones. A schedule is printed only when its key line isn't zero.
  for (const [name, ...people] of [
    ["on-couple-kids", "T1,S2,S5,ON428", "T1,S11,ON428"],
    ["bc-employee", "T1,S9,BC428,BC479"],
    ["ab-couple", "T1,S5,AB428", "T1,AB428"],
    ["pensioner-on", "T1,ON428"],
    ["oas-clawback-bc", "T1,S3,BC428"],
    ["capital-gains-on", "T1,S3,ON428"],
    ["caregiver-family-bc", "T1,S2,S5,S12,BC428,BCS2,BC479", "T1,BC428"],
    ["young-family-on", "T1,T776,T777,T2209,T2036,ON428,ON479", "T1,T778,ON428,ON479"],
    ["consultant-ab", "T1,S8,T2125,T1M,T2209,T2036,AB428"],
    ["shop-owner-bc", "T1,S3,S8,T2125,T2209,T2036,BC428"],
    ["sales-rep-on", "T1,S8,T2125,ON428"],
    ["low-income-worker-ab", "T1,S5,S11,AB428"],
    ["cross-province-couple", "T1,S2,ON428,ONS2", "T1,BC428"],
    ["ab-senior-couple", "T1,S2,S5,AB428,ABS2", "T1,AB428"],
    ["mb-high-earner-couple", "T1,S2,S5,S9,T2209,T2036,MB428,MBS2", "T1,S11,MB428,MBS11"],
    ["mb-single-parent-student", "T1,S5,S6,S11,MB428,MBS11,MB479"],
    ["sk-senior-couple", "T1,S2,S9,SK428,SKS2", "T1,SK428"],
    ["nb-senior-couple", "T1,S2,S5,S9,T2036,NB428,NBS2,NBS12", "T1,NB428,NBS12"],
    ["nb-young-couple", "T1,S2,S5,S6,NB428,NBS2", "T1,S11,NB428,NBS11"],
    ["nb-single-parent", "T1,S5,S6,S9,S11,T778,NB428,NBS11"],
    ["nl-senior-couple", "T1,S2,S5,S9,T2209,T2036,NL428,NLS2", "T1,NL428"],
    ["nl-single-parent", "T1,S5,S6,S11,NL428,NLS11"],
    ["ns-senior-couple", "T1,S2,S5,S9,T2209,T2036,NS428,NSS2", "T1,NS428"],
    ["ns-young-family", "T1,S2,S5,S11,NS428,NSS2,NSS11,NS479", "T1,S11,NS428,NSS11"],
    ["pe-senior-couple", "T1,S2,S5,S9,S11,T2209,T2036,PE428,PES2,PES11", "T1,S11,PE428,PES11"],
    ["pe-single-parent", "T1,S5,S6,S9,PE428"],
    ["yt-senior-couple", "T1,S2,S5,S9,YT428,YTS2", "T1,YT428"],
    ["yt-single-parent", "T1,S5,S6,S9,S11,YT428,YTS11,YT479"],
    ["nt-senior-couple", "T1,S2,S5,S9,NT428,NTS2,NT479", "T1,S2,NT428,NTS2,NT479"],
    ["nt-student-couple", "T1,S2,S5,T2209,T2036,NT428,NTS2,NT479", "T1,S11,NT428,NTS11,NT479"],
    ["nu-young-family", "T1,S2,S5,T2209,T2036,NU428,NUS2,NU479", "T1,S11,NU428,NUS11,NU479"],
    ["nu-single-parent", "T1,S5,S9,S11,NU428,NUS11,NU479"],
    // A resident of Quebec: the T1 for residents of Quebec and its federal forms, then the TP-1 and its schedules.
    ["couple-kids-qc", "T1QC,T777,TP1,QCK,QCU", "T1QC,T778,TP1,QCC,QCK,QCU"],
    ["high-income-couple-qc", "T1QC,S9,TP1,QCK,QCU", "T1QC,S3,S11,TP1,QCG,QCK,QCT,QCU"],
    ["one-earner-couple-student-qc", "T1QC,S2,S5,TP1,QCP,QCU", "T1QC,TP1"],
    ["self-employed-qc", "T1QC,T2125,TP1,QCF,QCK,QCL,QCR,QCU"],
    ["senior-couple-qc", "T1QC,TP1,QCB,QCF,QCJ,QCK,QCQ", "T1QC,TP1,QCF,QCK"],
    ["single-employee-qc", "T1QC,S9,TP1,QCU"],
    ["single-parent-low-income-qc", "T1QC,S5,T778,TP1,QCB,QCC,QCP,QCU"],
    ["oas-recovery-qc", "T1QC,TP1,QCF,QCK"],
    ["ei-repaid-qc", "T1QC,TP1,QCK,QCU"],
  ] as const) {
    it(`${name}: its forms hold the case's expected lines`, () => {
      const example = golden(name);
      const evaluation = new Evaluation(rules, example.input);
      example.input.people.forEach((person, index) => {
        const personId = person.id;
        const expected = example.expected[personId]!;
        const filled = fillForms(rules, evaluation, personId, personalFacts(evaluation.input, personId));
        expect(filled.map((each) => each.form.id).join(","), name).toBe(people[index]);
        let checked = 0;
        let quebec = 0;
        for (const { form, amounts } of filled) {
          for (const field of form.fields) {
            // A row that holds a line as it is: blank when the expected line is zero (or the row's condition is no),
            // else that amount.
            if (field.kind !== "amount") continue;
            const line = /^line\.([A-Z0-9]+\.[A-Za-z0-9_]+)$/.exec(field.text)?.[1];
            if (!line || !(line in expected)) continue;
            const shown = !field.when || evaluation.evaluate(personId, field.when.formula).value === true;
            const value = Dec.from(expected[line]!).roundTo(2, "HALF_UP").toString();
            const written = amounts.find((amount) => amount.key === field.key)?.value.toString() ?? "0";
            expect(written, `${form.id} row ${field.key} (${line})`).toBe(shown ? value : "0");
            checked += 1;
            if (form.url.includes("revenuquebec.ca")) quebec += 1;
          }
        }
        expect(checked).toBeGreaterThan(30);
        if (name.endsWith("-qc")) expect(quebec, "rows of the TP-1 and its schedules").toBeGreaterThan(5);
      });
    });
  }

  it("numbers the T1 for residents of Quebec's rows as 5005-R prints them", () => {
    const example = golden("qc-fed-ei-ppip-overpayment");
    const evaluation = new Evaluation(rules, example.input);
    const [t1qc] = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1"));
    const row = (key: string) => t1qc!.amounts.find((amount) => amount.key === key)?.value.toString();
    // PPIP premiums paid (31205), the refundable Quebec abatement (44000), EI and net EI overpayment (45000, 45100).
    expect([row("91"), row("156"), row("157"), row("159"), row("171")]).toEqual(["484.12", "2575.56", "580.33", "580.33", "18655.89"]);
    // $108,926 is in the second federal bracket: the table is one row lower than on 5006-R.
    expect(t1qc!.amounts.filter((amount) => amount.key.includes("@")).map((amount) => [amount.key, amount.value.toString()])).toEqual([
      ["71@1", "108926"],
      ["73@1", "51551"],
      ["75@1", "10567.96"],
      ["77@1", "18887.34"],
    ]);
  });

  it("fills the TP-1's information about you and your spouse, and keys a decimal line by its number", () => {
    const gerard = marksOf("senior-couple-qc", 0, "TP1");
    expect(gerard.marks).toEqual({
      lastName: "Bouchard",
      firstName: "Gérard",
      birthDate: "19510211",
      spouseYes: "X",
      foreignPropertyNo: "X",
      spouseLastName: "Bouchard",
      spouseFirstName: "Lise",
      spouseBirthDate: "19540730",
    });
    // Line 51: the spouse's net income, from line 275 of their TP-1.
    expect(gerard.amounts["51"]).toBe("33600");
    // Line 377.1 (TP1.377_1) and line 432, carried to page 5 (p5:432).
    expect([gerard.amounts["377.1"], gerard.amounts["p5:432"]]).toEqual(["3848.58", "1695.42"]);
    const single = marksOf("single-employee-qc", 0, "TP1");
    expect(single.marks).toMatchObject({ spouseNo: "X" });
    expect(Object.keys(single.marks).filter((key) => key.startsWith("spouse") && key !== "spouseNo")).toEqual([]);
    expect(single.amounts["51"]).toBeUndefined();
    // The exemption code instead of Schedule K, as a whole number.
    expect(single.marks["449"]).toBe("14");
    // The OAS repaid on the federal return, on line 250 with its code (point 3) in box 249; none without a repayment.
    const repaid = marksOf("oas-recovery-qc", 0, "TP1");
    expect([repaid.amounts["250"], repaid.marks["249"]]).toEqual(["2181.9", "3"]);
    expect([single.amounts["250"], single.marks["249"]]).toEqual([undefined, undefined]);
    // Nobody outside Quebec gets a Revenu Québec form.
    expect(marksOf("on-couple-kids", 0, "TP1")).toEqual({ marks: {}, amounts: {} });
  });

  it("fills the column of the bracket the taxable income falls in, ending at the tax line", () => {
    const example = golden("on-couple-kids");
    const evaluation = new Evaluation(rules, example.input);
    const person = example.input.people[0]!.id;
    const filled = fillForms(rules, evaluation, person, personalFacts(evaluation.input, person));
    const [t1, on428] = ["T1", "ON428"].map((id) => filled.find((each) => each.form.id === id));
    // $88,926 is in the second federal bracket ($57,375 to $114,750): 31,551 over, at 20.5% = 6,467.96, + 8,319.38.
    expect(t1!.amounts.filter((amount) => amount.key.includes("@")).map((amount) => [amount.key, amount.value.toString()])).toEqual([
      ["70@1", "88926"],
      ["72@1", "31551"],
      ["74@1", "6467.96"],
      ["76@1", "14787.34"],
    ]);
    expect(evaluation.line(person, "T1.40400").value!.toString()).toBe("14787.34");
    expect(on428!.amounts.find((amount) => amount.key === "8@1")!.value.toString()).toBe(evaluation.line(person, "ON428.8").value!.toString());
  });

  const marksOf = (name: string | Golden["input"], index: number, form: string) => {
    const input = typeof name === "string" ? golden(name).input : name;
    const evaluation = new Evaluation(rules, input);
    const personId = input.people[index]!.id;
    const facts = personalFacts(evaluation.input, personId, { provinceName: (code) => PROVINCE_NAMES[code as Province] });
    const filled = fillForms(rules, evaluation, personId, facts).find((each) => each.form.id === form);
    return {
      marks: Object.fromEntries((filled?.marks ?? []).map((mark) => [mark.key, mark.kind === "tick" ? "X" : mark.text])),
      amounts: Object.fromEntries((filled?.amounts ?? []).map((amount) => [amount.key, amount.value.toString()])),
    };
  };

  it("fills Step 1 of the T1: the name split at its last space, the birth date in its boxes, the ticks, the spouse", () => {
    const alex = marksOf("on-couple-kids", 0, "T1");
    expect(alex.marks).toEqual({
      firstName: "Alex",
      lastName: "Martin",
      birthDate: "19840615",
      married: "X",
      province: "Ontario",
      spouseFirstName: "Sam",
      foreignPropertyNo: "X",
    });
    // Sam's net income, read from Sam's return.
    expect(alex.amounts.spouseNetIncome).toBe("8945");
    expect(marksOf("nb-single-parent", 0, "T1").marks).toMatchObject({ single: "X", province: "New Brunswick" });
    expect(marksOf("nb-single-parent", 0, "T1").amounts.spouseNetIncome).toBeUndefined();
  });

  it("writes the spouse's net income even when it is zero, and ticks only what the person answered", () => {
    const input = structuredClone(golden("single-employee-on").input) as Golden["input"] & {
      family: { maritalStatus: string };
      answers: Record<string, Record<string, string | boolean>>;
    };
    const personId = input.people[0]!.id;
    input.family.maritalStatus = "common_law";
    input.answers[personId] = { ...input.answers[personId], spouseNetIncome: "0" };
    delete input.answers[personId]!.hasForeignProperty;
    const t1 = marksOf(input, 0, "T1");
    expect(t1.amounts.spouseNetIncome).toBe("0");
    expect(t1.marks.commonLaw).toBe("X");
    // Their spouse isn't in the profile, so their first name stays blank; foreign property wasn't answered.
    expect(t1.marks.spouseFirstName).toBeUndefined();
    expect(t1.marks.foreignPropertyNo).toBeUndefined();
  });

  it("fills a schedule of each kind: amounts and counts (Schedule 11, T778) and ticks (Schedule 3)", () => {
    // Robin's tuition: 4 months part time (T2202 box 24), and one child aged 7 to 16 for child care.
    expect(marksOf("nb-single-parent", 0, "S11").marks).toEqual({ "32010": "4" });
    expect(marksOf("nb-single-parent", 0, "T778").marks).toEqual({ "3@1": "1" });
    const s11 = marksOf("student-on", 0, "S11");
    expect(s11.marks).toEqual({ "32020": "8" });
    expect(s11.amounts["1"]).toBe("9800");
    // A home sold, designated a principal residence for every year: Schedule 3 is ticked, with no gain.
    const input = structuredClone(golden("single-employee-on").input) as Golden["input"] & { answers: Record<string, Record<string, string | boolean>> };
    const personId = input.people[0]!.id;
    input.answers[personId] = {
      ...input.answers[personId],
      soldProperty: true,
      propertyUse: "principal_residence",
      propertyProceeds: "500000",
      propertyCost: "300000",
      propertyOutlays: "20000",
    };
    expect(marksOf(input, 0, "S3").marks).toEqual({ flippedNo: "X", principalResidenceAllYears: "X" });
    expect(marksOf(input, 0, "T2091").amounts).toEqual({ "9954": "500000" });
  });

  it("writes Schedule P's line 74 at a child's rate only with a designated dependent child, and Schedule D's note its status condition (SUG-11606)", () => {
    type Answered = Golden["input"] & { answers: Record<string, Record<string, string | boolean>> };
    const undesignated = (name: string) => {
      const input = structuredClone(golden(name).input) as Answered;
      input.answers.p1!.qcWorkPremiumChild = false;
      return input;
    };
    // A couple: section 1's line 74, never section 2's p2:74. Their child of 19, a full-time student with an RL-8, is
    // designated on line 50, so 25%, though no child is under 18.
    const couple = marksOf("one-earner-couple-student-qc", 0, "QCP").amounts;
    expect([couple["74"], couple["p2:74"]]).toEqual(["25", undefined]);
    // A single parent: section 2's p2:74 (30%), never section 1's line 74; 11.6% with the child of 4 not designated.
    const single = marksOf("single-parent-low-income-qc", 0, "QCP").amounts;
    expect([single["p2:74"], single["74"]]).toEqual(["30", undefined]);
    expect(marksOf(undesignated("single-parent-low-income-qc"), 0, "QCP").amounts["p2:74"]).toBe("11.6");
    // Schedule D is added to every Quebec return, with the solidarity tax credit's status condition, not a promise of it
    // (and then what to tick on its line 12, SUG-11579).
    const input = golden("single-employee-qc").input;
    const scheduleD = formsToAdd(rules, new Evaluation(rules, input), "p1").find((each) => each.form === "Schedule D, Solidarity Tax Credit (Revenu Québec)");
    expect(scheduleD?.why.split(". On line 12")[0]).toBe(
      "with your TP-1, so Revenu Québec can work out whether you get the solidarity tax credit, and how much. Among its requirements (Schedule D, page 2): on December 31, 2025, you or your spouse (as Schedule D defines it) was a Canadian citizen, a permanent resident or a protected person within the meaning of the Immigration and Refugee Protection Act, or a temporary resident or the holder of a temporary resident permit under that Act who had been living in Canada for the last 18 months",
    );
    const ontario = golden("single-employee-on").input;
    expect(formsToAdd(rules, new Evaluation(rules, ontario), "p1").map((each) => each.form)).not.toContain("Schedule D, Solidarity Tax Credit (Revenu Québec)");
  });

  it("splits a name at its last space, and names the province as the caller says", () => {
    expect(splitName("  Mary Ann   Lee ")).toEqual({ first: "Mary Ann", last: "Lee" });
    expect(splitName("Cher")).toEqual({ first: "Cher", last: "" });
    const input = golden("bc-employee").input as unknown as Parameters<typeof personalFacts>[0];
    const facts = personalFacts(input, input.people[0]!.id, { spouseName: "Jordan Lee", provinceName: (code) => PROVINCE_NAMES[code as Province] });
    expect(facts.province).toBe("British Columbia");
    expect(facts.spouseFirstName).toBe("Jordan");
    // Without a namer, the engine (which knows no country) writes the code.
    expect(personalFacts(input, input.people[0]!.id).province).toBe("BC");
  });

  it("writes amounts as on a paper form: separators, cents, and a negative one in brackets", () => {
    expect(formAmount(Dec.from("1234567.5"))).toEqual({ dollars: "1,234,567", cents: "50" });
    expect(formAmount(Dec.from("12"))).toEqual({ dollars: "12", cents: "00" });
    expect(formAmount(Dec.from("-3472.91"))).toEqual({ dollars: "(3,472", cents: "91)" });
    // Revenu Québec's forms ask for a minus sign; their French versions separate the thousands with a space.
    expect(formAmount(Dec.from("-3572.36"), MINUS)).toEqual({ dollars: "-3,572", cents: "36" });
    expect(formAmount(Dec.from("-1234567.5"), MINUS, "fr")).toEqual({ dollars: "-1 234 567", cents: "50" });
  });

  it("writes New York's amounts with a minus sign and no commas", () => {
    // IT-201-I: "place a minus sign immediately to the left of the loss amount", "Do not write in dollar signs or commas".
    expect(formAmount(Dec.from("-3000"), NEW_YORK)).toEqual({ dollars: "-3000", cents: "00" });
    expect(formAmount(Dec.from("41250"), NEW_YORK)).toEqual({ dollars: "41250", cents: "00" });
    expect(formAmount(Dec.from("-1234567.5"), NEW_YORK)).toEqual({ dollars: "-1234567", cents: "50" });
    expect(formNumber(Dec.from("-3000"), NEW_YORK)).toBe("-3000");
    expect(formNumber(Dec.from("41250"), NEW_YORK)).toBe("41250");
  });

  it("closes the brackets of an amount written in one piece, and writes no sign on one that rounds to zero", () => {
    // A whole amount on a whole-dollar form (California's 540, line 15: "enter the result in parentheses").
    expect(formNumber(Dec.from("-3000"))).toBe("(3,000)");
    expect(formNumber(Dec.from("41250"))).toBe("41,250");
    expect(formNumber(Dec.from("-3000"), MINUS)).toBe("-3,000");
    // A ratio keeps the decimals it was worked out to.
    expect(formNumber(Dec.from("0.4286"))).toBe("0.4286");
    expect(formNumber(Dec.from("-0.4286"))).toBe("(0.4286)");
    expect(formNumber(Dec.from("-1234.5"), MINUS, "fr")).toBe("-1 234,5");
    // A ratio its form asks to a number of places is written with all of them, zeros included (IT-270, line 5: "as a
    // decimal rounded to the fourth decimal place").
    expect(formNumber(Dec.from("0.6686"), NEW_YORK, "en", 4)).toBe("0.6686");
    expect(formNumber(Dec.from("0.67"), NEW_YORK, "en", 4)).toBe("0.6700");
    expect(formNumber(Dec.ONE, NEW_YORK, "en", 4)).toBe("1.0000");
    expect(formNumber(Dec.from("-0.5"), MINUS, "fr", 4)).toBe("-0,5000");
    expect(formNumber(Dec.from("-0.5"), BRACKETS, "en", 4)).toBe("(0.5000)");
    for (const style of [BRACKETS, MINUS, NEW_YORK]) {
      expect(formAmount(Dec.from("-0.004"), style)).toEqual({ dollars: "0", cents: "00" });
      expect(formNumber(Dec.ZERO, style)).toBe("0");
    }
  });

  it("prints Revenu Québec's forms on their French versions in French, with the same rows, and the CRA's in English", () => {
    const example = golden("senior-couple-qc");
    const evaluation = new Evaluation(rules, example.input);
    const facts = personalFacts(evaluation.input, "p1");
    const english = fillForms(rules, evaluation, "p1", facts);
    const french = fillForms(rules, evaluation, "p1", facts, "fr");
    expect(french.map((each) => each.form.id)).toEqual(english.map((each) => each.form.id));
    for (const [index, filled] of french.entries()) {
      const spec = rules.forms.get(filled.form.id)!;
      expect(filled.language).toBe(spec.french ? "fr" : "en");
      expect(filled.form.url).toBe(spec.french?.url ?? spec.url);
      // The same rows and marks, each at the version's own place.
      expect(filled.amounts.map((amount) => [amount.key, amount.value.toString()])).toEqual(english[index]!.amounts.map((amount) => [amount.key, amount.value.toString()]));
      expect(filled.marks.map((mark) => mark.key)).toEqual(english[index]!.marks.map((mark) => mark.key));
    }
    expect(french.find((each) => each.form.id === "TP1")!.form.title).toBe("TP-1 Déclaration de revenus (Revenu Québec)");
    // Every Revenu Québec form has a French version; no CRA form has one.
    for (const form of rules.forms.values()) expect(form.french !== undefined, form.id).toBe(form.url.includes("revenuquebec.ca"));
  });

  /** Every golden case's returns, with their forms. */
  const everyReturn = () =>
    goldenNames("ca-2025")
      .map((name) => `${name}.json`)
      .flatMap((file) => {
        const input = golden(file.replace(/\.json$/, "")).input as { people: { id: string; province: string }[] };
        const evaluation = new Evaluation(rules, input);
        return input.people.map((person) => ({
          label: `${file} ${person.id}`,
          person,
          evaluation,
          filled: fillForms(rules, evaluation, person.id, personalFacts(evaluation.input, person.id)),
        }));
      });

  it("prints Schedule 6 (5000-S6) only outside Quebec, Alberta and Nunavut, which have their own", () => {
    let checked = 0;
    for (const { label, person, evaluation, filled } of everyReturn()) {
      if (!evaluation.line(person.id, "T1.45300").value?.isPositive()) continue;
      expect(filled.some((each) => each.form.id === "S6"), label).toBe(!["QC", "AB", "NU"].includes(person.province));
      checked += 1;
    }
    expect(checked).toBeGreaterThan(5);
  }, 60_000);

  it("prints Schedule 6 for advance payments on an RC210 slip, with no benefit, down to its Step 4", () => {
    // $59,435 of net income gets no Canada workers benefit, but $400 of it was paid in advance: Step 4 shows the
    // advance, and line 49 (line 41500) stays 0, since it can't be more than the benefit.
    const input = structuredClone(golden("single-employee-on").input) as Golden["input"] & { slips: object[] };
    input.slips.push({ id: "rc", person: input.people[0]!.id, type: "RC210", issuer: "Canada Revenue Agency", boxes: { 10: "400" } });
    const { amounts } = marksOf(input, 0, "S6");
    expect(amounts).toMatchObject({ "44": "400", "46": "400", "48": "400" });
    expect([amounts["43"], amounts["49"]]).toEqual([undefined, undefined]);
  });

  it("prints a part-year resident's Schedule 5 with the prorated amounts, and Schedule 2's whole transfer", () => {
    // In Canada for the last 100 days of 2025 (the 90% rule not met), with a spouse 67 and resident all year who had
    // $800 of income, all of it on those days.
    const input = {
      year: 2025,
      people: [
        { id: "p1", name: "Alex Moreau", role: "self", birthDate: "1985-04-02", province: "ON", residentAllYear: false },
        { id: "p2", name: "Robin Moreau", role: "spouse", birthDate: "1958-05-01", province: "ON", residentAllYear: true },
      ],
      family: { maritalStatus: "married", dependants: [] },
      answers: { p1: { daysResident: "100", nonResidentIncome: "60000", nonResidentCanadianIncome: "0", spouseIncomeWhileResident: "800" }, p2: {} },
      slips: [
        { id: "s1", person: "p1", type: "T4", issuer: "Maple Corp", boxes: { 14: "100000", 22: "20000" } },
        { id: "s2", person: "p2", type: "T4", issuer: "Birch Books", boxes: { 14: "800" } },
      ],
    };
    const rows = (form: string) => marksOf(input as unknown as Golden["input"], 0, form).amounts;
    // Line 1 is line 30000 (100/365 × $16,129), less their net income: line 30300.
    expect(rows("S5")).toMatchObject({ "1": "4418.9", "3": "4418.9", "4": "800", "5": "3618.9" });
    // Their unused age amount comes over whole on Schedule 2 (line 13), and 100/365 of it on line 32600 (row 105).
    expect(rows("S2")["13"]).toBe("9028");
    expect(rows("T1")["105"]).toBe("2473.42");
  });

  // Here for the last 100 days, married to a spouse whose return isn't prepared here: $800 after arriving, and `year`
  // for all of 2025.
  const newcomer = (year: string, more: Record<string, string | boolean> = {}) =>
    ({
      year: 2025,
      people: [{ id: "p1", name: "Alex Moreau", role: "self", birthDate: "1985-04-02", province: "ON", residentAllYear: false }],
      family: { maritalStatus: "married", dependants: [] },
      answers: {
        p1: { daysResident: "100", nonResidentIncome: "60000", nonResidentCanadianIncome: "0", spouseNetIncome: year, spouseIncomeWhileResident: "800", ...more },
      },
      slips: [{ id: "s1", person: "p1", type: "T4", issuer: "Maple Corp", boxes: { 14: "100000", 22: "20000" } }],
    }) as unknown as Golden["input"];

  it("prints a newcomer's spouse's income for the year on page 1, and their income on the newcomer's days on Schedule 5", () => {
    // $200 before arriving: a full-year resident could claim more, so Schedule 5 is the prorated working.
    const rows = (form: string) => marksOf(newcomer("1000"), 0, form).amounts;
    expect(rows("T1").spouseNetIncome).toBe("1000");
    expect(rows("S5")).toMatchObject({ "1": "4418.9", "4": "800", "5": "3618.9" });
    expect(rows("ON428")).toMatchObject({ "12": "800", "13": "2461.64" });
    expect(notesOf(rules, new Evaluation(rules, newcomer("1000")), "p1", "worksheet").join("\n")).not.toContain("full-year resident");
  });

  it("prints a full-year resident's working where a part-year resident's spouse amounts are limited to theirs, so the rows add up", () => {
    // $13,200 before arriving, $14,000 for the year: a full-year resident's spouse amount, $16,129 less $14,000, is less
    // than the prorated $3,618.90 (ITA 118.91). Schedule 5 then works it out as for them: line 3 less line 4 is line 5.
    const limited = newcomer("14000");
    const rows = (form: string) => marksOf(limited, 0, form).amounts;
    expect(rows("T1").spouseNetIncome).toBe("14000");
    expect(rows("S5")).toMatchObject({ "1": "16129", "3": "16129", "4": "14000", "5": "2129" });
    // Ontario's: its printed base, $11,905, less the $14,000 on its line 12 is nothing (line 13 left blank).
    expect([rows("ON428")["12"], rows("ON428")["13"]]).toEqual(["14000", undefined]);
    expect(notesOf(rules, new Evaluation(rules, limited), "p1", "worksheet")).toContain(
      "Your spouse or common-law partner amounts are limited to what a full-year resident of Canada could claim (Income Tax Act, s. 118.91), which your spouse's or partner's net world income for all of 2025 reduces",
    );
    // An infirm spouse, 300 days, $25,000 for the year: no spouse amount (line 3, $18,816, less line 4), and line 30425
    // a full-year resident's, $3,798: page 4's lines 2 and 3 are theirs too, and line 3 less line 4 is line 5 (a line of
    // nothing is left blank).
    const infirm = newcomer("25000", { daysResident: "300", spouseIncomeWhileResident: "5000", spouseInfirm: true });
    expect(marksOf(infirm, 0, "S5").amounts).toEqual(expect.objectContaining({ "1": "16129", "2": "2687", "3": "18816", "4": "25000", "p4:2.2": "25000", "p4:3.2": "3798", "p4:5.2": "3798" }));
    expect([marksOf(infirm, 0, "S5").amounts["5"], marksOf(infirm, 0, "S5").amounts["p4:4.2"]]).toEqual([undefined, undefined]);
    // Only line 30425 limited: 300 days, $12,000 for the year, all on those days. Line 30300 stays prorated, 15,465.20
    // less $12,000 (a full-year resident's is 6,816); line 30425 would be 7,069.32 less 3,465.20, but a full-year
    // resident's is $8,601 less 6,816: 1,785. Page 4 stays the prorated working, and the note says why its line 5 is less.
    const inside = newcomer("12000", { daysResident: "300", spouseIncomeWhileResident: "12000", spouseInfirm: true });
    expect(marksOf(inside, 0, "S5").amounts).toMatchObject({ "1": "13256.71", "2": "2208.49", "3": "15465.2", "4": "12000", "5": "3465.2" });
    expect(marksOf(inside, 0, "S5").amounts).toMatchObject({ "p4:2.2": "12000", "p4:3.2": "7069.32", "p4:4.2": "3465.2", "p4:5.2": "1785" });
    expect(notesOf(rules, new Evaluation(rules, inside), "p1", "finish").join("\n")).toContain(
      "reduces. On Schedule 5, line 30425 is less than its line 3 minus line 4: it is the Canada caregiver amount a full-year resident could claim",
    );
    // Line 30425 limited to nothing, with line 30300 as it was: page 4 isn't printed, so the note doesn't name its rows,
    // and says why line 30425 is nothing.
    const none = notesOf(rules, new Evaluation(rules, newcomer("5000", { spouseIncomeWhileResident: "5000", spouseInfirm: true })), "p1", "finish").join("\n");
    expect([none.includes("could claim (Income Tax Act, s. 118.91)"), none.includes("On Schedule 5")]).toEqual([true, false]);
    expect(none).toContain("reduces. Line 30425, the Canada caregiver amount for your spouse or partner, is nothing: the spouse or common-law partner amount a full-year resident could claim would already cover it");
    // Both limited (their $25,000 for the year), line 30425 to 3,798: neither sentence about line 30425 alone.
    expect(notesOf(rules, new Evaluation(rules, infirm), "p1", "finish").join("\n")).not.toMatch(/On Schedule 5|Line 30425, the/);
  });

  it("prints every row of a provincial Schedule 2 that its transfer counts, so the rows add up to it", () => {
    // The spouse's amounts and their total, their taxable income, what is taken off it and its total, the adjusted
    // taxable income, and the amount transferred, by row.
    const short = { amounts: ["1", "2", "3"], total: "4", income: "5", less: ["6", "7", "8"], lessTotal: "9", adjusted: "10", transfer: "11" };
    const tuition = { amounts: ["1", "2", "3", "4"], total: "5", income: "6", less: ["7", "8", "9"], lessTotal: "10", adjusted: "11", transfer: "12" };
    const long = { amounts: ["1", "2", "3", "4", "5"], total: "6", income: "7", less: ["8", "9", "10"], lessTotal: "11", adjusted: "12", transfer: "13" };
    const layouts: Record<string, typeof short> = {
      ONS2: short,
      ABS2: short,
      BCS2: tuition,
      MBS2: tuition,
      NBS2: tuition,
      NLS2: tuition,
      NSS2: tuition,
      PES2: tuition,
      NTS2: tuition,
      SKS2: long,
      YTS2: long,
      NUS2: long,
    };
    const printed = new Set<string>();
    for (const { label, person, evaluation, filled } of everyReturn()) {
      for (const { form, amounts } of filled) {
        const rows = layouts[form.id];
        if (!rows) continue;
        const row = (key: string) => amounts.find((amount) => amount.key === key)?.value ?? Dec.ZERO;
        const sum = (keys: string[]) => Dec.sum(keys.map(row)).toString();
        const ruleLine = (key: string) => evaluation.line(person.id, `${form.id}.${key}`).value!.roundTo(2, "HALF_UP").toString();
        const at = `${label} ${form.id}`;
        expect(row(rows.total).toString(), `${at} row ${rows.total}`).toBe(sum(rows.amounts));
        expect(row(rows.total).toString(), `${at} row ${rows.total}`).toBe(ruleLine(rows.total));
        expect(row(rows.lessTotal).toString(), `${at} row ${rows.lessTotal}`).toBe(sum(rows.less));
        expect(row(rows.adjusted).toString(), `${at} row ${rows.adjusted}`).toBe(Dec.max(Dec.ZERO, row(rows.income).sub(row(rows.lessTotal))).toString());
        expect(row(rows.transfer).toString(), `${at} row ${rows.transfer}`).toBe(Dec.max(Dec.ZERO, row(rows.total).sub(row(rows.adjusted))).toString());
        expect(row(rows.transfer).toString(), `${at} row ${rows.transfer}`).toBe(ruleLine(rows.transfer));
        printed.add(form.id);
      }
    }
    expect([...printed].sort()).toEqual(Object.keys(layouts).sort());
  });
});

describe("form rules", () => {
  const compile = (form: object, layout: object = {}, layouts: object = {}) =>
    compileRules(
      [
        {
          dir: "rules/xx/2025",
          files: [
            { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"] } },
            {
              path: "rules/xx/2025/rules.yaml",
              data: {
                params: { brackets: { label: "B", source: "S", value: [{ upTo: 100, rate: "10%", base: 0 }, { rate: "20%", base: 10 }] } },
                lines: { "R.net": { label: "Net", formula: "answer.amount" } },
                questions: { amount: { type: "money", ask: "Amount", default: 0 }, moved: { type: "boolean", ask: "Moved", default: false } },
                forms: { F1: { title: "F", url: "https://example.com/f.pdf", applies: "true", ...form } },
                formLayout: {
                  F1: {
                    sha256: "a".repeat(64),
                    pages: 1,
                    rows: { "1": [1, 552, 700], "2": [1, 552, 680], "3": [1, 552, 660], "4": [1, 552, 640], "5": [1, 405, 620] },
                    columns: { "2": [300, 552] },
                    printed: ["3"],
                    plain: ["5", "2@1"],
                    text: { name: [1, 32, 591, 128] },
                    combs: { born: [1, 333, 531, 12] },
                    ticks: { yes: [1, 479, 600] },
                    ...layout,
                  },
                  ...layouts,
                },
              },
            },
          ],
        },
      ],
      () => "test",
    );

  it("places a form's French version by its own layout, and refuses one with no layout", () => {
    const french = { title: "F (fr)", url: "https://example.com/f-fr.pdf" };
    const layout = { sha256: "b".repeat(64), pages: 2, rows: { "1": [2, 540, 300] }, text: { name: [1, 40, 590, 120] } };
    const compiled = compile({ french, fields: { "1": "line.R.net", name: { text: "firstName" } } }, {}, { "F1-fr": layout }).forms.F1!;
    expect(compiled.french).toEqual({ ...french, sha256: "b".repeat(64), pages: 2, places: [{ page: 2, x: 540, y: 300 }, { page: 1, x: 40, y: 590, width: 120 }], tables: [] });
    expect(() => compile({ french, fields: { "1": "line.R.net" } })).toThrow(/French version: form-layout.yaml has no layout/);
    expect(() => compile({ french, fields: { "2@1": "line.R.net" } }, {}, { "F1-fr": layout })).toThrow(/French version: The form has no row 2/);
  });

  it("places each row where the layout measured it", () => {
    expect(compile({ fields: { "1": "line.R.net" } }).forms.F1!.fields).toEqual([{ key: "1", kind: "amount", page: 1, x: 552, y: 700, value: "line.R.net" }]);
  });

  it("places each kind of field in its kind of place: a row's other box, a plain box, a count, a tick, text and a date", () => {
    const fields = compile({
      fields: {
        "2@1": "line.R.net",
        "2@2": { value: "line.R.net", zero: true },
        "5": { count: "answer.amount" },
        yes: { tick: "answer.moved" },
        name: { text: "firstName" },
        born: { text: "birthDate", when: "answer.moved" },
      },
    }).forms.F1!.fields;
    // Rows numbered like integers come first (JavaScript's key order); the order doesn't matter on paper.
    expect(fields).toEqual([
      { key: "5", kind: "count", page: 1, x: 405, y: 620, value: "answer.amount" },
      { key: "2@1", kind: "amount", page: 1, x: 300, y: 680, value: "line.R.net", plain: true },
      { key: "2@2", kind: "amount", page: 1, x: 552, y: 680, value: "line.R.net", zero: true },
      { key: "yes", kind: "tick", page: 1, x: 479, y: 600, value: "answer.moved" },
      { key: "name", kind: "text", page: 1, x: 32, y: 591, value: "firstName", width: 128 },
      { key: "born", kind: "text", page: 1, x: 333, y: 531, value: "birthDate", cell: 12, when: "answer.moved" },
    ]);
  });

  it("refuses a field in a place the form doesn't have, a tick that isn't yes/no, a count that isn't a number, and an unknown fact", () => {
    expect(() => compile({ fields: { "2@3": "line.R.net" } })).toThrow(/has 2 boxes, not 3/);
    expect(() => compile({ fields: { "1@1": "line.R.net" } })).toThrow(/has only one box/);
    expect(() => compile({ fields: { no: { tick: "answer.moved" } } })).toThrow(/no tick box no/);
    expect(() => compile({ fields: { yes: { tick: "answer.amount" } } })).toThrow(/A tick must be a yes\/no value/);
    expect(() => compile({ fields: { "5": { count: "answer.moved" } } })).toThrow(/A count on a form must be a number/);
    expect(() => compile({ fields: { name: { text: "sin" } } })).toThrow();
    expect(() => compile({ fields: { surname: { text: "lastName" } } })).toThrow(/no text box or date boxes surname/);
  });

  describe("a date (a part-year resident's From and To: New Jersey's NJ-1040 and NJ-1040NR)", () => {
    // The day of the year a formula gives (here an amount answered: 121 is May 1, 2025), in a comb one character per cell
    // (the NJ-1040's MM and DD) or in a box (the NJ-1040NR's From, MM/DD/YY).
    const dated = (fields: object, combs: object = {}) => compile({ fields }, { combs: { born: [1, 333, 531, 12], ...combs } });
    const fill = (compiled: ReturnType<typeof compile>, amount: string | undefined) => {
      const rules = loadRuleSet(compiled);
      const input: EngineInput = {
        year: 2025,
        people: [{ id: "a", name: "Alex Ray", role: "self", birthDate: "1980-01-01", province: null }],
        family: { maritalStatus: "single", dependants: [] },
        answers: { a: amount === undefined ? {} : { amount } },
        slips: [],
      };
      const evaluation = new Evaluation(rules, input);
      return fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"))[0]!.marks;
    };

    it("places a date in a comb or a box with its format, and loads it as a date", () => {
      const compiled = dated({ born: { date: "answer.amount", format: "MM" }, name: { date: "answer.amount", format: "MM/DD/YY", when: "answer.moved" } });
      expect(compiled.forms.F1!.fields).toEqual([
        { key: "born", kind: "date", page: 1, x: 333, y: 531, value: "answer.amount", format: "MM", cell: 12 },
        { key: "name", kind: "date", page: 1, x: 32, y: 591, value: "answer.amount", format: "MM/DD/YY", width: 128, when: "answer.moved" },
      ]);
      expect(loadRuleSet(compiled).forms.get("F1")!.fields[0]).toMatchObject({ kind: "date", format: "MM", cell: 12 });
    });

    it("refuses a format that isn't MM, DD, YY or YYYY with separators, a date that isn't a number, and a comb too small for it", () => {
      expect(() => dated({ name: { date: "answer.amount", format: "MM/DD/26" } })).toThrow(/A date's format is its MM, DD, YY or YYYY/);
      expect(() => dated({ name: { date: "answer.amount", format: "Month DD" } })).toThrow(/A date's format/);
      expect(() => dated({ name: { date: "answer.amount", format: "MM//DD" } })).toThrow(/A date's format/);
      // With no separator, for a comb of one cell a digit (a date of birth's eight boxes).
      expect(dated({ name: { date: "answer.amount", format: "MMDDYYYY" } }).forms.F1!.fields[0]).toMatchObject({ kind: "date", format: "MMDDYYYY" });
      expect(() => dated({ name: { date: "answer.moved", format: "MM" } })).toThrow(/A date on a form must be a number: its day of the year/);
      expect(() => dated({ day: { date: "answer.amount", format: "MM/DD" } }, { day: [1, 500, 600, 15, 2] })).toThrow("day is a comb of 2 cells, and a date written MM/DD has 5 characters");
      expect(dated({ day: { date: "answer.amount", format: "DD" } }, { day: [1, 500, 600, 15, 2] }).forms.F1!.fields[0]).toMatchObject({ kind: "date", format: "DD", cell: 15 });
      expect(() => dated({ moved: { date: "answer.amount", format: "MM" } })).toThrow(/no text box or date boxes moved/);
    });

    it("writes the day of the year as the form asks, nothing for 0 or an answer not given, and refuses a day the year doesn't have", () => {
      const compiled = dated({ born: { date: "answer.amount", format: "DD" }, name: { date: "answer.amount", format: "MM/DD/YY" } });
      expect(fill(compiled, "121")).toEqual([
        { kind: "text", key: "born", page: 1, x: 333, y: 531, text: "01", cell: 12 },
        { kind: "text", key: "name", page: 1, x: 32, y: 591, text: "05/01/25", width: 128 },
      ]);
      // December 31 is the 365th day of 2025; a four-digit year, a month first and a space between.
      expect(fill(dated({ name: { date: "answer.amount", format: "YYYY-MM-DD" } }), "365")[0]).toMatchObject({ text: "2025-12-31" });
      expect(fill(dated({ name: { date: "answer.amount", format: "DD MM YY" } }), "1")[0]).toMatchObject({ text: "01 01 25" });
      expect(fill(compiled, "0")).toEqual([]);
      // A date says something about the person, so it is written only from what they said: the question's usual answer
      // (0) standing in for one not given writes nothing, though the formula makes it a day.
      expect(fill(dated({ name: { date: "answer.amount + 121", format: "MM/DD/YY" } }), undefined)).toEqual([]);
      expect(fill(dated({ name: { date: "answer.amount + 121", format: "MM/DD/YY" } }), "0")[0]).toMatchObject({ text: "05/01/25" });
      expect(() => fill(compiled, "366")).toThrow("F1, born: 366 isn't a day of 2025");
      expect(() => fill(compiled, "40.5")).toThrow("F1, born: 40.5 isn't a day of 2025");
      expect(() => fill(compiled, "-1")).toThrow("F1, born: -1 isn't a day of 2025");
    });

    it("counts a leap year's February 29 and its 366th day", () => {
      expect(formatDate(2028, 60, "MM/DD/YY")).toBe("02/29/28");
      expect(formatDate(2028, 61, "MM/DD/YYYY")).toBe("03/01/2028");
      expect(formatDate(2028, 366, "YYYY-MM-DD")).toBe("2028-12-31");
      expect(formatDate(2026, 60, "MMDD")).toBe("0301");
    });

    it("places a date on a French version at that version's own place", () => {
      const french = { title: "F (fr)", url: "https://example.com/f-fr.pdf" };
      const layout = { sha256: "b".repeat(64), pages: 1, rows: {}, text: { name: [1, 40, 590, 120] } };
      const compiled = compile({ french, fields: { name: { date: "answer.amount", format: "DD/MM/YY" } } }, {}, { "F1-fr": layout });
      expect(compiled.forms.F1!.french!.places).toEqual([{ page: 1, x: 40, y: 590, width: 120 }]);
      expect(loadRuleSet(compiled).forms.get("F1")!.french!.fields[0]).toMatchObject({ kind: "date", format: "DD/MM/YY", x: 40, width: 120 });
    });
  });

  describe("a count in a comb (FTB 3506's decimals)", () => {
    // Two one-character cells after a decimal point printed on the form: the layout measured their number, the comb's
    // MaxLen, with them.
    const comb = (cells?: number) => [1, 500, 600, 15, ...(cells === undefined ? [] : [cells])];
    const decimal = (field: object, cells?: number, form: object = {}, layouts: object = {}) =>
      compile({ fields: { decimal: field }, ...form }, { combs: { born: [1, 333, 531, 12], decimal: comb(cells) } }, layouts);
    const DIGITS = { count: "answer.amount * 100", digits: 2 };

    it("keeps the comb's cells with the count, and refuses a count of more digits than that", () => {
      expect(decimal(DIGITS, 2).forms.F1!.fields).toEqual([{ key: "decimal", kind: "count", page: 1, x: 500, y: 600, value: DIGITS.count, digits: 2, cell: 15, cells: 2 }]);
      expect(() => decimal({ ...DIGITS, digits: 3 }, 2)).toThrow("Row decimal is written with 3 digits, but its comb has 2 cells");
      // A comb measured from a form's drawing (a date's boxes) has no number of cells: nothing to check.
      expect(decimal({ ...DIGITS, digits: 3 }).forms.F1!.fields[0]).not.toHaveProperty("cells");
      expect(() => decimal(DIGITS, 0)).toThrow(/combs/);
      // A French version's comb has cells of its own.
      const french = { french: { title: "F (fr)", url: "https://example.com/f-fr.pdf" } };
      const frenchLayout = (cells: number) => ({ "F1-fr": { sha256: "b".repeat(64), pages: 1, rows: {}, combs: { decimal: [1, 480, 590, 14, cells] } } });
      const compiled = decimal(DIGITS, 2, french, frenchLayout(3));
      expect(compiled.forms.F1!.french!.places).toEqual([{ page: 1, x: 480, y: 590, cell: 14, cells: 3 }]);
      expect(loadRuleSet(compiled).forms.get("F1")!.french!.fields[0]).toMatchObject({ kind: "count", x: 480, cell: 14, cells: 3 });
      expect(() => decimal({ ...DIGITS, digits: 3 }, 3, french, frenchLayout(2))).toThrow("French version: Row decimal is written with 3 digits, but its comb has 2 cells");
    });

    it("writes a digit in each cell, zeros kept, and refuses a value with more digits than cells, never cutting it", () => {
      const fill = (compiled: ReturnType<typeof compile>, amount: string, language: "en" | "fr" = "en") => {
        const rules = loadRuleSet(compiled);
        const input: EngineInput = {
          year: 2025,
          people: [{ id: "a", name: "Alex Ray", role: "self", birthDate: "1980-01-01", province: null }],
          family: { maritalStatus: "single", dependants: [] },
          answers: { a: { amount } },
          slips: [],
        };
        const evaluation = new Evaluation(rules, input);
        return fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"), language)[0]!.marks;
      };
      const two = decimal(DIGITS, 2);
      // An exact fit (.35); .20, its zero after the 2 kept; .05, its zero before the 5 kept.
      expect(fill(two, "0.35")).toEqual([{ kind: "count", key: "decimal", page: 1, x: 500, y: 600, text: "35", cell: 15 }]);
      expect(fill(two, "0.2")).toEqual([{ kind: "count", key: "decimal", page: 1, x: 500, y: 600, text: "20", cell: 15 }]);
      expect(fill(two, "0.05")).toEqual([{ kind: "count", key: "decimal", page: 1, x: 500, y: 600, text: "05", cell: 15 }]);
      // 1.00 is three digits for two cells: refused, never written as 10 or 00.
      expect(() => fill(two, "1")).toThrow("F1, decimal: 100 has 3 digits, but the form's comb has 2 cells");
      // A count with no digits is checked the same way.
      const noDigits = decimal({ count: DIGITS.count }, 2);
      expect(fill(noDigits, "0.05")).toEqual([{ kind: "count", key: "decimal", page: 1, x: 500, y: 600, text: "5", cell: 15 }]);
      expect(() => fill(noDigits, "1.5")).toThrow("F1, decimal: 150 has 3 digits, but the form's comb has 2 cells");
      // The French version's comb holds its own number of cells.
      const french = decimal(DIGITS, 3, { french: { title: "F (fr)", url: "https://example.com/f-fr.pdf" } }, {
        "F1-fr": { sha256: "b".repeat(64), pages: 1, rows: {}, combs: { decimal: [1, 480, 590, 14, 2] } },
      });
      expect(fill(french, "1")).toEqual([{ kind: "count", key: "decimal", page: 1, x: 500, y: 600, text: "100", cell: 15 }]);
      expect(() => fill(french, "1", "fr")).toThrow("F1, decimal: 100 has 3 digits, but the form's comb has 2 cells");
    });

    it("refuses text in a comb that has a number of cells (a table of dependants too, below)", () => {
      expect(() => compile({ fields: { decimal: { text: "firstName" } } }, { combs: { decimal: comb(2) } })).toThrow("decimal is a comb of 2 cells, for a count's digits: text isn't written in it");
    });
  });

  describe("the first four letters of a last name (Virginia's Form 760)", () => {
    // Form 760 asks for "the first four letters of your last name" in four boxes beside the Social Security number, and
    // of the spouse's on a joint return (2026 Instructions, p.8), one letter per box. A comb measured on a fill-in form
    // has its number of cells: text that can be longer than them is refused, but these never have more than four.
    const person = (name: string, spouse?: string): EngineInput => ({
      year: 2025,
      people: [
        { id: "a", name, role: "self", birthDate: "1980-01-01", province: null },
        ...(spouse ? [{ id: "b", name: spouse, role: "spouse" as const, birthDate: "1981-01-01", province: null }] : []),
      ],
      family: { maritalStatus: spouse ? "married" : "single", dependants: [] },
      answers: {},
      slips: [],
    });
    const letters = (name: string, spouse?: string) => {
      const facts = personalFacts(person(name, spouse), "a");
      return [facts.lastNameLetters, facts.spouseLastNameLetters];
    };

    it("are the last name's first four letters in capitals, past anything that isn't a letter, and the spouse's", () => {
      expect(letters("Chris Patel", "Riya Patel")).toEqual(["PATE", "PATE"]);
      expect(letters("Wei Li")).toEqual(["LI", null]);
      expect(letters("Sean O'Neil")).toEqual(["ONEI", null]);
      expect(letters("Ana Smith-Jones")).toEqual(["SMIT", null]);
      expect(letters("Zoë Müller")).toEqual(["MÜLL", null]);
      // A suffix after the last name isn't part of it ("Last name including suffix", Form 760).
      expect(letters("Sam Lee Jr.", "Ada Lee III")).toEqual(["LEE", "LEE"]);
      expect(letters("John Smith, Sr")).toEqual(["SMIT", null]);
      // No last name, no letters; the spouse given by the caller (not in the year) has theirs.
      expect(letters("Cher")).toEqual([null, null]);
      expect(personalFacts(person("Chris Patel"), "a", { spouseName: "Riya Rao" }).spouseLastNameLetters).toBe("RAO");
    });

    it("go one per cell in a comb of four cells or more, and are refused in a smaller one", () => {
      const comb = (cells: number) => ({ combs: { letters: [1, 511.7, 689.4, 14.1, cells] } });
      expect(compile({ fields: { letters: { text: "lastNameLetters" } } }, comb(4)).forms.F1!.fields).toEqual([
        { key: "letters", kind: "text", page: 1, x: 511.7, y: 689.4, value: "lastNameLetters", cell: 14.1 },
      ]);
      expect(() => compile({ fields: { letters: { text: "spouseLastNameLetters" } } }, comb(3))).toThrow(
        "letters is a comb of 3 cells, and spouseLastNameLetters has up to 4 characters: it needs a comb of 4 cells or more",
      );
      // Any other fact still isn't written in a comb that has a number of cells.
      expect(() => compile({ fields: { letters: { text: "lastName" } } }, comb(4))).toThrow("letters is a comb of 4 cells, for a count's digits: text isn't written in it");
      const rules = loadRuleSet(compile({ fields: { letters: { text: "lastNameLetters" } } }, comb(4)));
      const evaluation = new Evaluation(rules, person("Chris Patel"));
      expect(fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"))[0]!.marks).toEqual([
        { kind: "text", key: "letters", page: 1, x: 511.7, y: 689.4, text: "PATE", cell: 14.1 },
      ]);
    });
  });

  it("refuses a row the form doesn't have, one with a printed amount, a wrong table, and a formula that isn't a number", () => {
    expect(() => compile({ fields: { "9": "line.R.net" } })).toThrow(/no row 9/);
    expect(() => compile({ fields: { "3": "line.R.net" } })).toThrow(/already has an amount printed/);
    expect(() => compile({ fields: { "1": "answer.amount > 0" } })).toThrow(/must be a number/);
    expect(() =>
      compile({ fields: {}, tables: [{ brackets: "brackets", amount: "line.R.net", parts: [{ columns: "1", amount: "1", over: "2", times: "3", tax: "4" }] }] }),
    ).toThrow(/no preprinted columns/);
    expect(() => compile({ fields: {} }, { pages: 1, rows: {}, sha256: "b".repeat(64) })).not.toThrow();
  });

  describe("a table of dependants", () => {
    const compileTable = (dependants: object, more: object = {}) =>
      compileRules(
        [
          {
            dir: "rules/xx/2025",
            files: [
              { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"] } },
              {
                path: "rules/xx/2025/rules.yaml",
                data: {
                  lines: {
                    "R.net": { label: "Net", formula: "sum(dependants.D.kid)" },
                    "D.kid": { label: "Kid", each: "dependant", formula: "if(dependant.age < 17, 1, 0)" },
                  },
                  questions: {
                    relation: { type: "choice", ask: "Relation", dependant: true, options: ["child", "other"] },
                    moved: { type: "boolean", ask: "Moved", default: false },
                  },
                  forms: { F1: { title: "F", url: "https://example.com/f.pdf", applies: "true", fields: {}, dependants } },
                  formLayout: {
                    F1: {
                      sha256: "a".repeat(64),
                      pages: 1,
                      rows: { "cost@1": [1, 500, 700], "cost@2": [1, 500, 680] },
                      plain: ["cost@1", "cost@2"],
                      text: { "name@1": [1, 40, 700, 100], "name@2": [1, 40, 680, 100], "relation@1": [1, 150, 700, 60], "relation@2": [1, 150, 680, 60] },
                      ticks: { "kid@1": [1, 300, 700], "kid@2": [1, 300, 680], more: [1, 20, 720] },
                      ...more,
                    },
                  },
                  formsToAdd: { B: { form: "Schedule B", why: "for interest", applies: "line.R.net > 1" } },
                },
              },
            ],
          },
        ],
        () => "test",
      );

    it("places each field once per column, at <name>@<column>, a second field at its place's, and the 'more' box", () => {
      const compiled = compileTable({
        which: "line.D.kid == 1",
        when: "answer.moved",
        columns: 2,
        more: "more",
        fields: {
          name: { text: "name" },
          kid: { tick: "line.D.kid == 1" },
          older: { tick: "line.D.kid == 0", when: "answer.moved", place: "kid" },
          relation: { choice: "relation", labels: { child: "Child" } },
          cost: "dependant.age * 10",
        },
      });
      const table = compiled.forms.F1!.dependants!;
      expect([table.which, table.when, table.columns, table.more]).toEqual(["line.D.kid == 1", "answer.moved", 2, [1, 20, 720]]);
      expect(table.fields.filter((field) => field.column === 2).map(({ key, kind }) => [key, kind])).toEqual([
        ["name@2", "text"],
        ["kid@2", "tick"],
        ["kid@2", "tick"],
        ["relation@2", "choice"],
        ["cost@2", "amount"],
      ]);
      expect(compiled.formsToAdd).toEqual([{ id: "B", form: "Schedule B", why: "for interest", applies: "line.R.net > 1" }]);
    });

    it("refuses a dependant's text in a comb that has a number of cells", () => {
      expect(() => compileTable({ which: "true", columns: 1, fields: { born: { text: "birthYear" } } }, { combs: { "born@1": [1, 200, 700, 12, 4] } })).toThrow(
        "born@1 is a comb of 4 cells, for a count's digits: text isn't written in it",
      );
      expect(compileTable({ which: "true", columns: 1, fields: { born: { text: "birthYear" } } }, { combs: { "born@1": [1, 200, 700, 12] } }).forms.F1!.dependants!.fields).toMatchObject([
        { key: "born@1", kind: "text", cell: 12 },
      ]);
    });

    it("works a field out from the dependant's side, and its condition from the return's", () => {
      // A dependant's side reads dependant. and their lines, not the return's lines or answers.
      expect(() => compileTable({ which: "line.R.net > 0", columns: 1, fields: {} })).toThrow();
      expect(() => compileTable({ which: "true", columns: 1, fields: { cost: "answer.moved" } })).toThrow();
      // A condition reads the return's side, not the dependant's.
      expect(() => compileTable({ which: "true", columns: 1, fields: { kid: { tick: "true", when: "dependant.age > 1" } } })).toThrow();
      expect(() => compileTable({ which: "true", columns: 1, when: "dependant.age > 1", fields: {} })).toThrow();
    });

    it("refuses an unknown fact, a choice with an answer its question hasn't, a place the form doesn't have, and a wrong forms-to-add", () => {
      expect(() => compileTable({ which: "true", columns: 1, fields: { name: { text: "ssn" } } })).toThrow();
      expect(() => compileTable({ which: "true", columns: 1, fields: { name: { choice: "relation", labels: { cousin: "Cousin" } } } })).toThrow(/relation has no answer cousin/);
      expect(() => compileTable({ which: "true", columns: 1, fields: { name: { choice: "moved", labels: {} } } })).toThrow(/isn't a choice question about a dependant/);
      expect(() => compileTable({ which: "true", columns: 3, fields: { name: { text: "name" } } })).toThrow(/no text box or boxes name@3/);
      expect(() => compileTable({ which: "true", columns: 1, more: "most", fields: {} })).toThrow(/no tick box most/);
      expect(() =>
        compileRules(
          [
            {
              dir: "rules/xx/2025",
              files: [
                { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: [] } },
                { path: "rules/xx/2025/rules.yaml", data: { formsToAdd: { B: { form: "B", why: "w", applies: "line.R.none > 1" } } } },
              ],
            },
          ],
          () => "test",
        ),
      ).toThrow();
    });
  });
});

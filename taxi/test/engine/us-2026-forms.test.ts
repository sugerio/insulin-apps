import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { formsNotOut, formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput, goldenNames } from "../support/golden.ts";

// The IRS's 2026 forms (rules/us/2026/forms.yaml, SUG-8864): the eighteen that were final on irs.gov on 2026-12-28, each
// placed by npm run form-layout on its own 2026 fill-in PDF and pinned by its SHA-256, with each amount in the row the
// 2026 form gives its line (the renumbering of Figures: US federal 2026, SUG-4230 §2 and Q4: Taxi's lines keep their 2025
// ids). Schedule A, Form 8995 and Schedule 3-A weren't out: they are the only IRS forms Finish names as not out yet. The
// amounts are the golden cases' (test/golden/us-2026/); people and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
const IRS = ["F1040", "S1", "S1A", "S2", "S3", "SC", "SCS", "SD", "SE", "SES", "F1116P", "F1116G", "F2441", "F6251", "F2555", "F2555S", "SEIC", "S8812", "F8863", "F8889", "F8889S", "F8959", "F8960"];
const NOT_OUT = ["Schedule A (Form 1040), Itemized Deductions", "Form 8995, Qualified Business Income Deduction Simplified Computation", "Schedule 3-A (Form 1040), Federal Public Benefit"];

/** The forms the person preparing's PDF prints, filled in. */
function printed(input: EngineInput): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  return fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint }));
}
const form = (input: EngineInput, id: string) => printed(input).find((each) => each.form.id === id);
/** A form's amounts by place, as worked out. */
const amounts = (filled: FilledForm | undefined) => Object.fromEntries((filled?.amounts ?? []).map((each) => [each.key, each.value.toString()]));
/** A form's other entries by place: the text written, or "X" for a box marked. */
const marks = (filled: FilledForm | undefined) => Object.fromEntries((filled?.marks ?? []).map((each) => [each.key, each.kind === "tick" ? "X" : each.text]));
/** A line's amount on the person preparing's return. */
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString();
/** Each row of a form with the line it must hold: { row: line id } read on `input`. */
const rows = (input: EngineInput, of: Record<string, string>) => Object.fromEntries(Object.entries(of).map(([row, id]) => [row, line(input, id)]));

describe("the IRS's 2026 forms", () => {
  it("are the eighteen final on 2026-12-28, each at its irs-pdf address and placed on its own 2026 PDF, never 2025's", () => {
    const earlier = rulesFor("us", 2025)!;
    for (const id of IRS) {
      const each = rules.forms.get(id)!;
      expect(each.url, id).toMatch(/^https:\/\/www\.irs\.gov\/pub\/irs-pdf\/f[0-9a-z]+\.pdf$/);
      expect(each.sha256, id).toMatch(/^[0-9a-f]{64}$/);
      expect(each.sha256, id).not.toBe(earlier.forms.get(id)?.sha256);
    }
    expect([...rules.forms.values()].filter((each) => each.url.startsWith("https://www.irs.gov/")).map((each) => each.id)).toEqual(IRS);
    expect(Object.fromEntries(["F1040", "S1A", "F1116P", "F2555"].map((id) => [id, rules.forms.get(id)!.pages]))).toEqual({ F1040: 2, S1A: 3, F1116P: 2, F2555: 3 });
  });

  it("leave only Schedule A, Form 8995 and Schedule 3-A named as the IRS's forms not out yet, on every 2026 golden case", () => {
    const named = new Set<string>();
    for (const file of goldenNames("us-2026")) {
      const input = golden(file);
      const evaluation = new Evaluation(rules, input);
      const irs = formsNotOut(rules, evaluation, "p1").find((each) => each.agency === "IRS")?.forms ?? [];
      expect(NOT_OUT, file).toEqual(expect.arrayContaining(irs));
      // Schedule 3-A on each return with an amount on Form 1040 line 27a, 28, 29 or 30 (its line 2), and on no other.
      const line2 = evaluation.line("p1", "S3A.2").value;
      if (line2 !== null) expect(irs.includes(NOT_OUT[2]!), file).toBe(line2.gt(0));
      // Form 8995 on each return with a qualified business income deduction on Form 1040 line 13b (Taxi's F1040.13a),
      // the $400 minimum of its line 16 alone included, and on no other.
      const deduction = evaluation.line("p1", "F1040.13a").value;
      if (deduction !== null) expect(irs.includes(NOT_OUT[1]!), file).toBe(deduction.gt(0));
      for (const title of irs) named.add(title);
    }
    expect([...named].sort()).toEqual([...NOT_OUT].sort());
  }, 60_000);
});

describe("Form 1040 (2026)", () => {
  it("prints lines 12f, 13a (Schedule 1-A), 13b (the qualified business income deduction), 24a and 24c in their 2026 rows", () => {
    const gifts = golden("az-charity-joint");
    expect(Number(line(gifts, "F1040.12f"))).toBeGreaterThan(0);
    expect(amounts(form(gifts, "F1040"))["12f"]).toBe(line(gifts, "F1040.12f"));
    const tips = golden("s1a-w2-and-business-tips");
    const f1040 = amounts(form(tips, "F1040"));
    expect(Number(line(tips, "F1040.13b"))).toBeGreaterThan(0);
    expect(Number(line(tips, "F1040.13a"))).toBeGreaterThan(0);
    expect([f1040["13a"], f1040["13b"]]).toEqual([line(tips, "F1040.13b"), line(tips, "F1040.13a")]);
    expect([f1040["24a"], f1040["24c"], f1040["24b"]]).toEqual([line(tips, "F1040.24"), line(tips, "F1040.24"), undefined]);
    expect(f1040["24"]).toBeUndefined();
  });

  it("prints lines 32a to 32c, with 32b's 0 whenever Schedule 3-A applies, and line 31 from Schedule 3", () => {
    // moved-to-us-june-eic-child (C2): the earned income credit with a child, Schedule 3-A's line 2 over 0.
    const credit = golden("moved-to-us-june-eic-child");
    expect(Number(line(credit, "S3A.2"))).toBeGreaterThan(0);
    const f1040 = amounts(form(credit, "F1040"));
    expect([f1040["32a"], f1040["32b"], f1040["32c"]]).toEqual([line(credit, "F1040.32"), line(credit, "F1040.32b"), line(credit, "F1040.32c")]);
    expect(f1040["32"]).toBeUndefined();
    // No refundable credit: no Schedule 3-A, so line 32b stays blank.
    const none = golden("capital-gains-broker-joint");
    expect(line(none, "S3A.2")).toBe("0");
    expect(amounts(form(none, "F1040"))["32b"]).toBeUndefined();
  });

  it("prints line 27c, Schedule EIC line 6 and Dependents row (5)(a) as the earned income credit has them (incidents SUG-8924, SUG-11449)", () => {
    // M1: someone who moved to the U.S. and gets no credit: an X at line 27c, line 27a blank.
    const m1 = golden("moved-to-us-eic-no-child");
    expect([marks(form(m1, "F1040")).noEic, amounts(form(m1, "F1040"))["27a"]]).toEqual(["X", undefined]);
    // C2: moved in June with a child: line 27c blank, line 27a 4,427, Schedule EIC line 6 printing 7 months.
    const c2 = golden("moved-to-us-june-eic-child");
    const f1040 = form(c2, "F1040")!;
    expect([marks(f1040).noEic, amounts(f1040)["27a"]]).toEqual([undefined, "4427"]);
    expect(marks(form(c2, "SEIC"))["months@1"]).toBe("7");
    expect([marks(f1040)["livedWithYou@1"], marks(f1040)["relationship@1"]]).toEqual(["X", "Child"]);
  });

  it("ticks the credit for other dependents in a Dependents row only with the filers' numbers in time, as 2025 does (SUG-9810)", () => {
    // Your Form W-7 mailed after the due date: no credit for other dependents (Schedule 8812 line 6 is 0), so no tick.
    const late = golden("odc-filer-applying-late");
    expect(line(late, "S8812.6")).toBe("0");
    expect(marks(form(late, "F1040"))["otherDependents@1"]).toBeUndefined();
    // The dependant's own Form W-7 mailed on time, with your number: the credit, and its tick.
    const onTime = golden("odc-dependant-applying");
    expect(Number(line(onTime, "S8812.6"))).toBeGreaterThan(0);
    expect(marks(form(onTime, "F1040"))["otherDependents@1"]).toBe("X");
  });

  it("ticks Yes to work authorization for each adult with a social security number valid for employment, and says so on Finish", () => {
    const joint = golden("capital-gains-broker-joint");
    for (const id of ["p1", "p2"]) joint.answers[id] = { ...joint.answers[id], hasValidSSN: true };
    expect([marks(form(joint, "F1040")).workAuthorized, marks(form(joint, "F1040")).spouseWorkAuthorized]).toEqual(["X", "X"]);
    const finish = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish").filter((note) => note.startsWith("Form 1040, work authorization"));
    expect(finish(joint)).toEqual([
      "Form 1040, work authorization: Taxi ticked Yes for you, as you have a social security number valid for employment. The question is about the day you file: check it's still true when you sign",
      "Form 1040, work authorization: Taxi ticked Yes for your spouse, as they have a social security number valid for employment. The question is about the day you file: check it's still true when you sign",
    ]);
    // Without one, both of that person's boxes stay blank, and Finish says to tick one; never on the worksheet.
    joint.answers.p2 = { ...joint.answers.p2, hasValidSSN: false };
    expect([marks(form(joint, "F1040")).workAuthorized, marks(form(joint, "F1040")).spouseWorkAuthorized]).toEqual(["X", undefined]);
    expect(finish(joint)[1]).toMatch(/^Form 1040, work authorization: tick Yes or No for your spouse before you sign/);
    expect(notesOf(rules, new Evaluation(rules, joint), "p1", "worksheet").some((note) => note.includes("work authorization"))).toBe(false);
  });
});

describe("the 2026 schedules", () => {
  it("print Schedule 1-A's lines in the 2026 rows, the car's two Yes boxes ticked and the employers' tables left for the person", () => {
    const tips = golden("s1a-w2-and-business-tips");
    expect(amounts(form(tips, "S1A"))).toMatchObject(rows(tips, { "1": "F1040.11a", "3": "S1A.3", "5": "S1A.4c", "7": "S1A.5", "8": "S1A.6", "9": "S1A.7", "15": "S1A.13", "44": "S1A.38" }));
    const overtime = golden("tips-overtime-joint-phase-out");
    expect(amounts(form(overtime, "S1A"))).toMatchObject(rows(overtime, { "17": "S1A.14c", "20": "S1A.14c", "21": "S1A.15", "27": "S1A.21", "44": "S1A.38" }));
    const car = golden("car-loan-single");
    const s1a = form(car, "S1A")!;
    expect(amounts(s1a)).toMatchObject(rows(car, { "28a": "US.ownCarLoan", "29": "S1A.23", "30": "S1A.24", "36": "S1A.30", "44": "S1A.38" }));
    expect([marks(s1a).originalUse28a, marks(s1a).assembly28a, marks(s1a).originalUse28b]).toEqual(["X", "X", undefined]);
    // No 2025 row is left: 2025's line 38 (the total) is 2026's 44, and its line 22 (the cars) 2026's 28.
    expect(Object.keys(amounts(s1a))).not.toContain("22a");
    expect(notesOf(rules, new Evaluation(rules, tips), "p1", "finish").filter((note) => note.startsWith("Schedule 1-A, lines"))).toHaveLength(2);
  });

  it("print Schedule 2's 10% additional tax on line 5, Form 8959's two parts on lines 11 and 17b, and the net investment income tax on line 6", () => {
    const early = golden("early-distribution");
    expect(amounts(form(early, "S2"))).toMatchObject(rows(early, { "5": "S2.8", "15": "S2.8", "21": "S2.21" }));
    expect(marks(form(early, "S2")).line5NoForm).toBe("X");
    // Self-employment over the threshold: Form 8959's Part IV, line 18, on Schedule 2 line 11, in Section A's total.
    const business = golden("co-qbi-addback-agi-over-500000");
    expect(Number(line(business, "F8959.13"))).toBeGreaterThan(0);
    expect(amounts(form(business, "S2"))).toEqual(rows(business, { "4": "S2.4", "11": "F8959.13", "15": "S2.21", "21": "S2.21" }));
    expect(amounts(form(business, "F8959"))).toMatchObject(rows(business, { "13": "F8959.8", "14": "F8959.5", "16": "F8959.11", "18": "F8959.13" }));
    // Wages over the threshold: Part I's tax, Part III's line 12, on Schedule 2 line 17b, in Section B's total (line 20).
    const wages = golden("f8960-magi-over-no-nii");
    expect(Number(line(wages, "F8959.7"))).toBeGreaterThan(0);
    expect(amounts(form(wages, "S2"))).toEqual(rows(wages, { "17b": "F8959.7", "17d": "F8959.7", "20": "F8959.7", "21": "S2.21" }));
    expect(amounts(form(wages, "F8959"))).toMatchObject(rows(wages, { "7": "F8959.7", "12": "F8959.7" }));
    expect(Object.keys(amounts(form(wages, "F8959")))).not.toContain("13");
    // The net investment income tax, line 6.
    const investments = golden("abroad-feie-amt-worksheet-form-1116");
    expect(amounts(form(investments, "S2"))).toEqual(rows(investments, { "6": "F8960.17", "15": "F8960.17", "21": "S2.21" }));
  });

  it("print Form 2441 line 21 as worked out, and a plan's maximum below the benefits refuses the return instead (SUG-8979)", () => {
    for (const [name, most] of [["care-benefits-7500", "7500"], ["care-separate-student-spouse-no", "3750"]] as const) {
      expect(line(golden(name), "F2441.21"), name).toBe(most);
      expect(amounts(form(golden(name), "F2441"))["21"], name).toBe(most);
    }
    const unhandled = new Evaluation(rules, golden("cared-care-plan-limit-4000")).result().people.find((each) => each.personId === "p1")!.unhandled;
    expect(unhandled.join("\n")).toContain("Form 2441, line 21 is then the plan's maximum, which this app doesn't ask for or work out yet");
  });

  it("print Schedule 3 line 10 with lines 10 and 15 when it is the only payment (SUG-8973), and Form 6251's line 3", () => {
    const paid = golden("extension-payment-single");
    expect(amounts(form(paid, "S3"))).toEqual(rows(paid, { "10": "S3.10", "15": "S3.15" }));
    expect(rules.forms.get("F6251")!.fields.find((field) => field.key === "3")).toBeTruthy();
  });

  // The saver's credit (SUG-8956, Figures SUG-9425): Form 8880 isn't printed, so its line 12 shows on Schedule 3 line 4,
  // which line 8 adds, and Finish names Form 8880 to fill in and attach, as 2025 does (us-forms.test.ts).
  it("print the saver's credit on Schedule 3 line 4, in line 8, and name Form 8880 to attach (SUG-8956)", () => {
    const saver = golden("f8880-ira-single");
    expect(amounts(form(saver, "S3"))).toEqual({ "4": "818", "8": "818" });
    expect(rows(saver, { "4": "S3.4", "8": "S3.8" })).toEqual({ "4": "818", "8": "818" });
    const toAdd = formsToAdd(rules, new Evaluation(rules, saver), "p1").filter(({ form }) => form.startsWith("Form 8880"));
    expect(toAdd.map(({ form }) => form)).toEqual(["Form 8880, Credit for Qualified Retirement Savings Contributions"]);
    // Over line 9's limit there is no credit: no row 4, and no Form 8880 named.
    const over = golden("f8880-w2-code-d-1-over");
    expect(line(over, "S3.4")).toBe("0");
    expect(amounts(form(over, "S3"))["4"]).toBeUndefined();
    expect(formsToAdd(rules, new Evaluation(rules, over), "p1").filter(({ form }) => form.startsWith("Form 8880"))).toEqual([]);
  });

  it("attach Form 6251 whenever line 7 is more than line 10, an AMT of 0 included (incident SUG-8926)", () => {
    expect(form(golden("abroad-election-6251-amt-zero"), "F6251")).toBeTruthy();
    expect(line(golden("abroad-election-6251-amt-zero"), "F6251.11")).toBe("0");
    expect(form(golden("abroad-election-6251-line8-over-line7"), "F6251")).toBeTruthy();
    expect(form(golden("abroad-election-6251-line7-equals-line10"), "F6251")).toBeUndefined();
  });

  // Who Must File, item 4 (Instructions for Form 6251 (2026)), tax check SUG-13847 F1: lines 2c through 3 negative (the
  // 37% bracket's limit on line 3) and line 7 more than line 10 without them. Line 3 is 0 on the abroad case, so item 4
  // doesn't reach it.
  it("attach Form 6251 when line 7 would be more than line 10 without lines 2c through 3 (Who Must File, item 4)", () => {
    const item4 = golden("amt-item4-dividends-itemized-limit");
    expect(Object.fromEntries(["F6251.3", "F6251.7", "F6251.10", "F6251X.4", "F6251X.7"].map((id) => [id, line(item4, id)]))).toEqual({
      "F6251.3": "-2953.8",
      "F6251.7": "224531.69",
      "F6251.10": "224795.77",
      "F6251X.4": "1018253.8",
      "F6251X.7": "225358.75",
    });
    expect(form(item4, "F6251")).toBeTruthy();
    expect(amounts(form(item4, "F6251"))).toMatchObject({ "3": "-2953.8", "7": "224531.69", "10": "224795.77" });
    expect(line(item4, "F6251.11")).toBe("0");
    expect(line(golden("abroad-election-6251-line7-equals-line10"), "F6251.3")).toBe("0");
  });

  it("attach Form 8960 whenever modified AGI is over the threshold, with lines 12, 16 and 17 at 0 without investment income", () => {
    const over = golden("f8960-magi-over-no-nii");
    expect(line(over, "F8960.17")).toBe("0");
    expect(amounts(form(over, "F8960"))).toMatchObject({ "12": "0", "16": "0", "17": "0" });
  });

  it("print Schedule C and Schedule 1 at break-even (SUG-8944), and Schedule D's line 17 only when line 16 is a gain (SUG-8945)", () => {
    const even = golden("s1a-business-tips-zero-profit");
    expect([line(even, "SC.1"), line(even, "SC.31")]).toEqual(["5000", "0"]);
    expect(amounts(form(even, "SC"))).toMatchObject({ "29": "0", "31": "0" });
    expect(amounts(form(even, "S1"))["3"]).toBe("0");
    const loss = golden("capital-loss-separate");
    expect([marks(form(loss, "SD")).line17Yes, marks(form(loss, "SD")).line17No, marks(form(loss, "SD")).line22No]).toEqual([undefined, undefined, "X"]);
    const gains = golden("capital-gains-broker-joint");
    expect([marks(form(gains, "SD")).line17Yes, marks(form(gains, "SD")).line22Yes, marks(form(gains, "SD")).line22No]).toEqual(["X", undefined, undefined]);
  });

  it("print Form 1116's Part II in the 2026 columns, dated 2026, and Part IV on one copy only", () => {
    const abroad = golden("abroad-feie-hoh");
    const [passive, general] = [form(abroad, "F1116P")!, form(abroad, "F1116G")!];
    const filled = [passive, general].filter((each) => each.amounts.some((amount) => amount.key === "35"));
    expect(filled).toHaveLength(1);
    // Each copy with Canadian tax dates it at the end of 2026, in column (l), and gives it in column (v) and (w).
    expect([Number(line(abroad, "F1116P.9")), Number(line(abroad, "F1116G.9"))].every((tax) => tax > 0)).toBe(true);
    for (const [each, id] of [[passive, "F1116P"], [general, "F1116G"]] as const) {
      expect(marks(each).dateA, id).toBe("12/31/2026");
      expect([amounts(each).otherTaxA, amounts(each).totalTaxA], id).toEqual([line(abroad, `${id}.9`), line(abroad, `${id}.9`)]);
    }
  });

  it("write Form 1116's \"Resident of\" as Canada for someone abroad and as the United States for someone in a state (SUG-11454 §2j)", () => {
    const abroad = golden("abroad-feie-hoh");
    const inState = golden("us-resident-commuter-canadian-wages-form-1116");
    expect([line(abroad, "US.abroad"), line(inState, "US.abroad")]).toEqual(["1", "0"]);
    for (const id of ["F1116P", "F1116G"]) {
      expect([marks(form(abroad, id)).residentOf, marks(form(abroad, id)).residentOfUs], id).toEqual(["Canada", undefined]);
    }
    expect(form(inState, "F1116G")).toBeDefined();
    for (const each of printed(inState).filter((filled) => filled.form.id.startsWith("F1116"))) {
      expect([marks(each).residentOfUs, marks(each).residentOf], each.form.id).toEqual(["United States", undefined]);
    }
  });
});

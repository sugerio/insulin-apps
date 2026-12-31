import type { StateFixture } from "../state-fixtures.ts";

// Maryland's 2026 resident return, Form 502 (rules/us/2026/states/md/; Build SUG-12604, figures SUG-9747).
export default {
  code: "MD",
  name: "Maryland",
  task: "SUG-12604 (figures SUG-9747)",
  years: [2026],
  // SUG-9747 §9.1 (Taxi Lead's Q2): Technical Bulletin No. 26 lets a person fill in the official forms by computer without
  // approval (VI.A.4, VI.A.5), but gives each vendor its own 1D barcode (IV.F, VIII.C.1), exempts from submission only
  // forms without a barcode (VII.B), and the booklet says a computer-prepared form needs advance approval.
  caution: "The Comptroller of Maryland hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Maryland's Form 502",
    "app.us-tax-basics.notOutAgencies": "the Comptroller of Maryland,",
    canadaFromFederal: "Maryland",
  },
  alwaysZero: {
    // Maryland (2026, rules/us/2026/states/md/scope.yaml): each MDSCOPE line is zero, or says what Form 502 doesn't handle
    // (test/engine/maryland.test.ts checks each says so and stops the printing), and Form 502's lines that are 0 in Taxi's
    // scope (Figures SUG-9747 §10.2 and §10.4).
    "MDSCOPE.return": "situations Taxi's Maryland return doesn't handle (ST.scope and Maryland's refusals): zero, or says so",
    "MDSCOPE.additions": "another Maryland addition (Form 502, line 4 or 5): zero, or says so (md-other-additions-refused.json)",
    "MDSCOPE.subtractions": "another Maryland subtraction (Form 502SU, or Form 502 line 10b or 12): zero, or says so (md-other-subtractions-refused.json)",
    "MDSCOPE.credits": "another Maryland credit (Form 502CR or 500CR): zero, or says so (md-other-credits-refused.json)",
    "MDSCOPE.jointArea": "spouses filing jointly who lived in different Maryland counties or taxing areas: zero, or says so (md-joint-two-subdivisions-refused.json)",
    "MDSCOPE.capitalGain": "a capital gain Maryland's additional 2% tax leaves out (Form 502CG, lines 2 to 7): zero, or says so (md-capital-gain-excluded-refused.json)",
    "MDSCOPE.otherLocalTax": "local tax withheld in box 19 of a Form W-2, another place's: zero, or says so (test/engine/maryland.test.ts)",
    "MDSCOPE.pensionPlan": "a pension exclusion when only some of the pensions are, or may be, from an employer's retirement plan (Form 502, line 10a): zero, or says so (test/engine/maryland.test.ts)",
    "MDSCOPE.spouseNoIncome": "a separate return whose spouse had no income (Form 502, filing status 2's \"spouse had no income\"): zero, or says so (test/engine/maryland.test.ts)",
    "MD502.4": "a lump-sum distribution (Form 4972): the federal return doesn't prepare Form 4972",
    "MD502.5": "Maryland's other additions: refused (R-MD1)",
    "MD502.8": "a taxable state or local tax refund: refused on the federal return",
    "MD502.10b": "the ranger exclusion (Worksheet 13E): refused (R-MD2)",
    "MD502.12": "income received as a nonresident: part-year residents are refused (ST.scope)",
    "MD502.21b": "the recapture of the student loan debt relief credit: refused with the credit (R-MD3)",
    "MD502.26": "business tax credits (Form 500CR), filed electronically only: refused (R-MD3)",
    "MD502.32": "the credit for local tax paid to another state (Form 502CR Part BB): income another state taxes is refused (ST.scope)",
    "MD502.43": "a nonresident's real property sale (Form MW506NRS): Taxi's Form 502 is a full-year resident's",
    "MD502.50": "an overpayment applied to next year's estimated tax: left to the person (disclosures)",
    "MD502.52": "interest on underpaid estimated tax (Form 502UP): the Comptroller of Maryland works it out (a note says so)",
    "MD502CR.CC7": "the refundable child and dependent care credit (Worksheet 21B): 32% of a federal credit the federal tax limits stays under Form 502's tax in Taxi's scope (Figures SUG-9747 §6; test/engine/maryland.test.ts works its formula)",
    "DEP.mdChildDisabled": "a dependant 6 to 16 with a disability, for the Maryland child tax credit: no golden case has one (test/engine/maryland.test.ts)",
    "MDR.rest": "the part of a couple's federal AGI that neither spouse's own items, capital share or dependent care benefits account for: no golden case has any",
    "MDR.ownCareBenefits": "a spouse's taxable dependent care benefits (Form 1040, line 1e) on a joint Form 502: no golden case has any (test/engine/maryland.test.ts)",
    "MDR.ownStudentLoan": "a spouse's part of a joint student loan interest deduction, for the two-income subtraction: no joint golden case has one (test/engine/maryland.test.ts)",
    "MDR.coupleStudentLoan": "a joint student loan interest deduction, for the two-income subtraction: no joint golden case has one (test/engine/maryland.test.ts)",
    "MDR.coupleCapital": "a joint return's capital gain or loss, for the two-income subtraction: no joint golden case has one (test/engine/maryland.test.ts)",
  },
} satisfies StateFixture;

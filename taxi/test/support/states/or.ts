import type { StateFixture } from "../state-fixtures.ts";

// Oregon's 2026 resident return, Form OR-40 (rules/us/2026/states/or/; Build SUG-12285, figures SUG-11011).
export default {
  code: "OR",
  name: "Oregon",
  task: "SUG-12285 (figures SUG-11011)",
  years: [2026],
  // OAR 150-314-0169 (SUG-11011 §9.1): "Substitute forms must be approved by the department prior to use" ((7)(a)), with
  // a 2-D barcode on software-generated ones ((4)(e)), and no exception published for DOR's own form filled in by software.
  caution: "The Oregon Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Oregon's Form OR-40",
    notOutDepartmentOfRevenue: "Oregon",
    canadaFromFederal: "Oregon",
    canadaOwnRule:
      "Oregon may subtract Canada's tax on that income, as any foreign income tax (Schedule OR-ASC, code 311), up to what its subtraction of your federal tax leaves of $8,750 ($4,375 filing separately), and gives no credit for it, so Taxi refuses Oregon's return with any foreign income tax unless that subtraction is already $8,750 ($4,375);",
  },
  // The residency question, which has no default, for an Oregon resident from 2026 (SUG-12285), and Oregon's own
  // questions, for the community property cases test/engine/us-2026.test.ts works out a year on.
  rerun: { answers: { livedInStateAllYear: true }, questions: /^or[A-Z]/ },
  alwaysZero: {
    // Oregon (2026, rules/us/2026/states/or/): each ORSCOPE line is zero, or says what Form OR-40 doesn't handle
    // (test/engine/oregon.test.ts checks each says so and stops the printing), and the lines that are 0 in Taxi's scope
    // (Figures SUG-11011 §10).
    "ORSCOPE.return": "situations Taxi's Oregon return doesn't handle (ST.scope and Oregon's refusals): zero, or says so",
    "ORSCOPE.care": "Oregon's working family household and dependent care credit (R-OR1): zero, or says so",
    "ORSCOPE.adjustments": "an Oregon addition, subtraction or credit Taxi doesn't work out (R-OR2): zero, or says so",
    "ORSCOPE.retirementCredit": "Oregon's retirement income credit (R-OR4): zero, or says so",
    "ORSCOPE.kidsReleased": "the Kids Credit of a parent who released a child's exemption (R-OR5): zero, or says so",
    "ORSCOPE.itinEic": "Oregon's earned income credit for ITIN filers (R-OR6): zero, or says so",
    "ORSCOPE.itemizedLimit": "the federal limit on itemized deductions in the 37% bracket on Schedule OR-A (R-OR7): zero, or says so",
    "ORSCOPE.canadaTax": "foreign income tax, which Oregon may subtract (code 311): zero, or says so (test/engine/oregon.test.ts)",
    "DEP.orReleasedYoung": "a child five or younger whose exemption the filer released, which R-OR5 refuses: no golden case has one (test/engine/oregon.test.ts)",
    "DEP.orNoSsnChild": "a qualifying child without a Social Security number, which R-OR6 refuses: no golden case has one (test/engine/oregon.test.ts)",
    "ORFTW.2": "the excess advance premium tax credit: Taxi's federal return refuses the marketplace",
    "ORFTW.7": "the refundable adoption credit: not in Taxi's federal scope",
    "ORFTW.8": "the premium tax credit: Taxi's federal return refuses the marketplace",
    "OR40.12": "an Oregon income tax refund in federal income: Taxi's federal return refuses it",
    "OR40.32": "the kicker: none for 2026",
    "ORKC.3": "losses over $20,000 and excluded foreign earned income: 0 in Taxi's scope, where a Schedule C loss is refused federally, a capital loss is at most $3,000 and an exclusion of foreign earned income means a part-year resident (test/engine/oregon.test.ts)",
    "OR.severeSpouse": "a spouse's severe disability box on a joint return: no golden case has one (test/engine/oregon.test.ts)",
    "OR.spouseNoIncome": "a spouse filing separately with no income: no golden case has one (test/engine/oregon.test.ts)",
    "OR.separateSpouse": "filing separately, the couple's deductions if the spouse alone itemizes: no golden case has a spouse with Schedule OR-A (test/engine/oregon.test.ts)",
    "OR.ownItin": "an ITIN in place of a Social Security number, for Oregon's note: no golden case has one with an ITIN entered (test/engine/oregon.test.ts)",
    "OR.itin": "the note to write an ITIN where Form OR-40 asks for a Social Security number: no golden case has one (test/engine/oregon.test.ts)",
  },
} satisfies StateFixture;

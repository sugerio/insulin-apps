import type { StateFixture } from "../state-fixtures.ts";

// Michigan's 2026 resident return, Form MI-1040 with Schedule 1, Schedule W and Form 4884 (rules/us/2026/states/mi/;
// Build SUG-9750, figures SUG-9734), printed on the Michigan Department of Treasury's own 2026 forms.
export default {
  code: "MI",
  name: "Michigan",
  task: "SUG-9750 (figures SUG-9734)",
  years: [2026],
  // RAB 1994-2: Treasury's Policy ET-03066 "Sets forth the procedure for required review and approval of substitute
  // forms" (substitute printed, computer-prepared and computer-generated forms); Form 3015 (Rev. 02-26), §2.6: software
  // producing computer-generated forms "must support e-file for all Michigan … forms that are included" (SUG-9734 §9.1).
  caution: "The Michigan Department of Treasury hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Michigan's Form MI-1040",
    printed: "Michigan's",
    "app.getting-started.printedForms": "Michigan's",
    printedDownload: "Michigan's forms for a Michigan return",
    "overview.alsoPrepares": "Michigan's (Form MI-1040, with Schedule 1, Schedule W and Form 4884, printed on the Michigan Department of Treasury's own 2026 forms)",
    canadaFromFederal: "Michigan",
    canadaCreditProvince: "Michigan",
  },
  alwaysZero: {
    // Michigan (2026, rules/us/2026/states/mi/scope.yaml): each MISCOPE line is zero, or says what the MI-1040 doesn't
    // handle (test/engine/michigan.test.ts checks each says so and stops the printing).
    "MISCOPE.return": "situations Taxi's Michigan return doesn't handle (ST.scope and Michigan's refusals): zero, or says so",
    "MISCOPE.retirement": "retirement benefits Michigan treats apart from its general limit (R-MI1): zero, or says so (test/engine/michigan.test.ts)",
    "MISCOPE.additions": "other Michigan additions, Schedule 1 lines 3 to 9 (R-MI2): zero, or says so (test/engine/michigan.test.ts)",
    "MISCOPE.subtractions": "other Michigan subtractions (R-MI3): zero, or says so (test/engine/michigan.test.ts)",
    "MISCOPE.credits": "Michigan credits Taxi doesn't work out (R-MI4): zero, or says so (test/engine/michigan.test.ts)",
    "MISCOPE.bondInterest": "an answer for the interest Michigan doesn't tax over the person's tax-exempt interest: zero, or says so (test/engine/michigan.test.ts)",
    "MISCOPE.canadaTax": "a Canadian province's tax the federal foreign tax credit leaves unused (R-MI5): zero, or says so (test/engine/us-2026-foreign-income-states.test.ts)",
  },
} satisfies StateFixture;

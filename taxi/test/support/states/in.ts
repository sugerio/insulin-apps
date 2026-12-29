import type { StateFixture } from "../state-fixtures.ts";

// Indiana's 2026 resident return, Form IT-40 with Schedule CT-40's county tax (rules/us/2026/states/in/; Build
// SUG-11856, figures SUG-9746), printed on the Indiana Department of Revenue's own forms.
export default {
  code: "IN",
  name: "Indiana",
  task: "SUG-11856 (figures SUG-9746)",
  years: [2026],
  // SUG-9746 §9.1: DOR certifies vendors' "Individual: Substitute Forms", IT-40 packet included, on its Certified
  // Software Developers page, and its Portal Guide for Software Vendors has them submit their substitute forms' PDFs for
  // review.
  caution: "The Indiana Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Indiana's Form IT-40",
    printed: "Indiana's",
    "app.getting-started.printedForms": "Indiana's",
    printedDownload: "Indiana's for an Indiana return",
    "overview.alsoPrepares": "Indiana's (Form IT-40, printed on the Indiana Department of Revenue's own 2026 forms)",
    canadaFromFederal: "Indiana",
    canadaCreditAny: "Indiana",
  },
  alwaysZero: {
    // Indiana (2026, rules/us/2026/states/in/scope.yaml): each INSCOPE line is zero, or says what Form IT-40 doesn't
    // handle (test/engine/indiana.test.ts checks each says so and stops the printing); and the lines no golden case of
    // SUG-9746 makes non-zero, each tested there.
    "IN.scope": "situations Taxi's Indiana return doesn't handle (ST.scope and R-IN1 to R-IN8): zero, or says so",
    "INSCOPE.addBacks": "another Indiana add-back (Schedule 1, lines 1, 2, 4 to 6; R-IN1): zero, or says so",
    "INSCOPE.deductions": "another Indiana deduction (Schedule 2, lines 9 to 11; R-IN2): zero, or says so (in-other-deduction-refused.json)",
    "INSCOPE.credits": "another Indiana credit (Schedules 5 and 6, IN-OCC; R-IN3): zero, or says so",
    "INSCOPE.recapture": "a 529 or ABLE credit taken back (Schedule IN-CR; R-IN5): zero, or says so",
    "INSCOPE.localTax": "a city or county income tax paid outside Indiana (R-IN4): zero, or says so (in-local-tax-outside-refused.json)",
    "INSCOPE.counties": "spouses filing jointly in two Indiana counties on January 1 (R-IN6): zero, or says so (in-joint-two-counties-refused.json)",
    "INSCOPE.foreignTax": "income tax paid to another country (R-IN7): zero, or says so (in-foreign-tax-refused.json)",
    "INSCOPE.spouseNoIncome": "a spouse with no gross income on a return that isn't joint (R-IN8): zero, or says so (in-*-spouse-no-income-refused.json)",
    "IN.ownExemptNotAdded": "tax-exempt interest Indiana doesn't add back (Indiana's own, before 2012, the territories'): no golden case has one (test/engine/indiana.test.ts)",
    "IN.ownGuardPay": "National Guard pay on the filer's own W-2: in-military-joint.json has it on the spouse's, which INS2.621 adds (test/engine/indiana.test.ts)",
    "IN.spouseBlind": "a blind spouse on a joint IT-40: no golden case has one (test/engine/indiana.test.ts)",
    "IN.codesStatement": "more than three Schedule 2 line 11 codes, the rest listed on a statement (a form to add): no golden case has one (test/engine/indiana.test.ts)",
    "INS6.6code3": "all three of Schedule 6 line 6's codes: no golden case has them (test/engine/indiana.test.ts)",
    "INS6.6amount3": "all three of Schedule 6 line 6's codes: no golden case has them (test/engine/indiana.test.ts)",
    "IN.penaltyNote": "an IT-40 owing $1,000 or more (Schedule IT-2210 named): no golden case owes that much (test/engine/indiana.test.ts)",
  },
} satisfies StateFixture;

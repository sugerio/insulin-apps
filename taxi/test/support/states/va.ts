import type { StateFixture } from "../state-fixtures.ts";

// Virginia's 2026 resident return, Form 760 (rules/us/2026/states/va/; Build SUG-7134, figures SUG-7126), printed on
// Virginia's own 2026 forms (SUG-10759).
export default {
  code: "VA",
  name: "Virginia",
  task: "SUG-7134 (figures SUG-7126)",
  years: [2026],
  // Its 2026 Tax Software Provider Letter of Intent (SUG-10745's verdicts, SUG-10757).
  caution: "The Virginia Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Virginia's Form 760",
    printed: "Virginia's",
    "app.getting-started.printedForms": "Virginia's",
    printedDownload: "Virginia's forms for a Virginia return",
    "overview.alsoPrepares": "Virginia's return (Form 760, printed on Virginia's own 2026 forms)",
    canadaFromFederal: "Virginia",
  },
  alwaysZero: {
    // Virginia (2026): each VA.scope line is zero, or says what Virginia's return doesn't handle (test/engine/us-2026-va.test.ts).
    "VA.scope": "situations Virginia's return doesn't handle: zero, or says so",
    "VA.scopeCredits": "a Virginia credit on Schedule CR: zero, or says so",
    "VA.scopeSubtractions": "income Virginia subtracts that Taxi doesn't work out: zero, or says so",
    "VA.scopeChoice": "a choice between Virginia's age benefits and its low-income credits: zero, or says so",
    "VA.scopePublicBenefit": "a federal earned income credit with Schedule 3-A's public benefit taken back: zero, or says so",
  },
} satisfies StateFixture;

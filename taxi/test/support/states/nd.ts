import type { StateFixture } from "../state-fixtures.ts";

// North Dakota's 2026 resident return, Form ND-1 (rules/us/2026/states/nd/; Build SUG-12326, figures SUG-11027).
export default {
  code: "ND",
  name: "North Dakota",
  task: "SUG-12326 (figures SUG-11027)",
  years: [2026],
  // SUG-11027 §9.1: the Office of State Tax Commissioner's only public words, on its Software Developer page, put
  // substitute forms behind an approved Letter of Intent, and say nothing of software that fills in its own published Form
  // ND-1.
  caution: "The North Dakota Office of State Tax Commissioner hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "North Dakota's Form ND-1",
    "app.us-tax-basics.notOutAgencies": "the North Dakota Office of State Tax Commissioner,",
    canadaOwnRule: "North Dakota's Form ND-1 takes interest and dividends paid in Canada from the federal return, and refuses a Canadian employer's wages;",
  },
  alwaysZero: {
    // North Dakota (2026, rules/us/2026/states/nd/scope.yaml): each NDSCOPE line is zero, or says what Form ND-1 doesn't
    // handle (test/engine/north-dakota.test.ts checks each says so and stops the printing; Figures SUG-11027 §10.3).
    "NDSCOPE.return": "situations Taxi's North Dakota return doesn't handle (ST.scope, a Canadian employer's wages and North Dakota's refusals): zero, or says so",
    "NDSCOPE.adjustments": "North Dakota's other additions and subtractions (Schedule ND-1SA, Form ND-1 lines 2 and 7): zero, or says so (nd-other-adjustments-refused.json)",
    "NDSCOPE.credits": "North Dakota's other credits (Schedule ND-1TC): zero, or says so (nd-other-credits-refused.json)",
    "NDSCOPE.creditMaximum": "a marriage penalty credit before the maximum over 2025's $312, while 2026's isn't published: zero, or says so (nd-marriage-penalty-credit-313-refused.json)",
    "NDSCOPE.creditMilitary": "the marriage penalty credit with lines 9, 11 or 14 subtracted, where the worksheet and the statute disagree: zero, or says so (nd-marriage-penalty-both-military-refused.json)",
  },
} satisfies StateFixture;

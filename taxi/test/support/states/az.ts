import type { StateFixture } from "../state-fixtures.ts";

// Arizona's 2026 resident return, Form 140 (rules/us/2026/states/az/; Build SUG-6859, figures SUG-9738), printed on the
// Arizona Department of Revenue's own 2026 forms.
export default {
  code: "AZ",
  name: "Arizona",
  task: "SUG-6859 (figures SUG-9738)",
  years: [2026],
  // GTP 96-2 §2, its advance approval of computer-generated forms (SUG-10770, SUG-6859).
  caution: "The Arizona Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Arizona's Form 140",
    printed: "Arizona's",
    "app.getting-started.printedForms": "Arizona's",
    printedDownload: "Arizona's Form 140 for an Arizona return",
    "overview.alsoPrepares": "Arizona's (Form 140, printed on the Arizona Department of Revenue's own 2026 forms)",
    canadaFromFederal: "Arizona",
    canadaCreditAny: "Arizona",
  },
  alwaysZero: {
    // Arizona (2026, rules/us/2026/states/az/scope.yaml): each AZSCOPE line is zero, or says what Form 140 doesn't handle
    // (test/engine/arizona.test.ts).
    "AZSCOPE.return": "situations Taxi's Arizona return doesn't handle: zero, or says so",
    "AZSCOPE.separate": "a married person filing apart from their spouse in Arizona, a community property state: zero, or says so (az-married-filing-separately.json)",
    "AZSCOPE.own": "Arizona additions, subtractions, exemptions and credits Form 140 doesn't cover: zero, or says so",
    "AZSCOPE.creditForm": "an Arizona credit claimed with Form 301, by its form: zero, or says so",
    "AZSCOPE.excise": "a household where someone else claims the credit for increased excise taxes too: zero, or says so",
    "AZSCOPE.exciseJoint": "a joint return's credit for increased excise taxes where someone claims one spouse as a dependent: zero, or says so",
    "AZSCOPE.care": "care given in one year and paid for in another, for line X: zero, or says so (az-care-paid-next-year.json)",
    "AZSCOPE.canadaTax": "Canada's tax on income from Canada, which Arizona may credit (Form 309): zero, or says so (us-2026 az-commuter-canadian-wages-canada-tax-refused.json, az-canadian-dividends-canada-tax-refused.json)",
  },
} satisfies StateFixture;

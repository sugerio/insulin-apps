import type { StateFixture } from "../state-fixtures.ts";

// New York: its 2025 return (rules/us/2025/new-york.yaml, declared in rules/us/2025/states.yaml) and its 2026 rules, in
// their own folder (rules/us/2026/states/ny/, SUG-4238, from SUG-4232's figures and SUG-9483's recheck), which replace
// 2025's entry; from SUG-12313 (figures SUG-12306), its 2026 nonresident return, Form IT-203 (nonresident.yaml), and from
// SUG-12315 a part-year resident's (part-year.yaml), and from SUG-12317 a resident's credit for another state's tax on
// wages, Form IT-112-R (it112r.yaml).
export default {
  code: "NY",
  name: "New York",
  task: "SUG-4238 (its 2026 folder; figures SUG-4232, SUG-9483)",
  years: [2025, 2026],
  files: ["us/2025/new-york.yaml"],
  // The Department of Taxation and Finance approves the forms software prints (its Pub 75, SUG-8457).
  caution: "The New York State Department of Taxation and Finance hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "New York's Form IT-201",
    "app.us-tax-basics.notOutAgencies": "New York's Department of Taxation and Finance,",
    printed: "New York's that are out",
    "app.getting-started.printedForms": "those of New York's that are out (all but Forms IT-201 and IT-203)",
    printedDownload: "New York's that are out for a New York return",
    canadaCreditProvince: "New York",
  },
  alwaysZero: {
    // New York: each NYSCOPE line is zero, or says what the New York return doesn't handle (test/engine/new-york.test.ts).
    "NYSCOPE.return": "situations the New York return doesn't handle yet: zero, or says so",
    "NYSCOPE.careIndividuals": "someone New York's 2026 care credit may count differently from Form 2441: zero, or says so (ny-care-*-refused.json)",
    "NYSCOPE.residency": "a nonresident or part-year resident of New York (Form IT-203): zero, or says so",
    "NYSCOPE.locality": "a part-year New York City or Yonkers resident, a resident of both cities, or spouses in different places: zero, or says so (test/engine/new-york-city.test.ts)",
    "NYSCOPE.adjustments": "other New York additions and subtractions (Form IT-225): zero, or says so",
    "NYSCOPE.withholding": "state or local tax withheld for another state or place, or New York tax on a 1099-INT, 1099-DIV or 1099-NEC: zero, or says so",
    "NYSCOPE.mctmt": "self-employment earnings inside and outside the MCTMT zones (Form IT-203-A): zero, or says so",
    "NYSCOPE.realProperty": "the real property tax credit (Form IT-214): zero, or says so",
    "NYSCOPE.itemized": "IT-196's long-term care premiums over the medical expenses they are part of, and a New York City resident's gift to the Charitable Gifts Trust Fund: zero, or says so (test/engine/new-york.test.ts, nyc-gifts-trust-fund-refused.json)",
    "NYSCOPE.bondInterest": "Build America Bond interest more than the taxable interest it is part of: zero, or says so (test/engine/new-york-city.test.ts)",
    "NYSCOPE.care": "a married head of household's New York care credit, which isn't settled: zero, or says so (test/engine/new-york.test.ts)",
    "NYSCOPE.pension": "a pension from a nonqualified plan (Schedule 1, line 8t) at 59½ or older, with the line 29 exclusion under $20,000, income as the beneficiary of more than one person, and line 29's amounts more than what they are part of: zero, or says so (w2-box11-nqdc-new-york-59-refused.json, ny-beneficiary-several-decedents-refused.json, new-york.test.ts)",
    "NYSCOPE.canadaTax": "a Canadian province's tax on wages the federal foreign tax credit leaves unused (Form IT-112-C): zero, or says so (us-2026 ny-commuter-canadian-wages-province-tax-refused.json)",
    "NYS.ownOtherLocalTax": "local tax withheld for a place other than New York City or Yonkers: zero, or NYSCOPE.withholding says so",
    "NYS.own1099Withheld": "New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC, which no New York form takes to line 72: zero, or NYSCOPE.withholding says so",
    // Form IT-203 (SUG-12313): each NYNRSCOPE line is zero, or says what the nonresident return doesn't handle
    // (test/engine/new-york-nonresident.test.ts).
    "NYNRSCOPE.return": "situations New York's nonresident return (Form IT-203) doesn't handle yet: zero, or says so",
    "NYNRSCOPE.residency": "a statutory resident of New York State, who files Form IT-201: zero, or says so",
    "NYNRSCOPE.wages": "wages Form IT-203 can't take as Taxi works it out, and the Yonkers nonresident earnings tax (Form Y-203): zero, or says so",
    "NYNRSCOPE.income": "income and adjustments whose New York part Form IT-203 needs and Taxi doesn't work out: zero, or says so",
    "NYNRSCOPE.withholding": "New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC, on Form IT-203: zero, or says so",
    "NYNR.ownWagesRefused": "a person's wages Form IT-203 can't take as Taxi works it out: zero, or NYNRSCOPE.wages says so",
    "NYNR.ownScheduleARefused": "a Schedule A Taxi refuses whatever its days (a second New York job, or a joint return's spouse's): zero, or NYNRSCOPE.wages says so",
    "NYNR.ownNyLinesAlone": "a New York line of a Form W-2 entered without the federal boxes: zero, or NYNRSCOPE.wages says so",
    "IT203B.1f": "Form IT-203-B's other nonworking days, 0 in the figures' cases (SUG-12306): test/engine/new-york-nonresident.test.ts works Schedule A out with them",
    // A part-year resident's Form IT-203 (SUG-12315): each NYPYSCOPE line is zero, or says what the part-year return
    // doesn't handle (test/engine/new-york-part-year.test.ts).
    "NYPYSCOPE.return": "situations a part-year resident's Form IT-203 doesn't handle yet: zero, or says so",
    "NYPYSCOPE.joint": "a joint Form IT-203 with a part-year resident spouse: zero, or says so",
    "NYPYSCOPE.periods": "a part-year resident who lived in three states, or in New York twice: zero, or says so",
    "NYPYSCOPE.locality": "a New York City or Yonkers resident for part of the year (Form IT-360.1): zero, or says so",
    "NYPYSCOPE.income": "a part-year resident's income other than wages and interest, adjustments, New York modifications or a Canadian employer's wages: zero, or says so",
    "NYPYSCOPE.amounts": "a part-year resident's entries more than the federal amounts: zero, or says so",
    "NYPYSCOPE.accrued": "pay or interest that accrued at the move and is received only after the year (Tax Law 639): zero, or says so",
    "NYPYSCOPE.otherState": "wages of the resident period another state taxed (Form IT-112-R): zero, or says so",
    "NYPYSCOPE.forms": "a part-year resident's form that names no state, or a Form 1099 with another state's tax: zero, or says so",
    "NYPYSCOPE.eic": "a part-year resident's New York earned income credit, whose refundable part isn't worked out: zero, or says so",
    "NYSCOPE.partYearSpouse": "a couple filing jointly, one a New York resident all year and the other part of it: zero, or says so (test/engine/new-york-part-year.test.ts)",
    "IT203PY.2c": "interest has no New York source in the nonresident period (Figures SUG-12306 §3): always 0, as the part-year worksheet's column C line 2",
    // Form IT-112-R (SUG-12317): each NYSCOPE.it112r line is zero, or says what the resident credit doesn't take
    // (test/engine/new-york-it112r.test.ts).
    "NYSCOPE.it112r": "what New York's Form IT-112-R doesn't take: zero, or says so",
    "NYSCOPE.it112rStates": "wages taxed by two or more other states, one Form IT-112-R each: zero, or says so",
    "NYSCOPE.it112rOtherTax": "state tax withheld on a W-2 for a state whose tax no credit counts, such as Texas: zero, or says so",
    "NYSCOPE.it112rWages": "another state's tax withheld with no wages reported to it: zero, or says so",
    "NYSCOPE.it112rIncome": "income other than wages the other state taxed, by the amounts: zero, or says so",
    "NYSCOPE.it112rOtherIncome": "income other than wages the other state taxed, as answered: zero, or says so",
    "NYSCOPE.it112rWorkOutside": "wages the other state taxed for work done outside it (a convenience of the employer rule), as answered: zero, or says so",
    "NYSCOPE.it112rDual": "a resident of the other state under its own law too (dual residency status): zero, or says so",
    "NYSCOPE.it112rAdjustments": "federal adjustments the other state may allow that could change the credit: zero, or says so",
    // Column A holds Form IT-201's lines, of which the figures' two IT-112-R cases (wages and interest) have only lines 1
    // and 2 (SUG-12306 §12); test/engine/new-york-it112r.test.ts makes line 17 (an IRA deduction), line 32 (the household
    // credit) and line 36 (payments over the tax) non-zero.
    "IT112R.3a": "Form IT-112-R, column A, line 3: IT-201's line 3, dividends, which the figures' cases don't have",
    "IT112R.6a": "Form IT-112-R, column A, line 6: IT-201's line 6, a business, which the figures' cases don't have",
    "IT112R.7a": "Form IT-112-R, column A, line 7: IT-201's line 7, capital gains, which the figures' cases don't have",
    "IT112R.9a": "Form IT-112-R, column A, line 9: IT-201's line 9, IRA distributions, which the figures' cases don't have",
    "IT112R.10a": "Form IT-112-R, column A, line 10: IT-201's line 10, pensions, which the figures' cases don't have",
    "IT112R.14a": "Form IT-112-R, column A, line 14: IT-201's line 15, social security, which the figures' cases don't have",
    "IT112R.15a": "Form IT-112-R, column A, line 15: IT-201's line 16, other income, which the figures' cases don't have",
    "IT112R.17a": "Form IT-112-R, column A, line 17: IT-201's line 18, federal adjustments, which the figures' cases don't have (new-york-it112r.test.ts has an IRA deduction)",
    "IT112R.19a": "Form IT-112-R, column A, line 19: New York's additions less its subtractions, which the figures' cases don't have",
    "IT112R.32": "Form IT-112-R, line 32: the household credit, which the figures' cases' incomes are too high for (new-york-it112r.test.ts has one)",
    "IT112R.36": "Form IT-112-R, line 36: the other state's overpayment, 0 in the figures' cases (new-york-it112r.test.ts has one)",
  },
} satisfies StateFixture;

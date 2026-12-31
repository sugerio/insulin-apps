import type { StateFixture } from "../state-fixtures.ts";

// Mississippi's 2026 resident return, Form 80-105 (rules/us/2026/states/ms/; Build SUG-12281, figures SUG-11017), its
// entries listed for the Department's own fill-in forms, not printed.
export default {
  code: "MS",
  name: "Mississippi",
  task: "SUG-12281 (figures SUG-11017)",
  years: [2026],
  // 35 Miss. Admin. Code Pt. I, 03-102 makes any "computer produced/programmed" form a substitute form the Department
  // approves each year, with a $25 penalty per form (03-107) (SUG-11017 §9.1). Its 2026 forms aren't out.
  listed: { agency: "the Mississippi Department of Revenue", site: "dor.ms.gov", forms: [] },
  docs: {
    returnForm: "Mississippi's Form 80-105",
    notOutDepartmentOfRevenue: "Mississippi",
    listedPossessive: "Mississippi's",
    "how-it-works.listedNotOut": "Mississippi's",
    canadaOwnRule: "Mississippi takes the interest and dividends from the federal return, and refuses a Canadian employer's wages, as it takes wages from Forms W-2 alone;",
  },
  alwaysZero: {
    // Mississippi (2026, rules/us/2026/states/ms/scope.yaml): each MSSCOPE line is zero, or says what the Form 80-105
    // doesn't handle (test/engine/mississippi.test.ts checks each says so and stops the printing). The Form 80-105's lines
    // that are 0 in Taxi's scope (SUG-11017 §10.3: lines 18, 22, 26, 27, 30, 32, 33, 36, 41, 42, 45, 47, 48, 51 to 54, 58,
    // 60 and 62 to 64, and Form 80-108 lines 6 and 7a to 7c) aren't defined, so they aren't listed here.
    "MSSCOPE.return": "situations Taxi's Mississippi return doesn't handle (ST.scope, a Canadian employer's wages and Mississippi's refusals): zero, or says so",
    "MSSCOPE.income": "other Mississippi income (Form 80-108, Schedule N): zero, or says so (ms-other-income-refused.json)",
    "MSSCOPE.exclusions": "income Mississippi leaves out that Taxi doesn't work out: zero, or says so (ms-other-exclusions-refused.json)",
    "MSSCOPE.adjustments": "other Mississippi adjustments (Form 80-105, lines 51 to 64): zero, or says so (ms-other-adjustments-refused.json)",
    "MSSCOPE.credits": "a Mississippi credit other than the dependent care credit (Form 80-401): zero, or says so (ms-other-credits-refused.json)",
    "MSSCOPE.itemizedLimit": "itemized deductions limited for the 37% bracket on a return that itemizes: zero, or says so (ms-itemized-limit-refused.json)",
    "MSSCOPE.retirement": "a distribution that isn't retirement income Mississippi exempts: zero, or says so (ms-not-retirement-income-refused.json)",
    "MSSCOPE.spouse": "a separate return Taxi can't work out the couple's exemptions for (a spouse who didn't live in Mississippi all year, or who is or may be a head of family): zero, or says so (ms-spouse-nonresident-refused.json, ms-separate-apart-all-year-refused.json)",
    "MSSCOPE.salt": "state and local taxes over the federal limit with real estate or personal property taxes: zero, or says so (ms-salt-cap-property-tax-refused.json)",
    "MSSCOPE.careBenefits": "a combined return's taxable dependent care benefits Taxi can't give to one spouse: zero, or says so (ms-care-benefits-both-spouses-refused.json)",
    "MSSCOPE.nqdc": "a W-2 deferred compensation pension Taxi can't find in box 16: zero, or says so (ms-nqdc-pension-box16-short-refused.json)",
    // SUG-11017 §10.3: no us-2026 base case has a spouse with a code 1 distribution on a joint return; Column A's rule is
    // ms-early-distribution.json's, and test/engine/mississippi.test.ts works Column B's.
    "MS105.46B": "a spouse's early distribution in Column B of a combined return (Form 80-105, line 46): no golden case has one; test/engine/mississippi.test.ts works it out",
  },
} satisfies StateFixture;

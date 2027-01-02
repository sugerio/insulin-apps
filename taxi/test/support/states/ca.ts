import type { StateFixture } from "../state-fixtures.ts";

// California: its 2025 return (rules/us/2025/california.yaml, declared in rules/us/2025/states.yaml) and its 2026 rules,
// in their own folder (rules/us/2026/states/ca/, SUG-4238, from SUG-4232's figures), which replace 2025's entry.
export default {
  code: "CA",
  name: "California",
  task: "SUG-4238 (its 2026 folder; figures SUG-4232)",
  years: [2025, 2026],
  files: ["us/2025/california.yaml"],
  // The Franchise Tax Board approves the forms software prints (FTB Pub 1345, SUG-8457).
  caution: "The Franchise Tax Board hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "California's Form 540",
    "app.us-tax-basics.notOutAgencies": "California's Franchise Tax Board,",
    canadaFromFederal: "California",
  },
  writtenYears: {
    "questions.caMovingOrAlimony": "alimony under an agreement made on or before December 31, 2025: FTB's date",
  },
  alwaysZero: {
    // California: each CALSCOPE line is zero, or says what the California return doesn't handle (test/engine/california.test.ts).
    "CALSCOPE.return": "situations the California return doesn't handle yet: zero, or says so",
    "CALSCOPE.agiLimitation": "a 2026 federal AGI over 2025's AGI limitation amount while 2026's isn't published: zero, or says so (ca-amt-property-tax.json, ca-high-income-itemized.json)",
    "CALSCOPE.residency": "a nonresident or part-year resident of California (Form 540NR): zero, or says so",
    "CALSCOPE.withholding": "state tax withheld for another state: zero, or says so",
    "CALSCOPE.coverage": "the health coverage penalty (FTB 3853): zero, or says so",
    "CALSCOPE.youngChild": "the Young Child Tax Credit with no earned income: zero, or says so",
    "CALSCOPE.militaryPay": "a Form 1099-R marked as a Form RRB-1099-R, or as a former spouse's share of retired pay at or under the AGI limit: zero, or says so (us-2026 ca-railroad-retirement-refused.json, test/engine/ca-2026-military-retirement.test.ts)",
    "CALSCOPE.hsa": "medical expenses paid from an HSA that Schedule CA, Part II, line 4, column C doesn't take (some not counted under IRC 213, or the limitation's two readings): zero, or says so (us-2026 ca-hsa-medical-*-refused.json)",
    // 2026 (rules/us/2026/states/ca/schedule-ca.yaml): Schedule CA items asked as a yes/no and refused on a Yes (SUG-9214).
    "CALSCOPE.scheduleCa": "Schedule CA (540) items this app doesn't ask about: zero, or says so",
    "CALSCOPE.onlyItemized": "itemized deductions California allows that this app doesn't work out: zero, or says so (us-2026 ca-only-itemized-deductions-refused.json)",
    "CALSCOPE.movingOrAlimony": "moving expenses for a new job, and alimony paid or received, that California counts: zero, or says so (us-2026 ca-moving-expenses-refused.json)",
    "CALSCOPE.usObligations": "dividends and interest from U.S. obligations California doesn't tax: zero, or says so (us-2026 ca-us-obligation-fund-dividends-refused.json)",
    "CALSCOPE.wageDifferences": "wage, business and treaty items California taxes differently: zero, or says so (us-2026 ca-ihss-wages-refused.json)",
    "CALSCOPE.basisDifferences": "a California basis or carryover that differs from the federal one: zero, or says so (us-2026 ca-ira-basis-difference-refused.json)",
    "CALSCOPE.kiddie": "a child's unearned income taxable by California over $2,700 (form FTB 3800): zero, or says so (us-2026 ca-ftb3800-other-state-bonds.json, ca-ftb3800-child-unearned-refused.json)",
    "CALSCOPE.amtiExclusion": "Schedule P line 17 when its two readings give a different AMT or care credit: zero, or says so (us-2026 sp-amti-exclusion-*-refused.json)",
    "CALSCOPE.credits": "Form 540 line 43's Joint Custody and Senior Head of Household credits and the prior year AMT credit (FTB 3510), from 2026: zero, or says so (us-2026 ca-joint-custody-hoh-credit.json, ca-senior-hoh-credit.json, ca-prior-year-amt-credit.json)",
    // FTB 3532 (SUG-9232): no one who passes California's test, or line 5's half days with a spouse in the home.
    "CALSCOPE.f3532": "a California head of household return whose FTB 3532 this app doesn't prepare yet: zero, or says so (us-2026 ca-hoh-divorced-spouse-in-home-refused.json, ca-hoh-child-died-part-life-refused.json, ca-hoh-baby-died-refused.json)",
    "CALSCOPE.f3532Days": "no one qualifies you as head of household under FTB 3532's 183 days or its rule for a birth or death: zero, or says so (us-2026 ca-hoh-child-died-part-life-refused.json, ca-hoh-baby-died-refused.json)",
    "CALSCOPE.f3532SpouseInHome": "FTB 3532's half days with a spouse or former spouse in the home: zero, or says so (us-2026 ca-hoh-divorced-spouse-in-home-refused.json)",
  },
} satisfies StateFixture;

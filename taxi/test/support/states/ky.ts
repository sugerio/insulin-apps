import type { StateFixture } from "../state-fixtures.ts";

// Kentucky's 2026 resident return, Form 740 with Schedules M, A, ITC and KW-2 (rules/us/2026/states/ky/; Build SUG-12265,
// figures SUG-11012), its entries listed for the Department's own fill-in forms, not printed.
export default {
  code: "KY",
  name: "Kentucky",
  task: "SUG-12265 (figures SUG-11012)",
  years: [2026],
  // Its instructions (2025 Form 740, p. 3) expect a return printed from software to come from "an approved software
  // package", and its substitute form rules need KDOR's "prior approval ... each year" (SUG-11012 §9.1). Its 2026 forms
  // aren't out.
  listed: { agency: "the Kentucky Department of Revenue", site: "revenue.ky.gov", forms: [] },
  docs: {
    returnForm: "Kentucky's Form 740",
    notOutDepartmentOfRevenue: "Kentucky",
    listedPossessive: "Kentucky's",
    "how-it-works.listedNotOut": "Kentucky's",
    canadaFromFederal: "Kentucky",
  },
  alwaysZero: {
    // Kentucky (2026, rules/us/2026/states/ky/): each KYSCOPE line is zero, or says what Form 740 doesn't handle
    // (test/engine/kentucky.test.ts checks each says so and stops the printing). Form 740's lines that are 0 in Taxi's scope
    // aren't defined (Figures SUG-11012 §10.5); the lines below are the ones no golden case reaches, each tested there.
    "KYSCOPE.return": "situations Taxi's Kentucky return doesn't handle (ST.scope and Kentucky's refusals): zero, or says so",
    "KYSCOPE.additions": "another Kentucky addition (Schedule M, lines 2 to 5, R-KY1): zero, or says so",
    "KYSCOPE.subtractions": "another Kentucky subtraction (Schedule M, lines 7, 11, 12, 14 and 16, R-KY2): zero, or says so",
    "KYSCOPE.pension": "pension income over $31,110 with government retirement income (Schedule P, R-KY3): zero, or says so (ky-government-pension-refused.json)",
    "KYSCOPE.tuition": "Kentucky's education tuition tax credit (Form 8863-K, R-KY4): zero, or says so (ky-tuition-credit-refused.json)",
    "KYSCOPE.credits": "a Kentucky credit or recapture Taxi doesn't prepare (R-KY5): zero, or says so",
    "KYSCOPE.spouseIncome": "a spouse living with the person, not filing jointly, whose income the family size tax credit needs (R-KY6): zero, or says so (ky-separate-spouse-elsewhere-refused.json)",
    "KYSCOPE.gifts": "gifts to charity over Kentucky's limits on Kentucky AGI (R-KY7): zero, or says so",
    "KYSCOPE.mortgageInsurance": "mortgage insurance premiums reduced by the federal phase-out (R-KY8): zero, or says so",
    "KYSCOPE.itemizedLimit": "the federal 37% bracket limit on itemized deductions (R-KY9): zero, or says so",
    "KYSCOPE.apart": "spouses on a joint federal return who lived apart all year (R-KY10): zero, or says so",
    "KYSCOPE.military": "military pay while Taxi doesn't ask about the Kentucky National Guard credit (interim R-KY11): zero, or says so (ky-active-duty-pay.json)",
    "KY.loanNote": "a combined return dividing a student loan interest deduction: no golden case has one (test/engine/kentucky.test.ts)",
    "KY.restNote": "a combined return halving federal AGI that is neither spouse's own item: no golden case has one (test/engine/kentucky.test.ts)",
    "KY.sepItemize": "spouses both filing Filing Status 4 here who itemize together: no golden case has one (test/engine/kentucky.test.ts)",
    "KY.spouseItemizes": "a separate return whose spouse, not here, itemizes in Kentucky (kySpouseItemizes): no golden case has one (test/engine/kentucky.test.ts)",
    "KY.penaltyNote": "Kentucky tax due over $500, for the penalty note: no golden case has one (test/engine/kentucky.test.ts)",
    "KY.ownLocalTax": "local income tax on a W-2 (box 19), for the local tax note: no golden case has one (test/engine/kentucky.test.ts)",
    "KY.mgiFloorNote": "federal AGI below zero with other states' bond interest, for the note on KRS 141.010(23)'s reading of modified gross income: no golden case has one (test/engine/kentucky.test.ts)",
  },
} satisfies StateFixture;

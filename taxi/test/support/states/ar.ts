import type { StateFixture } from "../state-fixtures.ts";

// Arkansas's 2026 resident return, Form AR1000F with AR1000ADJ, AR1000D, AR3, AR4, AR2441 and AR1000TC
// (rules/us/2026/states/ar/; Build SUG-12605, figures SUG-11016), its entries listed for the Department's own fill-in
// forms, not printed.
export default {
  code: "AR",
  name: "Arkansas",
  task: "SUG-12605 (figures SUG-11016)",
  years: [2026],
  // Regulation 1991-12: substitute forms "computer produced, computer programmed" "must be pre-approved by AIIT", which
  // names "Tax software developers who write computer programs" (SUG-11016 §9.1). Its 2026 forms are named as not out
  // yet (formsNotOut) until a later build lists them.
  listed: { agency: "the Arkansas Department of Finance and Administration", site: "dfa.arkansas.gov", forms: [] },
  docs: {
    returnForm: "Arkansas's Form AR1000F",
    "app.us-tax-basics.notOutAgencies": "the Arkansas Department of Finance and Administration,",
    listedPossessive: "Arkansas's",
    "how-it-works.listedNotOut": "Arkansas's",
    canadaOwnRule:
      "Arkansas refuses income from Canada, a Canadian employer's wages and interest and dividends paid in Canada, as it takes them from Forms W-2, 1099-INT and 1099-DIV alone;",
  },
  alwaysZero: {
    // Arkansas (2026, rules/us/2026/states/ar/scope.yaml): each ARSCOPE line is zero, or says what Form AR1000F doesn't
    // handle (test/engine/arkansas.test.ts checks each says so and stops the printing).
    "ARSCOPE.return": "situations Taxi's Arkansas return doesn't handle (ST.scope and Arkansas's refusals): zero, or says so",
    "ARSCOPE.otherIncome": "other Arkansas income or a depreciation difference (Form AR-OI, R-AR1): zero, or says so (ar-other-income-refused.json)",
    "ARSCOPE.adjustments": "another Arkansas adjustment (Form AR1000ADJ, R-AR2): zero, or says so",
    "ARSCOPE.credits": "another Arkansas credit, or lump-sum averaging (R-AR3): zero, or says so",
    "ARSCOPE.ira": "a traditional IRA deduction within the IRA Phase-Out Chart's range (R-AR4): zero, or says so",
    "ARSCOPE.military": "military retirement pay (line 17, R-AR5): zero, or says so",
    "ARSCOPE.separateItemized": "separate returns where a spouse itemizes (R-AR6): zero, or says so",
    "ARSCOPE.gifts": "gifts over 60% of Arkansas AGI on Form AR3 (R-AR7): zero, or says so",
    "ARSCOPE.canada": "income from Canada, which the return takes from no form (R-AR8): zero, or says so",
    "ARSCOPE.rothConversion": "a taxable rollover or conversion to a Roth account (R-AR9): zero, or says so",
    "ARSCOPE.careBenefits": "dependent care benefits Form AR2441 Part III can tax in part (R-AR10): zero, or says so",
    "AR1000F.41": "an Arkansas extension payment (arExtensionPayment): no golden case has one (test/engine/arkansas.test.ts)",
    // Lines no golden case reaches, each tested in test/engine/arkansas.test.ts.
    "AR.ownExempt": "tax-exempt interest from Arkansas's or U.S. possessions' bonds (arExemptInterest): no golden case has any",
    "AR.ownExemptOnInterest": "the part of it on Forms 1099-INT: no golden case has any",
    "AR.ownFundUsInterest": "mutual fund dividends from U.S. government interest (arFundUsInterest): no golden case has any",
    "AR.ownIraStart": "a traditional IRA contribution of someone covered by a workplace plan, or married to someone who is: no golden case has one",
    "AR.ownIraEnd": "the same: no golden case has one",
    "AR.ownIraIncome": "the same: no golden case has one",
    "AR.ownIra": "a traditional IRA deduction: no golden case has one",
    "AR.ownShareGiven": "a spouse's part of the investment income on a person's forms (arSpouseShareIncome): no golden case has one",
    "AR.ownShareInterest": "the same, from interest: no golden case has one",
    "AR.ownShareDividends": "the same, from dividends: no golden case has one",
    "AR.ownShareLong": "the same, from long-term gains: no golden case has one",
    "AR.ownShareShort": "the same, from short-term gains: no golden case has one",
    "AR.c10": "Filing Status 4's interest in a column: no golden case has interest on Filing Status 4",
    "AR.lossNote": "Filing Status 2 kept because a column's total income is below zero: no golden case has one",
    "AR.fs2Note": "Filing Status 2 on the Regular Tax Table where Filing Status 4 is open but doesn't owe less: no golden case has one",
    "AR.regularQualifiedNote": "the Regular Tax Table kept where it owes less than the Low Income Tax Table the filer qualifies for: no golden case has one",
    "AR.lowGaveUpDutyNote": "a Low Income Tax Table taken with active-duty pay kept in line 8: no golden case has one",
  },
} satisfies StateFixture;

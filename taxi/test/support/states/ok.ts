import type { StateFixture } from "../state-fixtures.ts";

// Oklahoma's 2026 resident return, Form 511 with Schedules 511-A to 511-D, 511-F and 511-G, Form 511-EIC and Form 538-S
// (rules/us/2026/states/ok/; Build SUG-12289, figures SUG-11010), printed on the Oklahoma Tax Commission's own forms.
export default {
  code: "OK",
  name: "Oklahoma",
  task: "SUG-12289 (figures SUG-11010)",
  years: [2026],
  // The OTC's 2026 Software Developer Guidelines and Specifications (SUG-11010 §9.1): "All reproduced forms intended for
  // client use must be submitted for review and receive formal approval from the OTC. Forms that have not been approved by
  // the OTC may not be used" (p. 3), with no exception published for its own fill-in form.
  caution: "The Oklahoma Tax Commission hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Oklahoma's Form 511",
    printed: "Oklahoma's",
    "app.getting-started.printedForms": "Oklahoma's",
    printedDownload: "Oklahoma's for an Oklahoma return",
    "overview.alsoPrepares": "Oklahoma's (Form 511, printed on the Oklahoma Tax Commission's own 2026 forms)",
    canadaFromFederal: "Oklahoma",
  },
  alwaysZero: {
    // Oklahoma (2026, rules/us/2026/states/ok/scope.yaml): each OKSCOPE line is zero, or says what Form 511 doesn't handle
    // (test/engine/oklahoma.test.ts checks each says so and stops the printing). Form 511's lines that are 0 in Taxi's
    // scope (SUG-11010 §10: lines 4, 14b, 16, 17, 24, 26, 27, 29, 30, 32, 35 to 37, 40, 41a and 41b, Schedule 511-A lines
    // 7 to 17, 511-B lines 2 to 9 and 511-C lines 2 and 4 to 6) aren't defined, so they need no entry here.
    "OKSCOPE.return": "situations Taxi's Oklahoma return doesn't handle (ST.scope and Oklahoma's refusals): zero, or says so (ok-*-refused.json)",
    "OKSCOPE.subtractions": "Oklahoma subtractions on Schedule 511-A Taxi doesn't work out (R-OK1): zero, or says so (ok-other-subtractions-refused.json)",
    "OKSCOPE.additions": "Oklahoma additions on Schedule 511-B Taxi doesn't work out (R-OK2): zero, or says so (ok-other-additions-refused.json)",
    "OKSCOPE.outOfState": "income from property or a business in another state (R-OK3): zero, or says so (ok-out-of-state-income-refused.json)",
    "OKSCOPE.adjustments": "other Oklahoma adjustments on Schedule 511-C (R-OK4): zero, or says so (ok-other-adjustments-refused.json)",
    "OKSCOPE.credits": "Oklahoma credits Taxi doesn't work out (R-OK5): zero, or says so (ok-other-credits-refused.json)",
    "OKSCOPE.salt": "a limited federal SALT deduction with property taxes in it (R-OK6): zero, or says so (ok-salt-limited-refused.json)",
    "OKSCOPE.publicBenefit": "Schedule 3-A's credits given back with the 5% of the child tax credit the larger (R-OK7): zero, or says so (ok-public-benefit-refused.json)",
    "OKSCOPE.otherDependents": "the credit for other dependents in line 19 with the 5% of the child tax credit the larger (R-OK8): zero, or says so (ok-other-dependent-refused.json)",
    "OKSCOPE.prorate": "a child care/child tax credit or earned income credit that Oklahoma prorates (R-OK11): zero, or says so (test/engine/oklahoma.test.ts)",
    "OKSCOPE.special": "a special exemption for 65 or older with a Roth conversion that can decide it (R-OK12), or for a qualifying surviving spouse (R-OK13): zero, or says so (ok-special-exemption-roth-conversion.json, test/engine/oklahoma.test.ts)",
    "OKSCOPE.hohSpouse": "a married head of household's spouse exemption, whose special and blind exemptions Taxi doesn't ask about (R-OK14): zero, or says so (ok-married-hoh-spouse-exemption.json, test/engine/oklahoma.test.ts)",
    // Interim (SUG-12289), until Chengjun Yuan approves okDisabled and okSalesTaxBarred (SUG-12240): R-OK9 and R-OK10 refuse
    // every sales tax relief credit, so line 15 of Form 538-S, line 25 of Form 511 and the note on 538-S's deadline are
    // never above zero; the credit as if no one were barred is (OK538S.credit). The follow-up Fix that adds the answers
    // removes these four entries.
    "OKSCOPE.disability": "a sales tax relief credit a disability could give, which Taxi doesn't ask about yet (R-OK9): zero, or says so (ok-single.json)",
    "OKSCOPE.barred": "a sales tax relief credit that TANF, DHS aid, DOC custody or a visa could bar, which Taxi doesn't ask about yet (R-OK10): zero, or says so (ok-low-income.json)",
    "OK538S.15": "Form 538-S, line 15: refused by R-OK10 wherever it would be above zero, until okSalesTaxBarred is approved (test/engine/oklahoma.test.ts)",
    "F511.25": "Form 511, line 25 (Form 538-S): refused by R-OK10 wherever it would be above zero, until okSalesTaxBarred is approved",
    "OKR.salesTaxNote": "Form 538-S's deadline note, with a credit on line 25: none until okSalesTaxBarred is approved",
    "F511.specialSpouse": "a spouse filing jointly 65 or older under the joint AGI limit: no golden case of SUG-11010 has one (test/engine/oklahoma.test.ts)",
    "F511.blindSpouse": "a blind spouse filing jointly: no golden case of SUG-11010 has one (test/engine/oklahoma.test.ts)",
    "OK538S.11": "a gain on Form 538-S, line 11: no golden case of SUG-11010 has a gain (test/engine/oklahoma.test.ts)",
    "OKEIC.6": "Form 511-EIC, line 6, self-employment with Schedule SE and an Oklahoma earned income credit: no golden case has one (test/engine/oklahoma.test.ts)",
    "OKEIC.8": "Form 511-EIC, line 8 (line 6): no golden case has one (test/engine/oklahoma.test.ts)",
    "OKEIC.9": "Form 511-EIC, line 9, Schedule SE's line 13: no golden case has one (test/engine/oklahoma.test.ts)",
    "OKEIC.10": "Form 511-EIC, line 10: no golden case has one (test/engine/oklahoma.test.ts)",
    "OKEIC.12": "Form 511-EIC, line 12, a business's profit without Schedule SE: no golden case has one (test/engine/oklahoma.test.ts)",
    "OKEIC.13": "Form 511-EIC, line 13 (line 12): no golden case has one (test/engine/oklahoma.test.ts)",
    "OKEIC.prior19": "Form 511-EIC, line 19 of the 2025 column, 2025's AGI over the test and unlike its earned income: no golden case has one (test/engine/oklahoma.test.ts)",
  },
} satisfies StateFixture;

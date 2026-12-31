import type { StateFixture } from "../state-fixtures.ts";

// Vermont's 2026 resident return, Form IN-111 (rules/us/2026/states/vt/; Build SUG-12284, figures SUG-11029), its entries
// listed for the Department's own fill-in forms, not printed.
export default {
  code: "VT",
  name: "Vermont",
  task: "SUG-12284 (figures SUG-11029)",
  years: [2026],
  // "Vermont certifies vendors of both electronic software and paper tax forms", and substitute forms that miss its
  // specifications "will be rejected" (SUG-12284; SUG-11029 §9.1). Its 2026 forms aren't out.
  listed: { agency: "the Vermont Department of Taxes", site: "tax.vermont.gov", forms: [] },
  docs: {
    returnForm: "Vermont's Form IN-111",
    "app.us-tax-basics.notOutAgencies": "the Vermont Department of Taxes,",
    listedPossessive: "Vermont's",
    "how-it-works.listedNotOut": "Vermont's",
    canadaFromFederal: "Vermont",
    canadaCreditProvince: "Vermont",
  },
  alwaysZero: {
    // Vermont (2026, rules/us/2026/states/vt/scope.yaml): each VTSCOPE line is zero, or says what Form IN-111 doesn't handle
    // (test/engine/vermont.test.ts checks each says so and stops the printing).
    "VTSCOPE.return": "situations Taxi's Vermont return doesn't handle (ST.scope and Vermont's refusals): zero, or says so",
    "VTSCOPE.subtractions": "another Vermont subtraction or exempt income (Schedule IN-112, Part I; Schedule IN-113, Part II; R-VT1): zero, or says so (vt-other-subtractions-refused.json)",
    "VTSCOPE.additions": "another Vermont addition (Schedule IN-112, lines 4 to 6; R-VT2): zero, or says so (vt-other-additions-refused.json)",
    "VTSCOPE.credits": "another Vermont credit, a recapture or real estate withholding (Schedules IN-117 and IN-119; R-VT3): zero, or says so (vt-other-credits-refused.json)",
    "VTSCOPE.gains": "Vermont's 40% capital gains exclusion (Schedule IN-153, Part II; R-VT4): zero, or says so (vt-gains-exclusion-refused.json)",
    "VTSCOPE.eitc": "Vermont's earned income credit for someone without a valid SSN (R-VT5): zero, or says so (vt-eitc-*-without-ssn-refused.json, vt-ctc-child-without-ssn.json)",
    "VTSCOPE.civilUnion": "a party to a civil union, whose Vermont return is a married couple's from a recomputed federal return (R-VT6): zero, or says so (vt-civil-union-refused.json)",
    "VTSCOPE.canada": "wages for work in Canada with Canadian tax on them, for Vermont's credit for tax paid to a province (R-VT7): zero, or says so (test/engine/vermont.test.ts)",
  },
} satisfies StateFixture;

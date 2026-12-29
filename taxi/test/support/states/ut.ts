import type { StateFixture } from "../state-fixtures.ts";

// Utah's 2026 resident return, Form TC-40 with Schedules TC-40_A and TC-40_W and Form TC-150's worksheets
// (rules/us/2026/states/ut/; Build SUG-12267, figures SUG-11013), its entries listed for the Tax Commission's own fill-in
// forms, not printed.
export default {
  code: "UT",
  name: "Utah",
  task: "SUG-12267 (figures SUG-11013)",
  years: [2026],
  // The Tax Commission's Substitute Tax Forms Guide requires its approval before substitute forms are distributed, and says
  // it may have a return re-filed on official forms and fine each unapproved form $50 (SUG-11013 §9.1); its sentence names
  // the Commission's fill-in forms, not a Department's. Its 2026 forms aren't out.
  listed: { agency: "the Utah State Tax Commission", site: "tax.utah.gov", forms: [], word: "Commission" },
  docs: {
    returnForm: "Utah's Form TC-40",
    "app.us-tax-basics.notOutAgencies": "the Utah State Tax Commission,",
    listedPossessive: "Utah's",
    "how-it-works.listedNotOut": "Utah's",
    // Utah credits only tax another state of the United States, the District of Columbia or a possession imposes (Utah
    // Code 59-10-1003(1)(b)), so it refuses no credit for Canada's tax.
    canadaFromFederal: "Utah",
  },
  alwaysZero: {
    // Utah (2026, rules/us/2026/states/ut/): each UTSCOPE line is zero, or says what the TC-40 doesn't handle
    // (test/engine/utah.test.ts checks each says so and stops the printing), and the TC-40's lines that are 0 in Taxi's
    // scope or in these cases (Figures SUG-11013 §10.3).
    "UTSCOPE.return": "situations Taxi's Utah return doesn't handle (ST.scope and Utah's refusals): zero, or says so",
    "UTSCOPE.additions": "another Utah addition (Schedule TC-40_A, Part 5): zero, or says so (ut-other-additions-refused.json)",
    "UTSCOPE.subtractions": "another Utah subtraction (Schedule TC-40_A, Part 6): zero, or says so (ut-other-subtractions-refused.json)",
    "UTSCOPE.credits": "a Utah credit Taxi doesn't work out (Schedule TC-40_A): zero, or says so (ut-other-credits-refused.json)",
    "UTSCOPE.healthPriorPtc": "last year's premium tax credit on Form TC-150, lines 2 and 4: zero, or says so (ut-health-prior-ptc-refused.json)",
    "UT40.5": "a taxable state refund: the federal return refuses it (other income)",
    "UT40.23": "the at-home parent credit: no us-2026 base case has a child born in the year and a parent earning $3,000 or less (test/engine/utah.test.ts)",
    "UTA.NN001": "the at-home parent credit, as line 23 (test/engine/utah.test.ts)",
    "UT.ownAtHome": "an at-home parent earning $3,000 or less, for the at-home parent credit (test/engine/utah.test.ts)",
    "UT40.25": "voluntary contributions: not asked (disclosures)",
    "UT40.26": "an amended return's previous refund: Taxi prepares original returns",
    "UT40.27": "recaptures (low-income housing, employer child care): out of Taxi's scope",
    "UT40.30b": "pass-through entity withholding (Utah Schedule K-1): out of Taxi's scope",
    "UT40.32": "an amended return's previous payments: Taxi prepares original returns",
    "UT40.33": "refundable credits of Schedule TC-40_A, Part 4: refused (R-UT3)",
    "UT40.34": "refundable credits of Schedule TC-40_A, Part 2: refused (R-UT3)",
    "UT40.37": "penalty and interest: the Utah State Tax Commission bills them",
    "UT40.40": "a my529 deposit of the refund or a refund applied to next year: not asked (disclosures)",
    "UT150.MIL1B": "a spouse's military retirement pay on a joint return: no case has two military retirees (test/engine/utah.test.ts)",
    "UT150.MIL2B": "the spouse's military retirement credit, as MIL1B (test/engine/utah.test.ts)",
  },
} satisfies StateFixture;

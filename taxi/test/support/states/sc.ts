import type { StateFixture } from "../state-fixtures.ts";

// South Carolina's 2026 resident return, Form SC1040 (rules/us/2026/states/sc/; Build SUG-11852, figures SUG-9744).
export default {
  code: "SC",
  name: "South Carolina",
  task: "SUG-11852 (figures SUG-9744)",
  years: [2026],
  // SCDOR's 2026 Software Developer Letter of Intent (SUG-9744 §9.1): "Not allow forms to be printed from software until
  // fully approved by the SCDOR" (p. 14), which counts "PDFs produced by the SCDOR" among the ways software provides
  // substitute forms (p. 3).
  caution: "The South Carolina Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "South Carolina's Form SC1040",
    notOutDepartmentOfRevenue: "South Carolina",
    canadaFromFederal: "South Carolina",
    canadaCreditProvince: "South Carolina",
  },
  alwaysZero: {
    // South Carolina (2026, rules/us/2026/states/sc/): each SCSCOPE line is zero, or says what the SC1040 doesn't handle
    // (test/engine/south-carolina.test.ts checks each says so and stops the printing), and the SC1040's lines that are 0 in
    // Taxi's scope (Figures SUG-9744 §10).
    "SCSCOPE.return": "situations Taxi's South Carolina return doesn't handle (ST.scope and South Carolina's refusals): zero, or says so",
    "SCSCOPE.additions": "another South Carolina addition (Schedule ADJ): zero, or says so",
    "SCSCOPE.subtractions": "another South Carolina subtraction (Schedule ADJ): zero, or says so (sc-other-subtractions-refused.json)",
    "SCSCOPE.retirement": "retirement income South Carolina treats apart: zero, or says so (sc-retirement-other-refused.json)",
    "SCSCOPE.credits": "a South Carolina credit other than the earned income tax credit (SC1040TC, I-319, I-360, I-361, I-333, I-334): zero, or says so",
    "SCSCOPE.electronic": "South Carolina tax owed of $15,000 or more, which SCDOR's instructions say to file and pay electronically: zero, or says so",
    "SCSCOPE.careSeparate": "the care credit of a spouse filing separately while living apart, where South Carolina's instructions and statute disagree: zero, or says so",
    "SCSCOPE.hsa": "an HSA that qualifies only under the federal rules of 2026, which South Carolina doesn't follow: zero, or says so",
    "SCSCOPE.canadaTax": "Canada's tax on wages, whose provincial part South Carolina may credit (Form SC1040TC, code 100): zero, or says so (us-2026 sc-commuter-canadian-wages-province-tax-refused.json)",
    "SC1040.7": "tax on a lump-sum distribution (SC4972): the federal return refuses Form 4972",
    "SC1040.8": "tax on active trade or business income (I-335): Taxi doesn't make the election, and a note says so",
    "SC1040.9": "tax on a catastrophe savings account withdrawal: refused with the other additions (R-SC1)",
    "SC1040.19": "a nonresident's sale of real estate (I-290): Taxi's SC1040 is a full-year resident's",
    "SC1040.21": "the tuition tax credit (I-319): refused (R-SC4)",
    "SC1040.22": "the other refundable credits (I-360, I-361, I-333, I-334): refused (R-SC4)",
    "SC1040.27": "an overpayment credited to next year's estimated tax: left to the person (disclosures)",
    "SC1040.28": "check-off contributions (I-330): left to the person (disclosures)",
    "SC1040.32": "late filing and payment penalties and interest: SCDOR figures them",
    "SC1040.33": "underpayment of estimated tax (SC2210): SCDOR figures it",
    "SCR.ownItin": "an ITIN in place of a Social Security number, for South Carolina's note: no golden case has one (test/engine/south-carolina.test.ts)",
    "SCR.itin": "the note to write an ITIN where the SC1040 asks for a Social Security number: no golden case has one (test/engine/south-carolina.test.ts)",
    "SCR.smallRefund": "a South Carolina refund under $5, which SCDOR doesn't issue by itself: no golden case has one (test/engine/south-carolina.test.ts)",
  },
} satisfies StateFixture;

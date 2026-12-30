import type { StateFixture } from "../state-fixtures.ts";

// West Virginia's 2026 resident return, Form IT-140 with Schedule M, the Tax Credit Recap Schedule and Schedule FTC-1
// (rules/us/2026/states/wv/; Build SUG-12290, figures SUG-11021), its entries listed to write by hand on the Tax
// Division's own forms, not printed.
export default {
  code: "WV",
  name: "West Virginia",
  task: "SUG-12290 (figures SUG-11021)",
  years: [2026],
  // The Tax Division's Substitute Tax Form Requirements (p. 6): "All software developers must receive approval by the Tax
  // Division to develop substitute tax forms", with a Letter of Intent every year (SUG-11021 §9.1). Its forms have no
  // fill-in fields, so the person writes the entries on them by hand, as they ask: in black ink and capital letters
  // (§9.1.4). Its 2026 forms aren't out.
  listed: { agency: "the West Virginia Tax Division", site: "tax.wv.gov", forms: [], noun: "Tax Division", hand: "in black ink and capital letters" },
  docs: {
    returnForm: "West Virginia's Form IT-140",
    "app.us-tax-basics.notOutAgencies": "the West Virginia Tax Division,",
    canadaFromFederal: "West Virginia",
  },
  alwaysZero: {
    // West Virginia (2026, rules/us/2026/states/wv/): each WVSCOPE line is zero, or says what Form IT-140 doesn't handle
    // (test/engine/west-virginia.test.ts checks each says so and stops the printing), and the IT-140's lines that are 0 in
    // Taxi's scope (Figures SUG-11021 §10.3). Schedule M's lines 30, 31, 35 to 46, 51 and 53 to 58 and the Recap's lines
    // other than 2, 18 and 27 aren't lines of Taxi's: every one of them is refused (R-WV1 to R-WV4).
    "WVSCOPE.return": "situations Taxi's West Virginia return doesn't handle (ST.scope and West Virginia's refusals): zero, or says so",
    "WVSCOPE.subtractions": "another West Virginia subtraction (Schedule M, R-WV1): zero, or says so (wv-other-subtractions-refused.json)",
    "WVSCOPE.additions": "another West Virginia addition (Schedule M, R-WV2): zero, or says so (wv-other-additions-refused.json)",
    "WVSCOPE.credits": "another West Virginia credit (the Tax Credit Recap Schedule, R-WV3): zero, or says so (wv-other-credits-refused.json)",
    "WVSCOPE.propertyTax": "a West Virginia credit for property tax (R-WV4): zero, or says so (wv-property-tax-credits-refused.json)",
    "WVSCOPE.disabled": "someone under 65 with social security benefits or a disability pension, until Taxi asks whether they are disabled (R-WV5): zero, or says so",
    "WVSCOPE.survivor": "a surviving spouse whose deduction may be over 0, until Taxi asks the year of the death (R-WV6): zero, or says so (wv-qss.json, wv-surviving-spouse-deduction.json)",
    "WVM.48A": "the surviving spouse deduction: 0 until Taxi asks the year of the death, as R-WV6 refuses a return it may be over 0 on",
    "WV.capitalA": "column A's own part of a joint return's line 7a: no joint golden case has a capital gain or loss of the filer's (test/engine/west-virginia.test.ts)",
    "WV.careA": "column A's share of a joint return's taxable dependent care benefits (line 1e), by W-2 box 10: no joint golden case has box 10 (wv-senior-care-grace-period-refused.json's line 1e, from Form 2441 line 13 alone, is in the rest; test/engine/west-virginia.test.ts)",
    "WV.careB": "column B's share of a joint return's taxable dependent care benefits (line 1e), by W-2 box 10: no joint golden case has box 10 (wv-senior-care-grace-period-refused.json's line 1e, from Form 2441 line 13 alone, is in the rest; test/engine/west-virginia.test.ts)",
    "WV.loanA": "column A's share of a joint return's student loan interest deduction: no golden case has any (test/engine/west-virginia.test.ts)",
    "WV.loanB": "column B's share of a joint return's student loan interest deduction: no golden case has any (test/engine/west-virginia.test.ts)",
    "WV140.11": "an overpayment previously refunded or credited: an amended return's only",
    "WV140.12": "the penalty for underpaid estimated tax (Form IT-210): the Tax Division bills it",
    "WV140.17": "the non-family adoption credit: refused (R-WV3)",
    "WV140.18": "the Senior Citizen Tax Credit (SCTC-A): refused (R-WV4)",
    "WV140.19": "the Homestead Excess Property Tax Credit (HEPTC-1): refused (R-WV4)",
    "WV140.20": "the Build WV property value adjustment credit (PVA-2): refused (R-WV4)",
    "WV140.21B": "the disabled veterans' real property tax credit (DV-1): refused (R-WV4)",
    "WV140.21C": "the small business property tax credit (SB-1): refused (R-WV4)",
    "WV140.22": "the amount paid with the original return: an amended return's only",
    "WV140.26": "donations: voluntary, not asked (disclosures)",
    "WV140.27": "an overpayment credited to next year's estimated tax: not asked (disclosures)",
  },
} satisfies StateFixture;

import type { StateFixture } from "../state-fixtures.ts";

// Rhode Island's 2026 resident return, Form RI-1040 (rules/us/2026/states/ri/; Build SUG-12291, figures SUG-11024), its
// entries listed for the Division's own fill-in forms, not printed.
export default {
  code: "RI",
  name: "Rhode Island",
  task: "SUG-12291 (figures SUG-11024)",
  years: [2026],
  // The Division of Taxation's Form Specifications ([SPEC25] p. 4) bind software developers: forms that don't follow them
  // "may result in completed tax forms submitted by the public, being rejected by the Rhode Island Division of Taxation"
  // (SUG-11024 §9.1). Its 2026 forms aren't out. A Division, not a Department: its sentence names the Division's forms.
  listed: { agency: "the Rhode Island Division of Taxation", site: "tax.ri.gov", forms: [], word: "Division" },
  docs: {
    returnForm: "Rhode Island's Form RI-1040",
    "app.us-tax-basics.notOutAgencies": "the Rhode Island Division of Taxation,",
    listedPossessive: "Rhode Island's",
    "how-it-works.listedNotOut": "Rhode Island's",
    // Form RI-1040 starts from federal AGI, and Rhode Island credits only the income tax of other states of the United
    // States and the District of Columbia (R.I. Gen. Laws 44-30-18(a)), so no credit for a Canadian tax to refuse.
    canadaFromFederal: "Rhode Island",
  },
  alwaysZero: {
    // Rhode Island (2026, rules/us/2026/states/ri/): each RISCOPE line is zero, or says what the RI-1040 doesn't handle
    // (test/engine/rhode-island.test.ts checks each says so and stops the printing), and the RI-1040's lines that are 0 in
    // Taxi's scope (Figures SUG-11024 §10).
    "RISCOPE.shared": "situations every state's return refuses (ST.scope), on Rhode Island's line 9b: zero, or says so",
    "RISCOPE.additions": "another Rhode Island addition (RI Schedule M, lines 2b to 2k): zero, or says so (ri-other-additions-refused.json)",
    "RISCOPE.subtractions": "another Rhode Island subtraction (RI Schedule M, lines 1b to 1w): zero, or says so (ri-other-subtractions-refused.json)",
    "RISCOPE.credits": "a Rhode Island credit of Schedule CR, a recapture or the lead paint credit: zero, or says so (ri-other-credits-refused.json)",
    "RISCOPE.coverage": "health coverage short of all year (Form IND-HEALTH): zero, or says so (ri-coverage-refused.json)",
    "RISCOPE.propertyTax": "the property tax relief credit (Form RI-1040H): zero, or says so (ri-property-tax-relief-refused.json)",
    "RI1040.9b": "the credit for tax paid to another state (RI Schedule II): refused by the shared machinery (ST.scope)",
    "RI1040.9c": "other Rhode Island credits (RI Schedule CR): refused (R-RI3)",
    "RI1040.10b": "a recapture of prior year credits: refused (R-RI3)",
    "RI1040.11": "the check-off contributions: not asked, left to the person (disclosures)",
    "RI1040.12b": "the individual mandate penalty (Form IND-HEALTH): 0 with coverage all year, refused without (R-RI4)",
    "RI1040.14c": "the property tax relief credit (Form RI-1040H): refused (R-RI5)",
    "RI1040.14e": "the residential lead paint credit (Form RI-6238): refused (R-RI3)",
    "RI1040.14h": "previously issued overpayments: an amended return's only",
    "RI1040.15b": "underestimating interest (Form RI-2210 or RI-2210A): not worked out, said in the disclosures",
    "RI1040.18": "an overpayment applied to next year's estimated tax: not asked, left to the person (disclosures)",
    "RI.smallBalance": "a Rhode Island refund or amount due under $5: no golden case has one (test/engine/rhode-island.test.ts)",
  },
} satisfies StateFixture;

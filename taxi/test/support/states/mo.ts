import type { StateFixture } from "../state-fixtures.ts";

// Missouri's 2026 resident return, Form MO-1040 with Forms MO-A, 5695, MO-PTS, MO-CRP and MO-WFTC
// (rules/us/2026/states/mo/; Build SUG-12187, figures SUG-9745), its entries listed for the Department's own fill-in
// forms, not printed.
export default {
  code: "MO",
  name: "Missouri",
  task: "SUG-12187 (figures SUG-9745)",
  years: [2026],
  // Form 5629 makes every developer that reproduces the Department's forms register (Form 4349) and put its own NACTP
  // vendor code in the barcode (SUG-12187; SUG-9745 §9.1). Its 2026 forms are out: the six, each listed, never drawn on.
  listed: {
    agency: "the Missouri Department of Revenue",
    site: "dor.mo.gov",
    forms: ["MO1040", "MOA", "MO5695", "MOPTS", "MOCRP", "MOWFTC"],
  },
  docs: {
    returnForm: "Missouri's Form MO-1040",
    listedPossessive: "Missouri's",
    printedDownload: "the list of Missouri's entries for a Missouri return",
    canadaFromFederal: "Missouri",
  },
  alwaysZero: {
    // Missouri (2026, rules/us/2026/states/mo/scope.yaml): each MOSCOPE line is zero, or says what the MO-1040 doesn't
    // handle (test/engine/missouri.test.ts checks each says so and stops the printing). The MO-1040's lines that are 0 in
    // Taxi's scope (Figures SUG-9745 §10.5: lines 21, 24, 28, 31, 34, 39 to 42, 46 to 48, 50 to 52 and 55, and MO-A Part 1
    // lines 2 to 6, 9, 11, 14 and 16) aren't defined, so they aren't listed here.
    "MOSCOPE.return": "situations Taxi's Missouri return doesn't handle (ST.scope and Missouri's refusals): zero, or says so",
    "MOSCOPE.additions": "another Missouri addition (MO-A, Part 1, lines 2 to 6): zero, or says so",
    "MOSCOPE.subtractions": "another Missouri subtraction (MO-A, Part 1, lines 9, 11, 14 and 16): zero, or says so",
    "MOSCOPE.deductions": "another Missouri deduction (MO-1040, lines 21, 24 and 28): zero, or says so",
    "MOSCOPE.credits": "a Missouri credit on Form MO-TC: zero, or says so (mo-other-credits-refused.json)",
    "MOSCOPE.publicBenefit": "refundable credits given back on Schedule 3-A with an earned income credit: zero, or says so (mo-public-benefit-eic-refused.json)",
    "MOSCOPE.ownedAndRented": "a home owned for part of the year and rented for part of it (MO-PTS): zero, or says so",
    "MOSCOPE.livedTogether": "a married person's property tax credit without a combined return or living apart all year: zero, or says so",
    "MOSCOPE.rentKind": "rent for a home shared with 4 or more others, a nursing home, boarding home, a hotel with meals, low-income housing, or homes of more than one kind (MO-CRP): zero, or says so",
    "MOSCOPE.mobileHomeLot": "rent for the lot of a mobile home the person owns (MO-PTS lines 11 and 12, owners' chart): zero, or says so",
    "MOSCOPE.spouseAge": "a married person's property tax credit without a combined return or the spouse's birth date (MO-PTS, qualification A): zero, or says so",
  },
} satisfies StateFixture;

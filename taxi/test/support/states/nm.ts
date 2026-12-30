import type { StateFixture } from "../state-fixtures.ts";

// New Mexico's 2026 resident return, Form PIT-1 with Schedules PIT-ADJ and PIT-RC (rules/us/2026/states/nm/; Build
// SUG-12328, figures SUG-11018), its forms named as not out yet.
export default {
  code: "NM",
  name: "New Mexico",
  task: "SUG-12328 (figures SUG-11018)",
  years: [2026],
  // SUG-11018 §9.1, Taxi Lead's Q3 answer: TRD's instructions and 3.3.12.10 NMAC require its approval of the forms a
  // software product generates, while 3.3.12.9(C)(4) NMAC lets an exact reproduction be used without it.
  caution: "The New Mexico Taxation and Revenue Department hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "New Mexico's Form PIT-1",
    "app.us-tax-basics.notOutAgencies": "the New Mexico Taxation and Revenue Department,",
    canadaFromFederal: "New Mexico",
    canadaCreditProvince: "New Mexico",
  },
  alwaysZero: {
    // New Mexico (2026, rules/us/2026/states/nm/scope.yaml): each NMSCOPE line is zero, or says what the PIT-1 doesn't
    // handle (test/engine/new-mexico.test.ts checks each says so and stops the printing). The rebate's status tests count
    // the spouse out in a golden case (nm-joint-rebate-spouse-inmate); the person preparing's, and nonresident dependants,
    // only in test/engine/new-mexico.test.ts. The PIT-1's lines that are always 0 in Taxi's scope aren't defined (Figures
    // SUG-11018 §10).
    "NMSCOPE.return": "situations Taxi's New Mexico return doesn't handle (ST.scope and New Mexico's refusals): zero, or says so",
    "NMSCOPE.additions": "another New Mexico addition (Schedule PIT-ADJ, lines 2 to 5; R-NM1): zero, or says so (nm-other-additions-refused)",
    "NMSCOPE.deductions": "another New Mexico deduction or exemption (Schedule PIT-ADJ; R-NM2): zero, or says so (nm-other-deductions-refused)",
    "NMSCOPE.credits": "another New Mexico rebate or credit (PIT-RC sections 3 to 5 and line 24, PIT-CR; R-NM3): zero, or says so (nm-other-credits-refused)",
    "NMSCOPE.centenarian": "a spouse 100 or older on a joint PIT-1 (R-NM4): zero, or says so (nm-centenarian-joint-refused)",
    "NMSCOPE.wftcTakeBack": "a working families tax credit beside Schedule 3-A's take-back (R-NM5): zero, or says so (nm-public-benefit-refused)",
    "NMSCOPE.rebate": "a joint return whose person preparing doesn't qualify for the low income comprehensive tax rebate and whose spouse does (R-NM6): zero, or says so (test/engine/new-mexico.test.ts)",
    "NMSCOPE.claimable": "a joint return whose person preparing can be claimed and whose spouse can't, where the spouse may qualify (R-NM7): zero, or says so (test/engine/new-mexico.test.ts)",
    "NMSCOPE.canadaTax": "wages for work in Canada with Canadian tax on them, for New Mexico's credit for tax paid to a province (R-NM8): zero, or says so (test/engine/new-mexico.test.ts)",
    "NMSCOPE.gains": "a rebate the losses netted in a Form 1099-B summary could change (R-NM9): zero, or says so (test/engine/new-mexico.test.ts)",
    "NMR.ownGainMore": "gain a person's Form 1099-B summaries could hold beyond line 9: no golden case has a Form 1099-B (test/engine/new-mexico.test.ts)",
    "NMR.gainMore": "gain the return's Form 1099-B summaries could hold beyond line 9: no golden case has a Form 1099-B (test/engine/new-mexico.test.ts)",
    "NMR.spouseMayClaim": "the spouse filing jointly may qualify for what the person preparing, who can be claimed, doesn't: no golden case has one (test/engine/new-mexico.test.ts)",
    "NMR.selfOut": "the person preparing doesn't qualify for the rebate: no golden case has one (test/engine/new-mexico.test.ts)",
    "NMR.householdOut": "no filer qualifies for the rebate: no golden case has one (test/engine/new-mexico.test.ts)",
    "NMR.nonresidentDependants": "dependants who weren't New Mexico residents, out of the rebate: no golden case has one (test/engine/new-mexico.test.ts)",
    "NMR.smallRefund": "a New Mexico refund of $1 or less, which TRD doesn't pay without a statement: no golden case has one (test/engine/new-mexico.test.ts)",
    "NMR.dependantsOver5": "more than five dependants, which Schedule PIT-S lists: no golden case has one (test/engine/new-mexico.test.ts)",
  },
} satisfies StateFixture;

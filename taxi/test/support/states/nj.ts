import type { StateFixture } from "../state-fixtures.ts";

// New Jersey's 2026 resident return, the NJ-1040 (rules/us/2026/states/nj/; Build SUG-9752, figures SUG-9736), printed on
// the Division of Taxation's own forms.
export default {
  code: "NJ",
  name: "New Jersey",
  task: "SUG-9752 (figures SUG-9736); the part-year NJ-1040 and the NJ-1040NR SUG-12316 (figures SUG-13783); the separate NJ-1040NR of a nonresident couple and a part-year nonresident's deductions SUG-14470 (figures SUG-14469)",
  years: [2026],
  // The Division of Taxation approves software "to produce the paper 2025 Income Tax Forms, NJ-1040" after testing it
  // (SUG-10763 §2.1; Chengjun Yuan's card c2f39cee on SUG-10770).
  caution: "The New Jersey Division of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "New Jersey's NJ-1040",
    printed: "New Jersey's",
    "app.getting-started.printedForms": "New Jersey's",
    printedDownload: "New Jersey's for a New Jersey return",
    "overview.alsoPrepares": "New Jersey's (Form NJ-1040, and Form NJ-1040NR for a nonresident or the rest of a mover's year, printed on the Division of Taxation's own 2026 forms)",
    canadaWages: "New Jersey (line 15)",
  },
  alwaysZero: {
    // New Jersey (2026, rules/us/2026/states/nj/scope.yaml): each NJ scope line is zero, or says what the NJ-1040 doesn't
    // handle (test/engine/new-jersey.test.ts checks each says so and stops the printing).
    "NJ.scope": "situations Taxi's New Jersey return doesn't handle (ST.scope and New Jersey's own refusals): zero, or says so",
    "NJSCOPE.partner": "a civil union couple, or a registered domestic partner claimed: zero, or says so",
    "NJSCOPE.other": "New Jersey items the NJ-1040 doesn't cover (the Special Exclusion, alimony, gambling and the rarer deductions and credits): zero, or says so",
    "NJSCOPE.hsa": "an HSA that earned interest, dividends or gains (nj-hsa-earnings.json): zero, or says so",
    "NJSCOPE.hcc": "the shared responsibility payment for months without health coverage (nj-no-health-coverage.json): zero, or says so",
    "NJSCOPE.seniorFreeze": "a Senior Freeze applicant's property tax deduction or credit: zero, or says so",
    "NJSCOPE.collegeSeparate": "spouses filing separately whose college deductions together pass the limits: zero, or says so",
    "NJSCOPE.publicBenefit": "the NJEITC with a federal public benefit paid back on Schedule 3-A (nj-public-benefit.json): zero, or says so",
    "NJSCOPE.eitcSeparated": "the NJEITC of a married person not filing jointly after a separation agreement without six months apart: zero, or says so",
    "NJSCOPE.hohSameHome": "a married head of household's property tax deduction or credit in a home kept with their spouse: zero, or says so",
    // Schedule NJ-COJ's refusals (rules/us/2026/states/nj/coj.yaml; SUG-12312, figures SUG-13783 §11).
    "NJSCOPE.coj1": "telecommuting in New Jersey for an employer outside it, Schedule NJ-COJ line 10 (nj-coj-telecommute-refused.json): zero, or says so",
    "NJSCOPE.coj2": "wages taxed by two or more other states (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.coj3": "income other than wages taxed by the other state (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.cojOtherIncome": "income other than wages taxed by the other state, as answered (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.coj4": "a local income tax on a W-2 for a place other than New York City or Yonkers (nj-coj-local-tax-refused.json): zero, or says so",
    "NJSCOPE.coj7": "Yonkers tax on wages other than the New York wages (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.cojWages": "another state's tax withheld with no wages reported to it, on Schedule NJ-COJ (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.cojOtherTax": "state tax withheld on a W-2 for a state whose tax no credit counts, such as Texas (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.w2Lines": "a W-2 with no New Jersey line (no state line, or only another state's) or a New Jersey line without box 16 (test/engine/new-jersey-coj.test.ts): zero, or says so",
    // The part-year NJ-1040 and the NJ-1040NR (rules/us/2026/states/nj/part-year.yaml and nonresident.yaml; SUG-12316,
    // figures SUG-13783 §11): each refusal is zero, or says what they don't handle and stops the printing
    // (test/engine/new-jersey-part-year.test.ts checks each).
    "NJNR.scope": "situations Taxi's NJ-1040NR doesn't handle (ST.scope and New Jersey's own refusals there): zero, or says so",
    "NJSCOPE.py1": "a part-year resident who lived in New Jersey twice, or in three states (test/engine/new-jersey.test.ts): zero, or says so",
    "NJSCOPE.py2": "a part-year resident's business income: zero, or says so",
    "NJSCOPE.py3": "a part-year resident's sales, capital gain distributions, pensions or IRA withdrawals: zero, or says so",
    "NJSCOPE.py4": "a part-year resident's retirement income exclusion (Worksheet E): zero, or says so",
    "NJSCOPE.py5": "a part-year resident's care credit whose two readings differ (nj-py-to-florida.json): zero, or says so",
    "NJSCOPE.py6": "a part-year resident's Child Tax Credit whose two readings differ (nj-py-to-florida.json, nj-py-ctc-differs-refused.json): zero, or says so",
    "NJSCOPE.sp1": "the separate NJ-1040 of spouses in two states with dependants, the EIC, the care credit or the spouse's New Jersey income: zero, or says so",
    "NJSCOPE.sp2": "spouses on one New Jersey return who lived there for different parts of the year: zero, or says so",
    "NJSCOPE.sp3": "spouses in two states who chose the joint NJ-1040 (nj-joint-spouses-joint-refused.json): zero, or says so",
    "NJSCOPE.apartForms": "a form of the separate filer's that names no state, or a Form 1099 with another state's tax: zero, or says so",
    "NJSCOPE.nr1": "telecommuting for a New Jersey employer from outside New Jersey, on the NJ-1040NR: zero, or says so",
    "NJSCOPE.nr2": "an NJ-1040NR with income other than wages, interest and dividends: zero, or says so",
    "NJSCOPE.nr3": "a W-2 with no state line, or its state box blank, on an NJ-1040NR or a part-year NJ-1040: zero, or says so",
    "NJSCOPE.nr4": "a nonresident's dwelling in New Jersey (the NJ-1040NR's Part IV): zero, or says so",
    "NJSCOPE.nr6": "an NJ-1040NR filer 62 or older with $3,000 or less of wages (line 28b): zero, or says so",
    "NJSCOPE.nrCollegeSeparate": "a married person filing apart with college deductions on the NJ-1040NR: zero, or says so",
    "NJSCOPE.nrPennsylvania": "a part-year resident's New Jersey wages of the months they lived in Pennsylvania (test/engine/new-jersey-part-year.test.ts): zero, or says so",
    "NJNR.ownPennsylvania": "a part-year resident with New Jersey wages of the months they lived in Pennsylvania, whom NJSCOPE.nrPennsylvania refuses: zero in every case that prints",
    // The separate NJ-1040NR of a nonresident couple's New Jersey earner (rules/us/2026/states/nj/nonresident.yaml; SUG-14470,
    // figures SUG-14469 §8): each refusal is zero, or says what it doesn't handle and stops the printing
    // (test/engine/new-jersey-part-year.test.ts checks each).
    "NJSCOPE.sp4": "the separate NJ-1040NR of a nonresident couple who claim dependants (nj-nr-spouses-separate-dependants-refused.json): zero, or says so",
    "NJSCOPE.sp5": "the separate NJ-1040NR of a nonresident couple whose other spouse has business income or sales (test/engine/new-jersey-part-year.test.ts): zero, or says so",
    "NJSCOPE.sp6": "the separate NJ-1040NR of a nonresident couple in a community property state (nj-nr-spouses-separate-community-refused.json): zero, or says so",
    "NJSCOPE.sp7": "the separate NJ-1040NR of a nonresident couple with interest or dividends from accounts they hold together (test/engine/new-jersey-part-year.test.ts): zero, or says so",
    // Column B of interest and dividends is 0 on every NJ-1040NR: a nonresident's are New Jersey income only from a New
    // Jersey business, which it refuses (NJSCOPE.nr2).
    "NJNR.16B": "a nonresident's interest from New Jersey sources, which is always 0 here ([NRI-26] p.11)",
    "NJNR.17B": "a nonresident's dividends from New Jersey sources, which is always 0 here ([NRI-26] p.11)",
    // A nonresident's dividends, deductions, estimated payments and refund with the federal return attached, worked out by
    // hand in test/engine/new-jersey-part-year.test.ts, in no golden case of the figures (a part-year nonresident's medical
    // expenses and NJBEST deduction are in nj-py-nr-deductions-other-months.json).
    "NJNR.own17A": "a nonresident's dividends from everywhere (test/engine/new-jersey-part-year.test.ts): zero in the figures' cases",
    "NJNR.17A": "a nonresident's dividends from everywhere (test/engine/new-jersey-part-year.test.ts): zero in the figures' cases",
    "NJNR.37b": "a nonresident's NJCLASS deduction (test/engine/new-jersey-part-year.test.ts): zero in the figures' cases",
    "NJNR.37c": "a nonresident's tuition deduction (test/engine/new-jersey-part-year.test.ts): zero in the figures' cases",
    "NJNR.51": "a nonresident's estimated payments (test/engine/new-jersey-part-year.test.ts): zero in the figures' cases",
  },
} satisfies StateFixture;

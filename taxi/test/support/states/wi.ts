import type { StateFixture } from "../state-fixtures.ts";

// Wisconsin's 2026 resident return, Form 1 with Schedules I, AD, SB, WD and WI-2441 (rules/us/2026/states/wi/; Build
// SUG-6889, figures SUG-9741), printed on the Wisconsin Department of Revenue's own forms.
export default {
  code: "WI",
  name: "Wisconsin",
  task: "SUG-6889 (figures SUG-9741)",
  years: [2026],
  // DOR accepts reproductions of its official forms with prior approval (its Approval Requirements for Substitute Tax
  // Forms), printed on DOR's own 2026 forms (SUG-10763 §10.1, Taxi Lead; SUG-6889).
  caution: "The Wisconsin Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Wisconsin's Form 1",
    printed: "Wisconsin's",
    "app.getting-started.printedForms": "Wisconsin's",
    printedDownload: "Wisconsin's for a Wisconsin return",
    "overview.alsoPrepares": "Wisconsin's (Form 1, printed on the Wisconsin Department of Revenue's own 2026 forms)",
    canadaFromFederal: "Wisconsin",
  },
  // Wisconsin's questions with no default, and the veterans credit's, for a Wisconsin resident from 2026 (SUG-6889): each
  // No or 0, for cp-legally-separated-wisconsin.
  rerun: {
    answers: { livedInStateAllYear: true, wiOtherAdditions: false, wiOtherSubtractions: false, wiOtherCredits: false, wiVeteranCredit: false, wiStillbirths: "0" },
    questions: /^wi[A-Z]/,
  },
  writtenYears: {
    "questions.wiHasLossCarryover": "Wisconsin's $500 limit on a net capital loss for years before 2023: the law's date",
  },
  alwaysZero: {
    // Wisconsin (2026, rules/us/2026/states/wi/scope.yaml): each WISCOPE line is zero, or says what Form 1 doesn't handle
    // (test/engine/wisconsin.test.ts checks each says so and stops the printing).
    "WISCOPE.return": "situations Taxi's Wisconsin return doesn't handle: zero, or says so",
    "WISCOPE.additions": "other Wisconsin additions (Schedule AD, Schedule I): zero, or says so",
    "WISCOPE.subtractions": "other Wisconsin subtractions (Schedule SB): zero, or says so",
    "WISCOPE.credits": "Schedule CR, farmland preservation or the repayment credit: zero, or says so",
    "WISCOPE.medical": "insurance premiums subtracted on Schedule SB with medical expenses on Schedule A: zero, or says so",
    "WISCOPE.gifts": "gifts to charity over half of federal AGI for Wisconsin: zero, or says so",
    "WISCOPE.eic": "an earned income credit with a Schedule I adjustment (Schedule I, Part III): zero, or says so",
    "WISCOPE.veteran": "the veterans and surviving spouses credit with a homestead credit: zero, or says so",
    "WISCOPE.homestead": "a homestead credit over Schedule H's largest ($1,168): zero, or says so",
    "WI.ownNonqualified": "retirement income not from a qualified plan or an IRA, which the retirement income subtraction leaves out: no golden case has one (test/engine/wisconsin.test.ts)",
    "DEP.wiTuition": "a dependent child's tuition on Schedule SB, line 8: no golden case has one (test/engine/wisconsin.test.ts)",
    "WI.ownLongCarryover": "a Wisconsin long-term capital loss carryover: no golden case has one (test/engine/wisconsin.test.ts)",
    "WIWD.16": "Schedule WD, line 16, a Wisconsin long-term capital loss carryover: no golden case has one (test/engine/wisconsin.test.ts)",
  },
} satisfies StateFixture;

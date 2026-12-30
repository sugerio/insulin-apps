import type { StateFixture } from "../state-fixtures.ts";

// Hawaii's 2026 resident return, Form N-11 (rules/us/2026/states/hi/; Build SUG-12286, figures SUG-11023).
export default {
  code: "HI",
  name: "Hawaii",
  task: "SUG-12286 (figures SUG-11023)",
  years: [2026],
  // Pub. EF-4 (2026) (SUG-11023 §9.1): "DOTAX will only accept reproduced Hawaii tax forms that have received approval
  // through FRP", every year, with no exception published for its own writeable Form N-11 filled in by software.
  caution: "The Hawaii Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Hawaii's Form N-11",
    "app.us-tax-basics.notOutAgencies": "the Hawaii Department of Taxation,",
    // Form N-11 starts from federal AGI, and Hawaii credits a foreign country's tax the federal credit doesn't use
    // (Schedule CR; HISCOPE.foreignTax refuses it).
    canadaFromFederal: "Hawaii",
    canadaCreditUnused: "Hawaii",
  },
  alwaysZero: {
    // A head of household's own choice to itemize, which their spouse filing separately reads (HI.itemizes): no golden case
    // has a head of household who itemizes for Hawaii; test/engine/hawaii.test.ts works one out.
    "HI.headItemizes": "a head of household's own choice to itemize for Hawaii, which a spouse filing separately reads: zero in the cases, where no head of household itemizes",
    // Hawaii (2026, rules/us/2026/states/hi/): each HISCOPE line is zero, or says what Form N-11 doesn't handle
    // (test/engine/hawaii.test.ts checks each says so and stops the printing).
    "HISCOPE.return": "situations Taxi's Hawaii return doesn't handle (ST.scope and Hawaii's refusals of answers and federal amounts): zero, or says so",
    "HISCOPE.additions": "another Hawaii addition (Form N-11, line 10): zero, or says so",
    "HISCOPE.subtractions": "another Hawaii subtraction (Form N-11, lines 16 to 18): zero, or says so",
    "HISCOPE.credits": "another Hawaii credit (Schedule CR): zero, or says so (hi-other-credits-refused.json)",
    "HISCOPE.scheduleJ": "a pension Hawaii taxes only in part (Schedule J): zero, or says so (hi-pension-schedule-j-refused.json)",
    "HISCOPE.disability": "the $7,000 disability exemption (Form N-172): zero, or says so (hi-disability-exemption-refused.json)",
    "HISCOPE.foreignExcluded": "foreign earned income excluded on Form 2555, which Hawaii taxes: zero, or says so",
    "HISCOPE.foreignTax": "foreign tax the federal return doesn't credit in full, Canada's included (Schedule CR, line 12): zero, or says so",
    "HISCOPE.careStudent": "dependent care benefits with a full-time student spouse (Schedule X, Section B): zero, or says so",
    "HISCOPE.computed": "situations Taxi's Hawaii return doesn't handle, found in its own lines: zero, or says so",
    "HISCOPE.presence": "someone counted for the food/excise or renters' credit not in Hawaii long enough: zero, or says so",
    "HISCOPE.gifts": "gifts to charity over 30% of Hawaii AGI, itemizing: zero, or says so",
    "HISCOPE.premiums": "mortgage insurance premiums the federal return phases out entirely: zero, or says so",
    "HISCOPE.tips": "a tips deduction with Hawaii itemized deductions more than line 23, until the Department of Taxation says (SUG-11023 Q2): zero, or says so (hi-tips-itemizer.json)",
  },
} satisfies StateFixture;

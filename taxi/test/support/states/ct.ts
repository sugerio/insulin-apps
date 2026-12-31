import type { StateFixture } from "../state-fixtures.ts";

// Connecticut's 2026 resident return, Form CT-1040 with Schedules 1, 3 and 4, Schedule CT-EITC and Schedule
// CT-Dependent (rules/us/2026/states/ct/; Build SUG-12276, figures SUG-9749), its entries listed to write by hand on the
// Department of Revenue Services' own forms, not printed.
export default {
  code: "CT",
  name: "Connecticut",
  task: "SUG-12276 (figures SUG-9749)",
  years: [2026],
  // The Department of Revenue Services' agreement for substitute and computer-generated forms binds tax software
  // developers, and its forms aren't fill-in forms, so its entries are written by hand (SUG-9749 §9.1). Its 2026 forms are
  // out: Form CT-1040, Schedule CT-EITC and Schedule CT-Dependent, each listed, never drawn on.
  listed: { agency: "the Connecticut Department of Revenue Services", site: "portal.ct.gov", forms: ["CT1040", "CTEITC", "CTDEP"], hand: "in blue or black ink", printed: true },
  docs: {
    returnForm: "Connecticut's Form CT-1040",
    printedDownload: "the list of Connecticut's entries for a Connecticut return",
    listedByHandPossessive: "Connecticut's",
    canadaFromFederal: "Connecticut",
  },
  alwaysZero: {
    // Connecticut (2026, rules/us/2026/states/ct/): each CTSCOPE line is zero, or says what the CT-1040 doesn't handle
    // (test/engine/connecticut.test.ts checks each says so and stops the printing). The CT-1040's lines that are 0 in Taxi's
    // scope aren't defined (Figures SUG-9749 §10.5).
    "CTSCOPE.return": "situations Taxi's Connecticut return doesn't handle (ST.scope and Connecticut's refusals): zero, or says so",
    "CTSCOPE.additions": "another Connecticut addition (Schedule 1, lines 33 to 37): zero, or says so (test/engine/connecticut.test.ts)",
    "CTSCOPE.subtractions": "another Connecticut subtraction (Schedule 1, lines 43, 46, 47, 48a, 48c and 49): zero, or says so (test/engine/connecticut.test.ts)",
    "CTSCOPE.credits": "a Connecticut credit Taxi doesn't prepare (Schedule CT-IT Credit and the like): zero, or says so (ct-other-credits-refused.json)",
    "CTSCOPE.amt": "the federal alternative minimum tax, so Form CT-6251: zero, or says so (ct-amt-nra-hoh-refused.json)",
    "CTSCOPE.publicBenefit": "refundable credits given back on Schedule 3-A with an earned income credit: zero, or says so (ct-public-benefit-eitc-refused.json)",
    "CTSCOPE.nraHoh": "a married head of household whose spouse is a nonresident alien, living apart or not: zero, or says so (ct-nra-hoh-refused.json, ct-nra-hoh-lived-apart-refused.json)",
    "CTSCOPE.qssPension": "a qualifying surviving spouse with pension, annuity or IRA income: zero, or says so (ct-qss-pension-refused.json)",
  },
} satisfies StateFixture;

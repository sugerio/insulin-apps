import type { StateFixture } from "../state-fixtures.ts";

// Nebraska's 2026 resident return, Form 1040N with Schedule I, Form 2441N and Form PTC (rules/us/2026/states/ne/; Build
// SUG-12282, figures SUG-11019), printed on the Nebraska Department of Revenue's own 2026 forms.
export default {
  code: "NE",
  name: "Nebraska",
  task: "SUG-12282 (figures SUG-11019)",
  years: [2026],
  // DOR's Guidelines for Substitute Nebraska Tax Forms (7-203, Rev. 7-2024): a letter of intent and DOR's written
  // approval for "any Nebraska tax form that is not furnished by DOR and is ... computer-produced, or programmed"
  // (SUG-11019 §9.1).
  caution: "The Nebraska Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Nebraska's Form 1040N",
    printed: "Nebraska's",
    "app.getting-started.printedForms": "Nebraska's",
    printedDownload: "Nebraska's Form 1040N for a Nebraska return",
    "overview.alsoPrepares": "Nebraska's (Form 1040N, printed on the Nebraska Department of Revenue's own 2026 forms)",
    canadaFromFederal: "Nebraska",
  },
  alwaysZero: {
    // Nebraska (2026, rules/us/2026/states/ne/scope.yaml): each NESCOPE line is zero, or says what Form 1040N doesn't
    // handle (test/engine/nebraska.test.ts checks each says so and stops the printing).
    "NESCOPE.return": "situations Taxi's Nebraska return doesn't handle (ST.scope and Nebraska's refusals): zero, or says so",
    "NESCOPE.bonds": "the Nebraska and territory parts of a person's tax-exempt interest over all of it: zero, or says so (ne-bond-interest-over-entry-refused.json, test/engine/nebraska.test.ts)",
    "NESCOPE.additions": "other Nebraska additions (Schedule I, lines 4 to 14): zero, or says so (test/engine/nebraska.test.ts)",
    "NESCOPE.subtractions": "other Nebraska subtractions (Schedule I, line 17 beyond Form 1099-INT box 3, and lines 18 to 48 but 19, 22, 34, 35 and 41): zero, or says so (test/engine/nebraska.test.ts)",
    "NESCOPE.credits": "other Nebraska credits (Form 1040N, lines 21, 22, 24 to 33, 41, 43, 46, 47 and 49 to 51): zero, or says so (ne-other-credits-refused.json)",
  },
} satisfies StateFixture;

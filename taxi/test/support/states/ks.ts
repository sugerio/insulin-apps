import type { StateFixture } from "../state-fixtures.ts";

// Kansas's 2026 resident return, Form K-40 with Schedule S and Kansas Schedule A (rules/us/2026/states/ks/; Build
// SUG-12278, figures SUG-11014), printed on the Kansas Department of Revenue's own forms.
export default {
  code: "KS",
  name: "Kansas",
  task: "SUG-12278 (figures SUG-11014)",
  years: [2026],
  // SUG-11014 §9.1: only "an original preprinted form or an approved computer-generated version of the K-40, Schedule S,
  // Schedule A and Forms K-40V should be filed" (its 2026 booklet, p. 4), and KDOR approves software vendors to file
  // substitute paper forms.
  caution: "The Kansas Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Kansas's Form K-40",
    printed: "Kansas's",
    "app.getting-started.printedForms": "Kansas's",
    printedDownload: "Kansas's Form K-40 for a Kansas return",
    "overview.alsoPrepares": "Kansas's (Form K-40, printed on the Kansas Department of Revenue's own 2026 forms)",
    canadaFromFederal: "Kansas",
    canadaCreditUnused: "Kansas",
  },
  alwaysZero: {
    // Kansas (2026, rules/us/2026/states/ks/): each KSSCOPE line is zero, or says what the K-40 doesn't handle
    // (test/engine/kansas.test.ts checks each says so and stops the printing), and the lines that are 0 in Taxi's scope
    // (Figures SUG-11014 §10; the K-40's other such lines aren't defined).
    "KSSCOPE.return": "situations Taxi's Kansas return doesn't handle (ST.scope and Kansas's refusals): zero, or says so",
    "KSSCOPE.additions": "another Kansas addition (Schedule S, lines A3 to A8): zero, or says so (ks-other-additions-refused.json)",
    "KSSCOPE.subtractions": "another Kansas subtraction (Schedule S, lines A11 and A17 to A25): zero, or says so (ks-other-subtractions-refused.json)",
    "KSSCOPE.credits": "another Kansas credit (Form K-40, lines 15 and 23): zero, or says so (ks-other-credits-refused.json)",
    "KSSCOPE.publicBenefit": "a Kansas earned income tax credit with Schedule 3-A's benefit taken back (R-KS4): zero, or says so (ks-public-benefit-refused.json)",
    "KSSCOPE.canadaTax": "Canada's tax on income from Canada the federal foreign tax credit leaves unused (Form K-40, line 13): zero, or says so (test/engine/kansas.test.ts)",
    "KSSCOPE.requirement": "whether Kansas requires the return can't be told (R-KS7, SUG-12743): zero, or says so (ks-joint-claimable-refused.json, ks-broker-sales-cant-tell-refused.json, ks-home-sale-refused.json)",
    "KSA.8b": "home mortgage interest not on a Form 1098: the federal return refuses it (SA.8b)",
    "KSR.ownUsDividends": "a fund's dividends from U.S. government obligations (Schedule S, line A12): no golden case has one (test/engine/kansas.test.ts)",
    "KSR.small": "a Kansas balance due or refund under $5: no golden case has one (test/engine/kansas.test.ts)",
    "KSR.foreignTaxLeft": "foreign tax on Forms 1099 the federal credit leaves unused, where Kansas has tax: no golden case has one (test/engine/kansas.test.ts)",
  },
} satisfies StateFixture;

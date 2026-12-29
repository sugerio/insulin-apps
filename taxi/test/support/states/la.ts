import type { StateFixture } from "../state-fixtures.ts";

// Louisiana's 2026 resident return, Form IT-540 (rules/us/2026/states/la/; Build SUG-11857, figures SUG-9748).
export default {
  code: "LA",
  name: "Louisiana",
  task: "SUG-11857 (figures SUG-9748)",
  years: [2026],
  // SUG-9748 §9.1, under Taxi Lead's standard of SUG-10753 Q2: LDR's Approved Software Vendors page approves each vendor
  // form by form, its paper IT-540-2D among them, with no published exception for its own fill-in form.
  caution: "The Louisiana Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Louisiana's Form IT-540",
    notOutDepartmentOfRevenue: "Louisiana",
    canadaFromFederal: "Louisiana",
  },
  alwaysZero: {
    // Louisiana (2026, rules/us/2026/states/la/scope.yaml): each LASCOPE line is zero, or says what the IT-540 doesn't
    // handle (test/engine/louisiana.test.ts checks each says so and stops the printing). The IT-540's lines that are always
    // 0 in Taxi's scope (12, 15, 17, 23B, 26, 33, 35, 37 and 40 to 46; SUG-9748 §10) aren't defined.
    "LASCOPE.return": "situations Taxi's Louisiana return doesn't handle (ST.scope, the community property refusal and Louisiana's own): zero, or says so",
    "LASCOPE.additions": "other Louisiana additions (Schedule E, lines 2B to 2E): zero, or says so",
    "LASCOPE.exemptions": "other Louisiana exempt income (Schedule E, codes 08E to 34E and 49E): zero, or says so (la-other-exemptions-refused.json)",
    "LASCOPE.credits": "other Louisiana credits (lines 15, 17, 21 and 26, Schedules C, F, I and J): zero, or says so",
    "LASCOPE.roadFee": "the electric and hybrid vehicle road usage fee (line 23B, Form R-19000A): zero, or says so",
    "LASCOPE.publicBenefit": "the federal earned income credit with Schedule 3-A's credits given back: zero, or says so (la-public-benefit-refused.json)",
    "LASCOPE.federal": "a federal filing requirement Taxi's facts can't settle (1099-B summaries whose gains could reach it, a main home sold at an excluded gain, a joint return with someone who can be claimed): zero, or says so (la-excluded-home-sale-refused.json)",
  },
} satisfies StateFixture;

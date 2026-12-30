import type { StateFixture } from "../state-fixtures.ts";

// Montana's 2026 resident return, Form 2 (rules/us/2026/states/mt/; Build SUG-12299, figures SUG-11025), its entries
// listed for the Department's own fill-in forms, not printed.
export default {
  code: "MT",
  name: "Montana",
  task: "SUG-12299 (figures SUG-11025)",
  years: [2026],
  // The Department's 2026 Income Tax Letter of Intent: "All companies that will reproduce State of Montana tax forms must
  // complete substitute form registration annually", naming "Software provider using Montana's official form in their
  // software" (p. 5), and it may "reject all electronic and/or paper returns submitted using your products" (p. 2)
  // (SUG-11025 §9.1). Its 2026 forms aren't out.
  listed: { agency: "the Montana Department of Revenue", site: "revenue.mt.gov", forms: [] },
  docs: {
    returnForm: "Montana's Form 2",
    notOutDepartmentOfRevenue: "Montana",
    listedPossessive: "Montana's",
    "how-it-works.listedNotOut": "Montana's",
    canadaFromFederal: "Montana",
  },
  alwaysZero: {
    // Montana (2026, rules/us/2026/states/mt/scope.yaml): each MTSCOPE line is zero, or says what Form 2 doesn't handle
    // (test/engine/montana.test.ts checks each says so and stops the printing).
    "MTSCOPE.return": "situations Taxi's Montana return doesn't handle (ST.scope and Montana's refusals): zero, or says so",
    "MTSCOPE.subtractions": "another Montana subtraction (Schedule I; R-MT1): zero, or says so (mt-other-subtractions-refused.json)",
    "MTSCOPE.additions": "another Montana addition or tax (Schedules I and IV; R-MT2): zero, or says so (mt-other-additions-refused.json)",
    "MTSCOPE.credits": "another Montana credit (Schedule III; R-MT3): zero, or says so (mt-other-credits-refused.json)",
    "MTSCOPE.elderly": "the Elderly Homeowner/Renter Credit (Schedule 2EC; R-MT4): zero, or says so (mt-elderly-credit-refused.json)",
    "MTSCOPE.publicBenefit": "the federal earned income credit with refundable credits given back on Schedule 3-A (R-MT5): zero, or says so",
    "MTSCOPE.entrepreneurMagnet": "gains Montana taxes at 0% under the Montana Entrepreneur Magnet Act (Form 2, page 2, line 4; R-MT6): zero, or says so",
  },
} satisfies StateFixture;

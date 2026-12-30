import type { StateFixture } from "../state-fixtures.ts";

// The District of Columbia's 2026 resident return, Form D-40 (rules/us/2026/states/dc/; Build SUG-12327, figures
// SUG-11028), its entries listed for the Office of Tax and Revenue's own fill-in forms, not printed.
export default {
  code: "DC",
  name: "District of Columbia",
  task: "SUG-12327 (figures SUG-11028)",
  years: [2026],
  // OTR's Software Developer Information page: "All software providers who offer tax preparation software for electronic
  // and paper tax forms are required to register", and substitute forms must be approved in advance (SUG-11028 §9.1).
  // Its agency is an Office, so its sentence names the Office's own fill-in forms. Its 2026 forms aren't out.
  listed: { agency: "the Office of Tax and Revenue", site: "otr.cfo.dc.gov", noun: "Office", forms: [] },
  docs: {
    returnForm: "the District of Columbia's Form D-40",
    "app.us-tax-basics.notOutAgencies": "the District of Columbia's Office of Tax and Revenue,",
    listedPossessive: "the District of Columbia's",
    "how-it-works.listedNotOut": "the District of Columbia's",
    canadaFromFederal: "the District of Columbia",
  },
  alwaysZero: {
    // The District of Columbia (2026, rules/us/2026/states/dc/scope.yaml): each DCSCOPE line is zero, or says what the
    // D-40 doesn't handle (test/engine/district-of-columbia.test.ts checks each says so and stops the printing).
    "DCSCOPE.additions": "another District of Columbia addition (D-40 line 5, Schedule I Calculation A): zero, or says so",
    "DCSCOPE.subtractions": "another District of Columbia subtraction (D-40 line 11, Schedule I Calculation B): zero, or says so",
    "DCSCOPE.credits": "a DC Schedule U or Schedule N credit: zero, or says so",
    "DCSCOPE.coverage": "health coverage not every month, or an exemption (Schedule HSR): zero, or says so",
    "DCSCOPE.propertyTax": "the homeowner and renter property tax credit (Schedule H): zero, or says so",
    "DCSCOPE.childCare": "the Keep Child Care Affordable Tax Credit (Schedule ELC): zero, or says so",
    "DCSCOPE.franchise": "a business that must file Form D-30: zero, or says so",
    "DCSCOPE.eitcPhaseout": "the DC earned income tax credit without a qualifying child in the band OTR's unpublished 2026 phase-out amount can change: zero, or says so (R-DC8, interim)",
    // SUG-11028 §10: lines Taxi's scope keeps at 0, null only where a refusal enters them.
    "D40.22": "DC Schedule U's nonrefundable credits: none in Taxi's scope (ST.scope, R-DC3 and R-DC7 enter here)",
    "D40.25": "the health care shared responsibility payment: 0 with full-year coverage (R-DC4 refuses the rest)",
    "D40.28": "the property tax credit (Schedule H): refused (R-DC5)",
    "D40.29": "DC Schedule U's refundable credits: none in Taxi's scope (R-DC3, R-DC6 and R-DC7 enter here)",
    "DC.from17": "zero once line 16 is worked out: lines from 17 on wait for it",
    // Lines the figures' cases keep at 0, tested in test/engine/district-of-columbia.test.ts.
    "DCSJ.loan": "a column's student loan interest deduction: the joint case both paid is refused a comparison (dc-joint-student-loan); one spouse's own is in district-of-columbia.test.ts",
    "DC.columnLoan": "DCSJ.loan in cents, for the columns' check: zero in the figures' cases as DCSJ.loan is",
    "DCR.federalCopy": "a gross income over $500,000 ($1,000,000 joint), for the federal copy's note: no case is that high; district-of-columbia.test.ts checks it",
  },
} satisfies StateFixture;

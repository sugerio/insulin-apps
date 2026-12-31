import type { StateFixture } from "../state-fixtures.ts";

// Delaware's 2026 resident return, Form PIT-RES with Schedules PIT-RSA and PIT-RSS (rules/us/2026/states/de/; Build
// SUG-12300, figures SUG-11026), its entries listed for the Division's own fill-in forms, not printed.
export default {
  code: "DE",
  name: "Delaware",
  task: "SUG-12300 (figures SUG-11026)",
  years: [2026],
  // The Division of Revenue's Approval Process page: "To include a Delaware tax return in your software package, each form
  // must receive OCR Approval by the Delaware Division of Revenue", and its 2026 Letter of Intent may "reject all electronic
  // and/or paper returns submitted using your products" (SUG-11026 §9.1; letter 12 of SUG-10856). Its agency is a Division,
  // so its sentence names the Division's own fill-in forms (§9.1.2). Its 2026 forms aren't out.
  listed: { agency: "the Delaware Division of Revenue", site: "revenue.delaware.gov", forms: [], noun: "Division" },
  docs: {
    returnForm: "Delaware's Form PIT-RES",
    "app.us-tax-basics.notOutAgencies": "the Delaware Division of Revenue,",
    listedPossessive: "Delaware's",
    "how-it-works.listedNotOut": "Delaware's",
    // Its credit is for tax paid to another state or the District of Columbia only (30 Del. C. 1111(a)), so none for Canada's.
    canadaFromFederal: "Delaware",
  },
  alwaysZero: {
    // Delaware (2026, rules/us/2026/states/de/): each DESCOPE line is zero, or says what Form PIT-RES doesn't handle
    // (test/engine/delaware.test.ts checks each says so and stops the printing), the lines R-DE1 to R-DE3 refuse (Figures
    // SUG-11026 §10), and what no figures case has.
    "DESCOPE.return": "situations Taxi's Delaware return doesn't handle (ST.scope, and a joint-account amount outside the forms' amounts): zero, or says so",
    "DESCOPE.additions": "another Delaware addition (Form PIT-RES, line 3; R-DE1): zero, or says so (de-other-additions-refused.json)",
    "DESCOPE.subtractions": "another Delaware subtraction (lines 7 and 8a; R-DE2): zero, or says so (de-other-subtractions-refused.json)",
    "DESCOPE.credits": "another Delaware credit or payment (lines 30, 37 to 39; R-DE3): zero, or says so (de-other-credits-refused.json)",
    "DESCOPE.publicBenefit": "Schedule 3-A's refundable credits given back with a federal earned income credit (line 34; R-DE4): zero, or says so (de-public-benefit-refused.json)",
    "DESCOPE.itemizedLimit": "federal itemized deductions reduced in the 37% bracket (line 13; R-DE6): zero, or says so",
    "DESCOPE.jointPension": "a pension exclusion at 60 or over that a joint-account amount's capital part changes (line 6; R-DE7): zero, or says so (de-joint-account-loss-refused.json)",
    "DESCOPE.domicile": "someone 60 or over with a pension or retirement income, domiciled in Delaware less than 3 years (line 6; R-DE5): zero, or says so (de-pension-domicile-refused.json)",
    "DESCOPE.jointAmount": "a joint-account amount outside the person's own interest, dividends, gains and losses: zero, or says so (test/engine/delaware.test.ts)",
    "DE.jointOutside": "a joint-account amount outside the person's own interest, dividends, gains and losses: no figures case has one (test/engine/delaware.test.ts)",
    "DE.domicileRefused": "R-DE5 read by the line 6 worksheet: zero, or says so",
    "PITRES.3": "other additions (fiduciary adjustments, depletion, net operating loss carrybacks): refused (R-DE1)",
    "DEJ.3": "other additions: refused (R-DE1)",
    "PITRES.7": "other subtractions (a Delaware tax refund, fiduciary adjustments and the like): refused (R-DE2)",
    "DEJ.7": "other subtractions: refused (R-DE2)",
    "PITRES.30": "the credits of Form PIT-CRS: refused (R-DE3)",
    "DEJ.30": "the credits of Form PIT-CRS: refused (R-DE3)",
    "DERSA.8b": "home mortgage interest not on a Form 1098: the federal return refuses it",
    "DE.otherSales": "sales other than on Forms 1099-B, read for a joint-account amount's capital part: no figures case has them",
    "DEF.unattributed": "an amount of a couple's federal AGI held only jointly, which stops the comparison with Filing Status 4 (Taxi Lead's interim rule N7): no figures case has one (test/engine/delaware.test.ts)",
    "DER.notComparedJointly": "the not-compared note for an amount held only jointly (N7): no figures case has one (test/engine/delaware.test.ts)",
    "DEC.2": "other states' bond interest in a Filing Status 4 column: no figures couple compared has it (test/engine/delaware.test.ts)",
    "DEC.5": "U.S. obligation interest in a Filing Status 4 column: no figures couple compared has it (test/engine/delaware.test.ts)",
    "DEC.able": "ABLE contributions in a Filing Status 4 column: no figures couple compared has them (test/engine/delaware.test.ts)",
    "DEF.k": "dependants' $110s in Column A: in every figures couple the best split, or a tie with the fewest in Column A, puts them all in Column B (test/engine/delaware.test.ts)",
    "DEC.29": "the volunteer firefighter credit in a Filing Status 4 column: no figures couple has a firefighter (test/engine/delaware.test.ts)",
    "DES.itemize": "both spouses' separate returns itemizing: no figures case has one (test/engine/delaware.test.ts)",
  },
} satisfies StateFixture;

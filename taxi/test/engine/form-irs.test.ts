import { describe, expect, it } from "vitest";
import { ftbLineOf, lineOf, measureIrsForm, nyLineOf, xfaLabels, type IrsField } from "../../scripts/form-irs.ts";

// The layout script's IRS mode (scripts/form-irs.ts): an IRS fill-in form is placed by its fields' boxes and the labels
// its XFA part gives them, not measured from the drawing. The real forms are placed by npm run form-layout; these pin
// how a label names its line, how the XFA part names its fields, and what goes where.

const field = (name: string, label: string, place: Partial<IrsField> = {}): IrsField => ({
  name,
  kind: "text",
  page: 1,
  x: 504,
  y: 330,
  width: 72,
  height: 12,
  right: true,
  comb: false,
  label,
  ...place,
});

describe("an IRS form's layout", () => {
  it("reads the line number a label starts its line with", () => {
    expect(lineOf("1e. Taxable dependent care benefits from Form 2441, line 26.")).toBe("1e");
    expect(lineOf("Income. Attach Form(s) W-2 here. If you did not get a Form W-2, see instructions. 1a. Total amount from Form(s) W-2, box 1.")).toBe("1a");
    // Not the page's number; a line lettered in its label is that part; a line after a heading with a colon.
    expect(lineOf("Page 2. Tax and Credits. 11b. Amount from line 11a (adjusted gross income).")).toBe("11b");
    expect(lineOf("Payments and Refundable Credits. 25. Federal income tax withheld from: a. Form(s) W-2.")).toBe("25a");
    expect(lineOf("Individuals: 13. Modified adjusted gross income (see instructions).")).toBe("13");
    // A table's row isn't a line.
    expect(lineOf("Row: 1. Column: (d) Qualified expenses you incurred and paid in 2025.")).toBeNull();
    expect(lineOf("Your first name and middle initial.")).toBeNull();
  });

  it("names each field of the XFA part by its path below the page, counting the names under each parent", () => {
    const template = `<template><subform name="topmostSubform"><subform name="Page1">
      <field name="f1_01"><assist><speak>Your first name.</speak></assist></field>
      <subform name="Checkbox_ReadOrder"><field name="c1_8"><assist><speak>Single.</speak></assist></field>
        <field name="c1_8"><assist><speak>Married filing jointly.</speak></assist></field></subform>
      <field name="c1_8"><assist><speak>Head of household (H O H).</speak></assist></field>
      <area><field name="f1_47"><para hAlign="right"/><assist><speak>1a. Wages &amp; tips.</speak></assist></field></area>
    </subform></subform></template>`;
    expect(Object.fromEntries(xfaLabels(template))).toEqual({
      "f1_01[0]": { text: "Your first name.", right: false },
      "Checkbox_ReadOrder[0].c1_8[0]": { text: "Single.", right: false },
      "Checkbox_ReadOrder[0].c1_8[1]": { text: "Married filing jointly.", right: false },
      "c1_8[0]": { text: "Head of household (H O H).", right: false },
      "f1_47[0]": { text: "1a. Wages & tips.", right: true },
    });
  });

  it("places an amount by its line number at its box's right end, and each named place by its field", () => {
    const measured = measureIrsForm(
      [
        field("f1_47[0]", "1a. Total amount from Form(s) W-2, box 1."),
        field("f1_14[0]", "Your first name and middle initial.", { x: 36, y: 684, width: 215, height: 14, right: false }),
        field("c1_8[0]", "Head of household (H O H).", { kind: "tick", x: 350, y: 578, width: 8, height: 8, right: false }),
        field("f1_9[0]", "4. Number of qualifying children.", { right: false, x: 410, width: 70 }),
        field("y1[0]", "3. Child 1. Year. Digit 1 of 4.", { right: false, comb: true, x: 100, width: 10 }),
        ...["y2[0]", "y3[0]", "y4[0]"].map((name, index) => field(name, `3. Digit ${index + 2} of 4.`, { right: false, comb: true, x: 118 + index * 18, width: 10 })),
        field("f1_16[0]", "Your social security number.", { right: false, comb: true }),
      ],
      {
        firstName: { field: "f1_14[0]", label: "Your first name" },
        hoh: { field: "c1_8[0]", label: "Head of household" },
        "4": { field: "f1_9[0]", label: "Number of qualifying children", count: true },
        "birthYear@1": { field: "y1[0]", label: "Child 1. Year", cells: ["y2[0]", "y3[0]", "y4[0]"] },
      },
    );
    expect(measured).toEqual({
      rows: { "1a": [1, 575.5, 332.8], "4": [1, 479.5, 332.8] },
      // A count isn't written with cents.
      plain: ["1a"],
      text: { firstName: [1, 38, 687.8, 211] },
      combs: { "birthYear@1": [1, 96, 332.8, 18] },
      ticks: { hoh: [1, 354, 582] },
    });
  });

  it("places a named row of one-digit boxes by its cells, and a later page's line of the same number as that page's", () => {
    // FTB 3506: Side 1's line 7 is a printed decimal point and two one-digit boxes (a comb of 2), line 8 an amount; the
    // worksheet on Side 2 numbers its own lines from 1, with a line 7 and a line 8 of its own.
    const fields = [
      field("3506 - 1053", "Line 7 . Enter the decimal amount shown in the chart of the instructions for line 7 .", { right: false, comb: true, maxLength: 2, x: 544.6, y: 127.4, width: 31.4, height: 11 }),
      field("3506 - 1054", "Line 8 . Multiply line 6 by the decimal amount on line 7 .", { x: 481.5, y: 114.6, width: 80.8, height: 11.5 }),
      field("3506 - 2028", "Line 7 . Compare your and your spouse’s earned income for 2024 and enter the smaller amount.", { page: 2, x: 488.6, y: 209.75, width: 84 }),
      field("3506 - 2029", "Line 8 . If filing a joint tax return, compare the amounts on line 3, line 6, and line 7.", { page: 2, x: 488.6, y: 186.7, width: 84 }),
    ];
    const ftb = { lineOf: ftbLineOf, pagePrefix: true, skipAmbiguous: true };
    expect(measureIrsForm(fields, { "7": { field: "3506 - 1053", label: "Enter the decimal amount", comb: true } }, ftb)).toEqual({
      rows: { "8": [1, 561.8, 117.1], "p2:7": [2, 572.1, 212.5], "p2:8": [2, 572.1, 189.5] },
      plain: ["8", "p2:7", "p2:8"],
      combs: { "7": [1, 544.6, 129.7, 15.7] },
    });
    // Unnamed, the worksheet's line 7 is the only amount field of that number: it took line 7's place.
    expect(measureIrsForm(fields, {}, ftb).rows["7"]).toEqual([2, 572.1, 212.5]);
    // Two of them on the later page are ambiguous, as any repeated line is: neither is a row.
    const twice = [...fields, field("3506 - 2099", "Line 7 . Another amount.", { page: 2, x: 300, y: 209.75, width: 84 })];
    expect(Object.keys(measureIrsForm(twice, { "7": { field: "3506 - 1053", label: "Enter the decimal amount", comb: true } }, ftb).rows)).toEqual(["8", "p2:8"]);
    expect(() => measureIrsForm(fields, { "8": { field: "3506 - 1054", label: "Multiply line 6", comb: true } }, ftb)).toThrow("8: 3506 - 1054 isn't a row of one-character boxes");
  });

  it("keeps a later page's line where a place names it, `p<page>:<line>`, over another field of that number there", () => {
    // An FTB form with a line 7 on page 1 and two on page 2: naming one of page 2's settles it, as naming settles any
    // repeated line.
    const fields = [
      field("a", "Line 7 . Page 1's amount."),
      field("b", "Line 7 . Page 2's first amount.", { page: 2, y: 100 }),
      field("c", "Line 7 . Page 2's second amount.", { page: 2, y: 200 }),
    ];
    const ftb = { lineOf: ftbLineOf, pagePrefix: true, skipAmbiguous: true };
    expect(measureIrsForm(fields, { "p2:7": { field: "c", label: "second amount" } }, ftb).rows).toEqual({ "7": [1, 575.5, 332.8], "p2:7": [2, 575.5, 202.8] });
  });

  it("refuses two amount fields with one line number unless one is named, and a named field that isn't the one meant", () => {
    const twice = [field("f2_17[0]", "26. Estimated tax payments."), field("f2_18[0]", "26. Amount.")];
    expect(() => measureIrsForm(twice)).toThrow("Line 26 has 2 amount fields (f2_17[0], f2_18[0]): name the one meant");
    expect(measureIrsForm(twice, { "26": { field: "f2_17[0]", label: "Estimated tax" } }).rows).toEqual({ "26": [1, 575.5, 332.8] });
    expect(() => measureIrsForm(twice, { "26": { field: "f2_18[0]", label: "Estimated tax" } })).toThrow('26: f2_18[0] is "26. Amount.", not "Estimated tax"');
    expect(() => measureIrsForm(twice, { x: { field: "f9_99[0]", label: "x" } })).toThrow("x: the form has no field f9_99[0]");
  });

  it("finds the line a New York field's name names", () => {
    expect(["Line33", "Line47a", "line16a", "Line 1"].map(nyLineOf)).toEqual(["33", "47a", "16a", "1"]);
    expect(["6 dollars15", "28a dollars", "5 dollars16", "line 3 dollars27", "Worksheet B 5 dollars15"].map(nyLineOf)).toEqual(["6", "28a", "5", "3", "B5"]);
    expect(["Line 9_box", "34Deduction", "TP_first_name", "13 IT201 filers dollars16", "17 federal adjusted gross income dollars15"].map(nyLineOf)).toEqual([null, null, null, null, null]);
  });
});

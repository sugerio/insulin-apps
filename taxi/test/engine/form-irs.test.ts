import { describe, expect, it } from "vitest";
import { azLineOf, digitRows, ftbLineOf, lineOf, measureIrsForm, mnLineOf, nyLineOf, okLineOf, vaLineOf, wiLineOf, xfaLabels, type IrsField, type IrsPlace } from "../../scripts/form-irs.ts";
import type { TextItem } from "../../scripts/form-measure.ts";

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
      // A comb keeps its number of cells, its MaxLen: a count with more digits isn't written in it.
      combs: { "7": [1, 544.6, 129.7, 15.7, 2] },
    });
    // Unnamed, the worksheet's line 7 would be the only amount field of that number and take line 7's place: refused.
    expect(() => measureIrsForm(fields, {}, ftb)).toThrow(/^Line 7: 3506 - 2028 on page 2 .* took the row "7"/);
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

  describe("a field left out of the rows", () => {
    // FTB 3506 as it is: Side 1's Part III lines 7 and 9 are a printed decimal point and a comb of two cells, lines 8 and
    // 10 amounts; Side 2's worksheet for 2024 expenses numbers its own lines from 1, with a line 7, 8 and 9 of its own.
    const F3506 = [
      field("3506 - 1053", "Line 7 . Enter the decimal amount shown in the chart of the instructions for line 7 .", { right: false, comb: true, maxLength: 2, x: 544.6, y: 127.4, width: 31.4, height: 11 }),
      field("3506 - 1054", "Line 8 . Multiply line 6 by the decimal amount on line 7 .", { x: 481.5, y: 114.6, width: 80.8, height: 11.5 }),
      field("3506 - 1055", "Line 9 . Enter the decimal amount shown in the chart of the instructions for line 9 .", { right: false, comb: true, maxLength: 2, x: 544.3, y: 103.5, width: 32.2, height: 11 }),
      field("3506 - 1056", "Line 10 . Multiply line 8 by the decimal amount on line 9 .", { x: 481.5, y: 90.3, width: 80.8, height: 11.5 }),
      field("3506 - 2028", "Line 7 . Compare your and your spouse’s earned income for 2024 and enter the smaller amount.", { page: 2, x: 488.6, y: 209.75, width: 84 }),
      field("3506 - 2029", "Line 8 . If filing a joint tax return, compare the amounts on line 3, line 6, and line 7.", { page: 2, x: 488.6, y: 186.7, width: 84 }),
      field("3506 - 2030", "Line 9 . Enter the decimal amount based on the federal adjusted gross income for 2024.", { page: 2, x: 488.6, y: 175, width: 84 }),
    ];
    const ftb = { lineOf: ftbLineOf, pagePrefix: true, skipAmbiguous: true };
    const PART_III = {
      "7": { field: "3506 - 1053", label: "Line 7 . Enter the decimal amount", comb: true as const },
      "9": { field: "3506 - 1055", label: "Line 9 . Enter the decimal amount", comb: true as const },
    };

    it("refuses a later page's field taking a line number that an unnamed comb on an earlier page has (incident SUG-5507)", () => {
      expect(() => measureIrsForm(F3506, {}, ftb)).toThrow(
        'Line 7: 3506 - 2028 on page 2 ("Line 7 . Compare your and your spouse’s earned income for 2024 and enter the smaller amount.") took the row "7", ' +
          'but 3506 - 1053 on page 1 ("Line 7 . Enter the decimal amount shown in the chart of the instructions for line 7 .") has line 7 too ' +
          "and was left out of the rows: it is a comb of 2 one-character cells. " +
          "Name the place meant for line 7 in IRS_PLACES (scripts/form-layout.ts), so that page 2's field is p2:7, " +
          "or exempt 3506 - 1053 in IRS_EXEMPT there, saying why its line 7 isn't this one.",
      );
      // Naming only line 7 still leaves line 9's.
      expect(() => measureIrsForm(F3506, { "7": PART_III["7"] }, ftb)).toThrow(/^Line 9: 3506 - 2030 on page 2 .* but 3506 - 1055 on page 1 /);
    });

    it("places the worksheet's lines at p2:7 and p2:9 once Part III's combs are named, each comb with its cells", () => {
      expect(measureIrsForm(F3506, PART_III, ftb)).toEqual({
        rows: { "8": [1, 561.8, 117.1], "10": [1, 561.8, 92.8], "p2:7": [2, 572.1, 212.5], "p2:8": [2, 572.1, 189.5], "p2:9": [2, 572.1, 177.8] },
        plain: ["8", "10", "p2:7", "p2:8", "p2:9"],
        combs: { "7": [1, 544.6, 129.7, 15.7, 2], "9": [1, 544.3, 105.8, 16.1, 2] },
      });
    });

    it("refuses the same of a text field that isn't set to the right, on an FTB form and on an IRS one", () => {
      const ftbFields = [
        field("a", "Line 5 . Describe the property.", { right: false, x: 40, width: 300 }),
        field("b", "Line 5 . Enter the amount from Side 1, line 5.", { page: 2 }),
      ];
      expect(() => measureIrsForm(ftbFields, {}, ftb)).toThrow(
        'Line 5: b on page 2 ("Line 5 . Enter the amount from Side 1, line 5.") took the row "5", but a on page 1 ("Line 5 . Describe the property.") has line 5 too ' +
          "and was left out of the rows: its text isn't set to the right, so it isn't an amount. " +
          "Name the place meant for line 5 in IRS_PLACES (scripts/form-layout.ts), so that page 2's field is p2:5, or exempt a in IRS_EXEMPT there, saying why its line 5 isn't this one.",
      );
      const irsFields = [field("f1_9[0]", "5. Description of the property.", { right: false, x: 40, width: 300 }), field("f2_1[0]", "Page 2. 5. Amount.", { page: 2 })];
      expect(() => measureIrsForm(irsFields)).toThrow(
        'Line 5: f2_1[0] on page 2 ("Page 2. 5. Amount.") took the row "5", but f1_9[0] on page 1 ("5. Description of the property.") has line 5 too ' +
          "and was left out of the rows: its text isn't set to the right, so it isn't an amount. " +
          "Name the place meant for line 5 in IRS_PLACES (scripts/form-layout.ts), or exempt f1_9[0] in IRS_EXEMPT there, saying why its line 5 isn't this one.",
      );
    });

    it("keeps a field left out on the row's own page or a later one, one with no line number, and a named one", () => {
      const fields = [
        // A social security number: a comb whose label names no line.
        field("ssn", "Your social security number.", { right: false, comb: true, maxLength: 9 }),
        // Line 4's description beside its amount, on the same page.
        field("d4", "4. Description.", { right: false, x: 40, width: 300 }),
        field("a4", "4. Amount."),
        // Line 6's amount on page 1, and a comb of that number on page 2.
        field("a6", "6. Amount.", { y: 300 }),
        field("c6", "6. Code.", { page: 2, right: false, comb: true, maxLength: 3 }),
        // A named place with line 2's number, and line 2's amount on a later page.
        field("n2", "2. Name of the business.", { right: false, x: 40, width: 300 }),
        field("a2", "2. Gross receipts.", { page: 2 }),
      ];
      expect(measureIrsForm(fields, { business: { field: "n2", label: "Name of the business" } })).toEqual({
        rows: { "2": [2, 575.5, 332.8], "4": [1, 575.5, 332.8], "6": [1, 575.5, 302.8] },
        plain: ["2", "4", "6"],
        text: { business: [1, 42, 332.8, 296] },
      });
      // On an FTB form, a later page's line goes to p<page>: when the first page has an amount of that number too.
      const ftbFields = [field("a", "Line 3 . Amount."), field("b", "Line 3 . Description.", { right: false }), field("c", "Line 3 . Amount.", { page: 2 })];
      expect(measureIrsForm(ftbFields, {}, ftb).rows).toEqual({ "3": [1, 575.5, 332.8], "p2:3": [2, 575.5, 332.8] });
    });

    it("lets a field documented in IRS_EXEMPT share its line number with a later page's row, and refuses one that isn't needed", () => {
      const exempt = { "3506 - 1053": "Line 7's comb is the worksheet's line 7", "3506 - 1055": "Line 9's comb is the worksheet's line 9" };
      expect(measureIrsForm(F3506, {}, { ...ftb, exempt }).rows).toMatchObject({ "7": [2, 572.1, 212.5], "9": [2, 572.1, 177.8] });
      expect(() => measureIrsForm(F3506, PART_III, { ...ftb, exempt })).toThrow(
        "IRS_EXEMPT names 3506 - 1053, which isn't a field left out of the rows whose line number a later page's row takes: remove it",
      );
      expect(() => measureIrsForm(F3506, {}, { ...ftb, exempt: { ...exempt, "3506 - 9999": "no such field" } })).toThrow(
        "IRS_EXEMPT names 3506 - 9999, which isn't a field left out of the rows",
      );
      expect(() => measureIrsForm(F3506, {}, { ...ftb, exempt: { ...exempt, "3506 - 1055": " " } })).toThrow("IRS_EXEMPT names 3506 - 1055 without saying why");
    });

    it("refuses the same on a New York form, whose fields are named by their line", () => {
      const fields = [field("Line 9_text", "line9", { right: false, comb: true, maxLength: 4 }), field("Line9", "Line9", { page: 2 })];
      expect(() => measureIrsForm(fields, {}, { lineOf: nyLineOf })).toThrow(
        'Line 9: Line9 on page 2 ("Line9") took the row "9", but Line 9_text on page 1 ("line9") has line 9 too and was left out of the rows: it is a comb of 4 one-character cells.',
      );
    });

    it("refuses a named comb whose number of cells isn't a whole number above zero", () => {
      const comb = (maxLength: number | undefined) => [field("c", "Line 7 . Decimal.", { right: false, comb: true, maxLength })];
      expect(measureIrsForm(comb(3), { "7": { field: "c", label: "Decimal", comb: true } }, ftb).combs).toEqual({ "7": [1, 504, 332.8, 24, 3] });
      for (const maxLength of [undefined, 0, 1.5]) {
        expect(() => measureIrsForm(comb(maxLength), { "7": { field: "c", label: "Decimal", comb: true } }, ftb)).toThrow("7: c isn't a row of one-character boxes");
      }
    });

    it("refuses a comb named as anything but a comb, which would lose its cells, unless it is a text box on purpose", () => {
      const comb = (place: Partial<IrsField>) => [field("c", "Line 7 . Decimal.", { right: false, comb: true, maxLength: 2, ...place })];
      const refused = "7: c is a comb of 2 one-character cells: name it with comb: true (or text: true, for text that always fits its cells)";
      expect(() => measureIrsForm(comb({}), { "7": { field: "c", label: "Decimal", count: true } }, ftb)).toThrow(refused);
      expect(() => measureIrsForm(comb({ right: true }), { "7": { field: "c", label: "Decimal" } }, ftb)).toThrow(refused);
      expect(() => measureIrsForm(comb({}), { "7": { field: "c", label: "Decimal" } }, ftb)).toThrow(refused);
      // IT-2's box 15b, a W-2's state: two letters in two cells, written as text in the box.
      const state = comb({ x: 176.5, width: 23 });
      expect(measureIrsForm(state, { "15b@1": { field: "c", label: "Decimal", text: true } }, ftb).text).toEqual({ "15b@1": [1, 178.5, 332.8, 19] });
      expect(measureIrsForm(comb({ right: true, x: 176.5, width: 23 }), { "15b@1": { field: "c", label: "Decimal", text: true } }, ftb).text).toEqual({ "15b@1": [1, 178.5, 332.8, 19] });
      expect(() => measureIrsForm([field("t", "Line 7 . Name.", { right: false })], { name: { field: "t", label: "Name", text: true } }, ftb)).toThrow("name: text is only for a comb named as a text box");
    });
  });

  describe("a fill-in form whose entry asks for ovals or unsigned amounts (SUG-10758)", () => {
    // Like Virginia's Form 760: an amount is a comb of nine one-digit cells its label numbers, a LOSS checkbox sits
    // beside the line, and a social security number is a comb with no line number.
    const fields = [
      field("Line1", "1. Federal Adjusted Gross Income", { right: false, comb: true, maxLength: 9, x: 423.7, y: 403.2, width: 130.5, height: 16.7 }),
      field("Loss1", "Check for loss", { kind: "tick", right: false, x: 407.9, y: 405.1, width: 11.9, height: 5.8 }),
      field("Line5", "5. Social security benefits", { x: 423.2, y: 303.3, width: 131.3, height: 16.7 }),
      field("SSN", "Your social security number", { right: false, comb: true, maxLength: 9, x: 361.7, y: 660.5, width: 131.3, height: 16.7 }),
    ];
    const places = { loss1: { field: "Loss1", label: "loss" } };

    it("measures each tick box's size, and a comb its label numbers as that line's amount, with its cells", () => {
      expect(measureIrsForm(fields, places, { sizes: true, amountCombs: true })).toEqual({
        rows: { "5": [1, 554, 308.4] },
        plain: ["5"],
        combs: { "1": [1, 423.7, 408.3, 14.5, 9] },
        ticks: { loss1: [1, 413.9, 408, 11.9, 5.8] },
      });
    });

    it("measures them as before without: the tick box by its centre, and the comb left out of the rows", () => {
      expect(measureIrsForm(fields, places)).toEqual({ rows: { "5": [1, 554, 308.4] }, plain: ["5"], ticks: { loss1: [1, 413.9, 408] } });
    });

    it("refuses an amount comb whose number of cells isn't a whole number above zero", () => {
      const broken = [field("Line1", "1. Federal Adjusted Gross Income", { right: false, comb: true, x: 423.7, width: 130.5 })];
      expect(() => measureIrsForm(broken, {}, { amountCombs: true })).toThrow("1: Line1 is a comb with no number of cells, so its amount can't be placed in it");
    });
  });

  it("places a named box that isn't set to the right as an amount row ending at its box's right end (`amount`)", () => {
    // Virginia's exemptions in dollars on Form 760 ("X $930 ="): a plain box, with no alignment of its own.
    const dollars = [field("Dollars", "Total Exemptions Dollar Amount Section A", { right: false, x: 534.8, y: 474.1, width: 39.6, height: 16.5 })];
    expect(measureIrsForm(dollars, { dollarsA: { field: "Dollars", label: "Dollar Amount Section A", amount: true } })).toEqual({ rows: { dollarsA: [1, 573.9, 479.1] }, plain: ["dollarsA"] });
    // Unnamed, or named without it, the box is text, as before.
    expect(measureIrsForm(dollars, { dollarsA: { field: "Dollars", label: "Dollar Amount Section A" } })).toEqual({ rows: {}, plain: [], text: { dollarsA: [1, 536.8, 479.1, 35.6] } });
    // Only a text box holds an amount: a tick box, or a box named as a count too, is refused.
    const tick = [field("Box", "Check for loss", { kind: "tick", right: false })];
    expect(() => measureIrsForm(tick, { loss: { field: "Box", label: "loss", amount: true } })).toThrow("loss: amount is only for a text box that holds an amount");
    expect(() => measureIrsForm(dollars, { dollarsA: { field: "Dollars", label: "Section A", amount: true, count: true } })).toThrow("dollarsA: amount is only for a text box that holds an amount");
  });

  it("finds the line a Minnesota field's name names, its tooltip saying only \"Form field\"", () => {
    expect(["m1line14a", "M1Mline21a", "m1cdline7a", "M1REFline14", "12", "8a", "M1SAline29"].map(mnLineOf)).toEqual(["14a", "21a", "7a", "14", "12", "8a", "29"]);
    // Not a line: a name, an SSN, a tick, a table's cell ("a1", "b1_2"), a child's column on Schedule M1ED, and a field
    // misnamed by the form (Form M1's "FAGI" is its line D), each named in the layout script where Taxi fills it.
    expect(["YourFirstNameandInitial", "SocialSecurityNumber", "checkifsingle", "a1", "b1_2", "m1edline71stchild", "FAGI", "Form field"].map(mnLineOf)).toEqual([
      null, null, null, null, null, null, null, null,
    ]);
  });

  it("finds the line a Virginia field's tooltip starts with", () => {
    expect(
      ["1. Federal Adjusted Gross Income", "13 Total Deductions", "19a Your Virginia Witholding", "16b Multiply Line 14 by 15% (.15)", "21. 2022 Overpayment applied to 2023", "6 6. Enter Amount of Itemized Deduction Threshold"].map(vaLineOf),
    ).toEqual(["1", "13", "19a", "16b", "21", "6"]);
    // Not a line: a name or a number to write in, the cents after a box ("00"), a step of a line (Schedule A's
    // part-year steps, "12b. 1)"), and a tooltip that misprints its line ("8.c Amount", named in the layout script).
    expect(
      ["Your Social Security Number", "enter 1 if you are older than 65", "00", "12b. 1) Enter the total amount from Virginia Schedule A Lines 4, 5a, 5b", "12b. 3) Subtract Line 2 from Line 1", "8.c Amount", "Check for loss"].map(vaLineOf),
    ).toEqual([null, null, null, null, null, null, null]);
  });

  it("finds the line a Wisconsin field's tooltip names, on Form 1, its schedules, and Schedules I, AD, SB and WD", () => {
    expect(
      [
        "Line 4; Total additions to income from Schedule AD, line 33",
        "Line 10a amount - number of exemptions times $700",
        "Schedule 2, line 1, column A; Your taxable wages",
        "Schedule 1, line 9; Multiply line 7 by line 8",
        "Schedule 1, line 4, Casualty losses",
        "Line 1a; Donations for endangered resources",
        "Part 1, Line 2; Total Donations (add lines 1a through 1h)",
        "Line 25; Donations. Complete Part 1 of Schedule 3 on page 5",
        "Additons to Income - Line 22 - Manufacturing and agricultural credit",
        "Subtractions from Income - Line 50 - Add lines 45, 46d, 47d, 48d, and 49d",
        "Part I, line 1h1 - Additions (enter all amounts as positive numbers). List amount.",
        "Part 1, line 2j - Subtractions (enter all amounts as positive numbers). Total subtractions",
        "Part I, line 1a, column (d) [Proceeds (sales price)]. Amount from line 1a of Schedule D",
        "Part II, line 9a, column (h) [Gain or (loss)]. Amount from line 8a of Schedule D",
        "Part III, line 18. Combine lines 8 and 17",
        "Part IV, line 29h. If line 29f is less than line 29e",
      ].map(wiLineOf),
    ).toEqual(["4", "10a", "S2-1A", "S1-9", "S1-4", "S3-1a", "S3-2", "25", "22", "50", "1h", "2j", "1ad", "9a", "18", "29h"]);
    // Not a line: a name, a lower-case reference to another line, a "Line 17aa" box (named in the layout script), and
    // Schedule I's Parts II and III, which number their lines from 1 again in columns "Col.".
    expect(
      [
        "Your legal last name",
        "Form W-2 wages included in line 3",
        "Line 17aa; Rent paid in 2026 - heat not included",
        "Additons to Income - line 28a - Tax-option (S) corporation adjustments",
        "Part II, line 1b - Adjustments. Interest. Col. II; Amount determined under IRC in effect for Wisconsin.",
        "Part III, line 1b - Adjustments. Other (explain). Col I; Amount per 2026 federal return.",
        "Part III, line 1ai -Amount of credit on federal return.",
      ].map(wiLineOf),
    ).toEqual([null, null, null, null, null, null, null]);
  });

  describe("a fill-in form with a box of one character for each digit (SUG-10776)", () => {
    // Like New Jersey's NJ-1040: each digit of an amount is a field of one character, the line's number, its commas and
    // its decimal point printed beside and between the boxes, a little below them; the fields' names don't say their
    // line. A social security number's boxes have dashes printed between them, a name's nothing.
    const box = (name: string, x: number, y: number, place: Partial<IrsField> = {}) => field(name, "", { right: false, maxLength: 1, x, y, width: 16.4, height: 14, ...place });
    /** A row of boxes from `xs`, the first named `first`. */
    const row = (first: string, xs: number[], y: number, place: Partial<IrsField> = {}) => xs.map((x, index) => box(index === 0 ? first : `${first}_${index}`, x, y, place));
    const text = (text: string, x: number, y: number, width = 2.2): TextItem => ({ page: 1, x, y, width, height: 9, text });
    // Line 15: eight dollar boxes, then two for cents, with a comma after the second and fifth and the point after the
    // eighth; the gaps around them are wider.
    const LINE = [374, 392, 412.1, 430, 447.3, 467.5, 485.2, 502.7, 523.2, 540.6];
    const punctuation = (y: number) => [text(",", 408.9, y), text(",", 464.6, y), text(".", 520.2, y)];
    // Line 15's boxes, its first named "15"; line 52's, its first named "51" (the form names it a line too early).
    const fields = [
      ...row("15", LINE, 678.8),
      ...row("51", LINE.slice(2), 471.4),
      // A social security number: nine boxes, dashes printed after the third and fifth.
      ...row("ssn", [56, 73.2, 92.3, 112.6, 129.1, 150.6, 168.7, 186.8, 203.7], 637.4, { width: 15.7 }),
      // A name or a code: boxes with nothing printed between them.
      ...row("code", [95.1, 115.2, 134.9, 154.5], 567.3, { width: 15.7 }),
    ];
    const printed = [
      text("15.", 342.1, 677.2, 11.1),
      ...punctuation(677.2),
      text("52.", 384.1, 468.8, 11.1),
      ...punctuation(468.8).slice(1),
      text("-", 108, 635.5),
      text("-", 145.5, 635.5),
    ];

    it("reads a row of one-character boxes with a decimal point printed between them as its line's dollars and cents", () => {
      expect(digitRows(fields, printed)).toEqual({
        "15": [1, 682.6, [382.2, 400.2, 420.3, 438.2, 455.5, 475.7, 493.4, 510.9], [531.4, 548.8]],
        // By the line number the form prints beside it, not the field's name.
        "52": [1, 475.2, [420.3, 438.2, 455.5, 475.7, 493.4, 510.9], [531.4, 548.8]],
      });
    });

    it("leaves alone a social security number's, a name's or a code's boxes, and a row whose point isn't before its last two", () => {
      const others = fields.filter((each) => !/^(15|51)/.test(each.name));
      expect(digitRows(others, printed)).toEqual({});
      // A date written MM.DD has its point before its last two boxes, but no line number beside it.
      const date = row("date", [64.8, 82.5, 104.5, 122.2], 511.8, { width: 14.7 });
      expect(digitRows(date, [text(".", 99.8, 510)])).toEqual({});
      // A point with three boxes after it, or a comma among the cents, or something else printed between them.
      expect(digitRows(row("15", LINE, 678.8), [text("15.", 342.1, 677.2, 11.1), text(".", 464.6, 677.2)])).toEqual({});
      expect(digitRows(row("15", LINE, 678.8), [text("15.", 342.1, 677.2, 11.1), ...punctuation(677.2), text(",", 538.2, 677.2)])).toEqual({});
      expect(digitRows(row("15", LINE, 678.8), [text("15.", 342.1, 677.2, 11.1), ...punctuation(677.2), text("/", 445, 677.2)])).toEqual({});
      // A box that isn't one character wide breaks the row, and so does any other field between two boxes, however
      // narrow the gap it is in: a tick box, or a box a place of its own names.
      expect(digitRows([...row("15", LINE.slice(0, 4), 678.8), box("wide", 447.3, 678.8, { width: 60 })], printed)).toEqual({});
      const touching = row("15", LINE, 678.8, { width: 18 });
      expect(Object.keys(digitRows(touching, printed))).toEqual(["15"]);
      expect(digitRows([...touching, box("tick", 464, 682, { kind: "tick", width: 3, height: 3 })], printed)).toEqual({});
      expect(digitRows(touching, printed, {}, new Set(["15_4"]))).toEqual({});
    });

    it("reads a row its line number isn't printed beside when a place names its first box, and refuses a place that isn't one", () => {
      const unlabelled = printed.filter((each) => each.text !== "15.");
      expect(digitRows(fields, unlabelled)).not.toHaveProperty("15");
      expect(digitRows(fields, unlabelled, { "15": { field: "15", label: "", digits: true } })["15"]).toEqual([1, 682.6, [382.2, 400.2, 420.3, 438.2, 455.5, 475.7, 493.4, 510.9], [531.4, 548.8]]);
      expect(() => digitRows(fields, printed, { ssn: { field: "ssn", label: "", digits: true } })).toThrow(
        "ssn: ssn doesn't start a row of one-character boxes with a decimal point printed before its last two",
      );
    });

    it("refuses two rows that are the same line", () => {
      const twice = [...fields, ...row("again", LINE, 300)];
      expect(() => digitRows(twice, [...printed, text("15.", 342.1, 298.4, 11.1), ...punctuation(298.4)])).toThrow(
        "Line 15 has two rows of one-character boxes (from 10 and 10 boxes): name the one meant with digits",
      );
    });

    it("measures them only when the form's entry asks, and a line they share with another place is refused", () => {
      const withRow = [...fields, field("Line9", "9. Total.", { x: 480, y: 300, width: 72 })];
      expect(measureIrsForm(withRow, {}, { amountCombs: true, digitRows: printed })).toEqual({
        rows: { "9": [1, 551.5, 302.8] },
        plain: ["9"],
        digitCells: digitRows(fields, printed),
      });
      expect(measureIrsForm(withRow)).toEqual({ rows: { "9": [1, 551.5, 302.8] }, plain: ["9"] });
      expect(() => measureIrsForm([...fields, field("Line15", "15. Wages.")], {}, { digitRows: printed })).toThrow(
        "Line 15 is a row of one-character boxes and another place too: name the one meant",
      );
      expect(() => measureIrsForm(fields, { "15": { field: "15", label: "", digits: true } })).toThrow(
        "15: 15 is named as a row of one-character boxes, but the form isn't read for them (its entry has no negative: marked)",
      );
    });
  });

  // New Jersey's schedules (NJ-BUS-1, NJ-BUS-2, NJ-DOP) give an amount's dollars a wide box and its cents a small one
  // to its right (SUG-9752; Taxi Lead's answer Q1): the row is written as the CRA's box with a line between dollars and
  // cents is, its x the middle of the gap between the two boxes.
  describe("a dollars box with its cents in a box of its own (SUG-9752)", () => {
    const dollars = (place: Partial<IrsField> = {}) => field("4a", "4a", { x: 268, y: 610, width: 108, height: 19.5, ...place });
    const cents = (place: Partial<IrsField> = {}) => field("6b_2116446", "6b_2116446", { x: 379, y: 610, width: 21, height: 19.5, ...place });
    const place = { "1a": { field: "4a", label: "4a", cents: "6b_2116446" } };

    it("places the row in the middle of the gap, on the dollars' baseline, and leaves it out of plain", () => {
      expect(measureIrsForm([dollars(), cents()], place, { lineOf: () => null })).toEqual({ rows: { "1a": [1, 377.5, 616.5] }, plain: [] });
      // A box drawn from its top (a negative height, NJ-BUS-2's line 2a) is the same box.
      expect(measureIrsForm([dollars({ y: 629.5, height: -19.5 }), cents({ y: 629.5, height: -19.5 })], place, { lineOf: () => null }).rows).toEqual({ "1a": [1, 377.5, 616.5] });
      // Beside a plain row: only the one with cents is left out.
      const both = measureIrsForm([dollars(), cents(), field("7", "7", { x: 268, y: 450, width: 108 })], { ...place, "7": { field: "7", label: "7" } }, { lineOf: () => null });
      expect(both.plain).toEqual(["7"]);
    });

    it("refuses cents with another kind of place, and a cents box not on the row, not to its right, or too far or too small", () => {
      const fields = [dollars(), cents()];
      const kinds: Partial<IrsPlace>[] = [{ count: true }, { cells: ["6b_2116446"] }, { comb: true }, { text: true }, { digits: true }];
      for (const kind of kinds) {
        expect(() => measureIrsForm(fields, { "1a": { ...place["1a"], ...kind } }, { lineOf: () => null })).toThrow("1a: cents is for a dollars box alone, not with count, cells, comb, text or digits");
      }
      const refused = (box: Partial<IrsField>) => () => measureIrsForm([dollars(), cents(box)], place, { lineOf: () => null });
      expect(refused({ kind: "tick" })).toThrow("1a: 4a and its cents 6b_2116446 must both be text fields");
      expect(refused({ page: 2 })).toThrow("1a: its cents 6b_2116446 isn't on the row of 4a");
      expect(refused({ y: 586 })).toThrow("1a: its cents 6b_2116446 isn't on the row of 4a");
      expect(refused({ x: 240 })).toThrow("1a: its cents 6b_2116446 isn't right of 4a");
      // Touching boxes are side by side (NJ-DOP's line 4 has 0.4 points between them); overlapping ones aren't.
      expect(measureIrsForm([dollars(), cents({ x: 376 })], place, { lineOf: () => null }).rows).toEqual({ "1a": [1, 376, 616.5] });
      expect(refused({ x: 375.5 })).toThrow("1a: its cents 6b_2116446 isn't right of 4a");
      // A gap of 6 points would end the dollars 0.5 points right of their box; a box of 11 points can't hold "00".
      expect(refused({ x: 382 })).toThrow("1a: the dollars would end outside 4a");
      expect(refused({ width: 11 })).toThrow("1a: the cents wouldn't fit in 6b_2116446");
      expect(() => measureIrsForm([dollars()], place, { lineOf: () => null })).toThrow("1a: the form has no field 6b_2116446");
    });
  });

  it("finds the line a New York field's name names", () => {
    expect(["Line33", "Line47a", "line16a", "Line 1"].map(nyLineOf)).toEqual(["33", "47a", "16a", "1"]);
    expect(["6 dollars15", "28a dollars", "5 dollars16", "line 3 dollars27", "Worksheet B 5 dollars15"].map(nyLineOf)).toEqual(["6", "28a", "5", "3", "B5"]);
    expect(["Line 9_box", "34Deduction", "TP_first_name", "13 IT201 filers dollars16", "17 federal adjusted gross income dollars15"].map(nyLineOf)).toEqual([null, null, null, null, null]);
  });

  it("finds the line an Arizona field's name names, and not page 6's fields, named in order", () => {
    expect(["12", "29a", "34c", "54b", "1", "3_1c", "3_7c"].map(azLineOf)).toEqual(["12", "29a", "34c", "54b", "1", "1C", "7C"]);
    expect(["6T", "5A", "40E", "1b#2", "10c First", "Filing Status", "1d"].map(azLineOf)).toEqual([null, null, null, null, null, null, null]);
  });

  it("finds the line an Oklahoma field's name names, on Forms 511, 538-S and 511-EIC, whose columns' names keep an earlier edition's years", () => {
    expect(
      [
        "511 Part 1  Line 1 Federal Adjusted Gross Income",
        "511 Part 1 3",
        "511 Part 1 4b",
        "511 Part 2 14a",
        "511 Part 2 19",
        "511 Part 5 42",
        "511A 18",
        "511D 11",
        "511G 4",
        "538-S Part 3 1",
        "538-S Part 3 14-1",
        "538-S Part 4 15-3",
        "Part I Tax Year 2024 Line 1",
        "Part II Tax Year 2024 Line 16",
        "Part II Tax Year 2023 Line 16",
      ].map(okLineOf),
    ).toEqual(["1", "3", "4b", "14a", "19", "42", "A18", "D11", "G4", "1", "14", "15", "1", "16", "p16"]);
    // Not a line: a box beside one (line 11's number of exemptions, line 14's and 17's codes, line 29's number of students,
    // 538-S line 15's number of exemptions), the parts of a percentage, a donation, 538-S's dependents, a name and a tick.
    expect(
      [
        "511 Part 2 11 A",
        "511 Part 2 14-1",
        "511 Part 2 18 Line #",
        "511 Part 3 29 Number of Eligible Students",
        "538-S Part 4 15-1",
        "511F 6a",
        "511H 1 Total",
        "538-S Part 2 5a",
        "511 Your First Name",
        "511D 7 Yes",
      ].map(okLineOf),
    ).toEqual([null, null, null, null, null, null, null, null, null, null]);
  });

  describe("a row with no field of its own, at the line code the form prints (Arizona's Form 140)", () => {
    // Page 6's line W has a field; lines X and Z, below it, have none, and the form prints their codes at its column.
    const fields = [field("6W", "6W", { page: 6, x: 469, y: 136, width: 71, height: 13 })];
    const printed: TextItem[] = [
      { page: 6, x: 467, y: 137, width: 6, text: "W" },
      { page: 6, x: 50, y: 111, width: 6, text: "X" },
      { page: 6, x: 469, y: 111, width: 6, text: "X" },
      { page: 6, x: 470, y: 74, width: 6, text: "Z" },
    ];

    it("places it on the code's baseline at the field's right end, and leaves the field its own row", () => {
      const measured = measureIrsForm(fields, { X: { field: "6W", label: "6W", printed: "X" }, Z: { field: "6W", label: "6W", printed: "Z" } }, { lineOf: () => "W", printed });
      expect(measured.rows).toEqual({ W: [6, 539.5, 139.3], X: [6, 539.5, 111], Z: [6, 539.5, 74] });
    });

    it("refuses a code printed twice or not at all at the field's column, and a form not read for its text", () => {
      expect(() => measureIrsForm(fields, { Y: { field: "6W", label: "6W", printed: "Y" } }, { printed })).toThrow('Y: page 6 prints "Y" 0 times at 6W\'s column');
      const twice = [...printed, { page: 6, x: 480, y: 100, width: 6, text: "X" }];
      expect(() => measureIrsForm(fields, { X: { field: "6W", label: "6W", printed: "X" } }, { printed: twice })).toThrow('X: page 6 prints "X" 2 times at 6W\'s column');
      expect(() => measureIrsForm(fields, { X: { field: "6W", label: "6W", printed: "X" } })).toThrow("X: 6W names a printed line code, but the form isn't read for its text");
    });
  });

  describe("a place found by its label, the PDF's names saying nothing (New York's 2025 IT-2 and IT-1099-R as reissued, SUG-13427)", () => {
    // Each record's box has the same label: two records on page 1 and one on page 2, listed out of order, as the PDF
    // lists them, and a box whose label starts the same.
    const gross = "Box 1 Gross distribution";
    const fields = [
      field("Page 1 Zone 84", gross, { right: false, x: 35, y: 240, width: 104.5 }),
      field("Page 2 Zone 12", gross, { right: false, page: 2, x: 35.5, y: 598.5, width: 103.5 }),
      field("Page 1 Zone 19", gross, { right: false, x: 35.5, y: 503, width: 103 }),
      field("Page 1 Zone 48", "Box 14 State tax withheld (for NY State)", { right: false, x: 435, y: 564.5, width: 103 }),
    ];
    const record = (nth: number, page = 1, of = page === 1 ? 2 : 1) => ({ label: gross, page, nth, of, amount: true as const });

    it("takes the nth of the page's fields with that whole label, from the top", () => {
      expect(measureIrsForm(fields, { "1@1": record(1), "1@2": record(2), "1@3": record(1, 2) }, { lineOf: () => null }).rows).toEqual({
        "1@1": [1, 138, 505.8],
        "1@2": [1, 139, 242.8],
        "1@3": [2, 138.5, 601.3],
      });
      // Its other kinds of place too: a text box.
      expect(measureIrsForm(fields, { "12a@1": { label: "Box 14 State tax withheld (for NY State)", page: 1, nth: 1, of: 1 } }, { lineOf: () => null }).text).toEqual({
        "12a@1": [1, 437, 567.3, 99],
      });
    });

    it("refuses a page with more or fewer fields of that label than named, an nth beyond them, and a label that is only part of one", () => {
      expect(() => measureIrsForm(fields, { "1@1": record(1, 1, 3) }, { lineOf: () => null })).toThrow(`1@1: page 1 has 2 fields labelled "${gross}", not 3`);
      expect(() => measureIrsForm(fields, { "1@3": record(1, 2, 2) }, { lineOf: () => null })).toThrow(`1@3: page 2 has 1 field labelled "${gross}", not 2`);
      expect(() => measureIrsForm(fields, { "1@3": record(3) }, { lineOf: () => null })).toThrow("1@3: nth is 1 to 2, not 3");
      expect(() => measureIrsForm(fields, { "1@1": record(0) }, { lineOf: () => null })).toThrow("1@1: nth is 1 to 2, not 0");
      expect(() => measureIrsForm(fields, { "1@1": { ...record(1), label: "Box 1" } }, { lineOf: () => null })).toThrow('1@1: page 1 has 0 fields labelled "Box 1", not 2');
      // A place named by its field and by its label too would take the field and drop the record: refused.
      const both = { ...record(2), field: "Page 1 Zone 19" } as unknown as IrsPlace;
      expect(() => measureIrsForm(fields, { "1@2": both }, { lineOf: () => null })).toThrow("1@2: name a place by its field, or by its label, page and record, not both");
    });

    it("writes a text on the first line of a box of more than one line (`firstLine`), leaving the lines below for the person", () => {
      // IT-1099-R's box A as reissued, for the payer's name and full address: one box of 20.5 points.
      const payer = "Box A Payer’s name and full address";
      const box = field("Page 1 Zone 15", payer, { right: false, x: 35.5, y: 563.5, width: 330.5, height: 20.5 });
      const place = { label: payer, page: 1, nth: 1, of: 1 };
      expect(measureIrsForm([box], { "payer@1": { ...place, firstLine: true } }, { lineOf: () => null }).text).toEqual({ "payer@1": [1, 37.5, 574.8, 326.5] });
      // Without it, the text is in the middle of the box.
      expect(measureIrsForm([box], { "payer@1": place }, { lineOf: () => null }).text).toEqual({ "payer@1": [1, 37.5, 570.5, 326.5] });
      // Only a text box has lines: an amount, a tick box or a comb is refused.
      const refused = "payer@1: firstLine is for a text box alone, not an amount, a tick box or a comb";
      for (const each of [{ right: true }, { kind: "tick" as const }, { comb: true, maxLength: 9 }]) {
        expect(() => measureIrsForm([{ ...box, ...each }], { "payer@1": { ...place, firstLine: true } }, { lineOf: () => null })).toThrow(refused);
      }
      expect(() => measureIrsForm([box], { "payer@1": { ...place, firstLine: true, amount: true } }, { lineOf: () => null })).toThrow(refused);
      expect(() => measureIrsForm([box], { "payer@1": { ...place, firstLine: true, printedCents: true } }, { lineOf: () => null, printed: [] })).toThrow(refused);
      // A box of one line has no first line to keep: its text would sink to the bottom, or out of it.
      expect(() => measureIrsForm([{ ...box, height: 14 }], { "payer@1": { ...place, firstLine: true } }, { lineOf: () => null })).toThrow(
        "payer@1: firstLine is for a box of more than one line, at least 18.5 points tall: Page 1 Zone 15 is 14",
      );
    });
  });

  describe("an amount whose cents the form prints after its box (New York's 2025 IT-2 and IT-1099-R as reissued, SUG-13427)", () => {
    // IT-2's second W-2 record, box 8: its box ends 6.3 points before the point New York prints, and a little above it.
    const box = (place: Partial<IrsField> = {}) => field("Page 1 Zone 144", "Box 8 Allocated tips", { right: false, x: 36, y: 264, width: 100.8, height: 10.8, ...place });
    const cents = (x: number, y: number): TextItem[] => [
      { page: 1, x, y, width: 2.5, text: "." },
      { page: 1, x: x + 2.5, y, width: 8.9, text: "00" },
    ];
    // Its own cents, box 12b's further right on its row, and box 10's on the row below.
    const printed = [...cents(142.6, 266), ...cents(280.6, 266), ...cents(142.6, 242)];
    const place = { "8@2": { field: "Page 1 Zone 144", label: "Box 8 Allocated tips", printedCents: true as const } };

    it("places the row where the printed point starts, on its baseline, so the dollars end just before it", () => {
      expect(measureIrsForm([box()], place, { lineOf: () => null, printed })).toEqual({ rows: { "8@2": [1, 142.6, 266] }, plain: ["8@2"] });
      // ".00" printed as one is the same, and a box ending a little past the point (the form drawn the other way).
      expect(measureIrsForm([box()], place, { lineOf: () => null, printed: [{ page: 1, x: 142.6, y: 266, width: 11.4, text: ".00" }] }).rows).toEqual({ "8@2": [1, 142.6, 266] });
      expect(measureIrsForm([box({ width: 107.5 })], place, { lineOf: () => null, printed }).rows).toEqual({ "8@2": [1, 142.6, 266] });
    });

    it("refuses a box with no cents printed just after it on its row, or two, and a form not read for its text", () => {
      const refused = (text: TextItem[], at: Partial<IrsField> = {}) => () => measureIrsForm([box(at)], place, { lineOf: () => null, printed: text });
      const none = '8@2: the form prints 0 cents (".00", or "." and "00") just after Page 1 Zone 144, on its row: it must print one';
      expect(refused([])).toThrow(none);
      // A point with no "00" after it is a decimal's; cents past the reach, on another row or page, aren't the box's.
      expect(refused([{ page: 1, x: 142.6, y: 266, width: 2.5, text: "." }])).toThrow(none);
      expect(refused(cents(146, 266))).toThrow(none);
      expect(refused(printed, { y: 248 })).toThrow(none);
      expect(refused(printed, { page: 2 })).toThrow(none);
      expect(refused([...printed, ...cents(139.5, 266)])).toThrow('8@2: the form prints 2 cents (".00", or "." and "00") just after Page 1 Zone 144, on its row: it must print one');
      expect(() => measureIrsForm([box()], place, { lineOf: () => null })).toThrow("8@2: Page 1 Zone 144's cents are printed after it, but the form isn't read for its text");
    });

    it("is for an amount's text box alone", () => {
      const alone = "8@2: printedCents is for an amount's text box alone, not a tick box or a comb, nor with count, amount, cells, comb, text, digits, printed or cents";
      expect(() => measureIrsForm([box({ kind: "tick" })], place, { printed })).toThrow(alone);
      expect(() => measureIrsForm([box({ comb: true, maxLength: 9 })], place, { printed })).toThrow(alone);
      for (const kind of [{ count: true }, { amount: true }, { text: true }, { printed: "8" }, { cents: "x" }] as Partial<IrsPlace>[]) {
        expect(() => measureIrsForm([box()], { "8@2": { ...place["8@2"], ...kind } }, { printed })).toThrow(alone);
      }
    });
  });
});

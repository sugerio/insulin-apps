import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { EngineError } from "../../src/app/shared/engine/errors.ts";
import { printedPages } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { ARIZONA, CELLS, NEW_JERSEY, PAGES, VIRGINIA, compileForm as compile, fillForm as fill } from "../support/print-settings.ts";

// The pages a form prints, and an amount one digit per box with its cents in boxes measured one by one, set by the
// form's entry and its layout (SUG-10763 §6, AZ-2 and NJ-1). Arizona's Form 140 is assembled from "pages 1 and 2",
// then "page 3 and 4 (if completed)" and "pages 5 and/or 6 (if completed)"; New Jersey's NJ-1040 has a box for each
// digit, the commas and the decimal point printed between them. Synthetic forms stand in for theirs
// (test/support/print-settings.ts), and no form Taxi prints today sets either.

/** What fillForms throws, or undefined. */
function refusal(run: () => unknown): EngineError | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof EngineError) return error;
    throw error;
  }
  return undefined;
}

describe("the pages a form prints", () => {
  // Page 1's line 1, page 4's line 4, a tick on page 5, and page 6's line 6, which the form asks for even when zero.
  const fields = { "1": "answer.amount", "4": "answer.other", t5: { tick: "answer.single" }, "6": { value: "answer.other", zero: true } };
  const arizona = () => compile({ ...ARIZONA, fields }, PAGES);
  const pagesOf = (answers: Record<string, string | boolean>) => printedPages(fill(arizona(), answers), 7);

  it("compiles the pages a form never prints and those it prints when completed, each group in the PDF's order", () => {
    const compiled = compile({ printPages: { never: [7], ifCompleted: [[4, 3], 5, [6]] }, fields }, PAGES).forms.F1!;
    expect(compiled.printPages).toEqual({ never: [7], ifCompleted: [[3, 4], [5], [6]] });
    expect(loadRuleSet(compile({ ...ARIZONA, fields }, PAGES)).forms.get("F1")!.printPages).toEqual({ never: [7], ifCompleted: [[3, 4], [5], [6]] });
    // A form without the setting prints every page, as before.
    expect(compile({ fields }, PAGES).forms.F1).not.toHaveProperty("printPages");
    expect(printedPages(fill(compile({ fields }, PAGES), { amount: "100" }), 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("never prints a page the entry leaves out, and prints a page when completed only when something is placed on it", () => {
    // Nothing on pages 3 to 5; page 6's line asked for as a zero is placed, so page 6 prints; page 7 never does.
    expect(pagesOf({ amount: "100", other: "0", single: false })).toEqual([1, 2, 6]);
    // A tick on page 5 completes it.
    expect(pagesOf({ amount: "100", other: "0", single: true })).toEqual([1, 2, 5, 6]);
    // Pages 1 and 2 print even with nothing on them.
    expect(pagesOf({ amount: "0", other: "0", single: false })).toEqual([1, 2, 6]);
  });

  it("prints every page of a group when one of them is completed, in the PDF's order", () => {
    // Line 4 is on page 4: pages 3 and 4 print together, page 3 with nothing on it, all in the PDF's order.
    expect(pagesOf({ amount: "100", other: "25", single: true })).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("counts a zero the form asks for as completing its page, and leaves out a page whose zero isn't asked for", () => {
    const zero = (asked: boolean) => compile({ ...ARIZONA, fields: { "1": "answer.amount", "6": { value: "answer.other", zero: asked } } }, PAGES);
    expect(printedPages(fill(zero(true), { amount: "100", other: "0" }), 7)).toEqual([1, 2, 6]);
    expect(fill(zero(true), { amount: "100", other: "0" }).amounts.find((amount) => amount.key === "6")).toMatchObject({ page: 6, value: Dec.from("0") });
    expect(printedPages(fill(zero(false), { amount: "100", other: "0" }), 7)).toEqual([1, 2]);
  });

  it("prints a page when completed with a negative amount, and its box beside the line marked", () => {
    const loss = compile(
      { ...VIRGINIA, printPages: { ifCompleted: [3] }, fields: { "3": { value: "answer.amount", negative: { fill: "loss3" } } } },
      { ...PAGES, ticks: { loss3: [3, 380, 705, 12, 6] } },
    );
    expect(printedPages(fill(loss, { amount: "-41" }), 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(printedPages(fill(loss, { amount: "0" }), 7)).toEqual([1, 2, 4, 5, 6, 7]);
  });

  it("refuses a page the PDF doesn't have, a page named twice, and something placed on a page never printed", () => {
    expect(() => compile({ printPages: { never: [8] }, fields }, PAGES)).toThrow("printPages names page 8, but the form has 7 pages");
    expect(() => compile({ printPages: { never: [7], ifCompleted: [[3, 4], 4] }, fields }, PAGES)).toThrow("printPages names page 4 twice");
    expect(() => compile({ printPages: { never: [4] }, fields }, PAGES)).toThrow("Row 4 is on page 4, which the form never prints (printPages)");
    expect(() => compile({ printPages: { never: [5] }, fields }, PAGES)).toThrow("Row t5 is on page 5, which the form never prints (printPages)");
  });

  it("refuses a form whose every page is left out, or printed only when completed, rather than print it empty", () => {
    const refused = "printPages leaves out every page of the form, or prints it only when completed: at least one page always prints";
    expect(() => compile({ printPages: { never: [1, 2, 3, 4, 5, 6, 7] }, fields: {} }, PAGES)).toThrow(refused);
    expect(() => compile({ printPages: { never: [7], ifCompleted: [[1, 2], [3, 4], 5, 6] }, fields }, PAGES)).toThrow(refused);
    expect(() => compile({ printPages: { never: [1] }, fields: {} })).toThrow(refused);
  });

  it("refuses the setting on a form with a French version or copied by hand, which print every page or none", () => {
    const french = { french: { title: "Formulaire 1", url: "https://example.com/f1-fr.pdf" } };
    expect(() => compile({ ...ARIZONA, ...french, fields: {} }, PAGES)).toThrow("A form with a French version prints every page: it has no printPages");
  });
});

describe("an amount one digit per box measured one by one", () => {
  // Line 15: eight dollar boxes and two for cents, spaced unevenly around the commas and the point the form prints.
  const newJersey = (fields: Record<string, unknown>, layout: Record<string, unknown> = {}) => compile({ ...NEW_JERSEY, fields }, { ...CELLS, ...layout });

  it("compiles an amount's boxes, with cents and in whole dollars", () => {
    expect(newJersey({ "15": "answer.amount" }).forms.F1!.fields).toEqual([
      {
        key: "15",
        kind: "amount",
        page: 1,
        x: 380.5,
        y: 682.5,
        value: "answer.amount",
        digitCells: { dollars: [380.5, 398.5, 418.6, 436.5, 453.8, 474, 491.7, 509.2], cents: [529.8, 547.1] },
      },
    ]);
    expect(loadRuleSet(newJersey({ "15": "answer.amount" })).forms.get("F1")!.fields[0]).toMatchObject({ kind: "amount", digitCells: { cents: [529.8, 547.1] } });
    // Whole dollars in boxes measured one by one, on a form in whole dollars.
    expect(compile({ ...VIRGINIA, fields: { "20": "answer.amount" } }, CELLS).forms.F1!.fields[0]).toMatchObject({ digitCells: { dollars: [401, 419.5, 438, 462, 480.5, 499] } });
    expect(compile({ ...VIRGINIA, fields: { "20": "answer.amount" } }, CELLS).forms.F1!.fields[0]!.digitCells).not.toHaveProperty("cents");
  });

  it("refuses boxes that don't fit the form: cents but two, cents or none against its whole dollars, a sign, a ratio, a count", () => {
    expect(() => newJersey({ "15": "answer.amount" }, { digitCells: { "15": [1, 682.5, [380.5, 398.5], [520, 530, 540]] } })).toThrow(
      "Row 15 has 3 cells for cents: a row of cells has two, or none for whole dollars",
    );
    expect(() => newJersey({ "20": "answer.amount" })).toThrow("Row 20's cells have none for cents: the form must be in whole dollars (wholeDollars)");
    expect(() => compile({ ...VIRGINIA, fields: { "15": "answer.amount" } }, CELLS)).toThrow(
      "Row 15 has cells for cents, but the form is in whole dollars (wholeDollars), its cents printed on it",
    );
    expect(() => compile({ fields: { "15": "answer.amount" } }, CELLS)).toThrow(
      "Row 15's cells hold digits only, so its amount is written unsigned or with a minus sign in the box before it: give the form negative: marked, or sign: minus",
    );
    expect(() => newJersey({ "15": { value: "answer.amount", decimals: 3 } })).toThrow("Row 15's cells hold dollars and cents: a ratio with 3 decimals goes in a plain box");
    expect(() => newJersey({ "15": { count: "answer.amount" } })).toThrow("Row 15's cells measured one by one are for an amount's dollars and cents: a count goes in a row or a comb");
  });

  it("refuses boxes not listed left to right, a line with another place too, and boxes on a form with a French version", () => {
    expect(() => newJersey({ "15": "answer.amount" }, { digitCells: { "15": [1, 682.5, [398.5, 380.5], [529.8, 547.1]] } })).toThrow(
      "Row 15's cells aren't listed from left to right (form-layout.yaml)",
    );
    expect(() => newJersey({ "4": "answer.amount" }, { digitCells: { ...CELLS.digitCells, "4": [1, 700, [500, 520], [540, 556]] } })).toThrow(
      "Row 4 has cells measured one by one and another place too (form-layout.yaml)",
    );
    const french = { french: { title: "Formulaire 1", url: "https://example.com/f1-fr.pdf" } };
    expect(() => compile({ ...french, fields: { "15": "answer.amount" } }, CELLS)).toThrow(/Row 15 has cells measured one by one, which a form with a French version doesn't have/);
  });

  it("places an amount with its cents, and one in whole dollars, in its boxes", () => {
    const digitCells = { dollars: [380.5, 398.5, 418.6, 436.5, 453.8, 474, 491.7, 509.2], cents: [529.8, 547.1] };
    expect(fill(newJersey({ "15": "answer.amount" }), { amount: "41250.4" }).amounts).toEqual([{ key: "15", page: 1, x: 380.5, y: 682.5, value: Dec.from("41250.40"), digitCells }]);
    expect(fill(newJersey({ "15": "answer.amount" }), { amount: "41250" }).amounts[0]).toMatchObject({ value: Dec.from("41250"), digitCells });
    // The most it holds: eight digits of dollars.
    expect(fill(newJersey({ "15": "answer.amount" }), { amount: "99999999.99" }).amounts[0]!.value).toEqual(Dec.from("99999999.99"));
    const whole = compile({ ...VIRGINIA, fields: { "20": "answer.amount" } }, CELLS);
    expect(fill(whole, { amount: "41250" }).amounts).toEqual([{ key: "20", page: 1, x: 401, y: 640.5, value: Dec.from("41250"), digitCells: { dollars: [401, 419.5, 438, 462, 480.5, 499] } }]);
  });

  it("leaves a zero blank, and places one the form asks for (New Jersey's line 51: \"Enter '0.00'\")", () => {
    expect(fill(newJersey({ "15": "answer.amount" }), { amount: "0" }).amounts).toEqual([]);
    expect(fill(newJersey({ "51": { value: "answer.amount", zero: true } }), { amount: "0" }).amounts).toEqual([
      { key: "51", page: 1, x: 420.7, y: 494.5, value: Dec.from("0"), digitCells: { dollars: [420.7, 438, 456.1, 475.9, 494.8, 512.5], cents: [532.1, 550.2] } },
    ]);
  });

  it("refuses an amount with more digits of dollars than its boxes, or cents where they have none for them", () => {
    const tooLong = refusal(() => fill(newJersey({ "15": "answer.amount" }), { amount: "123456789" }));
    expect([tooLong?.code, tooLong?.message]).toEqual([
      "unprintable",
      "Taxi can't print Form 1: its line 15 is 123456789.00, with 9 digits of dollars, and the form has 8 boxes for them.",
    ]);
    const whole = compile({ ...VIRGINIA, fields: { "20": "answer.amount" } }, CELLS);
    expect(refusal(() => fill(whole, { amount: "1234567" }))?.message).toBe("Taxi can't print Form 1: its line 20 is 1234567, with 7 digits of dollars, and the form has 6 boxes for them.");
    const cents = refusal(() => fill(whole, { amount: "41250.40" }));
    expect([cents?.code, cents?.message]).toEqual(["unprintable", "Taxi can't print Form 1: its line 20 is 41250.40, and the form has boxes for whole dollars only."]);
    // A comb of whole dollars as #152 measures it still refuses cents.
    expect(refusal(() => fill(compile({ ...VIRGINIA, fields: { "1": "answer.amount" } }), { amount: "41250.40" }))?.code).toBe("unprintable");
  });

  it("refuses a negative amount on a form that takes none, with no box beside its line, never writing a loss as a gain", () => {
    const refused = refusal(() => fill(newJersey({ "15": "answer.amount" }), { amount: "-3750" }));
    expect([refused?.code, refused?.message]).toEqual([
      "unprintable",
      "Taxi can't print Form 1: its line 15 is negative (-3750), and the form writes its amounts without a sign and has no box or oval beside that line to mark a negative one.",
    ]);
  });
});

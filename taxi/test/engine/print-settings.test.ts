import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { EngineError } from "../../src/app/shared/engine/errors.ts";
import { amountStyleOf, formAmount, formNumber, styleOf } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { LAYOUT, OHIO, PENNSYLVANIA, VIRGINIA, compileForm as compile, fillForm as fill } from "../support/print-settings.ts";

// How a form prints, set by the form's entry and its layout rather than by its agency's host (SUG-10745 §5, F1 to F4):
// a negative amount written unsigned with the form's own box or oval beside its line filled, or a "-" in its sign box;
// a tick as a filled oval; text in capitals; and an amount one digit per cell of a comb. Virginia's, Ohio's and
// Pennsylvania's forms will ask for them; synthetic forms stand in for theirs (test/support/print-settings.ts), and no
// form Taxi prints today sets any of it.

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

describe("a form's own print settings", () => {
  it("compiles the form's settings, an amount comb with its cells, a negative amount's box or oval, and a tick's size", () => {
    const compiled = compile({
      ...VIRGINIA,
      capitals: true,
      fields: {
        "1": { value: "line.R.net", negative: { fill: "loss1" } },
        "3": { value: "line.R.net", negative: { minus: "sign3" } },
        "4": { value: "line.R.other", negative: { fill: "loss4" } },
        single: { tick: "answer.single" },
      },
    }).forms.F1!;
    expect([compiled.capitals, compiled.ticks, compiled.negative, compiled.wholeDollars]).toEqual([true, "oval", "marked", true]);
    expect(compiled.fields).toEqual([
      { key: "1", kind: "amount", page: 1, x: 423, y: 403, value: "line.R.net", cell: 14.5, cells: 9, negative: { mark: "fill", page: 1, x: 414, y: 408, width: 12, height: 6 } },
      { key: "3", kind: "amount", page: 1, x: 423, y: 355, value: "line.R.net", cell: 14.5, cells: 9, negative: { mark: "minus", page: 1, x: 410, y: 360 } },
      { key: "4", kind: "amount", page: 1, x: 552, y: 700, value: "line.R.other", negative: { mark: "fill", page: 1, x: 384, y: 705, width: 17, height: 10 } },
      { key: "single", kind: "tick", page: 1, x: 435, y: 587, value: "answer.single", width: 15, height: 9 },
    ]);
    const loaded = loadRuleSet(compile({ ...VIRGINIA, fields: { "1": { value: "line.R.net", negative: { fill: "loss1" } } } })).forms.get("F1")!;
    expect(loaded).toMatchObject({ ticks: "oval", negative: "marked" });
    expect(loaded.fields[0]).toMatchObject({ kind: "amount", cell: 14.5, cells: 9, negative: { mark: "fill", x: 414, y: 408, width: 12, height: 6 } });
  });

  it("keeps a form without settings as it was: its tick boxes' sizes aren't kept, and its amounts have no box for a loss", () => {
    const compiled = compile({ fields: { "4": "line.R.net", single: { tick: "answer.single" }, first: { text: "firstName" } } }).forms.F1!;
    expect(compiled).not.toHaveProperty("capitals");
    expect(compiled).not.toHaveProperty("ticks");
    expect(compiled).not.toHaveProperty("negative");
    expect(compiled.fields).toEqual([
      { key: "4", kind: "amount", page: 1, x: 552, y: 700, value: "line.R.net" },
      { key: "single", kind: "tick", page: 1, x: 435, y: 587, value: "answer.single" },
      { key: "first", kind: "text", page: 1, x: 70, y: 620, value: "firstName", width: 120 },
    ]);
  });

  it("refuses a box for a negative amount on a form that writes the sign, or one the layout doesn't have or can't fill", () => {
    expect(() => compile({ fields: { "4": { value: "line.R.net", negative: { fill: "loss4" } } } })).toThrow(
      "Row 4 marks a negative amount in loss4, but the form writes its amounts with their sign: give the form negative: marked",
    );
    expect(() => compile({ ...PENNSYLVANIA, fields: { "4": { value: "line.R.net", negative: { fill: "loss6" } } } })).toThrow("The form has no tick box loss6 (form-layout.yaml)");
    expect(() => compile({ ...PENNSYLVANIA, fields: { "4": { value: "line.R.net", negative: { fill: "unsized" } } } })).toThrow(
      "Row 4's box for a negative amount, unsized, has no size to fill: measure the form with npm run form-layout",
    );
    expect(() => compile({ ...PENNSYLVANIA, fields: { "4": { value: "line.R.net", negative: { fill: "loss4", minus: "sign3" } } } })).toThrow();
    // A box beside the line is on the line's page.
    expect(() => compile({ ...PENNSYLVANIA, fields: { "4": { value: "line.R.net", negative: { fill: "loss4" } } } }, { pages: 2, ticks: { ...LAYOUT.ticks, loss4: [2, 384, 705, 17, 10] } })).toThrow(
      "Row 4 is on page 1, but its box for a negative amount, loss4, is on page 2",
    );
  });

  it("refuses an oval form's tick box that has no size, a table of dependants' and its 'more' box too", () => {
    expect(() => compile({ ...PENNSYLVANIA, fields: { unsized: { tick: "answer.single" } } })).toThrow(
      "Tick box unsized has no size, so its oval can't be filled: measure the form with npm run form-layout",
    );
    const table = (more?: string) => ({ ...PENNSYLVANIA, fields: {}, dependants: { which: "true", columns: 1, ...(more ? { more } : {}), fields: { kid: { tick: "true" } } } });
    const kid = (place: number[]) => ({ ticks: { ...LAYOUT.ticks, "kid@1": place } });
    expect(() => compile(table(), kid([1, 300, 700]))).toThrow("Tick box kid@1 has no size, so its oval can't be filled");
    expect(() => compile(table("unsized"), kid([1, 300, 700, 15, 9]))).toThrow("Tick box unsized has no size, so its oval can't be filled");
    const dependants = compile(table("single"), kid([1, 300, 700, 15, 9])).forms.F1!.dependants!;
    expect([dependants.fields[0], dependants.more]).toEqual([{ key: "kid@1", column: 1, kind: "tick", page: 1, x: 300, y: 700, value: "true", width: 15, height: 9 }, [1, 435, 587, 15, 9]]);
    // On a form whose ticks are X's, the sizes measured aren't kept.
    expect(compile({ ...table("single"), ticks: undefined }, kid([1, 300, 700, 15, 9])).forms.F1!.dependants!.more).toEqual([1, 435, 587]);
  });

  it("refuses an amount comb without its number of cells, or on a form that isn't in whole dollars or writes the sign", () => {
    expect(() => compile({ ...VIRGINIA, fields: { born: "line.R.net" } })).toThrow("Row born's comb has no number of cells, so its amount can't be placed in it");
    expect(() => compile({ ...PENNSYLVANIA, fields: { "1": "line.R.net" } })).toThrow("Row 1 is a comb of 9 cells: the form must be in whole dollars (wholeDollars)");
    expect(() => compile({ wholeDollars: true, fields: { "1": "line.R.net" } })).toThrow(
      "Row 1 is a comb of 9 cells, so its amount is written unsigned: give the form negative: marked",
    );
    expect(() => compile({ ...VIRGINIA, fields: { "1": { value: "line.R.net", decimals: 3 } } })).toThrow(/Row 1 is a comb of 9 cells/);
  });

  it("refuses print settings on a form copied by hand or with a French version, which are never drawn on as they are", () => {
    const french = { french: { title: "Formulaire 1", url: "https://example.com/f1-fr.pdf" } };
    expect(() => compile({ ...PENNSYLVANIA, ...french, fields: {} })).toThrow("A form with a French version has no print settings (capitals, ticks, negative, dates)");
  });
});

describe("filling in a form by its settings", () => {
  const virginia = () =>
    compile({
      ...VIRGINIA,
      fields: { "1": { value: "line.R.net", negative: { fill: "loss1" } }, "2": "line.R.other", single: { tick: "answer.single" } },
    });
  const pennsylvania = () =>
    compile({
      ...PENNSYLVANIA,
      fields: { "4": { value: "line.R.net", negative: { fill: "loss4" } }, "5": "line.R.other", single: { tick: "answer.single" }, first: { text: "firstName" }, last: { text: "lastName" }, words: { write: "Ohne Zählen" } },
    });
  const ohio = () => compile({ ...OHIO, fields: { "3": { value: "line.R.net", negative: { minus: "sign3" } }, single: { tick: "answer.single" }, first: { text: "firstName" } } });

  it("places a positive amount in a comb with its cells, leaves a zero blank, and marks a negative one's LOSS box", () => {
    const positive = fill(virginia(), { amount: "41250" });
    expect(positive.amounts).toEqual([{ key: "1", page: 1, x: 423, y: 403, value: Dec.from("41250"), cell: 14.5, cells: 9 }]);
    expect(fill(virginia(), { amount: "0" }).amounts).toEqual([]);
    expect(fill(virginia(), { amount: "-3750" }).amounts).toEqual([
      { key: "1", page: 1, x: 423, y: 403, value: Dec.from("-3750"), cell: 14.5, cells: 9, negative: { mark: "fill", page: 1, x: 414, y: 408, width: 12, height: 6 } },
    ]);
  });

  it("places dollars and cents unsigned with the LOSS oval filled, and a negative amount in whole dollars too", () => {
    expect(fill(pennsylvania(), { amount: "-1234.5" }).amounts).toEqual([
      { key: "4", page: 1, x: 552, y: 700, value: Dec.from("-1234.50"), negative: { mark: "fill", page: 1, x: 384, y: 705, width: 17, height: 10 } },
    ]);
    expect(fill(pennsylvania(), { amount: "1234.5" }).amounts).toEqual([{ key: "4", page: 1, x: 552, y: 700, value: Dec.from("1234.50") }]);
    expect(fill(pennsylvania(), { amount: "-41250" }).amounts[0]).toMatchObject({ value: Dec.from("-41250"), negative: { mark: "fill" } });
    expect(fill(ohio(), { amount: "-3750" }).amounts).toEqual([
      { key: "3", page: 1, x: 423, y: 355, value: Dec.from("-3750"), cell: 14.5, cells: 9, negative: { mark: "minus", page: 1, x: 410, y: 360 } },
    ]);
  });

  it("refuses to print a negative amount on a line with no box or oval for it, never writing a loss as a gain", () => {
    const row = () => compile({ ...VIRGINIA, fields: { "1": { value: "line.R.net", negative: { fill: "loss1" } }, "9": "line.R.other" } });
    const refused = refusal(() => fill(row(), { other: "-12" }));
    expect(refused?.code).toBe("unprintable");
    expect(refused?.message).toBe(
      "Taxi can't print Form 1: its line 9 is negative (-12), and the form writes its amounts without a sign and has no box or oval beside that line to mark a negative one.",
    );
    expect(fill(row(), { other: "12" }).amounts.map((amount) => amount.key)).toEqual(["9"]);
    // A comb's line is refused the same way (line 2 has no box either), and a positive amount there prints.
    expect(refusal(() => fill(virginia(), { other: "-1" }))?.message).toMatch(/its line 2 is negative \(-1\)/);
    expect(fill(virginia(), { other: "12" }).amounts.map((amount) => amount.key)).toEqual(["2"]);
    // A form that writes the sign prints a negative amount as before, in brackets or with a minus sign.
    expect(fill(compile({ fields: { "9": "line.R.other" } }), { other: "-12" }).amounts).toEqual([{ key: "9", page: 1, x: 552, y: 640, value: Dec.from("-12.00") }]);
  });

  it("refuses an amount with more digits than its comb has cells, or with cents a comb of whole dollars can't hold", () => {
    const tooLong = refusal(() => fill(virginia(), { other: "1000" }));
    expect([tooLong?.code, tooLong?.message]).toEqual(["unprintable", "Taxi can't print Form 1: its line 2 is 1000, 4 digits, and the form has 3 boxes for it."]);
    expect(fill(virginia(), { other: "999" }).amounts.find((amount) => amount.key === "2")).toMatchObject({ value: Dec.from("999"), cells: 3 });
    const cents = refusal(() => fill(virginia(), { amount: "41250.40" }));
    expect([cents?.code, cents?.message]).toEqual(["unprintable", "Taxi can't print Form 1: its line 1 is 41250.40, and the form has boxes for whole dollars only."]);
  });

  it("fills a tick as an oval of its box's size, and writes text in capitals", () => {
    const filled = fill(pennsylvania(), { amount: "1", single: true });
    expect(filled.marks).toEqual([
      { kind: "tick", key: "single", page: 1, x: 435, y: 587, oval: { width: 15, height: 9 } },
      { kind: "text", key: "first", page: 1, x: 70, y: 620, text: "AVERY", width: 120 },
      { kind: "text", key: "last", page: 1, x: 200, y: 620, text: "RAY", width: 140 },
      { kind: "text", key: "words", page: 1, x: 70, y: 600, text: "OHNE ZÄHLEN", width: 200 },
    ]);
    // Ohio's ticks stay as today (an X), with its text in capitals.
    expect(fill(ohio(), { amount: "1", single: true }).marks).toEqual([
      { kind: "tick", key: "single", page: 1, x: 435, y: 587 },
      { kind: "text", key: "first", page: 1, x: 70, y: 620, text: "AVERY", width: 120 },
    ]);
    // A form without settings writes text as entered.
    expect(fill(compile({ fields: { first: { text: "firstName" } } }), {}).marks).toEqual([{ kind: "text", key: "first", page: 1, x: 70, y: 620, text: "Avery", width: 120 }]);
  });
});

describe("a form's amount style", () => {
  it("is its agency's host's, but for a negative amount marked in the form's own box", () => {
    const form = (url: string, negative?: "marked") => ({ url, ...(negative ? { negative } : {}) });
    expect(styleOf(form("https://www.irs.gov/pub/irs-pdf/f1040.pdf"))).toEqual(amountStyleOf("https://www.irs.gov/pub/irs-pdf/f1040.pdf"));
    expect(styleOf(form("https://www.tax.ny.gov/pdf/it201.pdf"))).toEqual({ negative: "minus", separators: false });
    expect(styleOf(form("https://www.pa.gov/pa-40.pdf", "marked"))).toEqual({ negative: "marked", separators: true });
    expect(styleOf(form("https://www.tax.ny.gov/pdf/it201.pdf", "marked"))).toEqual({ negative: "marked", separators: false });
  });

  it("writes a marked negative amount's digits unsigned, with cents and in whole dollars, and a zero or positive one as before", () => {
    const marked = { negative: "marked", separators: true } as const;
    expect(formAmount(Dec.from("-1234.5"), marked)).toEqual({ dollars: "1,234", cents: "50" });
    expect(formAmount(Dec.from("1234.5"), marked)).toEqual({ dollars: "1,234", cents: "50" });
    expect(formAmount(Dec.from("0"), marked)).toEqual({ dollars: "0", cents: "00" });
    expect(formNumber(Dec.from("-3750"), marked)).toBe("3,750");
    expect(formNumber(Dec.from("-3750"), { negative: "marked", separators: false })).toBe("3750");
    expect(formNumber(Dec.from("41250"), marked)).toBe("41,250");
    // The other styles are unchanged.
    expect(formAmount(Dec.from("-1234.5"))).toEqual({ dollars: "(1,234", cents: "50)" });
    expect(formNumber(Dec.from("-3750"), { negative: "minus", separators: false })).toBe("-3750");
  });
});

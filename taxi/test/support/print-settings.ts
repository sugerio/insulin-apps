import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";

// A fictional form for how a form prints by its own settings (SUG-10745 §5, F1 to F4): measured like a fill-in form,
// with amount combs and their cells, rows, and tick boxes with their size. Virginia's, Ohio's and Pennsylvania's forms
// will ask for these settings; no form Taxi prints today sets any of them.

export const LAYOUT = {
  sha256: "a".repeat(64),
  pages: 1,
  rows: { "4": [1, 552, 700], "5": [1, 552, 680], "9": [1, 552, 640] },
  // Lines 1 and 3: nine one-digit cells, ending at the printed ".00" (423 + 9 × 14.5 = 553.5); line 2: three cells.
  combs: { "1": [1, 423, 403, 14.5, 9], "2": [1, 510, 380, 14.5, 3], "3": [1, 423, 355, 14.5, 9], born: [1, 333, 531, 12] },
  text: { first: [1, 70, 620, 120], last: [1, 200, 620, 140], words: [1, 70, 600, 200] },
  ticks: {
    // Each tick box's centre, and its width and height, as a fill-in form's checkbox measures them.
    loss1: [1, 414, 408, 12, 6],
    loss4: [1, 384, 705, 17, 10],
    single: [1, 435, 587, 15, 9],
    // Ohio's sign box: a "-" is written at its centre, so it needs no size.
    sign3: [1, 410, 360],
    unsized: [1, 100, 100],
  },
};

// Virginia's Form 760: whole dollars in nine-cell combs, a LOSS box beside a line that can be negative, filled ovals.
export const VIRGINIA = { wholeDollars: true, negative: "marked", ticks: "oval" } as const;
// Pennsylvania's PA-40: dollars and cents with commas, a LOSS oval beside lines 4 to 6, filled ovals, capitals.
export const PENNSYLVANIA = { negative: "marked", ticks: "oval", capitals: true } as const;
// Ohio's IT 1040: whole dollars one digit per box, a "-" in a line's sign box, capitals, ticks as today.
export const OHIO = { wholeDollars: true, negative: "marked", capitals: true } as const;

// The pages a form prints and an amount's boxes measured one by one (SUG-10763 §6, AZ-2 and NJ-1), on the same
// fictional form. Arizona's Form 140: pages 1 and 2, then pages 3 and 4 together if completed, and pages 5 and 6 each
// if completed; here a seventh page, of instructions, is never printed.
export const ARIZONA = { printPages: { never: [7], ifCompleted: [[3, 4], 5, 6] } } as const;
/** Seven pages, a row on each, and a tick box on page 5. */
export const PAGES = {
  pages: 7,
  rows: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((page) => [String(page), [page, 552, 700]])),
  ticks: { ...LAYOUT.ticks, t5: [5, 435, 587] },
};
// New Jersey's NJ-1040: dollars and cents, a box for each digit, and no negative amount anywhere ("Do not report a
// loss on Form NJ-1040"): its amounts are written unsigned, with no box for a loss on any line.
export const NEW_JERSEY = { negative: "marked" } as const;
/**
 * Amounts in boxes measured one by one, each box's centre, spaced unevenly around the commas and the point the form
 * prints: line 15's eight dollar boxes and two for cents, line 51's six and two, and line 20's six whole dollars.
 */
export const CELLS = {
  digitCells: {
    "15": [1, 682.5, [380.5, 398.5, 418.6, 436.5, 453.8, 474, 491.7, 509.2], [529.8, 547.1]],
    "51": [1, 494.5, [420.7, 438, 456.1, 475.9, 494.8, 512.5], [532.1, 550.2]],
    "20": [1, 640.5, [401, 419.5, 438, 462, 480.5, 499]],
  },
};

/** The fictional year's rules with Form 1, its entry the settings and fields given, placed by LAYOUT and the layout given. */
export const compileForm = (form: Record<string, unknown>, layout: Record<string, unknown> = {}) =>
  compileRules(
    [
      {
        dir: "rules/xx/2025",
        files: [
          { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"] } },
          {
            path: "rules/xx/2025/rules.yaml",
            data: {
              lines: { "R.net": { label: "Net", formula: "answer.amount" }, "R.other": { label: "Other", formula: "answer.other" } },
              questions: {
                amount: { type: "money", ask: "Amount", default: 0 },
                other: { type: "money", ask: "Other", default: 0 },
                single: { type: "boolean", ask: "Single", default: true },
              },
              forms: { F1: { title: "Form 1", url: "https://example.com/f1.pdf", applies: "true", ...form } },
              formLayout: { F1: { ...LAYOUT, ...layout } },
            },
          },
        ],
      },
    ],
    () => "test",
  );

/** Avery Ray's return with these answers, and the evaluation it was worked out by. */
export function averyRay(compiled: ReturnType<typeof compileForm>, answers: Record<string, string | boolean>) {
  const rules = loadRuleSet(compiled);
  const input: EngineInput = {
    year: 2025,
    people: [{ id: "a", name: "Avery Ray", role: "self", birthDate: "1980-01-01", province: null }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { a: answers },
    slips: [],
  };
  return { rules, evaluation: new Evaluation(rules, input) };
}

/** Form 1 filled in for Avery Ray's return with these answers. */
export function fillForm(compiled: ReturnType<typeof compileForm>, answers: Record<string, string | boolean>) {
  const { rules, evaluation } = averyRay(compiled, answers);
  return fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"))[0]!;
}

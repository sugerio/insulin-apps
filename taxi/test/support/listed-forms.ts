import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";

// A fictional year for the forms Taxi lists for the person to type into a US agency's own fill-in form, and never draws
// on (engine/rules.ts LISTED_AGENCIES, engine/by-hand.ts): a federal form on irs.gov, drawn, and Form S-1, in a state's
// folder (states/<code>/) and on its agency's site, placed on an invented two-page PDF whose first page is an
// instruction sheet, as North Carolina's web-fill PDFs have. Every name, address and amount is invented.

/** Where each listed US agency publishes its forms (an invented address on its real host), and a state that isn't listed. */
export const SITES = {
  NC: "https://www.ncdor.gov/2026-s-1-web-fill/open",
  MA: "https://www.mass.gov/doc/2026-form-s-1/download",
  MN: "https://www.revenue.state.mn.us/sites/default/files/s-1-26.pdf",
  VT: "https://tax.vermont.gov/sites/tax/files/documents/S-1-2026.pdf",
  RI: "https://tax.ri.gov/forms/2026/s-1.pdf",
  CT: "https://portal.ct.gov/-/media/drs/forms/2026/income/s-1_1226.pdf",
  DE: "https://revenuefiles.delaware.gov/2026/PITForms_Instructions/S-1_2026-01_PaperInteractiveIPM.pdf",
  ZZ: "https://revenue.zephyr.example.test/s-1.pdf",
} as const;
export const IRS = "https://www.irs.gov/pub/irs-pdf/fxx.pdf";

/** Form S-1's places: lines 1 to 7 on page 2, line 7 in two columns, a circle for "single", a loss box beside line 2. */
export const LAYOUT = {
  sha256: "b".repeat(64),
  pages: 2,
  rows: { "1": [2, 552, 700], "2": [2, 552, 680], "3": [2, 552, 660], "4": [2, 552, 640], "5": [2, 552, 620], "6a": [2, 552, 610], "7": [2, 552, 600] },
  columns: { "7": [300, 552] },
  plain: ["1", "2", "3", "4", "6a", "7"],
  text: { first: [2, 70, 750, 120], last: [2, 200, 750, 140], county: [2, 70, 560, 200] },
  ticks: { single: [2, 500, 720, 10, 10], loss2: [2, 400, 683, 8, 8] },
};

/** Form S-1's fields: each kind of entry a list writes. */
export const FIELDS = {
  first: { text: "firstName" },
  last: { text: "lastName" },
  single: { tick: "answer.single" },
  "1": "line.R.net",
  "3": { value: "0", zero: true },
  // A zero the form doesn't ask for, and an amount that rounds to one: neither is listed.
  "4": "answer.tiny",
  "5": { count: "3" },
  "6a": "line.R.net * 2",
  "7@1": "line.R.net",
  "7@2": "line.R.other",
  county: { write: "Wake County" },
};

/** The words a list of Form S-1 needs: its boxes named in words, its columns' headings. */
export const BY_HAND = {
  boxes: { first: "your first name", last: "your last name", single: "Filing status: Single", county: "county of residence" },
  columns: { "1": "You", "2": "Your spouse" },
};

/**
 * The fictional year with Form F (irs.gov, drawn) and Form S-1, its entry `form` over the defaults: in the folder of the
 * state `folder` (none: in the year's own files) and published at `url`.
 */
export function compileListed({ folder = "NC", url = SITES.NC, form = {}, notOut }: { folder?: string | null; url?: string; form?: Record<string, unknown>; notOut?: boolean } = {}) {
  const s1 = { title: "Form S-1, Individual Income Tax Return", url, applies: "true", byHand: BY_HAND, fields: FIELDS, ...form };
  const s1Entries: Record<string, Record<string, unknown>> = notOut
    ? { formsNotOut: { S1: { title: s1.title, site: new URL(url).hostname, applies: "true" } } }
    : { forms: { S1: s1 }, formLayout: { S1: LAYOUT } };
  const state = folder
    ? {
        path: `rules/xx/2026/states/${folder.toLowerCase()}/state.yaml`,
        data: {
          states: {
            [folder]: {
              name: `State ${folder}`,
              files: `${folder}.files`,
              form: "Form S-1",
              partYearForm: "Form S-1NR",
              result: [`${folder}.tax`, `${folder}.refund`, `${folder}.owing`],
              balance: { refund: `${folder}.refund`, owing: `${folder}.owing` },
              worksheet: [],
              finish: "Then type the list into Form S-1.",
              toDo: { alone: "Form S-1: your number.", joint: "Form S-1: both numbers." },
              mail: "Mail Form S-1 to the Department (an invented address).",
            },
          },
          lines: {
            [`${folder}.files`]: { label: "Files", formula: "1" },
            [`${folder}.tax`]: { label: "Tax", formula: "0" },
            [`${folder}.refund`]: { label: "Refund", formula: "0" },
            [`${folder}.owing`]: { label: "Owing", formula: "0" },
          },
          ...s1Entries,
        },
      }
    : undefined;
  return compileRules(
    [
      {
        dir: "rules/xx/2026",
        files: [
          { path: "rules/xx/2026/year.yaml", data: { country: "xx", year: 2026, filingUnit: "person", extends: null, result: ["R.net"] } },
          {
            path: "rules/xx/2026/rules.yaml",
            data: {
              lines: { "R.net": { label: "Net", formula: "answer.amount" }, "R.other": { label: "Other", formula: "answer.other" } },
              questions: {
                amount: { type: "money", ask: "Amount", default: 0 },
                other: { type: "money", ask: "Other", default: 0 },
                tiny: { type: "money", ask: "Tiny", default: 0 },
                single: { type: "boolean", ask: "Single", default: true },
              },
              // Form S-1 is here when it is in no state's folder.
              forms: { F: { title: "Form F (IRS)", url: IRS, applies: "true", fields: { "1": "line.R.net" } }, ...(folder ? {} : s1Entries.forms) },
              formLayout: { F: { sha256: "f".repeat(64), pages: 1, rows: { "1": [1, 552, 700] } }, ...(folder ? {} : s1Entries.formLayout) },
              ...(folder ? {} : { formsNotOut: s1Entries.formsNotOut ?? {} }),
            },
          },
          ...(state ? [state] : []),
        ],
      },
    ],
    () => "test",
  );
}

/** Avery Ray's forms, with these answers, on the year given. */
export function fillListed(compiled: ReturnType<typeof compileListed>, answers: Record<string, string | boolean>) {
  const rules = loadRuleSet(compiled);
  const input: EngineInput = {
    year: 2026,
    people: [{ id: "a", name: "Avery Ray", role: "self", birthDate: "1980-01-01", province: null }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { a: answers },
    slips: [],
  };
  const evaluation = new Evaluation(rules, input);
  return fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"));
}

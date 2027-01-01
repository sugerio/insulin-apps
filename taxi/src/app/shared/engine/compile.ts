import { z } from "zod";
import { Dec } from "./decimal.ts";
import { RuleError } from "./errors.ts";
import { functionsCalled, parseFormula, percentToDecimal, references } from "./formula.ts";
import { byHandKey } from "./by-hand.ts";
import { DEPENDANT_FACTS, FACT_LENGTHS, HINT_KINDS, LISTED_AGENCIES, MODULES, PERSONAL_FACTS, STATE_KINDS, isRevenuQuebec, isSharedStateLine, listedAgencyOf, loadRuleSet, type CompiledRules } from "./rules.ts";
import { assembleRules, formNotOut, type StatePart } from "./stored.ts";

// Compiles a year's rule files into the JSON the app imports. A year is a folder of YAML files: `year.yaml` names the
// country, the year, the filing unit and the year it extends; the other files hold entries (params, lines, questions,
// slips, result) in any split. A year that extends another lists only what changed: an entry replaces the one with
// the same id, and `null` removes it. `hints` are checks on a return (hints.yaml). `forms` are the official forms a
// return is printed on, row by row (forms.yaml), placed by `formLayout` (form-layout.yaml, measured from the forms'
// PDFs); `formsToAdd` are the forms a return can need that aren't printed. Forms and layouts don't extend: a year
// prints only the forms it lists itself, each placed by a layout of its own year, measured on that year's PDF (never an
// earlier year's address or SHA-256). The forms of the year it extends that it doesn't list are `formsNotOut`: this
// year's version isn't out, or isn't measured yet, and a return they apply to names them; `null` drops one its
// publisher no longer has. A form new in a year, which no earlier year lists, is named there too, after them: the
// year's own `formsNotOut` entries give its title, its publisher's site and the returns it applies to, with no layout,
// and print nothing. Such an entry extends like any other, and stops being named once a year lists its form in `forms`,
// which names it as its own from then on: a form is never named twice. The compiler checks everything the engine
// relies on, so a broken rule file fails the build instead of a return.
//
// `states` are the state returns a US year prepares (sourceState). A state's rules can have a folder of their own in a
// year, `states/<code>/`, holding its entry under `states` and its other entries and layouts; a file there may declare
// no other state. The year compiled keeps its state folders apart: each is compiled to a part of its own, stored in a
// file of its own (stored.ts), and the year is assembled from its own files and those parts, by code, so adding a state
// changes no other file. An earlier year's state folders are merged like its other files. A state's result lines and
// balance come after the year's own (year.yaml's); year.yaml may list them too only as the state does (2025's
// California and New York were in year.yaml before states had entries), and they are the state's.
//
// This module reads parsed YAML, not files: scripts/compile-rules.ts does the reading, and the tests call it directly.

export interface SourceFile {
  /** The path shown in errors, such as `rules/ca/2025/federal.yaml`. */
  path: string;
  /** The parsed YAML. */
  data: unknown;
}
/** One year's folder, read. */
export interface SourceYear {
  dir: string;
  files: SourceFile[];
}

const MANIFEST = "year.yaml";
const SECTIONS = ["params", "lines", "questions", "slips", "hints", "states", "forms", "formLayout", "formsToAdd", "notes", "formsNotOut", "otherStates"] as const;
type Section = (typeof SECTIONS)[number];

const sourceNumber = z.union([z.number(), z.string()]);
const sourceParam = z.strictObject({
  label: z.string().min(1),
  value: z.union([sourceNumber, z.array(z.strictObject({ upTo: sourceNumber.optional(), rate: sourceNumber, base: sourceNumber.optional() }))]),
  source: z.string().min(1, "Every param names its source"),
});
const sourceLine = z.strictObject({
  label: z.string().min(1),
  formula: z.string().min(1),
  source: z.string().min(1).optional(),
  module: z.enum(MODULES).optional(),
  /** `dependant`: worked out once for each dependant in the year (rules.ts). */
  each: z.literal("dependant").optional(),
});
const sourceQuestion = z.strictObject({
  type: z.enum(["money", "percent", "count", "boolean", "choice", "date"]),
  ask: z.string().min(1),
  module: z.enum(MODULES).optional(),
  help: z.string().min(1).optional(),
  slip: z.string().min(1).optional(),
  receipts: z.string().min(1).optional(),
  suggest: z.string().min(1).optional(),
  default: z.union([sourceNumber, z.boolean()]).optional(),
  decision: z.boolean().optional(),
  /** A decision the app makes by working the year out with each option: see Question.best in rules.ts. */
  best: z.union([z.boolean(), z.literal("each")]).optional(),
  /** Asked about each dependant (read as dependant.answer.<id>), not about an adult. */
  dependant: z.boolean().optional(),
  /** About a number that identifies the person, never the number, or their immigration status: see Question.identifier in rules.ts. */
  identifier: z.boolean().optional(),
  /** An amount asked as a figure, never left as none by not adding it: see Question.required in rules.ts. */
  required: z.boolean().optional(),
  /** An amount that may be negative: see Question.signed in rules.ts. */
  signed: z.boolean().optional(),
  /** Questions whose answers saving this one removes: see Question.replaces in rules.ts. */
  replaces: z.array(z.string().min(1)).min(1).optional(),
  parent: z.string().min(1).optional(),
  askedWhen: z
    .union([z.strictObject({ question: z.string().min(1), options: z.array(z.string().min(1)).min(1) }), z.strictObject({ line: z.string().min(1) })])
    .optional(),
  note: z.string().min(1).optional(),
  optionLabels: z.record(z.string(), z.string().min(1)).optional(),
  /** For a choice: by option, the amount it comes to, shown with its words: see Question.optionAmounts in rules.ts. */
  optionAmounts: z.record(z.string(), z.string().min(1)).optional(),
  options: z.array(z.string()).optional(),
  min: z.number().int().min(1).optional(),
  max: z.number().int().min(1).optional(),
  /** What a what-if counts the question as while it has no answer, and the better answer: see Question.whatIf in rules.ts. */
  whatIf: z.strictObject({ counts: z.union([z.string().min(1), z.boolean()]), atBest: z.union([z.string().min(1), z.boolean()]) }).optional(),
});
const sourceSlip = z.strictObject({
  title: z.string().min(1),
  about: z.string().min(1),
  boxes: z.record(z.string(), z.string()),
  informational: z.array(sourceNumber).optional(),
  counts: z.array(sourceNumber).optional(),
  /** Boxes that hold a code from the list (a 1099-R's box 7), each read only by sumWhere, sumRoundedWhere, sumMinWhere and countWhere. */
  codes: z.record(z.string(), z.array(sourceNumber)).optional(),
  /** Code boxes that also hold any other name, as printed (a W-2's box 20, the locality): rules.ts SlipType.otherNames. */
  otherNames: z.array(sourceNumber).optional(),
  /** By box of those, the names a code also goes by, as printed (a W-2's box 20: NEW YORK CITY is NYC): SlipType.aliases. */
  aliases: z.record(z.string(), z.record(z.string(), z.array(z.string().min(1)).min(1))).optional(),
  /** Amount boxes a question's help tells the person to lower from what is printed: rules.ts SlipType.lowered. */
  lowered: z.array(sourceNumber).optional(),
  /** Boxes the person enters or picks that aren't printed on the slip (a W-2's box NQ, a 1099-R's CA5B): rules.ts SlipType.asked. */
  asked: z
    .record(
      z.string(),
      z.strictObject({
        help: z.string().min(1),
        neededWith: sourceNumber.optional(),
        atMost: sourceNumber.optional(),
        choices: z.record(z.string(), z.string().min(1)).optional(),
        shownWith: sourceNumber.optional(),
      }),
    )
    .optional(),
  receipt: z.boolean().optional(),
  printedYears: z.array(z.number().int()).optional(),
  name: z.string().min(1).optional(),
});

const sourceHint = z.strictObject({
  kind: z.enum(HINT_KINDS),
  title: z.string().min(1),
  text: z.string().min(1),
  when: z.string().min(1),
  change: z.record(z.string(), z.union([z.string().min(1), z.number(), z.boolean()]).transform(String)).optional(),
  amount: z.string().min(1).optional(),
  amountLabel: z.string().min(1).optional(),
  effectLabel: z.string().min(1).optional(),
  filingStatus: z.enum(["joint", "separate"]).optional(),
  onlyIfSaving: z.boolean().optional(),
  /** What an onlyIfSaving hint says, with no amount, when it saves only with answers nobody gave yet: see Hint.unanswered. */
  unanswered: z.strictObject({ title: z.string().min(1), text: z.string().min(1) }).optional(),
});

const sourceFormula = z.string().min(1);
/**
 * Where a form that writes its amounts unsigned (`negative: marked`) marks a negative one beside its line: a tick box
 * of its layout filled (`fill`: Virginia's LOSS box, Pennsylvania's LOSS oval) or with a "-" written in it (`minus`:
 * Ohio's sign box, "Place a '-' in the box if negative"); or, on a form Taxi lists and doesn't draw on (`byHand`), an X
 * marked in it (`cross`: Massachusetts's Form 1, "IF A LOSS, MARK AN X IN BOX"), which Taxi doesn't draw yet.
 */
const sourceNegativeMark = z.union([z.strictObject({ fill: z.string().min(1) }), z.strictObject({ minus: z.string().min(1) }), z.strictObject({ cross: z.string().min(1) })]);
/**
 * A form's field, by its row (or line code, or named place): an amount (a formula, or `value` with `when` and `zero`),
 * a whole number (`count`, with `digits` for the digits of a decimal written with their zeros, such as 075 of 0.075),
 * a tick (`tick`, a yes/no formula), a personal fact as text (`text`), the form's own words (`write`, such as the
 * country a column of Form 1116 is for), or the names of the return's dependants for whom a yes/no formula is yes from
 * their side (`names`, such as Form 1040's head of household's child who isn't a dependent), when `when` is yes.
 */
const sourceField = z.union([
  sourceFormula,
  /**
   * `decimals`: a ratio rounded to that many decimals in a plain box, written as worked out (Form 1116's lines 3f and
   * 19); with `fixed`, written with all of them, zeros included (IT-270's line 5: 1.0000). `negative`: where the form
   * marks the amount when it is negative (sourceNegativeMark).
   */
  z.strictObject({
    value: sourceFormula,
    when: sourceFormula.optional(),
    zero: z.boolean().optional(),
    decimals: z.number().int().min(3).max(6).optional(),
    fixed: z.literal(true).optional(),
    negative: sourceNegativeMark.optional(),
  }),
  z.strictObject({ count: sourceFormula, when: sourceFormula.optional(), digits: z.number().int().min(1).optional() }),
  z.strictObject({ tick: sourceFormula }),
  z.strictObject({ text: z.enum(PERSONAL_FACTS), when: sourceFormula.optional() }),
  z.strictObject({ write: z.string().min(1), when: sourceFormula.optional() }),
  z.strictObject({ names: sourceFormula, when: sourceFormula.optional() }),
]);
/**
 * A field of a form's table of dependants, by its place's name (each column's place is `<name>@<column>`, or
 * `<place>@<column>` for a second field written in the same place under another condition): an amount or `count` or
 * `tick` worked out for the dependant, one of the dependant's facts as `text`, or their answer to a choice question in
 * the form's words (`choice` and `labels`). `when` is about the return; `zero` writes an amount of 0 too.
 */
const dependantFieldExtras = { when: sourceFormula.optional(), place: z.string().min(1).optional() };
const sourceDependantField = z.union([
  sourceFormula,
  z.strictObject({ value: sourceFormula, zero: z.boolean().optional(), ...dependantFieldExtras }),
  z.strictObject({ count: sourceFormula, ...dependantFieldExtras }),
  z.strictObject({ tick: sourceFormula, ...dependantFieldExtras }),
  z.strictObject({ text: z.enum(DEPENDANT_FACTS) }),
  z.strictObject({ choice: z.string().min(1), labels: z.record(z.string(), z.string().min(1)) }),
]);
/**
 * A field of a form's table of slips (Form IT-2's W-2 records), by its place's name (each column's place is
 * `<name>@<column>`, or `<place>@<column>` for a field that shares another's place): one of the slip's boxes (`box`:
 * its amount, or its code written as text; with a list of boxes, the first that holds one) or its issuer's name
 * (`issuer`), written when the slip's box `if.box` holds one of `if.is` (with `not`, none of them); the form's
 * own words (`write`, such as the code W beside a W-2's box 12 amount on Form IT-2), written when the slip's amount
 * box `with` holds an amount; or a tick in the column's box (`tick`: Georgia's WITHHOLDING TYPE). A field with
 * `types` is written only for slips of those types, so a table of several types gives each its own boxes (Georgia's
 * income statements: a W-2's Georgia wages are its box 16, a 1099-DIV's dividends its box 1a). A condition with
 * `types` holds only for slips of those types.
 */
const sourceSlipCondition = z.strictObject({
  box: z.string().min(1),
  is: z.array(z.string().min(1)).min(1),
  not: z.literal(true).optional(),
  types: z.array(z.string().min(1)).min(1).optional(),
});
const slipFieldExtras = { types: z.array(z.string().min(1)).min(1).optional(), place: z.string().min(1).optional() };
const sourceSlipField = z.union([
  z.strictObject({ box: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]), if: sourceSlipCondition.optional(), ...slipFieldExtras }),
  z.strictObject({ issuer: z.literal(true), if: sourceSlipCondition.optional(), ...slipFieldExtras }),
  z.strictObject({ write: z.string().min(1), with: z.string().min(1), ...slipFieldExtras }),
  z.strictObject({ tick: z.literal(true), if: sourceSlipCondition.optional(), ...slipFieldExtras }),
]);
/** A word of a listed form: a text on a form in English only, in English and in French on one with a French version. */
const sourceByHandWords = z.union([z.string().min(1), z.strictObject({ en: z.string().min(1), fr: z.string().min(1) })]);
const sourceForm = z.strictObject({
  title: z.string().min(1),
  url: z.url(),
  /** The publisher's French version of the form: its title and url. It is placed by the layout `<id>-fr`. */
  french: z.strictObject({ title: z.string().min(1), url: z.url() }).optional(),
  applies: z.string().min(1),
  /** The spouse's copy of a form each spouse files: its rows are worked out from the spouse's side. */
  side: z.literal("spouse").optional(),
  /** Placed by another form's layout: a second copy of the same PDF. */
  layout: z.string().min(1).optional(),
  /** A form in whole dollars, its cents printed on it (California's): a whole amount is written without cents. */
  wholeDollars: z.literal(true).optional(),
  /**
   * How the form asks to be written in, whatever its agency's host (forms.ts amountStyleOf) gives: text in `capitals`
   * ("Use UPPER CASE (CAPITAL) letters", PA-40); a tick as a filled oval (`ticks: oval`: "DO NOT … Use an X or check
   * mark in an oval"), each tick box measured with its size; and its amounts unsigned (`negative: marked`), a negative
   * one marked in its line's own box or oval (each field's `negative`), and refused on a line that has none. An amount
   * whose place is a comb is written one digit per cell, right-aligned to its last cell, on a form in whole dollars
   * that writes its amounts unsigned.
   */
  capitals: z.literal(true).optional(),
  ticks: z.literal("oval").optional(),
  negative: z.literal("marked").optional(),
  /**
   * The form's own amount style, over its agency's host's (forms.ts amountStyleOf), drawn or listed: a negative amount in
   * `brackets` or with a `minus` sign (`sign`), and its thousands separated by commas or not (`separators`), as Wisconsin's
   * Form 1 asks ("-3750", no commas). A form with `negative: marked` writes its amounts unsigned, so it sets no sign.
   */
  sign: z.enum(["brackets", "minus"]).optional(),
  separators: z.boolean().optional(),
  /**
   * How a date in boxes is written: `MM-DD-YYYY`, month, day and year, one digit to a box, the two boxes of a comb of ten
   * where the form prints its dashes left as printed (Georgia's Form 500: "Dates are entered as Month/Day/Taxable Year",
   * in ten boxes with a dash printed in the third and the sixth). Without it, year, month and day (the CRA's).
   */
  dates: z.literal("MM-DD-YYYY").optional(),
  /**
   * What a print does when the form's PDF can't be had (its download refused or failed, or its publisher changed it
   * since it was measured): without it, the whole print fails (503); `listed`, the rest of the return prints, and the
   * worksheet names the form as not downloaded, with its address (server/lib/forms.ts returnPdf). Georgia's booklet
   * pages: dor.georgia.gov refuses some downloads (SUG-12348).
   */
  unavailable: z.literal("listed").optional(),
  /**
   * The pages of the form's PDF Taxi prints, when not every one (Arizona's Form 140: "pages 1 and 2", then "page 3 and
   * 4 (if completed)" and "pages 5 and/or 6 (if completed)"), by the PDF's own page numbers: `never`, the pages it never
   * prints, and `ifCompleted`, the pages it prints only when it places something on them, in groups that print
   * together (a page alone, or a list of pages: [3, 4]). Every other page prints, all in the PDF's order.
   */
  printPages: z
    .strictObject({
      never: z.array(z.number().int().min(1)).min(1).optional(),
      ifCompleted: z.array(z.union([z.number().int().min(1), z.array(z.number().int().min(1)).min(1)])).min(1).optional(),
    })
    .optional(),
  /**
   * The forms of an agency Taxi lists and never draws on (rules.ts LISTED_AGENCIES; by-hand.ts): what each box named in
   * words asks for (`boxes`, by the field's or the negative mark's box name) and each column's heading (`columns`, by
   * the n of `<row>@<n>`), as the form words them: on a form with a French version (Revenu Québec's) in English and in
   * French (`{ en, fr }`), on another in English (a text). A listed US form's `notes` are what its list says of it
   * besides (North Carolina's: leave out page 1). A listed agency's form needs it, and a word for each.
   */
  byHand: z
    .strictObject({
      boxes: z.record(z.string(), sourceByHandWords).optional(),
      columns: z.record(z.string(), sourceByHandWords).optional(),
      notes: z.array(z.string().min(1)).min(1).optional(),
    })
    .optional(),
  fields: z.record(z.string(), sourceField),
  /**
   * The form's table of dependants: who is in it, in what order (`youngest` first, or, when they don't all fit, the
   * `highest` of an amount first), how many columns it has, its "more" tick, each column's fields, and the statement
   * or sheet its instructions ask for with those it has no room for.
   */
  dependants: z
    .strictObject({
      when: z.string().min(1).optional(),
      which: z.string().min(1),
      order: z.union([z.literal("youngest"), z.strictObject({ highest: z.string().min(1) })]).optional(),
      /**
       * The first column the dependants fill, worked out for the return (1 when it isn't given): the columns before it
       * hold the return's own people, as the form's fields name them (Form IT-272's students: you, then your spouse).
       */
      start: z.string().min(1).optional(),
      columns: z.number().int().min(1),
      more: z.string().optional(),
      fields: z.record(z.string(), sourceDependantField),
      /**
       * Those it has no room for, on a statement or sheet: its title and what it says (the form's instructions), and
       * its columns, each with its heading and the field of the table it gives (none: one the person fills in).
       */
      statement: z
        .strictObject({
          title: z.string().min(1),
          note: z.string().min(1),
          columns: z.array(z.strictObject({ heading: z.string().min(1), field: z.string().min(1).optional() })).min(1),
        })
        .optional(),
    })
    .optional(),
  /**
   * The form's table of slips: the return's slips of one type or of several (the person's, and the spouse's too when
   * `spouse` is yes), those whose box `which.box` holds one of `which.is` when it says so (with a list of such
   * conditions, those that meet any of them), one per column, as many as the form has columns; the others are named on
   * the worksheet.
   */
  slips: z
    .strictObject({
      type: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
      which: z.union([sourceSlipCondition, z.array(sourceSlipCondition).min(2)]).optional(),
      spouse: z.string().min(1).optional(),
      columns: z.number().int().min(1),
      fields: z.record(z.string(), sourceSlipField),
    })
    .optional(),
  tables: z
    .array(
      z.strictObject({
        brackets: z.string().min(1),
        amount: z.string().min(1),
        parts: z.array(z.strictObject({ columns: z.string(), amount: z.string(), over: z.string(), times: z.string(), tax: z.string() })).min(1),
      }),
    )
    .optional(),
});
const sourceLayout = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pages: z.number().int().min(1),
  rows: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.number()])),
  columns: z.record(z.string(), z.array(z.number())).optional(),
  printed: z.array(z.string()).optional(),
  plain: z.array(z.string()).optional(),
  text: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.number(), z.number()])).optional(),
  /** One character per cell: page, x, y, the cell width, and a fill-in form's comb's number of cells (its MaxLen). */
  combs: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.number(), z.number(), z.number().int().min(1).optional()])).optional(),
  /**
   * An amount one digit per cell, each cell at its own measured place (New Jersey's boxes, spaced unevenly around the
   * commas and the decimal point the form prints): page, the baseline, each dollar cell's centre and each cents cell's
   * centre, left to right (no cents cells for a comb of whole dollars).
   */
  digitCells: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.array(z.number()).min(1), z.array(z.number()).min(1).optional()])).optional(),
  /**
   * A comb for text, one character to a box drawn on the page (Georgia's names, dates and codes): page, the first box's
   * left edge, the baseline, the box width and the number of boxes. A text with more characters than boxes is left off,
   * for the worksheet to list.
   */
  letters: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.number(), z.number().positive(), z.number().int().min(1)])).optional(),
  /** A tick box's centre: page, x, y, and its width and height when measured (a fill-in form's checkbox). */
  ticks: z
    .record(z.string(), z.union([z.tuple([z.number().int().min(1), z.number(), z.number()]), z.tuple([z.number().int().min(1), z.number(), z.number(), z.number().positive(), z.number().positive()])]))
    .optional(),
});

/**
 * A form a return needs that isn't printed. With `each: dependant`, one for each dependant the return claims whose
 * `applies` is yes, worked out from the dependant's side, and `{name}` in its words is the dependant's name; its `when`,
 * from the return's side, must be yes first. `more` are sentences added to `why` when their `when`, from the return's
 * side, is yes. In its words, `{line.<id>}` is the line's amount on the return, as in a note's (print.ts formsToAdd).
 */
const sourceFormToAdd = z.strictObject({
  form: z.string().min(1),
  why: z.string().min(1),
  applies: z.string().min(1),
  each: z.literal("dependant").optional(),
  when: z.string().min(1).optional(),
  more: z.array(z.strictObject({ when: z.string().min(1), text: z.string().min(1) })).min(1).optional(),
});
/**
 * A form new in its year that Taxi doesn't print yet (`formsNotOut.<id>`, by the id it will have in `forms`): its title,
 * the host name of the site its publisher puts its forms on (www.irs.gov, www.tax.ny.gov), by which Finish and the
 * worksheet name its agency as for a form of the year before (print.ts agencyOf), and the returns it applies to. It has
 * no layout and prints nothing: it is named among the forms not out yet until a year lists it in `forms`.
 */
const sourceFormNotOut = z.strictObject({
  title: z.string().min(1),
  site: z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "A form's site is its publisher's host name, such as www.irs.gov"),
  applies: z.string().min(1),
});
type SourceFormNotOut = z.infer<typeof sourceFormNotOut>;
/** A form new in its year as the compiled rules name it, with the fields of one of the year before (stored.ts formNotOut). */
const newFormNotOut = (id: string, form: SourceFormNotOut) => ({ id, title: form.title, site: form.site, applies: form.applies });
/**
 * Something to know about filing that names no form to add: on Finish, and on the worksheet unless `worksheet` is false.
 * `each: dependant` and `when` as for a form to add; `mail: true` is where to mail the return instead of the usual address.
 * `more` are sentences added to `text` when their `when`, from the return's side, is yes, as for a form to add. In its
 * words, `{line.<id>}` is the line's amount on the return and `{due}` the date the return is due (print.ts notesOf).
 */
const sourceNote = z.strictObject({
  text: z.string().min(1),
  applies: z.string().min(1),
  worksheet: z.boolean().optional(),
  each: z.literal("dependant").optional(),
  when: z.string().min(1).optional(),
  more: z.array(z.strictObject({ when: z.string().min(1), text: z.string().min(1) })).min(1).optional(),
  mail: z.literal(true).optional(),
});

/**
 * What one return of a state has of its own (rules.ts StateReturn): the line that says a return has it (`files`, 1 for
 * yes), its form, the hooks its lines fill in, its result lines, with when each shows (`resultWhen`), and its balance,
 * which come after the year's own (year.yaml's `result`, `resultWhen` and `balances`), by code; the line hints and
 * decisions add for it (`outcome`: its refund less the amount owed, when year.yaml's outcome line doesn't count it
 * already, added on each return that shows its balance, as its refund's `resultWhen` says); and what Finish and the
 * worksheet say of it, with the worksheet's notes for some returns only (`notes`, each on the returns where its line is
 * 1, as `files` says a return has the state). While a form of its year isn't out, Finish says only its `disclosures` and
 * the worksheet only its notes: not how to file it.
 */
const sourceReturn = {
  files: z.string().min(1),
  form: z.string().min(1),
  /**
   * Hooks its own lines fill in: `joint`, 1 when its return of a married couple is a joint one (without it, as the federal
   * return is filed); `required`, 1 when its filing requirement asks for this return (without it, always).
   */
  joint: z.string().min(1).optional(),
  required: z.string().min(1).optional(),
  result: z.array(z.string().min(1)).min(1),
  resultWhen: z.record(z.string(), z.string().min(1)).optional(),
  balance: z.strictObject({ refund: z.string().min(1), owing: z.string().min(1) }),
  outcome: z.string().min(1).optional(),
  /** The lines the worksheet sums the state's return up with, after its refund or amount owed. */
  worksheet: z.array(z.string().min(1)),
  /** What Finish says of filing the state's forms, printed after the federal ones: said only once every form is out. */
  finish: z.string().min(1),
  /**
   * What Finish says of what Taxi leaves out of the state's return that can change its amounts (Virginia's deductions it
   * doesn't claim): after `finish` once every form is out, and alone while one isn't (SUG-10200).
   */
  disclosures: z.string().min(1).optional(),
  /** What is left to fill in by hand on the state's forms, filing alone and filing jointly. */
  toDo: z.strictObject({ alone: z.string().min(1), joint: z.string().min(1) }),
  /** What only some returns have left to do, each said after `toDo` on a return where its line is 1. */
  notes: z.array(z.strictObject({ line: z.string().min(1), text: z.string().min(1) })).min(1).optional(),
  /** Where to mail it, and how to file it online. */
  mail: z.string().min(1),
};

/**
 * A state return Taxi prepares with the federal one, by its two-letter code (`states.IL`; rules.ts StateReturn): its
 * name, its part-year and nonresident form, the credit for tax paid to another state it gives, who publishes its forms
 * and the kinds of its return Taxi prepares, then its return (sourceReturn). A state's filing can hold more returns
 * (`returns`), each named for its balance, with its own form, result lines, balance and mailing, filed where its own
 * `files` line is 1: New Jersey's NJ-1040NR beside its NJ-1040, for a part-year resident with New Jersey income after
 * they left. A return's name, and each of its result lines, is one return's, whichever state's (compileYear).
 */
const sourceState = z.strictObject({
  name: z.string().min(1),
  partYearForm: z.string().min(1),
  /** The form its return claims the credit for tax paid to another state on: an unsupported() reason names it ({stateCredit}). */
  credit: z.string().min(1).optional(),
  /** Who publishes its forms, and the website they are on (`tax.illinois.gov`): Finish names a form of it not out yet by them. */
  agency: z.string().min(1).optional(),
  site: z.string().min(1).optional(),
  /**
   * The kinds of return Taxi prepares of the state (rules.ts STATE_KINDS): `resident` alone when it names none. A
   * person's kind of return there is `state.kind` (evaluate.ts stateKind); a kind it doesn't prepare stays refused.
   */
  kinds: z
    .array(z.enum(STATE_KINDS, { error: (issue) => `${String(issue.input)} isn't a kind of state return: ${STATE_KINDS.join(", ")}` }))
    .min(1)
    .optional(),
  ...sourceReturn,
  /** The state's other returns, after its own, each with the name its balance has: "New Jersey nonresident". */
  returns: z.array(z.strictObject({ name: z.string().min(1), ...sourceReturn })).min(1).optional(),
});
type SourceState = z.infer<typeof sourceState>;

/** Each return of a state's filing, its own first (named as the state is), then the others its entry holds (`returns`). */
function returnsOfState(state: SourceState): Pick<SourceState, "name" | "result" | "resultWhen" | "balance">[] {
  const { returns = [], ...own } = state;
  return [own, ...returns];
}

/**
 * A US state as another state's W-2 shows it (`otherStates.OH`; rules.ts OtherState): whether it taxes the wages a
 * nonresident earns there (`wages`: `none`, `taxed`, or `dc`, which taxes no nonresident's), the residents of
 * other states it doesn't tax on wages under an agreement (`reciprocity`), the form that gets its tax withheld back
 * (`refund`) and the certificate that stops it (`certificate`), and a sentence its agreement adds, for every state's
 * residents (`also`) or one's (`alsoFor`), and one its nonresident return adds where Finish names it (`alsoTaxed`: New
 * York's resident without a home there). As a resident's state: the form its own return claims a credit for tax
 * paid to another state on (`credit`), and the states whose own nonresident return takes that credit instead
 * (`creditOnTheirs`). Finish and the worksheet say what that means (shared/print.ts otherStateWages).
 */
const sourceOtherState = z.strictObject({
  wages: z.enum(["none", "taxed", "dc"]),
  reciprocity: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).optional(),
  refund: z.string().min(1).optional(),
  certificate: z.string().min(1).optional(),
  also: z.string().min(1).optional(),
  alsoFor: z.record(z.string().regex(/^[A-Z]{2}$/), z.string().min(1)).optional(),
  alsoTaxed: z.string().min(1).optional(),
  credit: z.string().min(1).optional(),
  creditOnTheirs: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).optional(),
  source: z.string().min(1, "Every state names its source"),
});

const manifestSchema = z.strictObject({
  country: z.string().regex(/^[a-z]{2}$/),
  year: z.number().int(),
  filingUnit: z.literal("person"),
  extends: z.number().int().nullable(),
  result: z.array(z.string()).optional(),
  /** A result line shown only on the returns where this is yes (the Quebec return's refund, for residents of Quebec). */
  resultWhen: z.record(z.string(), z.string()).optional(),
  /** The line hints compare with and without their change: the refund less the balance owing. */
  outcome: z.string().optional(),
  /** Each refund-or-balance a return shows, in order: the federal one, then Quebec's for a resident of Quebec. */
  balances: z.array(z.strictObject({ name: z.string().min(1), refund: z.string(), owing: z.string() })).min(1).optional(),
  /** What person.residentAllYear means, as an explanation names it: "Lived in Canada all year". */
  residency: z.string().min(1).optional(),
  /** What AI reading is told about the documents of this country: what they are, and how to read the ones that need it. */
  reading: z.strictObject({ documents: z.string().min(1), notes: z.array(z.string().min(1)) }).optional(),
});
const entriesSchema = z.strictObject({
  params: z.record(z.string(), sourceParam.nullable()).optional(),
  lines: z.record(z.string(), sourceLine.nullable()).optional(),
  questions: z.record(z.string(), sourceQuestion.nullable()).optional(),
  slips: z.record(z.string(), sourceSlip.nullable()).optional(),
  hints: z.record(z.string(), sourceHint.nullable()).optional(),
  states: z.record(z.string().regex(/^[A-Z]{2}$/, "A state is named by its two-letter code, in capitals"), sourceState.nullable()).optional(),
  forms: z.record(z.string(), sourceForm.nullable()).optional(),
  formLayout: z.record(z.string(), sourceLayout.nullable()).optional(),
  formsToAdd: z.record(z.string(), sourceFormToAdd.nullable()).optional(),
  notes: z.record(z.string(), sourceNote.nullable()).optional(),
  formsNotOut: z.record(z.string(), sourceFormNotOut.nullable()).optional(),
  otherStates: z.record(z.string().regex(/^[A-Z]{2}$/, "A state is named by its two-letter code, in capitals"), sourceOtherState.nullable()).optional(),
});

type Merged = Record<Section, Record<string, unknown>>;
const noEntries = (): Merged => ({ params: {}, lines: {}, questions: {}, slips: {}, hints: {}, states: {}, forms: {}, formLayout: {}, formsToAdd: {}, notes: {}, formsNotOut: {}, otherStates: {} });

/** Compiles a chain of years, oldest first; the last is the year compiled. `hash` makes the version from the content. */
export function compileRules(chain: SourceYear[], hash: (text: string) => string): CompiledRules {
  return compileStored(chain, hash).compiled;
}

/**
 * Compiles a chain of years as node_modules/.taxi-rules/ stores its last (stored.ts): that year without its own state
 * folders (`base`), and each state folder's part, by code (`parts`); `compiled` is the two assembled (assembleRules),
 * the same as compileRules.
 */
export function compileStored(chain: SourceYear[], hash: (text: string) => string): { compiled: CompiledRules; base: CompiledRules; parts: StatePart[] } {
  const { base, parts, where } = compileYear(chain, hash);
  const compiled = assembleRules(base, parts);
  // Loading runs every check the engine relies on: formulas parse, names exist, types agree, no cycles.
  loadRuleSet(compiled, where);
  return { compiled, base, parts };
}

/** The state of a file in a state's folder (`rules/us/2026/states/il/lines.yaml` is IL's), or undefined. */
function stateFolder(dir: string, path: string): string | undefined {
  const prefix = `${dir}/states/`;
  return path.startsWith(prefix) ? path.slice(prefix.length).split("/")[0]!.toUpperCase() : undefined;
}

/**
 * Whether formulas read a shared state line (ST.*) or the state of their return (state.code, state.kind, state.days, and
 * its months, stateMonths), directly or as an amount a text of theirs names (an unsupported() reason's, a form to add's
 * words): a line's, or a form to add's. One whose formula doesn't parse reads nothing here: loading says what is wrong.
 */
function readsStateReturn(formulas: string[], texts: string[] = []): boolean {
  if ([...formulas, ...texts].some((text) => /\{(?:spouse\.)?line\.ST\.[^}]+\}/.test(text))) return true;
  return formulas.some((formula) => {
    try {
      const parsed = parseFormula(formula);
      if (functionsCalled(parsed).includes("stateMonths")) return true;
      return references(parsed).some(({ path }) => {
        const own = path[0] === "spouse" ? path.slice(1) : path;
        return own[0] === "state" || (own[0] === "line" && isSharedStateLine(own.slice(1).join(".")));
      });
    } catch {
      return false;
    }
  });
}

/** Whether a form to add reads the state of its return, in its formulas or the amounts its words name (readsStateReturn). */
function formReadsStateReturn(each: z.infer<typeof sourceFormToAdd>): boolean {
  const more = each.more ?? [];
  return readsStateReturn([each.applies, ...(each.when === undefined ? [] : [each.when]), ...more.map((part) => part.when)], [each.why, ...more.map((part) => part.text)]);
}

function compileYear(chain: SourceYear[], hash: (text: string) => string): { base: CompiledRules; parts: StatePart[]; where: (entry: string) => string } {
  if (chain.length === 0) throw new Error("No rule folder to compile");
  const merged = noEntries();
  const origin = new Map<string, string>();
  let manifest: z.infer<typeof manifestSchema> | undefined;
  let result: string[] | undefined;
  let resultWhen: Record<string, string> | undefined;
  let outcome: string | undefined;
  let balances: z.infer<typeof manifestSchema>["balances"];
  let residency: string | undefined;
  let reading: z.infer<typeof manifestSchema>["reading"];
  // The forms the year being read lists itself, and the addresses and PDFs (SHA-256) of the years before it, with the
  // year of each.
  let own = new Set<string>();
  const earlierUrls = new Map<string, number>();
  const earlierPdfs = new Map<string, number>();
  // The last year's state folders, kept apart from the rest of the year: each one's entries, by code.
  const folders = new Map<string, Merged>();

  chain.forEach((year, index) => {
    const last = index === chain.length - 1;
    const manifestFile = year.files.find((file) => file.path === `${year.dir}/${MANIFEST}`);
    if (!manifestFile) throw new RuleError({ file: `${year.dir}/${MANIFEST}` }, "Every year folder has a year.yaml");
    const parsedManifest = parse(manifestSchema, manifestFile);
    const previous = chain[index - 1];
    if (parsedManifest.extends !== (previous ? manifest!.year : null)) {
      throw new RuleError({ file: manifestFile.path }, previous ? `extends must be ${manifest!.year}` : "The first year extends nothing (extends: null)");
    }
    if (manifest && parsedManifest.country !== manifest.country) throw new RuleError({ file: manifestFile.path }, "A year can only extend the same country");
    if (manifest) {
      // The year before's forms and layouts were its own: this year inherits no layout, and lists its forms again.
      for (const id of own) {
        const form = merged.forms[id] as z.infer<typeof sourceForm>;
        for (const url of [form.url, ...(form.french ? [form.french.url] : [])]) earlierUrls.set(url, manifest.year);
      }
      for (const layout of Object.values(merged.formLayout) as z.infer<typeof sourceLayout>[]) earlierPdfs.set(layout.sha256, manifest.year);
      merged.formLayout = {};
      own = new Set();
    }
    manifest = parsedManifest;
    result = parsedManifest.result ?? result;
    resultWhen = parsedManifest.resultWhen ?? resultWhen;
    outcome = parsedManifest.outcome ?? outcome;
    balances = parsedManifest.balances ?? balances;
    residency = parsedManifest.residency ?? residency;
    reading = parsedManifest.reading ?? reading;

    const seen = new Map<string, string>();
    const stateFolders = new Set<string>();
    const declared = new Set<string>();
    // The forms the years before this one list, but those a year dropped (null): a form new in this year (formsNotOut)
    // is none of them, so it is never named twice.
    const earlierForms = new Set(Object.keys(merged.forms));
    for (const file of year.files) {
      if (file === manifestFile) continue;
      const entries = parse(entriesSchema, file);
      // A state's folder holds that state's files: its own entry under `states`, and its lines, forms and the rest.
      const state = stateFolder(year.dir, file.path);
      if (state !== undefined) {
        stateFolders.add(state);
        for (const [code, entry] of Object.entries(entries.states ?? {})) {
          const at = { file: file.path, entry: `states.${code}` };
          if (code !== state) throw new RuleError(at, `A file in states/${state.toLowerCase()}/ declares that state only (states.${state})`);
          if (entry === null) throw new RuleError(at, "A state's folder declares its state; a state is removed outside it (states.yaml)");
          declared.add(code);
        }
      }
      // The last year's state folders are its parts, each stored apart; an earlier year's are merged like its other files.
      const target = state !== undefined && last ? (folders.get(state) ?? folders.set(state, noEntries()).get(state)!) : merged;
      if (state !== undefined && Object.keys(entries.notes ?? {}).length > 0) throw new RuleError({ file: file.path, entry: "notes" }, "A state's folder has no notes: the year's forms.yaml holds them");
      if (state !== undefined && Object.keys(entries.otherStates ?? {}).length > 0) {
        throw new RuleError({ file: file.path, entry: "otherStates" }, "A state's folder has no otherStates: the year's other-states.yaml holds them");
      }
      for (const section of SECTIONS) {
        for (const [id, entry] of Object.entries(entries[section] ?? {})) {
          const key = `${section}.${id}`;
          const other = seen.get(key);
          if (other) throw new RuleError({ file: file.path, entry: key }, `Also in ${other}; a year defines each entry once`);
          seen.set(key, file.path);
          if (entry === null) {
            if (section === "formLayout") throw new RuleError({ file: file.path, entry: key }, "A year inherits no form layout, so it has none to remove");
            if (!(id in merged[section])) throw new RuleError({ file: file.path, entry: key }, "Removes an entry that no earlier year has");
            if (target === merged) {
              delete merged[section][id];
              origin.delete(key);
            } else target[section][id] = null;
          } else {
            if (section === "formsNotOut" && earlierForms.has(id)) {
              throw new RuleError({ file: file.path, entry: key }, `forms.${id} is a form of an earlier year, named as not out until this year lists it: formsNotOut names a form new in this year`);
            }
            if (section === "lines" && state !== undefined && isSharedStateLine(id)) {
              throw new RuleError({ file: file.path, entry: key }, "The shared state lines (ST.*) are the year's (state-returns.yaml), worked out for each state's return: a state's folder reads them");
            }
            // A line or a form to add of a state's folder that reads the shared state lines or the state of its return reads
            // them for its state's return (rules.ts Line.state, FormToAdd.state).
            const stamped =
              state !== undefined &&
              ((section === "lines" && readsStateReturn([(entry as z.infer<typeof sourceLine>).formula])) ||
                (section === "formsToAdd" && formReadsStateReturn(entry as z.infer<typeof sourceFormToAdd>)));
            target[section][id] = stamped ? { ...entry, state } : entry;
            origin.set(key, file.path);
            if (section === "forms" && target === merged) own.add(id);
          }
        }
      }
    }
    for (const state of stateFolders) {
      if (!declared.has(state)) throw new RuleError({ file: `${year.dir}/states/${state.toLowerCase()}` }, `A state's folder declares its state: states.${state}, with its name, result and balance`);
    }
    // A form new in a year is named no more once a year lists it in forms: from then on it is that year's form, named
    // as not out as one (or dropped with null) by the years after it. The last year's state folders do the same in their
    // parts, below.
    for (const id of Object.keys(merged.formsNotOut)) {
      if (!(id in merged.forms)) continue;
      delete merged.formsNotOut[id];
      origin.delete(`formsNotOut.${id}`);
    }

    // The state returns as this year has them: no result line is two returns', and no two returns, of one state or of
    // two, have one name, which their balances have.
    const statesNow: Record<string, SourceState> = { ...(merged.states as Record<string, SourceState>) };
    for (const [code, folder] of folders) statesNow[code] = folder.states[code] as SourceState;
    const lineOwner = new Map<string, { code: string; each: Pick<SourceState, "resultWhen"> }>();
    const nameOwner = new Map<string, { code: string; balance: SourceState["balance"] }>();
    for (const [code, state] of Object.entries(statesNow)) {
      const at = { file: origin.get(`states.${code}`) ?? manifestFile.path, entry: `states.${code}` };
      for (const each of returnsOfState(state)) {
        for (const id of each.result) {
          const other = lineOwner.get(id);
          if (other?.code === code) throw new RuleError(at, `${id} is in the result of two of its returns: a result line is one return's`);
          if (other !== undefined) throw new RuleError(at, `${id} is in the result of states.${other.code} too: a result line is one state's`);
          lineOwner.set(id, { code, each });
        }
        for (const id of Object.keys(each.resultWhen ?? {})) if (!each.result.includes(id)) throw new RuleError(at, `resultWhen names ${id}, which isn't a line of its result`);
        const other = nameOwner.get(each.name);
        if (other?.code === code) throw new RuleError(at, `Two of its returns are ${each.name}: each return has a name of its own, which its balance has`);
        if (other !== undefined) throw new RuleError(at, `states.${other.code} is ${each.name} too`);
        nameOwner.set(each.name, { code, balance: each.balance });
      }
    }
    // A result line or balance that year.yaml has as well as a state (2025's California and New York were in year.yaml
    // before states had files of their own) must say the same there: it is the state's, and leaves year.yaml's own.
    for (const id of result ?? []) {
      const owner = lineOwner.get(id);
      if (owner === undefined) continue;
      if (resultWhen?.[id] !== owner.each.resultWhen?.[id]) {
        throw new RuleError({ file: manifestFile.path, entry: `resultWhen.${id}` }, `${id} is a result line of states.${owner.code}, shown when its resultWhen says: say the same here, or leave it to the state`);
      }
    }
    for (const balance of balances ?? []) {
      const owner = nameOwner.get(balance.name);
      if (owner === undefined) continue;
      if (balance.refund !== owner.balance.refund || balance.owing !== owner.balance.owing) {
        throw new RuleError({ file: manifestFile.path, entry: `balances.${balance.name}` }, `${balance.name} is the balance of states.${owner.code}: say the same here, or leave it to the state`);
      }
    }
    if (result) result = result.filter((id) => !lineOwner.has(id));
    if (resultWhen) resultWhen = Object.fromEntries(Object.entries(resultWhen).filter(([id]) => !lineOwner.has(id)));
    if (balances) balances = balances.filter((balance) => !nameOwner.has(balance.name));
    // Errors about a state's result lines and balances name its file.
    for (const [code, state] of Object.entries(statesNow)) {
      const file = origin.get(`states.${code}`);
      if (file === undefined) continue;
      for (const each of returnsOfState(state)) {
        for (const id of each.result) origin.set(`resultWhen.${id}`, file);
        origin.set(`balances.${each.name}`, file);
      }
    }
  });

  const where = (entry: string) => origin.get(entry) ?? `${chain.at(-1)!.dir}/${MANIFEST}`;
  const decimal = (entry: string, value: string | number) => toDecimalText(value, (message) => {
    throw new RuleError({ file: where(entry), entry }, message);
  });
  /** Each kind of entry as compiled. */
  const compileParam = (param: z.infer<typeof sourceParam>, id: string) => ({
    label: param.label,
    value: Array.isArray(param.value)
      ? param.value.map((row) => ({
          upTo: row.upTo === undefined ? null : decimal(`params.${id}`, row.upTo),
          rate: decimal(`params.${id}`, row.rate),
          ...(row.base === undefined ? {} : { base: decimal(`params.${id}`, row.base) }),
        }))
      : decimal(`params.${id}`, param.value),
    source: param.source,
  });
  const compileQuestion = (question: z.infer<typeof sourceQuestion>, id: string) => {
    const { default: fallback, ...rest } = question;
    if (fallback === undefined) return rest;
    return { ...rest, default: typeof fallback === "boolean" || question.type === "choice" ? fallback : decimal(`questions.${id}`, fallback) };
  };
  const compileSlip = ({ otherNames, aliases, lowered, asked, ...slip }: z.infer<typeof sourceSlip>) => ({
    ...slip,
    informational: (slip.informational ?? []).map(String),
    counts: (slip.counts ?? []).map(String),
    codes: Object.fromEntries(Object.entries(slip.codes ?? {}).map(([box, codes]) => [box, codes.map(String)])),
    ...(otherNames === undefined ? {} : { otherNames: otherNames.map(String) }),
    ...(aliases === undefined ? {} : { aliases }),
    ...(lowered === undefined ? {} : { lowered: lowered.map(String) }),
    ...(asked === undefined
      ? {}
      : {
          asked: Object.fromEntries(
            Object.entries(asked).map(([box, { help, neededWith, atMost, choices, shownWith }]) => [
              box,
              {
                help,
                ...(neededWith === undefined ? {} : { neededWith: String(neededWith) }),
                ...(atMost === undefined ? {} : { atMost: String(atMost) }),
                ...(choices === undefined ? {} : { choices }),
                ...(shownWith === undefined ? {} : { shownWith: String(shownWith) }),
              },
            ]),
          ),
        }),
    receipt: slip.receipt ?? false,
    printedYears: slip.printedYears ?? [0],
  });
  /**
   * A form printed this year, placed by the layouts given: never on an earlier year's PDF (its address or SHA-256). A
   * state's folder's form is of that state (`state`, its code).
   */
  const compileForm = (form: z.infer<typeof sourceForm>, id: string, layouts: Record<string, z.infer<typeof sourceLayout>>, state?: string) => {
    const fail = (message: string): never => {
      throw new RuleError({ file: where(`forms.${id}`), entry: `forms.${id}` }, message);
    };
    for (const url of [form.url, ...(form.french ? [form.french.url] : [])]) {
      const earlier = earlierUrls.get(url);
      if (earlier !== undefined) fail(`${url} is the ${earlier} form's address: a year prints only on its own year's PDF`);
    }
    checkByHand(form, state, fail);
    const placed = placeForm(form, layouts[form.layout ?? id], fail);
    if (!form.french) return placed;
    // The French version has the same fields, in the same order, each at its place on that version's PDF.
    const french = placeForm({ ...form, ...form.french }, layouts[`${id}-fr`], (message) => fail(`French version: ${message}`));
    return {
      ...placed,
      french: {
        title: french.title,
        url: french.url,
        sha256: french.sha256,
        pages: french.pages,
        places: french.fields.map(({ page, x, y, plain, width, cell, cells }) => ({
          page,
          x,
          y,
          ...(plain ? { plain } : {}),
          ...(width === undefined ? {} : { width }),
          ...(cell === undefined ? {} : { cell }),
          ...(cells === undefined ? {} : { cells }),
        })),
        tables: french.tables.map((table) => table.parts),
      },
    };
  };
  const checkLayouts = (layouts: Record<string, unknown>) => {
    for (const [id, layout] of Object.entries(layouts as Record<string, z.infer<typeof sourceLayout>>)) {
      const earlier = earlierPdfs.get(layout.sha256);
      if (earlier !== undefined) {
        throw new RuleError({ file: where(`formLayout.${id}`), entry: `formLayout.${id}` }, `Measured on the ${earlier} PDF (the same SHA-256): measure this year's form with npm run form-layout`);
      }
    }
  };

  // The forms this year prints, each on its own year's PDF; the others the year before printed aren't out yet.
  const layouts = merged.formLayout as Record<string, z.infer<typeof sourceLayout>>;
  checkLayouts(layouts);
  const allForms = Object.entries(merged.forms as Record<string, z.infer<typeof sourceForm>>);
  const printed = allForms.filter(([id]) => own.has(id));
  const notOut = allForms.filter(([id]) => !own.has(id));
  for (const [id] of notOut) origin.set(`formsNotOut.${id}`, origin.get(`forms.${id}`)!);
  // After them, the forms new in a year that no year lists yet.
  const newForms = Object.entries(merged.formsNotOut as Record<string, SourceFormNotOut>);
  const namedNotOut = [...notOut.map(([id, form]) => formNotOut(id, form)), ...newForms.map(([id, form]) => newFormNotOut(id, form))];
  const states = merged.states as Record<string, SourceState>;

  const content: Omit<CompiledRules, "version"> = {
    country: manifest!.country,
    year: manifest!.year,
    filingUnit: manifest!.filingUnit,
    result: result ?? [],
    resultWhen: resultWhen ?? {},
    params: mapValues(merged.params as Record<string, z.infer<typeof sourceParam>>, compileParam),
    lines: merged.lines as CompiledRules["lines"],
    questions: mapValues(merged.questions as Record<string, z.infer<typeof sourceQuestion>>, compileQuestion) as CompiledRules["questions"],
    slips: mapValues(merged.slips as Record<string, z.infer<typeof sourceSlip>>, compileSlip),
    hints: merged.hints as CompiledRules["hints"],
    forms: mapValues(Object.fromEntries(printed), (form, id) => compileForm(form, id, layouts)),
    formsToAdd: Object.entries(merged.formsToAdd as Record<string, z.infer<typeof sourceFormToAdd>>).map(([id, each]) => ({ id, ...each })),
    ...(Object.keys(merged.notes).length === 0 ? {} : { notes: Object.entries(merged.notes as Record<string, z.infer<typeof sourceNote>>).map(([id, each]) => ({ id, ...each })) }),
    ...(namedNotOut.length === 0 ? {} : { formsNotOut: namedNotOut }),
    ...(outcome === undefined ? {} : { outcome }),
    balances: balances ?? [],
    ...(residency === undefined ? {} : { residency }),
    ...(reading === undefined ? {} : { reading }),
    ...(Object.keys(states).length === 0 ? {} : { states }),
    ...(Object.keys(merged.otherStates).length === 0 ? {} : { otherStates: merged.otherStates as NonNullable<CompiledRules["otherStates"]> }),
  };
  const base: CompiledRules = { ...content, version: hash(JSON.stringify(content)) };

  // Each state folder of the year: its entries, compiled; the forms it prints, placed by the year's layouts and its
  // own (a state's folder measures its own forms only); the year's forms not out that it prints, names again or
  // removes; and the forms new in the year it names, but those the year prints, there or in the folder.
  const notOutIds = new Set(namedNotOut.map((form) => form.id));
  const parts = [...folders]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([code, folder]): StatePart => {
      const forms = Object.entries(folder.forms as Record<string, z.infer<typeof sourceForm> | null>);
      const named = Object.entries(folder.formsNotOut as Record<string, SourceFormNotOut | null>);
      const listed = new Set([...Object.keys(merged.forms), ...forms.flatMap(([id, form]) => (form === null ? [] : [id]))]);
      const newForms = named.flatMap(([id, form]) => (form === null || listed.has(id) ? [] : [newFormNotOut(id, form)]));
      const mine = new Set(forms.flatMap(([id, form]) => (form === null ? [] : [id, `${id}-fr`, ...(form.layout ? [form.layout] : [])])));
      for (const id of Object.keys(folder.formLayout)) {
        if (!mine.has(id)) throw new RuleError({ file: where(`formLayout.${id}`), entry: `formLayout.${id}` }, `A state's folder measures its own forms only: no form of states.${code} is ${id}`);
      }
      checkLayouts(folder.formLayout);
      const placedBy = { ...layouts, ...(folder.formLayout as Record<string, z.infer<typeof sourceLayout>>) };
      const changes = <T, U>(entries: Record<string, unknown>, fn: (entry: T, id: string) => U) =>
        mapValues(entries as Record<string, T | null>, (entry, id) => (entry === null ? null : fn(entry, id)));
      const part = {
        state: code,
        params: changes(folder.params, compileParam),
        lines: folder.lines,
        questions: changes(folder.questions, compileQuestion),
        slips: changes(folder.slips, compileSlip),
        hints: folder.hints,
        states: folder.states,
        formsToAdd: folder.formsToAdd,
        forms: Object.fromEntries(forms.flatMap(([id, form]) => (form === null ? [] : [[id, compileForm(form, id, placedBy, code)]]))),
        notOut: [...new Set([...forms, ...named].map(([id]) => id))].filter((id) => notOutIds.has(id)),
        ...(newForms.length === 0 ? {} : { formsNotOut: newForms }),
      };
      return { ...part, version: hash(JSON.stringify(part)) } as StatePart;
    });
  return { base, parts, where };
}

/**
 * The listed agencies' forms are never drawn on (rules.ts LISTED_AGENCIES): Revenu Québec's in any year (Chengjun Yuan's
 * decision of 2026-12-22 on SUG-4203), for the person to copy by hand onto its own form; and, until each answers, the North
 * Carolina, Massachusetts and Minnesota Departments of Revenue's (his decision of 2026-12-26 on SUG-10770), for the
 * person to type into its own fill-in form. So a form on revenuquebec.ca, or a form of one of those states' folders
 * (`state`), is refused without `byHand`, which only the listed agencies' forms have; a form of such a folder is on its
 * agency's site, the check that it is the agency's (www.mass.gov also publishes other agencies' forms); and `byHand`
 * names every box its list can't name by a line number, and every column's heading. A bracket table, which none of
 * their forms has, isn't listed. A form not out yet (formsNotOut) has no layout, and isn't checked.
 */
function checkByHand(form: z.infer<typeof sourceForm>, state: string | undefined, fail: (message: string) => never): void {
  const revenuQuebec = isRevenuQuebec(form);
  const folder = LISTED_AGENCIES.find((agency) => agency.state !== undefined && agency.state === state);
  const agency = listedAgencyOf(form, state);
  if (folder && agency !== folder) fail(`A form of states.${folder.state} is the ${folder.name}'s, published on ${folder.host}: ${form.url} isn't`);
  if (!form.byHand) {
    if (revenuQuebec) fail("Revenu Québec's forms are never drawn on: Taxi lists what goes on them, to copy by hand. Give the form byHand, with its boxes' and columns' words");
    if (agency?.entry === "typed") fail(`The ${agency.name}'s forms are never drawn on until it answers: Taxi lists what goes on them, to type into its own fill-in form. Give the form byHand, with its boxes' and columns' words`);
    if (agency) fail(`The ${agency.name}' forms are never drawn on until it answers: Taxi lists what goes on them, to write by hand on its own form. Give the form byHand, with its boxes' and columns' words`);
    return;
  }
  if (!agency) {
    const statesOf = (entry: "hand" | "typed") => {
      const codes = LISTED_AGENCIES.flatMap((each) => (each.state === undefined || each.entry !== entry ? [] : [`states.${each.state}`]));
      return [codes.slice(0, -1).join(", "), codes.at(-1)].filter(Boolean).join(" and ");
    };
    const hand = statesOf("hand");
    fail(`Only Revenu Québec's forms are copied by hand (byHand), and only the forms of ${statesOf("typed")} on their agencies' sites are typed in from a list${hand ? `, and those of ${hand} written by hand from one` : ""}: Taxi draws on the others`);
  }
  if ((form.tables ?? []).length > 0) fail("A form copied by hand has no bracket table: its list can't say which column each amount goes in");
  // Words in French on a form with a French version (Revenu Québec's), and in English only on another.
  for (const [kind, labels] of [["boxes", form.byHand.boxes ?? {}], ["columns", form.byHand.columns ?? {}]] as const) {
    for (const [key, words] of Object.entries(labels)) {
      if (form.french && typeof words === "string") fail(`byHand.${kind}.${key}: the form has a French version, so its words are in English and in French ({ en, fr })`);
      if (!form.french && typeof words !== "string") fail(`byHand.${kind}.${key}: the form has no French version, so its words are in English only (a text)`);
    }
  }
  // A US agency's list, typed in or written by hand, may say more of a form; Revenu Québec's says nothing of its own.
  if (form.byHand.notes && agency!.state === undefined) fail(`byHand.notes: the ${agency!.name}'s list has no notes of a form's own`);
  const columnsOf = (count: number) => Array.from({ length: count }, (_, index) => String(index + 1));
  const keys = [
    ...Object.keys(form.fields),
    ...(form.dependants ? [...columnsOf(form.dependants.columns).flatMap((column) => Object.keys(form.dependants!.fields).map((key) => `${key}@${column}`)), ...(form.dependants.more ? ["more"] : [])] : []),
    ...(form.slips ? columnsOf(form.slips.columns).flatMap((column) => Object.keys(form.slips!.fields).map((key) => `${key}@${column}`)) : []),
  ];
  const boxes = new Set<string>();
  const columns = new Set<string>();
  for (const key of keys) {
    const parts = byHandKey(key) ?? fail(`Field ${key}: a form copied by hand names a box by its line (199, 377.1, p3:199, 64#2, 1@2) or in words (lastName)`);
    if (parts.box !== undefined) boxes.add(parts.box);
    if (parts.column !== undefined) columns.add(parts.column);
  }
  // The box a loss is marked in, named in words as the list names it.
  for (const [key, field] of Object.entries(form.fields)) {
    if (typeof field !== "object" || !("negative" in field) || !field.negative) continue;
    const box = Object.values(field.negative)[0]!;
    if (byHandKey(box)?.box !== box) fail(`Row ${key} marks a loss in ${box}: a form copied by hand names that box in words (loss6a)`);
    boxes.add(box);
  }
  for (const [kind, used, labels] of [["boxes", boxes, form.byHand.boxes ?? {}], ["columns", columns, form.byHand.columns ?? {}]] as const) {
    for (const key of used) if (!(key in labels)) fail(`byHand.${kind} has no words for ${key}, which its list names`);
    for (const key of Object.keys(labels)) if (!used.has(key)) fail(`byHand.${kind}.${key} is in no field of the form`);
  }
}

/** A form's fields placed where form-layout.yaml measured them; each kind of field goes in its kind of place. */
function placeForm(form: z.infer<typeof sourceForm>, layout: z.infer<typeof sourceLayout> | undefined, fail: (message: string) => never): CompiledRules["forms"][string] {
  if (!layout) fail("form-layout.yaml has no layout for this form: run npm run form-layout on its PDF");
  const row = (key: string) => layout!.rows[key] ?? fail(`The form has no row ${key} (form-layout.yaml)`);
  /** A row's box, or `<row>@<n>`: the row's n-th box from the left (a second column, an amount carried in). */
  const box = (key: string): [number, number, number] => {
    const [name, column] = key.split("@") as [string, string | undefined];
    const [page, x, y] = row(name);
    if (column === undefined) return [page, x, y];
    const columns = layout!.columns?.[name] ?? fail(`Row ${name} has only one box (form-layout.yaml)`);
    return [page, columns[Number(column) - 1] ?? fail(`Row ${name} has ${columns.length} boxes, not ${column}`), y];
  };
  // Revenu Québec's forms and their French versions are listed for the person to copy by hand onto its blank form, which
  // asks for nothing of the kind: how a form is written in is for a form Taxi draws on, and for a listed US form, whose
  // entries are listed as its fill-in form takes them (by-hand.ts).
  if (form.capitals || form.ticks || form.negative || form.dates) {
    if (form.french) fail("A form with a French version has no print settings (capitals, ticks, negative, dates)");
    if (form.byHand && isRevenuQuebec(form)) fail("A form copied by hand has no print settings (capitals, ticks, negative, dates)");
  }
  if (form.sign !== undefined || form.separators !== undefined) {
    if (form.french) fail("A form with a French version has no amount style of its own (sign, separators)");
    if (form.byHand && isRevenuQuebec(form)) fail("A form copied by hand has no amount style of its own (sign, separators)");
    // Its amounts are unsigned, a negative one marked beside its line: a sign would be a second mark.
    if (form.sign !== undefined && form.negative === "marked") fail(`The form writes its amounts unsigned (negative: marked), so it sets no sign for them (sign: ${form.sign})`);
  }
  if (form.unavailable && form.byHand) fail("A form Taxi lists is never downloaded: it has no unavailable");
  if (form.printPages) {
    if (form.french) fail("A form with a French version prints every page: it has no printPages");
    if (form.byHand) fail("A form copied by hand is never printed: it has no printPages");
  }
  const ticks = placeTicks(form, layout!, fail);
  const words = (each: z.infer<typeof sourceByHandWords>) => (typeof each === "string" ? { en: each } : each);
  const placed: CompiledRules["forms"][string] = {
    title: form.title,
    url: form.url,
    sha256: layout!.sha256,
    pages: layout!.pages,
    applies: form.applies,
    ...(form.side === undefined ? {} : { side: form.side }),
    ...(form.wholeDollars ? { wholeDollars: true as const } : {}),
    ...(form.capitals ? { capitals: true as const } : {}),
    ...(form.ticks ? { ticks: form.ticks } : {}),
    ...(form.negative ? { negative: form.negative } : {}),
    ...(form.sign ? { sign: form.sign } : {}),
    ...(form.separators === undefined ? {} : { separators: form.separators }),
    ...(form.dates ? { dates: form.dates } : {}),
    ...(form.unavailable ? { unavailable: form.unavailable } : {}),
    ...(form.byHand === undefined
      ? {}
      : {
          byHand: {
            boxes: mapValues(form.byHand.boxes ?? {}, words),
            columns: mapValues(form.byHand.columns ?? {}, words),
            ...(form.byHand.notes ? { notes: form.byHand.notes } : {}),
          },
        }),
    fields: Object.entries(form.fields).map(([key, field]): CompiledRules["forms"][string]["fields"][number] => {
      const spec = typeof field === "string" ? { value: field } : field;
      if (("text" in spec || "write" in spec) && layout!.letters?.[key] && (layout!.text?.[key] || layout!.combs?.[key])) fail(`${key} is a text box and a comb for text too (form-layout.yaml)`);
      // In a comb for text, one character to a box, as many as it has: a fact never longer than them (FACT_LENGTHS) is
      // checked here, and any other text longer than them is left off when printed, for the worksheet to list.
      const letters = layout!.letters?.[key];
      if (letters && ("text" in spec || "write" in spec)) {
        const [page, x, y, cell, cells] = letters;
        const most = "text" in spec ? FACT_LENGTHS[spec.text] : spec.write.length;
        const what = "text" in spec ? spec.text : `"${spec.write}"`;
        if (most !== undefined && most > cells) fail(`${key} is a comb of ${cells} cells, and ${what} has up to ${most} characters: it needs a comb of ${most} cells or more`);
        const when = spec.when === undefined ? {} : { when: spec.when };
        return "text" in spec ? { key, kind: "text", page, x, y, value: spec.text, cell, cells, ...when } : { key, kind: "write", page, x, y, value: spec.write, cell, cells, ...when };
      }
      if ("text" in spec) {
        const place = layout!.text?.[key] ?? layout!.combs?.[key] ?? fail(`The form has no text box or date boxes ${key} (form-layout.yaml)`);
        const [page, x, y, size, cells] = place;
        // A comb with a number of cells takes only text that is never longer than them, one character per cell (the
        // first four letters of a last name, FACT_LENGTHS).
        if (cells !== undefined) {
          const most = FACT_LENGTHS[spec.text] ?? fail(`${key} is a comb of ${cells} cells, for a count's digits: text isn't written in it`);
          if (most > cells) fail(`${key} is a comb of ${cells} cells, and ${spec.text} has up to ${most} characters: it needs a comb of ${most} cells or more`);
        }
        return { key, kind: "text", page, x, y, value: spec.text, ...(key in (layout!.text ?? {}) ? { width: size } : { cell: size }), ...(spec.when === undefined ? {} : { when: spec.when }) };
      }
      if ("write" in spec) {
        const [page, x, y, width] = layout!.text?.[key] ?? fail(`The form has no text box ${key} (form-layout.yaml)`);
        return { key, kind: "write", page, x, y, value: spec.write, width, ...(spec.when === undefined ? {} : { when: spec.when }) };
      }
      if ("names" in spec) {
        const [page, x, y, width] = layout!.text?.[key] ?? fail(`The form has no text box ${key} (form-layout.yaml)`);
        return { key, kind: "names", page, x, y, value: spec.names, width, ...(spec.when === undefined ? {} : { when: spec.when }) };
      }
      if ("tick" in spec) return { key, kind: "tick", ...ticks.tick(key), value: spec.tick };
      const name = key.split("@")[0]!;
      if (layout!.printed?.includes(name)) fail(`Row ${key} already has an amount printed on the form`);
      // A count or an amount whose place is a comb (one-character cells, not a row) is written in its cells; an amount
      // may also be placed in cells measured one by one (New Jersey's), which are its place alone.
      const comb = !(key in layout!.rows) ? layout!.combs?.[key] : undefined;
      const cellsAt = layout!.digitCells?.[key];
      if (cellsAt && (key in layout!.rows || layout!.combs?.[key])) fail(`Row ${key} has cells measured one by one and another place too (form-layout.yaml)`);
      const [page, x, y] = comb ?? (cellsAt ? [cellsAt[0], cellsAt[2][0]!, cellsAt[1]] : box(key));
      if (cellsAt && "count" in spec) fail(`Row ${key}'s cells measured one by one are for an amount's dollars and cents: a count goes in a row or a comb`);
      if ("count" in spec) {
        // In a row of one-character boxes (FTB 3506's decimals), one digit per box, and never more digits than the
        // comb has cells (its MaxLen, when the layout measured one): the fill refuses a value that has more.
        const cells = comb?.[4];
        const digits = "digits" in spec ? spec.digits : undefined;
        if (cells !== undefined && digits !== undefined && digits > cells) fail(`Row ${key} is written with ${digits} digits, but its comb has ${cells} cells`);
        return {
          key,
          kind: "count",
          page,
          x,
          y,
          value: spec.count,
          ...(spec.when === undefined ? {} : { when: spec.when }),
          ...(digits ? { digits } : {}),
          ...(comb ? { cell: comb[3] } : {}),
          ...(cells === undefined ? {} : { cells }),
        };
      }
      // A box with no cents line (x is its right end) gets the amount with its decimal point.
      const plain = (layout!.plain ?? []).some((each) => each === key || each === name);
      const decimals = "decimals" in spec ? spec.decimals : undefined;
      const fixed = "fixed" in spec && spec.fixed === true;
      // An amount in a comb (Virginia's nine cells before a printed ".00", Ohio's boxes) has one digit per cell: whole
      // dollars, unsigned, and never more digits than its cells.
      if (comb) {
        const cells = comb[4] ?? fail(`Row ${key}'s comb has no number of cells, so its amount can't be placed in it`);
        if (!form.wholeDollars) fail(`Row ${key} is a comb of ${cells} cells: the form must be in whole dollars (wholeDollars)`);
        if (form.negative !== "marked") fail(`Row ${key} is a comb of ${cells} cells, so its amount is written unsigned: give the form negative: marked`);
        if (decimals !== undefined) fail(`Row ${key} is a comb of ${cells} cells, for whole dollars: a ratio with ${decimals} decimals goes in a plain box`);
      }
      // Cells measured one by one hold the digits of dollars and, when the form has them, of cents (New Jersey's: two),
      // unsigned, and nothing else: the form prints its commas and decimal point between them.
      const digitCells = cellsAt && { dollars: cellsAt[2], ...(cellsAt[3] ? { cents: cellsAt[3] } : {}) };
      if (digitCells) {
        const { cents } = digitCells;
        if (form.french) fail(`Row ${key} has cells measured one by one, which a form with a French version doesn't have`);
        if (cents && cents.length !== 2) fail(`Row ${key} has ${cents.length} cells for cents: a row of cells has two, or none for whole dollars`);
        if (!cents && !form.wholeDollars) fail(`Row ${key}'s cells have none for cents: the form must be in whole dollars (wholeDollars)`);
        if (cents && form.wholeDollars) fail(`Row ${key} has cells for cents, but the form is in whole dollars (wholeDollars), its cents printed on it`);
        // A negative amount is unsigned, marked in its line's box, or has its minus sign in the box before its first digit
        // (Georgia's "use the minus sign (-). Example -3456").
        if (form.negative !== "marked" && form.sign !== "minus") {
          fail(`Row ${key}'s cells hold digits only, so its amount is written unsigned or with a minus sign in the box before it: give the form negative: marked, or sign: minus`);
        }
        if (decimals !== undefined) fail(`Row ${key}'s cells hold dollars and cents: a ratio with ${decimals} decimals goes in a plain box`);
        const centres = [...digitCells.dollars, ...(cents ?? [])];
        if (centres.some((centre, index) => index > 0 && centre <= centres[index - 1]!)) fail(`Row ${key}'s cells aren't listed from left to right (form-layout.yaml)`);
      }
      if (fixed && decimals === undefined) fail(`Row ${key} is written with all its decimals (fixed), but has no decimals`);
      if (decimals !== undefined && !plain) fail(`Row ${key} has a cents line: a ratio with ${decimals} decimals goes in a plain box`);
      const negative = "negative" in spec && spec.negative ? ticks.negative(key, spec.negative, page) : undefined;
      return {
        key,
        kind: "amount",
        page,
        x,
        y,
        value: spec.value,
        ...(spec.when === undefined ? {} : { when: spec.when }),
        ...(spec.zero ? { zero: true } : {}),
        ...(plain ? { plain } : {}),
        ...(decimals === undefined ? {} : { decimals }),
        ...(fixed ? { fixed } : {}),
        ...(comb ? { cell: comb[3], cells: comb[4]! } : {}),
        ...(digitCells ? { digitCells } : {}),
        ...(negative ? { negative } : {}),
      };
    }),
    ...(form.dependants === undefined ? {} : { dependants: placeDependants(form.dependants, layout!, ticks, fail) }),
    ...(form.slips === undefined ? {} : { slips: placeSlips(form.slips, layout!, ticks, form.wholeDollars === true, fail) }),
    tables: (form.tables ?? []).map((table) => ({
      brackets: table.brackets,
      amount: table.amount,
      parts: table.parts.map((part) => {
        const [page, , amountY] = row(part.amount);
        const ys = [part.over, part.times, part.tax].map((key) => {
          const [onPage, , y] = row(key);
          if (onPage !== page) fail(`The rows of a table part are on one page: ${key} isn't`);
          return y;
        });
        const columns = layout!.columns?.[part.columns] ?? fail(`Row ${part.columns} has no preprinted columns (form-layout.yaml)`);
        return { page, columns, amount: amountY, over: ys[0]!, times: ys[1]!, tax: ys[2]!, rows: [part.amount, part.over, part.times, part.tax] as [string, string, string, string] };
      }),
    })),
  };
  return form.printPages ? { ...placed, printPages: pagesPrinted(form.printPages, layout!.pages, placed, fail) } : placed;
}

/**
 * A form's pages that don't always print (printPages), checked against its layout: each page one of the PDF's, named
 * once; nothing placed on a page it never prints; and at least one page that always prints, so the form is never left
 * out whole. Each group of pages printed when completed is in the PDF's order.
 */
function pagesPrinted(
  pages: NonNullable<z.infer<typeof sourceForm>["printPages"]>,
  count: number,
  placed: CompiledRules["forms"][string],
  fail: (message: string) => never,
): NonNullable<CompiledRules["forms"][string]["printPages"]> {
  const never = [...(pages.never ?? [])].sort((a, b) => a - b);
  const ifCompleted = (pages.ifCompleted ?? []).map((group) => (typeof group === "number" ? [group] : [...group].sort((a, b) => a - b)));
  const named = new Set<number>();
  for (const page of [...never, ...ifCompleted.flat()]) {
    if (page > count) fail(`printPages names page ${page}, but the form has ${count} pages`);
    if (named.has(page)) fail(`printPages names page ${page} twice`);
    named.add(page);
  }
  if (named.size === count) fail(`printPages leaves out every page of the form, or prints it only when completed: at least one page always prints`);
  // Everything a page holds, by where it is placed: a field and a negative amount's box, a table's fields and its
  // "more" box, and a bracket table's part.
  const places: [string, number][] = [
    ...placed.fields.flatMap((field): [string, number][] => [[`Row ${field.key}`, field.page], ...(field.negative ? [[`Row ${field.key}'s box for a negative amount`, field.negative.page] as [string, number]] : [])]),
    ...(placed.dependants?.fields ?? []).map((field): [string, number] => [`The table of dependants' ${field.key}`, field.page]),
    ...(placed.dependants?.more ? [["The table of dependants' box for more", placed.dependants.more[0]] as [string, number]] : []),
    ...(placed.slips?.fields ?? []).map((field): [string, number] => [`The table of slips' ${field.key}`, field.page]),
    ...placed.tables.flatMap((table) => table.parts.map((part): [string, number] => [`The bracket table of ${table.brackets}`, part.page])),
  ];
  for (const [what, page] of places) if (never.includes(page)) fail(`${what} is on page ${page}, which the form never prints (printPages)`);
  return { never, ifCompleted };
}

type CompiledField = CompiledRules["forms"][string]["fields"][number];

/**
 * A form's tick boxes as its settings place them: each one's centre, with its size on a form whose ticks are filled
 * ovals (refused when the layout didn't measure one), and the box or oval a negative amount is marked in: on a listed
 * form, with the box's name, which its list words as `byHand` does.
 */
function placeTicks(form: z.infer<typeof sourceForm>, layout: z.infer<typeof sourceLayout>, fail: (message: string) => never) {
  const at = (key: string) => layout.ticks?.[key] ?? fail(`The form has no tick box ${key} (form-layout.yaml)`);
  const tick = (key: string): Pick<CompiledField, "page" | "x" | "y" | "width" | "height"> => {
    const [page, x, y, width, height] = at(key);
    if (form.ticks !== "oval") return { page, x, y };
    if (width === undefined || height === undefined) fail(`Tick box ${key} has no size, so its oval can't be filled: measure the form with npm run form-layout`);
    return { page, x, y, width, height };
  };
  const negative = (key: string, mark: z.infer<typeof sourceNegativeMark>, line: number): NonNullable<CompiledField["negative"]> => {
    const place = "fill" in mark ? mark.fill : "minus" in mark ? mark.minus : mark.cross;
    if (form.negative !== "marked") fail(`Row ${key} marks a negative amount in ${place}, but the form writes its amounts with their sign: give the form negative: marked`);
    // Drawing an X for a loss waits for the Massachusetts Department of Revenue's answer: only a listed form has one.
    if ("cross" in mark && !form.byHand) fail(`Row ${key} marks a loss with an X in ${place}, which Taxi doesn't draw yet: only a form it lists (byHand) marks a loss so`);
    const [page, x, y, width, height] = at(place);
    // The box is beside its line: one on another page is the layout's mistake, not that line's box.
    if (page !== line) fail(`Row ${key} is on page ${line}, but its box for a negative amount, ${place}, is on page ${page}`);
    const box = form.byHand ? { box: place } : {};
    if ("minus" in mark) return { mark: "minus", page, x, y, ...box };
    if ("cross" in mark) return { mark: "cross", page, x, y, ...box };
    if (width === undefined || height === undefined) fail(`Row ${key}'s box for a negative amount, ${place}, has no size to fill: measure the form with npm run form-layout`);
    return { mark: "fill", page, x, y, width, height, ...box };
  };
  return { tick, negative };
}

/** A table of dependants placed: each field once per column, at `<name>@<column>`. */
function placeDependants(
  table: NonNullable<z.infer<typeof sourceForm>["dependants"]>,
  layout: z.infer<typeof sourceLayout>,
  ticks: ReturnType<typeof placeTicks>,
  fail: (message: string) => never,
): NonNullable<CompiledRules["forms"][string]["dependants"]> {
  const fields: NonNullable<CompiledRules["forms"][string]["dependants"]>["fields"] = [];
  for (let column = 1; column <= table.columns; column += 1) {
    for (const [name, field] of Object.entries(table.fields)) {
      const spec = typeof field === "string" ? { value: field } : field;
      const key = `${"place" in spec && spec.place ? spec.place : name}@${column}`;
      if ("text" in spec || "choice" in spec) {
        const letters = layout.letters?.[key];
        if ((layout.text?.[key] || layout.combs?.[key]) && letters) fail(`${key} is a text box and a comb for text too (form-layout.yaml)`);
        if (letters) {
          const [page, x, y, cell, cells] = letters;
          if ("text" in spec) fields.push({ key, column, kind: "text", page, x, y, value: spec.text, cell, cells });
          else fields.push({ key, column, kind: "choice", page, x, y, value: spec.choice, labels: spec.labels, cell, cells });
          continue;
        }
        const text = layout.text?.[key];
        const comb = layout.combs?.[key];
        const [page, x, y, size] = text ?? comb ?? fail(`The form has no text box or boxes ${key} (form-layout.yaml)`);
        if (!text && comb?.[4] !== undefined) fail(`${key} is a comb of ${comb[4]} cells, for a count's digits: text isn't written in it`);
        if ("text" in spec) fields.push({ key, column, kind: "text", page, x, y, value: spec.text, ...(text ? { width: size } : { cell: size }) });
        else fields.push({ key, column, kind: "choice", page, x, y, value: spec.choice, labels: spec.labels, width: size });
        continue;
      }
      if ("tick" in spec) {
        fields.push({ key, column, kind: "tick", ...ticks.tick(key), value: spec.tick, ...(spec.when === undefined ? {} : { when: spec.when }) });
        continue;
      }
      const [page, x, y] = layout.rows[key] ?? fail(`The form has no row ${key} (form-layout.yaml)`);
      if ("count" in spec) {
        fields.push({ key, column, kind: "count", page, x, y, value: spec.count, ...(spec.when === undefined ? {} : { when: spec.when }) });
        continue;
      }
      const plain = (layout.plain ?? []).includes(key);
      const zero = "zero" in spec && spec.zero === true;
      fields.push({ key, column, kind: "amount", page, x, y, value: spec.value, ...(spec.when === undefined ? {} : { when: spec.when }), ...(zero ? { zero } : {}), ...(plain ? { plain } : {}) });
    }
  }
  const moreAt = table.more === undefined ? undefined : ticks.tick(table.more);
  const more = moreAt && ([moreAt.page, moreAt.x, moreAt.y, ...(moreAt.width === undefined ? [] : [moreAt.width, moreAt.height!])] as [number, number, number] | [number, number, number, number, number]);
  // A statement's column gives a field of the table, worked out as in the table's first column: by that column's key.
  const statement = table.statement && {
    ...table.statement,
    columns: table.statement.columns.map(({ heading, field }) => {
      if (field === undefined) return { heading };
      const spec = table.fields[field] ?? fail(`The statement's column ${heading} gives ${field}, which isn't a field of the table`);
      if (typeof spec === "object" && "place" in spec && spec.place) fail(`The statement's column ${heading} gives ${field}, written in another field's place`);
      return { heading, field: `${field}@1` };
    }),
  };
  return {
    ...(table.when === undefined ? {} : { when: table.when }),
    which: table.which,
    ...(table.order === undefined ? {} : { order: table.order }),
    ...(table.start === undefined ? {} : { start: table.start }),
    columns: table.columns,
    ...(more ? { more } : {}),
    fields,
    ...(statement ? { statement } : {}),
  };
}

/** A table of slips placed: each field once per column, at `<name>@<column>`, in a text box or as an amount row. */
function placeSlips(
  table: NonNullable<z.infer<typeof sourceForm>["slips"]>,
  layout: z.infer<typeof sourceLayout>,
  ticks: ReturnType<typeof placeTicks>,
  wholeDollars: boolean,
  fail: (message: string) => never,
): NonNullable<CompiledRules["forms"][string]["slips"]> {
  const fields: NonNullable<CompiledRules["forms"][string]["slips"]>["fields"] = [];
  for (let column = 1; column <= table.columns; column += 1) {
    for (const [name, spec] of Object.entries(table.fields)) {
      const key = `${spec.place ?? name}@${column}`;
      const [box, ...orElse] = "box" in spec ? [spec.box].flat() : [];
      const source =
        box !== undefined ? { box, ...(orElse.length > 0 ? { orElse } : {}) } : "issuer" in spec ? { issuer: true as const } : "write" in spec ? { write: spec.write, with: spec.with } : {};
      const condition = !("if" in spec) || spec.if === undefined ? {} : { if: slipCondition(spec.if) };
      const types = spec.types === undefined ? {} : { types: spec.types };
      if ("tick" in spec) {
        fields.push({ key, column, kind: "tick", ...ticks.tick(key), ...condition, ...types });
        continue;
      }
      const text = layout.text?.[key];
      if (text) {
        const [page, x, y, width] = text;
        fields.push({ key, column, kind: "text", page, x, y, width, ...source, ...condition, ...types });
        continue;
      }
      // An amount in boxes measured one by one (Georgia's), its dollars' digits one to a box.
      const cellsAt = layout.digitCells?.[key];
      if (cellsAt) {
        if (cellsAt[3] || !wholeDollars) fail(`${key} has boxes measured one by one: a slip's amount goes in them in whole dollars, on a form in whole dollars (wholeDollars) with no boxes for cents`);
        if (cellsAt[2].some((centre, index) => index > 0 && centre <= cellsAt[2][index - 1]!)) fail(`Row ${key}'s cells aren't listed from left to right (form-layout.yaml)`);
        fields.push({ key, column, kind: "amount", page: cellsAt[0], x: cellsAt[2][0]!, y: cellsAt[1], ...source, ...condition, ...types, digitCells: { dollars: cellsAt[2] } });
        continue;
      }
      const [page, x, y] = layout.rows[key] ?? fail(`The form has no row or text box ${key} (form-layout.yaml)`);
      const plain = (layout.plain ?? []).includes(key);
      fields.push({ key, column, kind: "amount", page, x, y, ...source, ...condition, ...types, ...(plain ? { plain } : {}) });
    }
  }
  return {
    types: typeof table.type === "string" ? [table.type] : table.type,
    ...(table.which === undefined ? {} : { which: Array.isArray(table.which) ? table.which.map(slipCondition) : slipCondition(table.which) }),
    ...(table.spouse === undefined ? {} : { spouse: table.spouse }),
    columns: table.columns,
    fields,
  };
}

/** A slip table's condition as compiled: its box and codes, and `not` and its types only when it says so. */
const slipCondition = (condition: z.infer<typeof sourceSlipCondition>) => ({
  box: condition.box,
  is: condition.is,
  ...(condition.not ? { not: true as const } : {}),
  ...(condition.types ? { types: condition.types } : {}),
});

function parse<T>(schema: z.ZodType<T>, file: SourceFile): T {
  const parsed = schema.safeParse(file.data ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  throw new RuleError({ file: file.path, entry: issue.path.join(".") || undefined }, issue.message);
}

/** A number as written in YAML (`1471`, `"82400.50"`, `14.5%`) → exact decimal text. */
function toDecimalText(value: string | number, fail: (message: string) => never): string {
  const text = typeof value === "number" ? String(value) : value.trim();
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(text);
  if (percent) return percentToDecimal(percent[1]!);
  if (!/^-?\d+(\.\d+)?$/.test(text)) fail(`Not a number: ${JSON.stringify(value)}`);
  return Dec.from(text).toString();
}

function mapValues<T, U>(record: Record<string, T>, fn: (value: T, key: string) => U): Record<string, U> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, fn(value, key)]));
}

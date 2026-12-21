import { z } from "zod";
import { Dec } from "./decimal.ts";
import { RuleError } from "./errors.ts";
import { percentToDecimal } from "./formula.ts";
import { DEPENDANT_FACTS, HINT_KINDS, MODULES, PERSONAL_FACTS, loadRuleSet, type CompiledRules } from "./rules.ts";

// Compiles a year's rule files into the JSON the app imports. A year is a folder of YAML files: `year.yaml` names the
// country, the year, the filing unit and the year it extends; the other files hold entries (params, lines, questions,
// slips, result) in any split. A year that extends another lists only what changed: an entry replaces the one with
// the same id, and `null` removes it. `hints` are checks on a return (hints.yaml). `forms` are the official forms a
// return is printed on, row by row (forms.yaml), placed by `formLayout` (form-layout.yaml, measured from the forms'
// PDFs); `formsToAdd` are the forms a return can need that aren't printed. Forms and layouts don't extend: a year
// prints only the forms it lists itself, each placed by a layout of its own year, measured on that year's PDF (never an
// earlier year's address or SHA-256). The forms of the year it extends that it doesn't list are `formsNotOut`: this
// year's version isn't out, or isn't measured yet, and a return they apply to names them; `null` drops one its
// publisher no longer has. The compiler checks everything the engine relies on, so a broken rule file fails the build
// instead of a return.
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
const SECTIONS = ["params", "lines", "questions", "slips", "hints", "forms", "formLayout", "formsToAdd"] as const;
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
  type: z.enum(["money", "percent", "count", "boolean", "choice"]),
  ask: z.string().min(1),
  module: z.enum(MODULES).optional(),
  help: z.string().min(1).optional(),
  slip: z.string().min(1).optional(),
  receipts: z.string().min(1).optional(),
  suggest: z.string().min(1).optional(),
  default: z.union([sourceNumber, z.boolean()]).optional(),
  decision: z.boolean().optional(),
  /** A decision the app makes by working the year out with each option: see Question.best in rules.ts. */
  best: z.boolean().optional(),
  /** Asked about each dependant (read as dependant.answer.<id>), not about an adult. */
  dependant: z.boolean().optional(),
  parent: z.string().min(1).optional(),
  askedWhen: z
    .union([z.strictObject({ question: z.string().min(1), options: z.array(z.string().min(1)).min(1) }), z.strictObject({ line: z.string().min(1) })])
    .optional(),
  note: z.string().min(1).optional(),
  optionLabels: z.record(z.string(), z.string().min(1)).optional(),
  options: z.array(z.string()).optional(),
  max: z.number().int().min(1).optional(),
});
const sourceSlip = z.strictObject({
  title: z.string().min(1),
  about: z.string().min(1),
  boxes: z.record(z.string(), z.string()),
  informational: z.array(sourceNumber).optional(),
  counts: z.array(sourceNumber).optional(),
  /** Boxes that hold a code from the list (a 1099-R's box 7), each read only by sumWhere, sumRoundedWhere and countWhere. */
  codes: z.record(z.string(), z.array(sourceNumber)).optional(),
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
});

const sourceFormula = z.string().min(1);
/**
 * A form's field, by its row (or line code, or named place): an amount (a formula, or `value` with `when` and `zero`),
 * a whole number (`count`, with `digits` for the digits of a decimal written with their zeros, such as 075 of 0.075),
 * a tick (`tick`, a yes/no formula), a personal fact as text (`text`), or the form's own words (`write`, such as the
 * country a column of Form 1116 is for), when `when` is yes.
 */
const sourceField = z.union([
  sourceFormula,
  /**
   * `decimals`: a ratio rounded to that many decimals in a plain box, written as worked out (Form 1116's lines 3f and
   * 19); with `fixed`, written with all of them, zeros included (IT-270's line 5: 1.0000).
   */
  z.strictObject({
    value: sourceFormula,
    when: sourceFormula.optional(),
    zero: z.boolean().optional(),
    decimals: z.number().int().min(3).max(6).optional(),
    fixed: z.literal(true).optional(),
  }),
  z.strictObject({ count: sourceFormula, when: sourceFormula.optional(), digits: z.number().int().min(1).optional() }),
  z.strictObject({ tick: sourceFormula }),
  z.strictObject({ text: z.enum(PERSONAL_FACTS), when: sourceFormula.optional() }),
  z.strictObject({ write: z.string().min(1), when: sourceFormula.optional() }),
]);
/**
 * A field of a form's table of dependants, by its place's name (each column's place is `<name>@<column>`, or
 * `<place>@<column>` for a second field written in the same place under another condition): an amount or `count` or
 * `tick` worked out for the dependant, one of the dependant's facts as `text`, or their answer to a choice question in
 * the form's words (`choice` and `labels`). `when` is about the return.
 */
const dependantFieldExtras = { when: sourceFormula.optional(), place: z.string().min(1).optional() };
const sourceDependantField = z.union([
  sourceFormula,
  z.strictObject({ value: sourceFormula, ...dependantFieldExtras }),
  z.strictObject({ count: sourceFormula, ...dependantFieldExtras }),
  z.strictObject({ tick: sourceFormula, ...dependantFieldExtras }),
  z.strictObject({ text: z.enum(DEPENDANT_FACTS) }),
  z.strictObject({ choice: z.string().min(1), labels: z.record(z.string(), z.string().min(1)) }),
]);
/**
 * A field of a form's table of slips (Form IT-2's W-2 records), by its place's name (each column's place is
 * `<name>@<column>`): one of the slip's boxes (`box`: its amount, or its code written as text) or its issuer's name
 * (`issuer`), written when the slip's box `if.box` holds one of `if.is` (with `not`, none of them).
 */
const sourceSlipCondition = z.strictObject({ box: z.string().min(1), is: z.array(z.string().min(1)).min(1), not: z.literal(true).optional() });
const sourceSlipField = z.union([
  z.strictObject({ box: z.string().min(1), if: sourceSlipCondition.optional() }),
  z.strictObject({ issuer: z.literal(true), if: sourceSlipCondition.optional() }),
]);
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
  fields: z.record(z.string(), sourceField),
  /** The form's table of dependants: who is in it, how many columns it has, its "more" tick, and each column's fields. */
  dependants: z
    .strictObject({
      when: z.string().min(1).optional(),
      which: z.string().min(1),
      columns: z.number().int().min(1),
      more: z.string().optional(),
      fields: z.record(z.string(), sourceDependantField),
    })
    .optional(),
  /**
   * The form's table of slips: the return's slips of one type or of several (the person's, and the spouse's too when
   * `spouse` is yes), those whose box `which.box` holds one of `which.is` when it says so, one per column, as many as
   * the form has columns; the others are named on the worksheet.
   */
  slips: z
    .strictObject({
      type: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
      which: sourceSlipCondition.optional(),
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
  combs: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.number(), z.number()])).optional(),
  ticks: z.record(z.string(), z.tuple([z.number().int().min(1), z.number(), z.number()])).optional(),
});

const sourceFormToAdd = z.strictObject({ form: z.string().min(1), why: z.string().min(1), applies: z.string().min(1) });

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
  forms: z.record(z.string(), sourceForm.nullable()).optional(),
  formLayout: z.record(z.string(), sourceLayout.nullable()).optional(),
  formsToAdd: z.record(z.string(), sourceFormToAdd.nullable()).optional(),
});

/** Compiles a chain of years, oldest first; the last is the year compiled. `hash` makes the version from the content. */
export function compileRules(chain: SourceYear[], hash: (text: string) => string): CompiledRules {
  if (chain.length === 0) throw new Error("No rule folder to compile");
  const merged: Record<Section, Record<string, unknown>> = { params: {}, lines: {}, questions: {}, slips: {}, hints: {}, forms: {}, formLayout: {}, formsToAdd: {} };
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

  chain.forEach((year, index) => {
    const manifestFile = year.files.find((file) => file.path.endsWith(`/${MANIFEST}`));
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
    for (const file of year.files) {
      if (file === manifestFile) continue;
      const entries = parse(entriesSchema, file);
      for (const section of SECTIONS) {
        for (const [id, entry] of Object.entries(entries[section] ?? {})) {
          const key = `${section}.${id}`;
          const other = seen.get(key);
          if (other) throw new RuleError({ file: file.path, entry: key }, `Also in ${other}; a year defines each entry once`);
          seen.set(key, file.path);
          if (entry === null) {
            if (section === "formLayout") throw new RuleError({ file: file.path, entry: key }, "A year inherits no form layout, so it has none to remove");
            if (!(id in merged[section])) throw new RuleError({ file: file.path, entry: key }, "Removes an entry that no earlier year has");
            delete merged[section][id];
            origin.delete(key);
          } else {
            merged[section][id] = entry;
            origin.set(key, file.path);
            if (section === "forms") own.add(id);
          }
        }
      }
    }
  });

  const where = (entry: string) => origin.get(entry) ?? `${chain.at(-1)!.dir}/${MANIFEST}`;
  const decimal = (entry: string, value: string | number) => toDecimalText(value, (message) => {
    throw new RuleError({ file: where(entry), entry }, message);
  });

  // The forms this year prints, each on its own year's PDF; the others the year before printed aren't out yet.
  const allForms = Object.entries(merged.forms as Record<string, z.infer<typeof sourceForm>>);
  const printed = allForms.filter(([id]) => own.has(id));
  const notOut = allForms.filter(([id]) => !own.has(id));
  for (const [id, form] of printed) {
    for (const url of [form.url, ...(form.french ? [form.french.url] : [])]) {
      const earlier = earlierUrls.get(url);
      if (earlier !== undefined) throw new RuleError({ file: where(`forms.${id}`), entry: `forms.${id}` }, `${url} is the ${earlier} form's address: a year prints only on its own year's PDF`);
    }
  }
  for (const [id, layout] of Object.entries(merged.formLayout as Record<string, z.infer<typeof sourceLayout>>)) {
    const earlier = earlierPdfs.get(layout.sha256);
    if (earlier !== undefined) {
      throw new RuleError({ file: where(`formLayout.${id}`), entry: `formLayout.${id}` }, `Measured on the ${earlier} PDF (the same SHA-256): measure this year's form with npm run form-layout`);
    }
  }
  for (const [id] of notOut) origin.set(`formsNotOut.${id}`, origin.get(`forms.${id}`)!);

  const content: Omit<CompiledRules, "version"> = {
    country: manifest!.country,
    year: manifest!.year,
    filingUnit: manifest!.filingUnit,
    result: result ?? [],
    resultWhen: resultWhen ?? {},
    params: mapValues(merged.params as Record<string, z.infer<typeof sourceParam>>, (param, id) => ({
      label: param.label,
      value: Array.isArray(param.value)
        ? param.value.map((row) => ({
            upTo: row.upTo === undefined ? null : decimal(`params.${id}`, row.upTo),
            rate: decimal(`params.${id}`, row.rate),
            ...(row.base === undefined ? {} : { base: decimal(`params.${id}`, row.base) }),
          }))
        : decimal(`params.${id}`, param.value),
      source: param.source,
    })),
    lines: merged.lines as CompiledRules["lines"],
    questions: mapValues(merged.questions as Record<string, z.infer<typeof sourceQuestion>>, (question, id) => {
      const { default: fallback, ...rest } = question;
      if (fallback === undefined) return rest;
      return { ...rest, default: typeof fallback === "boolean" || question.type === "choice" ? fallback : decimal(`questions.${id}`, fallback) };
    }) as CompiledRules["questions"],
    slips: mapValues(merged.slips as Record<string, z.infer<typeof sourceSlip>>, (slip) => ({
      ...slip,
      informational: (slip.informational ?? []).map(String),
      counts: (slip.counts ?? []).map(String),
      codes: Object.fromEntries(Object.entries(slip.codes ?? {}).map(([box, codes]) => [box, codes.map(String)])),
      receipt: slip.receipt ?? false,
      printedYears: slip.printedYears ?? [0],
    })),
    hints: merged.hints as CompiledRules["hints"],
    forms: mapValues(Object.fromEntries(printed), (form, id) => {
      const layouts = merged.formLayout as Record<string, z.infer<typeof sourceLayout>>;
      const fail = (message: string): never => {
        throw new RuleError({ file: where(`forms.${id}`), entry: `forms.${id}` }, message);
      };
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
          places: french.fields.map(({ page, x, y, plain, width, cell }) => ({ page, x, y, ...(plain ? { plain } : {}), ...(width === undefined ? {} : { width }), ...(cell === undefined ? {} : { cell }) })),
          tables: french.tables.map((table) => table.parts),
        },
      };
    }),
    formsToAdd: Object.entries(merged.formsToAdd as Record<string, z.infer<typeof sourceFormToAdd>>).map(([id, each]) => ({ id, ...each })),
    ...(notOut.length === 0 ? {} : { formsNotOut: notOut.map(([id, form]) => ({ id, title: form.title, site: new URL(form.url).hostname, applies: form.applies })) }),
    ...(outcome === undefined ? {} : { outcome }),
    balances: balances ?? [],
    ...(residency === undefined ? {} : { residency }),
    ...(reading === undefined ? {} : { reading }),
  };
  const compiled: CompiledRules = { ...content, version: hash(JSON.stringify(content)) };
  // Loading runs every check the engine relies on: formulas parse, names exist, types agree, no cycles.
  loadRuleSet(compiled, where);
  return compiled;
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
  return {
    title: form.title,
    url: form.url,
    sha256: layout!.sha256,
    pages: layout!.pages,
    applies: form.applies,
    ...(form.side === undefined ? {} : { side: form.side }),
    ...(form.wholeDollars ? { wholeDollars: true as const } : {}),
    fields: Object.entries(form.fields).map(([key, field]): CompiledRules["forms"][string]["fields"][number] => {
      const spec = typeof field === "string" ? { value: field } : field;
      if ("text" in spec) {
        const place = layout!.text?.[key] ?? layout!.combs?.[key] ?? fail(`The form has no text box or date boxes ${key} (form-layout.yaml)`);
        const [page, x, y, size] = place;
        return { key, kind: "text", page, x, y, value: spec.text, ...(key in (layout!.text ?? {}) ? { width: size } : { cell: size }), ...(spec.when === undefined ? {} : { when: spec.when }) };
      }
      if ("write" in spec) {
        const [page, x, y, width] = layout!.text?.[key] ?? fail(`The form has no text box ${key} (form-layout.yaml)`);
        return { key, kind: "write", page, x, y, value: spec.write, width, ...(spec.when === undefined ? {} : { when: spec.when }) };
      }
      if ("tick" in spec) {
        const [page, x, y] = layout!.ticks?.[key] ?? fail(`The form has no tick box ${key} (form-layout.yaml)`);
        return { key, kind: "tick", page, x, y, value: spec.tick };
      }
      const name = key.split("@")[0]!;
      if (layout!.printed?.includes(name)) fail(`Row ${key} already has an amount printed on the form`);
      const comb = "count" in spec && !(key in layout!.rows) ? layout!.combs?.[key] : undefined;
      const [page, x, y] = comb ?? box(key);
      if ("count" in spec) {
        // In a row of one-character boxes (FTB 3506's decimals), one digit per box.
        return {
          key,
          kind: "count",
          page,
          x,
          y,
          value: spec.count,
          ...(spec.when === undefined ? {} : { when: spec.when }),
          ...("digits" in spec && spec.digits ? { digits: spec.digits } : {}),
          ...(comb ? { cell: comb[3] } : {}),
        };
      }
      // A box with no cents line (x is its right end) gets the amount with its decimal point.
      const plain = (layout!.plain ?? []).some((each) => each === key || each === name);
      const decimals = "decimals" in spec ? spec.decimals : undefined;
      const fixed = "fixed" in spec && spec.fixed === true;
      if (fixed && decimals === undefined) fail(`Row ${key} is written with all its decimals (fixed), but has no decimals`);
      if (decimals !== undefined && !plain) fail(`Row ${key} has a cents line: a ratio with ${decimals} decimals goes in a plain box`);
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
      };
    }),
    ...(form.dependants === undefined ? {} : { dependants: placeDependants(form.dependants, layout!, fail) }),
    ...(form.slips === undefined ? {} : { slips: placeSlips(form.slips, layout!, fail) }),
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
}

/** A table of dependants placed: each field once per column, at `<name>@<column>`. */
function placeDependants(
  table: NonNullable<z.infer<typeof sourceForm>["dependants"]>,
  layout: z.infer<typeof sourceLayout>,
  fail: (message: string) => never,
): NonNullable<CompiledRules["forms"][string]["dependants"]> {
  const fields: NonNullable<CompiledRules["forms"][string]["dependants"]>["fields"] = [];
  for (let column = 1; column <= table.columns; column += 1) {
    for (const [name, field] of Object.entries(table.fields)) {
      const spec = typeof field === "string" ? { value: field } : field;
      const key = `${"place" in spec && spec.place ? spec.place : name}@${column}`;
      if ("text" in spec || "choice" in spec) {
        const text = layout.text?.[key];
        const comb = layout.combs?.[key];
        const [page, x, y, size] = text ?? comb ?? fail(`The form has no text box or boxes ${key} (form-layout.yaml)`);
        if ("text" in spec) fields.push({ key, column, kind: "text", page, x, y, value: spec.text, ...(text ? { width: size } : { cell: size }) });
        else fields.push({ key, column, kind: "choice", page, x, y, value: spec.choice, labels: spec.labels, width: size });
        continue;
      }
      if ("tick" in spec) {
        const [page, x, y] = layout.ticks?.[key] ?? fail(`The form has no tick box ${key} (form-layout.yaml)`);
        fields.push({ key, column, kind: "tick", page, x, y, value: spec.tick, ...(spec.when === undefined ? {} : { when: spec.when }) });
        continue;
      }
      const [page, x, y] = layout.rows[key] ?? fail(`The form has no row ${key} (form-layout.yaml)`);
      if ("count" in spec) {
        fields.push({ key, column, kind: "count", page, x, y, value: spec.count, ...(spec.when === undefined ? {} : { when: spec.when }) });
        continue;
      }
      const plain = (layout.plain ?? []).includes(key);
      fields.push({ key, column, kind: "amount", page, x, y, value: spec.value, ...(spec.when === undefined ? {} : { when: spec.when }), ...(plain ? { plain } : {}) });
    }
  }
  const more = table.more === undefined ? undefined : (layout.ticks?.[table.more] ?? fail(`The form has no tick box ${table.more} (form-layout.yaml)`));
  return { ...(table.when === undefined ? {} : { when: table.when }), which: table.which, columns: table.columns, ...(more ? { more } : {}), fields };
}

/** A table of slips placed: each field once per column, at `<name>@<column>`, in a text box or as an amount row. */
function placeSlips(
  table: NonNullable<z.infer<typeof sourceForm>["slips"]>,
  layout: z.infer<typeof sourceLayout>,
  fail: (message: string) => never,
): NonNullable<CompiledRules["forms"][string]["slips"]> {
  const fields: NonNullable<CompiledRules["forms"][string]["slips"]>["fields"] = [];
  for (let column = 1; column <= table.columns; column += 1) {
    for (const [name, spec] of Object.entries(table.fields)) {
      const key = `${name}@${column}`;
      const source = "box" in spec ? { box: spec.box } : { issuer: true as const };
      const condition = spec.if === undefined ? {} : { if: { box: spec.if.box, is: spec.if.is, ...(spec.if.not ? { not: true as const } : {}) } };
      const text = layout.text?.[key];
      if (text) {
        const [page, x, y, width] = text;
        fields.push({ key, column, kind: "text", page, x, y, width, ...source, ...condition });
        continue;
      }
      const [page, x, y] = layout.rows[key] ?? fail(`The form has no row or text box ${key} (form-layout.yaml)`);
      const plain = (layout.plain ?? []).includes(key);
      fields.push({ key, column, kind: "amount", page, x, y, ...source, ...condition, ...(plain ? { plain } : {}) });
    }
  }
  return {
    types: typeof table.type === "string" ? [table.type] : table.type,
    ...(table.which === undefined ? {} : { which: { box: table.which.box, is: table.which.is, ...(table.which.not ? { not: true as const } : {}) } }),
    ...(table.spouse === undefined ? {} : { spouse: table.spouse }),
    columns: table.columns,
    fields,
  };
}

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

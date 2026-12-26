import { parseFormula, references, type Formula } from "../../src/app/shared/engine/formula.ts";
import type { CompiledRules, RuleSet } from "../../src/app/shared/engine/rules.ts";

// Every text a person reads in a rule set, but the forms' (forms don't extend: each year prints its own), by where it
// is: `lines.T1.23500.source`, `lines.T1.25000.reason1` (a formula's first unsupported() reason), `params.ageAmountMax.label`.
// A compiled rule set gives each text as the rule files write it, with {year}, {year-<n>} and {param.<id>} in it; a
// loaded one as a return shows it (loadRuleSet writes them in), at the same places.

/** A text a person reads, at its place, with the params its entry works with. */
export interface RuleText {
  where: string;
  text: string;
  /** The params its entry works with: a param's own, or every param its formulas read, through the lines they read. */
  params: Set<string>;
  /** The params its entry reads itself: a param's own, or the params its formulas name. */
  own: Set<string>;
}

/** A rule set's texts and formulas in one shape, compiled or loaded. */
interface Shape {
  params: [string, { label: string; source: string }][];
  lines: [string, { label: string; source?: string; formula: Formula }][];
  questions: [string, { ask: string; help?: string; note?: string; optionLabels?: Record<string, string> }][];
  slips: [string, { title: string; about: string; name?: string; boxes: Record<string, string> }][];
  hints: [string, { title: string; text: string; amountLabel?: string; effectLabel?: string; formulas: Formula[] }][];
  states: [string, { name: string; form: string; partYearForm: string; finish: string; mail: string; toDo: { alone: string; joint: string }; notes?: { line: string; text: string }[] }][];
  formsToAdd: { id: string; form: string; why: string; more?: { text: string }[] }[];
  notes: { id: string; text: string }[];
  otherStates: [string, { also?: string; source: string; alsoFor?: Record<string, string> }][];
  residency?: string;
  reading?: { documents: string; notes: string[] };
}

/** The unsupported() reasons of a formula. */
export function reasons(formula: Formula): string[] {
  switch (formula.kind) {
    case "call": {
      const reason = formula.args[0];
      return [...(formula.name === "unsupported" && reason?.kind === "string" ? [reason.value] : []), ...formula.args.flatMap(reasons)];
    }
    case "unary":
      return reasons(formula.operand);
    case "binary":
      return [...reasons(formula.left), ...reasons(formula.right)];
    default:
      return [];
  }
}

function fromCompiled(rules: CompiledRules): Shape {
  return {
    params: Object.entries(rules.params),
    lines: Object.entries(rules.lines).map(([id, line]) => [id, { ...line, formula: parseFormula(line.formula) }]),
    questions: Object.entries(rules.questions),
    slips: Object.entries(rules.slips),
    hints: Object.entries(rules.hints).map(([id, hint]) => [
      id,
      { ...hint, formulas: [hint.when, ...Object.values(hint.change ?? {}), ...(hint.amount === undefined ? [] : [hint.amount])].map((formula) => parseFormula(formula)) },
    ]),
    states: Object.entries(rules.states ?? {}),
    formsToAdd: rules.formsToAdd,
    notes: rules.notes ?? [],
    otherStates: Object.entries(rules.otherStates ?? {}),
    residency: rules.residency,
    reading: rules.reading,
  };
}

function fromLoaded(rules: RuleSet): Shape {
  return {
    params: [...rules.params],
    lines: [...rules.lines],
    questions: [...rules.questions],
    slips: [...rules.slips],
    hints: [...rules.hints].map(([id, hint]) => [
      id,
      { ...hint, amountLabel: hint.amount?.label, formulas: [hint.when, ...hint.change.map((change) => change.formula), ...(hint.amount === undefined ? [] : [hint.amount.formula])] },
    ]),
    states: rules.states.map((state) => [state.code, state]),
    formsToAdd: rules.formsToAdd,
    notes: rules.notes,
    otherStates: [...rules.otherStates],
    residency: rules.residency,
    reading: rules.reading,
  };
}

function textsOf(shape: Shape): RuleText[] {
  const lineFormulas = new Map(shape.lines.map(([id, line]) => [id, line.formula]));
  const lineParams = new Map<string, Set<string>>();
  /** The params formulas name, and the params they read through the lines they read too. */
  const paramsOf = (formulas: Formula[]) => {
    const own = new Set<string>();
    const params = new Set<string>();
    for (const ref of formulas.flatMap(references)) {
      const path = ref.path[0] === "spouse" ? ref.path.slice(1) : ref.path;
      if (path[0] === "param") {
        own.add(path[1]!);
        params.add(path[1]!);
      }
      if (path[0] === "line") for (const param of throughLine(path.slice(1).join("."))) params.add(param);
    }
    return { own, params };
  };
  const throughLine = (id: string): Set<string> => {
    let params = lineParams.get(id);
    if (params) return params;
    lineParams.set(id, new Set());
    const formula = lineFormulas.get(id);
    params = formula ? paramsOf([formula]).params : new Set();
    lineParams.set(id, params);
    return params;
  };
  const texts: RuleText[] = [];
  const add = (where: string, uses: Omit<RuleText, "where" | "text">, values: Record<string, string | undefined>) => {
    for (const [field, text] of Object.entries(values)) if (text !== undefined) texts.push({ where: `${where}.${field}`, text, ...uses });
  };
  const none = { own: new Set<string>(), params: new Set<string>() };
  /** The texts of an entry with formulas, and the unsupported() reasons in them, with the params they work with. */
  const withFormulas = (where: string, formulas: Formula[], values: Record<string, string | undefined>) => {
    const uses = paramsOf(formulas);
    add(where, uses, values);
    add(where, uses, Object.fromEntries(formulas.flatMap(reasons).map((reason, n) => [`reason${n + 1}`, reason])));
  };
  for (const [id, param] of shape.params) add(`params.${id}`, { own: new Set([id]), params: new Set([id]) }, { label: param.label, source: param.source });
  for (const [id, line] of shape.lines) withFormulas(`lines.${id}`, [line.formula], { label: line.label, source: line.source });
  for (const [id, question] of shape.questions) {
    add(`questions.${id}`, none, { ask: question.ask, help: question.help, note: question.note });
    add(`questions.${id}.optionLabels`, none, question.optionLabels ?? {});
  }
  for (const [id, slip] of shape.slips) {
    add(`slips.${id}`, none, { title: slip.title, about: slip.about, name: slip.name });
    add(`slips.${id}.boxes`, none, slip.boxes);
  }
  for (const [id, hint] of shape.hints) withFormulas(`hints.${id}`, hint.formulas, { title: hint.title, text: hint.text, amountLabel: hint.amountLabel, effectLabel: hint.effectLabel });
  for (const [code, state] of shape.states) {
    const { name, form, partYearForm, finish, mail } = state;
    add(`states.${code}`, none, { name, form, partYearForm, finish, mail, toDoAlone: state.toDo.alone, toDoJoint: state.toDo.joint });
    add(`states.${code}.notes`, none, Object.fromEntries((state.notes ?? []).map((note) => [note.line, note.text])));
  }
  for (const form of shape.formsToAdd) {
    add(`formsToAdd.${form.id}`, none, { form: form.form, why: form.why });
    add(`formsToAdd.${form.id}.more`, none, Object.fromEntries((form.more ?? []).map((more, n) => [n + 1, more.text])));
  }
  for (const note of shape.notes) add(`notes.${note.id}`, none, { text: note.text });
  for (const [code, state] of shape.otherStates) {
    add(`otherStates.${code}`, none, { also: state.also, source: state.source });
    add(`otherStates.${code}.alsoFor`, none, state.alsoFor ?? {});
  }
  add("reading", none, { documents: shape.reading?.documents, residency: shape.residency });
  add("reading.notes", none, Object.fromEntries((shape.reading?.notes ?? []).map((note, n) => [n + 1, note])));
  return texts;
}

/** Every text of a compiled rule set, as the rule files write it. */
export const compiledTexts = (rules: CompiledRules): RuleText[] => textsOf(fromCompiled(rules));

/** Every text of a loaded rule set, as a return of its year shows it, by where it is. */
export const loadedTexts = (rules: RuleSet): Map<string, string> => new Map(textsOf(fromLoaded(rules)).map((text) => [text.where, text.text]));

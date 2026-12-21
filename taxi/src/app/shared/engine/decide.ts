import { Dec } from "./decimal.ts";
import { Evaluation, type EngineInput } from "./evaluate.ts";
import type { Question, RuleSet } from "./rules.ts";

// The choices the app makes for the year by working it out each way (`best` decisions): for a married couple on a US
// return filing separately, both itemizing or both taking the standard deduction, federally and on California's and New
// York's returns. Each option of each decision the year's outcome reads is tried, and the year keeps the one whose
// returns come out best together. When no option does better, or the outcome can't be worked out yet, the decision keeps its
// default. A best decision is never answered: an answer given to one is set aside.

/** The year evaluated with the app's best decisions made: its `input` holds them as answers. */
export function decide(rules: RuleSet, input: EngineInput): Evaluation {
  const choices = [...rules.questions.values()].filter((question) => question.best);
  if (choices.length === 0 || rules.outcome === undefined) return new Evaluation(rules, input);
  const base = new Evaluation(rules, withoutAnswers(input, choices));
  const before = combinedOutcome(rules, base);
  if (before === null) return base;
  // Each decision the outcome reads, and whose answer it is: a couple's decision is the same on both returns.
  const reached = new Map<string, Set<string>>();
  for (const person of base.input.people) {
    for (const read of outcomeLines(rules).flatMap((id) => base.answersRead(person.id, id))) {
      if (!choices.some((choice) => choice.id === read.question)) continue;
      if (!reached.has(read.question)) reached.set(read.question, new Set());
      reached.get(read.question)!.add(read.personId);
    }
  }
  if (reached.size === 0) return base;
  let best = { evaluation: base, outcome: before };
  for (const combination of combinations([...reached.keys()].map((id) => otherOptions(rules.questions.get(id)!).map((value) => ({ id, value }))))) {
    const answers = Object.fromEntries(Object.entries(base.input.answers).map(([personId, given]) => [personId, { ...given }]));
    for (const { id, value } of combination) for (const personId of reached.get(id)!) (answers[personId] ??= {})[id] = value;
    const candidate = new Evaluation(rules, { ...base.input, answers });
    const outcome = combinedOutcome(rules, candidate);
    if (outcome !== null && outcome.gt(best.outcome)) best = { evaluation: candidate, outcome };
  }
  return best.evaluation;
}

/**
 * The year's outcome: the rules' outcome line, and each state's own outcome line (its refund less the amount owed, for a
 * state the year's line doesn't count), added up over every return; null when a return's can't be worked out.
 */
export function combinedOutcome(rules: RuleSet, evaluation: Evaluation): Dec | null {
  if (rules.outcome === undefined) return null;
  let total = Dec.ZERO;
  for (const person of evaluation.input.people) {
    for (const id of outcomeLines(rules)) {
      const { value } = evaluation.line(person.id, id);
      if (value === null) return null;
      total = total.add(value);
    }
  }
  return total;
}

/** The lines the outcome adds: the year's, then each state's own. */
function outcomeLines(rules: RuleSet): string[] {
  return [...(rules.outcome === undefined ? [] : [rules.outcome]), ...rules.states.flatMap((state) => (state.outcome === undefined ? [] : [state.outcome]))];
}

/** A decision's options other than its default: yes and no, or a choice's options. */
function otherOptions(question: Question): (string | boolean)[] {
  const options: (string | boolean)[] = question.type === "boolean" ? [true, false] : (question.options ?? []);
  return options.filter((option) => option !== question.default);
}

/** Every way to pick one item from each list. */
function combinations<T>(lists: T[][]): T[][] {
  return lists.reduce<T[][]>((all, list) => all.flatMap((picked) => list.map((item) => [...picked, item])), [[]]);
}

function withoutAnswers(input: EngineInput, questions: Question[]): EngineInput {
  const ids = new Set(questions.map((question) => question.id));
  const answers = Object.fromEntries(
    Object.entries(input.answers).map(([personId, given]) => [personId, Object.fromEntries(Object.entries(given).filter(([id]) => !ids.has(id)))]),
  );
  return { ...input, answers };
}

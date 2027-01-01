import { Dec } from "./decimal.ts";
import { Evaluation, type EngineInput } from "./evaluate.ts";
import type { Question, RuleSet } from "./rules.ts";

// The choices the app makes for the year by working it out each way (`best` decisions): for a married couple on a US
// return filing separately, both itemizing or both taking the standard deduction, federally and on California's and New
// York's returns (federally, with one of them a head of household under 7703(b), whether that one itemizes: SUG-10891);
// Minnesota's 529 credit or subtraction, each person's own (best: each). Each option of each decision
// the year's outcome reads is tried, and the year keeps the one whose returns come out best together. When no option
// does better, or the outcome can't be worked out yet, the decision keeps its default. A best decision is never
// answered: an answer given to one is set aside. The options are compared with each question that has a `whatIf` and no
// answer counted as its `counts` answer (whatIfInput), so a choice never rests on an answer nobody gave; the year
// returned holds only the answers given and the decisions made.

/** The year evaluated with the app's best decisions made: its `input` holds them as answers. */
export function decide(rules: RuleSet, input: EngineInput): Evaluation {
  const choices = [...rules.questions.values()].filter((question) => question.best);
  if (choices.length === 0 || rules.outcome === undefined) return new Evaluation(rules, input);
  const given = withoutAnswers(input, choices);
  const base = new Evaluation(rules, given);
  const counted = whatIfInput(rules, given);
  const compared = counted === given ? base : new Evaluation(rules, counted);
  const before = combinedOutcome(rules, compared);
  if (before === null) return base;
  // Each decision the outcome reads, and whose answer it is: a couple's decision is the same on both returns.
  const reached = new Map<string, Set<string>>();
  for (const person of compared.input.people) {
    for (const read of (outcomeLines(rules, compared, person.id) ?? []).flatMap((id) => compared.answersRead(person.id, id))) {
      if (!choices.some((choice) => choice.id === read.question)) continue;
      if (!reached.has(read.question)) reached.set(read.question, new Set());
      reached.get(read.question)!.add(read.personId);
    }
  }
  if (reached.size === 0) return base;
  // A couple's decision is made once for both; one each person makes on their own return (best: each) once for each.
  const made = [...reached].flatMap(([id, people]) => (rules.questions.get(id)!.best === "each" ? [...people].map((personId) => ({ id, people: [personId] })) : [{ id, people: [...people] }]));
  type Choice = { id: string; value: string | boolean; people: string[] };
  const withChoices = (from: EngineInput, combination: Choice[]): EngineInput => {
    const answers = Object.fromEntries(Object.entries(from.answers).map(([personId, answered]) => [personId, { ...answered }]));
    for (const { id, value, people } of combination) for (const personId of people) (answers[personId] ??= {})[id] = value;
    return { ...from, answers };
  };
  let best: { combination: Choice[]; evaluation: Evaluation; outcome: Dec } | null = null;
  for (const options of decisionCombinations(made.map(({ id }) => rules.questions.get(id)!))) {
    const combination = options.map((option, at) => ({ ...option, people: made[at]!.people }));
    const candidate = new Evaluation(rules, withChoices(counted, combination));
    const outcome = combinedOutcome(rules, candidate);
    if (outcome !== null && outcome.gt(best?.outcome ?? before)) best = { combination, evaluation: candidate, outcome };
  }
  if (best === null) return base;
  return counted === given ? best.evaluation : new Evaluation(rules, withChoices(given, best.combination));
}

/**
 * The year as a what-if works it out: each person's questions that have a `whatIf` and no answer, answered with its
 * `counts` answer (or, with `atBest`, its better one), so a what-if that reads one has an outcome that rests on no answer
 * anybody gave. A dependant's question with a `whatIf` (New York's nyCitizenOrNational and nyLateTin, which a return
 * filed the other way may ask) is answered with its `counts` answer either way: a hint's `unanswered` words speak of the person's own
 * answers (Schedule 3-A's), never a dependant's. With `only`, `atBest` answers only those questions at best, and the
 * others with their `counts` answer (Hint.unanswered.questions). Never stored: only what-ifs and the best decisions are
 * worked out with it. The same input when nothing is added.
 */
export function whatIfInput(rules: RuleSet, input: EngineInput, which: "counts" | "atBest" = "counts", only?: readonly string[]): EngineInput {
  const questions = [...rules.questions.values()].filter((question) => question.whatIf !== undefined);
  if (questions.length === 0) return input;
  const own = questions.filter((question) => !question.dependant);
  const ofDependants = questions.filter((question) => question.dependant);
  let answers: EngineInput["answers"] | null = null;
  for (const person of input.people) {
    const answered = input.answers[person.id] ?? {};
    const unanswered = own.filter((question) => !(question.id in answered));
    if (unanswered.length === 0) continue;
    answers ??= { ...input.answers };
    answers[person.id] = {
      ...answered,
      ...Object.fromEntries(unanswered.map((question) => [question.id, question.whatIf![only === undefined || only.includes(question.id) ? which : "counts"]])),
    };
  }
  let dependants: EngineInput["family"]["dependants"] | null = null;
  for (const [at, dependant] of input.family.dependants.entries()) {
    const answered = dependant.answers ?? {};
    const unanswered = ofDependants.filter((question) => !(question.id in answered));
    if (unanswered.length === 0) continue;
    dependants ??= [...input.family.dependants];
    dependants[at] = { ...dependant, answers: { ...answered, ...Object.fromEntries(unanswered.map((question) => [question.id, question.whatIf!.counts])) } };
  }
  if (answers === null && dependants === null) return input;
  return { ...input, answers: answers ?? input.answers, family: dependants === null ? input.family : { ...input.family, dependants } };
}

/**
 * The year's outcome: the rules' outcome line, and each state's own outcome line (its refund less the amount owed, for a
 * state the year's line doesn't count) on the returns that show its balance, added up over every return; null when a
 * return's can't be worked out.
 */
export function combinedOutcome(rules: RuleSet, evaluation: Evaluation): Dec | null {
  if (rules.outcome === undefined) return null;
  let total = Dec.ZERO;
  for (const person of evaluation.input.people) {
    const lines = outcomeLines(rules, evaluation, person.id);
    if (lines === null) return null;
    for (const id of lines) {
      const { value } = evaluation.line(person.id, id);
      if (value === null) return null;
      total = total.add(value);
    }
  }
  return total;
}

/**
 * The lines the outcome adds on a person's return: the year's, then the own outcome line of each state whose balance the
 * return shows (its refund's `resultWhen`), as the year's line counts California's and New York's: on a joint return
 * the person preparing's only, and none outside the state. Null when whether it shows can't be worked out yet.
 */
export function outcomeLines(rules: RuleSet, evaluation: Evaluation, personId: string): string[] | null {
  const lines = rules.outcome === undefined ? [] : [rules.outcome];
  for (const state of rules.states) {
    if (state.outcome === undefined) continue;
    const when = rules.resultWhen.get(state.balance.refund);
    const shown = when === undefined ? true : evaluation.evaluate(personId, when).value;
    if (shown === null) return null;
    if (shown === true) lines.push(state.outcome);
  }
  return lines;
}

/**
 * Every way to make the decisions (one entry a decision, in their order; a decision made for each person apart is given
 * once for each), each one's default among its options, but the one that keeps every default: the year
 * as it is, which the others are compared with. With two decisions, one of them may do best at its default while the
 * other changes (SUG-9741 §12.1 Q1.2: Wisconsin's and Minnesota's 529 and retirement choices beside the federal
 * itemizeTogether).
 */
export function decisionCombinations(questions: Question[]): { id: string; value: string | boolean }[][] {
  const options = (question: Question): (string | boolean)[] => (question.type === "boolean" ? [true, false] : (question.options ?? []));
  return combinations(questions.map((question) => options(question).map((value) => ({ id: question.id, value })))).filter((combination) =>
    combination.some(({ id, value }) => value !== questions.find((question) => question.id === id)!.default),
  );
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

import { z } from "zod";
import { Dec, pow10 } from "./decimal.ts";
import { EngineError } from "./errors.ts";
import type { BinaryOperator, Formula } from "./formula.ts";
import { RESIDENCE, STATE_WAGES_LINE, documentName, isNumberQuestion, isSharedStateLine, neededBoxes, slipCode, stateWords, type BracketRow, type Question, type RuleSet, type StateKind, type Status } from "./rules.ts";

// Evaluates the returns of one year. The input is one JSON document per year (the people,
// their answers and their slips); the screens, AI reading and API clients all produce it. Evaluation is lazy and
// memoized: a value is computed the first time something asks for it, so a question only matters when a line that is
// reached reads it. Each value records what it read, which is what `explain` walks.
//
// A US year's shared state lines (rules.ts isSharedStateLine, ST.*) and the state of a return (state.code, state.kind)
// are worked out for one state's return at a time: a line of a state's folder (Line.state) reads them for its own
// state, and anything else for the person's state on December 31. Each is a value of its own for each state, kept under
// its name with the state's code after it (`p1:line.ST.ownWages@NJ`), so one evaluation works out a resident return and
// a nonresident one side by side, each from its own state's boxes; the same name, `ST.ownWages@NJ`, gives it to `line`,
// `explain` and `linesOf`.

export const engineInputSchema = z.strictObject({
  /** The rule set's country: the input is refused by another country's rules. Left out, it isn't checked. */
  country: z.string().regex(/^[a-z]{2}$/).optional(),
  year: z.number().int(),
  /** The adults whose returns are prepared: one per return, as the rule set's filing unit is `person`. */
  people: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        name: z.string(),
        role: z.enum(["self", "spouse"]),
        birthDate: z.iso.date(),
        province: z.string().nullable(),
        /** Resident all year (the rule set's `residency`); null when not said yet. Left out, it is taken as yes. */
        residentAllYear: z.boolean().nullable().optional(),
      }),
    )
    .min(1)
    .max(2)
    .refine((people) => people.filter((person) => person.role === "self").length === 1, { message: "One person is self" }),
  /** The family facts of the year: the marital status on December 31 and the dependants in the year. */
  family: z.strictObject({
    maritalStatus: z.string().nullable(),
    /** A married couple's filing status where the rules ask for one (a US return: joint or separate). */
    filingStatus: z.string().nullable().optional(),
    dependants: z.array(
      z.strictObject({
        id: z.string().min(1),
        name: z.string(),
        birthDate: z.iso.date(),
        /** Answers about the dependant (questions with `dependant: true`), as an adult's answers. */
        answers: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
        /** The adult whose return claims the dependant; left out, the person preparing's. */
        claimedBy: z.string().nullable().optional(),
        /** Their relationship in the Profile: the person preparing's child, or another dependant. Left out, a child. */
        relationship: z.enum(["child", "other_dependant"]).optional(),
      }),
    ),
  }),
  /** Per person, the answers given: money as decimal text, yes/no, a choice's option. */
  answers: z.record(z.string(), z.record(z.string(), z.union([z.string(), z.boolean()]))),
  slips: z.array(
    z.strictObject({
      id: z.string().min(1),
      person: z.string().min(1),
      type: z.string(),
      issuer: z.string(),
      /** Box number (as printed) → amount as decimal text. */
      boxes: z.record(z.string(), z.string()),
    }),
  ),
});
export type EngineInput = z.infer<typeof engineInputSchema>;

/** Why a number is what it is: its formula, and the values that went in, down to the answers and slip boxes. */
export interface Explanation {
  /** The name as a formula writes it, from the person's side: `line.T1.10100`, `spouse.line.T1.23600`, `T4.box14`. */
  ref: string;
  label: string;
  /** Exact decimal text, a choice, "yes" or "no"; null when missing. A slip box gives the total of its slips. */
  value: string | null;
  status: Status;
  formula?: string;
  source?: string;
  /** Why the value is missing when the rules can't compute it. */
  notes?: string[];
  inputs: Explanation[];
}

export interface ResultLine {
  id: string;
  label: string;
  value: string | null;
  status: Status;
}
export interface PersonResult {
  personId: string;
  /** The rule set's result lines, in order. */
  lines: ResultLine[];
  /** What a result line needs that isn't given: questions with no answer and no default, family facts, the province. */
  missing: { question: string; ask: string }[];
  /** Questions a result line needs that are unanswered, so their default was used. */
  estimates: { question: string; ask: string; assumed: string | boolean }[];
  /** What the person entered that the rules don't use: a slip box, or an answer to a question the year doesn't ask. */
  unhandled: string[];
  /**
   * Every question a result line reads for this person, answered or not, in the order the rules reach them; then each
   * question about a kind of slip (`slip`) whose boxes a result line reads, so a Quebec return asks for RL slips and
   * another return doesn't.
   */
  questions: string[];
  /**
   * The boxes the person enters or picks, not printed on a slip (SlipType.asked), that a result line reads for this
   * person, as `<slip>.<box>`: a slip's page asks one with `shownWith` (a 1099-R's R.CA5B) only where it is read.
   */
  askedBoxes: string[];
}
/** What the rules asked about one dependant, in the year's returns. */
export interface DependantResult {
  dependantId: string;
  missing: { question: string; ask: string }[];
  estimates: { question: string; ask: string; assumed: string | boolean }[];
  /** Every question a result line reads about this dependant, answered or not. */
  questions: string[];
}

export interface EvaluationResult {
  year: number;
  rulesVersion: string;
  people: PersonResult[];
  dependants: DependantResult[];
}

type Value = Dec | string | boolean | Dec[] | BracketRow[] | null;
interface Computed {
  value: Value;
  status: Status;
}
interface Node extends Computed {
  label: string;
  formula?: string;
  source?: string;
  /** The keys of the nodes it read, in order. */
  reads: string[];
  /** For a slip box: one entry per slip that has it. */
  items?: { label: string; value: Dec; issuer?: string; boxes?: Record<string, string> }[];
  /** Why the value is missing when the rules can't compute it (`unsupported`). */
  notes?: string[];
}

const RANK: Record<Status, number> = { complete: 0, estimate: 1, missing: 2 };
const worst = (...statuses: Status[]): Status => statuses.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "complete");
const MISSING: Computed = { value: null, status: "missing" };
/** Division keeps this many digits; a line rounds explicitly with round(). */
const DIVISION_SCALE = 12;

export class Evaluation {
  readonly rules: RuleSet;
  readonly input: EngineInput;
  private readonly nodes = new Map<string, Node>();
  private readonly inProgress = new Set<string>();
  /** The other states' tax lines a credit is reading (otherState), innermost last. */
  private readonly hooks: string[] = [];
  /** The tax lines of returns whose credits read each other's tax (otherState): those returns are refused. */
  private readonly crossCredits = new Set<string>();
  /** The keys asked for while a reading is under way (`reading().during`), one set for each, innermost last. */
  private readonly recorders: Set<string>[] = [];

  constructor(rules: RuleSet, input: unknown) {
    this.rules = rules;
    this.input = engineInputSchema.parse(input);
    if (this.input.year !== rules.year) throw new EngineError("ENGINE_YEAR", `The input is for ${this.input.year}; the rules are for ${rules.year}`);
    if (this.input.country !== undefined && this.input.country !== rules.country) {
      throw new EngineError("ENGINE_COUNTRY", `The input is for ${this.input.country}; the rules are for ${rules.country}`);
    }
    const ids = new Set(this.input.people.map((person) => person.id));
    for (const slip of this.input.slips) {
      if (!ids.has(slip.person)) throw new EngineError("ENGINE_INPUT", `Slip ${slip.id} belongs to no one in the input`);
      if (!rules.slips.has(slip.type)) throw new EngineError("ENGINE_INPUT", `Slip ${slip.id} has an unknown type ${slip.type}`);
      const type = rules.slips.get(slip.type)!;
      for (const [box, value] of Object.entries(slip.boxes)) {
        if (!(box in type.codes)) Dec.from(value);
        // A name kept before a later release made it one of a code's names (`aliases`) is still a name as kept.
        else if (slipCode(type, box, value) !== value && slipCode({ ...type, aliases: {} }, box, value) !== value) throw new EngineError("ENGINE_INPUT", `Slip ${slip.id} box ${box} holds ${value}, not one of ${type.codes[box]!.join(", ")}`);
      }
    }
    for (const dependant of this.input.family.dependants) {
      if (dependant.claimedBy != null && !ids.has(dependant.claimedBy)) {
        throw new EngineError("ENGINE_INPUT", `Dependant ${dependant.id} is claimed by ${dependant.claimedBy}, who is not in the input`);
      }
    }
    const answerSets = [...Object.entries(this.input.answers), ...this.input.family.dependants.map((each) => [each.id, each.answers ?? {}] as const)];
    for (const [personId, answers] of answerSets) {
      if (!ids.has(personId) && !this.input.family.dependants.some((each) => each.id === personId)) {
        throw new EngineError("ENGINE_INPUT", `Answers for ${personId}, who is not in the input`);
      }
      for (const [id, answer] of Object.entries(answers)) {
        const question = rules.questions.get(id);
        if (!question) continue; // reported as unhandled
        const ok =
          isNumberQuestion(question.type)
            ? typeof answer === "string" && /^-?\d+(\.\d+)?$/.test(answer)
            : question.type === "boolean"
              ? typeof answer === "boolean"
              : question.type === "date"
                ? typeof answer === "string" && dayOfYear(answer, this.input.year) !== null
                : typeof answer === "string" && question.options!.includes(answer);
        if (!ok) throw new EngineError("ENGINE_INPUT", `The answer to ${id} doesn't fit a ${question.type} question`);
      }
    }
  }

  /** A line of a person's return; a shared state line for one state's return as `ST.ownWages@NJ`. */
  line(personId: string, lineId: string): { value: Dec | null; status: Status } {
    const [id, state] = atState(lineId);
    const key = this.key(personId, ["line", ...splitLine(id)], state);
    for (const recorder of this.recorders) recorder.add(key);
    const node = this.node(key);
    return { value: node.value as Dec | null, status: node.status };
  }

  /**
   * A formula (a hint's) worked out from a person's side; it reads the same values the return's lines do. One of a
   * state's folder (a form to add's, FormToAdd.state) reads the shared state lines and the state of its return for
   * `state`'s return, as a line of the folder does (`refKey`).
   */
  evaluate(personId: string, formula: Formula, state?: string): { value: Dec | string | boolean | null; status: Status } {
    const reads: string[] = [];
    const computed = this.formula(formula, personId, reads, [], state === undefined ? undefined : { code: state, fixed: false });
    for (const recorder of this.recorders) for (const key of reads) recorder.add(key);
    const value = computed.value;
    return { value: Array.isArray(value) ? null : (value as Dec | string | boolean | null), status: computed.status };
  }

  /**
   * The lines a person's result reads, in the rules' order: what their return is made of (not another province's). A
   * shared state line is named for each state's return it is read for, by the states' codes: `ST.ownWithheld@NJ`.
   */
  linesOf(personId: string): string[] {
    const reached = new Set<string>();
    const walk = (key: string) => {
      if (reached.has(key)) return;
      reached.add(key);
      for (const next of this.node(key).reads) walk(next);
    };
    for (const id of this.resultOf(personId)) walk(this.key(personId, ["line", ...splitLine(id)]));
    // The person's lines reached, by id, each shared state line with the states it is read for.
    const prefix = `${personId}:line.`;
    const ids = new Set<string>();
    const states = new Map<string, string[]>();
    for (const key of reached) {
      if (!key.startsWith(prefix)) continue;
      const [id, state] = atState(key.slice(prefix.length));
      if (state === undefined) ids.add(id);
      else states.set(id, [...(states.get(id) ?? []), state]);
    }
    return [...this.rules.lines.keys()].flatMap((id) => (states.has(id) ? states.get(id)!.sort().map((state) => `${id}@${state}`) : ids.has(id) ? [id] : []));
  }

  /**
   * The state returns a person files that Taxi prepares, each with its kind (stateKind), in the order of the states'
   * codes. Whether the state's filing requirement asks for it is the state's own `required` line.
   */
  stateReturns(personId: string): { code: string; kind: StateKind }[] {
    // A state whose entry holds more than one return (StateReturn.title) is in the rules' states once for each.
    return [...new Set(this.rules.states.map((state) => state.code))].flatMap((code) => {
      const kind = this.node(this.key(personId, ["state", "kind"], code)).value as StateKind | "none" | null;
      return kind === null || kind === "none" ? [] : [{ code, kind }];
    });
  }

  /** The adults' answers a line reads, directly or through other lines (the spouse's too), worked out from this person's side. */
  answersRead(personId: string, lineId: string): { personId: string; question: string }[] {
    const reached = new Set<string>();
    const walk = (key: string) => {
      if (reached.has(key)) return;
      reached.add(key);
      for (const next of this.node(key).reads) walk(next);
    };
    const [id, state] = atState(lineId);
    walk(this.key(personId, ["line", ...splitLine(id)], state));
    const read: { personId: string; question: string }[] = [];
    for (const key of reached) {
      for (const person of this.input.people) {
        if (key.startsWith(`${person.id}:answer.`)) read.push({ personId: person.id, question: key.slice(`${person.id}:answer.`.length) });
      }
    }
    return read;
  }

  /**
   * A reading of this evaluation: what is asked of it (`line`, and `evaluate` with what calls it: the forms, the forms to
   * add and notes, `resultOf`) while `during` runs some work, each time it does. `answers(personId)` gives the questions
   * whose answer of that adult those values read, directly or through other values, whenever these were worked out, in
   * the rules' order: an answer read as `spouse.answer.X` is the spouse's. `and`, `or` and `if` read only what decides
   * them, so an answer behind a condition that is no isn't read. A printed return's answers are those its printing
   * reads, not those the other return of a couple reads.
   */
  reading(): { during<T>(work: () => T): T; answers(personId: string): string[] } {
    const asked = new Set<string>();
    return {
      during: <T>(work: () => T): T => {
        this.recorders.push(asked);
        try {
          return work();
        } finally {
          this.recorders.pop();
        }
      },
      answers: (personId) => {
        const reached = new Set<string>();
        const walk = (key: string) => {
          if (reached.has(key)) return;
          reached.add(key);
          for (const next of this.node(key).reads) walk(next);
        };
        for (const key of asked) walk(key);
        return [...this.rules.questions.keys()].filter((id) => reached.has(`${personId}:answer.${id}`));
      },
    };
  }

  /** The result lines a person's return shows: all of them but those whose `resultWhen` is no for this person. */
  resultOf(personId: string): string[] {
    return this.rules.result.filter((id) => {
      const when = this.rules.resultWhen.get(id);
      return when === undefined || this.evaluate(personId, when).value === true;
    });
  }

  /** The dependants a person's return claims (the person preparing's, when no one is named), in the year's order. */
  dependantsOf(personId: string): EngineInput["family"]["dependants"] {
    return this.claimedDependants().filter((each) => (each.claimedBy ?? this.selfId()) === personId);
  }

  /** The other adult of the year, if both returns are prepared together. */
  spouse(personId: string): string | undefined {
    return this.spouseOf(personId);
  }

  /** Why a name (as a formula writes it, from this person's side; a shared state line's for one state, `line.ST.x@NJ`) has its value. */
  explain(personId: string, ref: string): Explanation {
    const [name, state] = atState(ref);
    return this.explainKey(this.key(personId, name.split("."), state), ref, personId, new Map());
  }

  /**
   * A name's value as its explanation gives it, without explaining it. An explanation writes out everything the value
   * read, each value once (explainKey); this reads the value alone.
   */
  value(personId: string, ref: string): string | null {
    const [name, state] = atState(ref);
    return display(this.node(this.key(personId, name.split("."), state)).value);
  }

  /**
   * A line's label, formula and source as its explanation gives them, without explaining what it read: a shared state
   * line's for one state's return (`ST.ownWages@NJ`) names that state, and its reasons are said in that state's words.
   */
  describe(personId: string, lineId: string): { label: string; formula: string; source?: string } {
    const [id, state] = atState(lineId);
    const node = this.node(this.key(personId, ["line", ...splitLine(id)], state));
    return { label: node.label, formula: node.formula ?? this.rules.lines.get(id)!.text, ...(node.source === undefined ? {} : { source: node.source }) };
  }

  /** Every return's result lines, and what is missing, estimated or not handled. */
  result(): EvaluationResult {
    const reached = new Set<string>();
    const walk = (key: string) => {
      if (reached.has(key)) return;
      reached.add(key);
      for (const next of this.node(key).reads) walk(next);
    };
    const people = this.input.people.map((person) => {
      const lines = this.resultOf(person.id).map((id) => {
        const key = this.key(person.id, ["line", ...splitLine(id)]);
        walk(key);
        const node = this.node(key);
        return { id, label: this.rules.lines.get(id)!.label, value: display(node.value), status: node.status };
      });
      // A result line whose `resultWhen` isn't worked out yet asks what that reads, so it shows once answered: a
      // nonresident's return waiting on where the person lived (stateKind), when no return of theirs asks it.
      for (const when of this.rules.resultWhen.values()) {
        const reads: string[] = [];
        if (this.formula(when, person.id, reads, []).value === null) for (const key of reads) walk(key);
      }
      // A nonresident's return of a state that prepares no part-year resident's return turns on where the person lived
      // once they have its wages (stateKind): those questions stay asked once answered, so a move from New York that
      // left out the IT-203 can be changed where no return of theirs asks them (a Floridian's).
      for (const state of this.rules.states) {
        if (state.kinds.includes("nonresident") && !state.kinds.includes("partYear")) walk(this.key(person.id, ["state", "kind"], state.code));
      }
      // A form to add or a note changes the return too: the questions they read are asked, as a result line's are.
      for (const each of [...this.rules.formsToAdd, ...this.rules.notes]) {
        const reads: string[] = [];
        // One of a state's folder is worked out for its state's return (FormToAdd.state), as `evaluate` works it out; one
        // for each dependant, from the dependant's side, has no return of its own.
        const at: ForState | undefined = "state" in each && each.state !== undefined ? { code: each.state, fixed: false } : undefined;
        // One for each dependant is worked out from the dependant's side, once its `when` holds on the return's; its
        // added sentences, from the return's, only where it applies.
        const applies =
          each.each === "dependant"
            ? each.when === undefined || this.formula(each.when, person.id, reads, [], at).value === true
              ? this.dependantsOf(person.id).map((dependant) => this.formula(each.applies, dependant.id, reads, []).value === true)
              : []
            : [this.formula(each.applies, person.id, reads, [], at).value === true];
        if (applies.includes(true)) for (const part of "more" in each ? each.more : []) this.formula(part.when, person.id, reads, [], at);
        for (const key of reads) walk(key);
      }
      return { person, lines };
    });
    return {
      year: this.input.year,
      rulesVersion: this.rules.version,
      people: people.map(({ person, lines }) => {
        const answered = this.input.answers[person.id] ?? {};
        const asked = [...reached].filter((key) => key.startsWith(`${person.id}:answer.`)).map((key) => key.slice(`${person.id}:answer.`.length));
        const missing: PersonResult["missing"] = [];
        const estimates: PersonResult["estimates"] = [];
        // A family fact or the province that a result line needs and that hasn't been given yet.
        for (const key of reached) {
          const fact = key.startsWith("family.") ? key : key.startsWith(`${person.id}:person.`) ? key.slice(person.id.length + 1) : null;
          if (fact !== null && this.node(key).status === "missing") missing.push({ question: fact, ask: this.node(key).label });
        }
        // A box a slip needs and that hasn't been entered (neededBoxes: a W-2's box NQ when box 11 has an amount), when a
        // result line reads that box: named by the slip, as `slips.<id>.boxes.<box>`.
        for (const slip of this.input.slips.filter((each) => each.person === person.id)) {
          const type = this.rules.slips.get(slip.type)!;
          for (const box of neededBoxes(type, slip.boxes)) {
            if (reached.has(`${person.id}:${slip.type}.box${box}`)) {
              missing.push({ question: `slips.${slip.id}.boxes.${box}`, ask: `${documentName(type, slip.type)} from ${slip.issuer}: ${type.boxes[box]}` });
            }
          }
        }
        for (const id of asked) {
          const question = this.rules.questions.get(id)!;
          if (id in answered || question.decision) continue;
          if (question.default === undefined) missing.push({ question: id, ask: question.ask });
          else estimates.push({ question: id, ask: question.ask, assumed: question.default });
        }
        const unhandled: string[] = [];
        for (const slip of this.input.slips.filter((each) => each.person === person.id)) {
          const used = this.rules.usedBoxes.get(slip.type) ?? new Set();
          const codes = this.rules.slips.get(slip.type)?.codes ?? {};
          for (const [box, amount] of Object.entries(slip.boxes)) {
            if (box in codes) continue;
            // A box blank on the paper slip is entered as 0: it adds nothing, so it needs no handling.
            if (!used.has(box) && !Dec.from(amount).isZero()) unhandled.push(`${this.rules.slips.get(slip.type)?.name ?? slip.type} from ${slip.issuer}: box ${box} isn't handled by this app`);
          }
        }
        for (const id of Object.keys(answered)) {
          if (!this.rules.questions.has(id)) unhandled.push(`The answer to ${id} isn't used for ${this.input.year}`);
        }
        for (const key of reached) {
          if (key.startsWith(`${person.id}:`)) for (const note of this.node(key).notes ?? []) if (!unhandled.includes(note)) unhandled.push(note);
        }
        const slipsRead = new Set(
          [...reached].filter((key) => key.startsWith(`${person.id}:`)).map((key) => key.slice(person.id.length + 1).split(".")[0]!),
        );
        const slipQuestions = [...this.rules.questions.values()]
          .filter((question) => question.slip !== undefined && slipsRead.has(question.slip) && !asked.includes(question.id))
          .map((question) => question.id);
        const askedBoxes = [...this.rules.slips.values()].flatMap((type) =>
          Object.keys(type.asked)
            .filter((box) => reached.has(`${person.id}:${type.id}.box${box}`))
            .map((box) => `${type.id}.${box}`),
        );
        return { personId: person.id, lines, missing, estimates, unhandled, questions: [...asked, ...slipQuestions], askedBoxes };
      }),
      // What the returns asked about each dependant, by the dependant.
      dependants: this.claimedDependants().map((dependant) => {
        const prefix = `${dependant.id}:dependant.answer.`;
        const asked = [...reached].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
        const missing: DependantResult["missing"] = [];
        const estimates: DependantResult["estimates"] = [];
        for (const id of asked) {
          const question = this.rules.questions.get(id)!;
          if (id in (dependant.answers ?? {}) || question.decision) continue;
          if (question.default === undefined) missing.push({ question: id, ask: question.ask });
          else estimates.push({ question: id, ask: question.ask, assumed: question.default });
        }
        return { dependantId: dependant.id, missing, estimates, questions: asked };
      }),
    };
  }

  // -------------------------------------------------------------------------

  /**
   * The node key of a name read from a person's side; `spouse.` moves to the spouse, and a dependant's `return.` to the
   * return the dependant is on (the person preparing's when no one is named). A shared state line or the state of a
   * return is for `state`'s return, the same for both spouses: without one, for the person's state on December 31.
   */
  private key(personId: string, path: string[], state?: string): string {
    if (path[0] === "return") {
      const dependant = this.input.family.dependants.find((each) => each.id === personId);
      return this.key(dependant?.claimedBy ?? this.selfId(), path.slice(1), state);
    }
    if (path[0] === "spouse") {
      const other = this.spouseOf(personId);
      if (!other) return `${personId}:${path.join(".")}`;
      return this.key(other, path.slice(1), state);
    }
    if (path[0] === "param" || path[0] === "family") return path.join(".");
    const name = `${personId}:${path.join(".")}`;
    if (!isStateBound(path)) return name;
    const code = state ?? this.input.people.find((each) => each.id === personId)?.province ?? null;
    return code === null ? name : `${name}@${code}`;
  }

  /** The dependants of the year: those born by December 31 (one added while last year's return is prepared isn't one). */
  private claimedDependants() {
    return this.input.family.dependants.filter((each) => Number(each.birthDate.slice(0, 4)) <= this.input.year);
  }

  private selfId(): string {
    return this.input.people.find((each) => each.role === "self")!.id;
  }

  /** A value of a dependant's: their age, an answer about them, or a line worked out for them. */
  private computeDependant(dependant: EngineInput["family"]["dependants"][number], path: string[]): Node {
    const [head, ...rest] = path;
    if (head === "line") {
      const line = this.rules.lines.get(rest.join("."))!;
      const reads: string[] = [];
      const notes: string[] = [];
      const computed = this.formula(line.formula, dependant.id, reads, notes);
      return {
        ...computed,
        label: `${dependant.name}: ${line.label}`,
        formula: this.withStateWords(dependant.id, line.text),
        source: line.source,
        reads: [...new Set(reads)],
        ...(notes.length > 0 ? { notes } : {}),
      };
    }
    // dependant.age, dependant.birthMonth, dependant.bornJanuary1, dependant.monthsUnder6, dependant.youngerThanYou,
    // dependant.relationship, dependant.answer.<question>
    if (rest[0] === "relationship") {
      return { value: dependant.relationship ?? "child", status: "complete", label: `${dependant.name}: relationship in the Profile`, reads: [] };
    }
    if (rest[0] === "age") {
      return { value: Dec.of(this.input.year - Number(dependant.birthDate.slice(0, 4))), status: "complete", label: `${dependant.name}: age on December 31`, reads: [] };
    }
    if (rest[0] === "birthMonth") {
      return { value: Dec.of(Number(dependant.birthDate.slice(5, 7))), status: "complete", label: `${dependant.name}: month of birth`, reads: [] };
    }
    if (rest[0] === "monthsUnder6") {
      return { value: Dec.of(monthsUnder6(dependant.birthDate, this.input.year)), status: "complete", label: `${dependant.name}: months under 6`, reads: [] };
    }
    if (rest[0] === "bornJanuary1") {
      const january1 = dependant.birthDate.slice(5, 10) === "01-01" ? 1 : 0;
      return { value: Dec.of(january1), status: "complete", label: `${dependant.name}: born on January 1`, reads: [] };
    }
    if (rest[0] === "youngerThanYou") {
      // Born on a later date than the person whose return claims them, or, filing jointly, than either spouse: ISO dates
      // compare as text. The same date isn't younger.
      const claimer = dependant.claimedBy ?? this.selfId();
      const adults = this.input.family.filingStatus === "joint" ? this.input.people : this.input.people.filter((each) => each.id === claimer);
      const younger = adults.some((each) => dependant.birthDate > each.birthDate);
      return { value: Dec.of(younger ? 1 : 0), status: "complete", label: `${dependant.name}: younger than you`, reads: [] };
    }
    const question = this.rules.questions.get(rest[1]!)!;
    return { ...this.answerNode(question, dependant.answers?.[question.id]), label: `${dependant.name}: ${question.ask}` };
  }

  /** An answer, or the question's default (an estimate), or missing. */
  private answerNode(question: Question, answer: string | boolean | undefined): Node {
    const given = answer ?? question.default;
    // A decision's default is the app's choice, not a guess at what the person would say.
    const status: Status = answer !== undefined || question.decision ? "complete" : question.default !== undefined ? "estimate" : "missing";
    if (question.type === "date" && typeof given === "string") {
      // A date is read as its day of the year (January 1 is 1), which the label names it by.
      return { value: Dec.of(dayOfYear(given, this.input.year)!), status, label: `${question.ask} (${given}, as its day of the year)`, reads: [] };
    }
    const value = given === undefined ? null : isNumberQuestion(question.type) ? Dec.from(given as string) : given;
    return { value, status, label: question.ask, reads: [] };
  }

  /**
   * An unsupported() reason with the words of the state of the return it is on written in (rules.ts STATE_WORDS): the
   * state a line is worked out for (`state`), when Taxi prepares its return; or the person's own state's, or, when Taxi
   * prepares no return of their state, their spouse's (a joint return of a couple living in two states). A line's formula
   * as an explanation shows it gets them too, so its reasons read as the return says them.
   */
  private withStateWords(personId: string, reason: string, state?: string): string {
    if (!reason.includes("{")) return reason;
    const provinceOf = (id: string | undefined) => this.input.people.find((each) => each.id === id)?.province;
    const own = provinceOf(personId);
    const theirs = provinceOf(this.spouseOf(personId));
    const words =
      this.rules.states.find((each) => each.code === state) ??
      this.rules.states.find((each) => each.code === own) ??
      this.rules.states.find((each) => each.code === theirs);
    return words === undefined ? reason : stateWords(this.rules, words, reason);
  }

  /**
   * An unsupported() reason as the return says it: the words of its state (`withStateWords`), and the amounts it names,
   * `{line.<id>}` or the spouse's `{spouse.line.<id>}`, worked out from the side of the line it is in, for the same state's
   * return (an excess contribution's amount, adjustments.yaml).
   */
  private reasonWords(personId: string, reason: string, reads: string[], state?: ForState): string {
    return this.withStateWords(personId, reason, this.wordsOf(personId, state))
      .replace(/\{(spouse\.)?line\.([^}]+)\}/g, (_, spouse: string | undefined, id: string) => {
        const key = this.refKey(personId, [...(spouse ? ["spouse"] : []), "line", ...splitLine(id)], state, reads);
        reads.push(key);
        return moneyText(this.node(key).value as Dec | null);
      })
      .replace(/\{(spouse\.)?answer\.([^}]+)\}/g, (_, spouse: string | undefined, id: string) => {
        // A choice's answer, in its option's words (a state's name).
        const key = this.key(personId, [...(spouse ? ["spouse"] : []), "answer", id]);
        reads.push(key);
        const value = this.node(key).value as string | null;
        return value === null ? "an answer not given yet" : (this.rules.questions.get(id)!.optionLabels?.[value] ?? value);
      });
  }

  /**
   * The node key of a name a formula worked out for `state`'s return reads (`key` for any other). The state of the return
   * (state.code, state.kind) is that state's, the person's and the spouse's. A shared state line of the person's own is
   * for the state a shared state line is worked out for (`fixed`), or, from a line of a state's folder, for the state
   * whose lines the person reads on that state's return (`instanceFor`); the spouse's, always for the one the spouse reads.
   */
  private refKey(personId: string, path: string[], state: ForState | undefined, reads?: string[]): string {
    if (state === undefined) return this.key(personId, path);
    const whose = path[0] === "spouse" ? this.spouseOf(personId) : personId;
    const own = path[0] === "spouse" ? path.slice(1) : path;
    if (whose === undefined || !isStateBound(own)) return this.key(personId, path);
    if (own[0] === "state" || (whose === personId && state.fixed)) return this.key(whose, own, state.code);
    return this.key(whose, own, this.instanceFor(whose, state.code, reads));
  }

  /**
   * The state whose shared state lines a person's side of `code`'s return reads: `code`'s, when they file a return of
   * it that Taxi prepares (stateKind), or their spouse does and they both lived in one state on December 31 (a couple's
   * return of it, with the spouse's own boxes for it); otherwise their own state's on December 31, as anything else
   * reads. So while every state Taxi prepares is a resident's, each person reads their own state's, as before; a state's
   * lines worked out for someone who doesn't file it (Pennsylvania's tax forgiveness reads a spouse's PA-40 lines) keep
   * reading that person's own state's. Only a couple filing jointly reads the spouse's: on separate returns, each reads
   * their own. A kind of a state that prepares a part-year resident's return reads where the person lived (RESIDENCE), so
   * it is one of the line's inputs (`reads`): its questions are asked, and Explain shows it. Any other kind reads no
   * answer and refuses nothing where it chooses the instance alone (a nonresident's reads where they lived only once it
   * would be one, through its wages: stateKind).
   */
  private instanceFor(personId: string, code: string, reads?: string[]): string | undefined {
    const provinceOf = (id: string) => this.input.people.find((each) => each.id === id)?.province ?? undefined;
    const own = provinceOf(personId);
    if (own === code) return code;
    const partYear = this.rules.states.find((each) => each.code === code)?.kinds.includes("partYear") ?? false;
    const files = (id: string) => {
      const key = this.key(id, ["state", "kind"], code);
      if (partYear) reads?.push(key);
      return !["none", null].includes(this.node(key).value as string | null);
    };
    const spouse = this.spouseOf(personId);
    const jointly = this.input.family.filingStatus === "joint";
    if (files(personId) || (spouse !== undefined && jointly && provinceOf(spouse) === own && files(spouse))) return code;
    return own;
  }

  /** The state whose words a formula worked out for `state`'s return says (`withStateWords`): the one whose lines it reads. */
  private wordsOf(personId: string, state: ForState | undefined): string | undefined {
    return state === undefined ? undefined : state.fixed ? state.code : this.instanceFor(personId, state.code);
  }

  private spouseOf(personId: string): string | undefined {
    return this.input.people.find((person) => person.id !== personId)?.id;
  }

  private node(key: string): Node {
    const known = this.nodes.get(key);
    if (known) return known;
    if (this.inProgress.has(key)) throw new EngineError("ENGINE_CYCLE", `${key} depends on itself`);
    this.inProgress.add(key);
    try {
      const node = this.compute(key);
      this.nodes.set(key, node);
      return node;
    } finally {
      this.inProgress.delete(key);
    }
  }

  private compute(key: string): Node {
    if (key.startsWith("family.")) return this.familyValue(key.slice("family.".length));
    if (key.startsWith("param.")) {
      const param = this.rules.params.get(key.slice("param.".length))!;
      return { value: param.value, status: "complete", label: param.label, source: param.source, reads: [] };
    }
    const colon = key.indexOf(":");
    const personId = key.slice(0, colon);
    // A shared state line's or a state fact's name ends with the state of the return it is for (`key`).
    const [name, state] = atState(key.slice(colon + 1));
    const path = name.split(".");
    const dependant = this.input.family.dependants.find((each) => each.id === personId);
    if (dependant) return this.computeDependant(dependant, path);
    const person = this.input.people.find((each) => each.id === personId)!;
    const [head, ...rest] = path;
    switch (head) {
      case "dependants": {
        // A dependant line's value for each dependant this person's return claims (the person preparing's when no one
        // is named), as a list. One not worked out yet leaves the list missing.
        const id = rest.join(".");
        const claimed = this.dependantsOf(personId);
        const reads = claimed.map((each) => `${each.id}:line.${id}`);
        const nodes = reads.map((read) => this.node(read));
        const missing = nodes.some((node) => node.value === null);
        return {
          value: missing ? null : nodes.map((node) => node.value as Dec),
          status: worst(...nodes.map((node) => node.status)),
          label: `${this.rules.lines.get(id)!.label}, for each dependant`,
          reads,
        };
      }
      case "spouse":
        return { ...MISSING, label: "No spouse is in this year", reads: [] };
      case "line": {
        const line = this.rules.lines.get(rest.join("."))!;
        const reads: string[] = [];
        const notes: string[] = [];
        // A shared state line is worked out for its own state's return, and a line of a state's folder reads them for its
        // state's (`refKey`).
        const at: ForState | undefined = state !== undefined ? { code: state, fixed: true } : line.state !== undefined ? { code: line.state, fixed: false } : undefined;
        const computed = this.formula(line.formula, personId, reads, notes, at);
        // A shared state line names the state whose return it is for, as the worksheet names a state's lines.
        const named = state === undefined ? undefined : this.rules.states.find((each) => each.code === state)?.name;
        return {
          ...computed,
          label: named === undefined ? line.label : `${named}: ${line.label}`,
          formula: this.withStateWords(personId, line.text, this.wordsOf(personId, at)),
          source: line.source,
          reads: [...new Set(reads)],
          ...(notes.length > 0 ? { notes } : {}),
        };
      }
      case "state": {
        // The state of the return a line is worked out for, and the person's kind of return there. Without a state, the
        // person's state on December 31 isn't given yet: no state of theirs is known, and they file none Taxi prepares.
        if (state === undefined && rest[0] === "code") return { ...MISSING, label: "The state of the return", reads: [`${personId}:person.province`] };
        if (rest[0] === "credits") {
          const credits = this.rules.states.find((each) => each.code === state)?.credits ?? "none";
          return { value: credits, status: "complete", label: "The credit for tax another state charged that the state's own return works out", reads: [] };
        }
        if (state === undefined && rest[0] !== "kind") return { ...MISSING, label: "The days this person lived in the state of the return", reads: [`${personId}:person.province`] };
        if (state === undefined) return { value: "none", status: "complete", label: "The kind of return this person files in the state that Taxi prepares", reads: [] };
        if (rest[0] === "code") return { value: state, status: "complete", label: "The state of the return", reads: [] };
        if (rest[0] === "monthDays") return this.monthDays(person, state);
        if (rest[0] === "from" || rest[0] === "to") return this.stateDate(person, state, rest[0]);
        if (rest[0] === "days") {
          // The days of the year: those of each month added up.
          const key = this.key(personId, ["state", "monthDays"], state);
          const months = this.node(key);
          const named = this.rules.states.find((each) => each.code === state)?.name ?? state;
          return { value: months.value === null ? null : Dec.sum(months.value as Dec[]), status: months.status, label: `${named}: the days this person lived there in ${this.input.year}`, reads: [key] };
        }
        return this.stateKind(person, state);
      }
      case "answer": {
        const question = this.rules.questions.get(rest[0]!)!;
        return this.answerNode(question, this.input.answers[personId]?.[question.id]);
      }
      case "person":
        if (rest[0] === "age") {
          // Age on December 31 of the year: the birthday has always passed by then.
          return { value: Dec.of(this.input.year - Number(person.birthDate.slice(0, 4))), status: "complete", label: "Age on December 31", reads: [] };
        }
        if (rest[0] === "ageDayBefore") {
          // Reaching an age on the day before the birthday: someone born on January 1 has their birthday's age on
          // December 31 of the year before, so they count a year older than person.age; everyone else counts the same.
          const january1 = person.birthDate.slice(5, 10) === "01-01" ? 1 : 0;
          return { value: Dec.of(this.input.year - Number(person.birthDate.slice(0, 4)) + january1), status: "complete", label: "Age on December 31, reached on the day before the birthday", reads: [] };
        }
        if (rest[0] === "birthMonth") {
          return { value: Dec.of(Number(person.birthDate.slice(5, 7))), status: "complete", label: "Month of birth", reads: [] };
        }
        if (rest[0] === "role") return { value: person.role, status: "complete", label: "The person preparing, or their spouse", reads: [] };
        if (rest[0] === "residentAllYear") {
          const resident = person.residentAllYear === undefined ? true : person.residentAllYear;
          return { value: resident, status: resident === null ? "missing" : "complete", label: this.rules.residency, reads: [] };
        }
        return { value: person.province, status: person.province === null ? "missing" : "complete", label: "Province or state on December 31", reads: [] };
      default: {
        const slip = this.rules.slips.get(head!)!;
        const mine = this.input.slips.filter((each) => each.person === personId && each.type === slip.id);
        if (rest[0] === "slips") return { value: Dec.of(mine.length), status: "complete", label: `${slip.id} slips`, reads: [] };
        const box = rest[0]!.slice("box".length);
        // A code box the person picks (SlipType.asked, a 1099-R's box CA5B) is read with the amount box beside it, so a
        // return names it among those it reads: its value is the code on each slip that has one, as why a line is what it
        // is shows it.
        if (box in slip.codes) {
          const codes = mine.map((each) => each.boxes[box] ?? "").filter((code) => code !== "");
          return { value: codes.join(", "), status: "complete", label: `${slip.id} box ${box}: ${slip.boxes[box]}`, reads: [] };
        }
        // A code box is read only through sumWhere, sumRoundedWhere, sumMinWhere and countWhere, from its amount boxes'
        // slips: it has no amounts.
        const items = mine
          .filter((each) => box in each.boxes && !(box in slip.codes))
          .map((each) => ({ label: `${slip.id} from ${each.issuer}`, value: Dec.from(each.boxes[box]!), issuer: each.issuer, boxes: each.boxes }));
        // A box a slip needs and doesn't have (neededBoxes) leaves the box missing, not 0: until the person enters it.
        const needed = box in slip.asked && mine.some((each) => neededBoxes(slip, each.boxes).includes(box));
        return {
          value: needed ? null : items.map((item) => item.value),
          status: needed ? "missing" : "complete",
          label: `${slip.id} box ${box}: ${slip.boxes[box]}`,
          reads: [],
          items,
        };
      }
    }
  }

  /**
   * The kind of return a person files in a state, of those Taxi prepares of it (its `kinds`), or "none" (rules.ts
   * STATE_KINDS): a resident's in the state they lived in on December 31; a nonresident's in a state that taxes the wages
   * a nonresident earns there (other-states.yaml, `wages: taxed`) and leaves no wages of a resident of the person's state
   * to that state (`reciprocity`), where their Forms W-2 report wages to it (STATE_WAGES_LINE, for its return). Someone
   * who lived outside the United States on December 31 files none. Whether they must file it is the state's own
   * `required` line; a kind it doesn't prepare stays refused on the person's own state's return (state-returns.yaml). A
   * part-year resident's, where Taxi prepares one, is in a state they lived in for part of the year, not all of it (where
   * they lived, RESIDENCE: state.days), the state they lived in on December 31 too (SUG-12314). Where it doesn't, they
   * were its resident for a time, not a nonresident: none, as for a couple filing jointly in one state either of whom
   * was, and the state's part-year resident return is named as one Taxi doesn't prepare (print.ts otherStateWages; Taxi
   * Lead, SUG-14401).
   */
  private stateKind(person: EngineInput["people"][number], code: string): Node {
    const state = this.rules.states.find((each) => each.code === code);
    const label = `${state?.name ?? code}: the kind of return this person files there that Taxi prepares`;
    const reads: string[] = [];
    let status: Status = "complete";
    const kind = (value: StateKind | "none", read: string[] = [], readStatus: Status = "complete"): Node => ({ value, status: worst(status, readStatus), label, reads: [...reads, ...read] });
    if (state === undefined) return kind("none");
    if (state.kinds.includes("partYear")) {
      const key = this.key(person.id, ["state", "days"], code);
      const days = this.node(key);
      reads.push(key);
      if (days.value === null) return { ...MISSING, label, reads };
      status = days.status;
      const lived = Number((days.value as Dec).toString());
      if (lived > 0 && lived < daysInYear(this.input.year)) return kind("partYear");
    }
    if (person.province === code) return kind(state.kinds.includes("resident") ? "resident" : "none");
    const work = this.rules.otherStates.get(code);
    const home = person.province ?? "";
    if (!state.kinds.includes("nonresident") || work?.wages !== "taxed" || !this.rules.otherStates.has(home) || work.reciprocity.includes(home)) return kind("none");
    const key = this.key(person.id, ["line", ...splitLine(STATE_WAGES_LINE)], code);
    const wages = this.node(key);
    if (wages.value === null) return { ...MISSING, label, reads: [...reads, key] };
    if (!(wages.value as Dec).isPositive()) return kind("none", [key], wages.status);
    reads.push(key);
    status = worst(status, wages.status);
    // Where they lived is read only for someone this would be a nonresident's return of, who is asked it on that return
    // anyway (ST.scopeResidency): an answer not given yet leaves the kind missing, never 0 days. A state that prepares a
    // part-year resident's return has counted their days already, and takes a couple's itself. A spouse who lived in
    // another state on December 31 isn't read: that joint return is refused (ST.scopeSpouse).
    const other = this.input.family.filingStatus === "joint" ? this.input.people.find((each) => each.id !== person.id) : undefined;
    const spouse = other !== undefined && other.province === person.province ? other : undefined;
    for (const each of state.kinds.includes("partYear") ? [] : spouse === undefined ? [person] : [person, spouse]) {
      const daysKey = this.key(each.id, ["state", "days"], code);
      const days = this.node(daysKey);
      reads.push(daysKey);
      if (days.value === null) return { ...MISSING, label, reads };
      status = worst(status, days.status);
      const lived = Number((days.value as Dec).toString());
      if (lived > 0 && lived < daysInYear(this.input.year)) return kind("none");
    }
    return kind("nonresident");
  }

  /** The days a person lived in a state in each month of the year (0 to the month's days), from their periods there (periodsIn). */
  private monthDays(person: EngineInput["people"][number], code: string): Node {
    const named = this.rules.states.find((each) => each.code === code)?.name ?? code;
    const label = `${named}: the days this person lived there in each month of ${this.input.year}`;
    const { periods, status, reads } = this.periodsIn(person, code);
    if (periods === null) return { ...MISSING, status, label, reads };
    const months = Array.from({ length: 12 }, () => 0);
    for (const { first, last } of periods) {
      for (let day = first; day <= last; day += 1) months[new Date(Date.UTC(this.input.year, 0, day)).getUTCMonth()]! += 1;
    }
    return { value: months.map((days) => Dec.of(days)), status, label, reads };
  }

  /**
   * The first (`from`) or the last (`to`) day a person lived in a state in the year, as a day of the year (January 1 is
   * 1), from where they lived (RESIDENCE): 1 and the year's last day for all of it; 0 when they didn't live there, or lived
   * there for two periods, which one date can't say (a part-year resident's form has one From and one To).
   */
  private stateDate(person: EngineInput["people"][number], code: string, which: "from" | "to"): Node {
    const named = this.rules.states.find((each) => each.code === code)?.name ?? code;
    const label = `${named}: the ${which === "from" ? "first" : "last"} day this person lived there in ${this.input.year}, as a day of the year (0 for none, or for two periods)`;
    const { periods, status, reads } = this.periodsIn(person, code);
    if (periods === null) return { ...MISSING, status, label, reads };
    const [only, ...more] = periods;
    const day = only === undefined || more.length > 0 ? 0 : which === "from" ? only.first : only.last;
    return { value: Dec.of(day), status, label, reads };
  }

  /**
   * The periods a person lived in a state in the year, each its first and last day of the year, from where they lived
   * (RESIDENCE): all of it in their state on December 31, or each period of their answers, from the day it starts to the
   * day before the next, the last to December 31. It reads the shared line that checks those answers first, for the
   * state's return (its refusals are in that state's words): an answer that doesn't hold leaves them missing (null), with why.
   */
  private periodsIn(person: EngineInput["people"][number], code: string): { periods: { first: number; last: number }[] | null; status: Status; reads: string[] } {
    const checkKey = this.key(person.id, ["line", ...splitLine(RESIDENCE.line)], code);
    const checked = this.node(checkKey);
    const reads = [checkKey];
    if (checked.value === null) return { periods: null, status: checked.status, reads };
    const count = Number((checked.value as Dec).toString());
    const answer = (id: string) => {
      const key = this.key(person.id, ["answer", id]);
      reads.push(key);
      return this.node(key).value;
    };
    // Each period's state and the day of the year it starts; the line has checked them, the last being the December 31 state's.
    const all =
      count === 1
        ? [{ state: person.province, first: 1 }]
        : RESIDENCE.periods.slice(0, count).map((period) => ({ state: answer(period.state) as string, first: "from" in period ? Number((answer(period.from) as Dec).toString()) : 1 }));
    const last = daysInYear(this.input.year);
    const periods = all.flatMap((period, index) => (period.state === code ? [{ first: period.first, last: index + 1 < all.length ? all[index + 1]!.first - 1 : last }] : []));
    return { periods, status: checked.status, reads };
  }

  /** The family facts: the same for both returns. */
  private familyValue(name: string): Node {
    const { family, year } = this.input;
    // A dependant born after December 31 (added while last year's return is prepared) isn't one for this year.
    const born = family.dependants.filter((dependant) => Number(dependant.birthDate.slice(0, 4)) <= year);
    const childrenUnder = (age: number) => Dec.of(born.filter((dependant) => year - Number(dependant.birthDate.slice(0, 4)) < age).length);
    switch (name) {
      case "maritalStatus":
        return {
          value: family.maritalStatus,
          status: family.maritalStatus === null ? "missing" : "complete",
          label: "Marital status on December 31",
          reads: [],
        };
      case "partnerInYear":
        return { value: this.input.people.length > 1, status: "complete", label: "Both returns are prepared together", reads: [] };
      case "filingStatus": {
        const status = family.filingStatus ?? null;
        return { value: status, status: status === null ? "missing" : "complete", label: "Filing status of a married couple", reads: [] };
      }
      case "dependants":
        return { value: Dec.of(born.length), status: "complete", label: "Dependants in the year", reads: [] };
      case "childrenUnder6":
        return { value: childrenUnder(6), status: "complete", label: "Dependants under 6 at the end of the year", reads: [] };
      case "childrenUnder7":
        return { value: childrenUnder(7), status: "complete", label: "Dependants under 7 at the end of the year", reads: [] };
      case "childrenUnder15":
        return { value: childrenUnder(15), status: "complete", label: "Dependants under 15 at the end of the year", reads: [] };
      case "childrenUnder17":
        return { value: childrenUnder(17), status: "complete", label: "Dependants under 17 at the end of the year", reads: [] };
      case "childrenUnder18":
        return { value: childrenUnder(18), status: "complete", label: "Dependants under 18 at the end of the year", reads: [] };
      case "childrenUnder19":
        return { value: childrenUnder(19), status: "complete", label: "Dependants under 19 at the end of the year", reads: [] };
      case "childMonthsUnder6": {
        // Some credits (Nova Scotia's and Prince Edward Island's amount for young children) count the months on whose
        // first day a child was born and not yet 6. One entry per dependant under 18, so a formula can also leave out
        // the child claimed as an eligible dependant.
        const items = born
          .filter((dependant) => year - Number(dependant.birthDate.slice(0, 4)) < 18)
          .map((dependant) => ({ label: `Months ${dependant.name} was under 6`, value: Dec.of(monthsUnder6(dependant.birthDate, year)) }));
        return { value: items.map((item) => item.value), status: "complete", label: "Months each dependant under 18 was under 6", reads: [], items };
      }
      default:
        throw new EngineError("ENGINE_NAME", `No family.${name}`);
    }
  }

  /** `state`: the state whose return the formula is worked out for, whose shared state lines and state facts it reads (`refKey`). */
  private formula(formula: Formula, personId: string, reads: string[], notes: string[], state?: ForState): Computed {
    const evaluate = (inner: Formula) => this.formula(inner, personId, reads, notes, state);
    switch (formula.kind) {
      case "number":
        return { value: Dec.from(formula.value), status: "complete" };
      case "string":
      case "boolean":
        return { value: formula.value, status: "complete" };
      case "ref": {
        const key = this.refKey(personId, formula.path, state, reads);
        reads.push(key);
        const node = this.node(key);
        return { value: node.value, status: node.status };
      }
      case "unary": {
        const operand = evaluate(formula.operand);
        if (operand.value === null) return MISSING;
        return { value: formula.op === "-" ? (operand.value as Dec).neg() : !(operand.value as boolean), status: operand.status };
      }
      case "binary": {
        const left = evaluate(formula.left);
        // `and` and `or` stop early, so a question behind a false condition is never asked.
        if (formula.op === "and" && left.value === false) return left;
        if (formula.op === "or" && left.value === true) return left;
        const right = evaluate(formula.right);
        if (left.value === null || right.value === null) return MISSING;
        return { value: binary(formula.op, left.value, right.value), status: worst(left.status, right.status) };
      }
      case "call": {
        if (formula.name === "unsupported") {
          notes.push(this.reasonWords(personId, (formula.args[0] as Extract<Formula, { kind: "string" }>).value, reads, state));
          return MISSING;
        }
        if (formula.name === "given") {
          // Whether the question has an answer, the person's or the spouse's: reading it asks it.
          const path = (formula.args[0] as Extract<Formula, { kind: "ref" }>).path;
          const key = this.refKey(personId, path, state, reads);
          reads.push(key);
          const whose = path[0] === "spouse" ? this.spouseOf(personId) : personId;
          const answers = whose === undefined ? undefined : this.input.answers[whose];
          return { value: answers?.[path[path.length - 1]!] !== undefined, status: "complete" };
        }
        if (formula.name === "stateMonths" || formula.name === "stateMonthsAway") {
          // The months of the year with at least that many days lived in the state of the return (or away from it, not
          // lived there), or all of a shorter one.
          const least = evaluate(formula.args[0]!);
          if (least.value === null) return MISSING;
          const days = Number((least.value as Dec).toString());
          if (!Number.isInteger(days) || days < 1 || days > 31) throw new EngineError("ENGINE_RULES", `${formula.name} takes a whole number of days from 1 to 31, not ${days}`);
          const key = this.refKey(personId, ["state", "monthDays"], state, reads);
          reads.push(key);
          const node = this.node(key);
          if (node.value === null) return { ...MISSING, status: worst(node.status, least.status) };
          const counted = (node.value as Dec[]).filter((lived, month) => {
            const length = new Date(Date.UTC(this.input.year, month + 1, 0)).getUTCDate();
            return (formula.name === "stateMonths" ? lived : Dec.of(length).sub(lived)).gte(Math.min(days, length));
          }).length;
          return { value: Dec.of(counted), status: worst(node.status, least.status) };
        }
        if (formula.name === "countIssuers") {
          // The list's values carry no issuer, so the slip box is read here, where its slips are.
          const key = this.key(personId, (formula.args[0] as Extract<Formula, { kind: "ref" }>).path);
          reads.push(key);
          const node = this.node(key);
          // A box a slip still needs (neededBoxes) has no value: its slips' amounts aren't all there yet.
          if (node.value === null) return MISSING;
          const issuers = new Set((node.items ?? []).filter((item) => !item.value.isZero()).map((item) => item.issuer!.trim().toLowerCase()));
          return { value: Dec.of(issuers.size), status: node.status };
        }
        if (formula.name === "anyYounger") {
          // The dependants on this one's return who are younger (a later birth date, or the same one and before it in the
          // year's order, as forms.ts lists a table's youngest first), youngest first: each one's line is read only while
          // none read before it is 1, so an older one's questions wait for the younger ones'.
          const id = (formula.args[0] as Extract<Formula, { kind: "ref" }>).path.slice(2).join(".");
          const self = this.input.family.dependants.find((each) => each.id === personId);
          if (self === undefined) throw new EngineError("ENGINE_RULES", "anyYounger is read in a line for each dependant");
          const claimed = this.dependantsOf(self.claimedBy ?? this.selfId());
          const at = claimed.indexOf(self);
          const younger = claimed
            .filter((each, index) => each.birthDate > self.birthDate || (each.birthDate === self.birthDate && index < at))
            .sort((one, two) => (one.birthDate === two.birthDate ? 0 : one.birthDate < two.birthDate ? 1 : -1));
          const statuses: Status[] = [];
          for (const each of younger) {
            const key = `${each.id}:line.${id}`;
            reads.push(key);
            const node = this.node(key);
            if (node.value === null) return MISSING;
            statuses.push(node.status);
            if (node.value instanceof Dec && node.value.eq(1)) return { value: Dec.of(1), status: worst(...statuses) };
          }
          return { value: Dec.of(0), status: worst(...statuses) };
        }
        if (formula.name === "sumBefore") {
          // The return's list of a dependant line holds one value per dependant on it, in the year's order: the values
          // before this dependant's are added up.
          const path = (formula.args[0] as Extract<Formula, { kind: "ref" }>).path;
          const key = this.key(personId, path);
          reads.push(key);
          const node = this.node(key);
          if (node.value === null) return MISSING;
          const index = node.reads.indexOf(`${personId}:line.${path.slice(2).join(".")}`);
          return { value: Dec.sum((node.value as Dec[]).slice(0, Math.max(0, index))), status: node.status };
        }
        if (formula.name === "sumWhere" || formula.name === "countWhere" || formula.name === "sumRoundedWhere") {
          // The amount box's slips, kept when their code box holds one of the codes.
          const amountKey = this.key(personId, (formula.args[0] as Extract<Formula, { kind: "ref" }>).path);
          const codePath = (formula.args[1] as Extract<Formula, { kind: "ref" }>).path;
          const codeBox = codePath[codePath.length - 1]!.slice("box".length);
          // A code in quotes, or a text fact's value (person.province): a fact not given yet leaves the sum missing.
          const named = formula.args.slice(2).map((arg) => (arg.kind === "string" ? arg.value : evaluate(arg)));
          if (named.some((each) => typeof each !== "string" && each.value === null)) return MISSING;
          const codes = named.map((each) => (typeof each === "string" ? each : String(each.value)));
          reads.push(amountKey, ...this.askedCode(personId, codePath));
          const node = this.node(amountKey);
          if (node.value === null) return MISSING;
          const kept = (node.items ?? []).filter((item) => codes.includes(item.boxes?.[codeBox] ?? ""));
          const status = worst(node.status, ...named.flatMap((each) => (typeof each === "string" ? [] : [each.status])));
          if (formula.name === "countWhere") return { value: Dec.of(kept.length), status };
          // sumRoundedWhere rounds each slip's amount to the dollar first, half up, as `round` does.
          const amounts = kept.map((item) => (formula.name === "sumRoundedWhere" ? item.value.roundTo(0, "HALF_UP") : item.value));
          return { value: Dec.sum(amounts), status };
        }
        if (formula.name === "otherStateTax" || formula.name === "otherStateIncome") return this.otherState(formula, personId, reads, notes, state);
        if (formula.name === "creditState" || formula.name === "creditStates") {
          // The states other than the return's that the slips name with an amount in either box (wages or tax withheld),
          // of those taxing its residents there.
          const amountKeys = formula.args.slice(0, 2).map((arg) => this.key(personId, (arg as Extract<Formula, { kind: "ref" }>).path));
          const codePath = (formula.args[2] as Extract<Formula, { kind: "ref" }>).path;
          const codeBox = codePath[codePath.length - 1]!.slice("box".length);
          reads.push(...amountKeys);
          const nodes = amountKeys.map((key) => this.node(key));
          if (nodes.some((node) => node.value === null) || state === undefined) return MISSING;
          const home = state.code;
          const taxing = (code: string) => {
            const work = this.rules.otherStates.get(code);
            return code !== home && work?.wages === "taxed" && !work.reciprocity.includes(home);
          };
          const named = nodes.flatMap((node) => (node.items ?? []).filter((item) => !item.value.isZero()).map((item) => item.boxes?.[codeBox] ?? ""));
          const codes = [...new Set(named.filter(taxing))].sort();
          return { value: formula.name === "creditStates" ? Dec.of(codes.length) : (codes[0] ?? ""), status: worst(...nodes.map((node) => node.status)) };
        }
        if (formula.name === "countFormsWithout") {
          // Each form once: a slip with a box numbered below the code box, with the slips of the same issuer holding none (a
          // W-2's second state line, read as a W-2 of boxes 15 to 20). Their order doesn't tell which form such a slip is
          // of (the slips read from one file are stored in no order: SUG-14150 F5), so it is of the issuer's one form, or
          // of its one form whose own line shows wages (the extra W-2 for more than four box 12 codes shows none), and
          // otherwise of any of its forms. The forms whose amount may not be known, whichever of them such a slip is of: a
          // line of it holding one of the codes has no amount box, or it holds none of the codes and shows wages (an
          // amount other than 0 in the amount box or a wages box of a line). A slip of an issuer with no form is one.
          const amountKey = this.key(personId, (formula.args[0] as Extract<Formula, { kind: "ref" }>).path);
          const wagesPaths = formula.args.slice(1, 4).map((arg) => (arg as Extract<Formula, { kind: "ref" }>).path);
          const codePath = (formula.args[4] as Extract<Formula, { kind: "ref" }>).path;
          const codeBox = codePath[codePath.length - 1]!.slice("box".length);
          const named = formula.args.slice(5).map((arg) => (arg.kind === "string" ? arg.value : evaluate(arg)));
          if (named.some((each) => typeof each !== "string" && each.value === null)) return MISSING;
          const codes = named.map((each) => (typeof each === "string" ? each : String(each.value)));
          const wagesKeys = wagesPaths.map((path) => this.key(personId, path));
          reads.push(amountKey, ...wagesKeys, ...this.askedCode(personId, codePath));
          const node = this.node(amountKey);
          const wagesNodes = wagesKeys.map((key) => this.node(key));
          if (node.value === null || wagesNodes.some((each) => each.value === null)) return MISSING;
          const slipType = this.rules.slips.get(codePath[codePath.length - 2]!)!;
          const before = Object.keys(slipType.boxes).filter((box) => Number.parseInt(box, 10) < Number.parseInt(codeBox, 10));
          const issuer = (name: string) => name.trim().toLowerCase();
          const amountBox = (formula.args[0] as Extract<Formula, { kind: "ref" }>).path.at(-1)!.slice("box".length);
          const wagesBoxes = wagesPaths.map((path) => path.at(-1)!.slice("box".length));
          const slips = this.input.slips.filter((each) => each.person === this.ownerOf(amountKey) && each.type === slipType.id);
          const first = (slip: (typeof slips)[number]) => before.some((box) => box in slip.boxes);
          type Line = { code: string; known: boolean; amount: Dec; wages: boolean };
          const boxOf = (slip: (typeof slips)[number], box: string) => (box in slip.boxes ? Dec.from(slip.boxes[box]!) : Dec.ZERO);
          const lineOf = (slip: (typeof slips)[number]): Line => ({
            code: slip.boxes[codeBox] ?? "", known: amountBox in slip.boxes, amount: boxOf(slip, amountBox), wages: wagesBoxes.some((box) => !boxOf(slip, box).isZero()),
          });
          const held = (line: Line) => codes.includes(line.code);
          const shows = (line: Line) => !line.amount.isZero() || line.wages;
          const issuers = new Map<string, { forms: (typeof slips)[number][]; rest: Line[] }>();
          for (const slip of slips) {
            const group = issuers.get(issuer(slip.issuer)) ?? { forms: [], rest: [] };
            if (first(slip)) group.forms.push(slip);
            else group.rest.push(lineOf(slip));
            issuers.set(issuer(slip.issuer), group);
          }
          const status = worst(node.status, ...wagesNodes.map((each) => each.status), ...named.flatMap((each) => (typeof each === "string" ? [] : [each.status])));
          let unknown = 0;
          for (const { forms, rest } of issuers.values()) {
            if (forms.length === 0) {
              unknown += rest.filter((line) => (held(line) ? !line.known : shows(line))).length;
              continue;
            }
            const earning = forms.filter((slip) => shows(lineOf(slip)));
            const owners = forms.length === 1 ? forms : earning.length === 1 ? earning : forms;
            for (const slip of forms) {
              const own = lineOf(slip);
              // The issuer's other slips it may hold, and whether it surely holds them (their one form).
              const may = owners.includes(slip) ? rest : [];
              const sure = owners.length === 1;
              // Every line holding one of the codes needs its amount box, the first or another (a W-2 with two New
              // Jersey lines); one of none of them and no wages (such as the extra W-2 for more than four box 12 codes)
              // adds nothing. A form holding none of the codes of its own may be left without one where it doesn't
              // surely hold the issuer's other slips.
              const coded = held(own) || (sure && may.some(held));
              if ([own, ...may].some((line) => held(line) && !line.known) || (!coded && [own, ...may.filter((line) => !held(line))].some(shows))) unknown++;
            }
          }
          return { value: Dec.of(unknown), status };
        }
        if (formula.name === "sumMinWhere") {
          // Each slip kept by its code gives the smaller of its two amount boxes; a slip without a box has 0 there.
          const [amountKey, capKey] = formula.args.slice(0, 2).map((arg) => this.key(personId, (arg as Extract<Formula, { kind: "ref" }>).path)) as [string, string];
          const capPath = (formula.args[1] as Extract<Formula, { kind: "ref" }>).path;
          const capBox = capPath[capPath.length - 1]!.slice("box".length);
          const codePath = (formula.args[2] as Extract<Formula, { kind: "ref" }>).path;
          const codeBox = codePath[codePath.length - 1]!.slice("box".length);
          const named = formula.args.slice(3).map((arg) => (arg.kind === "string" ? arg.value : evaluate(arg)));
          if (named.some((each) => typeof each !== "string" && each.value === null)) return MISSING;
          const codes = named.map((each) => (typeof each === "string" ? each : String(each.value)));
          reads.push(amountKey, capKey, ...this.askedCode(personId, codePath));
          const amount = this.node(amountKey);
          const cap = this.node(capKey);
          if (amount.value === null || cap.value === null) return MISSING;
          const capOf = (boxes: Record<string, string> | undefined) => (boxes && capBox in boxes ? Dec.from(boxes[capBox]!) : Dec.ZERO);
          const kept = (amount.items ?? []).filter((item) => codes.includes(item.boxes?.[codeBox] ?? ""));
          const status = worst(amount.status, cap.status, ...named.flatMap((each) => (typeof each === "string" ? [] : [each.status])));
          return { value: Dec.sum(kept.map((item) => Dec.min(item.value, capOf(item.boxes)))), status };
        }
        if (formula.name === "if") {
          const condition = evaluate(formula.args[0]!);
          if (condition.value === null) return MISSING;
          const branch = evaluate(formula.args[condition.value ? 1 : 2]!);
          return branch.value === null ? MISSING : { value: branch.value, status: worst(condition.status, branch.status) };
        }
        const args = formula.args.map(evaluate);
        if (args.some((arg) => arg.value === null)) return MISSING;
        return { value: call(formula.name, args.map((arg) => arg.value!)), status: worst(...args.map((arg) => arg.status)) };
      }
    }
  }

  /** The person a node key is of: `p2:W2.box16` is p2's. */
  private ownerOf(key: string): string {
    return key.slice(0, key.indexOf(":"));
  }

  /**
   * The hook through which a state's credit for tax paid to another state reads that state's tax (otherStateTax) or the
   * income it taxed (otherStateIncome; rules.ts StateReturn.creditHook): the line the other state's entry names, worked
   * out on the person's return of that state, when Taxi prepares one for them (state.kind there isn't "none", or a return
   * of that state is worked out on their side though it is "none": a joint one, as New York's Form IT-203 of a couple
   * where only the spouse had New York wages, its `files` line 1) and doesn't refuse it; otherwise the entry the credit's
   * form asks for it, read only then, so it is asked only where it counts, and missing until it is answered (never a 0
   * assumed). While that kind isn't worked out yet (where the person lived, not given yet: stateKind), neither is read:
   * the credit waits on it, and asks what it waits on. Whether Taxi refuses that return is read once, from its tax
   * line (which reads its refusals: rules.ts checkRuleSet), for the tax and the income alike, so a refused return gives
   * neither. Two returns whose credits read each other's tax wait on each other: that is refused on both, with the states
   * named, as no order of the states is assumed.
   */
  private otherState(formula: Extract<Formula, { kind: "call" }>, personId: string, reads: string[], notes: string[], state: ForState | undefined): Computed {
    const code = this.formula(formula.args[0]!, personId, reads, notes, state);
    if (code.value === null) return MISSING;
    const other = this.rules.states.find((each) => each.code === code.value && each.creditHook !== undefined);
    if (other !== undefined) {
      const kindKey = this.key(personId, ["state", "kind"], other.code);
      const taxKey = this.key(personId, ["line", ...splitLine(other.creditHook!.tax)]);
      const lineKey = formula.name === "otherStateTax" ? taxKey : this.key(personId, ["line", ...splitLine(other.creditHook!.income)]);
      reads.push(kindKey);
      this.hooks.push(taxKey);
      try {
        const kind = this.node(kindKey).value;
        if (kind === null) return MISSING;
        if (kind !== "none" || this.filesReturnOf(personId, other.code, reads)) {
          const tax = this.node(taxKey);
          // The tax line decides which is read, the line or the entry: it is read either way.
          reads.push(taxKey);
          // A return of the other state that Taxi refuses (a reason on the way to its tax line) is one it doesn't prepare:
          // both entries are asked, as for any other state's. But not where the two returns' credits read each other's
          // tax: that refusal stands on both.
          if (tax.value !== null || !this.refusedOn(taxKey) || this.crossCredits.has(taxKey)) {
            const node = lineKey === taxKey ? tax : this.node(lineKey);
            reads.push(lineKey);
            return { value: node.value, status: node.status };
          }
        }
      } catch (error) {
        if (!(error instanceof EngineError) || error.code !== "ENGINE_CYCLE") throw error;
        // Every credit on the way round reads a tax that waits on itself: each of those returns is refused.
        for (const each of this.hooks) this.crossCredits.add(each);
        const mine = this.rules.states.find((each) => each.code === (state === undefined ? undefined : this.wordsOf(personId, state)));
        notes.push(`Your ${mine?.name ?? "state"} return and your ${other.name} return each credit the tax of the other, so each waits on the other: Taxi doesn't work out which comes first, and doesn't prepare them`);
        return MISSING;
      } finally {
        this.hooks.pop();
      }
    }
    return this.formula(formula.args[1]!, personId, reads, notes, state);
  }

  /** Whether a return of the state is worked out on the person's side (one of its returns' `files` lines is 1). */
  private filesReturnOf(personId: string, code: string, reads: string[]): boolean {
    return this.rules.states
      .filter((each) => each.code === code)
      .some((each) => {
        const key = this.key(personId, ["line", ...splitLine(each.files)]);
        reads.push(key);
        const files = this.node(key).value;
        return files !== null && (files as Dec).eq(1);
      });
  }

  /** Whether a value, or one it read, says why it isn't worked out (an unsupported() reason). */
  private refusedOn(key: string): boolean {
    const seen = new Set<string>();
    const next = [key];
    while (next.length > 0) {
      const each = next.pop()!;
      if (seen.has(each)) continue;
      seen.add(each);
      const node = this.node(each);
      if ((node.notes?.length ?? 0) > 0) return true;
      next.push(...node.reads);
    }
    return false;
  }

  /** A code box's key, when it is a box the person picks (SlipType.asked, a 1099-R's CA5B): read, so the return names it. */
  private askedCode(personId: string, codePath: string[]): string[] {
    const slip = this.rules.slips.get(codePath[codePath.length - 2]!);
    return slip?.asked[codePath[codePath.length - 1]!.slice("box".length)] === undefined ? [] : [this.key(personId, codePath)];
  }

  /**
   * `viewer` is the person whose return is explained: the other person's values are named `spouse.`. A value read again
   * under another line of the same explanation shares the explanation written the first time (`explained`), so an
   * explanation is as big as the values it reads, not the paths to them: without it, a 2026 US return's Total payments
   * wrote out the tax on line 18 again under every line of Form 8880 that reads the tax left, up to hundreds of millions
   * of entries.
   */
  private explainKey(key: string, ref: string, viewer: string, explained: Map<string, Explanation>): Explanation {
    const known = explained.get(`${key} ${ref}`);
    if (known) return known;
    const node = this.node(key);
    const nameOf = (read: string) => {
      const colon = read.indexOf(":");
      if (colon < 0) return read; // a param: the same for everyone
      const owner = read.slice(0, colon);
      // A dependant's value is named by the dependant.
      const dependant = this.input.family.dependants.find((each) => each.id === owner);
      if (dependant) return `${dependant.name}: ${read.slice(colon + 1)}`;
      return `${owner === viewer ? "" : "spouse."}${read.slice(colon + 1)}`;
    };
    const inputs = node.items
      ? node.items.map((item) => ({ ref, label: item.label, value: item.value.toString(), status: "complete" as const, inputs: [] }))
      : node.reads.map((read) => this.explainKey(read, nameOf(read), viewer, explained));
    const explanation: Explanation = {
      ref,
      label: node.label,
      value: display(node.value),
      status: node.status,
      ...(node.formula === undefined ? {} : { formula: node.formula }),
      ...(node.source === undefined ? {} : { source: node.source }),
      ...(node.notes === undefined ? {} : { notes: node.notes }),
      inputs,
    };
    explained.set(`${key} ${ref}`, explanation);
    return explanation;
  }
}

/** An amount as Finish, the worksheet and a reason write one: $1,234.56. */
export function moneyText(value: Dec | null): string {
  if (value === null) return "an amount not worked out yet";
  const rounded = value.roundTo(2, "HALF_UP");
  const [whole, fraction = ""] = rounded.abs().toString().split(".");
  return `${rounded.isNegative() ? "-" : ""}$${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction.padEnd(2, "0")}`;
}

/** The months of the year on whose first day someone born on `birthDate` was born and not yet 6. */
function monthsUnder6(birthDate: string, year: number): number {
  const sixth = `${Number(birthDate.slice(0, 4)) + 6}${birthDate.slice(4)}`;
  return Array.from({ length: 12 }, (_, month) => `${year}-${String(month + 1).padStart(2, "0")}-01`).filter((first) => first >= birthDate && first < sixth).length;
}

/** The days of a year: 365, or 366 in a leap year. */
function daysInYear(year: number): number {
  return new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1 ? 366 : 365;
}

/** A date's day of its year (January 1 is 1), when it is a real 'YYYY-MM-DD' date of `year`; null otherwise. */
export function dayOfYear(date: string, year: number): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match || Number(match[1]) !== year) return null;
  const time = Date.UTC(year, Number(match[2]) - 1, Number(match[3]));
  if (new Date(time).toISOString().slice(0, 10) !== date) return null;
  return (time - Date.UTC(year, 0, 1)) / 86_400_000 + 1;
}

/** `T1.10100` → ["T1", "10100"]. */
function splitLine(id: string): string[] {
  return id.split(".");
}

/**
 * The state whose return a formula is worked out for: a shared state line's own state (`fixed`), or the state of the
 * folder a line is in, whose return each person reads the shared state lines of their side for (Evaluation.instanceFor).
 */
type ForState = { code: string; fixed: boolean };

/** Whether a name, read from a person's own side, is worked out for one state's return: a shared state line, or a state fact. */
function isStateBound(path: string[]): boolean {
  // Most names read aren't: their first parts say so before the name is joined.
  return path[0] === "state" || (path[0] === "line" && path[1] === "ST" && isSharedStateLine(path.slice(1).join(".")));
}

/** A name and the state of the return it is for, when it names one: `ST.ownWages@NJ` → ["ST.ownWages", "NJ"]. */
function atState(name: string): [string, string | undefined] {
  const at = name.indexOf("@");
  return at < 0 ? [name, undefined] : [name.slice(0, at), name.slice(at + 1)];
}

function display(value: Value): string | null {
  if (value === null) return null;
  if (value instanceof Dec) return value.toString();
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return value;
  if (value.length === 0 || value[0] instanceof Dec) return Dec.sum(value as Dec[]).toString();
  return "table";
}

function binary(op: BinaryOperator, left: Value, right: Value): Value {
  switch (op) {
    case "+":
      return (left as Dec).add(right as Dec);
    case "-":
      return (left as Dec).sub(right as Dec);
    case "*":
      return (left as Dec).mul(right as Dec);
    case "/":
      if ((right as Dec).isZero()) throw new EngineError("ENGINE_DIVISION", "A formula divided by zero");
      return (left as Dec).divideTo(right as Dec, DIVISION_SCALE, "HALF_UP");
    case "<":
      return (left as Dec).lt(right as Dec);
    case "<=":
      return (left as Dec).lte(right as Dec);
    case ">":
      return (left as Dec).gt(right as Dec);
    case ">=":
      return (left as Dec).gte(right as Dec);
    case "==":
    case "!=": {
      const same = left instanceof Dec ? left.eq(right as Dec) : left === right;
      return op === "==" ? same : !same;
    }
    case "and":
      return (left as boolean) && (right as boolean);
    case "or":
      return (left as boolean) || (right as boolean);
  }
}

function numbers(values: Value[]): Dec[] {
  return values.flatMap((value) => (Array.isArray(value) ? (value as Dec[]) : [value as Dec]));
}

function call(name: string, args: Value[]): Value {
  switch (name) {
    case "sum":
      return Dec.sum(numbers(args));
    case "min":
    case "max": {
      const all = numbers(args);
      if (all.length === 0) return Dec.ZERO;
      return name === "min" ? Dec.min(all[0]!, ...all.slice(1)) : Dec.max(all[0]!, ...all.slice(1));
    }
    case "count":
      return Dec.of((args[0] as Dec[]).length);
    case "countNonZero":
      return Dec.of((args[0] as Dec[]).filter((amount) => !amount.isZero()).length);
    case "round":
      // The CRA rounds half a cent up.
      return (args[0] as Dec).roundTo(args[1] === undefined ? 2 : Number((args[1] as Dec).toString()), "HALF_UP");
    case "clamp": {
      const [value, low, high] = args as Dec[];
      return Dec.min(Dec.max(value!, low!), high!);
    }
    case "floor":
      return (args[0] as Dec).floorToUnit(args[1] as Dec);
    case "bracket":
      return bracket(args[0] as BracketRow[], args[1] as Dec);
    case "tableTax": {
      const [rows, amount, limit, width, below, from, above] = args as [BracketRow[], Dec, Dec, Dec, Dec, Dec, Dec];
      return tableTax(rows, amount, { limit, width, below, from, above });
    }
    case "lowestSplit": {
      const [rows, total, first, second, limit, width, below, from, above] = args as [BracketRow[], Dec, Dec, Dec, Dec, Dec, Dec, Dec, Dec];
      return lowestSplit(rows, total, first, second, { limit, width, below, from, above });
    }
    case "step": {
      // Each row is "more than the row above, but not more than upTo", as the CRA's charts print it.
      const amount = args[1] as Dec;
      return (args[0] as BracketRow[]).find((row) => row.upTo === null || amount.lte(row.upTo))!.rate;
    }
    default:
      throw new EngineError("ENGINE_FUNCTION", `No function ${name}`);
  }
}

/**
 * A printed tax table built on a rate schedule (formulas tableTax and lowestSplit): under `limit`, rows `width` wide, each
 * taxed at its start plus `below` of income (rows from `from`: plus `above`), the first row 0, and `limit` itself a row
 * of its own, taxed the same way (the District of Columbia's table ends "100,000 - $ 6,901"); over `limit`, the schedule
 * on the amount itself. Every tax is rounded to the dollar, half up.
 */
interface TaxTable {
  limit: Dec;
  width: Dec;
  below: Dec;
  from: Dec;
  above: Dec;
}

/** The whole dollars around an amount that a table taxes the same: from `start` (null: every amount below) to `end`. */
interface TaxRun {
  start: Dec | null;
  end: Dec | null;
  tax: Dec;
}

const HALF = Dec.from("0.5");

/** An amount outside a function's domain is an error, never a guess. A Dec is always finite: it must be whole dollars. */
function wholeDollars(name: string, what: string, amount: Dec): void {
  if (!amount.isInteger()) throw new EngineError("ENGINE_FUNCTION", `${name} takes whole dollars: ${what} is ${amount.toString()}`);
}

/**
 * The table's shape, so that its tax never falls as the amount rises but once, from the limit's row to the schedule a
 * dollar over it (the row is taxed past its start, as the printed table is): whole-dollar rows from 0 to a limit that is
 * a whole number of rows (so every row is taxed below the limit), each taxed inside the row, on a schedule of
 * whole-dollar steps going up and rates of 0 or more, only its last row open (as the rules' own check of a schedule
 * says), whose tax never falls from one row to the next.
 */
function checkTable(name: string, rows: BracketRow[], table: TaxTable): void {
  wholeDollars(name, "the table's limit", table.limit);
  wholeDollars(name, "the table's rows' width", table.width);
  wholeDollars(name, "the table's change", table.from);
  const shape =
    table.width.isPositive() && table.limit.gte(table.width) && table.limit.isMultipleOf(table.width) && !table.from.isNegative() &&
    !table.below.isNegative() && table.below.lt(table.width) && !table.above.isNegative() && table.above.lt(table.width) &&
    rows.length > 0 &&
    rows.every((row, at) => (row.upTo === null) === (at === rows.length - 1) && !row.rate.isNegative() && !row.base?.isNegative() &&
      (row.upTo === null || (row.upTo.isInteger() && row.upTo.gt(at === 0 ? Dec.ZERO : rows[at - 1]!.upTo!))));
  if (!shape) throw new EngineError("ENGINE_FUNCTION", `${name} takes rows of a positive width to a limit of whole rows, taxed inside each row, on a schedule of whole-dollar steps going up and rates of 0 or more, only its last row open`);
  // A form's base for each row (bracket's first way): none may start below where the row before it ends.
  if (rows.every((row) => row.base !== undefined)) {
    let floor = Dec.ZERO;
    for (let at = 1; at < rows.length; at++) {
      const before = rows[at - 1]!;
      if (rows[at]!.base!.lt(before.base!.add(before.upTo!.sub(floor).mul(before.rate)))) throw new EngineError("ENGINE_FUNCTION", `${name} takes a schedule whose tax never falls: the row from ${before.upTo!.toString()} starts below the one before it`);
      floor = before.upTo!;
    }
  }
}

/** The run of a whole-dollar amount: its row to the limit (the limit's alone); over it, the amounts the schedule rounds to its tax. */
function taxRun(rows: BracketRow[], amount: Dec, table: TaxTable): TaxRun {
  if (amount.lt(table.width)) return { start: null, end: table.width.sub(1), tax: Dec.ZERO };
  if (amount.lte(table.limit)) {
    const start = amount.floorToUnit(table.width);
    const taxed = start.add(start.gte(table.from) ? table.above : table.below);
    return { start, end: start.lt(table.limit) ? start.add(table.width).sub(1) : start, tax: bracket(rows, taxed).roundTo(0, "HALF_UP") };
  }
  // The schedule's row the amount is in (more than `lower`, at most `upTo`), where each dollar adds `rate`.
  let lower = Dec.ZERO;
  let row = rows[rows.length - 1]!;
  for (const each of rows) {
    if (each.upTo === null || amount.lte(each.upTo)) {
      row = each;
      break;
    }
    lower = each.upTo;
  }
  const exact = bracket(rows, amount);
  const tax = exact.roundTo(0, "HALF_UP");
  const floor = Dec.max(table.limit.add(1), lower.add(1));
  if (row.rate.isZero()) return { start: floor, end: row.upTo, tax };
  // Half up, `tax` is every exact amount from tax - 0.5 up to, not including, tax + 0.5.
  const end = amount.add(tax.add(HALF).sub(exact).divideTo(row.rate, 0, "CEIL")).sub(1);
  const start = amount.sub(exact.sub(tax).add(HALF).divideTo(row.rate, 0, "FLOOR"));
  return { start: Dec.max(floor, start), end: row.upTo === null ? end : Dec.min(end, row.upTo), tax };
}

/**
 * A printed tax table's tax on a whole-dollar taxable income (cents are an error): under 0 it is taxed as 0; to the
 * limit, the tax on its row's start plus `below` (rows from `from`: plus `above`), the first row 0, the limit a row of
 * its own; over the limit, the rate schedule on the amount itself; rounded to the dollar, half up.
 */
export function tableTax(rows: BracketRow[], amount: Dec, table: TaxTable): Dec {
  wholeDollars("tableTax", "the amount", amount);
  checkTable("tableTax", rows, table);
  return taxRun(rows, amount, table).tax;
}

/**
 * The first column's share of a total split between two columns for the lowest total tableTax, exactly as if every
 * whole-dollar share were tried (the District of Columbia's Calculation J, line f: Taxi Lead's answers Q2 on SUG-11028 and
 * on SUG-12327's card 8bf58be8).
 *
 * Its domain, each thing outside it an error: the total is whole dollars, 0 or more; each column's amount is whole
 * dollars (under 0 for a loss). The first column takes a share from 0 to the total and the second the rest, so the two
 * shares add up to it; each column's taxable income is its amount less its share, floored at 0. Among shares of equal
 * total tax: the one whose taxable incomes are nearest equal, then the first column's smaller share. Every tax and every
 * distance is a Dec.
 *
 * It needn't try each share, and gives what trying each would:
 * - A total that covers both columns leaves both at 0 from the share `one` on: a tie, with nothing to search.
 * - Past lo or hi a column is already at 0, so going further raises only the other's taxable income and their distance,
 *   and its tax but where it falls, once: from the limit's row to a dollar over it. So the only share there that can win
 *   is the one that takes the other column a dollar over the limit.
 * - From lo to hi, a stretch over which each column keeps one rate and one place in the table repeats: one period on (a
 *   whole number of rows over which both rates give whole dollars), the total tax changes by the same whole number of
 *   dollars. If it rises, no share past the stretch's first period can be lowest; if it falls, none before its last; if
 *   it stays, the nearest share of the lowest tax to equal taxable incomes is within a period of the nearest share.
 * - What is left is tried in segments over which neither column's tax changes (a row of the table; over the limit, the
 *   dollars the schedule rounds to one tax), each at its share nearest equal taxable incomes.
 */
export function lowestSplit(rows: BracketRow[], total: Dec, first: Dec, second: Dec, table: TaxTable): Dec {
  wholeDollars("lowestSplit", "the total", total);
  if (total.isNegative()) throw new EngineError("ENGINE_FUNCTION", `lowestSplit splits a total of 0 or more: it is ${total.toString()}`);
  wholeDollars("lowestSplit", "the first column's amount", first);
  wholeDollars("lowestSplit", "the second column's amount", second);
  checkTable("lowestSplit", rows, table);
  const one = first.clampZero();
  const two = second.clampZero();
  if (total.gte(one.add(two))) return one;
  const lo = Dec.max(Dec.ZERO, total.sub(two));
  const hi = Dec.min(total, one);
  // A share s leaves the first column first - s and the second offset + s; their difference is twice the distance of s
  // from the share of equal taxable incomes, (first - offset) / 2.
  const offset = second.sub(total);
  const twiceEqual = first.sub(offset);
  const nearest = twiceEqual.divideTo(2, 0, "FLOOR");
  // The shares where a column enters a new stretch: the first's amount falls below a start, the second's reaches one.
  const cuts = [lo, hi.add(1)];
  for (const start of stretchStarts(rows, table)) cuts.push(first.sub(start).add(1), start.sub(offset));
  const ends = cuts.filter((cut) => cut.gte(lo) && cut.lte(hi.add(1))).sort((x, y) => (x.lt(y) ? -1 : x.gt(y) ? 1 : 0));
  const tried: [Dec, Dec][] = [];
  for (let at = 0; at + 1 < ends.length; at++) {
    const from = ends[at]!;
    const to = ends[at + 1]!.sub(1);
    if (to.lt(from)) continue;
    const columnOne = stretch(rows, first.sub(from), table);
    const columnTwo = stretch(rows, offset.add(from), table);
    const period = lcm(columnOne.period, columnTwo.period);
    let [low, high] = [from, to];
    if (to.sub(from).gt(Dec.of(2n * period))) {
      const change = columnTwo.rate.sub(columnOne.rate).mul(Dec.of(period));
      if (change.isPositive()) high = from.add(Dec.of(period - 1n));
      else if (change.isNegative()) low = to.sub(Dec.of(period - 1n));
      else {
        const centre = Dec.min(Dec.max(nearest, from), to);
        low = Dec.max(from, centre.sub(Dec.of(period)));
        high = Dec.min(to, centre.add(Dec.of(period)));
      }
    }
    tried.push([low, high]);
  }
  // A table whose rates repeat too slowly to leave few shares to try is an error, never a guess.
  const shares = Dec.sum(tried.map(([low, high]) => high.sub(low).add(1)));
  if (shares.gt(MAX_SHARES)) throw new EngineError("ENGINE_FUNCTION", `lowestSplit would try ${shares.toString()} shares, more than ${MAX_SHARES}: its table's rates repeat too slowly`);
  let best: Best | undefined;
  for (const [low, high] of tried) best = sweep(rows, table, first, offset, twiceEqual, nearest, low, high, best);
  // Past hi (or lo), the share that takes the second (or first) column a dollar over the limit, where the tax falls.
  const over = table.limit.add(1);
  for (const share of [first.sub(over), over.sub(offset)]) {
    if (share.isNegative() || share.gt(total) || (share.gte(lo) && share.lte(hi))) continue;
    const taxable = [first.sub(share).clampZero(), offset.add(share).clampZero()] as const;
    const tax = taxRun(rows, taxable[0], table).tax.add(taxRun(rows, taxable[1], table).tax);
    const distance = taxable[0].sub(taxable[1]).abs();
    // The sweep's distance is the columns' before flooring (the same in lo to hi, but where a column is under 0).
    const ahead = first.sub(best!.share).clampZero().sub(offset.add(best!.share).clampZero()).abs();
    if (tax.lt(best!.tax) || (tax.eq(best!.tax) && (distance.lt(ahead) || (distance.eq(ahead) && share.lt(best!.share))))) best = { tax, share, distance };
  }
  return best!.share;
}

/** lowestSplit's best share so far: its total tax and its taxable incomes' difference. */
interface Best {
  tax: Dec;
  share: Dec;
  distance: Dec;
}

/** Tries the shares from low to high in segments over which neither column's tax changes; an equal later share loses. */
function sweep(rows: BracketRow[], table: TaxTable, first: Dec, offset: Dec, twiceEqual: Dec, nearest: Dec, low: Dec, high: Dec, best: Best | undefined): Best {
  let runOne = taxRun(rows, first.sub(low), table);
  let runTwo = taxRun(rows, offset.add(low), table);
  for (let share = low; ; ) {
    let end = high;
    if (runOne.start !== null) end = Dec.min(end, first.sub(runOne.start));
    if (runTwo.end !== null) end = Dec.min(end, runTwo.end.sub(offset));
    const tax = runOne.tax.add(runTwo.tax);
    const pick = Dec.min(Dec.max(nearest, share), end);
    const distance = twiceEqual.sub(pick.mul(2)).abs();
    if (!best || tax.lt(best.tax) || (tax.eq(best.tax) && distance.lt(best.distance))) best = { tax, share: pick, distance };
    share = end.add(1);
    if (share.gt(high)) return best;
    if (runOne.start !== null && first.sub(share).lt(runOne.start)) runOne = taxRun(rows, first.sub(share), table);
    if (runTwo.end !== null && offset.add(share).gt(runTwo.end)) runTwo = taxRun(rows, offset.add(share), table);
  }
}

/**
 * The amounts from which a column's tax may change rate or period: the first row, the table's change, the limit's row
 * and the dollar over it, and each step of the schedule (in the table, the rows around it, as a row is taxed past its
 * start). More is safe.
 */
function stretchStarts(rows: BracketRow[], table: TaxTable): Dec[] {
  const change = table.from.isMultipleOf(table.width) ? table.from : table.from.floorToUnit(table.width).add(table.width);
  const starts = [table.width, change, table.limit, table.limit.add(1)];
  for (const row of rows) {
    if (row.upTo === null) continue;
    if (row.upTo.lt(table.limit)) {
      const around = row.upTo.floorToUnit(table.width);
      starts.push(around, around.add(table.width));
    } else starts.push(row.upTo.add(1));
  }
  return starts;
}

/**
 * The rate and period of the stretch an amount is in: one period on, its tax is rate × period dollars more. In the
 * table's first row (and below it) 0 every dollar; in the table, a whole number of rows; over the limit, the dollars over
 * which the rate gives whole dollars.
 */
function stretch(rows: BracketRow[], amount: Dec, table: TaxTable): { rate: Dec; period: bigint } {
  if (amount.lt(table.width)) return { rate: Dec.ZERO, period: 1n };
  const inTable = amount.lte(table.limit);
  const start = amount.floorToUnit(table.width);
  const taxed = inTable ? start.add(start.gte(table.from) ? table.above : table.below) : amount;
  const row = rows.find((each) => each.upTo === null || taxed.lte(each.upTo))!;
  const denominator = pow10(row.rate.scale) / gcd(row.rate.mantissa < 0n ? -row.rate.mantissa : row.rate.mantissa, pow10(row.rate.scale));
  return { rate: row.rate, period: inTable ? lcm(denominator, table.width.mantissa) : denominator };
}

function gcd(x: bigint, y: bigint): bigint {
  while (y !== 0n) [x, y] = [y, x % y];
  return x === 0n ? 1n : x;
}

function lcm(x: bigint, y: bigint): bigint {
  return (x / gcd(x, y)) * y;
}

/** The most shares lowestSplit tries: for DC's table at most about 25,000 (32 stretches of at most 801), whatever the total. */
const MAX_SHARES = 1_000_000;

/** Progressive tax: each bracket's rate on the part of the amount inside it, or the form's base and one rate. */
export function bracket(rows: BracketRow[], amount: Dec): Dec {
  if (rows.every((row) => row.base !== undefined)) {
    let floor = Dec.ZERO;
    for (const row of rows) {
      if (row.upTo === null || amount.lte(row.upTo)) return row.base!.add(Dec.max(amount.sub(floor), Dec.ZERO).mul(row.rate));
      floor = row.upTo;
    }
  }
  let total = Dec.ZERO;
  let floor = Dec.ZERO;
  for (const row of rows) {
    if (!amount.gt(floor)) break;
    const top = row.upTo === null ? amount : Dec.min(amount, row.upTo);
    total = total.add(top.sub(floor).mul(row.rate));
    if (row.upTo === null) break;
    floor = row.upTo;
  }
  return total;
}

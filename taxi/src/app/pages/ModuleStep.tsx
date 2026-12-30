import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ChevronRight, FileUp, PencilLine, Plus } from "lucide-react";
import { OUTSIDE_US, canPrepare, fullStop, isAsked, leftInModule, partApplies, routes, yearName, type Country, type Estimate, type Slip, type SlipList, type Step, type TaxYear } from "#shared";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Label } from "@/components/ui/label.tsx";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select.tsx";
import { cn } from "@/lib/utils.ts";
import { ApiError, apiRequest, describeError, fieldIssues } from "../api/client.ts";
import { useMe } from "../auth/AuthProvider.tsx";
import { AmountField, cleanAmount } from "../components/AmountField.tsx";
import { Banner, RefusedBanner, ResourceView } from "../components/Feedback.tsx";
import { OriginalFile, SlipBoxTable, SlipForm, slipChange, useAskedBoxes, type SlipFormHost, type SlipValues } from "../components/SlipForm.tsx";
import { StepLayout } from "../components/StepLayout.tsx";
import { SuggestionNote } from "../components/SuggestionNote.tsx";
import { stepPath, useReturn, useYear } from "../components/YearFrame.tsx";
import { formatMoney } from "../lib/format.ts";
import { saveAnswersFor } from "../lib/saveAnswers.ts";
import { uploadFile, uploadType } from "../lib/upload.ts";
import { useResource } from "../lib/useResource.ts";
import { useEstimate, useSlips } from "../lib/useYearData.ts";
import { fromCanadianReturn, fromUsReturn } from "../shared/crossBorder.ts";
import { Dec } from "../shared/engine/decimal.ts";
import { Evaluation } from "../shared/engine/evaluate.ts";
import { documentName, type Question } from "../shared/engine/rules.ts";
import { rulesFor } from "../shared/rules/index.ts";

// Steps 3 to 5, `/returns/:year/:personId/{income,deductions,credits}`: one part of the open return, built from the
// questions of that module in the year's rules (questions.yaml). "On your return" holds what the person has: a kind of
// income or expense shown by a slip (the slips found, each opening into its boxes to change; a yes without one is
// missing, to upload right there), an amount to enter, or something the app doesn't handle yet (named, never ignored).
// "Add to your return" lists the rest of the module. Saving records what isn't on the return as none (no, or 0). An
// amount left empty on the return is left unanswered, never 0 (SUG-10053): 0 is an answer, typed. A choice of the
// module's own (Schedule 3-A's lines 7 and 8, where a No declines a benefit), and an amount the return asks for as a
// figure (`required`: the part of a code G rollover that went to a Roth IRA), are on the return while the return asks
// them, and are never saved until they are given.
// "From your slips" shows the module's amounts the slips already claim (rule lines with this `module`).

export type ReturnModule = "income" | "deductions" | "credits";

const MODULE_PAGES: Record<ReturnModule, { title: string; about: string; next: Step }> = {
  income: { title: "Income", about: "What you earned in the year: from work, savings and investments, and anything else.", next: "deductions" },
  deductions: { title: "Deductions", about: "Amounts that lower your taxable income.", next: "credits" },
  credits: { title: "Credits", about: "Amounts that lower the tax on your income.", next: "confirm" },
};

/**
 * slip: shown by its slips. amount: an amount to enter (one `required` is on the return while asked, like a choice).
 * group: yes/no, then its parts. fact: yes/no, with a note. choice: one of its options, to choose.
 */
type ItemKind = "slip" | "amount" | "group" | "fact" | "choice";
interface Item {
  question: Question;
  kind: ItemKind;
}

const kindOf = (question: Question, parts: Question[]): ItemKind =>
  question.type === "money" ? "amount" : question.type === "choice" ? "choice" : question.slip ? "slip" : parts.length > 0 ? "group" : "fact";

/** A slip form in a card, by its key (`slip:<id>` for a slip's own, `new:<question>` for one adding a slip): its page host. */
type HostOf = (key: string) => SlipFormHost;

/**
 * What was changed in the form and not saved yet: each value with the stored facts it was changed from (`basis`, as
 * JSON). What the form showed isn't compared: it may be worked out (a group shown because its parts are answered) or
 * suggested from documents, and change without anyone changing the answer.
 */
interface Draft {
  added: Record<string, { basis: string; to: boolean }>;
  amounts: Record<string, { basis: string; to: string }>;
}

/**
 * The form's values from what is stored, with the changes not saved put back where the stored facts they were made
 * from are unchanged; a change whose answer was saved otherwise meanwhile gives way to it, and is dropped.
 */
function withDraft<T>(shown: Record<string, T>, changes: Record<string, { basis: string; to: T }>, basisOf: (id: string) => string): Record<string, T> {
  const values = { ...shown };
  for (const [id, change] of Object.entries(changes)) {
    if (id in shown && basisOf(id) === change.basis) values[id] = change.to;
    else delete changes[id];
  }
  return values;
}

/**
 * The amounts a request leaves unanswered, as the form shows them: empty (`amounts`), and an amount's own card on the
 * return (`added`, with what its place will rest on once saved: no answer). Started again from what is stored, the form
 * would put a starting amount suggested from documents in the field as if it were the answer, and the card back among
 * those to add.
 */
interface Emptied {
  amounts: string[];
  added: Record<string, string>;
}

/**
 * What a request sends: the draft's entries (each change makes a new entry, so one changed since isn't among them), and
 * the amounts it leaves empty.
 */
type Sent = Draft & { emptied: Emptied };

const sentOf = (draft: Draft, emptied: Emptied): Sent => ({ added: { ...draft.added }, amounts: { ...draft.amounts }, emptied });

/**
 * Once the answers a request sent are saved, its entries are no longer changes; an entry changed since stays. The
 * amounts it left unanswered stay as they were shown, while nothing is stored for them.
 */
function clearSent(draft: Draft, sent: Sent) {
  for (const [id, entry] of Object.entries(sent.added)) if (draft.added[id] === entry) delete draft.added[id];
  for (const [id, entry] of Object.entries(sent.amounts)) if (draft.amounts[id] === entry) delete draft.amounts[id];
  for (const id of sent.emptied.amounts) if (!(id in draft.amounts)) draft.amounts[id] = { basis: JSON.stringify(null), to: "" };
  for (const [id, basis] of Object.entries(sent.emptied.added)) if (!(id in draft.added)) draft.added[id] = { basis, to: true };
}

type RequestState = { status: "idle" | "working" } | { status: "error"; error: unknown };

/** The module's request, held by ModuleStep: the form below starts again whenever the year changes, the request goes on. */
interface Requests {
  state: RequestState;
  /** The fields changed since the last request started (`answers.<question>`): a refusal no longer shows at them. */
  edited: ReadonlySet<string>;
  edit: (path: string) => void;
  /**
   * Runs one request, which may make several calls; the form is locked until it ends. `answered` keeps the year each
   * call answered with: the last one is applied when the request ends, even if a later call failed, so the next save
   * isn't refused as stale. With `thenNext`, a request that succeeded goes on to the next step. Answers whether every
   * call succeeded. One asked for while another runs sends nothing and answers false: a second click before the page
   * has rendered the first's lock (a double click) would send the same revision again, and be refused as stale.
   */
  run: (calls: (answered: (year: TaxYear) => TaxYear) => Promise<void>, options?: { thenNext?: boolean }) => Promise<boolean>;
  /** A request refused before it was sent. */
  fail: (error: unknown) => void;
  /** Loads the year again, and clears what the last request said. */
  reload: () => void;
}

/** The slip forms in the cards, by key: which cards have one open to add a slip, what each holds, and why its save failed. */
interface SlipForms {
  entering: ReadonlySet<string>;
  setEntering: (question: string, open: boolean) => void;
  values: Record<string, SlipValues>;
  errors: Record<string, unknown>;
  /** Keeps a form's values; undefined forgets them and its error. */
  keep: (key: string, values: SlipValues | undefined) => void;
  fail: (key: string, error: unknown) => void;
  /** How many times the page has sent each form's values itself (`SlipFormHost.sent`). */
  sent: Record<string, number>;
  /** The page sends a form's values: none of its fields is changed since, in the values kept and on screen. */
  send: (key: string) => void;
}

/**
 * What the page points at: a question to go to (from the banner, or a choice or an amount Save and continue found not
 * given), and the questions marked as still to answer. Kept by ModuleStep, as the form starts again once the year it
 * saved comes back.
 */
interface Pointing {
  toAnswer: ReadonlySet<string>;
  /** Goes to a question's field (or its card, or its button to add it), marking `mark` as still to answer. */
  point: (target: string, mark?: string[]) => void;
  /** The question to go to, once: the form calls it after it is shown. */
  take: () => string | null;
}

export function ModuleStep({ module }: { module: ReturnModule }) {
  const { year, replace, reload } = useYear();
  const { person } = useReturn();
  const navigate = useNavigate();
  const estimate = useEstimate();
  const slips = useSlips();
  // Kept here, as the form below starts again whenever the year changes (a slip saved, or an upload finishing on another
  // step): which slips were closed (they start open), what was changed and not saved yet, the request running or how
  // the last one ended, what an upload in a card said, and the choices and amounts to point at. This step is mounted
  // once per return and module, so each has its own.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [toAnswer, setToAnswer] = useState<ReadonlySet<string>>(new Set());
  const pointAt = useRef<string | null>(null);
  const draft = useRef<Draft>({ added: {}, amounts: {} });
  const [note, setNote] = useState<string | null>(null);
  const [request, setRequest] = useState<RequestState>({ status: "idle" });
  // Whether a request is running, known at once: `request` says so only from the next render.
  const running = useRef(false);
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const slipValues = useRef<Record<string, SlipValues>>({});
  const [slipErrors, setSlipErrors] = useState<Record<string, unknown>>({});
  const [slipSends, setSlipSends] = useState<Record<string, number>>({});
  const [entering, setEntering] = useState<ReadonlySet<string>>(new Set());
  const slipForms: SlipForms = {
    entering,
    setEntering: (question, open) =>
      setEntering((current) => {
        const next = new Set(current);
        if (open) next.add(question);
        else next.delete(question);
        return next;
      }),
    values: slipValues.current,
    errors: slipErrors,
    keep(key, values) {
      if (values) {
        slipValues.current[key] = values;
        return;
      }
      delete slipValues.current[key];
      setSlipErrors(({ [key]: _forgotten, ...others }) => others);
    },
    fail: (key, error) => setSlipErrors((current) => ({ ...current, [key]: error })),
    sent: slipSends,
    send(key) {
      const values = slipValues.current[key];
      if (values) slipValues.current[key] = { ...values, edited: [] };
      setSlipSends((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
    },
  };
  const requests: Requests = {
    state: request,
    edited,
    edit: (path) => setEdited((current) => (current.has(path) ? current : new Set(current).add(path))),
    async run(calls, { thenNext = false } = {}) {
      if (running.current) return false;
      running.current = true;
      const last: { year: TaxYear | null } = { year: null };
      setRequest({ status: "working" });
      setEdited(new Set());
      setNote(null);
      try {
        await calls((answered) => (last.year = answered));
        setRequest({ status: "idle" });
        if (last.year) replace(last.year);
        if (thenNext) navigate(stepPath(year.key, person.id, MODULE_PAGES[module].next));
        return true;
      } catch (error) {
        setRequest({ status: "error", error });
        if (last.year) replace(last.year);
        return false;
      } finally {
        running.current = false;
      }
    },
    fail: (error) => setRequest({ status: "error", error }),
    reload() {
      setRequest({ status: "idle" });
      reload();
    },
  };
  const pointing: Pointing = {
    toAnswer,
    point(target, mark = []) {
      pointAt.current = target;
      // Shown again even when nothing new is marked, so the form below goes to it.
      setToAnswer((current) => new Set([...current, ...mark]));
    },
    take() {
      const target = pointAt.current;
      pointAt.current = null;
      return target;
    },
  };
  const toggle = (id: string) =>
    setClosed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const { adult } = useReturn();
  // Income in a year the profile also has for the other country: its amounts for this return's foreign income. A US
  // return asks about Canadian income only of someone living outside the United States.
  const otherReturn = module === "income" && year.otherKey !== null && (year.country === "ca" || adult.province === OUTSIDE_US);
  return (
    <StepLayout step={module} title={MODULE_PAGES[module].title}>
      <p className="-mt-3 text-sm text-muted-foreground">{MODULE_PAGES[module].about}</p>
      {otherReturn ? <FromOtherReturn otherKey={year.otherKey!} requests={requests} /> : null}
      <ResourceView resource={estimate}>
        {(answers) => (
          <ResourceView resource={slips}>
            {(slipList) => (
              <ModuleForm
                key={year.revision}
                module={module}
                estimate={answers}
                slips={slipList}
                closed={closed}
                onToggle={toggle}
                pointing={pointing}
                draft={draft.current}
                requests={requests}
                slipForms={slipForms}
                note={note}
                onNote={setNote}
              />
            )}
          </ResourceView>
        )}
      </ResourceView>
    </StepLayout>
  );
}

function ModuleForm({
  module,
  estimate,
  slips,
  closed,
  onToggle,
  pointing,
  draft,
  requests,
  slipForms,
  note,
  onNote,
}: {
  module: ReturnModule;
  estimate: Estimate;
  slips: SlipList;
  /** The slips closed: each starts open, to check and change. */
  closed: ReadonlySet<string>;
  onToggle: (slipId: string) => void;
  pointing: Pointing;
  draft: Draft;
  requests: Requests;
  slipForms: SlipForms;
  /** What the last upload in a card said, when its file wasn't read into slips. */
  note: string | null;
  onNote: (note: string | null) => void;
}) {
  const me = useMe();
  const { year } = useYear();
  const { person } = useReturn();
  const editable = canPrepare(me);
  const rules = rulesFor(year.country, year.year)!;
  const given = estimate.input.answers[person.id] ?? {};
  const result = estimate.result.people.find((each) => each.personId === person.id);
  const reached = new Set(result?.questions ?? []);
  const slipsOf = (type: string) => slips.slips.filter((slip) => slip.personId === person.id && slip.type === type);
  const evaluation = useMemo(() => new Evaluation(rules, estimate.input), [rules, estimate.input]);
  /** A starting amount the rules work out from documents (receipts, a notice of assessment), when there is one. */
  const suggestionOf = (question: Question): string | null => {
    if (!question.suggest || !result) return null;
    const value = evaluation.line(person.id, question.suggest).value;
    return value && !value.isZero() ? value.toString() : null;
  };
  /**
   * What each option of a choice comes to on this return, where the rules say (the tuition a student can transfer), with
   * the page's answers as a save would store them: an amount typed on the page and not saved yet counts.
   */
  const optionAmountsOf = (question: Question): Record<string, string> => {
    if (!question.optionAmounts || !result) return {};
    try {
      const mine: Record<string, string | boolean> = { ...given };
      for (const [id, value] of Object.entries(answersToSave()[person.id]!)) {
        if (value === null) delete mine[id];
        else mine[id] = value;
      }
      const onScreen = new Evaluation(rules, { ...estimate.input, answers: { ...estimate.input.answers, [person.id]: mine } });
      return Object.fromEntries(
        Object.entries(question.optionAmounts).flatMap(([option, formula]) => {
          const { value } = onScreen.evaluate(person.id, formula);
          return value instanceof Dec ? [[option, formatMoney(value.toString())]] : [];
        }),
      );
    } catch {
      return {};
    }
  };
  const receiptsOf = (question: Question) => (question.receipts ? slipsOf(question.receipts) : []);
  const partsOf = (question: Question) => [...rules.questions.values()].filter((part) => part.parent === question.id);
  /**
   * A group the rules put on the return themselves: they ask its parts without asking whether it applies (a W-2 with
   * box 12, code W, says there is an HSA). It is on the return, and can't be taken off while the documents say so.
   */
  const putOn = (question: Question) => !reached.has(question.id) && partsOf(question).some((part) => reached.has(part.id));
  const items: Item[] = [...rules.questions.values()]
    .filter((question) => question.module === module && question.parent === undefined)
    // Only what the return reads: an answer to a question it no longer reads (holding crypto-assets, once a disposition
    // is on the return or the person has left Quebec) changes nothing, so the question isn't asked again.
    .filter((question) => isAsked(question, reached) || putOn(question))
    .map((question) => ({ question, kind: kindOf(question, partsOf(question)) }));
  const parts = items.filter((item) => item.kind === "group").flatMap((item) => partsOf(item.question));

  const [shown] = useState(() => ({
    added: Object.fromEntries(
      items.map(({ question, kind }) => {
        const answer = given[question.id];
        if (kind === "slip") return [question.id, slipsOf(question.slip!).length > 0 || answer === true];
        // A choice isn't something to add: it is on the return while the return asks it.
        if (kind === "choice") return [question.id, true];
        // An amount the return asks for as a figure is on it while asked, like a choice; any other once it holds an
        // amount, documents show it, or they suggest one.
        if (kind === "amount") return [question.id, question.required === true || (typeof answer === "string" && Number(answer) !== 0) || receiptsOf(question).length > 0 || (answer === undefined && suggestionOf(question) !== null)];
        // A group with documents added to one of its parts (a 1099-NEC for the business) is on the return until it is
        // answered otherwise.
        if (kind === "group" && putOn(question)) return [question.id, true];
        if (kind === "group" && answer === undefined) return [question.id, partsOf(question).some((part) => receiptsOf(part).length > 0)];
        return [question.id, answer === true];
      }),
    ) as Record<string, boolean>,
    amounts: Object.fromEntries([
      ...items
        .filter((item) => item.kind === "amount")
        .map(({ question }) => {
          const answer = given[question.id];
          // Not answered yet: start from what the documents show.
          if (answer === undefined) return [question.id, suggestionOf(question) ?? ""];
          // A stored 0 is none for a card not on the return, and an answer, shown as 0, for one that is (asked as a
          // figure, or shown by receipts): saved untouched, it stays 0.
          const onReturn = question.required === true || receiptsOf(question).length > 0;
          return [question.id, typeof answer === "string" && (Number(answer) !== 0 || onReturn) ? answer : ""];
        }),
      // A choice of the module's own: as chosen, or not chosen yet.
      ...items.filter((item) => item.kind === "choice").map(({ question }) => [question.id, typeof given[question.id] === "string" ? given[question.id] : ""]),
      // A group's parts: an amount or percent as entered, 0 too (an answer: saved untouched, it stays 0), a choice as
      // chosen; not answered yet, an amount starts from what the documents show (the qualified tips on the W-2).
      ...parts.map((part) => {
        const answer = given[part.id];
        if (answer === undefined) return [part.id, suggestionOf(part) ?? ""];
        return [part.id, typeof answer === "string" ? answer : ""];
      }),
    ]) as Record<string, string>,
  }));
  /**
   * What an item's place on the return rests on: its answer, a group's parts' answers, and the slips or receipts
   * showing it; as stored, or as it will be once a save is done (`stored`, and a slip it removes).
   */
  const addedBasis = (id: string, stored: Record<string, string | boolean> = given, removed?: Slip) => {
    const item = items.find((each) => each.question.id === id);
    if (!item) return "";
    const { question, kind } = item;
    const parts = kind === "group" ? partsOf(question).map((part) => stored[part.id] ?? null) : [];
    const showing = (kind === "slip" ? slipsOf(question.slip!) : receiptsOf(question)).filter((slip) => slip.id !== removed?.id);
    return JSON.stringify([stored[id] ?? null, ...parts, showing.length]);
  };
  /** An amount rests on its answer alone: a starting amount suggested from documents isn't one. */
  const amountBasis = (id: string) => JSON.stringify(given[id] ?? null);
  const [added, setAdded] = useState(() => withDraft(shown.added, draft.added, addedBasis));
  const [amounts, setAmounts] = useState(() => withDraft(shown.amounts, draft.amounts, amountBasis));
  const setAddedOf = (id: string, value: boolean) => {
    setAdded((current) => ({ ...current, [id]: value }));
    draft.added[id] = { basis: addedBasis(id), to: value };
    requests.edit(`answers.${id}`);
  };
  const setAmountOf = (id: string, value: string) => {
    setAmounts((current) => ({ ...current, [id]: value }));
    draft.amounts[id] = { basis: amountBasis(id), to: value };
    requests.edit(`answers.${id}`);
  };
  /**
   * Whether a line of the rules isn't zero with a group's card as it is on screen (its parts as typed or chosen, and the
   * page's other yes/no items as they are: adding a business shows the tips card's business tips), for a part asked only
   * then: it shows as soon as it applies. A part left empty, or an amount that isn't one yet, is unanswered, as it is
   * saved: a line that can't be worked out yet shows it.
   */
  const lineOnScreen = (group: Question, line: string) => {
    const yesOrNo = items.filter(({ kind }) => kind === "group" || kind === "fact").map(({ question }): [string, boolean] => [question.id, added[question.id] === true]);
    const answers: Record<string, string | boolean> = { ...given, ...Object.fromEntries(yesOrNo), [group.id]: added[group.id] === true };
    for (const part of partsOf(group)) {
      const value = part.type === "choice" ? (amounts[part.id] ?? "") : cleanAmount(amounts[part.id] ?? "");
      if (part.type === "choice" ? value !== "" : /^-?\d+(\.\d+)?$/.test(value)) answers[part.id] = value;
      else delete answers[part.id];
    }
    try {
      const value = new Evaluation(rules, { ...estimate.input, answers: { ...estimate.input.answers, [person.id]: answers } }).line(person.id, line).value;
      return !(value instanceof Dec) || !value.isZero();
    } catch {
      return true;
    }
  };
  /**
   * A group's parts that apply: one asked only for some options of a choice waits for that choice (and goes when the
   * choice does), and one asked only when a line isn't zero waits for it.
   */
  const shownPartsOf = (question: Question) =>
    partsOf(question).filter((part) => partApplies(rules, part, (id) => amounts[id] ?? "", (line) => lineOnScreen(question, line)));

  /**
   * A choice as saved: the option made. A choice not made is left unanswered, so the step says so: never none. One
   * stored and set back to "Choose…" is cleared (null), so the field and what is stored agree.
   */
  const choiceToSave = (id: string): [string, string | null][] => (amounts[id] ? [[id, amounts[id]!]] : id in given ? [[id, null]] : []);

  /**
   * An amount as saved: as entered, 0 included. One left empty is left unanswered, so the step says so: never 0 (an
   * empty card would add nothing without a word, SUG-10053). One stored and emptied is cleared (null), as a choice is.
   */
  const amountToSave = (id: string): [string, string | null][] => {
    const value = cleanAmount(amounts[id] ?? "");
    return value ? [[id, value]] : id in given ? [[id, null]] : [];
  };

  /** Every item of the module: on the return or not (none). A kind of income its slips already show isn't asked. */
  const answersToSave = () => ({
    [person.id]: Object.fromEntries(
      items.flatMap(({ question, kind }): [string, string | boolean | null][] => {
        if (kind === "slip") return slipsOf(question.slip!).length > 0 ? [] : [[question.id, added[question.id] === true]];
        if (kind === "amount") return added[question.id] ? amountToSave(question.id) : [[question.id, "0"]];
        if (kind === "choice") return choiceToSave(question.id);
        if (kind === "group" && added[question.id]) {
          // Its parts are saved with it, as choiceToSave and amountToSave say. A part that doesn't apply to the choice
          // made, or to a line as the card has it, isn't saved: the rules don't read it.
          return [[question.id, true], ...shownPartsOf(question).flatMap((part) => (part.type === "choice" ? choiceToSave(part.id) : amountToSave(part.id)))];
        }
        return [[question.id, added[question.id] === true]];
      }),
    ),
  });

  /**
   * Saves the module: first each slip changed in its open form and not saved yet, then the answers. With
   * `thenContinue`, it also confirms the person's slips this page shows (each kind of income or expense's slips and
   * receipts): going on from the page is checking them. A slip refused (a box AI couldn't read and still empty) keeps
   * the page open to say so. A choice not made, or an amount left empty, isn't saved as none: the rest is saved, and
   * the page stays and goes to the first the return reads once saved (readOnceSaved).
   */
  async function save(thenContinue: boolean) {
    const answers = answersToSave();
    const sent = sentOf(draft, emptiedOf());
    const shown = shownSlips();
    const changes = shown.flatMap((slip) => {
      const key = `slip:${slip.id}`;
      const change = slipChange(slip, slipForms.values[key], rules.slips.get(slip.type));
      return change ? [{ slip, key, change }] : [];
    });
    const left = thenContinue ? leftOnPage().filter(readOnceSaved(answers, changes)) : [];
    const saved = await requests.run(
      async (answered) => {
        let latest = year;
        for (const { slip, key, change } of changes) {
          slipForms.fail(key, null);
          // What it answers is about the values sent, as for the form's own Save: a refusal shows at each field it names.
          slipForms.send(key);
          try {
            latest = answered(await apiRequest(routes.updateSlip, { params: { year: year.key, id: slip.id }, body: { revision: latest.revision, ...change } }));
          } catch (error) {
            // Someone else's change says so above the buttons; anything else shows on the slip, which stays open.
            if (error instanceof ApiError && error.status === 409) throw error;
            slipForms.fail(key, error);
            throw new ApiError(400, "validation_failed", `${slipName(year.country, year.year, slip.type)} from ${slip.issuer} wasn't saved. See why on it.`);
          }
          slipForms.keep(key, undefined);
        }
        latest = answered(await saveAnswersFor(latest, answers));
        clearSent(draft, sent);
        // A slip changed here is unconfirmed again: going on confirms it with the others.
        const toConfirm = shown.filter((slip) => slip.status === "unconfirmed" || changes.some((each) => each.slip.id === slip.id));
        if (thenContinue && toConfirm.length > 0) {
          answered(
            await apiRequest(routes.confirmSlips, {
              params: { year: year.key },
              body: { revision: latest.revision, personId: person.id, slipIds: toConfirm.map((slip) => slip.id) },
            }),
          );
        }
      },
      { thenNext: thenContinue && left.length === 0 },
    );
    if (saved && left.length > 0) pointing.point(left[0]!, left);
  }

  /** The person's slips shown on this page: the slips of its kinds on the return, and their receipts. */
  const shownSlips = () => onReturn.flatMap(({ question, kind }) => itemSlips(question, kind)).filter((slip, index, all) => all.indexOf(slip) === index);

  /** A choice not made, or an amount left empty (or as an unanswered amount is saved: amountToSave). */
  const notGiven = (question: Question) => (question.type === "choice" ? !amounts[question.id] : !cleanAmount(amounts[question.id] ?? ""));

  /**
   * The choices not made and the amounts left empty on the return, in the page's order: the module's own, and those of
   * the groups on the return.
   */
  const leftOnPage = () =>
    onReturn.flatMap(({ question, kind }) =>
      kind === "choice" || kind === "amount"
        ? notGiven(question) ? [question.id] : []
        : kind === "group" ? shownPartsOf(question).filter(notGiven).map((part) => part.id) : [],
    );

  /**
   * Whether the return reads a question once these answers, and the slips changed with them, are saved, as the step and
   * Finish will then say (leftInModule, `missing`): an amount a card shows that this return doesn't read (overtime on a
   * separate return) isn't waited for, and stays unanswered until the return reads it. A choice is always waited for,
   * and everything when the return can't be worked out.
   */
  const readOnceSaved = (answers: ReturnType<typeof answersToSave>, changes: { slip: Slip; change: { boxes: Record<string, string> } }[]) => {
    const mine: Record<string, string | boolean> = { ...given };
    for (const [id, value] of Object.entries(answers[person.id]!)) {
      if (value === null) delete mine[id];
      else mine[id] = value;
    }
    const slips = estimate.input.slips.map((slip) => ({ ...slip, boxes: changes.find((each) => each.slip.id === slip.id)?.change.boxes ?? slip.boxes }));
    try {
      const input = { ...estimate.input, slips, answers: { ...estimate.input.answers, [person.id]: mine } };
      const read = new Evaluation(rules, input).result().people.find((each) => each.personId === person.id)?.questions;
      return (id: string) => read === undefined || rules.questions.get(id)?.type === "choice" || read.includes(id);
    } catch {
      return () => true;
    }
  };

  /**
   * The amounts a save leaves unanswered (clearSent), but those of an item it takes off the return. An amount's card
   * stays on the return when the save removes its last receipt, as a kind of income stays without its last slip.
   */
  const emptiedOf = ({ item, slip }: { item?: string; slip?: Slip } = {}): Emptied => {
    const empty = leftOnPage().filter((id) => {
      const question = rules.questions.get(id)!;
      return question.type !== "choice" && (item === undefined || (id !== item && question.parent !== item));
    });
    const cards = empty.filter((id) => items.some(({ question, kind }) => question.id === id && kind === "amount" && !question.required));
    return {
      amounts: empty,
      added: Object.fromEntries(
        cards.map((id) => {
          const { [id]: _cleared, ...stored } = given;
          return [id, addedBasis(id, stored, slip)];
        }),
      ),
    };
  };

  /** Goes to a question: its amount's input, else its field, card or button to add it, else its group's. */
  function goTo(id: string) {
    const parent = rules.questions.get(id)?.parent;
    const target = document.getElementById(amountId(id)) ?? document.getElementById(fieldId(id)) ?? (parent ? document.getElementById(fieldId(parent)) : null);
    if (!target) return;
    target.scrollIntoView?.({ behavior: "smooth", block: "center" });
    target.focus({ preventScroll: true });
  }
  useEffect(() => {
    const target = pointing.take();
    if (target) goTo(target);
  });

  /**
   * Removes a slip or receipt (its file stays, on Upload), after saving the module so far. The last slip of a kind of
   * income leaves it on the return, waiting for a slip, until it is removed too.
   */
  async function removeSlip(slip: Slip) {
    const answers = answersToSave();
    const last = items.find(({ question, kind }) => kind === "slip" && question.slip === slip.type && slipsOf(slip.type).length === 1);
    if (last) answers[person.id]![last.question.id] = true;
    const sent = sentOf(draft, emptiedOf({ slip }));
    await requests.run(async (answered) => {
      const without = answered(await apiRequest(routes.removeSlip, { params: { year: year.key, id: slip.id }, body: { revision: year.revision } }));
      slipForms.keep(`slip:${slip.id}`, undefined);
      answered(await saveAnswersFor(without, answers));
      clearSent(draft, sent);
    });
  }

  /** Takes an item off the return with the slips and receipts showing it (their files stay, on Upload). */
  async function removeItem(question: Question, kind: ItemKind, its: Slip[]) {
    setAddedOf(question.id, false);
    const answers = answersToSave();
    const mine = answers[person.id]!;
    mine[question.id] = kind === "amount" ? "0" : false;
    for (const part of partsOf(question)) delete mine[part.id];
    const sent = sentOf(draft, emptiedOf({ item: question.id }));
    await requests.run(async (answered) => {
      let latest = year;
      for (const slip of its) {
        latest = answered(await apiRequest(routes.removeSlip, { params: { year: year.key, id: slip.id }, body: { revision: latest.revision } }));
        slipForms.keep(`slip:${slip.id}`, undefined);
      }
      answered(await saveAnswersFor(latest, answers));
      clearSent(draft, sent);
    });
  }

  /** Uploads a slip into this return after saving the module so far, so nothing chosen here is lost. */
  async function upload(file: File) {
    const type = uploadType(file);
    if (!type) {
      requests.fail(new ApiError(400, "validation_failed", `${file.name} isn't a PDF, PNG or JPEG.`));
      return;
    }
    const answers = answersToSave();
    const sent = sentOf(draft, emptiedOf());
    await requests.run(async (answered) => {
      const saved = answered(await saveAnswersFor(year, answers));
      clearSent(draft, sent);
      const uploaded = await uploadFile(year.key, person.id, file, type);
      // Said above this form, which starts again with the year it answered with.
      if (uploaded.status !== "read") onNote(`${file.name}: ${uploaded.message}`);
      if (uploaded.year.revision > saved.revision) answered(uploaded.year);
    });
  }

  /**
   * A slip added or changed in a card (its form's host): the slip first, then the module so far, so nothing chosen here
   * is lost. A slip refused changes nothing: its form shows why, and keeps what was typed, even if it started again
   * meanwhile.
   */
  async function saveSlip(key: string, send: (revision: number) => Promise<TaxYear>): Promise<boolean> {
    const answers = answersToSave();
    const sent = sentOf(draft, emptiedOf());
    const outcome = { refused: false };
    slipForms.fail(key, null);
    const saved = await requests.run(async (answered) => {
      let withSlip: TaxYear;
      try {
        withSlip = answered(await send(year.revision));
      } catch (error) {
        outcome.refused = true;
        slipForms.fail(key, error);
        return;
      }
      slipForms.keep(key, undefined);
      answered(await saveAnswersFor(withSlip, answers));
      clearSent(draft, sent);
    });
    return saved && !outcome.refused;
  }

  const onReturn = items.filter((item) => added[item.question.id]);
  /** The slips and receipts showing an item: removing it removes them. */
  const itemSlips = (question: Question, kind: ItemKind) => [
    ...(kind === "slip" ? slipsOf(question.slip!) : receiptsOf(question)),
    ...(kind === "group" ? partsOf(question).flatMap(receiptsOf) : []),
  ];
  const toAdd = items.filter((item) => !added[item.question.id]);
  const missing = onReturn.filter((item) => item.kind === "slip" && slipsOf(item.question.slip!).length === 0).map((item) => item.question.slip!);
  const error = requests.state.status === "error" ? requests.state.error : null;
  const stale = error instanceof ApiError && error.status === 409;
  const busy = requests.state.status === "working";
  const hostOf: HostOf = (key) => ({
    save: (send) => saveSlip(key, send),
    values: slipForms.values[key],
    onValues: (values) => slipForms.keep(key, values),
    error: slipForms.errors[key] ?? null,
    sent: slipForms.sent[key] ?? 0,
    busy,
  });
  // The issues shown beside their field (an amount, a group's part, on the return); the banner says the others.
  const fields = new Set(
    onReturn.flatMap(({ question, kind }) => (kind === "amount" || kind === "choice" ? [question.id] : kind === "group" ? partsOf(question).map((part) => part.id) : [])).map((id) => `answers.${id}`),
  );
  const { issueFor, unshown, inBanner } = fieldIssues(error, (path) => fields.has(path), requests.edited);
  // What keeps this step from done, as saved (the step's state in the row of steps says the same).
  const left = leftInModule(rules, module, given, slips.slips.filter((slip) => slip.personId === person.id), result?.questions ?? []);
  const unanswered = left.filter((item) => item.reason === "unanswered");
  const waiting = left.filter((item) => item.reason === "slip");
  /**
   * Why a field is marked: Save and continue, or the banner, went to it while it was still to answer. What 0 means is left
   * to the field's help: for some it isn't none (0 claims the most capital cost allowance).
   */
  const markOf = (question: Question) =>
    !pointing.toAnswer.has(question.id) || !notGiven(question) ? undefined : question.type === "choice" ? "Choose one to finish this step." : "Enter an amount to finish this step.";

  return (
    <>
      {left.length > 0 ? (
        <Banner kind="info" title="To finish this step">
          <span className="flex flex-col gap-1">
            {unanswered.length > 0 ? (
              <span>
                Not answered yet:{" "}
                <GoToList items={unanswered.map((item) => ({ id: item.question, text: item.ask }))} onGo={(id) => pointing.point(id, [id])} />
                {fullStop(unanswered.at(-1)!.ask)}{" "}
                {editable
                  ? "Add what applies below, then choose Save and continue: what you don't add is saved as none, but a choice must be made, and an amount asked for must be entered."
                  : null}
              </span>
            ) : null}
            {waiting.length > 0 ? (
              <span>
                Waiting for a slip:{" "}
                <GoToList
                  items={waiting.map((item) => ({ id: item.question, text: `the ${slipName(year.country, year.year, item.slip!)} (${item.ask})` }))}
                  onGo={(id) => pointing.point(id)}
                />
                . Upload or enter it below, or remove the item.
              </span>
            ) : null}
          </span>
        </Banner>
      ) : null}
      <section aria-label="On your return" className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">On your return</h2>
        {onReturn.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet. Add what you have below.</p> : null}
        {onReturn.map(({ question, kind }) =>
          kind === "choice" ? (
            // Asked, not added: no Remove, and the field itself, its question as its label, is what the banner goes to.
            <Card key={question.id} size="sm">
              <CardContent>
                <ChoiceField
                  question={question}
                  amounts={optionAmountsOf(question)}
                  value={amounts[question.id] ?? ""}
                  disabled={!editable || busy}
                  issue={issueFor(`answers.${question.id}`) ?? markOf(question)}
                  onChange={(value) => setAmountOf(question.id, value)}
                />
              </CardContent>
            </Card>
          ) : (
            <ItemCard
              key={question.id}
              question={question}
              kind={kind}
              editable={editable}
              busy={busy}
              slips={itemSlips(question, kind)}
              onRemove={(kind === "group" && putOn(question)) || question.required ? undefined : (its) => (its.length > 0 ? void removeItem(question, kind, its) : setAddedOf(question.id, false))}
            >
              {kind === "slip" ? (
                <SlipItem
                  type={question.slip!}
                  slips={slipsOf(question.slip!)}
                  question={question}
                  closed={closed}
                  onToggle={onToggle}
                  onRemoveSlip={(slip) => void removeSlip(slip)}
                  editable={editable}
                  busy={busy}
                  onFile={(file) => void upload(file)}
                  hostOf={hostOf}
                  entering={slipForms.entering.has(question.id)}
                  onEntering={(open) => slipForms.setEntering(question.id, open)}
                />
              ) : kind === "amount" ? (
                <AmountItem
                  question={question}
                  receipts={receiptsOf(question)}
                  suggestion={suggestionOf(question)}
                  value={amounts[question.id] ?? ""}
                  editable={editable}
                  busy={busy}
                  issue={issueFor(`answers.${question.id}`) ?? markOf(question)}
                  onChange={(value) => setAmountOf(question.id, value)}
                  closed={closed}
                  onToggle={onToggle}
                  onRemoveSlip={(slip) => void removeSlip(slip)}
                  onFile={(file) => void upload(file)}
                  hostOf={hostOf}
                  entering={slipForms.entering.has(question.id)}
                  onEntering={(open) => slipForms.setEntering(question.id, open)}
                />
              ) : kind === "group" ? (
                <div className="flex flex-col gap-4">
                  {shownPartsOf(question).map((part) =>
                    part.type === "choice" ? (
                      <ChoiceField
                        key={part.id}
                        question={part}
                        amounts={optionAmountsOf(part)}
                        value={amounts[part.id] ?? ""}
                        disabled={!editable || busy}
                        issue={issueFor(`answers.${part.id}`) ?? markOf(part)}
                        onChange={(value) => setAmountOf(part.id, value)}
                      />
                    ) : part.receipts ? (
                      <div key={part.id} id={fieldId(part.id)} tabIndex={-1} className="flex flex-col gap-1 outline-none">
                        <p className="text-sm font-medium">{part.ask}</p>
                        {part.help ? <p className="whitespace-pre-line text-xs text-muted-foreground">{part.help}</p> : null}
                        <AmountItem
                          question={part}
                          receipts={receiptsOf(part)}
                          suggestion={null}
                          value={amounts[part.id] ?? ""}
                          editable={editable}
                          busy={busy}
                          issue={issueFor(`answers.${part.id}`) ?? markOf(part)}
                          onChange={(value) => setAmountOf(part.id, value)}
                          closed={closed}
                          onToggle={onToggle}
                          onRemoveSlip={(slip) => void removeSlip(slip)}
                          onFile={(file) => void upload(file)}
                          hostOf={hostOf}
                          entering={slipForms.entering.has(part.id)}
                          onEntering={(open) => slipForms.setEntering(part.id, open)}
                        />
                      </div>
                    ) : (
                      <div key={part.id} id={fieldId(part.id)} tabIndex={-1} className="flex flex-col gap-1 outline-none">
                        <AmountField
                          id={amountId(part.id)}
                          label={part.ask}
                          help={part.help}
                          unit={part.type === "percent" ? "%" : part.type === "count" ? "" : "$"}
                          min={part.min}
                          max={part.max}
                          value={amounts[part.id] ?? ""}
                          disabled={!editable || busy}
                          issue={issueFor(`answers.${part.id}`) ?? markOf(part)}
                          onChange={(value) => setAmountOf(part.id, value)}
                        />
                        <SuggestionNote
                          suggestion={suggestionOf(part)}
                          value={amounts[part.id] ?? ""}
                          editable={editable}
                          busy={busy}
                          onChange={(value) => setAmountOf(part.id, value)}
                        />
                      </div>
                    ),
                  )}
                </div>
              ) : question.note ? (
                <p className="text-sm text-muted-foreground">{question.note}</p>
              ) : null}
            </ItemCard>
          ),
        )}
      </section>

      {editable && toAdd.length > 0 ? (
        <section aria-label="Add to your return" className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">Add to your return</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {toAdd.map(({ question, kind }) => (
              <li key={question.id}>
                <button
                  type="button"
                  id={fieldId(question.id)}
                  className="flex h-full w-full items-start gap-3 rounded-lg border bg-card p-3 text-left hover:bg-muted/50 disabled:opacity-50"
                  onClick={() => setAddedOf(question.id, true)}
                  disabled={busy}
                  aria-label={`Add ${question.ask}`}
                >
                  <Plus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {question.ask}
                    </span>
                    {question.help ? <span className="whitespace-pre-line text-xs text-muted-foreground">{question.help}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <FromYourSlips module={module} estimate={estimate} />

      {stale ? (
        <Banner kind="error" title="Someone else changed this year" action={<Button variant="outline" size="sm" onClick={requests.reload}>Reload</Button>}>
          {describeError(error)}
        </Banner>
      ) : inBanner ? (
        <RefusedBanner title="That didn't work" error={error} unshown={unshown} />
      ) : note ? (
        <Banner kind="error" title="That didn't work">{note}</Banner>
      ) : null}
      {editable ? (
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => void save(false)} disabled={busy}>
            Save
          </Button>
          <Button onClick={() => void save(true)} disabled={busy || missing.length > 0}>
            {busy ? "Saving…" : "Save and continue"}
          </Button>
        </div>
      ) : (
        <div className="flex justify-end">
          <Button asChild>
            <Link to={stepPath(year.key, person.id, MODULE_PAGES[module].next)}>Next</Link>
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * One thing on the return: its name, what it is, and what it holds. Removing it removes the slips and receipts showing
 * it too, once said and agreed (their files stay, on Upload).
 */
function ItemCard({
  question,
  kind,
  editable,
  busy,
  slips,
  onRemove,
  children,
}: {
  question: Question;
  kind: ItemKind;
  editable: boolean;
  busy: boolean;
  slips: Slip[];
  /** Takes it off the return, with these slips; none for one the rules put on the return themselves. */
  onRemove: ((slips: Slip[]) => void) | undefined;
  children: ReactNode;
}) {
  const { year } = useYear();
  const [asking, setAsking] = useState(false);
  const count = slips.length === 1 ? "its slip" : `its ${slips.length} slips`;
  return (
    <Card size="sm" id={fieldId(question.id)} tabIndex={-1} className="outline-none">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <CardTitle>
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {question.ask}
              {kind === "slip" ? <Badge variant="secondary">{slipName(year.country, year.year, question.slip!)}</Badge> : null}
            </h3>
          </CardTitle>
          {question.help ? <p className="whitespace-pre-line text-xs text-muted-foreground">{question.help}</p> : null}
        </div>
        {editable && !asking && onRemove ? (
          <Button variant="ghost" size="sm" onClick={() => (slips.length > 0 ? setAsking(true) : onRemove([]))} disabled={busy} aria-label={`Remove ${question.ask}`}>
            Remove
          </Button>
        ) : null}
        {editable && asking ? (
          <div role="group" aria-label={`Remove ${question.ask}?`} className="flex basis-full flex-wrap items-center justify-end gap-2 text-xs">
            <span className="text-muted-foreground">This also removes {count}. Your files stay on Upload.</span>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => {
                setAsking(false);
                onRemove?.(slips);
              }}
            >
              Remove with {count}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setAsking(false)}>
              Keep
            </Button>
          </div>
        ) : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** A kind of income or expense shown by a slip: the slips found, each opening into its boxes, or the slip missing. */
function SlipItem({
  type,
  slips,
  question,
  closed,
  onToggle,
  onRemoveSlip,
  editable,
  busy,
  onFile,
  hostOf,
  entering,
  onEntering,
}: {
  type: string;
  slips: Slip[];
  question: Question;
  closed: ReadonlySet<string>;
  onToggle: (slipId: string) => void;
  onRemoveSlip: (slip: Slip) => void;
  editable: boolean;
  busy: boolean;
  onFile: (file: File) => void;
  hostOf: HostOf;
  /** Its form to add a slip is open (kept by ModuleStep, like the form's values). */
  entering: boolean;
  onEntering: (open: boolean) => void;
}) {
  const { person } = useReturn();
  const { year } = useYear();
  const name = slipName(year.country, year.year, type);
  return (
    <div className="flex flex-col gap-2">
      {slips.length > 0 ? (
        <ul className="flex flex-col divide-y" aria-label={`${question.ask} slips`}>
          {slips.map((slip) => (
            <FoundSlip
              key={slip.id}
              slip={slip}
              open={!closed.has(slip.id)}
              onToggle={() => onToggle(slip.id)}
              onRemove={() => onRemoveSlip(slip)}
              editable={editable}
              busy={busy}
              hostOf={hostOf}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-md border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
          No {name} yet. Upload it, or enter its boxes.
        </p>
      )}
      {entering ? (
        <div className="rounded-lg border bg-muted/30 p-4">
          <SlipForm personId={person.id} type={type} host={hostOf(`new:${question.id}`)} onDone={() => onEntering(false)} />
        </div>
      ) : editable ? (
        <div className="flex flex-wrap items-center gap-2">
          <UploadSlip label={slips.length > 0 ? `Upload another ${name}` : `Upload the ${name}`} busy={busy} onFile={onFile} />
          <Button variant="ghost" size="sm" onClick={() => onEntering(true)} disabled={busy}>
            <PencilLine aria-hidden="true" />
            {slips.length > 0 ? `Enter another ${name}` : `Enter the ${name}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A slip found: who issued it, open to its boxes, to check and change, or closed. Save and continue confirms it, and a
 * changed slip goes back to unconfirmed until then. It can be removed: its file stays, on Upload.
 */
function FoundSlip({
  slip,
  open,
  onToggle,
  onRemove,
  editable,
  busy,
  hostOf,
}: {
  slip: Slip;
  open: boolean;
  onToggle: () => void;
  onRemove: () => void;
  editable: boolean;
  busy: boolean;
  hostOf: HostOf;
}) {
  const { year } = useYear();
  const read = useAskedBoxes(slip.personId);
  const panel = useId();
  const slipType = rulesFor(year.country, year.year)!.slips.get(slip.type)!;
  const confirmed = slip.status === "confirmed";
  const name = `${documentName(slipType, slip.type)} from ${slip.issuer}`;
  return (
    <li className="py-1 text-sm">
      <div className="flex items-center gap-2">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 text-left hover:bg-muted/50" aria-expanded={open} aria-controls={panel} onClick={onToggle}>
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden="true" />
          <span className="min-w-0 flex-1 wrap-anywhere">{name}</span>
        </button>
        {editable ? (
          <Button variant="ghost" size="sm" onClick={onRemove} disabled={busy} aria-label={`Remove ${name}`}>
            Remove
          </Button>
        ) : null}
      </div>
      {open ? (
        <div id={panel} className="flex flex-col gap-3 pt-2 pb-3 pl-6">
          {editable ? <SlipForm personId={slip.personId} slip={slip} host={hostOf(`slip:${slip.id}`)} inline /> : <SlipBoxTable slipType={slipType} boxes={slip.boxes} unsure={confirmed ? [] : slip.unsure} read={read} />}
          {slip.documentId ? <OriginalFile year={year.key} documentId={slip.documentId} /> : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * An amount on the return, with its receipts when the year's rules name some: each receipt opens into its amounts, and
 * more can be uploaded or entered. Receipts a line adds make the amount entered what isn't on one; receipts that only
 * suggest a starting amount (RRSP, a notice of assessment) show it, to use or change.
 */
function AmountItem({
  question,
  receipts,
  suggestion,
  value,
  editable,
  busy,
  issue,
  onChange,
  closed,
  onToggle,
  onRemoveSlip,
  onFile,
  hostOf,
  entering,
  onEntering,
}: {
  question: Question;
  receipts: Slip[];
  suggestion: string | null;
  value: string;
  editable: boolean;
  busy: boolean;
  issue?: string;
  onChange: (value: string) => void;
  closed: ReadonlySet<string>;
  onToggle: (slipId: string) => void;
  onRemoveSlip: (slip: Slip) => void;
  onFile: (file: File) => void;
  hostOf: HostOf;
  /** Its form to add a receipt is open (kept by ModuleStep, like the form's values). */
  entering: boolean;
  onEntering: (open: boolean) => void;
}) {
  const { year } = useYear();
  const { person } = useReturn();
  const type = question.receipts ? rulesFor(year.country, year.year)!.slips.get(question.receipts)! : null;
  const added = type !== null && question.suggest === undefined;
  // A receipt by its title in lower case ("medical expense receipt"), keeping acronyms (RRSP); a slip by its code (T4FHSA).
  const noun = !type ? "" : type.receipt ? lowerCaseTitle(type.title.replace(/^Official /, "")) : documentName(type, type.id);
  return (
    <div className="flex flex-col gap-3">
      {receipts.length > 0 ? (
        <ul className="flex flex-col divide-y" aria-label={`${question.ask} receipts`}>
          {receipts.map((slip) => (
            <FoundSlip
              key={slip.id}
              slip={slip}
              open={!closed.has(slip.id)}
              onToggle={() => onToggle(slip.id)}
              onRemove={() => onRemoveSlip(slip)}
              editable={editable}
              busy={busy}
              hostOf={hostOf}
            />
          ))}
        </ul>
      ) : null}
      {type && editable ? (
        entering ? (
          <div className="rounded-lg border bg-muted/30 p-4">
            <SlipForm personId={person.id} type={type.id} host={hostOf(`new:${question.id}`)} onDone={() => onEntering(false)} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <UploadSlip label={`Upload ${receipts.length > 0 ? "another" : article(noun)} ${noun}`} busy={busy} onFile={onFile} />
            <Button variant="ghost" size="sm" onClick={() => onEntering(true)} disabled={busy}>
              <PencilLine aria-hidden="true" />
              Enter {receipts.length > 0 ? "another" : article(noun)} {noun}
            </Button>
          </div>
        )
      ) : null}
      <AmountField
        id={amountId(question.id)}
        label={added ? (type && !type.receipt ? `Not on ${article(noun)} ${noun}` : "Not on an uploaded receipt") : question.ask}
        labelHidden={!added}
        value={value}
        disabled={!editable || busy}
        issue={issue}
        onChange={onChange}
      />
      <SuggestionNote suggestion={suggestion} value={value} editable={editable} busy={busy} onChange={onChange} />
    </div>
  );
}

/** The amount the documents show, under an amount, with a button to use it when the amount is something else. */
function UploadSlip({ label, busy, onFile }: { label: string; busy: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => input.current?.click()} disabled={busy}>
        <FileUp aria-hidden="true" />
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
        className="hidden"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = "";
        }}
      />
    </>
  );
}

/** The module's amounts the slips already claim (rule lines with this `module`), when not zero. */
/**
 * The other country's return of the same year, for this return's foreign income: its amounts (shared/crossBorder.ts),
 * converted at the receiving country's rate, each with where it comes from. Saved only when the person says so, as
 * answers they can change after.
 */
function FromOtherReturn({ otherKey, requests }: { otherKey: string; requests: Requests }) {
  const me = useMe();
  const { year } = useYear();
  const { person, adult } = useReturn();
  const estimate = useEstimate();
  const other = useResource(`other-estimate-${otherKey}-${year.revision}`, (signal) => apiRequest(routes.getEstimate, { params: { year: otherKey }, signal }));
  if (other.status !== "ready" || estimate.status !== "ready") return null;
  const filled = year.country === "us" ? fromCanadianReturn(other.data.input, person.id) : fromUsReturn(other.data.input, person.id);
  if (!filled) return null;
  const otherYear = { year: year.year, country: other.data.input.country === "ca" ? ("ca" as const) : ("us" as const) };
  const rate = filled.rate;
  // The year's exchange rate isn't published yet: nothing to bring, only why.
  if (filled.unsupported || !rate) {
    return (
      <Card role="region" aria-label={`From your ${yearName(otherYear)} return`}>
        <CardHeader>
          <CardTitle>
            <h2 className="text-base font-semibold">From your {yearName(otherYear)} return</h2>
          </CardTitle>
          <CardDescription>{filled.unsupported}</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  const given = estimate.data.input.answers[person.id] ?? {};
  const same = (a: string | boolean | undefined, b: string | boolean) =>
    typeof a === "string" && typeof b === "string" ? Dec.from(a).eq(Dec.from(b)) : a === b;
  const applied = Object.entries(filled.answers).every(([question, value]) => same(given[question], value));
  const [from, to] = year.country === "us" ? ["C", "US"] : ["US", "C"];
  const money = (prefix: string, value: string) => `${prefix}${formatMoney(value)}`;
  const working = requests.state.status === "working";
  return (
    <Card role="region" aria-label={`From your ${yearName(otherYear)} return`}>
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold">From your {yearName(otherYear)} return</h2>
        </CardTitle>
        <CardDescription>
          {year.country === "us"
            ? `Your income from Canada below, filled from your Canadian return, in US dollars at ${rate.value} Canadian dollars to the US dollar (the IRS's ${year.year} average).`
            : `Your income from outside Canada below, filled from your US return, in Canadian dollars at ${rate.value} to the US dollar (the Bank of Canada's ${year.year} average).`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="flex flex-col divide-y rounded-lg border px-3">
          {filled.amounts.map((amount) => (
            <li key={amount.question} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {amount.label}
                <span className="block text-xs text-muted-foreground">{amount.from}</span>
              </span>
              <span className="text-right tabular-nums">
                {money(to, amount.value)}
                <span className="block text-xs text-muted-foreground">{money(from, amount.original)}</span>
              </span>
            </li>
          ))}
        </ul>
        {!filled.complete ? <p className="text-xs text-muted-foreground">That return isn't finished: these are its amounts so far.</p> : null}
        {year.country === "ca" && adult.province === "QC" ? (
          <p className="text-xs text-muted-foreground">Quebec's return doesn't take foreign income in this app yet: it will say so.</p>
        ) : null}
        {filled.notes.map((note) => (
          <p key={note} className="text-xs text-muted-foreground">
            {note}
          </p>
        ))}
        {applied ? (
          <p className="text-sm">These amounts are on this return.</p>
        ) : canPrepare(me) ? (
          <div>
            <Button
              size="sm"
              disabled={working}
              onClick={() =>
                void requests.run(async (answered) => {
                  // The other return may have changed since this page loaded it (in another tab): save what it shows now.
                  const now = await apiRequest(routes.getEstimate, { params: { year: otherKey } });
                  const fresh = year.country === "us" ? fromCanadianReturn(now.input, person.id) : fromUsReturn(now.input, person.id);
                  if (fresh && !fresh.unsupported) answered(await saveAnswersFor(year, { [person.id]: fresh.answers }));
                })
              }
            >
              Use these amounts
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function FromYourSlips({ module, estimate }: { module: ReturnModule; estimate: Estimate }) {
  const { person } = useReturn();
  const { year } = useYear();
  const rules = rulesFor(year.country, estimate.input.year)!;
  const evaluation = useMemo(() => new Evaluation(rules, estimate.input), [rules, estimate.input]);
  if (!estimate.result.people.some((each) => each.personId === person.id)) return null;
  const lines = [...rules.lines.values()]
    .filter((line) => line.module === module)
    .map((line) => ({ line, value: evaluation.value(person.id, `line.${line.id}`) }))
    .filter(({ value }) => value !== null && Number(value) !== 0);
  if (lines.length === 0) return null;
  return (
    <section aria-label="From your slips" className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">From your slips</h2>
      <p className="text-xs text-muted-foreground">Already on the return from the boxes of your slips. Change them on the slips.</p>
      <ul className="flex flex-col divide-y rounded-lg border bg-card px-3">
        {lines.map(({ line, value }) => (
          <li key={line.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">
              {line.label}
              {line.source ? <span className="block text-xs text-muted-foreground">{line.source}</span> : null}
            </span>
            <span className="tabular-nums">{formatMoney(value!)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The element id of a question's field, card or button to add it: the banner goes to it. */
const fieldId = (question: string) => `question-${question}`;

/** The element id of an amount's input, in its card or its group's: the banner and Save and continue go to it. */
const amountId = (question: string) => `amount-${question}`;

/** Questions named in the banner, each a link that goes to it on the page. */
function GoToList({ items, onGo }: { items: { id: string; text: string }[]; onGo: (id: string) => void }) {
  return items.map((item, index) => (
    <span key={item.id}>
      {index > 0 ? ", " : null}
      <button type="button" className="font-medium underline underline-offset-2 hover:no-underline" onClick={() => onGo(item.id)}>
        {item.text}
      </button>
    </span>
  ));
}

/** A choice among a question's options, by their words on screen, each with the amount it comes to where there is one. */
function ChoiceField({
  question,
  amounts = {},
  value,
  disabled,
  issue,
  onChange,
}: {
  question: Question;
  amounts?: Record<string, string>;
  value: string;
  disabled: boolean;
  issue?: string;
  onChange: (value: string) => void;
}) {
  const id = fieldId(question.id);
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{question.ask}</Label>
      {question.help ? <p className="whitespace-pre-line text-xs text-muted-foreground">{question.help}</p> : null}
      <NativeSelect id={id} className="w-full max-w-md" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} aria-invalid={issue ? true : undefined}>
        <NativeSelectOption value="">Choose…</NativeSelectOption>
        {question.options!.map((option) => (
          <NativeSelectOption key={option} value={option}>
            {`${question.optionLabels?.[option] ?? option}${amounts[option] ? `: ${amounts[option]}` : ""}`}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {issue ? <p className="text-xs text-destructive">{issue}</p> : null}
    </div>
  );
}

/** How a slip type is named on screen: T4A(OAS) for T4AOAS. */
function slipName(country: Country, year: number, type: string): string {
  return rulesFor(country, year)?.slips.get(type)?.name ?? type;
}

/** A title in lower case, but for its acronyms and codes (RRSP, T2202), which stay as printed. */
function lowerCaseTitle(title: string): string {
  return title
    .split(" ")
    .map((word) => (/^[A-Z0-9()]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(" ");
}

/** "a" or "an", as the noun is said: an RRSP receipt, a T4FHSA, an official receipt. */
function article(noun: string): string {
  const first = noun.split(" ")[0] ?? "";
  if (/^[A-Z0-9]{2,}/.test(first)) return /^[AEFHILMNORSX]/.test(first) ? "an" : "a";
  return /^[aeiou]/i.test(first) ? "an" : "a";
}

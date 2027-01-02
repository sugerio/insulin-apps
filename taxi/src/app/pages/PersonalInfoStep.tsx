import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  NO_INCOME_TAX_BUT,
  NO_INCOME_TAX_STATES,
  PROVINCES,
  SUPPORTED_PROVINCES,
  OUTSIDE_US,
  US_STATES,
  US_STATE_NAMES,
  canPrepare,
  elsewhereReturns,
  isIssueOf,
  maritalStatusesFor,
  preparedStates,
  routes,
  type Country,
  type FilingStatus,
  type MaritalStatus,
  type Province,
  type Region,
  type UsState,
  type TaxYear,
} from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { YearPeople } from "../components/YearPeople.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select.tsx";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group.tsx";
import { ApiError, apiRequest, describeError, fieldIssues } from "../api/client.ts";
import { useMe } from "../auth/AuthProvider.tsx";
import { AmountField, cleanAmount } from "../components/AmountField.tsx";
import { Banner, RefusedBanner } from "../components/Feedback.tsx";
import { StepLayout } from "../components/StepLayout.tsx";
import { SuggestionNote } from "../components/SuggestionNote.tsx";
import { stepPath, stepsOf, useReturn, useYear } from "../components/YearFrame.tsx";
import { formatMoney, MARITAL_STATUS_LABELS, PROVINCE_LABELS } from "../lib/format.ts";
import { saveAnswersFor } from "../lib/saveAnswers.ts";
import { useEstimate } from "../lib/useYearData.ts";
import { Evaluation } from "../shared/engine/evaluate.ts";
import { rulesFor } from "../shared/rules/index.ts";

// Step 1, `/returns/:year/:personId/personal`: the facts of the open return that no document tells the app: the
// adult's province and residency, the marital status on December 31, which the year's returns share, and the questions
// about the person the return reads (`module: about`, such as a spouse's net income when their return isn't here). Who is in the
// year is chosen at the top (as on the Tax years page), and how each person is related on the Profile page. On a joint
// return each spouse's page asks about them alone; the person preparing's also about the dependants. The facts are
// saved together, under the year's revision.

export function PersonalInfoStep() {
  const { year, replace, reload } = useYear();
  const { person } = useReturn();
  const navigate = useNavigate();
  // Kept here, as the facts below start again whenever the year changes (a save, or an upload finishing on another
  // step): what was typed and not saved yet, the save running or how the last one ended, and whether "Save and
  // continue" stopped on something missing. This step is mounted once per return, so each has its own.
  const [draft, setDraft] = useState<FactsDraft>({});
  const [request, setRequest] = useState<RequestState>({ status: "idle" });
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const [showMissing, setShowMissing] = useState(false);
  const requests: Requests = {
    state: request,
    edited,
    edit: (path) => setEdited((current) => (current.has(path) ? current : new Set(current).add(path))),
    async run(calls, thenContinue) {
      const last: { year: TaxYear | null } = { year: null };
      setRequest({ status: "saving" });
      setEdited(new Set());
      try {
        await calls((answered) => (last.year = answered));
        setRequest({ status: "idle" });
        if (!last.year) return;
        replace(last.year);
        if (!thenContinue) return;
        if (stepsOf(last.year, person.id)?.personal === "done") navigate(stepPath(year.key, person.id, "upload"));
        else setShowMissing(true);
      } catch (error) {
        setRequest({ status: "error", error });
        if (last.year) replace(last.year);
      }
    },
    reload() {
      setRequest({ status: "idle" });
      reload();
    },
  };
  return (
    <StepLayout step="personal" title="Personal info" aside={year.country === "us" ? <UsTaxNotes year={year.year} /> : <TaxNotes year={year.year} />}>
      {/* Who is in the year, the same as on the Tax years page: added or taken out here too. */}
      <Card>
        <CardContent>
          <YearPeople
            year={year}
            revision={year.revision}
            members={year.members}
            people={year.people}
            onSaved={replace}
            back={stepPath(year.key, person.id, "personal")}
          />
        </CardContent>
      </Card>
      {/* A new revision (a save, or someone else's) starts the form again from what is stored. */}
      <YearFacts key={year.revision} draft={draft} onDraft={setDraft} requests={requests} showMissing={showMissing} />
    </StepLayout>
  );
}

/**
 * What was typed and not saved yet, by field (`maritalStatus`, `province`, `residentAllYear`, `answers.<question>`):
 * the value, and the stored value it was typed over. Once that stored value changes (saved, or someone else's change),
 * the stored one shows instead.
 */
type FactsDraft = Record<string, { basis: string; to: string | boolean | null }>;

type RequestState = { status: "idle" | "saving" } | { status: "error"; error: unknown };

/** The step's save, held by PersonalInfoStep: the facts below start again whenever the year changes, the save goes on. */
interface Requests {
  state: RequestState;
  /** The fields changed since the last save started (`answers.<question>`): a refusal no longer shows at them. */
  edited: ReadonlySet<string>;
  edit: (path: string) => void;
  /**
   * Runs the save's calls; the facts are locked until they end. `answered` keeps the year each call answered with: the
   * last one is applied when they end, even if a later call failed, so the next save isn't refused as stale. With
   * `thenContinue`, a save that leaves nothing missing goes on to the next step, and one that does lists what is left.
   */
  run: (calls: (answered: (year: TaxYear) => TaxYear) => Promise<void>, thenContinue: boolean) => Promise<void>;
  /** Loads the year again, and clears what the last save said. */
  reload: () => void;
}

/** What each answer means for a US return. */
function UsTaxNotes({ year }: { year: number }) {
  // The year's own amounts, from its rules (2026's standard deduction and care credit rate differ from 2025's).
  const rules = rulesFor("us", year);
  const params = rules?.params;
  const amount = (id: string) => formatMoney(params?.get(id)?.value.toString() ?? "0").replace(/\.00$/, "");
  const rate = (id: string) => `${Number(params?.get(id)?.value.toString() ?? "0") * 100}%`;
  // And the states whose return it prepares with the federal one (2026's add Ohio, Pennsylvania and Virginia).
  const states = preparedStates(rules).map((state) => US_STATE_NAMES[state]).sort();
  const stateList = states.length > 1 ? `${states.slice(0, -1).join(", ")} or ${states.at(-1)}` : (states[0] ?? "");
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <h2 className="text-sm font-semibold">How these answers affect the tax</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
        <p>
          <b className="text-foreground">Filing status.</b> It follows the marital status on December 31. Unmarried (single, divorced, legally
          separated under a decree, or widowed) files Single, or Head of household with a qualifying child or relative, or Qualifying surviving
          spouse when the spouse died in {year - 2} or {year - 1} and a child lived with you all year. A married couple chooses: jointly, one return with
          both incomes, which usually costs less; or separately, a return each.
        </p>
        <p>
          <b className="text-foreground">Standard deduction.</b> {amount("standardSingle")}, plus {amount("additionalUnmarried")} ({amount("additionalMarried")} if married) for being 65 or older and again for being
          blind. Someone who can be claimed as a dependent gets less. If your itemized deductions on Schedule A come to more, the return takes
          them instead. If you file separately, or as head of household only because your spouse was a nonresident alien, you get no
          standard deduction when your spouse itemizes deductions on their own U.S. return (Form 1040-NR included): you deduct what you
          itemize or, from 2026, line 12f's cash gifts, whichever is more. Filing separately with both returns here, the app works out your
          two returns each way (both of you itemizing or both taking the standard deduction; or, when one of you files as head of household
          living apart from the other, whether that spouse itemizes) and keeps whichever costs the two of you less in tax.
        </p>
        <p>
          <b className="text-foreground">Dependants.</b> Each dependant in the year is asked a few questions below. They decide who is a
          qualifying child or relative: the child tax credit ({amount("childTaxCredit")} for each child under 17 with a social security number) or the credit for
          other dependents ({amount("otherDependentCredit")}), and the earned income credit for a lower income.
        </p>
        <p>
          <b className="text-foreground">Child care.</b> If you paid for the care of a child under 13, or of a dependant who can't care for
          themselves, so you could work, enter the care for each one on their card. The credit is {rate("careRateMin")} to {rate("careRateMax")} of up to {amount("careLimitOne")} ({amount("careLimitTwo")} for two
          or more), and comes before the child tax credit.
        </p>
        <p>
          <b className="text-foreground">College.</b> If you paid tuition for college or another school after high school, for yourself or for a
          dependant 14 or older, enter the expenses less tax-free scholarships. For a dependant, they are asked on their card. You choose the
          American opportunity credit (up to $2,500 for each student, part of it refundable) or the lifetime learning credit (up to $2,000).
        </p>
        <p>
          <b className="text-foreground">Residency.</b> This is the federal return of a U.S. citizen or resident alien for the whole year. A
          nonresident alien files Form 1040-NR. A dual-status alien, a resident for only part of the year, files Form 1040 with a
          dual-status statement if a resident on December 31, and Form 1040-NR otherwise. The app prepares none of these. A resident of{" "}
          {stateList} on December 31 also gets that state's return; another state's isn't prepared. A U.S. citizen living in Canada on
          December 31 answers Yes, and chooses Outside the United States for the state: the return then takes your Canadian income, in US
          dollars. A U.S. citizen or resident alien who lived outside the United States for part of the year and in a state on December 31
          chooses that state and answers Yes to "You lived outside the United States for part of the year": the return then asks about
          their income from Canada and where their main home was.
        </p>
      </CardContent>
    </Card>
  );
}

/** What each answer means for the tax. */
function TaxNotes({ year }: { year: number }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <h2 className="text-sm font-semibold">How these answers affect the tax</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
        <p>
          <b className="text-foreground">Spouse in the year.</b> Each of you files a return. Prepared together, credits such as donations and
          medical expenses go to whichever of you saves more. The marital status and the people in the year are the same on both returns.
        </p>
        <p>
          <b className="text-foreground">Marital status.</b> The status on December 31 counts. Married and common-law are taxed the same; the T1
          has a box for each. The year of a separation isn't handled yet.
        </p>
        <p>
          <b className="text-foreground">Province.</b> The province on December 31 sets the provincial tax for all of {year}.
        </p>
        <p>
          <b className="text-foreground">Lived in Canada all year.</b> If you moved to or from Canada in {year}, answer No: the app then asks
          for the days you lived here and your income for the rest of the year, and reduces the personal amounts (such as the basic personal
          amount) by the days in Canada, unless at least 90% of that income came from Canada. A Quebec return for the year of a move isn't
          handled yet.
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// The year's facts

interface AdultDraft {
  /** The province, or on a US return the state. */
  province: Region | null;
  residentAllYear: boolean | null;
}

function YearFacts({
  draft,
  onDraft,
  requests,
  showMissing,
}: {
  draft: FactsDraft;
  onDraft: (change: (current: FactsDraft) => FactsDraft) => void;
  requests: Requests;
  showMissing: boolean;
}) {
  const me = useMe();
  const { year } = useYear();
  const { person: owner, owner: returnOwner, members } = useReturn();
  const editable = canPrepare(me);
  // A joint return asks about both spouses: the owner's fields keep their plain keys, a spouse's are prefixed with their id.
  const keyOf = (personId: string, key: string) => (personId === owner.id ? key : `${personId}:${key}`);
  const adultOf = (personId: string) => year.adults.find((each) => each.personId === personId)!;
  // Locked while it is saved, as a save starts the form again from what it saved.
  const locked = !editable || requests.state.status === "saving";
  const error = requests.state.status === "error" ? requests.state.error : null;
  /** A field's value: what was typed on it while the stored value it was typed over still holds, else the stored one. */
  const valueOf = <T extends string | boolean | null>(key: string, stored: T): T => {
    const change = draft[key];
    return change !== undefined && change.basis === JSON.stringify(stored) ? (change.to as T) : stored;
  };
  const type = (key: string, stored: string | boolean | null, to: string | boolean | null) => {
    onDraft((current) => ({ ...current, [key]: { basis: JSON.stringify(stored), to } }));
    requests.edit(key);
  };
  // The spouse or partner in the Profile, in this year or not: it decides which statuses there are to choose from.
  const partner = year.people.find((person) => person.relationship === "spouse");
  const statuses = maritalStatusesFor(year.country, partner !== undefined);
  // A status saved before the people in the Profile changed no longer fits: start from none, so a save can't send it back.
  const storedStatus = year.maritalStatus !== null && statuses.includes(year.maritalStatus) ? year.maritalStatus : null;
  const maritalStatus = valueOf<MaritalStatus | null>("maritalStatus", storedStatus);
  // A married couple on a US return chooses to file jointly or separately.
  const asksFilingStatus = year.country === "us" && maritalStatus === "married";
  const filingStatus = valueOf<FilingStatus | null>("filingStatus", year.filingStatus);
  const factsOf = (personId: string): AdultDraft => {
    const adult = adultOf(personId);
    return { province: valueOf(keyOf(personId, "province"), adult.province), residentAllYear: valueOf(keyOf(personId, "residentAllYear"), adult.residentAllYear) };
  };
  // The questions about each person on the return that it reads, once the estimate says which.
  const estimate = useEstimate();
  const rules = rulesFor(year.country, year.year)!;
  // The states whose return is prepared here too, from the year's rules.
  const prepared = year.country === "us" ? preparedStates(rules) : [];
  // The year's dependants, as the engine had them: their answers, and whose return claims each (the person preparing's
  // unless said).
  const yearDependants = estimate.status === "ready" ? estimate.data.input.family.dependants : [];
  const selfId = year.people.find((person) => person.relationship === "self")?.id;
  const givenOf = (personId: string) =>
    estimate.status === "ready"
      ? (estimate.data.input.answers[personId] ?? yearDependants.find((each) => each.id === personId)?.answers ?? {})
      : {};
  const aboutOf = (personId: string) => {
    const result = estimate.status === "ready" ? estimate.data.result : null;
    const questions = result?.people.find((each) => each.personId === personId)?.questions ?? result?.dependants.find((each) => each.dependantId === personId)?.questions ?? [];
    const reached = new Set(questions);
    // Only what the return reads: an answer to a question it no longer reads (an ITIN once the person has a valid social
    // security number) changes nothing, so the question isn't asked again.
    return [...rules.questions.values()].filter((question) => question.module === "about" && question.id !== "claimedBy" && reached.has(question.id));
  };
  // Filing separately, each dependant is claimed on one spouse's return, which the person preparing chooses here.
  const choosesClaimer = year.country === "us" && year.filingStatus === "separate" && year.adults.length === 2;
  const dependantsHere = yearDependants.filter((each) => members.some((member) => member.id === (each.claimedBy ?? selfId)));
  const dependantsShown = choosesClaimer ? yearDependants : dependantsHere;
  // `self` is the person preparing's return and `spouse` the spouse's, so on either spouse's page "Yours" is the one it
  // is about and the other return is named.
  const claimedByRule = rules.questions.get("claimedBy");
  const claimerLabel = (option: string) => {
    const claimer = year.people.find((person) => (option === "self" ? person.id === selfId : person.relationship === "spouse"));
    if (!claimer) return claimedByRule?.optionLabels?.[option] ?? option;
    return claimer.id === owner.id ? "Yours" : `${claimer.name}'s`;
  };
  const claimedByQuestion = claimedByRule && { ...claimedByRule, optionLabels: Object.fromEntries((claimedByRule.options ?? []).map((option) => [option, claimerLabel(option)])) };
  const about = aboutOf(owner.id);
  // An amount can start from documents: an adult's (a 1098-T's payments for their own education expenses), or a
  // dependant's (the care a dependent care account paid, from box 10 of the W-2s).
  const evaluation = useMemo(() => (estimate.status === "ready" ? new Evaluation(rules, estimate.data.input) : null), [rules, estimate.status === "ready" ? estimate.data.input : null]);
  // The states whose return this return has for a state none of its adults lived in on December 31 (a nonresident's,
  // elsewhereReturns), by name, as the year was last worked out. They are the return's, which the person preparing's side
  // shows: a joint return's spouse has them too.
  const elsewhereOf = (personId: string): string[] => {
    const person = evaluation?.input.people.find((each) => each.id === personId);
    if (!evaluation || !person || year.country !== "us" || !evaluation.input.people.some((each) => each.id === returnOwner.id)) return [];
    return [...new Set(elsewhereReturns(rules, evaluation, returnOwner.id).map((state) => state.name))];
  };
  const suggestionOf = (question: (typeof about)[number], personId: string): string | null => {
    if (!question.suggest || !evaluation) return null;
    if (!year.adults.some((adult) => adult.personId === personId) && !yearDependants.some((each) => each.id === personId)) return null;
    const { value } = evaluation.line(personId, question.suggest);
    return value && !value.isZero() ? value.toString() : null;
  };
  const storedAmount = (id: string, personId = owner.id) => (typeof givenOf(personId)[id] === "string" ? (givenOf(personId)[id] as string) : "");
  const amountOf = (id: string, personId = owner.id) => valueOf(keyOf(personId, `answers.${id}`), storedAmount(id, personId));
  // A yes/no question (spouseSameDays) is null until answered.
  const storedChoice = (id: string, personId = owner.id) => (typeof givenOf(personId)[id] === "boolean" ? (givenOf(personId)[id] as boolean) : null);
  const choiceOf = (id: string, personId = owner.id) => valueOf<boolean | null>(keyOf(personId, `answers.${id}`), storedChoice(id, personId));
  const answerOf = (question: (typeof about)[number], personId = owner.id) =>
    question.type === "boolean"
      ? choiceOf(question.id, personId)
      : question.type === "choice" || question.type === "date"
        ? amountOf(question.id, personId) || null
        : cleanAmount(amountOf(question.id, personId));
  /** The questions shown about a dependant: whose return claims them when the couple files separately, then the rules'. */
  const questionsOfDependant = (dependantId: string) => [
    ...(choosesClaimer && claimedByQuestion ? [claimedByQuestion] : []),
    ...(dependantsHere.some((each) => each.id === dependantId) ? aboutOf(dependantId) : []),
  ];
  // What was typed over a stored value that has changed since (someone else's save) has given way to it for good: it is
  // dropped, so it can't come back if the stored value later returns to what it was typed over. Answers are checked
  // once the estimate, which holds them, is loaded for this year.
  const storedOf = (full: string): { value: string | boolean | null } | null => {
    if (full === "maritalStatus") return { value: storedStatus };
    if (full === "filingStatus") return { value: year.filingStatus };
    const colon = full.indexOf(":");
    const personId = colon >= 0 ? full.slice(0, colon) : owner.id;
    const key = colon >= 0 ? full.slice(colon + 1) : full;
    const adult = year.adults.find((each) => each.personId === personId);
    if (adult && key === "province") return { value: adult.province };
    if (adult && key === "residentAllYear") return { value: adult.residentAllYear };
    if (!adult && !yearDependants.some((each) => each.id === personId)) return { value: null };
    if (estimate.status !== "ready") return null;
    const id = key.slice("answers.".length);
    return { value: rules.questions.get(id)?.type === "boolean" ? storedChoice(id, personId) : storedAmount(id, personId) };
  };
  const superseded = Object.entries(draft).flatMap(([key, change]) => {
    const stored = storedOf(key);
    return stored !== null && change.basis !== JSON.stringify(stored.value) ? [key] : [];
  });
  useEffect(() => {
    if (superseded.length === 0) return;
    onDraft((current) => Object.fromEntries(Object.entries(current).filter(([key, entry]) => !(superseded.includes(key) && entry === draft[key]))));
  }, [superseded.join("\n")]);
  // Saving waits for the answers: until the estimate is loaded the questions about the person aren't known, and what
  // was typed for them can't be checked against what is stored.
  const answersReady = estimate.status === "ready";
  const others = members.filter((member) => member.id !== owner.id);
  const unanswered = [
    ...about.filter((question) => answerOf(question) === null || answerOf(question) === ""),
    ...others.flatMap((member) =>
      aboutOf(member.id)
        .filter((question) => answerOf(question, member.id) === null || answerOf(question, member.id) === "")
        .map((question) => ({ ...question, ask: `${member.name}: ${question.ask}` })),
    ),
    ...dependantsShown.flatMap((dependant) =>
      questionsOfDependant(dependant.id)
        .filter((question) => answerOf(question, dependant.id) === null || answerOf(question, dependant.id) === "")
        .map((question) => ({ ...question, ask: `${dependant.name}: ${question.ask}` })),
    ),
  ];
  // The spouse's questions (spouseNetIncome and the like) are asked under the spouse; the others are about where this
  // person lived.
  const spouseQuestions = about.filter((question) => question.id.startsWith("spouse"));
  const fields = new Set([
    ...about.map((question) => `answers.${question.id}`),
    ...others.flatMap((member) => aboutOf(member.id).map((question) => keyOf(member.id, `answers.${question.id}`))),
    ...dependantsShown.flatMap((dependant) => questionsOfDependant(dependant.id).map((question) => keyOf(dependant.id, `answers.${question.id}`))),
  ]);
  const { issueFor, unshown, inBanner } = fieldIssues(error, (path) => fields.has(path), requests.edited);
  const field = (question: (typeof about)[number], personId = owner.id) => {
    const key = keyOf(personId, `answers.${question.id}`);
    if (question.type === "date") {
      return (
        <DateField
          key={key}
          label={question.ask}
          help={question.help}
          year={year.year}
          value={amountOf(question.id, personId)}
          disabled={locked}
          issue={issueFor(key)}
          onChange={(value) => type(key, storedAmount(question.id, personId), value)}
        />
      );
    }
    if (question.type === "choice") {
      return (
        <ChoiceField
          key={key}
          label={question.ask}
          help={question.help}
          options={(question.options ?? []).map((option) => ({ value: option, label: question.optionLabels?.[option] ?? option }))}
          value={amountOf(question.id, personId)}
          disabled={locked}
          issue={issueFor(key)}
          onChange={(value) => type(key, storedAmount(question.id, personId), value)}
        />
      );
    }
    return question.type === "boolean" ? (
      <YesNoField
        key={key}
        label={question.ask}
        help={question.help}
        value={choiceOf(question.id, personId)}
        disabled={locked}
        issue={issueFor(key)}
        onChange={(value) => type(key, storedChoice(question.id, personId), value)}
      />
    ) : (
      <div key={key} className="grid gap-1">
        <AmountField
          label={question.ask}
          help={question.help}
          unit={question.type === "count" ? "" : "$"}
          min={question.min}
          max={question.max}
          signed={question.signed}
          value={amountOf(question.id, personId)}
          disabled={locked}
          issue={issueFor(key)}
          onChange={(value) => type(key, storedAmount(question.id, personId), value)}
        />
        <SuggestionNote
          suggestion={suggestionOf(question, personId)}
          value={amountOf(question.id, personId)}
          editable={!locked}
          busy={false}
          onChange={(value) => type(key, storedAmount(question.id, personId), value)}
        />
      </div>
    );
  };

  async function save(thenContinue: boolean) {
    const sent = draft;
    // Each answer given; one emptied here is cleared (null), so the field and what is stored agree: unanswered, and
    // listed as missing. Unlike an amount on Income or Deductions, an empty answer here doesn't mean 0.
    const answersOf = (personId: string) =>
      Object.fromEntries(
        aboutOf(personId).flatMap((question): [string, string | boolean | null][] => {
          const value = answerOf(question, personId);
          if (value !== null && value !== "") return [[question.id, value]];
          return keyOf(personId, `answers.${question.id}`) in draft ? [[question.id, null]] : [];
        }),
      );
    const answersOfDependant = (dependantId: string) =>
      Object.fromEntries(
        questionsOfDependant(dependantId).flatMap((question): [string, string | boolean | null][] => {
          const value = answerOf(question, dependantId);
          if (value !== null && value !== "") return [[question.id, value]];
          return keyOf(dependantId, `answers.${question.id}`) in draft ? [[question.id, null]] : [];
        }),
      );
    const byPerson = Object.fromEntries([
      ...members.map((member) => [member.id, answersOf(member.id)] as const),
      ...dependantsShown.map((dependant) => [dependant.id, answersOfDependant(dependant.id)] as const),
    ]);
    await requests.run(async (answered) => {
      const body = {
        revision: year.revision,
        maritalStatus,
        ...(year.country === "us" ? { filingStatus: asksFilingStatus ? filingStatus : null } : {}),
        adults: members.map((member) => ({ personId: member.id, ...factsOf(member.id) })),
      };
      const saved = answered(await apiRequest(routes.savePersonalInfo, { params: { year: year.key }, body }));
      answered(await saveAnswersFor(saved, byPerson));
      // What this save sent is stored now, so it is no longer a change: the facts, and the answers it sent.
      const stored = (full: string) => {
        const colon = full.indexOf(":");
        const personId = colon >= 0 && !full.startsWith("answers.") ? full.slice(0, colon) : owner.id;
        const key = colon >= 0 && !full.startsWith("answers.") ? full.slice(colon + 1) : full;
        return !key.startsWith("answers.") || key.slice("answers.".length) in (byPerson[personId] ?? {});
      };
      onDraft((current) => Object.fromEntries(Object.entries(current).filter(([key, entry]) => !(sent[key] === entry && stored(key)))));
    }, thenContinue);
  }

  const stale = error instanceof ApiError && error.status === 409;
  // This return's issues: its adults', and those of the facts the year's returns share.
  const issues = year.issues.filter((issue, index, all) => members.some((member) => isIssueOf(issue, member.id)) && all.indexOf(issue) === index);
  const blocking = issues.filter((issue) => issue.kind === "blocking");
  const unsupported = issues.filter((issue) => issue.kind === "unsupported");

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-base font-semibold" id="marital-status">
              Marital status on December 31, {year.year}
            </h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <RadioGroup
            aria-labelledby="marital-status"
            value={maritalStatus ?? ""}
            onValueChange={(value) => type("maritalStatus", storedStatus, value)}
            disabled={locked}
            className={partner ? "grid gap-2 sm:grid-cols-2" : "grid gap-2 sm:grid-cols-4"}
          >
            {statuses.map((status) => (
              <Choice key={status} value={status} label={status === "separated" ? (year.country === "us" ? "Legally separated" : "Separated for 90 days or more") : MARITAL_STATUS_LABELS[status]} />
            ))}
          </RadioGroup>
          {/* A Canadian return counts spouses or partners as separated only after 90 days apart because the relationship
              broke down, from the day they started living apart (the CRA's marital status; ITA 248(1)): apart for less,
              they are still married or living common-law, and Personal info asks about the time apart (SUG-11374). Widowed
              covers a common-law partner who died, as the T1's box does, so a survivor in Quebec is asked whether the death
              came in the year (qcSpouseDiedInYear, SUG-11578). */}
          {year.country === "ca" ? (
            <p className="text-xs text-muted-foreground">
              Separated means you have lived apart for at least 90 days because your relationship broke down; you count as separated from the day
              you started living apart. Apart for less, you're still married or living common-law. Widowed means your spouse or common-law partner
              died and you had no new one on December 31.
            </p>
          ) : null}
          {/* Which of the app's choices fits an annulment: the US return treats Divorced and Single alike, and Divorced asks
              about community property (rules/us/2025/community-property.yaml; SUG-7313, D5). */}
          {year.country === "us" && !partner ? <p className="text-xs text-muted-foreground">A marriage that ended in {year.year} by an annulment: choose Divorced.</p> : null}
          {partner ? null : (
            <Link to={`/profile?back=${encodeURIComponent(stepPath(year.key, owner.id, "personal"))}`} className="text-sm underline underline-offset-2">
              Add a spouse or partner
            </Link>
          )}
        </CardContent>
      </Card>

      {asksFilingStatus ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 className="text-base font-semibold" id="filing-status">
                Filing status
              </h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <RadioGroup
              aria-labelledby="filing-status"
              value={filingStatus ?? ""}
              onValueChange={(value) => type("filingStatus", year.filingStatus, value)}
              disabled={locked}
              className="grid gap-2 sm:grid-cols-2"
            >
              <Choice value="joint" label="Married filing jointly" />
              <Choice value="separate" label="Married filing separately" />
            </RadioGroup>
            <p className="text-sm text-muted-foreground">
              {year.adults.length > 1
                ? "Jointly, you file one return with both incomes on it. Separately, each of you files a return of your own."
                : `To file jointly, add ${partner?.name ?? "your spouse"} to this year on the Returns page.`}
            </p>
          </CardContent>
        </Card>
      ) : null}

      <AdultCard
        country={year.country}
        taxYear={year.year}
        prepared={prepared}
        elsewhere={elsewhereOf(owner.id)}
        title={others.length > 0 ? `Where you lived: ${owner.name}` : undefined}
        draft={factsOf(owner.id)}
        editable={!locked}
        onChange={(change) => {
          const adult = adultOf(owner.id);
          if (change.province !== undefined) type("province", adult.province, change.province);
          if (change.residentAllYear !== undefined) type("residentAllYear", adult.residentAllYear, change.residentAllYear);
        }}
      >
        {about.filter((question) => !spouseQuestions.includes(question)).map((question) => field(question))}
      </AdultCard>

      {/* On a joint return, the spouse's facts and the questions about them. */}
      {others.map((member) => (
        <AdultCard
          key={member.id}
          country={year.country}
          taxYear={year.year}
          prepared={prepared}
          elsewhere={elsewhereOf(member.id)}
          title={`Where you lived: ${member.name}`}
          draft={factsOf(member.id)}
          editable={!locked}
          onChange={(change) => {
            const adult = adultOf(member.id);
            if (change.province !== undefined) type(keyOf(member.id, "province"), adult.province, change.province);
            if (change.residentAllYear !== undefined) type(keyOf(member.id, "residentAllYear"), adult.residentAllYear, change.residentAllYear);
          }}
        >
          {aboutOf(member.id)
            .filter((question) => !question.id.startsWith("spouse"))
            .map((question) => field({ ...question, ask: askedOf(question.ask, member.name), help: question.help && askedOf(question.help, member.name) }, member.id))}
        </AdultCard>
      ))}

      {/* The dependants this return claims (all of them when a couple filing separately chooses whose return claims each). */}
      {dependantsShown.map((dependant) => {
        const questions = questionsOfDependant(dependant.id);
        if (questions.length === 0) return null;
        return (
          <Card key={dependant.id}>
            <CardHeader>
              <CardTitle>
                <h2 className="text-base font-semibold wrap-anywhere">Dependant: {dependant.name}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">{questions.map((question) => field(question, dependant.id))}</CardContent>
          </Card>
        );
      })}

      {spouseQuestions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 className="text-base font-semibold">Your spouse or partner</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">{spouseQuestions.map((question) => field(question))}</CardContent>
        </Card>
      ) : null}

      {unsupported.map((issue) => (
        <Banner key={`${issue.code}-${issue.personId ?? ""}`} kind="warning" title="Not handled by this app">
          {issue.message}
        </Banner>
      ))}
      {stale ? (
        <Banner kind="error" title="Someone else changed this year" action={<Button variant="outline" size="sm" onClick={requests.reload}>Reload</Button>}>
          {describeError(error)}
        </Banner>
      ) : inBanner ? (
        <RefusedBanner title="Your personal info wasn't saved" error={error} unshown={unshown} />
      ) : null}

      {showMissing && blocking.length + unanswered.length > 0 ? (
        <Banner kind="error" title="Fill these in to continue">
          <ul className="list-disc pl-5">
            {blocking.map((issue) => (
              <li key={`${issue.code}-${issue.personId ?? ""}`}>{issue.message}</li>
            ))}
            {unanswered.map((question) => (
              <li key={question.id}>{question.ask}</li>
            ))}
          </ul>
        </Banner>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {editable && estimate.status === "loading" ? (
          <p role="status" className="mr-auto text-xs text-muted-foreground">
            Loading your answers…
          </p>
        ) : editable && estimate.status === "error" ? (
          <p className="mr-auto flex items-center gap-2 text-xs text-destructive">
            Your answers couldn't be loaded, so nothing can be saved yet.
            <Button variant="outline" size="sm" onClick={estimate.reload}>
              Try again
            </Button>
          </p>
        ) : null}
        {editable ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void save(false)} disabled={locked || !answersReady}>
              Save
            </Button>
            <Button onClick={() => void save(true)} disabled={locked || !answersReady}>
              {requests.state.status === "saving" ? "Saving…" : "Save and continue"}
            </Button>
          </div>
        ) : (
          <Button asChild variant="outline">
            <Link to={stepPath(year.key, owner.id, "upload")}>Next step</Link>
          </Button>
        )}
      </div>
    </>
  );
}

/**
 * The province (or, on a US return, the state) and residency, then `children`: the questions for someone who didn't live
 * in Canada all year, or a US return's questions about the person. A state whose return the year doesn't prepare
 * (`prepared`, from the year's rules) gets the federal return only, and says so; but for someone Taxi prepares another
 * state's return for (`elsewhere`: a nonresident's, by the state's name, as the year was last worked out, such as New
 * York's Form IT-203 for a Floridian with New York wages), the picker's group and the words under it name that return too,
 * and say that Taxi doesn't prepare their own state's where it has one.
 */
function AdultCard({
  country,
  taxYear,
  prepared,
  elsewhere = [],
  title,
  draft,
  editable,
  onChange,
  children,
}: {
  country: Country;
  taxYear: number;
  prepared: readonly UsState[];
  elsewhere?: readonly string[];
  title?: string;
  draft: AdultDraft;
  editable: boolean;
  onChange: (change: Partial<AdultDraft>) => void;
  children: ReactNode;
}) {
  const id = useId();
  const others = PROVINCES.filter((province) => !SUPPORTED_PROVINCES.includes(province));
  const federalOnly = US_STATES.filter((state) => !prepared.includes(state));
  // The returns Taxi prepares for someone whose own state's it doesn't: the federal return, and another state's for a
  // nonresident (the carried-over F14 of #255's review, SUG-12313).
  const alsoPrepared = elsewhere.length > 0 ? ` and your ${elsewhere.join(" and ")} ${elsewhere.length > 1 ? "returns" : "return"}` : "";
  const abroad = country === "us" && draft.province === OUTSIDE_US;
  const state = country === "us" && draft.province !== null && !abroad ? (draft.province as UsState) : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold wrap-anywhere">{title ?? "Where you lived"}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {country === "ca" ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-province`}>Province on December 31</Label>
          <NativeSelect
            id={`${id}-province`}
            value={draft.province ?? ""}
            onChange={(event) => onChange({ province: (event.target.value || null) as Province | null })}
            disabled={!editable}
          >
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {SUPPORTED_PROVINCES.map((province) => (
              <NativeSelectOption key={province} value={province}>
                {PROVINCE_LABELS[province]}
              </NativeSelectOption>
            ))}
            {others.length > 0 ? (
              <NativeSelectOptGroup label="Not handled by this app yet">
                {others.map((province) => (
                  <NativeSelectOption key={province} value={province}>
                    {PROVINCE_LABELS[province]}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            ) : null}
          </NativeSelect>
        </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-state`}>State on December 31</Label>
            <NativeSelect
              id={`${id}-state`}
              value={draft.province ?? ""}
              onChange={(event) => onChange({ province: (event.target.value || null) as Region | null })}
              disabled={!editable}
            >
              <NativeSelectOption value="">Choose…</NativeSelectOption>
              {prepared.length > 0 ? (
                <NativeSelectOptGroup label="State return prepared here too">
                  {prepared.map((each) => (
                    <NativeSelectOption key={each} value={each}>
                      {US_STATE_NAMES[each]}
                    </NativeSelectOption>
                  ))}
                </NativeSelectOptGroup>
              ) : null}
              <NativeSelectOptGroup label={elsewhere.length > 0 ? `Federal and ${elsewhere.map((name) => `${name}'s`).join(" and ")} returns only` : "Federal return only"}>
                {federalOnly.map((each) => (
                  <NativeSelectOption key={each} value={each}>
                    {US_STATE_NAMES[each]}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
              <NativeSelectOptGroup label="No state">
                <NativeSelectOption value={OUTSIDE_US}>Outside the United States</NativeSelectOption>
              </NativeSelectOptGroup>
            </NativeSelect>
            {abroad ? (
              <p className="text-xs text-muted-foreground">
                No state return. Income asks about your income from Canada, and the return gives the foreign tax credit for Canadian tax (Form
                1116).
              </p>
            ) : state !== null && !prepared.includes(state) ? (
              <p className="text-xs text-muted-foreground">
                {NO_INCOME_TAX_STATES.includes(state)
                  ? `${US_STATE_NAMES[state]} has no state income tax return for wages and interest. Taxi prepares your federal return${alsoPrepared}.${(NO_INCOME_TAX_BUT[state]?.from ?? Infinity) <= taxYear ? ` ${NO_INCOME_TAX_BUT[state]!.text}` : ""}`
                  : elsewhere.length > 0
                    ? `Taxi doesn't prepare your ${US_STATE_NAMES[state]} return: file it with other software. Taxi prepares your federal return${alsoPrepared}.`
                    : `Taxi prepares your federal return only. File your ${US_STATE_NAMES[state]} return with other software.`}
              </p>
            ) : null}
          </div>
        )}
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium" id={`${id}-resident`}>
            {country === "ca" ? "Lived in Canada all year?" : "A U.S. citizen or resident alien all year?"}
          </p>
          <RadioGroup
            aria-labelledby={`${id}-resident`}
            aria-describedby={country === "us" ? `${id}-resident-help` : undefined}
            value={draft.residentAllYear === null ? "" : draft.residentAllYear ? "yes" : "no"}
            onValueChange={(value) => onChange({ residentAllYear: value === "yes" })}
            disabled={!editable}
            className="grid grid-cols-2 gap-2"
          >
            <Choice value="yes" label="Yes" />
            <Choice value="no" label="No" />
          </RadioGroup>
          {country === "us" ? (
            <p className="text-xs text-muted-foreground" id={`${id}-resident-help`}>
              Answer Yes for a nonresident spouse treated as a U.S. resident under the choice the two of you made for an earlier year, if it is
              still in effect. Then check the box on Form 1040 for a spouse treated as a resident and write their name: Taxi doesn't fill it in.
              Making that choice for {taxYear} takes a joint return with a statement you both sign, which Taxi doesn't prepare: answer No.
              If you aren't a U.S. citizen and came to live in the United States in {taxYear}, Pub. 519, First Year of Residency, says from which
              day you are a resident alien: unless it is January 1 (as when you were also a resident in {taxYear - 1}), answer No.
            </p>
          ) : null}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}


/**
 * A question about the person preparing, asked about someone else on the return: "You are blind" becomes "Sam Rivera
 * is blind", "Someone can claim you" becomes "Someone can claim Sam Rivera".
 */
function askedOf(ask: string, name: string): string {
  return ask
    .replace(/^You are\b/, `${name} is`)
    .replace(/^You were\b/, `${name} was`)
    .replace(/^You have\b/, `${name} has`)
    .replace(/^You\b/, name)
    .replace(/\byou\b/, name);
}

/** A yes/no question about the person, answered with two choices; null until one is chosen. */
function YesNoField({
  label,
  help,
  value,
  onChange,
  disabled,
  issue,
}: {
  label: string;
  help?: string;
  value: boolean | null;
  onChange: (value: boolean) => void;
  disabled: boolean;
  issue?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium" id={`${id}-label`}>
        {label}
      </p>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
      <RadioGroup
        aria-labelledby={`${id}-label`}
        value={value === null ? "" : value ? "yes" : "no"}
        onValueChange={(choice) => onChange(choice === "yes")}
        disabled={disabled}
        aria-invalid={issue ? true : undefined}
        className="grid grid-cols-2 gap-2"
      >
        <Choice value="yes" label="Yes" />
        <Choice value="no" label="No" />
      </RadioGroup>
      {issue ? <p className="text-xs text-destructive">{issue}</p> : null}
    </div>
  );
}

/** A question with options (a dependant's relationship), answered from a list; empty until one is chosen. */
function ChoiceField({
  label,
  help,
  options,
  value,
  onChange,
  disabled,
  issue,
}: {
  label: string;
  help?: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  issue?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
      <NativeSelect id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} aria-invalid={issue ? true : undefined}>
        <NativeSelectOption value="">Choose…</NativeSelectOption>
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {issue ? <p className="text-xs text-destructive">{issue}</p> : null}
    </div>
  );
}

/** A day of the year (a move's, where someone lived): the browser's date picker, kept as YYYY-MM-DD; empty until one is given. */
function DateField({
  label,
  help,
  year,
  value,
  onChange,
  disabled,
  issue,
}: {
  label: string;
  help?: string;
  year: number;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  issue?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
      <Input
        id={id}
        type="date"
        className="w-48"
        min={`${year}-01-01`}
        max={`${year}-12-31`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        aria-invalid={issue ? true : undefined}
      />
      {issue ? <p className="text-xs text-destructive">{issue}</p> : null}
    </div>
  );
}

/** One option of a radio group, drawn as a bordered row that is wholly clickable. */
function Choice({ value, label }: { value: string; label: string }) {
  const id = useId();
  return (
    <Label
      htmlFor={id}
      className="flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 font-normal has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5 has-disabled:cursor-default"
    >
      <RadioGroupItem id={id} value={value} />
      {label}
    </Label>
  );
}


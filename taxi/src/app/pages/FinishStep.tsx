import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { FileDown } from "lucide-react";
import { OUTSIDE_US, abroadDeadline, balancesOf, filesJointly, filingDeadline, formatDate, formsNotOut, formsToAdd, mailOf, notesOf, printBlockers, spouseOf, yearName, type Estimate, type FormLanguage, type SlipList, type Step } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent } from "@/components/ui/card.tsx";
import { Label } from "@/components/ui/label.tsx";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group.tsx";
import { ResultLine } from "../components/EstimateCard.tsx";
import { HintList } from "../components/HintList.tsx";
import { saveFile } from "../api/client.ts";
import { RefusedBanner, ResourceView } from "../components/Feedback.tsx";
import { StepLayout } from "../components/StepLayout.tsx";
import { STEP_LABELS, stepPath, useReturn, useYear } from "../components/YearFrame.tsx";
import { formatMoney } from "../lib/format.ts";
import { useEstimate, useSlips } from "../lib/useYearData.ts";
import { AUTHORIZED_SOFTWARE, listOf, listedBy } from "../shared/engine/by-hand.ts";
import { Evaluation } from "../shared/engine/evaluate.ts";
import type { ListedAgency, StateReturn } from "../shared/engine/rules.ts";
import { rulesFor } from "../shared/rules/index.ts";

// Step 6, `/returns/:year/:personId/finish`: the open return's refund or balance owing, its key lines with why each is
// what it is (worked out in the browser with the same engine), what still needs a look before filing, and the return's
// hints: savings to apply and things to know.

export function FinishStep() {
  // Finish is the return's: on a joint return, both spouses see the joint result.
  const { owner: person } = useReturn();
  const estimate = useEstimate();
  const slips = useSlips();
  return (
    <StepLayout step="finish" title="Your results" estimate={false}>
      <ResourceView resource={estimate}>
        {(data) => <ResourceView resource={slips}>{(slipList) => <Results estimate={data} slips={slipList} />}</ResourceView>}
      </ResourceView>
      <HintList personId={person.id} />
    </StepLayout>
  );
}

function Results({ estimate, slips }: { estimate: Estimate; slips: SlipList }) {
  const { year } = useYear();
  const { owner, onReturn: members } = useReturn();
  const rules = rulesFor(year.country, year.year)!;
  const evaluation = useMemo(() => new Evaluation(rules, estimate.input), [rules, estimate.input]);
  const person = estimate.result.people.find((each) => each.personId === owner.id);
  if (!person) return <p className="text-sm text-muted-foreground">Nothing to work out yet.</p>;
  // The refund or balance owing, and a resident of Quebec's second one (TP-1 lines 478 and 479).
  const balances = balancesOf(rules, person.lines);
  const results = new Set(balances.flatMap((balance) => [balance.refund.id, balance.owing.id]));
  /** The step that asks a question: its module's, Personal info for facts about the person. */
  const stepOfQuestion = (id: string): Step => {
    const module = rules.questions.get(id)?.module;
    return module === "income" || module === "deductions" || module === "credits" ? module : "personal";
  };
  const other = spouseOf(estimate.result.people, owner.id);
  // The dependants this return claims (the person preparing's unless said), with what is still unanswered about each.
  const selfId = year.people.find((each) => each.relationship === "self")?.id;
  const dependantsOfReturn = estimate.input.family.dependants
    .filter((dependant) => members.some((member) => member.id === (dependant.claimedBy ?? selfId)))
    .flatMap((dependant) => {
      const result = estimate.result.dependants.find((each) => each.dependantId === dependant.id);
      return result ? [{ name: dependant.name, result }] : [];
    });
  // On a joint return the spouse's items are this return's, named by person rather than by return.
  const joint = filesJointly(year);
  const spouse = other ? { name: year.people.find((each) => each.id === other.personId)?.name ?? "Your spouse", result: other, joint } : undefined;
  const checks = groupUnanswered(
    printBlockers({ rules, issues: year.issues, answers: estimate.input.answers, slips: slips.slips }, person, spouse, dependantsOfReturn).map((blocker) => ({
      text: blocker.text,
      personId: blocker.personId ?? owner.id,
      step: blocker.confirm ? ("confirm" as const) : blocker.issue ? ("personal" as const) : blocker.question ? stepOfQuestion(blocker.question) : null,
      ask: blocker.question && blocker.unanswered ? (rules.questions.get(blocker.question)?.ask ?? null) : null,
    })),
    (personId) => (personId === owner.id ? "" : joint ? `${spouse?.name ?? "Your spouse"}: ` : `${spouse?.name ?? "Your spouse"}'s return: `),
  );
  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        {balances.length > 1 ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {balances.map((balance) => (
              <Headline key={balance.name} title={balance.name} refund={balance.refund.value} owing={balance.owing.value} />
            ))}
          </div>
        ) : (
          <Headline refund={balances[0]?.refund.value ?? null} owing={balances[0]?.owing.value ?? null} />
        )}
        <ul className="flex flex-col" aria-label="Key lines">
          {person.lines
            .filter((each) => !results.has(each.id))
            .map((each) => (
              <ResultLine key={each.id} line={each} explain={() => evaluation.explain(person.personId, `line.${each.id}`)} rules={rules} />
            ))}
        </ul>
        {checks.length > 0 ? (
          <section aria-label="Before you file" className="flex flex-col gap-1.5">
            <h2 className="text-sm font-medium">Before you file</h2>
            <ul className="flex flex-col gap-1 text-sm">
              {checks.map((check) => (
                <li key={check.text} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 text-muted-foreground wrap-anywhere">{check.text}</span>
                  {check.step ? (
                    <Link className="text-xs underline underline-offset-2" to={stepPath(year.key, check.personId, check.step)}>
                      Go to the step
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {rules.forms.size === 0 && rules.formsNotOut.length === 0 ? (
          <section aria-label="Your forms" className="flex flex-col gap-1.5">
            <h2 className="text-sm font-medium">Your forms</h2>
            <p className="text-sm text-muted-foreground">
              Printing this return on the official forms comes in a later version of the app. Copy the amounts above into the forms or into tax
              software to file.
            </p>
          </section>
        ) : (
        <Download
          ready={checks.length === 0}
          year={year.year}
          country={year.country}
          abroad={year.country === "us" && year.adults.find((adult) => adult.personId === owner.id)?.province === OUTSIDE_US}
          quebec={balances.some((balance) => balance.name === "Quebec")}
          states={rules.states.filter((state) => balances.some((balance) => balance.name === state.title))}
          toAdd={formsToAdd(rules, evaluation, owner.id)}
          notes={notesOf(rules, evaluation, owner.id, "finish")}
          mail={mailOf(rules, evaluation, owner.id)}
          notOut={formsNotOut(rules, evaluation, owner.id)}
          printed={[...rules.forms.values()].some((form) => !form.byHand && evaluation.evaluate(owner.id, form.applies).value === true)}
          listed={[...new Set([...rules.forms.values()].filter((form) => form.byHand !== undefined && evaluation.evaluate(owner.id, form.applies).value === true).map(listedBy))]}
          french={[...rules.forms.values()].some((form) => form.byHand !== undefined && form.french !== undefined && evaluation.evaluate(owner.id, form.applies).value === true)}
          href={`/api/years/${year.key}/returns/${owner.id}/forms`}
          fileName={`Taxi ${yearName(year)} return - ${owner.name}.pdf`}
        />
        )}
      </CardContent>
    </Card>
  );
}

/** A return's refund or balance owing; `title` names the return when there are two (federal and Quebec). */
function Headline({ title, refund, owing }: { title?: string; refund: string | null; owing: string | null }) {
  if (refund === null || owing === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {title ? `The ${title} refund or balance owing` : "The refund or balance owing"} can't be worked out yet: see below.
      </p>
    );
  }
  const isRefund = !Number(owing);
  const label = isRefund ? "Refund" : "Balance owing";
  return (
    <div className="rounded-lg bg-muted/50 px-4 py-3">
      <p className="text-sm text-muted-foreground">{title ? `${title} ${label.toLowerCase()}` : label}</p>
      <p className="text-2xl font-semibold tabular-nums">{formatMoney(isRefund ? refund : owing)}</p>
    </div>
  );
}

/**
 * The return on the CRA's forms, or on the IRS's (and for a resident of a state Taxi prepares a return for, the state's
 * forms after them), with its worksheet: only a finished return can be printed. For a resident of Quebec, Revenu Québec's
 * TP-1 and schedules aren't filled in: the PDF lists, after the CRA's forms, what to copy by hand onto each, in English or
 * in French, for the person to fill in Revenu Québec's own form or file with software Revenu Québec has authorized. A
 * state whose agency Taxi lists the forms of (`listed`: the North Carolina, Massachusetts and Minnesota Departments of
 * Revenue, and the Connecticut Department of Revenue Services) has its forms listed the same way after the IRS's, to type
 * into the agency's own fill-in forms, or to write by hand on its forms printed (Connecticut's).
 * `toAdd` are the forms the return needs that aren't printed, and `notes` what to know about filing it that names no
 * form. `notOut` are the forms of its year that aren't out yet (a year prints only on its own forms): the PDF then holds
 * the forms that are out, if any, the list for Revenu Québec's that are out, and the worksheet. The PDF is fetched here and
 * saved, so the page can say it is being prepared (a first print downloads each official form) and why it couldn't be.
 */
function Download({
  ready,
  year,
  country,
  abroad,
  quebec,
  states,
  toAdd,
  notes,
  mail,
  notOut,
  printed,
  listed,
  french,
  href,
  fileName,
}: {
  ready: boolean;
  year: number;
  country: string;
  /** The return of someone living outside the United States: no state return, and until June 15 to file (abroadDeadline). */
  abroad: boolean;
  quebec: boolean;
  /**
   * Each state return printed after the federal forms (the rules' `states`, each with its balance above): how to file it
   * (`finish`), then what Taxi leaves out of it (`disclosures`); while a form isn't out, only what Taxi leaves out. A
   * nonresident's return comes beside the person's own state's, and a state's filing may hold two (StateReturn.title).
   */
  states: Pick<StateReturn, "title" | "finish" | "disclosures">[];
  toAdd: { form: string; why: string }[];
  notes: string[];
  /** Where the return is mailed instead of the usual address (a note with `mail`), or null. */
  mail: string | null;
  /** The forms the return needs that aren't out yet for its year, by agency. */
  notOut: { agency: string; forms: string[] }[];
  /** Whether any of the return's forms that Taxi fills in is out. */
  printed: boolean;
  /** The agencies with a form out for the return that Taxi lists and doesn't fill in (Revenu Québec, a listed state's). */
  listed: ListedAgency[];
  /** Whether a form listed has a French version (Revenu Québec's): only then is there a language to choose, the list's. */
  french: boolean;
  href: string;
  fileName: string;
}) {
  const [language, setLanguage] = useState<FormLanguage>("en");
  const [state, setState] = useState<{ status: "idle" | "preparing" } | { status: "error"; error: unknown }>({ status: "idle" });
  const languageLabel = useId();
  // What the download lists of the forms Taxi doesn't fill in, by agency: "the list of what to copy by hand onto Revenu
  // Québec's forms", "the list of what to type into the North Carolina Department of Revenue's fill-in forms" (listOf).
  const lists = listed.map(listOf);

  async function download() {
    const query = new URLSearchParams({ ...(french && language === "fr" ? { language } : {}), download: "1" });
    setState({ status: "preparing" });
    try {
      await saveFile(`${href}?${query}`, fileName);
      setState({ status: "idle" });
    } catch (error) {
      setState({ status: "error", error });
    }
  }
  return (
    <section aria-label="Your forms" className="flex flex-col gap-2 rounded-lg border p-4">
      <h2 className="text-sm font-medium">Your forms</h2>
      {notOut.length > 0 ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">Not ready to file yet.</span> Some of your return's {year} forms aren't out yet: agencies put out
            the forms for a year from December to February, and Taxi prints a return only on its own year's forms, never on an earlier year's.{" "}
            {printed && lists.length > 0
              ? `The download has ${country === "us" ? "the" : "the CRA's"} forms that are out, filled in, ${lists.map((list) => `${list} that are out`).join(", ")}, and a worksheet that shows every amount and how it was worked out.`
              : printed
                ? "The download has the forms that are out, filled in, and a worksheet that shows every amount and how it was worked out."
                : lists.length > 0
                  ? `The download has ${lists.map((list) => `${list} that are out`).join(", ")}, and a worksheet that shows every amount and how it was worked out.`
                  : "The download is a worksheet that shows every amount and how it was worked out."}{" "}
            {notOut.some(({ agency }) => agency === "Revenu Québec")
              ? "Don't file until every form is out: Taxi adds each of the CRA's forms once it is out, and for Revenu Québec's forms, which Taxi doesn't fill in, the list of what to copy onto them by hand."
              : "Don't file until every form is out: Taxi adds each one once its agency puts it out."}
          </p>
          <ul aria-label="Forms not out yet" className="list-disc pl-5">
            {notOut.map(({ agency, forms }) => (
              <li key={agency}>
                {agency}: {forms.join("; ")}
              </li>
            ))}
          </ul>
          {/* What Taxi leaves out of a state's return is said now; how to file it, once every form is out (SUG-10200). */}
          {states.flatMap(({ title, disclosures }) => (disclosures ? [<p key={title}>{disclosures}</p>] : []))}
        </div>
      ) : country === "us" ? (
        <p className="text-xs text-muted-foreground">
          Form 1040 and the schedules and forms your return uses, filled in with what Taxi knows
          {lists.length > 0 ? `; ${lists.map((list) => `${list}, which Taxi doesn't fill in`).join("; ")};` : ","} and a worksheet that shows how each amount was
          worked out. Add the social security numbers, your address and the other answers Taxi doesn't ask by hand.{" "}
          {mail === null
            ? "Attach Copy B of each W-2, sign Form 1040 and mail it to the IRS; or copy the amounts into IRS e-file software."
            : `Attach Copy B of each W-2 and sign Form 1040. ${mail}.`}
          {states.map(({ finish, disclosures }) => ` ${finish}${disclosures ? ` ${disclosures}` : ""}`).join("")}
          {abroad
            ? ` Living outside the United States on ${formatDate(filingDeadline("us", year))}, and your main place of work is outside the United States too, you have until ${formatDate(abroadDeadline(year))} to file and pay: attach a statement saying so. Interest on tax owed still runs from ${formatDate(filingDeadline("us", year))}.`
            : ""}
        </p>
      ) : quebec ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <p>
            Your federal return on the CRA's T1 for residents of Quebec, with the schedules and forms it uses, filled in with what Taxi knows; then, for
            your Quebec return, a list of what to write on each line and box of Revenu Québec's TP-1 and its schedules; and a worksheet that shows how
            each amount was worked out. Taxi doesn't fill in Revenu Québec's forms: print the TP-1 and the schedules the list names from revenuquebec.ca
            and copy the list onto them by hand, or file your Quebec return with software Revenu Québec has authorized.
          </p>
          <p>
            By hand, add on the T1 your social insurance number (or the tax number the CRA gave you instead, or nothing if you have neither), on the TP-1
            your social insurance number if you have one, and on both your address and the other answers on the first pages. Mail them in two parts, each
            signed: the federal return to the CRA, the TP-1 to Revenu Québec. Or copy the amounts into NETFILE-certified software for the federal return.
            The list can be in French, for Revenu Québec's French forms; the CRA's forms and the worksheet stay in English.
          </p>
          <p>
            <a className="underline underline-offset-2" href={AUTHORIZED_SOFTWARE} target="_blank" rel="noreferrer">
              Software Revenu Québec has authorized for people filing their own return
            </a>{" "}
            (revenuquebec.ca, in French).
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          The CRA's T1, the schedules and forms your return uses and the provincial forms, filled in with what Taxi knows, and a worksheet that shows how
          each amount was worked out. Add your social insurance number (or the tax number the CRA gave you instead, or nothing if you have neither),
          address and the other Step 1 answers by hand, sign the T1 and mail it; or copy the amounts into NETFILE-certified software.
        </p>
      )}
      {toAdd.length > 0 ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">Forms to fill in yourself.</span> Your return needs these too, and Taxi doesn't print them:
            file each with your forms.
          </p>
          <ul aria-label="Forms to fill in yourself" className="list-disc pl-5">
            {toAdd.map(({ form, why }) => (
              <li key={`${form}: ${why}`}>
                {form}: {why}.
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {notes.length > 0 ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">Notes on filing.</span>
          </p>
          <ul aria-label="Notes on filing" className="list-disc pl-5">
            {notes.map((text) => (
              <li key={text}>{text}.</li>
            ))}
          </ul>
        </div>
      ) : null}
      {french && ready ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span id={languageLabel}>The list for Revenu Québec's forms in</span>
          <RadioGroup aria-labelledby={languageLabel} value={language} onValueChange={(value) => setLanguage(value as FormLanguage)} className="flex gap-3">
            {(["en", "fr"] as const).map((each) => (
              <Label key={each} className="flex cursor-pointer items-center gap-1.5 font-normal">
                <RadioGroupItem value={each} />
                <span lang={each}>{each === "en" ? "English" : "Français"}</span>
              </Label>
            ))}
          </RadioGroup>
        </div>
      ) : null}
      {ready ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {/* The label wraps on a narrow screen (SUG-14041), the icon beside its first line; on a wide one it stays on one line. */}
            <Button
              size="sm"
              className="h-auto min-h-7 shrink items-start py-1 text-left leading-4.5 whitespace-normal [&_svg]:mt-0.5"
              onClick={() => void download()}
              disabled={state.status === "preparing"}
            >
              <FileDown aria-hidden="true" />
              {!printed && listed.length === 0
                ? "Download the worksheet (PDF)"
                : listed.length > 0
                  ? notOut.length > 0
                    ? "Download the forms that are out and the list (PDF)"
                    : "Download the forms and the list (PDF)"
                  : notOut.length > 0
                    ? "Download the forms that are out (PDF)"
                    : "Download the forms (PDF)"}
            </Button>
            <p role="status" className="text-xs text-muted-foreground">
              {state.status === "preparing" ? "Preparing your forms… The first time, Taxi downloads each official form, which can take a little while." : null}
            </p>
          </div>
          {state.status === "error" ? <RefusedBanner title="The forms weren't printed" error={state.error} unshown={[]} /> : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">Finish the items under Before you file, above, to download them.</p>
      )}
    </section>
  );
}

interface Check {
  text: string;
  personId: string;
  step: Step | null;
  /** The question, when the check is an answer not given yet. */
  ask: string | null;
}

/**
 * Answers not given yet, put together by return and step when there are three or more: a list of every question of
 * a step reads as noise, and "Go to the step" leads to all of them at once.
 */
function groupUnanswered(checks: Check[], prefixOf: (personId: string) => string): Check[] {
  const groups = new Map<string, Check[]>();
  for (const check of checks) {
    if (check.ask === null || check.step === null) continue;
    const key = `${check.personId}:${check.step}`;
    groups.set(key, [...(groups.get(key) ?? []), check]);
  }
  const out: Check[] = [];
  const done = new Set<string>();
  for (const check of checks) {
    const key = `${check.personId}:${check.step}`;
    const group = check.ask !== null ? groups.get(key) : undefined;
    if (!group || group.length < 3) {
      out.push(check);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    const asks = group.map((each) => each.ask!);
    out.push({
      text: `${prefixOf(check.personId)}${asks.length} questions on ${STEP_LABELS[check.step!]} not answered yet: ${asks.slice(0, 2).join(", ")} and ${asks.length - 2} more.`,
      personId: check.personId,
      step: check.step,
      ask: null,
    });
  }
  return out;
}

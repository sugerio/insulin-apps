import { createContext, useContext, useRef, useState } from "react";
import { Link, Navigate, Outlet, useLocation, useParams } from "react-router";
import { Check, ChevronRight, ChevronsUpDown } from "lucide-react";
import { STEPS, balancesOf, routes, yearKeySchema, yearName, type AdultYear, type Estimate, type Person, type SlipList, type Step, type StepStatuses, type TaxYear } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu.tsx";
import { cn } from "@/lib/utils.ts";
import { ApiError, apiRequest } from "../api/client.ts";
import { formatMoney } from "../lib/format.ts";
import { useResource, type Resource } from "../lib/useResource.ts";
import { NotFoundPage } from "../pages/Pages.tsx";
import type { RuleSet } from "../shared/engine/rules.ts";
import { rulesFor } from "../shared/rules/index.ts";
import { ErrorState, Loading } from "./Feedback.tsx";

// A tax year's pages. The year is loaded once here, with its estimate and slips (again whenever its revision changes),
// and shared through YearContext. The year is named by its key (`/returns/2025-us/…`): a profile can hold the same year
// for Canada and the United States. Each adult of the year has a return of their own at `/returns/:year/:personId/:step`:
// one person's steps (about them, their documents, their income, deductions and credits, confirming the slips,
// finishing), with a switcher to the other returns of the year. A step that saves replaces the year with what the
// server answered, unless the year held is newer already.

export const STEP_LABELS: Record<Step, string> = {
  personal: "Personal info",
  upload: "Upload documents",
  income: "Income",
  deductions: "Deductions",
  credits: "Credits",
  confirm: "Confirm",
  finish: "Finish",
};

/** Steps that were renamed: an old link to one opens the step that took its place. */
export const RENAMED_STEPS: Record<string, Step> = { applies: "income" };

/** A step's name from a path segment, old names included; null when it names no step. */
export function stepFrom(segment: string): Step | null {
  if ((STEPS as readonly string[]).includes(segment)) return segment as Step;
  return RENAMED_STEPS[segment] ?? null;
}

/** A step's path, by the year's key (`2025-us`). */
export const stepPath = (year: string, personId: string, step: Step) => `/returns/${year}/${personId}/${step}`;

interface YearValue {
  year: TaxYear;
  replace: (year: TaxYear) => void;
  /** Loads the year again; the year held stays shown meanwhile. */
  reload: () => void;
  /** Why loading the year again failed (the year held is still shown), or null. */
  reloadError: unknown;
  estimate: Resource<Estimate>;
  slips: Resource<SlipList>;
}
const YearContext = createContext<YearValue | null>(null);

export function useYear(): YearValue {
  const value = useContext(YearContext);
  if (!value) throw new Error("useYear must be used inside YearFrame");
  return value;
}

/**
 * The return open, as the person in the path sees it: whose content the steps show (`person`, with their facts for the
 * year), whose return it is (`owner`: the person preparing on a joint return, else the person), and how far each step
 * is for the person. Each step shows the person's own content only (`members` is them alone); `onReturn` is everyone
 * on the return, for what the return shares: its result, Finish, and the dependants it claims.
 */
export interface ReturnValue {
  person: Person;
  adult: AdultYear;
  owner: Person;
  members: Person[];
  onReturn: Person[];
  steps: StepStatuses;
}
const ReturnContext = createContext<ReturnValue | null>(null);

export function useReturn(): ReturnValue {
  const value = useContext(ReturnContext);
  if (!value) throw new Error("useReturn must be used inside ReturnFrame");
  return value;
}

/**
 * A person's steps in a year the server answered with: on a joint return, their own part of it, as ReturnFrame shows it
 * (null when the person is on no return in it).
 */
export function stepsOf(year: TaxYear, personId: string): StepStatuses | null {
  const progress = year.returns.find((each) => each.members.includes(personId));
  if (!progress) return null;
  return progress.memberSteps.find((each) => each.personId === personId)?.steps ?? progress.steps;
}

/** The first step that isn't done: where "Continue" leads. */
export function nextStep(steps: StepStatuses): Step {
  return STEPS.find((step) => steps[step] === "todo") ?? STEPS.find((step) => steps[step] !== "done") ?? "finish";
}

export function YearFrame() {
  const param = useParams().year ?? "";
  const known = yearKeySchema.safeParse(param).success;
  const { pathname, search } = useLocation();
  const resource = useResource(`year-${param}`, (signal) => apiRequest(routes.getYear, { params: { year: param }, signal }));
  // The newest year known, loaded or answered by a save. Answers arrive in any order, some for a page no longer open (an
  // upload in the other return): one with an older revision than the year held would undo a newer change here, and the
  // next save would be refused. It stays on screen while the year loads again (Reload, after someone else changed it),
  // so the step below isn't unmounted and keeps what was typed; once the newer year arrives, each step's drafts give
  // way only where it changed what they were typed over. A save meanwhile is under this year's revision: refused (409)
  // if the year has moved on, never applied to a newer one.
  const held = useRef<TaxYear | null>(null);
  const [, setReplaced] = useState(0);
  if (held.current?.key !== param) held.current = null;
  // A bare year (`/returns/2025`, an old link) opens at its key, so everything below compares keys.
  const canonical = resource.status === "ready" && resource.data.key !== param ? resource.data.key : null;
  if (canonical === null && resource.status === "ready" && (held.current === null || resource.data.revision >= held.current.revision)) held.current = resource.data;
  const replace = (next: TaxYear) => {
    const current = held.current;
    if (current === null || next.key !== current.key || next.revision < current.revision) return;
    held.current = next;
    setReplaced((count) => count + 1);
  };
  if (!known) return <NotFoundPage />;
  if (canonical !== null) return <Navigate to={`/returns/${canonical}${pathname.replace(/^\/returns\/[^/]+/, "")}${search}`} replace />;
  // A year that hasn't been started (or no longer is) opens on the list of years, where it can be; so does a bare year
  // when the profile holds it for both countries (409), to choose one.
  if (resource.status === "error" && resource.error instanceof ApiError && (resource.error.status === 404 || resource.error.status === 409)) {
    return <Navigate to="/returns" replace />;
  }
  // Loading it the first time, or failing to: nothing to show yet.
  if (held.current === null) return resource.status === "error" ? <ErrorState error={resource.error} onRetry={resource.reload} /> : <Loading />;
  return <YearData year={held.current} replace={replace} reload={resource.reload} reloadError={resource.status === "error" ? resource.error : null} />;
}

function YearData({ year, replace, reload, reloadError }: Pick<YearValue, "year" | "replace" | "reload" | "reloadError">) {
  const estimate = useResource(`estimate-${year.key}-${year.revision}`, (signal) => apiRequest(routes.getEstimate, { params: { year: year.key }, signal }));
  const slips = useResource(`slips-${year.key}-${year.revision}`, (signal) => apiRequest(routes.listSlips, { params: { year: year.key }, signal }));
  return (
    <YearContext value={{ year, replace, reload, reloadError, estimate, slips }}>
      <Outlet />
    </YearContext>
  );
}

/** `/returns/:year`: the person preparing's return, at its first step still to do. */
export function YearIndex() {
  const { year } = useYear();
  const first = year.returns[0];
  if (!first) return <NotFoundPage />;
  return <Navigate to={stepPath(year.key, first.personId, nextStep(first.steps))} replace />;
}

/**
 * `/returns/:year/:personId`: one adult's return. On a joint return each spouse has their own path: the steps show
 * their own content, and the result is the joint return's. A link from before returns were per person
 * (`/returns/2025/upload`) opens that step of the person preparing's return; a person who no longer has a return this
 * year opens the year.
 */
export function ReturnFrame() {
  const { year } = useYear();
  const param = useParams().person ?? "";
  const progress = year.returns.find((each) => each.members.includes(param));
  const adult = year.adults.find((each) => each.personId === param);
  const person = year.people.find((each) => each.id === param);
  const owner = year.people.find((each) => each.id === progress?.personId);
  if (!progress || !adult || !person || !owner) {
    const first = year.returns[0];
    if (!first) return <NotFoundPage />;
    const step = stepFrom(param);
    if (step) return <Navigate to={stepPath(year.key, first.personId, step)} replace />;
    return <Navigate to={`/returns/${year.key}`} replace />;
  }
  const onReturn = progress.members.map((id) => year.people.find((each) => each.id === id)!).filter(Boolean);
  const steps = progress.memberSteps.find((each) => each.personId === person.id)?.steps ?? progress.steps;
  // The switcher keeps the step: a new key starts its form again from the other person's stored facts, so a draft of
  // one person's is never shown, or saved, as the other's.
  return (
    <ReturnContext value={{ person, adult, owner, members: [person], onReturn, steps }}>
      <Outlet key={person.id} />
    </ReturnContext>
  );
}

/** `/returns/:year/:personId`: that return's first step still to do. */
export function ReturnIndex() {
  const { year } = useYear();
  const { person, steps } = useReturn();
  return <Navigate to={stepPath(year.key, person.id, nextStep(steps))} replace />;
}

/** The step open, from the path. */
function useCurrentStep(): Step | null {
  const { pathname } = useLocation();
  return stepFrom(pathname.split("/").pop() ?? "");
}

/** A return's result in a few words: the refund or balance owing, when it can be worked out. */
export function resultOf(rules: RuleSet, estimate: Resource<Estimate>, personId: string): string | null {
  if (estimate.status !== "ready") return null;
  const lines = estimate.data.result.people.find((person) => person.personId === personId)?.lines ?? [];
  // The first of the rules' balances: the federal one.
  const federal = balancesOf(rules, lines)[0];
  const refund = federal?.refund.value;
  const owing = federal?.owing.value;
  if (refund === undefined || owing === undefined || refund === null || owing === null) return null;
  return Number(owing) ? `Owing ${formatMoney(owing)}` : `Refund ${formatMoney(refund)}`;
}

/**
 * Whose return is open, and the year's other adults to switch to, at the same step: on a joint return each spouse is
 * listed, with the joint return's result.
 */
export function ReturnSwitcher() {
  const { year, estimate } = useYear();
  const { person } = useReturn();
  const step = useCurrentStep() ?? "personal";
  const returns = year.returns.flatMap((progress) =>
    progress.members.map((id) => ({ person: year.people.find((each) => each.id === id)!, owner: progress.personId })).filter((each) => each.person),
  );
  const trigger = (
    <span className="flex min-w-0 flex-col items-start text-left">
      <span className="text-xs font-normal text-muted-foreground">Return of</span>
      <span className="max-w-full truncate font-semibold">{person.name}</span>
    </span>
  );
  if (returns.length < 2) return <div className="flex min-w-0 max-w-full px-1 text-sm">{trigger}</div>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* It shrinks to the page, cutting a long name short, rather than widening it. */}
        <Button variant="ghost" className="h-auto min-w-0 max-w-full shrink justify-between gap-3 px-2 py-1.5" aria-label={`Return of ${person.name}: switch return`}>
          {trigger}
          <ChevronsUpDown className="text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
        <DropdownMenuLabel>{yearName(year)} returns</DropdownMenuLabel>
        {returns.map(({ person: each, owner }) => {
          const other = resultOf(rulesFor(year.country, year.year)!, estimate, owner);
          return (
            <DropdownMenuItem key={each.id} asChild>
              <Link to={stepPath(year.key, each.id, step)} aria-current={each.id === person.id ? "page" : undefined} className="flex items-center gap-2">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{each.name}</span>
                  {other ? <span className="text-xs text-muted-foreground tabular-nums">{owner === each.id ? other : `Joint: ${other}`}</span> : null}
                </span>
                {each.id === person.id ? <Check className="size-4" aria-hidden="true" /> : null}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The steps of the open return, in a row above the step (wrapping when narrow): number, label and state; the open one marked as current. */
export function StepNav() {
  const { year } = useYear();
  const { person, steps } = useReturn();
  const currentStep = useCurrentStep();
  return (
    <nav aria-label="Steps" className="min-w-0">
      <ol className="flex flex-wrap items-center gap-1 rounded-xl border bg-card p-1.5">
        {STEPS.map((step, index) => {
          const current = currentStep === step;
          const status = steps[step];
          return (
            <li key={step} className="flex items-center gap-1">
              {index > 0 ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50" aria-hidden="true" /> : null}
              <Link
                to={stepPath(year.key, person.id, step)}
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm whitespace-nowrap hover:bg-muted",
                  current && "bg-primary/10 font-medium text-primary hover:bg-primary/10",
                  status === "not_built" && !current && "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-semibold",
                    status === "done" ? "border-emerald-700 bg-emerald-700 text-white" : current ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
                  )}
                  aria-hidden="true"
                >
                  {status === "done" ? <Check className="size-3" /> : index + 1}
                </span>
                <span>{STEP_LABELS[step]}</span>
                <span className="sr-only">{status === "done" ? "(done)" : status === "not_built" ? "(not available yet)" : "(to do)"}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

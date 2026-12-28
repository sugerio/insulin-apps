import { useEffect, useId, useState, type FormEvent } from "react";
import { routes, type Slip, type TaxYear } from "#shared";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { cn } from "@/lib/utils.ts";
import { apiRequest, describeError, fieldIssues, saveFile } from "../api/client.ts";
import { byBox, formatBox } from "../lib/format.ts";
import { normalizeAmount, sameBoxValue } from "../shared/amount.ts";
import { rulesFor } from "../shared/rules/index.ts";
import { askedShown, neededBoxes, type SlipType } from "../shared/engine/rules.ts";
import { Banner, RefusedBanner } from "./Feedback.tsx";
import { useYear } from "./YearFrame.tsx";

// A slip's boxes as a table, built from its type in the year's rules (slips.yaml): each box as printed, what it is, and
// its amount. Step 3 shows it open under a found slip; step 4 uses it to add a slip or change one.

/**
 * A slip's boxes: number, what it is, and the amount, as an input when it can be changed. Boxes AI wasn't sure of are
 * marked. After the printed boxes come those the person enters that aren't on the slip (SlipType.asked: a W-2's box NQ),
 * each with its help, marked needed while the slip needs it (neededBoxes); one the person picks (a 1099-R's box CA5B, what
 * it pays) as its choices' words, and one with `shownWith` only where the return reads it (`read`, askedShown).
 */
export function SlipBoxTable({
  slipType,
  boxes,
  unsure = [],
  onChange,
  disabled = false,
  issueFor = () => undefined,
  read = [],
}: {
  slipType: SlipType;
  boxes: Record<string, string>;
  unsure?: string[];
  /** The asked boxes the slip's return reads (the estimate's `askedBoxes`, `R.CA5B`): one with `shownWith` is shown only then. */
  read?: readonly string[];
  /** Without it the amounts are shown, not edited. */
  onChange?: (box: string, amount: string) => void;
  disabled?: boolean;
  issueFor?: (path: string) => string | undefined;
}) {
  const id = useId();
  const needed = neededBoxes(slipType, boxes);
  const printed = byBox(Object.entries(slipType.boxes).filter(([box]) => !(box in slipType.asked)));
  const asked = Object.entries(slipType.boxes).filter(([box]) => box in slipType.asked && askedShown(slipType, box, boxes, read));
  return (
    <Table aria-label={`${slipType.id} boxes`}>
      <TableHeader>
        <TableRow>
          {slipType.receipt ? null : <TableHead className="w-16">Box</TableHead>}
          <TableHead>Description</TableHead>
          <TableHead className="w-40 text-right">Amount</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...printed, ...asked].map(([box, label]) => {
          const help = slipType.asked[box]?.help;
          const check = unsure.includes(box) || needed.includes(box);
          const issue = issueFor(`boxes.${box}`);
          return (
            <TableRow key={box} className={cn(check && "bg-amber-50 dark:bg-amber-950/30")}>
              {slipType.receipt ? null : <TableCell className="font-medium tabular-nums">{help === undefined ? box : null}</TableCell>}
              <TableCell className="whitespace-normal">
                <label htmlFor={onChange ? `${id}-${box}` : undefined}>{label}</label>
                {check ? (
                  <Badge variant="outline" className="ml-2 border-amber-500/50 text-amber-800 dark:text-amber-300">
                    {needed.includes(box) ? "needed" : "check"}
                  </Badge>
                ) : null}
                {help !== undefined ? <p className="text-xs text-muted-foreground">{help}</p> : null}
                {issue ? <p className="text-xs text-destructive">{issue}</p> : null}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {onChange && slipType.asked[box]?.choices ? (
                  // A code the person picks (a 1099-R's box CA5B): its choices, in their words; left empty, none of them.
                  <NativeSelect
                    id={`${id}-${box}`}
                    className="h-8"
                    value={boxes[box] ?? ""}
                    onChange={(event) => onChange(box, event.target.value)}
                    disabled={disabled}
                    aria-label={label}
                    aria-invalid={issue ? true : undefined}
                  >
                    <NativeSelectOption value="">—</NativeSelectOption>
                    {Object.entries(slipType.asked[box].choices).map(([code, words]) => (
                      <NativeSelectOption key={code} value={code}>
                        {words}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : onChange && slipType.codes[box] && slipType.otherNames.includes(box) ? (
                  // A box that holds other names too (a W-2's box 20, the locality): its codes to pick from, or any name.
                  <>
                    <Input
                      id={`${id}-${box}`}
                      className="h-8 text-right"
                      list={`${id}-${box}-codes`}
                      maxLength={40}
                      value={boxes[box] ?? ""}
                      onChange={(event) => onChange(box, event.target.value)}
                      disabled={disabled}
                      aria-label={`Box ${box} ${label}`}
                      aria-invalid={issue ? true : undefined}
                    />
                    <datalist id={`${id}-${box}-codes`}>
                      {slipType.codes[box]!.map((code) => (
                        <option key={code} value={code} />
                      ))}
                    </datalist>
                  </>
                ) : onChange && slipType.codes[box] ? (
                  <NativeSelect
                    id={`${id}-${box}`}
                    className="h-8"
                    value={boxes[box] ?? ""}
                    onChange={(event) => onChange(box, event.target.value)}
                    disabled={disabled}
                    aria-label={`Box ${box} ${label}`}
                    aria-invalid={issue ? true : undefined}
                  >
                    <NativeSelectOption value="">—</NativeSelectOption>
                    {slipType.codes[box]!.map((code) => (
                      <NativeSelectOption key={code} value={code}>
                        {code}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : onChange ? (
                  <Input
                    id={`${id}-${box}`}
                    inputMode="decimal"
                    className="h-8 text-right tabular-nums"
                    value={boxes[box] ?? ""}
                    onChange={(event) => onChange(box, event.target.value)}
                    disabled={disabled}
                    aria-label={slipType.receipt || help !== undefined ? label : `Box ${box} ${label}`}
                    aria-invalid={issue ? true : undefined}
                  />
                ) : boxes[box] !== undefined ? (
                  formatBox(slipType, box, boxes[box])
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * The asked boxes a person's return reads (the year's estimate, `askedBoxes`: R.CA5B). While the estimate loads again
 * (the year was just saved), the ones it read last, so a choice on screen doesn't come and go meanwhile.
 */
export function useAskedBoxes(personId: string): readonly string[] {
  const { estimate } = useYear();
  const ready = estimate.status === "ready" ? (estimate.data.result.people.find((person) => person.personId === personId)?.askedBoxes ?? []) : undefined;
  const [last, setLast] = useState<readonly string[]>(ready ?? []);
  if (ready !== undefined && (ready.length !== last.length || ready.some((box, index) => box !== last[index]))) setLast(ready);
  return ready ?? last;
}

/** Saves the file a slip came from, to check its amounts against; says why when it can't (deleted meanwhile, say). */
export function OriginalFile({ year, documentId }: { year: string; documentId: string }) {
  const [state, setState] = useState<{ status: "idle" | "working" } | { status: "error"; error: unknown }>({ status: "idle" });
  async function download() {
    setState({ status: "working" });
    try {
      await saveFile(`/api/years/${year}/documents/${documentId}/file`, "original file");
      setState({ status: "idle" });
    } catch (error) {
      setState({ status: "error", error });
    }
  }
  return (
    <span className="inline-flex flex-col items-start gap-0.5 self-start text-xs">
      <button
        type="button"
        className="underline underline-offset-2 disabled:opacity-50"
        disabled={state.status === "working"}
        aria-label="Download the original file"
        onClick={() => void download()}
      >
        {state.status === "working" ? "Downloading the original file…" : "Download the original file"}
      </button>
      {state.status === "error" ? <span className="text-destructive">{describeError(state.error)}</span> : null}
    </span>
  );
}

/**
 * The boxes with an amount, as the API takes them: no `$`, separators or spaces, and empty boxes left out. A code box
 * (`codeBoxes`, its slip type's `codes`) holds a code or a name (a W-2's box 20: Lower Merion Twp), kept with single
 * spaces.
 */
function filled(boxes: Record<string, string>, codeBoxes: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(boxes)
      .map(([box, amount]) => [box, codeBoxes.includes(box) ? amount.trim().replace(/\s+/g, " ") : normalizeAmount(amount)] as const)
      .filter(([, amount]) => amount !== ""),
  );
}

/**
 * What a slip form's kept values change in the slip they were typed on: its issuer and boxes as a save sends them, or
 * null when they change nothing (or were typed on another version of it). The page's own Save sends these (Income).
 * `slipType` is the slip's type in the year's rules.
 */
export function slipChange(slip: Slip, values: SlipValues | undefined, slipType: SlipType | undefined): { issuer: string; boxes: Record<string, string> } | null {
  const codeBoxes = Object.keys(slipType?.codes ?? {});
  if (!values || values.basis !== slip.updatedAt) return null;
  if (values.issuer === slip.issuer && sameBoxes(values.boxes, slip.boxes, codeBoxes)) return null;
  return { issuer: values.issuer, boxes: filled(values.boxes, codeBoxes) };
}

/**
 * Whether two sets of a slip's boxes hold the same: equal amounts ("1200" and "1200.00"), and in a code box the same text,
 * so a locality of digits is a name, not an amount ("0123" isn't "123").
 */
function sameBoxes(a: Record<string, string>, b: Record<string, string>, codeBoxes: readonly string[]): boolean {
  const left = Object.entries(filled(a, codeBoxes));
  const right = filled(b, codeBoxes);
  return (
    left.length === Object.keys(right).length &&
    left.every(([box, value]) => right[box] !== undefined && (codeBoxes.includes(box) ? right[box] === value : sameBoxValue(right[box], value)))
  );
}

/** What a slip form holds: its type, issuer and boxes as typed, over the version of the slip they were typed on. */
export interface SlipValues {
  type: string;
  issuer: string;
  boxes: Record<string, string>;
  /** The slip's `updatedAt` (null for a new slip): values typed on an older version of the slip give way to it. */
  basis: number | null;
  /** The fields changed since the last save started (`issuer`, `boxes.<box>`): a refusal no longer shows at them. */
  edited?: string[];
}

/**
 * A page that runs and keeps a slip form's save (Income, Confirm): the form can start again whenever the year changes,
 * which can happen while it saves (an upload finishing on another step), so what was typed and why the save failed are
 * kept there.
 */
export interface SlipFormHost {
  /** Calls `send` with the revision to save under, applies the year, and answers whether everything was saved. */
  save: (send: (revision: number) => Promise<TaxYear>) => Promise<boolean>;
  values: SlipValues | undefined;
  /** Keeps the values typed; undefined forgets them and the last error. */
  onValues: (values: SlipValues | undefined) => void;
  /** Why the form's last save failed, or null. */
  error: unknown;
  /**
   * How many times the page has sent the form's values itself (Income's own Save): each is a save of what the form
   * holds, so a refusal shows at every field it names, as after the form's own save.
   */
  sent?: number;
  /** A request of the page is running: nothing here can change. */
  busy: boolean;
  /**
   * The page is loading the slips again (Confirm, after the year changed): typing goes on, but saving waits, as the slip
   * this form changes may not be the one stored.
   */
  waiting?: boolean;
}

/**
 * Add a slip (no `slip`; of `type` when given, else chosen) or change one: its issuer and its boxes. `inline` is the
 * form shown open under a slip: its Save is always there, to use once something changed (the page's own Save and
 * continue saves it too), and Cancel, once something changed, puts the slip's values back.
 * With a `host`, the page around runs the save (Income saves what was added with it) and keeps the form's values and
 * error; without one, the form saves the slip itself.
 */
export function SlipForm({
  personId,
  slip,
  type: presetType,
  onDone = () => {},
  host,
  inline = false,
}: {
  personId: string;
  slip?: Slip;
  type?: string;
  onDone?: () => void;
  host?: SlipFormHost;
  inline?: boolean;
}) {
  const id = useId();
  const { year, replace } = useYear();
  const read = useAskedBoxes(slip?.personId ?? personId);
  const types = [...rulesFor(year.country, year.year)!.slips.values()];
  const basis = slip?.updatedAt ?? null;
  const kept = host?.values?.basis === basis ? host.values : undefined;
  const [type, setType] = useState(kept?.type ?? slip?.type ?? presetType ?? types[0]!.id);
  const [issuer, setIssuer] = useState(kept?.issuer ?? slip?.issuer ?? "");
  const [boxes, setBoxes] = useState<Record<string, string>>(kept?.boxes ?? slip?.boxes ?? {});
  const [state, setState] = useState<{ status: "idle" | "saving" } | { status: "error"; error: unknown }>({ status: "idle" });
  // The fields changed since the last save started (`issuer`, `boxes.<box>`): a refusal no longer shows at them. Kept
  // with the values, as the refusal is, so a form that starts again (or is opened again) doesn't show it there again.
  const [edited, setEdited] = useState<ReadonlySet<string>>(() => new Set(kept?.edited ?? []));
  // The page sent the values meanwhile (the page clears the kept ones itself): the form on screen clears its own too.
  const [sent, setSent] = useState(host?.sent);
  if (host?.sent !== sent) {
    setSent(host?.sent);
    setEdited(new Set());
  }
  const slipType: SlipType = types.find((each) => each.id === type)!;
  const changed = !slip || issuer !== slip.issuer || !sameBoxes(boxes, slip.boxes, Object.keys(slipType.codes));
  // Locked while it is saved, by the page's request or by this form's own: the form closes once saved, and a change
  // typed meanwhile would be lost.
  const disabled = (host?.busy ?? false) || state.status === "saving";
  const keep = (change: Partial<SlipValues>) => host?.onValues({ type, issuer, boxes, basis, edited: [...edited], ...change });
  // A version of the slip newer than the one the kept values were typed on (someone else's save): what was typed, and
  // why its save was refused, give way to it, and the form says so.
  const [replaced, setReplaced] = useState(false);
  useEffect(() => {
    if (host?.values && host.values.basis !== basis) {
      host.onValues(undefined);
      setReplaced(true);
    }
  }, [basis]);
  /** A field changed: what it holds now is kept, and a refusal no longer shows at it. */
  const changeField = (path: string, change: Partial<SlipValues>) => {
    const next = edited.has(path) ? edited : new Set(edited).add(path);
    setEdited(next);
    keep({ ...change, edited: [...next] });
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (host?.waiting) return;
    setState({ status: "saving" });
    setReplaced(false);
    // What this save answers is about the values it sends: a refusal shows at every field it names, here and in the
    // values the page keeps (whether or not it has any yet), so a form that starts again shows it too.
    setEdited(new Set());
    if (host) keep({ edited: [] });
    const change = { issuer, boxes: filled(boxes, Object.keys(slipType.codes)) };
    const send = (revision: number) =>
      slip
        ? apiRequest(routes.updateSlip, { params: { year: year.key, id: slip.id }, body: { revision, ...change } })
        : apiRequest(routes.addSlip, { params: { year: year.key }, body: { revision, personId, type, ...change } });
    if (host) {
      // The page keeps why it failed: this form may have started again by the time it answers.
      const saved = await host.save(send);
      setState({ status: "idle" });
      if (saved) onDone();
      return;
    }
    try {
      replace(await send(year.revision));
      setState({ status: "idle" });
      onDone();
    } catch (error) {
      setState({ status: "error", error });
    }
  }

  function reset() {
    setIssuer(slip?.issuer ?? "");
    setBoxes(slip?.boxes ?? {});
    setState({ status: "idle" });
    setEdited(new Set());
    setReplaced(false);
    host?.onValues(undefined);
  }

  const error = host ? (host.error ?? null) : state.status === "error" ? state.error : null;
  // The issues shown beside a field (the issuer, the type's boxes); the banner says the others.
  const { issueFor, unshown, inBanner } = fieldIssues(
    error,
    (path) => path === "issuer" || (path.startsWith("boxes.") && path.slice("boxes.".length) in slipType.boxes),
    edited,
  );
  const showCancel = !inline || changed || error !== null;

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} aria-label={slip ? `Edit ${slip.type} from ${slip.issuer}` : "Add a slip"}>
      <div className="grid gap-4 sm:grid-cols-2">
        {slip || presetType ? null : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-type`}>Slip</Label>
            <NativeSelect
              id={`${id}-type`}
              value={type}
              onChange={(event) => {
                setType(event.target.value);
                keep({ type: event.target.value });
              }}
              disabled={disabled}
            >
              {types.map((each) => (
                <NativeSelectOption key={each.id} value={each.id}>
                  {each.title}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-issuer`}>Issued by</Label>
          <Input
            id={`${id}-issuer`}
            value={issuer}
            onChange={(event) => {
              setIssuer(event.target.value);
              changeField("issuer", { issuer: event.target.value });
            }}
            required
            maxLength={100}
            disabled={disabled}
            aria-invalid={issueFor("issuer") ? true : undefined}
          />
          {issueFor("issuer") ? <p className="text-xs text-destructive">{issueFor("issuer")}</p> : null}
        </div>
      </div>
      <SlipBoxTable
        slipType={slipType}
        boxes={boxes}
        unsure={slip && slip.status !== "confirmed" ? slip.unsure : []}
        onChange={(box, amount) => {
          const next = { ...boxes, [box]: amount };
          setBoxes(next);
          changeField(`boxes.${box}`, { boxes: next });
        }}
        disabled={disabled}
        issueFor={issueFor}
        read={read}
      />
      {replaced ? <Banner kind="warning" title="Someone else changed this slip while you were changing it. It shows what is stored now: make your change again." /> : null}
      {inBanner ? <RefusedBanner title="The slip wasn't saved" error={error} unshown={unshown} /> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant={inline ? "outline" : "default"} disabled={disabled || !changed || host?.waiting === true}>
          {state.status === "saving" ? "Saving…" : slip ? "Save" : "Add"}
        </Button>
        {showCancel ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              if (inline) return reset();
              host?.onValues(undefined);
              onDone();
            }}
            disabled={disabled}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

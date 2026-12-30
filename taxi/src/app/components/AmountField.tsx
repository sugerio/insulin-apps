import { useId } from "react";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { cn } from "@/lib/utils.ts";
import { normalizeAmount } from "../shared/amount.ts";

/** An amount in dollars, as typed, the way it is saved (normalizeAmount). */
export const cleanAmount = normalizeAmount;

/**
 * An amount to enter, in dollars, as a percent, or a count (no unit). `labelHidden` keeps the label for screen readers only, where the card
 * around it names it. A count under its `min` or over its `max` says so as it is typed, in the words the server refuses it with. `id` is the input's, for a page
 * that goes to it. `signed` is an amount that may be negative (Question.signed), typed with a minus sign.
 */
export function AmountField({
  id: given,
  label,
  labelHidden = false,
  help,
  value,
  onChange,
  disabled,
  issue: refused,
  unit = "$",
  min,
  max,
  signed = false,
}: {
  id?: string;
  label: string;
  labelHidden?: boolean;
  help?: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  issue?: string;
  unit?: "$" | "%" | "";
  min?: number;
  max?: number;
  signed?: boolean;
}) {
  const generated = useId();
  const id = given ?? generated;
  const typed = cleanAmount(value);
  const outside = /^\d+$/.test(typed) && ((max !== undefined && Number(typed) > max) || (min !== undefined && Number(typed) < min));
  const issue = refused ?? (outside ? `Enter a whole number from ${min ?? 0} to ${max ?? 999}` : undefined);
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className={labelHidden ? "sr-only" : undefined}>
        {label}
      </Label>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
      <div className="relative w-48">
        {unit ? (
          <span className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-sm text-muted-foreground", unit === "$" ? "left-2.5" : "right-2.5")}>{unit}</span>
        ) : null}
        <Input
          id={id}
          inputMode={signed ? "text" : unit ? "decimal" : "numeric"}
          className={cn("text-right tabular-nums", unit === "$" ? "pl-6" : unit === "%" ? "pr-7" : undefined)}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={issue ? true : undefined}
        />
      </div>
      {issue ? <p className="text-xs text-destructive">{issue}</p> : null}
    </div>
  );
}


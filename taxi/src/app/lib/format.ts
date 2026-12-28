import type { MaritalStatus, Province, Relationship } from "#shared";
import { Dec } from "../shared/engine/decimal.ts";

export const RELATIONSHIP_LABELS: Record<Relationship, string> = {
  self: "You",
  spouse: "Spouse or partner",
  child: "Child",
  other_dependant: "Other dependant",
};

export const MARITAL_STATUS_LABELS: Record<MaritalStatus, string> = {
  married: "Married",
  common_law: "Living common-law",
  widowed: "Widowed",
  divorced: "Divorced",
  separated: "Separated",
  single: "Single",
};

export const PROVINCE_LABELS: Record<Province, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

/** A 'YYYY-MM-DD' date as "April 30, 2026": in shared/dates.ts, as the server writes dates too. */
export { formatDate } from "#shared";

const GROUPED = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });

/** Decimal text as "$5,641.47", rounded half up to the cent as the CRA rounds. */
export function formatMoney(value: string): string {
  const [whole = "0", cents = "00"] = Dec.from(value).abs().toFixed(2, "HALF_UP").split(".");
  return `${value.startsWith("-") ? "-" : ""}$${GROUPED.format(BigInt(whole))}.${cents}`;
}

/** A slip box as printed: a code as it is, a count (months of study) as a number, an amount as money. */
export function formatBox(
  slipType: { counts: string[]; codes?: Record<string, string[]>; asked?: Record<string, { choices?: Record<string, string> }> } | undefined,
  box: string,
  value: string,
): string {
  // A code the person picks (a 1099-R's box CA5B) reads as its words.
  if (slipType?.codes?.[box]) return slipType.asked?.[box]?.choices?.[value] ?? value;
  return slipType?.counts.includes(box) ? GROUPED.format(Number(value)) : formatMoney(value);
}

/** A rate as "14.5%". */
export function formatRate(value: string): string {
  return `${Dec.from(value).mul(100).toString()}%`;
}

/**
 * Slip boxes in the order printed: by number, then letter (14, 16, 16A, 18). A box with no number (a W-2's box NQ, which
 * the person enters, or an RL slip's letters) comes after the numbered ones, by its name.
 */
export function byBox<T>(entries: [string, T][]): [string, T][] {
  const key = (box: string) => [Number.parseInt(box, 10) || (/^\d/.test(box) ? 0 : Number.MAX_SAFE_INTEGER), box.replace(/^\d+/, "")] as const;
  return [...entries].sort(([a], [b]) => key(a)[0] - key(b)[0] || key(a)[1].localeCompare(key(b)[1]));
}

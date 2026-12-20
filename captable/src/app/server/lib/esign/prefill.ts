import { api, engine } from "#shared";
import type { ReadContext } from "../read/context.ts";
import { prefillLabel, prefillNames, type Box } from "./boxes.ts";

// Pre-filled boxes (docs/architecture.md, E-signature): the values Cap Table fills from the grant when it sends a packet,
// by the names of `api.ESIGN_PREFILLS`. Esign draws them on the document before anyone signs, and prints only plain
// ASCII: a value it couldn't print (an accented name) refuses the packet, naming the box, rather than print something
// else on an agreement.

/** Pre-filled boxes Cap Table can't fill for this grant, in the words the person acts on. */
export class PrefillRefused extends Error {
  override name = "PrefillRefused";
}

/** What a grant's values are read from: the ledger as it is now, the security, and whose it is. */
export interface PrefillSource {
  state: engine.LedgerState;
  security: engine.SecurityState;
  /** The holder's legal name where one is recorded, else the name Cap Table shows. */
  holderName: string;
  companyLegalName: string;
}

/** The source for a security of the company as `state` replays it. */
export async function prefillSource(ctx: ReadContext, state: engine.LedgerState, detail: Pick<api.SecurityDetail, "id" | "stakeholderId" | "stakeholderName">): Promise<PrefillSource> {
  const holder = await ctx.db.prepare("SELECT legal_name FROM stakeholders WHERE org_id = ? AND id = ?")
    .bind(ctx.org.id, detail.stakeholderId).first<{ legal_name: string | null }>();
  return { state, security: state.securities.get(detail.id)!, holderName: holder?.legal_name?.trim() || detail.stakeholderName, companyLegalName: ctx.org.legal_name };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 17, 2026", from an ISO date, whatever the time zone. */
export function longDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/** What Esign prints in a pre-filled box: plain ASCII, trimmed, at most 128 characters (else its `invalid_prefill`). */
export function printable(value: string): boolean {
  return value.length >= 1 && value.length <= 128 && value.trim() === value && /^[\x20-\x7e]+$/.test(value);
}

/** A value that has no exact decimal form (a price after a non-decimal split), which is never printed rounded. */
const INEXACT = Symbol("inexact");

/** A per-share price exactly, at least to the cent ("$0.25", "$0.0001"), in ASCII: another currency by its code. */
function price(value: engine.Rational, currency: string): string | typeof INEXACT {
  const exact = value.toDecExact();
  if (exact === null) return INEXACT;
  const amount = engine.formatDecimal(exact, { minFractionDigits: 2 });
  return currency === "USD" ? `$${amount}` : `${currency} ${amount}`;
}

function grantValue(name: api.EsignPrefillName, source: PrefillSource): string | null | typeof INEXACT {
  const { security, state } = source;
  switch (name) {
    case "holder.name":
      return source.holderName;
    case "company.legalName":
      return source.companyLegalName;
    case "grant.id":
      return security.identity.displayId;
    case "grant.date":
      return security.issueDate === null ? null : longDate(security.issueDate);
    case "grant.quantity":
      return engine.formatShares(security.issuedQuantity);
    case "grant.exercisePrice":
      return security.exercisePrice === null ? null : price(security.exercisePrice, security.currency ?? "USD");
    case "grant.vestingStartDate":
      return security.vestingStartDate === null ? null : longDate(security.vestingStartDate);
    case "grant.expirationDate":
      return security.expirationDate === null ? null : longDate(security.expirationDate);
    case "plan.name":
      return security.identity.stockPlanId === null ? null : (state.plans.get(security.identity.stockPlanId)?.ref.name ?? null);
    case "grant.optionType":
      return security.identity.subtype === "OPTION_ISO" ? "ISO" : security.identity.subtype === "OPTION_NSO" ? "NSO" : null;
  }
}

/**
 * Each name's value for this grant. Refuses, naming every box at once, a value the grant doesn't have (an exercise price
 * on a stock grant), one with no exact decimal form, or one Esign can't print.
 */
export function prefillValues(names: readonly api.EsignPrefillName[], source: PrefillSource): Record<string, string> {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const inexact: string[] = [];
  const unprintable: string[] = [];
  for (const name of names) {
    const raw = grantValue(name, source);
    if (raw === INEXACT) {
      inexact.push(prefillLabel(name));
      continue;
    }
    const value = raw?.trim() ?? "";
    if (value === "") missing.push(prefillLabel(name));
    else if (!printable(value)) unprintable.push(prefillLabel(name));
    else values[name] = value;
  }
  const grant = source.security.identity.displayId;
  const problems = [
    ...(missing.length ? [`${grant} has no ${list(missing)}`] : []),
    ...(inexact.length ? [`${grant}'s ${list(inexact)} has no exact decimal form, and won't be printed rounded`] : []),
    ...(unprintable.length ? [`Esign prints pre-filled values only in plain letters without accents, digits and punctuation, at most 128 characters, and can't print ${grant}'s ${list(unprintable)}`] : []),
  ];
  const refused = [...missing, ...inexact, ...unprintable];
  if (refused.length) {
    const one = refused.length === 1;
    throw new PrefillRefused(`Cap Table can't fill the pre-filled ${one ? "box" : "boxes"} ${list(refused)}: ${problems.join("; ")}. Remove ${one ? "that box" : "those boxes"} from the template, or send this agreement another way`);
  }
  return values;
}

function list(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The values a packet's pre-filled boxes show, or null when it has none (and nothing is read). */
export async function packetPrefill(boxes: readonly Box[], source: () => Promise<PrefillSource>): Promise<Record<string, string> | null> {
  const names = prefillNames(boxes);
  return names.length === 0 ? null : prefillValues(names, await source());
}

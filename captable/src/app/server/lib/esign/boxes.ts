import { api } from "#shared";
import type { EsignPlacedField, EsignPrefillDefinition } from "./client.ts";

// Boxes (docs/architecture.md, E-signature): Esign's placed fields as Cap Table keeps them in a signing template.
// Esign names whose a field is by its role; Cap Table's roles are its parties, `holder` and `company`, and it uses the
// fields a signer fills in that Esign can sign (Signature, Date signed, Title, and Text, which the signer types), and
// pre-filled fields, nobody's, whose values it fills from the grant when it sends (`api.ESIGN_PREFILLS`).

export type Box = api.EsignBox;
export type Party = api.EsignParty;

/** Boxes Esign's editor saved that Cap Table can't use. */
export class BoxesRefused extends Error {
  override name = "BoxesRefused";
  constructor(readonly code: "ESIGN_BOXES_INVALID" | "ESIGN_SIGNATURE_BOX_MISSING", message: string) {
    super(message);
  }
}

type SignerBoxType = Exclude<api.EsignBoxType, "Prefill">;
const SLUG: Record<SignerBoxType, string> = { Signature: "signature", "Date signed": "date", Title: "title", Text: "text" };
const PARTIES = new Set<string>(api.ESIGN_PARTIES);
const TYPES = new Set<string>(api.ESIGN_BOX_TYPES);
const PREFILL_LABELS = new Map<string, string>(api.ESIGN_PREFILLS.map((prefill) => [prefill.name, prefill.label]));

/**
 * The boxes of an Esign template its editor saved, in Esign's order, each with an id of Cap Table's. `prefill` is the
 * template's pre-filled fields once per name, where Esign lists a value typed for one (its default).
 */
export function boxesFromEsign(fields: readonly EsignPlacedField[], prefill: readonly EsignPrefillDefinition[] = []): Box[] {
  const typed = new Map(prefill.map((definition) => [definition.name, definition.default]));
  const counters = new Map<string, number>();
  const next = (prefix: string) => {
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    return `${prefix}-${n}`;
  };
  const boxes = fields.map((field): Box => {
    if (!TYPES.has(field.type)) {
      throw new BoxesRefused("ESIGN_BOXES_INVALID", `Cap Table uses signature, date, title, text and pre-filled boxes only: remove the ${field.type} box`);
    }
    if (field.type === "Prefill") {
      // Cap Table fills each from the grant it sends: only the values it knows, and never a value typed into the
      // template, which every other holder's document would show too.
      const label = field.name === undefined ? undefined : PREFILL_LABELS.get(field.name);
      if (label === undefined) {
        const what = field.label || field.name ? `the pre-filled box ${field.label || field.name}` : "a pre-filled box";
        throw new BoxesRefused("ESIGN_BOXES_INVALID", `Cap Table can't fill ${what}: remove it, and place only the pre-filled boxes the editor offers`);
      }
      const value = field.default ?? typed.get(field.name!);
      if (value !== undefined && value !== "") {
        throw new BoxesRefused("ESIGN_BOXES_INVALID", `Cap Table fills ${label} from each grant: clear the value typed for it in the editor`);
      }
      return { id: next("prefill"), type: "Prefill", party: null, page: field.page, required: true, rect: field.rect, name: field.name as api.EsignPrefillName, label };
    }
    if (!PARTIES.has(field.role)) {
      throw new BoxesRefused("ESIGN_BOXES_INVALID", `Boxes belong to the holder or the company, not ${field.role || "no one"}`);
    }
    // Esign lets a signer skip a box marked optional; a grant's signers fill in every one.
    if (field.required === false) {
      throw new BoxesRefused("ESIGN_BOXES_INVALID", "Every box is required: tick Required on each box in the editor");
    }
    const type = field.type as SignerBoxType;
    return {
      id: next(`${field.role}-${SLUG[type]}`), type, party: field.role as Party, page: field.page, required: true, rect: field.rect,
      ...(type === "Text" && field.label !== undefined && field.label !== "" ? { label: field.label } : {}),
    };
  });
  const parsed = api.esignBoxSchema.array().safeParse(boxes);
  if (!parsed.success) throw new BoxesRefused("ESIGN_BOXES_INVALID", "Each box must lie on a page of the document");
  assertCounts(parsed.data, "this template");
  if (!parsed.data.some((box) => box.party !== null)) throw new BoxesRefused("ESIGN_BOXES_INVALID", "Place at least one signature box");
  return parsed.data;
}

/** Stored boxes, read back. */
export function parseBoxes(json: string): Box[] {
  const parsed = api.esignBoxSchema.array().safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : [];
}

/** How many boxes of each kind each party fills in, and the values Cap Table fills in. */
export function summarize(boxes: readonly Box[]): api.EsignBoxSummary {
  const count = (party: Party) => ({
    signatures: boxes.filter((box) => box.party === party && box.type === "Signature").length,
    dates: boxes.filter((box) => box.party === party && box.type === "Date signed").length,
    titles: boxes.filter((box) => box.party === party && box.type === "Title").length,
    texts: boxes.filter((box) => box.party === party && box.type === "Text").length,
  });
  return { holder: count("holder"), company: count("company"), prefill: prefillNames(boxes) };
}

/** The values a template's pre-filled boxes show, once each, in `api.ESIGN_PREFILLS`' order. */
export function prefillNames(boxes: readonly Box[]): api.EsignPrefillName[] {
  const names = new Set(boxes.flatMap((box) => (box.name === undefined ? [] : [box.name])));
  return api.ESIGN_PREFILL_NAMES.filter((name) => names.has(name));
}

/** At most `ESIGN_MAX_BOXES` boxes that signers fill in, and `ESIGN_MAX_PREFILL_BOXES` pre-filled ones, as Esign signs. */
export function assertCounts(boxes: readonly Box[], subject: string): void {
  const signers = boxes.filter((box) => box.party !== null).length;
  if (signers > api.ESIGN_MAX_BOXES) {
    throw new BoxesRefused("ESIGN_BOXES_INVALID", `Esign signs at most ${api.ESIGN_MAX_BOXES} boxes that signers fill in; ${subject} has ${signers}`);
  }
  const prefilled = boxes.length - signers;
  if (prefilled > api.ESIGN_MAX_PREFILL_BOXES) {
    throw new BoxesRefused("ESIGN_BOXES_INVALID", `Esign draws at most ${api.ESIGN_MAX_PREFILL_BOXES} pre-filled boxes; ${subject} has ${prefilled}`);
  }
}

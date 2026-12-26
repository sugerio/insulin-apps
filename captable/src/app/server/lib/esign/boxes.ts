import { api } from "#shared";
import type { EsignPlacedField, EsignPrefillDefinition } from "./client.ts";
import { SIGNATURE_PAGE } from "./pdf.ts";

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
 * template's pre-filled fields once per name, where Esign lists a value typed for one (its default). None is fine: no
 * template or send needs a box for any signer.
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
  return parsed.data;
}

/**
 * A template's boxes as its row keeps them. The table takes no empty list (`esign_templates_fields_check`, and loosening
 * it would rebuild a table with triggers), so a template without boxes is kept as `[null]`, which `parseBoxes` reads as none.
 */
export function templateFields(boxes: readonly Box[]): string {
  return boxes.length > 0 ? JSON.stringify(boxes) : "[null]";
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

/** What a pre-filled value is called on the page: its label in `api.ESIGN_PREFILLS`. */
export function prefillLabel(name: string): string {
  return PREFILL_LABELS.get(name) ?? name;
}

/** Whether a party has a box to fill in, of any type, on any of the documents. */
const fillsIn = (documents: readonly { boxes: readonly Box[] }[], party: Party) =>
  documents.some((document) => document.boxes.some((box) => box.party === party));

/** The parties among these with no signature box: their boxes are filled in, but the document bears no signature of theirs. */
export function withoutSignature(boxes: readonly Box[], parties: readonly Party[]): Party[] {
  return parties.filter((party) => !boxes.some((box) => box.party === party && box.type === "Signature"));
}

/**
 * Who is asked to complete a packet: of those the grant waits for, whoever has a box to fill in, of any type; anyone
 * else isn't asked, and the grant is executed without them. With no box for anyone, everyone it waits for, on a
 * signature page Cap Table adds (`signaturePage`).
 */
export function signingParties(documents: readonly { boxes: readonly Box[] }[], waiting: readonly Party[]): { parties: Party[]; signaturePage: boolean } {
  const all = api.ESIGN_PARTIES.filter((party) => waiting.includes(party));
  const boxed = all.filter((party) => fillsIn(documents, party));
  return boxed.length > 0 ? { parties: boxed, signaturePage: false } : { parties: all, signaturePage: true };
}

/** Whether a packet's signers are still ones the grant waits for. */
export function partiesStillSign(parties: readonly Party[], waiting: readonly Party[]): boolean {
  return parties.length > 0 && parties.every((party) => waiting.includes(party));
}

/**
 * A packet's boxes: each document's boxes moved to the pages it starts on, those of a party that doesn't sign left out
 * (pre-filled boxes, nobody's, stay).
 */
export function packetBoxes(documents: readonly { boxes: readonly Box[]; firstPage: number }[], parties: readonly Party[]): Box[] {
  return documents.flatMap((document, index) => document.boxes
    .filter((box) => box.party === null || parties.includes(box.party))
    .map((box) => ({ ...box, id: `d${index + 1}-${box.id}`.slice(0, 64), page: box.page + document.firstPage - 1 })));
}

/** What the ids of the boxes on a signature page Cap Table added start with: a packet's row says so no other way. */
const ON_SIGNATURE_PAGE = "sigpage-";

/** Whether Cap Table added a signature page to the packet these boxes are on. */
export function hasSignaturePage(boxes: readonly Box[]): boolean {
  return boxes.some((box) => box.id.startsWith(ON_SIGNATURE_PAGE));
}

/** Boxes reviewed on a packet with a signature page, those on that page (its last) known by their ids as before. */
export function onSignaturePage(boxes: readonly Box[], page: number): Box[] {
  return boxes.map((box) => (box.page === page ? { ...box, id: `${ON_SIGNATURE_PAGE}${box.id}`.slice(0, 64) } : box));
}

/** A signature and a date box for each party on the signature page, where `pdf.ts` draws their lines. */
export function signaturePageBoxes(parties: readonly Party[], page: number): Box[] {
  return parties.flatMap((party, index): Box[] => {
    const at = SIGNATURE_PAGE.rows[index]!;
    const box = (type: SignerBoxType, rect: Box["rect"]): Box => ({ id: `${ON_SIGNATURE_PAGE}${party}-${SLUG[type]}`, type, party, page, required: true, rect });
    return [
      box("Signature", { x: SIGNATURE_PAGE.left, y: at, width: SIGNATURE_PAGE.signatureWidth, height: SIGNATURE_PAGE.height }),
      box("Date signed", { x: SIGNATURE_PAGE.dateLeft, y: at, width: SIGNATURE_PAGE.dateWidth, height: SIGNATURE_PAGE.height }),
    ];
  });
}

/** Refuses reviewed boxes where a party the packet goes to has no box, which Esign refuses, or more than Esign signs. */
export function assertSignable(boxes: readonly Box[], parties: readonly Party[]): void {
  const missing = parties.filter((party) => !fillsIn([{ boxes }], party));
  if (missing.length > 0) {
    const who = missing.map((party) => (party === "holder" ? "the holder" : "the company signatory")).join(" and ");
    throw new BoxesRefused("ESIGN_SIGNATURE_BOX_MISSING", `This packet goes to ${who}, who needs a box to fill in: place one`);
  }
  assertCounts(boxes, "this packet");
}

/** Boxes as Esign's placed fields, each with its id and whose it is ('' for a pre-filled box, which names its value). */
export function esignFields(boxes: readonly Box[]): (EsignPlacedField & { id: string; required: boolean })[] {
  return boxes.map((box) => ({
    id: box.id, type: box.type, role: box.party ?? "", page: box.page, required: box.required, rect: box.rect,
    ...(box.name !== undefined ? { name: box.name, label: box.label ?? prefillLabel(box.name) } : box.label !== undefined ? { label: box.label } : {}),
  }));
}

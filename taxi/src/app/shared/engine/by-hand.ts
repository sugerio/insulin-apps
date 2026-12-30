import { REVENU_QUEBEC_STYLE, formAmount, formNumber, styleOf, type FilledForm, type PlacedAmount, type PlacedMark } from "./forms.ts";
import { agencyOnSite, isRevenuQuebec, type ByHandWords, type FormLanguage, type FormSpec, type ListedAgency } from "./rules.ts";

// The forms of the agencies Taxi never draws on (rules.ts LISTED_AGENCIES) are listed instead, in any year: what
// fillForms places on each of them, for the person to write onto the agency's own form, where it goes (the page, the line
// as the form prints it, the column, or what a box named in words asks) and what to write there (an amount in the form's
// own style, a text in full, a number, or a tick).
// - Revenu Québec's (Chengjun Yuan's decision of 2026-12-22 on SUG-4203, until Revenu Québec says whether software may
//   fill in a TP-1 that is mailed): its guide (TP-1.G (2025-12), p. 8) asks a return filled in with software and mailed
//   for authorized software, the barcode page TPF-1.U, form TPF-1.W and an authorization number, which Taxi has none of.
//   The person copies each entry by hand onto its blank form.
// - The North Carolina, Massachusetts and Minnesota Departments of Revenue's (his decision of 2026-12-26 on SUG-10770,
//   until each answers Taxi's letter): the person types each entry into the agency's own fill-in form, as that form asks
//   for it: its amounts' sign and separators, the zeros it asks for, its capitals, its circles and the box marked for a
//   loss, each as the form's own settings say (forms.yaml).
// - The Connecticut Department of Revenue Services' (SUG-9749 §9.1, under the same decision): its forms aren't fill-in
//   forms, so the person writes each entry by hand, in blue or black ink, on its blank form printed, as the form's own
//   settings say, with each form's own notes.

/**
 * A field's key as its list names it: a line as the form prints it (`199`, `377.1`, `6a`), carried to another page
 * (`p3:199`) or printed again on it (`p2:64`, `64#2`); or a box named in words (`lastName`, `spouseYes`); with its
 * column in a table (`1@2`, `firstName@1`). Null for a key that is neither.
 */
export function byHandKey(key: string): { line?: string; box?: string; column?: string } | null {
  const line = /^(?:p\d+:)?(\d+[a-z]?(?:\.\d+)?)(?:#\d+)?(?:@(\w+))?$/.exec(key);
  if (line) return { line: line[1]!, ...(line[2] === undefined ? {} : { column: line[2] }) };
  const box = /^([A-Za-z][A-Za-z0-9]*)(?:@(\w+))?$/.exec(key);
  if (box) return { box: box[1]!, ...(box[2] === undefined ? {} : { column: box[2] }) };
  return null;
}

/** One entry to write onto a form: where it goes, and what to write. */
export interface ByHandRow {
  /** The field's key (forms.yaml). */
  key: string;
  /** The page of the form it is on, as the form's layout places it (not the key's `p<n>:`). */
  page: number;
  /** The line as the form prints it ("377.1"), or null for a box named in words. */
  line: string | null;
  /** A line printed more than once on its page (Schedule P's line 64, in sections 1 and 2): which one, from the top. */
  occurrence?: number;
  /** For `<row>@<n>`: the column's heading on the form. */
  column?: string;
  /** For a box named in words: what the form asks there. */
  box?: string;
  kind: "amount" | "count" | "text" | "tick";
  /** What to write: an amount in its form's style, the whole text, a number; null for a tick. */
  write: string | null;
  /** A tick on a form whose ticks are ovals: a circle to fill in. */
  oval?: true;
  /** A loss on a form that writes its amounts unsigned: how the box beside its line is marked, and that box in the form's words. */
  loss?: { mark: "fill" | "minus" | "cross"; box: string };
}

/** A form to fill in from the list: its version (in French when asked for), and its entries in the form's order. */
export interface ByHandForm {
  form: FormSpec;
  language: FormLanguage;
  rows: ByHandRow[];
}

/** A word of a listed form in a language: in English on a form with no French version. */
const wordsIn = (words: ByHandWords, language: FormLanguage) => words[language] ?? words.en;

/**
 * An amount as its form asks for it (styleOf: Revenu Québec's with a minus sign; a listed US form's in its own style, or
 * unsigned when it marks a loss beside its line), written whole: dollars, then the cents after a point (a comma in
 * French); or in whole dollars on a form that prints its own cents, or asks for whole dollars.
 */
export function byHandAmount(form: FormSpec, language: FormLanguage, amount: Pick<PlacedAmount, "value" | "decimals" | "fixed">): string {
  // Revenu Québec's in its style, whichever version's address the form is known by (it sets none of its own).
  const style = isRevenuQuebec(form) ? REVENU_QUEBEC_STYLE : styleOf(form);
  // A ratio, or a whole amount on a form that prints its own cents, is written as one number, as it is drawn.
  if ((form.wholeDollars && amount.value.isInteger()) || amount.decimals !== undefined) return formNumber(amount.value, style, language, amount.fixed ? amount.decimals : 0);
  const { dollars, cents } = formAmount(amount.value, style, language);
  return `${dollars}${language === "fr" ? "," : "."}${cents}`;
}

/**
 * The forms listed (`byHand`, the listed agencies'), in the rules' order, each with one row per entry fillForms placed
 * on it: its amounts (a loss's with the box to mark beside it), its ticks, texts and numbers, its tables' entries; in
 * the form's order, page by page from the top and from the left. A text is listed whole: with no box to fit, none is
 * too long.
 */
export function byHandList(filled: FilledForm[]): ByHandForm[] {
  return filled.filter((each) => each.form.byHand).map(({ form, language, amounts, marks }) => {
    const labels = form.byHand!;
    const fields = [...form.fields, ...(form.dependants?.fields ?? []), ...(form.slips?.fields ?? [])];
    // Each line's places on each page, from the top: where one is printed twice, the list says which.
    const tops = new Map<string, number[]>();
    for (const field of fields) {
      const parts = byHandKey(field.key);
      if (!parts?.line) continue;
      const at = `${field.page}:${parts.line}`;
      const ys = tops.get(at) ?? [];
      if (!ys.some((y) => Math.abs(y - field.y) < 1)) ys.push(field.y);
      tops.set(at, ys.sort((a, b) => b - a));
    }
    const rowOf = (entry: PlacedAmount | PlacedMark, kind: ByHandRow["kind"], write: string | null, more: Pick<ByHandRow, "oval" | "loss"> = {}): ByHandRow & { x: number; y: number } => {
      const parts = byHandKey(entry.key) ?? {};
      const ys = parts.line === undefined ? [] : (tops.get(`${entry.page}:${parts.line}`) ?? []);
      const occurrence = ys.length > 1 ? ys.findIndex((y) => Math.abs(y - entry.y) < 1) + 1 : 0;
      return {
        key: entry.key,
        page: entry.page,
        line: parts.line ?? null,
        ...(occurrence > 0 ? { occurrence } : {}),
        ...(parts.column === undefined ? {} : { column: wordsIn(labels.columns[parts.column]!, language) }),
        ...(parts.box === undefined ? {} : { box: wordsIn(labels.boxes[parts.box]!, language) }),
        kind,
        write,
        ...more,
        x: entry.x,
        y: entry.y,
      };
    };
    const dates = new Set(form.fields.flatMap((field) => (field.kind === "text" && field.cell !== undefined && (field.fact === "birthDate" || field.fact === "spouseBirthDate") ? [field.key] : [])));
    const rows = [
      ...amounts.map((amount) =>
        rowOf(amount, "amount", byHandAmount(form, language, amount), amount.negative ? { loss: { mark: amount.negative.mark, box: wordsIn(labels.boxes[amount.negative.box!]!, language) } } : {}),
      ),
      ...marks.map((mark) => {
        if (mark.kind === "tick") return rowOf(mark, "tick", null, form.ticks === "oval" ? { oval: true } : {});
        // A date in boxes is written as its boxes take it: the year, the month and the day.
        const write = dates.has(mark.key) && /^\d{8}$/.test(mark.text) ? `${mark.text.slice(0, 4)} ${mark.text.slice(4, 6)} ${mark.text.slice(6)}` : mark.text;
        return rowOf(mark, mark.kind, write);
      }),
    ].sort((one, two) => one.page - two.page || two.y - one.y || one.x - two.x);
    return { form, language, rows: rows.map(({ x: _x, y: _y, ...row }) => row) };
  });
}

/** What a page of the list says, in the language of the forms it lists. */
export interface ByHandSheet {
  title: string;
  intro: string[];
  sections: { heading: string; rows: { text: string; amount?: string; notes?: string[] }[] }[];
  /** What the PDF's placeholder for a character it can't print stands for, in the list's language (forms-pdf.ts). */
  placeholder: string;
}

/**
 * What the PDF writes for a character no font of it has (server/lib/forms-pdf.ts: Chinese, Japanese or Korean writing,
 * Arabic, Hebrew, emoji), on the list and the worksheet: a dotted circle, which no one reads as a letter.
 */
export const PLACEHOLDER = "\u25CC";
/** What PLACEHOLDER stands for, said once under the title of a page that shows it, in each language. */
export const PLACEHOLDER_MEANS: Record<FormLanguage, string> = {
  en: `${PLACEHOLDER} stands for a character Taxi can't print, such as Chinese, Japanese or Korean writing, Arabic, Hebrew or an emoji: where you copy that text onto a form, write it as you typed it.`,
  fr: `${PLACEHOLDER} tient la place d’un caractère que Taxi ne peut pas imprimer, comme l’écriture chinoise, japonaise ou coréenne, l’arabe, l’hébreu ou un émoji : là où vous recopiez ce texte sur un formulaire, écrivez-le tel que vous l’avez saisi.`,
};

/** Revenu Québec's list of software it has authorized for people filing their own return. */
export const AUTHORIZED_SOFTWARE =
  "https://www.revenuquebec.ca/fr/partenaires/produits-autorises/logiciels-autorises/declaration-de-revenus-des-particuliers-grand-public/";
const AUTHORIZED_SOFTWARE_TITLE = "Logiciels autorisés pour la production de la déclaration de revenus des particuliers – Grand public";

const ORDINALS: Record<FormLanguage, string[]> = { en: ["first", "second", "third", "fourth", "fifth"], fr: ["1re", "2e", "3e", "4e", "5e"] };

/** Where an entry goes, in words: "Page 2, line 199", "Page 2, line 64 (the second on the page), column Work premium". */
export function byHandWhere(row: ByHandRow, language: FormLanguage): string {
  const fr = language === "fr";
  const ordinal = row.occurrence === undefined ? "" : (ORDINALS[language][row.occurrence - 1] ?? `${row.occurrence}${fr ? "e" : "th"}`);
  const where =
    row.line !== null
      ? `${fr ? "ligne" : "line"} ${row.line}${ordinal ? (fr ? ` (la ${ordinal} sur la page)` : ` (the ${ordinal} on the page)`) : ""}`
      : row.box!;
  const column = row.column === undefined ? "" : fr ? `, colonne « ${row.column} »` : `, column "${row.column}"`;
  return `Page ${row.page}, ${where}${column}`;
}

/** What to write for an entry, in words: the amount, text or number, or that its box is ticked (its circle filled in). */
export function byHandWrite(row: ByHandRow, language: FormLanguage): string {
  return row.write ?? (language === "fr" ? "Cochez la case" : row.oval ? "Fill in the circle" : "Tick the box");
}

/**
 * What a loss's row says besides its amount, written unsigned (a listed US form's, in English): to mark the box beside
 * its line, named as the form's `byHand` words name it, and how. Undefined for any other row.
 */
export function byHandLoss(row: ByHandRow): string | undefined {
  if (!row.loss) return undefined;
  const { mark, box } = row.loss;
  const how = mark === "cross" ? `mark an X in ${box}` : mark === "minus" ? `type "-" in ${box}` : `fill in ${box}`;
  return `A loss: type it without a sign, and ${how}`;
}

/** An agency's name as the owner of its forms: "the North Carolina Department of Revenue's", "the Connecticut Department of Revenue Services'". */
function agencyOwns(agency: ListedAgency): string {
  return `the ${agency.name}${agency.name.endsWith("s") ? "'" : "'s"}`;
}

/**
 * What the download lists of an agency's forms, which Taxi doesn't fill in: "the list of what to copy by hand onto Revenu
 * Québec's forms", "the list of what to write by hand on the Connecticut Department of Revenue Services' forms", "the list
 * of what to type into the North Carolina Department of Revenue's fill-in forms".
 */
export function listOf(agency: ListedAgency): string {
  if (agency.entry === "typed") return `the list of what to type into ${agencyOwns(agency)} fill-in forms`;
  return agency.state === undefined ? `the list of what to copy by hand onto ${agency.name}'s forms` : `the list of what to write by hand on ${agencyOwns(agency)} forms`;
}

/** The listed agency whose form a listed form is: its site's (compile.ts checks a listed form is its agency's). */
export function listedBy(form: Pick<FormSpec, "id" | "url" | "french">): ListedAgency {
  const agency = agencyOnSite(form);
  if (!agency) throw new Error(`${form.id} is on no listed agency's site`);
  return agency;
}

/** The list's pages for each agency whose forms are listed, in the order of its first form: one list per agency. */
export function byHandSheets(forms: ByHandForm[], about: { name: string; year: number; language: FormLanguage }): ByHandSheet[] {
  const byAgency = new Map<ListedAgency, ByHandForm[]>();
  for (const each of forms) {
    const agency = listedBy(each.form);
    byAgency.set(agency, [...(byAgency.get(agency) ?? []), each]);
  }
  return [...byAgency.values()].map((each) => byHandSheet(each, about));
}

/**
 * One agency's list's pages: what it is and how to use it, then each form with its PDF's address and its entries. For
 * Revenu Québec, to copy by hand onto its blank forms, in English or in French; for a US agency, in English, with each
 * form's own notes (`byHand.notes`) under its address, to type into its own fill-in forms, or to write by hand on its
 * blank forms printed (the Connecticut Department of Revenue Services').
 */
export function byHandSheet(forms: ByHandForm[], { name, year, language }: { name: string; year: number; language: FormLanguage }): ByHandSheet {
  const agency = listedBy(forms[0]!.form);
  if (forms.some(({ form }) => listedBy(form) !== agency)) throw new Error(`A list is one agency's: ${forms.map(({ form }) => form.id).join(", ")} aren't all the ${agency.name}'s`);
  if (agency.entry === "typed") return typedSheet(forms, agency, { name, year });
  if (agency.state !== undefined) return handSheet(forms, agency, { name, year });
  const fr = language === "fr";
  const sections = forms.map(({ form, rows }) => ({
    heading: form.title,
    rows: [
      { text: fr ? `Formulaire vierge à imprimer : ${form.url}` : `Blank form to print: ${form.url}` },
      ...rows.map((row) => ({ text: byHandWhere(row, language), amount: byHandWrite(row, language) })),
    ],
  }));
  return fr
    ? {
        title: `${name} : vos formulaires ${year} de Revenu Québec, à remplir à la main`,
        intro: [
          "Taxi ne remplit pas les formulaires de Revenu Québec. Cette liste donne, formulaire par formulaire, ce qu’il faut inscrire à chaque ligne et dans chaque case des formulaires de Revenu Québec : imprimez chaque formulaire vierge à l’adresse donnée sous son titre, et recopiez-y chaque inscription à la main.",
          "Les montants sont écrits comme Revenu Québec les demande : un montant négatif avec un signe moins. Une ligne qui n’est pas dans la liste reste vide, sauf si la feuille de travail vous demande de la remplir vous-même.",
          `Signez ensuite votre déclaration TP-1 et postez-la à Revenu Québec avec ces annexes. Vous pouvez aussi la produire avec un logiciel autorisé par Revenu Québec : « ${AUTHORIZED_SOFTWARE_TITLE} », ${AUTHORIZED_SOFTWARE}`,
        ],
        sections,
        placeholder: PLACEHOLDER_MEANS.fr,
      }
    : {
        title: `${name}: your ${year} Revenu Québec forms, to fill in by hand`,
        intro: [
          "Taxi doesn't fill in Revenu Québec's forms. This list gives, form by form, what to write on each line and in each box of Revenu Québec's own forms: print each blank form from the address under its title, and copy each entry onto it by hand.",
          "Amounts are written as Revenu Québec asks: a negative amount with a minus sign. A line that isn't in the list stays blank, unless the worksheet asks you to fill it in yourself.",
          `Then sign your TP-1 and mail it to Revenu Québec with these schedules. Or file it with software Revenu Québec has authorized: its list for people filing their own return is "${AUTHORIZED_SOFTWARE_TITLE}", ${AUTHORIZED_SOFTWARE}`,
        ],
        sections,
        placeholder: PLACEHOLDER_MEANS.en,
      };
}

/**
 * A US agency's list (Chengjun Yuan's decision of 2026-12-26 on SUG-10770): to type into its own fill-in forms, which the
 * person then prints, signs and mails, until the agency says whether its rules for tax software let Taxi fill them in.
 */
function typedSheet(forms: ByHandForm[], agency: ListedAgency, { name, year }: { name: string; year: number }): ByHandSheet {
  return {
    title: `${name}: your ${year} ${agency.name} forms, to type into its fill-in forms`,
    intro: [
      `Taxi doesn't fill in the ${agency.name}'s forms until it says whether its rules for tax software let Taxi do so. This list gives, form by form, what to type into each line and box of its own fill-in forms: open each fill-in form from the address under its title, and type into it each entry listed.`,
      "Each entry is written as its form asks for it: its amounts' sign and punctuation, the zeros it asks for, and its capitals. A line that isn't in the list stays blank.",
      "Also type in what the list doesn't have: the social security numbers, your address and the other entries the worksheet names. Some of these forms say not to write anything on them by hand.",
      `Then print the forms as the ${agency.name}'s printing instructions say, sign them and mail them as the worksheet says. Don't mail this list.`,
    ],
    sections: forms.map(({ form, rows }) => ({
      heading: form.title,
      rows: [
        { text: `Fill-in form to open: ${form.url}`, ...(form.byHand?.notes ? { notes: form.byHand.notes } : {}) },
        ...rows.map((row) => {
          const loss = byHandLoss(row);
          return { text: byHandWhere(row, "en"), amount: byHandWrite(row, "en"), ...(loss ? { notes: [loss] } : {}) };
        }),
      ],
    })),
    placeholder: PLACEHOLDER_MEANS.en,
  };
}

/**
 * A US agency's list by hand (SUG-9749 §9.1): to write in blue or black ink on its own blank forms, printed, which the
 * person then signs and mails, until the agency says whether its rules for tax software let Taxi fill them in.
 */
function handSheet(forms: ByHandForm[], agency: ListedAgency, { name, year }: { name: string; year: number }): ByHandSheet {
  return {
    title: `${name}: your ${year} ${agency.name} forms, to fill in by hand`,
    intro: [
      `Taxi doesn't fill in ${agencyOwns(agency)} forms until it says whether its rules for tax software let Taxi do so. This list gives, form by form, what to write on each line and in each box of its own forms: print each blank form from the address under its title, and write each entry listed on it by hand, in blue or black ink.`,
      "Each entry is written as its form asks for it: its amounts' sign, the zeros it asks for, and its decimals. A line that isn't in the list stays blank, unless the notes under its form's address or the worksheet ask you to fill it in yourself.",
      "Also write what the list doesn't have: the social security numbers, your address and the other entries the worksheet names.",
      "Then sign the forms and mail them as the worksheet says. Don't mail this list.",
    ],
    sections: forms.map(({ form, rows }) => ({
      heading: form.title,
      rows: [
        { text: `Blank form to print: ${form.url}`, ...(form.byHand?.notes ? { notes: form.byHand.notes } : {}) },
        ...rows.map((row) => {
          const loss = byHandLoss(row);
          return { text: byHandWhere(row, "en"), amount: byHandWrite(row, "en"), ...(loss ? { notes: [loss] } : {}) };
        }),
      ],
    })),
    placeholder: PLACEHOLDER_MEANS.en,
  };
}

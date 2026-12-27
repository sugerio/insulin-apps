import { REVENU_QUEBEC_STYLE, formAmount, formNumber, type FilledForm, type PlacedAmount, type PlacedMark } from "./forms.ts";
import type { FormLanguage, FormSpec } from "./rules.ts";

// Revenu Québec's forms are never drawn on (Chengjun Yuan's decision of 2026-12-22 on SUG-4203, until Revenu Québec says
// whether software may fill in a TP-1 that is mailed): its guide (TP-1.G (2025-12), p. 8) asks a return filled in with
// software and mailed for authorized software, the barcode page TPF-1.U, form TPF-1.W and an authorization number, which
// Taxi has none of. So the return lists what fillForms places on each of them, in any year, for the person to copy by
// hand onto Revenu Québec's own form: where it goes (the page, the line as the form prints it, the column, or what a box
// named in words asks) and what to write there (an amount in Revenu Québec's style, a text in full, a number, or a tick).

/**
 * A field's key as its list names it: a line as the form prints it (`199`, `377.1`), carried to another page
 * (`p3:199`) or printed again on it (`p2:64`, `64#2`); or a box named in words (`lastName`, `spouseYes`); with its
 * column in a table (`1@2`, `firstName@1`). Null for a key that is neither.
 */
export function byHandKey(key: string): { line?: string; box?: string; column?: string } | null {
  const line = /^(?:p\d+:)?(\d+(?:\.\d+)?)(?:#\d+)?(?:@(\w+))?$/.exec(key);
  if (line) return { line: line[1]!, ...(line[2] === undefined ? {} : { column: line[2] }) };
  const box = /^([A-Za-z][A-Za-z0-9]*)(?:@(\w+))?$/.exec(key);
  if (box) return { box: box[1]!, ...(box[2] === undefined ? {} : { column: box[2] }) };
  return null;
}

/** One entry to copy onto a form by hand: where it goes, and what to write. */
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
  /** What to write: an amount in Revenu Québec's style, the whole text, a number; null for a tick. */
  write: string | null;
}

/** A form to fill in by hand: its version (in French when asked for), and its entries in the form's order. */
export interface ByHandForm {
  form: FormSpec;
  language: FormLanguage;
  rows: ByHandRow[];
}

/**
 * An amount as Revenu Québec asks for it (a negative one with a minus sign), written whole: dollars, then the cents after
 * a point (a comma in French). Only Revenu Québec's forms are copied by hand (compile.ts).
 */
export function byHandAmount(form: FormSpec, language: FormLanguage, amount: Pick<PlacedAmount, "value" | "decimals" | "fixed">): string {
  const style = REVENU_QUEBEC_STYLE;
  // A ratio, or a whole amount on a form that prints its own cents, is written as one number, as it is drawn.
  if ((form.wholeDollars && amount.value.isInteger()) || amount.decimals !== undefined) return formNumber(amount.value, style, language, amount.fixed ? amount.decimals : 0);
  const { dollars, cents } = formAmount(amount.value, style, language);
  return `${dollars}${language === "fr" ? "," : "."}${cents}`;
}

/**
 * The forms copied by hand (`byHand`, Revenu Québec's), in the rules' order, each with one row per entry fillForms placed
 * on it: its amounts, its ticks, texts and numbers, its tables' entries; in the form's order, page by page from the top
 * and from the left. A text is listed whole: with no box to fit, none is too long.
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
    const rowOf = (entry: PlacedAmount | PlacedMark, kind: ByHandRow["kind"], write: string | null): ByHandRow & { x: number; y: number } => {
      const parts = byHandKey(entry.key) ?? {};
      const ys = parts.line === undefined ? [] : (tops.get(`${entry.page}:${parts.line}`) ?? []);
      const occurrence = ys.length > 1 ? ys.findIndex((y) => Math.abs(y - entry.y) < 1) + 1 : 0;
      return {
        key: entry.key,
        page: entry.page,
        line: parts.line ?? null,
        ...(occurrence > 0 ? { occurrence } : {}),
        ...(parts.column === undefined ? {} : { column: labels.columns[parts.column]![language] }),
        ...(parts.box === undefined ? {} : { box: labels.boxes[parts.box]![language] }),
        kind,
        write,
        x: entry.x,
        y: entry.y,
      };
    };
    const dates = new Set(form.fields.flatMap((field) => (field.kind === "text" && field.cell !== undefined && (field.fact === "birthDate" || field.fact === "spouseBirthDate") ? [field.key] : [])));
    const rows = [
      ...amounts.map((amount) => rowOf(amount, "amount", byHandAmount(form, language, amount))),
      ...marks.map((mark) => {
        if (mark.kind === "tick") return rowOf(mark, "tick", null);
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

/** What to write for an entry, in words: the amount, text or number, or that its box is ticked. */
export function byHandWrite(row: ByHandRow, language: FormLanguage): string {
  return row.write ?? (language === "fr" ? "Cochez la case" : "Tick the box");
}

/** The list's pages: what it is and how to use it, then each form with its blank PDF's address and its entries. */
export function byHandSheet(forms: ByHandForm[], { name, year, language }: { name: string; year: number; language: FormLanguage }): ByHandSheet {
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

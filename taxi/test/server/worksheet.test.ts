import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { answerRow } from "../../src/app/server/lib/forms.ts";
import { NOTO_SANS_REGULAR } from "../../src/app/server/fonts/noto-sans-regular.ts";
import { buildReturnPdf, type Worksheet, type WorksheetRow } from "../../src/app/server/lib/forms-pdf.ts";
import type { Question, RuleSet } from "../../src/app/shared/engine/rules.ts";
import { readStatePart, statePartOf } from "../../src/app/shared/engine/stored.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { PLACEHOLDER, PLACEHOLDER_MEANS, byHandSheet } from "../../src/app/shared/engine/by-hand.ts";
import { isRevenuQuebec } from "../../src/app/shared/engine/rules.ts";
import { fontsOf, linesOf, overlap, overlapsOf, textsOf, type PageText } from "../support/pdf.ts";
import { COMPILED_ROOT } from "../../scripts/rules-source.ts";

// The worksheet's rows as printed, read back with pdfjs: a row's text wraps to the left of the amount column, and its
// answer or amount goes at the right, beside the text's first line when it leaves 6 points between them, else on a
// line of its own under the text, wrapped to the column. A row's text and answer stay on one page. Names and amounts
// are fictional.

const TITLE = "Alex Rivera: 2025 US return worksheet";
/** The page's margins (54 points), and where the text column ends: 110 points short of the right margin. */
const LEFT = 54;
const RIGHT = 558;
const TEXT_RIGHT = 448;
/** The page's top and bottom margins: no text's box goes past them. */
const TOP = 738;
const BOTTOM = 54;
const us = rulesFor("us", 2025)!;

const sheet = (rows: WorksheetRow[], heading = "Answers"): Worksheet => ({ title: TITLE, intro: [], sections: [{ heading, rows }] });
const print = async (worksheet: Worksheet) => textsOf(await buildReturnPdf([], () => worksheet));
/** A page's texts but the title and the section's heading. */
const rowsOf = (page: PageText[], heading = "Answers") => page.filter((text) => text.text !== TITLE && text.text !== heading);
const endOf = (text: PageText) => text.x + text.width;
/** Whether a text's box is within the page's margins. */
const inMargins = (text: PageText) =>
  text.x >= LEFT - 0.01 && endOf(text) <= RIGHT + 0.01 && text.y - 0.207 * text.size >= BOTTOM - 0.01 && text.y + 0.718 * text.size <= TOP + 0.01;

describe("a worksheet row", () => {
  it("puts an answer too wide to go beside its question under it: the HSA's family coverage", async () => {
    const row = answerRow(us, us.questions.get("hsaCoverage")!, "family");
    expect(row).toEqual({
      text: "A health savings account (HSA): Your high-deductible health plan covered",
      amount: "You and at least one other person (family coverage)",
    });
    const [page, ...more] = await print(sheet([row]));
    expect(more).toEqual([]);
    const texts = rowsOf(page!);
    const answer = texts.filter((text) => text.text === row.amount);
    expect(answer).toHaveLength(1);
    const question = texts.filter((text) => text.text !== row.amount);
    expect(question.map((text) => text.text).join(" ")).toBe(row.text);
    // The answer's box meets none of the question's: it is right-aligned on a line of its own, under the whole text.
    for (const line of question) expect(overlap(line, answer[0]!), line.text).toBe(false);
    expect(endOf(answer[0]!)).toBeCloseTo(RIGHT, 1);
    expect(answer[0]!.y).toBeLessThan(Math.min(...question.map((line) => line.y)));
    expect(question.every((line) => line.x === LEFT && endOf(line) <= TEXT_RIGHT + 0.01)).toBe(true);
  });

  it("keeps an answer that fits beside its question's first line there, at least 6 points from it", async () => {
    const fits = answerRow(us, us.questions.get("hsaAllYear")!, "yes");
    const amount: WorksheetRow = {
      text: "Schedule 1, line 13: the health savings account deduction, from Form 8889, line 13, which is the smaller of what you put in and your limit",
      amount: "$1,234,567.89",
    };
    const [page] = await print(sheet([fits, amount]));
    const texts = rowsOf(page!);
    for (const row of [fits, amount]) {
      const answer = texts.find((text) => text.text === row.amount)!;
      const first = texts.find((text) => row.text.startsWith(text.text) && text.x === LEFT)!;
      expect(answer.y, row.text).toBe(first.y);
      expect(endOf(answer)).toBeCloseTo(RIGHT, 1);
      expect(answer.x - endOf(first)).toBeGreaterThanOrEqual(6);
    }
    // The amount's question takes two lines; the answer stays on the first.
    expect(texts.filter((text) => text.x === LEFT).length).toBeGreaterThanOrEqual(3);
    expect(overlapsOf(page!)).toEqual([]);
  });

  it("puts an answer beside its question while 6 points or more are left between them, and under it once fewer are", async () => {
    // Widths as the worksheet measures them: Helvetica at 9 points, without kerning.
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const width = (text: string) => [...text].reduce((sum, char) => sum + font.widthOfTextAtSize(char, 9), 0);
    const text = "Taxable interest";
    let count = 0;
    while (width(text) + 6 + width("x".repeat(count + 1)) <= RIGHT - LEFT) count += 1;
    const [page] = await print(sheet([
      { text, amount: "x".repeat(count) },
      { text: `${text} again`, amount: "x".repeat(count + 1) },
    ]));
    const texts = rowsOf(page!);
    const [first, second] = [text, `${text} again`].map((each) => texts.find((item) => item.text === each)!);
    const fits = texts.find((item) => item.text === "x".repeat(count))!;
    const over = texts.find((item) => item.text === "x".repeat(count + 1))!;
    expect(fits.y).toBe(first!.y);
    expect(fits.x - endOf(first!)).toBeGreaterThanOrEqual(6);
    expect(fits.x - endOf(first!)).toBeLessThan(6 + width("x"));
    expect(over.y).toBeLessThan(second!.y);
    expect(endOf(over)).toBeCloseTo(RIGHT, 1);
    expect(overlapsOf(page!)).toEqual([]);
  });

  it("wraps an answer longer than a line at the column's width, each line right-aligned under the question", async () => {
    const long =
      "Lived in Toronto, Ontario from January 1 to March 31, then in Buffalo, New York from April 1 to December 31, working for Maple Corp the whole year from its offices in both cities, with a home office in each of them for part of the year";
    const note = "= the days you lived in each place";
    const [page] = await print(sheet([{ text: "Where you lived and worked in 2025", amount: long, notes: [note] }]));
    const texts = rowsOf(page!);
    const question = texts.find((text) => text.text === "Where you lived and worked in 2025")!;
    const noted = texts.find((text) => text.text === note)!;
    const lines = texts.filter((text) => text !== question && text !== noted);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.map((line) => line.text).join(" ")).toBe(long);
    for (const line of lines) {
      expect(line.y).toBeLessThan(question.y);
      expect(line.x).toBeGreaterThanOrEqual(LEFT - 0.01);
      expect(endOf(line)).toBeCloseTo(RIGHT, 1);
    }
    // The row's notes follow its answer.
    expect(noted.y).toBeLessThan(Math.min(...lines.map((line) => line.y)));
    expect(noted.x).toBe(LEFT + 12);
    expect(overlapsOf(page!)).toEqual([]);
  });

  it("cuts a word longer than a line, in the question and in its answer", async () => {
    const word = "W".repeat(60);
    const answer = "X".repeat(90);
    const [page] = await print(sheet([{ text: `Employer ${word} Ltd`, amount: answer }]));
    const texts = rowsOf(page!);
    const question = texts.filter((text) => text.x === LEFT);
    expect(question.length).toBeGreaterThanOrEqual(2);
    expect(question.map((text) => text.text).join("").replace(/ /g, "")).toBe(`Employer${word}Ltd`);
    for (const line of question) expect(endOf(line), line.text).toBeLessThanOrEqual(TEXT_RIGHT + 0.01);
    const cut = texts.filter((text) => /^X+$/.test(text.text));
    expect(cut.length).toBeGreaterThanOrEqual(2);
    expect(cut.map((text) => text.text).join("")).toBe(answer);
    for (const line of cut) expect(line.x).toBeGreaterThanOrEqual(LEFT - 0.01);
    expect(overlapsOf(page!)).toEqual([]);
  });

  it("moves a row whose answer's line doesn't fit at the bottom of a page to the next page whole, text and answer", async () => {
    const row = answerRow(us, us.questions.get("hsaCoverage")!, "family");
    let moved = 0;
    // Rows of one line before it, as many as bring it to each place at the foot of the first page.
    for (let count = 38; count <= 52; count += 1) {
      const fillers = Array.from({ length: count }, (_, index) => ({ text: `Filler ${index + 1}`, amount: "$1.00" }));
      const pages = await print(sheet([...fillers, row]));
      const placed = pages.flatMap((page, index) => page.map((text) => ({ ...text, page: index })));
      const last = placed.findLast((text) => text.text === `Filler ${count}`)!;
      const after = placed
        .filter((text) => text.page > last.page || (text.page === last.page && text.y < last.y - 1))
        .sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
      expect(after.map((text) => text.text).join(" "), `${count} rows before`).toBe(`${row.text} ${row.amount}`);
      expect(new Set(after.map((text) => text.page)).size, `${count} rows before`).toBe(1);
      if (after[0]!.page > last.page) moved += 1;
      for (const page of pages) expect(overlapsOf(page)).toEqual([]);
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("keeps a section's heading on the page of its first row, wherever the section before it ends, inside the margins", async () => {
    let moved = 0;
    // Rows of one line in the section before, as many as bring the heading to each place at the foot of the first page.
    for (let count = 38; count <= 52; count += 1) {
      const fillers = Array.from({ length: count }, (_, index) => ({ text: `Filler ${index + 1}`, amount: "$1.00" }));
      const pages = await print({ title: TITLE, intro: [], sections: [{ heading: "Answers", rows: fillers }, { heading: "Slips", rows: [{ text: "Taxable interest", amount: "$2.00" }] }] });
      const placed = pages.flatMap((page, index) => page.map((text) => ({ ...text, page: index })));
      const heading = placed.find((text) => text.text === "Slips")!;
      const first = placed.find((text) => text.text === "Taxable interest")!;
      expect(first.page, `${count} rows before`).toBe(heading.page);
      expect(first.y, `${count} rows before`).toBeLessThan(heading.y);
      if (heading.page > placed.find((text) => text.text === `Filler ${count}`)!.page) moved += 1;
      for (const page of pages) {
        expect(overlapsOf(page)).toEqual([]);
        expect(page.filter((text) => !inMargins(text)).map((text) => text.text)).toEqual([]);
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("starts a row longer than a page where it is, and goes on over the next, inside the margins", async () => {
    const text = Array.from({ length: 900 }, (_, index) => `word${index + 1}`).join(" ");
    const row = answerRow(us, us.questions.get("hsaCoverage")!, "family");
    const pages = await print(sheet([{ text, amount: row.amount }]));
    expect(pages.length).toBe(2);
    // The text begins on the first page, under the heading, and the answer ends it on the second.
    expect(pages[0]!.some((item) => item.text.startsWith("word1 word2 "))).toBe(true);
    expect(pages[1]!.at(-1)!.text).toBe(row.amount);
    expect(pages.flat().filter((item) => item.text.startsWith("word")).map((item) => item.text).join(" ")).toBe(text);
    for (const page of pages) {
      expect(overlapsOf(page)).toEqual([]);
      for (const item of page) expect(inMargins(item), item.text).toBe(true);
    }
  });
});

// Names as typed (SUG-11124): Helvetica writes Windows-1252, and the fallback font, Noto Sans, embedded only when a PDF
// needs it, writes Latin Extended-A and -B, Latin Extended Additional (Vietnamese), Greek and Cyrillic. What neither has
// (Chinese, Japanese or Korean writing, Arabic, Hebrew, emoji) shows as a placeholder the worksheet explains, never "?".
// The names are fictional.
describe("a name on the worksheet", () => {
  const HELVETICA = ["Helvetica", "Helvetica-Bold"];
  const NAMES = ["Zoë Łukasiewicz-Nguyễn", "Małgorzata Żółkiewska-Wójcik", "Trần Thị Hương Giang", "Ζωή Παπαδοπούλου", "Анна Сергеевна Петрова", "Đặng Quốc Việt"];
  const joined = (pages: PageText[][]) => pages.flat().map((line) => line.text).join(" ");

  it("reads back as typed in Polish, Vietnamese, Greek and Cyrillic, in the fallback font, a wrapped or right-aligned line inside the margins", async () => {
    const long = `Names on the return: ${NAMES.join(", ")}, and again ${NAMES.join(", ")}`;
    const rows: WorksheetRow[] = [
      ...NAMES.map((name) => ({ text: "Name on the return", amount: name })),
      { text: long, amount: NAMES.join("; "), notes: [`Spelled as typed: ${NAMES.join(", ")}`] },
    ];
    const bytes = await buildReturnPdf([], () => ({ title: `${NAMES[0]}: 2026 US return worksheet`, intro: [], sections: [{ heading: "Ζωή and Анна", rows }] }));
    const pages = await linesOf(bytes);
    expect(pages).toHaveLength(1);
    const lines = pages[0]!;
    // Each name beside its row, right-aligned at the margin, as one line read back in NFC.
    for (const name of NAMES) {
      const answer = lines.filter((line) => line.text === name);
      expect(answer, name).toHaveLength(1);
      expect(endOf(answer[0]!)).toBeCloseTo(RIGHT, 1);
      expect(name.normalize("NFC")).toBe(name);
    }
    expect(lines.find((line) => line.size === 14)!.text).toBe(`${NAMES[0]}: 2026 US return worksheet`);
    expect(lines.some((line) => line.text === "Ζωή and Анна")).toBe(true);
    // The long row wraps within the text column, its answer under it within the margins, and nothing is lost.
    const text = joined(pages);
    expect(text).toContain(long.slice(0, 40));
    // Twice in the long row, once in its answer and its note, once beside its own row; the first in the title too.
    for (const name of NAMES) expect(text.split(name).length - 1, name).toBe(name === NAMES[0] ? 6 : 5);
    expect(text).not.toContain("?");
    for (const line of lines) expect(inMargins(line), line.text).toBe(true);
    for (const line of lines.filter((each) => each.x === LEFT)) expect(endOf(line), line.text).toBeLessThanOrEqual(TEXT_RIGHT + 0.01);
    expect(lines.filter((line) => line.x > LEFT && line.size === 9 && line.text !== NAMES.join("; ") && !NAMES.includes(line.text)).every((line) => Math.abs(endOf(line) - RIGHT) < 0.05)).toBe(true);
    expect(overlapsOf(lines)).toEqual([]);
    expect(PLACEHOLDER_MEANS.en).not.toBe("");
    expect(text).not.toContain(PLACEHOLDER);
    // One fallback font, a subset, beside Helvetica.
    const fonts = await fontsOf(bytes);
    expect(fonts.filter((font) => !HELVETICA.includes(font)).map((font) => font.replace(/-\d+$/, ""))).toEqual(["NotoSans-Regular"]);
  });

  it("prints an accent typed after its letter as one letter: Zoe and U+0308 is Zoë, in Helvetica", async () => {
    const bytes = await buildReturnPdf([], () => sheet([{ text: "Name on the return", amount: "Zoe\u0308 O’Connor" }]));
    const [page] = await textsOf(bytes);
    const answer = page!.find((item) => item.text === "Zoë O’Connor");
    expect(answer).toBeDefined();
    expect(endOf(answer!)).toBeCloseTo(RIGHT, 1);
    expect(await fontsOf(bytes)).toEqual(HELVETICA);
  });

  it("places an accent NFC doesn't compose with its letter on that letter, as the font positions it: q and U+0308, а and U+0301", async () => {
    const name = "Maq\u0308 Ла\u0301да";
    expect(name.normalize("NFC")).toBe(name);
    const bytes = await buildReturnPdf([], () => sheet([{ text: "Name on the return", amount: name }]));
    // Read back as typed, the accents with their letters, right-aligned at the margin.
    const line = (await linesOf(bytes))[0]!.find((each) => each.text.startsWith("Ma"))!;
    expect(line.text).toBe(name);
    expect(endOf(line)).toBeCloseTo(RIGHT, 1);
    // Each accent's outline is centred on its letter, within half a point: Noto Sans draws U+0308 centred on where it
    // is drawn, and U+0301 left of it, so drawn at the letter's end (unplaced) the diaeresis would be 2.4 points off.
    const glyphs = fontkit.create(Buffer.from(NOTO_SANS_REGULAR.replace(/\s/g, ""), "base64"));
    const [page] = await textsOf(bytes);
    for (const [letter, accent] of [["q", "\u0308"], ["а", "\u0301"]] as const) {
      const at = page!.findIndex((item) => item.text === accent);
      const base = page![at - 1]!;
      expect(base.text).toBe(letter);
      const box = glyphs.glyphForCodePoint(accent.codePointAt(0)!).bbox;
      const centre = page![at]!.x + ((box.minX + box.maxX) / 2) * (9 / glyphs.unitsPerEm);
      expect(Math.abs(centre - (base.x + base.width / 2)), letter).toBeLessThan(0.5);
    }
  });

  it("keeps an accent typed after a space with it when a line wraps", async () => {
    // A space and U+0301 are one grapheme: the line breaks at another space, never between them, so "A" and "B" share a
    // line, after a first word of each length that brings "A" to the line's end (each x is 4.5 points).
    let ended = 0;
    for (let count = 70; count <= 86; count += 1) {
      const text = `${"x".repeat(count)} A \u0301B`;
      const [page] = await textsOf(await buildReturnPdf([], () => sheet([{ text }])));
      const a = page!.find((item) => /(^|\s)A(\s|$)/.test(item.text))!;
      const b = page!.find((item) => item.text.trim() === "B")!;
      expect(b.y, `${count} x`).toBe(a.y);
      expect(endOf(b), `${count} x`).toBeLessThanOrEqual(TEXT_RIGHT + 0.01);
      if (b.y < page!.find((item) => item.text.startsWith("xxx"))!.y) ended += 1;
    }
    expect(ended).toBeGreaterThan(0);
  });

  it("embeds no fallback font in a PDF whose text is all Windows-1252, and draws it as before: one text a line, in Helvetica, measured without kerning", async () => {
    // Windows-1252's accents and punctuation, with the characters written as their plain form (≤, −) and a no-break space.
    const name = "Zoë O’Connor-Façade";
    const bytes = await buildReturnPdf([], () => ({
      title: `${name}: 2026 US return worksheet`,
      intro: ["Amounts ≤ $1,000 − or “so” — are “written” as typed: café, naïve, Ærø, Œuvre, €5"],
      sections: [{ heading: "Answers", rows: [{ text: "Name on the return", amount: name }] }],
    }));
    expect(await fontsOf(bytes)).toEqual(HELVETICA);
    const [page] = await textsOf(bytes);
    const texts = page!.map((item) => item.text);
    expect(texts).toEqual([`${name}: 2026 US return worksheet`, "Amounts <= $1,000 - or “so” — are “written” as typed: café, naïve, Ærø, Œuvre, €5", "Answers", name, "Name on the return"]);
    // The answer ends at the margin, measured as Helvetica draws it: its characters' widths, without kerning.
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const width = [...name].reduce((sum, char) => sum + font.widthOfTextAtSize(char, 9), 0);
    const answer = page!.find((item) => item.text === name)!;
    expect(answer.x).toBeCloseTo(RIGHT - width, 6);
    expect(answer.width).toBeCloseTo(width, 6);
  });

  it("measures and draws text all in Windows-1252 without splitting it into graphemes, as it did before the fallback font", async () => {
    // Splitting each line into graphemes as it was wrapped and measured made a long worksheet several times slower to print.
    const segment = vi.spyOn(Intl.Segmenter.prototype, "segment");
    try {
      const name = "Zoë O’Connor-Façade";
      const bytes = await buildReturnPdf([], () => ({
        title: `${name}: 2026 US return worksheet`,
        intro: ["Amounts ≤ $1,000 – or “so” — are written as typed: café, naïve, Ærø, Œuvre, €5"],
        sections: [{ heading: "Answers", rows: [{ text: "Name on the return", amount: name }, { text: "A note with no amount" }] }],
      }));
      expect(await fontsOf(bytes)).toEqual(HELVETICA);
      expect(segment).not.toHaveBeenCalled();
    } finally {
      segment.mockRestore();
    }
  });

  it("shows a character no font has as a placeholder, never \"?\", and says once under the title what it stands for", async () => {
    // Chinese, Arabic, Hebrew, Devanagari and an emoji: a placeholder for each grapheme (आशा is two, आ and शा; the family
    // emoji's five code points are one).
    const name = "Mei 王小明 Rivera";
    const others = "Layla ليلى, Noa נועה, Asha आशा, a family 👨‍👩‍👧";
    const bytes = await buildReturnPdf([], () => ({ title: `${name}: 2026 US return worksheet`, intro: ["What Taxi prepared."], sections: [{ heading: "Answers", rows: [{ text: "Name on the return", amount: name }, { text: others }] }] }));
    const pages = await linesOf(bytes);
    const text = joined(pages);
    expect(text).not.toContain("?");
    const lines = pages[0]!.map((line) => line.text);
    expect(lines[0]).toBe(`Mei ${PLACEHOLDER.repeat(3)} Rivera: 2026 US return worksheet`);
    expect(lines).toContain(`Mei ${PLACEHOLDER.repeat(3)} Rivera`);
    expect(text).toContain(`Layla ${PLACEHOLDER.repeat(4)}, Noa ${PLACEHOLDER.repeat(4)}, Asha ${PLACEHOLDER.repeat(2)}, a family ${PLACEHOLDER}`);
    // The sentence comes right under the title, before the intro, once.
    const means = text.split(PLACEHOLDER_MEANS.en).length - 1;
    expect(means).toBe(1);
    expect(text.indexOf(PLACEHOLDER_MEANS.en)).toBeLessThan(text.indexOf("What Taxi prepared."));
    expect(text.indexOf(PLACEHOLDER_MEANS.en)).toBeGreaterThan(text.indexOf("2026 US return worksheet"));
    for (const line of pages.flat()) expect(inMargins(line), line.text).toBe(true);
    // The list for Revenu Québec's forms says it in its own language, and only the page that shows it says it.
    const quebec = [...rulesFor("ca", 2025)!.forms.values()].find(isRevenuQuebec)!;
    const list = byHandSheet([{ form: quebec, language: "fr", rows: [] }], { name: "Mei 王 Tremblay", year: 2026, language: "fr" });
    const both = await linesOf(await buildReturnPdf([], () => sheet([{ text: "Name on the return", amount: "Mei Tremblay" }]), [list]));
    expect(both).toHaveLength(2);
    expect(joined([both[0]!])).toMatch(new RegExp(`^Mei ${PLACEHOLDER} Tremblay : vos formulaires 2026 de Revenu Québec, à remplir à la main ${PLACEHOLDER} tient la place`));
    expect(joined([both[0]!]).split(PLACEHOLDER_MEANS.fr).length - 1).toBe(1);
    expect(joined([both[1]!])).not.toContain(PLACEHOLDER);
    // A worksheet with no such character doesn't say it.
    expect(joined(await linesOf(await buildReturnPdf([], () => sheet([{ text: "Name", amount: "Zoë Łukasiewicz" }]))))).not.toContain(PLACEHOLDER);
  });
});

// Every question of every compiled rules file, printed with its answers in the test of the file that adds it, so that no
// test grows with the number of states: a state's file (us-2026-il.json) adds its folder's questions to its year, and the
// year's file (us-2026.json) has the others. Each is printed as its year asks it, with every state's folder.
describe("every question of every compiled rules file", () => {
  const folder = pathToFileURL(`${COMPILED_ROOT}/`);
  const files = readdirSync(folder).filter((file) => file.endsWith(".json")).sort();
  const nameOf = (file: string) => file.replace(/\.json$/, "");
  /** The questions a state's file adds to its year or replaces there; none for a year's own file. */
  const addedBy = (file: string): string[] => {
    if (!statePartOf(nameOf(file))) return [];
    const part = readStatePart(JSON.parse(readFileSync(new URL(file, folder), "utf8")));
    return Object.keys(part.questions).filter((id) => part.questions[id] !== null);
  };
  /**
   * A file's own questions, with its year's rules, worked out once: a state's those it adds, a year's those none of its
   * states add.
   */
  const owned = new Map<string, { rules: RuleSet; questions: Question[] }>();
  const questionsOf = (file: string): { rules: RuleSet; questions: Question[] } => {
    const known = owned.get(file);
    if (known) return known;
    const name = nameOf(file);
    const [country, year] = name.split("-") as [Country, string];
    const rules = rulesFor(country, Number(year))!;
    const state = statePartOf(name) !== undefined;
    const added = new Set(state ? addedBy(file) : files.filter((each) => statePartOf(nameOf(each))?.year === name).flatMap(addedBy));
    const own = { rules, questions: [...rules.questions.values()].filter((question) => added.has(question.id) === state) };
    owned.set(file, own);
    return own;
  };
  /** A question's rows: one for each option's label, a large amount, a percentage, a count, Yes, or a few words. */
  const rowsFor = (rules: RuleSet, question: Question): WorksheetRow[] => {
    if (question.optionLabels) return Object.keys(question.optionLabels).map((option) => answerRow(rules, question, option));
    if (question.type === "money") return [answerRow(rules, question, "123456789012.34")];
    if (question.type === "percent") return [answerRow(rules, question, "100")];
    if (question.type === "count") return [answerRow(rules, question, "12")];
    return [answerRow(rules, question, question.type === "boolean" ? true : "Some words")];
  };
  /**
   * The most rows a page holds: each takes a line of 12 points at least, and 2 after it but the last, of the 684 between
   * the margins.
   */
  const ROWS_A_PAGE = Math.floor((TOP - BOTTOM - 12) / 14) + 1;

  it("has Canada's and the United States' 2025 files, and gives each question of a year to its file or a state's", () => {
    expect(files).toEqual(expect.arrayContaining(["ca-2025.json", "us-2025.json"]));
    for (const file of files.filter((each) => !statePartOf(nameOf(each)))) {
      const [country, year] = nameOf(file).split("-") as [Country, string];
      const given = files
        .filter((each) => each === file || statePartOf(nameOf(each))?.year === nameOf(file))
        .flatMap((each) => questionsOf(each).questions.map((question) => question.id));
      expect(new Set(given), file).toEqual(new Set(rulesFor(country, Number(year))!.questions.keys()));
    }
  });

  it("has 70 options or more, each printed with its label", () => {
    const labels = files.flatMap((file) => questionsOf(file).questions).reduce((sum, question) => sum + Object.keys(question.optionLabels ?? {}).length, 0);
    expect(labels).toBeGreaterThanOrEqual(70);
  });

  it.each(files)("prints the questions of %s with no answer over its question: each option's label, a large amount", async (file) => {
    const { rules, questions } = questionsOf(file);
    const rows = questions.flatMap((question) => rowsFor(rules, question));
    const pages = await print(sheet(rows, file));
    expect(pages.length).toBeGreaterThanOrEqual(Math.ceil(rows.length / ROWS_A_PAGE));
    pages.forEach((page, index) => {
      expect(overlapsOf(page), `page ${index + 1}`).toEqual([]);
      expect(page.filter((text) => !inMargins(text)).map((text) => text.text), `page ${index + 1}`).toEqual([]);
    });
    // Each answer takes one line, read back as a text of its own, not joined to its question: so the check above saw it.
    const drawn = new Map<string, number>();
    for (const text of pages.flat()) drawn.set(text.text, (drawn.get(text.text) ?? 0) + 1);
    const wanted = new Map<string, number>();
    for (const row of rows) wanted.set(row.amount!, (wanted.get(row.amount!) ?? 0) + 1);
    for (const [answer, times] of wanted) expect(drawn.get(answer) ?? 0, answer).toBeGreaterThanOrEqual(times);
  });

  it("prints a long free text under its question, on lines of its own inside the margins", async () => {
    // An answer the worksheet shows as it is (a choice's value without a label): a long free text.
    const free = "An answer in words long enough that it can't go beside its question and takes more than one line of the worksheet, as a free text might. ".repeat(2).trim();
    const row = answerRow(us, us.questions.get("hsaCoverage")!, free);
    expect(row.amount).toBe(free);
    const [page, ...more] = await print(sheet([row], "Free text"));
    expect(more).toEqual([]);
    expect(overlapsOf(page!)).toEqual([]);
    expect(page!.filter((text) => !inMargins(text)).map((text) => text.text)).toEqual([]);
    const texts = rowsOf(page!, "Free text");
    const question = texts.filter((text) => text.x === LEFT);
    const lines = texts.filter((text) => text.x > LEFT);
    expect(question.map((text) => text.text).join(" ")).toBe(row.text);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.map((text) => text.text).join(" ")).toBe(free);
    for (const line of lines) expect(line.y).toBeLessThan(Math.min(...question.map((text) => text.y)));
  });
});

import { readdirSync } from "node:fs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { answerRow } from "../../src/app/server/lib/forms.ts";
import { buildReturnPdf, type Worksheet, type WorksheetRow } from "../../src/app/server/lib/forms-pdf.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { overlap, overlapsOf, textsOf, type PageText } from "../support/pdf.ts";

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
      text: "Contributions to a health savings account (HSA): Your high-deductible health plan covered",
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

describe("every question of every compiled rules file", () => {
  const folder = new URL("../../src/app/shared/rules/", import.meta.url);
  const files = readdirSync(folder).filter((file) => file.endsWith(".json")).sort();

  it("prints with no answer over its question: each option's label, a large amount, a long free text", async () => {
    expect(files).toEqual(expect.arrayContaining(["ca-2025.json", "us-2025.json"]));
    let labels = 0;
    const sections = files.map((file) => {
      const [country, year] = file.replace(/\.json$/, "").split("-") as [Country, string];
      const rules = rulesFor(country, Number(year))!;
      const rows = [...rules.questions.values()].flatMap((question): WorksheetRow[] => {
        if (question.optionLabels) {
          labels += Object.keys(question.optionLabels).length;
          return Object.keys(question.optionLabels).map((option) => answerRow(rules, question, option));
        }
        if (question.type === "money") return [answerRow(rules, question, "123456789012.34")];
        if (question.type === "percent") return [answerRow(rules, question, "100")];
        if (question.type === "count") return [answerRow(rules, question, "12")];
        return [answerRow(rules, question, question.type === "boolean" ? true : "Some words")];
      });
      return { heading: file, rows };
    });
    expect(labels).toBeGreaterThanOrEqual(70);
    // An answer the worksheet shows as it is (a choice's value without a label): a long free text.
    const free = "An answer in words long enough that it can't go beside its question and takes more than one line of the worksheet, as a free text might. ".repeat(2).trim();
    const freeText = answerRow(us, us.questions.get("hsaCoverage")!, free);
    expect(freeText.amount).toBe(free);
    const pages = await print({ title: TITLE, intro: [], sections: [...sections, { heading: "Free text", rows: [freeText] }] });
    expect(pages.length).toBeGreaterThan(10);
    pages.forEach((page, index) => {
      expect(overlapsOf(page), `page ${index + 1}`).toEqual([]);
      for (const text of page) expect(inMargins(text), text.text).toBe(true);
    });
    // Each answer of one line is read back as a text of its own, not joined to its question: so the check above saw
    // it. (Only the free text takes more than one.)
    const drawn = new Map<string, number>();
    for (const text of pages.flat()) drawn.set(text.text, (drawn.get(text.text) ?? 0) + 1);
    const wanted = new Map<string, number>();
    for (const row of sections.flatMap((section) => section.rows)) wanted.set(row.amount!, (wanted.get(row.amount!) ?? 0) + 1);
    for (const [answer, times] of wanted) expect(drawn.get(answer) ?? 0, answer).toBeGreaterThanOrEqual(times);
  });
});

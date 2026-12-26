import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { byHandList, byHandWhere, byHandWrite, type ByHandForm } from "../../src/app/shared/engine/by-hand.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, formAmount, formNumber, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import type { FormLanguage } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { PROVINCE_NAMES, type Province } from "../../src/app/shared/people.ts";

// Chengjun Yuan's test (SUG-4203, 2026-12-22): the list to copy by hand onto Revenu Québec's forms covers every entry
// Taxi drew on them before. In every Canadian year whose Revenu Québec forms are compiled (2025's today, 2026's once they
// are out), for every golden case that prints one, in English and in French: each amount, tick, text and number fillForms
// places on a Revenu Québec form is in the list once, on the same form, page, line and column, with the same value written
// in Revenu Québec's style (a minus sign; 1,234.56, or 1 234,56 in French). These are the entries the PDF drew before.

const GOLDEN = resolve(import.meta.dirname, "../golden");
const QUEBEC = { negative: "minus", separators: true } as const;

interface Golden {
  input: EngineInput;
  expected: Record<string, unknown>;
}

/** The Canadian years with golden cases and compiled rules, each with its cases. */
const years = readdirSync(GOLDEN)
  .flatMap((dir) => (/^ca-\d{4}$/.test(dir) ? [Number(dir.slice(3))] : []))
  .flatMap((year) => {
    const rules = rulesFor("ca", year);
    if (!rules) return [];
    const dir = join(GOLDEN, `ca-${year}`);
    const cases = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".json")) : [];
    return [{ year, rules, cases: cases.map((file) => ({ name: file, golden: JSON.parse(readFileSync(join(dir, file), "utf8")) as Golden })) }];
  });

/** What the drawn form had at an entry, as the list must give it: the line, the column's heading, and the value. */
function expectedOf(form: FilledForm["form"], language: FormLanguage, key: string): { line: string | null; column?: string } {
  const [row, column] = key.split("@") as [string, string | undefined];
  const line = /^(?:p\d+:)?(\d+(?:\.\d+)?)(?:#\d+)?$/.exec(row)?.[1] ?? null;
  return { line, ...(column === undefined ? {} : { column: form.byHand!.columns[column]![language] }) };
}

function printed(rules: NonNullable<ReturnType<typeof rulesFor>>, golden: Golden, personId: string, language: FormLanguage): { filled: FilledForm[]; listed: ByHandForm[] } {
  const evaluation = new Evaluation(rules, golden.input);
  const facts = personalFacts(evaluation.input, personId, { provinceName: (code) => PROVINCE_NAMES[code as Province] ?? code });
  const filled = fillForms(rules, evaluation, personId, facts, language);
  return { filled, listed: byHandList(filled) };
}

describe("the list to copy by hand onto Revenu Québec's forms covers every entry Taxi drew on them", () => {
  it("has a compiled year with Revenu Québec's forms and golden cases that print them", () => {
    expect(years.some(({ rules }) => [...rules.forms.values()].some((form) => form.byHand))).toBe(true);
  });

  for (const { year, rules, cases } of years) {
    for (const language of ["en", "fr"] as const) {
      it(`${year}, in ${language === "en" ? "English" : "French"}: every entry, once, with its form, page, line, column and value`, () => {
        let forms = 0;
        let entries = 0;
        for (const { name, golden } of cases) {
          for (const personId of Object.keys(golden.expected)) {
            const { filled, listed } = printed(rules, golden, personId, language);
            const quebec = filled.filter((each) => each.form.byHand);
            expect(listed.map((each) => each.form.id), name).toEqual(quebec.map((each) => each.form.id));
            for (const [index, { form, amounts, marks }] of quebec.entries()) {
              const { rows } = listed[index]!;
              forms += 1;
              expect(rows, `${name} ${form.id}`).toHaveLength(amounts.length + marks.length);
              for (const amount of amounts) {
                const found = rows.filter((row) => row.key === amount.key && row.page === amount.page);
                expect(found, `${name} ${form.id} ${amount.key}`).toHaveLength(1);
                const { dollars, cents } = formAmount(amount.value, QUEBEC, language);
                const value = amount.decimals !== undefined ? formNumber(amount.value, QUEBEC, language, amount.fixed ? amount.decimals : 0) : `${dollars}${language === "fr" ? "," : "."}${cents}`;
                expect(found[0], `${name} ${form.id} ${amount.key}`).toMatchObject({ kind: "amount", write: value, ...expectedOf(form, language, amount.key) });
                entries += 1;
              }
              for (const mark of marks) {
                const found = rows.filter((row) => row.key === mark.key && row.page === mark.page);
                expect(found, `${name} ${form.id} ${mark.key}`).toHaveLength(1);
                const write = mark.kind === "tick" ? null : mark.kind === "text" && mark.cell !== undefined && /^\d{8}$/.test(mark.text) ? `${mark.text.slice(0, 4)} ${mark.text.slice(4, 6)} ${mark.text.slice(6)}` : mark.text;
                expect(found[0], `${name} ${form.id} ${mark.key}`).toMatchObject({ kind: mark.kind, write, ...expectedOf(form, language, mark.key) });
                // A box named in words says what the form asks there, in the list's language.
                if (expectedOf(form, language, mark.key).line === null) expect(found[0]!.box).toBe(form.byHand!.boxes[mark.key.split("@")[0]!]![language]);
                entries += 1;
              }
            }
          }
        }
        if (year === 2025) {
          expect(forms).toBeGreaterThan(30);
          expect(entries).toBeGreaterThan(1000);
        }
      });
    }
  }

  describe("each destination on its own (2025)", () => {
    const rules = rulesFor("ca", 2025)!;
    const golden = (name: string) => JSON.parse(readFileSync(join(GOLDEN, "ca-2025", `${name}.json`), "utf8")) as Golden;
    const rowsOf = (name: string, form: string, language: FormLanguage = "en", person?: string) => {
      const example = golden(name);
      const personId = person ?? Object.keys(example.expected)[0]!;
      return printed(rules, example, personId, language).listed.find((each) => each.form.id === form)!.rows;
    };

    it("TP-1 line 199 on page 2 and on page 3, and the spouse box ticked No", () => {
      const rows = rowsOf("single-employee-qc", "TP1");
      const line199 = rows.filter((row) => row.line === "199");
      expect(line199.map((row) => [row.page, row.key])).toEqual([
        [2, "199"],
        [3, "p3:199"],
      ]);
      expect(line199[0]!.write).toBe(line199[1]!.write);
      expect(line199.map((row) => byHandWhere(row, "en"))).toEqual(["Page 2, line 199", "Page 3, line 199"]);
      const spouseNo = rows.find((row) => row.key === "spouseNo")!;
      expect([byHandWhere(spouseNo, "en"), byHandWrite(spouseNo, "en")]).toEqual(["Page 1, line 12, did you have a spouse on December 31, 2025? Box 1, No", "Tick the box"]);
    });

    it("Schedule B's work chart in the spouse's column", () => {
      const found = years
        .find(({ year }) => year === 2025)!
        .cases.flatMap(({ name, golden: example }) =>
          Object.keys(example.expected).flatMap((personId) => printed(rules, example, personId, "en").listed.flatMap((each) => (each.form.id === "QCB" ? each.rows.map((row) => ({ name, row })) : []))),
        )
        .find(({ row }) => row.key === "9@2");
      expect(found, "a golden case with Schedule B's line 9 for the spouse").toBeDefined();
      expect(byHandWhere(found!.row, "en")).toBe('Page 1, line 9, column "Your spouse"');
    });

    it("line 51 at 0.00 for a spouse with no income, as Revenu Québec asks for it", () => {
      const found = years
        .find(({ year }) => year === 2025)!
        .cases.flatMap(({ golden: example }) => Object.keys(example.expected).flatMap((personId) => printed(rules, example, personId, "en").listed.filter((each) => each.form.id === "TP1")))
        .flatMap((each) => each.rows)
        .find((row) => row.key === "51" && row.write === "0.00");
      expect(found, "a golden case whose spouse had no net income").toMatchObject({ page: 2, line: "51", kind: "amount", write: "0.00" });
    });

    it("in French: the French form's title, its rows in French, amounts written 1 234,56", () => {
      const example = golden("single-employee-qc");
      const listed = printed(rules, example, Object.keys(example.expected)[0]!, "fr").listed;
      expect(listed[0]!.form.title).toBe("TP-1 Déclaration de revenus (Revenu Québec)");
      const line101 = listed[0]!.rows.find((row) => row.key === "101")!;
      expect(line101.write).toMatch(/^\d{1,3}( \d{3})*,\d{2}$/);
      expect(line101.write).toContain(" ");
      expect(byHandWhere(line101, "fr")).toBe("Page 2, ligne 101");
      const spouseNo = listed[0]!.rows.find((row) => row.key === "spouseNo")!;
      expect([byHandWhere(spouseNo, "fr"), byHandWrite(spouseNo, "fr")]).toEqual(["Page 1, ligne 12, votre situation le 31 décembre 2025 : case 1, sans conjoint(e)", "Cochez la case"]);
    });
  });
});

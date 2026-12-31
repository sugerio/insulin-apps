import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { printedReturn, returnPdf } from "../../src/app/server/lib/forms.ts";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet, type FormSpec } from "../../src/app/shared/engine/rules.ts";
import { readChain } from "../../scripts/rules-source.ts";
import { textsOf } from "../support/pdf.ts";
import { compileForm, fillForm } from "../support/print-settings.ts";
import { goldenCase } from "../support/golden.ts";

// A US return with a state whose forms Taxi lists for the person to type into the agency's own fill-in forms, and never
// draws on (Chengjun Yuan's decision of 2026-12-26 on SUG-10770): through the whole PDF path (returnPdf, buildReturnPdf),
// its IRS forms are drawn and the state's form is listed after them, before the worksheet, which names the list. No US
// state's forms are listed yet, so the state here is a synthetic North Carolina folder added to 2025's real rules, whose
// IRS forms are out, and in 2026 put in the place of the real one (rules/us/2026/states/nc/, whose forms aren't out);
// its form, Form D-400T, its address and its amounts are invented.

const NC_FORM = "https://www.ncdor.gov/test-d-400t/open";
const NOTES = ['Leave out page 1, "Do Not Include This Page".', "Don't mix the web-fill and handwritten versions of a form."];

/** A year's US rules, with a North Carolina folder whose return is Form D-400T, listed, in place of the year's own. */
function withNorthCarolina(year = 2025) {
  const chain = readChain(`us-${year}`);
  const last = chain.at(-1)!;
  const folder = {
    path: `${last.dir}/states/nc/state.yaml`,
    data: {
      states: {
        NC: {
          name: "North Carolina",
          files: "NC.files",
          form: "Form D-400T",
          partYearForm: "Form D-400T (part-year)",
          result: ["NC.tax", "NC.refund", "NC.owing"],
          balance: { refund: "NC.refund", owing: "NC.owing" },
          outcome: "NC.net",
          worksheet: ["NC.tax"],
          finish: "After them comes the list for North Carolina's Form D-400T.",
          toDo: { alone: "North Carolina: type the list into Form D-400T.", joint: "North Carolina: type the list into Form D-400T (both of you)." },
          mail: "Mail Form D-400T to the North Carolina Department of Revenue (an invented address).",
        },
      },
      lines: {
        "NC.files": { label: "A North Carolina return is filed (1 for yes)", formula: 'if(person.province == "NC", 1, 0)' },
        "NC.income": { label: "North Carolina income", formula: "if(line.NC.files == 1, line.F1040.9, 0)" },
        "NC.tax": { label: "North Carolina tax", formula: "if(line.NC.files == 1, round(line.NC.income * 0.04, 0), 0)" },
        "NC.refund": { label: "North Carolina refund", formula: "0" },
        "NC.owing": { label: "North Carolina amount owed", formula: "line.NC.tax" },
        "NC.net": { label: "North Carolina refund less the amount owed", formula: "line.NC.refund - line.NC.owing" },
        "NC.loss": { label: "A loss (a test line)", formula: "if(line.NC.files == 1, -3750, 0)" },
      },
      forms: {
        D400T: {
          title: "Form D-400T, Individual Income Tax Return (North Carolina)",
          url: NC_FORM,
          applies: "line.NC.files == 1",
          sign: "minus",
          separators: false,
          capitals: true,
          ticks: "oval",
          byHand: { boxes: { names: "your name" }, notes: NOTES },
          fields: { names: { text: "returnNames" }, "6": "line.NC.income", "7": "line.NC.loss", "15": { value: "line.NC.tax", zero: true } },
        },
      },
      formLayout: {
        D400T: {
          sha256: "d".repeat(64),
          pages: 2,
          rows: { "6": [2, 552, 600], "7": [2, 552, 580], "15": [2, 552, 500] },
          plain: ["6", "7", "15"],
          text: { names: [2, 70, 700, 300] },
        },
      },
    },
  };
  const own = `${last.dir}/states/nc/`;
  // In 2026 as before the IRS's 2026 forms were out (SUG-8864): without the year's own forms.yaml and form-layout.yaml,
  // its federal forms are 2025's, named as not out.
  const irsForms = year === 2026 ? [`${last.dir}/forms.yaml`, `${last.dir}/form-layout.yaml`] : [];
  const files = last.files.filter((file) => !file.path.startsWith(own) && !irsForms.includes(file.path));
  return loadRuleSet(compileRules([...chain.slice(0, -1), { ...last, files: [...files, folder] }], () => "test"));
}

/** A golden case's person, living in North Carolina. */
function input(year = 2025): EngineInput {
  const golden = goldenCase(`us-${year}/single-wages-interest`) as { input: EngineInput };
  return { ...golden.input, people: golden.input.people.map((person) => ({ ...person, name: "Avery Example", province: "NC" })) };
}

/** A blank stand-in for an official PDF: `pages` pages, each saying which form it is. */
async function standIn(form: FormSpec): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= form.pages; page += 1) doc.addPage([612, 792]).drawText(`Stand-in for ${form.id}, page ${page}`, { x: 20, y: 20, size: 6, font });
  return doc.save();
}

/** The return printed, its forms filled in and its worksheet to come, on a year's rules with North Carolina's folder. */
function printedIn(year: number) {
  const rules = withNorthCarolina(year);
  const evaluation = new Evaluation(rules, input(year));
  const self = evaluation.input.people[0]!.id;
  const printed = printedReturn(rules, evaluation, {
    year: { year, country: "us" },
    joint: false,
    personId: self,
    name: "Avery Example",
    facts: personalFacts(evaluation.input, self),
    language: "en",
    slips: [],
    people: [{ personId: self, name: "Avery Example", answers: {} }],
    hints: [],
    now: Date.UTC(2026, 1, 2),
  });
  return { evaluation, self, printed };
}

describe("a US return with a state whose forms Taxi lists", () => {
  const { evaluation, self, printed } = printedIn(2025);

  it("draws its IRS forms, loads none of the state's, and lists the state's after them, before the worksheet", async () => {
    const loaded: string[] = [];
    const bytes = await returnPdf(printed, async (form) => (loaded.push(form.id), standIn(form)), { name: "Avery Example", year: 2025, language: "en" });
    const drawn = printed.filled.filter((each) => !each.form.byHand);
    expect(loaded).toEqual(drawn.map((each) => each.form.id));
    expect(loaded).toContain("F1040");
    expect(loaded).not.toContain("D400T");
    const pages = (await textsOf(bytes)).map((page) => page.map((item) => item.text));
    const stood = pages.flatMap((page) => page.filter((text) => text.startsWith("Stand-in for")));
    // Each IRS form's pages, and no page of Form D-400T.
    expect(stood.filter((text) => text.includes("D400T"))).toEqual([]);
    expect(stood.length).toBe(drawn.reduce((sum, each) => sum + each.form.pages, 0));
    // A title wraps on its page: each page as one text.
    const texts = pages.map((page) => page.join(" "));
    const listAt = texts.findIndex((page) => page.startsWith("Avery Example: your 2025 North Carolina Department of Revenue forms, to type into its fill-in forms"));
    const sheetAt = texts.findIndex((page) => page.startsWith("Avery Example: 2025 US return worksheet"));
    expect(listAt).toBe(stood.length);
    expect(sheetAt).toBeGreaterThan(listAt);
    const list = texts.slice(listAt, sheetAt).join(" ");
    expect(list).toContain("Taxi doesn't fill in the North Carolina Department of Revenue's forms until it says whether its rules for tax software let Taxi do so.");
    expect(list).toContain("Don't mail this list.");
    expect(list).toContain("Form D-400T, Individual Income Tax Return (North Carolina)");
    expect(list).toContain(`Fill-in form to open: ${NC_FORM}`);
    for (const note of NOTES) expect(list).toContain(note);
    // In its own style: capitals, a minus sign and no commas, and the zero line 15 asks for.
    const income = evaluation.line(self, "NC.income").value!;
    expect(income.gt(1000)).toBe(true);
    for (const entry of ["Page 2, your name", "AVERY EXAMPLE", "Page 2, line 6", `${income.toFixed(2)}`, "Page 2, line 7", "-3750.00", "Page 2, line 15"]) expect(list).toContain(entry);
    expect(list).not.toMatch(/Blank form to print|Revenu Québec|\(3,750/);
    // The worksheet names the list after the IRS's forms.
    const sheet = texts.slice(sheetAt).join(" ");
    expect(sheet).toContain(
      "After them comes the list of what to type into the North Carolina Department of Revenue's own fill-in forms, which Taxi doesn't fill in: Form D-400T, Individual Income Tax Return (North Carolina).",
    );
  });

  it("says while none of the forms Taxi fills in is out yet that the list of the state's forms that are out comes before the worksheet", async () => {
    // 2026: the IRS's forms aren't out yet, and North Carolina's (as the synthetic folder has it) is.
    const later = printedIn(2026).printed;
    expect(later.filled.map((each) => each.form.id)).toEqual(["D400T"]);
    const bytes = await returnPdf(later, async (form) => standIn(form), { name: "Avery Example", year: 2026, language: "en" });
    const texts = (await textsOf(bytes)).map((page) => page.map((item) => item.text).join(" "));
    expect(texts[0]).toMatch(/^Avery Example: your 2026 North Carolina Department of Revenue forms, to type into its fill-in forms/);
    const sheet = texts.slice(texts.findIndex((page) => page.startsWith("Avery Example: 2026 US return worksheet"))).join(" ");
    expect(sheet).toContain(
      "None of the forms Taxi fills in for this return is out yet. Before this worksheet is the list of what to type into the North Carolina Department of Revenue's fill-in forms that are out, which Taxi doesn't fill in: Form D-400T, Individual Income Tax Return (North Carolina).",
    );
    expect(sheet).not.toContain("so none comes before this worksheet");
    // It compiles 2026's whole chain with a synthetic North Carolina: it can take more than the 5 s default.
  }, 30_000);

  it("refuses to draw on a listed US agency's form", async () => {
    const listed = printed.filled.find((each) => each.form.id === "D400T")!;
    await expect(buildReturnPdf([{ filled: listed, template: await standIn(listed.form) }], () => ({ title: "t", intro: [], sections: [] }))).rejects.toThrow(
      "D400T is the North Carolina Department of Revenue's: it is listed for the person to type into its own fill-in form, never drawn on",
    );
  });
});

describe("a drawn form's own amount style", () => {
  /** What Form 1 draws on its line's baseline, read back. */
  async function drawnOn(filled: FilledForm, y: number): Promise<string[]> {
    const blank = await PDFDocument.create();
    blank.addPage([612, 792]);
    const bytes = await buildReturnPdf([{ filled, template: await blank.save() }], () => ({ title: "Test", intro: [], sections: [] }));
    return (await textsOf(bytes))[0]!.filter((text) => Math.abs(text.y - y) < 0.5).map((text) => text.text);
  }
  const own = { sign: "minus", separators: false };

  it("draws a minus sign and no commas: dollars and cents in a plain box, whole dollars on a whole-dollar form", async () => {
    const plain = compileForm({ ...own, fields: { "4": "line.R.net", "5": "line.R.other" } }, { plain: ["4", "5"] });
    expect(await drawnOn(fillForm(plain, { amount: "-3750", other: "41250" }), 700)).toEqual(["-3750.00"]);
    expect(await drawnOn(fillForm(plain, { amount: "-3750", other: "41250" }), 680)).toEqual(["41250.00"]);
    const whole = compileForm({ ...own, wholeDollars: true, fields: { "4": "line.R.net", "5": "line.R.other" } });
    expect(await drawnOn(fillForm(whole, { amount: "-3750", other: "41250" }), 700)).toEqual(["-3750"]);
    expect(await drawnOn(fillForm(whole, { amount: "-3750", other: "41250" }), 680)).toEqual(["41250"]);
  });

  it("keeps its host's style where it sets none: brackets and commas", async () => {
    const host = compileForm({ fields: { "4": "line.R.net" } }, { plain: ["4"] });
    expect(await drawnOn(fillForm(host, { amount: "-3750" }), 700)).toEqual(["(3,750.00)"]);
  });
});

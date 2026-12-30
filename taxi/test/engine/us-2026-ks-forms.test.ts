import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { formsNotOut } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Kansas's 2026 forms (rules/us/2026/states/ks/forms.yaml, SUG-12278): Form K-40 (Rev. 7-20-26), Schedule S (Rev.
// 8-18-26) and Kansas Schedule A (Rev. 7-13-26), the Kansas Department of Revenue's own fill-in PDFs, each placed by npm
// run form-layout on its own PDF and pinned by its SHA-256 (SUG-11014 §9). They print as Kansas asks (§9.1, item 4): a
// negative amount unsigned with the minus box beside it shaded (K1), whole dollars before the "00" each box prints (K2),
// names in capitals (K3), an X in each box (K4), and the exemptions' counts as numbers (K5). The amounts are the golden
// cases' (test/golden/us-2026/ks-*.json, from SUG-11014).

const rules = rulesFor("us", 2026)!;
const GOLDEN = resolve(import.meta.dirname, "../golden/us-2026");
const caseInput = (file: string): EngineInput => structuredClone(JSON.parse(readFileSync(resolve(GOLDEN, file), "utf8")).input);
const KANSAS_FORMS = ["K40", "KSSCHS", "KSSCHA"];

/** The Kansas forms a person's PDF holds, with what goes on each. */
function kansas(input: EngineInput, personId = "p1"): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  return fillForms(rules, evaluation, personId, personalFacts(evaluation.input, personId)).filter((each) => KANSAS_FORMS.includes(each.form.id));
}

/** A form's amounts by place, as written, with "minus" when the minus box beside the line is shaded. */
const amounts = (form: FilledForm) => Object.fromEntries(form.amounts.map((each) => [each.key, `${each.value.abs().toString()}${each.negative ? " minus" : ""}`]));
/** A form's other entries by place: the text written, or "X" for a box marked. */
const marks = (form: FilledForm) => Object.fromEntries(form.marks.map((each) => [each.key, each.kind === "tick" ? "X" : each.text]));

describe("Kansas's 2026 forms", () => {
  it("are Form K-40, Schedule S and Kansas Schedule A, each placed on its own 2026 PDF, as Kansas asks them written", () => {
    const forms = KANSAS_FORMS.map((id) => rules.forms.get(id)!);
    expect(forms.map(({ title, url, sha256, pages }) => ({ title, url, sha256, pages }))).toEqual([
      { title: "Form K-40, Kansas Individual Income Tax", url: "https://www.ksrevenue.gov/pdf/k-4026.pdf", sha256: "7779a71c7112df3c887463b8b3f314f8e5b0a1761a3cb5768caa5c1e0fd163be", pages: 2 },
      { title: "Schedule S, Kansas Supplemental Schedule", url: "https://www.ksrevenue.gov/pdf/schs26.pdf", sha256: "8f9771e2ed1b1b0b68d4ec45a0cd1b70bce7290ca9b1511d20b80117b9712055", pages: 2 },
      { title: "Kansas Schedule A, Itemized Deductions", url: "https://www.ksrevenue.gov/pdf/scha26.pdf", sha256: "ebe4bf2c89a1c98b0f8dbcff635ffe77142872aa2b3bcfd1113530577949b958", pages: 1 },
    ]);
    // Whole dollars and capitals on each; a negative amount marked in its minus box on Form K-40 and Schedule S.
    expect(forms.map((form) => [form.wholeDollars, form.negative ?? null, form.capitals ?? false])).toEqual([
      [true, "marked", true],
      [true, "marked", true],
      [true, null, true],
    ]);
  });

  it("put a negative amount's mark in the minus box beside Form K-40's lines 1 to 3 and Schedule S's line A27, and on no other line", () => {
    const minus = (id: string) =>
      Object.fromEntries(rules.forms.get(id)!.fields.flatMap((field) => (field.kind === "amount" && field.negative ? [[field.key, field.negative.mark]] : [])));
    expect(minus("K40")).toEqual({ "1": "fill", "2": "fill", "3": "fill" });
    expect(minus("KSSCHS")).toEqual({ A27: "fill" });
    expect(minus("KSSCHA")).toEqual({});
  });

  it("are no longer named on Finish as not out, nor is the IRS's 2026 Form 1040, which prints too", () => {
    for (const file of ["ks-single.json", "ks-joint-children.json"]) {
      const notOut = formsNotOut(rules, new Evaluation(rules, caseInput(file)), "p1");
      expect(notOut.map((each) => each.agency), file).not.toContain("Kansas Department of Revenue");
      expect(notOut.find((each) => each.agency === "IRS")?.forms ?? [], file).not.toContain("Form 1040, U.S. Individual Income Tax Return");
    }
  });
});

describe("a 2026 Kansas return printed", () => {
  it("is a single filer's Form K-40 with Schedule S for a negative modification: the minus boxes shaded, the counts as numbers", () => {
    const forms = kansas(caseInput("ks-senior-blind.json"));
    expect(forms.map((each) => each.form.id)).toEqual(["K40", "KSSCHS"]);
    const [k40, schedule] = forms as [FilledForm, FilledForm];
    expect(amounts(k40)).toEqual({
      ...{ "1": "30500", "2": "300 minus", "3": "30200", "4": "5305", "5": "9160", "6": "14465", "7": "15735", "8": "818", "12": "818" },
      ...{ "16": "818", "18": "818", "19": "600", "27": "600", "28": "218", "32": "218", singleAmount: "9160", exemptionsAmount: "9160" },
    });
    // Single, resident, one exemption: the box, "1" and $9,160; names in capitals.
    expect(marks(k40)).toEqual({ firstName: "PAT", lastName: "MORENO", single: "X", resident: "X", singleBox: "X", singleCount: "1", exemptionsCount: "1" });
    expect(amounts(schedule)).toEqual({ A1: "200", A9: "200", A12: "500", A26: "500", A27: "300 minus" });
    expect(marks(schedule)).toEqual({ firstName: "PAT", lastName: "MORENO" });
  });

  it("is a joint return with dependants on the person preparing's PDF: both names, the joint exemption's box and count, and each dependant", () => {
    const input = caseInput("ks-joint-children.json");
    const [k40, ...others] = kansas(input);
    expect([k40!.form.id, others]).toEqual(["K40", []]);
    expect(amounts(k40!)).toEqual({
      ...{ "1": "120000", "3": "120000", "4": "8240", "5": "25280", "6": "33520", "7": "86480", "8": "4651", "12": "4651", "16": "4651" },
      ...{ "18": "4651", "19": "5400", "20": "1000", "27": "6400", "33": "1749", "43": "1749" },
      ...{ jointAmount: "18320", dependentsAmount: "6960", exemptionsAmount: "25280" },
    });
    expect(marks(k40!)).toEqual({
      ...{ firstName: "CHRIS", lastName: "PATEL", spouseFirstName: "RIYA", spouseLastName: "PATEL", joint: "X", resident: "X" },
      ...{ jointBox: "X", jointCount: "2", dependentsCount: "3", exemptionsCount: "5" },
      ...{ "name@1": "ASHA PATEL", "relationship@1": "CHILD", "name@2": "DEV PATEL", "relationship@2": "CHILD", "name@3": "MIRA PATEL", "relationship@3": "CHILD" },
    });
    // The spouse's PDF holds no Kansas form: the joint K-40 is the person preparing's.
    expect(kansas(input, "p2")).toEqual([]);
  });

  it("writes a relationship true of everyone its answer covers: a niece, nephew or grandparent as a relative", () => {
    const input = caseInput("ks-joint-children.json");
    const [, nephew, grandparent] = input.family.dependants;
    nephew!.answers = { ...nephew!.answers, relationship: "descendant" };
    grandparent!.birthDate = "1950-01-01";
    grandparent!.answers = { ...grandparent!.answers, relationship: "parent", fatherOrMother: false, grossIncome: "0", supportedByYou: true };
    expect(marks(kansas(input)[0]!)).toMatchObject({ "relationship@1": "CHILD", "relationship@2": "RELATIVE", "relationship@3": "RELATIVE" });
  });

  it("prints Kansas Schedule A when the K-40 itemizes, with its box for itemizing federally", () => {
    const forms = kansas(caseInput("ks-itemized-joint.json"));
    expect(forms.map((each) => each.form.id)).toEqual(["K40", "KSSCHA"]);
    expect(amounts(forms[1]!)).toEqual({
      ...{ "1": "10000", "2": "250000", "3": "18750", "5": "9000", "6": "400", "7": "9400", "8a": "19000", "9": "19000" },
      ...{ "10": "5000", "11": "400", "13": "5400", "14": "33800" },
    });
    expect(marks(forms[1]!)).toEqual({ firstName: "ADA", lastName: "WYNN", spouseFirstName: "BEN", spouseLastName: "WYNN", federalItemized: "X" });
    // Itemizing for Kansas alone: no federal box.
    expect(marks(kansas(caseInput("ks-itemized-not-federal.json"))[1]!).federalItemized).toBeUndefined();
  });

  it("puts each amount before the printed \"00\", and each minus box and count where the form has them", () => {
    const [k40, schedule] = kansas(caseInput("ks-senior-blind.json"));
    const place = (form: FilledForm, key: string) => {
      const amount = form.amounts.find((each) => each.key === key);
      if (amount) return [amount.page, amount.x, amount.y];
      const mark = form.marks.find((each) => each.key === key)!;
      return [mark.page, mark.x, mark.y];
    };
    // Line 1 on page 2, its field ending at x 564.5, before the "00" KDOR prints at 568.2.
    expect(place(k40!, "1")).toEqual([2, 564, 732.3]);
    expect(place(schedule!, "A27")).toEqual([1, 567.2, 68.3]);
    // The count of exemptions in its box on page 1, right-aligned.
    expect(place(k40!, "exemptionsCount")).toEqual([1, 390.8, 214.2]);
    // The minus boxes, shaded to their size (8.2 by 3.6 points beside line 2; Schedule S's beside A27).
    const minus = (form: FilledForm, key: string) => form.amounts.find((each) => each.key === key)!.negative;
    expect(minus(k40!, "2")).toMatchObject({ mark: "fill", page: 2, x: 449.2, y: 720.5, width: 8.2, height: 3.6 });
    expect(minus(schedule!, "A27")).toMatchObject({ mark: "fill", page: 1, x: 464.4, y: 70.8, width: 8.7, height: 4 });
    // A positive line 1 has no mark.
    expect(minus(k40!, "1")).toBeUndefined();
  });
});

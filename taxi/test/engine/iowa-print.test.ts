import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, formAmount, personalFacts, styleOf, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { inkOf, textsOf, type PageText } from "../support/pdf.ts";

// Iowa's 2026 Form IA 1040 as Taxi prints it (rules/us/2026/states/ia/forms.yaml; SUG-11015 §9 and §9.1): measured on
// the Iowa Department of Revenue's own fill-in PDF and pinned by its SHA-256 (IA-C1); each amount's dollars in its
// dollars box and its cents, "00" for a whole amount, in the cents box beside it (F2, IA-C4); a negative amount with a
// minus sign and its thousands with commas (F1); the county and school district numbers with their zeros; nothing on
// the pages but forms.yaml's entries (IA-C2), in black ink (IA-C3); and lines 20 and 22 at 0 on a return the low-income
// exemption leaves without tax, blank on another when 0 (F6). The amounts are the golden cases'
// (test/golden/us-2026/ia-*.json); the PDF drawn on is a blank stand-in with the form's six pages, as the official PDF
// is never committed.

const rules = rulesFor("us", 2026)!;
const FOLDER = join(APP_ROOT, "rules/us/2026/states/ia");
const GOLDEN = join(APP_ROOT, "test/golden/us-2026");
const SHA256 = "25e5d3137d2e9eab4cbcf6f5c3119323b274288fcd46641db244d22d11d19042";

const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(GOLDEN, `${name}.json`), "utf8")) as { input: EngineInput }).input;
const layout = () => (parse(readFileSync(join(FOLDER, "form-layout.yaml"), "utf8")) as { formLayout: Record<string, { sha256: string; pages: number; rows: Record<string, unknown>; plain: string[] }> }).formLayout.IA1040!;
const entry = () =>
  (parse(readFileSync(join(FOLDER, "forms.yaml"), "utf8")) as { forms: { IA1040: { fields: Record<string, unknown>; dependants: { columns: number; more: string; fields: Record<string, unknown> } } } }).forms.IA1040;

/** The IA 1040 a person's return prints, with what goes on it; undefined when it has none. */
function iowa(input: EngineInput, personId = "p1"): FilledForm | undefined {
  const evaluation = new Evaluation(rules, input);
  const facts = personalFacts(evaluation.input, personId, { joint: input.family.filingStatus === "joint" });
  return fillForms(rules, evaluation, personId, facts).find((each) => each.form.id === "IA1040");
}
const amounts = (form: FilledForm) => Object.fromEntries(form.amounts.map((each) => [each.key, each.value.toString()]));
const marks = (form: FilledForm) => Object.fromEntries(form.marks.map((each) => [each.key, each.kind === "tick" ? "X" : each.text]));

/** The form drawn alone on a blank stand-in of its six pages: its pages' texts and their ink. */
async function drawn(form: FilledForm): Promise<{ pages: PageText[][]; ink: { colours: string[]; texts: number }[] }> {
  const blank = await PDFDocument.create();
  for (let page = 1; page <= 6; page += 1) blank.addPage([612, 792]);
  const template = await blank.save();
  const pdf = await buildReturnPdf([{ filled: form, template }], () => ({ title: "Worksheet", intro: [], sections: [] }));
  const [pages, ink] = await Promise.all([textsOf(pdf), inkOf(pdf.slice().buffer)]);
  return { pages: pages.slice(0, 6), ink: ink.slice(0, 6) };
}
/** The texts drawn on a page about a baseline, left to right. */
const onLine = (texts: PageText[], y: number) => texts.filter((text) => Math.abs(text.y - y) < 0.5).sort((a, b) => a.x - b.x);

describe("Iowa's 2026 Form IA 1040, as printed", () => {
  it("is measured on IDR's 2026 fill-in IA 1040 from revenue.iowa.gov, pinned by its SHA-256 (IA-C1)", () => {
    const form = rules.forms.get("IA1040")!;
    expect({ title: form.title, url: form.url, sha256: form.sha256, pages: form.pages }).toEqual({
      title: "Form IA 1040, Iowa Individual Income Tax Return",
      url: "https://revenue.iowa.gov/media/4642/download",
      sha256: SHA256,
      pages: 6,
    });
    expect(layout().sha256).toBe(SHA256);
    // All six pages print: none is left out, or printed only when completed.
    expect(form.printPages).toBeUndefined();
  });

  it("writes every amount's dollars in its dollars box and its cents, 00 for a whole amount, in the cents box beside it (F2, IA-C4)", async () => {
    const form = rules.forms.get("IA1040")!;
    // Not in whole dollars, and no amount in a box with no cents line, a comb or cells: each row's x is between its
    // dollars' box and its cents' box (form-layout.ts names each amount's cents field), so none is plain.
    expect(form.wholeDollars).toBeUndefined();
    const placed = form.fields.filter((field) => field.kind === "amount");
    expect(placed).toHaveLength(47);
    expect(placed.filter((field) => field.kind === "amount" && (field.plain || field.cells !== undefined || field.digitCells))).toEqual([]);
    const measured = layout();
    expect(measured.plain).toEqual([]);
    // Every row of the layout but Step 3's three numbers is an amount of forms.yaml's.
    expect(Object.keys(measured.rows).filter((key) => !placed.some((field) => field.key === key))).toEqual(["3aCount", "3bCount", "3cCount"]);
    // Drawn: each amount's dollars end just left of its row's x, and its cents, "00", start just right of it.
    const filled = iowa(golden("ia-joint-children"))!;
    expect(filled.amounts.length).toBeGreaterThan(20);
    const { pages } = await drawn(filled);
    for (const amount of filled.amounts) {
      const [dollars, cents] = onLine(pages[amount.page - 1]!, amount.y).filter((text) => text.x > amount.x - 120 && text.x < amount.x + 20);
      expect([dollars?.text, cents?.text], amount.key).toEqual([formAmount(amount.value, styleOf(filled.form)).dollars, "00"]);
      expect(dollars!.x + dollars!.width, amount.key).toBeCloseTo(amount.x - 2.5, 0);
      expect(cents!.x, amount.key).toBeCloseTo(amount.x + 2.5, 0);
    }
    expect(amounts(filled)).toMatchObject({ "1a": "120000", "2": "87800", "3": "-8100" });
  });

  it("writes a negative amount with a minus sign, and its thousands with commas (F1)", async () => {
    const filled = iowa(golden("ia-eitc-self-employed"))!;
    expect(filled.form.sign).toBe("minus");
    expect(filled.form.separators).toBe(true);
    expect(amounts(filled)).toMatchObject({ "1a": "18000", "2": "-7822", "4": "-7822" });
    const { pages } = await drawn(filled);
    const line = (key: string) => {
      const amount = filled.amounts.find((each) => each.key === key)!;
      return onLine(pages[amount.page - 1]!, amount.y).map((text) => text.text);
    };
    expect(line("2")).toEqual(["-7,822", "00"]);
    expect(line("4")).toEqual(["-7,822", "00"]);
    expect(line("1a")).toEqual(["18,000", "00"]);
    // Schedule 1's net modifications can be negative too: -$10,000 of pension subtracted.
    const pension = iowa(golden("ia-pension-age-55"))!;
    const page5 = (await drawn(pension)).pages[4]!;
    const net = pension.amounts.find((each) => each.key === "p5:13")!;
    expect(onLine(page5, net.y).filter((text) => text.x > 430).map((text) => text.text)).toEqual(["-10,000", "00"]);
  });

  it("prints the county number in two digits and the school district number in four, zeros included", async () => {
    const form = rules.forms.get("IA1040")!;
    expect(form.fields.filter((field) => field.key === "county" || field.key === "district").map((field) => [field.key, field.kind, "cells" in field ? field.cells : null])).toEqual([
      ["county", "count", 2],
      ["district", "count", 4],
    ]);
    // Pocahontas County (76), Albert City-Truesdale (0072).
    const pocahontas = golden("ia-hoh-care-eitc");
    pocahontas.answers.p1!.iaSchoolDistrict = "c76-d0072";
    expect(marks(iowa(pocahontas)!)).toMatchObject({ county: "76", district: "0072" });
    // Benton County (07), Vinton-Shellsburg (6795).
    const benton = iowa(golden("ia-hoh-care-eitc"))!;
    expect(marks(benton)).toMatchObject({ county: "07", district: "6795" });
    // One digit to a cell of each comb.
    const { pages } = await drawn(iowa(pocahontas)!);
    const district = form.fields.find((field) => field.key === "district")!;
    expect(onLine(pages[0]!, district.y).filter((text) => text.x > district.x && text.x < district.x + 51).map((text) => text.text)).toEqual(["0", "0", "7", "2"]);
    const county = form.fields.find((field) => field.key === "county")!;
    expect(onLine(pages[0]!, county.y).filter((text) => text.x > county.x && text.x < county.x + 26).map((text) => text.text)).toEqual(["7", "6"]);
  });

  it("prints lines 20 and 22 as 0 on a return the low-income exemption leaves without tax, and leaves them blank on another when 0 (F6)", async () => {
    const exempt = iowa(golden("ia-dependent-claimed-under-5000"))!;
    expect(amounts(exempt)).toMatchObject({ "20": "0", "22": "0" });
    const { pages } = await drawn(exempt);
    for (const key of ["20", "22"]) {
      const amount = exempt.amounts.find((each) => each.key === key)!;
      expect(onLine(pages[2]!, amount.y).map((text) => text.text), key).toEqual(["0", "00"]);
    }
    // A return with tax prints them; one with none that isn't exempt (its tax wiped out by credits) leaves them blank.
    expect(amounts(iowa(golden("ia-single-wages-interest"))!)).toMatchObject({ "20": "917", "22": "917" });
    const credits = iowa(golden("ia-eitc-self-employed"))!;
    expect(Object.keys(amounts(credits))).not.toContain("20");
    expect(Object.keys(amounts(credits))).not.toContain("22");
    // Line 19, the surtax, isn't one of them: blank on the exempt return.
    expect(Object.keys(amounts(exempt))).not.toContain("19");
    const row19 = rules.forms.get("IA1040")!.fields.find((field) => field.key === "19")!;
    expect(onLine(pages[2]!, row19.y).map((text) => text.text)).toEqual([]);
  });

  it("ticks the boxes as the form prints them: the filing status, status 1's Yes or No, the Step 5 box and line 24's care box", () => {
    // Step 2: Yes is the left box (x 445, below the printed "Yes"), No the right one (x 508).
    expect(marks(iowa(golden("ia-dependent-claimed-under-5000"))!)).toMatchObject({ single: "X", claimedYes: "X", step5: "X" });
    expect(marks(iowa(golden("ia-dependent-claimed-under-5000"))!)).not.toHaveProperty("claimedNo");
    expect(marks(iowa(golden("ia-claimable-not-claimed"))!)).toMatchObject({ single: "X", claimedNo: "X" });
    const ticks = rules.forms.get("IA1040")!.fields.filter((field) => field.kind === "tick");
    const at = (key: string) => ticks.find((field) => field.key === key)!;
    expect(at("claimedYes").x).toBeLessThan(at("claimedNo").x);
    // The filing status boxes, top to bottom: 1 single to 5 qualifying surviving spouse.
    expect(["single", "joint", "separate", "hoh", "qss"].map((key) => at(key).y)).toEqual([...["single", "joint", "separate", "hoh", "qss"].map((key) => at(key).y)].sort((a, b) => b - a));
    const joint = marks(iowa(golden("ia-joint-children"))!);
    expect(joint).toMatchObject({ joint: "X" });
    expect(joint).not.toHaveProperty("claimedYes");
    expect(joint).not.toHaveProperty("claimedNo");
    expect(marks(iowa(golden("ia-married-filing-separately"))!)).toMatchObject({ separate: "X" });
    expect(marks(iowa(golden("ia-qualifying-surviving-spouse"))!)).toMatchObject({ qss: "X" });
    // Line 24's first box is the child and dependent care credit (the second, below it on the amount's own row, the
    // early childhood development credit).
    const row24 = rules.forms.get("IA1040")!.fields.find((field) => field.key === "24")!;
    expect(at("care").y - row24.y).toBeGreaterThan(15);
    const care = iowa(golden("ia-hoh-care-eitc"))!;
    expect(marks(care)).toMatchObject({ hoh: "X", care: "X" });
    expect(Number(amounts(care)["24"])).toBeGreaterThan(0);
    expect(marks(iowa(golden("ia-joint-children"))!)).not.toHaveProperty("care");
    // Care paid but no Iowa credit (line 4 $90,000, not under it): neither the box nor line 24.
    expect(marks(iowa(golden("ia-care-line-4-89999"))!)).toMatchObject({ care: "X" });
    const none = iowa(golden("ia-care-line-4-90000"))!;
    expect(marks(none)).not.toHaveProperty("care");
    expect(amounts(none)).not.toHaveProperty("24");
  });

  it("names the return on every page, and lists the dependents by name and relationship, their SSNs left for the person", () => {
    const filled = iowa(golden("ia-joint-children"))!;
    expect(marks(filled)).toMatchObject({
      firstName: "Chris",
      lastName: "Patel",
      spouseFirstName: "Riya",
      spouseLastName: "Patel",
      ...Object.fromEntries([2, 3, 4, 5, 6].map((page) => [`names${page}`, "Chris Patel and Riya Patel"])),
      "firstName@1": "Asha",
      "lastName@1": "Patel",
      "relationship@1": "Child",
      "firstName@2": "Dev",
      "3aCount": "2",
      "3cCount": "3",
    });
    expect(marks(filled)).not.toHaveProperty("more");
  });

  it("ticks the spouse's Step 3 boxes only on a joint return, and lists a fifth dependent on the worksheet with the box for more than four", () => {
    // Both 65 or older, the person preparing blind (ia-health-insurance-99999): the four boxes on the joint return.
    expect(marks(iowa(golden("ia-health-insurance-99999"))!)).toMatchObject({ self65: "X", selfBlind: "X", spouse65: "X", "3bCount": "3" });
    // A separate return's spouse, blind and in Taxi, ticks no box on the other's IA 1040, and their own only on theirs.
    const separate = golden("ia-married-filing-separately");
    separate.answers.p2 = { ...separate.answers.p2, isBlind: true };
    expect(Object.keys(marks(iowa(separate)!)).filter((key) => key.startsWith("spouse") && key !== "spouseFirstName" && key !== "spouseLastName")).toEqual([]);
    expect(marks(iowa(separate, "p2")!)).toMatchObject({ selfBlind: "X", "3bCount": "1" });
    // Five dependents: four rows, and the box for more than four.
    const five = golden("ia-joint-children");
    const first = five.family.dependants![0]!;
    five.family.dependants = [...five.family.dependants!, { ...structuredClone(first), id: "d4", name: "Noor Patel", birthDate: "2019-09-09" }, { ...structuredClone(first), id: "d5", name: "Omar Patel", birthDate: "2017-10-10" }];
    const filled = iowa(five)!;
    expect(marks(filled)).toMatchObject({ more: "X", "3cCount": "5", "firstName@4": "Noor" });
    expect(Object.values(marks(filled))).not.toContain("Omar");
  });

  it("prints Step 2's spouse's net income only on a separate return that uses the low-income exemption or the alternate tax", () => {
    // Both separate returns in Taxi, neither exempt nor on the alternate tax: blank, though Taxi knows the other's.
    const separate = iowa(golden("ia-married-filing-separately"))!;
    expect(amounts(separate)).not.toHaveProperty("spouseNetIncome");
    // Not on a joint return or a single one either.
    expect(amounts(iowa(golden("ia-joint-children"))!)).not.toHaveProperty("spouseNetIncome");
    expect(amounts(iowa(golden("ia-dependent-claimed-under-5000"))!)).not.toHaveProperty("spouseNetIncome");
    // Two separate returns of spouses 65 and older with $15,000 of wages each: each one's net income is at or under
    // $24,000 and the couple's at or under $32,000, so both are exempt, and Step 2 shows the other's.
    const low = golden("ia-married-filing-separately");
    low.people = low.people.map((each) => ({ ...each, birthDate: each.id === "p1" ? "1958-02-02" : "1959-06-06" }));
    low.slips = low.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "15000", "3": "15000", "5": "15000", "16": "15000" } } : slip));
    for (const id of ["p1", "p2"]) low.answers[id] = { ...low.answers[id], iaHealthInsurance: "0" };
    const evaluation = new Evaluation(rules, low);
    expect([evaluation.line("p1", "IA.exempt").value?.toString(), evaluation.line("p1", "IA.coupleNetIncome").value?.toString()]).toEqual(["1", "32000"]);
    expect(amounts(iowa(low)!).spouseNetIncome).toBe(evaluation.line("p2", "IA.netIncome").value!.toString());
    expect(amounts(iowa(low, "p2")!).spouseNetIncome).toBe(evaluation.line("p1", "IA.netIncome").value!.toString());
  });

  it("places nothing on the pages but forms.yaml's entries, in black ink (IA-C2, IA-C3)", async () => {
    const source = entry();
    const allowed = new Set([
      ...Object.keys(source.fields),
      ...Object.keys(source.dependants.fields).flatMap((name) => Array.from({ length: source.dependants.columns }, (_, index) => `${name}@${index + 1}`)),
      source.dependants.more,
    ]);
    // No words of Taxi's own (a vendor id, a barcode's text): every field is a line, a count, a tick or a personal fact.
    expect(rules.forms.get("IA1040")!.fields.filter((field) => field.kind === "write" || field.kind === "names")).toEqual([]);
    const cases = readdirSync(GOLDEN).filter((file) => file.startsWith("ia-") && file.endsWith(".json"));
    let printed = 0;
    for (const file of cases) {
      const input = golden(file.replace(/\.json$/, ""));
      for (const person of input.people) {
        const filled = iowa(input, person.id);
        if (!filled) continue;
        printed += 1;
        const keys = [...filled.amounts, ...filled.marks].map((each) => each.key);
        expect(keys.filter((key) => !allowed.has(key)), `${file} ${person.id}`).toEqual([]);
      }
    }
    expect(printed).toBeGreaterThan(20);
    // Drawn, the pages hold only what was placed: two texts for each amount (dollars and cents), one for each tick and
    // text, and one for each digit of a number in a comb; and all of it in black.
    const filled = iowa(golden("ia-joint-children"))!;
    const { ink } = await drawn(filled);
    const expected = filled.amounts.length * 2 + filled.marks.reduce((sum, mark) => sum + (mark.kind !== "tick" && mark.cell !== undefined ? mark.text.length : 1), 0);
    expect(ink.reduce((sum, page) => sum + page.texts, 0)).toBe(expected);
    expect([...new Set(ink.flatMap((page) => page.colours))]).toEqual(["#000000"]);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { textsOf } from "../support/pdf.ts";

// New York's Form IT-216 as printed: line 3's column C, each qualifying person's expenses, in whole dollars, ending
// just left of the point New York prints before its ".00" (IT-201-I, page 2: "enter whole dollar amounts only ... We
// preprinted the zeros"). On tax.ny.gov's PDF (form-layout.yaml's SHA-256), column C's fill-in fields ("3 qualified
// expenses 116" to "516") are x 345 to 393 (the fifth 346 to 394) and 10 points high from y 432, 408, 384, 360 and 336,
// and New York's point is drawn from x 391.32 on each row's baseline. Line 13, New
// York's limitation decimal, is a box with no printed point (its fill-in field "13 first number16", of 5 characters)
// from x 450 to 510 and y 672 to 682 on page 2; the line's number, printed before it, ends at x 446.

const rules = rulesFor("us", 2025)!;
const COLUMN = { left: 345, right: 393, bottoms: [432, 408, 384, 360, 336], point: 391.32 };
const LINE_13 = { left: 450, right: 510, bottom: 672, top: 682, characters: 5 };

/** Blank pages in the form's place: what Taxi draws is all there is to read. */
async function blank(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

/** ny-nyc-hoh-care with children under 4, born a month apart, their care paid with cents. */
function withChildren(expenses: string[]): EngineInput {
  const { input } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025/ny-nyc-hoh-care.json"), "utf8")) as { input: EngineInput };
  const ava = input.family.dependants[0]!;
  input.family.dependants = expenses.map((paid, index) => ({
    ...ava,
    id: `d${index + 1}`,
    name: ["Ava Ruiz", "Ben Ruiz", "Cal Ruiz", "Dee Ruiz", "Eve Ruiz"][index]!,
    birthDate: `2022-0${index + 2}-02`,
    answers: { ...ava.answers, careExpenses: paid },
  }));
  return input;
}

/** ny-nyc-hoh-care with other wages, which are all of its New York AGI. */
function withWages(wages: string): EngineInput {
  const { input } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025/ny-nyc-hoh-care.json"), "utf8")) as { input: EngineInput };
  const w2 = input.slips.find((slip) => slip.type === "W2")!;
  for (const box of ["1", "5", "16", "18"]) w2.boxes[box] = wages;
  return input;
}

describe("printing New York's Form IT-216", () => {
  it("writes line 3's expenses in whole dollars, ending 2.5 points left of their place, with no point of Taxi's own", async () => {
    // $1,500.50 up, $1,000.49 down, $499.99 up, $250.25 down and $99.50 up: line 3a, their total, is $3,351. Line 3 lists
    // them youngest first, the last born first.
    const evaluation = new Evaluation(rules, withChildren(["1500.50", "1000.49", "499.99", "250.25", "99.50"]));
    const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "IT216")!;
    const pages = await textsOf(await buildReturnPdf([{ filled, template: await blank(filled.form.pages) }], () => ({ title: "Test", intro: [], sections: [] })));
    const places = filled.form.dependants!.fields.filter((field) => field.kind === "amount");
    expect(places.map((place) => place.key)).toEqual(["expenses@1", "expenses@2", "expenses@3", "expenses@4", "expenses@5"]);
    for (const [index, place] of places.entries()) {
      const row = pages[place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 0.5 && item.x < COLUMN.point + 10 && item.x + item.width > COLUMN.left);
      // The whole dollars alone, in one piece: nothing else on the row's baseline in column C, and no point.
      expect(row.map((item) => item.text)).toEqual([["100", "250", "500", "1000", "1501"][index]]);
      const [text] = row;
      expect(text!.x + text!.width).toBeCloseTo(place.x - 2.5, 1);
      // Inside the box, before New York's point, its digits between the box's bottom and top.
      expect(text!.x).toBeGreaterThan(COLUMN.left);
      expect(text!.x + text!.width).toBeLessThan(COLUMN.point);
      expect(text!.y).toBeGreaterThanOrEqual(COLUMN.bottoms[index]!);
      expect(text!.y + 0.718 * text!.size).toBeLessThanOrEqual(COLUMN.bottoms[index]! + 10);
    }
    // No point anywhere in column C: New York prints the ".00" after each box.
    const column = pages[0]!.filter((item) => item.y > COLUMN.bottoms[4]! - 2 && item.y < COLUMN.bottoms[0]! + 12 && item.x + item.width > COLUMN.left && item.x < COLUMN.point + 10);
    expect(column.filter((item) => item.text.includes("."))).toEqual([]);
    // Line 3a is the column's total, in whole dollars too.
    const total = filled.form.fields.find((field) => field.key === "3a")!;
    expect(pages[0]!.filter((item) => Math.abs(item.y - total.y) < 0.5 && Math.abs(item.x + item.width - (total.x - 2.5)) < 0.5).map((item) => item.text)).toEqual(["3351"]);
  });

  // Line 13: "Use the New York State child and dependent care credit limitation table in the instructions to determine the
  // decimal to be entered on this line". IT-216-I's table (page 7) gives it to three places, by New York AGI: up to
  // $25,000 1.100, up to $25,200 1.099, up to $50,000 1.000, and up to $65,000 0.476.
  for (const [wages, decimal] of [
    ["24900", "1.100"],
    ["25100", "1.099"],
    ["40100", "1.000"],
    ["64900", "0.476"],
  ] as const) {
    it(`writes line 13 as ${decimal}, to the table's three places, within its box (New York AGI $${wages})`, async () => {
      const evaluation = new Evaluation(rules, withWages(wages));
      expect(evaluation.line("p1", "IT201.33").value?.toString()).toBe(wages);
      const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "IT216")!;
      const pages = await textsOf(await buildReturnPdf([{ filled, template: await blank(filled.form.pages) }], () => ({ title: "Test", intro: [], sections: [] })));
      const place = filled.form.fields.find((field) => field.key === "13")!;
      expect(place.page).toBe(2);
      const written = pages[place.page - 1]!.filter((item) => Math.abs(item.y - place.y) < 4);
      // The decimal alone, in one piece, with all three places: no more characters than the box takes.
      expect(written.map((item) => item.text)).toEqual([decimal]);
      const [text] = written;
      expect(text!.text.length).toBeLessThanOrEqual(LINE_13.characters);
      // At 9 points, ending 2.5 points inside the box's right end, as the layout places it: right of the printed line
      // number and inside the box's edges, its digits between the box's bottom and top.
      expect(text!.size).toBe(9);
      expect(text!.x + text!.width).toBeCloseTo(place.x - 2.5, 1);
      expect(text!.x).toBeGreaterThan(LINE_13.left);
      expect(text!.x + text!.width).toBeLessThanOrEqual(LINE_13.right);
      expect(text!.y).toBeGreaterThanOrEqual(LINE_13.bottom);
      expect(text!.y + 0.718 * text!.size).toBeLessThanOrEqual(LINE_13.top);
    });
  }
});

// From 2026 New York's care credit needs a number only for each qualifying individual on IT-216's line 1 (Chengjun
// Yuan's answer on SUG-10487): a filer whose ITIN is applied for, or a joint spouse with no number, gets it, so IT-216
// is now in their packet. 2026 lists no form of its own yet (rules/us/2026/year.yaml), so the packet is the worksheet:
// it names Form IT-216 among New York's forms not out yet once line 25 is over 0 (2025's forms.yaml, IT216's applies),
// and works out its lines, as for the same household with every number. Taxi prints no one's number on any form, so
// IT-216's heading will leave its number boxes to be written by hand, as IT-201's does.
describe("New York's 2026 Form IT-216 in the packet, whatever the filers' own numbers (SUG-10863)", () => {
  const rules2026 = rulesFor("us", 2026)!;
  const NEW_YORK = "New York State Department of Taxation and Finance";
  const IT216 = "Form IT-216, Claim for Child and Dependent Care Credit (New York State and New York City)";
  const IT201 = "Form IT-201, Resident Income Tax Return (New York State)";
  const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input;

  /** The person preparing's packet: the forms it prints, the worksheet's rows by heading, and the PDF's text. */
  async function packet(input: EngineInput) {
    const evaluation = new Evaluation(rules2026, input);
    const joint = evaluation.line("p1", "US.joint").value?.toString() === "1";
    const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
    const printed = printedReturn(rules2026, evaluation, {
      year: { year: 2026, country: "us" },
      joint,
      personId: "p1",
      name: input.people[0]!.name,
      facts: personalFacts(evaluation.input, "p1", { joint }),
      language: "en",
      slips,
      people: input.people.map((person) => ({ personId: person.id, name: person.name, answers: input.answers[person.id] ?? {} })),
      hints: [],
      now: 1_798_761_600_000,
    });
    const worksheet = printed.worksheet([]);
    const rows = (heading: string) => (worksheet.sections.find((section) => section.heading === heading)?.rows ?? []).map((row) => row.text);
    const amount = (id: string) => worksheet.sections.find((section) => section.heading === "How each line is worked out")?.rows.find((row) => row.text.startsWith(`${id}  `))?.amount;
    const pages = await textsOf(await buildReturnPdf([], printed.worksheet));
    return { forms: printed.filled.map((each) => each.form.id), notOut: rows("Forms not out yet"), amount, text: pages.flat().map((item) => item.text).join(" ") };
  }

  for (const [name, base, credits] of [
    ["ny-nyc-hoh-care-filer-itin-applying", "ny-nyc-hoh-care", { "IT216.14": "$1,598.00", "IT216.24": "$1,199.00", "IT216.25": "$2,797.00", "IT201.64": "$2,797.00" }],
    ["ny-care-credit-2026-joint-spouse-no-tin", "ny-care-credit-2026-joint", { "IT216.14": "$1,750.00", "IT216.25": "$1,750.00", "IT201.64": "$1,750.00" }],
  ] as const) {
    it(`names IT-216 in the packet of ${name}, with its lines, as with every number`, async () => {
      // No 2026 form prints yet: IT-216 and IT-201 are named among New York's forms not out yet, as with the numbers (the
      // others differ: without an SSN, no earned income credit, federal or New York's).
      for (const each of [await packet(golden(name)), await packet(golden(base))]) {
        expect(each.forms).toEqual([]);
        expect(each.notOut).toEqual(expect.arrayContaining([`${NEW_YORK}: ${IT201}`, `${NEW_YORK}: ${IT216}`]));
        // Lines 16, 21 (the city's, for a resident of the city) and 25, which files IT-216, and IT-201 line 64, worked out on
        // the worksheet, which lists no line of 0.
        expect(Object.fromEntries(Object.keys(credits).map((id) => [id, each.amount(id)]))).toEqual(credits);
        // The printed packet says so.
        expect(each.text).toContain("Form IT-216");
      }
    });
  }

  it("leaves IT-216 out of the packet while a qualifying individual's ITIN is applied for, beside a filer with no number, and names IT-201", async () => {
    // The credit is 0 (the golden case), so line 25 isn't over 0 and no IT-216 is filed (SUG-9064).
    const both = await packet(golden("ny-nyc-hoh-care-filer-no-tin-child-itin-applying"));
    expect(both.notOut).toContain(`${NEW_YORK}: ${IT201}`);
    expect(both.notOut).not.toContain(`${NEW_YORK}: ${IT216}`);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Nunavut's supplement for single parents (Form NU479 lines 9 to 13) goes to a single parent at any time in the year
// (Nunavut Income Tax Act s.4.1(1.4) and (1.5)), which the person answers (nuSingleParent, SUG-11376), not to whoever
// had no spouse on December 31 and a child under 18. It is asked only of a Nunavut resident whose NU479 line 5 is over
// $60,000, the only place it changes the return; unanswered, the return takes no as an estimate and isn't printed.
// The parent of test/golden/ca-2026/nu-single-parent-answer-no.json: no spouse, a child of 10, $88,873 on line 5.
// Fictional people.

const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/${name}.json`), "utf8")) as { input: EngineInput }).input;
const parent = golden("ca-2026/nu-single-parent-answer-no");

function evaluate(year: number, change: (input: EngineInput) => void = () => {}) {
  const input = structuredClone(parent);
  input.year = year;
  change(input);
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  return { evaluation, person: evaluation.result().people.find((person) => person.personId === "p1")! };
}

const interest = (amount: string) => (input: EngineInput) => {
  input.slips = [{ id: "s1", person: "p1", type: "T5", issuer: "Example Northern Credit Union", boxes: { "13": amount } }];
};

describe("Nunavut's supplement for single parents (NU479 lines 9 to 13)", () => {
  for (const year of [2025, 2026]) {
    it(`asks a Nunavut resident over $60,000 whether they were a single parent at any time in the year, and follows the answer (${year})`, () => {
      const answered = (answer: boolean) => evaluate(year, (input) => (input.answers.p1!.nuSingleParent = answer));
      for (const answer of [true, false]) {
        const { evaluation, person } = answered(answer);
        expect(person.questions, String(answer)).toContain("nuSingleParent");
        expect(evaluation.line("p1", "NU479.13").status, String(answer)).toBe("complete");
      }
      expect(Number(answered(true).evaluation.line("p1", "NU479.13").value)).toBe(255.12);
      expect(Number(answered(false).evaluation.line("p1", "NU479.13").value)).toBe(0);
    });

    it(`takes no while it is unanswered, as an estimate, even with no spouse on December 31 and a child under 18 (${year})`, () => {
      const { evaluation, person } = evaluate(year, (input) => delete input.answers.p1!.nuSingleParent);
      const line = evaluation.line("p1", "NU479.13");
      expect(Number(line.value)).toBe(0);
      expect(line.status).toBe("estimate");
      expect(person.estimates).toContainEqual({ question: "nuSingleParent", ask: `Were you a single parent at any time in ${year}?`, assumed: false });
    });

    it(`doesn't ask at $60,000 or less, where nothing is claimed, but does $1 over (${year})`, () => {
      const unanswered = (input: EngineInput) => delete input.answers.p1!.nuSingleParent;
      for (const amount of ["60000.00", "45000.00"]) {
        const { evaluation, person } = evaluate(year, (input) => (unanswered(input), interest(amount)(input)));
        expect(person.questions, amount).not.toContain("nuSingleParent");
        expect(evaluation.line("p1", "NU479.13").status, amount).toBe("complete");
        expect(Number(evaluation.line("p1", "NU479.13").value), amount).toBe(0);
      }
      const { person } = evaluate(year, (input) => (unanswered(input), interest("60001.00")(input)));
      expect(person.questions).toContain("nuSingleParent");
      // A yes stored while the income was higher gives nothing once line 5 is $60,000 or less.
      const lower = evaluate(year, (input) => ((input.answers.p1!.nuSingleParent = true), interest("60000.00")(input)));
      expect(Number(lower.evaluation.line("p1", "NU479.13").value)).toBe(0);
    });

    it(`doesn't ask while line 5 can't be worked out yet, as before residency is said (${year})`, () => {
      const { evaluation, person } = evaluate(year, (input) => {
        input.people[0]!.residentAllYear = null;
        delete input.answers.p1!.nuSingleParent;
        interest("45000.00")(input);
      });
      expect(evaluation.line("p1", "NU479.5").status).toBe("missing");
      expect(person.questions).not.toContain("nuSingleParent");
      expect(person.estimates.map((estimate) => estimate.question)).not.toContain("nuSingleParent");
    });

    it(`asks a few cents over $60,000 too, as the form's "more than $60,000" does, where 2% rounds to $0.00 (${year})`, () => {
      const { evaluation, person } = evaluate(year, (input) => (delete input.answers.p1!.nuSingleParent, interest("60000.20")(input)));
      expect(Number(evaluation.line("p1", "NU479.5").value)).toBe(60000.2);
      expect(person.questions).toContain("nuSingleParent");
      expect(evaluation.line("p1", "NU479.13").status).toBe("estimate");
      const yes = evaluate(year, (input) => ((input.answers.p1!.nuSingleParent = true), interest("60000.20")(input)));
      expect(yes.evaluation.line("p1", "NU479.13")).toMatchObject({ status: "complete" });
      expect(Number(yes.evaluation.line("p1", "NU479.13").value)).toBe(0);
    });

    it(`doesn't ask outside Nunavut, and the answer changes no other line (${year})`, () => {
      const { person } = evaluate(year, (input) => {
        input.people = input.people.map((each) => ({ ...each, province: "NT" }));
        delete input.answers.p1!.nuSingleParent;
      });
      expect(person.questions).not.toContain("nuSingleParent");
      // The eligible dependant amount (line 30400) has its own test and doesn't read the answer.
      const yes = evaluate(year, (input) => (input.answers.p1!.nuSingleParent = true)).person.lines;
      const no = evaluate(year, (input) => (input.answers.p1!.nuSingleParent = false)).person.lines;
      const changed = yes.filter((line) => no.find((other) => other.id === line.id)?.value?.toString() !== line.value?.toString()).map((line) => line.id);
      expect(changed.filter((id) => !id.startsWith("NU479.") && !["T1.47900", "T1.48200", "T1.48400", "T1.48500"].includes(id))).toEqual([]);
      expect(yes.find((line) => line.id === "T1.30400")?.value?.toString()).toBe(no.find((line) => line.id === "T1.30400")?.value?.toString());
    });
  }

  it("prints NU479 lines 9 and 11 for a single parent over $60,000 only, as the form says (2025)", () => {
    const rules = rulesFor("ca", 2025)!;
    const rows = (answer: boolean, income?: string) => {
      const input = structuredClone(golden("ca-2025/nu-single-parent"));
      input.answers.p1!.nuSingleParent = answer;
      if (income) interest(income)(input);
      const evaluation = new Evaluation(rules, input);
      const form = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "NU479")!;
      return Object.fromEntries(["5", "9", "11", "13", "14"].map((key) => [key, form.amounts.find((amount) => amount.key === key)?.value.toString() ?? null]));
    };
    expect(rows(true)).toEqual({ "5": "76704", "9": "76704", "11": "16704", "13": "255.12", "14": "1755.12" });
    expect(rows(false)).toEqual({ "5": "76704", "9": null, "11": null, "13": null, "14": "1500" });
    // A yes at $60,000 or less fills in none of them; a few cents over, lines 9 and 11 with line 13 at $0.00, left blank.
    expect(rows(true, "60000.00")).toEqual({ "5": "60000", "9": null, "11": null, "13": null, "14": "1200" });
    expect(rows(true, "45000.00")).toEqual({ "5": "45000", "9": null, "11": null, "13": null, "14": "900" });
    expect(rows(true, "60000.20")).toEqual({ "5": "60000.2", "9": "60000.2", "11": "0.2", "13": null, "14": "1200" });
  });
});

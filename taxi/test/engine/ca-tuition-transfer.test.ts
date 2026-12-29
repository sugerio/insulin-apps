import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The provincial or territorial tuition a student transfers to their spouse (SUG-11375) is asked where the spouse's
// Schedule (S2) reads the student's schedule: the spouse lives in that province or territory. Elsewhere an answer the
// return doesn't ask changes nothing: one stored before the spouse moved, say, leaves the student's own schedule (which
// prints, in 2025) with the amount it had before the question was asked, the federal one up to the schedule's maximum.
// The couple and the T2202 of test/golden/ca-2026/nu-tuition-to-spouse-territorial.json: Kai, a student with no income,
// designates $2,000 federally. Fictional people.

const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/nu-tuition-to-spouse-territorial.json"), "utf8")) as { input: EngineInput }).input;
const TRANSFER = { NU: ["NUS11.24", "NUS11.23"], NT: ["NTS11.20", "NTS11.19"], YT: ["YTS11.19", "YTS11.18"], NB: ["NBS11.17", "NBS11.16"], NL: ["NLS11.20", "NLS11.19"], NS: ["NSS11.20", "NSS11.19"], PE: ["PES11.20", "PES11.19"] };

describe("the provincial or territorial tuition transfer, where the spouse's schedule doesn't read it", () => {
  for (const year of [2025, 2026]) {
    for (const [province, [line, most]] of Object.entries(TRANSFER)) {
      it(`leaves a ${province} student's own schedule as it was, whatever was answered (${year})`, () => {
        for (const choice of ["most", "federal", "none", "other"]) {
          const input = structuredClone(golden);
          input.year = year;
          input.people = input.people.map((person) => ({ ...person, province: person.id === "p2" ? province : "ON" }));
          input.answers.p2!.provincialTuitionTransfer = choice;
          const evaluation = new Evaluation(rulesFor("ca", year)!, input);
          const kai = evaluation.result().people.find((person) => person.personId === "p2")!;
          expect(kai.questions, choice).not.toContain("provincialTuitionTransfer");
          const maximum = Number(evaluation.line("p2", most!).value);
          expect(maximum, choice).toBeGreaterThan(0);
          expect(Number(evaluation.line("p2", line!).value ?? Number.NaN), `${line} with ${choice}`).toBe(Math.min(2000, maximum));
        }
      });

      it(`takes a ${province} student's answer where their spouse lives there too (${year})`, () => {
        const transferred = (choice: string) => {
          const input = structuredClone(golden);
          input.year = year;
          input.people = input.people.map((person) => ({ ...person, province }));
          input.answers.p2!.provincialTuitionTransfer = choice;
          const evaluation = new Evaluation(rulesFor("ca", year)!, input);
          expect(evaluation.result().people.find((person) => person.personId === "p2")!.questions, choice).toContain("provincialTuitionTransfer");
          return { line: Number(evaluation.line("p2", line!).value ?? Number.NaN), maximum: Number(evaluation.line("p2", most!).value) };
        };
        const { line: mostTransferred, maximum } = transferred("most");
        expect(mostTransferred).toBe(maximum);
        expect(transferred("federal").line).toBe(Math.min(2000, maximum));
        expect(transferred("none").line).toBe(0);
      });

      it(`asks a ${province} student only while their schedule has tuition to transfer, even with no federal amount (${year})`, () => {
        const asked = (interest: string | null, tuitionTransfer: string) => {
          const input = structuredClone(golden);
          input.year = year;
          input.people = input.people.map((person) => ({ ...person, province }));
          if (interest) input.slips.push({ id: "t5", person: "p2", type: "T5", issuer: "Example Credit Union", boxes: { "13": interest } });
          input.answers.p2!.tuitionTransfer = tuitionTransfer;
          delete input.answers.p2!.provincialTuitionTransfer;
          const evaluation = new Evaluation(rulesFor("ca", year)!, input);
          return {
            asked: evaluation.result().people.find((person) => person.personId === "p2")!.questions.includes("provincialTuitionTransfer"),
            maximum: Number(evaluation.line("p2", most!).value),
          };
        };
        // No federal amount designated: still asked, as line (2) can be designated alone.
        expect(asked(null, "0")).toEqual({ asked: true, maximum: expect.any(Number) });
        expect(asked(null, "0").maximum).toBeGreaterThan(0);
        // $60,000 of interest: Kai uses all of this year's tuition, so nothing is left to transfer and nothing is asked.
        expect(asked("60000.00", "0")).toEqual({ asked: false, maximum: 0 });
      });
    }
  }
});

// Tuition a student designates to a parent or grandparent (line 58600 of Form 428, SUG-11754). Manitoba's Income Tax
// Act gives line 58600 only to someone entitled to the federal transfer from that child (s. 4.6(15)), so in Manitoba
// the provincial amount is read, and asked, only with a federal amount (line 32400). The other provinces and territories
// whose Form 428 has line 58600 take it with no federal amount. The parent of
// test/golden/ca-2026/mb-tuition-from-child-provincial-only.json: $2,500 designated provincially. A fictional person.

const parent = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/mb-tuition-from-child-provincial-only.json"), "utf8")) as { input: EngineInput }).input;
const FROM_CHILD = { MB: "MB428.39", BC: "BC428.43", NB: "NB428.36", NL: "NL428.45", NS: "NS428.35", PE: "PE428.37", NT: "NT428.34", NU: "NU428.35", YT: "YT428.32" };

describe("the provincial or territorial tuition transferred from a child", () => {
  for (const year of [2025, 2026]) {
    for (const [province, line] of Object.entries(FROM_CHILD)) {
      it(`${province === "MB" ? "takes and asks" : "takes and asks, even with no federal amount,"} a ${province} parent's provincial amount${province === "MB" ? " only with a federal amount" : ""} (${year})`, () => {
        const transferred = (federal: string) => {
          const input = structuredClone(parent);
          input.year = year;
          input.people = input.people.map((person) => ({ ...person, province }));
          input.answers.p1!.childTuitionTransfer = federal;
          const evaluation = new Evaluation(rulesFor("ca", year)!, input);
          return {
            asked: evaluation.result().people.find((person) => person.personId === "p1")!.questions.includes("childProvincialTuitionTransfer"),
            line: String(evaluation.line("p1", line).value),
          };
        };
        expect(transferred("1000")).toEqual({ asked: true, line: "2500" });
        expect(transferred("0")).toEqual(province === "MB" ? { asked: false, line: "0" } : { asked: true, line: "2500" });
      });
    }
  }
});

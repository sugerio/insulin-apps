import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The provincial or territorial tuition a student transfers to their spouse (SUG-11375, SUG-11756) is asked where a
// Schedule (S11) the couple's returns read has an amount to transfer: the student's own, or the one their spouse's
// Schedule (S2) reads. It is line (2) of the T2202's designation: the most the schedule allows, the federal amount
// (federal Schedule 11 line 24) up to it, or none. Manitoba moves it only with a federal amount to the same person (The
// Income Tax Act (Manitoba), s. 4.6(14.1)). For a spouse in another province or territory on December 31 the T2202 says
// special rules may apply, and each province's Act has its own (the figures of SUG-11521, section 5), so only none is
// taken there. The couple and the T2202 of test/golden/ca-2026/nu-tuition-to-spouse-territorial.json: Kai, a student
// with no income, designates $2,000 federally. Fictional people.

const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2026/nu-tuition-to-spouse-territorial.json"), "utf8")) as { input: EngineInput }).input;
const TRANSFER = {
  NU: ["NUS11.24", "NUS11.23"],
  NT: ["NTS11.20", "NTS11.19"],
  YT: ["YTS11.19", "YTS11.18"],
  NB: ["NBS11.17", "NBS11.16"],
  NL: ["NLS11.20", "NLS11.19"],
  NS: ["NSS11.20", "NSS11.19"],
  PE: ["PES11.20", "PES11.19"],
  BC: ["BCS11.17", "BCS11.16"],
  MB: ["MBS11.20", "MBS11.19"],
};
const ELSEWHERE =
  "Transferring provincial or territorial tuition to a spouse or partner who lived in another province or territory on December 31 isn't handled by this app: the T2202 says special rules may apply. Choose none to keep it to carry forward, or prepare both returns yourself";
const ANOTHER = "Another amount of provincial or territorial tuition to transfer to your spouse or partner isn't handled by this app: designate it on your T2202 and prepare both returns yourself";

describe("the provincial or territorial tuition transferred to a spouse", () => {
  for (const year of [2025, 2026]) {
    for (const [province, [line, most]] of Object.entries(TRANSFER)) {
      it(`takes only none from a ${province} student whose spouse lived in another province or territory (${year})`, () => {
        // Kai in the province, Noa in Ontario, whose Schedule ON(S2) reads no tuition: Kai's own schedule, which their
        // carryforward reads, asks.
        const evaluated = (choice: string, tuitionTransfer = "2000") => {
          const input = structuredClone(golden);
          input.year = year;
          input.people = input.people.map((person) => ({ ...person, province: person.id === "p2" ? province : "ON" }));
          input.answers.p2!.provincialTuitionTransfer = choice;
          input.answers.p2!.tuitionTransfer = tuitionTransfer;
          const evaluation = new Evaluation(rulesFor("ca", year)!, input);
          const kai = evaluation.result().people.find((person) => person.personId === "p2")!;
          // Manitoba asks only with a federal amount transferred.
          if (province === "MB" && tuitionTransfer === "0") expect(kai.questions, choice).not.toContain("provincialTuitionTransfer");
          else expect(kai.questions, choice).toContain("provincialTuitionTransfer");
          expect(Number(evaluation.line("p2", most!).value), choice).toBeGreaterThan(0);
          return { line: evaluation.line("p2", line!).value?.toString() ?? null, unhandled: kai.unhandled };
        };
        expect(evaluated("none")).toEqual({ line: "0", unhandled: [] });
        expect(evaluated("most")).toEqual({ line: null, unhandled: [ELSEWHERE] });
        expect(evaluated("federal")).toEqual({ line: null, unhandled: [ELSEWHERE] });
        expect(evaluated("other")).toEqual({ line: null, unhandled: [ANOTHER] });
        // No federal amount transferred: the federal amount is $0, which needs no special rule.
        expect(evaluated("federal", "0")).toEqual({ line: "0", unhandled: [] });
      });

      it(`takes a ${province} student's answer where their spouse lives there too, the federal amount from Schedule 11 line 24 (${year})`, () => {
        const transferred = (choice: string, tuitionTransfer = "2000") => {
          const input = structuredClone(golden);
          input.year = year;
          input.people = input.people.map((person) => ({ ...person, province }));
          input.answers.p2!.provincialTuitionTransfer = choice;
          input.answers.p2!.tuitionTransfer = tuitionTransfer;
          const evaluation = new Evaluation(rulesFor("ca", year)!, input);
          expect(evaluation.result().people.find((person) => person.personId === "p2")!.questions, choice).toContain("provincialTuitionTransfer");
          return { line: Number(evaluation.line("p2", line!).value ?? Number.NaN), maximum: Number(evaluation.line("p2", most!).value) };
        };
        const { line: mostTransferred, maximum } = transferred("most");
        expect(mostTransferred).toBe(maximum);
        expect(transferred("federal").line).toBe(Math.min(2000, maximum));
        // $5,000 answered, but federal Schedule 11 line 23 allows $2,000: the federal amount, line 24, is $2,000.
        expect(transferred("federal", "5000").line).toBe(Math.min(2000, maximum));
        expect(transferred("none").line).toBe(0);
      });

      it(`asks a ${province} student only while their schedule has tuition to transfer${province === "MB" ? ", and only with a federal amount" : ", even with no federal amount"} (${year})`, () => {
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
        // No federal amount designated: asked, as line (2) can be designated alone, but in Manitoba, whose Act moves a
        // Manitoba amount only to the person the federal amount goes to.
        expect(asked(null, "0")).toEqual({ asked: province !== "MB", maximum: expect.any(Number) });
        expect(asked(null, "0").maximum).toBeGreaterThan(0);
        expect(asked(null, "2000").asked).toBe(true);
        // $60,000 of interest: Kai uses all of this year's tuition, so nothing is left to transfer and nothing is asked.
        expect(asked("60000.00", "0")).toEqual({ asked: false, maximum: 0 });
      });
    }

    it(`doesn't ask where neither spouse lives in a province or territory whose schedule moves it (${year})`, () => {
      for (const province of ["ON", "AB", "SK"]) {
        const input = structuredClone(golden);
        input.year = year;
        input.people = input.people.map((person) => ({ ...person, province }));
        delete input.answers.p2!.provincialTuitionTransfer;
        const evaluation = new Evaluation(rulesFor("ca", year)!, input);
        expect(evaluation.result().people.find((person) => person.personId === "p2")!.questions, province).not.toContain("provincialTuitionTransfer");
      }
    });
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

// Where the student resided on December 31, for line 58600 (SUG-11756, item 7; Chengjun Yuan's decision of 2026-12-28 on
// SUG-11373): the guides say special rules may apply to a student who resided in another province or territory, so a
// no refuses line 58600, a yes keeps it, and while it isn't answered the return takes yes as an estimate. It is asked
// only where line 58600 takes an amount, so an answer kept from before refuses nothing once it isn't asked. The parent
// of test/golden/ca-2026/mb-tuition-from-child-provincial-only.json, with $1,000 of federal tuition from the child too.

const RESIDED = "Tuition transferred from a student who resided in another province or territory on December 31 isn't handled by this app: special rules may apply. Prepare this return yourself";

describe("where the student resided on December 31, for line 58600", () => {
  const evaluated = (year: number, province: string, answers: Record<string, string | boolean | undefined>, line?: string) => {
    const input = structuredClone(parent);
    input.year = year;
    input.people = input.people.map((person) => ({ ...person, province }));
    for (const [question, answer] of Object.entries({ childTuitionTransfer: "1000", ...answers })) {
      if (answer === undefined) delete input.answers.p1![question];
      else input.answers.p1![question] = answer;
    }
    const evaluation = new Evaluation(rulesFor("ca", year)!, input);
    const person = evaluation.result().people.find((each) => each.personId === "p1")!;
    return {
      asked: person.questions.includes("childTuitionStudentResided"),
      estimate: person.estimates.some((each) => each.question === "childTuitionStudentResided"),
      unhandled: person.unhandled,
      line: line === undefined ? undefined : { value: evaluation.line("p1", line).value?.toString() ?? null, status: evaluation.line("p1", line).status },
    };
  };

  for (const year of [2025, 2026]) {
    for (const [province, line] of Object.entries(FROM_CHILD)) {
      it(`a ${province} parent: yes keeps line 58600, no refuses it, and unanswered is an estimate (${year})`, () => {
        expect(evaluated(year, province, { childTuitionStudentResided: "yes" }, line)).toEqual({ asked: true, estimate: false, unhandled: [], line: { value: "2500", status: "complete" } });
        expect(evaluated(year, province, { childTuitionStudentResided: "no" }, line)).toEqual({ asked: true, estimate: false, unhandled: [RESIDED], line: { value: null, status: "missing" } });
        expect(evaluated(year, province, { childTuitionStudentResided: undefined }, line)).toEqual({ asked: true, estimate: true, unhandled: [], line: { value: "2500", status: "estimate" } });
      });

      it(`a ${province} parent's old no refuses nothing once there is no provincial amount from a child (${year})`, () => {
        expect(evaluated(year, province, { childProvincialTuitionTransfer: "0", childTuitionStudentResided: "no" }, line)).toEqual({ asked: false, estimate: false, unhandled: [], line: { value: "0", status: "complete" } });
      });
    }

    it(`keeps the return from printing until it is answered, and on a no (${year})`, () => {
      const blockers = (resided: string | undefined) => {
        const input = structuredClone(parent);
        input.year = year;
        input.people = input.people.map((person) => ({ ...person, province: "BC" }));
        if (resided === undefined) delete input.answers.p1!.childTuitionStudentResided;
        else input.answers.p1!.childTuitionStudentResided = resided;
        const rules = rulesFor("ca", year)!;
        const person = new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!;
        return printBlockers({ rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, person).map((each) => each.text);
      };
      expect(blockers(undefined)).toEqual([`Not answered yet: Did the student (each student, if this amount is for more than one) reside in your province or territory on December 31, ${year}?`]);
      expect(blockers("no")).toEqual([RESIDED]);
      expect(blockers("yes")).toEqual([]);
    });

    it(`isn't asked of a Manitoba parent with no federal amount from a child, whose old no refuses nothing (${year})`, () => {
      expect(evaluated(year, "MB", { childTuitionTransfer: "0", childTuitionStudentResided: "no" }, "MB428.39")).toEqual({ asked: false, estimate: false, unhandled: [], line: { value: "0", status: "complete" } });
    });

    it(`isn't asked where Form 428 has no line 58600, whose old no refuses nothing (${year})`, () => {
      for (const province of ["ON", "AB", "SK", "QC"]) {
        expect(evaluated(year, province, { childTuitionStudentResided: "no" }), province).toMatchObject({ asked: false, estimate: false });
        expect(evaluated(year, province, { childTuitionStudentResided: "no" }).unhandled, province).not.toContain(RESIDED);
      }
    });
  }
});

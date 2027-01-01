import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Quebec's two status answers, the work premium's (qcWorkPremiumStatus) and the senior assistance credit's
// (qcSeniorAssistanceStatus), are identifiers (Question.identifier): a finished return's worksheet never lists them among
// the answers it uses, and its refusals never repeat them (SUG-11947 §7, SUG-11606). What they lead to is on the return:
// line 456 or 463. Fictional people.

const rules = rulesFor("ca", 2026)!;
const STATUS_QUESTIONS = ["qcWorkPremiumStatus", "qcSeniorAssistanceStatus"];

/** The worksheet of one person's 2026 return, printed from the case's input as the server prints it. */
function worksheetOf(input: EngineInput, personId: string) {
  const evaluation = new Evaluation(rules, input);
  const person = input.people.find((each) => each.id === personId)!;
  const partner = input.people.find((each) => each.id !== personId);
  const slips = input.slips
    .filter((slip) => slip.person === personId)
    .map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
  return printedReturn(rules, evaluation, {
    year: { year: 2026, country: "ca" },
    joint: false,
    personId,
    name: person.name,
    facts: personalFacts(input, personId, { spouseName: partner?.name, spouseBirthDate: partner?.birthDate }),
    language: "en",
    slips,
    people: [{ personId, name: person.name, answers: input.answers[personId] ?? {} }],
    hints: [],
    now: 1_798_761_600_000,
  }).worksheet([]);
}

describe("Quebec's status answers on the worksheet", () => {
  it("are identifiers, asked as Yes, No or Not sure", () => {
    for (const id of STATUS_QUESTIONS) {
      const question = rules.questions.get(id)!;
      expect(question.identifier, id).toBe(true);
      expect(question.options, id).toEqual(["yes", "no", "unsure"]);
    }
  });

  // Each case with an answer of the same return that is listed: its other work premium answers are.
  for (const [name, personId, line, listed] of [
    ["qc-work-premium-couple-preferred-no", "p2", "TP1.456", "qcWorkPremiumStudent"],
    ["qc-work-premium-couple-preferred-no", "p1", "TP1.456", "qcWorkPremiumChild"],
    ["qc-senior-assistance-couple-yes", "p1", "TP1.463", undefined],
    ["qc-senior-assistance-couple-no", "p1", "TP1.463", undefined],
  ] as const) {
    it(`aren't among the answers ${name}'s ${personId} lists, while the return's other answers are`, () => {
      const input = structuredClone(goldenInput(`ca-2026/${name}`));
      const stored = input.answers[personId]!;
      expect(STATUS_QUESTIONS.some((id) => id in stored), "the case stores a status answer").toBe(true);
      const worksheet = worksheetOf(input, personId);
      const answers = worksheet.sections.find((section) => section.heading === "Answers this return uses")!;
      expect(answers.rows.length).toBeGreaterThan(0);
      if (listed) expect(answers.rows.map((row) => row.text)).toContain(rules.questions.get(listed)!.ask.replaceAll("{year}", "2026"));
      const asks = STATUS_QUESTIONS.map((id) => rules.questions.get(id)!.ask.replaceAll("{year}", "2026"));
      for (const section of worksheet.sections) for (const row of section.rows) for (const ask of asks) expect(row.text, section.heading).not.toContain(ask);
      // The line it leads to is there, as every line worked out.
      const lines = worksheet.sections.find((section) => section.heading === "How each line is worked out")!;
      const value = new Evaluation(rules, input).line(personId, line).value!;
      if (!value.isZero()) expect(lines.rows.some((row) => row.text.startsWith(`${line} `))).toBe(true);
    });
  }
});

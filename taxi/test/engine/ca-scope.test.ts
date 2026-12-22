import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What the 2025 Canadian return can't do, or names (figures, SUG-4226 §6 to §8): a death and a disposition of
// crypto-assets are refused, Revenu Québec's Cryptoasset Return is named, and a person without a SIN is told what goes
// with a paper return. Each question is asked only where its answer changes the return, and an answer to one that no
// longer applies changes nothing. People and amounts are fictional.

const rules = rulesFor("ca", 2025)!;
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-2025/${name}.json`), "utf8")) as { input: EngineInput }).input;

/** One employee in Ontario (or Quebec), every question answered, with these answers changed. */
function employee(province: "ON" | "QC", answers: Record<string, string | boolean | null> = {}): Evaluation {
  const input = structuredClone(golden(province === "QC" ? "single-employee-qc" : "single-employee-on"));
  const own = input.answers.p1!;
  for (const [id, value] of Object.entries(answers)) {
    if (value === null) delete own[id];
    else own[id] = value;
  }
  return new Evaluation(rules, input);
}
const personOf = (evaluation: Evaluation) => evaluation.result().people[0]!;
const total = (evaluation: Evaluation) => evaluation.line("p1", "T1.15000").value?.toString() ?? null;
const forms = (evaluation: Evaluation) => formsToAdd(rules, evaluation, "p1").map((each) => each.form);
/** What a return shows and prints: its lines and their status, its messages, the forms it names and its notes. */
const shown = (evaluation: Evaluation) => {
  const person = personOf(evaluation);
  return { lines: person.lines, unhandled: person.unhandled, toAdd: formsToAdd(rules, evaluation, "p1"), finish: notesOf(rules, evaluation, "p1", "finish"), worksheet: notesOf(rules, evaluation, "p1", "worksheet") };
};

const DIED = "A final return for someone who died in 2025 isn't prepared by this app yet.";
const AFTER = "A 2025 return for someone who has since died isn't prepared by this app yet.";
const LINE_20 = "Revenu Québec's TP-1 then has “Succession” after the name and the date of death on line 20";
const CRYPTO = "Selling, trading, spending or giving away crypto-assets may result in a disposition";
const TP21439 = "Form TP-21.4.39-V, Cryptoasset Return (Revenu Québec)";
const LETTER = "A cover letter, and a certified copy of a proof of identity";

describe("someone who has died", () => {
  it("is asked about on every return, with the year's own words", () => {
    const died = rules.questions.get("died")!;
    expect(died).toMatchObject({ type: "choice", module: "about", options: ["no", "inYear", "afterYear"], default: "no" });
    expect(died.optionLabels).toEqual({ no: "No", inYear: "Yes, in 2025", afterYear: "Yes, in 2026, before this 2025 return was filed" });
    expect(rulesFor("ca", 2026)!.questions.get("died")!.optionLabels).toEqual({ no: "No", inYear: "Yes, in 2026", afterYear: "Yes, in 2027, before this 2026 return was filed" });
    expect(personOf(employee("ON", { died: null })).questions).toContain("died");
    expect(personOf(employee("QC", { died: null })).estimates.map((each) => each.question)).toContain("died");
  });

  it("refuses a final return, and a return for the year before the death, each with its message", () => {
    for (const [answer, message] of [["inYear", DIED], ["afterYear", AFTER]] as const) {
      const evaluation = employee("ON", { died: answer });
      expect(total(evaluation), answer).toBeNull();
      expect(personOf(evaluation).unhandled, answer).toEqual([expect.stringContaining(message)]);
      expect(personOf(evaluation).unhandled[0], answer).not.toContain("TP-1");
    }
    expect(total(employee("ON", { died: "no" }))).toBe("60000");
  });

  it("names line 20 of the TP-1 for a resident of Quebec, whose Quebec return isn't worked out either", () => {
    for (const [answer, message] of [["inYear", DIED], ["afterYear", AFTER]] as const) {
      const evaluation = employee("QC", { died: answer });
      expect([total(evaluation), evaluation.line("p1", "TP1.199").value], answer).toEqual([null, null]);
      // One message: the federal return's and the Quebec return's are the same words.
      expect(personOf(evaluation).unhandled, answer).toHaveLength(1);
      expect(personOf(evaluation).unhandled[0], answer).toContain(message);
      expect(personOf(evaluation).unhandled[0], answer).toMatch(new RegExp(`${LINE_20}$`));
    }
    expect(employee("QC", { died: "no" }).line("p1", "TP1.199").value?.toString()).toBe("62000");
  });
});

describe("crypto-assets", () => {
  it("refuses a disposition: the return isn't worked out", () => {
    const evaluation = employee("ON", { cryptoDisposed: true });
    expect(total(evaluation)).toBeNull();
    expect(personOf(evaluation).unhandled).toEqual([expect.stringContaining(CRYPTO)]);
    expect(total(employee("ON", { cryptoDisposed: false }))).toBe("60000");
  });

  it("asks a resident of Quebec who disposed of none whether they owned, received or used any, and names Revenu Québec's form for a yes", () => {
    const held = employee("QC", { cryptoHeld: true });
    expect(personOf(held).questions).toContain("cryptoHeld");
    expect(forms(held)).toContain(TP21439);
    // Holding them alone refuses nothing: the return is worked out and prints.
    expect(personOf(held).unhandled).toEqual([]);
    expect(personOf(held).lines.every((line) => line.status === "complete")).toBe(true);
    expect(forms(employee("QC", { cryptoHeld: false }))).not.toContain(TP21439);
    // Unanswered, it is asked before printing, as any other question.
    expect(personOf(employee("QC", { cryptoHeld: null })).estimates.map((each) => each.question)).toContain("cryptoHeld");
  });

  it("refuses a resident of Quebec's disposition, names the form, and doesn't ask about holding them", () => {
    const evaluation = employee("QC", { cryptoDisposed: true, cryptoHeld: null });
    expect([total(evaluation), evaluation.line("p1", "TP1.199").value]).toEqual([null, null]);
    expect(personOf(evaluation).unhandled).toEqual([expect.stringContaining(CRYPTO)]);
    expect(forms(evaluation)).toContain(TP21439);
    expect(personOf(evaluation).questions).not.toContain("cryptoHeld");
  });

  it("doesn't ask anyone outside Quebec about holding them, or name the form", () => {
    const evaluation = employee("ON", { cryptoHeld: null });
    expect(personOf(evaluation).questions).toContain("cryptoDisposed");
    expect(personOf(evaluation).questions).not.toContain("cryptoHeld");
    expect(forms(employee("ON", { cryptoDisposed: true }))).not.toContain(TP21439);
  });

  it("doesn't ask about holding them before the province is given", () => {
    const input = structuredClone(golden("single-employee-on"));
    input.people[0]!.province = null;
    const person = personOf(new Evaluation(rules, input));
    expect(person.questions).toContain("cryptoDisposed");
    expect(person.questions).not.toContain("cryptoHeld");
    expect(person.estimates.map((each) => each.question)).not.toContain("cryptoHeld");
  });
});

describe("a person without a SIN", () => {
  it("is asked whether they have one, never the number, on every return", () => {
    const question = rules.questions.get("sinStatus")!;
    expect(question).toMatchObject({ type: "choice", module: "about", identifier: true, options: ["sin", "ttnItn", "none"] });
    expect(question.help).toBe("Taxi doesn't ask for the number or keep it: you write it on the paper return.");
    expect(personOf(employee("ON", { sinStatus: null })).estimates.map((each) => each.question)).toContain("sinStatus");
    // It changes no line: only what goes with the return.
    expect(personOf(employee("ON", { sinStatus: "none" })).lines).toEqual(personOf(employee("ON", { sinStatus: "sin" })).lines);
  });

  it("with none, is named the letter and a certified proof of identity, and Form T1261 only as a pointer", () => {
    const toAdd = formsToAdd(rules, employee("ON", { sinStatus: "none" }), "p1");
    expect(toAdd.map((each) => each.form)).toEqual([LETTER]);
    expect(toAdd[0]!.why).toMatch(/^because you have no SIN: leave the SIN box blank on your return, and include a cover letter/);
    // T1261 is in the pointer sentence only, never a form to add.
    expect(toAdd[0]!.why.match(/T1261/g)).toHaveLength(1);
    expect(toAdd[0]!.why).toContain("The CRA's application for an individual tax number for non-residents is Form T1261: it is mailed separately from this return, and its instructions say who may apply");
    expect(rules.formsToAdd.filter((each) => /T1261/.test(each.form))).toEqual([]);
    expect(notesOf(rules, employee("ON", { sinStatus: "none" }), "p1", "finish")).toEqual([]);
  });

  it("in Quebec, reads the letter as the federal return's, and gets line 11 of Revenu Québec's guide", () => {
    const evaluation = employee("QC", { sinStatus: "none" });
    const toAdd = formsToAdd(rules, evaluation, "p1").filter((each) => each.form === LETTER);
    expect(toAdd).toHaveLength(1);
    expect(toAdd[0]!.why).toContain("leave the SIN box blank on your federal return");
    const note =
      "For your TP-1, Revenu Québec's guide says: if you don't have a SIN, apply for one from Service Canada; if you applied but haven't received it by the time you file, enclose a note with your return";
    expect(notesOf(rules, evaluation, "p1", "finish")).toEqual([note]);
    expect(notesOf(rules, evaluation, "p1", "worksheet")).toEqual([note]);
  });

  it("with a TTN or an ITN, gets a note on Finish only; with a SIN, nothing", () => {
    const other = employee("ON", { sinStatus: "ttnItn" });
    expect(notesOf(rules, other, "p1", "finish")).toEqual(["Write your TTN or ITN where the return asks for your SIN"]);
    expect(notesOf(rules, other, "p1", "worksheet")).toEqual([]);
    expect(forms(other)).not.toContain(LETTER);
    // In Quebec, only the federal return: no source says the TP-1 takes the CRA's number.
    const quebec = employee("QC", { sinStatus: "ttnItn" });
    expect(notesOf(rules, quebec, "p1", "finish")).toEqual(["Write your TTN or ITN where your federal return asks for your SIN"]);
    expect(notesOf(rules, quebec, "p1", "worksheet")).toEqual([]);
    expect(forms(quebec)).not.toContain(LETTER);
    for (const province of ["ON", "QC"] as const) {
      const sin = employee(province, { sinStatus: "sin" });
      expect([forms(sin).filter((form) => form === LETTER), notesOf(rules, sin, "p1", "finish")], province).toEqual([[], []]);
    }
  });
});

describe("an answer to a question that no longer applies", () => {
  it("changes no line, message, form or note", () => {
    // Holding crypto-assets, once a disposition is answered yes, or once the person no longer lives in Quebec.
    expect(shown(employee("QC", { cryptoDisposed: true, cryptoHeld: true }))).toEqual(shown(employee("QC", { cryptoDisposed: true, cryptoHeld: null })));
    const ontario = (answers: Record<string, string | boolean | null>) => {
      const input = structuredClone(golden("single-employee-on"));
      Object.assign(input.answers.p1!, answers);
      return new Evaluation(rules, input);
    };
    expect(shown(ontario({ cryptoHeld: true }))).toEqual(shown(ontario({})));
    expect(personOf(ontario({ cryptoHeld: true })).questions).not.toContain("cryptoHeld");
  });
});

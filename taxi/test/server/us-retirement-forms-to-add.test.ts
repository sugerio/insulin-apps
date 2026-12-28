import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What a 2026 US return names for the person to attach about a Form 1099-R from an IRA (SUG-8977; rules/us/2025/forms.yaml
// F8606ROTH, F8606ROTHSPOUSE and ROLLOVERPLAN): Form 8606, Part II, for a conversion to a Roth IRA (the audit's sch1-G8
// (b)), and the statement Form 1040's instructions ask for when an IRA paid money directly into an employer's plan
// (sch1-G12). Each is on Finish (formsToAdd, which FinishStep shows) and on the worksheet's "Forms to fill in yourself",
// on a single and a joint return, and not on a return they don't apply to. People and amounts are the golden cases'.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);

const PART_II = "Form 8606, Nondeductible IRAs, Part II";
const PART_II_SPOUSE = "Form 8606, Nondeductible IRAs, Part II, for your spouse";
const ROLLOVER = "A statement explaining your rollover into an employer's plan, attached to Form 1040";
const OURS = [PART_II, PART_II_SPOUSE, ROLLOVER];

/** What Finish and the worksheet name, of this change's forms, on this person's return. */
function named(input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.maritalStatus === "married" && evaluation.line(personId, "US.joint").value?.toString() === "1";
  const people = input.people.filter((each) => joint || each.id === personId);
  const { worksheet } = printedReturn(rules, evaluation, {
    year: { year: 2026, country: "us" },
    joint,
    personId,
    name: input.people.find((each) => each.id === personId)!.name,
    facts: personalFacts(evaluation.input, personId),
    language: "en",
    slips: [],
    people: people.map((each) => ({ personId: each.id, name: each.name, answers: input.answers[each.id]! })),
    hints: [],
    now: Date.UTC(2027, 1, 1),
  });
  const rows = worksheet([]).sections.find((section) => section.heading === "Forms to fill in yourself")?.rows ?? [];
  return {
    finish: formsToAdd(rules, evaluation, personId).filter((each) => OURS.includes(each.form)),
    worksheet: rows.filter((row) => OURS.includes(row.text)).map((row) => ({ form: row.text, why: row.notes?.[0] })),
  };
}

describe("Form 8606, Part II, for a conversion to a Roth IRA", () => {
  it("is on Finish and the worksheet of a single return that converted, with the same words", () => {
    const { finish, worksheet } = named(golden("ira-roth-conversion-georgia"));
    expect(finish.map((each) => each.form)).toEqual([PART_II]);
    expect(finish[0]!.why).toMatch(/^because you converted money from a traditional, SEP or SIMPLE IRA to a Roth IRA in 2026: report the conversion on Form 8606, Part II/);
    expect(worksheet).toEqual(finish);
  });

  it("is on a joint return for the spouse who converted, in the spouse's words", () => {
    const { finish, worksheet } = named(golden("joint-spouse-roth-conversion"));
    // His IRA paid into an employer's plan, so the statement is there too.
    expect(finish.map((each) => each.form)).toEqual([PART_II_SPOUSE, ROLLOVER]);
    expect(finish[0]!.why).toMatch(/^because your spouse converted money .* on your spouse's own Form 8606, Part II/);
    expect(worksheet).toEqual(finish);
  });

  it("isn't on a return that didn't convert", () => {
    for (const name of ["ga-age-63-ira", "ira-qcd-no", "retirees-joint"]) {
      const { finish, worksheet } = named(golden(name));
      expect([finish, worksheet].map((list) => list.filter((each) => each.form.startsWith("Form 8606")))).toEqual([[], []]);
    }
  });
});

describe("the statement for an IRA paid directly into an employer's plan", () => {
  it("is on Finish and the worksheet of a single and a joint return, once, and not otherwise", () => {
    const single = named(golden("rollover-code-g-ira-to-plan"));
    expect(single.finish.map((each) => each.form)).toEqual([ROLLOVER]);
    expect(single.finish[0]!.why).toContain("the instructions for Form 1040, lines 4a and 4b, ask for a statement explaining what you did");
    expect(single.worksheet).toEqual(single.finish);
    const joint = named(golden("retirees-joint"));
    expect(joint.finish.map((each) => each.form)).toEqual([ROLLOVER]);
    expect(joint.worksheet).toEqual(joint.finish);
    for (const name of ["ira-qcd-no", "ga-age-63-ira"]) expect(named(golden(name)), name).toEqual({ finish: [], worksheet: [] });
  });
});

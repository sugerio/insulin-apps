import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Finish and the worksheet name each state of an adult's residency history (SUG-12314), before the one they lived in on
// December 31, whose return Taxi didn't prepare for them (SUG-14473): a mover out of New Jersey with no New Jersey W-2
// gets no NJ-1040 (NJ.touches reads only the December 31 state and the W-2s), though [I-26] p.5 may require one. The
// note is wording only: it asks nothing and changes no return.

const rules = rulesFor("us", 2026)!;
type InputSlip = EngineInput["slips"][number];
type Answers = Record<string, string | boolean | null>;

/** A golden case's input with some answers changed (by person; null removes one), its people changed, and its slips replaced. */
function changed(name: string, { answers = {}, people = {}, slips }: { answers?: Record<string, Answers>; people?: Record<string, Partial<EngineInput["people"][number]>>; slips?: (slips: InputSlip[]) => InputSlip[] } = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  for (const [personId, changes] of Object.entries(answers)) {
    const next = { ...input.answers[personId] } as Record<string, string | boolean>;
    for (const [id, value] of Object.entries(changes)) {
      if (value === null) delete next[id];
      else next[id] = value;
    }
    input.answers[personId] = next;
  }
  input.people = input.people.map((person) => ({ ...person, ...people[person.id] }));
  if (slips) input.slips = slips(input.slips);
  return input;
}

const w2 = (id: string, state: string, wages: string, withheld: string, issuer: string): InputSlip => ({
  id,
  person: "p1",
  type: "W2",
  issuer,
  boxes: { "1": wages, "3": wages, "5": wages, "15": state, "16": wages, "17": withheld },
});

/**
 * The mover of nj-py-nr-to-texas (out of New Jersey on May 1), who moved to New York instead and worked only there: a
 * New York W-2 for the wages after the move, and interest. Nothing reports New Jersey wages or tax.
 */
const toNewYork = (slips: InputSlip[] = []) =>
  changed("nj-py-nr-to-texas", {
    people: { p1: { province: "NY" } },
    answers: { p1: { residence2State: "NY" } },
    slips: (golden) => [...golden.filter((slip) => slip.type !== "W2"), w2("p1-w2-ny", "NY", "42000", "1800", "Hudson Example Instruments"), ...slips],
  });

const notes = (input: EngineInput, where: "finish" | "worksheet" = "finish", personId = "p1") => notesOf(rules, new Evaluation(rules, input), personId, where);
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;

const NEW_JERSEY = "You lived in New Jersey from January 1 to April 30: you may have to file its part-year resident return, which Taxi didn't prepare";

describe("a state of the residency history whose return Taxi didn't prepare", () => {
  it("is named on Finish and on the worksheet for a mover out of New Jersey with no New Jersey W-2", () => {
    const mover = toNewYork();
    // New York's return asks where they lived (ST.scopeResidency), and prepares no New Jersey return: nothing reports
    // New Jersey wages or tax (NJ.touches).
    expect(asked(mover)).toEqual(expect.arrayContaining(["livedInStateAllYear", "residence1State", "residence2State", "residence2From"]));
    const evaluation = new Evaluation(rules, mover);
    expect(evaluation.line("p1", "NJ.files").value?.toString()).toBe("0");
    expect(notes(mover)).toContain(NEW_JERSEY);
    expect(notes(mover, "worksheet")).toContain(NEW_JERSEY);
    // Once: not also named as a form to add, which is for a W-2 reported to the state.
    expect(notes(mover).filter((text) => text.includes("New Jersey"))).toEqual([NEW_JERSEY]);
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).not.toContain("New Jersey's part-year resident return");
    // The state they lived in on December 31 isn't named: its own return says what it prepares.
    expect(notes(mover).join("\n")).not.toContain("You lived in New York");
  });

  it("isn't named when Taxi prepares the state's return: the same mover with a New Jersey W-2", () => {
    const mover = toNewYork([w2("p1-w2-nj", "NJ", "24000", "600", "Trenton Tile Works")]);
    expect(new Evaluation(rules, mover).line("p1", "NJ.files").value?.toString()).toBe("1");
    expect(notes(mover).join("\n")).not.toContain("You lived in New Jersey");
    expect(notes(mover, "worksheet").join("\n")).not.toContain("You lived in New Jersey");
    // The golden case itself: out of New Jersey to Texas, with its New Jersey W-2 (its NJ-1040 and NJ-1040NR).
    expect(notes(goldenInput("us-2026/nj-py-nr-to-texas")).join("\n")).not.toContain("You lived in");
  });

  it("isn't named for a full-year resident, or for someone not asked where they lived", () => {
    const allYear = changed("nj-py-nr-to-texas", {
      people: { p1: { province: "NY" } },
      answers: { p1: { livedInStateAllYear: true, residence1State: null, residence2State: null, residence2From: null } },
      slips: (golden) => [...golden.filter((slip) => slip.type !== "W2"), w2("p1-w2-ny", "NY", "72000", "3000", "Hudson Example Instruments")],
    });
    expect(notes(allYear).join("\n")).not.toContain("You lived in");
    // Outside the United States on December 31, with the history of an earlier answer kept: no state return of theirs
    // asks it (NJ.touches and every state's kind leave someone abroad out), so nothing is said of it.
    const abroad = toNewYork();
    abroad.people = abroad.people.map((person) => ({ ...person, province: "ABROAD" }));
    expect(asked(abroad)).not.toContain("residence1State");
    expect(notes(abroad).join("\n")).not.toContain("You lived in");
  });

  it("names each such state of a history with three states, with the days of each period", () => {
    const twoMoves = toNewYork();
    twoMoves.answers.p1 = { ...twoMoves.answers.p1, residence2State: "PA", residence2From: "2026-04-01", residence3State: "NY", residence3From: "2026-09-01" };
    const said = notes(twoMoves);
    expect(said).toContain("You lived in New Jersey from January 1 to March 31: you may have to file its part-year resident return, which Taxi didn't prepare");
    expect(said).toContain("You lived in Pennsylvania from April 1 to August 31: you may have to file its part-year resident return, which Taxi didn't prepare");
    // A move on March 1 of 2026, not a leap year: the period before ends on February 28.
    const march = toNewYork();
    march.answers.p1 = { ...march.answers.p1, residence2From: "2026-03-01" };
    expect(notes(march)).toContain("You lived in New Jersey from January 1 to February 28: you may have to file its part-year resident return, which Taxi didn't prepare");
  });

  it("doesn't name the state lived in on December 31 for a period before a move back to it", () => {
    // Michigan, then New York from March 1 (a New York W-2), then Michigan again from July 1: Michigan, whose return Taxi
    // doesn't prepare, is their state on December 31, and the history names it twice.
    const back = changed("nj-py-nr-to-texas", {
      people: { p1: { province: "MI" } },
      answers: { p1: { residence1State: "MI", residence2State: "NY", residence2From: "2026-03-01", residence3State: "MI", residence3From: "2026-07-01" } },
      slips: (golden) => [...golden.filter((slip) => slip.type !== "W2"), w2("p1-w2-ny", "NY", "42000", "1800", "Hudson Example Instruments")],
    });
    expect(asked(back)).toContain("residence3State");
    expect(new Evaluation(rules, back).line("p1", "ST.residence").value?.toString()).toBe("3");
    expect(notes(back).join("\n")).not.toContain("You lived in Michigan");
  });

  it("names nothing while the history doesn't hold, and asks nothing more", () => {
    // New Jersey twice in a row: ST.residence refuses it, so no period is known.
    const twice = toNewYork();
    twice.answers.p1 = { ...twice.answers.p1, residence2State: "NJ", residence2From: "2026-05-01", residence3State: "NY", residence3From: "2026-09-01" };
    expect(new Evaluation(rules, twice).line("p1", "ST.residence").value).toBeNull();
    expect(notes(twice).join("\n")).not.toContain("You lived in");
    // The note reads what the return worked out already: the questions asked are the same before and after it.
    const evaluation = new Evaluation(rules, toNewYork());
    const before = evaluation.result().people.map((each) => each.questions);
    expect(notesOf(rules, evaluation, "p1", "worksheet")).toContain(NEW_JERSEY);
    expect(evaluation.result().people.map((each) => each.questions)).toEqual(before);
  });

  it("isn't named when New Jersey's return is prepared through the spouse's New Jersey W-2 on a joint return", () => {
    // New York retirees filing jointly; the person preparing lived in New Jersey until April 30, with no W-2 of their own,
    // and the spouse commutes to a New Jersey employer: New Jersey's return takes them both (NJ.touches).
    const joint = changed("ny-retirees-joint", {
      answers: { p1: { livedInStateAllYear: false, residence1State: "NJ", residence2State: "NY", residence2From: "2026-05-01" } },
      slips: (golden) => [...golden, { ...w2("p2-w2-nj", "NJ", "30000", "600", "Trenton Tile Works"), person: "p2" }],
    });
    const evaluation = new Evaluation(rules, joint);
    expect(evaluation.line("p1", "NJ.touches").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "NJ.files").value?.toString()).toBe("1");
    expect(notes(joint).join("\n")).not.toContain("lived in New Jersey from");
  });

  it("names a state moved from into New Jersey, but not one with no income tax, or one a W-2 already names", () => {
    // Into New Jersey from Pennsylvania on July 1, with no Pennsylvania W-2: New Jersey's part-year NJ-1040 is prepared,
    // Pennsylvania's return isn't.
    const fromPennsylvania = changed("nj-py-nr-to-texas", { people: { p1: { province: "NJ" } }, answers: { p1: { residence1State: "PA", residence2State: "NJ", residence2From: "2026-07-01" } } });
    expect(notes(fromPennsylvania)).toContain("You lived in Pennsylvania from January 1 to June 30: you may have to file its part-year resident return, which Taxi didn't prepare");
    expect(notes(fromPennsylvania).join("\n")).not.toContain("You lived in New Jersey");
    // From Florida, which has no income tax return.
    const fromFlorida = changed("nj-py-nr-to-texas", { people: { p1: { province: "NJ" } }, answers: { p1: { residence1State: "FL", residence2State: "NJ", residence2From: "2026-07-01" } } });
    expect(notes(fromFlorida).join("\n")).not.toContain("You lived in");
    // From Pennsylvania with a Pennsylvania W-2 of the months before: its part-year resident return is a form to add,
    // named once.
    const withW2 = changed("nj-py-nr-to-texas", {
      people: { p1: { province: "NJ" } },
      answers: { p1: { residence1State: "PA", residence2State: "NJ", residence2From: "2026-07-01", njNonresidentWages: "0" } },
      slips: (golden) => golden.map((slip) => (slip.boxes["15"] === "TX" ? { ...slip, boxes: { ...slip.boxes, "15": "PA", "17": "1290" } } : slip)),
    });
    expect(formsToAdd(rules, new Evaluation(rules, withW2), "p1").map((each) => each.form)).toContain("Pennsylvania's part-year resident return");
    expect(notes(withW2).join("\n")).not.toContain("You lived in Pennsylvania");
    // From New York with a New York W-2 of the months before: New York's part-year resident return is prepared
    // (SUG-12315), so it is neither a form to add nor named.
    const fromNewYork = goldenInput("us-2026/nj-py-from-ny-june-nj-job");
    const evaluation = new Evaluation(rules, fromNewYork);
    expect(evaluation.stateReturns("p1")).toContainEqual({ code: "NY", kind: "partYear" });
    expect(evaluation.line("p1", "IT203.files").value?.toString()).toBe("1");
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).not.toContain("New York's part-year resident return");
    expect(notes(fromNewYork).join("\n")).not.toContain("You lived in New York");
  });

  it("names the spouse's states on a joint return", () => {
    // New York retirees filing jointly; the spouse lived in New Jersey until March 14.
    const joint = changed("ny-retirees-joint", { answers: { p2: { livedInStateAllYear: false, residence1State: "NJ", residence2State: "NY", residence2From: "2026-03-15" } } });
    expect(asked(joint, "p2")).toEqual(expect.arrayContaining(["residence1State", "residence2State", "residence2From"]));
    const said = notes(joint);
    expect(said).toContain("Your spouse lived in New Jersey from January 1 to March 14: they may have to file its part-year resident return, which Taxi didn't prepare");
    expect(said.join("\n")).not.toContain("You lived in");
    expect(notes(joint, "worksheet")).toContain("Your spouse lived in New Jersey from January 1 to March 14: they may have to file its part-year resident return, which Taxi didn't prepare");
    // Filing separately, each return names only its own adult's.
    const apart = changed("ny-retirees-joint", { answers: { p2: { livedInStateAllYear: false, residence1State: "NJ", residence2State: "NY", residence2From: "2026-03-15" } } });
    apart.family = { ...apart.family, filingStatus: "separate" };
    expect(notes(apart).join("\n")).not.toContain("New Jersey from");
    expect(notes(apart, "finish", "p2")).toContain("You lived in New Jersey from January 1 to March 14: you may have to file its part-year resident return, which Taxi didn't prepare");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Interest on U.S. territory bonds on the 2026 Georgia, Massachusetts, Illinois and Ohio returns (SUG-11276, incident
// SUG-10842: GA1, MA1, IL1, OH1; figures SUG-11273 §7). Georgia's, Massachusetts's and Ohio's questions now ask for the
// territories' bonds too, and Illinois's other subtractions name them, so an answer given before may leave them out: each
// state's return with tax-exempt interest says so on the worksheet, from either spouse's on a joint return, storing
// nothing. The amounts are the golden cases' (test/golden/us-2026/*-territory-*.json).

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
type InputSlip = EngineInput["slips"][number];

const TERRITORIES = "Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands and American Samoa";
const NOTES: Record<string, string> = {
  GA: `Taxi now asks for all the tax-exempt interest Georgia doesn't tax, U.S. territory bonds included (${TERRITORIES}). If you answered before, check your answer on Income.`,
  MA: `Taxi now asks for all the tax-exempt interest Massachusetts doesn't tax, U.S. territory bonds included (${TERRITORIES}). If you answered before, check your answer on Income.`,
  IL:
    "Illinois subtracts interest from U.S. territory bonds (Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands, and American " +
    'Samoa\'s issued after October 16, 2004 and its industrial development bonds), which Taxi doesn\'t work out yet. If you have any, answer Yes to "You ' +
    'have another Illinois subtraction" on Deductions.',
  OH:
    `Taxi now asks for the tax-exempt interest from Ohio's and U.S. territories' bonds (${TERRITORIES}), which Ohio doesn't add on Schedule of ` +
    "Adjustments line 1. If you answered before, check your answer on Income.",
};

/**
 * Each of the four states' note lines on a person's return, and the notes of that state's the worksheet says there that
 * name the territories (whatever their words, so a wrong or extra one shows), by state code.
 */
function territoryNotes(input: EngineInput, personId = "p1"): Record<string, { line: string | undefined; notes: string[] }> {
  const evaluation = new Evaluation(rules, input);
  return Object.fromEntries(
    Object.keys(NOTES).map((code) => {
      const state = rules.states.find((each) => each.code === code)!;
      const notes = stateNotes(state, (id) => evaluation.line(personId, id).value).filter((note) => /territor/.test(note));
      return [code, { line: evaluation.line(personId, `${code}.territoryNote`).value?.toString(), notes }];
    }),
  );
}

const absent = { line: "0", notes: [] };
const none = { GA: absent, MA: absent, IL: absent, OH: absent };
const only = (code: string) => ({ ...none, [code]: { line: "1", notes: [NOTES[code]] } });
const exempt = (person: string, box: "8" | "12" = "8"): InputSlip =>
  box === "8"
    ? { id: `${person}-int-exempt`, person, type: "INT", issuer: "Harbor Securities", boxes: { "8": "1000" } }
    : { id: `${person}-div-exempt`, person, type: "DIV", issuer: "Harbor Funds", boxes: { "1a": "1000", "12": "1000" } };
const withSlips = (name: string, add: InputSlip[]) => {
  const input = golden(name);
  input.slips = [...input.slips, ...add];
  return input;
};

describe("the note for answers given before the territories' bonds were asked", () => {
  it("is on each state's return with tax-exempt interest, and only on that state's", () => {
    expect(territoryNotes(golden("ga-territory-bond-interest"))).toEqual(only("GA"));
    expect(territoryNotes(golden("ma-territory-bond-interest"))).toEqual(only("MA"));
    expect(territoryNotes(golden("oh-territory-bond-interest"))).toEqual(only("OH"));
    expect(territoryNotes(golden("il-territory-bond-interest-refused"))).toEqual(only("IL"));
    // A fund's exempt-interest dividends (Form 1099-DIV, box 12) are tax-exempt interest too.
    expect(territoryNotes(golden("ga-exempt-interest-fund-territory-share"))).toEqual(only("GA"));
    expect(territoryNotes(withSlips("il-single-wages-interest", [exempt("p1", "12")]))).toEqual(only("IL"));
  });

  it("isn't on a return without tax-exempt interest", () => {
    for (const name of ["ga-single-wages-interest", "ma-single", "il-single-wages-interest", "oh-single-wages", "ga-joint-children-unborn", "ma-joint"]) {
      expect([name, territoryNotes(golden(name))]).toEqual([name, none]);
    }
  });

  it("isn't on North Carolina's or Virginia's, whose questions keep their meaning, nor on a state's Taxi doesn't prepare", () => {
    expect(territoryNotes(golden("nc-territory-and-other-state-bonds"))).toEqual(none);
    expect(territoryNotes(golden("va-territory-and-other-state-bonds"))).toEqual(none);
    const florida = golden("ga-territory-bond-interest");
    florida.people[0]!.province = "FL";
    expect(territoryNotes(florida)).toEqual(none);
  });

  it("is on a joint return, the person preparing's, when either spouse has tax-exempt interest", () => {
    // Only the spouse's slips have it: the joint state return prints from the person preparing's side, and the spouse's
    // side holds none.
    for (const [code, name] of [["GA", "ga-joint-children-unborn"], ["MA", "ma-joint"], ["IL", "il-joint-itemized"], ["OH", "oh-joint-children"]] as const) {
      const input = withSlips(name, [exempt("p2")]);
      expect([name, territoryNotes(input), territoryNotes(input, "p2")]).toEqual([name, only(code), none]);
    }
    expect(territoryNotes(golden("ma-joint-territory-bond-interest"))).toEqual(only("MA"));
  });

  it("is on each separate return by that spouse's own tax-exempt interest, and not on a spouse's who lives in another state", () => {
    for (const [code, name] of [["GA", "ga-married-filing-separately"], ["MA", "ma-separate"], ["IL", "il-married-filing-separately"], ["OH", "oh-married-filing-separately"]] as const) {
      const input = withSlips(name, [exempt("p2")]);
      expect([name, territoryNotes(input), territoryNotes(input, "p2")]).toEqual([name, none, only(code)]);
      // The spouse lives in Florida, which has no income tax: neither return has this state's note.
      input.people.find((each) => each.id === "p2")!.province = "FL";
      expect([name, territoryNotes(input), territoryNotes(input, "p2")]).toEqual([name, none, none]);
    }
  });
});

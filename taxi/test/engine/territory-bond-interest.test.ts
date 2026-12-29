import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Interest on U.S. territory bonds on the 2026 Georgia, Massachusetts, Illinois and Ohio returns (SUG-11276, incident
// SUG-10842: GA1, MA1, IL1, OH1; figures SUG-11273 §7), and on New York's and California's, 2025 and 2026 (SUG-11275,
// incident SUG-10842: NY1 and CA-AS; figures SUG-10843 §1 and §5). Georgia's, Massachusetts's, Ohio's and New York's
// questions now ask for the territories' bonds too, California's for American Samoa's, and Illinois's other subtractions
// name them, so an answer given before may leave them out: each state's return with tax-exempt interest says so on the
// worksheet, from either spouse's on a joint return, storing nothing. The amounts are the golden cases'
// (test/golden/us-2026/*-territory-*.json and *-american-samoa-*.json).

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
  NY:
    "Taxi now asks for all the tax-exempt interest New York doesn't tax, U.S. territory bonds included (Puerto Rico, Guam, the U.S. Virgin " +
    "Islands, the Northern Mariana Islands, and American Samoa's issued after October 16, 2004 and its industrial development bonds, which no " +
    "state may tax: 48 USC 745, 1423a, 1403, 1670(b) and 1670, and the Covenant, section 607(a)). If you answered before, check your answer on " +
    "Income.",
  CA:
    "Taxi now asks for all the tax-exempt interest California doesn't tax, American Samoa's bonds issued after October 16, 2004 and its " +
    "industrial development bonds included, which no state may tax (48 USC 1670(b) and 1670), though the Schedule CA instructions list them " +
    "among the interest California adds (line 2, column C). If you answered before, check your answer on Income.",
};
/** Each state's note line is `<its lines' prefix>.territoryNote`: New York's lines are NYS.*, California's CAL.*. */
const PREFIX: Record<string, string> = { GA: "GA", MA: "MA", IL: "IL", OH: "OH", NY: "NYS", CA: "CAL" };

/**
 * Each state's note lines on a person's return, and the notes of that state's the worksheet says there that name the
 * territories (whatever their words, so a wrong or extra one shows), by state code, for the states the year prepares.
 */
function territoryNotes(input: EngineInput, personId = "p1", year: RuleSet = rules): Record<string, { line: string | undefined; notes: string[] }> {
  const evaluation = new Evaluation(year, input);
  return Object.fromEntries(
    Object.keys(NOTES).flatMap((code) => {
      const state = year.states.find((each) => each.code === code);
      if (!state) return [];
      const notes = stateNotes(state, (id) => evaluation.line(personId, id).value).filter((note) => /territor|American Samoa/.test(note));
      return [[code, { line: evaluation.line(personId, `${PREFIX[code]}.territoryNote`).value?.toString(), notes }]];
    }),
  );
}

const absent = { line: "0", notes: [] };
const none = { GA: absent, MA: absent, IL: absent, OH: absent, NY: absent, CA: absent };
const only = (code: string) => ({ ...none, [code]: { line: "1", notes: [NOTES[code]] } });
const exempt = (person: string, box: "8" | "12" = "8"): InputSlip =>
  box === "8"
    ? { id: `${person}-int-exempt`, person, type: "INT", issuer: "Harbor Securities", boxes: { "8": "1000" } }
    : { id: `${person}-div-exempt`, person, type: "DIV", issuer: "Harbor Funds", boxes: { "1a": "1000", "12": "1000" } };
const withSlips = (input: EngineInput, add: InputSlip[]) => {
  input.slips = [...input.slips, ...add];
  return input;
};
/** A couple's golden case filed separately: no 2026 California case has both spouses' returns filed apart. */
const separately = (name: string) => {
  const input = golden(name);
  input.family.filingStatus = "separate";
  return input;
};

describe("the note for answers given before the territories' bonds were asked", () => {
  it("is on each state's return with tax-exempt interest, and only on that state's", () => {
    expect(territoryNotes(golden("ga-territory-bond-interest"))).toEqual(only("GA"));
    expect(territoryNotes(golden("ma-territory-bond-interest"))).toEqual(only("MA"));
    expect(territoryNotes(golden("oh-territory-bond-interest"))).toEqual(only("OH"));
    expect(territoryNotes(golden("il-territory-bond-interest-refused"))).toEqual(only("IL"));
    expect(territoryNotes(golden("ny-territory-bond-interest"))).toEqual(only("NY"));
    expect(territoryNotes(golden("ny-american-samoa-bond-interest"))).toEqual(only("NY"));
    expect(territoryNotes(golden("ca-american-samoa-bond-interest"))).toEqual(only("CA"));
    expect(territoryNotes(golden("ca-territory-bond-interest"))).toEqual(only("CA"));
    // A fund's exempt-interest dividends (Form 1099-DIV, box 12) are tax-exempt interest too.
    expect(territoryNotes(golden("ga-exempt-interest-fund-territory-share"))).toEqual(only("GA"));
    expect(territoryNotes(withSlips(golden("il-single-wages-interest"), [exempt("p1", "12")]))).toEqual(only("IL"));
    expect(territoryNotes(golden("ny-exempt-interest-funds-territory-share"))).toEqual(only("NY"));
    expect(territoryNotes(withSlips(golden("ca-single-renter"), [exempt("p1", "12")]))).toEqual(only("CA"));
  });

  it("isn't on a return without tax-exempt interest", () => {
    for (const name of [
      "ga-single-wages-interest",
      "ma-single",
      "il-single-wages-interest",
      "oh-single-wages",
      "ga-joint-children-unborn",
      "ma-joint",
      "ny-single-albany",
      "ny-itemize-joint",
      "ca-single-renter",
      "ca-joint-young-children",
    ]) {
      expect([name, territoryNotes(golden(name))]).toEqual([name, none]);
    }
  });

  it("isn't on North Carolina's or Virginia's, whose questions keep their meaning, nor on a state's Taxi doesn't prepare", () => {
    expect(territoryNotes(golden("nc-territory-and-other-state-bonds"))).toEqual(none);
    expect(territoryNotes(golden("va-territory-and-other-state-bonds"))).toEqual(none);
    for (const name of ["ga-territory-bond-interest", "ny-territory-bond-interest", "ca-american-samoa-bond-interest"]) {
      const florida = golden(name);
      florida.people[0]!.province = "FL";
      expect([name, territoryNotes(florida)]).toEqual([name, none]);
    }
  });

  it("is on a joint return, the person preparing's, when either spouse has tax-exempt interest", () => {
    // Only the spouse's slips have it: the joint state return prints from the person preparing's side, and the spouse's
    // side holds none.
    for (const [code, name] of [
      ["GA", "ga-joint-children-unborn"],
      ["MA", "ma-joint"],
      ["IL", "il-joint-itemized"],
      ["OH", "oh-joint-children"],
      ["NY", "ny-itemize-joint"],
      ["CA", "ca-joint-young-children"],
    ] as const) {
      const input = withSlips(golden(name), [exempt("p2")]);
      expect([name, territoryNotes(input), territoryNotes(input, "p2")]).toEqual([name, only(code), none]);
    }
    expect(territoryNotes(golden("ma-joint-territory-bond-interest"))).toEqual(only("MA"));
    // The person preparing's own: New York's and California's retirees have tax-exempt interest on their slips.
    for (const [code, name] of [["NY", "ny-retirees-joint"], ["CA", "ca-retirees-joint"]] as const) {
      expect([name, territoryNotes(golden(name)), territoryNotes(golden(name), "p2")]).toEqual([name, only(code), none]);
    }
  });

  it("is on each separate return by that spouse's own tax-exempt interest, and not on a spouse's who lives in another state", () => {
    for (const [code, input] of [
      ["GA", () => golden("ga-married-filing-separately")],
      ["MA", () => golden("ma-separate")],
      ["IL", () => golden("il-married-filing-separately")],
      ["OH", () => golden("oh-married-filing-separately")],
      ["NY", () => golden("ny-tuition-separate-both-here")],
      ["CA", () => separately("ca-joint-young-children")],
    ] as const) {
      const each = withSlips(input(), [exempt("p2")]);
      expect([code, territoryNotes(each), territoryNotes(each, "p2")]).toEqual([code, none, only(code)]);
      // The spouse lives in Florida, which has no income tax: neither return has this state's note.
      each.people.find((one) => one.id === "p2")!.province = "FL";
      expect([code, territoryNotes(each), territoryNotes(each, "p2")]).toEqual([code, none, none]);
    }
  });
});

describe("New York's and California's note in 2025", () => {
  // New York's and California's questions are 2025's, which 2026 extends, so a 2025 return answered before says so too:
  // 2025's own entries for the two states (rules/us/2025/states.yaml) hold the same notes.
  const rules2025 = rulesFor("us", 2025)!;
  const golden2025 = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2025/${name}.json`), "utf8")) as { input: EngineInput }).input;
  const neither = { NY: absent, CA: absent };

  it("is on a 2025 New York or California return with tax-exempt interest, the person preparing's on a joint one", () => {
    expect(territoryNotes(golden2025("ny-retirees-joint"), "p1", rules2025)).toEqual({ ...neither, NY: { line: "1", notes: [NOTES.NY] } });
    expect(territoryNotes(golden2025("ny-retirees-joint"), "p2", rules2025)).toEqual(neither);
    expect(territoryNotes(golden2025("ca-retirees-joint"), "p1", rules2025)).toEqual({ ...neither, CA: { line: "1", notes: [NOTES.CA] } });
    expect(territoryNotes(golden2025("ca-retirees-joint"), "p2", rules2025)).toEqual(neither);
    // Filed separately, each return by its own: the spouse's has none.
    const separate = golden2025("ca-retirees-joint");
    separate.family.filingStatus = "separate";
    expect(territoryNotes(separate, "p1", rules2025)).toEqual({ ...neither, CA: { line: "1", notes: [NOTES.CA] } });
    expect(territoryNotes(separate, "p2", rules2025)).toEqual(neither);
    expect(territoryNotes(golden2025("ca-blind-senior"), "p1", rules2025)).toEqual({ ...neither, CA: { line: "1", notes: [NOTES.CA] } });
    expect(territoryNotes(golden2025("ny-single-albany"), "p1", rules2025)).toEqual(neither);
    expect(territoryNotes(golden2025("ca-single-renter"), "p1", rules2025)).toEqual(neither);
  });
});

describe("New York's and California's worksheet cites 48 USC 1670(b) for American Samoa's bonds", () => {
  // Chengjun Yuan (2026-12-27, on SUG-10842): follow 48 USC 1670(b) in New York and California, and cite it on the
  // worksheet. The worksheet lists a line only when it has an amount, so with every American Samoa bond left out the
  // lines that cite it (NYS.ownOtherStateBondInterest, CAL.ownOtherStateBondInterest) aren't listed: the note says it.
  const rules2025 = rulesFor("us", 2025)!;
  const cited = (year: RuleSet, input: EngineInput, code: string, own: string) => {
    const evaluation = new Evaluation(year, { ...input, year: year.year });
    const state = year.states.find((each) => each.code === code)!;
    return {
      own: evaluation.line("p1", own).value?.toString(),
      cites: stateNotes(state, (id) => evaluation.line("p1", id).value).some((note) => /48 USC [^)]*\b1670\(b\)/.test(note)),
    };
  };

  it("with the American Samoa bond left out whole, in 2026 and 2025", () => {
    // Puerto Rico's and an American Samoa bond issued in 2015, all of the tax-exempt interest: line 20 adds nothing.
    for (const year of [rules, rules2025]) {
      expect(cited(year, golden("ny-american-samoa-bond-interest"), "NY", "NYS.ownOtherStateBondInterest")).toEqual({ own: "0", cites: true });
      // All $3,000 of the case's tax-exempt interest answered as untaxed (its Illinois bond's too): Schedule CA adds nothing.
      const californian = golden("ca-american-samoa-bond-interest");
      californian.answers.p1!.caBondInterest = "3000";
      expect(cited(year, californian, "CA", "CAL.ownOtherStateBondInterest")).toEqual({ own: "0", cites: true });
    }
  });
});

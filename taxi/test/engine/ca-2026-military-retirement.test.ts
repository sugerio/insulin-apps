import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// California 2026 excludes up to $20,000 of uniformed services retired pay and of Survivor Benefit Plan annuities
// (Schedule CA (540), line 5, column B; R&TC 17132.9 and 17132.10), at or under a federal AGI of $125,000 ($250,000
// jointly), and railroad retirement (Figures SUG-9209 §1). A Form 1099-R says which in box CA5B, a choice the person makes
// on the slip's page (rules/us/2026/retirement.yaml); the golden cases (test/golden/us-2026/ca-military-*.json,
// ca-railroad-retirement-refused.json) work the main ones out. These check what they leave out: the refusals of a former
// spouse's share and of a spouse's Form RRB-1099-R, an empty box, the AGI limits themselves, and where the choice is asked.

const rules = rulesFor("us", 2026)!;

interface Golden {
  input: EngineInput;
  expected: Record<string, Record<string, string | null>>;
}
const golden = (name: string): Golden => JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2026/${name}.json`), "utf8")) as Golden;

/** A golden case's input with some slips' boxes changed (undefined removes a box), and its people's states. */
function changed(name: string, boxes: Record<string, Record<string, string | undefined>>, province?: string): EngineInput {
  const input = golden(name).input;
  return {
    ...input,
    people: input.people.map((person) => ({ ...person, province: province ?? person.province })),
    slips: input.slips.map((slip) => {
      const next = Object.entries({ ...slip.boxes, ...boxes[slip.id] }).filter((entry): entry is [string, string] => entry[1] !== undefined);
      return { ...slip, boxes: Object.fromEntries(next) };
    }),
  };
}

const lines = (input: EngineInput, personId: string, ids: string[]) => {
  const evaluation = new Evaluation(rules, input);
  return Object.fromEntries(ids.map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null]));
};
const refused = (input: EngineInput) => new Evaluation(rules, input).result().people.map((person) => [person.personId, person.unhandled]);
const asked = (input: EngineInput) => new Evaluation(rules, input).result().people.map((person) => [person.personId, person.askedBoxes.includes("R.CA5B")]);

const RRB =
  "A Form RRB-1099-R (railroad retirement from the Railroad Retirement Board) isn't worked out by this app: its taxable part is figured with the Simplified Method or the General Rule (IRS Publication 575), and California doesn't tax it (Schedule CA (540), line 5, column B)";
const FSHARE =
  "California's exclusion of military retired pay (Schedule CA (540), line 5, column B) doesn't say whether it covers a former spouse's share paid under a court order, so this app doesn't work it out";

describe("California 2026's exclusion of military retired pay and Survivor Benefit Plan annuities", () => {
  it("asks what each 1099-R pays in F1's words, as the tax check corrected them (SUG-11410, M1): its five choices and its help", () => {
    const type = rules.slips.get("R")!;
    expect(type.boxes.CA5B).toBe("What this 1099-R pays (California)");
    expect(type.asked.CA5B?.shownWith).toBe("2A");
    expect(type.asked.CA5B?.choices).toEqual({
      USRP: "Retired pay for my service in the uniformed services",
      SBP: "A Survivor Benefit Plan annuity (uniformed services)",
      FSHARE: "My share, as a former spouse, of a service member's retired pay",
      RRB: "Railroad retirement (Form RRB-1099-R)",
      NONE: "None of these",
    });
    expect(type.asked.CA5B?.help).toBe(
      "California doesn't tax up to $20,000 of retired pay for service in the uniformed services, and up to $20,000 of Survivor Benefit Plan annuities, when your federal AGI is $125,000 or less ($250,000 filing jointly or as a qualifying surviving spouse). On a joint return, the $20,000 of each type is for the two of you together. California doesn't tax railroad retirement at all. The uniformed services are the Armed Forces (the Coast Guard too), the Army and Air National Guard on active duty for training, inactive duty training or full-time National Guard duty, and the commissioned corps of the Public Health Service and of NOAA; a Survivor Benefit Plan annuity for service in any of them counts, a former spouse's included. Retired pay and Survivor Benefit Plan annuities come from DFAS or, for the Coast Guard, the Public Health Service and NOAA, from the Coast Guard's Pay and Personnel Center: retired pay is for your own service, and a Survivor Benefit Plan annuity is paid after the member's death. A Form RRB-1099-R comes from the Railroad Retirement Board. A Retired Serviceman's Family Protection Plan annuity isn't a Survivor Benefit Plan annuity: choose None of these.",
    );
    // A plan's 1099-R only: not an IRA's, which line 5 doesn't take; and 2025 keeps the gap (2026 first, 2026-12-23).
    expect("CA5B" in rules.slips.get("RIRA")!.boxes).toBe(false);
    expect("CA5B" in rulesFor("us", 2025)!.slips.get("R")!.boxes).toBe(false);
  });

  it("subtracts nothing for a 1099-R left empty or marked none of them, as Taxi did before (owes $545)", () => {
    const ids = ["SCA.5B", "F540.14", "F540.17", "F540.19", "F540.31", "F540.111", "F540.115"];
    const before = { "SCA.5B": "0", "F540.14": "0", "F540.17": "76000", "F540.19": "70100", "F540.31": "2903", "F540.111": "545", "F540.115": "0" };
    expect(lines(changed("ca-military-retirement", { "p1-r-0": { CA5B: undefined } }), "p1", ids)).toEqual(before);
    expect(lines(changed("ca-military-retirement", { "p1-r-0": { CA5B: "NONE" } }), "p1", ids)).toEqual(before);
  });

  it("excludes it at a federal AGI of $125,000, or $250,000 filing jointly, and not a dollar over", () => {
    const single = (wages: string) => changed("ca-military-retirement", { "p1-w2-0": { 1: wages, 5: wages, 16: wages } });
    expect(lines(single("89000"), "p1", ["F540.13", "SCA.5B"])).toEqual({ "F540.13": "125000", "SCA.5B": "20000" });
    expect(lines(single("89001"), "p1", ["F540.13", "SCA.5B"])).toEqual({ "F540.13": "125001", "SCA.5B": "0" });
    const joint = (wages: string) => changed("ca-military-retirees-joint", { "p2-w2-0": { 1: wages, 5: wages, 16: wages } });
    expect(lines(joint("192000"), "p1", ["F540.13", "SCA.5B"])).toEqual({ "F540.13": "250000", "SCA.5B": "20000" });
    expect(lines(joint("192001"), "p1", ["F540.13", "SCA.5B"])).toEqual({ "F540.13": "250001", "SCA.5B": "0" });
  });

  it("refuses a former spouse's share at or under the AGI limit, and works the return out over it, where nothing is excluded", () => {
    const share = changed("ca-military-retirement", { "p1-r-0": { CA5B: "FSHARE" } });
    expect(refused(share)).toEqual([["p1", [FSHARE]]]);
    expect(lines(share, "p1", ["SCA.5B", "F540.17", "F540.64", "F540.115", "F540.111"])).toEqual({ "SCA.5B": "0", "F540.17": "76000", "F540.64": null, "F540.115": null, "F540.111": null });

    const over = changed("ca-military-retirement-agi-over-limit", { "p1-r-0": { CA5B: "FSHARE" } });
    expect(refused(over)).toEqual([["p1", []]]);
    const expected = golden("ca-military-retirement-agi-over-limit").expected.p1!;
    expect(lines(over, "p1", Object.keys(expected))).toEqual(expected);
  });

  it("refuses a spouse's Form RRB-1099-R or former spouse's share on a joint return, whatever the AGI, on the California return", () => {
    expect(refused(changed("ca-military-retirees-joint", { "p2-r-0": { CA5B: "RRB" } }))).toEqual([["p1", [RRB]], ["p2", []]]);
    expect(refused(changed("ca-military-retirees-joint", { "p2-r-0": { CA5B: "FSHARE" } }))).toEqual([["p1", [FSHARE]], ["p2", []]]);
    // Railroad retirement has no AGI test: refused over the limit too.
    expect(refused(changed("ca-military-retirement-agi-over-limit", { "p1-r-0": { CA5B: "RRB" } }))).toEqual([["p1", [RRB]]]);
    // Nor any about its box 2a: a Form RRB-1099-R marked as one, then given $0 there (its page still shows the choice made),
    // isn't worked out either, as its taxable part is the Simplified Method's. A former spouse's share with $0 changes
    // nothing: none of it would be excluded.
    expect(refused(changed("ca-railroad-retirement-refused", { "p1-r-0": { "2A": "0" } }))).toEqual([["p1", [RRB]]]);
    // Nor whether it has a box 1: a slip with only box 2a is found through box 2a (PR #174's e2e, E17), a spouse's too.
    expect(refused(changed("ca-railroad-retirement-refused", { "p1-r-0": { 1: undefined } }))).toEqual([["p1", [RRB]]]);
    expect(refused(changed("ca-military-retirees-joint", { "p2-r-0": { 1: undefined, CA5B: "RRB" } }))).toEqual([["p1", [RRB]], ["p2", []]]);
    expect(refused(changed("ca-military-retirement", { "p1-r-0": { "2A": "0", CA5B: "FSHARE" } }))).toEqual([["p1", []]]);
  });

  it("takes a qualifying surviving spouse's limit as a joint return's, $250,000", () => {
    const qss = golden("qualifying-surviving-spouse").input;
    const california: EngineInput = {
      ...qss,
      people: qss.people.map((person) => ({ ...person, province: "CA" })),
      answers: { p1: { ...qss.answers.p1, hasPension: true, indirectRollover: false, earlyException: false, livedInStateAllYear: true, caFullYearCoverage: true, caPaidRent: false, caUseTax: "0", caEstimatedPayments: "0" } },
      slips: [
        { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Harbor Inc", boxes: { 1: "120000", 2: "15000", 4: "7440", 5: "120000", 6: "1740", 15: "CA", 16: "120000" } },
        { id: "p1-r-0", person: "p1", type: "R", issuer: "Defense Finance and Accounting Service", boxes: { 1: "30000", "2A": "30000", "7A": "7", CA5B: "USRP" } },
      ],
    };
    expect(lines(california, "p1", ["US.qss", "F540.13", "CAL.militaryAgiLimit", "SCA.5B"])).toEqual({ "US.qss": "1", "F540.13": "150000", "CAL.militaryAgiLimit": "250000", "SCA.5B": "20000" });
    expect(refused(california)).toEqual([["p1", []]]);
  });

  it("rounds each type's total to the dollar, half up, before the $20,000 cap", () => {
    const pay = (amount: string) => changed("ca-military-retirement", { "p1-r-0": { 1: amount, "2A": amount } });
    expect(lines(pay("12000.49"), "p1", ["SCA.5B"])).toEqual({ "SCA.5B": "12000" });
    expect(lines(pay("12000.50"), "p1", ["SCA.5B"])).toEqual({ "SCA.5B": "12001" });
    expect(lines(pay("19999.50"), "p1", ["SCA.5B"])).toEqual({ "SCA.5B": "20000" });
  });

  it("asks it of each 1099-R on a California return, a spouse's on a joint return too, whatever the AGI, and nowhere else", () => {
    expect(asked(golden("ca-military-retirement").input)).toEqual([["p1", true]]);
    expect(asked(golden("ca-military-retirees-joint").input)).toEqual([["p1", true], ["p2", true]]);
    expect(asked(golden("ca-military-retirement-agi-over-limit").input)).toEqual([["p1", true]]);
    // With no 1099-R yet, so a new one's page asks it.
    const noSlip = golden("ca-military-retirement").input;
    expect(asked({ ...noSlip, slips: noSlip.slips.filter((slip) => slip.type !== "R") })).toEqual([["p1", true]]);
    // A New York return doesn't read it, and the federal return doesn't either.
    expect(asked(changed("ca-military-retirement", { "p1-r-0": { CA5B: undefined, 15: "NY", 14: undefined }, "p1-w2-0": { 15: "NY", 17: undefined } }, "NY"))).toEqual([["p1", false]]);
    expect(asked(changed("ca-military-retirement", { "p1-r-0": { CA5B: undefined, 15: undefined, 14: undefined }, "p1-w2-0": { 15: undefined, 16: undefined, 17: undefined } }, "FL"))).toEqual([["p1", false]]);
  });
});

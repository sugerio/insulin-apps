import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// New York City and Yonkers residents without a home there, separate returns' household credits, Build America Bond
// interest and the Charitable Gifts Trust Fund (SUG-9143, Fix C of incident SUG-9136; Figures SUG-9138 §C4 to §C7). Each
// new answer is asked only where it changes the return (Chengjun Yuan's conditions on SUG-9138's Q4). The cases are
// us-2026's golden cases, changed here; people and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) =>
  goldenInput(`us-2026/${name}`);
const answered = (input: EngineInput, person: string, answers: Record<string, string | boolean | undefined>): EngineInput => {
  const theirs = { ...input.answers[person], ...answers };
  for (const [id, given] of Object.entries(answers)) if (given === undefined) delete theirs[id];
  return { ...input, answers: { ...input.answers, [person]: theirs as Record<string, string | boolean> } };
};
const CITY = ["nycLivingQuarters", "nycDays", "nycAbode", "yonkersLivingQuarters", "yonkersDays", "yonkersAbode"];
const result = (input: EngineInput, person = "p1", ruleSet = rules) => new Evaluation(ruleSet, input).result().people.find((each) => each.personId === person)!;
const askedOf = (input: EngineInput, among: string[], person = "p1") => result(input, person).questions.filter((id) => among.includes(id)).sort();
const refusedOf = (input: EngineInput, person = "p1") => result(input, person).unhandled;
const line = (input: EngineInput, id: string, person = "p1", ruleSet = rules) => new Evaluation(ruleSet, input).line(person, id).value?.toString();
const moved = (input: EngineInput, province: string): EngineInput => ({ ...input, people: input.people.map((person) => ({ ...person, province })) });

// Single, domiciled in Scarsdale, a Manhattan apartment all year and 200 days in the city: $84,000 of wages.
const statutory = golden("nyc-statutory-resident");
// The same, in Yonkers.
const yonkers = golden("yonkers-statutory-resident");
// Married filing jointly, both domiciled outside the two cities.
const joint = answered(answered(golden("ny-itemize-joint"), "p1", { nycLivingQuarters: false, yonkersLivingQuarters: false }), "p2", {
  nycLivingQuarters: false,
  yonkersLivingQuarters: false,
});
// Married filing separately, the spouse's return not here, $35,000 of her own AGI.
const separate = golden("ny-separate-household-negative-spouse-agi");
// Single, outside the two cities, $27,500 of wages and $1,000 of Build America Bond interest.
const bond = golden("ny-household-build-america-bond");
// New York City, itemizing, $150 of a $1,000 gift to the Fund among her $5,150 of cash gifts.
const fund = golden("nyc-gifts-trust-fund-refused");
const BOTH_CITIES = "You may be a resident of both New York City and Yonkers for 2026: this app doesn't work out both cities' taxes on one return";
const DIFFERENT_PLACES =
  "You and your spouse lived in different places in New York: the New York City or Yonkers tax of one spouse is then worked out on a separate sheet, which this app doesn't do";
const FUND_REFUSED =
  "A gift to the New York Charitable Gifts Trust Fund that you deduct on Form IT-196 is added back for the New York City tax (Form IT-201, line 47 worksheet), which this app doesn't work out";

describe("New York City and Yonkers residents whose home was elsewhere", () => {
  it("ask each city's questions only where they apply", () => {
    // Home elsewhere: both cities' living quarters; the days once there were some, the abode once there were 184 days.
    expect(askedOf(statutory, CITY)).toEqual(["nycAbode", "nycDays", "nycLivingQuarters", "yonkersLivingQuarters"]);
    expect(askedOf(answered(statutory, "p1", { nycLivingQuarters: false, nycDays: undefined, nycAbode: undefined }), CITY)).toEqual([
      "nycLivingQuarters",
      "yonkersLivingQuarters",
    ]);
    expect(askedOf(answered(statutory, "p1", { nycDays: "183", nycAbode: undefined }), CITY)).toEqual(["nycDays", "nycLivingQuarters", "yonkersLivingQuarters"]);
    expect(askedOf(answered(statutory, "p1", { nycDays: "184", nycAbode: undefined }), CITY)).toEqual(["nycAbode", "nycDays", "nycLivingQuarters", "yonkersLivingQuarters"]);
    // A New York City domiciliary is asked nothing about the city, only about Yonkers (for the refusal of both); a Yonkers
    // domiciliary the reverse.
    const city = answered(statutory, "p1", { nyLocality: "nyc", nycLivingQuarters: undefined, nycDays: undefined, nycAbode: undefined });
    expect(askedOf(city, CITY)).toEqual(["yonkersLivingQuarters"]);
    const ofYonkers = answered(yonkers, "p1", { nyLocality: "yonkers", yonkersLivingQuarters: undefined, yonkersDays: undefined, yonkersAbode: undefined });
    expect(askedOf(ofYonkers, CITY)).toEqual(["nycLivingQuarters"]);
    // Part of the year in either city is refused already: nothing is asked.
    expect(askedOf(answered(statutory, "p1", { nyLocality: "partYear" }), CITY)).toEqual([]);
    // Another state's resident gets no New York return.
    expect(askedOf(moved(statutory, "NJ"), CITY)).toEqual([]);
  });

  it("make a resident of the city from 184 days and a permanent place of abode there", () => {
    expect([line(statutory, "NYS.nyc"), line(statutory, "IT201.47"), line(statutory, "IT201.47a")]).toEqual(["1", "76000", "2821"]);
    expect(line(answered(statutory, "p1", { nycDays: "184" }), "NYS.nyc")).toBe("1");
    expect(line(answered(statutory, "p1", { nycDays: "183", nycAbode: undefined }), "NYS.nyc")).toBe("0");
    expect(line(answered(statutory, "p1", { nycAbode: false }), "NYS.nyc")).toBe("0");
    expect([line(yonkers, "NYS.yonkers"), line(yonkers, "IT201.55")]).toEqual(["1", "660"]);
    expect(refusedOf(statutory)).toEqual([]);
    // The rule is 2025's too: 2026 extends it.
    const rules2025 = rulesFor("us", 2025)!;
    const of2025 = { ...answered(statutory, "p1", { livedInStateAllYear: undefined, livedInNewYorkAllYear: true }), year: 2025 };
    expect(line(of2025, "NYS.nyc", "p1", rules2025)).toBe("1");
  });

  it("tell someone in active military service to answer No about the abode, as the statutory test leaves them out", () => {
    for (const ruleSet of [rules, rulesFor("us", 2025)!]) {
      expect(ruleSet.questions.get("nycAbode")!.help).toContain(
        "If you were in active service in the U.S. armed forces, these days and this home don't make you a New York City resident (Form IT-201 instructions, Resident): answer No then. Military spouses have special rules too.",
      );
      expect(ruleSet.questions.get("yonkersAbode")!.help).toContain(
        "If you were in active service in the U.S. armed forces, these days and this home don't make you a Yonkers resident (Form IT-201 instructions, Resident): answer No then. Military spouses have special rules too.",
      );
    }
  });

  it("refuse a resident of both cities", () => {
    // A Yonkers domiciliary who is a New York City resident too, and the reverse.
    const ofYonkers = answered(yonkers, "p1", { nyLocality: "yonkers", nycLivingQuarters: true, nycDays: "200", nycAbode: true, yonkersLivingQuarters: undefined });
    expect(refusedOf(ofYonkers)).toContain(BOTH_CITIES);
    const ofCity = answered(statutory, "p1", { nyLocality: "nyc", yonkersLivingQuarters: true, yonkersDays: "200", yonkersAbode: true });
    expect(refusedOf(ofCity)).toContain(BOTH_CITIES);
    // Home elsewhere, a resident of both by the days (any part of a day counts, in each city).
    const both = answered(statutory, "p1", { yonkersLivingQuarters: true, yonkersDays: "190", yonkersAbode: true });
    expect(refusedOf(both)).toContain(BOTH_CITIES);
    // A Yonkers domiciliary who isn't a New York City resident: no refusal.
    expect(refusedOf(answered(ofYonkers, "p1", { nycAbode: false }))).toEqual([]);
    // On a joint return, the spouse's too: both domiciled in the city, the spouse a Yonkers resident as well, is asked it.
    const city = answered(answered(joint, "p1", { nyLocality: "nyc", nycLivingQuarters: undefined }), "p2", { nyLocality: "nyc", nycLivingQuarters: undefined });
    expect(refusedOf(city)).toEqual([]);
    expect(askedOf(city, CITY, "p2")).toEqual(["yonkersLivingQuarters"]);
    expect(refusedOf(answered(city, "p2", { yonkersLivingQuarters: true, yonkersDays: "200", yonkersAbode: true }))).toEqual([
      "Your spouse may be a resident of both New York City and Yonkers for 2026: this app doesn't work out both cities' taxes on one return",
    ]);
  });

  it("refuse a joint return whose spouses were residents of different places, and take one where both were", () => {
    expect(refusedOf(joint)).toEqual([]);
    const one = answered(joint, "p1", { nycLivingQuarters: true, nycDays: "200", nycAbode: true });
    expect(refusedOf(one)).toContain(DIFFERENT_PLACES);
    // Both residents of the city, one domiciled there and the other not: one return with the city's tax.
    const both = answered(one, "p2", { nyLocality: "nyc", nycLivingQuarters: undefined, yonkersLivingQuarters: false });
    expect(refusedOf(both)).toEqual([]);
    expect(line(both, "NYS.nyc")).toBe("1");
    // A spouse who moved during the year is refused as before.
    expect(refusedOf(answered(joint, "p2", { nyLocality: "partYear" }))).toContain(DIFFERENT_PLACES);
  });

  it("name Form IT-201 to someone whose home is in another state, beside New York's nonresident return", () => {
    const why = (input: EngineInput) => formsToAdd(rules, new Evaluation(rules, input), "p1").find((each) => each.form === "New York's nonresident return")?.why;
    // A house in Connecticut and a New York W-2: Taxi prepares New York's nonresident Form IT-203 (SUG-12313), which asks
    // the statutory residency test itself (item H, then the abode and the days) and refuses a statutory resident, naming
    // Form IT-201, so no note says it (test/engine/new-york-nonresident.test.ts).
    const fromConnecticut = moved(statutory, "CT");
    expect(why(fromConnecticut)).toBeUndefined();
    const met = answered(fromConnecticut, "p1", { nyLivingQuarters: true, nyAbodeSubstantiallyAllYear: true, ny184Days: true });
    expect(refusedOf(met).join(" ")).toContain("New York taxes you as a resident for all of 2026 (a statutory resident), on Form IT-201 rather than Form IT-203");
    // A New York W-2 whose box 16 is 0 leaves no New York return Taxi prepares: New York's nonresident return is named, and
    // the note says it.
    const noWages = { ...fromConnecticut, slips: fromConnecticut.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "16": "0" } } : slip)) };
    expect(why(noWages)).toContain(
      "If you kept a permanent place of abode in New York State for substantially all of 2026 and spent 184 days or more there, you may be a New York resident for 2026 (a statutory resident) unless you were in active military service. New York then taxes you on Form IT-201, not its nonresident return, though your home is in another state. Taxi prepares Form IT-201 only for someone whose home is in New York",
    );
    // Another state's nonresident return doesn't say it (Pennsylvania's, which Taxi doesn't prepare: New Jersey's it does,
    // SUG-12316).
    const fromPennsylvania = structuredClone(fromConnecticut);
    for (const slip of fromPennsylvania.slips) if (slip.type === "W2") slip.boxes["15"] = "PA";
    const pennsylvania = formsToAdd(rules, new Evaluation(rules, fromPennsylvania), "p1").find((each) => each.form === "Pennsylvania's nonresident return");
    expect(pennsylvania?.why).toMatch(/^because a W-2 shows wages reported to Pennsylvania/);
    expect(pennsylvania!.why).not.toContain("statutory resident");
  });
});

describe("New York's household credits on a separate return", () => {
  it("take both returns' federal AGI whatever its sign, and ask the spouse's whatever the person's own", () => {
    expect([line(separate, "NYS.separateAgi"), line(separate, "IT201.40")]).toEqual(["25000", "30"]);
    // Own AGI $35,000 is over table 3 alone: the spouse's AGI is asked anyway, as a loss can bring the total into it.
    expect(askedOf(separate, ["spouseNyFederalAgi", "spouseNyDependents"])).toEqual(["spouseNyDependents", "spouseNyFederalAgi"]);
    expect(line(answered(separate, "p1", { spouseNyFederalAgi: "0" }), "IT201.40")).toBe("0");
    // A total below 0 is table 3's first row, as a total of 0 is (Note 2: "could be 0 or a negative amount").
    const zero = line(answered(separate, "p1", { spouseNyFederalAgi: "-35000" }), "IT201.40");
    expect(Number(zero)).toBeGreaterThan(30);
    expect(line(answered(separate, "p1", { spouseNyFederalAgi: "-40000" }), "IT201.40")).toBe(zero);
  });

  it("ask the spouse's dependents only once the two returns' total is in a table", () => {
    // $35,000 of her own and the spouse's $100,000: over every table, so the count of people can't change a credit.
    const over = answered(separate, "p1", { spouseNyFederalAgi: "100000", spouseNyDependents: undefined });
    expect(askedOf(over, ["spouseNyFederalAgi", "spouseNyDependents"])).toEqual(["spouseNyFederalAgi"]);
    expect(line(over, "IT201.40")).toBe("0");
    // In New York City too, for line 48.
    const city = answered(golden("nyc-separate-household-negative-spouse-agi"), "p1", { spouseNyFederalAgi: "100000", spouseNyDependents: undefined });
    expect(askedOf(city, ["spouseNyFederalAgi", "spouseNyDependents"])).toEqual(["spouseNyFederalAgi"]);
    expect([line(city, "IT201.40"), line(city, "IT201.48")]).toEqual(["0", "0"]);
  });

  it("add the spouse's AGI in whole dollars, as line 19 is", () => {
    // -$9,999.60 is -$10,000 on the spouse's return: the total is $25,000, table 3's row up to $25,000.
    expect(line(answered(separate, "p1", { spouseNyFederalAgi: "-9999.60" }), "IT201.40")).toBe(line(separate, "IT201.40"));
  });
});

describe("Build America Bond interest", () => {
  const BAB = ["nyBuildAmericaBondInterest"];
  it("is asked only where it can change a credit", () => {
    expect(askedOf(bond, BAB)).toEqual(BAB);
    // Federal AGI less the interest over $32,000: no household credit, nor New York City's care credit, either way.
    const high = structuredClone(bond);
    for (const box of ["1", "16"]) high.slips.find((slip) => slip.type === "W2")!.boxes[box] = "33000";
    expect(Number(line(high, "IT201.19")) - 1000).toBeGreaterThan(32000);
    expect(askedOf(high, BAB)).toEqual([]);
    // No interest in box 1 of a 1099-INT: nothing to ask.
    const none = structuredClone(bond);
    none.slips = none.slips.filter((slip) => slip.type !== "INT");
    expect(askedOf(none, BAB)).toEqual([]);
    // Single, federal AGI less all the interest over table 1's last paying row ($28,000): no credit either way.
    const overTable1 = structuredClone(bond);
    for (const box of ["1", "16"]) overTable1.slips.find((slip) => slip.type === "W2")!.boxes[box] = "29500";
    expect(line(overTable1, "IT201.19")).toBe("30500");
    expect(askedOf(overTable1, BAB)).toEqual([]);
    // Nor within one row of the table: $21,000 to $22,000 is $40 whatever the interest is, in New York City too, where
    // table 4 pays nothing over $12,500 and the care credit's decimal is 0.75 up to $25,000.
    const oneRow = structuredClone(bond);
    for (const box of ["1", "16"]) oneRow.slips.find((slip) => slip.type === "W2")!.boxes[box] = "21000";
    expect(askedOf(oneRow, BAB)).toEqual([]);
    const cityRow = answered(oneRow, "p1", { nyLocality: "nyc", nycLivingQuarters: undefined, yonkersLivingQuarters: false });
    expect(line(cityRow, "NYS.nyc")).toBe("1");
    expect(askedOf(cityRow, BAB)).toEqual([]);
    // New York City, head of household with care paid for a child of 2: federal AGI less all the interest from $26,500 to
    // $25,500 is one row of tables 2 and 5 but crosses rows of the care credit's decimal, so it is asked only with care
    // paid; from $22,000 to $21,000 it is one row of every table and of the decimal, so it isn't.
    const care = (agi: number, paid = true) => {
      const input = answered(golden("nyc-care-build-america-bond"), "p1", { paidForCare: paid });
      for (const box of ["1", "5", "16", "18"]) input.slips.find((slip) => slip.type === "W2")!.boxes[box] = String(agi - 1000);
      return input;
    };
    expect(askedOf(care(30320), BAB)).toEqual(BAB);
    expect(askedOf(care(26500), BAB)).toEqual(BAB);
    expect(askedOf(care(26500, false), BAB)).toEqual([]);
    expect(askedOf(care(22000), BAB)).toEqual([]);
    // Nor for the care credit once the child is 9: the city's credit counts only children under 4.
    const older = care(26500);
    older.family.dependants[0]!.birthDate = "2017-02-02";
    expect(askedOf(older, BAB)).toEqual([]);
    // Nor of a separate filer who didn't live apart from the spouse, who gets no care credit (IT-216, line 14 is 0); living
    // apart, the credit can change, so it is.
    const separately = (apart: boolean): EngineInput => {
      const input = care(30320);
      input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
      Object.assign(input.answers.p1!, { spouseNyFederalAgi: "0", spouseNyDependents: "0", livedApartLastSixMonths: apart, spouseItemizes: false });
      Object.assign(input.answers.p1!, { separateSpouseBoxes: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false });
      Object.assign(input.answers.p1!, { partnerNotMarried: false, spouseNonresidentAlien: false, legalSeparationApart: false, qualifiedOvertime: "0" });
      return input;
    };
    expect(line(separately(false), "IT216.14")).toBe("0");
    expect(askedOf(separately(false), BAB)).toEqual([]);
    expect(askedOf(separately(true), BAB)).toEqual(BAB);
    // Someone another can claim gets no household credit.
    const claimable = answered(bond, "p1", { canBeClaimed: true });
    expect(line(claimable, "US.claimable")).toBe("1");
    expect(askedOf(claimable, BAB)).toEqual([]);
  });

  it("is asked on a separate return where the two returns' total can pay a credit, of a spouse another can claim too", () => {
    const withInterest = (input: EngineInput, person: string): EngineInput => ({
      ...input,
      slips: [...input.slips, { id: `${person}-int`, person, type: "INT", issuer: "Example Muni Fund", boxes: { "1": "1000" } }],
    });
    // Her $36,000 and the spouse's -$10,000: within the tables. With $19,000 of wages and the spouse's $100,000, outside
    // New York City and with no care, no credit can pay whatever the interest is, though her own AGI less it is in them.
    const hers = answered(withInterest(separate, "p1"), "p1", { hasInterest: true });
    expect(askedOf(hers, BAB)).toEqual(BAB);
    const low = structuredClone(answered(hers, "p1", { spouseNyFederalAgi: "100000" }));
    for (const box of ["1", "16"]) low.slips.find((slip) => slip.type === "W2")!.boxes[box] = "19000";
    expect(line(low, "IT201.19")).toBe("20000");
    expect(askedOf(low, BAB)).toEqual([]);
    // Both returns here: the spouse, whom another can claim, has the interest. It still comes off the total her credits
    // read, so it is asked of him.
    const both = golden("nyc-separate-household-spouse-here-negative-agi");
    const his = answered(withInterest(both, "p2"), "p2", { hasInterest: true, canBeClaimed: true });
    expect(askedOf(his, BAB, "p2")).toEqual(BAB);
    const total = line(his, "NYS.separateAgi");
    expect(line(answered(his, "p2", { nyBuildAmericaBondInterest: "1000" }), "NYS.separateAgi")).toBe(String(Number(total) - 1000));
    // Both of them someone else can claim: neither return has a household credit, so it isn't asked.
    expect(askedOf(answered(his, "p1", { canBeClaimed: true }), BAB, "p2")).toEqual([]);
  });

  it("is asked of the spouse who has it on a joint return where the city's care credit can change", () => {
    // New York City, married filing jointly, $21,000 and $8,000 of wages and a child of 2 with $3,000 of day care, which
    // the person preparing says was paid; the spouse has $1,500 of interest in box 1. AGI $30,500 is over IT-216's
    // $30,000, $29,000 less the interest isn't: the spouse is asked, and it pays the city's credit.
    const input = golden("ny-nyc-joint-children");
    for (const box of ["1", "5", "16", "18"]) input.slips[0]!.boxes[box] = "21000";
    Object.assign(input.answers.p1!, { paidForCare: true, householdEmployer: false, priorYearCare: false, careBenefitsCarriedOver: "0", spouseNeedsCare: false });
    Object.assign(input.answers.p1!, { careDisabledMonths: "0", careStudentMonths: "0", yonkersLivingQuarters: false });
    Object.assign(input.answers.p2!, { paidForCare: false, spouseNeedsCare: false, careDisabledMonths: "0", careStudentMonths: "0", yonkersLivingQuarters: false });
    Object.assign(input.family.dependants[0]!.answers!, { careExpenses: "3000", cantCareForSelf: false, careDisabledMonths: "0" });
    Object.assign(input.family.dependants[1]!.answers!, { careExpenses: "0", cantCareForSelf: false, careDisabledMonths: "0" });
    input.slips.push({ id: "p2-int", person: "p2", type: "INT", issuer: "Example Water Authority", boxes: { "1": "1500" } });
    const withInterest = answered(input, "p2", { hasInterest: true });
    expect(line(withInterest, "IT201.19")).toBe("30500");
    expect(askedOf(withInterest, BAB, "p2")).toEqual(BAB);
    expect(line(answered(withInterest, "p2", { nyBuildAmericaBondInterest: "1500" }), "IT216.24")).toBe("253");
  });

  it("isn't asked where no credit on a New York return here can change: claimable or out-of-state spouses, cents, a household of one", () => {
    // Both returns here: she lives outside the city with $24,000 of wages and $1 of interest, he lives in the city, has
    // federal AGI -$1,500 and can be claimed by someone else. The $22,501 total less the $1 crosses table 6's $22,500
    // edge but stays in one row of table 3: only his line 48 could change, and someone who can be claimed has none.
    const both = golden("nyc-separate-household-spouse-here-negative-agi");
    for (const box of ["1", "16", "18"]) both.slips[0]!.boxes[box] = "24000";
    both.slips.push({ id: "p1-int", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "1" } });
    const apart = answered(answered(both, "p1", { hasInterest: true, nyLocality: "elsewhere", nycLivingQuarters: false }), "p2", { canBeClaimed: true });
    expect([line(apart, "NYS.nyc"), line(apart, "NYS.nyc", "p2"), line(apart, "US.claimable", "p2")]).toEqual(["0", "1", "1"]);
    expect([line(apart, "IT201.40"), line(apart, "IT201.48", "p2")]).toEqual(["30", "0"]);
    expect(askedOf(apart, BAB)).toEqual([]);
    // He can't be claimed: his line 48 can change, so she is asked.
    expect(askedOf(answered(apart, "p2", { canBeClaimed: false }), BAB)).toEqual(BAB);
    // He lives in New Jersey and she can be claimed: the $22,001 total less her $1 crosses table 3's $22,000 edge, but
    // only his line 40 would move, and he files no New York return here. She isn't asked; she is when no one can claim her.
    const away = structuredClone(apart);
    away.people[1]!.province = "NJ";
    for (const id of Object.keys(away.answers.p2!)) if (/^(ny|nyc|yonkers)/.test(id)) delete away.answers.p2![id];
    for (const box of ["1", "16", "18"]) away.slips[0]!.boxes[box] = "23500";
    const claimed = answered(answered(away, "p1", { canBeClaimed: true }), "p2", { canBeClaimed: false });
    expect([line(claimed, "NYS.files", "p2"), line(claimed, "US.claimable"), line(claimed, "IT201.40")]).toEqual(["0", "1", "0"]);
    expect(askedOf(claimed, BAB)).toEqual([]);
    expect(askedOf(answered(claimed, "p1", { canBeClaimed: false }), BAB)).toEqual(BAB);
    // Married filing jointly, outside the two cities, $28,500 of federal AGI: her $0.10 of interest rounds to 0, so no
    // answer of hers changes a credit, though his $1,000 can.
    const input = structuredClone(joint);
    input.slips = input.slips.filter((slip) => slip.type !== "F1098");
    for (const box of ["1", "5", "16"]) input.slips[0]!.boxes[box] = "27500";
    input.slips.push({ id: "p1-int", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "0.10" } });
    input.slips.push({ id: "p2-int", person: "p2", type: "INT", issuer: "Example Water Authority", boxes: { "1": "1000" } });
    const cents = answered(answered(input, "p1", { hasInterest: true }), "p2", { hasInterest: true });
    expect(line(cents, "IT201.19")).toBe("28500");
    expect(askedOf(cents, BAB, "p2")).toEqual(BAB);
    expect(askedOf(cents, BAB)).toEqual([]);
    // Head of household outside the two cities with no dependent on item H (the daughter released to the other parent):
    // a household of one, so the $20,001 less the $1 of interest crosses only the column for each more person ($15 to
    // $10), which counts no one. Line 40 is $60 either way.
    const released = golden("ny-care-disabled-child-released-to-other-parent");
    for (const box of ["1", "5", "16"]) released.slips[0]!.boxes[box] = "20000";
    released.slips.push({ id: "p1-int", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "1" } });
    const alone = answered(released, "p1", { hasInterest: true });
    expect([line(alone, "US.hoh"), line(alone, "NYS.householdSize"), line(alone, "IT201.19"), line(alone, "IT201.40")]).toEqual(["1", "1", "20001", "60"]);
    expect(askedOf(alone, BAB)).toEqual([]);
  });

  it("asks no New York question of a separate spouse who doesn't live in New York, whose interest the other return reads", () => {
    // Both returns here; the spouse lives in New Jersey and has $200 of interest in box 1.
    const input = golden("nyc-separate-household-spouse-here-negative-agi");
    input.people[1]!.province = "NJ";
    for (const id of Object.keys(input.answers.p2!)) if (/^(ny|nyc|yonkers)/.test(id)) delete input.answers.p2![id];
    input.slips.push({ id: "p2-int", person: "p2", type: "INT", issuer: "Example Bank", boxes: { "1": "200" } });
    const theirs = answered(input, "p2", { hasInterest: true });
    expect(askedOf(theirs, ["nyLocality", ...CITY], "p2")).toEqual([]);
    expect(line(theirs, "IT201.40")).toBe("35");
  });

  it("comes off federal AGI for the household credits", () => {
    expect([line(bond, "NYS.householdAgi"), line(bond, "IT201.40")]).toEqual(["27500", "20"]);
    expect(line(answered(bond, "p1", { nyBuildAmericaBondInterest: "0" }), "IT201.40")).toBe("0");
    // In whole dollars, as line 19 is: $499.60 is $500, so $28,000 is table 1's row up to $28,000.
    const cents = answered(bond, "p1", { nyBuildAmericaBondInterest: "499.60" });
    expect([line(cents, "NYS.householdAgi"), line(cents, "IT201.40")]).toEqual(["28000", "20"]);
  });

  it("refuses an amount more than the taxable interest it is part of", () => {
    expect(refusedOf(answered(bond, "p1", { nyBuildAmericaBondInterest: "1000.01" }))).toEqual([
      "Your Build America Bond interest is more than your taxable interest in box 1 of your Forms 1099-INT: it is a part of it. Check the amount on Income",
    ]);
    expect(refusedOf(bond)).toEqual([]);
    // The answer as given is compared, not its whole dollars: all of $999.60 of interest is taken.
    const cents = structuredClone(bond);
    cents.slips.find((slip) => slip.type === "INT")!.boxes["1"] = "999.60";
    expect(refusedOf(answered(cents, "p1", { nyBuildAmericaBondInterest: "999.60" }))).toEqual([]);
  });
});

describe("A gift to the New York Charitable Gifts Trust Fund", () => {
  const FUND = ["nyGiftsTrustFund"];
  const elsewhere = answered(fund, "p1", { nyLocality: "elsewhere", nycLivingQuarters: false, yonkersLivingQuarters: false });
  const notes = (input: EngineInput) => {
    const evaluation = new Evaluation(rules, input);
    return [...notesOf(rules, evaluation, "p1", "finish"), ...notesOf(rules, evaluation, "p1", "worksheet")];
  };

  it("is asked of a New York itemizer with cash gifts, in New York City or not", () => {
    expect(askedOf(fund, FUND)).toEqual(FUND);
    expect(askedOf(elsewhere, FUND)).toEqual(FUND);
    expect(askedOf(answered(fund, "p1", { itemCashGifts: "0" }), FUND)).toEqual([]);
    expect(askedOf(answered(fund, "p1", { hasItemized: false }), FUND)).toEqual([]);
    expect(askedOf(moved(fund, "NJ"), FUND)).toEqual([]);
  });

  it("refuses a New York City resident's return, in the city's words", () => {
    expect(refusedOf(fund)).toEqual([FUND_REFUSED]);
    expect(refusedOf(answered(fund, "p1", { nyGiftsTrustFund: "no" }))).toEqual([]);
  });

  it("leaves IT-196's line 16b to fill in by hand elsewhere, and changes no line", () => {
    expect(refusedOf(elsewhere)).toEqual([]);
    const note =
      "Still to do by hand: on Form IT-196, line 16b, your gifts to the New York Charitable Gifts Trust Fund (its Health Charitable Account or Elementary and Secondary Education Account) that are included on line 16a";
    // On Finish and on the worksheet.
    expect(notes(elsewhere).filter((each) => each === note)).toHaveLength(2);
    expect(notes(fund)).not.toContain(note);
    const no = answered(elsewhere, "p1", { nyGiftsTrustFund: "no" });
    expect(notes(no)).not.toContain(note);
    const lines = (input: EngineInput) => Object.fromEntries(["IT196.16", "IT196.19", "IT196.49", "IT201.34", "IT201.38", "IT201.39", "IT201.46", "IT201.62", "IT201.80"].map((id) => [id, line(input, id)]));
    expect(lines(elsewhere)).toEqual(lines(no));
    expect(lines(no)["IT201.38"]).not.toBeUndefined();
  });
});

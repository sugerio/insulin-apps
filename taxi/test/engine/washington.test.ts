import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Washington's 2026 capital gains excise tax return (rules/us/2026/washington.yaml; Figures: SUG-11032, built on
// SUG-12268): the order of its questions, where Taxi stops working it out, its edges, and the list of entries for My DOR.
// The golden cases (test/golden/us-2026/wa-return-*.json, wa-cgt-*.json) pin its lines to the cent.

const rules = rulesFor("us", 2026)!;
const GOLDEN = join(APP_ROOT, "test/golden/us-2026");
const golden = (name: string) => JSON.parse(readFileSync(join(GOLDEN, `${name}.json`), "utf8")) as { input: EngineInput; expected: Record<string, Record<string, string | null>> };
const CASES = readdirSync(GOLDEN).filter((file) => /^wa-(return|cgt)-.*\.json$/.test(file)).map((file) => file.slice(0, -".json".length));
const QUESTIONS = ["livedInStateAllYear", "waCarryover", "waCharity", "waOtherExemptions", "waOtherCredits"];
const line = (evaluation: Evaluation, id: string, personId = "p1") => evaluation.line(personId, id).value?.toString() ?? null;
const washingtonNotes = (input: EngineInput, personId: string, where: "finish" | "worksheet" = "finish") =>
  notesOf(rules, new Evaluation(rules, input), personId, where).filter((note) => note.includes("Washington"));
/** The Washington questions the returns ask that have no answer yet, as `p1.waCharity`. */
const unanswered = (input: EngineInput) =>
  new Evaluation(rules, input)
    .result()
    .people.flatMap((person) => person.missing.filter((each) => QUESTIONS.includes(each.question)).map((each) => `${person.personId}.${each.question}`));
/** The input with some of its Washington answers: those named, or none. */
function withAnswers(input: EngineInput, keep: readonly string[] = []): EngineInput {
  const answers = Object.fromEntries(
    Object.entries(input.answers).map(([personId, given]) => [
      personId,
      Object.fromEntries(Object.entries(given).filter(([id]) => !QUESTIONS.includes(id) || keep.includes(`${personId}.${id}`))),
    ]),
  );
  return { ...input, answers };
}
/** A copy of a case's input changed by `change`. */
function changed(name: string, change: (input: EngineInput) => void): EngineInput {
  const input = structuredClone(golden(name).input);
  change(input);
  return input;
}

// The order each case asks its Washington questions in (SUG-11032 §9, the golden file's waAsked; the wa-cgt cases' from
// the same rules): each question yours, then your spouse's, before the next; nothing after a stop.
const ASKED: Record<string, string[]> = {
  "wa-return-single-below": [],
  "wa-return-single-above": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-joint": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-separate-refused": [],
  "wa-return-tier": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-joint-tier": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-charity-cap": ["p1.livedInStateAllYear", "p1.waCharity", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-joint-charity": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity", "p2.waCharity", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-joint-charity-spouse-not-asked": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-charity-some-not-worked-out": ["p1.livedInStateAllYear", "p1.waCharity"],
  "wa-return-carryover-other": ["p1.livedInStateAllYear", "p1.waCarryover", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-carryover-washington": ["p1.livedInStateAllYear", "p1.waCarryover", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-carryover-washington-no-tax": ["p1.livedInStateAllYear", "p1.waCarryover"],
  "wa-return-carryover-mixed-not-worked-out": ["p1.livedInStateAllYear", "p1.waCarryover"],
  "wa-return-joint-carryover-mixed-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCarryover"],
  "wa-return-joint-spouse-elsewhere-not-worked-out": [],
  "wa-return-part-year-not-worked-out": ["p1.livedInStateAllYear"],
  "wa-return-joint-spouse-part-year-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear"],
  "wa-return-other-credits-not-worked-out": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-timber-reit-not-worked-out": ["p1.livedInStateAllYear", "p1.waOtherExemptions"],
  "wa-return-ira-not-counted": [],
  "wa-return-head-of-household": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-dependant-own-deduction": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-joint-self-part-year-not-worked-out": ["p1.livedInStateAllYear"],
  "wa-return-joint-spouse-carryover-mixed-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCarryover", "p2.waCarryover"],
  "wa-return-joint-charity-some-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity"],
  "wa-return-joint-spouse-charity-some-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity", "p2.waCharity"],
  "wa-return-joint-charity-spouse-cannot-reach-minimum": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-joint-exemptions-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions"],
  "wa-return-joint-spouse-exemptions-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions", "p2.waOtherExemptions"],
  "wa-return-joint-credits-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits"],
  "wa-return-joint-spouse-credits-not-worked-out": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-joint-charity-at-406000": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-return-joint-charity-at-minimum": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-cgt-single-above": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-cgt-single-at-deduction": [],
  "wa-cgt-single-below": [],
  "wa-cgt-florida-not-washington": [],
  "wa-cgt-joint-both-wa-loss": [],
  "wa-cgt-distributions-only": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-cgt-short-term-loss": ["p1.livedInStateAllYear", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-cgt-joint-above": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions", "p2.waOtherExemptions", "p1.waOtherCredits", "p2.waOtherCredits"],
  "wa-cgt-carryover-may-be-due": ["p1.livedInStateAllYear", "p1.waCarryover", "p1.waOtherExemptions", "p1.waOtherCredits"],
  "wa-cgt-joint-both-wa-carryover": ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCarryover"],
  "wa-cgt-joint-spouse-elsewhere": [],
  "wa-cgt-joint-spouse-elsewhere-loss": [],
};

describe("Washington's capital gains excise tax return (2026): its questions", () => {
  it("has the order of every Washington golden case", () => {
    expect(CASES.toSorted()).toEqual(Object.keys(ASKED).toSorted());
  });

  it.each(Object.entries(ASKED))("%s: replayed one answer at a time, asks exactly its questions in turn, and nothing after a stop", (name, order) => {
    const { input } = golden(name);
    const asked: string[] = [];
    for (let step = 0; step <= order.length; step++) {
      const next = unanswered(withAnswers(input, asked));
      if (next.length === 0) break;
      // One question at a time: yours before your spouse's, each question before the next.
      expect(next, `after ${asked.join(", ") || "no answer"}`).toHaveLength(1);
      asked.push(next[0]!);
    }
    expect(asked).toEqual(order);
    // The case holds exactly the answers asked, no more.
    const given = Object.entries(input.answers).flatMap(([personId, answers]) => Object.keys(answers).filter((id) => QUESTIONS.includes(id)).map((id) => `${personId}.${id}`));
    expect(given.toSorted()).toEqual(order.toSorted());
  });

  it("has no default for any of them, and no unsupported() in Washington's rules (only its own return stops)", () => {
    for (const id of QUESTIONS.slice(1)) expect(rules.questions.get(id)!.default, id).toBeUndefined();
    expect(readFileSync(join(APP_ROOT, "rules/us/2026/washington.yaml"), "utf8")).not.toMatch(/unsupported\(\s*"/);
  });

  it("doesn't tell someone who moved to Washington, or away, to file a part-year return Washington doesn't have", () => {
    // livedInStateAllYear (state-returns.yaml) is asked of a Washington resident too: its help says what is true of
    // every state, as Taxi then names the return to file (WACGTNOTWORKEDOUT, or the state's refusal).
    const help = rules.questions.get("livedInStateAllYear")!.help!.replace(/\s+/g, " ");
    expect(help).not.toContain("you file that state's part-year or nonresident return");
    expect(help).toContain("that state taxes only part of your income or gains, which Taxi doesn't work out: it says what to file instead");
  });
});

describe("Washington's capital gains excise tax return (2026): where Taxi doesn't work it out", () => {
  // Each code, yours and your spouse's (SUG-11032 §8.2, Taxi Lead's Q2): only the Washington return stops. The federal
  // return prints; no Washington amount, amount to pay or My DOR list shows; the note says why and keeps the filing
  // directions.
  const directions =
    "A Washington capital gains excise tax return is due if the tax, counted that way, is more than 0. If one is, file it online in the Washington Department of Revenue's My DOR (dor.wa.gov), with a copy of this federal return, and pay the tax by April 15, 2027, even if you get an extension to file. If you asked the Department of Revenue for an extension or made a payment, you file a return anyway. The tax is 7% of the first $1 million of your taxable Washington capital gains, and 9.9% of the part over $1 million";
  const why: Record<number, string> = {
    1: "One of you lived in another state on December 31. Your joint Washington return then counts each spouse's long-term gains from sales made while Washington was their home, which Taxi can't tell apart",
    3: "Taxi doesn't know how much of the long-term capital loss carried over to 2026 on this return is from sales made in 2022 or later while Washington was home, of assets Washington doesn't exempt. Washington adds the rest back (My DOR's Loss carryforward not allocated to WA)",
    4: "Washington deducts gifts to charity over $290,000 (up to $116,000) only for gifts to organizations principally directed or managed in Washington, and Taxi doesn't know how much of the gifts on this return went to them",
    5: "Washington doesn't tax some of the long-term gains on this return, or deducts them, in a way Taxi doesn't work out: a real estate investment trust's capital gain distributions from timber or timberland, the part of a gain on an interest in a privately held entity that comes from real estate it owns, the qualified family-owned small business deduction, or another exemption or deduction (My DOR's Total of exemptions, Qualified family-owned small business deduction and Other deductions)",
    6: "Washington gives a credit for income or excise tax paid to another state or country on the same long-term gains, and for Washington business and occupation (B&O) tax paid on the same sale (My DOR's Taxes paid to other jurisdictions and Credit for B&O tax paid): Taxi doesn't work these credits out",
  };
  const partYear = {
    you: "You didn't live in Washington all of 2026. Washington counts the long-term gains on stocks, funds and other investments only from sales made while Washington was your home, which Taxi can't tell apart from the others",
    spouse: "Your spouse didn't live in Washington all of 2026. Washington counts the long-term gains on stocks, funds and other investments only from sales made while Washington was the seller's home, which Taxi can't tell apart from the others",
  };
  const stops: [string, number, string][] = [
    ["wa-return-joint-spouse-elsewhere-not-worked-out", 1, why[1]!],
    ["wa-cgt-joint-spouse-elsewhere", 1, why[1]!],
    ["wa-cgt-joint-spouse-elsewhere-loss", 1, why[1]!],
    ["wa-return-part-year-not-worked-out", 2, partYear.you],
    ["wa-return-joint-self-part-year-not-worked-out", 2, partYear.you],
    ["wa-return-joint-spouse-part-year-not-worked-out", 2, partYear.spouse],
    ["wa-return-carryover-mixed-not-worked-out", 3, why[3]!],
    ["wa-return-joint-carryover-mixed-not-worked-out", 3, why[3]!],
    ["wa-return-joint-spouse-carryover-mixed-not-worked-out", 3, why[3]!],
    ["wa-return-charity-some-not-worked-out", 4, why[4]!],
    ["wa-return-joint-charity-some-not-worked-out", 4, why[4]!],
    ["wa-return-joint-spouse-charity-some-not-worked-out", 4, why[4]!],
    ["wa-return-timber-reit-not-worked-out", 5, why[5]!],
    ["wa-return-joint-exemptions-not-worked-out", 5, why[5]!],
    ["wa-return-joint-spouse-exemptions-not-worked-out", 5, why[5]!],
    ["wa-return-other-credits-not-worked-out", 6, why[6]!],
    ["wa-return-joint-credits-not-worked-out", 6, why[6]!],
    ["wa-return-joint-spouse-credits-not-worked-out", 6, why[6]!],
  ];

  it.each(stops)("%s: code %i prints the federal return, with no Washington amount or list, and the filing directions", (name, code, reason) => {
    const { input } = golden(name);
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "WA.notWorkedOut")).toBe(String(code));
    for (const id of ["WA.taxable", "WA.tax", "WA.tax7", "WA.tax29", "WA.required"]) expect(line(evaluation, id), id).toBe("0");
    // Nothing holds up the federal return: nothing refused, missing or estimated, every result line complete.
    for (const person of evaluation.result().people) {
      expect([...person.unhandled, ...person.missing.map((each) => each.question), ...person.estimates.map((each) => each.question)], person.personId).toEqual([]);
      expect(person.lines.filter((each) => each.status !== "complete").map((each) => each.id), person.personId).toEqual([]);
    }
    const note = `Washington capital gains excise tax: Taxi didn't work out your Washington capital gains excise tax return. ${reason}. ${directions}`;
    for (const where of ["finish", "worksheet"] as const) expect(washingtonNotes(input, "p1", where), where).toEqual([note]);
    // The law's own figures only: no amount Taxi worked out, and nothing to pay.
    expect(note.replace(/\$290,000|\$116,000|\$1 million/g, "")).not.toMatch(/\$/);
    // Your spouse's side of a joint return says nothing of Washington.
    if (input.people.length > 1) expect(washingtonNotes(input, "p2")).toEqual([]);
  });

  it("stops at each code for the reason the case names, and at no other", () => {
    const codes = new Map<string, string>();
    for (const name of CASES) codes.set(name, line(new Evaluation(rules, golden(name).input), "WA.notWorkedOut")!);
    expect([...codes].filter(([, code]) => code !== "0").map(([name]) => name).toSorted()).toEqual(stops.map(([name]) => name).toSorted());
  });

  it("keeps the federal refusal of a married person filing apart (Form 8958), and asks nothing about Washington", () => {
    const { input } = golden("wa-return-separate-refused");
    const evaluation = new Evaluation(rules, input);
    expect(line(evaluation, "WA.mayOwe")).toBe("0");
    expect(evaluation.result().people[0]!.unhandled.join(" ")).toMatch(/Form 8958/);
    expect(washingtonNotes(input, "p1")).toEqual([]);
  });

  it("keeps every other federal refusal for community property too (Form 8958): no Washington amount, no My DOR list, and nothing asked", () => {
    // A registered domestic partner (single), and partners in the Profile who weren't married to each other (joint):
    // the Docs say registered domestic partners are refused, as for the federal return.
    const refused = [
      changed("wa-return-single-above", (input) => {
        input.answers.p1!.registeredPartnerInCommunityState = true;
      }),
      changed("wa-return-joint", (input) => {
        input.answers.p1!.partnerNotMarried = true;
      }),
    ];
    for (const input of refused) {
      const evaluation = new Evaluation(rules, input);
      expect(evaluation.result().people[0]!.unhandled.join(" ")).toMatch(/Form 8958/);
      expect(line(evaluation, "WA.tax")).toBeNull();
      expect(washingtonNotes(input, "p1")).toEqual([]);
      expect(washingtonNotes(input, "p1", "worksheet")).toEqual([]);
      expect(unanswered(withAnswers(input))).toEqual([]);
    }
  });
});

describe("Washington's capital gains excise tax return (2026): its edges", () => {
  // Each pair sits on either side of one rule's edge, so the rule moved by a dollar, or > read as >=, fails here.
  const brokerSale = (proceeds: string) => (input: EngineInput) => {
    input.slips.find((slip) => slip.type === "B")!.boxes["1D"] = proceeds;
  };

  it("is possible only over $290,000 of long-term gains before the carryover, and asks nothing below", () => {
    // No carryover: line 15 alone (the golden cases' $290,000 and $290,001).
    expect(line(new Evaluation(rules, golden("wa-cgt-single-at-deduction").input), "WA.mayOwe")).toBe("0");
    expect(line(new Evaluation(rules, golden("wa-cgt-single-above").input), "WA.mayOwe")).toBe("1");
    // A $40,000 carryover: $290,000 before it (line 15 $250,000), then $290,001.
    const at = changed("wa-return-carryover-washington-no-tax", brokerSale("470000"));
    const over = changed("wa-return-carryover-washington-no-tax", brokerSale("470001"));
    expect([line(new Evaluation(rules, at), "WA.gainBeforeCarryover"), line(new Evaluation(rules, at), "WA.mayOwe")]).toEqual(["290000", "0"]);
    expect(unanswered(withAnswers(at))).toEqual([]);
    expect(washingtonNotes(at, "p1")[0]).toMatch(/^A Washington capital gains excise tax return is due only when/);
    expect([line(new Evaluation(rules, over), "WA.gainBeforeCarryover"), line(new Evaluation(rules, over), "WA.mayOwe")]).toEqual(["290001", "1"]);
    expect(unanswered(withAnswers(over))).toEqual(["p1.livedInStateAllYear"]);
  });

  it("is due from a taxable amount of $1, $0.07 of tax; at $0, no return is due and nothing more is asked", () => {
    // A $40,000 carryover from Washington sales: an adjusted capital gain of $290,000, then $290,001.
    const zero = changed("wa-return-carryover-washington-no-tax", brokerSale("510000"));
    const one = changed("wa-return-carryover-washington-no-tax", (input) => {
      brokerSale("510001")(input);
      Object.assign(input.answers.p1!, { waOtherExemptions: false, waOtherCredits: false });
    });
    const lines = (input: EngineInput) => ["WA.adjustedGain", "WA.taxable", "WA.tax", "WA.tax7", "WA.tax29", "WA.required"].map((id) => line(new Evaluation(rules, input), id));
    expect(lines(zero)).toEqual(["290000", "0", "0", "0", "0", "0"]);
    expect(unanswered(zero)).toEqual([]);
    expect(washingtonNotes(zero, "p1")).toEqual([
      "Washington capital gains excise tax: no Washington capital gains excise tax return is due. The long-term capital gains Washington counts, $290,000.00, aren't more than its 2026 standard deduction of $290,000. If you asked the Department of Revenue for an extension or made a payment, you file a return anyway",
    ]);
    expect(lines(one)).toEqual(["290001", "1", "0.07", "0.07", "0", "1"]);
    expect(unanswered(withAnswers(one, ["p1.livedInStateAllYear", "p1.waCarryover"]))).toEqual(["p1.waOtherExemptions"]);
  });

  it("adds 2.9% only over $1,000,000 of taxable gains, rounding the tax once", () => {
    // wa-return-tier's sale with a taxable amount of $1,000,000, then $1,000,001.
    const at = changed("wa-return-tier", brokerSale("1950000"));
    const over = changed("wa-return-tier", brokerSale("1950001"));
    const lines = (input: EngineInput) => ["WA.taxable", "WA.tax7", "WA.tax29", "WA.tax"].map((id) => line(new Evaluation(rules, input), id));
    expect(lines(at)).toEqual(["1000000", "70000", "0", "70000"]);
    // 7% of $1,000,001 is $70,000.07, and 2.9% of $1 is $0.029: $70,000.099, rounded once, $70,000.10.
    expect(lines(over)).toEqual(["1000001", "70000.07", "0.03", "70000.1"]);
  });

  it("asks your spouse about their gifts only while yours, all to Washington organizations, are under $406,000", () => {
    const asked = ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCharity"];
    const gifts = (amount: string) => changed("wa-return-joint-charity-at-406000", (input) => void (input.answers.p1!.itemCashGifts = amount));
    expect(unanswered(withAnswers(gifts("405999"), asked))).toEqual(["p2.waCharity"]);
    expect(unanswered(withAnswers(gifts("406000"), asked))).toEqual(["p1.waOtherExemptions"]);
    // Nor where all of theirs can't pass the $290,000 minimum with yours: $290,000 together, then $290,001.
    const theirs = (amount: string) => changed("wa-return-joint-charity-at-minimum", (input) => void (input.answers.p2!.itemCashGifts = amount));
    expect(unanswered(withAnswers(theirs("290000"), asked))).toEqual(["p1.waOtherExemptions"]);
    expect(unanswered(withAnswers(theirs("290001"), asked))).toEqual(["p2.waCharity"]);
  });

  it("has one deduction, one tier and one charitable cap for a couple", () => {
    const of = (name: string) => ["WA.adjustedGain", "WA.charity", "WA.taxable", "WA.tax29", "WA.tax"].map((id) => line(new Evaluation(rules, golden(name).input), id));
    // Each spouse's gain under $290,000: one deduction for the two.
    expect(of("wa-return-joint")).toEqual(["425000", "0", "135000", "0", "9450"]);
    // $900,000 each: one $1,000,000 tier.
    expect(of("wa-return-joint-tier")).toEqual(["1800000", "0", "1510000", "14790", "120490"]);
    // Gifts of $200,000 and $150,000: added, over one minimum.
    expect(of("wa-return-joint-charity")).toEqual(["800000", "60000", "450000", "0", "31500"]);
  });
});

describe("Washington's capital gains excise tax return (2026): the list for My DOR", () => {
  const LIST = "Washington capital gains excise tax in My DOR";
  // Each case's asset items as the figures give them (SUG-11032 §9, the golden file's myDor), added up by kind: Taxi
  // gives one item for each kind, as My DOR lets sales be grouped (DOR's FAQ).
  const ITEMS: Record<string, { sales?: string[]; distributions?: string; carryover?: string[] }> = {
  "wa-return-single-above": {sales: ["$612,500.00","$187,500.00","$425,000.00"],distributions: "$15,000.00"},
  "wa-return-joint": {sales: ["$680,000.00","$255,000.00","$425,000.00"]},
  "wa-return-tier": {sales: ["$2,150,001.00","$660,000.00","$1,490,001.00"]},
  "wa-return-joint-tier": {sales: ["$2,650,000.00","$850,000.00","$1,800,000.00"]},
  "wa-return-charity-cap": {sales: ["$1,250,000.00","$350,000.00","$900,000.00"]},
  "wa-return-joint-charity": {sales: ["$1,300,000.00","$500,000.00","$800,000.00"]},
  "wa-return-joint-charity-spouse-not-asked": {sales: ["$1,550,000.00","$550,000.00","$1,000,000.00"]},
  "wa-return-carryover-other": {sales: ["$480,000.00","$180,000.00","$300,000.00"]},
  "wa-return-carryover-washington": {sales: ["$600,000.00","$180,000.00","$420,000.00"],carryover: ["$50,000.00","-$50,000.00"]},
  "wa-return-head-of-household": {sales: ["$500,000.00","$150,000.00","$350,000.00"]},
  "wa-return-dependant-own-deduction": {sales: ["$520,000.00","$120,000.00","$400,000.00"]},
  "wa-return-joint-charity-spouse-cannot-reach-minimum": {sales: ["$1,100,000.00","$450,000.00","$650,000.00"]},
  "wa-return-joint-charity-at-406000": {sales: ["$1,200,000.00","$400,000.00","$800,000.00"]},
  "wa-return-joint-charity-at-minimum": {sales: ["$900,000.00","$400,000.00","$500,000.00"]},
  };

  it("lists My DOR's entries only where a return is due, Finish and the worksheet alike, from your side only", () => {
    const due = CASES.filter((name) => line(new Evaluation(rules, golden(name).input), "WA.required") === "1");
    expect(due.filter((name) => name.startsWith("wa-return-")).toSorted()).toEqual(Object.keys(ITEMS).toSorted());
    for (const name of CASES) {
      const { input } = golden(name);
      const listed = washingtonNotes(input, "p1").filter((note) => note.startsWith(LIST));
      expect(listed.length, name).toBe(due.includes(name) ? 6 : 0);
      expect(washingtonNotes(input, "p1", "worksheet"), name).toEqual(washingtonNotes(input, "p1"));
      if (input.people.length > 1) expect(washingtonNotes(input, "p2"), name).toEqual([]);
    }
  });

  it("gives each entry of a return due, page by page, in My DOR's words, and what My DOR calculates to check", () => {
    expect(washingtonNotes(golden("wa-return-single-above").input, "p1")).toEqual([
      "Washington capital gains excise tax: a Washington capital gains excise tax return is due by April 15, 2027, with a tax of $10,500.00. Your Washington capital gains are $150,000.00: long-term capital gains of $440,000.00, less Washington's 2026 standard deduction of $290,000. Taxi counts every long-term sale on your Forms 1099-B and every capital gain distribution as Washington's, made while Washington was your home, and your carryover as you answered. My DOR works the tax out itself: check that it shows the same amounts. File it online in the Washington Department of Revenue's My DOR (dor.wa.gov), with a copy of this federal return, and pay the tax by April 15, 2027, even if you get an extension to file. If you paid some of this tax ahead (from October 15, 2026), My DOR subtracts it when you file (Return totals). If you asked for an extension, file by the extended date, but the tax is still due by April 15, 2027. The tax is 7% of the first $1 million of your taxable Washington capital gains, and 9.9% of the part over $1 million. What to enter in My DOR follows, page by page, in its own words",
      "Washington capital gains excise tax in My DOR, first: if you have no capital gains account yet, log in to My DOR with SecureAccess Washington and choose Create a Capital Gains Account. On Enter your ID, Contact information and Address information, enter your taxpayer ID (the ID type and number My DOR offers, such as your SSN or ITIN), name, phone and address. On Taxpayer filing status, choose Single (My DOR's status for single, head of household and qualifying surviving spouse alike)",
      "Washington capital gains excise tax in My DOR, Enter total capital gains: Federal net long term capital gains/losses, $440,000.00. Total of gains/losses not allocated to WA, $0.00. Long term capital gains/losses allocated to WA: My DOR calculates this: check that it shows $440,000.00",
      "Washington capital gains excise tax in My DOR, Gains/losses allocated to WA: choose Add Item for each item below, with Is this item Washington exempt? left unticked (Taxi gives one item for each kind, adding up your forms, as My DOR lets you group sales into one item). Description of asset, Long-term sales on Forms 1099-B; Proceeds (sale price), $612,500.00; Cost or other basis, $187,500.00; Gain or loss: My DOR calculates this: check that it shows $425,000.00. Description of asset, Capital gain distributions (Forms 1099-DIV, box 2a); Proceeds (sale price), $15,000.00; Cost or other basis left blank; Gain or loss: My DOR calculates this: check that it shows $15,000.00. Total of gains/losses allocated to WA: My DOR calculates this: check that it shows $440,000.00, with Total of exemptions $0.00",
      "Washington capital gains excise tax in My DOR, Charitable donation deduction, Qualified family-owned small business deduction, Other deductions, Taxes paid to other jurisdictions and Credit for B&O tax paid: nothing to enter, choose Next",
      "Washington capital gains excise tax in My DOR, Summary: My DOR calculates these: check that it shows Federal net long term capital gains/losses, $440,000.00. Total of gains/losses not allocated to WA, $0.00. Long term capital gains allocated to WA, $440,000.00. Total of exemptions, $0.00. Adjusted capital gain, $440,000.00. Standard deduction, $290,000.00. Total charitable donation deduction, $0.00. Total qualified family-owned small business deduction, $0.00. Total other deductions, $0.00. Taxable amount, $150,000.00. Tax due, $10,500.00 (7% of the taxable amount). Total credit of capital gains paid to other jurisdictions, $0.00. Amount due, $10,500.00",
      "Washington capital gains excise tax in My DOR, Upload attachments: add this federal return as Taxi printed it (Form 1040 and its schedules) as the Copy of federal tax return, and the Forms 1099-B and 1099-DIV its long-term gains are from. On Submitter information, enter your own name, phone number and email address. On Payment method, pay $10,500.00 by April 15, 2027, less anything you paid ahead: by bank account (ACH debit), credit or debit card, or ACH credit",
    ]);
  });

  it("enters a carryover Washington adds back with a minus sign, and one it subtracts as an item", () => {
    const other = washingtonNotes(golden("wa-return-carryover-other").input, "p1");
    expect(other).toContain(
      "Washington capital gains excise tax in My DOR, Enter total capital gains: Federal net long term capital gains/losses, $240,000.00. Total of gains/losses not allocated to WA, $0.00. Loss carryforward not allocated to WA, -$60,000.00 (entered as a negative number). Long term capital gains/losses allocated to WA: My DOR calculates this: check that it shows $300,000.00",
    );
    expect(other.find((note) => note.includes(", Summary:"))).toContain("Total of gains/losses not allocated to WA, $0.00. Loss carryforward not allocated to WA, -$60,000.00. Long term capital gains allocated to WA, $300,000.00.");
    const washington = washingtonNotes(golden("wa-return-carryover-washington").input, "p1");
    expect(washington.find((note) => note.includes(", Enter total capital gains:"))).not.toContain("Loss carryforward");
    expect(washington.find((note) => note.includes(", Gains/losses allocated to WA:"))).toContain(
      "Description of asset, Long-term capital loss carryover from 2025 (Schedule D, line 14); Proceeds (sale price), $0.00; Cost or other basis, $50,000.00; Gain or loss: My DOR calculates this: check that it shows -$50,000.00. Total of gains/losses allocated to WA: My DOR calculates this: check that it shows $370,000.00",
    );
  });

  it("lists the charitable donation deduction's totals, at least the gifts asked about where your spouse's weren't", () => {
    const charity = (name: string) => washingtonNotes(golden(name).input, "p1").find((note) => note.includes(", Charitable donation deduction: "));
    const next = "Then Qualified family-owned small business deduction, Other deductions, Taxes paid to other jurisdictions and Credit for B&O tax paid: nothing to enter, choose Next";
    const intro =
      "Washington capital gains excise tax in My DOR, Charitable donation deduction: choose Add Donation for each gift to an organization principally directed or managed in Washington, with its Charity donated to, Date donated and Amount donated from your receipts (Taxi keeps only the total), and tick Directed or managed in WA";
    expect(charity("wa-return-joint-charity")).toBe(
      `${intro}. My DOR calculates these: check that it shows Total WA charitable donation, $350,000.00; Total WA charitable donation after minimum, $60,000.00; Total charitable donation deduction, $60,000.00 (Minimum required for deduction $290,000.00, Maximum deduction $116,000.00). ${next}`,
    );
    expect(charity("wa-return-charity-cap")).toContain("Total WA charitable donation, $430,000.00; Total WA charitable donation after minimum, $140,000.00; Total charitable donation deduction, $116,000.00");
    expect(charity("wa-return-joint-charity-spouse-not-asked")).toBe(
      `${intro}. My DOR calculates these: check that it shows Total WA charitable donation, at least $420,000.00 (more if you enter your spouse's gifts too); Total WA charitable donation after minimum, at least $130,000.00; Total charitable donation deduction, $116,000.00 (Minimum required for deduction $290,000.00, Maximum deduction $116,000.00). ${next}`,
    );
    // No deduction: the page has nothing to enter.
    expect(charity("wa-return-joint-charity-at-minimum")).toBeUndefined();
  });

  it.each(Object.entries(ITEMS))("%s: lists the figures' asset items, one for each kind", (name, items) => {
    const listed = washingtonNotes(golden(name).input, "p1").find((note) => note.includes(", Gains/losses allocated to WA:"))!;
    if (items.sales) {
      const [proceeds, cost, gain] = items.sales;
      expect(listed).toContain(`Description of asset, Long-term sales on Forms 1099-B; Proceeds (sale price), ${proceeds}; Cost or other basis, ${cost}; Gain or loss: My DOR calculates this: check that it shows ${gain}.`);
    } else expect(listed).not.toContain("1099-B;");
    if (items.distributions) {
      expect(listed).toContain(`Capital gain distributions (Forms 1099-DIV, box 2a); Proceeds (sale price), ${items.distributions}; Cost or other basis left blank; Gain or loss: My DOR calculates this: check that it shows ${items.distributions}.`);
    } else expect(listed).not.toContain("1099-DIV, box 2a");
    if (items.carryover) expect(listed).toContain(`Cost or other basis, ${items.carryover[0]}; Gain or loss: My DOR calculates this: check that it shows ${items.carryover[1]}.`);
    else expect(listed).not.toContain("carryover");
  });

  it("puts WA.tax in no balance and no result line: the tax is paid to the Department of Revenue in My DOR", () => {
    expect(rules.balances.flatMap(({ refund, owing }) => [refund, owing]).filter((id) => id.startsWith("WA."))).toEqual([]);
    const evaluation = new Evaluation(rules, golden("wa-return-tier").input);
    expect(evaluation.resultOf("p1").filter((id) => id.startsWith("WA."))).toEqual([]);
    expect(line(evaluation, "WA.tax")).toBe("89800.1");
    // The federal amount owed is the golden case's, Washington's tax apart.
    expect(line(evaluation, "F1040.37")).toBe(golden("wa-return-tier").expected.p1!["F1040.37"]);
  });
});

describe("Washington's capital gains excise tax return (2026): returns beyond the golden cases", () => {
  const items = (input: EngineInput) => washingtonNotes(input, "p1").find((note) => note.includes(", Gains/losses allocated to WA:"))!;
  const lines = (input: EngineInput, ids: string[]) => ids.map((id) => line(new Evaluation(rules, input), id));

  it("asks about exemptions of a spouse whose only long-term sale was for nothing, and lists the couple's sales as one item, a loss netted", () => {
    // wa-cgt-joint-above with his gain $400,000 and her sale for $0 of a $50,000 cost: $350,000 together.
    const input = changed("wa-cgt-joint-above", (each) => {
      Object.assign(each.slips.find((slip) => slip.id === "p1-b-0")!.boxes, { "1D": "460000", "1E": "60000" });
      Object.assign(each.slips.find((slip) => slip.id === "p2-b-0")!.boxes, { "1D": "0", "1E": "50000" });
    });
    expect(unanswered(withAnswers(input, ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waOtherExemptions"]))).toEqual(["p2.waOtherExemptions"]);
    expect(lines(input, ["WA.adjustedGain", "WA.taxable", "WA.tax", "WA.notWorkedOut"])).toEqual(["350000", "60000", "4200", "0"]);
    expect(items(input)).toContain("Description of asset, Long-term sales on Forms 1099-B; Proceeds (sale price), $460,000.00; Cost or other basis, $110,000.00; Gain or loss: My DOR calculates this: check that it shows $350,000.00.");
  });

  it("says no return is due where the tax on a few cents of taxable gains rounds to $0.00", () => {
    // A $40,000 carryover from Washington sales and a $330,000.05 gain: $0.05 over the deduction, and 7% of it is $0.0035.
    const input = changed("wa-return-carryover-washington-no-tax", (each) => void (each.slips.find((slip) => slip.type === "B")!.boxes["1D"] = "510000.05"));
    expect(lines(input, ["WA.adjustedGain", "WA.taxable", "WA.tax", "WA.required"])).toEqual(["290000.05", "0.05", "0", "0"]);
    expect(unanswered(input)).toEqual([]);
    expect(washingtonNotes(input, "p1")).toEqual([
      "Washington capital gains excise tax: no Washington capital gains excise tax return is due. The tax on your Washington capital gains of $0.05 (long-term capital gains of $290,000.05 less the deductions) rounds to $0.00. If you asked the Department of Revenue for an extension or made a payment, you file a return anyway",
    ]);
  });

  it("adds back one spouse's carryover and lists the other's, from Washington sales, as an item", () => {
    // wa-return-joint-spouse-carryover-mixed-not-worked-out with Lina Haddad's $20,000 carryover from sales before 2022
    // (other), and Omar Haddad's $10,000 from Washington sales: line 15 $410,000, adjusted $430,000.
    const input = changed("wa-return-joint-spouse-carryover-mixed-not-worked-out", (each) => {
      Object.assign(each.answers.p1!, { waOtherExemptions: false, waOtherCredits: false });
      Object.assign(each.answers.p2!, { waCarryover: "other", waOtherExemptions: false, waOtherCredits: false });
    });
    expect(unanswered(withAnswers(input, ["p1.livedInStateAllYear", "p2.livedInStateAllYear", "p1.waCarryover"]))).toEqual(["p2.waCarryover"]);
    expect(lines(input, ["WA.longTermGain", "WA.carryNotAllocated", "WA.carryWashington", "WA.adjustedGain", "WA.taxable", "WA.tax"])).toEqual(["410000", "-20000", "10000", "430000", "140000", "9800"]);
    const listed = washingtonNotes(input, "p1");
    expect(listed.find((note) => note.includes(", Enter total capital gains:"))).toContain("Loss carryforward not allocated to WA, -$20,000.00 (entered as a negative number). Long term capital gains/losses allocated to WA: My DOR calculates this: check that it shows $430,000.00");
    // The items add up to the adjusted capital gain: $440,000 of sales less the $10,000 Washington carryover.
    expect(items(input)).toContain(
      "Long-term sales on Forms 1099-B; Proceeds (sale price), $760,000.00; Cost or other basis, $320,000.00; Gain or loss: My DOR calculates this: check that it shows $440,000.00. Description of asset, Long-term capital loss carryover from 2025 (Schedule D, line 14); Proceeds (sale price), $0.00; Cost or other basis, $10,000.00; Gain or loss: My DOR calculates this: check that it shows -$10,000.00. Total of gains/losses allocated to WA: My DOR calculates this: check that it shows $430,000.00",
    );
  });

  it("lists capital gain distributions alone as their item, with no sales item", () => {
    const listed = items(golden("wa-cgt-distributions-only").input);
    expect(listed).toContain("Description of asset, Capital gain distributions (Forms 1099-DIV, box 2a); Proceeds (sale price), $295,000.00; Cost or other basis left blank; Gain or loss: My DOR calculates this: check that it shows $295,000.00.");
    expect(listed).not.toContain("Forms 1099-B;");
  });
});

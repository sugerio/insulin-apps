import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { listedAgencyOf, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Utah's 2026 Form TC-40 (rules/us/2026/states/ut/, SUG-12267; figures SUG-11013): what its golden cases
// (test/golden/us-2026/ut.json) don't show. Each refusal stops the printing, said once a return; its questions are asked
// only where they change the return; its filing requirement is the federal one (Charts A to C); the at-home parent credit
// and a spouse's military retirement credit, which no golden case has; and its forms, named as not out yet by the Utah
// State Tax Commission, which Taxi lists and never draws on.

const rules = rulesFor("us", 2026)!;
const utah = rules.states.find((state) => state.code === "UT")!;
type InputSlip = EngineInput["slips"][number];
type Answers = Record<string, string | boolean>;

const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Answers>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const asked = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => /^ut[A-Z]/.test(id));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((each) => {
      const other = result.people.find((one) => one.personId !== each.personId);
      return [each.personId, printBlockers(year, each, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

const TAX_COMMISSION = "Utah State Tax Commission";
const TC40 = "Form TC-40, Utah Individual Income Tax Return";
const TC40A = "Schedule TC-40_A, Income Tax Supplemental Schedule";
const TC40W = "Schedule TC-40_W, Withholding";
const TC150 = "Form TC-150, Credits, Recaptures and Use Tax Worksheets";
const TC547 = "Form TC-547, Individual Income Tax Return Payment Coupon";
const notOut = (input: EngineInput, personId = "p1") => formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === TAX_COMMISSION)?.forms ?? [];

/** A single Utah resident under 65 with one W-2 of `wages` (no Utah tax withheld) and nothing else. */
function single(wages: string, birthDate = "1990-05-05"): EngineInput {
  const input = changed("ut-single-wages-interest", {
    answers: { p1: { hasInterest: false } },
    slips: [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": wages, "3": wages, "5": wages, "15": "UT", "16": wages } }],
  });
  input.people[0]!.birthDate = birthDate;
  return input;
}

describe("Utah's 2026 Form TC-40", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names its forms by the Tax Commission until they are out", () => {
    const input = golden("ut-single-wages-interest");
    expect(balancesOf(rules, person(input).lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Utah", "602", "0"],
    ]);
    expect(blockers(input).p1).toEqual([]);
    // The TC-40 always; Schedule TC-40_W with Utah withholding; Schedule TC-40_A and Form TC-150 with a credit; Form
    // TC-547 with an amount due.
    expect(notOut(input)).toEqual([TC40, TC40W]);
    expect(notOut(golden("ut-joint-children"))).toEqual([TC40, TC40A, TC40W, TC150]);
    expect(notOut(golden("ut-senior-retirement-credit"))).toEqual([TC40, TC40A, TC40W, TC150]);
    expect(notOut(golden("ut-itemized-separate"), "p2")).toEqual([TC40, TC547]);
    // The spouse of a joint return has no TC-40 of their own.
    expect(notOut(golden("ut-joint-children"), "p2")).toEqual([]);
    // A Wyoming resident with the same W-2 gets no TC-40, and isn't asked Utah's questions.
    const wyoming = golden("ut-single-wages-interest");
    wyoming.people[0]!.province = "WY";
    for (const id of Object.keys(wyoming.answers.p1!)) if (/^ut[A-Z]/.test(id)) delete wyoming.answers.p1![id];
    expect(balancesOf(rules, person(wyoming).lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(asked(wyoming)).toEqual([]);
    expect(notOut(wyoming)).toEqual([]);
  });

  it("is never drawn: no form of the Tax Commission's is in the 2026 rules, which list its entries for its own fill-in forms", () => {
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("tax.utah.gov")).map((form) => form.id)).toEqual([]);
    expect([...rules.forms.keys()].filter((id) => /^UT/.test(id))).toEqual([]);
    expect(utah.agency).toBe(TAX_COMMISSION);
    expect(utah.site).toBe("tax.utah.gov");
    // Its forms are on files.tax.utah.gov, a subdomain of the listed agency's host (Figures §9.1.4).
    expect(listedAgencyOf({ url: "https://files.tax.utah.gov/tax/forms/current/tc-40.pdf" }, "UT")?.name).toBe(TAX_COMMISSION);
  });

  it("puts a joint TC-40 on the person preparing's return, asking the return's questions of them and each spouse's own of each", () => {
    const input = golden("ut-joint-children");
    expect(person(input).lines.filter((each) => each.id.startsWith("UT40.")).map((each) => each.id)).toEqual([
      "UT40.2", "UT40.7", "UT40.8", "UT40.18", "UT40.20", "UT40.21", "UT40.24", "UT40.29", "UT40.35", "UT40.38", "UT40.39",
    ]);
    expect(person(input, "p2").lines.filter((each) => each.id.startsWith("UT40."))).toEqual([]);
    const once = ["utUseTax", "utHealthPremiums", "utHealthPriorPtc"];
    const own = ["utMy529Credit", "utPrepayments", "utOtherAdditions", "utOtherSubtractions", "utOtherCredits"];
    expect(asked(input)).toEqual(expect.arrayContaining([...once, ...own]));
    expect(asked(input, "p2")).toEqual(expect.arrayContaining(own));
    for (const id of once) expect(asked(input, "p2"), id).not.toContain(id);
    // Both spouses' my529 credits and withholding are added on the joint return.
    const both = changed("ut-joint-children", { answers: { p2: { utMy529Credit: "100", utPrepayments: "250" } } });
    expect(line(both, "UTA.AN008")).toBe("314");
    expect(line(both, "UT40.31")).toBe("250");
    expect(line(input, "UT40.30a")).toBe("5000");
  });

  it("asks a question of its own only where it changes the return", () => {
    const plain = golden("ut-single-wages-interest");
    // No tax-exempt interest, no pension, no infant, no premiums: none of those questions.
    for (const id of ["utMunicipalInterest", "utMilitaryRetirement", "utAtHomeParent", "utEmployerPlanOffered"]) expect(asked(plain), id).not.toContain(id);
    expect(asked(golden("ut-senior-retirement-credit"))).toContain("utMunicipalInterest");
    expect(asked(golden("ut-retirees-joint"))).toEqual(expect.arrayContaining(["utMilitaryRetirement", "utEmployerPlanOffered"]));
    // A child born in the year, but $40,000 of wages: not an at-home parent, so not asked.
    expect(asked(golden("ut-newborn-hoh"))).not.toContain("utAtHomeParent");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's and South Carolina's help does", () => {
    const help = rules.questions.get("utMunicipalInterest")!.help!;
    for (const territory of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) expect(help).toContain(territory);
    expect(help).toContain("which Utah doesn't add");
  });

  it("caps other states' bond interest and military retirement pay at what the federal return shows", () => {
    // $300 of tax-exempt interest in ut-senior-retirement-credit: $900 typed in is $300 added.
    expect(line(changed("ut-senior-retirement-credit", { answers: { p1: { utMunicipalInterest: "900" } } }), "UTA.AD007")).toBe("300");
    // $30,000 of taxable pension in ut-military-retiree: $45,000 typed in is $30,000, a $1,335 credit.
    expect(line(changed("ut-military-retiree", { answers: { p1: { utMilitaryRetirement: "45000" } } }), "UT150.MIL2A")).toBe("1335");
  });

  it("reads the spouse's itemizing on line 19's worksheet for a separate filer considered unmarried through a nonresident-alien spouse", () => {
    // Married filing separately, a nonresident-alien spouse who files Form 1040-NR and itemizes, a son at home but not
    // over half the cost of the home: not head of household, yet considered unmarried for it (US.considerUnmarried). Line
    // 2 is "0 if [your spouse] did" itemize ([I26] p. 9), as the federal standard deduction is (SUG-10891).
    const input = changed("ut-itemize-spouse-hoh-nra-spouse-exempt-test", { answers: { p1: { paidHalfOfHome: false, separateSpouseBoxes: false, legalSeparationApart: false } } });
    input.family.dependants = [
      { id: "d1", name: "Milo Example", birthDate: "2015-03-01", answers: { relationship: "child", monthsWithYou: "12", monthsWithYouInUS: "12", providedHalfOwnSupport: false, filedJointReturn: false, citizenOrResident: true, hasSSN: true, permanentlyDisabled: false, student: false, releasedToOther: false } },
    ] as EngineInput["family"]["dependants"];
    const ids = ["US.separate", "US.considerUnmarried", "US.noStandard", "UT.spouseItemizes", "UTEX.2"];
    const values = () => Object.fromEntries(ids.map((id) => [id, new Evaluation(rules, input).line("p1", id).value?.toString()]));
    expect(values()).toEqual({ "US.separate": "1", "US.considerUnmarried": "1", "US.noStandard": "1", "UT.spouseItemizes": "1", "UTEX.2": "0" });
    input.answers.p1!.spouseItemizes = false;
    expect(values()).toEqual({ "US.separate": "1", "US.considerUnmarried": "1", "US.noStandard": "0", "UT.spouseItemizes": "0", "UTEX.2": "16100" });
  });

  it("works out a spouse's military retirement credit in column B of a joint return", () => {
    const input = changed("ut-military-retiree", {
      answers: { p2: { hasPension: true, utMilitaryRetirement: "10000" } },
      add: [{ id: "p2-r-1", person: "p2", type: "R", issuer: "Defense Finance and Accounting Service", boxes: { "1": "10000", "2A": "10000", "7A": "7" } }],
    });
    expect(asked(input, "p2")).toContain("utMilitaryRetirement");
    expect(line(input, "UT150.MIL1A")).toBe("30000");
    expect(line(input, "UT150.MIL2A")).toBe("1335");
    expect(line(input, "UT150.MIL1B")).toBe("10000");
    expect(line(input, "UT150.MIL2B")).toBe("445");
    // Not the retirement credit (born after 1952): the social security and military retirement credits.
    expect(line(input, "UTA.AN003")).toBe("0");
    expect(line(input, "UTA.AN004")).toBe("1780");
  });
});

describe("Utah's at-home parent credit (Schedule TC-40_A, code NN001PT)", () => {
  // ut-joint-children with $40,000 and $2,000 of wages and its youngest born in the year: federal AGI $42,000, so the
  // spouse earning $2,000 may be the at-home parent.
  function atHome(spouse: Answers = {}, { born = "2026-03-03", wages = "40000" } = {}): EngineInput {
    const input = changed("ut-joint-children", {
      answers: { p2: spouse },
      slips: [
        { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Northwind", boxes: { "1": wages, "3": wages, "5": wages, "15": "UT", "16": wages, "17": "1500" } },
        { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Contoso", boxes: { "1": "2000", "3": "2000", "5": "2000", "15": "UT", "16": "2000", "17": "50" } },
      ],
    });
    input.family.dependants[0]!.birthDate = born;
    return input;
  }

  it("is $100 for each child born in the year when a parent earning $3,000 or less cared for them at home, asked only of that parent", () => {
    expect(asked(atHome(), "p2")).toContain("utAtHomeParent");
    expect(asked(atHome())).not.toContain("utAtHomeParent");
    expect(line(atHome({ utAtHomeParent: true }), "UTA.NN001")).toBe("100");
    expect(line(atHome({ utAtHomeParent: true }), "UT40.23")).toBe("100");
    expect(line(atHome({ utAtHomeParent: false }), "UTA.NN001")).toBe("0");
    // Twins: $100 each.
    const twins = atHome({ utAtHomeParent: true });
    twins.family.dependants[1]!.birthDate = "2026-03-03";
    expect(line(twins, "UTA.NN001")).toBe("200");
  });

  it("counts only a child born in the year: one born on December 31 of the year before was that year's (Appeal No. 02-0850)", () => {
    const count = (born: string) => new Evaluation(rules, atHome({ utAtHomeParent: true }, { born })).line("d1", "DEP.utInfant").value?.toString();
    expect(count("2025-12-30")).toBe("0");
    expect(count("2025-12-31")).toBe("0");
    expect(count("2026-01-01")).toBe("1");
    expect(count("2026-12-31")).toBe("1");
    expect(line(atHome({ utAtHomeParent: true }, { born: "2025-12-31" }), "UTA.NN001")).toBe("0");
    expect(asked(atHome({}, { born: "2025-12-31" }), "p2")).not.toContain("utAtHomeParent");
  });

  // 59-10-1005(1)(b)(iv), (v): a foster parent or legal guardian is a parent, so a grandparent, sibling or other relative
  // raising the child counts as one only as their guardian or foster parent, asked then (SUG-12499 M2).
  const aboutChild = (input: EngineInput) => new Evaluation(rules, input).result().dependants.find((each) => each.dependantId === "d1")!.questions;
  function raised(relationship: string, guardian?: boolean, spouse: Answers = {}, wages = "40000"): EngineInput {
    const input = atHome(spouse, { wages });
    const child = input.family.dependants[0]!;
    // A relative or someone unrelated is a qualifying relative: no income of their own, supported by you, and no one
    // else's qualifying child.
    const relative: Answers = relationship === "relative" || relationship === "none" ? { grossIncome: "0", supportedByYou: true, livedWithOther: "no" } : {};
    child.answers = { ...child.answers, relationship, ...relative, ...(guardian === undefined ? {} : { utGuardianOrFoster: guardian }) };
    return input;
  }

  it("counts a grandchild, sibling, relative or unrelated child born in the year when you're their guardian or foster parent, asked only then", () => {
    for (const relationship of ["descendant", "sibling", "relative", "none"]) {
      expect(aboutChild(raised(relationship)), relationship).toContain("utGuardianOrFoster");
      expect(new Evaluation(rules, raised(relationship, true)).line("d1", "DEP.utInfant").value?.toString(), relationship).toBe("1");
      expect(line(raised(relationship, true, { utAtHomeParent: true }), "UTA.NN001"), relationship).toBe("100");
    }
    // A guardian's at-home question follows the Yes, and a No counts nothing and asks nothing more.
    expect(asked(raised("descendant", true), "p2")).toContain("utAtHomeParent");
    expect(line(raised("descendant", false, { utAtHomeParent: true }), "UTA.NN001")).toBe("0");
    expect(asked(raised("descendant", false), "p2")).not.toContain("utAtHomeParent");
    // Not asked of a son or daughter, a foster child, or where the credit can't apply.
    expect(aboutChild(raised("child"))).not.toContain("utGuardianOrFoster");
    expect(aboutChild(raised("foster"))).not.toContain("utGuardianOrFoster");
    expect(aboutChild(raised("descendant", undefined, {}, "48001"))).not.toContain("utGuardianOrFoster");
    const bothEarn = raised("descendant");
    bothEarn.slips = bothEarn.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "1": "3001" } } : slip));
    expect(aboutChild(bothEarn)).not.toContain("utGuardianOrFoster");
    const older = raised("descendant");
    older.family.dependants[0]!.birthDate = "2025-12-31";
    expect(aboutChild(older)).not.toContain("utGuardianOrFoster");
  });

  it("isn't given over $50,000 of federal AGI, and isn't asked then", () => {
    const over = atHome({ utAtHomeParent: true }, { wages: "48001" });
    expect(line(over, "F1040.11a")).toBe("50001");
    expect(line(over, "UTA.NN001")).toBe("0");
    expect(asked(over, "p2")).not.toContain("utAtHomeParent");
  });
});

describe("what Utah's 2026 return refuses", () => {
  // Each refusal says why, and keeps the return from printing: the TC-40's tax isn't worked out.
  const R_UT1 =
    "Other Utah additions to income (Schedule TC-40_A, Part 5), such as a lump sum distribution, a medical care savings account or my529 withdrawal Utah gave you a deduction or credit for, or a rollover from my529 to another state's plan, aren't worked out by Taxi";
  const R_UT2 =
    "Other Utah subtractions from income (Schedule TC-40_A, Part 6), such as Native American income, railroad retirement, Utah bond interest included in your federal income, U.S. government interest paid through a fund, or a social security repayment, aren't worked out by Taxi";
  const R_UT3 =
    "Utah credits other than those Taxi works out (Schedule TC-40_A), such as the adoption, ABLE account, sheltered workshop, renewable energy, live organ donation or Carson Smith scholarship credit, or a credit carried over from another year, aren't worked out by Taxi";
  const R_UT4 =
    "Your 2025 premium tax credit repayment or net premium tax credit changes Utah's health benefit plan credit (Form TC-150, lines 2 and 4), which Taxi doesn't work out";
  const refusals: [string, EngineInput, string, string[]][] = [
    ["another addition (R-UT1), the person preparing's on a joint return", changed("ut-joint-children", { answers: { p1: { utOtherAdditions: true } } }), R_UT1, ["p1"]],
    ["another addition (R-UT1), the spouse's on a joint return", changed("ut-joint-children", { answers: { p2: { utOtherAdditions: true } } }), R_UT1, ["p1"]],
    ["another subtraction (R-UT2), the spouse's on a joint return", changed("ut-joint-children", { answers: { p2: { utOtherSubtractions: true } } }), R_UT2, ["p1"]],
    ["another credit (R-UT3), the spouse's on a joint return", changed("ut-joint-children", { answers: { p2: { utOtherCredits: true } } }), R_UT3, ["p1"]],
    ["another credit (R-UT3) on a separate return", changed("ut-married-filing-separately", { answers: { p2: { utOtherCredits: true } } }), R_UT3, ["p2"]],
    ["last year's premium tax credit (R-UT4), with no premiums this year", changed("ut-single-wages-interest", { answers: { p1: { utHealthPriorPtc: true } } }), R_UT4, ["p1"]],
    [
      "a part-year resident (every state's refusal, in Utah's words)",
      changed("ut-single-wages-interest", { answers: { p1: { livedInStateAllYear: false } } }),
      "You didn't live in Utah all of 2026: you file Form TC-40 with Schedule TC-40_B, which Taxi doesn't prepare",
      ["p1"],
    ],
    [
      "wages another state taxes (every state's refusal, naming Form TC-40_S)",
      changed("ut-single-wages-interest", { add: [{ id: "p1-w2-id", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "5000", "3": "5000", "5": "5000", "15": "ID", "16": "5000", "17": "200" } }] }),
      "A form shows wages, or state tax withheld, for a state other than Utah, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form TC-40_S, code NN008PT) on your Utah return",
      ["p1"],
    ],
  ];

  it.each(refusals)("refuses %s, and doesn't print it", (_, input, reason, people) => {
    const stopped = blockers(input);
    for (const personId of people) {
      expect(unhandled(input, personId), personId).toContain(reason);
      expect(line(input, "UT40.8", personId), personId).toBeNull();
      expect(stopped[personId]!.length, personId).toBeGreaterThan(0);
    }
  });

  it("says each refusal once a return, when both spouses answer Yes, and asks last year's premium tax credit once of the return", () => {
    const both = changed("ut-joint-children", { answers: { p1: { utOtherAdditions: true, utOtherCredits: true }, p2: { utOtherAdditions: true, utOtherCredits: true } } });
    const reasons = unhandled(both);
    expect(reasons.filter((each) => each === R_UT1)).toHaveLength(1);
    expect(reasons.filter((each) => each === R_UT3)).toHaveLength(1);
    expect(unhandled(both, "p2")).not.toContain(R_UT1);
    expect(asked(golden("ut-joint-children"))).toContain("utHealthPriorPtc");
    expect(asked(golden("ut-joint-children"), "p2")).not.toContain("utHealthPriorPtc");
    // A spouse's Yes to last year's premium tax credit isn't asked, so doesn't refuse.
    expect(unhandled(changed("ut-joint-children", { answers: { p2: { utHealthPriorPtc: true } } }))).not.toContain(R_UT4);
  });

  it("refuses spouses filing jointly who lived in two states, in Utah's words", () => {
    const input = golden("ut-joint-children");
    input.people[1]!.province = "ID";
    expect(unhandled(input)).toContain(
      "One of you lived in another state on December 31: with a joint federal return, your Utah return is then Form TC-40 with Schedule TC-40_B, or a return apart from your spouse's, which Taxi doesn't prepare",
    );
    expect(line(input, "UT40.8")).toBeNull();
  });
});

describe("Utah's filing requirement, the federal one", () => {
  const required = (input: EngineInput, personId = "p1") => line(input, "UT.required", personId);

  it("follows Chart A's gross income: single, 65 or older and joint, at the threshold and a dollar under", () => {
    expect(required(single("16100"))).toBe("1");
    expect(required(single("16099"))).toBe("0");
    // 65 or older at the end of the year: $2,050 more.
    expect(required(single("18150", "1960-05-05"))).toBe("1");
    expect(required(single("18149", "1960-05-05"))).toBe("0");
    expect(required(single("18149"))).toBe("1");
    // A couple filing jointly, both under 65: $32,200 together.
    const joint = (wages: string) =>
      changed("ut-joint-children", {
        slips: [
          { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Northwind", boxes: { "1": "20000", "3": "20000", "5": "20000", "15": "UT", "16": "20000" } },
          { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Contoso", boxes: { "1": wages, "3": wages, "5": wages, "15": "UT", "16": wages } },
        ],
      });
    expect(required(joint("12200"))).toBe("1");
    expect(required(joint("12199"))).toBe("0");
  });

  it("asks for the return of someone who can be claimed (Chart B), whatever their gross income", () => {
    const student = golden("ut-dependent-student");
    expect(line(student, "UT.grossIncome")).toBe("3000");
    expect(line(student, "UT.filingThreshold")).toBe("16100");
    expect(required(student)).toBe("1");
  });

  it("asks for the return of someone with $400 of self-employment earnings (Chart C)", () => {
    const input = changed("ut-freelancer-single", {
      answers: {
        p1: {
          businessIncome: "0", businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0",
        },
      },
      slips: [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "400" } }],
    });
    expect(line(input, "S1.3")).toBe("400");
    expect(line(input, "UT.grossIncome")).toBe("400");
    expect(required(input)).toBe("1");
  });

  it("says when Utah doesn't require the return, and files it all the same to get back the tax withheld", () => {
    const low = single("10000");
    low.slips[0]!.boxes["17"] = "150";
    // At this income the federal EIC asks it: until it is answered, Utah's balance isn't worked out, and Finish has no
    // such note (print.ts, notRequired).
    low.answers.p1!.qualifyingChildOfOther = "no";
    expect(required(low)).toBe("0");
    expect(notesOf(rules, new Evaluation(rules, low), "p1", "finish")).toContain(
      "Utah's filing requirement doesn't ask you to file Form TC-40 for 2026: Taxi prepared it all the same. File it to get back Utah tax withheld, or a refundable Utah credit, on it",
    );
    expect(notesOf(rules, new Evaluation(rules, golden("ut-single-wages-interest")), "p1", "finish").join("\n")).not.toContain("Utah's filing requirement");
  });
});

describe("what Utah's return says on Finish and the worksheet", () => {
  const toDo = (input: EngineInput) => {
    const evaluation = new Evaluation(rules, input);
    const value = (id: string) => evaluation.line("p1", id).value;
    return stateToDo(utah, stateJoint(utah, input.family.filingStatus === "joint", value), value);
  };

  it("says what is left to do by hand, alone and joint, where and when to mail it, and what not to send", () => {
    expect(toDo(golden("ut-single-wages-interest"))[0]).toBe(utah.toDo.alone);
    expect(toDo(golden("ut-joint-children"))[0]).toBe(utah.toDo.joint);
    for (const text of [utah.toDo.alone, utah.toDo.joint, utah.mail, utah.finish, utah.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(utah.mail).toContain("April 15, 2027");
    expect(utah.mail).toContain("210 N 1950 W, Salt Lake City, UT 84134-0266");
    expect(utah.mail).toContain("210 N 1950 W, Salt Lake City, UT 84134-0260");
    expect(utah.mail).toContain('"2026 TC-40"');
    expect(utah.mail).toContain("An extension to October 15, 2027 is automatic for filing, not for paying");
    expect(utah.mail).toContain("don't send your W-2s, 1099s or a copy of your federal return");
    expect(utah.toDo.alone).toContain("mail it without your W-2s, 1099s or federal return");
    expect(utah.toDo.joint).toContain("sign Form TC-40 (both of you)");
  });

  it("tells a qualified exempt taxpayer to mark line 19", () => {
    const exempt = "You are a qualified exempt taxpayer (Form TC-40, line 19)";
    expect(line(golden("ut-dependent-student"), "UT40.19")).toBe("1");
    expect(toDo(golden("ut-dependent-student")).join("\n")).toContain(exempt);
    expect(toDo(golden("ut-single-wages-interest")).join("\n")).not.toContain(exempt);
  });
});

import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { RULES_ROOT, readYear } from "../../scripts/rules-source.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The provincial and territorial forms for a couple who live in two provinces, and for someone who lived in Canada
// for part of the year.

const rules = rulesFor("ca", 2025)!;
const JURISDICTIONS = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
type Answers = Record<string, string | boolean>;
const child = { id: "d1", name: "Jamie", birthDate: "2018-05-05" };

const couple = (provinces: [string, string], answers: [Answers, Answers] = [{}, {}], births = ["1985-04-02", "1987-09-15"]) =>
  new Evaluation(rules, {
    year: 2025,
    people: [
      { id: "p1", name: "Alex", role: "self", birthDate: births[0]!, province: provinces[0] },
      { id: "p2", name: "Sam", role: "spouse", birthDate: births[1]!, province: provinces[1] },
    ],
    family: { maritalStatus: "married", dependants: [child] },
    answers: { p1: answers[0], p2: answers[1] },
    slips: [],
  });
const amount = (evaluation: Evaluation, person: string, line: string) => evaluation.line(person, line).value?.toString() ?? null;

/**
 * The questions each jurisdiction's return reads for the person whose return it is: those its own rule files read
 * (`answer.x` in a line, not `spouse.answer.x`) and the federal rules read, and the question about each kind of slip
 * whose boxes they read.
 */
function questionsOfEachReturn(): Map<string, Set<string>> {
  const byFile = new Map<string, Set<string>>();
  for (const file of readYear(join(RULES_ROOT, "ca/2025")).files) {
    const read = new Set<string>();
    const readFrom = (formula: unknown, into: Set<string>) => {
      for (const [, id] of String(formula).matchAll(/(?<![\w.])answer\.(\w+)/g)) into.add(id!);
      for (const [, slip] of String(formula).matchAll(/(?<![\w.])([A-Z][A-Z0-9]*)\.box\w+/g)) {
        for (const question of rules.questions.values()) if (question.slip === slip) into.add(question.id);
      }
    };
    const data = file.data as { lines?: Record<string, { formula: unknown }>; formsToAdd?: Record<string, { applies: unknown }>; notes?: Record<string, { applies: unknown }> };
    for (const { formula } of Object.values(data.lines ?? {})) readFrom(formula, read);
    byFile.set(basename(file.path, ".yaml"), read);
    // A form to add or a note asks the questions it applies to as well: one province's (`person.province == "QC"`)
    // only on that province's return.
    for (const { applies } of [...Object.values(data.formsToAdd ?? {}), ...Object.values(data.notes ?? {})]) {
      const province = /person\.province == "([A-Z]{2})"/.exec(String(applies))?.[1];
      const key = province ? `forms-${province}` : "forms";
      readFrom(applies, byFile.get(key) ?? byFile.set(key, new Set()).get(key)!);
    }
  }
  const files = (jurisdiction: string) => (jurisdiction === "QC" ? ["qc", "qc-credits"] : [jurisdiction.toLowerCase()]);
  return new Map(
    JURISDICTIONS.map((jurisdiction) => [jurisdiction, new Set(["federal", "forms", `forms-${jurisdiction}`, ...files(jurisdiction)].flatMap((file) => [...(byFile.get(file) ?? [])]))]),
  );
}

describe("a couple living in two provinces", () => {
  it("ask each spouse only what their own province's return and the federal return read", () => {
    const own = questionsOfEachReturn();
    const everyYes = Object.fromEntries(
      [...rules.questions.values()].map((question) => [question.id, question.type === "boolean" ? true : question.type === "choice" ? question.options![0]! : "100"]),
    );
    // Nothing answered; every yes/no question answered yes and every amount 100; and nothing answered at 67, when
    // each spouse has an age amount to transfer.
    const cases: { answers: Answers; births?: string[] }[] = [{ answers: {} }, { answers: everyYes }, { answers: {}, births: ["1958-04-02", "1958-09-15"] }];
    const foreign = new Map<string, Set<string>>();
    for (const { answers, births } of cases) {
      for (const first of JURISDICTIONS) {
        for (const second of JURISDICTIONS) {
          if (first === second) continue;
          const result = couple([first, second], [answers, answers], births).result();
          result.people.forEach((person, index) => {
            const [province, other] = index === 0 ? [first, second] : [second, first];
            const key = `${province} return, spouse in ${other}`;
            for (const question of person.questions) if (!own.get(province)!.has(question)) foreign.set(key, (foreign.get(key) ?? new Set()).add(question));
          });
        }
      }
    }
    const pairs = [...foreign].map(([pair, questions]) => `${pair}: ${[...questions].join(", ")}`).sort();
    expect({ count: pairs.length, pairs }).toEqual({ count: 0, pairs: [] });
  }, 60_000);

  it("share a credit's limit only with a spouse who claims the same province's credit", () => {
    // Quebec's credit for children's activities reads the same question as Saskatchewan's active families benefit.
    const saskQuebec = couple(["SK", "QC"], [{ childActivityFees: "300" }, { childActivityFees: "200" }]);
    expect(amount(saskQuebec, "p1", "SK479.7")).toBe("300");
    const bothSask = couple(["SK", "SK"], [{ childActivityFees: "300" }, { childActivityFees: "200" }]);
    expect(bothSask.line("p1", "SK479.7")).toEqual({ value: null, status: "missing" });

    // Manitoba's children's arts amount reads the same question as Yukon's: each claims up to $500 for the child.
    const yukonManitoba = couple(["YT", "MB"], [{ childArtsFees: "500" }, { childArtsFees: "500" }]);
    expect([amount(yukonManitoba, "p1", "YT428.22"), amount(yukonManitoba, "p2", "MB428.26")]).toEqual(["500", "500"]);
    // Both in Yukon, they share the $500.
    const bothYukon = couple(["YT", "YT"], [{ childArtsFees: "500" }, { childArtsFees: "500" }]);
    expect([amount(bothYukon, "p1", "YT428.22"), amount(bothYukon, "p2", "YT428.22")]).toEqual(["250", "250"]);

    // Ontario's and Saskatchewan's fertility treatment credits: each spouse claims their own province's.
    const ontarioSask = couple(["ON", "SK"], [{ fertilityExpenses: "4000", medicalExpenses: "4000" }, { fertilityExpenses: "3000" }]);
    expect([amount(ontarioSask, "p1", "ON479.1"), amount(ontarioSask, "p2", "SK479.9")]).toEqual(["1000", "1500"]);
  });

  it("claim a spouse's donations on the TP-1 from their federal receipts when they live outside Quebec", () => {
    const quebecClaims = couple(["QC", "ON"], [{ donations: "300", claimSpouseDonations: true }, { donations: "500", claimSpouseDonations: false }]);
    expect(amount(quebecClaims, "p1", "TP1.393")).toBe("800");
    // The spouse in Ontario has no Quebec slips to be asked about.
    for (const question of ["hasRl1", "hasRl2", "hasRl8"]) expect(quebecClaims.result().people[1]!.questions).not.toContain(question);
    // When the spouse in Ontario claims both on their federal return, the TP-1 still claims its own donations: they
    // have no TP-1 to claim them on.
    const ontarioClaims = couple(["QC", "ON"], [{ donations: "300", claimSpouseDonations: false }, { donations: "500", claimSpouseDonations: true }]);
    expect(amount(ontarioClaims, "p1", "TP1.393")).toBe("300");
  });
});

describe("someone who lived in Canada for part of the year", () => {
  // 90% of the income while not resident wasn't from Canada, so the personal amounts are prorated by the days in Canada.
  const partYear = (days: string) => ({ daysResident: days, nonResidentIncome: "20000", nonResidentCanadianIncome: "0" });
  const alone = (province: string, answers: Answers) =>
    new Evaluation(rules, {
      year: 2025,
      people: [{ id: "p1", name: "Alex", role: "self", birthDate: "1985-04-02", province, residentAllYear: false }],
      family: { maritalStatus: "married", dependants: [] },
      answers: { p1: answers },
      slips: [],
    });

  it("prorate the provincial spouse amount's base and maximum, then subtract the spouse's net income", () => {
    // 100 days: Ontario's base $11,905 → 3,261.64 and maximum $10,823 → 2,965.21; less the spouse's $800 on those days.
    // Their $1,000 for the year leaves a full-year resident more in each province.
    const onTheseDays = (income: string) => ({ ...partYear("100"), spouseNetIncome: "1000", spouseIncomeWhileResident: income });
    expect(amount(alone("ON", onTheseDays("800")), "p1", "ON428.13")).toBe("2461.64");
    // British Columbia's base $12,181 → 3,337.26 and maximum $11,073 → 3,033.70; less $800.
    expect(amount(alone("BC", onTheseDays("800")), "p1", "BC428.20")).toBe("2537.26");
    // Nova Scotia's base $12,618 → 3,456.99, less whichever is more, $874 prorated (239.45) or the net income.
    const novaScotia = (income: string) => alone("NS", onTheseDays(income));
    expect(amount(novaScotia("500"), "p1", "NS428.13")).toBe("2956.99");
    expect(amount(novaScotia("100"), "p1", "NS428.13")).toBe("3217.53");
    const row12 = fillForms(rules, novaScotia("100"), "p1", personalFacts(novaScotia("100").input, "p1"))
      .find((each) => each.form.id === "NS428")!
      .amounts.find((each) => each.key === "12")!;
    expect(row12.value.toString()).toBe("239.45");
    // A full year is as before: the maximum.
    const fullYear = new Evaluation(rules, {
      year: 2025,
      people: [{ id: "p1", name: "Alex", role: "self", birthDate: "1985-04-02", province: "ON" }],
      family: { maritalStatus: "married", dependants: [] },
      answers: { p1: { spouseNetIncome: "800" } },
      slips: [],
    });
    expect(amount(fullYear, "p1", "ON428.13")).toBe("10823");
  });

  it("limit the provincial spouse amount to what a full-year resident could claim, on the spouse's net world income for the year", () => {
    // Each province limits it as ITA 118.91 does (Ontario's Taxation Act, 2007, s. 8, para. 10; BC's Income Tax Act,
    // s. 4.76(2); Nova Scotia's, s. 23(2)). The spouse earned $20,000 abroad before Alex arrived, $20,800 for the year:
    // more than each base, so nothing, where the prorated amounts were 2,461.64, 2,537.26 and 2,956.99.
    const earnedAbroad = (province: string, year: string) => alone(province, { ...partYear("100"), spouseNetIncome: year, spouseIncomeWhileResident: "800" });
    expect(["ON428.13", "BC428.20", "NS428.13"].map((id) => amount(earnedAbroad(id.slice(0, 2), "20800"), "p1", id))).toEqual(["0", "0", "0"]);
    expect(amount(earnedAbroad("ON", "20800"), "p1", "ON.spouseProrated")).toBe("2461.64");
    // $10,000 for the year: Ontario's full-year amount, $11,905 less $10,000, is 1,905, under the prorated 2,461.64. Its
    // line 12 prints the $10,000, so the printed base less it is line 13.
    const ontario = earnedAbroad("ON", "10000");
    expect(amount(ontario, "p1", "ON428.13")).toBe("1905");
    const row = (evaluation: Evaluation, form: string, key: string) =>
      fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === form)!.amounts.find((each) => each.key === key)?.value.toString();
    expect(row(ontario, "ON428", "12")).toBe("10000");
    // Nova Scotia's row 12 is whichever is more, the $874 whole or their $20,800.
    expect(row(earnedAbroad("NS", "20800"), "NS428", "12")).toBe("20800");
    // The other provinces and territories, each with a full-year amount under its prorated one: its base less their
    // income for the year (up to its maximum, where it has one), against 100/365 of the base, less $800.
    const limited: [string, string, string, string, string][] = [
      // province, its line, their income for the year, prorated, full-year
      ["MB", "MB428.13", "8000", "1702.47", "1134"], // $9,134 → 2,502.47
      ["SK", "SK428.13", "18000", "5073.97", "3440"], // $21,440 → 5,873.97, maximum $19,491 → 5,340
      ["NL", "NL428.20", "9000", "1925.48", "948"], // $9,948 → 2,725.48, maximum $9,043 → 2,477.53
      ["PE", "PE428.13", "12000", "2949.86", "1687"], // $13,687 → 3,749.86, maximum $12,443 → 3,409.04
      ["NB", "NB428.13", "10000", "2364.38", "1550"], // $11,550 → 3,164.38, maximum $10,499 → 2,876.44
      ["NT", "NT428.13", "15000", "4088.22", "2842"], // $17,842 → 4,888.22
      ["NU", "NU428.13", "16000", "4480.55", "3274"], // $19,274 → 5,280.55
    ];
    for (const [province, id, year, prorated, full] of limited) {
      const evaluation = earnedAbroad(province, year);
      expect([amount(evaluation, "p1", `${province}.spouseProrated`), amount(evaluation, "p1", id)], province).toEqual([prorated, full]);
    }
    // British Columbia's caregiver amount for an infirm spouse has its own limit: 219 days, $9,000 of their $9,500 on
    // those days. The spouse amount, $12,181 → 7,308.60 less $9,000, is nothing; a full-year resident's, $12,181 less
    // $9,500, is 2,681. The caregiver amount, $5,659 → 3,395.40 less nothing, is more than a full-year resident's, $5,659
    // less 2,681: 2,978.
    const infirm = alone("BC", { ...partYear("219"), spouseNetIncome: "9500", spouseIncomeWhileResident: "9000", spouseInfirm: true });
    expect([amount(infirm, "p1", "BC428.20"), amount(infirm, "p1", "BC.careProrated"), amount(infirm, "p1", "BC428.24")]).toEqual(["0", "3395.4", "2978"]);
  });

  it("prorate the provincial age amount's maximum and income threshold, then reduce it by 15% of the income over it", () => {
    // 276 days, as in the CRA's example for line 30100, at 70, with a pension as the only income.
    const senior = (province: string, pension: string) =>
      new Evaluation(rules, {
        year: 2025,
        people: [{ id: "p1", name: "Alex", role: "self", birthDate: "1955-04-02", province, residentAllYear: false }],
        family: { maritalStatus: "single", dependants: [] },
        answers: { p1: partYear("276") },
        slips: [{ id: "s1", person: "p1", type: "T4AP", issuer: "Service Canada", boxes: { 20: pension } }],
      });
    // Ontario: $6,223 → 4,705.61, less 15% of $40,000 over $46,330 → 35,033.10.
    expect(amount(senior("ON", "40000"), "p1", "ON428.10")).toBe("3960.57");
    // Manitoba's threshold is much lower: $3,728 → 2,818.98, less 15% of $25,000 over $27,749 → 20,982.81.
    expect(amount(senior("MB", "25000"), "p1", "MB428.10")).toBe("2216.4");
  });

  it("prorate a provincial caregiver amount's base and maximum, then subtract the dependant's net income", () => {
    const caregiver = (province: string) =>
      alone(province, {
        ...partYear("219"),
        spouseNetIncome: "0",
        hasInfirmDependant: true,
        infirmDependants: "1",
        infirmDependantIncome: "15000",
        infirmDependantHome: "with_you",
      });
    // 219 days is 60%: Ontario's $26,562 → 15,937.20 less $15,000, under the maximum $6,008 → 3,604.80.
    expect(amount(caregiver("ON"), "p1", "ON428.17")).toBe("937.2");
    // New Brunswick chooses between its two amounts once both are prorated: the caregiver amount, $25,781 → 15,468.60
    // less $15,000, over the infirm dependant amount, $14,124 → 8,474.40 less $15,000, which is nothing.
    expect([amount(caregiver("NB"), "p1", "NB428.29"), amount(caregiver("NB"), "p1", "NB428.17")]).toEqual(["468.6", "0"]);
  });

  it("prorate the British Columbia caregiver amount once, less the spouse amount claimed", () => {
    // 219 days is 60% of the year: line 3 of the worksheet is $5,659 → 3,395.40 at most, from $24,810 → 14,886 less
    // $9,000; the spouse amount, $12,181 → 7,308.60 less $9,000, is nothing.
    const infirmSpouse = alone("BC", { ...partYear("219"), spouseNetIncome: "15000", spouseIncomeWhileResident: "9000", spouseInfirm: true });
    expect([amount(infirmSpouse, "p1", "BC428.20"), amount(infirmSpouse, "p1", "BC428.24")]).toEqual(["0", "3395.4"]);
  });

  it("test family income on both returns' incomes for the year, while the spouse amount takes off the income on their days", () => {
    // In Saskatchewan for 100 days with $90,000 of net income; the spouse lived here all year on $60,000, $20,000 of it
    // on those days. One child, $300 of activity fees.
    const evaluation = new Evaluation(rules, {
      year: 2025,
      people: [
        { id: "p1", name: "Alex", role: "self", birthDate: "1985-04-02", province: "SK", residentAllYear: false },
        { id: "p2", name: "Sam", role: "spouse", birthDate: "1986-09-15", province: "SK" },
      ],
      family: { maritalStatus: "married", dependants: [{ id: "d1", name: "Jamie", birthDate: "2015-04-04" }] },
      answers: { p1: { ...partYear("100"), spouseIncomeWhileResident: "20000", childActivityFees: "300" }, p2: { childActivityFees: "0" } },
      slips: [
        { id: "s1", person: "p1", type: "T4", issuer: "Prairie Grain", boxes: { 14: "90000" } },
        { id: "s2", person: "p2", type: "T4", issuer: "Prairie Grain", boxes: { 14: "60000" } },
      ],
    });
    // SK479 lines 1 to 6: the incomes of both returns, $150,000, over $120,000: no active families benefit.
    expect([amount(evaluation, "p1", "SK479.6"), amount(evaluation, "p1", "SK479.8")]).toEqual(["150000", "0"]);
    // The spouse amount, its $21,440 base → 5,873.97 less the $20,000 of those days, is nothing.
    expect(amount(evaluation, "p1", "SK428.13")).toBe("0");
  });

  it("prorate the provincial amounts transferred to them, while the schedule shows the whole transfer", () => {
    // 183 days in Canada; a spouse of 67 who lived here all year with no income transfers their British Columbia age
    // amount, $5,799.
    const evaluation = new Evaluation(rules, {
      year: 2025,
      people: [
        { id: "p1", name: "Alex", role: "self", birthDate: "1985-04-02", province: "BC", residentAllYear: false },
        { id: "p2", name: "Sam", role: "spouse", birthDate: "1958-09-15", province: "BC" },
      ],
      family: { maritalStatus: "married", dependants: [] },
      answers: { p1: { ...partYear("183"), childTuitionTransfer: "2000", childProvincialTuitionTransfer: "2000" }, p2: {} },
      slips: [],
    });
    expect(amount(evaluation, "p1", "BCS2.12")).toBe("5799");
    // 5,799 × 183 / 365 and 2,000 × 183 / 365.
    expect([amount(evaluation, "p1", "BC428.44"), amount(evaluation, "p1", "BC428.43")]).toEqual(["2907.44", "1002.74"]);
  });
});

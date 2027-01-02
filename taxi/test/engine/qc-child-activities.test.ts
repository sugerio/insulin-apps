import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Quebec's tax credit for children's activities (TP-1 line 462, point 25) has one limit for a couple: $500 for each
// child, for the fees of both spouses together (Taxation Act 1029.8.66.9 (a): "the aggregate of the individual's
// eligible expenses for the year and, if applicable, those of the individual's eligible spouse"), and the two spouses
// together get no more than one would with all of them (1029.8.66.10). When both Quebec returns are prepared here and
// their fees together are more than the limit, each claims a share of it in proportion to its fees, as Nova Scotia's
// and Prince Edward Island's credits do (ca-couple-claims.test.ts). SUG-14665, from SUG-14625's figures (AF6). The
// golden cases of ca-2026 (qc-couple-child-activities-*, qc-child-activities-spouse-not-prepared-here) hold the
// amounts; this file checks both years, both orders, the rounding and the other ways in. Fictional people.

/** Julien and Sofia, both Quebec returns prepared here, two children born 2014 and 2017: $1,000 of fees between them. */
const couple = "ca-2026/qc-couple-child-activities-over-cap";

function evaluate(change: (input: EngineInput) => void, year: 2025 | 2026) {
  const input = structuredClone(goldenInput(couple));
  input.year = year;
  change(input);
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  evaluation.result();
  const value = (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null;
  return { evaluation, value };
}

/** Each return's credit, with Julien's fees and Sofia's. */
function credits(julien: string, sofia: string, year: 2025 | 2026, change: (input: EngineInput) => void = () => {}) {
  const { value } = evaluate((input) => {
    input.answers.p1!.childActivityFees = julien;
    input.answers.p2!.childActivityFees = sofia;
    change(input);
  }, year);
  return [value("p1", "QC.childActivities"), value("p2", "QC.childActivities")];
}

/** Julien alone: his spouse's return isn't prepared here. */
const alone = (input: EngineInput) => {
  input.people = input.people.filter((each) => each.id === "p1");
  input.slips = input.slips.filter((each) => each.person === "p1");
  delete input.answers.p2;
  Object.assign(input.answers.p1!, { spouseNetIncome: "30000", qcSpouseInQuebec: true });
};

describe("Quebec's children's activities credit (line 462, point 25): one limit per child for a couple", () => {
  for (const year of [2025, 2026] as const) {
    it(`shares the couple's $500 a child in proportion to each spouse's fees, in either order (${year})`, () => {
      // $800 each for two children: each return claims $500 of the $1,000, and 20% of it.
      expect(credits("800", "800", year)).toEqual(["100", "100"]);
      // $700 and $500: 583.33 and the rest of the $1,000, 416.67; 20% of each.
      expect(credits("700", "500", year)).toEqual(["116.67", "83.33"]);
      expect(credits("500", "700", year)).toEqual(["83.33", "116.67"]);
      // One child (born 2017): $500 between them.
      const oneChild = (input: EngineInput) => (input.family.dependants = input.family.dependants.filter((each) => each.id === "d2"));
      expect(credits("400", "400", year, oneChild)).toEqual(["50", "50"]);
      expect(credits("600", "200", year, oneChild)).toEqual(["75", "25"]);
    });

    it(`counts each return's own fees while the two together are within the limit (${year})`, () => {
      expect(credits("300", "400", year)).toEqual(["60", "80"]);
      // At the limit, not over it.
      expect(credits("600", "400", year)).toEqual(["120", "80"]);
    });

    it(`gives the whole limit to the return with fees when the other has none (${year})`, () => {
      expect(credits("0", "1200", year)).toEqual(["0", "200"]);
      expect(credits("1200", "0", year)).toEqual(["200", "0"]);
      expect(credits("800", "0", year)).toEqual(["160", "0"]);
      // Nothing on either return: nothing to share.
      expect(credits("0", "0", year)).toEqual(["0", "0"]);
    });

    it(`gives nothing without a child of the ages the credit is for (${year})`, () => {
      // Children born in the year before and in the year: under 6 at the end of it.
      const young = (input: EngineInput) =>
        input.family.dependants.forEach((each, index) => (each.birthDate = `${year - index}-03-01`));
      expect(credits("800", "800", year, young)).toEqual(["0", "0"]);
    });

    it(`rounds the person preparing's share and gives the spouse the rest, never more than the limit together (${year})`, () => {
      // One child: shares of 166.666… and 333.333…: 166.67, and 500 − 166.67 = 333.33; credits 33.33 and 66.67.
      const oneChild = (input: EngineInput) => (input.family.dependants = input.family.dependants.filter((each) => each.id === "d1"));
      expect(credits("500", "1000", year, oneChild)).toEqual(["33.33", "66.67"]);
      expect(credits("1000", "500", year, oneChild)).toEqual(["66.67", "33.33"]);
      // Shares of 250.005 and 249.995: the person preparing's 250.01, the spouse's 249.99; 20% of each is 50.
      expect(credits("500.01", "499.99", year, oneChild)).toEqual(["50", "50"]);
      // Shares of 50.025 and 449.975: 50.03, and 500 − 50.03 = 449.97 (not 449.98, which would give 90 and a cent too
      // many); credits 10.01 and 89.99.
      expect(credits("100.05", "899.95", year, oneChild)).toEqual(["10.01", "89.99"]);
      // Sofia preparing, Julien her spouse: her share is the one rounded, 449.975 to 449.98, and his the rest, 50.02.
      const sofiaPreparing = (input: EngineInput) => {
        oneChild(input);
        input.people[0]!.role = "spouse";
        input.people[1]!.role = "self";
      };
      expect(credits("100.05", "899.95", year, sofiaPreparing)).toEqual(["10", "90"]);
      // Every pair over the limit adds up to 20% of it, $200 for two children, to the cent.
      for (const [julien, sofia] of [
        ["333.33", "777.77"],
        ["1000.01", "0.01"],
        ["0.03", "1000"],
        ["612.34", "543.21"],
        ["999.99", "999.98"],
      ] as const) {
        const [first, second] = credits(julien, sofia, year);
        expect(Number(first) + Number(second), `${julien} and ${sofia}`).toBeCloseTo(200, 10);
      }
    });

    it(`gives each return its own limit with a spouse outside Quebec, or whose return isn't prepared here (${year})`, () => {
      // Sofia in Ontario files no TP-1: Julien's own $1,000 limit.
      const ontario = evaluate((input) => {
        input.people[1]!.province = "ON";
        input.answers.p1!.childActivityFees = "1000";
        input.answers.p2!.childActivityFees = "800";
      }, year);
      expect(ontario.value("p1", "QC.couple")).toBe("0");
      expect(ontario.value("p1", "QC.childActivities")).toBe("200");
      // Sofia's TP-1 not prepared here: Taxi can't see what it claims, and the help says it counts in the same limit.
      const notHere = evaluate((input) => (alone(input), (input.answers.p1!.childActivityFees = "1000")), year);
      expect(notHere.value("p1", "QC.couple")).toBe("0");
      expect(notHere.value("p1", "QC.childActivities")).toBe("200");
      const over = evaluate((input) => (alone(input), (input.answers.p1!.childActivityFees = "1200")), year);
      expect(over.value("p1", "QC.childActivities")).toBe("200");
    });

    it(`gives neither return anything over the family income limit (${year})`, () => {
      // Sofia's $150,000 of employment takes the family income over $168,470 (2025) or $171,925 (2026).
      expect(
        credits("800", "800", year, (input) =>
          input.slips.push(
            { id: "s3", person: "p2", type: "T4", issuer: "Atelier Fictif inc.", boxes: { 14: "150000.00", 24: "150000.00", 26: "150000.00" } },
            { id: "s4", person: "p2", type: "RL1", issuer: "Atelier Fictif inc.", boxes: { A: "150000.00", G: "150000.00", I: "150000.00" } },
          ),
        ),
      ).toEqual(["0", "0"]);
    });

    it(`says the limit is the couple's, a spouse whose return isn't prepared here included (${year})`, () => {
      const help = rulesFor("ca", year)!.questions.get("childActivityFees")!.help!;
      expect(help).toContain("For each child, you and your spouse or partner together count at most your province's limit");
      expect(help).toContain(`$500 in Nova Scotia; $500 in Quebec, for a child born from ${year - 16} to ${year - 6};`);
      // A spouse in another province shares no limit, as the Ontario case above gives and the Docs say.
      expect(help).toContain("$1,000 in Prince Edward Island). A spouse or partner who lives in another province or territory has their own limit.");
      expect(help).toContain("Enter only the part you claim on this return");
      expect(help).toContain("If your spouse's or partner's return isn't prepared here, what they claim counts in the same limit: this app can't see it.");
      expect(help).not.toContain("A couple can split them");
    });
  }
});

import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenText } from "../../scripts/rules-source.ts";

// Golden cases: an input and the expected lines, one JSON file each under test/golden/<country>-<year>/. A new
// year or a new case adds files here, not test code. Every expected line must match to the cent, and be complete, and
// every line of the rules must be non-zero in at least one golden case, so no line goes untested. Each file is stored
// in the golden form (`goldenText`, scripts/rules-source.ts), which `npm run golden` writes. A case of something the
// app doesn't prepare (`refused`) gives each return's messages, and its expected lines may be null: not worked out.

const ROOT = resolve(import.meta.dirname, "../golden");

interface Golden {
  about: string;
  input: { year: number; family?: { dependants?: { id: string }[] } };
  expected: Record<string, Record<string, string | null>>;
  /** What each return says this app doesn't prepare (unsupported() reasons): it isn't printed. */
  refused?: Record<string, string[]>;
}

/** Lines no golden case makes non-zero, and why that is fine. Every other line must be non-zero in at least one. */
const ALWAYS_ZERO: Record<string, string> = {
  "SCOPE.departure": "property deemed sold on leaving Canada is not handled: the line is zero or says so",
  "SCOPE.died": "a return for someone who has died is not prepared, in Canada or the United States: the line is zero or says so (died-*.json)",
  "SCOPE.crypto": "crypto-assets sold, traded, spent or given away are not worked out: the line is zero or says so (crypto-*.json)",
  "QC.scope": "the Quebec return's cases this app doesn't handle: the line is zero or says so",
  "QCD.check": "Schedule D answers that don't fit together: the line is zero or says so",
  "QC.newMeasures": "Quebec's measures for 2026 this app doesn't handle yet (farming or fishing income and the health services fund, the transfer duties credit): zero, or says so (test/engine/qc-2026.test.ts)",
  // United States: each SCOPE line is zero, or says what isn't handled (test/engine/us-scope.test.ts checks each says so).
  "SCOPE.return": "situations the US return doesn't handle yet: zero, or says so",
  "SCOPE.residency": "a nonresident or dual-status alien: zero, or says so",
  "SCOPE.widowed": "a spouse who died in 2025: zero, or says so",
  "SCOPE.kiddie": "the kiddie tax: zero, or says so",
  "SCOPE.care": "a household employee (Schedule H), or 2024 care paid in 2025: zero, or says so",
  "DEP.careAccountOver": "care a dependent care account paid for someone, more than their care: zero, or SCOPE.care says so (test/engine/care-account.test.ts)",
  "SCOPE.otherIncome": "other income (unemployment, rent and the like): zero, or says so",
  "SCOPE.investments": "1099-B summaries that need Form 8949: zero, or says so",
  "SCOPE.retirement": "Forms 1099-R this app doesn't work out: zero, or says so",
  "US.ownBrokerUnsupported": "one person's 1099-B summaries that need Form 8949: zero, or says so",
  "US.ownRetirementScope": "one person's Forms 1099-R this app doesn't work out: zero, or says so",
  "SA.8b": "mortgage interest not on a Form 1098: zero, or says so",
  "US.hsaScope": "the HSA cases this app doesn't work out (money not spent on medical expenses, the unusual cases asked together): zero, or says so (test/engine/us-2025.test.ts)",
  "SCOPE.communityProperty": "community property this app doesn't divide (Form 8958): zero, or says so (cp-*.json)",
  "US.cpMarried": "a married person's community property questions: zero, or says so (cp-*.json)",
  "US.cpPartnerScope": "a registered domestic partner with a home in California, Nevada or Washington: zero, or says so (cp-registered-partner-*.json)",
  "SCOPE.marketplace": "advance payments of the premium tax credit (Form 8962): zero, or says so (marketplace-advance.json)",
  "SCOPE.digitalAssets": "digital assets sold, or received as income other than wages or business income: zero, or says so (digital-assets-*.json)",
  "SCOPE.foreign": "living outside the United States, what isn't handled (Canadian funds and pensions, another country's income): zero, or says so (test/engine/us-abroad.test.ts)",
  "US.ownForeignScope": "one person's foreign situations this app doesn't work out: zero, or says so",
  "SCOPE.feie": "the foreign earned income exclusion cases this app doesn't work out (part of 2025, with qualified dividends or capital gains, the AMT): zero, or says so (test/engine/us-abroad.test.ts)",
  "US.ownFeieScope": "one person's qualifying period of part of 2025: zero, or says so",
  "F1116G.16": "a loss in the passive category reducing general income: passive income is never less than its share of the deductions unless the deductions are more than all of the gross income, and then the tax is 0",
  "SCOPE.ftc": "Form 1116 cases this app doesn't work out (1099 foreign tax with Canadian tax, itemizing, interest expense, qualified dividends outside the exception, the AMT): zero, or says so (test/engine/us-abroad.test.ts)",
  // California: each CALSCOPE line is zero, or says what the California return doesn't handle (test/engine/california.test.ts).
  "CALSCOPE.return": "situations the California return doesn't handle yet: zero, or says so",
  "CALSCOPE.residency": "a nonresident or part-year resident of California (Form 540NR): zero, or says so",
  "CALSCOPE.withholding": "state tax withheld for another state: zero, or says so",
  "CALSCOPE.coverage": "the health coverage penalty (FTB 3853): zero, or says so",
  "CALSCOPE.youngChild": "the Young Child Tax Credit with no earned income: zero, or says so",
  "CALSCOPE.hsa": "medical expenses paid from an HSA by a California itemizer (Schedule CA, Part II, line 4): zero, or says so",
  // New York: each NYSCOPE line is zero, or says what the New York return doesn't handle (test/engine/new-york.test.ts).
  "NYSCOPE.return": "situations the New York return doesn't handle yet: zero, or says so",
  "NYSCOPE.residency": "a nonresident or part-year resident of New York (Form IT-203): zero, or says so",
  "NYSCOPE.locality": "a part-year New York City or Yonkers resident, or spouses in different places: zero, or says so",
  "NYSCOPE.adjustments": "other New York additions and subtractions (Form IT-225): zero, or says so",
  "NYSCOPE.withholding": "state or local tax withheld for another state or place, or New York tax on a 1099-INT, 1099-DIV or 1099-NEC: zero, or says so",
  "NYSCOPE.mctmt": "self-employment earnings inside and outside the MCTMT zones (Form IT-203-A): zero, or says so",
  "NYSCOPE.realProperty": "the real property tax credit (Form IT-214): zero, or says so",
  "NYS.ownOtherLocalTax": "local tax withheld for a place other than New York City or Yonkers: zero, or NYSCOPE.withholding says so",
  "NYS.own1099Withheld": "New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC, which no New York form takes to line 72: zero, or NYSCOPE.withholding says so",
  "T1.46910": "the personal support workers tax credit (2026): zero, or says it isn't handled yet (test/engine/ca-2026.test.ts)",
  // A state's return Taxi prepares (2026, state-returns.yaml): each ST.scope line is zero, or says what that return doesn't
  // handle (test/engine/state-machinery.test.ts).
  "ST.scope": "situations the return of a state Taxi prepares doesn't handle: zero, or says so",
  "ST.scopeSpouse": "spouses filing jointly who lived in two states: zero, or says so",
  "ST.scopeResidency": "a part-year resident or nonresident of the state: zero, or says so",
  "ST.scopeOtherState": "wages or state tax withheld for another state: zero, or says so",
};

/** A pattern that matches exactly these line ids. */
const only = (...ids: string[]) => new RegExp(`^(${ids.map((id) => id.replaceAll(".", "\\.")).join("|")})$`);

/**
 * Lines a year's golden cases don't test yet, by folder, and why. Each goes with the build that brings the year's cases
 * for them; or, for a line 2026 shares with 2025, is tested in us-2026 only, where nothing exempts it: the year in focus
 * is 2026, and a fix of a shared rule brings no new 2025 case (Chengjun Yuan's decision of 2026-12-23, SUG-9168).
 */
const NOT_YET: Record<string, { lines: RegExp; why: string }> = {
  "us-2025": {
    // Form 8960 line 9b (SUG-8957): non-zero in us-2026's f8960-9b-nyc.json and f8960-9b-salt-cap.json; 2025's rows of
    // them are printed from those cases a year back in us-forms.test.ts.
    lines: only("F8960.9b", "F8960.9d", "F8960.11"),
    why: "lines 2026 shares with 2025, whose golden cases are us-2026's",
  },
  // US 2026 (SUG-4236, the figures): these lines are non-zero only in the cases of SUG-4237, the law's changes for 2026,
  // whose new care credit rate and floor on gifts change every care and gift case (Figures: US federal 2026, SUG-4230,
  // §4); and in the 2026 counterparts of the us-2025 cases added after SUG-4230's figures (HSAs, Foster Youth with a
  // spouse, Form W-7, Marketplace coverage, community property), which still need their 2026 figures.
  // test/engine/us-2026.test.ts shows community property's branches in 2026.
  "us-2026": {
    lines: only(
      // SUG-4237's cases: child and dependent care, federal and the states'
      ...["DEP.careDisabled", "US.careEarnedSpouse", "US.careTaxableSelf", "F1040.1e", "S3.2"],
      ...["F2441.3", "F2441.6", "F2441.9a", "F2441.11", "F2441.13", "F2441.14", "F2441.26", "F2441.31"],
      ...["F3506.3", "F3506.6", "F3506.8", "F3506.10", "F3506.12", "F540.40", "F540.62"],
      ...["IT216.3b", "IT216.5", "IT216.8", "IT216.11", "IT216.14", "IT216.23", "IT216.24", "IT216.25"],
      ...["NYS.nycCareShare", "IT201.48", "IT201.64"],
      // SUG-4237's cases: gifts, and the itemized and education cases that bring them
      ...["US.ownGifts", "US.ownCashGifts", "US.ownNoncashGifts", "SA.11", "SA.12", "SA.14", "IT196.7", "IT196.16", "IT196.17", "IT196.19"],
      ...["US.ownPersonalPropertyTax", "SA.5c", "US.tuitionStatements"],
      // the us-2025 cases added after SUG-4230's figures
      ...["US.hsaShared", "F8889.14a", "F8889.14c", "F8889.15", "CAL.fosterYouthSpouse", "CAL.fosterYouthBoth", "DEP.w7"],
      ...["US.marketplace", "US.marketplaceAdvance", "US.cpPartners", "US.cpEarlier"],
      // a dependant's lifetime learning credit on an ITIN applied for with no other benefit claimed for them (SUG-8920 item 2)
      "DEP.llcItinAlone",
      // New York's plan limit with a carryover (SUG-8394), non-zero in us-2025's ny-hoh-carryover-* cases
      "NYS.carePlanLimit",
    ),
    why: "SUG-4237's cases, and the 2026 counterparts of the us-2025 cases added after SUG-4230's figures",
  },
};

for (const folder of readdirSync(ROOT, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
  const [country, year] = folder.split("-") as [Country, string];
  const rules = rulesFor(country, Number(year))!;
  const goldens = readdirSync(join(ROOT, folder))
    .filter((name) => name.endsWith(".json"))
    .map((file) => {
      const text = readFileSync(join(ROOT, folder, file), "utf8");
      return { file, text, golden: JSON.parse(text) as Golden };
    });

  describe(`golden cases ${folder}`, () => {
    for (const { file, golden } of goldens) {
      it(`${file}: ${golden.about}`, () => {
        const evaluation = new Evaluation(rules, golden.input);
        for (const [personId, lines] of Object.entries(golden.expected)) {
          const actual = Object.fromEntries(Object.keys(lines).map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null]));
          expect(actual).toEqual(lines);
          for (const [id, value] of Object.entries(lines)) if (value !== null) expect(evaluation.line(personId, id).status, id).toBe("complete");
        }
        const result = evaluation.result();
        for (const [personId, refused] of Object.entries(golden.refused ?? {})) {
          expect(result.people.find((person) => person.personId === personId)?.unhandled, personId).toEqual(refused);
        }
        // A case with lines that aren't worked out says why.
        const unworked = Object.entries(golden.expected).filter(([, lines]) => Object.values(lines).includes(null)).map(([personId]) => personId);
        for (const personId of unworked) expect(golden.refused?.[personId]?.length ?? 0, personId).toBeGreaterThan(0);
      });
    }

    it("are stored in the golden form (run npm run golden)", () => {
      for (const { file, text, golden } of goldens) expect(text, file).toBe(goldenText(golden));
    });

    it("make every line non-zero in at least one golden case", () => {
      const covered = new Set<string>();
      for (const { golden } of goldens) {
        const evaluation = new Evaluation(rules, golden.input);
        // An adult's lines on each return; a line worked out for each dependant, on each dependant.
        const dependants = (golden.input.family?.dependants ?? []).map((dependant) => dependant.id);
        for (const [id, line] of rules.lines) {
          const owners = line.each === "dependant" ? dependants : Object.keys(golden.expected);
          if (owners.some((owner) => !(evaluation.line(owner, id).value?.isZero() ?? true))) covered.add(id);
        }
      }
      const uncovered = [...rules.lines.keys()].filter((id) => !covered.has(id) && !(id in ALWAYS_ZERO) && !NOT_YET[folder]?.lines.test(id));
      expect(uncovered).toEqual([]);
    }, 60_000);
  });
}

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Formula } from "../../src/app/shared/engine/formula.ts";
import { loadRuleSet, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { RULES_ROOT, readYear } from "../../scripts/rules-source.ts";
import { STATES } from "../support/state-fixtures.ts";

// The years in the US rule texts. rules/us/2026/ extends 2025 and keeps most of its texts, so a text a person reads
// writes the rule set's years as {year}, {nextYear} and {lastYear} (withYears, engine/rules.ts): 2026 then says 2026
// where 2025 says 2025. A text naming what moves by year in other ways (a birth date, an ITIN's three years, the two
// years a qualifying surviving spouse's spouse died in) is written again in the 2026 file that overrides its entry.

const rules2025 = rulesFor("us", 2025)!;
const rules2026 = rulesFor("us", 2026)!;

/** The unsupported() reasons of a formula. */
function reasons(formula: Formula): string[] {
  switch (formula.kind) {
    case "call": {
      const reason = formula.args[0];
      return [...(formula.name === "unsupported" && reason?.kind === "string" ? [reason.value] : []), ...formula.args.flatMap(reasons)];
    }
    case "unary":
      return reasons(formula.operand);
    case "binary":
      return [...reasons(formula.left), ...reasons(formula.right)];
    default:
      return [];
  }
}

/** Every text a person reads in a loaded rule set, by where it is, with its years written in. */
function personTexts(rules: RuleSet): [string, string][] {
  const each = (where: string, values: (string | undefined)[]) =>
    values.filter((text): text is string => text !== undefined).map((text): [string, string] => [where, text]);
  return [
    ...[...rules.params.values()].flatMap((param) => each(`params.${param.id}`, [param.label])),
    ...[...rules.lines.values()].flatMap((line) => each(`lines.${line.id}`, [line.label, ...reasons(line.formula)])),
    ...[...rules.questions.values()].flatMap((question) =>
      each(`questions.${question.id}`, [question.ask, question.help, question.note, ...Object.values(question.optionLabels ?? {})]),
    ),
    ...[...rules.hints.values()].flatMap((hint) => each(`hints.${hint.id}`, [hint.title, hint.text, hint.amount?.label, hint.effectLabel])),
    ...[...rules.slips.values()].flatMap((slip) => each(`slips.${slip.id}`, [slip.title, slip.about, slip.name, ...Object.values(slip.boxes)])),
    ...rules.formsToAdd.flatMap((form) => each(`formsToAdd.${form.id}`, [form.form, form.why])),
    ...rules.notes.flatMap((note) => each(`notes.${note.id}`, [note.text])),
    ...rules.formsNotOut.flatMap((form) => each(`formsNotOut.${form.id}`, [form.title])),
    ...each("residency", [rules.residency]),
    ...each("reading", [rules.reading.documents, ...rules.reading.notes]),
  ];
}

/** The text of a rule set at `where` (`questions.hasWages`), each kind of text joined in order. */
const at = (rules: RuleSet, where: string) =>
  personTexts(rules)
    .filter(([place]) => place === where)
    .map(([, text]) => text)
    .join(" | ");

/** Each year in a text a year on: 2025 is 2026, and 2024 is 2025. */
const yearOn = (text: string) => text.replace(/\b20\d\d\b/g, (year) => String(Number(year) + 1));

describe("the year in the US rule texts", () => {
  it("reads 2026 in the 2026 rules where the 2025 rules read 2025, and 2025 for last year where they read 2024", () => {
    const picks = [
      "questions.hasWages", // A Form W-2 from each employer you worked for in {year}.
      "questions.hasHsa", // … opened one by April 15, {nextYear} for {year} …
      "questions.estimatedPayments", // … any {lastYear} refund you applied to {year} …
      "questions.hasLossCarryover", // A capital loss carried over from {lastYear}
      "questions.monthsWithYou", // a dependant's
      "questions.priorYearCare",
      "questions.caPaidRent", // California's (states/ca/ keeps it)
      "questions.nyLocality",
      "hints.estimatedTaxPenalty",
      "slips.SSA",
      "formsToAdd.FBAR",
      "params.feieDays",
      "lines.F2441.13", // Benefits carried over from {lastYear} …
      "lines.F2441.14", // … carried forward to {nextYear}
      "lines.SCOPE.widowed", // an unsupported() reason
      "lines.US.ownFeieScope",
      "lines.NYSCOPE.locality",
    ];
    for (const where of picks) {
      const before = at(rules2025, where);
      expect(before, where).toMatch(/\b202[456]\b/);
      expect(at(rules2026, where), where).toBe(yearOn(before));
    }
    expect(rules2025.questions.get("hasWages")!.help).toBe("A Form W-2 from each employer you worked for in 2025.");
    expect(rules2026.questions.get("hasWages")!.help).toBe("A Form W-2 from each employer you worked for in 2026.");
    // The community property screen's texts were written with the year from the start (SUG-4241).
    expect(rules2026.questions.get("partnerNotMarried")!.ask).toBe("On December 31, 2026, you and the spouse or partner in your Profile were not married to each other");
  });

  it("leaves no 2025, 2024 or 2023 written in a text of the 2026 rules but the years the law fixes and those 2026 writes itself", () => {
    // Read a century on, every year a text writes as {year}, {nextYear} or {lastYear} moves with it: a text that still
    // names 2025, 2024 or 2023 has it written in.
    const later = loadRuleSet({ ...compiledRulesFor("us", 2026)!, year: 2126 });
    const written = personTexts(later).filter(([, text]) => /\b202[345]\b/.test(text));
    // And each state's own, in its fixture (test/support/states/<code>.ts, `writtenYears`): California's alimony question
    // and Massachusetts's gifts line.
    const states = STATES.flatMap((state) => Object.keys(state.writtenYears ?? {}));
    expect(written.map(([where]) => where).sort()).toEqual([
      ...states,
      "questions.dependantTin", // an ITIN not used for 2023, 2024 or 2025 has expired
      "questions.hasCarLoan", // a loan taken out after 2024 (Schedule 1-A, Part IV): the law's date
      "questions.spouseDiedIn2023Or2024", // Your spouse died in 2024 or 2025
      "questions.tin",
    ].sort());
    expect(at(later, "questions.hasCarLoan")).toContain("on a loan you took out after 2024 to buy a new car");
    // In 2026 itself, a text that reads 2025 says last year.
    expect(personTexts(rules2026).some(([, text]) => /\b2025\b/.test(text))).toBe(true);
  });

  it("names 2026's years where they move in other ways: an ITIN's three years, a surviving spouse's two, a birth date", () => {
    for (const id of ["tin", "dependantTin"]) {
      expect(rules2025.questions.get(id)!.help, id).toContain("An ITIN not used on a federal tax return for 2022, 2023 or 2024 has expired");
      expect(rules2026.questions.get(id)!.help, id).toContain("An ITIN not used on a federal tax return for 2023, 2024 or 2025 has expired");
    }
    expect(rules2025.questions.get("spouseDiedIn2023Or2024")!.ask).toBe("Your spouse died in 2023 or 2024");
    expect(rules2026.questions.get("spouseDiedIn2023Or2024")!.ask).toBe("Your spouse died in 2024 or 2025");
    expect(rules2025.lines.get("US.ownBoxes")!.label).toBe("This person's boxes on line 12d (born before January 2, 1961; blind)");
    expect(rules2026.lines.get("US.ownBoxes")!.label).toBe("This person's boxes on line 12d (born before January 2, 1962; blind)");
    expect(rules2026.lines.get("US.eicAge")!.source).toContain("born after December 31, 1961, and before January 2, 2002");
    expect(rules2026.lines.get("SCOPE.kiddie")!.source).toContain("born on January 1, 2003, you are 24 at the end of 2026");
    expect(rules2026.lines.get("US.aotcNoRefund")!.source).toContain("born on January 1, 2009, you are 18; on January 1, 2003, 24");
    expect(rules2026.lines.get("US.qss")!.source).toContain("spouse died in 2024 or 2025");
  });

  it("writes the years in the source notes 2026 keeps from 2025 where they state the year of the return", () => {
    // A line's or a param's source is printed beside its amount on the worksheet and under it in how it was worked out.
    // One that states a year of the return writes it as {year}; one that cites a document by its year keeps it.
    const sources = [
      ["lines.US.tableRow", "2026 Tax Table: rows of $5"],
      ["lines.QDW.22row", "2026 Tax Table, as US.tableRow"],
      ["lines.F8889.7", "$1,000 if 55 or older at the end of 2026"],
      ["lines.DEP.ageTest", "under 19 at the end of 2026"],
      ["lines.US.careAsked", "lived with you more than half of 2026"],
      ["lines.US.ownIncomeTaxes", "withheld and paid in 2026"],
      ["params.hsaCatchUp", "$1,000 if 55 or older at the end of 2026"],
      ["params.feieDays", "fall within your 2026 tax year (365)"],
      ["params.eicRateInOneChild", "The 2026 EIC Table: 34%"],
    ] as const;
    const source = (rules: RuleSet, where: string) => (where.startsWith("params.") ? rules.params.get(where.slice(7))!.source : rules.lines.get(where.slice(6))!.source!);
    for (const [where, text] of sources) {
      expect(source(rules2026, where), where).toContain(text);
      expect(source(rules2025, where), where).toContain(text.replace("2026", "2025"));
    }
    // A source that quotes a figure 2026 changes, or a birth date, is written again in the 2026 file (its formula 2025's).
    const rewritten = [
      ["lines.F8889.3", "$4,300 for self-only coverage, $8,550 for family coverage, eligible all of 2025", "$4,400 for self-only coverage, $8,750 for family coverage, eligible all of 2026"],
      ["lines.F8889.6", "(line 3, $8,550,", "(line 3, $8,750,"],
      ["lines.US.iraPhaseOutStart", "$79,000 single", "$81,000 single"],
      ["lines.DEP.qualifyingRelative", "gross income under $5,200", "gross income under $5,300"],
      ["lines.DEP.careDependant", "gross income of $5,200 or more", "gross income of $5,300 or more"],
      ["lines.F2441.21", "line 21: $5,000; $2,500", "line 21: $7,500; $3,750"],
      ["lines.SA.saltLimit", "$40,000 less 30% of modified AGI", "$40,400 less 30% of"],
      ["lines.S1A.36a", "born before January 2, 1961", "born before January 2, 1962"],
      ["lines.S1A.36b", "before January 2, 1961", "before January 2, 1962"],
      ["lines.US.eicTableEarned", "The 2025 EIC Table", "The draft 2026 EIC Table"],
      ["lines.NYS.ownAge59Before", "59½ before January 1, 2025 (born before July 1965)", "59½ before January 1, 2026 (born before July 1966)"],
      // California's, in its 2026 folder (states/ca/; review finding F5 of PR #89)
      ["lines.CAL.ownSenior", "January 1, 2026, you are considered to be age 65 on December 31, 2025", "January 1, 2027, you are considered to be age 65 on December 31, 2026"],
      ["lines.SP.22", "born on January 1, 2002, you are considered to be age 24 at the end of 2025", "January 1, 2003, someone is considered to be age 24 at the end of 2026"],
      ["lines.CAL.eitcAge", "born on or before January 1, 2008", "born on or before January 1, 2009"],
      ["lines.F540.9box", "65 or older by December 31, 2025", "65 or older by December 31, 2026"],
      ["lines.F540.99", "applied to 2026 estimated tax", "applied to 2027 estimated tax"],
      ["lines.SCA.7C", "the $40,000 limit", "($40,400 for 2026)"],
      ["lines.CAL.eitcIncomeTests", "federal AGI under $32,901", "federal AGI under $34,051"],
    ] as const;
    for (const [where, before, after] of rewritten) {
      expect(source(rules2025, where), where).toContain(before);
      expect(source(rules2026, where), where).toContain(after);
      expect(compiledRulesFor("us", 2026)!.lines[where.slice(6)]!.formula, where).toBe(compiledRulesFor("us", 2025)!.lines[where.slice(6)]!.formula);
    }
    expect(source(rules2026, "lines.NYS.ownAge59During")).toBe("Instructions, line 29: if you became 59½ during 2026, only the amount you received after");
    // Citations keep their year.
    expect(rules2026.lines.get("US.cpState")!.source).toContain("Pub. 555 (Rev. December 2024)");
  });

  it("changes the formulas of the law's changes for 2026 only", () => {
    // A line is written again in rules/us/2026/ for its words (a year, a figure, a birth date in its label, source or
    // unsupported() reasons), or for a change of the law for 2026 (Figures: US federal 2026, SUG-4230 §2). Every other
    // line works out what 2025's does. F6251.4 adds line 3, the limit in the 37% bracket taken back.
    // A line new in 2026 (the law's, the state machinery's, Washington's) isn't written again.
    // California's and New York's 2026 folders (states/ca/, states/ny/) are checked apart, below.
    const compiled2025 = compiledRulesFor("us", 2025)!;
    const compiled2026 = compiledRulesFor("us", 2026)!;
    const files = readYear(join(RULES_ROOT, "us", "2026")).files;
    const linesOf = (state: boolean) =>
      files
        .filter((file) => file.path.includes("/states/") === state)
        .flatMap((file) => Object.keys((file.data as { lines?: Record<string, unknown> }).lines ?? {}))
        .filter((id) => id in compiled2025.lines && id in compiled2026.lines);
    const written = linesOf(false);
    expect(written.length).toBeGreaterThan(20);
    const working = (formula: string) => formula.replace(/unsupported\(\s*"[^"]*"/g, "unsupported(\"\"");
    const changed = written.filter((id) => working(compiled2026.lines[id]!.formula) !== working(compiled2025.lines[id]!.formula));
    expect(changed.sort()).toEqual(
      [
        ...["F6251.4", "F2441.8", "US.educationAllowed", "DEP.aotc30", "DEP.llc31", "F1040.13a", "F1040.14", "SA.10", "SA.11", "SA.12", "SA.17"],
        ...["US.itemizes", "F1040.33", "F8995.11"],
        // 2026's education credits set no number for the spouse without the SSN, so 2025's timed numbers aren't read
        // (figures, SUG-9811 §3.2)
        ...["US.ownAotc30", "US.ownLlc31"],
        // a head of household's choice to itemize, which the spouse filing separately reads, with line 12f and the total
        // after the limit in the 37% bracket without line 13a (tax check SUG-12509, The fix item 1; SUG-10891)
        "US.hohItemizes",
        // the $400 minimum (line 16) gives a deduction with line 14 at 0, so a loss carried forward is asked there too
        // (SUG-10214 M1)
        "F8995.15",
        // the 30% limit's guard on gifts (SUG-8677 §8.3)
        "SA.14",
        // the 2026 Form 1099-R's box 7a and 7c, and the 1099-NEC's box 1a
        ...["US.ownIraTaxable", "US.ownPensionTaxable", "US.ownIraRollover", "US.ownPensionRollover", "US.ownEarlyDistribution", "US.ownRetirementScope", "SC.1"],
        // box 2a of code G, which New York's line 29 leaves out (incident SUG-8916 D3)
        "US.ownRothRolloverTaxable",
        // box 7a of an IRA's 1099-R: a conversion's code 2 or 7, and code G paid into an employer's plan (SUG-8977)
        ...["US.ownRothConversion", "US.ownIraToPlan"],
        // box 2a of code 4, a beneficiary's, which New York's line 29 takes by the decedent's entitlement (SUG-9141)
        "US.ownInheritedTaxable",
        // the 2026 W-2's box 12, code TP, where the qualified tips start
        "US.boxTips",
        // IRC 225(a) and 224(a): overtime up to code TT, and tips over code TP refused (tax check SUG-9231, T2 and T4)
        ...["US.ownOvertime", "S1A.4c"],
        // IRC 224(a) and 26 CFR 1.224-1(d)(1): a business's tips over box 1b of the person's Forms 1099-NEC refused, and
        // overtime in box 1d (Schedule 1-A line 18) refused (SUG-9801, for SUG-9799)
        ...["S1A.5", "S1A.14c"],
        // Form 8960 line 9b, refused over IRC 68's threshold until the Lines 9 and 10 Section 68 Limitation Worksheet is
        // worked out (SUG-8950 §D.3, SUG-8957)
        "F8960.9b",
        // the 2026 W-2's railroad retirement in box 14a and its code TA (SUG-8970 §1.1 and §2)
        "SCOPE.w2Form",
        // a disability pension's code 3, in the 2026 Form 1099-R's box 7a (SUG-8970 §5, SUG-8975)
        "SCOPE.disabilityPension",
      ].sort(),
    );
    const relabelled = written.filter((id) => compiled2026.lines[id]!.label !== compiled2025.lines[id]!.label);
    expect(relabelled.sort()).toEqual(["US.ownBoxes", "SA.14", "US.boxTips"].sort());
    // The states' own changes for 2026 (Figures: California and New York 2026, SUG-4232 §2); every other line their
    // folders write again is for its words.
    const stateChanged = linesOf(true).filter((id) => working(compiled2026.lines[id]!.formula) !== working(compiled2025.lines[id]!.formula));
    expect(stateChanged.sort()).toEqual(
      [
        // CA-3, the $5,000 exclusion of dependent care benefits: Schedule CA's add-back and FTB 3506 Part III
        ...["SCA.10C", "F3506.3"],
        // CA-4, the EITC Table's $1; CA-5, Schedule CA from Schedule A before the floor and the new limit
        ...["CAL.eitcTableEarned", "CAL.eitcTableAGI", "SCA.17A"],
        // the shared machinery's refusals in place of California's own, and the AGI limitation over 2025's amounts refused
        // (SUG-9483, the cut-off list)
        "CALSCOPE.return",
        // mortgage insurance premiums, which California doesn't allow, subtracted in Schedule CA's column B (FTB's Summary,
        // sec. 70108; SUG-9483, the cut-off list)
        "SCA.17B",
        // uniformed services retired pay and Survivor Benefit Plan annuities, subtracted on Schedule CA's line 5, column B
        // (R&TC 17132.9 and 17132.10; Figures SUG-9209 §1)
        "SCA.10B",
        // the Foster Youth Tax Credit's ages by the day before the birthday (Chengjun Yuan's decision on SUG-9324; SUG-9213)
        "CAL.ownFosterYouth",
        // California's earned income, for Schedule P line 22 and FTB 3800, with CA-3's dependent care benefits over
        // California's $5,000 (SCA.1e; SUG-9229)
        "CAL.earned",
        // NY-4, tips (line 31 in line 32); NY-5, New York's own care credit, and the city's share of it (the 2026 IT-216's
        // line 18 divides by all the expenses, SUG-9483 §4.1); NY-6, gifts after the 0.5% floor
        ...["IT201.32", "IT216.14", "NYS.nycCareShare", "IT216.24", "IT196.19"],
        // Form IT-1099-R's records for New York City or Yonkers tax too, on 2026's form (N5 of SUG-9139; SUG-9200)
        "NYS.ownRetirementSlips",
        // the shared machinery's refusals in place of New York's own residency and W-2 withholding ones
        ...["NYSCOPE.return", "NYSCOPE.withholding"],
        // a married head of household's care credit refused only with care New York counts (SUG-9483 §8 item 7)
        "NYSCOPE.care",
        // New York's own qualifying individuals, under 13 at the close of the year (SUG-9483 §4.1 item 5)
        ...["NYS.careLimit", "DEP.nyCareExpenses"],
        // Fix B's numbers for New York's care credit on line 1's qualifying individuals, not federal line 2's (incident
        // SUG-8918; Tax Law 606(c-2)(4))
        ...["DEP.nyCareNumber", "DEP.nyCareAtin", "DEP.nyCareLate", "NYS.careNumbers"],
        // No New York City or Yonkers resident tax without a New York resident's return: Form IT-203 reads Form IT-201's
        // lines (SUG-12313, IT-203-I (2026) lines 51 to 54)
        ...["NYS.nyc", "NYS.yonkers"],
        // A nonresident's separate Form IT-203 is a New York return for the Build America Bond question too (SUG-12313)
        "NYS.babAsked",
        // ... and for the rule that both spouses itemize or neither does, beside a New York resident's return (SUG-12313)
        "NYS.itemizes",
        // Form IT-201 isn't filed by someone who lived in New York for part of the year: their Form IT-203 is (SUG-12315)
        "NYS.files",
        // ... whose Form IT-196 takes the STAR credit and subtraction F off as a resident's does (SUG-12315)
        "NYS.lowersCanChange",
        // New York's resident credit, Form IT-112-R, on line 41 of a resident's Form IT-201, and IT-215's Worksheet B less it
        // (SUG-12317)
        ...["IT201.43", "IT215.13"],
      ].sort(),
    );
  });

  it("refuses a separate return over each year's own Form 6251 line 4 figure, and names that figure", () => {
    // 2025's line 4 refuses over $900,350 and 2026's over $640,200, each the figure its year's Form 6251 prints on line 4:
    // the same refusal with each year's amtSeparateAddBack, written again in 2026 for the figure in its reason (and for
    // line 3, the limit in the 37% bracket taken back, as the test above lists).
    expect([rules2025, rules2026].map((rules) => rules.params.get("amtSeparateAddBack")!.value.toString())).toEqual(["900350", "640200"]);
    expect([rules2025, rules2026].map((rules) => reasons(rules.lines.get("F6251.4")!.formula))).toEqual([
      ["Married filing separately with alternative minimum taxable income over $900,350: Form 6251 adds part of the exemption back on line 4, which this app doesn't work out"],
      ["Married filing separately with alternative minimum taxable income over $640,200: Form 6251 adds part of the exemption back on line 4, which this app doesn't work out"],
    ]);
  });
});

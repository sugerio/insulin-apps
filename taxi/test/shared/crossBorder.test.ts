import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { fromCanadianReturn, fromUsReturn } from "../../src/app/shared/crossBorder.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Each return's foreign income answers, filled from the other country's return (the golden cases' inputs).

const golden = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/${name}.json`), "utf8")) as { input: EngineInput };
const answersOf = (filled: ReturnType<typeof fromCanadianReturn>) => filled?.answers;

describe("the US return's income from Canada, from the Canadian return", () => {
  it("brings the wages and their share of the Canadian income tax, in US dollars at the IRS's 1.398", () => {
    // Ontario: 8,512.44 federal and 4,476.04 provincial tax; wages are 72,000 of 74,607.50 of total income.
    const filled = fromCanadianReturn(golden("ca-2025/capital-gains-on").input, "p1")!;
    expect(filled.rate?.value).toBe("1.398");
    expect(answersOf(filled)).toMatchObject({ hasCanadianIncome: true, canadianWages: "51502.15", canadianWagesTax: "8966.05", canadianInterest: "0", canadianDividends: "0" });
    expect(filled.amounts.find((each) => each.question === "canadianWagesTax")?.original).toBe("12534.54");
    expect(filled.complete).toBe(true);
  });

  it("takes Quebec's tax from the TP-1, less the federal abatement, and brings T5 interest and actual dividends", () => {
    // 10,122.14 federal less the 1,670.15 abatement, plus 10,113.02 on the TP-1: 18,565.01, of which wages 88,000 of 90,060.
    const filled = fromCanadianReturn(golden("ca-2025/couple-kids-qc").input, "p1")!;
    expect(answersOf(filled)).toMatchObject({
      canadianWages: "62947.07",
      canadianWagesTax: "12975.94",
      canadianInterest: "321.89",
      canadianDividends: "858.37",
      canadianQualifiedDividends: "858.37",
      canadianInvestmentTax: "303.76",
    });
    expect(filled.amounts.find((each) => each.question === "canadianWagesTax")?.from).toContain("TP-1's line 432");
  });

  it("has nothing for someone with no return in it, or with none of that income", () => {
    expect(fromCanadianReturn(golden("ca-2025/capital-gains-on").input, "someone-else")).toBeNull();
    const input = golden("ca-2025/capital-gains-on").input;
    input.slips = [];
    expect(fromCanadianReturn(input, "p1")).toBeNull();
  });
});

describe("the Canadian return's foreign income, from the US return", () => {
  it("brings W-2 wages with their share of US tax and the social security and Medicare withheld, in Canadian dollars at 1.3978", () => {
    const filled = fromUsReturn(golden("us-2025/dividends-qualified-single").input, "p1")!;
    expect(filled.rate?.value).toBe("1.3978");
    expect(answersOf(filled)).toEqual({
      hasForeignIncome: true,
      foreignEmploymentIncome: "83868",
      foreignEmploymentTax: "13221.57",
      foreignInvestmentIncome: "5591.2",
      foreignInvestmentTax: "453.71",
    });
    // Boxes 4 and 6 (3,720 and 870) are in the tax on the wages; US tax on the dividends counts up to 15% of them.
    expect(filled.amounts.find((each) => each.question === "foreignEmploymentTax")?.original).toBe("9458.84");
    expect(filled.notes.join(" ")).toContain("state's income tax");
  });

  /** Avery, a U.S. citizen living in Canada (the golden case), with a US employer's W-2 too. */
  const commuter = (boxes: Record<string, string>, answers: Record<string, string | boolean> = {}) => {
    const input = golden("us-2025/abroad-ftc-wages-interest-single").input;
    input.answers.p1 = { ...input.answers.p1, hasWages: true, w2WagesWorkInCanada: "0", ...answers };
    input.slips = [{ id: "w", person: "p1", type: "W2", issuer: "Example Tools Inc.", boxes }];
    return input;
  };

  it("caps the US tax on a U.S. citizen's US wages at what a non-citizen would pay on them alone", () => {
    // $150,000 of Canadian wages put the worldwide US tax in higher brackets; a non-citizen's tax on $50,000 of wages
    // alone, at the single rates with no standard deduction, is $5,914. Social security and Medicare tax counts too.
    const input = commuter({ 1: "50000", 2: "6000", 4: "3100", 5: "50000", 6: "725" }, { canadianWages: "150000", canadianWagesTax: "55000" });
    expect(fromUsReturn(input, "p1")!.amounts.find((each) => each.question === "foreignEmploymentTax")?.original).toBe("9739");
  });

  it("leaves out W-2 wages for work done in Canada, with their social security and Medicare tax, and says so", () => {
    // With $8,000 of Canadian tax, Form 6251 line 7 (18,694) is at most line 10 (19,167): the US return finishes.
    const input = commuter({ 1: "100000", 2: "15000", 4: "6200", 5: "100000", 6: "1450" }, { w2WagesWorkInCanada: "20000", canadianWagesTax: "8000" });
    const filled = fromUsReturn(input, "p1")!;
    expect(filled.amounts.find((each) => each.question === "foreignEmploymentIncome")?.original).toBe("80000");
    // A non-citizen's tax on the $80,000 (12,514), and 80% of the 7,650 of social security and Medicare tax (6,120).
    expect(filled.amounts.find((each) => each.question === "foreignEmploymentTax")?.original).toBe("18634");
    expect(filled.amounts.find((each) => each.question === "foreignEmploymentTax")?.from).toContain("boxes 4 and 6");
    expect(filled.notes.join(" ")).toContain("C$27,956.00 of your W-2 wages are for work done in Canada");
    expect(filled.complete).toBe(true);
  });

  it("says the US return isn't finished while it is refused for the AMT Form 1116", () => {
    // With $9,000 of Canadian tax, Form 6251 line 7 (18,694) is more than line 10 (18,167) with Form 1116: it needs an
    // AMT Form 1116, which this app doesn't prepare, so it is refused and the Canadian return's panel says "That return
    // isn't finished".
    const input = commuter({ 1: "100000", 2: "15000", 4: "6200", 5: "100000", 6: "1450" }, { w2WagesWorkInCanada: "20000" });
    expect(new Evaluation(rulesFor("us", 2025)!, input).result().people[0]!.unhandled.join(" ")).toContain("separate AMT Form 1116, which this app doesn't prepare");
    expect(fromUsReturn(input, "p1")!.complete).toBe(false);
  });

  it("caps the tax on dividends at 15% of them, and counts none on interest", () => {
    // At $500,000 of wages the US tax is far more than 15% of income: the dividends' share is capped at $1,500.
    const input = golden("us-2025/dividends-qualified-single").input;
    input.slips = input.slips.map((slip): EngineInput["slips"][number] =>
      slip.type === "DIV" ? { ...slip, boxes: { "1A": "10000" } } : { ...slip, boxes: { ...slip.boxes, 1: "500000", 5: "500000" } },
    );
    expect(fromUsReturn(input, "p1")!.amounts.find((each) => each.question === "foreignInvestmentTax")?.original).toBe("1500");
    const interestOnly = golden("us-2025/dividends-qualified-single").input;
    interestOnly.slips = [{ id: "i", person: "p1", type: "INT", issuer: "Example Bank", boxes: { 1: "1000" } }];
    expect(fromUsReturn(interestOnly, "p1")!.answers).toMatchObject({ foreignEmploymentIncome: "0", foreignInvestmentIncome: "1397.8", foreignInvestmentTax: "0" });
  });
});

import { describe, expect, it } from "vitest";
import { partApplies, possibleDuplicates } from "../../src/app/shared/progress.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

const slip = (id: string, type: string, issuer: string, boxes: Record<string, string>, personId = "alex") => ({ id, personId, type, issuer, boxes });

describe("possible duplicates", () => {
  it("flags one person's slips of one type and issuer with no box holding different amounts, receipts aside", () => {
    const flagged = possibleDuplicates(rulesFor("ca", 2025)!, [
      slip("a", "T4", "Maple Corp", { 14: "60000" }),
      // The same issuer, whatever its case and spaces, and box 14's amount written another way.
      slip("b", "T4", " maple corp", { 14: "60000.00", 22: "9000" }),
      // Box 14 differs from both above.
      slip("c", "T4", "Maple Corp", { 14: "61000" }),
      slip("d", "T4", "Maple Corp", { 22: "9000" }, "sam"),
      slip("e", "T4", "Harbour Cafe", { 14: "60000" }),
      // Two receipts can hold the same amount from the same place.
      slip("f", "MEDICAL", "Lakeview Pharmacy", { 1: "25" }),
      slip("g", "MEDICAL", "Lakeview Pharmacy", { 1: "25" }),
      // One with no amount read shares no box with any other: it may be any of them.
      slip("h", "T5", "Lakeview Credit Union", {}),
      slip("i", "T5", "Lakeview Credit Union", { 13: "1200" }),
    ]);
    expect(Object.fromEntries([...flagged].map(([id, other]) => [id, other.id]))).toEqual({ b: "a", i: "h" });
  });
});

describe("a group's parts that apply", () => {
  it("asks a part for a choice's option only while the choice applies itself, and a part for a line only while the line isn't zero", () => {
    // 2026's gifts card: the yes or no of cash gifts line 12f doesn't take is asked once there are cash gifts, and their
    // amount after a yes. A yes left on screen when the cash gifts go back to 0 doesn't keep the amount asked.
    const rules = rulesFor("us", 2026)!;
    const part = (id: string) => rules.questions.get(id)!;
    const card = (cashGifts: boolean, choice: string) => (question: string) => partApplies(rules, part(question), (id) => (id === "cashGiftsNot12f" ? choice : ""), () => cashGifts);
    expect([card(true, "")("cashGiftsNot12f"), card(true, "")("itemCashGiftsNot12f")]).toEqual([true, false]);
    expect([card(true, "yes")("cashGiftsNot12f"), card(true, "yes")("itemCashGiftsNot12f")]).toEqual([true, true]);
    expect(card(true, "no")("itemCashGiftsNot12f")).toBe(false);
    expect([card(false, "yes")("cashGiftsNot12f"), card(false, "yes")("itemCashGiftsNot12f")]).toEqual([false, false]);
    // A part asked always, and 2025's HSA amount, whose choice is always asked.
    expect(card(false, "")("itemCashGifts")).toBe(true);
    const rules2025 = rulesFor("us", 2025)!;
    expect(partApplies(rules2025, rules2025.questions.get("hsaDistributions")!, () => "yes", () => false)).toBe(true);
    expect(partApplies(rules2025, rules2025.questions.get("hsaDistributions")!, () => "no", () => true)).toBe(false);
  });
});

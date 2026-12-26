import { describe, expect, it } from "vitest";
import { maybeSameSlip, partApplies, possibleDuplicates } from "../../src/app/shared/progress.ts";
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

  it("leaves out the boxes a help tells a person to lower: a 1099-DIV's 1b and 7, a 1099-INT's 6 (#108's review finding F9)", () => {
    // hasDividends' help tells a person to leave out of box 1b the dividends not qualified for them, and of box 7 the
    // foreign tax that doesn't count; hasInterest's, of a 1099-INT's box 6: a copy as printed is still the same slip.
    const rules = rulesFor("us", 2026)!;
    expect(rules.slips.get("DIV")!.lowered).toEqual(["1B", "7"]);
    expect(rules.slips.get("INT")!.lowered).toEqual(["6"]);
    const flagged = possibleDuplicates(rules, [
      slip("edited", "DIV", "Big Broker", { "1A": "2000", "1B": "1200", 7: "30" }),
      // The same 1099-DIV as printed, uploaded again or in a broker's composite statement.
      slip("printed", "DIV", " big broker", { "1A": "2000.00", "1B": "2000", 7: "45" }),
      // A different 1099-DIV from the same payer: box 1a differs.
      slip("other", "DIV", "Big Broker", { "1A": "500", "1B": "500" }),
      // A box not lowered by any help still tells two slips apart: box 2a here.
      slip("gains", "DIV", "Index Fund", { "1A": "2000", "1B": "2000", "2A": "300" }),
      slip("gains2", "DIV", "Index Fund", { "1A": "2000", "1B": "1500", "2A": "400" }),
      slip("interest", "INT", "First Bank", { 1: "900", 6: "10" }),
      slip("interest2", "INT", "First Bank", { 1: "900", 6: "25" }),
      slip("interest3", "INT", "First Bank", { 1: "950", 6: "10" }),
    ]);
    expect(Object.fromEntries([...flagged].map(([id, other]) => [id, other.id]))).toEqual({ printed: "edited", interest2: "interest" });
    // Without the lowered boxes, an edited box 1b would hide the copy (the flag before SUG-8980).
    expect(maybeSameSlip(slip("a", "DIV", "Big Broker", { "1A": "2000", "1B": "1200" }), slip("b", "DIV", "Big Broker", { "1A": "2000", "1B": "2000" }))).toBe(false);
    expect(maybeSameSlip(slip("a", "DIV", "Big Broker", { "1A": "2000", "1B": "1200" }), slip("b", "DIV", "Big Broker", { "1A": "2000", "1B": "2000" }), ["1B"])).toBe(true);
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

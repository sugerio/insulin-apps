import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { lowestSplit, tableTax } from "../../src/app/shared/engine/evaluate.ts";
import type { BracketRow } from "../../src/app/shared/engine/rules.ts";

// The formula functions tableTax and lowestSplit (SUG-12327): a printed tax table's tax, built on a rate schedule, and the
// share of an amount the first of two columns takes for the lowest total of that tax, every whole-dollar share tried, as
// the District of Columbia's Calculation J splits line 18 (Taxi Lead's answer Q2 on SUG-11028). The table here is a
// made-up one of the same shape, worked out by hand in plain numbers.

const rows = (list: [number | null, string, number][]): BracketRow[] =>
  list.map(([upTo, rate, base]) => ({ upTo: upTo === null ? null : Dec.of(upTo), rate: Dec.from(rate), base: Dec.of(base) })) as BracketRow[];
// 5% to $20,000, then $1,000 + 7% to $80,000, then $5,200 + 9%; a table to $50,000 of $20 rows, taxed at a row's start plus
// $10, and from $30,000 plus $5.
const RATES = rows([[20000, "0.05", 0], [80000, "0.07", 1000], [null, "0.09", 5200]]);
const TABLE = { limit: Dec.of(50000), width: Dec.of(20), below: Dec.of(10), from: Dec.of(30000), above: Dec.of(5) };

function plainRate(amount: number): number {
  if (amount <= 20000) return 0.05 * amount;
  if (amount <= 80000) return 1000 + 0.07 * (amount - 20000);
  return 5200 + 0.09 * (amount - 80000);
}
const half = (amount: number) => Math.floor(amount + 0.5 + 1e-9);
function plainTable(amount: number): number {
  if (amount < 20) return 0;
  if (amount >= 50000) return half(plainRate(amount));
  const start = Math.floor(amount / 20) * 20;
  return half(plainRate(start + (start >= 30000 ? 5 : 10)));
}
function plainSplit(total: number, first: number, second: number): number {
  const equal = Math.max(0, Math.min(total, (total + first - second) / 2));
  let best = { tax: Infinity, share: 0, distance: Infinity };
  for (let share = 0; share <= total; share++) {
    const tax = plainTable(first - share) + plainTable(second - (total - share));
    const distance = Math.abs(share - equal);
    if (tax < best.tax || (tax === best.tax && distance < best.distance)) best = { tax, share, distance };
  }
  return best.share;
}
const taxOf = (amount: number) => Number(tableTax(RATES, Dec.of(amount), TABLE).toString());
const splitOf = (total: number, first: number, second: number) => Number(lowestSplit(RATES, Dec.of(total), Dec.of(first), Dec.of(second), TABLE).toString());

describe("tableTax", () => {
  it("taxes a row at its start plus `below`, from `from` plus `above`, the first row 0, and the amount itself from the limit", () => {
    // Row $1,000 to $1,019: 5% of $1,010; row $30,000: $1,000 + 7% of $10,005, to the dollar; $50,000 and over: exact.
    expect([taxOf(0), taxOf(19), taxOf(20), taxOf(1019), taxOf(29999), taxOf(30000), taxOf(49999), taxOf(50000), taxOf(50001), taxOf(-500)]).toEqual([
      0, 0, 2, 51, 1699, 1700, 3099, 3100, 3100, 0,
    ]);
    for (let amount = -100; amount < 60000; amount += 37) expect(taxOf(amount), String(amount)).toBe(plainTable(amount));
  });
});

describe("lowestSplit", () => {
  it("gives the share of every whole-dollar split with the lowest total, among equals the nearest equal amounts, then the smaller share", () => {
    let seed = 12327;
    const next = (low: number, high: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return low + (seed % (high - low + 1));
    };
    for (let each = 0; each < 60; each++) {
      const total = next(0, 9000);
      const first = next(-500, 90000);
      const second = next(-500, 90000);
      expect(splitOf(total, first, second), `${total} ${first} ${second}`).toBe(plainSplit(total, first, second));
    }
  });

  it("splits nothing of a total that is 0 or less, and only whole dollars of one with cents", () => {
    expect(splitOf(0, 40000, 10000)).toBe(0);
    expect(splitOf(-50, 40000, 10000)).toBe(0);
    expect(Number(lowestSplit(RATES, Dec.from("100.75"), Dec.of(40000), Dec.of(10000), TABLE).toString())).toBe(plainSplit(100, 40000, 10000));
  });

  it("keeps a column's cents when it measures equal amounts, whichever end the equal share is clamped to", () => {
    // Every tax 0 (amounts under a row): the share nearest equal amounts, exactly, the cents included.
    expect(Number(lowestSplit(RATES, Dec.of(99999), Dec.from("0.000000000001"), Dec.ZERO, TABLE).toString())).toBe(50000);
    expect(Number(lowestSplit(RATES, Dec.of(100), Dec.from("10.5"), Dec.ZERO, TABLE).toString())).toBe(55);
    // Equal amounts out of reach: the whole total to the larger column, or none of it.
    expect(splitOf(100, 5000, 10)).toBe(plainSplit(100, 5000, 10));
    expect(splitOf(100, 10, 5000)).toBe(plainSplit(100, 10, 5000));
  });

  it("takes the smaller share between two equally near shares of equal totals", () => {
    // Two columns of $1,000 and an odd total: the halves are $0.50 from equal both ways, and their totals are equal.
    expect(plainSplit(1, 1000, 1000)).toBe(0);
    expect(splitOf(1, 1000, 1000)).toBe(0);
  });
});

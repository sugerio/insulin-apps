import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { lowestSplit, tableTax } from "../../src/app/shared/engine/evaluate.ts";
import type { BracketRow } from "../../src/app/shared/engine/rules.ts";

// The formula functions tableTax and lowestSplit (SUG-12327): a printed tax table's tax, built on a rate schedule, and the
// share of an amount the first of two columns takes for the lowest total of that tax, exactly as if every whole-dollar
// share were tried, as the District of Columbia's Calculation J splits line 18 (Taxi Lead's answers Q2 on SUG-11028 and on
// SUG-12327's card 8bf58be8). The tables here are made up, of the same shape, and worked out in plain whole numbers:
// rates in parts of 10,000, incomes in half dollars, so nothing rounds but the tax table's own half up.

/** A made-up table: its schedule ([upTo, rate in parts of 10,000]), its limit, rows, and the half dollars taxed past a row's start. */
function made(schedule: [number, number][], limit: number, width: number, below2: number, from: number, above2: number) {
  const bases: number[] = [];
  let total = 0;
  let floor = 0;
  for (const [upTo, rate] of schedule) {
    bases.push(total);
    total += rate * 2 * (upTo - floor);
    floor = upTo;
  }
  /** The schedule's tax on half dollars, in 1/20,000 of a dollar. */
  const exact = (halves: number) => {
    const at = schedule.findIndex(([upTo]) => halves <= 2 * upTo);
    return bases[at]! + schedule[at]![1] * (halves - 2 * (at === 0 ? 0 : schedule[at - 1]![0]));
  };
  const halfUp = (value: number) => Math.floor((value + 10000) / 20000);
  const tax = (amount: number) => {
    if (amount < width) return 0;
    if (amount > limit) return halfUp(exact(2 * amount));
    const start = Math.floor(amount / width) * width;
    return halfUp(exact(2 * start + (start >= from ? above2 : below2)));
  };
  const rows = schedule.map(([upTo, rate], at) => ({ upTo: at === schedule.length - 1 ? null : Dec.of(upTo), rate: Dec.of(rate, 4) })) as BracketRow[];
  const table = { limit: Dec.of(limit), width: Dec.of(width), below: Dec.of(below2 * 5, 1), from: Dec.of(from), above: Dec.of(above2 * 5, 1) };
  /** Every whole-dollar share tried: the lowest total, then taxable incomes (floored at 0) nearest equal, then the smaller share. */
  const brute = (whole: number, first: number, second: number) => {
    let best = { tax: Infinity, share: 0, distance: Infinity };
    for (let share = 0; share <= whole; share++) {
      const one = Math.max(0, first - share);
      const two = Math.max(0, second - (whole - share));
      const sum = tax(one) + tax(two);
      const distance = Math.abs(one - two);
      if (sum < best.tax || (sum === best.tax && distance < best.distance)) best = { tax: sum, share, distance };
    }
    return best.share;
  };
  return { rows, table, tax, brute };
}

// 5% to $20,000, then 7% to $80,000, then 9%; a table to $50,000 of $20 rows, taxed at a row's start plus $10, and from
// $30,000 plus $5.
const PLAIN = made([[20000, 500], [80000, 700], [Infinity, 900]], 50000, 20, 20, 30000, 10);
// Steps inside rows, a rate of 0, a change off the rows' edges, and cents past a row's start; 676 rows of $37.
const ODD = made([[7777, 333], [12345, 0], [33333, 777], [Infinity, 1234]], 25012, 37, 37, 9001, 11);
// The limit's own row taxed $19 past its start, at 9%: $3,302 at $50,000, then the schedule's $3,300 a dollar over it.
const DROP = made([[20000, 500], [40000, 700], [Infinity, 900]], 50000, 20, 20, 30000, 38);

const taxOf = (amount: number) => Number(tableTax(PLAIN.rows, Dec.of(amount), PLAIN.table).toString());
const splitOf = (made: typeof PLAIN, whole: number, first: number, second: number) =>
  Number(lowestSplit(made.rows, Dec.of(whole), Dec.of(first), Dec.of(second), made.table).toString());

/** A seeded run of whole numbers. */
function numbers(seed: number) {
  return (low: number, high: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return low + (seed % (high - low + 1));
  };
}

describe("tableTax", () => {
  it("taxes a row at its start plus `below`, from `from` plus `above`, the first row 0, the limit a row of its own, and the amount itself over it", () => {
    // $0 to $19 is $0 (the midpoint would be $1); row $20 is 5% of $30; row $1,000 to $1,019: 5% of $1,010, $50.50 → $51;
    // row $30,000: $1,000 + 7% of $10,005 → $1,700; $50,000, its own row: $1,000 + 7% of $30,005 → $3,100; over it, the
    // schedule, to the dollar.
    expect([0, 19, 20, 1019, 29999, 30000, 49999, 50000, 50001, -500].map(taxOf)).toEqual([0, 0, 2, 51, 1699, 1700, 3099, 3100, 3100, 0]);
    // Where the limit's row is taxed far enough past its start, the tax falls a dollar over it.
    expect([DROP.tax(49999), DROP.tax(50000), DROP.tax(50001)]).toEqual([3300, 3302, 3300]);
  });

  it("matches the plain arithmetic at every amount, all three tables, at and around the limits", () => {
    for (const each of [PLAIN, ODD, DROP]) {
      for (let amount = -40; amount < 90000; amount += 7) expect(Number(tableTax(each.rows, Dec.of(amount), each.table).toString()), String(amount)).toBe(each.tax(amount));
      for (const amount of [24974, 24975, 25011, 25012, 25013, 49999, 50000, 50001]) expect(Number(tableTax(each.rows, Dec.of(amount), each.table).toString()), String(amount)).toBe(each.tax(amount));
    }
  });

  it("refuses an amount with cents and a table it can't read, rather than guess", () => {
    expect(() => tableTax(PLAIN.rows, Dec.from("100.5"), PLAIN.table)).toThrow(/whole dollars/);
    expect(() => tableTax(PLAIN.rows, Dec.of(100), { ...PLAIN.table, width: Dec.ZERO })).toThrow(/rows of a positive width/);
    expect(() => tableTax(PLAIN.rows, Dec.of(100), { ...PLAIN.table, below: Dec.of(20) })).toThrow(/taxed inside each row/);
    expect(() => tableTax(PLAIN.rows.slice(0, 2), Dec.of(100), PLAIN.table)).toThrow(/only its last row open/);
    // A last row cut short by the limit would be taxed past it, more than the limit's own tax: the tax would fall.
    expect(() => tableTax(PLAIN.rows, Dec.of(100), { ...PLAIN.table, limit: Dec.of(50010) })).toThrow(/a limit of whole rows/);
    expect(() => tableTax([{ upTo: Dec.from("20000.5"), rate: Dec.from("0.05") }, { upTo: null, rate: Dec.from("0.07") }], Dec.of(100), PLAIN.table)).toThrow(/whole-dollar steps/);
    // A form's base below where the row before it ends: $1,000 at $20,000, then a row starting at $900.
    const falling = [{ upTo: Dec.of(20000), rate: Dec.from("0.05"), base: Dec.ZERO }, { upTo: null, rate: Dec.from("0.07"), base: Dec.of(900) }];
    expect(() => tableTax(falling, Dec.of(100), PLAIN.table)).toThrow(/never falls/);
    // Steps out of order: a row from $20 down to $10 would pass the bases' check and let the tax fall from $20 to $0.
    const unordered = [{ upTo: Dec.of(20), rate: Dec.ONE, base: Dec.ZERO }, { upTo: Dec.of(10), rate: Dec.of(2), base: Dec.of(20) }, { upTo: null, rate: Dec.ZERO, base: Dec.ZERO }];
    expect(() => lowestSplit(unordered, Dec.of(2), Dec.of(21), Dec.of(22), { limit: Dec.ONE, width: Dec.ONE, below: Dec.ZERO, from: Dec.ZERO, above: Dec.ZERO })).toThrow(/steps going up/);
    expect(() => tableTax([{ upTo: null, rate: Dec.ONE }, { upTo: null, rate: Dec.ONE }], Dec.of(100), PLAIN.table)).toThrow(/only its last row open/);
  });
});

describe("lowestSplit", () => {
  it("gives every whole-dollar split's lowest total, then the taxable incomes nearest equal, then the smaller share", () => {
    const next = numbers(12327);
    for (const each of [PLAIN, ODD]) {
      for (let at = 0; at < 120; at++) {
        const whole = next(0, at % 4 === 0 ? 60000 : 9000);
        const first = next(-500, at % 2 ? 160000 : 60000);
        const second = next(-500, at % 3 ? 160000 : 20000);
        expect(splitOf(each, whole, first, second), `${whole} ${first} ${second}`).toBe(each.brute(whole, first, second));
      }
    }
  });

  it("finds the lowest of long stretches above the table, where the rates repeat every period", () => {
    // Both columns over the limit at 9% all the way, and one at 9% against one at 7%: thousands of shares, exactly.
    for (const [whole, first, second] of [[40000, 200000, 190000], [40000, 120000, 90000], [60000, 100000, 100000], [30001, 95001, 70000]]) {
      expect(splitOf(PLAIN, whole!, first!, second!), `${whole} ${first} ${second}`).toBe(PLAIN.brute(whole!, first!, second!));
      expect(splitOf(ODD, whole!, first!, second!), `${whole} ${first} ${second}`).toBe(ODD.brute(whole!, first!, second!));
    }
  });

  it("takes a column a dollar over the limit, past either end of the shares, where the tax falls there", () => {
    // A column at 0 and the other's taxable income exactly at the limit: a dollar of deduction the first can't use takes the
    // second to $50,001, $2 less; and the other way round.
    expect([splitOf(DROP, 3000, 0, 53000), DROP.brute(3000, 0, 53000)]).toEqual([1, 1]);
    expect([splitOf(DROP, 3000, 53000, 0), DROP.brute(3000, 53000, 0)]).toEqual([2999, 2999]);
    const next = numbers(240);
    for (let at = 0; at < 200; at++) {
      const whole = next(0, 4000);
      const small = next(-60, 80);
      const large = 50000 + whole - Math.max(0, small) + next(-3, 3);
      const [first, second] = at % 2 ? [small, large] : [large, small];
      expect(splitOf(DROP, whole, first, second), `${whole} ${first} ${second}`).toBe(DROP.brute(whole, first, second));
    }
  });

  it("splits a zero amount as nothing, and gives a column at 0 none of it", () => {
    expect(splitOf(PLAIN, 0, 40000, 10000)).toBe(0);
    // A column at 0 (or a loss) has nothing to deduct from: the other column takes all of it.
    expect([splitOf(PLAIN, 5000, 0, 40000), splitOf(PLAIN, 5000, 40000, 0), splitOf(PLAIN, 5000, -300, 40000)]).toEqual([0, 5000, 0]);
  });

  it("reaches both bounds, 0 and the whole amount", () => {
    // The second column is in the $0 row whatever it takes: all of it to the first, taxed at 9%, and the other way round.
    expect([splitOf(PLAIN, 3000, 120000, 15), PLAIN.brute(3000, 120000, 15)]).toEqual([3000, 3000]);
    expect([splitOf(PLAIN, 3000, 15, 120000), PLAIN.brute(3000, 15, 120000)]).toEqual([0, 0]);
  });

  it("leaves a column in the table's $0 row where that costs least", () => {
    // $8,000 of $6,000 and $4,000: $1,981 and $19 owe $100 ($19 in the $0 row), where equal halves of $1,000 owe $102.
    expect([splitOf(PLAIN, 8000, 6000, 4000), PLAIN.brute(8000, 6000, 4000)]).toEqual([4019, 4019]);
    expect([taxOf(1981) + taxOf(19), taxOf(1000) + taxOf(1000)]).toEqual([100, 102]);
  });

  it("breaks a tie by the taxable incomes nearest equal, then the first column's smaller share", () => {
    // Two columns of $1,000 and an odd total: $0.50 from equal both ways, the same tax: the smaller share.
    expect(splitOf(PLAIN, 1, 1000, 1000)).toBe(0);
    // Every share leaves both columns in the $0 row: equal taxable incomes win, $5 and $5.
    expect(splitOf(PLAIN, 10, 10, 10)).toBe(5);
    expect(PLAIN.brute(10, 10, 10)).toBe(5);
  });

  it("gives the first column's amount when the total covers both columns, both then at 0", () => {
    // $30,000 to split of $18,000 and $10,000: $18,000 to the first column is the smallest share that leaves both at 0.
    expect([splitOf(PLAIN, 30000, 18000, 10000), PLAIN.brute(30000, 18000, 10000)]).toEqual([18000, 18000]);
    expect([splitOf(PLAIN, 30000, -200, 10000), PLAIN.brute(30000, -200, 10000)]).toEqual([0, 0]);
  });

  it("splits a total of any size exactly, trying no more shares than its stretches need", () => {
    // Two million dollars between two columns over the limit: a few hundred shares tried, the same as every share's.
    expect(splitOf(PLAIN, 2000000, 3000000, 2400000)).toBe(PLAIN.brute(2000000, 3000000, 2400000));
    expect(splitOf(ODD, 2000000, 2100000, 2600000)).toBe(ODD.brute(2000000, 2100000, 2600000));
  });

  it("refuses a table whose rates repeat too slowly to search, rather than guess", () => {
    const slow = [{ upTo: null, rate: Dec.from("0.999999999999") }] as BracketRow[];
    const table = { limit: Dec.ONE, width: Dec.ONE, below: Dec.ZERO, from: Dec.ZERO, above: Dec.ZERO };
    expect(() => lowestSplit(slow, Dec.of(9999999), Dec.of(20000000), Dec.of(20000000), table)).toThrow(/repeat too slowly/);
  });

  it("refuses a total with cents or under 0, and a column with cents, rather than guess", () => {
    expect(() => lowestSplit(PLAIN.rows, Dec.from("100.75"), Dec.of(40000), Dec.of(10000), PLAIN.table)).toThrow(/whole dollars: the total/);
    expect(() => lowestSplit(PLAIN.rows, Dec.of(-50), Dec.of(40000), Dec.of(10000), PLAIN.table)).toThrow(/0 or more/);
    expect(() => lowestSplit(PLAIN.rows, Dec.of(100), Dec.from("40000.5"), Dec.of(10000), PLAIN.table)).toThrow(/the first column's amount/);
    expect(() => lowestSplit(PLAIN.rows, Dec.of(100), Dec.of(40000), Dec.from("0.01"), PLAIN.table)).toThrow(/the second column's amount/);
  });
});

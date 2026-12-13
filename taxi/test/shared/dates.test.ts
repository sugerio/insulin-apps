import { describe, expect, it } from "vitest";
import { abroadDeadline, filingDeadline, formatDate } from "../../src/app/shared/dates.ts";

describe("a tax year's deadlines", () => {
  it("are April 30 of the next year in Canada, for 2025 and 2026 returns", () => {
    expect(filingDeadline("ca", 2025)).toBe("2026-04-30");
    expect(filingDeadline("ca", 2026)).toBe("2027-04-30");
  });

  it("are April 15 of the next year in the United States, for 2025 and 2026 returns", () => {
    expect(filingDeadline("us", 2025)).toBe("2026-04-15");
    expect(filingDeadline("us", 2026)).toBe("2027-04-15");
  });

  it("give someone living outside the United States until June 15 of the next year", () => {
    expect(abroadDeadline(2025)).toBe("2026-06-15");
    expect(abroadDeadline(2026)).toBe("2027-06-15");
  });

  it("move from a weekend to the next business day", () => {
    // April 30, 2028 is a Sunday.
    expect(filingDeadline("ca", 2027)).toBe("2028-05-01");
    // As the CRA gave them: April 30, 2023 was a Sunday, April 30, 2022 a Saturday.
    expect(filingDeadline("ca", 2022)).toBe("2023-05-01");
    expect(filingDeadline("ca", 2021)).toBe("2022-05-02");
    // June 15, 2024 was a Saturday: the IRS gave June 17.
    expect(abroadDeadline(2023)).toBe("2024-06-17");
  });

  it("move past the District of Columbia's Emancipation Day in the United States", () => {
    // April 15, 2028 is a Saturday, and Monday the 17th is Emancipation Day observed (April 16 is a Sunday).
    expect(filingDeadline("us", 2027)).toBe("2028-04-18");
    // As the IRS gave them: April 15, 2023 was a Saturday and the 17th Emancipation Day observed; April 16, 2022 was a
    // Saturday, so Emancipation Day was observed on Friday the 15th.
    expect(filingDeadline("us", 2022)).toBe("2023-04-18");
    expect(filingDeadline("us", 2021)).toBe("2022-04-18");
    // A Monday April 15 stays: Emancipation Day is the day after.
    expect(filingDeadline("us", 2023)).toBe("2024-04-15");
  });

  it("read as a calendar date", () => {
    expect(formatDate(filingDeadline("us", 2026))).toBe("April 15, 2027");
    expect(formatDate("not a date")).toBe("not a date");
  });
});

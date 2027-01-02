import type { Country } from "./people.ts";

// The dates the app writes for a tax year's returns, each worked out from the country and the year: pages, server
// messages and the worksheet never write a deadline in. A deadline that falls on a Saturday, a Sunday or a holiday the
// agency names moves to the next business day, as the agency says.
//
// - Canada: the CRA's "Due dates and payment dates" (canada.ca, personal income tax): the return and any balance are
//   due April 30 of the next year (June 15 to file for the self-employed and their spouses). "Interest and penalties
//   on late taxes", "If April 30 is a weekend or holiday": a return received or postmarked on the next business day is
//   on time. None of the public holidays the CRA recognizes (canada.ca, "Public holidays"), nor a province's or
//   territory's own, falls on April 30, June 15 or the days after them (Easter Monday is April 26 at the latest), so
//   only a weekend moves them. Revenu Québec's TP-1 is due the same day.
// - United States: Pub. 54, "Filing and Payment Due Dates": April 15 of the next year, and the automatic 2-month
//   extension (June 15) for someone living outside the United States. Pub. 509, "Saturday, Sunday, or legal holiday":
//   the next day that isn't one, a legal holiday being one of the District of Columbia's. Pub. 509 also lets a
//   statewide legal holiday delay a return for that state's residents: Patriots' Day gives Maine's and Massachusetts's
//   until the 17th when April 15 is a Monday (April 17, 2024). The dates here are everyone else's, never later than
//   theirs.

const DAY_MS = 86_400_000;
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));

/**
 * Whether a day is one of the District of Columbia's legal holidays that can fall on a US deadline named here or on
 * the day it moves to: Emancipation Day, April 16, observed on Friday the 15th when the 16th is a Saturday and on
 * Monday the 17th when a Sunday. The District's others never do (Juneteenth is June 19 and Columbus Day October 8 to
 * 14, while June 15 moves to the 16th or 17th at the latest).
 */
function dcLegalHoliday(date: Date): boolean {
  const year = date.getUTCFullYear();
  const day = utc(year, 4, 16).getUTCDay();
  return date.getTime() === utc(year, 4, day === 6 ? 15 : day === 0 ? 17 : 16).getTime();
}

const noHoliday = () => false;

/** The day as 'YYYY-MM-DD', or the first day after it that is neither a Saturday, a Sunday nor a holiday. */
function businessDay(date: Date, holiday: (date: Date) => boolean): string {
  let day = date;
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6 || holiday(day)) day = new Date(day.getTime() + DAY_MS);
  return day.toISOString().slice(0, 10);
}

/**
 * The filing deadline for most people, for a tax year, as 'YYYY-MM-DD': April 30 of the next year in Canada (the CRA,
 * and Revenu Québec); April 15 in the United States (the IRS, the regular due date). The next business day when it
 * falls on a weekend or a holiday the agency names: for 2025 returns, Thursday April 30, 2026 and Wednesday April 15,
 * 2026.
 */
export function filingDeadline(country: Country, year: number): string {
  return country === "ca" ? businessDay(utc(year + 1, 4, 30), noHoliday) : businessDay(utc(year + 1, 4, 15), dcLegalHoliday);
}

/**
 * The deadline of a U.S. citizen or resident alien living outside the United States (and Puerto Rico) on the regular
 * due date, whose main place of work is outside it too, as 'YYYY-MM-DD': June 15 of the next year, the next business
 * day when it falls on a weekend (Pub. 54, "Automatic 2-month extension"). They attach a statement saying so, and
 * interest on tax not paid still runs from the regular due date, `filingDeadline("us", year)`.
 */
export function abroadDeadline(year: number): string {
  return businessDay(utc(year + 1, 6, 15), dcLegalHoliday);
}

const DATE = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** A 'YYYY-MM-DD' date as "April 30, 2026", read as a calendar date (never shifted by the time zone). */
export function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : DATE.format(parsed);
}

const MONTH_DAY = new Intl.DateTimeFormat("en-CA", { month: "long", day: "numeric", timeZone: "UTC" });

/**
 * A 'YYYY-MM-DD' date `days` later (earlier, when negative) as "April 30", without its year, read as a calendar date
 * (never shifted by the time zone): a day of the year the text is about.
 */
export function formatMonthDay(date: string, days = 0): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : MONTH_DAY.format(new Date(parsed.getTime() + days * DAY_MS));
}

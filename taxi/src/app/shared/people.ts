import { z } from "zod";
import type { RuleSet } from "./engine/rules.ts";
import { isOpen, openYears } from "./rules/index.ts";

// The people and their tax years, as the browser, the server and API clients see them. The people (the profile)
// belong to one tax profile and are the same every year. Each tax year names who is in it (the person preparing always; their spouse
// when the two returns are prepared together; the dependants who lived with them) and records the facts that can
// change from year to year: marital status on December 31, each adult's province (or US state), whether they lived in
// the country all year. A profile can hold a year for each country: Canada's and the United States' returns for the
// same year, each with its own people, facts, answers, slips and files.

/**
 * The countries the app prepares returns for: Canada (the CRA's T1, and Revenu Québec's TP-1) and the United States
 * (federal Form 1040). A tax year is of one country; a profile can hold the same year for each.
 */
export const COUNTRIES = ["ca", "us"] as const;
export const countrySchema = z.enum(COUNTRIES);
export type Country = z.infer<typeof countrySchema>;
export const COUNTRY_NAMES: Record<Country, string> = { ca: "Canada", us: "United States" };

/**
 * The years the app prepares returns for: those open for a country (shared/rules/index.ts). A year is data for the tax
 * engine, and it opens one country at a time, so a year can be open for one country and not the other.
 */
export const SUPPORTED_YEARS: readonly number[] = [...new Set(COUNTRIES.flatMap(openYears))].sort((a, b) => a - b);
/** The supported years in words: "2025", "2025 and 2026", "2025, 2026 and 2027". */
const yearsInWords = SUPPORTED_YEARS.length <= 1 ? SUPPORTED_YEARS.join("") : `${SUPPORTED_YEARS.slice(0, -1).join(", ")} and ${SUPPORTED_YEARS.at(-1)}`;
const supportedMessage = `Only ${yearsInWords} ${SUPPORTED_YEARS.length === 1 ? "is" : "are"} supported`;
export const yearSchema = z.coerce.number().int().refine((year) => COUNTRIES.some((country) => isOpen(country, year)), { message: supportedMessage });

/**
 * How a path names a year of the profile: its key, `2025-ca` or `2025-us`, or the bare year, `2025`, which names the
 * profile's only year of that number (refused with 409 when it has one for each country). A key names a year open for
 * its country; a bare year, one open for either, and the year it resolves to is checked once resolved (people.resolveYear
 * on the server).
 */
export const yearKeySchema = z
  .string()
  .regex(/^\d{4}(-(ca|us))?$/, "A year, as 2025-ca, 2025-us or 2025")
  .transform((key): { year: number; country?: Country } => {
    const [year, country] = key.split("-");
    return country ? { year: Number(year), country: country as Country } : { year: Number(year) };
  })
  .superRefine((key, context) => {
    if (!COUNTRIES.some((country) => isOpen(country, key.year))) context.addIssue({ code: "custom", message: supportedMessage });
    else if (key.country && !isOpen(key.country, key.year)) context.addIssue({ code: "custom", message: notOpenMessage({ year: key.year, country: key.country }) });
  });
export type YearKey = z.output<typeof yearKeySchema>;
/** A year's key, as its paths name it. */
export const yearKeyOf = (year: { year: number; country: Country }) => `${year.year}-${year.country}`;
/** How a country's returns are named: the 2025 Canadian returns, the 2025 US returns. */
export const COUNTRY_ADJECTIVES: Record<Country, string> = { ca: "Canadian", us: "US" };
/** A year as pages name it, before "returns" or "tax year": `2025 Canadian`, `2025 US`. */
export const yearName = (year: { year: number; country: Country }) => `${year.year} ${COUNTRY_ADJECTIVES[year.country]}`;
/** Why a country's year that isn't open is refused: on starting it, and on every route that names it. */
export const notOpenMessage = (year: { year: number; country: Country }) => `Taxi doesn't prepare ${yearName(year)} returns yet`;

export const RELATIONSHIPS = ["self", "spouse", "child", "other_dependant"] as const;
export const relationshipSchema = z.enum(RELATIONSHIPS);
export type Relationship = z.infer<typeof relationshipSchema>;
/** The two people who can file a return here: the person preparing it and their spouse or common-law partner. */
export const isAdult = (relationship: Relationship) => relationship === "self" || relationship === "spouse";

/**
 * Marital status on December 31, as the T1 asks it (page 1, "Your marital status on December 31"). A US year records
 * it too, and its filing status follows it: `separated` there is legally separated under a decree, which files as
 * unmarried; a couple only living apart is `married`.
 */
export const MARITAL_STATUSES = ["married", "common_law", "widowed", "divorced", "separated", "single"] as const;
export const maritalStatusSchema = z.enum(MARITAL_STATUSES);
export type MaritalStatus = z.infer<typeof maritalStatusSchema>;
/**
 * The statuses a year may record, from the Profile: with a spouse or partner in it, married or (in Canada) living
 * common-law (the tax treats both the same; the T1 has a box for each); without one, the other four. A separation
 * during the year isn't handled yet, so a profile with a spouse never records one.
 */
export function maritalStatusesFor(country: Country, hasSpouse: boolean): readonly MaritalStatus[] {
  if (hasSpouse) return country === "ca" ? ["married", "common_law"] : ["married"];
  return ["single", "widowed", "divorced", "separated"];
}

/**
 * A married couple's filing status on a US return: one joint return for both, or a separate return each. Unmarried, a
 * US return is Single. A Canadian year has none.
 */
export const FILING_STATUSES = ["joint", "separate"] as const;
export const filingStatusSchema = z.enum(FILING_STATUSES);
export type FilingStatus = z.infer<typeof filingStatusSchema>;

/** Province or territory of residence on December 31, by its two-letter code. */
export const PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"] as const;
export const provinceSchema = z.enum(PROVINCES);
export type Province = z.infer<typeof provinceSchema>;
/** Each province's and territory's name, as the T1 asks for it in Step 1. */
export const PROVINCE_NAMES: Record<Province, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};
/** The provinces whose tax this app works out: all of them. A Quebec resident also files Revenu Québec's TP-1. */
export const SUPPORTED_PROVINCES: readonly Province[] = ["ON", "BC", "AB", "MB", "SK", "NB", "NL", "NS", "PE", "YT", "NT", "NU", "QC"];

/** A US year's state (or the District of Columbia) on December 31, by its two-letter postal code. */
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA",
  "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX",
  "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;
export const usStateSchema = z.enum(US_STATES);
export type UsState = z.infer<typeof usStateSchema>;
export const US_STATE_NAMES: Record<UsState, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
/**
 * The states whose return this app prepares with a US year's federal one for someone living there on December 31, from
 * the year's rules (rules.ts `states`: for 2025, California's Form 540 and New York's Form IT-201), each once, though a
 * state's filing may hold more than one return: every other state gets the federal return only. A state whose entry
 * prepares no resident's return (its `kinds`) is one of those.
 */
export function preparedStates(rules: Pick<RuleSet, "states"> | undefined): UsState[] {
  const codes = (rules?.states ?? []).filter((state) => state.kinds.includes("resident")).map((state) => state.code);
  return [...new Set(codes)].flatMap((code) => (US_STATES.includes(code as UsState) ? [code as UsState] : []));
}
/**
 * The states with no income tax return for wages and interest in 2025 (New Hampshire's tax on interest and dividends
 * ended with 2024; Washington taxes only large capital gains, on its own return).
 */
export const NO_INCOME_TAX_STATES: readonly UsState[] = ["AK", "FL", "NV", "NH", "SD", "TN", "TX", "WA", "WY"];
/**
 * What Personal info adds, from a year on, for a state of NO_INCOME_TAX_STATES that has a return Taxi doesn't prepare:
 * Washington's capital gains excise tax return, which Taxi works out and Finish lists for My DOR (rules/us/2026/washington.yaml).
 */
export const NO_INCOME_TAX_BUT: Partial<Record<UsState, { from: number; text: string }>> = {
  WA: { from: 2026, text: "Washington taxes long-term capital gains over a yearly deduction on a return of its own, filed online in the Department of Revenue's My DOR: Taxi works it out, and Finish lists each entry to type in." },
};
/**
 * A US year's "state" for a U.S. citizen or resident alien who lived outside the United States on December 31 (in
 * Canada, say): no state return (rules/us/2025/foreign.yaml).
 */
export const OUTSIDE_US = "ABROAD";
/** Where an adult lived on December 31: a province in a Canadian year, a state (or outside the US) in a US year. */
export const regionSchema = z.enum([...PROVINCES, ...US_STATES, OUTSIDE_US]);
export type Region = z.infer<typeof regionSchema>;
/** Whether a code is a region of the year's country. */
export const isRegionOf = (country: Country, region: Region): boolean =>
  country === "ca" ? (PROVINCES as readonly string[]).includes(region) : region === OUTSIDE_US || (US_STATES as readonly string[]).includes(region);

export const idSchema = z.uuid();
const isoDateSchema = z.iso.date();
/** A birth date: a real date, not in the future, and after 1900. */
export const birthDateSchema = isoDateSchema.refine((date) => date >= "1900-01-01" && date <= new Date().toISOString().slice(0, 10), {
  message: "Enter a real birth date",
});
export const personNameSchema = z.string().trim().min(1, "Enter a name").max(100);

export const personSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  relationship: relationshipSchema,
  birthDate: z.string(),
});
export type Person = z.infer<typeof personSchema>;

export const createPersonSchema = z.strictObject({
  name: personNameSchema,
  relationship: relationshipSchema,
  birthDate: birthDateSchema,
});
export type CreatePerson = z.infer<typeof createPersonSchema>;
export const updatePersonSchema = createPersonSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "Change at least one field",
});
export type UpdatePerson = z.infer<typeof updatePersonSchema>;

/** One adult's facts for the year, and whether their return is prepared here. */
export const adultYearSchema = z.strictObject({
  personId: idSchema,
  /** The province on December 31 in a Canadian year, the state in a US year. */
  province: regionSchema.nullable(),
  residentAllYear: z.boolean().nullable(),
  /** Prepared in this app: the person preparing, and their spouse when the spouse is in the year. */
  prepared: z.boolean(),
});
export type AdultYear = z.infer<typeof adultYearSchema>;

/** Something that stops a step from being finished, or that the app can't handle. */
export const issueSchema = z.strictObject({
  code: z.enum([
    "no_self",
    "no_marital_status",
    "marital_status_mismatch",
    "no_province",
    "no_residency",
    "no_filing_status",
    "unsupported_province",
  ]),
  /** The person it is about, if any. */
  personId: idSchema.nullable(),
  /** `blocking` stops the step; `unsupported` means the return can't be prepared in this app. */
  kind: z.enum(["blocking", "unsupported"]),
  message: z.string(),
});
export type Issue = z.infer<typeof issueSchema>;

/** Issues about the facts every return of the year shares (the marital status, who prepares): they are each return's. */
const SHARED_ISSUES: ReadonlySet<Issue["code"]> = new Set(["no_self", "no_marital_status", "marital_status_mismatch", "no_filing_status"]);
/** Whether an issue is one of an adult's return: about that adult, or about a fact the year's returns share. */
export const isIssueOf = (issue: Issue, personId: string) => SHARED_ISSUES.has(issue.code) || issue.personId === personId;

export const STEPS = ["personal", "upload", "income", "deductions", "credits", "confirm", "finish"] as const;
export const stepSchema = z.enum(STEPS);
export type Step = z.infer<typeof stepSchema>;
export const stepStatusSchema = z.enum(["done", "todo", "not_built"]);
export const stepStatusesSchema = z.record(stepSchema, stepStatusSchema);
export type StepStatuses = z.infer<typeof stepStatusesSchema>;

/**
 * A return in a year: whose it is, who is on it, and how far each of its steps is. A return is one adult's, except a
 * US joint return, which is the person preparing's with their spouse on it too (`members`: the owner first).
 */
export const returnProgressSchema = z.strictObject({
  personId: idSchema,
  members: z.array(idSchema).min(1).max(2),
  steps: stepStatusesSchema,
  /**
   * Each member's own steps, in the order of `members`: on a joint return each spouse's personal info, income,
   * deductions, credits and slips are their own (Finish is the return's). With one member, the return's steps.
   */
  memberSteps: z.array(z.strictObject({ personId: idSchema, steps: stepStatusesSchema })).min(1).max(2),
});
export type ReturnProgress = z.infer<typeof returnProgressSchema>;

export const taxYearSchema = z.strictObject({
  /** How paths name the year: its number and country, as `2025-us`. */
  key: z.string(),
  year: z.number().int(),
  /** Whose return it is: Canada's or the United States'. A year is of one country; a profile can hold the same year for each. */
  country: countrySchema,
  /** The key of the profile's year of the same number for the other country, when it has one; null otherwise. */
  otherKey: z.string().nullable(),
  /** Bumped on every change to the year's personal info; a save names the revision it started from. */
  revision: z.number().int().min(1),
  maritalStatus: maritalStatusSchema.nullable(),
  /** A married couple's US filing status; null otherwise, and until it is chosen. */
  filingStatus: filingStatusSchema.nullable(),
  /** Whether both adults' returns are prepared: the spouse is one of the year's people. */
  prepareTogether: z.boolean(),
  /** Everyone in the profile, in or out of this year. */
  people: z.array(personSchema),
  /** The ids of the year's people, in the profile's order. */
  members: z.array(idSchema),
  /** The year's adults (you, and your spouse when in the year). */
  adults: z.array(adultYearSchema),
  issues: z.array(issueSchema),
  /** Each return, in the order of `adults`: its members and its steps' states. A joint return is one for both. */
  returns: z.array(returnProgressSchema),
  updatedAt: z.number().int(),
});
export type TaxYear = z.infer<typeof taxYearSchema>;

const memberIdsSchema = z
  .array(idSchema)
  .min(1, "Choose at least yourself")
  .max(30)
  .refine((ids) => new Set(ids).size === ids.length, { message: "A person is listed twice" });

/**
 * Start a year for a country with the people in it: you, and whoever else is in this year. The country is Canada when
 * not given, even when the profile has the United States' year of that number. The year must be open for the country.
 */
export const startYearSchema = z
  .strictObject({ year: yearSchema, country: countrySchema.default("ca"), people: memberIdsSchema })
  .refine((body) => !COUNTRIES.some((country) => isOpen(country, body.year)) || isOpen(body.country, body.year), {
    path: ["year"],
    error: (issue) => notOpenMessage(issue.input as { year: number; country: Country }),
  });

/** Change who is in a year, from the revision you read. */
export const setYearPeopleSchema = z.strictObject({ revision: z.number().int().min(1), people: memberIdsSchema });
export type SetYearPeople = z.infer<typeof setYearPeopleSchema>;

export const savePersonalInfoSchema = z.strictObject({
  revision: z.number().int().min(1),
  maritalStatus: maritalStatusSchema.nullable(),
  /** A married couple's US filing status. Left out, it isn't changed. */
  filingStatus: filingStatusSchema.nullable().optional(),
  adults: z
    .array(
      z.strictObject({
        personId: idSchema,
        /** The province (a Canadian year) or state (a US year) on December 31. */
        province: regionSchema.nullable(),
        residentAllYear: z.boolean().nullable(),
      }),
    )
    .max(2),
});
export type SavePersonalInfo = z.infer<typeof savePersonalInfoSchema>;

export const yearSummarySchema = z.strictObject({
  /** How paths name the year, as `2025-us`. */
  key: z.string(),
  year: z.number().int(),
  country: countrySchema,
  /** The year's revision, to change who is in it from the list of years. */
  revision: z.number().int().min(1),
  /** The ids of the year's people, in the profile's order. */
  members: z.array(idSchema),
  /** Each adult's return: whose it is, by name, and its steps' states. */
  returns: z.array(returnProgressSchema.extend({ name: z.string() })),
  updatedAt: z.number().int(),
});
export const peopleListSchema = z.strictObject({ people: z.array(personSchema) });

export const yearListSchema = z.strictObject({
  /** The years a return can be prepared for, by country. */
  supported: z.array(z.strictObject({ country: countrySchema, years: z.array(z.number().int()) })),
  years: z.array(yearSummarySchema),
  people: z.array(personSchema),
});
export type YearList = z.infer<typeof yearListSchema>;

/** What decides a year's returns: its country, the couple's statuses, and its adults (you first). */
export interface ReturnFacts {
  country: Country;
  maritalStatus: MaritalStatus | null;
  filingStatus: FilingStatus | null;
  adults: readonly { personId: string }[];
}

/** Whether the year's married couple files one joint return: a US year, married, filing jointly, both in the year. */
export function filesJointly(year: ReturnFacts): boolean {
  return year.country === "us" && year.maritalStatus === "married" && year.filingStatus === "joint" && year.adults.length === 2;
}

/**
 * The year's returns, each with who is on it: one per adult, or, filing jointly, one return of the person preparing
 * with the spouse on it too. The adults come you first, so a joint return is yours.
 */
export function returnsOf(year: ReturnFacts): { personId: string; members: string[] }[] {
  const ids = year.adults.map((adult) => adult.personId);
  if (filesJointly(year)) return [{ personId: ids[0]!, members: ids }];
  return ids.map((id) => ({ personId: id, members: [id] }));
}

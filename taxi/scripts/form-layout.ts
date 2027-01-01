import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { Document, parse, visit } from "yaml";
import { azLineOf, ftbLineOf, measureIrsForm, mnLineOf, nyLineOf, okLineOf, readAzFields, readFtbFields, readIrsFields, readMnFields, readNyFields, readOkFields, vaLineOf, wiLineOf, type IrsField, type IrsPlace, type IrsPlaceByLabel } from "./form-irs.ts";
import { measureCtForm, measureForm, measureRqForm, measureWiForm, type CtPlace, type LabelPlace, type Measured, type PlaceSpec, type Shape, type TextItem, type WiPlace } from "./form-measure.ts";
import { RULES_ROOT, formLayoutTarget } from "./rules-source.ts";
import { decryptPdf } from "../src/app/server/lib/pdf-decrypt.ts";

// npm run form-layout -- <country>/<year> <FORM>=<print PDF> <FORM>-fr=<French print PDF> ...
//
// Measures where each amount, name, date and tick goes on the CRA's print version of a form (for example
// 5006-r-25e.pdf, downloaded from canada.ca), on Revenu Québec's form (TP-1.D-V(2025-12).pdf, from revenuquebec.ca) or
// on the IRS's fill-in form (f1040--2025.pdf, from irs.gov), and writes rules/<country>/<year>/form-layout.yaml, or for a state's form (one
// whose entry is in the state's folder, rules/us/2026/states/il/) that folder's form-layout.yaml. A form with a French version (`french` in forms.yaml, such as
// TP-1.D(2025-12).pdf) is measured again from that PDF as <FORM>-fr: the two versions' boxes are not in the same places. This file reads the PDF (its text, and the lines and boxes it
// draws); scripts/form-measure.ts says how a place is found from them. The two publishers draw their boxes differently,
// so a form whose url in forms.yaml is on revenuquebec.ca is measured Revenu Québec's way. An IRS form isn't measured
// from its drawing: its fields' boxes and labels place it (scripts/form-irs.ts), with the places in IRS_PLACES. A
// California form (its url on ftb.ca.gov) is placed the same way, from its fields' tooltips, a New York form (its url
// on tax.ny.gov; 2025's IT-2 and IT-1099-R as reissued from their tooltips, IRS_PLACES_IN), an Arizona form (azdor.gov)
// or an Oklahoma one (oklahoma.gov) from its fields' names, a Virginia form
// (its url on tax.virginia.gov) or a Wisconsin one (revenue.wi.gov) from its tooltips too, a Minnesota form (its url on
// revenue.state.mn.us) from its fields' names, its tooltips saying only "Form field", as is a Missouri form (its url on
// dor.mo.gov), whose tooltips name no line, and an Iowa form (revenue.iowa.gov) only by the fields IRS_PLACES names,
// each amount with its cents' box; a Wisconsin form published without fields (Schedule WI-2441) is placed by the line
// numbers and cents it prints (measureWiForm). A Kansas form (ksrevenue.gov) is placed from its fields' names, which
// start with their line (ksLineOf), as its tooltips don't always say the field's own line. An Indiana form (its url on
// forms.in.gov) is placed from its fields' names, as New York's ("Line 7"), and a Nebraska form (revenue.nebraska.gov)
// from its fields' names, each its line, as an Arizona form is (readAzFields, azLineOf); a Michigan form
// (www.michigan.gov) too, each name its line's own words or "Line <n>" (miLineOf), once its encryption is taken off. A
// Connecticut form (portal.ct.gov) has no fields and no cents lines: its lines are placed by their printed numbers and
// cents, its boxes by their labels (measureCtForm, CT_PLACES).
//
// The layout records the SHA-256 of the PDF it measured: the app refuses to fill a different file. The PDFs themselves
// are never committed (the CRA's are Crown copyright; the repository holds no binary files).

const STANDARD_FONTS = new URL("../node_modules/pdfjs-dist/standard_fonts/", import.meta.url).pathname;

/**
 * The places on a Connecticut Department of Revenue Services form that aren't lines, by the label printed at them (its
 * nth on the page, from the top): the filing status and the attached schedules' boxes on the CT-1040, Schedule CT-EITC's
 * Yes and No boxes, and Schedule CT-Dependent's, with its four dependants' names and relationship codes.
 */
const CT_PLACES: Record<string, Record<string, CtPlace>> = {
  CT1040: {
    single: { kind: "tick", page: 1, label: "Single" },
    hoh: { kind: "tick", page: 1, label: "Head of household" },
    separate: { kind: "tick", page: 1, label: "Married filing separately" },
    joint: { kind: "tick", page: 1, label: "Married filing jointly" },
    qss: { kind: "tick", page: 1, label: "Qualifying surviving spouse" },
    dependentSchedule: { kind: "tick", page: 1, label: "Schedule CT-Dependent" },
  },
  CTEITC: {
    claimedYes: { kind: "tick", page: 1, label: "Yes", nth: 1 },
    investmentNo: { kind: "tick", page: 1, label: "No", nth: 2 },
    filedNo: { kind: "tick", page: 1, label: "No", nth: 3 },
    childrenYes: { kind: "tick", page: 1, label: "Yes", nth: 5 },
    childrenNo: { kind: "tick", page: 1, label: "No", nth: 4 },
    jointNo: { kind: "tick", page: 2, label: "No", nth: 3 },
    childYes: { kind: "tick", page: 2, label: "Yes", nth: 4 },
    childNo: { kind: "tick", page: 2, label: "No", nth: 4 },
  },
  CTDEP: {
    claimedYes: { kind: "tick", page: 1, label: "Yes" },
    ...Object.fromEntries(
      [1, 2, 3, 4].flatMap((nth) => [
        [`firstName@${nth}`, { kind: "text", page: 1, label: "First name", nth }],
        [`lastName@${nth}`, { kind: "text", page: 1, label: "Last name", nth }],
        [`code@${nth}`, { kind: "text", page: 1, label: "Last name", nth, lastBox: true }],
      ]),
    ),
  },
};

/**
 * The places on a form that aren't amount rows, by the label printed at them: the T1's Step 1 (the person's name, birth
 * date, marital status and province, their spouse's first name and net income, and the foreign property question; the
 * other Step 1 boxes, such as the SIN and address, stay for the person to fill in) and Schedule 3's questions about a
 * home sold (a flipped property, the principal residence designation). On Revenu Québec's forms a box is found by the
 * line number beside it, and an answer's tick box by its label.
 */
const PLACES: Record<string, Record<string, PlaceSpec>> = {
  T1: {
    firstName: { kind: "text", page: 1, label: "First name" },
    lastName: { kind: "text", page: 1, label: "Last name" },
    birthDate: { kind: "comb", page: 1, label: "Date of birth" },
    married: { kind: "tick", page: 1, label: "Married" },
    commonLaw: { kind: "tick", page: 1, label: "Living common-law" },
    widowed: { kind: "tick", page: 1, label: "Widowed" },
    divorced: { kind: "tick", page: 1, label: "Divorced" },
    separated: { kind: "tick", page: 1, label: "Separated" },
    single: { kind: "tick", page: 1, label: "Single" },
    province: { kind: "text", page: 1, label: "Your province or territory of residence on December 31" },
    spouseFirstName: { kind: "text", page: 1, label: "Their first name" },
    spouseSelfEmployed: { kind: "tick", page: 1, label: "Tick this box if they were self-employed" },
    spouseNetIncome: { kind: "amount", page: 1, label: "Net income from line 23600 of their return" },
    foreignPropertyYes: { kind: "tick", page: 2, label: "Yes", below: "Foreign property" },
    foreignPropertyNo: { kind: "tick", page: 2, label: "No", below: "Foreign property" },
  },
  // The T1 for residents of Quebec (5005-R) prints Step 1 with the same labels.
  get T1QC() {
    return PLACES.T1!;
  },
  // The TP-1's Step 1 ("Information about you", "Information about your spouse"): its boxes are found by their line
  // numbers; the answers' tick boxes by the option beside them.
  TP1: {
    lastName: { kind: "text", page: 1, line: "1" },
    firstName: { kind: "text", page: 1, line: "2" },
    birthDate: { kind: "comb", page: 1, line: "6" },
    spouseNo: { kind: "tick", page: 1, label: "No", below: "Situation" },
    spouseYes: { kind: "tick", page: 1, label: "Yes", below: "Situation" },
    foreignPropertyYes: { kind: "tick", page: 1, label: "Yes", below: "Foreign property" },
    foreignPropertyNo: { kind: "tick", page: 1, label: "No", below: "Foreign property" },
    spouseLastName: { kind: "text", page: 2, line: "31" },
    spouseFirstName: { kind: "text", page: 2, line: "32" },
    spouseBirthDate: { kind: "comb", page: 2, line: "36" },
    spouseSelfEmployed: { kind: "tick", page: 2, line: "50" },
  },
  // Schedule G's designation of a principal residence, and Schedule J's level of dependence.
  QCG: {
    principalResidence: { kind: "tick", page: 1, line: "109" },
  },
  QCJ: {
    youNonDependent: { kind: "tick", page: 1, label: "non-dependent", below: "Level of dependence" },
  },
  S3: {
    flippedYes: { kind: "tick", page: 1, label: "Yes", below: "Did you dispose of a housing unit" },
    flippedNo: { kind: "tick", page: 1, label: "No", below: "Did you dispose of a housing unit" },
    principalResidenceAllYears: { kind: "tick", page: 2, label: "I designate the property as my principal residence for all" },
  },
};

/** `<name>@1` to `<name>@<n>`, each the field given for it, with the same piece of label. */
const columns = (name: string, label: string, fields: string[]): Record<string, IrsPlace> =>
  Object.fromEntries(fields.map((field, index) => [`${name}@${index + 1}`, { field, label }]));
/** Form 8863's Part III for one student: the name, the answers of lines 23 to 26 for the American opportunity credit, and lines 27 to 31. */
const partIII = (suffix: string): Record<string, IrsPlace> => ({
  [`student${suffix}`]: { field: "f2-5[0]", label: "20. Student name" },
  [`line23No${suffix}`]: { field: "c2_5[1]", label: "23. No" },
  [`line24Yes${suffix}`]: { field: "c2_6[0]", label: "Yes — Go to line 25" },
  [`line25No${suffix}`]: { field: "c2_7[1]", label: "25. No" },
  [`line26No${suffix}`]: { field: "c2_8[1]", label: "26. No" },
  ...Object.fromEntries([27, 28, 29, 30, 31].map((line, index) => [`${line}${suffix}`, { field: `f2_${31 + index}[0]`, label: `${line}.` }])),
});
/** Each schedule's "Name(s) shown on return". */
const names = (field: string): Record<string, IrsPlace> => ({ names: { field, label: "Name(s) shown on" } });
/** Iowa's amounts, each its dollars' field (by its name, which is its label) and its cents' field, named "<field> (cents)". */
const iowaAmounts = (amounts: Record<string, string>): Record<string, IrsPlace> =>
  Object.fromEntries(Object.entries(amounts).map(([key, field]) => [key, { field, label: field, cents: `${field} (cents)` }]));
/** A Kansas form's fields, each labelled by its name (its tooltip can name another field: Form K-40's "Enter "2" in this box" says "enter the first four letters of your last name"). */
const ksByName = (fields: IrsField[]): IrsField[] => fields.map((field) => ({ ...field, label: field.name.replace(/#\d+$/, "") }));
/** A Kansas field named here: its name, which is its label, with what kind of place it is. */
const ks = (field: string, kind: Omit<IrsPlace, "field" | "label"> = {}): IrsPlace => ({ field, label: field.replace(/#\d+$/, ""), ...kind });
/**
 * The line a Kansas field's name starts with: Form K-40's "1 federal adjusted gross income, …" is 1, Schedule S's "line a1
 * state and municipal bond interest" A1, Kansas Schedule A's "8a Home mortgage interest …" 8a and "1. Medical and dental
 * expenses …" 1. Form K-40's codes beside lines 41 and 42 ("41 school district number", "43 Historic Site number") aren't
 * amounts.
 */
function ksLineOf(label: string): string | null {
  if (/ number$/i.test(label)) return null;
  const schedule = /^line a(\d{1,2}) /.exec(label);
  if (schedule) return `A${schedule[1]}`;
  return /^(\d{1,2}[a-d]?)[.\s]/.exec(label)?.[1] ?? null;
}
/** A field whose name is its label (Indiana's), as it is named, with what kind of place it is. */
const byName = (field: string, kind: Omit<IrsPlace, "field" | "label"> = {}): IrsPlace => ({ field, label: field.replace(/#\d+$/, ""), ...kind });
/** Indiana's fields, each labelled by its name, as their tooltips don't say their line ("Enter the amount"). */
const labelledByName = (fields: IrsField[]): IrsField[] => fields.map((field) => ({ ...field, label: field.name.replace(/#\d+$/, "") }));

/**
 * The places on an IRS form that aren't amount rows found by their line number, by their field and a piece of its
 * label: the names, the filing status and other ticks, a count, an amount whose label doesn't start with its line
 * number, and each column of a table of dependants (`<name>@<column>`). The social security numbers, the address and
 * the other boxes Taxi doesn't know stay for the person to fill in.
 */
const IRS_PLACES: Record<string, Record<string, IrsPlace>> = {
  // Kansas's Form K-40 (ksrevenue.gov): its amounts are found by the line their fields' names start with (ksLineOf). Named
  // here: the names, the filing status and residency boxes, page 1's exemptions (each box, count and amount, by its
  // name), each minus box beside lines 1 to 3, and the dependants' names and relationships, six rows on page 1 (their
  // dates of birth and SSNs stay for the person).
  K40: {
    firstName: ks("your first name"),
    lastName: ks("your last name"),
    spouseFirstName: ks("spouses first name"),
    spouseLastName: ks("spouses last name"),
    single: ks("filing status - single"),
    joint: ks("filing status - married filing joint"),
    separate: ks("filing status - married filing separate"),
    hoh: ks("filing status - head of household"),
    resident: ks("residency status - resident"),
    jointBox: ks("Check Box - Married individuals filing a joint return, check the box to the left, enter 2 in the box to the right and enter $18,320 in the currency box"),
    jointCount: ks('Enter "2" in this box - Only if Married filing Joint', { count: true }),
    jointAmount: ks("Enter $18,320 - Only if Married Filing Joint Return"),
    singleBox: ks(
      'Check Box - Married individuals filing a seperate return, individuals with a filing status of Single or Head of Household, check the box to the left, enter "1" in the box to the right and $9,160 in the currency box',
    ),
    singleCount: ks('Enter "1" in this box - Only if married filing seperate, filing status of single, or Heads of Household', { count: true }),
    singleAmount: ks("Enter $9,160 - Only if married filing seperate, filing status of single, or Heads of Household"),
    hohAmount: ks("If filing status is Head of Household, enter $2,320. If not - leave blank"),
    dependentsCount: ks(
      "Dependents, enter the number of individuals you may claim as a dependent in the first box, multiply by $2,320 and enter total in the currency box to the right",
      { count: true },
    ),
    dependentsAmount: ks("multiply number of dependents by $2,320 and enter total here"),
    bornCount: ks("Enter the number of children you may claim as a dependent who were born in this tax year", { count: true }),
    bornAmount: ks("multiply number of exemptions by $2,320 and enter total here_1"),
    // The stillborn child's and the disabled veteran's lines: the PDF names the first amount after the dependants' and
    // the second with 2025's $2,250, though the 2026 form prints $2,320.
    stillbornCount: ks("An additional exemption is allowed for the parent(s) of a child who is stillborn during this tax year", { count: true }),
    stillbornAmount: ks("multiply number of dependents by $2,320 and enter total here_1"),
    veteransCount: ks(
      "If claiming the Disabled Veteran Personal Exemption Allowance, in the first box enter the total number of disabled veterand being claimed including yourself. Multiply by $2,250 and enter total in the currency box to the right",
      { count: true },
    ),
    veteransAmount: ks("Multiply number of disabled veterans being claimed by $2,250 and enter result here"),
    exemptionsCount: ks("total kansas exemptions", { count: true }),
    exemptionsAmount: ks("Total Kansas Exemption Amount. Add all amounts and enter result here"),
    minus1: ks("1 if a negative check this field"),
    minus2: ks("2 if a negative check this field"),
    minus3: ks("3 if a negative check this field"),
    ...Object.fromEntries(
      ["", "_1", "_2", "_3", "_4", "_5"].flatMap((suffix, index) => [
        [`name@${index + 1}`, ks(`enter requested information for all persons claimed as a dependent - name${suffix}`)],
        [`relationship@${index + 1}`, ks(`enter requested information for all persons claimed as a dependent - relationship${suffix}`)],
      ]),
    ),
  },
  // Kansas's Schedule S: page 1's names (each field has a box on page 2 too, `#2`), and line A27's minus box, which the
  // PDF names "line a25 net modification - negative".
  KSSCHS: {
    firstName: ks("your first name#1"),
    lastName: ks("your last name#1"),
    spouseFirstName: ks("spouses first name#1"),
    spouseLastName: ks("spouses last name#1"),
    minusA27: ks("line a25 net modification - negative"),
  },
  // Kansas Schedule A: the names, and the box for itemizing on the federal return.
  KSSCHA: {
    firstName: ks("Your First Name"),
    lastName: ks("Last Name"),
    spouseFirstName: ks("Spouse First Name"),
    spouseLastName: ks("Spouse Last Name"),
    federalItemized: ks("Check this box if you claimed itemized deductions on your federal return"),
  },
  // The Missouri Department of Revenue's fill-in forms (dor.mo.gov), placed by their fields' names, whose tooltips (TU)
  // name no line: each amount is a box of its own, its text not set to the right (`amount`), and a column Y or S is a row
  // of its own (`line1Y`, `line1S`), named in words in the form's byHand. On Form MO-A, four fields have two boxes each,
  // which the form fills with the same value: "ABLE Yourself" and "ABLE Spouse" (lines 6 and 15; Taxi lists line 15, the
  // second box), "Taxable Pension Spouse" (Part 3, Section A line 1S and Section B line 6S) and "Earnings Taxes" (Part 2
  // line 10 and the Net State Income Taxes worksheet's line 3): the form's byHand notes say so.
  MO1040: {
    single: { field: "Check Box 6", label: "Single Filing Status" },
    claimed: { field: "Check Box 7", label: "Claimed as Dependent" },
    combined: { field: "Check Box 8", label: "Married Filing Combined" },
    separate: { field: "Married Filing Separately", label: "Married Filing Separately" },
    hoh: { field: "Head of Household", label: "Head of Household" },
    widow: { field: "Qualifying Widow(er)", label: "Qualifying Widow(er)" },
    age62Y: { field: "Age 62-64 Yourself", label: "yourself is Age 62 to Age 64" },
    age62S: { field: "Age 62-64 Spouse", label: "spouse is Age 62 to Age 64" },
    age65Y: { field: "Age 65 or Older Yourself", label: "yourself is age 65 or older" },
    age65S: { field: "Age 65 or older Spouse", label: "spouse is age 65 or older" },
    blindY: { field: "Blind yourself", label: "yourself is blind" },
    blindS: { field: "Blind spouse", label: "spouse is blind" },
    disabledY: { field: "Disabled yourself", label: "yourself is 100% disabled" },
    federalReturn: { field: "Federal Return", label: "federal return is attached" },
    line1Y: { field: "FAGI Yourself 1", label: "FAGI yourself", amount: true },
    line1S: { field: "FAGI Spouse 1", label: "Spouse's FAGI", amount: true },
    line2Y: { field: "Total Addtions Yourself 1", label: "Total Addions Yourself", amount: true },
    line2S: { field: "Total Additions Spouse 1", label: "Total Additions Spouse", amount: true },
    line3Y: { field: "Total Income Yourself 1", label: "Total Income Yourself", amount: true },
    line3S: { field: "Total Income Spouse 1", label: "Total Income Spouse", amount: true },
    line4Y: { field: "Enter Total Subractions Yourself 1", label: "Total Subractions Yourself", amount: true },
    line4S: { field: "Total Subtractions Spouse 1", label: "Total Subtractions Spouse", amount: true },
    line5Y: { field: "Missouri Adjusted Gross Income Yourself 1", label: "Adjusted Gross Income-Yourself", amount: true },
    line5S: { field: "Missouri Adjusted Gross Income Spouse 1", label: "Adjusted Gross Income-Spouse", amount: true },
    "6": { field: "Total MAGI 1", label: "Total Missouri Adjusted Gross Income", amount: true },
    line7Y: { field: "Income Percentage Yourself 1", label: "Income Perecentage Yourself", amount: true },
    line7S: { field: "Income Percentage Spouse 1", label: "Income Perecentage Spouse", amount: true },
    "8": { field: "Pension Exemption 1", label: "Pension, Social Security", amount: true },
    "9": { field: "Federal Tax 1", label: "Tax from federal return", amount: true },
    "10": { field: "Other Federal Tax 1", label: "other tax from federal return", amount: true },
    "11": { field: "Total Federal Tax 1", label: "Total tax from federal return", amount: true },
    "12": { field: "Federal tax percentage 1", label: "federal tax percentage", amount: true },
    "13": { field: "Federal income tax deduction 1", label: "federal income tax deduction", amount: true },
    "14": { field: "Missouri standard or itemized deduction 1", label: "Missouri standard deduction", amount: true },
    "15": { field: "Additional exemption for HOH or Qualifying Widow(er) 1", label: "additional deduction for head of household", amount: true },
    "16": { field: "Long term car insurance deduction 1", label: "long term care insurance deduction", amount: true },
    "17": { field: "Health Care sharing ministry deduction 1", label: "health care sharing ministry deduction", amount: true },
    "18": { field: "Active Duty Military deduction 1", label: "Active Duty Military Deduction", amount: true },
    "19": { field: "Inactive Duty Military Deduction 1", label: "inactive duty military deduction", amount: true },
    "25": { field: "Total Deductions 2", label: "Total Deductions", amount: true },
    "26": { field: "Subtotal 2", label: "subtract line 25 from line 6", amount: true },
    line27Y: { field: "Deduction Percent Yourself 2", label: "Lines 7Y", amount: true },
    line27S: { field: "Deduction Percent Spouse 2", label: "Lines 7S", amount: true },
    line29Y: { field: "Taxable income yourself 2", label: "Taxable income yourself", amount: true },
    line29S: { field: "Taxable income spouse 2", label: "Taxable income spouse", amount: true },
    line30Y: { field: "Tax yourself 2", label: "Tax yourself", amount: true },
    line30S: { field: "Tax spouse 2", label: "Tax spouse", amount: true },
    line32Y: { field: "MO income percent yourself 2", label: "MO income percentage yourself", amount: true },
    line32S: { field: "MO income percent spouse 2", label: "MO income percentage spouse", amount: true },
    line33Y: { field: "Balance 2", label: "subtract line 31y from line 30y", amount: true },
    line33S: { field: "Balance spouse 2", label: "subtract line 31s from line 30s", amount: true },
    line35Y: { field: "Subtotal yourself 2", label: "Subtotal yourself", amount: true },
    line35S: { field: "Subtotal spouse 2", label: "Subtotal spouse", amount: true },
    "36": { field: "Total tax 2", label: "Total tax", amount: true },
    "37": { field: "Missouri withholding 2", label: "Missouri Withholding amount", amount: true },
    "38": { field: "Missouri estimated tax payments 2", label: "estimated tax payments", amount: true },
    "43": { field: "Property tax credit 2", label: "Property tax credit", amount: true },
    "44": { field: "Working family tax credit 2", label: "working family tax credit", amount: true },
    "45": { field: "Total payments and credits 2", label: "total payments and credit", amount: true },
    "49": { field: "Overpayment 2", label: "Overpayment amount", amount: true },
    "53": { field: "Refund 1", label: "subtract Lines 50, 51, and 52", amount: true },
    "54": { field: "Underpayment", label: "If line 36 is larger than line 45", amount: true },
    "56": { field: "Amount Due", label: "Amount Due", amount: true },
  },
  MOA: {
    line1Y: { field: "Yourself Interest on State and Local", label: "interest on state and local", amount: true },
    line1S: { field: "Spouse Interest on State and Local", label: "interest on state and local", amount: true },
    line7Y: { field: "Total Additions Yourself", label: "total Additions", amount: true },
    line7S: { field: "Total Additions Spouse", label: "total additions Spouse", amount: true },
    line8Y: { field: "Exempt Fed Interest Yourself", label: "exempt federal", amount: true },
    line8S: { field: "Exempt Fed Interest Spouse", label: "exempt federal", amount: true },
    line10Y: { field: "Military Retirement Yourself", label: "military retirement benefits for Yourself", amount: true },
    line10S: { field: "Military Retirement Spouse", label: "military retirement benefits for Spouse", amount: true },
    line12Y: { field: "529 Contributions Yourself", label: "529 plan", amount: true },
    line12S: { field: "529 Contributions Spouse", label: "529 plan", amount: true },
    line13Y: { field: "QHIP Yourself", label: "Health Insurance Premiums Yourself", amount: true },
    line13S: { field: "QHIP Spouse", label: "health insurance premiums Spouse", amount: true },
    line15Y: { field: "ABLE Yourself#2", label: "Achieving a Better", amount: true },
    line15S: { field: "ABLE Spouse#2", label: "Achieving a Better", amount: true },
    line17Y: { field: "Business Income Deduction Yourself", label: "Business Income Deduction Yourself", amount: true },
    line17S: { field: "Business Income Deduction Spouse", label: "Business Income Deduction Spouse", amount: true },
    line18Y: { field: "Capital Gain Yourself", label: "Capital Gain Yourself", amount: true },
    line18S: { field: "Capital Gain Spouse", label: "Capital Gain Spouse", amount: true },
    line19Y: { field: "Total Subtractions Yourself", label: "Total Subtractions Yourself", amount: true },
    line19S: { field: "Total Subtractions Spouse", label: "Total Subtractions Spouse", amount: true },
    itemized1: { field: "Fed Itemized Deductions", label: "itemized deductions", amount: true },
    itemized2: { field: "Social Security Tax", label: "Social Security Tax Yourself", amount: true },
    itemized3: { field: "Social Security Tax Spouse", label: "Social Security Tax Spouse", amount: true },
    itemized6: { field: "Medicare Tax", label: "Medicare Tax", amount: true },
    itemized7: { field: "Self Employment Tax", label: "Self Employment Tax", amount: true },
    itemized8: { field: "Total Line", label: "Add lines 1 through 7", amount: true },
    itemized9: { field: "State and local ", label: "State and local income taxes from federal schedule A", amount: true },
    itemized10: { field: "Earnings Taxes#1", label: "earnings tax", amount: true },
    itemized11: { field: "Net State Income Taxes", label: "Net state income taxes", amount: true },
    itemized12: { field: "Missouri Itemized Deduction", label: "Missouri Itemized Deductions", amount: true },
    worksheet1: { field: "State and Local Sum", label: "sum of your state and local taxes", amount: true },
    worksheet2: { field: "State and Local Income Taxes", label: "state and local income taxes", amount: true },
    worksheet3: { field: "Earnings Taxes#2", label: "earnings tax", amount: true },
    worksheet4: { field: "Subtract ", label: "Subtract Line 3 from Line 2", amount: true },
    worksheet5: { field: "Divide", label: "Divide Line 4 by Line 1", amount: true },
    worksheet6: { field: "Fed Schedule A Amount", label: "Line 5e", amount: true },
    worksheet7: { field: "Multiply", label: "Multiply Line 6", amount: true },
    a1Y: { field: "Taxable Pension", label: "public sources yourself", amount: true },
    a1S: { field: "Taxable Pension Spouse#1", label: "Spouse", amount: true },
    a2Y: { field: "Max pension", label: "line 1Y", amount: true },
    a2S: { field: "Max pension spouse", label: "Line 1S", amount: true },
    a3Y: { field: "Taxable Social Security Calc Yourself", label: "Line 3y", amount: true },
    a3S: { field: "Taxable Social Security Amount Spouse", label: "Line 3s", amount: true },
    a4Y: { field: "Pension SS Calc Yourself", label: "Subtract line 3y", amount: true },
    a4S: { field: "Pension SS Calc Spouse", label: "Subtract Line 3S", amount: true },
    a5: { field: "Total public pension", label: "Total public pension", amount: true },
    b1: { field: "Missouri Adjusted Gross Income", label: "Missouri Adjusted Gross Income", amount: true },
    b2: { field: "Taxable SS Benefits", label: "Taxable Social Security Benefits", amount: true },
    b3: { field: "MAGI calc", label: "Subtract Line 2 from Line 1", amount: true },
    b4: { field: "Filing Status Amount", label: "filing status amount", amount: true },
    b5: { field: "Filing Status Subtract", label: "Subtract Line 4 from Line 3", amount: true },
    b6Y: { field: "Taxable Pension Yourself", label: "private sources yourself", amount: true },
    b6S: { field: "Taxable Pension Spouse#2", label: "Spouse", amount: true },
    b7Y: { field: "Max Pension Yourself", label: "6y or $6,000", amount: true },
    b7S: { field: "Max Pension Spouse", label: "Line 6S or $6,000", amount: true },
    b8: { field: "Max Pension Addition", label: "Add Lines 7Y and 7S", amount: true },
    b9: { field: "Total Private Pension", label: "total private pension", amount: true },
    c1Y: { field: "Taxable Social Security Benefits Yourself", label: "social security benefits Yourself", amount: true },
    c1S: { field: "Taxable Social Security Benefits Spouse", label: "social security benfits spouse", amount: true },
    c2Y: { field: "Taxable Social Security Disability benefits", label: "social security disability benefits", amount: true },
    c2S: { field: "Taxable Social Security Disability Spouse", label: "disability benefits spouse", amount: true },
    c3Y: { field: "SS or SSD", label: "line 1y or 2y", amount: true },
    c3S: { field: "SS or SSD Spouse", label: "Line 1S or 2S", amount: true },
    c4: { field: "Total SSS or SSD", label: "add lines 3y and 3s", amount: true },
    d: { field: "Total Calculation", label: "line 5 from section", amount: true },
  },
  MO5695: {
    "1": { field: "1", label: "1", amount: true },
    "2": { field: "2", label: "2", amount: true },
    "3": { field: "3", label: "3", amount: true },
    line4Y: { field: "4Y", label: "4Y", amount: true },
    line4S: { field: "4S", label: "4S", amount: true },
    line5Y: { field: "5Y", label: "5Y", amount: true },
    line5S: { field: "5S", label: "5S", amount: true },
    line6Y: { field: "6Y", label: "6Y", amount: true },
    line6S: { field: "6S", label: "6S", amount: true },
    line7Y: { field: "7Y", label: "7Y", amount: true },
    line7S: { field: "7S", label: "7S", amount: true },
    "8": { field: "8", label: "8", amount: true },
    line9Y: { field: "9Y", label: "9Y", amount: true },
    line9S: { field: "9S", label: "9S", amount: true },
    "10": { field: "10", label: "10", amount: true },
    "11": { field: "11", label: "11", amount: true },
    "12": { field: "12", label: "12", amount: true },
    "13": { field: "13", label: "13", amount: true },
    "14": { field: "14", label: "14", amount: true },
    "15": { field: "15", label: "15", amount: true },
    "16": { field: "16", label: "16", amount: true },
    line17Y: { field: "17Y", label: "17Y", amount: true },
    line17S: { field: "17S", label: "17S", amount: true },
  },
  MOPTS: {
    qualA: { field: "65 Or older", label: "65 years of age or older" },
    qualB: { field: "100% Disabled Veteran", label: "100% Disabled Veteran" },
    qualC: { field: "100% Disabled", label: "100% disabled" },
    qualD: { field: "60 or older", label: "surving spouse benefits" },
    single: { field: "Single", label: "Single" },
    combined: { field: "Married Filing Combined", label: "Married Filing Combined" },
    apart: { field: "Married Living Separate", label: "married living separate" },
    "1": { field: "Income from 1040", label: "MO-1040, Line 6", amount: true },
    "2": { field: "Nontaxable Social Security benefits", label: "non taxable social security", amount: true },
    "3": { field: "Total Pention and Annuities", label: "pensions, annuities", amount: true },
    "5": { field: "Veterans payments", label: "veterans payments", amount: true },
    "6": { field: "Public Assistance and SSI", label: "received by you, your spouse", amount: true },
    "7": { field: "Nonbusiness Loss ", label: "nonbusiness loss", amount: true },
    "8": { field: "Total Household income", label: "total household income", amount: true },
    "9": { field: "Filing Status Amount", label: "filing status amount", amount: true },
    "10": { field: "Net Household income", label: "net household income", amount: true },
    "11": { field: "Property Tax Paid", label: "property t", amount: true },
    "12": { field: "Rent Amount", label: "Certification of", amount: true },
    "13": { field: "Total Real Estate or Rent", label: "Lines 11 and 12", amount: true },
    "14": { field: "Chart Total", label: "chart", amount: true },
  },
  MOCRP: {
    typeA: { field: "Rental Type#1", label: "rental unit type" },
    typeB: { field: "Rental Type#2", label: "rental unit type" },
    typeE: { field: "Rental Type#5", label: "rental unit type" },
    typeG: { field: "Rental Type#7", label: "rental unit type" },
    shared1: { field: "Shared Residence Percent#1", label: "Shared Residence" },
    shared2: { field: "Shared Residence Percent#2", label: "Shared Residence" },
    shared3: { field: "Shared Residence Percent#3", label: "Shared Residence" },
    "6": { field: "Gross Rent Paid", label: "gross rent", amount: true },
    "7": { field: "Rental Type Percent", label: "corresponding percent", amount: true },
    "8": { field: "Net Rent Paid", label: "net rent paid", amount: true },
    "9": { field: "Rent Credit Calculation", label: "Multiply Line 8 by 20%", amount: true },
  },
  MOWFTC: {
    line1Yes: { field: "Check Box 1#1", label: "" },
    line2No: { field: "Checkbox 2#2", label: "" },
    line3No: { field: "Checkbox 3#2", label: "" },
    "5": { field: "5", label: "5", amount: true },
    "6": { field: "6", label: "6", amount: true },
    "7": { field: "7", label: "7", amount: true },
    "8": { field: "8", label: "8", amount: true },
    "9": { field: "9", label: "9", amount: true },
    "10": { field: "10", label: "10", amount: true },
  },
  // Minnesota's forms (revenue.state.mn.us), placed by their fields' names (readMnFields): Form M1's lines A to F, its
  // names and filing status; the columns A (you) and B (your spouse) of Schedules M1MA and M1SLC, each a box of its own
  // (`line1A`); Schedule M1W's rows of
  // Forms W-2 (columns C and D, five to a form, their boxes set to the left); Schedule M1DQC's three columns of dependants; and Schedule M1ED, whose
  // fields' names are one line ahead of the lines it prints ("m1edline8" is its line 7).
  MN1: {
    firstName: { field: "yourfirstnameandinitial", label: "yourfirstname" },
    lastName: { field: "LastName", label: "LastName" },
    spouseFirstName: { field: "SpousesFirstNameandInitial", label: "SpousesFirstName" },
    spouseLastName: { field: "Spouseslastname", label: "Spouseslastname" },
    single: { field: "checkifsingle", label: "checkifsingle" },
    joint: { field: "checkifmarriedfilingjoint", label: "checkifmarriedfilingjoint" },
    separate: { field: "checkifmarriedfilingseparately", label: "checkifmarriedfilingseparately" },
    hoh: { field: "checkifheadofhousehold", label: "checkifheadofhousehold" },
    qss: { field: "checkifqualifyingwidower", label: "checkifqualifyingwidower" },
    separateSpouseName: { field: "Enterspousename", label: "Enterspousename" },
    A: { field: "wages, salaries, tips", label: "wages" },
    B: { field: "irapensionsannuities", label: "irapensions" },
    D: { field: "FAGI", label: "FAGI" },
    E: { field: "SS benefits", label: "SS benefits" },
    F: { field: "taxabke SS benefits", label: "SS benefits" },
  },
  MNW: {
    "wages@1": { field: "c1", label: "c1", amount: true },
    "withheld@1": { field: "d1", label: "d1", amount: true },
    "wages@2": { field: "c2", label: "c2", amount: true },
    "withheld@2": { field: "d2", label: "d2", amount: true },
    "wages@3": { field: "c3", label: "c3", amount: true },
    "withheld@3": { field: "d3", label: "d3", amount: true },
    "wages@4": { field: "c4", label: "c4", amount: true },
    "withheld@4": { field: "d4", label: "d4", amount: true },
    "wages@5": { field: "c5", label: "c5", amount: true },
    "withheld@5": { field: "d5", label: "d5", amount: true },
  },
  MNDQC: {
    "firstName@1": { field: "a1", label: "a1" },
    "lastName@1": { field: "a2", label: "a2" },
    "dependent@1": { field: "a6", label: "a6" },
    "months@1": { field: "a8", label: "a8", count: true },
    "qualifying@1": { field: "Check the box if they are a qualifying older child a11", label: "a11" },
    "older@1": { field: "a12a", label: "a12a" },
    "firstName@2": { field: "b1", label: "b1" },
    "lastName@2": { field: "b2", label: "b2" },
    "dependent@2": { field: "b6", label: "b6" },
    "months@2": { field: "b8b", label: "b8b", count: true },
    "qualifying@2": { field: "b11", label: "b11" },
    "older@2": { field: "b12", label: "b12" },
    "firstName@3": { field: "c1", label: "c1" },
    "lastName@3": { field: "c2", label: "c2" },
    "dependent@3": { field: "c6", label: "c6" },
    "months@3": { field: "c8c", label: "c8c", count: true },
    "qualifying@3": { field: "c11", label: "c11" },
    "older@3": { field: "c12", label: "c12" },
  },
  MNMA: {
    line1A: { field: "M1MAline1a", label: "M1MAline1a" },
    line1B: { field: "M1MAline1b", label: "M1MAline1b" },
    line2A: { field: "M1MAline2a", label: "M1MAline2a" },
    line2B: { field: "M1MAline2b", label: "M1MAline2b" },
    line3A: { field: "M1MAline3a", label: "M1MAline3a" },
    line3B: { field: "M1MAline3b", label: "M1MAline3b" },
    line4A: { field: "M1MAline4a", label: "M1MAline4a" },
    line4B: { field: "M1MAline4b", label: "M1MAline4b" },
    line5A: { field: "M1MAline5a", label: "M1MAline5a" },
    line5B: { field: "M1MAline5b", label: "M1MAline5b" },
    "6": { field: "M1MAline6b", label: "M1MAline6b" },
  },
  // Column B's line 7 is named "M1SLCline7n" in the PDF.
  MNSLC: {
    line1A: { field: "M1SLCline1a", label: "M1SLCline1a" },
    line2A: { field: "M1SLCline2a", label: "M1SLCline2a" },
    line3A: { field: "M1SLCline3a", label: "M1SLCline3a" },
    line4A: { field: "M1SLCline4a", label: "M1SLCline4a" },
    line5A: { field: "M1SLCline5a", label: "M1SLCline5a" },
    line6A: { field: "M1SLCline6a", label: "M1SLCline6a" },
    line7A: { field: "M1SLCline7a", label: "M1SLCline7a" },
    line8A: { field: "M1SLCline8a", label: "M1SLCline8a" },
    line9A: { field: "M1SLCline9a", label: "M1SLCline9a" },
    line10A: { field: "M1SLCline10a", label: "M1SLCline10a" },
    line11A: { field: "M1SLCline11a", label: "M1SLCline11a" },
    line13A: { field: "M1SLCline13a", label: "M1SLCline13a" },
    line14A: { field: "M1SLCline14a", label: "M1SLCline14a" },
    line1B: { field: "M1SLCline1b", label: "M1SLCline1b" },
    line2B: { field: "M1SLCline2b", label: "M1SLCline2b" },
    line3B: { field: "M1SLCline3b", label: "M1SLCline3b" },
    line4B: { field: "M1SLCline4b", label: "M1SLCline4b" },
    line5B: { field: "M1SLCline5b", label: "M1SLCline5b" },
    line6B: { field: "M1SLCline6b", label: "M1SLCline6b" },
    line7B: { field: "M1SLCline7n", label: "M1SLCline7n" },
    line8B: { field: "M1SLCline8b", label: "M1SLCline8b" },
    line9B: { field: "M1SLCline9b", label: "M1SLCline9b" },
    line10B: { field: "M1SLCline10b", label: "M1SLCline10b" },
    line11B: { field: "M1SLCline11b", label: "M1SLCline11b" },
    line13B: { field: "M1SLCline13b", label: "M1SLCline13b" },
    line14B: { field: "M1SLCline14b", label: "M1SLCline14b" },
    "15": { field: "M1SLCline15b", label: "M1SLCline15b" },
  },
  // Schedules M1CWFC and M1QPEN: their lines' boxes aren't set to the right, so each is named as an amount (a count).
  MNCWFC: {
    "1": { field: "1", label: "1", amount: true },
    "2": { field: "2", label: "2", amount: true },
    "3": { field: "3", label: "3", amount: true },
    "4": { field: "4", label: "4", amount: true },
    "5": { field: "5", label: "5", amount: true },
    "6": { field: "6", label: "6", amount: true },
    "7": { field: "7", label: "7", count: true },
    "8": { field: "8", label: "8", amount: true },
    "9": { field: "9", label: "9", amount: true },
    "10": { field: "10", label: "10", amount: true },
    "11": { field: "11", label: "11", amount: true },
    "12": { field: "12", label: "12", amount: true },
    "13": { field: "13", label: "13", amount: true },
    "14": { field: "14", label: "14", amount: true },
    "15": { field: "15", label: "15", amount: true },
  },
  MNQPEN: {
    "1": { field: "1", label: "1", amount: true },
    "2": { field: "2", label: "2", amount: true },
    "3": { field: "3", label: "3", amount: true },
    "4": { field: "4", label: "4", amount: true },
    "5": { field: "5", label: "5", amount: true },
    "6": { field: "6", label: "6", amount: true },
    "7": { field: "7", label: "7", count: true },
    "8": { field: "8b", label: "8b", amount: true },
    "9": { field: "9", label: "9", amount: true },
    "10": { field: "10", label: "10", amount: true },
  },
  MNED: {
    children: { field: "numberofqualifyingchildren", label: "numberofqualifyingchildren" },
    "7": { field: "m1edline8", label: "m1edline8" },
    "8": { field: "m1edline9", label: "m1edline9" },
    "9": { field: "m1edline10", label: "m1edline10" },
    "10": { field: "m1edline11", label: "m1edline11" },
    "11": { field: "m1edline12", label: "m1edline12" },
    "12": { field: "m1edline13", label: "m1edline13" },
  },
  // Arizona's Form 140 (azdor.gov): its fields are named by their line, so its amount rows are found by name (azLineOf),
  // but page 6's ("6A" … "6W" in order, not by the letters printed beside them) and the lines with no field: page 3's
  // 8C and page 6's X and Z, at the line code printed in another field's column (`printed`). Line 1's names, the filing
  // status (box 4 joint, 5 head of household, 7 single; box 6 is refused), boxes 8 to 10b's numbers, the dependents of
  // boxes 10a and 10b (lines 10c to 10e on page 1, 10f to 10p on page 4, Part 1; their SSNs stay for the person) and
  // "For more space, check the box", the deduction's boxes 43I and 43S and box 44C, and each later page's "Your Name".
  AZ140: {
    firstName: { field: "1a", label: "1a" },
    lastName: { field: "1b#1", label: "1b" },
    spouseFirstName: { field: "1d", label: "1d" },
    spouseLastName: { field: "1e", label: "1e" },
    names2: { field: "1b#2", label: "1b" },
    names3: { field: "1b#3", label: "1b" },
    names4: { field: "1b#4", label: "1b" },
    names6: { field: "1b#6", label: "1b" },
    joint: { field: "Filing Status#1", label: "Filing Status" },
    hoh: { field: "Filing Status#2", label: "Filing Status" },
    single: { field: "Filing Status#4", label: "Filing Status" },
    "8": { field: "8", label: "8", count: true },
    "9": { field: "9", label: "9", count: true },
    "10a": { field: "10a", label: "10a", count: true },
    "10b": { field: "10b", label: "10b", count: true },
    more: { field: "10a_10b check box", label: "10a_10b check box" },
    ...Object.fromEntries(
      ["c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p"].flatMap((row, index) => {
        // Line 10o's name and relationship boxes are each two fields in one place: the first is placed.
        const twice = row === "o" ? "#1" : "";
        return [
          [`firstName@${index + 1}`, { field: `10${row} First${twice}`, label: `10${row} First` }],
          [`lastName@${index + 1}`, { field: `10${row} Last${twice}`, label: `10${row} Last` }],
          [`relationship@${index + 1}`, { field: `10${row} Relationship${twice}`, label: `10${row} Relationship` }],
          [`months@${index + 1}`, { field: `10${row} Mo in Home`, label: `10${row} Mo in Home`, count: true }],
          [`under17@${index + 1}`, { field: `10${row}_10a check box`, label: `10${row}_10a check box` }],
          [`over17@${index + 1}`, { field: `10${row}_10b check box`, label: `10${row}_10b check box` }],
        ];
      }),
    ),
    itemized: { field: "Itemized/Standard#1", label: "Itemized/Standard" },
    standard: { field: "Itemized/Standard#2", label: "Itemized/Standard" },
    charitable: { field: "44C", label: "44C" },
    "8C": { field: "3_7c", label: "3_7c", printed: "8C" },
    T: { field: "6T", label: "6T" },
    U: { field: "6U", label: "6U" },
    V: { field: "6V", label: "6V" },
    X: { field: "6W", label: "6W", printed: "X" },
    Z: { field: "6W", label: "6W", printed: "Z" },
  },
  // Arizona Schedule A (azdor.gov): lines 1 to 15 by their fields' names; lines 16 to 18, whose fields aren't set to the
  // right, at the line codes printed in lines 15's and 11's columns. The names and the spouse's name.
  AZSCHA: {
    name: { field: "Name_TP.1", label: "Name_TP.1" },
    spouseName: { field: "Name2", label: "Name2" },
    "16": { field: "15", label: "15", printed: "16" },
    "17": { field: "15", label: "15", printed: "17" },
    "18": { field: "11", label: "11", printed: "18" },
  },
  // New Jersey's NJ-1040 (nj.gov): its fields' names don't say their line, so its amounts are read as rows of
  // one-character boxes by the line number printed beside them (digitRows), but for lines 37a to 37c, printed as "37a"
  // with no point and no number beside 37b and 37c, named by their first box. Lines 1 to 12 are its filing status ovals,
  // the exemptions' ovals and the number of each, and each exemption's amount; line 14's table, the dependents' names
  // and birth years (their SSNs, and the oval for one without health insurance, stay for the person).
  NJ1040: {
    single: { field: "Group1#1", label: "Group1" },
    joint: { field: "Group1#2", label: "Group1" },
    separate: { field: "Group1#3", label: "Group1" },
    hoh: { field: "Group1#4", label: "Group1" },
    qss: { field: "Group1#5", label: "Group1" },
    regularYou: { field: "Check Box39", label: "Check Box39" },
    regularSpouse: { field: "Check Box40", label: "Check Box40" },
    seniorYou: { field: "Check Box41", label: "Check Box41" },
    seniorSpouse: { field: "Check Box42", label: "Check Box42" },
    blindYou: { field: "Check Box43", label: "Check Box43" },
    blindSpouse: { field: "Check Box44", label: "Check Box44" },
    veteranYou: { field: "Check Box45", label: "Check Box45" },
    veteranSpouse: { field: "Check Box46", label: "Check Box46" },
    regularCount: { field: "Domestic", label: "Domestic", count: true },
    seniorCount: { field: "undefined_9", label: "undefined_9", count: true },
    blindCount: { field: "undefined_10", label: "undefined_10", count: true },
    veteranCount: { field: "undefined_11", label: "undefined_11", count: true },
    // Lines 10 to 12 give each number two boxes: a count ends in the second, as line 6's in its one box.
    childrenCount: { field: "undefined_12", label: "undefined_12", count: true },
    otherCount: { field: "undefined_13", label: "undefined_13", count: true },
    collegeCount: { field: "undefined_14", label: "undefined_14", count: true },
    "6": { field: "x  1000", label: "x  1000", count: true },
    "7": { field: "x  1000_2", label: "x  1000_2", count: true },
    "8": { field: "x  1000_3", label: "x  1000_3", count: true },
    "9": { field: "x  6000", label: "x  6000", count: true },
    "10": { field: "x  1500", label: "x  1500", count: true },
    "11": { field: "x  1500_2", label: "x  1500_2", count: true },
    "12": { field: "x  1000_4", label: "x  1000_4", count: true },
    ...Object.fromEntries([1, 2, 3, 4].map((row) => [`name@${row}`, { field: `Last Name First Name Middle Initial ${row}`, label: "Last Name First Name Middle Initial" }])),
    "birthYear@1": { field: "Birth Year", label: "Birth Year", cells: ["Text60", "Text61", "Text62"] },
    "birthYear@2": { field: "Text70", label: "Text70", cells: ["Text71", "Text72", "Text73"] },
    "birthYear@3": { field: "Text80", label: "Text80", cells: ["Text81", "Text82", "Text83"] },
    "birthYear@4": { field: "Text90", label: "Text90", cells: ["Text91", "Text92", "Text93"] },
    "37a": { field: "38b Block", label: "38b Block", digits: true },
    "37b": { field: "264", label: "264", digits: true },
    "37c": { field: "271", label: "271", digits: true },
    // Line 40b's ovals: homeowner, tenant or both, with line 40a.
    homeowner: { field: "Group182#1", label: "Group182" },
    tenant: { field: "Group182#2", label: "Group182" },
    both: { field: "Group182#3", label: "Group182" },
    // Page 1's digital-asset question (Yes, No); line 53c's oval for Schedule NJ-HCC enclosed; and the number of
    // dependents 5 or younger, in the box before line 65's amount (a field named 64).
    digitalAssetsYes: { field: "Groupda#1", label: "Groupda" },
    digitalAssetsNo: { field: "Groupda#2", label: "Groupda" },
    hccEnclosed: { field: "Check Box147", label: "Check Box147" },
    ctcCount: { field: "64", label: "64", count: true },
  },
  // New Jersey's schedules (nj.gov): each amount's dollars in a wide box and its cents in a small one to its right
  // (`cents`; Taxi Lead's answer Q1 on SUG-9752), by the fields' names, which don't say their line. NJ-BUS-1's line 4,
  // the businesses netted (the rows of each business stay for the person); NJ-BUS-2's lines for a business and a loss
  // carried forward (its partnership, S corporation and rent lines aren't in Taxi's scope), the percentage on line 10
  // and again in line 11's text; NJ-DOP's lines 2 and 4 (line 1's transactions stay for the person); NJ-HCC's Part I.
  NJBUS1: {
    names: { field: "Names as shown on Form NJ1040", label: "Names as shown" },
    "4": { field: "4_2", label: "4_2", cents: "Paty111ada44" },
  },
  NJBUS2: {
    names: { field: "Name of Estate or Trust as shown on Form NJ1040", label: "as shown on Form NJ1040" },
    "1a": { field: "4a", label: "4a", cents: "6b_2116446" },
    "1b": { field: "1b", label: "1b", cents: "6b_2ewfSDFvzfqwajkg;8" },
    "5b": { field: "5b", label: "5b", cents: "6b_2ewfSDFvz" },
    "6a": { field: "5a", label: "5a", cents: "6b_2aa11ss12s1aa" },
    "6b": { field: "6b", label: "6b", cents: "6b_2" },
    "7": { field: "7", label: "7", cents: "6b_2aa11ss12s1" },
    "8": { field: "8", label: "8", cents: "6b_2aa11ss12" },
    "9": { field: "9", label: "9", cents: "6b_2aa11ss" },
    "10": { field: "percentage", label: "percentage", count: true },
    "11": { field: "Adjustment Percentage", label: "Adjustment Percentage", cents: "6b_2aa11" },
    "11%": { field: "line 10", label: "line 10", count: true },
    "12": { field: "fill_20", label: "fill_20", cents: "6b_2aa" },
  },
  NJDOP: {
    names: { field: "Names as shown on Form NJ1040", label: "Names as shown" },
    "2": { field: "Capital Gains Distributions_2", label: "Capital Gains Distributions_2", cents: "f7a" },
    "4": { field: "Net Gains Add lines 1 2 and 3 Enter here and on line 19 If loss enter ZERO here and make no entry on line 19", label: "Net Gains", cents: "f9a" },
  },
  NJHCC: {
    names: { field: "Names as shown on Form NJ1040", label: "Names as shown" },
    covered: { field: "Group1#1", label: "Group1" },
  },
  // Schedule NJ-COJ (schedulenjcoj.pdf; SUG-12312): each amount one box in whole dollars, by the boxes' places (their
  // names don't say their line: line 7's column A is "8" and line 8's is "7"); line 3's percentage; column A's lines left
  // and B's right; line 10's No (the right of its two ovals; Yes is refused).
  NJCOJ: {
    names: { field: "Names as shown on Form NJ1040", label: "Names as shown" },
    "1": { field: "1", label: "1", amount: true },
    "2": { field: "2", label: "2", amount: true },
    "3": { field: "Max Allowable Credit", label: "Max Allowable Credit", amount: true },
    "4A": { field: "4", label: "4", amount: true },
    "4B": { field: "4_2", label: "4_2", amount: true },
    "5a": { field: "5a", label: "5a", amount: true },
    "5A": { field: "5", label: "5", amount: true },
    "6A": { field: "6", label: "6", amount: true },
    "6B": { field: " 0 6", label: "_6.", amount: true },
    "7A": { field: "8", label: "8", amount: true },
    "7B": { field: " 0 7", label: "_7.", amount: true },
    "8A": { field: "7", label: "7", amount: true },
    "8B": { field: " 0 8", label: "_8.", amount: true },
    "9a": { field: "9a", label: "9a", amount: true },
    "9A": { field: "9", label: "9", amount: true },
    "9B": { field: " 0 9", label: "_9.", amount: true },
    telecommuteNo: { field: "Group1#1", label: "Group1" },
  },
  // New Jersey's Form NJ-1040NR (1040nr.pdf; SUG-12316): each amount's dollars in a wide box and its cents in a small one
  // to its right (`cents`), column A left and column B right, by the boxes' places, as most fields' names don't say their
  // line (line 29's column A is "41!@#@!#@!", line 42's amount "48"). Page 1: the filing status boxes in the order printed
  // (1 single to 5 qualifying widow(er)), the two questions' Yes and No (a dwelling in New Jersey, telecommuting), the
  // digital-asset question, lines 6 to 9's boxes for you and your spouse and the number of each, lines 10 to 13c's
  // numbers, and line 14's four dependents (their SSNs stay for the person). Line 41's percentage, in the box before its
  // "%". The name and address, the residency dates (NJ Residency Status) and Part IV stay for the person.
  NJ1040NR: {
    single: { field: "Group1fs#1", label: "Group1fs" },
    joint: { field: "Group1fs#2", label: "Group1fs" },
    separate: { field: "Group1fs#3", label: "Group1fs" },
    hoh: { field: "Group1fs#4", label: "Group1fs" },
    qss: { field: "Group1fs#5", label: "Group1fs" },
    dwellingYes: { field: "dwelling#1", label: "dwelling" },
    dwellingNo: { field: "dwelling#2", label: "dwelling" },
    telecommuteNo: { field: "tele#2", label: "tele" },
    digitalAssetsYes: { field: "digital#1", label: "digital" },
    digitalAssetsNo: { field: "digital#2", label: "digital" },
    regularYou: { field: "Yourself", label: "Yourself" },
    regularSpouse: { field: "Spouse", label: "Spouse" },
    seniorYou: { field: "Yourself_2", label: "Yourself_2" },
    seniorSpouse: { field: "SpouseCU Partner", label: "SpouseCU Partner" },
    blindYou: { field: "Yourself_3", label: "Yourself_3" },
    blindSpouse: { field: "SpouseCU Partner_2", label: "SpouseCU Partner_2" },
    veteranYou: { field: "Yourself_4", label: "Yourself_4" },
    veteranSpouse: { field: "SpouseCU Partner_3", label: "SpouseCU Partner_3" },
    ...Object.fromEntries(["6", "7", "8", "9", "10", "11", "12", "13a", "13b", "13c"].map((line) => [line, { field: line, label: line, count: true }])),
    ...Object.fromEntries(["a", "b", "c", "d"].map((row, index) => [`name@${index + 1}`, { field: row, label: row }])),
    ...Object.fromEntries([1, 2, 3, 4].map((row) => [`birthYear@${row}`, { field: `Birth Year ${row}`, label: `Birth Year ${row}` }])),
    "15A": { field: "15a", label: "15a", cents: "15A" },
    "15B": { field: "15b", label: "15b", cents: "15BE" },
    "16A": { field: "16a", label: "16a", cents: "16cent" },
    "16B": { field: "16b", label: "16b", cents: "16cent 2" },
    "17A": { field: "17a", label: "17a", cents: "17cent" },
    "17B": { field: "17b", label: "17b", cents: "17cent 2" },
    "27A": { field: "27a", label: "27a", cents: "27cent" },
    "27B": { field: "27b", label: "27b", cents: "27cent 2" },
    "29A": { field: "41!@#@!#@!", label: "41!@#@!#@!", cents: "41A!@#@!#@!" },
    "29B": { field: "36", label: "36", cents: "36A" },
    "30": { field: "30", label: "30", cents: "30!!" },
    "31": { field: "31", label: "31", cents: "31A" },
    "37a": { field: "39", label: "39", cents: "39A" },
    "37b": { field: "54", label: "54", cents: "54A" },
    "37c": { field: "51", label: "51", cents: "51A" },
    "38": { field: "57A47", label: "57A47", cents: "57ae47" },
    "39": { field: "5157C__35ate34erdf", label: "5157C__35ate34erdf", cents: "51A57C__35ate34erdf57C__35ate34erdf57C__35ate34erdf" },
    "40": { field: "57A4757C__35ate34erdf57C__35ate34erdf", label: "57A4757C__35ate34erdf57C__35ate34erdf", cents: "57ae4757C__35ate34erdf57C__35ate34erdf57C__35ate34erdf" },
    "41": { field: "undefined_17", label: "undefined_17", amount: true },
    "42": { field: "48", label: "48", cents: "48A" },
    "47": { field: "53", label: "53", cents: "53A" },
    "49": { field: "56", label: "56", cents: "56A" },
    "50": { field: "57B50", label: "57B50", cents: "57be50" },
    "51": { field: "57C__35ate34erdf", label: "57C__35ate34erdf", cents: "57ce__35ate34erdf_" },
    "57": { field: "57Caa3", label: "57Caa3", cents: "57ce57Caa3" },
    "58": { field: "5857Caa3", label: "5857Caa3", cents: "58E57Caa3" },
    "59": { field: "57A", label: "57A", cents: "57ae" },
    "63": { field: "63", label: "63", cents: "63a" },
    "64": { field: "64", label: "64", cents: "64a" },
  },
  // Iowa's Form IA 1040 (revenue.iowa.gov): each field is named by its line and words ("2 Federal taxable income"; some
  // tooltips misname theirs: Schedule 1's "1A Interest" says "1 Interest"), and each amount has its dollars in one box
  // and its cents in a small one just right of it, "<the same name> (cents)" (`cents`), so every place is named here,
  // none found by a line number. Page 1: the names, the county number and the school district number (combs of two and
  // four cells), the five filing status boxes in the order printed (1 single to 5 qualifying surviving spouse), status
  // 1's "claimed on another person's Iowa return?" (Yes left, No right, as printed), status 3's spouse's Iowa taxable
  // income, and Step 3's number of each exemption (a box before its amount), its amounts and the four "Check if" boxes.
  // Page 2: the four rows of dependents (each one's SSN stays for the person) and the box for more than four, lines 1a to
  // 15, and the Step 5 box above line 5. Page 3: lines 16 to 33, line 24's first box (the child and dependent care
  // credit; the second is the early childhood development credit). Page 4: lines 34 to 37. Page 5: Schedule 1, its
  // lines by Taxi's line ids on that page (`p5:`), as its numbers repeat the IA 1040's. Each later page's "Taxpayer's
  // Name" is one field with a box on each of pages 2 to 6.
  IA1040: {
    firstName: { field: "First Name", label: "First Name" },
    lastName: { field: "Last Name", label: "Last Name" },
    spouseFirstName: { field: "Spouse's First Name", label: "Spouse's First Name" },
    spouseLastName: { field: "Spouse's Last Name", label: "Spouse's Last Name" },
    ...Object.fromEntries([2, 3, 4, 5, 6].map((page, index) => [`names${page}`, { field: `Taxpayers Name#${index + 1}`, label: "Taxpayers Name" }])),
    county: { field: "County No", label: "County No", comb: true },
    district: { field: "School District Number", label: "School District Number", comb: true },
    single: { field: "Filing Status#1", label: "Filing Status" },
    joint: { field: "Filing Status#2", label: "Filing Status" },
    separate: { field: "Filing Status#3", label: "Filing Status" },
    hoh: { field: "Filing Status#4", label: "Filing Status" },
    qss: { field: "Filing Status#5", label: "Filing Status" },
    claimedYes: { field: "Single - Claimed on another person's return?#1", label: "Claimed on another person's return?" },
    claimedNo: { field: "Single - Claimed on another person's return?#2", label: "Claimed on another person's return?" },
    "3aCount": { field: "a Personal Credit. Enter 1 (enter 2 if filing status 2 or 4)", label: "a Personal Credit", count: true },
    "3bCount": { field: "b Enter 1 for each taxpayer 65 or older and/or 1 for each taxpayer who is blind", label: "65 or older", count: true },
    "3cCount": { field: "IIIc Dependends", label: "IIIc Dependends", count: true },
    self65: { field: "Check if - over 65", label: "Check if - over 65" },
    selfBlind: { field: "Check if - blind", label: "Check if - blind" },
    spouse65: { field: "Check if - spouse over 65", label: "Check if - spouse over 65" },
    spouseBlind: { field: "Check if - Spouse is blind", label: "Check if - Spouse is blind" },
    more: { field: "If more than four dependents, check the box", label: "If more than four dependents" },
    ...Object.fromEntries(
      [1, 2, 3, 4].flatMap((row) => [
        [`firstName@${row}`, { field: `${row} Dependents first name`, label: "Dependents first name" }],
        [`lastName@${row}`, { field: `${row} Dependents last name`, label: "Dependents last name" }],
        [`relationship@${row}`, { field: `${row} Relationship`, label: "Relationship" }],
      ]),
    ),
    step5: { field: "Check if using alternate tax (line 5), tax reduction calculation (line 12), or low-income exemption", label: "Check if using alternate tax" },
    care: { field: "24 Check one#1", label: "24 Check one" },
    ...iowaAmounts({
      spouseNetIncome: "Spouse's net income",
      "3a": "III a Personal Credit",
      "3b": "b Amount for IIIb",
      "3c": "IIIc Dependends - Amount",
      "3d": "IIIc Total. Add lines a, b, and c",
      "1a": "1a Federal total income from federal 1040, line 9",
      "1b": "1b Federal adjustments to income from federal 1040, line 10",
      "1c": "1c Federal adjusted gross income from federal 1040, line 11",
      "1d": "1d Standard deduction or itemized deductions from federal 1040, line 12",
      "1e": "1e Qualified business income deduction from federal 1040, line 13",
      "1f": "1f Enhanced Deduction for Seniors from federal Schedule 1-A, line 37",
      "2": "2 Federal taxable income",
      "3": "3 Net Iowa modifications from IA 1040 Schedule 1, line 22",
      "4": "4 Iowa taxable income. Add lines 2 and 3",
      "5": "5 Iowa Tax from tables or alternate tax",
      "7": "7 Total Tax. Add lines 5 and 6",
      "8": "8 Total exemption credit amount from Step 3",
      "9": "9 Tuition and textbook credit for dependents K-12",
      "11": "11 Total Credits. Add lines 8, 9, and 10",
      "12": "12 BALANCE. Subtract line 11 from line 7",
      "14": "14 BALANCE. Subtract line 13 from line 12",
      "16": "16 BALANCE. Subtract line 15 from line 14",
      "18": "18 BALANCE. Subtract line 17 from line 16",
      "19": "19 School district surtax or EMS surtax",
      "20": "20 Total state and local tax. Add lines 18 and 19",
      "22": "22 Total contributions. Add lines 20 and 21",
      "24": "24 Amount",
      "25": "25 Iowa Earned Income Tax Credit",
      "28": "28 Iowa income tax withheld",
      "29": "29 Estimated and voucher payments",
      "30": "30 TOTAL. Add lines 23 through 29",
      "31a": "31a If line 30 is more than line 22, subtract line 22 from line 30",
      "32": "32 Amount of line 31 to be REFUNDED",
      "34": "34 If line 30 is less than line 22, subtract line 30 from line 22",
      "37": "37 TOTAL AMOUNT DUE. ADD lines 34, 35 and 36",
      "p5:1A": "1A Interest",
      "p5:1B": "1B Interest",
      "p5:2A": "2A Dividends",
      "p5:5B": "5B Social Security Benefits",
      "p5:7B": "7 IRA/Pension/Railroad Retirement Income",
      "p5:12A": "12A Total modifications to federal total income. Add lines 1 through 11",
      "p5:12B": "12B Total modifications to federal total income. Add lines 1 through 11",
      "p5:13": "13 Net modifications to federal total income.Subtract line 12 column B from A",
      "p5:14": "14 Education Savings Plans",
      "p5:15": "15 Health Insurance Deduction for taxpayers over 65",
      "p5:20": "20B Total modifications to federal taxable income. Add lines 14 through 19",
      "p5:21": "21 Net modifications to federal taxable income. Subtract line 20 column B from A",
    }),
  },
  // Indiana's forms (forms.in.gov): a field's name is its label, as its tooltip doesn't say its line ("Enter the
  // amount"), so an amount is the row of the line its name says ("Line 7", "Line 11a", CT-40's "Line 1A": nyLineOf).
  // Named here: the IT-40's names, its married filing separately box and its four county codes (a number in each box);
  // each schedule's "Name(s) shown on Form IT-40"; each count beside an amount, each code beside a line's entry and each
  // tick box; the amounts whose field is named otherwise ("Line 1.13" is Schedule 5's line 13, "Column E 10" IN-ABLE's
  // line 10, "Line 1 A 2" CC-40's Part 2 line 1, column A); and each column of a table (`<name>@<row>`). The SSNs, the
  // addresses, the dates, the bank account's boxes and the boxes Taxi doesn't know stay for the person.
  IT40: {
    firstName: byName("Your First Name"),
    lastName: byName("Your Last Name"),
    spouseFirstName: byName("Spouse First Name"),
    spouseLastName: byName("Spouse Last Name"),
    separate: byName("Married Filing Separately"),
    countyLived: byName("County You Lived", { count: true }),
    countyWorked: byName("County You Worked", { count: true }),
    spouseCountyLived: byName("County Spouse Lived", { count: true }),
    spouseCountyWorked: byName("County Spouse Worked", { count: true }),
  },
  IT40S1: { names: byName("Name") },
  // Line 11's codes (11a to 11c), in the boxes the PDF names "Addback Code".
  IT40S2: { names: byName("Name"), ...Object.fromEntries(["a", "b", "c"].map((row) => [`11${row}Code`, byName(`Addback Code 11${row}`, { count: true })])) },
  // Each line's number of boxes ticked or dependents, before its amount (IN-DEP's boxes 5 and 6, line 4's and 5's Xs,
  // IN-DEP-A's box 6); line 4's four boxes and line 5's two; and line 5's IT-40 line 1 (a box not set to the right).
  IT40S3: {
    names: byName("Name"),
    "2count": byName("IN-DEP Box 5", { count: true }),
    "3count": byName("IN-DEP Box 6", { count: true }),
    you65: byName("You 65 1"),
    youBlind: byName("You Blind"),
    spouse65: byName("Spouse 65 1"),
    spouseBlind: byName("Spouse Blind"),
    "4count": byName("X Box 1", { count: true }),
    agi: byName("IT-40 Line 1", { amount: true }),
    you65Line5: byName("You 65 2"),
    spouse65Line5: byName("Spouse 65 2"),
    "5count": byName("X Box 2", { count: true }),
    "6count": byName("IN-DEP-A Box 6", { count: true }),
  },
  // Schedule IN-DEP: four dependents, each with a name, a date of birth (its year in the third box) and boxes E and F
  // (the PDF names them 5 to 8); box 5 and box 6 (the PDF's "Box 8" and "Box 7").
  INDEP: {
    names: byName("Name"),
    ...columns("firstName", "First Name Dependent", [1, 2, 3, 4].map((row) => `First Name Dependent ${row}`)),
    ...columns("lastName", "Last Name Dependent", [1, 2, 3, 4].map((row) => `Last Name Dependent ${row}`)),
    ...columns("birthYear", "DOB 3 Dependent", [1, 2, 3, 4].map((row) => `DOB 3 Dependent ${row}`)),
    ...columns("boxE", "Additional Exemption", [5, 6, 7, 8].map((row) => `Additional Exemption ${row}`)),
    ...columns("boxF", "First Time", [5, 6, 7, 8].map((row) => `First Time ${row}`)),
    box5: byName("Box 8", { count: true }),
    box6: byName("Box 7", { count: true }),
  },
  INDEPA: {
    names: byName("Name"),
    ...columns("firstName", "First Name Adopted Dependent", [1, 2, 3, 4, 5].map((row) => `First Name Adopted Dependent ${row}`)),
    ...columns("lastName", "Last Name Adopted Dependent", [1, 2, 3, 4, 5].map((row) => `Last Name Adopted Dependent ${row}`)),
    ...columns("birthYear", "DOB 3 Adopted Dependent", [1, 2, 3, 4, 5].map((row) => `DOB 3 Adopted Dependent ${row}`)),
    box6: byName("Box 6", { count: true }),
  },
  IT40S4: { names: byName("Name") },
  // Schedule 5's lines 1 to 13 are named "Line 1.1" to "Line 1.13" (Schedule IN-DONATE's below it, "Line 2.1a" on).
  IT40S5: { names: byName("Name"), ...Object.fromEntries(Array.from({ length: 13 }, (_, index) => [String(index + 1), byName(`Line 1.${index + 1}`)])) },
  // Line 6's codes (6a to 6d), in the boxes the PDF names "Addback Code 2" to "Addback Code 5".
  IT40S6: { names: byName("Name"), ...Object.fromEntries(["a", "b", "c", "d"].map((row, index) => [`6${row}Code`, byName(`Addback Code ${index + 2}`, { count: true })])) },
  // Line 1's Yes, the first of its two boxes.
  IT40S7: { names: byName("Name"), federalYes: byName("Federal Filing#1") },
  // Line 2A's box, after the "0." the form prints (the PDF names it "Line 2B 2"), takes the rate's digits after the
  // point: one place for each number of decimals, 2A.2 to 2A.6, each written with that many digits (forms.yaml).
  CT40: { names: byName("Name"), ...Object.fromEntries([2, 3, 4, 5, 6].map((decimals) => [`2A.${decimals}`, byName("Line 2B 2", { count: true })])) },
  // Section A's lines A-1 to A-3, and Section B's three children's names (their SSNs and letter codes stay for the person).
  INEIC: {
    names: byName("Name"),
    A1: byName("Federal EIC"),
    A2: byName("Earned Income"),
    A3: byName("Indiana EIC"),
    ...columns("firstName", "First Name", [1, 2, 3].map((row) => `First Name ${row}`)),
    ...columns("lastName", "Last Name", [1, 2, 3].map((row) => `Last Name ${row}`)),
  },
  IN529: { names: byName("Name") },
  INABLE: { names: byName("Name"), ...Object.fromEntries([10, 11, 12, 13, 14].map((line) => [String(line), byName(`Column E ${line}`)])) },
  // CC-40: the type of return (Individual, the first box), and Part 2's two columns (A: single or married filing
  // separately, B: joint) as 1A to 6B; line 3's limits are printed. Part 3, a corporation's, is "Line 2" to "Line 6".
  CC40: {
    names: byName("Name 2"),
    individual: byName("Type of Return#1"),
    ...Object.fromEntries([1, 2, 4, 5, 6].flatMap((line) => ["A", "B"].map((column) => [`${line}${column}`, byName(`Line ${line} ${column} 2`)]))),
  },
  // Schedule IN-W: eighteen withholding statements (the PDF numbers their fields 2 to 19), columns B (the form code) and
  // D to G (state income and tax withheld, local income and tax withheld), which forms.yaml doesn't fill yet; lines 19
  // and 20, the totals of E and G.
  INW: {
    names: byName("Name 2"),
    "19": byName("Total State Tax Withheld 2"),
    "20": byName("Total Local Tax Withheld 2"),
    ...Object.fromEntries(
      Array.from({ length: 18 }, (_, index) => index + 1).flatMap((row) =>
        [
          ["B", "Form Code"],
          ["D", "State Income"],
          ["E", "State Tax Withheld"],
          ["F", "Local Income"],
          ["G", "Local Tax Withheld"],
        ].map(([column, field]) => [`${column}@${row}`, byName(`${field} ${row + 1}`)]),
      ),
    ),
  },
  F1040: {
    firstName: { field: "f1_14[0]", label: "Your first name" },
    lastName: { field: "f1_15[0]", label: "Last name" },
    spouseFirstName: { field: "f1_17[0]", label: "spouse's first name" },
    spouseLastName: { field: "f1_18[0]", label: "Last name" },
    single: { field: "Checkbox_ReadOrder[0].c1_8[0]", label: "Single" },
    joint: { field: "Checkbox_ReadOrder[0].c1_8[1]", label: "Married filing jointly" },
    separate: { field: "Checkbox_ReadOrder[0].c1_8[2]", label: "Married filing separately" },
    separateSpouseName: { field: "Checkbox_ReadOrder[0].f1_28[0]", label: "full name here" },
    hoh: { field: "c1_8[0]", label: "Head of household" },
    qss: { field: "c1_8[1]", label: "Qualifying surviving spouse" },
    qualifyingChildName: { field: "f1_29[0]", label: "enter the child's name if the qualifying person is a child but not your dependent" },
    livedApart: { field: "c1_32[0]", label: "lived apart from your spouse" },
    digitalAssetsYes: { field: "c1_10[0]", label: "Digital Assets" },
    digitalAssetsNo: { field: "c1_10[1]", label: "No." },
    moreDependants: { field: "Dependents_ReadOrder[0].c1_11[0]", label: "more than four dependents" },
    ...columns("firstName", "(1) First name", ["f1_31", "f1_32", "f1_33", "f1_34"].map((each) => `Table_Dependents[0].Row1[0].${each}[0]`)),
    ...columns("lastName", "(2) Last name", ["f1_35", "f1_36", "f1_37", "f1_38"].map((each) => `Table_Dependents[0].Row2[0].${each}[0]`)),
    ...columns("relationship", "(4) Relationship", ["f1_43", "f1_44", "f1_45", "f1_46"].map((each) => `Table_Dependents[0].Row4[0].${each}[0]`)),
    ...columns("livedWithYou", "(a) Yes", ["c1_12", "c1_14", "c1_16", "c1_18"].map((each, index) => `Table_Dependents[0].Row5[0].Dependent${index + 1}[0].${each}[0]`)),
    ...columns("student", "Full-time student", ["c1_20", "c1_22", "c1_24", "c1_26"].map((each, index) => `Table_Dependents[0].Row6[0].Dependent${index + 1}[0].${each}[0]`)),
    ...columns("disabled", "Permanently and totally disabled", ["c1_21", "c1_23", "c1_25", "c1_27"].map((each, index) => `Table_Dependents[0].Row6[0].Dependent${index + 1}[0].${each}[0]`)),
    ...columns("childTaxCredit", "Child tax credit", ["c1_28", "c1_29", "c1_30", "c1_31"].map((each, index) => `Table_Dependents[0].Row7[0].Dependent${index + 1}[0].${each}[0]`)),
    ...columns("otherDependents", "Credit for other dependents", ["c1_28", "c1_29", "c1_30", "c1_31"].map((each, index) => `Table_Dependents[0].Row7[0].Dependent${index + 1}[0].${each}[1]`)),
    claimYou: { field: "c2_1[0]", label: "You as a dependent" },
    claimSpouse: { field: "c2_2[0]", label: "Your spouse as a dependent" },
    youSenior: { field: "c2_5[0]", label: "You: Were born before January 2, 1961" },
    youBlind: { field: "c2_6[0]", label: "Are blind" },
    spouseSenior: { field: "c2_7[0]", label: "Spouse: Was born before January 2, 1961" },
    spouseBlind: { field: "c2_8[0]", label: "Is blind" },
    spouseItemizes: { field: "c2_3[0]", label: "Spouse itemizes on a separate return" },
    iraRollover: { field: "c1_35[0]", label: "1. Rollover" },
    pensionRollover: { field: "c1_38[0]", label: "1. Rollover" },
    benefitsLivedApart: { field: "c1_42[0]", label: "lived apart from your spouse the entire year" },
    noEic: { field: "c2_13[0]", label: "If you do not want to claim the E I C, check here" },
    noScheduleD: { field: "c1_43[0]", label: "Schedule D not required" },
  },
  // Line 22's table: each car's interest deducted here, column (iii), one row for each spouse's car.
  S1A: {
    ...names("f1_01[0]"),
    "22a": { field: "Table_Line22[0].Line22a[0].f2_03[0]", label: "Row: 22a. Column: Interest for this loan: (i i i) Schedule 1-A" },
    "22b": { field: "Table_Line22[0].Line22b[0].f2_06[0]", label: "Row: 22b. Column: Interest for this loan: (i i i) Schedule 1-A" },
  },
  // Line 7 has a second box for the amount repaid.
  S1: { ...names("f1_01[0]"), "7": { field: "f1_12[0]", label: "7. Amount" } },
  S2: { ...names("f1_01[0]"), line8NoForm: { field: "Line8_ReadOrder[0].c1_6[0]", label: "If not required, check here" } },
  SA: names("f1_1[0]"),
  // Lines 1a and 8a are table rows with no line number in their labels: their columns are named.
  SD: {
    ...names("f1_1[0]"),
    qofNo: { field: "c1_1[1]", label: "No." },
    "1aD": { field: "Table_PartI[0].Row1a[0].f1_3[0]", label: "(d) Proceeds" },
    "1aE": { field: "Table_PartI[0].Row1a[0].f1_4[0]", label: "(e) Cost" },
    "1aH": { field: "Table_PartI[0].Row1a[0].f1_6[0]", label: "(h) Gain or (loss)" },
    "8aD": { field: "Table_PartII[0].Row8a[0].f1_23[0]", label: "(d) Proceeds" },
    "8aE": { field: "Table_PartII[0].Row8a[0].f1_24[0]", label: "(e) Cost" },
    "8aH": { field: "Table_PartII[0].Row8a[0].f1_26[0]", label: "(h) Gain or (loss)" },
    line17Yes: { field: "c2_1[0]", label: "17. Are lines 15 and 16 both gains? Yes" },
    line17No: { field: "c2_1[1]", label: "17. No" },
    line20Yes: { field: "c2_2[0]", label: "Complete the Qualified Dividends and Capital Gain Tax Worksheet" },
    line22Yes: { field: "c2_3[0]", label: "line 3a? Yes" },
    line22No: { field: "c2_3[1]", label: "22. No" },
  },
  F6251: names("f1_1[0]"),
  // Form 2555: the name, Part V's "No" (no housing exclusion), and the amounts of Parts IV, VII and VIII; lines 35 and
  // 39 are a decimal in two boxes (before and after its point). Lines whose labels start with their part are named.
  F2555: {
    names: { field: "f1_1[0]", label: "Name shown on Form 1040" },
    housingNo: { field: "c3_1[1]", label: "27. No. Go to Part V I I." },
    "19": { field: "f2_28[0]", label: "Part I V. All Taxpayers" },
    "27": { field: "Line27TagCorrectingSubform[0].f3_1[0]", label: "27. Enter the amount from line 26" },
    "28": { field: "Line28TagCorrectingSubform[0].f3_2[0]", label: "28. Qualified housing expenses" },
    "35": { field: "f3_10[0]", label: "35. Divide line 34 by line 27", count: true },
    "35d": { field: "f3_11[0]", label: "35. Digits after the decimal", count: true },
    "37": { field: "f3_13[0]", label: "37. Maximum foreign earned income exclusion" },
    "38": { field: "f3_14[0]", label: "38. If you completed Part V I", count: true },
    "39": { field: "f3_15[0]", label: "39. If line 38", count: true },
    "39d": { field: "f3_16[0]", label: "39. Digits after the decimal", count: true },
    "43": { field: "f3_20[0]", label: "43. Add lines 36 and 42" },
    "46": { field: "f3_23[0]", label: "Part I X" },
    "49": { field: "f3_26[0]", label: "Note: If line 47 is more than line 48" },
  },
  // Form 1116: the category's tick, the country of residence, and Part I's table by column (A for Canada, B for passive
  // income moved to the general category as high-taxed, "HTKO"; C unused), with each row's total; Part II's row A.
  F1116P: {
    names: { field: "f1_01[0]", label: "Name" },
    passive: { field: "LineC-D_ReadOrder[0].c1_1[0]", label: "c. Passive category income" },
    general: { field: "LineC-D_ReadOrder[0].c1_1[1]", label: "d. General category income" },
    residentOf: { field: "f1_03[0]", label: "Resident of (name of country)" },
    residentOfUs: { field: "f1_03[0]", label: "Resident of (name of country)" },
    ...Object.fromEntries(
      (["A", "B", "C"] as const).map((column, index) => [`country${column}`, { field: `Table_Part1_LinesI-1a[0].Rowi[0].f1_0${4 + index}[0]`, label: `Territory. ${column}.` }]),
    ),
    incomeKind: { field: "Table_Part1_LinesI-1a[0].Line1a[0].Line1a_Text[0].f1_07[0]", label: "Row: 1a. Gross income" },
    ...Object.fromEntries(
      (["A", "B", "C"] as const).map((column, index) => [`1a${column}`, { field: `Table_Part1_LinesI-1a[0].Line1a[0].Col${column}[0].f1_${10 + index}[0]`, label: `Territory. ${column}.` }]),
    ),
    "1a": { field: "f1_13[0]", label: "Column: Total" },
    ...Object.fromEntries(
      ["2", "3a", "3b", "3c", "3d", "3e", "3f", "3g", "4a", "4b", "5", "6"].flatMap((row, rowIndex) =>
        (["A", "B", "C"] as const).map((column, index) => [
          `${row}${column}`,
          { field: `Table_Part1_Lines2-6[0].Line${row}[0].f1_${14 + rowIndex * 3 + index}[0]`, label: `Row: ${row}. ` },
        ]),
      ),
    ),
    "6": { field: "f1_50[0]", label: "Column: Total" },
    accrued: { field: "Part2[0].ActiveHeaderElements[0].c1_3[1]", label: "(k) Accrued" },
    dateA: { field: "Table_Part2[0].RowA[0].f1_52[0]", label: "(l) Date paid or accrued" },
    otherTaxA: { field: "Table_Part2[0].RowA[0].f1_60[0]", label: "In U.S. dollars. (t) Other foreign taxes" },
    totalTaxA: { field: "Table_Part2[0].RowA[0].f1_61[0]", label: "(u) Total foreign taxes" },
    "9": { field: "Line9_ReadOrder[0].f2_01[0]", label: "9. Enter the amount from line 8" },
  },
  F8889: { ...names("f1_1[0]"), selfOnly: { field: "c1_1[0]", label: "Self-only" }, family: { field: "c1_1[1]", label: "1. Family" } },
  // Part V's rows are numbered 1 to 9 like page 1's lines: they are named, and only its first row is used.
  SC: {
    name: { field: "f1_1[0]", label: "Name of proprietor" },
    "1": { field: "f1_10[0]", label: "1. Gross receipts or sales" },
    otherKind: { field: "PartVTable[0].Item1[0].f2_15[0]", label: "Part V. Other Expenses" },
    otherAmount: { field: "PartVTable[0].Item1[0].f2_16[0]", label: "1. Amount" },
    ...Object.fromEntries(
      [2, 3, 4, 5, 6, 7, 8, 9].map((row) => [`partV${row}`, { field: `PartVTable[0].Item${row}[0].f2_${16 + (row - 1) * 2}[0]`, label: `${row}. Amount` }]),
    ),
  },
  SE: { name: { field: "f1_1[0]", label: "Name of person with self-employment income" } },
  F8995: {
    ...names("f1_01[0]"),
    qbi1: { field: "Table[0].Row1i[0].f1_05[0]", label: "Row: i. Column: (c) Qualified business income" },
    qbi2: { field: "Table[0].Row1ii[0].f1_08[0]", label: "Row: i i. Column: (c) Qualified business income" },
  },
  S3: names("f1_01[0]"),
  S8812: {
    ...names("f1_1[0]"),
    "4": { field: "f1_9[0]", label: "Number of qualifying children", count: true },
    "6": { field: "Line6ReadOrder[0].f1_11[0]", label: "Number of other dependents", count: true },
    "13": { field: "f1_18[0]", label: "Credit Limit Worksheet A" },
    "16bChildren": { field: "f2_3[0]", label: "Number of qualifying children", count: true },
    line12No: { field: "c1_1[0]", label: "12. No" },
    line12Yes: { field: "c1_1[1]", label: "12. Yes" },
    line19No: { field: "c2_1[0]", label: "No" },
    line19Yes: { field: "c2_1[1]", label: "19. Yes" },
    line20No: { field: "c2_2[0]", label: "No" },
    line20Yes: { field: "c2_2[1]", label: "20. Yes" },
  },
  SEIC: {
    ...names("f1_01[0]"),
    "name@1": { field: "f1_03[0]", label: "Child" },
    "name@2": { field: "f1_04[0]", label: "Child 2" },
    "name@3": { field: "f1_05[0]", label: "Child 3" },
    "birthYear@1": { field: "Year1_ReadOrder[0].f1_09[0]", label: "Child 1. Year", cells: ["f1_10", "f1_11", "f1_12"].map((each) => `Year1_ReadOrder[0].${each}[0]`) },
    "birthYear@2": { field: "Year2_ReadOrder[0].f1_13[0]", label: "Child 2. Year", cells: ["f1_14", "f1_15", "f1_16"].map((each) => `Year2_ReadOrder[0].${each}[0]`) },
    "birthYear@3": { field: "f1_17[0]", label: "Child 3. Year", cells: ["f1_18[0]", "f1_19[0]", "f1_20[0]"] },
    "studentYes@1": { field: "Line4a_Child1_ReadOrder[0].Yes_ReadOrder[0].c1_1[0]", label: "a student" },
    "studentNo@1": { field: "Line4a_Child1_ReadOrder[0].c1_1[0]", label: "4a. No" },
    "studentYes@2": { field: "Line4a_Child2_ReadOrder[0].Yes_ReadOrder[0].c1_2[0]", label: "4a. Child 2. Yes" },
    "studentNo@2": { field: "Line4a_Child2_ReadOrder[0].c1_2[0]", label: "4a. No" },
    "studentYes@3": { field: "Line4a_Child3_Yes_ReadOrder[0].c1_3[0]", label: "4a. Child 3. Yes" },
    "studentNo@3": { field: "c1_3[0]", label: "4a. No" },
    "disabledYes@1": { field: "Line4b_Child1_ReadOrder[0].Yes_ReadOrder[0].c1_4[0]", label: "totally disabled" },
    "disabledNo@1": { field: "Line4b_Child1_ReadOrder[0].c1_4[0]", label: "4b. No" },
    "disabledYes@2": { field: "Line4b_Child2_ReadOrder[0].Yes_ReadOrder[0].c1_5[0]", label: "4b. Child 2. Yes" },
    "disabledNo@2": { field: "Line4b_Child2_ReadOrder[0].c1_5[0]", label: "4b. No" },
    "disabledYes@3": { field: "Line4b_Child3_Yes_ReadOrder[0].c1_6[0]", label: "4b. Child 3. Yes" },
    "disabledNo@3": { field: "c1_6[0]", label: "4b. No" },
    "relationship@1": { field: "f1_21[0]", label: "relationship to you" },
    "relationship@2": { field: "f1_22[0]", label: "5. Child 2" },
    "relationship@3": { field: "f1_23[0]", label: "5. Child 3" },
    "months@1": { field: "Line6_Child1_ReadOrder[0].f1_24[0]", label: "Number of months", count: true },
    "months@2": { field: "Line6_Child2_ReadOrder[0].f1_25[0]", label: "6. Child 2", count: true },
    "months@3": { field: "f1_26[0]", label: "6. Child 3", count: true },
  },
  F2441: {
    ...names("f1_1[0]"),
    livedApart: { field: "c1_1[0]", label: "married filing separately" },
    deemedIncome: { field: "c1_2[0]", label: "student or was disabled" },
    moreQualifying: { field: "c1_7[0]", label: "more than three qualifying persons" },
    line22No: { field: "c2_1[0]", label: "22. Is any amount on line 12 or 13" },
    ...columns("firstName", "Qualifying person's name. First", [1, 2, 3].map((row, index) => `Table_Line2[0].Row${row}[0].f1_${15 + index * 4}[0]`)),
    ...columns("lastName", "Qualifying person's name. Last", [1, 2, 3].map((row, index) => `Table_Line2[0].Row${row}[0].f1_${16 + index * 4}[0]`)),
    ...columns("disabled", "over age 12 and was disabled", [1, 2, 3].map((row, index) => `Table_Line2[0].Row${row}[0].c1_${8 + index}[0]`)),
    ...columns("expenses", "Qualified expenses you incurred", [1, 2, 3].map((row, index) => `Table_Line2[0].Row${row}[0].f1_${18 + index * 4}[0]`)),
  },
  // Form 8863: the decimals of lines 6 and 17 in two boxes each, the box of line 7, and page 2 (Part III) for one student,
  // in two sets of places: as a row of the form (you or your spouse) and as the one column of its table of dependants.
  F8863: {
    ...names("f1_1[0]"),
    names2: { field: "f2_1[0]", label: "Name(s) shown on" },
    "6": { field: "f1_10[0]", label: "6. If line 4 is", count: true },
    "6digits": { field: "f1_11[0]", label: "6. Digits after the decimal", count: true },
    "17": { field: "f1_22[0]", label: "17. If line 15 is", count: true },
    "17digits": { field: "f1_23[0]", label: "17. Digits after the decimal", count: true },
    line7NoRefund: { field: "c1_1[0]", label: "check this box" },
    spouseStudent: { field: "f2-5[0]", label: "20. Student name" },
    ...partIII(""),
    ...partIII("@1"),
  },
  F8959: names("f1_1[0]"),
  F8960: names("f1_1[0]"),
  // California's forms (FTB): the fields are named by FTB, their labels are their tooltips. Form 540's lines 7 to 10
  // are a count and an amount whose labels say "line 7 box"; its filing status is one radio group, in the order of its
  // boxes: 1 Single, 2 Married/RDP filing jointly, 4 Head of household, 3 Married/RDP filing separately, 5 Qualifying
  // surviving spouse/RDP.
  F540: {
    firstName: { field: "540_form_1003", label: "Your first name" },
    lastName: { field: "540_form_1005", label: "Last name" },
    spouseFirstName: { field: "540_form_1008", label: "spouse’s or Registered Domestic Partner's" },
    spouseLastName: { field: "540_form_1010", label: "Last name" },
    ...Object.fromEntries([2, 3, 4, 5, 6].map((page, index) => [`names${page}`, { field: `540_form_2001#${index + 1}`, label: "Your name" }])),
    single: { field: "540_form_1036 RB#1", label: "Filing status" },
    joint: { field: "540_form_1036 RB#2", label: "Filing status" },
    hoh: { field: "540_form_1036 RB#3", label: "Filing status" },
    separate: { field: "540_form_1036 RB#4", label: "Filing status" },
    qss: { field: "540_form_1036 RB#5", label: "Filing status" },
    claimable: { field: "540_form_1040 CB", label: "Line 6. If someone can claim you" },
    "7box": { field: "540_form_1041", label: "For line 7, line 8, line 9, and line 10", count: true },
    "8box": { field: "540_form_1043", label: "Line 8. Blind", count: true },
    "9box": { field: "540_form_1045", label: "Line 9. Senior", count: true },
    "10box": { field: "540_form_2015", label: "Total dependent exemptions", count: true },
    "7": { field: "540_form_1042", label: "line 7 box by $153" },
    "8": { field: "540_form_1044", label: "line 8 box by $153" },
    "9": { field: "540_form_1046", label: "line 9 box by $153" },
    "10": { field: "540_form_2016", label: "by $475" },
    ...columns("firstName", "first name", ["540_form_2003", "540_form_2007", "540_form_2011"]),
    ...columns("lastName", "Last name", ["540_form_2004", "540_form_2008", "540_form_2012"]),
    ...columns("relationship", "relationship to you", ["540_form_2006", "540_form_2010", "540_form_2014"]),
    taxTable: { field: "540_form_2026 CB", label: "tax is from tax table" },
    rateSchedule: { field: "540_form_2027 CB", label: "Tax Rate Schedule" },
    noUseTax: { field: "540_form_3020 RB#1", label: "Line 91. If line 91 is zero" },
    coverage: { field: "540_form_3021 CB", label: "full-year health care coverage" },
  },
  SCA540: {
    names: { field: "540ca_form - 1000", label: "Name or names as shown" },
    notItemizedFederal: { field: "540ca_form - 5000 CB", label: "did NOT itemize" },
    // Part II's line 22, the total of lines 19 to 21 (page 6). Part I's Section B has a line 22 too, on page 3, with no
    // column: a text box reserved for future use, which isn't a row.
    "22": { field: "540ca_form - 6027", label: "Line 22. Add line 19 through line 21" },
  },
  SP540: {
    names: { field: "540P-1001", label: "Name or names as shown" },
    // Line 13's total; its item a has a box of its own, which also says line 13.
    "13": { field: "540P-1027", label: "Add amounts on line a" },
  },
  // Side 1's lines 7 and 9 are a printed decimal point and two one-digit boxes, not amounts: named, they keep the
  // worksheet for 2024 expenses on Side 2, whose lines are numbered from 1 too, at p2:7 and p2:9.
  F3506: {
    names: { field: "3506 - 1000", label: "Name or names as shown" },
    "7": { field: "3506 - 1053", label: "Line 7 . Enter the decimal amount", comb: true },
    "9": { field: "3506 - 1055", label: "Line 9 . Enter the decimal amount", comb: true },
  },
  F3514: {
    names: { field: "3514_Form_1000", label: "Name or Names as shown" },
    // Line 20's label names the worksheet's line too.
    "20": { field: "3514_Form_2028", label: "Line 20" },
    // Lines 26, 27, 37 and 38 are decimals: FTB prints the point between the line's box, for the whole part, and a box
    // for the two digits after it, which isn't an amount field.
    "26digits": { field: "3514_Form_3009", label: "Line 26 . Enter digits after decimal point", count: true },
    "27digits": { field: "3514_Form_3011", label: "Line 27 . Enter digits after decimal point", count: true },
    "37digits": { field: "3514_Form_4007", label: "Line 37 . Enter digits after decimal point", count: true },
    "38digits": { field: "3514_Form_4009", label: "Line 38 . Enter digits after decimal point", count: true },
    // Part IX, line 31: who claims the Foster Youth Tax Credit, a box for each. Lines 32 and 33 (the name in foster care,
    // and each claimant's consent) aren't named: Taxi leaves them to the person.
    "31a": { field: "3514_Form_3016 CB", label: "a. Primary Taxpayer: My name is the first name listed on this return" },
    "31b": { field: "3514_Form_3017 CB", label: "b. Spouse/Registered Domestic Partner: My name is listed as the spouse" },
    ...columns("firstName", "First name", ["3514_Form_1008", "3514_Form_1016", "3514_Form_1024"]),
    ...columns("lastName", "Last Name", ["3514_Form_1009", "3514_Form_1017", "3514_Form_1025"]),
  },
  // New York's forms (tax.ny.gov): a field's name is its label. Form IT-201's filing status is one box with five
  // choices, in the order of their circled numbers (1 Single to 5 Qualifying surviving spouse); each Yes/No question is
  // a box with two choices, Yes first.
  IT201: {
    firstName: { field: "TP_first_name", label: "TP_first_name" },
    lastName: { field: "TP_last_name", label: "TP_last_name" },
    spouseFirstName: { field: "Spouse_first_name", label: "Spouse_first_name" },
    spouseLastName: { field: "Spouse_last_name", label: "Spouse_last_name" },
    names3: { field: "Name_as_page1", label: "Name_as_page1" },
    single: { field: "Filing_status#1", label: "Filing_status" },
    joint: { field: "Filing_status#2", label: "Filing_status" },
    separate: { field: "Filing_status#3", label: "Filing_status" },
    hoh: { field: "Filing_status#4", label: "Filing_status" },
    qss: { field: "Filing_status#5", label: "Filing_status" },
    itemizedYes: { field: "Itemized#1", label: "Itemized" },
    itemizedNo: { field: "Itemized#2", label: "Itemized" },
    claimableYes: { field: "Dependent#1", label: "Dependent" },
    claimableNo: { field: "Dependent#2", label: "Dependent" },
    yonkersYes: { field: "yonkers_freeze_credit#1", label: "yonkers_freeze_credit" },
    yonkersNo: { field: "yonkers_freeze_credit#2", label: "yonkers_freeze_credit" },
    yonkersMonths: { field: "D1_Yonkers", label: "D1_Yonkers", count: true },
    yonkersSpouseMonths: { field: "D3_Yonkers", label: "D3_Yonkers", count: true },
    nycYes: { field: "E1#1", label: "E1" },
    nycNo: { field: "E1#2", label: "E1" },
    nycMonths: { field: "F1_NYC", label: "F1_NYC", count: true },
    nycSpouseMonths: { field: "F2_NYC", label: "F2_NYC", count: true },
    ...columns("firstName", "H_first", [1, 2, 3, 4, 5, 6, 7].map((row) => `H_first${row}`)),
    ...columns("lastName", "H_last", [1, 2, 3, 4, 5, 6, 7].map((row) => `H_last${row}`)),
    ...columns("relationship", "H_relationship", [1, 2, 3, 4, 5, 6, 7].map((row) => `H_relationship${row}`)),
    moreDependants: { field: "H_additional_dependents", label: "H_additional_dependents" },
    standard: { field: "34Deduction#1", label: "34Deduction" },
    itemized: { field: "34Deduction#2", label: "34Deduction" },
  },
  // Form IT-2 as 2025's was first issued and 2026's is: two W-2 records, the second's fields named with "2_" before
  // them. Box 15b, the W-2's other state, is a comb of two cells written as text: box 15 holds a state's two letters (its
  // codes in slips.yaml). 2025's as reissued is placed by IRS_PLACES_IN.
  IT2: Object.fromEntries(
    ["", "2_"].flatMap((prefix, index) =>
      [
        ["employer", "Box_c1"],
        ["1", "Box_1"],
        ["8", "Box_8"],
        ["10", "Box_10"],
        ["11", "Box_11"],
        ["16a", "Box_16a"],
        ["17a", "Box_17a"],
        ["15b", "Box_15b"],
        ["16b", "Box_16b"],
        ["17b", "Box_17b"],
        ["18a", "Box_18a"],
        ["19a", "Box_19a"],
        ["20a", "Box_20a"],
      ].map(([key, field]) => [`${key}@${index + 1}`, { field: `${prefix}${field}`, label: `${prefix}${field}`, ...(key === "15b" ? { text: true as const } : {}) }]),
    ),
  ),
  // Form IT-1099-R as 2025's was first issued and 2026's is: three records, the second's fields named with "2" after
  // them and the third's (on page 2) with "3". 2025's as reissued is placed by IRS_PLACES_IN.
  IT1099R: {
    names: { field: "Recipent's Name", label: "Recipent's Name" },
    ...Object.fromEntries(
      ["", "2", "3"].flatMap((suffix, index) =>
        [
          ["payer", "Payer's Name & Addr-1"],
          ["1", "Box 1 Dollar"],
          ["2a", "Box 2a Dollar"],
          ["code", "Dist-Code"],
          ["12a", "Box 12a Dollar"],
          ["14", "Box 14 Dollar"],
          ["15a", "Box 15a Dollar"],
          ["locality", "Locality Name A"],
          ["17a", "Box 17a Dollar"],
        ].map(([key, field]) => [`${key}@${index + 1}`, { field: `${field}${suffix}`, label: `${field}${suffix}` }]),
      ),
    ),
  },
  IT196: {
    names: { field: "Name", label: "Name" },
    incomeTaxes: { field: "Line5ab#1", label: "Line5ab" },
    overLimitYes: { field: "Over_line19#1", label: "Over_line19" },
    overLimitNo: { field: "Over_line19#2", label: "Over_line19" },
  },
  // Form IT-213's fields are named by zone, with tooltips: lines 1 to 9 down the right, and the table of children
  // (first name, last name) below.
  IT213: {
    names: { field: "Page 1 Zone 6", label: "Name(s) as shown on return" },
    ...Object.fromEntries(
      [
        ["1", 12, "1 Number of qualifying children"],
        ["2", 15, "2 Multiply line 1"],
        ["3", 19, "3 Number of qualifying children"],
        ["4", 22, "4 Multiply line 3"],
        ["5", 26, "5 Add lines 2 and 4"],
        ["6", 30, "6 Enter your federal adjusted gross income"],
        ["7", 39, "7 Is the amount on line 6"],
        ["8", 43, "8 Multiply line 7"],
        ["9", 47, "9 Subtract line 8"],
      ].map(([line, zone, label]) => [line, { field: `Page 1 Zone ${zone}`, label: String(label), count: true as const }]),
    ),
    ...columns("firstName", "First Name, Row", [51, 52, 53, 54, 55, 56].map((zone) => `Page 1 Zone ${zone}`)),
    ...columns("lastName", "Last name", [63, 64, 65, 66, 67, 68].map((zone) => `Page 1 Zone ${zone}`)),
  },
  IT215: {
    names: { field: "Your last name", label: "Your last name" },
    // Lines 1 to 5's Yes/No boxes are named Line 1, 1a, 2, 3 and 5: each is the line below the one its name says.
    claimedYes: { field: "Line 1#1", label: "Line 1" },
    investmentNo: { field: "Line 1a#2", label: "Line 1a" },
    unmarriedNo: { field: "Line 2#2", label: "Line 2" },
    childrenYes: { field: "Line 3#1", label: "Line 3" },
    childrenNo: { field: "Line 3#2", label: "Line 3" },
    irsFiguresNo: { field: "Line 5#2", label: "Line 5" },
    ...columns("firstName", "ln34fn", [1, 2, 3].map((row) => `ln34fn${row}`)),
    ...columns("lastName", "ln34ln", [1, 2, 3].map((row) => `ln34ln${row}`)),
    ...columns("relationship", "ln34real", [1, 2, 3].map((row) => `ln34real${row}`)),
    ...Object.fromEntries([1, 2, 3].map((row) => [`months@${row}`, { field: `month${row}`, label: "month", count: true as const }])),
  },
  IT216: {
    names: { field: "Your last name", label: "Your last name" },
    "3": { field: "3 total qualifying persons", label: "3 total qualifying persons", count: true },
    "13": { field: "13 first number16", label: "13 first number16" },
    "13agi": { field: "13 IT201 filers dollars16", label: "13 IT201 filers dollars16" },
    // Line 3's five rows: columns A, B and C, and column D's "Person with disability" box (columns E and F, the SSN and
    // year of birth, stay for the person).
    ...columns("firstName", "3 first name", [1, 2, 3, 4, 5].map((row) => `3 first name ${row}16`)),
    ...columns("lastName", "3 last name", [1, 2, 3, 4, 5].map((row) => `3 last name ${row}16`)),
    ...columns("expenses", "3 qualified expenses", [1, 2, 3, 4, 5].map((row) => `3 qualified expenses ${row}16`)),
    ...columns("disabled", "disability", [1, 2, 3, 4, 5].map((row) => `disability ${row}16`)),
  },
  IT270: {
    names: { field: "NameReturn", label: "NameReturn" },
  },
  IT272: {
    names: { field: "name as shown on return", label: "name as shown on return" },
    spouseNames: { field: "spouses as shown on return", label: "spouses as shown on return" },
    notClaimed: { field: "Line 1#2", label: "Line 1" },
    resident: { field: "Line 2#1", label: "Line 2" },
  },
  // Virginia's forms (tax.virginia.gov): a field's tooltip is its label. Each amount is a comb of one-digit cells its
  // tooltip numbers, with its LOSS box a checkbox beside it (named here), filled for a negative amount. Form 760's page 1
  // has the names and the first four letters of each last name (a comb of four), the filing status code and Section A's
  // and B's counts (one-cell combs, or small boxes), each section's dollars ("X $930 =": a plain box), the ovals Taxi
  // fills and line 4's two age deductions; page 2 has line 17's two boxes: the spouse's VAGI in nine cells (its tooltip
  // says "17. Spouse Tax Adjustment") and the adjustment itself in three (its tooltip is "00", the cents after it).
  F760: {
    firstName: { field: "Your Name", label: "Your first Name" },
    lastName: { field: "Last name including suffix", label: "Last name including suffix" },
    lastNameLetters: { field: "First four letters of last name", label: "first four letters of your last name", comb: true },
    spouseFirstName: { field: "Spouse Name", label: "spouse's first name" },
    spouseLastName: { field: "Spouse Last Name", label: "Spouse Last Name" },
    spouseLastNameLetters: { field: "First four letters of last name_spouse", label: "first four letters of your spouse's last name", comb: true },
    claimable: { field: "Dependent on Another's Return", label: "Dependent is on Another's Return" },
    scheduleC: { field: "Schedule C filed with Federal", label: "Schedule C filed with Federal" },
    eic: { field: "Earned Income Credit", label: "check if you have Earned Income Credit" },
    eicAmount: { field: "Earned Income Credit Amount", label: "amount of earned income credit claimed", comb: true },
    filingStatus: { field: "Filing Status", label: "filing Status code", comb: true },
    headOfHousehold: { field: "Federal Head of household", label: "Federal Head of household" },
    separateSpouseName: { field: "Spouse Name_2", label: "enter Spouse's full Name" },
    spouseExemption: { field: "Spouse if Filing Status 2", label: "filing status 2", comb: true },
    dependants: { field: "Dependents", label: "number of dependents", count: true },
    exemptionsA: { field: "Total Exemptions Section A", label: "total exemptions of you, spouse, and dependents", count: true },
    dollarsA: { field: "Total Exemptions Dollar Amount Section A", label: "Dollar Amount Section A", amount: true },
    you65: { field: "You over 65", label: "older than 65", comb: true },
    spouse65: { field: "Spouse over 65", label: "spouse over 65", comb: true },
    youBlind: { field: "You Blind", label: "you are blind", comb: true },
    spouseBlind: { field: "Spouse Blind", label: "spouse is blind", comb: true },
    exemptionsB: { field: "Total Exemptions Section B", label: "blindess exemptions", count: true },
    dollarsB: { field: "Total Exemption Dollar Amount Section B", label: "Dollar Amount Section B", amount: true },
    ageYou: { field: "You Age Deduction", label: "You Age Deduction", comb: true },
    ageSpouse: { field: "Spouse Age Deduction", label: "Spouse Age Deduction", comb: true },
    ...Object.fromEntries(
      [
        ["1", "Loss 1"],
        ["3", "Loss 3"],
        ["9", "loss 9"],
        ["13", "loss 13"],
        ["14", "loss 14"],
        ["15", "loss 15"],
        ["17", "loss 17"],
      ].map(([line, field]) => [`loss${line}`, { field: field!, label: "for loss" }]),
    ),
    spouseVagi: { field: "17. Spouse Tax Adjustment", label: "17. Spouse Tax Adjustment", comb: true },
    "17": { field: "17a Spouse Tax Adjustment Dollar Amount", label: "00", comb: true },
    noUseTax: { field: "Fill in oval if no sales tax is due", label: "no sales tax is due" },
  },
  // Schedule ADJ: the codes of lines 2b to 8c, each a comb its tooltip numbers as it does the line's amount ("2b.
  // Addition Code"), and line 8c's amount, whose tooltip misprints it "8.c", are named; so is each LOSS box.
  VAADJ: {
    names: { field: "Names as shown on Virginia return", label: "Name(s) as shown on Virginia return" },
    ...Object.fromEntries(
      [
        ["2b", "Addition"],
        ["2c", "Addition"],
        ["6b", "Subtraction"],
        ["6c", "Subtraction"],
        ["6d", "Subtraction"],
        ["8a", "Deduction"],
        ["8b", "Deduction"],
        ["8c", "Deduction"],
      ].map(([line, kind]) => [`${line}Code`, { field: `${line} ${kind} Code`, label: `${line}. ${kind} Code`, comb: true as const }]),
    ),
    "8c": { field: "8c Amount", label: "8.c Amount", comb: true },
    ...Object.fromEntries(["8a", "8b", "8c", "9", "10"].map((line) => [`loss${line}`, { field: `${line} Loss`, label: `${line}. Loss` }])),
  },
  // Virginia Schedule A: page 2's two worksheets number their lines from 1 again, so each of their boxes is named: the
  // conformity worksheet's c1 to c5, and the limited itemized deduction worksheet's w1 to w15 (Part B is w13 to w15).
  VASA: {
    names: { field: "Your Name", label: "Name as shon on Virginia Return" },
    federalStatus: { field: "Filing Status Claimed", label: "Filing status claimed on federal return", count: true },
    c1: { field: "1. Federal Adjusted Gross Income from federal return", label: "Federal Adjusted Gross Income from federal return" },
    c2: { field: "2. Conformity additions to FAGI", label: "Conformity additions" },
    c3: { field: "3. Subtotal Add Lines 1 and 2", label: "Subtotal" },
    c4: { field: "4. Conformity subtractions from FAGI", label: "Conformity subtractions" },
    c5: { field: "5. Conformity FAGI Subtract Line 4 from Line 3", label: "Conformity FAGI" },
    w1: { field: "1. Enter the total amount from Virginia Schedule A, Lines 4, 5a, 5b, 5c, 6, 10, 14, 15, and 16c", label: "1. Enter the total amount" },
    w2: { field: "2. Enter total from Virginia Schedule A, Lines 4, 9 & 15 and 16a", label: "2. Enter total" },
    w3: { field: "3. Subtract Line 2 from Line 1", label: "3. Subtract Line 2 from Line 1" },
    w4: { field: "4. Multiply Line 3 above by 80% (0.80)", label: "80%" },
    w5: { field: "5. Enter the total from Line 1 of Form 760, 760PY or 763 or amount from Line 5 of Conformity Worksheet", label: "Line 1 of Form 760" },
    w6: { field: "6. Enter Amount of Itemized Deduction Threshold", label: "Itemized Deduction Threshold" },
    w7: { field: "7. Subtract Line 6 from Line 5", label: "7. Subtract Line 6 from Line 5" },
    w8: { field: "8. Multiply Line 7 above by 3% (0.03)", label: "3%" },
    w9: { field: "9. Enter the smaller of Line 4 or Line 8", label: "smaller of Line 4 or Line 8" },
    w10: { field: "10. Enter the amount from Line 3 above", label: "amount from Line 3" },
    w11: { field: "11. Divide Line 9 by Line 10", label: "Divide Line 9 by Line 10" },
    w12a: { field: "12a. Subtract Line 9 from Line 1", label: "12a." },
    w13: { field: "13. Enter state and local income tax from Schedule A, Line 5a", label: "state and local income tax" },
    w14: { field: "14. Multiply Line 13 by Line 11", label: "Multiply Line 13 by Line 11" },
    w15: { field: "15. Subtract Line 14 from Line 13", label: "Subtract Line 14 from Line 13" },
  },
  // Wisconsin's Form 1 (revenue.wi.gov): its amount rows by the line their tooltips name (wiLineOf), but for the boxes
  // whose tooltips share a line or misname it, named here: line 3's W-2 wages; line 10's counts and its 65-or-older
  // boxes; line 16's qualifying expenses (16e) before its credit; line 17's rent and property taxes paid, before the
  // credits 17a and 17b; line 26's federal penalties (26e) before its 33%; line 31's number of children, federal credit
  // and percentage; line 43, whose tooltip says "Line 42"; and Schedule 1's line 6, whose tooltip says "Line 6" as Form
  // 1's does. The names on page 1 and atop pages 2 to 5, the filing status boxes (4: head of household, not married;
  // 5: married), and line 8's box for someone another can claim. The SSNs, the address, the tax district and the
  // signatures stay for the person.
  WI1: {
    lastName: { field: "lname", label: "Your legal last name" },
    firstName: { field: "fname", label: "Your legal first name" },
    spouseLastName: { field: "splname", label: "spouse's legal last name" },
    spouseFirstName: { field: "sfname", label: "Spouse's legal first name" },
    separateLastName: { field: "lastname", label: "If married filing separate, spouse's legal last name" },
    separateFirstName: { field: "firstname", label: "If married filing separate, spouse's legal first name" },
    ...Object.fromEntries(
      [2, 3, 4, 5].flatMap((page) => [
        [`lastName${page}`, { field: `lnamepg${page}`, label: `Page ${page}, your` }],
        [`firstName${page}`, { field: `fnamepg${page}`, label: `Page ${page}, your` }],
      ]),
    ),
    ...Object.fromEntries(["single", "joint", "separate", "hoh", "hohMarried"].map((status, index) => [status, { field: `status#${index + 1}`, label: "Check boxes for filing status" }])),
    claimable: { field: "8a", label: "check if someone else can claim you" },
    "3w": { field: "3wages", label: "Form W-2 wages included in line 3" },
    exemptions: { field: "10a", label: "Line 10a; Fill in exemptions allowed", count: true },
    you65: { field: "you", label: "check if you are 65 or older" },
    spouse65: { field: "spouse", label: "check if your spouse is 65 or older" },
    aged: { field: "10b", label: "Line 10b; Fill in number of boxes checked", count: true },
    "16e": { field: "16a", label: "Qualifiying expenses x 50%" },
    rentHeat: { field: "17a", label: "Rent paid in 2026 - heat included" },
    rentNoHeat: { field: "17aa", label: "Rent paid in 2026 - heat not included" },
    homeTaxes: { field: "17b", label: "Property taxes paid on home in 2026" },
    "17a": { field: "Line17aaa", label: "Find credit from table page 19" },
    "17b": { field: "17bb", label: "Find credit from table page 20" },
    "26e": { field: "26penalties", label: "Penalties on IRAs" },
    eicChildren: { field: "31", label: "Number of qualifying children", count: true },
    eicFederal: { field: "31a", label: "Line 31; Federal credit" },
    eicPercent: { field: "31percent", label: "percentage rate", count: true },
    "43": { field: "43", label: "APPLIED TO YOUR 2027 ESTIMATED TAX" },
    "S1-6": { field: "sch1-6", label: "Fill in your standard deduction from line 8" },
  },
  // Schedule I: the names on both pages, and the description of lines 1h and 1i ("Other").
  WISI: {
    names: { field: "names", label: "Name(s) shown on Form 1" },
    names2: { field: "p2names", label: "Name(s) shown on Form 1" },
    "1hType": { field: "Part 1, line 1h", label: "Other. List type" },
    "1iType": { field: "Part 1, line 1i", label: "Other" },
  },
  WIAD: {
    names: { field: "name", label: "Name" },
    names2: { field: "namep2", label: "Name - page 2" },
  },
  // Schedule SB's lines 47a and 47b: their tooltips say "Line 78a" and "Line 47a".
  WISB: {
    names: { field: "name", label: "Name" },
    names2: { field: "namep2", label: "Name - page 2" },
    names3: { field: "namep3", label: "Name - page 3" },
    "47a": { field: "line47a2", label: "Line 78a" },
    "47b": { field: "line47b2", label: "Line 47a" },
  },
  WIWD: {
    names: { field: "name", label: "Name(s) shown on Form 1" },
    names2: { field: "name2", label: "Name(s) shown on Form 1" },
  },
  // Nebraska's forms (revenue.nebraska.gov): DOR names each field by its line ("5", "16b", Schedule I's "22"), as ADOR
  // does, so their amount rows are found by name (azLineOf). Form 1040N's names, the two questions atop page 1 (Yes is
  // each one's first box, No its second), line 1's filing status, lines 2a and 2b's boxes, line 3's Resident box, line 4's
  // counts and dependents (their SSNs stay for the person), lines 16a to 16c and box 98 (amounts in boxes not set to the
  // right), box 97's count and line 35's box; each schedule's name and Form PTC's Form 1040N box; the voucher's names
  // and amount.
  NE1040N: {
    firstName: { field: "Your First Name and Middle Initial", label: "Your First Name" },
    lastName: { field: "Last Name", label: "Last Name" },
    spouseFirstName: { field: "If a Joint Return Spouses First Name and Middle Initial", label: "Spouse" },
    spouseLastName: { field: "Last Name_2", label: "Last Name_2" },
    digitalAssetsYes: { field: "During 2026, did you receive, sell, exchange, gift, or otherwise dispose of a digital asset or a financial interest in a digital asset?#1", label: "digital asset" },
    digitalAssetsNo: { field: "During 2026, did you receive, sell, exchange, gift, or otherwise dispose of a digital asset or a financial interest in a digital asset?#2", label: "digital asset" },
    foreignAdversarialNo: { field: "Is the taxpayer claiming any benefits or tax credits from a business that is a foreign adversarial company as defined by Neb. Rev. Stat. § 77-3,114?#2", label: "foreign adversarial company" },
    single: { field: "Single", label: "Single" },
    joint: { field: "Married, filing jointly", label: "Married, filing jointly" },
    separate: { field: "Married, filing separately", label: "Married, filing separately" },
    hoh: { field: "Head of Household", label: "Head of Household" },
    qss: { field: "Qualifying surviving spouse (QSS)", label: "Qualifying surviving spouse" },
    you65: { field: "2a_65 or older", label: "2a_65 or older" },
    youBlind: { field: "2a_Blind", label: "2a_Blind" },
    spouse65: { field: "2a_Spouse_65 or older", label: "2a_Spouse_65 or older" },
    spouseBlind: { field: "2a_Spouse_Blind", label: "2a_Spouse_Blind" },
    claimYou: { field: "2b_You", label: "2b_You" },
    claimSpouse: { field: "2b_Spouse", label: "2b_Spouse" },
    resident: { field: "3_Resident", label: "3_Resident" },
    "4a": { field: "4a", label: "4a", count: true },
    "4b": { field: "4b", label: "4b", count: true },
    "4c": { field: "4c", label: "4c", count: true },
    "4": { field: "4", label: "4", count: true },
    ...Object.fromEntries(
      [1, 2, 3].flatMap((row) => [
        [`firstName@${row}`, { field: `Dependents First and Last Name ${row}#1`, label: `Dependents First and Last Name ${row}` }],
        [`lastName@${row}`, { field: `Dependents First and Last Name ${row}#2`, label: `Dependents First and Last Name ${row}` }],
      ]),
    ),
    "16b": { field: "16b", label: "16b", amount: true },
    "16c": { field: "16c", label: "16c", amount: true },
    federalTax: { field: "If entereing federal tax, check box", label: "federal tax" },
    "97": { field: "97", label: "97", count: true },
    "98": { field: "98", label: "98", amount: true },
  },
  // Schedule I's line 49, the total of its subtractions: two boxes in one place, neither set to the right (as lines 45 to
  // 48, which Taxi refuses).
  NESI: {
    names: { field: "Name on Form 1040N", label: "Name on Form 1040N" },
    "49": { field: "49#1", label: "49", amount: true },
  },
  // Form 2441N's lines 8 and 9, decimals: their whole part and their hundredths, each a count, in one box with the point
  // printed in it (measureNebraska places the whole part before the point).
  NE2441N: {
    names: { field: "Name on Form 1040N", label: "Name on Form 1040N" },
    "8": { field: "8", label: "8", count: true },
    "8digits": { field: "8", label: "8", count: true },
    "9": { field: "9", label: "9", count: true },
    "9digits": { field: "9", label: "9", count: true },
    names2: { field: "Name as Shown on Form 1040N", label: "Name as Shown on Form 1040N" },
    ...Object.fromEntries(
      [1, 2, 3].flatMap((row) => [
        [`firstName@${row}`, { field: `FirstRow${row}`, label: `FirstRow${row}` }],
        [`lastName@${row}`, { field: `LastRow${row}`, label: `LastRow${row}` }],
      ]),
    ),
  },
  NEPTC: {
    name: { field: "Name on Tax Return", label: "Name on Tax Return" },
    form1040N: { field: "1040N", label: "1040N" },
  },
  NE1040V: {
    firstName: { field: "Your First Name and Middle Initial", label: "Your First Name" },
    lastName: { field: "Last Name", label: "Last Name" },
    spouseFirstName: { field: "If a Joint Return Spouses First Name and Middle Initial", label: "Spouse" },
    spouseLastName: { field: "Last Name_2", label: "Last Name_2" },
    amount: { field: "Amount Remitted", label: "Amount Remitted", amount: true },
  },
  // Michigan's forms (www.michigan.gov): Treasury names each amount field by its line (miLineOf), so their rows are found
  // by name. Named here: the names (the spouse's on a joint return), Form MI-1040's filing status (line 7), residency
  // (8a), line 9's counts beside their amounts and 9e's box, and line 43's digital asset box; Schedule W's line 4 (its
  // field named "Subtotal Tax Withheld") and Table 1's seven rows (employer, wages and Michigan tax withheld; the EINs,
  // filer-or-spouse boxes and column E stay for the person). The SSNs, the address, the school district code, lines 5
  // and 6, Schedule 1's line 28, Form 4884's lines 4 to 8 and direct deposit stay for the person.
  MI1040: {
    firstName: byName("1. Filer's First Name"),
    lastName: byName("1. Filer's Last Name"),
    spouseFirstName: byName("1. Spouse's First Name"),
    spouseLastName: byName("1. Spouse's Last Name"),
    separateSpouseName: byName("7c. Married filing separately spouse name"),
    single: byName("7a. Single filing status"),
    joint: byName("7b. Married filing jointly filing status"),
    separate: byName("7c. Married filing separately filing status"),
    resident: byName("8a. Residency Status- Resident"),
    "9aNumber": byName("9a. Number of examptions", { count: true }),
    "9bNumber": byName("9b. Number of individuals who qualify for a special exemption", { count: true }),
    "9cNumber": byName("9c. Number of qualified disabled veterans", { count: true }),
    "9dNumber": byName("9d. Number of Certificates of stillbirths from MDHHS", { count: true }),
    "9eClaimed": byName("9e. Check if claimed as dependent"),
    digitalAssets: byName("43. Check box if you and or spouse, if filing jointly, engaged in any listed digital asset activities"),
  },
  MIS1: {
    firstName: byName("Filer's First Name#1"),
    lastName: byName("Filer's Last Name#1"),
    firstName2: byName("Filer's First Name#2"),
    lastName2: byName("Filer's Last Name#2"),
  },
  MISW: {
    firstName: byName("Filers name"),
    lastName: byName("Filers last name"),
    spouseFirstName: byName("Sp name"),
    spouseLastName: byName("Sp last name"),
    "4": byName("Subtotal Tax Withheld"),
    ...columns("employer", "C Employers Name", [1, 2, 3, 4, 5, 6, 7].map((row) => `C Employers Name ${row}`)),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((row) => [`wages@${row}`, byName(`D Wages ${row}`)])),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((row) => [`withheld@${row}`, byName(`F Tax Withheld ${row}`)])),
  },
  MI4884: {
    firstName: byName("Filer's First name"),
    lastName: byName("Filer's Last Name"),
    spouseFirstName: byName("Spouse's First Name"),
    spouseLastName: byName("Spouse's Last Name"),
  },
  // Oklahoma's Form 511 (oklahoma.gov): its amount rows by their fields' names (okLineOf), its schedules' as A1 … G4.
  // The names, the filing status, page 1's exemptions (numbers) and 65-or-older boxes, the dependents and "If more than
  // four dependents … place an 'X' here", line 11's number of exemptions, line 19's box for no use tax (its field named
  // for line 20) and Schedule 511-D's line 7. The SSNs, the address, status 3's spouse and the SSN atop each later page
  // stay for the person.
  F511: {
    firstName: { field: "511 Your First Name", label: "Your First Name" },
    lastName: { field: "511 Your Last Name", label: "Your Last Name" },
    spouseFirstName: { field: "511 sFirst Name", label: "sFirst Name" },
    spouseLastName: { field: "511 sLast Name", label: "sLast Name" },
    single: { field: "Filing Status Single", label: "Single" },
    joint: { field: "Filing Status Married Filing Joint Return", label: "Joint" },
    separate: { field: "Filing Status Married Filing Separate", label: "Separate" },
    hoh: { field: "Filing Status Head of Household with Qualifying Person", label: "Head of Household" },
    qss: { field: "Filing Status Qualifying Surviving Spouse with Depended Child", label: "Qualifying Surviving Spouse" },
    ...Object.fromEntries(
      ["Regular", "Special", "Blind", "Total"].flatMap((kind) => [
        [`${kind.toLowerCase()}You`, { field: `Exemptions Yourself ${kind}`, label: `Yourself ${kind}`, count: true }],
        [`${kind.toLowerCase()}Spouse`, { field: `Exemptions Spouse ${kind}`, label: `Spouse ${kind}`, count: true }],
      ]),
    ),
    dependents: { field: "Exemptions Number of Dependents", label: "Number of Dependents", count: true },
    exemptions: { field: "Exemptions Add the Totals", label: "Add the Totals", count: true },
    you65: { field: "511 65 Yourself", label: "65 Yourself" },
    spouse65: { field: "511 65 Spouse", label: "65 Spouse" },
    more: { field: "Dependents. if more than four dependents place an X here", label: "more than four dependents" },
    ...Object.fromEntries(
      [1, 2, 3, 4].flatMap((row) => [
        [`firstName@${row}`, { field: `511 Dependents First Name ${row}`, label: "Dependents First Name" }],
        [`lastName@${row}`, { field: `511 Dependents Last Name ${row}`, label: "Dependents Last Name" }],
        [`relationship@${row}`, { field: `511 Dependents Relationship ${row}`, label: "Dependents Relationship" }],
      ]),
    ),
    exemptions11: { field: "511 Part 2 11 A", label: "Part 2 11 A", count: true },
    noUseTax: { field: "Part 3 20 ck", label: "Part 3 20 ck" },
    D7yes: { field: "511D 7 Yes", label: "511D 7 Yes" },
    D7no: { field: "511D 7 No", label: "511D 7 No" },
  },
  // Form 511-EIC: the name atop both pages, and the YES and NO boxes of lines 15, 18 and 19 in each column (the 2025
  // column's p15yes … p19no), named, as its amounts are, for an earlier edition's years (okLineOf).
  OK511EIC: {
    names: { field: "Name Shown on Form 511 or Form 511-NR#1", label: "Name Shown on Form 511" },
    names2: { field: "Name Shown on Form 511 or Form 511-NR#2", label: "Name Shown on Form 511" },
    ...Object.fromEntries(
      [
        ["15", "No qualifying children or qualifying children?"],
        ["18", "Are the amounts on lines 15 and 17 the same?"],
        ["19", "If you have qualifyiing children?"],
      ].flatMap(([line, words]) =>
        [
          ["", "2024"],
          ["p", "2023"],
        ].flatMap(([prefix, year]) => [
          [`${prefix}${line}yes`, { field: `Part II Line ${line} ${words} ${year}#1`, label: `Part II Line ${line}` }],
          [`${prefix}${line}no`, { field: `Part II Line ${line} ${words} ${year}#2`, label: `Part II Line ${line}` }],
        ]),
      ),
    ),
  },
  // Form 538-S: the names, Part 1's boxes (a physical disability, 65 or over, and Yes for a resident all year), Part 2's
  // qualified exemptions A to D, line 13's "specify" and line 15's number of exemptions. Part 2's dependents, the SSNs
  // and the addresses stay for the person.
  OK538S: {
    firstName: { field: "538-S Taxpayer First Name", label: "Taxpayer First Name" },
    lastName: { field: "538-S Taxpayer Last Name", label: "Taxpayer Last Name" },
    spouseFirstName: { field: "538-S Spouse First Name", label: "Spouse First Name" },
    spouseLastName: { field: "538-S Spouse Last Name", label: "Spouse Last Name" },
    disabled: { field: "538-S Physical Disability", label: "Physical Disability" },
    age65: { field: "538-S 65 or Over", label: "65 or Over" },
    resident: { field: "538-S Oklahoma Resident#1", label: "Oklahoma Resident" },
    A: { field: "538-S Exemptions A", label: "Exemptions A", count: true },
    B: { field: "538-S Exemptions B", label: "Exemptions B", count: true },
    C: { field: "538-S Exemptions C1", label: "Exemptions C1", count: true },
    D: { field: "538-S Exemptions D1", label: "Exemptions D1", count: true },
    "13a": { field: "538-S Part 3 13a", label: "Part 3 13a" },
    exemptions15: { field: "538-S Part 4 15-1", label: "Part 4 15-1", count: true },
  },
};

/** IRS_PLACES's New York forms for a year whose PDFs name their fields as 2025's do, with a year's changes added. */
const nyPlaces = (form: string, changes: Record<string, IrsPlace>): Record<string, IrsPlace> => ({ ...IRS_PLACES[form], ...changes });
/** One student's row of Form IT-272's Part 1 (2026), named for who it is: line D's box for them, G's Yes, H and I. */
const studentRow = (who: string, row: number, box: "Taxpayer" | "Spouse"): Record<string, IrsPlace> => ({
  [`${who}FirstName`]: { field: `S${row}_first_name`, label: "first_name" },
  [`${who}LastName`]: { field: `S${row}_last_name`, label: "last_name" },
  [`${who}${box}`]: { field: `S${row}_dependent#${box === "Taxpayer" ? 1 : 2}`, label: "dependent" },
  [`${who}Undergraduate`]: { field: `S${row}_undergrad#1`, label: "undergrad" },
  [`${who}H`]: { field: `S${row}_expenses`, label: "expenses" },
  [`${who}I`]: { field: `S${row}_lesser`, label: "lesser" },
});

/**
 * A table's places found by their tooltips (New York's 2025 IT-2 and IT-1099-R as reissued): each record, by its page
 * and its order from the top of the records on that page, of how many; each box, by its key, its whole tooltip and
 * what it holds: an amount, placed where the form prints its cents, a text on its first line (`firstLine`), or else a
 * text. Box `key` of record n is `key@n`.
 */
function nyRecords(records: [page: number, nth: number, of: number][], boxes: [key: string, label: string, kind?: "amount" | "firstLine"][]): Record<string, IrsPlaceByLabel> {
  const kinds = { amount: { printedCents: true as const }, firstLine: { firstLine: true as const } };
  return Object.fromEntries(records.flatMap(([page, nth, of], index) => boxes.map(([key, label, kind]) => [`${key}@${index + 1}`, { label, page, nth, of, ...(kind ? kinds[kind] : {}) }])));
}

/**
 * A year's places for a form whose PDF names its fields differently from the year before's, by year, then form: the
 * year's PDFs are placed by these, and earlier years' still by IRS_PLACES, so each year's layout can be measured again.
 * New York's 2025 Forms IT-2 and IT-1099-R as reissued in 2026 (incident SUG-13400, SUG-13427): every field is named
 * by its zone ("Page 1 Zone 24") and labelled by its tooltip, each record's the same, so each place is found by its
 * tooltip, its page and its record from the top (nyRecords), and each amount where the form prints its cents: the boxes
 * end 1 to 6 points short of them.
 * New York's 2026 forms (SUG-9200): IT-196's box above line 40 is renamed; IT-2's box 8 is box 8a; IT-213's fields are
 * all renamed, lines 1 and 3 small boxes for a number of children; IT-215 adds line 3's Yes and line 4's student and
 * disability boxes; IT-216 is rebuilt (line A's box, line 1's count and table, line 2); IT-270 adds Part 1's boxes; and
 * IT-225 is new to Taxi (its box for Form IT-201, and line 10a's code and amount). IT-196's line 8 takes the type of
 * its other taxes in the box after "list type and amount" (line8a, a text box despite its name; SUG-9144).
 */
const IRS_PLACES_IN: Record<string, Record<string, Record<string, IrsPlace | IrsPlaceByLabel>>> = {
  "2025": {
    // The keys are the first issue's, which forms.yaml fills: each W-2 box by its number, and 15b its other state.
    IT2: nyRecords(
      [
        [1, 1, 2],
        [1, 2, 2],
      ],
      [
        ["employer", "Employer’s name"],
        ["1", "Box 1 Wages, tips, other compensation", "amount"],
        ["8", "Box 8 Allocated tips", "amount"],
        ["10", "Box 10 Dependent care benefits", "amount"],
        ["11", "Box 11 Nonqualified plans", "amount"],
        ["16a", "Box 16a NYS wages, tips, etc.", "amount"],
        ["17a", "Box 17a NYS income tax withheld", "amount"],
        ["15b", "Box 15b other state"],
        ["16b", "Box 16b Other state wages, tips, etc.", "amount"],
        ["17b", "Box 17b Other state income tax withheld", "amount"],
        ["18a", "Box 18 Local wages, tips, etc. Locality a", "amount"],
        ["19a", "Box 19 Local income tax withheld Locality a", "amount"],
        ["20a", "Box 20 Locality name Locality a"],
      ],
    ),
    // The payer's name goes on the first line of box A, which is for the payer's name and full address: the address
    // stays for the person, below it. The reissued form's tooltips give the 1099-R's own box numbers (2025's: IT-1099-R instructions, "Each box in the
    // 1099-R Record section corresponds to a numbered box on federal Form 1099-R"); the keys stay the first issue's field
    // names: 12a is box 14, the state tax withheld; 14 is box 16, the state distribution; 15a box 17, the local tax
    // (locality a); the locality box 18; and 17a box 19, the local distribution.
    IT1099R: {
      names: { label: "Name(s) as shown on return", page: 1, nth: 1, of: 1 },
      ...nyRecords(
        [
          [1, 1, 2],
          [1, 2, 2],
          [2, 1, 1],
        ],
        [
          ["payer", "Box A Payer’s name and full address", "firstLine"],
          ["1", "Box 1 Gross distribution", "amount"],
          ["2a", "Box 2a Taxable amount", "amount"],
          ["code", "Box 7 Distribution code(s)"],
          ["12a", "Box 14 State tax withheld (for NY State)", "amount"],
          ["14", "Box 16 State distribution", "amount"],
          ["15a", "Box 17 Local tax withheld (NYC or Yonkers) Locality a", "amount"],
          ["locality", "Box 18 Locality name Locality a"],
          ["17a", "Box 19 Local distribution Locality a", "amount"],
        ],
      ),
    },
  },
  "2026": {
    IT196: {
      names: { field: "Name", label: "Name" },
      incomeTaxes: { field: "Line5ab#1", label: "Line5ab" },
      // The box above line 40 lists No first, then Yes (2025's had Yes first).
      overLimitNo: { field: "Line40box#1", label: "Line40box" },
      overLimitYes: { field: "Line40box#2", label: "Line40box" },
      otherTaxesType: { field: "line8a", label: "line8a" },
    },
    // Form IT-2: box 8 is box 8a, and each record's box 12a, with its code beside it (a comb of two cells written as text).
    IT2: {
      ...Object.fromEntries(
        Object.entries(IRS_PLACES.IT2!).map(([key, place]) =>
          key.startsWith("8@") ? [`8a${key.slice(1)}`, { ...place, field: place.field.replace(/Box_8$/, "Box_8a"), label: place.label.replace(/Box_8$/, "Box_8a") }] : [key, place],
        ),
      ),
      ...Object.fromEntries(
        ["", "2_"].flatMap((prefix, index) => [
          [`12a@${index + 1}`, { field: `${prefix}Box_12a`, label: `${prefix}Box_12a` }],
          [`12aCode@${index + 1}`, { field: `${prefix}12a_code`, label: `${prefix}12a_code`, text: true as const }],
        ]),
      ),
    },
    IT213: {
      names: { field: "Your last name", label: "Your last name" },
      "1": { field: "Line 1", label: "Line 1", count: true },
      "3": { field: "Line 3", label: "Line 3", count: true },
      ...columns("firstName", "First Name", [1, 2, 3, 4, 5, 6].map((row) => `First Name ${row}`)),
      ...columns("lastName", "Last Name", [1, 2, 3, 4, 5, 6].map((row) => `Last Name ${row}`)),
    },
    IT215: nyPlaces("IT215", {
      unmarriedYes: { field: "Line 2#1", label: "Line 2" },
      ...columns("student", "ln34student", [1, 2, 3].map((row) => `ln34student${row}`)),
      ...columns("disabled", "ln34disability", [1, 2, 3].map((row) => `ln34disability${row}`)),
    }),
    IT216: {
      names: { field: "Your last name", label: "Your last name" },
      separateApart: { field: "Married Filed", label: "Married Filed" },
      "1": { field: "3 total qualifying persons", label: "3 total qualifying persons", count: true },
      "2": { field: "Line2 dollars16", label: "Line2 dollars16" },
      // Line 1's five rows: columns A, B and C, and column D's "Person with disability" box (columns E and F, the SSN or
      // ITIN and the date of birth, stay for the person). The PDF names the second, fourth and fifth rows' expenses as
      // the others, and their names "3 first name 216" to "516".
      ...columns("firstName", "3 first name", [1, 2, 3, 4, 5].map((row) => `3 first name ${row}16`)),
      ...columns("lastName", "3 last name", [1, 2, 3, 4, 5].map((row) => `3 last name ${row}16`)),
      ...columns("expenses", "3 qualified expenses", [1, 2, 3, 4, 5].map((row) => `3 qualified expenses ${row}16`)),
      ...columns("disabled", "disability", [1, 2, 3, 4, 5].map((row) => `disability ${row}16`)),
    },
    IT270: nyPlaces("IT270", {
      ...Object.fromEntries(
        ["A", "B", "C", "D", "E"].flatMap((item) => [
          [`${item.toLowerCase()}Yes`, { field: `Line${item}#1`, label: `Line${item}` }],
          [`${item.toLowerCase()}No`, { field: `Line${item}#2`, label: `Line${item}` }],
        ]),
      ),
    }),
    // Form IT-272's Part 1: three rows of a student each (S1_ to S3_), line D's three boxes in the order the form prints
    // them (Taxpayer, Spouse, Dependent) and line G's Yes first. You are in the first row, your spouse in the first or
    // the second (spouse1, spouse2), and the table of dependants in any of them.
    IT272: nyPlaces("IT272", {
      ...studentRow("you", 1, "Taxpayer"),
      ...studentRow("spouse1", 1, "Spouse"),
      ...studentRow("spouse2", 2, "Spouse"),
      ...columns("firstName", "first_name", [1, 2, 3].map((row) => `S${row}_first_name`)),
      ...columns("lastName", "last_name", [1, 2, 3].map((row) => `S${row}_last_name`)),
      ...columns("dependent", "dependent", [1, 2, 3].map((row) => `S${row}_dependent#3`)),
      ...columns("undergraduate", "undergrad", [1, 2, 3].map((row) => `S${row}_undergrad#1`)),
      ...columns("expenses", "expenses", [1, 2, 3].map((row) => `S${row}_expenses`)),
      ...columns("lesser", "lesser", [1, 2, 3].map((row) => `S${row}_lesser`)),
    }),
    IT225: {
      names: { field: "Name on return", label: "Name on return" },
      filedIT201: { field: "Return filed#1", label: "Return filed" },
      "10aCode": { field: "10a_num", label: "10a_num", text: true },
      "10a": { field: "10a_total", label: "10a_total" },
    },
    // The IRS's 2026 forms (SUG-8864). Form 1040: the filing status boxes leave their group (head of household and
    // qualifying surviving spouse are in a group of their own), the work-authorization question is new (Yes for you and
    // for your spouse; No stays for the person), the Dependents table gains row (5)(b), "And in the U.S.", so its boxes
    // are renumbered, and lines 3c, 4c and 5c's boxes come before lines 4c, 5c and 6d's.
    F1040: {
      ...Object.fromEntries(
        ["firstName", "lastName", "spouseFirstName", "spouseLastName", "qualifyingChildName", "digitalAssetsNo", "claimYou", "claimSpouse", "youBlind", "spouseBlind", "spouseItemizes"].map(
          (key) => [key, IRS_PLACES.F1040![key]!],
        ),
      ),
      single: { field: "c1_8[0]", label: "Single" },
      joint: { field: "c1_8[1]", label: "Married filing jointly" },
      separate: { field: "c1_8[2]", label: "Married filing separately" },
      separateSpouseName: { field: "f1_28[0]", label: "full name here" },
      hoh: { field: "HOH-QSS_ReadOrder[0].c1_8[0]", label: "Head of household" },
      qss: { field: "HOH-QSS_ReadOrder[0].c1_8[1]", label: "Qualifying surviving spouse" },
      livedApart: { field: "c1_34[0]", label: "lived apart from your spouse" },
      digitalAssetsYes: { field: "c1_10[0]", label: "dispose of a digital asset" },
      workAuthorized: { field: "c1_11[0]", label: "an alien lawfully authorized to work in the U.S.?" },
      spouseWorkAuthorized: { field: "c1_12[0]", label: "Spouse: Yes." },
      moreDependants: { field: "Dependents_ReadOrder[0].c1_13[0]", label: "more than four dependents" },
      ...columns("firstName", "(1) First name", ["f1_31", "f1_32", "f1_33", "f1_34"].map((each) => `Table_Dependents[0].Row1[0].${each}[0]`)),
      ...columns("lastName", "(2) Last name", ["f1_35", "f1_36", "f1_37", "f1_38"].map((each) => `Table_Dependents[0].Row2[0].${each}[0]`)),
      ...columns("relationship", "(4) Relationship", ["f1_43", "f1_44", "f1_45", "f1_46"].map((each) => `Table_Dependents[0].Row4[0].${each}[0]`)),
      ...columns("livedWithYou", "(a) Yes", [14, 16, 18, 20].map((box, index) => `Table_Dependents[0].Row5[0].Dependent${index + 1}[0].c1_${box}[0]`)),
      ...columns("student", "Full-time student", [22, 24, 26, 28].map((box, index) => `Table_Dependents[0].Row6[0].Dependent${index + 1}[0].c1_${box}[0]`)),
      ...columns("disabled", "Permanently and totally disabled", [23, 25, 27, 29].map((box, index) => `Table_Dependents[0].Row6[0].Dependent${index + 1}[0].c1_${box}[0]`)),
      ...columns("childTaxCredit", "Child tax credit", [30, 31, 32, 33].map((box, index) => `Table_Dependents[0].Row7[0].Dependent${index + 1}[0].c1_${box}[0]`)),
      ...columns("otherDependents", "Credit for other dependents", [30, 31, 32, 33].map((box, index) => `Table_Dependents[0].Row7[0].Dependent${index + 1}[0].c1_${box}[1]`)),
      youSenior: { field: "c2_5[0]", label: "You: Were born before January 2, 1962" },
      spouseSenior: { field: "c2_7[0]", label: "Spouse: Was born before January 2, 1962" },
      iraRollover: { field: "c1_37[0]", label: "4c. Check if (see instructions): 1. Rollover" },
      pensionRollover: { field: "c1_40[0]", label: "5c. Check if (see instructions): 1. Rollover" },
      benefitsLivedApart: { field: "c1_44[0]", label: "lived apart from your spouse the entire year" },
      noEic: { field: "c2_13[0]", label: "If you do not want to receive the E I C, check here" },
      noScheduleD: { field: "c1_45[0]", label: "Schedule D not required" },
    },
    // Schedule 1-A: Parts II and III list each employer (lines 4 and 16) and each business (lines 6 and 18) in tables
    // whose rows have no line number of their own; Part IV's car loan rows are lines 28a and 28b, each with two Yes boxes.
    S1A: {
      ...names("f1_01[0]"),
      "28a": { field: "Table_Line28a[0].Line28a[0].f3_03[0]", label: "Row: 28a. Column: Interest for this loan: (i i i) Schedule 1-A" },
      "28b": { field: "Table_Line28b[0].Line28b[0].f3_06[0]", label: "Row: 28b. Column: Interest for this loan: (i i i) Schedule 1-A" },
      originalUse28a: { field: "c3_1[0]", label: "28a(1). Did the original use of this vehicle start with you" },
      assembly28a: { field: "c3_2[0]", label: "28a(2). Did final assembly of this vehicle occur within the United States" },
      originalUse28b: { field: "c3_3[0]", label: "28b(1). Did the original use of this vehicle start with you" },
      assembly28b: { field: "c3_4[0]", label: "28b(2). Did final assembly of this vehicle occur within the United States" },
    },
    // Schedule 1: line 20's box for a separate return whose spouses lived apart all year.
    S1: { ...IRS_PLACES.S1!, line20LivedApart: { field: "c2_2[0]", label: "lived apart from your spouse for the entire year" } },
    // Schedule 2: the 10% additional tax on IRAs is line 5 (2025's line 8).
    S2: { ...names("f1_01[0]"), line5NoForm: { field: "c1_6[0]", label: "If not required, check here" } },
    // Schedule C: line 1's amount has a box of its own after the box ticked for statutory employees; Part V's rows.
    SC: {
      name: { field: "f1_1[0]", label: "Name of proprietor" },
      otherKind: { field: "f2_15[0]", label: "Part V. Other Expenses" },
      otherAmount: { field: "f2_16[0]", label: "Amount. 1." },
      ...Object.fromEntries([2, 3, 4, 5, 6, 7, 8, 9].map((row) => [`partV${row}`, { field: `f2_${16 + (row - 1) * 2}[0]`, label: `Amount. ${row}.` }])),
    },
    // Form 6251: line 1a's label follows the part's heading without a full stop, so its line number is named.
    F6251: { ...names("f1_1[0]"), "1a": { field: "f1_3[0]", label: "1a. Subtract Schedule 1-A (Form 1040), line 43" } },
    // Form 1116: Part I's boxes are renumbered (line 1a's columns, line 1b's new box), and Part II moves to page 2, its
    // taxes in U.S. dollars in columns (r) to (v) and their total in column (w).
    F1116P: {
      names: { field: "f1_01[0]", label: "Name" },
      passive: { field: "LineC-D_ReadOrder[0].c1_1[0]", label: "c. Passive category income" },
      general: { field: "LineC-D_ReadOrder[0].c1_1[1]", label: "d. General category income" },
      residentOf: { field: "f1_03[0]", label: "Resident of (name of country)" },
      residentOfUs: { field: "f1_03[0]", label: "Resident of (name of country)" },
      ...Object.fromEntries(
        (["A", "B", "C"] as const).map((column, index) => [`country${column}`, { field: `Table_Part1_LinesI-1a[0].Rowi[0].f1_0${4 + index}[0]`, label: `territory. ${column}.` }]),
      ),
      incomeKind: { field: "Table_Part1_LinesI-1a[0].Line1a[0].Line1a_Text[0].f1_07[0]", label: "Row: 1a. Gross income" },
      ...Object.fromEntries(
        (["A", "B", "C"] as const).map((column, index) => [
          `1a${column}`,
          { field: `Table_Part1_LinesI-1a[0].Line1a[0].Col${column}[0].f1_${(8 + index).toString().padStart(2, "0")}[0]`, label: `territory. ${column}.` },
        ]),
      ),
      "1a": { field: "f1_11[0]", label: "Column: Total" },
      ...Object.fromEntries(
        ["2", "3a", "3b", "3c", "3d", "3e", "3f", "3g", "4a", "4b", "5", "6"].flatMap((row, rowIndex) =>
          (["A", "B", "C"] as const).map((column, index) => [
            `${row}${column}`,
            { field: `Table_Part1_Lines2-6[0].Line${row}[0].f1_${12 + rowIndex * 3 + index}[0]`, label: `Row: ${row}. ` },
          ]),
        ),
      ),
      "6": { field: "f1_48[0]", label: "Column: Total" },
      accrued: { field: "Credit_ReadOrder[0].c2_1[1]", label: "(k) Accrued" },
      dateA: { field: "Table_Part2_ColsL-Q[0].RowA[0].f2_01[0]", label: "(l) Date paid or accrued" },
      otherTaxA: { field: "Table_Part2_ColsR-W[0].RowA[0].f2_27[0]", label: "In U.S. dollars. (v) Other foreign taxes" },
      totalTaxA: { field: "Table_Part2_ColsR-W[0].RowA[0].f2_28[0]", label: "(w) Total foreign taxes" },
      "9": { field: "Line9_ReadOrder[0].f2_44[0]", label: "9. Enter the amount from line 8" },
    },
    // Form 8863: Part III's student name is f2_5 (2025's was f2-5).
    F8863: Object.fromEntries(
      Object.entries(IRS_PLACES.F8863!).map(([key, place]) => [key, place.field === "f2-5[0]" ? { ...place, field: "f2_5[0]" } : place]),
    ),
  },
};

/**
 * The fields of an IRS, FTB or New York form that aren't amount rows (an unnamed comb, a text box not set to the
 * right) but whose line number a later page's row may still take, each with why that row isn't the field's line: by
 * form, then field. Without one, measureIrsForm refuses such a row (incident SUG-5507). Name the place meant in
 * IRS_PLACES instead wherever that settles it; an exemption no row needs is refused. None today.
 */
const IRS_EXEMPT: Record<string, Record<string, string>> = {};

/**
 * The places on a Wisconsin form published without fields (measureWiForm) that aren't its amount rows: Schedule
 * WI-2441's names atop each page, and line 11's decimal, its digits after the "X." the form prints.
 */
const WI_PLACES: Record<string, Record<string, WiPlace>> = {
  WI2441: {
    names: { kind: "text", page: 1, label: "Name(s) shown on Form 1 or Form 1NPR" },
    names2: { kind: "text", page: 2, label: "Name(s) shown on Form 1 or Form 1NPR" },
    "11": { kind: "after", page: 2, line: "11", printed: "X." },
  },
};

/**
 * A Wisconsin form: by its fields' tooltips (wiLineOf), as a New York form is read, or, when the Department publishes
 * it without fields (Schedule WI-2441), by the line numbers and cents it prints (measureWiForm).
 */
async function measureWisconsin(form: string, bytes: Uint8Array, items: TextItem[], asked: { sizes: boolean; amountCombs: boolean; digitRows?: TextItem[] }): Promise<Measured> {
  const fields = await readNyFields(new Uint8Array(bytes));
  if (fields.length === 0) return measureWiForm(items, WI_PLACES[form]);
  if (WI_PLACES[form]) throw new Error(`${form} has fields: name its places in IRS_PLACES, not WI_PLACES`);
  return measureIrsForm(fields, irsPlacesOf(form), { lineOf: wiLineOf, exempt: IRS_EXEMPT[form], ...asked });
}

/**
 * The line a Michigan field's name starts with: Form MI-1040's and Form 4884's "10. Adjusted Gross Income …" and "9a. …"
 * (their names are the line's own words), and Schedule 1's "Line 14a". Schedule 1's tooltips give other lines (its "Line
 * 19" says "Line 23"), so the names are the key (SUG-9734 §13). Form 4884's line 8 cells ("8F. … _Row 1") and Schedule 1's
 * line 28 boxes ("Line 28A") aren't lines; nor is a field beside a line that isn't its amount (a count, a name), which
 * IRS_PLACES names or measureIrsForm leaves out as not set to the right.
 */
function miLineOf(label: string): string | null {
  const schedule = /^Line (\d{1,2}[ab]?)$/.exec(label.trim());
  if (schedule) return schedule[1]!;
  return /^(\d{1,2}[a-f]?)\. /.exec(label)?.[1] ?? null;
}

/**
 * A Michigan Department of Treasury form (www.michigan.gov), by its fields' names, each its line (miLineOf). Treasury's
 * PDFs are encrypted with an empty password, which pdf-lib can't read: they are decrypted first, as the server does
 * before it fills them (server/lib/pdf-decrypt.ts).
 */
async function measureMichigan(form: string, bytes: Uint8Array, asked: { sizes: boolean; amountCombs: boolean; digitRows?: TextItem[] }): Promise<Measured> {
  const fields = await readAzFields(await decryptPdf(new Uint8Array(bytes)));
  return measureIrsForm(fields, irsPlacesOf(form), { lineOf: miLineOf, exempt: IRS_EXEMPT[form], ...asked });
}

/**
 * A Nebraska Department of Revenue form (revenue.nebraska.gov): by its fields' names, each its line, as an Arizona form is
 * read (readAzFields, azLineOf), each box the right way up (Schedule I's line 22 is drawn from its top, as some New York
 * boxes are). Form 2441N prints the decimal point of lines 8 and 9 inside their boxes: each line's whole part is placed
 * at it, written before it, and its hundredths (`8digits`, `9digits`) at the box's end, after it.
 */
async function measureNebraska(form: string, bytes: Uint8Array, items: TextItem[], asked: { sizes: boolean; amountCombs: boolean; digitRows?: TextItem[] }): Promise<Measured> {
  const fields = (await readAzFields(new Uint8Array(bytes))).map((field) => (field.height < 0 ? { ...field, y: field.y + field.height, height: -field.height } : field));
  const measured = measureIrsForm(fields, irsPlacesOf(form), { lineOf: azLineOf, exempt: IRS_EXEMPT[form], ...asked });
  const fail = (message: string): never => {
    throw new Error(message);
  };
  if (form === "NE2441N") {
    for (const line of ["8", "9"]) {
      const [page, , y] = measured.rows[line] ?? fail(`NE2441N: no row ${line}`);
      const box = fields.find((field) => field.name === line) ?? fail(`NE2441N: no field ${line}`);
      const point = items.filter((item) => item.page === page && item.text === "." && item.x > box.x && item.x < box.x + box.width && item.y >= box.y - 1 && item.y <= box.y + box.height);
      if (point.length !== 1) fail(`NE2441N: line ${line} has ${point.length} decimal points printed on its row`);
      measured.rows[line] = [page, Math.round((point[0]!.x + point[0]!.width / 2) * 10) / 10, y];
    }
  }
  return measured;
}

/**
 * The French versions' places found by a label, in French; a place found by its line number is the same in both. On
 * Schedule J, "autonome" is the English "non-dependent".
 */
const FRENCH_LABELS: Record<string, Record<string, Pick<LabelPlace, "label" | "below">>> = {
  TP1: {
    spouseNo: { label: "sans", below: "Situation" },
    spouseYes: { label: "avec", below: "Situation" },
    foreignPropertyYes: { label: "Oui", below: "Biens étrangers" },
    foreignPropertyNo: { label: "Non", below: "Biens étrangers" },
  },
  QCJ: {
    youNonDependent: { label: "autonome", below: "Niveau d’autonomie" },
  },
};

/** A form's places: for a French version (`<FORM>-fr`), the English ones with their French labels. */
function placesOf(form: string): Record<string, PlaceSpec> | undefined {
  const base = baseOf(form);
  if (base === form) return PLACES[form];
  const french = FRENCH_LABELS[base] ?? {};
  return Object.fromEntries(Object.entries(PLACES[base] ?? {}).map(([key, place]) => [key, { ...place, ...french[key] } as PlaceSpec]));
}
const baseOf = (form: string) => form.replace(/-fr$/, "");

const [target, ...specs] = process.argv.slice(2);
if (!target || specs.length === 0 || specs.some((spec) => !/^[A-Z0-9]+(-fr)?=.+\.pdf$/i.test(spec))) {
  console.error("usage: npm run form-layout -- ca/2025 T1=5006-r-25e.pdf ON428=5006-c-25e.pdf TP1-fr='TP-1.D(2025-12).pdf' ...");
  console.error("       npm run form-layout -- us/2025 F1040=f1040--2025.pdf S8812=f1040s8--2025.pdf ...");
  process.exit(1);
}
// Each form's layout goes beside its entry: a state's in its folder, the others in the year's own form-layout.yaml.
const targetOf = formLayoutTarget(join(RULES_ROOT, target));
// A form's IRS-style places: its year's own (IRS_PLACES_IN), or IRS_PLACES.
const year = target.split("/")[1]!;
const irsPlacesOf = (form: string) => IRS_PLACES_IN[year]?.[form] ?? IRS_PLACES[form];
const layouts = new Map<string, Record<string, unknown>>();
const layoutsIn = (file: string) => {
  if (!layouts.has(file)) layouts.set(file, existsSync(file) ? ((parse(readFileSync(file, "utf8")) as { formLayout?: Record<string, unknown> }).formLayout ?? {}) : {});
  return layouts.get(file)!;
};
const publishedOn = (form: string, site: string) => {
  const url = targetOf(form).url;
  return url !== undefined && new URL(url).hostname.endsWith(site);
};

for (const spec of specs) {
  const [form, path] = spec.split("=") as [string, string];
  const bytes = readFileSync(path);
  const doc = await getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STANDARD_FONTS, verbosity: 0 }).promise;
  const items: TextItem[] = [];
  const shapes: Shape[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    const pdfPage = await doc.getPage(page);
    for (const item of (await pdfPage.getTextContent()).items) {
      if (!("str" in item) || !item.str.trim()) continue;
      items.push({ page, x: item.transform[4] as number, y: item.transform[5] as number, width: item.width, height: item.height, text: item.str.trim() });
    }
    shapes.push(...shapesOf(page, await pdfPage.getOperatorList()));
  }
  // A form whose entry asks for filled ovals or unsigned amounts is read for its tick boxes' sizes, and for its amount
  // combs and its rows of one-character boxes, by what it prints around them (forms.yaml `ticks: oval`,
  // `negative: marked`).
  const entry = targetOf(form);
  const asked = {
    sizes: entry.ticks === "oval" || entry.negative === "marked",
    amountCombs: entry.negative === "marked",
    ...(entry.negative === "marked" ? { digitRows: items } : {}),
  };
  const measured = publishedOn(form, "irs.gov")
    ? measureIrsForm(await readIrsFields(new Uint8Array(bytes)), irsPlacesOf(form), { exempt: IRS_EXEMPT[form], ...asked })
    : publishedOn(form, "ftb.ca.gov")
      ? measureIrsForm(await readFtbFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: ftbLineOf, pagePrefix: true, skipAmbiguous: true, exempt: IRS_EXEMPT[form], ...asked })
      : publishedOn(form, "tax.ny.gov")
        ? measureIrsForm(await readNyFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: nyLineOf, exempt: IRS_EXEMPT[form], printed: items, ...asked })
        : publishedOn(form, "azdor.gov")
          ? measureIrsForm(await readAzFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: azLineOf, exempt: IRS_EXEMPT[form], printed: items, ...asked })
          : publishedOn(form, "ksrevenue.gov")
            ? measureIrsForm(ksByName(await readFtbFields(new Uint8Array(bytes))), irsPlacesOf(form), { lineOf: ksLineOf, exempt: IRS_EXEMPT[form], ...asked })
          : publishedOn(form, "nj.gov")
            ? measureIrsForm(await readNyFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: () => null, exempt: IRS_EXEMPT[form], ...asked })
            : publishedOn(form, "tax.virginia.gov")
              ? measureIrsForm(await readFtbFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: vaLineOf, exempt: IRS_EXEMPT[form], ...asked })
              : publishedOn(form, "revenue.wi.gov")
                ? await measureWisconsin(form, bytes, items, asked)
                : publishedOn(form, "revenue.nebraska.gov")
                  ? await measureNebraska(form, bytes, items, asked)
                : publishedOn(form, "michigan.gov")
                  ? await measureMichigan(form, bytes, asked)
                : publishedOn(form, "forms.in.gov")
                  ? measureIrsForm(labelledByName(await readNyFields(new Uint8Array(bytes))), irsPlacesOf(form), { lineOf: nyLineOf, exempt: IRS_EXEMPT[form], ...asked })
                  : publishedOn(form, "revenue.state.mn.us")
                    ? measureIrsForm(await readMnFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: mnLineOf, exempt: IRS_EXEMPT[form], ...asked })
                    : publishedOn(form, "oklahoma.gov")
                      ? measureIrsForm(await readOkFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: okLineOf, exempt: IRS_EXEMPT[form], ...asked })
                    : publishedOn(form, "revenue.iowa.gov")
                      ? measureIrsForm(await readAzFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: () => null, exempt: IRS_EXEMPT[form], ...asked })
                    : publishedOn(form, "dor.mo.gov")
                      ? measureIrsForm(await readFtbFields(new Uint8Array(bytes)), irsPlacesOf(form), { lineOf: () => null, exempt: IRS_EXEMPT[form], ...asked })
                      : publishedOn(form, "portal.ct.gov")
                        ? measureCtForm(items, CT_PLACES[form])
                        : (publishedOn(form, "revenuquebec.ca") ? measureRqForm : measureForm)(items, shapes, placesOf(form));
  layoutsIn(targetOf(form).file)[form] = { sha256: createHash("sha256").update(bytes).digest("hex"), pages: doc.numPages, ...measured };
  console.log(`form-layout: ${form}: ${doc.numPages} pages, ${Object.keys(measured.rows).length} rows, ${Object.keys(measured.columns ?? {}).length} rows with columns`);
}

const header = `# Where things go on the official forms, in PDF points from the bottom left: each row's page, the x of the line
# between dollars and cents (for a plain box with no such line, its right end), and the baseline; the boxes beside a
# row (columns); and the text boxes, date boxes and tick boxes. Generated by scripts/form-layout.ts from the PDFs with
# these SHA-256 hashes; don't edit by hand. forms.yaml says what goes where.
`;
for (const [file, current] of layouts) {
  // One line per place: [page, x, y].
  const document = new Document({ formLayout: current });
  visit(document, {
    Seq(_, node) {
      node.flow = true;
    },
  });
  writeFileSync(file, header + document.toString({ lineWidth: 0 }));
  console.log(`form-layout: wrote ${file}`);
}

/** The lines and boxes a page draws, with their bounding boxes in page coordinates. */
function shapesOf(page: number, list: { fnArray: number[]; argsArray: unknown[][] }): Shape[] {
  type Matrix = [number, number, number, number, number, number];
  const times = (a: Matrix, b: Matrix): Matrix => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  const shapes: Shape[] = [];
  list.fnArray.forEach((fn, index) => {
    const args = list.argsArray[index]!;
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      saved.push(matrix);
      if (fn === OPS.paintFormXObjectBegin && args[0]) matrix = times(matrix, args[0] as Matrix);
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) {
      matrix = saved.pop() ?? matrix;
    } else if (fn === OPS.transform) {
      matrix = times(matrix, args as Matrix);
    } else if (fn === OPS.constructPath) {
      const [paint, , box] = args as [number, unknown, number[] | null];
      const kind = paint === OPS.stroke || paint === OPS.closeStroke ? "stroke" : paint === OPS.fill || paint === OPS.eoFill ? "fill" : null;
      if (!kind || !box) return;
      const [x0, y0] = [matrix[0] * box[0]! + matrix[2] * box[1]! + matrix[4], matrix[1] * box[0]! + matrix[3] * box[1]! + matrix[5]];
      const [x1, y1] = [matrix[0] * box[2]! + matrix[2] * box[3]! + matrix[4], matrix[1] * box[2]! + matrix[3] * box[3]! + matrix[5]];
      shapes.push({ page, paint: kind, x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) });
    }
  });
  return shapes;
}

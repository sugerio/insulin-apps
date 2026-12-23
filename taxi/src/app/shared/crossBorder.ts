import { Dec } from "./engine/decimal.ts";
import { Evaluation, bracket, type EngineInput } from "./engine/evaluate.ts";
import type { BracketRow } from "./engine/rules.ts";
import { rulesFor } from "./rules/index.ts";

// Each return's foreign income answers, filled from the other country's return of the same year: a U.S. citizen living
// in Canada files both, and each credits the other's tax. The amounts are worked out from the other return's estimate
// (its engine input, as the server gave it), converted at the rate the receiving country's rules give: the IRS's yearly
// average for the US return (irsCadPerUsd), the Bank of Canada's for the Canadian one (bocCadPerUsd). A year's rules hold
// each rate only once it is published (the Bank of Canada's on the last business day of the year, the IRS's after the
// year ends): until then nothing is brought, and the page says why. Nothing is saved here: the page shows the amounts, with where each comes from, and saves
// them when the person says so.

/** One answer filled from the other return. */
export interface FilledAmount {
  question: string;
  /** In the receiving return's currency, to the cent. */
  value: string;
  /** In the other return's currency, before conversion. */
  original: string;
  label: string;
  /** Where it comes from on the other return. */
  from: string;
}

export interface FromOtherReturn {
  /** The rate, as currency per US dollar, and its source; null when it isn't published yet (`unsupported`). */
  rate: { value: string; source: string } | null;
  /** What to save on the receiving return: the yes and the amounts. */
  answers: Record<string, string | boolean>;
  amounts: FilledAmount[];
  /** What the person adds or checks themselves. */
  notes: string[];
  /** Whether every line used is worked out on the other return (false: the amounts are what it shows so far). */
  complete: boolean;
  /** Why nothing can be brought yet (the year's exchange rate isn't published): no amounts, nothing to save. */
  unsupported?: string;
}

const cents = (value: Dec) => value.roundTo(2, "HALF_UP");

/** A person's slips' box, summed. */
function boxOf(input: EngineInput, personId: string, type: string, box: string): Dec {
  return Dec.sum(input.slips.filter((slip) => slip.person === personId && slip.type === type).map((slip) => Dec.from(slip.boxes[box] ?? "0")));
}


/**
 * The US return's income from Canada, from the person's Canadian return: wages (line 10100), T5 interest and actual
 * dividends, and the Canadian income tax (net federal tax less the Quebec abatement, plus the provincial tax or the
 * TP-1's) split between the wages and the investment income by their share of total income (line 15000). Null when the
 * person has no return in it, or none of that income.
 */
export function fromCanadianReturn(input: EngineInput, personId: string): FromOtherReturn | null {
  const rules = rulesFor("ca", input.year);
  const person = input.people.find((each) => each.id === personId);
  if (!rules || !person) return null;
  const evaluation = new Evaluation(rules, input);
  const lines = new Map<string, { value: Dec; complete: boolean }>();
  const line = (id: string) => {
    if (!lines.has(id)) {
      const { value, status } = evaluation.line(personId, id);
      lines.set(id, { value: value ?? Dec.ZERO, complete: status === "complete" });
    }
    return lines.get(id)!.value;
  };
  const wages = line("T1.10100");
  const interest = boxOf(input, personId, "T5", "13");
  const dividends = boxOf(input, personId, "T5", "10").add(boxOf(input, personId, "T5", "24"));
  if (wages.isZero() && interest.isZero() && dividends.isZero()) return null;
  const quebec = person.province === "QC";
  const tax = line("T1.41700").sub(line("T1.44000")).add(quebec ? line("TP1.432") : line("T1.42800")).clampZero();
  const total = line("T1.15000");
  // Canada taxes dividends at their grossed-up amount: the investment income's share of total income uses it.
  const investment = interest.add(line("T1.12000"));
  const share = (part: Dec) => (total.gt(Dec.ZERO) ? tax.mul(part).divideTo(total, 2, "HALF_UP") : Dec.ZERO);
  const published = rulesFor("us", input.year)?.params.get("irsCadPerUsd");
  if (!(published?.value instanceof Dec)) {
    return {
      rate: null,
      answers: {},
      amounts: [],
      notes: [],
      complete: [...lines.values()].every((each) => each.complete),
      unsupported: `The IRS's ${input.year} yearly average exchange rate for Canada isn't out yet (the IRS posts a year's average after the year ends), so your Canadian return's amounts can't be brought here in US dollars until it is.`,
    };
  }
  const rate = { value: published.value, source: published.source };
  const usd = (cad: Dec) => cents(cad.divideTo(rate.value, 4, "HALF_UP"));
  const filled: FilledAmount[] = [
    { question: "canadianWages", label: "Wages from a Canadian employer", original: cents(wages).toString(), value: usd(wages).toString(), from: "Line 10100 of your Canadian return (box 14 of your T4 slips)" },
    { question: "canadianWagesTax", label: "Canadian income tax on those wages", original: share(wages).toString(), value: usd(share(wages)).toString(), from: `The wages' share of your Canadian income tax (${quebec ? "line 41700 less the Quebec abatement, line 44000, plus the TP-1's line 432" : "lines 41700 and 42800"}), by their share of total income (line 15000)` },
    { question: "canadianInterest", label: "Interest paid in Canada", original: cents(interest).toString(), value: usd(interest).toString(), from: "Box 13 of your T5 slips" },
    { question: "canadianDividends", label: "Dividends paid in Canada", original: cents(dividends).toString(), value: usd(dividends).toString(), from: "The actual amounts in boxes 10 and 24 of your T5 slips" },
    { question: "canadianQualifiedDividends", label: "Of those dividends, the qualified dividends", original: cents(dividends).toString(), value: usd(dividends).toString(), from: "Counted as qualified: shares of Canadian corporations held more than 60 days around the ex-dividend date" },
    { question: "canadianInvestmentTax", label: "Canadian income tax on that interest and those dividends", original: share(investment).toString(), value: usd(share(investment)).toString(), from: "Their share of your Canadian income tax, by the interest and the taxable dividends' share of total income (line 15000)" },
  ];
  const notes = [
    ...(input.slips.some((slip) => slip.person === personId && slip.type === "T3")
      ? ["Amounts on T3 slips (funds and trusts) aren't brought over: Canadian funds are passive foreign investment companies for the United States, which this app doesn't work out."]
      : []),
    "Check that the qualified dividends are from shares you held long enough, and add interest earned in a TFSA or RESP, which has no T5.",
  ];
  return {
    rate: { value: rate.value.toString(), source: rate.source },
    answers: { hasCanadianIncome: true, ...Object.fromEntries(filled.map((each) => [each.question, each.value])) },
    amounts: filled,
    notes,
    complete: [...lines.values()].every((each) => each.complete),
  };
}

/**
 * The Canadian return's foreign income, from the person's US return: W-2 wages for work in the United States, with the
 * US income tax on them (the tax before the foreign tax credit, by the wages' share of total income, up to what a
 * non-citizen would pay on them alone) and the social security and Medicare tax withheld on them (boxes 4 and 6,
 * credited under Article XXIV(2)(a)(ii) of the treaty), and US interest and ordinary dividends, with US tax on the
 * dividends up to 15% of them and none on the interest. Article XXIV(4)(a): for a U.S. citizen living in Canada, Canada
 * credits US tax only up to what the United States would tax someone who isn't a citizen. Null when the person has no
 * return in it, or none of that income.
 */
export function fromUsReturn(input: EngineInput, personId: string): FromOtherReturn | null {
  const rules = rulesFor("us", input.year);
  const person = input.people.find((each) => each.id === personId);
  if (!rules || !person) return null;
  const evaluation = new Evaluation(rules, input);
  // A joint return's amounts are on the person preparing's return.
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  const owner = joint ? (input.people.find((each) => each.role === "self")?.id ?? personId) : personId;
  let complete = true;
  const line = (id: string) => {
    const { value, status } = evaluation.line(owner, id);
    complete &&= status === "complete";
    return value ?? Dec.ZERO;
  };
  const answers = input.answers[personId] ?? {};
  const inCanada = answers.hasCanadianIncome === true && typeof answers.w2WagesWorkInCanada === "string" ? Dec.from(answers.w2WagesWorkInCanada) : Dec.ZERO;
  const w2Wages = boxOf(input, personId, "W2", "1");
  const wages = w2Wages.sub(inCanada).clampZero();
  const interest = boxOf(input, personId, "INT", "1").add(boxOf(input, personId, "INT", "3"));
  const dividends = boxOf(input, personId, "DIV", "1A");
  if (wages.isZero() && interest.isZero() && dividends.isZero()) return null;
  const tax = line("F1040.22").add(line("S3.1"));
  const total = line("F1040.9");
  const share = (part: Dec) => (total.gt(Dec.ZERO) ? tax.mul(part).divideTo(total, 2, "HALF_UP") : Dec.ZERO);
  // The social security and Medicare tax on the wages for work in the United States only.
  const withheld = boxOf(input, personId, "W2", "4").add(boxOf(input, personId, "W2", "6"));
  const socialSecurity = w2Wages.gt(Dec.ZERO) ? withheld.mul(wages).divideTo(w2Wages, 2, "HALF_UP") : Dec.ZERO;
  // A non-citizen pays the graduated rates on the wages alone, with no standard deduction (married: the separate rates).
  const rates = rules.params.get(input.family.maritalStatus === "married" ? "bracketsSeparate" : "bracketsSingle")?.value as BracketRow[];
  const wageTax = Dec.min(share(wages), cents(bracket(rates, wages))).add(socialSecurity);
  const dividendTax = Dec.min(share(dividends), cents(dividends.mul("0.15")));
  const published = rulesFor("ca", input.year)?.params.get("bocCadPerUsd");
  if (!(published?.value instanceof Dec)) {
    return {
      rate: null,
      answers: {},
      amounts: [],
      notes: [],
      complete,
      unsupported: `The Bank of Canada's ${input.year} average exchange rate isn't out yet (it is published on the last business day of the year), so your US return's amounts can't be brought here in Canadian dollars until it is.`,
    };
  }
  const rate = { value: published.value, source: published.source };
  const cad = (value: Dec) => cents(value.mul(rate.value));
  const investment = interest.add(dividends);
  const filled: FilledAmount[] = [
    { question: "foreignEmploymentIncome", label: "Employment income earned abroad", original: cents(wages).toString(), value: cad(wages).toString(), from: `Box 1 of your W-2s${inCanada.isZero() ? "" : ", less the wages for work done in Canada"}` },
    { question: "foreignEmploymentTax", label: "Foreign tax paid on it", original: wageTax.toString(), value: cad(wageTax).toString(), from: "The wages' share of your US income tax (Form 1040, line 22, before the foreign tax credit), by their share of total income (line 9), up to a non-citizen's tax on them, and the social security and Medicare tax withheld on them (boxes 4 and 6)" },
    { question: "foreignInvestmentIncome", label: "Foreign interest and dividends", original: cents(investment).toString(), value: cad(investment).toString(), from: "Boxes 1 and 3 of your 1099-INTs and box 1a of your 1099-DIVs" },
    { question: "foreignInvestmentTax", label: "Foreign tax withheld on them", original: dividendTax.toString(), value: cad(dividendTax).toString(), from: "The dividends' share of your US income tax, up to 15% of them; none on the interest (the treaty's rates for a U.S. citizen)" },
  ];
  return {
    rate: { value: rate.value.toString(), source: rate.source },
    answers: { hasForeignIncome: true, ...Object.fromEntries(filled.map((each) => [each.question, each.value])) },
    amounts: filled,
    notes: [
      "Add your state's income tax on these wages, from your state's return, to the foreign tax on employment income.",
      ...(inCanada.gt(Dec.ZERO)
        ? [
            `C${dollars(cad(inCanada))} of your W-2 wages are for work done in Canada (US${dollars(cents(inCanada))}): they are Canadian employment income, not foreign income, and this Canadian return has no place yet for wages without a T4.`,
          ]
        : []),
    ],
    complete,
  };
}

const GROUPED = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });

/** Decimal text as "$27,956.00", for the notes. */
function dollars(value: Dec): string {
  const [whole = "0", fraction = "00"] = value.abs().toFixed(2, "HALF_UP").split(".");
  return `${value.isNegative() ? "-" : ""}$${GROUPED.format(BigInt(whole))}.${fraction}`;
}

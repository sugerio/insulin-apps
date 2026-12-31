import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// Oklahoma's Docs (SUG-11010, SUG-12289): what its 2026 return prepares and doesn't, that Taxi prints the Oklahoma Tax
// Commission's own forms, where to mail it, and its caution, in the app's US tax basics and Getting started and in the
// public docs, as its docs file (rules/us/2026/states/ok/docs.md) says. A state's own Docs test is in its own file, so its
// build edits no shared test for it (SUG-11885); a state printed on its own forms still edits docs.test.tsx's test of the
// forms route (taxi/AGENTS.md).

describe("Oklahoma's Docs", () => {
  it("say what Oklahoma's 2026 return prepares and doesn't, that Taxi prints the Oklahoma Tax Commission's own forms, where to mail it, and its caution, in the app and in the public docs (SUG-11010)", async () => {
    const caution = "the Oklahoma Tax Commission hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.";
    const said = [
      /Form 511, with Schedules 511-A to 511-D, 511-F and 511-G where they apply, Form 511-EIC and Form 538-S, from (your|their) federal return/,
      /It adds back interest on other states' bonds \(not on Oklahoma's own, or on bonds of Puerto Rico, Guam, the U\.S\. Virgin Islands, American Samoa or the Northern Mariana Islands\)/,
      /up to \$10,000 a person of other retirement income/,
      /its own standard deduction \(\$6,350, or \$12,700 filing jointly or as a qualifying surviving spouse, \$9,350 as head of household\)/,
      /capped at \$17,000 besides medical expenses and gifts to charity\), and \$1,000 for each exemption/,
      /The tax is 0% on the first \$3,750 of taxable income, 2\.5% to \$4,900, 3\.5% to \$7,200 and 4\.5% above that \(\$7,500, \$9,800 and \$14,400 filing jointly, as head of household or as a qualifying surviving spouse\), read from the Commission's 2026 tax table below \$95,000/,
      /the earned income credit, 5% of the federal credit worked out under the 2020 federal rules/,
      /gross income isn't over \$7,350 \(\$14,700 for a couple filing jointly, \$10,350 as head of household, \$13,700 as a qualifying surviving spouse, or \$6,350 for someone another taxpayer can claim as a dependent\) doesn't have to file/,
      /a joint federal return gets a joint Form 511, and spouses who file separately federally file a Form 511 each/,
      /It doesn't prepare a part-year or nonresident return \(Form 511-NR\), the credit for tax paid to another state \(Form 511-TX\), income from property or a business in another state, Oklahoma's other subtractions, additions, adjustments and credits \(Form 511-CR, the property tax credit of Form 538-H and the like\)/,
      /Finish says when Oklahoma doesn't require your return: you file it to get back your Oklahoma withholding and refundable credits/,
      // The two status answers Chengjun Yuan approved (SUG-12240, card 89fa6a0a), asked where they can change the sales tax
      // relief credit (SUG-12597); a credit Oklahoma prorates (R-OK11), the special exemption R-OK12 and R-OK13 can't
      // settle, a married head of household's exemption for their spouse (R-OK14) and the sales tax relief credit a
      // spouse 65 or older could give a filer not filing jointly (R-OK15) are refused. The visa in Form 538-S's own words,
      // and whether someone the credit counts lived outside Oklahoma, whose Yes is refused (R-OK16), are what Chengjun
      // Yuan approved on SUG-12696 (card b484eefa); a dependant's custody or visa isn't asked, and the Docs say so.
      /\(\$50,000 with a dependent, someone 65 or older or a physical disability constituting a substantial handicap to employment\)/,
      /the sales tax relief credit \(Form 538-S\), \$40 for each exemption \(a dependent's, or a spouse's claimed on a return not filed jointly, only if they lived in Oklahoma all year\)/,
      /Where they can change the sales tax relief credit, it asks whether you have a physical disability constituting a substantial handicap to employment \(which raises its limit\), whether something bars it \(TANF, aid from the Department of Human Services all year, custody of the Department of Corrections, or living in Oklahoma under a visa: a temporary one, a visitor's, student's, exchange visitor's or work visa, not a green card\) and, where the credit counts a dependent or a spouse claimed on a return not filed jointly, whether one of them lived outside Oklahoma at any time in 2026; it works out neither the credit nor the balance until those last two are answered/,
      /Nor the sales tax relief credit where a dependent, or a spouse claimed on a return not filed jointly, lived outside Oklahoma for part of the year: Form 538-S doesn't count their exemption, and Taxi doesn't yet work out the credit without it\. Taxi doesn't ask whether a dependent was an inmate in the custody of the Department of Corrections or lived in Oklahoma under a visa, whose exemption Form 538-S doesn't count either: Taxi counts it\./,
      /Nor yet the child care\/child tax credit or the earned income credit of someone whose Oklahoma AGI is less than their federal AGI \(a subtraction on Schedule 511-A\), which Oklahoma prorates, or whose federal AGI, which the proration divides by, is \$0 or less; nor the special exemption of someone 65 or older whose federal AGI is over its limit and who converted an IRA to a Roth IRA, when leaving out the conversion could bring it under \(Taxi doesn't know how much was converted\), or of a qualifying surviving spouse 65 or older, for whom Oklahoma gives no limit and hasn't said whether they can claim it; nor a married head of household's exemption for their spouse, as Taxi doesn't yet ask about the spouse's special \(65 or older\) and blind exemptions; nor the sales tax relief credit of someone married who doesn't file jointly, under 65, with no dependent and no disability and household income over \$20,000 and at most \$50,000, whose spouse is 65 or older or has no return that Taxi prepares with theirs \(so also some whose spouse is under 65\): Form 538-S raises the limit to \$50,000 when the spouse is 65 or older, and Oklahoma's law tests only the filer's own age\./,
      /each of you who is 65 or older with a federal AGI of at most \$15,000 \(\$25,000 filing jointly, \$12,500 filing separately, \$19,000 as head of household\), not counting the income of a conversion to a Roth IRA/,
      /Taxi prints the Commission's own 2026 forms in whole dollars, with a minus sign for a negative amount, no commas, and capitals/,
      /mail it to the Oklahoma Tax Commission, PO Box 26800, Oklahoma City, OK 73126-0800, by April 15, 2027 \(Taxi doesn't e-file it\), with any payment in the same envelope \(a check or money order to "Oklahoma Tax Commission"\) and a paper clip, not a staple/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Oklahoma's Form 511 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).not.toMatch(/doesn't yet ask whether/);
    expect(section.split(caution)).toHaveLength(2);
    // Its forms are out: nothing says they aren't.
    expect(section).not.toMatch(/not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Oklahoma's Form 511 (2026)");
    expect(start).toBeGreaterThan(0);
    const oklahoma = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(oklahoma).toMatch(each);
    expect(oklahoma).not.toMatch(/doesn't yet ask whether/);
    expect(oklahoma.split(caution)).toHaveLength(2);
    expect(oklahoma).not.toMatch(/not out yet/);
    // The public overview says what it prepares and doesn't, in the words of the figures (SUG-11010 §11).
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For a full-year Oklahoma resident, Taxi prepares Form 511 with its schedules \(511-A to 511-D, 511-F and 511-G\), Form 511-EIC and Form 538-S, with the federal return, and prints them on the Oklahoma Tax Commission's own 2026 forms\./);
    expect(overview).toMatch(/Taxi works out the child care\/child tax credit, the earned income credit \(on the 2020 federal rules\) and the sales tax relief credit\. A joint federal return/);
    expect(overview).not.toMatch(/doesn't yet prepare a return that could claim it/);
    expect(overview).toMatch(/It doesn't prepare a part-year or nonresident return \(Form 511-NR\), the credit for tax paid to another state \(Form 511-TX\), income from property or a business in another state, Oklahoma's other subtractions, additions, adjustments and credits \(Form 511-CR, the property tax credit of Form 538-H and the like\), or yet a credit Oklahoma prorates because your Oklahoma AGI is less than your federal AGI or your federal AGI is \$0 or less, or a special exemption for 65 or older that a conversion to a Roth IRA could decide, or a qualifying surviving spouse's, or a married head of household's exemption for their spouse, or the sales tax relief credit of a married filer not filing jointly whose spouse 65 or older could raise its limit, or of someone whose dependent or claimed spouse lived outside Oklahoma for part of the year\. See \[Tax basics\]\(\/docs\/taxi\/tax-basics#oklahomas-form-511-2026\)/);
    // How it works says how Oklahoma's forms print.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/Oklahoma's are whole dollars, with a minus sign before a negative amount, no commas and words in capitals, as the Oklahoma Tax Commission's guidelines for software ask\./);
    expect(howItWorks).toMatch(/A 2026 Oklahoma return prints on the Oklahoma Tax Commission's own 2026 forms: Form 511 with the schedule pages the return uses \(Schedules 511-A to 511-D, 511-F and 511-G\), Form 511-EIC with the Oklahoma earned income credit and Form 538-S with the sales tax relief credit, written in as the Commission's guidelines for software ask: whole dollars, a minus sign for a negative amount, no commas, and capitals\./);
    expect(howItWorks).not.toMatch(/doesn't yet prepare a return that claims the sales tax relief credit/);
    // Getting started says Taxi prints them on the Commission's own forms, Form 538-S too.
    cleanup();
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1, name: "Getting started" });
    expect((screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ")).toContain("Oklahoma's on the Oklahoma Tax Commission's own 2026 forms (Form 511 and its schedules, Form 511-EIC and Form 538-S, in whole dollars, a negative amount with a minus sign and no commas)");
  });
});

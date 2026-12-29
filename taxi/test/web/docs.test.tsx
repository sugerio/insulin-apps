import "./setup.ts";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DOC_TOPICS } from "../../src/app/pages/docs/topics.ts";
import { fileRoutes } from "../../src/app/shared/routes.ts";
import { OTHER, OWNER, VIEWER } from "../support/server.ts";
import { joinList } from "../../src/app/shared/docs/state-docs.ts";
import { CAUTIONS } from "../support/state-caution.ts";
import { LISTED } from "../support/state-list.ts";
import { renderApp } from "./support.tsx";

describe("the in-app Docs", () => {
  it.each([
    ["an owner", OWNER],
    ["someone a profile is shared with as Viewer", VIEWER],
    ["someone who hasn't saved anything yet", OTHER],
  ])("are in the navigation for %s", async (_, as) => {
    await renderApp("/docs", { as });
    expect(within(await screen.findByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Docs" })).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 1, name: "Getting started" })).toBeTruthy();
  });

  it.each(DOC_TOPICS.map((topic) => [topic.slug, topic] as const))("render the topic %s with every section", async (slug, topic) => {
    await renderApp(`/docs/${slug}`);
    expect(await screen.findByRole("heading", { level: 1, name: topic.title })).toBeTruthy();
    for (const section of topic.sections) expect(screen.getByRole("heading", { level: 2, name: section.title })).toBeTruthy();
    if (topic.generalInformation) expect(screen.getByText("General information, not advice")).toBeTruthy();
  });

  it.each(DOC_TOPICS.map((topic) => [topic.slug, topic] as const))("keep the space before each link on the topic %s", async (slug, topic) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1, name: topic.title });
    // JSX drops a space at the end of a line, so text that runs on to a link on the next line reads "SeeThe".
    for (const link of screen.getByRole("article").querySelectorAll("a")) {
      const before = link.previousSibling;
      if (before?.nodeType === Node.TEXT_NODE) expect(`${before.textContent}|${link.textContent}`).not.toMatch(/[\w.,;:]\|/);
    }
  });

  it.each([
    ["tax-basics", /the CRA's own guides decide what applies/, /IRS/],
    ["us-tax-basics", /the IRS's own instructions decide what applies, and for a state return the state's/, /CRA/],
    ["glossary", /the CRA's for a Canadian return, the IRS's for a US federal return and the state's for a state return/, null],
  ] as const)("name on %s whose guides decide what applies", async (slug, names, notNamed) => {
    await renderApp(`/docs/${slug}`);
    const notice = (await screen.findByText("General information, not advice")).closest<HTMLElement>("[role=status]")!;
    expect(notice.textContent).toMatch(names);
    if (notNamed) expect(notice.textContent).not.toMatch(notNamed);
  });

  it("say Sharing is under Settings, and that Insulin Apps' settings pages appear there only once Taxi offers them, in the app and in the public docs", async () => {
    await renderApp("/docs/settings");
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    const settings = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(settings).toMatch(/Settings is at the foot of the navigation, after Docs\. Select it to open its first page, Sharing/);
    expect(settings).toMatch(/Settings isn't a page of its own/);
    expect(settings).toMatch(/Taxi doesn't offer them yet\. When it does, each appears under Settings after Sharing, for you alone/);
    expect(settings).toMatch(/Taxi has no People page/);
    cleanup();

    await renderApp("/docs/sharing");
    await screen.findByRole("heading", { level: 1, name: "Sharing and access" });
    const sharing = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(sharing).toMatch(/Select Settings in the navigation: it opens Sharing/);
    expect(sharing).toMatch(/on the Sharing page under Settings/);
    expect(sharing).not.toMatch(/Taxi has no Settings/);

    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(page("roles-and-access")).toMatch(/1\. Select \*\*Settings\*\* in Taxi's navigation: it opens \*\*Sharing\*\*/);
    expect(page("roles-and-access")).not.toMatch(/Taxi has no settings pages on Insulin Apps/);
    expect(page("overview")).toMatch(/Taxi's navigation has \*\*Returns\*\* and \*\*Profile\*\*, then \*\*Docs\*\* and \*\*Settings\*\*\. Settings opens \*\*Sharing\*\*/);
  });

  it("describe a US year's personal info, not only a Canadian one's", async () => {
    await renderApp("/docs/profile");
    for (const title of ["Filing status (a US year)", "Province and residency (a Canadian year)", "State and residency (a US year)", "About you and your dependants (a US year)"]) {
      expect(await screen.findByRole("heading", { level: 2, name: title })).toBeTruthy();
    }
    const article = screen.getByRole("article");
    expect(article.textContent).toMatch(/U\.S\. citizen or resident alien all year/);
    expect(article.textContent).toMatch(/Married filing separately/);
  });

  it("open Getting started with both countries' returns, then say what each agency gets", async () => {
    await renderApp("/docs/getting-started");
    const section = (await screen.findByRole("heading", { level: 2, name: "What Taxi does" })).closest("section")!;
    const paragraphs = Array.from(section.querySelectorAll("p"), (paragraph) => paragraph.textContent ?? "");
    const opening = paragraphs[0]!;
    expect(opening).toMatch(/^Taxi prepares your Canadian and US personal income tax returns/);
    for (const form of ["T1", "TP-1", "Form 1040", "Form 540", "Form IT-201"]) expect(opening).toContain(form);
    expect(opening).not.toMatch(/e-?fil/i);
    const filing = paragraphs.find((text) => text.startsWith("The app doesn't file anything"))!;
    expect(filing).toMatch(/doesn't file anything with the CRA, Revenu Québec, the IRS or a state/);
    expect(filing).toMatch(/When a Canadian return is done, you get the CRA's own forms, filled in, to sign and mail[^.]*\. You can also copy the numbers into certified tax software\./);
    expect(filing).toMatch(/A US return downloads on the IRS's own forms, to sign and mail to the IRS/);
  });

  it("tell someone who took money out of an HSA in 2025 to add it on Deductions before printing again", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    // A "no" saved when Deductions asked only about money put in yourself still reads as no HSA: printing again alone
    // changes nothing.
    expect(screen.getByRole("article").textContent).toMatch(/If you took money out of an HSA in 2025, add A health savings account \(HSA\) on Deductions/);
  });

  it("say what changes for a 2025 return with care or education printed earlier: line 1e, the state's return, and a refund after filing", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const section = (title: string) => screen.getByRole("heading", { level: 2, name: title }).closest("section")!.textContent;
    // An insurer that refunded tuition sends its own Form 1098-T, whose box 10 the expenses leave out.
    expect(section("Forms you get")).toMatch(/box 1 of the Forms 1098-T, less boxes 5 and 10, an insurer's being its own form, already leaves out/);
    // Lower care expenses can lower the benefits Form 2441 excludes, and the care credit feeds New York's IT-216 and
    // California's FTB 3506.
    expect(section("Child and dependent care (Form 2441)")).toMatch(
      /the care credit may have been too high and, with dependent care benefits from your employer \(box 10 of your W-2\), the benefits taxed on Form 1040 line 1e too low\. A return already filed is corrected with Form 1040-X \(and New York's Form IT-201-X, or California's Form 540 with Schedule X, when it changes them\)/,
    );
    // An education expense refunded after the return was filed is recaptured in the year of the refund, not amended.
    expect(section("Forms you get")).toMatch(
      /An expense refunded after you filed is different: it doesn't change that return, and the part of the credit it undoes is added to the tax of the year you received the refund \(Form 1040, line 16, "ECR"\)/,
    );
  });

  it("tell someone who printed a 2025 US return with Form 1116 or Form 2555 that it had no AMT or Form 6251, and to fill one in if it is now refused", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const section = screen.getByRole("heading", { level: 2, name: "Living in Canada: both returns" }).closest("section")!.textContent;
    // A return with an AMT to pay was already refused with either form, and Form 6251 prints only with an AMT to pay
    // (line 11): a printed return had no Form 6251 to check.
    expect(section).toMatch(/could leave out an AMT that was due \(Taxi printed such returns only with no AMT, and without Form 6251\)/);
    expect(section).toMatch(/If it now says it isn't worked out, fill in Form 6251 by the IRS's instructions for lines 7 and 8 to see whether an AMT is due/);
  });

  it("tell someone who printed a 2025 US return with an IRA contribution or student loan interest to check it, and how to correct one filed", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const section = screen.getByRole("heading", { level: 2, name: "IRA contributions and student loan interest" }).closest("section")!.textContent;
    // Leaving the benefits out of the phase-out's modified AGI gave too large a deduction to returns that printed.
    expect(section).toMatch(/Taxi used to leave social security benefits out of the modified AGI of the IRA phase-out, so someone covered by a plan at work could deduct too much/);
    // The IRA deduction and student loan interest change the AGI, which New York's and California's returns start from.
    expect(section).toMatch(
      /if you printed a 2025 US return before this changed, check it again\. A return already filed is corrected with Form 1040-X \(and New York's Form IT-201-X, or California's Form 540 with Schedule X, when it changes them\), which Taxi doesn't prepare\./,
    );
  });

  it("say what California asks Form 540 to carry, and what a 2026 California return names to attach and to write by hand", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const section = screen.getByRole("heading", { level: 2, name: "California's Form 540" }).closest("section")!.textContent;
    expect(section).toMatch(/Form 540 is mailed to the FTB in its own envelope, with Copy 2 of each Form W-2 and W-2G, and of each Form 1099 that shows California tax withheld, on its front/);
    expect(section).toMatch(/form FTB 3805P for the 2½% tax on an early distribution on line 63, with "FTB 3805P" written to the left of the amount/);
    // The statement is for payments each of you made separately (Form 540 Booklet, line 72), not every entry of both.
    expect(section).toMatch(/on a joint return where each of you made California estimated tax payments separately, under your own number, a statement on the front of Form 540 that the payments were made under both your numbers \(line 72\)/);
    expect(section).toMatch(/On a 2026 California return, Finish and the worksheet name form FTB 3805P, the copy of the federal return, the statement of your estimated payments and the doctor's statement under Forms to fill in yourself, each only when it applies/);
    expect(section).toMatch(/on FTB 3514, lines 1a and 1b, and lines 18a to 18e with business income/);
    expect(section).toMatch(/on FTB 3506, line 2's five columns for each qualifying person \(their name, number, date of birth, your custody and the care's cost\)/);
  });

  it("say New Jersey taxes other states' bond interest, but not the U.S. territories'", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const section = screen.getByRole("heading", { level: 2, name: "New Jersey's NJ-1040" }).closest("section")!.textContent!.replace(/\s+/g, " ");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const text of [section, markdown]) {
      expect(text).toMatch(/interest \(other states' bond interest too, but not U\.S\. bonds' or those of the U\.S\. territories that federal law exempts, such as Puerto Rico's and Guam's\)/);
    }
  });

  it("say that someone eligible for an HSA in no month of 2025 can't deduct any", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    expect(screen.getByRole("article").textContent).toMatch(/or who wasn't eligible for an HSA in any month of 2025, can't deduct any/);
  });

  it("say how a Canadian return is filed without a SIN, pointing to Form T1261 without its list of who may apply", async () => {
    await renderApp("/docs/tax-basics");
    await screen.findByRole("heading", { level: 1, name: "Canadian tax basics" });
    const text = screen.getByRole("article").textContent ?? "";
    expect(text).toMatch(/The CRA accepts a paper return from someone who has no social insurance number \(SIN\): the SIN box is left blank/);
    expect(text).toMatch(/Form T1261 is the CRA's application for an individual tax number \(ITN\) for non-residents\. .* Its instructions say who may apply\./);
    // The CRA's number goes on the federal return: no source says the TP-1 takes it.
    expect(text).toMatch(/A TTN or an individual tax number \(ITN\) is written where the federal return asks for the SIN\./);
    expect(text).not.toMatch(/where the return asks/);
    // Nothing about anyone's status: not T1261's examples, nor permits or immigration.
    expect(document.getElementById("no-sin")!.closest("section")!.textContent).not.toMatch(/permit|immigra|student|eligib|status/i);
    expect(screen.getByRole("heading", { name: "A return for someone who has died" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Crypto-assets" })).toBeTruthy();
  });

  it("say a Manitoba parent enters only the Manitoba tuition of students who also transferred a federal amount, as one total can't be checked by student", async () => {
    await renderApp("/docs/tax-basics");
    await screen.findByRole("heading", { level: 1, name: "Canadian tax basics" });
    const section = screen.getByRole("heading", { level: 2, name: "Tuition and transferring it" }).closest("section")!.textContent!.replace(/\s+/g, " ");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    // Line 58600 takes the one total entered once any federal amount is: leaving out a student who transferred no federal
    // amount (The Income Tax Act (Manitoba), s. 4.6(14.1) and (15)) is the person's to do.
    for (const text of [section, markdown]) {
      expect(text).toMatch(/enters? only the Manitoba amounts of the students who also transferred a federal amount( to you)?, as (the app|Taxi) takes one total and can't check each student/);
      expect(text).not.toMatch(/counts only the students/);
    }
  });

  it("say Taxi prepares 2026 returns for Canada and the United States, whose forms aren't out yet", async () => {
    await renderApp("/docs/getting-started");
    const paragraph = (await screen.findAllByText(/^Tax years:/, { selector: "b" }))[0]!.closest("p")!;
    const years = paragraph.textContent ?? "";
    expect(years).toMatch(/Taxi prepares 2025 and 2026 returns, for Canada and for the United States/);
    expect(years.replace(/\s+/g, " ")).toMatch(/For 2026, that is the T1 with every province's and territory's forms, and Revenu Québec's TP-1 for a Quebec resident; and the federal return \(Form 1040\), with California's Form 540, New York's Form IT-201, Virginia's Form 760, Ohio's Form IT 1040, Pennsylvania's PA-40, Georgia's Form 500, North Carolina's Form D-400, Massachusetts's Form 1, Minnesota's Form M1, Delaware's Form PIT-RES, Illinois's Form IL-1040, New Jersey's NJ-1040, Arizona's Form 140, Colorado's Form DR 0104, Wisconsin's Form 1 and South Carolina's Form SC1040 for their residents, worked out with the 2026 rules/);
    expect(years.replace(/\s+/g, " ")).toMatch(/nor are all of the IRS's, California's and New York's 2026 forms, and of the 2026 forms Taxi prints only Virginia's, New Jersey's, those of New York's that are out \(all but Form IT-201\), Arizona's and Wisconsin's yet/);
    expect(years.replace(/\s+/g, " ")).toMatch(/a 2026 return is worked out with its year's rules, but Finish names its forms as not out yet, and the download is the worksheet alone, with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out for a New York return, Arizona's Form 140 for an Arizona return, Wisconsin's for a Wisconsin return and the list of Minnesota's entries for a Minnesota return, until they are/);
    expect(years.replace(/\s+/g, " ")).toMatch(/California's 2026 AGI limitation amounts aren't published yet either, so a California return they could change \(a federal AGI over 2025's amounts, \$252,203 filing single\) isn't worked out until they are/);
    // Nothing says a country's 2026 isn't offered.
    expect(years).not.toMatch(/as for the United States' 2026/);
    // Revenu Québec's 2026 forms get the list, not forms filled in.
    expect(years.replace(/\s+/g, " ")).toMatch(/Once Revenu Québec's 2026 forms are out, the download lists what to copy onto them by hand, as for 2025: Taxi doesn't fill them in\./);
    expect(within(paragraph).getByRole("link", { name: "2026 US returns" }).getAttribute("href")).toBe("/docs/us-tax-basics#us-2026");
  });

  it("say on US tax basics that Returns offers 2026, with California's and New York's returns, and what is not out or published yet", async () => {
    await renderApp("/docs/us-tax-basics");
    const section = (await screen.findByRole("heading", { level: 2, name: "2026 US returns" })).closest("section")!;
    const text = section.textContent ?? "";
    expect(text.replace(/\s+/g, " ")).toMatch(/Returns offers 2026 for the United States: the federal return, with California's Form 540, New York's Form IT-201, Virginia's Form 760, Ohio's Form IT 1040, Pennsylvania's PA-40, Georgia's Form 500, North Carolina's Form D-400, Massachusetts's Form 1, Minnesota's Form M1, Delaware's Form PIT-RES, Illinois's Form IL-1040, New Jersey's NJ-1040, Arizona's Form 140, Colorado's Form DR 0104, Wisconsin's Form 1 and South Carolina's Form SC1040 for their residents, worked out with the 2026 rules and these changes/);
    expect(text.replace(/\s+/g, " ")).toMatch(/Not all of the IRS's and these states' 2026 forms are out yet, and Taxi prints only Virginia's, New Jersey's, New York's that are out, Arizona's and Wisconsin's yet/);
    expect(text.replace(/\s+/g, " ")).toMatch(/Finish says the return isn't ready to file and names each form that isn't out by agency \(the IRS, California's Franchise Tax Board, New York's Department of Taxation and Finance, the Ohio Department of Taxation, the Delaware Division of Revenue, the Pennsylvania, Georgia, North Carolina, Massachusetts, Illinois, Colorado and South Carolina Departments of Revenue\), with the forms new in 2026 your return needs: Schedule 3-A when it claims the earned income credit, the additional child tax credit or the refundable American opportunity credit \(Form 1040, line 27a, 28 or 29\)\. The download is the worksheet alone, with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out for a New York return, Arizona's Form 140 for an Arizona return, Wisconsin's for a Wisconsin return and the list of Minnesota's entries for a Minnesota return, until they are/);
    expect(text.replace(/\s+/g, " ")).toMatch(/California's 2026 AGI limitation amounts aren't published yet: a California return they could change isn't worked out until they are/);
    expect(text).not.toMatch(/alternative minimum tax amounts \(Schedule P\)/);
    expect(text.replace(/\s+/g, " ")).toMatch(/so Taxi doesn't prepare a California return with a federal AGI over 2025's amounts \(\$252,203, or \$504,411 filing jointly and \$378,310 as head of household\) until they are/);
    expect(text.replace(/\s+/g, " ")).toMatch(/for a married head of household who didn't live apart from their spouse for the last 6 months of the year, for a child under 13 who is your dependent as a qualifying relative, for someone who can't care for themselves and isn't your dependent, or for someone in care who isn't your dependent, such as a child you released to their other parent, while their ITIN is applied for or renewed/);
    expect(text).not.toMatch(/doesn't offer 2026/);
    // What changes on California's and New York's 2026 returns, and what Taxi does with them.
    expect(text).toMatch(/California and New York in 2026\. California indexes its amounts by 3\.4%/);
    expect(text).toMatch(/It keeps the \$5,000 limit on tax-free dependent care benefits/);
    expect(text).toMatch(/Its child and dependent care credit is its own from 2026, refundable: 55% of the care/);
    // Fix B's numbers, carried into California's and New York's 2026 rules (states/ca/, states/ny/).
    expect(text.replace(/\s+/g, " ")).toMatch(/each one it counts, on Form IT-216's line 1, needs a social security number or an ITIN the IRS has issued/);
    // From 2026 only line 1's qualifying individuals need a number, and a U.S. resident alien among them counts (Chengjun
    // Yuan's answer on SUG-10487).
    expect(text.replace(/\s+/g, " ")).toMatch(/As for 2025, New York's 2026 care credit is 0, and Form IT-216 isn't filed, while an ITIN is applied for with Form W-7 for a qualifying individual on its line 1 \(Finish says how to claim it once the number comes, where that is all the credit waits for\)/);
    expect(text.replace(/\s+/g, " ")).toMatch(/Unlike 2025, your own number and your spouse's, as the filers, don't change it, and Taxi reads Tax Law 606\(c-2\)\(2\)\(B\) and the federal definition of a dependent as counting a qualifying individual who is a U\.S\. resident alien with a social security number/);
    expect(text).not.toMatch(/for you or for your spouse filing jointly/);
    expect(text.replace(/\s+/g, " ")).toMatch(/California's FTB 3506 leaves out a dependent whose ITIN is applied for/);
    expect(text).toMatch(/Taxi gives the 2026 Empire State child credit, \$500 for a child of 4 to 16/);
    expect(text).not.toMatch(/until it has the 2026 amount/);
    expect(text).toMatch(/California doesn't allow the mortgage insurance premiums of a Form 1098's box 5: a California return that itemizes takes them out on Schedule CA/);
    // The state returns of 2026 are California's and New York's own, no longer 2025's rules.
    const states = (screen.getByRole("heading", { level: 2, name: "State returns" })).closest("section")!.textContent ?? "";
    expect(states).toMatch(/From 2026, a state's return \(California's and New York's included, each with its own 2026 rules\) also stops at a W-2/);
    expect(states).not.toMatch(/still 2025's/);
  });

  it("say what a 2026 care credit needs where the stand-in refusal was, in the app and in the public docs (e2e T38 of SUG-10555)", async () => {
    // The 2026 federal care credit works out as 2025's: the numbers, a student spouse's 5 months and the January 1 birthday.
    const federal = [
      /As for 2025, each qualifying person needs a social security number, an ITIN or an ATIN \(an ITIN applied for or renewed with Form W-7 sent with the return counts only for a dependent the return lists\)/,
      /filing jointly, a spouse with no wages who was a full-time student for some part of each of 5 or more months of the year counts as earning \$250 for each of those months \(\$500 with two or more qualifying persons\), and with fewer than 5 months, none/,
      /a child born on January 1, 2013 is 13 all of 2026, so isn't a qualifying person as a child under 13/,
    ];
    // New York's 2026 credit counts the qualifying individuals on IT-216's line 1, not 2025's line 3.
    const newYork = /each one it counts, on Form IT-216's line 1, needs a social security number or an ITIN the IRS has issued/;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "2026 US returns" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of [...federal, newYork]) expect(section).toMatch(each);
    expect(section).not.toMatch(/For now, Taxi doesn't work out a 2026 care credit/);
    const page = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(page).toContain("For 2025, New York's credit needs a social security number or an ITIN for you, your spouse on a joint return and each person on IT-216's line 3:");
    expect(page).toContain("From 2026, Taxi asks the number only of each qualifying individual on IT-216's line 1, as Tax Law 606(c-2)(4) names theirs: your own number and your spouse's, as the filers, don't change the credit.");
    // The public tax basics say the same in their 2026 US section.
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const us2026 = markdown.slice(markdown.indexOf("## 2026 US returns"), markdown.indexOf("## Virginia's Form 760 (2026)")).replace(/\s+/g, " ");
    for (const each of [...federal, newYork]) expect(us2026).toMatch(each);
    expect(us2026).toMatch(/Unlike 2025, your own number and your spouse's, as the filers, don't change it/);
    expect(us2026).not.toMatch(/For now, Taxi doesn't work out a 2026 care credit/);
  });

  it("say what California 2026 excludes of military retired pay and Survivor Benefit Plan annuities, and what each 1099-R asks, in the app and in the public docs (SUG-9212)", async () => {
    const said = [
      /From 2025 to 2029, California doesn't tax up to \$20,000 of retired pay for service in the uniformed services, and up to \$20,000 of Survivor Benefit Plan annuities, when federal AGI is \$125,000 or less \(\$250,000 filing jointly or as a qualifying surviving spouse\), on Schedule CA, line 5, column B; on a joint return, the \$20,000 of each type is for the two spouses together\. It doesn't tax railroad retirement either\./,
      /On a 2026 California return, each Form 1099-R from a pension or plan with an amount in box 2a asks what it pays: retired pay for your service in the uniformed services, a Survivor Benefit Plan annuity, your share as a former spouse of a service member's retired pay, railroad retirement \(a Form RRB-1099-R\), or none of these; left empty, it is none of these\. Taxi subtracts the first two, up to \$20,000 of each\. It doesn't work out a Form RRB-1099-R, or a former spouse's share with federal AGI at or under the limit, which the law doesn't say the exclusion covers: the return says so, and isn't printed\. Taxi's 2025 California return doesn't ask it, and subtracts none of them\./,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "2026 US returns" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const us2026 = markdown.slice(markdown.indexOf("## 2026 US returns"), markdown.indexOf("## Virginia's Form 760 (2026)")).replace(/\s+/g, " ");
    for (const each of said) expect(us2026).toMatch(each);
  });

  it("say that Taxi prints New York's 2026 forms that are out, all but Form IT-201, with what 2025's left to you, in the app and in the public docs (SUG-9200)", async () => {
    const said = [
      /A 2026 New York return prints on the nine 2026 forms the Department of Taxation and Finance has put out, each that your return needs: Form IT-196 \(itemized deductions\), IT-225 \(New York's modifications, for the qualified tips subtracted on Form IT-201, line 31\), IT-213, IT-215, IT-216, IT-270 and IT-272 \(the credits\), and IT-2 and IT-1099-R \(your W-2s and 1099-Rs\), in whole dollars/,
      /Form IT-201 itself isn't out for 2026 yet: Finish names it as not out yet, the return isn't ready to file, and Taxi adds it once it is out/,
      /A seventh child on Form IT-213, a sixth qualifying individual on Form IT-216 and a fourth student on Form IT-272 are listed on the worksheet, for Form IT-213-ATT, the separate sheet or the statement each form asks for/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "New York's Form IT-201" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const us2026 = ((await screen.findByRole("heading", { level: 2, name: "2026 US returns" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(us2026).not.toMatch(/New York's Form IT-225 when it subtracts qualified tips/);
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ").replace(/\*\*/g, "");
    for (const each of said) expect(overview).toMatch(each);
    // How it works lists the nine in the order they print, and names Form IT-201 alone among New York's not out yet.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/A 2026 New York return prints on the nine 2026 forms the Department has put out, each when the return needs it, in this order: Form IT-196, IT-225 \(code S-145 on line 10a for the qualified tips of Form IT-201, line 31, with its totals\), IT-213, IT-215, IT-216, IT-270 and IT-272, then IT-2 and IT-1099-R/);
    expect(howItWorks).toMatch(/New York's Department of Taxation and Finance's Form IT-201; Ohio's Form IT 1040/);
  });

  it("say that Taxi prints Virginia's own 2026 forms as Virginia asks, and what is left to write by hand, in the app and in the public docs (SUG-10759)", async () => {
    const said = [
      /Taxi prints Virginia's own 2026 forms, Form 760, and Schedule ADJ and Virginia Schedule A when your return has them, as Virginia asks: in whole dollars, each amount one digit to a box with no comma, a negative amount with its LOSS box filled rather than a sign, ovals filled, and the first four letters of your last name \(and your spouse's, filing jointly\) in capitals beside the Social Security number/,
      /when Schedule ADJ claims a credit, the table of your family above its line 10; enclose your W-2s and 1099s without staples/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Virginia's Form 760 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).not.toMatch(/Until Taxi prints Virginia's 2026 forms/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const virginia = markdown.slice(markdown.indexOf("## Virginia's Form 760 (2026)"), markdown.indexOf("\n## ", markdown.indexOf("## Virginia's Form 760 (2026)") + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(virginia).toMatch(each);
    expect(virginia).not.toMatch(/Until Taxi prints Virginia's 2026 forms/);
    // How it works says how Virginia's amounts are written, and that its 2026 forms are no longer named as not out.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/Virginia's are whole dollars, one digit to a box with no comma, and a negative one has no sign but the LOSS box beside its line filled; its ovals are filled, not marked with an X/);
    expect(howItWorks).toMatch(/A 2026 Virginia return prints on Virginia's own 2026 forms \(Form 760, with Schedule ADJ and Virginia Schedule A when the return has them\)/);
    expect(howItWorks).not.toMatch(/A 2026 Virginia, Ohio or Pennsylvania return isn't printed/);
    // The API's docs and catalog say what the download of a Virginia, New Jersey or Arizona return holds, and that each
    // state's site can be why it's refused.
    const api = readFileSync(resolve(import.meta.dirname, "../../docs/public/api.md"), "utf8").replace(/\s+/g, " ");
    expect(api).toMatch(/a 2026 return, Canadian or US, is the worksheet alone, with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out \(all but Form IT-201\) for a New York return, Arizona's for an Arizona return and Wisconsin's for a Wisconsin return, as Taxi prints on no other 2026 form yet/);
    for (const text of [api, fileRoutes.returnForms.summary]) expect(text).toMatch(/503,? when canada\.ca, irs\.gov, ftb\.ca\.gov, tax\.ny\.gov, tax\.virginia\.gov, nj\.gov, azdor\.gov or revenue\.wi\.gov doesn't answer/);
    expect(api).toMatch(/\(503, when canada\.ca, irs\.gov, ftb\.ca\.gov, tax\.ny\.gov, tax\.virginia\.gov, nj\.gov, azdor\.gov or revenue\.wi\.gov doesn't answer/);
    expect(fileRoutes.returnForms.summary).toMatch(/for a resident of New York Form IT-201, for a resident of Virginia Form 760, for a resident of New Jersey Form NJ-1040, for a resident of Arizona Form 140 and for a resident of Wisconsin Form 1 \(from 2026\), with their schedules/);
  });

  it("say what Virginia's return asks about a spouse whose return Taxi doesn't read, and what it refuses, in the app and in the public docs (SUG-10595)", async () => {
    const said = [
      /it asks whether the spouse claims, on their own return, the age deduction, an exemption for 65 or older or blind, the subtraction for Virginia National Guard pay, military basic pay or a federal or state employee's salary, or the low-income credit, when your return would get the Virginia earned income credit: a yes means no Virginia earned income credit/,
      /when the spouse had a loss or claims dependants on their own return, and the low-income credit could then be larger than the Virginia earned income credit, or than what the married person's own age deduction or 65 or older or blind exemption saves/,
      /or of someone filing separately whose spouse in Taxi isn't a Virginia resident, who claims the age deduction or the 65 or older or blind exemption, when it changes their tax, while the spouse claims the low-income credit or the Virginia earned income credit/,
      /a spouse filing separately in Taxi who isn't a Virginia resident, or whose subtractions it doesn't work out/,
      /a married couple gets the Virginia earned income credit or the low-income credit, not one of each/,
      /the subtractions for Virginia National Guard pay, military basic pay or the salary of a federal or state employee whose total salary from all employment is \$15,000 or less, on a spouse's separate return or a dependant's own return too/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Virginia's Form 760 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const virginia = markdown.slice(markdown.indexOf("## Virginia's Form 760 (2026)"), markdown.indexOf("\n## ", markdown.indexOf("## Virginia's Form 760 (2026)") + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(virginia).toMatch(each);
  });

  it("say what Colorado's 2026 return doesn't prepare, each refusal named, in the app and in the public docs", async () => {
    const said =
      /It doesn't prepare a part-year or nonresident return \(DR 0104PN\), the credit for tax paid to another state, retirement income Colorado subtracts on its own terms \(military retirement pay before 55, railroad retirement, a PERA or DPS pension from 1984 to 1986 contributions, disability pay, or a pension or social security received as a survivor before 55\), other Colorado additions, subtractions or credits, Colorado's alternative minimum tax, or a return Colorado requires to be filed electronically \(more than five dependants, or CollegeInvest contributions for more than one beneficiary\), and says so/;
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Colorado's Form DR 0104 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(said);
    expect(section).toMatch(/Until the Department publishes the 2026 DR 0104 \(from January 2027\), Finish names it as not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Colorado's Form DR 0104 (2026).**");
    expect(start).toBeGreaterThan(0);
    expect(markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ")).toMatch(said);
  });

  it("say what Wisconsin's 2026 return prepares and doesn't, that Taxi prints the Department of Revenue's own forms, and its caution, in the app and in the public docs (SUG-6889)", async () => {
    const said = [
      /Form 1 with Schedules I, AD, SB, WD and WI-2441 where they apply\. It works out the standard deduction, exemptions and tax from the Department of Revenue's tables/,
      /the age-67 retirement income subtraction \(only when it beats the credits it gives up: the app works the return both ways\), and the school property tax, itemized deduction, married couple, child and dependent care, earned income, stillborn child, blind worker transportation services and veterans and surviving spouses property tax credits/,
      /It doesn't prepare Form 1NPR \(part-year residents and nonresidents\), the credit for tax paid to another state, Schedule CR's business credits, farmland preservation or the repayment credit, other Wisconsin additions or subtractions, medical care or long-term care insurance subtracted on Schedule SB with medical expenses on federal Schedule A, gifts to charity over half your income, or a Wisconsin earned income credit that needs the federal credit worked out again with Wisconsin's adjustments \(Schedule I, Part III\), and says so/,
      /Nor does it prepare the homestead credit, which you work out on your own Schedule H or H-EZ and enter\. It can't be claimed with the retirement income subtraction, so the app compares the two/,
      /Schedule H's line 19 says to carry the credit to Form 1 line 33, but on the 2026 Form 1 it is line 34/,
      /A homestead credit claim you \(or your spouse\) filed, or will file, by itself \(WisTax files Schedule H apart from Form 1\) has its own question: the return then claims neither the retirement income subtraction nor the credit again/,
      /Your Schedule PS \(private school tuition\) and Schedule CS \(Edvest and Tomorrow's Scholar\) are yours to fill in and attach too/,
      /Donations \(Schedule 3\) and an amount applied to 2027 aren't asked: add them on paper/,
      /The standard deduction shrinks as income rises \(from \$13,960 single, \$18,030 head of household and \$25,840 filing jointly, to none from \$136,500, or \$159,690 filing jointly\)/,
      /Married couples who file separately aren't prepared, because Wisconsin's marital property law may divide their income between them/,
      /Taxi prints the Wisconsin Department of Revenue's own 2026 forms: all five pages of Form 1, and each schedule your return has, in whole dollars/,
      /the Wisconsin Department of Revenue hasn't confirmed whether a return printed this way \(its own forms, filled in by Taxi\) needs its approval/,
      // What Wisconsin doesn't tax or credit.
      /but not from bonds of Puerto Rico, Guam, the U\.S\. Virgin Islands, the Northern Mariana Islands or American Samoa, which federal law bars any state from taxing/,
      /it gives none for tax paid to Canada/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Wisconsin's Form 1 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Its forms are out: nothing says they aren't.
    expect(section).not.toMatch(/not out yet/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Wisconsin's Form 1 (2026).**");
    expect(start).toBeGreaterThan(0);
    const wisconsin = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(wisconsin).toMatch(each);
    expect(wisconsin).not.toMatch(/not out yet/);
    // The public overview says what it prepares and doesn't, in the same words.
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For 2026, Taxi prepares Wisconsin's return \(Form 1, with Schedules I, AD, SB, WD and WI-2441 where they apply\) for a full-year Wisconsin resident, with the federal return, and prints it on the Wisconsin Department of Revenue's own 2026 forms/);
    expect(overview).toMatch(/or the homestead credit, which you work out on your own Schedule H and enter \(it can't be claimed with the retirement income subtraction, so the app compares the two\)\. Your Schedule PS and Schedule CS are yours to fill in and attach too\. Married couples who file separately aren't prepared, because Wisconsin's marital property law may divide their income between them/);
    // How it works says how Wisconsin's forms print.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/A 2026 Wisconsin return prints on the Wisconsin Department of Revenue's own 2026 forms: all five pages of Form 1, as Wisconsin asks, and Schedules I, AD, SB, WD and WI-2441 when the return has them, each amount in whole dollars/);
  });

  it("say what South Carolina's 2026 return covers and doesn't prepare, each refusal named, in the app and in the public docs (SUG-11852)", async () => {
    const said = [
      /Taxi prepares Form SC1040 with Schedule ADJ, and Form SC1040TC for the earned income tax credit\. From 2026 South Carolina starts from your federal adjusted gross income and taxes it at 1\.99% up to \$30,000 and 5\.21% \(less \$966\) from there, after its own deduction \(the SCIAD, which shrinks as income rises\) and \$5,040 for each dependant/,
      /It doesn't prepare a part-year or nonresident return \(Schedule NR\), the credit for taxes paid to another state, the tuition tax credit or other South Carolina credits, other South Carolina additions or subtractions, retirement income South Carolina treats apart \(an annuity bought from an insurer, a non-qualified deferred compensation plan, a surviving spouse's, or total and permanent disability retirement\), the care credit of a spouse filing separately while living apart, an HSA that qualifies only under the federal rules of 2026, or a return that owes \$15,000 or more, which South Carolina says to file and pay electronically, and says so; and it doesn't make the 3% election for business income \(Form I-335\)/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "South Carolina's Form SC1040 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Until the Department publishes the 2026 SC1040 and its schedules \(from January 2027\), Finish names them as not out yet/);
    // The subsistence allowance's workdays are asked on Personal info (module about), as Illinois's question is.
    expect(section).toMatch(/It asks, on Personal info, Income, Deductions and Credits, what your South Carolina return needs/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **South Carolina's Form SC1040 (2026).**");
    expect(start).toBeGreaterThan(0);
    const bullet = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(bullet).toMatch(each);
  });

  it("say what Illinois's 2026 return covers and what it refuses, with no word of approval, in the app and in the public docs (SUG-7133)", async () => {
    const said = [
      /Taxi prepares Form IL-1040 with Schedules M, IL-E\/EITC, ICR and IL-WIT/,
      /the Illinois earned income credit and child tax credit \(with an ITIN too\), and the property tax, K-12 education expense and volunteer emergency worker credits/,
      /credits claimed with a certificate \(Schedule 1299-C\), use tax over \$600 \(\$1,200 filing jointly\), which is paid on Form ST-44, or K-12 expenses on both spouses' separate returns: the return says so, and isn't printed/,
      /The same goes for K-12 expenses another parent or legal guardian of the same pupils also claims on their own return, for a filer someone can claim as a dependent but doesn't, whose exemption Form IL-1040 and Illinois law treat differently, and for a spouse with no gross income who isn't anyone's dependent, whose exemptions Illinois law may give to a return that isn't joint/,
      /It asks, on Personal info, Income, Deductions and Credits, what your Illinois return needs and what it can't handle/,
      /the separate returns an injured spouse may choose aren't offered/,
      /Finish names Form IL-1040 as not out yet, by the Illinois Department of Revenue, and the worksheet holds its lines/,
      // The exemption a filer someone else can claim gets (the line 10a chart), and who the credit without a child skips.
      /a filer someone else can claim as a dependent gets theirs only with a base income of \$2,925 or less, or \$5,850 for a couple who both can be claimed/,
      /from age 18 without a qualifying child, unless married and filing separately or as head of household\)/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Illinois's Form IL-1040" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Illinois's Department of Revenue lets software print its own public forms unaltered without review (SUG-10745): no caution.
    expect(section).not.toMatch(/approval/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("## Illinois's Form IL-1040 (2026)");
    expect(start).toBeGreaterThan(0);
    const illinois = markdown.slice(start, markdown.indexOf("\n## ", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(illinois).toMatch(each);
    expect(illinois).not.toMatch(/approval/);
  });

  it("start no wrapped line of a list item in the public docs with a year or a form number and a period or parenthesis, which the docs site shows as a numbered list (SUG-11141)", () => {
    const folder = resolve(import.meta.dirname, "../../docs/public");
    for (const name of readdirSync(folder).filter((each) => each.endsWith(".md"))) {
      const lines = readFileSync(resolve(folder, name), "utf8").split("\n");
      expect(lines.filter((each) => /^\s+\d{3,}[.)](\s|$)/.test(each)), name).toEqual([]);
    }
  });

  it("say what a 2026 California return doesn't work out of Form 540's credits and FTB 3800, the Foster Youth credit's ages, and Finish's W-2 notes and penalty warning, in the app and in the public docs (SUG-9213)", async () => {
    const said = [
      /On a 2026 California return, Taxi doesn't work out three credits of Form 540, line 43, and asks about each on Credits only where it could lower your California tax: the Credit for Joint Custody Head of Household \(code 170\) on a Single return, the Credit for Senior Head of Household \(code 163\) at 65 or older with California AGI of \$102,006 or less/,
      /the credit for prior year alternative minimum tax \(form FTB 3510\) with no California alternative minimum tax for 2026\. A Yes to any of them stops the California return; the federal return is still worked out/,
      /Nor does Taxi prepare form FTB 3800: the California return of someone under 24, not filing jointly, whose unearned income taxable by California, with California's changes such as interest from other states' bonds, is over \$2,700 isn't worked out/,
      /born January 1, 2009, you are 18 at the end of 2026, and born January 1, 2001, 26 \(a 2025 return still counts them by the birthday\)/,
      /Finish says, where it could change your California earned income tax credit, when a W-2 shows wages in box 1 that its state boxes don't show as California wages \(box 15 CA and box 16\), which the California EITC doesn't count/,
      /it warns that the Franchise Tax Board may charge an estimated tax penalty \(form FTB 5805\), which Taxi doesn't work out: leave line 113 blank/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "2026 US returns" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const us2026 = markdown.slice(markdown.indexOf("## 2026 US returns"), markdown.indexOf("## Virginia's Form 760 (2026)")).replace(/\*\*/g, "").replace(/\s+/g, " ");
    for (const each of said) expect(us2026).toMatch(each);
  });

  it("say what Virginia's return asks about a dependant's own return, and when it refuses separate returns at a low income, in the app and in the public docs (SUG-10104)", async () => {
    const said = [
      /Neither goes to a family in which anyone claims the age deduction/,
      /Where your return would get either credit, (Taxi|it) also asks whether someone claimed as a dependant on your return, or your spouse's, claims on their own Virginia return the age deduction, an exemption for 65 or older or blind, or one of those three subtractions: a yes means neither credit, on your spouse's separate return too/,
      /of a couple filing separately at a low income when either of them has Virginia tax \(or, if the spouse in Taxi didn't live in Virginia all year, when you have Virginia tax or a federal earned income credit\), or whose spouse has income Virginia subtracts/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Virginia's Form 760 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const virginia = markdown.slice(markdown.indexOf("## Virginia's Form 760 (2026)"), markdown.indexOf("\n## ", markdown.indexOf("## Virginia's Form 760 (2026)") + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(virginia).toMatch(each);
  });

  it("say that Virginia's credits are barred for someone claimed as a dependent, not someone who only can be, and that Taxi asks, in the app and in the public docs (SUG-10620)", async () => {
    const said = [
      /or to someone claimed as a dependent on another taxpayer's return \(someone another taxpayer could claim but doesn't can still get them\), and a married couple gets the Virginia earned income credit or the low-income credit, not one of each/,
      /Where someone can claim you as a dependent, (Taxi|it) asks whether they do, when the answer changes your credit or whether it can prepare your separate return: a yes means neither credit/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Virginia's Form 760 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).not.toContain("or to someone another taxpayer can claim");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const virginia = markdown.slice(markdown.indexOf("## Virginia's Form 760 (2026)"), markdown.indexOf("\n## ", markdown.indexOf("## Virginia's Form 760 (2026)") + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(virginia).toMatch(each);
    expect(virginia).not.toContain("or to someone another taxpayer can claim");
  });

  // California's, New York's, and for 2026 each other state's agency with a caution (test/support/state-caution.ts) haven't
  // confirmed whether a return printed on their own forms needs their approval, and the Docs say so where they say Taxi
  // prints on them (SUG-8457, SUG-10757, SUG-7137, SUG-9752, SUG-6859, SUG-6862, SUG-11852): the 2026 ones once every 2026
  // form of the return is out and Taxi prints them, as Finish and the worksheet say nothing of filing a state's return before, while any form of it, the
  // IRS's too, isn't out. The sentence is built from CAUTIONS, so a state's caution needs no change here.
  const agencyOf = (caution: string) => /^The (.+) hasn't confirmed/.exec(caution)![1]!;
  const AGENCIES_2026 = Object.entries(CAUTIONS).filter(([code]) => code !== "CA" && code !== "NY").map(([, caution]) => `the ${agencyOf(caution)}`);
  const CAUTION = "California's Franchise Tax Board and New York's Department of Taxation and Finance haven't confirmed whether a return printed this way (their own forms, filled in by Taxi) needs their approval: Finish and the worksheet say so.";
  const CAUTION_2026 = `T${joinList(AGENCIES_2026).slice(1)} haven't confirmed whether a return printed this way needs their approval either: Finish and the worksheet say so once every 2026 form of the return, the state's and the IRS's, is out and Taxi prints them.`;
  const count = (text: string, part: string) => text.split(part).length - 1;
  it.each(["getting-started", "us-tax-basics"])("say on %s that California's, New York's, Virginia's, Ohio's, Pennsylvania's, Georgia's, New Jersey's, Arizona's, Colorado's, Wisconsin's and South Carolina's agencies haven't confirmed whether a return printed this way needs their approval", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, CAUTION)).toBe(1);
    expect(count(text, CAUTION_2026)).toBe(1);
    // Its condition is said once, in the caution, not again in a sentence of its own.
    expect(count(text, "so once every 2026 form of the return, the state's and the IRS's, is out and Taxi prints them.")).toBe(1);
  });

  it("say in the public docs that each of the eleven agencies hasn't confirmed whether a return printed this way needs its approval", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(count(page("tax-basics"), CAUTION)).toBe(1);
    expect(count(page("tax-basics"), CAUTION_2026)).toBe(1);
    for (const name of ["how-it-works", "overview"]) {
      for (const agency of Object.values(CAUTIONS).map(agencyOf)) {
        const said = page(name).match(new RegExp(`[Tt]he ${agency} hasn't confirmed whether a return printed this way \\(its own forms, filled in by Taxi\\) needs its approval`, "g"));
        expect(said, `${name}: ${agency}`).toHaveLength(1);
      }
    }
    // Virginia's, Ohio's, Pennsylvania's, Georgia's, New Jersey's, Arizona's, Colorado's, Wisconsin's and South Carolina's once
    // every 2026 form of the return is out, the IRS's too, and Taxi prints them.
    // The nine state agencies are counted where the list of them ends.
    expect(page("how-it-works")).toContain("None of the nine says whether its own form, filled in by software, needs that approval.");
    expect(page("how-it-works")).toContain("Until every 2026 form of the return is out, the IRS's too, Finish and the worksheet don't say how to file the state's return or where to mail it. Once they are and Taxi prints them, Finish and the worksheet also say, once, what the state's agency hasn't confirmed:");
    expect(page("overview")).toContain("So once every 2026 form of the return is out, the state's and the IRS's, and Taxi prints them, Finish and the worksheet say so, once:");
  });

  // Massachusetts's forms are listed, not filled in (Chengjun Yuan's decision on SUG-10770; test/support/state-list.ts):
  // the Docs say the list's sentence once where they describe its return, in the app and in the public docs (SUG-9753).
  it.each(["getting-started", "us-tax-basics"])("say on %s that Taxi lists Massachusetts's entries until its Department of Revenue says whether Taxi may fill in its forms", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, LISTED.MA)).toBe(1);
    expect(text).not.toMatch(/Massachusetts Department of Revenue hasn't confirmed/);
  });

  it("say in the public docs that Taxi lists Massachusetts's entries until its Department of Revenue says whether Taxi may fill in its forms", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(count(page(name), LISTED.MA), name).toBe(1);
      expect(page(name), name).not.toMatch(/Massachusetts Department of Revenue hasn't confirmed/);
    }
  });

  // North Carolina's forms are listed, not filled in (SUG-7136, Chengjun Yuan's decision on SUG-10770): the Docs say the
  // list's sentence once for the North Carolina Department of Revenue wherever they describe North Carolina's return, as
  // Finish and the worksheet do once its 2026 forms are out (test/support/state-list.ts), and give it no caution.
  it.each(["getting-started", "us-tax-basics"])("say on %s that Taxi lists North Carolina's entries for the Department's own fill-in forms, until it answers", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, LISTED.NC)).toBe(1);
    expect(text).not.toMatch(/North Carolina Department of Revenue hasn't confirmed/);
  });

  it("say in the public docs that Taxi lists North Carolina's entries for the Department's own fill-in forms, until it answers", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(count(page(name), LISTED.NC), name).toBe(1);
      expect(page(name), name).not.toMatch(/North Carolina Department of Revenue hasn't confirmed/);
    }
    expect(page("tax-basics")).toContain("Finish names Form D-400 and its schedules, the web-fill versions you type into, by the North Carolina Department of Revenue.");
  });

  // Minnesota's forms are listed, not filled in (SUG-6875, Chengjun Yuan's decision on SUG-10770): the Docs say the list's
  // sentence once for the Minnesota Department of Revenue wherever they describe Minnesota's return, and give it no caution.
  it.each(["getting-started", "us-tax-basics"])("say on %s that Taxi lists Minnesota's entries for the Department's own fill-in forms, until it answers", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, LISTED.MN)).toBe(1);
    expect(text).not.toMatch(/Minnesota Department of Revenue hasn't confirmed/);
  });

  it("say in the public docs that Taxi lists Minnesota's entries for the Department's own fill-in forms, until it answers", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(count(page(name), LISTED.MN), name).toBe(1);
      expect(page(name), name).not.toMatch(/Minnesota Department of Revenue hasn't confirmed/);
    }
    expect(page("overview")).toContain("homeowners claim their property tax refund on Form M1PR, which Taxi doesn't prepare");
  });

  // Delaware's forms are listed, not filled in (SUG-12300; SUG-11026 §9.1, Chengjun Yuan's decision on SUG-10770): the Docs
  // say the list's sentence once for the Delaware Division of Revenue wherever they describe Delaware's return, with the
  // Division's own fill-in forms, not the Department's, and give it no caution.
  it.each(["getting-started", "us-tax-basics"])("say on %s that Taxi lists Delaware's entries for the Division's own fill-in forms, until it answers", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, LISTED.DE)).toBe(1);
    expect(text).not.toMatch(/Delaware Division of Revenue hasn't confirmed|Delaware Department of Revenue/);
  });

  it("say in the public docs that Taxi lists Delaware's entries for the Division's own fill-in forms, until it answers", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(count(page(name), LISTED.DE), name).toBe(1);
      expect(page(name), name).not.toMatch(/Delaware Division of Revenue hasn't confirmed|Delaware Department of Revenue/);
    }
    // Tax basics names each listed agency by its own noun: the Departments of Revenue, and the Delaware Division of Revenue
    // (tax-basics.listedAgency).
    expect(page("tax-basics")).toContain(
      "For 2026 Taxi prepares North Carolina's Form D-400, Massachusetts's Form 1, Minnesota's Form M1 and Delaware's Form PIT-RES too, without filling in the North Carolina, Massachusetts and Minnesota Departments of Revenue's forms or those of the Delaware Division of Revenue (North Carolina's Form D-400, Massachusetts's Form 1, Minnesota's Form M1 and Delaware's Form PIT-RES, below).",
    );
    expect(page("tax-basics")).toContain("names each form that isn't out by agency (the IRS, California's Franchise Tax Board, New York's Department of Taxation and Finance, the Pennsylvania, Georgia, North Carolina, Massachusetts, Illinois, Colorado and South Carolina Departments of Revenue, the Ohio Department of Taxation and the Delaware Division of Revenue)");
    expect(page("tax-basics")).toContain("Finish names Form PIT-RES and Schedules PIT-RSA and PIT-RSS, the fill-in versions you type into, as not out yet, by the Delaware Division of Revenue.");
  });

  it("say what Delaware's 2026 return covers, what it doesn't prepare yet and what Taxi's own rules divide between spouses, in the app and in the public docs (SUG-12300)", async () => {
    const said = [
      /A full-year Delaware resident files Form PIT-RES with the Delaware Division of Revenue by April 30 of the next year \(Form PIT-EXT gives until October 15 to file, but not to pay\)/,
      /more than \$9,378 for a single person \(the Division's instructions give a table by age and blindness instead, from \$9,400 under 60\) or, for a married couple, more than \$15,449 together/,
      /a pension exclusion \(under 60, up to \$2,000 of pensions, or up to \$12,500 of a U\.S\. military pension; from 60, up to \$12,500 of pensions and other retirement income: interest, dividends, capital gains and IRA distributions\), all of your taxable social security/,
      /DE529 education savings plan \(up to \$1,000, \$2,000 filing jointly, when federal AGI is under \$100,000, \$200,000 jointly\) and to a Delaware ABLE account \(up to \$5,000, \$10,000 jointly\)/,
      /its standard deduction, \$3,250 \(\$6,500 filing jointly\) with \$2,500 more for each box checked for 65 or older or blind, or its own itemized deductions \(Schedule PIT-RSA: federal Schedule A's, without Delaware income tax\), which you may take whatever your federal return does/,
      /The tax is nothing on the first \$2,000 of taxable income, then rises from 2\.2% to 6\.6% on the amount over \$60,000; under \$60,000 it comes from the Division's 2026 tax table/,
      /\$110 for each personal exemption \(you, your spouse and each dependent\) and \$110 more for each of you 60 or older; the child care credit, half the federal one; \$1,000 for an active volunteer firefighter/,
      /the earned income tax credit, 4\.5% of the federal one and refundable, or 20% of it and not refundable, whichever leaves you better off/,
      /The City of Wilmington taxes the wages and earnings of people who live or work there \(its earned income tax, the City Wage Tax\)/,
      // What Taxi does: the better of the two returns of a joint federal couple, and its own rules where Delaware's leave a split to them.
      /A couple filing a joint federal return gets whichever of a joint Delaware return and a combined separate one, both columns on the standard deduction, leaves them better off, and the joint return when the two are the same/,
      /Taxi divides it by its own rules, not Delaware's, and says so/,
      // What it doesn't prepare yet in this first build, and what it never does.
      /For now, Taxi doesn't prepare a Delaware return when someone 60 or older has a pension or other income Delaware's pension exclusion counts at that age \(interest, dividends, capital gains or IRA distributions\): a 2026 law asks 3 years of Delaware domicile for that exclusion, and Taxi doesn't ask it yet/,
      /Nor does it yet when the \$2,000 exclusion for someone totally and permanently disabled could apply to someone under 60, or with the volunteer firefighter credit, which it refuses with the other credits it doesn't work out/,
      /It doesn't prepare a part-year or nonresident return \(Form PIT-NON\), the credit for tax paid to another state, the credits of Form PIT-CRS/,
      /Nor does it prepare the City of Wilmington's earned income tax, a separate return to the City/,
      /type them into the Division's own fill-in forms from revenue\.delaware\.gov/,
      /Its 2026 forms aren't out yet: Finish names Form PIT-RES and Schedules PIT-RSA and PIT-RSS, the fill-in versions you type into, as not out yet, by the Delaware Division of Revenue/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Delaware's Form PIT-RES (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    // Taxi doesn't say it works out what this first build refuses.
    expect(section).not.toMatch(/works out[^.]*(volunteer firefighter|pension exclusion from 60)/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const start = markdown.indexOf("- **Delaware's Form PIT-RES (2026).**");
    expect(start).toBeGreaterThan(0);
    const delaware = markdown.slice(start, markdown.indexOf("\n- **", start + 1)).replace(/\s+/g, " ");
    for (const each of said) expect(delaware).toMatch(each);
    // The public overview and how it works say the same of it.
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For 2026, Taxi prepares Delaware's return \(Form PIT-RES, with Schedule PIT-RSA when you itemize and Schedule PIT-RSS\) for a full-year Delaware resident/);
    expect(overview).toMatch(/Taxi works out the \$110 personal credits, the child care credit \(half the federal one\) and the earned income tax credit \(4\.5% refundable or 20%\), but not a part-year or nonresident return, the credit for tax paid to another state, the volunteer firefighter credit, the credits of Form PIT-CRS, or the City of Wilmington's earned income tax/);
    expect(overview).toMatch(/For now it doesn't prepare a Delaware return for someone 60 or older with a pension or other income Delaware's pension exclusion counts at that age/);
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toContain("Massachusetts's Form 1, Delaware's Form PIT-RES with Schedules PIT-RSA and PIT-RSS, Illinois's Form IL-1040");
    expect(howItWorks).toMatch(/A 2026 Delaware return is never printed on the Delaware Division of Revenue's forms/);
  });

  // The list to type into a state agency's own fill-in forms (SUG-10860): Taxi prepares North Carolina's, Massachusetts's,
  // Minnesota's and Delaware's 2026 returns (rules/us/2026/states/nc/, ma/, mn/, de/), so the Docs say it lists the four's
  // entries, once their forms are out (Minnesota's are): never that it will prepare a return it already prepares.
  it("say Taxi lists North Carolina's, Massachusetts's, Minnesota's and Delaware's 2026 entries, in the app and in the public docs", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("For North Carolina's, Massachusetts's, Minnesota's and Delaware's 2026 returns, Taxi does what it does for the TP-1");
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["overview", "how-it-works"]) expect(page(name), name).toContain("Taxi does the same for North Carolina's, Massachusetts's, Minnesota's and Delaware's 2026 returns");
    expect(page("how-it-works")).toContain("North Carolina's, Massachusetts's and Delaware's 2026 forms aren't out yet: until they are, Finish and the worksheet name them as not out, and the download has no list for them. Minnesota's are out");
    // The section names the listed states from their docs files, and their agencies by no noun of their own.
    expect(page("how-it-works")).toContain("## North Carolina's, Massachusetts's, Minnesota's and Delaware's forms: a list to type in");
    expect(page("how-it-works")).toContain("Taxi does the same for North Carolina's, Massachusetts's, Minnesota's and Delaware's 2026 returns. Their agencies each have rules for tax software that may reach Taxi");
    for (const words of [text, page("overview"), page("how-it-works")]) expect(words).not.toMatch(/will for Minnesota's|when it prepares (it|them)/);
  });

  // A married head of household and a spouse filing separately, both North Carolina returns here (tax check SUG-11041).
  const NC_HEAD_PAIR =
    "Filing separately from a spouse who files as head of household, you have no North Carolina standard deduction once they itemize, federally or in North Carolina. When both your North Carolina returns are in Taxi and one or both of you file as head of household, a return that itemizes isn't worked out if you both paid mortgage interest or real estate taxes, more than $20,000 together: whether you share the limit isn't settled.";

  it("say in US tax basics and the public tax basics what North Carolina's return does with a married head of household and a spouse filing separately", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1 });
    expect((screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ")).toContain(NC_HEAD_PAIR);
    expect(readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ")).toContain(NC_HEAD_PAIR);
  });

  it("say in Arizona's section, in the app and in the public docs, that the Arizona Department of Revenue hasn't confirmed whether a return printed this way needs its approval (SUG-6859)", async () => {
    const caution = "The Arizona Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.";
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "Arizona's Form 140 (2026)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(count(section, caution)).toBe(1);
    expect(section).toContain("Taxi's reading of the new Arizona law");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8");
    const arizona = markdown.slice(markdown.indexOf("## Arizona's Form 140 (2026)"), markdown.indexOf("\n## ", markdown.indexOf("## Arizona's Form 140 (2026)") + 1)).replace(/\s+/g, " ");
    expect(count(arizona, caution)).toBe(1);
    expect(arizona).toContain("being someone who could be claimed, without being claimed, doesn't rule out either by itself");
  });

  it("say the PDF asks to be printed at actual size, in the app and in the public docs (SUG-10776)", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1, name: "Getting started" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("The PDF asks to be printed at actual size, not shrunk to fit the paper, so each box stays where the agency drew it: keep that setting when you print.");
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("The PDF asks to be printed at actual size (its print scaling is set to none), not shrunk to fit the paper, so each box stays where the agency drew it: keep that setting when you print.");
  });

  // Text prints as typed, and what Taxi can't print is said (SUG-11124), in the app and in the public docs.
  it("say which characters the PDF prints, and what it does with the others", async () => {
    const PRINTS =
      "Text prints as you typed it: in Helvetica, and the letters Helvetica lacks (Polish, Czech or Vietnamese letters, Greek, Cyrillic) in Noto Sans, a font Taxi includes. Taxi can't print other scripts, such as Chinese, Japanese or Korean writing, Arabic, Hebrew, Armenian, Georgian, Thai or the scripts of India, or emoji: a box on a form with such a character is left blank and listed under";
    const SHOWN = "and the worksheet and the list for Revenu Québec's forms show each such character as ◌, and say so under their title.";
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1, name: "Getting started" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain(`${PRINTS} Still to do by hand, ${SHOWN}`);
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain(`${PRINTS} "Still to do by hand", ${SHOWN}`);
  });

  // A state return its filing requirement doesn't ask for is still filed, and its tax paid, when it shows tax due (SUG-11124).
  it("say a state return that isn't required is filed to pay the tax it shows due, as well as to get back tax withheld", async () => {
    const SAID = "Finish says so when it doesn't: you file it to get back tax withheld, or, when it shows tax due, to pay that tax, which you owe all the same.";
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1 });
    expect((screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ")).toContain(SAID);
    expect(readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ")).toContain(SAID);
  });

  it("say in the public overview that Taxi prepares New Jersey's, Arizona's and Wisconsin's 2026 returns, before the states it prepares only the federal return for", () => {
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/For 2026, it also prepares Virginia's return \(Form 760, printed on Virginia's own 2026 forms\), Ohio's \(Form IT 1040\), Pennsylvania's \(PA-40\), New Jersey's \(Form NJ-1040, printed on the Division of Taxation's own 2026 forms\), Arizona's \(Form 140, printed on the Arizona Department of Revenue's own 2026 forms\) and Wisconsin's \(Form 1, printed on the Wisconsin Department of Revenue's own 2026 forms\) for their full-year residents\. For another state, Taxi prepares the federal return only/);
  });

  it("give the glossary's yearly US amounts for each year Returns offers, not 2025's alone", async () => {
    await renderApp("/docs/glossary");
    await screen.findByRole("heading", { level: 1, name: "Glossary" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("workers with earned income under $32,901 for 2025 and $34,051 for 2026 (form FTB 3514)");
    expect(text).toContain("for each person ($153 for 2025, $158 for 2026), blind or senior person (as much again) and dependent ($475 for 2025, $491 for 2026, with their number on the return)");
    expect(text).toContain("up to $130,000 of wages earned abroad for 2025 ($132,900 for 2026) left out of US income");
  });

  it("say Taxi doesn't fill in Revenu Québec's forms: a list to copy by hand onto Revenu Québec's own TP-1, or software it has authorized", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1, name: "Getting started" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("Taxi doesn't fill in Revenu Québec's forms: for a TP-1 you get a list of what to write on each line of Revenu Québec's own TP-1 and schedules, to copy onto them by hand, or you file with software Revenu Québec has authorized.");
    expect(text).toContain("the download lists what to write on each line and box of the TP-1 and its schedules, in English or French, for you to copy by hand onto Revenu Québec's own forms");
    expect(text).not.toMatch(/prints it on Revenu Québec's forms|and Revenu Québec's for a TP-1/);
    await renderApp("/docs/tax-basics");
    const basics = ((await screen.findByRole("heading", { level: 2, name: "2026 Canadian returns" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(basics).toContain("Taxi adds each of the CRA's forms once it is out, and for Revenu Québec's, which it doesn't fill in, the list of what to copy onto them by hand");
    expect(basics).not.toMatch(/Taxi adds each form once it is out/);
  });

  it("say on Canadian tax basics what changes in Quebec for 2026, and what a 2026 return does in Taxi", async () => {
    await renderApp("/docs/tax-basics");
    const section = (await screen.findByRole("heading", { level: 2, name: "2026 Canadian returns" })).closest("section")!;
    const text = section.textContent ?? "";
    expect(text).toMatch(/\(line 414\) is abolished from 2026/);
    expect(text).toMatch(/a child who was under 14 at any time in the year, no longer under 16/);
    expect(text).toMatch(/leave out the RL-24 of a child who was 14 or older all of 2026/);
    expect(text).toMatch(/Home-support services for seniors \(Schedule J\):\s*the credit is 40% of the eligible expenses/);
    expect(text).toMatch(/the download is the worksheet alone until they are/);
    expect(text).toMatch(/Two measures Quebec announced for 2026 aren't worked out yet, so the TP-1 says so and can't be finished: net business income from farming, fishing, forestry and logging, a sawmill \(other than a shingle or shake mill\) or a pulp mill, which Quebec announced it will leave out/);
    expect(text).toMatch(/for a business, a profession or commission sales \(Form T2125\), the self-employment card on Income asks whether any of its income is from those activities, each spouse for their own business/);
    expect(text).toMatch(/the transfer duties on a first home \(with Quebec's first-time home buyers' credit\), when you or your spouse claim the federal home buyers' amount/);
  });

  it("tell someone who printed a 2025 US return with a dependant who died to check their months, and name the other relatives", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = screen.getByRole("article").textContent;
    expect(text).toMatch(/a dependant who lived with you half the year or less, an aunt, uncle, cousin, in-law or other relative, or an unrelated dependant/);
    expect(text).toMatch(/if a dependant died in 2025, check their months, counting only the part of 2025 they were alive \(12 if your home was theirs all of that time, 7 if it was theirs more than half of that time/);
    expect(text).toMatch(/A grandparent or stepparent who lived with you until they died makes you head of household only when their months say so/);
    expect(text).toMatch(/A grandparent or stepparent qualifies you only by living with you more than half the year, or, if they died during it, more than half of the part of it they were alive/);
    expect(text).toMatch(/proof that you or your spouse paid at least \$600 of the child's support/);
  });

  it("say where a 1099-INT's bond premium goes: taxable interest on Schedule B, a tax-exempt bond's on line 2a", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = screen.getByRole("article").textContent;
    expect(text).toMatch(/boxes 11 and 12 lower the taxable interest on Schedule B, and box 13, on a tax-exempt bond, the tax-exempt interest on Form 1040, line 2a/);
    expect(text).not.toMatch(/boxes 11 to 13\) lowers the interest on Schedule B/);
  });

  it("say on US tax basics not to lower a 1099-INT for the adjustments Taxi doesn't take yet (tax check SUG-10638 §2)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/Taxi doesn't take yet what Schedule B or Form 8815 subtracts from a 1099-INT: accrued interest you paid when you bought a bond, savings bond interest already reported in an earlier year, interest on a frozen deposit \(one you couldn't withdraw at the end of the year because the bank was, or might become, insolvent\), or the exclusion of savings bond interest used for higher education \(Form 8815\)\. Don't lower box 1 or 3 for them: with one of them, or to claim the exclusion, the return Taxi prepares isn't right for you yet\./);
  });

  it("say what else the US return can't take around earned income: Schedule 2, the credits it doesn't claim, code 3, an inmate's wages, the RRB forms (SUG-8975)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/Credits asks each of you whether you owe another tax listed on Schedule 2 /);
    expect(text).toMatch(/Finish and the worksheet of every US return name the credits it doesn't claim yet: .*the credit for prior year minimum tax \(Form 8801\), the adoption credit \(Form 8839\)/);
    expect(text).toMatch(/Code 3 is a disability pension: from a plan, until you reach the minimum retirement age your employer's plan sets, it is earned income on line 1h/);
    expect(text).toMatch(/Wages for work you did as an inmate in a penal institution go on Schedule 1, line 8u, instead of line 1a/);
    expect(text).toMatch(/A Form RRB-1099-R from the Railroad Retirement Board isn't a Form 1099-R/);
    expect(text).toMatch(/A Form RRB-1099 from the Railroad Retirement Board, for railroad retirement benefits that stand in for social security, isn't entered as a Form SSA-1099/);
  });

  it("say what a 2026 California return asks about Schedule CA's items Taxi doesn't work out, in the app and in the public docs (SUG-9214)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const section = (screen.getByRole("heading", { level: 2, name: "California's Form 540" }).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(section).toMatch(/Schedule CA also takes in items the federal return treats differently: itemized deductions California still allows/);
    expect(section).toMatch(/moving expenses for a new job \(form FTB 3913\) and alimony paid or received under an agreement made after 2018 and by the end of 2025/);
    expect(section).toMatch(/On a 2026 California return, Income and Deductions ask about these with a yes or no, each only where it can change the return, and the person preparing a joint return answers for both of you/);
    expect(section).toMatch(/A yes isn't worked out yet: the California return says so instead of giving a wrong amount, and doesn't print\. A 2025 return doesn't ask\./);
    // The words PR #161's tax check corrected (SUG-10915): the 50% test's territories, a declared disaster, treaty
    // income, an IRA basis California gives, and the two questions asked on every return.
    expect(section).toMatch(/a fund with at least half its assets in U\.S\., California or U\.S\. territory obligations/);
    expect(section).toMatch(/a casualty, theft or disaster loss of personal property, one in a declared disaster included/);
    expect(section).toMatch(/and income a tax treaty excludes from the federal return/);
    expect(section).toMatch(/an IRA's basis from contributions California didn't let you deduct \(some made before 1987, for example\)/);
    expect(section).toMatch(/Moving expenses or alimony, the wage, business and treaty items, and a different basis or carryover are asked on every California return\./);
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, "../../docs/public", name), "utf8").replace(/\s+/g, " ");
    expect(page("tax-basics.md")).toMatch(/A 2026 California return also asks with a yes or no about the Schedule CA \(540\) items Taxi doesn't work out, each only where it can change the return/);
    expect(page("tax-basics.md")).toMatch(/a fund with at least half its assets in U\.S\., California or U\.S\. territory obligations/);
    expect(page("tax-basics.md")).toMatch(/a personal casualty, theft or disaster loss, one in a declared disaster included/);
    expect(page("tax-basics.md")).toMatch(/or alimony paid or received under an agreement made after 2018 and by the end of 2025, on every return;/);
    expect(page("tax-basics.md")).toMatch(/or income a tax treaty excludes from the federal return\), on every return, and a California basis or carryover different from the federal one \([^)]*\), on every return\./);
    expect(page("overview.md")).toMatch(/A 2026 California return also asks with a yes or no about the Schedule CA \(540\) items Taxi doesn't work out/);
  });

  it("say what the US return can't take yet of a deduction, a credit or someone living abroad, in the app and in the public docs (SUG-9846)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/A qualified charitable distribution, paid by an IRA's trustee directly to a charity once its owner is 70½ or older, isn't taxable/);
    expect(text).toMatch(/whether someone else \(not a spouse you file jointly with\) was also liable for the loan and paid interest on it/);
    expect(text).toMatch(/whether the mortgages on a home add up to more than its fair market value, as Pub\. 936 then figures the deduction/);
    expect(text).toMatch(/A spouse who was a full-time student or couldn't care for themselves counts there as earning at least \$250 or \$500 a month \(Form 2441, line 19\)/);
    expect(text).toMatch(/a Canadian employer's wages for days you worked in the United States are U\.S\. income, which Form 1116 and Form 2555 count apart from your foreign wages/);
    expect(text).toMatch(/sales on a 1099-B aren't worked out yet for someone living outside the United States/);
    const publicDocs = ["overview.md", "tax-basics.md"].map((page) => readFileSync(resolve(import.meta.dirname, "../../docs/public", page), "utf8").replace(/\s+/g, " ")).join(" ");
    expect(publicDocs).toMatch(/a qualified charitable distribution from an IRA \(asked of someone 70½ or older with a taxed IRA distribution\)/);
    expect(publicDocs).toMatch(/a Canadian employer's wages for days you worked in the United States are U\.S\. income/);
    expect(publicDocs).toMatch(/whether the mortgages on a home add up to more than its fair market value \(Pub\. 936\)/);
  });

  it("say what the US return asks and names about a Roth conversion, a rollover into a plan, a required minimum distribution, a scholarship and a 529 rollover, in the app and in the public docs (SUG-8977)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/A conversion of an IRA to a Roth IRA doesn't show on the 1099-R either .* a Yes names Form 8606, Part II, on Finish/);
    expect(text).toMatch(/Money an IRA paid straight into an employer's plan \(code G on the IRA's 1099-R\) is a rollover .* Finish names it/);
    expect(text).toMatch(/a required minimum distribution from an IRA or a plan that you took short owes a tax on Form 5329, Part IX/);
    expect(text).toMatch(/where box 5 of a person's Forms 1098-T is more than box 1, Income asks whether some of it is taxable \(it paid for room, board or other costs, or the student wasn't working toward a degree\)/);
    expect(text).toMatch(/A qualified rollover from a 529 plan to a Roth IRA \(a direct transfer from a 529 account open more than 15 years into its beneficiary's own Roth IRA, of money other than the last 5 years' contributions and their earnings, up to \$35,000 in a lifetime\) counts toward the same yearly limit, .* but the income limit doesn't reduce it/);
    const publicDocs = ["overview.md", "tax-basics.md"].map((page) => readFileSync(resolve(import.meta.dirname, "../../docs/public", page), "utf8").replace(/\s+/g, " ")).join(" ");
    expect(publicDocs).toMatch(/a required minimum distribution taken short \(Form 5329, Part IX: asked of someone who reached 73 by the end of the year before/);
    expect(publicDocs).toMatch(/taxable scholarships or grants, which paid for room, board or other costs or went to someone not working toward a degree \(Schedule 1, line 8r: asked where box 5 of the Forms 1098-T is more than box 1\)/);
    expect(publicDocs).toMatch(/Taxi asks whether some of it is taxable \(it paid for room, board or other costs, or you weren't working toward a degree\)/);
    expect(publicDocs).toMatch(/A conversion of an IRA to a Roth IRA doesn't show on the 1099-R either \(code 2 or 7, as any distribution\): Taxi asks, and Finish names Form 8606, Part II/);
    expect(publicDocs).toMatch(/A qualified rollover from a 529 plan to a Roth IRA \(a direct transfer from a 529 account open more than 15 years into its beneficiary's own Roth IRA, of money other than the last 5 years' contributions and their earnings, up to \$35,000 in a lifetime\)/);
  });

  it("say what the US return of someone living in Canada can't do with Form 1116 and Form 2555, in the app and in the public docs (SUG-8971)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const publicDocs = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const words of [text, publicDocs]) {
      expect(words).toMatch(/With Form 1116, Credits asks each adult whether they have an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year/);
      expect(words).toMatch(/nor a net loss from U\.S\. sources, which line 16 allocates among the categories; the return says so/);
      expect(words).toMatch(/From 2026, the cash gifts you deduct without itemizing \(Form 1040, line 12f\) come off your U\.S\. income only: gifts larger than what is left of it after its share of the deductions make such a loss, even with no U\.S\. income at all/);
      expect(words).toMatch(/Finish names Form 1116's statements: the deductions on lines 3a and 3b, and how the Canadian amounts were converted into US dollars/);
      expect(words).toMatch(/the additional credit the treaty can give a U\.S\. citizen living in Canada for it \(the worksheet in Pub\. 514\) isn't worked out/);
      expect(words).toMatch(/only a U\.S\. citizen, or a resident alien who is a citizen or national of a treaty country, can use the bona fide residence test/);
      expect(words).toMatch(/someone with wages from work abroad who claimed it for an earlier year and doesn't claim it now is asked, and Finish names the statement that revokes it/);
    }
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year \(asked on Credits of each adult of a return with Form 1116\) and a net loss from U\.S\. sources with Form 1116/);
    expect(overview).toMatch(/With Form 1116, Finish names its statements to attach/);
    expect(overview).toMatch(/\(both on its line 16; from 2026, cash gifts deducted on Form 1040 line 12f make one when they are larger than what is left of the U\.S\. income\)/);
  });

  it("say where a payment made with an extension request goes, and that Credits asks it once for each return, in the app and in the public docs (SUG-8973)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const where = /What you paid with Form 4868 or Form 2350, or to get the automatic extension, is a payment like tax withheld: it goes on Schedule 3, line 10, and from line 15 to Form 1040, line 31, without any fee you were charged for paying/;
    const asked = /Credits asks what you paid with an extension request, beside estimated tax payments \(line 26\), once for each return: filing jointly, once for both of you, the total the two of you paid; filing separately, each return its own part/;
    expect(text).toMatch(where);
    expect(text).toMatch(asked);
    const publicDocs = ["overview.md", "tax-basics.md"].map((page) => readFileSync(resolve(import.meta.dirname, "../../docs/public", page), "utf8").replace(/\s+/g, " ")).join(" ");
    expect(publicDocs).toMatch(where);
    expect(publicDocs.replaceAll("**", "")).toMatch(asked);
    expect(publicDocs).toMatch(/what you paid with an extension request \(Form 4868 or Form 2350, or to get the automatic extension: Schedule 3, line 10, on Form 1040, line 31\), asked once for each return/);
    // The hint that works the year out filed the other way counts it once too.
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toContain("What you paid with an extension request counts once either way: filed jointly, what each of you entered for your separate returns, together; filed separately, the joint return's amount, on your return.");
  });

  it("say what the US return doesn't take of Schedule A and of car loan interest, and the VIN reminder, in the app and in the public docs (SUG-8981)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/Schedule A has other items too: general sales taxes instead of state and local income taxes, points not on a Form 1098, investment interest \(Form 4952\), gifts to charity carried over from an earlier year, a casualty or theft loss in a declared disaster \(Form 4684\), and other itemized deductions/);
    expect(text).toMatch(/A net qualified disaster loss can also be added to the standard deduction without itemizing \(Schedule A, line 16 for 2025, lines 17b and 17c for 2026\)/);
    expect(text).toMatch(/Answer Yes to itemizing for a net qualified disaster loss too, even if you take the standard deduction/);
    expect(text).toMatch(/with a gross vehicle weight rating under 14,000 pounds, assembled in the United States and bought mostly for personal use, is deducted on Schedule 1-A, Part IV/);
    expect(text).toMatch(/the interest on the part of the loan for liability insurance, a trailer or what was still owed on a car traded in \(negative equity\)/);
    expect(text).toMatch(/whether they also paid interest on a loan for another car that qualifies, while its interest could raise the deduction \(under \$10,000 of interest, and an income the phase-out leaves some at\): Taxi doesn't fill in a second car's row yet/);
    expect(text).toMatch(/remind you to write each car's VIN on Schedule 1-A \(line 22 for 2025, line 28 for 2026\)/);
    const publicDocs = ["overview.md", "tax-basics.md"].map((page) => readFileSync(resolve(import.meta.dirname, "../../docs/public", page), "utf8").replace(/\s+/g, " ")).join(" ");
    expect(publicDocs).toMatch(/Taxi doesn't take Schedule A's other items: general sales taxes instead of state and local income taxes/);
    expect(publicDocs).toMatch(/lines 17b and 17c for 2026\)\. In Taxi, the itemized deductions card on Deductions asks whether you have one of them/);
    expect(publicDocs).toMatch(/with itemized deductions, whether you have a Schedule A item Taxi doesn't take/);
    expect(publicDocs).toMatch(/and with car loan interest that another car's could raise, whether you also paid interest on a loan for another car that qualifies/);
    expect(publicDocs).toMatch(/Finish and the worksheet remind you to write each car's VIN on Schedule 1-A \(line 22 for 2025, line 28 for 2026\)/);
  });

  it("say on Personal info how to count the months of someone who died in the tax year", async () => {
    await renderApp("/docs/profile");
    await screen.findByRole("heading", { level: 2, name: "About you and your dependants (a US year)" });
    expect(screen.getByRole("article").textContent).toMatch(
      /For someone who died in the tax year, count only the part of the year they were alive: 12 if your home was theirs all of that time, 7 if more than half of it, and otherwise the months they lived with you, or 0 for a child also born that year/,
    );
  });

  it("answers an unknown topic with page not found", async () => {
    await renderApp("/docs/nothing-here");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });
});

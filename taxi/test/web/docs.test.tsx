import "./setup.ts";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DOC_TOPICS } from "../../src/app/pages/docs/topics.ts";
import { fileRoutes, routes } from "../../src/app/shared/routes.ts";
import { OTHER, OWNER, VIEWER } from "../support/server.ts";
import { CAUTIONS, cautionOf } from "../support/state-caution.ts";
import { docsList, docsPlaced, joined, STATES } from "../support/state-fixtures.ts";
import { listedOf } from "../support/state-list.ts";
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
    expect(section).toMatch(/on FTB 3514, line 1b, and lines 18a to 18e with business income/);
    // Line 1a from the answers: the federal EIC question's Yes, or California's own question (SUG-11448).
    expect(section).toMatch(
      /FTB 3514's line 1a, whether the IRS has disallowed your federal earned income credit before, comes from your answers, and the worksheet says which box to check: Yes when you, or your spouse on a joint return, answered Yes to the federal question about the earned income credit \(Form 8862's\)\. Otherwise, as that question leaves out a math or clerical error and years before 1997, and isn't asked without the federal credit, Taxi asks California's own question of you, and of your spouse on a joint return unless your answer is Yes/,
    );
    expect(section).toMatch(/on FTB 3506, line 2's five columns for each qualifying person \(their name, number, date of birth, your custody and the care's cost\)/);
  });

  it("say in the public tax basics that a 2026 California return leaves FTB 3514's line 1b to write by hand, and line 1a comes from the answers", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).not.toContain("on FTB 3514, lines 1a and 1b");
    expect(page).toContain("on FTB 3514, line 1b, and lines 18a to 18e with business income");
    expect(page).toContain(
      "FTB 3514's line 1a, whether the IRS has disallowed your federal earned income credit before, comes from your answers, and the worksheet says which box to check: Yes when you, or your spouse on a joint return, answered Yes to the federal question about the earned income credit (Form 8862's).",
    );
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

  it("say British Columbia and Manitoba ask for line (2), a spouse in another province takes only none, and where the student resided is asked", async () => {
    await renderApp("/docs/tax-basics");
    await screen.findByRole("heading", { level: 1, name: "Canadian tax basics" });
    const section = screen.getByRole("heading", { level: 2, name: "Tuition and transferring it" }).closest("section")!.textContent!.replace(/\s+/g, " ");
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    // SUG-11756: BC and MB ask line (2) as the seven others do (Manitoba only with a federal amount), the federal amount is
    // federal Schedule 11 line 24, a spouse who lived in another province or territory takes only none, and line 58600
    // asks where the student resided on December 31.
    for (const text of [section, markdown]) {
      expect(text).toMatch(/Nova Scotia, Prince Edward Island, British Columbia and Manitoba,/);
      expect(text).toMatch(/line 24 of (your|the) federal Schedule 11/);
      expect(text).toMatch(/In Manitoba it is asked only (when you transfer a federal amount|with a federal amount transferred)/);
      expect(text).toMatch(/only none is (handled there|taken)/);
      expect(text).toMatch(/resided in (your|the person's) province or territory on December 31/);
      expect(text).toMatch(/a student away at school usually still resides/);
      expect(text).not.toMatch(/transfers all the schedule allows|all the schedule allows is transferred/);
    }
  });

  it("tell someone who printed a 2025 Canadian return with tuition, Nunavut's supplement or an eligible dependant what Taxi used to do, and how to correct one filed", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    const lead = "**A 2025 Canadian return with tuition, Nunavut's supplement for single parents or the amount for an eligible dependant, printed earlier.**";
    const end = "Taxi doesn't prepare these.";
    // In the Canadian part of the page, as the US notices are in the US part.
    expect(page.indexOf(lead)).toBeGreaterThan(page.indexOf("## Who it is for"));
    expect(page.indexOf(end, page.indexOf(lead))).toBeLessThan(page.indexOf("## United States"));
    const notice = page.slice(page.indexOf(lead), page.indexOf(end, page.indexOf(lead)) + end.length).replace(/\*\*/g, "");
    // Incident SUG-11373's fixes changed what a printed 2025 Canadian return says: line 58600 and the S11 transfer to a
    // spouse (#184, #205 and SUG-11756), Yukon's S11 (#184), NU479's supplement (#192) and line 30400 (#196).
    const items = {
      "Tuition from a child or grandchild (line 58600 of Form 428):": [
        /outside Manitoba, Taxi gave the provincial or territorial amount only with a federal amount/,
        /Manitoba's line 58600 with no federal amount too, which Manitoba's Income Tax Act doesn't allow/,
        /refuses the amount of a student who resided in a province or territory other than yours/,
      ],
      "Tuition transferred to a spouse or common-law partner (line 59200 of the provincial or territorial Schedule (S11)):": [
        /in Nunavut, the Northwest Territories, Yukon, New Brunswick, Newfoundland and Labrador, Nova Scotia and Prince Edward Island, Taxi transferred the student's federal amount/,
        /more than the student can transfer federally \(line 24 of the federal Schedule 11, at most its line 23\)/,
        /In British Columbia and Manitoba, it transferred all the schedule allows whenever tuition was transferred federally/,
        /in British Columbia, it transferred nothing without a federal tuition amount/,
        /other than the student's on December 31, it could transfer an amount: only none is taken now/,
      ],
      "Yukon tuition with the Canada training credit (line 45350):": [/started from the fees after the credit, not before it/],
      "Nunavut's supplement for single parents (Form NU479, lines 9 to 13):": [/Taxi tested it on December 31/, /adjusted net income was over \$60,000 could get too little or too much/],
      "The amount for an eligible dependant (federal line 30400, and each province's and territory's line 58160):": [
        /Taxi tested it on December 31/,
        /in the year a child turns 18, in the year of a marriage or a separation, and for a parent or grandparent/,
        /a dependant you have to pay support for, a child who lived with their other parent, or a dependant someone else claims/,
      ],
    };
    const closing = "If you printed a 2025 Canadian return before this changed";
    const starts = [...Object.keys(items).map((label) => notice.indexOf(label)), notice.indexOf(closing)];
    expect(starts.every((start, at) => start >= 0 && (at === 0 || start > starts[at - 1]!))).toBe(true);
    for (const [at, [label, said]] of Object.entries(items).entries()) {
      const item = notice.slice(starts[at], starts[at + 1]);
      for (const each of said) expect(item, label).toMatch(each);
    }
    expect(notice.slice(starts.at(-1))).toMatch(/one of these applies to you, answer the new questions and print it again/);
    expect(notice.slice(starts.at(-1))).toMatch(
      /A return already filed is corrected with the CRA: Change my return in your CRA account, ReFILE in certified tax software if you filed it with certified tax software, or Form T1-ADJ by mail/,
    );
    // As the US notices, it names no release, pull request or date.
    expect(notice).not.toMatch(/\bv\d+\.\d+|#\d+|\b20\d\d-\d\d|\b(January|February|March|April|May|June|July|August|September|October|November) \d/);
  });

  it("say Taxi prepares 2026 returns for Canada and the United States, whose forms aren't out yet", async () => {
    await renderApp("/docs/getting-started");
    const paragraph = (await screen.findAllByText(/^Tax years:/, { selector: "b" }))[0]!.closest("p")!;
    const years = paragraph.textContent ?? "";
    expect(years).toMatch(/Taxi prepares 2025 and 2026 returns, for Canada and for the United States/);
    // Each state's item in each list is in its fixture (test/support/states/<code>.ts), in the order its docs file asks.
    expect(years.replace(/\s+/g, " ")).toContain(
      `For 2026, that is the T1 with every province's and territory's forms, and Revenu Québec's TP-1 for a Quebec resident; and the federal return (Form 1040), with ${docsList("returnForm")} for their residents, worked out with the 2026 rules`,
    );
    expect(years.replace(/\s+/g, " ")).toContain(
      `nor are California's 2026 forms, all of New York's, and the IRS's Schedule A, Form 8995 and Schedule 3-A, and of the states' 2026 forms Taxi prints only ${docsList("app.getting-started.printedForms")} yet. A 2026 US return prints on the IRS's 2026 forms that are out (Form 1040 and the schedules and forms it uses but those three), with ${docsList("printedDownload")}: Finish names the others the return needs as not out yet`,
    );
    expect(years.replace(/\s+/g, " ")).toMatch(/A 2026 Canadian return is worked out with its year's rules, but Finish names its forms as not out yet, and the download is the worksheet alone until they are/);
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
    expect(text.replace(/\s+/g, " ")).toContain(`Returns offers 2026 for the United States: the federal return, with ${docsList("returnForm")} for their residents, worked out with the 2026 rules and these changes`);
    expect(text.replace(/\s+/g, " ")).toContain(
      `Taxi prints a 2026 return on the IRS's 2026 forms that are out: Form 1040 and Schedules 1, 1-A, 2, 3, C, D, SE, EIC and 8812, and Forms 1116, 2441, 6251, 2555, 8863, 8889, 8959 and 8960. Schedule A, Form 8995 and Schedule 3-A aren't out yet, nor are all of these states' 2026 forms, of which Taxi prints ${docsList("printed")}: when your return needs one that isn't out`,
    );
    expect(text.replace(/\s+/g, " ")).toContain(
      `Finish says the return isn't ready to file and names each form that isn't out by agency (the IRS, ${docsList("app.us-tax-basics.notOutAgencies", "run")} the ${docsList("notOutDepartmentOfRevenue")} Departments of Revenue), with the forms new in 2026 your return needs: Schedule 3-A when it claims the earned income credit, the additional child tax credit or the refundable American opportunity credit (Form 1040, line 27a, 28 or 29). Until they are, the download holds the IRS's forms that are out, filled in, and the worksheet, with ${docsList("printedDownload")}. Taxi adds each form once it is out`,
    );
    expect(text.replace(/\s+/g, " ")).toMatch(/Taxi ticks Yes for each of you who has a social security number valid for employment, and leaves both boxes for you to tick otherwise/);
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

  it("say a sibling's grandchild who is your qualifying child needs no year with you, in the app and in the public docs (SUG-9810)", async () => {
    // A descendant of a brother or sister can be a qualifying child (IRC 152(c)(2)(B)): only as a qualifying relative must
    // they live with you all year (us-2026/hoh-sibling-grandchild), so neither page says such a return claimed too much.
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ").replace(/\*\*/g, "");
    expect(overview).toContain("an aunt's or uncle's husband or wife, a sibling's grandchild who isn't your qualifying child, a step-grandparent or a foster parent is a dependent only after living with you all year");
    expect(overview).not.toMatch(/or a sibling's grandchild is a dependent only after living with you all year/);
    // Head of household was given through such a relative who lived with you 7 months or more, all year included.
    const earlier = /it counted a cousin, a great-aunt or great-uncle, an aunt's or uncle's husband or wife, a sibling's grandchild, a stepsibling's child or grandchild, or another such relative who didn't live with you all year and wasn't your qualifying child as your dependent, and made you head of household through any of them who wasn't your qualifying child, even one who lived with you all year\./;
    expect(overview).toMatch(earlier);
    const relative = /a grandchild of your brother or sister, a child or grandchild of a stepbrother or stepsister, a step-grandparent \(a parent of your stepparent, or a stepparent of your parent\) or a foster parent is your qualifying relative only if they lived with you all year as a member of your household, and as your qualifying relative never makes you head of household/;
    expect(readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ")).toMatch(relative);
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1 });
    const page = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(page).toMatch(earlier);
    expect(page).toMatch(relative);
  });

  it("say a step-grandparent or a foster parent isn't a relative who doesn't have to live with you, and what to do with a return printed before, in the app and in the public docs (SUG-13926)", async () => {
    // 26 USC §152(d)(2)(C), (D); Pub. 501, p. 19, "but not foster parent" (figures SUG-13924 §1).
    const flat = (text: string) => text.replace(/\s+/g, " ").replace(/\*\*/g, "");
    const listed = "your father or mother, a grandparent or other ancestor (by birth or adoption), your stepfather or stepmother,";
    const earlier = /Taxi used to count a step-grandparent or a foster parent, answered as a parent, grandparent or stepparent, as a relative who doesn't have to live with you: .*answer the new question on their card where Personal info asks it \(how they are related to you\) and print it again/;
    // Reg. §1.2-2(b)(4): a grandparent or stepparent who legally adopted you is your father or mother for Test 1.
    const adopted = "A grandparent or stepparent who didn't legally adopt you qualifies you only by living with you more than half the year";
    const publicPage = (name: string) => flat(readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8"));
    expect(publicPage("tax-basics")).toContain(listed);
    expect(publicPage("tax-basics")).toContain(adopted);
    expect(publicPage("overview")).toMatch(earlier);
    expect(publicPage("profile")).toContain("for a parent, grandparent or stepparent, another relative or a descendant, how they are related, where it decides");
    expect(publicPage("profile")).not.toContain("whether they are your father or mother");
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1 });
    const page = flat(screen.getByRole("article").textContent ?? "");
    expect(page).toContain(listed);
    expect(page).toContain(adopted);
    expect(page).toMatch(earlier);
    expect(page).toContain("Personal info asks how a parent, grandparent or stepparent is related to you, where it decides");
  });

  it("say a number issued after the due date loses those credits only when it wasn't an ITIN or ATIN applied for by then, in the app and in the public docs (SUG-9810)", async () => {
    // An ITIN or ATIN applied for by the due date counts once issued (Instructions for Form 1040, p. 22), so the sentence
    // on a number issued later names the numbers that don't, as the "Issued after the return's due date" answer does.
    const later = /A social security number issued later, or an ITIN or ATIN issued later and not applied for by then, still goes on the return, and still counts for head of household, a qualifying surviving spouse and the credit for child care, but not for those credits, even on an amended return\./;
    expect(readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ")).toMatch(later);
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1 });
    const page = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(page).toMatch(later);
    // New York's care credit refuses a qualifying person's number issued late, as it may be an ATIN, in 2025 and 2026.
    expect(page).toMatch(/Taxi doesn't work New York's credit out for a qualifying person with an ATIN, which Form IT-216 doesn't name, or with a number issued after the due date, which may be one\./);
    const ny2026 = /and isn't worked out for someone with an ATIN, or with a number issued after the due date, which may be one\./;
    expect(page).toMatch(ny2026);
    expect(readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ")).toMatch(ny2026);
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

  it("say when Taxi names Form 8862 or refuses a ban, and what Form 2441 asks that it doesn't work out, in the app and in the public docs (SUG-8979)", async () => {
    await renderApp("/docs/us-tax-basics");
    const section = (title: string) => (screen.getByRole("heading", { level: 2, name: title }).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    const f8862 = ((await screen.findByRole("heading", { level: 2, name: "A credit the IRS disallowed before (Form 8862)" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    expect(f8862).toContain("Each covers only the credit that was disallowed, so Taxi asks, for each of the three the return claims and no other,");
    expect(f8862).toContain("a notice of deficiency whose 90 days aren't over yet doesn't count. The lifetime learning credit asks nothing.");
    expect(f8862).toContain("Taxi doesn't prepare a return that claims a credit during a ban, and says so, naming the credit and whose ban it is.");
    expect(f8862).toContain("a child without a valid social security number on Schedule EIC is still a qualifying child, so this isn't offered then");
    expect(f8862).toContain("Part II for the earned income credit, III for the child tax credits, IV for the American opportunity credit");
    expect(f8862).toContain("After that decision you filed Form 8862 (or other documents), the IRS then allowed the credit, and it hasn't been reduced or disallowed again since");
    const care = section("Child and dependent care (Form 2441)");
    expect(care).toContain("Care given the year before and paid for in the year (line 9b) is asked whenever the return has a dependant or a W-2 has box 10");
    expect(care).toContain("A plan whose yearly maximum is less than your box 10 and the grace period's benefits together makes line 21 that maximum");
    expect(care).toContain("as a sole proprietor or a partner (lines 12, 22 and 24)");
    // The public docs say the same: the tax basics' Form 8862, and the overview's care and Credits questions.
    const basics = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(basics).toContain("**A credit the IRS disallowed before (Form 8862).**");
    expect(basics).toContain("unless the IRS allowed the credit again after you filed Form 8862 (or other documents) and it hasn't been reduced or disallowed again since");
    expect(basics).toContain("a ban is refused, naming the credit and whose ban it is; the exceptions name nothing; otherwise Finish names one Form 8862 with Part I and each credit's part");
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain("Care given the year before and paid for in the year (line 9b) is asked whenever the return has a dependant or a W-2 has box 10");
    expect(overview).toContain("Credits also asks, for each of the earned income credit, the child tax credits (with the credit for other dependents) and the American opportunity credit the return claims,");
    expect(overview).toContain("unless the IRS allowed the credit again after Form 8862 (or other documents) and it hasn't been reduced or disallowed again since");
    for (const text of [f8862, basics, overview]) expect(text).not.toMatch(/allowed for a later year after Form 8862|documents the IRS asked for/);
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

  it("say in the public docs when a 2026 US return prints Form 6251: as the IRS asks, item 4 of Who Must File included", () => {
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toContain(
      "Form 6251 prints when there is an AMT to pay; for 2026, as the Instructions for Form 6251 ask (Who Must File), when its line 7 is more than line 10, even with no AMT to pay, or when lines 2c through 3 add up to less than zero and line 7 would be more than line 10 without them.",
    );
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
    // The API's docs and catalog say what the download of a Virginia, New Jersey, Arizona, Iowa or Nebraska return holds, and that each
    // state's site can be why it's refused.
    const api = readFileSync(resolve(import.meta.dirname, "../../docs/public/api.md"), "utf8").replace(/\s+/g, " ");
    expect(api).toMatch(/a 2026 Canadian return is the worksheet alone, and a 2026 US return holds the IRS's 2026 forms that are out \(all but Schedule A, Form 8995 and Schedule 3-A\), with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out \(all but Form IT-201\) for a New York return, Arizona's for an Arizona return, Kansas's for a Kansas return, Wisconsin's for a Wisconsin return, Indiana's for an Indiana return, Iowa's for an Iowa return, Nebraska's for a Nebraska return and Oklahoma's for an Oklahoma return, as Taxi prints on no other 2026 form yet/);
    for (const text of [api, fileRoutes.returnForms.summary]) expect(text).toMatch(/with 503 when canada\.ca, irs\.gov, ftb\.ca\.gov, tax\.ny\.gov, tax\.virginia\.gov, nj\.gov, azdor\.gov, ksrevenue\.gov, revenue\.wi\.gov, forms\.in\.gov, revenue\.iowa\.gov, revenue\.nebraska\.gov or oklahoma\.gov doesn't answer or its form changed/);
    expect(api).toMatch(/\(503, when canada\.ca, irs\.gov, ftb\.ca\.gov, tax\.ny\.gov, tax\.virginia\.gov, nj\.gov, azdor\.gov, ksrevenue\.gov, revenue\.wi\.gov, forms\.in\.gov, revenue\.iowa\.gov, revenue\.nebraska\.gov or oklahoma\.gov doesn't answer/);
    expect(fileRoutes.returnForms.summary).toMatch(/for a resident of New York Form IT-201, for a resident of Virginia Form 760, for a resident of New Jersey Form NJ-1040, for a resident of Arizona Form 140, for a resident of Kansas Form K-40, for a resident of Wisconsin Form 1, for a resident of Indiana Form IT-40 \(from 2026\), for a resident of Iowa Form IA 1040 \(from 2026\), for a resident of Nebraska Form 1040N \(from 2026\) and for a resident of Oklahoma Form 511 \(from 2026\), with their schedules/);
    // Indiana's Lake County choice is the app's, like the other best decisions: saving it is refused.
    expect(api).toMatch(/`inLakeCredit`, from 2026: whether an Indiana return claims the Lake County residential income tax credit or the property tax deduction it rules out; and `mn529Credit`, on a Minnesota return whether to claim the 529 credit or the subtraction, made for each return on its own\) can't be answered: 400/);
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

  it("tell a box AI couldn't read from one marked with its amount, and say which files the check against a PDF's text leaves out, in the app and in the public docs (SUG-13549)", async () => {
    await renderApp("/docs/getting-started");
    const confirm = ((await screen.findAllByText(/^Confirm\.$/, { selector: "b" }))[0]!.closest("li")!.textContent ?? "").replace(/\s+/g, " ");
    expect(confirm).toMatch(/A box AI couldn't read at all shows with no amount, as couldn't be read: enter it with Edit \(0 if it is blank on the paper slip\) before the slip can be confirmed/);
    expect(confirm).toMatch(/A box marked \(check\) with its amount is one AI wasn't sure of, or one whose amount isn't in the file's own text: compare it with the document and change it if it differs; the slip can be confirmed as it stands/);
    expect(confirm).toMatch(/it doesn't check PNG or JPEG files, scans and photos, a PDF with a blank or scanned page, one of more than 2 MiB or 50 pages, an encrypted PDF, a PDF that embeds its fonts, other PDFs whose reading it can't bound beforehand \(the Docs' How it works page says which\), or a slip none of whose other amounts is in the file, such as a slip with a single amount/);
    const howItWorks = readFileSync(resolve(import.meta.dirname, "../../docs/public/how-it-works.md"), "utf8").replace(/\s+/g, " ");
    expect(howItWorks).toMatch(/One with \*\*no amount\*\* is a box AI couldn't read at all/);
    expect(howItWorks).toMatch(/One marked \*\*with its amount\*\*, shown with \(check\), is a box AI wasn't sure of, or one whose amount isn't in the file's text/);
    expect(howItWorks).toMatch(/\*\*Not checked:\*\* PNG and JPEG files; scans and photos, so a PDF holding a picture of 400 pixels or more each way \(as a scanned page or a photo is, and a logo stored that large\), or with a page that has no number in its text \(a blank or scanned page\), isn't checked at all, even behind a digital cover page that prints the totals/);
    expect(howItWorks).toMatch(/a slip none of whose other amounts is in the file, such as a slip with a single amount/);
    // What the check leaves unchecked so that no file makes it take unbounded time or memory (text-layer.ts, opensSafely; SUG-14524).
    expect(howItWorks).toMatch(/a PDF that is encrypted \(even one that opens without a password\), is damaged or is an XFA form/);
    expect(howItWorks).toMatch(/one of more than 2 MiB or 50 pages, or of more than 2 MiB once what it holds compressed is inflated; one showing more text than Taxi reads \(100,000 pieces of text or 500,000 characters\)/);
    expect(howItWorks).toMatch(/one that embeds its fonts \(as many programs' PDFs do\) or has Type 3 fonts, is compressed other than the usual way, maps very many codes in its fonts, or holds reusable drawings \(form XObjects\) when its pages draw anything from elsewhere in the file/);
    // A save of the boxes sends every box with an amount, and each box sent is no longer marked (updateSlip): only a box that couldn't be read stays.
    expect(howItWorks).toMatch(/Saving the slip's boxes \(Edit, or Save and continue\) takes the mark off every box that has an amount; a box that couldn't be read stays marked until it is entered/);
    expect(howItWorks).not.toMatch(/leaves a box marked/);
    // The file itself is stored and sent to AI: only what Taxi reads from its text is never stored or sent.
    expect(howItWorks).toMatch(/What Taxi reads from the file's text stays in memory while the file is read: it is never stored, logged, put in a message or sent anywhere, AI included\. The file itself is handled as any upload is \(above\): kept as uploaded and sent to AI to be read/);
    const page = (document.body.textContent ?? "").replace(/\s+/g, " ");
    expect(page).toMatch(/What Taxi reads from a PDF's text to check AI's amounts stays in memory while the file is read, and is never stored, logged or sent anywhere; the file itself is kept and sent to Claude like any other/);
    const api = readFileSync(resolve(import.meta.dirname, "../../docs/public/api.md"), "utf8").replace(/\s+/g, " ");
    for (const text of [api, routes.listSlips.summary]) expect(text).toMatch(/with an amount,? [^;]*AI wasn't sure of, or (one )?whose amount isn't in the text of the digital PDF it was read from/);
  });

  it("say in the API's docs that a count starts at the least its question allows, such as 1 for Form T1032's months married (SUG-11552)", () => {
    const api = readFileSync(resolve(import.meta.dirname, "../../docs/public/api.md"), "utf8").replace(/\s+/g, " ");
    expect(api).toMatch(/A count is a whole number from 0, or the least its question allows \(1 for Form T1032's months married or living common-law\), to 999, or the most its question allows/);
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
      /Nor does Taxi prepare form FTB 3800: the California return of someone not filing jointly, with a parent alive at the end of the year, who was under 18, or 18 without earned income of more than half of their support, or a full-time student of 19 to 23, whose unearned income taxable by California, with California's changes such as interest from other states' bonds, is over \$2,700 isn't worked out/,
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

  it("say what Schedule P's lines 17 and 22 and FTB 3506's line 7 do, what Taxi asks and refuses for them, and what to do with a 2025 California return printed earlier, in the app and in the public docs (SUG-9229)", async () => {
    const said = [
      /gross receipts of less than \$1,000,000 from all their businesses \(.*both spouses' on a joint return\) leaves the business's income out of it \(line 17\)/,
      /at most their earned income plus \$9,750 \(\$10,000 for 2026\) when at least one of their parents was alive at the end of the year and they were under 18, or 18, or a full-time student, and, from 18, their earned income was not more than half of their support \(line 22\)/,
      /whether someone can claim them doesn't matter/,
      /read on the federal AGI in whole dollars,? as Form 540, line 13 holds it/,
    ];
    await renderApp("/docs/us-tax-basics");
    const section = ((await screen.findByRole("heading", { level: 2, name: "California's Form 540" })).closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    for (const each of said) expect(section).toMatch(each);
    expect(section).toMatch(/Taxi works line 17 out both ways, and where the two give a different California alternative minimum tax or care credit, the return says so and isn't printed/);
    expect(section).toMatch(/if you printed a 2025 California return with business income and a California alternative minimum tax or care credit/);
    const markdown = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8");
    const california = markdown.slice(markdown.indexOf("### California"), markdown.indexOf("### New York")).replace(/\*\*/g, "").replace(/\s+/g, " ");
    for (const each of said) expect(california).toMatch(each);
    expect(california).toMatch(/the two readings give a different alternative minimum tax or care credit/);
    expect(california).toMatch(/A 2025 California return with a California alternative minimum tax or a care credit\. Taxi used to leave Schedule P's line 17 out/);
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

  // California's, New York's, and for 2026 each other state's agency with a caution (its fixture, test/support/states/)
  // haven't confirmed whether a return printed on their own forms needs their approval, and the Docs say so where they say
  // Taxi prints on them (SUG-8457 and each state's task): the 2026 ones once every 2026 form of the return is out and Taxi
  // prints them, as Finish and the worksheet say nothing of filing a state's return before, while any form of it, the
  // IRS's too, isn't out. The sentence is built from the cautions, in the order the states' docs files ask, so a state's
  // caution needs no change here.
  const agencyOf = (caution: string) => /^The (.+) hasn't confirmed/.exec(caution)![1]!;
  const AGENCIES_2026 = docsPlaced("approvalAgencies").map((code) => `the ${agencyOf(cautionOf(code))}`);
  /** A count as the Docs write it: "eight", or 13 and more in figures. */
  const inWords = (count: number) => ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"][count] ?? String(count);
  const CAUTION = "California's Franchise Tax Board and New York's Department of Taxation and Finance haven't confirmed whether a return printed this way (their own forms, filled in by Taxi) needs their approval: Finish and the worksheet say so.";
  const CAUTION_2026 = `T${joined(AGENCIES_2026).slice(1)} haven't confirmed whether a return printed this way needs their approval either: Finish and the worksheet say so once every 2026 form of the return, the state's and the IRS's, is out and Taxi prints them.`;
  const count = (text: string, part: string) => text.split(part).length - 1;
  it("place each 2026 state with a caution among the agencies that haven't confirmed whether a return printed this way needs their approval, and no other", () => {
    expect([...docsPlaced("approvalAgencies")].sort()).toEqual(Object.keys(CAUTIONS).filter((code) => code !== "CA" && code !== "NY").sort());
  });

  it.each(["getting-started", "us-tax-basics"])("say on %s that each state's agency with a caution hasn't confirmed whether a return printed this way needs its approval", async (slug) => {
    await renderApp(`/docs/${slug}`);
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(count(text, CAUTION)).toBe(1);
    expect(count(text, CAUTION_2026)).toBe(1);
    // Its condition is said once, in the caution, not again in a sentence of its own.
    expect(count(text, "so once every 2026 form of the return, the state's and the IRS's, is out and Taxi prints them.")).toBe(1);
  });

  it("say in the public docs that each agency with a caution hasn't confirmed whether a return printed this way needs its approval", () => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    expect(count(page("tax-basics"), CAUTION)).toBe(1);
    expect(count(page("tax-basics"), CAUTION_2026)).toBe(1);
    // California's and New York's agencies, and every 2026 state's with a caution.
    expect(page("tax-basics")).toContain(`Each of the ${inWords(Object.keys(CAUTIONS).length)} agencies approves returns or forms that software prints for it`);
    for (const name of ["how-it-works", "overview"]) {
      for (const agency of Object.values(CAUTIONS).map(agencyOf)) {
        const said = page(name).match(new RegExp(`[Tt]he ${agency} hasn't confirmed whether a return printed this way \\(its own forms, filled in by Taxi\\) needs its approval`, "g"));
        expect(said, `${name}: ${agency}`).toHaveLength(1);
      }
    }
    // The 2026 ones once every 2026 form of the return is out, the IRS's too, and Taxi prints them: the state agencies are
    // counted where the list of them ends.
    expect(page("how-it-works")).toContain(`None of the ${inWords(AGENCIES_2026.length)} says whether its own form, filled in by software, needs that approval.`);
    expect(page("how-it-works")).toContain("Until every 2026 form of the return is out, the IRS's too, Finish and the worksheet don't say how to file the state's return or where to mail it. Once they are and Taxi prints them, Finish and the worksheet also say, once, what the state's agency hasn't confirmed:");
    expect(page("overview")).toContain("So once every 2026 form of the return is out, the state's and the IRS's, and Taxi prints them, Finish and the worksheet say so, once:");
  });

  // A listed state's forms are listed, not filled in (Chengjun Yuan's decision on SUG-10770; test/support/state-list.ts):
  // the Docs say the list's sentence once for its agency wherever they describe its return, as Finish and the worksheet do
  // once its forms are out, and give it no caution. Each listed state says so in its fixture (test/support/states/,
  // `listed`): North Carolina (SUG-7136), Massachusetts (SUG-9753) and Minnesota (SUG-6875) among them.
  const LISTED_STATES = STATES.filter((state) => state.listed);
  const notConfirmed = (agency: string) => new RegExp(`${agency.replace(/^the /, "")} hasn't confirmed`);
  it.each(LISTED_STATES.flatMap((state) => ["getting-started", "us-tax-basics"].map((slug) => [slug, state.name, state] as const)))(
    "say on %s that Taxi lists %s's entries for its agency's own fill-in forms, until it answers",
    async (slug, _, state) => {
      await renderApp(`/docs/${slug}`);
      await screen.findByRole("heading", { level: 1 });
      const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
      expect(count(text, listedOf(state.code))).toBe(1);
      expect(text).not.toMatch(notConfirmed(state.listed!.agency));
    },
  );

  it.each(LISTED_STATES.map((state) => [state.name, state] as const))("say in the public docs that Taxi lists %s's entries for its agency's own fill-in forms, until it answers", (_, state) => {
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["how-it-works", "overview", "tax-basics"]) {
      expect(count(page(name), listedOf(state.code)), name).toBe(1);
      expect(page(name), name).not.toMatch(notConfirmed(state.listed!.agency));
    }
  });

  it("say in the public tax basics that Finish names North Carolina's forms in their web-fill versions, by its Department of Revenue", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("Finish names Form D-400 and its schedules, the web-fill versions you type into, by the North Carolina Department of Revenue.");
  });

  // The list to type into a state agency's own fill-in forms (SUG-10860): the Docs say Taxi lists the listed states' 2026
  // entries, once their forms are out (what they say of Minnesota's alone, whose forms are out, is in
  // test/web/minnesota.test.tsx).
  it("say Taxi lists each listed state's 2026 entries, and which of their forms aren't out, in the app and in the public docs", async () => {
    await renderApp("/docs/getting-started");
    await screen.findByRole("heading", { level: 1 });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain(`For ${docsList("listedPossessive")} 2026 returns, Taxi does what it does for the TP-1`);
    const page = (name: string) => readFileSync(resolve(import.meta.dirname, `../../docs/public/${name}.md`), "utf8").replace(/\s+/g, " ");
    for (const name of ["overview", "how-it-works"]) expect(page(name), name).toContain(`Taxi does the same for ${docsList("listedPossessive")} 2026 returns`);
    expect(page("how-it-works")).toContain(
      `${docsList("how-it-works.listedNotOut")} 2026 forms aren't out yet: until they are, Finish and the worksheet name them as not out, and the download has no list for them.`,
    );
  });

  // State returns: a state's forms print after the federal ones, and the listed states' are listed instead, to type into the
  // agency's fill-in forms or, where its forms aren't fill-in forms (Connecticut's), to write by hand on them.
  it("say in State returns that the listed states' entries are listed instead of printed, to type in or to write by hand", async () => {
    const listed = `${docsList("listedPossessive")} are listed instead, to type in, and ${docsList("listedByHandPossessive")} to write by hand`;
    expect(docsList("listedByHandPossessive")).toContain("Connecticut's");
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1 });
    expect((screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ")).toContain(`its forms print after the federal ones (${listed}), with where to mail them.`);
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain(`its forms print after the federal ones (${listed}, above), with where to mail them.`);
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

  it("say in the public overview which states' 2026 returns Taxi prepares, before the states it prepares only the federal return for", () => {
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toContain(`For 2026, it also prepares ${docsList("overview.alsoPrepares")} for their full-year residents, and a state's part-year resident or nonresident return where its section says so. For another state, Taxi prepares the federal return only`);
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
    // Reg. §1.2-2(c)(2): one who legally adopted you passes Test 1 whatever their months (tax check SUG-14251 T3).
    expect(text).toMatch(/A grandparent or stepparent who didn't legally adopt you and lived with you until they died makes you head of household only when their months say so/);
    expect(text).toMatch(/A grandparent or stepparent who didn't legally adopt you qualifies you only by living with you more than half the year, or, if they died during it, more than half of the part of it they were alive/);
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

  it("say that Credits asks whether some or all of box 10 is over the plan's exclusion or already in box 1, and that Taxi doesn't prepare that return, in the app and in the public docs (SUG-13371, SUG-14027)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    for (const said of [text, overview]) {
      expect(said).toContain(
        "Credits asks each person whose W-2s have box 10 whether some or all of it is over their plan's exclusion, or already in their wages in box 1: Form 2441 then leaves it out of line 12, or enters no more than the plan's maximum on line 21, which Taxi doesn't work out, so it doesn't prepare such a return and says so",
      );
      expect(said).not.toContain("and so already in their wages in box 1");
      // Each year's limit, and the benefits from the year before, not only 2025's (P.L. 119-21 sec. 70404; Form 2441, line 13).
      expect(said).toMatch(/excluded up to \$5,000 for 2025 and \$7,500 for 2026/);
      expect(said).toContain("the benefits from the year before");
      expect(said).not.toMatch(/2024 benefits (your plan let you use in 2025's grace period|used in the grace period with no box 10)/);
    }
    expect(text).toContain("and $2,500 for 2025 ($3,750 for 2026)");
    // In the overview, the question is said next to the benefits it asks about (PR #281's review, F3), before the card's question.
    expect(overview).toMatch(/with or without box 10\. Credits asks each person whose W-2s have box 10 .* over the law's limit\. With box 10 or benefits from the year before, Taxi asks on each person's card/);
  });

  it("say that Income asks everyone in a state about income from Canada or another country, and what it refuses, in the app and in the public docs (SUG-11455)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const publicDocs = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    const said = [
      /Income asks each adult in a state on December 31, after a move too, and whatever they answered about living outside the United States, whether they had income from Canada or another country in the year/,
      /Canada doesn't tax ordinary interest paid to a U\.S\. resident, and takes at most 15% of portfolio dividends \(Articles X and XI\)/,
      /Canada's tax above the treaty's rate, for which you enter only 15% of the dividends and none on the interest/,
      /Pennsylvania's Finish naming the evidence it asks for \(your pay stubs, which your T4 slips may go with, and a statement naming the employer and why there is no W-2\)/,
      /Taxi used to ask someone in a state all year nothing about income from outside the United States/,
    ];
    for (const each of said) {
      expect(text).toMatch(each);
      expect(publicDocs).toMatch(each);
    }
    // Each state that adds a Canadian employer's wages says so, with its line (its fixture's canadaWages).
    for (const docs of [text, publicDocs]) expect(docs).toContain(`${docsList("canadaWages")} add a Canadian employer's wages`);
    // The move no longer opens the card alone, and Massachusetts, New Jersey and Pennsylvania no longer refuse the wages.
    for (const docs of [text, publicDocs]) {
      expect(docs).not.toMatch(/With Yes, Income asks about their income from Canada for the whole year/);
      expect(docs).not.toMatch(/so they refuse a Canadian employer's wages/);
    }
  });

  it("say that the treaty rate's refusal and the exclusion not asked are for someone in the United States all year, not after a move, in the app and in the public docs (SUG-11455)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const publicDocs = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const docs of [text, publicDocs]) {
      expect(docs).toMatch(/and, for someone in the United States all year, Canada's tax above the treaty's rate/);
      expect(docs).toMatch(/Someone in the United States all year isn't asked about the exclusion; after a move it is refused, as above\./);
      expect(docs).not.toMatch(/The exclusion isn't asked\./);
      // Someone living in Canada is refused the wider other income too.
      expect(docs).toMatch(
        /self-employment abroad, income from a third country, a foreign employer's pay for work done in the United States, funds organized outside Canada and the United States, and 10% or more of a foreign company aren't worked out: the return says so/,
      );
    }
  });

  it("say who is asked about Form 8938 by its thresholds, and what a US return printed before that should do, in the app and in the public docs (SUG-11456)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const publicDocs = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const docs of [text, publicDocs]) {
      // Someone abroad between the thresholds is asked the test, after a move or not: a U.S. place of work makes a U.S. tax
      // home (tax check SUG-13755, M1).
      expect(docs).toMatch(
        /only between the two, on Personal info, whether they met the test: living abroad all year isn't enough, as the tax home is the main place of work, so a job in the United States you commute to from Canada puts it there/,
      );
      expect(docs).not.toMatch(/someone abroad all year meets it/);
      expect(docs).toMatch(/more than \$50,000 living in the United States, and more than \$200,000 living abroad with a tax home there and its presence-abroad test met/);
      expect(docs).toMatch(/Taxi used to ask about Form 8938 only of someone living outside the United States on December 31/);
      // The deciding question of someone abroad, the presence-abroad test, is on Personal info.
      expect(docs).toMatch(/answer the new questions on Income \(and, living abroad, on Personal info\) and print it again: Finish names Form 8938, to attach to the return, and no amount changes\. A return already filed is corrected with Form 1040-X, with Form 8938 attached, which Taxi doesn't prepare\./);
      // Shares, securities and interests outside an account count only when held for investment (Instructions for Form 8938, Other Specified Foreign Financial Assets).
      expect(docs).toMatch(/foreign shares, securities or (an interest|interests) in a foreign entity held for investment outside an account/);
      expect(docs).not.toMatch(/foreign entity held outside an account/);
    }
  });

  it("say what the 2026 Arizona and South Carolina returns do with income from Canada, in the app and in the public docs (SUG-11455, tax check SUG-12164)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const publicDocs = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    // Each state says in its own docs.md what its return does with the income, and its fixture gives its item in each of
    // these lists (test/support/states/) where its docs file fills it (state-fixtures.test.ts); these lines check the items.
    for (const docs of [text, publicDocs]) {
      expect(docs).toContain(
        `On the 2026 state returns, ${docsList("canadaFromFederal")} take the income from the federal return; ${docsList("canadaOwnRule", "run")} ${docsList("canadaWages")} add`,
      );
      expect(docs).toContain(
        `${docsList("canadaCreditUnused")} may credit the Canadian tax the federal credit doesn't use, ${docsList("canadaCreditProvince")} a province's tax on wages (Minnesota and New York only what the federal credit doesn't use), and ${docsList("canadaCreditAny")} any Canadian tax: Taxi doesn't work out those credits, so those returns are refused.`,
      );
    }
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
      expect(words).toMatch(/Finish names Form 1116's statements: the deductions on lines 3a and 3b, how the Canadian amounts were converted into US dollars/);
      expect(words).toMatch(/the additional credit the treaty can give a U\.S\. citizen living in Canada for it \(the worksheet in Pub\. 514\) isn't worked out/);
      expect(words).toMatch(/only a U\.S\. citizen, or a resident alien who is a citizen or national of a treaty country, can use the bona fide residence test/);
      expect(words).toMatch(/someone with wages from work abroad who claimed it for an earlier year and doesn't claim it now is asked, and Finish names the statement that revokes it/);
    }
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year \(asked on Credits of each adult of a return with Form 1116\) and a net loss from U\.S\. sources with Form 1116/);
    expect(overview).toMatch(/With Form 1116, Finish names its statements to attach/);
    expect(overview).toMatch(/\(both on its line 16; from 2026, cash gifts deducted on Form 1040 line 12f make one when they are larger than what is left of the U\.S\. income\)/);
  });

  it("say what Finish names for Form 1116's unused tax, a carryover from earlier years and the loss accounts, in the app and in the public docs (SUG-4261)", async () => {
    await renderApp("/docs/us-tax-basics");
    await screen.findByRole("heading", { level: 1, name: "US tax basics" });
    const text = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const publicDocs = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const words of [text, publicDocs]) {
      expect(words).toMatch(/when the general category has a loss \(part of your deductions goes with the wages you excluded on Form 2555\), the foreign loss accounts that loss creates, with their balances/);
      expect(words).toMatch(/Canadian tax Form 1116 doesn't credit in the year, other than the tax on wages you excluded on Form 2555 \(Form 1116, line 12\), is unused: it carries back one year and forward ten, and Finish names Schedule B \(Form 1116\) for each category with some, with its amount/);
      expect(words).toMatch(/With Form 1116, Credits also asks each adult whether they have unused foreign tax from the 10 years before: Taxi doesn't put it on line 10 or work out what the year uses of it, so Finish names Schedule B \(Form 1116\) for it too, with the room in each category's limit, which uses it up whether or not you claim it/);
    }
    const overview = readFileSync(resolve(import.meta.dirname, "../../docs/public/overview.md"), "utf8").replace(/\s+/g, " ");
    expect(overview).toMatch(/the foreign loss accounts a general category loss creates; and Schedule B \(Form 1116\) for each category with Canadian tax left unused, which carries back one year and forward ten, and for unused foreign tax from the 10 years before, which Credits asks about and Taxi doesn't put on line 10/);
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

  it("say who claims Manitoba's family tax benefit for a couple, and when a dependant who turned 18 is the relative named for line 58200, in the app and in the public docs (SUG-13446)", async () => {
    await renderApp("/docs/tax-basics");
    const heading = await screen.findByRole("heading", { level: 2, name: "An adult relative with an impairment, and Manitoba's family tax benefit" });
    const section = (heading.closest("section")!.textContent ?? "").replace(/\s+/g, " ");
    const basics = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const text of [section, basics]) {
      // Each spouse claims their own basic amount; only the dependants' amounts go to one of them, and a spouse in another
      // province claims none of those, whatever their income (MB428A.10, MB.higherIncome).
      expect(text).toContain(
        "When you both lived in Manitoba, each of you claims your own $2,065 (line 1 of Schedule MB428-A), and the spouse or partner with the higher net income claims the dependants' amounts on lines 7 to 9; otherwise the one who lived in Manitoba claims those.",
      );
      // A relative named with $0 on line 58200, or by a spouse elsewhere, isn't on line 8, so a yes for them would leave them on neither line.
      expect(text).toContain(
        "whether they are the relative named on Credits, by one of you who lived in Manitoba on December 31, for whom an amount above $0 is claimed on line 58200. A yes takes them off line 9 and line 16; a relative whose line 58200 is $0 isn't that relative, and stays on line 9 as a child.",
      );
    }
  });

  it("answers an unknown topic with page not found", async () => {
    await renderApp("/docs/nothing-here");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });
});

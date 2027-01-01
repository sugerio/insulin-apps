import { DocLink, DocTable, type DocTopic } from "./parts.tsx";
import { capitalized, stateList, stateRun, stateText } from "./states.tsx";

// Docs › Getting started: what the app does, the seven steps of a tax year, who can do what, and what it stores.
// Sharing and roles in depth are in Docs › Sharing and access (sharing.tsx).
//
// Each US state's own words are in its docs file, rules/us/<year>/states/<code>/docs.md, placed here by states.tsx, so a
// state's pull request doesn't change this page. A state gives each slot that holds it:
//
//   returnForm                     its return form, "Colorado's Form DR 0104", for the list of every 2026 state return
//                                  (Tax years)
//   app.filledReturnForms          the same, for a state Taxi prepares from 2026 on its own forms, filled in
//   app.getting-started.printedOn  "New Jersey's on the Division of Taxation's own 2026 forms (...)", for such a state whose
//                                  2026 forms Taxi prints (the first in order says "printed on")
//   approvalAgencies               "the Colorado Department of Revenue", for such a state whose agency hasn't confirmed
//                                  whether a return printed this way needs its approval
//   listedPossessive               "North Carolina's", for a state whose entries Taxi lists instead of filling in its forms
//   listedOut                      "Missouri's", for such a state whose forms for the year are out, so the download lists them
//   app.getting-started.listedSentences  its sentences, for such a state
//   app.getting-started.printedForms  "Virginia's", for a state whose 2026 forms Taxi prints (Tax years)
//   printedDownload                "Virginia's forms for a Virginia return", the same (Tax years)
//   localityCode                   "Indiana's county on January 1, for its county tax", for a state whose return asks for the
//                                  code of the place you lived (What the app stores)

export const gettingStarted: DocTopic = {
  slug: "getting-started",
  title: "Getting started",
  summary: "What Taxi does, the steps of a tax year, and who can do what.",
  group: "app",
  sections: [
    {
      id: "what-it-does",
      title: "What Taxi does",
      body: (
        <>
          <p>
            Taxi prepares your Canadian and US personal income tax returns, and your spouse's or common-law partner's if you have one. For
            Canada, that is the T1 with your province's or territory's forms, and for a Quebec resident Revenu Québec's TP-1 too. For the
            United States, it is the federal return (Form 1040), and for a resident of California or New York that state's return (Form 540
            or Form IT-201). You describe yourself and your family, and the app works out each return.
          </p>
          <p>
            Taxi is personal: your tax profile is yours, by the address you sign in with, whatever organizations you belong to, and nobody else
            sees it unless you share it. See <DocLink to="sharing">Sharing and access</DocLink>.
          </p>
          <p>
            The app doesn't file anything with the CRA, Revenu Québec, the IRS or a state. When a Canadian return is done, you get the CRA's own
            forms, filled in, to sign and mail. You can also copy the numbers into certified tax software. Taxi doesn't fill in Revenu Québec's
            forms: for a TP-1 you get a list of what to write on each line of Revenu Québec's own TP-1 and schedules, to copy onto them by hand,
            or you file with software Revenu Québec has authorized. A US return downloads on the IRS's own forms, to sign and mail to the IRS,
            and a state's return on that state's (below). For {stateList("listedPossessive")} 2026 returns, Taxi does what it does for the
            TP-1: it lists each entry instead of filling in the form, for you to type into the agency's own fill-in forms, once those forms
            are out ({stateList("listedOut")} are). It lists them until each agency says whether its rules for tax software let
            Taxi fill in its forms, and you mail the agency's forms, not the list.
          </p>
          <p>
            <b>United States:</b> when you start a year, choose Canada or the United States, or start it for both (a U.S. citizen living in
            Canada files both). A US year prepares the federal Form 1040 of a U.S. citizen or resident alien for the whole year, living in the
            United States or in Canada (with the foreign tax credit, Form 1116, or the foreign earned income exclusion, Form 2555), in every filing status (single, married filing jointly or separately, head of
            household, qualifying surviving spouse), with wages (W-2), interest (1099-INT), one business for each person (1099-NEC, Schedules C
            and SE), the standard deduction, the deductions for
            seniors, tips, overtime pay and car loan interest (Schedule 1-A), dependants with the child tax credit and the credit for other dependents, the
            earned income credit, the credit for child and dependent care, the education credits and the student loan interest deduction. A
            finished return downloads on the IRS's own forms: Form 1040 and the schedules it uses, filled in. Add
            the social security numbers and your address by hand, attach Copy B of each W-2, sign and mail it to the IRS. Investments (1099-DIV, 1099-B and
            Schedule D), retirement income (1099-R, SSA-1099), IRA contributions, health savings accounts (what went in, and what came out for medical expenses), itemized deductions (Schedule A) and the alternative
            minimum tax are worked out too. AI reads the W-2, 1099, 1098 and SSA-1099 forms you upload. Finish shows hints, such as what filing jointly or separately would save a married couple.
            Personal info asks each person's state. For a California resident, Taxi also prepares California's Form 540 (with Schedule CA, the
            California earned income tax credit and the renter's credit), and for a New York resident New York's Form IT-201 (with the New York
            City tax, the Empire State child credit and Form IT-2), each printed after the federal forms on the state's own forms and mailed apart
            (New York's amounts with a minus sign for a loss and no commas, as New York asks). California's Franchise Tax Board and New York's
            Department of Taxation and Finance haven't confirmed whether a return printed this way (their own forms, filled in by Taxi) needs
            their approval: Finish and the worksheet say so.
            For 2026, it also prepares {stateList("app.filledReturnForms")} for their full-year residents (and a state's part-year resident or nonresident return where its section in US tax basics says so),{" "}
            {stateList("app.getting-started.printedOn")}. {capitalized(stateText("approvalAgencies"))} haven't confirmed
            whether a return printed this way needs their approval either: Finish and the worksheet say so once every 2026 form of the return,
            the state's and the IRS's, is out and Taxi prints them. {stateRun("app.getting-started.listedSentences")}{" "}
            For another state, it prepares the federal return only. A state's return is a full-year resident's unless its section in US tax basics says Taxi prepares more: otherwise it says so, and isn't printed,
            for a part-year resident or nonresident, state tax withheld for another state, or a couple filing jointly who lived in two states. For a
            Washington resident (from 2026), it works out Washington's capital gains excise tax return when the long-term capital gains are
            more than its deduction, and Finish lists each entry to type into the Department of Revenue's My DOR. It says on the return when something it doesn't handle yet applies. See{" "}
            <DocLink to="us-tax-basics" section="state-returns">US tax basics</DocLink>.
          </p>
          <p>
            <b>Who it is for in Canada:</b> residents of every province and territory, also in the year they moved to or from Canada (except in Quebec),
            with income from work, pensions, EI, investments, self-employment (a business, a profession, farming or fishing), rent or abroad. It
            doesn't yet handle a business with a permanent establishment (a fixed place of business, such as an office, a shop or a woodlot)
            outside the province or territory where you lived at the end of the year, or outside Canada, whose income may have to be allocated on
            Form T2203 in place of Form 428 (and, for Quebec's tax, on form TP-22-V or TP-25-V): Income asks it of every return with
            self-employment, and a yes isn't handled. Nor does it handle the logging tax credits of someone who owes British Columbia's or
            Quebec's logging tax, or has an earlier year's Quebec logging tax still to deduct (the federal logging tax credit, British
            Columbia's logging tax credit on line 81 of Form BC428, and Quebec's deduction for logging tax on line 17 of Schedule E of the
            TP-1): Income asks it of a resident of British Columbia or Quebec whose return has self-employment or a sale of real estate, and
            a yes isn't handled. Capital cost allowance is worked out for one class; for a class 1 building, at 4% only. It doesn't yet handle a
            building in a separate class you chose for it (Income Tax Regulations 1101(5b.1), with its extra 6% or 2%), a building for
            manufacturing or processing bought or built in the year after November 3, 2025 (with its first-year deduction of up to 100%), or a
            new purpose-built rental building you rent out (with its extra 6%): Income asks about each once class 1 is chosen (the last for
            rental income only), and a yes isn't handled. Nor does it make the choice to put a building bought in the year in a separate class,
            which can only be made on that year's return, even if you claim no capital cost allowance, or handle a new purpose-built rental
            building whose rent is business income (Form T2125). For
            a Quebec resident it also prepares the Quebec return (TP-1) from the RL slips. Taxi doesn't fill in Revenu Québec's forms: after the
            federal forms, the download lists what to write on each line and box of the TP-1 and its schedules, in English or French, for you to
            copy by hand onto Revenu Québec's own forms (printed from revenuquebec.ca), or you file the TP-1 with software Revenu Québec has
            authorized. The two returns are mailed apart, the federal one to the CRA and the TP-1 to Revenu Québec, each signed. It doesn't yet prepare a Quebec return for the year of a move to or from Canada, with a T-slip that comes without its RL slip
            (such as a T4 for work outside Quebec, or a T2202 from a school outside Quebec), or with a few kinds of income the Quebec return
            treats on lines of its own (such as scholarships, RDSP income, taxable FHSA withdrawals or workers' compensation), or with Quebec's
            measures for forest producers (income averaging for forest producers, form TP-726.30-V, and the property tax refund for forest
            producers): it says so on the return.
          </p>
          <p>
            <b>Tax years:</b> Taxi prepares 2025 and 2026 returns, for Canada and for the United States. For 2026, that is the T1 with every
            province's and territory's forms, and Revenu Québec's TP-1 for a Quebec resident; and the federal return (Form 1040), with{" "}
            {stateList("returnForm")} for their residents, worked out with the 2026 rules. A new tax year opens one country at a time,
            once all of its rules for that country are in: until then <b>Returns</b> doesn't offer it there. Each year prints only on its own
            year's forms, never on an earlier year's. The agencies put out a year's forms from December to February, so while some of the forms
            your return needs aren't out yet, <b>Finish</b> says it isn't ready to file and names each one by agency (the IRS, California's
            Franchise Tax Board, New York's Department of Taxation and Finance, the CRA, Revenu Québec, or a state's own agency, for a state whose
            rules come before its forms), and the download holds the forms that are out and the worksheet. The 2026 Canadian forms (the T1, the
            TP-1 and the provincial and territorial forms) aren't out yet, nor are California's 2026 forms, all of New York's, and the IRS's
            Schedule A, Form 8995 and Schedule 3-A, and of the states' 2026 forms Taxi prints only{" "}
            {stateList("app.getting-started.printedForms")} yet. A 2026 US return prints on the IRS's 2026 forms that are out (Form 1040 and the
            schedules and forms it uses but those three), with {stateList("printedDownload")}: Finish names the others the return needs as not
            out yet, and the download holds the forms that are out and the worksheet, until they are. A 2026 Canadian return is worked out with
            its year's rules, but Finish names its forms as not out yet, and the download is the worksheet alone until they are. Once Revenu
            Québec's 2026 forms are out, the download lists what to copy onto them by
            hand, as for 2025: Taxi doesn't fill them in. California's 2026 AGI limitation amounts aren't published yet either, so a
            California return they could change (a federal AGI over 2025's amounts, $252,203 filing single) isn't worked out until
            they are. Don't file until every form is out. See{" "}
            <DocLink to="tax-basics" section="canadian-2026">2026 Canadian returns</DocLink> and{" "}
            <DocLink to="us-tax-basics" section="us-2026">2026 US returns</DocLink>.
          </p>
        </>
      ),
    },
    {
      id: "steps",
      title: "A tax year in seven steps",
      body: (
        <>
          <p>
            First add the people in the profile under <b>Profile</b>. Then open <b>Returns</b> and start the tax year, choosing who is in it (only you, to begin with). To change who is in it later, use <b>Change</b> under the year on <b>Returns</b>.
            You and your spouse or partner each have a return, and you work on one return at a time. The return you are on is named above
            the steps; select it to switch to the other return. On a US return filed jointly, there is one return: each of you still has your
            own steps, showing your own income and answers, and the result is the joint return's. Each return has seven steps, in a row above the page, and a step that is
            done shows a check mark.
          </p>
          <p>
            Your marital status and who is in the year are the same on both returns. Both returns are worked out together, so each one can
            use the other's numbers, such as the spouse amount.
          </p>
          <ol>
            <li>
              <b>Personal info.</b> The marital status on December 31, this person's province, and a spouse's net income when their return isn't prepared here. See{" "}
              <DocLink to="profile">Profile and personal info</DocLink>.
            </li>
            <li>
              <b>Upload documents.</b> Choose a folder or files (PDF, PNG or JPEG). AI reads each file: slips, RRSP, donation and medical receipts,
              and last year's notice of assessment. A document with the other person's name on it goes to their return. A slip with a child's name isn't
              added, since they have no return here, but a receipt for them (a medical or child care receipt) is. A slip whose name matches no one in the
              year stays in this return, marked to check whose it is. A file with the same name as one in this return replaces it and the slips read from it, and is read again. A file
              with the same content as one under another name isn't saved again, nor is a slip that adds nothing to one already here. A reading with anything more
              (a clearer scan, say) is added as a slip of its own: when it may be the same slip as one already here, the message says so, to check at Confirm. The boxes a
              question's help tells you to lower from what is printed (a 1099-DIV's box 1b and 7, a 1099-INT's box 6) aren't compared, so a copy as printed is
              still marked as maybe the same slip. A file uploaded by mistake can be deleted,
              with the slips read from it. Choosing a file's name downloads it as it was uploaded. You can also type slips in at Confirm.
            </li>
            <li>
              <b>Income.</b> What is on your return: the slips found (employment, pensions and benefits, EI, interest and dividends, mutual
              funds, sales of investments), each opening into its boxes to check and change (a changed slip is confirmed again at Confirm).
              Under <b>Add to your return</b>, add the other kinds of income you had. One added without its slip is missing, to upload or enter
              right there. Self-employment, rental income, income earned abroad and a sale of real estate are groups: their card asks what
              they need, and shows a part only once it applies (a class's capital cost allowance once you pick the class, the years of a
              home that was your residence only some of the years). What you don't add counts as none. An amount you leave empty in a card you
              added isn't taken as 0: it stays unanswered, so when the return needs it, <b>Save and continue</b> saves the rest, stays on the
              step and goes to it, and Finish waits for it. Enter 0 if you have none, unless its help says otherwise: for the most capital
              cost allowance to claim, 0 claims the most allowed. An amount the return asks for as a figure is on its step, with nothing to
              add, until you enter it, 0 included. Class 1, a building, also asks whether the building is in a separate class you chose for it
              and whether it is a building for manufacturing or processing bought or built in the year, and for a rental whether it is a new
              purpose-built rental building: until you choose, the estimate takes No and the return isn't printed, and a yes isn't handled
              yet. Once self-employment is on the return,
              Income also asks whether a business of yours had a place of business outside the province or territory where you lived at the end
              of the year, or outside Canada. No answer is assumed, so the return isn't worked out until you answer (saving Income without adding
              it answers no), and a yes isn't handled yet. For a resident of British Columbia or Quebec whose return has self-employment or a
              sale of real estate, Income asks the same way whether British Columbia's or Quebec's logging tax is payable by you for the year, or
              an earlier year's Quebec logging tax is still to be deducted. On a 2026 Quebec return, the self-employment card of a business, a
              profession or commission sales also asks whether any of the business's income is from farming, fishing, forestry or logging, or a
              sawmill or pulp mill (it shows until you choose the kind of income, and goes if you choose farming or fishing). It stays
              unanswered until you choose No or Yes, so the Quebec return waits for it, and a yes isn't handled yet. For a Quebec resident whose
              T4s show
              more employment income than their RL-1s, Income also asks for the benefits Quebec doesn't tax, such as a monthly public transit
              pass your employer provided for getting to work: it is in T4 box 14 but not in RL-1 box A. Enter the whole difference, to the
              cent, if all of it is such benefits; Finish points back to this question when the slips still don't match.
            </li>
            <li>
              <b>Deductions.</b> RRSP and FHSA contributions (RRSP receipts and your notice of assessment give a starting amount, up to
              your deduction limit), working from home (with a T2200 from your employer), child care (entered once for a couple: when you
              lived together at some time in the year and again in the first 60 days of the next, the spouse with the lower income claims
              it, and the other a part when the lower-income spouse was a student, infirm or in prison, Form T778 Part C;
              otherwise each return enters and claims what that spouse paid. Child care shared with anyone else who lived with you isn't
              worked out yet), the
              northern residents deduction (for a couple both in the North, whether you lived in one home or in separate homes) and moving
              expenses. <b>From your slips</b> shows what your slips already deduct, such as union dues.
              For a Quebec resident, Deductions also asks about Quebec's measures for forest producers: an income averaging deduction
              still coming back, or one you could claim for the year, or a property tax refund for forest producers you are claiming.
              No answer is assumed, so the Quebec return isn't worked out until you answer (saving Deductions without adding it
              answers no), and a yes isn't handled yet.
            </li>
            <li>
              <b>Credits.</b> Tuition (T2202, and unused tuition from last year), medical expenses and donations, and what your slips
              already claim, such as CPP and EI contributions. Uploaded donation and medical receipts are added; enter only what isn't on
              one (0 if nothing). Someone who claims the amount for an eligible dependant adds the dependant's net income for the whole year, which
              lowers it (Personal info asks whether you claim it; see <DocLink to="tax-basics" section="eligible-dependant">The amount for an eligible dependant</DocLink>).
              A resident of Nunavut whose adjusted net income is over $60,000 says whether they were a single parent at any time in the year, for
              Nunavut's supplement (Form NU479). Only the amounts that can change the return appear.
            </li>
            <li>
              <b>Confirm.</b> The slips (T4, T5, T3, T5008, T2202), receipts and notices of assessment, read by AI or entered. Check each one against the paper slip (
              <b>Download the original file</b> saves the file a slip was read from, to look at beside it), then
              confirm them. While a slip is being changed, save or cancel it first. When the slips change meanwhile (an upload finishing, say),
              Confirm waits until they are shown again; what you typed stays, unless someone else changed that slip (it then shows theirs) or
              removed it (it closes, saying so). A box AI couldn't read at all shows with no amount, as <i>couldn't be read</i>: enter it with
              Edit (0 if it is blank on the paper slip) before the slip can be confirmed. A box marked <i>(check)</i> with its amount is one AI wasn't
              sure of, or one whose amount isn't in the file's own text: compare it with the document and change it if it differs; the slip can be
              confirmed as it stands. Taxi looks for each amount AI read in the text of a PDF a program made (in its fields too, for a filled-in
              form), and marks one it doesn't find; it doesn't check PNG or JPEG files, scans and photos, a PDF with a blank or scanned page, one
              of more than 2 MiB or 50 pages, an encrypted PDF, a PDF that embeds its fonts, other PDFs whose reading it can't bound beforehand
              (the Docs' How it works page says which), or a slip none of whose other amounts is in the file, such as a slip with a single
              amount. A mark is a
              reason to look, not a proof: the number found may be another box's, and an amount AI added up where the document prints no total is
              marked. A T5008 often has no cost (box 20): type it in from your records, or the gain
              can't be worked out. Changing a slip makes it unconfirmed again. A slip that may be the same as one above it (the same kind, from the same issuer,
              with no box holding a different amount, leaving out the boxes you were told to lower) says so: if it is, remove one; if they're different slips, keep both. A slip that is the other
              person's can be moved to their return.
            </li>
            <li>
              <b>Finish.</b> The return's refund or balance owing, its key lines with why each is what it is, and what to check before filing.
              Under <b>Check and save</b>, hints show ways to pay less, such as claiming both spouses' donations on one return, with what each saves
              on the year's returns. <b>Apply</b> changes your answers; <b>Undo</b> puts them back. If you later change an answer a saving set, it is no longer applied, and shows as a hint again if it still saves something.{" "}
              <b>Before you file</b> lists, with a link to each, what keeps the return from its forms: something on Personal info (such as your
              province on December 31), a slip not confirmed, a kind of income added without its slip, a question not answered, and for a couple,
              what is left on the other person's Personal info or slips, as each return reads the other. When nothing is left before filing,{" "}
              <b>Download the forms</b> saves one PDF: the CRA's T1, the schedules and forms your return uses and the provincial forms, filled in
              with your name, date of birth, marital status, province and amounts, and a worksheet that shows how each amount was worked out
              and lists the answers your return uses (on a US joint return, each spouse's under their name). It doesn't list one your return
              doesn't read, such as an answer kept from a year in another province, which stays saved, changes nothing, and isn't shown on the
              steps until a return asks its question again. Nor does it list one about which number a person has, a registered domestic
              partnership, a partner who isn't a spouse or an earlier marriage.
              Each answer or amount is on the right of its question, or under it when it is too long to fit beside it. A name too long for its
              box, even written smaller (never below 8 points), is left blank and listed on the worksheet under{" "}
              <b>Still to do by hand</b>, for you to write in. Text prints as you typed it: in Helvetica, and the letters Helvetica lacks (Polish,
              Czech or Vietnamese letters, Greek, Cyrillic) in Noto Sans, a font Taxi includes. Taxi can't print other scripts, such as Chinese,
              Japanese or Korean writing, Arabic, Hebrew, Armenian, Georgian, Thai or the scripts of India, or emoji: a box on a form with such a
              character is left blank and listed under{" "}
              <b>Still to do by hand</b>, and the worksheet and the list for Revenu Québec's forms show each such character as ◌, and say so under
              their title. The PDF asks to be printed at actual size, not shrunk to fit the paper, so each
              box stays where the agency drew it: keep that setting when you print. The
              first time, Taxi downloads each official form, so it says it is preparing them; if they can't be printed (canada.ca doesn't answer,
              say), it says why, and you can try again. Add
              your social insurance number, address and the other Step 1 answers by hand, sign the T1 and mail it, or copy the amounts into
              NETFILE-certified software. <b>Forms to fill in yourself</b> names any form your return needs that Taxi doesn't print, such as
              Revenu Québec's Schedule D for the solidarity tax credit, or Manitoba's Schedule MB428-A; the worksheet names them too. When some
              of the year's forms aren't out yet, <b>Not ready to file yet</b> names them by agency, and <b>Download the forms that are out</b>{" "}
              saves those that are with the worksheet (or <b>Download the worksheet</b>, the worksheet alone, while none is).
            </li>
          </ol>
        </>
      ),
    },
    {
      id: "estimate",
      title: "The estimate and why each number is what it is",
      body: (
        <>
          <p>
            On a wide screen, a column beside each step shows whose return it is and the <b>Estimate</b>: the refund or balance owing, then the return's key lines. The arrow at the
            top of the column collapses it into a bar above the step, and the arrow in that bar opens it again; this browser remembers the choice. On a narrower screen, or with the
            column collapsed, the bar shows the refund or balance owing, and <b>Details</b> opens the key lines. On Finish, which shows the lines itself, the column keeps only
            the result. The key lines are total income, net income, taxable income, net
            federal tax, provincial or territorial tax (for a Quebec resident, the Quebec refund or balance instead), the total payable, the tax already deducted, and the refund or
            balance owing. When both returns are prepared together, each uses the other's numbers, such as the spouse amount; the line's
            "why" shows them.
          </p>
          <p>
            Select a line to see why it is what it is: its formula, the values that went into it, and each number's source, down to the box of
            each slip. A source that quotes an amount or a birth year gives the return's own year's: a 2026 return's, 2026's. A number marked <b>est.</b> uses a usual answer for a question you haven't answered yet, such as no RRSP deduction; the
            estimate lists what it assumed.
          </p>
        </>
      ),
    },
    {
      id: "who-can-do-what",
      title: "Who can do what",
      body: (
        <>
          <p>
            You are the Owner of your own profile. In a profile someone shared with you, your role is the one they gave you; the menu at the top of
            the navigation names it. No organization's roles count here.
          </p>
          <DocTable
            label="Roles"
            columns={["Role", "In a profile"]}
            rows={[
              ["Owner, Admin", "Everything: prepare the returns, and share the profile with others on the Sharing page."],
              ["Editor", "Add and change the people in the profile, start a tax year, enter and confirm slips, and answer the questions."],
              ["Viewer", "See the profile and every return, but change nothing."],
            ]}
          />
          <p>
            See <DocLink to="sharing">Sharing and access</DocLink> for sharing your profile, opening one shared with you and leaving it.
          </p>
        </>
      ),
    },
    {
      id: "what-is-stored",
      title: "What the app stores",
      body: (
        <>
          <p>
            For each person: their name, their relationship to you and their birth date. For each tax year: who is in it, your marital status on
            December 31, and each adult's province and whether they lived in Canada all year. For each return: its slips, your answers and the
            hints you applied. From 2026, an adult of a US year who didn't live all of it in the state they lived in on December 31 also gives
            where they lived: each state, at most three, and the day they started living in each after the first, never an address. That is
            kept with the year's answers while they answer that they didn't, removed when they answer that they did or clear that answer, or are taken out of the year, and
            never written to a log or a usage count. A file that is saved is kept as you uploaded it, until you delete it or a new version of it is read. Every change records who made it and when.
          </p>
          <p>
            Each uploaded file is sent to Anthropic's Claude to be read, with Insulin Apps' own Anthropic key for Taxi. AI reads up to 100 files a
            day for each profile, and every file it reads counts, also one read again or uploaded again under its name; past that, a file is
            kept without being read, and you can enter its slips by hand or upload it again the next day. What Taxi reads from a PDF's text to
            check AI's amounts stays in memory while the file is read, and is never stored, logged or sent anywhere; the file itself is kept
            and sent to Claude like any other.
          </p>
          <p>
            <b>Never asked for:</b> a social insurance number (SIN), a home address or bank details. You write those on the paper return when you
            sign it. Where a state's tax depends on the place you lived, Taxi asks only for that place's code as the state's form asks it, never
            an address: {stateList("localityCode")}. An uploaded slip is kept as it was uploaded, so the SIN and address printed on it are in the file until you delete it or a new version of it is read.
          </p>
        </>
      ),
    },
    {
      id: "usage-reports",
      title: "Usage reports every hour",
      body: (
        <p>
          Once an hour, the app sends Insulin Apps its totals, everyone's together: the number of profiles, people, tax years (a year started
          for both countries counts twice), returns and
          uploaded files, the bytes stored (the files and the copies of the official forms), how many profiles are shared and with how many
          people, and the size of its database. Nothing is counted per person, and it never sends a name, an address, a birth date, an amount or
          a document.
        </p>
      ),
    },
  ],
};

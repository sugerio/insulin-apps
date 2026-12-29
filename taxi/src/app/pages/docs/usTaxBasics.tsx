import { DocLink, InApp, type DocTopic } from "./parts.tsx";

// Docs › US tax basics: the background a person needs to prepare a US federal return, and the state returns Taxi
// prepares: California's, New York's, Virginia's, Ohio's, Pennsylvania's, Georgia's, North Carolina's, Massachusetts's,
// Illinois's, Arizona's, Colorado's, Wisconsin's and South Carolina's.
// General information.

export const usTaxBasics: DocTopic = {
  slug: "us-tax-basics",
  title: "US tax basics",
  summary:
    "Form 1040, the deadline, filing status, the forms you get, the standard deduction, capital gains, child care, living in Canada, the state returns Taxi prepares and what it doesn't, California's Form 540, New York's Form IT-201, Virginia's Form 760 (2026), Ohio's Form IT 1040 (2026), Georgia's Form 500 (2026), Arizona's Form 140 (2026), Washington's capital gains excise tax, Pennsylvania's PA-40, New Jersey's NJ-1040 (2026), North Carolina's Form D-400 (2026), Massachusetts's Form 1 (2026), Illinois's Form IL-1040 (2026), Colorado's Form DR 0104 (2026), Wisconsin's Form 1 (2026) and South Carolina's Form SC1040 (2026), in plain words.",
  group: "tax",
  generalInformation: "us",
  sections: [
    {
      id: "form-1040",
      title: "Form 1040",
      body: (
        <>
          <p>
            A U.S. citizen or resident files Form 1040 with the IRS (the Internal Revenue Service) for each calendar year. It reports income, takes
            deductions and credits, and works out the federal tax. Each state has its own return.
          </p>
          <InApp>
            a US year prepares the federal Form 1040, with California's Form 540 for a California resident or New York's Form IT-201 for a New York
            resident, and prints them on the IRS's and the state's own forms to sign and mail. California's Franchise Tax Board and New York's
            Department of Taxation and Finance haven't confirmed whether a return printed this way (their own forms, filled in by Taxi) needs
            their approval: Finish and the worksheet say so. For 2026, it also prepares Virginia's Form 760, Ohio's Form IT 1040,
            Pennsylvania's PA-40, Georgia's Form 500, Illinois's Form IL-1040, New Jersey's NJ-1040, Arizona's Form 140, Colorado's Form DR
            0104, Wisconsin's Form 1 and South Carolina's Form SC1040 for their residents. The Virginia Department of Taxation, the Ohio
            Department of Taxation, the Pennsylvania Department of Revenue, the Georgia Department of Revenue, the New Jersey Division of
            Taxation, the Arizona Department of Revenue, the Colorado Department of Revenue, the Wisconsin Department of Revenue and the South
            Carolina Department of Revenue haven't confirmed whether a return printed
            this way needs their approval either: Finish and the worksheet say
            so once every 2026 form of the return, the state's and the IRS's, is out and Taxi prints them. For 2026 it prepares North Carolina's
            Form D-400 too, without filling in the North Carolina Department of Revenue's forms: see{" "}
            <DocLink to="us-tax-basics" section="north-carolina">North Carolina's Form D-400</DocLink>. For 2026, it also prepares
            Massachusetts's Form 1 for its residents, but lists its entries instead of filling in the Department of Revenue's forms: see{" "}
            <DocLink to="us-tax-basics" section="massachusetts">Massachusetts's Form 1</DocLink>. For another state, file the state
            return with other software. See{" "}
            <DocLink to="us-tax-basics" section="state-returns">State returns</DocLink> for what a state return Taxi prepares covers.
          </InApp>
          <p>
            Schedule 2 adds taxes other than the income tax, such as self-employment tax, the 10% tax on an early distribution from a
            retirement plan, or household employment taxes for someone you paid to work in your home. Schedule 3 takes credits other than
            those on Form 1040 itself, such as the foreign tax credit, the child and dependent care credit or the education credits.
          </p>
          <InApp>
            the return works out self-employment tax, the alternative minimum tax, the net investment income tax, Additional Medicare Tax and the
            10% tax on an early distribution with code 1. Credits asks each of you whether you owe another tax listed on Schedule 2 (tax on a 529 plan,
            Coverdell ESA or ABLE distribution not used for its purpose, on excess contributions or a required minimum distribution you didn't
            take, social security and Medicare tax on unreported tips or on Form 8919 wages, household employment taxes, the recapture of a
            credit or a federal mortgage subsidy, and the like): a Yes isn't worked out yet, and the return says so instead of printing. Finish
            and the worksheet of every US return name the credits it doesn't claim yet: the residential clean energy credit (Form 5695), the
            general business credit (Form 3800), the credit for prior year minimum tax (Form 8801), the adoption credit (Form 8839), the credit
            for the elderly or disabled (Schedule R), the clean vehicle credits (Form 8936), the mortgage interest credit (Form 8396), the
            District of Columbia first-time homebuyer credit (Form 8859), the credit for federal tax on fuels (Form 4136), and the other
            credits of Schedule 3, lines 6 and 13. A credit left out makes the tax higher, never lower, so the return still prints.
          </InApp>
        </>
      ),
    },
    {
      id: "deadline",
      title: "The filing deadline",
      body: (
        <>
          <p>
            The return and any tax you owe are due on April 15 of the year after the tax year, the regular due date. When a deadline falls on a
            Saturday, a Sunday or a legal holiday in the District of Columbia (Emancipation Day, April 16), the next business day is on time; a
            holiday in your state can give you a day more (Patriots' Day in Maine and Massachusetts). Form 4868 gives you until October 15 to
            file, but not to pay. A U.S. citizen living outside the United States on the regular due date, whose main place of work is outside
            the United States too, has until June 15 to file and pay, with a statement saying so; interest on tax owed still runs from the
            regular due date. What you paid with Form 4868 or Form 2350, or to get the automatic extension, is a payment like tax withheld:
            it goes on Schedule 3, line 10, and from line 15 to Form 1040, line 31, without any fee you were charged for paying.
          </p>
          <InApp>
            <b>Returns</b> shows each year's date, the one for most people, and <b>Finish</b> the later one for someone living outside the United
            States. <b>Credits</b> asks what you paid with an extension request, beside estimated tax payments (line 26), once for each return:
            filing jointly, once for both of you, the total the two of you paid; filing separately, each return its own part. If you entered
            such a payment as estimated tax before Taxi asked for it, move it there and print the return again.
          </InApp>
        </>
      ),
    },
    {
      id: "filing-status",
      title: "Filing status",
      body: (
        <>
          <p>
            Your filing status is single, married filing jointly, married filing separately, head of household, or qualifying surviving spouse.
            Whether you are married on December 31, and who lives with you, decide which ones you can use. Filing jointly, a married couple files
            one return with both incomes. It usually costs less: filing separately gives up several credits and deductions.
          </p>
          <p>
            Registered domestic partners, partners in a civil union and common-law partners in Canada who never married each other aren't
            married to each other for the federal return, wherever they live, so they can't file jointly or as married filing separately
            with each other.
          </p>
          <InApp>
            a married couple chooses on Personal info. Finish shows a hint when the other choice would cost the two of you less, worked out from
            what you entered.
          </InApp>
        </>
      ),
    },
    {
      id: "dependents",
      title: "Dependents and head of household",
      body: (
        <>
          <p>
            A dependent is a qualifying child (your child, stepchild, foster child, brother or sister, or a descendant of one, who lived with you
            more than half the year and meets the age test: under 19 at the end of the year, or under 24 and a full-time student, and younger than
            you or, filing jointly, your spouse; or any age and permanently and totally disabled) or a qualifying relative (someone related to you, or who lived with you all year,
            with gross income under $5,200 for 2025, whose support you paid over half of). Someone who is another person's qualifying child is
            never your qualifying relative, whether or not that person claims them, unless that person doesn't have to file a return and files
            none, or files only to get back tax withheld or estimated tax paid. A relative's gross income leaves out what someone permanently and
            totally disabled earned at a sheltered workshop, where the medical care is the main reason they are there. When no one paid over
            half of a relative's support but you and others did together, a multiple support agreement (Form 2120) can let one of you who paid
            over 10% claim them.
          </p>
          <p>
            Head of household needs, besides being unmarried, either a qualifying person who lived with you more than half the year in a home whose
            cost you paid over half of, or your father or mother (by birth or adoption), your dependent, whose own home (or rest home) you paid over
            half the cost of for the whole year: they don't have to live with you. A grandparent or stepparent qualifies you only by living with you
            more than half the year, or, if they died during it, more than half of the part of it they were alive. Medical bills you pay for a
            parent count toward their support, not toward the cost of their home.
          </p>
          <p>
            When a child's parents are divorced or separated, or lived apart all of the last 6 months of the year, the parent the child lived
            with more nights (the custodial parent) can release the claim to the other parent, on Form 8332 or, for a decree or agreement that
            took effect after 1984 and before 2009, in its pages. When the parents together paid over half of the child's support and had
            custody of the child for more than half the year, only the other parent then claims the child as a dependent and for the child tax
            credit or the credit for other dependents, attaching the release to their return every year. The release doesn't move head of
            household, the earned income credit or the credit for child care: the custodial parent may still claim them, each under its own
            tests, and a child who makes them head of household without being their dependent is named on page 1 of Form 1040.
          </p>
          <p>
            For the credit for child care, a child under 13, or who can't care for themselves, whose parents live apart this way, together paid
            over half of their support and had custody of them more than half the year, counts only for their custodial parent, released or not:
            even if they lived with the custodial parent half the year or less, or the custodial parent can be claimed as someone else's
            dependent. They never count for the other parent, even one they lived with more than half the year (in the year their parents
            divorce or separate, if they lived with both before, the custodial parent is the one they lived with more nights after it).
          </p>
          <InApp>
            Personal info asks about a parent who lived with you half the year or less whether they are your father or mother, and whether you paid
            over half the cost of their home; about your child who lived with you half the year or less, whether their other parent released them to
            you, and the release's conditions; whether a dependant lived more than half the year with someone else who could count them as a
            qualifying child; and about your child, whether you released them to their other parent. When you paid for the care of your child
            under 13, or who can't care for themselves, it also asks whether the special rule for a child whose parents live apart applies, and
            which parent is their custodial parent: if they lived with you less than all year and weren't released by you or to you, or if you can
            be claimed as a dependent and they can care for themselves. Finish names Form 8332, or the decree's pages,
            to attach; for a decree or agreement made before 1985, nothing is attached, and Finish says to keep it with proof that you or your
            spouse paid at least $600 of the child's support. The app doesn't check the tie-breaker rules for a qualifying child someone else could
            also claim.
          </InApp>
          <InApp>
            Taxi used to make you head of household through a parent who didn't live with you whenever you paid over half the cost of your own home,
            for a grandparent or stepparent too, instead of only through your father or mother when you paid over half the cost of their home; to
            count as your dependent someone who lived more than half the year with another person who could count them as a qualifying child, such
            as a child who lived mostly with their other parent; and to give the child tax credit, or the credit for other dependents, to a parent
            who had released their child to the other parent on Form 8332. A child released to you got at most the credit for other dependents,
            never the child tax credit. If you printed a 2025 US return before this changed with a parent, grandparent or stepparent who lived with
            you half the year or less, a dependant who lived with you half the year or less, an aunt, uncle, cousin, in-law or other relative, or an
            unrelated dependant, or if you released your child to their other parent, answer the new questions on each dependant's card and print it
            again: the filing status, the credits on lines 19 and 28 of Form 1040, and the refund or amount owed can change, and so can the New York
            and California returns, which count your federal dependents. Answers saved before keep the months you entered, and the new questions
            don't change them: if a dependant died in 2025, check their months, counting only the part of 2025 they were alive (12 if your home was
            theirs all of that time, 7 if it was theirs more than half of that time, and otherwise the months they lived with you, or 0 for a child
            also born in 2025). A grandparent or stepparent who lived with you until they died makes you head of household only when their months
            say so. If you already mailed it and the amounts differ, a return already filed is corrected with Form 1040-X (and New York's Form
            IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't prepare.
          </InApp>
          <InApp>
            Taxi used to leave out of the credit for child care the child of a custodial parent they lived with half the year or less, and the
            child under 13 of a parent who can be claimed as a dependent, and to count a child who lived with you more than half the year when
            their other parent was their custodial parent. If you printed a 2025 or 2026 US return before this changed with the credit for child
            care, or without it, for such a child, answer the new question on their card and print it again: Form 2441, Schedule 3 and the refund
            or amount owed can change, and so can the New York, California and Arizona returns, whose care credits or subtraction start from Form
            2441. A return already filed is corrected with Form 1040-X, which Taxi doesn't prepare.
          </InApp>
          <p>
            A dependent must be a U.S. citizen, U.S. national or U.S. resident alien, or a resident of Canada or Mexico (a child adopted by a
            U.S. citizen or national who lived with them all year counts as a citizen); the child tax credit and the credit for other
            dependents leave out a resident of Canada or Mexico. A dependent is listed on Form 1040 with their social security number, ITIN or
            ATIN, or with Form W-7 attached when an ITIN is applied for; one with none isn't listed.
          </p>
          <p>
            Your unmarried qualifying child makes you head of household even when they aren't your dependent (because someone can claim you,
            they don't meet the citizen test, or they have no number), and a married one when you can claim them, or can't only because someone
            can claim you; such a child is named on page 1 of Form 1040. A qualifying relative or a parent must be your dependent, with a number.
          </p>
          <p>
            Married at the end of the year, you are considered unmarried for head of household when you file separately and your spouse was a
            nonresident alien at any time in the year, wherever you live; or when you file separately, lived apart from your spouse all of the
            last 6 months of the year (a spouse away only for a while still lives with you), paid over half the cost of your home, and it was the
            main home for more than half the year of your child, stepchild or foster child whom you can claim (with their number) or released to
            their other parent. Being considered unmarried is for head of household only: the earned income credit and the credit for child
            care each ask, of a married person, that you lived apart all of the last 6 months of the year (for the earned income credit, a
            written separation agreement counts too, below); the deductions for seniors, tips and overtime need a joint return, and married
            filing separately's limits apply, unless you lived apart that way with your child; and the education credits need, besides, a
            spouse who wasn't a nonresident alien (below).
          </p>
          <p>
            A qualifying surviving spouse's child, or stepchild, must have lived with you all year and be your dependent, or would be but for
            their gross income, their joint return or someone being able to claim you; you need their number (one already issued when they
            aren't listed as your dependent), and you must have been able to file jointly for the year your spouse died.
          </p>
          <InApp>
            a dependant's card asks whether someone who isn't a U.S. citizen, national or resident alien lives in Canada or Mexico, and, of a
            child who is neither or who has no number, whether they were married at the end of the year. When you didn't pay over half of the
            support of someone who meets a qualifying relative's other tests, and their card doesn't say they paid over half of it themselves, it
            asks whether a multiple support agreement lets you claim them: Taxi doesn't work one out yet, so a yes is refused and the return
            isn't printed. Personal info asks a widow or widower with a child
            who could make them a qualifying surviving spouse whether they could have filed jointly for the year their spouse died, and a married person filing separately whose spouse's return isn't prepared here
            whether their spouse was a nonresident alien, in the United States too when someone could make them head of household.
          </InApp>
          <InApp>
            Taxi used to refuse head of household to a married person who lived apart from their spouse all of the last 6 months of the year
            with their child, and, in the United States, to a person whose spouse was a nonresident alien; to a person whose stepchild or other
            dependant lived in Canada or Mexico; and to a person someone else can claim, living with their own child. It refused qualifying
            surviving spouse when the child had too much income or filed a joint return, or the widow or widower could be claimed. It also gave
            a married head of household who didn't live apart from their spouse the credit for child care, and excluded their dependent care
            benefits up to $5,000 instead of up to their spouse's earned income and $2,500. And it gave head of household through a parent or
            another relative, and qualifying surviving spouse, when that person or child had no SSN, ITIN or ATIN and none was applied for, or
            when the widow or widower couldn't have filed jointly for the year their spouse died, and it listed a dependant with no number and
            none applied for in Form 1040's Dependents. If you printed a 2025 US return before this changed in any of these situations, answer
            the new questions (whether a dependant lives in Canada or Mexico, whether a child was married, whether you could have filed jointly
            for the year your spouse died, whether your spouse was a nonresident alien, whether you lived apart from your spouse all of the last
            6 months of the year, whether you paid over half the cost of your home) and print it again: the filing status, the
            standard deduction, the tax, the credits and the refund or amount owed can change, and a New York return of a married head of
            household with care isn't prepared until the rule New York applies is settled. If you already mailed it and they differ, a return
            already filed is corrected with Form 1040-X (and New York's Form IT-201-X, or California's Form 540 with Schedule X), which Taxi
            doesn't prepare.
          </InApp>
        </>
      ),
    },
    {
      id: "eic",
      title: "The earned income credit",
      body: (
        <>
          <p>
            The earned income credit (Form 1040, line 27a) is a refundable credit for a worker with a low income, from the IRS's EIC Table. It needs
            earned income, and an AGI, under the limit for the number of qualifying children with a valid social security number; investment
            income of $11,950 or less for 2025; a social security number valid for work for you, and for your spouse filing jointly; and no
            foreign earned income exclusion (Form 2555). A qualifying child for it is your child, stepchild, foster child, brother or sister, or a
            descendant of one; under 19 at the end of the year and younger than you (or your spouse, filing jointly), or under 24, a full-time
            student and younger, or any age and permanently and totally disabled; who lived with you in the United States for more than half the
            year. Born on the same day as you isn't younger. A child married at the end of the year counts only if you can claim them as your
            dependent, or could but for releasing the claim to them to their other parent. A child you adopted, or who was placed with you for adoption or as a foster child,
            during the year counts as having lived with you more than half of it when your home was their main home for more than half the time
            since; and as having lived with you all of it (for a qualifying surviving spouse, say) when it was their home the entire time since.
          </p>
          <p>
            Without a qualifying child, you (or your spouse filing jointly) must be 25 to 64 at the end of the year, your main home (and your
            spouse's filing jointly) must have been in the United States for more than half the year, and you can't be someone's dependent. A
            qualifying child without a valid social security number still makes you someone with a qualifying child: when none of your qualifying
            children has one, you can take the credit for someone without a qualifying child (the "self-only" credit), without those three tests,
            and attach Schedule EIC with that child as Child 1; otherwise the credit and Schedule EIC count only the children who have one. If
            you could be someone else's qualifying child (your parent's, say: you lived with them more than half the year and are under 19, or under
            24 and a student, or disabled), you can't take the credit, with or without a child of your own, unless that person needn't file a
            return and files none, or one only to get back tax withheld. Someone who can be claimed as a dependent can take it with a qualifying
            child; without one, only when the person who can claim them needn't file and files none, or one only to get back tax withheld.
            Filing jointly, a couple someone can claim gets none.
          </p>
          <p>
            A married person who doesn't file jointly (separately, or as head of household) gets no credit without a qualifying child. With one,
            they get it under the special rule for separated spouses: they didn't live with their spouse in the last 6 months of the year, or they
            are legally separated under a written separation agreement and didn't live in the same household at the end of the year; the box
            below the Dependents on Form 1040 is then checked. When the spouse was a nonresident alien for some or all of the year, the Form 1040
            instructions say there is no credit. Line 27c, "If you do not want to claim the EIC", is checked where the line 27a instructions say
            so: with no valid social security number, a spouse who was a nonresident alien, as someone else's qualifying child, without a main
            home in the United States for more than half the year, or too young or too old without a qualifying child.
          </p>
          <InApp>
            Personal info asks, last and only where it decides, whether you could be someone else's qualifying child (never filing jointly), and,
            if someone can claim you and you have no qualifying child, whether that person files only to get back tax withheld. It asks a married
            person filing separately or as head of household who didn't live apart from their spouse whether they are separated under a written
            agreement; about each child who lived with you 6 months or less (and, for a qualifying surviving spouse, 7 to 11), whether they were
            adopted or placed with you during the year; whether a qualifying child for the credit whom you can't list as your dependent, and
            didn't release to their other parent, was married at the end of the year; and, if you (or your spouse, filing jointly) lived outside the United States at
            some time in the year (on December 31, or for part of it), how many of a child's months with you were in the United States, which
            Schedule EIC's line 6 then shows: full months, and at least 7 for more than half of the year; 12 for a child born or who died during
            the year who was with you in the United States more than half of the time they were alive; and at least 7 for one adopted or placed
            with you during the year who was with you in the United States more than half of the time since. Someone who lived outside the United States at some time in the year is asked whether their main home was in the United
            States for more than half of it. Taxi
            follows the Form 1040 instructions for a spouse who was a nonresident alien: it doesn't claim the credit, checks line 27c, and
            Finish says that the law (Internal Revenue Code section 32(d)(2)(B), and IRS Publication 596, Rules 3 and 4) may allow it when
            you meet the special rule for separated spouses. Schedule EIC's line 6 shows 7 months for a child adopted or placed during the
            year who lived with you more than half the time since but under 7 months.
          </InApp>
          <InApp>
            Taxi used to count as a qualifying child a brother, sister or other relative who wasn't younger than you (or your spouse
            filing jointly) and wasn't permanently and totally disabled; to refuse the credit to anyone who could be claimed, a parent
            with their own child too; to give it to someone else's qualifying child; to give nothing to a filer whose only qualifying
            children had no valid social security number unless they met the tests for someone without a qualifying child, and then to
            leave off Schedule EIC; to give the credit with a qualifying child to someone filing separately or as head of household who
            lived apart from a spouse who was a nonresident alien; to give nothing to a married person filing separately under a written
            separation agreement who shared a home with their spouse in the last 6 months, or on a joint return with a qualifying child
            when one spouse's main home was outside the United States; to give nothing for a child adopted or placed during the year who
            lived with you under 7 months, and, for a qualifying surviving spouse, to leave out one who lived with you the entire time
            since; to leave line 27c blank where the line 27a instructions say to check it (above); and to count a child's months abroad.
            If you printed a 2025 US return before this changed with any of these, answer the new questions and print it again: the filing
            status, the credits on lines 19, 27a and 28 of Form 1040, Schedule EIC, and the refund or amount owed can change, and so can
            the New York and California returns. If you already mailed it and the amounts differ, a return already filed is corrected with
            Form 1040-X, which Taxi doesn't prepare.
          </InApp>
        </>
      ),
    },
    {
      id: "forms",
      title: "Forms you get",
      body: (
        <>
          <p>Employers, banks, schools and lenders send forms that report what they paid you or what you paid them. Common ones:</p>
          <ul>
            <li>
              <b>Form W-2:</b> wages from an employer, and the tax taken off your pay. Due to you by January 31. When box 1 includes a pension
              or annuity from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan (box 11 usually shows it), that part
              isn't wages: it goes on Schedule 1, line 8t, and isn't earned income for the earned income credit or an IRA, so it changes the
              credit and what you can put in an IRA. The standard deduction of someone who can be claimed as a dependent still counts it as
              earned income. The form doesn't say how much of box 1 it is (box 11 can be blank, or show deferred pay that vested), so the
              W-2's page asks you, below its boxes, and AI reading leaves it to you; if you received such a pension and box 11 is blank, ask
              your employer or the payer for the amount. On a W-2 with an amount in box 11 it is needed, 0 if none of box 1 is such a pension,
              and a W-2 saved before Taxi asked it shows it as needed at Confirm; on any other W-2, left empty is 0. It can't be more than box
              1. On a New York return it is line 16; at 59½ or older, Taxi doesn't work out whether it counts toward the $20,000 pension
              exclusion (line 29) and says so, unless your pensions, annuities and IRA distributions that count toward line 29 already reach
              it (a government pension New York subtracts on line 26 doesn't count). On a California return it comes off the earned income of
              FTB 3514 (line 15), each W-2's at most the California wages in its own box 16. Wages for work you did as an inmate in a penal
              institution go on Schedule 1, line 8u, instead of line 1a, and aren't earned income for the earned income credit or California's:
              with W-2 wages, Income asks whether some were, and Taxi doesn't work them out yet, so a Yes is said on the return.
            </li>
            <li>
              <b>Form W-2, boxes 12 to 14:</b> box 12 holds codes with amounts. Taxi reads those that change the return beyond box 1, and
              leaves the others out (C, J, L, V, Y, DD, FF, GG and HH). It doesn't work out yet codes A, B, M and N (social security, Medicare
              or RRTA tax your employer couldn't collect, which you owe on Schedule 2), H (a deduction on Schedule 1, line 24f), K and Z (taxes
              on Schedule 2), Q (nontaxable combat pay, earned income for the additional child tax credit and an IRA, and by choice for the
              earned income credit and the child and dependent care credit), R (an Archer MSA, Form 8853), T (adoption benefits, Form 8839)
              and II (Medicaid waiver payments you can choose to count as earned income), a checked Statutory employee box in box 13 (those
              wages go on Schedule C) or railroad retirement (RRTA) in box 14 (14a from 2026): the return says so, and isn't printed. Codes D,
              E, F, G, S, AA, BB and EE are what you put into retirement plans from your pay: when they add up to more than the lowest plan
              limit ($16,500 for 2025, $17,000 for 2026), and aren't all designated Roth contributions (AA, BB and EE, already in box 1),
              Income asks whether they were more than your plan's limit. With code P, moving
              expenses reimbursed to a member of the Armed Forces, it asks whether your moving expenses were different. A Yes to either isn't
              worked out yet, and the return says so. Work income without a W-2 (wages as a household employee, tips you didn't report to
              your employer, Medicaid waiver payments, wages on Form 8919, strike or lockout benefits) is Other income on Income, which Taxi
              doesn't take yet: the return says so. So is a taxable scholarship, fellowship grant or stipend not on a W-2 (Schedule 1, line
              8r). With W-2 wages or a business, Income asks whether you received Medicaid waiver payments for caring for someone who lived in
              your home with you: they may be nontaxable even in box 1 or on a Form 1099 (Schedule 1, line 8s), which Taxi doesn't work out
              yet, so a Yes is said on the return.
            </li>
            <li>
              <b>Form 1099-INT:</b> interest from a bank, sent when it paid you $10 or more. Bond premium lowers the interest: boxes 11
              and 12 lower the taxable interest on Schedule B, and box 13, on a tax-exempt bond, the tax-exempt interest on Form
              1040, line 2a. Taxi doesn't work it out yet: an amount there keeps the return from printing. Foreign tax in box 6
              counts only when you held the bonds or other property at least 16 days of the 31 days around when your right to the
              interest arose, not counting days your risk of loss was reduced, and weren't obligated to pay it to someone else, and
              only the part legally owed and not refundable or reduced under a tax treaty: leave the rest out of box 6. Taxi
              doesn't take yet what Schedule B or Form 8815 subtracts from a 1099-INT: accrued interest you paid when you bought
              a bond, savings bond interest already reported in an earlier year, interest on a frozen deposit (one you couldn't
              withdraw at the end of the year because the bank was, or might become, insolvent), or the exclusion of savings
              bond interest used for higher education (Form 8815). Don't lower box 1 or 3 for them: with one of them, or to
              claim the exclusion, the return Taxi prepares isn't right for you yet.
            </li>
            <li>
              <b>Form 1099-OID</b> (original issue discount) and the interest a buyer pays you on a mortgage you hold for property you sold
              them (a seller-financed mortgage): Income asks about both, and Taxi doesn't take either yet, so a Yes keeps the return from
              printing. AI reading leaves a Form 1099-OID out.
            </li>
            <li>
              <b>Form 1099-DIV:</b> dividends and capital gain distributions from a fund or company. Box 1b, the qualified dividends, is part of
              box 1a, and some of it may not be qualified for you: those on shares held less than 61 days of the 121 days around the
              ex-dividend date (91 of 181 for some preferred stock), not counting days your risk of loss was reduced.
              Leave those out of box 1b. Foreign tax in box 7 counts only when you held the shares at least 16 days of the 31 days
              around the ex-dividend date (more for some preferred stock), not counting days your risk of loss was reduced, and
              weren't obligated to pay the dividends to someone else, and only the part legally owed and not
              refundable or reduced under a tax treaty: leave the rest out of box 7. With box 3, nondividend distributions, Income
              asks whether some were more than the basis left in the shares they were paid on (another holding's basis doesn't
              count): the part over it is a capital gain on Form 8949, which Taxi doesn't prepare, so a Yes keeps the return from
              printing, and a No is a note on Finish and the worksheet that they lower your basis. With box 5, section 199A
              dividends, it asks whether some are on shares you held 45 days or less (of the 91 days around the ex-dividend date)
              or must pay to someone else: those aren't qualified REIT dividends for Form 8995, line 6, and a Yes keeps the return
              from printing.
            </li>
            <li>
              <b>Interest or dividends received as a nominee</b> (in your name, but someone else's): with a 1099-INT or 1099-DIV, Income
              asks about them. They come out of the totals on Schedule B as a Nominee Distribution, and you give the owner a Form
              1099 unless the owner is your spouse: Taxi doesn't work that out yet, so a Yes keeps the return from printing.
            </li>
            <li>
              <b>Accounts outside the United States and foreign trusts:</b> Income asks everyone, wherever they live, about financial
              accounts in another country that they had a financial interest in or could sign for: Finish and the worksheet then name
              Schedule B (Part III asks about them) and FinCEN Form 114 (the FBAR), filed online when their total was over $10,000 at
              any time of the year. It also asks about a distribution from a foreign trust, or being its grantor or a transferor to
              it (Schedule B, line 8, and Form 3520), which Taxi doesn't take yet: a Yes keeps the return from printing. A
              Canadian RRSP, RRIF or other Canadian retirement plan isn't counted there: it needs no Form 3520, though Schedule B,
              line 8, still asks about it.
            </li>
            <li>
              <b>Form 1099-B:</b> what a broker sold for you. Its yearly statement sums the sales up by part of Form 8949 (box A, B, D or E). Its
              boxes 2, 3 and 7 are checkboxes (Ordinary, Collectibles or QOF, a loss not allowed), and boxes 8 to 11 are for futures and other
              section 1256 contracts: a futures account's 1099-B is entered on its own, a loss without its minus sign.
            </li>
            <li>
              <b>Form 1099-R:</b> money from an IRA, a pension or a 401(k). Box 7 (7a from 2026) holds a code that says what kind of distribution
              it was, and box 2a the taxable amount. Code G is mostly a direct rollover: box 2a is 0 when it went to another plan or a
              traditional IRA, and the taxable amount when it went to a Roth IRA or a Roth account in the same plan, which is taxed (without the
              10% additional tax). Employer contributions you chose to make Roth have code G too, taxed the same way. Code H, from a Roth account
              to a Roth IRA, has 0. Code 3 is a disability pension: from a plan, until you reach the minimum retirement age your employer's plan
              sets, it is earned income on line 1h instead of a pension on lines 5a and 5b. Income asks about it, a California resident too
              (FTB 3514 counts it as earned income as well), and Taxi doesn't work out line 1h yet, so a Yes is said on the return. A Form
              RRB-1099-R from the Railroad Retirement Board isn't a Form 1099-R: it shows no distribution code, and its taxable part is figured
              with the Simplified Method or the General Rule. Taxi doesn't take it yet: answer Yes to Other income, and the return says so. A
              qualified charitable distribution, paid by an IRA's trustee directly to a charity once its owner is 70½ or older, isn't taxable
              (line 4b leaves it out, and box 2 of line 4c is checked), and the 1099-R doesn't show it: Income asks someone who is 70½ or older by
              December 31 and has a taxed IRA distribution, each spouse about their own, and Taxi doesn't work it out yet, so a Yes is said on
              the return. A conversion of an IRA to a Roth IRA doesn't show on the 1099-R either (it has code 2 or 7, as any distribution):
              Income asks each person whose IRA's 1099-R has code 2 or 7, and a Yes names Form 8606, Part II, on Finish for that person to
              attach (Taxi doesn't prepare it). Line 4b stays the whole distribution, which is right without nondeductible contributions. Money
              an IRA paid straight into an employer's plan (code G on the IRA's 1099-R) is a rollover (box 1 of line 4c), and the instructions
              for Form 1040 ask for a statement explaining what you did: Finish names it. From the year after the one in which you reach 73, a
              required minimum distribution from an IRA or a plan that you took short owes a tax on Form 5329, Part IX: Income asks each person
              that age with a Form 1099-R or traditional IRA contributions, and Taxi doesn't prepare Form 5329, so a Yes is said on the return.
            </li>
            <li>
              <b>Form SSA-1099:</b> social security benefits. Up to 85% of them can be taxable. Benefits repaid in the year that are more than
              those paid (box 4 over box 3) leave net benefits below zero: none of that person's are taxable (filing jointly, they lower the
              spouse's), and the repayments may give a deduction or a credit (IRS Publication 915), which Taxi doesn't work out: the return says so.
              A Form RRB-1099 from the Railroad Retirement Board, for railroad retirement benefits that stand in for social security, isn't
              entered as a Form SSA-1099: Taxi doesn't take it yet, so answer Yes to Other income, and the return says so.
            </li>
            <li>
              <b>Form 1098:</b> the interest you paid on a mortgage. Itemizing, Deductions asks two things the form doesn't show: whether
              someone else (not a spouse you file jointly with) was also liable for the loan and paid interest on it, as then each of you deducts
              only your own share (Schedule A instructions, line 8a), and whether the mortgages on a home add up to more than its fair market
              value, as Pub. 936 then figures the deduction. Taxi doesn't work out either yet: a Yes is said on the return.
            </li>
            <li>
              <b>Form 1099-NEC:</b> pay from a business for work as a contractor, sent when it paid you $600 or more. Fees you received
              as a notary public are business income on Schedule C, but owe no self-employment tax; and a qualified business loss, or a REIT
              dividend and publicly traded partnership loss, carried forward from last year's Form 8995 reduces the qualified business income
              deduction. Taxi doesn't work out either yet: Income asks about notary fees, Deductions about a loss carried forward wherever Form
              8995 applies, and a Yes is said on the return.
            </li>
            <li>
              <b>Form 1098-T:</b> tuition a college was paid for a student. It starts the education expenses: the credit counts only some of them.
              Either education credit needs one, unless the school doesn't have to send it, or didn't though it was asked for it after its deadline
              and before you file, and given what it needed (then keep proof of the enrollment and of what was paid). The expenses are tuition and
              the fees the student had to pay the school, less tax-free scholarships, grants and refunds (box 1 of the Forms 1098-T, less boxes 5
              and 10, an insurer's being its own form, already leaves out the school's refunds in the year of that year's payments, its scholarships
              and grants, and an insurer's refunds); books, supplies and equipment for the courses count for the American opportunity credit
              wherever they were bought, and for the lifetime learning credit only if they had to be paid to the school. A married person takes
              either credit only on a joint return, or as head of household when they lived apart from their spouse with their child and the
              spouse wasn't a nonresident alien at any time in the year (below). A scholarship or grant is tax free only for a degree candidate,
              and only for what paid tuition and course-related expenses: where box 5 of a person's Forms 1098-T is more than box 1, Income
              asks whether some of it is taxable (it paid for room, board or other costs, or the student wasn't working toward a degree), and
              Taxi doesn't work out Schedule 1, line 8r yet, so a Yes is said on the return.
            </li>
            <li>
              <b>Form 1098-E:</b> interest a lender received on a student loan, sent when it was $600 or more.
            </li>
          </ul>
          <InApp>upload them on Upload documents: AI reads each one into the return of the person named on it.</InApp>
          <InApp>
            the help of the education questions used to say the expenses were the fees and course materials the school requires, for either
            credit, without the refunds that reduce them. If you printed a 2025 US return before this changed and counted books bought outside
            the school for the lifetime learning credit, or an expense refunded to you that is still in what you entered, take it out, print it again and compare: Form 8863 may have been too high. A
            return already filed is corrected with Form 1040-X, which Taxi doesn't prepare. An expense refunded after you filed is different: it
            doesn't change that return, and the part of the credit it undoes is added to the tax of the year you received the refund (Form 1040,
            line 16, "ECR"), which Taxi doesn't work out yet.
          </InApp>
          <InApp>
            Taxi used to leave box 2a of a Form 1099-R with code G off Form 1040 lines 4b and 5b, so a direct rollover to a Roth IRA, an
            in-plan Roth rollover, or employer contributions made Roth, went untaxed. It now counts box 2a, and refuses a code G form without it until you enter it at Confirm (0
            for a direct rollover to another plan or a traditional IRA). If you printed a 2025 US return with such a form before this
            changed, print it again: lines 4b or 5b, the tax and the amount owed can be higher, and a New York return carries it on line 9 or
            10 but not in the pension and annuity exclusion (line 29); a rollover to a Roth IRA from a government plan whose pension New York
            subtracts on line 26 (of New York State or a New York local government, certain New York public authorities, the federal
            government, a U.S. territory or possession, or the District of Columbia; not a 457 plan) comes off on line 26. A return already filed is corrected with Form 1040-X (and New York's
            Form IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't prepare.
          </InApp>
        </>
      ),
    },
    {
      id: "standard-deduction",
      title: "The standard deduction or itemizing",
      body: (
        <>
          <p>
            Most people take the standard deduction. For 2025 it is $15,750 for a single person or for each spouse filing separately, $31,500 for a
            married couple filing jointly, and $23,625 for a head of household. It is larger at 65 or older and for a blind person. Filing
            separately, your spouse's boxes for 65 or older and blind count too when your spouse had no income, isn't filing a return and can't be
            claimed as someone's dependent.
          </p>
          <InApp>
            Personal info asks about that spouse when you file separately and their return isn't prepared here (and they don't itemize on their
            own). Taxi doesn't work out their boxes yet: a yes is refused, and the return isn't printed.
          </InApp>
          <p>
            For 65 or older, the IRS counts an age as reached on the day before the birthday: 65 or older for 2025 means born before January 2,
            1961, so someone born on January 1, 1961 counts as 65. The same day-before rule sets the earned income credit's lowest age (25), and
            the ages of Form 8615, the tax on a young person's investment income, which also decide whether the American opportunity credit can be
            refunded. A child's age, and the earned income credit's upper age (under 65), count from the birthday itself. 65 or older
            also gives the deduction for seniors (Schedule 1-A), up to $6,000 for each person with a social security number valid for work, but
            a married person gets it only on a joint return (below).
          </p>
          <p>
            The deduction for an employee's qualified tips (Schedule 1-A) counts only tips in your income: those in box 7 of your W-2s, which you
            reported to your employer, and those reported on Form 4137. Tips you didn't report to your employer are income on Form 1040, line
            1c, and cash and charge tips of $20 or more in a month not all reported owe social security and Medicare tax on Form 4137.
          </p>
          <InApp>
            income asks someone with tips or overtime whether some of their tips as an employee weren't reported to their employer (a
            business's tips are part of its income). Taxi doesn't prepare Form 4137 or take line 1c yet, so a Yes is said on the return, which
            doesn't print until it is worked out.
          </InApp>
          <InApp>
            Taxi used to count every age from the birthday. If you printed a 2025 US return before this changed and you or your spouse was born
            on January 1, or someone 65 or older on it has no valid social security number, print it again and compare.
          </InApp>
          <p>
            Tips received in a job on the IRS's list of tipped occupations are deducted on Schedule 1-A, up to $25,000 for the return, and less
            from $150,000 of modified AGI ($300,000 jointly): an employee's tips (box 7 of the W-2 shows those reported to the employer), and
            tips received in your own business, which can't be more than that business's net profit less the deductible half of its
            self-employment tax. The business tips deducted aren't qualified business income (Form 8995). Without a social security number
            valid for work there is no tips deduction, and a married person gets it only on a joint return (below). From 2026, a business's
            tips count only as a payer's form reports them: box 1b of a Form 1099-NEC (or box 13a of a Form 1099-MISC, or box 1c of a Form
            1099-K, which Taxi doesn't read yet), each business's up to its net income.
          </p>
          <p>
            The deductions for seniors, tips and overtime are a married person's only on a joint return: none when married filing separately,
            and none as head of household when you are considered unmarried only because your spouse was a nonresident alien, which is for
            head of household only. Such a head of household also has married filing separately's limits where the law gives a married person
            filing a separate return limits of their own: on state and local taxes (half the limit, reduced from half the income), on a capital
            loss ($1,500), on mortgage debt ($375,000) and, from 2026, on mortgage insurance premiums (reduced from $50,000 of AGI), and on the
            alternative minimum tax's 26% band (half as wide). The standard deduction, the tax rates, the AMT exemption and the student loan
            interest deduction stay head of household's. A married person who lived apart from their spouse all of the last 6 months of the
            year, paid over half the cost of their home, and whose child, stepchild or foster child, whom they can claim (with their number) or
            released to their other parent, lived there more than half the year is considered unmarried for all of these too, whether or not
            the spouse was a nonresident alien, so they get them as any head of household does. The education credits (the American
            opportunity and lifetime learning credits, Form 8863) need a joint return too, unless you lived apart that way, and the IRS's
            instructions for Form 8863 allow none when your spouse was a nonresident alien at any time in the year and you didn't choose to
            treat them as a resident (a joint return), living apart or not. The car loan interest deduction needs no joint return.
          </p>
          <InApp>
            Personal info asks a head of household married to a nonresident alien, with a child at home, whether they lived apart from their
            spouse all of the last 6 months of the year when it changes an amount: when they are 65 or older or have tips or overtime, or when
            one of married filing separately's limits could cut a deduction (state and local taxes over a separate return's limit on them, a
            capital loss over $1,500, mortgage debt over $375,000, mortgage insurance with an AGI from $50,000 to $109,000, alternative
            minimum taxable income after the exemption (Form 6251, line 6, with the income Form 2555 excludes added) over the separate
            return's 26% band). The tips card doesn't ask a business's tips of a married person who can't deduct them, and the education
            expenses and the credit chosen aren't asked of one who can't take the credits. Mortgage interest on more than $375,000 of debt is
            then limited with Pub. 936, which Taxi doesn't work out: it says so. Taxi used to give the three deductions and the education
            credits to a head of household married to a nonresident alien who didn't live apart that way, and head of household's limits too;
            and the education credits to one who did. If you printed a 2025 US return before this changed as a head of household married to a
            nonresident alien, with the deduction for seniors, tips or overtime, an education credit, state and local taxes or mortgage
            interest on Schedule A, a capital loss, or the alternative minimum tax or none with alternative minimum taxable income (Form 6251,
            line 4, with Form 2555 the income it excludes added) over $207,650 (the $88,100 exemption and the separate return's $119,550
            band), where the narrower band can add it, answer whether you lived apart if Personal info asks and print it again: it could
            deduct or credit too much, so Schedule 1-A, Schedule A, Schedule D, Form 6251, Form 8863, Schedule 3 line 3, Form 1040 lines
            13b and 29, the tax and the refund or amount owed can change, and with tips from your own business Form 8995 too. If you already mailed it, a return already filed is corrected with Form 1040-X, which Taxi doesn't prepare.
          </InApp>
          <InApp>
            The tips card asks an employee's tips and, if you have a business and can deduct its tips, the tips included in its income: they are already in the
            business's income, so don't add them to it again. Taxi doesn't work out a business's tips when the deduction is limited (more than
            $25,000 of tips, or modified AGI of $151,000 or more, $301,000 jointly): it says so. Taxi used to deduct a business's tips as an
            employee's, without the business's limit and still in its qualified business income. If you printed a 2025 US return before this
            changed with tips from your own business, move them to the business's tips on the tips card and print it again.
          </InApp>
          <p>
            Interest on a loan taken out after 2024 for a new car, minivan, van, SUV, pickup truck or motorcycle with a gross vehicle weight
            rating under 14,000 pounds, assembled in the United States and bought mostly for personal use, is deducted on Schedule 1-A, Part IV,
            up to $10,000, and less from $100,000 of modified AGI ($200,000 jointly). It leaves out interest deducted on Schedule C, E or F, and
            the interest on the part of the loan for liability insurance, a trailer or what was still owed on a car traded in (negative equity).
            Each car's vehicle identification number (VIN) and interest go on a row of their own.
          </p>
          <InApp>
            Deductions asks each person for one car's interest, and whether they also paid interest on a loan for another car that qualifies,
            while its interest could raise the deduction (under $10,000 of interest, and an income the phase-out leaves some at): Taxi doesn't
            fill in a second car's row yet, so a Yes is said on the return, which doesn't print. Finish and the worksheet remind you to write each
            car's VIN on Schedule 1-A (line 22 for 2025, line 28 for 2026), as Taxi never asks for it.
          </InApp>
          <p>
            You itemize instead (Schedule A) when your mortgage interest, state and local taxes (up to $40,000 for 2025, or $20,000 filing
            separately or as head of household only because your spouse was a nonresident alien), gifts to charity and
            medical expenses over 7.5% of your income (all of them when that income is zero or less) add up to more. The state and local income tax is what was withheld during 2025, on your
            W-2s and on any 1099 that shows it, and what you paid yourself in 2025. If one spouse filing separately itemizes, the other must too.
          </p>
          <p>
            Real estate and personal property taxes count only when paid to a U.S. state, the District of Columbia, a U.S. territory such as
            Puerto Rico or Guam, or a local government in one of them: foreign ones, such as the property tax on a home in Canada, aren't
            deductible. New York and California still deduct foreign real estate taxes on their own returns (Form IT-196, line 8, and Schedule
            CA (540), line 6, column C), and Taxi asks for them there. Medical expenses leave out insurance premiums taken from your pay before tax (a cafeteria plan), as they are already
            left out of your income, and count long-term care insurance premiums only up to a limit set by the covered person's age at the end
            of the year.
          </p>
          <p>
            Schedule A has other items too: general sales taxes instead of state and local income taxes, points not on a Form 1098, investment
            interest (Form 4952), gifts to charity carried over from an earlier year, a casualty or theft loss in a declared disaster (Form 4684),
            and other itemized deductions, such as gambling losses. A net qualified disaster loss can also be added to the standard deduction
            without itemizing (Schedule A, line 16 for 2025, lines 17b and 17c for 2026).
          </p>
          <InApp>
            the itemized deductions card on Deductions asks whether you have one of these, which Taxi doesn't take, and its help names each with
            its line. Answer Yes to itemizing for a net qualified disaster loss too, even if you take the standard deduction. A Yes isn't worked
            out yet, so the return says so and doesn't print.
          </InApp>
          <InApp>
            enter the expenses under "Expenses you can itemize" on Deductions: the app takes the larger of the two. If you can take the
            standard deduction, you may still choose to itemize when the standard deduction is larger (the box on Schedule A, line 18 for 2025
            and line 19 for 2026), which can cost less if you owe the alternative minimum tax or the net investment income tax; Taxi takes the
            larger of the two and doesn't work that choice out yet. The state and local tax
            withheld on the W-2s and 1099s you enter (1099-INT, 1099-DIV, 1099-NEC and 1099-R) is counted for you; add what other forms show,
            such as a 1099-G, with what you paid yourself. Filing separately with both returns here, it works out both ways (both of you
            itemizing, or both taking the standard deduction) and keeps whichever costs the two of you less in tax. Taxi used to leave the tax
            withheld on these 1099s out: if you itemized on a 2025 US return printed before this changed and one of them showed state or local
            tax withheld, print it again and compare. If you had added that tax yourself to the state and local income tax you paid, take it
            out there first, or it counts twice: the return warns you. Leave in what other forms withheld, such as a 1099-G. A 2025 return
            with an AGI below zero (say, other income under the $3,000 of a capital loss you can deduct, $1,500 married filing separately)
            can't be finished yet, even with no gifts to charity:
            the gift lines' limits, a share of that AGI, are then below zero, and the return says the gifts are over them.
          </InApp>
        </>
      ),
    },
    {
      id: "hsa",
      title: "Health savings accounts",
      body: (
        <>
          <p>
            Contributions to a health savings account (HSA), for someone covered by a high-deductible health plan, are deducted on Form 8889, up
            to a limit for 2025 of $4,300 for self-only coverage or $8,550 for family coverage, plus $1,000 at 55 or older. What your employer put
            in (box 12 of your W-2, code W), your own pre-tax payroll contributions included, counts against the same limit, and you file Form 8889
            even if that is all there is. The $1,000 is added to the limit on line 3, or on line 7 if you are married and count as having family
            coverage. Someone who can be claimed as a dependent, or who wasn't eligible for an HSA in any month of 2025, can't deduct any. What
            someone else put in for you, such as a parent, counts as yours (Form 8889, line 2).
          </p>
          <p>
            Money taken out of an HSA is reported on Form 8889 too. What paid qualified medical expenses isn't taxed; anything else is taxed, with
            20% more unless an exception applies, which Taxi doesn't work out yet.
          </p>
          <p>
            When both spouses can contribute and either has family coverage, both count as having family coverage and share one limit of $8,550,
            half each unless they agree on another split, whatever their filing status: jointly, separately, or as head of household while
            married. Each spouse's $1,000 at 55 or older, and their employer's contributions, stay their own.
          </p>
          <InApp>
            Deductions asks whether you had an HSA in 2025; a W-2 with an amount in box 12, code W, puts it on your return by itself. Then it asks
            what you, or someone else for you, put in (not your employer) and, once money went in for 2025 (or while what you put in isn't entered), your coverage and whether you were eligible every month; whether you took
            money out, how much, and whether all of it paid qualified medical expenses; whether one of the cases it doesn't work out applies
            (box 12, code W, with another year's contributions, money moved from an IRA, excess contributions from earlier years, or a
            contribution under the last-month rule); and whether money went into an Archer MSA for 2025, yours, your employer's or, with family
            coverage, your spouse's (Form 8889, line 4, which lowers the limit and which Taxi doesn't work out: a Yes keeps the return from
            printing). A return saved before that question was asked has it left to answer on Deductions. With both your returns here, Deductions
            asks each of you about your HSA and works out the split; with only yours, married and not filing a joint return (separately, or as
            head of household), it asks whether your spouse has an HSA of their own too. Taxi used to give a spouse with self-only coverage their
            own limit in that case: if you printed a 2025 US return before this changed, print it again and compare. It used to ask a married head
            of household nothing about their spouse's HSA, so their return kept the whole limit and put the $1,000 at 55 or older on line 3: if you
            printed a 2025 US return as a married head of household with an HSA, and you or your spouse had family coverage, check Deductions
            (with only your return here, answer the questions about your spouse's HSA) and print it again. Print
            it again too if you had $1,000 more at 55 or older and weren't married with family coverage: that $1,000 is now on line 3 of Form 8889.
            If you took money out of an HSA in 2025, add A health savings account (HSA) on Deductions if it isn't on your return (it used to ask
            only about money you put in yourself), say what you took out, then print it again: Form 8889 now has Part II. If someone else, such as
            a parent, put money into your HSA for 2025 and you left it out, as the question used to ask only for what you put in yourself, add it
            and print the return again to compare: the HSA deduction may have been too low.
          </InApp>
        </>
      ),
    },
    {
      id: "ira",
      title: "IRA contributions and student loan interest",
      body: (
        <>
          <p>
            Contributions to a traditional IRA can be deducted on Schedule 1, line 20, up to a yearly limit: for 2025, $7,000, or $8,000 at 50
            or older, and never more than your compensation (wages and self-employment income). Contributions to a Roth IRA aren't deducted, but
            they share the same limit: what you put into a Roth IRA can be at most the limit less your traditional IRA contributions for the
            year, and it is reduced, down to nothing, as your modified AGI rises over $150,000 ($236,000 filing jointly, from $0 filing
            separately when you lived together at some time in the year). That modified AGI leaves out the income from converting an IRA,
            or rolling a plan over, to a Roth IRA (Pub. 590-A, Worksheet 2-1, line 2); a conversion is reported on Form 8606, Part II. A
            qualified rollover from a 529 plan to a Roth IRA (a direct transfer from a 529 account open more than 15 years into its
            beneficiary's own Roth IRA, of money other than the last 5 years' contributions and their earnings, up to $35,000 in a lifetime)
            counts toward the same yearly limit, and the Roth IRA's Form 5498 shows it with the contributions, in box 10, but the
            income limit doesn't reduce it.
          </p>
          <p>
            Filing jointly, the spouse with less compensation than the other can contribute on the two compensations together (the spousal IRA
            limit): the dollar limit, or both compensations less the other spouse's traditional and Roth IRA contributions, whichever is smaller.
            With the same compensation, or filing separately, each has their own limit only. Money put in over a limit is an excess
            contribution: unless you take it out with its earnings by the due date of your return (with extensions), it is taxed 6% a year on
            Form 5329. The earnings you take out are income for the year you made the contribution in, not the year you take them out
            (Form 1040, line 4b): a contribution for one year made early the next, before the due date of the return, makes its earnings
            income of the next year. The same goes for a nondeductible contribution you take out instead of reporting it on Form 8606. If you
            were under 59½ when you took them out, the earnings also go on Form 5329, lines 1 and 2, with exception 21: no additional tax is
            owed on them.
          </p>
          <p>
            If you or your spouse are covered by a retirement plan at work, the deduction is smaller as your modified AGI rises: for 2025 it is
            gone at $89,000 single ($146,000 filing jointly, $246,000 for someone not covered whose spouse is). With social security benefits,
            that modified AGI counts the taxable part of the benefits worked out without the IRA deduction (Pub. 590-A, Appendix B), and the
            taxable benefits on line 6b are then worked out with it. What you contributed within the limit but can't deduct is a nondeductible
            contribution, reported on Form 8606.
          </p>
          <p>
            Student loan interest, up to $2,500, is deducted on Schedule 1, line 21, unless you file separately or someone claims you (or your
            spouse, filing jointly) as a dependent on their return. Someone who could claim you but doesn't takes nothing away: you can deduct
            it, though your standard deduction is still a dependent's.
          </p>
          <InApp>
            Deductions asks about contributions to a traditional IRA and, beside it, to a Roth IRA, and each amount after a Yes. Taxi works out
            the limit, the spousal limit and the phase-out, social security benefits included, and names Form 8606 on Finish for the
            contributions you can't deduct (it doesn't prepare it). It doesn't work out an excess contribution (Form 5329), a Roth IRA limit
            reduced by a modified AGI over the start of the Roth phase-out, or a traditional IRA distribution in a year with nondeductible
            contributions, partly tax free by Form 8606: the return says so instead, with the excess amount. It doesn't add the earnings
            you take out with a contribution, or prepare Form 5329 for them when you were under 59½: the return and Finish say so where
            they tell you to take one out. For the Roth phase-out, box 2a of a Form 1099-R with code G can be a rollover to a Roth IRA,
            which its modified AGI leaves out, or an in-plan Roth rollover or employer contributions made Roth, which it keeps: when it can
            change your Roth limit, Deductions asks how much of it went into a Roth IRA, and leaves that out (the traditional IRA's phase-out
            keeps it all). Income asks whether money from an IRA was converted to a Roth IRA (Finish then names Form 8606, Part II), but the
            phase-out doesn't use the answer: with taxable IRA distributions on the return, the modified AGI it quotes still holds any
            conversion, and it says so. Nor does Taxi take a qualified rollover from a 529 plan to a Roth IRA apart from your other Roth
            contributions, though the income limit doesn't reduce it: the return says so too. Taxi used to leave social security benefits out of the modified
            AGI of the IRA phase-out, so someone covered by a plan at work could deduct too much (and had the deduction refused when their
            other income was already over the start of the phase-out), to give the spousal limit to the spouse who earns more too, and to
            deny student loan interest to someone who could be claimed but wasn't: if you printed a 2025 US return before this changed,
            check it again. A return already filed is corrected with Form 1040-X (and New York's Form IT-201-X, or California's Form 540
            with Schedule X, when it changes them), which Taxi doesn't prepare. The Roth IRA question is new: a return saved before it was
            asked shows it on Deductions as still to answer, even if you said No about a traditional IRA. So does the amount of a code G
            rollover that went into a Roth IRA, where it is asked: an amount left empty is never taken as 0, and 0 is an answer.
          </InApp>
        </>
      ),
    },
    {
      id: "capital-gains",
      title: "Capital gains, the alternative minimum tax and the net investment income tax",
      body: (
        <>
          <p>
            A gain on something you held more than a year, and qualified dividends, are taxed at 0%, 15% or 20%, less than other income. A capital
            loss lowers your income by $3,000 at most in a year ($1,500 filing separately, or as head of household only because your spouse
            was a nonresident alien); the rest carries over to the next year.
          </p>
          <p>
            The carryover is worked out on the Capital Loss Carryover Worksheet in the next year's Instructions for Schedule D, from the year's
            return: line 8 is the short-term carryover (Schedule D, line 6) and line 13 the long-term (line 14). There can be one even with a
            loss under $3,000, when Form 1040's line 15 would be less than zero. A loss on a joint return carries over, on separate returns, only
            to the spouse who had it.
          </p>
          <InApp>
            Taxi's help for these questions used to say less: that property tax paid to another country isn't deductible, that premiums taken
            from your pay before tax aren't medical expenses and long-term care premiums are limited by age, that only tips in your income count,
            that the carryover is the worksheet's (not the line 6 and 14 of last year's Schedule D), which dividends in box 1b aren't qualified,
            and how joint estimated tax is divided on separate returns. Nor did Taxi stop at tips not reported to your employer, a 1099-DIV
            whose box 1b is more than box 1a, or an SSA-1099 whose box 4 is more than box 3. If you printed a US return before this changed and
            one of them applies to you, check that answer or slip and print it again; for tips not reported, or benefits repaid over those
            paid, Taxi now says so and doesn't print the return. A return already filed is corrected with Form 1040-X, which Taxi doesn't
            prepare.
          </InApp>
          <p>
            Sales of shares that a broker reports on Form 1099-B with their cost reported to the IRS, and that need no adjustment, go straight on
            Schedule D. Other sales go on Form 8949 or a form of their own, which Taxi doesn't prepare yet, so it asks about them and the
            return says so instead of leaving them out:
          </p>
          <ul>
            <li>
              a 1099-B with box 2's Ordinary box checked (its gain may be ordinary income, such as interest), box 3's Collectibles box
              (Form 8949 with code C; a long-term gain on collectibles can be taxed at up to 28%, on the 28% Rate Gain Worksheet) or QOF box, or
              box 7 checked (a loss you can't take as the 1099-B shows it), and futures and other section 1256 contracts in its boxes 8 to 11
              (Form 6781);
            </li>
            <li>
              shares from an employer plan (stock options, an employee stock purchase plan, restricted stock units), whose 1099-B cost often leaves
              out what your W-2 already counted as wages, and any other sale on a 1099-B that needs a correction the 1099-B doesn't make, such as a
              wrong cost, inherited shares it shows as short-term, or a wash sale it doesn't show: Form 8949, with a code in column (f) and any
              adjustment in column (g);
            </li>
            <li>
              an investment in a qualified opportunity fund: one made with a deferred capital gain and held at any time in the year is reported on
              Form 8997, and Form 8949 takes a sale of one, a capital gain deferred by investing in one, and a deferred gain included in the year. A
              gain invested within the 180 days allowed is deferred on the return for the year of the gain, even when the investment is made after
              that year ends; for an investment made before 2027, any gain still deferred is included on December 31, 2026, on the 2026 return;
            </li>
            <li>
              sales and exchanges not on a broker's 1099-B, such as land or other real estate, a home with a Form 1099-S or a gain you can't
              exclude in full, collectibles and other personal items you sold yourself at a gain, business property (Form 4797), an installment sale
              (Form 6252), a like-kind exchange (Form 8824), a fund's undistributed capital gain (Form 2439) or a gain on property destroyed, stolen
              or condemned (Form 4684 for a casualty or theft), and a loan you made or a stock or bond you owned that became worthless.
            </li>
          </ul>
          <InApp>income asks about an employer plan's shares and other 1099-B corrections only when you have a 1099-B, and about a qualified opportunity fund and other sales on every return. Each Yes, and each of those 1099-B boxes, keeps the return from printing until Taxi prepares that form.</InApp>
          <p>
            The alternative minimum tax (AMT) is a second way of working out the tax, with fewer deductions and tax-free interest from some bonds
            added back. You pay the larger of the two. Few people owe it. Filing separately, or as head of household only because your spouse
            was a nonresident alien, its 26% rate stops at half the amount (Form 6251, lines 7, 18 and 39); such a head of household keeps head
            of household's exemption.
          </p>
          <p>
            Taxi works it out on Form 6251, but not for someone married filing separately whose alternative minimum taxable income (line 4)
            is over $900,350 for 2025: the form then adds part of the exemption back, which Taxi doesn't work out yet, so it says so instead of
            giving the tax. Taxi used to leave that add-back out, so the 2025 AMT it worked out in that case could be too low: if you printed
            such a return before this changed, check Form 6251 line 4 against the IRS's instructions for it. A return already filed is
            corrected with Form 1040-X, which Taxi doesn't prepare. With Form 1116 or Form 2555, see{" "}
            <DocLink to="us-tax-basics" section="living-in-canada">Living in Canada: both returns</DocLink>.
          </p>
          <p>
            The net investment income tax (Form 8960) is 3.8% of your interest, dividends and gains, or of your modified AGI over $200,000
            ($250,000 filing jointly or as a qualifying surviving spouse, $125,000 separately or as a head of household married to a nonresident
            alien; a married head of household who lived apart from their spouse otherwise has $200,000) if that is less. If you itemize, part
            of the state and local income tax you deducted on Schedule A comes off that investment
            income first (line 9b): Taxi takes the share your
            investment income (line 8) is of your AGI, a method the IRS's instructions name as reasonable, and, when you owe the tax, says so on
            Finish and the worksheet, with the amounts it used. Within that method, Taxi's own choices are these: none when line 8 or your AGI
            is zero or less, at most all of the tax, and, when the limit on state and local taxes cut your deduction, the income tax's share of
            what you deducted. Property taxes on your home don't count. You may use another reasonable method. From 2026, over the threshold of
            the limit on itemized deductions in the 37% bracket, line 9b may be limited when it is more than your itemized deductions after
            that limit, which Taxi doesn't work out yet (2026 US returns, below).
          </p>
          <p>
            Taxi used to take nothing off on line 9b, so a 2025 return that itemized state or local income tax and owed this tax could have paid
            too much of it. If you printed such a return before this changed, print it again: Form 8960 now fills in lines 9b, 9d and 11, and its
            lines 12 and 17, Schedule 2 line 12 and the tax can be lower. A return already filed is corrected with Form 1040-X, which Taxi
            doesn't prepare.
          </p>
        </>
      ),
    },
    {
      id: "child-care",
      title: "Child and dependent care (Form 2441)",
      body: (
        <>
          <p>
            The credit for child and dependent care is 35% to 20% of up to $3,000 of care for one qualifying person ($6,000 for two or more), paid
            so you (and your spouse, filing jointly) could work. A qualifying person is a child under 13 you can claim (one you released to their
            other parent still counts, and one released to you doesn't), or someone who can't care for themselves and lived with you more than half
            the year, at any age. That one counts even when you could be claimed as someone else's dependent, when a child under 13 who can care for
            themselves doesn't. Each person counts once. A child is 13 from their 13th birthday, so one born on January 1 thirteen years before the
            year is 13 all of it and isn't a qualifying person as a child under 13 (one who can't care for themselves still is, at any age).
          </p>
          <p>
            Each qualifying person needs a social security number, an ITIN or an ATIN written on Form 2441, whenever it was issued. An ITIN applied
            for or renewed with Form W-7 sent with the return counts only for a dependent the return lists: the IRS issues one for this credit only
            to them. Taxi asks each qualifying person's number, dependent or not, and leaves off line 2 anyone without one: they don't count for the
            $6,000 limit or the $500 a month either. Finish says how they can count: a dependent through an ITIN applied for with Form W-7 sent with
            the return, and anyone on an amended return (Form 1040-X) once they have a number; for a dependent born in the year, it adds that one born
            and died in the year counts, with "Died" written for the number, which Taxi doesn't prepare. With dependent care benefits and care paid for
            such a person, or, with care paid for the others, such a person who would make two qualifying persons while a spouse counts as earning
            income as a student (Part III of Form 2441 counts them, the credit doesn't), or with a child born in the year who has no number and care
            paid for them, Taxi doesn't work the credit out, and says so.
          </p>
          <p>
            Filing jointly, a spouse with no wages who was a full-time student for some part of each of 5 or more months of the year counts as earning
            $250 for each of those months ($500 with two or more qualifying persons on line 2); with fewer than 5 months, none. Taxi asks each of you
            the months you were a full-time student and the months you weren't able to care for yourself, apart. A spouse who couldn't care for
            themselves is a qualifying person on line 2 too, which Taxi doesn't list yet: it says so.
          </p>
          <p>
            Care is what keeps the person well and safe while you work: day care, a babysitter, before- or after-school care, a day camp, and
            your share of the employment taxes on a care provider's wages. It isn't food or clothing (unless it is a small part of the care and its
            cost can't be separated from it), school from kindergarten up, summer school, tutoring or overnight camp; transportation, unless the care provider takes them to or from the care; child support; care a state
            social service agency paid you back for; or an expense you also deduct as a medical expense. Care outside your home counts for
            someone 13 or older only if they regularly spend at least 8 hours a day in your home.
          </p>
          <p>
            Dependent care benefits from your employer (box 10 of a W-2), and 2024 benefits your plan let you use in 2025's grace period, are
            excluded up to $5,000 and taxed above it (Form 2441, Part III); the credit counts only the care they didn't pay for. Married and
            filing separately, or married as head of household, without living apart from your spouse all of the last 6 months of the year,
            you get no credit, and the benefits are excluded only up to your spouse's earned income (pay in their U.S. gross income: a
            nonresident alien's pay for work outside the United States counts as 0) and $2,500. For a married head of household, Taxi doesn't
            prepare a New York return then with care or benefits: New York's instructions let a head of household claim its credit, and which rule New York applies to a
            married head of household isn't settled. A spouse who was a full-time student or couldn't care for themselves counts there as
            earning at least $250 or $500 a month (Form 2441, line 19), which Taxi doesn't work out yet: where that could raise what is
            excluded, Credits asks, and a Yes is said on the return. With either,
            Taxi asks on each person's card how much of their care the account paid or reimbursed. With one person in care it offers the
            smaller of their care and your benefits for 2025. It can't be more than their care, and Taxi warns you when the answers don't
            add up to the benefits. Form 2441's line 2 shows each person's care less their share of the excluded benefits, so the column
            adds up to line 30; when the answers add up to less, Taxi shares the benefits by each person's care.
          </p>
          <p>
            New York's Form IT-216 leaves out all the care the account paid on line 3, as its instructions say, even the part of the benefits
            that is taxed, and its Worksheet 1 counts your New York earned income with the taxed benefits. This is Taxi's reading: New
            York's law makes its credit a share of the federal one, which only takes off the excluded benefits, so the two can differ when
            some benefits are taxed or an earned income is low. Worksheet 1's line 11 takes your plan's maximum as $5,000 ($2,500 filing
            separately): with 2024 benefits used in the grace period, the worksheet says to use your plan's maximum if it is less.
          </p>
          <p>
            For 2025, New York's credit needs a social security number or an ITIN for you, your spouse on a joint return and each person on
            IT-216's line 3: with an ITIN applied for with Form W-7, or no number for you or your spouse on a joint return, the credit is 0
            and Form IT-216 isn't filed. For an ITIN applied for, Finish gives the instructions' two choices, to claim it on an amended
            return once the number comes or to extend the return with Form IT-370; with no number, it says to claim it on an amended return
            once you have one. From 2026, Taxi asks the number only of each qualifying individual on IT-216's line 1, as Tax Law 606(c-2)(4)
            names theirs: your own number and your spouse's, as the filers, don't change the credit. With an ITIN applied for for someone on
            line 1, the credit is 0 and Form IT-216 isn't filed, and Finish gives the same two choices where the number is all the credit
            waits for. Taxi reads Tax Law 606(c-2)(2)(B), which takes the federal definition of a dependent, as counting on line 1 a
            qualifying individual who is a U.S. resident alien with a social security number, though the 2026 instructions and the Tax
            Department's page on the credit name only a U.S. citizen or national or someone with an ITIN. Taxi doesn't
            work New York's credit out for a qualifying person with an ATIN, which Form IT-216 doesn't name. California's FTB 3506 counts the
            qualifying persons Form 2441 counts but a dependent whose ITIN is applied for with Form W-7, as California counts an ITIN only once it is
            issued; an ATIN, or an ITIN renewed with the return, counts. Finish says to leave them off FTB 3506's line 2 and how to claim the credit
            once the ITIN is issued. With dependent care benefits then, or when a spouse's months as a full-time student were partly only at a night
            school, which California doesn't count, Taxi doesn't work the California credit out.
          </p>
          <p>
            Filing jointly, 2024 benefits used in the grace period with no box 10 on either W-2, and partly taxed, aren't worked out: Taxi
            says so, as it can't tell whose earned income they are.
          </p>
          <p>
            Form 2441's line 2 and New York's Form IT-216 line 3 list every qualifying person the credit counts, and no one else, with or
            without care paid. On Form 2441, a person with no care paid gets 0.00 (the instructions' "-0-"); with more than three, the form
            takes the three with the highest care in column (d), the box on line 2 is checked, and the worksheet gives the others' name,
            column (c) and amount for the statement you attach, with your name and SSN on it. Form IT-216 lists them youngest first, five on
            the form: column C is 0 for a person with no care paid or one the account paid for in full, and column D is marked for a person
            who can't care for themselves, at any age. With more than five, the worksheet gives the others' columns A to D for the separate
            sheet New York asks for, with your name and SSN on it. Each person's social security number (Form 2441's column (b), IT-216's
            column E) and IT-216's column F, the date of birth, stay for you to fill in.
          </p>
          <InApp>
            the help of the care question used to name only food, clothing, school and overnight camp as not care. If you printed a 2025 return
            before this changed and counted summer school, tutoring or anything else above that isn't care, take it out on the person's card,
            print it again and compare: the care credit may have been too high and, with dependent care benefits from your employer (box 10 of
            your W-2), the benefits taxed on Form 1040 line 1e too low. A return already filed is corrected with Form 1040-X (and New York's Form
            IT-201-X, or California's Form 540 with Schedule X, when it changes them), which Taxi doesn't prepare.
          </InApp>
          <InApp>
            Taxi used to count the care a dependent care account paid in New York's line 3 and in each person's amount on Form 2441, to
            leave out 2024 benefits used in 2025's grace period when your W-2s had no box 10, and to leave out a child 13 or under who
            can't care for themselves when you could be claimed as someone else's dependent. If you printed a 2025 return before this
            changed and any of these was yours, answer the new questions on each person's card and print it again, even if it had no
            Form 2441 then: the care credit, your income on Form 1040 line 1e, New York's Form IT-216 and California's FTB 3506 can
            change. If you already mailed it and they differ, a return already filed is corrected with Form 1040-X (and New York's Form
            IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't prepare.
          </InApp>
          <InApp>
            Taxi used to count for the care credit a qualifying person with no social security number, ITIN or ATIN, a spouse who was a full-time
            student in fewer than 5 months as earning $250 ($500) a month, and a child born on January 1, 2012 as under 13 in 2025. If you printed a
            2025 return before this changed and any of these was yours, answer the new questions on Personal info and print it again: the care
            credit, New York's Form IT-216 and California's FTB 3506 can be lower or gone. If you already mailed it, a return already filed is
            corrected with Form 1040-X (and New York's Form IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't prepare.
          </InApp>
          <InApp>
            Taxi used to list on Form 2441's line 2 and Form IT-216's line 3 only the people with care paid, in the order Profile lists them
            (children before other dependants, the oldest first),
            three at most on IT-216 with no mark in column D and no sheet for the others. If you printed a 2025 return before this changed
            and its Form 2441 or Form IT-216 had a qualifying person with no care paid, more than three qualifying persons, a person on
            IT-216 who can't care for themselves or two or more on it not listed youngest first, or, when you could be claimed as someone
            else's dependent, a child listed who can care for themselves and wasn't counted, print it again. The credits and every amount stay the same: only the lists, and the sheet or
            statement for the people past the form's rows, change.
          </InApp>
        </>
      ),
    },
    {
      id: "california",
      title: "California's Form 540",
      body: (
        <>
          <p>
            A full-year resident of California files Form 540 with the Franchise Tax Board (FTB), by the same April 15 deadline. It starts from
            the federal AGI. Schedule CA then takes out what California doesn't tax, such as social security benefits and Treasury interest, and
            adds what it taxes and the federal return doesn't, such as interest on other states' bonds and health savings accounts. Tax-exempt
            interest from California's own bonds, and from the bonds of Puerto Rico, Guam, the U.S. Virgin Islands and the Northern Mariana
            Islands, isn't added: no state may tax the territories' bonds. American Samoa's are added.
          </p>
          <p>
            California has its own standard deduction ($5,706, or $11,412 jointly or as head of household) and its own tax rates, from 1% to
            12.3%. Instead of personal exemptions, it gives exemption credits, such as $153 for each person and $475 for each dependent whose
            social security number, ITIN or ATIN is on the return: a dependent still applying for an ITIN, or with no number, gets none until
            they have one, and an amended return can claim it then. Low-income workers can get the California earned income tax credit, and a
            parent of a child under 6 the Young Child Tax Credit; both are paid even with no tax to pay. A renter with a modest income gets a
            small renter's credit, but not if they or their spouse had the homeowner's property tax exemption in the year, unless the two lived
            apart all year and only one of them had it, on a home of their own, while the other rented.
          </p>
          <p>
            California doesn't treat a health savings account as tax-free, so medical expenses paid with HSA money count among its itemized
            deductions: added to your other medical expenses, the part over 7.5% of federal AGI (Schedule CA, line 4, column C). Only those
            Schedule A counts do: not medicine bought without a prescription (other than insulin), menstrual products, or care paid in an earlier
            year. They can make California's itemized deductions larger than its standard deduction while the federal return takes the
            standard deduction; FTB then asks for a copy of federal Schedule A with the return. So can real estate taxes paid to another
            country, which the federal return doesn't deduct and California does (Schedule CA, line 6, column C); Schedule P adds them back
            for the alternative minimum tax (line 3).
          </p>
          <InApp>
            When California itemizes and those expenses add to its medical deduction, Deductions asks whether all of them are ones Schedule A
            counts; if not, the return says so instead of giving a wrong amount. It says so too over the federal AGI where California limits
            itemized deductions, when FTB's worksheet and the law it follows give different limits and either would have California itemize.
            When only California itemizes, federal Schedule A is printed with the federal forms, and Finish says to attach a copy to Form 540
            instead. Taxi used to leave these expenses out of California's itemized deductions: if you printed a 2025 California return and
            took money out of an HSA for medical expenses, print it again, as lines 18 and 19 of Form 540 and the refund or amount owed can
            change.
          </InApp>
          <InApp>
            When you itemize, Deductions asks for the real estate taxes you paid to another country. Taxi used to leave them out of Schedule
            CA: if you printed a California return with any, print it again, as lines 18 and 19 of Form 540 and the refund or amount owed can
            change. The 2025 Schedule CA Taxi prints leaves them off line 6, column C, and line 7, column C, though line 17, column C,
            includes them: write them on line 6 and add them to line 7, in column C, before you sign.
          </InApp>
          <p>
            Schedule CA also takes in items the federal return treats differently: itemized deductions California still allows (job expenses
            your employer didn't pay back, tax preparation fees and investment expenses over 2% of federal AGI, a casualty, theft or disaster
            loss of personal property, one in a declared disaster included, and interest on a loan from your utility for energy-efficient
            equipment); moving expenses for a new job (form FTB 3913) and alimony paid or received under an agreement made after 2018 and by
            the end of 2025; dividends paid from U.S. obligations by a fund with at least half its assets in U.S., California or U.S. territory obligations,
            and interest on U.S. obligations not in box 3 of a 1099-INT, which California doesn't tax; wage and business items it taxes
            differently, such as IHSS supplementary payments, sick pay under FICA or the Railroad Retirement Act, a California qualified stock
            option and student loan payments your employer made, and income a tax treaty excludes from the federal return; and a California
            basis or carryover different from the federal one, such as an IRA's basis from contributions California didn't let you deduct (some
            made before 1987, for example), or a California capital loss carryover.
          </p>
          <InApp>
            On a 2026 California return, Income and Deductions ask about these with a yes or no, each only where it can change the return, and
            the person preparing a joint return answers for both of you. Deductions asks about the itemized deductions whenever California
            taxable income is above 0, whether the return itemizes or not, and Income asks about U.S. obligations with a 1099-DIV's box 1a or a
            1099-INT's box 1. Moving expenses or alimony, the wage, business and treaty items, and a different basis or carryover are asked on
            every California return. A yes isn't worked out yet: the California return says so instead of giving a wrong amount, and doesn't
            print. A 2025 return doesn't ask.
          </InApp>
          <p>
            Form 540 uses the filing status of your federal return, unless you are a registered domestic partner. A head of household must attach
            form FTB 3532, Head of Household Filing Status Schedule, to Form 540: it shows how you qualify (your marital status, the person who
            qualifies you, their gross income and the days they lived with you, where more than half the year is 183 days), and without it the
            FTB denies the status.
          </p>
          <InApp>
            FTB 3532 isn't printed yet. On a California head of household return, Finish and the worksheet name it, with the year's form at
            ftb.ca.gov and what to write on each line: line 1's box for your marital status, then the person who qualifies you, the youngest if
            more than one does (lines 2 and 3, with 3a and 3b only for someone 19 or older), their gross income (line 4) and their days with you
            (line 5). You write your SSN or ITIN at the top and theirs on line 3, and attach it right after Form 540.
          </InApp>
          <p>
            Form 540 is mailed to the FTB in its own envelope, with Copy 2 of each Form W-2 and W-2G, and of each Form 1099 that shows California
            tax withheld, on its front. When your federal return has forms or schedules other than Schedules A and B, a copy of it goes behind
            Form 540 and its California forms; FTB 3514 asks for it too with business income, with Schedules C and SE. Some lines ask for an
            attachment of their own: form FTB 3805P for the 2½% tax on an early distribution on line 63, with "FTB 3805P" written to the left of
            the amount; on a joint return where each of you made California estimated tax payments separately, under your own number, a
            statement on the front of Form 540 that the payments were made under both your numbers (line 72); and, the first year you claim the
            blind exemption credit (line 8), a doctor's statement on its back that you are visually impaired.
          </p>
          <InApp>
            On a 2026 California return, Finish and the worksheet name form FTB 3805P, the copy of the federal return, the statement of your
            estimated payments and the doctor's statement under Forms to fill in yourself, each only when it applies; the W-2s and 1099s to
            attach are among the worksheet's steps for filing, once FTB's forms are out. The worksheet's notes on the California return say what
            is left to write by hand on California's forms: the year your spouse died on line 5, if you are a qualifying surviving spouse; a
            dependent's relationship on line 10, when they aren't your child or foster child; on FTB 3506, line 2's five columns for each
            qualifying person (their name, number, date of birth, your custody and the care's cost) and the money in Part I Taxi doesn't ask about,
            such as child support; on FTB 3514, lines 1a and 1b, and lines 18a to 18e with business income; and, when your HSA earned something,
            that a gain or loss from selling investments inside it goes on Schedule D (540) and Schedule CA's line 7a rather than line 2b.
          </InApp>
          <p>
            Someone from 18 to 25 who was in California foster care at 13 or older, for a return that gets the California earned income tax
            credit, can also get the Foster Youth Tax Credit: $1,189 each, less $21.71 for every $100 of California earned income over $27,425.
            When both spouses claim it, form FTB 3514 works the reduction out once for the couple: line 37 times $43.42, cut (not rounded) to
            the cent. What is left is rounded to the dollar, and is $1 if under $1. Line 31 of form FTB 3514 has a box for each person who
            claims it, and Taxi checks it: a for you, the first name on Form 540; b for your spouse on a joint return. Line 32 is for a name in
            foster care different from the one on the return, and line 33 for each claimant's own consent to the California Department of
            Social Services confirming their eligibility to the FTB: it is optional, and without it you attach a letter from a county or state
            agency, or other proof. Taxi leaves both to you, and the worksheet says so.
          </p>
          <p>
            The California earned income tax credit, the Young Child Tax Credit and the Foster Youth Tax Credit need a number: for you, and for
            your spouse on a joint return, a social security number (any, even one not valid for employment) or an ITIN that hasn't expired.
            Without one there are none. A child counts as a qualifying child only with such a number too, never with an ATIN, and a parent
            whose children don't count can still get the credit for a worker without a qualifying child, from 18 with no upper age. An ITIN
            applied for with Form W-7 sent with the return isn't on it, so Taxi doesn't count it: Finish says how to claim the credits once
            the IRS issues it by October 15 of the next year, on an amended Form 540 with Schedule X, or by waiting to file. An expired ITIN
            renewed with the return counts, which is Taxi's reading of FTB's instructions, and Finish says by when the IRS must renew it. A
            baby born and died in the year who never got a number still counts, but Taxi can't count them yet. Part III of form FTB 3514 lists
            up to three qualifying children, the youngest first, as a child under 6 must be listed there; three give the most credit.
          </p>
          <p>
            As for the federal credit, a brother, sister or other relative is a qualifying child only when younger than you (or your spouse,
            filing jointly), unless permanently and totally disabled, and someone who can be claimed as a dependent gets the California earned
            income tax credit with a qualifying child, and the Young Child Tax Credit with one under 6. Without a qualifying child they get none
            of the three credits, even when the person who can claim them files only to get back tax withheld, which the federal credit allows;
            filing jointly, a couple someone can claim isn't stopped, though the federal credit stops them. If you could be someone else's
            qualifying child (your parent's, say), you get none of the three, with a child of your own or without, unless that person needn't
            file a return and files none, or one only to get back tax withheld. On a California return, Personal info asks it wherever
            California's credits depend on it, from 18 without a child too, and never filing jointly.
          </p>
          <InApp>
            If you printed a 2025 California return with a child who has an ATIN or no number (or one applied for), or where you or your spouse
            filing jointly have no social security number or ITIN (or one applied for), open it and print it again: Taxi used to count such a
            child, and give the three credits without those numbers, so lines 20, 28 and 39 of form FTB 3514, and Form 540's refund, could be
            too high, or the amount you owe too low. A return already mailed is corrected with Form 540 and Schedule X, which Taxi doesn't
            prepare.
          </InApp>
          <InApp>
            If you printed a 2025 California return where someone can claim you (or your spouse, filing jointly) and you have a qualifying
            child or file jointly, where you could be someone else's qualifying child, or with a brother, sister or other relative who isn't
            younger than you as a qualifying child, open it and print it again. Taxi used to give no California earned income tax credit,
            Young Child Tax Credit or Foster Youth Tax Credit to someone who can be claimed, so lines 20, 28 and 39 of form FTB 3514, and Form
            540's refund, could be too low; and to give them to someone else's qualifying child, and count such a relative, so they could be
            too high, or the amount you owe too low. A return already mailed is corrected with Form 540 and Schedule X, which Taxi doesn't
            prepare.
          </InApp>
          <InApp>
            If Part III's lines 7 and 9 on Side 1 of your printed form FTB 3506 are blank, print it again: Taxi used to put those two decimals
            on Side 2, on lines 7 and 9 of the worksheet for 2024 expenses. The credit itself (lines 8, 10 and 12) was right. If lines 26, 27,
            37 or 38 of your printed form FTB 3514 show a decimal with a point of its own before the point printed on the form, and nothing in
            the box after that point (15.75 where Taxi now writes 15 and 75), print it again. This change is to how those lines are written; it
            doesn't change lines 28 and 39. If you claimed the Foster Youth Tax Credit, check Part IX of your FTB 3514 before you mail it: line
            31's box for each of you who claims it, line 32 if a name in foster care was different, and line 33 or the proof.
          </InApp>
          <InApp>
            If you printed a 2025 joint California return where both spouses claim the Foster Youth Tax Credit, check line 39 of form FTB 3514 and
            print the return again. Taxi used to work out line 38 as twice one spouse's reduction, each cut to the cent: with California earned
            income from $27,426 to $32,900, line 39 and Form 540's line 77 could be a dollar too high, so the refund a dollar too high or the amount
            you owe a dollar too low.
          </InApp>
          <p>
            California counts 65 or older for the senior exemption, 18 or older for its earned income tax credit, and under 24 for the AMT's
            limit on a dependent's exemption from the day before the birthday too: born on January 1, you count a year older.
          </p>
          <p>
            Married couples in California, a community property state, can file jointly or separately. Filing separately, income either of
            you has while your home is there may be community income, divided with deductions and tax withheld between your two returns on
            Form 8958 (IRS Publication 555). Registered domestic partners aren't spouses for the federal return and can't file jointly with
            each other there, but partners with a home in California, Nevada or Washington may divide community income on Form 8958 in the
            same way. California's own return generally treats registered domestic partners as married/RDP. Filing separate California
            returns, both spouses itemize or both take the California standard deduction, even if one of them itemizes less than their
            standard deduction, whatever they do on their federal returns.
          </p>
          <InApp>
            a separate return in California isn't finished yet, nor the return of a registered domestic partner with a home in California, Nevada
            or Washington, as the app doesn't prepare Form 8958: the return says so. Its California
            deduction already follows this rule: with both separate returns here, the app takes whichever deducts more for the two of you
            together (once both returns can be worked out, it works out your California returns both ways and keeps whichever costs the two of
            you less); with only yours, Personal info asks whether your spouse itemizes on their California return.
          </InApp>
        </>
      ),
    },
    {
      id: "new-york",
      title: "New York's Form IT-201",
      body: (
        <>
          <p>
            A full-year resident of New York State files Form IT-201 with the Department of Taxation and Finance, by the same April 15 deadline. It
            starts from the federal AGI. New York adds interest on other states' bonds, and subtracts what it doesn't tax, such as social security
            benefits, interest on U.S. bonds and New York State, local and federal government pensions (not a government 457 deferred compensation
            plan, or the part of a pension from a supplemental annuity funded through salary reduction, unless the Tax Department lists the plan as
            a local government plan, such as the New York City Teachers' Retirement System's 403(b) plan). Someone 59½ or older can exclude up to
            $20,000 of their own qualifying pension, annuity and IRA income, which Income asks for (someone who turned 59½ during the year, the
            part received after that day): a pension's periodic payments, an IRA's payments, lump sums included, and periodic distributions from a
            401(k), a 403(b) an employer bought, a government 457 plan or a cafeteria plan, but not a lump sum from one of those plans, an annuity
            bought with your own money, payments to a former spouse under a QDRO, a direct rollover to a Roth IRA or a Roth account,
            or employer contributions made Roth (code G on Form 1099-R), which stay taxed, unless a government plan whose pension New York
            subtracts on line 26 (of New York State or a New York local government, certain New York public authorities, the federal
            government, a U.S. territory or possession, or the District of Columbia) made the rollover: that is subtracted on line 26, and
            Income asks how much of box 2a it
            is, kept apart from the government pension you enter (an amount left empty is never taken as 0). Counting an in-plan Roth rollover
            in such a plan there, and keeping such a plan's employer contributions made Roth taxed, is Taxi's reading: New York hasn't ruled on
            either. Pension or IRA income received as a beneficiary (code 4 on Form 1099-R) counts by the person who died, whatever your own age:
            Income asks when they turned 59½, or would have, the part of it that qualifies, and where it can change the exclusion, your share of
            what they left to all their beneficiaries and any exclusion they took on their own New York return that year. Your exclusion on it is
            your share of their $20,000 less what they took, and your own and theirs together stay within $20,000. A government pension you
            received as a beneficiary goes on line 26, as your own would: Taxi takes line 26 off your pension and IRA income as a whole, not off
            your own or what you inherited first, and each qualifying amount you enter leaves it out. Taxi keeps your answers only, nothing about
            the person who died, and doesn't prepare the New York return of someone with such income from more than one person (unless all their
            pension and IRA income is a government pension on line 26). A qualifying amount more than what it is part of, or the qualifying
            amounts together more than what line 26 leaves, stops the return until it is corrected. Someone who turned 59½ during the year and
            answered the earlier question, the income received after that day, is asked
            again for the qualifying part, and their return doesn't print until it is answered. Contributions to New York's 529
            college savings program
            are subtracted too: up to $5,000, or $10,000 on a joint return whichever spouse put the money in.
          </p>
          <p>
            New York has its own standard deduction ($8,000, or $16,050 jointly) and its own tax rates, from 4% to 10.9%. A resident of New York
            City also pays the New York City income tax on the same return, and a resident of Yonkers a surcharge. A family with children can get
            the Empire State child credit, and a worker with a low income the New York State and New York City earned income credits; they are paid
            even with no tax to pay.
          </p>
          <p>
            Instead of the standard deduction, a New York return can itemize on Form IT-196 when that is more, whatever the federal return does.
            Form IT-196 takes the STAR credit and other New York property tax credits and rebates received in the year off the real estate taxes
            (line 6), adds real estate taxes paid to another country (line 8), and takes back the long-term care insurance premiums in the medical
            expenses that the federal return deducted (line 41, subtraction F). New York's long-term care insurance credit (Form IT-249) is 20% of
            the premiums for a qualified policy, up to $1,500, when New York AGI is under $250,000.
            But a husband and wife who are both required to file New York returns, filing them separately or as a head of household, may itemize
            only if both of them do, unless one of them is a head of household considered unmarried under IRC 7703(b) (they lived apart from the
            other for the last 6 months of the year and paid over half the cost of the home their child lived in): then each takes the larger. The
            college tuition credit (Form IT-272) is 4% of the undergraduate tuition paid for each student (you, your spouse and each dependent you
            claim), up to $10,000 a student, or the tuition up to $200 when the total is under $5,000; it is paid even with no tax to pay. On a
            separate return, it counts only the tuition you paid, for yourself, your spouse or a dependent you claim.
          </p>
          <InApp>
            When you itemize, Deductions asks for the real estate taxes you paid to another country. It asks for your STAR credits and other
            New York property tax credits and rebates when you entered real estate taxes, and for the long-term care insurance premiums in
            your medical expenses when they are over the federal floor, each only when Form IT-196 could be more than the standard deduction
            without them, and whatever Form IT-196 comes to with a federal AGI over the amount where New York limits itemized deductions (line
            40), or when you and your spouse don't file jointly and your spouse's New York return is prepared here, unless one of you is a head
            of household considered unmarried under IRC 7703(b) (the two of you itemize or neither does). Premiums more than your medical expenses stop the New York return until you correct them. Taxi doesn't prepare
            Form IT-249: Finish and the worksheet name it when premiums are taken off. Taxi used to leave all three out of Form IT-196: if you
            printed a New York return with any of them, print it again, as line 34 of Form IT-201 and the refund or amount owed can change.
            The 2025 Form IT-196 Taxi prints leaves line 8 blank, though line 9 includes it: write the foreign real estate tax there, with
            "Foreign real estate tax" as its type, before you sign. The 2026 form prints both.
          </InApp>
          <InApp>
            Married and not filing jointly, Credits asks the tuition you paid for your spouse's courses (0 until you answer it). Filing
            separately, or as a head of household married to a nonresident alien, when your spouse's New York return isn't prepared here (their
            return isn't in the year, or their state on December 31 isn't New York: Taxi never prepares Form IT-203, the return of a nonresident
            or a part-year resident) and your New York itemized deductions are more than the standard deduction, Deductions asks whether the
            spouse is required to file a New York return and whether they itemize on it, or files as a head of household considered unmarried
            under IRC 7703(b): if they are required to file and take the New York standard deduction, so does your New York return. It isn't
            asked when your answers, or your spouse's return here, already show that one of you is considered unmarried under IRC 7703(b),
            when each of you takes the larger. Taxi refuses the head of household answer when your spouse's return is in the year, or you
            answered that your spouse was a nonresident alien, who can't file as head of household. Your federal return's choice doesn't decide New York's, and
            the answer changes nothing on your federal return. Filing separately with both returns prepared here and both of you in New York,
            unless either of you is considered unmarried under IRC 7703(b), both itemize or neither does, whichever costs the two of you less.
          </InApp>
          <InApp>
            Taxi used to leave out of the college tuition credit what a married person not filing jointly paid for the spouse's courses. It also
            used to choose New York's deduction without the rule that both spouses itemize or neither does: a head of household married to a
            nonresident alien whose spouse's return isn't here, and a married filer not filing jointly whose spouse's return is here but who
            doesn't live in New York, took the larger deduction; filing separately with the spouse's return not here, the New York return took
            the federal return's choice; and with both returns here and both of you in New York, when one of you is a head of household
            considered unmarried under IRC 7703(b), the spouse filing separately followed the choice for both of you, when each of you takes the
            larger. If you printed such a 2025 or 2026 New York return before this changed, answer the new questions and print it again: on
            Personal info, whether you and your spouse lived apart all of the last 6 months of the year (a married head of household with a
            child), on Credits, the tuition you paid for your spouse's courses, and on Deductions, when your New York itemized deductions are
            more than the standard deduction, whether your spouse is required to file a New York return. Line 68 and the refund can be higher,
            and line 34 higher or lower, with the tax and the refund or amount owed after it. If you already mailed it and they differ, New York
            corrects a return already filed with Form IT-201-X, the amended resident return, which Taxi doesn't prepare.
          </InApp>
          <p>
            Each W-2 goes on Form IT-2 with the return, instead of the W-2 itself, and each 1099-R with New York tax withheld on Form IT-1099-R,
            every amount in whole dollars: cents under 50 left out, 50 cents or more rounded up. The New York State, New York City and Yonkers tax
            withheld (lines 72 to 74) are the totals of those entries, and of the tax withheld on any Forms 1099-G and W-2G, which Taxi doesn't
            take. No New York form takes New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC. A self-employed person with more than $50,000
            of earnings in New York City or the counties near it ($150,000 from 2026, in each of the two zones) also pays the MCTMT, a tax
            for the region's public transit.
          </p>
          <InApp>
            When a 1099-INT, 1099-DIV or 1099-NEC shows New York tax withheld, Taxi says so on the New York return instead of claiming it: check
            with the payer whether it was paid to New York.
          </InApp>
          <InApp>
            Taxi used to write the amounts of a W-2 or 1099-R on Forms IT-2 and IT-1099-R with their cents and a decimal point of its own, before
            the ".00" printed on the form, and to round the total of the tax withheld with its cents on lines 72 to 74. If you printed a 2025 New
            York return with a W-2 or 1099-R that has cents before this changed, print it again: each of those amounts is now in whole dollars,
            and lines 72 to 74 can be a few dollars different when a line takes two or more amounts with cents, and the refund or amount you owe
            (lines 76 to 80) with them. If you already mailed it and lines 72 to 80 differ, New York corrects a return already filed with Form
            IT-201-X, the amended resident return, which Taxi doesn't prepare.
          </InApp>
          <InApp>
            Taxi also used to add New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC to line 72, whether or not any amount had cents. It
            no longer does, and such a return isn't printed: Taxi says so instead. If a 2025 New York return you printed earlier had that tax,
            check with the payer whether it was paid to New York; if you already mailed it, its line 72 included that amount.
          </InApp>
          <p>
            A New York City resident who claims a dependent can get the New York City income tax elimination credit (Form IT-270): it takes away
            the New York City tax left after the other credits, for a federal AGI no more than $5,000 over a threshold set by the filing status and
            the number of dependents, investment income of $10,000 or less, and no New York City or New York State pass-through entity tax credit
            claimed. Over the threshold, the credit is a share of that tax: line 5 of the form, $5,000 less the amount over, divided by 5,000, as a
            decimal rounded to the fourth place.
          </p>
          <InApp>
            Form IT-270's line 5 is printed with all four decimals, as the form asks: 0.6686, or 1.0000 when the whole credit applies. If you
            printed a 2025 US return with Form IT-270 before this changed, its line 5 is rounded to two decimals (0.67 for 0.6686, or 1 for
            0.9986): print it again. The credit on line 11 doesn't change.
          </InApp>
          <InApp>
            Taxi also used to write what you paid for a qualifying person's care on line 3 of Form IT-216 with its cents and a decimal point of
            its own, before the ".00" printed on the form, so $3,000.50 read 3000.50 .00. Each person's amount is now in whole dollars, line 3a
            is their total, and line 23, which only a New York City resident with federal AGI of $30,000 or less fills in, is the total
            for the persons under 4, so Taxi no longer asks what you paid for children under 4. If you
            printed a 2025 New York return with Form IT-216 and care paid with cents before this changed, print it again: lines 3a and 23 can be
            a few dollars different when two or more people's care had cents, and the care credits after them (lines 14, 24 and 25, and line 64
            of Form IT-201) with them. If you already mailed it and those lines differ, a return already filed is corrected
            with Form IT-201-X, New York's amended resident return, which Taxi doesn't prepare.
          </InApp>
          <InApp>
            A 2026 New York return prints on the nine 2026 forms the Department of Taxation and Finance has put out, each that your return
            needs: Form IT-196 (itemized deductions), IT-225 (New York's modifications, for the qualified tips subtracted on Form IT-201, line
            31), IT-213, IT-215, IT-216, IT-270 and IT-272 (the credits), and IT-2 and IT-1099-R (your W-2s and 1099-Rs), in whole dollars.
            Form IT-201 itself isn't out for 2026 yet: <b>Finish</b> names it as not out yet, the return isn't ready to file, and Taxi adds it
            once it is out. On the 2026 forms Taxi also prints what it left to you on 2025's: on Form IT-215, line 3 (Yes on a separate return),
            line 4's Full-time student and Person with disability boxes as on Schedule EIC, and line 8, your business income from Earned Income
            Credit Worksheet B; on Form IT-216, New York's own credit on its 2026 lines, with its New York City lines only when you qualify for
            the city's credit; on Form IT-270, Part 1's answers; on Form IT-272, each student in Part 1, and your spouse's name on a separate
            return; on Form IT-196, line 48 as 0 and the box above line 40; on Form IT-2, box 12a with code W (your employer's contributions to
            a health savings account); and a Form IT-1099-R record for a 1099-R with only New York City or Yonkers tax withheld. A seventh child
            on Form IT-213, a sixth qualifying individual on Form IT-216 and a fourth student on Form IT-272 are listed on the worksheet, for
            Form IT-213-ATT, the separate sheet or the statement each form asks for. The relationship of a grandchild, niece or nephew on Form
            IT-215, line 4, is left for you to write, as on Schedule EIC.
          </InApp>
          <InApp>
            On the 2025 Form IT-216, line 13, the New York State limitation decimal for your New York AGI, is printed with the three decimals of the
            limitation table in the form's instructions: 1.100, 1.099, 1.000 or 0.476. If you printed a 2025 US return with Form IT-216 before
            this changed, its line 13 is rounded to two decimals (1.10 for 1.099, 0.48 for 0.476, or 1 for 1.000): print it again. The credit on
            line 14 doesn't change, as it was always worked out with all three.
          </InApp>
        </>
      ),
    },
    {
      id: "living-in-canada",
      title: "Living in Canada: both returns",
      body: (
        <>
          <p>
            The United States taxes its citizens wherever they live, so a U.S. citizen living in Canada files a US return as well as the Canadian
            one, both on their worldwide income. Canada taxes the Canadian income first; the United States then gives a foreign tax credit for the
            Canadian income tax on it (Form 1116), up to the US tax on that income, so most people in Canada owe little or no US tax. Canadian tax
            not credited carries back one year and forward ten. Instead of the credit, the foreign earned income exclusion (Form 2555) can leave up
            to $130,000 of wages earned abroad out of US income; it stays chosen, and after revoking it you can't choose it again for five years
            without the IRS's consent. While it is claimed there is no earned income credit or additional child tax credit, and the excluded wages
            don't count as earned income for the child care credit or as compensation for an IRA. Someone who lives in Canada and works in the United States files both too: the United States taxes the US
            wages, and Canada credits the US tax on them.
          </p>
          <p>
            Amounts go in US dollars on the US return: the IRS's yearly average for 2025 is 1.398 Canadian dollars to the US dollar. Accounts outside
            the United States are reported on Schedule B, and when their total was over $10,000 at any time of the year, on FinCEN Form 114 (the
            FBAR), filed online apart from the return; larger foreign assets also need Form 8938. Canadian mutual funds and ETFs are passive foreign
            investment companies for the United States (Form 8621 for each).
          </p>
          <InApp>
            start the year for both countries on Returns. On the US return, choose Outside the United States for the state: Income asks about your
            Canadian wages, interest and dividends and the Canadian tax on them, and the return gives the foreign tax credit on Form 1116 (passive
            and general categories, printed filled in), or the exclusion on Form 2555 if you choose it. Finish shows a hint when the other way
            would cost less this year: on a joint return, for each spouse's wages. Income offers each return's amounts from the other (Use these amounts).
            On the US return they are converted at the IRS's yearly average for the year, which the IRS posts after the year ends: until it is
            out, the panel brings nothing over and says why. A spouse who isn't a U.S. citizen or resident
            lets you file as head of household with a qualifying person; the net investment income tax then starts at married filing separately's
            $125,000 of modified AGI, not $200,000 (Form 8960 instructions, line 14). Canadian pensions, RRSP and RRIF withdrawals, CPP and OAS, Canadian funds,
            self-employment abroad and income from a third country aren't worked out: the return says so. Wages are from where the work is
            done, so a Canadian employer's wages for days you worked in the United States are U.S. income, which Form 1116 and Form 2555 count
            apart from your foreign wages: where your Canadian wages go on either form, Income asks whether part of yours were, each spouse
            about their own, and Taxi doesn't split them yet, so a Yes is said on the return. Living outside the United States, a sale's gain
            is foreign income on Form 1116 if you sold while your tax home was outside the United States and paid foreign tax of at least
            10% of it, a loss can be too, and Taxi doesn't take Canada's tax on gains: sales on a 1099-B aren't worked out yet for someone
            living outside the United States, and the return says so. With Form 1116, Credits asks each adult whether they have an overall
            foreign loss, separate limitation loss or overall domestic loss account from an earlier year: part of the year's income is then
            treated as from the other source on line 16, which Taxi doesn't work out, nor a net loss from U.S. sources, which line 16 allocates
            among the categories; the return says so. From 2026, the cash gifts you deduct without itemizing (Form 1040, line 12f) come off
            your U.S. income only: gifts larger than what is left of it after its share of the deductions make such a loss, even with no U.S.
            income at all. Finish names Form 1116's statements: the deductions on lines 3a and 3b, and how the Canadian amounts were
            converted into US dollars. Canada's tax on U.S. interest and dividends isn't credited, and the additional
            credit the treaty can give a U.S. citizen living in Canada for it (the worksheet in Pub. 514) isn't worked out; dividends on a
            1099-DIV from a corporation outside the United States are counted as U.S. income, which can leave the credit smaller. Form 2555's
            tests both need a tax home outside the United States (none while your abode is in the United States), and only a U.S. citizen,
            or a resident alien who is a citizen or national of a treaty country, can use the bona fide residence test. The exclusion stays
            chosen until revoked: someone with wages from work abroad who claimed it for an earlier year and doesn't claim it now is asked,
            and Finish names the statement that revokes it.
          </InApp>
          <p>
            Someone who moves to or from the United States during the year, and is a U.S. citizen or resident alien all year, still reports the
            whole year's worldwide income, the income from Canada of the months before or after the move included, and credits Canada's tax on
            it on Form 1116. The earned income credit needs a main home in the United States (the 50 states and the District of Columbia) for more
            than half the year without a qualifying child, and a child who lived with you in the United States for more than half of it; a trip
            abroad isn't living there, and a member of the U.S. military on extended active duty abroad counts as living in the United States.
            The foreign earned income exclusion's qualifying period ends, or starts, with the move: a qualifying period of part of the year,
            whose exclusion is prorated by its days.
          </p>
          <InApp>
            someone in a state on December 31 chooses that state, and Personal info asks whether they lived outside the United States for part of
            the year. With Yes, Income asks about their income from Canada for the whole year, and the earned income credit asks where their main
            home was and a child's months with them in the United States, as for someone living abroad; Canada's funds, pensions and other
            countries' income are refused as for someone living abroad, and so is self-employment while they lived abroad (Income asks), and
            1099-B sales made while they lived abroad (Income asks). Taxi's Massachusetts, New Jersey and Pennsylvania returns take wages from
            Forms W-2 alone, so they refuse a Canadian employer's wages. The foreign earned income exclusion is refused: its qualifying period
            ends at the move, so it is a qualifying period of part of the year, which Taxi doesn't work out. Someone living outside the United
            States on December 31 who claims the exclusion, or has 1099-B sales, is asked whether they lived in the United States for part of the year: a
            Yes refuses the exclusion the same way, and Income then asks whether any 1099-B sale was made while they lived abroad.
          </InApp>
          <InApp>
            Taxi used to take anyone in a state on December 31 as having lived in the United States all year: it gave the earned income credit
            without asking about the main home or a child's months in the United States, and had nowhere to enter income from Canada of the
            months before a move. For someone outside the United States on December 31 who had lived in the United States for part of the year,
            it applied a whole year's exclusion (365 days) on Form 2555 instead of refusing it. It also gave no earned income credit for a child
            born, who died, or adopted or placed during the year, when your main home wasn't in the United States for more than half of it. If
            you printed a US return before this changed and lived in the United States for only part of the year, or had such a child while
            living abroad, answer the new questions and print it again: the income, the exclusion, the foreign tax credit, the earned income
            credit and the refund or amount owed can change. A return already filed is corrected with Form 1040-X, which Taxi doesn't prepare.
          </InApp>
          <InApp>
            pay you received as an employee of the U.S. Government (a federal agency, an embassy or consulate, the armed forces, or a military
            exchange, commissary or club) isn't foreign earned income and can't be excluded. When you claim the exclusion, Income asks whether any
            of those wages are such pay; Taxi doesn't separate it from other wages, so a Yes is refused, and if all your wages from work in Canada
            are such pay, answer No to excluding them. Someone paid by a private company under a contract with the U.S. Government answers No;
            someone on a personal services contract directly with a U.S. agency or embassy is usually its employee and answers Yes. Taxi also doesn't work out the
            exclusion on a return that deducts qualified tips or overtime (Schedule 1-A), even when the tips or overtime aren't the excluded pay:
            the return says so.
          </InApp>
          <p>
            The alternative minimum tax has a foreign tax credit of its own (Form 6251, line 8), needed only when the AMT worked out before
            it (line 7) is more than the regular tax less the foreign tax credit (line 10). With the credit taken without Form 1116, it is the
            credit of Schedule 3, line 1; otherwise it is figured on a second Form 1116, for the AMT. With Form 2555, line 7 comes from the
            instructions' Foreign Earned Income Tax Worksheet, which taxes the rest of your income at the AMT rates it would have with the
            excluded income included.
          </p>
          <InApp>
            with Form 1116, a return whose Form 6251 line 7 is more than line 10 isn't worked out, because Taxi doesn't prepare the Form 1116
            for the AMT: the return says so, even when the AMT would come to nothing. When line 7 is at most line 10, line 8 is blank and there
            is no AMT. With the credit taken without Form 1116, line 8 is Schedule 3, line 1. With Form 2555, line 7 is the worksheet's, and
            an AMT to pay with the exclusion isn't worked out either. Taxi used to take line 8 with Form 1116 as Schedule 3, line 1, and line 7
            with Form 2555 without the worksheet, so a 2025 return it printed with either could leave out an AMT that was due (Taxi printed
            such returns only with no AMT, and without Form 6251): if you printed such a return before this changed, open it again. If it now says it
            isn't worked out, fill in Form 6251 by the IRS's instructions for lines 7 and 8 to see whether an AMT is due. A return already filed
            is corrected with Form 1040-X, which Taxi doesn't prepare.
          </InApp>
          <InApp>
            foreign tax on Forms 1099-DIV and 1099-INT of $300 or less ($600 jointly) is a credit without Form 1116 only when all the income from
            outside the United States is interest and dividends on Forms 1099 (the election also takes some other statements, such as a Schedule
            K-1 or K-3, which Taxi doesn't). Canadian wages (a W-2's wages for work in Canada too), and
            interest or dividends paid in Canada, on either spouse's part of a joint return, mean Form 1116 for that tax, which Taxi prepares only
            for Canadian tax: the return says so. Someone living in the United States with such tax is asked whether they had other income from
            outside the United States, such as wages for days worked abroad, interest from a bank account abroad, or rent or a pension from
            abroad.
          </InApp>
        </>
      ),
    },
    {
      id: "ssn",
      title: "The social security number",
      body: (
        <>
          <p>
            Each person on the return, and each dependant, needs a social security number or another taxpayer identification number. Some credits and
            deductions need a social security number valid for work, issued by the due date of the return (including extensions): an ITIN isn't
            one, and neither is a card marked "Not Valid for Employment". Taxi never asks for the number: you write it on the paper return. See also{" "}
            <DocLink to="glossary">the glossary</DocLink>.
          </p>
          <p>
            If you don't have and can't get a social security number, you can file with an IRS individual taxpayer identification number
            (ITIN). If you don't have one yet, you apply with Form W-7. It is attached to the front of your paper return, and the whole
            package is mailed to the IRS's ITIN Operation in Austin, Texas, instead of the usual address. You can also apply in person at
            some IRS offices, or through an IRS acceptance agent.
          </p>
          <p>
            An ITIN that isn't used on a federal return for three years in a row expires, and is renewed with Form W-7 sent with the return.
            The credit for other dependents needs a social security number, an ITIN or an adoption taxpayer identification number (ATIN) for
            the dependant, and a social security number or an ITIN for you (and your spouse, filing jointly), issued by the return's due
            date; an ITIN applied for by then counts once the IRS issues it. The child tax credit needs a social security number valid for
            work for the child and for you; filing jointly, one of you is enough, and the other needs a social security number or an ITIN.
            For 2025, the American opportunity credit needs a social security number or an ITIN for you (and your spouse, filing jointly)
            and a social security number, an ITIN or an ATIN for the student, and the lifetime learning credit only the student's, issued by
            the return's due date in the same way. If someone can claim you as a dependent, you claim no one, so your return counts no
            dependant's education expenses.
          </p>
          <InApp>
            when someone on the return, or a dependant, has no social security number valid for employment, Personal info asks which number
            the IRS knows them by instead: a social security number that isn't valid for employment, an ITIN, an expired ITIN renewed with
            Form W-7, none yet (applying with Form W-7), an ATIN for a dependant, or none of these. It never asks for the number or keeps
            it: you write it on the return. Finish and the worksheet name Form W-7 for each person applying or renewing, with the ITIN
            Operation's address in place of the usual one, and the return's credits follow the rules above. Which number a person has is
            never listed on the worksheet. Finish says when an education credit is left out for a number missing, and which one rests on
            an ITIN applied for or renewed; a dependant's lifetime learning credit that rests on an ITIN applied for or renewed, with
            nothing else claimed for them, isn't worked out.
          </InApp>
          <InApp>
            Taxi used to give the education credits for a student with no social security number, ITIN or ATIN, the American opportunity
            credit when you, or your spouse filing jointly, had neither a social security number nor an ITIN, and a dependant's education
            credit on the return of someone who can be claimed as a dependent. If you printed a 2025 US return with Form 8863 before this
            changed and any of these was yours, print it again: Form 8863, Schedule 3 line 3 and Form 1040 line 29 can be lower or gone,
            and the refund smaller. If you already mailed it, a return already filed is corrected with Form 1040-X, which Taxi doesn't
            prepare.
          </InApp>
        </>
      ),
    },
    {
      id: "died",
      title: "Someone who has died",
      body: (
        <>
          <p>
            A return for someone who has died before it was filed has the Deceased box and the date of death on Form 1040, and is signed by
            whoever files it for them: a surviving spouse, a personal representative, or both. Form 1310 isn't needed when a surviving
            spouse files a joint return, or when a court-appointed or certified personal representative files the original return with a
            copy of the court certificate attached. Otherwise, the person claiming the refund attaches it to the return.
          </p>
          <InApp>personal info asks of each adult whether they have died, in the year or after it, before the return was filed: the app doesn't prepare such a return yet, and says so.</InApp>
        </>
      ),
    },
    {
      id: "marketplace",
      title: "Marketplace health coverage (Form 1095-A)",
      body: (
        <>
          <p>
            Health coverage from the Marketplace comes with Form 1095-A. When advance payments of the premium tax credit were made for it
            (Part III, column C), the return must include Form 8962, which reconciles them. Without them, Form 8962 is needed only to take
            the credit. If someone claims you as a dependent, they file Form 8962 for your coverage.
          </p>
          <InApp>credits asks about Marketplace coverage, except of someone who can be claimed as a dependent. With advance payments, the return says it must include Form 8962, which the app doesn't prepare yet; without them, the return doesn't claim the credit and says so, and it prints.</InApp>
        </>
      ),
    },
    {
      id: "digital-assets",
      title: "Digital assets",
      body: (
        <>
          <p>
            Page 1 of Form 1040 asks whether, at any time in the year, you received a digital asset (as a reward, award, or payment for
            property or services) or sold, exchanged or otherwise disposed of one. Digital assets include cryptocurrencies, stablecoins and
            NFTs. Only holding them, moving them between your own wallets or accounts, or buying them with dollars doesn't count, and the
            question is never left unanswered. A sale or exchange goes on Form 8949 and Schedule D; income such as staking, mining or a hard
            fork goes on Schedule 1, line 8v; digital assets paid as wages are already in box 1 of the W-2, and those received in a business
            are business income. One given as a gift may need Form 709, the gift tax return, which isn't part of the income tax return.
          </p>
          <InApp>income asks the question in the form's words, and Form 1040 shows your answer. When it is Yes, it asks what happened: a sale or other disposal, and staking, mining, a hard fork, a reward or an award outside a business, aren't worked out yet and the return says so; a gift names Form 709; wages and business income are already where you enter them.</InApp>
        </>
      ),
    },
    {
      id: "state-returns",
      title: "State returns",
      body: (
        <>
          <p>
            A state's resident return is for someone who lived in the state all year. Someone who moved in or out during the year files its
            part-year return, and someone who lived elsewhere its nonresident return. Income another state taxes (wages earned there, say) may
            give a credit for tax paid to that state on the resident return, unless an agreement between the two states (reciprocity) leaves
            the wages to the state you live in. Each state has its own filing requirement, and its own rules for spouses: many follow the
            federal return, joint or separate.
          </p>
          <InApp>
            a state's return is prepared beside the federal one for a full-year resident of a state whose rules Taxi has for the year: its result
            and its refund or amount owed are on the summary and on <b>Finish</b>, and its forms print after the federal ones (North Carolina's and
            Massachusetts's are listed instead), with where to mail them. The state tax withheld on your W-2s (boxes 15 to 17) and the state boxes of your 1099s goes to the state you lived in on
            December 31, except New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC: no New York form takes it, so the New York return
            says so instead, and isn't printed (check with the payer whether it was paid to New York). Taxi asks whether you lived in that state all year, and the return says what it doesn't prepare, and isn't printed,
            when you or your spouse didn't (the state's part-year or nonresident return); when a W-2 or 1099 shows state tax withheld for another
            state, or for no state named (the credit for tax paid to another state); or when a couple filing jointly lived in two states on
            December 31. From 2026, a state's return (California's and New York's included, each with its own 2026 rules) also stops at a W-2
            with wages for another state, or for no state named (and names any reciprocity agreement), and for a state whose rules in Taxi say
            when its filing requirement asks for your return, Finish says so when it doesn't: you file it to get back tax withheld, or, when it
            shows tax due, to pay that tax, which you owe all the same. A state's form for the year can
            come out after its rules: <b>Finish</b> then names it as not out yet, by the agency that publishes it, and the download holds the forms
            that are out and the worksheet. Until every form is out, Finish and the worksheet don't say how to file the state's return or where to
            mail it. Finish still says what Taxi leaves out of the return that can change its amounts, and the worksheet still gives the state's
            notes on your return, with any steps they name. From 2026, box 20 of a W-2, the locality, is kept as printed for any place (a
            Pennsylvania municipality or school district, say); Taxi works out New York City's and Yonkers' tax only.
          </InApp>
        </>
      ),
    },
    {
      id: "ohio",
      title: "Ohio's Form IT 1040",
      body: (
        <>
          <p>
            A full-year resident of Ohio generally files Form IT 1040 with the Ohio Department of Taxation, by the same April 15 deadline.
            It starts from the federal AGI. Ohio adds interest on other states' bonds (not on Ohio's or the U.S. territories'), and deducts
            what it doesn't tax, such as social
            security benefits, interest on U.S. bonds, military pay earned while stationed outside Ohio and military retirement pay,
            contributions to a 529 college savings plan (up to $4,000 a year for each beneficiary) and medical and health care expenses it
            allows. Business income, such as a Schedule C profit, is deducted up to $250,000 ($125,000 married filing separately), and what
            is left over the deduction is taxed at 3%.
          </p>
          <p>
            Each filer (unless someone else can claim them as a dependent), a spouse on a joint return and each dependent has an exemption
            ($2,400, $2,150 or $1,900 for 2026, the more the income the less, and none at a modified AGI of $500,000 or more). For 2026 the
            tax on the rest is $332 plus 2.75% of the amount over $26,050, and none up to $26,050. Ohio's credits include the retirement
            income, senior citizen, child and dependent care, exemption, joint filing and earned income credits; they lower the tax but
            aren't paid out beyond it. A couple who file a joint federal return file a joint IT 1040.
          </p>
          <p>
            Many Ohio school districts tax the income of the people who live there, on a separate return, Form SD 100, filed with the
            department. Many Ohio cities and villages tax wages and business profits too, on a return filed with the city or village, or
            with the agency that collects its tax, such as the Regional Income Tax Agency (RITA) or the Central Collection Agency (CCA).
          </p>
          <InApp>
            For 2026, for a full-year Ohio resident, Taxi prepares Form IT 1040 with the Schedules of Adjustments, Business Income, Credits, Dependents and Ohio Withholding. It
            works out the tax from your federal AGI, with Ohio's deductions for social security, U.S. bond interest, military pay and
            retirement, 529 contributions and medical expenses, and the retirement income, senior citizen, child care, exemption, joint
            filing and earned income credits. It asks, on Income, Deductions and Credits, what your Ohio return needs and what it can't
            handle: with tax-exempt interest, how much of it is from Ohio's or U.S. territories' bonds, which Ohio doesn't add on the
            Schedule of Adjustments' line 1, and the worksheet asks you to check an answer given before Taxi named the territories' bonds. It doesn't prepare a part-year or nonresident return, the resident credit for tax paid to another state (Form IT RC),
            the business income of a business you own through a partnership or corporation, or credits claimed with a certificate, and it
            stops if you took a lump sum credit on an earlier return, or if a pension from a nonqualified deferred compensation plan or a
            nongovernmental 457 plan on a W-2 could change the retirement income credit: the return says so, and isn't printed. Nor does it
            make this year's lump sum retirement or lump sum distribution election, or work out the interest penalty for underpaid estimated
            tax (Form IT/SD 2210): the worksheet names both, before Ohio's 2026 forms are out too. It tells you about, but doesn't prepare, the school district income tax return
            (Form SD 100) and your city's or village's income tax return. Ohio's 2026 forms aren't out yet: <b>Finish</b> names Form IT 1040 as not
            out yet, by the Ohio Department of Taxation, and the worksheet holds its lines.
          </InApp>
        </>
      ),
    },
    {
      id: "washington-capital-gains",
      title: "Washington's capital gains excise tax",
      body: (
        <>
          <p>
            Washington has no income tax on wages and interest, but it taxes long-term capital gains on its own return, the capital gains excise
            tax return. The tax is 7% of a year's taxable Washington capital gains, what is left over a standard deduction ($290,000 for 2026),
            and 9.9% on the part over $1 million. There is one deduction per person, or one for a married couple or state registered domestic
            partners together. Gains from real estate, retirement accounts and a few other assets don't count. For stocks, bonds and funds, only
            sales made while Washington was home count, and losses from sales made before moving there aren't subtracted. The return is due with
            the federal return and is filed online with the Washington Department of Revenue. Anyone who asks for an extension or makes a
            payment files one too.
          </p>
          <InApp>
            Taxi doesn't prepare it. For a Washington resident, from 2026, Taxi compares the long-term capital gains on Schedule D, line 15 with
            the deduction, and <b>Finish</b> and the worksheet say when the return is due, or may be (with a loss carried over from earlier
            years, or a spouse who lived in another state); the federal return still prints. Taxi doesn't know a state registered domestic
            partner's gains, or which sales were made before a move. If either applies, work out Washington's figure yourself.
          </InApp>
        </>
      ),
    },
    {
      id: "pennsylvania",
      title: "Pennsylvania's PA-40",
      body: (
        <>
          <p>
            Pennsylvania doesn't start from the federal return. Its PA-40 taxes eight classes of income it defines itself, among them
            compensation (box 16 of a W-2, with 401(k) contributions, tips and overtime), interest (other states' bond interest too), dividends
            with capital gain distributions, business income and gains on sales, at one rate (3.07% for 2026), with no standard deduction,
            exemptions or itemized deductions. It doesn't tax interest from Pennsylvania's own bonds and the U.S. Government's (PA Schedule A,
            lines 6 and 7), nor, as federal law lets no state tax it, from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern
            Mariana Islands or American Samoa (its bonds issued after October 16, 2004, and its industrial development bonds), which Taxi takes
            off on line 8 as interest on U.S. territory obligations. A loss in one class reduces no other, and one spouse's loss never reduces the other's income.
            Social security, retirement benefits received after retiring under an employer's plan and IRA distributions from age 59½ aren't
            taxed. Tax forgiveness (Schedule SP) cancels some or all of the tax at low incomes, counting the income Pennsylvania doesn't tax
            too; the child and dependent care credit (Schedule DC) is worked out at the federal percentages of 2022, for someone who gets the
            federal credit; and the Working Pennsylvanians Tax Credit, 10% of the federal earned income credit, is worked out by the
            Department of Revenue itself. A resident with wages or self-employment income also files a local earned income tax return with
            the local tax collector, outside Philadelphia; a Philadelphia resident owes the City's Wage Tax and School Income Tax instead.
          </p>
          <InApp>
            For 2026, for a full-year Pennsylvania resident, Taxi prepares the PA-40 with the federal return, including tax forgiveness (Schedule SP), the child and dependent care credit, and the 529, ABLE,
            HSA and student loan deductions. It doesn't prepare part-year or nonresident returns, the credit for tax paid to another state,
            unreimbursed employee expenses or restricted tax credits, and says so. It only estimates the Working Pennsylvanians Tax Credit,
            beside the return, as the Department works it out. With tax-exempt interest (box 8 of a 1099-INT), <b>Income</b> asks how much
            of it is from Pennsylvania's bonds and how much from U.S. territories' bonds: Taxi takes both off PA Schedule A (lines 6 and 8),
            and counts both for tax forgiveness, as Schedule SP requires. A return started before Taxi asked about the territories' bonds
            has that question left to answer on Income, and Finish waits for it. Taxi tells you about, but doesn't prepare, the local earned income tax return
            you file with your local tax collector, and Philadelphia's Wage, School Income and Net Profits Taxes: it asks whether you lived in
            Philadelphia. Until the Department of Revenue publishes the 2026 PA-40 (expected from late January 2027), <b>Finish</b> names it as
            not out yet.
          </InApp>
        </>
      ),
    },
    {
      id: "new-jersey",
      title: "New Jersey's NJ-1040",
      body: (
        <>
          <p>
            New Jersey doesn't start from the federal return either. Its NJ-1040 taxes the categories of income its law defines, from
            everywhere: wages (box 16 of a W-2, with tips, overtime and contributions to retirement plans other than a 401(k)), interest
            (other states' bond interest too, but not U.S. bonds' or those of the U.S. territories that federal law exempts, such as Puerto
            Rico's and Guam's), dividends,
            business profits, gains on sales with capital gain distributions,
            and pensions and IRA withdrawals, less the contributions New Jersey already taxed. A loss in one category reduces no other, and
            none carries over but a business loss, on Schedule NJ-BUS-2. Social security isn't taxed. There is no standard deduction or itemizing: New Jersey has exemptions ($1,000
            each, more for veterans and dependents), its own medical expense deduction, a property tax deduction or credit for homeowners and
            tenants, and college deductions, and people 62 or older can exclude pensions and other retirement income while their income is
            $150,000 or less. The tax is graduated, from 1.4% to 10.75%, and none is due at or under the filing threshold ($10,000, or
            $20,000 filing jointly or as head of household). Its earned income tax credit is 40% of the federal credit, its child and
            dependent care credit a share of the federal credit, and its Child Tax Credit, for each child 5 or younger, $250 to $1,250 for
            2026.
          </p>
          <InApp>
            For 2026, for a full-year New Jersey resident, Taxi prepares the NJ-1040 with the federal return: New Jersey's own income
            categories, the pension and retirement income exclusions, the exemptions, medical expenses, the property tax deduction or credit,
            the college deductions, and the earned income tax credit, the child and dependent care credit and the Child Tax Credit. It prints
            it on the Division of Taxation's own forms, one digit to a box with the cents in theirs, and never a loss, which the NJ-1040
            doesn't take; on its schedules it prints the totals, and leaves each business's row on NJ-BUS-1 and each sale on NJ-DOP's
            line 1 for you to write, as it does on the NJ-1040 a qualifying widow(er)'s year of their spouse's death (line 5) and, filing
            separately, your spouse's social security number (line 3). It doesn't prepare part-year or nonresident returns, the credit for tax paid to another state (such as New York),
            the shared responsibility payment for months without health coverage, or New Jersey's rarer deductions and credits, and says
            so. Two returns wait for New Jersey to say how it treats them: one whose HSA earned interest, dividends or gains, and one whose
            federal Schedule 3-A pays back part of the earned income credit; Taxi doesn't prepare either yet. Nor does it prepare two returns
            of a married person filing apart from their spouse that New Jersey's instructions leave open: one whose federal earned income
            credit comes from a separation agreement without six months apart, and a married head of household's property tax deduction or
            credit for a home kept with the spouse. Spouses filing apart share the college deductions' limits, so Taxi asks whether a spouse
            whose return it doesn't prepare takes them too. Taxi tells you about, but doesn't prepare, the ANCHOR and Stay NJ property tax
            relief applications, which are filed separately.
          </InApp>
        </>
      ),
    },
    {
      id: "georgia",
      title: "Georgia's Form 500 (2026)",
      body: (
        <>
          <p>
            A full-year Georgia resident files Form 500 with the Georgia Department of Revenue, by the same April 15 deadline, when they must
            file a federal return, have income Georgia taxes that the federal return doesn't, or have more income than Georgia's standard
            deduction, or to get back Georgia tax withheld. Georgia starts from the federal AGI. It adds interest on other states' bonds (not
            on the U.S. territories' bonds that federal law exempts), and subtracts social security benefits, interest on U.S. bonds, Path2College 529 contributions, a retirement income exclusion from age
            62 (up to $35,000, or $65,000 from 65, counting up to $5,000 of earned income), or under 62 for someone permanently and totally
            disabled, a military retirement exclusion under 62, and from 2026 to 2028 up to $1,750 of overtime and up to $1,750 of cash tips
            for each person. It then takes its standard deduction ($15,000, or $30,000 filing jointly, with nothing more at 65 or for
            blindness) or, if you itemize on your federal return, the federal itemized deductions less other states' income taxes and the
            state and local taxes over $10,000 ($5,000 married filing separately), and $5,000 for each dependent, an unborn child with a
            heartbeat at the end of the year included, and taxes the rest at 4.99% for 2026. Its credits include the low income credit (for a
            federal AGI under $20,000), the $300 eligible itemizer credit for each taxpayer who itemizes, half of the federal child and
            dependent care credit and, new for 2026, $250 for each qualifying child under 6; none is paid out beyond the tax. Georgia has no
            earned income credit.
          </p>
          <InApp>
            For 2026, for a full-year Georgia resident, Taxi prepares Form 500 with Schedule 1 and the IND-CR credit forms it needs (202 and
            215), from your federal return, with the adjustments, deductions and credits above. It asks, on Income, Deductions and Credits,
            what your Georgia return needs: with tax-exempt interest, how much of it Georgia doesn't tax, from Georgia's or U.S. territories'
            bonds, and the worksheet asks you to check an answer given before Taxi asked about the territories' bonds. It doesn't prepare a part-year or nonresident return (Schedule 3), the credit for tax paid to
            another state, Georgia's other additions and subtractions, the credits that can only be filed electronically (Schedule 2), other
            IND-CR credits, the low income credit of a married person who doesn't file jointly where it could lower the tax, other states'
            income taxes among state and local taxes over Georgia's limit or cut by the federal limit, a qualifying surviving spouse's state
            and local taxes over $10,000, a joint return's dependent care benefits Taxi can't give to one spouse when either takes a
            retirement exclusion, or cash tips from a job under the Railway Labor Act, and says so; it doesn't work out the penalty for
            underpaid estimated tax (Form 500 UET), which the Department may bill. Until Taxi prints Georgia's 2026 forms, <b>Finish</b> names
            Form 500 by the Georgia Department of Revenue, and the worksheet holds its lines.
          </InApp>
        </>
      ),
    },
    {
      id: "arizona",
      title: "Arizona's Form 140 (2026)",
      body: (
        <>
          <p>
            A full-year Arizona resident files Form 140 with the Arizona Department of Revenue, by the same April 15 deadline, when their gross
            income is more than $16,100 ($32,200 filing jointly, $24,150 as head of household), or to get back Arizona tax withheld. Arizona
            starts from the federal AGI. It adds interest on other states' bonds, and subtracts 25% of the net long-term capital gain on assets
            acquired after 2011, interest on U.S. obligations, up to $2,500 of a U.S. or Arizona government pension for each person, military
            retired pay, social security, pay for active duty or the reserves or National Guard, contributions to 529 plans and ABLE accounts,
            the federal deductions for tips, overtime and seniors, and, new for 2026, child and dependent care expenses over the federal care
            credit. It then takes $2,100 for each person 65 or older and $1,500 for each who is blind, its standard deduction ($16,100, $32,200
            filing jointly, $24,150 as head of household), raised by charitable gifts up to $1,000 ($2,000 filing jointly), or its own
            itemized deductions (the federal ones, with all your medical expenses and at most $10,000 of state and local taxes), and taxes the
            rest at 2.5%. Its credits include the dependent tax credit ($125 for each dependent under 17, $25 for each other one, less above
            $200,000 of federal AGI, or $400,000 filing jointly), the family income tax credit for a low income, and the credit for increased
            excise taxes ($25 a person, at most $100, at a federal AGI up to $12,500, or $25,000 filing jointly or as head of household), the
            only one paid out beyond the tax. Arizona is a community property state, and has no earned income credit.
          </p>
          <InApp>
            For 2026, for a full-year Arizona resident, Taxi prepares Form 140, with Arizona's Schedule A when it changes your itemized deductions, from your federal
            return, and prints them on the Arizona Department of Revenue's own forms. It asks, on Income, Deductions and Credits, what your
            Arizona return needs. Its subtraction for child and dependent care (page 6, line X) is all the care you paid for the people the
            federal credit counts, given and paid in the year, less what your employer's dependent care benefits paid and less the federal
            credit, with no $3,000 or $6,000 limit and no earned income limit: that is Taxi's reading of the new Arizona law, as the Department
            of Revenue hasn't published a worksheet for the line, and Taxi will follow it if it does. Someone claimed as a dependent on another
            person's return doesn't get the exemption for age 65 or the credit for increased excise taxes; being someone who could be
            claimed, without being claimed, doesn't rule out either by itself. It doesn't prepare a part-year or nonresident return (Form 140PY or 140NR), separate returns for a married couple, or
            the return of a married person filing as head of household (Arizona is a community property state), the credits for taxes paid to
            another state (Form 309), for donations and school fees (Form 301) or for property tax (Form 140PTC), Arizona's other additions,
            subtractions and exemptions, care paid in one year for care in another, a household's excise credit shared with someone else, or
            a joint return's excise credit when someone claims one of you as a dependent, and says so. A joint federal return gets a joint
            Form 140: Taxi doesn't prepare the separate Arizona returns you may choose instead, the injured spouse's Form 203, or Form 140-SBI.
            It leaves out the estimated payment penalty (Form 221), which the Department bills, and the voluntary gifts. The Arizona Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.
          </InApp>
        </>
      ),
    },
    {
      id: "north-carolina",
      title: "North Carolina's Form D-400 (2026)",
      body: (
        <>
          <p>
            A full-year North Carolina resident files Form D-400 with the North Carolina Department of Revenue by April 15 when their federal
            gross income is more than North Carolina's standard deduction ($12,750 single or married filing separately, $19,125 head of
            household, $25,500 married filing jointly or qualifying surviving spouse, for 2026; $0 filing separately when the spouse
            itemizes), or to get back North Carolina tax withheld.
            The filing status is the federal return's. North Carolina starts from federal adjusted gross income, so the federal deductions
            for tips, overtime, car loan interest and seniors (Schedule 1-A) don't lower its tax. Schedule S adds other states' bond interest
            (not North Carolina's or U.S. territories'), and deducts taxable social security, interest on U.S. bonds, Bailey retirement benefits (from a government plan you were vested
            in by August 12, 1989) and retired pay from the uniformed services. Then come the child deduction, up to $3,000 for each child the
            federal child tax credit is allowed for, by federal AGI, and the larger of the standard deduction (none more for age or
            blindness) and North Carolina's own itemized deductions: mortgage interest and real estate taxes together up to $20,000, shared
            by a married couple, gifts to charity and medical expenses over 7.5% of AGI. The tax is 3.99% of what is left, for 2026. North
            Carolina has no personal exemptions, earned income credit or child tax credit.
          </p>
          <InApp>
            For a full-year North Carolina resident, Taxi prepares Form D-400 with Schedule S and, when you itemize, Schedule A. It works out
            the 3.99% tax on your federal adjusted gross income after North Carolina's additions and deductions (taxable social security, U.S.
            bond interest, Bailey retirement benefits and uniformed services retired pay are deducted), the child deduction, and the larger of
            the North Carolina standard deduction and North Carolina itemized deductions. A couple filing separately itemizes on both returns
            or on neither, and when both returns are in Taxi it takes whichever costs less together and divides the $20,000 limit by what
            each of you paid. Filing separately from a spouse who files as head of household, you have no North Carolina standard deduction
            once they itemize, federally or in North Carolina. When both your North Carolina returns are in Taxi and one or both of you file
            as head of household, a return that itemizes isn't worked out if you both paid mortgage interest or real estate taxes, more than
            $20,000 together: whether you share the limit isn't settled. It doesn't prepare a part-year or nonresident return
            (Schedule PN), North Carolina tax credits (Form D-400TC,
            including the credit for tax paid to another state), other additions or deductions of Schedule S, or the interest on underpaid
            estimated tax (Form D-422), which Finish names when it may apply; and it doesn't ask about the voluntary contributions on lines 30
            to 32. Taxi doesn't fill in the Department's forms, as its rules require its approval before tax software uses them. Until the
            North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry
            instead: type them into the Department's own fill-in forms from ncdor.gov, then print, sign and mail those forms, not Taxi's list.
            Its 2026 forms aren't out yet (the Department expects them in January 2027): <b>Finish</b> names Form D-400 and its schedules, the
            web-fill versions you type into, by the North Carolina Department of Revenue, and the worksheet holds every amount.
          </InApp>
        </>
      ),
    },
    {
      id: "massachusetts",
      title: "Massachusetts's Form 1",
      body: (
        <>
          <p>
            Massachusetts doesn't start from federal AGI. Its Form 1 taxes three parts of income it defines itself: Part B (wages from box
            16 of a W-2, tips and overtime included, pensions, interest from Massachusetts banks, a business, and IRA distributions above the
            contributions it already taxed) at 5%; Part A (other interest, other states' bond interest too but not Massachusetts's or the U.S.
            territories' that federal law exempts, and dividends at 5%, short-term
            capital gains at 8.5%); and Part C (long-term capital gains) at 5%. Social security isn't taxed. There is no standard deduction
            and no itemized deductions: Massachusetts allows its own, such as social security, Medicare and government retirement contributions up to $2,000 a person, half the rent
            of your home up to $4,000, commuting costs, its college savings plans and the federal charitable deduction, and exemptions
            ($4,400 single, $6,800 head of household, $8,800 joint, $1,000 for each dependent, $700 at 65 or older, $2,200 for blindness).
            A 4% surtax applies to taxable income over $1,107,750 for 2026, on any return. No Tax Status and the Limited Income Credit lower
            the tax at low incomes; the earned income credit (40% of the federal one), the Child and Family Tax Credit ($440 for each
            dependent under 13, 65 or older, or disabled who lives with you, not filing separately) and the senior circuit breaker credit (up to $2,890, for real estate tax or rent at
            65 or older, and for a married person only on a joint return) are refundable. Every resident files Schedule HC about their health coverage.
          </p>
          <InApp>
            For 2026, for a full-year Massachusetts resident, Taxi prepares Form 1 with the federal return: wages, pensions, IRA
            distributions, interest, dividends, short- and long-term capital gains and a business, the rental, commuter, 529, HSA, student
            loan and charitable deductions, No Tax Status and the Limited Income Credit, the earned income and Child and Family Tax
            Credits, the senior circuit breaker, and Schedule HC for a year of health coverage. It doesn't prepare part-year or nonresident
            returns, the credit for tax paid to another state, a return with the 4% surtax (which the Department of Revenue requires to be
            filed electronically), the health care penalty, gifts to charity over half your federal AGI, the circuit breaker for a home you
            own in a multi-family or mixed-use building or on more than an acre, or after a move within Massachusetts, credits on Schedule
            CMS, a pension from another state's government, or a W-2 whose Massachusetts wages (box 16) are less than its box 1, and says
            so; nor a separate return when you lived with your spouse and
            prepare only yours. With tax-exempt interest, <b>Income</b> asks how much of it is from Massachusetts's or U.S. territories'
            bonds, which Massachusetts doesn't tax (Schedule B, line 6a), and the worksheet asks you to check an answer given before Taxi
            asked about the territories' bonds. Taxi doesn't fill in the Department's forms. Until the Massachusetts Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from mass.gov, then print, sign and mail those forms, not Taxi's list. Until the Department publishes its final 2026 forms
            (expected in mid to late January 2027), <b>Finish</b> names Form 1 as not out yet.
          </InApp>
        </>
      ),
    },
    {
      id: "illinois",
      title: "Illinois's Form IL-1040",
      body: (
        <>
          <p>
            A full-year resident of Illinois files Form IL-1040 with the Illinois Department of Revenue by April 15 when they must file a
            federal return, or when their Illinois base income is more than their exemptions, and may file to get back Illinois tax withheld
            or the Illinois earned income credit. Illinois starts from the federal AGI, adds interest the federal return doesn't tax, and
            subtracts social security and the taxable IRA and qualified plan distributions, contributions to Bright Start, Bright Directions
            and College Illinois accounts (up to $10,000, or $20,000 filing jointly), military pay and interest on U.S. bonds. Interest on
            the U.S. territories' bonds that federal law exempts, which Illinois subtracts too (Schedule M, line 36), isn't worked out yet. It
            has no
            standard or itemized deduction: each filer, a spouse filing jointly and each dependent has an exemption of $2,925 for 2026 (a
            filer someone else can claim as a dependent gets theirs only with a base income of $2,925 or less, or $5,850 for a couple who
            both can be claimed), with $1,000 more for each of you who is 65 or older and each who is blind, and none at a federal AGI over
            $250,000 ($500,000 filing jointly). The rest is taxed at 4.95%. The property tax credit (5% of the property tax on your home)
            and the K-12 education expense credit (25% of school fees over $250, up to $750) lower the tax, with the same AGI limit. The
            Illinois earned income credit (20% of the federal one, also with an ITIN, and from age 18 without a qualifying child, unless
            married and filing separately or as head of household) and the Illinois child tax credit (40% of it, with a child under 12)
            are paid out beyond the tax. A couple who file a joint federal return file a joint IL-1040.
          </p>
          <InApp>
            For 2026, for a full-year Illinois resident, Taxi prepares Form IL-1040 with Schedules M, IL-E/EITC, ICR and IL-WIT. It works
            out the 4.95% tax on your federal AGI after Illinois's additions, subtractions and exemptions, with the retirement income
            subtraction, the Illinois earned income credit and child tax credit (with an ITIN too), and the property tax, K-12 education
            expense and volunteer emergency worker credits. It asks, on Personal info, Income, Deductions and Credits, what your Illinois return needs and
            what it can't handle. It doesn't prepare a part-year or nonresident return (Schedule NR), the credit for tax paid to another state
            (Schedule CR), Illinois's other additions and subtractions (interest on U.S. territories' bonds, Schedule M line 36, among them:
            with tax-exempt interest, the worksheet says so), retirement income Illinois treats apart from the federal return's,
            credits claimed with a certificate (Schedule 1299-C), use tax over $600 ($1,200 filing jointly), which is paid on Form ST-44, or
            K-12 expenses on both spouses' separate returns: the return says so, and isn't printed. The same goes for K-12 expenses another
            parent or legal guardian of the same pupils also claims on their own return, for a filer someone can claim as a dependent but
            doesn't, whose exemption Form IL-1040 and Illinois law treat differently, and for a spouse with no gross income who isn't
            anyone's dependent, whose exemptions Illinois law may give to a return that isn't joint. Nor does it work out the underpayment
            penalty (Form IL-2210), which the Illinois Department of Revenue works out and bills, or add voluntary donations (Schedule G);
            and a couple filing jointly gets a joint Illinois return: the separate returns an injured spouse may choose aren't offered.
            Illinois's final 2026 forms aren't out yet (expected in January 2027): <b>Finish</b> names Form IL-1040 as not out yet, by the
            Illinois Department of Revenue, and the worksheet holds its lines.
          </InApp>
        </>
      ),
    },
    {
      id: "virginia-760",
      title: "Virginia's Form 760 (2026)",
      body: (
        <>
          <p>
            A full-year Virginia resident files Form 760 with the Virginia Department of Taxation when their Virginia adjusted gross income
            (VAGI) is at least $11,950 ($23,900 for a couple filing jointly), or to get back Virginia tax withheld. Virginia starts from
            federal adjusted gross income, so tips, overtime and the federal seniors' deduction don't lower Virginia's tax: they come off
            below it. It adds the tax-exempt interest of other states' bonds (not Virginia's or U.S. territories') and subtracts U.S.
            Treasury interest and taxable social
            security benefits. Someone 65 or older may take an age deduction of up to $12,000, less as income rises. For 2026, the standard
            deduction is $8,750 ($17,500 filing jointly), each exemption $930 and each 65 or older or blind box $800 more, and the tax is 2%
            to 5.75%. A couple filing jointly gets a spouse tax adjustment of up to $259. A family at or under the poverty guideline can get a
            credit of $300 for each exemption, up to its tax, and a family with a federal earned income credit the refundable Virginia earned
            income credit, 20% of the federal one, whatever its income: it takes whichever is larger. Neither goes to a family in which anyone
            claims the age deduction, the 65 or older or blind exemptions or the subtractions for Virginia National Guard pay, military basic
            pay or the salary of a federal or state employee whose total salary from all employment is $15,000 or less, on a spouse's separate
            return or a dependant's own return too, or to someone claimed as a dependent on another taxpayer's return (someone another
            taxpayer could claim but doesn't can still get them), and a married couple gets the Virginia earned income credit or the
            low-income credit, not one of each. A married person's income-based age deduction counts both spouses' income, and their family has the
            spouse in it, whatever their filing status: the spouse's VAGI, which can be a loss, and the dependants the spouse claims.
            Virginia's return is due May 1.
          </p>
          <InApp>
            For 2026, Taxi prepares Form 760 with Schedule
            ADJ and Virginia Schedule A, from your federal return: Virginia's standard or itemized deductions (Virginia's itemized deductions
            take medical expenses over 10% of AGI, and state and local taxes without the federal limit, with Virginia's own limit at a high
            income), its exemptions and age deduction, the deductions for child care and Commonwealth Savers contributions, the spouse tax
            adjustment, and the credit for low-income individuals or the Virginia earned income credit. Taxi doesn't prepare a part-year or
            nonresident return, the credit for tax paid to another state, Virginia's Schedule CR credits, its subtractions for military pay or
            retirement, National Guard pay or disability income, or the return of someone 65 or older or blind who could take a low-income
            credit instead, of a couple filing separately at a low income when either of them has Virginia tax (or, if the spouse in Taxi didn't
            live in Virginia all year, when you have Virginia tax or a federal earned income credit), or whose spouse has income Virginia subtracts, of
            someone filing
            separately whose spouse isn't in Taxi when Virginia's age deduction or its low-income credit needs the spouse's income, of a
            married person filing federal head of household when the age deduction or the low-income credit needs the spouse's income,
            which Taxi doesn't add to a head of household return yet, of someone whose federal return gives back refundable credits on
            Schedule 3-A while claiming the earned income credit, of a married person whose spouse's Virginia return Taxi doesn't work out
            with theirs (a head of household, or filing separately without the spouse in Taxi) when the spouse had a loss or claims dependants
            on their own return, and the low-income credit could then be larger than the Virginia earned income credit, or than what the
            married person's own age deduction or 65 or older or blind exemption saves, or of such a person, or of someone filing separately
            whose spouse in Taxi isn't a Virginia resident, who claims the age deduction or the 65 or older or blind exemption, when it
            changes their tax, while the spouse claims the low-income credit or the Virginia earned income credit: the return says so, and
            isn't printed. Where Taxi doesn't read the
            spouse's Virginia return (those two, and a spouse filing separately in Taxi who isn't a Virginia resident, or whose subtractions
            it doesn't work out), it asks whether the spouse claims, on their own return, the age deduction, an exemption for 65 or older or
            blind, the subtraction for Virginia National Guard pay, military basic pay or a federal or state employee's salary, or the
            low-income credit, when your return would get the Virginia earned income credit: a yes means no Virginia
            earned income credit. Where your return would get either credit, it also asks whether someone claimed as a dependant on your
            return, or your spouse's, claims on their own Virginia return the age deduction, an exemption for 65 or older or blind, or one of
            those three subtractions: a yes means neither credit, on your spouse's separate return too. Where someone can claim you as a
            dependent, it asks whether they do, when the answer changes your credit or whether it can prepare your separate return: a yes
            means neither credit. It doesn't claim some of Virginia's deductions (such as foster care, long-term health care premiums,
            ABLEnow contributions or the $500 eligible educator deduction) or subtract a fund's dividends from Treasury securities, and it
            prepares a joint Virginia return for a joint federal one, though separate Virginia returns can cost less: <b>Finish</b> and the
            worksheet say so, even while a form of the return isn't out. With an ITIN instead of a Social Security Number, write it where the
            Virginia forms ask for that number. Taxi prints Virginia's own 2026 forms, Form 760, and Schedule ADJ and Virginia Schedule A when
            your return has them, as Virginia asks: in whole dollars, each amount one digit to a box with no comma, a negative amount with its
            LOSS box filled rather than a sign, ovals filled, and the first four letters of your last name (and your spouse's, filing jointly)
            in capitals beside the Social Security number. You write in your Social Security number, address, locality code and date of birth,
            and, when Schedule ADJ claims a credit, the table of your family above its line 10; enclose your W-2s and 1099s without staples.
            Until every form of the return is out, the IRS's 2026 forms too, <b>Finish</b> doesn't yet say how to file it, and the worksheet
            holds every amount and these notes.
          </InApp>
        </>
      ),
    },
    {
      id: "colorado-dr-0104",
      title: "Colorado's Form DR 0104 (2026)",
      body: (
        <>
          <p>
            A full-year Colorado resident files Form DR 0104 with the Colorado Department of Revenue when they must file a federal return or
            owe Colorado tax, by the same April 15 deadline. Colorado starts from federal taxable income, entered as a negative amount if it is
            one, adds back what it doesn't allow, subtracts what it exempts, and taxes the rest at one rate (4.4% for 2026). For 2026 it adds
            back the federal overtime deduction (not the tips deduction), the state income tax someone who itemizes deducted, and, at federal
            AGI over $300,000, all but $1,000 ($2,000 filing jointly) of the standard or itemized deduction. It subtracts interest on U.S.
            obligations, contributions to a CollegeInvest 529 account, charitable gifts for someone who doesn't itemize, and from 55 social
            security and pensions: at 65 or older all taxable social security and up to $24,000 of pensions and IRA distributions less it;
            from 55 to 64, up to $20,000 of both (all taxable social security at AGI of $75,000 or less, $95,000 filing jointly). Its child
            tax credit (up to $1,200 for each child under 6), child care credit (70% of the federal credit before its tax limit, at AGI of $60,000 or less) and
            earned income credit (25% of the federal credit, also for ITIN filers and some workers under 25) are paid out beyond the tax.
            Denver, Glendale, Greenwood Village and Sheridan charge an occupational privilege tax for each month someone works in the city,
            withheld from an employee's pay and paid to the city by the self-employed: it isn't part of the Colorado return.
          </p>
          <InApp>
            For 2026, for a full-year Colorado resident, Taxi prepares Form DR 0104 with its subtractions schedule (DR 0104AD), its credit
            schedule (DR 0104CR) and the child tax credit (DR 0104CN), child care credit (DR 0347) and ITIN earned income credit (DR 0104TN)
            forms. It asks, on Income, Deductions and Credits, what your Colorado return needs and what it can't work out. It doesn't prepare a
            part-year or nonresident return (DR 0104PN), the credit for tax paid to another state, retirement income Colorado subtracts on its
            own terms (military retirement pay before 55, railroad retirement, a PERA or DPS pension from 1984 to 1986 contributions,
            disability pay, or a pension or social security received as a survivor before 55), other Colorado additions, subtractions or
            credits, Colorado's alternative minimum tax, or a return Colorado requires to be filed electronically (more than five dependants,
            or CollegeInvest contributions for more than one beneficiary), and says so. It tells you about, but doesn't prepare, the cities'
            occupational privilege taxes when you're self-employed. Until the Department publishes the 2026 DR 0104 (from January 2027),{" "}
            <b>Finish</b> names it as not out yet, and the worksheet holds its lines.
          </InApp>
        </>
      ),
    },
    {
      id: "wisconsin-form-1",
      title: "Wisconsin's Form 1 (2026)",
      body: (
        <>
          <p>
            A full-year Wisconsin resident files Form 1 with the Wisconsin Department of Revenue, by the same April 15 deadline, when their
            gross income for 2026 is at least $14,660 ($18,730 as head of household, $27,240 for a married couple filing jointly, a little more
            at 65 or older), or to get back Wisconsin tax withheld or the Wisconsin earned income credit. Wisconsin starts from federal
            adjusted gross income, so the federal deductions for tips, overtime, car loan interest and seniors (Schedule 1-A) don't lower its
            tax, and it follows federal tax law as it was at the end of 2022 (Schedule I): for 2026 it excludes at most $5,000 of dependent
            care benefits, and taxes an employer's contributions to a Trump account. Schedule AD adds tax-exempt interest from other states'
            bonds and most of Wisconsin's own, but not from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands
            or American Samoa, which federal law bars any state from taxing. Schedule SB subtracts social security, interest on U.S. bonds,
            military retirement pay and active-duty military pay, medical care and long-term care insurance premiums, tuition at a Wisconsin
            college (up to $8,030 a student, less as income rises), private school tuition (Schedule PS), Edvest and Tomorrow's Scholar
            contributions (Schedule CS), ABLE contributions, up to $5,000 of retirement income at 65 or older with a federal AGI under $15,000
            ($30,000 filing jointly), and from 67 up to $24,000 of income from a retirement plan or an IRA ($48,000 for a couple filing jointly
            who are both 67 or older): whoever takes that last subtraction can't claim any Wisconsin credit for the year. Schedule WD leaves
            30% of a net long-term capital gain untaxed. The standard deduction shrinks as income rises (from $13,960 single, $18,030 head of
            household and $25,840 filing jointly, to none from $136,500, or $159,690 filing jointly), each filer and dependent has a $700
            exemption ($250 more for a filer 65 or older), and the tax is 3.5% to 7.65%. Wisconsin has no itemized deductions, but a credit of
            5% of what its own itemized deductions (medical expenses, mortgage interest and gifts to charity) come to over the standard
            deduction. Its other credits include the school property tax credit for rent or property tax on your home (up to $300), the
            married couple credit (up to $480 on a joint return), the additional child and dependent care credit (Schedule WI-2441), the
            stillborn child credit and the blind worker transportation services credit. The earned income credit (4%, 11% or 34% of the
            federal credit, with one, two or three or more qualifying children), the homestead credit (Schedule H, for a household income
            under $24,680) and the veterans and surviving spouses property tax credit are paid out beyond the tax. Wisconsin's credit for tax
            paid elsewhere is for another state's tax: it gives none for tax paid to Canada. Wisconsin is a marital property state, so a
            married couple filing separately may have to divide their income between them.
          </p>
          <InApp>
            For 2026, for a full-year Wisconsin resident, Taxi prepares Form 1 with Schedules I, AD, SB, WD and WI-2441 where they apply. It
            works out the standard deduction, exemptions and tax from the Department of Revenue's tables, the age-67 retirement income
            subtraction (only when it beats the credits it gives up: the app works the return both ways), and the school property tax,
            itemized deduction, married couple, child and dependent care, earned income, stillborn child, blind worker transportation services
            and veterans and surviving spouses property tax credits. It doesn't prepare Form 1NPR (part-year residents and nonresidents), the
            credit for tax paid to another state, Schedule CR's business credits, farmland preservation or the repayment credit, other
            Wisconsin additions or subtractions, medical care or long-term care insurance subtracted on Schedule SB with medical expenses on
            federal Schedule A, gifts to charity over half your income, or a Wisconsin earned income credit that needs the federal credit
            worked out again with Wisconsin's adjustments (Schedule I, Part III), and says so. Nor does it prepare the homestead credit, which
            you work out on your own Schedule H or H-EZ and enter. It can't be claimed with the retirement income subtraction, so the app
            compares the two, nor with the veterans and surviving spouses property tax credit, so a return that enters both isn't prepared.
            Schedule H's line 19 says to carry the credit to Form 1 line 33, but on the 2026 Form 1 it is line 34. A homestead credit claim
            you (or your spouse) filed, or will file, by itself (WisTax files Schedule H apart from Form 1) has its own question: the return
            then claims neither the retirement income subtraction nor the credit again. Your Schedule PS (private school tuition) and Schedule
            CS (Edvest and Tomorrow's Scholar) are yours to fill in and attach too: you enter their last lines. Donations (Schedule 3) and an
            amount applied to 2027 aren't asked: add them on paper. Married couples who file separately aren't prepared, because Wisconsin's
            marital property law may divide their income between them. Taxi prints the Wisconsin Department of Revenue's own 2026 forms: all
            five pages of Form 1, and each schedule your return has, in whole dollars. Until every form of the return is out, the IRS's 2026
            forms too, <b>Finish</b> doesn't yet say how to file it, and the worksheet holds every amount; once they are, Finish and the
            worksheet also say that the Wisconsin Department of Revenue hasn't confirmed whether a return printed this way (its own forms,
            filled in by Taxi) needs its approval.
          </InApp>
        </>
      ),
    },
    {
      id: "south-carolina-sc1040",
      title: "South Carolina's Form SC1040 (2026)",
      body: (
        <>
          <p>
            A full-year South Carolina resident files Form SC1040 with the South Carolina Department of Revenue, by the
            same April 15 deadline.
            From 2026 South Carolina starts from your federal adjusted gross income and taxes it at 1.99% up to $30,000
            and 5.21% (less $966)
            from there, from its tax table below $100,000, after its own deduction (the South Carolina Income Adjusted
            Deduction, or SCIAD:
            $15,000, $22,500 for a head of household and $30,000 filing jointly, which shrinks as federal AGI rises past
            $40,000, $60,000 and
            $80,000) and $5,040 for each dependant, on a new Schedule ADJ. It adds back other states' bond interest,
            dependent care benefits
            over $5,000 and an employer's Trump account contributions, as it follows federal law as of 2024, and
            subtracts interest on U.S.
            obligations, taxable social security, 44% of a net capital gain, contributions to its Future Scholar 529
            plan, $16 a regular workday for a law enforcement officer, full-time firefighter or full-time EMS worker,
            $5,040 more for each dependant under 6, and its retirement deduction ($3,000,
            or $10,000 from 65), military retirement and age 65 deduction ($15,000 less those two). Its credits are the
            child and dependent care credit (7% of the federal care expenses), the two wage earner credit (0.7% of the
            lower earner's income, up to $350, filing jointly) and the earned income tax
            credit (125% of the federal credit, at most $200), none paid out beyond the tax.
          </p>
          <InApp>
            For a full-year South Carolina resident, Taxi prepares Form SC1040 with Schedule ADJ, and Form SC1040TC for
            the earned income tax
            credit. From 2026 South Carolina starts from your federal adjusted gross income and taxes it at 1.99% up to
            $30,000 and 5.21% (less
            $966) from there, after its own deduction (the SCIAD, which shrinks as income rises) and $5,040 for each
            dependant. Taxi works out
            South Carolina's retirement, military retirement and age 65 deductions, the 44% capital gain deduction, and
            the child and
            dependent care, two wage earner and earned income credits. It asks, on Personal info, Income, Deductions and Credits, what
            your South Carolina
            return needs and what it can't work out. It doesn't prepare a part-year or nonresident return (Schedule NR),
            the credit for
            taxes paid to another state, the tuition tax credit or other South Carolina credits, other South Carolina
            additions or
            subtractions, retirement income South Carolina treats apart (an annuity bought from an insurer, a
            non-qualified deferred
            compensation plan, a surviving spouse's, or total and permanent disability retirement), the care credit of a
            spouse filing
            separately while living apart, an HSA that qualifies only under the federal rules of 2026, or a return that
            owes $15,000 or
            more, which South Carolina says to file and pay electronically, and says so; and it doesn't make the 3%
            election for business
            income (Form I-335). Until the Department publishes the 2026 SC1040 and its schedules (from January 2027),{" "}
            <b>Finish</b> names them as not out yet, and the worksheet holds their lines.
          </InApp>
        </>
      ),
    },
    {
      id: "other-state-wages",
      title: "Wages in another state",
      body: (
        <>
          <p>
            A W-2 names the state its wages were reported to (box 15). A state without a tax on wages has no return for them. Most other
            states tax the wages a nonresident earns there, each with its own rules on who must file, and that state's nonresident return is
            where its tax withheld (box 17) is settled; your own state's return may give a credit for tax paid to it. Some neighbouring
            states agree not to tax each other's residents' wages, with conditions, and DC taxes no nonresident's wages: their tax withheld
            is got back on their own form.
          </p>
          <InApp>for a W-2 reported to another state than yours on December 31, Finish and the worksheet name that state's nonresident return as one you may need, or say what an agreement between the two states means and which form gets its tax withheld back. On a joint return, each spouse's own state counts.</InApp>
        </>
      ),
    },
    {
      id: "us-2026",
      title: "2026 US returns",
      body: (
        <>
          <p>
            For 2026, the law of July 4, 2025 (P.L. 119-21) changes the federal return beyond the yearly amounts. Among the changes:
          </p>
          <ul>
            <li>
              <b>Child and dependent care credit:</b> the rate is 50% up to an AGI of $15,000, then one point less for each $2,000 (or part of it)
              over, down to 35%. Over $75,000 ($150,000 filing jointly) it goes down one more point for each $2,000 ($4,000 jointly), to 20%. Up
              to $7,500 of dependent care benefits is tax free: $3,750 married and filing separately, or married as head of household, unless
              you lived apart from your spouse all of the last 6 months of the year and paid over half the cost of keeping up your home, where the
              person in care lived more than half the year. As for 2025, each qualifying person needs a social security number, an ITIN or an
              ATIN (an ITIN applied for or renewed with Form W-7 sent with the return counts only for a dependent the return lists); filing
              jointly, a spouse with no wages who was a full-time student for some part of each of 5 or more months of the year counts as earning
              $250 for each of those months ($500 with two or more qualifying persons), and with fewer than 5 months, none; and a child born on
              January 1, 2013 is 13 all of 2026, so isn't a qualifying person as a child under 13. A spouse who couldn't care for themselves is
              a qualifying person too, which Taxi doesn't list yet: the return says so.
            </li>
            <li>
              <b>Gifts to charity without itemizing:</b> cash gifts to most charities, up to $1,000 ($2,000 filing jointly), are deducted on Form
              1040 line 12f with the standard deduction. Gifts that set up or add to a donor-advised fund, and gifts to a supporting organization,
              a private foundation that isn't an operating foundation (unless it is a 50% limit organization, IRS Pub. 526), a veterans'
              organization that isn't federally chartered, a fraternal lodge or a nonprofit cemetery, don't count there; Schedule A still
              counts them.
            </li>
            <li>
              <b>Itemizing (Schedule A):</b> gifts to charity count only for the part over 0.5% of your AGI. Mortgage insurance premiums (box 5 of
              Form 1098) are deductible again, less 10% for each $1,000 ($500 married filing separately, or as head of household only because
              your spouse was a nonresident alien), or part of it, of AGI over $100,000 ($50,000), and none over $109,000 ($54,500). Premiums paid for periods after 2026 are spread over the loan's term or 84 months,
              whichever is shorter (not those for insurance from the Department of Veterans Affairs or the Rural Housing Service). In the 37%
              bracket, the itemized deductions are cut by 2/37 of the smaller of them and the income in that bracket (the IRS's worksheet
              multiplies by 5.4%); that cut doesn't apply to the alternative minimum tax. Over the same threshold ($640,600 of taxable income
              with the itemized deductions added back, $768,700 filing jointly or as a qualifying surviving spouse, $384,350 separately), the
              state and local income tax that comes off your investment income on Form 8960 line 9b may be limited too, by a worksheet in the
              IRS's instructions for Form 8960, but only when it is more than your itemized deductions after that cut: Taxi then says so
              instead of giving the tax, as it doesn't work that worksheet out yet. Gifts over their limit (cash gifts over 60% of your AGI; gifts other than by
              cash or check, such as clothing or furniture, over 50% of your AGI; gifts to the organizations line 12f doesn't take, such as a
              private foundation or a fraternal lodge, over 30%) carry over to later years, even if you don't itemize.
              How the 60% and 50% limits apply together for 2026 is for the IRS's 2026 Publication 526, not out yet: the law changed the rule
              for cash gifts and kept a clause that points the other way.
            </li>
            <li>
              <b>Qualified business income deduction:</b> at least $400, with $1,000 or more of qualified business income from businesses in
              which you materially participate (Schedule C, line G).
            </li>
            <li>
              <b>Education credits:</b> the American opportunity and lifetime learning credits need a social security number valid for work,
              issued before the due date of the return, including extensions: yours (filing jointly, one of yours, even when the other spouse
              is the student) and a dependent student's own.
            </li>
            <li>
              <b>Schedule 3-A, the federal public benefit:</b> the part of your earned income credit, additional child tax credit and refundable
              American opportunity credit that is more than your income tax is a "federal public benefit". Only a U.S. citizen, U.S. national
              or qualified alien keeps it (on a joint return, either spouse is enough; filing separately, only you count), as of the day you
              file the return. You can also decline it. What isn't kept is taken back on Form 1040 line 32b (the final regulations of December
              2026, 26 CFR 1.23-2, 1.24-3, 1.25A-7 and 1.32-4).
            </li>
            <li>
              <b>New boxes on the forms you get:</b> a Form W-2 shows in box 12 the cash tips you reported to your employer (code TP), your
              qualified overtime pay (code TT) and your employer's contributions to a Trump account (code TA), and box 14 is now 14a (other
              amounts your employer labels itself) and 14b (the occupation codes of your tips, 000 for a job not on the IRS's list). A Form
              1099-NEC's box 1 is now 1a, with cash tips (1b) and overtime (1d) beside it, and a Form 1099-R's box 7 is now 7a (the codes), 7b
              (the IRA/SEP/SIMPLE box), 7c (a Trump account) and 7d. From 2026 the overtime deduction takes only qualified overtime reported on a
              W-2 (code TT) or a Form 1099, and the tips deduction only tips reported on those forms (code TP on a W-2) or on Form 4137. A
              business's tips count only as a Form 1099-NEC reports them in box 1b, a Form 1099-MISC in box 13a or a Form 1099-K in box 1c,
              and not those of a form whose occupation code (box 1c of a 1099-NEC) is only 000: those tips aren't qualified tips.
            </li>
          </ul>
          <p>
            <b>California and New York in 2026.</b> California indexes its amounts by 3.4% (a standard deduction of $5,900, or $11,800 filing
            jointly or as head of household; a personal exemption credit of $158 and a dependent exemption credit of $491). It follows the
            federal law as it was on January 1, 2025, so the 2026 federal changes don't reach Form 540, but one: its child and dependent care
            credit, a share of the federal credit, uses the federal 2026 rate. It keeps the $5,000 limit on tax-free dependent care benefits
            ($2,500 married filing separately), so what the federal return leaves out over it is added to California income on Schedule CA,
            and FTB 3506 counts the care left after the $5,000. Its itemized deductions start from Schedule A before the 0.5% floor on gifts
            and the cut in the 37% bracket. The California earned income tax credit is for earned income and AGI under $34,051, and is at
            least $1 for anyone who qualifies; the Young Child and Foster Youth Tax Credits are up to $1,229. From 2025 to 2029, California
            doesn't tax up to $20,000 of retired pay for service in the uniformed services, and up to $20,000 of Survivor Benefit Plan
            annuities, when federal AGI is $125,000 or less ($250,000 filing jointly or as a qualifying surviving spouse), on Schedule CA,
            line 5, column B; on a joint return, the $20,000 of each type is for the two spouses together. It doesn't tax railroad retirement
            either.
          </p>
          <p>
            New York lowers its first five rates by 0.1 point (3.90% to 5.90%) and subtracts the federal deduction for qualified tips, up to
            $25,000. Its child and dependent care credit is its own from 2026, refundable: 55% of the care with New York AGI of $15,000 or less,
            falling with income to 4% from $219,000, on care not paid by a dependent care account, up to $3,000 for one person ($6,000,
            $7,500, $8,500 or $9,000 for two to five or more) and up to the earned income (filing jointly, the lower of the two). It counts a
            child under 13 at the end of the year, so not one who turned 13 during it, whom the federal credit counts until the birthday, and each
            one it counts, on Form IT-216's line 1, needs a social security number or an ITIN the IRS has issued. The New York City credit is a
            share of it for the children under 4. Gifts to charity on Form IT-196 are those Schedule A allows, after the 0.5%
            floor. The MCTMT starts at $150,000 of self-employment earnings in each zone. The Empire State child credit is $500 for each child
            of 4 to 16 in 2026 and 2027, up from $330.
          </p>
          <InApp>
            For a 2026 California or New York return, Personal info asks once whether you lived all of 2026 in the state you lived in on
            December 31, and a W-2 with wages or tax for another state stops it, as for any state's return. Taxi gives the 2026 Empire State
            child credit, $500 for a child of 4 to 16. California doesn't allow the mortgage insurance
            premiums of a Form 1098's box 5: a California return that itemizes takes them out on Schedule CA. On a 2026 California return,
            each Form 1099-R from a pension or plan with an amount in box 2a asks what it pays: retired pay for your service in the uniformed
            services, a Survivor Benefit Plan annuity, your share as a former spouse of a service member's retired pay, railroad retirement
            (a Form RRB-1099-R), or none of these; left empty, it is none of these. Taxi subtracts the first two, up to $20,000 of each. It
            doesn't work out a Form RRB-1099-R, or a former spouse's share with federal AGI at or under the limit, which the law doesn't say
            the exclusion covers: the return says so, and isn't printed. Taxi's 2025 California return doesn't ask it, and subtracts none of
            them. California's 2026 AGI limitation amounts aren't published yet, so Taxi
            doesn't prepare a California return with a federal AGI over 2025's amounts ($252,203, or $504,411 filing jointly and $378,310 as
            head of household) until they are. A New York return with care expenses isn't worked out where its care credit may differ from
            what Taxi can work out: for a married head of household who didn't
            live apart from their spouse for the last 6 months of the year, for a child under 13 who is your dependent as a qualifying
            relative, for someone who can't care for themselves and isn't your dependent, or for someone in care who isn't your dependent, such as a
            child you released to their other parent, while their ITIN is applied for or renewed. As for 2025, New York's 2026 care credit is 0,
            and Form IT-216 isn't filed, while an ITIN is applied for with Form W-7 for a qualifying individual on its line 1 (Finish says how
            to claim it once the number comes, where that is all the credit waits for), and isn't worked out for someone with an ATIN. Unlike 2025, your own number and your spouse's, as the filers, don't change it,
            and Taxi reads Tax Law 606(c-2)(2)(B) and the federal definition of a dependent as counting a qualifying individual who is a
            U.S. resident alien with a social security number, though the 2026 instructions and the Tax Department's page on the credit name
            only a U.S. citizen or national or someone with an ITIN. California's FTB 3506 leaves out a dependent whose ITIN is applied for.
          </InApp>
          <InApp>
            On a 2026 California return, Taxi doesn't work out three credits of Form 540, line 43, and asks about each on <b>Credits</b> only
            where it could lower your California tax: the Credit for Joint Custody Head of Household (code 170) on a Single return, the Credit
            for Senior Head of Household (code 163) at 65 or older with California AGI of $102,006 or less (on a joint return, of each of you
            who is 65), and the credit for prior year alternative minimum tax (form FTB 3510) with no California alternative minimum tax for
            2026. A Yes to any of them stops the California return; the federal return is still worked out. Nor does Taxi prepare form FTB
            3800: the California return of someone under 24, not filing jointly, whose unearned income taxable by California, with California's
            changes such as interest from other states' bonds, is over $2,700 isn't worked out (over $2,700 on the federal return already stops
            that one, as Form 8615 isn't prepared). The Foster Youth Tax Credit's ages, 18 to 25 at the end of the year, count by the day
            before the birthday, as the California EITC's 18 does: born January 1, 2009, you are 18 at the end of 2026, and born January 1,
            2001, 26 (a 2025 return still counts them by the birthday). <b>Finish</b> says, where it could change your California earned
            income tax credit, when a W-2 shows wages in box 1 that its state boxes don't show as California wages (box 15 CA and box 16),
            which the California EITC doesn't count, and when a W-2's
            pension from a nonqualified plan (box 11) is on another state's line while another W-2 has your California wages, so FTB 3514 counts it as earned income; and from $500 of
            California tax due that is at least a tenth of your tax after credits (Form 540, line 48), it warns that the Franchise Tax Board
            may charge an estimated tax penalty (form FTB 5805), which Taxi doesn't work out: leave line 113 blank, and the Franchise Tax Board
            can bill you.
          </InApp>
          <InApp>
            <b>Returns</b> offers 2026 for the United States: the federal return, with California's Form 540, New York's Form IT-201, Virginia's Form 760, Ohio's Form IT
            1040, Pennsylvania's PA-40, Georgia's Form 500, North Carolina's Form D-400, Massachusetts's Form 1, Illinois's Form IL-1040, New
            Jersey's NJ-1040, Arizona's Form 140, Colorado's Form DR 0104, Wisconsin's Form 1 and South Carolina's Form SC1040 for their residents,
            worked out with the 2026 rules and these changes. Not all of the IRS's and these states' 2026 forms are out yet, and Taxi prints
            only Virginia's, New Jersey's, New York's that are out, Arizona's and Wisconsin's yet: <b>Finish</b> says the return isn't ready to file and names each form that isn't out by agency
            (the IRS, California's Franchise Tax Board, New York's Department of Taxation and Finance, the Ohio Department of Taxation, the
            Pennsylvania, Georgia, North Carolina, Massachusetts, Illinois, Colorado and South Carolina Departments of
            Revenue), with the forms new in 2026 your return needs: Schedule 3-A when it claims the
            earned income credit, the additional child tax credit or the refundable American opportunity credit (Form 1040, line 27a, 28 or
            29). The download is the worksheet alone, with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New
            York's that are out for a New York return, Arizona's Form 140 for an Arizona return and Wisconsin's for a Wisconsin return, until they are. Taxi adds each form once it is out; don't file before. California's 2026 AGI limitation amounts aren't published
            yet: a California return they could change isn't worked out until they are, and their source, shown in why a line is what it is
            and on the worksheet, says so. Taxi asks
            Schedule 3-A's two questions in the IRS's words on <b>Credits</b>, only when line 6 is more than 0: "Do you want to receive your
            federal public benefit?" and, after a Yes, "Are you or your spouse a U.S. citizen, U.S. national, or qualified alien?" on a joint
            return, or "Are you a U.S. citizen, U.S. national, or qualified alien?" on any other (a social security number valid for work
            doesn't answer it). Each is a Yes or a No to choose, never taken as a No, and the return can't be finished until they are answered.
            A change of filing status asks the second again. Your answer about your status isn't listed on the worksheet. Taxi asks your gifts to
            charity once, under Deductions, and with cash gifts, whether any of them went to an organization line 12f doesn't take, and how
            much: that question has no default, so the return can't be finished until it is answered. Taxi takes the gifts on line 12f or
            Schedule A, whichever deducts more. Income still asks your qualified tips and overtime pay, and starts them from box 12 of your
            W-2s, codes TP and TT. Taxi takes no more overtime than code TT, and Finish and the worksheet say when your answer was more and
            what was taken; tips over code TP aren't worked out, on any return, as Taxi doesn't prepare Form 4137. A business's tips are the amount
            you enter on the tips card, tips a Form 1099-MISC or 1099-K reports included. It starts from box 1b of your Forms 1099-NEC (leaving
            out a form whose box 1c is only 000) and can't be more: more isn't worked out, as Taxi doesn't read a Form 1099-MISC or 1099-K yet
            and cash tips no form reports aren't deducted.
            A 1099-NEC made out to your business's name is yours: add it under you. On a joint return each spouse's business tips are checked
            against their own forms. Overtime in a 1099-NEC's box 1d isn't worked out yet, on any return: the return says so. Employer
            contributions to Trump accounts (code TA) are left out of income up to $2,500 for each person, over all their W-2s; more than
            that is income on line 1h, which Taxi doesn't work out yet, so the return says so.
            Boxes 14a and 14b change nothing, but railroad retirement (RRTA) in box 14a is said on the return, as it was in 2025's box 14. A
            Form 1099-R from a Trump account (box 7c checked) isn't worked out. With mortgage insurance
            premiums in box 5 of a Form 1098, Taxi asks whether any are for periods after 2026 (each of you about your own Forms 1098,
            on a joint return too); it doesn't spread those, so a Yes isn't worked
            out, and premiums not on a Form 1098 aren't deducted. Gifts over 60% of your AGI aren't worked out, nor gifts line 12f doesn't take
            that, with your noncash gifts, may be over the 30% limit. The 50% limit holds back no noncash gifts while they and your cash
            gifts come to 50% of your AGI or less; over that, until the IRS's 2026 Publication 526 says how the two limits apply together,
            they aren't worked out. Taxi doesn't take gifts carried over from an earlier year. Unlike a 2025 return, a 2026 return with an
            AGI below zero is worked out: each of these limits is then 0, so any gift is over it and isn't worked out, but with no gifts
            nothing is over a limit. Finish
            says Taxi assumed you materially
            participated in each business on Schedule C (line G): tick Yes only if you did. While Schedule 3-A's questions aren't answered for
            the other filing status, the hint about filing jointly or separately, and the choice to itemize, count its refunded part as not
            kept: where only that part would make the other filing status cost less, the hint says it may raise your refund, with no amount,
            and Taxi asks the questions if you switch. The hint about filing jointly also says when filing separately keeps the earned income
            credit or the care credit: with a qualifying child or a person cared for in your home, for spouses who lived apart.
          </InApp>
        </>
      ),
    },
  ],
};

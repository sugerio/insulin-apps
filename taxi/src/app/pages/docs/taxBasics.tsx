import { DocLink, InApp, type DocTopic } from "./parts.tsx";

// Docs › Canadian tax basics: the background a person needs to prepare a return. General information.

export const taxBasics: DocTopic = {
  slug: "tax-basics",
  title: "Canadian tax basics",
  summary: "The return, the deadline, slips and the notice of assessment, in plain words.",
  group: "tax",
  generalInformation: "ca",
  sections: [
    {
      id: "the-return",
      title: "The T1 return",
      body: (
        <>
          <p>
            Each person who lives in Canada files their own income tax and benefit return for a calendar year, called the T1. It reports their income
            and claims their deductions and credits. The return works out federal tax and the tax of the province they lived in on December 31.
          </p>
          <InApp>one return per adult, prepared from the facts in the profile and, later, the documents you upload.</InApp>
        </>
      ),
    },
    {
      id: "deadline",
      title: "The filing deadline",
      body: (
        <>
          <p>
            For most people, the return and any balance owing are due on April 30 of the year after the tax year. People who are self-employed,
            and their spouses, have until June 15 to file, but any balance is still due on April 30. When a deadline falls on a Saturday, a
            Sunday or a public holiday the CRA recognizes, a return received or postmarked on the next business day is on time.
          </p>
          <InApp>
            <b>Returns</b> shows each year's date.
          </InApp>
        </>
      ),
    },
    {
      id: "slips",
      title: "Slips and receipts",
      body: (
        <>
          <p>Employers, banks and others send slips that report income and amounts paid. Common ones:</p>
          <ul>
            <li>
              <b>T4:</b> employment income, and the tax, CPP and EI taken off your pay.
            </li>
            <li>
              <b>T5:</b> interest and dividends from a bank or broker.
            </li>
            <li>
              <b>RRSP contribution receipt:</b> money you put into a registered retirement savings plan.
            </li>
            <li>
              <b>T4FHSA:</b> contributions to and withdrawals from a first home savings account.
            </li>
          </ul>
          <p>You also keep receipts for amounts you claim, such as donations and medical expenses.</p>
        </>
      ),
    },
    {
      id: "notice-of-assessment",
      title: "The notice of assessment",
      body: (
        <>
          <p>
            After the CRA processes a return, it sends a notice of assessment. It confirms the result, and shows amounts for the next year, such as
            your RRSP deduction limit and any unused amounts you can carry forward.
          </p>
          <InApp>upload last year's notice with this year's documents: the app reads your RRSP deduction limit and unused tuition from it.</InApp>
        </>
      ),
    },
    {
      id: "spouses",
      title: "Spouses and common-law partners",
      body: (
        <>
          <p>
            You are <b>married</b> if you are legally married. You generally live <b>common-law</b> if you live with your partner in a conjugal
            relationship and either have lived together for at least 12 months in a row, or have a child together. The CRA's definition has more
            detail. For tax, the two are the same: the same credits, transfers and benefits.
          </p>
          <p>
            You are <b>separated</b> once you have lived apart for at least 90 days because your relationship broke down, and from the day you
            started living apart. Apart for less, you are still married or living common-law.
          </p>
          <p>
            Each spouse files their own return. Some amounts can be claimed by either one, such as donations and medical expenses, so it can matter
            who claims them. See <DocLink to="profile" section="start-a-year">Start a year: who is in it</DocLink>.
          </p>
          <p>
            Medical expenses can move to the other spouse's return only for the time you were married or living common-law. Taxi follows the
            CRA's reading (Income Tax Folio S1-F1-C1, ¶1.10): an expense counts as a spouse's only if you were spouses or partners when it was
            incurred, also earlier in the same year.
          </p>
          <InApp>
            Once the expenses are claimed on the other return (a hint offers it, usually on the lower income), Credits on the return they were
            entered on asks whether some are from before you married or started living common-law. Until you answer, the move counts, as an
            estimate. With Yes, all of them stay on that return, also those that could have moved: the app doesn't split one return's receipts
            between you, which can lower what you save.
          </InApp>
          <p>
            In Quebec, Nova Scotia and Prince Edward Island, as in Yukon, a children's activity credit has one limit for each child for the two of
            you ($500 in Quebec, for the credit for children's activities on line 462 of the TP-1, point 25, and in Nova Scotia; $1,000 in Prince
            Edward Island). When both your returns are prepared here and your fees together are more than the limits of all your children, Taxi gives
            each return a share of them in proportion to its fees. A spouse in another province or territory doesn't share them. For each child,
            count at most the limit for the two of you, and enter on each return only the part it claims: Taxi checks only the total for all of
            them. If your spouse's return isn't prepared here, what they claim counts in the same limit, and Taxi can't see it.
          </p>
          <p>
            Child care (Form T778) is claimed by whichever of you and a supporting person of the child has the lower net income. Your spouse or
            common-law partner is one only if you lived together at some time in the year and again at some time in the first 60 days of the next
            (Income Tax Act 63(3)). If you didn't (apart all of the year, or all of the first 60 days of the next), each of you claims only what you
            paid while the child lived with you. Someone else who lived with you then can be a supporting person too: the child's other parent, a
            spouse or partner you had separated from (also one you lived with again), or someone who claims an amount for the child. A couple who
            lived apart at the end of the year, for 90 days or more because the relationship broke down, were separated on December 31, even if they
            got back together in the first 60 days of the next. Ontario's CARE credit adds a supporting person's income only if they lived in
            Ontario on December 31.
          </p>
          <InApp>
            Deductions asks each return that enters child care whether you and your spouse or partner lived together then. Until you answer, the app
            takes Yes, as an estimate; if your two returns answer differently, the app says so and doesn't print them until they agree. It also asks
            whether anyone else who lived with you then is a supporting person: child care shared with them isn't worked out yet, so the app says so
            and doesn't print the return. A spouse whose return isn't prepared here is taken as living in Ontario for the CARE credit, which can
            make it too low if they lived elsewhere on December 31.
          </InApp>
          <p>
            The northern residents deduction (Form T2222) has a basic amount for each day you lived in the North and an additional amount for the
            days you kept and lived in a home there. Only one person in a home claims the additional amount, and only if no one else living there
            claims the basic amount, such as an adult child or a roommate. Spouses in separate homes, for work in two communities say, each
            claim for their own home, both amounts when no one else there claims the basic amount.
          </p>
          <InApp>
            When both your returns are prepared here and you both lived in the North, Deductions asks the one of you with the higher net income
            where the two of you lived. In one home on the same days, one of you claims both amounts for it, or each of you the basic amount when
            that gives you more (the 20% of net income limit), and only the basic amounts when someone else in the home claims it too. In separate
            homes, each return claims for its own home. Some days together and some apart, or one home on different days, isn't worked out yet:
            the app says so.
          </InApp>
          <p>
            Splitting pension income (Form T1032) moves up to half of one spouse's eligible pension income to the other's return. In a year you
            weren't married or common-law partners all year, the most is that half times the months you were, even for a day, over 12: married on
            July 11, 6 months. Both of you must be residents of Canada on December 31.
          </p>
          <InApp>
            Once a split is made, Personal info asks the spouse who splits whether you were married or partners all year and, if not, the months
            you were. Until you answer, the return counts all year, as an estimate; once you say you weren't, the split isn't worked out until you
            give the months. When either of you wasn't a resident of Canada all year, it also asks whether either of you wasn't a resident on
            December 31: no split is allowed then, and the return says so.
          </InApp>
        </>
      ),
    },
    {
      id: "eligible-dependant",
      title: "The amount for an eligible dependant",
      body: (
        <>
          <p>
            The amount for an eligible dependant (line 30400 of the return, and line 58160 of your province's or territory's form) is for someone
            who, at any time in the year, had no spouse or common-law partner, or lived apart from them with neither supporting the other, and at
            that time supported a dependant in a home they kept and lived in with them. The dependant must have been their child, grandchild,
            brother or sister under 18 at that time, or older and dependent on them because of an impairment, or their parent or grandparent. It
            needn't still be true on December 31: a parent whose child turned 18 during the year, who married during the year, or who lived apart
            from their spouse for part of it can claim it. It is claimed for one dependant, and once for a home; with shared custody, only the
            parent you agree on claims it, and if you don't agree, neither of you can. Someone required to pay support for the child can't claim
            it, with two exceptions.
          </p>
          <p>
            The amount is the basic personal amount, plus an amount for a dependant with an infirmity ($2,740 for 2026), less the dependant's net
            income for the whole year. For a dependant 18 or older with an infirmity, the Canada caregiver amount (line 30425) can add more.
            Someone who could claim both the spouse or partner amount (line 30300) and this one claims only one of them.
          </p>
          <InApp>
            <p>
              Personal info asks it when you have a dependant in the year. With no spouse or partner on December 31: whether, at any time in the
              year, a dependant lived with you in a home you kept while you had no spouse or partner you lived with, supported, or were supported
              by. With one: first whether you married or started living common-law in the year, or lived apart with neither of you supporting the
              other. With more than one dependant, it asks which one you claim it for; for a dependant who isn't your child, how they are
              related; and for one 18 or older at the end of the year, or who isn't your child, whether they depend on you because of an
              impairment. Credits asks the dependant's net income for the whole year and, if you made support payments, whether you are required
              to pay support for them. Until you answer whether the conditions held, the return takes yes as an estimate and isn't printed, and an
              impairment you haven't answered counts as no. The amount isn't worked out until you say which dependant you claim it for, how a
              dependant who isn't your child is related, the dependant's net income and, if asked, whether you are required to pay support.
            </p>
            <p>
              With a spouse or partner on December 31 too, the app claims the larger of the spouse or partner amount and this one, each with its
              line 30425, and a hint on Finish offers the other one when your province's or territory's amounts make it better. Your province's or
              territory's line 58160 follows the claim, even when line 30400 is $0 because of the dependant's income.
            </p>
            <p>
              Not worked out yet, and the return says so and stops: a dependant you are required to pay support for (the two exceptions); both of you
              claiming it for the same dependant; an eligible dependant 18 or older with an impairment, except in Yukon, Manitoba and Quebec, and a
              parent or grandparent 65 or older at the end of the year in Newfoundland and Labrador, Prince Edward Island, Nova Scotia, New Brunswick,
              Manitoba, Saskatchewan, Alberta, the Northwest Territories and Nunavut (your province's or territory's caregiver amount or amount for
              infirm dependants can be claimed for them too, less line 58160); and, in Yukon, Manitoba and Quebec, the Canada caregiver amount for
              other infirm dependants (line 30450) beside an eligible dependant 18 or older with an impairment (line 30450 can't be claimed for the
              same person, and the app can't tell who you named there). In Manitoba, the app doesn't add the caregiver amount (line 58400) for an
              eligible dependant 18 or older with an impairment: it doesn't work that line out for anyone yet. In the year of a separation, a divorce
              or a death, it claims no spouse or partner amount (line 30300) for the time before, which may be allowed.
            </p>
          </InApp>
        </>
      ),
    },
    {
      id: "infirm-children",
      title: "The Canada caregiver amount for infirm children",
      body: (
        <>
          <p>
            The Canada caregiver amount for infirm children under 18 (line 30500 of the return, $2,740 for 2026) is for each child under 18 at the
            end of the year who, because of a physical or mental impairment, is likely to depend on others, for a long and continuous period of
            indefinite duration, for much more help with personal needs and care than children of the same age. Your child includes your spouse's
            or partner's child, your child's spouse or partner, and a child in your custody and control who is wholly dependent on you. The amount
            isn't reduced because the child was born, adopted or died in the year.
          </p>
          <p>
            It is claimed once for each child, on one return. If the child lived all year with both parents (a step-parent counts), either parent
            may claim it. If not, shared custody included, only someone who may claim the amount for an eligible dependant (line 30400) for the
            child can, or could but for one of the reasons Schedule 5 lists: they claimed the spouse or partner amount (line 30300), they claimed
            line 30400 for another dependant, someone else in their home claimed line 30400 for another dependant, or the child's income is too
            high. If those who could claim it don't agree who does, no one can. Someone required to pay support for the child generally can't
            claim it. Schedule 2 moves what the claimant can't use to their spouse or partner.
          </p>
          <InApp>
            <p>
              Credits asks each of you whether one of your children under 18 has an impairment. Once either of you says yes, Personal info asks
              about each dependant under 18 at the end of the year, once for both of you, on the return of the person preparing, where the
              dependants are: whether they have such an impairment; for a child with
              one that neither of you names for line 30400, who may claim it (they lived all year with you and their other parent, you qualify,
              your spouse or partner qualifies, or neither of you); and whether whoever claims it is required to pay support for them, for a
              child claimed without line 30400 claimed for them, or for a child who lived with both parents when the one of you who claims made
              support payments. None of these has a usual answer: line 30500 isn't worked out until they are answered, and a year saved with the
              number of children asked before asks them again. If you say yes and no dependant under 18 is in the year, Finish says to add the
              child to the year on Profile.
            </p>
            <p>
              The child you name for line 30400 takes line 30500 on that return. For a child who lived with both of you all year, the app claims
              it on the return of the one of you who lived in Canada longer in the year, whose amount is the larger (it is reduced for a part-year
              resident's days outside Canada, unless they can claim the full amounts), then the one with the higher net income, then the person
              preparing: that is the app's rule, not the law's, and Schedule 2 moves to the other what that return can't use. If their other
              parent's return isn't prepared here and they claim it, answer Neither. Line 30499 of the return prints the number of children.
            </p>
            <p>
              Not worked out yet, and the return says so and stops: line 30500 for a child whoever claims it is required to pay support for (the
              exceptions of the Income Tax Act's subsections 118(5) and (5.1)).
            </p>
          </InApp>
        </>
      ),
    },
    {
      id: "infirm-relative",
      title: "An adult relative with an impairment, and Manitoba's family tax benefit",
      body: (
        <>
          <p>
            The Canada caregiver amount for other infirm dependants (line 30450 of the return) is for a parent, grandparent, adult child or
            grandchild, brother, sister, aunt, uncle, niece or nephew of you or your spouse or partner, 18 or older, who depends on you because of
            an impairment. A relative other than a child or grandchild must have been resident in Canada at some time in the year. Each province
            and territory has its own amount for them.
          </p>
          <p>
            In Manitoba, that amount is the amount for infirm dependants (line 58200 of Form MB428): $8,720 less the dependant's net income, up to
            $3,605 for 2026. Manitoba's family tax benefit (line 8 of Schedule MB428-A, $2,752) and its personal tax credit (line 15 of Form
            MB479, $62) count only a dependant for whom an amount is claimed on line 58200 of a Form MB428, by you or your spouse or partner: none
            once the dependant's net income reaches $8,720. A spouse or partner who lived in another province or territory on December 31 files
            no Form MB428, so neither their infirm dependant nor the dependants whose disability amount they claim (line 7 of Schedule MB428-A,
            line 14 of Form MB479) are counted there. When you both lived in Manitoba, each of you claims your own $2,065 (line 1 of Schedule
            MB428-A), and the spouse or partner with the higher net income claims the dependants' amounts on lines 7 to 9; otherwise the one who
            lived in Manitoba claims those. A dependant who turned 18 in the year is counted either on line 8, as the relative with an impairment,
            or on line 9 as a child ($2,752 either way; on Form MB479, line 15, $62, or line 16, $26), never both.
          </p>
          <InApp>
            Credits asks each of you whether an adult relative with an impairment depends on you. If your spouse or partner also supports them,
            only one of you names them: the app doesn't split the claim between you. For a Manitoba return that claims line 58200, Personal info
            then asks about each dependant who turned 18 in the year and is counted on line 9 (not the one claimed as an eligible dependant on line
            58160), once for both of you, on the return of the person preparing: whether they are the relative named on Credits, by one of you
            who lived in Manitoba on December 31, for whom an amount above $0 is claimed on line 58200. A yes takes them off line 9 and line 16; a
            relative whose line 58200 is $0 isn't that relative, and stays on line 9 as a child. It has no usual answer: the Manitoba return
            isn't worked out until it is answered.
          </InApp>
        </>
      ),
    },
    {
      id: "tuition",
      title: "Tuition and transferring it",
      body: (
        <>
          <p>
            A college or university in Canada gives each student a T2202 with their eligible tuition fees and months of study. Fees paid to a
            school outside Canada come on a TL11A, TL11C or TL11D instead. The student claims the tuition on their own return first. Of this
            year's tuition, they can transfer what they don't need, up to $5,000 less what they used, to their spouse or common-law partner,
            or to a parent or grandparent, and carry the rest forward to a later year.
          </p>
          <p>
            The transfer is designated on the back of the T2202, on two lines: (1) the federal amount and (2) the provincial or territorial
            amount. The two can differ, because each province's or territory's Schedule (S11) works out its own maximum: some add education
            amounts, and its tax is not the federal tax. Line (2) is not for residents of Quebec, Alberta, Ontario or Saskatchewan on
            December 31.
          </p>
          <InApp>
            Credits asks the student for the federal amount, <b>Tuition to transfer to your spouse or partner</b>. In Nunavut, the Northwest
            Territories, Yukon, New Brunswick, Newfoundland and Labrador, Nova Scotia, Prince Edward Island, British Columbia and Manitoba,
            wherever the schedule has an amount to transfer, it also asks <b>Provincial or territorial tuition to transfer to your spouse or
            partner</b>: the most the schedule allows, the federal amount (line 24 of your federal Schedule 11, at most what line 23 allows)
            up to that, or none, each shown with what it comes to. Another amount isn't handled. Until you answer, the return takes the
            federal amount as an estimate and isn't printed. In Manitoba it is asked only when you transfer a federal amount, as Manitoba's
            Income Tax Act moves a Manitoba amount only to the person the federal amount goes to (section 4.6(14.1)). In British Columbia, an
            amount for a spouse or partner who gets no federal amount from you on Schedule 2 isn't handled: British Columbia's Act allows the
            transfer to a spouse entitled to the federal one (section 4.65), and whether that needs a federal amount isn't settled. For a
            spouse or partner who lived in another province or territory on December 31, the T2202 says special rules may apply, so only
            none is handled there. A parent or grandparent enters what the student designated to them: <b>Tuition transferred from a child
            or grandchild</b>, and its provincial or territorial amount, asked even when the federal amount is $0. In Manitoba, line 58600
            needs a federal amount from the same student (Manitoba's Income Tax Act, section 4.6(15)): the Manitoba amount is asked only
            with a federal amount, and you enter only the Manitoba amounts of the students who also transferred a federal amount to you, as
            the app takes one total and can't check each student. With a provincial or territorial amount, Credits also asks whether the
            student (each student, if the amount is for more than one) resided in your province or territory on December 31: where they
            normally live, so a student away at school usually still resides in your province or territory. If one didn't, special rules
            may apply, which the app doesn't handle: the return says so and isn't printed. Until you answer, it takes yes as an estimate
            and isn't printed.
          </InApp>
        </>
      ),
    },
    {
      id: "nunavut-single-parents",
      title: "Nunavut's supplement for single parents",
      body: (
        <>
          <p>
            Nunavut's cost of living tax credit (Form NU479, line 47900 of the return) adds a supplement for a single parent whose adjusted net
            income is more than $60,000: 2% of the amount over $60,000, up to $255.12. Nunavut's Income Tax Act counts you as a single parent if,
            at any time in the year, both of these were true together: you weren't married or living common-law, or were living apart from your
            spouse or partner because the relationship broke down (however recently); and you had custody and control of a child who was under
            18 and depended on you entirely, or 18 or older and depended on you entirely because of a mental or physical infirmity. With shared
            custody, you count only if you cared for the child at least half of the time. So a parent who married during the year, or whose
            child turned 18, can still claim it, and having no spouse on December 31 isn't enough by itself.
          </p>
          <InApp>
            Credits asks a resident of Nunavut whose adjusted net income is over $60,000 <b>Were you a single parent at any time in the year?</b>,
            and nobody else. Until you answer, the return takes no as an estimate and isn't printed. The answer is only for this supplement: the
            amount for an eligible dependant (line 30400) doesn't read it.
          </InApp>
        </>
      ),
    },
    {
      id: "province",
      title: "Province of residence",
      body: (
        <p>
          Your provincial tax is the tax of the province you lived in on December 31, even if you lived somewhere else for part of the year. Quebec
          residents also file a separate Quebec return (TP-1) with Revenu Québec, from the RL slips their employers and payers send with the
          T-slips. The app works it out with the federal return. Revenu Québec works out the solidarity tax credit, but only for someone who
          files Schedule D with the TP-1 and meets its conditions, among them that on December 31 you or your spouse was a Canadian citizen, a
          permanent resident, a protected person, or a temporary resident or the holder of a temporary resident permit who had been living in
          Canada for the last 18 months: the app doesn't print it, and names it on Finish and on the worksheet to fill in yourself. Revenu
          Québec can work out the senior assistance credit itself.
        </p>
      ),
    },
    {
      id: "quebec-year-end",
      title: "Quebec: a spouse who died, dependent children, the impairment amount and living alone",
      body: (
        <>
          <p>A few of Quebec's rules look past December 31:</p>
          <ul className="list-disc pl-5">
            <li>
              <b>A spouse who died in the year.</b> If your spouse or common-law partner died in the year while you were living together, and you
              had no new spouse on December 31, Revenu Québec counts them as your spouse on December 31 (TP-1 guide, line 12): your family income
              includes their income for the year, and their age amount, retirement income amount and unused credits can count on your return.
              Living together includes living apart for a reason other than a breakdown of your relationship (such as illness or work), or because
              of a breakdown for less than 90 days.
            </li>
            <li>
              <b>Dependent children for the drug insurance premium (Schedule K).</b> A child counts if you or your spouse received the Family
              Allowance from Retraite Québec for them for December (for a child born or adopted in December, for January of the next year), and
              so does a child 18 or older who transfers an amount to you or your spouse as a student (line 367). A child who moved in with you
              during December, whose December allowance went to their other parent, doesn't count; one who turned 18 in December counts if the
              December allowance was received for them.
            </li>
            <li>
              <b>The amount for a severe and prolonged impairment (line 376) in the year you turn 18.</b> It is reduced for each month someone
              received the supplement for handicapped children for you, which is paid until the month you turn 18.
            </li>
            <li>
              <b>Living alone all year.</b> Schedule B's amount for a person living alone (line 20) is for someone who lived all year in a home
              they kept, alone or only with people under 18 or their children, grandchildren or great-grandchildren 18 or older who were
              full-time students with an RL-8. It has no spouse condition: spouses who lived apart all year for a reason other than a breakdown of
              their relationship, such as care in a CHSLD, may each have it, and a couple enters the same amount on both Schedules B (TP-1 guide,
              line 361). Schedule D's line 12, for the solidarity tax credit, asks something else: whether you lived alone in a dwelling
              throughout the year, where you count as alone only if everyone you lived with was under 18. A parent living with a child of 20 who
              studies may have line 20, but answers No on line 12.
            </li>
          </ul>
          <InApp>
            Personal info asks a resident of Quebec who was widowed on December 31 (a common-law partner who died counts) whether their spouse or
            partner died in the year while they were living together. The app doesn't prepare that TP-1 yet: Finish says so, and the federal
            return is still worked out. Where the drug insurance premium is worked out (not for someone covered by a group plan all year), each
            dependant's card asks whether they are a dependent child for it, once for both of you; list a child 18 or older who transfers an
            amount to you as a dependant. Credits asks a resident of Quebec with the disability tax credit who turned 18 in the year whether the
            supplement was paid for them: every month until the birthday, and the app counts January to the month of the birthday (for a birthday
            on the 1st of a month, Revenu Québec may leave that month out, which gives a higher amount); or only some of those months, which the
            app doesn't work out yet. None
            of these has a usual answer: the TP-1 isn't worked out until each is answered. Credits asks everyone on a Quebec return whether
            they lived alone all year (Schedule B), a person with a spouse too, and, on each Quebec return, Schedule D's own question for line
            12, word for word: Finish then says which box to tick there. Until you answer it, the app assumes No; the TP-1's amounts don't
            depend on it. Line 20 is the couple's, on the return of the person preparing, when both Quebec returns are prepared here. A spouse who
            lived outside Quebec adds nothing to it, nor does one whose return isn't prepared here: if they lived alone all year too, prepare
            their return here as well.
          </InApp>
        </>
      ),
    },
    {
      id: "quebec-work-premium",
      title: "Quebec: the work premium and the senior assistance credit",
      body: (
        <>
          <p>
            Quebec's work premium (TP-1 line 456, Schedule P) is a refundable credit on work income, and the adapted work premium (Schedule P's
            column 2) is its version for someone who, or whose spouse, has a severe and prolonged impairment. Only an <b>eligible individual</b> gets
            either (Taxation Act, s. 1029.8.116.1 and 1029.8.116.2; TP-1 guide, line 456). On December 31 you must be 18 or older, have a spouse,
            be the mother or father of a child who lives with you, or be an emancipated minor, and none of these may apply to you:
          </p>
          <ul className="list-disc pl-5">
            <li>
              <b>A full-time student.</b> You were one for the year if you began a term in the year and completed it, in full-time attendance, in
              vocational training at the secondary level or in post-secondary studies (at least 9 hours a week of courses or work; 20 hours of
              instruction a month with a major functional deficiency). One such term is enough, whatever the months you worked. An RL-8 with an
              amount in box A shows it. A full-time student who was the mother or father of a child living with them on December 31 still
              qualifies.
            </li>
            <li>
              <b>Someone counts you as their child.</b> For the year, someone received the Family Allowance from Retraite Québec for you (unless
              you turned 18 before December 1), claimed the amount of Schedule A, line 21 for you, received an amount you transferred as a
              student on your Schedule S, or designated you as their dependent child on Schedule P, line 50.
            </li>
            <li>
              <b>The status condition.</b> On December 31 you weren't a Canadian citizen, an Indian registered under the Indian Act, a permanent
              resident, or a person on whom Canada conferred refugee protection. A work or study permit, or a refugee protection claim not yet
              decided, isn't one of these.
            </li>
          </ul>
          <p>
            The premium is higher with a <b>designated dependent child</b> (Schedule P, line 50), your child or your spouse's who is one of
            these: a child for whom you or your spouse received the Family Allowance for December; one under 18 at the end of the year who
            ordinarily lived with you, doesn't live with a child of their own and isn't an emancipated minor (in shared custody, only if you or
            your spouse had them at least 40% of the time in December); a full-time student under 18 at the end of the year for whom the amount
            of Schedule A, line 21 is claimed (or could be, but for their income); or a full-time student 18 or older with an RL-8 showing an
            amount in box A. Not a child who was confined to a prison or a similar institution at the end of the year, for more than 183 days
            in it. A child listed in your year who lived with their other parent at the end of it may not be one. You write the child's name on
            line 50 and their SIN on line 51 yourself, and a child you designate can't claim the work premium.
          </p>
          <p>
            A couple gets one premium, worked out on both spouses' work income, even when only one of them qualifies. Schedule P lets a couple
            split it; the app doesn't, and gives it to the spouse who qualifies or, when both do, to the one with the higher work income (with
            equal work income, the person preparing).
          </p>
          <p>
            For the work premium, a spouse counts only if they were <b>resident in Quebec</b> at the end of December 31 (TP-1 guide, line 456,
            "Spouse on December 31"; Taxation Act, s. 1029.8.116.1): resident for income tax purposes, where their home and ties were, not only
            where they were that day. With a spouse who lived outside Quebec, such as in Ontario for work, Schedule P is worked out as for
            someone without a spouse (its section 2), on your own work income and your own net income, and that spouse's impairment doesn't
            open the adapted work premium. Nor does a spouse count who was confined to a prison or a similar institution at the end of the year,
            for more than 183 days in it.
          </p>
          <p>
            The <b>senior assistance tax credit</b> (line 463) has a status condition of its own, one for the household: on December 31 you or
            your spouse was a Canadian citizen, a permanent resident, a protected person, or a temporary resident or the holder of a temporary
            resident permit who had been living in Canada for the previous 18 months (TP-1 guide, line 463; Taxation Act, s. 1029.8.61.103).
          </p>
          <InApp>
            Credits asks each question only where it can change the credit. Whether you have a dependent child to designate, where a child's rate
            would give a premium, once for a couple whose returns are both prepared here, on the return of the person preparing. Whether you were
            a full-time student, of each return with a premium. Whether a minor without a spouse is a parent or emancipated. Whether someone
            counted you as their child, of someone under 18, someone who turned 18 in December, or a student parent: choose Yes or No, as nothing
            is chosen for you and line 456 isn't worked out until you do. The status conditions are
            asked as Yes, No or Not sure, because they are needed to know if you qualify for the credit, and only where the app would otherwise
            give it: the work premium's of the spouse who claims it first, and of the other spouse only after a No, if they qualify otherwise; the
            senior credit's once, on the return that claims it. No gives no credit on that return; Not sure leaves the line not worked out, and
            Finish names the guide's conditions. The app keeps only the answer, with that year's return, never which status, and doesn't list it
            on the worksheet. For the work premium, a spouse whose return isn't prepared here is never asked the status condition: if they
            qualify, they may claim it on their own return. Where your spouse's return isn't prepared here and a work premium could be payable,
            Personal info asks whether they were resident in Quebec on December 31. If they were, and your family income is under the most at
            which a couple can get the work premium (column 1), Credits asks whether they had work income (if you are entitled to the amount
            for a severe and prolonged impairment yourself, only while your own work income is under the most the adapted work premium counts
            for a couple) and, if not, whether they were entitled to that amount (line 376), for the adapted work premium, where that could
            change it: not when you have it yourself, nor when your own work income is too low for an adapted work premium. A Yes to either
            leaves line 456 not worked out: it would need their return, so prepare it here too. Otherwise, the premium is worked out on your
            work income alone. Over that most, the adapted work premium (column 2), whose most is higher, is worked out without their work
            income or impairment, so it may be lower than Revenu Québec's: prepare their return here too. Each answer is a yes or a no, kept with
            that year's return; the impairment one is health information. The senior credit's condition is met if you or your spouse meets it, so
            that spouse can count there. The app has no question for your own or your spouse's prison condition of line 456 (a designated
            child's is in that question's help), nor for the senior credit's excluded individual (someone exempt from tax as a diplomat or the
            like, or confined to a prison). None of these questions has a usual answer: line 456 or 463 isn't worked out until each is answered.
          </InApp>
        </>
      ),
    },
    {
      id: "canadian-2026",
      title: "2026 Canadian returns",
      body: (
        <>
          <p>
            A 2026 return is filed the same way as a 2025 one, with 2026's rules and amounts. The CRA and Revenu Québec put out the 2026 forms (the T1,
            the TP-1 and the provincial and territorial forms) from December 2026 to February 2027. Among Quebec's changes for 2026, on the TP-1:
          </p>
          <ul>
            <li>
              <b>Municipal political contributions:</b> the tax credit for contributions to authorized municipal political parties and candidates
              (line 414) is abolished from 2026. A contribution made in 2026 gives no credit.
            </li>
            <li>
              <b>Childcare expenses (Schedule C):</b> the credit counts the childcare of a child who was under 14 at any time in the year, no longer
              under 16. The childcare of an older child generally doesn't count.
            </li>
            <li>
              <b>Home-support services for seniors (Schedule J):</b> the credit is 40% of the eligible expenses, up to a yearly limit (39% for 2025).
            </li>
          </ul>
          <InApp>
            <b>Returns</b> offers 2026 for Canada: the T1 with every province's and territory's forms, and the TP-1 for a Quebec resident. A 2026
            return is worked out with the 2026 rules, but its forms aren't out yet: <b>Finish</b> says it isn't ready to file and names each form that
            isn't out by agency (the CRA, Revenu Québec), and the download is the worksheet alone until they are. Taxi adds each of the CRA's forms
            once it is out, and for Revenu Québec's, which it doesn't fill in, the list of what to copy onto them by hand; don't file before. Taxi counts every RL-24 you add for childcare, so leave out the RL-24 of a child who was 14 or older all of 2026 (Taxi
            doesn't handle the childcare of an older child with an infirmity, which still counts). What a 2025 return can't do, a 2026 one can't
            either (a return for someone who has died, crypto-assets sold, traded, spent or given away), and someone without a SIN is told what to
            send the same way. Two measures Quebec announced for 2026 aren't worked out yet, so the TP-1 says so and can't be finished: net business
            income from farming, fishing, forestry and logging, a sawmill (other than a shingle or shake mill) or a pulp mill, which Quebec announced
            it will leave out of the income on which the health services fund contribution is paid for 2026 and 2027, and the new refundable credit
            for the transfer duties on a first home (with Quebec's first-time home buyers' credit), when you or your spouse claim the federal home
            buyers' amount. A farming or fishing business is refused by its form (T2042 or T2121); for a business, a profession or commission sales
            (Form T2125), the self-employment card on <b>Income</b> asks whether any of its income is from those activities, each spouse for their
            own business. Count a share of a partnership's business too. No answer is assumed, and a yes is refused. Where the return needs a 2026 amount the CRA hasn't published yet, such as the
            Canada workers benefit's for a resident of Quebec, Alberta or Nunavut with a lower income, it says so and can't be finished until it is.
          </InApp>
        </>
      ),
    },
    {
      id: "someone-who-died",
      title: "A return for someone who has died",
      body: (
        <>
          <p>
            A final return is filed for everyone who dies. It reports their income, and the increase in value of their property, up to the date
            of death: their capital property is considered disposed of just before death at its fair market value. Property that goes to a spouse
            or common-law partner generally passes at its cost, unless the legal representative chooses otherwise. Up to three optional returns
            can be filed too, none of them required. The legal representative files the final return on paper, mailed to the tax centre, and
            signs it. The CRA's due dates for a final return for a death in 2025:
          </p>
          <ul className="list-disc pl-5">
            <li>a death from January 1 to October 31, 2025: April 30, 2026;</li>
            <li>a death from November 1 to December 31, 2025: six months after the death, on the same day of the month;</li>
            <li>
              when the person or their cohabiting spouse or common-law partner ran a business: June 15, 2026 for a death from January 1 to
              December 15, 2025, and six months after the death for one from December 16 to 31.
            </li>
          </ul>
          <p>
            A balance owing is due by the payment date, which isn't always the filing date. A return for the year before the death that wasn't
            filed yet is filed by the legal representative too: when the death came on or before its usual due date, it is due six months after
            the death. On Revenu Québec's TP-1, "Succession" follows the person's name, and the date of death goes on line 20.
          </p>
          <InApp>
            Personal info asks whether each adult has died, in the year or after it, before this return was filed. The app doesn't prepare either
            return yet: Finish says so, and the forms aren't printed. Someone widowed on December 31 is asked whether they split pension income
            with the final return of their spouse or partner who died in the year (Form T1032), or, in Quebec, transferred retirement income
            (Schedule Q): the split goes on both returns, so the survivor's return isn't prepared either. A survivor who married again, or became a
            common-law partner, in the year of the death isn't asked: a split with the late spouse's final return isn't handled for them, so don't
            prepare their return here if they made one. In Quebec, someone widowed on December 31 is also asked whether their spouse or partner
            died in the year while they were living together: Revenu Québec then counts that spouse on the survivor's TP-1, which the app doesn't
            prepare yet (<DocLink to="tax-basics" section="quebec-year-end">Quebec: a spouse who died, dependent children, the impairment
            amount and living alone</DocLink>).
          </InApp>
        </>
      ),
    },
    {
      id: "late-spouse-reduction",
      title: "The low-income tax reduction after a spouse or partner died (Newfoundland and Labrador, Nova Scotia, New Brunswick)",
      body: (
        <>
          <p>
            In Newfoundland and Labrador, Nova Scotia and New Brunswick, the low-income tax reduction (Form NL428, NS428 or NB428) is worked out on
            the family's adjusted income: your net income and your spouse's or common-law partner's. If your spouse or partner died in the year and
            you were living together then (not apart for 90 days or more because your relationship broke down), they still count for it: their net
            income for the year is added to yours, and the reduction's amount for a spouse or partner applies, with Newfoundland and Labrador's family
            threshold, in place of the amount for an eligible dependant. Nova Scotia counts them only if they were resident in Nova Scotia on the day
            they died. This can raise the reduction or end it, depending on their income. It is claimed once, on your return or on their final return;
            in Newfoundland and Labrador, and in New Brunswick if they were resident there on the day they died, the final return can claim the part
            your return doesn't use.
          </p>
          <InApp>
            Personal info asks a resident of Newfoundland and Labrador, Nova Scotia or New Brunswick who was widowed on December 31 whether their
            marital status changed in the year from married or living common-law (Schedule 5's box 55220), where the reduction with such a spouse or
            partner could be more than $0. After a yes, Credits asks whether you were living together when they died, in Nova Scotia whether they
            were resident there on the day they died, and their net income for the year. The app claims the reduction on your return: Finish says it can't also be claimed on
            their final return and, in Newfoundland and Labrador and New Brunswick, names what that return may still claim. Where the reduction would
            be $0 with them at any income, nothing is asked.
          </InApp>
        </>
      ),
    },
    {
      id: "moved-reduction",
      title: "The low-income tax reduction of someone who moved to or from Canada (Newfoundland and Labrador, Nova Scotia, New Brunswick, Prince Edward Island)",
      body: (
        <>
          <p>
            The low-income tax reductions of Newfoundland and Labrador, Nova Scotia, New Brunswick and Prince Edward Island (Forms NL428, NS428,
            NB428 and PE428) are only for someone who was resident in the province on December 31. Someone who left Canada during the year and
            didn't come back before it ended isn't, so they can't claim it, though their province's tax is still worked out. Someone who came to
            live in Canada during the year is, and so is someone who left and came back before the year ended. In New Brunswick and Prince Edward
            Island, the part of the reduction one spouse or common-law partner doesn't use goes to the other only if they were resident in the
            province on December 31 too; in Newfoundland and Labrador it can go to a spouse or partner who left Canada.
          </p>
          <p>
            Nova Scotia and Prince Edward Island count the income of someone who didn't live in Canada all year as if they had: their net world
            income for the year, line 23600 of their return plus their net income from outside Canada while they weren't resident (Nova Scotia
            Income Tax Act, s. 35(2); Prince Edward Island Income Tax Act, s. 32(6)). This is so for you and for your spouse or partner, so each
            net income in the family's adjusted income (NS428 line 65, PE428 line 68, in each spouse's column) can be more than their line 23600,
            and the reduction smaller, though the forms themselves say line 23600. In Nova Scotia, a spouse or partner who died in the year counts
            the same way.
          </p>
          <p>
            Newfoundland and Labrador's Act has no such rule, so its reduction takes line 23600. New Brunswick's borrows the federal definition of
            adjusted income for the GST/HST credit, which counts world income for someone who didn't live in Canada all year; whether that part
            comes with it isn't settled. The app follows the CRA's Form NB428 and its New Brunswick guide, which take line 23600 from both returns;
            the other reading would give a newcomer with income from abroad a smaller reduction.
          </p>
          <InApp>
            Personal info asks a resident of one of these provinces who moved to or from Canada whether they were a resident of Canada on December
            31, where the reduction would be more than $0: until you answer, the reduction isn't worked out. The app gives it to the spouse who is
            eligible; someone who answers No claims none of their own. When both spouses' returns are prepared here and they live in the same
            province, the one with less of the province's tax isn't asked once the other is known to have been resident on December 31 (they lived
            in Canada all year, or answered Yes), unless, in New Brunswick and Prince Edward Island, some of the reduction is left for them: their
            answer would change nothing. In Nova Scotia and Prince Edward Island, it takes the world income from your
            income for the rest of the year, which Personal info asks, less the part of it reported on this return, and Finish and the worksheet
            say that line 65 or 68 holds it. Someone who moved and sold real estate or shares in the year is asked whether any of it, other than
            real estate in Canada, was owned on a day they came (or came back) to live in Canada: its gain is measured from its value that day,
            which the app doesn't work out as if they had lived here all year yet, so after a Yes the reduction isn't worked out and Finish says so.
            Real estate in Canada keeps its cost when someone arrives, so its gain is the same either way. It is asked where the reduction could be
            more than $0 had they lived in Canada all year, worked out with the taxable capital gains of each spouse who moved taken out (property
            worth less on arriving than it cost before has a smaller gain that way), and there the December 31 question comes first. Credits asks
            whether your spouse or partner whose return isn't prepared here, or in Nova Scotia your spouse or partner who died in the year and counts,
            moved to or from Canada in the year and sold property they owned on the day they moved, or had it counted as sold when they left or died,
            where the family's reduction is more than $0: after a Yes, the reduction isn't worked out either. In Nova Scotia, neither question is
            asked when the return that claims the reduction has no Nova Scotia tax for it to reduce, nor in Prince Edward Island when it has no
            Prince Edward Island tax, unless a spouse or partner whose return isn't prepared here could take what is left of it.
          </InApp>
          <InApp>
            Not worked out yet: property that your spouse or partner whose return isn't prepared here, or a late spouse, owned on moving and that
            was worth less than it cost before, which could give a reduction where the app gives none; taxable Canadian property other than real
            estate in Canada (such as shares of a private company that get most of their value from real estate in Canada), which a Yes still
            refuses; a building's terminal loss counted as if resident all year; and business assets and the capital cost allowance of property
            owned on arriving, which the app doesn't ask about. New Brunswick's reduction, whose reading is open, asks none of this.
          </InApp>
        </>
      ),
    },
    {
      id: "moved-credits",
      title: "The provincial credits of someone who moved to or from Canada (Form 479)",
      body: (
        <>
          <p>
            Some of the refundable credits on a province's Form 479 are only for someone who was resident in the province on December 31, as their Acts
            say: Nova Scotia's volunteer firefighters and ground search and rescue tax credit and its children's sports and arts tax credit (Nova Scotia
            Income Tax Act, ss. 38A(3)(a) and (3A)(a) and 38C(2)(a)), Newfoundland and Labrador's physical activity tax credit (its Income Tax Act, 2000, s.
            17.5(2)(a)), and British Columbia's sales tax credit and renter's tax credit (British Columbia Income Tax Act, ss. 8(1) and 8.3(1)). Someone
            who left Canada during the year and didn't come back before it ended can't claim them; someone who came to live in Canada during the year
            can, and so can someone who left and came back before the year ended. British Columbia's $75 for a spouse or common-law partner is only for
            one who was resident in British Columbia on December 31 too, and only one of such a couple claims the credit; a spouse or partner who left
            Canada claims none of it, though their income still counts in the family's. The federal amount for volunteer firefighters and search and
            rescue volunteers (line 31220) is claimed in full.
          </p>
          <p>
            The other Form 479 credits the app works out (Manitoba's, Saskatchewan's, Ontario's, Yukon's, the Northwest Territories' and Nunavut's, and
            British Columbia's home renovation tax credit for seniors and persons with disabilities) ask for residence in the province on the last day
            of the taxation year, which each Act takes, for someone who left Canada, as their last day in Canada: someone who left from that province
            can claim them, as their other conditions allow. For the fees and expenses of Nova Scotia's children's sports and arts credit, Newfoundland
            and Labrador's physical activity credit, British Columbia's home renovation credit and Ontario's seniors' public transit credit, their Acts
            allow someone who moved only the part that applies to the time they were resident: the app takes what you enter as that part, so enter only
            the part for the time you lived in Canada.
          </p>
          <p>
            British Columbia's sales tax and renter's credits count the income of someone who didn't live in Canada all year as if they had: their net
            world income for the year, line 23600 of their return plus their net income from outside Canada while they weren't resident (British
            Columbia Income Tax Act, ss. 8(1.2) and 8.3(3)), and their spouse's or partner's the same way. So the family income on Form BC479 (lines 1
            to 6) can be more than line 23600, and the credits smaller, though the form says line 23600.
          </p>
          <InApp>
            Personal info asks someone who moved to or from Canada whether they were a resident of Canada on December 31, where one of these credits
            would be more than $0: in Nova Scotia with volunteer service or sports and arts fees, in Newfoundland and Labrador with physical activity
            fees, and in British Columbia where the sales tax or renter's credit, worked out as if you could claim it, would be. Until you answer, that
            credit isn't worked out. When both spouses' returns are prepared here, the spouse is asked after the person preparing, only where their
            answer can still change a credit. Finish and the worksheet say when line 1 of Form BC479 holds net world income. Someone who moved to
            or from Canada and sold real estate or shares in the year is asked, where the sales tax or renter's credit would be more than $0 (on their
            return or their spouse's or partner's, as it counts both incomes), whether any of it, other than real estate in Canada, was owned on a
            day they came (or came back) to live in Canada: after a Yes, those credits aren't worked out yet, and Finish says so. Where the credits
            are $0 it isn't asked, so property worth less on arriving than it cost before, which could give a credit had they lived in Canada all
            year, isn't counted yet. When your spouse's or partner's return isn't prepared here, the app takes them to have lived with you in
            British Columbia on December 31.
          </InApp>
        </>
      ),
    },
    {
      id: "crypto-assets",
      title: "Crypto-assets",
      body: (
        <>
          <p>
            Selling crypto-assets, trading or exchanging them for money or for other crypto-assets, using them to buy goods or services, and
            giving them away may each result in a disposition, and other situations can too. A disposition gives a capital gain or loss, or
            business income or a business loss, depending on whether the activity is a business. Crypto-assets received as payment for goods or
            services you sold are a barter transaction: their value is income of your business. In Quebec, everyone who owned, received, used or
            disposed of crypto-assets in the year files Revenu Québec's Cryptoasset Return (form TP-21.4.39-V) with the TP-1.
          </p>
          <InApp>
            Income asks whether you sold, traded, spent or gave away crypto-assets: the app doesn't work out a disposition yet, so Finish says so
            and the forms aren't printed. Crypto-assets received as payment go under self-employment. A resident of Quebec who disposed of none
            is asked whether they owned, received or used any: for a yes, Finish and the worksheet name form TP-21.4.39-V to fill in yourself,
            and the return still prints.
          </InApp>
        </>
      ),
    },
    {
      id: "no-sin",
      title: "Filing without a SIN",
      body: (
        <>
          <p>
            The CRA accepts a paper return from someone who has no social insurance number (SIN): the SIN box is left blank, and the return goes
            with a cover letter explaining why there is no SIN or why one can't be obtained, and a certified copy of a proof of identity, such as
            a passport. Someone who can get a SIN applies to Service Canada. When Service Canada can't issue one, the CRA may give a temporary
            tax number (TTN). A TTN or an individual tax number (ITN) is written where the federal return asks for the SIN.
          </p>
          <p>
            Form T1261 is the CRA's application for an individual tax number (ITN) for non-residents. It is mailed on its own, with certified
            copies of identity documents, to the CRA's ITN Unit in Sudbury (allow six to eight weeks); only a section 216 return is sent with it.
            Its instructions say who may apply.
          </p>
          <p>
            For the TP-1, Revenu Québec's guide says: if you don't have a SIN, apply for one from Service Canada; if you applied but haven't
            received it by the time you file, enclose a note with your return.
          </p>
          <InApp>
            Personal info asks whether you have a SIN, a TTN or an ITN from the CRA instead, or none of these yet, and never the number: you write
            it on the paper return, and the answer isn't listed on the worksheet. With none, Finish and the worksheet name the cover letter and
            the certified proof of identity to send with the return (for a resident of Quebec, with the federal return), and Revenu Québec's words
            for the TP-1. With a TTN or an ITN, Finish says where it goes.
          </InApp>
        </>
      ),
    },
    {
      id: "us-income",
      title: "Income from the United States",
      body: (
        <>
          <p>
            Canada taxes its residents on their worldwide income: US wages, interest and dividends go on the T1, in Canadian dollars (the Bank of
            Canada's average for 2025 is 1.3978 to the US dollar), and the US tax on them gives a foreign tax credit (Form T2209, and Form T2036 for
            the provincial credit). US social security and Medicare tax on US wages counts too. For a U.S. citizen, US tax counts only up to
            what the United States would tax someone who isn't a citizen: on US wages, the tax on those wages alone, and on US interest and
            dividends the treaty's rates, none on interest and 15% of dividends. Wages from a US employer for work done in Canada are Canadian
            employment income, not foreign income.
          </p>
          <InApp>
            Income asks about income from outside Canada. With your US return for the same year in the profile too, Income offers its amounts, converted, to use:
            the W-2 wages for work in the United States, with the US tax on them up to a non-citizen's and the social security and Medicare tax
            on them, and the US interest and dividends. W-2 wages for work done in Canada aren't brought over, and this return has no place yet
            for wages without a T4: the panel says so. Quebec's return doesn't take foreign income yet: it says so. The Bank of Canada publishes
            a year's average on the last business day of that year: until it is out, the panel brings nothing over and says why.
          </InApp>
        </>
      ),
    },
  ],
};

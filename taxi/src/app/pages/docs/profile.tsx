import { DocLink, type DocTopic } from "./parts.tsx";

// Docs › Profile and personal info: the people, who is in a year, and step 1 of a tax year, field by field.

export const profile: DocTopic = {
  slug: "profile",
  title: "Profile and personal info",
  summary: "Who is in the profile, who is in each tax year, and the facts no document shows.",
  group: "app",
  sections: [
    {
      id: "people",
      title: "Add the people",
      body: (
        <>
          <p>
            Open <b>Profile</b> in the navigation. Start with yourself, the profile's owner (in a profile shared with you, that is the person who shared it). Then add the others who live with you:
          </p>
          <ul>
            <li>
              <b>Spouse or partner:</b> your spouse or common-law partner. There can be one.
            </li>
            <li>
              <b>Child</b> or <b>other dependant:</b> someone you support, such as a child or a parent who lives with you.
            </li>
          </ul>
          <p>
            For each person, enter their name and birth date. Use the names as they appear on their tax slips: in a later step, AI uses the names to
            decide whose document each file is. The people stay the same from one year to the next. You can't remove yourself.
          </p>
          <p>
            <b>Remove</b> asks first: removing someone deletes their facts, answers and slips (confirmed ones too) in every tax year they are in.
            Files uploaded in their return stay in the year. To leave someone out of one year only, change who is in that year instead.
          </p>
        </>
      ),
    },
    {
      id: "start-a-year",
      title: "Start a year: who is in it",
      body: (
        <>
          <p>
            On <b>Returns</b>, choose <b>Start</b> <i>year</i>, then whose return it is: Canada's or the United States'. A year is of one country,
            and you can start it for the other too: a U.S. citizen living in Canada, or someone who lived or earned income in both countries,
            files both. Once a year is started for one, Returns offers <b>Also file for</b> <i>year</i> <b>in</b> the other; each has its own
            people, facts, slips and files, and pages name it by its year and country (the <i>year</i> Canadian returns, the <i>year</i> US
            returns). The app lists everyone in the profile with a
            box to tick. Only you are ticked to begin with:
          </p>
          <ul>
            <li>
              <b>You</b> are always in your own year.
            </li>
            <li>
              <b>Your spouse or partner:</b> tick them to prepare both returns together. Each of you still files your own return (in a US year, a married couple filing jointly files one return together); together, the app
              can later decide who claims shared credits, such as donations and medical expenses, so the two of you pay less. Leave them unticked to
              prepare only your return.
            </li>
            <li>
              <b>Children and other dependants:</b> tick those who lived with you that year.
            </li>
          </ul>
          <p>
            Someone missing? Choose <b>Add a new person</b>: it opens the Profile page, and <b>Back to Start</b> <i>year</i> brings you back to the
            list. To change who is in a year later, use <b>Change</b> under <b>People in the</b> <i>year</i> <b>Canadian returns</b> (or{" "}
            <b>US returns</b>) on <b>Returns</b>. Someone taken out of a year loses their facts, answers and slips for that year, and the files uploaded in their return; a file that still holds someone else's slip stays, in the person preparing's return.
          </p>
        </>
      ),
    },
    {
      id: "marital-status",
      title: "Marital status on December 31",
      body: (
        <>
          <p>
            Choose your status on the last day of the year, as the T1 and Form 1040 ask it. If it changed during the year, the status on December 31
            counts.
          </p>
          <p>
            The choices follow the Profile. With a spouse or partner there, choose married or living common-law (in a US year, married),
            even if their return isn't prepared this year. In a US year, Personal info then asks whether the two of you weren't married to
            each other on December 31: common-law partners in Canada who never married each other, registered domestic partners and partners
            in a civil union aren't spouses of each other for the federal return, and Taxi doesn't prepare their US returns yet. Without
            one, choose single, widowed, divorced or separated (in a US year, legally separated, under a decree). In a US year, if a
            marriage ended in the year by an annulment, choose divorced, so the year asks about community property. An annulment may also
            change earlier years' returns filed as married, which may need to be amended on Form 1040-X (IRS Publication 501); Taxi doesn't
            prepare Form 1040-X. If you add or remove a spouse later, the year asks for the status again.
          </p>
          <p>
            In a Canadian year, the tax treats married and common-law couples the same; the T1 only has a separate box for each. The app doesn't
            prepare the return for the year of a separation yet. See <DocLink to="tax-basics" section="spouses">Spouses and common-law partners</DocLink>.
          </p>
        </>
      ),
    },
    {
      id: "filing-status",
      title: "Filing status (a US year)",
      body: (
        <>
          <p>
            In a US year, a married couple chooses how to file. <b>Married filing jointly</b> is one return with both incomes on it, prepared on the
            return of the person preparing: your spouse must be in the year (add them under <b>People in the</b> <i>year</i> <b>US returns</b> on <b>Returns</b>), and taking
            them out of the year makes it separate. <b>Married filing separately</b> is a return each. Filing separately, each dependant is claimed
            on one of the two returns: each dependant's card asks <b>Claimed on whose return</b>. Filing separately, you are considered
            unmarried, so head of household with a qualifying person, when your spouse was a nonresident alien for some or all of the year
            (asked when their return isn't prepared here), or when you lived apart all of the last 6 months of the year, paid over half the cost
            of your home, and your child, stepchild or foster child lived there more than half the year as your dependent, or would have but for
            your release to their other parent.
          </p>
          <p>
            Unmarried, the app works out the filing status from your answers: single; head of household, with a qualifying child or relative
            who lived with you more than half the year when you paid over half the cost of keeping up your home, or with your father or mother,
            your dependent, when you paid over half the cost of keeping up their home all year (someone who can be claimed as a dependent is
            head of household only through their qualifying child, unless the person who can claim them needn't file and files none, or one
            only to get back tax withheld or estimated tax paid); or qualifying surviving spouse, when your spouse died in one of the two
            years before the tax year, you could have filed jointly for that year, and your child or stepchild lived with you all year as your
            dependent, or would have but for their income, their joint return or someone being able to claim you. If your spouse died in the tax year, you can file jointly for that year: the
            app doesn't prepare that return yet, and says so. Finish shows a hint when filing jointly or separately would cost a married couple less. See{" "}
            <DocLink to="us-tax-basics" section="filing-status">Filing status</DocLink>.
          </p>
        </>
      ),
    },
    {
      id: "province-and-residency",
      title: "Province and residency (a Canadian year)",
      body: (
        <>
          <p>On each return, choose the province the person lived in on December 31, and say whether they lived in Canada all year.</p>
          <p>
            The app prepares returns for every province and territory. A resident of Quebec gets two returns: the federal one and Revenu Québec's
            TP-1. If the person moved to or from Canada during the year, answer No: Personal info then asks for the days they lived in Canada and
            their income for the rest of the year, and the personal amounts are reduced by the days in Canada. The app doesn't prepare a Quebec
            return (TP-1) for the year of a move yet: it says so on that return.
          </p>
          <p>
            The spouse amount and similar credits go down by the spouse's net income for the days the person lived in Canada: for the whole year
            if they lived here all year. If the person moved and the spouse's return is prepared here too, Personal info asks whether the spouse
            lived in Canada on the same days (the app then works it out from the spouse's return) and, if not, the spouse's net world income on
            the person's days. When the spouse's return isn't prepared here, it asks the spouse's net world income for the year, and for the
            person's days too if the person moved. Credits that depend on family income use both spouses' net incomes for the year.
          </p>
          <p>
            For a person who moved, each spouse amount (the spouse or common-law partner amount, the Canada caregiver amount for the spouse,
            and the province's or territory's) is then limited to what a full-year resident of Canada could claim, which takes the spouse's
            net world income for the whole year (Income Tax Act, s. 118.91): a spouse who earned more outside the person's days in Canada
            can bring it down, to nothing. Each amount has its own limit, as the CRA says, so for a spouse with an infirmity the Canada
            caregiver amount for the spouse (line 30425, and British Columbia's caregiver amount for a spouse) can go down, even to nothing,
            when the spouse earned nothing outside those days: it is what the caregiver amount adds over the spouse amount, and a full-year
            resident's spouse amount, not prorated, can take up more of it. Where a limit lowers an amount, Finish and the worksheet say so,
            and Schedule 5 and the Form 428 show a full-year resident's working wherever the rows can still add up.
          </p>
          <p>
            In Newfoundland and Labrador, Nova Scotia, New Brunswick and Prince Edward Island, the low-income tax reduction is only for someone
            resident in the province on December 31: Personal info asks a person who moved whether they were a resident of Canada on December 31,
            where the reduction would be more than $0 (when both spouses' returns are prepared here in the same province, the one with less of the
            province's tax isn't asked once the other is known to have been resident then, unless in New Brunswick or Prince Edward Island some of
            it is left for them). Someone who left Canada in the year and didn't come back before it ended can't claim it
            (in Newfoundland and Labrador, they can still take the part their spouse or partner doesn't use). In Nova Scotia and Prince Edward Island,
            it counts each spouse's income as if they had lived in Canada all year: their net world income, line 23600 plus their income from
            outside Canada while not resident. Someone who moved and sold property is asked whether they owned any of it, other than real estate in
            Canada, on a day they came to live in Canada, and Credits asks whether a spouse or partner whose return isn't prepared here (in Nova
            Scotia, also one who died in the year) moved to or from Canada with property they sold: after a Yes, the reduction isn't worked out yet.
            See <DocLink to="tax-basics" section="moved-reduction">The low-income tax reduction of someone who moved to or from Canada</DocLink>.
          </p>
          <p>
            Some provincial credits of Form 479 are only for someone resident in the province on December 31 too: Nova Scotia's volunteer
            firefighters and ground search and rescue credit and its children's sports and arts credit, Newfoundland and Labrador's physical
            activity credit, and British Columbia's sales tax and renter's credits. Personal info asks the same question where one of them would be
            more than $0 (in Nova Scotia with volunteer service or sports and arts fees, in Newfoundland and Labrador with physical activity fees,
            in British Columbia where the sales tax or renter's credit could be), and British Columbia's count each spouse's net world income, as
            Nova Scotia's and Prince Edward Island's reductions do. See{" "}
            <DocLink to="tax-basics" section="moved-credits">The provincial credits of someone who moved to or from Canada (Form 479)</DocLink>.
          </p>
        </>
      ),
    },
    {
      id: "ca-questions",
      title: "About each adult (a Canadian year)",
      body: (
        <p>
          Personal info also asks two things about each adult on a Canadian return. Whether the person has died, in the year or after it but
          before this return was filed: the app doesn't prepare a return for someone who has died yet, so the return says so and its forms aren't
          printed (see <DocLink to="tax-basics" section="someone-who-died">A return for someone who has died</DocLink>). And whether they have a
          social insurance number (SIN), a temporary tax number (TTN) or an individual tax number (ITN) from the CRA instead, or none of these
          yet. It never asks for the number: you write it on the paper return, and the answer isn't listed on the worksheet. With none, Finish
          and the worksheet name what goes with the return (see <DocLink to="tax-basics" section="no-sin">Filing without a SIN</DocLink>).
        </p>
      ),
    },
    {
      id: "state-and-residency",
      title: "State and residency (a US year)",
      body: (
        <>
          <p>
            On each return, choose the state the person lived in on December 31 (or the District of Columbia), and say whether they were a U.S.
            citizen or resident alien all year.
          </p>
          <p>
            The app prepares the federal Form 1040 whatever the state. For a resident of California or New York, it also prepares that state's
            return (Form 540 or Form IT-201), and asks what it needs, such as where in New York you lived. For another state, the page says
            whether it has an income tax return to file with other software. Someone living outside the United States on December 31, such as a
            U.S. citizen living in Canada, chooses <b>Outside the United States</b>: there is no state return, and Income asks about their Canadian
            income (see <DocLink to="us-tax-basics" section="living-in-canada">living in Canada</DocLink>). Someone in a state on December 31 who
            lived outside the United States for part of the year chooses that state, and answers Yes to "You lived outside the United States for
            part of the year": the return then asks where their main home was, and Income asks everyone in a state about income from Canada or
            another country. Married to a spouse who wasn't a U.S.
            citizen or resident alien, they file separately, or as head of household with a qualifying person. A nonresident spouse treated as a
            U.S. resident under the choice a couple made for an earlier year, still in effect, is a resident alien all year: answer Yes, and
            check the box on Form 1040 for a spouse treated as a resident and write their name, which the app doesn't fill in. Making that
            choice for the year takes a joint return with a statement both spouses sign, which the app doesn't prepare. A nonresident alien files
            Form 1040-NR, and a dual-status alien (a resident for only part of the year) Form 1040 with a dual-status statement if a resident on
            December 31, and Form 1040-NR otherwise; the app prepares none of these: answer No, and the return says so. Someone who came to live in
            the United States during the year finds in IRS Publication 519, First Year of Residency, from which day they are a resident alien.
          </p>
          <p>
            In a community property state (Arizona, California, Idaho, Louisiana, Nevada, New Mexico, Texas, Washington and Wisconsin),
            income a married couple has while their permanent legal home is there may be community income. Separate returns may then have to
            divide it, with deductions and tax withheld, between the spouses on Form 8958. Taxi doesn't prepare Form 8958 yet, so Personal
            info asks about it where it can change your return. Filing separately, it asks whether your home was in one of those states at
            some time in the year while you were married, and whether your spouse's was (with both returns here, your spouse's own state and
            answer count). It also asks whether you had income that year from a pension or property from a time when your home was there, or
            from real estate in one of those states, and whether you were a registered domestic partner in the year while you or your
            partner had a home in California, Nevada or Washington. Divorced or legally separated, it asks the same about you and your
            former spouse. Filing jointly, it asks whether either of you had another marriage or registered domestic partnership that ended
            in the year, with a home in one of those states at some time during it. With a spouse or partner added, it asks whether the two
            of you weren't married to each other on December 31. Not married, it asks whether you were a registered domestic partner while
            you or your partner had a home in California, Nevada or Washington, where partners may have community income too. Registered
            domestic partners, partners in a civil union and common-law partners in Canada who never married each other aren't spouses of
            each other for the federal return, so they can't file jointly or as married filing separately with each other. A Yes to any of
            these means Taxi can't prepare the federal return yet, and it says so. Taxi asks only about these nine states. It doesn't check
            community property under another country's law, which may also divide income between spouses' separate returns.
          </p>
        </>
      ),
    },
    {
      id: "us-questions",
      title: "About you and your dependants (a US year)",
      body: (
        <>
          <p>
            Personal info then asks what the federal return reads about each person on it, and only that: for example, whether someone can
            claim you as a dependent, whether you are blind, whether you have a social security number valid for employment, and for some returns
            whether you paid over half the cost of keeping up your home. It never asks for the number itself.
          </p>
          <p>
            Without a social security number valid for employment, it asks which number the IRS knows the person by instead (a social
            security number that isn't valid for employment, an ITIN, one renewed or applied for with Form W-7, one issued after the
            return's due date, or none of these; for a dependant, an ATIN too), never the number. With an ITIN applied for with Form W-7,
            it asks when the return is mailed, only where a credit that needs the number by the due date rests on it; neither answer is listed
            on the worksheet. It also asks whether
            each adult has died before the return was filed. See{" "}
            <DocLink to="us-tax-basics" section="ssn">The social security number</DocLink> and{" "}
            <DocLink to="us-tax-basics" section="died">Someone who has died</DocLink>.
          </p>
          <p>
            Each dependant in the year has a card with the questions that decide who is a qualifying child or relative, such as their relationship
            to you (for a parent, grandparent or stepparent, another relative or a descendant, how they are related, where it decides), the months they lived with you and whether
            they have a social security number; child care and college expenses for them are
            entered there too. For a child born in the tax year, count the months since their birth, the month they were born included: when your
            home was theirs for more than half of that time, the app counts them as living with you all year, as the IRS does. For someone who died
            in the tax year, count only the part of the year they were alive: 12 if your home was theirs all of that time, 7 if more than half of
            it, and otherwise the months they lived with you, or 0 for a child also born that year. For your father or mother who lived with you half the
            year or less, the card asks whether you paid over half the cost of their home; for your child who
            lived with you half the year or less, whether their other parent released them to you (Form 8332) and the release's conditions; for a
            dependant who could be someone else's qualifying child, whether they lived more than half the year with that person; and for your child,
            whether you released them to their other parent. See{" "}
            <DocLink to="us-tax-basics" section="dependents">Dependents and head of household</DocLink>.
          </p>
          <p>
            Married and not filing jointly, you get no standard deduction when your spouse itemizes deductions on their own U.S. return,
            whatever its filing status (Form 1040-NR included): filing separately, and as head of household when you count as unmarried only
            because your spouse was a nonresident alien. When your spouse's return isn't prepared here, Personal info asks whether your spouse
            itemizes on their own U.S. return. When it is, the app works out your two returns each way and keeps whichever costs the two of
            you less: filing separately, a couple either both itemize deductions or both take the standard deduction; when one of you files
            as head of household living apart from the other, the choice is whether that spouse itemizes, which leaves the spouse filing
            separately no standard deduction (Form 1040, line 12b), and the head of household's return says when it takes the standard
            deduction for that reason. California has the same rule for its own returns, apart from the federal choice:
            when your spouse's California return is prepared here too, the app takes whichever deducts more for the two of you together (once
            both returns can be worked out, it works out your California returns both ways and keeps whichever costs the two of you less);
            when your spouse's return isn't prepared here, a California resident filing separately is asked whether their spouse itemizes on
            their California return.
          </p>
        </>
      ),
    },
    {
      id: "saving",
      title: "Saving the step",
      body: (
        <>
          <p>
            People are saved as you add or change them, and who is in the year with <b>Save people</b>. The year's facts are saved with <b>Save</b> or{" "}
            <b>Save and continue</b>. If something is still missing, <b>Save and continue</b> saves what you entered and lists what is left.
            When nothing is missing, the step shows a check mark. While it saves, the step can't be changed. If an answer doesn't fit, such as
            part of a day, the answers aren't saved and the reason shows under it.
          </p>
          <p>
            If someone else changed the same year while you were editing, your save is refused and nothing is lost on their side. Choose{" "}
            <b>Reload</b> to see their changes: what you typed stays, except where they changed the same answer (theirs shows), and you can save
            again.
          </p>
        </>
      ),
    },
  ],
};

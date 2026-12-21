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
            The choices follow the Profile. With a spouse or partner there, choose married or living common-law (in a US year, married), even if
            their return isn't prepared this year. Without one, choose single, widowed, divorced or separated (in a US year, legally separated,
            under a decree). If you add or remove a spouse later, the year asks for the status again.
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
            on one of the two returns: each dependant's card asks <b>Claimed on whose return</b>.
          </p>
          <p>
            Unmarried, the app works out the filing status from your answers: single; head of household, with a qualifying child or relative,
            when you paid over half the cost of keeping up your home; or qualifying surviving spouse, when your spouse died in one of the two years
            before the tax year and a child lived with you all year. If your spouse died in the tax year, you can file jointly for that year: the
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
            income (see <DocLink to="us-tax-basics" section="living-in-canada">living in Canada</DocLink>). Married to a spouse who wasn't a U.S.
            citizen or resident alien, they file separately, or as head of household with a qualifying person. A nonresident or dual-status
            alien files Form 1040-NR, which the app doesn't prepare: answer No, and the return says so. Filing separately in a community property state (Arizona, California,
            Idaho, Louisiana, Nevada, New Mexico, Texas, Washington or Wisconsin), each spouse reports half of the income earned together, which
            the app doesn't work out: it says so on the return.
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
            Each dependant in the year has a card with the questions that decide who is a qualifying child or relative, such as their
            relationship to you, the months they lived with you and whether they have a social security number; child care and college expenses
            for them are entered there too. For a child born in the tax year, count the months since their birth, the month they were born included:
            when your home was theirs for more than half of that time, the app counts them as living with you all year, as the IRS does.
          </p>
          <p>
            Filing separately, a couple either both itemize deductions or both take the standard deduction. When your spouse's return is
            prepared here too, the app works out your two returns both ways and keeps whichever costs the two of you less. When it isn't,
            Personal info asks whether your spouse itemizes. California has the same rule for its own returns, apart from the federal choice:
            a California resident filing separately is asked whether their spouse itemizes on their California return.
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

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
            Each spouse files their own return. Some amounts can be claimed by either one, such as donations and medical expenses, so it can matter
            who claims them. See <DocLink to="profile" section="start-a-year">Start a year: who is in it</DocLink>.
          </p>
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
          files Schedule D with the TP-1: the app doesn't print it, and names it on Finish and on the worksheet to fill in yourself. Revenu
          Québec can work out the senior assistance credit itself.
        </p>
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

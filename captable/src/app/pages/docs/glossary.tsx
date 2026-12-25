import type { ReactNode } from "react";
import { DocLink, anchorId, type DocSection, type DocTopic } from "./parts.tsx";

// Docs › Glossary: the terms the app uses, A–Z, each with an id of its own (anchorId) so other topics can link to it.
// The sections are built from the list: one per first letter, numbers first.

const TERMS: readonly (readonly [term: string, definition: ReactNode])[] = [
  ["409A valuation", <>An independent estimate of the fair market value of a private company's common stock, used in the US to set option exercise prices. It is generally presumed reasonable for up to twelve months, unless something material changes. See <DocLink to="equity-basics" section="409a-valuations">409A valuations</DocLink>.</>],
  ["83(b) election", <>A US tax filing that lets the holder of restricted stock be taxed when the shares are transferred to them (on their value then, minus what they paid) instead of as they vest. It must be filed with the IRS no later than 30 days after the transfer, which isn't always the grant date. See <DocLink to="equity-basics" section="restricted-stock">Restricted stock</DocLink>.</>],
  ["Acceleration", <>Vesting that speeds up when certain events happen. Single trigger: one event is enough, such as a sale of the company. Double trigger: two are needed, typically a sale of the company and the holder's job ending within a set period. In Cap Table, an acceleration is recorded during a termination.</>],
  ["AI agent", <>An AI assistant, such as Claude or Codex, that someone connects to Cap Table on insulinapps.com. It acts with that person's role and permissions, and no more. See <DocLink to="getting-started" section="who-can-do-what">Who can do what</DocLink>.</>],
  ["API client", "Another system set up by an app admin on insulinapps.com to read or change Cap Table's records, with a role of its own. Its changes appear in the history under its name."],
  ["Archive", <>One zip file with every record and document of the company, which an app admin exports on Company › System and can restore into an organization with no company. Holders' tax ids and the Esign connection stay out of it. See <DocLink to="everyday-tasks" section="archive">The company archive</DocLink>.</>],
  ["As-of date","The date a figure describes. Cap Table can show the cap table as of any date; an import's as-of date is the date its files describe."],
  ["Assumption", "In an import preview, a choice Cap Table made where the files leave something open, such as a default it applied."],
  ["Audit log", "The record of every change in the company: what changed, who made it and when. Shown under Recent Activity, and downloadable from Reports."],
  ["Authorized shares", "The most shares of a class the company may issue, as set in its charter."],
  ["Board consent", "A written approval by the board of directors, for example of an option grant. Cap Table asks for it when a grant is recorded."],
  ["Book entry", "A share recorded only in the company's records, with no certificate. In Cap Table, every outstanding share lot has a stock certificate that Cap Table generates."],
  ["Cancellation", "Ending options or warrants before they are exercised, for example when a holder waives them or a grant was never signed. Depending on the plan's rules, cancelled options may go back to the pool."],
  ["Cap table", "The record of who owns a company: its shares, and the options, warrants and SAFEs that can become shares."],
  ["Certificate", "A document showing ownership of shares. Cap Table generates each share lot's stock certificate as a PDF and keeps a record of each certificate: its number, holder, class, quantity, issue date and status (void once the shares are no longer outstanding)."],
  ["Change of control", "A sale or merger of the company in which control passes to new owners. It is the usual trigger for acceleration."],
  ["Cliff", "The first part of a vesting schedule, during which nothing vests. When it ends, everything that would have vested until then vests at once."],
  ["Common stock", "The basic class of shares, usually held by founders and employees. Employee options are usually options to buy common stock."],
  ["Company contact", "The person or team holders contact about their equity, shown at the bottom of every page of the holder view."],
  ["Company e-mail domains", "The domains of the company's own work addresses, listed by an admin. An address at one of them signs in only as an individual's own address, and each individual has one company and one personal address."],
  ["Company resources", "Documents every holder can open, such as the equity plan, the notice of exercise form and the privacy notice."],
  ["Console role", "The role a person has in their Insulin organization or on Cap Table alone: Owner, Admin, Editor or Viewer (the Insulin console also has User), or a custom role. It decides what they can do in Cap Table."],
  ["Conversion ratio", "How many shares of common stock one share of preferred stock converts into."],
  ["Custom role", <>A role an organization's owner makes for Cap Table on insulinapps.com from its permissions: Record changes, View the cap table and See own holdings. See <DocLink to="getting-started" section="custom-roles">Access to Cap Table only, and custom roles</DocLink>.</>],
  ["Dilution",<>The fall in each holder's percentage of the company when new shares are issued. See <DocLink to="equity-basics" section="dilution">Dilution</DocLink>.</>],
  ["Discount", "In a SAFE, a percentage off the price new investors pay, used to work out the SAFE's price when it converts."],
  ["Early exercise", "Exercising options before they vest, when the grant allows it. The shares received are usually restricted stock, which may be forfeited or bought back by the company if the holder leaves before they vest. Cap Table records only exercises of vested options."],
  ["Equity plan", "The document under which a company grants options and other equity awards, and reserves shares for them: the option pool."],
  ["Execution pending", "A grant that hasn't been signed by both the holder and the company. While the holder's signature is missing it can't be exercised; one that waits only for the company's countersignature can. Someone who records changes marks it executed once both have signed, or Cap Table does once every box placed on an agreement sent for signature is filled in."],
  ["Exercise", "Buying the shares an option or a warrant entitles its holder to, by paying the exercise price. Cap Table records exercises of vested options."],
  ["Exercise deadline", "The last day an option can be exercised: the end of its exercise window after the holder leaves, and never later than its expiration date. Holders see it as the contractual deadline."],
  ["Exercise price", "The price per share paid to exercise an option or a warrant. Also called the strike price."],
  ["Exercise window", <>How long someone has to exercise vested options after leaving the company, also called the post-termination exercise period. See <DocLink to="equity-basics" section="exercise-windows">Leaving the company</DocLink>.</>],
  ["Expiration date", "The date after which an option or a warrant can no longer be exercised."],
  ["Expiry run", "The options and warrants whose deadline has passed, listed by Process due items for someone who records changes to review and confirm, until expiry is switched to automatic."],
  ["Fair market value (FMV)", "What a share is worth on a given date. For a private US company, it usually comes from a 409A valuation."],
  ["Form 3921", "The IRS form a company furnishes to an employee for each exercise of incentive stock options (ISOs) in a year, by January 31 of the next year, and files with the IRS. Copy B is the employee's. In Cap Table: Compliance & Tax › Tax forms, for app admins; holders find theirs under Tax forms."],
  ["Fully diluted", "A way of counting shares that also counts shares that could be issued later; agreements define it in different ways. In Cap Table: outstanding shares as converted into common (except a share class marked to be left out), outstanding options and warrants as if exercised, and the shares still available in the equity plans. SAFEs count only once they convert."],
  ["Grant", "An award of options to a holder under an equity plan, with its quantity, exercise price, vesting and other terms."],
  ["Grant date", "The date a grant is made, usually the date the board approves it."],
  ["Holder", "Someone who holds equity in the company. Holders with the Viewer role (or User, in the Insulin console) see their own holdings in Cap Table's holder view."],
  ["Holder view", "What a holder sees in Cap Table: their own holdings, vesting, deadlines, How to exercise and documents, and nothing about anyone else. An admin can turn it off for every holder at once, on Company › System."],
  ["Holder window", "With it on, a holder sees their holdings while they hold a security and until April 30 of the year after their last one ended. An admin turns it on in Company › Profile & Settings; it's off unless turned on."],
  ["How to exercise", "The holder view's page about the company's exercise process: what can be exercised, the notice of exercise, who to send it to and how to pay."],
  ["Import", <>Setting up a company in Cap Table from Pulley's reports or the Cap Table spreadsheet template. See <DocLink to="importing">Importing your cap table</DocLink>.</>],
  ["ISO (incentive stock option)", <>A US stock option that can be granted only to employees and can get favorable tax treatment if its rules are met. See <DocLink to="equity-basics" section="isos-and-nsos">ISOs and NSOs</DocLink>.</>],
  ["ISO deadline", "The last day an ISO can be exercised as an ISO after employment ends: normally three months after the termination, or one year after a permanent and total disability. Exercised later, it is taxed as an NSO. After the holder's death, special rules let the estate or heirs exercise it as an ISO until the option expires."],
  ["ISO/NSO split", "How ISO grants divide between ISO and NSO under the $100,000-a-year limit, which counts all of the holder's ISOs from the company and its parent or subsidiary companies, in the order they were granted, by the year their options first become exercisable. Cap Table's split counts only this company's grants."],
  ["Issued and outstanding", "Shares the company has issued that stockholders still hold."],
  ["Leave of absence", "A period away from work, recorded on a stakeholder. A long leave without a guaranteed return can move an ISO deadline."],
  ["Legend", "A statement on a share certificate, or recorded with uncertificated shares, describing restrictions on the shares, such as limits on reselling them."],
  ["Liquidation preference", <>The right of preferred holders to be paid a set amount, often what they invested, before common holders when the company is sold or wound down. See <DocLink to="equity-basics" section="liquidation-preferences">the note on liquidation preferences</DocLink>.</>],
  ["Material event", "Something that can change what the company's shares are worth, such as a new financing round. Once one is flagged, the current 409A valuation needs review before new grants can be priced."],
  ["Merge", "Combining two records of the same stakeholder into one. A merge never changes a number, and it can be undone."],
  ["Notice of exercise", "The signed form a holder sends to the company to exercise options."],
  ["NSO (non-qualified stock option)", "A stock option that isn't an ISO. NSOs can be granted to employees, directors, advisors and consultants. In the US, when an NSO is exercised for vested shares, the spread is generally taxed as ordinary income; unvested shares follow different timing rules."],
  ["Opening balance", <>A holding imported as a starting balance on a date, when the source files don't show every step of how it came about. It reflects the files as Cap Table read them at the import, without the history before that date. See <DocLink to="importing" section="opening-balances">Opening balances</DocLink>.</>],
  ["Option pool", "The shares an equity plan reserves for awards. Each grant uses part of it."],
  ["Outside counsel", "A stakeholder marked as the company's outside lawyer. They see their holdings only while they hold vested shares or vested options, and never sign in with a company address."],
  ["Outstanding", "For shares: issued and still held by stockholders. For options and warrants: granted or issued, and not yet exercised, cancelled or expired."],
  ["Par value", "A nominal value per share stated in the charter, often a tiny fraction of a cent. It says little about what a share is worth."],
  ["Payment instructions", "The bank details and reference holders use to pay for an exercise. An owner or admin sets them, and holders see them only on the How to exercise page."],
  ["Permission", "One thing a custom role allows in Cap Table: Record changes (which includes viewing everything), View the cap table (read only) or See own holdings (the holder view)."],
  ["Portal access", "An admin's override of whether a holder sees their holdings: by the company's rules (the default), kept open after their holder window ends, or closed."],
  ["Post-money and pre-money","For a SAFE, whether its valuation cap includes the SAFE money (post-money) or is measured before it (pre-money). For a financing round, the company's valuation after or before the new investment."],
  ["Preferred stock", <>Shares, usually sold to investors, with rights common stock doesn't have, such as a liquidation preference. See <DocLink to="equity-basics" section="common-and-preferred">Common and preferred stock</DocLink>.</>],
  ["Preview as stakeholder", "Seeing a holder's holdings, exercise instructions and documents as the holder sees them, with every action disabled; the holder's Docs entry isn't part of it. Everyone in the company workspace can use it from a stakeholder's page or the Stakeholders list."],
  ["Preview mode", "Using Cap Table in the console's preview or on your own computer, as a stand-in owner, with a practice database that never reaches the published app."],
  ["Process due items", <>The dashboard action that records what has fallen due: scheduled terminations whose date has come, and expiries. See <DocLink to="everyday-tasks" section="due-items">Process due items</DocLink>.</>],
  ["Recovery address", "An address added for a holder who lost access to their mailbox. It signs in 24 hours after it's added, so the holder has a day to notice a change they didn't ask for, unless an admin waives the wait."],
  ["Repurchase right", <>The company's right to buy back shares in certain situations, most often unvested restricted shares when the holder leaves. See <DocLink to="equity-basics" section="repurchase-rights">Repurchase rights</DocLink>.</>],
  ["Restricted stock", "Shares owned from the start but subject to vesting. If the holder leaves, unvested shares are often forfeited or subject to a company repurchase right, as the award and company documents provide."],
  ["Return to pool", "A plan's rules for whether cancelled, expired or repurchased awards go back to the option pool or are retired."],
  ["Reversal", <>How a mistake is corrected in Cap Table: the whole change is undone, with a reason, and the original stays in the history, marked as reversed. See <DocLink to="everyday-tasks" section="reversals">Correcting a mistake</DocLink>.</>],
  ["SAFE", <>A simple agreement for future equity: money invested now that converts into shares later, usually in a priced financing round. See <DocLink to="equity-basics" section="safes">SAFEs</DocLink>.</>],
  ["Scheduled termination", "A termination recorded with a future date. Vesting continues until then, and it takes effect when due items are processed on or after that date."],
  ["Securities Status", "The lists that need an owner's or admin's attention: grants waiting for signatures, scheduled terminations, repurchase windows, options of former holders, and upcoming expirations."],
  ["Security", "A single holding: a share lot, an option grant, a warrant or a SAFE."],
  ["Share class", "A kind of share with its own terms, such as common stock or Series A preferred."],
  ["Share unit", "The smallest fraction of a share the company records: whole shares unless set otherwise. It can't change once the first record is in."],
  ["Spread", "The difference between a share's fair market value and an option's exercise price."],
  ["Stakeholder", "Anyone who holds, or held, equity in the company: a person or an institution."],
  ["Stakeholder Portal", "The settings for what holders see: the company contact, the company resources, the notice of exercise form, the privacy notice and the How to exercise text."],
  ["Strike price", "Another name for the exercise price."],
  ["Termination", "Recording that someone has left: vesting stops, unvested awards are cancelled, and exercise windows begin."],
  ["Tranche", "One step of a vesting schedule: the amount that vests on one date."],
  ["Valuation cap", "In a SAFE, the highest company valuation used to work out the price at which it converts."],
  ["Vesting", <>Earning equity over time. Unvested options or shares can be lost if the holder leaves. See <DocLink to="equity-basics" section="vesting">Vesting</DocLink>.</>],
  ["Vesting schedule", "How and when a grant vests: its length, cliff and how often it vests."],
  ["Vesting start date", "The date a vesting schedule counts from, often the holder's first day."],
  ["Vesting stop date", "The date vesting stops when someone leaves: the termination date, unless an earlier one is chosen."],
  ["Warrant", <>The right to buy shares at a fixed price before an expiration date, usually issued to lenders, investors or partners rather than under an equity plan. See <DocLink to="equity-basics" section="warrants">Warrants</DocLink>.</>],
];

/** "0–9" for terms that start with a number, else the term's first letter. */
function letterOf(term: string): string {
  const first = term.charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : "0–9";
}

function sections(): DocSection[] {
  const ordered = [...TERMS].sort(([a], [b]) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true }));
  const letters = new Map<string, (typeof ordered)[number][]>();
  for (const entry of ordered) letters.set(letterOf(entry[0]), [...(letters.get(letterOf(entry[0])) ?? []), entry]);
  return [...letters].map(([letter, entries]) => ({
    id: `glossary-${anchorId(letter.replace("–", "-"))}`,
    title: letter,
    body: (
      <dl className="divide-y">
        {entries.map(([term, definition]) => (
          <div key={term} className="py-2.5">
            <dt id={anchorId(term)} tabIndex={-1} className="font-semibold text-foreground">{term}</dt>
            <dd className="mt-1">{definition}</dd>
          </div>
        ))}
      </dl>
    ),
  }));
}

export const glossary: DocTopic = {
  slug: "glossary",
  title: "Glossary",
  summary: "The terms used in Cap Table and in these docs, A to Z.",
  group: "equity",
  generalInformation: true,
  compactContents: true,
  sections: sections(),
};

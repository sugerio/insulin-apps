import { SHARES_PER_PROFILE } from "#shared";
import { DocLink, DocTable, type DocTopic } from "./parts.tsx";

// Docs › Sharing and access: Taxi is personal (each person's profile is theirs, by their sign-in address), how a profile
// is shared and with which roles, switching between profiles, leaving, what happens when someone's account changes, and
// what a person's own AI agents and API clients reach (server/lib/identity.ts, shared/access.ts effectivePermissions).

export const sharing: DocTopic = {
  slug: "sharing",
  title: "Sharing and access",
  summary: "Your profile is yours alone; share it with your spouse or a tax professional, and open the ones shared with you.",
  group: "app",
  sections: [
    {
      id: "yours-alone",
      title: "Taxi is yours alone",
      body: (
        <>
          <p>
            Taxi is a personal app. Everyone with an Insulin Apps account can use it, whether or not they belong to an organization, and each
            person has a tax profile of their own, where they are the <b>Owner</b>. Taxi knows you by the e-mail address you sign in with: your
            profile is the one for that address.
          </p>
          <p>
            No organization has a say in it. The owners and admins of your organizations can't see your profile, give anyone a role in it or take
            yours away, and Taxi isn't listed among an organization's people and roles. Who else can open your profile is up to you, on the{" "}
            <b>Sharing</b> page under <b>Settings</b>.
          </p>
          <p>Returns prepared in an organization's Taxi, before Taxi became personal, aren't shown here.</p>
        </>
      ),
    },
    {
      id: "share",
      title: "Share your profile",
      body: (
        <>
          <p>
            Select <b>Settings</b> in the navigation: it opens <b>Sharing</b> (see <DocLink to="settings">Settings</DocLink>). Under{" "}
            <b>Share with someone</b>, enter the person's e-mail address, choose their role and select <b>Share</b>. Taxi e-mails them that
            you shared it; if the e-mail can't be sent, the page says so, and you can tell them yourself. A profile can be shared with up to{" "}
            {SHARES_PER_PROFILE} people.
          </p>
          <p>
            They sign in to Insulin Apps with that address (signing up first, if they have no account) and open Taxi. Your profile is then under{" "}
            <b>Shared with you</b> on their Sharing page, and in the profile switcher. They see the same profile you do: the same people, years,
            returns and files.
          </p>
          <ul>
            <li>
              <b>Your spouse or partner:</b> a couple's two returns are prepared together, in one profile. Share yours with them as Editor or Admin
              so you can both work on both returns. See <DocLink to="profile">Profile and personal info</DocLink>.
            </li>
            <li>
              <b>A tax professional:</b> as Viewer to review your returns, or as Editor to fix them.
            </li>
          </ul>
          <p>Sharing, changing a role and removing someone are done in the browser, by a person.</p>
        </>
      ),
    },
    {
      id: "roles",
      title: "What each role can do",
      body: (
        <>
          <DocTable
            label="Roles on a profile"
            columns={["Role", "In the profile"]}
            rows={[
              ["Owner", "The person whose profile it is: everything, and it stays theirs. Nobody can remove them."],
              ["Admin", "Everything an editor does, and shares the profile with others, changes their roles and removes them, as the owner does."],
              ["Editor", "Prepares the returns: adds and changes the people, starts tax years, uploads, enters and confirms slips, answers the questions, and downloads the forms."],
              ["Viewer", "Sees the profile and every return, and downloads the files and forms, but changes nothing."],
            ]}
          />
          <p>
            Everyone the profile is shared with sees who else has it, and each person's role. A change of role counts from their next action.
          </p>
        </>
      ),
    },
    {
      id: "switch",
      title: "Open a profile shared with you",
      body: (
        <p>
          The menu at the top of the navigation says whose returns are open, and your role on them. Select it to see your own returns and every
          profile shared with you, and choose one to open it; Taxi starts again on <b>Returns</b>. The choice is kept in this browser. You can also
          open one from <b>Shared with you</b> on the Sharing page. If a profile stops being shared with you while you have it open, its pages
          say it isn't shared with you: choose your own from the menu. The next time you open Taxi, it opens your own.
        </p>
      ),
    },
    {
      id: "change-remove-leave",
      title: "Change a role, remove someone, or leave",
      body: (
        <>
          <p>
            On the Sharing page, the owner and the profile's admins change someone's role from the list, or select <b>Remove</b>; Taxi asks
            first. The person can no longer open the profile from then on.
          </p>
          <p>
            Anyone a profile is shared with can leave it: select <b>Leave</b> beside your own name in its list. Taxi then opens your own returns.
            To come back, the owner or an admin shares it with you again.
          </p>
          <p>Every share, change of role, removal and leaving is recorded, with who did it and when.</p>
        </>
      ),
    },
    {
      id: "accounts",
      title: "When an account changes",
      body: (
        <>
          <p>
            <b>Leaving an organization</b>, or being given another role in one, changes nothing in Taxi: your profile and the profiles shared with
            you stay as they are.
          </p>
          <p>
            <b>If your Insulin Apps account is suspended or deleted</b>, you can no longer sign in, so you can't open Taxi. Your profile and its
            shares are kept, tied to your address: if you sign in again with the same address, you find your profile and everything still shared
            with you. People you shared your profile with keep their access until you remove them.
          </p>
          <p>
            <b>If your sign-in address changes</b>, Taxi sees a new person: the profile of your old address stays with that address. Before the
            change, share your profile with your new address as Admin to keep working on it.
          </p>
        </>
      ),
    },
    {
      id: "ai-agents",
      title: "AI agents and API clients",
      body: (
        <>
          <p>
            You can connect your own AI agents to Taxi, such as Claude Code, Codex or ChatGPT, from <b>Connect AI</b> under <b>Settings</b>,
            Insulin Apps' own page. You give each one <b>Viewer</b> or <b>Editor</b> access, and you can disconnect it there at any time. Your own
            API clients, once Insulin Apps offers API access for Taxi, follow the same rules.
          </p>
          <p>
            An agent or API client reaches your own profile and every profile shared with you, as you do in the browser, but never with more than
            its access or your role on that profile: the lower of the two.
          </p>
          <DocTable
            label="What an agent or API client may do on a profile"
            columns={["Your role on the profile", "With Viewer access", "With Editor access"]}
            rows={[
              ["Owner or Admin", "Reads", "Reads and prepares"],
              ["Editor", "Reads", "Reads and prepares"],
              ["Viewer", "Reads", "Reads"],
            ]}
          />
          <p>
            No agent or API client shares a profile, changes or removes a share, leaves one, or sees who else a profile is shared with: that is
            done in the browser, by a person. Each change one makes is recorded with which agent or client made it. It lists the profiles it can
            open, with what it may do on each, with <code>GET /api/profiles</code>, and names one with <code>?profile=</code>; Taxi's API is
            published at <code>GET /api/catalog</code>.
          </p>
          <p>
            <b>If you own a profile</b>: the people you share it with can open it with their own AI agents and API clients too, never with more
            than the role you gave them. Their agents may send what they read to other services, as they could with a copy they download. Taxi
            checks the share at every request, so changing their role or removing them applies from their next request. The Sharing page says so,
            and Returns tells you once while your profile is shared, until you dismiss it in that browser.
          </p>
          <p>
            AI reads up to 100 uploaded files a day for each profile; AI agents and API clients, whoever's they are, may ask for at most 50 of them.
          </p>
        </>
      ),
    },
  ],
};

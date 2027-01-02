import { DocLink, type DocTopic } from "./parts.tsx";

// Docs › Settings: what is under Settings in Taxi's navigation (Sharing, then Connect AI), and that Insulin Apps' own
// settings pages (Integrations, API access, Connect AI) appear there only when Taxi offers them.

export const settings: DocTopic = {
  slug: "settings",
  title: "Settings",
  summary: "What is under Settings in Taxi's navigation: Sharing, then the Insulin Apps pages Taxi offers there, such as Connect AI.",
  group: "app",
  sections: [
    {
      id: "under-settings",
      title: "What is under Settings",
      body: (
        <>
          <p>
            <b>Settings</b> is at the foot of the navigation, after <b>Docs</b>. Select it to open its first page, <b>Sharing</b>: who can open the
            profile that is open, and the profiles shared with you. See <DocLink to="sharing">Sharing and access</DocLink>.
          </p>
          <p>
            On a page under Settings, a second column beside the navigation lists Settings' pages, with the one you are on marked. Settings isn't
            a page of its own: it groups these pages. Every role on a profile sees it, as everyone can open Sharing.
          </p>
          <p>
            The profile menu at the top of the navigation also links to <b>Sharing</b>.
          </p>
        </>
      ),
    },
    {
      id: "insulin-apps-pages",
      title: "Integrations, API access and Connect AI",
      body: (
        <>
          <p>
            In other Insulin Apps apps, Settings also lists <b>Integrations</b> (stored credentials for outside services), <b>API access</b>{" "}
            (programs that call the app's API) and <b>Connect AI</b> (AI agents), which are Insulin Apps' own pages on insulinapps.com.
          </p>
          <p>
            Taxi offers <b>Connect AI</b>, for your own AI agents (see <DocLink to="sharing">Sharing and access</DocLink>), and lists it under
            Settings after Sharing, for you alone: no organization has a say in Taxi. Integrations and API access it doesn't offer yet. Settings
            lists only the pages Insulin Apps gives Taxi for you, so none of its entries leads to a page that isn't there. A personal app such as
            Taxi has no <b>People</b> page: who can open your profile is decided on Sharing.
          </p>
        </>
      ),
    },
    {
      id: "collapse",
      title: "Collapsing, and small screens",
      body: (
        <p>
          The column of Settings' pages collapses to its icons with the button in its header, on its own or with the navigation; each icon then
          shows its page's name as a tooltip. This browser remembers the choice. On a phone or a narrow window, the menu button opens the
          navigation; on a page under Settings, Settings' pages are listed below the rest.
        </p>
      ),
    },
  ],
};

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Outlet, useLocation } from "react-router";
import {
  BookOpen, Bot, Check, ChevronsUpDown, KeyRound, LayoutGrid, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plug, Send, Settings, SunMoon, UserRound,
  X, type LucideIcon,
} from "lucide-react";
import { PROFILE_ROLE_LABELS, routes, type Me, type ProfileSummary } from "#shared";
import { Avatar, AvatarFallback } from "@/components/ui/avatar.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
  SidebarProvider, useSidebar,
} from "@/components/ui/sidebar.tsx";
import { TooltipProvider } from "@/components/ui/tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { apiRequest } from "../api/client.ts";
import { useMe } from "../auth/AuthProvider.tsx";
import { personName, profileName, roleLabel } from "../auth/access.ts";
import { PreviewStrip } from "../auth/guards.tsx";
import {
  NAVIGATION, groupNavigation, matchNavigation, navigationFor, navigationRole, readNavCollapse, settingsNavigation, visibleNavigation,
  writeNavCollapse, type NavCollapse,
} from "../lib/navigation.ts";
import {
  httpUrl, initials, PlatformAccountContext, settingsPages, signOut, usePlatformAccount, type PlatformAccount, type SettingsPage,
} from "../lib/platform.ts";
import { openProfile } from "../lib/profile.ts";
import { BrandMark } from "./BrandMark.tsx";
import { NavIcon } from "./Icon.tsx";
import { CrumbSlotContext } from "./Page.tsx";

// The shell around every page: the navigation every Insulin app shares (DESIGN.md §3.2 at the repository's root),
// built from shadcn/ui's Sidebar. Taxi is a personal app (DESIGN.md §2.6), which no organization has a say in, so in
// the organization switcher's place is the profile switcher: your own returns, or a profile shared with you. Then the
// app's sections from the navigation manifest (`insulin.navigation` in package.json) for the person's role on the
// open profile, then Docs and Settings, and the person at the bottom. Settings' level 2 lists the manifest's settings
// items (`section: "settings"`: Sharing), then the platform's settings pages `/__insulin/me` gives this person for Taxi
// (Integrations, API access, Connect AI; never People, which a personal app has none of). Settings is drawn only when
// that list has an entry for this person, and links to its first; Settings is a section, never a page of the app's
// (the gateway keeps `/settings/*`). Level 2 shows on a settings item's page. Each level collapses to its icons (a
// collapsed item's label is its `title` and `aria-label`), remembered in this browser (`insulin-nav`). On a narrow
// screen both levels open stacked in a sheet from the menu button beside the breadcrumb.

const PANELS_ID = "insulin-nav";
const L1_ID = "insulin-nav-primary";
const L2_ID = "insulin-nav-section";
const SETTINGS_ICONS: Record<SettingsPage, LucideIcon> = { integrations: Plug, api: KeyRound, "connect-ai": Bot };

/** An entry of Settings' level 2: one of the app's own pages (`to`), or one of the platform's, on the apex (`href`). */
type SettingsEntry = { key: string; label: string; icon: ReactNode } & ({ to: string } | { href: string });

export function AppLayout() {
  const [collapse, setCollapse] = useState<NavCollapse>(readNavCollapse);
  function setLevel(level: keyof NavCollapse, value: NavCollapse[keyof NavCollapse]) {
    setCollapse((current) => {
      const next: NavCollapse = { ...current, [level]: value };
      writeNavCollapse(next);
      return next;
    });
  }
  // Level 1 is shadcn's sidebar, controlled here so its state is the one this browser remembers.
  return (
    <TooltipProvider>
      <SidebarProvider open={collapse.l1 === "expanded"} onOpenChange={(open) => setLevel("l1", open ? "expanded" : "collapsed")}>
        <Shell collapse={collapse} setLevel={setLevel} />
      </SidebarProvider>
    </TooltipProvider>
  );
}

function Shell({ collapse, setLevel }: {
  collapse: NavCollapse;
  setLevel: (level: keyof NavCollapse, value: NavCollapse[keyof NavCollapse]) => void;
}) {
  const me = useMe();
  const location = useLocation();
  const platform = usePlatformAccount();
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const [crumbSlot, setCrumbSlot] = useState<HTMLElement | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  const role = navigationRole(me);
  const items = useMemo(() => navigationFor(NAVIGATION, role), [role]);
  const settings = useMemo<SettingsEntry[]>(() => [
    ...settingsNavigation(NAVIGATION, role).map((item) => ({ key: item.key, label: item.label, icon: <NavIcon name={item.icon} />, to: item.path })),
    ...settingsPages(platform).map(({ key, label, href }) => {
      const Glyph = SETTINGS_ICONS[key];
      return { key, label, icon: <Glyph aria-hidden="true" />, href };
    }),
  ], [role, platform]);
  const inDocs = location.pathname === "/docs" || location.pathname.startsWith("/docs/");
  // Pages are matched against every item the role sees, so a settings item's page selects Settings and the item.
  const match = inDocs ? null : matchNavigation(visibleNavigation(NAVIGATION, role), location.pathname);
  const inSettings = match?.section === "settings";
  const l1Collapsed = collapse.l1 === "collapsed" && !isMobile;
  const l2Collapsed = collapse.l2 === "collapsed" && !isMobile;
  const currentOf = (key: string, path: string) => (match?.key === key ? (location.pathname === path ? "page" : "true") : undefined);

  // A new page closes the narrow screens' sheet.
  useEffect(() => {
    setOpenMobile(false);
  }, [location.key, setOpenMobile]);
  useEffect(() => {
    if (!openMobile || isMobile) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenMobile(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openMobile, isMobile, setOpenMobile]);

  const chose = () => setOpenMobile(false);

  // Settings' level 2, on a settings item's page.
  const level2 = inSettings ? (
    <SidebarGroup className="px-0">
      <SidebarMenu>
        {settings.map((entry) => (
          <SidebarMenuItem key={`${"to" in entry ? "app" : "platform"}-${entry.key}`}>
            <NavEntry target={entry} label={entry.label} icon={entry.icon} current={"to" in entry ? currentOf(entry.key, entry.to) : undefined}
              collapsed={l2Collapsed} onClick={chose} />
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  ) : null;

  return (
    <div className="flex min-h-svh w-full" data-insulin-shell="" data-l1={collapse.l1} data-l2={collapse.l2} data-menu={openMobile ? "open" : "closed"}>
      <a className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
        href="#main">Skip to content</a>
      <div id={PANELS_ID} className="contents">
        <Sidebar collapsible="icon" id={L1_ID} onMobileCloseAutoFocus={(event) => { event.preventDefault(); menuButton.current?.focus(); }}>
          <SidebarHeader>
            {isMobile ? (
              <Button type="button" variant="ghost" size="sm" className="self-end" onClick={() => setOpenMobile(false)}>
                <X aria-hidden="true" /> Close navigation
              </Button>
            ) : <ProfileSwitcher me={me} platform={platform} collapsed={l1Collapsed} />}
          </SidebarHeader>
          <SidebarContent>
            <nav aria-label="Primary" className="flex flex-1 flex-col">
              {groupNavigation(items).map((group, index) => (
                <SidebarGroup key={`${group.heading ?? ""}-${index}`}>
                  {group.heading ? <SidebarGroupLabel id={`insulin-nav-group-${index}`}>{group.heading}</SidebarGroupLabel> : null}
                  <SidebarMenu aria-labelledby={group.heading ? `insulin-nav-group-${index}` : undefined}>
                    {group.items.map((item) => (
                      <SidebarMenuItem key={item.key}>
                        <NavEntry target={{ to: item.path }} label={item.label} icon={<NavIcon name={item.icon} />} current={currentOf(item.key, item.path)}
                          collapsed={l1Collapsed} onClick={chose} />
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroup>
              ))}
              {/* The platform's items, in every app: the in-app Docs, and Settings when its level 2 has an entry (see above). */}
              <SidebarGroup className="mt-auto">
                <SidebarMenu>
                  <SidebarMenuItem>
                    <NavEntry target={{ to: "/docs" }} label="Docs" icon={<BookOpen aria-hidden="true" />} current={inDocs ? "page" : undefined}
                      collapsed={l1Collapsed} onClick={chose} />
                  </SidebarMenuItem>
                  {settings[0] ? (
                    <SidebarMenuItem>
                      <NavEntry target={settings[0]} label="Settings" icon={<Settings aria-hidden="true" />} current={inSettings ? "true" : undefined}
                        collapsed={l1Collapsed} onClick={chose} section={{ expanded: inSettings, controls: L2_ID }} />
                    </SidebarMenuItem>
                  ) : null}
                </SidebarMenu>
              </SidebarGroup>
            </nav>
            {/* Level 2 below level 1 in the sheet; mounted, hidden, whenever Settings is drawn, as Settings controls it. */}
            {isMobile && settings.length ? (
              <SidebarGroup id={L2_ID} hidden={level2 === null} className="border-t border-sidebar-border">
                {level2 ? (
                  <>
                    <SidebarGroupLabel>Settings</SidebarGroupLabel>
                    <nav aria-label="Section">{level2}</nav>
                  </>
                ) : null}
              </SidebarGroup>
            ) : null}
          </SidebarContent>
          <SidebarFooter className="border-t border-sidebar-border">
            <PersonMenu me={me} platform={platform} collapsed={l1Collapsed} />
            {isMobile ? null : (
              <SidebarMenu>
                <SidebarMenuItem>
                  <CollapseToggle collapsed={collapse.l1 === "collapsed"} controls={L1_ID} name="navigation" menu
                    onToggle={() => setLevel("l1", collapse.l1 === "collapsed" ? "expanded" : "collapsed")} />
                </SidebarMenuItem>
              </SidebarMenu>
            )}
          </SidebarFooter>
        </Sidebar>
        {isMobile || !settings.length ? null : (
          <Sidebar collapsible="none" id={L2_ID} hidden={level2 === null} data-collapsible={l2Collapsed ? "icon" : ""}
            data-state={l2Collapsed ? "collapsed" : "expanded"}
            className={cn("group sticky top-0 h-svh shrink-0 border-r border-sidebar-border transition-[width] duration-200 ease-linear",
              l2Collapsed ? "w-(--sidebar-width-icon)" : "w-56")}>
            {level2 ? (
              <>
                <SidebarHeader className="flex-row items-center gap-2 group-data-[collapsible=icon]:justify-center">
                  <h2 className="min-w-0 flex-1 truncate px-2 text-sm font-semibold group-data-[collapsible=icon]:sr-only">Settings</h2>
                  <CollapseToggle collapsed={l2Collapsed} controls={L2_ID} name="Settings"
                    onToggle={() => setLevel("l2", l2Collapsed ? "expanded" : "collapsed")} />
                </SidebarHeader>
                <SidebarContent className="px-2">
                  <nav aria-label="Section">{level2}</nav>
                </SidebarContent>
              </>
            ) : null}
          </Sidebar>
        )}
      </div>
      <div data-slot="sidebar-inset" className="relative flex min-w-0 flex-1 flex-col bg-background">
        {me.preview ? <PreviewStrip /> : null}
        <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b px-4 md:px-8">
          {isMobile ? <div className="min-w-0 flex-1"><ProfileSwitcher me={me} platform={platform} collapsed={false} /></div> : null}
          <Button ref={menuButton} type="button" variant="ghost" size="icon-sm" className="md:hidden" aria-expanded={openMobile} aria-controls={PANELS_ID}
            aria-label={openMobile ? "Close navigation" : "Open navigation"} onClick={() => setOpenMobile(!openMobile)}>
            {openMobile ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </Button>
          <div className={cn("min-w-0 flex-1 py-3", isMobile && "basis-full py-2")} ref={setCrumbSlot} />
        </header>
        <main id="main" className="min-w-0 flex-1 outline-none" tabIndex={-1}>
          <PlatformAccountContext value={platform}>
            <CrumbSlotContext value={crumbSlot}><Outlet /></CrumbSlotContext>
          </PlatformAccountContext>
        </main>
      </div>
    </div>
  );
}

/** A collapsed item's label, as DESIGN.md §3.2 asks: its tooltip (`title`) and its accessible name. */
const collapsedName = (collapsed: boolean, label: string) => (collapsed ? { title: label, "aria-label": label } : {});

/**
 * An item of either level: its icon and label, the label only as a tooltip when the level is collapsed. It goes to one
 * of the app's pages (`to`) or to one of the platform's (`href`). A level-1 item whose level 2 holds the page (`section`)
 * says whether that column is shown, and which it is.
 */
function NavEntry({ target, label, icon, current, collapsed, onClick, section }: {
  target: { to: string } | { href: string };
  label: string;
  icon: ReactNode;
  current: "page" | "true" | undefined;
  collapsed: boolean;
  onClick: () => void;
  section?: { expanded: boolean; controls: string };
}) {
  const props = {
    "aria-current": current,
    ...(section ? { "aria-expanded": section.expanded, "aria-controls": section.controls } : {}),
    ...collapsedName(collapsed, label),
    onClick,
  };
  const body = (
    <>
      {icon}
      <span>{label}</span>
    </>
  );
  return (
    <SidebarMenuButton asChild isActive={current !== undefined}>
      {"to" in target ? <Link to={target.to} {...props}>{body}</Link> : <a href={target.href} {...props}>{body}</a>}
    </SidebarMenuButton>
  );
}

/** A level's toggle: level 1's sits in its menu at the foot, level 2's in its header. */
function CollapseToggle({ collapsed, controls, name, menu = false, onToggle }: {
  collapsed: boolean;
  controls: string;
  name: string;
  menu?: boolean;
  onToggle: () => void;
}) {
  const label = `${collapsed ? "Expand" : "Collapse"} ${name}`;
  const Glyph = collapsed ? PanelLeftOpen : PanelLeftClose;
  const props = { type: "button" as const, "aria-expanded": !collapsed, "aria-controls": controls, "aria-label": label, title: label, onClick: onToggle };
  if (menu) {
    return (
      <SidebarMenuButton {...props}>
        <Glyph aria-hidden="true" />
        <span>{collapsed ? "Expand" : "Collapse"}</span>
      </SidebarMenuButton>
    );
  }
  return (
    <Button variant="ghost" size="icon-sm" className="shrink-0" {...props}>
      <Glyph aria-hidden="true" />
    </Button>
  );
}

const initialOf = (name: string) => Array.from(name.trim())[0]?.toLocaleUpperCase("en") ?? "?";

/** A square tile for a profile: its owner's initial. */
function ProfileTile({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground", className)}
      aria-hidden="true" data-profile-initial="">
      {initialOf(name)}
    </span>
  );
}

/**
 * The profile switcher, in the organization switcher's place: the mark, whose returns are open and a chevron (the
 * initial alone when level 1 is collapsed). It lists your own profile and those shared with you, each with your role
 * on it, and opens another; then Sharing and, on Insulin Apps, all your apps.
 */
function ProfileSwitcher({ me, platform, collapsed }: { me: Me; platform: PlatformAccount | null | undefined; collapsed: boolean }) {
  const { isMobile } = useSidebar();
  const [profiles, setProfiles] = useState<ProfileSummary[] | null>(null);
  const [status, setStatus] = useState("");
  const name = profileName(me.profile);
  const detail = me.profile.own ? "Taxi" : `Taxi · ${roleLabel(me)}`;
  const apps = platform ? httpUrl(platform.links.apps) : null;
  async function load() {
    setStatus("");
    try {
      setProfiles((await apiRequest(routes.listProfiles, {})).profiles);
    } catch {
      setStatus("Couldn’t load your profiles. Please try again.");
    }
  }
  const current = (profile: ProfileSummary) => (profile.own ? me.profile.own : profile.id === me.profile.id);
  return (
    <SidebarMenu>
      <SidebarMenuItem data-profile-switcher="">
        <DropdownMenu onOpenChange={(open) => { if (open) void load(); }}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-open:bg-sidebar-accent data-open:text-sidebar-accent-foreground" aria-label={`Profile: ${name}`}
              title={collapsed ? name : undefined}>
              {collapsed ? <ProfileTile name={name} /> : <BrandMark size={32} />}
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate font-semibold">{name}</span>
                <span className="truncate text-xs text-sidebar-foreground/70">{detail}</span>
              </span>
              <ChevronsUpDown className="ml-auto" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-60" align="start" side={isMobile ? "bottom" : "right"} sideOffset={4}>
            <DropdownMenuLabel className="text-xs text-muted-foreground">Whose returns</DropdownMenuLabel>
            <DropdownMenuGroup>
              {(profiles ?? []).map((profile) => (
                <DropdownMenuItem key={profile.own ? "own" : profile.id} className="gap-2 p-2" aria-current={current(profile) ? "true" : undefined}
                  disabled={current(profile)} onSelect={() => openProfile(profile.own ? null : profile.id)}>
                  <ProfileTile name={profileName(profile)} className="size-6 rounded-md text-xs" />
                  <span className="grid min-w-0 flex-1 leading-tight">
                    <span className="truncate font-medium">{profileName(profile)}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {profile.own ? PROFILE_ROLE_LABELS.OWNER : `${PROFILE_ROLE_LABELS[profile.role]} · ${profile.owner.email}`}
                    </span>
                  </span>
                  {current(profile) ? <Check aria-hidden="true" /> : null}
                </DropdownMenuItem>
              ))}
              {profiles === null && !status ? <p className="px-2 py-1 text-xs text-muted-foreground" role="status">Loading…</p> : null}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild><Link to="/sharing"><Send aria-hidden="true" />Sharing</Link></DropdownMenuItem>
            {apps ? <DropdownMenuItem asChild><a href={apps}><LayoutGrid aria-hidden="true" />All apps</a></DropdownMenuItem> : null}
            <p className="px-2 py-1 text-xs text-muted-foreground empty:hidden" role="status" aria-live="polite">{status}</p>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** The person at the bottom of level 1: their initials, name and role; Account and Sign out on Insulin Apps. */
function PersonMenu({ me, platform, collapsed }: { me: Me; platform: PlatformAccount | null | undefined; collapsed: boolean }) {
  const { isMobile } = useSidebar();
  const [status, setStatus] = useState("");
  const name = personName(me);
  const role = roleLabel(me);
  const account = platform ? httpUrl(platform.links.account) : null;
  function toggleTheme() {
    const html = document.documentElement;
    html.dataset.theme = html.dataset.theme === "dark" ? "light" : "dark";
  }
  async function leave() {
    setStatus("Signing out…");
    try {
      await signOut();
    } catch {
      setStatus("Couldn’t sign out. Please try again.");
    }
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu onOpenChange={() => setStatus("")}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-open:bg-sidebar-accent data-open:text-sidebar-accent-foreground" aria-label={`${name}, ${role}`}
              title={collapsed ? name : undefined}>
              <Avatar className="rounded-lg after:rounded-lg">
                <AvatarFallback className="rounded-lg text-xs">{initials(me.user.displayName, me.user.email)}</AvatarFallback>
              </Avatar>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate font-medium">{name}</span>
                <span className="truncate text-xs text-sidebar-foreground/70">{role}</span>
              </span>
              <ChevronsUpDown className="ml-auto" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-56" align="end" side={isMobile ? "top" : "right"} sideOffset={4}>
            {me.user.email ? <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{me.user.email}</DropdownMenuLabel> : null}
            {me.user.email ? <DropdownMenuSeparator /> : null}
            {account ? <DropdownMenuItem asChild><a href={account}><UserRound aria-hidden="true" />Account</a></DropdownMenuItem> : null}
            <DropdownMenuItem onSelect={toggleTheme}><SunMoon aria-hidden="true" />Switch theme</DropdownMenuItem>
            {platform ? (
              <DropdownMenuItem onSelect={(event) => { event.preventDefault(); void leave(); }}><LogOut aria-hidden="true" />Sign out</DropdownMenuItem>
            ) : null}
            <p className="px-2 py-1 text-xs text-muted-foreground empty:hidden" role="status" aria-live="polite">{status}</p>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

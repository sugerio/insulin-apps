import { useId, useState, type FormEvent } from "react";
import {
  PROFILE_ROLE_LABELS,
  SHARE_ROLES,
  SHARE_ROLE_DESCRIPTIONS,
  SHARE_ROLE_LABELS,
  canShare,
  routes,
  type Me,
  type ProfileSummary,
  type Share,
  type ShareList,
  type ShareRole,
} from "#shared";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { apiRequest, describeError } from "../api/client.ts";
import { useMe } from "../auth/AuthProvider.tsx";
import { profileName } from "../auth/access.ts";
import { Banner, ResourceView } from "../components/Feedback.tsx";
import { Page, PageHead } from "../components/Page.tsx";
import { openProfile } from "../lib/profile.ts";
import { SHARED_WITH_YOU_REACH, SHARE_REACH, shareReachOf } from "../lib/share-reach.ts";
import { useResource } from "../lib/useResource.ts";

// `/sharing`, under Settings in the navigation: who can open the profile that is open, and the profiles shared with
// you. Taxi is a personal app: the owner (and the admins they share it with) give other people a role on their profile
// by e-mail address. Everyone it is shared with sees who else has it; anyone can leave a profile shared with them.
// Sharing is done in the browser. A share reaches the person's own AI agents and API clients too, capped at its role
// (lib/share-reach.ts says so on this page).

type Notice = { kind: "success" | "warning" | "error"; text: string };

export function SharingPage() {
  const me = useMe();
  const shares = useResource(`shares:${me.profile.id ?? "own"}`, (signal) => apiRequest(routes.listShares, { signal }));
  const profiles = useResource("profiles", (signal) => apiRequest(routes.listProfiles, { signal }));
  const [notice, setNotice] = useState<Notice | null>(null);
  const whose = me.profile.own ? "your returns" : `${profileName(me.profile)}'s returns`;
  const replace = (data: ShareList) => {
    if (shares.status === "ready") shares.replace(data);
  };
  const refresh = async () => replace(await apiRequest(routes.listShares, {}));
  return (
    <Page title="Sharing" crumbs={[["Settings"], ["Sharing"]]}>
      <PageHead
        title="Sharing"
        sub={`Who can open ${whose}, and what each of them may do. Taxi is yours alone: no organization's owners or admins can see or manage it.`}
      />
      {notice ? <Banner kind={notice.kind}>{notice.text}</Banner> : null}
      {/* The roles go beside the people when the page has the room, not the screen: Settings' column takes from it. */}
      <div className="@container">
        <div className="grid items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-5">
            <ResourceView resource={shares}>
              {(data) => <PeopleWithAccess me={me} data={data} onChanged={refresh} onNotice={setNotice} />}
            </ResourceView>
            {canShare(me) ? <ShareForm me={me} onShared={refresh} onNotice={setNotice} /> : null}
            <ResourceView resource={profiles}>{(data) => <SharedWithYou me={me} profiles={data.profiles.filter((profile) => !profile.own)} />}</ResourceView>
          </div>
          <RolesCard />
        </div>
      </div>
    </Page>
  );
}

/** The owner, then everyone the profile is shared with: their role, changed or removed by the owner and its admins. */
function PeopleWithAccess({ me, data, onChanged, onNotice }: {
  me: Me;
  data: ShareList;
  onChanged: () => Promise<void>;
  onNotice: (notice: Notice | null) => void;
}) {
  const manage = canShare(me) && me.accessVia === "browser";
  return (
    <Card>
      <CardHeader>
        <CardTitle><h2 className="text-base font-semibold">People with access</h2></CardTitle>
        <CardDescription>
          {data.shares.length ? `Shared with ${data.shares.length === 1 ? "one person" : `${data.shares.length} people`}.` : "Not shared with anyone."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {canShare(me) ? <p className="mb-3 text-sm text-muted-foreground">{SHARE_REACH}</p> : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Role</TableHead>
              <TableHead className="w-0"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="whitespace-normal wrap-anywhere">
                <div className="font-medium">{data.owner.name ?? data.owner.email}</div>
                {data.owner.name ? <div className="text-xs text-muted-foreground">{data.owner.email}</div> : null}
              </TableCell>
              <TableCell><Badge variant="secondary">{PROFILE_ROLE_LABELS.OWNER}</Badge></TableCell>
              <TableCell />
            </TableRow>
            {data.shares.map((share) => (
              <ShareRow key={share.id} me={me} share={share} manage={manage} onChanged={onChanged} onNotice={onNotice} />
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function ShareRow({ me, share, manage, onChanged, onNotice }: {
  me: Me;
  share: Share;
  manage: boolean;
  onChanged: () => Promise<void>;
  onNotice: (notice: Notice | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const roleId = useId();
  const yours = share.email === me.user.email?.toLowerCase();
  const canRemove = (manage || yours) && me.accessVia === "browser";

  async function changeRole(role: ShareRole) {
    setBusy(true);
    onNotice(null);
    try {
      await apiRequest(routes.updateShare, { params: { id: share.id }, body: { role } });
      await onChanged();
      onNotice({ kind: "success", text: `${share.email} is now ${SHARE_ROLE_LABELS[role]}.` });
    } catch (error) {
      onNotice({ kind: "error", text: describeError(error) });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    onNotice(null);
    try {
      await apiRequest(routes.removeShare, { params: { id: share.id } });
      // Leaving the profile that is open: back to your own.
      if (yours) {
        openProfile(null);
        return;
      }
      await onChanged();
      onNotice({ kind: "success", text: `${share.email} no longer has access.` });
    } catch (error) {
      onNotice({ kind: "error", text: describeError(error) });
    }
    setConfirming(false);
    setBusy(false);
  }

  return (
    <TableRow>
      <TableCell className="whitespace-normal wrap-anywhere">
        <div className="font-medium">{share.email}{yours ? <span className="text-muted-foreground"> (you)</span> : null}</div>
        <div className="text-xs text-muted-foreground">Shared by {share.invitedBy}</div>
      </TableCell>
      <TableCell>
        {manage ? (
          <>
            <Label htmlFor={roleId} className="sr-only">Role of {share.email}</Label>
            <NativeSelect id={roleId} className="min-w-max" value={share.role} disabled={busy} onChange={(event) => void changeRole(event.target.value as ShareRole)}>
              {SHARE_ROLES.map((role) => <NativeSelectOption key={role} value={role}>{SHARE_ROLE_LABELS[role]}</NativeSelectOption>)}
            </NativeSelect>
          </>
        ) : (
          <Badge variant="outline">{SHARE_ROLE_LABELS[share.role]}</Badge>
        )}
      </TableCell>
      <TableCell className="text-right whitespace-nowrap">
        {canRemove ? (
          confirming ? (
            <span className="inline-flex flex-wrap items-center justify-end gap-2">
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}>
                {yours ? "Leave" : "Remove"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
            </span>
          ) : (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(true)}
              aria-label={yours ? "Leave this profile" : `Remove ${share.email}`}>
              {yours ? "Leave" : "Remove"}
            </Button>
          )
        ) : null}
      </TableCell>
    </TableRow>
  );
}

/** Share the open profile with someone by their address, as Admin, Editor or Viewer. */
function ShareForm({ me, onShared, onNotice }: { me: Me; onShared: () => Promise<void>; onNotice: (notice: Notice | null) => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ShareRole>("EDITOR");
  const [busy, setBusy] = useState(false);
  const emailId = useId();
  const roleId = useId();
  const roleHelp = useId();
  if (me.accessVia !== "browser") return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    onNotice(null);
    try {
      const created = await apiRequest(routes.createShare, { body: { email, role } });
      await onShared();
      setEmail("");
      onNotice(created.emailed
        ? { kind: "success", text: `Shared with ${created.share.email} as ${SHARE_ROLE_LABELS[created.share.role]}. We e-mailed them.` }
        : { kind: "warning", text: `Shared with ${created.share.email} as ${SHARE_ROLE_LABELS[created.share.role]}, but the e-mail couldn't be sent. Tell them to sign in to Insulin Apps with this address and open Taxi.` });
    } catch (error) {
      onNotice({ kind: "error", text: describeError(error) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle><h2 className="text-base font-semibold">Share with someone</h2></CardTitle>
        <CardDescription>
          Your spouse or partner, to prepare your returns together, or a tax professional to review them. They sign in to Insulin Apps with
          the address you enter, and find the profile under Shared with you.
        </CardDescription>
      </CardHeader>
      {/* The form's columns follow the room the card has, not the screen, for the same reason as the page's. */}
      <CardContent className="@container">
        <form className="grid gap-4 @md:grid-cols-[minmax(0,1fr)_180px_auto] @md:items-end" onSubmit={(event) => void submit(event)}>
          <div className="grid gap-2">
            <Label htmlFor={emailId}>E-mail address</Label>
            {/* Text, not type="email": the browser's rule refuses addresses Insulin Apps signs people in with (josé@…). */}
            <Input id={emailId} type="text" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="off" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={roleId}>Role</Label>
            <NativeSelect id={roleId} value={role} aria-describedby={roleHelp} onChange={(event) => setRole(event.target.value as ShareRole)}>
              {SHARE_ROLES.map((option) => <NativeSelectOption key={option} value={option}>{SHARE_ROLE_LABELS[option]}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          <Button type="submit" disabled={busy}>{busy ? "Sharing…" : "Share"}</Button>
          <p id={roleHelp} className="text-sm text-muted-foreground @md:col-span-3">
            {SHARE_ROLE_LABELS[role]}: {SHARE_ROLE_DESCRIPTIONS[role]} {shareReachOf(SHARE_ROLE_LABELS[role])}
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

/** The profiles other people shared with you, to open. */
function SharedWithYou({ me, profiles }: { me: Me; profiles: ProfileSummary[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle><h2 className="text-base font-semibold">Shared with you</h2></CardTitle>
        <CardDescription>
          {profiles.length
            ? `Other people's returns you can open. Switch between them from the menu at the top of the navigation. ${SHARED_WITH_YOU_REACH}`
            : "Nobody has shared their returns with you."}
        </CardDescription>
      </CardHeader>
      {profiles.length ? (
        <CardContent>
          <ul className="flex flex-col divide-y">
            {profiles.map((profile) => {
              const open = profile.id === me.profile.id;
              return (
                <li key={profile.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 wrap-anywhere">
                    <div className="font-medium">{profileName(profile)}</div>
                    <div className="text-xs text-muted-foreground">{profile.owner.email} · {PROFILE_ROLE_LABELS[profile.role]}</div>
                  </div>
                  {open ? <Badge variant="secondary">Open now</Badge> : (
                    <Button size="sm" variant="outline" onClick={() => openProfile(profile.id)}>Open</Button>
                  )}
                </li>
              );
            })}
          </ul>
          {me.profile.own ? null : (
            <div className="mt-3">
              <Button size="sm" variant="ghost" onClick={() => openProfile(null)}>Back to your returns</Button>
            </div>
          )}
        </CardContent>
      ) : null}
    </Card>
  );
}

function RolesCard() {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle><h2 className="text-sm font-semibold">What each role can do</h2></CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
        <p><span className="font-medium text-foreground">Owner</span>: the person whose profile it is. Everything, and it stays theirs.</p>
        {SHARE_ROLES.map((role) => (
          <p key={role}><span className="font-medium text-foreground">{SHARE_ROLE_LABELS[role]}</span>: {SHARE_ROLE_DESCRIPTIONS[role]}</p>
        ))}
        <p>Each return is still filed by the person it belongs to: Taxi never files anything.</p>
      </CardContent>
    </Card>
  );
}

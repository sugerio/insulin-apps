import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest } from "../../api/request.ts";
import { useWriteFlow } from "../../lib/flow.ts";
import { plural } from "../../lib/format.ts";
import { settingsLinks, usePlatformAccount } from "../../lib/platform.ts";
import { DismissButton, Modal } from "../Dialog.tsx";
import { Banner } from "../Feedback.tsx";
import { CheckLine } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// "Invite to Cap Table": the platform sends the invitation, from its People page. Cap Table records which holders were
// invited and when, and answers the addresses to invite there; holders whose view the company's rules keep closed, or
// with no address that signs in, are left out and named.

/** The platform sends at most 30 invitations a day, so one go picks no more. */
export const INVITE_LIMIT = 30;

/** Whether the holder can be invited: not merged away, an address that signs in, and a view the rules leave open. */
export function invitable(item: api.Stakeholder): boolean {
  return item.mergedInto === null && (item.access.state === "not_invited" || item.access.state === "invited");
}

const SKIP_REASONS: Record<api.StakeholderInvitations["skipped"][number]["reason"], string> = {
  no_sign_in_email: "no address on the record can sign in",
  closed: "the company's rules keep their view closed",
};

interface InviteDialogProps {
  /** The holders offered: one alone, or those never invited, are picked to begin with. */
  candidates: readonly api.Stakeholder[];
  onClose: () => void;
  onDone: (result: api.StakeholderInvitations) => void;
}

/** Picks holders, then records the invitation (`POST …/stakeholders/invitations`). */
export function InviteDialog({ candidates, onClose, onDone }: InviteDialogProps) {
  const { orgId, org, format, href } = useWorkspace();
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    // One holder (from their page) is picked whatever their state; from the list, those never invited.
    () => new Set((candidates.length === 1 ? candidates : candidates.filter((item) => item.access.state === "not_invited")).slice(0, INVITE_LIMIT).map((item) => item.id)),
  );
  const [pickError, setPickError] = useState<string>();
  const flow = useWriteFlow({
    request: () => ({ stakeholderIds: candidates.filter((item) => picked.has(item.id)).map((item) => item.id) }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.inviteStakeholders, { params: { orgId }, body, idempotencyKey: key }),
    onCommitted: onDone,
  });
  const toggle = (id: string, on: boolean) => {
    setPickError(undefined);
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const review = () => {
    if (picked.size === 0) setPickError("Pick at least one holder.");
    else if (picked.size > INVITE_LIMIT) setPickError(`Pick at most ${INVITE_LIMIT}: the platform sends up to ${INVITE_LIMIT} invitations a day.`);
    else void flow.review();
  };
  const chosen = candidates.filter((item) => picked.has(item.id));
  return (
    <FlowDialog
      title="Invite to Cap Table"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Record the invitation"
      review={
        <ReviewPanel>
          <p>Record that {plural(chosen.length, "holder")} {chosen.length === 1 ? "is" : "are"} being invited. Next, Cap Table lists their sign-in addresses to invite on the platform's People page, which sends the invitation e-mail.</p>
        </ReviewPanel>
      }
    >
      {org.settings.portal.privacyNoticeDocumentId === null ? (
        <Banner kind="warn" title="No privacy notice is set">
          Holders are shown the company's privacy notice on their first visit. Choose one in <Link to={href("stakeholder-portal")}>Stakeholder Portal</Link> before inviting them.
        </Banner>
      ) : null}
      {org.settings.holderView.off ? (
        <Banner kind="warn" title="The holder view is off">Invited holders can sign in, but see no holdings until an app admin turns the holder view on.</Banner>
      ) : null}
      {candidates.length === 0 ? (
        <p className="text-sm">Nobody to invite: every holder has signed in, has no address that signs in, or has a view the company's rules keep closed.</p>
      ) : (
        <fieldset className="flex flex-col gap-2" aria-describedby={pickError ? "invite-pick-error" : undefined}>
          <legend className="mb-1 text-sm">Holders to invite (up to {INVITE_LIMIT} at a time):</legend>
          {candidates.map((item) => (
            <CheckLine key={item.id} checked={picked.has(item.id)} onChange={(on) => toggle(item.id, on)} disabled={flow.locked}>
              {item.displayName}
              {item.access.invitedAt !== null ? <span className="text-xs text-muted-foreground"> · invited {format.date(format.localDate(item.access.invitedAt))}</span> : null}
            </CheckLine>
          ))}
          {pickError ? <p id="invite-pick-error" className="text-sm font-medium text-destructive" role="alert">{pickError}</p> : null}
        </fieldset>
      )}
    </FlowDialog>
  );
}

/** What was recorded: the addresses to invite on the platform's People page, with a copy button, and who was left out. */
export function InvitationsResult({ result, onClose }: { result: api.StakeholderInvitations; onClose: () => void }) {
  const platform = usePlatformAccount();
  const people = settingsLinks(platform).find((link) => link.key === "users")?.href ?? null;
  const addresses = result.invited.flatMap((item) => item.emails);
  return (
    <Modal title="Invite them on the platform" onClose={onClose} footer={<DismissButton onClick={onClose}>Done</DismissButton>}>
      {result.invited.length ? (
        <>
          <p className="text-sm">
            Cap Table recorded the invitation of {plural(result.invited.length, "holder")}. Now invite {addresses.length === 1 ? "this address" : "these addresses"} to Cap Table as Viewers on the platform's{" "}
            {people ? <a href={people} target="_blank" rel="noreferrer" className="underline underline-offset-4">People page</a> : "People page (Cap Table's settings on the platform)"}: the platform sends the invitation e-mail.
          </p>
          <pre className="max-h-48 overflow-auto rounded-md border bg-muted px-3 py-2 text-sm">{addresses.join("\n")}</pre>
          <CopyButton text={addresses.join("\n")} label={addresses.length === 1 ? "Copy address" : "Copy addresses"} />
        </>
      ) : <p className="text-sm">Nobody was invited.</p>}
      {result.skipped.length ? (
        <div className="text-sm">
          <p>Not invited:</p>
          <ul className="mt-1 list-disc pl-5">
            {result.skipped.map((item) => <li key={item.stakeholderId}>{item.displayName}: {SKIP_REASONS[item.reason]}</li>)}
          </ul>
        </div>
      ) : null}
    </Modal>
  );
}

/** Copies the text, and says so, or that it failed, in a status line screen readers announce. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [message, setMessage] = useState("");
  const last = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    clearTimeout(timer.current);
    setMessage("");
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copied = false;
    }
    // Emptied, then written on the next frame, and never twice the same, so a screen reader announces each copy.
    let next = copied ? "Copied" : "Copy failed: select the addresses and copy them";
    if (next === last.current) next += "\u00A0";
    last.current = next;
    requestAnimationFrame(() => setMessage(next));
    timer.current = setTimeout(() => setMessage(""), 4000);
  };
  return (
    <div className="flex items-center gap-3">
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>{label}</Button>
      <span role="status" className="text-sm text-muted-foreground">{message}</span>
    </div>
  );
}

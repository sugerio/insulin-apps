import { useState } from "react";
import { api } from "#shared";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { DASH } from "../../lib/format.ts";
import { DescriptionList } from "../DescriptionList.tsx";
import { CheckLine, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// Company › Signatories, for an app admin: add an officer who signs for the company, or change one (an imported one
// too), above all the address e-signing sends the company's signing link to. Reviewed first and sent with its own
// Idempotency-Key; a change carries the version read, and a stale answer reads the signatory again.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Values {
  name: string;
  title: string;
  email: string;
  active: boolean;
}

type Errors = Partial<Record<"name" | "title" | "email", string>>;

function valuesOf(signatory: api.OrgSignatory | null): Values {
  return { name: signatory?.name ?? "", title: signatory?.title ?? "", email: signatory?.email ?? "", active: signatory?.active ?? true };
}

type Request = api.CreateSignatoryRequestInput | api.PatchSignatoryRequest;

/** A new signatory, or a change that sends only what differs from `base`. */
function requestOf(base: api.OrgSignatory | null, values: Values): Request {
  const name = values.name.trim(), title = values.title.trim(), email = values.email.trim().toLowerCase();
  if (base === null) return { name, ...(title ? { title } : {}), email };
  return {
    version: base.version,
    ...(name !== base.name ? { name } : {}),
    ...((title || null) !== base.title ? { title: title || null } : {}),
    ...((email || null) !== base.email ? { email: email || null } : {}),
    ...(values.active !== base.active ? { active: values.active } : {}),
  };
}

const changes = (request: Request) => Object.keys(request).filter((key) => key !== "version").length;

export function SignatoryDialog({ signatory, onClose, onDone }: { signatory: api.OrgSignatory | null; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(signatory);
  const [values, setValues] = useState(() => valuesOf(signatory));
  const [errors, setErrors] = useState<Errors>({});
  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
  };
  const current = async (id: string) => (await apiRequest(api.routes.listSignatories, { params: { orgId } })).items.find((item) => item.id === id) ?? null;
  const flow = useWriteFlow({
    request: () => requestOf(base, values),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => ("version" in body
      ? apiRequest(api.routes.patchSignatory, { params: { orgId, id: signatory!.id }, body, idempotencyKey: key })
      : apiRequest(api.routes.createSignatory, { params: { orgId }, body, idempotencyKey: key })),
    // After a stale answer: the stored signatory becomes the base; fields the admin didn't touch take its values.
    refresh: async () => {
      if (!signatory) return;
      const fresh = await current(signatory.id);
      if (!fresh) return;
      const was = valuesOf(base), now = valuesOf(fresh);
      setValues((typed) => ({
        name: typed.name === was.name ? now.name : typed.name,
        title: typed.title === was.title ? now.title : typed.title,
        email: typed.email === was.email ? now.email : typed.email,
        active: typed.active === was.active ? now.active : typed.active,
      }));
      setBase(fresh);
    },
    // After a lost answer: an unchanged version means the change wasn't written. A new signatory with this name and
    // address may be this one or an earlier one, so only the same request may be retried.
    reconcile: async ({ request }) => {
      if ("version" in request) return (await current(signatory!.id))?.version === request.version ? "not_recorded" : "unknown";
      const { items } = await apiRequest(api.routes.listSignatories, { params: { orgId } });
      return items.some((item) => item.name === request.name && item.email === request.email) ? "unknown" : "not_recorded";
    },
    fields: { issue: (path) => (path === "name" || path === "title" || path === "email" ? path : null) },
    onCommitted: (saved) => {
      toast({ message: signatory ? `${saved.name} saved` : `${saved.name} added as a signatory` });
      onDone();
    },
  });
  const review = () => {
    const found: Errors = {};
    const email = values.email.trim();
    if (!values.name.trim()) found.name = "Enter the signatory's name.";
    else if (values.name.trim().length > 200) found.name = "At most 200 characters.";
    if (values.title.trim().length > 100) found.title = "At most 100 characters.";
    if (!signatory && !email) found.email = "Enter the address their signing links go to.";
    else if (email && !EMAIL.test(email)) found.email = "Enter an e-mail address.";
    if (!Object.keys(found).length && base && changes(requestOf(base, values)) === 0) found.name = "Nothing has changed.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const errorOf = (key: keyof Errors) => errors[key] ?? fieldProblem(flow.problem, key);
  const reviewed = flow.request ? values : null;
  return (
    <FlowDialog
      title={signatory ? `Edit ${signatory.name}` : "Add a signatory"}
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel={signatory ? "Save signatory" : "Add signatory"}
      review={reviewed ? (
        <ReviewPanel>
          <p>
            {reviewed.active && reviewed.email.trim()
              ? `${reviewed.name.trim()} can sign agreements for the company: e-signing sends the company's signing link to ${reviewed.email.trim().toLowerCase()}.`
              : `${reviewed.name.trim()} can't sign for the company while ${reviewed.active ? "they have no e-mail address" : "inactive"}.`}
          </p>
          <DescriptionList
            rows={[
              ["Name", reviewed.name.trim()],
              ["Title", reviewed.title.trim() || DASH],
              ["E-mail", reviewed.email.trim().toLowerCase() || DASH],
              ...(signatory ? [["Active", reviewed.active ? "Yes" : "No"] as [string, string]] : []),
            ]}
          />
        </ReviewPanel>
      ) : null}
    >
      <TextField label="Name" required value={values.name} onChange={(value) => set("name", value)} error={errorOf("name")} />
      <TextField label="Title" value={values.title} onChange={(value) => set("title", value)} placeholder="Chief Executive Officer"
        hint="Shown on the signature page as their authority to sign for the company." error={errorOf("title")} />
      <TextField label="E-mail" type="email" required={!signatory} value={values.email} onChange={(value) => set("email", value)}
        hint="Where e-signing sends the company's signing link." error={errorOf("email")} />
      {signatory ? <CheckLine checked={values.active} onChange={(checked) => set("active", checked)}>Active</CheckLine> : null}
    </FlowDialog>
  );
}

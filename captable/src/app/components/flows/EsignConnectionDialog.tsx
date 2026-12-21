import { useState } from "react";
import { api } from "#shared";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { CheckLine, TextField } from "../Form.tsx";
import { confirmationMatches, TypedConfirmation } from "../FlowParts.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// Company › Profile & Settings › E-signature, for an app admin: the Esign OAuth client agreements are sent for signature
// with. The secret is write-only: it is entered here, sent once, sealed by the server and never shown again; leaving it
// empty keeps the one saved. Saving takes the typed CONFIRM, as it decides where the company's agreements go; the server
// tests a new client with Esign before saving it, and tells every app admin.

const CONFIRM = "CONFIRM";

interface Values {
  clientId: string;
  secret: string;
  enabled: boolean;
}

type Errors = Partial<Record<"clientId" | "secret", string>>;

function requestOf(base: api.EsignConnection, values: Values): api.SaveEsignConnectionRequestInput {
  return {
    version: base.version,
    clientId: values.clientId.trim(),
    ...(values.secret ? { clientSecret: values.secret } : {}),
    enabled: values.enabled,
    confirmation: CONFIRM,
  };
}

export function EsignConnectionDialog({ connection, onClose, onDone }: { connection: api.EsignConnection; onClose: () => void; onDone: () => void }) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(connection);
  const [values, setValues] = useState<Values>({
    clientId: connection.clientId ?? "",
    secret: "",
    enabled: connection.enabled || connection.status === "not_set_up",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [typed, setTyped] = useState("");
  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    if (key !== "enabled") setErrors((previous) => ({ ...previous, [key]: undefined }));
  };
  const setUp = base.version > 0;
  const flow = useWriteFlow({
    request: () => requestOf(base, values),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.saveEsignConnection, { params: { orgId }, body, idempotencyKey: key }),
    // After a stale answer: the saved connection becomes the base; the admin's own entries are kept.
    refresh: async () => setBase(await apiRequest(api.routes.getEsignConnection, { params: { orgId } })),
    // After a lost answer: an unchanged version means nothing was saved; a newer one may be this save or another's.
    reconcile: async ({ request }) => ((await apiRequest(api.routes.getEsignConnection, { params: { orgId } })).version === request.version ? "not_recorded" : "unknown"),
    fields: { issue: (path) => (path === "clientId" ? "clientId" : path === "clientSecret" ? "secret" : null) },
    onCommitted: () => {
      toast({ message: "E-signature connection saved — every app admin is told by e-mail" });
      onDone();
    },
  });
  const review = () => {
    const found: Errors = {};
    const clientId = values.clientId.trim();
    if (!clientId) found.clientId = "Enter the client ID.";
    else if (clientId.length > 200) found.clientId = "At most 200 characters.";
    if (!setUp && !values.secret) found.secret = "Enter the client secret.";
    else if (values.secret.length > 1000) found.secret = "At most 1,000 characters.";
    else if (base.status === "secret_unreadable" && !values.secret) found.secret = "The saved secret can't be opened any more: enter it again.";
    if (!Object.keys(found).length && setUp && api.esignConnectionChanges(base, requestOf(base, values)).length === 0) found.clientId = "Nothing has changed.";
    setErrors(found);
    setTyped("");
    if (Object.keys(found).length === 0) void flow.review();
  };
  const errorOf = (key: keyof Errors) => errors[key] ?? fieldProblem(flow.problem, key === "secret" ? "clientSecret" : key);
  const reviewed = flow.request;
  const changes = reviewed ? api.esignConnectionChanges(setUp ? base : null, reviewed) : [];
  const tests = changes.some((change) => change !== "disabled");
  return (
    <FlowDialog
      title={setUp ? "Change the e-signature connection" : "Connect e-signature"}
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Save connection"
      confirmReady={confirmationMatches(typed, CONFIRM)}
      review={reviewed ? (
        <ReviewPanel>
          <p>
            Agreements will be sent for signature through Esign with the client {reviewed.clientId}
            {reviewed.clientSecret ? " and the new secret" : ""}
            {reviewed.enabled ? "" : ", with sending turned off"}.
            {tests ? " Cap Table first asks Esign who the client is: a client of another organization, one the platform refuses, or one that can't send envelopes isn't saved." : ""}
            {" "}Every app admin is told by e-mail.
          </p>
          <TypedConfirmation expected={CONFIRM} value={typed} onChange={setTyped} disabled={flow.busy || flow.locked} />
        </ReviewPanel>
      ) : null}
    >
      <TextField label="Client ID" required identifier value={values.clientId} onChange={(value) => set("clientId", value)} error={errorOf("clientId")}
        hint="From Esign › Settings › API access: an OAuth client of this company's organization whose role can send and manage envelopes." />
      <TextField label="Client secret" type="password" required={!setUp} autoComplete="new-password" value={values.secret} onChange={(value) => set("secret", value)}
        placeholder={setUp ? "Leave empty to keep the saved secret" : undefined} error={errorOf("secret")}
        hint={base.secret ? "Kept sealed and never shown again. Enter a new one to replace it." : "Kept sealed and never shown again."} />
      <CheckLine checked={values.enabled} onChange={(checked) => set("enabled", checked)}>On: those who record changes can send agreements for signature</CheckLine>
    </FlowDialog>
  );
}

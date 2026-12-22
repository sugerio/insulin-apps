import { useState } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item.tsx";
import { apiRequest, saveFile } from "../../api/request.ts";
import { useDisplay } from "../../components/Display.tsx";
import { Banner } from "../../components/Feedback.tsx";
import { Card, PageHead, SectionTitle } from "../../components/Page.tsx";
import { PortalPage, PortalResourceView } from "../../components/PortalParts.tsx";
import { usePortal } from "../../components/PortalWorkspace.tsx";
import { TaxConsentDialog, TaxIdDialog } from "../../components/flows/TaxDialogs.tsx";
import { describeError } from "../../lib/errors.ts";
import { useResource } from "../../lib/useResource.ts";

// My portfolio › Tax forms (docs/architecture.md, Form 3921): the holder's own Forms 3921, their tax id (entered here,
// sealed, and shown only as its last four digits), and their answer to the company's consent disclosure for electronic
// statements. Without a disclosure the company sends every form on paper, and nothing is asked. The admin's preview
// shows none of it: a holder's tax details are theirs.

export function PortalTaxPage() {
  const portal = usePortal();
  return (
    <PortalPage title="Tax forms" crumb="Tax forms">
      <Card>
        <PageHead title="Tax forms" />
        {portal.preview ? <Banner kind="info">A holder's tax id, consent and tax forms aren't part of the preview.</Banner> : <TaxDetails orgId={portal.orgId} />}
      </Card>
    </PortalPage>
  );
}

function TaxDetails({ orgId }: { orgId: string }) {
  const tax = useResource((signal) => apiRequest(api.routes.getPortalTax, { params: { orgId }, signal }), [orgId]);
  const { format } = useDisplay();
  const [dialog, setDialog] = useState<"tin" | "consent" | "withdraw" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    setDialog(null);
    tax.reload();
  };
  const download = async (form: api.PortalTax["forms"][number]) => {
    setError(null);
    try {
      await saveFile(api.routes.downloadPortalDocument, { params: { id: form.documentId! } }, `Form 3921 ${form.taxYear}.pdf`);
    } catch (failure) {
      setError(describeError(failure));
    }
  };
  return (
    <PortalResourceView resource={tax} what="Tax forms">
      {(data) => (
        <>
          <SectionTitle>Your Forms 3921</SectionTitle>
          <p className="text-sm text-muted-foreground">
            Form 3921 reports an exercise of incentive stock options (ISOs). The company furnishes one for each ISO exercise by January 31 of the next year.
            Keep it with your tax records.
          </p>
          {error ? <Banner kind="danger" title="Couldn't download">{error}</Banner> : null}
          {data.forms.length === 0 ? <p className="text-sm">No forms yet.</p> : (
            <ItemGroup className="gap-2">
              {data.forms.map((form) => (
                <Item key={form.id} variant="outline" size="sm">
                  <ItemContent>
                    <ItemTitle>Form 3921 for {form.taxYear}{form.corrected ? " (CORRECTED)" : ""}</ItemTitle>
                    <ItemDescription>{form.issuedAt ? `Issued ${format.date(format.localDate(form.issuedAt))}` : "Issued"}</ItemDescription>
                  </ItemContent>
                  {form.documentId ? <ItemActions><Button type="button" variant="outline" size="sm" onClick={() => void download(form)}>Download</Button></ItemActions> : null}
                </Item>
              ))}
            </ItemGroup>
          )}
          <SectionTitle>Your tax id</SectionTitle>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>{data.taxId ? `${data.taxId.kind} ending in ${data.taxId.last4}` : "None on record. The company needs it for your Form 3921."}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => setDialog("tin")}>{data.taxId ? "Replace" : "Enter your tax id"}</Button>
          </div>
          <SectionTitle>Electronic statements</SectionTitle>
          {data.disclosure === null ? (
            <p className="text-sm">The company sends tax forms on paper, to the address on your record.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>
                {data.consent?.current
                  ? `You get your tax forms electronically (consented ${format.date(format.localDate(data.consent.at))}).`
                  : data.consent?.given ? "The disclosure changed since you consented: you get paper until you consent again."
                    : "You get your tax forms on paper."}
              </span>
              {data.consent?.current
                ? <Button type="button" variant="outline" size="sm" onClick={() => setDialog("withdraw")}>Get paper instead</Button>
                : <Button type="button" variant="outline" size="sm" onClick={() => setDialog("consent")}>Get them electronically</Button>}
            </div>
          )}
          {dialog === "tin" ? (
            <TaxIdDialog title="Your tax id" whose="Your"
              send={(body, key) => apiRequest(api.routes.setPortalTaxId, { params: { orgId }, body, idempotencyKey: key })}
              onClose={() => setDialog(null)} onDone={done} />
          ) : null}
          {dialog === "consent" || dialog === "withdraw" ? (
            <TaxConsentDialog orgId={orgId} disclosure={data.disclosure} action={dialog} onClose={() => setDialog(null)} onDone={done} />
          ) : null}
        </>
      )}
    </PortalResourceView>
  );
}
